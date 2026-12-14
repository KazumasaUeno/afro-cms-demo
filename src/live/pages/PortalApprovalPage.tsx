import { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Button, Typography } from '@mui/material';
import { BadgeCheck, CheckCircle2 } from 'lucide-react';
import { Link as RouterLink, useHref, useLocation } from 'react-router-dom';
import { PageHeader, Surface } from '@/components/ui';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { useCurrentRequirements } from '@/repositories';
import { useToast } from '@/hooks/useToast';
import { blankWork } from '@/store/projectWork';
import { ProposalView } from '@/features/requirements/ProposalView';
import { ReqDocHearingAnchor, ReqDocShell } from '@/features/requirements/ReqDocShell';
import { HearingAnswersSection, NonFunctionalSection, ReqDocTabs, ScheduleSection, type ReqDocSectionId } from '@/features/requirements/RequirementsDocSections';
import { ApprovalHistory } from '@/features/projects/ApprovalHistory';
import { approvalSteps } from '@/features/portal/portalSteps';
import { CONFIRM, ConfirmDialog, DesignApprovalSection, ScheduleDateCards, SitemapApprovalSection, StepCard } from '@/features/portal/PortalApprovalParts';
import { DeviceFrameView } from '@/features/design/DeviceFrameView';
import { aiManifestView } from '@/features/design/aiVersionRead';
import { PortalAiDesignSection, PORTAL_AI_TEXT } from '@/features/portal/PortalAiDesignSection';
import { designVersionSource } from '@/shared/ai/studioDesignVersion';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { tokens } from '@/theme/tokens';
import type { DesignId, RequirementSession } from '@/types';
import type { DesignContext } from '@/shared/ai/designRules';
import { clientScheduleView, type ScheduleCurrent } from '../schedule';
import { clientApprovalShown, clientScheduleState, isPermissionDenied } from '../portalSchedule';
import { toProject, type ProjectDoc } from '../model';
import { useLiveDesign, useLiveDesignActions, useLiveDesignMemo, useLiveProjects, useLiveSchedule, useLiveScheduleActions, useLiveSitemap, useLiveSitemapActions } from '../repositories';
import { clientDesignView, designMemoKey, designOldVersionDenied, designVersionDeniedView, designVersionToRead, refineVersionToRead, DesignConflictError, liveDesignProjectState, type DesignShown } from '../design';
import { fetchAiImageFor, useAiVariantAllPages, useAiVersionManifest, useAiVersionPage, useAiVersionReader } from '../aiVersionApi';
import { useLoadedStudioImages } from '../studioAiApi';
import { useDesignPinsPort } from '../designPinsApi';
import { refineCallFailure } from '../designRefineRead';
import { transitionDesignRefine } from '../designRefineApi';
import { versionPinStatus } from '@/shared/ai/studioRefine';
import { useLiveSession } from '../session';
import { pinAccessOf } from '@/features/studioAi/pins/pinGeometry';
import { aiDesignShown, clientAiDesignView, clientRefineDesignView, refineApproveCheck, refineApproveShown, refineChangedPages, REFINE_PORTAL_TEXT, clientDesignSelected, clientDesignShown, clientDesignStep, clientDesignVariants, designApproveCheck, designGateSitemap, designVersionText } from '../portalDesign';
import { clientSitemapView, type SitemapShown } from '../sitemap';
import { clientSitemapShown, clientSitemapState, clientSitemapStep, LIVE_SITEMAP_CONFIRM_BODY, sitemapApproveBlock, sitemapGateSchedule } from '../portalSitemap';
import { liveProjectView } from '../projectView';
import { LATER_STEP_ENTRIES } from '../laterSteps';
import { EmptyState, LoadError } from './shared';

