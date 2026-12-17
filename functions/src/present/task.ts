/**
 * ライブ営業プレゼンの worker presentRunTask の本体（PRESENT_LIVE_PLAN §3・§4・§5・§8 U5・AC3・AC4・AC10・AC14・AC20）。
 * - 1 タスク = 1 つの仕事（brief / 1 案。analyze は 2026-12-08 に廃止＝残ったタスクを閉じるだけ）。鍵は presentTaskKey（Cloud Tasks の id はその sha256。index.ts）
 * - 始めに「実行権」を取る（transaction: 状態・gen / attempt・execToken が空 → 自分の token と lease を書く）。取れなければ何もしない
 *   （同じタスクの二重配信・古い世代・削除中は捨てる。warn で鍵を出す）
 * - 書き込みの transaction はすべて「run がある・deleting でない・token が一致」を確かめる（presentWritable。§4 DB-H4）
 * - AI を呼ぶ前に必ず台帳で予約（Ledger.reserve。上限なら呼ばない）。呼んだ後は成功 = 実費、送信後の失敗 = 最悪値、送信前 = 戻す
 * - lease を過ぎた段は expireStale（callable が呼ぶ）で failed（lease-expired）にし、その段の open の予約を最悪値で計上する（AC20）
 * - ログは ID・段・種別のコード・HTTP 状態・所要時間・円だけ（本文・回答・HTML・例外のメッセージを出さない。§7 SEC-M6）
 */
import type { DocumentReference, Firestore, Timestamp, Transaction } from 'firebase-admin/firestore';
import { errorCodeOf, type AiLogger } from '../ai/log';
import {
  PRESENT_ART_LIMITS,
  PRESENT_BEFORE_PART_ID,
  PRESENT_COLLECTIONS,
  PRESENT_FREE_DESIGN_LIMITS,
  PRESENT_LEASE_MS,
  PRESENT_SIZE_LIMITS,
  PRESENT_TEXT_LIMITS,
  PRESENT_VARIANT_INDEXES,
  isPresentArtDirection,
  isPresentBeforeImages,
  isPresentDesignPickDoc,
  isPresentErrorCode,
  isPresentPhotoMetas,
  presentDesignImages,
  presentPhotoPartId,
  presentFreeDesignOf,
  isPresentSiteStyle,
  isPresentSiteType,
  isPresentTaskPayload,
  presentRunKind,
  resolvePresentPersona,
  presentAnswerAfterPackKeys,
  validateAnswers,
  presentAnalyzeTaskKey,
  presentBlobPath,
  presentBriefTaskKey,
  presentCallKey,
  presentImageSummary,
  presentMobileBlobPath,
  presentMobilePath,
  presentMobileTaskKey,
  presentMotionLevel,
  presentRunPath,
  presentTaskKey,
  presentVariantPath,
  presentVariantTaskKey,
  presentWantsMobile,
  sniffImageMime,
  type PresentAnswers,
  type PresentArtDirection,
  type PresentArtVariant,
  type PresentBeforeImage,
  type PresentBrief,
  type PresentCallName,
  type PresentErrorCode,
  type PresentMobileDoc,
  type PresentOutline,
  type PresentPersona,
  type PresentRunState,
  type PresentSiteType,
  type PresentTaskPayload,
  type PresentVariantDoc,
  type PresentVariantIndex,
  type PresentVariantStatus,
} from '../ai/shared/presentContract';
import { claudeWorstJpy, closeClaudeReservation, microUsdToJpy, stitchWorstJpyPerCall, type PresentCostParams, type PresentLedger } from './cost';
import { applyArt, artPrompt, aspectOf, detailKey, brandDenyWords, cleanSubject, ensureBgSlot, fillsFromHtml, fitArtFills, hideEmptyPhotos, paletteOf, planArt, toWebpDataUrl, type ArtImageGenerator, type ArtImageRequest, type ArtKind } from './artFill';
import { applyDecisions, beforeImageSrcs, buildReviewParts, collectReviewSlots, refillFromSite, reviewCandidates, validateDecisions, type ImageReviewer } from './imageReview';
import { extractSiteImages, pickSiteImageIds } from './siteImages';
import { buildAfterHtml, type AfterBuildOptions, type CompileCss, type TailwindConfigData } from './afterHtml';
import type { AiUsage, ClaudeAdapter, ClaudeResult, PresentArtSite, PresentClientRequest, PresentPhotoImage, PresentSiteImage, PresentTaskQueue, StitchGenerator, StitchResult } from './ports';
import { selectDesignKnowledge, type KnowledgeBriefInput, type KnowledgeSelection } from './designKnowledge';
import { PRESENT_PROMPT_VERSIONS, STC_ANSWER_DIRECTIVES, hasPresentAngles } from './prompts';

// ---------------------------------------------------------------------------
// 費用の単価（本物 = params + pricing.json、mock = 0。テストは円を注入する）
// ---------------------------------------------------------------------------

export interface PresentPricing {
  /** Claude 1 回の予約額（円） */
  claudeWorstJpy(call: ClaudeCall): number;
  /** Claude の実費（マイクロドル → 円） */
  claudeActualJpy(costMicroUsd: number): number;
  /** Stitch 1 回の呼び出しの予約額（円。実費が分からないので精算も同じ額） */
  stitchJpyPerCall(call?: number): number;
  /** Stitch 1 回の呼び出しの単位（月の Stitch 上限に数える数。本物 1・mock 0） */
  stitchUnitsPerCall(): number;
}

export function livePricing(claude: ClaudeAdapter, params: PresentCostParams): PresentPricing {
  return {
    claudeWorstJpy: (call) => {
      if (call !== 'art') return claudeWorstJpy(claude.worstCase(call), params);
      // 0.61.0: artWorstCase の無いアダプタには art の値段が無い（runBrief はその段に入らない。入ったら設定の誤り＝throw → 段は null）
      if (!claude.artWorstCase) throw new Error('art-not-priced');
      return claudeWorstJpy(claude.artWorstCase(), params);
    },
    claudeActualJpy: (micro) => microUsdToJpy(micro, params),
    stitchJpyPerCall: () => stitchWorstJpyPerCall(params),
    stitchUnitsPerCall: () => 1,
  };
}

export function mockPricing(o: { claudeJpy?: number; stitchJpy?: number; stitchUnits?: number } = {}): PresentPricing {
  return {
    claudeWorstJpy: () => o.claudeJpy ?? 0,
    claudeActualJpy: () => o.claudeJpy ?? 0,
    stitchJpyPerCall: () => o.stitchJpy ?? 0,
    stitchUnitsPerCall: () => o.stitchUnits ?? 0,
  };
}

/** worker が 1 回の実行で使う AI の出口（mode ごとに index.ts が作る） */
export interface PresentRuntime {
  mode: 'mock' | 'on';
  claude: ClaudeAdapter;
  stitch: StitchGenerator;
  pricing: PresentPricing;
  /** 0.58.0: After の静的 CSS（既定は afterHtml.ts の compileTailwindCss。テストで投げる・遅い実装に差し替える） */
  compileAfterCss?: CompileCss;
  /** 方式B の 2 段目（挿絵・背景の画像生成）。無ければ生成しない（国旗だけ入れる） */
  art?: { gen: ArtImageGenerator; jpyPerImage: number; review?: { reviewer: ImageReviewer; worstJpy: number; actualJpy: (t: { input: number; output: number }) => number } };
  /** 0.69.0: 出口（image2html）が動き・飾りまで作る＝After に演出パック・動きの層を足さない */
  ownDesign?: boolean;
}

export interface PresentTaskDeps {
  db: Firestore;
  now: () => number;
  newToken: () => string;
  ledger: PresentLedger;
  tasks: PresentTaskQueue;
  log: AiLogger;
  /** 'off' = 何もしない。null = 設定が不正・出口が無い（実行権を取った段を unavailable で失敗にする） */
  runtime: () => Promise<PresentRuntime | 'off' | null>;
  /** 0.61.0: アートディレクションの段の差し替え口（テスト用。既定 = selectDesignKnowledge・PRESENT_ART_DIRECTION） */
  art?: PresentArtDeps;
}

/**
 * 0.61.0 アートディレクションの段（PLAN_0.61.0_ART_DIRECTION §5.4・AC-5・AC-9・§12）の切り替え。**読むのはこのファイルだけ**。
 * false にすると: brief 段で呼ばない・予約しない・保存しない（null）、かつ variant 段は保存済みの artDirection があっても使わない（STC-001 は 1.3.0 と同じ文）
 */
export const PRESENT_ART_DIRECTION = false; // 2026-12-06: 評価で不合格（盲検 3/6・段階 1 K1 24/315）。PLAN_0.61.0 §11.3 の事前の判定どおり false で出す

export interface PresentArtDeps {
  /** 知識パックの選び方（既定 selectDesignKnowledge。throw してよい＝段は null） */
  select?: (brief: KnowledgeBriefInput, persona: PresentPersona) => KnowledgeSelection;
  /** フラグの上書き（テスト用。既定 PRESENT_ART_DIRECTION） */
  enabled?: boolean;
}

const artEnabled = (deps: Pick<PresentTaskDeps, 'art'>): boolean => deps.art?.enabled ?? PRESENT_ART_DIRECTION;

