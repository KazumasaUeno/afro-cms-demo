import type { CmsPage } from '@/types';
import { useDemo, currentProject } from '@/store/DemoStore';
import { PreviewDialogView } from './PreviewDialogView';
import { SitePreview } from './SitePreview';

export function PreviewDialog({ page, open, onClose }: { page: CmsPage; open: boolean; onClose: () => void }) {
  const { state } = useDemo();
  const project = currentProject(state);
  return <PreviewDialogView page={page} open={open} onClose={onClose} siteUrl={project.siteUrl} preview={(compact) => <SitePreview page={page} compact={compact} />} />;
}
