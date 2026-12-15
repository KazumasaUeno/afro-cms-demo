/**
 * transitionQuality（onCall。LIVE_STAGES_5_8_DATA §2.2・§2.4・§2.5・§3.1・§5.2。AC Q06・Q09〜Q14・ST-14・ST-15）。
 * 入力 {projectId, action: submit|withdraw|complete|proxyComplete, revision, editSeq?, checksHash?, note?} → {status, revision, duplicate?:true}
 * - side・actorRole・proxy・status・done・acceptedAt・prevHash 等は入力に来たら invalid-argument（サーバーが決める）
 * - submit・withdraw＝admin・担当 ／ complete＝お客様本人 ／ proxyComplete＝admin（note 必須）。認可は TX で読んだ案件・accounts に当てる
 * - complete 系は TX の中で quality/current を読み直す: editSeq 不一致 → aborted（押す直前に変わった）→ 全項目が両側済みでなければ incomplete {count}
 *   → 入力の checksHash が項目から再計算した値と違えば aborted。承認記録に checksHash（ST-14）・prevHash／prevId／chainSeq（ST-15 ②）を入れる
 * - 完了と同じ TX で operation（acceptedAt・reviewCount 0・diagnosis.count 0）を作る（運用へ入る。DATA §2.3）
 * - 承認記録は tx.create だけ（追記のみ。既存なら失敗＝上書き不能）。同じ記録が同じ内容で既にあれば成功＋WARN quality.transition.duplicate
 */
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { errorCodeOf } from '../ai/log';
import { operationInitOf, qualityApprovalId } from '../shared/stage58/stage';
import { checksDigest, checksHash as checksHashOf, resolveChecklist as registryResolve } from '../shared/quality/registry';
import {
  accountRef, approvalRef, assertDesignEditor, assertProjectClient, assertProxyAdmin, buildApproved, conflict, designRefinePending, failureFields, invalid, noteOf,
  chainLinkOf, precondition, projectIdOf, projectRef, recordMatches, seqOf, strictInput, STAGE_MAX_REVISION, tokenEmail, type StageProject,
} from '../build/common';
import { currentRef, type QualityDeps } from './check';
import { missingItems, naIdsOf, proxyClientCountOf, type Items } from './core';

export type QualityAction = 'submit' | 'withdraw' | 'complete' | 'proxyComplete';
export interface TransitionQualityInput { projectId: string; action: QualityAction; revision: number; editSeq?: number; checksHash?: string; note?: string }
export interface TransitionQualityOutput { status: 'draft' | 'requested' | 'completed'; revision: number; duplicate?: true }

const ALL_KEYS = ['projectId', 'action', 'revision', 'editSeq', 'checksHash', 'note'];
const KEYS: Readonly<Record<QualityAction, readonly string[]>> = {
  submit: ['projectId', 'action', 'revision'],
  withdraw: ['projectId', 'action', 'revision', 'note'],
  complete: ['projectId', 'action', 'revision', 'editSeq', 'checksHash'],
  proxyComplete: ['projectId', 'action', 'revision', 'editSeq', 'checksHash', 'note'],
};
const ACTIONS = Object.keys(KEYS) as QualityAction[];

export function parseTransitionQuality(data: unknown): TransitionQualityInput {
  const pre = strictInput(data, ALL_KEYS, ['action']);
  const action = pre.action;
  if (typeof action !== 'string' || !ACTIONS.includes(action as QualityAction)) throw invalid({ field: 'action', code: 'shape' });
  const a = action as QualityAction;
  const d = strictInput(data, KEYS[a], KEYS[a]);
  const revision = seqOf(d, 'revision');
  // submit は「見た版」（0 から）。それ以外は今の版（1 以上）。0 を r1 の記録 ID に読み替えない
  if (revision > STAGE_MAX_REVISION || (a !== 'submit' && revision < 1)) throw invalid({ field: 'revision', code: 'shape' });
  const out: TransitionQualityInput = { projectId: projectIdOf(d), action: a, revision };
  if (a === 'complete' || a === 'proxyComplete') {
    out.editSeq = seqOf(d, 'editSeq');
    const h = d.checksHash;
    if (typeof h !== 'string' || h.length < 1 || h.length > 128) throw invalid({ field: 'checksHash', code: 'shape' });
    out.checksHash = h;
  }
  if (a === 'withdraw' || a === 'proxyComplete') out.note = noteOf(d);
  return out;
}

/** 対象外の件数。固定された版の項目 ID だけ数える（naIdsOf と同じ。版に無い ID は数えない） */
const naCountOf = (snap: { exists: boolean; data(): Record<string, unknown> | undefined } | undefined, itemIds: readonly string[]): number => {
  const items = (snap?.exists ? snap.data()?.items : undefined) as Items | undefined;
  return items ? naIdsOf(items, itemIds).length : 0;
};

