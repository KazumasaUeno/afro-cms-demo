import { Box, Button, Drawer, IconButton, Stack, TextField, Typography, useMediaQuery } from '@mui/material';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { StatusPill } from '@/components/ui';
import { formatDateTime } from '@/services/time';
import { tokens } from '@/theme/tokens';
import { checkPinText, DESIGN_PIN_TEXT_MAX, type DesignPinDevice, type DesignPinSide } from '@/shared/ai/designPins';
import { isEdited, pinCharLength, pinTimeIso, popoverPlacement, PIN_POPOVER_WIDTH } from './pinModel';
import {
  pinEditedBy, pinEditTitle, pinFailIsConflict, pinFailKeepsCopy, pinFailText, pinNewTitle, pinCharCount, pinVisibleTo, PIN_SIDE_LABEL, PIN_TEXT,
} from './pinText';
import type { DesignPin } from './types';

// 吹き出し（DESIGN_PINS_UX §5）。画面幅 600px 以上は箱の中に描く吹き出し（portal しない＝LightThemeOnly の中に収まる）、未満は下からのシート。
// 本文は React のテキストとして出す（white-space: pre-wrap だけ。HTML・Markdown・リンクとして解釈しない。MUST-X1）

export type PinCardKind = 'new' | 'read' | 'edit';

export interface PinCardProps {
  kind: PinCardKind;
  pin?: DesignPin;
  mySide: DesignPinSide;
  canWrite: boolean;
  device: DesignPinDevice;
  pageLabel: string;
  text: string;
  onText: (t: string) => void;
  busy: boolean;
  /** 失敗（画面文言のキー）。入力は常に残す */
  failure: string | null;
  /** 同時編集のとき、いまのサーバーの本文（「最新の内容」の箱） */
  latestText?: string;
  /** 位置がずれている可能性（ANC-4） */
  drifted?: boolean;
  /** 中身が小さく表示されている（s < 0.5。新規のときだけ注意を出す） */
  smallScale?: boolean;
  /** タッチ向けの位置の行（新規のシートだけ） */
  showMoveRow?: boolean;
  onMove?: (dx: -1 | 0 | 1, dy: -1 | 0 | 1) => void;
  onSave: () => void;
  /** 新規・編集のキャンセル（書きかけがあれば呼ぶ側が破棄の確認を挟む） */
  onCancel: () => void;
  onClose: () => void;
  onStartEdit: () => void;
  onResolve: (resolved: boolean) => void;
  onDelete: () => void;
  onReload?: () => void;
}

const checkMessage = (code: string): string | null =>
  code === 'too-long' ? PIN_TEXT.tooLong : code === 'bad-chars' ? PIN_TEXT.invalid : code === 'too-many-lines' ? PIN_TEXT.tooManyLines : null;

function SideDot({ no, side, resolved }: { no: number; side: DesignPinSide; resolved: boolean }) {
  return (
    <Box component="span" aria-hidden sx={{
      width: 22, height: 22, borderRadius: '50%', display: 'inline-grid', placeItems: 'center', fontSize: 12, fontWeight: 700, flexShrink: 0,
      bgcolor: resolved ? tokens.color.surface : side === 'client' ? tokens.color.info : tokens.color.primary,
      color: resolved ? tokens.color.muted : side === 'client' ? tokens.color.onInfo : tokens.color.onPrimary,
      border: `1.5px solid ${resolved ? tokens.color.faint : 'transparent'}`,
    }}>{no}</Box>
  );
}

