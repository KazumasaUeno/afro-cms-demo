/**
 * デザインの callable の共通部品（LIVE_DESIGN_IMPL_PLAN §3・§4 U-F1・Q-17〜Q-21、LIVE_DESIGN_DATA §2・§3.1・§3.2）。
 * saveDesignAnswers・submitDesign・transitionDesign が使う。型は functions/src/sitemap/common.ts と同じ:
 * - 失敗は HttpsError のコードと details だけ（details は {reason, count?} か {field, code, count}。入力の文字列を入れない＝DS-22）
 * - 入力は厳格（strictInput・projectIdOf・seqOf はサイトマップと共用。未知キーは invalid-argument）
 * - 認可・状態は TX の中で読んだ案件・accounts のスナップショットに当てる（Q-20。担当解除・アーカイブ・付け替えとの交差）
 * - お客様本人の判定 assertProjectClient はここに置く（functions/src/ai/authz.ts は変えない＝Q-20）
 * - actor*・side・actorRole・savedByName・answerMeta は入力で受け取らず、トークンと TX で読んだ accounts から決める
 */
import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { assertCanEdit, type Caller, type ProjectLike } from '../ai/authz';
import type { AiLogger } from '../ai/log';
import { designRefineIsRequested, nextDesignRevision as sharedNextDesignRevision } from '../ai/shared/studioRefine';

export { conflict, failureFields, invalid, isObj, projectIdOf, seqOf, strictInput, type Issue, type Obj } from '../sitemap/common';

export interface DesignDeps {
  db: Firestore;
  now: () => number;
  log: AiLogger;
}

export type DesignReason =
  | 'archived' | 'req-not-approved' | 'sitemap-not-approved' | 'state' | 'job-running' | 'answers-missing'
  | 'ai-copy-stale' | 'revision-limit' | 'sitemap-version-mismatch' | 'not-customer-visible' | 'refine-pending';

/** 版の上限（DATA §2.1。要約の revision ≦ 50） */
export const DESIGN_MAX_REVISION = 50;

/* ---------- 参照（ID はサーバーが組む＝DS-7） ---------- */

export const projectRef = (db: Firestore, pid: string) => db.doc(`projects/${pid}`);
export const accountRef = (db: Firestore, uid: string) => db.doc(`accounts/${uid}`);
export const requirementsRef = (db: Firestore, pid: string) => db.doc(`projects/${pid}/design/requirements`);
export const internalRef = (db: Firestore, pid: string) => db.doc(`projects/${pid}/design/internal`);
/** デザインのメモ（案件ごと 1 文書。お客様も読める＝uid・名前を入れない）。操作の記録は designMemoEventsRef（社内だけ） */
export const memoRef = (db: Firestore, pid: string) => db.doc(`projects/${pid}/design/memo`);
/** メモの操作の記録（追記のみ・create()。Rules に match が無い＝クライアントは全員拒否。approvals・cmsEvents はお客様に一覧で見えるので使わない） */
export const designMemoEventRef = (db: Firestore, pid: string, editSeq: number, atMs: number) => db.doc(`projects/${pid}/designMemoEvents/e${editSeq}-${atMs}`);
export const designAiDraftRef = (db: Firestore, pid: string) => db.doc(`projects/${pid}/aiDrafts/design`);
export const versionRef = (db: Firestore, pid: string, rev: number) => db.doc(`projects/${pid}/designVersions/r${rev}`);
export const sitemapVersionRef = (db: Firestore, pid: string, rev: number) => db.doc(`projects/${pid}/sitemapVersions/r${rev}`);
export const approvalRef = (db: Firestore, pid: string, id: string) => db.doc(`projects/${pid}/approvals/${id}`);

/** 承認記録の action（DATA §2.5。ID の末尾） */
export type DesignRecordAction = 'submit' | 'withdraw' | 'approve' | 'proxyApprove' | 'reopen';
export const designApprovalId = (rev: number, action: DesignRecordAction) => `design-r${rev}-${action}`;

