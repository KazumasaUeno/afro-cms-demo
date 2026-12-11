// designPin（functions/src/design/pin.ts）の実装側テスト（U2 担当）。UT（design-pins.test.mjs・design-pins-abuse.test.mjs）とは別ファイル。
// npm run test:functions からだけ動く（エミュレータ専用）。本体 handleDesignPin を Admin SDK で直接呼ぶ。パターンは design-memo.test.mjs
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { auth, db, EDITOR_DENY, freq, get, ids, makeLog, racing, rejects, reset, seed, T } from './design-fixture.mjs';

const { handleDesignPin, parseDesignPin, jstDayOf } = freq('./lib/design/pin.js');
const { makeDesignFunctions } = freq('./lib/design/index.js');

const CANARY = 'CANARY-PIN-91ac';
const rid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let log;
let clock;
let n;
const deps = (o = {}) => ({ db, now: () => clock, log: log.logger, ...o });
const call = (uid, data, o = {}) => handleDesignPin({ auth: uid ? auth(uid, o.auth) : null, data: { projectId: 'p1', ...data } }, deps(o.deps));
const create = (uid, o = {}, ex = {}) => call(uid, {
  op: 'create', requestId: rid(++n), revision: 1, variant: 'minimal', pageKey: 'top', device: 'pc', x: 10, y: 20, text: 'ここを直す', ...o,
}, ex);
const pins = () => ids('projects/p1/designPins');
const events = async () => (await db.collection('projects/p1/designPinEvents').get()).docs.map((d) => ({ id: d.id, ...d.data() }));
const rev = () => get('projects/p1/designPinRevs/r1');
const rate = () => get('projects/p1/designPinRate/current');

const versionDoc = (revision) => ({
  schemaVersion: 1, revision, offered: ['minimal', 'creative'],
  variants: {
    minimal: { ctx: { pages: [{ key: 'a-shop', label: 'ショップ' }, { key: 'a-contact', label: 'お問い合わせ' }] } },
    creative: { ctx: { pages: [{ key: 'a-shop', label: 'ショップ' }] } },
  },
});
const setDesign = (design) => db.doc('projects/p1').update({ design });

beforeEach(async () => {
  await reset();
  log = makeLog(); clock = T; n = 0;
  await seed();
  await setDesign({ status: 'requested', revision: 1 });
  await db.doc('projects/p1/designVersions/r1').set(versionDoc(1));
  await db.doc('projects/p1/designVersions/r2').set(versionDoc(2));
});

test('wiring: makeDesignFunctions returns designPin（region は region-all.test が確かめる）', () => {
  const f = makeDesignFunctions({ enforceAppCheck: false, cors: true });
  assert.equal(typeof f.designPin, 'function');
  assert.ok(f.designPin.__endpoint, 'onCall のエンドポイント');
});

test(`authz: 拒否 ${EDITOR_DENY.length} 件（お客様の行は別に確かめる）`, async () => {
  for (const [name, uid, a, code] of EDITOR_DENY) {
    if (uid === 'cli') continue; // 自案件のお客様は許可される（UD-9・Q-P1=B）
    await assert.rejects(create(uid, {}, { auth: a }), rejects(code), name);
  }
  assert.deepEqual(await pins(), []);
  assert.deepEqual(await events(), []);
  assert.equal(await rate(), undefined);
});
test('authz allow: admin（担当外）・担当の開発者・自案件のお客様。side はサーバーが決める', async () => {
  const sides = {};
  for (const uid of ['adm', 'devA', 'cli']) {
    const out = await create(uid);
    sides[uid] = (await get(`projects/p1/designPins/${out.pinId}`)).side;
  }
  assert.deepEqual(sides, { adm: 'afro', devA: 'afro', cli: 'client' });
  await assert.rejects(create('cli2'), rejects('permission-denied'), '他案件のお客様');
  await assert.rejects(create('devB'), rejects('permission-denied'), '担当外');
  await assert.rejects(create('ptn'), rejects('permission-denied'), '役割なし（協力会社）');
});
test('他案件・存在しない projectId は permission-denied', async () => {
  await db.doc('projects/p2').set({ schemaVersion: 1, memberUids: [], archived: false, design: { status: 'requested', revision: 1 } });
  await assert.rejects(call('devA', { op: 'delete', projectId: 'p2', pinId: 'a'.repeat(20) }), rejects('permission-denied'));
  await assert.rejects(call('cli', { op: 'delete', projectId: 'nope', pinId: 'a'.repeat(20) }), rejects('permission-denied'));
  await assert.rejects(call('adm', { op: 'delete', projectId: 'nope', pinId: 'a'.repeat(20) }), rejects('permission-denied'));
});
test('担当解除・無効化が resolveCaller と TX の間に交差しても通さない', async () => {
  await assert.rejects(create('devA', {}, { deps: { db: racing('projects/p1', { memberUids: ['off'] }) } }), rejects('permission-denied'));
  await seed();
  await assert.rejects(create('devA', {}, { deps: { db: racing('accounts/devA', { status: 'disabled' }) } }), rejects('permission-denied'));
  assert.deepEqual(await pins(), []);
});

