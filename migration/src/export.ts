// F1 export: every Firestore document as typed JSONL + every Storage object + Auth users, written ONLY to a Sink
// (gs:// bucket for real data; a local directory only for the emulator) with a sha256 manifest.
// The source side is read-only (see readonly.ts); the Sink is the only thing this code writes to.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, normalize, sep } from 'node:path';
import { scanAuth, scanFirestore, scanStorage, type AuthLike, type BucketLike, type FsLike } from './scan.ts';
import { sha256Hex, stringifyTyped } from './typed.ts';
import { templateOf } from './targets.ts';

export interface Sink { describe(): string; put(name: string, body: Uint8Array | string): Promise<void> }

export class MemorySink implements Sink {
  files = new Map<string, Buffer>();
  describe() { return 'memory'; }
  async put(name: string, body: Uint8Array | string) { this.files.set(name, Buffer.from(body)); }
}

/** Local directory sink: emulator only (the CLI refuses it for production through assertSinkAllowed). */
export class LocalDirSink implements Sink {
   dir: string; constructor(dir: string) { this.dir = dir;}
  describe() { return `dir:${this.dir}`; }
  async put(name: string, body: Uint8Array | string) {
    const full = normalize(join(this.dir, name));
    if (!full.startsWith(normalize(this.dir) + sep)) throw new Error('sink: path escapes the directory');
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, body);
  }
}

export interface GcsBucketLike { name: string; file(name: string): { save(body: Uint8Array | string, opts?: unknown): Promise<unknown> } }
/** gs://bucket/prefix sink. The bucket handle must come from an UNWRAPPED, separate app (the source app is read-only). */
export class GcsSink implements Sink {
   bucket: GcsBucketLike; prefix: string; constructor(bucket: GcsBucketLike, prefix: string) { this.bucket = bucket; this.prefix = prefix;}
  describe() { return `gs://${this.bucket.name}/${this.prefix}`; }
  async put(name: string, body: Uint8Array | string) {
    await this.bucket.file(`${this.prefix}${name}`).save(body, { resumable: false });
  }
}

export function parseGsUrl(url: string): { bucket: string; prefix: string } {
  const m = /^gs:\/\/([a-z0-9][a-z0-9._-]{1,220})\/(.+)$/.exec(url);
  if (!m) throw new Error('export target must be gs://bucket/prefix (a prefix is required)');
  return { bucket: m[1], prefix: m[2].endsWith('/') ? m[2] : `${m[2]}/` };
}
/** The export bucket must not be one of the project's own Storage buckets (never write into the source). */
export function assertExportBucket(bucket: string, projectId: string): void {
  const own = [`${projectId}.appspot.com`, `${projectId}.firebasestorage.app`, projectId];
  if (own.includes(bucket)) throw new Error(`export bucket ${bucket} is the source project's own bucket`);
}

export interface ManifestFile { name: string; kind: 'firestore-jsonl' | 'storage-object' | 'auth-jsonl'; template?: string; docs?: number; bytes: number; sha256: string; contentType?: string | null }
export interface Manifest {
  kind: 'afro-cms-firebase-export'; version: 1; projectId: string; exportedAt: string;
  files: ManifestFile[]; phantomParents: number; totals: { firestoreDocs: number; storageObjects: number; authUsers: number };
  /** sha256 over {projectId, files}; independent of exportedAt. RUN_ID is derived from this. */
  manifestSha256: string;
}

export const manifestHash = (projectId: string, files: ManifestFile[]): string =>
  sha256Hex(JSON.stringify({ projectId, files: [...files].sort((a, b) => (a.name < b.name ? -1 : 1)).map((f) => [f.name, f.kind, f.bytes, f.sha256]) }));

const PART_LIMIT = 32 * 1024 * 1024;
const safeName = (tpl: string) => tpl.replace(/[{}]/g, '').replace(/\//g, '__');

export interface ExportInput { projectId: string; db: FsLike; bucket?: BucketLike; auth?: AuthLike; sink: Sink; now?: () => Date }

export async function runExport(inp: ExportInput): Promise<Manifest> {
  const files: ManifestFile[] = [];
  const parts = new Map<string, { tpl: string; n: number; lines: string[]; bytes: number; docs: number }>();
  let totalDocs = 0, phantoms = 0;
  const flush = async (key: string, final: boolean) => {
    const p = parts.get(key)!;
    if (!p.lines.length) return;
    const name = `firestore/${safeName(p.tpl)}.part${String(p.n).padStart(3, '0')}.jsonl`;
    const body = Buffer.from(p.lines.join('\n') + '\n', 'utf8');
    await inp.sink.put(name, body);
    files.push({ name, kind: 'firestore-jsonl', template: p.tpl, docs: p.docs, bytes: body.length, sha256: sha256Hex(body) });
    p.n++; p.lines = []; p.bytes = 0; p.docs = 0;
    if (final) parts.delete(key);
  };
  await scanFirestore(inp.db, {
    async onDoc(d) {
      totalDocs++;
      const tpl = templateOf(d.path);
      const p = parts.get(tpl) ?? { tpl, n: 0, lines: [], bytes: 0, docs: 0 };
      parts.set(tpl, p);
      const line = `{"p":${JSON.stringify(d.path)},"d":${stringifyTyped(d.data)}}`;
      p.lines.push(line); p.bytes += line.length + 1; p.docs++;
      if (p.bytes >= PART_LIMIT) await flush(tpl, false);
    },
    onPhantom() { phantoms++; },
  });
  for (const key of [...parts.keys()].sort()) await flush(key, true);

  let objects = 0;
  if (inp.bucket) {
    await scanStorage(inp.bucket, async (f) => {
      const [buf] = await f.download();
      const name = `storage/${f.name}`;
      await inp.sink.put(name, buf);
      files.push({ name, kind: 'storage-object', bytes: buf.length, sha256: sha256Hex(buf), contentType: f.metadata?.contentType ?? null });
      objects++;
    });
  }
  let users = 0;
  if (inp.auth) {
    const lines: string[] = [];
    await scanAuth(inp.auth, (u) => { users++; lines.push(JSON.stringify({ uid: u.uid, email: u.email ?? '', emailVerified: !!u.emailVerified, disabled: !!u.disabled })); });
    lines.sort();
    const body = Buffer.from(lines.join('\n') + (lines.length ? '\n' : ''), 'utf8');
    await inp.sink.put('auth/users.jsonl', body);
    files.push({ name: 'auth/users.jsonl', kind: 'auth-jsonl', docs: users, bytes: body.length, sha256: sha256Hex(body) });
  }
  files.sort((a, b) => (a.name < b.name ? -1 : 1));
  const manifest: Manifest = {
    kind: 'afro-cms-firebase-export', version: 1, projectId: inp.projectId, exportedAt: (inp.now?.() ?? new Date()).toISOString(), files,
    phantomParents: phantoms, totals: { firestoreDocs: totalDocs, storageObjects: objects, authUsers: users }, manifestSha256: manifestHash(inp.projectId, files),
  };
  await inp.sink.put('manifest.json', JSON.stringify(manifest, null, 1));
  return manifest;
}

/** What may be printed to the terminal about an export: counts only. */
export const exportSummary = (m: Manifest) => ({ projectId: m.projectId, files: m.files.length, ...m.totals, phantomParents: m.phantomParents, manifestSha256: m.manifestSha256 });
