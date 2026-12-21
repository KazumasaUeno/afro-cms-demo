import { nextDiagnosisDueYmd } from '../../shared/diagnosis/due';
import { Box, Button, ButtonBase, Stack, Typography } from '@mui/material';
import { ArrowUpRight, GitBranchPlus, ScanSearch, Share2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Project } from '@/types';
import { AiBadge, SectionTitle, StatusPill, Surface } from '@/components/ui';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { useToast } from '@/hooks/useToast';
import { formatDate, formatDateTime } from '@/services/time';
import { DiagnosisDialogView } from '@/features/insights/DiagnosisDialogView';
import { DiagnosisReportView } from '@/features/insights/DiagnosisReportView';
import { FollowUpDialogView } from '@/features/insights/FollowUpDialogView';
import { metricsOf } from '@/data/projectContent';
import { InsightsView } from '@/features/insights/InsightsView';
import { createFollowUp, requestDiagnosis, shareDiagnosis, subscribeDiagnoses, type DiagnosisRecord } from '../diagnosis';
import { useLiveCurrentProject, useLiveProjects } from '../repositories';
import { useLiveSession } from '../session';
import { BasicChecks } from './LiveInsights/BasicChecks';
import { basicScore, prio, toDemoReport } from './LiveInsights/reportMap';
import { EmptyState, LoadError } from './shared';
import { canRunDiagnosisAt, DIAGNOSIS_NOT_YET, hasAiAnalysis } from '../stageGates';
import { toProject } from '../model';

const CYCLE_MONTHS = 4;
const SAMPLE_KEY = 'afrocms.insights.sampleMetrics';
const NOT_CONNECTED = 'アクセス・問い合わせの指標はまだ接続されていません（未接続）。数値は計測を接続してから表示します。診断の結果は下で確認できます。';

/** 最新の診断から 4 か月後（次回の診断予定）。診断がまだ無ければ null */
function nextDueOf(latestAt: string | undefined): string | null {
  if (!latestAt) return null;
  const d = new Date(latestAt);
  if (Number.isNaN(d.getTime())) return null;
  d.setMonth(d.getMonth() + CYCLE_MONTHS);
  return d.toISOString();
}

/**
 * live のインサイト（W2-I）。見た目は demo と同じ phase-0 の View（InsightsView・DiagnosisDialogView・FollowUpDialogView）を使い、
 * 値は src/live/diagnosis.ts（診断の通信口）から渡す。アクセス・問い合わせの指標は未接続（見本の数値は出さない）。
 * - 診断は押下ごとの requestId（UUID）で依頼。基本診断は必ず、AI 診断はサーバ側の設定がオンのときだけ（スキップ理由は結果に出す）
 * - 「お客様に公開」で診断 1 件の写しがポータルのレポートになる。追加開発は下書きだけ作る（新しい案件は作らない）
 * - AI の出力は文字としてだけ描く（HTML として差し込まない。ST-17）
 */
