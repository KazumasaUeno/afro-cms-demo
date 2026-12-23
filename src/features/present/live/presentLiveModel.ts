/**
 * ライブ提案（/present/live。PRESENT_LIVE_PLAN §2・§8 U6）の画面の判定（純粋関数だけ。React・Firebase を import しない）。
 * tests/unit/presentLiveUi.test.mjs が直接 import する。
 * - 段（step）の進み方は reducer（liveReducer）。サーバの run の状態（onSnapshot）で前へ進め、戻る・選ぶは画面の操作
 * - エラーは種別のコード（PresentErrorCode）だけを扱い、文言は契約の presentErrorMessage（サーバの例外文を出さない。§7 SEC-M6）
 * - iframe の sandbox と CSP（§7）。サーバ（U2・U3）が CSP meta を入れるが、画面でも先頭に同じ meta を足す（多重の CSP は両方が効く＝緩まない）
 */
import type { AfterPhotos } from './afterImages';
import {
  AVATAR_FRAME_SANDBOX, AVATAR_MSG, FRAME_ORIGIN_EMULATOR, FRAME_ORIGIN_PROD, FRAME_PATH,
} from '@/shared/ai/siteAvatar';
import {
  PRESENT_AFTER_CSP,
  PRESENT_NEW_SITE_LIMITS,
  PRESENT_SITE_TYPE_LABELS,
  PRESENT_VARIANT_INDEXES,
  isPresentCapError,
  isPresentDesignPickDoc,
  isPresentErrorCode,
  isPresentSiteType,
  presentErrorMessage,
  presentQuestionsFor,
  presentRunKind,
  isPresentPhotoMetas,
  presentFreeDesignOf,
  sniffImageMime,
  validateAnswers,
  validateNewSiteInput,
  validatePresentDesign,
  type PresentAnswers,
  type PresentCostView,
  type PresentDesignPick,
  type PresentErrorCode,
  type PresentNewSiteDoc,
  type PresentNewSiteReference,
  type PresentQuestion,
  type PresentRunKind,
  type PresentNewSiteType,
  type PresentRetryTarget,
  type PresentRunDoc,
  type PresentRunState,
  type PresentVariantDoc,
  type PresentVariantIndex,
  isPresentSiteStyle,
  presentVariantDocKind,
  presentWantsMobile,
  type PresentMobileDoc,
} from '@/shared/ai/presentContract';
import { PRESENT_PRIMARY_SWATCHES, presentAnswerHex, resolvePresentVariantPalettes, type PresentVariantPalettes } from '@/shared/ai/presentPalette';
import type { PresentPdfInput } from './pdf';
import { HOTSPOT_MAX } from './showcase/showcaseModel';

// ---------------------------------------------------------------------------
// 段（Intro → URL → Hearing → Generating → BeforeAfter → Closing）。0.60.0 C1: ④ 3 案の一覧の段（designs）はなくした（案は Before/After の案ボタンで選ぶ）。
// 2026-12-08: PDF の段もなくした（PDF のダウンロードと削除は BeforeAfter で行う）
// ---------------------------------------------------------------------------

export const LIVE_STEPS = ['intro', 'url', 'hearing', 'generating', 'beforeAfter', 'closing'] as const;
export type LiveStep = (typeof LIVE_STEPS)[number];

export const LIVE_STEP_LABEL: Record<LiveStep, string> = {
  intro: 'はじめに',
  // 0.63.0: ①はリニューアル（今のページ）と新設（参考サイト）の両方
  url: 'サイトの入力',
  hearing: 'ヒアリング',
  generating: 'AIが作成中',
  beforeAfter: 'ビフォーアフター',
  closing: 'おわりに',
};

export interface LiveUiState {
  step: LiveStep;
  runId: string | null;
  /** 押している間（callable の応答待ち）。二重押しを止める */
  busy: boolean;
  error: PresentErrorCode | null;
  /** cap-* のときサーバが添えた金額（AC15） */
  errorCost: PresentCostView | null;
  /** 上限に達した（AC15。生成のボタンを止める。結果と PDF は使える）。run が変わるまで残す */
  capped: boolean;
  /** Before/After と PDF の対象の案 */
  chosen: PresentVariantIndex | null;
  /** PDF を作れた（AC7・AC18。削除の確認はこの後だけ） */
  pdfDone: boolean;
}

export const initialLiveState: LiveUiState = { step: 'intro', runId: null, busy: false, error: null, errorCost: null, capped: false, chosen: null, pdfDone: false };

export type LiveAction =
  | { type: 'begin' }
  | { type: 'request' }
  | { type: 'started'; runId: string }
  | { type: 'done' }
  | { type: 'failed'; code: PresentErrorCode; cost?: PresentCostView | null }
  | { type: 'clearError' }
  | { type: 'reopen'; runId: string; state: PresentRunState }
  | { type: 'run'; run: Pick<PresentRunDoc, 'state'> | null }
  | { type: 'choose'; index: PresentVariantIndex }
  | { type: 'go'; step: LiveStep }
  | { type: 'pdfDone' }
  | { type: 'deleted' }
  | { type: 'reset' };

/** 開き直した run の状態から出す段（AC9「最近のライブ提案」） */
export function stepForRunState(state: PresentRunState): LiveStep {
  if (state === 'fetched' || state === 'hearing') return 'hearing';
  if (state === 'generating' || state === 'failed') return 'generating';
  if (state === 'ready') return 'beforeAfter';
  return 'intro';
}

const ORDER = (s: LiveStep): number => LIVE_STEPS.indexOf(s);

export function liveReducer(s: LiveUiState, a: LiveAction): LiveUiState {
  switch (a.type) {
    case 'begin':
      return { ...s, step: 'url', error: null, errorCost: null };
    case 'request':
      return s.busy ? s : { ...s, busy: true, error: null, errorCost: null };
    case 'started':
      return { ...initialLiveState, step: 'hearing', runId: a.runId };
    case 'done':
      return { ...s, busy: false };
    case 'failed': {
      const capped = s.capped || isPresentCapError(a.code);
      // 削除済み・期限切れ・削除中の run は持ち続けない（最初からやり直す）
      if (a.code === 'not-found' || a.code === 'deleting') return { ...initialLiveState, error: a.code };
      return { ...s, busy: false, error: a.code, errorCost: a.cost ?? null, capped };
    }
    case 'clearError':
      return { ...s, error: null, errorCost: null };
    case 'reopen':
      return { ...initialLiveState, runId: a.runId, step: stepForRunState(a.state) };
    case 'run': {
      if (!s.runId || s.step === 'closing') return s;
      if (!a.run) return { ...initialLiveState, error: 'not-found' };
      const st = a.run.state;
      if (st === 'deleting') return { ...initialLiveState, error: 'deleting' };
      // 前へ進めるだけ（画面で戻った段・選んでいる段をサーバの状態で巻き戻さない）
      const target = stepForRunState(st);
      if (ORDER(target) > ORDER(s.step) && ORDER(s.step) >= ORDER('url') && ORDER(s.step) <= ORDER('generating')) return { ...s, step: target };
      return s;
    }
    case 'choose':
      return { ...s, chosen: a.index };
    case 'go':
      return { ...s, step: a.step, error: null, errorCost: null };
    case 'pdfDone':
      return { ...s, pdfDone: true, error: null, errorCost: null };
    case 'deleted':
      return { ...initialLiveState, step: 'closing' };
    case 'reset':
      return initialLiveState;
  }
}

// ---------------------------------------------------------------------------
// 押せるか（AC15・AC17）
// ---------------------------------------------------------------------------

/** callable を呼ぶボタン（オフライン・応答待ちは押せない。AC17） */
export const canCall = (online: boolean, busy: boolean): boolean => online && !busy;
/** AI を使う（生成・作り直す）ボタン。上限に達したら押せない（AC15） */
export const canGenerate = (online: boolean, busy: boolean, capped: boolean): boolean => canCall(online, busy) && !capped;

// ---------------------------------------------------------------------------
// エラー（callable の HttpsError → 種別のコード）
// ---------------------------------------------------------------------------

