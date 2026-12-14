import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, FormControlLabel, Radio, RadioGroup, TextField, Typography,
} from '@mui/material';
import { ArrowLeft, Palette, Wand2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import type { DesignId } from '@/types';
import { PageHeader } from '@/components/ui';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { BuildFlowNavView } from '@/components/layout/BuildFlowNavView';
import { useToast } from '@/hooks/useToast';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useRepositories } from '@/repositories';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { designReqDone } from '@/features/design/designReq';
import { DeviceFrameView } from '@/features/design/DeviceFrameView';
import { PageTabs } from '@/features/design/DesignControls';
import { aiManifestView } from '@/features/design/aiVersionRead';
import {
  designApprovedText, designLiveButtons, designProxyBlock, designProxyStale, designShowsVersion, designSitemapNote, designVersionFrames, DESIGN_TEXT,
  type DesignProxyTarget, type DesignViewerRole,
} from '@/features/design/liveDesignUi';
import { designAMissing } from '@/shared/ai/designRules';
import { designVersionSource } from '@/shared/ai/studioDesignVersion';
import { PROXY_NOTE_MAX, proxyNoteLength } from '../proxyApproval';
import { PastMemosView, StudioAiVersionView, StudioApprovalArea } from '@/features/studioAi/StudioApprovalArea';
import { pinAccessOf } from '@/features/studioAi/pins/pinGeometry';
import { pinRoleOf, previousUpToForVersion } from '@/features/studioAi/pins/pinDocs';
import { STUDIO_AI_VARIANT_NAME, STUDIO_APPROVAL_TEXT as AT, studioRequestBlocks, studioSubmitErrorText, studioVersionDiffers } from '@/features/studioAi/studioAiUi';
import { DesignConflictError, DESIGN_CONFLICT_TEXT, designMemoKey, designProxyNote, designReasonNote } from '../design';
import type { ProjectDoc } from '../model';
import { useLiveDesign, useLiveDesignActions, useLiveDesignMemo, useLiveProjects } from '../repositories';
import { fetchAiImageFor, useAiVersionManifest, useAiVersionPage, useAiVersionReader } from '../aiVersionApi';
import { useLoadedStudioImages } from '../studioAiApi';
import { useDesignPinsPort, usePinStats } from '../designPinsApi';
import { submitStudioDesign } from '../designStudioSubmitApi';
import { useLiveSession } from '../session';
import { LoadError } from './shared';
import { LiveStudioAiSection, type StudioAiApprovalCtx } from '../LiveStudioAiSection';
import { LiveRefineSection } from '../LiveRefineSection';

