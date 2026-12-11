/**
 * スタジオ AI の callable 本体（DATA §5・§6.2・§9・§11、THREAT T-01〜T-03・T-10・T-13、IMPL_PLAN §2 U3・§7 H1）。Secret を持たない・外部（Stitch・Anthropic・サイト）を呼ばない。
 * - 失敗は HttpsError。ドメインの理由は details.reason（StudioAiReason）。入力の値・例外の文言を入れない
 * - 認可は resolveCaller（TX の外）＋ TX の中で読んだ accounts・project（assertActiveAccount）
 * - 開始: 外部へ出る前（worker）に、管理者 uid×時の回数（10）と案件ごとの同時 1 ページ（lock）を同じ TX で数える
 */
import { createHash } from 'node:crypto';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { errorCodeOf, type AiLogger } from '../ai/log';
import { presentHourKey, presentMonthKey, presentUsagePath } from '../ai/shared/presentContract';
import { sha256Hex } from '../ai/shared/answersHash';
import {
  STUDIO_AI_COLLECTIONS as C, STUDIO_AI_PROJECT_COLLECTIONS, STUDIO_AI_REQUEST_ID_RE, STUDIO_CAPS, studioTaskKey,
  type PurgeStudioAiProjectOutput, type ResetStudioAiStyleOutput, type SaveStudioAiTargetsOutput, type StartStudioAiRunOutput, type StudioAiReason,
  type StudioAiStatusOutput, type StudioAiTaskPayload, type DeleteStudioAiPageOutput,
} from '../ai/shared/studioAiContract';
import { isStudioAiPageKey, studioNodeHash, studioTargetOn } from '../ai/shared/studioAiPage';
import { STUDIO_AI_VARIANT_IDS, type StudioAiVariantId } from '../ai/shared/studioAiVariants';
import { assertActiveAccount, approvedRequirements, approvedSitemap, accountRef, projectRef, sitemapVersionRef, tokenEmail, type DesignProject } from '../design/common';
import { projectIdOf, seqOf, strictInput, invalid } from '../sitemap/common';
import { chargeOpenInTx, createFirestoreLedger, type PresentCostParamsResult } from '../present/cost';
import { studioAiEnabled, type StudioAiFlags } from './flags';
import { studioBook, studioRunPath, studioUsagePath } from './ledger';

export interface StudioTaskQueue { enqueue(payload: StudioAiTaskPayload): Promise<'enqueued' | 'exists'> }
export interface StudioDeps {
  db: Firestore; now: () => number; log: AiLogger;
  flags: () => StudioAiFlags;
  cost: () => PresentCostParamsResult;
  tasks: StudioTaskQueue;
}

const denied = () => new HttpsError('permission-denied', 'not allowed');
export const precondition = (reason: StudioAiReason) => new HttpsError('failed-precondition', reason, { reason });
const exhausted = (reason: StudioAiReason) => new HttpsError('resource-exhausted', reason, { reason });
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const pageRef = (db: Firestore, pid: string, k: string) => db.doc(`projects/${pid}/${C.pages}/${k}`);
const metaRef = (db: Firestore, pid: string, id: 'targets' | 'style' | 'lock') => db.doc(`projects/${pid}/${C.meta}/${id}`);
const RUNNING = ['queued', 'brief', 'variants'] as const;

/** 呼び出し者（TX の外）。未ログインは unauthenticated（resolveCaller）。guarded は想定外の例外を internal にする */
async function guarded<T>(deps: StudioDeps, op: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof HttpsError) {
      deps.log.info('studio.call.rejected', { event: 'studio.call', op, code: e.code, reason: (e.details as { reason?: unknown } | undefined)?.reason ?? null });
      throw e;
    }
    deps.log.error('studio.call.error', { event: 'studio.call', op, errorCode: errorCodeOf(e) });
    throw new HttpsError('internal', 'internal');
  }
}

/** 案件・アカウントを TX で読み、有効なアカウント（役割一致）と案件を返す。案件が無い＝denied（他案件・存在しない案件を区別しない） */
async function readActor(tx: FirebaseFirestore.Transaction, deps: StudioDeps, pid: string, uid: string, role: 'admin' | 'developer' | 'client' | 'none', email: string) {
  const [pSnap, aSnap] = await Promise.all([tx.get(projectRef(deps.db, pid)), tx.get(accountRef(deps.db, uid))]);
  if (!pSnap.exists) throw denied();
  assertActiveAccount({ uid, role }, email, aSnap);
  return { p: pSnap.data() as DesignProject, acc: aSnap.data() as Record<string, unknown> };
}
const isMember = (p: DesignProject, uid: string) => Array.isArray(p.memberUids) && p.memberUids.includes(uid);