// ---------------------------------------------------------------------------
// 文書の読み方（Firestore の値を信じすぎない）
// ---------------------------------------------------------------------------

export type RunData = Record<string, unknown> & { state?: PresentRunState };
export type VariantData = Record<string, unknown> & { status?: PresentVariantStatus };

export const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const TERMINAL: ReadonlySet<unknown> = new Set(['ready', 'failed']);
const LIVE_VARIANT: ReadonlySet<unknown> = new Set(['queued', 'generating', 'checking']);

export const runRef = (db: Firestore, runId: string) => db.doc(presentRunPath(runId));
export const variantRef = (db: Firestore, runId: string, i: PresentVariantIndex) => db.doc(presentVariantPath(runId, i));
const variantRefs = (db: Firestore, runId: string) => PRESENT_VARIANT_INDEXES.map((i) => variantRef(db, runId, i));
/** 0.66.0: スマホ案 presentVariants/m{i}（brief.device が both のときだけある） */
export const mobileRef = (db: Firestore, runId: string, i: PresentVariantIndex) => db.doc(presentMobilePath(runId, i));
const mobileRefs = (db: Firestore, runId: string) => PRESENT_VARIANT_INDEXES.map((i) => mobileRef(db, runId, i));

/** 1 案の worker のタスク（PC 案 = variant・スマホ案 = mobile） */
type DesignPayload = Extract<PresentTaskPayload, { kind: 'variant' | 'mobile' }>;

/** run が書ける状態か（ある・deleting でない） */
export const runAlive = (run: RunData | undefined): run is RunData => !!run && run.state !== 'deleting';

/** 全文書に付ける by と expireAt（run の値をそのまま写す。expireAt は TTL のため Timestamp。run に無い＝期限なしなら書かない: undefined は Firestore が拒否する） */
export const ownerFields = (run: RunData) => ({ by: String(run.by ?? ''), ...(run.expireAt === undefined || run.expireAt === null ? {} : { expireAt: run.expireAt as Timestamp }) });

// ---------------------------------------------------------------------------
// 仕上げ（3 案がそろったら run を ready / failed に。§3・AC14）
// ---------------------------------------------------------------------------

const CAP_CODES: ReadonlySet<unknown> = new Set(['cap-run', 'cap-month', 'cap-stitch-month']);

/** 3 案（この transaction で書く値を反映した後）から run の更新。まだそろっていない・generating でないなら null */
export function finalizePatch(run: RunData, variants: (VariantData | undefined)[]): Record<string, unknown> | null {
  if (run.state !== 'generating' || run.stage !== 'variants') return null;
  if (variants.length !== PRESENT_VARIANT_INDEXES.length || variants.some((v) => !v || !TERMINAL.has(v.status))) return null;
  if (variants.some((v) => v?.status === 'ready')) return { state: 'ready', errorCode: null, execToken: null, leaseUntil: null };
  const cap = variants.map((v) => v?.errorCode).find((c) => CAP_CODES.has(c));
  return { state: 'failed', stage: 'variants', errorCode: (cap as PresentErrorCode | undefined) ?? 'stitch-failed', execToken: null, leaseUntil: null };
}

// ---------------------------------------------------------------------------
// lease 切れ（AC20。callable の retry と start の掃除から呼ぶ）
// ---------------------------------------------------------------------------

/**
 * lease を過ぎた段を failed（lease-expired）にし、その段のタスクの open の予約を最悪値で計上する。変えた段のタスク鍵を返す。
 * - analyze（廃止前の古い文書だけ）: insightsStatus=ok・insights=[]（気づき 0 件で閉じる。open の予約は他の段と同じく計上）
 * - brief: run を failed（stage brief）
 * - 案: queued / generating は failed。checking（HTML はできている）は ready + checkStatus failed（AC4: 案は隠さない）
 * - 0.66.0 スマホ案: queued / generating は failed（run の仕上げには数えない。run が ready / failed でも失効させる）
 */
export async function expireStale(db: Firestore, ledger: PresentLedger, runId: string, now: number, log: AiLogger): Promise<string[]> {
  const ref = runRef(db, runId);
  const expired = await db.runTransaction(async (tx) => {
    const [runSnap, ...dSnaps] = await Promise.all([tx.get(ref), ...variantRefs(db, runId).map((r) => tx.get(r)), ...mobileRefs(db, runId).map((r) => tx.get(r))]);
    const vSnaps = dSnaps.slice(0, PRESENT_VARIANT_INDEXES.length);
    const mSnaps = dSnaps.slice(PRESENT_VARIANT_INDEXES.length);
    const run = runSnap.data() as RunData | undefined;
    if (!runAlive(run)) return [];
    const keys: string[] = [];
    const runPatch: Record<string, unknown> = {};
    if (run.insightsStatus === 'pending' && num(run.analyzeLeaseUntil) > 0 && num(run.analyzeLeaseUntil) < now) {
      Object.assign(runPatch, { insightsStatus: 'ok', insights: [], analyzeToken: null, analyzeLeaseUntil: null });
      keys.push(presentAnalyzeTaskKey(runId, num(run.analyzeGen)));
    }
    if (run.state === 'generating' && run.stage === 'brief' && num(run.leaseUntil) > 0 && num(run.leaseUntil) < now) {
      Object.assign(runPatch, { state: 'failed', errorCode: 'lease-expired', execToken: null, leaseUntil: null });
      keys.push(presentBriefTaskKey(runId, num(run.gen)));
    }
    const after: (VariantData | undefined)[] = [];
    const writes: [DocumentReference, Record<string, unknown>][] = [];
    vSnaps.forEach((s, idx) => {
      const v = s.data() as VariantData | undefined;
      if (v && LIVE_VARIANT.has(v.status) && num(v.leaseUntil) > 0 && num(v.leaseUntil) < now) {
        const made = v.status === 'checking' && (v.html !== null || v.screenshot !== null);
        const patch = made
          ? { status: 'ready', checkStatus: 'failed', execToken: null, leaseUntil: null }
          : { status: 'failed', errorCode: 'lease-expired', execToken: null, leaseUntil: null };
        writes.push([s.ref, patch]);
        after.push({ ...v, ...patch } as VariantData);
        keys.push(presentVariantTaskKey(runId, PRESENT_VARIANT_INDEXES[idx], num(v.attempt)));
      } else after.push(v);
    });
    mSnaps.forEach((s, idx) => {
      const m = s.data() as VariantData | undefined;
      if (m && LIVE_VARIANT.has(m.status) && num(m.leaseUntil) > 0 && num(m.leaseUntil) < now) {
        writes.push([s.ref, { status: 'failed', errorCode: 'lease-expired', execToken: null, leaseUntil: null }]);
        keys.push(presentMobileTaskKey(runId, PRESENT_VARIANT_INDEXES[idx], num(m.attempt)));
      }
    });
    if (keys.length === 0) return [];
    const fin = finalizePatch({ ...run, ...runPatch } as RunData, after);
    for (const [r, p] of writes) tx.update(r, p);
    const patch = { ...runPatch, ...(fin ?? {}) };
    if (Object.keys(patch).length) tx.update(ref, patch);
    return keys;
  });
  for (const taskKey of expired) {
    const charged = await ledger.chargeOpen(runId, { taskKey });
    log.warn('present.lease.expired', { event: 'present.lease', runId, taskKey, charged });
  }
  return expired;
}

// ---------------------------------------------------------------------------
// 投入（ALREADY_EXISTS は warn で鍵を出す。無音にしない）
// ---------------------------------------------------------------------------

export async function enqueuePresentTask(tasks: PresentTaskQueue, payload: PresentTaskPayload, log: AiLogger): Promise<'enqueued' | 'exists'> {
  const r = await tasks.enqueue(payload);
  const key = presentTaskKey(payload);
  if (r === 'exists') log.warn('present.task.exists', { event: 'present.task', status: 'exists', runId: payload.runId, taskKey: key });
  else log.info('present.task.enqueued', { event: 'present.task', status: 'enqueued', runId: payload.runId, taskKey: key });
  return r;
}

// ---------------------------------------------------------------------------
// worker の本体
// ---------------------------------------------------------------------------

type ClaudeCall = 'brief' | 'check' | 'art';
const SAFE_FAIL_CODE = { brief: 'brief-failed', check: 'check-failed', art: 'art-failed' } as const;

/** outline を Stitch へ送る一部（≤ stitchOutlineChars。site.ts で redact 済み） */
export function outlineText(o: PresentOutline | null): string {
  if (!o) return '';
  return [o.title, ...o.headings, ...o.nav, o.body].filter(Boolean).join('\n').slice(0, PRESENT_TEXT_LIMITS.stitchOutlineChars);
}

/**
 * Claude チェックの「入力にあった文字」（outline・回答の自由記述・brief。数字・連絡先の照合用）。
 * 0.63.0: 新設は outline が無いので、追加情報（newSite.info・redact 済み）を根拠に含める（AC8・Re-review 1 条件 4）
 */
