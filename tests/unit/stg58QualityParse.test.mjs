// U-A（test-first）: 品質チェック callable の入力検査と純粋ロジック。実行: npm run test:unit
// 期待するモジュール: functions/src/quality/check.ts（parseCheckQuality・handleCheckQuality）/ transition.ts（parseTransitionQuality・handleTransitionQuality）/
//   core.ts（sideOfRole・applyOps・doneCount・missingItems）
// 対応: DATA §2.2・§2.4・§3.1・§5.2、Q06〜Q14・Q16・X03
import { test } from 'node:test';
import assert from 'node:assert/strict';

const chk = () => import('../../functions/src/quality/check.ts');
const trn = () => import('../../functions/src/quality/transition.ts');
const core = () => import('../../functions/src/quality/core.ts');
const isInvalid = (e) => e.code === 'invalid-argument';
const ops = (n) => Array.from({ length: n }, (_, i) => ({ itemId: `a${i + 1}`, checked: true }));

test('Q07: checkQuality の入力（1〜200 件・itemId 文字列・checked 真偽）', async () => {
  const { parseCheckQuality } = await chk();
  assert.equal(typeof parseCheckQuality, 'function');
  const ok = parseCheckQuality({ projectId: 'p1', checklistVersion: 1, ops: ops(200) });
  assert.equal(ok.ops.length, 200);
  assert.equal(parseCheckQuality({ projectId: 'p1', checklistVersion: 1, ops: ops(1) }).checklistVersion, 1);
  assert.throws(() => parseCheckQuality({ projectId: 'p1', checklistVersion: 1, ops: ops(201) }), isInvalid, '201 件');
  assert.throws(() => parseCheckQuality({ projectId: 'p1', checklistVersion: 1, ops: [{ itemId: 5, checked: true }] }), isInvalid);
  assert.throws(() => parseCheckQuality({ projectId: 'p1', checklistVersion: 1, ops: [{ itemId: 'a1', checked: 'yes' }] }), isInvalid);
  assert.throws(() => parseCheckQuality({ projectId: 'p1', checklistVersion: 1, ops: 'x' }), isInvalid);
  assert.throws(() => parseCheckQuality({ projectId: 'p1', ops: ops(1) }), isInvalid, '版が無い');
  assert.throws(() => parseCheckQuality({ projectId: 'p1', checklistVersion: 0, ops: ops(1) }), isInvalid, '版 0');
});

test('Q08・X03: 側・uid・name・役割を偽って送れない（トップレベルも各 op も未知キーは拒否）', async () => {
  const { parseCheckQuality } = await chk();
  for (const k of ['side', 'actorRole', 'uid', 'name', 'actorUid', 'at']) {
    assert.throws(() => parseCheckQuality({ projectId: 'p1', checklistVersion: 1, ops: ops(1), [k]: 'client' }), isInvalid, `top ${k}`);
    assert.throws(() => parseCheckQuality({ projectId: 'p1', checklistVersion: 1, ops: [{ itemId: 'a1', checked: true, [k]: 'client' }] }), isInvalid, `op ${k}`);
  }
});

test('Q06・Q12: transitionQuality の入力（action・revision・complete は editSeq と checksHash、withdraw・proxyComplete は note）', async () => {
  const { parseTransitionQuality } = await trn();
  assert.equal(typeof parseTransitionQuality, 'function');
  assert.equal(parseTransitionQuality({ projectId: 'p1', action: 'submit', revision: 0 }).action, 'submit');
  assert.throws(() => parseTransitionQuality({ projectId: 'p1', action: 'submit' }), isInvalid, 'revision 無し');
  assert.throws(() => parseTransitionQuality({ projectId: 'p1', action: 'release', revision: 0 }), isInvalid, '未知 action');
  assert.throws(() => parseTransitionQuality({ projectId: 'p1', action: 'withdraw', revision: 1 }), isInvalid, 'withdraw note 無し');
  assert.equal(parseTransitionQuality({ projectId: 'p1', action: 'withdraw', revision: 1, note: '直す' }).note, '直す');
  assert.throws(() => parseTransitionQuality({ projectId: 'p1', action: 'complete', revision: 1 }), isInvalid, 'editSeq・checksHash 無し');
  assert.throws(() => parseTransitionQuality({ projectId: 'p1', action: 'complete', revision: 1, editSeq: 3 }), isInvalid, 'checksHash 無し');
  assert.equal(parseTransitionQuality({ projectId: 'p1', action: 'complete', revision: 1, editSeq: 3, checksHash: 'h' }).editSeq, 3);
  assert.throws(() => parseTransitionQuality({ projectId: 'p1', action: 'proxyComplete', revision: 1, editSeq: 3, checksHash: 'h' }), isInvalid, 'proxy は note 必須');
  assert.equal(parseTransitionQuality({ projectId: 'p1', action: 'proxyComplete', revision: 1, editSeq: 3, checksHash: 'h', note: '電話' }).action, 'proxyComplete');
});

test('X03: transitionQuality にも偽キーを受け付けない', async () => {
  const { parseTransitionQuality } = await trn();
  for (const k of ['side', 'actorRole', 'uid', 'proxy', 'status', 'done', 'acceptedAt', 'prevHash']) {
    assert.throws(() => parseTransitionQuality({ projectId: 'p1', action: 'submit', revision: 0, [k]: 'x' }), isInvalid, k);
  }
});

