/**
 * transitionDesign（onCall。LIVE_DESIGN_DATA §2.1・§2.5・§3.1・§3.2・§5、LIVE_DESIGN_IMPL_PLAN Q-18・§3・§4 U-F1）。
 * 入力 {projectId, action, revision, contentHash?, variant?, note?} → {status, revision, duplicate?:true}
 * - action ごとの strictInput: approve＝contentHash・variant（note 不可）／proxyApprove＝contentHash・variant・note／withdraw・reopen＝note だけ。
 *   side・actorRole・proxy・approvedVia・actor* は入力に来たら unknown_key（サーバーが決める＝Q-20）
 * - 認可は TX で読んだ案件・accounts に当てる: withdraw・reopen＝assertInHouseDesignEditor（admin・担当の社内開発者。協力会社は不可。reopen は制作が requested/approved なら build-started）／approve＝assertProjectClient（お客様本人）／
 *   proxyApprove＝assertProxyAdmin（admin。担当外も可。自己依頼→自己代理は受容＝D-11。表示は U3・U4）
 * - 1 TX で: 要約の差分（SUMMARY_KEYS の allowlist）＋承認記録 approvals/design-r{revision}-{action} の create()
 * - 前提: archived 不可（全 action）・revision == 要約.revision（違えば conflict）・状態（withdraw/approve 系: requested／reopen: approved）・
 *   approve 系だけ: 要件定義書 approved・E-6（サイトマップ approved かつ approvedRevision == design.sitemapRevision）・
 *   版 r{revision} の contentHash == 入力 == 要約（違えば conflict）・variant ∈ 版.offered（違えば invalid-argument）。
 *   withdraw・reopen は要件定義書の状態を問わない（sec r3-L-3: 差し戻し後も取り下げられるように）
 * - 冪等: 同じ ID の記録が既にあり、同じ内容（action・revision・hash・variant・actorUid）で要約も遷移後のままなら、何も書かずに
 *   同じ結果＋duplicate:true＋WARN `design.transition.duplicate`。違えば aborted: conflict（他人の再送を自分の成功に見せない＝sec r3-L-1）
 */
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { errorCodeOf } from '../ai/log';
import {
  accountRef, approvalRef, approvedRequirements, approvedSitemap, assertInHouseDesignEditor, assertProjectClient, assertProxyAdmin, conflict,
  designApprovalId, designRefinePending, DESIGN_MAX_REVISION, failureFields, invalid, precondition, projectIdOf, projectRef, recordMatches, strictInput,
  summaryStatus, summaryUpdate, tokenEmail, versionRef, type DesignDeps, type DesignStatus, type Obj,
} from './common';

export type TransitionAction = 'withdraw' | 'reopen' | 'approve' | 'proxyApprove';
export interface TransitionDesignInput {
  projectId: string;
  action: TransitionAction;
  revision: number;
  contentHash?: string;
  variant?: string;
  note?: string;
}
export interface TransitionDesignOutput { status: DesignStatus; revision: number; duplicate?: true }

/** action ごとの入力キー（allowed = required。任意のキーは無い） */
const KEYS: Readonly<Record<TransitionAction, readonly string[]>> = {
  withdraw: ['projectId', 'action', 'revision', 'note'],
  reopen: ['projectId', 'action', 'revision', 'note'],
  approve: ['projectId', 'action', 'revision', 'contentHash', 'variant'],
  proxyApprove: ['projectId', 'action', 'revision', 'contentHash', 'variant', 'note'],
};
const ACTIONS = Object.keys(KEYS) as TransitionAction[];

/** 遷移の前後（§5） */
const FROM: Readonly<Record<TransitionAction, DesignStatus>> = { withdraw: 'requested', reopen: 'approved', approve: 'requested', proxyApprove: 'requested' };
const TO: Readonly<Record<TransitionAction, DesignStatus>> = { withdraw: 'draft', reopen: 'draft', approve: 'approved', proxyApprove: 'approved' };

const HASH_RE = /^[0-9a-f]{64}$/;
const VARIANT_RE = /^[a-z]{1,20}$/;
/** 理由の制御文字（firestore.rules reNoteControl と同じ: C0・DEL・向き制御） */
// eslint-disable-next-line no-control-regex
const NOTE_CONTROL = /[\u0000-\u001F\u007F‪-‮⁦-⁩]/;
/** 前後の空白（reProxyNote の [\s\p{Z}\x{FEFF}\x{0B}]） */
const NOTE_EDGE = /^[\s\p{Z}﻿\v]+|[\s\p{Z}﻿\v]+$/gu;
export const NOTE_MAX = 200;

