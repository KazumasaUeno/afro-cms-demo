// 画像・ピンの Rules（IMPL_PLAN_STUDIO_IMAGES_PINS U5・DATA §5・§6.5、SO2-TEST-12・13・23・AC-I-14・AC-P-05〜08・12）
// - 書き込みはクライアント全員拒否（admin を含む。書くのは Admin SDK＝worker・submitStudioDesign・callable designPin だけ）
// - 作業中の画像・ピン: admin・担当（協力会社を含む）だけ。お客様は不可。meta・rate は誰も読めない
// - 版の画像・版のピン: お客様は aiHtml と同じ式（依頼中・承認済みの今の版 or 前回承認した版・customerVisible==true）。画像は目録 imgHashes に載った sha だけ・list 不可。revs は社内だけ
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { Bytes, collection, deleteDoc, getDoc, getDocs, query, where, orderBy, limit } from 'firebase/firestore';
import { createRulesEnv } from './guard.mjs';
import { T0, aiSha, aiVersionSeed, dbAs, designSeed, doc, setDoc, updateDoc } from './fixtures.mjs';

let env;
before(async () => { env = await createRulesEnv(); });
after(async () => { await env?.clearFirestore(); await env?.cleanup(); });

const P = 'projects/p1';
const raw = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.firestore()));
const canGet = (uid, path) => getDoc(doc(uid === 'unauth' ? env.unauthenticatedContext().firestore() : dbAs(env, uid), path));
const canList = (uid, path) => getDocs(collection(uid === 'unauth' ? env.unauthenticatedContext().firestore() : dbAs(env, uid), path));
const STAFF = ['admin1', 'admin2', 'devA', 'devB'];   // devB は協力会社の担当（見るだけ。revs は読めない）
const INHOUSE = ['admin1', 'admin2', 'devA'];
const OUT = ['devC', 'devP2', 'devNoAff', 'devOff', 'adminOff', 'client2', 'clientOff', 'unauth'];
const IMG = aiSha('a1'); const IMG2 = aiSha('b2'); const ORPHAN = aiSha('c3');
const imgDoc = (sha) => ({ schemaVersion: 1, data: Bytes.fromUint8Array(new Uint8Array([1, 2, 3])), mime: 'image/png', w: 1, h: 1, bytes: 3, role: 'photo', source: 'stitch', createdAt: 1 });
const pinDoc = (o = {}) => ({ schemaVersion: 1, pageKey: 'a-home', variant: 'minimal', device: 'pc1280', ctx: 'work', htmlSha: IMG, x: 0.5, y: 10, text: 'x', status: 'open', authorSide: 'afro', authorKey: 'k'.repeat(64), seq: 1, createdAt: T0, updatedAt: T0, resolvedAt: null, ...o });

async function seedAll(state, { n = 1, customerVisible = true, imgHashes = [IMG, IMG2] } = {}) {
  await designSeed(env, { state, rev: n });
  await aiVersionSeed(env, { n, customerVisible });
  await raw(async (db) => {
    await updateDoc(doc(db, `${P}/designVersions/r${n}`), { imgHashes });
    for (const h of [IMG, IMG2, ORPHAN]) await setDoc(doc(db, `${P}/designVersions/r${n}/aiImg/${h}`), imgDoc(h));
    await setDoc(doc(db, `${P}/designVersions/r${n}/designPins/pin1`), pinDoc({ ctx: `r${n}` }));
    await setDoc(doc(db, `${P}/designVersions/r${n}/designPins/pin1/revs/1`), { text: 'old', byUid: 'admin1', at: T0 });
    await setDoc(doc(db, `${P}/studioAiPages/a-home/studioAiImages/${IMG}`), imgDoc(IMG));
    await setDoc(doc(db, `${P}/designPins/pin1`), pinDoc());
    await setDoc(doc(db, `${P}/designPins/pin1/revs/1`), { text: 'old', byUid: 'admin1', at: T0 });
    await setDoc(doc(db, `${P}/designPinEvents/e1`), { pinId: 'pin1', op: 'create', byUid: 'admin1', side: 'afro', pageKey: 'a-home', ctx: 'work', at: T0 });
    await setDoc(doc(db, `${P}/designPinStats/a-home`), { open: 1, openClient: 0, keys: {} });
    await setDoc(doc(db, `${P}/designPinMeta/project`), { total: 1, day: '2026-12-13', dayCreates: 1 });
    await setDoc(doc(db, `${P}/designPinRate/admin1`), { windowStart: 1, count: 1 });
    await setDoc(doc(db, 'projects/p2/studioAiPages/a-home/studioAiImages/' + IMG), imgDoc(IMG));
  });
}