/* ---------- 失敗 ---------- */

export const precondition = (reason: DesignReason, count?: number) =>
  new HttpsError('failed-precondition', reason, { reason, ...(count !== undefined ? { count } : {}) });
const denied = () => new HttpsError('permission-denied', 'not allowed');

/* ---------- 要約（projects/{pid}.design）の差分 allowlist（DS-3・DATA §2.1） ---------- */

export type DesignStatus = 'draft' | 'requested' | 'approved';
export interface DesignSummary {
  status?: unknown;
  revision?: unknown;
  contentHash?: unknown;
  sitemapRevision?: unknown;
  approvedRevision?: unknown;
  selected?: unknown;
  [k: string]: unknown;
}
export interface DesignProject extends ProjectLike {
  clientName?: unknown;
  siteName?: unknown;
  siteUrl?: unknown;
  industry?: unknown;
  accent?: unknown;
  requirements?: { status?: unknown; revision?: unknown; approvalId?: unknown } | null;
  sitemap?: { status?: unknown; revision?: unknown; approvedRevision?: unknown; contentHash?: unknown } | null;
  design?: DesignSummary | null;
}

/**
 * 要約の key の許可リスト用の action（P-20）。承認記録の ID の語彙（DesignRecordAction・designApprovalId）は増やさない。
 * 再承認の記録 ID も design-r{M}-{submit|withdraw|approve|proxyApprove}。代理承認も refineApprove のキー（approvedVia で区別）
 */
export type DesignSummaryAction = DesignRecordAction | 'refineSubmit' | 'refineWithdraw' | 'refineApprove';

/** action ごとに要約へ書いてよいキー（定数。これ以外を書こうとしたら実装の誤りとして throw） */
export const SUMMARY_KEYS: Readonly<Record<DesignSummaryAction, readonly string[]>> = {
  submit: ['status', 'revision', 'requestedAt', 'contentHash', 'sitemapRevision'],
  withdraw: ['status'],
  reopen: ['status'],
  approve: ['status', 'approvedRevision', 'approvedAt', 'approvedBy', 'approvalId', 'selected', 'approvedVia'],
  proxyApprove: ['status', 'approvedRevision', 'approvedAt', 'approvedBy', 'approvalId', 'selected', 'approvedVia'],
  // 再承認（status・selected・sitemapRevision は変えない。DATA §3）
  refineSubmit: ['refine'],
  refineWithdraw: ['refine'],
  refineApprove: ['refine', 'revision', 'contentHash', 'approvedRevision', 'approvedAt', 'approvedBy', 'approvalId', 'approvedVia'],
};

/** 要約の差分を dotted path の更新にする（allowlist 外のキーは throw。案件の updatedAt/By も足す） */
export function summaryUpdate(action: DesignSummaryAction, fields: Record<string, unknown>, ts: unknown, uid: string): Record<string, unknown> {
  const allowed = SUMMARY_KEYS[action];
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (!allowed.includes(k)) throw new Error(`design summary: key not allowed for ${action}`);
    out[`design.${k}`] = v;
  }
  return { ...out, updatedAt: ts, updatedBy: uid };
}

/** 次の版の番号: max(design.revision, design.refine.revision) + 1（P-7。3 つの依頼が同じ式を使う）。共有の式の写し */
export const nextDesignRevision = (design: unknown): number => sharedNextDesignRevision(design);

/** 依頼中の再承認があるか（制作・品質の関門が使う。`designApproved` は変えず別の判定を足す。P-17） */
export const designRefinePending = (p: { design?: unknown } | null | undefined): boolean => designRefineIsRequested(p?.design);

