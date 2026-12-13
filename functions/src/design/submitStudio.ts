/**
 * submitStudioDesign（onCall。IMPL_PLAN_STUDIO_AI_ONLY U4・DATA_STUDIO_AI_ONLY §2〜§4・THREAT SO-SEC-02/05/15/17〜19/21〜23/27）。
 * スタジオの「ページごとの AI 3 案」を、お客様へ依頼する版にする。入力 {projectId, expectRevision, baseAnswersSeq, expectWorkHash, ackCheckNotes} → {revision, contentHash}
 * - 版の中身（HTML・ページ・ハッシュ）は**サーバーが自分で読んだ作業中の案**から組む。クライアントの値は一致の照合にしか使わない（expectWorkHash 等）
 * - 認可は assertInHouseDesignEditor（admin・担当の社内開発者。協力会社・担当外・無効・お客様・未ログインは不可。他案件と存在しない案件は同じ permission-denied）
 * - 段取り: ①事前読み（TX 外。判定 1〜12 と各案のスロットの検査用メタ）→②重複の判定（同じ依頼の 2 回目は何も書かず duplicate）→
 *   ③HTML を 1 案ずつ読み・検査・置き換え・再検査して aiHtml/{sha} に create（TX 外・逐次。already-exists は再利用）→
 *   ④TX で判定をもう一度行い、事前読みと同じ（cur, curGen）なら目録・承認記録(submit)・要約 requested・指摘の確認(ack)を書く
 * - 写す前の順序は固定: neutralizeLinks → replaceContactsInHtml（P-1）→ validateStudioSavedVariant。通らなければ版を作らない（pages-not-ready / unsafe）
 * - ack は studioAiPages/{pageKey}/studioAiParts/ack-r{N}（admin だけが読める。承認記録はお客様が読むので置かない）。
 *   ページの削除（deleteStudioAiPage の recursiveDelete）でこの ack も消える＝受け入れた（P-2。承認の証跡は版の目録・承認記録側にある）
 * - 孤児の aiHtml（④が失敗したとき）は P-7 で受け入れ、warn `design.submitAi.orphan` で数える。ログに HTML・理由・名前を出さない
 */
