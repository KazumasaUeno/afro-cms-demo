import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom';
import { RouteErrorPage } from '@/components/layout/RouteErrorPage';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { ROLE_HOME, useLiveSession, type LiveRole } from './session';
import { LiveShell } from './LiveShell';
import LiveLoginPage from './pages/LiveLoginPage';

// 重い画面（Tiptap 等を含むヒアリング）は遅延読み込み
const ProjectsListPage = lazy(() => import('./pages/ProjectsListPage'));
const NewProjectPage = lazy(() => import('./pages/LiveNewProjectPage'));
const ProjectDetailPage = lazy(() => import('./pages/LiveProjectDetailPage'));
const PortalApprovalPage = lazy(() => import('./pages/PortalApprovalPage'));
const LiveUsersPage = lazy(() => import('./pages/LiveUsersPage'));
const LiveDashboardPage = lazy(() => import('./pages/LiveDashboardPage'));
const LiveTasksPage = lazy(() => import('./pages/LiveTasksPage'));
const LiveConsultPage = lazy(() => import('./pages/LiveConsultPage'));
const HearingGate = lazy(() => import('./pages/HearingGate'));
const RequirementsPage = lazy(() => import('@/features/requirements/RequirementsPage'));
const HearingAnswersPage = lazy(() => import('@/features/requirements/HearingAnswersPage'));
const LiveRequirementsPage = lazy(() => import('./pages/LiveRequirementsPage'));
const LiveSchedulePage = lazy(() => import('./pages/LiveSchedulePage'));
const LivePortalSchedulePage = lazy(() => import('./pages/LivePortalSchedulePage'));
const LiveSitemapPage = lazy(() => import('./pages/LiveSitemapPage'));
const LiveDesignStudioPage = lazy(() => import('./pages/LiveDesignStudioPage'));
const LiveDesignRequirementsPage = lazy(() => import('./pages/LiveDesignRequirementsPage'));
const LiveDesignPreviewPage = lazy(() => import('./pages/LiveDesignPreviewPage'));
// 段階 5〜8（W2-Q。品質チェック・制作の完了）。CMS・分析は固定名の薄いモジュール（統合のときに親が実画面へ向け直す）
const LiveQualityPage = lazy(() => import('./pages/LiveQualityPage'));
const LivePortalQualityPage = lazy(() => import('./pages/LivePortalQualityPage'));
const LiveBuildPage = lazy(() => import('./pages/LiveBuildPage'));
const LiveCmsPage = lazy(() => import('./pages/LiveCmsPage'));
const LivePublishApprovalsPage = lazy(() => import('./pages/LivePublishApprovalsPage'));
const LiveInsightsPage = lazy(() => import('./pages/LiveInsightsPage'));
const LiveAiSeoPage = lazy(() => import('./pages/LiveAiSeoPage'));
// リリース（読み取り専用。公開の承認は持たない。2026-12-15）
const LiveReleasePage = lazy(() => import('./pages/LiveReleasePage'));
const LivePortalReportsPage = lazy(() => import('./pages/LivePortalReportsPage'));
// 営業プレゼンモード（2026-12-01 ユーザー指示「管理者画面にプレゼンボタンを追加して、内容も一旦一緒で」）。demo と同じ画面・同じ見本データ。全画面（LiveShell の枠を出さない）
const LivePrivacyPage = lazy(() => import('./pages/LivePrivacyPage'));
const PresentPage = lazy(() => import('@/features/present/PresentPage'));
// ライブ提案（PRESENT_LIVE_PLAN U6。URL → ヒアリング → Stitch 3 案 → Before/After → PDF → 削除。admin だけ。callable 側も admin を検査する）
const LivePresentPage = lazy(() => import('@/features/present/live/LivePresentPage'));