const WORK = [`${P}/studioAiPages/a-home/studioAiImages/${IMG}`, `${P}/designPins/pin1`, `${P}/designPins/pin1/revs/1`, `${P}/designPinEvents/e1`, `${P}/designPinStats/a-home`];
const WORK_COL = [`${P}/studioAiPages/a-home/studioAiImages`, `${P}/designPins`, `${P}/designPins/pin1/revs`, `${P}/designPinEvents`, `${P}/designPinStats`];
const isRevs = (p) => /\/revs(\/|$)/.test(p); // revs（編集前の本文）は admin・社内の担当だけ。協力会社の担当は読めない
const NOBODY = [`${P}/designPinMeta/project`, `${P}/designPinRate/admin1`];

describe('作業中の画像・ピン（SO2-TEST-12・13・23）', () => {
  test('admin・担当（協力会社を含む）は get・list できる', async () => {
    await seedAll('requested');
    for (const uid of STAFF) {
      for (const p of WORK) await (isRevs(p) && !INHOUSE.includes(uid) ? assertFails : assertSucceeds)(canGet(uid, p), `${uid} ${p}`);
      for (const c of WORK_COL) await (isRevs(c) && !INHOUSE.includes(uid) ? assertFails : assertSucceeds)(canList(uid, c), `${uid} ${c}`);
    }
  });
  test('お客様（依頼中でも）・担当外・他案件のお客様・無効・未ログインは get・list とも不可', async () => {
    await seedAll('requested');
    for (const uid of ['client1', ...OUT]) {
      for (const p of WORK) await assertFails(canGet(uid, p), `${uid} ${p}`);
      for (const c of WORK_COL) await assertFails(canList(uid, c), `${uid} ${c}`);
    }
  });
  test('meta・rate は誰も読めない（admin を含む）', async () => {
    await seedAll('requested');
    for (const uid of [...STAFF, 'client1', ...OUT]) for (const p of NOBODY) await assertFails(canGet(uid, p), `${uid} ${p}`);
    for (const uid of STAFF) { await assertFails(canList(uid, `${P}/designPinMeta`)); await assertFails(canList(uid, `${P}/designPinRate`)); }
  });
  test('同じ sha でも他案件（p2）の画像は p1 の担当・お客様は読めない', async () => {
    await seedAll('requested');
    for (const uid of ['devA', 'devB', 'client1']) await assertFails(canGet(uid, `projects/p2/studioAiPages/a-home/studioAiImages/${IMG}`), uid);
    await assertSucceeds(canGet('admin1', `projects/p2/studioAiPages/a-home/studioAiImages/${IMG}`));
    await assertSucceeds(canGet('devC', `projects/p2/studioAiPages/a-home/studioAiImages/${IMG}`));
  });
});

describe('版の画像 aiImg（AC-I-14・SO2-TEST-11・12）', () => {
  const IM = (n, h) => `${P}/designVersions/r${n}/aiImg/${h}`;
  test('お客様: 今の版（依頼中・承認済み）の目録 imgHashes に載った sha は読める。載っていない sha（孤児）・存在しない sha は不可', async () => {
    for (const state of ['requested', 'approved']) {
      await seedAll(state);
      await assertSucceeds(canGet('client1', IM(1, IMG)), state);
      await assertSucceeds(canGet('client1', IM(1, IMG2)), state);
      await assertFails(canGet('client1', IM(1, ORPHAN)), `${state} orphan`);
      await assertFails(canGet('client1', IM(1, aiSha('d4'))), `${state} nonexistent`);
    }
  });
  test('お客様: customerVisible が true でない版（false・キー無し）・imgHashes 無しの旧版・draft は不可。admin・担当は読める', async () => {
    for (const customerVisible of [false, 'absent']) {
      await seedAll('requested', { customerVisible });
      await assertFails(canGet('client1', IM(1, IMG)), String(customerVisible));
      for (const uid of STAFF) await assertSucceeds(canGet(uid, IM(1, IMG)), uid);
    }
    await seedAll('requested');
    await raw((db) => updateDoc(doc(db, `${P}/designVersions/r1`), { imgHashes: null }));
    await assertFails(canGet('client1', IM(1, IMG)), 'imgHashes null');
    await seedAll('draft');
    await assertFails(canGet('client1', IM(1, IMG)), 'draft');
  });
  test('お客様: 他案件・無効・担当外は不可／list は admin・担当だけ（お客様不可）', async () => {
    await seedAll('requested');
    for (const uid of OUT) { await assertFails(canGet(uid, IM(1, IMG)), uid); await assertFails(canList(uid, `${P}/designVersions/r1/aiImg`), `${uid} list`); }
    await assertFails(canList('client1', `${P}/designVersions/r1/aiImg`));
    for (const uid of STAFF) { await assertSucceeds(canGet(uid, IM(1, ORPHAN)), uid); await assertSucceeds(canList(uid, `${P}/designVersions/r1/aiImg`), `${uid} list`); }
  });
  test('版 r1 の目録に載った sha は r2 の URL からは読めない（版ごとの目録に照合される）', async () => {
    await seedAll('requested', { n: 2 });
    await raw((db) => setDoc(doc(db, IM(2, ORPHAN)), imgDoc(ORPHAN)));
    await assertFails(canGet('client1', IM(2, ORPHAN)));
    await assertSucceeds(canGet('client1', IM(2, IMG)));
  });
});

