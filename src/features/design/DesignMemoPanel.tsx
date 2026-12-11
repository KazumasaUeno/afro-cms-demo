import { Box, Button, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { tokens } from '@/theme/tokens';
import type { DesignId } from '@/types';
import { checkMemo, editDraft, finishSave, normalizeMemo, rebaseDrafts, MEMO_CHECK_TEXT, MEMO_LABEL, MEMO_MAX, memoDirty, memoLength, mergeOptimistic, runMemoSave, type DesignMemoNotes, type MemoDrafts, type MemoOptimistic } from './designMemo';

/** 案のメモの入れ物（demo は store、live は design/memo。画面は同じ） */
export interface DesignMemoBinding {
  /** 保存済みのメモ（案ごと） */
  notes: DesignMemoNotes;
  /** いまの design/memo の editSeq（入力を始めた時点の値を基準にして送る。demo は 0） */
  editSeq: number;
  /** 書き換えられるか（協力会社の開発者・アーカイブ中は false＝読むだけ） */
  canEdit: boolean;
  /** 保存。baseEditSeq は入力を始めた時点の editSeq。成功したら新しい editSeq（demo は返さない）。競合は MemoConflictError、ほかは Error */
  onSave: (variant: DesignId, text: string, baseEditSeq: number) => Promise<number | void>;
  /** 読み込み中（お知らせだけ出す） */
  loading?: boolean;
  /** メモを読めない・読み込みに失敗した（デザインの表示は消さない。保存は止める） */
  unavailable?: boolean;
}

type Status = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'conflict'; message: string } | { kind: 'error'; message: string };

/** 表示中の案 1 つのメモ。locked（承認済み）でも隠さない。下書きは案ごとに持ち、案を切り替えても消さない */
export function DesignMemoPanel({ variant, variantName, memo }: { variant: DesignId; variantName: string; memo: DesignMemoBinding }) {
  const [drafts, setDrafts] = useState<MemoDrafts>({});
  const [statuses, setStatuses] = useState<Partial<Record<DesignId, Status>>>({});
  const [opt, setOpt] = useState<MemoOptimistic | null>(null);
  const status: Status = statuses[variant] ?? { kind: 'idle' };
  const setStatus = (id: DesignId, st: Status) => setStatuses((p) => ({ ...p, [id]: st }));

  // 自分の保存の直後はサーバーの購読が追いつくまで、返った editSeq と保存した本文を使う（続けて保存しても競合にしない・古い本文を一瞬出さない）
  const cur = mergeOptimistic({ notes: memo.notes, editSeq: memo.editSeq }, opt);
  const saved = cur.notes[variant] ?? '';
  const draft = drafts[variant];
  const value = draft?.text ?? saved;
  const dirty = memoDirty(draft?.text, saved);
  const check = checkMemo(value);
  const len = memoLength(value);
  const over = len > MEMO_MAX;
  const id = `design-memo-${variant}`;
  const blocked = !!memo.unavailable || !!memo.loading;

  if (!memo.canEdit) {
    // 読むだけ（協力会社・アーカイブ）。あるときだけ出す
    if (!saved) return null;
    return (
      <Box sx={{ mt: 2 }} data-testid="design-memo-readonly">
        <Typography variant="caption" sx={{ display: 'block', fontWeight: 700, mb: 0.5 }}>{MEMO_LABEL}</Typography>
        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{saved}</Typography>
      </Box>
    );
  }

  const save = async () => {
    if (status.kind === 'saving') return;
    const target = variant;
    const sentDraft = draft;
    setStatus(target, { kind: 'saving' });
    const r = await runMemoSave({ id: target, draft: sentDraft, saved, currentSeq: cur.editSeq, rebase: status.kind === 'conflict', unavailable: blocked, onSave: memo.onSave });
    if (r.kind === 'skipped') { setStatus(target, { kind: 'idle' }); return; }
    if (r.kind === 'saved') {
      // 保存を始めた時点の下書きのままのときだけ消す（その間に打った文字・別の案の下書きは残す）
      setDrafts((p) => rebaseDrafts(finishSave(p, target, sentDraft!.gen), r.base!, r.editSeq, target));
      if (r.editSeq !== null) {
        const text = normalizeMemo(sentDraft!.text);
        setOpt((o) => {
          const base = mergeOptimistic({ notes: memo.notes, editSeq: memo.editSeq }, o);
          const notes = { ...base.notes };
          if (text === '') delete notes[target]; else notes[target] = text;
          return { editSeq: r.editSeq!, notes };
        });
      }
      setStatus(target, { kind: 'saved' });
    } else setStatus(target, r.kind === 'conflict' ? { kind: 'conflict', message: r.message } : { kind: 'error', message: r.message });
  };

  return (
    <Box sx={{ mt: 2 }} data-testid="design-memo">
      <TextField
        id={id}
        label={MEMO_LABEL}
        value={value}
        onChange={(e) => { const t = e.target.value; setDrafts((p) => editDraft(p, variant, t, cur.editSeq)); if (status.kind === 'saved' || status.kind === 'error') setStatus(variant, { kind: 'idle' }); }}
        multiline
        minRows={3}
        maxRows={12}
        fullWidth
        disabled={memo.loading}
        placeholder={`${variantName}について、お客様にも伝えたいことを書きます（空にして保存すると消えます）`}
        error={check !== 'ok' || over}
        helperText={check !== 'ok' ? MEMO_CHECK_TEXT[check] : undefined}
        inputProps={{ 'aria-describedby': `${id}-status` }}
      />
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mt: 1, flexWrap: 'wrap' }} useFlexGap>
        <Button variant="contained" size="small" onClick={() => { void save(); }} disabled={!dirty || check !== 'ok' || status.kind === 'saving' || blocked}>
          {status.kind === 'saving' ? '保存しています…' : '保存'}
        </Button>
        <Typography variant="caption" sx={{ fontVariantNumeric: 'tabular-nums', color: over ? tokens.color.danger : tokens.color.muted }} aria-label={`文字数 ${len} / ${MEMO_MAX}`}>
          {len}/{MEMO_MAX}
        </Typography>
        <Typography id={`${id}-status`} variant="caption" role={status.kind === 'error' || status.kind === 'conflict' ? 'alert' : 'status'} sx={{ color: status.kind === 'error' || status.kind === 'conflict' ? tokens.color.warningInk : tokens.color.muted }}>
          {status.kind === 'saved' && !dirty && '保存しました'}
          {status.kind === 'conflict' && status.message}
          {status.kind === 'error' && status.message}
          {status.kind === 'idle' && dirty && '未保存の変更があります'}
        </Typography>
      </Stack>
      {status.kind === 'conflict' && (
        <Box sx={{ mt: 1, p: 1.5, borderRadius: 2, bgcolor: tokens.color.bgSubtle }} data-testid="design-memo-latest">
          <Typography variant="caption" sx={{ display: 'block', fontWeight: 700 }}>最新のメモ</Typography>
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{saved || '（メモなし）'}</Typography>
          <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>確かめたうえでもう一度保存すると、上の内容で置き換わります。</Typography>
        </Box>
      )}
      {memo.unavailable && <Typography variant="caption" role="status" sx={{ display: 'block', mt: 1 }}>メモを読み込めなかったため、保存できません。デザインの表示には影響しません。</Typography>}
    </Box>
  );
}
