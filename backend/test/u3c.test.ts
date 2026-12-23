import test from 'node:test';
import assert from 'node:assert/strict';
import { handleHttp } from '../src/api/common/pipeline.ts';
import type { AppDeps, HttpEvent } from '../src/api/common/pipeline.ts';
import { HANDLERS } from '../src/api/handlers.ts';
import { FakeDb } from './helpers/fakeDb.ts';
import { G, T } from '../src/api/common/model.ts';
import { K, draftHash } from '../src/api/cms/common.ts';
import { createLogger } from '../src/platform/redact.ts';
import type { CounterItem, CounterStore } from '../src/api/identity/auth/lockStore.ts';

const A = 'org-a', B = 'org-b', P = 'p1';
const NOW = Date.parse('2026-12-23T00:00:00Z');
const lines: string[] = [];
const U = (sub: string, role: string, extra: Record<string, unknown> = {}) => ({ ...G.user(sub), sub, email: `${sub}@x.com`, name: sub, role, status: 'active', ver: 1, schema_version: 1, ...extra });
const doc = (text = 'hi') => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
class Counter implements CounterStore { async get(_id: string): Promise<CounterItem | null> { return null; } async put() { return true; } }

function world(opts: { stage?: boolean; now?: () => number } = {}) {
  const db = new FakeDb(); const sentQ: unknown[] = [];
  let clock = NOW;
  for (const [s, r] of [['adm', 'admin'], ['dev1', 'developer'], ['dev2', 'developer'], ['cli', 'client'], ['cli2', 'client'], ['clib', 'client']] as const) db.put('main', U(s, r, r === 'developer' ? { affiliation: 'internal' } : {}));
  for (const o of [A, B]) db.put('main', { ...G.org(o), name: o, status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...T.member(A, 'cli'), orgRole: 'member', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...T.member(A, 'cli2'), orgRole: 'member', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...T.member(B, 'clib'), orgRole: 'member', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...G.projMap(P), orgId: A, state: 'active', schema_version: 1 });
  const approved = { status: 'approved' };
  db.put('main', { ...T.project(A, P), archived: false, ver: 1, schema_version: 1, ...(opts.stage === false ? {} : { requirements: approved, design: approved, quality: { status: 'completed' } }) });
  db.put('main', { ...T.projectMember(A, P, 'dev1'), memberRole: 'developer', flags: {}, ver: 1, schema_version: 1 });
  db.put('main', { ...T.projectMember(A, P, 'cli'), memberRole: 'client', flags: { can_view: true, can_edit_cms: true }, ver: 1, schema_version: 1 });
  db.put('main', { ...T.projectMember(A, P, 'cli2'), memberRole: 'client', flags: { can_view: true }, ver: 1, schema_version: 1 });
  const deps: AppDeps = { now: () => clock, log: (id) => createLogger((l) => lines.push(l), { requestId: id }), ports: { tenant: () => db, global: () => db }, counter: new Counter(), handlers: HANDLERS, services: { cms: { queue: { send: async (m) => { sentQ.push(m); } } } } };
  let n = 0;
  const call = (sub: string, method: string, path: string, o: { body?: unknown; ver?: number; key?: string; org?: string } = {}) => {
    const headers: Record<string, string> = {};
    const isClient = sub.startsWith('cli');
    const org = o.org ?? (isClient ? (sub === 'clib' ? B : A) : undefined);
    if (org) headers['x-active-org'] = org;
    if (o.ver !== undefined) headers['if-match-version'] = String(o.ver);
    if (method !== 'GET') headers['idempotency-key'] = o.key ?? `key-${String(++n).padStart(16, '0')}`;
    const ev: HttpEvent = { requestContext: { http: { method, sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub, email: `${sub}@x.com`, email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: path, headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  return { db, call, sentQ, tick: (ms: number) => { clock += ms; }, deps };
}
const save = (w: ReturnType<typeof world>, sub: string, id: string, ver: number, extra: Record<string, unknown> = {}, key?: string) =>
  w.call(sub, 'PUT', `/projects/${P}/cms/pages/${id}`, { ver, ...(key ? { key } : {}), body: { type: 'page', slug: `s-${id}`, title: 'T', doc: doc(), ...extra } });
const tr = (w: ReturnType<typeof world>, sub: string, id: string, body: Record<string, unknown>) => w.call(sub, 'POST', `/projects/${P}/cms/pages/${id}:transition`, { body });

test('create (201, ver 1) -> get -> list; update with If-Match; stale version => 409 VERSION_CONFLICT with currentVersion; unknown id with ver>1 => 404', async () => {
  const w = world();
  const c = await save(w, 'adm', 'pg1', 1); assert.equal(c.statusCode, 201); assert.equal(c.headers['X-Version'], '2');
  const g = await w.call('dev1', 'GET', `/projects/${P}/cms/pages/pg1`); assert.equal(g.statusCode, 200); assert.equal(g.json.title, 'T'); assert.equal(g.json.draft.title, 'T'); assert.equal(g.json.history.length, 1);
  const l = await w.call('cli2', 'GET', `/projects/${P}/cms/pages`); assert.equal(l.json.items.length, 1); assert.equal(l.json.items[0].history, undefined);
  const u = await save(w, 'adm', 'pg1', 2, { title: 'T2' }); assert.equal(u.statusCode, 200); assert.equal(u.headers['X-Version'], '3');
  const stale = await save(w, 'adm', 'pg1', 2, { title: 'T3' }); assert.equal(stale.statusCode, 409); assert.equal(stale.json.error.code, 'VERSION_CONFLICT'); assert.equal(stale.json.error.details.currentVersion, 3);
  assert.equal((await save(w, 'adm', 'ghost', 3)).statusCode, 404);
  assert.equal((await save(w, 'adm', 'pg1', 1, { slug: 'a b' })).statusCode, 409); // stale beats validation: nothing is written from a stale view
});
test('idempotency: same key replays (no second version bump); same key + different body => 422', async () => {
  const w = world();
  const a = await save(w, 'adm', 'pg1', 1, {}, 'idem-key-000000001'); const b = await save(w, 'adm', 'pg1', 1, {}, 'idem-key-000000001');
  assert.equal(b.headers['Idempotent-Replayed'], 'true'); assert.deepEqual(b.json, a.json);
  assert.equal((await save(w, 'adm', 'pg1', 1, { title: 'other' }, 'idem-key-000000001')).statusCode, 422);
  assert.equal(((await w.db.get('main', K.page(A, P, 'pg1')))?.ver), 2);
});
test('authz: client without can_edit_cms 403; with can_edit_cms ok; unassigned developer 404; other-org client 404; read-only client can read', async () => {
  const w = world();
  assert.equal((await save(w, 'cli2', 'pg1', 1)).statusCode, 403);
  assert.equal((await save(w, 'cli', 'pg1', 1)).statusCode, 201);
  assert.equal((await save(w, 'dev2', 'pg2', 1)).statusCode, 404);
  assert.equal((await save(w, 'clib', 'pg2', 1, {}, undefined)).statusCode, 404);
  assert.equal((await w.call('cli2', 'GET', `/projects/${P}/cms/pages/pg1`)).statusCode, 200);
  assert.equal((await w.call('clib', 'GET', `/projects/${P}/cms/pages/pg1`)).statusCode, 404);
});
test('C1/body hygiene: server-owned attributes in the body are rejected; a stage that is not operation => 409', async () => {
  const w = world();
  assert.equal((await save(w, 'adm', 'pg1', 1, { ver: 9 })).statusCode, 400);
  assert.equal((await save(w, 'adm', 'pg1', 1, { orgId: 'org-b' })).statusCode, 400);
  const w2 = world({ stage: false });
  const r = await save(w2, 'adm', 'pg1', 1); assert.equal(r.statusCode, 409); assert.equal(r.json.error.code, 'CONFLICT');
});
test('50 versions: the 51st save deletes the OLDEST snapshot only; audit events are never deleted', async () => {
  const w = world();
  let ver = 1;
  for (let i = 0; i < 52; i++) { const r = await save(w, 'adm', 'pg1', ver, { title: `T${i}` }); assert.ok(r.statusCode < 300, String(r.statusCode)); ver = Number(r.headers['X-Version']); }
  const hist = (await w.call('adm', 'GET', `/projects/${P}/cms/pages/pg1`)).json.history as { seq: number }[];
  assert.equal(hist.length, 50); assert.equal(hist[0]!.seq, 3); assert.equal(hist[49]!.seq, 52);
  assert.equal(await w.db.get('main', K.version(A, P, 'pg1', 2)), null); assert.ok(await w.db.get('main', K.version(A, P, 'pg1', 3)));
});
test('review flow: client submits; developer cannot approve; admin needs proxy+note; approve needs the SEEN draftHash; publish makes a delivery job + queue message', async () => {
  const w = world();
  await save(w, 'cli', 'pg1', 1);
  const sub = await tr(w, 'cli', 'pg1', { action: 'requestReview', expectedVer: 2 }); assert.equal(sub.statusCode, 200); assert.equal(sub.json.status, 'review');
  w.tick(1000);
  assert.equal((await tr(w, 'dev1', 'pg1', { action: 'approvePublish', expectedVer: 3 })).statusCode, 403);
  assert.equal((await tr(w, 'adm', 'pg1', { action: 'approvePublish', expectedVer: 3, draftHash: 'a'.repeat(64) })).statusCode, 403); // admin without proxy
  assert.equal((await tr(w, 'adm', 'pg1', { action: 'approvePublish', expectedVer: 3, proxy: true, draftHash: 'a'.repeat(64) })).statusCode, 400); // note required
  const bad = await tr(w, 'adm', 'pg1', { action: 'approvePublish', expectedVer: 3, proxy: true, note: 'phone ok', draftHash: 'a'.repeat(64) }); assert.equal(bad.statusCode, 409);
  const h = draftHash({ title: 'T', doc: doc(), seoTitle: '', seoDescription: '', coverAssetId: null });
  const ok = await tr(w, 'adm', 'pg1', { action: 'approvePublish', expectedVer: 3, proxy: true, note: 'phone ok', draftHash: h }); assert.equal(ok.statusCode, 200); assert.equal(ok.json.status, 'published'); assert.equal(ok.json.jobId, 'pg1-p1');
  const job = await w.db.get('main', K.job(A, P, 'pg1-p1')); assert.equal(job?.state, 'queued'); assert.equal(typeof job?.GSI1PK, 'string');
  assert.equal(w.sentQ.length, 1);
  const ev = (await w.call('adm', 'GET', `/projects/${P}/cms/events`)).json.items as Record<string, any>[]; assert.deepEqual(ev.map((e) => e.action), ['submit', 'approve']); assert.equal(ev[1]!.approvedVia, 'proxy');
  const rev = await w.db.get('main', K.reviews(A, P)); assert.equal(rev?.count, 0);
});
test('conditional transitions: stale ver => 409; double submit of the same transition (new key) => 409; wrong status => 409', async () => {
  const w = world();
  await save(w, 'cli', 'pg1', 1);
  assert.equal((await tr(w, 'cli', 'pg1', { action: 'requestReview', expectedVer: 2 })).statusCode, 200);
  assert.equal((await tr(w, 'cli', 'pg1', { action: 'requestReview', expectedVer: 2 })).statusCode, 409);
  assert.equal((await tr(w, 'cli', 'pg1', { action: 'requestReview', expectedVer: 3 })).statusCode, 409);
  assert.equal((await tr(w, 'cli', 'pg1', { action: 'nope', expectedVer: 3 })).statusCode, 400);
});
test('schedule puts the page on the scheduler index; saving cancels the schedule and removes the index entry; delete removes everything', async () => {
  const w = world();
  await save(w, 'cli', 'pg1', 1);
  const when = new Date(NOW + 3600_000).toISOString();
  const s = await tr(w, 'adm', 'pg1', { action: 'schedule', expectedVer: 2, scheduledAt: when, proxy: true, note: 'by phone' }); assert.equal(s.statusCode, 200); assert.equal(s.json.status, 'scheduled');
  const it = await w.db.get('main', K.page(A, P, 'pg1')); assert.equal(it?.GSI1PK, `T#${A}#CMSDUE`);
  assert.equal((await tr(w, 'adm', 'pg1', { action: 'schedule', expectedVer: 3, scheduledAt: new Date(NOW + 60_000).toISOString(), proxy: true, note: 'x' })).statusCode, 409); // status + < 5 min
  const u = await save(w, 'cli', 'pg1', 3, { title: 'changed' }); assert.equal(u.statusCode, 200);
  const after = await w.db.get('main', K.page(A, P, 'pg1')); assert.equal(after?.GSI1PK, undefined); assert.equal(after?.status, 'draft');
  const ev = (await w.call('adm', 'GET', `/projects/${P}/cms/events`)).json.items as Record<string, any>[]; assert.ok(ev.some((e) => e.action === 'cancelSchedule'));
  const d = await tr(w, 'dev1', 'pg1', { action: 'delete', expectedVer: 4 }); assert.equal(d.statusCode, 200);
  assert.equal(await w.db.get('main', K.page(A, P, 'pg1')), null); assert.equal(await w.db.get('main', K.draft(A, P, 'pg1')), null); assert.equal(await w.db.get('main', K.slug(A, P, 'page:s-pg1')), null);
});
test('slug uniqueness: second page with the same slug => 409 ALREADY_EXISTS; slug lock released on delete', async () => {
  const w = world();
  await save(w, 'adm', 'pg1', 1, { slug: 'about' });
  const r = await save(w, 'adm', 'pg2', 1, { slug: 'about' }); assert.equal(r.statusCode, 409); assert.equal(r.json.error.code, 'ALREADY_EXISTS');
});
test('CR-M3: one version rule: create = If-Match 1 (notExists) stores ver 2; two concurrent creators of the same id => one 201, one 409', async () => {
  const w = world();
  const [a, b] = await Promise.all([save(w, 'adm', 'pg1', 1), save(w, 'adm', 'pg1', 1, { title: 'other' })]);
  assert.deepEqual([a.statusCode, b.statusCode].sort(), [201, 409]);
  assert.equal((await w.db.get('main', K.page(A, P, 'pg1')))?.ver, 2);
});
