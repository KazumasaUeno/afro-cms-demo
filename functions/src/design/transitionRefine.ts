/**
 * transitionDesignRefine（onCall の本体。IMPL_PLAN_STUDIO_HTML_IO U4・DATA_STUDIO_HTML_IO §3・§4・§5・REQ §9A・THREAT SO-SEC-HIO-12）。
 * 依頼中の再承認（design.refine.status === 'requested'）の 取り下げ・承認・代理承認。入力 {projectId, action, revision, contentHash?, variant?, note?} → {revision, refineStatus:'none', duplicate?:true}
 * - action ごとの strictInput: withdraw＝note／approve＝contentHash・variant／proxyApprove＝contentHash・variant・note。side・actor*・proxy・approvedVia は入力に来たら unknown_key
 * - 認可は TX で読んだ案件・accounts に当てる: withdraw＝assertInHouseDesignEditor（admin・担当の社内開発者）／approve＝assertProjectClient／proxyApprove＝assertProxyAdmin
 * - 機能の関門: approve・proxyApprove は STUDIO_HTML_IO と STUDIO_AI_MODE が internal / on のときだけ（disabled）。**withdraw は off でも通る**（P-21。依頼中の再承認が制作を止め続けないため）
 * - TX の前提: refine.status === 'requested'・入力の revision === refine.revision・版 r{M} が kind:'refine'・contentHash が入力・版・要約で一致・variant === design.selected（版の offered は 1 つ）・
 *   approve 系は要件定義書 approved・サイトマップ approved ∧ design.sitemapRevision と同じ版（E-6 と同じ）・お客様の承認は版の customerVisible === true・archived 不可
 * - 書く物: 承認記録 design-r{M}-{withdraw|approve|proxyApprove}（kind:'design'・versionKind:'refine'・changedPageCount。uid・ack・系列の番号は置かない）と、要約 design.refine を {status:'none', revision:M} へ
 *   （承認は design.revision・contentHash・approvedRevision・approvedAt・approvedBy・approvalId・approvedVia も。status・selected・sitemapRevision は変えない）
 * - 冪等: 同じ ID の記録が既にあり、同じ内容・同じ人で要約も遷移後のままなら、何も書かずに同じ結果＋duplicate:true。違えば conflict
 * - ログに HTML・ack・note の中身を出さない（件数・コードだけ）
 */
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { errorCodeOf } from '../ai/log';
import { designRefineOf, refinePolicy, type RefineMode, type RefineReason } from '../ai/shared/studioRefine';
import { studioHtmlIoEnabled } from '../studioAi/flags';
import {
  accountRef, approvalRef, approvedRequirements, approvedSitemap, assertInHouseDesignEditor, assertProjectClient, assertProxyAdmin, conflict, designApprovalId,
  DESIGN_MAX_REVISION, failureFields, invalid, precondition, projectIdOf, projectRef, recordMatches, strictInput, summaryUpdate, tokenEmail, versionRef,
  type DesignDeps, type Obj,
} from './common';
import { noteOf } from './transition';

export type TransitionRefineAction = 'withdraw' | 'approve' | 'proxyApprove';
export interface TransitionDesignRefineInput {
  projectId: string;
  action: TransitionRefineAction;
  revision: number;
  contentHash?: string;
  variant?: string;
  note?: string;
}
export interface TransitionDesignRefineOutput { revision: number; refineStatus: 'none'; duplicate?: true }
/** deps.flags は STUDIO_AI_MODE、deps.htmlIo は STUDIO_HTML_IO（design/index.ts が呼び出しごとに読む）。無い・不明は off（fail-closed） */
export type TransitionRefineDeps = DesignDeps & { flags?: { mode?: unknown }; htmlIo?: unknown };

const KEYS: Readonly<Record<TransitionRefineAction, readonly string[]>> = {
  withdraw: ['projectId', 'action', 'revision', 'note'],
  approve: ['projectId', 'action', 'revision', 'contentHash', 'variant'],
  proxyApprove: ['projectId', 'action', 'revision', 'contentHash', 'variant', 'note'],
};
const ACTIONS = Object.keys(KEYS) as TransitionRefineAction[];
const HASH_RE = /^[0-9a-f]{64}$/;
const VARIANT_RE = /^[a-z]{1,20}$/;
const modeOf = (v: unknown): RefineMode => (v === 'internal' || v === 'on' ? v : 'off');
const reasonError = (reason: RefineReason) => new HttpsError('failed-precondition', reason, { reason });

