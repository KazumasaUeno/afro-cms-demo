import { Box } from '@mui/material';
import { keyframes } from '@mui/material/styles';
import { Check } from 'lucide-react';
import type { HTMLAttributes, KeyboardEventHandler, Ref } from 'react';
import { tokens } from '@/theme/tokens';
import type { DesignPinSide } from '@/shared/ai/designPins';
import { PIN_MARKER_SIZE } from './pinModel';
import { pinMarkerLabel, PIN_TEXT } from './pinText';

// ピンの印（DESIGN_PINS_UX §4）。本体 28×28px（画面上の大きさは拡大率に依らず一定＝scale(1/s)）・先端は左下の角が (x, y)。
// 側（アフロ=primary／お客様=info）・解決済み（白抜き＋枠＋チェック）・選択（輪）・仮（点線＋「＋」）は色だけに頼らない（番号・形・文字）。
// 本文は React のテキストとして aria-label にだけ使う（HTML として解釈しない）

const pulse = keyframes`0% { box-shadow: 0 0 0 0 color-mix(in srgb, ${tokens.color.primary} 55%, transparent); } 100% { box-shadow: 0 0 0 12px color-mix(in srgb, ${tokens.color.primary} 0%, transparent); }`;

export interface PinMarkerProps {
  /** 論理座標（先端） */
  x: number;
  y: number;
  /** 見本の倍率 s（印は scale(1/s)） */
  scale: number;
  no: number;
  side: DesignPinSide;
  resolved?: boolean;
  text?: string;
  /** 選択中（吹き出しを開いている・一覧から飛んだ直後） */
  selected?: boolean;
  /** 一覧から飛んだ直後に 1.2 秒だけ脈打つ（reduced-motion では輪だけ） */
  pulsing?: boolean;
  reducedMotion?: boolean;
  /** 仮のピン（保存前）。番号の代わりに「＋」・点線の枠 */
  tentative?: boolean;
  /** 位置がずれている可能性（ANC-4）。枠を点線に */
  drifted?: boolean;
  /** 重なりのずらし（画面上の px。本体だけ動かし、先端は動かさない） */
  shift?: { dx: number; dy: number };
  onClick?: () => void;
  onKeyDown?: KeyboardEventHandler<HTMLElement>;
  /** 仮のピンは Tab で入れる（位置合わせ）。保存済みの印は Tab の順序に入れない（一覧が入口。UX §4） */
  focusable?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  /** 仮のピンのドラッグ（保存前だけ動かせる） */
  pointerHandlers?: Pick<HTMLAttributes<HTMLButtonElement>, 'onPointerDown' | 'onPointerMove' | 'onPointerUp'>;
}

export function PinMarker({ x, y, scale, no, side, resolved, text, selected, pulsing, reducedMotion, tentative, drifted, shift, onClick, onKeyDown, focusable, buttonRef, pointerHandlers }: PinMarkerProps) {
  const u = 1 / (scale > 0 ? scale : 1);
  const fill = resolved ? tokens.color.surface : side === 'client' ? tokens.color.info : tokens.color.primary;
  const ink = resolved ? tokens.color.muted : side === 'client' ? tokens.color.onInfo : tokens.color.onPrimary;
  const dx = shift?.dx ?? 0;
  const dy = shift?.dy ?? 0;
  const label = tentative ? PIN_TEXT.tentative : pinMarkerLabel(no, side, !!resolved, text ?? '');
  const digits = String(no).length;
  return (
    <Box data-pin-ui="marker" sx={{ position: 'absolute', left: x, top: y, width: 0, height: 0, zIndex: selected || tentative ? 4 : 2 }}>
      {(dx !== 0 || dy !== 0) && (
        <svg width="1" height="1" aria-hidden style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' }}>
          <line x1={0} y1={0} x2={dx * u} y2={dy * u} stroke={tokens.color.faint} strokeWidth={2 * u} />
        </svg>
      )}
      <Box
        component="button"
        type="button"
        ref={buttonRef}
        data-pin-id={tentative ? 'tentative' : undefined}
        aria-label={label}
        aria-pressed={selected || undefined}
        tabIndex={focusable ? 0 : -1}
        onClick={(e) => { e.stopPropagation(); onClick?.(); }}
        onKeyDown={onKeyDown}
        {...pointerHandlers}
        sx={{
          position: 'absolute', left: dx * u, bottom: -dy * u, width: PIN_MARKER_SIZE, height: PIN_MARKER_SIZE, p: 0, m: 0,
          transform: `scale(${u})`, transformOrigin: '0 100%',
          // 先端（左下）だけ尖らせた角丸
          borderRadius: `${PIN_MARKER_SIZE / 2}px ${PIN_MARKER_SIZE / 2}px ${PIN_MARKER_SIZE / 2}px 2px`,
          display: 'grid', placeItems: 'center', cursor: onClick ? 'pointer' : 'default', touchAction: tentative ? 'none' : undefined,
          bgcolor: fill, color: ink, font: 'inherit', fontWeight: 700, fontSize: digits >= 3 ? 11 : 13, lineHeight: 1, fontVariantNumeric: 'tabular-nums',
          // 白い 2px の輪＋影（サイトのどんな地色の上でも境界が分かる）。解決済みは枠 faint、仮・ずれは点線
          border: `2px ${tentative || drifted ? 'dashed' : 'solid'} ${resolved || tentative ? tokens.color.faint : tokens.color.surface}`,
          boxShadow: `${selected ? `0 0 0 3px ${tokens.color.primary}, ` : ''}${tokens.shadow.sm}`,
          animation: pulsing && !reducedMotion ? `${pulse} 1.2s ease-out 1` : undefined,
          '&:focus-visible': { outline: `2px solid ${tokens.color.primary}`, outlineOffset: 2 },
        }}
      >
        {tentative ? <span aria-hidden>＋</span> : <span aria-hidden>{no}</span>}
        {resolved && !tentative && (
          <Box component="span" aria-hidden sx={{ position: 'absolute', top: -6, right: -6, width: 14, height: 14, borderRadius: '50%', bgcolor: tokens.color.surface, border: `1px solid ${tokens.color.faint}`, display: 'grid', placeItems: 'center', color: tokens.color.muted }}>
            <Check size={10} strokeWidth={3} />
          </Box>
        )}
      </Box>
    </Box>
  );
}
