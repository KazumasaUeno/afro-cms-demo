import { daysBetween, shiftYmd } from '@/data/schedule';
import { isoToYmd, ymdToIso } from '@/features/projects/projectForm';

/**
 * スケジュールの案（案 B・ルール。docs/design/LIVE_SCHEDULE_AI_REQUIREMENTS.md §5・§6.1・§22 NC-1/NC-2/OQ-1/OQ-4）。
 * 入力欄の初期値にするだけで保存しない（Firestore に何も書かない）。React・Firebase を import しない純関数
 * （tests/unit/scheduleProposal.test.mjs が直接読む）。端末の時計は使わず today の値だけで決まる（AC-16）。
 * WBS は返さない（保存後に既存の defaultWbs・wbsStartOf で導く。§5「第 1 段は省略」・C-04）
 */

export interface ScheduleProposalInput {
  /** requirements.approvedAt（ISO） */
  approvedAt?: string;
  /** 今日（yyyy-mm-dd） */
  today: string;
  /** projects.launchDate（ISO） */
  launchDate?: string;
  /** 要件定義の回答 q-schedule（自由記述） */
  scheduleText?: string;
}

export type ScheduleReleaseFrom = 'launchDate' | 'q-schedule' | 'standard';

export interface ScheduleProposal {
  buildDue: string;
  deliveryDate: string;
  releaseDate: string;
  basis: { releaseFrom: ScheduleReleaseFrom; scheduleText?: string };
  warnings: string[];
  origin: 'rule';
}

/** 標準値（NC-2。既存 seedSchedule と同じ） */
export const SCHEDULE_STANDARD_DAYS = 120;
export const SCHEDULE_DELIVERY_BEFORE = 7;
export const SCHEDULE_BUILD_BEFORE = 30;
/** launchDate と q-schedule の差がこの日数以上なら warnings（OQ-1） */
export const SCHEDULE_WISH_GAP_DAYS = 15;
/** 根拠に出す原文の上限（AC-17） */
export const SCHEDULE_TEXT_SHOWN_MAX = 100;

const maxYmd = (a: string, b: string) => (a > b ? a : b);

/** 原文を表示用に切る（前後の空白を除き 100 字以内。超えたら 99 字＋…）。空なら undefined */
export function shownScheduleText(raw: string | undefined): string | undefined {
  const t = (raw ?? '').trim();
  if (!t) return undefined;
  const chars = [...t];
  return chars.length <= SCHEDULE_TEXT_SHOWN_MAX ? t : `${chars.slice(0, SCHEDULE_TEXT_SHOWN_MAX - 1).join('')}…`;
}

const jp = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return `${y}年${m}月${d}日`;
};

const pad = (n: number) => String(n).padStart(2, '0');
/** 年・月・日から yyyy-mm-dd（年は 2000〜2099、暦に無い日は null。Rules の reYmd と同じ範囲） */
function ymdOf(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2099 || m < 1 || m > 12) return null;
  const ymd = `${y}-${pad(m)}-${pad(d)}`;
  return ymdToIso(ymd) ? ymd : null;
}
const lastDay = (y: number, m: number) => new Date(y, m, 0).getDate();

/**
 * q-schedule の解釈（§6.1 の表。決定的）。日付の候補をすべて拾い、最も遅い日を返す（複数なら multiple）。
 * 読めない表現が混ざる（暦に無い日・13 月・2100 年）なら全体を「解釈できない」にする（外れたら標準へ）
 */
export function parseScheduleText(raw: string | undefined, today: string): { ymd: string; multiple: boolean } | null {
  const text = (raw ?? '').normalize('NFKC');
  if (!text.trim()) return null;
  const ty = Number(today.slice(0, 4));
  const found = new Set<string>();
  let bad = false;
  let year: number | undefined;
  // 年の無い月: 今日より後で最も近いその月（§16）
  const nearest = (m: number, day: (y: number) => number) => {
    for (const y of [ty, ty + 1]) {
      const v = ymdOf(y, m, Math.min(day(y), lastDay(y, m)));
      if (v && v > today) return v;
    }
    return null;
  };
  // 年の無い「M月D日」（m[7]）は §6.1 の表に無い＝「その他」なので解釈しない（月だけ拾って月末にしない。暦に無い「2月30日」も同じ）
  const re = /(?<!\d)(\d{4})\s*[年/-]\s*(\d{1,2})\s*[月/-]\s*(\d{1,2})(?!\d)\s*日?|(?:(?<!\d)(\d{4})\s*年\s*)?(?<!\d)(\d{1,2})\s*月\s*(?:(末|上旬|中旬|下旬|中|頃|ごろ)|(\d{1,2})\s*日)?|年度末/g;
  for (const m of text.matchAll(re)) {
    if (m[0] === '年度末') {
      const v = nearest(3, () => 31);
      if (v) found.add(v); else bad = true;
      continue;
    }
    if (m[1]) {
      year = Number(m[1]);
      const v = ymdOf(year, Number(m[2]), Number(m[3]));
      if (v) found.add(v); else bad = true;
      continue;
    }
    if (m[7]) { bad = true; continue; }
    if (m[4]) year = Number(m[4]);
    const mo = Number(m[5]);
    const part = m[6];
    const day = (y: number) => (part === '上旬' ? 10 : part === '中旬' ? 20 : lastDay(y, mo));
    if (mo < 1 || mo > 12) { bad = true; continue; }
    const v = year !== undefined ? ymdOf(year, mo, day(year)) : nearest(mo, day);
    if (v) found.add(v); else bad = true;
  }
  if (bad || found.size === 0) return null;
  const list = [...found].sort();
  return { ymd: list[list.length - 1], multiple: list.length > 1 };
}

