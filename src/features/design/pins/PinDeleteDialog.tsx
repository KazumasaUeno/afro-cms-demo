import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material';
import { tokens } from '@/theme/tokens';
import { pinDeleteBody, PIN_TEXT } from './pinText';

/** ピンの削除の確認（DESIGN_PINS_UX §5.4。CmsEditorView の DeleteDialog と同じ構成。復元は無いので「元に戻せません」と書く） */
export function PinDeleteDialog({ open, no, busy, error, onCancel, onConfirm }: {
  open: boolean; no: number; busy: boolean; error?: string | null; onCancel: () => void; onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onClose={busy ? undefined : onCancel} maxWidth="xs" fullWidth aria-labelledby="pin-delete-title">
      <DialogTitle id="pin-delete-title">{PIN_TEXT.deleteTitle}</DialogTitle>
      <DialogContent>
        <Typography variant="body2">{pinDeleteBody(no)}</Typography>
        {error && <Typography role="alert" variant="body2" sx={{ mt: 1.5, color: tokens.color.dangerInk }}>{error}</Typography>}
      </DialogContent>
      <DialogActions>
        <Button variant="outlined" onClick={onCancel} disabled={busy}>{PIN_TEXT.cancel}</Button>
        <Button variant="contained" color="error" onClick={onConfirm} disabled={busy}>{PIN_TEXT.deleteDo}</Button>
      </DialogActions>
    </Dialog>
  );
}
