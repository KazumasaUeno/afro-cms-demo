// Every contract route id must have a registered handler (api/handlers.ts HANDLERS, which merges identity/project/cms/ops/draft/diagnosis/studio/present),
// or be listed in NOT_YET with the owning unit. A route without handler answers 404 in production: this test makes the gap visible.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ROUTES } from '../contracts/routes.ts';
import { HANDLERS } from '../src/api/handlers.ts';

/** routeId -> owner unit. Shrink only. */
const NOT_YET: Record<string, string> = {
  'projects.design.submit': 'U3b design (submitDesign: in-house review request; mirror of design.submitStudio)',
  'admin.usage.get': 'U3e/ops (usage dashboard; no frontend part 2 need)',
  'projects.documents.list': 'post-cutover (rollout) - U3c cms documents',
  'projects.forms.list': 'post-cutover (rollout) - U3c forms',
  'projects.forms.submissions.list': 'post-cutover (rollout) - U3c forms',
  'projects.forms.submissions.export': 'post-cutover (rollout) - U3c forms',
  'public.forms.submissions.create': 'post-cutover (rollout) - U3c forms intake Lambda',
  'projects.domains.list': 'post-cutover (rollout) - U3c domains',
  'projects.domains.create': 'post-cutover (rollout) - U3c domains',
  'orgs.settings.get': 'post-cutover (rollout) - U2 org settings',
  'orgs.settings.put': 'post-cutover (rollout) - U2 org settings',
};

test('every contract route has a handler or is listed in NOT_YET', () => {
  const missing = ROUTES.filter((r) => !HANDLERS[r.id] && !(r.id in NOT_YET)).map((r) => r.id);
  assert.deepEqual(missing, [], `routes without handler: ${missing.join(', ')}`);
});
test('NOT_YET lists only routes that really lack a handler (no stale entries)', () => {
  for (const id of Object.keys(NOT_YET)) { assert.ok(ROUTES.some((r) => r.id === id), `${id} not in contract`); assert.ok(!HANDLERS[id], `${id} now has a handler: remove from NOT_YET`); }
});
test('every handler id belongs to a contract route', () => {
  const ids = new Set(ROUTES.map((r) => r.id));
  const extra = Object.keys(HANDLERS).filter((k) => !ids.has(k));
  assert.deepEqual(extra, []);
});