test('create: 文書・集計・記録・回数がそろう。uid・名前・メールが文書に無い。記録に本文・座標が無い', async () => {
  const out = await create('devA', { variant: 'minimal', pageKey: 'a-contact', device: 'tablet', x: 100, y: 2000, text: `  ${CANARY}\r\n二行目  ` });
  assert.equal(out.pinNo, 1);
  assert.equal(out.replayed, false);
  assert.match(out.pinId, /^[A-Za-z0-9]{20}$/);
  const pin = await get(`projects/p1/designPins/${out.pinId}`);
  assert.equal(pin.text, `${CANARY}\n二行目`, 'trim・CRLF→LF');
  assert.deepEqual(
    { r: pin.revision, v: pin.variant, k: pin.pageKey, s: pin.screen, l: pin.pageLabel, d: pin.device, x: pin.x, y: pin.y, e: pin.editSeq, res: pin.resolved, ts: pin.textSide },
    { r: 1, v: 'minimal', k: 'a-contact', s: 2, l: 'お問い合わせ', d: 'tablet', x: 100, y: 2000, e: 1, res: false, ts: 'afro' },
  );
  assert.equal(pin.createdAt.toMillis(), T);
  const flat = JSON.stringify(pin);
  for (const w of ['devA', '名前devA', 'x.example', 'uid', 'email', 'byUid']) assert.ok(!flat.includes(w), `文書に ${w} が無い`);
  assert.deepEqual(await rev(), { ...(await rev()), schemaVersion: 1, revision: 1, nextPinNo: 2, activeCount: 1, byKey: { 'minimal|tablet|2': 1 }, deletedCount: 0, deletedBy: { afro: 0, client: 0 }, createdTotal: 1 });
  const evs = await events();
  assert.equal(evs.length, 1);
  assert.match(evs[0].id, /^c-[0-9a-f]{32}$/);
  assert.equal(evs[0].kind, 'created');
  assert.equal(evs[0].byUid, 'devA');
  assert.equal(evs[0].side, 'afro');
  assert.equal(evs[0].pinSide, 'afro');
  assert.equal(evs[0].status, 'requested');
  const ef = JSON.stringify(evs[0]);
  assert.ok(!ef.includes(CANARY) && !('x' in evs[0]) && !('y' in evs[0]) && !('text' in evs[0]) && !('pageLabel' in evs[0]), '記録に本文・座標が無い');
  assert.deepEqual(await get('projects/p1/designPinRate/current').then((r) => ({ day: r.day, dayCount: r.dayCount, users: r.users })), { day: jstDayOf(T), dayCount: 1, users: { devA: { m: Math.floor(T / 60000), n: 1 } } });
  const logs = JSON.stringify(log.logs);
  assert.ok(!logs.includes(CANARY) && !logs.includes('a-contact'), 'ログに本文・pageKey が無い');
  assert.deepEqual(Object.keys(log.logs.at(-1)[2]).sort(), ['durationMs', 'event', 'op', 'pinId', 'projectId', 'revision', 'side', 'status', 'uid']);
});
test('create: top は screen 0・pageLabel 空。pinNo は版ごとに連番', async () => {
  const a = await create('adm');
  const b = await create('cli');
  assert.deepEqual([a.pinNo, b.pinNo], [1, 2]);
  const pin = await get(`projects/p1/designPins/${a.pinId}`);
  assert.equal(pin.screen, 0);
  assert.equal(pin.pageLabel, '');
});
test('create 冪等: 同じ requestId は同じ pinId（replayed・warn ログ）。別ユーザーの同じ requestId は別のピン。削除後も同じ pinId を返す', async () => {
  const o = { requestId: rid(900) };
  const a = await create('devA', o);
  const b = await create('devA', o);
  assert.deepEqual([b.pinId, b.pinNo, b.replayed], [a.pinId, a.pinNo, true]);
  assert.equal((await pins()).length, 1);
  assert.equal((await rev()).createdTotal, 1);
  assert.equal((await rate()).dayCount, 1, '再送は回数に数えない');
  assert.ok(log.logs.some(([lv, m, f]) => lv === 'warn' && m === 'design.pin' && f.status === 'replayed'), '握り潰しは warn');
  const c = await create('adm', o);
  assert.notEqual(c.pinId, a.pinId);
  assert.equal(c.replayed, false);
  await call('devA', { op: 'delete', pinId: a.pinId });
  assert.equal((await create('devA', o)).pinId, a.pinId);
  assert.equal((await pins()).length, 1);
});
test('create 冪等: 同じ requestId で別の場所 → already-exists（書かない）', async () => {
  await create('devA', { requestId: rid(901) });
  await assert.rejects(create('devA', { requestId: rid(901), device: 'phone' }), rejects('already-exists'));
  assert.equal((await create('devA', { requestId: rid(901), x: 11 })).replayed, true, '座標・本文の違いは再送として扱う');
});
test('冪等キーは世代: 新しい requestId なら新しいピン（積み直すたびに鍵が変わる）', async () => {
  const keys = new Set();
  for (let i = 0; i < 3; i++) await create('devA');
  for (const e of await events()) keys.add(e.id);
  assert.equal(keys.size, 3);
});