/* ---------------- getStudioAiStatus ---------------- */

export function handleGetStatus(req: { auth?: AuthLike | null; data: unknown }, deps: StudioDeps): Promise<StudioAiStatusOutput> {
  return guarded(deps, 'status', async () => {
    const pid = projectIdOf(strictInput(req.data, ['projectId'], ['projectId']));
    const caller = await resolveCaller(deps.db, req.auth);
    const email = tokenEmail(req.auth ?? {});
    const r = await deps.db.runTransaction(async (tx) => {
      const { p, acc } = await readActor(tx, deps, pid, caller.uid, caller.role, email);
      if (caller.role !== 'admin' && !(caller.role === 'developer' && isMember(p, caller.uid))) throw denied();
      return { p, internal: caller.role === 'admin' || acc.affiliation === 'internal' };
    });
    const enabled = studioAiEnabled(deps.flags(), pid);
    const live = r.p.archived !== true;
    const admin = caller.role === 'admin';
    const out: StudioAiStatusOutput = { enabled, canGenerate: enabled && admin && live, canEditTargets: enabled && r.internal && live, monthJpy: null, stitch: null };
    if (enabled && admin) {
      const month = presentMonthKey(deps.now());
      const [u, bp, pu] = await Promise.all([deps.db.doc(studioUsagePath(month)).get(), deps.db.doc(`${studioUsagePath(month)}/byProject/${pid}`).get(), deps.db.doc(presentUsagePath(month)).get()]);
      out.monthJpy = num(bp.data()?.spentJpy) + num(bp.data()?.reservedJpy);
      out.stitch = { month, total: num(pu.data()?.stitchUnits), studio: num(u.data()?.stitchUnits), ceiling: STUDIO_CAPS.stitchMonthUnits };
    }
    return out;
  });
}

/* ---------------- saveStudioAiTargets（A1: サイトマップに触れない。admin と社内の担当開発者） ---------------- */

export function handleSaveTargets(req: { auth?: AuthLike | null; data: unknown }, deps: StudioDeps): Promise<SaveStudioAiTargetsOutput> {
  return guarded(deps, 'targets', async () => {
    const d = strictInput(req.data, ['projectId', 'expectSeq', 'changes'], ['projectId', 'expectSeq', 'changes']);
    const pid = projectIdOf(d);
    const expectSeq = seqOf(d, 'expectSeq');
    const raw = d.changes;
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > STUDIO_CAPS.maxChanges) throw invalid({ field: 'changes', code: 'shape' });
    const seen = new Set<string>();
    const changes = raw.map((c) => {
      const o = obj(c);
      if (Object.keys(o).some((k) => k !== 'pageKey' && k !== 'on') || !isStudioAiPageKey(o.pageKey) || seen.has(o.pageKey) || (o.on !== null && typeof o.on !== 'boolean')) throw invalid({ field: 'changes', code: 'shape' });
      seen.add(o.pageKey);
      return { pageKey: o.pageKey, on: o.on as boolean | null };
    });
    const caller = await resolveCaller(deps.db, req.auth);
    const email = tokenEmail(req.auth ?? {});
    if (caller.role !== 'admin' && caller.role !== 'developer') throw denied();
    if (!studioAiEnabled(deps.flags(), pid)) throw precondition('feature-disabled');
    const now = deps.now();
    const seq = await deps.db.runTransaction(async (tx) => {
      const { p, acc } = await readActor(tx, deps, pid, caller.uid, caller.role, email);
      // 協力会社（affiliation が internal でない開発者）は不可。担当外の開発者も不可
      if (caller.role === 'developer' && !(isMember(p, caller.uid) && acc.affiliation === 'internal')) throw denied();
      if (p.archived === true) throw precondition('archived');
      const tRef = metaRef(deps.db, pid, 'targets');
      const cur = (await tx.get(tRef)).data() ?? {};
      const curSeq = num(cur.seq);
      if (curSeq !== expectSeq) throw new HttpsError('aborted', 'conflict', { reason: 'conflict' });
      const overrides = { ...obj(cur.overrides) };
      for (const c of changes) { if (c.on === null) delete overrides[c.pageKey]; else overrides[c.pageKey] = c.on; }
      if (Object.keys(overrides).length > STUDIO_CAPS.maxChanges) throw invalid({ field: 'changes', code: 'too_many' });
      const next = curSeq + 1;
      tx.set(tRef, { schemaVersion: 1, overrides, seq: next, sitemapRevisionSeen: approvedSitemap(p)?.revision ?? null, updatedAt: now, updatedBy: caller.uid });
      for (const c of changes) tx.set(deps.db.collection(`projects/${pid}/${C.targetLog}`).doc(), { pageKey: c.pageKey, on: c.on, by: caller.uid, at: now, seq: next });
      return next;
    });
    deps.log.info('studio.targets', { event: 'studio.targets', pid, changes: changes.length, seq });
    return { seq };
  });
}

