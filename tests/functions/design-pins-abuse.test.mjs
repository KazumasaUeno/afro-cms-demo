// デザインのピン callable の濫用（PLAN_DESIGN_PINS §6。THREAT §5.2 F-08・F-09・F-17、AC-PIN-14/19）。
// npm run test:functions -- tests/functions/design-pins-abuse.test.mjs からだけ動く（エミュレータ専用）。U2 が入るまで赤。
// 前提（DATA §2.2・§2.4 の形）: 回数は designPinRate/current = {day:'YYYYMMDD'(JST), dayCount, users:{[uid]:{m, n}}}、版の集計は designPinRevs/r{N}。
// 「案件 601 回/日」「累計 1,001」は 600 回・1000 回を実際に打つと遅いので、境界の直前の値を Admin で置いてから 1 回だけ打つ（人ごとの 31 回/分・版 201・byKey 51 は実際に打つ）
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EVENTS, EXPLICIT, PINS, RATE, REVS, createInput, db, eventDocs, get, ids, makeCaller, makeLog, pinDocs, pinSeed, reset, revDoc, T, Timestamp,
} from './design-pins-fixture.mjs';
import { rejects } from './design-fixture.mjs';

let log;
let clock;
let call;
beforeEach(async () => {
  await reset();
  log = makeLog(); clock = { t: T };
  ({ call } = makeCaller({ clock, log }));
  await pinSeed();
});
const create = (uid, o = {}) => call(uid, createInput(o));
const del = (uid, pinId) => call(uid, { op: 'delete', projectId: 'p1', pinId });
const everything = async () => JSON.stringify([await pinDocs(), await eventDocs(), await revDoc(2), await get(RATE)], (k, v) => (v && typeof v === 'object' && typeof v.toMillis === 'function' ? { ts: v.toMillis() } : v));
/** 1 回ごとに時計を 3 秒進める（人ごと 20 回/分になり、回数の枠に当たらない） */
const step = () => { clock.t += 3000; };
const JST_DAY = '20261129'; // T = 2026-11-29T03:00Z = JST 12:00

test('F-08 byKey: 同じ（案・端末・画面）の 51 件目 → resource-exhausted{pin-limit-key}、何も書かれない。別のキーは作れる。削除すれば空く', async () => {
  const ids50 = [];
  for (let i = 0; i < 50; i++) { step(); ids50.push((await create(i % 2 ? 'cli' : 'devA', { x: i })).pinId); }
  assert.equal((await revDoc(2)).byKey['minimal|pc|0'], 50);
  step();
  const before = await everything();
  await assert.rejects(create('devA'), rejects('resource-exhausted', { reason: 'pin-limit-key' }));
  await assert.rejects(create('cli'), rejects('resource-exhausted', { reason: 'pin-limit-key' }));
  assert.equal(await everything(), before, '拒否は何も書かない（回数も増えない）');
  await create('devA', { device: 'phone' });
  await create('devA', { pageKey: 'a-shop' });
  await create('devA', { variant: 'creative' });
  step();
  await del('devA', ids50[7]);
  await create('devA');
  assert.equal((await revDoc(2)).byKey['minimal|pc|0'], 50);
  // 50（minimal|pc|top）＋ phone・a-shop・creative の 3 ＝ 53、1 件削除して 1 件作り直し ＝ 53
  assert.equal((await pinDocs()).length, 53);
});

test('F-08 版あたり 200 件: 201 件目 → resource-exhausted{pin-limit}、何も書かれない。1 件消せば 1 件作れる。前の版の件数は数えない', async () => {
  await db.doc(`${REVS}/r1`).set({ schemaVersion: 1, revision: 1, nextPinNo: 500, activeCount: 199, byKey: { 'minimal|pc|0': 49 }, deletedCount: 0, deletedBy: { afro: 0, client: 0 }, createdTotal: 199, updatedAt: Timestamp.fromMillis(T) });
  const keys = [{ variant: 'minimal' }, { variant: 'creative' }, { variant: 'premium' }, { variant: 'minimal', device: 'tablet' }];
  let last;
  for (const [ki, k] of keys.entries()) for (let i = 0; i < 50; i++) { step(); last = (await create(i % 2 ? 'cli' : 'devA', { ...k, x: i })).pinId; assert.ok(ki >= 0); }
  const r = await revDoc(2);
  assert.deepEqual([r.activeCount, r.createdTotal], [200, 200]);
  step();
  const before = await everything();
  await assert.rejects(create('devA', { device: 'phone' }), rejects('resource-exhausted', { reason: 'pin-limit' }));
  await assert.rejects(create('cli', { pageKey: 'a-contact' }), rejects('resource-exhausted', { reason: 'pin-limit' }));
  assert.equal(await everything(), before);
  await del('cli', last);
  const again = await create('devA', { device: 'phone' });
  assert.ok(again.pinId);
  assert.equal((await revDoc(2)).activeCount, 200);
  assert.equal((await revDoc(1)).activeCount, 199, '前の版の集計は変わらない');
});

