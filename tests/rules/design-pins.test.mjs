// ピンの Rules（docs/design/DATA_STUDIO_IMAGES_PINS.md §6.5・IMPL_PLAN U8a・THREAT SO2-T-23・SO2-TEST-23）
// - 書き込み（create・update・delete）はクライアント全員拒否（admin を含む。書くのは callable designPin の Admin SDK だけ）
// - 作業中のピン（designPins）・stats・events: admin と担当（協力会社を含む＝見るだけ）。お客様・担当外・無効・未ログインは不可
// - 版のピン（designVersions/{vid}/designPins）: 上に加えてお客様は「お客様が読める版」かつ customerVisible の版だけ（path の vid だけで判定＝list できる）。Revs は admin・社内の担当だけ
// - meta・rate は全員拒否
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, getDoc, getDocs, orderBy, query, where, limit } from 'firebase/firestore';
import { createRulesEnv } from './guard.mjs';
import { T0, dbAs, designSeed, designSummary, doc, seed, setDoc, updateDoc, aiVersionSeed } from './fixtures.mjs';

let env;
before(async () => { env = await createRulesEnv(); });
after(async () => { await env?.clearFirestore(); await env?.cleanup(); });

const P = 'projects/p1';
const unauth = () => env.unauthenticatedContext().firestore();
const raw = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.firestore()));
const as = (uid) => (uid === 'unauth' ? unauth() : dbAs(env, uid));
const get = (uid, path) => getDoc(doc(as(uid), path));
const list = (uid, path) => getDocs(collection(as(uid), path));
const pin = (o = {}) => ({ schemaVersion: 1, pageKey: 'a-home', variant: 'minimal', device: 'pc1280', ctx: 'r1', htmlSha: 'a'.repeat(64), x: 0.5, y: 10, text: 'ピン', status: 'open', authorSide: 'afro', authorKey: 'k'.repeat(64), seq: 1, revCount: 0, createdAt: T0, updatedAt: T0, resolvedAt: null, ...o });

const STAFF = ['admin1', 'admin2', 'devA', 'devB'];                       // devB は協力会社の担当（見るだけ）
const INHOUSE = ['admin1', 'admin2', 'devA'];
const OUT = ['devC', 'devP2', 'devNoAff', 'devOff', 'adminOff', 'client2', 'clientOff', 'unauth'];

/** 作業中のピン・版 r1・r2 のピン・Revs・stats・events・meta・rate を置く（版 r1 が今の版） */
async function seedPins(state = 'requested', { customerVisible = true, rev = 1 } = {}) {
  await seed(env);
  await designSeed(env, { state, rev });
  for (let n = 1; n <= rev; n += 1) await aiVersionSeed(env, { n, customerVisible });
  await raw(async (db) => {
    await setDoc(doc(db, `${P}/designPins/w1`), pin({ ctx: 'work' }));
    await setDoc(doc(db, `${P}/designPins/w1/revs/1`), { schemaVersion: 1, seq: 1, text: '前', byUid: 'devA', at: T0 });
    for (let n = 1; n <= rev; n += 1) {
      await setDoc(doc(db, `${P}/designVersions/r${n}/designPins/v${n}`), pin({ ctx: `r${n}` }));
      await setDoc(doc(db, `${P}/designVersions/r${n}/designPins/v${n}/revs/1`), { schemaVersion: 1, seq: 1, text: '前', byUid: 'devA', at: T0 });
    }
    await setDoc(doc(db, `${P}/designPinEvents/e1`), { schemaVersion: 1, op: 'create' });
    await setDoc(doc(db, `${P}/designPinStats/a-home`), { schemaVersion: 1, open: 1, openClient: 0, keys: {} });
    await setDoc(doc(db, `${P}/designPinMeta/project`), { schemaVersion: 1, total: 1 });
    await setDoc(doc(db, `${P}/designPinRate/devA`), { schemaVersion: 1, count: 1 });
  });
}