/* ---------------- startStudioAiRun（admin だけ） ---------------- */

export const studioRunIdFor = (pid: string, pageKey: string, requestId: string): string => createHash('sha256').update(`${pid}|${pageKey}|${requestId}`).digest('base64url').slice(0, 22);
const sha = (s: string) => sha256Hex(s);

export function handleStartRun(req: { auth?: AuthLike | null; data: unknown }, deps: StudioDeps): Promise<StartStudioAiRunOutput> {
  return guarded(deps, 'start', async () => {
    const d = strictInput(req.data, ['projectId', 'pageKey', 'requestId', 'scope', 'expect'], ['projectId', 'pageKey', 'requestId', 'scope', 'expect']);
    const pid = projectIdOf(d);
    const e = obj(d.expect);
    if (!isStudioAiPageKey(d.pageKey) || typeof d.requestId !== 'string' || !STUDIO_AI_REQUEST_ID_RE.test(d.requestId) || (d.scope !== 'all' && d.scope !== 'failed')
      || Object.keys(e).some((k) => k !== 'sitemapRevision' && k !== 'styleVersion') || !Number.isSafeInteger(e.sitemapRevision) || !(e.styleVersion === null || Number.isSafeInteger(e.styleVersion))) throw invalid({ field: 'input', code: 'shape' });
    const pageKey = d.pageKey; const requestId = d.requestId; const scope = d.scope;
    const expect = { sitemapRevision: e.sitemapRevision as number, styleVersion: e.styleVersion as number | null };
    // 認可（T-01）: 管理者の token の役割。担当開発者（社内・協力会社）・お客様・無効・未ログインは何も読まず拒否。外部呼び出しの前
    const caller = await resolveCaller(deps.db, req.auth);
    if (caller.role !== 'admin') throw denied();
    const email = tokenEmail(req.auth ?? {});
    if (!studioAiEnabled(deps.flags(), pid)) throw precondition('feature-disabled');
    const now = deps.now();
    const runId = studioRunIdFor(pid, pageKey, requestId);
    const t0 = now;
    const month = presentMonthKey(t0);
    const hourKey = presentHourKey(t0, caller.uid);
    const book = studioBook(pid);
    const out = await deps.db.runTransaction(async (tx): Promise<StartStudioAiRunOutput & { prevStatus?: string | null; fresh: boolean }> => {
      const { p } = await readActor(tx, deps, pid, caller.uid, 'admin', email);
      if (p.archived === true) throw precondition('archived');
      const rRef = deps.db.doc(studioRunPath(pid, runId));
      const [runSnap, tSnap, lSnap, pgSnap, stSnap, uSnap, puSnap, rqSnap] = await Promise.all([
        tx.get(rRef), tx.get(metaRef(deps.db, pid, 'targets')), tx.get(metaRef(deps.db, pid, 'lock')), tx.get(pageRef(deps.db, pid, pageKey)),
        tx.get(metaRef(deps.db, pid, 'style')), tx.get(deps.db.doc(studioUsagePath(month))), tx.get(deps.db.doc(presentUsagePath(month))),
        tx.get(deps.db.doc(`projects/${pid}/design/requirements`)),
      ]);
      if (runSnap.exists) {
        if (runSnap.data()?.by !== caller.uid) throw invalid({ field: 'requestId', code: 'shape' });
        return { runId, reused: true, variants: (runSnap.data()?.variants ?? []) as StudioAiVariantId[], fresh: false };
      }
      const sm = approvedSitemap(p);
      if (!sm) throw precondition('sitemap-not-approved');
      const vSnap = await tx.get(sitemapVersionRef(deps.db, pid, sm.revision));
      const nodes = (vSnap.data()?.after as { nodes?: { id: string; data?: { kind?: unknown } }[]; edges?: { source: string; target: string }[] } | undefined);
      const node = nodes?.nodes?.find((n) => n.id === pageKey);
      if (!vSnap.exists || !node) throw precondition(vSnap.exists ? 'page-not-found' : 'sitemap-not-approved');
      if (!studioTargetOn(node.data?.kind, pageKey, obj(tSnap.data()).overrides)) throw precondition('page-not-target');
      const lock = lSnap.data() ?? {};
      const lockLive = typeof lock.activeRunId === 'string' && num(lock.lockUntil) > t0;
      if (lockLive) throw precondition(lock.activePageKey === pageKey ? 'page-running' : 'project-busy');
      const styleVersion = stSnap.exists ? num(stSnap.data()?.version) : null;
      const basis = {
        sitemapRevision: sm.revision, sitemapContentHash: sm.contentHash, nodeHash: await studioNodeHash(vSnap.data()?.after as never, pageKey),
        reqRevision: approvedRequirements(p)?.revision ?? null, answersSeq: num(rqSnap.data()?.editSeq), styleVersion,
      };
      if (expect.sitemapRevision !== sm.revision || expect.styleVersion !== styleVersion) throw precondition('basis-changed');
      const pg = pgSnap.data();
      let variants: StudioAiVariantId[] = [...STUDIO_AI_VARIANT_IDS];
      if (scope === 'failed') {
        const b = obj(pg?.basis);
        if (!pg || ['nodeHash', 'reqRevision', 'answersSeq', 'styleVersion'].some((k) => b[k] !== (basis as Record<string, unknown>)[k])) throw precondition('basis-changed');
        variants = variants.filter((v) => obj(obj(pg.variants)[v]).last === 'failed' || obj(obj(pg.variants)[v]).cur == null);
        if (variants.length === 0) throw invalid({ field: 'scope', code: 'nothing-to-retry' });
      }
      // 回数制限（T-10・C-10b）: 取得・送信の前に数える。1 時間 10 回（管理者 uid ごと）
      if (num(obj(uSnap.data()?.startsByUidHour)[hourKey]) >= STUDIO_CAPS.startsPerHour) throw exhausted('rate-limited');
      if (!deps.cost().ok) throw precondition('cost-params-invalid');
      // Stitch の月の天井（present と共有 300）。1 案あたり最低 1 単位。予約は worker が呼び出しごとに同じ天井で行う
      if (num(puSnap.data()?.stitchUnits) + variants.length > book.caps.stitchMonthUnits) throw exhausted('cap-stitch-month');
      // lease 切れの前の run が lock に残っていれば閉じる（open の予約は最悪値で計上）
      const staleId = typeof lock.activeRunId === 'string' ? lock.activeRunId : null;
      if (staleId && /^[A-Za-z0-9_-]{1,64}$/.test(staleId)) {
        const sRef = deps.db.doc(studioRunPath(pid, staleId));
        const staleExists = (await tx.get(sRef)).exists;
        await chargeOpenInTx(tx, deps.db, staleId, {}, book);
        if (staleExists) tx.update(sRef, { state: 'failed', errorCode: 'lease-expired' });
        deps.log.warn('studio.lock.stale', { event: 'studio.lock', pid, runId: staleId });
      }
      const runSeq = num(pg?.runSeq) + 1;
      const empty = { cur: null, prev: null, curGen: null, prevGen: null, last: 'failed', errorCode: null, checkStatus: null, leaseUntil: null };
      tx.set(rRef, {
        pid, pageKey, by: caller.uid, requestId, createdAt: t0, gen: runSeq, scope, variants, state: 'queued', errorCode: null, execToken: null, leaseUntil: null,
        v: Object.fromEntries(variants.map((v) => [v, { status: 'queued', attempt: 1, execToken: null, leaseUntil: null, errorCode: null }])),
        basis, styleVersion, spentJpy: 0, reservedJpy: 0, prevPageStatus: typeof pg?.status === 'string' ? pg.status : null,
      });
      tx.set(pageRef(deps.db, pid, pageKey), pg ? { ...pg, status: 'running', runSeq, lastRunId: runId, updatedAt: t0, updatedBy: caller.uid } : {
        schemaVersion: 1, pageKey, status: 'running', runSeq, lastRunId: runId, basis: null,
        variants: Object.fromEntries(STUDIO_AI_VARIANT_IDS.map((v) => [v, { ...empty, last: 'queued' }])), lastRunJpy: 0, updatedAt: t0, updatedBy: caller.uid,
      });
      tx.set(metaRef(deps.db, pid, 'lock'), { activeRunId: runId, activePageKey: pageKey, lockUntil: t0 + STUDIO_CAPS.lockMs });
      tx.set(deps.db.doc(studioUsagePath(month)), { startsByUidHour: { [hourKey]: FieldValue.increment(1) } }, { merge: true });
      return { runId, reused: false, variants, prevStatus: typeof pg?.status === 'string' ? pg.status : null, fresh: true };
    });
    if (!out.fresh) { deps.log.warn('studio.start.reused', { event: 'studio.start', pid, pageKey, runId }); return { runId, reused: true, variants: out.variants }; }
    const payload: StudioAiTaskPayload = { pid, runId, stage: 'brief', variant: '', attempt: 1 };
    try {
      if ((await deps.tasks.enqueue(payload)) === 'exists') deps.log.warn('studio.task.exists', { event: 'studio.task', pid, runId, key: await sha(studioTaskKey(payload)) });
    } catch (err) {
      await failRun(deps, pid, runId, 'unavailable');
      deps.log.error('studio.start.enqueue.failed', { event: 'studio.start', pid, runId, errorCode: errorCodeOf(err) });
      throw precondition('unavailable');
    }
    deps.log.info('studio.start', { event: 'studio.start', pid, pageKey, runId, scope, variants: out.variants.length });
    return { runId, reused: false, variants: out.variants };
  });
}