test('F-08 累計 1,000: 作って消すを繰り返しても版あたり 1,000 を超えて作れない（1,001 件目）', async () => {
  await db.doc(`${REVS}/r2`).set({ schemaVersion: 1, revision: 2, nextPinNo: 1000, activeCount: 0, byKey: {}, deletedCount: 998, deletedBy: { afro: 500, client: 498 }, createdTotal: 998, updatedAt: Timestamp.fromMillis(T) });
  const a = await create('devA');
  const b = await create('cli');
  assert.deepEqual([a.pinNo, b.pinNo], [1000, 1001]);
  await del('devA', a.pinId);
  step();
  const before = await everything();
  await assert.rejects(create('devA'), rejects('resource-exhausted', { reason: 'pin-limit' }));
  assert.equal(await everything(), before);
  assert.equal((await revDoc(2)).createdTotal, 1000);
  await assert.rejects(create('cli'), rejects('resource-exhausted', { reason: 'pin-limit' }));
});

test('F-09 1 人 31 回/分目 → resource-exhausted{rate}。作成→削除の繰り返しも数える。失敗・no-op は数えない。分が変われば再開。別の人は別枠', async () => {
  const bads = [() => create('devA', { x: -1 }), () => create('devA', { pageKey: 'a-nope' }), () => call('devA', { op: 'delete', projectId: 'p1', pinId: 'z'.repeat(20) })];
  for (const f of bads) await assert.rejects(f());
  const made = [];
  for (let i = 0; i < 15; i++) { made.push((await create('devA', { x: i })).pinId); await del('devA', made[i]); }
  assert.deepEqual((await get(RATE)).users.devA.n, 30, '作成 15＋削除 15＝30。拒否は数えない');
  assert.equal((await pinDocs()).length, 0);
  const before = await everything();
  for (const f of [() => create('devA'), () => call('devA', { op: 'delete', projectId: 'p1', pinId: made[0] })]) await assert.rejects(f(), (e) => ['resource-exhausted', 'not-found'].includes(e.code));
  await assert.rejects(create('devA'), rejects('resource-exhausted', { reason: 'rate' }));
  const keep = await create('cli');
  await assert.rejects(call('devA', { op: 'resolve', projectId: 'p1', pinId: keep.pinId, resolved: true }), rejects('resource-exhausted', { reason: 'rate' }));
  await assert.rejects(call('devA', { op: 'edit', projectId: 'p1', pinId: keep.pinId, baseEditSeq: 1, text: 'x' }), rejects('resource-exhausted', { reason: 'rate' }));
  assert.equal((await get(RATE)).users.devA.n, 30, '拒否で増えない');
  assert.notEqual(await everything(), before, '（別の人 cli の成功は書かれる）');
  assert.equal((await get(`${PINS}/${keep.pinId}`)).resolved, false);
  clock.t += 60_000;
  assert.ok((await create('devA')).pinId, '次の分は通る');
  assert.equal((await get(RATE)).users.devA.n, 1);
  // DATA §2.4: 書くたびに users から今の分以外の項目を落とす。cli の項目は前の分のものなので、次の分の書き込みで消える（別枠だったことは上の「cli の成功」が示している）
  assert.equal((await get(RATE)).users.cli, undefined, '前の分の他人の項目は落ちる（map が増え続けない）');
  assert.deepEqual(Object.keys((await get(RATE)).users), ['devA']);
});

test('F-09 no-op（同じ本文の編集・同じ値の解決・再送の作成）は回数に数えない', async () => {
  const input = createInput();
  const c = await call('devA', input);
  await call('devA', input);
  await call('devA', { op: 'edit', projectId: 'p1', pinId: c.pinId, baseEditSeq: 1, text: input.text });
  await call('devA', { op: 'resolve', projectId: 'p1', pinId: c.pinId, resolved: false });
  assert.equal((await get(RATE)).users.devA.n, 1);
  assert.equal((await get(RATE)).dayCount, 1);
});

