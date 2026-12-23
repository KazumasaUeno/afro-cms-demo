import { addMonthsClamp } from '../src/jobs/diagnosis/due.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleHttp } from '../src/api/common/pipeline.ts';
import type { AppDeps, HttpEvent } from '../src/api/common/pipeline.ts';
import { HANDLERS } from '../src/api/handlers.ts';
import { FakeDb } from './helpers/fakeDb.ts';
import { G, T } from '../src/api/common/model.ts';
import type { CounterItem, CounterStore } from '../src/api/identity/auth/lockStore.ts';
import { createLogger } from '../src/platform/redact.ts';
import { K, META, recordHash } from '../src/api/project/common.ts';

const A = 'org-a', P = 'p1';
const NOW = Date.parse('2026-12-23T00:00:00Z');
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
  db.put('main', { ...T.projectMember(A, P, 'cli'), memberRole: 'client', flags: { can_view: true, can_approve: true }, ver: 1, schema_version: 1 });
  db.put('main', { ...T.projectMember(A, P, 'nov'), memberRole: 'client', flags: { can_view: true }, ver: 1, schema_version: 1 });
  for (const d of ['dev1', 'dev2']) db.put('main', { ...T.projectMember(A, P, d), memberRole: 'developer', flags: {}, ver: 1, schema_version: 1 });
  const deps: AppDeps = { now: () => NOW, log: (id) => createLogger((l) => lines.push(l), { requestId: id }), ports: { tenant: () => db, global: () => db }, counter: new Counter(), handlers: HANDLERS, services: {} };
  const call = (sub: string, method: string, path: string, o: { body?: unknown; key?: string } = {}) => {
    const headers: Record<string, string> = { 'idempotency-key': o.key ?? `key-${String(++n).padStart(16, '0')}` };
    if (['cli', 'nov', 'cli2'].includes(sub)) headers['x-active-org'] = A;
    const ev: HttpEvent = { requestContext: { http: { method, sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub, email: `${sub}@x.com`, email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: path, headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  const meta0 = () => db.tables.main.get(`${META(A, P).PK}||META`) as Record<string, any>;
  return { db, call, meta0 };
}
const base = `/projects/${P}`;

test('requirements: approve = client with can_approve only; state + revision conditional; record appended; replay by key', async () => {
  const w = world();
  assert.equal((await w.call('nov', 'POST', `${base}/requirements:approve`, { body: { revision: 1 } })).statusCode, 403); // no can_approve
  assert.equal((await w.call('dev1', 'POST', `${base}/requirements:approve`, { body: { revision: 1 } })).statusCode, 403); // staff never approves
  assert.equal((await w.call('cli', 'POST', `${base}/requirements:approve`, { body: { revision: 2 } })).statusCode, 409); // stale revision
  assert.equal((await w.call('cli', 'POST', `${base}/requirements:approve`, { body: { revision: 1, side: 'afro' } })).statusCode, 400); // side is server-derived
  const ok = await w.call('cli', 'POST', `${base}/requirements:approve`, { body: { revision: 1 }, key: 'approve-key-000000001' });
  assert.equal(ok.statusCode, 200); assert.equal(ok.json.status, 'approved');
  assert.equal(w.meta0().requirements.status, 'approved'); assert.equal(w.meta0().requirements.approvedBy, 'cli');
  const rec = w.db.tables.audit.get(`T#org-a#P#p1||APPROVAL#requirements#r1#approve`);
  assert.equal(rec?.side, 'client'); assert.deepEqual(rec?.answers, { q1: 'a' });
  const again = await w.call('cli', 'POST', `${base}/requirements:approve`, { body: { revision: 1 }, key: 'approve-key-000000001' });
  assert.equal(again.statusCode, 200); assert.equal(again.headers['Idempotent-Replayed'], 'true'); assert.equal(w.db.tables.audit.size, 1);
  assert.equal((await w.call('cli', 'POST', `${base}/requirements:approve`, { body: { revision: 1 } })).statusCode, 409); // already approved: state transition rejected
  assert.equal((await w.call('cli', 'POST', `${base}/requirements:approve`, { body: { revision: 1 }, key: 'approve-key-000000001' }).then((r) => r.statusCode)), 200);
  assert.equal((await w.call('cli', 'POST', `${base}/requirements:approve`, { body: { revision: 9 }, key: 'approve-key-000000001' })).statusCode, 422); // same key, other content
});
test('proxyApprove: admin only, note required, recorded as proxy on the afro side; customer and proxy cannot both approve', async () => {
  const w = world();
  assert.equal((await w.call('dev1', 'POST', `${base}/requirements:proxyApprove`, { body: { revision: 1, note: 'phone' } })).statusCode, 403);
  assert.equal((await w.call('adm', 'POST', `${base}/requirements:proxyApprove`, { body: { revision: 1 } })).statusCode, 400);
  assert.equal((await w.call('adm', 'POST', `${base}/requirements:proxyApprove`, { body: { revision: 1, note: 'bad\u0007' } })).statusCode, 400);
  assert.equal((await w.call('adm', 'POST', `${base}/requirements:proxyApprove`, { body: { revision: 1, note: 'by phone' } })).statusCode, 200);
  const rec = w.db.tables.audit.get(`T#org-a#P#p1||APPROVAL#requirements#r1#approve`);
  assert.equal(rec?.approvedVia, 'proxy'); assert.equal(rec?.side, 'afro'); assert.equal(w.meta0().requirements.approvedVia, 'proxy');
  assert.equal((await w.call('cli', 'POST', `${base}/requirements:approve`, { body: { revision: 1 } })).statusCode, 409);
});
test('concurrent approve: customer and proxy at the same time => exactly one wins (conditional summary + unique record)', async () => {
  const w = world();
  const [a, b] = await Promise.all([
    w.call('cli', 'POST', `${base}/requirements:approve`, { body: { revision: 1 } }),
    w.call('adm', 'POST', `${base}/requirements:proxyApprove`, { body: { revision: 1, note: 'same time' } }),
  ]);
  assert.deepEqual([a?.statusCode, b?.statusCode].sort(), [200, 409]); assert.equal(w.db.tables.audit.size, 1);
});
test('requirements submit / withdraw: only staff, only from the right state, revision +1 and the snapshot is recorded', async () => {
  const w = world({ requirements: { status: 'draft', revision: 0 } });
  assert.equal((await w.call('cli', 'POST', `${base}/requirements:submit`, { body: {} })).statusCode, 403);
  assert.equal((await w.call('dev1', 'POST', `${base}/requirements:withdraw`, { body: { revision: 0 } })).statusCode, 409); // not analyzed
  assert.equal((await w.call('dev1', 'POST', `${base}/requirements:submit`, { body: {} })).json.revision, 1);
  assert.deepEqual(w.db.tables.audit.get('T#org-a#P#p1||APPROVAL#requirements#r1#submit')?.answers, { q1: 'a' });
  assert.equal((await w.call('dev1', 'POST', `${base}/requirements:submit`, { body: {} })).statusCode, 409); // already requested
  assert.equal((await w.call('dev1', 'POST', `${base}/requirements:withdraw`, { body: { revision: 1 } })).json.status, 'draft');
});
test('sitemap: approve must name the content hash that was shown; submit snapshots the content; reopen needs a note', async () => {
  const w = world({ requirements: { status: 'approved', revision: 1 }, sitemap: { status: 'draft', revision: 0 } });
  w.db.put('main', { ...K(A, P, 'SITEMAP', 'CURRENT'), pages: [{ id: 'top' }], ver: 1, schema_version: 1 });
  const s = await w.call('dev1', 'POST', `${base}/sitemap:submit`, { body: {} }); assert.equal(s.statusCode, 200);
  const h = w.meta0().sitemap.contentHash as string; assert.match(h, /^[0-9a-f]{64}$/);
  assert.ok(w.db.tables.main.get(`T#org-a#P#p1||SITEMAP#V#1`));
  assert.equal((await w.call('cli', 'POST', `${base}/sitemap:approve`, { body: { revision: 1, contentHash: HASH } })).statusCode, 409);
  assert.equal((await w.call('cli', 'POST', `${base}/sitemap:approve`, { body: { revision: 1, contentHash: h } })).statusCode, 200);
  assert.equal((await w.call('dev1', 'POST', `${base}/sitemap:reopen`, { body: { revision: 1 } })).statusCode, 400);
  assert.equal((await w.call('dev1', 'POST', `${base}/sitemap:reopen`, { body: { revision: 1, note: 'client asked' } })).json.status, 'draft');
  assert.equal(w.meta0().sitemap.approvedRevision, undefined);
});
test('schedule: gated by requirements; approve copies the shown version; reopen with edit is conditional on the internal version', async () => {
  const w = world({ requirements: { status: 'approved', revision: 1 }, schedule: { status: 'draft', revision: 0 } });
  w.db.put('main', { ...K(A, P, 'SCHEDULE', 'CURRENT'), revision: 0, ver: 1, schema_version: 1 });
  w.db.put('main', { ...K(A, P, 'SCHEDULE', 'INTERNAL'), draft: { deliveryDate: '2027-01-10', releaseDate: '2027-01-20' }, ver: 1, schema_version: 1 });
  assert.equal((await w.call('dev1', 'POST', `${base}/schedule:submit`, { body: {} })).statusCode, 200);
  assert.equal(w.db.tables.main.get('T#org-a#P#p1||SCHEDULE#CURRENT')?.deliveryDate, '2027-01-10');
  assert.equal((await w.call('cli', 'POST', `${base}/schedule:approve`, { body: { revision: 1, ver: 1 } })).statusCode, 409); // shown version is stale (submit bumped ver)
  assert.equal((await w.call('cli', 'POST', `${base}/schedule:approve`, { body: { revision: 1, ver: 2 } })).statusCode, 200);
  assert.equal(w.db.tables.audit.get('T#org-a#P#p1||APPROVAL#schedule#r1#approve')?.releaseDate, '2027-01-20');
  const bad = await w.call('dev1', 'POST', `${base}/schedule:reopen`, { body: { revision: 1, note: 'move', edit: { ver: 9, draft: { deliveryDate: '2027-02-01', releaseDate: '2027-02-10' } } } });
  assert.equal(bad.statusCode, 409);
  const ok = await w.call('dev1', 'POST', `${base}/schedule:reopen`, { body: { revision: 1, note: 'move', edit: { ver: 1, draft: { deliveryDate: '2027-02-01', releaseDate: '2027-02-10' } } } });
  assert.equal(ok.statusCode, 200); assert.equal(w.db.tables.main.get('T#org-a#P#p1||SCHEDULE#INTERNAL')?.ver, 2);
  assert.equal((await w.call('dev1', 'POST', `${base}/schedule:reopen`, { body: { revision: 1, note: 'again' } })).statusCode, 409); // no longer approved
});
test('schedule is refused before the requirements are approved', async () => {
  const w = world({ schedule: { status: 'draft', revision: 0 } });
  w.db.put('main', { ...K(A, P, 'SCHEDULE', 'CURRENT'), revision: 0, ver: 1, schema_version: 1 });
  w.db.put('main', { ...K(A, P, 'SCHEDULE', 'INTERNAL'), draft: { deliveryDate: '2027-01-10', releaseDate: '2027-01-20' }, ver: 1, schema_version: 1 });
  assert.equal((await w.call('dev1', 'POST', `${base}/schedule:submit`, { body: {} })).statusCode, 409);
});
test('design: partner developer denied; approve needs sitemap E-6, hash 3-way, offered variant, SO-INT; reopen blocked once build started', async () => {
  const w = world({ requirements: { status: 'approved', revision: 1 }, sitemap: { status: 'approved', revision: 2 }, design: { status: 'requested', revision: 1, sitemapRevision: 2, contentHash: HASH } });
  w.db.put('main', { ...K(A, P, 'DESIGN', 'V', '1'), revision: 1, contentHash: HASH, offered: ['a', 'b'], source: 'studio-ai', customerVisible: false, ver: 1, schema_version: 1 });
  assert.equal((await w.call('dev2', 'POST', `${base}/design:withdraw`, { body: { revision: 1, note: 'x' } })).statusCode, 403);
  const body = { revision: 1, contentHash: HASH, variant: 'a' };
  assert.equal((await w.call('cli', 'POST', `${base}/design:approve`, { body })).statusCode, 409); // SO-INT internal-only version
  assert.equal((await w.call('cli', 'POST', `${base}/design:approve`, { body: { ...body, variant: 'z' } })).statusCode, 400); // not offered
  assert.equal((await w.call('adm', 'POST', `${base}/design:proxyApprove`, { body: { ...body, variant: 'z', note: 'ok' } })).statusCode, 400); // not offered
  assert.equal((await w.call('adm', 'POST', `${base}/design:proxyApprove`, { body: { ...body, note: 'ok' } })).statusCode, 200);
  assert.equal(w.meta0().design.selected, 'a');
  w.db.put('main', { ...w.meta0(), build: { status: 'declared', revision: 0, stagingUrl: 'https://s.example.com' } } as never);
  w.db.put('main', { ...w.meta0(), build: { status: 'requested', revision: 1 } } as never);
  assert.equal((await w.call('adm', 'POST', `${base}/design:reopen`, { body: { revision: 1, note: 'again' } })).statusCode, 409); // build-started
  const m = { ...w.meta0() }; delete m.build; w.db.put('main', m as never);
  assert.equal((await w.call('adm', 'POST', `${base}/design:reopen`, { body: { revision: 1, note: 'again' } })).json.status, 'draft');
});
test('E-6: sitemap revision different from the one the design was requested for blocks approval', async () => {
  const w = world({ requirements: { status: 'approved', revision: 1 }, sitemap: { status: 'approved', revision: 3 }, design: { status: 'requested', revision: 1, sitemapRevision: 2, contentHash: HASH } });
  w.db.put('main', { ...K(A, P, 'DESIGN', 'V', '1'), revision: 1, contentHash: HASH, offered: ['a'], ver: 1, schema_version: 1 });
  assert.equal((await w.call('cli', 'POST', `${base}/design:approve`, { body: { revision: 1, contentHash: HASH, variant: 'a' } })).statusCode, 409);
});
test('build: hash chain links records, gate on design, url must match, reopen blocked after quality started', async () => {
  const w = world({ requirements: { status: 'approved', revision: 1 }, design: { status: 'approved', revision: 1 }, build: { status: 'declared', revision: 0, stagingUrl: 'https://s.example.com' } });
  assert.equal((await w.call('cli', 'POST', `${base}/build:submit`, { body: {} })).statusCode, 403);
  assert.equal((await w.call('dev1', 'POST', `${base}/build:submit`, { body: {} })).statusCode, 200);
  assert.equal((await w.call('dev1', 'POST', `${base}/build:withdraw`, { body: { revision: 1, note: 'typo' } })).json.status, 'declared');
  assert.equal((await w.call('dev1', 'POST', `${base}/build:submit`, { body: {} })).json.revision, 2);
  assert.equal((await w.call('cli', 'POST', `${base}/build:approve`, { body: { revision: 2, stagingUrl: 'https://other.example.com' } })).statusCode, 409); // saw another URL
  assert.equal((await w.call('cli', 'POST', `${base}/build:approve`, { body: { revision: 2, stagingUrl: 'https://s.example.com' } })).statusCode, 200);
  const a = w.db.tables.audit.get('T#org-a#P#p1||APPROVAL#build#r1#submit')!, b = w.db.tables.audit.get('T#org-a#P#p1||APPROVAL#build#r1#withdraw')!, c = w.db.tables.audit.get('T#org-a#P#p1||APPROVAL#build#r2#submit')!;
  assert.equal(a.prevHash, null); assert.equal(a.chainSeq, 1); assert.equal(b.prevHash, recordHash(a)); assert.equal(c.prevHash, recordHash(b)); assert.equal(c.chainSeq, 3);
  assert.equal(w.db.tables.main.get('T#org-a#P#p1||CHAIN')?.chainSeq, 4);
  w.db.put('main', { ...w.meta0(), quality: { status: 'draft', revision: 0 } } as never);
  assert.equal((await w.call('dev1', 'POST', `${base}/build:reopen`, { body: { revision: 2, note: 'x' } })).statusCode, 200); // draft quality is not "started"
});
test('archived project and unassigned developers: writes refused / 404; org never taken from the path', async () => {
  const w = world();
  w.db.put('main', { ...w.meta0(), archived: true } as never);
  assert.equal((await w.call('adm', 'POST', `${base}/requirements:withdraw`, { body: { revision: 1 } })).statusCode, 403);
  const w2 = world(); w2.db.tables.main.delete(`${T.projectMember(A, P, 'dev1').PK}||${T.projectMember(A, P, 'dev1').SK}`);
  assert.equal((await w2.call('dev1', 'POST', `${base}/requirements:withdraw`, { body: { revision: 1 } })).statusCode, 404);
});

// ---- part 2: build declare / updateUrl, quality -------------------------------------------------------------------------------------
import { CHECKLIST_V1_IDS, checksDigest, checksHash } from '../src/api/project/lib/qualityRegistry.ts';
const buildReady = { requirements: { status: 'approved', revision: 1 }, design: { status: 'approved', revision: 1 } };
test('build declare: staff only, design must be approved, https URL only, concurrent/duplicate declare is not applied twice', async () => {
  const w = world({ requirements: { status: 'approved', revision: 1 } });
  assert.equal((await w.call('dev1', 'POST', `${base}/build:declare`, { body: { stagingUrl: 'https://s.example.com' } })).statusCode, 409); // design not approved
  const w2 = world(buildReady);
  assert.equal((await w2.call('cli', 'POST', `${base}/build:declare`, { body: { stagingUrl: 'https://s.example.com' } })).statusCode, 403);
  assert.equal((await w2.call('dev1', 'POST', `${base}/build:declare`, { body: { stagingUrl: 'http://s.example.com' } })).statusCode, 400);
  assert.equal((await w2.call('dev1', 'POST', `${base}/build:declare`, { body: { stagingUrl: 'https://s.example.com', status: 'approved' } })).statusCode, 400);
  const [a, b] = await Promise.all([1, 2].map(() => w2.call('dev1', 'POST', `${base}/build:declare`, { body: { stagingUrl: 'https://s.example.com' } })));
  assert.deepEqual([a?.statusCode, b?.statusCode].sort(), [200, 409]); // two concurrent first declares: exactly one wins (marker item)
  assert.equal(w2.meta0().build.status, 'declared');
  assert.equal((await w2.call('dev1', 'POST', `${base}/build:declare`, { body: { stagingUrl: 'https://other.example.com' } })).statusCode, 409);
  assert.equal((await w2.call('dev1', 'POST', `${base}/build:updateUrl`, { body: { stagingUrl: 'https://other.example.com' } })).statusCode, 200);
  assert.equal(w2.meta0().build.stagingUrl, 'https://other.example.com');
});
test('build updateUrl after approval: chained urlChange record, same URL is a no-op, limit 50', async () => {
  const w = world({ ...buildReady, build: { status: 'declared', revision: 0, stagingUrl: 'https://s.example.com' } });
  assert.equal((await w.call('dev1', 'POST', `${base}/build:submit`, { body: {} })).statusCode, 200);
  assert.equal((await w.call('cli', 'POST', `${base}/build:approve`, { body: { revision: 1 } })).statusCode, 200);
  assert.equal((await w.call('dev1', 'POST', `${base}/build:updateUrl`, { body: { stagingUrl: 'https://s.example.com' } })).json.duplicate, true);
  assert.equal((await w.call('dev1', 'POST', `${base}/build:updateUrl`, { body: { stagingUrl: 'https://s2.example.com' } })).statusCode, 200);
  const rec = w.db.tables.audit.get('T#org-a#P#p1||APPROVAL#build#u1');
  assert.equal(rec?.previousUrl, 'https://s.example.com'); assert.equal(rec?.chainSeq, 3); assert.equal(rec?.action, 'urlChange'); // submit=1, approve=2, urlChange=3
  assert.equal(w.meta0().build.urlSeq, 1);
  const m = w.meta0(); m.build.urlSeq = 50; w.db.put('main', m as never);
  assert.equal((await w.call('dev1', 'POST', `${base}/build:updateUrl`, { body: { stagingUrl: 'https://s3.example.com' } })).statusCode, 409);
});
test('quality flow to completion', async () => {
  const w = world({ ...buildReady, build: { status: 'approved', revision: 1, stagingUrl: 'https://s.example.com' } });
  const ids = [...CHECKLIST_V1_IDS];
  const checks = (sub: string, extra: Record<string, unknown> = {}, list = ids) => w.call(sub, 'POST', `${base}/quality/checks`, { body: { checklistVersion: 1, ops: list.map((itemId) => ({ itemId, checked: true })), ...extra } });
  assert.equal((await w.call('dev1', 'POST', `${base}/quality/checks`, { body: { checklistVersion: 9, ops: [{ itemId: 'QA-01-01', checked: true }] } })).statusCode, 409); // checklist-missing
  assert.equal((await checks('dev1')).json.done, 0); // afro side only: not done until both sides
  assert.equal(w.meta0().quality.status, 'draft'); assert.equal(w.meta0().quality.revision, 0);
  assert.equal((await checks('dev1')).json.changed, 0); // already marked: no-op
  assert.equal((await w.call('dev1', 'PUT', `${base}/quality/na`, { body: { checklistVersion: 1, itemIds: ['QA-23-X1'], na: true } })).statusCode, 400); // reason needed
  assert.equal((await w.call('dev1', 'PUT', `${base}/quality/na`, { body: { checklistVersion: 1, itemIds: ['QA-23-X1'], na: true, note: 'not used' } })).json.changed, 1);
  assert.equal((await w.call('cli', 'PUT', `${base}/quality/na`, { body: { checklistVersion: 1, itemIds: ['QA-23-X1'], na: false } })).statusCode, 403); // staff only
  assert.equal((await w.call('cli', 'GET', `${base}/quality`)).statusCode, 404); // not shown to the customer while draft
  assert.equal((await w.call('dev1', 'POST', `${base}/quality:submit`, { body: { revision: 0 } })).json.revision, 1);
  assert.equal((await w.call('dev1', 'POST', `${base}/quality/checks`, { body: { checklistVersion: 1, ops: [{ itemId: 'QA-01-01', checked: true }], proxyClient: true } })).statusCode, 403); // proxy = admin only
  assert.equal((await checks('cli')).statusCode, 200);
  const cur = (await w.call('cli', 'GET', `${base}/quality`)).json.current;
  const complete = (sub: string, hash: string, extra: Record<string, unknown> = {}) => w.call(sub, 'POST', `${base}/quality:${sub === 'adm' ? 'proxyComplete' : 'complete'}`, { body: { revision: 1, editSeq: cur.editSeq, checksHash: hash, ...extra } });
  const good = checksHash({ projectId: P, revision: 1, checklistVersion: 1, checklistHash: cur.checklistHash, items: checksDigest(cur.items, ids) });
  assert.equal((await complete('cli', 'bad')).statusCode, 409);
  assert.equal((await complete('dev1', good)).statusCode, 403); // staff never completes as the customer
  assert.equal((await complete('adm', good)).statusCode, 400); // proxy note required
  const done = await complete('cli', good);
  assert.equal(done.statusCode, 200); assert.equal(done.json.status, 'completed');
  assert.equal(w.meta0().quality.completedBy, 'cli'); assert.equal(w.meta0().operation.reviewCount, 0); assert.equal(w.meta0().operation.acceptedAt, new Date(NOW).toISOString());
  const du = w.db.tables.main.get('T#org-a#P#p1||DIAGDUE'); // U3d: next automatic diagnosis = acceptance + 4 months (JST day), same Tx
  assert.equal(du?.GSI1PK, 'T#org-a#DIAGDUE'); assert.equal(du?.dueYmd, addMonthsClamp(new Date(NOW + 9 * 3600_000).toISOString().slice(0, 10), 4)); assert.equal(du?.GSI1SK, `${du?.dueYmd}#p1`);
  const rec = w.db.tables.audit.get('T#org-a#P#p1||APPROVAL#quality#r1#approve');
  assert.equal(rec?.checksHash, good); assert.equal(rec?.naCount, 1); assert.deepEqual(rec?.naIds, ['QA-23-X1']); assert.ok(rec?.chainSeq);
  assert.equal((await checks('dev1')).statusCode, 409); // completed: no more edits
  assert.equal((await w.call('dev1', 'POST', `${base}/quality:submit`, { body: { revision: 1 } })).statusCode, 409);
});
test('CR-M1: cross-stage race: design:reopen vs build:submit read each other\'s stage; exactly one wins, the other 409 (META-wide metaRev)', async () => {
  const w = world({ requirements: { status: 'approved', revision: 1 }, design: { status: 'approved', revision: 1 }, build: { status: 'declared', revision: 0, stagingUrl: 'https://s.example.com' } });
  const [a, b] = await Promise.all([
    w.call('adm', 'POST', `${base}/design:reopen`, { body: { revision: 1, note: 'again' } }),
    w.call('dev1', 'POST', `${base}/build:submit`, { body: {} }),
  ]);
  assert.deepEqual([a.statusCode, b.statusCode].sort(), [200, 409]);
  const m = w.meta0();
  assert.ok(!(m.design.status === 'draft' && m.build.status === 'requested'), 'never reopened design with a build in review');
  assert.equal(m.metaRev, 1);
});
test('CR-M1: an archived flip AFTER the in-unit META read fails the Tx (archived is part of the guard); a write with no META op is guarded too', async () => {
  const w = world({ requirements: { status: 'approved', revision: 1 } });
  const orig = w.db.get.bind(w.db);
  let reads = 0;
  w.db.get = async (t, k) => { const r = await orig(t, k); if (k.SK === 'META' && r && ++reads === 2) w.db.put('main', { ...r, archived: true } as never); return r; }; // read 1: loadEnv, read 2: inside the idempotent unit
  const r = await w.call('adm', 'POST', `${base}/messages`, { body: { text: 'hello' } });
  assert.equal(r.statusCode, 409);
  assert.equal(w.db.tables.audit.size, 0);
});
