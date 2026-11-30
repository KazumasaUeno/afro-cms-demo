import { Box, ButtonBase, Stack, Typography } from '@mui/material';
import { CheckCircle2, Circle, ClipboardList, LayoutTemplate, Network } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import { tokens } from '@/theme/tokens';
import { useProjectRoutes, type ProjectRoutes } from '@/features/projects/projectRoutes';
import { useHearingRoutes } from '@/features/requirements/hearingRoutes';

/**
 * 各段階が済んだか（demo は DemoStore、live は Firestore の要約から入れる）。
 * designRequirements はデザイン要件定義の必須（A）がそろったか（demo は designReady、live は designReqDone）
 */
export interface BuildFlowDone { sitemap: boolean; designRequirements: boolean; design: boolean }

/** 段の並び（行き先・表示名・印の読み上げ）。テストで並びを確かめられるよう純関数にする */
export function buildFlowSteps(routes: Pick<ProjectRoutes, 'sitemap' | 'designRequirements' | 'design'>) {
  return [
    { key: 'sitemap', to: routes.sitemap, label: 'サイトマップ', short: 'サイトマップ', icon: Network, doneLabel: '承認済み', todoLabel: '未承認' },
    { key: 'designRequirements', to: routes.designRequirements, label: 'デザイン要件定義', short: 'デザイン要件', icon: ClipboardList, doneLabel: '必須の回答済み', todoLabel: '必須の回答が未入力' },
    { key: 'design', to: routes.design, label: 'デザイン構築', short: '構築', icon: LayoutTemplate, doneLabel: '承認済み', todoLabel: '未承認' },
  ] as const satisfies readonly { key: keyof BuildFlowDone; to: string; label: string; short: string; icon: unknown; doneLabel: string; todoLabel: string }[];
}

/**
 * 「サイトマップ → デザイン要件定義 → デザイン構築」の制作フロー（2026-11-30 ユーザー指示。要件定義・スケジュールはそれぞれの段階の画面から開くので、ここには出さない）。
 * 見た目だけ（DemoStore を読まない。LIVE_SITEMAP_IMPL_PLAN P-13）。
 * demo は BuildFlowNav（DemoStore の入れ物）、live はここを直接使う。
 * 制作の各画面（サイトマップ・デザイン要件定義・デザインスタジオ）の上部に置き、どこまで済んだかを示す。
 * 行き先はいまのエリアの中（管理者画面 /ai-studio・/site・/ai-studio/design、開発者画面 /dev/hearing・/dev/sitemap・/dev/design。0.26.0）。
 * designAvailable: false（live。デザインの画面がまだ無い。P-10）のとき、デザインの段は未到達と同じ見た目で押せない（段を隠さない＝番号と並びを demo と同じに保つ）
 */
export function BuildFlowNavView({ done, designAvailable = true }: { done: BuildFlowDone; designAvailable?: boolean }) {
  const { pathname } = useLocation();
  const routes = useProjectRoutes();
  const hearing = useHearingRoutes();
  // 要件定義の段階（ヒアリングの入力・回答）では、サイトマップ・デザインの段階ナビを出さない（2026-11-10 決定）
  if (pathname === hearing.input || pathname === hearing.answers) return null;
  const steps = buildFlowSteps(routes).map((s) => ({ ...s, done: done[s.key] }));
  return (
    <Box
      component="nav"
      aria-label="制作フロー"
      sx={{ display: 'inline-flex', p: 0.5, gap: 0.5, mb: 3, borderRadius: '14px', bgcolor: tokens.color.bgSubtle, maxWidth: '100%', overflowX: 'auto' }}
    >
      {steps.map((s, i) => {
        const active = pathname === s.to;
        const Icon = s.icon;
        const sx = {
          gap: { xs: 0.75, sm: 1 }, px: { xs: 1, sm: 1.5 }, height: { xs: 44, md: 36 }, borderRadius: '10px', whiteSpace: 'nowrap', flexShrink: 0,
          bgcolor: active ? tokens.color.surface : 'transparent', boxShadow: active ? tokens.shadow.sm : 'none',
          color: active ? tokens.color.ink : tokens.color.muted, '&:hover': { color: tokens.color.ink },
        } as const;
        const inner = (
          <>
            <Typography component="span" sx={{ fontSize: 12, fontWeight: 700, color: tokens.color.muted }}>{i + 1}</Typography>
            <Box component="span" sx={{ display: { xs: 'none', sm: 'flex' } }}><Icon size={16} /></Box>
            <Typography component="span" sx={{ fontSize: 13, fontWeight: 600, display: { xs: 'none', sm: 'inline' } }}>{s.label}</Typography>
            <Typography component="span" sx={{ fontSize: 13, fontWeight: 600, display: { xs: 'inline', sm: 'none' } }}>{s.short}</Typography>
            <Stack component="span" sx={{ color: s.done ? tokens.color.success : tokens.color.borderStrong }} aria-label={s.done ? s.doneLabel : s.todoLabel}>
              {s.done ? <CheckCircle2 size={15} /> : <Circle size={15} />}
            </Stack>
          </>
        );
        if (!designAvailable && s.to === routes.design) {
          // live: デザインの画面がまだ無い（リンクにしない。押せない段として未到達と同じ見た目）
          return (
            <ButtonBase key={s.to} component="span" disabled aria-disabled title="デザインの段階は準備中です" sx={sx}>
              {inner}
            </ButtonBase>
          );
        }
        return (
          <ButtonBase
            key={s.to}
            component={NavLink}
            to={s.to}
            // デザイン構築（/…/design）の配下にデザイン要件定義（/…/design/requirements）があるので、どの段も完全一致だけで選択中にする
            end
            aria-current={active ? 'page' : undefined}
            sx={sx}
          >
            {inner}
          </ButtonBase>
        );
      })}
    </Box>
  );
}
