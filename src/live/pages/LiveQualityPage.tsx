import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material';
import { Send, Undo2, UserCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { RouteLoader } from '@/components/layout/RouteLoader';
import { useToast } from '@/hooks/useToast';
import { useRepositories } from '@/repositories';
import type { QualityCategory } from '@/types';
import { CategoryDetailView } from '@/features/quality/CategoryDetailView';
import { QualityView } from '@/features/quality/QualityView';
import { SitePreviewPendingButton } from '@/features/quality/SitePreviewButton';
import { useProjectRoutes } from '@/features/projects/projectRoutes';
import { checkQualityInputs, proxyClientInputs, qualityCompleteInput, qualityLockText, qualitySubmitInput, qualityWithdrawInput, setQualityNaInput, type CheckOp } from '../quality';
import { qualityModelOf } from '../qualityV1';
import { useLiveProjects } from '../repositories';
import { useLiveSession } from '../session';
import { LiveBuildPanel, ReasonDialog } from './LiveBuildPanel';
import { checklistMissing, CHECKLIST_MISSING_TITLE, checksOf, completeHashOf, isStaleError, stageCall, useLiveQualityCurrent, useLiveStageDoc, CHECKLIST_VERSION } from './LiveQualityData';
import { EmptyState, LoadError } from './shared';

/** live では「代表 N 問を収録」は出さない（demo だけの注記。AC-Q05） */
const LIVE_DESCRIPTION = '品質基準のうち、アフロ側の確認を行います。お客様の確認はお客様ポータルで行われ、両側の確認が揃うと納品検収を完了できます。確認しなくてよい項目は、理由をつけて「対象外」にできます（両側とも済みとして数えます）。';

/**
 * 品質チェック（管理者 /quality・担当の開発者 /dev/quality。LIVE_STAGES_5_8_DATA §2.2）。見た目は demo と同じ QualityView・CategoryDetailView（props だけの View）に
 * quality/current の値と callable（checkQuality・transitionQuality）の操作を渡す。リリース段は飛ばす（納品検収の完了で運用の段階へ）。HearingGate の内側に置く（選んでいる案件）
 */
export default function LiveQualityPage() {
  const currentId = useRepositories().projects.useCurrentId();
  const routes = useProjectRoutes();
  const doc = useLiveProjects().data.find((p) => p.id === currentId);
  if (!doc) return <EmptyState title="プロジェクトを選んでください" body="品質チェックは、プロジェクトの詳細から開きます。" action={{ to: routes.list, label: 'プロジェクトの一覧へ' }} />;
  return <LiveQuality key={doc.id} pid={doc.id} archived={!!doc.archived} />;
}

function LiveQuality({ pid, archived }: { pid: string; archived: boolean }) {
  const toast = useToast();
  const routes = useProjectRoutes();
  const { account } = useLiveSession();
  const { approvals } = useRepositories();
  const stage = useLiveStageDoc(pid);
  const q = useLiveQualityCurrent(pid, true);
  const logs = approvals.useHistory(pid);
  const [selected, setSelected] = useState<QualityCategory | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<null | 'withdraw' | 'proxy' | 'proxyChecks'>(null);
  const checks = useMemo(() => checksOf(q.current?.items), [q.current]);

  if (stage.loading || q.loading) return <RouteLoader label="品質チェック" />;
  if (stage.error || q.error || !stage.data) return <LoadError what="品質チェック" />;

  const { build, quality } = stage.data;
  const completed = quality.status === 'completed';
  const buildApproved = build.status === 'approved';
  const lockText = qualityLockText({ completed, archived, buildApproved });
  const locked = lockText !== null;
  const version = q.current?.checklistVersion ?? CHECKLIST_VERSION;
  const admin = account.role === 'admin';
  const model = qualityModelOf(version);
  // 項目の登録簿（サーバーの正）が空のとき、demo の見本の項目（QUALITY_ITEMS）を出さない（0/58 と「110問が未登録」が食い違わない）
  if (checklistMissing(version) || !model) {
    return (
      <>
        <EmptyState title={CHECKLIST_MISSING_TITLE} body="項目が登録されるまで、チェックも依頼もできません。登録後にこの画面を開き直してください。" action={{ to: routes.detail(pid), label: 'プロジェクト詳細へ' }} />
        {!buildApproved && !completed && <LiveBuildPanel pid={pid} role={account.role} />}
      </>
    );
  }

  // 失敗は理由を出し、版が古いときは最新を読み直す
  const guard = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await fn();
      if (done) toast(done, 'success');
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : '操作できませんでした', 'error');
      if (isStaleError(e)) q.refetch();
      return false;
    } finally {
      setBusy(false);
    }
  };
  const send = async (ops: CheckOp[]) => {
    for (const input of checkQualityInputs(pid, version, ops)) await stageCall('checkQuality', input);
  };
  const toggle = (itemId: string) => guard(() => send([{ itemId, checked: !checks[itemId]?.afroAt }]));
  // 区分（個別・固定・選択）ごとの一括。対象外の項目には印を付けない
  const bulk = (key: string, categoryId?: string) => {
    const group = model.bulkGroups.find((g) => g.key === key);
    if (!group) return;
    const ops = model.items.filter((i) => group.match(i) && (!categoryId || i.categoryId === categoryId) && !checks[i.id]?.afroAt && !checks[i.id]?.na).map((i) => ({ itemId: i.id, checked: true }));
    if (ops.length === 0) return toast(`アフロ側の${group.label}区分はすべてチェック済み（または対象外）です`, 'info');
    return guard(() => send(ops), `${group.label}区分 ${ops.length}件をチェックしました`);
  };
  // 対象外の付け外し（アフロ側の担当だけ。理由は必須・200 文字まで。失敗したら throw してダイアログを開いたままにする）
  const setNa = async (ids: string[], reason: string | null) => {
    const done = reason === null ? '対象外を外しました' : `${ids.length}件を対象外にしました`;
    if (!(await guard(() => stageCall('setQualityNa', setQualityNaInput(pid, version, ids, reason)), done))) throw new Error('failed');
  };

  // お客様側を代理で一括チェック（admin・依頼後。お客様側が未チェックで対象外でない項目だけ。サーバーが admin 以外・依頼前を拒否する）
  const proxyInputs = proxyClientInputs(pid, version, model.items.map((i) => i.id), q.current?.items);
  const proxyChecks = async () => {
    if (!(await guard(async () => { for (const input of proxyInputs) await stageCall('checkQuality', input); }, 'お客様側を代理でチェックしました（アフロ代理として記録）'))) throw new Error('failed');
  };

  const hash = completeHashOf(pid, quality.revision, q.current);
  const requestSlot = archived || !buildApproved || completed ? null : quality.status === 'requested' ? (
    <>
      <Button startIcon={<Undo2 size={16} />} disabled={busy} onClick={() => setAsk('withdraw')}>依頼を取り下げる</Button>
      {admin && <Button startIcon={<UserCheck size={16} />} disabled={busy || proxyInputs.length === 0} onClick={() => setAsk('proxyChecks')}>お客様側を代理で一括チェック</Button>}
      {admin && <Button startIcon={<UserCheck size={16} />} disabled={busy || !hash} onClick={() => setAsk('proxy')}>代理で完了</Button>}
    </>
  ) : quality.status !== 'draft' ? null : (
    <Button variant="contained" startIcon={<Send size={16} />} disabled={busy} onClick={() => guard(() => stageCall('transitionQuality', qualitySubmitInput(pid, quality.revision)), 'お客様へ品質チェックを依頼しました')}>
      お客様へ品質チェックを依頼
    </Button>
  );

  return (
    <>
      <QualityView
        checks={checks}
        approvalLogs={logs.data}
        backHref={routes.detail(pid)}
        clientCompleted={completed}
        qualityApprovedAt={quality.completedAt}
        description={LIVE_DESCRIPTION}
        locked={locked}
        doneText={completed ? 'すべての項目が完了し、納品検収が完了しました（運用の段階）。' : 'すべての項目にチェックが付きました。お客様がポータルで品質チェックの「完了」を押すと、納品検収が完了します。'}
        previewSlot={<SitePreviewPendingButton size="small" />}
        requestApprovalSlot={requestSlot}
        items={model.items}
        categories={model.categories}
        bulkGroups={model.bulkGroups}
        onBulk={() => undefined}
        onBulkGroup={(key) => void bulk(key)}
        detailSlot={(
          <CategoryDetailView
            category={selected} onClose={() => setSelected(null)} checks={checks} locked={locked} lockedText={lockText ?? undefined}
            items={model.items} categories={model.categories} bulkGroups={model.bulkGroups}
            onBulk={() => undefined} onBulkGroup={(key) => void bulk(key, selected?.id)} onToggleAfro={(id) => void toggle(id)}
            onSetNa={locked ? undefined : setNa}
          />
        )}
        onSelectCategory={setSelected}
      />
      {!buildApproved && !completed && <LiveBuildPanel pid={pid} role={account.role} />}
      {ask === 'withdraw' && (
        <ReasonDialog
          title="品質チェックの依頼を取り下げますか" body="理由はお客様にも表示されます。お客様のチェックは消えません。" label="取り下げの理由" confirmLabel="取り下げる"
          onClose={() => setAsk(null)}
          onConfirm={async (note) => { if (!(await guard(() => stageCall('transitionQuality', qualityWithdrawInput(pid, quality.revision, note)), '取り下げました'))) throw new Error('failed'); }}
        />
      )}
      {ask === 'proxyChecks' && (
        <ConfirmProxyChecks count={proxyInputs.reduce((n, i) => n + i.ops.length, 0)} onClose={() => setAsk(null)} onConfirm={proxyChecks} />
      )}
      {ask === 'proxy' && hash && q.current && (
        <ReasonDialog
          title="お客様に代わって完了しますか" body="お客様の納品検収として記録されます（代理の記録が残ります）。" label="代理で完了する理由" confirmLabel="代理で完了する"
          onClose={() => setAsk(null)}
          onConfirm={async (note) => {
            const shown = { revision: quality.revision, editSeq: q.current!.editSeq, checksHash: hash };
            if (!(await guard(() => stageCall('transitionQuality', qualityCompleteInput(pid, shown, note)), '代理で完了しました'))) throw new Error('failed');
          }}
        />
      )}
    </>
  );
}

/** お客様側の代理チェックの確認（理由は不要。印は「アフロ代理」として残り、お客様本人の印とは区別される） */
function ConfirmProxyChecks({ count, onClose, onConfirm }: { count: number; onClose: () => void; onConfirm: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } catch {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>お客様側を代理でチェックしますか</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary">
          お客様側が未チェックの {count} 件を、アフロの管理者が代理でチェックします。「代理で確認（アフロ）」として記録され、お客様本人の確認とは区別されます。
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>やめる</Button>
        <Button variant="contained" onClick={run} disabled={busy}>代理でチェックする</Button>
      </DialogActions>
    </Dialog>
  );
}
