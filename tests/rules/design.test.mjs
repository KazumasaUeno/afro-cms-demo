// トップデザインの Rules（docs/design/LIVE_DESIGN_IMPL_PLAN.md §3 Rules・§4 U1-0・U1-1・U1-2・§7、データ設計 LIVE_DESIGN_DATA.md §2・§3.2・§9.1、
// 脅威モデル docs/reviews/2026-11-29-live-design-threat-model.md DS-7・DS-21・DT-33）。
// 段 0（U1-0）: 案件の design キーを許す（作成時は禁止）・design/*・designVersions/* は全拒否・承認の記録 kind design は全拒否。
//   既存の分岐（基本情報・アーカイブ・アサイン・相談・要件定義書・スケジュール・サイトマップ）は design キーを持つ案件でも通り、
//   どの既存分岐からも design は書けない（既存分岐の ch.hasOnly に design を入れない＝D-22）
// 段 1（U1-1 r3・Q-17）: 読み取りだけ開ける（design/* は admin・担当、版文書の get はお客様も E-5 の版だけ、list は admin・担当）。書き込みは段 0 のまま全拒否。
// 中身（版文書・internal・submit）は callable（Admin SDK）だけが書く。中身の検査は tests/functions/design-*.test.mjs
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { createRulesEnv } from './guard.mjs';
import { readFileSync } from 'node:fs';
import { collection, deleteDoc, getDoc, getDocs } from 'firebase/firestore';
import {
  ANSWERS, PROPOSAL, T0, USERS, approvalDoc, approveBatch, createProjectBatch, dbAs, doc, proxyApproveBatch, seed, serverTimestamp, setDoc, stamp, submitBatch, updateDoc, withdrawBatch, writeBatch,
  scheduleSeed, schedApproveBatch, schedInitBatch, schedProxyBatch, schedReopenBatch, schedSaveBatch, schedSubmitBatch, schedWithdrawBatch,
  siteApproveBatch, siteProxyBatch, siteReopenBatch, siteWithdrawBatch, sitemapSeed,
  designInternalDoc, designLogDoc, designReqDoc, designSeed, designSummary, designVersionDoc, dsgnApproveBatch, dsgnHash, dsgnProxyBatch, dsgnReopenBatch, dsgnWithdrawBatch,
  DSGN_ANSWERS, DSGN_SUMMARY_FORGED, deleteField, dsgnLogFor, aiSha, aiVersionSeed,
} from './fixtures.mjs';

let env;
before(async () => { env = await createRulesEnv(); });
after(async () => { await env?.clearFirestore(); await env?.cleanup(); });

const P = 'projects/p1';
const REQ = `${P}/design/requirements`;
const INT = `${P}/design/internal`;
const VER = (n) => `${P}/designVersions/r${n}`;
const ap = (aid) => `${P}/approvals/${aid}`;
const raw = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.firestore()));
/** 案件 p1 に design の要約を置く（Rules を通さない） */
const addDesign = (summary = designSummary({ state: 'approved' })) => raw((db) => updateDoc(doc(db, P), { design: summary }));
const upd = (uid, data) => updateDoc(doc(dbAs(env, uid), P), { ...data, ...stamp(uid) });
const ALL = ['admin1', 'devA', 'devB', 'client1'];

// ================= 段 0（U1-0） =================

