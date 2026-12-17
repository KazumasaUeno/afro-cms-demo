/**
 * ライブ営業プレゼンの callable（startPresentRun / submitPresentHearing / retryPresentStage。PRESENT_LIVE_PLAN §3・§4・§8 U5・AC1・AC12〜AC16・AC19・AC20）。
 * - 順序: mode（off → feature-disabled）→ 設定（不正 → feature-disabled + error ログ）→ 入力 → 管理者（role=admin・active）→ 本体
 * - エラーは HttpsError（details { code }。文言は画面が presentErrorMessage で出す。入力の値・例外のメッセージを入れない）
 * - この関数は Secret を持たない（AI を呼ばない）。worker へは presentTaskKey の sha256 を id にして積む（index.ts）
 */
import { createHash } from 'node:crypto';
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { HttpsError, type FunctionsErrorCode } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { errorCodeOf, type AiLogger } from '../ai/log';
import {
  PRESENT_BEFORE_PART_ID, PRESENT_CAPS, PRESENT_COLLECTIONS, PRESENT_LEASE_MS, PRESENT_RECENT_LIMIT, PRESENT_SIZE_LIMITS, PRESENT_SWEEP_LIMIT, PRESENT_TTL_FIELD,
  isPresentErrorCode, isPresentSiteStyle, isRetryPresentStageInput, isRunIdInput, isStartPresentRunInput, presentHourKey, presentMonthKey, presentReferenceUrl,
  isPresentDesignPickDoc, presentFreeDesignOf, presentRunKind, presentUsagePath, presentWantsMobile, validateAnswers, validateNewSiteInput, validatePresentDesign, validatePresentFreeDesign,
  type PresentDesignPickDoc, type PresentErrorCode, type PresentNewSiteDoc, type PresentNewSiteInput, type PresentSiteStyle, type PresentVariantIndex, type RetryPresentStageOutput,
  type StartPresentRunOutput, type SubmitPresentHearingOutput,
} from '../ai/shared/presentContract';
import { redactText } from '../ai/shared/redact';
import type { PresentLedger } from './cost';
import { effectivePresentDesignStrategy, readPresentDesignProvider, readPresentDesignStrategy } from './flags';
import type { PresentConfig } from './flags';
import type { PresentTaskQueue, SiteFetcher } from './ports';
import { enqueuePresentTask, enqueueVariant, expireStale, mobileRef, num, ownerFields, runAlive, runRef, variantRef, type RunData, type VariantData } from './task';

export interface PresentCallableDeps {
  db: Firestore;
  now: () => number;
  config: () => PresentConfig;
  /** mode に合う SiteFetcher（mock は取得しない） */
  site: (mode: 'mock' | 'on') => SiteFetcher;
  tasks: PresentTaskQueue;
  ledger: PresentLedger;
  log: AiLogger;
}

const HTTPS_CODE: Partial<Record<PresentErrorCode, FunctionsErrorCode>> = {
  'permission-denied': 'permission-denied', 'bad-request': 'invalid-argument', 'bad-answers': 'invalid-argument', 'url-invalid': 'invalid-argument',
  'rate-limited': 'resource-exhausted', 'cap-run': 'resource-exhausted', 'cap-month': 'resource-exhausted', 'cap-stitch-month': 'resource-exhausted',
  'not-found': 'not-found', unavailable: 'unavailable', internal: 'internal',
};
export const presentError = (code: PresentErrorCode) => new HttpsError(HTTPS_CODE[code] ?? 'failed-precondition', code, { code });

/** mode・設定・入力・管理者の確認（共通の入口）。返すのは設定と呼び出し者の uid */
export async function presentGate<T>(req: { auth?: AuthLike | null; data: unknown }, deps: PresentCallableDeps, op: string, isInput: (v: unknown) => v is T):
  Promise<{ cfg: Extract<PresentConfig, { ok: true }>; uid: string; input: T }> {
  const cfg = deps.config();
  if (!cfg.ok) {
    if (cfg.mode !== 'off') deps.log.error('present.config.invalid', { event: 'present.config', op, mode: cfg.mode, invalid: cfg.invalid });
    throw presentError('feature-disabled');
  }
  if (!isInput(req.data)) throw presentError('bad-request');
  const caller = await resolveCaller(deps.db, req.auth);
  if (caller.role !== 'admin') {
    deps.log.warn('present.denied', { event: 'present.authz', op, uid: caller.uid, role: caller.role });
    throw presentError('permission-denied');
  }
  return { cfg, uid: caller.uid, input: req.data };
}

