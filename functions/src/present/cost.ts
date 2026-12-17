/**
 * ライブ営業プレゼンの費用の台帳（PRESENT_LIVE_PLAN §4・§5・§8 U4・§13 DB-B1 / H5 / M6・§14 LOW (a)）。
 * - 正は presentRuns/{runId}.{spentJpy, reservedJpy}・presentRuns/{runId}/presentReservations/{callKey}・presentUsage/{yyyymm}
 *   （aiUsage とは別。quota.ts の 4 項目には触れない）
 * - AI を呼ぶ前に reserve（transaction）。run / 月の円・月の Stitch 単位の上限を超えるなら書かずに拒否する（AC10）
 * - 予約は monthKey（予約した時点の JST の月）を持ち、精算・計上・戻しは必ずその月へ（月をまたいでも予約の月）
 * - settle / chargeWorst / release は予約が無い・open でないなら何もしない（削除後に返金しない。warn で鍵を出す＝無音で握り潰さない）
 * - chargeOpen は run の open の予約を 1 つの transaction で最悪値の計上へ変える（削除・lease 切れ・sweep）
 * - 円換算と Stitch 単価は params（functions/.env.<projectId>）。コードに既定値を置かず、無い・不正なら readPresentCostParams が ok:false（fail-closed）
 * - ログは ID・月・円・件数だけ（本文・キーを出さない）
 */
import { defineString } from 'firebase-functions/params';
import { FieldValue, type CollectionReference, type DocumentReference, type Firestore, type Timestamp, type Transaction } from 'firebase-admin/firestore';
import { costMicroUsd } from '../ai/pricing';
import { functionsLogger, type AiLogger } from '../ai/log';
import {
  PRESENT_CAPS,
  PRESENT_COLLECTIONS,
  presentMonthKey,
  presentReservationPath,
  presentRunPath,
  presentUsagePath,
  type PresentReservationDoc,
  type PresentReservationState,
} from '../ai/shared/presentContract';
import type { ClaudeResult, Ledger, ReserveRequest, ReserveResult } from './ports';

// ---------------------------------------------------------------------------
// 帳簿（book）: 台帳が読み書きするパス・上限・Stitch の天井・ログ名（注入。省略は PRESENT_BOOK＝今と同じ値）
// ---------------------------------------------------------------------------

export interface LedgerBook {
  runPath(runId: string): string;
  reservationPath(runId: string, callKey: string): string;
  /** run の予約のコレクション（open の予約の検索に使う） */
  reservationsOf(runRef: DocumentReference): CollectionReference;
  /** 円（reservedJpy / spentJpy）を足す文書。先頭が「月の円の上限」の判定に使う文書 */
  usagePaths(monthKey: string): string[];
  caps: { runJpy: number; /** null = 判定しない */ monthJpy: number | null; stitchMonthUnits: number };
  /** Stitch の月の単位（stitchUnits）の天井の文書。usagePaths に含まれるなら読み書きは 1 回のまま */
  stitchCeilingPath(monthKey: string): string;
  /** ログ名の接頭辞（`{logPrefix}.refused` 等） */
  logPrefix: string;
  /** U7（スタジオだけ）: usagePaths の各文書にも stitchUnits の内訳を足す（天井の文書とは別）。省略は足さない */
  stitchShare?: boolean;
  /** U7: 天井の 50 / 80 / 100% をまたいだときの warn（ログ名と source）。省略は出さない */
  ceilingAlert?: { event: string; source: string };
  /** U7: 日ごとの円の集計（usagePaths[0] の jpyByDay.{key}。予約額で数える上限側の値）と、その日の合計が threshold を超えたときの ERROR */
  dayJpy?: { keyOf(nowMs: number): string; threshold: number; event: string };
}

/** ライブ提案の帳簿（今のパス・上限・ログ名そのまま。usage と天井は同じ presentUsage/{m}） */
export const PRESENT_BOOK: LedgerBook = {
  runPath: presentRunPath,
  reservationPath: presentReservationPath,
  reservationsOf: (runRef) => runRef.collection(PRESENT_COLLECTIONS.reservations),
  usagePaths: (monthKey) => [presentUsagePath(monthKey)],
  caps: { runJpy: PRESENT_CAPS.runJpy, monthJpy: PRESENT_CAPS.monthJpy, stitchMonthUnits: PRESENT_CAPS.stitchMonthUnits },
  stitchCeilingPath: presentUsagePath,
  logPrefix: 'present.ledger',
};