import { createHash } from 'node:crypto';
import { Timestamp, type DocumentSnapshot, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/https';
import { resolveCaller, type AuthLike } from '../ai/authz';
import { errorCodeOf } from '../ai/log';
import { designAMissing } from '../ai/shared/designRules';
import { OFFERED_DESIGN_IDS } from '../ai/shared/designVariants';
import { studioNodeHash, studioTargetOn, isStudioAiPageKey } from '../ai/shared/studioAiPage';
import { STUDIO_IMAGE_LIMITS, STUDIO_IMAGE_SCHEMA_VERSION, isStudioImageDoc, sniffStudioImageMime, studioImageRefs } from '../ai/shared/studioAiImages';
import { validateStudioSavedVariant } from '../ai/shared/studioAiSaved';
import {
  buildStudioDesignManifest, replaceContactsInHtml, studioDesignContentHashOf, studioDesignVariantMetas, studioDesignWorkHash,
  StudioDesignVersionError, type StudioDesignManifestPage,
} from '../ai/shared/studioDesignVersion';
import type { AnswerValue } from '../ai/shared/types';
import { contentHashOf as sitemapContentHashOf } from '../sitemap/version';
import { SHRINK_LIMIT_INPUT_PIXELS } from '../present/shrink';
import { loadSharp, serialSharp } from '../present/svg';
import { neutralizeLinks } from '../studioAi/page';
import { studioAiCustomerEnabled, studioAiEnabled } from '../studioAi/flags';
import {
  accountRef, approvalRef, approvedRequirements, approvedSitemap, assertInHouseDesignEditor, conflict, designApprovalId, DESIGN_MAX_REVISION,
  failureFields, invalid, isObj, precondition, projectIdOf, projectRef, recordMatches, requirementsRef, seqOf, sitemapVersionRef, strictInput,
  summaryStatus, summaryUpdate, tokenEmail, versionRef, type Actor, type DesignDeps, type DesignProject,
} from './common';

export interface SubmitStudioDesignOutput { revision: number; contentHash: string }
/** deps.flags は design/index.ts が読む（呼び出し時に評価）。無い・on でない＝AI 版の依頼は不可（fail-closed） */
export type SubmitStudioDeps = DesignDeps & { flags?: { mode?: unknown } };

const INPUT_KEYS = ['projectId', 'expectRevision', 'baseAnswersSeq', 'expectWorkHash', 'ackCheckNotes'] as const;
const HEX64 = /^[0-9a-f]{64}$/;
const VARIANTS = [...OFFERED_DESIGN_IDS] as string[];
/** 1 案の検査用に先に読む項目（HTML 本体は読まない＝全ページ分をメモリに持たない） */
const SLOT_META_FIELDS = ['variant', 'slot', 'gen', 'basis', 'checkStatus', 'checkCodes'];
const GET_ALL_CHUNK = 30;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
/** reason は固定の語彙だけ（入力の文字列を入れない） */
const reasonError = (reason: string, extra: Obj = {}) => new HttpsError('failed-precondition', reason, { reason, ...extra });
const isAlreadyExists = (e: unknown) => { const c = errorCodeOf(e); return c === '6' || c === 'already-exists'; };

export type NotReadyWhy = 'none' | 'partial' | 'failed' | 'stale' | 'unsafe';

export function parseSubmitStudioDesign(data: unknown): { projectId: string; expectRevision: number; baseAnswersSeq: number; expectWorkHash: string; ackCheckNotes: boolean } {
  const d = strictInput(data, INPUT_KEYS, INPUT_KEYS);
  const projectId = projectIdOf(d);
  const expectRevision = seqOf(d, 'expectRevision');
  const baseAnswersSeq = seqOf(d, 'baseAnswersSeq');
  if (typeof d.expectWorkHash !== 'string' || !HEX64.test(d.expectWorkHash)) throw invalid({ field: 'expectWorkHash', code: 'shape' });
  if (typeof d.ackCheckNotes !== 'boolean') throw invalid({ field: 'ackCheckNotes', code: 'shape' });
  return { projectId, expectRevision, baseAnswersSeq, expectWorkHash: d.expectWorkHash, ackCheckNotes: d.ackCheckNotes };
}

/* ---------- 読み（TX の中・外で同じ判定を使うための薄い口） ---------- */

interface Reader { get: (ref: ReturnType<Firestore['doc']>) => Promise<DocumentSnapshot> }
const dbReader = (): Reader => ({ get: (r) => r.get() });
const txReader = (tx: Transaction): Reader => ({ get: (r) => tx.get(r) });
const pageRef = (db: Firestore, pid: string, k: string) => db.doc(`projects/${pid}/studioAiPages/${k}`);
const slotRef = (db: Firestore, pid: string, k: string, v: string, slot: string) => db.doc(`projects/${pid}/studioAiPages/${k}/studioAiVariants/${v}-${slot}`);
const ackRef = (db: Firestore, pid: string, k: string, rev: number) => db.doc(`projects/${pid}/studioAiPages/${k}/studioAiParts/ack-r${rev}`);
const htmlRef = (db: Firestore, pid: string, rev: number, sha: string) => db.doc(`projects/${pid}/designVersions/r${rev}/aiHtml/${sha}`);

interface TargetPage {
  pageKey: string; label: string; path: string;
  /** { [variant]: [slot, curGen, 保存した HTML の sha256] }（workHash の入力。slot・世代は削除→作り直しで同じ組が別の HTML を指しうるため、スロット文書の htmlSha256 を束ねる） */
  cur: Record<string, [string, number, string]>;
}
interface View {
  p: DesignProject;
  actor: Actor;
  duplicate: { revision: number; contentHash: string } | null;
  revision: number;
  smRevision: number; smContentHash: string; reqRevision: number; editSeq: number; styleVersion: number | null;
  targets: TargetPage[];
  workHash: string;
}

/**
 * 判定 1〜12（DATA §3）。事前読みと TX の中の両方がこれを呼ぶ（reader だけ違う）。
 * 最初に当たった理由を throw。重複（同じ依頼の 2 回目）は duplicate を入れて返す
 */
async function evaluate(rd: Reader, deps: SubmitStudioDeps, db: Firestore, pid: string, caller: { uid: string; role: 'admin' | 'developer' | 'client' | 'none' }, email: string,
  input: ReturnType<typeof parseSubmitStudioDesign>): Promise<View> {
  const [pSnap, accSnap, reqSnap, tSnap, stSnap, lSnap] = await Promise.all([
    rd.get(projectRef(db, pid)), rd.get(accountRef(db, caller.uid)), rd.get(requirementsRef(db, pid)),
    rd.get(db.doc(`projects/${pid}/studioAi/targets`)), rd.get(db.doc(`projects/${pid}/studioAi/style`)), rd.get(db.doc(`projects/${pid}/studioAi/lock`)),
  ]);
  // 1・2: 認可（協力会社・担当外・無効・お客様・他案件・存在しない案件）と archived
  const { p, actor } = assertInHouseDesignEditor(caller, email, pSnap, accSnap);
  // 3: 有効（on・internal＝全案件。off・不明・flags 無しは不可。SO-INT）。権限の確認の後＝担当外の人にスイッチの状態を教えない
  if (!studioAiEnabled(deps.flags)) throw reasonError('ai-version-disabled');
  const st = summaryStatus(p);
  const b = p.design ?? {};
  const curRev = st === 'none' ? 0 : b.revision;
  if (typeof curRev !== 'number' || !Number.isInteger(curRev) || st === 'invalid') throw precondition('state');
  const r = reqSnap.exists ? (reqSnap.data() ?? {}) : {};
  const editSeq = reqSnap.exists && typeof r.editSeq === 'number' ? r.editSeq : 0;

  // 同じ依頼の 2 回目（応答が届かず押し直した等）: 何も書かない。他人の依頼・別の作業状態は state（他人の依頼を自分の成功に見せない）
  if (st === 'requested' && curRev === input.expectRevision + 1) {
    const [vSnap, recSnap] = await Promise.all([rd.get(versionRef(db, pid, curRev)), rd.get(approvalRef(db, pid, designApprovalId(curRev, 'submit')))]);
    const v = obj(vSnap.data());
    const contentHash = b.contentHash;
    const same = typeof contentHash === 'string' && HEX64.test(contentHash) && vSnap.exists && v.source === 'studio-ai' && v.revision === curRev
      && v.contentHash === contentHash && v.workHash === input.expectWorkHash && obj(v.basis).answersSeq === input.baseAnswersSeq
      && recordMatches(recSnap.data(), { kind: 'design', action: 'submit', revision: curRev, actorUid: actor.uid, contentHash, source: 'studio-ai' });
    if (!same) throw precondition('state');
    return { p, actor, duplicate: { revision: curRev, contentHash }, revision: curRev, smRevision: 0, smContentHash: '', reqRevision: 0, editSeq, styleVersion: null, targets: [], workHash: input.expectWorkHash };
  }
  // 4: 要約
  if (st !== 'none' && st !== 'draft') throw precondition('state');
  // 5・6: 要件定義書・サイトマップ（承認の写しと版が今の承認と合う）
  const reqOk = approvedRequirements(p);
  if (!reqOk) throw precondition('req-not-approved');
  const smOk = approvedSitemap(p);
  if (!smOk) throw precondition('sitemap-not-approved');
  const [aprSnap, smvSnap, doneSnap] = await Promise.all([
    rd.get(approvalRef(db, pid, reqOk.approvalId)), rd.get(sitemapVersionRef(db, pid, smOk.revision)), rd.get(approvalRef(db, pid, designApprovalId(curRev + 1, 'submit'))),
  ]);
  const apr = aprSnap.data();
  if (!aprSnap.exists || !apr || apr.kind !== 'requirements' || apr.action !== 'approve' || apr.revision !== reqOk.revision) throw precondition('req-not-approved');
  const smv = smvSnap.data();
  if (!smvSnap.exists || !smv || smv.contentHash !== smOk.contentHash || sitemapContentHashOf(smv) !== smOk.contentHash) throw precondition('sitemap-not-approved');
  // 7: デザイン要件定義の必須回答
  const missing = designAMissing((isObj(r.answers) ? r.answers : {}) as Record<string, AnswerValue>);
  if (missing.length > 0) throw precondition('answers-missing', missing.length);
  // 8: 対象ページ（承認版の after のうち印が on）
  const after = obj(smv.after) as { nodes?: { id?: unknown; data?: Obj }[]; edges?: { source: string; target: string }[] };
  const nodes = (Array.isArray(after.nodes) ? after.nodes : []).filter((n) => isStudioAiPageKey(n.id) && studioTargetOn(obj(n.data).kind, n.id as string, obj(tSnap.data()).overrides));
  if (nodes.length === 0) throw reasonError('no-target-pages');
  const pageSnaps = await Promise.all(nodes.map((n) => rd.get(pageRef(db, pid, n.id as string))));
  // 9: lock（purging・走っている lock）・ページの running
  const lock = obj(lSnap.data());
  const now = deps.now();
  const lockLive = lock.activeRunId === 'purging' || (typeof lock.activeRunId === 'string' && num(lock.lockUntil) > now);
  if (lockLive || pageSnaps.some((s) => obj(s.data()).status === 'running')) throw reasonError('page-running');
  // 10: 全ページが ready・新しい（DATA-1 §4 と同じ式）・チェックが済んでいる
  const styleVersion = stSnap.exists ? num(stSnap.data()?.version) : null;
  const notReady: { pageKey: string; why: NotReadyWhy }[] = [];
  const targets: TargetPage[] = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i]; const pageKey = n.id as string; const nd = obj(n.data);
    const why = await pageWhy(pageSnaps[i], after as never, pageKey, { reqRevision: reqOk.revision, editSeq, styleVersion });
    if (why) { notReady.push({ pageKey, why }); continue; }
    const pv = obj(obj(pageSnaps[i].data()).variants);
    // スロット文書（この TX・事前読みで読む）の htmlSha256 を束ねる。無い・形が違う案は unsafe
    const slotSnaps = await Promise.all(VARIANTS.map((v) => rd.get(slotRef(db, pid, pageKey, v, String(obj(pv[v]).cur)))));
    const shas = slotSnaps.map((x) => (x.exists && typeof obj(x.data()).htmlSha256 === 'string' && HEX64.test(String(obj(x.data()).htmlSha256)) ? String(obj(x.data()).htmlSha256) : null));
    if (shas.some((x) => x === null)) { notReady.push({ pageKey, why: 'unsafe' }); continue; }
    targets.push({
      pageKey, label: typeof nd.label === 'string' ? nd.label : '', path: typeof nd.path === 'string' ? nd.path : '',
      cur: Object.fromEntries(VARIANTS.map((v, k) => [v, [String(obj(pv[v]).cur), num(obj(pv[v]).curGen), shas[k] as string] as [string, number, string]])),
    });
  }
  if (notReady.length > 0) throw reasonError('pages-not-ready', { count: notReady.length, pages: notReady });
  const workHash = await studioDesignWorkHash(targets);
  // 11: 画面が見ていた状態と今が同じ
  if (curRev !== input.expectRevision || editSeq !== input.baseAnswersSeq || workHash !== input.expectWorkHash) throw conflict();
  // 12: 版の上限（既に同じ番号の依頼記録があれば食い違い）
  const revision = curRev + 1;
  if (revision > DESIGN_MAX_REVISION) throw precondition('revision-limit');
  if (doneSnap.exists) throw precondition('state');
  return { p, actor, duplicate: null, revision, smRevision: smOk.revision, smContentHash: smOk.contentHash, reqRevision: reqOk.revision, editSeq, styleVersion, targets, workHash };
}