test('入力の形（DB を読まない）: 未知キー・偽申告・範囲・本文・pinId', async () => {
  const bad = [
    [{ side: 'afro' }, 'unknown_key'], [{ byUid: 'x' }, 'unknown_key'], [{ pinNo: 5 }, 'unknown_key'], [{ editSeq: 1 }, 'unknown_key'], [{ createdAt: 1 }, 'unknown_key'],
    [{ x: -1 }, 'range'], [{ x: 1280 }, 'range'], [{ y: 20001 }, 'range'], [{ x: 1.5 }, 'shape'], [{ x: '10' }, 'shape'],
    [{ device: 'phone', x: 390 }, 'range'], [{ text: '' }, 'empty'], [{ text: ' \n ' }, 'empty'], [{ text: 'a'.repeat(501) }, 'too-long'],
    [{ text: Array(21).fill('a').join('\n') }, 'too-many-lines'], [{ text: 'a‮b' }, 'invalid'], [{ text: 'a​b' }, 'invalid'], [{ text: 5 }, 'shape'],
    [{ pageKey: 'a.b' }, 'shape'], [{ pageKey: '__name__' }, 'shape'], [{ pageKey: 'a/b' }, 'shape'], [{ variant: 'x' }, 'shape'], [{ device: 'tv' }, 'shape'],
    [{ requestId: 'not-uuid' }, 'shape'], [{ revision: 0 }, 'shape'], [{ revision: 1.5 }, 'shape'],
  ];
  for (const [o, code] of bad) {
    await assert.rejects(create('devA', o), (e) => { rejects('invalid-argument')(e); assert.equal(e.details.code, code, JSON.stringify(o)); assert.ok(!JSON.stringify(e.details).includes('CANARY'), 'details に値なし'); return true; });
  }
  assert.ok(Array.from('a'.repeat(500)).length === 500);
  await create('devA', { text: 'あ'.repeat(500) });
  await create('devA', { text: Array(20).fill('a').join('\n') });
  for (const data of [{ op: 'nope' }, {}, { op: 'edit', pinId: 'a/b', baseEditSeq: 1, text: 'x' }, { op: 'edit', pinId: 'a'.repeat(20), baseEditSeq: -1, text: 'x' },
    { op: 'resolve', pinId: 'a'.repeat(20), resolved: 'yes' }, { op: 'delete', pinId: '..' }, { op: 'delete', pinId: 'a'.repeat(20), extra: 1 }]) {
    await assert.rejects(call('devA', data), rejects('invalid-argument'), JSON.stringify(data));
  }
  assert.equal((await pins()).length, 2, '拒否は何も書かない');
  assert.throws(() => parseDesignPin(null), rejects('invalid-argument'));
});
test('未ログインは unauthenticated', async () => {
  await assert.rejects(create(null), rejects('unauthenticated'));
});
test('版: offered 外の案・版に無いページ → invalid-argument。screen は版から決まる', async () => {
  await assert.rejects(create('devA', { variant: 'premium' }), (e) => { rejects('invalid-argument')(e); assert.equal(e.details.code, 'not_offered'); return true; });
  await assert.rejects(create('devA', { pageKey: 'a-other' }), (e) => { rejects('invalid-argument')(e); assert.equal(e.details.code, 'not_in_version'); return true; });
  await assert.rejects(create('devA', { variant: 'creative', pageKey: 'a-contact' }), (e) => { assert.equal(e.details.code, 'not_in_version'); return true; });
  assert.deepEqual(await pins(), []);
  const ok = await create('devA', { variant: 'creative', pageKey: 'a-shop' });
  assert.equal((await get(`projects/p1/designPins/${ok.pinId}`)).screen, 1);
});

