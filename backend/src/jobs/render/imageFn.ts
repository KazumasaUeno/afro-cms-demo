// U3e D1: image function core (sharp only, NO Chromium). Reads the staged upload from S3 by key and writes the processed asset itself, both with the TENANT credential
// (brokered per org: no global role, no bucket-wide grant). Event: { op:'image.cms', org, srcKey, dstKey }. Result: dimensions + size + sha256 only (never bytes, keys or library text).
import { createHash } from 'node:crypto';
import { ImageRejected } from '../../api/cms/services.ts';
import type { ObjectStore } from '../../api/cms/services.ts';
import { ORG_ID_RE } from '../../platform/keys.ts';
import type { ImageProcessor } from './images.ts';

export type ImageEvent = { op: 'image.cms'; org: string; srcKey: string; dstKey: string };
export type ImageResult = { ok: true; width: number; height: number; size: number; contentHash: string } | { ok: false; code: string; reason?: string };
const BAD: ImageResult = { ok: false, code: 'bad-request' };
const SEG = '[A-Za-z0-9_-]{1,100}';

export async function handleImage(ev: unknown, deps: { images: () => ImageProcessor; store: (org: string) => Pick<ObjectStore, 'get' | 'put'>; log?: (code: string, f?: Record<string, unknown>) => void }): Promise<ImageResult> {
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
