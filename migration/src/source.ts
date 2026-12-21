// Reads an F1 export (manifest + typed JSONL + storage objects + auth users) back, verifying every file against the manifest sha256.
// Read only. Real data is read from a gs:// export bucket by a process that runs in the cloud (PLAN 9.5), never copied to this PC.
import { readFile, readdir } from 'node:fs/promises';
import { join, normalize, sep } from 'node:path';
import { manifestHash, type Manifest, type MemorySink } from './export.ts';
import type { AuthRec, SrcDoc, StorageObj } from './transform.ts';
import { sha256Hex, type Typed } from './typed.ts';

export interface ExportSource { read(name: string): Promise<Buffer> }

export class DirSource implements ExportSource {
  dir: string;
  constructor(dir: string) { this.dir = dir; }
  async read(name: string): Promise<Buffer> {
    const full = normalize(join(this.dir, name));
    if (!full.startsWith(normalize(this.dir) + sep)) throw new Error('source: path escapes the directory');
    return readFile(full);
  }
}
export class MemorySource implements ExportSource {
  files: Map<string, Buffer>;
  constructor(sink: Pick<MemorySink, 'files'>) { this.files = sink.files; }
  async read(name: string): Promise<Buffer> { const b = this.files.get(name); if (!b) throw new Error('source: missing file'); return b; }
}
export interface GcsReadBucketLike { file(name: string): { download(): Promise<[Buffer]> } }
export class GcsSource implements ExportSource {
  bucket: GcsReadBucketLike; prefix: string;
  constructor(bucket: GcsReadBucketLike, prefix: string) { this.bucket = bucket; this.prefix = prefix; }
  async read(name: string): Promise<Buffer> { const [b] = await this.bucket.file(`${this.prefix}${name}`).download(); return b; }
}

export interface LoadedExport { manifest: Manifest; docs: SrcDoc[]; auth: AuthRec[]; storage: StorageObj[] }

export async function loadExport(src: ExportSource): Promise<LoadedExport> {
  const manifest = JSON.parse((await src.read('manifest.json')).toString('utf8')) as Manifest;
  if (manifest.kind !== 'afro-cms-firebase-export' || manifest.version !== 1) throw new Error('export: not an afro-cms export manifest v1');
  if (manifestHash(manifest.projectId, manifest.files) !== manifest.manifestSha256) throw new Error('export: manifestSha256 does not match the file list');
  const docs: SrcDoc[] = []; const auth: AuthRec[] = []; const storage: StorageObj[] = [];
  for (const f of manifest.files) {
    const body = await src.read(f.name);
    if (body.length !== f.bytes || sha256Hex(body) !== f.sha256) throw new Error(`export: file content differs from the manifest (${f.kind})`);
    if (f.kind === 'storage-object') storage.push({ name: f.name.slice('storage/'.length), body });
    else for (const line of body.toString('utf8').split('\n')) {
      if (!line) continue;
      const o = JSON.parse(line);
      if (f.kind === 'firestore-jsonl') docs.push({ path: o.p as string, d: o.d as Record<string, Typed> });
      else auth.push({ uid: o.uid, email: o.email, disabled: !!o.disabled });
    }
  }
  return { manifest, docs, auth, storage };
}