/** 想定外の例外は internal（種別だけログ）。HttpsError はそのまま */
export async function guarded<T>(deps: PresentCallableDeps, op: string, fn: () => Promise<T>): Promise<T> {
  const started = deps.now();
  try {
    return await fn();
  } catch (e) {
    if (e instanceof HttpsError) {
      const code = (e.details as { code?: unknown } | undefined)?.code;
      deps.log.info('present.call.rejected', { event: 'present.call', op, status: 'rejected', code: isPresentErrorCode(code) ? code : e.code, durationMs: deps.now() - started });
      throw e;
    }
    deps.log.error('present.call.error', { event: 'present.call', op, status: 'error', errorCode: errorCodeOf(e), durationMs: deps.now() - started });
    throw presentError('internal');
  }
}

/** 同じ管理者の同じ requestId ⇒ 同じ runId（40 文字。isPresentId を満たす） */
export const presentRunIdFor = (uid: string, requestId: string): string => `r${createHash('sha256').update(`present:${uid}:${requestId}`).digest('hex').slice(0, 39)}`;

/** 文字列を ≤chunkBytes（UTF-8）の塊に（サロゲートの途中で切らない） */
export function chunkUtf8(s: string, maxBytes: number = PRESENT_SIZE_LIMITS.chunkBytes): string[] {
  const out: string[] = [];
  const step = Math.floor(maxBytes / 3);
  for (let i = 0; i < s.length;) {
    let end = Math.min(s.length, i + step);
    const c = s.charCodeAt(end - 1);
    if (end < s.length && c >= 0xd800 && c <= 0xdbff) end -= 1;
    out.push(s.slice(i, end));
    i = end;
  }
  return out;
}

/** 掃除（AC8・AC20）: 期限切れの run（≤20。open の予約を計上してから消す）と、自分の最近の run の lease 切れ。失敗は warn で残し、開始は止めない */
async function sweep(deps: PresentCallableDeps, uid: string): Promise<void> {
  const { db, now, log } = deps;
  try {
    const expired = await db.collection(PRESENT_COLLECTIONS.runs).where(PRESENT_TTL_FIELD, '<', Timestamp.fromMillis(now())).limit(PRESENT_SWEEP_LIMIT).get();
    for (const d of expired.docs) {
      await deps.ledger.chargeOpen(d.id);
      await db.recursiveDelete(d.ref);
    }
    const mine = await db.collection(PRESENT_COLLECTIONS.runs).where('by', '==', uid).orderBy('createdAt', 'desc').limit(PRESENT_RECENT_LIMIT).get();
    for (const d of mine.docs) await expireStale(db, deps.ledger, d.id, now(), log);
    if (expired.size) log.info('present.sweep', { event: 'present.sweep', deleted: expired.size });
  } catch (e) {
    log.warn('present.sweep.failed', { event: 'present.sweep', status: 'failed', errorCode: errorCodeOf(e) });
  }
}

/**
 * 0.63.0 新設: 参考サイトを並行に取る（images:false＝HTML ＋ CSS だけ）。使うのは「読めたか」と色・書体の種類（siteStyle）だけ。
 * 参考サイトの文章・見出し・画像・ホストの中身は保存しない（host と origin+pathname だけ）。1 件も読めなければ refs-unreachable。
 * siteStyle = 最初に primary を持つ参考の siteStyle（無ければ null・styleFound=false）。ログは件数だけ（URL・本文を出さない）
 */