export function knownText(o: PresentOutline | null, answers: PresentAnswers | null, brief: PresentBrief, newSiteInfo: string | null = null, freeDesign: string | null = null): string {
  const a = answers ? Object.values(answers).map((x) => x.text ?? '').filter(Boolean) : [];
  // 0.66.0: 自由設計の自由記述（redact 済み）も入力にあった事実として扱う
  return [outlineText(o), ...(newSiteInfo ? [newSiteInfo] : []), ...(freeDesign ? [freeDesign] : []), ...a, brief.summary, ...brief.mustKeep, ...brief.sections].join('\n');
}

/**
 * 0.66.0 自由設計（run.freeDesign・run.photos の種類と使い方。画像は持たない）。形が違う値は使わない。どちらも無ければ null
 * （＝ AI へ渡すキーを足さない＝今の版と同じ文）
 */
export function presentClientRequestOf(run: RunData): PresentClientRequest | null {
  const freeDesign = presentFreeDesignOf(run.freeDesign);
  const photos = isPresentPhotoMetas(run.photos) ? [...run.photos].sort((a, b) => a.slot - b.slot).map((x) => ({ kind: x.kind, usage: x.usage })) : [];
  return freeDesign || photos.length ? { freeDesign, photos } : null;
}

/** 0.66.0: After の枠に使う目録（写真があれば [...写真, ...Before]。無ければ Before のまま＝null も null のまま） */
export function presentDesignImagesOf(run: RunData, beforeImages: PresentBeforeImage[] | null): PresentBeforeImage[] | null {
  const photos = isPresentPhotoMetas(run.photos) ? run.photos : [];
  return photos.length ? presentDesignImages(beforeImages, photos) : beforeImages;
}

/** 0.63.0: 新設の run の newSite（kind が new で形が合うものだけ。種類と追加情報だけ取り出す）。リニューアル・形が違えば null */
export function newSiteOf(run: RunData): { siteType: PresentSiteType; info: string } | null {
  if (presentRunKind(run) !== 'new') return null;
  const ns = run.newSite as { siteType?: unknown; info?: unknown } | null | undefined;
  if (!ns || !isPresentSiteType(ns.siteType) || typeof ns.info !== 'string') return null;
  return { siteType: ns.siteType, info: ns.info };
}

async function safeClaude<T>(call: ClaudeCall, fn: () => Promise<ClaudeResult<T>>): Promise<ClaudeResult<T>> {
  const started = Date.now();
  try {
    return await fn();
  } catch {
    // 出口は投げない約束（ports.ts）。投げたら送信後の失敗として扱う（最悪値で計上。メッセージは捨てる）
    return { ok: false, code: SAFE_FAIL_CODE[call], sent: true, httpStatus: null, durationMs: Date.now() - started };
  }
}

export async function handlePresentTask(data: unknown, deps: PresentTaskDeps): Promise<void> {
  const { log } = deps;
  if (!isPresentTaskPayload(data)) {
    log.warn('present.task.invalid', { event: 'present.task', status: 'invalid' });
    return;
  }
  const p = data;
  const taskKey = presentTaskKey(p);
  const started = deps.now();
  const base = { event: 'present.task', kind: p.kind, runId: p.runId, taskKey };
  const rt = await deps.runtime();
  if (rt === 'off') {
    log.warn('present.task.disabled', { ...base, status: 'disabled' });
    return;
  }
  try {
    if (p.kind === 'analyze') await dropAnalyze(p, taskKey, deps);
    else if (p.kind === 'brief') await runBrief(p, taskKey, rt, deps);
    else await runVariant(p, taskKey, rt, deps);
    log.info('present.task.done', { ...base, status: 'done', durationMs: deps.now() - started });
  } catch (e) {
    log.error('present.task.error', { ...base, status: 'error', errorCode: errorCodeOf(e), durationMs: deps.now() - started });
  }
}

// ---------- 予約つきの Claude 呼び出し ----------

type Reserved = { ok: true; callKey: string } | { ok: false; code: PresentErrorCode; drop: boolean };

async function reserveFor(deps: PresentTaskDeps, runId: string, taskKey: string, call: PresentCallName, worstJpy: number, stitchUnits: number): Promise<Reserved> {
  const callKey = presentCallKey(taskKey, call);
  const r = await deps.ledger.reserve({ runId, callKey, worstJpy, stitchUnits, nowMs: deps.now() });
  if (r.ok) return { ok: true, callKey };
  // bad-state = この callKey は既に閉じている（古い・二重の実行）。AI を呼ばず、段の状態も書かない（書き込みは token で守られている）
  return { ok: false, code: r.code, drop: r.code === 'not-found' || r.code === 'deleting' || r.code === 'bad-state' };
}

async function callClaude<T>(deps: PresentTaskDeps, rt: PresentRuntime, runId: string, taskKey: string, call: ClaudeCall, fn: () => Promise<ClaudeResult<T>>):
  Promise<{ ok: true; value: T } | { ok: false; code: PresentErrorCode; drop: boolean }> {
  const res = await reserveFor(deps, runId, taskKey, `claude-${call}`, rt.pricing.claudeWorstJpy(call), 0);
  if (!res.ok) return res;
  const r = await safeClaude(call, fn);
  // 閉じ方（成功 = 実費・送信後の失敗 = 最悪値・送信前 = 戻す）は cost.ts の 1 か所だけ
  await closeClaudeReservation(deps.ledger, { runId, callKey: res.callKey }, r, (micro) => rt.pricing.claudeActualJpy(micro));
  deps.log.info('present.ai.claude', { event: 'present.ai', call, runId, taskKey, ok: r.ok, code: r.ok ? null : r.code, httpStatus: r.ok ? null : r.httpStatus, durationMs: r.durationMs });
  return r.ok ? { ok: true, value: r.value } : { ok: false, code: r.code, drop: false };
}

// ---------- analyze（廃止。2026-12-08 ユーザー判断） ----------

/**
 * 今のページの気づき（PRM-PRES-ANL-001）は廃止。新しい run は積まない（request.ts）。デプロイ前に積まれて残ったタスクだけがここへ来る:
 * AI は呼ばず予約もしない。まだ誰も取っていない pending なら ok（気づき 0 件）で閉じる。握り潰しは warn で残す
 */
async function dropAnalyze(p: Extract<PresentTaskPayload, { kind: 'analyze' }>, taskKey: string, deps: PresentTaskDeps): Promise<void> {
  const ref = runRef(deps.db, p.runId);
  const closed = await deps.db.runTransaction(async (tx) => {
    const run = (await tx.get(ref)).data() as RunData | undefined;
    if (!runAlive(run) || num(run.analyzeGen) !== p.gen || run.insightsStatus !== 'pending' || str(run.analyzeToken)) return false;
    tx.update(ref, { insightsStatus: 'ok', insights: [], analyzeToken: null, analyzeLeaseUntil: null });
    return true;
  });
  deps.log.warn('present.task.skip', { event: 'present.task', status: 'analyze-removed', runId: p.runId, taskKey, closed });
}

// ---------- brief（要件整理 → 3 案を積む） ----------