/** その役割の画面だけを開く（表示の出し分け。権限の実体は Firestore Rules） */
function RoleRoute({ roles, children }: { roles: LiveRole[]; children: ReactNode }) {
  const { account } = useLiveSession();
  if (!roles.includes(account.role)) return <Navigate to={ROLE_HOME[account.role]} replace />;
  return <Suspense fallback={<RouteLoader />}>{children}</Suspense>;
}

function RoleHome() {
  return <Navigate to={ROLE_HOME[useLiveSession().account.role]} replace />;
}

const admin: LiveRole[] = ['admin'];
const dev: LiveRole[] = ['developer'];
const client: LiveRole[] = ['client'];
const everyone: LiveRole[] = ['admin', 'developer', 'client'];

/**
 * live のルーティング（BACKEND_FIREBASE §14: 範囲内の画面だけ。サイトマップは /site・/dev/sitemap（LIVE_SITEMAP_IMPL_PLAN）。デザインは /ai-studio/design(/requirements)・/dev/design(/requirements)（LIVE_DESIGN_IMPL_PLAN U3b）・/design-preview（INT）。営業プレゼンは /present（admin。demo と同じ見本。2026-12-01）。品質・CMS・分析・設定等は出さない）。
 * ヒアリングは管理者（/ai-studio。2026-11-26 から開発者と同じ操作）と開発者（/dev/hearing）。要件定義（AI 下書き）は /ai-studio/requirements・/dev/requirements（0.49.1）
 */
