import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import type { QualityCheck, QualityItem } from '@/types';
import { tokens } from '@/theme/tokens';
import { formatDateTime } from '@/services/time';
import { cleanProxyNote, PROXY_NOTE_MAX, proxyNoteLength } from '@/live/proxyApproval';

/**
 * v1（161 項目）の項目の表示部品。区分・時期の札、確認対象/検証方法/合格基準、対象外の札と理由、対象外の理由ダイアログ。
 * props だけの部品（ストア・Firebase に触れない）。demo の項目（kind なし）では何も出さない
 */

const pill = { display: 'inline-flex', alignItems: 'center', px: 0.875, height: 22, borderRadius: '7px', fontSize: 12, fontWeight: 700, flexShrink: 0, whiteSpace: 'nowrap' } as const;

/** 区分（個別・固定・選択） */
export function KindChip({ kind }: { kind: NonNullable<QualityItem['kind']> }) {
  return <Box component="span" sx={{ ...pill, bgcolor: tokens.color.infoSoft, color: tokens.color.infoInk }} aria-label={`区分：${kind}`}>{kind}</Box>;
}

/** 時期。公開後の項目だけ目立つ色で出す（公開前は出さない） */
export function TimingChip({ timing }: { timing: QualityItem['timing'] }) {
  if (timing !== '公開後') return null;
  return <Box component="span" sx={{ ...pill, bgcolor: tokens.color.warningSoft, color: tokens.color.warningInk }} aria-label="時期：公開後に確認">公開後</Box>;
}

/** 開くと 確認対象・検証方法・合格基準・時期。v1 の項目だけ */
export function ItemSpec({ item }: { item: QualityItem }) {
  if (!item.method && !item.criterion && !item.target) return null;
  const rows: [string, string | undefined][] = [
    ['確認対象', item.target], ['検証方法', item.method], ['合格基準', item.criterion], ['時期', item.timing === '公開後' ? '公開後に確認します' : '公開前に確認します'],
  ];
  return (
    <Box component="details" sx={{ mt: 0.5, fontSize: 13 }}>
      <Box component="summary" sx={{ cursor: 'pointer', color: tokens.color.primary, fontWeight: 600, minHeight: 28, display: 'flex', alignItems: 'center', '&:focus-visible': { boxShadow: tokens.shadow.focus } }}>
        確認のしかたを見る
      </Box>
      <Box component="dl" sx={{ m: 0, mt: 0.5, display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '5.5em 1fr' }, columnGap: 1.5, rowGap: { xs: 0, sm: 0.5 } }}>
        {rows.map(([k, v]) => v ? (
          <Box key={k} sx={{ display: 'contents' }}>
            <Box component="dt" sx={{ color: tokens.color.muted, fontWeight: 650, mt: { xs: 0.75, sm: 0 } }}>{k}</Box>
            <Box component="dd" sx={{ m: 0, overflowWrap: 'anywhere' }}>{v}</Box>
          </Box>
        ) : null)}
      </Box>
    </Box>
  );
}

/** 対象外の札と理由・付けた人・日時（お客様にも見える。変更はアフロ側だけ） */
export function NaBadge({ na }: { na: NonNullable<QualityCheck['na']> }) {
  return (
    <Box role="note" sx={{ px: 1.25, py: 1, borderRadius: '10px', bgcolor: tokens.color.surfaceMuted, border: `1px dashed ${tokens.color.borderStrong}` }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
        <Box component="span" sx={{ ...pill, bgcolor: tokens.color.bgSubtle, color: tokens.color.ink }}>対象外</Box>
        <Typography variant="caption">この項目は確認しなくてよい扱いです（両側とも済みとして数えます）</Typography>
      </Stack>
      <Typography variant="body2" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>理由：{na.reason}</Typography>
      <Typography variant="caption" sx={{ fontVariantNumeric: 'tabular-nums' }}>{na.by}・{formatDateTime(na.at)}</Typography>
    </Box>
  );
}

/** 対象外にする理由のダイアログ（必須・200 文字まで。1 件でも一括でも使う） */
export function NaReasonDialog({ title, body, onClose, onConfirm }: { title: string; body: string; onClose: () => void; onConfirm: (reason: string) => Promise<void> | void }) {
  const [raw, setRaw] = useState('');
  const [busy, setBusy] = useState(false);
  const note = cleanProxyNote(raw);
  const n = proxyNoteLength(note);
  const invalid = n < 1 || n > PROXY_NOTE_MAX;
  const run = async () => {
    if (invalid || busy) return;
    setBusy(true);
    try {
      await onConfirm(note);
      onClose();
    } catch {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{body}</Typography>
        <TextField
          autoFocus fullWidth multiline minRows={2} label="対象外にする理由（必須）" value={raw} onChange={(e) => setRaw(e.target.value)}
          error={raw.length > 0 && invalid} helperText={`${n} / ${PROXY_NOTE_MAX}`}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>やめる</Button>
        <Button variant="contained" onClick={run} disabled={invalid || busy}>対象外にする</Button>
      </DialogActions>
    </Dialog>
  );
}
