import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runIdempotent, idemKey, requestHash, canonicalJson, validateReqId, IDEM_KEY_GENERATION } from '../src/platform/idempotency.ts';
import { versionedCreate } from '../src/platform/versioned.ts';
import { TenantKeys } from '../src/platform/keys.ts';
import { ApiError } from '../src/platform/errors.ts';
import { createLogger } from '../src/platform/redact.ts';
import { FakeDb } from './helpers/fakeDb.ts';

const I = (body: unknown, params: Record<string, string> = { p: 'p1' }, ifMatch?: number) => ({ method: 'POST', params, body, ...(ifMatch === undefined ? {} : { ifMatch }) });
const REQ = 'req_0123456789abcdef';
const scope = { orgId: 'org-a', actorSub: 'u1', routeId: 'tasks.create' };
const wctx = { orgId: 'org-a', credential: 'tenant' as const, actorSub: 'u1', now: 1_000_000 };
const mkWork = (id: string) => async () => ({
  ops: [versionedCreate(wctx, { table: 'main', key: TenantKeys.projectItem('org-a', 'p1', `TASK#${id}`), attrs: { n: 1 }, what: 'task' })],
  response: { statusCode: 201, body: { id } },
});

test('same reqId + same content: executed once, stored response replayed', async () => {
  const db = new FakeDb();
  let runs = 0;
  const w = async () => { runs++; return mkWork('t1')(); };
  const a = await runIdempotent(db, { scope, reqId: REQ, input: I({ title: 'x' }), now: 5 }, w);
  const b = await runIdempotent(db, { scope, reqId: REQ, input: I({ title: 'x' }), now: 99 }, w);
  assert.equal(a.replayed, false); assert.equal(b.replayed, true); assert.equal(runs, 1);
  assert.deepEqual(b.response, a.response);
  assert.equal(db.tables.main.size, 2); // task + IDEM item, one Tx
  assert.equal(db.txCount, 1);
});
test('same reqId + different content => 422; key order does not matter', async () => {
  const db = new FakeDb();
  await runIdempotent(db, { scope, reqId: REQ, input: I({ a: 1, b: 2 }), now: 1 }, mkWork('t1'));
  await assert.rejects(() => runIdempotent(db, { scope, reqId: REQ, input: I({ a: 1, b: 3 }), now: 2 }, mkWork('t2')), (e) => e instanceof ApiError && e.code === 'IDEMPOTENCY_KEY_REUSED' && e.status === 422);
  const r = await runIdempotent(db, { scope, reqId: REQ, input: I({ b: 2, a: 1 }), now: 3 }, mkWork('t3'));
  assert.equal(r.replayed, true);
});
test('IDEM item is in the SAME Tx as the business write: a failing business op leaves no IDEM item', async () => {
  const db = new FakeDb();
  await runIdempotent(db, { scope, reqId: 'req_aaaaaaaaaaaaaaaa', input: I(1), now: 1 }, mkWork('dup'));
  await assert.rejects(() => runIdempotent(db, { scope, reqId: 'req_bbbbbbbbbbbbbbbb', input: I(1), now: 1 }, mkWork('dup')), (e) => e instanceof ApiError && e.code === 'ALREADY_EXISTS');
  assert.equal(await db.get('main', idemKey(scope, 'req_bbbbbbbbbbbbbbbb')), null);
});
test('key is deterministic: re-queuing with the same inputs never changes the key (no time/random)', () => {
  assert.deepEqual(idemKey(scope, REQ), idemKey({ ...scope }, REQ));
  assert.equal(requestHash('r', I({ a: [1, { z: 1, y: 2 }] })), requestHash('r', I({ a: [1, { y: 2, z: 1 }] })));
});
test('scope and generation are in the key: other actor / route / org / reqId => different key; v1 layout', () => {
  const base = idemKey(scope, REQ);
  assert.notDeepEqual(idemKey({ ...scope, actorSub: 'u2' }, REQ), base);
  assert.notDeepEqual(idemKey({ ...scope, routeId: 'tasks.update' }, REQ), base);
  assert.notDeepEqual(idemKey({ ...scope, orgId: 'org-b' }, REQ), base);
  assert.notDeepEqual(idemKey(scope, 'req_fedcba9876543210'), base);
  assert.ok(base.SK.startsWith(`${IDEM_KEY_GENERATION}#`));
  assert.match(base.PK, /^T#org-a#IDEM#/);
  assert.match(idemKey({ actorSub: 'u1', routeId: 'invites.create' }, REQ).PK, /^IDEM#/);
});
test('another actor cannot replay my stored response', async () => {
  const db = new FakeDb();
  await runIdempotent(db, { scope, reqId: REQ, input: I(1), now: 1 }, mkWork('t1'));
  const other = await runIdempotent(db, { scope: { ...scope, actorSub: 'u2' }, reqId: REQ, input: I(1), now: 2 }, mkWork('t2'));
  assert.equal(other.replayed, false);
});
test('reqId validation', () => {
  for (const bad of ['', 'short', 'x'.repeat(65), 'has space aaaaaaaaaaaa', 'a#bbbbbbbbbbbbbbbb', undefined, 5]) assert.throws(() => validateReqId(bad), ApiError);
  assert.equal(validateReqId('3f2b8c1e-5d4a-4e7b-9a01-0123456789ab'), '3f2b8c1e-5d4a-4e7b-9a01-0123456789ab');
});
test('race: IDEM lost to a concurrent writer => replay / 422, and it is logged (never silent)', async () => {
  const db = new FakeDb();
  const lines: string[] = [];
  const log = createLogger((l) => lines.push(l), { requestId: 'rid-12345678' });
  const w2 = async () => { await runIdempotent(db, { scope, reqId: REQ, input: I(1), now: 1 }, mkWork('t1')); return mkWork('t9')(); };
  const r = await runIdempotent(db, { scope, reqId: REQ, input: I(1), now: 2, log }, w2);
  assert.equal(r.replayed, true);
  assert.ok(lines.some((l) => l.includes('"level":"info"') && l.includes('replay')));
  const db2 = new FakeDb();
  const lines2: string[] = [];
  const log2 = createLogger((l) => lines2.push(l), { requestId: 'rid-12345678' });
  const w3 = async () => { await runIdempotent(db2, { scope, reqId: REQ, input: I(1), now: 1 }, mkWork('t1')); return mkWork('t9')(); };
  await assert.rejects(() => runIdempotent(db2, { scope, reqId: REQ, input: I(2), now: 2, log: log2 }, w3), (e) => e instanceof ApiError && e.code === 'IDEMPOTENCY_KEY_REUSED');
  assert.ok(lines2.some((l) => l.includes('"level":"warn"')));
});
test('hash covers path params and If-Match: same reqId + same body but another project/version => 422 (no cross-project replay)', async () => {
  const db = new FakeDb();
  await runIdempotent(db, { scope, reqId: REQ, input: I({ a: 1 }, { p: 'pA' }, 3), now: 1 }, mkWork('t1'));
  await assert.rejects(() => runIdempotent(db, { scope, reqId: REQ, input: I({ a: 1 }, { p: 'pB' }, 3), now: 2 }, mkWork('t2')), (e) => e instanceof ApiError && e.status === 422);
  await assert.rejects(() => runIdempotent(db, { scope, reqId: REQ, input: I({ a: 1 }, { p: 'pA' }, 4), now: 2 }, mkWork('t2')), (e) => e instanceof ApiError && e.status === 422);
});
test('stored response may not contain signed URLs / tokens', async () => {
  const db = new FakeDb();
  await assert.rejects(() => runIdempotent(db, { scope, reqId: REQ, input: I(1), now: 1 }, async () => ({ ops: [], response: { statusCode: 200, body: { url: 'https://s3/x?X-Amz-Signature=abc' } } })));
});
test('canonicalJson drops undefined, sorts keys', () => {
  assert.equal(canonicalJson({ b: 1, a: undefined, c: [2, { y: 1, x: 0 }] }), '{"b":1,"c":[2,{"x":0,"y":1}]}');
});
test('oversized response is refused instead of silently truncated', async () => {
  const db = new FakeDb();
  await assert.rejects(() => runIdempotent(db, { scope, reqId: REQ, input: I(1), now: 1 }, async () => ({ ops: [], response: { statusCode: 200, body: 'x'.repeat(310_000) } })));
});
