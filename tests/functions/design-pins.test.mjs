// designPin callable（functions/src/design/pins.ts。IMPL_PLAN_STUDIO_IMAGES_PINS U8a・DATA_STUDIO_IMAGES_PINS §6.4・THREAT SO2-TEST-17〜19・22・24・26）。npm run test:functions からだけ動く。
// 本体 handleDesignPin を Admin SDK（Firestore エミュレータ）で直接呼ぶ（画面を通さない＝UI の迂回）
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { auth, db, freq, get, ids, makeLog, racing, rejects, reset, seed, seedPartnerDev, seedStudio, sha256hex, studioHtml, T } from './design-fixture.mjs';

const { handleDesignPin, pinIdFor, pinAuthorKey } = freq('./lib/design/pins.js');
const C = freq('./lib/design/pinsContract.js');

const CANARY = 'CANARY-PIN-93ac';
const SHA = sha256hex(studioHtml('a-home-minimal')); // seedStudio の a-home × minimal の curSha
const VSHA = 'a'.repeat(64); // 版の目録の a-home × minimal の sha
let log; let clock; let rid;
const ON = { mode: 'on' };
const deps = (o = {}) => ({ db, now: () => clock, log: log.logger, flags: ON, ...o });
const newRid = () => `req-${String(++rid).padStart(16, '0')}`;
const createData = (o = {}) => ({ op: 'create', projectId: 'p1', ctx: 'work', pageKey: 'a-home', variant: 'minimal', device: 'pc1280', x: 0.5, y: 100, text: 'ここを直す', requestId: newRid(), expectHtmlSha: SHA, ...o });
const call = (uid, data, o = {}) => handleDesignPin({ auth: uid ? auth(uid, o.auth) : null, data }, deps(o.deps));
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const create = (uid, o = {}, oo = {}) => call(uid, clean(createData(o)), oo);
const act = (uid, op, pinId, o = {}, oo = {}) => call(uid, clean({ op, projectId: 'p1', ctx: 'work', pinId, baseSeq: 1, ...o, ...(op === 'edit' ? {} : { text: o.__keepText ? o.text : undefined }) }), oo);
const WORK = 'projects/p1/designPins';
const VER = 'projects/p1/designVersions/r1/designPins';
const stats = (pk = 'a-home') => get(`projects/p1/designPinStats/${pk}`);
const meta = () => get('projects/p1/designPinMeta/project');
const events = async () => (await db.collection('projects/p1/designPinEvents').get()).docs.map((d) => d.data());
const denied = rejects('permission-denied');
const notOpen = rejects('failed-precondition', { reason: 'not-open' });

/** 版 r1: 目録に a-home の 3 案の sha。design 要約を指定の状態にする */
async function seedVersion({ status = 'requested', revision = 1, approvedRevision, customerVisible = true } = {}) {
  const html = Object.fromEntries(['minimal', 'premium', 'creative'].map((v) => [v, { sha: VSHA, bytes: 10 }]));
  await db.doc('projects/p1/designVersions/r1').set({ revision: 1, source: 'ai', customerVisible, pages: [{ pageKey: 'a-home', label: 'ホーム', path: '/', html }] });
  await db.doc('projects/p1').update({ design: { status, revision, ...(approvedRevision ? { approvedRevision } : {}) } });
}
const vcreate = (uid, o = {}, oo = {}) => create(uid, { ctx: 'r1', expectHtmlSha: undefined, ...o }, oo);
const rawPin = (o = {}) => ({ schemaVersion: 1, pageKey: 'a-home', variant: 'minimal', device: 'pc1280', ctx: 'r1', htmlSha: VSHA, x: 0.1, y: 1, text: 't', status: 'open', authorSide: 'client', authorKey: pinAuthorKey('p1', 'cli'), seq: 1, revCount: 0, createdAt: T, updatedAt: T, resolvedAt: null, ...o });

beforeEach(async () => {
  await reset(); log = makeLog(); clock = T; rid = 0;
  await seed(); await seedPartnerDev(); await seedStudio();
});

test('共有の契約を使う（値を二重に持たない）: DESIGN_PIN_COLLECTIONS・上限・端末の H は src/shared と同じ', () => {
  const shared = freq('./lib/ai/shared/designPins.js');
  assert.deepEqual([...C.DESIGN_PIN_COLLECTIONS], ['designPins', 'designPinEvents', 'designPinStats', 'designPinMeta', 'designPinRate']);
  assert.equal(C.pinPolicy, shared.pinPolicy);
  assert.deepEqual([C.PIN_LIMITS.textMax, C.PIN_LIMITS.revsMax, C.PIN_LIMITS.projectTotalMax, C.PIN_LIMITS.projectDayCreatesMax, C.PIN_LIMITS.perUserPerMinute, C.PIN_LIMITS.perKeyMax], [500, 50, 5000, 600, 30, 200]);
  assert.deepEqual(Object.values(C.PIN_DEVICES).map((d) => [d.width, d.height]), [[1280, 8000], [820, 10000], [390, 14000]]);
});