test('状態: none・draft・archived・版違い', async () => {
  await db.doc('projects/p1').update({ design: null });
  await assert.rejects(create('devA'), rejects('failed-precondition', { reason: 'state' }));
  for (const design of [{ status: 'draft', revision: 1 }, { status: 'requested' }, { status: 'requested', revision: 0 }, { status: 'bogus', revision: 1 }]) {
    await setDesign(design);
    await assert.rejects(create('cli'), rejects('failed-precondition', { reason: 'state' }), JSON.stringify(design));
  }
  await setDesign({ status: 'requested', revision: 2 });
  await assert.rejects(create('devA', { revision: 1 }), rejects('failed-precondition', { reason: 'version-changed' }));
  await assert.rejects(create('devA', { revision: 3 }), rejects('failed-precondition', { reason: 'version-changed' }));
  await db.doc('projects/p1').update({ archived: true, design: { status: 'requested', revision: 1 } });
  await assert.rejects(create('adm'), rejects('failed-precondition', { reason: 'archived' }));
  await assert.rejects(create('cli'), rejects('failed-precondition', { reason: 'archived' }));
  assert.deepEqual(await pins(), []);
});
test('approved でもお客様・スタッフが全 op できる。要約・版・承認の文書が変わらない', async () => {
  await setDesign({ status: 'approved', revision: 1, approvedRevision: 1, selected: 'minimal' });
  const before = JSON.stringify([await get('projects/p1'), await get('projects/p1/designVersions/r1'), await ids('projects/p1/approvals')]);
  const a = await create('cli');
  await call('adm', { op: 'edit', pinId: a.pinId, baseEditSeq: 1, text: '直した' });
  await call('cli', { op: 'resolve', pinId: a.pinId, resolved: true });
  await call('devA', { op: 'delete', pinId: a.pinId });
  const after = JSON.stringify([await get('projects/p1'), await get('projects/p1/designVersions/r1'), await ids('projects/p1/approvals')]);
  assert.equal(after, before);
});