/** 案 B: 開始日・公開予定日・納品予定日・制作の完了予定（§6.1） */
export function proposeSchedule(input: ScheduleProposalInput): ScheduleProposal {
  const { today } = input;
  const approvedYmd = input.approvedAt ? isoToYmd(input.approvedAt) : '';
  // 1. 開始日 S = max(承認の翌日, 今日)
  const start = approvedYmd ? maxYmd(shiftYmd(approvedYmd, 1), today) : today;
  const shown = shownScheduleText(input.scheduleText);
  const wish = parseScheduleText(input.scheduleText, today);
  const launch = input.launchDate ? isoToYmd(input.launchDate) : '';
  const warnings: string[] = [];

  // 2. 公開予定日 R
  let release: string;
  let from: ScheduleReleaseFrom;
  if (launch && launch > start) {
    release = launch;
    from = 'launchDate';
    if (wish && Math.abs(daysBetween(wish.ymd, launch)) >= SCHEDULE_WISH_GAP_DAYS) {
      warnings.push(`案件の公開予定日が、お客様の公開希望時期（「${shown ?? ''}」）と違います`);
    }
  } else if (launch) {
    release = shiftYmd(start, SCHEDULE_STANDARD_DAYS);
    from = 'standard';
    warnings.push(`案件の公開予定日（${jp(launch)}）が開始日より前のため、標準の期間（${SCHEDULE_STANDARD_DAYS} 日）で作りました`);
  } else if (wish && wish.ymd > start) {
    release = wish.ymd;
    from = 'q-schedule';
    if (wish.multiple) warnings.push('希望時期に複数の候補があります（最も遅い日にしました）');
  } else {
    release = shiftYmd(start, SCHEDULE_STANDARD_DAYS);
    from = 'standard';
    if (wish) warnings.push(`お客様の公開希望時期（「${shown ?? ''}」）が開始日より前のため、標準の期間（${SCHEDULE_STANDARD_DAYS} 日）で作りました`);
  }

  // 3. 納品予定日 D = R−7、制作の完了予定 B = R−30。B が S より前になる短納期は S〜R を標準と同じ比率で縮める
  const span = daysBetween(start, release);
  let buildDue = shiftYmd(release, -SCHEDULE_BUILD_BEFORE);
  let deliveryDate = shiftYmd(release, -SCHEDULE_DELIVERY_BEFORE);
  if (buildDue < start) {
    const ratio = (before: number) => Math.floor((span * (SCHEDULE_STANDARD_DAYS - before)) / SCHEDULE_STANDARD_DAYS);
    buildDue = shiftYmd(start, ratio(SCHEDULE_BUILD_BEFORE));
    deliveryDate = shiftYmd(start, ratio(SCHEDULE_DELIVERY_BEFORE));
    warnings.push(`標準（${SCHEDULE_STANDARD_DAYS} 日）より ${SCHEDULE_STANDARD_DAYS - span} 日短い期間です（制作・納品の予定を同じ比率で縮めました）`);
  }

  return {
    buildDue, deliveryDate, releaseDate: release,
    basis: { releaseFrom: from, ...(shown ? { scheduleText: shown } : {}) },
    warnings,
    origin: 'rule',
  };
}

/** 根拠の文（入力欄の helperText。§7） */
export function proposalBasisText(p: Pick<ScheduleProposal, 'basis'>): string {
  if (p.basis.releaseFrom === 'launchDate') return '案: 案件の公開予定日から';
  if (p.basis.releaseFrom === 'q-schedule') return `案: お客様の希望「${p.basis.scheduleText ?? ''}」から`;
  return `案: 標準 ${SCHEDULE_STANDARD_DAYS} 日${p.basis.scheduleText ? `（お客様の希望「${p.basis.scheduleText}」）` : ''}`;
}
