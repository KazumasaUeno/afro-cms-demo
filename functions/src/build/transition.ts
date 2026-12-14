/**
 * transitionBuild（onCall。LIVE_STAGES_5_8_DATA §2.1・§2.5・§3.1・§5.1。AC Q01〜Q04・X03・ST-15）。
 * 入力 {projectId, action, revision?, stagingUrl?, note?} → {status, revision?, duplicate?:true}
 * - action ごとに許す入力キーが決まっている。side・actorRole・proxy・actor*・checksHash 等は入力に来たら invalid-argument（サーバーが決める）
 * - 認可は TX で読んだ案件・accounts に当てる: declare・updateUrl・submit・withdraw・reopen＝admin・担当 ／ approve＝お客様本人 ／ proxyApprove＝admin
 * - 承認記録 approvals/build-r{N}-{action}（URL の変更は build-u{seq}）は tx.create だけ（追記のみ。既存なら失敗＝上書き不能）。prevHash・prevId・chainSeq で連鎖（URL の変更は STAGE_MAX_URL_CHANGES まで）
 * - 同じ記録が同じ内容で既にあれば何も書かずに成功＋WARN build.transition.duplicate。違えば aborted: conflict
 */
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { errorCodeOf } from '../ai/log';
import { buildApprovalId } from '../shared/stage58/stage';
import { isStagingUrl, STAGING_URL_MAX } from '../shared/stage58/url';
import {
  accountRef, approvalRef, assertDesignEditor, assertProjectClient, assertProxyAdmin, conflict, designApproved, designRefinePending, failureFields, invalid, noteOf,
  chainLinkOf, precondition, projectIdOf, projectRef, recordMatches, strictInput, STAGE_MAX_REVISION, STAGE_MAX_URL_CHANGES, tokenEmail,
  type StageDeps, type StageProject,
} from './common';

export type BuildAction = 'declare' | 'updateUrl' | 'submit' | 'withdraw' | 'approve' | 'proxyApprove' | 'reopen';
export interface TransitionBuildInput { projectId: string; action: BuildAction; revision?: number; stagingUrl?: string; note?: string }
export interface TransitionBuildOutput { status: 'declared' | 'requested' | 'approved'; revision?: number; duplicate?: true }

const KEYS: Readonly<Record<BuildAction, { allowed: readonly string[]; required: readonly string[] }>> = {
  declare: { allowed: ['projectId', 'action', 'stagingUrl'], required: ['projectId', 'action', 'stagingUrl'] },
  updateUrl: { allowed: ['projectId', 'action', 'stagingUrl'], required: ['projectId', 'action', 'stagingUrl'] },
  submit: { allowed: ['projectId', 'action'], required: ['projectId', 'action'] },
  withdraw: { allowed: ['projectId', 'action', 'note'], required: ['projectId', 'action', 'note'] },
  reopen: { allowed: ['projectId', 'action', 'note'], required: ['projectId', 'action', 'note'] },
  approve: { allowed: ['projectId', 'action', 'revision', 'stagingUrl'], required: ['projectId', 'action', 'revision'] },
  proxyApprove: { allowed: ['projectId', 'action', 'revision', 'stagingUrl', 'note'], required: ['projectId', 'action', 'revision', 'note'] },
};
const ACTIONS = Object.keys(KEYS) as BuildAction[];
const ALL_KEYS = ['projectId', 'action', 'revision', 'stagingUrl', 'note'];

export { STAGING_URL_MAX };
/** staging URL の入力検査（判定の正は shared/stage58/url.ts の isStagingUrl。画面と同じ）。取得はしないので IP ガードは掛けない */
export function stagingUrlOf(v: unknown): string {
  if (!isStagingUrl(v)) throw invalid({ field: 'stagingUrl', code: 'shape' });
  return v;
}

export function parseTransitionBuild(data: unknown): TransitionBuildInput {
  const pre = strictInput(data, ALL_KEYS, ['action']);
  const action = pre.action;
  if (typeof action !== 'string' || !ACTIONS.includes(action as BuildAction)) throw invalid({ field: 'action', code: 'shape' });
  const a = action as BuildAction;
  const d = strictInput(data, KEYS[a].allowed, KEYS[a].required);
  const out: TransitionBuildInput = { projectId: projectIdOf(d), action: a };
  if (a === 'approve' || a === 'proxyApprove') {
    const r = d.revision;
    if (typeof r !== 'number' || !Number.isInteger(r) || r < 1 || r > STAGE_MAX_REVISION) throw invalid({ field: 'revision', code: 'shape' });
    out.revision = r;
  }
  if ('stagingUrl' in d) out.stagingUrl = stagingUrlOf(d.stagingUrl);
  if (a === 'withdraw' || a === 'reopen' || a === 'proxyApprove') out.note = noteOf(d);
  return out;
}