export async function handleTransitionQuality(req: { auth?: AuthLike | null; data: unknown }, deps: QualityDeps): Promise<TransitionQualityOutput> {
  const started = deps.now();
  if (!req.auth) throw new HttpsError('unauthenticated', 'sign-in required');
  const base = { event: 'quality.transition' };
  let input: TransitionQualityInput;
  try {
    input = parseTransitionQuality(req.data);
  } catch (e) {
    deps.log.info('quality.transition', { ...base, status: 'rejected', uid: req.auth.uid, errorCode: (e as HttpsError).code, ...failureFields(e) });
    throw e;
  }
  const { projectId, action } = input;
  const completing = action === 'complete' || action === 'proxyComplete';
  const resolve = deps.resolveChecklist ?? registryResolve;
  const caller = await resolveCaller(deps.db, req.auth);
  const email = tokenEmail(req.auth);
  const db = deps.db;
  let duplicate = false;
  let naSummary: { naCount: number; total: number } | undefined;
  try {
    const out = await db.runTransaction(async (tx): Promise<TransitionQualityOutput> => {
      duplicate = false;
      naSummary = undefined;
      const [pSnap, accSnap] = await Promise.all([tx.get(projectRef(db, projectId)), tx.get(accountRef(db, caller.uid))]);
      const { p, actor } = action === 'complete'
        ? assertProjectClient(caller, email, projectId, pSnap, accSnap)
        : action === 'proxyComplete'
          ? assertProxyAdmin(caller, email, pSnap, accSnap)
          : assertDesignEditor(caller, email, pSnap, accSnap);
      const project = p as StageProject;
      const q = project.quality ?? {};
      const st = q.status;
      const qRev = typeof q.revision === 'number' ? q.revision : 0;
      const ts = Timestamp.fromMillis(deps.now());
      const result = (status: TransitionQualityOutput['status'], revision: number, dup = false): TransitionQualityOutput => {
        duplicate = dup;
        return { status, revision, ...(dup ? { duplicate: true as const } : {}) };
      };

      const to = action === 'submit' ? 'requested' : completing ? 'completed' : 'draft';
      const from = action === 'submit' ? 'draft' : 'requested';
      const recAction = completing ? 'approve' : action;
      // submit は「見た版 + 1」が新しい版。それ以外は今の版
      const rev = action === 'submit' ? input.revision + 1 : input.revision;
      if (rev > STAGE_MAX_REVISION) throw precondition('revision-limit');
      const id = qualityApprovalId(rev, recAction);
      const recSnap = await tx.get(approvalRef(db, projectId, id));

      if (recSnap.exists) {
        const expected: Record<string, unknown> = {
          kind: 'quality', action: recAction, revision: rev, actorUid: actor.uid,
          ...(action === 'proxyComplete' ? { proxy: true } : {}),
          ...(completing ? { checksHash: input.checksHash } : {}),
        };
        if (st !== to || qRev !== rev || !recordMatches(recSnap.data(), expected)) throw conflict();
        return result(to, rev, true);
      }

      if (st !== from) throw precondition(st === 'completed' ? 'completed' : 'state');
      if (qRev !== (action === 'submit' ? input.revision : rev)) throw conflict();
      if ((action === 'submit' || completing) && !buildApproved(project)) throw precondition('build-not-approved');
      if ((action === 'submit' || completing) && designRefinePending(project)) throw precondition('design-refine-pending'); // 依頼中の再承認が済むまで品質の依頼・完了はしない（P-17）
      if (completing && rev < 1) throw precondition('state');

      // submit・withdraw の記録に対象外の件数を残す（TX の読み取りは書き込みの前に済ませる）
      const naSnap = completing ? undefined : await tx.get(currentRef(db, projectId));
      const pinned = !completing && typeof q.checklistVersion === 'number' ? resolve(q.checklistVersion) : undefined;
      const pinnedIds: readonly string[] = pinned?.ok ? pinned.checklist.itemIds : [];
      const fields: Record<string, unknown> = { 'quality.status': to };
      const record: Record<string, unknown> = {
        schemaVersion: 1, kind: 'quality', action: recAction, revision: rev, side: action === 'complete' ? 'client' : 'afro',
        actorUid: actor.uid, actorName: actor.name, actorEmail: actor.email, at: ts, actorRole: action === 'proxyComplete' ? 'admin' : actor.role,
      };
      if (input.note !== undefined) record.note = input.note;
      if (action === 'proxyComplete') Object.assign(record, { proxy: true });
      let operation: Record<string, unknown> | undefined;

      if (action === 'submit') {
        // 項目の版が固定されている（draft は checkQuality が作る）ことが前提
        if (typeof q.checklistVersion !== 'number' || typeof q.total !== 'number') throw precondition('state');
        Object.assign(fields, { 'quality.revision': rev, 'quality.requestedAt': ts });
        Object.assign(record, { checklistVersion: q.checklistVersion, total: q.total, done: typeof q.done === 'number' ? q.done : 0, naCount: naCountOf(naSnap, pinnedIds) });
      } else if (action === 'withdraw') {
        Object.assign(record, { checklistVersion: q.checklistVersion, total: q.total, done: typeof q.done === 'number' ? q.done : 0, naCount: naCountOf(naSnap, pinnedIds) });
      } else {
        // 完了: 項目を TX の中で読み直す（押す直前に外された・書き換えられた場合を通さない）
        const curSnap = await tx.get(currentRef(db, projectId));
        const cur = curSnap.exists ? curSnap.data() : undefined;
        if (!cur || typeof q.checklistVersion !== 'number') throw precondition('state');
        const r = resolve(q.checklistVersion);
        if (!r.ok) throw precondition('checklist-missing');
        const cl = r.checklist;
        if (cur.checklistVersion !== cl.version || cur.checklistHash !== cl.hash) throw precondition('checklist-mismatch');
        if (cur.editSeq !== input.editSeq) throw conflict();
        const items = (cur.items ?? {}) as Items;
        const missing = missingItems(items, cl.itemIds);
        if (missing.length > 0) throw precondition('incomplete', missing.length);
        // 対象外は承認記録に ID を残す（代理完了でも。理由の本文は写さない。正は quality/current）
        const naIds = naIdsOf(items, cl.itemIds);
        naSummary = { naCount: naIds.length, total: cl.itemIds.length };
        const digest = checksDigest(items, cl.itemIds);
        const hash = checksHashOf({ projectId, revision: rev, checklistVersion: cl.version, checklistHash: cl.hash, items: digest });
        if (hash !== input.checksHash) throw conflict();
        Object.assign(record, { checklistVersion: cl.version, total: cl.itemIds.length, done: cl.itemIds.length, checksHash: hash, naCount: naIds.length, naIds });
        // お客様側の代理の印の件数（本人の完了でも残す。hash の入力には入らないので記録で監査できるようにする。0 件なら置かない）
        const proxyClientCount = proxyClientCountOf(items, cl.itemIds);
        if (proxyClientCount > 0) Object.assign(record, { proxyClientCount });
        Object.assign(fields, {
          'quality.done': cl.itemIds.length, 'quality.completedAt': ts, 'quality.completedBy': actor.uid, 'quality.approvalId': id,
          'quality.completedVia': action === 'proxyComplete' ? 'proxy' : FieldValue.delete(),
        });
        // 納品検収と同じ TX で運用へ入る印を書く（段階の省略。DATA §2.3）
        // acceptedAt は Timestamp で保存する（DATA §2.3）。読む側は operationSummaryOf を通す
        const acceptedAt = ts;
        operation = operationInitOf(acceptedAt);
      }

      const link = await chainLinkOf(tx, db, projectId);
      Object.assign(record, { prevHash: link.prevHash, prevId: link.prevId, chainSeq: link.chainSeq });
      tx.create(approvalRef(db, projectId, id), record);
      tx.update(pSnap.ref, { ...fields, ...(operation ? { operation } : {}), updatedAt: ts, updatedBy: actor.uid });
      return result(to, rev);
    });
    if (duplicate) {
      deps.log.warn('quality.transition.duplicate', { ...base, status: 'duplicate', projectId, action, uid: caller.uid, revision: out.revision, durationMs: deps.now() - started });
    } else {
      // 対象外を含む完了は件数を残す（理由の本文は出さない）。全項目が対象外なら WARN（見落とし防止）
      const na = naSummary as { naCount: number; total: number } | undefined;
      const fields = { ...base, status: out.status, projectId, action, uid: caller.uid, revision: out.revision, ...(na && na.naCount > 0 ? { naCount: na.naCount } : {}), durationMs: deps.now() - started };
      if (na && na.naCount > 0 && na.naCount === na.total) deps.log.warn('quality.transition', { ...fields, allNa: true });
      else deps.log.info('quality.transition', fields);
    }
    return out;
  } catch (raw) {
    const code = errorCodeOf(raw);
    const e = code === '6' || code === 'already-exists' ? conflict() : raw;
    const known = e instanceof HttpsError;
    deps.log[known ? 'info' : 'error']('quality.transition', {
      ...base, status: 'rejected', projectId, action, uid: caller.uid, errorCode: known ? e.code : errorCodeOf(e), ...failureFields(e), durationMs: deps.now() - started,
    });
    if (known) throw e;
    throw new HttpsError('internal', 'could not transition');
  }
}
