// U3c tick: scheduled-publish arrivals + queued delivery jobs + lease recovery (+ admin redeliverAll). Scan-free: orgs from the global ORG#LIST feed, then ONE
// partition per org (T#o#CMSDUE / T#o#CMSJOBS, ascending by time; stop at the first item that is not due). Every write is conditional on the page `ver` / job `rev`,
// so a double fire (two ticks, a tick and the queue) is a no-op for the loser.
import { ApiError } from '../../platform/errors.ts';
import { tenantPk } from '../../platform/keys.ts';
import type { Logger } from '../../platform/redact.ts';
import { runTx } from '../../platform/tx.ts';
import type { DataPorts } from '../common/data.ts';
import { G } from '../common/model.ts';
import { msToIso } from '../../platform/env.ts';
import { ID_RE, isoOf, K } from './common.ts';
import type { Rec } from './common.ts';
import { runDeliver, JOB_ID_RE } from './delivery.ts';
import { ARRIVAL_LIMIT, DELIVERY_LIMIT, planScheduledArrival, SYSTEM_CALLER } from './plan.ts';
import type { ObjectStore } from './services.ts';
import { jobItem, opsFromPlan, readBundle, readProject } from './store.ts';

export const REDELIVER_LIMIT = 100;
const JOB_SCAN = 200;

export interface TickDeps { ports: DataPorts; objects?: (orgId: string) => ObjectStore; now(): number; log: Logger }
export interface TickOpts { orgId?: string; projectId?: string; redeliverAll?: boolean }
export interface TickSummary { orgs: number; arrivals: number; published: number; cancelled: number; skipped: number; delivered: number; recovered: number; redelivered: number }

const lostRace = (e: unknown): boolean => e instanceof ApiError && (e.code === 'VERSION_CONFLICT' || e.code === 'ALREADY_EXISTS' || e.code === 'CONFLICT');

export async function listOrgIds(ports: DataPorts): Promise<string[]> {
  const out: string[] = [];
  let cursor: string | undefined;
  do {
    const r = await ports.global().query({ table: 'main', index: 'GSI1', pk: 'ORG#LIST', limit: 100, ...(cursor ? { cursor } : {}) });
    for (const it of r.items) out.push(String(it.PK).slice('ORG#'.length));
    cursor = r.nextCursor;
  } while (cursor);
  return out;
}