describe('段 0（LIVE_DESIGN_IMPL_PLAN U1-0）', () => {
  test('stage0 design key keeps basic edit/archive/assign', async () => {
    // 基本情報の変更・アーカイブ／解除（開発者・admin）、アサインの変更（admin）
    for (const uid of ['devA', 'admin1']) {
      await seed(env);
      await addDesign();
      await assertSucceeds(upd(uid, { siteName: '新しいサイト名' }));
      await assertSucceeds(upd(uid, { archived: true }));
      await assertSucceeds(upd(uid, { archived: false }));
    }
    await seed(env);
    await addDesign();
    await assertSucceeds(upd('admin1', { memberUids: ['devA', 'devC'] }));
    // お客様の相談（consult）
    await seed(env);
    await addDesign();
    const db = dbAs(env, 'client1');
    const b = writeBatch(db);
    b.set(doc(db, 'projects/p1/messages/000001'), { schemaVersion: 1, seq: 1, text: '確認しました', side: 'client', authorUid: 'client1', authorName: USERS.client1.name, at: serverTimestamp() });
    b.update(doc(db, P), { consult: { count: 1, lastAt: serverTimestamp(), lastSide: 'client', lastName: USERS.client1.name } });
    await assertSucceeds(b.commit());
    // 要件定義書の確認依頼・差し戻し・お客様の承認・admin の代理承認
    for (const uid of ['devA', 'admin1']) {
      await seed(env);
      await addDesign(designSummary({ state: 'draft' }));
      await assertSucceeds(submitBatch(dbAs(env, uid), { uid }));
      await assertSucceeds(withdrawBatch(dbAs(env, uid), { uid }));
    }
    await seed(env, { reqState: 'analyzed' });
    await addDesign(designSummary({ state: 'draft' }));
    await assertSucceeds(approveBatch(dbAs(env, 'client1')));
    await seed(env, { reqState: 'analyzed' });
    await addDesign(designSummary({ state: 'draft' }));
    await assertSucceeds(proxyApproveBatch(dbAs(env, 'admin1')));
  });

  test('stage0 create with design denied', async () => {
    await seed(env);
    await assertFails(createProjectBatch(dbAs(env, 'devA'), { mutate: { project: { design: { status: 'approved', revision: 1 } } } }));
    await assertFails(createProjectBatch(dbAs(env, 'admin1'), { uid: 'admin1', pid: 'p8', key: 'admin-site.example.jp', mutate: { project: { memberUids: [], design: { status: 'draft', revision: 0 } } } }));
    await assertFails(createProjectBatch(dbAs(env, 'devA'), { mutate: { project: { design: 'draft' } } }));
    await assertSucceeds(createProjectBatch(dbAs(env, 'devA')));
  });

  test('stage0 basic branch cannot write design', async () => {
    // 既存の分岐（基本情報・アーカイブ・アサイン）と一緒に design を変える → 拒否
    await seed(env);
    await addDesign(designSummary({ state: 'requested' }));
    await assertFails(upd('devA', { siteName: '新しいサイト名', 'design.status': 'approved' }));
    await assertFails(upd('admin1', { siteName: '新しいサイト名', 'design.selected': 'premium' }));
    await assertFails(upd('admin1', { archived: true, 'design.status': 'draft' }));
    await assertFails(upd('admin1', { memberUids: ['devA'], 'design.status': 'draft' }));
    // 要約だけを好きな値で書く（none → approved）→ 全員拒否
    await seed(env, { reqState: 'approved' });
    for (const uid of ALL) await assertFails(upd(uid, { design: { status: 'approved', revision: 5, approvedRevision: 5, selected: 'minimal' } }));
    // design を map 以外へ置き換える（既存の分岐に乗せて）→ 拒否
    await seed(env);
    await raw((db) => updateDoc(doc(db, P), { design: designSummary({ state: 'draft' }) }));
    await assertFails(upd('devA', { siteName: '新しいサイト名', design: 'approved' }));
    // サイトマップの分岐（siteProjOk）に design を混ぜる → 拒否
    await designSeed(env, { state: 'requested', site: 'requested' });
    {
      const db = dbAs(env, 'devA');
      const b = writeBatch(db);
      b.update(doc(db, P), { 'sitemap.status': 'draft', 'design.status': 'draft', ...stamp('devA') });
      b.set(doc(db, ap('sitemap-r1-withdraw')), { ...approvalDoc('devA', 'withdraw', 1), kind: 'sitemap', note: 'サ'.repeat(200) });
      await assertFails(b.commit());
    }
  });

  test('stage0 design subcollections denied', async () => {
    await designSeed(env, { state: 'requested' });
    for (const uid of ALL) {
      const db = dbAs(env, uid);
      // 読み取りは段 1（U1-1 r3）で開けた（下の「段 1」の describe）。ここは書き込みだけ
      // 書き込み（create・update・delete）
      await assertFails(setDoc(doc(db, `${P}/design/x`), designReqDoc()));
      await assertFails(setDoc(doc(db, VER(2)), designVersionDoc(2)));
      await assertFails(updateDoc(doc(db, REQ), { editSeq: 4, ...stamp(uid) }));
      await assertFails(updateDoc(doc(db, INT), { updatedBy: uid }));
      await assertFails(updateDoc(doc(db, VER(1)), { contentHash: 'f'.repeat(64) }));
      await assertFails(deleteDoc(doc(db, REQ)));
      await assertFails(deleteDoc(doc(db, INT)));
      await assertFails(deleteDoc(doc(db, VER(1))));
    }
    // 文書が無い案件で create（初回の作成のふり）→ 拒否
    await designSeed(env, { state: 'none' });
    for (const uid of ALL) {
      const db = dbAs(env, uid);
      await assertFails(setDoc(doc(db, REQ), designReqDoc({ editSeq: 0, updatedBy: uid })));
      await assertFails(setDoc(doc(db, INT), designInternalDoc()));
      await assertFails(setDoc(doc(db, VER(1)), designVersionDoc(1)));
    }
  });

  test('stage0 kind design approvals denied', async () => {
    // 正しい形の取り下げ・本人承認・代理承認・やり直し → 拒否
    await designSeed(env, { state: 'requested' });
    await assertFails(dsgnWithdrawBatch(dbAs(env, 'devA')));
    await assertFails(dsgnWithdrawBatch(dbAs(env, 'admin1'), { uid: 'admin1' }));
    await assertFails(dsgnApproveBatch(dbAs(env, 'client1')));
    await assertFails(dsgnProxyBatch(dbAs(env, 'admin1')));
    await designSeed(env, { state: 'approved' });
    await assertFails(dsgnReopenBatch(dbAs(env, 'devA')));
    // 記録だけ（案件の要約を変えない）でも拒否
    await designSeed(env, { state: 'requested' });
    for (const uid of ALL) await assertFails(setDoc(doc(dbAs(env, uid), ap('design-r1-withdraw')), designLogDoc(uid, 'withdraw', 1, { note: 'デ'.repeat(200) })));
    // submit の記録（クライアントは submit を書けない）→ 拒否
    await designSeed(env, { state: 'draft' });
    for (const uid of ['admin1', 'devA']) {
      const db = dbAs(env, uid);
      const b = writeBatch(db);
      b.update(doc(db, P), { 'design.status': 'requested', 'design.revision': 1, 'design.requestedAt': serverTimestamp(), 'design.contentHash': dsgnHash(1), ...stamp(uid) });
      b.set(doc(db, ap('design-r1-submit')), designLogDoc(uid, 'submit', 1, { contentHash: dsgnHash(1) }));
      await assertFails(b.commit());
    }
    // kind 'design' で他の記録の ID（requirements-r1-submit・schedule-r1-submit・sitemap-r1-withdraw）→ 拒否
    await seed(env);
    await assertFails(submitBatch(dbAs(env, 'devA'), { mutate: { log: { ...approvalDoc('devA', 'submit', 1, { answers: ANSWERS, proposal: PROPOSAL }), kind: 'design' } } }));
    await scheduleSeed(env, { state: 'draft' });
    await assertFails(setDoc(doc(dbAs(env, 'devA'), ap('schedule-r1-submit')), designLogDoc('devA', 'submit', 1)));
    await sitemapSeed(env, { state: 'requested' });
    await assertFails(setDoc(doc(dbAs(env, 'devA'), ap('sitemap-r1-withdraw')), designLogDoc('devA', 'withdraw', 1, { note: 'デ'.repeat(200) })));
  });

  test('stage0 schedule+sitemap flows unchanged', async () => {
    // スケジュールの全操作（design を持つ案件でも通る）
    const withDesign = async (state, extra = {}) => { await scheduleSeed(env, { state, ...extra }); await addDesign(designSummary({ state: 'draft' })); };
    await withDesign('none'); await assertSucceeds(schedInitBatch(dbAs(env, 'devA')));
    await withDesign('approved', { done: false }); await assertSucceeds(schedSaveBatch(dbAs(env, 'devA')));
    await withDesign('draft'); await assertSucceeds(schedSubmitBatch(dbAs(env, 'devA')));
    await withDesign('requested'); await assertSucceeds(schedWithdrawBatch(dbAs(env, 'devA')));
    await withDesign('requested'); await assertSucceeds(schedApproveBatch(dbAs(env, 'client1')));
    await withDesign('requested'); await assertSucceeds(schedProxyBatch(dbAs(env, 'admin1')));
    await withDesign('approved'); await assertSucceeds(schedReopenBatch(dbAs(env, 'devA')));
    // サイトマップのクライアントが書く 4 操作（design を持つ案件でも通る）
    await designSeed(env, { state: 'draft', site: 'requested' }); await assertSucceeds(siteWithdrawBatch(dbAs(env, 'devA')));
    await designSeed(env, { state: 'draft', site: 'requested' }); await assertSucceeds(siteWithdrawBatch(dbAs(env, 'admin1'), { uid: 'admin1' }));
    await designSeed(env, { state: 'draft', site: 'requested' }); await assertSucceeds(siteApproveBatch(dbAs(env, 'client1')));
    await designSeed(env, { state: 'draft', site: 'requested' }); await assertSucceeds(siteProxyBatch(dbAs(env, 'admin1')));
    await designSeed(env, { state: 'requested', site: 'approved' }); await assertSucceeds(siteReopenBatch(dbAs(env, 'devA')));
  });
});

