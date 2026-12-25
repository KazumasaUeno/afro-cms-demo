// U3e part 2 review fix batch: CR-M1 (per-variant Catch), CR-M2 (expired lease), SEC M-B (global running-run cap), M-C (ObjectStore.list on the real wrapper), M-D (presigned HTML URLs), minors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handleHttp } from '../src/api/common/pipeline.ts';
import type { AppDeps, HttpEvent } from '../src/api/common/pipeline.ts';
import { HANDLERS } from '../src/api/handlers.ts';
import { FakeDb } from './helpers/fakeDb.ts';
import { G, T } from '../src/api/common/model.ts';
import type { CounterItem, CounterStore } from '../src/api/identity/auth/lockStore.ts';
import { createLogger } from '../src/platform/redact.ts';
import { K, META } from '../src/api/project/common.ts';
import { jobKey } from '../src/jobs/ai/store.ts';
import { briefStep as sBrief, failStep as sFail, finishStep as sFinish, generateStep as sGen } from '../src/jobs/studio/steps.ts';
import { configureStudioRuntime, resetStudioRuntime } from '../src/jobs/studio/runtime.ts';
import { studioKeys, studioRunIdFor } from '../src/jobs/studio/model.ts';
import { briefStep as pBrief, configurePresentRuntime, resetPresentRuntime } from '../src/jobs/present/index.ts';
import { presentKeys, presentRunIdFor } from '../src/jobs/present/model.ts';
import { acquireRun, RUNCAP_KEY, runCap } from '../src/jobs/runcap.ts';
import { s3ObjectStore } from '../src/api/cms/adapters/s3.ts';
import { objectsWith } from '../src/lambda/tenant-store.ts';
import { PRESENT_AFTER_CSP } from '../src/shared/vendor/presentContract.ts';
import type { MessageEnvelope } from '../contracts/index.ts';

const NOW = Date.parse('2026-12-24T00:00:00Z');
const lines: string[] = [];
const mkLog = () => createLogger((l) => lines.push(l), { requestId: 'r', fn: 't' });
const U = (sub: string, role: string) => ({ ...G.user(sub), sub, email: `${sub}@x.com`, name: sub, role, status: 'active', ver: 1, schema_version: 1 });
class Counter implements CounterStore { m = new Map<string, CounterItem>(); async get(id: string) { return this.m.get(id) ?? null; } async put(i: CounterItem, v: number | null) { const c = this.m.get(i.PK); if ((v === null) !== (c === undefined) || (c && c.ver !== v)) return false; this.m.set(i.PK, i); return true; } }
class Store {
  objs = new Map<string, Uint8Array>(); presigns: { key: string; sec: number; o?: { contentDisposition?: string } }[] = [];
  async put(k: string, b: Uint8Array) { this.objs.set(k, b); }
  async get(k: string) { const b = this.objs.get(k); return b ? { body: b } : null; }
  async head(k: string) { return this.objs.has(k) ? { size: 1 } : null; }
  async delete(k: string) { this.objs.delete(k); }
  async list(prefix: string, limit: number) { return [...this.objs.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, limit); }
  async presignPut(): Promise<never> { throw new Error('x'); }
  async presignGet(key: string, sec: number, o?: { contentDisposition?: string }) { this.presigns.push({ key, sec, ...(o ? { o } : {}) }); return `https://s3.test/${key}`; }
}

