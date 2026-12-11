import { Box, Button, Stack, Typography } from '@mui/material';
import { ShieldCheck } from 'lucide-react';
import { useMemo } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { Member, Project } from '@/types';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { useRepositories } from '@/repositories';
import { devUserToPerson } from '@/data/people';
import { ProjectDetailView, ProjectNotFound } from '@/features/projects/ProjectDetailView';
import { ClientStatusPanel } from '@/features/projects/ClientStatusPanel';
import { devNextWork, useProjectRoutes, withoutDemoOnlyLinks } from '@/features/projects/projectRoutes';
import { SitePreviewPendingButton } from '@/features/quality/SitePreviewButton';
import { useAccountPeople, useLiveDesignRequirements, useLiveProjects, useLiveSchedule, useLiveSitemap } from '../repositories';
import { liveScheduleState } from '../schedule';
import { liveSitemapProjectState } from '../sitemap';
import { liveDesignProjectState } from '../design';
import { liveDesignNext } from '@/features/design/liveDesignUi';
import { designAMissing } from '@/shared/ai/designRules';
import { liveSitemapNext } from '@/features/sitemap/liveSitemapUi';
import { ProjectScheduleSection } from '@/features/schedule/ProjectScheduleSection';
import { liveDetailNext } from '@/features/schedule/liveScheduleUi';
import { useLiveWbsSource } from './LiveSchedulePage';
import { useLiveSession } from '../session';
import { LoadError } from './shared';
import { LiveBuildPanel } from './LiveBuildPanel';
import { RELEASE_SKIPPED_TEXT } from '@/features/portal/portalSteps';
import { liveQualityProgress } from '../quality';
import { resolveChecklist } from '../../shared/quality/registry';
import { CHECKLIST_VERSION, useLiveQualityCurrent } from './LiveQualityData';
import { liveProjectView } from '../projectView';
import { blankWork } from '@/store/projectWork';

/** 名前を読めない（読み込み中・権限で読めない）担当者 */
const nobody = (id: string): Member => devUserToPerson({ id, name: '—', role: '', email: '', affiliation: 'internal', status: 'active', createdAt: '' });

/**
 * プロジェクトの詳細（管理者: どの案件でも見るだけ ／ 開発者: 担当の案件だけ＝一覧に無ければ「見つからない」）。
 * 見た目はデモの承認済みの画面と同じ部品（ProjectDetailView。2026-11-26 ユーザー指示「プロジェクトを開いた後の画面がデモと全く違う」）
 */
export default function LiveProjectDetailPage() {
  const { projectId = '' } = useParams();
  const { account } = useLiveSession();
  const dev = account.role === 'developer';
  const routes = useProjectRoutes();
  const { projects } = useRepositories();
  const { data: list, loading, error } = projects.useList();
  const p = list.find((x) => x.id === projectId);

  // 読み込み中は「見つからない」を出さない（repositories/types.ts の決まり）
  if (loading) return <RouteLoader label="プロジェクト" />;
  if (error) return <LoadError what="プロジェクト" />;
  if (!p) {
    return <ProjectNotFound list={routes.list} body={dev ? '担当から外れたか、削除された可能性があります。' : 'URLが間違っているか、削除された可能性があります。'} />;
  }
  return <Detail p={p} list={list} />;
}

