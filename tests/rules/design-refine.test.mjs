// HTML IO U6 Rules（IMPL_PLAN_STUDIO_HTML_IO U6・DATA §7・THREAT §2.2。RUL-01〜03・HIO-TEST-10・SEC-4/5・DBA-M8）
// - 再承認の版（refine.revision）は、承認済み＋refine.status=='requested' のときだけお客様の分岐に入る（目録・aiHtml・aiImg・designPins）。customerVisible が true の版だけ
// - 系列 designRefine/**: お客様は全拒否。協力会社は audit・req・ack だけ拒否（D-1）。designRefineMeta は admin だけ。書き込みは全員拒否
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, getDoc, getDocs } from 'firebase/firestore';
import { createRulesEnv } from './guard.mjs';
import { T0, aiSha, aiVersionSeed, dbAs, designSeed, designVersionDoc, doc, setDoc, updateDoc } from './fixtures.mjs';

let env;
before(async () => { env = await createRulesEnv(); });
after(async () => { await env?.clearFirestore(); await env?.cleanup(); });

const P = 'projects/p1';
const raw = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.firestore()));
const dbOf = (uid) => (uid === 'unauth' ? env.unauthenticatedContext().firestore() : dbAs(env, uid));
const canGet = (uid, path) => getDoc(doc(dbOf(uid), path));
const canList = (uid, path) => getDocs(collection(dbOf(uid), path));
const H = aiSha('a1'); const IM = aiSha('b2');
const R2 = `${P}/designVersions/r2`;

/** 承認済み r1（studio-ai・customerVisible）＋ refine 要約。r2 は再承認の版（kind: refine）。cv: customerVisible の値（'absent' で無し） */
async function seedRefine({ refine = { status: 'requested', revision: 2, requestedAt: T0, contentHash: 'b'.repeat(64) }, cv = true, r2 = true, state = 'approved' } = {}) {
  await designSeed(env, { state, rev: 1 });
  await aiVersionSeed(env, { n: 1, customerVisible: true });
  await raw(async (db) => {
    if (refine !== 'absent') await updateDoc(doc(db, P), { 'design.refine': refine });
    if (r2) {
      await setDoc(doc(db, R2), { ...designVersionDoc(2), source: 'studio-ai', kind: 'refine', htmlHashes: [H], imgHashes: [IM], ...(cv === 'absent' ? {} : { customerVisible: cv }) });
      await setDoc(doc(db, `${R2}/aiHtml/${H}`), { schemaVersion: 1, html: '<p>x</p>', bytes: 8, htmlSha256: H, createdAt: T0 });
      await setDoc(doc(db, `${R2}/aiImg/${IM}`), { schemaVersion: 1, mime: 'image/png', w: 1, h: 1, bytes: 3, createdAt: T0 });
      await setDoc(doc(db, `${R2}/designPins/pin1`), { schemaVersion: 1, pageKey: 'a-home', text: 'x', status: 'open', createdAt: T0 });
    }
    // 系列
    const R = `${P}/designRefine/r1`;
    await setDoc(doc(db, R), { schemaVersion: 1, root: 1, createdAt: T0 });
    await setDoc(doc(db, `${R}/pages/a-home`), { cur: 1, curSha: H });
    await setDoc(doc(db, `${R}/pages/a-home/revs/1`), { sha: H, at: T0 });
    await setDoc(doc(db, `${R}/html/${H}`), { html: '<p>x</p>' });
    await setDoc(doc(db, `${R}/audit/a1`), { op: 'import', at: T0 });
    await setDoc(doc(db, `${R}/req/q1`), { at: T0 });
    await setDoc(doc(db, `${R}/ack/r2`), { at: T0 });
    await setDoc(doc(db, `${P}/designRefineMeta/rate`), { count: 1 });
    await setDoc(doc(db, 'projects/p2/designRefine/r1'), { schemaVersion: 1 });
  });
}
const CHILD = [`${R2}/aiHtml/${H}`, `${R2}/aiImg/${IM}`, `${R2}/designPins/pin1`];
const OUT = ['devC', 'devP2', 'devNoAff', 'devOff', 'adminOff', 'client2', 'clientOff', 'unauth'];

