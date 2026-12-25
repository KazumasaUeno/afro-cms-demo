import test from 'node:test';
import assert from 'node:assert/strict';
import { handleAuditStream, handleMainStream } from '../src/jobs/projection.ts';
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
test('M3: invite part is isolated PER RECORD: a bad record 2 does not drop record 3; earliest failure reported; logged by error name only (no PII)', async () => {
  const seen: string[] = []; const logs: string[] = [];
  const log = { debug() {}, info() {}, warn() {}, error: (m: string, f?: unknown) => { logs.push(m + JSON.stringify(f)); } } as never;
  const r = await handleMainStream({ invite: async (e) => { const q = e.Records[0]!.dynamodb!.SequenceNumber!; seen.push(q); if (q === '2') throw new Error('victim@example.com'); }, projection: async () => ok }, ev, log);
  assert.deepEqual(seen, ['1', '2', '3']); assert.deepEqual(r, { batchItemFailures: [{ itemIdentifier: '2' }] });
  assert.equal(logs.length, 1); assert.ok(logs[0]!.includes('Error') && !logs[0]!.includes('victim'));
});
const AUD = 'arn:aws:dynamodb:ap-northeast-1:1:table/cms-audit/stream/x', MAIN = 'arn:aws:dynamodb:ap-northeast-1:1:table/cms-main/stream/x';
const aev = { Records: [{ eventSourceARN: MAIN, dynamodb: { SequenceNumber: '1' } }, { eventSourceARN: AUD, dynamodb: { SequenceNumber: '2' } }, { eventSourceARN: AUD, dynamodb: { SequenceNumber: '3' } }] };
test('audit merge: projection only sees cms-audit records; realtime part always runs; earliest failure wins; each part isolated', async () => {
  let seen: string[] = []; let rt = 0;
  const parts = { realtime: async () => { rt++; return { batchItemFailures: [] }; }, projection: async (e: typeof aev) => { seen = e.Records.map((r) => r.dynamodb.SequenceNumber); return { ...ok, batchItemFailures: [{ itemIdentifier: '3' }] }; } };
  assert.deepEqual(await handleAuditStream(parts as never, aev, 'cms-audit'), { batchItemFailures: [{ itemIdentifier: '3' }] });
  assert.deepEqual(seen, ['2', '3']); assert.equal(rt, 1);
  const r2 = await handleAuditStream({ realtime: async () => { throw new Error('x'); }, projection: async () => ok } as never, aev, 'cms-audit');
  assert.deepEqual(r2, { batchItemFailures: [{ itemIdentifier: '1' }] });
  let ran = false;
  const r3 = await handleAuditStream({ realtime: async () => ({ batchItemFailures: [{ itemIdentifier: '2' }] }), projection: async () => { ran = true; throw new Error('y'); } } as never, aev, 'cms-audit');
  assert.ok(ran); assert.deepEqual(r3, { batchItemFailures: [{ itemIdentifier: '1' }] }); // projection threw => retry from the first record
  let called = false; await handleAuditStream({ realtime: async () => ({ batchItemFailures: [] }), projection: async () => { called = true; return ok; } } as never, { Records: [aev.Records[0]!] }, 'cms-audit');
  assert.equal(called, false); // main-only batch: no audit projection work
});
