/**
 * designRefine（onCall。採用デザインの手直し: 状態・取り込み・戻す。IMPL_PLAN_STUDIO_HTML_IO U2・REQ §5・§7・§9・§10・DATA §2・§9・THREAT SO-SEC-HIO-01/05/07/08/09/18）。
 * 入力は op ごとの許可リストだけ（strictInput）: status {projectId} ／ import {projectId, pageKey, html, expectCurSha, requestId, confirmReviewed} ／ revert {projectId, pageKey, toRev, expectCurSha, requestId}。
 * - 段取り（PR r1 DBA-M4）: ①入力の検査 ②認可（admin・担当の社内開発者）と早い拒否 ③**TX の外**: 根の版の目録を読み、正規化・検査（normalizeRefineImport ＋ unsafeAfterHtml）・画像の確認（根の版の aiImg）
 *   ④**TX の中**: project・account・系列の頭・ページ・rate・冪等の鍵・html の存在を読み直し → refinePolicy → 冪等の照合（fp。expectCurSha より先）→ unchanged → expectCurSha → 書く。TX が再試行されても正規化はやり直さない
 * - 冪等の鍵（DATA §2.7）: designRefine/r{N}/req/q-{sha256(uid:requestId) 先頭 40 桁}。fp = sha256(op:pageKey:(htmlSha | rev:toRev))。同じ鍵・違う fp は invalid-argument(request-reuse)。unchanged は何も書かない（鍵も）
 * - 承認版・承認記録・要約・作業中の 3 案・meta/lock・台帳は 1 バイトも変えない（AI を呼ばない）
 * - ログ・記録・エラーの details に HTML・本文・ファイル名を出さない（SO-SEC-HIO-18）。出すのは op・pid・root・pageKey・uid・reason・codes・件数・bytes だけ
 * - 配線（functions/src/design/index.ts・index.ts の export）は U7
 */
