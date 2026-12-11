import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from 'react-router-dom';
import { RouteErrorPage } from '@/components/layout/RouteErrorPage';
import { AppShell } from '@/components/layout/AppShell';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { AreaGuard } from '@/components/layout/AreaGuard';
import { SIGNAGE_PAUSED } from '@/components/layout/nav';
import HomePage from '@/features/home/HomePage';
import LoginPage from '@/features/auth/LoginPage';

// 重いライブラリ（React Flow / Tiptap / Recharts / GSAP）を使う画面は遅延読み込み
const ProjectsPage = lazy(() => import('@/features/projects/ProjectsPage'));
const NewProjectPage = lazy(() => import('@/features/projects/NewProjectPage'));
const ProjectDetailPage = lazy(() => import('@/features/projects/ProjectDetailPage'));
const RequirementsPage = lazy(() => import('@/features/requirements/RequirementsPage'));
const HearingAnswersPage = lazy(() => import('@/features/requirements/HearingAnswersPage'));
const RequirementsDocPage = lazy(() => import('@/features/requirements/RequirementsDocPage'));
const DesignStudioPage = lazy(() => import('@/features/design/DesignStudioPage'));
const DesignRequirementsPage = lazy(() => import('@/features/design/DesignRequirementsPage'));
// 制作〜公開のスケジュール（2026-11-17 会議）
const SchedulePage = lazy(() => import('@/features/schedule/SchedulePage'));
const SitemapPage = lazy(() => import('@/features/sitemap/SitemapPage'));
const QualityPage = lazy(() => import('@/features/quality/QualityPage'));
const CmsEditorPage = lazy(() => import('@/features/cms/CmsEditorPage'));
const InsightsPage = lazy(() => import('@/features/insights/InsightsPage'));
const SettingsPage = lazy(() => import('@/features/settings/SettingsPage'));
const UsersPage = lazy(() => import('@/features/users/UsersPage'));
// 素材ドライブ（0.36.0）・フォーム管理（0.37.0）
const AssetDrivePage = lazy(() => import('@/features/assets/AssetDrivePage'));
const FormsPage = lazy(() => import('@/features/forms/FormsPage'));
// 担当者への相談チャット（0.38.0）
const ChatPage = lazy(() => import('@/features/chat/ChatPage'));
// お客様ポータル・開発者画面
const PublishApprovalsPage = lazy(() => import('@/features/portal/PublishApprovalsPage'));
const DevDashboardPage = lazy(() => import('@/features/dev/DevDashboardPage'));
const DevTasksPage = lazy(() => import('@/features/dev/DevTasksPage'));
const DevDeploysPage = lazy(() => import('@/features/dev/DevDeploysPage'));
const PortalHomePage = lazy(() => import('@/features/portal/PortalHomePage'));
const PortalApprovalsPage = lazy(() => import('@/features/portal/PortalApprovalsPage'));
const PortalQualityPage = lazy(() => import('@/features/portal/PortalQualityPage'));
const PortalReportsPage = lazy(() => import('@/features/portal/PortalReportsPage'));
const PortalSignagePage = lazy(() => import('@/features/portal/PortalSignagePage'));
const PortalSchedulePage = lazy(() => import('@/features/portal/PortalSchedulePage'));
const PresentPage = lazy(() => import('@/features/present/PresentPage'));
const PetitPage = lazy(() => import('@/features/present/PetitPage'));
const DesignPreviewPage = lazy(() => import('@/features/design/DesignPreviewPage'));
// リリース（公開）の画面（2026-11-18）
const ReleasePage = lazy(() => import('@/features/release/ReleasePage'));
const AiSeoPage = lazy(() => import('@/features/seo/AiSeoPage'));

/** 旧 CMS画面の URL（0.4.0）はポータルのページ編集へ。?page= / ?new= はそのまま引き継ぐ */
function LegacyCmsRedirect() {
  const { search } = useLocation();
  return <Navigate to={`/portal/pages${search}`} replace />;
}

