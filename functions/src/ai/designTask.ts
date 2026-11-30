/**
 * generateDesignCopyTask（onTaskDispatched）の本体 handleDesignTask（LIVE_DESIGN_AI.md §1・§3・§4・§7、LIVE_DESIGN_DATA.md §2.3・§2.6・§3.1・§5、
 * IMPL_PLAN §4 U-F2、脅威モデル DS-2・DS-12・DS-19・DS-22）。Secret を結ぶのはこの関数だけ（SA afro-cms-ai-worker@。sitemapTask.ts と同じ型）。
 *
 * 開始: job が自分（running・同じ requestId・lease 内）か → フラグ（readDesignFlags）→ Secret → transaction で前提を見直し lease を延ばし、
 *       実行権（job.execToken）を取る。Cloud Tasks は同じタスクを 2 回届けうる（at-least-once）ので、実行権を持つ配達だけが AI を呼ぶ
 *       （既に実行権があり lease 内なら 'duplicate'。warn を出して何もしない）。結果・費用の書き込みも実行権の一致を見る
 *       （未アーカイブ・要件定義書の版と承認記録・サイトマップ approved と版・contentHash が job と同じ・デザイン none/draft・
 *       依頼者のアカウントが有効で同じ役割・まだ担当）。どれかが違えば返金して終わる
 * 処理: 承認の写し・承認済みサイトマップの版・デザイン要件定義 → 既知名（collectKnownNames）→ buildDesignPayload（送るデータはここ 1 か所）→ generateDesignCopy（注入）
 *       → isDesignCopyShape をもう一度（AI 出力を検査なしで正へ書かない）
 * 結果: 最後の transaction で job が自分・lease 内・前提が同じ・依頼者が有効なときだけ書く（fencing）。
 *       design/internal を書くのは「回答の editSeq が job.answersSeq と同じ」かつ「aiCopy が無い、または依頼時に入れ替えを確認した」ときだけ。
 *       違えば結果を aiDrafts/design に残すだけ（generated.applied false。'kept'）。
 *       lease 切れ・前提の変化・依頼者の失効で結果を捨てるときは上限を戻し、費用（costMicroUsd）だけ足す。AI の失敗は上限を戻さず費用を足す
 * 例外を外へ投げない（retryConfig.maxAttempts 1）。lastError は種別のコードだけ。ログに文言・回答・要件・ページ名を出さない（§7）
 */
import { randomUUID } from 'node:crypto';
import { FieldValue, Timestamp, type DocumentSnapshot, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { isDesignCopyShape } from './designCopyPostprocess';
import { designInputHash, designInputOf, designNameMatcher, parseDesignRequestInput, readDesignBasis, type DesignBasisRead } from './designRequest';
import { NAMES_UNAVAILABLE, reportKnownNames } from './knownNames';
import type { DesignCopyGenerator, GenerateDesignCopyResult } from './generateDesignCopy';
import { generationAllowed, type AiFlags, type FlagRole } from './flags';
import { AI_LEASE } from './limits';
import { errorCodeOf, type AiLogger } from './log';
import { readUsage, refund, type UsageDoc } from './quota';
import { jobRunning, releaseReservation, usageRef } from './request';
import { configHash } from './shared/answersHash';
import { approvedRequirements, approvedSitemap, accountRef, designAiDraftRef, internalRef, isObj, projectRef, requirementsRef, summaryStatus, type DesignProject } from '../design/common';

export interface DesignTaskDeps {
  db: Firestore;
  now: () => number;
  /** readDesignFlags */
  flags: () => AiFlags;
  /** Secret の値（無ければ空文字）。値はログ・文書へ出さない */
  apiKey: () => string;
  createGenerator: (apiKey: string) => DesignCopyGenerator;
  log: AiLogger;
}

/**
 * ready: 文言を作り internal へ反映 ／ kept: aiDrafts に残したが internal は変えない（回答が変わった・入れ替えの確認なし）／
 * fenced: job が自分でない・lease 切れ（結果を捨てる）／ dropped: 書く時に前提が変わった・依頼者が失効（結果を捨てる）／
 * failed: AI・検査の失敗 ／ refunded: AI を呼ぶ前に止めた ／ stale: 自分の job でない ／ invalid: payload の形が違う
 */
export type DesignTaskOutcome = 'invalid' | 'stale' | 'duplicate' | 'refunded' | 'ready' | 'kept' | 'fenced' | 'dropped' | 'failed';

const UID_RE = /^[\w-]{1,128}$/;
const safeId = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,128}$/.test(v) ? v : undefined);
const mine = (job: Record<string, unknown>, requestId: string) => job.state === 'running' && job.requestId === requestId;
/** 別の配達が実行権を取っている（lease 内に限る。lease 切れは従来どおり返金の経路へ） */
const claimed = (job: Record<string, unknown>) => typeof job.execToken === 'string' && job.execToken !== '';