/* ---------- 手直しの系列の参照（すべて projects/{pid} の下。designVersions の下に置かない＝SO-SEC-HIO-10。ID はサーバーが組む） ---------- */
export const refineRootRef = (db: Firestore, pid: string, root: number) => db.doc(`projects/${pid}/designRefine/r${root}`);
export const refinePageRef = (db: Firestore, pid: string, root: number, pageKey: string) => db.doc(`projects/${pid}/designRefine/r${root}/pages/${pageKey}`);
export const refineRevRef = (db: Firestore, pid: string, root: number, pageKey: string, k: number) => db.doc(`projects/${pid}/designRefine/r${root}/pages/${pageKey}/revs/${k}`);
export const refineHtmlRef = (db: Firestore, pid: string, root: number, sha: string) => db.doc(`projects/${pid}/designRefine/r${root}/html/${sha}`);
export const refineReqRef = (db: Firestore, pid: string, root: number, qHex40: string) => db.doc(`projects/${pid}/designRefine/r${root}/req/q-${qHex40}`);
export const refineAckRef = (db: Firestore, pid: string, root: number, rev: number) => db.doc(`projects/${pid}/designRefine/r${root}/ack/r${rev}`);
export const refineRateRef = (db: Firestore, pid: string) => db.doc(`projects/${pid}/designRefineMeta/rate`);

/** 要約の状態（キー無し＝none） */
export function summaryStatus(p: DesignProject): DesignStatus | 'none' | 'invalid' {
  const s = p.design?.status;
  if (p.design === undefined || p.design === null || s === undefined) return 'none';
  return s === 'draft' || s === 'requested' || s === 'approved' ? s : 'invalid';
}

/* ---------- TX の中の認可（Q-20・H-1） ---------- */

export interface Actor { uid: string; role: Caller['role']; name: string; email: string }

/** 検証済みトークンのメール（無ければ空。resolveCaller が無ければ role none にしている） */
export const tokenEmail = (auth: { token?: { email?: unknown } }): string => (typeof auth.token?.email === 'string' ? auth.token.email : '');

/**
 * TX で読んだアカウントが、TX 外の resolveCaller の判定のまま有効か（無効化・役割の変更・メールの付け替えが交差しても通さない）。
 * role none（未確認メール・不一致・無効）は常に拒否
 */
export function assertActiveAccount(caller: Caller, email: string, accSnap: DocumentSnapshot): Actor {
  if (caller.role === 'none') throw denied();
  const a = accSnap.data();
  if (!accSnap.exists || !a || a.status !== 'active' || a.role !== caller.role || a.email !== email || email.length === 0) throw denied();
  return { uid: caller.uid, role: caller.role, name: typeof a.name === 'string' ? a.name : '', email };
}

/** archived を固定の reason にする（assertCanEdit の 'project-archived' を DesignReason へ） */
function archivedAs(fn: () => void): void {
  try {
    fn();
  } catch (e) {
    if (e instanceof HttpsError && e.code === 'failed-precondition') throw precondition('archived');
    throw e;
  }
}

/** 編集・依頼・取り下げ・やり直し: admin（担当外を含む）か担当の開発者。お客様・担当外・協力会社・無効は不可。archived 不可 */
export function assertDesignEditor(caller: Caller, email: string, pSnap: DocumentSnapshot, accSnap: DocumentSnapshot): { p: DesignProject; actor: Actor } {
  const p = pSnap.exists ? (pSnap.data() as DesignProject) : undefined;
  archivedAs(() => assertCanEdit(caller, p));
  const actor = assertActiveAccount(caller, email, accSnap);
  return { p: p as DesignProject, actor };
}

/**
 * 社内の編集者: assertDesignEditor に加え、開発者は accounts.affiliation が 'internal' であること（協力会社・未設定は不可。admin は所属を見ない）。
 * AI 版の依頼・取り下げ・下書きに戻す・メモだけが使う（P-8）。assertDesignEditor 本体と build・quality・save・designRequest の認可は変えない。
 * 所属は TX で読んだ accounts から決める（トークンの主張を使わない）。不可は他の拒否と同じ permission-denied（存在や理由を漏らさない）
 */
