import { Box, Button, Dialog, IconButton, Stack, Tooltip, Typography, useMediaQuery } from '@mui/material';
import { keyframes } from '@emotion/react';
import { Pause, Play, X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { tokens } from '@/theme/tokens';
import { AFTER_MOBILE_WIDTH, AFTER_TEXT } from '../afterImages';
import { LiveFrame } from '../LiveFrame';
import { avatarFrameKey } from '../presentLiveModel';
import { CompareSlider } from './CompareSlider';
import { M, focusSx } from './mockTheme';
import { autoSeconds, injectHotspotStyle, type Scene, type ShowPoint } from './showcaseModel';

const fadeIn = keyframes`from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}`;

/** シアターに渡す材料（通常画面の BeforeAfterStep が組み立てる。表示は React のテキストと iframe だけ） */
export interface TheaterProps {
  open: boolean;
  onClose: () => void;
  scenes: readonly Scene[];
  points: readonly ShowPoint[];
  /** Before が LiveFrame の HTML のとき（無ければ beforeNode を出す） */
  beforeHtml: string | null;
  beforeNode: ReactNode;
  /** After（afterSrcDoc の HTML）。無ければ screenshot */
  afterHtml: string | null;
  afterShot: string | null;
  /** スライダーを出せるか（PC・リニューアル・Before も After も HTML＝R7）。出せないときは左右 */
  canSlider: boolean;
  device: 'desktop' | 'mobile';
  /** AI アバター。シアターを開いている間は、見えている After の枠だけに渡す（P-8） */
  agentId: string | null;
  title: string;
}

/** 全画面を要求する（拒否・非対応は画面内のまま続ける） */
function requestFull(): Promise<boolean> {
  const el = typeof document !== 'undefined' ? document.documentElement : null;
  if (!el?.requestFullscreen) return Promise.resolve(false);
  return el.requestFullscreen().then(() => true, () => false);
}

/**
 * 0.71.0 プレゼンモード（音声・動画なし。D2）。MUI Dialog fullScreen の濃色の地（フォーカスは中に閉じる・Esc で閉じる）。
 * シーンは現状 → コンセプト → 新デザイン → 比較 → 改善点 1..N → まとめ（データが無いものは scenes に入っていない）。
 * 字幕は常時。←→・自動送り（字数に応じた秒数・最短 6 秒）・停止。手動で動かしたら自動送りを止める。閉じたら全画面を戻す
 */
export function PresentTheater(p: TheaterProps) {
  const { open, onClose, scenes } = p;
  const [idx, setIdx] = useState(0);
  const [auto, setAuto] = useState(false);
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const last = Math.max(0, scenes.length - 1);
  const i = Math.min(idx, last);
  const scene = scenes[i];
  const enteredFull = useRef(false);

  // 開くたびに最初から（開く前の案・表示・端末は通常画面の state。ここは触らない＝閉じれば元のまま）
  useEffect(() => { if (open) { setIdx(0); setAuto(false); } }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    requestFull().then((ok) => {
      if (!alive) { if (ok && document.fullscreenElement) void document.exitFullscreen().catch(() => undefined); return; }
      enteredFull.current = ok;
    });
    // ブラウザの Esc で全画面だけが解除されたら、プレゼンも閉じる
    const onFs = () => { if (enteredFull.current && !document.fullscreenElement) { enteredFull.current = false; onClose(); } };
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      alive = false;
      document.removeEventListener('fullscreenchange', onFs);
      if (enteredFull.current && document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      enteredFull.current = false;
    };
  }, [open, onClose]);

  // 自動送り: 場面ごとに 1 本のタイマー。手動操作・停止・場面の変化・閉じるでクリア（古いタイマーが後から動かない）
  useEffect(() => {
    if (!open || !auto || !scene) return undefined;
    if (i >= last) { setAuto(false); return undefined; }
    const t = window.setTimeout(() => setIdx((n) => Math.min(n + 1, last)), autoSeconds(scene.caption) * 1000);
    return () => window.clearTimeout(t);
  }, [open, auto, i, last, scene]);

  const go = (to: number) => { setAuto(false); setIdx(Math.max(0, Math.min(last, to))); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(i - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); go(i + 1); }
  };
  const hasMarks = p.points.some((x) => x.marked);
  const mobile = p.device === 'mobile';
  const afterHtmlFor = (s: Scene): string | null => {
    if (!p.afterHtml) return null;
    // アバターの枠は選択で作り直さない（R1）: 選択なしの固定 style
    if (p.agentId) return injectHotspotStyle(p.afterHtml, null, hasMarks);
    return s.kind === 'point' && s.marked ? injectHotspotStyle(p.afterHtml, s.n ?? null, true) : p.afterHtml;
  };
  const afterFrame = (s: Scene): ReactNode => {
    const html = afterHtmlFor(s);
    if (html) {
      const key = p.agentId ? avatarFrameKey(p.agentId, p.title, p.device, html) : undefined;
      return <LiveFrame kind="after" html={html} title={`${p.title}（${AFTER_TEXT.site}）`} fixedWidth={mobile ? AFTER_MOBILE_WIDTH : undefined} agentId={p.agentId} key={key} />;
    }
    return p.afterShot
      ? <Box sx={{ height: '100%', overflowY: 'auto', bgcolor: '#fff' }}><Box component="img" src={p.afterShot} alt={p.title} sx={{ width: '100%', display: 'block' }} /></Box>
      : null;
  };
  const beforeFrame: ReactNode = p.beforeHtml ? <LiveFrame html={p.beforeHtml} title="現在のページ" /> : <Box sx={{ height: '100%', overflowY: 'auto', bgcolor: '#fff', color: '#192538' }}>{p.beforeNode}</Box>;

  const renderStage = (): ReactNode => {
    if (!scene) return null;
    const frame = (n: ReactNode) => <Box sx={{ height: '100%', borderRadius: 3, overflow: 'hidden', bgcolor: '#fff' }}>{n}</Box>;
    switch (scene.kind) {
      case 'before': return frame(beforeFrame);
      case 'after':
      case 'point': return frame(afterFrame(scene));
      case 'compare':
        return p.canSlider && p.beforeHtml && p.afterHtml
          ? <CompareSlider beforeHtml={p.beforeHtml} afterHtml={afterHtmlFor(scene) ?? p.afterHtml} agentId={p.agentId} height="calc(100vh - 300px)" afterTitle={p.title} />
          : (
            <Box sx={{ height: '100%', display: 'grid', gridTemplateColumns: { xs: '1fr', md: '2fr 3fr' }, gridTemplateRows: { xs: '1fr 1fr', md: '1fr' }, gap: 1.5 }}>
              {frame(beforeFrame)}
              {frame(afterFrame(scene))}
            </Box>
          );
      case 'concept':
        return (
          <Stack justifyContent="center" sx={{ height: '100%', maxWidth: 880, mx: 'auto' }}>
            <Typography sx={{ color: M.theaterLabel, fontWeight: 700, letterSpacing: '0.12em', fontSize: 13 }}>CONCEPT</Typography>
            <Typography sx={{ mt: 1.5, color: '#fff', fontSize: { xs: 22, md: 36 }, fontWeight: 600, lineHeight: 1.6, overflowWrap: 'anywhere' }}>{scene.caption}</Typography>
          </Stack>
        );
      case 'summary':
        return (
          <Stack justifyContent="center" sx={{ height: '100%', maxWidth: 880, mx: 'auto' }}>
            <Box component="ol" sx={{ m: 0, p: 0, listStyle: 'none', display: 'grid', gap: 1.5 }}>
              {p.points.map((x) => (
                <Stack component="li" key={x.n} direction="row" spacing={1.5} alignItems="flex-start">
                  <Box component="span" aria-hidden sx={{ flexShrink: 0, width: 32, height: 32, borderRadius: '50%', bgcolor: M.accent, color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 700 }}>{x.n}</Box>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ color: '#fff', fontWeight: 700, fontSize: { xs: 16, md: 20 }, overflowWrap: 'anywhere' }}>{x.title}</Typography>
                    {x.reason && <Typography sx={{ color: M.theaterLabel, fontSize: { xs: 14, md: 16 }, lineHeight: 1.6, overflowWrap: 'anywhere' }}>{x.reason}</Typography>}
                  </Box>
                </Stack>
              ))}
            </Box>
          </Stack>
        );
      default: return null;
    }
  };

  if (!scene) return null;
  const curPoint = scene.kind === 'point' ? p.points.find((x) => x.n === scene.n) : undefined;
  const btn = { color: '#fff', borderColor: M.theaterBorder, borderRadius: '8px', textTransform: 'none', px: 1.75, py: 1, minHeight: 40, fontFamily: 'inherit', '&.Mui-disabled': { color: M.theaterLabel, opacity: 0.5 } } as const;
  const box = { bgcolor: M.theaterPanel, border: `1px solid ${M.theaterBorder}`, borderRadius: '12px', p: '18px' } as const;
  const label = { fontSize: 12, letterSpacing: '0.08em', color: M.theaterLabel, fontWeight: 700, display: 'block' } as const;
  return (
    <Dialog
      open={open} onClose={onClose} fullScreen aria-labelledby="theater-title" onKeyDown={onKey}
      PaperProps={{ sx: { bgcolor: M.theater, color: '#fff', backgroundImage: 'none', ...focusSx } }}
    >
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: { xs: 1.5, md: 4 }, minHeight: 56, flexShrink: 0 }}>
        <Typography id="theater-title" sx={{ flex: 1, minWidth: 0, fontWeight: 700, fontSize: { xs: 14, md: 16 }, overflowWrap: 'anywhere' }}>
          {p.title}<Box component="span" sx={{ color: M.theaterLabel, fontWeight: 500 }}>　{scene.title}</Box>
        </Typography>
        <Tooltip title="閉じる（Esc）"><IconButton onClick={onClose} aria-label="プレゼンを閉じる" autoFocus sx={{ color: '#fff' }}><X size={20} /></IconButton></Tooltip>
      </Stack>
      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: { xs: 1.5, md: 4 }, pb: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Box sx={box}>
          <Typography component="small" sx={label}>✦ AI DESIGNER'S COMMENT</Typography>
          <Typography component="h2" sx={{ fontSize: 20, fontWeight: 700, m: 0, mt: 0.75 }}>{scene.title}</Typography>
          <Typography role="status" aria-live="polite" data-testid="theater-caption" sx={{ mt: 1, fontSize: { xs: 15, md: 17 }, lineHeight: 1.7, overflowWrap: 'anywhere' }}>{scene.caption}</Typography>
        </Box>
        <Box
          key={scene.id}
          sx={{ flex: '1 0 320px', minHeight: 320, bgcolor: M.theaterStage, borderRadius: '12px', p: '12px', animation: reduced ? 'none' : `${fadeIn} .35s ${tokens.motion.easeCss}` }}
        >
          {renderStage()}
        </Box>
        {p.points.length > 0 && (
          <Box sx={box}>
            <Typography component="small" sx={label}>AI DESIGNER / 改善ポイント</Typography>
            <Box component="ol" sx={{ m: 0, mt: 1, p: 0, listStyle: 'none', display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {p.points.map((x) => {
                const idx = scenes.findIndex((sc) => sc.kind === 'point' && sc.n === x.n);
                const on = curPoint?.n === x.n;
                return (
                  <Box component="li" key={x.n} sx={{ m: 0 }}>
                    <Button aria-pressed={on} onClick={() => idx >= 0 && go(idx)} variant="outlined" sx={{ ...btn, minHeight: 36, bgcolor: on ? M.accent : 'transparent', borderColor: on ? M.accent : M.theaterBorder, '&:hover': { bgcolor: on ? M.accent : 'rgba(255,255,255,.08)', borderColor: M.theaterLabel } }}>{x.n}. {x.title}</Button>
                  </Box>
                );
              })}
            </Box>
            {curPoint && (
              <>
                <Typography component="h2" sx={{ fontSize: 20, fontWeight: 700, m: 0, mt: 1 }}>{curPoint.n}. {curPoint.title}</Typography>
                {curPoint.reason && <Typography sx={{ mt: 1, lineHeight: 1.7, overflowWrap: 'anywhere' }}>{curPoint.reason}</Typography>}
              </>
            )}
          </Box>
        )}
        <Stack direction="row" alignItems="center" justifyContent="center" sx={{ ...box, p: 2, gap: 1, flexWrap: 'wrap', flexShrink: 0 }}>
          <Button variant="outlined" onClick={() => go(i - 1)} disabled={i <= 0} aria-label="前の場面" sx={btn}>← 前へ</Button>
          <Button
            variant="outlined" onClick={() => { if (auto) setAuto(false); else if (i < last) setAuto(true); }} disabled={!auto && i >= last}
            startIcon={auto ? <Pause size={16} /> : <Play size={16} />} aria-pressed={auto} sx={btn}
          >{auto ? '停止' : '自動進行'}</Button>
          <Button variant="outlined" onClick={() => go(i + 1)} disabled={i >= last} aria-label="次の場面" sx={btn}>次へ →</Button>
          <Typography aria-hidden sx={{ color: M.theaterLabel, fontSize: 14, ml: 1 }}>{i + 1} / {scenes.length}</Typography>
        </Stack>
      </Box>
    </Dialog>
  );
}