// ================= 段 1（U1-1 r3。読み取りだけ。書き込みは段 0 のままクライアント全員拒否＝Q-17） =================

describe('段 1（LIVE_DESIGN_IMPL_PLAN U1-1 r3）', () => {
  const STAFF = ['admin1', 'devA', 'devB'];                                     // admin・担当（社内・協力会社）
  const OUTSIDERS = ['devC', 'devP2', 'devNoAff', 'devOff', 'adminOff', 'client2', 'clientOff']; // 担当外の開発者・無効・他案件のお客様
  const canGet = (uid, path) => getDoc(doc(dbAs(env, uid), path));
  /** 要約だけを差し替える（版文書は designSeed が置いた r1〜r{rev} のまま） */
  const setSummary = (summary) => raw((db) => updateDoc(doc(db, P), { design: summary }));
  const prevApproved = { approvedRevision: 1, approvedAt: T0, approvedBy: 'client1', approvalId: 'design-r1-approve', selected: 'minimal' };

  test('requirements/internal read by admin/assigned only (client/other dev denied)', async () => {
    await designSeed(env, { state: 'requested' });
    for (const uid of STAFF) {
      await assertSucceeds(canGet(uid, REQ));
      await assertSucceeds(canGet(uid, INT));
      await assertSucceeds(getDocs(collection(dbAs(env, uid), `${P}/design`)));
      await assertFails(canGet(uid, `${P}/design/other`));                     // requirements・internal 以外の ID
    }
    for (const uid of ['client1', ...OUTSIDERS]) {
      await assertFails(canGet(uid, REQ));
      await assertFails(canGet(uid, INT));
      await assertFails(getDocs(collection(dbAs(env, uid), `${P}/design`)));
    }
    // 他案件（p2）の design/* は p1 の担当では読めない・p2 の担当は読める（文書は無いが許可）
    await assertFails(canGet('devA', 'projects/p2/design/requirements'));
    await assertSucceeds(canGet('devC', 'projects/p2/design/requirements'));
  });

  test('version get: client only requested/approved revision of own project (E-5)', async () => {
    // 依頼中 r1 → お客様は r1 を読める
    await designSeed(env, { state: 'requested' });
    await assertSucceeds(canGet('client1', VER(1)));
    for (const uid of STAFF) await assertSucceeds(canGet(uid, VER(1)));
    for (const uid of OUTSIDERS) await assertFails(canGet(uid, VER(1)));       // 他案件のお客様・担当外の開発者を含む
    await assertFails(canGet('client1', VER(2)));                            // まだ無い版
    // 承認済み r1
    await designSeed(env, { state: 'approved' });
    await assertSucceeds(canGet('client1', VER(1)));
    await assertFails(canGet('client2', VER(1)));
    // やり直し後に r2 を依頼中（前回承認 r1 も読める）
    await designSeed(env, { state: 'requested', rev: 2 });
    await setSummary({ ...designSummary({ state: 'requested', rev: 2 }), ...prevApproved });
    await assertSucceeds(canGet('client1', VER(1)));
    await assertSucceeds(canGet('client1', VER(2)));
    await assertFails(canGet('client1', VER(3)));
    await assertFails(canGet('client2', VER(2)));
    // やり直し中（draft・前回承認 r1）→ r1 だけ
    await setSummary({ ...designSummary({ state: 'approved', rev: 1 }), status: 'draft' });
    await assertSucceeds(canGet('client1', VER(1)));
    await assertFails(canGet('client1', VER(2)));
  });

  test('withdrawn version denied to client', async () => {
    // r1 を取り下げ（draft・承認なし）→ お客様は r1 を読めない。admin・担当は読める
    await designSeed(env, { state: 'draft', rev: 1 });
    await assertFails(canGet('client1', VER(1)));
    await assertSucceeds(canGet('devA', VER(1)));
    await assertSucceeds(canGet('admin1', VER(1)));
    // 前回承認 r1・r2 を取り下げ → r1 は読める・r2 は読めない
    await designSeed(env, { state: 'draft', rev: 2 });
    await setSummary({ ...designSummary({ state: 'draft', rev: 2 }), ...prevApproved });
    await assertSucceeds(canGet('client1', VER(1)));
    await assertFails(canGet('client1', VER(2)));
    // 要約が無い案件（式のエラー＝拒否）
    await designSeed(env, { state: 'none' });
    await raw((db) => setDoc(doc(db, VER(1)), designVersionDoc(1)));
    await assertFails(canGet('client1', VER(1)));
    await assertSucceeds(canGet('devA', VER(1)));
  });

  test('version list denied to client', async () => {
    await designSeed(env, { state: 'approved' });
    for (const uid of STAFF) await assertSucceeds(getDocs(collection(dbAs(env, uid), `${P}/designVersions`)));
    for (const uid of ['client1', ...OUTSIDERS]) await assertFails(getDocs(collection(dbAs(env, uid), `${P}/designVersions`)));
  });

  test('client/dev/admin writes to design/*, designVersions/*, kind design approvals, projects.design all denied (stage 1)', async () => {
    const WRITERS = [...ALL, 'admin2', 'devC', 'client2'];
    await designSeed(env, { state: 'requested' });
    for (const uid of WRITERS) {
      const db = dbAs(env, uid);
      await assertFails(setDoc(doc(db, REQ), designReqDoc({ updatedBy: uid })));
      await assertFails(updateDoc(doc(db, REQ), { editSeq: 4, ...stamp(uid) }));
      await assertFails(updateDoc(doc(db, INT), { updatedBy: uid }));
      await assertFails(setDoc(doc(db, VER(2)), designVersionDoc(2)));
      await assertFails(updateDoc(doc(db, VER(1)), { contentHash: 'f'.repeat(64) }));
      await assertFails(deleteDoc(doc(db, REQ)));
      await assertFails(deleteDoc(doc(db, VER(1))));
      await assertFails(setDoc(doc(db, ap('design-r1-withdraw')), designLogDoc(uid, 'withdraw', 1, { note: 'デ'.repeat(200) })));
      await assertFails(upd(uid, { 'design.status': 'approved' }));
      await assertFails(upd(uid, { siteName: '新しいサイト名', 'design.selected': 'premium' }));
    }
    // 文書が無い案件で requirements の作成（初回の保存のふり）
    await designSeed(env, { state: 'none' });
    for (const uid of WRITERS) await assertFails(setDoc(doc(dbAs(env, uid), REQ), designReqDoc({ editSeq: 0, updatedBy: uid })));
    // 正しい形の遷移 4 つ（取り下げ・本人承認・代理承認・やり直し）
    await designSeed(env, { state: 'requested' });
    await assertFails(dsgnWithdrawBatch(dbAs(env, 'devA')));
    await assertFails(dsgnWithdrawBatch(dbAs(env, 'admin1'), { uid: 'admin1' }));
    await assertFails(dsgnApproveBatch(dbAs(env, 'client1')));
    await assertFails(dsgnProxyBatch(dbAs(env, 'admin1')));
    await designSeed(env, { state: 'approved' });
    await assertFails(dsgnReopenBatch(dbAs(env, 'devA')));
    await assertFails(dsgnReopenBatch(dbAs(env, 'admin1'), { uid: 'admin1' }));
  });

  test('basic edit/archive/assign still pass with design key', async () => {
    for (const uid of ['devA', 'admin1']) {
      await designSeed(env, { state: 'approved' });
      await assertSucceeds(upd(uid, { siteName: '新しいサイト名' }));
      await assertSucceeds(upd(uid, { archived: true }));
      await assertSucceeds(upd(uid, { archived: false }));
    }
    await designSeed(env, { state: 'requested' });
    await assertSucceeds(upd('admin1', { memberUids: ['devA', 'devC'] }));
    // 担当を外れた開発者（devB）は読めなくなる
    await assertFails(canGet('devB', REQ));
    await assertFails(canGet('devB', VER(1)));
  });
});

