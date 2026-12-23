import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXTRA_COVERAGE, PROJECT_CREATE_STEPS, ROUTES, matchRoute } from '../contracts/index.ts';

const get = (id: string) => ROUTES.find((r) => r.id === id);

test('amend-1 #1: project creation reserves the site URL key in global step 1 (parity with Firebase siteKeys)', () => {
  const s1 = PROJECT_CREATE_STEPS[0]!;
  assert.equal(s1.use, 'global');
  assert.match(s1.does, /SITEKEY#/);
  assert.match(s1.does, /ALREADY_EXISTS/);
  assert.match(PROJECT_CREATE_STEPS[1]!.onFailure ?? '', /SITEKEY#/); // the sweep releases it too
  assert.equal(PROJECT_CREATE_STEPS.filter((s) => s.idemCommit).length, 1);
  assert.equal(PROJECT_CREATE_STEPS.at(-1)!.idemCommit, true);
});
test('amend-1 #2: invites list (ADM only, paged) and manual resend (ADM|OWNER, write)', () => {
  const l = get('invites.list')!;
  assert.deepEqual(l.rule.any, [{ t: 'ADM' }]);
  assert.equal(l.paged, true);
  const rs = get('invites.resend')!;
  assert.equal(rs.rule.write, true);
  assert.deepEqual(rs.rule.any.map((c) => c.t), ['ADM', 'OWNER']);
  assert.equal(matchRoute('POST', '/invites/a%40example.com:resend')?.spec.id, 'invites.resend');
  assert.equal(matchRoute('POST', '/invites/a%40example.com:revoke')?.spec.id, 'invites.revoke');
});
test('amend-1 #3: Cognito trigger code is covered with an owner', () => {
  const names = EXTRA_COVERAGE.filter((e) => e.kind === 'trigger').map((e) => e.name).sort();
  assert.deepEqual(names, ['cognito.createAuthChallenge', 'cognito.defineAuthChallenge', 'cognito.postConfirmation', 'cognito.preTokenGenerationV2', 'cognito.verifyAuthChallenge']);
  for (const e of EXTRA_COVERAGE) assert.equal(e.owner, 'U3a', e.name);
});
test('amend-1 #4: reopen routes and the customer report read exist for later units', () => {
  assert.deepEqual(get('projects.schedule.reopen')!.rule.any.map((c) => c.t), ['ADM', 'DEV']);
  assert.deepEqual(get('projects.sitemap.reopen')!.rule.any.map((c) => c.t), ['ADM', 'DEV']);
  const rep = get('projects.reports.list')!;
  assert.equal(rep.rule.write, false);
  assert.ok(rep.rule.any.some((c) => c.t === 'C' && c.flag === 'can_view'));
  assert.equal(rep.paged, true);
});