/** 理由（schedNoteOk と同じ判定: 制御文字なし・前後の空白を除いて 1〜200 コードポイント）。保存するのは前後を除いた値 */
export function noteOf(d: Obj): string {
  const v = d.note;
  if (typeof v !== 'string' || NOTE_CONTROL.test(v)) throw invalid({ field: 'note', code: 'shape' });
  const core = v.replace(NOTE_EDGE, '');
  const n = [...core].length;
  if (n < 1 || n > NOTE_MAX) throw invalid({ field: 'note', code: 'length' });
  return core;
}

export function parseTransitionDesign(data: unknown): TransitionDesignInput {
  const pre = strictInput(data, ['projectId', 'action', 'revision', 'contentHash', 'variant', 'note'], ['action']);
  const action = pre.action;
  if (typeof action !== 'string' || !ACTIONS.includes(action as TransitionAction)) throw invalid({ field: 'action', code: 'shape' });
  const a = action as TransitionAction;
  const d = strictInput(data, KEYS[a], KEYS[a]);
  const projectId = projectIdOf(d);
  const revision = d.revision;
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1 || revision > DESIGN_MAX_REVISION) {
    throw invalid({ field: 'revision', code: 'shape' });
  }
  const out: TransitionDesignInput = { projectId, action: a, revision };
  if (a === 'approve' || a === 'proxyApprove') {
    if (typeof d.contentHash !== 'string' || !HASH_RE.test(d.contentHash)) throw invalid({ field: 'contentHash', code: 'shape' });
    if (typeof d.variant !== 'string' || !VARIANT_RE.test(d.variant)) throw invalid({ field: 'variant', code: 'shape' });
    out.contentHash = d.contentHash;
    out.variant = d.variant;
  }
  if (a !== 'approve') out.note = noteOf(d);
  return out;
}