const FN_CODE: Record<string, PresentErrorCode> = {
  'permission-denied': 'permission-denied',
  unauthenticated: 'permission-denied',
  'not-found': 'not-found',
  unavailable: 'unavailable',
  'deadline-exceeded': 'ai-timeout',
  'resource-exhausted': 'rate-limited',
  'invalid-argument': 'bad-request',
  'failed-precondition': 'bad-state',
};

const isCost = (v: unknown): v is PresentCostView =>
  typeof v === 'object' && v !== null && typeof (v as PresentCostView).runJpy === 'number' && typeof (v as PresentCostView).monthJpy === 'number';

/**
 * callable の失敗を種別のコードへ。正は HttpsError の details.code（契約の PresentErrorDetails）。
 * 無ければ Firebase の code（functions/xxx）から。例外の message は使わない（画面に出さない）
 */
export function presentErrorFrom(e: unknown): { code: PresentErrorCode; cost: PresentCostView | null } {
  if (typeof e !== 'object' || e === null) return { code: 'internal', cost: null };
  const o = e as { code?: unknown; details?: unknown };
  const d = o.details as { code?: unknown; cost?: unknown } | undefined;
  if (d && isPresentErrorCode(d.code)) return { code: d.code, cost: isCost(d.cost) ? d.cost : null };
  if (isPresentErrorCode(o.code)) return { code: o.code, cost: null };
  const fn = typeof o.code === 'string' ? o.code.replace(/^functions\//, '') : '';
  return { code: FN_CODE[fn] ?? 'internal', cost: null };
}

/** run が failed のとき「もう一度」で作り直す対象（AC14・AC20） */
export function retryTargetFor(run: Pick<PresentRunDoc, 'state' | 'stage'>): PresentRetryTarget | null {
  if (run.state !== 'failed') return null;
  if (run.stage === 'brief') return 'brief';
  if (run.stage === 'variants') return 'variants';
  if (run.stage === 'analyze') return 'analyze';
  return null;
}

// ---------------------------------------------------------------------------
// 止まった段（AC20。worker の timeout / OOM / タスク未配達で generating のまま残った段）
// サーバは lease を過ぎた段を retry の中の expireStale で failed にしてから積み直す。画面は lease を過ぎたら「もう一度」を出す
// （追加の読み取りはしない。購読済みの run / 案の leaseUntil を時計で見直すだけ）
// ---------------------------------------------------------------------------

/** 端末とサーバの時計のずれの余裕（早すぎると expireStale が切らず bad-state になる） */
export const STALL_GRACE_MS = 30_000;
/** 止まったかを見直す間隔（LivePresentPage の時計） */
export const STALL_TICK_MS = 10_000;

const LIVE_VARIANT_STATUS: ReadonlySet<string> = new Set(['queued', 'generating', 'checking']);
const leaseOver = (lease: unknown, now: number): boolean => typeof lease === 'number' && lease > 0 && lease + STALL_GRACE_MS < now;

/**
 * lease を過ぎて止まった段の「もう一度」の対象（無ければ null）。
 * - brief: run が generating・stage brief で leaseUntil を過ぎた
 * - variants: stage variants で、作成中（queued / generating / checking）の案の leaseUntil を過ぎた
 * - analyze: insightsStatus pending で analyzeLeaseUntil を過ぎた（契約の型に無いので、あれば見る）
 */
export function stalledTarget(
  run: (Pick<PresentRunDoc, 'state' | 'stage' | 'leaseUntil' | 'insightsStatus'> & { analyzeLeaseUntil?: number | null }) | null,
  variants: Pick<PresentVariantDoc, 'status' | 'leaseUntil'>[],
  now: number,
  /** 0.66.0: スマホ案（lease 切れはサーバの expireStale が failed にし、retry('variants') が積み直す） */
  mobiles: readonly Pick<PresentMobileDoc, 'status' | 'leaseUntil'>[] = [],
): PresentRetryTarget | null {
  if (!run || run.state === 'deleting') return null;
  if (run.state === 'generating' && run.stage === 'brief' && leaseOver(run.leaseUntil, now)) return 'brief';
  if (run.stage === 'variants' && [...variants, ...mobiles].some((v) => LIVE_VARIANT_STATUS.has(v.status) && leaseOver(v.leaseUntil, now))) return 'variants';
  if (run.insightsStatus === 'pending' && leaseOver(run.analyzeLeaseUntil, now)) return 'analyze';
  return null;
}

/**
 * retry の応答に、積めなかった案ごとの失敗が入っていれば取り出す（契約が変わっても落ちないように形で見る）。
 * 配列の要素が { index: 0|1|2, code: PresentErrorCode } のものだけ
 */
export function retryFailuresFrom(out: unknown): { index: PresentVariantIndex; code: PresentErrorCode }[] {
  if (typeof out !== 'object' || out === null) return [];
  const found: { index: PresentVariantIndex; code: PresentErrorCode }[] = [];
  for (const v of Object.values(out as Record<string, unknown>)) {
    if (!Array.isArray(v)) continue;
    for (const e of v) {
      if (typeof e !== 'object' || e === null) continue;
      const { index, code, errorCode } = e as { index?: unknown; code?: unknown; errorCode?: unknown };
      const c = isPresentErrorCode(code) ? code : isPresentErrorCode(errorCode) ? errorCode : null;
      if (c && (PRESENT_VARIANT_INDEXES as readonly unknown[]).includes(index)) found.push({ index: index as PresentVariantIndex, code: c });
    }
  }
  return found;
}

// ---------------------------------------------------------------------------
// URL（AC13。形が違えば送らない）
// ---------------------------------------------------------------------------

/** 画面での事前の検査（http/https だけ）。正はサーバ（U2 の parseSiteUrl）。通れば trim した URL */
export function checkUrlInput(raw: string): { ok: true; url: string } | { ok: false; code: 'url-invalid' } {
  const t = raw.trim();
  if (!t || t.length > 2_048) return { ok: false, code: 'url-invalid' };
  try {
    const u = new URL(t);
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return { ok: false, code: 'url-invalid' };
    return { ok: true, url: t };
  } catch {
    return { ok: false, code: 'url-invalid' };
  }
}

/** 押下ごとの requestId（契約 isPresentId: 英数と _- の 8〜64 文字） */
export function newRequestId(rand: (n: number) => Uint8Array): string {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  return Array.from(rand(24), (b) => abc[b % 64]).join('');
}

// ---------------------------------------------------------------------------
// ヒアリング（§6・AC2）。チップは label で表示し、id で持つ
// ---------------------------------------------------------------------------

/** 0.63.0: kind の設問（新設は r2・d2 の文言と選択肢が違う。契約の presentQuestionsFor） */
export const questionsOf = (group: PresentQuestion['group'], kind: PresentRunKind = 'renewal'): PresentQuestion[] => presentQuestionsFor(kind).filter((q) => q.group === group);

/** チップの選択（ChipSelect は label の配列を返す → id へ。multi は maxSelect を超えたら変えない） */
export function setChoices(answers: PresentAnswers, q: PresentQuestion, labels: string[]): PresentAnswers {
  const ids = q.options.filter((o) => labels.includes(o.label)).map((o) => o.id);
  if (ids.length > q.maxSelect) return answers;
  const prev = answers[q.id];
  return { ...answers, [q.id]: { ...prev, choices: ids } };
}

export function setFreeText(answers: PresentAnswers, q: PresentQuestion, text: string): PresentAnswers {
  const prev = answers[q.id] ?? { choices: [] };
  return { ...answers, [q.id]: { ...prev, text } };
}

export const choiceLabels = (answers: PresentAnswers, q: PresentQuestion): string[] =>
  (answers[q.id]?.choices ?? []).map((id) => q.options.find((o) => o.id === id)?.label ?? '').filter(Boolean);

/** 送ってよいか（契約の validateAnswers と同じ判定。通れば正規化した回答） */
export function hearingReady(answers: PresentAnswers, kind: PresentRunKind = 'renewal'): PresentAnswers | null {
  const r = validateAnswers(answers, kind);
  return r.ok ? r.answers : null;
}

/** まだ答えていない必須の問いの数（ボタンの横に出す） */
export const missingRequired = (answers: PresentAnswers, kind: PresentRunKind = 'renewal'): number =>
  presentQuestionsFor(kind).filter((q) => q.required && !(answers[q.id]?.choices.length)).length;

// ---------------------------------------------------------------------------
// 進み具合（AC3: 要件整理 / 案1 / 案2 / 案3 / AIチェック）
// ---------------------------------------------------------------------------

export type RowStatus = 'waiting' | 'running' | 'done' | 'failed';
export interface ProgressRow {
  key: 'brief' | 'v0' | 'v1' | 'v2' | 'check' | 'm0' | 'm1' | 'm2';
  label: string;
  status: RowStatus;
  index?: PresentVariantIndex;
  errorCode?: PresentErrorCode | null;
}

const variantAt = (variants: PresentVariantDoc[], i: PresentVariantIndex): PresentVariantDoc | undefined => variants.find((v) => v.index === i);

/** 案の状態 → 行の状態（PC 案・スマホ案で同じ） */
const rowStatusOf = (status: PresentVariantDoc['status'] | undefined): RowStatus =>
  !status || status === 'queued' ? 'waiting' : status === 'generating' ? 'running' : status === 'failed' ? 'failed' : 'done';

/**
 * 0.66.0: brief.device が both のときは「スマホ版 案N」の行を AIチェックの後ろに足す（PC 案の行・「できた案を見る」はスマホ案を待たない）。
 * mobiles を渡さない・both でない run は今までと同じ 5 行
 */
export function progressRows(run: Pick<PresentRunDoc, 'state' | 'stage' | 'brief' | 'errorCode'>, variants: PresentVariantDoc[], mobiles: readonly PresentMobileDoc[] = []): ProgressRow[] {
  const briefFailed = run.state === 'failed' && run.stage === 'brief';
  const brief: ProgressRow = {
    key: 'brief', label: '要件整理',
    status: run.brief ? 'done' : briefFailed ? 'failed' : run.state === 'generating' ? 'running' : 'waiting',
    errorCode: briefFailed ? run.errorCode : null,
  };
  const rows: ProgressRow[] = PRESENT_VARIANT_INDEXES.map((i) => {
    const v = variantAt(variants, i);
    const status = rowStatusOf(v?.status);
    return { key: `v${i}` as ProgressRow['key'], label: `案${i + 1}`, status, index: i, errorCode: v?.status === 'failed' ? v.errorCode : null };
  });
  const made = variants.filter((v) => v.status === 'checking' || v.status === 'ready');
  const check: ProgressRow = {
    key: 'check', label: 'AIチェック',
    status: made.length === 0 ? 'waiting' : made.some((v) => v.status === 'checking' || v.checkStatus === 'pending') ? 'running' : 'done',
  };
  if (!presentWantsMobile(run.brief)) return [brief, ...rows, check];
  const mrows: ProgressRow[] = PRESENT_VARIANT_INDEXES.map((i) => {
    const m = mobileAt(mobiles, i);
    return { key: `m${i}` as ProgressRow['key'], label: `スマホ版 案${i + 1}`, status: rowStatusOf(m?.status), index: i, errorCode: m?.status === 'failed' ? m.errorCode : null };
  });
  return [brief, ...rows, check, ...mrows];
}

// ---------------------------------------------------------------------------
// 0.66.0 PC＋スマホ（PLAN_0.66.0_PRESENT_BOTH_DEVICES。brief.device が both のときだけスマホ案 presentVariants/m{i} がある）
// ---------------------------------------------------------------------------

/**
 * presentVariants を丸ごと読んだ文書を PC 案（'0'〜'2'）とスマホ案（'m0'〜'm2'）に分ける（どちらも番号の順）。
 * それ以外の ID は捨てる（m{i} を PC 案に混ぜない＝バックエンドより先にこれを出す。PLAN のデプロイ順）
 */
export function splitVariantDocs<D extends { id: string }>(docs: readonly D[]): { desktop: D[]; mobile: D[] } {
  const desktop: { i: number; d: D }[] = [];
  const mobile: { i: number; d: D }[] = [];
  for (const d of docs) {
    const k = presentVariantDocKind(d.id);
    if (k) (k.kind === 'mobile' ? mobile : desktop).push({ i: k.index, d });
  }
  const sorted = (xs: { i: number; d: D }[]) => xs.sort((a, b) => a.i - b.i).map((x) => x.d);
  return { desktop: sorted(desktop), mobile: sorted(mobile) };
}

export const mobileAt = (mobiles: readonly PresentMobileDoc[] | undefined, i: PresentVariantIndex | null | undefined): PresentMobileDoc | undefined =>
  i === null || i === undefined ? undefined : mobiles?.find((m) => m.index === i);

/** After を見せる端末（PC / スマホの切り替え。既定は PC＝先にできる） */
export type AfterDevice = 'desktop' | 'mobile';
export const AFTER_DEVICE_LABEL: Record<AfterDevice, string> = { desktop: 'PC', mobile: 'スマホ' };

/** PC / スマホの切り替えを出すか（brief が both か、スマホ案が 1 つでもある） */
export const showDeviceToggle = (brief: Pick<NonNullable<PresentRunDoc['brief']>, 'device'> | null | undefined, mobiles: readonly unknown[] | undefined): boolean =>
  presentWantsMobile(brief) || (mobiles?.length ?? 0) > 0;

/** 実際に見せる端末（切り替えが出ていなければ常に PC。選んだ値が残っていても戻す） */
export const afterDeviceFor = (selected: AfterDevice, toggleShown: boolean): AfterDevice => (toggleShown ? selected : 'desktop');

/** スマホ案の見え方: ready＝出せる・pending＝作成中（まだ文書が無いのも作成中）・failed＝作れなかった */
export type MobileViewState = 'ready' | 'pending' | 'failed';
export function mobileViewState(m: Pick<PresentMobileDoc, 'status'> | undefined): MobileViewState {
  if (m?.status === 'ready') return 'ready';
  if (m?.status === 'failed') return 'failed';
  return 'pending';
}

export const MOBILE_TEXT = {
  pending: 'スマホ版を作成中…',
  failed: 'スマホ版を作れませんでした',
  retry: 'スマホ版を作り直す',
} as const;

export interface VariantSummary {
  ready: PresentVariantIndex[];
  failed: PresentVariantIndex[];
  pending: PresentVariantIndex[];
  /** 1 つ以上できて、残りが失敗（「残りを作り直す」。AC14） */
  partial: boolean;
  /** 全部失敗（failed:stitch。AC14） */
  allFailed: boolean;
}

export function summarizeVariants(variants: PresentVariantDoc[]): VariantSummary {
  const ready: PresentVariantIndex[] = [];
  const failed: PresentVariantIndex[] = [];
  const pending: PresentVariantIndex[] = [];
  for (const i of PRESENT_VARIANT_INDEXES) {
    const v = variantAt(variants, i);
    if (v?.status === 'ready' || v?.status === 'checking') ready.push(i);
    else if (v?.status === 'failed') failed.push(i);
    else pending.push(i);
  }
  return { ready, failed, pending, partial: ready.length > 0 && failed.length > 0 && pending.length === 0, allFailed: failed.length === PRESENT_VARIANT_INDEXES.length };
}

// ---------------------------------------------------------------------------
// 最近のライブ提案（AC9。0.68.0: 期限なしで全部残す。自分の run・新しい順・削除中を除く。expireAt が 0 = 期限なし。期限が入った古い run だけ期限切れを除く）
// ---------------------------------------------------------------------------

export function recentRuns<T extends Pick<PresentRunDoc, 'createdAt' | 'expireAt' | 'state'>>(runs: T[], now: number): T[] {
  return runs
    .filter((r) => (!r.expireAt || r.expireAt > now) && r.state !== 'deleting')
    .sort((a, b) => b.createdAt - a.createdAt);
}

export const RUN_STATE_LABEL: Record<PresentRunState, string> = {
  fetched: 'ヒアリング前', hearing: 'ヒアリング中', generating: '作成中', ready: '完成', failed: '失敗', deleting: '削除中',
};

// ---------------------------------------------------------------------------
// iframe（§7・§15）。sandbox="" でスクリプトも不可。Before と、0.58.0 の After（今のサイトの画像を入れたデザイン案。afterImages.ts）。
// After の HTML が作れないときは、デザイン案は今までどおりスクリーンショットの <img>
// ---------------------------------------------------------------------------

export type FrameKind = 'before' | 'after';

/**
 * Before の iframe の CSP。live の親 CSP（vite.config.ts。img-src 'self' data: blob: / font-src 'self' data:）を srcdoc が継承するので、
 * 実効値と同じにしておく（dev でも live と同じ見え方にする。画像はサーバーが data: に埋め込んだものだけ）
 */
export const FRAME_CSP: Record<FrameKind, string> = {
  before: "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'",
  /** 0.58.0: 契約の PRESENT_AFTER_CSP（サーバーも afterHtml に同じ meta を入れる。二重でも緩まない） */
  after: PRESENT_AFTER_CSP,
};

export const FRAME_SANDBOX: Record<FrameKind, string> = { before: '', after: '' };

const escAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/**
 * iframe の srcdoc。先頭（DOCTYPE の直後）に CSP の meta を入れる（どのスクリプトより先に効かせる）。
 * DOCTYPE より前に置くと quirks モードになるので、DOCTYPE があればその後ろ
 */
export function frameSrcDoc(html: string, kind: FrameKind): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${escAttr(FRAME_CSP[kind])}">`;
  const m = /^\s*<!doctype[^>]*>/i.exec(html);
  return m ? `${m[0]}${meta}${html.slice(m[0].length)}` : `${meta}${html}`;
}

