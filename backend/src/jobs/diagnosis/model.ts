// Diagnosis model (pure + key builders). Storage (tenant partition T#{o}#P#{p}):
//   DIAG#{d{cycle}-{seq}}     the in-house diagnosis (versioned; created by the worker). createdAt = the diagnosis time (`at` in responses)
//   REPORT#{id}               the customer copy (allowlist). Created ONLY by projects.diagnoses.share
//   AIDRAFT#diagnosis         job lease + per-cycle quota {cycle, cycleCount} (same item family as the AI drafts; no AI output)
//   JOB#{jobId}               JobStatus
//   DIAGDUE                   next automatic diagnosis (GSI1 T#{o}#DIAGDUE / {dueYmd}#{p}); written on quality complete and after each saved diagnosis
import { deriveIndexKeys } from '../../platform/keys.ts';
import type { Key, TxOp } from '../../platform/ports.ts';
import { SCHEMA_VERSION } from '../../../contracts/index.ts';
import { K } from '../../api/project/common.ts';
import { ApiError } from '../../platform/errors.ts';
import { quotaExceeded } from '../ai/quota.ts';
import { AI_QUOTA_DIAGNOSIS } from '../ai/limits.ts';
import { addMonthsClamp, diagnosisCycleOf, diagnosisOriginYmd, jstYmd, nextDiagnosisDueYmd } from './due.ts';
import type { OpLike } from './due.ts';
import type { DiagCheck } from '../ai/runtime.ts';

export const DIAGNOSIS_ID_RE = /^d\d{1,3}-\d{1,2}$/;
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** After this many failed automatic attempts of one cycle the project is paused (no more automatic tries) and AFRO is told. */
export const AUTO_MAX_FAILURES = 3;
export const DIAG_LIST_LIMIT = 200;

export const diagKey = (o: string, p: string, id: string): Key => K(o, p, 'DIAG', id);
export const reportKey = (o: string, p: string, id: string): Key => K(o, p, 'REPORT', id);
export const dueKey = (o: string, p: string): Key => K(o, p, 'DIAGDUE');

/** The DIAGDUE Put (unconditional overwrite: the latest origin / cycle wins). `failures` restarts for a new due day. */
export function dueItemOp(o: string, p: string, dueYmd: string, nowIso: string, extra: Record<string, number | boolean> = {}): TxOp {
  const idx = deriveIndexKeys('DIAG_DUE', { orgId: o, projectId: p, at: dueYmd }, 'tenant');
  return { op: 'Put', table: 'main', label: 'state:diag-due', item: { ...dueKey(o, p), ...idx, entity: 'DIAG_DUE', schema_version: SCHEMA_VERSION, projectId: p, dueYmd, failures: 0, updatedAt: nowIso, ...extra } };
}
/** First due day for a project that has just been accepted (quality complete): acceptance day + 4 months. */
export const firstDueYmd = (acceptedAtIso: string): string | null => { const o = diagnosisOriginYmd({ acceptedAt: acceptedAtIso }); return o === null ? null : addMonthsClamp(o, 4); };

