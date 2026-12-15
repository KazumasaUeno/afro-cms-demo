/**
 * 0.66.0 自由設計の写真をブラウザーで圧縮する（canvas → WebP。長辺 ≤ photoLongEdge・品質は freeDesignModel の段階）。
 * EXIF の向きは createImageBitmap(file, { imageOrientation: 'from-image' }) で直す（使えないブラウザーは <img> の読み込みに任せる＝今のブラウザーは既定で向きを直す）
 */
import { COMPRESS_ERROR_TEXT, encodeWithinLimit, photoBase64Of, scaledSize } from './freeDesignModel';

export type CompressResult = { ok: true; src: string; data: string } | { ok: false; message: string };

async function decode(file: Blob): Promise<{ source: CanvasImageSource; w: number; h: number; close: () => void } | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bmp, w: bmp.width, h: bmp.height, close: () => bmp.close() };
    } catch {
      // 下の <img> で試す
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { source: img, w: img.naturalWidth, h: img.naturalHeight, close: () => undefined };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const toBlob = (canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> =>
  new Promise((resolve) => canvas.toBlob((b) => resolve(b && b.type === 'image/webp' ? b : null), 'image/webp', quality));

const toDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

export async function compressPhoto(file: File): Promise<CompressResult> {
  if (!file.type.startsWith('image/')) return { ok: false, message: COMPRESS_ERROR_TEXT['not-image'] };
  const img = await decode(file);
  if (!img || img.w <= 0 || img.h <= 0) return { ok: false, message: COMPRESS_ERROR_TEXT['encode-failed'] };
  try {
    const size = scaledSize(img.w, img.h);
    const canvas = document.createElement('canvas');
    canvas.width = size.w;
    canvas.height = size.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { ok: false, message: COMPRESS_ERROR_TEXT['encode-failed'] };
    ctx.drawImage(img.source, 0, 0, size.w, size.h);
    const out = await encodeWithinLimit((q) => toBlob(canvas, q));
    if (!out.ok) return { ok: false, message: COMPRESS_ERROR_TEXT[out.reason] };
    const src = await toDataUrl(out.value);
    const data = photoBase64Of(src);
    return data ? { ok: true, src, data } : { ok: false, message: COMPRESS_ERROR_TEXT['encode-failed'] };
  } finally {
    img.close();
  }
}
