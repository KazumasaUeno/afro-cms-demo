/** cmsTick / runCmsTickNow の計画（純粋。DATA §5.3・§6.1・§6.3） */
import { clean, fail, isoOf, stageOk, type CmsCaller, type CmsProject, type Rec } from './common';
import { baseEvent, buildPublish } from './transition';

export const MAX_ATTEMPTS = 8;
export const ARRIVAL_LIMIT = 100;
export const DELIVERY_LIMIT = 50;
const DELAYS = [1, 2, 4, 8, 15, 15, 15, 15];
const HOUR = 3600_000;

export const retryDelayMin = (attempts: number): number => DELAYS[Math.min(Math.max(attempts, 1), DELAYS.length) - 1];

export function nextAfterFailure(job: Rec, now: Date, err: { code: string }): Rec {
  const attempts = (job.attempts ?? 0) + 1;
  if (attempts >= MAX_ATTEMPTS) return { ...job, state: 'failed', attempts, lastError: { code: err.code }, doneAt: now.toISOString() };
  return { ...job, state: 'queued', attempts, nextAttemptAt: new Date(now.getTime() + retryDelayMin(attempts) * 60_000).toISOString(), lastError: { code: err.code } };
}

export function planTick(i: { now: Date; pages: Rec[]; jobs: Rec[]; projects: Record<string, CmsProject> }): { arrivals: Rec[]; deliveries: Rec[]; recovered: Rec[]; overdueScheduled30m: number } {
  const now = i.now.getTime();
  const t = (v: unknown) => Date.parse(isoOf(v));
  const sched = i.pages.filter((p) => p.status === 'scheduled' && t(p.scheduledAt) <= now).sort((a, b) => t(a.scheduledAt) - t(b.scheduledAt));
  const deliveries = i.jobs.filter((j) => j.state === 'queued' && t(j.nextAttemptAt) <= now).sort((a, b) => t(a.nextAttemptAt) - t(b.nextAttemptAt)).slice(0, DELIVERY_LIMIT);
  const recovered = i.jobs.filter((j) => j.state === 'running' && t(j.leaseUntil) < now).map((j) => ({ ...j, state: 'queued' }));
  return { arrivals: sched.slice(0, ARRIVAL_LIMIT), deliveries, recovered, overdueScheduled30m: sched.filter((p) => t(p.scheduledAt) <= now - 30 * 60_000).length };
}

/** 予約の到来。archived・段階・公開先の不整合なら公開せず scheduledCancelled（ST-06） */
export function planScheduledArrival(i: { project: CmsProject; page: Rec; draft: Rec; now: Date }): Rec {
  const { project, page, draft, now } = i;
  const system: CmsCaller = { uid: 'system', role: 'admin', name: 'system', email: 'system' };
  const eventSeq = (page.eventSeq ?? 0) + 1;
  const at = now.toISOString();
  const reason = project.archived === true ? 'archived' : !stageOk(project) ? 'stage' : project.publishMode === 'none' ? 'mode' : null;
  const sys = (e: Rec): Rec => clean({ ...e, side: 'system', actorRole: undefined, actorEmail: undefined, scheduledByUid: page.scheduledByUid });
  if (reason) {
    const next: Rec = { ...page, status: 'draft', eventSeq, updatedAt: at }; delete next.scheduledAt; delete next.scheduledByUid;
    return { ok: true, page: next, job: null, reviewCountDelta: 0, event: sys({ ...baseEvent({ caller: system, page, draft, action: 'scheduledCancelled', id: `${page.pageId}-e${eventSeq}-scheduledCancelled`, now }), reason }) };
  }
  const b = buildPublish(page, draft, now);
  return {
    ok: true, page: b.page, publishedCopy: b.publishedCopy, job: b.job, reviewCountDelta: 0,
    event: sys({ ...baseEvent({ caller: system, page, draft, action: 'scheduledPublish', id: `${page.pageId}-p${b.publishSeq}-scheduledPublish`, now, extra: { publishSeq: b.publishSeq } }) }),
  };
}

export function planRunNow(i: { caller: CmsCaller; now: Date; system: Rec; redeliverAll: boolean; projectId?: string }): Rec {
  if (i.caller.role !== 'admin') fail('permission-denied');
  const last = i.system?.lastRedeliverAllAt ? Date.parse(isoOf(i.system.lastRedeliverAllAt)) : NaN;
  if (i.redeliverAll && Number.isFinite(last) && i.now.getTime() - last < HOUR) fail('resource-exhausted', 'redeliver-all-1h');
  const lastRedeliverAllAt = i.redeliverAll ? i.now.toISOString() : i.system?.lastRedeliverAllAt;
  return { ok: true, redeliverAll: i.redeliverAll, projectId: i.projectId, system: clean({ lastRedeliverAllAt }) };
}
