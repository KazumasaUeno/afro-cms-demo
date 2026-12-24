// U3e D1: image function core (sharp only, NO Chromium). Reads the staged upload from S3 by key and writes the processed asset itself, both with the TENANT credential
// (brokered per org: no global role, no bucket-wide grant). Event: { op:'image.cms', org, srcKey, dstKey }. Result: dimensions + size + sha256 only (never bytes, keys or library text).
import { createHash } from 'node:crypto';
import { ImageRejected } from '../../api/cms/services.ts';
import type { ObjectStore } from '../../api/cms/services.ts';
import { ORG_ID_RE, PROJECT_ID_RE } from '../../platform/keys.ts';
import type { ImageProcessor } from './images.ts';

export type ImageEvent = { op: 'image.cms'; org: string; srcKey: string; dstKey: string };
export type ImageResult = { ok: true; width: number; height: number; size: number; contentHash: string } | { ok: false; code: string; reason?: string };
const BAD: ImageResult = { ok: false, code: 'bad-request' };
const SEG = '[A-Za-z0-9_-]{1,100}';

export async function handleImage(ev: unknown, deps: { images: () => Pick<ImageProcessor, 'cmsAsset'>; store: (org: string) => Pick<ObjectStore, 'get' | 'put'>; log?: (code: string, f?: Record<string, unknown>) => void }): Promise<ImageResult> {
  if (!ev || typeof ev !== 'object') return BAD;
  const e = ev as Record<string, unknown>;
  if (e.op !== 'image.cms' || typeof e.org !== 'string' || !ORG_ID_RE.test(e.org) || typeof e.srcKey !== 'string' || typeof e.dstKey !== 'string') return BAD;
  // fixed key shapes only (objects.ts OBJ.staging / OBJ.asset): the function can neither read nor write anything else, whatever the caller sends
  const src = new RegExp(`^t/${e.org}/cms-uploads/${SEG}/${SEG}/${SEG}$`);
  const dst = new RegExp(`^t/${e.org}/cms/${SEG}/assets/${SEG}/main\\.webp$`);
  if (!src.test(e.srcKey) || !dst.test(e.dstKey)) return BAD;
  try {
    const store = deps.store(e.org);
    const obj = await store.get(e.srcKey);
    if (!obj) return { ok: false, code: 'not-found' };
    const r = await deps.images().cmsAsset(obj.body);
    await store.put(e.dstKey, r.bytes, 'image/webp'); // untagged: the asset is the permanent copy
    return { ok: true, width: r.width, height: r.height, size: r.bytes.length, contentHash: createHash('sha256').update(r.bytes).digest('hex') };
  } catch (err) {
    if (err instanceof ImageRejected) return { ok: false, code: 'rejected', reason: err.reason };
    deps.log?.('failed', { op: 'image.cms' }); // fixed code only
    return { ok: false, code: 'failed' };
  }
}

// ---- U3e part 2: studio / present image ops (same function, same tenant credential, fixed key shapes) ----------------------------------------------
export type StudioImageEvent = { op: 'image.studio'; org: string; pid: string; pageKey: string; srcKey: string };
export type StudioImageResult = { ok: true; sha: string; mime: 'image/webp' | 'image/jpeg' | 'image/png'; w: number; h: number; bytes: number; dstKey: string } | { ok: false; code: string };
export type ShrinkEvent = { op: 'image.shrink'; org: string; runId: string; srcKey: string; dstKey: string; maxBytes: number };
export type ShrinkResult = { ok: true; mime: 'image/jpeg' | 'image/webp'; bytes: number; contentHash: string } | { ok: false; code: string; reason?: string };
const EXT = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' } as const;
type Deps = { images: () => Pick<ImageProcessor, 'reencodeStudio' | 'shrinkImage'>; store: (org: string) => Pick<ObjectStore, 'get' | 'put'>; log?: (code: string, f?: Record<string, unknown>) => void };

/** Reads t/{org}/p/{pid}/studio/work/{id} (the generator's raw image), re-encodes (300 KB / 1200 px / EXIF dropped) and writes the content-addressed t/{org}/p/{pid}/studio/pages/{pageKey}/img/{sha}.{ext} (create-only: the same sha is the same bytes). */
export async function handleStudioImage(ev: unknown, deps: Deps): Promise<StudioImageResult> {
  const e = (ev && typeof ev === 'object' ? ev : {}) as Record<string, unknown>;
  const BADS: StudioImageResult = { ok: false, code: 'bad-request' };
  if (e.op !== 'image.studio' || typeof e.org !== 'string' || !ORG_ID_RE.test(e.org) || typeof e.pid !== 'string' || !PROJECT_ID_RE.test(e.pid) || typeof e.pageKey !== 'string' || !/^a-[a-z0-9-]{1,40}$/.test(e.pageKey) || typeof e.srcKey !== 'string') return BADS;
  if (!new RegExp(`^t/${e.org}/p/${e.pid}/studio/work/${SEG}$`).test(e.srcKey)) return BADS;
  try {
    const store = deps.store(e.org);
    const obj = await store.get(e.srcKey);
    if (!obj) return { ok: false, code: 'not-found' };
    const r = await deps.images().reencodeStudio(obj.body);
    if (!r) return { ok: false, code: 'rejected' };
    const dstKey = `t/${e.org}/p/${e.pid}/studio/pages/${e.pageKey}/img/${r.sha}.${EXT[r.mime]}`;
    await store.put(dstKey, r.bytes, r.mime);
    return { ok: true, sha: r.sha, mime: r.mime, w: r.w, h: r.h, bytes: r.bytes.length, dstKey };
  } catch { deps.log?.('failed', { op: 'image.studio' }); return { ok: false, code: 'failed' }; }
}

/** Present Before photo: t/{org}/present/{runId}/work/{id} -> shrunk t/{org}/present/{runId}/{name}. */
export async function handleShrink(ev: unknown, deps: Deps): Promise<ShrinkResult> {
  const e = (ev && typeof ev === 'object' ? ev : {}) as Record<string, unknown>;
  const BADS: ShrinkResult = { ok: false, code: 'bad-request' };
  if (e.op !== 'image.shrink' || typeof e.org !== 'string' || !ORG_ID_RE.test(e.org) || typeof e.runId !== 'string' || !/^r[0-9a-f]{39}$/.test(e.runId) || typeof e.srcKey !== 'string' || typeof e.dstKey !== 'string'
    || typeof e.maxBytes !== 'number' || !Number.isInteger(e.maxBytes) || e.maxBytes < 1000 || e.maxBytes > 1_000_000) return BADS;
  if (!new RegExp(`^t/${e.org}/present/${e.runId}/work/${SEG}$`).test(e.srcKey) || !new RegExp(`^t/${e.org}/present/${e.runId}/[A-Za-z0-9._-]{1,100}$`).test(e.dstKey)) return BADS;
  try {
    const store = deps.store(e.org);
    const obj = await store.get(e.srcKey);
    if (!obj) return { ok: false, code: 'not-found' };
    const r = await deps.images().shrinkImage(obj.body, e.maxBytes);
    await store.put(e.dstKey, r.bytes, r.mime);
    return { ok: true, mime: r.mime, bytes: r.bytes.length, contentHash: createHash('sha256').update(r.bytes).digest('hex') };
  } catch (err) {
    if (err instanceof ImageRejected) return { ok: false, code: 'rejected', reason: err.reason };
    deps.log?.('failed', { op: 'image.shrink' });
    return { ok: false, code: 'failed' };
  }
}