test('work に作成: admin・社内の担当。保存値はサーバーが決める（htmlSha・authorKey・seq・時刻）。uid を文書に出さない', async () => {
  const out = await create('devA', { x: 0.123456, y: 7999, device: 'pc1280', text: '  ここを直す  ' });
  assert.deepEqual([out.seq, out.status, out.deduped], [1, 'open', undefined]);
  const d = await get(`${WORK}/${out.pinId}`);
  assert.equal(d.htmlSha, SHA);
  assert.equal(d.x, 0.1235, '小数 4 桁');
  assert.equal(d.y, 7999);
  assert.equal(d.text, 'ここを直す');
  assert.equal(d.authorKey, pinAuthorKey('p1', 'devA'));
  assert.equal(d.authorKey, sha256hex('p1:devA'));
  assert.equal(d.authorSide, 'afro');
  assert.deepEqual([d.status, d.seq, d.ctx, d.pageKey, d.variant, d.device, d.revCount, d.resolvedAt], ['open', 1, 'work', 'a-home', 'minimal', 'pc1280', 0, null]);
  assert.equal(d.createdAt.toMillis(), T);
  assert.ok(!JSON.stringify(d).includes('devA'), 'uid を出さない');
  assert.equal(out.pinId, pinIdFor('p1', 'devA', 'req-0000000000000001'));
  const s = await stats();
  assert.deepEqual([s.open, s.openClient, s.keys], [1, 0, { 'work|minimal|pc1280': 1 }]);
  const m = await meta();
  assert.deepEqual([m.total, m.dayCreates, m.day], [1, 1, '2026-11-29']);
  assert.equal((await get('projects/p1/designPinRate/devA')).count, 1);
  const ev = await events();
  assert.equal(ev.length, 1);
  assert.deepEqual(Object.keys(ev[0]).sort(), ['at', 'byUid', 'ctx', 'op', 'pageKey', 'pinId', 'schemaVersion', 'side']);
  assert.ok(!JSON.stringify(ev).includes('ここを直す'), 'event に本文なし');
  await create('adm', { device: 'phone390', y: 13999 });
  assert.equal((await stats()).open, 2);
});

test('AC-P-03 協力会社の 5 op すべて拒否（Rules では読める）。担当外・お客様・協力会社（役割なし）・無効・未ログインも拒否。何も書かない', async () => {
  const made = await create('adm');
  let n = 0;
  for (const uid of ['devP', 'devB', 'cli', 'cli2', 'ptn', 'off']) {
    await assert.rejects(create(uid), denied, `create ${uid}`);
    n++;
    for (const op of ['edit', 'resolve', 'reopen', 'delete']) { await assert.rejects(act(uid, op, made.pinId, { text: 'x' }), uid === 'off' ? denied : denied, `${op} ${uid}`); n++; }
  }
  await assert.rejects(create(null), rejects('unauthenticated'));
  await assert.rejects(create('adm', {}, { auth: { email: 'other@x.example' } }), denied, 'メール不一致');
  await assert.rejects(create('devA', {}, { auth: { verified: false } }), denied, 'email_verified=false');
  assert.equal(n, 30);
  assert.deepEqual(await ids(WORK), [made.pinId]);
  assert.equal((await stats()).open, 1);
  assert.equal((await meta()).total, 1);
});

test('担当の剥奪・無効化が TX の直前に起きても通さない（TX の中の値で判定）', async () => {
  await assert.rejects(create('devA', {}, { deps: { db: racing('projects/p1', { memberUids: ['off'] }) } }), denied);
  await seed(); await seedStudio();
  await assert.rejects(create('devA', {}, { deps: { db: racing('accounts/devA', { status: 'disabled' }) } }), denied);
  assert.deepEqual(await ids(WORK), []);
});

test('SO2-TEST-19 入力の偽装: 余分なキー・htmlSha・uid・role・時刻・x=1.5・NaN・y=-1・y=H・device=watch・本文の不正 → invalid-argument。何も書かない', async () => {
  const bad = [
    { htmlSha: SHA }, { uid: 'adm' }, { role: 'admin' }, { authorKey: 'x' }, { status: 'resolved' }, { createdAt: 1 }, { seq: 5 }, { [CANARY]: 1 },
    { x: 1.5 }, { x: -0.1 }, { x: NaN }, { x: Infinity }, { x: '0.5' }, { x: null }, { y: -1 }, { y: 8000 }, { y: 1.5 }, { y: NaN }, { y: '3' },
    { device: 'watch' }, { device: 'pc' }, { device: 'toString' }, { device: '__proto__' }, { variant: 'x' }, { variant: 'MINIMAL' }, { pageKey: '../x' }, { pageKey: 'home' }, { pageKey: 5 },
    { text: '' }, { text: '   ' }, { text: 5 }, { text: 'あ'.repeat(501) }, { text: '前‮後' }, { text: '前​後' }, { text: '前\u0000後' }, { text: '前\r後' },
    { requestId: 'short' }, { requestId: 'a'.repeat(65) }, { requestId: 'bad id with spaces!!' }, { requestId: 5 }, { ctx: 'r0' }, { ctx: 'work2' }, { ctx: 'r1/x' }, { ctx: 5 },
    { projectId: '../x' }, { op: 'drop' }, { expectHtmlSha: 'abc' }, { expectHtmlSha: undefined }, // work では expectHtmlSha 必須
  ];
  for (const o of bad) await assert.rejects(call('devA', clean({ ...createData(), ...o })), rejects('invalid-argument'), `${Object.keys(o)[0]}=${String(Object.values(o)[0])}`);
  await assert.rejects(call('devA', 'x'), rejects('invalid-argument'));
  const noOp = createData(); delete noOp.op;
  await assert.rejects(call('devA', noOp), rejects('invalid-argument'));
  // 境界は通る
  await create('devA', { y: 7999, x: 0 }); await create('devA', { x: 1, y: 0 }); await create('devA', { text: 'あ'.repeat(500) }); await create('devA', { text: '😀'.repeat(500) });
  await assert.rejects(create('devA', { text: '😀'.repeat(501) }), rejects('invalid-argument', { field: 'text', code: 'too-long' }));
  assert.equal((await ids(WORK)).length, 4);
  console.log(`invalid inputs: ${bad.length + 2}`);
  // 端末ごとの H
  for (const [device, h] of [['tablet820', 10000], ['phone390', 14000]]) { await create('devA', { device, y: h - 1 }); await assert.rejects(create('devA', { device, y: h }), rejects('invalid-argument')); }
  // NFC 正規化
  const nfc = await create('devA', { text: 'が' }); // か + 結合濁点
  assert.equal((await get(`${WORK}/${nfc.pinId}`)).text, 'が');
});