/** 案件の要約の前提（書き込み時。承認の写し・版は不変なので要約の値と job の照合で足りる）: 未アーカイブ・要件定義書とサイトマップの版が job と同じ・デザイン none/draft */
function summaryOk(p: DesignProject | undefined, job: Record<string, unknown>): boolean {
  if (!p || p.archived === true) return false;
  const st = summaryStatus(p);
  if (st !== 'none' && st !== 'draft') return false;
  const r = approvedRequirements(p);
  const s = approvedSitemap(p);
  return !!r && !!s && r.revision === job.reqRevision && r.approvalId === job.approvalId
    && s.revision === job.sitemapRevision && s.contentHash === job.sitemapContentHash;
}

/** 依頼者がまだ有効か（UF2 notes 6: active・同じ役割・admin でなければ担当のまま）。役割が抜けたら結果を捨てて返金 */
function actorOk(accSnap: DocumentSnapshot | null, job: Record<string, unknown>, p: DesignProject | undefined): boolean {
  const a = accSnap?.data();
  if (!accSnap?.exists || !a || a.status !== 'active' || a.role !== job.role) return false;
  if (job.role === 'admin') return true;
  return job.role === 'developer' && !!p && Array.isArray(p.memberUids) && p.memberUids.includes(job.by);
}

