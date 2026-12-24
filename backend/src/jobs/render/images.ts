// U3e render: ImageProcessor port (render Lambda side) + sharp adapter. Ports: functions/src/cms/image.ts (CMS asset: WebP, <=2560 edge, EXIF/GPS/ICC dropped, 40 Mpx)
// and functions/src/present/resize.ts (screenshot: width<=1280, height<=8000, JPEG q80 mozjpeg, metadata dropped). sharp is loaded on first use; jobs run one at a time.
import { ImageRejected } from '../../api/cms/services.ts';
import { createHash } from 'node:crypto';
import { sniffImageMime } from '../../shared/vendor/presentContract.ts';
import { STUDIO_IMAGE_LIMITS, sniffStudioImageMime } from '../../shared/vendor/studioAiImages.ts';
import type { StudioImageMime } from '../../shared/vendor/studioAiImages.ts';

export const CMS_MAX_EDGE = 2560;
export const CMS_MAX_PIXELS = 40_000_000;
export const CMS_MAX_BYTES = 5 * 1024 * 1024;
export const SHOT_MAX_WIDTH = 1280;
export const SHOT_MAX_HEIGHT = 8000;
export const SHOT_LIMIT_PIXELS = 2560 * 24000;

export interface ImageProcessor {
  /** CMS asset: re-encode to WebP. Throws ImageRejected(reason: empty | too-large | format | pixels | unreadable). */
  cmsAsset(bytes: Uint8Array): Promise<{ bytes: Uint8Array; width: number; height: number }>;
  /** Present screenshot: shrink to <=1280 wide (<=8000 high) JPEG. */
  resizeScreenshot(bytes: Uint8Array): Promise<{ bytes: Uint8Array; mime: 'image/jpeg' }>;
  /** Studio image (functions/src/studioAi/images.ts reencodeStudioImage): sniff PNG/JPEG/WebP only, EXIF/GPS/ICC dropped, <=8 Mpx, width<=1200 (then 800), <=300 KB, alpha => WebP else JPEG. null = not acceptable (never throws). */
  reencodeStudio(bytes: Uint8Array): Promise<{ sha: string; mime: StudioImageMime; w: number; h: number; bytes: Uint8Array } | null>;
  /** Present Before photo (functions/src/present/shrink.ts shrinkImage): to <= maxBytes (width 1200 then 800; alpha => WebP else JPEG). Throws ImageRejected('format' | 'too-large' | 'unreadable'). */
  shrinkImage(bytes: Uint8Array, maxBytes: number): Promise<{ bytes: Uint8Array; mime: 'image/jpeg' | 'image/webp' }>;
}
export const SHRINK_LIMIT_INPUT_PIXELS = { jpeg: 8192 * 8192, other: 4096 * 4096 } as const;
export const SHRINK_STEPS = [{ width: 1200, quality: 70 }, { width: 800, quality: 60 }] as const;
const STUDIO_STEPS = [{ width: STUDIO_IMAGE_LIMITS.maxWidth, quality: 78 }, { width: STUDIO_IMAGE_LIMITS.fallbackWidth, quality: 65 }] as const;

interface Chain {
  metadata(): Promise<{ format?: string; width?: number; height?: number; orientation?: number; hasAlpha?: boolean }>;
  rotate(): Chain;
  resize(o: Record<string, unknown>): Chain;
  extract(o: { left: number; top: number; width: number; height: number }): Chain;
  flatten(o: { background: string }): Chain;
  webp(o: { quality: number; alphaQuality?: number }): Chain;
  jpeg(o: { quality: number; mozjpeg: boolean }): Chain;
  toBuffer(o?: { resolveWithObject: true }): Promise<Buffer & { data?: Buffer; info?: { width: number; height: number } }>;
}
export type SharpFn = ((input: Uint8Array, opts: Record<string, unknown>) => Chain) & { cache(on: boolean): unknown };

async function defaultSharp(): Promise<SharpFn> {
  const m = (await import('sharp')) as unknown as { default?: SharpFn } & SharpFn;
  const s = (m.default ?? m) as SharpFn;
  s.cache(false);
  return s;
}