test('Q08: 側は役割から決まる（admin・developer＝afro、client＝client、それ以外は null）', async () => {
  const { sideOfRole } = await core();
  assert.equal(sideOfRole('admin'), 'afro');
  assert.equal(sideOfRole('developer'), 'afro');
  assert.equal(sideOfRole('client'), 'client');
  assert.equal(sideOfRole('none'), null);
  assert.equal(sideOfRole('partner'), null);
  assert.equal(sideOfRole(undefined), null);
});

test('Q07・Q16: applyOps は自分の側のキーだけ付け外しし、相手の側・他の項目を巻き込まない（元を変更しない）', async () => {
  const { applyOps } = await core();
  const at = '2026-12-09T00:00:00.000Z';
  const items = { a1: { client: { uid: 'c', at: 't0', name: 'C' } }, a2: { afro: { uid: 'd', at: 't0', name: 'D' } } };
  const frozen = JSON.stringify(items);
  const next = applyOps(items, [{ itemId: 'a1', checked: true }, { itemId: 'a3', checked: true }], { side: 'afro', uid: 'u1', name: 'U', at });
  assert.equal(JSON.stringify(items), frozen, '入力を書き換えた');
  assert.deepEqual(next.a1.client, items.a1.client, '相手の側が変わった');
  assert.deepEqual(next.a1.afro, { uid: 'u1', at, name: 'U' });
  assert.deepEqual(next.a2, items.a2, '無関係の項目が変わった');
  assert.deepEqual(next.a3, { afro: { uid: 'u1', at, name: 'U' } });
  const off = applyOps(next, [{ itemId: 'a1', checked: false }, { itemId: 'a3', checked: false }], { side: 'afro', uid: 'u1', name: 'U', at });
  assert.deepEqual(off.a1, { client: items.a1.client }, '外したら側のキーだけ消える');
  assert.equal('a3' in off, false, '両側とも無い項目は消える');
});

test('Q09・Q14: doneCount は両側済みだけ数え、missingItems は版の項目 ID を基準に未済を返す（版に無い ID は数えない）', async () => {
  const { doneCount, missingItems } = await core();
  const side = (u) => ({ uid: u, at: 't', name: u });
  const items = { a1: { afro: side('d'), client: side('c') }, a2: { afro: side('d') }, zz: { afro: side('d'), client: side('c') } };
  const ids = ['a1', 'a2', 'a3'];
  assert.equal(doneCount(items, ids), 1);
  assert.deepEqual(missingItems(items, ids).sort(), ['a2', 'a3']);
  assert.deepEqual(missingItems({ a1: items.a1 }, ['a1']), []);
});

test('NC-3: handleCheckQuality は未ログインを unauthenticated で拒否し DB に触らない', async () => {
  const { handleCheckQuality } = await chk();
  const deps = { db: { runTransaction: () => { throw new Error('DB に触った'); }, doc: () => { throw new Error('DB に触った'); } }, now: () => 0, log: { info() {}, warn() {}, error() {} } };
  await assert.rejects(() => handleCheckQuality({ auth: null, data: { projectId: 'p1', checklistVersion: 1, ops: ops(1) } }, deps), (e) => e.code === 'unauthenticated');
});

test('F4: withdraw・complete・proxyComplete の revision 0 は invalid-argument（r1 の記録 ID に読み替えない）。submit の 0 は可', async () => {
  const { parseTransitionQuality } = await trn();
  assert.equal(parseTransitionQuality({ projectId: 'p1', action: 'submit', revision: 0 }).revision, 0);
  assert.throws(() => parseTransitionQuality({ projectId: 'p1', action: 'withdraw', revision: 0, note: '理由' }), isInvalid, 'withdraw 0');
  assert.throws(() => parseTransitionQuality({ projectId: 'p1', action: 'complete', revision: 0, editSeq: 1, checksHash: 'h' }), isInvalid, 'complete 0');
  assert.throws(() => parseTransitionQuality({ projectId: 'p1', action: 'proxyComplete', revision: 0, editSeq: 1, checksHash: 'h', note: '理由' }), isInvalid, 'proxyComplete 0');
  assert.equal(parseTransitionQuality({ projectId: 'p1', action: 'withdraw', revision: 1, note: '理由' }).revision, 1);
});

test('C6: 上限 200 は共有の定数ひとつ（check.ts の MAX_OPS は QUALITY_OPS_MAX）', async () => {
  const { MAX_OPS } = await chk();
  const { QUALITY_OPS_MAX } = await import('../../src/shared/quality/registry.ts');
  assert.equal(QUALITY_OPS_MAX, 200);
  assert.equal(MAX_OPS, QUALITY_OPS_MAX);
});

test('LOW-2: 対象外の理由は LRM・RLM・ALM・行／段落区切りを拒否する（他の理由 note は変えない）', async () => {
  const { parseSetQualityNa } = await import('../../functions/src/quality/na.ts');
  const base = { projectId: 'p1', checklistVersion: 1, itemIds: ['a1'], na: true };
  assert.equal(parseSetQualityNa({ ...base, note: '不要な機能' }).note, '不要な機能');
  for (const ch of ['\u200E', '\u200F', '\u061C', '\u2028', '\u2029']) assert.throws(() => parseSetQualityNa({ ...base, note: `a${ch}b` }), isInvalid, ch.charCodeAt(0).toString(16));
});
