/**
 * setQualityNa（onCall。QUALITY_CHECKLIST_V1 §2.2）。品質チェックの項目を「対象外」にする／外す（アフロ側だけ）。
 * 入力 {projectId, checklistVersion, itemIds (1〜QUALITY_OPS_MAX), na, note?} → {changed, editSeq, done, total}
 * - na:true は note（理由 1〜200 字）必須、na:false は note 不可。uid・名前・時刻はサーバーが決める（入力に持てない）
 * - 認可は admin・担当の開発者（お客様・担当外・協力会社・archived は不可）。build approved 前・完了後は拒否
 * - 付けても afro・client の印は消さない。0 件の変更は書かずに INFO ログ（status:'noop'）。理由の本文はログに出さない
 * - na.at は ISO 文字列（checksHash の canon が ISO 以外の at を拒否する）
 */
import { Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { errorCodeOf } from '../ai/log';
import { QUALITY_OPS_MAX, resolveChecklist as registryResolve, validateItemIds } from '../shared/quality/registry';
import {
  accountRef, assertDesignEditor, buildApproved, designRefinePending, failureFields, invalid, noteOf, precondition, projectIdOf, projectRef, strictInput, tokenEmail,
  type StageProject,
} from '../build/common';
import { applyNa, doneCount, type Items } from './core';
import { currentRef, type QualityDeps } from './check';

export interface SetQualityNaInput { projectId: string; checklistVersion: number; itemIds: string[]; na: boolean; note?: string }
export interface SetQualityNaOutput { changed: number; editSeq: number; done: number; total: number }

const ITEM_ID_RE = /^[A-Za-z0-9_.-]{1,64}$/;
/** 対象外の理由に入れない文字: LRM・RLM・ALM・行／段落区切り（noteOf の向き制御に加える。この経路だけ） */
const NA_REASON_FORBIDDEN = /[\u200E\u200F\u061C\u2028\u2029]/;

export function parseSetQualityNa(data: unknown): SetQualityNaInput {
  const d = strictInput(data, ['projectId', 'checklistVersion', 'itemIds', 'na', 'note'], ['projectId', 'checklistVersion', 'itemIds', 'na']);
  const projectId = projectIdOf(d);
  const v = d.checklistVersion;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 1000) throw invalid({ field: 'checklistVersion', code: 'shape' });
  if (!Array.isArray(d.itemIds) || d.itemIds.length < 1 || d.itemIds.length > QUALITY_OPS_MAX) throw invalid({ field: 'itemIds', code: 'shape' });
  const itemIds = d.itemIds.map((x: unknown) => {
    if (typeof x !== 'string' || !ITEM_ID_RE.test(x)) throw invalid({ field: 'itemId', code: 'shape' });
    return x;
  });
  if (typeof d.na !== 'boolean') throw invalid({ field: 'na', code: 'shape' });
  const out: SetQualityNaInput = { projectId, checklistVersion: v, itemIds, na: d.na };
  if (d.na) {
    out.note = noteOf(d);
    if (NA_REASON_FORBIDDEN.test(out.note)) throw invalid({ field: 'note', code: 'shape' });
  }
  else if (d.note !== undefined) throw invalid({ field: 'note', code: 'shape' });
  return out;
}

export async function handleSetQualityNa(req: { auth?: AuthLike | null; data: unknown }, deps: QualityDeps): Promise<SetQualityNaOutput> {
  const started = deps.now();
  if (!req.auth) throw new HttpsError('unauthenticated', 'sign-in required');
  const base = { event: 'quality.na' };
  let input: SetQualityNaInput;
  try {
    input = parseSetQualityNa(req.data);
  } catch (e) {
    deps.log.info('quality.na', { ...base, status: 'rejected', uid: req.auth.uid, errorCode: (e as HttpsError).code, ...failureFields(e) });
    throw e;
  }
  const { projectId } = input;
  const resolve = deps.resolveChecklist ?? registryResolve;
  const caller = await resolveCaller(deps.db, req.auth);
  const email = tokenEmail(req.auth);
  const db = deps.db;
  try {
    const out = await db.runTransaction(async (tx): Promise<SetQualityNaOutput & { noop: boolean }> => {
      const [pSnap, accSnap, curSnap] = await Promise.all([tx.get(projectRef(db, projectId)), tx.get(accountRef(db, caller.uid)), tx.get(currentRef(db, projectId))]);
      const { p, actor } = assertDesignEditor(caller, email, pSnap, accSnap);
      const project = p as StageProject;
      if (!buildApproved(project)) throw precondition('build-not-approved');
      if (designRefinePending(project)) throw precondition('design-refine-pending'); // 依頼中の再承認が済むまで対象外の設定もできない（P-17）
      const q = project.quality ?? {};
      if (q.status === 'completed') throw precondition('completed');

      const r = resolve(input.checklistVersion);
      if (!r.ok) throw precondition('checklist-missing');
      const cl = r.checklist;
      const cur = curSnap.exists ? curSnap.data() : undefined;
      if (cur && (cur.checklistVersion !== cl.version || cur.checklistHash !== cl.hash)) throw precondition('checklist-mismatch');
      // 重複は除いてから数える（changed が過大にならない）
      // quality/current が無くても、案件に固定された版と違う版は受けない
      if (!cur && typeof q.checklistVersion === 'number' && q.checklistVersion !== cl.version) throw precondition('checklist-mismatch');
      const ids = [...new Set(input.itemIds)];
      if (!validateItemIds(cl, ids).ok) throw invalid({ field: 'itemId', code: 'unknown' });

      const items: Items = (cur?.items ?? {}) as Items;
      const at = new Date(deps.now()).toISOString();
      const next = input.na
        ? applyNa(items, ids, { na: true, reason: input.note as string, uid: actor.uid, name: actor.name, at })
        : applyNa(items, ids, { na: false });
      const editSeq = typeof cur?.editSeq === 'number' ? cur.editSeq : 0;
      const done = doneCount(next, cl.itemIds);
      const changed = ids.filter((k) => JSON.stringify(next[k] ?? null) !== JSON.stringify(items[k] ?? null)).length;
      const total = cl.itemIds.length;
      if (changed === 0) return { changed: 0, editSeq, done, total, noop: true };

      tx.set(currentRef(db, projectId), {
        schemaVersion: 1, checklistVersion: cl.version, checklistHash: cl.hash, items: next, editSeq: editSeq + 1, updatedAt: Timestamp.fromMillis(deps.now()),
      });
      const fields: Record<string, unknown> = { 'quality.done': done };
      if (q.status === undefined) Object.assign(fields, { 'quality.status': 'draft', 'quality.checklistVersion': cl.version, 'quality.total': total });
      tx.update(pSnap.ref, fields);
      return { changed, editSeq: editSeq + 1, done, total, noop: false };
    });
    deps.log.info('quality.na', {
      ...base, status: out.noop ? 'noop' : 'ok', projectId, uid: caller.uid, na: input.na, changed: out.changed, durationMs: deps.now() - started,
    });
    return { changed: out.changed, editSeq: out.editSeq, done: out.done, total: out.total };
  } catch (raw) {
    const known = raw instanceof HttpsError;
    deps.log[known ? 'info' : 'error']('quality.na', {
      ...base, status: 'rejected', projectId, uid: caller.uid, errorCode: known ? raw.code : errorCodeOf(raw), ...failureFields(raw), durationMs: deps.now() - started,
    });
    if (known) throw raw;
    throw new HttpsError('internal', 'could not set na');
  }
}