async function runBrief(p: Extract<PresentTaskPayload, { kind: 'brief' }>, taskKey: string, rt: PresentRuntime | null, deps: PresentTaskDeps): Promise<void> {
  const { db } = deps;
  const ref = runRef(db, p.runId);
  const token = deps.newToken();
  const claimed = await db.runTransaction(async (tx) => {
    const run = (await tx.get(ref)).data() as RunData | undefined;
    if (!runAlive(run) || run.state !== 'generating' || run.stage !== 'brief' || num(run.gen) !== p.gen || str(run.execToken)) return null;
    tx.update(ref, { execToken: token, leaseUntil: deps.now() + PRESENT_LEASE_MS.brief });
    return run;
  });
  if (!claimed) {
    deps.log.warn('present.task.skip', { event: 'present.task', status: 'not-claimed', runId: p.runId, taskKey });
    return;
  }
  const guard = (run: RunData | undefined): run is RunData =>
    runAlive(run) && run.state === 'generating' && run.stage === 'brief' && num(run.gen) === p.gen && run.execToken === token;
  const fail = (code: PresentErrorCode) => db.runTransaction(async (tx) => {
    const run = (await tx.get(ref)).data() as RunData | undefined;
    if (!guard(run)) return false;
    tx.update(ref, { state: 'failed', stage: 'brief', errorCode: code, execToken: null, leaseUntil: null });
    return true;
  });
  const answers = (claimed.answers ?? null) as PresentAnswers | null;
  if (!rt || !answers) {
    await fail('unavailable');
    deps.log.error('present.task.unavailable', { event: 'present.task', runId: p.runId, taskKey, reason: !rt ? 'runtime' : 'answers' });
    return;
  }
  const outline = (claimed.outline ?? null) as PresentOutline | null;
  // 0.63.0: 新設は newSite（種類と redact 済みの追加情報）を渡す。リニューアルは今まで通り（キーを足さない）
  const ns = newSiteOf(claimed);
  // 0.66.0: 自由設計があるときだけ client を足す（retry も保存値を読む）
  const client = presentClientRequestOf(claimed);
  const r = await callClaude(deps, rt, p.runId, taskKey, 'brief', () => rt.claude.brief({ ...(ns ? { outline, answers, newSite: ns } : { outline, answers }), ...(client ? { client } : {}) }));
  if (!r.ok) {
    if (!r.drop) await fail(r.code);
    return;
  }
  const brief = r.value;
  // 0.61.0: アートディレクションの段（失敗しても run は失敗にしない＝null で 0.60.0 の経路。AC-5）
  let artDirection: PresentArtDirection | null = null;
  if (artEnabled(deps) && rt.claude.artDirection && rt.claude.artWorstCase) {
    // lease を max(今の lease, now + 90 s) に更新してから呼ぶ（r1 M4。延ばすだけ＝brief の lease 180 s の残りを縮めない）。
    // 更新は runArtStage の try の中で行う（codex P2: Firestore が throw しても run を止めず art = null で brief を書く）。
    // guard が通らない = 'drop'（今と同じく何も書かない）／lease が既に切れている = 'expired'（art を飛ばして brief を書く。書く側の guard が最後に決める）
    const renewLease = () => db.runTransaction(async (tx): Promise<'ok' | 'drop' | 'expired'> => {
      const run = (await tx.get(ref)).data() as RunData | undefined;
      if (!guard(run)) return 'drop';
      if (num(run.leaseUntil) <= deps.now()) return 'expired';
      tx.update(ref, { leaseUntil: Math.max(num(run.leaseUntil), deps.now() + PRESENT_ART_LIMITS.leaseRenewMs) });
      return 'ok';
    });
    const art = await runArtStage(deps, rt, p.runId, taskKey, brief, claimed, renewLease);
    if (art === 'drop') return;
    artDirection = art;
  }
  // 書く: brief・stage=variants・3 案（queued）。attempt は前の値 + 1（同じ鍵のタスク ID を作り直さない）
  // 0.66.0: device が both ならスマホ 3 案（m0..m2）も queued で作る。both でなければ前の gen のスマホ案を消す（画像の塊は TTL・削除に任せる）
  const wantsMobile = presentWantsMobile(brief);
  const written = await db.runTransaction(async (tx) => {
    const [runSnap, ...dSnaps] = await Promise.all([tx.get(ref), ...variantRefs(db, p.runId).map((v) => tx.get(v)), ...mobileRefs(db, p.runId).map((m) => tx.get(m))]);
    const vSnaps = dSnaps.slice(0, PRESENT_VARIANT_INDEXES.length);
    const mSnaps = dSnaps.slice(PRESENT_VARIANT_INDEXES.length);
    const run = runSnap.data() as RunData | undefined;
    if (!guard(run)) return null;
    const now = deps.now();
    const attempts = vSnaps.map((s) => (s.exists ? num((s.data() as VariantData).attempt) + 1 : 0));
    const mobileAttempts = mSnaps.map((s) => (s.exists ? num((s.data() as VariantData).attempt) + 1 : 0));
    tx.update(ref, { brief, artDirection, stage: 'variants', execToken: null, leaseUntil: null, errorCode: null });
    PRESENT_VARIANT_INDEXES.forEach((i, idx) => {
      const doc: PresentVariantDoc = {
        ...ownerFields(run), index: i, status: 'queued', attempt: attempts[idx], errorCode: null, execToken: null,
        leaseUntil: now + PRESENT_LEASE_MS.variant, html: null, checkStatus: 'pending', check: null, screenshot: null,
      } as unknown as PresentVariantDoc;
      tx.set(vSnaps[idx].ref, doc);
    });
    PRESENT_VARIANT_INDEXES.forEach((i, idx) => {
      if (!wantsMobile) {
        if (mSnaps[idx].exists) tx.delete(mSnaps[idx].ref);
        return;
      }
      const doc: PresentMobileDoc = {
        ...ownerFields(run), index: i, status: 'queued', attempt: mobileAttempts[idx], errorCode: null, execToken: null,
        leaseUntil: now + PRESENT_LEASE_MS.variant, html: null, afterHtml: null, screenshot: null,
      } as unknown as PresentMobileDoc;
      tx.set(mSnaps[idx].ref, doc);
    });
    return { attempts, mobileAttempts };
  });
  if (!written) {
    deps.log.warn('present.task.dropped', { event: 'present.task', status: 'write-dropped', runId: p.runId, taskKey });
    return;
  }
  for (const i of PRESENT_VARIANT_INDEXES) {
    await enqueueVariant(deps, { kind: 'variant', runId: p.runId, requestId: p.requestId, gen: p.gen, index: i, attempt: written.attempts[i] });
  }
  if (!wantsMobile) return;
  for (const i of PRESENT_VARIANT_INDEXES) {
    await enqueueVariant(deps, { kind: 'mobile', runId: p.runId, requestId: p.requestId, gen: p.gen, index: i, attempt: written.mobileAttempts[i] });
  }
}

// ---------- 0.61.0 アートディレクションの段（PLAN_0.61.0_ART_DIRECTION §5.4） ----------

/** 空を数える文字の項目（ルール層が空にした・書かれなかった、の両方を数える。concept・avoid は対象外）。ログには項目名の列挙と数だけ出す */
const ART_TEXT_FIELDS = ['typography', 'colorUse', 'imagery', 'sectionRhythm'] as const;

/** run から PresentArtSite（hex・URL・画像・outline の本文を持たない。AC-7）。形が違う値は無い扱い */
export function presentArtSiteOf(run: RunData): PresentArtSite {
  // 0.63.0 新設: 今のサイトは無い（空＝artSiteIsEmpty。案1 を keep-current にしない）
  if (presentRunKind(run) === 'new') return { fontKind: null, hasSiteColors: false, headings: [], images: null };
  const style = isPresentSiteStyle(run.siteStyle) ? run.siteStyle : null;
  const outline = (run.outline ?? null) as PresentOutline | null;
  const headings = Array.isArray(outline?.headings) ? outline.headings.filter((h): h is string => typeof h === 'string') : [];
  const beforeImages = isPresentBeforeImages(run.beforeImages) ? run.beforeImages : null;
  return {
    fontKind: style?.fontKind ?? null,
    hasSiteColors: !!style && [style.bg, style.text, style.primary, style.accent].some((c) => c !== null),
    headings,
    images: beforeImages ? presentImageSummary(beforeImages) : null,
  };
}

/**
 * 段の全体を try で包む（r1 M5）。どこで throw しても null（run は失敗にしない）。予約の後で throw したら最悪値で計上（過小に数えない）。
 * 'drop' = lease の更新で guard が通らない、または予約が not-found / deleting / bad-state（今の callClaude の drop と同じ＝何も書かない）
 * ログ present.ai.art は ok / code / 版 / パックの版 / 落とした節の数 / 業種の key / 空の項目の数と名前 / durationMs / トークン数だけ（AC-10。本文を出さない）
 */
async function runArtStage(
  deps: PresentTaskDeps, rt: PresentRuntime, runId: string, taskKey: string, brief: PresentBrief, run: RunData,
  renewLease: () => Promise<'ok' | 'drop' | 'expired'>,
): Promise<PresentArtDirection | null | 'drop'> {
  const started = deps.now();
  const promptVersion = PRESENT_PROMPT_VERSIONS.art;
  const base = { event: 'present.ai', call: 'art', runId, taskKey, promptVersion };
  let stage = 'lease';
  let sel: KnowledgeSelection | null = null;
  let callKey: string | null = null;
  let closed = false;
  const packFields = () => (sel ? { packHash: sel.hash, packIds: sel.ids.length, droppedSections: sel.droppedSections, industries: sel.industries } : {});
  const failed = (code: string, extra: Record<string, unknown> = {}) => {
    deps.log.warn('present.ai.art', { ...base, ok: false, code, stage, ...packFields(), ...extra, durationMs: deps.now() - started });
    return null;
  };
  try {
    const lease = await renewLease();
    if (lease === 'drop') {
      deps.log.warn('present.task.dropped', { event: 'present.task', status: 'write-dropped', runId, taskKey });
      return 'drop';
    }
    if (lease === 'expired') return failed('lease-expired');
    stage = 'select';
    // 1208 lead M1: 性格は resolvePresentPersona だけが決める（回答の d1 → brief の語。Stitch の Mood・After のパックと同じ答え）
    const persona = resolvePresentPersona(brief, answersForDesign(run));
    sel = (deps.art?.select ?? selectDesignKnowledge)(brief, persona);
    if (!sel || typeof sel.text !== 'string' || sel.text.length > PRESENT_ART_LIMITS.knowledgeChars) return failed('knowledge-invalid');
    stage = 'site';
    const site = presentArtSiteOf(run);
    stage = 'size';
    // 予約の入力の上限（1 字 = 1 トークンの最悪値と同じ数）。adapter は system + message がこれを超えたら送らない（art-too-large・sent:false。r1 S7）
    const maxInputChars = rt.claude.artWorstCase!().inputTokens;
    if (!Number.isInteger(maxInputChars) || maxInputChars <= 0) return failed('size-invalid');
    const worstJpy = rt.pricing.claudeWorstJpy('art');
    stage = 'reserve';
    const res = await reserveFor(deps, runId, taskKey, 'claude-art', worstJpy, 0);
    if (!res.ok) {
      failed(res.code, { drop: res.drop });
      return res.drop ? 'drop' : null;
    }
    callKey = res.callKey;
    stage = 'call';
    const client = presentClientRequestOf(run);
    const r = await safeClaude('art', () => rt.claude.artDirection!({ brief, persona, site, knowledge: sel!.text, maxInputChars, ...(client ? { client } : {}) }));
    stage = 'close';
    await closeClaudeReservation(deps.ledger, { runId, callKey }, r, (micro) => rt.pricing.claudeActualJpy(micro));
    closed = true;
    if (!r.ok) return failed(r.code, { sent: r.sent, httpStatus: r.httpStatus });
    stage = 'build';
    const variants = r.value;
    // blanked = 3 案の文字の項目 4 つのうち空のものの数（ルール層が空にした分＋Claude が元から空で返した分。concept・avoid は数えない）
    const blankedFields = Array.isArray(variants)
      ? variants.flatMap((v, i) => ART_TEXT_FIELDS.filter((f) => typeof v?.[f] === 'string' && v[f].trim() === '').map((f) => `${i}.${f}`))
      : [];
    const usage: AiUsage = r.usage;
    const dir = {
      variants, promptVersion, persona, blanked: blankedFields.length,
      pack: { ids: sel.ids, hash: sel.hash, droppedSections: sel.droppedSections, industries: sel.industries },
    };
    const tokens = { inputTokens: usage?.inputTokens ?? null, outputTokens: usage?.outputTokens ?? null };
    if (!isPresentArtDirection(dir)) return failed('art-invalid', tokens);
    const bytes = Buffer.byteLength(JSON.stringify(dir), 'utf8');
    if (bytes > PRESENT_ART_LIMITS.savedBytes) return failed('art-too-big', { ...tokens, bytes });
    deps.log.info('present.ai.art', {
      ...base, ok: true, code: null, ...packFields(), blanked: dir.blanked, blankedFields, bytes, ...tokens, durationMs: deps.now() - started,
    });
    return dir;
  } catch (e) {
    // 予約の後・閉じる前に throw したら最悪値で計上（closeClaudeReservation の途中で投げても二重には数えない＝台帳は閉じた予約を動かさない）
    if (callKey && !closed) {
      try {
        await deps.ledger.chargeWorst({ runId, callKey });
      } catch (e2) {
        deps.log.error('present.ai.art', { ...base, ok: false, code: 'charge-failed', stage, errorCode: errorCodeOf(e2) });
      }
    }
    return failed('art-error', { errorCode: errorCodeOf(e) });
  }
}

