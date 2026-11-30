/**
 * requestDesignCopy（onCall。LIVE_DESIGN_AI.md §1・§4・§7、LIVE_DESIGN_DATA.md §2.6・§3.1、LIVE_DESIGN_IMPL_PLAN §3・§4 U-F2、脅威モデル DS-2・DS-8・DS-10・DS-12・DS-22）。
 * 認可・前提・lease・上限の確保だけを 1 transaction で行い、Cloud Tasks へ積む（worker は generateDesignCopyTask。**この関数は Secret を持たない**）。
 *
 * - 入力は {projectId, requestId(UUID v4), regenerate?, replaceCopy?, confirmReplace?} だけ（未知キーは invalid-argument。真偽値は typeof boolean）。
 *   本文・版・色・ページはクライアントから受けない（AC-20）。送るデータは承認の写し・承認済みサイトマップの版・デザイン要件定義からサーバーが組む
 * - 順序: フラグ（off なら最初に拒否）→ 入力 → 認可（呼び出し者）→ フラグの判定（internal は admin＋許可リスト）→ transaction
 *   （①読む ②認可と archived（TX で読んだ案件・accounts）③同じ requestId ④前提 ⑤同じ入力なら reused ⑥作り直しの確認 ⑦上限 ⑧job）→ enqueue。
 *   enqueue に失敗したら返金（releaseReservation の scope 'design'）して unavailable。前提で落ちたときは何も書かない
 * - 前提の失敗は failed-precondition＋details {reason, count?}（ai-disabled / archived / req-not-approved / sitemap-not-approved /
 *   sitemap-version-mismatch / state / job-running / design-req-incomplete / copy-exists / confirm-replace-required）
 * - 戻り値: 新しく積んだ 'queued'／同じ requestId が実行中 'running'／同じ requestId は終わっている・同じ入力で作り直し指定なし 'reused'（上限に数えない）
 * - ログは event 'ai.design.request' で種別・ID・件数だけ（要件・回答・ページ名を出さない。DS-22）
 * - 既知名の出所が読めなければ積まない（worker と同じ fail-closed。unavailable＋details {reason:'ai-names-unavailable'}。何も書かない。
 *   AI_SEND_REDACTION_POLICY.md §8）。既知名の読みは案件・承認の写し（TX で読んだ値）に依るので TX の中のまま（読みは TX の外の db で、TX の読み集合に入らない）
 */