/**
 * お客様ポータルの確認・承認（live）。担当の 1 案件（accounts.projectId）だけ。
 * 準備中（draft）は内容を見せない。承認待ち・承認済みは保存された要件定義書（承認の対象と同じ写し）を見せる。
 * 要件定義書は開発者の画面と同じ 4 つのタブ（demo の RequirementsDocPage と同じ部品）。「つくり方」は開発者の手順なので出さない（REQDOC_U4_UI.md §3.4）。
 * スケジュールの承認は要件定義書の章（タブの「スケジュール」）とは別の区画（C-05。demo の確認・承認の「2. スケジュール」と同じ部品）。
 * サイトマップの承認はその下（LIVE_SITEMAP_IMPL_PLAN U4。demo の「3. サイトマップ」と同じ部品 SitemapApprovalSection）。
 * トップデザインの承認はその下（LIVE_DESIGN_IMPL_PLAN U4。demo の「4. トップデザイン」と同じ部品 DesignApprovalSection）。承認の履歴はその下
 */
export default function PortalApprovalPage() {
  const { data: list, loading: pLoading, error: pError } = useLiveProjects();
  const { data: req, loading, error } = useCurrentRequirements();
  const project = list[0];
  const [section, setSection] = useState<ReqDocSectionId>('proposal');

  if (pLoading || loading) return <RouteLoader label="確認・承認" />;
  if (pError || error) return <LoadError what="要件定義書" />;
  if (!project) return <EmptyState title="ご確認いただく内容はまだありません" body="アフロの担当者からご連絡します。" />;

  return (
    <Box>
      <PageHeader
        eyebrow="お客様ポータル"
        icon={<BadgeCheck size={14} />}
        title="確認・承認"
        description={`${project.siteName}（${project.clientName}）の要件定義書です。`}
      />
      {req.status === 'draft' ? (
        <EmptyState title="要件定義書を準備しています" body="アフロの担当者がヒアリングの内容をまとめています。準備ができたらここで確認・承認していただけます。" />
      ) : (
        <Box sx={{ display: 'grid', gap: 2.5 }}>
          <Box>
            <ReqDocTabs value={section} onChange={setSection} />
            <ReqDocShell projectId={req.projectId} section={section} onSection={setSection}>
              {section === 'proposal' && <ProposalView variant="client" />}
              {section === 'answers' && <ReqDocHearingAnchor><HearingAnswersSection req={req} /></ReqDocHearingAnchor>}
              {section === 'schedule' && <ScheduleSection />}
              {section === 'nonfunctional' && <NonFunctionalSection />}
            </ReqDocShell>
          </Box>
          <ScheduleApproval doc={project} req={req} />
          <SitemapApproval doc={project} req={req} />
          <DesignApproval doc={project} req={req} />
          <LaterStepEntries />
          <ApprovalHistory projectId={project.id} siteName={project.siteName} />
        </Box>
      )}
    </Box>
  );
}

/**
 * スケジュールの承認の区画（LIVE_SCHEDULE_PLAN U4・C-05・L-18）。段階は demo と同じ approvalSteps の schedule（未作成・再計画中は準備中／依頼中は承認待ち／承認済み）。
 * 承認は「承認する」を押した時点に表示していた版（revision・editSeq・写し）で送る。確認の間に WBS が変わっていれば送らず「内容が変わりました」
 */
