import { Box } from '@mui/material';
import { useId, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { tokens } from '@/theme/tokens';
import { AFTER_TEXT } from '../afterImages';
import { LiveFrame } from '../LiveFrame';
import { avatarFrameKey } from '../presentLiveModel';
import { M } from './mockTheme';
import { clampSplit, splitFromPointer } from './showcaseModel';

const c = tokens.color;

/**
 * Before / After のスライダー比較（0.71.0。PC・リニューアル・Before が LiveFrame の HTML・After が view.html のときだけ呼ぶ＝R7）。
 * 2 枚の iframe を同じ枠の大きさで重ねる（LiveFrame が同じ幅で描いて同じ縮小率にする）。Before 側を clip-path で切る。
 * 区切り線はドラッグ（pointer capture・touch-action:none）と input[type=range]（キーボード）。
 * 枠は sandbox="" でスクリプトが無いので、スクロールは各枠の中で独立（同期しない。PLAN §4）
 */
export function CompareSlider({ beforeHtml, afterHtml, agentId, mark = null, height, afterTitle }: {
  beforeHtml: string; afterHtml: string; agentId?: string | null; mark?: number | null; height: number | string | Record<string, number | string>; afterTitle: string;
}) {
  const [split, setSplit] = useState(40);
  const rangeId = useId();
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
          <LiveFrame kind="after" html={afterHtml} title={`${afterTitle}（${AFTER_TEXT.site}）`} agentId={agentId} mark={mark} key={frameKey} />
        </Box>
        <Box sx={{ position: 'absolute', inset: 0, clipPath: `inset(0 ${100 - split}% 0 0)` }}>
          <LiveFrame html={beforeHtml} title="現在のページ（スライダー）" />
        </Box>
        <Box
          aria-hidden
          onPointerDown={(e) => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); move(e); }}
          onPointerMove={(e) => { if (dragging.current) move(e); }}
          onPointerUp={(e) => { dragging.current = false; if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); }}
          onPointerCancel={() => { dragging.current = false; }}
          sx={{ position: 'absolute', top: 0, bottom: 0, left: `${split}%`, width: 44, ml: '-22px', cursor: 'ew-resize', touchAction: 'none', display: 'grid', placeItems: 'center' }}
        >
          <Box sx={{ position: 'absolute', top: 0, bottom: 0, left: '50%', width: 3, ml: '-1.5px', bgcolor: '#fff', boxShadow: '0 0 5px #555' }} />
          <Box sx={{ position: 'relative', borderRadius: '50%', bgcolor: '#fff', color: M.accent, px: 1.5, py: 1, fontSize: 14, fontWeight: 700, lineHeight: 1, boxShadow: '0 2px 8px #5558' }}>↔</Box>
        </Box>
      </Box>
      <Box aria-hidden sx={{ display: 'flex', justifyContent: 'space-between', mt: 1, fontSize: 12, color: M.muted }}><span>BEFORE</span><span>AFTER</span></Box>
      {/* 12-17 ユーザー指示「比較位置は非表示」: 見た目からは消し、キーボード・読み上げ用に残す（境目はドラッグで動かす） */}
      <Box sx={{ position: 'absolute', width: '1px', height: '1px', p: 0, m: '-1px', overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0 }}>
        <Box component="label" htmlFor={rangeId}>比較位置</Box>
        <Box
          component="input" id={rangeId} type="range" min={0} max={100} step={1} value={split}
          aria-label="Before と After の境目（0〜100）" aria-valuetext={`Before ${split}%`}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSplit(clampSplit(e.target.value))}
          sx={{ flex: 1, accentColor: M.accent, minHeight: 32 }}
        />
      </Box>
    </Box>
  );
}