test('edit: baseEditSeq 不一致は aborted{conflict}。同じ本文は no-op。editSeq・textSide・記録が進む', async () => {
  const a = await create('devA');
  const path = `projects/p1/designPins/${a.pinId}`;
  await assert.rejects(call('cli', { op: 'edit', pinId: a.pinId, baseEditSeq: 0, text: 'x' }), rejects('aborted', { reason: 'conflict' }));
  await assert.rejects(call('cli', { op: 'edit', pinId: a.pinId, baseEditSeq: 2, text: 'x' }), rejects('aborted', { reason: 'conflict' }));
  const before = (await rate()).dayCount;
  assert.deepEqual(await call('cli', { op: 'edit', pinId: a.pinId, baseEditSeq: 1, text: ' ここを直す ' }), { editSeq: 1 });
  assert.equal((await rate()).dayCount, before, 'no-op は数えない');
  clock = T + 5000;
  assert.deepEqual(await call('cli', { op: 'edit', pinId: a.pinId, baseEditSeq: 1, text: '新しい本文' }), { editSeq: 2 });
  const pin = await get(path);
  assert.deepEqual([pin.text, pin.editSeq, pin.textSide, pin.side, pin.textAt.toMillis(), pin.createdAt.toMillis()], ['新しい本文', 2, 'client', 'afro', T + 5000, T]);
  const e = (await events()).find((x) => x.id === `e-${a.pinId}-2`);
  assert.ok(e);
  assert.deepEqual([e.kind, e.side, e.pinSide, e.editSeq], ['edited', 'client', 'afro', 2]);
  assert.ok(!('text' in e));
  await assert.rejects(call('cli', { op: 'edit', pinId: a.pinId, baseEditSeq: 1, text: '遅れた編集' }), rejects('aborted', { reason: 'conflict' }));
});
test('resolve: 目標の値（同時に押しても反転しない）。解決は editSeq を増やさない。記録は自動 ID', async () => {
  const a = await create('devA');
  assert.deepEqual(await call('cli', { op: 'resolve', pinId: a.pinId, resolved: true }), { resolved: true, changed: true });
  assert.deepEqual(await call('adm', { op: 'resolve', pinId: a.pinId, resolved: true }), { resolved: true, changed: false });
  const pin = await get(`projects/p1/designPins/${a.pinId}`);
  assert.deepEqual([pin.resolved, pin.resolvedSide, pin.editSeq, pin.textSide], [true, 'client', 1, 'afro']);
  assert.deepEqual(await call('adm', { op: 'resolve', pinId: a.pinId, resolved: false }), { resolved: false, changed: true });
  const kinds = (await events()).map((e) => e.kind).sort();
  assert.deepEqual(kinds, ['created', 'resolved', 'unresolved']);
  assert.equal((await rate()).dayCount, 3, 'create + 2 つの変更だけ（no-op は数えない）');
});
test('delete: Hard delete・集計・deletedBy（操作者の側）・記録に本文なし。2 回目は not-found', async () => {
  const a = await create('adm', { pageKey: 'a-shop', text: CANARY });
  const b = await create('adm', { pageKey: 'a-shop' });
  assert.deepEqual(await call('cli', { op: 'delete', pinId: a.pinId }), { deleted: true });
  assert.deepEqual(await pins(), [b.pinId]);
  const r = await rev();
  assert.deepEqual([r.activeCount, r.byKey, r.deletedCount, r.deletedBy, r.createdTotal, r.nextPinNo], [1, { 'minimal|pc|1': 1 }, 1, { afro: 0, client: 1 }, 2, 3]);
  const e = (await events()).find((x) => x.id === `d-${a.pinId}`);
  assert.deepEqual([e.kind, e.side, e.pinSide, e.pinNo], ['deleted', 'client', 'afro', 1]);
  for (const c of ['designPins', 'designPinRevs', 'designPinEvents', 'designPinRate']) {
    const all = JSON.stringify((await db.collection(`projects/p1/${c}`).get()).docs.map((d) => d.data()));
    assert.ok(!all.includes(CANARY), `${c} に本文が残らない`);
  }
  await assert.rejects(call('cli', { op: 'delete', pinId: a.pinId }), rejects('not-found'));
  await call('adm', { op: 'delete', pinId: b.pinId });
  assert.deepEqual((await rev()).byKey, {}, '0 のキーは持たない');
  assert.equal((await rev()).activeCount, 0);
  assert.equal((await create('adm')).pinNo, 3, '番号は再利用しない');
});
test('not-found は同じ形: 他案件の pinId・存在しない・削除済み。前の版のピンは version-changed', async () => {
  await db.doc('projects/p2').set({ schemaVersion: 1, memberUids: ['devA'], archived: false, design: { status: 'requested', revision: 1 } });
  await db.doc('projects/p2/designPins/' + 'b'.repeat(20)).set({ schemaVersion: 1, revision: 1 });
  const seen = [];
  for (const pinId of ['b'.repeat(20), 'c'.repeat(20)]) {
    for (const op of [{ op: 'edit', baseEditSeq: 1, text: 'x' }, { op: 'resolve', resolved: true }, { op: 'delete' }]) {
      await assert.rejects(call('devA', { ...op, pinId }), (e) => { seen.push([e.code, JSON.stringify(e.details ?? null), e.message]); return e.code === 'not-found'; });
    }
  }
  assert.equal(new Set(seen.map((s) => s.join('|'))).size, 1, 'code・details・message が一致');
  assert.ok(await db.doc('projects/p2/designPins/' + 'b'.repeat(20)).get().then((s) => s.exists), '他案件は変わらない');
  const a = await create('devA');
  await setDesign({ status: 'requested', revision: 2 });
  for (const op of [{ op: 'edit', baseEditSeq: 1, text: 'x' }, { op: 'resolve', resolved: true }, { op: 'delete' }]) {
    await assert.rejects(call('devA', { ...op, pinId: a.pinId }), rejects('failed-precondition', { reason: 'version-changed' }));
  }
  assert.deepEqual(await pins(), [a.pinId], '前の版のピンは変わらない');
});