function Detail({ p, list }: { p: Project; list: Project[] }) {
  // demo だけの画面（AI SEO）へのボタンは live に出さない
  const routes = withoutDemoOnlyLinks(useProjectRoutes());
  const navigate = useNavigate();
  const { projects, requirements, approvals } = useRepositories();
  const { data: req, loading: reqLoading, error: reqError } = requirements.useCurrent(p.id);
  const { data: logs, loading: logsLoading, error: logsError } = approvals.useHistory(p.id);
  // 担当ディレクター（作成した人）と開発担当（memberUids）の名前は accounts から
  const doc = useLiveProjects().data.find((x) => x.id === p.id);
  const memberUids = doc?.memberUids ?? [];
  // useAccountPeople は uid の並びを文字列の key にして読むので、配列を毎回作ってよい
  const people = useAccountPeople([p.ownerId, ...memberUids]);
  // スケジュール（LIVE_SCHEDULE_PLAN U3-b。納品予定日・公開予定日の欄とスケジュールの区画が state.schedule を読む）
  const sch = useLiveSchedule(p.id);
  const sched = useMemo(() => liveScheduleState(sch.summary, sch.current, sch.internal), [sch.summary, sch.current, sch.internal]);
  // サイトマップ（LIVE_SITEMAP_IMPL_PLAN U3-b。区画の状態と「次に必要な作業」。AC-28）
  const site = useLiveSitemap(p.id);
  const siteState = useMemo(() => liveSitemapProjectState(site.summary, site.internal, site.version), [site.summary, site.internal, site.version]);
  // トップデザイン（LIVE_DESIGN_IMPL_PLAN U3b・穴 5。案件文書の要約だけ＝追加の購読なし）
  const designSummary = doc?.design ?? null;
  // 「次に必要な作業」で必須の回答の残りを見る（サイトマップ承認後の未依頼・下書きの間だけ 1 件購読。QA O-1）
  const designDraftStage = site.summary?.status === 'approved' && designSummary?.status !== 'requested' && designSummary?.status !== 'approved';
  const designReq = useLiveDesignRequirements(p.id, designDraftStage);
  // ⑥ 品質チェックの done/total（AC-Q15。開発者・管理者は quality/current を読める）。⑦ リリースは飛ばす（releaseSkipped）
  const qc = useLiveQualityCurrent(p.id, true);
  const approvalOptions = useMemo(
    () => {
      const cl = resolveChecklist(qc.current?.checklistVersion ?? CHECKLIST_VERSION);
      return { releaseSkipped: true, qualityProgress: liveQualityProgress(cl.ok ? cl.checklist.itemIds : null, doc?.quality?.total, qc.current?.items) };
    },
    [qc.current, doc?.quality?.total],
  );
  const state = useMemo(() => {
    const work = blankWork(p.id);
    return liveProjectView(p, req, logs, work, sched, siteState, liveDesignProjectState(designSummary, work.design));
  }, [p, req, logs, sched, siteState, designSummary]);
  const { account } = useLiveSession();
  const canEdit = (account.role === 'admin' || account.role === 'developer') && req.status === 'approved' && !!doc && !doc.archived;
  const wbs = useLiveWbsSource(p.id, sch, state, false);

  if (reqLoading || logsLoading || site.loading) return <RouteLoader label="プロジェクト" />;
  if (reqError) return <LoadError what="プロジェクト" />;
  // 承認の記録が読めないとき「履歴なし」と同じ見た目にしない（review 2026-11-26 Minor）
  if (logsError) return <LoadError what="承認の記録" />;

  const owner = people[p.ownerId] ?? nobody(p.ownerId);
  const devNames = memberUids.map((u) => people[u]?.name).filter((n): n is string => !!n);
  // 開発者画面の「次に必要な作業」（デモと同じ判定）。要件定義書の承認後はスケジュール（文言は段階の文言。影響分析 3）
  const work = devNextWork(p, state);
  const scheduleTo = routes.approval.schedule ?? (routes.dev ? '/dev/schedule' : '/schedule');
  // スケジュールの承認後は、サイトマップの段階の作業（それまでは従来どおり）
  const siteNext = liveSitemapNext(
    { reqApproved: req.status === 'approved', scheduleApproved: sch.summary?.approvedRevision !== undefined, status: site.summary?.status ?? null, sitemapTo: routes.sitemap },
    liveDetailNext(req.status, p.nextAction, scheduleTo, work),
  );
  // サイトマップの承認後は、デザインの段階の作業
  const next = liveDesignNext({
    sitemapApproved: site.summary?.status === 'approved', status: designSummary?.status ?? null, designTo: routes.design,
    missingA: designReq.data ? designAMissing(designReq.data.answers).length : null, requirementsTo: routes.designRequirements,
  }, siteNext);
  const go = (to: string) => {
    projects.select(p.id);
    navigate(to);
  };

  return (
    <>
    <ProjectDetailView
      p={p} state={state} routes={routes} owner={owner} devNames={devNames} allProjects={list} next={next} go={go}
      openProject={(id) => navigate(routes.detail(id))}
      preview={<SitePreviewPendingButton size="small" />}
      clientStatus={<ClientStatusPanel project={p} view={state} approvalOptions={approvalOptions} />}
      schedule={<ProjectScheduleSection view={state} dev={canEdit} onOpen={() => go(scheduleTo)} wbs={wbs} />}
      // デザインの画面（LIVE_DESIGN_IMPL_PLAN U3b・AC-30）
      designAvailable
      approvalOptions={approvalOptions}
    />
    {/* 段階 5・6（W2-Q）: 制作の完了（staging URL の宣言・承認の依頼・代理承認）と品質チェックへの入口。トップデザインの承認後に出す。
        リリース段（公開の承認）は飛ばす（releaseSkipped。ステッパー・進捗の表示は portalSteps の releaseSkipped） */}
    {designSummary?.status === 'approved' && (
      <>
        <LiveBuildPanel pid={p.id} role={account.role} />
        <Box sx={{ mt: 2 }}>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 1 }}>
            <Button variant="outlined" startIcon={<ShieldCheck size={16} />} onClick={() => go(routes.quality)}>品質チェックを開く</Button>
            <Typography variant="caption" color="text.secondary">{RELEASE_SKIPPED_TEXT}（納品検収の完了で運用の段階へ進みます）</Typography>
          </Stack>
        </Box>
      </>
    )}
    </>
  );
}
