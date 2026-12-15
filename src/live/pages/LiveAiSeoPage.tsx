import { RouteLoader } from '@/components/layout/RouteLoader';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { AiSeoView } from '@/features/seo/AiSeoView';
import { useLiveCurrentProject, useLiveProjects } from '../repositories';
import { toProject } from '../model';
import { EmptyState, LoadError } from './shared';

/**
 * AI SEO（live）。2026-12-11 ユーザー判断「本番にこのまま置いていい」: demo と同じ見た目だけのモック（固定の見本。どこにも送らず保存もしない）。
 * 選んでいる案件の名前と業種だけを使う
 */
export default function LiveAiSeoPage() {
  const { loading, error } = useLiveProjects();
  const project = useLiveCurrentProject();
  const routes = useProjectRoutes();
  if (loading) return <RouteLoader />;
  if (error) return <LoadError what="案件" />;
  if (!project) return <EmptyState title="案件が選ばれていません" body="案件を選ぶと AI SEO を確認できます。" />;
  const p = toProject(project);
  return <AiSeoView siteName={p.siteName} industry={p.industry} detailTo={routes.detail(p.id)} />;
}
