import { currentProject, useDemo } from '@/store/DemoStore';
import { clientAccountsState } from '@/store/reducer';
import { nextDiagnosisAt, reportRecipients, reportSendOf } from '@/data/reportSend';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { useDevUser } from '@/features/dev/useDevUser';
import { useToast } from '@/hooks/useToast';
import { formatDate } from '@/services/time';
import { ReportSendPanelView } from './ReportSendPanelView';

/** 改善レポートの自動送信（demo の入れ物。見た目は ReportSendPanelView）。選んでいる案件の分 */
export function ReportSendPanel() {
  const { state, dispatch } = useDemo();
  const { dev } = useProjectRoutes();
  const me = useDevUser();
  const toast = useToast();
  const project = currentProject(state);
  const rs = reportSendOf(state);
  return (
    <ReportSendPanelView
      dev={dev}
      enabled={rs.enabled}
      recipients={reportRecipients(clientAccountsState(state), project)}
      history={rs.history}
      nextText={formatDate(nextDiagnosisAt(state.diagnoses))}
      onToggle={(enabled) => {
        dispatch({ type: 'setReportSend', enabled, devBy: me.id });
        toast(enabled ? '自動送信をオンにしました（シミュレーション）' : '自動送信をオフにしました', 'info');
      }}
      onTest={() => {
        dispatch({ type: 'testReportSend', devBy: me.id });
        toast('テスト送信を記録しました（メールは送信されません）', 'info');
      }}
    />
  );
}