test('edit / resolve / reopen / delete の入力: 余分なキー・pinId の形・baseSeq の形 → invalid-argument', async () => {
  const p = await create('devA');
  for (const [op, extra] of [['resolve', { text: 'x', __keepText: true }], ['delete', { htmlSha: SHA }], ['reopen', { uid: 'x' }], ['edit', { text: 'x', x: 1 }], ['resolve', { pageKey: 'a-home' }]]) {
    await assert.rejects(act('devA', op, p.pinId, extra), rejects('invalid-argument'), op);
  }
  await assert.rejects(act('devA', 'edit', p.pinId), rejects('invalid-argument'), 'text 必須');
  await assert.rejects(act('devA', 'resolve', 'nope'), rejects('invalid-argument'));
  await assert.rejects(act('devA', 'resolve', p.pinId.toUpperCase()), rejects('invalid-argument'));
  for (const baseSeq of [-1, 1.5, '1', null]) await assert.rejects(act('devA', 'resolve', p.pinId, { baseSeq }), rejects('invalid-argument'));
  assert.equal((await get(`${WORK}/${p.pinId}`)).seq, 1);
});

test('冪等（requestId）: 同じ作成者・同じ requestId は何も書かず既存を返す（計数を増やさない）。別の作成者は別のピン', async () => {
  const data = createData();
  const a = await call('devA', data);
  clock = T + 5000;
  const b = await call('devA', data);
  assert.deepEqual([b.pinId, b.seq, b.deduped], [a.pinId, 1, true]);
  assert.equal((await ids(WORK)).length, 1);
  assert.equal((await stats()).open, 1);
  assert.equal((await meta()).total, 1);
  assert.equal((await meta()).dayCreates, 1);
  assert.equal((await get('projects/p1/designPinRate/devA')).count, 1);
  assert.equal((await events()).length, 1);
  assert.equal((await get(`${WORK}/${a.pinId}`)).updatedAt.toMillis(), T);
  assert.ok(log.logs.some(([, , f]) => f.status === 'deduped' && f.pinId === a.pinId), 'deduped を info で出す');
  const c = await call('adm', data);
  assert.notEqual(c.pinId, a.pinId);
  assert.equal((await ids(WORK)).length, 2);
  // 解決後に同じ requestId を再送しても状態を戻さない
  await act('devA', 'resolve', a.pinId);
  const d = await call('devA', data);
  assert.deepEqual([d.status, d.deduped, d.seq], ['resolved', true, 2]);
  // 並行 5 本でも 1 件
  const same = createData();
  const rs = await Promise.all([1, 2, 3, 4, 5].map(() => call('devA', same)));
  assert.equal(new Set(rs.map((r) => r.pinId)).size, 1);
  assert.equal((await ids(WORK)).length, 3);
  assert.equal((await stats()).keys['work|minimal|pc1280'], 3);
});

test('work: expectHtmlSha が今の curSha と違えば html-changed（案が作り直された）。ページが無ければ invalid。curSha が無ければ html-changed', async () => {
  await assert.rejects(create('devA', { expectHtmlSha: 'b'.repeat(64) }), rejects('failed-precondition', { reason: 'html-changed' }));
  await db.doc('projects/p1/studioAiPages/a-home').update({ 'variants.minimal.curSha': 'c'.repeat(64) });
  await assert.rejects(create('devA'), rejects('failed-precondition', { reason: 'html-changed' }), '作り直し後は古い sha を受けない');
  const ok = await create('devA', { expectHtmlSha: 'c'.repeat(64) });
  assert.equal((await get(`${WORK}/${ok.pinId}`)).htmlSha, 'c'.repeat(64), '保存値は今の curSha');
  await assert.rejects(create('devA', { pageKey: 'a-nowhere' }), rejects('invalid-argument'));
  await db.doc('projects/p1/studioAiPages/a-home').update({ 'variants.premium.curSha': null });
  await assert.rejects(create('devA', { variant: 'premium' }), rejects('failed-precondition', { reason: 'html-changed' }));
  assert.equal((await ids(WORK)).length, 1);
});

