import type { DiagnosisReport, Project } from '@/types';
import { useDemo } from '@/store/DemoStore';
import { followUpName } from '@/features/projects/followUp';
import { FollowUpDialogView } from './FollowUpDialogView';

/** 追加開発として起こす改善提案を選ぶ（demo の入れ物。見た目は FollowUpDialogView。0.31.0） */
export function FollowUpDialog(props: {
  project: Project | null;
  findings: DiagnosisReport['findings'];
  onClose: () => void;
  onStart: (proposals: string[]) => void;
}) {
  const { state } = useDemo();
  return <FollowUpDialogView {...props} nameOf={(p) => followUpName(p, state.projects)} />;
}