/** iframe に付ける属性（LiveFrame が使う。テストで sandbox を固定する） */
export function frameAttrs(kind: FrameKind, html: string, title: string): { sandbox: string; srcDoc: string; title: string; referrerPolicy: 'no-referrer'; loading: 'lazy' } {
  return { sandbox: FRAME_SANDBOX[kind], srcDoc: frameSrcDoc(html, kind), title, referrerPolicy: 'no-referrer', loading: 'lazy' };
}

// ---------------------------------------------------------------------------
// AI アバターの枠（IMPL_PLAN_SITE_AVATAR U5・P-8・P-9）。紐づけがある After だけ、別オリジンの枠（frame-site）で出す
// ---------------------------------------------------------------------------

/** 枠サイトのオリジン（エミュレータのビルドだけ 127.0.0.1:5182。それ以外は本番の枠） */
export const avatarFrameOrigin = (emulator: boolean): string => (emulator ? FRAME_ORIGIN_EMULATOR : FRAME_ORIGIN_PROD);

/**
 * 紐づけありの After 枠の React key（CR M-1）。枠は ready を 1 回だけ受けて html と agentId を送るので、
 * アバター（A→B）・案・端末幅・HTML の中身が変わったら枠ごと作り直す。紐づけなしは undefined（今までどおり）
 */