export async function handleTransitionDesign(req: { auth?: AuthLike | null; data: unknown }, deps: DesignDeps): Promise<TransitionDesignOutput> {
  const started = deps.now();
  if (!req.auth) throw new HttpsError('unauthenticated', 'sign-in required');
  const base = { event: 'design.transition' };
  let input: TransitionDesignInput;
  try {
    input = parseTransitionDesign(req.data);
  } catch (e) {
    deps.log.info('design.transition', { ...base, status: 'rejected', uid: req.auth.uid, errorCode: (e as HttpsError).code, ...failureFields(e) });
    throw e;
  }
  const { projectId, action, revision } = input;
  const approving = action === 'approve' || action === 'proxyApprove';
  const caller = await resolveCaller(deps.db, req.auth);
  const email = tokenEmail(req.auth);
  const db = deps.db;
  const id = designApprovalId(revision, action);
  let duplicate = false;
  try {
    const out = await db.runTransaction(async (tx): Promise<TransitionDesignOutput> => {
      duplicate = false;
      const [pSnap, accSnap, recSnap, vSnap] = await Promise.all([
        tx.get(projectRef(db, projectId)), tx.get(accountRef(db, caller.uid)), tx.get(approvalRef(db, projectId, id)),
        approving ? tx.get(versionRef(db, projectId, revision)) : Promise.resolve(null),
      ]);
      const { p, actor } = action === 'approve'
        ? assertProjectClient(caller, email, projectId, pSnap, accSnap)
        : action === 'proxyApprove'
          ? assertProxyAdmin(caller, email, pSnap, accSnap)
          : assertInHouseDesignEditor(caller, email, pSnap, accSnap); // 取り下げ・下書きに戻す: 協力会社は不可（P-8・SO-SEC-17）
      const st = summaryStatus(p);
      const b = p.design ?? {};

      // 同じ ID の記録がある＝再送か、ID の取り合い。同じ人・同じ内容で要約も遷移後のままなら何も書かずに成功
      if (recSnap.exists) {
        const expected: Record<string, unknown> = { kind: 'design', action: approving ? 'approve' : action, revision, actorUid: actor.uid };
        if (approving) Object.assign(expected, { contentHash: input.contentHash, variant: input.variant, proxy: action === 'proxyApprove' ? true : undefined });
        const summaryAfter = st === TO[action] && b.revision === revision
          && (!approving || (b.approvedRevision === revision && b.approvalId === id && b.selected === input.variant && b.contentHash === input.contentHash));
        if (!summaryAfter || !recordMatches(recSnap.data(), expected)) throw conflict();
        duplicate = true;
        return { status: TO[action], revision, duplicate: true };
      }

      if (st === 'none' || st === 'invalid' || typeof b.revision !== 'number') throw precondition('state');
      if (b.revision !== revision) throw conflict();
      if (st !== FROM[action]) throw precondition('state');
      // SO-D1: 制作が依頼・承認済みのときは下書きに戻せない（先に制作を戻す。旧方式の案件にも効く）。approve 系・withdraw には影響しない
      if (action === 'reopen') {
        const bs = (p as { build?: { status?: unknown } | null }).build?.status;
        if (bs === 'requested' || bs === 'approved') throw new HttpsError('failed-precondition', 'build-started', { reason: 'build-started' });
        // 依頼中の再承認（design.refine.status === 'requested'）があるときは下書きに戻せない（先に取り下げるか承認する。U5・REF-28）
        if (designRefinePending(p)) throw precondition('refine-pending');
      }

      let variant: string | undefined;
      let studioApprovalExtra: Record<string, unknown> | null = null;
      if (approving) {
        if (!approvedRequirements(p)) throw precondition('req-not-approved');
        // E-6: サイトマップが承認済みで、依頼した版の前提（design.sitemapRevision）と同じ版
        const sm = approvedSitemap(p);
        if (!sm) throw precondition('sitemap-not-approved');
        if (sm.revision !== b.sitemapRevision) throw precondition('sitemap-version-mismatch');
        // 入力・版・要約の contentHash の 3 者一致（X-6）
        const v = vSnap?.exists ? vSnap.data() : undefined;
        if (!v || v.revision !== revision) throw precondition('state');
        if (v.contentHash !== input.contentHash || b.contentHash !== input.contentHash) throw conflict();
        if (!Array.isArray(v.offered) || !v.offered.includes(input.variant)) throw invalid({ field: 'variant', code: 'not_offered' });
        // SO-INT: 社内確認用の AI 版（customerVisible が true でない）はお客様の承認を受け付けない（見えていない版を承認させない）。代理承認（admin）は通る
        if (action === 'approve' && v.source === 'studio-ai' && v.customerVisible !== true) throw precondition('not-customer-visible');
        variant = input.variant;
        if (v.source === 'studio-ai') studioApprovalExtra = { source: 'studio-ai', pageCount: typeof v.pageCount === 'number' ? v.pageCount : null };
      }

      const ts = Timestamp.fromMillis(deps.now());
      const side = action === 'approve' ? 'client' : 'afro';
      const record: Record<string, unknown> = {
        schemaVersion: 1, kind: 'design', action: approving ? 'approve' : action, revision, side,
        actorUid: actor.uid, actorName: actor.name, actorEmail: actor.email, at: ts, actorRole: actor.role,
      };
      if (approving) Object.assign(record, { contentHash: input.contentHash, variant }, studioApprovalExtra ?? {});
      if (action === 'proxyApprove') Object.assign(record, { proxy: true, note: input.note, actorRole: 'admin' });
      if (action === 'withdraw' || action === 'reopen') record.note = input.note;
      tx.create(approvalRef(db, projectId, id), record);

      const fields: Record<string, unknown> = { status: TO[action] };
      if (approving) {
        // 前回の承認の印は上書きする。本人の承認は前回の代理の印（approvedVia）を消す
        Object.assign(fields, {
          approvedRevision: revision, approvedAt: ts, approvedBy: actor.uid, approvalId: id, selected: variant,
          approvedVia: action === 'proxyApprove' ? 'proxy' : FieldValue.delete(),
        });
      }
      tx.update(pSnap.ref, summaryUpdate(action, fields, ts, actor.uid));
      return { status: TO[action], revision };
    });
    if (duplicate) {
      deps.log.warn('design.transition.duplicate', { ...base, status: 'duplicate', projectId, action, uid: caller.uid, revision, durationMs: deps.now() - started });
    } else {
      deps.log.info('design.transition', { ...base, status: out.status, projectId, action, uid: caller.uid, revision, durationMs: deps.now() - started });
    }
    return out;
  } catch (raw) {
    // 記録の create が既存とぶつかった（同時の取り合い）→ conflict
    const code = errorCodeOf(raw);
    const e = code === '6' || code === 'already-exists' ? conflict() : raw;
    const known = e instanceof HttpsError;
    deps.log[known ? 'info' : 'error']('design.transition', {
      ...base, status: 'rejected', projectId, action, uid: caller.uid, errorCode: known ? e.code : errorCodeOf(e), ...failureFields(e), durationMs: deps.now() - started,
    });
    if (known) throw e;
    throw new HttpsError('internal', 'could not transition');
  }
}
