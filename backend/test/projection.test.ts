import { test } from 'node:test';
import assert from 'node:assert/strict';
import { project } from '../src/platform/projection.ts';
import { redact } from '../src/platform/redact.ts';

const MAP = { orgId: 'org-a', state: 'active' as const };
const proj = { PK: 'T#org-a#P#p1', SK: 'META', name: 'Site', status: 'active', updatedAt: '2026-12-22T00:00:00.000Z' };

test('PROJECT meta -> PROJ#{p} feed with GSI2 PROJECTS; org comes from the source PK, not attributes', () => {
  const w = project({ table: 'main', eventName: 'INSERT', newImage: { ...proj, orgId: 'org-evil', GSI2PK: 'APPROVALS', entity: 'X', secret: 's' } }, MAP);
  assert.ok(w && w.op === 'put');
  const it = w.op === 'put' ? w.item : {};
  assert.equal(it.PK, 'PROJ#p1'); assert.equal(it.orgId, 'org-a'); assert.equal(it.GSI2PK, 'PROJECTS'); assert.equal(it.entity, 'FEED_PROJECT');
  assert.equal(it.secret, undefined); assert.equal(it.name, 'Site');
});
test('values are allow-listed scalars only (objects, long strings dropped)', () => {
  const w = project({ table: 'main', eventName: 'MODIFY', newImage: { ...proj, name: { evil: 1 }, status: 'x'.repeat(300) } }, MAP);
  const it = w && w.op === 'put' ? w.item : {};
  assert.equal(it.name, undefined); assert.equal(it.status, undefined);
});
test('REMOVE of project / org member deletes the feed item; approvals are never modified or removed', () => {
  assert.deepEqual(project({ table: 'main', eventName: 'REMOVE', oldImage: proj }, MAP), { op: 'delete', key: { PK: 'PROJ#p1', SK: 'FEED' } });
  const appr = { PK: 'T#org-a#P#p1', SK: 'APPROVAL#requirements#r1#approve', at: '2026-12-22T00:00:00.000Z', kind: 'APPROVAL', side: 'client' };
  const ins = project({ table: 'audit', eventName: 'INSERT', newImage: appr }, MAP);
  assert.ok(ins && ins.op === 'put' && ins.item.GSI2PK === 'APPROVALS' && ins.item.PK === 'PROJ#p1' && ins.item.orgId === 'org-a');
  assert.equal(project({ table: 'audit', eventName: 'MODIFY', newImage: appr }, MAP), null);
  assert.equal(project({ table: 'audit', eventName: 'REMOVE', oldImage: appr }, MAP), null);
});
test('ORG_MEMBER -> USER#{uid} / ORG#{org}', () => {
  const m = { PK: 'T#org-a#MEMBERS', SK: 'MEMBER#u9', orgRole: 'owner', status: 'active' };
  assert.deepEqual(project({ table: 'main', eventName: 'INSERT', newImage: m }), { op: 'put', item: { orgRole: 'owner', status: 'active', PK: 'USER#u9', SK: 'ORG#org-a', entity: 'FEED_ORG_MEMBER', orgId: 'org-a', schema_version: 1 } });
  assert.deepEqual(project({ table: 'main', eventName: 'REMOVE', oldImage: m }), { op: 'delete', key: { PK: 'USER#u9', SK: 'ORG#org-a' } });
});
test('non-tenant / malformed sources are ignored (a feed item can never be derived from a global PK)', () => {
  for (const PK of ['USER#u1', 'PROJ#p1', 'T#org-a', 'T#ORG-A#P#p1', 'T#org-a#P#p1#NEWS', 'T#org-a#P#a/b']) assert.equal(project({ table: 'main', eventName: 'INSERT', newImage: { PK, SK: 'META', updatedAt: 'x' } }, MAP), null, PK);
});
test('redaction (#5): email, SecretCode, tokens, x-api-key etc. are masked; safe fields stay', () => {
  const o = JSON.stringify(redact({ email: 'a@b.com', SecretCode: 'JBSW', privateChallengeParameters: { x: 1 }, code: '123456', authToken: 't', inviteToken: 'i', csrfToken: 'c', 'x-api-key': 'k', credentials: { a: 1 }, passwordHash: 'h', note: 'contact a.b@example.co.jp now', errorCode: 'FORBIDDEN', requestId: 'r1' }));
  for (const leaked of ['a@b.com', 'JBSW', '123456', '"t"', '"i"', '"c"', '"k"', '"h"', 'example.co.jp']) assert.ok(!o.includes(leaked), leaked);
  assert.ok(o.includes('FORBIDDEN') && o.includes('r1'));
});

test('N1: feed write/delete only when the PROJ# map names the SAME org (forged T#evil#P#{p} cannot touch another org\'s feed)', () => {
  const evil = { ...proj, PK: 'T#org-evil#P#p1' };
  for (const ev of ['INSERT', 'MODIFY'] as const) assert.equal(project({ table: 'main', eventName: ev, newImage: evil }, MAP), null);
  assert.equal(project({ table: 'main', eventName: 'REMOVE', oldImage: evil }, MAP), null);
  assert.equal(project({ table: 'main', eventName: 'INSERT', newImage: proj }, null), null); // no map: fail closed
  assert.equal(project({ table: 'main', eventName: 'INSERT', newImage: proj }), null);
  assert.ok(project({ table: 'main', eventName: 'INSERT', newImage: proj }, { orgId: 'org-a', state: 'reserved' }));
  const appr = { PK: 'T#org-evil#P#p1', SK: 'APPROVAL#requirements#r1#approve', at: '2026-12-22T00:00:00.000Z', kind: 'APPROVAL', side: 'client' };
  assert.equal(project({ table: 'audit', eventName: 'INSERT', newImage: appr }, MAP), null);
});