test('SO2-TEST-17 版（依頼中・on）: お客様が作成・自分のピンを編集・解決・削除。htmlSha は目録の sha（サーバー決定）。社内のピンは触れない', async () => {
  await seedVersion();
  const c = await vcreate('cli', { text: 'お客様のピン' });
  const d = await get(`${VER}/${c.pinId}`);
  assert.deepEqual([d.ctx, d.htmlSha, d.authorSide, d.authorKey], ['r1', VSHA, 'client', pinAuthorKey('p1', 'cli')]);
  assert.equal((await stats()).openClient, 1);
  const s = await vcreate('devA', { text: '社内のピン' });
  assert.equal((await get(`${VER}/${s.pinId}`)).authorSide, 'afro');
  const e = await act('cli', 'edit', c.pinId, { ctx: 'r1', text: '直した' });
  assert.deepEqual([e.seq, e.status], [2, 'open']);
  assert.equal((await get(`${VER}/${c.pinId}/revs/1`)).text, 'お客様のピン', '編集前の本文を Revs に');
  for (const op of ['edit', 'resolve', 'reopen', 'delete']) await assert.rejects(act('cli', op, s.pinId, { ctx: 'r1', text: 'x' }), op === 'edit' ? denied : denied, `他人のピン ${op}`);
  await assert.rejects(act('cli2', 'resolve', c.pinId, { ctx: 'r1', baseSeq: 2 }), denied, '他案件のお客様');
  const r = await act('cli', 'resolve', c.pinId, { ctx: 'r1', baseSeq: 2 });
  assert.equal(r.status, 'resolved');
  assert.deepEqual([(await stats()).open, (await stats()).openClient], [1, 0]);
  await assert.rejects(act('cli', 'delete', c.pinId, { ctx: 'r1', baseSeq: 3 }), notOpen, '解決済みの削除は不可');
  await act('cli', 'reopen', c.pinId, { ctx: 'r1', baseSeq: 3 });
  assert.deepEqual([(await stats()).open, (await stats()).openClient], [2, 1]);
  await act('cli', 'delete', c.pinId, { ctx: 'r1', baseSeq: 4 });
  assert.deepEqual(await ids(VER), [s.pinId]);
  assert.deepEqual(await ids(`${VER}/${c.pinId}/revs`), [], 'Revs も消える');
  const st = await stats();
  assert.deepEqual([st.open, st.openClient, st.keys['r1|minimal|pc1280']], [1, 0, 1]);
  // 社内は他人（お客様）のピンを解決・未解決に戻せる・admin は削除もできる
  const c2 = await vcreate('cli', { y: 2 });
  await act('devA', 'resolve', c2.pinId, { ctx: 'r1' });
  await act('devA', 'reopen', c2.pinId, { ctx: 'r1', baseSeq: 2 });
  await assert.rejects(act('devA', 'edit', c2.pinId, { ctx: 'r1', baseSeq: 3, text: 'x' }), denied, '編集は自分のだけ');
  await assert.rejects(act('devA', 'delete', c2.pinId, { ctx: 'r1', baseSeq: 3 }), denied, '社内は自分のだけ削除');
  await act('adm', 'delete', c2.pinId, { ctx: 'r1', baseSeq: 3 });
});

test('お客様の拒否: internal（mode）・off・版が customerVisible でない・draft・approved・旧版・work・存在しない版。何も書かない', async () => {
  await seedVersion();
  await assert.rejects(vcreate('cli', {}, { deps: { flags: { mode: 'internal' } } }), notOpen);
  await assert.rejects(vcreate('cli', {}, { deps: { flags: { mode: 'off' } } }), notOpen);
  await assert.rejects(vcreate('cli', {}, { deps: { flags: {} } }), notOpen, 'mode 不明は off（fail-closed）');
  await assert.rejects(create('cli', { ctx: 'work' }), denied, 'work は常に拒否');
  await assert.rejects(vcreate('cli', { ctx: 'r2' }), denied, '存在しない版');
  await db.doc('projects/p1/designVersions/r1').update({ customerVisible: false });
  await assert.rejects(vcreate('cli'), notOpen);
  await db.doc('projects/p1/designVersions/r1').update({ customerVisible: true });
  for (const design of [{ status: 'draft', revision: 1 }, { status: 'approved', revision: 1, approvedRevision: 1 }, { status: 'requested', revision: 2 }, { status: 'weird', revision: 1 }]) {
    await db.doc('projects/p1').update({ design });
    await assert.rejects(vcreate('cli'), notOpen, JSON.stringify(design));
  }
  assert.deepEqual(await ids(VER), []);
  await db.doc('projects/p1').update({ design: { status: 'requested', revision: 1 } });
  await vcreate('cli'); // 戻せば通る
  assert.equal((await ids(VER)).length, 1);
  assert.deepEqual(await ids(WORK), []);
});

test('版: pageKey が目録に無い → invalid-argument。expectHtmlSha が目録と違う → html-changed。社内は internal mode でも書ける', async () => {
  await seedVersion();
  await assert.rejects(vcreate('devA', { pageKey: 'a-shop' }), rejects('invalid-argument'));
  await assert.rejects(vcreate('devA', { expectHtmlSha: 'b'.repeat(64) }), rejects('failed-precondition', { reason: 'html-changed' }));
  const ok = await vcreate('devA', { expectHtmlSha: VSHA }, { deps: { flags: { mode: 'internal' } } });
  assert.equal((await get(`${VER}/${ok.pinId}`)).htmlSha, VSHA);
});