export function PinCard(p: PinCardProps) {
  const { kind, pin, mySide, canWrite, device, pageLabel, text, onText, busy, failure, latestText, drifted, smallScale, showMoveRow } = p;
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const [copied, setCopied] = useState(false);
  const writing = kind !== 'read';
  const chk = checkPinText(text);
  const errMsg = !chk.ok ? checkMessage(chk.code) : null;
  const unchanged = kind === 'edit' && pin ? chk.ok && chk.text === pin.text : false;
  const saveDisabled = busy || !chk.ok || unchanged;
  useEffect(() => { if (writing) fieldRef.current?.focus({ preventScroll: true }); }, [writing]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); } catch { /* コピーできない環境では本文がそのまま残っている */ }
  };
  const failText = failure ? pinFailText(failure) : null;

  return (
    <Box role="group" aria-label={kind === 'new' ? pinNewTitle(device, pageLabel) : pin ? pinEditTitle(pin.pinNo) : undefined} sx={{ p: 1.5, color: tokens.color.ink }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        {kind === 'read' && pin ? (
          <>
            <SideDot no={pin.pinNo} side={pin.side} resolved={pin.resolved} />
            <Typography variant="caption" sx={{ flex: 1, minWidth: 0, fontWeight: 650, overflowWrap: 'anywhere' }}>
              {PIN_SIDE_LABEL[pin.side]} · {formatDateTime(pinTimeIso(pin.updatedAt))}{isEdited(pin) ? ` · ${pinEditedBy(pin.textSide)}` : ''}
            </Typography>
            {pin.resolved && <StatusPill tone="success">{PIN_TEXT.resolved}</StatusPill>}
          </>
        ) : (
          <Typography variant="subtitle2" component="h3" sx={{ flex: 1, minWidth: 0 }}>{kind === 'new' ? pinNewTitle(device, pageLabel) : pin ? pinEditTitle(pin.pinNo) : ''}</Typography>
        )}
        <IconButton size="small" aria-label={PIN_TEXT.close} onClick={kind === 'read' ? p.onClose : p.onCancel}><X size={16} /></IconButton>
      </Stack>

      {kind === 'read' && pin && (
        <>
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 220, overflowY: 'auto' }}>{pin.text}</Typography>
          {failText && <Typography role="alert" variant="body2" sx={{ mt: 1, color: tokens.color.dangerInk }}>{failText}</Typography>}
          {canWrite ? (
            <Stack direction="row" spacing={1} useFlexGap sx={{ mt: 1.5, flexWrap: 'wrap' }}>
              <Button size="small" variant="outlined" disabled={busy} onClick={() => p.onResolve(!pin.resolved)}>{pin.resolved ? PIN_TEXT.unresolve : PIN_TEXT.resolve}</Button>
              <Button size="small" variant="outlined" disabled={busy} onClick={p.onStartEdit}>{PIN_TEXT.edit}</Button>
              <Button size="small" variant="outlined" color="error" disabled={busy} onClick={p.onDelete}>{PIN_TEXT.del}</Button>
            </Stack>
          ) : (
            <Typography variant="caption" sx={{ display: 'block', mt: 1.5 }}>{PIN_TEXT.readOnly}</Typography>
          )}
        </>
      )}

      {writing && (
        <>
          <Typography variant="caption" sx={{ display: 'block', mb: 0.75 }}>{pinVisibleTo(mySide)}</Typography>
          <TextField
            multiline minRows={3} maxRows={8} fullWidth size="small" value={text} placeholder={PIN_TEXT.placeholder}
            inputRef={fieldRef}
            inputProps={{ 'aria-label': kind === 'new' ? pinNewTitle(device, pageLabel) : pin ? pinEditTitle(pin.pinNo) : PIN_TEXT.placeholder }}
            onChange={(e) => onText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !saveDisabled) { e.preventDefault(); p.onSave(); } }}
            error={!!errMsg} helperText={errMsg ?? undefined} disabled={busy}
          />
          <Stack direction="row" justifyContent="space-between" sx={{ mt: 0.5 }}>
            <Typography variant="caption" sx={{ fontVariantNumeric: 'tabular-nums', color: pinCharLength(text) > DESIGN_PIN_TEXT_MAX ? tokens.color.dangerInk : undefined }}>{pinCharCount(pinCharLength(text))}</Typography>
            {text.trim() !== (pin?.text ?? '') && text !== '' && <Typography variant="caption">{PIN_TEXT.unsaved}</Typography>}
          </Stack>
          {drifted && <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>{PIN_TEXT.offsetWarn}</Typography>}
          {kind === 'new' && smallScale && <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>{PIN_TEXT.smallScale}</Typography>}
          {showMoveRow && kind === 'new' && (
            <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mt: 1 }} role="group" aria-label={PIN_TEXT.position}>
              <Typography variant="caption" sx={{ mr: 0.5 }}>{PIN_TEXT.position}</Typography>
              {([[PIN_TEXT.moveUp, ArrowUp, 0, -1], [PIN_TEXT.moveDown, ArrowDown, 0, 1], [PIN_TEXT.moveLeft, ArrowLeft, -1, 0], [PIN_TEXT.moveRight, ArrowRight, 1, 0]] as const).map(([label, Icon, dx, dy]) => (
                <IconButton key={label} aria-label={label} onClick={() => p.onMove?.(dx, dy)} sx={{ width: 44, height: 44, border: `1px solid ${tokens.color.border}` }}><Icon size={18} /></IconButton>
              ))}
            </Stack>
          )}
          {failText && (
            <Box role="alert" sx={{ mt: 1 }}>
              <Typography variant="body2" sx={{ color: tokens.color.dangerInk }}>{failText}</Typography>
              {failure && pinFailIsConflict(failure) && latestText !== undefined && (
                <Box sx={{ mt: 0.75, p: 1, borderRadius: 1, bgcolor: tokens.color.bgSubtle }}>
                  <Typography variant="caption" sx={{ display: 'block', fontWeight: 700 }}>{PIN_TEXT.failConflictLatest}</Typography>
                  <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{latestText}</Typography>
                </Box>
              )}
              {failure && pinFailKeepsCopy(failure) && (
                <Stack direction="row" spacing={1} sx={{ mt: 0.75 }}>
                  <Button size="small" variant="outlined" onClick={copy}>{copied ? PIN_TEXT.copied : PIN_TEXT.copy}</Button>
                  {failure === 'version-changed' && p.onReload && <Button size="small" variant="outlined" onClick={p.onReload}>{PIN_TEXT.reload}</Button>}
                </Stack>
              )}
            </Box>
          )}
          <Stack direction="row" justifyContent="flex-end" spacing={1} sx={{ mt: 1.25 }}>
            <Button size="small" variant="outlined" onClick={p.onCancel}>{PIN_TEXT.cancel}</Button>
            <Button size="small" variant="contained" disabled={saveDisabled} onClick={p.onSave}>{busy ? PIN_TEXT.saving : failure && !pinFailKeepsCopy(failure) && !pinFailIsConflict(failure) ? PIN_TEXT.retry : PIN_TEXT.save}</Button>
          </Stack>
        </>
      )}
    </Box>
  );
}