// ---------------------------------------------------------------------------
// params（fail-closed。既定値なし）
// ---------------------------------------------------------------------------

export const PRESENT_COST_PARAM_NAMES = {
  jpyPerUsd: 'PRESENT_JPY_PER_USD',
  stitchJpyPerScreen: 'PRESENT_STITCH_JPY_PER_SCREEN',
} as const;

// default '' は「値なし」の意味（数値の既定値ではない）。'' は parse で ok:false になり AI を呼ばない。
// default を付けないと、値が無いときに emulator / 他の関数の読み込みまで止まるため
const jpyPerUsdParam = defineString(PRESENT_COST_PARAM_NAMES.jpyPerUsd, { default: '' });
const stitchJpyParam = defineString(PRESENT_COST_PARAM_NAMES.stitchJpyPerScreen, { default: '' });

export interface PresentCostParams {
  /** 1 USD あたりの円（例: 160） */
  jpyPerUsd: number;
  /** Stitch 1 回の呼び出しの最悪値（円。例: 50） */
  stitchJpyPerScreen: number;
}

export type PresentCostParamsResult = { ok: true; params: PresentCostParams } | { ok: false; invalid: string[] };

/** 正の有限数の文字列だけ通す（空・0・負・NaN・Infinity・数値でない文字は不正） */
function parsePositive(raw: unknown): number | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const s = String(raw).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** params の値の検査（純関数）。1 つでも不正なら ok:false と名前の一覧 */
export function parsePresentCostParams(raw: { jpyPerUsd?: unknown; stitchJpyPerScreen?: unknown }): PresentCostParamsResult {
  const jpyPerUsd = parsePositive(raw.jpyPerUsd);
  const stitchJpyPerScreen = parsePositive(raw.stitchJpyPerScreen);
  const invalid: string[] = [];
  if (jpyPerUsd === null) invalid.push(PRESENT_COST_PARAM_NAMES.jpyPerUsd);
  if (stitchJpyPerScreen === null) invalid.push(PRESENT_COST_PARAM_NAMES.stitchJpyPerScreen);
  if (jpyPerUsd === null || stitchJpyPerScreen === null) return { ok: false, invalid };
  return { ok: true, params: { jpyPerUsd, stitchJpyPerScreen } };
}

/** 実行時の値（関数の中でだけ呼ぶ）。ok:false なら呼ぶ側は AI を呼ばない */
export function readPresentCostParams(): PresentCostParamsResult {
  return parsePresentCostParams({ jpyPerUsd: jpyPerUsdParam.value(), stitchJpyPerScreen: stitchJpyParam.value() });
}

// ---------------------------------------------------------------------------
// 最悪値と実費の円（§5・DB-M6）
// ---------------------------------------------------------------------------

/** 最悪のトークン数 = 上限文字数 × 1 トークン/字 + system + max_tokens（出力） */
export function presentWorstTokens(input: { capChars: number; systemTokens: number; maxTokens: number }): { inputTokens: number; outputTokens: number } {
  for (const v of [input.capChars, input.systemTokens, input.maxTokens]) {
    if (!Number.isFinite(v) || v < 0) throw new Error('presentWorstTokens: invalid input');
  }
  return { inputTokens: Math.ceil(input.capChars) + Math.ceil(input.systemTokens), outputTokens: Math.ceil(input.maxTokens) };
}

/** マイクロドル → 円（切り上げの整数。過小に数えない） */
export function microUsdToJpy(micro: number, params: PresentCostParams): number {
  if (!Number.isFinite(micro) || micro < 0) throw new Error('microUsdToJpy: invalid amount');
  return Math.ceil((micro / 1_000_000) * params.jpyPerUsd);
}

/** Claude 1 回の予約額（円）。pricing.json に無いモデルは throw（設定の誤り＝呼ばない） */
export function claudeWorstJpy(worst: { inputTokens: number; outputTokens: number; model: string }, params: PresentCostParams): number {
  const micro = costMicroUsd(worst.model, { input: worst.inputTokens, cacheWrite: 0, cacheRead: 0, output: worst.outputTokens });
  return microUsdToJpy(micro, params);
}

