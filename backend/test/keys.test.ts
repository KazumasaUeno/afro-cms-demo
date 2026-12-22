import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INDEX_DEFS, ENTITY_MATRIX, unrealizable, GLOBAL_KEY_PATTERNS, assertNoServerOwned, pickAllowed, TenantKeys, tenantPk, assertTenantPk, isTenantPk, deriveIndexKeys, rejectKeyAttributes, KeyError, globalPk, orgOfPk, assertIndexKeysTenantOnly } from '../src/platform/keys.ts';
import { readFileSync } from 'node:fs';
import { ApiError } from '../src/platform/errors.ts';

const A = 'org-a', B = 'org-b';

test('N4: every tenant PK has T#{org}# with a non-empty remainder (members/settings/usage included)', () => {
  const pks = [TenantKeys.orgMember(A, 'u1').PK, TenantKeys.orgSettings(A).PK, TenantKeys.orgUsage(A, '2026-12').PK, TenantKeys.project(A, 'p1').PK, TenantKeys.permGen(A, 'p1').PK, TenantKeys.idem(A, 'r'.repeat(20))];
  for (const pk of pks) { assert.match(pk, /^T#org-a#.+/); assert.ok(isTenantPk(pk, A)); assert.equal(orgOfPk(pk), A); }
  assert.equal(TenantKeys.orgMember(A, 'u1').PK, 'T#org-a#MEMBERS');
  assert.equal(TenantKeys.orgSettings(A).PK, 'T#org-a#SETTINGS');
});
test('tenantPk rejects missing scope, bad org, injection chars', () => {
  assert.throws(() => tenantPk(A), KeyError);
  assert.throws(() => tenantPk('org-a#x', 'P', 'p'), KeyError);
  assert.throws(() => tenantPk('ORG-A', 'P', 'p'), KeyError);
  assert.throws(() => tenantPk(A, 'P', 'p#2'), KeyError);
  assert.throws(() => tenantPk(A, 'P', 'p*'), KeyError);
  assert.throws(() => tenantPk(A, 'P', ''), KeyError);
});
test('the bare form T#org-a (no trailing #) is not tenant-shaped', () => {
  assert.equal(isTenantPk('T#org-a'), false);
  assert.equal(isTenantPk('T#org-a#'), false);
  assert.throws(() => assertTenantPk('T#org-b#P#p', A), KeyError);
});
test('GSI1 DOMAINS is tenant-shaped and derived from trusted org (not request)', () => {
  const k = deriveIndexKeys('DOMAIN', { orgId: A, projectId: 'p1', domain: 'example.com', expiresAt: '2027-01-01' }, 'global');
  assert.equal(k.GSI1PK, 'T#org-a#P#p1#DOMAINS');
  assert.equal(k.GSI2PK, 'EXPIRY');
  assert.ok(isTenantPk(k.GSI1PK as string, A));
});
test('project list index is tenant-shaped (design doc ORG#{org} was poisonable)', () => {
  const k = deriveIndexKeys('PROJECT', { orgId: A, projectId: 'p1', at: '2026-12-22T00:00:00.000Z' }, 'tenant');
  assert.equal(k.GSI1PK, 'T#org-a#PROJECTS');
});
test('entities with global-shaped indexes refuse tenant credentials', () => {
  assert.throws(() => deriveIndexKeys('DOMAIN', { orgId: A, projectId: 'p', domain: 'd.com', expiresAt: 'x' }, 'tenant'), KeyError);
  assert.throws(() => deriveIndexKeys('USER', { email: 'a@b.com' }, 'tenant'), KeyError);
  assert.ok(!('APPROVAL' in INDEX_DEFS) && !('ORG_MEMBER' in INDEX_DEFS), 'global feeds are projections, not tenant-item indexes');
  const n = deriveIndexKeys('NEWS_PAGE', { orgId: A, projectId: 'p', at: '2026-01-01', id: 'x' }, 'tenant');
  assert.equal(n.GSI1PK, 'T#org-a#P#p#NEWS');
});
test('index poisoning guard: tenant write carrying another org / global index key is rejected', () => {
  assert.throws(() => assertIndexKeysTenantOnly({ GSI1PK: 'T#org-b#PROJECTS' }, A), KeyError);
  assert.throws(() => assertIndexKeysTenantOnly({ GSI1PK: 'USER#victim' }, A), KeyError);
  assert.throws(() => assertIndexKeysTenantOnly({ GSI2PK: 'PROJECTS' }, A), KeyError);
  assert.doesNotThrow(() => assertIndexKeysTenantOnly({ GSI1PK: 'T#org-a#PROJECTS', GSI1SK: 'x' }, A));
});
test('request input cannot carry key/index attributes -> 400', () => {
  for (const k of ['PK', 'SK', 'GSI1PK', 'gsi2sk', 'ttl', 'ver', 'schema_version']) assert.throws(() => rejectKeyAttributes({ [k]: 'x' }), (e) => e instanceof ApiError && e.code === 'VALIDATION_FAILED');
  assert.doesNotThrow(() => rejectKeyAttributes({ title: 'ok' }));
});
test('global keys', () => {
  assert.equal(globalPk('USER', 'u1'), 'USER#u1');
  assert.throws(() => globalPk('USER', 'a#b'), KeyError);
  assert.equal(deriveIndexKeys('USER', { email: 'A@B.com' }, 'global').GSI1PK, 'EMAIL#a@b.com');
});
test('entity matrix: every row is realizable with IAM; bad combos are detected (#4/#17)', () => {
  for (const r of ENTITY_MATRIX) assert.equal(unrealizable(r), null, r.entity);
  assert.ok(unrealizable({ entity: 'x', pk: 'tenant', indexes: ['global'], writer: 'tenant' }));
  assert.ok(unrealizable({ entity: 'x', pk: 'tenant', indexes: [], writer: 'global' }));
  assert.ok(unrealizable({ entity: 'x', pk: 'tenant', indexes: [], writer: 'projection' }));
  assert.ok(unrealizable({ entity: 'x', pk: 'global', indexes: [], writer: 'tenant' }));
});
test('server-owned attribute list is ONE list (entity/orgId/gen/requestHash/proxyNote included); pickAllowed is an allow-list', () => {
  for (const k of ['entity', 'orgId', 'gen', 'requestHash', 'proxyNote', 'GSI2PK']) assert.throws(() => assertNoServerOwned({ [k]: 1 }), ApiError);
  assert.throws(() => pickAllowed({ title: 'a', extra: 1 }, ['title']), ApiError);
  assert.deepEqual(pickAllowed({ title: 'a' }, ['title']), { title: 'a' });
});
test('EXPECTED-FAIL until infra/lib/names.ts GLOBAL_KEY_PATTERNS adds PROJ#* and IDEM#* (U2 security #3)', () => {
  const src = readFileSync(new URL('../../infra/lib/names.ts', import.meta.url), 'utf8');
  const m = /GLOBAL_KEY_PATTERNS\s*=\s*\[([^\]]*)\]/.exec(src);
  assert.ok(m, 'GLOBAL_KEY_PATTERNS not found in infra names.ts');
  const infra = [...m![1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!).sort();
  assert.deepEqual(infra, [...GLOBAL_KEY_PATTERNS].sort());
});