/** 1 案（PC 案・0.66.0 スマホ案）を積む。積めなければその案を failed（unavailable）にして仕上げる */
export async function enqueueVariant(deps: Pick<PresentTaskDeps, 'db' | 'tasks' | 'log'>, payload: DesignPayload): Promise<boolean> {
  try {
    await enqueuePresentTask(deps.tasks, payload, deps.log);
    return true;
  } catch (e) {
    deps.log.error('present.task.enqueue-failed', { event: 'present.task', status: 'enqueue-failed', runId: payload.runId, taskKey: presentTaskKey(payload), errorCode: errorCodeOf(e) });
    await writeVariant(deps.db, payload, null, (v) => (v.status === 'queued' ? { status: 'failed', errorCode: 'unavailable', leaseUntil: null } : null));
    return false;
  }
}

/**
 * 1 案の書き込み（transaction）。run・3 案を読み、ガード（run が生きている・gen 一致・attempt 一致・token 一致（null なら未取得のまま））を通ったら
 * patch を書いて、3 案がそろえば run を仕上げる。patch が null なら何もしない。
 * 0.66.0 スマホ案（kind mobile）は run とその 1 件だけを読み、run は仕上げない（run の ready は PC 案だけで決まる）
 */
async function writeVariant(
  db: Firestore, p: DesignPayload, token: string | null,
  patchOf: (v: VariantData, run: RunData) => Record<string, unknown> | null, extra?: (tx: Transaction, run: RunData) => void,
): Promise<boolean> {
  const ref = runRef(db, p.runId);
  if (p.kind === 'mobile') {
    const mref = mobileRef(db, p.runId, p.index);
    return db.runTransaction(async (tx) => {
      const [runSnap, mSnap] = await Promise.all([tx.get(ref), tx.get(mref)]);
      const run = runSnap.data() as RunData | undefined;
      const mine = mSnap.data() as VariantData | undefined;
      if (!runAlive(run) || num(run.gen) !== p.gen || !mine || num(mine.attempt) !== p.attempt) return false;
      if ((mine.execToken ?? null) !== token) return false;
      const patch = patchOf(mine, run);
      if (!patch) return false;
      extra?.(tx, run);
      tx.update(mref, patch);
      return true;
    });
  }
  return db.runTransaction(async (tx) => {
    const [runSnap, ...vSnaps] = await Promise.all([tx.get(ref), ...variantRefs(db, p.runId).map((v) => tx.get(v))]);
    const run = runSnap.data() as RunData | undefined;
    const mine = vSnaps[p.index].data() as VariantData | undefined;
    if (!runAlive(run) || num(run.gen) !== p.gen || !mine || num(mine.attempt) !== p.attempt) return false;
    if ((mine.execToken ?? null) !== token) return false;
    const patch = patchOf(mine, run);
    if (!patch) return false;
    const after = vSnaps.map((s, idx) => (idx === p.index ? ({ ...mine, ...patch } as VariantData) : (s.data() as VariantData | undefined)));
    const fin = finalizePatch(run, after);
    extra?.(tx, run);
    tx.update(vSnaps[p.index].ref, patch);
    if (fin) tx.update(ref, fin);
    return true;
  });
}

// ---------- 0.58.0 After 用の HTML（buildAfterHtml。例外を投げない・失敗は null と warn 1 件） ----------

/**
 * 0.60.0 After の演出パック＋マスコット（PLAN_0.60.0_WOW §5.2-4）の切り替え。**読むのはこのファイルだけ**（lead r1 F2）。
 * false にすると pack を渡さない → マスコットの除外・飾り・パックの CSS が一緒に 0.59.0（presentMotionLevel の動きの層）へ戻る（functions の再デプロイ）
 */
export const AFTER_WOW_PACKS = true;

/**
 * buildAfterHtml の opts。wow のときだけ pack（案3 の性格は毎回 resolvePresentPersona。保存しない）。
 * 1208: answers（answersForDesign の値）があれば d1 のチップの性格を先に使う（Stitch の Mood 行・ART と同じ関数）
 * 1209 U7: 案1・案2 のパックも answers の d1 のチップから選ぶ（presentAnswerAfterPackKeys。上品・信頼ならポップを出さない）
 */
export function presentAfterBuildOptions(
  index: PresentVariantIndex, brief: PresentBrief | null, wow: boolean = AFTER_WOW_PACKS, compileCss?: CompileCss, answers: PresentAnswers | null = null,
): AfterBuildOptions {
  // 方式B（brief.angles）: 飾り・マスコットを置かない。動きの層＋主ボタンの数の上限・写真の枠の規則（afterHtml の angles）
  if (hasPresentAngles(brief)) {
    const cta = brief.angles[index]?.cta ?? brief.angles[0].cta;
    // オープニングは brief で 1 案だけに付く（無い案は付けない）
    const opening = brief.angles[index]?.opening;
    const bgMotion = brief.angles[index]?.bgMotion;
    const typeface = brief.angles[index]?.typeface;
    const b: AfterBuildOptions = { motion: presentMotionLevel(index), angles: { cta, ...(opening ? { opening } : {}), ...(bgMotion ? { bgMotion } : {}), ...(typeface ? { typeface } : {}) } };
    return compileCss ? { ...b, compileCss } : b;
  }
  const persona = resolvePresentPersona(brief, answers);
  // 1209 U7: 案1・案2 の飾りも d1 のチップから（回答が無い・d1 が読めない → key を付けない＝従来と同じ opts）
  const keys = wow && index !== 2 ? presentAnswerAfterPackKeys(answers) : null;
  const pack = keys ? { index, persona, key: index === 0 ? keys.v1 : keys.v2 } : { index, persona };
  const opts: AfterBuildOptions = wow ? { pack } : { motion: presentMotionLevel(index) };
  return compileCss ? { ...opts, compileCss } : opts;
}

/** 1208: answersForDesign の理由つき版（invalid は検査に通らなかった問いと理由のコードだけ。値は持たない） */
export type DesignAnswersResult =
  | { answers: PresentAnswers | null; invalid: null }
  | { answers: null; invalid: { qid: string | null; reason: string } };

/**
 * 1208: デザインに使う回答（STC_ANSWER_DIRECTIVES が false・無い → null。検査に通らない → null と invalid）。flag はテスト用。
 * 検査は run の kind で行う（Stitch の文の kind も run の kind から決める＝newSiteOf。食い違いは呼ぶ側が invalid 'kind-mismatch' にする）。
 * 返すのはチップだけ（自由記述は落とす。security LOW-1: Stitch へ送る入力に自由記述を持たせない）
 */
export function answersForDesignResult(run: RunData, flag: boolean = STC_ANSWER_DIRECTIVES): DesignAnswersResult {
  if (!flag || !run.answers) return { answers: null, invalid: null };
  const v = validateAnswers(run.answers, presentRunKind(run));
  if (!v.ok) return { answers: null, invalid: { qid: v.qid, reason: v.reason } };
  const out: PresentAnswers = {};
  for (const [qid, a] of Object.entries(v.answers)) if (a.choices.length) out[qid] = { choices: [...a.choices] };
  return { answers: out, invalid: null };
}

