/**
 * 診断の依頼の判定（純関数。firebase を import しない。LIVE_STAGES_5_8_DATA.md §7.2・§7.3、AC-I01・I04・I06・I11、NC-D1）。
 * callable（request.ts）が TX で読んだ値を渡し、返った結果で予約と job を書く。認可は呼び出し側が accounts から作った caller に当てる
 * （クライアントの申告は使わない。assigneeUid は TX で読んだ案件の memberUids から呼び出し側が決める）。
 */
import { addMonthsClamp } from '../shared/diagnosis/due';
import { AI_QUOTA_DIAGNOSIS } from '../ai/limits';

export interface PlanCaller { uid: string; role: string; active?: boolean }
export interface PlanProject {
  id: string;
  /** 呼び出し者が担当なら呼び出し者の uid（担当でなければ undefined・別の uid）。developer の認可はこれだけで決まる */
  assigneeUid?: string;
  siteUrl?: string;
  operation?: { acceptedAt?: unknown; siteLaunchedAt?: unknown; diagnosis?: { count?: number; lastCycle?: number } } | null;
}

export type PlanFailCode =
  | 'forbidden' | 'bad-request-id' | 'not-operation' | 'no-site-url' | 'job-running' | 'cycle-cap' | 'global-cap';

export interface PlanInput {
  caller: PlanCaller | null;
  project: PlanProject;
  /** 'internal' | 'on' だけ AI を使う。それ以外（未設定・不明）は AI を呼ばない（fail closed） */
  mode: string | undefined;
  now: Date;
  requestId: unknown;
  /** aiDrafts/diagnosis.quota（回ごとの数え） */
  quota: { cycle?: number; cycleCount?: number } | null | undefined;
  job: { state?: string } | null | undefined;
  /** aiDiagnosisUsage/{その月}.count */
  globalCount: number;
}

export type PlanResult =
  | {
    ok: true;
    cycle: number;
    seq: number;
    diagnosisId: string;
    useAi: boolean;
    /** 回ごとの数え（AI の有無によらず 1 回分を数える。取得失敗では戻す） */
    quota: { cycle: number; cycleCount: number };
    /** AI を使うときだけ（全体の月の数を同じ予約で数える）。off は無し */
    reserve: { cycleCount: number; globalCount: number } | null;
  }
  | { ok: false; code: PlanFailCode };

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const JST_MS = 9 * 3600000;
const ymdOf = (ms: number): string => new Date(ms + JST_MS).toISOString().slice(0, 10);

/** 全体の月の鍵（JST の暦月 'yyyymm'。aiDiagnosisUsage・aiUsage の文書 ID と同じ） */
export function usageMonthKey(now: Date): string {
  return ymdOf(now.getTime()).slice(0, 7).replace('-', '');
}

/** AI を使う mode か（'internal' | 'on' の完全一致だけ。空白・大文字・不明は使わない） */
export function modeUsesAi(mode: unknown): boolean {
  return mode === 'internal' || mode === 'on';
}

/**
 * 今の回: 起点（siteLaunchedAt ?? acceptedAt の JST 暦日）＋ 4n か月の期日（月末へ丸め）が今日以前の最大の n。第 1 回の期日前は 0（NC-D3）。
 * 起点が読めなければ null
 */
export function currentCycle(operation: PlanProject['operation'], now: Date): number | null {
  const originIso = operation?.siteLaunchedAt ?? operation?.acceptedAt;
  const t = toMs(originIso);
  if (t === null) return null;
  const origin = ymdOf(t);
  const today = ymdOf(now.getTime());
  let cycle = 0;
  for (let n = 1; n <= 600; n += 1) {
    if (addMonthsClamp(origin, 4 * n) <= today) cycle = n;
    else break;
  }
  return cycle;
}

/** ISO 文字列・Date・Timestamp（toMillis）・ミリ秒 → ミリ秒（読めなければ null） */
function toMs(v: unknown): number | null {
  if (typeof v === 'string') {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const m = (v as { toMillis?: () => number } | null | undefined)?.toMillis;
  return typeof m === 'function' ? (v as { toMillis: () => number }).toMillis() : null;
}

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

export function planDiagnosisRequest(i: PlanInput): PlanResult {
  const fail = (code: PlanFailCode): PlanResult => ({ ok: false, code });
  const c = i.caller;
  // ① 認可（admin、または担当の developer。無効アカウントは不可）
  if (!c || c.active !== true) return fail('forbidden');
  const allowed = c.role === 'admin' || (c.role === 'developer' && typeof i.project.assigneeUid === 'string' && i.project.assigneeUid === c.uid);
  if (!allowed) return fail('forbidden');
  // ② 入力・段階
  if (typeof i.requestId !== 'string' || !UUID_V4.test(i.requestId)) return fail('bad-request-id');
  if (!i.project.operation || typeof i.project.operation !== 'object') return fail('not-operation');
  const cycle = currentCycle(i.project.operation, i.now);
  if (cycle === null) return fail('not-operation');
  if (typeof i.project.siteUrl !== 'string' || i.project.siteUrl.trim() === '') return fail('no-site-url');
  // ③ 同時押し（AC-I11）
  if (i.job?.state === 'running') return fail('job-running');
  // ④ 上限（回ごとに数え直す。AI の有無によらず 1 回の診断として数える）
  const cycleCount = i.quota && i.quota.cycle === cycle ? count(i.quota.cycleCount) : 0;
  if (cycleCount >= AI_QUOTA_DIAGNOSIS.perCycle) return fail('cycle-cap');
  const useAi = modeUsesAi(i.mode);
  if (useAi && count(i.globalCount) >= AI_QUOTA_DIAGNOSIS.globalPerMonth) return fail('global-cap');
  const seq = cycleCount + 1;
  return {
    ok: true,
    cycle,
    seq,
    diagnosisId: `d${cycle}-${seq}`,
    useAi,
    quota: { cycle, cycleCount: seq },
    reserve: useAi ? { cycleCount: seq, globalCount: count(i.globalCount) + 1 } : null,
  };
}

export interface BasicCheck { id: string; ok: boolean | null; display: string }

/** 基本チェックだけの診断（AI を呼ばない。NC-D1）。ai は持たない・費用 0・未公開 */
export function buildBasicDiagnosis(x: { cycle: number; seq: number; at: unknown; byUid: string; byName: string; targetUrls: readonly string[]; checks: readonly BasicCheck[] }) {
  const evaluated = x.checks.filter((k) => k.ok !== null);
  return {
    schemaVersion: 1 as const,
    id: `d${x.cycle}-${x.seq}`,
    cycle: x.cycle,
    seq: x.seq,
    at: x.at,
    byUid: x.byUid,
    byName: x.byName,
    targetUrls: [...x.targetUrls],
    checks: x.checks.map((k) => ({ id: k.id, ok: k.ok, display: k.display })),
    basic: { passed: evaluated.filter((k) => k.ok === true).length, total: evaluated.length },
    costMicroUsd: 0,
    shared: false,
  };
}