/** run を failed にして lock を解放し、ページを前の状態へ戻す（投入の失敗・U4 までの worker の仮実装）。open の予約は最悪値で計上 */
export async function failRun(deps: StudioDeps, pid: string, runId: string, errorCode: string): Promise<void> {
  const book = studioBook(pid);
  await deps.db.runTransaction(async (tx) => {
    const rRef = deps.db.doc(studioRunPath(pid, runId));
    const [rSnap, lSnap] = await Promise.all([tx.get(rRef), tx.get(metaRef(deps.db, pid, 'lock'))]);
    const run = rSnap.data();
    const pRef = run ? pageRef(deps.db, pid, String(run.pageKey)) : null;
    const pSnap = pRef ? await tx.get(pRef) : null;
    await chargeOpenInTx(tx, deps.db, runId, {}, book);
    if (!run) return;
    tx.update(rRef, { state: 'failed', errorCode });
    if (lSnap.data()?.activeRunId === runId) tx.set(metaRef(deps.db, pid, 'lock'), { activeRunId: null, activePageKey: null, lockUntil: null });
    if (pRef && pSnap?.exists && pSnap.data()?.lastRunId === runId) tx.update(pRef, { status: run.prevPageStatus ?? 'failed' });
  });
}

/* ---------------- 削除・案の型の作り直し（admin だけ） ---------------- */