export function avatarFrameKey(agentId: string | null | undefined, title: string, device: string, html: string): string | undefined {
  if (!agentId) return undefined;
  let h = 0x811c9dc5;
  for (let i = 0; i < html.length; i++) { h ^= html.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `${agentId}|${title}|${device}|${html.length}|${(h >>> 0).toString(36)}`;
}

/** 紐づけありの枠の iframe 属性。srcDoc は持たない・allow は付けない（マイク等を渡さない）。FRAME_SANDBOX のキーは変えない */
export function avatarFrameAttrs(emulator: boolean, title: string): { src: string; sandbox: string; title: string; referrerPolicy: 'no-referrer'; loading: 'eager' } {
  return { src: `${avatarFrameOrigin(emulator)}${FRAME_PATH}`, sandbox: AVATAR_FRAME_SANDBOX, title, referrerPolicy: 'no-referrer', loading: 'eager' };
}

/**
 * 枠からの ready か（P-9）。送り主がこの枠の window で、オリジンが不透明（'null'）で、type が ready のときだけ。
 * 枠は sandbox（allow-same-origin なし）なので origin は 'null'
 */
export function isAvatarReady(e: { source: unknown; origin: string; data: unknown }, frameWindow: unknown): boolean {
  if (!frameWindow || e.source !== frameWindow || e.origin !== 'null') return false;
  const d = e.data as { type?: unknown } | null;
  return typeof d === 'object' && d !== null && d.type === AVATAR_MSG.ready;
}

/** 枠へ送る中身（type・html・agentId だけ。runId・uid・URL は入れない） */
export const avatarRenderMessage = (html: string, agentId: string): { type: string; html: string; agentId: string } => ({ type: AVATAR_MSG.render, html, agentId });

/** 2026-12-23: 改善ポイントで選んだ番号を枠へ送る（枠を作り直さない＝アバターの会話を残す）。送るのは 1〜4 の整数か null だけ（frame-site/shell.js も検査する） */
export const avatarMarkMessage = (selected: number | null | undefined): { type: string; selected: number | null } =>
  ({ type: AVATAR_MSG.mark, selected: typeof selected === 'number' && Number.isInteger(selected) && selected >= 1 && selected <= HOTSPOT_MAX ? selected : null });

// ---------------------------------------------------------------------------
// スクリーンショット（§7・§15: 先頭のバイトで PNG/JPEG/WebP を確かめてから Blob。SVG 等は出さない）
// 画面は URL.createObjectURL の blob: で出し、外すときに revoke する（LivePresentPage）
// ---------------------------------------------------------------------------

export function imageBlob(bytes: Uint8Array | null | undefined): Blob | null {
  if (!bytes || bytes.length === 0) return null;
  const mime = sniffImageMime(bytes);
  if (!mime) return null;
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime });
}

// ---------------------------------------------------------------------------
// Before の手動の補い（0.57.4。2026-12-03 ユーザー判断: サーバーで組み直した Before は本物と完全には一致しない）
// F1 今のページを新しいタブで開く。F2（担当者のスクリーンショットを PDF の Before に使う）は 2026-12-08 に PDF が After だけになりなくした
// ---------------------------------------------------------------------------

/**
 * 「ページを開く」の行き先。http(s) の URL だけ（javascript: 等は null）。
 * リニューアルの run はサーバーが host だけを保存する（targetHost。完全な URL は契約に無い）ので、この画面で入力した URL を使う（開き直した run では出さない）。
 * 0.63.0: 新設の run は参考サイトの origin+pathname も保存する（newSite.references[].url。referenceLink が同じ検査を通す）
 */
export function openPageUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const chk = checkUrlInput(raw);
  return chk.ok ? new URL(chk.url).href : null;
}

/** この run を開始したときに入力した URL（別の run・開き直した run では null） */
export function typedUrlFor(typed: { runId: string; url: string } | null, runId: string | null): string | null {
  return typed && runId && typed.runId === runId ? openPageUrl(typed.url) : null;
}

// ---------------------------------------------------------------------------
// PDF（U7 exportPresentPdf の入力。2026-12-08: 3 案の After だけ。画像は生のバイト。U7 が先頭のバイトを確かめる）
// ---------------------------------------------------------------------------

/** PDF を作る前に待つ案: 作成できた案のうち、スクリーンショットの読み込みがまだ終わっていない（成功も失敗も記録されていない）もの */
export function pendingShots(
  variants: PresentVariantDoc[], shots: Partial<Record<PresentVariantIndex, Uint8Array | null>>,
  /** 0.66.0: できたスマホ案の画像も待つ（無ければ今までどおり PC 案だけ） */
  mobile?: { docs: readonly PresentMobileDoc[]; shots: Partial<Record<PresentVariantIndex, Uint8Array | null>> },
): PresentVariantIndex[] {
  const pc = variants.filter((v) => v.status === 'ready' && v.screenshot && !(v.index in shots)).map((v) => v.index);
  if (!mobile) return pc;
  return [...pc, ...mobile.docs.filter((m) => m.status === 'ready' && m.screenshot && !(m.index in mobile.shots)).map((m) => m.index)];
}

/** スクリーンショットの読み込みを待つ上限（ミリ秒）。過ぎたらある分で作る */
export const PDF_SHOT_WAIT_MS = 10_000;

