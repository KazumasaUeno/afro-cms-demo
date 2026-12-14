// U10: designPinsApi の写し（純粋な部分 pinDocs.ts）。文書は信用しない（形・範囲・置き場の一致）・件数・役割。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  pinAuthorKeyOf, pinCtxRevision, pinModeFor, pinReadLimit, pinRoleOf, pinStatsFromDocs, pinViewFromDoc, pinViewsFromDocs, previousRevisions, previousUpToForVersion,
} from '../../src/features/studioAi/pins/pinDocs.ts';

const ID = 'a'.repeat(32), SHA = 'c'.repeat(64);
const doc = (o = {}) => ({ schemaVersion: 1, pageKey: 'home', variant: 'minimal', device: 'pc1280', ctx: 'work', htmlSha: SHA, x: 0.5, y: 100, text: '直す', status: 'open', authorSide: 'afro', authorKey: 'k1', seq: 1, createdAt: { toMillis: () => 1000 }, ...o });

test('pinAuthorKeyOf は sha256("{pid}:{uid}")（サーバーと同じ式）', async () => {
  assert.equal(await pinAuthorKeyOf('p1', 'u1'), createHash('sha256').update('p1:u1').digest('hex'));
});

test('pinViewFromDoc: 正しい文書は写す（mine は authorKey の一致・uid は持たない）', () => {
  const v = pinViewFromDoc(ID, doc(), 'work', 'k1');
  assert.equal(v.mine, true); assert.equal(v.createdAt, 1000); assert.equal(v.text, '直す'); assert.equal('authorKey' in v, false);
  assert.equal(pinViewFromDoc(ID, doc(), 'work', 'other').mine, false);
  assert.equal(pinViewFromDoc(ID, doc(), 'work', null).mine, false);
});

test('pinViewFromDoc: I-4 置き場違い・壊れた値は出さない（null）', () => {
  const bad = [
    ['ctx 違い', doc({ ctx: 'r2' })], ['device', doc({ device: 'watch' })], ['variant', doc({ variant: 'x' })], ['x>1', doc({ x: 1.5 })], ['x NaN', doc({ x: NaN })],
    ['y=H', doc({ y: 8000 })], ['y<0', doc({ y: -1 })], ['y 小数', doc({ y: 1.5 })], ['本文の制御文字', doc({ text: 'a\u202Eb' })], ['本文空', doc({ text: '' })],
    ['501 字', doc({ text: 'あ'.repeat(501) })], ['sha', doc({ htmlSha: 'zz' })], ['status', doc({ status: 'x' })], ['side', doc({ authorSide: 'x' })], ['seq 0', doc({ seq: 0 })],
  ];
  for (const [name, d] of bad) assert.equal(pinViewFromDoc(ID, d, 'work', null), null, name);
  assert.equal(pinViewFromDoc('short', doc(), 'work', null), null);
  assert.equal(pinViewFromDoc(ID, null, 'work', null), null);
  assert.equal(pinViewFromDoc(ID, doc({ y: 7999, ctx: 'r3', device: 'pc1280' }), 'r3', null).y, 7999);
  assert.equal(pinViewFromDoc(ID, doc({ y: 13999, device: 'phone390' }), 'work', null).y, 13999);
});

test('本文は文字のまま（<img onerror> もそのまま文字列。解釈しない）', () => {
  const t = '<img src=x onerror=alert(1)>';
  assert.equal(pinViewFromDoc(ID, doc({ text: t }), 'work', null).text, t);
});

test('pinViewsFromDocs: 作成順・同時刻は id 順・出せなかった件数を返す', () => {
  const r = pinViewsFromDocs([
    { id: 'b'.repeat(32), data: doc({ createdAt: 2000 }) }, { id: ID, data: doc({ createdAt: 2000 }) }, { id: 'c'.repeat(32), data: doc({ createdAt: 500 }) }, { id: 'd'.repeat(32), data: doc({ x: 9 }) },
  ], 'work', null);
  assert.deepEqual(r.pins.map((p) => p.id[0]), ['c', 'a', 'b']); assert.equal(r.skipped, 1);
});

test('ctx・読み取り上限・前の版の範囲（新しい 10 版まで）', () => {
  assert.equal(pinCtxRevision('r12'), 12); assert.equal(pinCtxRevision('work'), null); assert.equal(pinCtxRevision('r0'), null); assert.equal(pinCtxRevision('r1x'), null);
  assert.equal(pinReadLimit('work'), 500); assert.equal(pinReadLimit('r3'), 200);
  assert.deepEqual(previousRevisions(3), [3, 2, 1]); assert.equal(previousRevisions(25).length, 10); assert.deepEqual(previousRevisions(25)[0], 25);
  assert.deepEqual(previousRevisions(null), []); assert.deepEqual(previousRevisions(0), []);
});

test('pinStatsFromDocs: 合計とページ別。負数・数でない値は数えず bad（I-5。無音で丸めない）', () => {
  const r = pinStatsFromDocs([{ id: 'home', data: { open: 2, openClient: 1 } }, { id: 'about', data: { open: 3, openClient: 0 } }, { id: 'x', data: { open: -1, openClient: 0 } }, { id: 'y', data: { open: 'a' } }]);
  assert.deepEqual(r.total, { open: 5, openClient: 1 }); assert.deepEqual(r.byPage.home, { open: 2, openClient: 1 }); assert.equal(r.bad, 2); assert.equal('x' in r.byPage, false);
});

test('pinRoleOf / pinModeFor: 協力会社は partner・お客様の mode は版の customerVisible', () => {
  assert.equal(pinRoleOf({ role: 'admin' }), 'admin'); assert.equal(pinRoleOf({ role: 'developer', affiliation: 'partner' }), 'partner');
  assert.equal(pinRoleOf({ role: 'developer', affiliation: 'internal' }), 'internal'); assert.equal(pinRoleOf({ role: 'developer' }), 'partner');
  assert.equal(pinRoleOf({ role: 'client' }), 'client'); assert.equal(pinRoleOf(null), 'none'); assert.equal(pinRoleOf({ role: 'x' }), 'none');
  assert.equal(pinModeFor('client', true), 'on'); assert.equal(pinModeFor('client', false), 'off'); assert.equal(pinModeFor('admin', false), 'on');
});

test('previousUpToForVersion: 版 N を見るとき前の版は N-1 から（今の版のピンを混ぜない）', () => {
  assert.equal(previousUpToForVersion(null), null); assert.deepEqual(previousRevisions(previousUpToForVersion(3)), [2, 1]);
  assert.ok(!previousRevisions(previousUpToForVersion(3)).includes(3)); assert.deepEqual(previousRevisions(previousUpToForVersion(1)), []);
});
