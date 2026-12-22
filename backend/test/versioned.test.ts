import { test } from 'node:test';
import assert from 'node:assert/strict';
import { versionedCreate, versionedUpdate, assertSchemaVersion } from '../src/platform/versioned.ts';
import type { WriteCtx } from '../src/platform/versioned.ts';
import { runTx, toDynamoExpr } from '../src/platform/tx.ts';
import { TenantKeys } from '../src/platform/keys.ts';
import { ApiError } from '../src/platform/errors.ts';
import { FakeDb } from './helpers/fakeDb.ts';

const ctx: WriteCtx = { orgId: 'org-a', credential: 'tenant', actorSub: 'u1', now: Date.UTC(2026, 11, 22) };
const key = TenantKeys.projectItem('org-a', 'p1', 'REQ');

test('create sets ver=1 + schema_version + server stamps, and refuses duplicates (ALREADY_EXISTS)', async () => {
  const db = new FakeDb();
  await runTx(db, [versionedCreate(ctx, { table: 'main', key, attrs: { title: 't' }, what: 'req' })]);
  const it = await db.get('main', key);
  assert.equal(it?.ver, 1); assert.equal(it?.schema_version, 1); assert.equal(it?.updatedBy, 'u1'); assert.equal(it?.createdAt, '2026-12-22T00:00:00.000Z');
  await assert.rejects(() => runTx(db, [versionedCreate(ctx, { table: 'main', key, attrs: { title: 't' }, what: 'req' })]), (e) => e instanceof ApiError && e.code === 'ALREADY_EXISTS');
});
test('update: stale version => 409 VERSION_CONFLICT and nothing changes', async () => {
  const db = new FakeDb();
  await runTx(db, [versionedCreate(ctx, { table: 'main', key, attrs: { title: 'a' }, what: 'req' })]);
  await runTx(db, [versionedUpdate(ctx, { table: 'main', key, expectedVersion: 1, set: { title: 'b' }, what: 'req' })]);
  assert.equal((await db.get('main', key))?.ver, 2);
  await assert.rejects(() => runTx(db, [versionedUpdate(ctx, { table: 'main', key, expectedVersion: 1, set: { title: 'c' }, what: 'req' })]), (e) => e instanceof ApiError && e.code === 'VERSION_CONFLICT' && e.status === 409);
  assert.equal((await db.get('main', key))?.title, 'b');
});
test('concurrent saves with the same expected version: exactly one succeeds', async () => {
  const db = new FakeDb();
  await runTx(db, [versionedCreate(ctx, { table: 'main', key, attrs: { n: 0 }, what: 'x' })]);
  const results = await Promise.allSettled([1, 2, 3].map((n) => runTx(db, [versionedUpdate(ctx, { table: 'main', key, expectedVersion: 1, set: { n }, what: 'x' })])));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
});
test('server-owned / key / index attributes cannot be supplied', () => {
  for (const k of ['PK', 'ver', 'GSI1PK', 'updatedBy', 'actorUid', 'side', 'schema_version', 'approvedVia']) {
    assert.throws(() => versionedCreate(ctx, { table: 'main', key, attrs: { [k]: 'x' }, what: 'x' }), (e) => e instanceof ApiError && e.code === 'VALIDATION_FAILED');
    assert.throws(() => versionedUpdate(ctx, { table: 'main', key, expectedVersion: 1, set: { [k]: 'x' }, what: 'x' }), ApiError);
  }
  assert.throws(() => versionedUpdate(ctx, { table: 'main', key, expectedVersion: 1, remove: ['ver'], what: 'x' }), ApiError);
});
test('expected version must be a positive integer', () => {
  for (const v of [0, -1, 1.5, NaN]) assert.throws(() => versionedUpdate(ctx, { table: 'main', key, expectedVersion: v, set: { a: 1 }, what: 'x' }), ApiError);
});
test('tenant credential cannot write another org or a global key', () => {
  assert.throws(() => versionedCreate(ctx, { table: 'main', key: TenantKeys.projectItem('org-b', 'p1', 'REQ'), attrs: {}, what: 'x' }));
  assert.throws(() => versionedCreate(ctx, { table: 'main', key: { PK: 'USER#u1', SK: 'META' }, attrs: {}, what: 'x' }));
});
test('index keys are derived server-side and tenant-only under a tenant credential', () => {
  const op = versionedCreate(ctx, { table: 'main', key: TenantKeys.projectItem('org-a', 'p1', 'PAGE#n1'), attrs: { t: 1 }, index: { entity: 'NEWS_PAGE', ctx: { projectId: 'p1', at: '2026-01-01', id: 'n1' } }, what: 'news' });
  assert.equal(op.op === 'Put' && op.item.GSI1PK, 'T#org-a#P#p1#NEWS');
  assert.throws(() => versionedCreate(ctx, { table: 'main', key, attrs: {}, index: { entity: 'DOMAIN', ctx: { projectId: 'p1', domain: 'd.com', expiresAt: 'x' } }, what: 'p' }));
});
test('schema_version: unknown newer version is rejected on read', () => {
  assert.doesNotThrow(() => assertSchemaVersion({ schema_version: 1 }));
  assert.throws(() => assertSchemaVersion({ schema_version: 2 }));
  assert.throws(() => assertSchemaVersion({}));
});
test('expression compiler', () => {
  const e = toDynamoExpr(versionedUpdate(ctx, { table: 'main', key, expectedVersion: 3, set: { title: 'x' }, what: 'x' }));
  assert.match(e.UpdateExpression!, /^SET /);
  assert.match(e.ConditionExpression!, /^#n\d+ = :v\d+$/);
  assert.ok(Object.values(e.ExpressionAttributeNames).includes('ver'));
  assert.ok(Object.values(e.ExpressionAttributeValues).includes(3));
});
