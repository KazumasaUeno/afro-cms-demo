/**
 * diagnoseSiteTask（onTaskDispatched）の本体 handleDiagnosisTask（LIVE_STAGES_5_8_DATA.md §7.2・§7.3、AC-I02・I04・I06・I11、NC-D1・NC-D2）。
 * Secret を結ぶのはこの関数だけ（SA afro-cms-ai-worker@）。例外を外へ投げない（maxAttempts 1）。ログに本文・URL・名前を出さない。
 * 流れ: job が自分（running・同じ requestId・lease 内）か → 取得（IP ガード・robots）→ 基本チェック → [AI: 既知名マスク → generateDiagnosis（W0 の Port）] → 最後の TX（fencing）。
 * - 取得失敗・本文不足・名前が読めない: **AI を呼ばない**。取得失敗は診断を作らず返金（AC-I06）。本文不足・名前不明は基本チェックだけの診断にして AI の予約だけ戻す
 * - AI の失敗（呼んだ後）: 診断を作らず、回の数え・AI の予約は戻さず費用だけ足す（既存の AI 下書きと同じ）
 * - mode が off: AI を呼ばず基本チェックだけの診断を保存し、案件を改善へ進める（NC-D1）
 */
import { FieldValue, Timestamp, type DocumentSnapshot, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { DIAG_CATALOG_VERSION, DIAG_CATEGORY_LABELS, type DiagCategoryId, type DiagRuleResult } from '../ai/diagnosisCatalog';
import { buildDiagnosisPayload, precheckDiagnosisInput } from '../ai/diagnosisPayload';
import { outcomesOf, scoreDiagnosis } from '../ai/diagnosisScore';
import type { DiagnosisGenerator } from '../ai/generateDiagnosis';
import { collectKnownNames } from '../ai/knownNames';
import { errorCodeOf, type AiLogger } from '../ai/log';
import { jstDay, readUsage, refund, type UsageDoc } from '../ai/quota';
import { jobRunning, usageRef } from '../ai/request';
import { applyDiagnosisSaved } from './apply';
import { diagAiRef, diagnosisRef, diagUsageRef, isObj, projectRef, strictKeys, targetRef, UUID_V4, PROJECT_ID_RE } from './common';
import { buildBasicDiagnosis, modeUsesAi } from './plan';
import { settleReservation } from './settle';
import { releaseDiagnosis } from './request';
import type { CollectedSite } from './site';

export interface DiagnosisTaskDeps {
  db: Firestore;
  now: () => number;
  /** readDiagnosisMode */
  mode: () => string;
  /** Secret の値（無ければ空文字）。ログ・文書へ出さない */
  apiKey: () => string;
  createGenerator: (apiKey: string) => DiagnosisGenerator;
  /** 対象サイトの取得（collectSite。テストは Stub） */
  collect: (siteUrl: string) => Promise<CollectedSite>;
  log: AiLogger;
}

export type DiagnosisTaskOutcome = 'invalid' | 'stale' | 'refunded' | 'saved' | 'fenced' | 'failed';

const cnt = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const PRIORITY: Record<string, number> = { high: 3, medium: 2, low: 1 };

export async function handleDiagnosisTask(data: unknown, deps: DiagnosisTaskDeps): Promise<DiagnosisTaskOutcome> {
  const started = deps.now();
  let projectId: string;
  let requestId: string;
  try {
    const d = strictKeys(data, ['projectId', 'requestId'], ['projectId', 'requestId']);
    if (typeof d.projectId !== 'string' || !PROJECT_ID_RE.test(d.projectId) || typeof d.requestId !== 'string' || !UUID_V4.test(d.requestId)) throw new Error('shape');
    projectId = d.projectId;
    requestId = d.requestId.toLowerCase();
  } catch {
    deps.log.warn('diagnosis.task', { event: 'diagnosis.task', status: 'invalid_payload' });
    return 'invalid';
  }
  const db = deps.db;
  const aiRef = diagAiRef(db, projectId);
  const log = (level: 'info' | 'warn' | 'error', status: string, extra: Record<string, unknown> = {}) =>
    deps.log[level]('diagnosis.task', { event: 'diagnosis.task', status, projectId, requestId, durationMs: deps.now() - started, ...extra });
  const refundWith = async (code: string, level: 'info' | 'warn' | 'error') => {
    const done = await releaseDiagnosis(db, projectId, requestId, deps.now, 'server', code);
    log(level, done ? 'refunded' : 'stale', { errorCode: code });
    return done ? 'refunded' as const : 'stale' as const;
  };
  let aiCalled = false;
  let reservedAiOuter = false;
  let spent = 0;
  let day = '';
  let uid = '';
  try {
    const job0Raw = (await aiRef.get()).data()?.job;
    const job0 = (isObj(job0Raw) ? job0Raw : {}) as Record<string, unknown>;
    if (job0.state !== 'running' || job0.requestId !== requestId) {
      log('info', 'stale');
      return 'stale';
    }
    if (!jobRunning(job0, deps.now())) return await refundWith('diag-lease-expired', 'warn');
    day = typeof job0.quotaDay === 'string' ? job0.quotaDay : jstDay(deps.now());
    uid = typeof job0.by === 'string' ? job0.by : '';
    const cycle = cnt(job0.cycle);
    const seq = cnt(job0.seq);
    // 予約したときの useAi と、いまの mode の両方が AI を許すときだけ AI を呼ぶ（mode が off へ戻されたら基本チェックだけ。予約は戻す）
    const reservedAi = job0.useAi === true;
    reservedAiOuter = reservedAi;
    const wantAi = reservedAi && modeUsesAi(deps.mode());
    const [pSnap, tSnap, accSnap] = await Promise.all([projectRef(db, projectId).get(), targetRef(db, projectId).get(), uid ? db.doc(`accounts/${uid}`).get() : Promise.resolve(null)]);
    const p = pSnap.data();
    if (!p || p.archived === true || !isObj(p.operation)) return await refundWith('diag-precondition-changed', 'info');
    const baseUrl = tSnap.data()?.baseUrl;
    const siteUrl = typeof baseUrl === 'string' && baseUrl ? baseUrl : typeof p.siteUrl === 'string' ? p.siteUrl : '';
    // lease の延長は TX で（この requestId の running のときだけ。置き換えられていたら書かない）
    const extended = await db.runTransaction(async (tx: Transaction) => {
      const s = await tx.get(aiRef);
      const cur = (isObj(s.data()?.job) ? s.data()?.job : {}) as Record<string, unknown>;
      if (cur.requestId !== requestId || cur.state !== 'running') return false;
      tx.update(aiRef, { 'job.leaseUntil': Timestamp.fromMillis(deps.now() + 570_000) });
      return true;
    });
    if (!extended) {
      log('warn', 'stale', { errorCode: 'diag-superseded' });
      return 'stale';
    }

    const site = siteUrl ? await deps.collect(siteUrl) : ({ ok: false, code: 'site-no-url' } as const);
    if (!site.ok) {
      // 取得失敗: AI を呼ばない・診断を作らず返金（AC-I06）
      return await refundWith(site.code, 'warn');
    }
    // AI を呼ぶ前の関門（I06）。駄目なら AI を呼ばず基本チェックだけにして AI の予約を戻す
    let aiSkip: string | null = reservedAi && !wantAi ? 'diag-ai-disabled' : null;
    let ai: Awaited<ReturnType<DiagnosisGenerator['generateDiagnosis']>> | null = null;
    let generator: DiagnosisGenerator | null = null;
    if (wantAi) {
      const pre = precheckDiagnosisInput({ top: { fetched: true, text: site.topText }, robotsDisallowed: false });
      if (!pre.ok) aiSkip = pre.code;
      else if (!deps.apiKey()) aiSkip = 'diag-config-missing';
      else {
        const kn = await collectKnownNames(db, projectId, p, null);
        const built = buildDiagnosisPayload({ pages: site.pages, ruleResults: site.ruleResults, names: kn });
        if (!built.ok) aiSkip = built.code;
        else {
          generator = deps.createGenerator(deps.apiKey());
          try {
            aiCalled = true;
            ai = await generator.generateDiagnosis({ payload: built.payload, nameMatcher: built.nameMatcher });
          } catch (e) {
            log('error', 'generator_threw', { errorCode: errorCodeOf(e) });
            ai = { ok: false, code: 'upstream', durationMs: 0 };
          }
          if (!ai.ok && ai.code === 'config') {
            aiCalled = false;
            aiSkip = 'diag-config';
            ai = null;
          }
          spent = Math.max(0, Math.floor((ai?.usage?.costMicroUsd) || 0));
        }
      }
    }
    if (aiSkip) log('warn', 'ai_skipped', { errorCode: aiSkip });
    // AI の予約を戻すか（AI を呼ばずに終わったとき。settleReservation）
    const refundAi = reservedAi && settleReservation({ reserved: true, aiCalled, failedAt: 'precheck' }).refund;
    const aiFailed = ai !== null && !ai.ok;
    const at = Timestamp.fromMillis(deps.now());
    const byName = typeof accSnap?.data()?.name === 'string' ? (accSnap?.data()?.name as string) : '';
    const base = buildBasicDiagnosis({ cycle, seq, at, byUid: uid, byName, targetUrls: site.targetUrls, checks: site.ruleResults as DiagRuleResult[] });
    let diagnosis: Record<string, unknown> = { ...base, catalogVersion: DIAG_CATALOG_VERSION, ...(aiSkip && reservedAi ? { aiSkipped: aiSkip } : {}) };
    let generated: Record<string, unknown> | null = null;
    if (ai && ai.ok && generator) {
      const r = ai.result;
      const sc = scoreDiagnosis(outcomesOf(site.ruleResults, r.items));
      const topPriority = (c: string) => Math.max(0, ...r.proposals.filter((x) => x.categoryId === c).map((x) => PRIORITY[x.priority] ?? 0));
      const label = (n: number) => (['', 'low', 'low', 'medium', 'high'][n] || 'medium');
      diagnosis = {
        ...diagnosis,
        costMicroUsd: spent,
        model: generator.model,
        promptVersion: generator.config.promptVersion,
        ai: {
          score: sc.total,
          categories: Object.entries(sc.categories).map(([name, score]) => ({ name, label: DIAG_CATEGORY_LABELS[name as DiagCategoryId], score })),
          summary: r.summary,
          items: r.items,
          findings: r.findings.map((f, i) => ({ id: `f${i + 1}`, categoryId: f.categoryId, title: f.title, detail: f.detail, priority: label(topPriority(f.categoryId) + (topPriority(f.categoryId) === 0 ? 2 : 0)) })),
          proposals: r.proposals.map((x, i) => ({ id: `p${i + 1}`, categoryId: x.categoryId, title: x.title, detail: x.detail, priority: x.priority, effort: x.effort })),
          catalogVersion: sc.catalogVersion,
        },
      };
      generated = { schemaVersion: 1, result: r, flags: r.flags };
    }

    const outcome = await db.runTransaction(async (tx: Transaction) => {
      const uRef = usageRef(db, day);
      const dRef = diagUsageRef(db, day);
      const [aSnap, pS, uSnap, dSnap, exists] = await Promise.all([tx.get(aiRef), tx.get(projectRef(db, projectId)), tx.get(uRef), tx.get(dRef), tx.get(diagnosisRef(db, projectId, `d${cycle}-${seq}`))]);
      const cur = aSnap.data();
      const job = (isObj(cur?.job) ? cur.job : {}) as Record<string, unknown>;
      const nowMs = deps.now();
      const ts = Timestamp.fromMillis(nowMs);
      /** 使用量の書き戻し（予約を戻すとき・費用を足すとき。merge:false は既存の経路と同じ） */
      const writeUsage = (o: { giveBack: boolean; cost: number }) => {
        if (reservedAi && uSnap.exists && (o.giveBack || o.cost > 0)) {
          let u: UsageDoc = readUsage(uSnap.data());
          if (o.giveBack) u = refund({}, u, day, uid, 'diagnosis').usage;
          if (o.cost > 0) u = { ...u, costMicroUsd: u.costMicroUsd + o.cost };
          tx.set(uRef, u, { merge: false });
        }
        if (reservedAi && (o.giveBack || o.cost > 0)) {
          tx.set(dRef, { count: Math.max(0, cnt(dSnap.data()?.count) - (o.giveBack ? 1 : 0)), costMicroUsd: cnt(dSnap.data()?.costMicroUsd) + o.cost }, { merge: false });
        }
      };
      if (!cur || job.requestId !== requestId || job.state !== 'running' || !jobRunning(job, nowMs)) {
        // 結果を捨てる。置き換えられた（別の requestId）なら、予約は置き換えた側（request.ts）が戻し済み＝ここでは費用だけ足す。
        // 自分の job が lease 切れのまま running なら、job を idle に戻し、AI を呼んでいなければ予約（回の数え・aiUsage・aiDiagnosisUsage）を戻す。
        // AI を呼んだ後は数えを戻さない（費用だけ足す）
        const ownRunning = !!cur && job.requestId === requestId && job.state === 'running';
        if (ownRunning) {
          const q = isObj(cur.quota) ? cur.quota : {};
          tx.update(aiRef, {
            ...(aiCalled ? {} : { quota: { cycle: q.cycle ?? cycle, cycleCount: Math.max(0, cnt(q.cycleCount) - 1) } }),
            lastError: { code: 'diag-lease-expired', at: ts, requestId }, job: { state: 'idle', requestId, by: job.by ?? (uid || 'unknown'), startedAt: job.startedAt ?? ts }, updatedAt: ts, updatedBy: 'server',
          });
        }
        writeUsage({ giveBack: ownRunning && !aiCalled, cost: spent });
        return 'fenced' as const;
      }
      const idle = { state: 'idle', requestId, by: job.by ?? (uid || 'unknown'), startedAt: job.startedAt ?? ts };
      if (aiFailed && ai && !ai.ok) {
        tx.update(aiRef, { state: 'failed', lastError: { code: `diag-${ai.code}`, at: ts, requestId }, job: idle, updatedAt: ts, updatedBy: 'server' });
        writeUsage({ giveBack: false, cost: spent });
        return 'failed' as const;
      }
      const op = pS.data()?.operation;
      if (pS.data()?.archived === true || !isObj(op) || exists.exists) {
        // 前提が変わった・同じ ID が既にある（握り潰さず warn に出す）: 診断は作らず戻す
        const q = isObj(cur.quota) ? cur.quota : {};
        tx.update(aiRef, { ...(aiCalled ? {} : { quota: { cycle: q.cycle ?? cycle, cycleCount: Math.max(0, cnt(q.cycleCount) - 1) } }), lastError: { code: exists.exists ? 'diag-duplicate-id' : 'diag-precondition-changed', at: ts, requestId }, job: idle, updatedAt: ts, updatedBy: 'server' });
        writeUsage({ giveBack: !aiCalled, cost: spent });
        return 'fenced' as const;
      }
      const dref = diagnosisRef(db, projectId, `d${cycle}-${seq}`);
      tx.create(dref, { ...diagnosis, at: ts });
      const applied = applyDiagnosisSaved(op as Record<string, unknown>, { cycle, seq, id: `d${cycle}-${seq}`, at: ts });
      tx.update(projectRef(db, projectId), { 'operation.diagnosis': applied.operation.diagnosis });
      tx.update(aiRef, {
        state: 'ready', job: idle, lastError: FieldValue.delete(), updatedAt: ts, updatedBy: 'server',
        ...(generated ? { generated, generatedAt: ts, usage: ai && ai.ok ? ai.usage : FieldValue.delete() } : {}),
      });
      writeUsage({ giveBack: refundAi, cost: spent });
      return 'saved' as const;
    });
    const fields: Record<string, unknown> = { cycle, seq, useAi: reservedAi, aiCalled, costMicroUsd: spent, checks: site.ruleResults.length };
    if (aiFailed && ai && !ai.ok) Object.assign(fields, { errorCode: `diag-${ai.code}`, httpStatus: ai.httpStatus });
    log(outcome === 'saved' ? 'info' : 'warn', outcome, fields);
    return outcome;
  } catch (e) {
    // 想定外（Firestore の失敗など）。AI を呼ぶ前なら返金、呼んだ後は費用と lastError だけ（job は idle）
    log('error', 'error', { errorCode: errorCodeOf(e), aiCalled });
    try {
      if (!aiCalled) return await refundWith('diag-internal', 'error');
      await db.runTransaction(async (tx) => {
        const s: DocumentSnapshot = await tx.get(aiRef);
        const job = (isObj(s.data()?.job) ? s.data()?.job : {}) as Record<string, unknown>;
        const addCost = spent > 0 && reservedAiOuter && day !== '';
        const uRef = usageRef(db, day);
        const dRef = diagUsageRef(db, day);
        const [uSnap, dSnap] = addCost ? await Promise.all([tx.get(uRef), tx.get(dRef)]) : [null, null];
        if (!s.exists || job.requestId !== requestId || job.state !== 'running') return;
        const ts = Timestamp.fromMillis(deps.now());
        // AI を呼んだ後の例外: 数えは戻さず、費用だけ足す（M2）
        if (uSnap?.exists) tx.set(uRef, { ...readUsage(uSnap.data()), costMicroUsd: readUsage(uSnap.data()).costMicroUsd + spent }, { merge: false });
        if (dSnap) tx.set(dRef, { count: cnt(dSnap.data()?.count), costMicroUsd: cnt(dSnap.data()?.costMicroUsd) + spent }, { merge: false });
        tx.update(aiRef, { state: 'failed', lastError: { code: 'diag-internal', at: ts, requestId }, job: { state: 'idle', requestId, by: job.by ?? 'unknown', startedAt: job.startedAt ?? ts }, updatedAt: ts, updatedBy: 'server' });
      });
    } catch (e2) {
      log('error', 'error_record_failed', { errorCode: errorCodeOf(e2) });
    }
    return 'failed';
  }
}