const router = createBrowserRouter([{
  // 画面のエラーは英語の標準画面でなく RouteErrorPage へ（更新後の読み込み失敗は 1 回だけ自動で再読み込み。2026-12-11）
  errorElement: <RouteErrorPage />,
  children: [
  // エリアごとのログイン画面（AppShell の外。デモのため実際の認証は行わない）
  { path: '/login', element: <LoginPage area="admin" /> },
  { path: '/dev/login', element: <LoginPage area="dev" /> },
  { path: '/portal/login', element: <LoginPage area="portal" /> },
  // 旧 CMS画面の URL（0.4.0）はポータルのページ編集へ（転送先でポータルのログインを確認する）
  { path: '/cms/*', element: <LegacyCmsRedirect /> },
  {
    path: '/',
    // 未ログインのエリアはそのエリアのログイン画面へ（?next= で戻り先を渡す）
    element: <AreaGuard><AppShell /></AreaGuard>,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'projects', element: <ProjectsPage /> },
      { path: 'projects/new', element: <NewProjectPage /> },
      { path: 'projects/:projectId', element: <ProjectDetailPage /> },
      { path: 'ai-studio', element: <RequirementsPage /> },
      { path: 'ai-studio/hearing', element: <HearingAnswersPage /> },
      // 要件定義書（0.28.0）。AI 分析の前は「まだ作成されていません」、分析後は要件定義書。プロジェクト詳細の「AI要件定義を開く」の行き先
      { path: 'ai-studio/requirements', element: <RequirementsDocPage /> },
      { path: 'ai-studio/design', element: <DesignStudioPage /> },
      // デザイン要件定義（0.28.0）。サイトマップの承認の後、デザイン案を作る前に聞く 6 問
      { path: 'ai-studio/design/requirements', element: <DesignRequirementsPage /> },
      // スケジュール（2026-11-17 会議）。管理者画面は見るだけ、入力は開発者画面の /dev/schedule
      { path: 'schedule', element: <SchedulePage /> },
      { path: 'site', element: <SitemapPage /> },
      { path: 'quality', element: <QualityPage /> },
      { path: 'release', element: <ReleasePage /> },
      // 管理者画面（アフロ社内）は従来どおりルート直下。お客様ポータルは /portal、開発者画面は /dev 配下
      { path: 'portal/pages', element: <CmsEditorPage kind="page" /> },
      // お知らせはページと別の画面（2026-11-18 ユーザー指示「ページとお知らせを別物に」）
      { path: 'portal/news', element: <CmsEditorPage kind="news" /> },
      { path: 'portal/publish', element: <PublishApprovalsPage /> },
      { path: 'dev', element: <DevDashboardPage /> },
      // 開発者画面のプロジェクト（0.26.0）。管理者画面の /projects・/projects/:id と同じ画面（担当案件だけ。詳細は URL の案件が担当かを画面の中で確かめる）
      { path: 'dev/projects', element: <ProjectsPage /> },
      { path: 'dev/projects/:projectId', element: <ProjectDetailPage /> },
      // 構築の段階のサイトマップ・デザイン（0.26.0）。管理者画面の /site・/ai-studio/design と同じ画面（担当案件だけ。DevProjectGate）
      // 要件定義の後のスケジュールの入力（2026-11-17 会議。担当案件だけ。DevProjectGate）
      { path: 'dev/schedule', element: <SchedulePage /> },
      { path: 'dev/sitemap', element: <SitemapPage /> },
      { path: 'dev/design', element: <DesignStudioPage /> },
      { path: 'dev/design/requirements', element: <DesignRequirementsPage /> },
      // 品質管理・運用・改善の段階（0.27.0）。管理者画面の /quality・/insights、お客様ポータルの /portal/pages と同じ画面（担当案件だけ。DevProjectGate）。
      // お客様側の操作（顧客の品質承認・ページの公開）は開発者画面では出さない
      { path: 'dev/quality', element: <QualityPage /> },
      { path: 'dev/release', element: <ReleasePage /> },
      { path: 'dev/cms', element: <CmsEditorPage kind="page" /> },
      { path: 'dev/news', element: <CmsEditorPage kind="news" /> },
      { path: 'dev/insights', element: <InsightsPage /> },
      // 運用の段階の素材ドライブ（0.36.0）・フォーム（0.37.0）。管理は開発者画面（担当案件だけ。DevProjectGate）。管理者画面の /assets・/forms は見るだけ
      { path: 'dev/assets', element: <AssetDrivePage /> },
      { path: 'dev/forms', element: <FormsPage /> },
      // 相談チャット・お客様の確認・承認画面の説明用の表示（0.38.0。担当案件だけ。DevProjectGate）
      { path: 'dev/chat', element: <ChatPage /> },
      { path: 'dev/client-view/approvals', element: <PortalApprovalsPage preview /> },
      // 開発者画面のヒアリング（0.25.0）。管理者画面の /ai-studio・/ai-studio/hearing と同じ画面を開発者画面の中で開く（担当案件だけ。DevProjectGate）
      { path: 'dev/hearing', element: <RequirementsPage /> },
      { path: 'dev/hearing/answers', element: <HearingAnswersPage /> },
      { path: 'dev/requirements', element: <RequirementsDocPage /> },
      { path: 'dev/tasks', element: <DevTasksPage /> },
      // 自動チェックは 0.19.0 で開発者画面から外した（11/10 レビュー）。古いリンク・ブックマークはダッシュボードへ
      { path: 'dev/checks', element: <Navigate to="/dev" replace /> },
      { path: 'dev/deploys', element: <DevDeploysPage /> },
      { path: 'portal', element: <PortalHomePage /> },
      // お客様ポータルのヒアリングは 0.18.0 で廃止（アフロが入力する）。古いリンク・ブックマークは確認・承認へ
      { path: 'portal/requirements', element: <Navigate to="/portal/approvals" replace /> },
      { path: 'portal/approvals', element: <PortalApprovalsPage /> },
      { path: 'portal/schedule', element: <PortalSchedulePage /> },
      { path: 'portal/quality', element: <PortalQualityPage /> },
      { path: 'portal/reports', element: <PortalReportsPage /> },
      // サイネージを止めている間は URL を直接開いてもホームへ（0.46.1。nav.ts の SIGNAGE_PAUSED）
      { path: 'portal/signage', element: SIGNAGE_PAUSED ? <Navigate to="/portal" replace /> : <PortalSignagePage /> },
      // 問い合わせの確認・対応状況（0.37.0）。フォームの定義は見るだけ
      { path: 'portal/forms', element: <FormsPage /> },
      // 担当者への相談（0.38.0）。開発者画面の /dev/chat・管理者画面の /chat（見るだけ）と同じ会話
      { path: 'portal/chat', element: <ChatPage /> },
      // 素材ドライブ（2026-11-17 会議）。お客様は見るのと画像のアップロードだけ（AssetDrivePage の client）
      { path: 'portal/assets', element: <AssetDrivePage /> },
      { path: 'insights', element: <InsightsPage /> },
      // AI SEO対策（2026-12-11。見た目だけのモック）
      { path: 'seo', element: <AiSeoPage /> },
      { path: 'dev/seo', element: <AiSeoPage /> },
      { path: 'assets', element: <AssetDrivePage /> },
      { path: 'forms', element: <FormsPage /> },
      // 管理者画面の相談（2026-11-17 ユーザー指示「管理者は全てのチャット一覧が見れる」。同日午前の「要らない」を置き換え）: 全案件の会話を見るだけ。
      // お客様の確認・承認画面は説明用に見るだけで開く（0.38.0。承認は記録しない）
      { path: 'chat', element: <ChatPage /> },
      { path: 'client-view/approvals', element: <PortalApprovalsPage preview /> },
      { path: 'users', element: <UsersPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
  {
    // デザイン案の全画面プレビュー（0.39.4。確認・承認から新しいタブで開く。表示だけで記録しない）
    path: '/design-preview',
    element: (
      <Suspense fallback={<RouteLoader label="デザインのプレビュー" />}>
        <DesignPreviewPage />
      </Suspense>
    ),
  },
  {
    path: '/present',
    element: (
      <Suspense fallback={<RouteLoader label="営業プレゼンモード" />}>
        <PresentPage />
      </Suspense>
    ),
  },
  {
    // 営業プレゼンのプチ要件定義（0.32.0）。プレゼンと同じく全画面
    path: '/present/petit',
    element: (
      <Suspense fallback={<RouteLoader label="プチ要件定義" />}>
        <PetitPage />
      </Suspense>
    ),
  },
]}], {
  // GitHub Pages ではサブパス（/afro-cms-demo/）配下で配信する。ローカルは '/'
  basename: import.meta.env.BASE_URL.replace(/\/$/, '') || '/',
});

export default function App() {
  return <RouterProvider router={router} />;
}
