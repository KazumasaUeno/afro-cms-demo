import { Button, Stack, Typography } from '@mui/material';
import { ListTodo, PenLine, ShieldCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { BuildFlowNav } from '@/components/layout/BuildFlowNav';
import { BUILD_PAGES, offeredVariants } from '@/data/designs';
import { currentProject, useDemo } from '@/store/DemoStore';
import { useToast } from '@/hooks/useToast';
import { tokens } from '@/theme/tokens';
import { DeviceFrame } from './DeviceFrame';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { RequestApprovalButton } from '@/features/portal/RequestApprovalButton';
import { useQualityDevBy } from '@/features/quality/useQualityDevBy';
import { designBlockers, designReady } from './designReq';
import { personalize, useDesignContext } from './designContext';
import { DesignStudioView } from './DesignStudioView';
import { useDemoPins } from './useDemoPins';

// 営業プレゼンのプチ要件定義（PetitResult）が使う（本体は View へ移した。U3a）
export { DeviceToggle } from './DesignStudioView';

/**
 * デザインスタジオ（demo の入れ物。画面は DesignStudioView。LIVE_DESIGN U3a）。管理者画面（/ai-studio/design）と開発者画面（/dev/design。0.26.0）で同じ画面。
 * 採用・承認はお客様ポータルだけ（管理者・開発者には採用待ちの表示。2026-11-12）。開発者画面では全ページ構築、CMS・品質チェックへの移動も出さず、
 * 案を選んでも見るだけ（お客様がポータルで選んだ案を変えない）。表示の出し分けだけで、実体はルール
 */
export default function DesignStudioPage({ pinsOff = false }: { pinsOff?: boolean } = {}) {
  const { state, dispatch } = useDemo();
  const { dev, detail: detailRoute, quality: qualityRoute, cms: cmsRoute, designRequirements: designReqRoute, sitemap: sitemapRoute } = useProjectRoutes();
  const navigate = useNavigate();
  const toast = useToast();
  const design = state.design;
  const locked = !!design.approvedAt;
  // 案は案件ごと（ヒアリング・要件定義書・サイトマップ・デザイン要件定義から。0.29.5）
  const ctx = useDesignContext();
  // 出す案は A・B・C の 3 つ（2026-11-19 ユーザー指示）
  const variants = offeredVariants(design.selected).map((v) => personalize(v, ctx));
  const selectedVariant = variants.find((v) => v.id === design.selected);
  // サイトマップのお客様承認と、デザイン要件定義（0.28.0）の必須の質問がそろうまでは案を出さず、足りないものへ案内する（採用済みの保存データはそのまま出す）
  const sitemapOk = !!state.sitemap.approvedAt || locked;
  const reqOk = designReady(state);
  // 開発者画面で操作した人（全ページの構築の承認履歴に残す。2026-11-17）
  const devBy = useQualityDevBy();
  // ピン（demo は版 1・アフロ側。管理者・開発者の画面とも同じ。pinsOff は出力の比較テスト用で、ピンの道具を出さない）
  const pinBinding = useDemoPins({ side: 'afro', ctx });

  return (
    <DesignStudioView
      // 開発者画面の /dev/design はメニュー項目「デザイン」の画面なので戻る導線を出さない（2026-11-16）
      backTo={dev ? undefined : detailRoute(currentProject(state).id)}
      nav={<BuildFlowNav />}
      ctx={ctx}
      variants={variants}
      selected={design.selected}
      approvedAt={design.approvedAt}
      sitemapOk={sitemapOk}
      sitemapApproved={!!state.sitemap.approvedAt}
      reqOk={reqOk}
      missing={designBlockers(design.answers).length}
      requestAction={<RequestApprovalButton approvalKey="design" blockedReason={reqOk ? undefined : 'デザイン要件定義の必須（A）の質問に答えると依頼できます'} />}
      approvedAction={dev ? <Typography variant="body2" color="text.secondary" role="status">全ページ構築は管理者画面で行います</Typography> : undefined}
      build={{
        pageCount: BUILD_PAGES.length,
        completedAt: design.buildCompletedAt,
        accent: selectedVariant?.palette[2] ?? tokens.color.primary,
        onStart: () => dispatch({ type: 'startBuild' }),
        onDone: () => { dispatch({ type: 'completeBuild', devBy }); toast('全ページを構築しました', 'ai'); },
        // 行き先はいまのエリアの中（開発者画面は /dev/tasks・/dev/quality。0.27.0）
        doneActions: (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            {dev ? (
              <Button variant="outlined" startIcon={<ListTodo size={16} />} onClick={() => navigate('/dev/tasks')}>構築タスクへ</Button>
            ) : (
              <Button variant="outlined" startIcon={<PenLine size={16} />} onClick={() => navigate(cmsRoute)}>CMSで編集</Button>
            )}
            <Button variant="contained" startIcon={<ShieldCheck size={16} />} onClick={() => navigate(qualityRoute)}>品質チェックへ</Button>
          </Stack>
        ),
      }}
      onOpenRequirements={() => navigate(designReqRoute)}
      onOpenSitemap={() => navigate(sitemapRoute)}
      // メモは承認の後も書ける（保存は即時。demo は通信しない）
      memo={{ notes: design.memos ?? {}, editSeq: 0, canEdit: true, onSave: async (id, text) => { dispatch({ type: 'setDesignMemo', id, text }); } }}
      frame={(p) => <DeviceFrame {...p} />}
      {...(pinsOff ? {} : { pins: pinBinding.binding, pinsSeenKey: pinBinding.seenKey })}
    />
  );
}
