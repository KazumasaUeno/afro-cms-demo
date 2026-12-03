import { Box, type SxProps, type Theme } from '@mui/material';
import { useLayoutEffect, useRef, useState } from 'react';
import { frameAttrs } from './presentLiveModel';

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
 * Before（今のページ）の安全化済み HTML を出す iframe（§7・§15）。アプリの DOM には入れない。
 * sandbox=""（スクリプト・フォーム・同一オリジンなし）＋ CSP meta。live の親 CSP（img-src 'self' data: blob:）を継承するので、
 * 画像はサーバーが data: に埋め込んだものだけが出る（§15 決定 C）。デザイン案は iframe で出さず、スクリーンショットの <img> で出す
 */
export function LiveFrame({ html, title, sx }: { html: string; title: string; sx?: SxProps<Theme> }) {
  const a = frameAttrs('before', html, title);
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
  const { width, scale } = beforeFrameScale(size.w);
  return (
    <Box ref={box} sx={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', bgcolor: '#fff', ...sx }}>
      <Box
        component="iframe" sandbox={a.sandbox} srcDoc={a.srcDoc} title={a.title} referrerPolicy={a.referrerPolicy} loading={a.loading}
        sx={{
          display: 'block', border: 0, bgcolor: '#fff', position: 'absolute', top: 0, left: 0,
          width: `${width}px`, height: size.h > 0 ? `${size.h / scale}px` : '100%',
          transform: scale === 1 ? 'none' : `scale(${scale})`, transformOrigin: '0 0',
        }}
      />
    </Box>
  );
}