export function answersForDesign(run: RunData, flag: boolean = STC_ANSWER_DIRECTIVES): PresentAnswers | null {
  return answersForDesignResult(run, flag).answers;
}

/** 方式B の画像の枠を埋める（例外を投げない。失敗は元の HTML のまま）。ログは件数・ms・コードだけ（題材の語は出さない） */
async function artFor(
  deps: PresentTaskDeps, rt: PresentRuntime, runId: string, taskKey: string, index: PresentVariantIndex, html: string,
  brief: PresentBrief & { angles: NonNullable<PresentBrief['angles']> }, config: TailwindConfigData | null, mobile: boolean, host: string | null,
): Promise<string> {
  const t0 = deps.now();
  try {
    const deny = brandDenyWords(html, host);
    if (mobile) {
      const pc = await deps.db.doc(presentVariantPath(runId, index)).get();
      const r = fitArtFills(html, fillsFromHtml(pc.exists ? pc.get('afterHtml') : null, deny), deny);
      const h = hideEmptyPhotos(r.html);
      deps.log.info('present.art', { event: 'present.art', runId, index, mobile: true, ...r.stats, hiddenEmpty: h.hidden, ms: deps.now() - t0 });
      return h.html;
    }
    // 業種・切り口の題材（brief の motif）があれば背景はそれ。印の無いページは最初の section に背景の印を足す
    const motif = cleanSubject(brief.angles[index]?.motif, deny);
    if (motif) html = ensureBgSlot(html);
    const plan0 = planArt(html, deny);
    const plan = motif ? { ...plan0, bg: motif } : plan0;
    const art = new Map<string, string>();
    const photo = new Map<string, string>();
    let bg: string | null = null;
    let failed = 0;
    let customCount = 0;
    if (rt.art && (plan.art.length || plan.bg || plan.photo.length)) {
      const typeface = brief.angles[index]?.typeface ?? 'gothic';
      const colors = paletteOf(config);
      // 今のページの写真が入らなかった写真の枠は「イメージ写真」（人は写さない。section に「※写真はイメージです」）
      // 2026-12-16: 枠ごとの指示文（data-prompt）と大きさがあればそれで作る（無ければ今の型・決まった比率）
      const d = (kind: ArtKind, subject: string) => plan.detail?.get(kind === 'bg' ? 'bg' : detailKey(kind, subject)) ?? { prompt: null, size: null };
      const jobs: { kind: ArtKind; subject: string; aspect: ArtImageRequest['aspect'] }[] = [
        ...plan.photo.map((p) => ({ kind: 'photo' as const, subject: p.subject, aspect: p.aspect })),
        ...plan.art.map((subject) => ({ kind: 'art' as const, subject, aspect: '4:3' as const })),
        ...(plan.bg ? [{ kind: 'bg' as const, subject: plan.bg, aspect: '16:9' as const }] : []),
      ].map((j) => { const s = d(j.kind, j.subject).size; return s ? { ...j, aspect: aspectOf(String(s.w), String(s.h)) } : j; });
      let custom = 0;
      await Promise.all(jobs.map(async (j, k) => {
        const dj = d(j.kind, j.subject);
        if (dj.prompt) custom++;
        const url = await generateArtImage(deps, rt.art!, runId, taskKey, k, j.kind, artPrompt(j.kind, j.subject, typeface, colors, dj.prompt), j.aspect, dj.size ?? undefined);
        if (!url) failed++;
        else if (j.kind === 'bg') bg = url;
        else if (j.kind === 'photo') photo.set(j.subject, url);
        else art.set(j.subject, url);
      }));
      customCount = custom;
    }
    const r = fitArtFills(html, { art, bg, photo }, deny);
    // それでも空いた写真の枠は隠す（灰色の箱を出さない）
    const h = hideEmptyPhotos(r.html);
    deps.log.info('present.art', { event: 'present.art', runId, index, planned: plan.art.length + plan.photo.length + (plan.bg ? 1 : 0), failed, custom: customCount, ...r.stats, hiddenEmpty: h.hidden, ms: deps.now() - t0 });
    return h.html;
  } catch (e) {
    deps.log.warn('present.art', { event: 'present.art', runId, index, status: 'error', errorCode: errorCodeOf(e) });
    try {
      return applyArt(html, { art: new Map(), bg: null }).html;
    } catch {
      return html;
    }
  }
}

/** Before の HTML（presentParts の before・before-n をつなぐ） */
async function loadBeforeHtml(deps: PresentTaskDeps, runId: string): Promise<string | null> {
  const snap = await deps.db.collection(`${presentRunPath(runId)}/${PRESENT_COLLECTIONS.parts}`).get();
  const order = (id: string) => (id === 'before' ? 0 : Number(/^before-(\d+)$/.exec(id)?.[1] ?? NaN));
  const parts = snap.docs.filter((d) => Number.isFinite(order(d.id))).sort((a, b) => order(a.id) - order(b.id)).map((d) => d.get('html'));
  return parts.length && parts.every((x) => typeof x === 'string') ? parts.join('') : null;
}

/** 違和感チェック（例外を投げない。失敗はチェック前の HTML）。ログは枠の数・動作の数・ms・コードだけ（理由の文・画像は出さない） */
async function reviewFor(
  deps: PresentTaskDeps, review: NonNullable<NonNullable<PresentRuntime['art']>['review']>, runId: string, taskKey: string, index: PresentVariantIndex,
  html: string, beforeImages: PresentBeforeImage[] | null, mobile: boolean,
): Promise<string> {
  const t0 = deps.now();
  const base = { event: 'present.review', runId, index, ...(mobile ? { mobile: true } : {}) };
  try {
    // ロゴは見せない（外されるとヘッダーが灰色の四角になる）
    const skip = new Set((beforeImages ?? []).filter((i) => i.role === 'logo').map((i) => i.id));
    const slots = collectReviewSlots(html, skip);
    if (slots.length === 0) return html;
    const srcs = beforeImageSrcs(await loadBeforeHtml(deps, runId));
    const built = await buildReviewParts(slots, reviewCandidates(slots, beforeImages ?? [], srcs), srcs);
    if (built.slots.length === 0) return html;
    const res = await reserveFor(deps, runId, taskKey, 'gemini-review', review.worstJpy, 0);
    if (!res.ok) {
      deps.log.warn('present.review', { ...base, status: 'not-reserved', code: res.code });
      return html;
    }
    const key = { runId, callKey: res.callKey };
    const r = await review.reviewer.review(built.parts);
    if (r.ok) await deps.ledger.settle({ ...key, actualJpy: review.actualJpy(r.tokens) });
    else if (r.sent) await deps.ledger.chargeWorst(key);
    else await deps.ledger.release(key);
    if (!r.ok) {
      deps.log.warn('present.review', { ...base, status: 'failed', code: r.code, httpStatus: r.httpStatus, ...(r.finish ? { finish: r.finish } : {}), ms: deps.now() - t0 });
      return html;
    }
    const decisions = validateDecisions(r.raw, built.slots, built.candidates);
    const applied0 = applyDecisions(html, decisions, skip);
    // 外した写真の枠には、チェックを通った今のページの写真を入れ直す（入らない枠だけ、このあとイメージ写真になる）
    const banned = new Set(decisions.filter((d) => d.action === 'remove').flatMap((d) => { const c = built.slots.find((s) => s.n === d.slot)?.current; return c && 'site' in c ? [c.site] : []; }));
    const refill = refillFromSite(applied0.html, beforeImages ?? [], banned, skip);
    const applied = { ...applied0, html: refill.html };
    const kinds = decisions.filter((d) => d.action !== 'keep').map((d) => `${built.slots.find((s) => s.n === d.slot)?.kind ?? '?'}:${d.action}`);
    deps.log.info('present.review', { ...base, status: 'ok', slots: built.slots.length, candidates: built.candidates.length, swapped: applied.swapped, removed: applied.removed, refilled: refill.refilled, changes: kinds, ms: deps.now() - t0 });
    return applied.html;
  } catch (e) {
    deps.log.warn('present.review', { ...base, status: 'error', errorCode: errorCodeOf(e) });
    return html;
  }
}

/** 画像 1 枚（先に予約。上限なら呼ばない。成功＝1 枚の額・送信後の失敗＝最悪値・送信前＝戻す） */
async function generateArtImage(
  deps: PresentTaskDeps, art: NonNullable<PresentRuntime['art']>, runId: string, taskKey: string, k: number, kind: ArtKind, prompt: string,
  aspect: ArtImageRequest['aspect'] = kind === 'bg' ? '16:9' : '4:3', size?: { w: number; h: number },
): Promise<string | null> {
  const res = await reserveFor(deps, runId, taskKey, `image-${k}`, art.jpyPerImage, 0);
  if (!res.ok) return null;
  const key = { runId, callKey: res.callKey };
  const r = await art.gen.generate({ kind, prompt, aspect, ...(size ? { size } : {}) });
  if (r.ok) await deps.ledger.settle({ ...key, actualJpy: art.jpyPerImage });
  else if (r.sent) await deps.ledger.chargeWorst(key);
  else await deps.ledger.release(key);
  deps.log.info('present.ai.image', { event: 'present.ai', call: 'image', runId, taskKey, kind, ok: r.ok, code: r.ok ? null : r.code, httpStatus: r.ok ? null : r.httpStatus, durationMs: r.durationMs });
  return r.ok ? toWebpDataUrl(r.bytes, kind) : null;
}

