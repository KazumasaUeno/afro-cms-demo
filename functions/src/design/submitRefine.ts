/**
 * submitDesignRefine（onCall の本体。IMPL_PLAN_STUDIO_HTML_IO U3・DATA_STUDIO_HTML_IO §3・§4・REQ §9A.3・THREAT SO-SEC-HIO-11〜15）。
 * 採用デザインの手直し（系列 designRefine/r{N}）を、お客様へ確認してもらう版（kind:'refine'）にする。入力 {projectId, expectRefineHash, acks:[{pageKey, sha}]}
 * - 版の中身（HTML・ページ・ハッシュ）は**サーバーが自分で読んだ系列**から組む。クライアントの値は一致の照合（expectRefineHash）と ack（{pageKey, sha}）だけ
 * - 認可は assertInHouseDesignEditor（admin・担当の社内開発者）。機能の関門・状態は refinePolicy（共有の純関数）に TX の値を当てる
 * - 段取り: ①事前読み（TX 外。権限・状態・系列の今の組）→②再送の判定（requested ∧ refine.revision===M ∧ 版 r{M} の workHash が今の組と同じ → 何も書かず前の結果）→
 *   ③全ページを versionCopy で写せる形にする（検査 → neutralizeLinks → replaceContactsInHtml → 再検査 → sha。**書く前**）→ 変わったページ・ack・画像を確かめる →
 *   ④全ページを r{M}/aiHtml へ・画像を r{M}/aiImg へ create（TX 外。already-exists は再利用）→⑤TX で①をもう一度行い、同じ状態のときだけ目録・承認記録(submit)・design.refine・ack/r{M} を書く
 * - `changedPages`・`no-changes` は**写した後（連絡先を置き換えた後）の sha** を前の承認版のページの sha と比べて決める（連絡先だけが違うページは「変更あり」にならない）
 * - ack は {pageKey, sha}（変わったページ全部。sha は今の系列の sha と一致）。社内の記録 designRefine/r{N}/ack/r{M} へ（design.refine・承認記録・目録には置かない）
 * - 版の番号は nextDesignRevision（P-7）。上限 50 は 3 案の依頼と共有（revision-limit）
 * - ログに HTML・ack の中身・連絡先を出さない（件数・コード・pageKey だけ）
 */