/** ページの状態。問題が無ければ null（DATA §3 の「ready」「新しい」と、Claude チェックが済んでいること） */
async function pageWhy(snap: DocumentSnapshot, after: { nodes: never[]; edges: never[] }, pageKey: string, now: { reqRevision: number; editSeq: number; styleVersion: number | null }): Promise<NotReadyWhy | null> {
  const page = snap.exists ? obj(snap.data()) : null;
  if (!page) return 'none';
  if (page.status === 'partial') return 'partial';
  if (page.status !== 'ready') return 'failed';
  const pv = obj(page.variants);
  for (const v of VARIANTS) {
    const x = obj(pv[v]);
    if ((x.cur !== 'a' && x.cur !== 'b') || x.last !== 'ready') return 'failed';
    if (x.checkStatus !== 'ok') return 'failed'; // Claude チェックが未完了・失敗の案は依頼できない（SO-SEC-23）
  }
  const b = obj(page.basis);
  const nodeHash = await studioNodeHash(after, pageKey);
  if (nodeHash === null || b.nodeHash !== nodeHash || b.reqRevision !== now.reqRevision || b.answersSeq !== now.editSeq || (b.styleVersion ?? null) !== now.styleVersion) return 'stale';
  return null;
}

/* ---------- 本体 ---------- */

