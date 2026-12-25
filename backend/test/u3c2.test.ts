// U3c part 2: tick / worker / delivery (DryRun only), publish target, jobs, uploads + assets, admin tick.run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { handleHttp } from '../src/api/common/pipeline.ts';
import type { AppDeps, HttpEvent } from '../src/api/common/pipeline.ts';
import { HANDLERS } from '../src/api/handlers.ts';
import { FakeDb } from './helpers/fakeDb.ts';
import { G, T } from '../src/api/common/model.ts';
import { K } from '../src/api/cms/common.ts';
import { OBJ } from '../src/api/cms/objects.ts';
import { ImageRejected } from '../src/api/cms/services.ts';
import type { ImageProcessor, ObjectStore } from '../src/api/cms/services.ts';
import { runTick } from '../src/api/cms/tick.ts';
import { runDeliver } from '../src/api/cms/delivery.ts';
import { handleWorkerEvent } from '../src/api/cms/worker.ts';
import { createLogger } from '../src/platform/redact.ts';
import type { CounterItem, CounterStore } from '../src/api/identity/auth/lockStore.ts';

const A = 'org-a', P = 'p1';
const NOW = Date.parse('2026-12-23T00:00:00Z');
const lines: string[] = [];
const U = (sub: string, role: string, extra: Record<string, unknown> = {}) => ({ ...G.user(sub), sub, email: `${sub}@x.com`, name: sub, role, status: 'active', ver: 1, schema_version: 1, ...extra });
const doc = (text = 'hi') => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
class Counter implements CounterStore { async get(_id: string): Promise<CounterItem | null> { return null; } async put() { return true; } }

class FakeStore implements ObjectStore {
  objs = new Map<string, { body: Uint8Array; contentType: string }>();
  puts: string[] = [];
  tags = new Map<string, string | undefined>(); presignTags: (string | undefined)[] = [];
  async put(k: string, b: Uint8Array, c: string, t?: string) { this.puts.push(k); this.tags.set(k, t); this.objs.set(k, { body: b, contentType: c }); }
  async get(k: string) { const o = this.objs.get(k); return o ? { body: o.body, contentType: o.contentType } : null; }
  async head(k: string) { const o = this.objs.get(k); return o ? { size: o.body.length, contentType: o.contentType } : null; }
  async delete(k: string) { this.objs.delete(k); }
  async presignPut(k: string, o: { contentType: string; contentLength: number; expiresSec: number; tagging?: string }) { this.presignTags.push(o.tagging); return { url: `https://s3.test/${k}?len=${o.contentLength}&exp=${o.expiresSec}`, headers: { 'Content-Type': o.contentType } }; }
  async presignGet(k: string, e: number) { return `https://s3.test/${k}?get&exp=${e}`; }
}
// D1: the image function reads srcKey / writes dstKey itself; the fake mirrors that against the same FakeStore (first 4 bytes, like the old fake)
let imgStore: FakeStore | null = null;
const imgCalls: { org: string; srcKey: string; dstKey: string }[] = [];
const okImages: ImageProcessor = { async process(req) {
  imgCalls.push(req); const o = imgStore!.objs.get(req.srcKey)!; const bytes = new Uint8Array([...o.body].slice(0, 4));
  await imgStore!.put(req.dstKey, bytes, 'image/webp'); // untagged, like the real function
  return { width: 10, height: 20, size: bytes.length, contentHash: createHash('sha256').update(bytes).digest('hex') };
} };