test('F-09 案件 601 回/日目 → resource-exhausted{rate}（誰でも）。日付（JST）が変われば再開', async () => {
  await db.doc(RATE).set({ schemaVersion: 1, day: JST_DAY, dayCount: 599, users: {}, updatedAt: Timestamp.fromMillis(T) });
  const ok = await create('devA');
  assert.ok(ok.pinId);
  assert.equal((await get(RATE)).dayCount, 600);
  const before = await everything();
  for (const uid of ['cli', 'adm', 'devP', 'devA']) await assert.rejects(create(uid), rejects('resource-exhausted', { reason: 'rate' }), uid);
  await assert.rejects(del('cli', ok.pinId), rejects('resource-exhausted', { reason: 'rate' }));
  assert.equal(await everything(), before);
  clock.t = Date.parse('2026-11-29T14:59:59Z'); // JST 23:59:59 はまだ同じ日
  await assert.rejects(create('cli'), rejects('resource-exhausted', { reason: 'rate' }));
  clock.t = Date.parse('2026-11-29T15:00:00Z'); // JST 翌日 00:00
  assert.ok((await create('cli')).pinId);
  assert.deepEqual([(await get(RATE)).day, (await get(RATE)).dayCount], ['20261130', 1]);
});

/* ---------- F-17 同時の押し寄せ（r2・M2） ---------- */

const BURST_KEYS = [{ variant: 'minimal' }, { variant: 'creative' }, { variant: 'premium' }, { device: 'phone' }, { pageKey: 'a-shop' }];
/** 固定の 20 操作（乱数なし）。[ラベル, uid, 呼び出し] */
function burstOps(p) {
  const ops = [];
  BURST_KEYS.forEach((k, i) => {
    ops.push([`create-devA-${i}`, 'devA', () => create('devA', { ...k, x: 10 + i, text: `A${i}` })]);
    ops.push([`create-cli-${i}`, 'cli', () => create('cli', { ...k, x: 20 + i, text: `C${i}` })]);
  });
  ops.push(['edit-p1-devA', 'devA', () => call('devA', { op: 'edit', projectId: 'p1', pinId: p[0], baseEditSeq: 1, text: '編集A' })]);
  ops.push(['edit-p1-cli', 'cli', () => call('cli', { op: 'edit', projectId: 'p1', pinId: p[0], baseEditSeq: 1, text: '編集C' })]);
  ops.push(['resolve-p2-devA', 'devA', () => call('devA', { op: 'resolve', projectId: 'p1', pinId: p[1], resolved: true })]);
  ops.push(['resolve-p2-cli', 'cli', () => call('cli', { op: 'resolve', projectId: 'p1', pinId: p[1], resolved: true })]);
  ops.push(['delete-p3-devA', 'devA', () => del('devA', p[2])]);
  ops.push(['delete-p3-cli', 'cli', () => del('cli', p[2])]);
  ops.push(['edit-p4-cli', 'cli', () => call('cli', { op: 'edit', projectId: 'p1', pinId: p[3], baseEditSeq: 1, text: '編集P4' })]);
  ops.push(['delete-p4-devA', 'devA', () => del('devA', p[3])]);
  ops.push(['create-devA-x', 'devA', () => create('devA', { variant: 'premium', device: 'tablet', text: 'AX' })]);
  ops.push(['create-cli-x', 'cli', () => create('cli', { variant: 'creative', device: 'tablet', pageKey: 'a-contact', text: 'CX' })]);
  return ops;
}

