import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Link, Stack, TextField, Typography } from '@mui/material';
import { BadgeCheck, ExternalLink, Hammer, Undo2, UserCheck } from 'lucide-react';
import { useState } from 'react';
import { Surface } from '@/components/ui';
import { StatusPill } from '@/components/ui';
import { useToast } from '@/hooks/useToast';
import { tokens } from '@/theme/tokens';
import { PREPARING } from '@/features/portal/portalSteps';
import { buildApproveInput, buildLead, buildReasonInput, buildSubmitInput, buildUrlInput, isStagingUrl } from '../build';
import { BUILD_DECLARE_NOT_YET, canDeclareBuild } from '../stageGates';
import { cleanProxyNote, PROXY_NOTE_MAX, proxyNoteLength, validateProxyNote } from '../proxyApproval';
import { useLiveSession, type LiveRole } from '../session';
import { transitionDesignRefine } from '../designRefineApi';
import { refineCallFailure } from '../designRefineRead';
import { buildRefineGate, refineFailureLines, REFINE_TEXT } from '@/features/studioAi/refine/refineUi';
import { stageCall, useLiveStageDoc } from './LiveQualityData';

/** 理由つきの確認ダイアログ（取り下げ・やり直し・代理承認・代理完了。理由は必須で、お客様にも見える） */
export function ReasonDialog({ title, body, label, confirmLabel, onClose, onConfirm }: {
  title: string; body: string; label: string; confirmLabel: string; onClose: () => void; onConfirm: (note: string) => Promise<void>;
}) {
  const [raw, setRaw] = useState('');
  const [busy, setBusy] = useState(false);
  const note = cleanProxyNote(raw);
  const err = validateProxyNote(note);
  const run = async () => {
    if (err || busy) return;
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
          autoFocus fullWidth multiline minRows={2} label={label} value={raw} onChange={(e) => setRaw(e.target.value)}
          error={raw.length > 0 && !!err} helperText={`${proxyNoteLength(note)} / ${PROXY_NOTE_MAX}`}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>やめる</Button>
        <Button variant="contained" onClick={run} disabled={!!err || busy}>{confirmLabel}</Button>
      </DialogActions>
    </Dialog>
  );
}

type Ask = null | 'withdraw' | 'reopen' | 'proxy' | 'refine-withdraw';

/**
 * 制作の完了（段階 5。LIVE_STAGES_5_8_DATA §2.1）。アフロ（管理者・担当の開発者）が staging URL を宣言 → 承認を依頼 → お客様が確認して承認（管理者は理由つきで代理承認）。
 * 承認はお客様が見ている版（revision）と URL で送る（変わっていたらサーバーが拒否＝読み直し）。表示の出し分けで、権限の実体はサーバー
 */
