import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCredentialProvider, sessionName, GLOBAL_ASSUMER_FUNCTIONS } from '../src/platform/credentials.ts';
import type { CredentialRequest, StsBrokerPort } from '../src/platform/ports.ts';

const mk = () => {
  const calls: CredentialRequest[] = [];
  const broker: StsBrokerPort = { async assume(r) { calls.push(r); return { accessKeyId: 'k', secretAccessKey: 's', sessionToken: 't', expiration: 1 }; } };
  return { calls, p: createCredentialProvider(broker) };
};
test('tenant credential carries exactly one session tag org=<orgId>', async () => {
  const { calls, p } = mk();
  await p.tenant('org-a', 'req-123');
  assert.deepEqual(calls[0], { kind: 'tenant', orgId: 'org-a', sessionName: 'req-req-123', tags: { org: 'org-a' } });
});
test('tenant credential refuses malformed org (same shape as the IAM tag condition org-?*)', async () => {
  const { calls, p } = mk();
  for (const bad of ['', 'a', 'org-', 'org-A', 'org-a*', 'org-a#', '*']) await assert.rejects(() => p.tenant(bad, 'r'));
  assert.equal(calls.length, 0);
});
test('global credential only for the GLOBAL_ASSUMERS functions (pinned list)', async () => {
  assert.deepEqual([...GLOBAL_ASSUMER_FUNCTIONS], ['api-identity', 'api-admin']);
  const { calls, p } = mk();
  await p.global('api-admin', 'r1');
  await assert.rejects(() => p.global('api-cms', 'r1'));
  await assert.rejects(() => p.global('auth-verify', 'r1'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.kind, 'global');
});
test('session name is STS-legal and bounded', () => {
  assert.match(sessionName('a b/c\n' + 'x'.repeat(100)), /^[\w+=,.@-]{2,64}$/);
  assert.ok(sessionName('x'.repeat(200)).length <= 64);
});
