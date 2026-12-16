import { Box } from '@mui/material';
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { tokens } from '@/theme/tokens';
import { AFTER_TEXT } from '../afterImages';
import { LiveFrame } from '../LiveFrame';
import { avatarFrameKey } from '../presentLiveModel';
import { clampSplit, splitFromPointer } from './showcaseModel';

const c = tokens.color;

/**
 * Before / After のスライダー比較（0.71.0。PC・リニューアル・Before が LiveFrame の HTML・After が view.html のときだけ呼ぶ＝R7）。
 * 2 枚の iframe を同じ枠の大きさで重ねる（LiveFrame が同じ幅で描いて同じ縮小率にする）。Before 側を clip-path で切る。
 * 区切り線はドラッグ（pointer capture・touch-action:none）と input[type=range]（キーボード）。
 * 枠は sandbox="" でスクリプトが無いので、スクロールは各枠の中で独立（同期しない。PLAN §4）
 */
export function CompareSlider({ beforeHtml, afterHtml, agentId, height, afterTitle }: {
  beforeHtml: string; afterHtml: string; agentId?: string | null; height: number | string | Record<string, number | string>; afterTitle: string;
}) {
  const [split, setSplit] = useState(50);
  const box = useRef<HTMLDivElement | null>(null);
  const dragging = useRef(false);
  const move = (e: ReactPointerEvent) => {
    const r = box.current?.getBoundingClientRect();
    if (r) setSplit(splitFromPointer(e.clientX, r.left, r.width));
  };
  const frameKey = agentId ? avatarFrameKey(agentId, afterTitle, 'desktop', afterHtml) : undefined;
  return (
    <Box>
      <Box
        ref={box} data-testid="ba-slider"
        sx={{ position: 'relative', height, borderRadius: 3, overflow: 'hidden', border: `1px solid ${c.border}`, bgcolor: '#fff' }}
      >
        <Box sx={{ position: 'absolute', inset: 0 }}>
          <LiveFrame kind="after" html={afterHtml} title={`${afterTitle}（${AFTER_TEXT.site}）`} agentId={agentId} key={frameKey} />
        </Box>
        <Box sx={{ position: 'absolute', inset: 0, clipPath: `inset(0 ${100 - split}% 0 0)` }}>
          <LiveFrame html={beforeHtml} title="現在のページ（スライダー）" />
        </Box>
        <Box component="span" aria-hidden sx={{ position: 'absolute', top: 10, left: 10, px: 1, py: 0.25, borderRadius: 1, bgcolor: 'rgba(0,0,0,.6)', color: '#fff', fontSize: 12, fontWeight: 700, pointerEvents: 'none' }}>Before</Box>
        <Box component="span" aria-hidden sx={{ position: 'absolute', top: 10, right: 10, px: 1, py: 0.25, borderRadius: 1, bgcolor: c.primary, color: c.onPrimary, fontSize: 12, fontWeight: 700, pointerEvents: 'none' }}>After</Box>
        <Box
          aria-hidden
          onPointerDown={(e) => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); move(e); }}
          onPointerMove={(e) => { if (dragging.current) move(e); }}
          onPointerUp={(e) => { dragging.current = false; if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); }}
          onPointerCancel={() => { dragging.current = false; }}
          sx={{ position: 'absolute', top: 0, bottom: 0, left: `${split}%`, width: 44, ml: '-22px', cursor: 'ew-resize', touchAction: 'none', display: 'grid', placeItems: 'center' }}
        >
          <Box sx={{ position: 'absolute', top: 0, bottom: 0, left: '50%', width: 3, ml: '-1.5px', bgcolor: c.primary, boxShadow: '0 0 0 1px #fff' }} />
          <Box sx={{ position: 'relative', width: 36, height: 36, borderRadius: '50%', bgcolor: c.primary, color: c.onPrimary, display: 'grid', placeItems: 'center', fontSize: 14, fontWeight: 700, boxShadow: tokens.shadow.md }}>{'◀▶'}</Box>
        </Box>
      </Box>
      <Box
        component="input" type="range" min={0} max={100} step={1} value={split}
        aria-label="Before と After の境目（0〜100）" aria-valuetext={`Before ${split}%`}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSplit(clampSplit(e.target.value))}
        sx={{ display: 'block', width: '100%', mt: 1, accentColor: 'var(--md-primary)', minHeight: 32 }}
      />
    </Box>
  );
}
