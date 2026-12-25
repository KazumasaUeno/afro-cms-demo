// Quota counters (port of functions/src/ai/quota.ts). Day / month are JST. Pure: callers persist the result inside a conditional Tx.
// project counter: {day, dayCount, month, monthCount} on the AIDRAFT#{kind} item. user-per-day + global-per-month: ONE usage item per org and month.
// DECISION [INFERENCE]: "global 200/month" is applied PER ORG (the item lives in the org partition; a cross-tenant counter would need a global credential and
// would let one tenant starve another). With the single in-house org today this equals the current value. See report.
import { ApiError } from '../../platform/errors.ts';
import { AI_QUOTA, AI_QUOTA_DESIGN, AI_QUOTA_SITEMAP } from './limits.ts';
import type { QuotaScope } from './limits.ts';

const JST_OFFSET_MS = 9 * 3600_000;
export const jstDay = (ms: number): string => new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 10);
export const jstMonth = (ms: number): string => jstDay(ms).slice(0, 7);
export const usageMonthKey = (day: string): string => day.slice(0, 7).replace('-', '');

export interface DraftQuota { day: string; dayCount: number; month: string; monthCount: number }
export interface UsageDoc { count: number; costMicroUsd: number; byDay: Record<string, number>; byUid: Record<string, number> }
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const mapOf = (v: unknown): Record<string, number> => {
  const o: Record<string, number> = {};
  if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, x] of Object.entries(v as Record<string, unknown>)) o[k] = num(x);
  return o;
};
export const readUsage = (it: Record<string, unknown> | null | undefined): UsageDoc => ({ count: num(it?.count), costMicroUsd: num(it?.costMicroUsd), byDay: mapOf(it?.byDay), byUid: mapOf(it?.byUid) });

export const userDayKey = (day: string, uid: string, scope: QuotaScope): string => (scope === 'requirements' ? `${day}:${uid}` : `${scope === 'designCopy' ? 'design' : scope}:${day}:${uid}`);
const capsOf = (scope: QuotaScope): { projectPerDay: number; projectPerMonth: number; userPerDay: number } => {
  switch (scope) {
    case 'requirements': return AI_QUOTA;
    case 'sitemap': return AI_QUOTA_SITEMAP;
    case 'designCopy': return AI_QUOTA_DESIGN;
    case 'diagnosis': throw new Error('diagnosis has its own per-cycle counter (jobs/diagnosis/plan.ts)');
  }
};
export function currentDraftQuota(q: unknown, day: string): DraftQuota {
  const o = (q && typeof q === 'object' && !Array.isArray(q) ? q : {}) as Record<string, unknown>;
  const month = day.slice(0, 7);
  return { day, dayCount: o.day === day ? num(o.dayCount) : 0, month, monthCount: o.month === month ? num(o.monthCount) : 0 };
}
/** details.scope (U5 screen wording): day = per-day cap, month = per-month cap, user = per-person daily cap, project = per-project cap without a calendar window (diagnosis cycle). details.quota keeps the fine-grained name. */
export type QuotaScopeName = 'day' | 'month' | 'project' | 'user';
const SCOPE_OF: Readonly<Record<string, QuotaScopeName>> = { 'project-day': 'day', 'project-month': 'month', 'user-day': 'user', 'global-month': 'month', cycle: 'project' };
export const quotaExceeded = (which: string): ApiError => new ApiError('RATE_LIMITED', { reason: 'QUOTA_EXCEEDED', details: { quota: which, ...(SCOPE_OF[which] ? { scope: SCOPE_OF[which] } : {}) } });

export function reserve(q: DraftQuota, usage: UsageDoc, uid: string, scope: QuotaScope): { quota: DraftQuota; usage: UsageDoc } {
  const caps = capsOf(scope);
  const key = userDayKey(q.day, uid, scope);
  if (q.dayCount >= caps.projectPerDay) throw quotaExceeded('project-day');
  if (q.monthCount >= caps.projectPerMonth) throw quotaExceeded('project-month');
  if ((usage.byUid[key] ?? 0) >= caps.userPerDay) throw quotaExceeded('user-day');
  if (usage.count >= AI_QUOTA.globalPerMonth) throw quotaExceeded('global-month');
  return {
    quota: { ...q, dayCount: q.dayCount + 1, monthCount: q.monthCount + 1 },
    usage: { ...usage, count: usage.count + 1, byDay: { ...usage.byDay, [q.day]: (usage.byDay[q.day] ?? 0) + 1 }, byUid: { ...usage.byUid, [key]: (usage.byUid[key] ?? 0) + 1 } },
  };
}
/** Give one back (keys of the day it was taken: job.quotaDay). Never below 0. */
export function refund(q: unknown, usage: UsageDoc, day: string, uid: string, scope: QuotaScope): { quota: DraftQuota | null; usage: UsageDoc } {
  const o = (q && typeof q === 'object' && !Array.isArray(q) ? q : {}) as Record<string, unknown>;
  const month = day.slice(0, 7);
  const quota = o.day === day || o.month === month
    ? { day: String(o.day ?? day), dayCount: o.day === day ? Math.max(0, num(o.dayCount) - 1) : num(o.dayCount), month: String(o.month ?? month), monthCount: o.month === month ? Math.max(0, num(o.monthCount) - 1) : num(o.monthCount) }
    : null;
  const key = userDayKey(day, uid, scope);
  const dec = (v: number | undefined): number => Math.max(0, (v ?? 0) - 1);
  return { quota, usage: { ...usage, count: dec(usage.count), byDay: { ...usage.byDay, [day]: dec(usage.byDay[day]) }, byUid: { ...usage.byUid, [key]: dec(usage.byUid[key]) } } };
}