describe('再承認の版の読み取り（HIO-TEST-10・AC-HIO-37）', () => {
  test('requested＋customerVisible true: お客様は目録・aiHtml・aiImg・designPins を get できる。list は不可', async () => {
    await seedRefine();
    await assertSucceeds(canGet('client1', R2));
    for (const p of CHILD) await assertSucceeds(canGet('client1', p), p);
    await assertFails(canList('client1', `${R2}/aiHtml`));
    await assertFails(canList('client1', `${P}/designVersions`));
  });
  test('customerVisible が false・無し・文字列 "true" は requested でも目録も子も拒否（fail-closed）', async () => {
    for (const cv of [false, 'absent', 'true']) {
      await seedRefine({ cv });
      await assertFails(canGet('client1', R2), `目録 cv=${cv}`);
      for (const p of CHILD) await assertFails(canGet('client1', p), `${p} cv=${cv}`);
    }
  });
  test('refine が無い・null・文字列・status 違い・取り下げ後（none）・revision 違い・approved でない案件は拒否', async () => {
    const cases = [
      ['無し', 'absent', 'approved'],
      ['null', null, 'approved'],
      ['文字列', 'requested', 'approved'],
      ['status=none', { status: 'none', revision: 2 }, 'approved'],
      ['status=approved', { status: 'approved', revision: 2 }, 'approved'],
      ['revision 違い', { status: 'requested', revision: 3 }, 'approved'],
      ['revision 無し', { status: 'requested' }, 'approved'],
      ['design.status=requested（承認前）', { status: 'requested', revision: 2 }, 'requested'],
      ['design.status=draft', { status: 'requested', revision: 2 }, 'draft'],
    ];
    for (const [name, refine, state] of cases) {
      await seedRefine({ refine, state });
      await assertFails(canGet('client1', R2), `目録 ${name}`);
      for (const p of CHILD) await assertFails(canGet('client1', p), `${p} ${name}`);
    }
  });
  test('refine の無い案件で既存の読み取りが評価エラーにならない（承認済みの今の版は読める）', async () => {
    await seedRefine({ refine: 'absent', r2: false });
    await assertSucceeds(canGet('client1', `${P}/designVersions/r1`));
    await assertSucceeds(canGet('client1', `${P}/designVersions/r1/aiHtml/${aiSha('a1')}`));
    await assertFails(canGet('client1', R2));
  });
  test('旧テンプレ（source・kind 無し）の版は requested・approved で目録を読める（U-R0 のまま）', async () => {
    await designSeed(env, { state: 'requested', rev: 1 });
    await assertSucceeds(canGet('client1', `${P}/designVersions/r1`));
  });
  test('他案件のお客様・無効・未ログインは再承認の版を読めない。staff は読める', async () => {
    await seedRefine();
    for (const uid of OUT) { await assertFails(canGet(uid, R2), uid); for (const p of CHILD) await assertFails(canGet(uid, p), `${uid} ${p}`); }
    for (const uid of ['admin1', 'devA', 'devB']) { await assertSucceeds(canGet(uid, R2), uid); for (const p of CHILD) await assertSucceeds(canGet(uid, p), `${uid} ${p}`); }
  });
  test('目録に載っていない sha の aiHtml・aiImg はお客様は読めない', async () => {
    await seedRefine();
    await raw((db) => setDoc(doc(db, `${R2}/aiHtml/${aiSha('c3')}`), { schemaVersion: 1, html: '<p>y</p>', bytes: 8, createdAt: T0 }));
    await assertFails(canGet('client1', `${R2}/aiHtml/${aiSha('c3')}`));
    await assertFails(canGet('client1', `${R2}/aiImg/${aiSha('c3')}`));
  });
  test('既存の版（r1: customerVisible true の studio-ai）の子も、customerVisible 無し・false なら拒否（子への U-R0 の適用）', async () => {
    for (const cv of [false, 'absent']) {
      await designSeed(env, { state: 'requested', rev: 1 });
      await aiVersionSeed(env, { n: 1, customerVisible: cv });
      await assertFails(canGet('client1', `${P}/designVersions/r1/aiHtml/${aiSha('a1')}`), `cv=${cv}`);
    }
  });
  test('旧方式（source・kind 無し）の版は、子（aiHtml・aiImg・designPins）をお客様に読ませない（目録は読める。子に旧方式の例外は無い）', async () => {
    await designSeed(env, { state: 'requested', rev: 1 });
    const V = `${P}/designVersions/r1`;
    await raw(async (db) => {
      await updateDoc(doc(db, V), { htmlHashes: [H], imgHashes: [IM] });
      await setDoc(doc(db, `${V}/aiHtml/${H}`), { schemaVersion: 1, html: '<p>x</p>', bytes: 8, htmlSha256: H, createdAt: T0 });
      await setDoc(doc(db, `${V}/aiImg/${IM}`), { schemaVersion: 1, mime: 'image/png', w: 1, h: 1, bytes: 3, createdAt: T0 });
      await setDoc(doc(db, `${V}/designPins/pin1`), { schemaVersion: 1, pageKey: 'a-home', text: 'x', status: 'open', createdAt: T0 });
    });
    await assertSucceeds(canGet('client1', V));
    for (const p of [`${V}/aiHtml/${H}`, `${V}/aiImg/${IM}`, `${V}/designPins/pin1`]) { await assertFails(canGet('client1', p), p); await assertSucceeds(canGet('admin1', p), p); }
  });
  test('自分の affiliation を internal に変える・design を書き換える・再承認の版を書く → 拒否（クライアント書き込みは全拒否）', async () => {
    await seedRefine();
    await assertFails(updateDoc(doc(dbOf('devB'), 'accounts/devB'), { affiliation: 'internal' }));
    await assertFails(updateDoc(doc(dbOf('client1'), P), { 'design.refine.status': 'requested' }));
    await assertFails(updateDoc(doc(dbOf('devA'), P), { 'design.refine': { status: 'requested', revision: 2 } }));
    for (const uid of ['admin1', 'devA', 'client1']) await assertFails(setDoc(doc(dbOf(uid), `${P}/designVersions/r9`), { customerVisible: true }), uid);
  });
});

