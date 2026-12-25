// projects.list / projects.get (ProjectDoc shape + visibility parity), projects.update / archive, users.list locked, messages authorUid.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleHttp } from '../src/api/common/pipeline.ts';
import type { AppDeps, HttpEvent } from '../src/api/common/pipeline.ts';
import { HANDLERS } from '../src/api/handlers.ts';
import { FakeDb } from './helpers/fakeDb.ts';
import { G, T } from '../src/api/common/model.ts';
import type { CounterItem, CounterStore } from '../src/api/identity/auth/lockStore.ts';
import { nameHash } from '../src/api/identity/auth/lockStore.ts';
import { createLogger } from '../src/platform/redact.ts';
import { K } from '../src/api/project/common.ts';

const A = 'org-a', B = 'org-b';
const NOW = Date.parse('2026-12-25T00:00:00Z');
const U = (sub: string, role: string, extra: Record<string, unknown> = {}) => ({ ...G.user(sub), sub, email: `${sub}@x.com`, name: sub, role, status: 'active', ver: 1, schema_version: 1, GSI2PK: 'USER#LIST', GSI2SK: `USER#${sub}`, ...extra });
class Counter implements CounterStore {
  m = new Map<string, CounterItem>();
  async get(id: string) { return this.m.get(id) ?? null; }
  async put(i: CounterItem, v: number | null) { const c = this.m.get(i.PK); if ((v === null) !== (c === undefined) || (c && c.ver !== v)) return false; this.m.set(i.PK, i); return true; }
}
function world() {
  const db = new FakeDb(); const counter = new Counter(); let n = 0;
  for (const [s, r, x] of [['adm', 'admin', {}], ['dev1', 'developer', { affiliation: 'internal' }], ['dev2', 'developer', { affiliation: 'internal' }], ['own', 'client', {}], ['cli', 'client', {}], ['nov', 'client', {}], ['out', 'client', {}]] as const) db.put('main', U(s, r, x));
  for (const o of [A, B]) db.put('main', { ...G.org(o), name: o, status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...T.member(A, 'own'), orgRole: 'owner', status: 'active', ver: 1, schema_version: 1 });
  for (const u of ['cli', 'nov']) db.put('main', { ...T.member(A, u), orgRole: 'member', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...T.member(B, 'out'), orgRole: 'member', status: 'active', ver: 1, schema_version: 1 });
  const proj = (o: string, p: string, at: string, extra: Record<string, unknown> = {}) => {
    db.put('main', { ...G.projMap(p), orgId: o, state: 'active', schema_version: 1 });
    db.put('main', { ...T.project(o, p), entity: 'PROJECT', clientName: `c-${p}`, siteName: `s-${p}`, siteUrl: `https://${p}.example.com`, industry: 'ind', accent: '#123', archived: false, requirements: { status: 'draft', revision: 0 }, ver: 3, createdBy: 'dev1', createdAt: at, updatedAt: at, schema_version: 1, GSI1PK: `T#${o}#PROJECTS`, GSI1SK: `${at}#${p}`, ...extra });
    db.put('main', { PK: `PROJ#${p}`, SK: 'FEED', entity: 'FEED_PROJECT', orgId: o, projectId: p, GSI2PK: 'PROJECTS', GSI2SK: `${at}#${o}#${p}`, schema_version: 1 });
    db.put('main', { ...K(o, p, 'MEMBERS'), ver: 1, schema_version: 1 });
  };
  const member = (o: string, p: string, u: string, role: string, flags: Record<string, boolean> = {}) => {
    db.put('main', { ...T.projectMember(o, p, u), uid: u, memberRole: role, flags, ver: 1, schema_version: 1 });
    db.put('main', { ...G.userProject(u, p), entity: 'USER_PROJECT_COPY', orgId: o, projectId: p, memberRole: role, schema_version: 1 });
  };
  proj(A, 'p1', '2026-12-01T00:00:00.000Z', { schedule: { status: 'draft', revision: 0 } });
  proj(A, 'p2', '2026-12-02T00:00:00.000Z');
  proj(A, 'p3', '2026-12-03T00:00:00.000Z');
  proj(B, 'p4', '2026-12-04T00:00:00.000Z');
  member(A, 'p1', 'dev1', 'developer'); member(A, 'p2', 'dev1', 'developer'); member(A, 'p3', 'dev2', 'developer'); member(B, 'p4', 'dev2', 'developer');
  member(A, 'p1', 'cli', 'client', { can_view: true }); member(A, 'p2', 'cli', 'client', { can_view: false }); member(A, 'p1', 'nov', 'client', {}); // nov: no can_view
  member(B, 'p4', 'out', 'client', { can_view: true });
  db.put('main', { ...K(A, 'p1', 'CONSULT'), count: 2, lastAt: '2026-12-20T00:00:00.000Z', lastSide: 'client', lastName: 'cli', lastAtMs: 1 });
  // a message in the audit table
  db.put('audit', { PK: 'T#org-a#P#p1', SK: 'MSG#000001', entity: 'MSG', seq: 1, text: 'hi', authorName: 'cli', actorUid: 'cli', side: 'client', at: '2026-12-20T00:00:00.000Z' });
  const deps: AppDeps = { now: () => NOW, log: (id) => createLogger(() => {}, { requestId: id }), ports: { tenant: () => db, global: () => db }, counter, handlers: HANDLERS, services: {} };
  const call = (sub: string, method: string, path: string, o: { body?: unknown; ifMatch?: number; org?: string } = {}) => {
    const headers: Record<string, string> = { 'idempotency-key': `key-${String(++n).padStart(16, '0')}` };
    if (['own', 'cli', 'nov'].includes(sub)) headers['x-active-org'] = o.org ?? A;
    if (sub === 'out') headers['x-active-org'] = B;
    if (o.ifMatch !== undefined) headers['if-match-version'] = String(o.ifMatch);
    const ev: HttpEvent = { requestContext: { http: { method, sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub, email: `${sub}@x.com`, email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: path.split('?')[0], ...(path.includes('?') ? { queryStringParameters: Object.fromEntries(new URLSearchParams(path.split('?')[1])) } : {}), headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  return { db, call, counter };
}
const ids = (r: { json: Record<string, any> }): string[] => r.json.items.map((x: any) => x.id).sort();

test('projects.list: admin sees every org, developer only assigned, client only can_view of the active org, org owner all of the org', async () => {
  const w = world();
  assert.deepEqual(ids(await w.call('adm', 'GET', '/projects')), ['p1', 'p2', 'p3', 'p4']);
  assert.deepEqual(ids(await w.call('dev1', 'GET', '/projects')), ['p1', 'p2']);
  assert.deepEqual(ids(await w.call('dev2', 'GET', '/projects')), ['p3', 'p4']);
  assert.deepEqual(ids(await w.call('cli', 'GET', '/projects')), ['p1']); // p2 can_view=false
  assert.deepEqual(ids(await w.call('nov', 'GET', '/projects')), []);
  assert.deepEqual(ids(await w.call('own', 'GET', '/projects')), ['p1', 'p2', 'p3']);
  assert.deepEqual(ids(await w.call('out', 'GET', '/projects')), ['p4']);
});
test('projects.list: a client sending another org as active org is refused (membership is verified)', async () => {
  const w = world();
  const r = await w.call('cli', 'GET', '/projects', { org: B });
  assert.ok(r.statusCode === 404 || r.statusCode === 403, String(r.statusCode));
});
test('projects.list: paging with nextCursor covers every project exactly once', async () => {
  const w = world();
  for (const who of ['adm', 'own']) {
    const seen: string[] = []; let cursor: string | undefined;
    do {
      const r = await w.call(who, 'GET', `/projects?limit=1${cursor ? `&cursor=${cursor}` : ''}`);
      assert.equal(r.statusCode, 200); seen.push(...r.json.items.map((x: any) => x.id)); cursor = r.json.nextCursor;
    } while (cursor);
    assert.deepEqual([...seen].sort(), who === 'adm' ? ['p1', 'p2', 'p3', 'p4'] : ['p1', 'p2', 'p3'], who);
  }
});
test('projects.get: ProjectDoc shape; staff get memberUids, customers do not; consult + stage summaries carried', async () => {
  const w = world();
  const s = await w.call('adm', 'GET', '/projects/p1');
  assert.equal(s.statusCode, 200);
  assert.equal(s.json.id, 'p1'); assert.equal(s.json.clientName, 'c-p1'); assert.equal(s.json.ownerUid, 'dev1'); assert.equal(s.json.archived, false);
  assert.deepEqual(s.json.requirements, { status: 'draft', revision: 0 }); assert.deepEqual(s.json.memberUids, ['dev1']);
  assert.deepEqual(s.json.consult, { count: 2, lastAt: '2026-12-20T00:00:00.000Z', lastSide: 'client', lastName: 'cli' });
  assert.deepEqual(s.json.schedule, { status: 'draft', revision: 0 });
  assert.equal(s.json.PK, undefined);
  assert.equal(s.json.ver, 3);
  const c = await w.call('cli', 'GET', '/projects/p1');
  assert.equal(c.statusCode, 200); assert.equal(c.json.memberUids, undefined);
  assert.notEqual((await w.call('cli', 'GET', '/projects/p2')).statusCode, 200);
  assert.notEqual((await w.call('out', 'GET', '/projects/p1')).statusCode, 200);
  assert.notEqual((await w.call('dev1', 'GET', '/projects/p3')).statusCode, 200);
});
test('projects.update: allow-list, siteUrl immutable, version conflict, archived refused; projects.archive idempotent', async () => {
  const w = world();
  const ok1 = await w.call('adm', 'PATCH', '/projects/p1', { body: { siteName: 'new' }, ifMatch: 3 });
  assert.equal(ok1.statusCode, 200); assert.equal(ok1.json.ver, 4);
  assert.equal((w.db.tables.main.get('T#org-a#P#p1||META') as any).siteName, 'new');
  assert.equal((await w.call('adm', 'PATCH', '/projects/p1', { body: { siteUrl: 'https://evil.example' }, ifMatch: 4 })).statusCode, 400);
  assert.equal((await w.call('adm', 'PATCH', '/projects/p1', { body: { siteName: 'x' }, ifMatch: 3 })).statusCode, 409);
  const ar = await w.call('adm', 'POST', '/projects/p1:archive');
  assert.equal(ar.statusCode, 200); assert.equal(ar.json.archived, true);
  assert.equal((w.db.tables.main.get('T#org-a#P#p1||META') as any).archived, true);
  assert.equal((await w.call('adm', 'POST', '/projects/p1:archive')).statusCode, 200);
  assert.ok([403, 409].includes((await w.call('adm', 'PATCH', '/projects/p1', { body: { siteName: 'y' }, ifMatch: 5 })).statusCode)); // archived: refused by authz (not allowArchived)
});
test('users.list carries `locked` (counter lock or adminLockAt mirror)', async () => {
  const w = world();
  w.counter.m.set(nameHash('cli@x.com'), { PK: nameHash('cli@x.com'), failCount: 0, lockEvents: [], lockLog: [], ver: 1, adminLockAt: NOW - 1000 } as CounterItem);
  w.db.put('main', U('nov', 'client', { adminLockAt: 5 }));
  const r = await w.call('adm', 'GET', '/users?limit=100');
  assert.equal(r.statusCode, 200);
  const by = Object.fromEntries(r.json.items.map((x: any) => [x.sub, x.locked]));
  assert.equal(by.cli, true); assert.equal(by.nov, true); assert.equal(by.dev1, false); assert.equal(by.adm, false);
});
test('projects.messages.list carries authorUid', async () => {
  const w = world();
  const r = await w.call('adm', 'GET', '/projects/p1/messages');
  assert.equal(r.statusCode, 200); assert.equal(r.json.items[0].authorUid, 'cli');
  assert.equal((await w.call('cli', 'GET', '/projects/p1/messages')).json.items[0].authorUid, 'cli'); // own message
  assert.equal((await w.call('own', 'GET', '/projects/p1/messages')).json.items[0].authorUid, undefined); // someone else's: hidden from customers
});
