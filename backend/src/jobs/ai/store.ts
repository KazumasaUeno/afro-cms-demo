// U3d storage layout (tenant partition T#{o}#P#{p}; all keys via TenantKeys / sk()):
//   AIDRAFT#{kind}            draft state: state, job{jobId,requestId,by,role,state,leaseUntil,quotaDay,inputHash,discardEdits}, quota, answersHash, configHash, generated{ref,at}, edited
//   AIOUT#{kind}#{jobId}      raw/parsed model output. requirements: no expiry. sitemap/designCopy/diagnosis: `ttl` (DynamoDB TTL, epoch s) + `expiresAt`; readers ALSO treat an expired item as absent
//   JOB#{jobId}               JobStatus (+ ttl 30 d)
//   T#{o}#USAGE#{yyyymm}      per-org monthly counter (user per day + global per month); T#{o}#USAGE#{yyyymm}-diag the diagnosis one
import { createHash } from 'node:crypto';
import { JOB_TTL_DAYS } from './limits.ts';
import { SCHEMA_VERSION } from '../../../contracts/index.ts';
import { ApiError } from '../../platform/errors.ts';
import { TenantKeys } from '../../platform/keys.ts';
import type { AttrValue, Item, Key, TxOp } from '../../platform/ports.ts';
import type { DataPort } from '../../api/common/data.ts';
import { K } from '../../api/project/common.ts';
import { versionedCreate, versionedUpdate } from '../../platform/versioned.ts';
import { readUsage, usageMonthKey } from './quota.ts';
import type { UsageDoc } from './quota.ts';

export const iso = (ms: number): string => new Date(ms).toISOString();
export const draftKey = (o: string, p: string, kind: string): Key => K(o, p, 'AIDRAFT', kind);
export const outKey = (o: string, p: string, kind: string, jobId: string): Key => K(o, p, 'AIOUT', kind, jobId);
export const jobKey = (o: string, p: string, jobId: string): Key => K(o, p, 'JOB', jobId);
export const usageKey = (o: string, day: string, diagnosis = false): Key => TenantKeys.orgUsage(o, usageMonthKey(day) + (diagnosis ? '-diag' : ''));
/** Deterministic: the same (org, project, route, Idempotency-Key) always yields the same id (a retry never creates a second job). */
export const deriveJobId = (o: string, p: string, route: string, reqId: string): string => `j${createHash('sha256').update(`${o}:${p}:${route}:${reqId}`).digest('hex').slice(0, 30)}`;
export const JOB_ID_RE = /^j[0-9a-f]{30}$/;

export interface W { orgId: string; actorSub: string; now: number }
const wc = (w: W) => ({ credential: 'tenant' as const, orgId: w.orgId, actorSub: w.actorSub, now: w.now });

export function jobCreateOp(w: W, p: string, jobId: string, kind: string, extra: Record<string, AttrValue> = {}): TxOp {
  return { op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:job', item: { ...jobKey(w.orgId, p, jobId), entity: 'JOB', schema_version: SCHEMA_VERSION, jobId, kind, state: 'queued', createdAt: iso(w.now), updatedAt: iso(w.now), createdBy: w.actorSub, ttl: Math.floor(w.now / 1000) + JOB_TTL_DAYS * 86400, ...extra } };
}
const ORDER = ['queued', 'running', 'succeeded', 'failed', 'canceled'];
/** States only move forward. Returns the Update op, or null when the job is already terminal / newer (a replayed step). */
export function jobAdvanceOp(w: W, p: string, cur: Item, to: 'running' | 'succeeded' | 'failed', extra: Record<string, AttrValue> = {}): TxOp | null {
  const from = String(cur.state);
  if (ORDER.indexOf(from) >= 2 || ORDER.indexOf(to) <= ORDER.indexOf(from)) return null;
  return { op: 'Update', table: 'main', key: jobKey(w.orgId, p, String(cur.jobId)), set: { state: to, updatedAt: iso(w.now), ...extra }, cond: { kind: 'attrEquals', attr: 'state', value: from }, label: 'state:job' };
}
export const jobErrorOf = (e: unknown, requestId: string): Record<string, AttrValue> => {
  const a = e instanceof ApiError ? e : new ApiError('INTERNAL');
  return { code: a.code, message: a.message, requestId, ...(a.reason ? { reason: a.reason } : {}) };
};

export async function readUsageItem(t: DataPort, o: string, day: string, diagnosis = false): Promise<{ item: Item | null; usage: UsageDoc }> {
  const item = await t.get('main', usageKey(o, day, diagnosis));
  return { item, usage: readUsage(item) };
}
/** Create or conditionally replace the counter fields (ver check => two concurrent reservations: one wins, the other 409). */
export function usageWriteOp(w: W, day: string, cur: Item | null, usage: UsageDoc, diagnosis = false): TxOp {
  const attrs: Record<string, AttrValue> = { count: usage.count, byDay: usage.byDay, byUid: usage.byUid };
  const key = usageKey(w.orgId, day, diagnosis);
  if (!cur) {
    const op = versionedCreate(wc(w), { table: 'main', key, attrs: { ...attrs, costMicroUsd: usage.costMicroUsd }, what: 'ai-usage' });
    if (op.op === 'Put') op.item.entity = 'AI_USAGE';
    return op;
  }
  return versionedUpdate(wc(w), { table: 'main', key, expectedVersion: Number(cur.ver ?? 1), set: attrs, what: 'ai-usage' });
}
export function draftWriteOp(w: W, p: string, kind: string, cur: Item | null, attrs: Record<string, AttrValue>, remove: string[] = []): TxOp {
  const key = draftKey(w.orgId, p, kind);
  if (!cur) {
    const op = versionedCreate(wc(w), { table: 'main', key, attrs: { kind, ...attrs }, what: 'ai-draft' });
    if (op.op === 'Put') op.item.entity = 'AI_DRAFT';
    return op;
  }
  return versionedUpdate(wc(w), { table: 'main', key, expectedVersion: Number(cur.ver ?? 1), set: attrs, ...(remove.length ? { remove } : {}), what: 'ai-draft' });
}
export const isExpired = (it: Item, now: number): boolean => typeof it.ttl === 'number' && it.ttl * 1000 <= now;
/** An expired output is absent even if DynamoDB TTL has not swept it yet (TTL lags up to 48 h). */
export async function readOutput(t: DataPort, o: string, p: string, kind: string, jobId: string, now: number): Promise<Item | null> {
  const it = await t.get('main', outKey(o, p, kind, jobId));
  return it && !isExpired(it, now) ? it : null;
}
export const jobIsLive = (job: unknown, now: number): boolean => {
  const j = (job && typeof job === 'object' && !Array.isArray(job) ? job : {}) as Record<string, unknown>;
  return j.state === 'running' && typeof j.leaseUntil === 'string' && Date.parse(j.leaseUntil) > now;
};
