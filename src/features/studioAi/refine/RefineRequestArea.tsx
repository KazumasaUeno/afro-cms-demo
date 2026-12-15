import { Alert, Box, Button, Checkbox, FormControlLabel, Stack, Typography } from '@mui/material';
import { Send, Undo2, UserCheck } from 'lucide-react';
import { StatusPill } from '@/components/ui';
import type { RefineReason } from '@/shared/ai/studioRefine';
import { REFINE_TEXT as T, refineAckList, refineRequestBlocks, refineRevisionsLeftNote, type RefineAcks, type RefineButtons } from './refineUi';

/**
 * 再承認の依頼の区画（IMPL_PLAN_STUDIO_HTML_IO U9。REQ §9A・§12-8）。変わったページの一覧・ページごとの確認（ack＝{pageKey, sha}）・連絡先の件数・依頼。
 * 依頼中は「お客様の確認待ち」・取り下げ・代理承認（admin）。見た目だけ（callable に触れない）。協力会社には何も出さない（buttons が全部 false のとき呼ばない）
 */

export interface RefineChangedPage { pageKey: string; label: string; curSha: string; cur: number }

export interface RefineRequestAreaProps {
  buttons: RefineButtons;
  usable: boolean;
  reason: RefineReason | null;
  changed: readonly RefineChangedPage[];
  /** 変わったページの連絡先の形の文字の合計（読めなければ null＝出さない） */
  contacts: number | null;
  /** 表示できない（読み口を通らない）変わったページの名前 */
  unreadable: readonly string[];
  revisionsLeft: number | null;
  acks: RefineAcks;
  busy: boolean;
  onAck: (pageKey: string, sha: string, on: boolean) => void;
  onCompare: (pageKey: string) => void;
  onSubmit: () => void;
  /** 依頼中（design.refine が requested）のとき */
  /** demo: デモ（保存しない）。お客様のポータルには出ないので、その旨の文言にする（12-15 QA） */
  pending: { changedCount: number; customerVisible: boolean; demo?: boolean } | null;
  onWithdraw: () => void;
  onProxy: () => void;
}

export function RefineRequestArea(p: RefineRequestAreaProps) {
  if (p.pending) {
    return (
      <Box data-testid="refine-pending" sx={{ mt: 2.5 }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75, flexWrap: 'wrap', rowGap: 1 }}>
          <Typography variant="body2" sx={{ fontWeight: 700 }} component="h4">{T.requestTitle}</Typography>
          <StatusPill tone="info">{T.pendingTitle}</StatusPill>
        </Stack>
        <Typography variant="body2" role="status" sx={{ mb: 0.5 }}>{p.pending.demo ? T.pendingDemo : p.pending.customerVisible ? T.pendingCustomer : T.pendingInternal}</Typography>
        <Typography variant="caption" sx={{ display: 'block', mb: 1 }}>{T.pendingChanged(p.pending.changedCount)}</Typography>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          {p.buttons.withdraw && <Button variant="outlined" size="small" startIcon={<Undo2 size={16} />} disabled={p.busy} onClick={p.onWithdraw}>{T.withdrawBtn}</Button>}
          {p.buttons.proxy && <Button variant="outlined" size="small" startIcon={<UserCheck size={16} />} disabled={p.busy} onClick={p.onProxy}>{T.proxyBtn}</Button>}
        </Stack>
      </Box>
    );
  }
  if (!p.buttons.request) return null;
  const acked = refineAckList(p.changed, p.acks);
  const blocks = refineRequestBlocks({ usable: p.usable, reason: p.reason, changedCount: p.changed.length, unreadable: p.unreadable, allAcked: acked !== null, revisionsLeft: p.revisionsLeft ?? 99 });
  const left = refineRevisionsLeftNote(p.revisionsLeft);
  return (
    <Box data-testid="refine-request" sx={{ mt: 2.5 }}>
      <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.5 }} component="h4">{T.requestTitle}</Typography>
      <Typography variant="caption" sx={{ display: 'block', mb: 1 }}>{T.requestLead}</Typography>
      {p.changed.length > 0 && (
        <Box sx={{ mb: 1 }}>
          <Typography variant="caption" sx={{ display: 'block', fontWeight: 700 }}>{T.requestChangedTitle}</Typography>
          {p.changed.map((c) => (
            <Stack key={c.pageKey} direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap' }}>
              <FormControlLabel
                sx={{ mr: 0 }}
                control={<Checkbox size="small" checked={p.acks[c.pageKey] === c.curSha} disabled={p.busy || p.unreadable.includes(c.label)} onChange={(e) => p.onAck(c.pageKey, c.curSha, e.target.checked)} />}
                label={T.requestAck(c.label)}
              />
              <Button size="small" variant="text" onClick={() => p.onCompare(c.pageKey)}>{T.compare}</Button>
            </Stack>
          ))}
        </Box>
      )}
      {typeof p.contacts === 'number' && p.contacts > 0 && <Alert severity="info" sx={{ mb: 1 }} data-testid="refine-request-contacts">{T.requestContacts(p.contacts)}</Alert>}
      {left && <Typography variant="caption" role="status" data-testid="refine-revisions-left" sx={{ display: 'block', mb: 1, fontWeight: 700 }}>{left}</Typography>}
      {blocks.length > 0 && (
        <Box role="note" data-testid="refine-request-blocks" sx={{ mb: 1 }}>
          <Typography variant="caption" sx={{ display: 'block', fontWeight: 700 }}>{T.requestBlocksTitle}</Typography>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>{blocks.map((b) => <Typography key={b} component="li" variant="caption">{b}</Typography>)}</Box>
        </Box>
      )}
      <Button variant="contained" startIcon={<Send size={16} />} disabled={blocks.length > 0 || p.busy} onClick={p.onSubmit}>{p.busy ? T.requestBusy : T.requestBtn}</Button>
    </Box>
  );
}
