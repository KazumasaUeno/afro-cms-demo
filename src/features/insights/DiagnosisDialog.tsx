import type { DiagnosisReport as DiagnosisReportData } from '@/types';
import { nextDiagnosisFor } from '@/data/projectContent';
import { useDemo, currentProject } from '@/store/DemoStore';
import { DiagnosisReport } from './DiagnosisReport';
import { DiagnosisDialogView } from './DiagnosisDialogView';

/** AIサイト診断（demo の入れ物。見た目は DiagnosisDialogView）。診断結果のひな形は案件ごと（0.30.0） */
export function DiagnosisDialog({ open, onClose, report }: { open: boolean; onClose: () => void; report?: DiagnosisReportData | null }) {
  const { state, dispatch } = useDemo();
  const project = currentProject(state);
  return (
    <DiagnosisDialogView
      open={open}
      onClose={onClose}
      report={report}
      shown={report ?? state.diagnoses[0]}
      siteName={project.siteName}
      onScanDone={() => dispatch({ type: 'addDiagnosis', report: nextDiagnosisFor(project.id) })}
      renderReport={(r) => <DiagnosisReport report={r} siteName={project.siteName} />}
    />
  );
}
