// Diagnosis due dates (port of functions/src/shared/diagnosis/due.ts, same behavior). Origin = siteLaunchedAt ?? acceptedAt (JST calendar day); cycle n is due at origin + 4n months (clamped to month end).
const DAY = 86400000;
const JST = 9 * 3600000;
const ymdOfInstant = (ms: number): string => new Date(ms + JST).toISOString().slice(0, 10);
export const jstYmd = ymdOfInstant;

export function addMonthsClamp(ymd: string, months: number): string {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  const idx = y * 12 + (m - 1) + months;
  const ny = Math.floor(idx / 12), nm = (idx % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
/** ISO string / Date / epoch ms -> ms (null when unreadable). */
export function toMillisLoose(v: unknown): number | null {
  if (typeof v === 'string') { const t = Date.parse(v); return Number.isNaN(t) ? null : t; }
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.getTime();
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  return null;
}
export interface OpLike { siteLaunchedAt?: unknown; acceptedAt?: unknown; diagnosis?: { count?: number; lastCycle?: number } | null }
export function diagnosisOriginYmd(op: OpLike | null | undefined): string | null {
  const t = toMillisLoose(op?.siteLaunchedAt) ?? toMillisLoose(op?.acceptedAt);
  return t === null ? null : ymdOfInstant(t);
}
/** Current cycle: the largest n whose due day is <= today (0 before the first due day). null when the origin is unreadable. */
export function diagnosisCycleOf(op: OpLike | null | undefined, now: Date): number | null {
  const origin = diagnosisOriginYmd(op);
  if (origin === null) return null;
  const today = ymdOfInstant(now.getTime());
  let cycle = 0;
  for (let n = 1; n <= 600; n++) { if (addMonthsClamp(origin, 4 * n) <= today) cycle = n; else break; }
  return cycle;
}
/** Next due day (after the cycle already diagnosed). null without an origin. */
export function nextDiagnosisDueYmd(op: OpLike | null | undefined, now: Date): string | null {
  const origin = diagnosisOriginYmd(op);
  const cycle = diagnosisCycleOf(op, now);
  if (origin === null || cycle === null) return null;
  const last = op?.diagnosis?.lastCycle ?? 0;
  return addMonthsClamp(origin, 4 * Math.max(cycle < 1 ? 1 : last >= cycle ? cycle + 1 : cycle, 1));
}
export const dayNum = (ymd: string): number => Date.parse(`${ymd}T00:00:00Z`) / DAY;
