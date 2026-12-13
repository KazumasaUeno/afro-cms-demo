import { Box, Button, Stack, Typography } from '@mui/material';
import { ArrowLeft, ArrowRight, CheckCircle2, ClipboardCheck, Download, ExternalLink, Eye, FileText } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import { PageHeader, Reveal, StatusPill, Surface } from '@/components/ui';
import { currentProject, useDemo } from '@/store/DemoStore';
import { isSiteLive } from '@/data/projectContent';
import { useCurrentRequirements, useRepositories } from '@/repositories';
import { useWrite } from '@/hooks/useWrite';
import { useToast } from '@/hooks/useToast';
import { formatDate } from '@/services/time';
import { ymdToIso } from '@/features/projects/projectForm';
import { offeredVariants } from '@/data/designs';
import { tokens } from '@/theme/tokens';
import type { DesignId } from '@/types';
import { AREAS } from '@/components/layout/nav';
import { demoAfter, demoManifestView, demoVersionRead } from '@/features/design/demoStudioAi';
import { studioAiPageRows } from '@/features/studioAi/studioAiUi';
import { PortalAiDesignSection } from './PortalAiDesignSection';
import { personalize, useDesignContext } from '@/features/design/designContext';
import { buildProposal } from '@/features/requirements/buildProposal';
import { approvalSteps, type ApprovalKey, type ApprovalStep } from './portalSteps';
import { CONFIRM, ConfirmDialog, ScheduleDateCards, SitemapApprovalSection, StepCard } from './PortalApprovalParts';
import { sitemapCreated } from '@/data/sitemap';
import { pendingConfirmations } from '@/features/requirements/assignment';
import { buildRequirementsDocHtml, downloadRequirementsDoc } from '@/features/requirements/requirementsDoc';
import { useProjectRoutes } from '@/features/projects/projectRoutes';

const AREA = AREAS.portal;


/**
 * preview: 管理者画面・開発者画面から、お客様への画面説明のために同じ画面を見るだけで開く（/client-view/approvals・/dev/client-view/approvals。
 * 0.38.0。2026-11-16 ユーザー指示）。承認・デザインの選択は記録しない（選択はこの画面の中だけの仮の表示）。表示の出し分けで、セキュリティ境界ではない
 */