/** TX の中で、事前読みと今が違った（生成・印・同時の依頼）。1 回だけやり直す */
class StateMoved extends Error {}

interface Copied { sha: string; bytes: number; srcSha: string; refs: string[] }
const IMG_CONCURRENCY = 4;
const workImageRef = (db: Firestore, pid: string, pageKey: string, sha: string) => db.doc(`projects/${pid}/studioAiPages/${pageKey}/studioAiImages/${sha}`);
const versionImageRef = (db: Firestore, pid: string, rev: number, sha: string) => db.doc(`projects/${pid}/designVersions/r${rev}/aiImg/${sha}`);

export async function handleSubmitStudioDesign(req: { auth?: AuthLike | null; data: unknown }, deps: SubmitStudioDeps): Promise<SubmitStudioDesignOutput> {
  const started = deps.now();
  if (!req.auth) throw new HttpsError('unauthenticated', 'sign-in required');
  const base = { event: 'design.submitAi' };
  let input: ReturnType<typeof parseSubmitStudioDesign>;
  try {
    input = parseSubmitStudioDesign(req.data);
  } catch (e) {
    deps.log.info('design.submitAi', { ...base, status: 'rejected', uid: req.auth.uid, errorCode: (e as HttpsError).code, ...failureFields(e) });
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
        // ① 事前読み（判定 1〜12）
        const view = await evaluate(dbReader(), deps, db, projectId, caller, email, input);
        if (view.duplicate) {
          deps.log.warn('design.submitAi.duplicate', { ...base, status: 'duplicate', projectId, uid: caller.uid, revision: view.duplicate.revision, durationMs: deps.now() - started });
          return view.duplicate;
        }
        const { revision } = view;
        // 各案のスロットの検査用メタ（HTML は読まない）: 世代・前提の一致と、チェックの指摘の有無
        const notes = await readSlotMeta(db, projectId, view);
        if (notes.notReady.length > 0) {
          for (const x of notes.notReady) deps.log.error('design.invariant', { ...base, projectId, pageKey: x.pageKey, why: x.why });
          throw reasonError('pages-not-ready', { count: notes.notReady.length, pages: notes.notReady });
        }
        if (notes.pagesWithNotes.length > 0 && !input.ackCheckNotes) throw reasonError('checks-unacknowledged', { count: notes.pagesWithNotes.length });

        // ② HTML を 1 案ずつ読み・検査・置き換え・再検査して置く（TX の外・逐次）
        const copied = new Map<string, Record<string, Copied>>();
        let reused = 0; let replaced = 0; let bytesTotal = 0;
        for (const t of view.targets) {
          const row: Record<string, Copied> = {};
          for (const v of VARIANTS) {
            const [slot] = t.cur[v];
            const r = await copyOne(db, projectId, revision, t.pageKey, v, slot);
            if (r.why) {
              deps.log.error('design.invariant', { ...base, projectId, pageKey: t.pageKey, variant: v, why: 'unsafe', codes: r.codes });
              throw reasonError('pages-not-ready', { count: 1, pages: [{ pageKey: t.pageKey, why: 'unsafe' }] });
            }
            if (r.created) created += 1; else reused += 1;
            replaced += r.replaced; bytesTotal += r.bytes;
            row[v] = { sha: r.sha, bytes: r.bytes, srcSha: r.srcSha, refs: r.refs };
          }
          copied.set(t.pageKey, row);
        }
        // ②b 画像（DATA §3.4・IMPL U4）: 写した HTML の参照（data-pimg / data-pbg の sha）を、作業中の画像から版の aiImg/{sha} へ。画像が無い版は何もしない（参照 0 件）
        const imgs = await copyImages(db, projectId, revision, view.targets, copied, deps.now());
        created += imgs.created;
        if (imgs.missing.length > 0) {
          deps.log.error('design.invariant', { ...base, projectId, why: 'images-missing', count: imgs.missing.length });
          throw reasonError('images-missing', { count: imgs.missing.length });
        }
        if (reused > 0) deps.log.warn('design.submitAi.htmlReuse', { ...base, status: 'reuse', projectId, revision, reused });

        // ③ TX: もう一度判定し、事前読みと同じ状態のときだけ書く
        const out = await db.runTransaction(async (tx): Promise<SubmitStudioDesignOutput> => {
          const v = await evaluate(txReader(tx), deps, db, projectId, caller, email, input);
          if (v.duplicate) return v.duplicate;
          if (v.revision !== revision || v.workHash !== view.workHash || JSON.stringify(v.targets) !== JSON.stringify(view.targets)) throw new StateMoved();
          // 写した HTML の元の中身が今のスロットと同じか（スロット・世代の番号は、ページの削除→作り直しで同じ組が別の HTML を指しうる。P1）。保存済みの htmlSha256 で束ねる
          const slotRefs = v.targets.flatMap((t) => VARIANTS.map((x) => ({ t, x, ref: slotRef(db, projectId, t.pageKey, x, t.cur[x][0]) })));
          const slotSnaps = await tx.getAll(...slotRefs.map((r) => r.ref), { fieldMask: ['htmlSha256', 'gen'] });
          slotSnaps.forEach((snap, i) => {
            const { t, x } = slotRefs[i];
            const c = (copied.get(t.pageKey) as Record<string, Copied>)[x];
            if (!snap.exists || obj(snap.data()).htmlSha256 !== c.srcSha || obj(snap.data()).gen !== t.cur[x][1]) throw new StateMoved();
          });
          const ts = Timestamp.fromMillis(deps.now());
          const offered = [...OFFERED_DESIGN_IDS] as string[];
          const customerVisible = studioAiCustomerEnabled(deps.flags); // SO-INT: on のときだけお客様に見せる版
          const pages: StudioDesignManifestPage[] = v.targets.map((t) => {
            const row = copied.get(t.pageKey) as Record<string, Copied>;
            return {
              pageKey: t.pageKey, label: t.label, path: t.path,
              html: Object.fromEntries(VARIANTS.map((x) => [x, { sha: row[x].sha, bytes: row[x].bytes }])),
              srcGen: Object.fromEntries(VARIANTS.map((x) => [x, t.cur[x][1]])),
            };
          });
          const contentHash = await studioDesignContentHashOf({ offered, variants: studioDesignVariantMetas(offered), pages, customerVisible });
          const manifest = buildStudioDesignManifest({
            revision: v.revision, pages,
            basis: { sitemapRevision: v.smRevision, sitemapContentHash: v.smContentHash, reqRevision: v.reqRevision, answersSeq: v.editSeq, styleVersion: v.styleVersion ?? 0 },
            workHash: v.workHash, contentHash, submittedAt: ts, submittedBy: v.actor.uid, customerVisible, imgHashes: imgs.hashes,
          });
          tx.create(versionRef(db, projectId, v.revision), manifest as unknown as Record<string, unknown>);
          tx.create(approvalRef(db, projectId, designApprovalId(v.revision, 'submit')), {
            schemaVersion: 1, kind: 'design', action: 'submit', revision: v.revision, side: 'afro',
            actorUid: v.actor.uid, actorName: v.actor.name, actorEmail: v.actor.email, at: ts, actorRole: v.actor.role,
            contentHash, source: 'studio-ai', pageCount: manifest.pageCount, sitemapRevision: v.smRevision,
          });
          // 前回の承認の印は残す（お客様の「調整中（前回承認版）」）
          tx.update(projectRef(db, projectId), summaryUpdate('submit', {
            status: 'requested', revision: v.revision, requestedAt: ts, contentHash, sitemapRevision: v.smRevision,
          }, ts, v.actor.uid));
          // 指摘の確認（P-2）: 指摘のあったページごとに、確認した人と日時。admin だけが読める path（承認記録・目録には入れない）
          if (input.ackCheckNotes) {
            for (const k of notes.pagesWithNotes) tx.set(ackRef(db, projectId, k, v.revision), { schemaVersion: 1, revision: v.revision, byUid: v.actor.uid, at: ts, codes: notes.codesByPage[k] ?? [] });
          }
          return { revision: v.revision, contentHash };
        });
        deps.log.info('design.submitAi', {
          ...base, status: 'submitted', projectId, uid: caller.uid, revision: out.revision, pages: view.targets.length, htmlDocs: view.targets.length * VARIANTS.length,
          bytes: bytesTotal, images: imgs.hashes.length, contactsReplaced: replaced, ack: input.ackCheckNotes && notes.pagesWithNotes.length > 0, durationMs: deps.now() - started,
        });
        return out;
      } catch (e) {
        if (e instanceof StateMoved && attempt < 2) continue; // 同時の依頼・生成・印の変更: 1 回だけ最初から
        if (e instanceof StateMoved) throw conflict();
        throw e;
      }
    }
  } catch (raw) {
    if (created > 0) deps.log.warn('design.submitAi.orphan', { ...base, status: 'orphan', projectId, uid: caller.uid, created }); // P-7: 数えて見直す
    // 版文書・承認記録の create が既存とぶつかった（要約と食い違う状態）→ state。目録の形が不正（起きてはならない）→ invalid-argument（field は固定）
    const e = isAlreadyExists(raw) ? precondition('state') : raw instanceof StudioDesignVersionError ? invalid({ field: 'version', code: 'shape' }) : raw;
    const known = e instanceof HttpsError;
    deps.log[known ? 'info' : 'error']('design.submitAi', {
      ...base, status: 'rejected', projectId, uid: caller.uid, errorCode: known ? e.code : errorCodeOf(e), ...failureFields(e), durationMs: deps.now() - started,
    });
    if (known) throw e;
    throw new HttpsError('internal', 'could not submit');
  }
}

