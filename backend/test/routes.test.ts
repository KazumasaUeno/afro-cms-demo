import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROUTES, matchRoute, ruleFor, FLAGS } from '../contracts/index.ts';

const sample = (p: string) => p.replace(/\{[a-zA-Z]+\}/g, 'x1');

test('every route has a non-empty rule, or is explicitly public', () => {
  for (const r of ROUTES) {
    if (r.rule.public) { assert.deepEqual(r.rule.any, [], r.id); assert.equal(r.rule.credential, 'none', r.id); continue; }
    assert.ok(r.rule.any.length > 0, `${r.id} has no clauses`);
    assert.notEqual(r.rule.credential, 'none', r.id);
  }
});
test('route ids are unique and (method,path) is unambiguous', () => {
  assert.equal(new Set(ROUTES.map((r) => r.id)).size, ROUTES.length);
  assert.equal(new Set(ROUTES.map((r) => `${r.method} ${r.path}`)).size, ROUTES.length);
  for (const r of ROUTES) assert.equal(matchRoute(r.method, sample(r.path))?.spec.id, r.id, `${r.method} ${r.path} resolves to itself (literal beats param)`);
});
test('unknown route / method => no rule (caller denies)', () => {
  assert.equal(ruleFor('GET', '/nope'), undefined);
  assert.equal(ruleFor('DELETE', '/projects/p1'), undefined);
  assert.equal(ruleFor('GET', '/projects/p1/../admin/usage'), undefined);
  assert.equal(ruleFor('GET', '/projects/p1/members/extra'), undefined);
});
test('params extracted; custom verbs matched', () => {
  assert.deepEqual(matchRoute('POST', '/projects/p9/requirements:approve')?.params, { p: 'p9' });
  assert.equal(matchRoute('POST', '/projects/p9/requirements:approve')?.spec.id, 'req.approve');
});
test('security-critical rules', () => {
  const only = (id: string) => ROUTES.find((r) => r.id === id)!.rule.any.map((c) => c.t + (c.t === 'C' ? `:${c.flag}` : '')).join(',');
  assert.equal(only('req.approve'), 'C:can_approve');
  assert.equal(only('req.proxyApprove'), 'ADM');
  assert.equal(only('refine.export'), 'ADM,DEVi');
  assert.equal(only('schedule.internal.get'), 'ADM,DEV');
  assert.equal(only('admin.usage'), 'ADM');
  assert.ok(!ROUTES.filter((r) => r.rule.credential === 'global').some((r) => r.rule.tenant === 'project' && r.id !== 'domains.create'));
});
test('all clause flags are known; archive route may write archived projects', () => {
  for (const r of ROUTES) for (const c of r.rule.any) if (c.t === 'C') assert.ok(FLAGS.includes(c.flag));
  assert.equal(ROUTES.find((r) => r.id === 'projects.archive')!.rule.allowArchived, true);
});
test('only post-cutover routes are public-facing new features', () => {
  const pc = ROUTES.filter((r) => r.rule.rollout === 'post-cutover').map((r) => r.id);
  assert.ok(pc.includes('forms.intake') && pc.includes('domains.create'));
});
test('#14 malformed %, "." / ".." ids and encoded slashes do not match (404, never a 500)', () => {
  for (const p of ['/projects/%E0%A4%A/tasks', '/projects/../tasks', '/projects/./tasks', '/projects/a%2Fb/tasks']) assert.equal(matchRoute('GET', p), undefined, p);
  assert.equal(matchRoute('GET', '/projects/p%201/tasks')?.params.p, 'p 1');
});
test('projects.list uses ORGMEMBER and global routes no longer opt out of OPT', () => {
  assert.ok(ROUTES.find((r) => r.id === 'projects.list')!.rule.any.some((c) => c.t === 'ORGMEMBER'));
  assert.equal(ROUTES.find((r) => r.id === 'invites.create')!.rule.opt, undefined);
});
