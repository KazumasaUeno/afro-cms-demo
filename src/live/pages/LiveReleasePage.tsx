import { useMemo } from 'react';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { ReleaseLiveView } from '@/features/release/ReleaseLiveView';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { useLiveCurrentProject, useLiveProjects } from '../repositories';
import { toProject } from '../model';
import { liveReleaseView } from '../release';
import { EmptyState, LoadError } from './shared';
import { useLiveStageDoc } from './LiveQualityData';

/**
 * リリース（live。/release・/dev/release。読み取り専用）。公開の承認は持たない（納品検収のあと運用へ。2026-12-15 ユーザー指示で demo と同じ見た目で出す）。
 * 制作中のサイトの URL は案件文書の build.stagingUrl、段階・公開予定日・公開日時は案件の要約から
 */
export default function LiveReleasePage() {
  const { loading, error } = useLiveProjects();
  const doc = useLiveCurrentProject();
  const routes = useProjectRoutes();
  const stg = useLiveStageDoc(doc?.id ?? null);
  const stage = doc ? toProject(doc).stage : '';
  const view = useMemo(() => liveReleaseView({
    stage,
    buildStatus: stg.data?.build.status ?? doc?.build?.status ?? null,
    stagingUrl: stg.data?.build.stagingUrl,
    qualityStatus: stg.data?.quality.status ?? doc?.quality?.status ?? null,
    qualityCompletedAt: stg.data?.quality.completedAt,
    siteLaunchedAt: doc?.operation?.siteLaunchedAt,
    releaseDate: doc?.schedule?.releaseDate,
  }), [stage, stg.data, doc]);
  if (loading || stg.loading) return <RouteLoader label="リリース" />;
  if (error || stg.error) return <LoadError what="リリース" />;
  if (!doc) return <EmptyState title="案件が選ばれていません" body="案件を選ぶとリリースの状況を確認できます。" />;
  const p = toProject(doc);
  return <ReleaseLiveView siteName={p.siteName} view={view} releaseDate={doc.schedule?.releaseDate ?? null} detailTo={routes.detail(doc.id)} qualityTo={routes.quality} />;
}
