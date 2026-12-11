import { Box, Button, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { tokens } from '@/theme/tokens';
import type { DesignId } from '@/types';
import { checkMemo, MEMO_CHECK_TEXT, MEMO_LABEL, MEMO_MAX, MemoConflictError, memoDirty, memoLength, type DesignMemoNotes } from './designMemo';

/** 案のメモの入れ物（demo は store、live は design/memo。画面は同じ） */
export interface DesignMemoBinding {
  /** 保存済みのメモ（案ごと） */
  notes: DesignMemoNotes;
  /** 書き換えられるか（協力会社の開発者・アーカイブ中は false＝読むだけ） */
  canEdit: boolean;
  /** 保存。失敗は Error（競合は MemoConflictError。message をそのまま出す） */
  onSave: (variant: DesignId, text: string) => Promise<void>;
  /** 読み込み中（お知らせだけ出す） */
  loading?: boolean;
  /** メモを読めない・読み込みに失敗した（デザインの表示は消さない） */
  unavailable?: boolean;
}

type Status = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'conflict'; message: string } | { kind: 'error'; message: string };

/** 表示中の案 1 つのメモ。locked（承認済み）でも隠さない */
export function DesignMemoPanel({ variant, variantName, memo }: { variant: DesignId; variantName: string; memo: DesignMemoBinding }) {
  const saved = memo.notes[variant] ?? '';
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  // 案を切り替えたら、その案の状態から始める（別の案の入力を持ち越さない）
  useEffect(() => { setDraft(undefined); setStatus({ kind: 'idle' }); }, [variant]);

  const value = draft ?? saved;
  const dirty = memoDirty(draft, saved);
  const check = checkMemo(value);
  const len = memoLength(value);
  const over = len > MEMO_MAX;
  const id = `design-memo-${variant}`;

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
    if (check !== 'ok' || !dirty || status.kind === 'saving') return;
    setStatus({ kind: 'saving' });
    try {
      await memo.onSave(variant, value);
      setDraft(undefined);
      setStatus({ kind: 'saved' });
    } catch (e) {
      if (e instanceof Error && e instanceof MemoConflictError) {
        // 入力は残す。最新を下に出すので、確かめてから保存し直す（上書きになる）
        setStatus({ kind: 'conflict', message: e.message });
      } else {
        setStatus({ kind: 'error', message: e instanceof Error ? e.message : '保存できませんでした。接続を確かめて、もう一度お試しください' });
      }
    }
  };

  return (
    <Box sx={{ mt: 2 }} data-testid="design-memo">
      <TextField
        id={id}
        label={MEMO_LABEL}
        value={value}
        onChange={(e) => { setDraft(e.target.value); if (status.kind !== 'saving') setStatus({ kind: 'idle' }); }}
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
        <Button variant="contained" size="small" onClick={() => { void save(); }} disabled={!dirty || check !== 'ok' || status.kind === 'saving' || memo.loading}>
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
          <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>確かめたうえで保存すると、上の内容で置き換わります。</Typography>
        </Box>
      )}
      {memo.unavailable && <Typography variant="caption" role="status" sx={{ display: 'block', mt: 1 }}>メモを読み込めませんでした。デザインの表示には影響しません。</Typography>}
    </Box>
  );
}