async function fetchReferences(deps: PresentCallableDeps, mode: 'mock' | 'on', runId: string, input: PresentNewSiteInput): Promise<{ newSite: PresentNewSiteDoc; siteStyle: PresentSiteStyle | null }> {
  const site = deps.site(mode);
  const results = await Promise.all(input.references.map(async (href) => {
    try {
      return await site.snapshot(href, { images: false });
    } catch {
      // SiteFetcher は投げない約束。投げても 1 件の失敗として数える
      return { ok: false as const, code: 'url-unreachable' as const, elapsedMs: 0 };
    }
  }));
  const okCount = results.filter((r) => r.ok).length;
  let siteStyle: PresentSiteStyle | null = null;
  for (const r of results) {
    if (r.ok && isPresentSiteStyle(r.snapshot.siteStyle) && r.snapshot.siteStyle.primary) {
      siteStyle = r.snapshot.siteStyle;
      break;
    }
  }
  deps.log.info('present.refs', { event: 'present.refs', runId, refs: results.length, ok: okCount, styleFound: siteStyle !== null });
  if (okCount === 0) throw presentError('refs-unreachable');
  const references = input.references.map((href, i) => {
    const ref = presentReferenceUrl(href);
    return { host: ref?.host ?? '', url: ref?.url ?? '', ok: results[i].ok && ref !== null };
  });
  return { newSite: { siteType: input.siteType, info: redactText(input.info), references, styleFound: siteStyle !== null }, siteStyle };
}

