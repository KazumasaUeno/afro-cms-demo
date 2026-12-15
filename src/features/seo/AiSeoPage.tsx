import { currentProject, useDemo } from '@/store/DemoStore';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { AiSeoView } from './AiSeoView';

/** demo の入れ物（DemoStore の選んでいる案件）。live は src/live/pages/LiveAiSeoPage.tsx */
export default function AiSeoPage() {
  const { state } = useDemo();
  const project = currentProject(state);
  const routes = useProjectRoutes();
  return <AiSeoView siteName={project.siteName} industry={project.industry} detailTo={routes.detail(project.id)} />;
}