// ================= 段 1 の拒否の網羅（U1-2 r3。読み取りの主体・クライアント発の書き込みの全拒否。判定の中身は tests/functions/design-*.test.mjs＝Q-21） =================

describe('段 1 の拒否の網羅（LIVE_DESIGN_IMPL_PLAN U1-2 r3）', () => {
  const canGet = (db, path) => getDoc(doc(db, path));
  const canList = (db, path) => getDocs(collection(db, path));
  const WRITERS = ['admin1', 'admin2', 'devA', 'devB', 'devC', 'client1', 'client2'];
  /** DT-02 の主体（id → Firestore）。未ログイン・メール未確認・メール不一致・アカウント無し・無効・担当外（社内・協力会社・所属なし）・他案件のお客様 */
  const outsiders = () => ({
    unauth: env.unauthenticatedContext().firestore(),
    devAUnverified: dbAs(env, 'devA', { email_verified: false }),
    adminUnverified: dbAs(env, 'admin1', { email_verified: false }),
    clientUnverified: dbAs(env, 'client1', { email_verified: false }),
    devAOtherEmail: dbAs(env, 'devA', { email: 'other@afro.example' }),
    adminOtherEmail: dbAs(env, 'admin1', { email: 'other@afro.example' }),
    clientOtherEmail: dbAs(env, 'client1', { email: 'other@customer.example' }),
    noAccount: env.authenticatedContext('ghost', { email: 'ghost@afro.example', email_verified: true }).firestore(),
    devOff: dbAs(env, 'devOff'), adminOff: dbAs(env, 'adminOff'), clientOff: dbAs(env, 'clientOff'),
    devC: dbAs(env, 'devC'), devP2: dbAs(env, 'devP2'), devNoAff: dbAs(env, 'devNoAff'), client2: dbAs(env, 'client2'),
  });
  const READ_PATHS = [REQ, INT, VER(1)];
  /** 案件 p1 の design 要約を Rules を通さずに読む */
  const readSummary = async () => { let s; await raw(async (db) => { s = (await getDoc(doc(db, P))).data().design; }); return s; };

  test('DT-01 admin (unassigned, zero-assignee project) and assigned can read design/* and versions', async () => {
    await designSeed(env, { state: 'requested' });
    for (const uid of ['admin1', 'admin2', 'devA', 'devB']) {
      const db = dbAs(env, uid);
      for (const p of READ_PATHS) await assertSucceeds(canGet(db, p));
      await assertSucceeds(canList(db, `${P}/design`));
      await assertSucceeds(canList(db, `${P}/designVersions`));
    }
    // 担当 0 人の案件でも admin は読める・元の担当は読めない
    await raw((db) => updateDoc(doc(db, P), { memberUids: [] }));
    for (const uid of ['admin1', 'admin2']) for (const p of READ_PATHS) await assertSucceeds(canGet(dbAs(env, uid), p));
    for (const uid of ['devA', 'devB']) for (const p of READ_PATHS) await assertFails(canGet(dbAs(env, uid), p));
  });

  test('DT-02 outsiders denied get/list/create/update/delete on design/* and designVersions/*', async () => {
    await designSeed(env, { state: 'approved' });
    for (const [id, db] of Object.entries(outsiders())) {
      for (const p of READ_PATHS) await assertFails(canGet(db, p), `${id} get ${p}`);
      await assertFails(canList(db, `${P}/design`), `${id} list design`);
      await assertFails(canList(db, `${P}/designVersions`), `${id} list versions`);
      await assertFails(setDoc(doc(db, REQ), designReqDoc({ updatedBy: 'devA' })), `${id} set req`);
      await assertFails(updateDoc(doc(db, REQ), { editSeq: 4 }), `${id} update req`);
      await assertFails(setDoc(doc(db, INT), designInternalDoc()), `${id} set internal`);
      await assertFails(setDoc(doc(db, VER(2)), designVersionDoc(2)), `${id} create version`);
      await assertFails(updateDoc(doc(db, VER(1)), { contentHash: 'f'.repeat(64) }), `${id} update version`);
      await assertFails(deleteDoc(doc(db, VER(1))), `${id} delete version`);
    }
  });

  test('DT-03 client: requirements/internal/aiDrafts design and list denied; only requested/approved version readable', async () => {
    const c = () => dbAs(env, 'client1');
    await designSeed(env, { state: 'requested' });
    await raw((db) => setDoc(doc(db, `${P}/aiDrafts/design`), { schemaVersion: 1, updatedAt: T0 }));
    await assertFails(canGet(c(), REQ));
    await assertFails(canGet(c(), INT));
    await assertFails(canGet(c(), `${P}/aiDrafts/design`));
    await assertFails(canList(c(), `${P}/design`));
    await assertFails(canList(c(), `${P}/designVersions`));
    await assertSucceeds(canGet(c(), VER(1)));                                   // 依頼中の版
    await designSeed(env, { state: 'approved' });
    await assertSucceeds(canGet(c(), VER(1)));                                   // 承認済みの版
    await assertFails(canList(c(), `${P}/designVersions`));
    for (const vid of ['r01', 'R1', '1', 'r1 ']) await assertFails(canGet(c(), `${P}/designVersions/${vid}`), `vid ${vid}`); // vid の形の違い
    await designSeed(env, { state: 'draft', rev: 1 });
    await assertFails(canGet(c(), VER(1)));                                      // 取り下げた版（承認なし）
    await designSeed(env, { state: 'requested', rev: 2 });
    await raw((db) => updateDoc(doc(db, P), { 'design.status': 'draft' }));      // r2 を取り下げ・承認なし
    await assertFails(canGet(c(), VER(1)));                                      // draft 中の未承認の過去版
    await assertFails(canGet(c(), VER(2)));
    // design 要約の無い案件の r1 → 拒否（式のエラー）
    await designSeed(env, { state: 'none' });
    await raw((db) => setDoc(doc(db, VER(1)), designVersionDoc(1)));
    await assertFails(canGet(c(), VER(1)));
  });

  test('DT-06 summary/approval docs with unknown or internal keys denied', async () => {
    await designSeed(env, { state: 'requested' });
    const extras = [{ editSeq: 4 }, { aiRequestId: 'req-1' }, { answers: DSGN_ANSWERS }, { lastError: 'x' }, { usage: { tokens: 1 } }, { score: 90 }, { brandNote: 'メモ' }];
    for (const uid of ['admin1', 'devA', 'client1']) {
      for (const x of extras) {
        const [k, v] = Object.entries(x)[0];
        await assertFails(upd(uid, { [`design.${k}`]: v }), `${uid} summary ${k}`);
        await assertFails(setDoc(doc(dbAs(env, uid), ap('design-r1-approve')), { ...dsgnLogFor(uid, 'approve', 1), ...x }), `${uid} log ${k}`);
        await assertFails(updateDoc(doc(dbAs(env, uid), VER(1)), x), `${uid} version ${k}`);
      }
      // 既存の記録（submit）を書き換える・消す → 拒否
      await assertFails(updateDoc(doc(dbAs(env, uid), ap('design-r1-submit')), { answers: DSGN_ANSWERS }), `${uid} update submit log`);
      await assertFails(deleteDoc(doc(dbAs(env, uid), ap('design-r1-submit'))), `${uid} delete submit log`);
    }
  });

  test('every role cannot write design summary keys (status/revision/contentHash/sitemapRevision/approved*/selected/approvedVia)', async () => {
    // approvedVia の削除は proxy で承認済みの要約で試す（無いキーの削除は変更なし＝stamp だけの基本情報の更新として通るため）
    for (const [state, approvedVia] of [['draft'], ['requested'], ['approved'], ['approved', 'proxy']]) {
      await designSeed(env, { state, approvedVia });
      const cur = designSummary({ state, approvedVia });
      for (const uid of WRITERS) {
        for (const [k, v] of Object.entries(DSGN_SUMMARY_FORGED)) {
          if (cur[k] === v) continue;                                            // 今の値と同じ（変更なし）は試さない（proxy の approvedVia は下の削除で試す）
          await assertFails(upd(uid, { [`design.${k}`]: v }), `${state} ${uid} ${k}`);
        }
        await assertFails(upd(uid, { design: { ...DSGN_SUMMARY_FORGED } }), `${state} ${uid} replace`);
        await assertFails(upd(uid, { design: deleteField() }), `${state} ${uid} delete`);
        if (approvedVia) await assertFails(upd(uid, { 'design.approvedVia': deleteField() }), `${state} ${uid} drop approvedVia`);
      }
    }
    // 要約の無い案件に要約を作る → 全員拒否
    await designSeed(env, { state: 'none' });
    for (const uid of WRITERS) await assertFails(upd(uid, { design: designSummary({ state: 'draft' }) }), `none ${uid}`);
  });

  test('client cannot create design-r{N}-{action} for any action', async () => {
    const ACTIONS = ['submit', 'withdraw', 'approve', 'reopen', 'proxy', 'cancel'];
    for (const state of ['draft', 'requested', 'approved']) {
      await designSeed(env, { state });
      for (const uid of WRITERS) {
        const db = dbAs(env, uid);
        for (const action of ACTIONS) {
          for (const n of [1, 2, 50]) await assertFails(setDoc(doc(db, ap(`design-r${n}-${action}`)), dsgnLogFor(uid, action, n)), `${state} ${uid} design-r${n}-${action}`);
        }
        // kind design を形の違う ID・他 kind の ID に → 拒否
        for (const aid of ['design-r0-submit', 'design-r51-withdraw', 'design-rx-approve', 'sitemap-r1-approve', 'requirements-r1-approve']) {
          await assertFails(setDoc(doc(db, ap(aid)), dsgnLogFor(uid, 'approve', 1)), `${state} ${uid} ${aid}`);
        }
      }
    }
  });

  test('basic edit with design key passes (AC-31)', async () => {
    for (const state of ['draft', 'requested', 'approved']) {
      for (const uid of ['devA', 'devB', 'admin1']) {
        await designSeed(env, { state });
        await assertSucceeds(upd(uid, { siteName: '新しいサイト名' }), `${state} ${uid} basic`);
        await assertSucceeds(upd(uid, { archived: true }), `${state} ${uid} archive`);
        await assertSucceeds(upd(uid, { archived: false }), `${state} ${uid} unarchive`);
        assert.deepStrictEqual(await readSummary(), designSummary({ state }), `${state} ${uid}: design 要約が変わった`);
      }
      await designSeed(env, { state });
      await assertSucceeds(upd('admin1', { memberUids: ['devA', 'devC'] }), `${state} assign`);
      assert.deepStrictEqual(await readSummary(), designSummary({ state }), `${state} assign: design 要約が変わった`);
    }
    // 担当外の開発者・お客様は基本情報を書けない（design の有無で変わらない）
    await designSeed(env, { state: 'approved' });
    await assertFails(upd('devC', { siteName: '乗っ取り' }));
    await assertFails(upd('client1', { siteName: '乗っ取り' }));
  });

  test('DT-33 design key: create denied, basic branch cannot carry design', async () => {
    await designSeed(env, { state: 'approved' });
    await assertFails(createProjectBatch(dbAs(env, 'devA'), { mutate: { project: { design: designSummary({ state: 'approved' }) } } }));
    await assertFails(createProjectBatch(dbAs(env, 'admin1'), { uid: 'admin1', pid: 'p8', key: 'admin-site.example.jp', mutate: { project: { memberUids: [], design: {} } } }));
    for (const uid of ['devA', 'admin1']) {
      await assertFails(upd(uid, { siteName: '新しいサイト名', 'design.selected': 'creative' }), `${uid} basic+selected`);
      await assertFails(upd(uid, { archived: true, 'design.status': 'draft' }), `${uid} archive+status`);
      await assertFails(upd(uid, { siteName: '新しいサイト名', design: deleteField() }), `${uid} basic+delete`);
      await assertFails(upd(uid, { siteName: '新しいサイト名', design: [] }), `${uid} basic+list`);
    }
    await assertFails(upd('admin1', { memberUids: ['devA'], 'design.approvedVia': 'proxy' }));
    await assertSucceeds(createProjectBatch(dbAs(env, 'devA')));                 // design 無しの作成は通る（対照）
  });
});