function ScheduleApproval({ doc, req }: { doc: ProjectDoc; req: RequirementSession }) {
  const pid = doc.id;
  const toast = useToast();
  const { hash } = useLocation();
  const sch = useLiveSchedule(pid);
  const actions = useLiveScheduleActions(pid);
  const denied = isPermissionDenied(sch.error);
  const cv = useMemo(
    () => (denied ? { kind: 'none' as const } : clientScheduleView(sch.summary, sch.current, sch.approvedCopy)),
    [denied, sch.summary, sch.current, sch.approvedCopy],
  );
  const project = useMemo(() => toProject(doc), [doc]);
  const st = useMemo(() => clientScheduleState(cv, sch.summary), [cv, sch.summary]);
  const view = useMemo(() => liveProjectView(project, req, [], blankWork(pid), st), [project, req, pid, st]);
  const [shown, setShown] = useState<ScheduleCurrent | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // /portal/approvals#schedule（スケジュールの画面の「スケジュールを承認する」）で区画へ移る（demo の PortalApprovalsPage と同じ）
  const ready = !sch.loading;
  useEffect(() => {
    if (hash !== '#schedule' || !ready) return undefined;
    const t = window.setTimeout(() => document.getElementById('schedule')?.scrollIntoView({ block: 'start' }), 60);
    return () => window.clearTimeout(t);
  }, [hash, ready]);

  if (sch.loading) return null;
  if (sch.error && !denied) return <LoadError what="スケジュール" />;

  const step = approvalSteps(view).find((s) => s.key === 'schedule');
  if (!step) return null;
  const canApprove = !doc.archived && !!clientApprovalShown(sch.summary, sch.current);
  const approve = async () => {
    if (!shown || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await actions.approve(shown);
      toast(CONFIRM.schedule.done);
      setShown(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : '承認できませんでした。接続を確かめてください', 'error');
      setShown(null);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const dates = view.schedule;

  return (
    <>
      <StepCard
        step={step}
        approvedLabel={sch.summary?.approvedVia === 'proxy' ? '代理で承認済み' : '承認済み'}
        action={(
          <Button
            variant="contained" startIcon={<CheckCircle2 size={16} />} disabled={!canApprove || busy}
            onClick={() => setShown(clientApprovalShown(sch.summary, sch.current))}
            sx={{ flexShrink: 0, alignSelf: { xs: 'stretch', sm: 'auto' } }}
          >
            承認する
          </Button>
        )}
      >
        {dates && <ScheduleDateCards schedule={dates} />}
      </StepCard>
      <ConfirmDialog
        open={!!shown && !busy}
        title={CONFIRM.schedule.title}
        body={CONFIRM.schedule.body}
        onClose={() => setShown(null)}
        onConfirm={() => { void approve(); }}
      />
    </>
  );
}

/**
 * サイトマップの承認の区画（LIVE_SITEMAP_IMPL_PLAN U4・P-3・AC-09）。お客様が読むのは版文書だけ（useLiveSitemap の version。internal・aiDrafts を購読しない）。
 * 段階は demo と同じ approvalSteps の sitemap（未作成・下書きは準備中／依頼中は承認待ち／承認済み（代理の表記）／調整中は前回承認の版）。
 * 承認は「承認する」を押した時点に表示していた版（revision・contentHash）で送る。確認の間に版が変わっていれば送らず「内容が変わりました」
 */
function SitemapApproval({ doc, req }: { doc: ProjectDoc; req: RequirementSession }) {
  const pid = doc.id;
  const toast = useToast();
  const { hash } = useLocation();
  const sm = useLiveSitemap(pid);
  const actions = useLiveSitemapActions(pid);
  const denied = isPermissionDenied(sm.error);
  const cv = useMemo(() => (denied ? { kind: 'none' as const } : clientSitemapView(sm.summary, sm.version)), [denied, sm.summary, sm.version]);
  const project = useMemo(() => toProject(doc), [doc]);
  const view = useMemo(
    () => liveProjectView(project, req, [], blankWork(pid), sitemapGateSchedule(doc.schedule), clientSitemapState(cv, sm.summary)),
    [project, req, pid, doc.schedule, cv, sm.summary],
  );
  const [shown, setShown] = useState<SitemapShown | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // /portal/approvals#sitemap（ホーム・相談の案内）で区画へ移る（demo の PortalApprovalsPage と同じ）
  const ready = !sm.loading;
  useEffect(() => {
    if (hash !== '#sitemap' || !ready) return undefined;
    const t = window.setTimeout(() => document.getElementById('sitemap')?.scrollIntoView({ block: 'start' }), 60);
    return () => window.clearTimeout(t);
  }, [hash, ready]);

  if (sm.loading) return null;
  if (sm.error && !denied) return <LoadError what="サイトマップ" />;

  const base = approvalSteps(view, { designAvailable: true }).find((s) => s.key === 'sitemap');
  if (!base) return null;
  const { step, keepWhenLocked, approvedLabel } = clientSitemapStep(base, cv);
  const canApprove = !!clientSitemapShown(cv, !!doc.archived);
  const approve = async () => {
    if (!shown || busyRef.current) return;
    // 確認の間に版が変わった（取り下げ・依頼し直し）なら送らない（AC-09）
    const block = sitemapApproveBlock(shown, sm.summary);
    if (block) {
      toast(block, 'error');
      setShown(null);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      await actions.approve(shown);
      toast(CONFIRM.sitemap.done);
      setShown(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : '承認できませんでした。接続を確かめてください', 'error');
      setShown(null);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <SitemapApprovalSection
        step={step}
        sitemap={view.sitemap}
        approvedLabel={approvedLabel}
        {...(keepWhenLocked ? { keepWhenLocked } : {})}
        action={(
          <Button
            variant="contained" startIcon={<CheckCircle2 size={16} />} disabled={!canApprove || busy}
            onClick={() => setShown(clientSitemapShown(cv, !!doc.archived))}
            sx={{ flexShrink: 0, alignSelf: { xs: 'stretch', sm: 'auto' } }}
          >
            承認する
          </Button>
        )}
      />
      <ConfirmDialog
        open={!!shown && !busy}
        title={CONFIRM.sitemap.title}
        body={LIVE_SITEMAP_CONFIRM_BODY}
        onClose={() => setShown(null)}
        onConfirm={() => { void approve(); }}
      />
    </>
  );
}

function LaterStepEntries() {
  return (
    <Surface>
      <Typography variant="h4" component="h2" sx={{ mb: 0.5 }}>制作の完了・品質チェック・公開</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>アフロから依頼が届いたら、それぞれの画面で確認・承認をお願いします。</Typography>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1 }}>
        {LATER_STEP_ENTRIES.map((e) => (
          <Box component="li" key={e.to} sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, alignItems: { sm: 'center' }, gap: 1, justifyContent: 'space-between' }}>
            <Box>
              <Typography variant="subtitle2" component="div">{e.title}</Typography>
              <Typography variant="caption" color="text.secondary">{e.body}</Typography>
            </Box>
            <Button component={RouterLink} to={e.to} variant="outlined" sx={{ flexShrink: 0, alignSelf: { xs: 'stretch', sm: 'auto' }, minHeight: 44 }}>開く</Button>
          </Box>
        ))}
      </Box>
    </Surface>
  );
}

