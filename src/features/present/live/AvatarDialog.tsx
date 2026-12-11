import { Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material';
import { useEffect, useId, useState } from 'react';
import { presentErrorMessage } from '@/shared/ai/presentContract';
import { checkAvatarInput } from '@/shared/ai/siteAvatar';
import { tokens } from '@/theme/tokens';
import { presentErrorFrom } from './presentLiveModel';

const c = tokens.color;

/**
 * 「AI アバター」の設定（IMPL_PLAN_SITE_AVATAR U5。作った管理者だけに出す）。AgentBase の公開 ID（半角英数字 10 文字）を 1 つ入れて保存する。
 * 空で保存＝解除。形式の検査は checkAvatarInput（V-06 の文言）。保存できなかった通信エラーは他の画面と同じ種別の文言
 */
export function AvatarDialog({ open, current, canCall, onClose, onSave }: {
  open: boolean; current: string | null; canCall: boolean; onClose: () => void; onSave: (publicId: string | null) => Promise<void>;
}) {
  const [value, setValue] = useState(current ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  useEffect(() => { if (open) { setValue(current ?? ''); setError(null); } }, [open, current]);

  const save = async (raw: string | null) => {
    const chk = checkAvatarInput(raw);
    if (!chk.ok) { setError(chk.message); return; }
    setError(null);
    setBusy(true);
    try {
      await onSave(chk.publicId);
      onClose();
    } catch (e) {
      setError(presentErrorMessage(presentErrorFrom(e).code));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} aria-labelledby={titleId} fullWidth maxWidth="xs">
      <DialogTitle id={titleId}>AI アバター</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ color: c.muted, mb: 2 }}>この提案の After（新しいデザイン）に、AgentBase のアバターを表示します。空にして保存すると解除します。</Typography>
        <TextField
          autoFocus fullWidth size="small" label="AgentBase の公開 ID" value={value}
          onChange={(e) => { setValue(e.target.value); setError(null); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !busy && canCall) { e.preventDefault(); void save(value); } }}
          error={!!error} inputProps={{ 'aria-describedby': error ? `${titleId}-err` : undefined, autoComplete: 'off', spellCheck: false }}
        />
        {error && <Box id={`${titleId}-err`} role="alert" sx={{ mt: 1, color: c.dangerInk, fontSize: 13, fontWeight: 700 }}>{error}</Box>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>閉じる</Button>
        {current && <Button color="error" onClick={() => { setValue(''); void save(null); }} disabled={busy || !canCall}>解除</Button>}
        <Button variant="contained" onClick={() => void save(value)} disabled={busy || !canCall} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}>保存</Button>
      </DialogActions>
    </Dialog>
  );
}