import { createHash } from 'node:crypto';
import { Timestamp, type DocumentSnapshot, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { errorCodeOf } from '../ai/log';
import { isStudioAiPageKey } from '../ai/shared/studioAiPage';
import { isStudioImageDoc, studioImageRefs } from '../ai/shared/studioAiImages';
import { designVersionSource } from '../ai/shared/studioDesignVersion';
import {
  REFINE_LIMITS, REFINE_SCHEMA_VERSION, refineRevisionsLeft, refineRootOf, refinePolicy, type RefineMode, type RefineOp, type RefinePolicyInput, type RefineReason,
} from '../ai/shared/studioRefine';
import { copyHtmlForVersion, sha256Utf8, versionHtmlRef } from './versionCopy';
import { normalizeRefineImport, refineStoreGate, type RefineFixed } from '../ai/shared/studioRefineHtml';
import { unsafeAfterHtml } from '../present/afterHtml';
import { parseStudioHtmlIo, refineCustomerVisible } from '../studioAi/flags';
import {
  accountRef, assertActiveAccount, assertInHouseDesignEditor, failureFields, invalid, isObj, precondition, projectIdOf, projectRef, refineHtmlRef, refinePageRef, refineRateRef,
  refineReqRef, refineRevRef, refineRootRef, strictInput, tokenEmail, versionRef, type DesignDeps, type DesignProject, type Obj,
} from './common';

/** deps.flags は STUDIO_AI_MODE、deps.htmlIo は STUDIO_HTML_IO（どちらも呼び出しごとに読む。U7 が design/index.ts で渡す）。不明・無し＝off（fail-closed） */
export type DesignRefineDeps = DesignDeps & { flags?: { mode?: unknown }; htmlIo?: unknown };

/** prevSha = 今の承認版（根の版または再承認の版）のページの sha。再承認の依頼の「変わったページ」はこれと比べる（submitRefine と同じ基準）。rootSha は根の版（第 0 版） */
export interface RefineStatusPage {
  pageKey: string; cur: number; curSha: string; rootSha: string; prevSha: string;
  /** 写した後（neutralizeLinks → 連絡先の置き換え。submitRefine と同じ copyHtmlForVersion）の sha が prevSha と違うか＝再承認の「変わったページ」。curSha = prevSha なら false（HTML を読まない）。読めない・壊れているときは true（submitRefine が pages-not-ready で止める） */
  changed: boolean;
}
export interface DesignRefineStatusOutput {
  mode: RefineMode;
  /** 取り込み・戻すが今できるか（できない理由は reason） */
  usable: boolean;
  reason: RefineReason | null;
  /** 再承認の版をお客様に見せる見込み（STUDIO_HTML_IO=on かつ STUDIO_AI_MODE=on） */
  customerVisible: boolean;
  revisionsLeft: number;
  rootRevision: number | null;
  /** 今の承認版の番号（比較表示が承認版の HTML を読む）。承認版が無い・壊れていれば null */
  approvedRevision: number | null;
  pages: RefineStatusPage[];
}
export interface DesignRefineWriteOutput {
  /** 今の手直しの版の番号と sha（unchanged なら変わっていない今の値） */
  k: number;
  sha: string;
  bytes: number;
  unchanged: boolean;
  /** 同じ requestId の再送で前の結果を返したとき */
  replayed?: boolean;
  fixed: RefineFixed[];
  contacts: number;
  refs: number;
  rootRevision: number;
}
export type DesignRefineOutput = DesignRefineStatusOutput | DesignRefineWriteOutput;

type Input =
  | { op: 'status'; projectId: string }
  | { op: 'import'; projectId: string; pageKey: string; html: string; expectCurSha: string; requestId: string; confirmReviewed: boolean }
  | { op: 'revert'; projectId: string; pageKey: string; toRev: number; expectCurSha: string; requestId: string };

const KEYS = {
  status: { all: ['op', 'projectId'], req: ['op', 'projectId'] },
  import: { all: ['op', 'projectId', 'pageKey', 'html', 'expectCurSha', 'requestId', 'confirmReviewed'], req: ['op', 'projectId', 'pageKey', 'html', 'expectCurSha', 'requestId', 'confirmReviewed'] },
  revert: { all: ['op', 'projectId', 'pageKey', 'toRev', 'expectCurSha', 'requestId'], req: ['op', 'projectId', 'pageKey', 'toRev', 'expectCurSha', 'requestId'] },
} as const;
const HEX64 = /^[0-9a-f]{64}$/;
const REQUEST_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** 入力の検査（DB を読まない）。余分なキー（uid・role・origin・版の番号・時刻など）は invalid-argument */
export function parseDesignRefine(data: unknown): Input {
  if (!isObj(data)) throw invalid({ field: 'input', code: 'shape' });
  const op = data.op;
  if (op !== 'status' && op !== 'import' && op !== 'revert') throw invalid({ field: 'op', code: 'shape' });
  const k = KEYS[op];
  const d = strictInput(data, k.all, k.req);
  const projectId = projectIdOf(d);
  if (op === 'status') return { op, projectId };
  if (typeof d.pageKey !== 'string' || !isStudioAiPageKey(d.pageKey)) throw invalid({ field: 'pageKey', code: 'shape' });
  if (typeof d.expectCurSha !== 'string' || !HEX64.test(d.expectCurSha)) throw invalid({ field: 'expectCurSha', code: 'shape' });
  if (typeof d.requestId !== 'string' || !REQUEST_ID_RE.test(d.requestId)) throw invalid({ field: 'requestId', code: 'shape' });
  if (op === 'import') {
    if (typeof d.html !== 'string') throw invalid({ field: 'html', code: 'shape' });
    if (typeof d.confirmReviewed !== 'boolean') throw invalid({ field: 'confirmReviewed', code: 'shape' });
    return { op, projectId, pageKey: d.pageKey, html: d.html, expectCurSha: d.expectCurSha, requestId: d.requestId, confirmReviewed: d.confirmReviewed };
  }
  const toRev = d.toRev;
  if (typeof toRev !== 'number' || !Number.isSafeInteger(toRev) || toRev < 0 || toRev >= REFINE_LIMITS.maxHistory) throw invalid({ field: 'toRev', code: 'range' });
  return { op, projectId, pageKey: d.pageKey, toRev, expectCurSha: d.expectCurSha, requestId: d.requestId };
}

/* ---------- 小さな部品 ---------- */

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const denied = () => new HttpsError('permission-denied', 'not allowed');
const isInt = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min;
const modeOf = (v: unknown): RefineMode => (v === 'on' || v === 'internal' ? v : 'off');
const auditRef = (db: Firestore, pid: string, root: number) => db.collection(`projects/${pid}/designRefine/r${root}/audit`).doc();

/** 検査の理由（入力の中身に関わる拒否）は invalid-argument、状態の拒否は failed-precondition、権限は permission-denied */
const VALIDATION_REASONS: readonly RefineReason[] = ['shape', 'too-large', 'too-complex', 'not-confirmed', 'unsafe-html', 'no-csp', 'image-new', 'image-missing'];
function refineError(reason: RefineReason, extra: Obj = {}): HttpsError {
  if (reason === 'permission-denied') return denied();
  if (reason === 'rate-limited') return new HttpsError('resource-exhausted', reason, { reason });
  const details = { reason, ...extra };
  return new HttpsError(VALIDATION_REASONS.includes(reason) ? 'invalid-argument' : 'failed-precondition', reason, details);
}

interface RootInfo {
  approvedRev: number;
  root: number;
  selected: string;
  /** 根の版の pages[]（pageKey → 採用案の sha）と、今の承認版の同じページの sha（prevSha。承認版が根の版なら sha と同じ） */
  pages: { pageKey: string; sha: string; prevSha: string }[];
  approvedSource: 'template' | 'studio-ai' | 'unknown' | null;
}
type RootResult = { ok: true; info: RootInfo } | { ok: false; reason: RefineReason; approvedSource: RootInfo['approvedSource'] };

/**
 * 承認版の目録 → 根の版（不変の文書だけを読む。TX の外でよい）。design.approvedRevision が指す版が AI 版（根・再承認の版）でなければ legacy-version、
 * 版が無い・壊れていれば not-approved。根の目録の pages[] から採用案（design.selected）の sha を取る
 */
async function loadRoot(db: Firestore, pid: string, design: Obj): Promise<RootResult> {
  const approvedRev = design.approvedRevision;
  if (!isInt(approvedRev, 1)) return { ok: false, reason: 'not-approved', approvedSource: null };
  const aSnap = await versionRef(db, pid, approvedRev).get();
  if (!aSnap.exists) return { ok: false, reason: 'not-approved', approvedSource: null };
  const approvedSource = designVersionSource(aSnap.data());
  const r = refineRootOf(aSnap.data());
  if (!r.ok) return { ok: false, reason: r.reason, approvedSource };
  const rSnap = r.root === approvedRev ? aSnap : await versionRef(db, pid, r.root).get();
  const m = rSnap.data();
  if (!rSnap.exists || !isObj(m) || m.source !== 'studio-ai' || m.kind !== undefined || m.revision !== r.root) return { ok: false, reason: 'not-approved', approvedSource };
  const selected = design.selected;
  if (typeof selected !== 'string' || !Array.isArray(m.offered) || !m.offered.includes(selected) || !Array.isArray(m.pages)) return { ok: false, reason: 'not-approved', approvedSource };
  const shaOf = (pg: unknown): string | null => {
    const html = isObj(pg) && isObj(pg.html) ? (pg.html[selected] as unknown) : undefined;
    return isObj(html) && typeof html.sha === 'string' && HEX64.test(html.sha) ? html.sha : null;
  };
  const prevByKey = new Map<string, string>();
  const am = aSnap.data();
  if (isObj(am) && Array.isArray(am.pages)) for (const pg of am.pages as unknown[]) { const s = shaOf(pg); if (isObj(pg) && typeof pg.pageKey === 'string' && s) prevByKey.set(pg.pageKey, s); }
  const pages: { pageKey: string; sha: string; prevSha: string }[] = [];
  for (const pg of m.pages as unknown[]) {
    const sha = shaOf(pg);
    if (!isObj(pg) || typeof pg.pageKey !== 'string' || !sha) return { ok: false, reason: 'not-approved', approvedSource };
    const prevSha = r.root === approvedRev ? sha : prevByKey.get(pg.pageKey);
    if (!prevSha) return { ok: false, reason: 'not-approved', approvedSource };
    pages.push({ pageKey: pg.pageKey, sha, prevSha });
  }
  return { ok: true, info: { approvedRev, root: r.root, selected, pages, approvedSource } };
}

interface Ctx { deps: DesignRefineDeps; db: Firestore; pid: string; caller: { uid: string; role: 'admin' | 'developer' | 'client' | 'none' }; email: string; htmlIo: RefineMode; studioMode: RefineMode }

/** 判定の入力の共通部分（TX の値で呼ぶ） */
function policyBase(c: Ctx, op: RefineOp, p: DesignProject, acc: Obj, root: RootResult, pageKnown: boolean | undefined): RefinePolicyInput {
  const members = p.memberUids;
  return {
    op, role: c.caller.role, affiliation: acc.affiliation, assigned: Array.isArray(members) && members.includes(c.caller.uid),
    mode: c.htmlIo, studioMode: c.studioMode, archived: p.archived === true,
    design: isObj(p.design) ? p.design : {}, approvedSource: root.ok ? root.info.approvedSource : root.approvedSource,
    buildStatus: isObj((p as Obj).build) ? ((p as Obj).build as Obj).status : undefined, baseApproved: true, pageKnown,
  };
}

/** 下書きに戻した後（status が approved でない）の古い系列: 系列の頭が残っているので base-not-approved（無ければ not-approved のまま） */
function baseGone(design: Obj, headExists: boolean): boolean {
  return design.status !== 'approved' && headExists;
}

/* ---------- 本体 ---------- */

export async function handleDesignRefine(req: { auth?: AuthLike | null; data: unknown }, deps: DesignRefineDeps): Promise<DesignRefineOutput> {
  const started = deps.now();
  if (!req.auth) throw new HttpsError('unauthenticated', 'sign-in required');
  const base: Obj = { event: 'design.refine', uid: req.auth.uid };
  let input: Input;
  try {
    input = parseDesignRefine(req.data);
  } catch (e) {
    deps.log.info('design.refine', { ...base, status: 'rejected', errorCode: (e as HttpsError).code, ...failureFields(e) });
    throw e;
  }
  const logBase: Obj = { ...base, op: input.op, pid: input.projectId, ...('pageKey' in input ? { pageKey: input.pageKey } : {}) };
  try {
    const caller = await resolveCaller(deps.db, req.auth);
    const c: Ctx = { deps, db: deps.db, pid: input.projectId, caller, email: tokenEmail(req.auth), htmlIo: parseStudioHtmlIo(deps.htmlIo), studioMode: modeOf(deps.flags?.mode) };
    const out = input.op === 'status' ? await runStatus(c) : await runWrite(c, input, logBase);
    deps.log.info('design.refine', { ...logBase, status: 'ok', durationMs: deps.now() - started, ...('unchanged' in out ? { result: out.unchanged ? 'unchanged' : out.replayed ? 'replayed' : 'saved', k: out.k, bytes: out.bytes, refs: out.refs, contacts: out.contacts, fixed: out.fixed.length, root: out.rootRevision } : { usable: out.usable }) });
    return out;
  } catch (e) {
    if (e instanceof HttpsError) {
      deps.log.info('design.refine', { ...logBase, status: 'rejected', errorCode: e.code, durationMs: deps.now() - started, ...failureFields(e), ...(Array.isArray((e.details as Obj | undefined)?.codes) ? { codes: (e.details as Obj).codes } : {}) });
      throw e;
    }
    // 想定外の失敗: 種別だけ（message・スタックは出さない）
    deps.log.error('design.refine', { ...logBase, status: 'error', errorCode: errorCodeOf(e), durationMs: deps.now() - started });
    throw new HttpsError('internal', 'internal');
  }
}

/* ---------- status ---------- */

async function runStatus(c: Ctx): Promise<DesignRefineStatusOutput> {
  const { db, pid } = c;
  const [pSnap, accSnap] = await Promise.all([projectRef(db, pid).get(), accountRef(db, c.caller.uid).get()]);
  if (!pSnap.exists) throw denied();
  assertActiveAccount(c.caller, c.email, accSnap);
  const p = pSnap.data() as DesignProject;
  const acc = accSnap.data() ?? {};
  const pol0 = policyBase(c, 'status', p, acc, { ok: false, reason: 'not-approved', approvedSource: null }, undefined);
  if (refinePolicy(pol0).ok === false) throw denied(); // admin・担当の開発者（協力会社を含む）だけ
  const design: Obj = isObj(p.design) ? p.design : {};
  const customerVisible = refineCustomerVisible(c.htmlIo, { mode: c.studioMode });
  const out: DesignRefineStatusOutput = { mode: c.htmlIo, usable: false, reason: null, customerVisible, revisionsLeft: refineRevisionsLeft(design), rootRevision: null, approvedRevision: null, pages: [] };
  const root = await loadRoot(db, pid, design);
  const headExists = root.ok ? (await refineRootRef(db, pid, root.info.root).get()).exists : false;
  if (root.ok) { out.rootRevision = root.info.root; out.approvedRevision = root.info.approvedRev; }
  // 取り込み・戻すが今できるか（対象ページ・expectCurSha・rate は見ない）
  let reason: RefineReason | null;
  if (root.ok && baseGone(design, headExists)) reason = 'base-not-approved';
  else {
    const pol = refinePolicy({ ...policyBase(c, 'import', p, acc, root, undefined) });
    reason = pol.ok ? (root.ok ? null : root.reason) : pol.reason;
  }
  out.usable = reason === null;
  out.reason = reason;
  // 系列を出すのは、使えない理由が機能・承認の有無でないとき（読むだけの画面のため。off・未承認・旧方式には出さない）。
  // 協力会社の開発者は「見るだけ」: 操作の権限が無い（permission-denied）だけなら、機能・承認の状態は社内の開発者として判定し、通れば系列を出す（usable:false・reason は permission-denied のまま）
  const hide: (RefineReason | null)[] = ['disabled', 'not-approved', 'legacy-version'];
  let viewReason = reason;
  if (reason === 'permission-denied' && root.ok) {
    const vp = refinePolicy({ ...policyBase(c, 'import', p, acc, root, undefined), affiliation: 'internal' });
    viewReason = vp.ok ? null : vp.reason;
  }
  if (!root.ok || hide.includes(viewReason)) return out;
  out.pages = await readSeries(db, pid, root.info);
  await markChanged(db, pid, root.info, out.pages);
  return out;
}

/**
 * 連絡先の置き換えは長い文字の連続に二乗で遅い（40,000 文字で約 1 秒）ので、ブラウザではなくここ（サーバー）で 1 回だけ計算する。
 * 写した後の sha は curSha（内容アドレス）だけで決まるので、curSha で覚える（インスタンス内。上限つき）。curSha = prevSha のページは読まない
 */
const COPY_SHA_MEMO = new Map<string, string>();
const COPY_SHA_MEMO_MAX = 500;
async function markChanged(db: Firestore, pid: string, info: RootInfo, pages: RefineStatusPage[]): Promise<void> {
  for (const pg of pages) {
    if (pg.curSha === pg.prevSha) { pg.changed = false; continue; }
    let copied = COPY_SHA_MEMO.get(pg.curSha);
    if (copied === undefined) {
      let snap = await refineHtmlRef(db, pid, info.root, pg.curSha).get();
      if (!snap.exists && pg.curSha === pg.rootSha) snap = await versionHtmlRef(db, pid, info.root, pg.rootSha).get(); // submitRefine の preparePage と同じ探し方
      const sd = snap.data();
      const html = snap.exists && isObj(sd) ? sd.html : undefined;
      if (typeof html !== 'string') { pg.changed = true; continue; }
      copied = sha256Utf8(copyHtmlForVersion(html).html);
      if (COPY_SHA_MEMO.size >= COPY_SHA_MEMO_MAX) COPY_SHA_MEMO.clear();
      COPY_SHA_MEMO.set(pg.curSha, copied);
    }
    pg.changed = copied !== pg.prevSha;
  }
}

/** 系列のページ一覧（無いページは第 0 版）。系列を改ざんした形（頭・ページ・最新の版の食い違い）は state で拒否する（HIO-TEST-02 の読み口） */
async function readSeries(db: Firestore, pid: string, info: RootInfo): Promise<RefineStatusPage[]> {
  const headSnap = await refineRootRef(db, pid, info.root).get();
  if (headSnap.exists) {
    const h = headSnap.data() ?? {};
    if (h.rootRevision !== info.root || h.variant !== info.selected) throw precondition('state');
  }
  const snaps = await db.collection(`projects/${pid}/designRefine/r${info.root}/pages`).get();
  const byKey = new Map<string, Obj>();
  for (const d of snaps.docs) {
    if (!info.pages.some((pg) => pg.pageKey === d.id)) throw precondition('state'); // 合意範囲の外のページ
    byKey.set(d.id, d.data() as Obj);
  }
  const out: RefineStatusPage[] = [];
  const need: { i: number; pageKey: string; cur: number }[] = [];
  for (const pg of info.pages) {
    const d = byKey.get(pg.pageKey);
    if (!d) { out.push({ pageKey: pg.pageKey, cur: 0, curSha: pg.sha, rootSha: pg.sha, prevSha: pg.prevSha, changed: false }); continue; }
    if (!pageDocOk(d, pg.pageKey, pg.sha)) throw precondition('state');
    out.push({ pageKey: pg.pageKey, cur: d.cur as number, curSha: d.curSha as string, rootSha: pg.sha, prevSha: pg.prevSha, changed: false });
    if ((d.cur as number) > 0) need.push({ i: out.length - 1, pageKey: pg.pageKey, cur: d.cur as number });
  }
  if (need.length) {
    const revs = await db.getAll(...need.map((n) => refineRevRef(db, pid, info.root, n.pageKey, n.cur)), { fieldMask: ['htmlSha', 'k'] });
    revs.forEach((r, j) => {
      const row = out[need[j].i];
      const rd = r.data();
      // 最新の版が無い・sha が違う（cur と revs の食い違い）は壊れた系列
      if (!r.exists || !rd || rd.htmlSha !== row.curSha || rd.k !== row.cur) throw precondition('state');
    });
  }
  return out;
}

/** ページ文書の形（cur=0 なら curSha=rootSha。rootSha は根の版の値と同じ） */
function pageDocOk(d: Obj, pageKey: string, rootSha: string): boolean {
  if (d.pageKey !== pageKey || d.rootSha !== rootSha || !isInt(d.cur, 0) || d.cur > REFINE_LIMITS.maxHistory) return false;
  if (typeof d.curSha !== 'string' || !HEX64.test(d.curSha)) return false;
  return d.cur !== 0 || d.curSha === rootSha;
}

/* ---------- import / revert ---------- */

/** TX の外で決まる中身（入力と不変の物だけ。TX が再試行されてもやり直さない） */
interface Prepared {
  sha: string; html: string; bytes: number; refs: string[]; fixed: RefineFixed[]; contacts: number;
  /** fp の後ろ半分: import は htmlSha、revert は 'rev:' + toRev */
  fpTail: string;
  origin: 'import' | 'revert'; revertTo?: number;
}

async function runWrite(c: Ctx, input: Exclude<Input, { op: 'status' }>, logBase: Obj): Promise<DesignRefineWriteOutput> {
  const { db, pid } = c;
  // ②認可（TX の外の早い拒否。権威は TX の中）
  const [pSnap0, accSnap0] = await Promise.all([projectRef(db, pid).get(), accountRef(db, c.caller.uid).get()]);
  const { p: p0 } = assertInHouseDesignEditor(c.caller, c.email, pSnap0, accSnap0);
  const acc0 = accSnap0.data() ?? {};
  const design0: Obj = isObj(p0.design) ? p0.design : {};
  const root0 = await loadRoot(db, pid, design0);
  const page0 = root0.ok ? root0.info.pages.find((pg) => pg.pageKey === input.pageKey) : undefined;
  const early = (rt: RootResult, headExists: boolean) => {
    if (rt.ok && baseGone(design0, headExists)) throw refineError('base-not-approved');
    const pol = refinePolicy(policyBase(c, input.op, p0, acc0, rt, rt.ok ? page0 !== undefined : undefined));
    if (!pol.ok) throw refineError(pol.reason);
    if (!rt.ok) throw refineError(rt.reason);
  };
  early(root0, root0.ok ? (await refineRootRef(db, pid, root0.info.root).get()).exists : false);
  if (!root0.ok || !page0) throw denied(); // early が通した後でも念のため（型の絞り込み）
  const info = root0.info;

  // ③ TX の外の仕事
  if (input.op === 'import' && input.confirmReviewed !== true) throw refineError('not-confirmed');
  const prep = input.op === 'import' ? await prepareImport(c, input.html, info) : await prepareRevert(c, input.toRev, input.pageKey, info, page0.sha);
  const fp = sha256(`${input.op}:${input.pageKey}:${prep.fpTail}`);
  const qHex = sha256(`${c.caller.uid}:${input.requestId}`).slice(0, 40);

  // ④ TX
  const refs = {
    project: projectRef(db, pid), account: accountRef(db, c.caller.uid), head: refineRootRef(db, pid, info.root), page: refinePageRef(db, pid, info.root, input.pageKey),
    rate: refineRateRef(db, pid), req: refineReqRef(db, pid, info.root, qHex), html: refineHtmlRef(db, pid, info.root, prep.sha),
  };
  const result = await db.runTransaction((tx) => txWrite(tx, c, input, info, page0.sha, prep, fp, refs, logBase));
  return result;
}

async function prepareImport(c: Ctx, raw: string, info: RootInfo): Promise<Prepared> {
  const norm = await normalizeRefineImport(raw);
  if (!norm.ok) throw refineError(norm.reason, { codes: norm.codes, ...(norm.fixed.length ? { fixed: norm.fixed } : {}) });
  // 保存直前の二重の関所（検査＝保存。関数は変えない。もう一つの検査 unsafeAfterHtml を必ず通す）
  if (unsafeAfterHtml(norm.html)) throw refineError('unsafe-html', { codes: [] });
  await assertImagesUsable(c, norm.refs, info.root);
  return { sha: norm.sha, html: norm.html, bytes: norm.bytes, refs: norm.refs, fixed: norm.fixed, contacts: norm.contacts, fpTail: norm.sha, origin: 'import' };
}

async function prepareRevert(c: Ctx, toRev: number, pageKey: string, info: RootInfo, rootSha: string): Promise<Prepared> {
  const { db, pid } = c;
  let sha = rootSha;
  if (toRev > 0) {
    const r = await refineRevRef(db, pid, info.root, pageKey, toRev).get();
    const d = r.data();
    if (!r.exists || !d || typeof d.htmlSha !== 'string' || !HEX64.test(d.htmlSha)) throw invalid({ field: 'toRev', code: 'range' });
    sha = d.htmlSha;
  }
  // 本体: 系列の html を先に、無ければ根の版の aiHtml（第 0 版）から。sha を再計算して照合し、関所をもう一度通す（検査した物＝保存する物）
  let hs = await refineHtmlRef(db, pid, info.root, sha).get();
  if (!hs.exists) hs = await versionRef(db, pid, info.root).collection('aiHtml').doc(sha).get();
  const html = hs.data()?.html;
  if (typeof html !== 'string' || sha256(html) !== sha) throw precondition('state');
  const gate = refineStoreGate(html);
  if (!gate.ok || unsafeAfterHtml(html)) throw refineError(gate.ok ? 'unsafe-html' : gate.reason, { codes: gate.ok ? [] : gate.codes });
  const refs = studioImageRefs(html);
  await assertImagesUsable(c, refs, info.root);
  return { sha, html, bytes: Buffer.byteLength(html, 'utf8'), refs, fixed: [], contacts: 0, fpTail: `rev:${toRev}`, origin: 'revert', revertTo: toRev };
}

/** R-6: 参照 ≤ 20。R-3: 全部が根の版の aiImg にあり isStudioImageDoc を通る（getAll・fieldMask。画像の本体は読まない）。不足は image-missing（枚数だけ） */
async function assertImagesUsable(c: Ctx, refs: string[], root: number): Promise<void> {
  if (refs.length > 20) throw refineError('too-complex', { count: refs.length });
  if (refs.length === 0) return;
  const col = versionRef(c.db, c.pid, root).collection('aiImg');
  const snaps = await c.db.getAll(...refs.map((s) => col.doc(s)), { fieldMask: ['schemaVersion', 'mime', 'w', 'h', 'bytes', 'role', 'source', 'createdAt'] });
  const missing = snaps.filter((s) => !s.exists || !isStudioImageDoc(s.data())).length;
  if (missing > 0) throw refineError('image-missing', { count: missing });
}

interface TxRefs { project: ReturnType<typeof projectRef>; account: ReturnType<typeof accountRef>; head: ReturnType<typeof refineRootRef>; page: ReturnType<typeof refinePageRef>; rate: ReturnType<typeof refineRateRef>; req: ReturnType<typeof refineReqRef>; html: ReturnType<typeof refineHtmlRef> }

async function txWrite(tx: Transaction, c: Ctx, input: Exclude<Input, { op: 'status' }>, info: RootInfo, rootSha: string, prep: Prepared, fp: string, r: TxRefs, _logBase: Obj): Promise<DesignRefineWriteOutput> {
  const { db, pid, deps } = c;
  const now = deps.now();
  const [[pSnap, accSnap, headSnap, pageSnap, rateSnap, reqSnap], [htmlSnap]] = await Promise.all([
    tx.getAll(r.project, r.account, r.head, r.page, r.rate, r.req),
    tx.getAll(r.html, { fieldMask: ['htmlSha256'] }),
  ]) as [DocumentSnapshot[], DocumentSnapshot[]];
  // 認可（役割・affiliation・担当・archived は TX で読んだ値）
  const { p, actor } = assertInHouseDesignEditor(c.caller, c.email, pSnap, accSnap);
  const acc = accSnap.data() ?? {};
  const design: Obj = isObj(p.design) ? p.design : {};
  if (design.approvedRevision !== info.approvedRev || design.selected !== info.selected) {
    // 事前読みの後に承認が動いた（下書きに戻した・別の承認）。下書きに戻した後は base-not-approved
    if (baseGone(design, headSnap.exists)) throw refineError('base-not-approved');
    throw refineError('state-moved');
  }
  if (baseGone(design, headSnap.exists)) throw refineError('base-not-approved');
  const rootOk: RootResult = { ok: true, info };
  // 状態の判定 1（cur に関わらない部分）
  const pol1 = refinePolicy(policyBase(c, input.op, p, acc, rootOk, true));
  if (!pol1.ok) throw refineError(pol1.reason);

  // 系列（改ざんの検出: 頭・ページ・html の形）
  const head = headSnap.exists ? (headSnap.data() as Obj) : null;
  if (head && (head.rootRevision !== info.root || head.variant !== info.selected)) throw precondition('state');
  let cur = 0;
  let curSha = rootSha;
  if (pageSnap.exists) {
    const d = pageSnap.data() as Obj;
    if (!pageDocOk(d, input.pageKey, rootSha)) throw precondition('state');
    cur = d.cur as number;
    curSha = d.curSha as string;
    // 最新の版が無い・sha が違う（cur と revs の食い違い＝系列の改ざん）は state（DATA §2.2 の不変条件）
    if (cur > 0) {
      const [last] = await tx.getAll(refineRevRef(db, pid, info.root, input.pageKey, cur), { fieldMask: ['htmlSha', 'k'] });
      const ld = last.data();
      if (!last.exists || !ld || ld.htmlSha !== curSha || ld.k !== cur) throw precondition('state');
    }
  }
  if (htmlSnap.exists && htmlSnap.data()?.htmlSha256 !== prep.sha) throw precondition('state');

  const outBase = { bytes: prep.bytes, fixed: prep.fixed, contacts: prep.contacts, refs: prep.refs.length, rootRevision: info.root };
  // 冪等（fp。expectCurSha より先＝再送が「先を越された」に見えない）
  if (reqSnap.exists) {
    const q = reqSnap.data() ?? {};
    if (q.fp !== fp) throw new HttpsError('invalid-argument', 'request-reuse', { reason: 'request-reuse' });
    if (!isInt(q.k, 1) || typeof q.sha !== 'string') throw precondition('state');
    return { ...outBase, k: q.k, sha: q.sha, unchanged: false, replayed: true };
  }
  // 今の手直しと同じ中身は何も書かない（鍵も書かない。AC-HIO-06）
  if (prep.sha === curSha) return { ...outBase, k: cur, sha: curSha, unchanged: true };
  if (input.op === 'revert' && prep.revertTo !== undefined && prep.revertTo > cur) throw invalid({ field: 'toRev', code: 'range' });

  // 状態の判定 2（cur に関わる部分）
  const rate = nextRate(rateSnap.data(), c.caller.uid, now);
  const pol2 = refinePolicy({ ...policyBase(c, input.op, p, acc, rootOk, true), historyFull: cur >= REFINE_LIMITS.maxHistory, expectCurMatches: input.expectCurSha === curSha, rateLimited: rate === null });
  if (!pol2.ok) throw refineError(pol2.reason);
  if (rate === null) throw refineError('rate-limited');

  // 書く
  const ts = Timestamp.fromMillis(now);
  const k = cur + 1;
  if (!head) tx.create(r.head, { schemaVersion: REFINE_SCHEMA_VERSION, rootRevision: info.root, variant: info.selected, pageKeys: info.pages.map((pg) => pg.pageKey), createdAt: ts });
  if (!htmlSnap.exists) tx.create(r.html, { schemaVersion: REFINE_SCHEMA_VERSION, html: prep.html, bytes: prep.bytes, htmlSha256: prep.sha, createdAt: ts });
  tx.create(refineRevRef(db, pid, info.root, input.pageKey, k), {
    schemaVersion: REFINE_SCHEMA_VERSION, k, htmlSha: prep.sha, bytes: prep.bytes, imgRefs: prep.refs, origin: prep.origin, ...(prep.revertTo !== undefined ? { revertTo: prep.revertTo } : {}),
    prevSha: curSha, byUid: actor.uid, at: ts,
  });
  tx.set(r.page, { schemaVersion: REFINE_SCHEMA_VERSION, pageKey: input.pageKey, rootSha, cur: k, curSha: prep.sha, updatedAt: ts, updatedBy: actor.uid });
  tx.create(auditRef(db, pid, info.root), {
    schemaVersion: REFINE_SCHEMA_VERSION, op: input.op, pageKey: input.pageKey, k, prevSha: curSha, sha: prep.sha, bytes: prep.bytes, refs: prep.refs.length, fixed: prep.fixed, contacts: prep.contacts,
    result: 'ok', codes: [], ...(prep.revertTo !== undefined ? { revertTo: prep.revertTo } : {}), uid: actor.uid, at: ts,
  });
  tx.set(r.rate, rate);
  tx.create(r.req, { schemaVersion: REFINE_SCHEMA_VERSION, op: input.op, pageKey: input.pageKey, fp, k, sha: prep.sha, at: ts });
  return { ...outBase, k, sha: prep.sha, unchanged: false };
}

/** 10 分の窓で案件 20 回・1 人 20 回（THREAT SO-SEC-HIO-07）。超えるなら null。窓が切れていれば数え直す */
function nextRate(raw: unknown, uid: string, now: number): { windowStartMs: number; count: number; byUid: Record<string, number> } | null {
  const d = isObj(raw) ? raw : {};
  const start = typeof d.windowStartMs === 'number' && Number.isFinite(d.windowStartMs) ? d.windowStartMs : 0;
  const open = start > 0 && now - start >= 0 && now - start < REFINE_LIMITS.rateWindowMs;
  const count = open && typeof d.count === 'number' ? d.count : 0;
  const byUid: Record<string, number> = open && isObj(d.byUid) ? Object.fromEntries(Object.entries(d.byUid).filter(([, v]) => typeof v === 'number')) as Record<string, number> : {};
  const mine = byUid[uid] ?? 0;
  if (count >= REFINE_LIMITS.rateMax || mine >= REFINE_LIMITS.rateMax) return null;
  return { windowStartMs: open ? start : now, count: count + 1, byUid: { ...byUid, [uid]: mine + 1 } };
}

