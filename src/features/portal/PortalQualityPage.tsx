import { useNavigate } from 'react-router-dom';
import { useDemo } from '@/store/DemoStore';
import { useToast } from '@/hooks/useToast';
import { AREAS } from '@/components/layout/nav';
import { approvalSteps } from './portalSteps';
import { SitePreviewButton } from '@/features/quality/SitePreviewButton';
import { PortalQualityView } from './PortalQualityView';

/** デモの入れ物。ストアから値を読み、操作（dispatch・トースト・遷移）を PortalQualityView へ渡す。見た目は PortalQualityView */
export default function PortalQualityPage() {
  const { state, dispatch } = useDemo();
  const toast = useToast();
  const navigate = useNavigate();
  // まだ依頼されていない（確認・承認の「品質チェック」が locked）ときは、URL を直接開いてもチェックを出さず理由を出す（2026-11-17 会議）
  const step = approvalSteps(state).find((x) => x.key === 'quality');
  return (
    <PortalQualityView
      checks={state.qualityChecks}
      approvedAt={state.design.qualityApprovedAt}
      buildCompleted={!!state.design.buildCompletedAt}
      lockedStep={step?.status === 'locked' ? { reason: step.lockedReason } : undefined}
      area={AREAS.portal}
      previewSlot={<SitePreviewButton checkScreen="品質確認" />}
      onGoApprovals={() => navigate('/portal/approvals')}
      onToggle={(itemId) => dispatch({ type: 'toggleQuality', itemId, side: 'client' })}
      onBulkCategory={(categoryId, title) => { dispatch({ type: 'bulkQuality', side: 'client', priority: 'all', categoryId }); toast(`「${title}」をまとめて確認しました`); }}
      onComplete={() => { dispatch({ type: 'approveQuality', by: 'client' }); toast('品質チェックを完了しました', 'success'); }}
    />
  );
}
