import { Stamp } from 'lucide-react';
import { PageHeader } from '@/components/ui';
import { currentProject, useDemo } from '@/store/DemoStore';
import { isSiteLive } from '@/data/projectContent';
import { SiteNotLive } from '@/features/projects/SiteNotLive';
import { CLIENT_PROJECT_ID } from '@/components/layout/nav';
import { useToast } from '@/hooks/useToast';
import { PreviewDialog } from '@/features/cms/PreviewDialog';
import { CompareDialog } from '@/features/cms/CompareDialog';
import { HEADER, PublishApprovalsView } from './PublishApprovalsView';

/** 承認待ちのページは案件ごと（0.30.0）。サイトの公開前の案件は案内だけ出す（2026-11-13 ユーザー指示） */
export default function PublishApprovalsPage() {
  const { state } = useDemo();
  const project = currentProject(state);
  if (!isSiteLive(project.stage)) {
    return (
      <>
        <PageHeader {...HEADER} icon={<Stamp size={15} />} />
        <SiteNotLive icon={<Stamp size={26} />} feature="公開承認" />
      </>
    );
  }
  return <PublishApprovals key={project.id} />;
}

/** demo の配線だけ（見た目は PublishApprovalsView） */
function PublishApprovals() {
  const { state, dispatch } = useDemo();
  const projectId = currentProject(state).id;
  const toast = useToast();
  const waiting = state.pages.filter((p) => p.status === 'review').sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  // 承認の記録もこの案件の分だけ（projectId の無い古い記録は MINAMO COFFEE のもの）
  const history = state.approvalLogs.filter((l) => l.target.startsWith('CMS / ') && (l.projectId ?? CLIENT_PROJECT_ID) === projectId).slice(0, 8);
  return (
    <PublishApprovalsView
      waiting={waiting}
      history={history}
      onApprove={(p) => { dispatch({ type: 'reviewPage', id: p.id, decision: 'approve', by: 'client' }); toast(`「${p.title}」を承認して公開しました（シミュレーション）`); }}
      onReject={(p, comment) => { dispatch({ type: 'reviewPage', id: p.id, decision: 'reject', comment, by: 'client' }); toast(`「${p.title}」を差し戻しました`, 'info'); }}
      renderPreview={(p, onClose) => <PreviewDialog page={p} open onClose={onClose} />}
      renderCompare={(p, onClose) => <CompareDialog page={p} open onClose={onClose} />}
    />
  );
}
