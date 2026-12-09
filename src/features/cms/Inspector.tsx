import type { CmsPage } from '@/types';
import { useDemo, currentProject } from '@/store/DemoStore';
import { useToast } from '@/hooks/useToast';
import { InspectorView } from './InspectorView';
import { ImagePickerDialog } from './ImagePickerDialog';

interface Props {
  draft: CmsPage;
  onChange: (patch: Partial<CmsPage>) => void;
  slugError: string | null;
}

/** ページの右側の設定欄。demo の配線だけ（見た目は InspectorView） */
export function Inspector({ draft, onChange, slugError }: Props) {
  const { state } = useDemo();
  const project = currentProject(state);
  const toast = useToast();
  return (
    <InspectorView
      draft={draft}
      onChange={onChange}
      slugError={slugError}
      project={project}
      sitemapPaths={state.sitemap.after.nodes.map((n) => n.data.path)}
      pages={state.pages}
      toast={toast}
      renderImagePicker={(p) => <ImagePickerDialog {...p} />}
    />
  );
}