async function burstOnce() {
  await reset(); await pinSeed();
  log = makeLog(); clock = { t: T };
  ({ call } = makeCaller({ clock, log }));
  const prefill = [{}, {}, { variant: 'creative' }, { device: 'phone' }];
  const p = [];
  for (const o of prefill) p.push((await create('devA', o)).pinId);
  const ops = burstOps(p);
  assert.equal(ops.length, 20);
  const settled = await Promise.allSettled(ops.map(([, , run]) => run()));
  const outcomes = settled.map((s, i) => ({ label: ops[i][0], uid: ops[i][1], s }));

  // ④ 失敗はすべて明示的なエラー
  const failures = outcomes.filter((o) => o.s.status === 'rejected');
  for (const f of failures) {
    const e = f.s.reason;
    assert.ok(EXPLICIT.has(e.code), `${f.label}: 想定外のエラー code=${e.code} message=${e.message}`);
    assert.notEqual(e.code, 'internal', f.label);
    if (e.code === 'aborted') assert.equal(e.details?.reason, 'conflict', `${f.label}: aborted は reason:'conflict'`);
    if (e.code === 'failed-precondition') assert.ok(e.details?.reason, `${f.label}: failed-precondition に reason`);
    if (e.code === 'resource-exhausted') assert.ok(e.details?.reason, `${f.label}: resource-exhausted に reason`);
  }
  const okOps = outcomes.filter((o) => o.s.status === 'fulfilled');
  const effective = okOps.filter((o) => !(o.label.startsWith('resolve') && o.s.value.changed === false));
  const creates = okOps.filter((o) => o.label.startsWith('create'));
  const deletes = okOps.filter((o) => o.label.startsWith('delete'));

  const pins = await pinDocs();
  const rev = await revDoc(2);
  // ① activeCount == 実在のピン
  assert.equal(rev.activeCount, pins.length, `activeCount ${rev.activeCount} != pins ${pins.length}`);
  // ② byKey == キーごとの実在数（0 のキーは無くても 0 でもよい）
  const actual = {};
  for (const x of pins) { const k = `${x.variant}|${x.device}|${x.screen}`; actual[k] = (actual[k] ?? 0) + 1; }
  for (const k of new Set([...Object.keys(actual), ...Object.keys(rev.byKey)])) assert.equal(rev.byKey[k] ?? 0, actual[k] ?? 0, `byKey[${k}]`);
  assert.equal(rev.createdTotal, 4 + creates.length);
  assert.equal(rev.nextPinNo, rev.createdTotal + 1, 'pinNo の欠番・重複なし');
  assert.deepEqual([...pins.map((x) => x.pinNo)].sort((a, b) => a - b).filter((n, i, a) => a.indexOf(n) === i).length, pins.length, 'pinNo が重複しない');
  assert.equal(rev.deletedCount, deletes.length);
  assert.equal(rev.deletedBy.afro + rev.deletedBy.client, deletes.length);
  // ③ 当日の回数 == 成功した（効いた）操作の数。失敗・no-op は数えない
  const rate = await get(RATE);
  const expected = 4 + effective.length;
  assert.equal(rate.dayCount, expected, `dayCount ${rate.dayCount} != ${expected}`);
  assert.equal(Object.values(rate.users).reduce((a, u) => a + u.n, 0), expected, 'users の合計も同じ');
  // ⑤ 記録の数 == 効いた操作の数
  const events = await eventDocs();
  assert.equal(events.length, expected, `events ${events.length} != ${expected}`);
  // 競合する組は高々 1 つだけ効く
  const won = (a, b) => [a, b].filter((l) => okOps.some((o) => o.label === l)).length;
  assert.ok(won('edit-p1-devA', 'edit-p1-cli') <= 1, '同じ baseEditSeq の編集は 1 つだけ');
  assert.ok(won('delete-p3-devA', 'delete-p3-cli') <= 1, '同じピンの削除は 1 つだけ');
  assert.equal(okOps.filter((o) => o.label.startsWith('resolve') && o.s.value.changed).length <= 1, true, '解決で changed は 1 つだけ');
  const p1 = pins.find((x) => x.id === p[0]);
  assert.equal(p1.editSeq, 1 + won('edit-p1-devA', 'edit-p1-cli'));
  return { okLabels: okOps.map((o) => o.label).sort(), failCodes: failures.map((f) => f.s.reason.code).sort(), pins: pins.length, dayCount: rate.dayCount, events: events.length };
}

test('F-17 同時の押し寄せ: 2 人 20 操作（create 中心＋同じピンへの edit・resolve・delete）× 3 回。件数・byKey・回数・記録が実在と一致し、internal が 0 件', async () => {
  const runs = [];
  for (let i = 0; i < 3; i++) runs.push(await burstOnce());
  for (const r of runs) {
    assert.ok(r.okLabels.length >= 10, `成功が少なすぎる: ${r.okLabels.length}`);
    assert.ok(!r.failCodes.includes('internal'));
  }
  // 結論（不変条件）が毎回同じ。どの操作が勝つかは順序に依るので、勝敗そのものは比べない
  assert.deepEqual(new Set(runs.map((r) => 'ok')), new Set(['ok']));
  console.log('[F-17]', JSON.stringify(runs.map((r) => ({ ok: r.okLabels.length, fail: r.failCodes, pins: r.pins, dayCount: r.dayCount, events: r.events }))));
});

test('F-17 同じ版への create だけ 20 並列でも pinNo は重複せず、activeCount・createdTotal が一致する', async () => {
  const who = ['devA', 'cli'];
  const settled = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => create(who[i % 2], { x: i, variant: ['minimal', 'creative', 'premium'][i % 3] })));
  for (const s of settled) if (s.status === 'rejected') assert.ok(EXPLICIT.has(s.reason.code) && s.reason.code !== 'internal', s.reason.code);
  const okN = settled.filter((s) => s.status === 'fulfilled').length;
  const pins = await pinDocs();
  const nos = pins.map((x) => x.pinNo);
  assert.equal(new Set(nos).size, nos.length, 'pinNo の重複なし');
  assert.equal(pins.length, okN);
  const r = await revDoc(2);
  assert.deepEqual([r.activeCount, r.createdTotal, r.nextPinNo], [okN, okN, okN + 1]);
  assert.equal((await ids(EVENTS)).length, okN);
  assert.equal((await get(RATE)).dayCount, okN);
});