const router = createBrowserRouter([{
  // 画面のエラーは英語の標準画面でなく RouteErrorPage へ（更新後の読み込み失敗は 1 回だけ自動で再読み込み。2026-12-11）
  errorElement: <RouteErrorPage />,
  children: [
  { path: '/login', element: <LiveLoginPage /> },
  { path: '/dev/login', element: <LiveLoginPage /> },
  { path: '/portal/login', element: <LiveLoginPage /> },
  {
    path: '/',
    element: <LiveShell />,
    children: [
      { index: true, element: <RoleHome /> },
      // ダッシュボード（LIVE_DASHBOARD_TASKS_CONSULT U1。管理者は全案件、開発者は担当案件）。メニューと最初の画面は U4（liveNav.ts・session.ts ROLE_HOME）
      { path: 'dashboard', element: <RoleRoute roles={admin}><LiveDashboardPage /></RoleRoute> },
      // 構築タスク（LIVE_DASHBOARD_TASKS_CONSULT U2。管理者は全案件・開発者は担当案件で追加・状態変更。お客様は開けない）。メニューは U4（liveNav.ts）
      { path: 'tasks', element: <RoleRoute roles={admin}><LiveTasksPage /></RoleRoute> },
      // 相談（LIVE_DASHBOARD_TASKS_CONSULT U3。管理者は全案件・開発者は担当案件で返信、お客様は自分の案件で送る）。メニューは U4（liveNav.ts）
      { path: 'chat', element: <RoleRoute roles={admin}><LiveConsultPage /></RoleRoute> },
      { path: 'projects', element: <RoleRoute roles={admin}><ProjectsListPage /></RoleRoute> },
      // 管理者のプロジェクト作成（2026-11-25 ユーザー決定「管理者もプロジェクトを作れるように」。画面は開発者と同じ）
      { path: 'projects/new', element: <RoleRoute roles={admin}><NewProjectPage /></RoleRoute> },
      { path: 'projects/:projectId', element: <RoleRoute roles={admin}><ProjectDetailPage /></RoleRoute> },
      { path: 'ai-studio', element: <RoleRoute roles={admin}><HearingGate><RequirementsPage /></HearingGate></RoleRoute> },
      { path: 'ai-studio/hearing', element: <RoleRoute roles={admin}><HearingGate><HearingAnswersPage /></HearingGate></RoleRoute> },
      // 要件定義（0.49.1。ヒアリングの「要件定義へ進む」の行き先。AI 下書き）
      { path: 'ai-studio/requirements', element: <RoleRoute roles={admin}><HearingGate><LiveRequirementsPage /></HearingGate></RoleRoute> },
      // スケジュール（LIVE_SCHEDULE_PLAN U3-b・L-20。案件詳細から入る。上部のナビ項目は足さない。選んでいる案件は HearingGate）
      { path: 'schedule', element: <RoleRoute roles={admin}><HearingGate><LiveSchedulePage /></HearingGate></RoleRoute> },
      // サイトマップ（LIVE_SITEMAP_IMPL_PLAN INT。案件詳細・制作フローのナビから入る。上部のナビ項目は足さない。選んでいる案件は HearingGate）
      { path: 'site', element: <RoleRoute roles={admin}><HearingGate><LiveSitemapPage /></HearingGate></RoleRoute> },
      // デザイン（LIVE_DESIGN_IMPL_PLAN U3b。案件詳細・制作フローのナビから入る。上部のナビ項目は足さない。選んでいる案件は HearingGate）
      { path: 'ai-studio/design', element: <RoleRoute roles={admin}><HearingGate><LiveDesignStudioPage /></HearingGate></RoleRoute> },
      { path: 'ai-studio/design/requirements', element: <RoleRoute roles={admin}><HearingGate><LiveDesignRequirementsPage /></HearingGate></RoleRoute> },
      // 品質チェック（段階 6）・CMS（段階 7）・分析（段階 8）。選んでいる案件は HearingGate。上部のナビ項目は足さない（案件詳細から入る。開いている間は「プロジェクト」が選択中）
      { path: 'quality', element: <RoleRoute roles={admin}><HearingGate><LiveQualityPage /></HearingGate></RoleRoute> },
      { path: 'cms', element: <RoleRoute roles={admin}><HearingGate><LiveCmsPage kind="page" /></HearingGate></RoleRoute> },
      { path: 'cms/news', element: <RoleRoute roles={admin}><HearingGate><LiveCmsPage kind="news" /></HearingGate></RoleRoute> },
      { path: 'insights', element: <RoleRoute roles={admin}><HearingGate><LiveInsightsPage /></HearingGate></RoleRoute> },
      // リリース（2026-12-15。見るだけ。公開の承認は無い）
      { path: 'release', element: <RoleRoute roles={admin}><HearingGate><LiveReleasePage /></HearingGate></RoleRoute> },
      // AI SEO（2026-12-11。見た目だけのモック。運用の段階のボタンから開く）
      { path: 'seo', element: <RoleRoute roles={admin}><HearingGate><LiveAiSeoPage /></HearingGate></RoleRoute> },
      { path: 'users', element: <RoleRoute roles={admin}><LiveUsersPage /></RoleRoute> },
      // プライバシーポリシー（2026-12-21。ログインした人だけ＝LiveShell の認証の内側。役割ごとの URL は liveNav.ts PRIVACY_PATH）
      { path: 'privacy', element: <RoleRoute roles={admin}><LivePrivacyPage /></RoleRoute> },
      { path: 'dev/privacy', element: <RoleRoute roles={dev}><LivePrivacyPage /></RoleRoute> },
      { path: 'portal/privacy', element: <RoleRoute roles={client}><LivePrivacyPage /></RoleRoute> },
      { path: 'present', element: <RoleRoute roles={admin}><PresentPage /></RoleRoute> },
      { path: 'present/live', element: <RoleRoute roles={admin}><LivePresentPage /></RoleRoute> },
      { path: 'dev', element: <RoleRoute roles={dev}><LiveDashboardPage /></RoleRoute> },
      { path: 'dev/tasks', element: <RoleRoute roles={dev}><LiveTasksPage /></RoleRoute> },
      { path: 'dev/chat', element: <RoleRoute roles={dev}><LiveConsultPage /></RoleRoute> },
      { path: 'dev/projects', element: <RoleRoute roles={dev}><ProjectsListPage /></RoleRoute> },
      { path: 'dev/projects/new', element: <RoleRoute roles={dev}><NewProjectPage /></RoleRoute> },
      { path: 'dev/projects/:projectId', element: <RoleRoute roles={dev}><ProjectDetailPage /></RoleRoute> },
      { path: 'dev/hearing', element: <RoleRoute roles={dev}><HearingGate><RequirementsPage /></HearingGate></RoleRoute> },
      { path: 'dev/hearing/answers', element: <RoleRoute roles={dev}><HearingGate><HearingAnswersPage /></HearingGate></RoleRoute> },
      { path: 'dev/requirements', element: <RoleRoute roles={dev}><HearingGate><LiveRequirementsPage /></HearingGate></RoleRoute> },
      { path: 'dev/schedule', element: <RoleRoute roles={dev}><HearingGate><LiveSchedulePage /></HearingGate></RoleRoute> },
      { path: 'dev/sitemap', element: <RoleRoute roles={dev}><HearingGate><LiveSitemapPage /></HearingGate></RoleRoute> },
      { path: 'dev/design', element: <RoleRoute roles={dev}><HearingGate><LiveDesignStudioPage /></HearingGate></RoleRoute> },
      { path: 'dev/design/requirements', element: <RoleRoute roles={dev}><HearingGate><LiveDesignRequirementsPage /></HearingGate></RoleRoute> },
      { path: 'dev/quality', element: <RoleRoute roles={dev}><HearingGate><LiveQualityPage /></HearingGate></RoleRoute> },
      { path: 'dev/cms', element: <RoleRoute roles={dev}><HearingGate><LiveCmsPage kind="page" /></HearingGate></RoleRoute> },
      { path: 'dev/news', element: <RoleRoute roles={dev}><HearingGate><LiveCmsPage kind="news" /></HearingGate></RoleRoute> },
      { path: 'dev/insights', element: <RoleRoute roles={dev}><HearingGate><LiveInsightsPage /></HearingGate></RoleRoute> },
      { path: 'dev/release', element: <RoleRoute roles={dev}><HearingGate><LiveReleasePage /></HearingGate></RoleRoute> },
      { path: 'dev/seo', element: <RoleRoute roles={dev}><HearingGate><LiveAiSeoPage /></HearingGate></RoleRoute> },
      { path: 'portal/approvals', element: <RoleRoute roles={client}><PortalApprovalPage /></RoleRoute> },
      { path: 'portal/schedule', element: <RoleRoute roles={client}><LivePortalSchedulePage /></RoleRoute> },
      // お客様: 制作の完了の承認・品質確認・公開の承認・レポート（確認・承認の中から開く。レポートはナビに出す）
      { path: 'portal/build', element: <RoleRoute roles={client}><LiveBuildPage /></RoleRoute> },
      { path: 'portal/quality', element: <RoleRoute roles={client}><LivePortalQualityPage /></RoleRoute> },
      { path: 'portal/pages', element: <RoleRoute roles={client}><LiveCmsPage kind="page" /></RoleRoute> },
      { path: 'portal/news', element: <RoleRoute roles={client}><LiveCmsPage kind="news" /></RoleRoute> },
      { path: 'portal/publish', element: <RoleRoute roles={client}><LivePublishApprovalsPage /></RoleRoute> },
      { path: 'portal/reports', element: <RoleRoute roles={client}><LivePortalReportsPage /></RoleRoute> },
      { path: 'portal/chat', element: <RoleRoute roles={client}><LiveConsultPage /></RoleRoute> },
      // デザイン案の全画面プレビュー（LIVE_DESIGN_IMPL_PLAN U4・INT。ログインが要る。お客様は自分の案件だけ＝previewProjectToRead。読める版の実体は Rules）
      { path: 'design-preview', element: <RoleRoute roles={everyone}><LiveDesignPreviewPage /></RoleRoute> },
      { path: '*', element: <RoleHome /> },
    ],
  },
]}], {
  basename: import.meta.env.BASE_URL.replace(/\/$/, '') || '/',
});


export default function LiveApp() {
  return <RouterProvider router={router} />;
}
