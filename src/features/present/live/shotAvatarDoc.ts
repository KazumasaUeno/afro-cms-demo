import { useEffect, useState } from 'react';

/**
 * 0.68.2: After がスクリーンショット表示になるとき（Gemini 案は画像の枠が無く shownAfterView が null）でも AI アバターを出すための部品。
 * 画面が持つスクリーンショットは blob: URL。枠サイト（別オリジン・CSP img-src は data: のみ）は blob: を読めないので、
 * canvas で data: URL（JPEG）にしてから、画像 1 枚だけの HTML に包んで枠へ渡す（枠の shell.js が <img> を残し、widget.js を足す）
 */

/** canvas の上限（面積。ブラウザの上限 16,777,216 px を超えないように縮める） */
const MAX_AREA = 16_000_000;
const MAX_SIDE = 16_000;

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** スクリーンショット 1 枚だけの HTML（幅いっぱい・余白なし）。dataUrl は data:image/ のものだけ受ける（それ以外は null） */
export function shotAvatarHtml(dataUrl: string | null | undefined, alt: string): string | null {
  if (!dataUrl || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) return null;
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(alt)}</title>`
    + `<style>html,body{margin:0;padding:0;background:#fff}img{display:block;width:100%;height:auto}</style></head><body><img src="${dataUrl}" alt="${esc(alt)}"></body></html>`;
}

/** 縮小後の大きさ（上限を超えるときだけ縮める） */
export function shotCanvasSize(w: number, h: number): { w: number; h: number } | null {
  if (!(w > 0) || !(h > 0)) return null;
  const k = Math.min(1, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_AREA / (w * h)));
  return { w: Math.max(1, Math.floor(w * k)), h: Math.max(1, Math.floor(h * k)) };
}

/** blob: URL → data: URL（JPEG）。失敗は null（呼び出し側は今までのスクリーンショット表示のまま） */
function toDataUrl(src: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const size = shotCanvasSize(img.naturalWidth, img.naturalHeight);
        if (!size) return resolve(null);
        const cv = document.createElement('canvas');
        cv.width = size.w; cv.height = size.h;
        const ctx = cv.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, size.w, size.h);
        ctx.drawImage(img, 0, 0, size.w, size.h);
        const out = cv.toDataURL('image/jpeg', 0.85);
        cv.width = 0; cv.height = 0; // レビュー Minor: canvas のメモリを早めに返す（iOS）
        resolve(out.startsWith('data:image/jpeg') ? out : null);
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** アバターを出したいときだけ、スクリーンショット（blob: URL）を包んだ HTML を作る。まだ・失敗は null */
export function useShotAvatarHtml(shot: string | null, enabled: boolean, alt: string): string | null {
  const [state, setState] = useState<{ shot: string; dataUrl: string } | null>(null);
  useEffect(() => {
    if (!enabled || !shot) { setState(null); return undefined; }
    let alive = true;
    void toDataUrl(shot).then((d) => { if (alive) setState(d ? { shot, dataUrl: d } : null); });
    return () => { alive = false; };
  }, [shot, enabled]);
  return enabled && shot && state?.shot === shot ? shotAvatarHtml(state.dataUrl, alt) : null;
}