export async function runTick(d: TickDeps, o: TickOpts = {}): Promise<TickSummary> {
  const sum: TickSummary = { orgs: 0, arrivals: 0, published: 0, cancelled: 0, skipped: 0, delivered: 0, recovered: 0, redelivered: 0 };
  const nowMs = d.now();
  const nowIso = msToIso(nowMs);
  const orgs = o.orgId ? [o.orgId] : await listOrgIds(d.ports);
  let redeliverLeft = REDELIVER_LIMIT;
  for (const org of orgs) {
    sum.orgs++;
    try {
      const t = d.ports.tenant(org);
      const store = d.objects?.(org);
      const env = { t, store, org, now: d.now, log: d.log };
      const toDeliver: { p: string; id: string }[] = [];
      // 1. arrivals
      const due = await t.query({ table: 'main', index: 'GSI1', pk: tenantPk(org, 'CMSDUE'), limit: ARRIVAL_LIMIT });
      let overdue = 0;
      for (const it of due.items) {
        const at = isoOf(it.scheduledAt);
        if (!at || at > nowIso) break; // ascending: nothing later is due
        const p = String(it.projectId), pageId = String(it.pageId);
        if (!ID_RE.test(p) || !ID_RE.test(pageId) || (o.projectId && o.projectId !== p)) continue;
        sum.arrivals++;
        if (Date.parse(at) <= nowMs - 30 * 60_000) overdue++;
        try {
          const [{ project, target }, b] = await Promise.all([readProject(t, org, p), readBundle(t, org, p, pageId)]);
          if (!b.page || b.page.status !== 'scheduled' || isoOf(b.page.scheduledAt) > nowIso) { sum.skipped++; continue; }
          const plan = planScheduledArrival({ project: { ...project, ...(typeof target?.mode === 'string' ? { publishMode: target.mode } : {}) }, page: b.page, draft: b.draft, now: new Date(nowMs) });
          await runTx(t, opsFromPlan(plan, b.page as never, { org, p, actor: SYSTEM_CALLER, now: nowMs }));
          const job = plan.job as Rec | null;
          if ((plan.event as Rec).action === 'scheduledPublish' && job) { sum.published++; toDeliver.push({ p, id: String(job.id) }); }
          else { sum.cancelled++; d.log.warn('cms.schedule.cancelled', { orgId: org, projectId: p, reason: (plan.event as Rec).reason }); }
        } catch (e) {
          if (lostRace(e)) { sum.skipped++; d.log.info('cms.tick.arrival-lost-race', { orgId: org, projectId: p }); } else d.log.error('cms.tick.arrival-failed', { orgId: org, projectId: p, errorCode: e instanceof ApiError ? e.code : 'unknown' });
        }
      }
      if (overdue > 0) d.log.warn('cms.tick.overdue', { orgId: org, count: overdue });
      // 2. queued deliveries (due) + running jobs whose lease expired
      const jobs = await t.query({ table: 'main', index: 'GSI1', pk: tenantPk(org, 'CMSJOBS'), limit: JOB_SCAN });
      let picked = 0;
      for (const it of jobs.items) {
        const p = String(it.projectId), id = String(it.id);
        if (!ID_RE.test(p) || !JOB_ID_RE.test(id) || (o.projectId && o.projectId !== p)) continue;
        const queued = it.state === 'queued' && isoOf(it.nextAttemptAt) <= nowIso;
        const expired = it.state === 'running' && isoOf(it.leaseUntil) < nowIso;
        if (!queued && !expired) continue;
        if (picked++ >= DELIVERY_LIMIT) break;
        if (expired) sum.recovered++;
        if (!toDeliver.some((x) => x.id === id && x.p === p)) toDeliver.push({ p, id });
      }
      // 3. redeliver every published page (admin) - new jobs, so a re-render of the current published copy
      if (o.redeliverAll) {
        const projects = o.projectId ? [o.projectId] : await projectIds(t, org);
        for (const p of projects) {
          let cursor: string | undefined;
          do {
            const r = await t.query({ table: 'main', pk: tenantPk(org, 'P', p), skPrefix: K.pagePrefix, limit: 100, ...(cursor ? { cursor } : {}) });
            for (const pg of r.items) {
              if (pg.hasPublished !== true || typeof pg.pageId !== 'string') continue;
              if (redeliverLeft <= 0) { d.log.warn('cms.tick.redeliver-truncated', { orgId: org, limit: REDELIVER_LIMIT }); break; }
              const id = `${pg.pageId}-p${Number(pg.publishSeq)}-all${nowMs}`.slice(0, 100);
              try {
                await runTx(t, [{ op: 'Put', table: 'main', item: jobItem({ org, p, actor: SYSTEM_CALLER, now: nowMs }, { id, kind: 'publish', pageId: pg.pageId, publishSeq: Number(pg.publishSeq), state: 'queued', attempts: 0, nextAttemptAt: nowIso, mode: 'dryrun', keys: [], createdAt: nowIso }), cond: { kind: 'notExists' }, label: 'create:cms-job' }]);
                redeliverLeft--; sum.redelivered++; toDeliver.push({ p, id });
              } catch (e) { if (!lostRace(e)) d.log.error('cms.tick.redeliver-failed', { orgId: org, projectId: p }); }
            }
            cursor = redeliverLeft > 0 ? r.nextCursor : undefined;
          } while (cursor);
        }
      }
      for (const j of toDeliver) {
        try { const r = await runDeliver({ ...env, p: j.p }, j.id); if (r.state !== 'skipped') sum.delivered++; } catch (e) { d.log.error('cms.tick.deliver-failed', { orgId: org, projectId: j.p, errorCode: e instanceof ApiError ? e.code : 'unknown' }); }
      }
    } catch (e) { d.log.error('cms.tick.org-failed', { orgId: org, errorCode: e instanceof ApiError ? e.code : 'unknown' }); }
  }
  d.log.info('cms.tick', { ...sum });
  return sum;
}

async function projectIds(t: ReturnType<DataPorts['tenant']>, org: string): Promise<string[]> {
  const out: string[] = [];
  let cursor: string | undefined;
  do {
    const r = await t.query({ table: 'main', index: 'GSI1', pk: tenantPk(org, 'PROJECTS'), limit: 100, ...(cursor ? { cursor } : {}) });
    for (const it of r.items) { const m = /^T#org-[a-z0-9-]+#P#([^#]+)$/.exec(String(it.PK)); if (m) out.push(m[1] as string); }
    cursor = r.nextCursor;
  } while (cursor);
  return out;
}

/** org of a project (global map), or null */
export async function orgOfProject(ports: DataPorts, p: string): Promise<string | null> {
  const m = await ports.global().get('main', G.projMap(p));
  return m && typeof m.orgId === 'string' ? m.orgId : null;
}
