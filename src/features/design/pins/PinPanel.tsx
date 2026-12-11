import { Drawer, useMediaQuery, Accordion, AccordionDetails, AccordionSummary, Box, Button, Chip, List, ListItemButton, Skeleton, Stack, Switch, FormControlLabel, Typography } from '@mui/material';
import { ChevronDown, MapPinPlus } from 'lucide-react';
import { useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { StatusPill } from '@/components/ui';
import { formatDateTime } from '@/services/time';
import { tokens } from '@/theme/tokens';
import type { DesignPinDevice } from '@/shared/ai/designPins';
import {
  groupPrevious, isEdited, isFresh, otherPlaces, pinCounts, pinsAt, pinTimeIso, type OtherPlace,
} from './pinModel';
import {
  pinCountsText, pinDeletedCount, pinEditedBy, pinEmptyHere, pinOtherMore, pinPanelTitle, pinReadOnlyText, pinRevHeading,
  PIN_DEVICE_LABEL, PIN_SIDE_LABEL, PIN_TEXT, PIN_VARIANT_LABEL,
} from './pinText';
import type { PinUi } from './usePinUi';
import type { DesignPin, DesignPinBinding } from './types';
import type { ReactNode } from 'react';

// ピンの一覧パネル（DESIGN_PINS_UX §6〜§8）。並びは pinNo 昇順。色だけで区別しない（側・新着・解決済みを文字でも出す）。本文は React のテキストだけ

const OTHER_PLACES_MAX = 8;

function NumberDot({ pin }: { pin: DesignPin }) {
  return (
    <Box component="span" aria-hidden sx={{
      width: 22, height: 22, borderRadius: '50%', display: 'inline-grid', placeItems: 'center', fontSize: 12, fontWeight: 700, flexShrink: 0, mt: 0.25,
      bgcolor: pin.resolved ? tokens.color.surface : pin.side === 'client' ? tokens.color.info : tokens.color.primary,
      color: pin.resolved ? tokens.color.muted : pin.side === 'client' ? tokens.color.onInfo : tokens.color.onPrimary,
      border: `1.5px solid ${pin.resolved ? tokens.color.faint : 'transparent'}`,
    }}>{pin.pinNo}</Box>
  );
}

function PinRow({ pin, fresh, active, onClick }: { pin: DesignPin; fresh: boolean; active: boolean; onClick: () => void }) {
  return (
    <ListItemButton data-pin-row={pin.id} selected={active} onClick={onClick} alignItems="flex-start" sx={{ gap: 1, borderRadius: `${tokens.radius.sm}px`, py: 0.75 }}>
      <NumberDot pin={pin} />
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Stack direction="row" alignItems="center" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Typography variant="caption" sx={{ fontWeight: 700 }}>{PIN_SIDE_LABEL[pin.side]}</Typography>
          {fresh && <StatusPill tone="warning" dot={false}>{PIN_TEXT.newBadge}</StatusPill>}
          {pin.resolved && <StatusPill tone="success" dot={false}>{PIN_TEXT.resolved}</StatusPill>}
          <Typography variant="caption">{formatDateTime(pinTimeIso(pin.updatedAt))}</Typography>
          {isEdited(pin) && <Typography variant="caption">{pinEditedBy(pin.textSide)}</Typography>}
        </Stack>
        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{pin.text}</Typography>
      </Box>
    </ListItemButton>
  );
}

export interface PinPanelProps {
  ui: PinUi;
  binding: DesignPinBinding;
  device: DesignPinDevice;
  /** 「ほかの場所の未解決」を押したとき（案・端末・ページを切り替える）。未指定なら文字だけ */
  onGoto?: (place: OtherPlace) => void;
  /** 押して切り替えられる案か（/design-preview は案を切り替えない＝文字だけ）。未指定は同じ案だけ押せる */
  canGotoVariant?: (variant: string) => boolean;
  /** 「ピンを置く」（一覧の中。帯のボタンと同じ働き） */
  onStartMode: () => void;
  /** ピンの読み込み失敗のやり直し（あれば［もう一度読み込む］） */
  onRetry?: () => void;
  /** 一覧の高さの上限（px。中をスクロール）。既定 360 */
  maxHeight?: number;
}

export function PinPanel({ ui, binding, device, onGoto, canGotoVariant, onStartMode, onRetry, maxHeight = 360 }: PinPanelProps) {
  const { pins, loc } = ui;
  const loadedPrev = useRef(false);
  const draftState = binding.status === 'draft';
  const rows = draftState ? [] : pinsAt(pins, loc, ui.onlyUnresolved, ui.openId);
  const counts = pinCounts({ pins, variant: loc.variant, device: loc.device, screen: pins.find((p) => p.pageKey === loc.pageKey)?.screen ?? 0 });
  const here = pins.filter((p) => !p.resolved && p.variant === loc.variant && p.device === loc.device && p.pageKey === loc.pageKey).length;
  const others = otherPlaces(pins, loc);
  const readOnly = !binding.canWrite ? pinReadOnlyText(binding.readOnlyReason) ?? PIN_TEXT.readOnly : null;
  const previousGroups = binding.previous ? groupPrevious(binding.previous) : [];
  const hasAnyHere = pins.some((p) => p.variant === loc.variant && p.device === loc.device && p.pageKey === loc.pageKey);
  const roleKey = (e: ReactKeyboardEvent) => {
    const t = e.target as HTMLElement;
    if ((e.key === 'p' || e.key === 'P') && binding.canWrite && !e.ctrlKey && !e.metaKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) { e.preventDefault(); ui.setMode(!ui.mode); }
  };

  return (
    <Box component="section" aria-label={pinPanelTitle(binding.revision)} data-pin-panel onKeyDown={roleKey} sx={{ minWidth: 0 }}>
      <Typography variant="subtitle2" component="h3">{pinPanelTitle(binding.revision)}</Typography>
      <Typography variant="caption" sx={{ display: 'block', mb: 1 }}>{PIN_TEXT.panelLead}</Typography>

      {draftState ? (
        <Typography variant="body2" role="status" sx={{ mb: 1 }}>{PIN_TEXT.draftNotice}</Typography>
      ) : binding.loading ? (
        <Box role="status" aria-label={PIN_TEXT.loading}>
          <Typography variant="caption">{PIN_TEXT.loading}</Typography>
          {[0, 1, 2].map((i) => <Skeleton key={i} variant="rounded" height={44} sx={{ mt: 0.75 }} />)}
        </Box>
      ) : binding.error ? (
        <Box role="alert">
          <Typography variant="body2">{PIN_TEXT.loadError}</Typography>
          {onRetry && <Button size="small" variant="outlined" onClick={onRetry} sx={{ mt: 0.75 }}>{PIN_TEXT.reloadPins}</Button>}
        </Box>
      ) : (
        <>
          <Typography variant="caption" component="p" sx={{ fontWeight: 650, mb: 0.5, fontVariantNumeric: 'tabular-nums' }}>{pinCountsText(device, here, counts.total)}</Typography>
          <Stack direction="row" alignItems="center" justifyContent="space-between" useFlexGap sx={{ flexWrap: 'wrap', mb: 0.5 }}>
            <FormControlLabel
              control={<Switch size="small" checked={ui.onlyUnresolved} onChange={(_, v) => ui.setOnlyUnresolved(v)} />}
              label={<Typography variant="body2">{PIN_TEXT.filter}</Typography>}
            />
            {binding.canWrite && (
              <Button size="small" variant="outlined" startIcon={<MapPinPlus size={15} aria-hidden />} onClick={onStartMode}>{PIN_TEXT.modeButton}</Button>
            )}
          </Stack>
          {readOnly && <Typography variant="caption" role="status" sx={{ display: 'block', mb: 0.5 }}>{readOnly}</Typography>}

          {rows.length > 0 ? (
            <List dense disablePadding aria-label={pinPanelTitle(binding.revision)} sx={{ maxHeight, overflowY: 'auto' }}>
              {rows.map((p) => (
                <PinRow key={p.id} pin={p} fresh={isFresh(p, binding.side, ui.lastOpenedAt)} active={ui.openId === p.id} onClick={() => ui.jumpTo(p.id)} />
              ))}
            </List>
          ) : hasAnyHere && ui.onlyUnresolved ? (
            <Box>
              <Typography variant="body2">{PIN_TEXT.emptyFiltered}</Typography>
              <Button size="small" onClick={() => ui.setOnlyUnresolved(false)}>{PIN_TEXT.showAll}</Button>
            </Box>
          ) : (
            <Typography variant="body2">{pinEmptyHere(device, binding.canWrite)}</Typography>
          )}

          {others.length > 0 && (
            <Box sx={{ mt: 1.25 }}>
              <Typography variant="caption" sx={{ display: 'block', fontWeight: 650, mb: 0.5 }}>{PIN_TEXT.otherPlaces}</Typography>
              <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
                {others.slice(0, OTHER_PLACES_MAX).map((o) => {
                  const label = `${o.variant !== loc.variant ? `${PIN_VARIANT_LABEL[o.variant] ?? o.variant}・` : ''}${PIN_DEVICE_LABEL[o.device]}・${o.pageLabel || 'トップ'} ${o.count}`;
                  const pressable = !!onGoto && (canGotoVariant ? canGotoVariant(o.variant) : o.variant === loc.variant);
                  return pressable
                    ? <Chip key={`${o.variant}|${o.device}|${o.pageKey}`} size="small" variant="outlined" label={label} onClick={() => onGoto!(o)} />
                    : <Typography key={`${o.variant}|${o.device}|${o.pageKey}`} variant="caption" sx={{ px: 1, py: 0.25, border: `1px solid ${tokens.color.border}`, borderRadius: `${tokens.radius.full}px` }}>{label}</Typography>;
                })}
                {others.length > OTHER_PLACES_MAX && <Typography variant="caption" sx={{ alignSelf: 'center' }}>{pinOtherMore(others.length - OTHER_PLACES_MAX)}</Typography>}
              </Stack>
            </Box>
          )}
        </>
      )}

      {binding.revStats && binding.revStats.deletedCount > 0 && (
        <Typography variant="caption" sx={{ display: 'block', mt: 1.25 }}>{pinDeletedCount(binding.revStats.deletedCount, binding.revStats.deletedBy.client)}</Typography>
      )}

      <Accordion
        disableGutters elevation={0} square
        onChange={(_, open) => { if (open && !loadedPrev.current) { loadedPrev.current = true; binding.onLoadPrevious(); } }}
        sx={{ mt: 1, bgcolor: 'transparent', border: `1px solid ${tokens.color.border}`, borderRadius: `${tokens.radius.sm}px`, '&:before': { display: 'none' } }}
      >
        <AccordionSummary expandIcon={<ChevronDown size={16} aria-hidden />}>
          <Typography variant="body2" sx={{ fontWeight: 650 }}>{PIN_TEXT.previous}</Typography>
        </AccordionSummary>
        <AccordionDetails>
          {binding.previous === null ? (
            <Typography variant="caption">{PIN_TEXT.previousLoading}</Typography>
          ) : previousGroups.length === 0 ? (
            <Typography variant="caption">{PIN_TEXT.previousNone}</Typography>
          ) : previousGroups.map((g) => (
            <Box key={g.revision} sx={{ mb: 1.25 }}>
              <Typography variant="caption" sx={{ display: 'block', fontWeight: 700 }}>{pinRevHeading(g.revision, g.count)}</Typography>
              {g.places.map((pl) => (
                <Box key={`${pl.variant}|${pl.device}|${pl.pageKey}`} sx={{ mt: 0.5 }}>
                  <Typography variant="caption" sx={{ display: 'block', color: tokens.color.muted }}>{PIN_VARIANT_LABEL[pl.variant] ?? pl.variant}・{PIN_DEVICE_LABEL[pl.device as DesignPinDevice] ?? pl.device}・{pl.pageLabel || 'トップ'}</Typography>
                  {pl.pins.map((p) => (
                    <Stack key={p.id} direction="row" spacing={1} sx={{ py: 0.25 }}>
                      <NumberDot pin={p} />
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="caption" sx={{ fontWeight: 700 }}>{PIN_SIDE_LABEL[p.side]}{p.resolved ? ` · ${PIN_TEXT.resolved}` : ''}</Typography>
                        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{p.text}</Typography>
                      </Box>
                    </Stack>
                  ))}
                </Box>
              ))}
            </Box>
          ))}
        </AccordionDetails>
      </Accordion>
    </Box>
  );
}

/** 一覧を置く場所（幅 900px 以上は右の列 340px・未満は下からのシート。UX §6.1）。wide は呼ぶ側が FloatingDeviceSwitch の right を決めるのに使う */
export const PIN_DOCK_WIDTH = 340;
export function usePinDockWide(): boolean { return useMediaQuery('(min-width:900px)'); }
export function PinDock({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const wide = usePinDockWide();
  if (!open) return null;
  if (wide) {
    return (
      <Box sx={{ width: PIN_DOCK_WIDTH, flexShrink: 0, position: 'sticky', top: 0, alignSelf: 'flex-start', maxHeight: '100dvh', overflowY: 'auto', p: 1.5, bgcolor: tokens.color.surface, borderLeft: `1px solid ${tokens.color.border}` }}>
        {children}
      </Box>
    );
  }
  return (
    <Drawer anchor="bottom" open onClose={onClose} PaperProps={{ sx: { maxHeight: '70dvh', p: 1.5, borderRadius: `${tokens.radius.lg}px ${tokens.radius.lg}px 0 0` } }}>
      {children}
    </Drawer>
  );
}