// ================= デザインのスタッフメモ（design/memo。お客様が依頼中・承認済みの間だけ get できる。書き込みは全拒否） =================

describe('design memo rules (design/memo)', () => {
  const MEMO = `${P}/design/memo`;
  const memoDoc = () => ({ schemaVersion: 1, notes: { minimal: 'ミニマルの見どころ', premium: 'プレミアムの注意点' }, editSeq: 2, updatedAt: T0 });
  const putMemo = () => raw((db) => setDoc(doc(db, MEMO), memoDoc()));
  const putMemoP2 = () => raw((db) => setDoc(doc(db, 'projects/p2/design/memo'), memoDoc()));
  const canGet = (uid, path = MEMO) => getDoc(doc(dbAs(env, uid), path));
  const STAFF = ['admin1', 'admin2', 'devA', 'devB'];                          // devB = 協力会社の担当（読み取りだけ許可）
  const OUT = ['devC', 'devP2', 'devNoAff', 'devOff', 'adminOff', 'client2', 'clientOff'];

  test('1 staff (admin/assigned incl. partner dev) can get memo in every status; list too', async () => {
    for (const state of ['draft', 'requested', 'approved']) {
      await designSeed(env, { state }); await putMemo();
      for (const uid of STAFF) await assertSucceeds(canGet(uid));
    }
    for (const uid of STAFF) await assertSucceeds(getDocs(collection(dbAs(env, uid), `${P}/design`)));
  });

  test('2 client of project: get allowed at requested/approved only', async () => {
    await designSeed(env, { state: 'requested' }); await putMemo();
    await assertSucceeds(canGet('client1'));
    await designSeed(env, { state: 'approved' }); await putMemo();
    await assertSucceeds(canGet('client1'));
  });

  test('3 client denied on draft (never requested / withdrawn / reopened) and when design summary is absent', async () => {
    await designSeed(env, { state: 'draft' }); await putMemo();
    await assertFails(canGet('client1'));
    // 取り下げ後（draft・rev 1・承認なし）
    await designSeed(env, { state: 'draft', rev: 1 }); await putMemo();
    await assertFails(canGet('client1'));
    // やり直し後（前回承認 r1 を持つ draft）でも見えない（approvedRevision は見ない）
    await designSeed(env, { state: 'approved' }); await putMemo();
    await raw((db) => updateDoc(doc(db, P), { 'design.status': 'draft' }));
    await assertFails(canGet('client1'));
    // 要約なし（式のエラー＝拒否）。スタッフは読める
    await designSeed(env, { state: 'none' }); await putMemo();
    await assertFails(canGet('client1'));
    await assertSucceeds(canGet('devA'));
  });

  test('4 missing doc: allowed at requested for client and staff (not-found is not a denial)', async () => {
    await designSeed(env, { state: 'requested' });
    await raw((db) => deleteDoc(doc(db, MEMO)));
    await assertSucceeds(canGet('client1'));
    await assertSucceeds(canGet('devA'));
    await designSeed(env, { state: 'draft' });
    await raw((db) => deleteDoc(doc(db, MEMO)));
    await assertFails(canGet('client1'));
  });

  test('5 other project / outsiders denied (client of p2, unassigned dev, disabled, unauthenticated, unverified)', async () => {
    await designSeed(env, { state: 'requested' }); await putMemo(); await putMemoP2();
    for (const uid of OUT) await assertFails(canGet(uid));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), MEMO)));
    await assertFails(getDoc(doc(dbAs(env, 'client1', { email_verified: false }), MEMO)));
    await assertFails(getDoc(doc(dbAs(env, 'devA', { email_verified: false }), MEMO)));
    // client1 は p2 のメモを読めない・devA も p2 は読めない
    await assertFails(canGet('client1', 'projects/p2/design/memo'));
    await assertFails(canGet('devA', 'projects/p2/design/memo'));
    await assertSucceeds(canGet('devC', 'projects/p2/design/memo'));
  });

  test('6 client cannot list design/ ; other design docs stay staff-only (requirements/internal denied to client)', async () => {
    await designSeed(env, { state: 'requested' }); await putMemo();
    await assertFails(getDocs(collection(dbAs(env, 'client1'), `${P}/design`)));
    await assertFails(canGet('client1', REQ));
    await assertFails(canGet('client1', INT));
    await assertFails(canGet('client1', `${P}/design/other`));
    await assertFails(canGet('devA', `${P}/design/other`));
  });

  test('7 all clients incl. admin: create/update/delete memo and memo-event log denied', async () => {
    await designSeed(env, { state: 'requested' }); await putMemo();
    const EV = `${P}/designMemoEvents/e1`;
    for (const uid of [...ALL, 'admin2', 'devC', 'client2']) {
      const db = dbAs(env, uid);
      await assertFails(setDoc(doc(db, MEMO), memoDoc()));
      await assertFails(updateDoc(doc(db, MEMO), { 'notes.minimal': '書き換え', editSeq: 3 }));
      await assertFails(deleteDoc(doc(db, MEMO)));
      await assertFails(setDoc(doc(db, EV), { kind: 'design-memo-saved', variant: 'minimal', editSeq: 1 }));
      await assertFails(getDoc(doc(db, EV)));                                   // 記録は社内でもクライアントからは読まない（match 無し）
    }
    await designSeed(env, { state: 'none' });
    for (const uid of [...ALL, 'admin2']) await assertFails(setDoc(doc(dbAs(env, uid), MEMO), memoDoc()));
  });
});

