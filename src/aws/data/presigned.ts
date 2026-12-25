// Presigned GET helper (backend amend-6/7: the API returns a 120 s URL, never the body). The URL is NOT a credential for the API: no Authorization header is sent to the object store.
// A URL that expired (or was refused: 403 / 400 from S3) is asked for again ONCE; the caller supplies `ask` so every retry is a new API call.
export type FetchFn = typeof fetch;
export interface UrlGrant { url: string; expiresInSec?: number }

export class PresignedReadError extends Error {
  status: number;
  constructor(status: number) { super(`presigned read failed (${status})`); this.name = 'PresignedReadError'; this.status = status; }
}

async function readOnce(url: string, as: 'text' | 'bytes', f: FetchFn): Promise<string | Uint8Array> {
  let res: Response;
  try { res = await f(url, { method: 'GET', credentials: 'omit', cache: 'no-store' }); } catch { throw new PresignedReadError(0); }
  if (!res.ok) throw new PresignedReadError(res.status);
  return as === 'text' ? res.text() : new Uint8Array(await res.arrayBuffer());
}

/** ask() -> grant -> GET; one re-ask when the object store says the URL is no longer good. */
export async function readGranted(ask: () => Promise<UrlGrant>, as: 'text' | 'bytes', f: FetchFn = fetch.bind(globalThis)): Promise<string | Uint8Array> {
  const g = await ask();
  try { return await readOnce(g.url, as, f); } catch (e) {
    if (e instanceof PresignedReadError && (e.status === 403 || e.status === 400 || e.status === 401)) return readOnce((await ask()).url, as, f);
    throw e;
  }
}
export const readGrantedText = async (ask: () => Promise<UrlGrant>, f?: FetchFn): Promise<string> => (await readGranted(ask, 'text', f)) as string;
export const readGrantedBytes = async (ask: () => Promise<UrlGrant>, f?: FetchFn): Promise<Uint8Array> => (await readGranted(ask, 'bytes', f)) as Uint8Array;