/** 0.69.0: お客様の写真の画像（presentParts/photo-{slot}）を読む。目録（run.photos）と形が合うものだけ・WebP だけ。読めない写真は黙って落とさず warn */
async function loadPhotoImages(deps: PresentTaskDeps, runId: string, run: RunData): Promise<PresentPhotoImage[]> {
  const metas = isPresentPhotoMetas(run.photos) ? [...run.photos].sort((a, b) => a.slot - b.slot) : [];
  const out: PresentPhotoImage[] = [];
  for (const m of metas) {
    try {
      const snap = await runRef(deps.db, runId).collection(PRESENT_COLLECTIONS.parts).doc(presentPhotoPartId(m.slot)).get();
      const d = snap.data() as { data?: unknown } | undefined;
      const bytes = d?.data instanceof Uint8Array ? new Uint8Array(d.data) : null;
      if (bytes && bytes.length > 0 && bytes.length <= PRESENT_FREE_DESIGN_LIMITS.photoBytes && sniffImageMime(bytes) === 'image/webp') out.push({ slot: m.slot, kind: m.kind, usage: m.usage, mime: 'image/webp', bytes });
      else deps.log.warn('present.photo.skip', { event: 'present.photo', runId, slot: m.slot, reason: 'unreadable' });
    } catch {
      deps.log.warn('present.photo.skip', { event: 'present.photo', runId, slot: m.slot, reason: 'read-failed' });
    }
  }
  return out;
}

/**
 * 0.70.0: 今のサイトのロゴ・主な写真（リニューアルだけ。presentParts の Before HTML の data:image から。siteImages.ts）。
 * 読めない・無い・Before が無い（新設）なら空。画像の中身・URL はログに出さない（件数だけ）
 */
async function loadSiteImages(deps: PresentTaskDeps, runId: string, beforeImages: PresentBeforeImage[] | null): Promise<PresentSiteImage[]> {
  if (!beforeImages || pickSiteImageIds(beforeImages).length === 0) return [];
  try {
    let html = '';
    for (let n = 0; n < 16; n++) {
      const snap = await runRef(deps.db, runId).collection(PRESENT_COLLECTIONS.parts).doc(n === 0 ? PRESENT_BEFORE_PART_ID : `${PRESENT_BEFORE_PART_ID}-${n}`).get();
      const part = (snap.data() as { html?: unknown } | undefined)?.html;
      if (typeof part !== 'string') break;
      html += part;
    }
    return extractSiteImages(html, beforeImages);
  } catch {
    deps.log.warn('present.siteImages.skip', { event: 'present.siteImages', runId, reason: 'read-failed' });
    return [];
  }
}

async function afterHtmlFor(
  deps: PresentTaskDeps, rt: PresentRuntime, runId: string, index: PresentVariantIndex, html: string | null,
  config: TailwindConfigData | null, beforeImages: PresentBeforeImage[] | null, brief: PresentBrief | null, answers: PresentAnswers | null = null, mobile: boolean = false,
): Promise<string | null> {
  if (html === null) return null;
  // 0.66.0: スマホ案のログには mobile: true（PC 案のログの形は変えない）
  const dev = mobile ? { mobile: true } : {};
  try {
    const r = await buildAfterHtml(html, config, beforeImages, rt.ownDesign ? { allowI2h: true, ...(rt.compileAfterCss ? { compileCss: rt.compileAfterCss } : {}) } : presentAfterBuildOptions(index, brief, AFTER_WOW_PACKS, rt.compileAfterCss, answers));
    // 中身（HTML・alt・URL・語）は出さない。件数・バイト・ms・status・パックの鍵（列挙）・マスコットの枠の数だけ
    const pack = { ...(r.pack ? { pack: r.pack.key, mascotSlots: r.pack.mascotSlots } : {}), ...dev };
    if (r.html === null) deps.log.warn('present.after', { event: 'present.after', status: r.status, runId, index, bytes: r.bytes, ms: r.ms, ...pack });
    else deps.log.info('present.after', { event: 'present.after', status: r.status, runId, index, bytes: r.bytes, ms: r.ms, ...r.slots, ...pack });
    return r.html;
  } catch (e) {
    deps.log.warn('present.after', { event: 'present.after', status: 'error', runId, index, errorCode: errorCodeOf(e), ...dev });
    return null;
  }
}

// ---------- 1 案（Stitch → 保存 → Claude チェック）。0.66.0: スマホ案（kind mobile）も同じ道（deviceType MOBILE・Claude チェックなし） ----------

/**
 * 0.66.0 スマホ案の実行権の判定（transaction の中で読んだ値から）。PC 案と違い run が ready でも取れる（スマホ案だけの再試行）。
 * run が failed などで作る意味が無い ⇒ 'close'（Stitch を呼ばずに failed）。古い・二重のタスク ⇒ null（何もしない）
 */
export function mobileClaimOf(run: RunData | undefined, m: VariantData | undefined, p: { gen: number; attempt: number }): 'claim' | 'close' | null {
  if (!runAlive(run) || num(run.gen) !== p.gen) return null;
  if (!m || num(m.attempt) !== p.attempt || m.status !== 'queued' || str(m.execToken)) return null;
  if ((run.state === 'generating' || run.state === 'ready') && run.stage === 'variants' && run.brief && presentWantsMobile(run.brief as PresentBrief)) return 'claim';
  return 'close';
}