/**
 * 各案の説明（brief.directions。LLM 生成）の先頭にある「案1:」「案1：」「案 1 -」「【案1】」を取る（区切りか括弧があるときだけ。「案1は…」は文の一部なので取らない）。
 * 画面が「After：案N：」を自前で付けるので、重複して「案1：案1:…」と出るのを防ぐ（2026-12-10 リハーサル F4）。取った後が空なら元の文字を返す。
 */
export function cleanDirection(s: string): string {
  const t = s.replace(/^\s*(?:[【\[(（]\s*案\s*[0-9０-９]+\s*[】\])）]|案\s*[0-9０-９]+\s*[:：\-－.．、])\s*/, '').trim();
  return t || s.trim();
}
export function cleanDirections(list: readonly string[] | null | undefined): string[] {
  return (list ?? []).map(cleanDirection);
}

/** ④ の「AI デザイナー」の吹き出しの見出し（PDF の説明の 2 段目の頭にも使う） */
export const RATIONALE_TITLE = 'なぜこのデザインにしたか';

/**
 * 選んでいる案の「なぜこのデザインにしたか」（2026-12-15 BRF-001@1.3.0 の brief.rationales[index]。AI を呼ばない）。
 * rationales が無い前の run は directions[index] で代用（fromDirection: true）。どちらも無い・空なら null
 */
export function rationaleOf(
  brief: { directions?: readonly unknown[] | null; rationales?: readonly unknown[] | null } | null | undefined,
  index: PresentVariantIndex | null,
): { text: string; fromDirection: boolean } | null {
  if (index === null || !brief) return null;
  const r = brief.rationales?.[index];
  if (typeof r === 'string' && r.trim()) return { text: cleanDirection(r), fromDirection: false };
  const d = brief.directions?.[index];
  if (typeof d === 'string' && d.trim()) return { text: cleanDirection(d), fromDirection: true };
  return null;
}

/** PDF の各案の説明: directions[index]。rationales があれば改行して「なぜこのデザインにしたか：…」を足す（無い run は今までと同じ文） */
function pdfDescriptionOf(brief: { directions?: readonly string[]; rationales?: readonly string[] } | null | undefined, index: PresentVariantIndex): string | null {
  const d = brief?.directions?.[index];
  if (d == null) return null;
  const why = rationaleOf(brief, index);
  return why && !why.fromDirection ? `${cleanDirection(d)}\n${RATIONALE_TITLE}：${why.text}` : cleanDirection(d);
}

/** 各案の説明は brief.directions[index]（画面の After の見出しと同じ。PDF の各案の 1 ページ目に入れる。brief が無い run は null）。2026-12-15: rationales があれば 2 段目に足す */
export function buildPdfInput(
  run: Pick<PresentRunDoc, 'targetHost' | 'createdAt' | 'kind' | 'newSite'> & { brief?: { directions?: readonly string[]; rationales?: readonly string[] } | null; freeDesign?: unknown; photos?: unknown },
  variants: PresentVariantDoc[],
  shots: Partial<Record<PresentVariantIndex, Uint8Array | null>>,
  /** 画面の After と同じ材料（LiveSteps の afterPartsOf） */
  after: { beforeHtml: string | null; beforeImages: unknown; device: 'mobile' | 'desktop'; photos?: AfterPhotos | null },
  /** 0.66.0: スマホ案（できた案だけ PDF の各案の PC の後ろに入れる。無い・まだの案はキーを付けない＝今までと同じ入力） */
  mobile?: { docs: readonly PresentMobileDoc[]; shots: Partial<Record<PresentVariantIndex, Uint8Array | null>> },
): PresentPdfInput {
  const mobileOf = (i: PresentVariantIndex) => {
    const m = mobileAt(mobile?.docs, i);
    return m?.status === 'ready' ? { mobile: { afterHtml: m.afterHtml ?? null, screenshot: mobile?.shots[i] ?? null } } : {};
  };
  // 0.66.0: 自由設計（文字だけ。無ければキーを付けない＝今までと同じ入力）
  const free = presentFreeDesignOf(run.freeDesign);
  const uses = isPresentPhotoMetas(run.photos) && run.photos.length ? [...run.photos].sort((a, b) => a.slot - b.slot).map((p) => ({ kind: p.kind, usage: p.usage })) : null;
  // 0.63.0: 新設はファイル名を「新設-{種類}」にする（リニューアルの入力は今までと同じ形）
  const ns = presentRunKind(run) === 'new' ? { kind: 'new' as const, siteType: newSiteOf(run.newSite)?.siteType ?? null } : {};
  return {
    ...ns,
    targetHost: run.targetHost, createdAt: run.createdAt, device: after.device, beforeHtml: after.beforeHtml, beforeImages: after.beforeImages,
    variants: variants.map((v) => ({ index: v.index, ok: v.status === 'ready', afterHtml: v.afterHtml ?? null, screenshot: shots[v.index] ?? null, description: pdfDescriptionOf(run.brief, v.index), ...mobileOf(v.index) })),
    ...(after.photos ? { photos: after.photos } : {}),
    ...(free ? { freeDesign: free } : {}),
    ...(uses ? { photoUses: uses } : {}),
  };
}

// ---------------------------------------------------------------------------
// 2026-12-10 ビフォーアフターの「改善ポイント」（案1/2/3 ごと。AI を呼ばない・保存済みの run の値だけで組む）
// ---------------------------------------------------------------------------

export interface ImprovementPoint { label: string; text: string }

/** 案の構成の方針（STC-001 の役割の固定文＝prompts.ts ROLE_EN_PALETTE / ROLE_EN_NEW_PALETTE と同じ意味。AI の出力の保証ではなく、生成へ渡した方針） */
const POINT_STRUCTURE: Record<PresentRunKind, readonly [string, string, string]> = {
  renewal: [
    '今のページの構成と書体を残し、余白・文字の大きさの強弱・そろえ方を整える',
    '今の内容はそのままに、並びとセクションを目的に合わせて組み替える',
    '今のページにとらわれず、構成から大胆に作り直す',
  ],
  new: [
    '参考サイトはまねせず、サイトの種類に合う定番の構成で新しく作る',
    'このサイトの種類で定番の構成に整理する',
    '与えたい印象を大胆に表現し、構成も自由に作る',
  ],
};
/** 注意: STC_VARIANT_PALETTES_DEFAULT（functions/src/present/prompts.ts）を false に戻すと、サーバの役割文と配色が 1.5.0 に戻り、この文と食い違う。そのときはここも直す。
 * 案の色の方針（presentPalette の案1 明るい／案2 暗い＋補色／案3 パステル。サーバと同じ resolvePresentVariantPalettes） */
const POINT_TONE: readonly [string, string, string] = ['明るく軽い背景', '深い色の背景に補色のアクセント', 'やわらかいパステル調'];

const hexName = (hex: string): string => {
  const sw = PRESENT_PRIMARY_SWATCHES.find((x) => x.hex.toUpperCase() === hex.toUpperCase());
  return sw ? `${sw.label} ${hex}` : hex;
};

/** 「必ず残す」に出す 1 件の長さ（AI の文字。長いものは切る） */
const POINT_KEEP_ITEM = 20;
const POINT_KEEP_MAX = 4;
const clip = (t: string, n: number): string => { const a = [...t.trim()]; return a.length > n ? `${a.slice(0, n).join('')}…` : a.join(''); };

/** 狙いの言い換え（r2 のチップ id → 名詞句）。その他・未知の id は出さない（2026-12-10 ユーザー: 「狙い」の行を追加） */
const AIM_PAIN: Readonly<Record<string, string>> = { 'hard-to-find': '探しにくさ', mobile: 'スマホでの見づらさ', dated: '古く見える印象', 'few-actions': '行動の少なさ' };
const AIM_NEW: Readonly<Record<string, string>> = { awareness: '知ってもらう', trust: '信頼を伝える', mobile: 'スマホで見やすくする' };