export default function LiveInsightsPage() {
  const session = useLiveSession();
  const navigate = useNavigate();
  const toast = useToast();
  const { loading: listLoading, error: listError } = useLiveProjects();
  const project = useLiveCurrentProject();
  const projectId = project?.id ?? null;
  const [records, setRecords] = useState<DiagnosisRecord[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // デモ表示のオン・オフ（このブラウザに覚える。既定はオン。DB には書かない。2026-12-21 ユーザー「デモがある間は、デモのオン、オフで切替」）
  const [sampleOn, setSampleOn] = useState<boolean>(() => {
    try { return window.localStorage.getItem(SAMPLE_KEY) !== 'off'; } catch { return true; }
  });
  const changeSample = (on: boolean) => {
    setSampleOn(on);
    try { window.localStorage.setItem(SAMPLE_KEY, on ? 'on' : 'off'); } catch { /* 保存できない環境は今の画面だけ切り替える */ }
  };
  const [viewing, setViewing] = useState<DiagnosisRecord | null>(null);
  const [followUpOf, setFollowUpOf] = useState<DiagnosisRecord | null>(null);

  useEffect(() => {
    setRecords(null);
    setLoadError(false);
    if (!projectId) return undefined;
    return subscribeDiagnoses(projectId, setRecords, () => setLoadError(true));
  }, [projectId]);

  const latest = records?.[0];
  // 診断がまだ無いときは運用の起点（siteLaunchedAt ?? acceptedAt。公開の段階を飛ばす運用は acceptedAt だけ）から数える（サーバの依頼の判定と同じ関数）
  const op = project?.operation;
  const nextDue = useMemo(() => nextDueOf(latest?.at) ?? nextDiagnosisDueYmd(op, new Date()), [latest?.at, op]);

  if (listLoading) return <RouteLoader />;
  if (listError) return <LoadError what="案件" />;
  if (!project) return <EmptyState title="案件が選ばれていません" body="案件を選ぶと診断を確認できます。" />;
  if (loadError) return <LoadError what="診断" />;
  if (!records) return <RouteLoader />;

  const canRun = canRunDiagnosisAt(toProject(project).stage);
  const run = async () => {
    setBusy('run');
    try {
      const r = await requestDiagnosis(project.id, crypto.randomUUID());
      toast(r.state === 'reused' ? '同じ依頼は実行済みです' : '診断を依頼しました。結果が出るまで少しお待ちください', 'info');
    } catch {
      toast('診断を依頼できませんでした。時間をおいてもう一度お試しください', 'error');
    } finally {
      setBusy(null);
    }
  };
  const share = async (rec: DiagnosisRecord) => {
    setBusy(`share:${rec.id}`);
    try {
      const r = await shareDiagnosis(project.id, rec.id);
      toast(r.state === 'already' ? 'すでにお客様に公開されています' : 'お客様に公開しました', 'success');
    } catch {
      toast('お客様に公開できませんでした。時間をおいてもう一度お試しください', 'error');
    } finally {
      setBusy(null);
    }
  };
  const startFollowUp = async (titles: string[]) => {
    const rec = followUpOf;
    if (!rec) return;
    const ids = (rec.ai?.findings ?? []).filter((f) => titles.includes(f.title)).map((f) => f.id);
    setBusy('followup');
    try {
      await createFollowUp(project.id, rec.id, ids);
      toast('追加開発の下書きを作成しました', 'success');
      setFollowUpOf(null);
    } catch {
      toast('下書きを作成できませんでした。時間をおいてもう一度お試しください', 'error');
    } finally {
      setBusy(null);
    }
  };

  const detailTo = `${session.account.role === 'developer' ? '/dev' : ''}/projects/${project.id}`;
  const followFindings = (followUpOf?.ai?.findings ?? []).map((f) => ({ title: f.title, detail: f.detail, priority: prio(f.priority) }));

  return (
    <InsightsView
      projectId={project.id}
      siteName={project.siteName}
      improvement
      live={false}
      metrics={undefined}
      notConnected={NOT_CONNECTED}
      // 2026-12-21 ユーザー「一旦デモを表示」: 計測を接続するまで見本の数値を出す（画面に「デモ表示」と明記。実測値ではない）
      sampleMetrics={sampleOn ? metricsOf('p1') : undefined}
      sampleToggle={{ on: sampleOn, onChange: changeSample }}
      canRunFirst={false}
      canFollowUp={false}
      onFollowUp={() => undefined}
      onOpenDetail={() => navigate(detailTo)}
      detailTo={detailTo}
      diagnoses={[]}
      nextAtText={nextDue ? formatDate(nextDue) : '—'}
      reportSend={null}
      renderDiagnosisDialog={() => null}
      extra={(
        <Stack spacing={3} sx={{ mt: 3 }}>
          <Surface>
            <SectionTitle title="診断の予定" sub={<Typography variant="caption" sx={{ ml: 1 }}>4か月ごと</Typography>} />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} justifyContent="space-between">
              <Box>
                <Typography variant="body2">{nextDue ? `次回の診断予定: ${formatDate(nextDue)}` : 'まだ診断を実行していません。最初の診断を実行できます。'}</Typography>
                <Typography variant="caption" color="text.secondary" data-testid="diagnosis-note">{canRun ? '基本診断は毎回実行します。AI 診断はサーバ側の設定がオンのときに実行します（実行しなかった理由は結果に表示します）。' : DIAGNOSIS_NOT_YET}</Typography>
              </Box>
              <Button variant="contained" startIcon={<ScanSearch size={16} />} disabled={busy !== null || !canRun} onClick={run}>診断を実行</Button>
            </Stack>
          </Surface>

          <Surface>
            <SectionTitle title="診断の結果" sub={records.some(hasAiAnalysis) ? <Box sx={{ ml: 1 }}><AiBadge /></Box> : undefined} />
            {records.length === 0 ? (
              <Typography variant="body2" color="text.secondary">まだ診断がありません。「診断を実行」から始められます。</Typography>
            ) : (
              <Stack spacing={1.25}>
                {records.map((r) => (
                  <Box key={r.id} sx={{ p: 1.5, borderRadius: '14px', border: '1px solid', borderColor: 'divider' }}>
                    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 1 }}>
                      <ButtonBase onClick={() => setViewing(r)} aria-label={`第${r.cycle ?? r.seq ?? '—'}回 診断の結果を開く`} sx={{ flex: 1, minWidth: 200, justifyContent: 'flex-start', gap: 1.5, textAlign: 'left' }}>
                        <Box sx={{ width: 44, height: 44, borderRadius: '12px', bgcolor: 'action.hover', display: 'grid', placeItems: 'center', fontWeight: 750, flexShrink: 0 }}>{r.ai?.score ?? basicScore(r)}</Box>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography variant="h6">第{r.cycle ?? r.seq ?? '—'}回 診断</Typography>
                          <Typography variant="caption">
                            {formatDateTime(r.at)}・基本 {r.basic?.passed ?? '—'}/{r.basic?.total ?? '—'}・AI {r.ai ? `提案 ${r.ai.findings.length} 件` : 'なし'}
                          </Typography>
                        </Box>
                        <ArrowUpRight size={16} />
                      </ButtonBase>
                      {r.shared ? <StatusPill tone="success">お客様に公開済み</StatusPill> : <StatusPill tone="neutral">社内のみ</StatusPill>}
                    </Stack>
                    {r.aiSkipped && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75, overflowWrap: 'anywhere' }}>AI 診断は実行されませんでした（{r.aiSkipped}）</Typography>}
                    <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: 'wrap', rowGap: 1 }}>
                      {!r.shared && (
                        <Button size="small" variant="outlined" startIcon={<Share2 size={15} />} disabled={busy !== null} onClick={() => share(r)}>お客様に公開</Button>
                      )}
                      {(r.ai?.findings.length ?? 0) > 0 && (
                        <Button size="small" variant="outlined" startIcon={<GitBranchPlus size={15} />} disabled={busy !== null} onClick={() => setFollowUpOf(r)}>追加開発の下書きを作る</Button>
                      )}
                    </Stack>
                  </Box>
                ))}
              </Stack>
            )}
          </Surface>

          <DiagnosisDialogView
            open={!!viewing}
            onClose={() => setViewing(null)}
            report={viewing ? toDemoReport(viewing) : null}
            shown={viewing ? toDemoReport(viewing) : undefined}
            siteName={project.siteName}
            onScanDone={() => undefined}
            renderReport={(rep) => (
              <DiagnosisReportView
                report={rep} siteName={project.siteName} dev={false} auto={false} portal={false} demo={false} hideAuto
                onToggleAuto={() => undefined} onDownloaded={() => toast('レポートをダウンロードしました')}
                note={viewing ? <BasicChecks report={viewing} /> : null}
              />
            )}
          />
          <FollowUpDialogView
            project={followUpOf ? ({ id: project.id, siteName: project.siteName } as unknown as Project) : null}
            findings={followFindings}
            onClose={() => setFollowUpOf(null)}
            onStart={startFollowUp}
            nameOf={(p) => `${p.siteName}（追加開発）`}
          />
        </Stack>
      )}
    />
  );
}