/** 各案のスロットのメタ（HTML なし）を読み、世代・前提がページと合うか・指摘の有無を調べる */
async function readSlotMeta(db: Firestore, pid: string, view: View): Promise<{ notReady: { pageKey: string; why: NotReadyWhy }[]; pagesWithNotes: string[]; codesByPage: Record<string, string[]> }> {
  const refs: { ref: ReturnType<Firestore['doc']>; pageKey: string; v: string }[] = [];
  for (const t of view.targets) for (const v of VARIANTS) refs.push({ ref: slotRef(db, pid, t.pageKey, v, t.cur[v][0]), pageKey: t.pageKey, v });
  const pageSnaps = await Promise.all(view.targets.map((t) => pageRef(db, pid, t.pageKey).get()));
  const nodeHashOf = new Map(view.targets.map((t, i) => [t.pageKey, obj(obj(pageSnaps[i].data()).basis).nodeHash] as const));
  const out = { notReady: [] as { pageKey: string; why: NotReadyWhy }[], pagesWithNotes: [] as string[], codesByPage: {} as Record<string, string[]> };
  for (let i = 0; i < refs.length; i += GET_ALL_CHUNK) {
    const chunk = refs.slice(i, i + GET_ALL_CHUNK);
    const snaps = await db.getAll(...chunk.map((c) => c.ref), { fieldMask: SLOT_META_FIELDS });
    snaps.forEach((s, j) => {
      const { pageKey, v } = chunk[j];
      const d = obj(s.data());
      const t = view.targets.find((x) => x.pageKey === pageKey) as TargetPage;
      const ok = s.exists && d.variant === v && d.slot === t.cur[v][0] && d.gen === t.cur[v][1] && obj(d.basis).nodeHash === nodeHashOf.get(pageKey);
      if (!ok) { if (!out.notReady.some((x) => x.pageKey === pageKey)) out.notReady.push({ pageKey, why: 'unsafe' }); return; }
      if (d.checkStatus !== 'ok') { if (!out.notReady.some((x) => x.pageKey === pageKey)) out.notReady.push({ pageKey, why: 'failed' }); return; }
      const codes = Array.isArray(d.checkCodes) ? d.checkCodes.filter((c): c is string => typeof c === 'string') : [];
      if (codes.length > 0) {
        if (!out.pagesWithNotes.includes(pageKey)) out.pagesWithNotes.push(pageKey);
        out.codesByPage[pageKey] = [...new Set([...(out.codesByPage[pageKey] ?? []), ...codes])];
      }
    });
  }
  return out;
}

