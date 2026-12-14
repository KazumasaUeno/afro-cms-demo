import { Alert, Box, Button, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { PIN_LIMITS } from '@/shared/ai/designPins';
import { PIN_READONLY_TEXT, checkPinText, deviceFrame, parseCoordInput, pinNumber, type PinReadOnlyReason, type PinRowOps, type PinView } from './pinGeometry';
import type { PinDeviceId } from '@/shared/ai/designPins';

/** 本文は {text} の子（React が文字としてエスケープ）だけで出す。innerHTML・dangerouslySetInnerHTML は使わない（AC-P-10・SO2-TEST-20） */
const SIDE_LABEL = { afro: '社内', client: 'お客様' } as const;

export interface PinListProps {
  /** 今の HTML のピン */
  pins: readonly PinView[];
  /** 前の版のピン（読むだけ）。無ければ折りたたみを出さない */
  previous?: readonly PinView[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** 項目からそのピンの位置へ移る（キーボード）。一覧の「位置へ」ボタン */
  onJump: (id: string) => void;
  /** 解決・未解決に戻す（できるときだけ渡す。サーバーが最終判定） */
  onToggleResolved?: (p: PinView) => void;
  onDelete?: (p: PinView) => void;
  /** 本文の編集（自分のピンだけ。保存は呼び出し側） */
  onEdit?: (p: PinView, text: string) => Promise<string | null>;
  /** ピンごとに出す操作（無ければ上の 3 つを全件に出す）。権限の判定表は pinRowOps */
  opsFor?: (p: PinView) => PinRowOps;
  busyId?: string | null;
}

const ALL_OPS: PinRowOps = { toggle: true, edit: true, delete: true };

function PinRow({ p, n, selected, onSelect, onJump, onToggleResolved, onDelete, onEdit, ops, busy }: {
  p: PinView; n: number; selected: boolean; onSelect: (id: string) => void; onJump?: (id: string) => void; onToggleResolved?: (p: PinView) => void; onDelete?: (p: PinView) => void;
  onEdit?: (p: PinView, text: string) => Promise<string | null>; ops: PinRowOps; busy?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(p.text);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const c = checkPinText(text);
  return (
    <Box component="li" data-pin-row={p.id} sx={{ listStyle: 'none', p: 1, borderRadius: 1, border: 1, borderColor: selected ? 'primary.main' : 'divider', mb: 1 }}>
      <Stack direction="row" spacing={1} alignItems="baseline" flexWrap="wrap">
        <Typography component="span" variant="subtitle2">ピン {n}</Typography>
        <Typography component="span" variant="caption" color="text.secondary">{SIDE_LABEL[p.authorSide]}・{p.status === 'resolved' ? '解決済み' : '未解決'}</Typography>
      </Stack>
      {editing ? (
        <Stack spacing={1} component="form" aria-label={`ピン ${n} の内容を直す`} onSubmit={(e) => { e.preventDefault(); if (c.ok && !busy && !saving && onEdit) { setSaving(true); setEditError(null); void onEdit(p, text.trim()).then((err) => { if (err === null) setEditing(false); else setEditError(err); }).catch(() => setEditError('保存できませんでした')).finally(() => setSaving(false)); } }}>
          <TextField multiline minRows={2} size="small" label="ピンの内容" value={text} onChange={(e) => setText(e.target.value)} autoFocus error={!c.ok && c.reason !== 'empty'} helperText={`${c.count} / ${PIN_LIMITS.textChars}`} />
          {editError ? <Alert severity="error" data-testid="pin-edit-error">{editError}</Alert> : null}
          <Stack direction="row" spacing={1}>
            <Button type="submit" size="small" variant="contained" disabled={!c.ok || busy || saving}>保存する</Button>
            <Button size="small" disabled={saving} onClick={() => { setEditing(false); setText(p.text); setEditError(null); }}>キャンセル</Button>
          </Stack>
        </Stack>
      ) : <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{p.text}</Typography>}
      <Stack direction="row" spacing={1} sx={{ mt: 0.5 }} flexWrap="wrap">
        <Button size="small" onClick={() => { onSelect(p.id); onJump?.(p.id); }} aria-label={`ピン ${n} の位置へ移る`}>位置へ</Button>
        {onToggleResolved && ops.toggle ? <Button size="small" disabled={busy} onClick={() => onToggleResolved(p)}>{p.status === 'resolved' ? '未解決に戻す' : '解決にする'}</Button> : null}
        {onEdit && ops.edit && !editing ? <Button size="small" disabled={busy} onClick={() => { setText(p.text); setEditing(true); }} aria-label={`ピン ${n} の内容を直す`}>直す</Button> : null}
        {onDelete && ops.delete ? (confirmDelete ? (
          <>
            <Button size="small" color="error" variant="contained" disabled={busy} onClick={() => { setConfirmDelete(false); onDelete(p); }}>本当に削除する</Button>
            <Button size="small" onClick={() => setConfirmDelete(false)}>やめる</Button>
          </>
        ) : <Button size="small" color="error" disabled={busy} onClick={() => setConfirmDelete(true)} aria-label={`ピン ${n} を削除`}>削除</Button>) : null}
      </Stack>
    </Box>
  );
}

export function PinList({ pins, previous = [], selectedId, onSelect, onJump, onToggleResolved, onDelete, onEdit, opsFor, busyId }: PinListProps) {
  return (
    <Box>
      <Typography variant="subtitle2" component="h3" sx={{ mb: 1 }}>ピン（{pins.length}）</Typography>
      {pins.length === 0 ? (
        <Typography variant="body2" color="text.secondary" data-testid="pin-empty">まだピンはありません。</Typography>
      ) : (
        <Box component="ul" sx={{ p: 0, m: 0 }} aria-label="ピンの一覧">
          {pins.map((p) => (
            <PinRow key={p.id} p={p} n={pinNumber(pins, p.id)} selected={p.id === selectedId} onSelect={onSelect} onJump={onJump}
              onToggleResolved={onToggleResolved} onDelete={onDelete} onEdit={onEdit} ops={opsFor ? opsFor(p) : ALL_OPS} busy={busyId === p.id} />
          ))}
        </Box>
      )}
      {previous.length > 0 ? (
        <Box component="details" sx={{ mt: 2 }} data-testid="pin-previous">
          <Box component="summary" sx={{ cursor: 'pointer' }}>前の版のピン（{previous.length}・読むだけ）</Box>
          <Typography variant="caption" color="text.secondary">案が作り直されたため、位置には出さず一覧だけで残しています。</Typography>
          <Box component="ul" sx={{ p: 0, m: 0, mt: 1 }} aria-label="前の版のピンの一覧">
            {previous.map((p) => (
              <PinRow key={p.id} p={p} n={pinNumber(previous, p.id)} selected={false} onSelect={onSelect}
                onToggleResolved={onToggleResolved} onDelete={onDelete} onEdit={onEdit} ops={opsFor ? opsFor(p) : { toggle: false, edit: false, delete: false }} busy={busyId === p.id} />
            ))}
          </Box>
        </Box>
      ) : null}
    </Box>
  );
}

/** 座標を指定してピンを置く（マウスを使えない場合。AC-P-14）。x は 0〜100 の %、y は px */
export function PinCoordForm({ device, onPlace, disabled }: { device: PinDeviceId; onPlace: (pos: { x: number; y: number }) => void; disabled?: boolean }) {
  const [x, setX] = useState('50');
  const [y, setY] = useState('0');
  const parsed = parseCoordInput(x, y, device);
  const maxY = deviceFrame(device).height - 1;
  return (
    <Stack direction="row" spacing={1} alignItems="flex-start" component="form" onSubmit={(e) => { e.preventDefault(); if (parsed) onPlace(parsed); }} aria-label="座標を指定してピンを置く">
      <TextField size="small" label="横の位置（%）" value={x} onChange={(e) => setX(e.target.value)} inputProps={{ inputMode: 'decimal' }} sx={{ width: 140 }} error={!parsed && x !== ''} />
      <TextField size="small" label={`縦の位置（px・0〜${maxY}）`} value={y} onChange={(e) => setY(e.target.value)} inputProps={{ inputMode: 'numeric' }} sx={{ width: 180 }} error={!parsed && y !== ''} />
      <Button type="submit" variant="outlined" disabled={disabled || !parsed}>この位置にピンを置く</Button>
    </Stack>
  );
}

/** 本文の入力（≤500 字・文字としてだけ扱う）。保存は onSubmit（失敗の文言は error）。キャンセルで下書きを捨てる */
export function PinComposer({ onSubmit, onCancel, busy, error }: { onSubmit: (text: string) => void; onCancel: () => void; busy?: boolean; error?: string | null }) {
  const [text, setText] = useState('');
  const c = checkPinText(text);
  const msg = c.reason === 'too-long' ? `${PIN_LIMITS.textChars}字以内で入力してください` : c.reason === 'bad-char' ? '使えない文字（制御文字など）が含まれています' : null;
  return (
    <Stack spacing={1} component="form" onSubmit={(e) => { e.preventDefault(); if (c.ok && !busy) onSubmit(text.trim()); }} aria-label="ピンの内容">
      <TextField
        multiline minRows={3} label="ピンの内容" value={text} onChange={(e) => setText(e.target.value)} autoFocus
        error={!!msg} helperText={msg ?? `${c.count} / ${PIN_LIMITS.textChars}`}
      />
      {error ? <Alert severity="error">{error}</Alert> : null}
      <Stack direction="row" spacing={1}>
        <Button type="submit" variant="contained" disabled={!c.ok || busy}>{busy ? '保存中…' : 'ピンを置く'}</Button>
        <Button onClick={onCancel} disabled={busy}>キャンセル</Button>
      </Stack>
    </Stack>
  );
}

export const PinReadOnlyNotice = ({ reason }: { reason: Exclude<PinReadOnlyReason, null> }) => <Alert severity="info" data-testid="pin-readonly">{PIN_READONLY_TEXT[reason]}</Alert>;