export async function handleTransitionBuild(req: { auth?: AuthLike | null; data: unknown }, deps: StageDeps): Promise<TransitionBuildOutput> {
  const started = deps.now();
  if (!req.auth) throw new HttpsError('unauthenticated', 'sign-in required');
  const base = { event: 'build.transition' };
  let input: TransitionBuildInput;
  try {
    input = parseTransitionBuild(req.data);
  } catch (e) {
    deps.log.info('build.transition', { ...base, status: 'rejected', uid: req.auth.uid, errorCode: (e as HttpsError).code, ...failureFields(e) });
    throw e;
  }
  const { projectId, action } = input;
  const caller = await resolveCaller(deps.db, req.auth);
  const email = tokenEmail(req.auth);
  const db = deps.db;
  let duplicate = false;
  try {
    const out = await db.runTransaction(async (tx): Promise<TransitionBuildOutput> => {
      duplicate = false;
      const [pSnap, accSnap] = await Promise.all([tx.get(projectRef(db, projectId)), tx.get(accountRef(db, caller.uid))]);
      const { p, actor } = action === 'approve'
        ? assertProjectClient(caller, email, projectId, pSnap, accSnap)
        : action === 'proxyApprove'
          ? assertProxyAdmin(caller, email, pSnap, accSnap)
          : assertDesignEditor(caller, email, pSnap, accSnap);
      const project = p as StageProject;
      const b = project.build ?? {};
      const st = b.status;
      const bRev = typeof b.revision === 'number' ? b.revision : undefined;
      const ts = Timestamp.fromMillis(deps.now());
      const done = (status: 'declared' | 'requested' | 'approved', revision?: number, dup = false): TransitionBuildOutput => {
        duplicate = dup;
        return { status, ...(revision !== undefined ? { revision } : {}), ...(dup ? { duplicate: true as const } : {}) };
      };

      /* ---- URL の宣言・変更（記録は承認後の変更だけ） ---- */
      if (action === 'declare' || action === 'updateUrl') {
        const url = input.stagingUrl as string;
        if (action === 'declare') {
          if (st === 'declared' && b.stagingUrl === url && b.declaredBy === actor.uid) return done('declared', bRev, true);
          if (st !== undefined) throw precondition('state');
        } else if (st !== 'declared' && st !== 'approved') {
          throw precondition('state');
        }
        if (action === 'declare' && !designApproved(project)) throw precondition('design-not-approved');
        if (action === 'declare' && designRefinePending(project)) throw precondition('design-refine-pending'); // 依頼中の再承認が済むまで制作を始めない（P-17）
        if (st === 'approved') {
          if (b.stagingUrl === url) return done('approved', bRev, true);
          const seq = (typeof b.urlSeq === 'number' ? b.urlSeq : 0) + 1;
          if (typeof bRev !== 'number') throw precondition('state');
          if (seq > STAGE_MAX_URL_CHANGES) throw precondition('revision-limit');
          const link = await chainLinkOf(tx, db, projectId);
          tx.create(approvalRef(db, projectId, `build-u${seq}`), {
            schemaVersion: 1, kind: 'build', action: 'urlChange', revision: bRev, side: 'afro', actorUid: actor.uid, actorName: actor.name,
            actorEmail: actor.email, at: ts, actorRole: actor.role, stagingUrl: url, previousUrl: b.stagingUrl ?? null, prevHash: link.prevHash, prevId: link.prevId, chainSeq: link.chainSeq,
          });
          tx.update(pSnap.ref, { 'build.stagingUrl': url, 'build.urlSeq': seq, 'build.declaredAt': ts, 'build.declaredBy': actor.uid, updatedAt: ts, updatedBy: actor.uid });
          return done('approved', bRev);
        }
        tx.update(pSnap.ref, { 'build.status': 'declared', 'build.stagingUrl': url, 'build.declaredAt': ts, 'build.declaredBy': actor.uid, updatedAt: ts, updatedBy: actor.uid });
        return done('declared', bRev);
      }

      /* ---- 記録つきの遷移 ---- */
      const approving = action === 'approve' || action === 'proxyApprove';
      const to = action === 'submit' ? 'requested' : approving ? 'approved' : 'declared';
      const from = action === 'submit' ? 'declared' : action === 'reopen' ? 'approved' : 'requested';
      const recAction = approving ? 'approve' : action;
      let rev: number;
      if (action === 'submit') rev = st === 'requested' && bRev !== undefined ? bRev : (bRev ?? 0) + 1;
      else if (approving) rev = input.revision as number;
      else if (bRev !== undefined) rev = bRev;
      else throw precondition('state');
      if (rev > STAGE_MAX_REVISION) throw precondition('revision-limit');
      const id = buildApprovalId(rev, recAction);
      const recSnap = await tx.get(approvalRef(db, projectId, id));

      if (recSnap.exists) {
        const expected: Record<string, unknown> = {
          kind: 'build', action: recAction, revision: rev, actorUid: actor.uid,
          ...(action === 'submit' || approving ? { stagingUrl: b.stagingUrl } : {}),
          ...(action === 'proxyApprove' ? { proxy: true } : {}),
        };
        const after = st === to && bRev === rev && (!approving || (b.approvedRevision === rev && b.approvalId === id));
        if (!after || !recordMatches(recSnap.data(), expected)) throw conflict();
        return done(to, rev, true);
      }

      if (st !== from) throw precondition('state');
      if (action === 'submit' || approving) {
        if (!designApproved(project)) throw precondition('design-not-approved');
        if (designRefinePending(project)) throw precondition('design-refine-pending'); // 依頼中の再承認が済むまで制作の依頼・承認はしない（P-17）
      }
      if (action === 'submit' && typeof b.stagingUrl !== 'string') throw precondition('state');
      if (approving) {
        if (bRev !== rev) throw conflict();
        // お客様が見た URL と今の URL が違えば承認しない
        if (input.stagingUrl !== undefined && input.stagingUrl !== b.stagingUrl) throw conflict();
      }
      if (action === 'reopen') {
        const qs = project.quality?.status;
        if (qs === 'requested' || qs === 'completed') throw precondition('quality-started');
      }

      const link = await chainLinkOf(tx, db, projectId);
      const side = action === 'approve' ? 'client' : 'afro';
      const record: Record<string, unknown> = {
        schemaVersion: 1, kind: 'build', action: recAction, revision: rev, side, actorUid: actor.uid, actorName: actor.name,
        actorEmail: actor.email, at: ts, actorRole: action === 'proxyApprove' ? 'admin' : actor.role, prevHash: link.prevHash, prevId: link.prevId, chainSeq: link.chainSeq,
      };
      if (action === 'submit' || approving) record.stagingUrl = b.stagingUrl;
      if (action === 'proxyApprove') Object.assign(record, { proxy: true });
      if (input.note !== undefined) record.note = input.note;
      tx.create(approvalRef(db, projectId, id), record);

      const fields: Record<string, unknown> = { 'build.status': to };
      if (action === 'submit') Object.assign(fields, { 'build.revision': rev, 'build.requestedAt': ts });
      if (approving) {
        Object.assign(fields, {
          'build.approvedRevision': rev, 'build.approvedAt': ts, 'build.approvedBy': actor.uid, 'build.approvalId': id,
          'build.approvedVia': action === 'proxyApprove' ? 'proxy' : FieldValue.delete(),
        });
      }
      if (action === 'reopen') {
        for (const k of ['approvedRevision', 'approvedAt', 'approvedBy', 'approvalId', 'approvedVia']) fields[`build.${k}`] = FieldValue.delete();
      }
      tx.update(pSnap.ref, { ...fields, updatedAt: ts, updatedBy: actor.uid });
      return done(to, rev);
    });
    if (duplicate) {
      deps.log.warn('build.transition.duplicate', { ...base, status: 'duplicate', projectId, action, uid: caller.uid, durationMs: deps.now() - started });
    } else {
      deps.log.info('build.transition', { ...base, status: out.status, projectId, action, uid: caller.uid, revision: out.revision, durationMs: deps.now() - started });
    }
    return out;
  } catch (raw) {
    const code = errorCodeOf(raw);
    const e = code === '6' || code === 'already-exists' ? conflict() : raw;
    const known = e instanceof HttpsError;
    deps.log[known ? 'info' : 'error']('build.transition', {
      ...base, status: 'rejected', projectId, action, uid: caller.uid, errorCode: known ? e.code : errorCodeOf(e), ...failureFields(e), durationMs: deps.now() - started,
    });
    if (known) throw e;
    throw new HttpsError('internal', 'could not transition');
  }
}
