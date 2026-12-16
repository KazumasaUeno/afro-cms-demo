/** 画像の取り込み（DATA §2.9・ST-08）。形式は宣言でなく sharp の metadata().format で判定。再エンコードで Exif・GPS・ICC を落とす */
import sharp from 'sharp';
import { CmsError, fail, ID_RE } from './common';

export const MAX_STAGING_BYTES = 20 * 1024 * 1024;
const MAX_PIXELS = 40_000_000; // limitInputPixels と同じ値
const MAX_EDGE = 2560;

export function stagingPath(o: { projectId: string; uploadId: string; callerUid: string }): string {
  for (const k of ['projectId', 'callerUid', 'uploadId'] as const) if (typeof o[k] !== 'string' || !ID_RE.test(o[k])) fail('invalid-argument', k);
  return `cms-uploads/${o.projectId}/${o.callerUid}/${o.uploadId}`;
}

export interface ProcessedImage { format: 'webp' | 'jpeg'; bytes: Buffer; width: number; height: number }

export async function processImage(o: { bytes: Buffer; projectId: string; uploadId: string; callerUid: string; pathUid: string; declaredMime?: string }): Promise<ProcessedImage> {
  if (o.pathUid !== o.callerUid) fail('permission-denied');
  stagingPath(o);
  if (!Buffer.isBuffer(o.bytes) || o.bytes.length === 0) fail('invalid-argument', 'empty');
  if (o.bytes.length > MAX_STAGING_BYTES) fail('resource-exhausted', 'too-large');
  const opts = { limitInputPixels: 40_000_000, failOn: 'error' as const, pages: 1, animated: false };
  try {
    const meta = await sharp(o.bytes, opts).metadata();
    if (meta.format !== 'jpeg' && meta.format !== 'png' && meta.format !== 'webp') fail('invalid-argument', 'format');
    if ((meta.width ?? 0) * (meta.height ?? 0) > MAX_PIXELS) fail('invalid-argument', 'pixels');
    const r = await sharp(o.bytes, opts).rotate().resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
    return { format: 'webp', bytes: r.data, width: r.info.width, height: r.info.height };
  } catch (e) {
    if (e instanceof CmsError) throw e;
    return fail('invalid-argument', 'unreadable');
  }
}
