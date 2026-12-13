import { Box, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { LiveFrame } from '@/features/present/live/LiveFrame';
import type { PinDeviceId } from '@/shared/ai/designPins';
import { DEVICE_CHOICES, clickToPin, deviceFrame, pinNumber, pinToBox, scrollTopForPin, stageBox, stageScale, withPinViewport, type PinView } from './pinGeometry';

/**
 * ピンを置く舞台（U9）。案の iframe を端末ごとの固定の高さ H で描き、外側の箱（高さは画面に収める）がスクロールする。
 * - 外側の箱の幅 → 縮尺 s。内側の箱は W×s・H×s（LiveFrame は fixedWidth=W でこの箱から同じ s を得て、iframe を W×H で描く）。agentId は渡さない
 * - 透明な層が箱いっぱいに重なりクリックを受ける → x＝比・y＝px/s。iframe の中へは何も書き込まない（sandbox・CSP は LiveFrame のまま。AC-P-11）
 * - 印は層の中に置く（箱と一緒にスクロール）。本文は文字としてだけ出す（title / aria-label。innerHTML・dangerouslySetInnerHTML は使わない。AC-P-10）
 */
export interface PinStageProps {
  /** 差し込み済みの案の HTML（studioSrcDoc の html。CSP meta は LiveFrame が足す） */
  html: string;
  title: string;
  device: PinDeviceId;
  onDeviceChange: (d: PinDeviceId) => void;
  /** 今の HTML に属するピン（位置に出す） */
  pins: readonly PinView[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** 置ける間だけ渡す。クリックの座標（比と px）を受ける */
  onPlace?: (pos: { x: number; y: number }) => void;
  /** 一覧から選ばれたとき、その位置へスクロールするための要求（id が変わるたびに動く） */
  scrollToId?: string | null;
  /** 仮のピン（これから置く位置）。印を別の見た目で出す */
  draft?: { x: number; y: number } | null;
  /** 外側の箱の高さ（px）。既定 640 */
  viewHeight?: number;
}

export function PinStage({ html, title, device, onDeviceChange, pins, selectedId, onSelect, onPlace, scrollToId, draft, viewHeight = 640 }: PinStageProps) {
  const outer = useRef<HTMLDivElement | null>(null);
  const inner = useRef<HTMLDivElement | null>(null);
  const [cw, setCw] = useState(0);
  useLayoutEffect(() => {
    const el = outer.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const m = () => setCw(el.clientWidth);
    m();
    const ro = new ResizeObserver(m);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = stageScale(cw, device);
  const box = stageBox(device, scale);
  const f = deviceFrame(device);
  const doc = useMemo(() => withPinViewport(html, device), [html, device]);

  useEffect(() => {
    if (!scrollToId || !outer.current) return;
    const p = pins.find((x) => x.id === scrollToId);
    if (p) outer.current.scrollTo({ top: scrollTopForPin(p, scale, outer.current.clientHeight) });
  }, [scrollToId]); // eslint-disable-line react-hooks/exhaustive-deps

  const onLayerClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!onPlace || !inner.current) return;
    const r = inner.current.getBoundingClientRect();
    const pos = clickToPin({ px: e.clientX - r.left, py: e.clientY - r.top, scale, device });
    if (pos) onPlace(pos);
  };
  const onMarkerKey = (e: KeyboardEvent<HTMLButtonElement>, id: string) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(id); }
  };

  return (
    <Box>
      <ToggleButtonGroup
        exclusive size="small" value={device} aria-label="表示する端末"
        onChange={(_, v: PinDeviceId | null) => { if (v) onDeviceChange(v); }} sx={{ mb: 1 }}
      >
        {DEVICE_CHOICES.map((d) => (
          <ToggleButton key={d.id} value={d.id} aria-label={`${d.label}（幅 ${d.width}px）`}>{d.label}（{d.width}）</ToggleButton>
        ))}
      </ToggleButtonGroup>
      <Box
        ref={outer} data-testid="pin-stage-scroll" tabIndex={0} aria-label={`${title}（${f.label}）のプレビュー`}
        sx={{ width: '100%', height: viewHeight, maxHeight: '75vh', overflow: 'auto', border: 1, borderColor: 'divider', borderRadius: 1, bgcolor: 'grey.100' }}
      >
        <Box ref={inner} data-testid="pin-stage-box" sx={{ position: 'relative', width: `${box.width}px`, height: `${box.height}px` }}>
          <LiveFrame kind="after" html={doc} title={title} fixedWidth={f.width} sx={{ position: 'absolute', inset: 0 }} />
          <Box
            data-testid="pin-layer" onClick={onLayerClick}
            sx={{ position: 'absolute', inset: 0, zIndex: 1, bgcolor: 'transparent', cursor: onPlace ? 'crosshair' : 'default' }}
          >
            {pins.map((p) => {
              const pos = pinToBox(p, scale, device);
              const n = pinNumber(pins, p.id);
              return (
                <Box
                  key={p.id} component="button" type="button" data-pin-marker={p.id}
                  aria-label={`ピン ${n}${p.status === 'resolved' ? '（解決済み）' : ''}: ${p.text}`} aria-pressed={p.id === selectedId}
                  onClick={(e: MouseEvent) => { e.stopPropagation(); onSelect(p.id); }} onKeyDown={(e: KeyboardEvent<HTMLButtonElement>) => onMarkerKey(e, p.id)}
                  sx={{
                    position: 'absolute', left: `${pos.left}px`, top: `${pos.top}px`, transform: 'translate(-50%, -50%)', width: 28, height: 28, p: 0, borderRadius: '50%',
                    border: 2, borderColor: p.id === selectedId ? 'primary.dark' : 'common.white', cursor: 'pointer', font: 'inherit', fontSize: 12, fontWeight: 700, color: 'common.white',
                    bgcolor: p.status === 'resolved' ? 'grey.600' : p.authorSide === 'client' ? 'warning.main' : 'primary.main', boxShadow: 2,
                  }}
                >{n}</Box>
              );
            })}
            {draft ? (
              <Box
                data-testid="pin-draft" aria-hidden
                sx={{ position: 'absolute', left: `${pinToBox(draft, scale, device).left}px`, top: `${pinToBox(draft, scale, device).top}px`, transform: 'translate(-50%, -50%)', width: 24, height: 24, borderRadius: '50%', border: 2, borderStyle: 'dashed', borderColor: 'primary.main', bgcolor: 'rgba(255,255,255,0.7)' }}
              />
            ) : null}
          </Box>
        </Box>
      </Box>
      <Typography variant="caption" color="text.secondary">{f.label}の幅（{f.width}px）で表示しています。{onPlace ? '位置をクリックするとピンを置けます。' : ''}</Typography>
    </Box>
  );
}
