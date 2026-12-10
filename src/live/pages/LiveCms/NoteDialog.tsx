import { Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { cleanProxyNote, PROXY_NOTE_MAX, proxyNoteLength, validateProxyNote } from '../../proxyApproval';

/** 管理者が代理で行う操作の理由（1〜200 字。お客様にも見える記録に残る） */
export function NoteDialog({ open, title, body, goLabel, onClose, onConfirm }: { open: boolean; title: string; body: string; goLabel: string; onClose: () => void; onConfirm: (note: string) => void }) {
  const [note, setNote] = useState('');
  const cleaned = cleanProxyNote(note);
  const err = note ? validateProxyNote(cleaned) : null;
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="cms-note-title" TransitionProps={{ onExited: () => setNote('') }}>
      <DialogTitle id="cms-note-title">{title}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{body}</Typography>
        <TextField
          fullWidth multiline minRows={2} label="理由（必須）" value={note} onChange={(e) => setNote(e.target.value)}
          error={!!err} helperText={err ?? `${proxyNoteLength(cleaned)} / ${PROXY_NOTE_MAX}`}
        />
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 3 }}>
        <Button variant="outlined" onClick={onClose}>キャンセル</Button>
        <Button variant="contained" disabled={!cleaned || !!validateProxyNote(cleaned)} onClick={() => onConfirm(note)}>{goLabel}</Button>
      </DialogActions>
    </Dialog>
  );
}