/**
 * 1 案を版へ写す（保存物を信用しない）: スロット文書を読む → 保存の検査 → neutralizeLinks → replaceContactsInHtml → 再検査 → aiHtml/{sha} を create。
 * 通らなければ why を返す（呼び出し側が版を作らない）。already-exists は同じ中身の再利用（created=false）
 */
async function copyOne(db: Firestore, pid: string, rev: number, pageKey: string, v: string, slot: string):
  Promise<{ why: false; sha: string; srcSha: string; bytes: number; created: boolean; replaced: number; refs: string[] } | { why: true; codes: string[]; sha: ''; srcSha: ''; bytes: 0; created: false; replaced: 0 }> {
  const snap = await slotRef(db, pid, pageKey, v, slot).get();
  const d = obj(snap.data());
  const bad = (codes: string[]) => ({ why: true as const, codes, sha: '' as const, srcSha: '' as const, bytes: 0 as const, created: false as const, replaced: 0 as const });
  if (!snap.exists) return bad(['missing']);
  const first = await validateStudioSavedVariant(d);
  if (!first.ok) return bad(first.codes);
  const { html, replaced } = replaceContactsInHtml(neutralizeLinks(String(d.html)));
  const bytes = Buffer.byteLength(html, 'utf8');
  const sha = sha256(html);
  const second = await validateStudioSavedVariant({ variant: v, slot, html, bytes, htmlSha256: sha });
  if (!second.ok) return bad(second.codes);
  let created = true;
  try {
    await htmlRef(db, pid, rev, sha).create({ schemaVersion: 1, html, bytes, htmlSha256: sha, createdAt: Timestamp.now() });
  } catch (e) {
    if (!isAlreadyExists(e)) throw e;
    created = false; // 文書 ID＝sha（内容アドレス）。同じ中身として再利用（呼び出し側が warn で数える）
  }
  return { why: false, sha, srcSha: String(d.htmlSha256), bytes, created, replaced, refs: studioImageRefs(html) };
}