export function handleStartPresentRun(req: { auth?: AuthLike | null; data: unknown }, deps: PresentCallableDeps): Promise<StartPresentRunOutput> {
  return guarded(deps, 'start', async () => {
    const { cfg, uid, input } = await presentGate(req, deps, 'start', isStartPresentRunInput);
    // 0.63.0 新設: 中身の検査（画面と同じ validateNewSiteInput。正規化した値を使う）
    let newSiteInput: PresentNewSiteInput | null = null;
    if (input.newSite !== undefined) {
      const v = validateNewSiteInput(input.newSite);
      if (!v.ok) throw presentError('bad-request');
      newSiteInput = v.value;
    }
    const { db, now, log } = deps;
    const runId = presentRunIdFor(uid, input.requestId);
    const ref = runRef(db, runId);
    const existing = (await ref.get()).data() as RunData | undefined;
    if (existing) return { runId, state: existing.state ?? 'hearing', created: false };
    await sweep(deps, uid);
    // 月・日・時の鍵はすべて t0（開始を受け付けた時刻）から作る（月をまたいでも同じ月の文書へ。CR-Minor）
    const t0 = now();
    const hourKey = presentHourKey(t0, uid);
    const usageRef = db.doc(presentUsagePath(presentMonthKey(t0)));
    const startsOf = (u: Record<string, unknown> | undefined) => num((u?.startsByUidHour as Record<string, unknown> | undefined)?.[hourKey]);
    // 回数制限は「開始の試み」を数える: サイト取得の前に数える（取得の失敗・URL の拒否も 1 回。外部への取得を回数で止める。SEC-LOW2）
    await db.runTransaction(async (tx) => {
      if (startsOf((await tx.get(usageRef)).data()) >= PRESENT_CAPS.startsPerHour) throw presentError('rate-limited');
      tx.set(usageRef, { startsByUidHour: { [hourKey]: FieldValue.increment(1) } }, { merge: true });
    });
    let snap = null;
    // 0.63.0 新設: 参考の取得も開始 1 回（回数制限は上で数えた。AI 費用なし）
    const fresh = newSiteInput ? await fetchReferences(deps, cfg.mode, runId, newSiteInput) : null;
    if (input.url !== null) {
      const r = await deps.site(cfg.mode).snapshot(input.url, { strictImages: effectivePresentDesignStrategy(readPresentDesignProvider(), readPresentDesignStrategy()) === 'angles' });
      // 0.59.0: siteStyle は状態だけを出す（色の値は出さない）。siteStyle = 型ガードの結果（ok / no-primary / none）、
      // siteStyleStatus = 抽出の状態（ok / partial / empty / error。snapshot が持たない・取得失敗は none）
      const siteStyle = !r.ok ? null : isPresentSiteStyle(r.snapshot.siteStyle) ? (r.snapshot.siteStyle.primary ? 'ok' : 'no-primary') : 'none';
      const siteStyleStatus = r.ok ? r.snapshot.siteStyleStatus ?? 'none' : 'none';
      log.info('present.site', { event: 'present.site', runId, ok: r.ok, code: r.ok ? null : r.code, elapsedMs: r.ok ? r.snapshot.elapsedMs : r.elapsedMs, siteStyle, siteStyleStatus });
      if (!r.ok) throw presentError(r.code);
      snap = r.snapshot;
    }
    const t = now();
    // 期限なし（ttlHours='none'）は expireAt を書かない（TTL policy は expireAt の無い文書を消さない。管理者の削除だけで消える）
    const expireAt = cfg.ttlHours === 'none' ? undefined : Timestamp.fromMillis(t + cfg.ttlHours * 3_600_000);
    const ttl = expireAt ? { expireAt } : {};
    const created = await db.runTransaction(async (tx) => {
      const runSnap = await tx.get(ref);
      if (runSnap.exists) return false;
      // state は作った時点で hearing（サイト取得は開始の中で同期に済んでいる。契約 fetched|hearing のうち hearing だけを書く＝画面の mock と同じ。
      // submit は古い文書のため fetched も受け付ける）
      // 2026-12-08: 今のページの気づき（analyze）は廃止。insights / insightsStatus / analyze* は契約の互換のため固定値で残す
      // （古い run 文書・開いたままの古い画面が読む。insightsStatus 'ok' ＝ 画面は待たず、retry も出さない）
      // 0.63.0 新設: outline・Before は無し。kind・newSite を足す。リニューアルの文書の形は変えない
      const run = fresh ? {
        by: uid, requestId: input.requestId, createdAt: t, ...ttl, state: 'hearing', stage: 'analyze', gen: 0, errorCode: null,
        targetHost: null, outline: null, insights: [], insightsStatus: 'ok',
        answers: null, brief: null, spentJpy: 0, reservedJpy: 0, execToken: null, leaseUntil: null,
        analyzeGen: 0, analyzeToken: null, analyzeLeaseUntil: null,
        beforeImages: null, siteStyle: fresh.siteStyle, kind: 'new', newSite: fresh.newSite,
      } : {
        by: uid, requestId: input.requestId, createdAt: t, ...ttl, state: 'hearing', stage: 'analyze', gen: 0, errorCode: null,
        targetHost: snap?.finalHost ?? null, outline: snap?.outline ?? null, insights: [], insightsStatus: 'ok',
        answers: null, brief: null, spentJpy: 0, reservedJpy: 0, execToken: null, leaseUntil: null,
        analyzeGen: 0, analyzeToken: null, analyzeLeaseUntil: null,
        // 0.58.0: Before の画像の目録（役割・寸法だけ。Before HTML が無ければ null）
        beforeImages: snap?.beforeHtml ? snap.beforeImages ?? null : null,
        // 0.59.0: 今のサイトの色と書体の種類（型ガードを通ったものだけ。無ければ null。読む側も isPresentSiteStyle を通す）
        siteStyle: snap && isPresentSiteStyle(snap.siteStyle) ? snap.siteStyle : null,
      };
      tx.create(ref, run);
      if (snap?.beforeHtml) {
        chunkUtf8(snap.beforeHtml).forEach((html, n) =>
          tx.set(ref.collection(PRESENT_COLLECTIONS.parts).doc(n === 0 ? PRESENT_BEFORE_PART_ID : `${PRESENT_BEFORE_PART_ID}-${n}`), { by: uid, ...ttl, html }));
      }
      const day = new Date(t0 + 9 * 3_600_000).toISOString().slice(8, 10);
      tx.set(usageRef, { runs: FieldValue.increment(1), byDay: { [day]: FieldValue.increment(1) } }, { merge: true });
      return true;
    });
    if (!created) {
      const again = (await ref.get()).data() as RunData | undefined;
      return { runId, state: again?.state ?? 'hearing', created: false };
    }
    log.info('present.start', { event: 'present.start', runId, uid, mode: cfg.mode, url: input.url !== null, ...(fresh ? { kind: 'new' } : {}), durationMs: now() - t0 });
    return { runId, state: 'hearing', created: true };
  });
}

const isSubmitInput = (v: unknown): v is { runId: string; answers: unknown; design?: unknown; freeDesign?: unknown } =>
  isRunIdInput(v) && Object.keys(v).every((k) => k === 'runId' || k === 'answers' || k === 'design' || k === 'freeDesign') && 'answers' in v;

/**
 * 0.66.0: submit の freeDesign を保存する形にする（validatePresentFreeDesign → redactText → trim。空なら null＝run.freeDesign を書かない）。
 * 形が違えば bad-request（AI へは送らない）
 */