describe('SO2-TEST-23 作業中のピン・stats・events: admin・担当（協力会社を含む）だけ', () => {
  test('admin・社内・協力会社の担当は get / list。お客様・担当外・無効・未ログインは不可', async () => {
    await seedPins();
    for (const uid of STAFF) {
      await assertSucceeds(get(uid, `${P}/designPins/w1`), uid);
      await assertSucceeds(list(uid, `${P}/designPins`), uid);
      await assertSucceeds(get(uid, `${P}/designPinStats/a-home`), uid);
      await assertSucceeds(list(uid, `${P}/designPinStats`), uid);
      await assertSucceeds(get(uid, `${P}/designPinEvents/e1`), uid);
      await assertSucceeds(list(uid, `${P}/designPinEvents`), uid);
    }
    for (const uid of [...OUT, 'client1']) {
      await assertFails(get(uid, `${P}/designPins/w1`), uid);
      await assertFails(list(uid, `${P}/designPins`), uid);
      await assertFails(get(uid, `${P}/designPinStats/a-home`), uid);
      await assertFails(get(uid, `${P}/designPinEvents/e1`), uid);
    }
  });
  test('Q1: 鍵で絞って createdAt 順（Index の形）が通る', async () => {
    await seedPins();
    const q = query(collection(as('devA'), `${P}/designPins`), where('pageKey', '==', 'a-home'), where('variant', '==', 'minimal'), where('device', '==', 'pc1280'), orderBy('createdAt'), limit(500));
    // Rules は通る（Index の有無はエミュレータでは問わない）
    await assertSucceeds(getDocs(q));
  });
  test('Revs は admin・社内の担当だけ（協力会社の担当・お客様は不可。DATA §6.5）', async () => {
    await seedPins();
    for (const uid of ['devB', 'client1', ...OUT]) { await assertFails(get(uid, `${P}/designPins/w1/revs/1`), uid); await assertFails(list(uid, `${P}/designPins/w1/revs`), uid); }
    for (const uid of INHOUSE) { await assertSucceeds(get(uid, `${P}/designPins/w1/revs/1`), uid); await assertSucceeds(list(uid, `${P}/designPins/w1/revs`), uid); }
  });
  test('meta・rate は全員拒否（admin を含む）', async () => {
    await seedPins();
    for (const uid of [...STAFF, 'client1', ...OUT]) {
      await assertFails(get(uid, `${P}/designPinMeta/project`), uid);
      await assertFails(get(uid, `${P}/designPinRate/devA`), uid);
      await assertFails(list(uid, `${P}/designPinMeta`), uid);
    }
  });
});