test('上限: 版 200 件・(案・端末・画面) 50 件・累計 1,000 → resource-exhausted。何も書かれない', async () => {
  const seedRev = (o) => db.doc('projects/p1/designPinRevs/r1').set({ schemaVersion: 1, revision: 1, nextPinNo: 10, activeCount: 0, byKey: {}, deletedCount: 0, deletedBy: { afro: 0, client: 0 }, createdTotal: 0, updatedAt: new Date(T), ...o });
  await seedRev({ activeCount: 200, byKey: { 'minimal|pc|0': 50 } });
  await assert.rejects(create('devA', { device: 'phone' }), rejects('resource-exhausted', { reason: 'pin-limit' }));
  await seedRev({ activeCount: 50, byKey: { 'minimal|pc|0': 50 } });
  await assert.rejects(create('devA'), rejects('resource-exhausted', { reason: 'pin-limit-key' }));
  await create('devA', { device: 'tablet', x: 1 });
  await seedRev({ createdTotal: 1000 });
  await assert.rejects(create('devA'), rejects('resource-exhausted', { reason: 'pin-limit' }));
  assert.equal((await pins()).length, 1);
  assert.equal((await rate()).dayCount, 1, '拒否は回数に数えない');
});
test('回数: 1 人 30 回/分（31 回目が拒否・次の分で戻る・他の人は別枠）と 案件 600 回/日。作成→削除の繰り返しも数える', async () => {
  const a = await create('devA');
  for (let i = 0; i < 14; i++) {
    const p = await create('devA'); // 作成と削除で 2 回ずつ
    await call('devA', { op: 'delete', pinId: p.pinId });
  }
  assert.equal((await rate()).users.devA.n, 29);
  await call('devA', { op: 'edit', pinId: a.pinId, baseEditSeq: 1, text: '30 回目' });
  await assert.rejects(call('devA', { op: 'edit', pinId: a.pinId, baseEditSeq: 2, text: '31 回目' }), rejects('resource-exhausted', { reason: 'rate' }));
  await assert.rejects(call('devA', { op: 'resolve', pinId: a.pinId, resolved: true }), rejects('resource-exhausted', { reason: 'rate' }));
  assert.equal((await get(`projects/p1/designPins/${a.pinId}`)).editSeq, 2, '拒否は書かない');
  await call('cli', { op: 'resolve', pinId: a.pinId, resolved: true });
  assert.deepEqual(Object.keys((await rate()).users).sort(), ['cli', 'devA']);
  clock = T + 60_000;
  await call('devA', { op: 'edit', pinId: a.pinId, baseEditSeq: 2, text: '次の分' });
  assert.deepEqual(Object.keys((await rate()).users), ['devA'], '今の分以外の項目を落とす');
  await db.doc('projects/p1/designPinRate/current').set({ schemaVersion: 1, day: jstDayOf(clock), dayCount: 600, users: {}, updatedAt: new Date(clock) });
  await assert.rejects(call('adm', { op: 'resolve', pinId: a.pinId, resolved: false }), rejects('resource-exhausted', { reason: 'rate' }));
  clock += 24 * 3600_000;
  assert.equal((await call('adm', { op: 'resolve', pinId: a.pinId, resolved: false })).changed, true, '翌日は戻る');
  assert.equal((await rate()).dayCount, 1);
});

