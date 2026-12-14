/**
 * checkQuality（onCall。LIVE_STAGES_5_8_DATA §2.2・§2.4・§3.1・§5.2。AC Q06〜Q08・Q10〜Q12・Q14・Q16・NC-3）。
 * 入力 {projectId, checklistVersion, ops:[{itemId, checked}] (1〜QUALITY_OPS_MAX=200)} → {changed, editSeq, done, total}
 * - proxyClient: true は admin だけ（それ以外は permission-denied）。依頼後（requested）だけ。お客様側の印を proxy:true で記録（hash の入力は uid・at だけで変わらない）
 * - 側（afro / client）・uid・名前はサーバーが決める（役割と TX で読んだ accounts）。入力にそれらのキーを持てない（未知キーは invalid-argument）
 * - 登録簿に版が無ければ checklist-missing（依頼も current も作らない）。版は最初の書き込みで固定し、以後は別の版・別の hash を拒否
 * - 認可は TX で読んだ案件・accounts に当てる。build が approved でなければ拒否・完了後は拒否・お客様は依頼後（requested）だけ
 */
import { Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { errorCodeOf } from '../ai/log';
import { QUALITY_OPS_MAX, resolveChecklist as registryResolve, validateItemIds, type ResolveChecklist } from '../shared/quality/registry';
import {
  accountRef, assertDesignEditor, assertProxyAdmin, assertProjectClient, buildApproved, designRefinePending, failureFields, invalid, precondition, projectIdOf, projectRef, strictInput,
  tokenEmail, type StageDeps, type StageProject,
} from '../build/common';
import { applyOps, doneCount, sideOfRole, type CheckOp, type Items } from './core';

export interface QualityDeps extends StageDeps {
  /** 版の解決（本番は shared/quality/registry の登録簿。テストは注入） */
  resolveChecklist?: (version: number) => ResolveChecklist;
}
/** proxyClient: true は admin がお客様側を代理でチェックする（依頼後だけ。印は side=client・proxy:true で記録） */
export interface CheckQualityInput { projectId: string; checklistVersion: number; ops: CheckOp[]; proxyClient?: true }
export interface CheckQualityOutput { changed: number; editSeq: number; done: number; total: number }

export const MAX_OPS = QUALITY_OPS_MAX;
const ITEM_ID_RE = /^[A-Za-z0-9_.-]{1,64}$/;

export const currentRef = (db: StageDeps['db'], pid: string) => db.doc(`projects/${pid}/quality/current`);

export function parseCheckQuality(data: unknown): CheckQualityInput {
  const d = strictInput(data, ['projectId', 'checklistVersion', 'ops', 'proxyClient'], ['projectId', 'checklistVersion', 'ops']);
  const projectId = projectIdOf(d);
  const v = d.checklistVersion;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 1000) throw invalid({ field: 'checklistVersion', code: 'shape' });
  if (!Array.isArray(d.ops) || d.ops.length < 1 || d.ops.length > MAX_OPS) throw invalid({ field: 'ops', code: 'shape' });
  const ops = d.ops.map((o: unknown): CheckOp => {
    const x = strictInput(o, ['itemId', 'checked'], ['itemId', 'checked']);
    if (typeof x.itemId !== 'string' || !ITEM_ID_RE.test(x.itemId)) throw invalid({ field: 'itemId', code: 'shape' });
    if (typeof x.checked !== 'boolean') throw invalid({ field: 'checked', code: 'shape' });
    return { itemId: x.itemId, checked: x.checked };
  });
  if (d.proxyClient !== undefined && d.proxyClient !== true) throw invalid({ field: 'proxyClient', code: 'shape' });
  return { projectId, checklistVersion: v, ops, ...(d.proxyClient === true ? { proxyClient: true as const } : {}) };
}