/**
 * Gemini（gemini-4-hydrogen。0.67.0 ライブ提案のデザイン生成）の単価と最悪値。
 * [FACT 2026-12-15 プロトタイプ proto/present-gemini-spike の実測] 入力 1.50 USD / 100 万トークン・出力 7.50 USD / 100 万トークン・1 案 ¥10〜15。
 * 出力の最悪 = maxOutputTokens（思考トークンを含む）。入力の最悪 = GEMINI_MAX_INPUT_TOKENS（これを超える指示文は呼ばずに失敗にする。gemini.ts）
 */
export const GEMINI_INPUT_USD_PER_MTOK = 1.5;
export const GEMINI_OUTPUT_USD_PER_MTOK = 7.5;
/** 12-15 実データ（求人サイト）で 16,000・24,000 は MAX_TOKENS、48,000 で 3 案とも STOP（最大 約 25,300 + 思考 3,116）→ 48,000（ユーザー承認） */
export const GEMINI_MAX_OUTPUT_TOKENS = 48_000;
export const GEMINI_MAX_INPUT_TOKENS = 40_000;

/** Gemini の使用トークン → 円（切り上げ。過小に数えない） */
export function geminiJpy(tokens: { input: number; output: number }, params: PresentCostParams): number {
  if (!Number.isFinite(tokens.input) || !Number.isFinite(tokens.output) || tokens.input < 0 || tokens.output < 0) throw new Error('geminiJpy: invalid tokens');
  return Math.ceil(((tokens.input * GEMINI_INPUT_USD_PER_MTOK + tokens.output * GEMINI_OUTPUT_USD_PER_MTOK) / 1_000_000) * params.jpyPerUsd);
}

/** Gemini 1 回の予約額（円）= 最悪の入力 + 最大の出力 */
export function geminiWorstJpyPerCall(params: PresentCostParams): number {
  return geminiJpy({ input: GEMINI_MAX_INPUT_TOKENS, output: GEMINI_MAX_OUTPUT_TOKENS }, params);
}

/**
 * OpenAI（gpt-6.3-astra。デザイン生成の別の出口・PRESENT_DESIGN_PROVIDER=openai）の単価と最悪値。
 * [FACT 2026-12-16 developers.openai.com/api/docs/pricing] Standard・272K 以下: 入力 8.00 USD / 100 万トークン・出力 40.00 USD / 100 万トークン（出力は推論のトークンを含む）。
 * 入出力の上限は Gemini と同じ（同じ指示文・同じ大きさの HTML）
 */
export const OPENAI_DESIGN_INPUT_USD_PER_MTOK = 8;
export const OPENAI_DESIGN_OUTPUT_USD_PER_MTOK = 40;

export function openaiDesignJpy(tokens: { input: number; output: number }, params: PresentCostParams): number {
  if (!Number.isFinite(tokens.input) || !Number.isFinite(tokens.output) || tokens.input < 0 || tokens.output < 0) throw new Error('openaiDesignJpy: invalid tokens');
  return Math.ceil(((tokens.input * OPENAI_DESIGN_INPUT_USD_PER_MTOK + tokens.output * OPENAI_DESIGN_OUTPUT_USD_PER_MTOK) / 1_000_000) * params.jpyPerUsd);
}

export function openaiDesignWorstJpyPerCall(params: PresentCostParams): number {
  return openaiDesignJpy({ input: GEMINI_MAX_INPUT_TOKENS, output: GEMINI_MAX_OUTPUT_TOKENS }, params);
}

/**
 * 0.69.0 image2html: デザイン画像を作る gemini-3-pro-image の単価と最悪値（ユーザー決定 2026-12-16 D4）。
 * 最悪の前提 = 出力トークン 4,000（画像 2K ≈ 1,120 ＋ 文字・思考。全部を画像の単価で見る）× 120 USD / 100 万 ＋ 入力 20,000 トークン × 2 USD / 100 万（写真 5 枚を添付しても 2K 以内に収まる想定）。
 * [UNKNOWN] 公式の単価表は資料間で食い違う（プロトタイプ README）→ 実費は Google Cloud の請求で確認。実測（プロトタイプ 12-16）は 1 案 約 ¥35（画像＋HTML）。
 * 2 回目の HTML 化は gemini-4-hydrogen（geminiWorstJpyPerCall と同じ最悪値）。予約は **外部呼び出しごと**（task.ts が call 番号で額を変える）
 */
