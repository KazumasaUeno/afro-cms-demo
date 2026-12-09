import { useLocation } from 'react-router-dom';
import type { DiagnosisReport as DiagnosisReportData } from '@/types';
import { useToast } from '@/hooks/useToast';
import { useDemo } from '@/store/DemoStore';
import { reportSendOf } from '@/data/reportSend';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { useDevUser } from '@/features/dev/useDevUser';
import { areaOf } from '@/components/layout/nav';
import { DiagnosisReportView } from './DiagnosisReportView';

/**
 * 診断レポート（demo の入れ物）。見た目は DiagnosisReportView。自動送信の設定（0.34.0）の状態と操作をここで渡す
 */
export function DiagnosisReport({ report, siteName }: { report: DiagnosisReportData; siteName: string }) {
  const toast = useToast();
  const { state, dispatch } = useDemo();
  const { dev } = useProjectRoutes();
  const me = useDevUser();
  const auto = reportSendOf(state).enabled;
  const portal = areaOf(useLocation().pathname) === 'portal';
  return (
    <DiagnosisReportView
      report={report} siteName={siteName} dev={dev} auto={auto} portal={portal}
      onToggleAuto={(enabled) => {
        dispatch({ type: 'setReportSend', enabled, devBy: me.id });
        toast(enabled ? '4か月ごとの自動送信をオンにしました（シミュレーション）' : '自動送信をオフにしました', 'info');
      }}
      onDownloaded={() => toast('レポートをダウンロードしました')}
    />
  );
}
