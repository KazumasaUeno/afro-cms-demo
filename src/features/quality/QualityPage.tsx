import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { QualityCategory } from '@/types';
import { QUALITY_ITEMS } from '@/data/quality';
import { currentProject, useDemo } from '@/store/DemoStore';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { approvalLogsOf } from '@/repositories/demo';
import { useToast } from '@/hooks/useToast';
import { CategoryDetail } from './CategoryDetail';
import { QualityView } from './QualityView';
import { useQualityDevBy } from './useQualityDevBy';
import { SitePreviewButton } from './SitePreviewButton';
import { RequestApprovalButton } from '@/features/portal/RequestApprovalButton';
import { releaseState } from '@/features/release/releaseState';

/** デモの入れ物。ストアから値を読み、操作（dispatch・トースト・遷移）を QualityView へ渡す。見た目は QualityView */
export default function QualityPage() {
  const { state, dispatch } = useDemo();
  const toast = useToast();
  const devBy = useQualityDevBy();
  const routes = useProjectRoutes();
  // 管理者・開発者画面ではアフロ側の確認だけを行う。顧客側の承認はお客様ポータルだけ（開発者 0.27.0・管理者 2026-11-12）
  const [selected, setSelected] = useState<QualityCategory | null>(null);

  // 公開の条件と操作はリリース画面（2026-11-18 ユーザー指示）。判定は releaseState（リリース画面と共通）。ここでは案内の文言とリリース画面への入口だけ
  const { ownerStage, clientCompleted, releaseApproved } = releaseState(state);
  const navigate = useNavigate();
  const releaseHref = routes.dev ? '/dev/release' : '/release';
  // 公開できるのはリリースの段階（お客様の完了＝納品検収の後。2026-11-17 会議）
  const doneText = ownerStage === 'operation' || ownerStage === 'improvement'
    ? 'すべての項目が完了し、サイトを公開しました（運用の段階）。'
    : !clientCompleted ? 'すべての項目にチェックが付きました。お客様がポータルで品質チェックの「完了」を押すと、サイトを公開できます。'
    : !releaseApproved ? 'すべての項目が完了しました。お客様へ公開の承認を依頼し、承認されるとサイトを公開できます。'
    : devBy ? 'すべての項目が完了しました。リリース画面でサイトを公開すると運用の段階へ進みます。' : 'すべての項目が完了しました。開発者がリリース画面でサイトを公開すると運用の段階へ進みます。';

  const label = 'アフロ側';
  const bulk = (priority: 'A' | 'B') => {
    const n = QUALITY_ITEMS.filter((i) => i.priority === priority && !state.qualityChecks[i.id]?.afroAt).length;
    if (n === 0) {
      toast(`${label}の${priority}区分はすべてチェック済みです`, 'info');
      return;
    }
    dispatch({ type: 'bulkQuality', side: 'afro', priority, devBy });
    toast(`${label}で${priority}区分 ${n}件を一括チェックしました`);
  };

  return (
    <QualityView
      checks={state.qualityChecks}
      // 選んでいる案件の記録だけ（制作データは案件ごと。0.29.0）
      approvalLogs={approvalLogsOf(state, state.requirements.projectId)}
      backHref={routes.detail(currentProject(state).id)}
      clientCompleted={clientCompleted}
      qualityApprovedAt={state.design.qualityApprovedAt}
      doneText={doneText}
      previewSlot={<SitePreviewButton />}
      requestApprovalSlot={<RequestApprovalButton approvalKey="quality" />}
      onOpenRelease={() => navigate(releaseHref)}
      onBulk={bulk}
      detailSlot={<CategoryDetail category={selected} onClose={() => setSelected(null)} />}
      onSelectCategory={setSelected}
    />
  );
}