export const GEMINI_IMAGE_INPUT_USD_PER_MTOK = 2;
export const GEMINI_IMAGE_OUTPUT_USD_PER_MTOK = 120;
export const GEMINI_IMAGE_MAX_INPUT_TOKENS = 30_000;
/** 添付画像 1 枚の入力トークン（最悪値。Gemini は 1 枚 最大 1,120）。指示文の字数に足して入力の上限と比べる（0.70.0: サイトの画像も添付するため 20,000 → 30,000） */
export const GEMINI_IMAGE_TOKENS_EACH = 1_120;
/** 画像（2K ≈ 1,120）＋文字・思考の余裕。呼び出しに maxOutputTokens は付けない（画像モデルが受け付けるか未確認のため。超過は実行時に警告ログ） */
export const GEMINI_IMAGE_MAX_OUTPUT_TOKENS = 4_000;

/** 画像モデル 1 回の円（切り上げ）。output = 画像の出力トークン（文字の出力・思考は最悪値に含めない前提。実費はログに残す） */
export function geminiImageJpy(tokens: { input: number; output: number }, params: PresentCostParams): number {
  if (!Number.isFinite(tokens.input) || !Number.isFinite(tokens.output) || tokens.input < 0 || tokens.output < 0) throw new Error('geminiImageJpy: invalid tokens');
  return Math.ceil(((tokens.input * GEMINI_IMAGE_INPUT_USD_PER_MTOK + tokens.output * GEMINI_IMAGE_OUTPUT_USD_PER_MTOK) / 1_000_000) * params.jpyPerUsd);
}

/** 画像モデル 1 回の予約額（円） */
export function geminiImageWorstJpyPerCall(params: PresentCostParams): number {
  return geminiImageJpy({ input: GEMINI_IMAGE_MAX_INPUT_TOKENS, output: GEMINI_IMAGE_MAX_OUTPUT_TOKENS }, params);
}

/**
 * 0.70.0 image2html: 写真の作り直し（gemini-3.1-flash-image。切り出した写真を参照に「文字なしの同じ写真」へ）の単価と最悪値（ユーザー指定 2026-12-16）。
 * 最悪の前提 = 入力 2,000 トークン × 0.5 USD / 100 万 ＋ 出力 2,520 トークン（4K 相当まで見る保守値。実際の 2K は約 1,680）× 60 USD / 100 万。
 * [UNKNOWN] 公式の単価表は資料間で食い違う → 実費は Google Cloud の請求で確認（プロトタイプ 12-16 実測は 1 枚 約 ¥8）
 */
export const GEMINI_FLASH_IMAGE_INPUT_USD_PER_MTOK = 0.5;
export const GEMINI_FLASH_IMAGE_OUTPUT_USD_PER_MTOK = 60;
export const GEMINI_FLASH_IMAGE_MAX_INPUT_TOKENS = 2_000;
export const GEMINI_FLASH_IMAGE_MAX_OUTPUT_TOKENS = 2_520;

/** 写真の作り直し 1 回の円（切り上げ） */
export function geminiFlashImageJpy(tokens: { input: number; output: number }, params: PresentCostParams): number {
  if (!Number.isFinite(tokens.input) || !Number.isFinite(tokens.output) || tokens.input < 0 || tokens.output < 0) throw new Error('geminiFlashImageJpy: invalid tokens');
  return Math.ceil(((tokens.input * GEMINI_FLASH_IMAGE_INPUT_USD_PER_MTOK + tokens.output * GEMINI_FLASH_IMAGE_OUTPUT_USD_PER_MTOK) / 1_000_000) * params.jpyPerUsd);
}

/** 写真の作り直し 1 回の予約額（円） */
export function geminiFlashImageWorstJpyPerCall(params: PresentCostParams): number {
  return geminiFlashImageJpy({ input: GEMINI_FLASH_IMAGE_MAX_INPUT_TOKENS, output: GEMINI_FLASH_IMAGE_MAX_OUTPUT_TOKENS }, params);
}

/** 1 案あたりの写真の作り直しの上限（reserveUnit の call 番号は 2 〜 1 + この数） */
export const IMAGE2HTML_REGEN_MAX = 6;