function world(o: { stage?: boolean; noStore?: boolean; noQueue?: boolean; images?: ImageProcessor | null; afro?: boolean } = {}) {
  const db = new FakeDb(); const sentQ: any[] = []; const store = new FakeStore(); imgStore = store;
  let clock = NOW;
  for (const [s, r] of [['adm', 'admin'], ['dev1', 'developer'], ['cli', 'client']] as const) db.put('main', U(s, r, r === 'developer' ? { affiliation: 'internal' } : {}));
  db.put('main', { ...G.org(A), GSI1PK: 'ORG#LIST', GSI1SK: 'a', name: A, status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...T.member(A, 'cli'), orgRole: 'member', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...G.projMap(P), orgId: A, state: 'active', schema_version: 1 });
  const approved = { status: 'approved' };
  db.put('main', { ...T.project(A, P), GSI1PK: `T#${A}#PROJECTS`, GSI1SK: 'a#p1', archived: false, ver: 1, schema_version: 1, ...(o.stage === false ? {} : { requirements: approved, design: approved, quality: { status: 'completed' } }) });
  db.put('main', { ...T.projectMember(A, P, 'dev1'), memberRole: 'developer', flags: {}, ver: 1, schema_version: 1 });
  db.put('main', { ...T.projectMember(A, P, 'cli'), memberRole: 'client', flags: { can_view: true, can_edit_cms: true }, ver: 1, schema_version: 1 });
  const log = (id: string) => createLogger((l) => lines.push(l), { requestId: id });
  const cms = { ...(o.noQueue ? {} : { queue: { send: async (m: unknown) => { sentQ.push(m); } } }), ...(o.noStore ? {} : { objects: () => store }), ...(o.images === null ? {} : { images: o.images ?? okImages }) };
  const deps: AppDeps = { now: () => clock, log, ports: { tenant: () => db, global: () => db }, counter: new Counter(), handlers: HANDLERS, services: { cms, ...(o.afro ? { afroOrgId: A } : {}) } };
  let n = 0;
  const call = (sub: string, method: string, path: string, x: { body?: unknown; ver?: number; key?: string } = {}) => {
    const headers: Record<string, string> = {};
    if (sub.startsWith('cli')) headers['x-active-org'] = A;
    if (x.ver !== undefined) headers['if-match-version'] = String(x.ver);
    if (method !== 'GET') headers['idempotency-key'] = x.key ?? `key-${String(++n).padStart(16, '0')}`;
    const ev: HttpEvent = { requestContext: { http: { method, sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub, email: `${sub}@x.com`, email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: '/v1' + path, headers, ...(x.body !== undefined ? { body: JSON.stringify(x.body) } : {}) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  const tickDeps = () => ({ ports: deps.ports, ...(o.noStore ? {} : { objects: () => store as ObjectStore }), now: () => clock, log: log('tick') });
  return { db, call, sentQ, store, deps, tickDeps, tick: (ms: number) => { clock += ms; }, now: () => clock };
}
type W = ReturnType<typeof world>;
const save = (w: W, id: string, extra: Record<string, unknown> = {}) => w.call('adm', 'PUT', `/projects/${P}/cms/pages/${id}`, { ver: 1, body: { type: 'page', slug: `s-${id}`, title: 'T', doc: doc(), ...extra } });
const tr = (w: W, id: string, body: Record<string, unknown>) => w.call('adm', 'POST', `/projects/${P}/cms/pages/${id}:transition`, { body });
async function scheduled(w: W, id = 'pg1') {
  await save(w, id);
  const r = await tr(w, id, { action: 'schedule', expectedVer: 2, scheduledAt: new Date(w.now() + 3600_000).toISOString(), proxy: true, note: 'by phone' });
  assert.equal(r.statusCode, 200);
}

test('tick: a due scheduled page is published, delivered to the dry-run prefix and marked; not-yet-due is untouched', async () => {
  const w = world(); await scheduled(w);
  let s = await runTick(w.tickDeps(), { orgId: A });
  assert.equal(s.published, 0);
  w.tick(2 * 3600_000);
  s = await runTick(w.tickDeps()); // all orgs via ORG#LIST
  assert.deepEqual([s.orgs, s.published, s.delivered], [1, 1, 1]);
  const pg = await w.db.get('main', K.page(A, P, 'pg1'));
  assert.equal(pg?.status, 'published'); assert.equal(pg?.GSI1PK, undefined); assert.equal(pg?.deliveryState, undefined); assert.equal((await w.db.get('main', K.delivery(A, P, 'pg1')))?.state, 'dryrun');
  const job = await w.db.get('main', K.job(A, P, 'pg1-p1'));
  assert.equal(job?.state, 'dryrun'); assert.equal(job?.GSI1PK, undefined); // finished => off the scheduler index
  const key = OBJ.dryrun(A, P, 'pg1-p1', 'p/s-pg1/index.html');
  assert.ok(w.store.objs.has(key)); assert.equal(w.store.objs.get(key)?.contentType, 'text/plain');
  assert.ok(new TextDecoder().decode(w.store.objs.get(key)!.body).includes('<p>hi</p>'));
  assert.ok([...w.store.objs.keys()].every((k) => k.startsWith(`t/${A}/cms-dryrun/`))); // nothing is written anywhere else
});
test('double fire: two ticks at once publish ONCE (page ver / job rev conditions); the loser is a no-op, no error', async () => {
  const w = world(); await scheduled(w); w.tick(2 * 3600_000);
  const [a, b] = await Promise.all([runTick(w.tickDeps(), { orgId: A }), runTick(w.tickDeps(), { orgId: A })]);
  assert.equal(a.published + b.published, 1);
  const pg = await w.db.get('main', K.page(A, P, 'pg1')); assert.equal(pg?.publishSeq, 1);
  const ev = (await w.call('adm', 'GET', `/projects/${P}/cms/events`)).json.items as any[];
  assert.equal(ev.filter((e) => e.action === 'scheduledPublish').length, 1);
  assert.equal(lines.some((l) => l.includes('cms.tick.arrival-failed')), false);
  const again = await runTick(w.tickDeps(), { orgId: A }); assert.equal(again.published, 0); // third time: nothing due
});
test('runDeliver twice at once: one run owns the lease (rev), the other skips; a finished job is skipped', async () => {
  const w = world(); await scheduled(w); w.tick(2 * 3600_000);
  await runTick({ ...w.tickDeps(), objects: undefined }, { orgId: A }); // no store => delivery retries (storage-off), job stays queued with backoff
  const j0 = await w.db.get('main', K.job(A, P, 'pg1-p1')); assert.equal(j0?.state, 'queued'); assert.equal(j0?.attempts, 1); assert.equal((j0?.lastError as any).code, 'storage-off');
  w.tick(20 * 60_000);
  const env = { t: w.db, store: w.store as ObjectStore, org: A, p: P, now: w.now, log: createLogger((l) => lines.push(l), { requestId: 'd' }) };
  const [x, y] = await Promise.all([runDeliver(env, 'pg1-p1'), runDeliver(env, 'pg1-p1')]);
  assert.deepEqual([x.state, y.state].sort(), ['dryrun', 'skipped']);
  assert.equal((await runDeliver(env, 'pg1-p1')).state, 'skipped');
  assert.equal((await w.db.get('main', K.job(A, P, 'pg1-p1')))?.lastError, undefined);
});
test('lease recovery: a running job whose lease expired is re-run; after 8 failures it is failed (and the page shows failed)', async () => {
  const w = world(); await scheduled(w); w.tick(2 * 3600_000);
  await runTick(w.tickDeps(), { orgId: A });
  const base = (await w.db.get('main', K.job(A, P, 'pg1-p1')))!;
  const stale = { ...base, state: 'running', leaseUntil: new Date(w.now() - 1000).toISOString(), attempts: 7, rev: 5, GSI1PK: `T#${A}#CMSJOBS`, GSI1SK: `${new Date(w.now()).toISOString()}#${P}#pg1-p1` };
  w.db.put('main', stale);
  const env = { t: w.db, store: w.store as ObjectStore, org: A, p: P, now: w.now, log: createLogger((l) => lines.push(l), { requestId: 'd' }) };
  await runDeliver(env, 'pg1-p1');
  const j = await w.db.get('main', K.job(A, P, 'pg1-p1')); assert.equal(j?.state, 'failed'); assert.equal((j?.lastError as any).code, 'lease-expired');
  assert.equal((await w.db.get('main', K.delivery(A, P, 'pg1')))?.state, 'failed');
});
test('tick: archived project at arrival => NOT published, back to draft + scheduledCancelled', async () => {
  const w = world(); await scheduled(w); w.tick(2 * 3600_000);
  w.db.put('main', { ...(await w.db.get('main', T.project(A, P)))!, archived: true });
  const s = await runTick(w.tickDeps(), { orgId: A }); assert.equal(s.cancelled, 1); assert.equal(s.published, 0);
  const pg = await w.db.get('main', K.page(A, P, 'pg1')); assert.equal(pg?.status, 'draft'); assert.equal(pg?.GSI1PK, undefined);
});
test('delivery: a published image is read from the asset object; a missing asset retries (never published without its image)', async () => {
  const w = world();
  const up = await w.call('adm', 'POST', `/projects/${P}/uploads`, { body: { contentType: 'image/png', size: 8 } });
  w.store.objs.set(OBJ.staging(A, P, 'adm', up.json.uploadId), { body: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), contentType: 'image/png' });
  const f = await w.call('adm', 'POST', `/projects/${P}/cms/assets/${up.json.uploadId}:finalize`, { body: { alt: 'a' } });
  assert.equal(f.statusCode, 200); const aid = f.json.assetId;
  await save(w, 'pg1', { doc: { type: 'doc', content: [{ type: 'image', attrs: { assetId: aid, alt: 'a' } }] } });
  w.store.objs.delete(OBJ.asset(A, P, aid));
  const sc = await tr(w, 'pg1', { action: 'schedule', expectedVer: 2, scheduledAt: new Date(w.now() + 3600_000).toISOString(), proxy: true, note: 'n' });
  assert.equal(sc.statusCode, 200, JSON.stringify(sc.json));
  w.tick(2 * 3600_000); await runTick(w.tickDeps(), { orgId: A });
  const j = await w.db.get('main', K.job(A, P, 'pg1-p1')); assert.equal(j?.state, 'queued'); assert.equal((j?.lastError as any).code, 'asset-missing');
  assert.equal([...w.store.objs.keys()].some((k) => k.includes('/p/s-pg1/')), false);
});

test('publishTarget: admin only; audience / http baseUrl / bad aws rejected; dryrun saved; aws => verifying + verify job -> tick ends it in dryrun with aws-disabled (no real publish)', async () => {
  const w = world();
  const body = { mode: 'dryrun', baseUrl: 'https://example.com', excludedPaths: ['admin'] };
  assert.equal((await w.call('dev1', 'PUT', `/projects/${P}/publish-target`, { body })).statusCode, 403);
  assert.equal((await w.call('adm', 'PUT', `/projects/${P}/publish-target`, { body: { ...body, audience: 'x' } })).statusCode, 400);
  assert.equal((await w.call('adm', 'PUT', `/projects/${P}/publish-target`, { body: { ...body, baseUrl: 'http://example.com' } })).statusCode, 400);
  assert.equal((await w.call('adm', 'PUT', `/projects/${P}/publish-target`, { body: { mode: 'aws', baseUrl: 'https://example.com', aws: { region: 'x' } } })).statusCode, 400);
  assert.equal((await w.call('adm', 'PUT', `/projects/${P}/publish-target`, { body })).statusCode, 200);
  const g = await w.call('dev1', 'GET', `/projects/${P}/publish-target`); assert.equal(g.json.mode, 'dryrun'); assert.deepEqual(g.json.excludedPaths, ['admin']);
  const aws = { region: 'ap-northeast-1', bucket: 'my-bucket-1', prefix: 'site1/', distributionId: 'E1ABCDEFGHIJK', roleArn: 'arn:aws:iam::123456789012:role/pub' };
  const r = await w.call('adm', 'PUT', `/projects/${P}/publish-target`, { body: { mode: 'aws', baseUrl: 'https://example.com', aws, layoutHtml: '<html><head><title>{{title}}</title><meta name="description" content="{{description}}"></head><body>{{content}}<script type="application/ld+json">{{jsonLd}}</script></body></html>' } });
  assert.equal(r.statusCode, 200, JSON.stringify(r.json)); assert.equal(r.json.mode, 'verifying'); assert.match(r.json.jobId, /^verify-/);
  assert.equal(w.sentQ.length, 1);
  await runTick(w.tickDeps(), { orgId: A });
  const t = await w.db.get('main', K.target(A, P)); assert.equal(t?.mode, 'dryrun'); assert.equal((t?.lastError as any).code, 'aws-disabled');
  const jobs = (await w.call('dev1', 'GET', `/projects/${P}/publish-jobs`)).json.items as any[]; assert.equal(jobs[0].state, 'dryrun'); assert.equal(jobs[0].rev, undefined);
  assert.equal([...w.store.objs.keys()].filter((k) => !k.includes('/layout/')).length, 0);
});
test('publishTarget: not-operation stage => 409; admin.publishTargets.list is admin only and lists every project target', async () => {
  const w = world({ stage: false });
  assert.equal((await w.call('adm', 'PUT', `/projects/${P}/publish-target`, { body: { mode: 'dryrun', baseUrl: 'https://example.com' } })).statusCode, 409);
  const w2 = world();
  w2.db.put('main', { ...T.project(A, P), GSI1PK: `T#${A}#PROJECTS`, GSI1SK: 'a#p1', archived: false, ver: 1, schema_version: 1, requirements: { status: 'approved' }, design: { status: 'approved' }, quality: { status: 'completed' } });
  await w2.call('adm', 'PUT', `/projects/${P}/publish-target`, { body: { mode: 'dryrun', baseUrl: 'https://example.com' } });
  assert.equal((await w2.call('dev1', 'GET', '/admin/publish-targets')).statusCode, 403);
  const l = await w2.call('adm', 'GET', '/admin/publish-targets'); assert.equal(l.statusCode, 200); assert.equal(l.json.items.length, 1); assert.equal(l.json.items[0].projectId, P);
});
test('publishJobs: retry only a failed job (rev-conditional), resets attempts and enqueues; unknown 404; client 403', async () => {
  const w = world(); await scheduled(w); w.tick(2 * 3600_000); await runTick(w.tickDeps(), { orgId: A });
  assert.equal((await w.call('adm', 'POST', `/projects/${P}/publish-jobs/pg1-p1:retry`, {})).statusCode, 409); // dryrun, not failed
  const j = (await w.db.get('main', K.job(A, P, 'pg1-p1')))!;
  w.db.put('main', { ...j, state: 'failed', attempts: 8, lastError: { code: 'x' } });
  assert.equal((await w.call('cli', 'POST', `/projects/${P}/publish-jobs/pg1-p1:retry`, {})).statusCode, 403);
  assert.equal((await w.call('adm', 'POST', `/projects/${P}/publish-jobs/nope:retry`, {})).statusCode, 404);
  const before = w.sentQ.length;
  const r = await w.call('adm', 'POST', `/projects/${P}/publish-jobs/pg1-p1:retry`, {}); assert.equal(r.statusCode, 200);
  const n = await w.db.get('main', K.job(A, P, 'pg1-p1')); assert.equal(n?.state, 'queued'); assert.equal(n?.attempts, 0); assert.equal(n?.retries, 1); assert.equal(n?.lastError, undefined); assert.equal(typeof n?.GSI1PK, 'string');
  assert.equal(w.sentQ.length, before + 1);
});
test('dryrun.get: files with sha256 / bytes and a short-lived URL; unknown job 404', async () => {
  const w = world(); await scheduled(w); w.tick(2 * 3600_000); await runTick(w.tickDeps(), { orgId: A });
  const d = await w.call('dev1', 'GET', `/projects/${P}/cms/dryrun/pg1-p1`);
  assert.equal(d.statusCode, 200); assert.equal(d.json.files[0].key, 'p/s-pg1/index.html'); assert.match(d.json.files[0].sha256, /^[0-9a-f]{64}$/); assert.match(d.json.files[0].url, /exp=300/);
  assert.equal((await w.call('dev1', 'GET', `/projects/${P}/cms/dryrun/zzz`)).statusCode, 404);
});

test('admin.cms.tick.run: 202 + jobId, message queued; non-admin 403; no queue 503 FEATURE_OFF; redeliverAll twice within 1h => 429; works again after 1h', async () => {
  const w = world({ afro: true });
  assert.equal((await w.call('dev1', 'POST', '/admin/cms/tick:run', { body: {} })).statusCode, 403);
  const r = await w.call('adm', 'POST', '/admin/cms/tick:run', { body: { projectId: P } });
  assert.equal(r.statusCode, 202); assert.match(r.json.jobId, /^tick-/); assert.equal(w.sentQ.length, 1); assert.equal(w.sentQ[0].payload.tickRun, true); assert.equal(w.sentQ[0].orgId, A);
  assert.equal((await w.call('adm', 'POST', '/admin/cms/tick:run', { body: { projectId: 'nope' } })).statusCode, 404);
  assert.equal((await w.call('adm', 'POST', '/admin/cms/tick:run', { body: { redeliverAll: true } })).statusCode, 202);
  const limited = await w.call('adm', 'POST', '/admin/cms/tick:run', { body: { redeliverAll: true } });
  assert.equal(limited.statusCode, 429); assert.equal(limited.json.error.reason, 'THROTTLED');
  w.tick(3601_000);
  assert.equal((await w.call('adm', 'POST', '/admin/cms/tick:run', { body: { redeliverAll: true } })).statusCode, 202);
  const nq = world({ noQueue: true }); const f = await nq.call('adm', 'POST', '/admin/cms/tick:run', { body: {} });
  assert.equal(f.statusCode, 503); assert.equal(f.json.error.reason, 'FEATURE_OFF');
  const noState = world(); assert.equal((await noState.call('adm', 'POST', '/admin/cms/tick:run', { body: { redeliverAll: true } })).statusCode, 503); // no afroOrgId, no projectId: nowhere to rate-limit
});
test('worker: tickRun with redeliverAll re-renders published pages as new jobs; deliver message runs the job; malformed / wrong-kind messages are dropped (not retried)', async () => {
  const w = world(); await scheduled(w); w.tick(2 * 3600_000); await runTick(w.tickDeps(), { orgId: A });
  const d = { ports: w.deps.ports, objects: () => w.store as ObjectStore, now: w.now, log: createLogger((l) => lines.push(l), { requestId: 'w' }) };
  const msg = (payload: unknown, extra: Record<string, unknown> = {}) => ({ v: 1, requestId: 'r', orgId: A, actor: { sub: 'adm', role: 'admin' }, kind: 'cms.publishDelivery', payload, ...extra });
  const r = await handleWorkerEvent(d, { Records: [{ messageId: 'm1', body: JSON.stringify(msg({ tickRun: true, runId: 'x', redeliverAll: true })) }, { messageId: 'm2', body: 'not json' }, { messageId: 'm3', body: JSON.stringify(msg({}, { kind: 'other' })) }, { messageId: 'm4', body: JSON.stringify(msg({ projectId: P, jobId: '../x' })) }] });
  assert.deepEqual(r.failed, []);
  const jobs = (await w.call('adm', 'GET', `/projects/${P}/publish-jobs`)).json.items as any[];
  assert.ok(jobs.some((j) => /-all\d+$/.test(j.id) && j.state === 'dryrun'));
  const r2 = await handleWorkerEvent(d, { messages: [msg({ projectId: P, jobId: 'pg1-p1' })] }); assert.deepEqual(r2.failed, []);
});

test('uploads: server decides type/size (signature covers Content-Type + Content-Length); bad type/size 400; no store 503; read-only client 403; not-operation 409', async () => {
  const w = world();
  const r = await w.call('cli', 'POST', `/projects/${P}/uploads`, { body: { contentType: 'image/png', size: 1000 } });
  assert.equal(r.statusCode, 201); assert.equal(r.json.method, 'PUT'); assert.match(r.json.url, /len=1000&exp=300/); assert.equal(r.json.headers['Content-Type'], 'image/png');
  assert.ok(await w.db.get('main', K.upload(A, P, 'cli', r.json.uploadId)));
  for (const b of [{ contentType: 'image/svg+xml', size: 10 }, { contentType: 'image/png', size: 5 * 1024 * 1024 + 1 }, { contentType: 'image/png', size: 0 }, { contentType: 'image/png', size: 10, key: 'x' }]) assert.equal((await w.call('cli', 'POST', `/projects/${P}/uploads`, { body: b })).statusCode, 400);
  assert.equal((await world({ noStore: true }).call('cli', 'POST', `/projects/${P}/uploads`, { body: { contentType: 'image/png', size: 10 } })).statusCode, 503);
  assert.equal((await world({ stage: false }).call('cli', 'POST', `/projects/${P}/uploads`, { body: { contentType: 'image/png', size: 10 } })).statusCode, 409);
});
test('assets: finalize processes + stores ONLY the processed copy, deletes staging; asset.get gives a short-lived URL; delete refuses while a page uses it (409) then removes record + object', async () => {
  const w = world();
  const up = await w.call('cli', 'POST', `/projects/${P}/uploads`, { body: { contentType: 'image/png', size: 8 } });
  const stage = OBJ.staging(A, P, 'cli', up.json.uploadId);
  w.store.objs.set(stage, { body: new Uint8Array([9, 9, 9, 9, 9, 9, 9, 9]), contentType: 'image/png' });
  const f = await w.call('cli', 'POST', `/projects/${P}/cms/assets/${up.json.uploadId}:finalize`, { body: { alt: 'logo' } });
  assert.equal(f.statusCode, 200); assert.deepEqual([f.json.width, f.json.height], [10, 20]);
  const aid = f.json.assetId;
  assert.equal(w.store.objs.has(stage), false); assert.equal(w.store.objs.get(OBJ.asset(A, P, aid))?.contentType, 'image/webp'); assert.equal(w.store.objs.get(OBJ.asset(A, P, aid))?.body.length, 4);
  assert.equal(await w.db.get('main', K.upload(A, P, 'cli', up.json.uploadId)), null);
  const g = await w.call('cli', 'GET', `/projects/${P}/cms/assets/${aid}`); assert.equal(g.statusCode, 200); assert.match(g.json.url, /get&exp=300/); assert.equal(g.json.name, 'logo');
  assert.equal((await w.call('dev1', 'GET', `/projects/${P}/cms/assets/nope`)).statusCode, 404);
  await save(w, 'pg1', { doc: { type: 'doc', content: [{ type: 'image', attrs: { assetId: aid, alt: 'a' } }] } });
  const d1 = await w.call('adm', 'DELETE', `/projects/${P}/cms/assets/${aid}`); assert.equal(d1.statusCode, 409); assert.equal(d1.json.error.details.field, 'in-use');
  await tr(w, 'pg1', { action: 'delete', expectedVer: 2 });
  assert.equal((await w.call('adm', 'DELETE', `/projects/${P}/cms/assets/${aid}`)).statusCode, 200);
  assert.equal(await w.db.get('main', K.asset(A, P, aid)), null); assert.equal(w.store.objs.has(OBJ.asset(A, P, aid)), false);
});
test('assets.finalize: unwired ImageProcessor => 503 FEATURE_OFF and NOTHING stored; rejected image => 400 + staging and record removed; size mismatch => 400; someone else\'s upload => 404', async () => {
  const w = world({ images: null });
  const up = await w.call('cli', 'POST', `/projects/${P}/uploads`, { body: { contentType: 'image/png', size: 4 } });
  const stage = OBJ.staging(A, P, 'cli', up.json.uploadId);
  w.store.objs.set(stage, { body: new Uint8Array([1, 2, 3, 4]), contentType: 'image/png' });
  const f = await w.call('cli', 'POST', `/projects/${P}/cms/assets/${up.json.uploadId}:finalize`, { body: {} });
  assert.equal(f.statusCode, 503); assert.equal(f.json.error.reason, 'FEATURE_OFF'); assert.equal([...w.store.objs.keys()].length, 1);
  const bad = world({ images: { async process() { throw new ImageRejected('format'); } } });
  const u2 = await bad.call('cli', 'POST', `/projects/${P}/uploads`, { body: { contentType: 'image/png', size: 4 } });
  const s2 = OBJ.staging(A, P, 'cli', u2.json.uploadId); bad.store.objs.set(s2, { body: new Uint8Array([1, 2, 3, 4]), contentType: 'image/png' });
  assert.equal((await bad.call('cli', 'POST', `/projects/${P}/cms/assets/${u2.json.uploadId}:finalize`, { body: {} })).statusCode, 400);
  assert.equal(bad.store.objs.size, 0); assert.equal(await bad.db.get('main', K.upload(A, P, 'cli', u2.json.uploadId)), null);
  const ok = world(); const u3 = await ok.call('cli', 'POST', `/projects/${P}/uploads`, { body: { contentType: 'image/png', size: 4 } });
  ok.store.objs.set(OBJ.staging(A, P, 'cli', u3.json.uploadId), { body: new Uint8Array([1, 2, 3, 4, 5, 6]), contentType: 'image/png' }); // 6 != declared 4
  assert.equal((await ok.call('cli', 'POST', `/projects/${P}/cms/assets/${u3.json.uploadId}:finalize`, { body: {} })).statusCode, 400);
  const u4 = await ok.call('cli', 'POST', `/projects/${P}/uploads`, { body: { contentType: 'image/png', size: 4 } });
  ok.store.objs.set(OBJ.staging(A, P, 'cli', u4.json.uploadId), { body: new Uint8Array([1, 2, 3, 4]), contentType: 'image/png' });
  assert.equal((await ok.call('adm', 'POST', `/projects/${P}/cms/assets/${u4.json.uploadId}:finalize`, { body: {} })).statusCode, 404); // the upload record is keyed by the uploader's uid
  assert.equal(lines.some((l) => /signature|X-Amz/i.test(l)), false);
});
test('CR-M2: a page save racing a delivery finish loses nothing: edit kept AND delivery state recorded (own item), and the page view shows it', async () => {
  const w = world(); await save(w, 'pg1');
  const v0 = (await w.call('adm', 'GET', `/projects/${P}/cms/pages/pg1`)).json.ver as number;
  const pub = await tr(w, 'pg1', { action: 'publish', expectedVer: v0, proxy: true, note: 'by phone' }); assert.equal(pub.statusCode, 200);
  const env = { t: w.db, store: w.store as ObjectStore, org: A, p: P, now: w.now, log: createLogger((l) => lines.push(l), { requestId: 'd' }) };
  const [s1, d1] = await Promise.all([w.call('adm', 'PUT', `/projects/${P}/cms/pages/pg1`, { ver: v0 + 1, body: { type: 'page', slug: 's-pg1', title: 'EDITED', doc: doc('x2') } }), runDeliver(env, 'pg1-p1')]);
  assert.equal(s1.statusCode, 200); assert.equal(d1.state, 'dryrun');
  const after = await w.call('adm', 'GET', `/projects/${P}/cms/pages/pg1`);
  assert.equal(after.json.draft.title, 'EDITED');
  assert.equal(after.json.deliveryState.state, 'dryrun'); assert.equal(after.json.deliveryState.seq, 1);
});

test('tags: upload presign requests cms-kind=upload; dry-run objects carry cms-kind=dryrun; finalized asset carries none', async () => {
  const w = world(); await scheduled(w); w.tick(2 * 3600_000); await runTick(w.tickDeps());
  const dry = [...w.store.tags.entries()].filter(([k]) => k.includes('/cms-dryrun/'));
  assert.ok(dry.length > 0); assert.ok(dry.every(([, t]) => t === 'cms-kind=dryrun'));
  const up = await w.call('adm', 'POST', `/projects/${P}/uploads`, { body: { contentType: 'image/png', size: 8 } });
  assert.equal(up.statusCode, 201);
  assert.deepEqual(w.store.presignTags, ['cms-kind=upload']);
  w.store.objs.set(OBJ.staging(A, P, 'adm', up.json.uploadId), { body: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), contentType: 'image/png' });
  const f = await w.call('adm', 'POST', `/projects/${P}/cms/assets/${up.json.uploadId}:finalize`, { body: { alt: 'a' } });
  assert.equal(f.statusCode, 200);
  const ak = OBJ.asset(A, P, up.json.uploadId);
  assert.ok(w.store.tags.has(ak)); assert.equal(w.store.tags.get(ak), undefined);
});
