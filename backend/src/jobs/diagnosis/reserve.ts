// Reservation of one diagnosis run (shared by projects.diagnoses.create and the automatic tick): preconditions + per-cycle counter + job lease + JOB item, as TxOps.
// The caller runs them in ONE Tx (the manual route inside ctx.idem, the tick via runTx) and enqueues AFTER the commit. Reads happen here; the Tx re-checks via the draft `ver` / META guard.
import type { Item, TxOp } from '../../platform/ports.ts';
import type { AttrValue } from '../../platform/ports.ts';
import type { DataPort } from '../../api/common/data.ts';
import { META, metaGuard, pre } from '../../api/project/common.ts';
import { K as CK } from '../../api/cms/common.ts';
import { projectStageOf, stageOk } from '../../api/cms/common.ts';
import { AI_LEASE } from '../ai/limits.ts';
import { draftKey, draftWriteOp, iso, jobAdvanceOp, jobCreateOp, jobIsLive, jobKey } from '../ai/store.ts';
import { planDiagnosis, planError } from './model.ts';

export const DIAG_DRAFT = 'diagnosis';
export interface ReserveIn { org: string; p: string; actorSub: string; role: string; byName?: string; jobId: string; requestId: string; now: number; auto: boolean }
export type Reserved = { kind: 'reused'; state: 'running' | 'reused'; jobId: string } | { kind: 'queued'; jobId: string; ops: TxOp[]; cycle: number; seq: number };

/** siteUrl: the publish target's baseUrl wins, else the project's siteUrl (Firebase request.ts parity). */
export const siteUrlOf = (meta: Item, target: Item | null): string | undefined => (typeof target?.baseUrl === 'string' && target.baseUrl ? target.baseUrl : typeof meta.siteUrl === 'string' ? meta.siteUrl : undefined);

export async function reserveDiagnosis(t: DataPort, a: ReserveIn): Promise<Reserved> {
  const [meta, draft, target] = await Promise.all([t.get('main', META(a.org, a.p)), t.get('main', draftKey(a.org, a.p, DIAG_DRAFT)), t.get('main', CK.target(a.org, a.p))]);
  if (!meta) throw pre('state');
  if (meta.archived === true) throw pre('archived');
  if (!stageOk({ id: a.p, stage: projectStageOf(meta), archived: false, excludedPaths: [] })) throw pre('not-operation');
  const job = (draft?.job ?? {}) as Record<string, unknown>;
  if (job.requestId === a.requestId) return { kind: 'reused', state: jobIsLive(job, a.now) ? 'running' : 'reused', jobId: String(job.jobId ?? a.jobId) };
  // a lease that ran out under another request: give its counter back and fail its job (the worker does not refund once superseded)
  let quotaIn = (draft?.quota && typeof draft.quota === 'object' ? draft.quota : null) as Record<string, unknown> | null;
  const extra: TxOp[] = [];
  const live = jobIsLive(job, a.now);
  if (job.state === 'running' && !live) {
    const q = quotaIn ?? {};
    quotaIn = { cycle: q.cycle ?? 0, cycleCount: Math.max(0, Number(q.cycleCount ?? 0) - 1) };
    const old = typeof job.jobId === 'string' ? await t.get('main', jobKey(a.org, a.p, job.jobId)) : null;
    const adv = old ? jobAdvanceOp({ orgId: a.org, actorSub: 'system', now: a.now }, a.p, old, 'failed', { error: { code: 'UNAVAILABLE', message: 'lease expired', requestId: a.requestId } }) : null;
    if (adv) extra.push(adv);
  }
  const plan = planDiagnosis({ project: { operation: (meta.operation ?? null) as never, ...(siteUrlOf(meta, target) ? { siteUrl: siteUrlOf(meta, target) as string } : {}) }, now: new Date(a.now), quota: quotaIn as never, jobRunning: live });
  if (!plan.ok) throw planError(plan.code);
  const w = { orgId: a.org, actorSub: a.actorSub, now: a.now };
  const newJob = { jobId: a.jobId, requestId: a.requestId, by: a.actorSub, role: a.role, ...(a.byName ? { byName: a.byName.slice(0, 100) } : {}), state: 'running', startedAt: iso(a.now), leaseUntil: iso(a.now + AI_LEASE.requestSeconds * 1000), cycle: plan.cycle, seq: plan.seq, auto: a.auto };
  const ops: TxOp[] = [
    draftWriteOp(w, a.p, DIAG_DRAFT, draft, { job: newJob as unknown as AttrValue, quota: plan.quota as unknown as AttrValue, state: (draft?.state as string | undefined) ?? 'failed' }),
    jobCreateOp(w, a.p, a.jobId, 'diagnosis', { cycle: plan.cycle, seq: plan.seq }),
    ...extra,
    { op: 'Check', table: 'main', key: META(a.org, a.p), cond: metaGuard({ meta } as never), label: 'state:diag-meta' },
  ];
  return { kind: 'queued', jobId: a.jobId, ops, cycle: plan.cycle, seq: plan.seq };
}