export function parseTransitionDesignRefine(data: unknown): TransitionDesignRefineInput {
  const pre = strictInput(data, ['projectId', 'action', 'revision', 'contentHash', 'variant', 'note'], ['action']);
  const action = pre.action;
  if (typeof action !== 'string' || !ACTIONS.includes(action as TransitionRefineAction)) throw invalid({ field: 'action', code: 'shape' });
  const a = action as TransitionRefineAction;
  const d = strictInput(data, KEYS[a], KEYS[a]);
  const projectId = projectIdOf(d);
  const revision = d.revision;
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1 || revision > DESIGN_MAX_REVISION) throw invalid({ field: 'revision', code: 'shape' });
  const out: TransitionDesignRefineInput = { projectId, action: a, revision };
  if (a !== 'withdraw') {
    if (typeof d.contentHash !== 'string' || !HASH_RE.test(d.contentHash)) throw invalid({ field: 'contentHash', code: 'shape' });
    if (typeof d.variant !== 'string' || !VARIANT_RE.test(d.variant)) throw invalid({ field: 'variant', code: 'shape' });
    out.contentHash = d.contentHash;
    out.variant = d.variant;
  }
  if (a !== 'approve') out.note = noteOf(d);
  return out;
}

export async function handleTransitionDesignRefine(req: { auth?: AuthLike | null; data: unknown }, deps: TransitionRefineDeps): Promise<TransitionDesignRefineOutput> {
  const started = deps.now();
  if (!req.auth) throw new HttpsError('unauthenticated', 'sign-in required');
  const base = { event: 'design.transitionRefine' };
  let input: TransitionDesignRefineInput;
  try {
    input = parseTransitionDesignRefine(req.data);
  } catch (e) {
    deps.log.info('design.transitionRefine', { ...base, status: 'rejected', uid: req.auth.uid, errorCode: (e as HttpsError).code, ...failureFields(e) });
    throw e;
  }
  const { projectId, action, revision } = input;
  const approving = action !== 'withdraw';
  const caller = await resolveCaller(deps.db, req.auth);
  const email = tokenEmail(req.auth);
  const db = deps.db;
  const id = designApprovalId(revision, action);
  let duplicate = false;
  try {
    const out = await db.runTransaction(async (tx): Promise<TransitionDesignRefineOutput> => {
      duplicate = false;
      const [pSnap, accSnap, recSnap, vSnap] = await Promise.all([
        tx.get(projectRef(db, projectId)), tx.get(accountRef(db, caller.uid)), tx.get(approvalRef(db, projectId, id)), tx.get(versionRef(db, projectId, revision)),
      ]);
      // 権限（担当外・他案件・存在しない案件は同じ permission-denied）→ 機能の関門 → 状態
      const { p, actor } = action === 'approve'
        ? assertProjectClient(caller, email, projectId, pSnap, accSnap)
        : action === 'proxyApprove'
          ? assertProxyAdmin(caller, email, pSnap, accSnap)
          : assertInHouseDesignEditor(caller, email, pSnap, accSnap);
      const b = (p.design ?? {}) as Obj;
      const v = (vSnap.exists ? vSnap.data() : undefined) as Obj | undefined;
      const refine = designRefineOf(b.refine);
      const pol = refinePolicy({
        op: action, role: caller.role, affiliation: accSnap.data()?.affiliation, assigned: true, mode: modeOf(deps.htmlIo), studioMode: modeOf(deps.flags?.mode), archived: p.archived === true,
        design: { status: b.status, refine: b.refine }, customerVisible: true, // お客様への表示可否は版を確かめた後に見る（下）
      });

      // 同じ ID の記録がある＝再送か、ID の取り合い。同じ人・同じ内容で要約も遷移後のままなら何も書かずに成功
      if (recSnap.exists) {
        if (approving && !studioHtmlIoEnabled(deps.htmlIo, deps.flags)) throw reasonError('disabled');
        const expected: Record<string, unknown> = { kind: 'design', action: approving ? 'approve' : 'withdraw', revision, actorUid: actor.uid, versionKind: 'refine' };
        if (approving) Object.assign(expected, { contentHash: input.contentHash, variant: input.variant, proxy: action === 'proxyApprove' ? true : undefined });
        const after = refine?.status === 'none' && refine.revision === revision
          && (!approving || (b.revision === revision && b.approvedRevision === revision && b.approvalId === id && b.selected === input.variant && b.contentHash === input.contentHash));
        if (!after || !recordMatches(recSnap.data(), expected)) throw conflict();
        duplicate = true;
        return { revision, refineStatus: 'none', duplicate: true };
      }

      if (!pol.ok) throw reasonError(pol.reason);
      if (!refine || refine.status !== 'requested') throw precondition('state');
      if (refine.revision !== revision) throw conflict();
      // 承認: 依頼中の版は再承認の版（kind:'refine'）が実在すること。取り下げは版が欠けていても通す（依頼中の再承認が制作を止め続けないため）
      if (approving && (!v || v.kind !== 'refine' || v.source !== 'studio-ai' || v.revision !== revision)) throw precondition('state');
      if (typeof b.approvedRevision !== 'number' || refine.revision <= b.approvedRevision) throw precondition('state');

      let changedPageCount = refine.changedPages.length;
      if (approving && v) {
        if (action === 'approve' && v.customerVisible !== true) throw reasonError('not-customer-visible'); // SO-INT: 社内確認用の版はお客様の承認を受け付けない（代理承認は通る）
        if (!approvedRequirements(p)) throw precondition('req-not-approved');
        // E-6（SO-SEC-19 と同じ）: サイトマップが承認済みで、承認時の前提（design.sitemapRevision）と同じ版
        const sm = approvedSitemap(p);
        if (!sm) throw precondition('sitemap-not-approved');
        if (sm.revision !== b.sitemapRevision) throw precondition('sitemap-version-mismatch');
        // 入力・版・要約の contentHash の 3 者一致
        if (v.contentHash !== input.contentHash || refine.contentHash !== input.contentHash) throw conflict();
        // 採用案は動かない（版の offered は 1 つで design.selected と同じ）
        if (!Array.isArray(v.offered) || v.offered.length !== 1 || v.offered[0] !== b.selected || input.variant !== b.selected) throw invalid({ field: 'variant', code: 'not_offered' });
        if (v.prevApprovedRevision !== b.approvedRevision) throw precondition('state');
        if (Array.isArray(v.changedPages)) changedPageCount = v.changedPages.length;
      }

      const ts = Timestamp.fromMillis(deps.now());
      const record: Record<string, unknown> = {
        schemaVersion: 1, kind: 'design', action: approving ? 'approve' : 'withdraw', revision, side: action === 'approve' ? 'client' : 'afro',
        actorUid: actor.uid, actorName: actor.name, actorEmail: actor.email, at: ts, actorRole: actor.role,
        versionKind: 'refine', changedPageCount,
      };
      if (approving) Object.assign(record, { contentHash: input.contentHash, variant: input.variant, source: 'studio-ai' });
      if (action === 'proxyApprove') Object.assign(record, { proxy: true, note: input.note, actorRole: 'admin' });
      if (action === 'withdraw') record.note = input.note;
      tx.create(approvalRef(db, projectId, id), record);

      // refine は {status:'none', revision} を残す（次の版の番号のため。DATA §3）
      if (!approving) {
        tx.update(pSnap.ref, summaryUpdate('refineWithdraw', { refine: { status: 'none', revision } }, ts, actor.uid));
      } else {
        tx.update(pSnap.ref, summaryUpdate('refineApprove', {
          refine: { status: 'none', revision }, revision, contentHash: input.contentHash, approvedRevision: revision, approvedAt: ts, approvedBy: actor.uid, approvalId: id,
          approvedVia: action === 'proxyApprove' ? 'proxy' : FieldValue.delete(),
        }, ts, actor.uid));
      }
      return { revision, refineStatus: 'none' };
    });
    if (duplicate) {
      deps.log.warn('design.transitionRefine.duplicate', { ...base, status: 'duplicate', projectId, action, uid: caller.uid, revision, durationMs: deps.now() - started });
    } else {
      deps.log.info('design.transitionRefine', { ...base, status: action === 'withdraw' ? 'withdrawn' : 'approved', projectId, action, uid: caller.uid, revision, durationMs: deps.now() - started });
    }
    return out;
  } catch (raw) {
    const code = errorCodeOf(raw);
    const e = code === '6' || code === 'already-exists' ? conflict() : raw;
    const known = e instanceof HttpsError;
    deps.log[known ? 'info' : 'error']('design.transitionRefine', {
      ...base, status: 'rejected', projectId, action, uid: caller.uid, errorCode: known ? e.code : errorCodeOf(e), ...failureFields(e), durationMs: deps.now() - started,
    });
    if (known) throw e;
    throw new HttpsError('internal', 'could not transition');
  }
}
