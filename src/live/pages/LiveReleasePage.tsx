import { useMemo } from 'react';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { ReleaseView } from '@/features/release/ReleaseView';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { useLiveCurrentProject, useLiveProjects, useLiveSchedule } from '../repositories';
import { toProject } from '../model';
import { LIVE_RELEASE_DESCRIPTION, LIVE_RELEASE_NOT_YET_TEXT, LIVE_RELEASE_NOTE, liveReleaseView } from '../release';
import { EmptyState, LoadError } from './shared';
import { useLiveStageDoc } from './LiveQualityData';

/**
 * リリース（live。/release・/dev/release。読み取り専用）。公開の承認は持たない（納品検収のあと運用へ。2026-12-15 ユーザー指示で demo と同じ見た目で出す）。
 * 見た目は demo と同じ ReleaseView。制作中のサイトの URL は案件文書の build.stagingUrl、納品予定日・公開予定日はスケジュール（お客様へ出した版の予定日。無ければ要約の公開予定日）
 */
export default function LiveReleasePage() {
  const { loading, error } = useLiveProjects();
  const doc = useLiveCurrentProject();
  const routes = useProjectRoutes();
  const stg = useLiveStageDoc(doc?.id ?? null);
  const sch = useLiveSchedule(doc?.id ?? null);
  const stage = doc ? toProject(doc).stage : '';
  const view = useMemo(() => liveReleaseView({
    stage,
    buildStatus: stg.data?.build.status ?? doc?.build?.status ?? null,
    stagingUrl: stg.data?.build.stagingUrl,
    qualityStatus: stg.data?.quality.status ?? doc?.quality?.status ?? null,
    qualityCompletedAt: stg.data?.quality.completedAt,
  }), [stage, stg.data, doc]);
  if (loading || stg.loading || sch.loading) return <RouteLoader label="リリース" />;
  if (error || stg.error) return <LoadError what="リリース" />;
  if (!doc) return <EmptyState title="案件が選ばれていません" body="案件を選ぶとリリースの状況を確認できます。" />;
  const p = toProject(doc);
  // スケジュールが読めない（エラー）ときは予定日を「未入力」にしない: 要約の公開予定日だけ出す（画面全体は落とさない）
  const dates = sch.current?.dates;
  return (
    <ReleaseView
      siteName={p.siteName}
      status={view.status}
      note={LIVE_RELEASE_NOTE}
      description={LIVE_RELEASE_DESCRIPTION}
      deliveryDate={dates?.deliveryDate ?? null}
      releaseDate={dates?.releaseDate ?? doc.schedule?.releaseDate ?? null}
      stagingUrl={view.stagingUrl}
      conditions={view.conditions}
      detailTo={routes.detail(doc.id)}
      qualityTo={routes.quality}
      notYet={view.notYet}
      notYetText={LIVE_RELEASE_NOT_YET_TEXT}
    />
  );
}