describe('版のピン designPins・revs（AC-P-05〜08・12・SO2-TEST-23）', () => {
  const PIN = (n) => `${P}/designVersions/r${n}/designPins/pin1`;
  test('お客様: 依頼中・承認済みの今の版の（customerVisible な版の）ピンは get・list できる。revs は不可', async () => {
    for (const state of ['requested', 'approved']) {
      await seedAll(state);
      await assertSucceeds(canGet('client1', PIN(1)), state);
      await assertSucceeds(canList('client1', `${P}/designVersions/r1/designPins`), `${state} list`);
      await assertSucceeds(getDocs(query(collection(dbAs(env, 'client1'), `${P}/designVersions/r1/designPins`), where('pageKey', '==', 'a-home'), where('variant', '==', 'minimal'), where('device', '==', 'pc1280'), orderBy('createdAt'), limit(200))), `${state} Q2`);
      await assertFails(canGet('client1', `${PIN(1)}/revs/1`), `${state} revs`);
      await assertFails(canList('client1', `${PIN(1)}/revs`), `${state} revs list`);
    }
  });
  test('お客様: customerVisible でない版・draft・過去の承認なしの版・他案件・無効・担当外・未ログインは不可', async () => {
    for (const customerVisible of [false, 'absent']) { await seedAll('requested', { customerVisible }); await assertFails(canGet('client1', PIN(1)), String(customerVisible)); await assertFails(canList('client1', `${P}/designVersions/r1/designPins`)); }
    await seedAll('draft');
    await assertFails(canGet('client1', PIN(1)));
    await seedAll('requested');
    for (const uid of OUT) { await assertFails(canGet(uid, PIN(1)), uid); await assertFails(canList(uid, `${P}/designVersions/r1/designPins`), `${uid} list`); }
  });
  test('admin・担当（協力会社を含む）は版のピンを、revs は admin・社内の担当だけ get・list できる', async () => {
    await seedAll('approved');
    for (const uid of STAFF) {
      const revs = INHOUSE.includes(uid) ? assertSucceeds : assertFails; // revs は admin・社内の担当だけ（協力会社の担当は不可）
      await assertSucceeds(canGet(uid, PIN(1)), uid); await revs(canGet(uid, `${PIN(1)}/revs/1`), `${uid} revs`);
      await assertSucceeds(canList(uid, `${P}/designVersions/r1/designPins`), `${uid} list`); await revs(canList(uid, `${PIN(1)}/revs`), `${uid} revs list`);
    }
  });
  test('作業中のピンの Q1（pageKey・variant・device 等号＋createdAt 順＋limit）が admin・担当で通る', async () => {
    await seedAll('requested');
    const q = (uid) => getDocs(query(collection(dbAs(env, uid), `${P}/designPins`), where('pageKey', '==', 'a-home'), where('variant', '==', 'minimal'), where('device', '==', 'pc1280'), orderBy('createdAt'), limit(500)));
    for (const uid of STAFF) await assertSucceeds(q(uid), uid);
    await assertFails(q('client1'));
  });
});

describe('クライアントの書き込みは全拒否（admin・担当・お客様・無効・未ログインのすべて。AC-I-14・SO2-TEST-23）', () => {
  test('画像・ピン・revs・events・stats・meta・rate の create・update・delete', async () => {
    await seedAll('requested');
    const targets = [
      ...WORK, ...NOBODY, `${P}/designVersions/r1/aiImg/${IMG}`, `${P}/designVersions/r1/aiImg/${aiSha('f6')}`, `${P}/designVersions/r1/designPins/pin1`, `${P}/designVersions/r1/designPins/pin1/revs/1`,
      `${P}/designVersions/r1/designPins/new1`, `${P}/designPins/new1`, `${P}/studioAiPages/a-home/studioAiImages/${aiSha('f6')}`,
    ];
    for (const uid of [...STAFF, 'client1', ...OUT]) {
      const db = uid === 'unauth' ? env.unauthenticatedContext().firestore() : dbAs(env, uid);
      for (const p of targets) {
        await assertFails(setDoc(doc(db, p), pinDoc()), `create ${uid} ${p}`);
        await assertFails(updateDoc(doc(db, p), { text: 'y' }), `update ${uid} ${p}`);
        await assertFails(deleteDoc(doc(db, p)), `delete ${uid} ${p}`);
      }
    }
  });
});