/** 写した HTML が参照する画像の sha の和集合（重複なし）。ページごとに作業中の置き場が違うので、sha → 最初に参照したページ */
function imageSources(targets: readonly TargetPage[], copied: Map<string, Record<string, Copied>>): Map<string, string> {
  const out = new Map<string, string>();
  for (const t of targets) for (const v of VARIANTS) for (const sha of (copied.get(t.pageKey) as Record<string, Copied>)[v].refs) if (!out.has(sha)) out.set(sha, t.pageKey);
  return out;
}

/** 作業中の画像を読み、sha・型・画素を再検査する（保存物を信用しない）。通れば版へ書く文書、通らなければ null */
async function verifiedImage(d: Obj | undefined, sha: string): Promise<Obj | null> {
  if (!d || !isStudioImageDoc(d)) return null;
  const raw = (d as Obj).data;
  if (!(raw instanceof Uint8Array) || raw.length !== d.bytes || raw.length === 0 || raw.length > STUDIO_IMAGE_LIMITS.eachBytes) return null;
  if (createHash('sha256').update(raw).digest('hex') !== sha) return null;
  if (sniffStudioImageMime(raw) !== d.mime) return null;
  try {
    const meta = await serialSharp(() => (loadSharp() as unknown as (i: Uint8Array, o: object) => { metadata(): Promise<{ width?: number; height?: number }> })(raw, { limitInputPixels: SHRINK_LIMIT_INPUT_PIXELS.other, failOn: 'error' }).metadata());
    if (meta.width !== d.w || meta.height !== d.h || (meta.width ?? 0) * (meta.height ?? 0) > STUDIO_IMAGE_LIMITS.maxPixels) return null;
  } catch { return null; }
  return d;
}