export function presentFreeDesignFor(raw: unknown): { ok: true; value: string | null } | { ok: false } {
  if (raw === undefined) return { ok: true, value: null };
  const v = validatePresentFreeDesign(raw);
  if (!v.ok) return { ok: false };
  const text = v.value ? redactText(v.value).trim() : '';
  return { ok: true, value: text || null };
}

/**
 * 1208 U4: submit の design を保存する形にする（styleNote は redactText。空になれば null）。design が無い＝null（designPick を書かない）。
 * 形が違えば bad-request（callable の入口で弾く。AI へは送らない）
 */
export function presentDesignPickOf(raw: unknown): { ok: true; value: PresentDesignPickDoc | null } | { ok: false } {
  if (raw === undefined) return { ok: true, value: null };
  const v = validatePresentDesign(raw);
  if (!v.ok) return { ok: false };
  const note = v.value.styleNote ? redactText(v.value.styleNote).trim() : '';
  return { ok: true, value: { primaryColor: v.value.primaryColor, styleNote: note || null } };
}

/** 二重送信の比較の鍵（designPick が無い・形が違う＝null と同じ） */
const designKey = (d: unknown): string => JSON.stringify(isPresentDesignPickDoc(d) ? { primaryColor: d.primaryColor, styleNote: d.styleNote } : null);

export function handleSubmitPresentHearing(req: { auth?: AuthLike | null; data: unknown }, deps: PresentCallableDeps): Promise<SubmitPresentHearingOutput> {
  return guarded(deps, 'submit', async () => {
    const { uid, input } = await presentGate(req, deps, 'submit', isSubmitInput);
    const dp = presentDesignPickOf(input.design);
    if (!dp.ok) throw presentError('bad-request');
    const design = dp.value;
    const fd = presentFreeDesignFor(input.freeDesign);
    if (!fd.ok) throw presentError('bad-request');
    const freeDesign = fd.value;
    const { db, now, log } = deps;
    const ref = runRef(db, input.runId);
    const out = await db.runTransaction(async (tx) => {
      const run = (await tx.get(ref)).data() as RunData | undefined;
      if (!run || run.by !== uid) throw presentError('not-found');
      if (run.state === 'deleting') throw presentError('deleting');
      // 0.63.0: run の kind の設問で検査する（run を読んでから。新設は r2 の選択肢が違う）
      const v = validateAnswers(input.answers, presentRunKind(run));
      if (!v.ok) throw presentError('bad-answers');
      if (run.state !== 'fetched' && run.state !== 'hearing') {
        // 二重送信（同じ回答・同じ design）は同じ gen を返す。違う回答・違う色は作り直さない（2026-12-08 ユーザー決定: 新しいライブ提案から。answers-locked）
        // 0.66.0: 自由記述も比べる（保存値は redact 済み。同じ入力なら同じ値になる）
        if (JSON.stringify(run.answers) === JSON.stringify(v.answers) && designKey(run.designPick) === designKey(design) && presentFreeDesignOf(run.freeDesign) === freeDesign) return { gen: num(run.gen), fresh: false, requestId: String(run.requestId) };
        throw presentError('answers-locked');
      }
      const gen = num(run.gen) + 1;
      // 1208 U4: design があるときだけ designPick を書く（無い＝今まで通りの文書。retry('variants') は保存した値を読む）
      tx.update(ref, {
        state: 'generating', stage: 'brief', gen, answers: v.answers, brief: null, errorCode: null, execToken: null, leaseUntil: now() + PRESENT_LEASE_MS.brief,
        ...(design ? { designPick: design } : {}),
        // 0.66.0: 自由記述があるときだけ書く（無い＝今まで通りの文書＝指示文も今の版と同じ）。retry（brief）は保存した値を読む
        ...(freeDesign ? { freeDesign } : {}),
      });
      return { gen, fresh: true, requestId: String(run.requestId) };
    });
    if (out.fresh) {
      try {
        await enqueuePresentTask(deps.tasks, { kind: 'brief', runId: input.runId, requestId: out.requestId, gen: out.gen }, log);
      } catch (e) {
        log.error('present.task.enqueue-failed', { event: 'present.task', status: 'enqueue-failed', runId: input.runId, kind: 'brief', errorCode: errorCodeOf(e) });
        await failStage(db, input.runId, out.gen, 'brief');
        throw presentError('unavailable');
      }
    }
    return { runId: input.runId, gen: out.gen };
  });
}