/**
 * live のデザインスタジオ（管理者 /ai-studio/design・担当の開発者 /dev/design。IMPL_PLAN_STUDIO_AI_ONLY U8）。
 * 旧スタジオ（テンプレートの 3 案比較・「AI で文言を作る」）は全案件で出さない。残すのは工程ナビ・ページごとの AI 3 案の区画・承認の区画（依頼・取り下げ・代理承認・下書きに戻す・版の履歴）・ピン（見る / 置く）・以前のメモ（読むだけ）。
 * 承認の区画は AI の状態取得が失敗・off でも出す（出さないのは生成ボタンだけ）。依頼中・承認済みは依頼した版の中身を読むだけで見せる（旧方式の版も読むだけ）。
 * 書き込みはすべて callable。取り下げ・やり直し・代理承認は理由必須でお客様にも見える。表示の出し分けだけで、権限の実体は firestore.rules と callable。HearingGate の内側に置く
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

const DESCRIPTION = {
  archived: 'アーカイブ中のプロジェクトのため、デザイン案は見るだけです。',
  requested: 'お客様へ依頼したデザイン案です。お客様の承認待ちの間は変更できません。直すときは依頼を取り下げてください。',
  approved: 'お客様が承認したデザイン案です。直すときは下書きに戻してください（お客様の承認が外れます）。',
  draft: 'ページごとに AI が作った 3 案をそろえて、お客様へ承認を依頼します。',
} as const;

function LiveDesignStudio({ doc }: { doc: ProjectDoc }) {
  const { account } = useLiveSession();
  const toast = useToast();
  const navigate = useNavigate();
  const routes = useProjectRoutes();
  const reduced = useReducedMotion();
  const pid = doc.id;
  const { approvals } = useRepositories();
  const q = useLiveDesign(pid);
  const history = approvals.useHistory(pid);
  const actions = useLiveDesignActions(pid);
  // メモは別の購読（読めなくてもデザインの表示は消さない）。担当の開発者・管理者は常に読める
  const memoQ = useLiveDesignMemo(pid, { key: designMemoKey(pid, null, false) });

  const role = account.role as DesignViewerRole;
  const summary = q.summary;
  const status = summary?.status ?? null;
  const reqApproved = doc.requirements.status === 'approved';
  const sitemapApproved = q.sitemap?.status === 'approved';
  const showsVersion = designShowsVersion(status);
  const designAnswers = q.requirements?.answers;
  const sitemapAfter = q.sitemapVersion?.after;

  // 依頼した版（AI 版か旧版か）。AI 版の目録は raw で読み、種類（source）を見て分ける。知らない種類は表示も承認もしない側へ倒す
  const rev = showsVersion && summary ? summary.revision : null;
  const man = useAiVersionManifest(pid, rev);
  const aiView = useMemo(() => aiManifestView(man.manifest), [man.manifest]);
  const source = man.manifest ? designVersionSource(man.manifest) : null;
  const reader = useAiVersionReader(pid, aiView ? rev : null);
  const [pageKey, setPageKey] = useState<string | null>(null);
  const curPage = aiView && pageKey && aiView.pages.some((p) => p.pageKey === pageKey) ? pageKey : aiView?.pages[0]?.pageKey ?? null;
  const pageRead = useAiVersionPage(reader, man.manifest, curPage);
  const legacyFrames = useMemo(() => (source === 'template' && q.version ? designVersionFrames(pid, q.version) : null), [source, q.version, pid]);
  const [legacyScreen, setLegacyScreen] = useState(0);
  // 版の画像（U7）と、ピンの port・未解決の件数（U10）。早期 return より前に置く（フックの順）
  const verHtmls = useMemo(() => (pageRead.loading || !pageRead.read ? [] : Object.values(pageRead.read.variants).map((v) => (v.ok ? v.html : null))), [pageRead]);
  const verImages = useLoadedStudioImages(verHtmls, reader && rev !== null ? fetchAiImageFor(pid, rev) : null, `${pid}:${rev}`);
  const pinPort = useDesignPinsPort(pid, account.uid, previousUpToForVersion(rev));
  const pinStats = usePinStats(pid, true);
  // 版の同一性（代理承認が送る目印）と、案の一覧
  const versionRef = aiView ? { revision: aiView.revision, contentHash: aiView.contentHash, offered: aiView.offered as DesignId[] }
    : legacyFrames && q.version ? { revision: q.version.revision, contentHash: q.version.contentHash, offered: q.version.offered } : null;
  const hasVersion = !!versionRef && !!summary && versionRef.revision === summary.revision && versionRef.contentHash === summary.contentHash;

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
      toast(e instanceof Error && e.message ? e.message : errText(e), 'error');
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
  const [ack, setAck] = useState(false);
  // 指摘の確認は、サーバーが「指摘のあるページがある」と返したときだけ求める（指摘が無ければ確認は要らない）
  const [needAck, setNeedAck] = useState(false);
  // 画面を離れて戻っても、依頼の確認の入力（指摘の確認）を引き継がない
  useEffect(() => { if (!confirmRequest) { setAck(false); setNeedAck(false); } }, [confirmRequest]);

  if (q.loading || history.loading) return <RouteLoader label="デザインスタジオ" />;
  if (q.error) return <LoadError what="デザインスタジオ" />;
  if (history.error) return <LoadError what="承認の記録" />;

  const missingA = showsVersion ? 0 : designAMissing(designAnswers).length;
  const buildStatus = (doc as { build?: { status?: unknown } | null }).build?.status;
  const b = designLiveButtons({
    role, affiliation: account.affiliation, archived: doc.archived, reqApproved, sitemapApproved, status, aiRunning: false, hasVersion, aiMode: 'off', missingA, hasAiCopy: false,
    buildStarted: buildStatus === 'requested' || buildStatus === 'approved',
  });
  const offered = versionRef?.offered ?? [];
  const variantLabel = (id: DesignId) => {
    const v = aiView?.variants[id] ?? q.version?.variants[id]?.meta;
    return v ? `${STUDIO_AI_VARIANT_NAME[id]}「${v.name}」` : STUDIO_AI_VARIANT_NAME[id];
  };
  const pageLabelOf = (key: string) => sitemapAfter?.nodes.find((n) => n.id === key)?.data.label as string | undefined ?? key;

  const openNote = (kind: NoteKind) => {
    setNoteText('');
    setProxyVariant(null);
    const v = versionRef;
    setNoteTarget(kind === 'proxy'
      ? (v ? { revision: v.revision, contentHash: v.contentHash } : null)
      : (summary ? { revision: summary.revision, contentHash: summary.contentHash ?? '' } : null));
    setNote(kind);
  };

  /* ---------- 承認の区画（AI の区画の下。AI が使えなくても出る） ---------- */
  const sitemapNote = designSitemapNote(summary, q.sitemap);
  const approvedText = designApprovedText(summary, history.data, proxyVariantName(summary?.selected, variantLabel));
  const versionNode = ((): ReactNode => {
    if (!showsVersion) return undefined;
    if (man.loading || (source === 'template' && q.loading)) return <Typography variant="body2" role="status">{AT.versionLoading}</Typography>;
    if (man.error) return <Alert severity="error">{AT.versionFailed}</Alert>;
    if (aiView && curPage) {
      const pinRole = pinRoleOf(account);
      const verStatus = status === 'approved' ? 'approved' as const : status === 'requested' ? 'requested' as const : 'other' as const;
      return (
        <StudioAiVersionView
          view={aiView} pageKey={curPage} onPage={setPageKey} read={pageRead} images={verImages.loaded}
          pins={{
            port: pinPort, projectId: pid, showPrevious: true,
            access: pinAccessOf({ role: pinRole, mode: 'on', ctx: `r${aiView.revision}`, archived: !!doc.archived, version: { customerVisible: aiView.customerVisible, status: verStatus, current: summary?.revision === aiView.revision } }),
            unresolved: pinStats.error || pinStats.loading ? null : pinStats.stats.byPage[curPage]?.open ?? 0,
          }}
        />
      );
    }
    if (legacyFrames && versionRef) {
      const screen = Math.min(legacyScreen, legacyFrames.ctx.pages.length);
      return (
        <Box data-testid="studio-legacy-version">
          <Typography variant="body2" sx={{ fontWeight: 700 }}>{AT.legacyTitle(versionRef.revision)}</Typography>
          <Typography variant="caption" sx={{ display: 'block', mb: 1 }}>{AT.legacyNote}</Typography>
          <PageTabs ctx={legacyFrames.ctx} value={screen} onChange={setLegacyScreen} />
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: `repeat(${legacyFrames.variants.length}, minmax(0, 1fr))` }, gap: 1.5, mt: 1.5 }}>
            {legacyFrames.variants.map((v) => {
              const f = legacyFrames.frames[v.id];
              return f ? (
                <Box key={v.id}>
                  <Typography variant="body2" sx={{ fontWeight: 650 }}>{v.label}「{v.name}」</Typography>
                  <DeviceFrameView variant={v.id} ctx={f.ctx} meta={f.meta} device="pc" reducedMotion={reduced} screen={screen} thumbnail viewportHeight={720} />
                </Box>
              ) : null;
            })}
          </Box>
        </Box>
      );
    }
    return <Alert severity="warning" data-testid="studio-version-unknown">{AT.unknown}</Alert>;
  })();

  const submit = async (workHash: string | null | undefined) => {
    if (!workHash) return;
    const ok = await run(
      () => submitStudioDesign({ projectId: pid, expectRevision: summary?.revision ?? 0, baseAnswersSeq: q.requirements?.editSeq ?? 0, expectWorkHash: workHash, ackCheckNotes: needAck && ack })
        .catch((e: unknown) => {
          const d = (e as { details?: { reason?: unknown } })?.details;
          if (d && d.reason === 'checks-unacknowledged') setNeedAck(true);
          throw new Error(studioSubmitErrorText(e, pageLabelOf)); }),
      AT.done,
    );
    if (ok) setConfirmRequest(false);
  };

  const renderApproval = (ctx: StudioAiApprovalCtx): ReactNode => {
    const blocks = studioRequestBlocks({
      role, affiliation: account.affiliation, archived: !!doc.archived, reqApproved, sitemapApproved, missingA,
      aiEnabled: ctx.aiEnabled, aiLoading: ctx.aiLoading, pageBlocks: ctx.pageBlocks,
    });
    const canSubmit = blocks.length === 0 && !!ctx.workHash;
    return (
      <>
        <StudioApprovalArea
          status={status}
          unresolvedPins={pinStats.error || pinStats.loading ? null : pinStats.stats.total.open}
          approvedText={approvedText}
          sitemapNote={sitemapNote}
          version={versionNode}
          after={status === 'approved' && aiView ? <LiveRefineSection pid={pid} role={account.role} affiliation={account.affiliation} approved summary={summary} buildStatus={buildStatus} pageLabelOf={pageLabelOf} /> : undefined}
          differs={!!aiView && studioVersionDiffers(aiView.workHash, ctx.workHash)}
          request={{ show: b.request, blocks: canSubmit ? [] : blocks.length > 0 ? blocks : ['3 案がそろっていないページがあります'], busy, onClick: () => setConfirmRequest(true) }}
          actions={{
            withdraw: b.withdraw ? () => openNote('withdraw') : null,
            proxy: b.proxy ? () => openNote('proxy') : null,
            reopen: b.reopen ? () => openNote('reopen') : null,
            busy,
          }}
        />
        {confirmRequest && (
          <Dialog open onClose={() => !busy && setConfirmRequest(false)} maxWidth="xs" fullWidth aria-labelledby="design-request-title">
            <DialogContent sx={{ pt: 3 }}>
              <Typography id="design-request-title" variant="h3" sx={{ mb: 1 }}>{AT.confirmTitle}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{AT.confirmBody}</Typography>
              {needAck && <FormControlLabel control={<Checkbox checked={ack} disabled={busy} onChange={(e) => setAck(e.target.checked)} />} label={AT.ackLabel} />}
            </DialogContent>
            <DialogActions sx={{ px: 3, pb: 3, gap: 1 }}>
              <Button variant="outlined" disabled={busy} onClick={() => setConfirmRequest(false)}>キャンセル</Button>
              <Button variant="contained" disabled={busy || (needAck && !ack) || !canSubmit} onClick={() => { void submit(ctx.workHash); }}>{busy ? '依頼しています…' : AT.confirmGo}</Button>
            </DialogActions>
          </Dialog>
        )}
      </>
    );
  };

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
      if (designProxyStale(target, versionRef)) {
        setNote(null);
        toast(DESIGN_CONFLICT_TEXT.approve, 'error');
        return;
      }
      ok = await run(closeOnConflict(() => actions.proxyApprove({ revision: target.revision, contentHash: target.contentHash, variant: proxyVariant }, cleaned)), 'デザインを代理で承認しました');
    }
    if (ok) setNote(null);
  };
  const t = note ? NOTE_TEXT[note] : null;
  const description = doc.archived ? DESCRIPTION.archived : status === 'requested' ? DESCRIPTION.requested : status === 'approved' ? DESCRIPTION.approved : DESCRIPTION.draft;

  return (
    <>
      <Box>
        {/* 開発者画面の /dev/design は戻る導線を出さない（demo と同じ） */}
        {!routes.dev && (
          <Box>
            <Button component={RouterLink} to={routes.detail(pid)} size="small" startIcon={<ArrowLeft size={16} />} sx={{ mb: 2, ml: -1 }}>プロジェクト詳細</Button>
          </Box>
        )}
        <BuildFlowNavView done={{ sitemap: sitemapApproved, designRequirements: designReqDone({ designStatus: status, answers: designAnswers, loaded: true }), design: status === 'approved' }} />
        <PageHeader
          eyebrow="④ 制作"
          icon={<Wand2 size={14} />}
          title="ページごとに、3つのデザイン案をお客様へ"
          description={description}
          actions={sitemapApproved || showsVersion ? (
            <Button variant="outlined" size="small" startIcon={<Palette size={15} />} onClick={() => navigate(routes.designRequirements)}>デザイン要件定義</Button>
          ) : undefined}
        />
        {!sitemapApproved && !showsVersion && (
          <Alert severity="info" sx={{ mb: 2 }}>サイトマップのお客様承認の後に作れます。
            <Button size="small" onClick={() => navigate(routes.sitemap)}>サイトマップを開く</Button>
          </Alert>
        )}
        {/* ページごとの AI 3 案（getStudioAiStatus が有効なときだけ区画が出る）と、その下の承認の区画（いつも出る） */}
        <LiveStudioAiSection
          projectId={pid} role={account.role} archived={!!doc.archived} sitemapApproved={sitemapApproved}
          sitemapRevision={q.sitemap?.approvedRevision ?? null} sitemapAfter={sitemapAfter ?? null}
          reqRevision={doc.requirements.revision ?? null} answersSeq={q.requirements?.editSeq ?? null}
          pinsRev={summary && summary.revision >= 1 ? summary.revision : null}
          renderApproval={renderApproval}
        />
        <PastMemosView notes={memoQ.memo.notes} loading={memoQ.loading} unavailable={!!memoQ.error || memoQ.denied} />
      </Box>
      {note && t && (
        <Dialog open onClose={() => !busy && setNote(null)} maxWidth="xs" fullWidth aria-labelledby="design-note-title">
          <DialogContent sx={{ pt: 3 }}>
            <Typography id="design-note-title" variant="h3" sx={{ mb: 1 }}>{t.title}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t.body}</Typography>
            {isProxy && (
              <Box sx={{ mb: 2 }}>
                <Typography variant="body2" sx={{ fontWeight: 650 }} id="design-proxy-variant">お客様が選んだ案</Typography>
                <RadioGroup aria-labelledby="design-proxy-variant" value={proxyVariant ?? ''} onChange={(e) => setProxyVariant(e.target.value as DesignId)}>
                  {offered.map((id) => <FormControlLabel key={id} value={id} disabled={busy} control={<Radio size="small" />} label={variantLabel(id)} />)}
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

/** 代理承認の「案: ○○」の名前（案が版に無ければ出さない） */
function proxyVariantName(id: DesignId | undefined, labelOf: (id: DesignId) => string): string | undefined {
  return id ? labelOf(id) : undefined;
}