test('SO2-TEST-18 承認との競合: 承認が先に入ったら、お客様のピンは作られない（TX が project を読む）。承認済みの版は社内も resolve / reopen だけ', async () => {
  await seedVersion();
  await assert.rejects(vcreate('cli', {}, { deps: { db: racing('projects/p1', { design: { status: 'approved', revision: 1, approvedRevision: 1 } }) } }), notOpen);
  assert.deepEqual(await ids(VER), [], 'approved 後のお客様のピンは残らない');
  // 並行実行（承認の書き込みを同時に流す）: ピンの数と計数が一致する
  await seedVersion();
  const tasks = Array.from({ length: 6 }, (_, i) => vcreate('cli', { y: i }).catch((e) => e.code));
  tasks.push(db.doc('projects/p1').update({ design: { status: 'approved', revision: 1, approvedRevision: 1 } }));
  await Promise.all(tasks);
  const after = await ids(VER);
  const st = (await stats())?.keys?.['r1|minimal|pc1280'] ?? 0;
  assert.equal(st, after.length, '計数とピンの数が一致');
  // 承認済みの版
  await seedVersion({ status: 'approved', approvedRevision: 1 });
  const id = 'f'.repeat(32);
  await db.doc(`${VER}/${id}`).set(rawPin());
  await db.doc('projects/p1/designPinStats/a-home').set({ open: 1, openClient: 1, keys: { 'r1|minimal|pc1280': 1 } });
  await assert.rejects(vcreate('adm'), notOpen);
  await assert.rejects(act('cli', 'resolve', id, { ctx: 'r1' }), notOpen, 'お客様は承認後は全拒否');
  await assert.rejects(act('devA', 'edit', id, { ctx: 'r1', text: 'x' }), notOpen, '承認済みは編集不可');
  await assert.rejects(act('adm', 'delete', id, { ctx: 'r1' }), notOpen);
  assert.equal((await act('devA', 'resolve', id, { ctx: 'r1' })).status, 'resolved');
  assert.equal((await act('devA', 'reopen', id, { ctx: 'r1', baseSeq: 2 })).status, 'open');
});

test('旧版（rev ≠ 現行）: 社内は create / edit / delete が old-version・resolve / reopen は可', async () => {
  await seedVersion({ status: 'requested', revision: 2 });
  await assert.rejects(vcreate('devA'), rejects('failed-precondition', { reason: 'old-version' }));
  const id = 'e'.repeat(32);
  await db.doc(`${VER}/${id}`).set(rawPin({ authorSide: 'afro', authorKey: pinAuthorKey('p1', 'devA') }));
  await db.doc('projects/p1/designPinStats/a-home').set({ open: 1, openClient: 0, keys: { 'r1|minimal|pc1280': 1 } });
  await assert.rejects(act('devA', 'edit', id, { ctx: 'r1', text: 'x' }), rejects('failed-precondition', { reason: 'old-version' }));
  await assert.rejects(act('devA', 'delete', id, { ctx: 'r1' }), rejects('failed-precondition', { reason: 'old-version' }));
  assert.equal((await act('devA', 'resolve', id, { ctx: 'r1' })).status, 'resolved');
  assert.equal((await act('devA', 'reopen', id, { ctx: 'r1', baseSeq: 2 })).status, 'open');
});

test('archived・mode off: 全員拒否（archived は failed-precondition・off は not-open）', async () => {
  await db.doc('projects/p1').update({ archived: true });
  await assert.rejects(create('adm'), rejects('failed-precondition', { reason: 'archived' }));
  await assert.rejects(create('devA'), rejects('failed-precondition', { reason: 'archived' }));
  await db.doc('projects/p1').update({ archived: false });
  await assert.rejects(create('adm', {}, { deps: { flags: { mode: 'off' } } }), notOpen);
  assert.deepEqual(await ids(WORK), []);
});

test('楽観ロック（baseSeq）・状態: 古い baseSeq は aborted conflict・resolved への resolve は state・存在しない／別の置き場の pinId は permission-denied', async () => {
  const p = await create('devA');
  await assert.rejects(act('devA', 'resolve', p.pinId, { baseSeq: 0 }), rejects('aborted', { reason: 'conflict' }));
  await assert.rejects(act('devA', 'resolve', p.pinId, { baseSeq: 2 }), rejects('aborted', { reason: 'conflict' }));
  await act('devA', 'resolve', p.pinId);
  await assert.rejects(act('adm', 'resolve', p.pinId, { baseSeq: 2 }), rejects('failed-precondition', { reason: 'state' }));
  await assert.rejects(act('adm', 'reopen', p.pinId, { baseSeq: 1 }), rejects('aborted', { reason: 'conflict' }));
  await assert.rejects(act('adm', 'resolve', 'd'.repeat(32)), denied);
  await seedVersion();
  await assert.rejects(act('adm', 'resolve', p.pinId, { ctx: 'r1', baseSeq: 2 }), denied, 'work のピンを版の置き場で操作できない');
  await assert.rejects(call('adm', { op: 'resolve', projectId: 'p2', ctx: 'work', pinId: p.pinId, baseSeq: 2 }), denied, '他案件（存在しない）');
});

