import { Box, Button, Dialog, IconButton, Stack, Tooltip, Typography, useMediaQuery } from '@mui/material';
import { keyframes } from '@emotion/react';
import { ChevronLeft, ChevronRight, Pause, Play, X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { palette, tokens } from '@/theme/tokens';
import { AFTER_MOBILE_WIDTH, AFTER_TEXT } from '../afterImages';
import { LiveFrame } from '../LiveFrame';
import { avatarFrameKey } from '../presentLiveModel';
import { CompareSlider } from './CompareSlider';
import { autoSeconds, injectHotspotStyle, type Scene, type ShowPoint } from './showcaseModel';

const d = palette.dark;
const c = tokens.color;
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
  const beforeFrame: ReactNode = p.beforeHtml ? <LiveFrame html={p.beforeHtml} title="現在のページ" /> : <Box sx={{ height: '100%', overflowY: 'auto', bgcolor: c.bgSubtle, color: c.ink }}>{p.beforeNode}</Box>;

  const renderStage = (): ReactNode => {
    if (!scene) return null;
    const frame = (n: ReactNode) => <Box sx={{ height: '100%', borderRadius: 3, overflow: 'hidden', border: `1px solid ${d.outlineVariant}`, bgcolor: '#fff' }}>{n}</Box>;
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
            <Typography sx={{ color: d.primary, fontWeight: 700, letterSpacing: '0.12em', fontSize: 13 }}>CONCEPT</Typography>
            <Typography sx={{ mt: 1.5, color: d.onSurface, fontSize: { xs: 22, md: 36 }, fontWeight: 600, lineHeight: 1.6, overflowWrap: 'anywhere' }}>{scene.caption}</Typography>
          </Stack>
        );
      case 'summary':
        return (
          <Stack justifyContent="center" sx={{ height: '100%', maxWidth: 880, mx: 'auto' }}>
            <Box component="ol" sx={{ m: 0, p: 0, listStyle: 'none', display: 'grid', gap: 1.5 }}>
              {p.points.map((x) => (
                <Stack component="li" key={x.n} direction="row" spacing={1.5} alignItems="flex-start">
                  <Box component="span" aria-hidden sx={{ flexShrink: 0, width: 32, height: 32, borderRadius: '50%', bgcolor: d.primary, color: d.onPrimary, display: 'grid', placeItems: 'center', fontWeight: 700 }}>{x.n}</Box>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ color: d.onSurface, fontWeight: 700, fontSize: { xs: 16, md: 20 }, overflowWrap: 'anywhere' }}>{x.title}</Typography>
                    {x.reason && <Typography sx={{ color: d.onSurfaceVariant, fontSize: { xs: 14, md: 16 }, lineHeight: 1.6, overflowWrap: 'anywhere' }}>{x.reason}</Typography>}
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
  const iconBtn = { color: d.onSurface, '&:hover': { bgcolor: 'rgba(255,255,255,.1)' } } as const;
  return (
    <Dialog
      open={open} onClose={onClose} fullScreen aria-labelledby="theater-title" onKeyDown={onKey}
      PaperProps={{ sx: { bgcolor: d.surfaceContainerLowest, color: d.onSurface, backgroundImage: 'none' } }}
    >
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: { xs: 1.5, md: 3 }, minHeight: 56, flexShrink: 0 }}>
        <Typography id="theater-title" sx={{ flex: 1, minWidth: 0, fontWeight: 700, fontSize: { xs: 14, md: 16 }, overflowWrap: 'anywhere' }}>
          {p.title}<Box component="span" sx={{ color: d.onSurfaceVariant, fontWeight: 500 }}>　{scene.title}</Box>
        </Typography>
        <Typography aria-hidden sx={{ color: d.onSurfaceVariant, fontSize: 13 }}>{i + 1} / {scenes.length}</Typography>
        <Tooltip title="閉じる（Esc）"><IconButton onClick={onClose} aria-label="プレゼンを閉じる" autoFocus sx={iconBtn}><X size={20} /></IconButton></Tooltip>
      </Stack>
      <Box
        key={scene.id}
        sx={{ flex: 1, minHeight: 0, px: { xs: 1.5, md: 3 }, pb: 1.5, animation: reduced ? 'none' : `${fadeIn} .35s ${tokens.motion.easeCss}` }}
      >
        {renderStage()}
      </Box>
      <Box sx={{ px: { xs: 2, md: 6 }, py: 1.5, textAlign: 'center', flexShrink: 0 }}>
        <Typography role="status" aria-live="polite" data-testid="theater-caption" sx={{ color: d.onSurface, fontSize: { xs: 15, md: 22 }, lineHeight: 1.6, maxWidth: 960, mx: 'auto', overflowWrap: 'anywhere' }}>
          {scene.caption}
        </Typography>
      </Box>
      <Stack direction="row" justifyContent="center" alignItems="center" spacing={1} sx={{ pb: 2, flexShrink: 0 }}>
        <Tooltip title="前へ（←）"><span><IconButton onClick={() => go(i - 1)} disabled={i <= 0} aria-label="前の場面" sx={iconBtn}><ChevronLeft size={22} /></IconButton></span></Tooltip>
        <Button
          onClick={() => { if (auto) setAuto(false); else if (i < last) setAuto(true); }} disabled={!auto && i >= last}
          startIcon={auto ? <Pause size={16} /> : <Play size={16} />} aria-pressed={auto}
          sx={{ color: d.onSurface, borderColor: d.outline, minHeight: 40 }} variant="outlined"
        >{auto ? '停止' : '自動送り'}</Button>
        <Tooltip title="次へ（→）"><span><IconButton onClick={() => go(i + 1)} disabled={i >= last} aria-label="次の場面" sx={iconBtn}><ChevronRight size={22} /></IconButton></span></Tooltip>
      </Stack>
    </Dialog>
  );
}