export interface PlanProject { siteUrl?: string; operation?: OpLike | null }
export interface PlanQuota { cycle?: number; cycleCount?: number }
export type PlanFail = 'not-operation' | 'no-site-url' | 'job-running' | 'cycle-cap';
export type PlanResult = { ok: true; cycle: number; seq: number; diagnosisId: string; quota: { cycle: number; cycleCount: number } } | { ok: false; code: PlanFail };
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
/** AI is never used by this unit (Q-AWS-007: diagnosis AI off), so only the per-cycle counter exists (3 per project per cycle). */
export function planDiagnosis(i: { project: PlanProject; now: Date; quota: PlanQuota | null | undefined; jobRunning: boolean }): PlanResult {
  const fail = (code: PlanFail): PlanResult => ({ ok: false, code });
  if (!i.project.operation || typeof i.project.operation !== 'object') return fail('not-operation');
  const cycle = diagnosisCycleOf(i.project.operation, i.now);
  if (cycle === null) return fail('not-operation');
  if (typeof i.project.siteUrl !== 'string' || i.project.siteUrl.trim() === '') return fail('no-site-url');
  if (i.jobRunning) return fail('job-running');
  const cycleCount = i.quota && i.quota.cycle === cycle ? count(i.quota.cycleCount) : 0;
  if (cycleCount >= AI_QUOTA_DIAGNOSIS.perCycle) return fail('cycle-cap');
  const seq = cycleCount + 1;
  return { ok: true, cycle, seq, diagnosisId: `d${cycle}-${seq}`, quota: { cycle, cycleCount: seq } };
}
export function planError(code: PlanFail): ApiError {
  switch (code) {
    case 'cycle-cap': return quotaExceeded('cycle');
    case 'job-running': return new ApiError('CONFLICT', { details: { reason: 'already-running' } });
    default: return new ApiError('CONFLICT', { details: { reason: code } });
  }
}

/** Basic-check-only diagnosis attributes (no AI: costMicroUsd 0, not shared). `at` = createdAt of the item. */
export function basicDiagnosisAttrs(x: { cycle: number; seq: number; byUid: string; byName: string; targetUrls: readonly string[]; checks: readonly DiagCheck[] }) {
  const evaluated = x.checks.filter((k) => k.ok !== null);
  return {
    diagnosisId: `d${x.cycle}-${x.seq}`, cycle: x.cycle, seq: x.seq, byUid: x.byUid, byName: x.byName, targetUrls: [...x.targetUrls],
    checks: x.checks.map((k) => ({ id: k.id, ok: k.ok, display: k.display })),
    basic: { passed: evaluated.filter((k) => k.ok === true).length, total: evaluated.length }, costMicroUsd: 0, shared: false,
  };
}
/** operation.diagnosis after a diagnosis is saved (count+1, lastCycle = max; an older cycle never moves it back). Input is not mutated. */
export function applyDiagnosisSaved(op: Record<string, unknown>, saved: { cycle: number; id: string; at: string }): Record<string, unknown> {
  const prev = (op.diagnosis && typeof op.diagnosis === 'object' ? op.diagnosis : {}) as Record<string, unknown>;
  return { ...op, diagnosis: { count: count(prev.count) + 1, lastCycle: Math.max(count(prev.lastCycle), saved.cycle), lastAt: saved.at, lastId: saved.id } };
}
/** The due day after a saved diagnosis (null when the origin is unreadable). */
export const dueAfterSave = (op: OpLike, nowMs: number): string | null => nextDiagnosisDueYmd(op, new Date(nowMs));
export { jstYmd };

const str = (v: unknown, max: number): string => (typeof v === 'string' ? [...v].slice(0, max).join('') : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** The customer copy: allowlist only (no cost, model, runner, fetched URLs). Basic checks only (no AI in this unit). */
export function buildReportAttrs(d: Record<string, unknown>, sharedAtIso: string): Record<string, unknown> {
  const checks = Array.isArray(d.checks) ? d.checks.slice(0, 40) : [];
  const b = d.basic && typeof d.basic === 'object' ? (d.basic as Record<string, unknown>) : null;
  return {
    diagnosisId: str(d.diagnosisId, 20), cycle: num(d.cycle), seq: num(d.seq), diagnosedAt: str(d.createdAt, 40), sharedAt: sharedAtIso,
    checks: checks.filter((k) => !!k && typeof k === 'object').map((k) => { const o = k as Record<string, unknown>; return { id: str(o.id, 20), ok: typeof o.ok === 'boolean' ? o.ok : null, display: str(o.display, 80) }; }),
    ...(b ? { basic: { passed: num(b.passed), total: num(b.total) } } : {}),
  };
}