/**
 * 吹き出し（600px 以上）か下からのシート（未満）に PinCard を載せる。
 * 吹き出しは箱（scale(s)）の中に描くので、scale(1/s) で画面上 320px に戻し、印の右下に置く。右端・下端では枠の内側へ折り返す（ANC-5）
 */
export function PinPopover({ x, y, scale, scrollTop, viewWidth, viewHeight, children, label }: {
  x: number; y: number; scale: number; scrollTop: number; viewWidth: number; viewHeight: number; children: ReactNode; label: string;
}) {
  const sheet = useMediaQuery('(max-width:599.95px)');
  const ref = useRef<HTMLDivElement>(null);
  const [popH, setPopH] = useState(240);
  useLayoutEffect(() => { if (ref.current) setPopH(ref.current.offsetHeight); });
  if (sheet) {
    return (
      <Drawer
        anchor="bottom" open hideBackdrop variant="temporary" disableScrollLock
        ModalProps={{ disableEnforceFocus: true, disableAutoFocus: true, sx: { pointerEvents: 'none' } }}
        PaperProps={{ 'data-theme': 'light', 'data-pin-ui': 'sheet', sx: { pointerEvents: 'auto', maxHeight: '60dvh', borderRadius: `${tokens.radius.lg}px ${tokens.radius.lg}px 0 0`, overflowY: 'auto' }, 'aria-label': label } as object}
      >
        {children}
      </Drawer>
    );
  }
  const u = 1 / (scale > 0 ? scale : 1);
  const { flipX, flipY } = popoverPlacement({ x, y, scale, scrollTop, viewWidth, viewHeight, popHeight: popH });
  const left = flipX ? -(PIN_POPOVER_WIDTH + 8) * u : 8 * u;
  const top = flipY ? -(popH + 36) * u : 8 * u;
  return (
    <Box data-pin-ui="popover" sx={{ position: 'absolute', left: x, top: y, width: 0, height: 0, zIndex: 5 }}>
      <Box
        ref={ref} role="dialog" aria-label={label}
        sx={{
          position: 'absolute', left, top, width: PIN_POPOVER_WIDTH, transform: `scale(${u})`, transformOrigin: '0 0',
          bgcolor: tokens.color.surface, border: `1px solid ${tokens.color.border}`, borderRadius: `${tokens.radius.md}px`, boxShadow: tokens.shadow.md,
          cursor: 'auto', textAlign: 'left',
        }}
      >
        {children}
      </Box>
    </Box>
  );
}
