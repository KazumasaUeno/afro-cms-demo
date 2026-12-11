import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, FormControlLabel, Radio, RadioGroup, Stack, TextField, Typography,
} from '@mui/material';
import { RotateCcw, Sparkles, Undo2, UserCheck } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { DesignId } from '@/types';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { BuildFlowNavView } from '@/components/layout/BuildFlowNavView';
import { useToast } from '@/hooks/useToast';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useRepositories } from '@/repositories';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { DesignStudioView } from '@/features/design/DesignStudioView';
import { designReqDone } from '@/features/design/designReq';
import { DeviceFrameView } from '@/features/design/DeviceFrameView';
import { RequestApprovalAction } from '@/features/portal/RequestApprovalButtonView';
import {
  designAiBadge, designAiCopyUsable, designAiPhase, designApprovedText, designCurrentBasis, designDraftFrames, designLiveButtons, designLiveDescription,
  designProxyBlock, designProxyStale, designRequestBlock, designShowsVersion, designSitemapNote, designVersionFrames, DESIGN_REQUEST_CONFIRM, DESIGN_TEXT,
  type DesignProxyTarget, type DesignViewerRole,
} from '@/features/design/liveDesignUi';
import { parseAiFlagMode, type AiFlagMode } from '@/features/requirements/aiDraft/aiDraftState';
import { designAMissing } from '@/shared/ai/designRules';
import { PROXY_NOTE_MAX, proxyNoteLength } from '../proxyApproval';
import { MemoConflictError } from '@/features/design/designMemo';
import { DesignConflictError, DESIGN_CONFLICT_TEXT, designMemoKey, designProxyNote, designReasonNote } from '../design';
import type { ProjectDoc } from '../model';
import { useLiveDesign, useLiveDesignActions, useLiveDesignMemo, useLiveProjects } from '../repositories';
import { useLiveSession } from '../session';
import { LoadError } from './shared';
import { LiveStudioAiSection } from '../LiveStudioAiSection';

/** 画面の AI ボタンの表示フラグ（VITE_FEATURE_AI_DESIGN。既定 off。表示だけでサーバーの AI_DESIGN_MODE が正） */
const AI_DESIGN_FLAG: AiFlagMode = parseAiFlagMode(import.meta.env.VITE_FEATURE_AI_DESIGN);

const EMPTY_AFTER = { nodes: [], edges: [] };

/**
 * live のデザインスタジオ（管理者 /ai-studio/design・担当の開発者 /dev/design。LIVE_DESIGN_IMPL_PLAN U3b・P-2）。
 * 見た目は demo と同じ部品（DesignStudioView・DeviceFrameView・BuildFlowNavView）。下書きは submitDesign と同じ純関数で描き（E-2）、
 * 依頼中・承認済みはお客様に出した版を描く。書き込みはすべて callable。取り下げ・やり直し・代理承認は理由必須でお客様にも見える。
 * 「全ページ構築へ進む」は出さない（OQ-S6）。表示の出し分けだけで、権限の実体は firestore.rules と callable。HearingGate の内側に置く
 */
export default function LiveDesignStudioPage() {
  const currentId = useRepositories().projects.useCurrentId();
  const doc = useLiveProjects().data.find((p) => p.id === currentId);
  if (!doc) return null;
  return <LiveDesignStudio key={doc.id} doc={doc} />;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : '操作できませんでした。接続を確かめてください');

type NoteKind = 'withdraw' | 'reopen' | 'proxy';

const NOTE_TEXT: Record<NoteKind, { title: string; body: string; label: string; go: string }> = {
  withdraw: { title: '承認の依頼を取り下げますか？', body: 'お客様の承認待ちを取り下げ、下書きに戻します。直した後にもう一度依頼してください。', label: '取り下げる理由', go: '取り下げる' },
  reopen: { title: '承認済みのデザインを下書きに戻しますか？', body: 'お客様の承認が外れて下書きに戻ります。直した後にもう一度お客様へ承認を依頼してください。', label: '下書きに戻す理由', go: '下書きに戻す' },
  proxy: { title: 'お客様の代わりに承認しますか？', body: 'お客様が選んだ案で、表示しているデザイン案がお客様の承認済みになります。「アフロ（あなたの名前）が代理で承認」と案・理由・日時が承認の履歴に残り、お客様ポータルにも表示されます。', label: '代理で承認する理由', go: '代理で承認する' },
};