test('SO2-TEST-22 上限: 1 分 31 件目（rate）・鍵 201 件目・案件 5,001 件目・当日 601 件目・Revs 51 件目 → resource-exhausted', async () => {
  // rate: 実際に 30 件
  for (let i = 0; i < 30; i++) await create('devA', { y: i });
  await assert.rejects(create('devA', { y: 31 }), rejects('resource-exhausted', { reason: 'rate' }), '31 件目');
  await create('adm', { y: 32 }); // 別の uid は別枠
  clock = T + 59_999;
  await assert.rejects(create('devA', { y: 33 }), rejects('resource-exhausted', { reason: 'rate' }));
  assert.equal((await ids(WORK)).length, 31);
  clock = T + 60_000;
  await create('devA', { y: 34 }); // 窓が明けた
  assert.equal((await get('projects/p1/designPinRate/devA')).count, 1);
  // 操作（resolve など）も数える
  await db.doc('projects/p1/designPinRate/devA').set({ windowStart: clock, count: 30 });
  await assert.rejects(act('devA', 'resolve', (await ids(WORK))[0]), rejects('resource-exhausted', { reason: 'rate' }));
  // 鍵: 200 件
  await db.doc('projects/p1/designPinStats/a-home').set({ open: 200, openClient: 0, keys: { 'work|minimal|tablet820': 200, 'work|minimal|phone390': 199 } });
  clock += 120_000;
  await assert.rejects(create('devA', { device: 'tablet820' }), rejects('resource-exhausted', { reason: 'limit' }), '鍵 201 件目');
  await create('devA', { device: 'phone390' }); // 200 件目は通る
  await assert.rejects(create('devA', { device: 'phone390', y: 5 }), rejects('resource-exhausted', { reason: 'limit' }));
  await create('devA', { pageKey: 'a-shop', expectHtmlSha: sha256hex(studioHtml('a-shop-minimal')) }); // 別ページは別の鍵
  // 案件: 5,000
  await db.doc('projects/p1/designPinMeta/project').set({ total: 5000, day: '2026-11-29', dayCreates: 0 });
  await assert.rejects(create('adm', { y: 9 }), rejects('resource-exhausted', { reason: 'limit' }), '5,001 件目');
  await db.doc('projects/p1/designPinMeta/project').set({ total: 4999, day: '2026-11-29', dayCreates: 0 });
  await create('adm', { y: 10 });
  assert.equal((await meta()).total, 5000);
  // 当日: 600
  await db.doc('projects/p1/designPinMeta/project').set({ total: 10, day: '2026-11-29', dayCreates: 600 });
  await assert.rejects(create('adm', { y: 11 }), rejects('resource-exhausted', { reason: 'limit' }), '601 件目');
  await db.doc('projects/p1/designPinMeta/project').set({ total: 10, day: '2026-11-28', dayCreates: 600 });
  await create('adm', { y: 12 }); // 日が変わると戻る
  assert.deepEqual([(await meta()).day, (await meta()).dayCreates], ['2026-11-29', 1]);
  // 日付は JST
  await db.doc('projects/p1/designPinMeta/project').set({ total: 10, day: '2026-11-29', dayCreates: 600 });
  clock = Date.parse('2026-11-29T15:00:00Z'); // JST 11-30 00:00
  await create('adm', { y: 13 });
  assert.equal((await meta()).day, '2026-11-30');
  // Revs: 50 まで
  const p = await create('adm', { y: 14, text: 'v0' });
  let seq = 1;
  for (let i = 0; i < 50; i++) {
    if (i % 25 === 0) clock += 70_000;
    seq = (await act('adm', 'edit', p.pinId, { baseSeq: seq, text: `v${i + 1}` })).seq;
  }
  assert.equal(seq, 51);
  assert.equal((await ids(`${WORK}/${p.pinId}/revs`)).length, 50);
  clock += 70_000;
  await assert.rejects(act('adm', 'edit', p.pinId, { baseSeq: 51, text: 'v51' }), rejects('resource-exhausted', { reason: 'limit' }), 'Revs 51 件目');
  assert.equal((await get(`${WORK}/${p.pinId}`)).text, 'v50');
  await act('adm', 'resolve', p.pinId, { baseSeq: 51 }); // 編集以外は Revs 上限の影響なし
});

test('SO2-TEST-24 削除: ピンと Revs が消え、本文が文書にも Revs にも event にも stats にも残らない。stats/meta が戻る', async () => {
  const p = await create('devA', { text: `${CANARY}-v0` });
  await act('devA', 'edit', p.pinId, { text: `${CANARY}-v1` });
  await act('devA', 'edit', p.pinId, { baseSeq: 2, text: `${CANARY}-v2` });
  assert.equal((await ids(`${WORK}/${p.pinId}/revs`)).length, 2);
  await act('devA', 'delete', p.pinId, { baseSeq: 3 });
  assert.deepEqual(await ids(WORK), []);
  assert.deepEqual(await ids(`${WORK}/${p.pinId}/revs`), []);
  const all = [];
  for (const c of C.DESIGN_PIN_COLLECTIONS) for (const d of (await db.collection(`projects/p1/${c}`).get()).docs) all.push(JSON.stringify(d.data()));
  assert.ok(all.length >= 4);
  assert.ok(!all.join('').includes(CANARY), 'どこにも本文が無い');
  assert.deepEqual([(await stats()).open, (await stats()).keys['work|minimal|pc1280'], (await meta()).total], [0, 0, 0]);
  assert.deepEqual((await events()).map((e) => e.op).sort(), ['create', 'delete', 'edit', 'edit']);
  // 解決済みの削除は open を減らさない
  const q = await create('adm', { y: 3 });
  await act('adm', 'resolve', q.pinId);
  assert.equal((await stats()).open, 0);
  await act('adm', 'delete', q.pinId, { baseSeq: 2 });
  assert.equal((await stats()).open, 0);
});

test('不変条件: stats が食い違って負になるときは design.invariant を error で出す（無音で丸めない）', async () => {
  const p = await create('devA');
  await db.doc('projects/p1/designPinStats/a-home').set({ open: 0, openClient: 0, keys: { 'work|minimal|pc1280': 0 } });
  await db.doc('projects/p1/designPinMeta/project').update({ total: 0 });
  await act('devA', 'delete', p.pinId);
  const inv = log.logs.filter(([lv, m]) => lv === 'error' && m === 'design.invariant');
  assert.ok(inv.length >= 2, `invariant error ${inv.length}`);
  assert.equal((await stats()).open, 0);
});