// ================= AI 版の HTML（IMPL_PLAN_STUDIO_AI_ONLY U3・DATA_STUDIO_AI_ONLY §8・SO-TEST-04） =================

describe('AI 版 designVersions/{vid}/aiHtml/{h}（SO-TEST-04）', () => {
  const H1 = aiSha('a1'); const H2 = aiSha('b2'); const ORPHAN = aiSha('c3');
  const HTML = (n, h) => `${P}/designVersions/r${n}/aiHtml/${h}`;
  const canGet = (uid, path) => getDoc(doc(dbAs(env, uid), path));
  const canList = (uid, path) => getDocs(collection(dbAs(env, uid), path));
  const STAFF = ['admin1', 'admin2', 'devA', 'devB'];            // admin・担当（devB は協力会社の担当＝AI 版を見るのは可）
  const OUT = ['devC', 'devP2', 'devNoAff', 'devOff', 'adminOff', 'client2', 'clientOff'];
  const seedAi = async (state, o = {}) => { await designSeed(env, { state, rev: o.rev }); await aiVersionSeed(env, { n: o.rev ?? 1, ...o.ai }); };

  test('お客様: 今の版（依頼中・承認済み）の目録に載った HTML は読める／載っていない HTML（孤児）は読めない', async () => {
    for (const state of ['requested', 'approved']) {
      await seedAi(state);
      await assertSucceeds(canGet('client1', HTML(1, H1)));
      await assertSucceeds(canGet('client1', HTML(1, H2)));
      await assertFails(canGet('client1', HTML(1, ORPHAN)), `${state} orphan`);
      await assertFails(canGet('client1', HTML(1, aiSha('d4'))), `${state} nonexistent`);
    }
  });

  test('お客様: draft（取り下げ後）は今の版も読めない。前回承認した版は読める。承認していない過去版は読めない', async () => {
    await seedAi('draft', { rev: 1 });
    await assertFails(canGet('client1', HTML(1, H1)));
    // r1 承認済み → r2 を依頼 → 取り下げ（draft）: 前回承認の r1 は読める・r2 は読めない
    await designSeed(env, { state: 'draft', rev: 2 });
    await raw((db) => updateDoc(doc(db, P), { design: { ...designSummary({ state: 'draft', rev: 2 }), approvedRevision: 1, approvedAt: T0, approvedBy: 'client1', approvalId: 'design-r1-approve', selected: 'minimal' } }));
    await aiVersionSeed(env, { n: 1 });
    await aiVersionSeed(env, { n: 2, hashes: [aiSha('e5')], extra: [] });
    await assertSucceeds(canGet('client1', HTML(1, H1)));
    await assertFails(canGet('client1', HTML(2, aiSha('e5'))));
    // r1 の HTML は r2 の URL からは読めない（版ごとの目録に照合される）
    await raw((db) => setDoc(doc(db, HTML(2, H1)), { schemaVersion: 1, html: 'x', bytes: 1, htmlSha256: H1, createdAt: T0 }));
    await assertFails(canGet('client1', HTML(2, H1)));
  });

  test('SO-INT: customerVisible が true でない版（false・キー無し）の HTML はお客様は読めない（依頼中・承認済みでも）。admin・担当は読める', async () => {
    for (const state of ['requested', 'approved']) {
      for (const customerVisible of [false, 'absent']) {
        await seedAi(state, { ai: { customerVisible } });
        await assertFails(canGet('client1', HTML(1, H1)), `${state} ${customerVisible}`);
        for (const uid of STAFF) await assertSucceeds(canGet(uid, HTML(1, H1)), `${uid} ${state} ${customerVisible}`);
      }
      await seedAi(state, { ai: { customerVisible: true } });
      await assertSucceeds(canGet('client1', HTML(1, H1)), `${state} true`);
    }
    await seedAi('requested', { ai: { customerVisible: 'true' } });
    await assertFails(canGet('client1', HTML(1, H1)), '文字列 true は不可');
  });

  test('お客様: 他案件のお客様・無効なお客様・担当外は読めない／list はお客様不可', async () => {
    await seedAi('requested');
    for (const uid of OUT) await assertFails(canGet(uid, HTML(1, H1)), uid);
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), HTML(1, H1))));
    await assertFails(canList('client1', `${P}/designVersions/r1/aiHtml`));
  });

  test('旧版（htmlHashes 無し・source 無し）の版ではお客様は aiHtml を読めない（拒否側に倒れる）。admin・担当は読める', async () => {
    await seedAi('requested', { ai: { listed: false } });
    await assertFails(canGet('client1', HTML(1, H1)));
    for (const uid of STAFF) await assertSucceeds(canGet(uid, HTML(1, H1)), uid);
    // design 要約の無い案件も拒否（式のエラー）
    await designSeed(env, { state: 'none' });
    await aiVersionSeed(env, { n: 1 });
    await assertFails(canGet('client1', HTML(1, H1)));
  });

  test('admin・担当（協力会社を含む）は get・list 可（孤児も）／担当外・無効・他案件は不可', async () => {
    await seedAi('approved');
    for (const uid of STAFF) {
      await assertSucceeds(canGet(uid, HTML(1, H1)), uid);
      await assertSucceeds(canGet(uid, HTML(1, ORPHAN)), `${uid} orphan`);
      await assertSucceeds(canList(uid, `${P}/designVersions/r1/aiHtml`), `${uid} list`);
    }
    for (const uid of OUT) await assertFails(canList(uid, `${P}/designVersions/r1/aiHtml`), `${uid} list`);
  });

  test('SO-TEST-01(d): 全員（admin・担当・お客様・無効・未ログイン）の create・update・delete を拒否', async () => {
    await seedAi('requested');
    const dbs = [...STAFF, 'client1', ...OUT].map((u) => dbAs(env, u)).concat(env.unauthenticatedContext().firestore());
    for (const db of dbs) {
      await assertFails(setDoc(doc(db, HTML(1, aiSha('f6'))), { schemaVersion: 1, html: 'x', bytes: 1, htmlSha256: aiSha('f6'), createdAt: T0 }));
      await assertFails(setDoc(doc(db, HTML(1, H1)), { schemaVersion: 1, html: 'y', bytes: 1, htmlSha256: H1, createdAt: T0 }));
      await assertFails(updateDoc(doc(db, HTML(1, H1)), { html: '<script>1</script>' }));
      await assertFails(deleteDoc(doc(db, HTML(1, H1))));
    }
  });

  test('目録（版本体）の match は変わっていない: お客様は目録の get 可・一覧不可、書き込み全拒否', async () => {
    await seedAi('requested');
    await assertSucceeds(canGet('client1', VER(1)));
    await assertFails(canList('client1', `${P}/designVersions`));
    for (const uid of [...STAFF, 'client1']) await assertFails(updateDoc(doc(dbAs(env, uid), VER(1)), { htmlHashes: [ORPHAN] }), uid);
  });

  test('studioAi* の match にお客様（clientOf）の分岐が無い（SO-SEC-09。Rules の文面を固定）', () => {
    const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
    const start = rules.indexOf('match /studioAi/{doc}');
    const end = rules.indexOf('// ---------- approvals');
    assert.ok(start > 0 && end > start, 'studioAi の範囲が見つかる');
    const block = rules.slice(start, end).split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.ok(!/clientOf|isClient|dsgnVerVisible/.test(block), 'studioAi* にお客様の分岐が無い');
  });
});

