// U3e render: ImageProcessor port (render Lambda side) + sharp adapter. Ports: functions/src/cms/image.ts (CMS asset: WebP, <=2560 edge, EXIF/GPS/ICC dropped, 40 Mpx)
// and functions/src/present/resize.ts (screenshot: width<=1280, height<=8000, JPEG q80 mozjpeg, metadata dropped). sharp is loaded on first use; jobs run one at a time.
import { ImageRejected } from '../../api/cms/services.ts';
import { sniffImageMime } from '../../shared/vendor/presentContract.ts';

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
}

interface Chain {
  metadata(): Promise<{ format?: string; width?: number; height?: number; orientation?: number }>;
  rotate(): Chain;
  resize(o: Record<string, unknown>): Chain;
  extract(o: { left: number; top: number; width: number; height: number }): Chain;
  flatten(o: { background: string }): Chain;
  webp(o: { quality: number }): Chain;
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
  };
}