export default function PortalApprovalsPage({ preview = false }: { preview?: boolean }) {
  // サイトマップ・デザインの承認は repository の範囲外（live では隠す。§14）なので DemoStore のまま
  const { state, dispatch } = useDemo();
  // デザイン案は案件ごと（ポータルは MINAMO COFFEE。0.29.5）
  const designCtx = useDesignContext();
  // 見本で表示する画面（0 = トップ、1 = 主要ページ。デザイン作成画面と同じ 2 画面。2026-11-19）
  // 要件定義書の全文を新しいタブで開く（ダウンロードと同じ HTML。中の文字列は esc 済み。0.39.5）
  const openRequirementsDoc = () => {
    const url = URL.createObjectURL(new Blob([buildRequirementsDocHtml(state)], { type: 'text/html;charset=utf-8' }));
    // 'noopener' を付けると戻り値が常に null になり開けたか分からないため、開いた後に opener を外す
    const win = window.open(url, '_blank');
    if (win) win.opener = null;
    else toast('新しいタブを開けませんでした。ブラウザのポップアップの設定をご確認ください（「要件定義書をダウンロード（PDF）」でも全文を見られます）', 'info');
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  // 全画面プレビュー（新しいタブ）の URL。basename つきにする（0.39.4）
  const { approvals } = useRepositories();
  const { data: req } = useCurrentRequirements();
  const toast = useToast();
  const write = useWrite();
  const navigate = useNavigate();
  const { hash } = useLocation();
  const projectRoutes = useProjectRoutes();
  // 説明用の表示でのデザインの仮の選択（保存しない）
  const [previewDesign, setPreviewDesign] = useState<DesignId | null>(null);
  const selectedDesign = preview ? (previewDesign ?? state.design.selected) : state.design.selected;
  // 出す案は A・B・C の 3 つ（2026-11-19 ユーザー指示）
  const portalVariants = offeredVariants(state.design.selected).map((v) => personalize(v, designCtx));
  // ページごとの AI 3 案の見本（スタジオの依頼した版と同じ。「デザインを作る」がオンのページ。NC-SO-7）
  const aiRows = useMemo(
    () => studioAiPageRows(sitemapCreated(state.sitemap) ? demoAfter(state.sitemap.after.nodes, state.sitemap.after.edges) : null, {}, []).filter((r) => r.target === 'on'),
    [state.sitemap],
  );
  const aiView = useMemo(() => demoManifestView(portalVariants, aiRows, 1), [portalVariants, aiRows]);
  const [aiPage, setAiPage] = useState<string | null>(null);
  const [aiDevice, setAiDevice] = useState<'phone' | 'pc'>('phone');
  const aiPageKey = aiView.pages.find((p) => p.pageKey === aiPage)?.pageKey ?? aiView.pages[0]?.pageKey ?? '';
  const aiPageInfo = aiView.pages.find((p) => p.pageKey === aiPageKey) ?? { pageKey: aiPageKey, label: '', path: '' };
  const aiRead = useMemo(() => demoVersionRead(portalVariants, designCtx, aiPageInfo), [portalVariants, designCtx, aiPageInfo]);
  const [confirm, setConfirm] = useState<Exclude<ApprovalKey, 'quality'> | null>(null);
  // 閉じるアニメーションの間も文言を残す（null にすると一瞬空になる）
  const lastConfirm = useRef<Exclude<ApprovalKey, 'quality'>>('requirements');
  if (confirm) lastConfirm.current = confirm;
  // 要件定義書の段階は repository の値から導く（B0 レビュー Minor。サイトマップ・デザイン・品質は DemoStore のまま）
  const steps = approvalSteps({ ...state, requirements: req });
  const byKey = Object.fromEntries(steps.map((s) => [s.key, s])) as Record<ApprovalKey, ApprovalStep>;
  const pending = pendingConfirmations(req);
  const proposal = useMemo(() => buildProposal(req.answers, req.competitors), [req.answers, req.competitors]);

  // ホームの「ご確認をお願いしたいこと」から #sitemap などで来たら、その項目までスクロール
  useEffect(() => {
    if (!hash) return;
    const t = window.setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' }), 60);
    return () => window.clearTimeout(t);
  }, [hash]);

  const approve = () => {
    if (!confirm) return;
    if (preview) {
      toast('説明用の表示のため、承認は記録されません', 'info');
      setConfirm(null);
      return;
    }
    if (confirm === 'requirements') void write(approvals.approveRequirements(req.projectId, 'client'), CONFIRM.requirements.done);
    else {
      if (confirm === 'sitemap') dispatch({ type: 'approveSitemap', by: 'client' });
      if (confirm === 'design') dispatch({ type: 'approveDesign', by: 'client' });
      if (confirm === 'schedule') dispatch({ type: 'approveSchedule', by: 'client' });
      if (confirm === 'build') dispatch({ type: 'approveBuild', by: 'client' });
      if (confirm === 'release') dispatch({ type: 'approveRelease', by: 'client' });
      toast(CONFIRM[confirm].done);
    }
    setConfirm(null);
  };

  const approveBtn = (key: Exclude<ApprovalKey, 'quality'>, disabled = false) => (
    <Button variant="contained" startIcon={<CheckCircle2 size={16} />} disabled={disabled} onClick={() => setConfirm(key)} sx={{ flexShrink: 0, alignSelf: { xs: 'stretch', sm: 'auto' } }}>
      承認する
    </Button>
  );

  return (
    <>
      {preview && (
        <Button component={RouterLink} to={projectRoutes.detail(currentProject(state).id)} size="small" startIcon={<ArrowLeft size={16} />} sx={{ mb: 2, ml: -1 }}>
          プロジェクト詳細
        </Button>
      )}
      {preview && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} role="note" sx={{ mb: 3, px: 2, py: 1.5, borderRadius: 3, bgcolor: tokens.color.infoSoft, color: tokens.color.infoInk }}>
          <Eye size={18} style={{ flexShrink: 0 }} aria-hidden />
          <Typography variant="body2" sx={{ flex: 1, color: 'inherit', fontWeight: 600 }}>
            お客様ポータルの画面を、説明用に表示しています。承認・デザインの選択をしても記録されません。
          </Typography>
        </Stack>
      )}
      <PageHeader
        eyebrow={preview ? 'お客様ポータル（説明用の表示）' : 'お客様ポータル'}
        icon={<ClipboardCheck size={15} />}
        title="確認・承認"
        description="制作の節目ごとに、内容をご確認のうえ承認をお願いします。承認した日時はアフロの管理画面にも記録されます。"
      />

      <Stack spacing={{ xs: 2, md: 2.5 }}>
        {/* 1. 要件定義書 */}
        <Reveal>
          {/* 準備中の中身はヒアリング前（デモの進め方の案内）だけ出す。AI 分析の後でもアフロが依頼するまでは出さない（2026-11-17 会議） */}
          <StepCard step={byKey.requirements} action={approveBtn('requirements', pending.length > 0)} keepWhenLocked={req.status === 'draft'}>
            {byKey.requirements.status === 'waiting' && pending.length > 0 && (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} role="status" sx={{ mb: 2, px: 1.5, py: 1, borderRadius: 2, bgcolor: tokens.color.warningSoft }}>
                <Typography variant="caption" sx={{ flex: 1, color: tokens.color.warningInk, fontWeight: 650 }}>
                  アフロが回答の内容を確認しています（{pending.length} 問）。確認が終わると承認できます。
                </Typography>
              </Stack>
            )}
            {req.status !== 'draft' && (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 2 }}>
                <Button size="small" variant="outlined" startIcon={<FileText size={15} />} endIcon={<ExternalLink size={14} />} onClick={openRequirementsDoc}>
                  全文を新しいタブで見る
                </Button>
                <Button size="small" variant="outlined" startIcon={<Download size={15} />} onClick={() => void downloadRequirementsDoc(state, toast)}>
                  要件定義書をダウンロード（PDF）
                </Button>
              </Stack>
            )}
            {req.status === 'draft' ? (
              <Typography variant="caption" component="p" sx={{ px: 1.5, py: 1, borderRadius: 2, bgcolor: tokens.color.bgSubtle }}>
                デモ: 管理者画面の「AI Studio」でヒアリングの内容を入力して AI 分析すると、ここに要件定義書が届きます。
              </Typography>
            ) : (
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '200px minmax(0,1fr)' }, gap: 2 }}>
                <Stack direction="row" spacing={2} useFlexGap sx={{ p: 2, borderRadius: 3, bgcolor: tokens.color.surfaceMuted, alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', rowGap: 0.5 }}>
                  <Typography variant="caption" sx={{ width: '100%', textAlign: 'center' }}>サイトスコア（デモ用の値）</Typography>
                  <Box sx={{ textAlign: 'center' }}>
                    <Typography variant="caption">現状</Typography>
                    <Typography sx={{ fontSize: 26, fontWeight: 750, color: tokens.color.muted }}>{proposal.currentScore}</Typography>
                  </Box>
                  <ArrowRight size={18} color={tokens.color.faint} />
                  <Box sx={{ textAlign: 'center' }}>
                    <Typography variant="caption">改善後の見込み</Typography>
                    <Typography sx={{ fontSize: 26, fontWeight: 750, color: AREA.color }}>{proposal.projectedScore}</Typography>
                  </Box>
                </Stack>
                <Stack component="ol" spacing={1} sx={{ m: 0, pl: 2.5 }}>
                  {proposal.points.slice(0, 4).map((pt) => (
                    <li key={pt.id}>
                      <Typography variant="body2" sx={{ fontWeight: 650 }}>{pt.title}</Typography>
                      <Typography variant="caption">{pt.impact}</Typography>
                    </li>
                  ))}
                </Stack>
              </Box>
            )}
          </StepCard>
        </Reveal>

        {/* 2. スケジュール（2026-11-17 ユーザー指示「各段階で最後に承認」） */}
        <Reveal delay={0.02}>
          <StepCard step={byKey.schedule} action={approveBtn('schedule')}>
            {state.schedule && <ScheduleDateCards schedule={state.schedule} />}
          </StepCard>
        </Reveal>

        {/* 3. サイトマップ */}
        <Reveal delay={0.04}>
          <SitemapApprovalSection step={byKey.sitemap} sitemap={state.sitemap} action={approveBtn('sitemap', !sitemapCreated(state.sitemap))} />
        </Reveal>

        {/* 4. トップデザイン */}
        <Reveal delay={0.08}>
          {/* ページごとの AI 3 案（本番と同じ部品。demo は固定の見本。NC-SO-7）。案はページをまたいで同じ記号 A・B・C。全ページまとめて承認 */}
          <PortalAiDesignSection
            step={byKey.design}
            action={approveBtn('design', !selectedDesign)}
            view={aiView}
            pageKey={aiPageKey}
            onPage={setAiPage}
            device={aiDevice}
            onDevice={setAiDevice}
            read={{ loading: false, read: aiRead }}
            selected={selectedDesign}
            locked={!!state.design.approvedAt}
            allRead="ok"
            onSelect={(id) => { if (preview) setPreviewDesign(id); else dispatch({ type: 'selectDesign', id }); }}
            // 依頼中・承認済みの間だけ（live の Rules と同じ。下書きの間は出さない）
            memos={state.design.approvedAt || state.approvalRequests?.design ? state.design.memos : undefined}
          />
        </Reveal>

        {/* 5. 制作の完了（2026-11-17） */}
        <Reveal delay={0.11}>
          <StepCard step={byKey.build} action={approveBtn('build')}>
            <Typography variant="body2" color="text.secondary">
              全ページの制作が{state.design.buildCompletedAt ? `${formatDate(state.design.buildCompletedAt)}に` : ''}完了しました。採用したデザインで仕上げたページをご確認ください。承認すると、公開前の品質チェック（納品検収）に進みます。
            </Typography>
          </StepCard>
        </Reveal>

        {/* 6. 品質チェック */}
        <Reveal delay={0.12}>
          <StepCard
            step={byKey.quality}
            action={<Button variant="contained" endIcon={<ArrowRight size={16} />} onClick={() => (preview ? toast('説明用の表示では、品質チェックの画面は開けません（お客様ポータルで開きます）', 'info') : navigate('/portal/quality'))} sx={{ flexShrink: 0, alignSelf: { xs: 'stretch', sm: 'auto' } }}>チェックする</Button>}
          >
            {byKey.quality.progress && (
              <Box>
                <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.75 }}>
                  <Typography variant="caption">お客様の確認</Typography>
                  <Typography variant="caption" sx={{ fontVariantNumeric: 'tabular-nums', fontWeight: 650 }}>{byKey.quality.progress.done} / {byKey.quality.progress.total}</Typography>
                </Stack>
                <Box sx={{ height: 8, borderRadius: 4, bgcolor: tokens.color.bgSubtle, overflow: 'hidden' }}>
                  <Box sx={{ height: '100%', width: `${(byKey.quality.progress.done / byKey.quality.progress.total) * 100}%`, bgcolor: AREA.color, transition: 'width .3s' }} />
                </Box>
              </Box>
            )}
          </StepCard>
        </Reveal>

        {/* 7. 公開（リリース。2026-11-17） */}
        <Reveal delay={0.14}>
          <StepCard step={byKey.release} action={approveBtn('release')}>
            <Typography variant="body2" color="text.secondary">
              公開予定日: {state.schedule ? formatDate(ymdToIso(state.schedule.releaseDate) ?? undefined) : '未定'}。承認すると、アフロがサイトを公開します。
            </Typography>
          </StepCard>
        </Reveal>

        {/* 公開後のページ・お知らせの更新の承認（2026-11-18 ユーザー指示「お客様、公開承認は確認・承認の中」。メニューから外し、ここから開く）。サイトの公開後だけ出す */}
        {!preview && isSiteLive(currentProject(state).stage) && (() => {
          const waiting = state.pages.filter((x) => x.status === 'review').length;
          return (
            <Reveal delay={0.16}>
              <Surface>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography variant="h3" component="h2">ページ・お知らせの公開承認</Typography>
                      {waiting > 0 && <StatusPill tone="warning">承認待ち {waiting} 件</StatusPill>}
                    </Stack>
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                      {waiting > 0 ? 'アフロから公開の承認を依頼された更新があります。変更前と変更後を見比べて、承認するか差し戻してください。' : 'いま承認をお願いしている更新はありません。'}
                    </Typography>
                  </Box>
                  <Button variant={waiting > 0 ? 'contained' : 'outlined'} endIcon={<ArrowRight size={16} />} onClick={() => navigate('/portal/publish')} sx={{ flexShrink: 0, alignSelf: { xs: 'stretch', sm: 'auto' } }}>公開承認を開く</Button>
                </Stack>
              </Surface>
            </Reveal>
          );
        })()}
      </Stack>

      <ConfirmDialog
        open={!!confirm}
        title={CONFIRM[lastConfirm.current].title}
        body={CONFIRM[lastConfirm.current].body}
        onClose={() => setConfirm(null)}
        onConfirm={approve}
      />
    </>
  );
}