/** image2html の外部呼び出し番号（reserveUnit の引数。0 = 画像、1 = HTML 化、2 以降 = 写真の作り直し）ごとの予約額 */
export function image2htmlWorstJpyPerCall(call: number, params: PresentCostParams): number {
  if (call === 0) return geminiImageWorstJpyPerCall(params);
  return call === 1 ? geminiWorstJpyPerCall(params) : geminiFlashImageWorstJpyPerCall(params);
}

/** Stitch 1 回の呼び出しの予約額（円） */
export function stitchWorstJpyPerCall(params: PresentCostParams): number {
  return Math.ceil(params.stitchJpyPerScreen);
}

// ---------------------------------------------------------------------------
// 台帳（Firestore transaction）
// ---------------------------------------------------------------------------

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const isState = (v: unknown): v is PresentReservationState => v === 'open' || v === 'settled' || v === 'charged';
const CALL_KEY_RE = /^[A-Za-z0-9_-]{1,700}$/;
/** 同時の予約（worker 最大 4 + poll）で競合しても落ちにくいよう、既定 5 より多く再試行する */
const TX_OPTIONS = { maxAttempts: 10 } as const;

function assertReserveRequest(req: ReserveRequest): void {
  if (typeof req.runId !== 'string' || !CALL_KEY_RE.test(req.runId)) throw new Error('reserve: invalid runId');
  if (typeof req.callKey !== 'string' || !CALL_KEY_RE.test(req.callKey)) throw new Error('reserve: invalid callKey');
  if (!Number.isInteger(req.worstJpy) || req.worstJpy < 0) throw new Error('reserve: invalid worstJpy');
  if (!Number.isInteger(req.stitchUnits) || req.stitchUnits < 0) throw new Error('reserve: invalid stitchUnits');
  if (!Number.isFinite(req.nowMs)) throw new Error('reserve: invalid nowMs');
}

interface OpenReservation {
  ref: DocumentReference;
  monthKey: string;
  worstJpy: number;
  stitchUnits: number;
  dayKey?: string;
}

/** 月の使用量の書き込み: 円は usagePaths の全部へ、Stitch の単位は天井の文書へ（天井が usagePaths にあれば同じ書き込みにまとめる＝present は 1 回） */
function writeUsage(tx: Transaction, db: Firestore, book: LedgerBook, monthKey: string, jpy: Record<string, unknown>, stitchDelta: number, day?: { key: string; jpy: number }): void {
  const paths = book.usagePaths(monthKey);
  const ceiling = book.stitchCeilingPath(monthKey);
  paths.forEach((p, i) => {
    const extra: Record<string, unknown> = {};
    if (p === ceiling || book.stitchShare) extra.stitchUnits = FieldValue.increment(stitchDelta);
    if (i === 0 && day && day.jpy !== 0) extra.jpyByDay = { [day.key]: FieldValue.increment(day.jpy) };
    tx.set(db.doc(p), { ...jpy, ...extra }, { merge: true });
  });
  if (!paths.includes(ceiling)) tx.set(db.doc(ceiling), { stitchUnits: FieldValue.increment(stitchDelta) }, { merge: true });
}

/** 計上（open → settled / charged）の書き込み。読み取りは呼ぶ側が先に済ませる（transaction の規則） */
function writeCharge(tx: Transaction, db: Firestore, book: LedgerBook, runRef: DocumentReference, runExists: boolean, r: OpenReservation, state: 'settled' | 'charged', actualJpy: number): void {
  tx.update(r.ref, { state, actualJpy });
  if (runExists) tx.update(runRef, { reservedJpy: FieldValue.increment(-r.worstJpy), spentJpy: FieldValue.increment(actualJpy) });
  book.usagePaths(r.monthKey).forEach((p, i) => {
    const day = i === 0 && r.dayKey && actualJpy !== r.worstJpy ? { jpyByDay: { [r.dayKey]: FieldValue.increment(actualJpy - r.worstJpy) } } : {};
    tx.set(db.doc(p), { reservedJpy: FieldValue.increment(-r.worstJpy), spentJpy: FieldValue.increment(actualJpy), ...day }, { merge: true });
  });
}

function openOf(ref: DocumentReference, data: Partial<PresentReservationDoc> | undefined): OpenReservation | null {
  if (!data || !isState(data.state) || data.state !== 'open' || typeof data.monthKey !== 'string') return null;
  const dayKey = (data as { dayKey?: unknown }).dayKey;
  return { ref, monthKey: data.monthKey, worstJpy: num(data.worstJpy), stitchUnits: num(data.stitchUnits), ...(typeof dayKey === 'string' ? { dayKey } : {}) };
}