import { Timestamp, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from './authz';
import { buildDesignPayload, type DesignPayload, type DesignSlots } from './designPayload';
import { knownNameMatcher, NAMES_UNAVAILABLE, reportKnownNames } from './knownNames';
import type { NameMatcher } from './shared/nameMask';
import { generationAllowed, type AiFlags } from './flags';
import { AI_LEASE } from './limits';
import { errorCodeOf, type AiLogger } from './log';
import { currentDraftQuota, jstDay, readUsage, reserve } from './quota';
import { jobRunning, releaseReservation, usageRef } from './request';
import { canonicalJson, sha256Hex } from './shared/answersHash';
import { designAMissing } from './shared/designRules';
import type { DesignCopy } from './shared/designVersion';
import type { AnswerValue } from './shared/types';
import {
  accountRef, approvalRef, approvedRequirements, approvedSitemap, assertDesignEditor, designAiDraftRef, failureFields, internalRef, invalid, isObj,
  projectIdOf, projectRef, requirementsRef, sameDesignBasis, sitemapVersionRef, strictInput, summaryStatus, tokenEmail, type DesignProject,
} from '../design/common';
import { contentHashOf as sitemapContentHashOf } from '../sitemap/version';

export interface DesignRequestInput {
  projectId: string;
  requestId: string;
  regenerate: boolean;
  replaceCopy: boolean;
  confirmReplace: boolean;
}

export type DesignRequestOutput = { state: 'queued' | 'running' | 'reused'; requestId: string };

export interface DesignRequestDeps {
  db: Firestore;
  now: () => number;
  /** readDesignFlags（AI_DESIGN_MODE・AI_DESIGN_PROJECT_ALLOWLIST） */
  flags: () => AiFlags;
  /** 今の設定のハッシュ（configHash(designConfigKey())。AI のクライアントを作らない） */
  configHash: () => Promise<string>;
  enqueue: (task: { projectId: string; requestId: string }) => Promise<void>;
  log: AiLogger;
}

export type DesignCopyReason =
  | 'ai-disabled' | 'archived' | 'req-not-approved' | 'sitemap-not-approved' | 'sitemap-version-mismatch' | 'state' | 'job-running'
  | 'design-req-incomplete' | 'copy-exists' | 'confirm-replace-required';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const INPUT_KEYS = ['projectId', 'requestId', 'regenerate', 'replaceCopy', 'confirmReplace'] as const;
const FLAG_KEYS = ['regenerate', 'replaceCopy', 'confirmReplace'] as const;

export const designCopyPrecondition = (reason: DesignCopyReason, count?: number) =>
  new HttpsError('failed-precondition', reason, { reason, ...(count !== undefined ? { count } : {}) });

/** 入力の検査（DB を読まない）。不正は invalid-argument（details は {field, code, count}。入力の値を入れない） */
export function parseDesignRequestInput(data: unknown): DesignRequestInput {
  const d = strictInput(data, INPUT_KEYS, ['projectId', 'requestId']);
  const projectId = projectIdOf(d);
  const { requestId } = d;
  if (typeof requestId !== 'string' || !UUID_V4.test(requestId)) throw invalid({ field: 'requestId', code: 'shape' });
  for (const k of FLAG_KEYS) if (d[k] !== undefined && typeof d[k] !== 'boolean') throw invalid({ field: k, code: 'shape' });
  return {
    projectId,
    requestId: requestId.toLowerCase(),
    regenerate: d.regenerate === true,
    replaceCopy: d.replaceCopy === true,
    confirmReplace: d.confirmReplace === true,
  };
}

/** 生成の前提（callable と worker で同じ読み方）。満たさなければ reason */
export interface DesignBasisRead {
  reqRevision: number;
  approvalId: string;
  sitemapRevision: number;
  sitemapContentHash: string;
  /** 承認の写し（proposal・answers）と承認済みサイトマップの改善後 */
  proposal: unknown;
  hearing: unknown;
  sitemapAfter: unknown;
  /** 承認の記録の actorName（既知名の出所。AI へは送らない。AI_SEND_REDACTION_POLICY.md §5 U-2） */
  actorName: unknown;
}

/**
 * 案件の要約から、要件定義書の承認の写しとサイトマップの版を TX で読み、前提を確かめる（sitemapRequest・submitDesign と同じ判定）。
 * expect があれば job の値と同じであること（worker の fencing）
 */
export async function readDesignBasis(
  tx: Transaction, db: Firestore, projectId: string, p: DesignProject,
  expect?: { reqRevision: unknown; approvalId: unknown; sitemapRevision: unknown; sitemapContentHash: unknown },
): Promise<DesignBasisRead | DesignCopyReason> {
  const reqOk = approvedRequirements(p);
  if (!reqOk) return 'req-not-approved';
  const smOk = approvedSitemap(p);
  if (!smOk) return 'sitemap-not-approved';
  if (expect && (expect.reqRevision !== reqOk.revision || expect.approvalId !== reqOk.approvalId)) return 'req-not-approved';
  if (expect && (expect.sitemapRevision !== smOk.revision || expect.sitemapContentHash !== smOk.contentHash)) return 'sitemap-version-mismatch';
  const [aprSnap, smvSnap] = await Promise.all([tx.get(approvalRef(db, projectId, reqOk.approvalId)), tx.get(sitemapVersionRef(db, projectId, smOk.revision))]);
  const apr = aprSnap.data();
  if (!aprSnap.exists || !apr || apr.kind !== 'requirements' || apr.action !== 'approve' || apr.revision !== reqOk.revision) return 'req-not-approved';
  const smv = smvSnap.data();
  if (!smvSnap.exists || !smv || smv.contentHash !== smOk.contentHash || !isObj(smv.after) || sitemapContentHashOf(smv) !== smOk.contentHash) {
    return 'sitemap-version-mismatch';
  }
  return {
    reqRevision: reqOk.revision, approvalId: reqOk.approvalId, sitemapRevision: smOk.revision, sitemapContentHash: smOk.contentHash,
    proposal: apr.proposal, hearing: isObj(apr.answers) ? apr.answers : {}, sitemapAfter: smv.after, actorName: apr.actorName,
  };
}

/**
 * 送るデータ（payload）・規則の文言・欄の形を、読んだ記録から組む（callable の inputHash と worker の送信で同じ関数）。
 * nameMatcher は designNameMatcher の値（既知名マスク後の payload から inputHash を取る）
 */
export function designInputOf(projectId: string, p: DesignProject, basis: DesignBasisRead, designAnswers: unknown, nameMatcher: NameMatcher): { payload: DesignPayload; rule: DesignCopy; slots: DesignSlots } {
  return buildDesignPayload({ projectId, project: p, proposal: basis.proposal, hearing: basis.hearing, designAnswers, sitemapAfter: basis.sitemapAfter, nameMatcher });
}

/** デザインの経路の既知名（案件・承認の actorName から。名前はログに出さない） */
export const designNameMatcher = (db: Firestore, projectId: string, p: DesignProject, basis: DesignBasisRead) =>
  knownNameMatcher(db, projectId, p, { actorName: basis.actorName });

export const designInputHash = (payload: DesignPayload) => sha256Hex(canonicalJson(payload));

export async function handleRequestDesignCopy(req: { auth?: AuthLike | null; data: unknown }, deps: DesignRequestDeps): Promise<DesignRequestOutput> {
  const started = deps.now();
  const flags = deps.flags();
  if (flags.mode === 'off') throw designCopyPrecondition('ai-disabled');
  const input = parseDesignRequestInput(req.data);
  const caller = await resolveCaller(deps.db, req.auth);
  const email = req.auth ? tokenEmail(req.auth) : '';
  const log = (level: 'info' | 'warn' | 'error', status: string, extra: Record<string, unknown> = {}) =>
    deps.log[level]('ai.design.request', {
      event: 'ai.design.request', status, projectId: input.projectId, requestId: input.requestId, uid: caller.uid, durationMs: deps.now() - started, ...extra,
    });
  if (!generationAllowed(flags, caller.role, input.projectId)) {
    log('info', 'rejected', { errorCode: 'failed-precondition', reason: 'ai-disabled' });
    throw designCopyPrecondition('ai-disabled');
  }
  const db = deps.db;
  const pid = input.projectId;
  const aiRef = designAiDraftRef(db, pid);
  const cfgHash = await deps.configHash();

  let outcome: DesignRequestOutput;
  try {
    outcome = await db.runTransaction(async (tx) => {
      const now = deps.now();
      const day = jstDay(now);
      const uRef = usageRef(db, day);
      // ① 読む（transaction の読みは書きより先。承認の写し・サイトマップの版は案件の値が要るので 2 段目）
      const [pSnap, accSnap, iSnap, rSnap, aSnap, uSnap] = await Promise.all([
        tx.get(projectRef(db, pid)), tx.get(accountRef(db, caller.uid)), tx.get(internalRef(db, pid)), tx.get(requirementsRef(db, pid)),
        tx.get(aiRef), tx.get(uRef),
      ]);
      // ② 認可と archived（TX で読んだ案件・accounts に当てる。admin か担当の開発者・有効・同じ役割とメール）
      const { p, actor } = assertDesignEditor(caller, email, pSnap, accSnap);
      const ai = aSnap.data() as Record<string, unknown> | undefined;
      const job = isObj(ai?.job) ? ai.job : {};
      // ③ 同じ requestId は状態を返すだけ（予約し直さない・積み直さない）
      if (job.requestId === input.requestId) {
        return { state: jobRunning(job, now) ? 'running' : 'reused', requestId: input.requestId } as const;
      }
      // ④ 前提（要件定義書 approved・サイトマップ approved と版の一致・デザイン none/draft・実行中でない・A がそろう）
      const st = summaryStatus(p);
      const basis = await readDesignBasis(tx, db, pid, p);
      if (typeof basis === 'string') throw designCopyPrecondition(basis);
      if (st !== 'none' && st !== 'draft') throw designCopyPrecondition('state');
      if (jobRunning(job, now)) throw designCopyPrecondition('job-running');
      const r = rSnap.exists ? (rSnap.data() ?? {}) : {};
      const answers = isObj(r.answers) ? r.answers : {};
      const missing = designAMissing(answers as Record<string, AnswerValue>);
      if (missing.length > 0) throw designCopyPrecondition('design-req-incomplete', missing.length);
      const answersSeq = rSnap.exists && typeof r.editSeq === 'number' && Number.isSafeInteger(r.editSeq) ? r.editSeq : 0;
      // ⑤ 同じ入力（除去後の payload のハッシュ）・同じ設定で、作り直しの指定がない → 上限に数えず reused
      const known = await designNameMatcher(db, pid, p, basis);
      if (reportKnownNames(known, log)) throw new HttpsError('unavailable', NAMES_UNAVAILABLE, { reason: NAMES_UNAVAILABLE });
      const { payload } = designInputOf(pid, p, basis, answers, known.matcher);
      const inputHash = await designInputHash(payload);
      // 反映済み（applied）で、design/internal の basis が今の前提と同じときだけ（回答を戻して editSeq だけ進んだ・kept だった、では使い回さない。CX-B2）
      const internal = iSnap.exists ? (iSnap.data() ?? {}) : {};
      const internalFresh = isObj(internal.aiCopy) && sameDesignBasis(internal.basis, {
        sitemapRevision: basis.sitemapRevision, sitemapContentHash: basis.sitemapContentHash, reqRevision: basis.reqRevision, answersSeq,
      });
      if (!input.regenerate && ai?.state === 'ready' && isObj(ai.generated) && ai.generated.applied === true && internalFresh
        && ai.inputHash === inputHash && ai.configHash === cfgHash) {
        return { state: 'reused', requestId: input.requestId } as const;
      }
      // ⑥ 作業中の AI 文言があるなら、入れ替える指定と確認の両方が要る（最後の TX でだけ入れ替える）
      const hasCopy = iSnap.exists && isObj(iSnap.data()?.aiCopy);
      if (hasCopy) {
        if (!input.replaceCopy) throw designCopyPrecondition('copy-exists');
        if (!input.confirmReplace) throw designCopyPrecondition('confirm-replace-required');
      }
      // ⑦ 上限（ここで初めて加算。案件の枠は aiDrafts/design.quota、利用者の鍵は design:{day}:{uid}、全体は共用）
      const next = reserve(currentDraftQuota(ai?.quota, day), readUsage(uSnap.data()), caller.uid, 'design');
      // ⑧ job（worker が開始時と書き込み時に照合する値を一緒に置く。UF2 notes 5）
      const ts = Timestamp.fromMillis(now);
      const newJob = {
        state: 'running',
        requestId: input.requestId,
        by: caller.uid,
        role: actor.role,
        startedAt: ts,
        leaseUntil: Timestamp.fromMillis(now + AI_LEASE.requestSeconds * 1000),
        quotaDay: day,
        regenerate: input.regenerate,
        replaceCopy: hasCopy,
        reqRevision: basis.reqRevision,
        approvalId: basis.approvalId,
        sitemapRevision: basis.sitemapRevision,
        sitemapContentHash: basis.sitemapContentHash,
        answersSeq,
      };
      const base = ai ? {} : { schemaVersion: 1, state: 'failed' };
      tx.set(aiRef, { ...base, job: newJob, quota: next.quota, updatedAt: ts, updatedBy: caller.uid }, { merge: true });
      tx.set(uRef, next.usage, { merge: false });
      return { state: 'queued', requestId: input.requestId } as const;
    });
  } catch (e) {
    if (e instanceof HttpsError) {
      const quota = e.code === 'resource-exhausted';
      log(quota ? 'warn' : 'info', 'rejected', { errorCode: e.code, ...failureFields(e), ...(quota ? { reason: e.message } : {}) });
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
    await deps.enqueue({ projectId: pid, requestId: input.requestId });
  } catch (e) {
    const code = errorCodeOf(e);
    if (code === 'functions/task-already-exists') {
      log('warn', 'enqueue_duplicate', { errorCode: code });
      return outcome;
    }
    await releaseReservation(db, aiRef, input.requestId, deps.now, caller.uid, undefined, 'design').catch((re) =>
      log('error', 'refund_failed', { errorCode: errorCodeOf(re) }));
    log('error', 'enqueue_failed', { errorCode: code });
    throw new HttpsError('unavailable', 'could not start');
  }
  log('info', 'enqueued');
  return outcome;
}