// ================= U-R0: お客様の版の目録の get を fail-closed に（IMPL_PLAN_STUDIO_HTML_IO P-18・PLAN_REVIEW r1 SEC-1〜3・CR-H3） =================
// 述語 dsgnVerClientOk: お客様の get は dsgnVerVisible に加え、customerVisible が true、または旧テンプレ（source も kind も無い）の版だけ。
describe('U-R0 designVersions/{vid} お客様の get は customerVisible が true の版か旧テンプレだけ', () => {
  const canGet = (uid, path) => getDoc(doc(dbAs(env, uid), path));
  const STAFF = ['admin1', 'admin2', 'devA', 'devB'];
  const OUT = ['devC', 'devP2', 'devNoAff', 'devOff', 'adminOff', 'client2', 'clientOff'];
  const CV = [[true, true], [false, false], ['absent', false], ['true', false]];   // [customerVisible の値, お客様が読めるか]
  const seedAi = async (state, o = {}) => { await designSeed(env, { state, rev: o.rev }); await aiVersionSeed(env, { n: o.rev ?? 1, ...o.ai }); };
  const putVer = (n, over) => raw((db) => setDoc(doc(db, VER(n)), { ...designVersionDoc(n), ...over }));

  test('studio-ai の目録 × {依頼中の今の版, 承認済みの今の版} × customerVisible {true, false, 無し, "true"} → true だけ通る', async () => {
    for (const state of ['requested', 'approved']) {
      for (const [cv, ok] of CV) {
        await seedAi(state, { ai: { customerVisible: cv } });
        const label = `${state} customerVisible=${String(cv)}`;
        if (ok) await assertSucceeds(canGet('client1', VER(1)), label); else await assertFails(canGet('client1', VER(1)), label);
        for (const uid of STAFF) await assertSucceeds(canGet(uid, VER(1)), `${uid} ${label}`);
      }
    }
  });

  test('前回承認の版（approvedRevision）: 依頼中の r2 の下の r1 も customerVisible が true だけ通る（dsgnVerVisible の範囲は変えない）。r2 も同じ', async () => {
    for (const [cv, ok] of CV) {
      await designSeed(env, { state: 'requested', rev: 2 });
      await raw((db) => updateDoc(doc(db, P), { design: { ...designSummary({ state: 'requested', rev: 2 }), approvedRevision: 1, approvedAt: T0, approvedBy: 'client1', approvalId: 'design-r1-approve', selected: 'minimal' } }));
      await aiVersionSeed(env, { n: 1, customerVisible: cv });
      await aiVersionSeed(env, { n: 2, hashes: [aiSha('e5')], extra: [], customerVisible: cv });
      for (const n of [1, 2]) {
        const label = `r${n} customerVisible=${String(cv)}`;
        if (ok) await assertSucceeds(canGet('client1', VER(n)), label); else await assertFails(canGet('client1', VER(n)), label);
      }
      await assertFails(canGet('client1', VER(3)), 'r3 は dsgnVerVisible の外');
    }
  });

  test('旧テンプレ（source・kind・customerVisible が無い版）は requested・approved でお客様が読める（今どおり）', async () => {
    for (const state of ['requested', 'approved']) {
      await designSeed(env, { state });
      await assertSucceeds(canGet('client1', VER(1)), `${state} legacy`);
      // source も kind も無い版は customerVisible の値に関わらず旧テンプレ扱い（計画の述語どおり。旧版にこのキーは付かない）
      await putVer(1, { customerVisible: false });
      await assertSucceeds(canGet('client1', VER(1)), `${state} legacy+customerVisible=false`);
    }
  });

  test('未知の source・kind（customerVisible が無い・true でない）は拒否。customerVisible=true なら通る（fail-closed。source != studio-ai の判定にしない）', async () => {
    for (const state of ['requested', 'approved']) {
      for (const extra of [{ source: 'x' }, { kind: 'refine' }, { source: 'studio-ai', kind: 'refine' }, { source: 'template' }, { source: 'x', customerVisible: false }, { kind: 'refine', customerVisible: 'true' }]) {
        await designSeed(env, { state });
        await putVer(1, extra);
        await assertFails(canGet('client1', VER(1)), `${state} ${JSON.stringify(extra)}`);
        for (const uid of STAFF) await assertSucceeds(canGet(uid, VER(1)), `${uid} ${JSON.stringify(extra)}`);
      }
      await designSeed(env, { state });
      await putVer(1, { source: 'x', kind: 'refine', customerVisible: true });
      await assertSucceeds(canGet('client1', VER(1)), `${state} unknown+customerVisible=true`);
    }
  });

  test('他案件のお客様・無効・担当外・未ログイン・メール未確認は、customerVisible=true の版でも拒否', async () => {
    await seedAi('requested');
    for (const uid of OUT) await assertFails(canGet(uid, VER(1)), uid);
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), VER(1))), 'anon');
    await assertFails(getDoc(doc(dbAs(env, 'client1', { email_verified: false }), VER(1))), 'unverified');
  });

  test('draft（取り下げ後）・承認歴の無い版は customerVisible=true でも拒否（dsgnVerVisible は変えない）。list は今までどおりお客様不可', async () => {
    await seedAi('draft', { rev: 1 });
    await assertFails(canGet('client1', VER(1)));
    await seedAi('requested');
    await assertFails(getDocs(collection(dbAs(env, 'client1'), `${P}/designVersions`)));
  });

  test('依頼中・承認済みで summary が指す版の doc が存在しない get は、お客様には permission-denied（not-found にならない）', async () => {
    for (const state of ['requested', 'approved']) {
      await seedAi(state);
      await raw((db) => deleteDoc(doc(db, VER(1))));
      await assertFails(canGet('client1', VER(1)), `${state} 版 doc 無し`);
    }
  });
});
