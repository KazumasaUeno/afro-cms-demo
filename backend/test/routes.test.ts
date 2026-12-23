import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROUTES, matchRoute, ruleFor, FLAGS, PROJECT_CREATE_STEPS } from '../contracts/index.ts';
import type { RouteSpec } from '../contracts/index.ts';

const sample = (p: string) => p.replace(/\{[a-zA-Z]+\}/g, 'x1');
const get = (id: string): RouteSpec => ROUTES.find((r) => r.id === id)!;

test('every route has a non-empty rule, or is explicitly public', () => {
  for (const r of ROUTES) {
    assert.ok(r.rule.credentials.length > 0, `${r.id} has no credential steps`);
    if (r.rule.public) { assert.deepEqual(r.rule.any, [], r.id); assert.deepEqual(r.rule.credentials.map((c) => c.use), ['none'], r.id); continue; }
    assert.ok(r.rule.any.length > 0, `${r.id} has no clauses`);
    assert.ok(r.rule.credentials.every((c) => c.use !== 'none'), r.id);
  }
});
test('route ids are unique and (method,path) is unambiguous', () => {
  assert.equal(new Set(ROUTES.map((r) => r.id)).size, ROUTES.length);
  assert.equal(new Set(ROUTES.map((r) => `${r.method} ${r.path}`)).size, ROUTES.length);
  for (const r of ROUTES) assert.equal(matchRoute(r.method, sample(r.path))?.spec.id, r.id, `${r.method} ${r.path} resolves to itself (literal beats param)`);
});
test('#12 route id naming rule: <path nouns, params dropped, hyphen->lowerCamel>.<action>; action consistent with the method', () => {
  const camel = (s: string) => s.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase());
  for (const r of ROUTES) {
    assert.match(r.id, /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/, r.id);
    const [pathPart, verb] = r.path.split(':') as [string, string | undefined];
    const nouns = pathPart.split('/').filter((s) => s && !s.startsWith('{')).map(camel);
    const parts = r.id.split('.');
    const action = parts.pop() as string;
    assert.deepEqual(parts, nouns, `${r.id}: nouns must equal the path nouns ${nouns.join('.')}`);
    if (verb !== undefined) assert.equal(action, verb, `${r.id}: custom verb`);
    else if (r.method === 'GET') assert.ok(action === 'get' || action === 'list', r.id);
    else assert.equal(action, { POST: 'create', PUT: 'put', PATCH: 'update', DELETE: 'delete' }[r.method], r.id);
    if (r.method === 'GET' && r.path.endsWith('}')) assert.equal(action, 'get', `${r.id}: path ends with a param`);
    assert.equal(r.paged, r.method === 'GET' && action === 'list', `${r.id}: paged iff list`);
  }
});
test('#7 per-route flags: writes need an idempotency key unless exempt with a reason; versioned routes return the new version', () => {
  for (const r of ROUTES) {
    if (r.method === 'GET') assert.equal(r.idempotency, 'none', r.id);
    else if (r.idempotency === 'none') assert.ok(r.idemExempt && r.idemExempt.length > 10, `${r.id}: exempt write needs a reason`);
    else assert.equal(r.idemExempt, undefined, r.id);
    if (r.ifMatch === 'required') { assert.ok(r.returnsVersion, r.id); assert.ok(r.method === 'PUT' || r.method === 'PATCH', `${r.id}: If-Match-Version on PUT/PATCH only`); }
  }
  // signed-URL / token routes must not be wrapped in idempotency (idemPutOp would 500)
  for (const id of ['projects.uploads.create', 'projects.design.refine.export', 'projects.forms.submissions.export']) assert.equal(get(id).idempotency, 'none', id);
  for (const id of ['projects.cms.pages.put', 'projects.requirements.put', 'projects.schedule.put', 'projects.sitemap.put', 'projects.design.answers.put']) assert.equal(get(id).ifMatch, 'required', id);
});
test('#2 async routes (> 30 s today) are marked and every one has a job status route', () => {
  const asyncIds = ROUTES.filter((r) => r.async).map((r) => r.id).sort();
  for (const id of ['projects.design.submitStudio', 'projects.design.refine.submit', 'projects.cms.assets.finalize', 'admin.cms.tick.run', 'present.runs.create', 'projects.aiDrafts.generate']) assert.ok(asyncIds.includes(id), id);
  for (const r of ROUTES.filter((x) => x.async)) assert.ok(r.rule.write, `${r.id}: async implies write`);
  assert.equal(get('present.jobs.get').rule.credentials[0]?.use, 'global'); // present jobs: no project
  assert.ok(get('present.jobs.get').rule.handlerChecks?.includes('caller'));
  assert.equal(get('projects.jobs.get').rule.tenant, 'project');
});
test('unknown route / method => no rule (caller denies)', () => {
  assert.equal(ruleFor('GET', '/nope'), undefined);
  assert.equal(ruleFor('DELETE', '/projects/p1'), undefined);
  assert.equal(ruleFor('GET', '/projects/p1/../admin/usage'), undefined);
  assert.equal(ruleFor('GET', '/projects/p1/members/extra'), undefined);
});
test('params extracted; custom verbs matched', () => {
  assert.deepEqual(matchRoute('POST', '/projects/p9/requirements:approve')?.params, { p: 'p9' });
  assert.equal(matchRoute('POST', '/projects/p9/requirements:approve')?.spec.id, 'projects.requirements.approve');
});
test('security-critical rules', () => {
  const only = (id: string) => get(id).rule.any.map((c) => c.t + (c.t === 'C' ? `:${c.flag}` : '')).join(',');
  assert.equal(only('projects.requirements.approve'), 'C:can_approve');
  assert.equal(only('projects.requirements.proxyApprove'), 'ADM');
  assert.equal(only('projects.design.refine.export'), 'ADM,DEVi');
  assert.equal(only('projects.schedule.internal.get'), 'ADM,DEV');
  assert.equal(only('admin.usage.get'), 'ADM');
  assert.equal(only('users.unlock'), 'ADM');
  assert.equal(only('projects.publishTarget.put'), 'ADM');
  assert.equal(only('projects.design.withdraw'), 'ADM,DEVi');
  // project-scoped routes use the tenant credential only; the sole exceptions run the declared reserved->tenant->active steps / DOMAIN# writes
  const WITH_GLOBAL_STEPS = new Set(['projects.domains.create', 'projects.members.put']);
  for (const r of ROUTES.filter((x) => x.rule.tenant === 'project' && x.rule.credentials.some((c) => c.use === 'global'))) assert.ok(WITH_GLOBAL_STEPS.has(r.id), r.id);
});
test('#6 credentials are ordered steps: projects.create = global reserve -> tenant Tx -> global activate; users.update = global then per-org tenant permgen', () => {
  const pc = get('orgs.projects.create').rule.credentials;
  assert.deepEqual(pc.map((c) => c.use), ['global', 'tenant', 'global']);
  assert.equal(pc, PROJECT_CREATE_STEPS);
  assert.ok(pc[0]!.does.includes('attribute_not_exists') && pc[0]!.does.includes('reserved') && pc[0]!.does.includes('deriveProjectId'));
  assert.ok(pc[1]!.onFailure?.includes('projectReservationSweep') && pc[1]!.onFailure.includes('1 h'));
  assert.deepEqual(get('projects.diagnoses.createFollowUp').rule.credentials.map((c) => c.use), ['tenant']); // amend-4: no SITEKEY#, no new project
  const uu = get('users.update').rule.credentials;
  assert.deepEqual(uu.map((c) => c.use), ['global', 'tenant']);
  assert.equal(uu[1]!.perOrg, true);
  // projects.list: alternatives by role, not a sequence
  assert.deepEqual(get('projects.list').rule.credentials.map((c) => `${c.use}:${c.forRole}`), ['global:staff', 'tenant:client']);
  for (const r of ROUTES) for (const c of r.rule.credentials) if (c.perOrg) assert.equal(c.use, 'tenant', r.id); // a per-org Tx can only be a tenant credential
});
test('all clause flags are known; archive route may write archived projects', () => {
  for (const r of ROUTES) for (const c of r.rule.any) if (c.t === 'C') assert.ok(FLAGS.includes(c.flag));
  assert.equal(get('projects.archive').rule.allowArchived, true);
});
test('only post-cutover routes are public-facing new features', () => {
  const pc = ROUTES.filter((r) => r.rule.rollout === 'post-cutover').map((r) => r.id);
  assert.ok(pc.includes('public.forms.submissions.create') && pc.includes('projects.domains.create'));
});
test('#14 malformed %, "." / ".." ids and encoded slashes do not match (404, never a 500)', () => {
  for (const p of ['/projects/%E0%A4%A/tasks', '/projects/../tasks', '/projects/./tasks', '/projects/a%2Fb/tasks']) assert.equal(matchRoute('GET', p), undefined, p);
  assert.equal(matchRoute('GET', '/projects/p%201/tasks')?.params.p, 'p 1');
});
test('projects.list uses ORGMEMBER and global routes no longer opt out of OPT', () => {
  assert.ok(get('projects.list').rule.any.some((c) => c.t === 'ORGMEMBER'));
  assert.equal(get('invites.create').rule.opt, undefined);
});
test('#10 design/{sid} does not swallow its sibling literals (literal precedence + reserved words)', () => {
  const P = '/projects/p1/design';
  assert.equal(matchRoute('GET', `${P}/refine`)?.spec.id, 'projects.design.refine.get');
  assert.equal(matchRoute('GET', `${P}/refine/audit`)?.spec.id, 'projects.design.refine.audit.get');
  assert.equal(matchRoute('GET', `${P}/s1`)?.spec.id, 'projects.design.get');
  assert.equal(matchRoute('PUT', `${P}/s1/memo`)?.spec.id, 'projects.design.memo.put');
  assert.equal(matchRoute('PUT', `${P}/answers`)?.spec.id, 'projects.design.answers.put');
  // reserved literals are never a sid, for any method:
  assert.equal(matchRoute('GET', `${P}/versions`), undefined);
  assert.equal(matchRoute('GET', `${P}/answers`), undefined);
  assert.equal(matchRoute('PUT', `${P}/refine/memo`), undefined);
  assert.equal(matchRoute('PUT', `${P}/versions/memo`), undefined);
  // every literal segment that follows `/design/` anywhere in the table must be reserved for sid
  const lit = new Set<string>();
  for (const r of ROUTES) { const m = /\/design\/([a-zA-Z-]+)(?=[/:]|$)/.exec(r.path); if (m) lit.add(m[1] as string); }
  for (const l of lit) assert.ok(get('projects.design.get').reserved?.sid?.includes(l), `${l} must be reserved`);
});
test('#1 required new routes exist (review list)', () => {
  const ids = new Set(ROUTES.map((r) => r.id));
  for (const id of [
    'users.unlock', 'orgs.create', 'orgs.list', 'orgs.members.enable', 'projects.sitemap.put', 'projects.design.answers.put', 'projects.design.submit', 'projects.design.submitStudio',
    'projects.design.withdraw', 'projects.design.refine.submit', 'projects.design.refine.withdraw', 'projects.build.approve', 'projects.build.proxyApprove', 'projects.quality.na.put',
    'projects.quality.complete', 'projects.aiDrafts.put', 'projects.cms.assets.finalize', 'projects.cms.assets.delete', 'projects.publishTarget.put', 'admin.cms.tick.run',
    'projects.diagnoses.create', 'projects.diagnoses.share', 'projects.diagnoses.createFollowUp', 'present.runs.create', 'present.runs.submitHearing', 'present.runs.retryStage',
    'present.runs.delete', 'present.runs.avatar.put', 'present.runs.photo.put', 'projects.studioAi.targets.put', 'projects.studioAi.runs.create', 'projects.studioAi.pages.delete',
    'projects.studioAi.style.reset', 'projects.studioAi.purge', 'present.jobs.get', 'me.orgs.list',
  ]) assert.ok(ids.has(id), id);
});