/** 版が無い（準備中）ときのページタブの中身（StepCard が locked で中身を隠すので描かれない） */
const EMPTY_DESIGN_CTX: DesignContext = {
  projectId: '', siteName: '', logo: '', domain: '', nav: [], ctaLabel: '', ctaShort: '', eyebrow: '', headline: [], sub: '',
  display: ['', '', ''], strip: '', highlights: [], listTitle: '', items: [], coffee: false, footer: '', pages: [],
};

/**
 * トップデザインの承認の区画（LIVE_DESIGN_IMPL_PLAN U4・P-3・AC-09・AC-10）。お客様が読むのは版文書だけ（useLiveDesign の version。
 * requirements・internal・aiDrafts を購読しない＝DS-1）。段階は demo と同じ approvalSteps の design（サイトマップ承認後・依頼中は承認待ち／
 * 承認済み（代理の表記）／調整中は前回承認の版）。案は版の 3 案から 1 つ選ぶ（選ばないと承認できない＝AC-10）。
 * 承認は「承認する」を押した時点の版（revision・contentHash）と選んだ案で送る。確認の間に版が変わった・サイトマップが再計画になったら送らず、区画に理由を出す（AC-09・AC-15）
 */
function DesignApproval({ doc, req }: { doc: ProjectDoc; req: RequirementSession }) {
  const pid = doc.id;
  const toast = useToast();
  const { hash } = useLocation();
  const dz = useLiveDesign(pid);
  const actions = useLiveDesignActions(pid);
  // メモは別の購読。依頼中・承認済みの間だけ張り（状態・版が変わると張り直す）、読めなくても（permission-denied）メモなしとして扱う（デザインの表示は消さない）
  const memoQ = useLiveDesignMemo(pid, { key: designMemoKey(pid, dz.summary, true) });
  const reducedMotion = useReducedMotion();
  const previewBase = useHref('/design-preview');
  const denied = isPermissionDenied(dz.error);
  // 版の種類（旧版＝template・AI 版＝studio-ai・それ以外＝unknown）。AI 版の目録は raw で読み、種類で分ける。知らない種類は表示も承認もしない
  // 再承認（デザインの変更の確認。U11）: 承認済みで再承認が依頼中のときだけ、その版（r{refine.revision}）を読む。前の承認版は見せない（D-4）
  const refRev = denied ? null : refineVersionToRead(dz.summary);
  const rev = refRev ?? designVersionToRead(dz.summary);
  // dz.versionDenied は「今の承認版（designVersionToRead）」の読み取り結果。再承認の版（refRev）を読むときは別の版なので、その結果は使わない（B。再承認の版の可否は man.error で判定する）
  const oldDenied = designOldVersionDenied(refRev, dz.versionDenied);
  const man = useAiVersionManifest(pid, denied || oldDenied ? null : rev);
  const source = man.manifest ? designVersionSource(man.manifest) : null;
  const aiView = useMemo(() => aiManifestView(man.manifest), [man.manifest]);
  const unsupported = !!man.manifest && source !== 'template' && !aiView;
  const aiCv = useMemo(() => (refRev !== null ? clientRefineDesignView(dz.summary, aiView) : clientAiDesignView(denied ? null : dz.summary, aiView)), [denied, refRev, dz.summary, aiView]);
  const cv = useMemo(() => (denied || refRev !== null || source === 'studio-ai' || unsupported ? { kind: 'none' as const } : clientDesignView(dz.summary, dz.version)), [denied, refRev, source, unsupported, dz.summary, dz.version]);
  // U-R0: Rules が社内確認用の版の目録を拒否した（版・目録の permission-denied）も同じ「社内で確認中」。エラー表示・承認ボタン・HTML の reader・トーストは出さない
  const versionDenied = oldDenied || designVersionDeniedView('client', dz.summary?.status, man.error);
  const internalOnly = versionDenied || (!!aiView && !aiView.customerVisible); // SO-INT: 社内確認用の版（お客様には見せない）
  const reader = useAiVersionReader(pid, aiView && !internalOnly ? rev : null);
  const [aiPage, setAiPage] = useState<string | null>(null);
  const [aiDevice, setAiDevice] = useState<'phone' | 'pc'>('phone');
  const [aiPicked, setAiPicked] = useState<{ revision: number; id: DesignId } | null>(null);
  const curPage = aiView && aiPage && aiView.pages.some((p) => p.pageKey === aiPage) ? aiPage : aiView?.pages[0]?.pageKey ?? null;
  const aiRead = useAiVersionPage(reader, man.manifest, curPage);
  const refineMode = refRev !== null && aiCv.kind === 'shown';
  const aiSelected = refineMode ? (aiCv.kind === 'shown' ? aiCv.selected ?? null : null) : clientDesignSelected(aiCv, aiPicked);
  // 版の画像（U7）: 今のページの 3 案が参照する sha を aiImg から読み、画面で sha 等を再検査して差し込む。お客様は目録の imgHashes に載った分だけ読める（Rules）
  const aiHtmls = useMemo(() => (aiRead.loading || !aiRead.read ? [] : Object.values(aiRead.read.variants).map((v) => (v.ok ? v.html : null))), [aiRead]);
  const aiImages = useLoadedStudioImages(aiHtmls, reader && rev !== null ? fetchAiImageFor(pid, rev) : null, `${pid}:${rev}`);
  // ピン（U10）: お客様の版が customerVisible（依頼の時点で on だった版）で、依頼中・承認済みの間だけ入口を出す。置けるのは依頼中の今の版だけ（判定の正はサーバー）
  const { uid } = useLiveSession();
  const pinPort = useDesignPinsPort(pid, uid, null);
  const aiAll = useAiVariantAllPages(reader, man.manifest, useMemo(() => aiView?.pages.map((p) => p.pageKey) ?? [], [aiView]), aiCv.kind === 'shown' && aiCv.status === 'requested' ? aiSelected : null);
  const project = useMemo(() => toProject(doc), [doc]);
  const work = useMemo(() => blankWork(pid), [pid]);
  const shownSummary = cv.kind === 'shown' || aiCv.kind === 'shown' ? dz.summary : null;
  const view = useMemo(
    () => liveProjectView(project, req, [], work, sitemapGateSchedule(doc.schedule), designGateSitemap(doc.sitemap), liveDesignProjectState(shownSummary, work.design)),
    [project, req, work, doc.schedule, doc.sitemap, shownSummary],
  );
  const [picked, setPicked] = useState<{ revision: number; id: DesignId } | null>(null);
  const [screenNo, setScreen] = useState(0);
  const [shown, setShown] = useState<DesignShown | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // /portal/approvals#design（ホーム・相談の案内）で区画へ移る（demo の PortalApprovalsPage と同じ）
  const ready = !dz.loading && !man.loading;
  useEffect(() => {
    if (hash !== '#design' || !ready) return undefined;
    const t = window.setTimeout(() => document.getElementById('design')?.scrollIntoView({ block: 'start' }), 60);
    return () => window.clearTimeout(t);
  }, [hash, ready]);

  if (dz.loading || man.loading) return null;
  if ((dz.error && !denied) || (man.error && !isPermissionDenied(man.error))) return <LoadError what="トップデザイン" />;

  const base0 = approvalSteps(view).find((s) => s.key === 'design');
  if (!base0) return null;
  // 再承認は承認待ちの段として見せる（承認済みの印・前の承認日を出さない）
  const base = refineMode
    ? (() => { const { approvedAt: _a, ...rest } = base0; void _a; return { ...rest, title: REFINE_PORTAL_TEXT.title, ask: REFINE_PORTAL_TEXT.ask, status: 'waiting' as const, ...(dz.summary?.refine?.status === 'requested' && typeof dz.summary.refine.requestedAt === 'string' ? { requestedAt: dz.summary.refine.requestedAt } : {}) }; })()
    : base0;
  // 知らない種類の版（source が template でも studio-ai でもない・形が違う）は、表示も承認もしない
  // 再承認の版が要約と食い違う・案が 1 つでない・読めない目録のときも、表示も承認もしない
  if (unsupported || (refRev !== null && !internalOnly && !refineMode)) {
    return (
      <StepCard step={base} keepWhenLocked>
        <Typography variant="body2" role="status" data-testid="design-unsupported">{PORTAL_AI_TEXT.unsupported}</Typography>
      </StepCard>
    );
  }
  // SO-INT: 社内確認用の AI 版（customerVisible が true でない）は中身も承認ボタンも出さない（サーバーも承認を拒否する）
  if (internalOnly) {
    return (
      <StepCard step={base} keepWhenLocked>
        <Typography variant="body2" role="status" data-testid="design-internal-review">{PORTAL_AI_TEXT.internalReview}</Typography>
      </StepCard>
    );
  }
  const isAi = aiCv.kind === 'shown';
  const { step, keepWhenLocked, approvedLabel } = clientDesignStep(base, isAi ? aiCv : cv);
  const variants = cv.kind === 'shown' ? clientDesignVariants(cv.version, pid) : [];
  const pagesCtx = variants[0]?.ctx ?? EMPTY_DESIGN_CTX;
  const selected = isAi ? aiSelected : clientDesignSelected(cv, picked);
  const screen = Math.min(screenNo, pagesCtx.pages.length);
  // 押す前に分かる止まる理由（依頼中にサイトマップが再計画になった＝AC-15 など）。案の選択とは別に見る
  const reqView = isAi ? aiCv : cv;
  const blocked = reqView.kind === 'shown' && reqView.status === 'requested'
    ? refineMode ? refineApproveCheck({ revision: reqView.version.revision, contentHash: reqView.version.contentHash, variant: reqView.version.offered[0] }, dz.summary) : designApproveCheck({ revision: reqView.version.revision, contentHash: reqView.version.contentHash, variant: reqView.version.offered[0] }, dz.summary, reqView.version, dz.sitemap)
    : null;
  // AI 版は、選んだ案の全ページを読めて sha 一致・検査通過のときだけ承認できる（SO-D2）
  const allReadState = aiAll.state === 'ok' ? 'ok' : aiAll.state === 'failed' ? 'failed' : 'loading';
  const pickedShown = refineMode
    ? refineApproveShown(aiCv, !!doc.archived, allReadState)
    : isAi
    ? aiDesignShown(aiCv, selected, !!doc.archived, aiAll.state === 'ok' ? 'ok' : aiAll.state === 'failed' ? 'failed' : 'loading')
    : clientDesignShown(cv, selected, !!doc.archived);
  const canApprove = !blocked && !!pickedShown;
  const approve = async () => {
    if (!shown || busyRef.current) return;
    // 確認の間に版が変わった（取り下げ・依頼し直し）・サイトマップの再計画なら送らない（AC-09・AC-15）
    const block = refineMode ? refineApproveCheck(shown, dz.summary) : designApproveCheck(shown, dz.summary, isAi ? aiView : dz.version, dz.sitemap);
    if (block) {
      setProblem(block);
      toast(block, 'error');
      setShown(null);
      setPicked(null);
      setAiPicked(null);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      if (refineMode) await transitionDesignRefine(pid, 'approve', shown, null);
      else await actions.approve(shown);
      toast(refineMode ? REFINE_PORTAL_TEXT.done : CONFIRM.design.done);
      setProblem(null);
      setShown(null);
    } catch (e) {
      if (refineMode) {
        const f = refineCallFailure(e);
        const msg = f.conflict || f.reason === 'state-moved' || f.reason === 'state' ? REFINE_PORTAL_TEXT.conflict : f.reason === 'permission-denied' ? '権限がありません（担当が変わった・アーカイブされた可能性があります）' : '承認できませんでした。接続を確かめて、もう一度お試しください';
        if (msg === REFINE_PORTAL_TEXT.conflict) setProblem(msg);
        toast(msg, 'error');
        setShown(null);
        return;
      }
      const msg = e instanceof Error ? e.message : '承認できませんでした。接続を確かめてください';
      if (e instanceof DesignConflictError) {
        setProblem(msg);
        setPicked(null);
        setAiPicked(null);
      }
      toast(msg, 'error');
      setShown(null);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const full = variants.find((v) => v.id === selected) ?? variants[0];
  const versionText = refineMode ? null : designVersionText(reqView);
  const alertText = problem ?? blocked;
  const notice = versionText || alertText ? (
    <Box sx={{ mb: 2, display: 'grid', gap: 0.75 }}>
      {versionText && <Typography variant="caption" data-testid="design-version" sx={{ display: 'block', color: tokens.color.muted }}>{versionText}</Typography>}
      {alertText && (
        <Typography variant="caption" role="alert" data-testid="design-problem" sx={{ display: 'block', px: 1.5, py: 1, borderRadius: 2, bgcolor: tokens.color.warningSoft, color: tokens.color.warningInk, fontWeight: 650 }}>
          {alertText}
        </Typography>
      )}
    </Box>
  ) : undefined;

  const action = (
    <Button
      variant="contained" startIcon={<CheckCircle2 size={16} />} disabled={!canApprove || busy}
      onClick={() => setShown(pickedShown)}
      sx={{ flexShrink: 0, alignSelf: { xs: 'stretch', sm: 'auto' } }}
    >
      承認する
    </Button>
  );
  const memos = !refineMode && reqView.kind === 'shown' && !memoQ.denied && !memoQ.error ? memoQ.memo.notes : undefined;

  return (
    <>
      {isAi && aiView && curPage ? (
        <PortalAiDesignSection
          step={step} approvedLabel={approvedLabel} {...(keepWhenLocked ? { keepWhenLocked } : {})}
          view={aiView} pageKey={curPage} onPage={setAiPage} device={aiDevice} onDevice={setAiDevice} read={aiRead}
          selected={selected} locked={aiCv.status !== 'requested'} allRead={aiAll.state}
          onSelect={(id) => { setAiPicked({ revision: aiView.revision, id }); setProblem(null); }}
          {...(memos ? { memos } : {})} notice={notice} action={action}
          images={aiImages.loaded}
          {...(refineMode ? { refine: { changedKeys: refineChangedPages(dz.summary, aiView).map((x) => x.pageKey) } } : {})}
          // customerVisible（依頼の時点で機能が on だった版の印）を mode の信号として使い、入り口を出す。ピンの可否の門番はサーバー（designPin・Rules）で、これは表示の出し分けだけ
          {...(aiView.customerVisible && (aiCv.status === 'requested' || aiCv.status === 'approved') ? {
            pins: {
              port: pinPort, projectId: pid,
              access: pinAccessOf({ role: 'client', mode: 'on', ctx: `r${aiView.revision}`, archived: !!doc.archived, version: { customerVisible: true, ...(refineMode ? versionPinStatus(dz.summary, aiView.revision) : { status: aiCv.status === 'approved' ? 'approved' as const : 'requested' as const, current: dz.summary?.revision === aiView.revision }) } }),
            },
          } : {})}
        />
      ) : (
      <DesignApprovalSection
        step={step}
        approvedLabel={approvedLabel}
        {...(keepWhenLocked ? { keepWhenLocked } : {})}
        pagesCtx={pagesCtx}
        screen={screen}
        onScreen={setScreen}
        variants={variants.map((v) => ({
          id: v.id, label: v.meta.label, name: v.meta.name, tagline: v.meta.tagline,
          frame: <DeviceFrameView variant={v.id} ctx={v.ctx} meta={v.meta} reducedMotion={reducedMotion} device="pc" screen={screen} thumbnail viewportHeight={720} />,
        }))}
        selected={selected}
        locked={cv.kind === 'shown' && cv.status !== 'requested'}
        onSelect={(id) => {
          if (cv.kind !== 'shown') return;
          setPicked({ revision: cv.version.revision, id });
          setProblem(null);
        }}
        fullscreen={full ? { label: full.meta.label, name: full.meta.name } : { label: '', name: '' }}
        previewHref={`${previewBase}?${new URLSearchParams({ project: pid, design: full?.id ?? 'minimal', screen: String(screen) })}`}
        {...(cv.kind === 'shown' && !memoQ.denied && !memoQ.error ? { memos: memoQ.memo.notes } : {})}
        notice={notice}
        action={(
          <Button
            variant="contained" startIcon={<CheckCircle2 size={16} />} disabled={!canApprove || busy}
            onClick={() => setShown(clientDesignShown(cv, selected, !!doc.archived))}
            sx={{ flexShrink: 0, alignSelf: { xs: 'stretch', sm: 'auto' } }}
          >
            承認する
          </Button>
        )}
      />
      )}
      <ConfirmDialog
        open={!!shown && !busy}
        title={refineMode ? REFINE_PORTAL_TEXT.confirmTitle : CONFIRM.design.title}
        body={refineMode ? REFINE_PORTAL_TEXT.confirmBody : CONFIRM.design.body}
        onClose={() => setShown(null)}
        onConfirm={() => { void approve(); }}
      />
    </>
  );
}