import { Timestamp, type DocumentSnapshot, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { errorCodeOf } from '../ai/log';
import { refineWorkHashOf } from '../ai/shared/refineWorkHash';
import { OFFERED_DESIGN_IDS } from '../ai/shared/designVariants';
import { isStudioAiPageKey } from '../ai/shared/studioAiPage';
import {
  buildStudioRefineManifest, studioDesignContentHashOf, studioDesignVariantMetas, StudioDesignVersionError, type StudioRefineManifestPage,
} from '../ai/shared/studioDesignVersion';
import { refineStoreGate } from '../ai/shared/studioRefineHtml';
import { designRefineOf, refinePolicy, refineRevisionsLeft, refineRootOf, type RefineMode, type RefineReason } from '../ai/shared/studioRefine';
import { refineCustomerVisible, studioHtmlIoEnabled } from '../studioAi/flags';
import {
  accountRef, approvalRef, approvedSitemap, assertInHouseDesignEditor, conflict, designApprovalId, failureFields, invalid, isObj, nextDesignRevision, precondition,
  projectIdOf, projectRef, recordMatches, refineAckRef, refineHtmlRef, refinePageRef, refineRootRef, strictInput, summaryStatus, summaryUpdate, tokenEmail, versionRef,
  type Actor, type DesignDeps, type DesignProject,
} from './common';
import { prepareVersionHtml, putVersionHtml, putVersionImage, verifiedImage, versionHtmlRef, versionImageRef, type PreparedHtml } from './versionCopy';

export interface SubmitDesignRefineOutput {
  revision: number;
  contentHash: string;
  changedPageCount: number;
  /** 写すときに [連絡先] へ置き換えた件数（変わったページの分。画面が「n 件は確認画面では伏せて表示されます」を出す）。再送（duplicate）では返さない */
  contactsReplaced?: number;
  duplicate?: true;
}
/** deps.flags は STUDIO_AI_MODE、deps.htmlIo は STUDIO_HTML_IO（どちらも design/index.ts が呼び出しごとに読む）。無い・不明は off（fail-closed） */
export type SubmitRefineDeps = DesignDeps & { flags?: { mode?: unknown }; htmlIo?: unknown };

const INPUT_KEYS = ['projectId', 'expectRefineHash', 'acks'] as const;
const ACK_KEYS = ['pageKey', 'sha'] as const;
const HEX64 = /^[0-9a-f]{64}$/;
const MAX_PAGES = 60;
const IMG_CONCURRENCY = 4;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
const reasonError = (reason: RefineReason | 'state', extra: Obj = {}) => new HttpsError('failed-precondition', reason, { reason, ...extra });
const modeOf = (v: unknown): RefineMode => (v === 'internal' || v === 'on' ? v : 'off');

export interface RefineAck { pageKey: string; sha: string }

export function parseSubmitDesignRefine(data: unknown): { projectId: string; expectRefineHash: string; acks: RefineAck[] } {
  const d = strictInput(data, INPUT_KEYS, INPUT_KEYS);
  const projectId = projectIdOf(d);
  if (typeof d.expectRefineHash !== 'string' || !HEX64.test(d.expectRefineHash)) throw invalid({ field: 'expectRefineHash', code: 'shape' });
  if (!Array.isArray(d.acks) || d.acks.length > MAX_PAGES) throw invalid({ field: 'acks', code: 'shape' });
  const seen = new Set<string>();
  const acks = d.acks.map((a: unknown) => {
    const x = strictInput(a, ACK_KEYS, ACK_KEYS);
    if (!isStudioAiPageKey(x.pageKey) || typeof x.sha !== 'string' || !HEX64.test(x.sha) || seen.has(x.pageKey)) throw invalid({ field: 'acks', code: 'shape' });
    seen.add(x.pageKey);
    return { pageKey: x.pageKey, sha: x.sha };
  });
  return { projectId, expectRefineHash: d.expectRefineHash, acks };
}

export { refineWorkHashOf };

/* ---------- 読み（TX の中・外で同じ判定を使うための薄い口） ---------- */

interface Reader { get: (ref: ReturnType<Firestore['doc']>) => Promise<DocumentSnapshot> }
const dbReader = (): Reader => ({ get: (r) => r.get() });
const txReader = (tx: Transaction): Reader => ({ get: (r) => tx.get(r) });

interface SeriesPage {
  pageKey: string; label: string; path: string;
  /** 根の版のページの sha・前の承認版のページの sha・系列の今の sha（'' は壊れている＝写せない） */
  rootSha: string; prevSha: string; curSha: string;
  /** 系列のページ文書が壊れている・根の版と食い違う（写さない。pages-not-ready） */
  broken: boolean;
}
interface View {
  p: DesignProject;
  actor: Actor;
  duplicate: SubmitDesignRefineOutput | null;
  revision: number;
  root: number;
  selected: string;
  approvedRevision: number;
  rootBasis: Obj;
  pages: SeriesPage[];
  seriesHash: string;
  smRevision: number;
  sitemapSame: boolean;
  /** TX の中でもう一度組んで一致を確かめる（事前読みと同じ状態か） */
  sig: string;
}

/** 状態の判定（TX の外・中で同じ）。最初に当たった理由を throw。再送は duplicate を入れて返す */
async function evaluate(rd: Reader, deps: SubmitRefineDeps, db: Firestore, pid: string, caller: { uid: string; role: 'admin' | 'developer' | 'client' | 'none' }, email: string,
  input: ReturnType<typeof parseSubmitDesignRefine>): Promise<View> {
  const [pSnap, accSnap] = await Promise.all([rd.get(projectRef(db, pid)), rd.get(accountRef(db, caller.uid))]);
  // 権限（admin・担当の社内開発者）と archived。他案件・存在しない案件・担当外は同じ permission-denied
  const { p, actor } = assertInHouseDesignEditor(caller, email, pSnap, accSnap);
  // 機能の関門（STUDIO_HTML_IO と STUDIO_AI_MODE の両方が internal / on）。権限の確認の後＝担当外の人に関門の状態を教えない
  if (!studioHtmlIoEnabled(deps.htmlIo, deps.flags)) throw reasonError('disabled');
  const design = obj(p.design);
  if (summaryStatus(p) !== 'approved') throw reasonError('not-approved');
  const approvedRevision = design.approvedRevision;
  if (typeof approvedRevision !== 'number' || !Number.isInteger(approvedRevision) || approvedRevision < 1) throw precondition('state');
  const prevSnap = await rd.get(versionRef(db, pid, approvedRevision));
  if (!prevSnap.exists) throw precondition('state');
  const prev = obj(prevSnap.data());
  const rootOf = refineRootOf(prev);
  if (!rootOf.ok) throw reasonError(rootOf.reason);
  const root = rootOf.root;
  const selected = design.selected;
  if (typeof selected !== 'string' || !(OFFERED_DESIGN_IDS as readonly string[]).includes(selected) || !Array.isArray(prev.offered) || !prev.offered.includes(selected)) throw precondition('state');
  // 根の版（3 案から承認された AI 版）。承認版が再承認の版なら別に読む
  const rootSnap = root === approvedRevision ? prevSnap : await rd.get(versionRef(db, pid, root));
  const rootM = obj(rootSnap.data());
  if (!rootSnap.exists || rootM.source !== 'studio-ai' || rootM.kind !== undefined || rootM.revision !== root || !Array.isArray(rootM.offered) || !rootM.offered.includes(selected) || !Array.isArray(rootM.pages)) throw precondition('state');
  const rootPages = (rootM.pages as unknown[]).map(obj);
  if (rootPages.length < 1 || rootPages.length > MAX_PAGES || rootPages.some((pg) => !isStudioAiPageKey(pg.pageKey))) throw precondition('state');
  const prevByKey = new Map((Array.isArray(prev.pages) ? (prev.pages as unknown[]).map(obj) : []).map((pg) => [pg.pageKey, pg] as const));
  const [headSnap, ...pageSnaps] = await Promise.all([rd.get(refineRootRef(db, pid, root)), ...rootPages.map((pg) => rd.get(refinePageRef(db, pid, root, pg.pageKey as string)))]);
  // 系列の頭が根の版・採用案と食い違う（古い系列・改ざん）は status・取り込みと同じ state（下書きに戻した後は要約が approved でなく、上の not-approved で止まる）
  if (headSnap.exists) { const h = obj(headSnap.data()); if (h.rootRevision !== root || h.variant !== selected) throw precondition('state'); }
  const pages: SeriesPage[] = rootPages.map((pg, i) => {
    const pageKey = pg.pageKey as string;
    const rootSha = String(obj(obj(pg.html)[selected]).sha ?? '');
    const prevSha = String(obj(obj(obj(prevByKey.get(pageKey)).html)[selected]).sha ?? '');
    const ps = pageSnaps[i];
    const d = ps.exists ? obj(ps.data()) : null;
    // 系列のページ文書が無い＝まだ手直ししていない（第 0 版＝根の版のまま）。あるのに形が壊れている・根の版と食い違うページは写せない（curSha ''）
    const curSha = d === null ? rootSha : (typeof d.curSha === 'string' && HEX64.test(d.curSha) ? d.curSha : '');
    const broken = d !== null && (curSha === '' || d.rootSha !== rootSha);
    return { pageKey, label: typeof pg.label === 'string' ? pg.label : '', path: typeof pg.path === 'string' ? pg.path : '', rootSha, prevSha, curSha, broken };
  });
  if (pages.some((pg) => !HEX64.test(pg.rootSha) || !HEX64.test(pg.prevSha))) throw precondition('state');
  const seriesHash = await refineWorkHashOf(pages);
  const smOk = approvedSitemap(p);
  const rootBasis = obj(rootM.basis);
  const sitemapSame = !!smOk && smOk.revision === rootBasis.sitemapRevision && smOk.contentHash === rootBasis.sitemapContentHash;

  // 再送（応答が届かず押し直した等）: requested ∧ refine.revision===M ∧ 版 r{M} の workHash が今の系列の組と同じ ∧ 画面が見ていた組も同じ ∧ 同じ人。何も書かない。
  // 取り下げの後（status 'none'）の同じ組は再送ではなく新しい版（M+1 以降）
  const refine = designRefineOf(design.refine);
  if (refine && refine.status === 'requested') {
    const M = refine.revision;
    const [vSnap, recSnap] = await Promise.all([rd.get(versionRef(db, pid, M)), rd.get(approvalRef(db, pid, designApprovalId(M, 'submit')))]);
    const v = obj(vSnap.data());
    const same = vSnap.exists && v.source === 'studio-ai' && v.kind === 'refine' && v.revision === M && v.rootRevision === root && v.contentHash === refine.contentHash
      && v.workHash === seriesHash && input.expectRefineHash === seriesHash
      && recordMatches(recSnap.data(), { kind: 'design', action: 'submit', revision: M, actorUid: actor.uid, contentHash: refine.contentHash, source: 'studio-ai', versionKind: 'refine' });
    if (same) {
      return {
        p, actor, duplicate: { revision: M, contentHash: refine.contentHash, changedPageCount: refine.changedPages.length, duplicate: true },
        revision: M, root, selected, approvedRevision, rootBasis, pages, seriesHash, smRevision: smOk?.revision ?? 0, sitemapSame, sig: '',
      };
    }
  }

  // 状態の関門（要約・承認版が AI 版・archived・依頼中・制作・上限）。残りの条件（変更・再検査・ack・サイトマップ）は写した後に gate() を呼び直す
  gate(deps, actor, p, {});
  // 画面が見ていた系列の組と今が同じ
  if (input.expectRefineHash !== seriesHash) throw conflict();
  const revision = nextDesignRevision(p.design);
  const [doneRec, doneVer] = await Promise.all([rd.get(approvalRef(db, pid, designApprovalId(revision, 'submit'))), rd.get(versionRef(db, pid, revision))]);
  if (doneRec.exists || doneVer.exists) throw precondition('state'); // 同じ番号の記録・版が既にある（要約と食い違う）
  const sig = JSON.stringify({ revision, root, selected, approvedRevision, prevHash: prev.contentHash, seriesHash, sm: smOk, build: obj((p as { build?: unknown }).build).status ?? null });
  return { p, actor, duplicate: null, revision, root, selected, approvedRevision, rootBasis, pages, seriesHash, smRevision: smOk?.revision ?? 0, sitemapSame, sig };
}

/** refinePolicy を TX の値で当てる。拒否なら reason を failed-precondition で throw */
function gate(deps: SubmitRefineDeps, actor: Actor, p: DesignProject, extra: { changedCount?: number; pagesReady?: boolean; allAcked?: boolean; sitemapSame?: boolean }): void {
  const r = refinePolicy({
    op: 'submit', role: actor.role, affiliation: 'internal', assigned: true, mode: modeOf(deps.htmlIo), studioMode: modeOf(deps.flags?.mode), archived: p.archived === true,
    design: (p.design ?? {}) as { status?: unknown; refine?: unknown }, approvedSource: 'studio-ai',
    buildStatus: obj((p as { build?: unknown }).build).status, revisionsLeft: refineRevisionsLeft(p.design), ...extra,
  });
  if (!r.ok) throw reasonError(r.reason);
}

/* ---------- 本体 ---------- */

/** TX の中で、事前読みと今が違った（系列の更新・同時の依頼・承認）。1 回だけやり直す */
class StateMoved extends Error {}

interface PageCopy { page: SeriesPage; prepared: Extract<PreparedHtml, { ok: true }> }

/** 1 ページを写せる形にする（読み取りだけ）。変わっていないページ（系列の今の sha ＝前の承認版の sha）は前の承認版の aiHtml から、変わったページは系列の HTML から */
async function preparePage(db: Firestore, pid: string, view: View, pg: SeriesPage): Promise<{ ok: true; prepared: Extract<PreparedHtml, { ok: true }> } | { ok: false; codes: string[] }> {
  const variant = view.selected;
  if (pg.broken || !HEX64.test(pg.curSha)) return { ok: false, codes: ['series-shape'] };
  const unchanged = pg.curSha === pg.prevSha;
  let snap: DocumentSnapshot;
  if (unchanged) {
    snap = await versionHtmlRef(db, pid, view.approvedRevision, pg.prevSha).get();
  } else {
    snap = await refineHtmlRef(db, pid, view.root, pg.curSha).get();
    // 系列が根の版のままのページ（または根の版へ戻したページ）の HTML は、根の版の aiHtml にある
    if (!snap.exists && pg.curSha === pg.rootSha) snap = await versionHtmlRef(db, pid, view.root, pg.rootSha).get();
  }
  if (!snap.exists) return { ok: false, codes: ['missing'] };
  const s = obj(snap.data());
  const r = await prepareVersionHtml({ variant, slot: 'a', html: s.html, bytes: s.bytes, htmlSha256: s.htmlSha256 }, variant, 'a', { verbatim: unchanged });
  if (!r.ok) return { ok: false, codes: r.codes };
  // 多層防御（H）: 写した後の HTML にも取り込みと同じ保存の関所（安全検査・CSP の不変条件・負荷の上限）を通す。写しの規則（versionCopy）の検査と別の層で、通らなければ版を作らない
  const gate = refineStoreGate(r.html);
  if (!gate.ok) return { ok: false, codes: ['store-gate', gate.reason, ...gate.codes] };
  // 系列の記録の sha と中身から再計算した sha が違えば写さない（SO-SEC-HIO-13）
  if (r.srcSha !== pg.curSha) return { ok: false, codes: ['hash-mismatch'] };
  return { ok: true, prepared: r };
}

export async function handleSubmitDesignRefine(req: { auth?: AuthLike | null; data: unknown }, deps: SubmitRefineDeps): Promise<SubmitDesignRefineOutput> {
  const started = deps.now();
  if (!req.auth) throw new HttpsError('unauthenticated', 'sign-in required');
  const base = { event: 'design.submitRefine' };
  let input: ReturnType<typeof parseSubmitDesignRefine>;
  try {
    input = parseSubmitDesignRefine(req.data);
  } catch (e) {
    deps.log.info('design.submitRefine', { ...base, status: 'rejected', uid: req.auth.uid, errorCode: (e as HttpsError).code, ...failureFields(e) });
    throw e;
  }
  const { projectId } = input;
  const caller = await resolveCaller(deps.db, req.auth);
  const email = tokenEmail(req.auth);
  const db = deps.db;
  let created = 0;
  let attempt = 0;
  try {
    for (;;) {
      attempt += 1;
      try {
        // ① 事前読み（権限・状態・系列の今の組）と再送の判定
        const view = await evaluate(dbReader(), deps, db, projectId, caller, email, input);
        if (view.duplicate) {
          deps.log.warn('design.submitRefine.duplicate', { ...base, status: 'duplicate', projectId, uid: caller.uid, revision: view.duplicate.revision, durationMs: deps.now() - started });
          return view.duplicate;
        }
        const { revision } = view;

        // ② 全ページを写せる形にする（書く前。検査 → neutralizeLinks → replaceContactsInHtml → 再検査 → sha）
        const copies: PageCopy[] = [];
        const notReady: { pageKey: string; why: string }[] = [];
        for (const pg of view.pages) {
          const r = await preparePage(db, projectId, view, pg);
          if (!r.ok) {
            notReady.push({ pageKey: pg.pageKey, why: 'unsafe' });
            deps.log.error('design.invariant', { ...base, projectId, pageKey: pg.pageKey, why: 'unsafe', codes: r.codes });
            continue;
          }
          copies.push({ page: pg, prepared: r.prepared });
        }
        if (notReady.length > 0) throw reasonError('pages-not-ready', { count: notReady.length, pages: notReady });

        // 変わったページ＝写した後の sha が前の承認版のページの sha と違うページ（連絡先だけが違うページは入らない）
        const changed = copies.filter((c) => c.prepared.sha !== c.page.prevSha);
        const ackOf = new Map(input.acks.map((a) => [a.pageKey, a.sha]));
        // ack は変わったページ全部・sha が今の系列の sha と一致（変わっていないページの ack は要らない・見ない）
        const allAcked = changed.every((c) => ackOf.get(c.page.pageKey) === c.page.curSha);
        gate(deps, view.actor, view.p, { changedCount: changed.length, pagesReady: true, allAcked, sitemapSame: view.sitemapSame });

        // 画像: 写した HTML の参照を、根の版の aiImg から再検査して写す形にする（sha・型・画素。保存物を信用しない）
        const refPages = new Map<string, string[]>();
        for (const c of copies) for (const sha of c.prepared.refs) refPages.set(sha, [...(refPages.get(sha) ?? []), c.page.pageKey]);
        const verified = new Map<string, Obj>();
        const missing: { pageKey: string; why: string }[] = [];
        const entries = [...refPages.keys()];
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(IMG_CONCURRENCY, entries.length) }, async () => {
          for (;;) {
            const sha = entries[next++];
            if (sha === undefined) return;
            const snap = await versionImageRef(db, projectId, view.root, sha).get();
            const d = await verifiedImage(snap.exists ? obj(snap.data()) : undefined, sha);
            if (d) verified.set(sha, d);
            else for (const k of refPages.get(sha) as string[]) if (!missing.some((m) => m.pageKey === k)) missing.push({ pageKey: k, why: 'image' });
          }
        }));
        if (missing.length > 0) {
          deps.log.error('design.invariant', { ...base, projectId, why: 'images-missing', count: missing.length });
          throw reasonError('pages-not-ready', { count: missing.length, pages: missing });
        }

        // ③ 全ページ（変わらないページも）を r{M}/aiHtml へ・画像を r{M}/aiImg へ。版は単独で描ける
        let reused = 0;
        for (const c of copies) { if ((await putVersionHtml(db, projectId, revision, c.prepared)).created) created += 1; else reused += 1; }
        const imgHashes = [...verified.keys()].sort();
        let imgCreated = 0;
        for (const sha of imgHashes) { if (await putVersionImage(db, projectId, revision, sha, verified.get(sha) as Obj, deps.now()) === 'created') { created += 1; imgCreated += 1; } }
        if (reused > 0) deps.log.warn('design.submitRefine.htmlReuse', { ...base, status: 'reuse', projectId, revision, reused });

        // ④ TX: もう一度判定し、事前読みと同じ状態のときだけ書く
        const out = await db.runTransaction(async (tx): Promise<SubmitDesignRefineOutput> => {
          const v = await evaluate(txReader(tx), deps, db, projectId, caller, email, input);
          if (v.duplicate) return v.duplicate;
          if (v.sig !== view.sig) throw new StateMoved();
          const ts = Timestamp.fromMillis(deps.now());
          const customerVisible = refineCustomerVisible(deps.htmlIo, deps.flags); // STUDIO_HTML_IO・STUDIO_AI_MODE がどちらも on のときだけお客様に見せる版（それ以外は代理承認だけ）
          const offered = [v.selected];
          const pages: StudioRefineManifestPage[] = copies.map((c) => ({
            pageKey: c.page.pageKey, label: c.page.label, path: c.page.path, html: { [v.selected]: { sha: c.prepared.sha, bytes: c.prepared.bytes } },
          }));
          const contentHash = await studioDesignContentHashOf({ offered, variants: studioDesignVariantMetas(offered), pages, customerVisible }); // 式は変えない（dsg-ai@1。offered は 1 つ）
          const changedPages = changed.map((c) => c.page.pageKey);
          const manifest = buildStudioRefineManifest({
            revision: v.revision, selected: v.selected, rootRevision: v.root, prevApprovedRevision: v.approvedRevision, changedPages, pages,
            basis: v.rootBasis as never, workHash: v.seriesHash, contentHash, submittedAt: ts, submittedBy: v.actor.uid, customerVisible, imgHashes,
          });
          tx.create(versionRef(db, projectId, v.revision), manifest as unknown as Record<string, unknown>);
          // 承認記録: お客様が読める。kind は 'design' のまま（承認の判定・画面の分類が使う）。再承認の印は versionKind・changedPageCount（お客様に見えてよい値だけ。ack・系列の番号を置かない）
          tx.create(approvalRef(db, projectId, designApprovalId(v.revision, 'submit')), {
            schemaVersion: 1, kind: 'design', action: 'submit', revision: v.revision, side: 'afro',
            actorUid: v.actor.uid, actorName: v.actor.name, actorEmail: v.actor.email, at: ts, actorRole: v.actor.role,
            contentHash, source: 'studio-ai', versionKind: 'refine', changedPageCount: changedPages.length, pageCount: manifest.pageCount, sitemapRevision: v.smRevision,
          });
          // 要約: status・approvedRevision・selected は変えない。refine は許可リストのキーだけ（uid・ack・系列の番号を入れない＝SO-SEC-HIO-11）
          tx.update(projectRef(db, projectId), summaryUpdate('refineSubmit', {
            refine: { status: 'requested', revision: v.revision, requestedAt: ts, contentHash, changedPages },
          }, ts, v.actor.uid));
          // ack（SO-SEC-HIO-14）: 変わったページごとの {pageKey, sha}・確認した人・日時。社内だけが読む path
          tx.create(refineAckRef(db, projectId, v.root, v.revision), {
            schemaVersion: 1, revision: v.revision, acks: changed.map((c) => ({ pageKey: c.page.pageKey, sha: c.page.curSha })), byUid: v.actor.uid, at: ts,
          });
          const contactsReplaced = changed.reduce((n, c) => n + c.prepared.replaced, 0);
          return { revision: v.revision, contentHash, changedPageCount: changedPages.length, contactsReplaced };
        });
        deps.log.info('design.submitRefine', {
          ...base, status: 'submitted', projectId, uid: caller.uid, revision: out.revision, pages: view.pages.length, changed: out.changedPageCount, htmlDocs: copies.length,
          images: imgHashes.length, imagesCreated: imgCreated, contactsReplaced: out.contactsReplaced ?? 0, durationMs: deps.now() - started,
        });
        return out;
      } catch (e) {
        if (e instanceof StateMoved && attempt < 2) continue; // 同時の更新: 1 回だけ最初から
        if (e instanceof StateMoved) throw conflict();
        throw e;
      }
    }
  } catch (raw) {
    if (created > 0) deps.log.warn('design.submitRefine.orphan', { ...base, status: 'orphan', projectId, uid: caller.uid, created }); // 版が作られなかったときに残った写し（P-7 と同じ受容）
    const code = errorCodeOf(raw);
    const e = code === '6' || code === 'already-exists' ? precondition('state') : raw instanceof StudioDesignVersionError ? invalid({ field: 'version', code: 'shape' }) : raw;
    const known = e instanceof HttpsError;
    deps.log[known ? 'info' : 'error']('design.submitRefine', {
      ...base, status: 'rejected', projectId, uid: caller.uid, errorCode: known ? e.code : errorCodeOf(e), ...failureFields(e), durationMs: deps.now() - started,
    });
    if (known) throw e;
    throw new HttpsError('internal', 'could not submit');
  }
}