/** 積めなかった brief を failed（unavailable）にする（gen・stage・未取得のときだけ） */
async function failStage(db: Firestore, runId: string, gen: number, stage: 'brief'): Promise<void> {
  const ref = runRef(db, runId);
  await db.runTransaction(async (tx) => {
    const run = (await tx.get(ref)).data() as RunData | undefined;
    if (!runAlive(run) || num(run.gen) !== gen || run.stage !== stage || run.execToken) return;
    tx.update(ref, { state: 'failed', errorCode: 'unavailable', leaseUntil: null });
  });
}

export function handleRetryPresentStage(req: { auth?: AuthLike | null; data: unknown }, deps: PresentCallableDeps): Promise<RetryPresentStageOutput> {
  return guarded(deps, 'retry', async () => {
    const { uid, input } = await presentGate(req, deps, 'retry', isRetryPresentStageInput);
    const { db, now, log } = deps;
    const ref = runRef(db, input.runId);
    const first = (await ref.get()).data() as RunData | undefined;
    if (!first || first.by !== uid) throw presentError('not-found');
    if (first.state === 'deleting') throw presentError('deleting');
    // 止まった段（lease 切れ）を先に failed（lease-expired）へ。画面は leaseUntil / analyzeLeaseUntil を過ぎたらこの retry を呼ぶ（CR-Blocker）
    const expired = await expireStale(db, deps.ledger, input.runId, now(), log);
    const vrefs = ([0, 1, 2] as const).map((i) => variantRef(db, input.runId, i));
    // 0.66.0: スマホ案（m0..m2）も読む（brief.device が both のときだけ積み直す）
    const mrefs = ([0, 1, 2] as const).map((i) => mobileRef(db, input.runId, i));
    const plan = await db.runTransaction(async (tx) => {
      const [runSnap, ...dSnaps] = await Promise.all([tx.get(ref), ...vrefs.map((r) => tx.get(r)), ...mrefs.map((r) => tx.get(r))]);
      const vSnaps = dSnaps.slice(0, vrefs.length);
      const mSnaps = dSnaps.slice(vrefs.length);
      const run = runSnap.data() as RunData | undefined;
      if (!run || run.by !== uid) throw presentError('not-found');
      if (run.state === 'deleting') throw presentError('deleting');
      const t = now();
      const requestId = String(run.requestId);
      // 2026-12-08: analyze は廃止。開いたままの古い画面が target 'analyze' を送っても積まない（AI も予約もしない）。
      // 古い文書の failed / 止まった pending は ok（気づき 0 件）にして閉じ、成功として返す（古い画面の再試行の表示を消す）
      if (input.target === 'analyze') {
        if (run.insightsStatus !== 'ok') tx.update(ref, { insightsStatus: 'ok', insights: [], analyzeToken: null, analyzeLeaseUntil: null });
        return { kind: 'analyze' as const, gen: num(run.gen), requestId, variants: [] as PresentVariantIndex[], mobiles: [] as PresentVariantIndex[] };
      }
      if (input.target === 'brief') {
        if (run.state !== 'failed' || run.stage !== 'brief' || !run.answers) throw presentError('bad-state');
        const gen = num(run.gen) + 1;
        tx.update(ref, { state: 'generating', gen, errorCode: null, execToken: null, leaseUntil: t + PRESENT_LEASE_MS.brief });
        return { kind: 'brief' as const, gen, requestId, variants: [] as PresentVariantIndex[], mobiles: [] as PresentVariantIndex[] };
      }
      if (run.stage !== 'variants' || !run.brief) throw presentError('bad-state');
      const failed = vSnaps.map((s, i) => ({ s, i: i as PresentVariantIndex, v: s.data() as VariantData | undefined })).filter((x) => x.v?.status === 'failed');
      // 0.66.0: 失敗したスマホ案（device が both の run だけ）。スマホ案だけの再試行は run の state を変えない（ready のまま。worker は ready でも取る）
      const failedMobile = presentWantsMobile(run.brief as { device: 'mobile' | 'pc' | 'both' })
        ? mSnaps.map((s, i) => ({ s, i: i as PresentVariantIndex, v: s.data() as VariantData | undefined })).filter((x) => x.v?.status === 'failed')
        : [];
      if (failed.length === 0 && failedMobile.length === 0) {
        // lease 切れの案が checking（画像はできている）だった ⇒ ready（チェック失敗）で回復済み。作り直すものは無いが成功として返す
        if (expired.some((k) => /:[vm]\d+:\d+$/.test(k))) return { kind: 'variants' as const, gen: num(run.gen), requestId, variants: [] as PresentVariantIndex[], attempts: [] as number[], mobiles: [] as PresentVariantIndex[], mobileAttempts: [] as number[] };
        throw presentError('bad-state');
      }
      for (const f of failed) {
        tx.update(f.s.ref, { ...ownerFields(run), status: 'queued', attempt: num(f.v?.attempt) + 1, errorCode: null, execToken: null, leaseUntil: t + PRESENT_LEASE_MS.variant, html: null, checkStatus: 'pending', check: null, screenshot: null });
      }
      for (const f of failedMobile) {
        tx.update(f.s.ref, { ...ownerFields(run), status: 'queued', attempt: num(f.v?.attempt) + 1, errorCode: null, execToken: null, leaseUntil: t + PRESENT_LEASE_MS.variant, html: null, afterHtml: null, screenshot: null });
      }
      // run を generating に戻すのは PC 案を積み直したときだけ（PC 案がそろった run を作り直し中に見せない）
      if (failed.length > 0) tx.update(ref, { state: 'generating', errorCode: null });
      return {
        kind: 'variants' as const, gen: num(run.gen), requestId, variants: failed.map((f) => f.i), attempts: failed.map((f) => num(f.v?.attempt) + 1),
        mobiles: failedMobile.map((f) => f.i), mobileAttempts: failedMobile.map((f) => num(f.v?.attempt) + 1),
      };
    });
    if (plan.kind === 'analyze') {
      log.warn('present.retry.analyze-removed', { event: 'present.retry', status: 'analyze-removed', runId: input.runId, target: input.target });
    } else if (plan.kind === 'brief') {
      try {
        await enqueuePresentTask(deps.tasks, { kind: 'brief', runId: input.runId, requestId: plan.requestId, gen: plan.gen }, log);
      } catch (e) {
        log.error('present.task.enqueue-failed', { event: 'present.task', status: 'enqueue-failed', runId: input.runId, kind: plan.kind, errorCode: errorCodeOf(e) });
        await failStage(db, input.runId, plan.gen, 'brief');
        throw presentError('unavailable');
      }
    } else {
      // 積めた案だけを返す。積めなかった案は enqueueVariant が failed（unavailable）にする。1 つも積めなければ成功と言わない（CR-Minor）
      const queued: PresentVariantIndex[] = [];
      const notQueued: PresentVariantIndex[] = [];
      for (const [k, i] of plan.variants.entries()) {
        const ok = await enqueueVariant(deps, { kind: 'variant', runId: input.runId, requestId: plan.requestId, gen: plan.gen, index: i, attempt: plan.attempts[k] });
        (ok ? queued : notQueued).push(i);
      }
      const mobiles: PresentVariantIndex[] = [];
      const mobileNotQueued: PresentVariantIndex[] = [];
      for (const [k, i] of plan.mobiles.entries()) {
        const ok = await enqueueVariant(deps, { kind: 'mobile', runId: input.runId, requestId: plan.requestId, gen: plan.gen, index: i, attempt: plan.mobileAttempts[k] });
        (ok ? mobiles : mobileNotQueued).push(i);
      }
      if (plan.variants.length + plan.mobiles.length > 0 && queued.length + mobiles.length === 0) {
        log.error('present.retry.unavailable', { event: 'present.retry', runId: input.runId, target: input.target, notQueued, mobileNotQueued });
        throw presentError('unavailable');
      }
      log.info('present.retry', { event: 'present.retry', runId: input.runId, target: input.target, variants: queued, notQueued, mobiles, mobileNotQueued, expired: expired.length });
      return { runId: input.runId, gen: plan.gen, variants: queued, mobiles };
    }
    log.info('present.retry', { event: 'present.retry', runId: input.runId, target: input.target, variants: plan.variants, expired: expired.length });
    return { runId: input.runId, gen: plan.gen, variants: plan.variants };
  });
}