export async function handleDesignTask(data: unknown, deps: DesignTaskDeps): Promise<DesignTaskOutcome> {
  const started = deps.now();
  let projectId: string;
  let requestId: string;
  try {
    ({ projectId, requestId } = parseDesignRequestInput(data));
  } catch {
    deps.log.warn('ai.design.task', { event: 'ai.design.task', status: 'invalid_payload' });
    return 'invalid';
  }
  const db = deps.db;
  const aiRef = designAiDraftRef(db, projectId);
  const pRef = projectRef(db, projectId);
  const iRef = internalRef(db, projectId);
  const rRef = requirementsRef(db, projectId);
  const log = (level: 'info' | 'warn' | 'error', status: string, extra: Record<string, unknown> = {}) =>
    deps.log[level]('ai.design.task', { event: 'ai.design.task', status, projectId, requestId, durationMs: deps.now() - started, ...extra });
  const refundWith = async (code: string, level: 'info' | 'warn' | 'error') => {
    const done = await releaseReservation(db, aiRef, requestId, deps.now, 'server', code, 'design');
    log(level, done ? 'refunded' : 'stale', { errorCode: code });
    return done ? 'refunded' as const : 'stale' as const;
  };

  let aiCalled = false;
  let spentMicroUsd = 0;
  let myDay = '';
  let myUid = '';
  /** この配達の実行権（開始の transaction で job.execToken に書く） */
  const execToken = randomUUID();
  /** 使用量の書き戻し（返金＋費用を 1 回の set で。merge:false は既存の経路と同じ。読んだ 4 項目＋byUid の全鍵を写す） */
  const writeUsage = (tx: Transaction, uSnap: DocumentSnapshot | null, o: { refundQuota?: unknown; cost: number }): { quota: unknown } => {
    if (!uSnap || !myDay) return { quota: null };
    let u: UsageDoc = readUsage(uSnap.data());
    let quota: unknown = null;
    if (o.refundQuota !== undefined) {
      const r = refund(o.refundQuota, u, myDay, myUid, 'design');
      u = r.usage;
      quota = r.quota;
    }
    if (o.cost > 0) u = { ...u, costMicroUsd: u.costMicroUsd + o.cost };
    if (uSnap.exists && (o.refundQuota !== undefined || o.cost > 0)) tx.set(uSnap.ref, u, { merge: false });
    return { quota };
  };

  try {
    const pre = (await aiRef.get()).data();
    const job0 = (isObj(pre?.job) ? pre.job : {}) as Record<string, unknown>;
    if (!pre || !mine(job0, requestId)) {
      const replaced = !!pre && isObj(pre.job) && pre.job.requestId !== requestId;
      log(replaced ? 'warn' : 'info', 'stale', replaced ? { errorCode: 'ai-replaced-unrefunded' } : {});
      return 'stale';
    }
    if (!jobRunning(job0, deps.now())) return await refundWith('ai-lease-expired', 'warn');
    if (claimed(job0)) {
      // 同じタスクの 2 回目の配達。実行中の配達に任せる（返金も AI 呼び出しもしない）
      log('warn', 'duplicate', { errorCode: 'ai-duplicate-delivery' });
      return 'duplicate';
    }
    myDay = typeof job0.quotaDay === 'string' ? job0.quotaDay : '';
    myUid = typeof job0.by === 'string' ? job0.by : '';
    const role = (typeof job0.role === 'string' ? job0.role : 'none') as FlagRole;
    if (!generationAllowed(deps.flags(), role, projectId)) return await refundWith('ai-feature-disabled', 'warn');
    const key = deps.apiKey();
    if (!key) return await refundWith('ai-config-missing', 'error');
    const accRef = UID_RE.test(myUid) ? accountRef(db, myUid) : null;

    // 前提の見直しと lease の延長（transaction）
    const start = await db.runTransaction(async (tx) => {
      const [aSnap, pSnap, rSnap, accSnap] = await Promise.all([tx.get(aiRef), tx.get(pRef), tx.get(rRef), accRef ? tx.get(accRef) : Promise.resolve(null)]);
      const job = (isObj(aSnap.data()?.job) ? aSnap.data()?.job : {}) as Record<string, unknown>;
      if (!mine(job, requestId)) {
        // 開始の直前に別の依頼へ置き換わった: job に触らず、自分の予約だけ戻す
        if (aSnap.exists && job.requestId !== requestId && myDay) {
          const uSnap = await tx.get(usageRef(db, myDay));
          const w = writeUsage(tx, uSnap, { refundQuota: aSnap.data()?.quota, cost: 0 });
          if (w.quota) tx.update(aiRef, { quota: w.quota });
          return { kind: 'replaced' as const };
        }
        // 事前の読みでは同じ依頼が running・未取得だったのに、ここでは同じ依頼のまま閉じている:
        // 同時に届いた別の配達が先に実行権を取り、終えた（transaction の競合で再試行された側）。duplicate として warn
        if (aSnap.exists && job.requestId === requestId) return { kind: 'duplicate' as const };
        return { kind: 'stale' as const };
      }
      if (!jobRunning(job, deps.now())) return { kind: 'expired' as const };
      if (claimed(job)) return { kind: 'duplicate' as const };
      const p = pSnap.exists ? (pSnap.data() as DesignProject) : undefined;
      if (!summaryOk(p, job)) return { kind: 'precondition' as const };
      if (!actorOk(accSnap, job, p)) return { kind: 'revoked' as const };
      const basis = await readDesignBasis(tx, db, projectId, p as DesignProject, { reqRevision: job.reqRevision, approvalId: job.approvalId, sitemapRevision: job.sitemapRevision, sitemapContentHash: job.sitemapContentHash });
      if (typeof basis === 'string') return { kind: 'precondition' as const };
      tx.update(aiRef, { 'job.leaseUntil': Timestamp.fromMillis(deps.now() + AI_LEASE.workerSeconds * 1000), 'job.execToken': execToken });
      const r = rSnap.exists ? (rSnap.data() ?? {}) : {};
      const usedSeq = rSnap.exists && typeof r.editSeq === 'number' && Number.isSafeInteger(r.editSeq) ? r.editSeq : 0;
      return { kind: 'go' as const, p: p as DesignProject, basis: basis as DesignBasisRead, answers: isObj(r.answers) ? r.answers : {}, usedSeq };
    });
    if (start.kind === 'stale') {
      log('info', 'stale');
      return 'stale';
    }
    if (start.kind === 'duplicate') {
      log('warn', 'duplicate', { errorCode: 'ai-duplicate-delivery' });
      return 'duplicate';
    }
    if (start.kind === 'replaced') {
      log('warn', 'fenced', { errorCode: 'ai-replaced' });
      return 'fenced';
    }
    if (start.kind === 'expired') return await refundWith('ai-lease-expired', 'warn');
    if (start.kind === 'precondition') return await refundWith('ai-precondition-changed', 'info');
    if (start.kind === 'revoked') return await refundWith('ai-actor-revoked', 'warn');

    // 送るデータ（ここ 1 か所）→ 生成
    // 既知名（名前はログに出さない。件数だけ）。読めなかった出所があれば AI を呼ばずに返金して止める（fail-closed。AI_SEND_REDACTION_POLICY.md §8）
    const known = await designNameMatcher(db, projectId, start.p, start.basis);
    if (reportKnownNames(known, log)) return await refundWith(NAMES_UNAVAILABLE, 'warn');
    const { payload, rule, slots } = designInputOf(projectId, start.p, start.basis, start.answers, known.matcher);
    const generator = deps.createGenerator(key);
    const [inputHash, cHash] = await Promise.all([designInputHash(payload), configHash(generator.config)]);
    let result: GenerateDesignCopyResult;
    try {
      aiCalled = true;
      result = await generator.generateDesignCopy({ payload, rule, slots });
    } catch (e) {
      log('error', 'generator_threw', { errorCode: errorCodeOf(e) });
      result = { ok: false, code: 'upstream', durationMs: 0 };
    }
    if (!result.ok && result.code === 'config') {
      aiCalled = false;
      return await refundWith('ai-config', 'error');
    }
    spentMicroUsd = Math.max(0, Math.floor(result.usage?.costMicroUsd || 0));
    // 正へ書く前の形の再検査
    if (result.ok && !isDesignCopyShape(result.result.copy, slots)) {
      result = { ok: false, code: 'schema', anthropicRequestId: result.anthropicRequestId, usage: result.usage, durationMs: result.durationMs };
    }

    // 結果の書き込み（fencing）
    const outcome = await db.runTransaction(async (tx) => {
      const uRef = myDay ? usageRef(db, myDay) : null;
      const [aSnap, pSnap, iSnap, rSnap, uSnap, accSnap] = await Promise.all([
        tx.get(aiRef), tx.get(pRef), tx.get(iRef), tx.get(rRef), uRef ? tx.get(uRef) : Promise.resolve(null), accRef ? tx.get(accRef) : Promise.resolve(null),
      ]);
      const ai = aSnap.data();
      const job = (isObj(ai?.job) ? ai.job : {}) as Record<string, unknown>;
      const nowMs = deps.now();
      const ts = Timestamp.fromMillis(nowMs);
      const idleJob = { state: 'idle', requestId, by: job.by ?? (myUid || 'unknown'), startedAt: job.startedAt ?? ts };
      if (!ai || job.requestId !== requestId) {
        // 別の依頼に置き換わった（自分の lease が切れた後）。自分の予約は誰も戻していないので戻す。job には触らない
        const w = writeUsage(tx, uSnap, { refundQuota: ai?.quota, cost: spentMicroUsd });
        if (ai && w.quota) tx.update(aiRef, { quota: w.quota });
        return 'fenced' as const;
      }
      if (job.state !== 'running' || job.execToken !== execToken) {
        // 閉じられた・実行権が自分でない（費用だけ足す。job には触らない）
        writeUsage(tx, uSnap, { cost: spentMicroUsd });
        return 'fenced' as const;
      }
      const leaseLost = !jobRunning(job, nowMs);
      const p = pSnap.exists ? (pSnap.data() as DesignProject) : undefined;
      const revoked = !leaseLost && summaryOk(p, job) && !actorOk(accSnap, job, p);
      if (leaseLost || !summaryOk(p, job) || revoked) {
        const w = writeUsage(tx, uSnap, { refundQuota: ai.quota, cost: spentMicroUsd });
        const code = leaseLost ? 'ai-lease-expired' : revoked ? 'ai-actor-revoked' : 'ai-precondition-changed';
        tx.update(aiRef, { ...(w.quota ? { quota: w.quota } : {}), lastError: { code, at: ts, requestId }, job: idleJob, updatedAt: ts, updatedBy: 'server' });
        return leaseLost ? 'fenced' as const : 'dropped' as const;
      }
      if (!result.ok) {
        const lastError: Record<string, unknown> = { code: `ai-${result.code}`, at: ts, requestId };
        if (typeof result.httpStatus === 'number' && Number.isInteger(result.httpStatus)) lastError.httpStatus = result.httpStatus;
        const rid = safeId(result.anthropicRequestId);
        if (rid) lastError.anthropicRequestId = rid;
        // 既存の generated・internal.aiCopy は残す（AC-27）
        tx.update(aiRef, { state: ai.generated ? 'ready' : 'failed', lastError, job: idleJob, updatedAt: ts, updatedBy: 'server' });
        writeUsage(tx, uSnap, { cost: spentMicroUsd });
        return 'failed' as const;
      }
      // internal へ反映するか（回答が依頼時のまま・作業中の aiCopy は依頼時に入れ替えを確認したときだけ）
      const r = rSnap.exists ? (rSnap.data() ?? {}) : {};
      const curSeq = rSnap.exists && typeof r.editSeq === 'number' ? r.editSeq : 0;
      const hasCopy = iSnap.exists && isObj(iSnap.data()?.aiCopy);
      const applied = curSeq === job.answersSeq && start.usedSeq === job.answersSeq && (!hasCopy || job.replaceCopy === true);
      const by = typeof job.by === 'string' ? job.by : 'server';
      const basis = {
        sitemapRevision: job.sitemapRevision as number,
        sitemapContentHash: job.sitemapContentHash as string,
        reqRevision: job.reqRevision as number,
        answersSeq: start.usedSeq,
      };
      const promptVersion = generator.config.promptVersion;
      if (applied) {
        tx.set(iRef, {
          schemaVersion: 1, aiCopy: result.result.copy, basis, aiRequestId: requestId, promptVersion, model: generator.model, updatedAt: ts, updatedBy: by,
        });
      }
      const generated = {
        schemaVersion: 1,
        copy: result.result.copy,
        notes: result.result.notes,
        flags: result.result.flags,
        origin: { kind: 'ai', promptVersion, model: generator.model },
        basis,
        applied,
      };
      tx.update(aiRef, {
        state: 'ready', generated, generatedAt: ts, inputHash, configHash: cHash, usage: result.usage,
        job: idleJob, lastError: FieldValue.delete(), updatedAt: ts, updatedBy: 'server',
      });
      writeUsage(tx, uSnap, { cost: spentMicroUsd });
      return applied ? 'ready' as const : 'kept' as const;
    });

    // 本文は出さない（件数・種別・トークン・費用だけ）
    const fields: Record<string, unknown> = { costMicroUsd: spentMicroUsd, knownNames: known.knownNames };
    if (typeof result.durationMs === 'number') fields.aiDurationMs = result.durationMs;
    if (result.usage) Object.assign(fields, { input: result.usage.input, output: result.usage.output, cacheRead: result.usage.cacheRead });
    const stats = result.ok ? result.result.stats : result.stats;
    if (stats) Object.assign(fields, { fields: stats.fields, filled: stats.filled, cut: stats.cut, numberReplaced: stats.numberReplaced, dropped: stats.dropped });
    if (result.ok) fields.notes = result.result.notes.length;
    else Object.assign(fields, { errorCode: `ai-${result.code}`, httpStatus: result.httpStatus });
    const rid = safeId(result.anthropicRequestId);
    if (rid) fields.anthropicRequestId = rid;
    log(outcome === 'ready' || outcome === 'kept' ? 'info' : 'warn', outcome, fields);
    return outcome;
  } catch (e) {
    // 想定外（Firestore の失敗など）。AI を呼ぶ前なら返金、呼んだ後なら費用を足し lastError（job は idle）
    log('error', 'error', { errorCode: errorCodeOf(e), aiCalled });
    try {
      if (!aiCalled) return await refundWith('ai-internal', 'error');
      await db.runTransaction(async (tx) => {
        const uRef = myDay ? usageRef(db, myDay) : null;
        const [s, uSnap] = await Promise.all([tx.get(aiRef), uRef ? tx.get(uRef) : Promise.resolve(null)]);
        writeUsage(tx, uSnap, { cost: spentMicroUsd });
        const ai = s.data();
        const job = (isObj(ai?.job) ? ai.job : {}) as Record<string, unknown>;
        if (!ai || !mine(job, requestId) || job.execToken !== execToken) return;
        const ts = Timestamp.fromMillis(deps.now());
        tx.update(aiRef, {
          state: ai.generated ? 'ready' : 'failed',
          lastError: { code: 'ai-internal', at: ts, requestId },
          job: { state: 'idle', requestId, by: job.by ?? 'unknown', startedAt: job.startedAt ?? ts },
          updatedAt: ts,
          updatedBy: 'server',
        });
      });
    } catch (e2) {
      log('error', 'error_record_failed', { errorCode: errorCodeOf(e2) });
    }
    return 'failed';
  }
}
