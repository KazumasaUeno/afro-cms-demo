import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { metricsOf, isSiteLive } from '@/data/projectContent';
import { nextDiagnosisAt } from '@/data/reportSend';
import { currentProject, useDemo } from '@/store/DemoStore';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { useToast } from '@/hooks/useToast';
import { useDevUser } from '@/features/dev/useDevUser';
import { formatDate } from '@/services/time';
import { DiagnosisDialog } from './DiagnosisDialog';
import { FollowUpDialog } from './FollowUpDialog';
import { ReportSendPanel } from './ReportSendPanel';
import { InsightsView } from './InsightsView';

/**
 * インサイト（demo の入れ物。見た目は InsightsView）。DemoStore の値と操作をここで渡す。
 * アクセス・診断のデモのデータは案件ごと（data/projectContent.ts。0.30.0）
 */
export default function InsightsPage() {
  const { state, dispatch } = useDemo();
  const project = currentProject(state);
  const routes = useProjectRoutes();
  const navigate = useNavigate();
  const metrics = metricsOf(project.id);
  const canRunFirst = routes.dev && project.stage === 'operation';
  // 追加開発（0.31.0。2026-11-13 ユーザー決定）: 改善の段階の案件は、開発者画面から最新の AI 改善提案を選んで別の案件として起こせる。
  // 管理者画面は見るだけ（ボタンを出さない）。お客様ポータルにこの画面は無い
  const toast = useToast();
  const me = useDevUser();
  const findings = state.diagnoses[0]?.findings ?? [];
  const canFollowUp = routes.dev && project.stage === 'improvement' && findings.length > 0;
  const [followUp, setFollowUp] = useState(false);
  // 作成を送った時点の元の案件と案件の一覧（作成後、作業中になった新しい追加開発の案件の詳細を開く。新しいプロジェクトの作成と同じ流れ）
  const pending = useRef<{ parentId: string; before: Set<string> } | null>(null);
  useEffect(() => {
    const p = pending.current;
    if (!p || p.before.has(project.id) || project.parentProjectId !== p.parentId) return;
    pending.current = null;
    toast(`追加開発のプロジェクト「${project.siteName}」を作成しました`, 'success');
    navigate(routes.detail(project.id));
  }, [project.id, project.parentProjectId, project.siteName, navigate, routes, toast]);
  const startFollowUp = (proposals: string[]) => {
    pending.current = { parentId: project.id, before: new Set(state.projects.map((p) => p.id)) };
    dispatch({ type: 'startFollowUp', parentId: project.id, proposals, devBy: me.id });
    setFollowUp(false);
  };
  return (
    <InsightsView
      projectId={project.id}
      siteName={project.siteName}
      improvement={project.stage === 'improvement'}
      live={isSiteLive(project.stage)}
      metrics={metrics}
      canRunFirst={canRunFirst}
      canFollowUp={canFollowUp}
      onFollowUp={() => setFollowUp(true)}
      onOpenDetail={() => navigate(routes.detail(project.id))}
      detailTo={routes.detail(project.id)}
      diagnoses={state.diagnoses}
      nextAtText={formatDate(nextDiagnosisAt(state.diagnoses))}
      reportSend={<ReportSendPanel />}
      renderDiagnosisDialog={({ open, report, onClose }) => <DiagnosisDialog open={open} onClose={onClose} report={report} />}
      extra={<FollowUpDialog project={followUp ? project : null} findings={findings} onClose={() => setFollowUp(false)} onStart={startFollowUp} />}
    />
  );
}
