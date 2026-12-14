// デモのピン（DesignPinsPort のデモ実装）。本番と同じ pinPolicy・同じ操作。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDemoPinStore, createDemoPinsPort, demoHtmlSha, demoOpenByPage } from '../../src/features/design/demoPins.ts';
import { buildPinOpInput } from '../../src/features/studioAi/pins/pinGeometry.ts';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const H = demoHtmlSha('<p>x</p>');
const q = { ctx: 'work', pageKey: 'p1', variant: 'minimal', device: 'pc1280' };
const create = (o = {}) => ({ projectId: 'P', op: 'create', ctx: 'work', pageKey: 'p1', variant: 'minimal', device: 'pc1280', x: 0.5, y: 100, text: 'hello', requestId: 'r'.repeat(16), expectHtmlSha: H, ...o });
const S = '1'.repeat(64); let previousUpTo = 0;
const mk = (role, store, ver = { status: 'other', current: true }) => createDemoPinsPort({ store, projectId: 'P', role, versionInfo: () => ver, versionSha: () => S, previousUpTo, now: () => 1000 });

test('demoHtmlSha: hex64・決定的', () => { assert.match(H, /^[0-9a-f]{64}$/); assert.equal(H, demoHtmlSha('<p>x</p>')); assert.notEqual(H, demoHtmlSha('<p>y</p>')); });
test('作成・一覧・冪等・編集・解決・戻す・削除（baseSeq で順に）', async () => {
  const store = createDemoPinStore(mem(), 'k'); const port = mk('internal', store);
  await port.call(create()); await port.call(create());
  let [p] = await port.list(q); assert.equal((await port.list(q)).length, 1); assert.equal(p.mine, true); assert.equal(p.htmlSha, H);
  await port.call(buildPinOpInput('edit', { projectId: 'P', pin: p, text: ' new ' })); [p] = await port.list(q); assert.equal(p.text, 'new'); assert.equal(p.seq, 2);
  await port.call(buildPinOpInput('resolve', { projectId: 'P', pin: p })); [p] = await port.list(q); assert.equal(p.status, 'resolved');
  assert.deepEqual(demoOpenByPage(store), {});
  await assert.rejects(port.call(buildPinOpInput('resolve', { projectId: 'P', pin: p })), (e) => e.reason === 'conflict' || e.reason === 'state');
  await port.call(buildPinOpInput('reopen', { projectId: 'P', pin: p })); [p] = await port.list(q); assert.deepEqual(demoOpenByPage(store), { p1: 1 });
  await assert.rejects(port.call(buildPinOpInput('edit', { projectId: 'P', pin: { ...p, seq: 1 }, text: 'z' })), (e) => e.reason === 'conflict');
  await port.call(buildPinOpInput('delete', { projectId: 'P', pin: p })); assert.equal((await port.list(q)).length, 0);
});
test('保存は localStorage に残り、読み直しても同じ。権限は pinPolicy（協力会社は置けない・承認済みの版は社内も解決だけ）', async () => {
  const s = mem(); const a = createDemoPinStore(s, 'k'); await mk('admin', a).call(create());
  const b = createDemoPinStore(s, 'k'); assert.equal((await mk('admin', b).list(q)).length, 1);
  await assert.rejects(mk('partner', b).call(create({ requestId: 's'.repeat(16) })), (e) => e.reason === 'denied');
  const ver = { status: 'approved', current: true };
  const vp = mk('internal', b, ver);
  await assert.rejects(vp.call(create({ ctx: 'r1', requestId: 't'.repeat(16) })), (e) => e.reason === 'not-open');
  const other = mk('internal', b); await other.call(create({ ctx: 'r1' })).catch(() => {});
  await assert.rejects(mk('internal', createDemoPinStore(mem(), 'z')).call({ projectId: 'P', op: 'create' }), (e) => e.reason === 'invalid');
});

test('版（r1）で置いたピンは版の sha を持ち current に入る／前の版は previousUpTo から（r1 固定にしない）', async () => {
  const { splitPins } = await import('../../src/features/studioAi/pins/pinGeometry.ts');
  const store = createDemoPinStore(mem(), 'v'); const port = mk('admin', store, { status: 'requested', current: true });
  const { expectHtmlSha, ...c } = create({ ctx: 'r1' }); await port.call(c);
  const list = await port.list({ ...q, ctx: 'r1' });
  assert.equal(list[0].htmlSha, S);
  assert.equal(splitPins(list, { pageKey: 'p1', variant: 'minimal', device: 'pc1280', curSha: S }).current.length, 1);
  assert.equal((await port.listPrevious(q)).length, 0);
  previousUpTo = 1; assert.equal((await mk('admin', store).listPrevious(q)).length, 1); previousUpTo = 0;
});
