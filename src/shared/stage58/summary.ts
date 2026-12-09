// projects/{pid} の build / quality / operation の要約を、壊れた値に強く読む（無い・壊れた値は null）
import type { BuildSummary, OperationSummary, QualitySummary } from './types';

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const nat = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const iso = (v: unknown): string | undefined => {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && 'toDate' in v && typeof (v as { toDate: unknown }).toDate === 'function') return (v as { toDate: () => Date }).toDate().toISOString();
  return undefined;
};

export function buildSummaryOf(v: unknown): BuildSummary | null {
  const s = obj(v);
  if (!s || (s.status !== 'declared' && s.status !== 'requested' && s.status !== 'approved')) return null;
  return { status: s.status, ...(nat(s.revision) ? { revision: s.revision } : {}) };
}

export function qualitySummaryOf(v: unknown): QualitySummary | null {
  const s = obj(v);
  if (!s || (s.status !== 'draft' && s.status !== 'requested' && s.status !== 'completed')) return null;
  return { status: s.status, ...(nat(s.revision) ? { revision: s.revision } : {}), done: nat(s.done) ? s.done : 0, total: nat(s.total) ? s.total : 0 };
}

export function operationSummaryOf(v: unknown): OperationSummary | null {
  const s = obj(v);
  if (!s) return null;
  const d = obj(s.diagnosis);
  const acceptedAt = iso(s.acceptedAt);
  const siteLaunchedAt = iso(s.siteLaunchedAt);
  return {
    ...(acceptedAt ? { acceptedAt } : {}),
    ...(siteLaunchedAt ? { siteLaunchedAt } : {}),
    reviewCount: nat(s.reviewCount) ? s.reviewCount : 0,
    diagnosis: { count: d && nat(d.count) ? d.count : 0, ...(d && nat(d.lastCycle) ? { lastCycle: d.lastCycle } : {}) },
  };
}
