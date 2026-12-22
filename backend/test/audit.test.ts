import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditAppendOp } from '../src/platform/audit.ts';
import * as auditModule from '../src/platform/audit.ts';
import { runTx, assertAppendOnly } from '../src/platform/tx.ts';
import { ApiError } from '../src/platform/errors.ts';
import { FakeDb } from './helpers/fakeDb.ts';

const base = { kind: 'APPROVAL' as const, orgId: 'org-a', projectId: 'p1', skTail: 'requirements#r1#approve', actorSub: 'u1', side: 'client' as const, now: Date.UTC(2026, 11, 22), payload: { rev: 1 } };

test('append is Put + attribute_not_exists on the audit table; duplicate append => 409', async () => {
  const db = new FakeDb();
  const op = auditAppendOp(base);
  assert.equal(op.op, 'Put'); assert.equal(op.table, 'audit'); assert.deepEqual(op.cond, { kind: 'notExists' });
  await runTx(db, [op]);
  assert.equal(db.tables.audit.size, 1);
  await assert.rejects(() => runTx(db, [auditAppendOp(base)]), (e) => e instanceof ApiError && e.status === 409);
});
test('actor/side/time are server-stamped; input cannot set them; proxy flag only via proxy arg', () => {
  for (const k of ['actorUid', 'side', 'at', 'approvedVia']) assert.throws(() => auditAppendOp({ ...base, payload: { [k]: 'x' } }), ApiError);
  const op = auditAppendOp({ ...base, proxy: { note: 'phone call' } });
  assert.ok(op.op === 'Put' && op.item.approvedVia === 'proxy' && op.item.actorUid === 'u1' && op.item.PK === 'T#org-a#P#p1');
});
test('append-only guard rejects Update/Check and unconditional or exists-conditioned Put on audit/formAccess', () => {
  const key = { PK: 'T#org-a#P#p1', SK: 'APPROVAL#x' };
  assert.throws(() => assertAppendOnly([{ op: 'Update', table: 'audit', key, set: { a: 1 }, label: 'x' }]));
  assert.throws(() => assertAppendOnly([{ op: 'Put', table: 'audit', item: { ...key }, label: 'x' }]));
  assert.throws(() => assertAppendOnly([{ op: 'Put', table: 'formAccess', item: { ...key }, cond: { kind: 'exists' }, label: 'x' }]));
  assert.throws(() => assertAppendOnly([{ op: 'Check', table: 'audit', key, cond: { kind: 'exists' }, label: 'x' }]));
  assert.doesNotThrow(() => assertAppendOnly([{ op: 'Update', table: 'main', key, set: { a: 1 }, label: 'x' }]));
});
test('runTx refuses an Update on the audit table (guard is on the only execution path)', async () => {
  const db = new FakeDb();
  await assert.rejects(() => runTx(db, [{ op: 'Update', table: 'audit', key: { PK: 'T#org-a#P#p1', SK: 'a' }, set: { a: 1 }, label: 'x' }]));
  assert.equal(db.txCount, 0);
});
test('module exposes no update/delete builder', () => {
  assert.deepEqual(Object.keys(auditModule).filter((k) => /update|delete|remove|overwrite/i.test(k)), []);
});
test('APPROVAL global index requires explicit opt-in (global credential path)', () => {
  const plain = auditAppendOp(base);
  assert.ok(plain.op === 'Put' && plain.item.GSI2PK === undefined);
  const withIdx = auditAppendOp(base, { withGlobalIndex: true });
  assert.ok(withIdx.op === 'Put' && withIdx.item.GSI2PK === 'APPROVALS');
});