export function assertInHouseDesignEditor(caller: Caller, email: string, pSnap: DocumentSnapshot, accSnap: DocumentSnapshot): { p: DesignProject; actor: Actor } {
  const r = assertDesignEditor(caller, email, pSnap, accSnap);
  if (caller.role !== 'admin' && accSnap.data()?.affiliation !== 'internal') throw denied();
  return r;
}

/** お客様本人（role client かつ TX で読んだ accounts.projectId == pid）。他案件のお客様・開発者・admin は不可。archived 不可 */
export function assertProjectClient(caller: Caller, email: string, pid: string, pSnap: DocumentSnapshot, accSnap: DocumentSnapshot): { p: DesignProject; actor: Actor } {
  if (caller.role !== 'client' || !pSnap.exists) throw denied();
  const actor = assertActiveAccount(caller, email, accSnap);
  if (accSnap.data()?.projectId !== pid) throw denied();
  const p = pSnap.data() as DesignProject;
  if (p.archived === true) throw precondition('archived');
  return { p, actor };
}

/** 代理: admin だけ（担当外の admin も可＝既存の代理と同じ）。archived 不可 */
export function assertProxyAdmin(caller: Caller, email: string, pSnap: DocumentSnapshot, accSnap: DocumentSnapshot): { p: DesignProject; actor: Actor } {
  if (caller.role !== 'admin') throw denied();
  return assertDesignEditor(caller, email, pSnap, accSnap);
}

/* ---------- 前提 ---------- */

/** 要件定義書の承認記録の ID（requirements-r{N}-approve）。文書パスに入れる前に形を確かめる */
const REQ_APPROVAL_ID = /^requirements-r(\d{1,4})-approve$/;

/** 要件定義書が approved で、承認記録の ID が今の版の approve であること（sitemapRequest.ts の approvedRequirements と同じ判定） */
export function approvedRequirements(p: DesignProject): { approvalId: string; revision: number } | null {
  const r = (p.requirements ?? {}) as Record<string, unknown>;
  if (r.status !== 'approved' || typeof r.revision !== 'number' || !Number.isInteger(r.revision)) return null;
  const id = r.approvalId;
  if (typeof id !== 'string') return null;
  const m = REQ_APPROVAL_ID.exec(id);
  if (!m || Number(m[1]) !== r.revision) return null;
  return { approvalId: id, revision: r.revision };
}

/** サイトマップが approved で、承認した版の番号と contentHash（E-6 の前提） */
export function approvedSitemap(p: DesignProject): { revision: number; contentHash: string } | null {
  const s = p.sitemap;
  if (!s || s.status !== 'approved') return null;
  const rev = s.approvedRevision;
  if (typeof rev !== 'number' || !Number.isInteger(rev) || rev < 1 || s.revision !== rev) return null;
  if (typeof s.contentHash !== 'string' || !/^[0-9a-f]{64}$/.test(s.contentHash)) return null;
  return { revision: rev, contentHash: s.contentHash };
}

/**
 * 既にある承認記録が、今の依頼と同じ内容か（重複の判定。sec r3 LOW: 重複は何も書き換えず、actorUid も一致すること）。
 * expected の各キーが記録と厳密に同じときだけ true
 */
/** design/internal.basis が今の前提（サイトマップの版とハッシュ・要件定義書の版・回答の editSeq）と同じか（submit の ai-copy-stale と requestDesignCopy の reused で共用） */
export function sameDesignBasis(
  a: unknown, b: { sitemapRevision: number; sitemapContentHash: string; reqRevision: number; answersSeq: number },
): boolean {
  if (!a || typeof a !== 'object') return false;
  const x = a as Record<string, unknown>;
  return x.sitemapRevision === b.sitemapRevision && x.sitemapContentHash === b.sitemapContentHash
    && x.reqRevision === b.reqRevision && x.answersSeq === b.answersSeq;
}

export function recordMatches(existing: unknown, expected: Record<string, unknown>): boolean {
  if (!existing || typeof existing !== 'object') return false;
  const e = existing as Record<string, unknown>;
  return Object.entries(expected).every(([k, v]) => e[k] === v);
}
