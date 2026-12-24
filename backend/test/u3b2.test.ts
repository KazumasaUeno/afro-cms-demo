import test from 'node:test';
import assert from 'node:assert/strict';
import { handleHttp } from '../src/api/common/pipeline.ts';
import type { AppDeps, HttpEvent } from '../src/api/common/pipeline.ts';
import { HANDLERS } from '../src/api/handlers.ts';
import { FakeDb } from './helpers/fakeDb.ts';
import { G, T } from '../src/api/common/model.ts';
import type { CounterItem, CounterStore } from '../src/api/identity/auth/lockStore.ts';
import { createLogger } from '../src/platform/redact.ts';
import { K, META } from '../src/api/project/common.ts';

const A = 'org-a', P = 'p1';
const NOW0 = Date.parse('2026-12-23T00:00:00Z');
let NOWV = NOW0;
const lines: string[] = [];
const U = (sub: string, role: string, extra: Record<string, unknown> = {}) => ({ ...G.user(sub), sub, email: `${sub}@x.com`, name: sub, role, status: 'active', ver: 1, schema_version: 1, ...extra });
class Counter implements CounterStore {
  m = new Map<string, CounterItem>();
  async get(id: string) { return this.m.get(id) ?? null; }
  async put(i: CounterItem, v: number | null) { const c = this.m.get(i.PK); if ((v === null) !== (c === undefined) || (c && c.ver !== v)) return false; this.m.set(i.PK, i); return true; }
}
const HASH = 'a'.repeat(64);
function world(meta: Record<string, unknown> = {}) {
  const db = new FakeDb(); let n = 0;
  db.put('main', U('adm', 'admin')); db.put('main', U('dev1', 'developer', { affiliation: 'internal' })); db.put('main', U('dev2', 'developer', { affiliation: 'partner' }));
  db.put('main', U('cli', 'client')); db.put('main', U('cli2', 'client')); db.put('main', U('nov', 'client'));
  db.put('main', { ...G.org(A), name: 'A', status: 'active', ver: 1, schema_version: 1 });
  for (const u of ['cli', 'nov']) db.put('main', { ...T.member(A, u), orgRole: 'member', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...G.projMap(P), orgId: A, state: 'active', schema_version: 1 });
  db.put('main', { ...T.project(A, P), archived: false, ver: 1, schema_version: 1, requirements: { status: 'analyzed', revision: 1 }, ...meta });
  db.put('main', { ...K(A, P, 'REQUIREMENTS'), answers: { q1: 'a' }, proposal: { x: 1 }, ver: 1, schema_version: 1 });
  db.put('main', { ...T.projectMember(A, P, 'cli'), memberRole: 'client', flags: { can_view: true, can_approve: true, can_chat: true }, ver: 1, schema_version: 1 });
  db.put('main', { ...T.projectMember(A, P, 'nov'), memberRole: 'client', flags: { can_view: true }, ver: 1, schema_version: 1 });
  for (const d of ['dev1', 'dev2']) db.put('main', { ...T.projectMember(A, P, d), memberRole: 'developer', flags: {}, ver: 1, schema_version: 1 });
  const deps: AppDeps = { now: () => NOWV, log: (id) => createLogger((l) => lines.push(l), { requestId: id }), ports: { tenant: () => db, global: () => db }, counter: new Counter(), handlers: HANDLERS, services: {} };
  const call = (sub: string, method: string, path: string, o: { body?: unknown; key?: string; ifMatch?: number } = {}) => {
    const headers: Record<string, string> = { 'idempotency-key': o.key ?? `key-${String(++n).padStart(16, '0')}` };
    if (['cli', 'nov', 'cli2'].includes(sub)) headers['x-active-org'] = A;
    if (o.ifMatch !== undefined) headers['if-match-version'] = String(o.ifMatch);
    const ev: HttpEvent = { requestContext: { http: { method, sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub, email: `${sub}@x.com`, email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: path.split('?')[0], ...(path.includes('?') ? { queryStringParameters: Object.fromEntries(new URLSearchParams(path.split('?')[1])) } : {}), headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  const meta0 = () => db.tables.main.get(`${META(A, P).PK}||META`) as Record<string, any>;
  return { db, call, meta0 };
}
const base = `/projects/${P}`;
const put = (w: ReturnType<typeof world>, sub: string, path: string, body: unknown, ver: number, key?: string) => w.call(sub, 'PUT', `${base}${path}`, { body, ...(key ? { key } : {}), ifMatch: ver });
const D = { deliveryDate: '2027-01-10', releaseDate: '2027-01-20', buildDue: '2027-01-05' };
const WBS = (extra: Record<string, unknown> = {}) => ({
  sitemap: { start: '2026-12-25', end: '2026-12-28', ...extra }, design: { start: '2026-12-28', end: '2027-01-02' }, build: { start: '2027-01-02', end: '2027-01-05' },
  buildApproval: { start: '2027-01-05', end: '2027-01-07' }, quality: { start: '2027-01-07', end: '2027-01-10' }, release: { start: '2027-01-10', end: '2027-01-20' },
});
const table = (w: ReturnType<typeof world>, t: 'main' | 'audit', pk: string) => w.db.tables[t].get(pk) as Record<string, any> | undefined;

test('requirements.put: missing doc reads ver 1; first save = If-Match 1 -> ver 2; stale -> 409; only while draft; staff only; no status', async () => {
  const w = world({ requirements: { status: 'draft', revision: 0 } });
  w.db.tables.main.delete('T#org-a#P#p1||REQUIREMENTS');
  const g = await w.call('dev1', 'GET', `${base}/requirements`);
  assert.equal(g.statusCode, 200); assert.deepEqual(g.json, {}); assert.equal(g.headers['X-Version'], '1');
  assert.equal((await put(w, 'cli', '/requirements', { answers: { q1: 'a' } }, 1)).statusCode, 403);
  assert.equal((await put(w, 'dev1', '/requirements', { answers: { q1: 'a' }, status: 'approved' }, 1)).statusCode, 400);
  assert.equal((await put(w, 'dev1', '/requirements', { answers: { q1: 5 } }, 1)).statusCode, 400);
  assert.equal((await put(w, 'dev1', '/requirements', { answers: { q1: 'a' } }, 2)).statusCode, 409); // missing doc: only 1
  const ok = await put(w, 'dev1', '/requirements', { answers: { q1: 'a', q2: ['x', 'y'] } }, 1, 'req-save-key-000001');
  assert.equal(ok.statusCode, 200); assert.equal(ok.json.ver, 2); assert.equal(ok.headers['X-Version'], '2');
  assert.equal(table(w, 'main', 'T#org-a#P#p1||REQUIREMENTS')?.ver, 2);
  assert.equal((await put(w, 'dev1', '/requirements', { answers: { q1: 'b' } }, 1)).statusCode, 409); // stale (VERSION_CONFLICT)
  assert.equal((await put(w, 'dev1', '/requirements', { answers: { q1: 'b' } }, 2)).json.ver, 3);
  const again = await put(w, 'dev1', '/requirements', { answers: { q1: 'a', q2: ['x', 'y'] } }, 1, 'req-save-key-000001');
  assert.equal(again.headers['Idempotent-Replayed'], 'true');
  const read = await w.call('cli', 'GET', `${base}/requirements`); assert.equal(read.statusCode, 200); assert.deepEqual(read.json.answers, { q1: 'b' });
  assert.equal((await w.call('nov', 'GET', `${base}/requirements`)).statusCode, 200);
  // status guard: after submit (analyzed) editing is refused
  assert.equal((await w.call('dev1', 'POST', `${base}/requirements:submit`, { body: {} })).statusCode, 200);
  assert.equal((await put(w, 'dev1', '/requirements', { answers: { q1: 'c' } }, 3)).statusCode, 409);
});

test('schedule: internal.put owns init (summary + CURRENT + INTERNAL), order/range validation, status guard; schedule.put owns WBS; independent versions', async () => {
  const w = world({ requirements: { status: 'approved', revision: 1 } });
  const bad = (d: unknown) => put(w, 'dev1', '/schedule/internal', { draft: d }, 1).then((r) => r.statusCode);
  assert.equal(await bad({ deliveryDate: '2027-01-20', releaseDate: '2027-01-10' }), 400); // delivery after release
  assert.equal(await bad({ ...D, buildDue: '2027-01-15' }), 400); // build after delivery
  assert.equal(await bad({ deliveryDate: '2027-02-30', releaseDate: '2027-03-01' }), 400); // not a date
  assert.equal(await bad({ deliveryDate: '1999-01-10', releaseDate: '2027-01-20' }), 400); // year range
  assert.equal(await bad({ ...D, extra: 1 }), 400);
  assert.equal((await put(w, 'dev1', '/schedule/internal', { draft: D, assignees: { sitemap: 'x'.repeat(31) } }, 1)).statusCode, 400);
  assert.equal((await put(w, 'cli', '/schedule/internal', { draft: D }, 1)).statusCode, 403);
  assert.equal((await w.call('cli', 'GET', `${base}/schedule/internal`)).statusCode, 403);
  const init = await put(w, 'dev1', '/schedule/internal', { draft: D, note: ' hello ', assignees: { sitemap: 'Taro', design: '' } }, 1);
  assert.equal(init.statusCode, 200); assert.equal(init.json.ver, 2);
  assert.deepEqual(w.meta0().schedule, { status: 'draft', revision: 0 });
  const int = table(w, 'main', 'T#org-a#P#p1||SCHEDULE#INTERNAL')!; assert.equal(int.note, 'hello'); assert.deepEqual(int.assignees, { sitemap: 'Taro' });
  assert.equal(table(w, 'main', 'T#org-a#P#p1||SCHEDULE#CURRENT')?.ver, 1);
  // client sees nothing until a revision was submitted
  const c0 = await w.call('cli', 'GET', `${base}/schedule`); assert.deepEqual(c0.json, {});
  // WBS: exactly 6 rows, ordered dates, build has no mark
  assert.equal((await put(w, 'dev1', '/schedule', { wbs: { sitemap: WBS().sitemap } }, 1)).statusCode, 400);
  assert.equal((await put(w, 'dev1', '/schedule', { wbs: { ...WBS(), build: { start: '2027-01-02', end: '2027-01-05', done: true } } }, 1)).statusCode, 400);
  assert.equal((await put(w, 'dev1', '/schedule', { wbs: { ...WBS(), design: { start: '2027-01-03', end: '2027-01-02' } } }, 1)).statusCode, 400);
  NOWV = NOW0;
  const wb = await put(w, 'dev1', '/schedule', { wbs: WBS({ done: true }) }, 1);
  assert.equal(wb.statusCode, 200); assert.equal(wb.json.ver, 2);
  const cur = table(w, 'main', 'T#org-a#P#p1||SCHEDULE#CURRENT')!; assert.equal(cur.wbs.sitemap.doneBy, 'dev1'); assert.ok(cur.wbs.sitemap.doneAt); assert.equal(cur.wbs.build.doneAt, undefined);
  const firstDone = cur.wbs.sitemap.doneAt;
  const keep = await put(w, 'dev1', '/schedule', { wbs: WBS() }, 2); // no mark given => the previous one stays
  assert.equal(table(w, 'main', 'T#org-a#P#p1||SCHEDULE#CURRENT')!.wbs.sitemap.doneAt, firstDone); assert.equal(keep.json.ver, 3);
  await put(w, 'dev1', '/schedule', { wbs: WBS({ done: false }) }, 3);
  assert.equal(table(w, 'main', 'T#org-a#P#p1||SCHEDULE#CURRENT')!.wbs.sitemap.doneAt, undefined);
  // independence: internal ver untouched by schedule.put; stale internal ver conflicts on its own
  assert.equal(table(w, 'main', 'T#org-a#P#p1||SCHEDULE#INTERNAL')?.ver, 2);
  assert.equal((await put(w, 'dev1', '/schedule/internal', { draft: D }, 1)).statusCode, 409);
  const same = await put(w, 'dev1', '/schedule/internal', { draft: D, note: 'n2' }, 2); assert.equal(same.json.ver, 3);
  assert.equal(table(w, 'main', 'T#org-a#P#p1||SCHEDULE#INTERNAL')?.assignees, undefined); // full replace: assignees omitted => removed
  // status guard on the dates: requested => dates frozen, note still editable
  assert.equal((await w.call('dev1', 'POST', `${base}/schedule:submit`, { body: {} })).statusCode, 200);
  const cli = await w.call('cli', 'GET', `${base}/schedule`); assert.equal(cli.statusCode, 200); assert.equal(cli.json.deliveryDate, D.deliveryDate); assert.equal(cli.json.assignees, undefined);
  assert.equal((await put(w, 'dev1', '/schedule/internal', { draft: { ...D, releaseDate: '2027-01-25' } }, 3)).statusCode, 409);
  assert.equal((await put(w, 'dev1', '/schedule/internal', { draft: D, note: 'n3' }, 3)).statusCode, 200);
});
test('schedule.internal.put before the requirements are approved is refused', async () => {
  const w = world();
  assert.equal((await put(w, 'dev1', '/schedule/internal', { draft: D }, 1)).statusCode, 409);
  assert.equal((await put(w, 'dev1', '/schedule', { wbs: WBS() }, 1)).statusCode, 409);
});

test('sitemap.put: init + versioning, only while draft, id shape; get is staff only; versions.get hides unreleased versions from the customer', async () => {
  const w = world({ requirements: { status: 'approved', revision: 1 } });
  assert.equal((await put(w, 'dev1', '/sitemap', { pages: [] }, 1)).statusCode, 400);
  assert.equal((await put(w, 'dev1', '/sitemap', { pages: [{ id: 'bad id' }] }, 1)).statusCode, 400);
  assert.equal((await put(w, 'dev1', '/sitemap', { pages: [{ id: 'a-top' }, { id: 'a-top' }] }, 1)).statusCode, 400);
  const ok = await put(w, 'dev1', '/sitemap', { pages: [{ id: 'a-top', data: { label: 'Top' } }] }, 1); assert.equal(ok.json.ver, 2);
  assert.deepEqual(w.meta0().sitemap, { status: 'draft', revision: 0 });
  assert.equal((await w.call('cli', 'GET', `${base}/sitemap`)).statusCode, 403);
  assert.equal((await w.call('dev1', 'GET', `${base}/sitemap`)).json.pages[0].id, 'a-top');
  assert.equal((await w.call('dev1', 'POST', `${base}/sitemap:submit`, { body: {} })).statusCode, 200);
  assert.equal((await put(w, 'dev1', '/sitemap', { pages: [{ id: 'a-x' }] }, 3)).statusCode, 409); // requested: frozen
  assert.equal((await w.call('cli', 'GET', `${base}/sitemap/versions/1`)).statusCode, 200);
  assert.equal((await w.call('cli', 'GET', `${base}/sitemap/versions/2`)).statusCode, 404);
  assert.equal((await w.call('dev1', 'GET', `${base}/sitemap/versions/x`)).statusCode, 404);
});

test('design: answers.put init/guard/shape, design.get sid mapping and customer rules, memo.put is 503 FEATURE_OFF, versions.get fail-closed for the customer', async () => {
  const w = world({ requirements: { status: 'approved', revision: 1 } });
  assert.equal((await put(w, 'dev1', '/design/answers', { answers: { a: 5 } }, 1)).statusCode, 400);
  assert.equal((await put(w, 'dev1', '/design/answers', { answers: { a: 'x\u0007' } }, 1)).statusCode, 400);
  assert.equal((await put(w, 'cli', '/design/answers', { answers: { a: 'x' } }, 1)).statusCode, 403);
  const ok = await put(w, 'dev1', '/design/answers', { answers: { a: 'hello', b: 'line1\nline2' } }, 1); assert.equal(ok.json.ver, 2);
  assert.deepEqual(w.meta0().design, { status: 'draft', revision: 0 });
  assert.deepEqual((await w.call('dev1', 'GET', `${base}/design/requirements`)).json.answers, { a: 'hello', b: 'line1\nline2' });
  assert.equal((await w.call('dev1', 'GET', `${base}/design/nope`)).statusCode, 404);
  assert.equal((await w.call('cli', 'GET', `${base}/design/requirements`)).statusCode, 403);
  assert.equal((await w.call('cli', 'GET', `${base}/design/internal`)).statusCode, 403);
  assert.deepEqual((await w.call('cli', 'GET', `${base}/design/memo`)).json, {}); // draft: nothing for the customer
  const memo = await put(w, 'adm', '/design/s1/memo', { text: 'x' }, 1);
  assert.equal(memo.statusCode, 503); assert.equal(memo.json.error.reason, 'FEATURE_OFF');
  assert.equal((await put(w, 'dev2', '/design/s1/memo', { text: 'x' }, 1)).statusCode, 403); // partner denied by the route rule
  assert.equal(table(w, 'main', 'T#org-a#P#p1||DESIGN#MEMO'), undefined);
  // version visibility
  w.db.put('main', { ...w.meta0(), design: { status: 'requested', revision: 1, contentHash: HASH, sitemapRevision: 1 } } as never);
  w.db.put('main', { ...K(A, P, 'DESIGN', 'V', '1'), revision: 1, contentHash: HASH, source: 'studio-ai', customerVisible: false, offered: ['a'], ver: 1, schema_version: 1 });
  assert.equal((await w.call('cli', 'GET', `${base}/design/versions/1`)).statusCode, 404); // internal-only
  assert.equal((await w.call('dev1', 'GET', `${base}/design/versions/1`)).statusCode, 200);
  w.db.put('main', { ...K(A, P, 'DESIGN', 'V', '1'), revision: 1, contentHash: HASH, source: 'studio-ai', customerVisible: true, ver: 1, schema_version: 1 });
  assert.equal((await w.call('cli', 'GET', `${base}/design/versions/1`)).statusCode, 200);
  w.db.put('main', { ...K(A, P, 'DESIGN', 'V', '1'), revision: 1, contentHash: 'b'.repeat(64), customerVisible: true, ver: 1, schema_version: 1 });
  assert.equal((await w.call('cli', 'GET', `${base}/design/versions/1`)).statusCode, 404); // hash mismatch: fail-closed
  assert.equal((await w.call('cli', 'GET', `${base}/design/versions/1/revs`)).statusCode, 403);
  assert.deepEqual((await w.call('adm', 'GET', `${base}/design/versions/1/revs`)).json, { items: [] });
  // answers are frozen once requested
  assert.equal((await put(w, 'dev1', '/design/answers', { answers: { a: 'z' } }, 2)).statusCode, 409);
});

test('reads: approvals.list (customer sees a safe projection), admin feed via GSI2, refine reads (result visible to the customer, audit internal only)', async () => {
  const w = world({ requirements: { status: 'analyzed', revision: 1 }, design: { status: 'approved', revision: 1, approvedRevision: 1, selected: 'minimal' } });
  assert.equal((await w.call('cli', 'POST', `${base}/requirements:approve`, { body: { revision: 1 } })).statusCode, 200);
  const st = await w.call('dev1', 'GET', `${base}/approvals`); assert.deepEqual(st.json.items[0].answers, { q1: 'a' });
  const cl = await w.call('cli', 'GET', `${base}/approvals`);
  assert.equal(cl.json.items.length, 1); assert.equal(cl.json.items[0].answers, undefined); assert.equal(cl.json.items[0].proposal, undefined); assert.equal(cl.json.items[0].id, 'requirements#r1#approve'); assert.equal(cl.json.items[0].PK, undefined);
  assert.equal((await w.call('cli', 'GET', `${base}/approvals?limit=0`)).statusCode, 400);
  w.db.put('main', { PK: 'PROJ#p1', SK: 'APPROVAL#requirements#r1#approve', kind: 'requirements', side: 'client', at: '2026-12-23T00:00:00.000Z', orgId: A, projectId: P, GSI2PK: 'APPROVALS', GSI2SK: '2026-12-23T00:00:00.000Z#org-a#p1', entity: 'FEED_APPROVAL', schema_version: 1 });
  assert.equal((await w.call('dev1', 'GET', '/admin/approvals')).statusCode, 403);
  const feed = await w.call('adm', 'GET', '/admin/approvals'); assert.equal(feed.json.items.length, 1); assert.equal(feed.json.items[0].projectId, P);
  // 2.9 layout: the result is derived from REFINE#r{N}#PG#... of the root version (full flow tests: u3e2.test.ts)
  w.db.put('main', { ...K(A, P, 'DESIGN', 'V', '1'), source: 'studio-ai', revision: 1, offered: ['minimal'], pages: [{ pageKey: 'a-home', label: 'T', html: { minimal: { sha: 'a'.repeat(64) } } }], ver: 1, schema_version: 1 });
  w.db.put('main', { ...K(A, P, 'REFINE', 'r1', 'PG', 'a-home'), pageKey: 'a-home', cur: 1, curSha: 'b'.repeat(64), rootSha: 'a'.repeat(64), updatedAt: 'x', ver: 2, schema_version: 1 });
  assert.equal((await w.call('cli', 'GET', `${base}/design/refine/result`)).json.result.pages[0].cur, 1);
  assert.equal((await w.call('cli', 'GET', `${base}/design/refine/audit`)).statusCode, 403);
  assert.equal((await w.call('cli', 'GET', `${base}/design/refine`)).statusCode, 403);
  assert.equal((await w.call('adm', 'GET', `${base}/design/refine/audit`)).statusCode, 200);
  assert.equal((await w.call('dev1', 'GET', `${base}/design/refine`)).statusCode, 200);
});

test('messages: counter + audit MSG, side from the role, 2 s interval, 5000 cap, text cleaned; list paged; archived refused', async () => {
  const w = world();
  assert.equal((await w.call('nov', 'POST', `${base}/messages`, { body: { text: 'hi' } })).statusCode, 403); // no can_chat
  assert.equal((await w.call('cli', 'POST', `${base}/messages`, { body: { text: '  ' } })).statusCode, 400);
  assert.equal((await w.call('cli', 'POST', `${base}/messages`, { body: { text: 'a'.repeat(1001) } })).statusCode, 400);
  assert.equal((await w.call('cli', 'POST', `${base}/messages`, { body: { text: 'hi', side: 'afro' } })).statusCode, 400);
  const m1 = await w.call('cli', 'POST', `${base}/messages`, { body: { text: 'hello\u202E\r\nworld' } }, );
  assert.equal(m1.statusCode, 201); assert.equal(m1.json.seq, 1);
  const rec = w.db.tables.audit.get('T#org-a#P#p1||MSG#000001'); assert.equal(rec?.side, 'client'); assert.equal(rec?.text, 'hello\nworld');
  assert.equal((await w.call('dev1', 'POST', `${base}/messages`, { body: { text: 'too fast' } })).statusCode, 429); // 2 s interval
  NOWV += 2500;
  const m2 = await w.call('dev1', 'POST', `${base}/messages`, { body: { text: 'reply' } }); assert.equal(m2.json.seq, 2);
  assert.equal(w.db.tables.audit.get('T#org-a#P#p1||MSG#000002')?.side, 'afro');
  const c = w.db.tables.main.get('T#org-a#P#p1||CONSULT'); assert.equal(c?.count, 2); assert.equal(c?.lastSide, 'afro');
  const list = await w.call('nov', 'GET', `${base}/messages`); assert.deepEqual(list.json.items.map((x: any) => x.seq), [1, 2]);
  assert.equal(list.json.items[0].authorUid, undefined);
  const p1 = await w.call('cli', 'GET', `${base}/messages?limit=1`); assert.equal(p1.json.items.length, 1); assert.ok(p1.json.nextCursor);
  NOWV += 2500; w.db.put('main', { ...w.db.tables.main.get('T#org-a#P#p1||CONSULT')!, count: 5000 } as never);
  assert.equal((await w.call('cli', 'POST', `${base}/messages`, { body: { text: 'full' } })).statusCode, 409);
  w.db.put('main', { ...w.meta0(), archived: true } as never);
  assert.equal((await w.call('adm', 'POST', `${base}/messages`, { body: { text: 'x' } })).statusCode >= 400, true);
});

test('tasks: staff only, assignees must be project developers, deterministic id from the key, status-only patch', async () => {
  const w = world();
  const b = { title: 'Top page', page: 'top', assigneeUids: ['dev1'] };
  assert.equal((await w.call('cli', 'POST', `${base}/tasks`, { body: b })).statusCode, 403);
  assert.equal((await w.call('dev1', 'POST', `${base}/tasks`, { body: { ...b, assigneeUids: ['cli'] } })).statusCode, 400); // client is not AFRO-side
  assert.equal((await w.call('dev1', 'POST', `${base}/tasks`, { body: { ...b, assigneeUids: ['ghost'] } })).statusCode, 400);
  assert.equal((await w.call('dev1', 'POST', `${base}/tasks`, { body: { ...b, assigneeUids: [] } })).statusCode, 400);
  assert.equal((await w.call('dev1', 'POST', `${base}/tasks`, { body: { ...b, title: 'x'.repeat(61) } })).statusCode, 400);
  assert.equal((await w.call('dev1', 'POST', `${base}/tasks`, { body: { ...b, status: 'done' } })).statusCode, 400);
  const c = await w.call('dev1', 'POST', `${base}/tasks`, { body: b, key: 'task-key-0000000001' }); assert.equal(c.statusCode, 201);
  const again = await w.call('dev1', 'POST', `${base}/tasks`, { body: b, key: 'task-key-0000000001' }); assert.equal(again.headers['Idempotent-Replayed'], 'true'); assert.equal(again.json.id, c.json.id);
  const id = c.json.id as string;
  assert.equal((await w.call('dev1', 'PATCH', `${base}/tasks/${id}`, { body: { status: 'weird' } })).statusCode, 400);
  assert.equal((await w.call('dev1', 'PATCH', `${base}/tasks/${id}`, { body: { status: 'doing', title: 'x' } })).statusCode, 400);
  assert.equal((await w.call('dev1', 'PATCH', `${base}/tasks/${id}`, { body: { status: 'doing' } })).statusCode, 200);
  assert.equal((await w.call('dev1', 'PATCH', `${base}/tasks/0000000000000-aaaaaaaaaaaa`, { body: { status: 'done' } })).statusCode, 404);
  assert.equal((await w.call('cli', 'PATCH', `${base}/tasks/${id}`, { body: { status: 'done' } })).statusCode, 403);
  const l = await w.call('adm', 'GET', `${base}/tasks`); assert.equal(l.json.items.length, 1); assert.equal(l.json.items[0].status, 'doing');
  assert.equal((await w.call('cli', 'GET', `${base}/tasks`)).statusCode, 403);
});

test('pins: validation, partner denied, customer only on the customer-visible version under review, counters and limits', async () => {
  const w = world({ requirements: { status: 'approved', revision: 1 }, design: { status: 'requested', revision: 1, contentHash: HASH } });
  w.db.put('main', { ...K(A, P, 'DESIGN', 'V', '1'), revision: 1, contentHash: HASH, customerVisible: true, ver: 1, schema_version: 1 });
  const pin = (o: Record<string, unknown> = {}) => ({ ctx: 'r1', pageKey: 'top', variant: 'minimal', device: 'pc1280', x: 0.5, y: 100, text: 'move this', requestId: 'req-id-0000000001', ...o });
  assert.equal((await w.call('dev1', 'POST', `${base}/pins`, { body: pin({ x: 1.5 }) })).statusCode, 400);
  assert.equal((await w.call('dev1', 'POST', `${base}/pins`, { body: pin({ y: 8000 }) })).statusCode, 400);
  assert.equal((await w.call('dev1', 'POST', `${base}/pins`, { body: pin({ device: 'tv' }) })).statusCode, 400);
  assert.equal((await w.call('dev1', 'POST', `${base}/pins`, { body: pin({ text: 'a'.repeat(501) }) })).statusCode, 400);
  assert.equal((await w.call('dev1', 'POST', `${base}/pins`, { body: { ...pin(), authorSide: 'afro' } })).statusCode, 400);
  assert.equal((await w.call('dev2', 'POST', `${base}/pins`, { body: pin() })).statusCode, 403); // partner developer
  assert.equal((await w.call('cli', 'POST', `${base}/pins`, { body: pin({ ctx: 'work' }) })).statusCode, 403); // no pins on the working draft
  assert.equal((await w.call('nov', 'POST', `${base}/pins`, { body: pin() })).statusCode, 403); // no can_chat
  const c = await w.call('cli', 'POST', `${base}/pins`, { body: pin() }); assert.equal(c.statusCode, 201);
  const item = w.db.tables.main.get(`T#org-a#P#p1||PIN#${c.json.pinId}`)!; assert.equal(item.authorSide, 'client'); assert.equal(item.status, 'open'); assert.equal(item.x, 0.5);
  const again = await w.call('cli', 'POST', `${base}/pins`, { body: pin() }); assert.equal(again.statusCode, 201); assert.equal(again.json.pinId, c.json.pinId); // same requestId = the existing pin, no second counter bump
  const s = await w.call('dev1', 'POST', `${base}/pins`, { body: pin({ requestId: 'req-id-0000000002', ctx: 'work' }) }); assert.equal(s.statusCode, 201);
  assert.equal(w.db.tables.main.get('T#org-a#P#p1||PINMETA')?.total, 2);
  assert.equal((await w.call('dev1', 'GET', `${base}/pins`)).json.items.length, 2);
  assert.equal((await w.call('cli', 'GET', `${base}/pins`)).statusCode, 403);
  // customer-invisible or old versions are refused
  w.db.put('main', { ...K(A, P, 'DESIGN', 'V', '1'), revision: 1, contentHash: HASH, customerVisible: false, ver: 1, schema_version: 1 });
  assert.equal((await w.call('cli', 'POST', `${base}/pins`, { body: pin({ requestId: 'req-id-0000000003' }) })).statusCode, 409);
  assert.equal((await w.call('dev1', 'POST', `${base}/pins`, { body: pin({ requestId: 'req-id-0000000004', ctx: 'r2' }) })).statusCode, 409); // no such version
  // project limit
  w.db.put('main', { ...w.db.tables.main.get('T#org-a#P#p1||PINMETA')!, total: 5000 } as never);
  assert.equal((await w.call('dev1', 'POST', `${base}/pins`, { body: pin({ requestId: 'req-id-0000000005', ctx: 'work' }) })).statusCode, 409);
});
