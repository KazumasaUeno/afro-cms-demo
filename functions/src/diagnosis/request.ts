/**
 * requestDiagnosis（onCall。LIVE_STAGES_5_8_DATA.md §7.2・§7.3、AC-I01・I04・I11）。人が押したときだけ（自動実行なし）。
 * 認可・段階・上限の予約を 1 TX で行い、Cloud Tasks へ積む（worker は diagnoseSiteTask。**この関数は Secret を持たない**）。
 * AI_DIAGNOSIS_MODE が off でも動く（基本チェックだけの診断。AI の予約はしない）。enqueue 失敗は返金して unavailable
 */
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { AI_DIAGNOSIS_MONTHLY_COST_MICRO_USD, AI_LEASE } from '../ai/limits';
import { errorCodeOf, type AiLogger } from '../ai/log';
import { jstDay, readUsage, refund, reserve, usageDocId } from '../ai/quota';
import { jobRunning, usageRef } from '../ai/request';
import { projectStageOf, stageOk } from '../cms/common';
import { assigneeOf, callerFor, diagAiRef, diagUsageRef, isObj, PLAN_HTTP, projectIdOf, projectRef, strictKeys, targetRef, UUID_V4, badInput } from './common';
import { planDiagnosisRequest } from './plan';
import { canShareDiagnosis } from './report';

export type DiagnosisRequestOutput = { state: 'queued' | 'running' | 'reused'; requestId: string };

export interface DiagnosisRequestDeps {
  db: Firestore;
  now: () => number;
  /** readDiagnosisMode（AI_DIAGNOSIS_MODE） */
  mode: () => string;
  enqueue: (task: { projectId: string; requestId: string }) => Promise<void>;
  log: AiLogger;
}

const cnt = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** 診断を実行できる案件か（運用・改善の段階。段階はサーバーで導く＝CMS と同じ projectStageOf / stageOk。UI の無効化は境界ではない） */
export const diagnosisStageOk = (p: Record<string, unknown>): boolean => stageOk({ stage: projectStageOf(p), archived: p.archived === true });

export function parseDiagnosisRequestInput(data: unknown): { projectId: string; requestId: string } {
  const d = strictKeys(data, ['projectId', 'requestId'], ['projectId', 'requestId']);
  const projectId = projectIdOf(d);
  if (typeof d.requestId !== 'string' || !UUID_V4.test(d.requestId)) throw badInput('requestId');
  return { projectId, requestId: d.requestId.toLowerCase() };
}

