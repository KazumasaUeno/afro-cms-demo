// 診断の期限（AC-I03）。起点 = siteLaunchedAt ?? acceptedAt の JST 暦日。第 n 回 = 起点 + 4n か月（月末へ丸め）
const DAY = 86400000;
const JST = 9 * 3600000;

const ymdOfInstant = (ms: number): string => new Date(ms + JST).toISOString().slice(0, 10);
const dayNum = (ymd: string): number => Date.parse(`${ymd}T00:00:00Z`) / DAY;

/** yyyy-mm-dd に n か月足す。存在しない日は月末へ丸める */
export function addMonthsClamp(ymd: string, months: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const idx = y * 12 + (m - 1) + months;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** ISO 文字列・Date・Timestamp（toMillis）・ミリ秒 → ミリ秒（読めなければ null） */
export function toMillisLoose(v: unknown): number | null {
  if (typeof v === 'string') { const t = Date.parse(v); return Number.isNaN(t) ? null : t; }
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.getTime();
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const m = (v as { toMillis?: unknown } | null | undefined)?.toMillis;
  return typeof m === 'function' ? (v as { toMillis: () => number }).toMillis() : null;
}

/** 起点（JST 暦日 yyyy-mm-dd）。siteLaunchedAt が読めればそれ、無い・読めなければ acceptedAt（公開の段階を飛ばす運用は acceptedAt だけ）。どちらも無ければ null */
export function diagnosisOriginYmd(op: { siteLaunchedAt?: unknown; acceptedAt?: unknown } | null | undefined): string | null {
  const t = toMillisLoose(op?.siteLaunchedAt) ?? toMillisLoose(op?.acceptedAt);
  return t === null ? null : ymdOfInstant(t);
}

/** 今の回: 起点 + 4n か月の期日が今日以前の最大の n（第 1 回の期日前は 0）。起点が読めなければ null */
export function diagnosisCycleOf(op: { siteLaunchedAt?: unknown; acceptedAt?: unknown } | null | undefined, now: Date): number | null {
  const origin = diagnosisOriginYmd(op);
  if (origin === null) return null;
  const today = ymdOfInstant(now.getTime());
  let cycle = 0;
  for (let n = 1; n <= 600; n++) {
    if (addMonthsClamp(origin, 4 * n) <= today) cycle = n; else break;
  }
  return cycle;
}

/** 次の期日（今の回の次。診断の有無に関わらず起点から数える）。起点が無ければ null */
export function nextDiagnosisDueYmd(op: { siteLaunchedAt?: unknown; acceptedAt?: unknown; diagnosis?: { lastCycle?: number } } | null | undefined, now: Date): string | null {
  const origin = diagnosisOriginYmd(op);
  const cycle = diagnosisCycleOf(op, now);
  if (origin === null || cycle === null) return null;
  const last = op?.diagnosis?.lastCycle ?? 0;
  return addMonthsClamp(origin, 4 * Math.max(cycle < 1 ? 1 : last >= cycle ? cycle + 1 : cycle, 1));
}

export interface DiagnosisDue { id: string; cycle: number; dueYmd: string; overdueDays: number }
interface DueProject { id: string; operation?: { acceptedAt?: unknown; siteLaunchedAt?: unknown; diagnosis?: { count?: number; lastCycle?: number } } | null }

/** 期日（JST）に達した、その回が未診断の案件だけ。今の回 = max{n | 期日(n) <= 今日} */
export function diagnosisDueOf(projects: readonly DueProject[], now: Date): DiagnosisDue[] {
  const today = ymdOfInstant(now.getTime());
  const out: DiagnosisDue[] = [];
  for (const p of projects) {
    const op = p.operation;
    const origin = diagnosisOriginYmd(op);
    if (!op || !origin) continue;
    const cycle = diagnosisCycleOf(op, now) ?? 0;
    if (cycle < 1 || (op.diagnosis?.lastCycle ?? 0) >= cycle) continue;
    const dueYmd = addMonthsClamp(origin, 4 * cycle);
    out.push({ id: p.id, cycle, dueYmd, overdueDays: Math.round(dayNum(today) - dayNum(dueYmd)) });
  }
  return out;
}