/** 「狙い」の 1 行（r1 の行動 × r2 の困りごと／実現したいこと。取れなければ null） */
export function improvementAim(run: { kind?: unknown; answers?: PresentAnswers | null }): string | null {
  const kind = presentRunKind(run);
  const answers = run.answers ?? {};
  const q1 = presentQuestionsFor(kind).find((x) => x.id === 'r1-action');
  const actId = answers['r1-action']?.choices?.[0];
  const action = actId && actId !== 'other' ? q1?.options.find((o) => o.id === actId)?.label ?? null : null;
  const goal = action ? `${action}を増やす` : null;
  const ids = answers['r2-pain']?.choices ?? [];
  const words = ids.map((id) => (kind === 'new' ? AIM_NEW : AIM_PAIN)[id]).filter((w): w is string => !!w).slice(0, 2);
  if (!words.length) return goal;
  if (kind === 'new') return goal ? `${words.join('・')}ことで、${goal}` : words.join('・');
  return goal ? `${words.join('・')}を解消し、${goal}` : `${words.join('・')}を解消する`;
}

export const improvementTitle = (kind: PresentRunKind): string => (kind === 'new' ? 'この案のポイント' : '改善ポイント');

/**
 * 選んでいる案（0/1/2）が今のページ（新設は参考サイト）から変えるところを短い箇条書きにする（最大 6 件。先頭は「狙い」＝3 案共通）。
 * 材料は run に保存済みの値だけ（回答・brief.mustKeep・designPick・siteStyle）。取れない項目は出さない。
 * 構成と色の説明は、生成へ渡した役割・配色の方針（案1 は構成を変えたとは書かない）。生成結果そのものを測った値ではない
 */
export function improvementPoints(
  run: { kind?: unknown; answers?: PresentAnswers | null; brief?: { mustKeep?: readonly string[] | null; brandColor?: string | null } | null; siteStyle?: unknown; designPick?: unknown },
  index: PresentVariantIndex,
): ImprovementPoint[] {
  const kind = presentRunKind(run);
  const aim = improvementAim(run);
  const out: ImprovementPoint[] = aim ? [{ label: '狙い', text: aim }] : [];
  out.push({ label: '構成', text: POINT_STRUCTURE[kind][index] });
  const pick = isPresentDesignPickDoc(run.designPick) ? run.designPick.primaryColor : null;
  const set = resolvePresentVariantPalettes({ pick, brandColor: run.brief?.brandColor ?? null, siteStyle: run.siteStyle, kind });
  const tone = POINT_TONE[index];
  if (set) {
    // サーバ（resolvePresentVariantPalettes）と同じく isPresentSiteStyle を通ったものだけ「今の色」に使う
    const site = isPresentSiteStyle(run.siteStyle) ? run.siteStyle.primary : null;
    const siteWord = kind === 'new' ? '参考サイトの色' : '今の色';
    const lead = set.source === 'site'
      ? `${siteWord} ${set.base} を軸に`
      : site && site !== set.base && kind === 'renewal' ? `今の ${site} から ${hexName(set.base)} を軸に` : `${hexName(set.base)} を軸に`;
    out.push({ label: '色', text: `${lead}、${tone}` });
  } else {
    out.push({ label: '色', text: tone });
  }
  const answers = run.answers ?? {};
  const qs = presentQuestionsFor(kind);
  const labelsOf = (id: string): string[] => { const q = qs.find((x) => x.id === id); return q ? choiceLabels(answers, q) : []; };
  const impression = labelsOf('d1-impression');
  if (impression.length) out.push({ label: '印象', text: impression.join('・') });
  const imagery = labelsOf('d3-imagery');
  if (imagery.length) out.push({ label: '写真・イラスト', text: imagery[0] });
  const keep = (run.brief?.mustKeep ?? []).filter((t): t is string => typeof t === 'string' && t.trim() !== '').slice(0, POINT_KEEP_MAX).map((t) => clip(t, POINT_KEEP_ITEM));
  if (keep.length) out.push({ label: kind === 'new' ? '載せる情報' : '必ず残す', text: keep.join('・') });
  return out;
}

// ---------------------------------------------------------------------------
// 文言（おわりに。AC7）
// ---------------------------------------------------------------------------

/**
 * URL の段のエラー文（0.57.2: 「URLなしで進める」を外した。URL なしの提案は意味がない — 2026-12-02 ユーザー指示）。
 * 契約の文言（src/shared/ai/presentContract.ts は functions から生成）には「URLなしで進める」が残るので、画面ではこちらで上書きする
 */
const URL_ERROR_OVERRIDES: Partial<Record<PresentErrorCode, string>> = {
  'url-unreachable': 'ページに接続できませんでした。URLを確認してください',
  'url-timeout': 'ページの読み込みに時間がかかりすぎました。もう一度試すか、別のページのURLを入力してください',
  'url-too-large': 'ページが大きすぎるため読み込めませんでした。別のページのURLを入力してください',
};
export const liveErrorMessage = (code: PresentErrorCode): string => URL_ERROR_OVERRIDES[code] ?? presentErrorMessage(code);

// ---------------------------------------------------------------------------
// 0.63.0 新設サイト（PLAN_0.63.0_NEW_SITE §4.4・AC1〜AC4・AC6・AC9・AC10）
// ---------------------------------------------------------------------------

/** ①の最初の選択（AC1） */
export type StartKind = PresentRunKind;
export const START_KIND_TEXT: Record<StartKind, { title: string; sub: string; lead: string }> = {
  renewal: { title: 'リニューアル', sub: '今のサイトがある', lead: '今のページのURLから始めます' },
  new: { title: '新設', sub: 'サイトがまだない', lead: 'サイトの種類・参考サイト・追加情報から始めます' },
};

type NewSiteReason = Extract<ReturnType<typeof validateNewSiteInput>, { ok: false }>['reason'];
/** 新設の入力の検査（契約の validateNewSiteInput の reason）の日本語 */
export const NEW_SITE_ERROR_TEXT: Record<NewSiteReason, string> = {
  shape: '入力の内容を読み取れませんでした。もう一度入力してください',
  'site-type': 'サイトの種類を1つ選んでください',
  'refs-count': `参考サイトのURLを${PRESENT_NEW_SITE_LIMITS.refsMax}件入力してください`,
  'url-invalid': '参考サイトのURLは http:// か https:// から始まる形で入力してください（1件2,048文字まで）',
  'url-duplicate': '同じ参考サイトのURLが2回入っています',
  'info-length': `求人概要・サービスの特徴・会社の特徴は、合わせて${PRESENT_NEW_SITE_LIMITS.infoMin}〜${PRESENT_NEW_SITE_LIMITS.infoMax.toLocaleString('en-US')}文字で入力してください`,
  'control-char': '求人概要・サービスの特徴・会社の特徴に使えない文字（制御文字）が含まれています',
};

/**
 * 追加情報の 3 つの欄（2026-12-15 ユーザー決定: 1 つの欄をやめ、最初から 3 つの見出し付きの欄を出す）。
 * 送るときは「【見出し】\n本文」を空行でつないだ 1 つの info にする（契約・サーバー・AI の経路は 0.63.0 のまま）。どの欄も単独では必須にしない
 */
export const NEW_SITE_INFO_FIELDS = [
  { key: 'job', label: '求人概要', placeholder: '例：職種・勤務地・働き方・給与・募集の背景など' },
  { key: 'service', label: 'サービスの特徴', placeholder: '例：製品・サービスの内容、強み、お客様に選ばれている理由など' },
  { key: 'company', label: '会社の特徴', placeholder: '例：事業内容、沿革、理念、社風、拠点など' },
] as const;
export type NewSiteInfoKey = (typeof NEW_SITE_INFO_FIELDS)[number]['key'];
export type NewSiteInfoParts = Record<NewSiteInfoKey, string>;

/** 新設の入力欄の値（URL は 3 行。空の行は送らない） */
export interface NewSiteForm {
  siteType: PresentNewSiteType | null;
  references: string[];
  infoParts: NewSiteInfoParts;
}
export const emptyNewSiteForm = (): NewSiteForm => ({
  siteType: null, references: Array.from({ length: PRESENT_NEW_SITE_LIMITS.refsMax }, () => ''), infoParts: { job: '', service: '', company: '' },
});