async function adminGate(deps: StudioDeps, req: { auth?: AuthLike | null }, pid: string, needFlag: boolean) {
  const caller = await resolveCaller(deps.db, req.auth);
  if (caller.role !== 'admin') throw denied();
  if (needFlag && !studioAiEnabled(deps.flags(), pid)) throw precondition('feature-disabled');
  return { caller, email: tokenEmail(req.auth ?? {}) };
}

export function handleDeletePage(req: { auth?: AuthLike | null; data: unknown }, deps: StudioDeps): Promise<DeleteStudioAiPageOutput> {
  return guarded(deps, 'deletePage', async () => {
    const d = strictInput(req.data, ['projectId', 'pageKey'], ['projectId', 'pageKey']);
    const pid = projectIdOf(d);
    if (!isStudioAiPageKey(d.pageKey)) throw invalid({ field: 'pageKey', code: 'shape' });
    const pageKey = d.pageKey;
    const { caller, email } = await adminGate(deps, req, pid, false);
    const book = studioBook(pid);
    const ledger = createFirestoreLedger(deps.db, { book, logger: deps.log });
    const runRefs = await deps.db.runTransaction(async (tx) => {
      const { p } = await readActor(tx, deps, pid, caller.uid, 'admin', email);
      if (p.archived === true) throw precondition('archived');
      const lRef = metaRef(deps.db, pid, 'lock');
      const [runs, lSnap] = await Promise.all([tx.get(deps.db.collection(`projects/${pid}/${C.runs}`).where('pageKey', '==', pageKey)), tx.get(lRef)]);
      for (const r of runs.docs) tx.update(r.ref, { state: 'deleting' });
      if (lSnap.data()?.activePageKey === pageKey) tx.set(lRef, { activeRunId: null, activePageKey: null, lockUntil: null });
      return runs.docs.map((r) => r.ref);
    });
    // deleting にしたので新しい予約は拒否される。open の予約を最悪値で計上してから消す（返金しない）
    for (const r of runRefs) await ledger.chargeOpen(r.id);
    // 予約（run の下の studioAiReservations）は残す＝run 文書だけ消す（AC-28・T-13）。ページの下（案・本文）は再帰削除
    await deps.db.recursiveDelete(pageRef(deps.db, pid, pageKey));
    for (const r of runRefs) await r.delete();
    deps.log.info('studio.delete.page', { event: 'studio.delete', pid, pageKey, runs: runRefs.length });
    return { runs: runRefs.length };
  });
}