export async function handleRequestDiagnosis(req: { auth?: AuthLike | null; data: unknown }, deps: DiagnosisRequestDeps): Promise<DiagnosisRequestOutput> {
  const started = deps.now();
  const input = parseDiagnosisRequestInput(req.data);
  const caller = await resolveCaller(deps.db, req.auth);
  const mode = deps.mode();
  const log = (level: 'info' | 'warn' | 'error', status: string, extra: Record<string, unknown> = {}) =>
    deps.log[level]('diagnosis.request', { event: 'diagnosis.request', status, projectId: input.projectId, requestId: input.requestId, uid: caller.uid, mode, durationMs: deps.now() - started, ...extra });
  const db = deps.db;
  const aiRef = diagAiRef(db, input.projectId);
  let outcome: DiagnosisRequestOutput;
  try {
    outcome = await db.runTransaction(async (tx) => {
      const now = deps.now();
      const day = jstDay(now);
      const uRef = usageRef(db, day);
      const dRef = diagUsageRef(db, day);
      const [pSnap, accSnap, aSnap, uSnap, dSnap, tSnap] = await Promise.all([
        tx.get(projectRef(db, input.projectId)), tx.get(db.doc(`accounts/${caller.uid}`)), tx.get(aiRef), tx.get(uRef), tx.get(dRef), tx.get(targetRef(db, input.projectId)),
      ]);
      const p = pSnap.data();
      // 認可を最初に（権限が無い人に archived・requestId の有無を教えない）。認可の規則は共有と同じ（admin・担当の開発者）
      const callerPlan = callerFor(caller.uid, caller.role, accSnap);
      if (!pSnap.exists || !p || !canShareDiagnosis(callerPlan, { assigneeUid: assigneeOf(p, caller.uid) })) throw PLAN_HTTP.forbidden();
      if (p.archived === true) throw new HttpsError('failed-precondition', 'archived', { reason: 'archived' });
      // 運用・改善の段階だけ（予約・積み込みの前。UI が無効でもサーバーで拒否する）
      if (!diagnosisStageOk(p)) throw new HttpsError('failed-precondition', 'not-operation', { reason: 'not-operation' });
      const ai = aSnap.data();
      const job = isObj(ai?.job) ? ai.job : {};
      // 同じ requestId は状態を返すだけ（予約し直さない・積み直さない）
      if (job.requestId === input.requestId) return { state: jobRunning(job, now) ? 'running' : 'reused', requestId: input.requestId } as const;
      // lease が切れたまま別の requestId の job を置き換えるとき: 置き換えられる側の予約（回の数え・aiUsage・aiDiagnosisUsage）をここで戻す
      // （worker は置き換えられた後に返金しない。戻さないと予約が漏れる）。以降の予約は戻した後の値から数える
      let uData: object | undefined = uSnap.data();
      let dData: Record<string, unknown> | undefined = dSnap.data();
      let quotaIn: Record<string, unknown> | null = isObj(ai?.quota) ? ai.quota : null;
      if (job.state === 'running' && !jobRunning(job, now)) {
        const oldDay = typeof job.quotaDay === 'string' ? job.quotaDay : day;
        const oldUid = typeof job.by === 'string' ? job.by : caller.uid;
        const q = quotaIn ?? {};
        quotaIn = { cycle: q.cycle ?? job.cycle ?? 0, cycleCount: Math.max(0, cnt(q.cycleCount) - 1) };
        if (job.useAi === true) {
          const sameDoc = usageDocId(oldDay) === usageDocId(day);
          const oU = usageRef(db, oldDay);
          const oD = diagUsageRef(db, oldDay);
          const [ouSnap, odSnap] = sameDoc ? [null, null] : await Promise.all([tx.get(oU), tx.get(oD)]);
          const baseU = sameDoc ? uData : ouSnap?.data();
          const baseD = sameDoc ? dData : odSnap?.data();
          const exU = sameDoc ? uSnap.exists : !!ouSnap?.exists;
          const exD = sameDoc ? dSnap.exists : !!odSnap?.exists;
          const nextU = exU ? refund({}, readUsage(baseU as never), oldDay, oldUid, 'diagnosis').usage : null;
          const nextD = exD ? { count: Math.max(0, cnt(baseD?.count) - 1), costMicroUsd: cnt(baseD?.costMicroUsd) } : null;
          if (sameDoc) { if (nextU) uData = nextU; if (nextD) dData = nextD; } else {
            if (nextU) tx.set(oU, nextU, { merge: false });
            if (nextD) tx.set(oD, nextD, { merge: false });
          }
        }
        log('warn', 'superseded_refund', { supersededRequestId: typeof job.requestId === 'string' ? job.requestId : '', useAi: job.useAi === true });
      }
      const baseUrl = tSnap.data()?.baseUrl;
      const plan = planDiagnosisRequest({
        caller: callerPlan,
        project: { id: input.projectId, assigneeUid: assigneeOf(p, caller.uid), siteUrl: typeof baseUrl === 'string' && baseUrl ? baseUrl : typeof p.siteUrl === 'string' ? p.siteUrl : undefined, operation: isObj(p.operation) ? p.operation : undefined },
        mode,
        now: new Date(now),
        requestId: input.requestId,
        quota: quotaIn,
        job: { state: jobRunning(job, now) ? 'running' : 'idle' },
        globalCount: cnt(dData?.count),
      });
      if (!plan.ok) throw PLAN_HTTP[plan.code]();
      const ts = Timestamp.fromMillis(now);
      if (plan.useAi) {
        if (cnt(dData?.costMicroUsd) >= AI_DIAGNOSIS_MONTHLY_COST_MICRO_USD) throw new HttpsError('resource-exhausted', 'quota-cost-month');
        // 共用の全体の月（aiUsage.count）・利用者の日にも数える（案件の枠は回ごとなので、ここで通す日・月の枠は空の値）
        const next = reserve({ day, dayCount: 0, month: day.slice(0, 7), monthCount: 0 }, readUsage(uData as never), caller.uid, 'diagnosis');
        tx.set(uRef, next.usage, { merge: false });
        tx.set(dRef, { count: plan.reserve!.globalCount, costMicroUsd: cnt(dData?.costMicroUsd) }, { merge: false });
      }
      tx.set(aiRef, {
        ...(ai ? {} : { schemaVersion: 1, state: 'failed' }),
        job: {
          state: 'running', requestId: input.requestId, by: caller.uid, role: caller.role, startedAt: ts,
          leaseUntil: Timestamp.fromMillis(now + AI_LEASE.requestSeconds * 1000), quotaDay: day, cycle: plan.cycle, seq: plan.seq, useAi: plan.useAi,
        },
        quota: plan.quota, updatedAt: ts, updatedBy: caller.uid,
      }, { merge: true });
      return { state: 'queued', requestId: input.requestId } as const;
    });
  } catch (e) {
    if (e instanceof HttpsError) {
      log(e.code === 'resource-exhausted' ? 'warn' : 'info', 'rejected', { errorCode: e.code, reason: e.message });
      throw e;
    }
    log('error', 'error', { errorCode: errorCodeOf(e) });
    throw new HttpsError('internal', 'could not start');
  }
  if (outcome.state !== 'queued') {
    log('info', outcome.state === 'running' ? 'idempotent' : 'reused', { state: outcome.state });
    return outcome;
  }
  try {
    await deps.enqueue({ projectId: input.projectId, requestId: input.requestId });
  } catch (e) {
    const code = errorCodeOf(e);
    if (code === 'functions/task-already-exists') {
      log('warn', 'enqueue_duplicate', { errorCode: code });
      return outcome;
    }
    await releaseDiagnosis(db, input.projectId, input.requestId, deps.now, 'server').catch((re) => log('error', 'refund_failed', { errorCode: errorCodeOf(re) }));
    log('error', 'enqueue_failed', { errorCode: code });
    throw new HttpsError('unavailable', 'could not start');
  }
  log('info', 'enqueued');
  return outcome;
}

