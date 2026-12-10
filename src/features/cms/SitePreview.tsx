import type { CmsPage } from '@/types';
import { useDemo, currentProject } from '@/store/DemoStore';
import { SitePreviewView } from './SitePreviewView';

export { proseSx } from './SitePreviewView';

/** 公開サイト風の表示（demo の配線だけ。見た目は SitePreviewView） */
export function SitePreview({ page, compact }: { page: CmsPage; compact?: boolean }) {
  const { state } = useDemo();
  const project = currentProject(state);
  const nav = state.sitemap.after.nodes.filter((n) => n.data.kind !== 'home' && n.data.path.split('/').length === 2).slice(0, 5).map((n) => ({ id: n.id, label: n.data.label }));
  return <SitePreviewView page={page} compact={compact} project={project} nav={nav} />;
}