// ---------------------------------------------------------------------------------------------------------------- CR-M1
const O = 'org-a', P = 'p1', PK_ = 'a-home';
const runId = studioRunIdFor(P, PK_, 'req-0123456789abcdef');
const jobId = 'j' + 'a'.repeat(30);
const HTML = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${PRESENT_AFTER_CSP}"><title>t</title></head><body><h1>hi</h1></body></html>`;
const senv = (extra: Record<string, unknown> = {}) => ({ v: 1 as const, requestId: 'rq', orgId: O, actor: { sub: 'u', role: 'admin' as const }, kind: 'studio.run', payload: { jobId, projectId: P, pageKey: PK_, runId, ...extra } });
const sdeps = (db: FakeDb) => ({ ports: { tenant: () => db, global: () => db } as never, now: () => NOW, log: mkLog() });
function sseed(db: FakeDb): void {
  const base = { schema_version: 1, ver: 1 };
  db.put('main', { ...studioKeys.run(O, P, PK_, runId), ...base, entity: 'STUDIO_RUN', state: 'queued', runGen: 1, variants: ['minimal', 'creative', 'premium'], basis: { sitemapRevision: 1 }, styleVersion: null });
  for (const v of ['minimal', 'creative', 'premium']) db.put('main', { ...studioKeys.runVar(O, P, PK_, runId, v), ...base, entity: 'STUDIO_RUN_VAR', variant: v, status: 'queued', attempt: 1 });
  const empty = { cur: null, prev: null, curGen: null, curSha: null, prevGen: null, last: 'queued', errorCode: null, checkStatus: null };
  db.put('main', { ...studioKeys.page(O, P, PK_), ...base, entity: 'STUDIO_PAGE', status: 'running', variants: { minimal: empty, creative: empty, premium: empty } });
  db.put('main', { ...studioKeys.lock(O, P), ...base, activeRunId: runId, activePageKey: PK_, lockUntil: NOW + 1e6 });
  db.put('main', { PK: `T#${O}#P#${P}`, SK: 'META', ...base, archived: false });
  db.put('main', { ...jobKey(O, P, jobId), ...base, entity: 'JOB', jobId, state: 'queued', kind: 'studioAi.run' });
}
const swire = (store: Store) => configureStudioRuntime({ mode: 'on', objects: () => store as never, images: { reencode: async () => null, shrink: async () => null }, generator: { brief: async () => ({ brief: { a: 1 }, siteText: 't', siteStatus: 'read' as const, images: [] }), generate: async () => ({ html: HTML, images: [] }), check: async () => ({ status: 'ok' as const, codes: [] }) } });
const runOf = (db: FakeDb) => db.get('main', studioKeys.run(O, P, PK_, runId));
const rvOf = (db: FakeDb, v: string) => db.get('main', studioKeys.runVar(O, P, PK_, runId, v));

test('CR-M1: a Map item Catch (payload.variant) fails ONLY that variant; the run stays open, siblings finish, finish closes it as done/partial', async () => {
  const db = new FakeDb(); sseed(db); const store = new Store(); swire(store);
  assert.equal((await sBrief(sdeps(db), senv())).outcome, 'ok');
  const f = await sFail(sdeps(db), senv({ variant: 'creative' }), { Error: 'States.Timeout' });
  assert.deepEqual([f.outcome, f.code], ['failed', 'lease-expired']);
  assert.equal((await runOf(db))!.state, 'running', 'the run is NOT closed by one variant');
  assert.equal((await db.get('main', studioKeys.lock(O, P)))!.activeRunId, runId, 'lock still held');
  assert.equal((await rvOf(db, 'creative'))!.status, 'failed');
  assert.equal(((await db.get('main', studioKeys.page(O, P, PK_)))!.variants as Record<string, Record<string, unknown>>).creative!.last, 'failed');
  assert.equal((await sFail(sdeps(db), senv({ variant: 'creative' }))).outcome, 'skip', 'replay');
  assert.equal((await sGen(sdeps(db), senv({ variant: 'minimal' }))).outcome, 'ok');
  assert.equal((await sGen(sdeps(db), senv({ variant: 'premium' }))).outcome, 'ok');
  assert.equal((await sFinish(sdeps(db), senv())).outcome, 'ok', 'mixed success / failure closes as done');
  const run = (await runOf(db))!; assert.equal(run.state, 'done');
  assert.equal((await db.get('main', studioKeys.page(O, P, PK_)))!.status, 'partial');
  assert.equal((await db.get('main', studioKeys.lock(O, P)))!.activeRunId, null);
  assert.equal((await db.get('main', jobKey(O, P, jobId)))!.state, 'succeeded');
});
test('CR-M1: every variant Catch\'d => finish closes the run failed; a brief Catch (no variant) still closes the whole run', async () => {
  const db = new FakeDb(); sseed(db);
  for (const v of ['minimal', 'creative', 'premium']) assert.equal((await sFail(sdeps(db), senv({ variant: v }), 'FEATURE_OFF')).code, 'unavailable');
  assert.equal((await runOf(db))!.state, 'queued');
  assert.equal((await sFinish(sdeps(db), senv())).outcome, 'failed'); assert.equal((await runOf(db))!.state, 'failed');
  const db2 = new FakeDb(); sseed(db2);
  assert.equal((await sFail(sdeps(db2), senv(), { Error: 'States.TaskFailed' })).outcome, 'failed');
  assert.equal((await runOf(db2))!.state, 'failed'); assert.equal((await db2.get('main', studioKeys.lock(O, P)))!.activeRunId, null);
});