export function handleResetStyle(req: { auth?: AuthLike | null; data: unknown }, deps: StudioDeps): Promise<ResetStudioAiStyleOutput> {
  return guarded(deps, 'resetStyle', async () => {
    const d = strictInput(req.data, ['projectId', 'expectVersion'], ['projectId', 'expectVersion']);
    const pid = projectIdOf(d);
    const expectVersion = seqOf(d, 'expectVersion');
    const { caller, email } = await adminGate(deps, req, pid, true);
    const now = deps.now();
    const version = await deps.db.runTransaction(async (tx) => {
      const { p } = await readActor(tx, deps, pid, caller.uid, 'admin', email);
      if (p.archived === true) throw precondition('archived');
      const [sSnap, lSnap] = await Promise.all([tx.get(metaRef(deps.db, pid, 'style')), tx.get(metaRef(deps.db, pid, 'lock'))]);
      if (typeof lSnap.data()?.activeRunId === 'string' && num(lSnap.data()?.lockUntil) > now) throw precondition('project-busy');
      if (!sSnap.exists) return 0;
      const cur = num(sSnap.data()?.version);
      if (cur !== expectVersion) throw new HttpsError('aborted', 'conflict', { reason: 'conflict' });
      // 版を進め、型の中身は空にする（次の run の brief 段が同じ版で作り直す）。全ページは styleVersion の不一致で stale
      tx.set(metaRef(deps.db, pid, 'style'), { schemaVersion: 1, version: cur + 1, variants: null, source: null, resetAt: now, resetBy: caller.uid });
      return cur + 1;
    });
    deps.log.info('studio.style.reset', { event: 'studio.style', pid, version });
    return { version };
  });
}

export function handlePurgeProject(req: { auth?: AuthLike | null; data: unknown }, deps: StudioDeps): Promise<PurgeStudioAiProjectOutput> {
  return guarded(deps, 'purge', async () => {
    const d = strictInput(req.data, ['projectId', 'confirm'], ['projectId', 'confirm']);
    const pid = projectIdOf(d);
    if (d.confirm !== pid) throw invalid({ field: 'confirm', code: 'shape' });
    const { caller, email } = await adminGate(deps, req, pid, false);
    const book = studioBook(pid);
    const now = deps.now();
    const ledger = createFirestoreLedger(deps.db, { book, logger: deps.log });
    const running = await deps.db.runTransaction(async (tx) => {
      await readActor(tx, deps, pid, caller.uid, 'admin', email);
      const runs = await tx.get(deps.db.collection(`projects/${pid}/${C.runs}`).where('state', 'in', [...RUNNING]));
      for (const r of runs.docs) tx.update(r.ref, { state: 'deleting' });
      // 削除の間に新しい run を始めさせない（lock は最後に消える studioAi の中）
      tx.set(metaRef(deps.db, pid, 'lock'), { activeRunId: 'purging', activePageKey: null, lockUntil: now + 120_000 });
      return runs.docs.map((r) => r.id);
    });
    for (const id of running) await ledger.chargeOpen(id);
    // studioAi（lock を含む）を最後に消す
    for (const c of [...STUDIO_AI_PROJECT_COLLECTIONS].reverse()) await deps.db.recursiveDelete(deps.db.collection(`projects/${pid}/${c}`));
    deps.log.info('studio.purge', { event: 'studio.purge', pid, collections: STUDIO_AI_PROJECT_COLLECTIONS.length });
    return { collections: STUDIO_AI_PROJECT_COLLECTIONS.length };
  });
}

export { createFirestoreLedger };
