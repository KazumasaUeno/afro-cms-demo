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

export interface DiagnosisDue { id: string; cycle: number; dueYmd: string; overdueDays: number }
interface DueProject { id: string; operation?: { acceptedAt?: string; siteLaunchedAt?: string; diagnosis?: { count?: number; lastCycle?: number } } | null }

/** 期日（JST）に達した、その回が未診断の案件だけ。今の回 = max{n | 期日(n) <= 今日} */
export function diagnosisDueOf(projects: readonly DueProject[], now: Date): DiagnosisDue[] {
  const today = ymdOfInstant(now.getTime());
  const out: DiagnosisDue[] = [];
  for (const p of projects) {
    const op = p.operation;
    const originIso = op?.siteLaunchedAt ?? op?.acceptedAt;
    if (!op || !originIso) continue;
    const t = Date.parse(originIso);
    if (Number.isNaN(t)) continue;
    const origin = ymdOfInstant(t);
    let cycle = 0;
    for (let n = 1; n <= 600; n++) {
      if (addMonthsClamp(origin, 4 * n) <= today) cycle = n; else break;
    }
    if (cycle < 1 || (op.diagnosis?.lastCycle ?? 0) >= cycle) continue;
    const dueYmd = addMonthsClamp(origin, 4 * cycle);
    out.push({ id: p.id, cycle, dueYmd, overdueDays: Math.round(dayNum(today) - dayNum(dueYmd)) });
  }
  return out;
}