async function runVariant(p: DesignPayload, taskKey: string, rt: PresentRuntime | null, deps: PresentTaskDeps): Promise<void> {
  const { db, log } = deps;
  const mobile = p.kind === 'mobile';
  const ref = runRef(db, p.runId);
  const vref = mobile ? mobileRef(db, p.runId, p.index) : variantRef(db, p.runId, p.index);
  const token = deps.newToken();
  const claimed = await db.runTransaction(async (tx) => {
    const [runSnap, vSnap] = await Promise.all([tx.get(ref), tx.get(vref)]);
    const run = runSnap.data() as RunData | undefined;
    const v = vSnap.data() as VariantData | undefined;
    if (mobile) {
      const c = mobileClaimOf(run, v, p);
      if (c === null) return null;
      if (c === 'close') {
        // run が失敗している等: Stitch を呼ばずに閉じる（run の errorCode を写す。無ければ stitch-failed）
        const code: PresentErrorCode = isPresentErrorCode(run?.errorCode) ? run.errorCode : 'stitch-failed';
        tx.update(vref, { status: 'failed', errorCode: code, execToken: null, leaseUntil: null });
        return 'closed' as const;
      }
      tx.update(vref, { status: 'generating', execToken: token, leaseUntil: deps.now() + PRESENT_LEASE_MS.variant });
      return run as RunData;
    }
    if (!runAlive(run) || run.state !== 'generating' || num(run.gen) !== p.gen || !run.brief) return null;
    if (!v || num(v.attempt) !== p.attempt || v.status !== 'queued' || str(v.execToken)) return null;
    tx.update(vref, { status: 'generating', execToken: token, leaseUntil: deps.now() + PRESENT_LEASE_MS.variant });
    return run;
  });
  if (claimed === 'closed') {
    log.warn('present.task.skip', { event: 'present.task', status: 'mobile-closed', runId: p.runId, taskKey });
    return;
  }
  if (!claimed) {
    log.warn('present.task.skip', { event: 'present.task', status: 'not-claimed', runId: p.runId, taskKey });
    return;
  }
  const failVariant = (code: PresentErrorCode) =>
    writeVariant(db, p, token, () => ({ status: 'failed', errorCode: code, execToken: null, leaseUntil: null }));
  if (!rt) {
    await failVariant('unavailable');
    log.error('present.task.unavailable', { event: 'present.task', runId: p.runId, taskKey });
    return;
  }
  const brief = claimed.brief as PresentBrief;
  const outline = (claimed.outline ?? null) as PresentOutline | null;
  // 0.58.0: Before の画像の目録（形が違えば使わない）
  const beforeImages = isPresentBeforeImages(claimed.beforeImages) ? claimed.beforeImages : null;

  const dir = isPresentArtDirection(claimed.artDirection) ? claimed.artDirection : null;
  const newSite = newSiteOf(claimed);
  const art: PresentArtVariant | null = artEnabled(deps) ? dir?.variants[p.index] ?? null : null;
  // 1208（STC-001@1.7.0）: 回答のチップを Stitch の指示の節と案3 の性格に使う（保存値を信用せず検査し直す。通らなければ使わない＝1.6.0 の文）
  const da = answersForDesignResult(claimed);
  // run の kind（検査）と Stitch の文の kind（newSiteOf）が食い違えば回答を使わない（1208 lead nit）
  const kindMismatch = da.answers !== null && (presentRunKind(claimed) === 'new') !== (newSite !== null);
  const designAnswers = kindMismatch ? null : da.answers;
  const client = presentClientRequestOf(claimed);
  // 1208 lead M4: 保存済みの回答が検査に通らない（1.6.0 の文に落ちる）ときは warn。問いの id と理由のコードだけ（値は出さない）
  if (da.invalid || kindMismatch) {
    log.warn('present.answers.invalid', { event: 'present.answers', runId: p.runId, taskKey, qid: da.invalid?.qid ?? null, reason: da.invalid?.reason ?? 'kind-mismatch' });
  }

  // Stitch（呼ぶたびに先に 1 単位を予約。上限なら呼ばない）
  const reserved: { callKey: string; call: number }[] = [];
  let dropped = false;
  let st: StitchResult;
  try {
    st = await rt.stitch.generate({
      index: p.index, brief, outlineText: outlineText(outline), images: presentImageSummary(beforeImages),
      // 0.59.0: 検査に通らない・無い（0.59.0 より前の run）→ null（従来の色の行）
      siteStyle: isPresentSiteStyle(claimed.siteStyle) ? claimed.siteStyle : null,
      // 0.59.0: site.ts で redact 済みの見出し（prompts.ts が cleanText で 10 × 24 に切る）
      currentSections: Array.isArray(outline?.headings) ? outline.headings : [],
      // 0.61.0: 保存済みのディレクション（形が違えば null）。フラグ false なら保存済みでも使わない（r1 H3・AC-9）
      art,
      // 0.63.0: 新設だけ（種類だけ。追加情報の原文は Stitch へ送らない）。リニューアルはキーを足さない
      ...(newSite ? { newSite: { siteType: newSite.siteType } } : {}),
      // 1208 U4: 保存済みの designPick（submit で書いた値。retry もこれを読む）。無い・形が違えばキーを足さない
      ...(isPresentDesignPickDoc(claimed.designPick) ? { design: claimed.designPick } : {}),
      // 1208: 検査済みの回答（フラグ off・検査に通らないときはキーを足さない）
      ...(designAnswers ? { answers: designAnswers } : {}),
      // 0.66.0: スマホ案は MOBILE で固定（PC 案はキーを足さない＝brief.device から）
      ...(mobile ? { deviceType: 'MOBILE' as const } : {}),
      // 0.66.0: 自由設計（自由記述・写真の種類と使い方）があるときだけ
      ...(client ? { client } : {}),
      // 0.69.0: お客様の写真の画像そのもの（image2html だけ。setPresentPhoto で保存した分のみ・Before の画像は含めない）
      ...(rt.stitch.sendsPhotoImages ? { photoImages: await loadPhotoImages(deps, p.runId, claimed) } : {}),
      // 0.70.0: 今のサイトのロゴ・主な写真の画像（リニューアルだけ・image2html だけ。新設は Before が無いので空）
      ...(rt.stitch.sendsPhotoImages && !newSite ? await loadSiteImages(deps, p.runId, beforeImages).then((siteImages) => (siteImages.length ? { siteImages } : {})) : {}),
    }, {
      reserveUnit: async (call) => {
        const r = await reserveFor(deps, p.runId, taskKey, `stitch-${call}`, rt.pricing.stitchJpyPerCall(call), rt.pricing.stitchUnitsPerCall());
        if (r.ok) {
          reserved.push({ callKey: r.callKey, call });
          return { ok: true, reused: false };
        }
        if (r.drop) dropped = true;
        return { ok: false, code: r.code as 'cap-run' | 'cap-month' | 'cap-stitch-month' | 'not-found' | 'deleting' | 'bad-state' };
      },
    });
  } catch {
    st = { ok: false, code: 'stitch-failed', sent: reserved.length > 0, httpStatus: null, units: 0, durationMs: 0 };
  }
  // 予約できた単位の直後には必ず tools/call が出る（stitch.ts tool()）。出口が sent を少なく報告しても、予約した単位は戻さない（過小に数えない。SEC-LOW3）
  const wentOut = st.ok || st.sent || reserved.length > 0;
  for (const { callKey, call } of reserved) {
    const key = { runId: p.runId, callKey };
    if (st.ok) await deps.ledger.settle({ ...key, actualJpy: rt.pricing.stitchJpyPerCall(call) });
    else if (wentOut) await deps.ledger.chargeWorst(key);
    else await deps.ledger.release(key);
  }
  log.info('present.ai.stitch', { event: 'present.ai', call: 'stitch', runId: p.runId, taskKey, ok: st.ok, code: st.ok ? null : st.code, httpStatus: st.ok ? null : st.httpStatus, units: st.units, art: art !== null, mobile, durationMs: st.durationMs });
  if (!st.ok) {
    if (!dropped && st.code !== 'deleting' && st.code !== 'not-found') await failVariant(st.code);
    return;
  }

  // 保存（HTML ≤300 KB・画像は magic byte を確かめて ≤4 MB を 900 KB ごとの塊に）
  const screen = st.screen;
  const html = screen.html !== null && Buffer.byteLength(screen.html, 'utf8') <= PRESENT_SIZE_LIMITS.variantHtmlBytes ? screen.html : null;
  const img = screen.screenshot;
  const imgOk = img && img.bytes.length > 0 && img.bytes.length <= PRESENT_SIZE_LIMITS.imageBytes && sniffImageMime(img.bytes) === img.mime ? img : null;
  const chunks = imgOk ? Math.ceil(imgOk.bytes.length / PRESENT_SIZE_LIMITS.chunkBytes) : 0;
  if (html === null && !imgOk) {
    await failVariant('stitch-failed');
    return;
  }
  // 0.58.0 After 用の HTML（失敗は null + warn。案は失敗にしない）
  // 0.66.0: 写真があれば After の枠は写真を先に（presentDesignImagesOf。無ければ今まで通り Before だけ）
  let afterHtml = await afterHtmlFor(deps, rt, p.runId, p.index, html, screen.tailwindConfig ?? null, presentDesignImagesOf(claimed, beforeImages), brief, designAnswers, mobile);
  // 方式B の 2 段目: 国旗（費用なし）・挿絵と背景（画像生成。スマホ案は PC 案の画像を使い回す）
  if (afterHtml !== null && hasPresentAngles(brief)) {
    // 違和感チェックを先に（今のページの写真が枠に合うか）。外した写真の枠は、このあとの画像生成でイメージ写真が入る
    // （2026-12-16: 生成のあとにチェックしていたため、外した枠が灰色のまま残った。JVREX 案2 で 6 枠）
    if (rt.art?.review) afterHtml = await reviewFor(deps, rt.art.review, p.runId, taskKey, p.index, afterHtml, beforeImages, mobile);
    afterHtml = await artFor(deps, rt, p.runId, taskKey, p.index, afterHtml, brief, screen.tailwindConfig ?? null, mobile, typeof claimed.targetHost === 'string' ? claimed.targetHost : null);
  }
  const writeBlobs = (tx: Transaction, run: RunData) => {
    if (!imgOk) return;
    for (let n = 0; n < chunks; n++) {
      const part = Buffer.from(imgOk.bytes.subarray(n * PRESENT_SIZE_LIMITS.chunkBytes, (n + 1) * PRESENT_SIZE_LIMITS.chunkBytes));
      tx.set(db.doc(mobile ? presentMobileBlobPath(p.runId, p.index, n) : presentBlobPath(p.runId, p.index, n)), { ...ownerFields(run), data: part });
    }
  };
  if (mobile) {
    // 0.66.0 スマホ案は Claude チェックをしない（保存したら ready）
    const done = await writeVariant(db, p, token, () => ({
      status: 'ready', html, afterHtml, errorCode: null, execToken: null, leaseUntil: null,
      screenshot: imgOk ? { mime: imgOk.mime, bytes: imgOk.bytes.length, chunks } : null,
    }), writeBlobs);
    if (!done) log.warn('present.task.dropped', { event: 'present.task', status: 'write-dropped', runId: p.runId, taskKey });
    return;
  }
  const saved = await writeVariant(db, p, token, () => ({
    status: 'checking', html, afterHtml, checkStatus: 'pending', check: null, errorCode: null,
    screenshot: imgOk ? { mime: imgOk.mime, bytes: imgOk.bytes.length, chunks } : null,
  }), writeBlobs);
  if (!saved) {
    log.warn('present.task.dropped', { event: 'present.task', status: 'write-dropped', runId: p.runId, taskKey });
    return;
  }

  // Claude チェック（失敗しても案は ready のまま見せる。AC4）
  const visible = screen.visibleText.slice(0, PRESENT_TEXT_LIMITS.checkVisibleChars);
  const answers = (claimed.answers ?? null) as PresentAnswers | null;
  const c = await callClaude(deps, rt, p.runId, taskKey, 'check', () => rt.claude.check({ brief, visibleText: visible, knownText: knownText(outline, answers, brief, newSite?.info ?? null, presentFreeDesignOf(claimed.freeDesign)) }));
  if (!c.ok && c.drop) return;
  const done = await writeVariant(db, p, token, () => ({
    status: 'ready', execToken: null, leaseUntil: null,
    ...(c.ok ? { checkStatus: 'ok', check: c.value } : { checkStatus: 'failed', check: null }),
  }));
  if (!done) log.warn('present.task.dropped', { event: 'present.task', status: 'write-dropped', runId: p.runId, taskKey });
}