// ---------------------------------------------------------------------------------------------------------------- present world
const AFRO = 'org-afro';
const REQ = 'req-aaaaaaaa1';
const ANS = { r1: 'a' };
function pworld(o: { device?: string } = {}) {
  resetPresentRuntime(); resetStudioRuntime();
  const db = new FakeDb(); const store = new Store(); let n = 0; const flows: MessageEnvelope[] = []; let flowFail = false;
  for (const [s, r] of [['adm', 'admin'], ['adm2', 'admin']] as const) db.put('main', U(s, r));
  configurePresentRuntime({
    mode: 'on', objects: () => store as never,
    flow: { enqueue: async (e: MessageEnvelope) => { if (flowFail) throw new Error('down'); flows.push(e); } },
    generator: { async brief() { return { brief: { device: o.device ?? 'pc' } }; }, async image2html() { return { html: '<html></html>' }; }, async after() { return { afterHtml: '<div></div>' }; }, async check() { return { status: 'ok' as const, check: {} }; } },
  });
  const clock = { t: NOW };
  const deps: AppDeps = { now: () => clock.t, log: (id) => createLogger((l) => lines.push(l), { requestId: id }), ports: { tenant: () => db, global: () => db }, counter: new Counter(), handlers: HANDLERS, services: { afroOrgId: AFRO, ...{} } };
  const call = (sub: string, method: string, path: string, x: { body?: unknown; key?: string } = {}) => {
    const headers: Record<string, string> = {};
    if (method !== 'GET') headers['idempotency-key'] = x.key ?? `key-${String(++n).padStart(16, '0')}`;
    const ev: HttpEvent = { requestContext: { http: { method, sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub, email: `${sub}@x.com`, email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: '/v1' + path, headers, ...(x.body !== undefined ? { body: JSON.stringify(x.body) } : {}) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  const run = (id: string) => db.tables.main.get(`${presentKeys.run(AFRO, id).PK}||META`) as Record<string, any> | undefined;
  const create = async (sub: string, req: string) => { await call(sub, 'POST', '/present/runs', { body: { requestId: req, url: null } }); return presentRunIdFor(sub, req); };
  const submit = (sub: string, id: string, x: { key?: string } = {}) => call(sub, 'POST', `/present/runs/${id}:submitHearing`, { body: { answers: ANS }, ...x });
  const sd = () => ({ ports: { tenant: () => db, global: () => db } as never, now: () => clock.t, log: mkLog() });
  const penv = (id: string, extra: Record<string, unknown> = {}) => ({ v: 1 as const, requestId: 'req-1', orgId: AFRO, actor: { sub: 'system', role: 'system' as const }, kind: 'present.run', payload: { runId: id, gen: 1, ...extra } });
  return { db, store, flows, call, run, create, submit, clock, sd, penv, failFlow: (b: boolean) => { flowFail = b; } };
}

test('CR-M2 present: whole execution timed out (brief stage) => get / list show failed lease-expired; retryStage(brief) restarts; same key replays (one flow)', async () => {
  const w = pworld(); const id = await w.create('adm', REQ);
  assert.equal((await w.submit('adm', id)).statusCode, 200); assert.equal(w.flows.length, 1);
  assert.equal((await w.call('adm', 'GET', `/present/runs/${id}`)).json.state, 'generating', 'lease still live');
  assert.equal((await w.call('adm', 'POST', `/present/runs/${id}:retryStage`, { body: { target: 'brief' } })).statusCode, 409, 'live run cannot be retried');
  w.clock.t += 181_000; // brief lease (180 s) is over; nothing ran `fail`
  const g = await w.call('adm', 'GET', `/present/runs/${id}`); assert.deepEqual([g.json.state, g.json.errorCode], ['failed', 'lease-expired']);
  const l = await w.call('adm', 'GET', '/present/runs'); assert.deepEqual([l.json.items[0].state, l.json.items[0].errorCode], ['failed', 'lease-expired']);
  const r1 = await w.call('adm', 'POST', `/present/runs/${id}:retryStage`, { body: { target: 'brief' }, key: 'key-retry-00000001' }); assert.equal(r1.statusCode, 200, JSON.stringify(r1.json));
  assert.equal(w.flows.length, 2); assert.equal(w.run(id)!.runGen, 2); assert.equal(w.run(id)!.state, 'generating');
  const r2 = await w.call('adm', 'POST', `/present/runs/${id}:retryStage`, { body: { target: 'brief' }, key: 'key-retry-00000001' }); assert.deepEqual(r2.json, r1.json); assert.equal(w.flows.length, 2, 'idempotent: no third flow');
  assert.equal((await w.call('adm', 'GET', `/present/runs/${id}`)).json.state, 'generating', 'new lease');
});
test('CR-M2 present: variants stage timed out => queued/generating variants read as failed and are retried (attempt + 1); a ready PC variant makes the run read ready', async () => {
  const w = pworld(); const id = await w.create('adm', REQ); await w.submit('adm', id);
  const b = await pBrief(w.sd(), w.penv(id)); assert.equal(b.targets!.length, 3);
  const v1 = presentKeys.variant(AFRO, id, 1, false); const cur = w.db.tables.main.get(`${v1.PK}||${v1.SK}`)!;
  w.db.put('main', { ...cur, status: 'ready' }); // one variant finished before the timeout
  w.clock.t += 30 * 60_000; // past the variant lease (28 min)
  const g = await w.call('adm', 'GET', `/present/runs/${id}`); assert.equal(g.json.state, 'ready');
  assert.deepEqual(g.json.variants.map((v: any) => v.status).sort(), ['failed', 'failed', 'ready']); assert.ok(g.json.variants.filter((v: any) => v.status === 'failed').every((v: any) => v.errorCode === 'lease-expired'));
  const r = await w.call('adm', 'POST', `/present/runs/${id}:retryStage`, { body: { target: 'variants' } }); assert.equal(r.statusCode, 200, JSON.stringify(r.json)); assert.deepEqual(r.json.variants.sort(), [0, 2]);
  const v0 = w.db.tables.main.get(`${presentKeys.variant(AFRO, id, 0, false).PK}||V#0`)!; assert.deepEqual([v0.status, v0.attempt], ['queued', 2]);
  assert.equal((await w.call('adm', 'GET', `/present/runs/${id}`)).json.state, 'generating');
});
test('CR-M2 studio: a page left running by an expired lock reads failed, and a new start is allowed (lock lapsed)', async () => {
  const db = new FakeDb(); sseed(db);
  db.put('main', { ...studioKeys.lock(O, P), schema_version: 1, ver: 1, activeRunId: runId, activePageKey: PK_, lockUntil: NOW - 1 });
  const src = readFileSync(new URL('../src/jobs/studio/admin.ts', import.meta.url), 'utf8'); assert.match(src, /stuck\(it\)/);
  // behavioural check through the read route
  resetStudioRuntime(); configureStudioRuntime({ mode: 'on' });
  db.put('main', { ...G.org(O), name: 'A', status: 'active', ver: 1, schema_version: 1 }); db.put('main', U('adm', 'admin')); db.put('main', { ...G.projMap(P), orgId: O, state: 'active', schema_version: 1 });
  db.put('main', { ...T.project(O, P), archived: false, ver: 1, schema_version: 1, metaRev: 0 });
  const deps: AppDeps = { now: () => NOW, log: (id) => createLogger((l) => lines.push(l), { requestId: id }), ports: { tenant: () => db, global: () => db }, counter: new Counter(), handlers: HANDLERS, services: {} };
  const ev: HttpEvent = { requestContext: { http: { method: 'GET', sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub: 'adm', email: 'adm@x.com', email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: `/v1/projects/${P}/studio-ai`, headers: {} };
  const r = await handleHttp(deps, ev); const j = JSON.parse(r.body!) as Record<string, any>; assert.equal(r.statusCode, 200, r.body);
  assert.equal(j.lock.active, false); assert.equal(j.pages[0].status, 'failed'); assert.ok(Object.values(j.pages[0].variants as Record<string, any>).every((v) => v.last === 'failed' && v.errorCode === 'lease-expired'));
  resetStudioRuntime();
});

// ---------------------------------------------------------------------------------------------------------------- SEC M-B
test('SEC M-B: global cap across present + studio: BUSY 429 at the cap; freed by a finished run, by lease expiry, by an enqueue failure; a 429 writes nothing', async () => {
  process.env.RUN_CONCURRENCY_CAP = '2';
  try {
    const w = pworld();
    // a studio project in org-a (own lock, so its start is independent of the present runs)
    const A = 'org-a', PRJ = 'p1', HOME = 'a-home';
    w.db.put('main', { ...G.org(A), name: 'A', status: 'active', ver: 1, schema_version: 1 }); w.db.put('main', { ...G.projMap(PRJ), orgId: A, state: 'active', schema_version: 1 });
    w.db.put('main', { ...T.project(A, PRJ), archived: false, ver: 1, schema_version: 1, metaRev: 0, sitemap: { status: 'approved', revision: 1, approvedRevision: 1, contentHash: 'h' }, design: { status: 'draft', revision: 0 } });
    w.db.put('main', { ...K(A, PRJ, 'SITEMAP', 'V', '1'), revision: 1, contentHash: 'h', ver: 1, schema_version: 1, pages: [{ id: HOME, label: 'Top', path: '/', kind: 'home' }] });
    const sent: unknown[] = [];
    configureStudioRuntime({ mode: 'on', generator: {} as never, flow: { enqueue: async (e: unknown) => { sent.push(e); } } as never, objects: (() => w.store) as never, images: {} as never });
    const slots = () => Object.keys(((w.db.tables.main.get(`${RUNCAP_KEY.PK}||${RUNCAP_KEY.SK}`) as { slots?: Record<string, unknown> } | undefined)?.slots) ?? {});
    const sbody = { pageKey: HOME, requestId: 'req-0123456789abcdef', scope: 'all', expect: { sitemapRevision: 1, styleVersion: null } };
    const s1 = await w.call('adm', 'POST', `/projects/${PRJ}/studio-ai/runs`, { body: sbody }); assert.equal(s1.statusCode, 202, JSON.stringify(s1.json) + lines.slice(-2).join('|'));
    const studioRun = studioRunIdFor(PRJ, HOME, sbody.requestId);
    const p1 = await w.create('adm', 'req-pres-00001'); assert.equal((await w.submit('adm', p1)).statusCode, 200);
    assert.equal(slots().length, 2);
    const p2 = await w.create('adm', 'req-pres-00002');
    const busy = await w.submit('adm', p2); assert.equal(busy.statusCode, 429, JSON.stringify(busy.json)); assert.equal(busy.json.error.details.reason, 'BUSY'); assert.ok(busy.headers['Retry-After'] ?? busy.headers['retry-after']);
    assert.equal(slots().length, 2, 'a 429 leaves the counter alone'); assert.equal(w.run(p2)!.state, 'hearing'); assert.equal(w.flows.length, 1);
    // studio start is refused too while full (other page requestId => other run; project lock is its own refusal, so use a second project)
    // finish / fail frees: the studio run ends (a finish step would write state done)
    const sk = studioKeys.run(A, PRJ, HOME, studioRun); w.db.put('main', { ...w.db.tables.main.get(`${sk.PK}||${sk.SK}`)!, state: 'done' });
    assert.equal((await w.submit('adm', p2)).statusCode, 200, 'freed by the finished studio run');
    assert.deepEqual(slots().sort(), [p1, p2].sort());
    const p3 = await w.create('adm', 'req-pres-00003'); assert.equal((await w.submit('adm', p3)).statusCode, 429);
    w.clock.t += 31 * 60_000; // lease expiry frees both (their executions are dead)
    assert.equal((await w.submit('adm', p3)).statusCode, 200, 'freed by expiry');
    // enqueue failure frees at once
    const p4 = await w.create('adm', 'req-pres-00004'); w.failFlow(true);
    assert.equal((await w.submit('adm', p4)).statusCode, 503); w.failFlow(false);
    assert.ok(!slots().includes(p4), 'enqueue failure released the slot');
    const p5 = await w.create('adm', 'req-pres-00005'); assert.equal((await w.submit('adm', p5)).statusCode, 200, 'the failed one did not eat a slot');
  } finally { delete process.env.RUN_CONCURRENCY_CAP; resetStudioRuntime(); }
});
test('SEC M-B: runCap env parsing; a slot whose run never appeared (start Tx failed) is freed after the grace; a failed acquire does not leak', async () => {
  assert.equal(runCap({}), 3); assert.equal(runCap({ RUN_CONCURRENCY_CAP: '5' }), 5); assert.equal(runCap({ RUN_CONCURRENCY_CAP: '0' }), 3); assert.equal(runCap({ RUN_CONCURRENCY_CAP: 'x' }), 3);
  const db = new FakeDb(); const clock = { t: NOW };
  const d = () => ({ ports: { tenant: () => db, global: () => db } as never, now: clock.t, log: mkLog() });
  const ref = (id: string) => ({ kind: 'studio' as const, org: O, runId: id, pk: `T#${O}#P#${P}`, sk: `STUDIO#PC#a-x#RUN#${id}`, until: clock.t + 1_800_000 });
  await acquireRun(d(), ref('ghost'), 1); // its run item is never written
  await assert.rejects(() => acquireRun(d(), ref('b'), 1), (e: { code?: string }) => e.code === 'RATE_LIMITED');
  clock.t += 61_000;
  await acquireRun(d(), ref('b'), 1); // the ghost is freed after the grace
  const slots = (db.tables.main.get(`${RUNCAP_KEY.PK}||${RUNCAP_KEY.SK}`) as { slots: Record<string, unknown> }).slots; assert.deepEqual(Object.keys(slots), ['b']);
  await acquireRun(d(), ref('b'), 1); // idempotent per runId
});

// ---------------------------------------------------------------------------------------------------------------- SEC M-C
class FakeS3 {
  objs = new Map<string, Uint8Array>(); pages = 0; PAGE = 2;
  async send(cmd: { constructor: { name: string }; input: Record<string, any> }): Promise<any> {
    const i = cmd.input, name = cmd.constructor.name;
    if (name === 'PutObjectCommand') { this.objs.set(i.Key, i.Body); return {}; }
    if (name === 'DeleteObjectCommand') { this.objs.delete(i.Key); return {}; }
    if (name === 'ListObjectsV2Command') {
      this.pages++;
      const all = [...this.objs.keys()].filter((k) => k.startsWith(i.Prefix)).sort();
      const start = i.ContinuationToken ? Number(i.ContinuationToken) : 0; const size = Math.min(this.PAGE, i.MaxKeys);
      const part = all.slice(start, start + size); const more = start + size < all.length;
      return { Contents: part.map((Key) => ({ Key })), IsTruncated: more, ...(more ? { NextContinuationToken: String(start + size) } : {}) };
    }
    throw new Error(`unexpected ${name}`);
  }
}
test('SEC M-C: s3ObjectStore.list paginates (ContinuationToken), honours the limit and the prefix; the REAL tenant wrapper exposes list', async () => {
  const s3 = new FakeS3(); for (let i = 0; i < 7; i++) s3.objs.set(`t/org-a/present/r1/f${i}`, new Uint8Array([i])); s3.objs.set('t/org-a/other/x', new Uint8Array([1]));
  const store = s3ObjectStore(s3 as never, 'bkt');
  assert.equal((await store.list!('t/org-a/present/r1/', 100)).length, 7); assert.ok(s3.pages >= 4, 'paged through 2-key pages');
  assert.equal((await store.list!('t/org-a/present/r1/', 3)).length, 3, 'bounded by limit');
  const creds = { accessKeyId: 'a', secretAccessKey: 'b', sessionToken: 'c', expiration: Date.now() + 3_600_000 };
  process.env.CMS_BUCKET = 'bkt';
  const wrapped = objectsWith(async () => creds, () => s3 as never)('org-a');
  assert.equal(typeof wrapped.list, 'function', 'wrapper lacked list before the fix');
  assert.equal((await wrapped.list!('t/org-a/present/r1/', 100)).length, 7);
});
test('SEC M-C: present run delete sweeps S3 through the real wrapper (list + delete) and the items', async () => {
  const w = pworld(); const id = await w.create('adm', REQ);
  const s3 = new FakeS3(); const creds = { accessKeyId: 'a', secretAccessKey: 'b', sessionToken: 'c', expiration: Date.now() + 3_600_000 }; process.env.CMS_BUCKET = 'bkt';
  const wrapped = objectsWith(async () => creds, () => s3 as never);
  configurePresentRuntime({ objects: wrapped as never });
  const prefix = `t/${AFRO}/present/${id}/`;
  for (let i = 0; i < 5; i++) s3.objs.set(`${prefix}v${i}-a1.html`, new Uint8Array([i])); s3.objs.set(`t/${AFRO}/present/other/keep`, new Uint8Array([1]));
  const r = await w.call('adm', 'DELETE', `/present/runs/${id}`); assert.equal(r.statusCode, 202, JSON.stringify(r.json));
  assert.deepEqual([...s3.objs.keys()], [`t/${AFRO}/present/other/keep`]); assert.equal(w.run(id), undefined);
});

// ---------------------------------------------------------------------------------------------------------------- SEC M-D
test('SEC M-D: present get presigns HTML as attachment, expiry 120 s (screenshots stay inline)', async () => {
  const w = pworld(); const id = await w.create('adm', REQ); await w.submit('adm', id); await pBrief(w.sd(), w.penv(id));
  const vk = presentKeys.variant(AFRO, id, 0, false); const cur = w.db.tables.main.get(`${vk.PK}||${vk.SK}`)!;
  w.db.put('main', { ...cur, htmlS3Key: 'k/html', afterHtmlS3Key: 'k/after', screenshotS3Key: 'k/shot' });
  const run = w.db.tables.main.get(`${presentKeys.run(AFRO, id).PK}||META`)!; w.db.put('main', { ...run, beforeS3Key: 'k/before' });
  w.store.presigns.length = 0;
  const g = await w.call('adm', 'GET', `/present/runs/${id}`); assert.equal(g.statusCode, 200);
  const by = (k: string) => w.store.presigns.find((p) => p.key === k)!;
  for (const k of ['k/html', 'k/after', 'k/before']) { assert.equal(by(k).sec, 120, k); assert.match(by(k).o?.contentDisposition ?? '', /^attachment/, k); }
  assert.equal(by('k/shot').sec, 120); assert.equal(by('k/shot').o, undefined);
});

// ---------------------------------------------------------------------------------------------------------------- minors
test('minors: workers resolve steps by own keys and pass the Catch error to fail', () => {
  for (const f of ['../src/lambda/studio-worker.ts', '../src/lambda/present-worker.ts']) assert.match(readFileSync(new URL(f, import.meta.url), 'utf8'), /Object\.hasOwn\(STEPS, e\.step\)/, f);
  assert.match(readFileSync(new URL('../src/lambda/studio-worker.ts', import.meta.url), 'utf8'), /e\.envelope, e\.error\)/);
  assert.doesNotMatch(readFileSync(new URL('../src/jobs/studio/steps.ts', import.meta.url), 'utf8'), /return r \? closeRun\(d, r, error === undefined/);
});
void META;