/** 欄の値をそろえる（契約と同じ: 改行・タブ・trim） */
const normInfo = (t: string): string => t.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').trim();

/** 3 つの欄 → 送る info（空の欄は見出しも出さない） */
export function composeNewSiteInfo(parts: NewSiteInfoParts): string {
  return NEW_SITE_INFO_FIELDS.map(({ key, label }) => ({ label, text: normInfo(parts[key] ?? '') }))
    .filter((x) => x.text.length > 0)
    .map((x) => `【${x.label}】\n${x.text}`)
    .join('\n\n');
}

/** 3 つの欄の文字数の合計（見出しは数えない。画面の文字数の表示と 20 文字以上の判定に使う） */
export const newSiteInfoPartsLength = (parts: NewSiteInfoParts): number =>
  NEW_SITE_INFO_FIELDS.reduce((n, { key }) => n + newSiteInfoLength(parts[key] ?? ''), 0);

/**
 * 入力欄 → 契約の検査（validateNewSiteInput。サーバーと同じ関数）。空の URL の行は落とす。
 * 20 文字以上は見出しを除いた欄の合計で判定する（見出しだけで 20 文字に届かないように）。上限は送る info（見出し込み）で契約が判定する
 */
export function checkNewSiteForm(form: NewSiteForm): ReturnType<typeof validateNewSiteInput> {
  const info = composeNewSiteInfo(form.infoParts);
  const r = validateNewSiteInput({ siteType: form.siteType, references: form.references.map((x) => x.trim()).filter(Boolean), info });
  if (r.ok && newSiteInfoPartsLength(form.infoParts) < PRESENT_NEW_SITE_LIMITS.infoMin) return { ok: false, reason: 'info-length' };
  return r;
}

/** 追加情報の文字数（契約と同じ数え方: 改行・タブをそろえて trim した後のコードポイント） */
export const newSiteInfoLength = (info: string): number => [...normInfo(info)].length;

/**
 * run の newSite を読む（Firestore から来た値の形を確かめる。形が違えば null。参考は形の正しいものだけ・最大 refsMax 件）。
 * presentApi の toRun と画面が使う
 */
export function newSiteOf(v: unknown): PresentNewSiteDoc | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (!isPresentSiteType(o.siteType) || typeof o.info !== 'string' || !Array.isArray(o.references)) return null;
  const references: PresentNewSiteReference[] = [];
  for (const r of o.references) {
    if (typeof r !== 'object' || r === null) continue;
    const { host, url, ok } = r as Record<string, unknown>;
    if (typeof host === 'string' && typeof url === 'string' && typeof ok === 'boolean') references.push({ host, url, ok });
  }
  return { siteType: o.siteType, info: o.info, references: references.slice(0, PRESENT_NEW_SITE_LIMITS.refsMax), styleFound: o.styleFound === true };
}

/** 新設の見出し（「新設・採用」。種類が読めなければ「新設」） */
export function newSiteTitle(newSite: unknown): string {
  const ns = newSiteOf(newSite);
  return ns ? `新設・${PRESENT_SITE_TYPE_LABELS[ns.siteType]}` : '新設';
}

/** run の呼び名（AC10。最近の一覧・全画面の見出し）: 新設は「新設・{種類}」、リニューアルはホスト名（無ければ null） */
export function runLabel(run: { kind?: unknown; newSite?: unknown; targetHost: string | null }): string | null {
  return presentRunKind(run) === 'new' ? newSiteTitle(run.newSite) : run.targetHost;
}

/** 参考サイトの「ページを開く」の行き先（読めた参考だけ。http(s) を検査し直す） */
export const referenceLink = (ref: Pick<PresentNewSiteReference, 'url' | 'ok'>): string | null => (ref.ok ? openPageUrl(ref.url) : null);

/** 「参考サイト 2/3 件を読み込みました」（AC6） */
export const referencesLoadedText = (refs: readonly Pick<PresentNewSiteReference, 'ok'>[]): string =>
  `参考サイト ${refs.filter((r) => r.ok).length}/${refs.length} 件を読み込みました`;

/** 追加情報の冒頭（AC10。コードポイントで max 字まで。超えたら …） */
export function infoExcerpt(info: string, max = 120): string {
  const cps = [...info.trim()];
  return cps.length > max ? `${cps.slice(0, max).join('')}…` : cps.join('');
}

/** d2 の下に補足を出すか（AC7。新設で参考サイトから色が取れなかった run） */
export const showNoStyleNote = (q: Pick<PresentQuestion, 'id'>, run: { kind?: unknown; newSite?: unknown }): boolean =>
  q.id === 'd2-color' && presentRunKind(run) === 'new' && newSiteOf(run.newSite)?.styleFound === false;

// ---------------------------------------------------------------------------
// 1208 U4: d2 の主の色とスタイルの補足（担当者がその場で選ぶ）
// ---------------------------------------------------------------------------

/** 画面の入力の状態（primaryColor は大文字の #RRGGBB か null＝指定なし。customText は「その他の色」の入力欄そのまま） */
export interface DesignPickForm {
  primaryColor: string | null;
  customText: string;
  styleNote: string;
}
export const emptyDesignPick = (): DesignPickForm => ({ primaryColor: null, customText: '', styleNote: '' });

/** 「その他の色」の入力を #RRGGBB（大文字）にする（# は省略可）。形が違えば null */
export function customHexOf(text: string): string | null {
  const t = text.trim();
  const h = (t.startsWith('#') ? t : `#${t}`).toUpperCase();
  return /^#[0-9A-F]{6}$/.test(h) ? h : null;
}

/**
 * submit に付ける design。色も補足も無ければ undefined（今まで通りの送信＝designPick を書かない）。
 * 契約の validatePresentDesign に通らなければ null（送らない。ボタンを押せないようにする）
 */
export function designForSubmit(f: DesignPickForm): PresentDesignPick | undefined | null {
  const note = f.styleNote.trim();
  if (f.primaryColor === null && !note) return f.customText.trim() && customHexOf(f.customText) === null ? null : undefined;
  if (f.customText.trim() && customHexOf(f.customText) === null) return null;
  const v = validatePresentDesign(note ? { primaryColor: f.primaryColor, styleNote: note } : { primaryColor: f.primaryColor });
  return v.ok ? v.value : null;
}

/** 主の色が指定なしで、AI が色を選ぶかもしれないとき（brief.brandColor は submit の後で AI が決める＝画面では分からない） */
export const DESIGN_PREVIEW_AI_NOTE = '指定なしの場合、回答の色または AI が選ぶ色を使います';

/**
 * 3 案の配色の見本と、その下の一言（サーバと同じ resolvePresentVariantPalettes。P = 担当者の色 → brief.brandColor → siteStyle.primary）。
 * brief.brandColor は submit の後に決まるので、画面では d2 の自由記述の #RRGGBB（brandColor の第一候補。functions claude.ts）だけを使う。
 * 自由記述に色が無く d2 が「残す／寄せる」でないとき、サーバは AI が選んだ色を使いうる → 見本が当たらないことを一言で伝える（嘘の断定をしない）
 */
export function designPreviewOf(
  value: Pick<DesignPickForm, 'primaryColor'>,
  answers: PresentAnswers,
  run: { kind?: unknown; siteStyle?: unknown },
): { set: PresentVariantPalettes | null; note: string | null } {
  const kind = presentRunKind(run);
  const d2 = answers['d2-color'];
  const answerHex = presentAnswerHex(d2?.text);
  const set = resolvePresentVariantPalettes({ pick: value.primaryColor, brandColor: answerHex, siteStyle: run.siteStyle, kind });
  if (set?.source === 'pick') return { set, note: null };
  if (set?.source === 'brand') return { set, note: `主の色が指定なしのため、回答の色（${set.base}）を使います` };
  const siteWord = kind === 'new' ? '参考サイトの色' : '今のサイトの色';
  // d2 が keep のとき AI の色は使われない（claude.ts: brandColor は colorPolicy が change のときだけ AI の色）
  if (d2?.choices[0] === 'keep') {
    return { set, note: set ? `主の色が指定なしのため、${siteWord}を元にします` : '色の指定が無いため、3案は「ミニマル／クリエイティブ／リッチ」の作りで分けます（配色はサイトの内容から決めます）' };
  }
  return {
    set,
    note: set
      ? `${DESIGN_PREVIEW_AI_NOTE}（AI が選ばないときは、${siteWord}を元にしたこの見本の配色）`
      : `${DESIGN_PREVIEW_AI_NOTE}（AI が選ばないときは、3案を「ミニマル／クリエイティブ／リッチ」の作りで分けます）`,
  };
}

