/**
 * deletePresentRun（PRESENT_LIVE_PLAN §4・AC7・AC18。owner の管理者だけ）。
 * tx1: run を読む（無い・他人 → not-found）→ open の予約を最悪値で計上（chargeOpenInTx。予約の月の reservedJpy を戻す）→ state=deleting。
 * その後 recursiveDelete（子コレクションごと）。worker の書き込みは deleting / run 無しで捨てられ、精算は no-op（返金しない）。
 * 前回の削除が途中で落ちて deleting のまま → 計上だけやり直して（open が無ければ 0 件）消す
 */
import type { DeletePresentRunOutput } from '../ai/shared/presentContract';
import { isRunIdInput } from '../ai/shared/presentContract';
import type { AuthLike } from '../ai/authz';
import { chargeOpenInTx } from './cost';
import { guarded, presentError, presentGate, type PresentCallableDeps } from './request';
import { runRef, type RunData } from './task';

export function handleDeletePresentRun(req: { auth?: AuthLike | null; data: unknown }, deps: PresentCallableDeps): Promise<DeletePresentRunOutput> {
  return guarded(deps, 'delete', async () => {
    const { uid, input } = await presentGate(req, deps, 'delete', isRunIdInput);
    const { db, log } = deps;
    const ref = runRef(db, input.runId);
    const charged = await db.runTransaction(async (tx) => {
      const run = (await tx.get(ref)).data() as RunData | undefined;
      if (!run || run.by !== uid) throw presentError('not-found');
      const n = await chargeOpenInTx(tx, db, input.runId);
      tx.update(ref, { state: 'deleting', execToken: null, leaseUntil: null, analyzeToken: null });
      return n;
    });
    await db.recursiveDelete(ref);
    log.info('present.delete', { event: 'present.delete', runId: input.runId, uid, charged });
    return { deleted: true };
  });
}