function LiveDesignStudio({ doc }: { doc: ProjectDoc }) {
  const { account } = useLiveSession();
  const toast = useToast();
  const navigate = useNavigate();
  const routes = useProjectRoutes();
  const reduced = useReducedMotion();
  const pid = doc.id;
  const { requirements, approvals } = useRepositories();
  const q = useLiveDesign(pid);
  const hearing = requirements.useCurrent(pid);
  const history = approvals.useHistory(pid);
  const actions = useLiveDesignActions(pid);
  // メモは別の購読（読めなくてもデザインの表示は消さない）。担当の開発者・管理者は常に読める
  const memoQ = useLiveDesignMemo(pid, { key: designMemoKey(pid, null, false) });

  const role = account.role as DesignViewerRole;
  const summary = q.summary;
  const status = summary?.status ?? null;
  const reqApproved = doc.requirements.status === 'approved';
  const sitemapApproved = q.sitemap?.status === 'approved';
  const aiPhase = designAiPhase(q.aiDraft);
  const aiRunning = aiPhase === 'running';
  // 実行中のまま lease が切れたら、文書が変わらなくても失敗の表示へ切り替える（サイトマップと同じ）
  const [, setLeaseTick] = useState(0);
  const leaseAt = q.aiDraft?.running ? q.aiDraft.leaseUntilMs : undefined;
  useEffect(() => {
    if (leaseAt === undefined) return undefined;
    const wait = leaseAt - Date.now();
    if (wait <= 0) return undefined;
    const t = window.setTimeout(() => setLeaseTick((n) => n + 1), Math.min(wait + 50, 2_147_000_000));
    return () => window.clearTimeout(t);
  }, [leaseAt]);

  const showsVersion = designShowsVersion(status);
  const basis = designCurrentBasis({ sitemap: q.sitemap, reqStatus: doc.requirements.status, reqRevision: doc.requirements.revision, answersSeq: q.requirements?.editSeq ?? null });
  const aiUsable = designAiCopyUsable(q.internal, basis);
  const hasAiCopy = !!q.internal?.aiCopy;
  const designAnswers = q.requirements?.answers;
  const hearingAnswers = hearing.data.answers;
  const sitemapAfter = q.sitemapVersion?.after;
  const frames = useMemo(() => {
    if (showsVersion) return q.version ? designVersionFrames(pid, q.version) : null;
    return designDraftFrames({
      projectId: pid,
      project: { siteName: doc.siteName, clientName: doc.clientName, siteUrl: doc.siteUrl, industry: doc.industry, accent: doc.accent },
      hearing: hearingAnswers ?? {},
      designAnswers: designAnswers ?? {},
      sitemapAfter: sitemapAfter ?? EMPTY_AFTER,
    }, aiUsable ? q.internal?.aiCopy ?? null : null);
  }, [showsVersion, q.version, q.internal, aiUsable, pid, doc.siteName, doc.clientName, doc.siteUrl, doc.industry, doc.accent, hearingAnswers, designAnswers, sitemapAfter]);

  /* ---------- 操作（1 つずつ。二重送信しない） ---------- */
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const run = async (fn: () => Promise<unknown>, done: string): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      await fn();
      toast(done);
      return true;
    } catch (e) {
      toast(errText(e), 'error');
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const [note, setNote] = useState<NoteKind | null>(null);
  const [noteText, setNoteText] = useState('');
  const [proxyVariant, setProxyVariant] = useState<DesignId | null>(null);
  // ダイアログを開いた時点の版（取り下げ・やり直しは要約の revision、代理承認は版の revision・contentHash。CX-F1・CX-F2）
  const [noteTarget, setNoteTarget] = useState<DesignProxyTarget | null>(null);
  const [confirmRequest, setConfirmRequest] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);

  if (q.loading || hearing.loading || history.loading) return <RouteLoader label="デザインスタジオ" />;
  if (q.error || hearing.error) return <LoadError what="デザインスタジオ" />;
  if (history.error) return <LoadError what="承認の記録" />;

  const missingA = showsVersion ? 0 : designAMissing(designAnswers).length;
  const hasVersion = !!q.version && !!summary && q.version.revision === summary.revision && q.version.contentHash === summary.contentHash;
  const b = designLiveButtons({
    role, archived: doc.archived, reqApproved, sitemapApproved, status, aiRunning, hasVersion, aiMode: AI_DESIGN_FLAG, missingA, hasAiCopy,
  });
  const block = designRequestBlock({ missingA, aiRunning });
  const offered = q.version?.offered ?? [];
  const variantName = (id: DesignId | undefined) => frames?.variants.find((v) => v.id === id)?.name;

  const openNote = (kind: NoteKind) => {
    setNoteText('');
    setProxyVariant(null);
    const v = q.version;
    setNoteTarget(kind === 'proxy'
      ? (v ? { revision: v.revision, contentHash: v.contentHash } : null)
      : (summary ? { revision: summary.revision, contentHash: summary.contentHash ?? '' } : null));
    setNote(kind);
  };
  const aiStart = () => { void run(() => actions.requestCopy({}), 'AI がデザイン案の文言を作成しています'); };
  const regenerate = async () => {
    const ok = await run(() => actions.requestCopy({ regenerate: true, replaceCopy: true, confirmReplace: true }), 'AI がデザイン案の文言を作り直しています');
    if (ok) setConfirmRegen(false);
  };
  const submit = async () => {
    const ok = await run(
      () => actions.submit({ expectRevision: summary?.revision ?? 0, baseAnswersSeq: q.requirements?.editSeq ?? 0, copy: aiUsable ? 'ai' : 'rule' }),
      'お客様へデザイン案の承認を依頼しました',
    );
    if (ok) setConfirmRequest(false);
  };

  /* ---------- 見出しの横（依頼・AI） ---------- */
  const requestAction: ReactNode = b.request || b.aiCreate || b.aiRegenerate ? (
    <Stack alignItems={{ xs: 'stretch', sm: 'flex-end' }} spacing={0.5}>
      <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1, justifyContent: { sm: 'flex-end' } }}>
        {b.aiCreate && <Button variant="outlined" startIcon={<Sparkles size={16} />} disabled={busy} onClick={aiStart}>AI で文言を作る</Button>}
        {b.aiRegenerate && <Button variant="outlined" startIcon={<Sparkles size={16} />} disabled={busy} onClick={() => setConfirmRegen(true)}>AI で作り直す</Button>}
        {/* 押すと DS-4 の確認ダイアログ（お客様に見える文言の確認）を出してから依頼する */}
        {b.request && <RequestApprovalAction busy={busy} blockedReason={block ?? undefined} onClick={() => setConfirmRequest(true)} />}
      </Stack>
      {b.request && block && <Typography variant="caption" role="note">{block}</Typography>}
      {(b.aiCreate || b.aiRegenerate) && <Typography variant="caption" sx={{ maxWidth: 420 }}>{DESIGN_TEXT.aiExternal}</Typography>}
    </Stack>
  ) : undefined;

  /* ---------- 採用待ちの右側 ---------- */
  const pendingAction: ReactNode = status === 'requested' ? (
    <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1, justifyContent: { md: 'flex-end' } }}>
      {b.withdraw && (
        <Button variant="outlined" startIcon={<Undo2 size={16} />} disabled={busy} onClick={() => openNote('withdraw')}>依頼を取り下げる</Button>
      )}
      {b.proxy && (
        <Button variant="outlined" startIcon={<UserCheck size={16} />} disabled={busy} onClick={() => openNote('proxy')}>代理で承認</Button>
      )}
      {!b.withdraw && !b.proxy && <Typography variant="body2" color="text.secondary" role="status">お客様の承認待ち（お客様ポータルで選びます）</Typography>}
    </Stack>
  ) : (
    <Typography variant="body2" color="text.secondary" role="status" sx={{ flexShrink: 0 }}>まだお客様へ依頼していません</Typography>
  );

  const approvedAction: ReactNode = b.reopen ? (
    <Button variant="outlined" startIcon={<RotateCcw size={16} />} disabled={busy} onClick={() => openNote('reopen')}>下書きに戻す</Button>
  ) : undefined;

  /* ---------- 見出しの下 ---------- */
  const sitemapNote = designSitemapNote(summary, q.sitemap);
  const approvedText = designApprovedText(summary, history.data, variantName(summary?.selected));
  const banner = (
    <>
      {aiRunning && (
        <Stack direction="row" spacing={1.5} alignItems="center" role="status" sx={{ mb: 2, px: 2, py: 1.5, borderRadius: 3, bgcolor: 'action.hover' }}>
          <CircularProgress size={18} aria-hidden />
          <Typography variant="body2">{DESIGN_TEXT.aiRunning}</Typography>
        </Stack>
      )}
      {!showsVersion && aiPhase === 'failed' && <Alert severity="warning" sx={{ mb: 2 }}>{DESIGN_TEXT.aiFailed}</Alert>}
      {!showsVersion && !aiRunning && hasAiCopy && !aiUsable && <Alert severity="info" sx={{ mb: 2 }}>{DESIGN_TEXT.aiStale}</Alert>}
      {sitemapNote && <Alert severity="warning" sx={{ mb: 2 }}>{sitemapNote}</Alert>}
      {approvedText && <Typography variant="body2" role="status" sx={{ mb: 2 }}>{approvedText}</Typography>}
    </>
  );

  // 版を読めない（依頼中・承認済みなのに版が無い）ときは、空の見本を出さず読み込みの失敗にする
  if (!frames) return <LoadError what="デザイン案" />;

  const isProxy = note === 'proxy';
  const parsed = note === null ? null : isProxy ? designProxyNote(noteText) : designReasonNote(noteText);
  const cleaned = parsed && 'note' in parsed ? parsed.note : '';
  const noteError = !parsed ? null : 'error' in parsed ? parsed.error : isProxy ? designProxyBlock(proxyVariant, offered, cleaned) : null;
  // 開いている間に版・要約が変わった（競合）ときは、ダイアログを閉じて最新を見てもらう（開き直すと今の版で組み直す）
  const closeOnConflict = (fn: () => Promise<unknown>) => async () => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof DesignConflictError) setNote(null);
      throw e;
    }
  };
  const submitNote = async () => {
    if (!note || noteError || !noteTarget) return;
    const target = noteTarget;
    let ok = false;
    if (note === 'withdraw') ok = await run(closeOnConflict(() => actions.withdraw(cleaned, target.revision)), 'お客様への承認の依頼を取り下げました');
    else if (note === 'reopen') ok = await run(closeOnConflict(() => actions.reopen(cleaned, target.revision)), 'デザインを下書きに戻しました。直した後にもう一度お客様へ承認を依頼してください');
    else if (proxyVariant) {
      // 送るのは開いた時点の版（CX-F1）。今の版と違えば送らない
      if (designProxyStale(target, q.version)) {
        setNote(null);
        toast(DESIGN_CONFLICT_TEXT.approve, 'error');
        return;
      }
      ok = await run(closeOnConflict(() => actions.proxyApprove({ revision: target.revision, contentHash: target.contentHash, variant: proxyVariant }, cleaned)), 'デザインを代理で承認しました');
    }
    if (ok) setNote(null);
  };
  const t = note ? NOTE_TEXT[note] : null;
  const description = designLiveDescription(status, doc.archived, frames.copySource);

  return (
    <>
      <DesignStudioView
        // 開発者画面の /dev/design は戻る導線を出さない（demo と同じ）
        backTo={routes.dev ? undefined : routes.detail(pid)}
        nav={<BuildFlowNavView done={{ sitemap: sitemapApproved, designRequirements: designReqDone({ designStatus: status, answers: designAnswers, loaded: true }), design: status === 'approved' }} />}
        ctx={frames.ctx}
        variants={frames.variants}
        selected={status === 'approved' ? summary?.selected ?? null : null}
        approvedAt={status === 'approved' ? summary?.approvedAt : undefined}
        sitemapOk={showsVersion || sitemapApproved}
        sitemapApproved={sitemapApproved}
        reqOk={showsVersion || missingA === 0}
        missing={missingA}
        // 「AI提案」は AI の文言のときだけ（AC-28）
        aiBadge={designAiBadge(frames.copySource)}
        // live は必ず説明を渡す（demo の既定文＝「AI が…作ります」を出さない。QA D-1）
        description={description}
        requestAction={requestAction}
        banner={banner}
        pendingAction={pendingAction}
        approvedAction={approvedAction}
        build={null}
        memo={{
          notes: memoQ.memo.notes,
          editSeq: memoQ.memo.editSeq,
          // 協力会社の開発者・アーカイブ中は読むだけ（サーバーも拒否する）
          canEdit: !doc.archived && !(account.role === 'developer' && account.affiliation === 'partner'),
          // 基準の editSeq は入力を始めた時点の値（パネルが持つ）。送る間に別の人が保存していれば競合になる
          onSave: async (variant, text, baseEditSeq) => {
            try { return await actions.saveMemo(variant, text, baseEditSeq); } catch (e) { throw e instanceof DesignConflictError ? new MemoConflictError(e.message) : e; }
          },
          loading: memoQ.loading,
          unavailable: !!memoQ.error || memoQ.denied,
        }}
        onOpenRequirements={() => navigate(routes.designRequirements)}
        onOpenSitemap={() => navigate(routes.sitemap)}
        frame={(p) => {
          const f = frames.frames[p.design];
          if (!f) return null;
          return (
            <DeviceFrameView
              variant={p.design} ctx={f.ctx} meta={f.meta} device={p.device} reducedMotion={reduced} screen={p.screen}
              thumbnail={p.thumbnail} viewportHeight={p.viewportHeight} label={p.label} bare={p.bare}
            />
          );
        }}
      />
      {/* ページごとの AI 3 案（U6。getStudioAiStatus が有効なときだけ出る。無効なら上のスタジオは今までどおり） */}
      <LiveStudioAiSection
        projectId={pid} role={account.role} archived={!!doc.archived} sitemapApproved={sitemapApproved}
        sitemapRevision={q.sitemap?.approvedRevision ?? null} sitemapAfter={sitemapAfter ?? null}
        reqRevision={doc.requirements.revision ?? null} answersSeq={q.requirements?.editSeq ?? null}
      />
      {confirmRequest && (
        <Dialog open onClose={() => !busy && setConfirmRequest(false)} maxWidth="xs" fullWidth aria-labelledby="design-request-title">
          <DialogContent sx={{ pt: 3 }}>
            <Typography id="design-request-title" variant="h3" sx={{ mb: 1 }}>{DESIGN_REQUEST_CONFIRM.title}</Typography>
            <Typography variant="body2" color="text.secondary">{DESIGN_REQUEST_CONFIRM.body}</Typography>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
            <Button variant="outlined" disabled={busy} onClick={() => setConfirmRequest(false)}>キャンセル</Button>
            <Button variant="contained" disabled={busy} onClick={() => { void submit(); }}>{busy ? '依頼しています…' : DESIGN_REQUEST_CONFIRM.go}</Button>
          </DialogActions>
        </Dialog>
      )}
      {confirmRegen && (
        <Dialog open onClose={() => !busy && setConfirmRegen(false)} maxWidth="xs" fullWidth aria-labelledby="design-regen-title">
          <DialogContent sx={{ pt: 3 }}>
            <Typography id="design-regen-title" variant="h3" sx={{ mb: 1 }}>AI で作り直しますか？</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{DESIGN_TEXT.regenerateConfirm}</Typography>
            <Typography variant="caption" sx={{ display: 'block' }}>{DESIGN_TEXT.aiExternal}</Typography>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
            <Button variant="outlined" disabled={busy} onClick={() => setConfirmRegen(false)}>キャンセル</Button>
            <Button variant="contained" color="error" disabled={busy} onClick={() => { void regenerate(); }}>{busy ? '送っています…' : '置き換えて作り直す'}</Button>
          </DialogActions>
        </Dialog>
      )}
      {note && t && (
        <Dialog open onClose={() => !busy && setNote(null)} maxWidth="xs" fullWidth aria-labelledby="design-note-title">
          <DialogContent sx={{ pt: 3 }}>
            <Typography id="design-note-title" variant="h3" sx={{ mb: 1 }}>{t.title}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t.body}</Typography>
            {isProxy && (
              <Box sx={{ mb: 2 }}>
                <Typography variant="body2" sx={{ fontWeight: 650 }} id="design-proxy-variant">お客様が選んだ案</Typography>
                <RadioGroup aria-labelledby="design-proxy-variant" value={proxyVariant ?? ''} onChange={(e) => setProxyVariant(e.target.value as DesignId)}>
                  {offered.map((id) => {
                    const v = frames.variants.find((x) => x.id === id);
                    return <FormControlLabel key={id} value={id} disabled={busy} control={<Radio size="small" />} label={v ? `${v.label}「${v.name}」` : id} />;
                  })}
                </RadioGroup>
              </Box>
            )}
            <TextField
              label={t.label} required fullWidth size="small" autoFocus value={noteText} disabled={busy}
              onChange={(e) => setNoteText(e.target.value)} error={!!noteText && !!parsed && 'error' in parsed}
              helperText={`${noteText && parsed && 'error' in parsed ? parsed.error : DESIGN_TEXT.noteVisible}（${proxyNoteLength(cleaned)}/${PROXY_NOTE_MAX}字）`}
            />
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
            <Button variant="outlined" disabled={busy} onClick={() => setNote(null)}>キャンセル</Button>
            <Button variant="contained" disabled={busy || !!noteError} onClick={() => { void submitNote(); }}>{busy ? '送っています…' : t.go}</Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
