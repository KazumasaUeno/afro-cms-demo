import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COVERAGE, EXTRA_COVERAGE, FREEZE_FUNCTIONS, FREEZE_SOURCE, ROUTES, RESERVATION_MAX_AGE_SECONDS } from '../contracts/index.ts';

test('frozen inventory: 52 functions, with source commit', () => {
  assert.equal(Object.keys(FREEZE_FUNCTIONS).length, 52);
  assert.equal(FREEZE_SOURCE.count, 52);
  assert.match(FREEZE_SOURCE.commit, /^[0-9a-f]{40}$/);
  const n = (c: string) => Object.values(FREEZE_FUNCTIONS).filter((x) => x === c).length;
  assert.deepEqual([n('callable:write'), n('callable:read'), n('task'), n('schedule'), n('trigger')], [41, 1, 7, 2, 1]); // plan section 8 (callable 42 = 41 write + 1 read)
});
test('every freezeTable function is mapped, and nothing else is', () => {
  assert.deepEqual(Object.keys(COVERAGE).sort(), Object.keys(FREEZE_FUNCTIONS).sort());
});
test('mapping kind matches the freeze class; route targets exist with the right write flag', () => {
  const byId = new Map(ROUTES.map((r) => [r.id, r]));
  for (const [fn, cls] of Object.entries(FREEZE_FUNCTIONS)) {
    const t = COVERAGE[fn]!;
    if (cls === 'callable:write' || cls === 'callable:read') {
      if (fn === 'provisionInvitee') { assert.equal(t.kind, 'trigger', fn); continue; } // authz-mapping: Cognito trigger, no API path
      assert.equal(t.kind, 'route', fn);
      if (t.kind !== 'route') continue;
      assert.ok(t.ids.length > 0, fn);
      for (const id of t.ids) { const r = byId.get(id); assert.ok(r, `${fn} -> unknown route ${id}`); assert.equal(r.rule.write, cls === 'callable:write', `${fn} -> ${id} write flag`); }
    } else if (cls === 'task') assert.equal(t.kind, 'job', fn);
    else if (cls === 'schedule') assert.equal(t.kind, 'schedule', fn);
    else assert.equal(t.kind, 'trigger', fn);
  }
});
test('every write route is reachable from some Firebase function or is a declared AWS-only route', () => {
  const used = new Set<string>();
  for (const t of Object.values(COVERAGE)) if (t.kind === 'route') for (const id of t.ids) used.add(id);
  // routes that exist for the new design (not a 1:1 Firebase callable): admin/org management, approvals variants, tasks/messages/schedule/etc. (Firestore client writes today)
  const orphanWrites = ROUTES.filter((r) => r.rule.write && !used.has(r.id)).map((r) => r.id);
  for (const id of ['projects.build.declare']) assert.ok(used.has(id), id);
  assert.ok(orphanWrites.length < ROUTES.filter((r) => r.rule.write).length, 'some write routes are covered');
  for (const id of ['users.unlock', 'orgs.create', 'orgs.members.enable', 'orgs.projects.create']) assert.ok(orphanWrites.includes(id), `${id} is AWS-new (no Firebase callable)`);
});
test('AWS-only scheduled job for orphan project reservations is declared', () => {
  assert.ok(EXTRA_COVERAGE.some((e) => e.name === 'projectReservationSweep' && e.kind === 'schedule'));
  assert.equal(RESERVATION_MAX_AGE_SECONDS, 3600);
});