/** 全画面の前後（0.57.3）: 出せる案の並び list の中で cur から dir へ 1 つ動く（端は反対側へ回る）。list が空・cur が無ければ先頭 */
export function cycleIndex<T>(list: readonly T[], cur: T | null, dir: 1 | -1): T | null {
  if (list.length === 0) return null;
  const at = cur === null ? -1 : list.indexOf(cur);
  if (at < 0) return list[0];
  return list[(at + dir + list.length) % list.length];
}

/**
 * Before/After で比べる案（0.60.0 C1。UI r1 M4）: 選んでいる案が出せる（ready）ならそのまま（有効な選択からは動かさない）。
 * null・失敗・作成中なら ready のうち最初の案。ready が 0 なら null
 */
export function firstChoosable(chosen: PresentVariantIndex | null, ready: readonly PresentVariantIndex[]): PresentVariantIndex | null {
  if (chosen !== null && ready.includes(chosen)) return chosen;
  return PRESENT_VARIANT_INDEXES.find((i) => ready.includes(i)) ?? null;
}

/** ④ Before/After の自動選択（LivePresentPage の effect）: 選び直す案。動かさないときは null（有効な選択・別の段・出せる案が無い） */
export function autoChooseTarget(step: LiveStep, chosen: PresentVariantIndex | null, ready: readonly PresentVariantIndex[]): PresentVariantIndex | null {
  if (step !== 'beforeAfter') return null;
  const next = firstChoosable(chosen, ready);
  return next !== null && next !== chosen ? next : null;
}

/** 案ボタンの状態（0.60.0 C1。順と位置は案1→2→3 で固定。押せない案も文字で状態を出す） */
export type VariantButtonState = 'ready' | 'failed' | 'pending';
export const variantButtonState = (i: PresentVariantIndex, summary: Pick<VariantSummary, 'ready' | 'failed'>): VariantButtonState =>
  summary.ready.includes(i) ? 'ready' : summary.failed.includes(i) ? 'failed' : 'pending';
export const variantButtonLabel = (i: PresentVariantIndex, state: VariantButtonState): string =>
  state === 'ready' ? `案${i + 1}` : `案${i + 1} ${state === 'failed' ? '失敗' : '作成中'}`;

/**
 * 「確認メモ」のトグル（0.60.0 C1。UI r1 M2・M3）: AIチェックを本文に並べず、After のヘッダーから開く。
 * count = 気になる点 ＋ 入力に無い数字・連絡先。warn = 入力に無い数字・連絡先が 1 件以上。チェック中・失敗は count null
 */
export function checkMemoOf(v: Pick<PresentVariantDoc, 'checkStatus' | 'check'> | undefined): { label: string; count: number | null; warn: boolean } {
  if (!v || v.checkStatus === 'pending') return { label: '確認メモ（確認中）', count: null, warn: false };
  if (v.checkStatus === 'failed' || !v.check) return { label: '確認メモ（未確認）', count: null, warn: false };
  const count = v.check.concerns.length + v.check.unknownFacts.length;
  return { label: `確認メモ ${count}件`, count, warn: v.check.unknownFacts.length > 0 };
}

export const LIVE_TEXT = {
  introTitle: '今のページから、その場で3つのデザイン案を',
  introLead: 'URLを入れて10の質問に答えるだけ。AIが要件を整理し、デザインAIが3つの案をつくります。',
  start: 'ライブ提案を始める',
  deleteConfirm: '提案データを削除して終了しますか',
  deleteNote: '削除すると、この提案（読み込んだページ・回答・デザイン案）はこのシステムから消えます。PDFはお手元に残ります。残しておくと、はじめにの「最近のライブ提案」からいつでも開けます（期限はありません）。',
  keep: '残しておく',
  recentDelete: '削除',
  recentDeleteTitle: 'このライブ提案を削除しますか',
  recentDeleteNote: '削除すると、この提案（読み込んだページ・回答・デザイン案）はこのシステムから消え、戻せません。',
  recentMore: 'もっと見る',
  closingTitle: '4か月ごとに、自動で改善提案。',
  closingTitle2: '「育てる」Webサイトへ。',
  closingLead: '公開したあとも、AIが4か月ごとにサイトを診断して改善案をお届けします。',
  notReady: 'まだ作成中です',
  noShot: '画像を用意できませんでした',
  /** ビフォーアフターの案ボタンの下（2026-12-08 ユーザー決定: 案ができた後に回答を変えて作り直さない。案内だけ） */
  remakeNote: '回答を変えたいときは「新しいライブ提案」から始めてください（この提案の案は残ります）',
} as const;

// ---------------------------------------------------------------------------
// 作成待ちの紹介動画（2026-12-09 U8。12-08 決定: 3 案の作成中（4〜5 分）に、会社の紹介動画をモーダルで流す）
// ---------------------------------------------------------------------------

/** 紹介動画（public/media。720p・H.264・faststart）。BASE_URL は呼び出し側で付ける */
export const INTRO_VIDEO_FILE = 'media/afro-cms-intro-720p.mp4';
export const INTRO_VIDEO_POSTER = 'media/afro-cms-intro-poster.jpg';
/** 動画の長さは約 3 分。作成は 4〜5 分なので、2 回流して止める（最後は止まって操作できる） */
export const INTRO_VIDEO_MAX_PLAYS = 2;

export type IntroVideoPhase = 'closed' | 'playing' | 'ready';

/**
 * モーダルの状態。open は「ヒアリングの送信（＝作成を始める押下）」で true になり、閉じる・やり直し・run の切り替えで false。
 * - 閉じている → closed
 * - エラー（画面のエラー・run が failed / deleting）→ closed（エラーの表示を隠さない。AC13〜）
 * - run が ready（案ができた）→ ready（「できました」の操作を出す。動画はその回の最後まで流す＝止めない。12-17 ユーザー）
 * - それ以外（run 未取得を含む）→ playing
 */
export function introVideoPhase(i: { open: boolean; runState: PresentRunState | null | undefined; error: boolean }): IntroVideoPhase {
  if (!i.open || i.error) return 'closed';
  if (i.runState === 'failed' || i.runState === 'deleting') return 'closed';
  return i.runState === 'ready' ? 'ready' : 'playing';
}

/** 動画が終わったとき、もう一度流すか（playsDone＝今終わった回を含む再生回数） */
export function introVideoReplay(playsDone: number): boolean {
  return playsDone < INTRO_VIDEO_MAX_PLAYS;
}

/** 動きを減らす設定のときは自動再生しない（再生ボタンを押して始める） */
export function introVideoAutoplay(reducedMotion: boolean): boolean {
  return !reducedMotion;
}

/** 「できました」の文言（一部の案が失敗していても、できた数をそのまま言う） */
export function introVideoReadyLabel(readyCount: number): string {
  return readyCount > 0 ? `${readyCount}案ができました` : 'できました';
}

/** ヒアリングを送った押下で開くのは、run がまだ作成前（fetched / hearing）のときだけ（もう ready・generating の run への再送では開かない） */
export function introVideoShouldOpen(runStateAtSubmit: PresentRunState | null | undefined): boolean {
  return runStateAtSubmit === 'hearing' || runStateAtSubmit === 'fetched';
}

/** 動画を閉じるべきエラー: 画面のエラー・run の失敗・止まった段（lease 切れ）・案ごとの失敗（どれも「もう一度」の操作を隠さない） */
export function introVideoError(i: { error: boolean; runError: boolean; stalled: boolean; failures: number }): boolean {
  return i.error || i.runError || i.stalled || i.failures > 0;
}