/** taskKey（`present:{runId}:v{i}:{attempt}` 等）の予約だけを選ぶための callKey の接頭辞（presentCallKey と同じ ':'→'_'） */
export const presentCallKeyPrefix = (taskKey: string): string => `${taskKey.replace(/:/g, '_')}_`;

export interface ChargeOpenOptions {
  /** 指定したタスクの予約だけ（variant の lease 切れ等）。省略は run の全部（削除・sweep） */
  taskKey?: string;
  /** 複数のタスクの予約だけ（1 つの transaction で複数の variant の lease 切れを計上するとき。読みは 1 回）。taskKey と同時に指定しない */
  taskKeys?: readonly string[];
}

/**
 * transaction の中で run の open の予約を最悪値で計上する（読み取り → 書き込みの順。呼ぶ側はこの前に自分の読み取りを済ませ、後に自分の書き込みをしてよい）。
 * 削除（U5 delete.ts）は同じ transaction で state=deleting を書くために使う。run が無くても予約と月は直す。変えた件数を返す
 */
export async function chargeOpenInTx(tx: Transaction, db: Firestore, runId: string, opts: ChargeOpenOptions = {}, book: LedgerBook = PRESENT_BOOK): Promise<number> {
  const runRef = db.doc(book.runPath(runId));
  const runSnap = await tx.get(runRef);
  const q = book.reservationsOf(runRef).where('state', '==', 'open');
  const snap = await tx.get(q);
  const prefixes = opts.taskKeys !== undefined ? opts.taskKeys.map(presentCallKeyPrefix) : opts.taskKey === undefined ? null : [presentCallKeyPrefix(opts.taskKey)];
  const open = snap.docs
    .filter((d) => prefixes === null || prefixes.some((pf) => d.id.startsWith(pf)))
    .map((d) => openOf(d.ref, d.data() as Partial<PresentReservationDoc>))
    .filter((r): r is OpenReservation => r !== null);
  for (const r of open) writeCharge(tx, db, book, runRef, runSnap.exists, r, 'charged', r.worstJpy);
  return open.length;
}

export interface FirestoreLedgerOptions {
  logger?: AiLogger;
  /** 省略は PRESENT_BOOK */
  book?: LedgerBook;
}

export type PresentLedger = Ledger & {
  chargeOpen(runId: string, opts?: ChargeOpenOptions): Promise<number>;
};

