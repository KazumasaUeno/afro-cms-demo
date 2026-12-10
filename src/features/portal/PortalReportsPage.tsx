import { ScrollText } from 'lucide-react';
import { currentProject, useDemo } from '@/store/DemoStore';
import { isSiteLive, metricsOf } from '@/data/projectContent';
import { SiteNotLive } from '@/features/projects/SiteNotLive';
import { DiagnosisDialog } from '@/features/insights/DiagnosisDialog';
import { useToast } from '@/hooks/useToast';
import { PortalReportsView } from './PortalReportsView';

/** レポート（demo の入れ物。見た目は PortalReportsView）。レポートと数値は案件ごと（0.30.0） */
export default function PortalReportsPage() {
  const { state } = useDemo();
  const toast = useToast();
  const project = currentProject(state);
  return (
    <PortalReportsView
      projectId={project.id}
      live={isSiteLive(project.stage)}
      notLive={<SiteNotLive icon={<ScrollText size={26} />} feature="レポート" />}
      reports={state.diagnoses}
      monthly={metricsOf(project.id)?.monthly ?? []}
      onConsult={() => toast('デモのため、お問い合わせは送信されません', 'info')}
      renderDiagnosisDialog={({ open, report, onClose }) => <DiagnosisDialog open={open} report={report} onClose={onClose} />}
    />
  );
}
