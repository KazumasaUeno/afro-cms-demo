// Regression tests for the stg login E2E failures (12-25): redundant parentheses in ConditionExpression, /me/orgs feed (projection runner).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toDynamoExpr } from '../src/platform/tx.ts';
import { toTransactItem } from '../src/api/common/dynamoTx.ts';
import { handleProjection } from '../src/jobs/projection.ts';
import type { ProjectionIo } from '../src/jobs/projection.ts';
import { createLogger } from '../src/platform/redact.ts';

/** DynamoDB rejects "redundant parentheses" (ValidationException): no `((`, no `(x)` around a lone function call or comparison, never parenthesised AND-members. */
const redundant = (e: string): boolean => /\(\(/.test(e) || /^\(attribute_\w+\(#n\d+\)\)( AND |$)/.test(e) || /\) AND \(attribute_exists\(#n\d+\)\)/.test(e);

test('META guard (all of exists / attrEqualsOrAbsent / attrEqualsOrAbsent) compiles without redundant parentheses', () => {
  const e = toDynamoExpr({ op: 'Check', table: 'main', key: { PK: 'T#o#P#p', SK: 'META' }, label: 'state:x',
    cond: { kind: 'all', of: [{ kind: 'exists' }, { kind: 'attrEqualsOrAbsent', attr: 'metaRev', value: 0 }, { kind: 'attrEqualsOrAbsent', attr: 'archived', value: false }] } });
  assert.equal(e.ConditionExpression, 'attribute_exists(#n0) AND (attribute_not_exists(#n1) OR #n1 = :v2) AND (attribute_not_exists(#n3) OR #n3 = :v4)');
  assert.equal(redundant(e.ConditionExpression!), false);
  const t = toTransactItem({ op: 'Check', table: 'main', key: { PK: 'a', SK: 'b' }, label: 'x', cond: { kind: 'all', of: [{ kind: 'exists' }, { kind: 'attrEquals', attr: 'ver', value: 1 }] } }, { main: 'm', audit: 'a', formAccess: 'f' });
  assert.equal((t.ConditionCheck as { ConditionExpression: string }).ConditionExpression, 'attribute_exists(#n0) AND #n1 = :v2');
});

const log = createLogger(() => {}, { requestId: 't', fn: 'projection' });
const S = (s: string) => ({ S: s });
const arn = (t: string) => `arn:aws:dynamodb:ap-northeast-1:1:table/${t}/stream/2026`;
function io(maps: Record<string, { orgId: string; state: string }> = {}) {
  const puts: Record<string, unknown>[] = [], dels: unknown[] = [], gets: string[] = [];
  const x: ProjectionIo = { getMap: async (p) => { gets.push(p); return (maps[p] ?? null) as never; }, put: async (i) => { puts.push(i); }, del: async (k) => { dels.push(k); } };
  return { x, puts, dels, gets };
}
const deps = (x: ProjectionIo) => ({ io: x, tableNames: { main: 'main-t', audit: 'audit-t' }, log });
test('ORG_MEMBER INSERT (the claim writes it) -> USER#{uid}/ORG#{org} feed that /me/orgs reads; no map read', async () => {

  const { x, puts, gets } = io();
  const r = await handleProjection(deps(x), { Records: [{ eventName: 'INSERT', eventSourceARN: arn('main-t'), dynamodb: { SequenceNumber: '1', NewImage: { PK: S('T#org-a#MEMBERS'), SK: S('MEMBER#u1'), entity: S('ORG_MEMBER'), orgRole: S('owner'), status: S('active') } } }] });
  assert.equal(r.written, 1); assert.equal(gets.length, 0);
  assert.equal(puts[0]!.PK, 'USER#u1'); assert.equal(puts[0]!.SK, 'ORG#org-a'); assert.equal(puts[0]!.orgRole, 'owner'); assert.equal(puts[0]!.status, 'active');
});
test('project META needs the map: no map / other org => skipped; map ok => PROJ feed; REMOVE of a member deletes the feed', async () => {
  const meta = (org: string) => ({ eventName: 'MODIFY', eventSourceARN: arn('main-t'), dynamodb: { SequenceNumber: '2', NewImage: { PK: S(`T#${org}#P#p1`), SK: S('META'), name: S('n'), status: S('active'), updatedAt: S('2026-12-25T00:00:00.000Z') } } });
  const a = io(); assert.equal((await handleProjection(deps(a.x), { Records: [meta('org-a')] })).skipped, 1); assert.equal(a.puts.length, 0);
  const b = io({ p1: { orgId: 'org-evil', state: 'active' } }); await handleProjection(deps(b.x), { Records: [meta('org-a')] }); assert.equal(b.puts.length, 0);
  const c = io({ p1: { orgId: 'org-a', state: 'active' } }); await handleProjection(deps(c.x), { Records: [meta('org-a')] }); assert.equal(c.puts[0]!.PK, 'PROJ#p1');
  const d = io(); await handleProjection(deps(d.x), { Records: [{ eventName: 'REMOVE', eventSourceARN: arn('main-t'), dynamodb: { SequenceNumber: '3', OldImage: { PK: S('T#org-a#MEMBERS'), SK: S('MEMBER#u1') } } }] });
  assert.deepEqual(d.dels, [{ PK: 'USER#u1', SK: 'ORG#org-a' }]);
});
test('a failing write is reported as a batch item failure and stops the batch (retry from that record)', async () => {
  const x: ProjectionIo = { getMap: async () => null, put: async () => { throw new Error('boom'); }, del: async () => {} };
  const rec = (n: string) => ({ eventName: 'INSERT', eventSourceARN: arn('main-t'), dynamodb: { SequenceNumber: n, NewImage: { PK: S('T#org-a#MEMBERS'), SK: S('MEMBER#u1'), status: S('active') } } });
  const r = await handleProjection(deps(x), { Records: [rec('10'), rec('11')] });
  assert.deepEqual(r.batchItemFailures, [{ itemIdentifier: '10' }]);
});
