import { Alert, Box, Button, Dialog, DialogActions, DialogContent, Stack, TextField, Typography } from '@mui/material';
import { RotateCcw } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { SCHEDULE_NOTE_MAX, validateSchedule, type ScheduleDraft, type ScheduleErrors } from '@/data/schedule';
import { tokens } from '@/theme/tokens';
import { proposalBasisText, type ScheduleProposal } from './proposeSchedule';

/**
 * 予定日・メモの入力（2026-11-17 ユーザー指示「カレンダーの表が古いレイアウトなのが嫌だ」）。開発者画面だけ。
 * fields に出す項目だけを入力させ、検査は 3 つの日付を合わせて行う（制作の完了予定 ≦ 納品予定日 ≦ 公開予定日）。
 * 出していない項目の誤り（順序が崩れた等）は上にまとめて出す。開くたびに key で作り直す前提
 */
export const SCHEDULE_FIELD_LABEL: Record<keyof ScheduleDraft, { label: string; help: string }> = {
  buildDue: { label: '制作の完了予定（任意）', help: '全ページの構築を終える日' },
  deliveryDate: { label: '納品予定日', help: '品質管理・納品検収の終了日' },
  releaseDate: { label: '公開予定日', help: '納品予定日以降' },
  note: { label: 'メモ（任意）', help: `${SCHEDULE_NOTE_MAX}文字以内` },
};

type DateKey = 'buildDue' | 'deliveryDate' | 'releaseDate';
const DATE_KEYS: DateKey[] = ['buildDue', 'deliveryDate', 'releaseDate'];
const sameAsProposal = (d: ScheduleDraft, p: ScheduleProposal) => DATE_KEYS.every((k) => d[k] === p[k]);
/** 案の日付を入れたとき、日付の欄を 3 つとも出す（出していない欄だけが変わって見えないようにする） */
const withAllDates = (fields: (keyof ScheduleDraft)[]): (keyof ScheduleDraft)[] =>
  [...DATE_KEYS, ...(['note'] as const)].filter((k) => DATE_KEYS.includes(k as DateKey) || fields.includes(k));

/**
 * validate: 検査（live は年の範囲・文字数も。live/schedule.ts validateScheduleInput）。無ければ demo と同じ validateSchedule。
 * proposal（live だけ。LIVE_SCHEDULE_AI_REQUIREMENTS §7・§20）: 案の値のままの欄に根拠と注意を helperText で出し、「案を作り直す」で案の日付に戻す。
 * 渡さなければ従来どおり（demo の DOM は変えない）
 */
export function ScheduleEditDialog({ title, initial, fields, onClose, onSave, validate = validateSchedule, proposal }: {
  title: string; initial: ScheduleDraft; fields: (keyof ScheduleDraft)[]; onClose: () => void; onSave: (d: ScheduleDraft) => void;
  validate?: (d: ScheduleDraft) => ScheduleErrors; proposal?: ScheduleProposal;
}) {
  const [draft, setDraft] = useState<ScheduleDraft>(initial);
  const [tried, setTried] = useState(false);
  const [shown, setShown] = useState(fields);
  const [asking, setAsking] = useState(false);
  const errors = validate(draft);
  const hidden = tried ? (Object.keys(errors) as (keyof ScheduleDraft)[]).filter((k) => !shown.includes(k)) : [];
  const offer = !!proposal && shown.some((k) => k !== 'note');

  const save = () => {
    setTried(true);
    if (Object.keys(errors).length > 0) return;
    onSave(draft);
  };
  const applyProposal = () => {
    if (!proposal) return;
    setDraft((d) => ({ ...d, buildDue: proposal.buildDue, deliveryDate: proposal.deliveryDate, releaseDate: proposal.releaseDate }));
    setShown(withAllDates);
    setAsking(false);
  };
  // 手で直した日付がある（開いたときの値と違う）ときだけ確認する（§8.2）
  const reset = () => {
    if (DATE_KEYS.some((k) => draft[k] !== initial[k])) setAsking(true);
    else applyProposal();
  };

  /** 案の値のままの欄だけ根拠を出す（直した欄に古い根拠を残さない）。注意は公開予定日の欄に出す */
  const helpOf = (k: keyof ScheduleDraft): ReactNode => {
    const base = SCHEDULE_FIELD_LABEL[k].help;
    if (!proposal || k === 'note' || draft[k] !== proposal[k]) return base;
    const warn = k === 'releaseDate' ? proposal.warnings : [];
    return (
      <>
        {base}
        <Box component="span" sx={{ display: 'block' }}>{proposalBasisText(proposal)}</Box>
        {warn.map((w) => <Box key={w} component="span" sx={{ display: 'block', color: tokens.color.warningInk, fontWeight: 600 }}>{w}</Box>)}
      </>
    );
  };

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="schedule-edit-title">
      <DialogContent sx={{ pt: 3 }}>
        <Stack spacing={2} component="form" noValidate onSubmit={(ev) => { ev.preventDefault(); save(); }}>
          <Typography id="schedule-edit-title" variant="h3">{title}</Typography>
          {hidden.length > 0 && (
            <Alert severity="warning" variant="outlined">
              {hidden.map((k) => `${SCHEDULE_FIELD_LABEL[k].label}: ${errors[k]}`).join(' / ')}
            </Alert>
          )}
          {shown.map((k, i) => {
            const e = tried ? errors[k] : undefined;
            return k === 'note' ? (
              <TextField
                key={k} autoFocus={i === 0} fullWidth multiline minRows={3} label={SCHEDULE_FIELD_LABEL[k].label} value={draft.note}
                onChange={(ev) => setDraft((d) => ({ ...d, note: ev.target.value }))} error={!!e} helperText={e ?? SCHEDULE_FIELD_LABEL[k].help}
              />
            ) : (
              <TextField
                key={k} autoFocus={i === 0} fullWidth type="date" label={SCHEDULE_FIELD_LABEL[k].label} value={draft[k]} InputLabelProps={{ shrink: true }}
                onChange={(ev) => setDraft((d) => ({ ...d, [k]: ev.target.value }))} error={!!e} helperText={e ?? helpOf(k)}
              />
            );
          })}
          {offer && (
            <Box>
              <Button variant="text" size="small" startIcon={<RotateCcw size={16} />} disabled={!proposal || sameAsProposal(draft, proposal)} onClick={reset} sx={{ ml: -1 }}>
                案を作り直す
              </Button>
            </Box>
          )}
          <button type="submit" hidden aria-hidden tabIndex={-1} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
        <Button variant="outlined" onClick={onClose}>キャンセル</Button>
        <Button variant="contained" onClick={save}>保存する</Button>
      </DialogActions>
      {asking && (
        <Dialog open onClose={() => setAsking(false)} maxWidth="xs" fullWidth aria-labelledby="schedule-reset-title">
          <DialogContent sx={{ pt: 3 }}>
            <Typography id="schedule-reset-title" variant="h3" sx={{ mb: 1 }}>入力中の日付を案で置き換えますか？</Typography>
            <Typography variant="body2" color="text.secondary">入力中の日付を案で置き換えます。メモはそのままです。</Typography>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
            <Button variant="outlined" onClick={() => setAsking(false)}>いいえ</Button>
            <Button variant="contained" onClick={applyProposal}>置き換える</Button>
          </DialogActions>
        </Dialog>
      )}
    </Dialog>
  );
}