export function LiveBuildPanel({ pid, role }: { pid: string; role: LiveRole }) {
  const toast = useToast();
  const { account } = useLiveSession();
  const { data, loading, error } = useLiveStageDoc(pid);
  // 品質チェックを依頼した後・完了した後は、制作の完了をやり直せない（サーバーも quality-started で拒否する）
  const qualityStarted = data?.quality.status === 'requested' || data?.quality.status === 'completed';
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<Ask>(null);
  const afro = role === 'admin' || role === 'developer';
  const b = data?.build;

  if (loading) return null;
  if (error || !data || !b) return <Alert severity="error">制作の完了の状態を読み込めませんでした。再読み込みしてください。</Alert>;
  const canDeclare = canDeclareBuild(data.designApproved ? 'approved' : null);
  // 宣言前のお客様には内容を見せず、準備中の文を出す（確認・承認の他の節目と同じ文言）
  if (!afro && !b.status) {
    return (
      <Surface sx={{ mt: 3 }}>
        <Typography variant="h4" component="h2" sx={{ mb: 1 }}>制作の完了</Typography>
        <Typography variant="body2" color="text.secondary" data-testid="build-preparing">{PREPARING}</Typography>
      </Surface>
    );
  }

  const run = async (input: object, done: string) => {
    setBusy(true);
    try {
      await stageCall('transitionBuild', input);
      toast(done, 'success');
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : '操作できませんでした', 'error');
      throw e;
    } finally {
      setBusy(false);
    }
  };
  const safe = (input: object, done: string) => run(input, done).catch(() => false);
  // 手直しの再承認の依頼中（P-17）: 制作パネルは出したまま、押せないボタンに理由を出す（宣言・承認依頼・承認・代理承認。URL の変更は依頼中でもできる）。取り下げは社内・admin（mode に依らない＝P-21）
  const gate = buildRefineGate({ refineRequested: !!data.designRefine, role, affiliation: account.affiliation });
  const urlOk = isStagingUrl(url);
  const shown = b.stagingUrl ? { revision: b.revision, stagingUrl: b.stagingUrl } : null;

  const tone = b.status === 'approved' ? 'success' : b.status === 'requested' ? 'info' : 'neutral';
  const label = b.status === 'approved' ? '承認済み' : b.status === 'requested' ? 'お客様の承認待ち' : b.status === 'declared' ? '確認用 URL を登録済み' : '未登録';

  return (
    <Surface sx={{ mt: 3 }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5, flexWrap: 'wrap', rowGap: 1 }}>
        <Hammer size={18} aria-hidden />
        <Typography variant="h4" component="h2">制作の完了</Typography>
        <StatusPill tone={tone}>{label}</StatusPill>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {buildLead(afro)}
      </Typography>
      {b.stagingUrl && (
        <Box sx={{ mb: 1.5, p: 1.5, borderRadius: 2, bgcolor: tokens.color.surfaceMuted, overflowWrap: 'anywhere' }}>
          <Typography variant="caption" component="div" sx={{ mb: 0.5 }}>確認用 URL</Typography>
          <Link href={b.stagingUrl} target="_blank" rel="noopener noreferrer" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
            {b.stagingUrl} <ExternalLink size={14} aria-hidden />
          </Link>
        </Box>
      )}

      {gate.pending && (
        <Alert severity="info" sx={{ mb: 1.5 }} data-testid="build-refine-pending" role="status">
          <Typography variant="body2" sx={{ fontWeight: 700 }}>{gate.text}</Typography>
          <Typography variant="caption" component="div">{REFINE_TEXT.buildPendingBody}</Typography>
          {gate.canWithdraw && data.designRefine && (
            <Button size="small" startIcon={<Undo2 size={14} />} sx={{ mt: 0.5, ml: -1 }} disabled={busy} onClick={() => setAsk('refine-withdraw')}>{REFINE_TEXT.buildWithdrawBtn}</Button>
          )}
        </Alert>
      )}
      {afro && !b.status && !canDeclare && (
        <Typography variant="body2" color="text.secondary" data-testid="build-declare-not-yet" sx={{ mb: 1 }}>{BUILD_DECLARE_NOT_YET}</Typography>
      )}
      {afro && b.status !== 'requested' && b.status !== 'approved' && (b.status || canDeclare) && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 1 }}>
          <TextField
            fullWidth size="small" label="確認用（staging）の URL" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value.trim())}
            error={url.length > 0 && !urlOk} helperText={url.length > 0 && !urlOk ? 'https で始まる URL を入力してください' : ' '}
          />
          <Button
            variant={b.status ? 'outlined' : 'contained'} disabled={!urlOk || busy || (gate.pending && !b.status)} sx={{ flexShrink: 0, alignSelf: 'flex-start', minHeight: 40 }}
            onClick={() => safe(buildUrlInput(pid, b.status ? 'updateUrl' : 'declare', url), '確認用 URL を登録しました').then((ok) => ok && setUrl(''))}
          >
            {b.status ? 'URL を変更' : '制作の完了を宣言'}
          </Button>
        </Stack>
      )}
      {afro && b.status === 'declared' && (
        <Button variant="contained" startIcon={<BadgeCheck size={16} />} disabled={busy || gate.pending} onClick={() => safe(buildSubmitInput(pid), 'お客様へ承認を依頼しました')}>
          お客様へ承認を依頼
        </Button>
      )}
      {afro && b.status === 'requested' && (
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          <Button startIcon={<Undo2 size={16} />} onClick={() => setAsk('withdraw')} disabled={busy}>依頼を取り下げる</Button>
          {role === 'admin' && shown && <Button startIcon={<UserCheck size={16} />} onClick={() => setAsk('proxy')} disabled={busy || gate.pending}>代理で承認</Button>}
        </Stack>
      )}
      {afro && b.status === 'approved' && !qualityStarted && <Button startIcon={<Undo2 size={16} />} onClick={() => setAsk('reopen')} disabled={busy}>やり直す（下書きに戻す）</Button>}
      {role === 'client' && b.status === 'requested' && shown && (
        <Button variant="contained" startIcon={<BadgeCheck size={16} />} disabled={busy || gate.pending} onClick={() => safe(buildApproveInput(pid, shown, null), '制作の完了を承認しました')}>
          仕上がりを確認して承認する
        </Button>
      )}

      {ask === 'refine-withdraw' && data.designRefine && (
        <ReasonDialog
          title="手直しの確認の依頼を取り下げますか" body="取り下げると制作を進められます。理由はお客様にも表示されます。" label="取り下げの理由" confirmLabel="取り下げる"
          onClose={() => setAsk(null)}
          onConfirm={async (note) => {
            setBusy(true);
            try {
              await transitionDesignRefine(pid, 'withdraw', { revision: data.designRefine!.revision, contentHash: data.designRefine!.contentHash, variant: '' }, note);
              toast('手直しの確認の依頼を取り下げました', 'success');
            } catch (e) {
              toast(refineFailureLines(refineCallFailure(e), '操作できませんでした。接続を確かめて、もう一度お試しください')[0], 'error');
              throw e;
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
      {ask === 'withdraw' && (
        <ReasonDialog
          title="承認の依頼を取り下げますか" body="理由はお客様にも表示されます。" label="取り下げの理由" confirmLabel="取り下げる"
          onClose={() => setAsk(null)} onConfirm={(note) => run(buildReasonInput(pid, 'withdraw', note), '取り下げました').then(() => undefined)}
        />
      )}
      {ask === 'reopen' && (
        <ReasonDialog
          title="制作の完了をやり直しますか" body="承認を取り消して下書きに戻します。理由はお客様にも表示されます。" label="やり直しの理由" confirmLabel="やり直す"
          onClose={() => setAsk(null)} onConfirm={(note) => run(buildReasonInput(pid, 'reopen', note), '下書きに戻しました').then(() => undefined)}
        />
      )}
      {ask === 'proxy' && shown && (
        <ReasonDialog
          title="お客様に代わって承認しますか" body="お客様の承認として記録されます（代理の記録が残ります）。" label="代理で承認する理由" confirmLabel="代理で承認する"
          onClose={() => setAsk(null)} onConfirm={(note) => run(buildApproveInput(pid, shown, note), '代理で承認しました').then(() => undefined)}
        />
      )}
    </Surface>
  );
}
