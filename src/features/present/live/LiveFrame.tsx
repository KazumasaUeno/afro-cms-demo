import { Box, type SxProps, type Theme } from '@mui/material';
import { useLayoutEffect, useRef, useState } from 'react';
import { frameAttrs, type FrameKind } from './presentLiveModel';

/**
 * Before を描く幅（px）。欄がこれより狭いときは、この幅で描いてから欄の幅に縮小する（0.57.4）。
 * 欄の幅（約 470px）のまま描くと、ページのスマホ用レイアウトになる。スマホ用は JS で位置を決めるものが多く、script を消した Before では崩れる
 * （aigran: キャッチとキャラの見出しが重なる）。After（デザイン案）もパソコン幅のスクリーンショットなので、同じ幅で比べられる
 */
export const BEFORE_DESKTOP_WIDTH = 1280;

/** 欄の幅 → iframe の幅と縮小率（欄が BEFORE_DESKTOP_WIDTH 以上なら等倍で欄いっぱい） */
export function beforeFrameScale(containerWidth: number): { width: number; scale: number } {
  if (!(containerWidth > 0)) return { width: BEFORE_DESKTOP_WIDTH, scale: 1 };
  const width = Math.max(BEFORE_DESKTOP_WIDTH, containerWidth);
  return { width, scale: containerWidth / width };
}

/**
 * 固定幅で描く（0.58.0: スマホ向けに作った After は 390px で描き、欄が広くても広げない。狭ければ縮小し、左右の中央に置く）
 */
export function fixedFrameScale(containerWidth: number, base: number): { width: number; scale: number; left: number } {
  if (!(containerWidth > 0)) return { width: base, scale: 1, left: 0 };
  const scale = Math.min(1, containerWidth / base);
  return { width: base, scale, left: Math.max(0, (containerWidth - base * scale) / 2) };
}

/**
 * 安全化済みの HTML を出す iframe（§7・§15）。アプリの DOM には入れない。
 * sandbox=""（スクリプト・フォーム・同一オリジンなし）＋ CSP meta。live の親 CSP（img-src 'self' data: blob:）を継承するので、
 * 画像は data: のものだけが出る（§15 決定 C）。
 * - kind="before"（既定）: 今のページ（サーバーが画像を data: に埋め込み済み）
 * - kind="after"（0.58.0）: 今のサイトの画像を入れたデザイン案（afterImages.ts の afterSrcDoc）。fixedWidth があればその幅で描く（スマホ向けの案）
 */
export function LiveFrame({ html, title, sx, kind = 'before', fixedWidth }: { html: string; title: string; sx?: SxProps<Theme>; kind?: FrameKind; fixedWidth?: number }) {
  const a = frameAttrs(kind, html, title);
  const box = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { width, scale, left } = fixedWidth ? fixedFrameScale(size.w, fixedWidth) : { ...beforeFrameScale(size.w), left: 0 };
  return (
    <Box ref={box} sx={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', bgcolor: '#fff', ...sx }}>
      <Box
        component="iframe" sandbox={a.sandbox} srcDoc={a.srcDoc} title={a.title} referrerPolicy={a.referrerPolicy} loading={a.loading}
        sx={{
          display: 'block', border: 0, bgcolor: '#fff', position: 'absolute', top: 0, left: `${left}px`,
          width: `${width}px`, height: size.h > 0 ? `${size.h / scale}px` : '100%',
          transform: scale === 1 ? 'none' : `scale(${scale})`, transformOrigin: '0 0',
        }}
      />
    </Box>
  );
}
