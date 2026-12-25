import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMainStream } from '../src/jobs/projection.ts';
import type { ProjectionResult } from '../src/jobs/projection.ts';

const ev = { Records: [{ dynamodb: { SequenceNumber: '1' } }, { dynamodb: { SequenceNumber: '2' } }, { dynamodb: { SequenceNumber: '3' } }] };
const ok: ProjectionResult = { batchItemFailures: [], written: 0, deleted: 0, skipped: 0 };

test('both succeed: no failures', async () => {
  assert.deepEqual(await handleMainStream({ invite: async () => 1, projection: async () => ok }, ev), { batchItemFailures: [] });
});
test('invite throws: projection still runs, batch reported from first record', async () => {
  let ran = false;
  const r = await handleMainStream({ invite: async () => { throw new Error('x'); }, projection: async () => { ran = true; return ok; } }, ev);
  assert.ok(ran); assert.deepEqual(r, { batchItemFailures: [{ itemIdentifier: '1' }] });
});
test('projection reports record 2: invite still runs, retry from 2', async () => {
  let ran = false;
  const r = await handleMainStream({ invite: async () => { ran = true; }, projection: async () => ({ ...ok, batchItemFailures: [{ itemIdentifier: '2' }] }) }, ev);
  assert.ok(ran); assert.deepEqual(r, { batchItemFailures: [{ itemIdentifier: '2' }] });
});
test('projection throws entirely: earliest record, invite not skipped', async () => {
  let ran = false;
  const r = await handleMainStream({ invite: async () => { ran = true; }, projection: async () => { throw new Error('boom'); } }, ev);
  assert.ok(ran); assert.deepEqual(r, { batchItemFailures: [{ itemIdentifier: '1' }] });
});
