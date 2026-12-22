import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bumpPermGeneration, readPermGen, channelName, parseChannel, assertSubscribableGeneration, bumpOp } from '../src/platform/permgen.ts';
import { runTx } from '../src/platform/tx.ts';
import { ApiError } from '../src/platform/errors.ts';
import { FakeDb } from './helpers/fakeDb.ts';

test('generation starts at 0, each bump +1, per project', async () => {
  const db = new FakeDb();
  assert.equal(await readPermGen(db, 'org-a', 'p1'), 0);
  await bumpPermGeneration(db, [{ orgId: 'org-a', projectId: 'p1' }], 1);
  await bumpPermGeneration(db, [{ orgId: 'org-a', projectId: 'p1' }, { orgId: 'org-a', projectId: 'p2' }], 2);
  assert.equal(await readPermGen(db, 'org-a', 'p1'), 2);
  assert.equal(await readPermGen(db, 'org-a', 'p2'), 1);
  const op = bumpOp('org-a', 'p1', 0);
  assert.ok(op.op === 'Update' && op.key.PK === 'T#org-a#P#p1' && op.key.SK === 'PERMGEN');
});
test('bumping many projects chunks to <=100 ops per Tx; duplicates collapse', async () => {
  const db = new FakeDb();
  const targets = Array.from({ length: 250 }, (_, i) => ({ orgId: 'org-a', projectId: `p${i}` }));
  await bumpPermGeneration(db, [...targets, ...targets], 1);
  assert.equal(db.txCount, 3);
  assert.equal(await readPermGen(db, 'org-a', 'p249'), 1);
});
test('bump can ride in the same Tx as the revocation (atomic)', async () => {
  const db = new FakeDb();
  await runTx(db, [{ op: 'Put', table: 'main', item: { PK: 'T#org-a#MEMBERS', SK: 'MEMBER#u1', status: 'disabled' }, label: 'revoke' }, bumpOp('org-a', 'p1', 1)]);
  assert.equal(await readPermGen(db, 'org-a', 'p1'), 1);
});
test('channel names carry the generation; parse is strict', () => {
  assert.equal(channelName('internal', 'p1', 3), '/internal/p1/3');
  assert.deepEqual(parseChannel('/customer/p1/12'), { audience: 'customer', projectId: 'p1', generation: 12 });
  for (const bad of ['/other/p1/1', '/internal/p1', '/internal/p1/-1', '/internal/p1/1/x', '/internal/p#1/1', 'internal/p1/1']) assert.equal(parseChannel(bad), null);
  assert.throws(() => channelName('internal', 'p/1', 1), ApiError);
});
test('subscribe only when claimed generation == current (old and look-ahead both refused)', async () => {
  const db = new FakeDb();
  await bumpPermGeneration(db, [{ orgId: 'org-a', projectId: 'p1' }], 1);
  await assertSubscribableGeneration(db, 'org-a', '/internal/p1/1');
  await assert.rejects(() => assertSubscribableGeneration(db, 'org-a', '/internal/p1/0'), (e) => e instanceof ApiError && e.status === 403);
  await assert.rejects(() => assertSubscribableGeneration(db, 'org-a', '/internal/p1/2'), ApiError);
  await assert.rejects(() => assertSubscribableGeneration(db, 'org-a', 'garbage'), ApiError);
});