export function createSharpProcessor(deps: { loadSharp?: () => Promise<SharpFn> } = {}): ImageProcessor {
  let loaded: Promise<SharpFn> | undefined;
  const sharp = (): Promise<SharpFn> => (loaded ??= (deps.loadSharp ?? defaultSharp)());
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T,>(job: () => Promise<T>): Promise<T> => { const run = queue.then(job); queue = run.catch(() => undefined); return run; };
  return {
    cmsAsset: (bytes) => serial(async () => {
      if (bytes.length === 0) throw new ImageRejected('empty');
      if (bytes.length > CMS_MAX_BYTES) throw new ImageRejected('too-large');
      // SEC-M3: only PNG / JPEG / WebP (what the Firebase side accepts) may reach libvips; the first bytes decide, never the file name or declared type
      if (sniffImageMime(bytes) === null) throw new ImageRejected('format');
      const s = await sharp();
      const opts = { limitInputPixels: CMS_MAX_PIXELS, failOn: 'error', pages: 1, animated: false };
      let meta: { format?: string; width?: number; height?: number };
      try { meta = await s(bytes, opts).metadata(); } catch { throw new ImageRejected('unreadable'); }
      if (meta.format !== 'jpeg' && meta.format !== 'png' && meta.format !== 'webp') throw new ImageRejected('format');
      if ((meta.width ?? 0) * (meta.height ?? 0) > CMS_MAX_PIXELS) throw new ImageRejected('pixels');
      try {
        const r = await s(bytes, opts).rotate().resize({ width: CMS_MAX_EDGE, height: CMS_MAX_EDGE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
        return { bytes: new Uint8Array(r.data as Buffer), width: (r.info as { width: number }).width, height: (r.info as { height: number }).height };
      } catch { throw new ImageRejected('unreadable'); }
    }),
    resizeScreenshot: (bytes) => serial(async () => {
      const s = await sharp();
      const opts = { limitInputPixels: SHOT_LIMIT_PIXELS, failOn: 'error', sequentialRead: true };
      const meta = await s(bytes, opts).metadata();
      const turned = typeof meta.orientation === 'number' && meta.orientation >= 5 && meta.orientation <= 8;
      const w = (turned ? meta.height : meta.width) ?? 0;
      const h = (turned ? meta.width : meta.height) ?? 0;
      if (!w || !h) throw new Error('no-dimensions');
      const tw = Math.min(w, SHOT_MAX_WIDTH);
      const th = Math.max(1, Math.round((h * tw) / w));
      let img = s(bytes, opts).rotate();
      if (tw !== w) img = img.resize({ width: tw, height: th, fit: 'fill', withoutEnlargement: true });
      if (th > SHOT_MAX_HEIGHT) img = img.extract({ left: 0, top: 0, width: tw, height: SHOT_MAX_HEIGHT });
      const out = await img.flatten({ background: '#ffffff' }).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
      return { bytes: new Uint8Array(out), mime: 'image/jpeg' as const };
    }),
    reencodeStudio: (bytes) => serial(async () => {
      const L = STUDIO_IMAGE_LIMITS;
      if (bytes.length === 0 || bytes.length > L.fetchBytes || sniffStudioImageMime(bytes) === null) return null;
      try {
        const s = await sharp();
        const kind = sniffStudioImageMime(bytes);
        const limit = kind === 'image/jpeg' ? SHRINK_LIMIT_INPUT_PIXELS.jpeg : SHRINK_LIMIT_INPUT_PIXELS.other;
        const opts = { limitInputPixels: limit, failOn: 'error', sequentialRead: true };
        const meta = await s(bytes, opts).metadata();
        if (meta.format !== 'jpeg' && meta.format !== 'png' && meta.format !== 'webp') return null;
        if (!meta.width || !meta.height || meta.width * meta.height > limit) return null;
        const alpha = meta.hasAlpha === true;
        for (const step of STUDIO_STEPS) {
          const chain = s(bytes, opts).rotate().resize({ width: step.width, height: Math.max(1, Math.floor(L.maxPixels / step.width)), fit: 'inside', withoutEnlargement: true });
          const r = await (alpha ? chain.webp({ quality: step.quality, alphaQuality: 80 }) : chain.jpeg({ quality: step.quality, mozjpeg: true })).toBuffer({ resolveWithObject: true });
          const data = new Uint8Array(r.data as Buffer), info = r.info as { width: number; height: number };
          const mime = sniffStudioImageMime(data);
          if (mime === null || data.length === 0 || data.length > L.eachBytes || info.width * info.height > L.maxPixels) continue;
          return { sha: createHash('sha256').update(data).digest('hex'), mime, w: info.width, h: info.height, bytes: data };
        }
        return null;
      } catch { return null; }
    }),
    shrinkImage: (bytes, maxBytes) => serial(async () => {
      const mime = sniffImageMime(bytes);
      if (mime === null) throw new ImageRejected('format');
      const s = await sharp();
      const opts = { limitInputPixels: mime === 'image/jpeg' ? SHRINK_LIMIT_INPUT_PIXELS.jpeg : SHRINK_LIMIT_INPUT_PIXELS.other, failOn: 'error', sequentialRead: true };
      let alpha: boolean;
      try { alpha = (await s(bytes, opts).metadata()).hasAlpha === true; } catch { throw new ImageRejected('unreadable'); }
      for (const step of SHRINK_STEPS) {
        let out: Buffer;
        try {
          const chain = s(bytes, opts).rotate().resize({ width: step.width, withoutEnlargement: true });
          out = (await (alpha ? chain.webp({ quality: step.quality, alphaQuality: 80 }) : chain.jpeg({ quality: step.quality, mozjpeg: true })).toBuffer()) as Buffer;
        } catch { throw new ImageRejected('unreadable'); }
        if (out.length > 0 && out.length <= maxBytes) return { bytes: new Uint8Array(out), mime: alpha ? 'image/webp' as const : 'image/jpeg' as const };
      }
      throw new ImageRejected('too-large');
    }),
  };
}