/** Firestore の台帳（Ledger の本物。mock モードでも同じものを使い、円の計上だけ 0 にする等は呼ぶ側で） */
export function createFirestoreLedger(db: Firestore, options: FirestoreLedgerOptions = {}): PresentLedger {
  const log = options.logger ?? functionsLogger;
  const book = options.book ?? PRESENT_BOOK;

  async function close(op: 'settle' | 'chargeWorst' | 'release', runId: string, callKey: string, actual: (r: OpenReservation) => number | null): Promise<void> {
    if (typeof runId !== 'string' || !CALL_KEY_RE.test(runId) || typeof callKey !== 'string' || !CALL_KEY_RE.test(callKey)) throw new Error(`${op}: invalid key`);
    const runRef = db.doc(book.runPath(runId));
    const resRef = db.doc(book.reservationPath(runId, callKey));
    const outcome = await db.runTransaction(async (tx) => {
      const [runSnap, resSnap] = await Promise.all([tx.get(runRef), tx.get(resRef)]);
      const r = openOf(resRef, resSnap.data() as Partial<PresentReservationDoc> | undefined);
      if (!r) return { done: false as const, state: resSnap.exists ? String((resSnap.data() as { state?: unknown }).state) : 'missing' };
      const a = actual(r);
      if (a === null) {
        // 送信前の失敗: 予約を戻す（Stitch 単位も戻す。呼んでいないため）
        tx.delete(resRef);
        if (runSnap.exists) tx.update(runRef, { reservedJpy: FieldValue.increment(-r.worstJpy) });
        writeUsage(tx, db, book, r.monthKey, { reservedJpy: FieldValue.increment(-r.worstJpy) }, -r.stitchUnits, r.dayKey ? { key: r.dayKey, jpy: -r.worstJpy } : undefined);
      } else {
        writeCharge(tx, db, book, runRef, runSnap.exists, r, op === 'settle' ? 'settled' : 'charged', a);
      }
      return { done: true as const, monthKey: r.monthKey, worstJpy: r.worstJpy, jpy: a };
    }, TX_OPTIONS);
    if (!outcome.done) {
      // 削除後・二重の精算: 既に最悪値で計上済み（または消えた）。返金しない
      log.warn(`${book.logPrefix}.noop`, { op, runId, callKey, state: outcome.state });
      return;
    }
    log.info(book.logPrefix, { op, runId, callKey, monthKey: outcome.monthKey, worstJpy: outcome.worstJpy, jpy: outcome.jpy });
  }

  return {
    async reserve(req: ReserveRequest): Promise<ReserveResult> {
      assertReserveRequest(req);
      const monthKey = presentMonthKey(req.nowMs);
      const runRef = db.doc(book.runPath(req.runId));
      const resRef = db.doc(book.reservationPath(req.runId, req.callKey));
      const usagePaths = book.usagePaths(monthKey);
      const usageRef = db.doc(usagePaths[0]);
      const ceilingPath = book.stitchCeilingPath(monthKey);
      // 天井が月の円の文書と同じなら読みは 1 回（present）。別なら別に読む
      const ceilingRef = ceilingPath === usagePaths[0] ? usageRef : db.doc(ceilingPath);
      const result = await db.runTransaction(async (tx): Promise<ReserveResult & { state?: string; before?: number; dayBefore?: number }> => {
        const [runSnap, resSnap, usageSnap, ceilingRead] = await Promise.all([tx.get(runRef), tx.get(resRef), tx.get(usageRef), ceilingRef === usageRef ? null : tx.get(ceilingRef)]);
        if (!runSnap.exists) return { ok: false, code: 'not-found' };
        const run = runSnap.data() as Record<string, unknown>;
        if (run.state === 'deleting') return { ok: false, code: 'deleting' };
        // 同じ callKey は二重に予約しない。使い回すのは open の予約だけ（settled / charged は既に呼んで閉じた＝もう一度呼ぶと二重の支出。SEC-LOW4）
        if (resSnap.exists) {
          const state = String((resSnap.data() as { state?: unknown }).state);
          return state === 'open' ? { ok: true, reused: true, state } : { ok: false, code: 'bad-state', state };
        }
        const usage = (usageSnap.data() ?? {}) as Record<string, unknown>;
        const ceiling = ceilingRead === null ? usage : ((ceilingRead.data() ?? {}) as Record<string, unknown>);
        if (num(run.spentJpy) + num(run.reservedJpy) + req.worstJpy > book.caps.runJpy) return { ok: false, code: 'cap-run' };
        if (book.caps.monthJpy !== null && num(usage.spentJpy) + num(usage.reservedJpy) + req.worstJpy > book.caps.monthJpy) return { ok: false, code: 'cap-month' };
        if (num(ceiling.stitchUnits) + req.stitchUnits > book.caps.stitchMonthUnits) return { ok: false, code: 'cap-stitch-month' };
        // 契約の PresentReservationDoc.expireAt は画面の読み取り形（epoch ミリ秒）。保存の正は Timestamp（TTL ポリシーが読む型）
        const dayKey = book.dayJpy?.keyOf(req.nowMs);
        const dayBefore = dayKey ? num(((usage.jpyByDay ?? {}) as Record<string, unknown>)[dayKey]) : 0;
        const doc: Omit<PresentReservationDoc, 'expireAt'> & { expireAt?: Timestamp; dayKey?: string } = {
          ...(dayKey ? { dayKey } : {}),
          by: String(run.by ?? ''),
          // TTL は run と同じ（run の Timestamp をそのまま写す）。run に expireAt が無い帳簿（スタジオ。時間で消さない）は書かない（undefined は Firestore が拒否する）
          ...(run.expireAt === undefined ? {} : { expireAt: run.expireAt as Timestamp }),
          monthKey,
          worstJpy: req.worstJpy,
          stitchUnits: req.stitchUnits,
          state: 'open',
          actualJpy: null,
        };
        tx.create(resRef, doc);
        tx.update(runRef, { reservedJpy: FieldValue.increment(req.worstJpy) });
        writeUsage(tx, db, book, monthKey, { reservedJpy: FieldValue.increment(req.worstJpy) }, req.stitchUnits, dayKey ? { key: dayKey, jpy: req.worstJpy } : undefined);
        return { ok: true, reused: false, before: num(ceiling.stitchUnits), dayBefore };
      }, TX_OPTIONS);
      const fields = { runId: req.runId, callKey: req.callKey, monthKey, worstJpy: req.worstJpy, stitchUnits: req.stitchUnits };
      if (!result.ok) log.warn(`${book.logPrefix}.refused`, { ...fields, code: result.code, ...(result.state ? { state: result.state } : {}) });
      else if (result.reused) log.warn(`${book.logPrefix}.reused`, { ...fields, state: result.state });
      else {
        log.info(`${book.logPrefix}.reserved`, fields);
        // U7: 天井の 50 / 80 / 100% をまたいだ（ログは確定後に 1 回。コードと数だけ）／ 1 日の円が threshold を超えた（ERROR。止めない）
        if (book.ceilingAlert && req.stitchUnits > 0 && result.before !== undefined) {
          const cap = book.caps.stitchMonthUnits; const after = result.before + req.stitchUnits;
          for (const pct of [50, 80, 100]) {
            const t = (cap * pct) / 100;
            if (result.before < t && after >= t) log.warn(book.ceilingAlert.event, { event: book.ceilingAlert.event, monthKey, units: after, pct, source: book.ceilingAlert.source });
          }
        }
        if (book.dayJpy && result.dayBefore !== undefined && result.dayBefore <= book.dayJpy.threshold && result.dayBefore + req.worstJpy > book.dayJpy.threshold) {
          log.error(book.dayJpy.event, { event: book.dayJpy.event, dayKey: book.dayJpy.keyOf(req.nowMs), jpy: result.dayBefore + req.worstJpy, threshold: book.dayJpy.threshold });
        }
      }
      return result.ok ? { ok: true, reused: result.reused } : { ok: false, code: result.code };
    },

    async settle({ runId, callKey, actualJpy }): Promise<void> {
      // 実費が数でない・負なら最悪値（過小に数えない）。実費は切り上げの整数
      await close('settle', runId, callKey, (r) => (Number.isFinite(actualJpy) && actualJpy >= 0 ? Math.ceil(actualJpy) : r.worstJpy));
    },

    async chargeWorst({ runId, callKey }): Promise<void> {
      await close('chargeWorst', runId, callKey, (r) => r.worstJpy);
    },

    async release({ runId, callKey }): Promise<void> {
      await close('release', runId, callKey, () => null);
    },

    async chargeOpen(runId: string, opts: ChargeOpenOptions = {}): Promise<number> {
      if (typeof runId !== 'string' || !CALL_KEY_RE.test(runId)) throw new Error('chargeOpen: invalid runId');
      const n = await db.runTransaction((tx) => chargeOpenInTx(tx, db, runId, opts, book), TX_OPTIONS);
      log.info(`${book.logPrefix}.chargeOpen`, { runId, taskKey: opts.taskKey ?? null, charged: n });
      return n;
    },
  };
}

/**
 * Claude の結果で予約を閉じる: 成功 → 実費（costMicroUsd を円に）、送信後の失敗・タイムアウト → 最悪値、送信前の失敗 → 戻す
 */
export async function closeClaudeReservation(
  ledger: Ledger, key: { runId: string; callKey: string }, result: ClaudeResult<unknown>, toJpy: PresentCostParams | ((costMicroUsd: number) => number),
): Promise<void> {
  // 円換算は params（本物）か関数（worker の PresentPricing.claudeActualJpy。mock は 0 / テストの円）。閉じ方の実装はここ 1 か所（task.ts callClaude もここを通る）
  const convert = typeof toJpy === 'function' ? toJpy : (micro: number) => microUsdToJpy(micro, toJpy);
  if (result.ok) {
    // 実費が不正（数でない・負）なら最悪値（settle が数でない値を最悪値にする）
    const jpy = Number.isFinite(result.costMicroUsd) && result.costMicroUsd >= 0 ? convert(result.costMicroUsd) : Number.NaN;
    return ledger.settle({ ...key, actualJpy: jpy });
  }
  if (result.sent) return ledger.chargeWorst(key);
  return ledger.release(key);
}