test('SO2-TEST-26 ログは操作・pid・pinId・コードだけ。本文・座標・htmlSha・名前を出さない', async () => {
  const p = await create('devA', { text: `${CANARY}-本文`, x: 0.7777, y: 4321 });
  await act('devA', 'edit', p.pinId, { text: `${CANARY}-v2` });
  await assert.rejects(create('devA', { text: `${CANARY}‮` }), rejects('invalid-argument'));
  await assert.rejects(create('cli', { text: `${CANARY}-x` }), denied);
  await assert.rejects(call('devA', { ...createData(), [CANARY]: 1 }), rejects('invalid-argument'));
  const dump = JSON.stringify(log.logs);
  assert.ok(log.logs.length >= 5);
  assert.ok(!dump.includes(CANARY), '本文・未知キーを出さない');
  assert.ok(!dump.includes('0.7777') && !dump.includes('4321'), '座標を出さない');
  assert.ok(!dump.includes(SHA) && !dump.includes('株式会社テスト') && !dump.includes('名前devA'));
  assert.ok(log.logs.every(([, m]) => m === 'design.pin'));
  for (const [, , f] of log.logs) if (f.status === 'rejected') assert.ok(f.errorCode);
});

test('stats は ctx と端末で鍵が分かれる・ページごと。open / openClient は作成者側で数える', async () => {
  await create('devA'); await create('devA', { device: 'phone390' }); await create('devA', { variant: 'creative', expectHtmlSha: sha256hex(studioHtml('a-home-creative')) });
  await create('devA', { pageKey: 'a-shop', expectHtmlSha: sha256hex(studioHtml('a-shop-minimal')) });
  await seedVersion();
  await vcreate('cli'); await vcreate('devA', { y: 4 });
  const s = await stats();
  assert.deepEqual([s.open, s.openClient], [5, 1]);
  assert.deepEqual(s.keys, { 'work|minimal|pc1280': 1, 'work|minimal|phone390': 1, 'work|creative|pc1280': 1, 'r1|minimal|pc1280': 2 });
  assert.equal((await stats('a-shop')).open, 1);
  assert.equal((await meta()).total, 6);
});

// ---- 製品レビュー修正（purge の lock・curSha の無い旧ページ・削除中のページ） ----
test('purge の lock（activeRunId=purging）の間は全 op が failed-precondition purging。何も書かない（作成・編集・解決・削除）', async () => {
  const out = await create('devA');
  await db.doc('projects/p1/studioAi/lock').set({ activeRunId: 'purging', activePageKey: null, lockUntil: T + 60_000, owner: 'o1' });
  const before = { pins: await ids(WORK), meta: await meta(), stats: await stats(), ev: (await events()).length };
  const purging = rejects('failed-precondition', { reason: 'purging' });
  await assert.rejects(create('devA'), purging, 'create');
  await assert.rejects(act('devA', 'edit', out.pinId, { text: '直す' }), purging, 'edit');
  await assert.rejects(act('devA', 'resolve', out.pinId), purging, 'resolve');
  await assert.rejects(act('devA', 'reopen', out.pinId), purging, 'reopen');
  await assert.rejects(act('devA', 'delete', out.pinId), purging, 'delete');
  assert.deepEqual({ pins: await ids(WORK), meta: await meta(), stats: await stats(), ev: (await events()).length }, before, '何も書かれていない');
  // 版のピンも同じ（lock は案件単位）
  await seedVersion();
  await assert.rejects(vcreate('cli'), purging, 'version create');
  assert.deepEqual(await ids(VER), []);
  // 通常の lock（別の run が持つ）は止めない
  await db.doc('projects/p1/studioAi/lock').set({ activeRunId: 'run-x', activePageKey: 'a-home', lockUntil: T + 60_000 });
  await create('devA');
});

test('curSha の無い旧ページ（12-13 より前）: 今の枠（variants.{v}.cur）の文書の htmlSha256 を使う。違う sha は html-changed。枠の文書が無ければ html-changed', async () => {
  const premSha = sha256hex(studioHtml('a-home-premium'));
  await db.doc('projects/p1/studioAiPages/a-home').update({ 'variants.premium.curSha': null });
  const ok = await create('devA', { variant: 'premium', expectHtmlSha: premSha });
  assert.equal((await get(`${WORK}/${ok.pinId}`)).htmlSha, premSha, '保存値は枠の文書の htmlSha256');
  await assert.rejects(create('devA', { variant: 'premium', expectHtmlSha: SHA }), rejects('failed-precondition', { reason: 'html-changed' }));
  await db.doc('projects/p1/studioAiPages/a-home/studioAiVariants/premium-a').delete();
  await assert.rejects(create('devA', { variant: 'premium', expectHtmlSha: premSha }), rejects('failed-precondition', { reason: 'html-changed' }));
  // curSha があればそれが優先（枠の文書は読まなくてよい）
  await db.doc('projects/p1/studioAiPages/a-home').update({ 'variants.premium.curSha': 'd'.repeat(64) });
  const ok2 = await create('devA', { variant: 'premium', expectHtmlSha: 'd'.repeat(64) });
  assert.equal((await get(`${WORK}/${ok2.pinId}`)).htmlSha, 'd'.repeat(64));
});

test('ページ削除の最中（deleting 印）は work のピンを作らせない', async () => {
  await db.doc('projects/p1/studioAiPages/a-home').update({ deleting: true, deletingUntil: T + 60_000 });
  await assert.rejects(create('devA'), rejects('failed-precondition', { reason: 'deleting' }));
  assert.deepEqual(await ids(WORK), []);
});