export async function handleCheckQuality(req: { auth?: AuthLike | null; data: unknown }, deps: QualityDeps): Promise<CheckQualityOutput> {
  const started = deps.now();
  if (!req.auth) throw new HttpsError('unauthenticated', 'sign-in required');
  const base = { event: 'quality.check' };
  let input: CheckQualityInput;
  try {
    input = parseCheckQuality(req.data);
  } catch (e) {
    deps.log.info('quality.check', { ...base, status: 'rejected', uid: req.auth.uid, errorCode: (e as HttpsError).code, ...failureFields(e) });
    throw e;
  }
  const { projectId } = input;
  const resolve = deps.resolveChecklist ?? registryResolve;
  const caller = await resolveCaller(deps.db, req.auth);
  const email = tokenEmail(req.auth);
  const db = deps.db;
  const proxy = input.proxyClient === true;
  const side = proxy ? (caller.role === 'admin' ? 'client' as const : null) : sideOfRole(caller.role);
  try {
    const out = await db.runTransaction(async (tx): Promise<CheckQualityOutput> => {
      const [pSnap, accSnap, curSnap] = await Promise.all([tx.get(projectRef(db, projectId)), tx.get(accountRef(db, caller.uid)), tx.get(currentRef(db, projectId))]);
      if (side === null) throw new HttpsError('permission-denied', 'not allowed');
      const { p, actor } = proxy
        ? assertProxyAdmin(caller, email, pSnap, accSnap)
        : side === 'client'
        ? assertProjectClient(caller, email, projectId, pSnap, accSnap)
        : assertDesignEditor(caller, email, pSnap, accSnap);
      const project = p as StageProject;
      if (!buildApproved(project)) throw precondition('build-not-approved');
      if (designRefinePending(project)) throw precondition('design-refine-pending'); // 依頼中の再承認が済むまで品質チェックは進めない（代理を含む。P-17）
      const q = project.quality ?? {};
      if (q.status === 'completed') throw precondition('completed');
      if ((side === 'client' || proxy) && q.status !== 'requested') throw precondition('not-requested');

      // NC-3: 登録簿に版が無ければ checklist-missing（何も作らない）
      const r = resolve(input.checklistVersion);
      if (!r.ok) throw precondition('checklist-missing');
      const cl = r.checklist;
      const cur = curSnap.exists ? curSnap.data() : undefined;
      // F-3: 版は最初の書き込みで固定
      if (cur && (cur.checklistVersion !== cl.version || cur.checklistHash !== cl.hash)) throw precondition('checklist-mismatch');
      // quality/current が無くても、案件に固定された版と違う版は受けない
      if (!cur && typeof q.checklistVersion === 'number' && q.checklistVersion !== cl.version) throw precondition('checklist-mismatch');
      const ids = input.ops.map((o) => o.itemId);
      if (!validateItemIds(cl, ids).ok) throw invalid({ field: 'itemId', code: 'unknown' });

      const items: Items = (cur?.items ?? {}) as Items;
      const at = new Date(deps.now()).toISOString();
      const next = applyOps(items, input.ops, { side, uid: actor.uid, name: actor.name, at, proxy });
      const editSeq = typeof cur?.editSeq === 'number' ? cur.editSeq : 0;
      const done = doneCount(next, cl.itemIds);
      // 実際に変わった項目の数（既に付いている印を付ける・無い印を外す op は数えない）
      const changed = [...new Set(ids)].filter((k) => JSON.stringify(next[k] ?? null) !== JSON.stringify(items[k] ?? null)).length;
      if (cur && JSON.stringify(next) === JSON.stringify(items)) return { changed: 0, editSeq, done, total: cl.itemIds.length };
      if (!cur && Object.keys(next).length === 0) return { changed: 0, editSeq, done, total: cl.itemIds.length };

      const ts = Timestamp.fromMillis(deps.now());
      tx.set(currentRef(db, projectId), {
        schemaVersion: 1, checklistVersion: cl.version, checklistHash: cl.hash, items: next, editSeq: editSeq + 1, updatedAt: ts,
      });
      const fields: Record<string, unknown> = { 'quality.done': done };
      if (q.status === undefined) Object.assign(fields, { 'quality.status': 'draft', 'quality.checklistVersion': cl.version, 'quality.total': cl.itemIds.length });
      tx.update(pSnap.ref, fields);
      return { changed, editSeq: editSeq + 1, done, total: cl.itemIds.length };
    });
    deps.log.info('quality.check', { ...base, status: 'ok', projectId, uid: caller.uid, side, ...(proxy ? { proxy: true } : {}), changed: out.changed, durationMs: deps.now() - started });
    return out;
  } catch (raw) {
    const known = raw instanceof HttpsError;
    deps.log[known ? 'info' : 'error']('quality.check', {
      ...base, status: 'rejected', projectId, uid: caller.uid, errorCode: known ? raw.code : errorCodeOf(raw), ...failureFields(raw), durationMs: deps.now() - started,
    });
    if (known) throw raw;
    throw new HttpsError('internal', 'could not check');
  }
}