test('同時 20 操作（スタッフとお客様）: 集計・回数・記録が実在と一致し、失敗は明示的なエラーだけ（internal 0）', async () => {
  const seedPins = [];
  for (let i = 0; i < 3; i++) seedPins.push((await create(i % 2 ? 'cli' : 'adm', { pageKey: i === 2 ? 'a-shop' : 'top' })).pinId);
  const okBefore = (await events()).length;
  const rateBefore = (await rate()).dayCount;
  const ops = [];
  for (let i = 0; i < 8; i++) ops.push(call(i % 2 ? 'cli' : 'adm', { op: 'create', requestId: rid(500 + i), revision: 1, variant: 'minimal', pageKey: i % 3 === 0 ? 'top' : 'a-shop', device: 'pc', x: i, y: i, text: `c${i}` }));
  for (let i = 0; i < 4; i++) ops.push(call(i % 2 ? 'cli' : 'adm', { op: 'edit', pinId: seedPins[0], baseEditSeq: 1, text: `e${i}` }));
  for (let i = 0; i < 4; i++) ops.push(call(i % 2 ? 'cli' : 'adm', { op: 'resolve', pinId: seedPins[1], resolved: i % 2 === 0 }));
  for (let i = 0; i < 4; i++) ops.push(call(i % 2 ? 'cli' : 'adm', { op: 'delete', pinId: seedPins[2] }));
  const res = await Promise.allSettled(ops);
  const failed = res.filter((r) => r.status === 'rejected').map((r) => r.reason);
  const allowed = new Set(['aborted', 'not-found', 'resource-exhausted', 'failed-precondition']);
  assert.deepEqual(failed.filter((e) => !allowed.has(e.code) || e.code === 'internal'), [], '明示的なエラーだけ');
  for (const e of failed.filter((x) => x.code === 'aborted')) assert.equal(e.details?.reason, 'conflict');
  const okCount = res.length - failed.length;
  const docs = (await db.collection('projects/p1/designPins').get()).docs.map((d) => d.data());
  const r = await rev();
  assert.equal(r.activeCount, docs.length, 'activeCount');
  const counted = {};
  for (const d of docs) { const k = `${d.variant}|${d.device}|${d.screen}`; counted[k] = (counted[k] ?? 0) + 1; }
  assert.deepEqual(r.byKey, counted, 'byKey');
  assert.equal((await rate()).dayCount - rateBefore, (await events()).length - okBefore, '回数 = 記録 = 成功した書き込み');
  assert.ok(okCount >= 1);
});