test('作り直された案の前の work ピン（htmlSha≠今の sha）: 編集・削除は old-version で拒否・解決と未解決に戻すは可。今の案のピンは従来どおり。curSha の無い旧ページも枠の sha で判定', async () => {
  const old = await create('devA');
  const ok = await create('devA', { variant: 'premium', expectHtmlSha: sha256hex(studioHtml('a-home-premium')) });
  await db.doc('projects/p1/studioAiPages/a-home').update({ 'variants.minimal.curSha': 'c'.repeat(64) }); // minimal を作り直した
  const oldRej = rejects('failed-precondition', { reason: 'old-version' });
  await assert.rejects(act('devA', 'edit', old.pinId, { text: '直す' }), oldRej, 'edit');
  await assert.rejects(act('devA', 'delete', old.pinId), oldRej, 'delete（作成者本人でも）');
  await assert.rejects(act('adm', 'delete', old.pinId), oldRej, 'delete（admin でも）');
  assert.equal((await get(`${WORK}/${old.pinId}`)).text, 'ここを直す', '本文は変わらない');
  const r = await act('devA', 'resolve', old.pinId); assert.equal(r.status, 'resolved');
  const o2 = await act('devA', 'reopen', old.pinId, { baseSeq: r.seq }); assert.equal(o2.status, 'open');
  // 作り直していない案のピンは今までどおり編集・削除できる
  const e = await act('devA', 'edit', ok.pinId, { text: '直す' }); assert.equal(e.status, 'open');
  await act('devA', 'delete', ok.pinId, { baseSeq: e.seq });
  // curSha の無い旧ページ: 枠の文書の htmlSha256 で判定（同じなら編集可・違えば old-version）
  await db.doc('projects/p1/studioAiPages/a-home').update({ 'variants.premium.curSha': null });
  const p3 = await create('devA', { variant: 'creative', expectHtmlSha: sha256hex(studioHtml('a-home-creative')) });
  await db.doc('projects/p1/studioAiPages/a-home').update({ 'variants.creative.curSha': null });
  await act('devA', 'edit', p3.pinId, { text: '旧ページでも編集可' });
  await db.doc('projects/p1/studioAiPages/a-home/studioAiVariants/creative-a').update({ htmlSha256: 'd'.repeat(64) });
  await assert.rejects(act('devA', 'edit', p3.pinId, { text: 'x', baseSeq: 2 }), oldRej, '枠の sha が変われば古い');
});

test('REF-30 再承認の依頼中の版（refine.requested）: お客様が mode on でピンを置ける。承認後は見るだけ・internal は拒否・承認版の旧ピンは今まで通り', async () => {
  await seedVersion({ status: 'approved', revision: 1, approvedRevision: 1 });
  const html = Object.fromEntries(['minimal', 'premium', 'creative'].map((v) => [v, { sha: VSHA, bytes: 10 }]));
  await db.doc('projects/p1/designVersions/r2').set({ revision: 2, source: 'ai', kind: 'refine', rootRevision: 1, customerVisible: true, pages: [{ pageKey: 'a-home', label: 'ホーム', path: '/', html }] });
  const refine = { status: 'requested', revision: 2, requestedAt: T, contentHash: 'c'.repeat(64), changedPages: ['a-home'] };
  const V2 = 'projects/p1/designVersions/r2/designPins';
  await db.doc('projects/p1').update({ design: { status: 'approved', revision: 1, approvedRevision: 1, refine } });
  await assert.rejects(create('cli', { ctx: 'r2', expectHtmlSha: undefined }, { deps: { flags: { mode: 'internal' } } }), notOpen, 'internal はお客様拒否');
  const c = await create('cli', { ctx: 'r2', expectHtmlSha: undefined, text: '再承認の版へ' });
  assert.equal((await get(`${V2}/${c.pinId}`)).authorSide, 'client');
  assert.deepEqual([(await get(`${V2}/${c.pinId}`)).ctx, (await get(`${V2}/${c.pinId}`)).htmlSha], ['r2', VSHA]);
  await act('cli', 'resolve', c.pinId, { ctx: 'r2' }); // 自分のピンの操作も依頼中は可
  // 承認版（r1）は依頼中でも従来どおりお客様は置けない
  await assert.rejects(vcreate('cli'), notOpen, '承認済みの版');
  // 依頼が取り下げ（none）になると r2 は見るだけ
  await db.doc('projects/p1').update({ design: { status: 'approved', revision: 1, approvedRevision: 1, refine: { status: 'none', revision: 2 } } });
  await assert.rejects(create('cli', { ctx: 'r2', expectHtmlSha: undefined, y: 9 }), notOpen, '依頼が無い');
  // 承認された（approvedRevision=2）後は見るだけ
  await db.doc('projects/p1').update({ design: { status: 'approved', revision: 2, approvedRevision: 2, refine: { status: 'none', revision: 2 } } });
  await assert.rejects(create('cli', { ctx: 'r2', expectHtmlSha: undefined, y: 9 }), notOpen, '承認後は見るだけ');
  // refine が壊れた形なら従来の判定（r2 は current でも requested でもない）
  await db.doc('projects/p1').update({ design: { status: 'approved', revision: 1, approvedRevision: 1, refine: { status: 'requested', revision: 2 } } });
  await assert.rejects(create('cli', { ctx: 'r2', expectHtmlSha: undefined, y: 9 }), notOpen, '壊れた refine');
});
