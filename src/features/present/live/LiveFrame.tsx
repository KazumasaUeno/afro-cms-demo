import { Box, type SxProps, type Theme } from '@mui/material';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AVATAR_READY_TIMEOUT_MS } from '@/shared/ai/siteAvatar';
import { avatarFrameAttrs, avatarMarkMessage, avatarRenderMessage, frameAttrs, isAvatarReady, type FrameKind } from './presentLiveModel';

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

/** エミュレータのビルドか（vite.config.ts の define。live のビルドでは '0'） */
const EMULATOR_BUILD = import.meta.env.VITE_FIREBASE_EMULATOR === '1';
/** load が来ないときの保険（P-9 の 5 秒は load から数える。load が来ない枠はここで戻す） */
const AVATAR_NO_LOAD_MS = AVATAR_READY_TIMEOUT_MS * 2;

/**
 * 紐づけありの枠との受け渡し（P-9・LA-3）。枠の ready を 1 回だけ受け（送り主がこの枠・origin 'null'）、{ type, html, agentId } を送って listener を外す。
 * iframe の load から 5 秒で ready が来なければ fallback（今の srcdoc の After へ戻す）。agentId が無いときは何もしない
 */
function useAvatarFrame(agentId: string | null | undefined, html: string, mark: number | null) {
  const ref = useRef<HTMLIFrameElement | null>(null);
  // 2026-12-23: html を渡した後だけ、選んだ改善ポイントの番号を送る（枠は作り直さない）
  const [sent, setSent] = useState(false);
  const latest = useRef({ html, agentId });
  latest.current = { html, agentId };
  const [fallback, setFallback] = useState(false);
  const readyRef = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const active = !!agentId;
  useEffect(() => {
    if (!active) return undefined;
    const clear = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };
    const onMessage = (e: MessageEvent) => {
      const w = ref.current?.contentWindow;
      if (!isAvatarReady(e, w)) return;
      window.removeEventListener('message', onMessage);
      readyRef.current = true;
      clear();
      const cur = latest.current;
      if (cur.agentId) { w?.postMessage(avatarRenderMessage(cur.html, cur.agentId), '*'); setSent(true); }
    };
    window.addEventListener('message', onMessage);
    // load が来ない場合の保険
    timer.current = setTimeout(() => { if (!readyRef.current) { window.removeEventListener('message', onMessage); setFallback(true); } }, AVATAR_NO_LOAD_MS);
    return () => { window.removeEventListener('message', onMessage); clear(); };
  }, [active]);
  useEffect(() => {
    if (!active || !sent) return;
    // 枠は sandbox で同一オリジンを許していない（origin が 'null'）ため '*'。中身は番号だけ（avatarMarkMessage）
    ref.current?.contentWindow?.postMessage(avatarMarkMessage(mark), '*');
  }, [active, sent, mark]);
  const onLoad = () => {
    if (readyRef.current) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { if (!readyRef.current) setFallback(true); }, AVATAR_READY_TIMEOUT_MS);
  };
  return { ref, onLoad, fallback: active && fallback, active };
}

/**
 * 安全化済みの HTML を出す iframe（§7・§15）。アプリの DOM には入れない。
 * sandbox=""（スクリプト・フォーム・同一オリジンなし）＋ CSP meta。live の親 CSP（img-src 'self' data: blob:）を継承するので、
 * 画像は data: のものだけが出る（§15 決定 C）。
 * - kind="before"（既定）: 今のページ（サーバーが画像を data: に埋め込み済み）
 * - kind="after"（0.58.0）: 今のサイトの画像を入れたデザイン案（afterImages.ts の afterSrcDoc）。fixedWidth があればその幅で描く（スマホ向けの案）
 * - kind="after" ＋ agentId（AI アバター）: 別オリジンの枠（frame-site）へ html と agentId を postMessage で渡す。5 秒で枠が応えなければ srcdoc の After へ戻す。
 *   案・端末幅が変わったら呼び出し側が key で作り直す（枠ごと）
 * - mark（2026-12-23）: アバターの枠で、改善ポイントの番号の箱に枠を出してスクロールする（srcdoc の After は呼び出し側が style を足す）
 */
export function LiveFrame({ html, title, sx, kind = 'before', fixedWidth, agentId, mark = null }: { html: string; title: string; sx?: SxProps<Theme>; kind?: FrameKind; fixedWidth?: number; agentId?: string | null; mark?: number | null }) {
  const a = frameAttrs(kind, html, title);
  const av = useAvatarFrame(kind === 'after' ? agentId : null, html, mark);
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
  const frameSx = {
    display: 'block', border: 0, bgcolor: '#fff', position: 'absolute', top: 0, left: `${left}px`,
    width: `${width}px`, height: size.h > 0 ? `${size.h / scale}px` : '100%',
    transform: scale === 1 ? 'none' : `scale(${scale})`, transformOrigin: '0 0',
  } as const;
  return (
    <Box ref={box} sx={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', bgcolor: '#fff', ...sx }}>
      {av.active && !av.fallback ? (
        <Box
          key="avatar" component="iframe" ref={av.ref} onLoad={av.onLoad} {...avatarFrameAttrs(EMULATOR_BUILD, title)}
          sx={frameSx}
        />
      ) : (
        <Box
          key="srcdoc" component="iframe" sandbox={a.sandbox} srcDoc={a.srcDoc} title={a.title} referrerPolicy={a.referrerPolicy} loading={a.loading}
          sx={frameSx}
        />
      )}
    </Box>
  );
}