/**
 * 参照された画像を版の aiImg/{sha} へ create（並行 4・同じ sha は 1 回）。欠け・検査不合格は missing（呼び出し側が images-missing）。
 * already-exists は同じ中身の再利用。imgHashes は目録へ（画像なし＝[]）
 */
async function copyImages(db: Firestore, pid: string, rev: number, targets: readonly TargetPage[], copied: Map<string, Record<string, Copied>>, nowMs: number):
  Promise<{ hashes: string[]; created: number; missing: string[] }> {
  const src = imageSources(targets, copied);
  const entries = [...src.entries()];
  const res = { hashes: [] as string[], created: 0, missing: [] as string[] };
  let next = 0;
  const run = async () => {
    for (;;) {
      const e = entries[next++];
      if (!e) return;
      const [sha, pageKey] = e;
      const snap = await workImageRef(db, pid, pageKey, sha).get();
      const d = await verifiedImage(snap.exists ? obj(snap.data()) : undefined, sha);
      if (!d) { res.missing.push(sha); continue; }
      try {
        await versionImageRef(db, pid, rev, sha).create({
          schemaVersion: STUDIO_IMAGE_SCHEMA_VERSION, data: d.data, mime: d.mime, w: d.w, h: d.h, bytes: d.bytes, role: d.role, source: d.source, createdAt: nowMs,
        });
        res.created += 1;
      } catch (err) { if (!isAlreadyExists(err)) throw err; }
      res.hashes.push(sha);
    }
  };
  await Promise.all(Array.from({ length: Math.min(IMG_CONCURRENCY, entries.length) }, run));
  res.hashes.sort();
  return res;
}
