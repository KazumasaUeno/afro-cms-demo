import { Button } from '@mui/material';
import { ArrowLeft } from 'lucide-react';
import { useMemo } from 'react';
import { Link as RouterLink, Navigate, useLocation } from 'react-router-dom';
import type { PageType } from '@/types';
import { currentProject, useDemo } from '@/store/DemoStore';
import { isSiteLive } from '@/data/projectContent';
import { SiteNotLive } from '@/features/projects/SiteNotLive';
import { useToast } from '@/hooks/useToast';
import { PageHeader } from '@/components/ui';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { useDevUser } from '@/features/dev/useDevUser';
import { historyOf } from '@/data/pageHistory';
import { assetsOf } from '@/data/assets';
import { RichEditor } from './RichEditor';
import { Inspector } from './Inspector';
import { PreviewDialog } from './PreviewDialog';
import { CmsEditorView, KIND_META } from './CmsEditorView';
import { NEWS_ENABLED } from './newsFeature';

/**
 * ページ・お知らせは案件ごと（0.30.0）。サイトの公開前（運用の段階より前）の案件は、編集の代わりに案内を出す（2026-11-13 ユーザー指示）。
 * 案件を切り替えたら編集中の状態を持ち越さないよう、案件ごとに作り直す（key）
 */
/** 戻る先（2026-11-16 ユーザー指示「ページ・お知らせから戻るボタンがない」。ポータルはメニューから外したのでホームの「サイトの更新」へ、開発者画面はプロジェクト詳細へ） */
function useBackTarget(): { to: string; label: string } {
  const { state } = useDemo();
  const routes = useProjectRoutes();
  return routes.dev ? { to: routes.detail(currentProject(state).id), label: 'プロジェクト詳細' } : { to: '/portal', label: 'ホーム' };
}

/**
 * ページ（/portal/pages・/dev/cms）とお知らせ（/portal/news・/dev/news）は別の画面（2026-11-18 ユーザー指示）。
 * ?page=<id> / ?new=<種類> がもう一方の種類を指していたら、その種類の画面へ転送する（承認画面・アシスタントの古い行き先のため）
 */
export default function CmsEditorPage({ kind = 'page' }: { kind?: PageType }) {
  const { state } = useDemo();
  const routes = useProjectRoutes();
  const { search } = useLocation();
  const project = currentProject(state);
  const back = useBackTarget();
  const params = new URLSearchParams(search);
  const pageParam = params.get('page');
  const target = pageParam ? state.pages.find((p) => p.id === pageParam)?.type : params.get('new');
  // お知らせを隠している間（features/cms/newsFeature.ts）は news へ送らない（/portal/news はページへ戻すので往復しないように）
  if ((target === 'page' || (target === 'news' && NEWS_ENABLED)) && target !== kind) {
    return <Navigate to={`${target === 'news' ? routes.news : routes.cms}${search}`} replace />;
  }
  const meta = KIND_META[kind];
  const Icon = meta.icon;
  if (!isSiteLive(project.stage)) {
    return (
      <>
        <Button component={RouterLink} to={back.to} size="small" startIcon={<ArrowLeft size={16} />} sx={{ mb: 2, ml: -1 }}>{back.label}</Button>
        <PageHeader eyebrow={routes.dev ? '⑦ 運用' : 'お客様ポータル'} icon={<Icon size={15} />} title={meta.title} description={routes.dev ? meta.dev : meta.portal} />
        <SiteNotLive icon={<Icon size={26} />} feature={meta.feature} />
      </>
    );
  }
  return <CmsEditor key={`${project.id}-${kind}`} kind={kind} />;
}

/** demo の配線だけ（見た目・操作は CmsEditorView。DemoStore を読み書きするのはここ） */
function CmsEditor({ kind }: { kind: PageType }) {
  const { state, dispatch } = useDemo();
  const toast = useToast();
  const { dev } = useProjectRoutes();
  const me = useDevUser();
  const back = useBackTarget();
  // 操作者はログイン中の開発者として記録する（by: 'client' はポータルのとき）
  const actor = dev ? { devBy: me.id } : { by: 'client' as const };
  const sitemapPaths = useMemo(() => state.sitemap.after.nodes.map((n) => n.data.path), [state.sitemap.after.nodes]);
  return (
    <CmsEditorView
      kind={kind}
      dev={dev}
      allPages={state.pages}
      sitemapPaths={sitemapPaths}
      versionsOf={(id) => historyOf(state, id)}
      assets={assetsOf(state).items}
      back={back}
      toast={toast}
      onSavePage={(page, restoredFrom) => dispatch({ type: 'savePage', page, ...actor, ...(restoredFrom ? { restoredFrom } : {}) })}
      onSetStatus={(id, status, scheduledAt) => dispatch({ type: 'setPageStatus', id, status, scheduledAt, ...actor })}
      onDeletePage={(id) => dispatch({ type: 'deletePage', id, ...actor })}
      renderEditor={(p) => <RichEditor content={p.content} onChange={p.onChange} pageType={p.pageType} />}
      renderInspector={(p) => <Inspector draft={p.draft} onChange={p.onChange} slugError={p.slugError} />}
      renderPreview={(p) => <PreviewDialog page={p.page} open={p.open} onClose={p.onClose} />}
    />
  );
}