describe('系列 designRefine/**・designRefineMeta（RUL-01〜02・SEC-5）', () => {
  const R = `${P}/designRefine/r1`;
  const OPEN = [R, `${R}/pages/a-home`, `${R}/pages/a-home/revs/1`, `${R}/html/${H}`];
  const OPEN_COL = [`${P}/designRefine`, `${R}/pages`, `${R}/pages/a-home/revs`, `${R}/html`];
  const INTERNAL = [`${R}/audit/a1`, `${R}/req/q1`, `${R}/ack/r2`];
  const INTERNAL_COL = [`${R}/audit`, `${R}/req`, `${R}/ack`];
  const META = `${P}/designRefineMeta/rate`;
  const ALL = [...OPEN, ...INTERNAL, META];

  test('admin・担当（協力会社を含む）は 頭・pages・revs・html を get・list できる（D-1）', async () => {
    await seedRefine();
    for (const uid of ['admin1', 'admin2', 'devA', 'devB']) {
      for (const p of OPEN) await assertSucceeds(canGet(uid, p), `${uid} ${p}`);
      for (const c of OPEN_COL) await assertSucceeds(canList(uid, c), `${uid} ${c}`);
    }
  });
  test('audit・req・ack は admin・社内の担当だけ。協力会社の開発者は get も list も拒否', async () => {
    await seedRefine();
    for (const p of INTERNAL) { for (const uid of ['admin1', 'admin2', 'devA']) await assertSucceeds(canGet(uid, p), `${uid} ${p}`); await assertFails(canGet('devB', p), `devB ${p}`); }
    for (const c of INTERNAL_COL) { for (const uid of ['admin1', 'devA']) await assertSucceeds(canList(uid, c), `${uid} ${c}`); await assertFails(canList('devB', c), `devB ${c}`); }
  });
  test('お客様は designRefine/** を 1 パスずつ全部拒否（依頼中でも）', async () => {
    await seedRefine();
    for (const p of [...OPEN, ...INTERNAL]) await assertFails(canGet('client1', p), p);
    for (const c of [...OPEN_COL, ...INTERNAL_COL]) await assertFails(canList('client1', c), c);
  });
  test('担当外・他案件・無効・未ログインは designRefine 系列を読めない（p2 の系列も p1 の担当は読めない）', async () => {
    await seedRefine();
    for (const uid of OUT.filter((u) => u !== 'devC')) for (const p of [...OPEN, ...INTERNAL, META]) await assertFails(canGet(uid, p), `${uid} ${p}`);
    await assertFails(canGet('devA', 'projects/p2/designRefine/r1'));
    await assertSucceeds(canGet('devC', 'projects/p2/designRefine/r1'));
    await assertFails(canGet('devC', R));
  });
  test('designRefineMeta は admin だけ（社内の担当・協力会社・お客様は拒否）', async () => {
    await seedRefine();
    await assertSucceeds(canGet('admin1', META));
    await assertSucceeds(canList('admin1', `${P}/designRefineMeta`));
    for (const uid of ['devA', 'devB', 'client1']) { await assertFails(canGet(uid, META), uid); await assertFails(canList(uid, `${P}/designRefineMeta`), uid); }
  });
  test('書き込み（create・update・delete）は全員拒否（admin を含む）', async () => {
    await seedRefine();
    for (const uid of ['admin1', 'devA', 'devB', 'client1']) {
      for (const p of ALL) {
        await assertFails(updateDoc(doc(dbOf(uid), p), { x: 1 }), `update ${uid} ${p}`);
        await assertFails(deleteDoc(doc(dbOf(uid), p)), `delete ${uid} ${p}`);
        await assertFails(setDoc(doc(dbOf(uid), `${p}-new`), { x: 1 }), `create ${uid} ${p}`);
      }
    }
  });
  test('未定義のパス（designRefine の下の想定外のコレクション）は誰も読めない（{document=**} 不使用）', async () => {
    await seedRefine();
    await raw((db) => setDoc(doc(db, `${R}/other/x`), { a: 1 }));
    for (const uid of ['admin1', 'devA', 'client1']) await assertFails(canGet(uid, `${R}/other/x`), uid);
  });
});

test('seed が正しい（空振り防止）: staff が R2 を読め、件数を確認', async () => {
  await seedRefine();
  const s = await canGet('admin1', R2);
  assert.equal(s.exists(), true);
  assert.equal(s.data().kind, 'refine');
});
