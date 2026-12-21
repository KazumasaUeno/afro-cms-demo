// Firestore / Storage / Auth walkers. They only call read APIs and expect objects that came through readOnly().
import { toTyped, type Typed } from './typed.ts';

export interface ScannedDoc { path: string; data: Typed }

/** Minimal shapes of the admin SDK that we use (lets tests pass fakes). */
export interface FsLike {
  listCollections(): Promise<Array<{ id: string; path: string; listDocuments(): Promise<DocRefLike[]> }>>;
  getAll(...refs: DocRefLike[]): Promise<Array<{ exists: boolean; ref: DocRefLike; data(): any }>>;
}
export interface DocRefLike { path: string; listCollections(): Promise<Array<{ id: string; path: string; listDocuments(): Promise<DocRefLike[]> }>> }

export interface ScanHandlers {
  onDoc(d: ScannedDoc): void | Promise<void>;
  /** a parent path that has sub-collections but no document of its own (counted by template only) */
  onPhantom?(path: string): void;
}

/** Walk every document (and phantom parent) of the database. Documents are read in batches of `batch`. */
export async function scanFirestore(db: FsLike, h: ScanHandlers, batch = 200): Promise<void> {
  const queue: Array<{ listDocuments(): Promise<DocRefLike[]> }> = [...(await db.listCollections())];
  while (queue.length) {
    const col = queue.shift()!;
    const refs = await col.listDocuments();
    for (let i = 0; i < refs.length; i += batch) {
      const chunk = refs.slice(i, i + batch);
      const snaps = await db.getAll(...chunk);
      for (const s of snaps) {
        if (s.exists) await h.onDoc({ path: s.ref.path, data: toTyped(s.data()) });
        else h.onPhantom?.(s.ref.path);
      }
      for (const r of chunk) queue.push(...(await r.listCollections()));
    }
  }
}

export interface StorageFileLike { name: string; metadata?: { size?: string | number; md5Hash?: string; contentType?: string }; download(): Promise<[Uint8Array]> }
export interface BucketLike { getFiles(opts?: any): Promise<[StorageFileLike[], ...unknown[]]> }

export async function scanStorage(bucket: BucketLike, onFile: (f: StorageFileLike) => void | Promise<void>): Promise<void> {
  const [files] = await bucket.getFiles({ autoPaginate: true });
  for (const f of files) if (!f.name.endsWith('/')) await onFile(f);
}

export interface AuthUserLike { uid: string; email?: string; disabled?: boolean; emailVerified?: boolean }
export interface AuthLike { listUsers(max?: number, token?: string): Promise<{ users: AuthUserLike[]; pageToken?: string }> }

export async function scanAuth(auth: AuthLike, onUser: (u: AuthUserLike) => void | Promise<void>): Promise<void> {
  let token: string | undefined;
  do {
    const r = await auth.listUsers(1000, token);
    for (const u of r.users) await onUser(u);
    token = r.pageToken;
  } while (token);
}
