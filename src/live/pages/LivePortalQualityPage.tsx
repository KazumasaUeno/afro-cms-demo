import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { AREAS } from '@/components/layout/nav';
import { useToast } from '@/hooks/useToast';
import { PortalQualityView } from '@/features/portal/PortalQualityView';
import { PREPARING } from '@/features/portal/portalSteps';
import { SitePreviewPendingButton } from '@/features/quality/SitePreviewButton';
import { checkQualityInputs, qualityCompleteInput, type CheckOp } from '../quality';
import { qualityModelOf } from '../qualityV1';
import { useLiveProjects } from '../repositories';
import { checklistMissing, CHECKLIST_MISSING_TITLE, checksOf, completeHashOf, isStaleError, stageCall, useLiveQualityCurrent, useLiveStageDoc, CHECKLIST_VERSION } from './LiveQualityData';
import { EmptyState, LoadError } from './shared';

/**
 * お客様ポータルの品質確認（live。/portal/quality。LIVE_STAGES_5_8_DATA §2.2）。見た目は demo と同じ PortalQualityView（props だけの View）。
 * 担当の 1 案件だけ。アフロの依頼前は「準備中」（lockedStep）、完了後は完了済み（approvedAt）で鍵の表示。お客様が付けられるのは自分の側（client）だけで、
 * 完了は全項目が両側済みのときだけ（拒否されたら最新を読み直す）。表示の出し分けで、権限の実体は callable と firestore.rules
 */
export default function LivePortalQualityPage() {
  const { data: list, loading, error } = useLiveProjects();
  const doc = list[0];
  if (loading) return <RouteLoader label="品質確認" />;
  if (error) return <LoadError what="品質確認" />;
  return <PortalQuality key={doc?.id ?? 'none'} pid={doc?.id ?? null} />;
}

function PortalQuality({ pid }: { pid: string | null }) {
  const toast = useToast();
  const navigate = useNavigate();
  const stage = useLiveStageDoc(pid);
  const status = stage.data?.quality.status ?? null;
  // お客様は依頼後だけ読める（Rules）。依頼前は購読しない
  const q = useLiveQualityCurrent(pid, status === 'requested' || status === 'completed');
  const [busy, setBusy] = useState(false);
  const checks = useMemo(() => checksOf(q.current?.items), [q.current]);

  if (stage.loading || q.loading) return <RouteLoader label="品質確認" />;
  if (stage.error || q.error) return <LoadError what="品質確認" />;
  const quality = stage.data?.quality;
  const buildApproved = stage.data?.build.status === 'approved';
  const open = status === 'requested' || status === 'completed';
  const version = q.current?.checklistVersion ?? CHECKLIST_VERSION;
  // 項目の登録簿が空のとき、demo の見本の項目を出さない（アフロ側と同じ文）
  const model = qualityModelOf(version);
  if (open && (checklistMissing(version) || !model)) return <EmptyState title={CHECKLIST_MISSING_TITLE} body="アフロの担当者が項目を登録すると、ここで確認できます。" />;

  const guard = async (fn: () => Promise<unknown>, done?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      if (done) toast(done, 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : '操作できませんでした', 'error');
      // 拒否（版が古い・まだ揃っていない）のあとは最新を読み直す（AC-Q09）
      if (isStaleError(e) || (e instanceof Error && e.message.includes('両側'))) q.refetch();
    } finally {
      setBusy(false);
    }
  };
  const send = async (ops: CheckOp[]) => {
    if (!pid) return;
    for (const input of checkQualityInputs(pid, version, ops)) await stageCall('checkQuality', input);
  };

  const hash = pid && quality ? completeHashOf(pid, quality.revision, q.current) : null;
  const complete = () => {
    if (!pid || !quality || !q.current || !hash) {
      // 押せたのに送れない（読み込みが古い・両側のチェックが揃っていない）ときは理由を出して最新を読み直す
      toast('まだ両側（アフロ・お客様）のチェックが揃っていない項目があります。最新の状態を読み直しました', 'info');
      q.refetch();
      return;
    }
    return guard(() => stageCall('transitionQuality', qualityCompleteInput(pid, { revision: quality.revision, editSeq: q.current!.editSeq, checksHash: hash }, null)), '品質チェックを完了しました');
  };

  return (
    <PortalQualityView
      checks={checks}
      approvedAt={status === 'completed' ? quality?.completedAt : undefined}
      completed={status === 'completed'}
      buildCompleted={buildApproved}
      lockedStep={open ? undefined : { reason: PREPARING }}
      area={AREAS.portal}
      previewSlot={<SitePreviewPendingButton size="small" />}
      onGoApprovals={() => navigate('/portal/approvals')}
      onToggle={(itemId) => void guard(() => send([{ itemId, checked: !checks[itemId]?.clientAt }]))}
      items={model?.items}
      categories={model?.categories}
      onBulkCategory={(categoryId, title) => {
        // 対象外の項目には印を付けない（済み扱いのため）
        const ops = (model?.items ?? []).filter((i) => i.categoryId === categoryId && !checks[i.id]?.clientAt && !checks[i.id]?.na).map((i) => ({ itemId: i.id, checked: true }));
        if (ops.length === 0) return toast(`「${title}」はすべて確認済みです`, 'info');
        return void guard(() => send(ops), `「${title}」をまとめて確認しました`);
      }}
      onComplete={() => void complete()}
    />
  );
}