describe('SO2-TEST-23 版のピン: お客様は「お客様が読める版」かつ customerVisible だけ', () => {
  const V = (n, id) => `${P}/designVersions/r${n}/designPins/${id ?? `v${n}`}`;
  test('お客様: 依頼中・承認済みの今の版のピンは get / list できる（社内のピンも）。Revs は不可', async () => {
    for (const state of ['requested', 'approved']) {
      await seedPins(state);
      await assertSucceeds(get('client1', V(1)), state);
      await assertSucceeds(list('client1', `${P}/designVersions/r1/designPins`), state);
      await assertSucceeds(getDocs(query(collection(dbAs(env, 'client1'), `${P}/designVersions/r1/designPins`), where('pageKey', '==', 'a-home'), where('variant', '==', 'minimal'), where('device', '==', 'pc1280'), orderBy('createdAt'), limit(200))), `${state} Q2`);
      await assertFails(get('client1', `${V(1)}/revs/1`), state);
      await assertFails(list('client1', `${V(1)}/revs`), state);
      await assertFails(get('client1', `${P}/designPins/w1`), '作業中のピン');
    }
  });
  test('お客様: draft（取り下げ後）・customerVisible が true でない版・旧版（今の版でも前回承認でもない）・他案件・無効・未ログインは不可', async () => {
    await seedPins('draft');
    await assertFails(get('client1', V(1)));
    await assertFails(list('client1', `${P}/designVersions/r1/designPins`));
    for (const customerVisible of [false, 'absent']) {
      await seedPins('requested', { customerVisible });
      await assertFails(get('client1', V(1)), `customerVisible ${customerVisible}`);
      await assertFails(list('client1', `${P}/designVersions/r1/designPins`), `customerVisible ${customerVisible}`);
      for (const uid of STAFF) await assertSucceeds(get(uid, V(1)), uid);
    }
    // r2 が今の版（依頼中）・r1 は承認していない旧版 → r1 のピンはお客様は読めない
    await seedPins('requested', { rev: 2 });
    await assertSucceeds(get('client1', V(2)));
    await assertFails(get('client1', V(1)), '旧版');
    await assertFails(list('client1', `${P}/designVersions/r1/designPins`), '旧版 list');
    // 前回承認した版（r1）は読める
    await raw((db) => updateDoc(doc(db, P), { design: { ...designSummary({ state: 'requested', rev: 2 }), approvedRevision: 1, approvedAt: T0, approvedBy: 'client1', approvalId: 'design-r1-approve', selected: 'minimal' } }));
    await assertSucceeds(get('client1', V(1)), '前回承認の版');
    await seedPins();
    for (const uid of [...OUT]) { await assertFails(get(uid, V(1)), uid); await assertFails(list(uid, `${P}/designVersions/r1/designPins`), uid); }
  });
  test('design 要約の無い案件・版文書の無い版: お客様は不可（式のエラー＝拒否）', async () => {
    await seed(env);
    await raw((db) => setDoc(doc(db, V(1)), pin()));
    await assertFails(get('client1', V(1)));
    await assertSucceeds(get('admin1', V(1)));
  });
  test('admin・担当（協力会社を含む）は版のピンを get / list、Revs は admin・社内の担当だけ', async () => {
    await seedPins('approved');
    for (const uid of STAFF) { await assertSucceeds(get(uid, V(1)), uid); await assertSucceeds(list(uid, `${P}/designVersions/r1/designPins`), uid); }
    for (const uid of INHOUSE) await assertSucceeds(get(uid, `${V(1)}/revs/1`), uid);
    for (const uid of ['devB', 'client1']) await assertFails(get(uid, `${V(1)}/revs/1`), uid);
  });
});

describe('SO2-TEST-23 クライアントの書き込みは全拒否', () => {
  test('全員（admin・担当・お客様・無効・未ログイン）の create・update・delete を拒否（作業中・版・revs・events・stats・meta・rate）', async () => {
    await seedPins();
    const targets = [`${P}/designPins/n1`, `${P}/designPins/w1`, `${P}/designPins/w1/revs/2`, `${P}/designVersions/r1/designPins/n1`, `${P}/designVersions/r1/designPins/v1`,
      `${P}/designVersions/r1/designPins/v1/revs/2`, `${P}/designPinEvents/n1`, `${P}/designPinStats/n1`, `${P}/designPinStats/a-home`, `${P}/designPinMeta/project`, `${P}/designPinRate/devA`, `${P}/designPinRate/n1`];
    let n = 0;
    for (const uid of [...STAFF, 'client1', ...OUT]) {
      for (const t of targets) {
        await assertFails(setDoc(doc(as(uid), t), pin({ ctx: t.includes('designVersions') ? 'r1' : 'work' })), `${uid} set ${t}`);
        await assertFails(updateDoc(doc(as(uid), t), { text: 'x' }), `${uid} update ${t}`);
        await assertFails(deleteDoc(doc(as(uid), t)), `${uid} delete ${t}`);
        n += 3;
      }
    }
    console.log(`client write denials: ${n}`);
    assert.ok(n >= 3 * 12 * 13);
  });
});
