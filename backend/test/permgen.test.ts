import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bumpPermGeneration, readPermGen, channelName, parseChannel, assertSubscribableGeneration, bumpOp, assertSingleOrg } from '../src/platform/permgen.ts';
import { runTx } from '../src/platform/tx.ts';
import { ApiError } from '../src/platform/errors.ts';
import { FakeDb } from './helpers/fakeDb.ts';

test('generation starts at 0, each bump +1, per project', async () => {
  const db = new FakeDb();
  assert.equal(await readPermGen(db, 'org-a', 'p1'), 0);
  await bumpPermGeneration(() => db, [{ orgId: 'org-a', projectId: 'p1' }], 1);
  await bumpPermGeneration(() => db, [{ orgId: 'org-a', projectId: 'p1' }, { orgId: 'org-a', projectId: 'p2' }], 2);
  assert.equal(await readPermGen(db, 'org-a', 'p1'), 2);
  assert.equal(await readPermGen(db, 'org-a', 'p2'), 1);
  const op = bumpOp('org-a', 'p1', 0);
  assert.ok(op.op === 'Update' && op.key.PK === 'T#org-a#P#p1' && op.key.SK === 'PERMGEN');
});
test('bumping many projects chunks to <=100 ops per Tx; duplicates collapse', async () => {
  const db = new FakeDb();
  const targets = Array.from({ length: 250 }, (_, i) => ({ orgId: 'org-a', projectId: `p${i}` }));
  await bumpPermGeneration(() => db, [...targets, ...targets], 1);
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
  await bumpPermGeneration(() => db, [{ orgId: 'org-a', projectId: 'p1' }], 1);
  await assertSubscribableGeneration(db, { projectOrgId: 'org-a', channel: '/internal/p1/1', caller: 'staff' });
  await assert.rejects(() => assertSubscribableGeneration(db, { projectOrgId: 'org-a', channel: '/internal/p1/0', caller: 'staff' }), (e) => e instanceof ApiError && e.status === 403);
  await assert.rejects(() => assertSubscribableGeneration(db, { projectOrgId: 'org-a', channel: '/internal/p1/2', caller: 'staff' }), ApiError);
  await assert.rejects(() => assertSubscribableGeneration(db, { projectOrgId: 'org-a', channel: 'garbage', caller: 'staff' }), ApiError);
});
test('per-org grouping: each Tx is single-org and uses that org\'s port; mixed-org Tx is refused', async () => {
  const dbs: Record<string, FakeDb> = { 'org-a': new FakeDb(), 'org-b': new FakeDb() };
  const asked: string[] = [];
  await bumpPermGeneration((o) => { asked.push(o); return dbs[o]!; }, [{ orgId: 'org-a', projectId: 'p1' }, { orgId: 'org-b', projectId: 'p2' }, { orgId: 'org-a', projectId: 'p3' }], 1);
  assert.deepEqual(asked.sort(), ['org-a', 'org-b']);
  assert.equal(dbs['org-a']!.txCount, 1); assert.equal(await readPermGen(dbs['org-b']!, 'org-b', 'p2'), 1);
  assert.throws(() => assertSingleOrg([bumpOp('org-a', 'p1', 1), bumpOp('org-b', 'p1', 1)], 'org-a'));
});
test('audience: internal channel is staff only; customer channel needs a viewer; none is refused', async () => {
  const db = new FakeDb();
  const go = (channel: string, caller: 'staff' | 'client-viewer' | 'none') => assertSubscribableGeneration(db, { projectOrgId: 'org-a', channel, caller });
  await go('/internal/p1/0', 'staff'); await go('/customer/p1/0', 'client-viewer'); await go('/customer/p1/0', 'staff');
  await assert.rejects(() => go('/internal/p1/0', 'client-viewer'), ApiError);
  await assert.rejects(() => go('/customer/p1/0', 'none'), ApiError);
});
