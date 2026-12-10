import { useEffect, useMemo, useState } from 'react';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { useToast } from '@/hooks/useToast';
import { DiagnosisDialogView } from '@/features/insights/DiagnosisDialogView';
import { DiagnosisReportView } from '@/features/insights/DiagnosisReportView';
import { PortalReportsView } from '@/features/portal/PortalReportsView';
import { subscribeReports, type DiagnosisReport } from '../diagnosis';
import { useLiveCurrentProject, useLiveProjects } from '../repositories';
import { BasicChecks } from './LiveInsights/BasicChecks';
import { toDemoReport } from './LiveInsights/reportMap';
import { EmptyState, LoadError } from './shared';

/**
 * live のお客様ポータル「レポート」（W2-I）。見た目は demo と同じ PortalReportsView。
 * 読むのは「お客様に公開」された報告（subscribeReports）だけ。社内の診断・費用などは読まない。
 * アクセス・問い合わせの指標は未接続のため出さない（見本の数値で埋めない）。AI の出力は文字としてだけ描く（ST-17）
 */
export default function LivePortalReportsPage() {
  const toast = useToast();
  const { loading: listLoading, error: listError } = useLiveProjects();
  const project = useLiveCurrentProject();
  const projectId = project?.id ?? null;
  const [reports, setReports] = useState<DiagnosisReport[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [byId, setById] = useState<Record<string, DiagnosisReport>>({});

  useEffect(() => {
    setReports(null);
    setLoadError(false);
    if (!projectId) return undefined;
    return subscribeReports(projectId, (rs) => {
      setReports(rs);
      setById(Object.fromEntries(rs.map((r) => [r.id, r])));
    }, () => setLoadError(true));
  }, [projectId]);

  const demoReports = useMemo(() => (reports ?? []).map(toDemoReport), [reports]);

  if (listLoading) return <RouteLoader />;
  if (listError) return <LoadError what="案件" />;
  if (!project) return <EmptyState title="案件が見つかりません" body="担当者へお問い合わせください。" />;
  if (loadError) return <LoadError what="レポート" />;
  if (!reports) return <RouteLoader />;

  return (
    <PortalReportsView
      projectId={project.id}
      live
      notLive={null}
      reports={demoReports}
      monthly={[]}
      notConnected="アクセス・問い合わせの数値は未接続です。"
      onConsult={() => toast('詳しい分析のご相談は、担当者へお知らせください', 'info')}
      renderDiagnosisDialog={({ open, report, onClose }) => (
        <DiagnosisDialogView
          open={open}
          onClose={onClose}
          report={report}
          shown={report}
          siteName={project.siteName}
          onScanDone={() => undefined}
          renderReport={(rep) => (
            <DiagnosisReportView
              report={rep} siteName={project.siteName} dev={false} auto={false} portal demo={false} hideAuto
              onToggleAuto={() => undefined} onDownloaded={() => toast('レポートをダウンロードしました')}
              note={byId[rep.id] ? <BasicChecks report={byId[rep.id]} /> : null}
            />
          )}
        />
      )}
    />
  );
}