/**
 * 返金: job がこの requestId でまだ running なら、回の数えを 1 戻し、AI を予約していれば全体の月（aiUsage・aiDiagnosisUsage）も戻して job を idle にする。
 * 違えば何もしない（false）。AI を呼ぶ前の失敗（enqueue・取得失敗・検査）が使う（settleReservation）
 */
export async function releaseDiagnosis(db: Firestore, projectId: string, requestId: string, now: () => number, by: string, lastErrorCode?: string): Promise<boolean> {
  const aiRef = diagAiRef(db, projectId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(aiRef);
    const ai = snap.data();
    const job = isObj(ai?.job) ? ai.job : {};
    if (!ai || job.state !== 'running' || job.requestId !== requestId) return false;
    const day = typeof job.quotaDay === 'string' ? job.quotaDay : jstDay(now());
    const uid = typeof job.by === 'string' ? job.by : by;
    const uRef = usageRef(db, day);
    const dRef = diagUsageRef(db, day);
    const [uSnap, dSnap] = job.useAi === true ? await Promise.all([tx.get(uRef), tx.get(dRef)]) : [null, null];
    const ts = Timestamp.fromMillis(now());
    const q = isObj(ai.quota) ? ai.quota : {};
    tx.update(aiRef, {
      job: { state: 'idle', requestId, by: uid, startedAt: job.startedAt ?? ts },
      quota: { cycle: q.cycle ?? job.cycle ?? 0, cycleCount: Math.max(0, cnt(q.cycleCount) - 1) },
      ...(lastErrorCode ? { lastError: { code: lastErrorCode, at: ts, requestId } } : {}),
      updatedAt: ts, updatedBy: 'server',
    });
    if (uSnap?.exists) tx.set(uRef, refund({}, readUsage(uSnap.data()), day, uid, 'diagnosis').usage, { merge: false });
    if (dSnap?.exists) tx.set(dRef, { count: Math.max(0, cnt(dSnap.data()?.count) - 1), costMicroUsd: cnt(dSnap.data()?.costMicroUsd) }, { merge: false });
    return true;
  });
}
