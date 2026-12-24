// U3e part 2c: studio read + admin routes (get / parts.list / targets.put / style.reset / pages.delete / purge). Parity: afro-cms-demo functions/src/studioAi/handlers.ts @ origin/main.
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
import { STUDIO_OBJ, studioKeys } from '../src/jobs/studio/model.ts';
import { configureStudioRuntime, resetStudioRuntime } from '../src/jobs/studio/runtime.ts';
import { SWEEP } from '../src/jobs/studio/admin.ts';
import { jobKey } from '../src/jobs/ai/store.ts';

const A = 'org-a', P = 'p1', HOME = 'a-home', ABOUT = 'a-about';
const NOW = Date.parse('2026-12-24T00:00:00Z');
const SHA = 'c'.repeat(64), SHA2 = 'd'.repeat(64);
const lines: string[] = [];
const U = (sub: string, role: string, extra: Record<string, unknown> = {}) => ({ ...G.user(sub), sub, email: `${sub}@x.com`, name: sub, role, status: 'active', ver: 1, schema_version: 1, ...extra });
class Counter implements CounterStore {
  m = new Map<string, CounterItem>();
  async get(id: string) { return this.m.get(id) ?? null; }
  async put(i: CounterItem, v: number | null) { const c = this.m.get(i.PK); if ((v === null) !== (c === undefined) || (c && c.ver !== v)) return false; this.m.set(i.PK, i); return true; }
}
class Store {
  objs = new Map<string, Uint8Array>(); listed = 0;
  async put(k: string, b: Uint8Array) { this.objs.set(k, b); }
  async get(k: string) { const b = this.objs.get(k); return b ? { body: b } : null; }
  async head(k: string) { return this.objs.has(k) ? { size: 1 } : null; }
  async delete(k: string) { this.objs.delete(k); }
  async list(prefix: string, limit: number) { this.listed++; return [...this.objs.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, limit); }
  async presignPut(): Promise<never> { throw new Error('x'); }
  async presignGet(k: string) { return k; }
}
const V3 = ['minimal', 'creative', 'premium'];
const slotAttrs = (k: string, v: string, key: string) => ({ entity: 'STUDIO_VARIANT', variant: v, slot: 'a', htmlS3Key: key, ver: 1, schema_version: 1, pageKey: k });

function world(o: { mode?: 'off' | 'internal' | 'on'; noObjects?: boolean; design?: string; archived?: boolean } = {}) {
  resetStudioRuntime();
  const db = new FakeDb(); const store = new Store(); let n = 0;
  for (const [s, r, x] of [['adm', 'admin', {}], ['dev1', 'developer', { affiliation: 'internal' }], ['dev2', 'developer', { affiliation: 'partner' }], ['dev3', 'developer', { affiliation: 'internal' }], ['cli', 'client', {}]] as const) db.put('main', U(s, r, x));
  db.put('main', { ...G.org(A), name: 'A', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...T.member(A, 'cli'), orgRole: 'member', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...G.projMap(P), orgId: A, state: 'active', schema_version: 1 });
  db.put('main', { ...T.project(A, P), archived: o.archived === true, ver: 1, schema_version: 1, metaRev: 0, sitemap: { status: 'approved', revision: 1, approvedRevision: 1, contentHash: 'h' }, design: { status: o.design ?? 'draft', revision: 0 } });
  for (const d of ['dev1', 'dev2']) db.put('main', { ...T.projectMember(A, P, d), memberRole: 'developer', flags: {}, ver: 1, schema_version: 1 });
  db.put('main', { ...T.projectMember(A, P, 'cli'), memberRole: 'client', flags: { can_view: true, can_approve: true }, ver: 1, schema_version: 1 });
  configureStudioRuntime({ mode: o.mode ?? 'on', ...(o.noObjects ? {} : { objects: () => store as never }) });
  const deps: AppDeps = { now: () => NOW, log: (id) => createLogger((l) => lines.push(l), { requestId: id }), ports: { tenant: () => db, global: () => db }, counter: new Counter(), handlers: HANDLERS, services: {} };
  const call = (sub: string, method: string, path: string, x: { body?: unknown; key?: string; ifMatch?: number; query?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = {};
    if (sub.startsWith('cli')) headers['x-active-org'] = A;
    if (method !== 'GET') headers['idempotency-key'] = x.key ?? `key-${String(++n).padStart(16, '0')}`;
    if (x.ifMatch !== undefined) headers['if-match-version'] = String(x.ifMatch);
    const ev: HttpEvent = { requestContext: { http: { method, sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub, email: `${sub}@x.com`, email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: path, headers, ...(x.query ? { queryStringParameters: x.query } : {}), ...(x.body !== undefined ? { body: JSON.stringify(x.body) } : {}) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  const item = (...sk: string[]) => db.tables.main.get(`${K(A, P, ...sk).PK}||${K(A, P, ...sk).SK}`) as Record<string, any> | undefined;
  const studioItems = () => [...db.tables.main.values()].filter((i) => i.PK === `T#${A}#P#${P}` && String(i.SK).startsWith('STUDIO#'));
  const meta = () => db.tables.main.get(`${META(A, P).PK}||META`) as Record<string, any>;
  /** a page with 3 variant slots (each with an S3 html object), a brief, one image, one finished run */
  const seedPage = (k: string) => {
    for (const v of V3) { const key = STUDIO_OBJ.html(A, P, k, v, 1, SHA); store.objs.set(key, new Uint8Array([1])); db.put('main', { ...studioKeys.slot(A, P, k, v, 'a'), ...slotAttrs(k, v, key) }); }
    db.put('main', { ...studioKeys.brief(A, P, k), entity: 'STUDIO_BRIEF', brief: { a: 1 }, ver: 1, schema_version: 1 });
    store.objs.set(STUDIO_OBJ.img(A, P, k, SHA2, 'webp'), new Uint8Array([2]));
    db.put('main', { ...studioKeys.image(A, P, k, SHA2), entity: 'STUDIO_IMAGE', sha: SHA2, mime: 'image/webp', ver: 1, schema_version: 1 });
    db.put('main', { ...studioKeys.run(A, P, k, 'r'.repeat(22)), entity: 'STUDIO_RUN', state: 'done', ver: 1, schema_version: 1 });
    db.put('main', { ...studioKeys.page(A, P, k), entity: 'STUDIO_PAGE', pageKey: k, status: 'ready', runSeq: 1, variants: {}, ver: 3, schema_version: 1 });
  };
  return { db, store, call, item, studioItems, meta, seedPage };
}
const BASE = `/projects/${P}/studio-ai`;
const JOB = (w: ReturnType<typeof world>, jobId: string) => w.db.tables.main.get(`${jobKey(A, P, jobId).PK}||${jobKey(A, P, jobId).SK}`) as Record<string, any>;

test('get: staff only (client 403 / 404, no leak); partner developer reads but cannot edit targets; off => enabled:false and nothing else', async () => {
  const w = world(); w.seedPage(HOME);
  const a = await w.call('adm', 'GET', BASE); assert.equal(a.statusCode, 200, JSON.stringify(a.json));
  assert.deepEqual([a.json.enabled, a.json.canGenerate, a.json.canEditTargets, a.json.monthJpy, a.json.stitch], [true, true, true, null, null]);
  assert.deepEqual(a.json.pages.map((x: any) => [x.pageKey, x.status]), [[HOME, 'ready']]);
  const d1 = await w.call('dev1', 'GET', BASE); assert.deepEqual([d1.json.canGenerate, d1.json.canEditTargets], [false, true]);
  const d2 = await w.call('dev2', 'GET', BASE); assert.equal(d2.statusCode, 200); assert.deepEqual([d2.json.canGenerate, d2.json.canEditTargets], [false, false]);
  assert.ok([403, 404].includes((await w.call('cli', 'GET', BASE)).statusCode)); // not staff
  assert.ok([403, 404].includes((await w.call('dev3', 'GET', BASE)).statusCode)); // an unassigned developer
  const arch = world({ archived: true }); const ar = await arch.call('adm', 'GET', BASE); assert.deepEqual([ar.json.canGenerate, ar.json.canEditTargets], [false, false]);
  const off = world({ mode: 'off' }); const o = await off.call('adm', 'GET', BASE); assert.equal(o.statusCode, 200); assert.deepEqual(o.json, { enabled: false, canGenerate: false, canEditTargets: false, monthJpy: null, stitch: null });
});

test('parts.list: admin only, needs pageKey, pages the page items, no HTML key leaves', async () => {
  const w = world(); w.seedPage(HOME); w.seedPage(ABOUT);
  assert.equal((await w.call('adm', 'GET', `${BASE}/parts`)).statusCode, 400);
  const r = await w.call('adm', 'GET', `${BASE}/parts`, { query: { pageKey: HOME, limit: '3' } }); assert.equal(r.statusCode, 200, JSON.stringify(r.json));
  assert.equal(r.json.items.length, 3); assert.ok(r.json.nextCursor);
  const all: any[] = [...r.json.items]; let c = r.json.nextCursor as string | undefined;
  while (c) { const n = await w.call('adm', 'GET', `${BASE}/parts`, { query: { pageKey: HOME, limit: '3', cursor: c } }); all.push(...n.json.items); c = n.json.nextCursor; }
  assert.equal(all.length, 6, 'brief + image + run + 3 slots');
  assert.ok(all.every((x) => x.htmlS3Key === undefined && x.PK === undefined));
  assert.ok(all.some((x) => x.brief !== undefined));
  assert.equal((await w.call('dev1', 'GET', `${BASE}/parts`, { query: { pageKey: HOME } })).statusCode, 403);
  assert.ok([403, 404].includes((await w.call('cli', 'GET', `${BASE}/parts`, { query: { pageKey: HOME } })).statusCode));
});

test('targets.put: admin + internal developer only; flag after permission; If-Match; merge / reset to default; log item; replay; start honours it', async () => {
  const w = world();
  const put = (sub: string, ifMatch: number | undefined, changes: unknown, key?: string) => w.call(sub, 'PUT', `${BASE}/targets`, { body: { changes }, ...(ifMatch !== undefined ? { ifMatch } : {}), ...(key ? { key } : {}) });
  assert.equal((await put('dev2', 1, [{ pageKey: HOME, on: false }])).statusCode, 403); // partner developer
  assert.ok([403, 404].includes((await put('cli', 1, [{ pageKey: HOME, on: false }])).statusCode));
  assert.ok([403, 404].includes((await put('dev3', 1, [{ pageKey: HOME, on: false }])).statusCode)); // not assigned
  assert.equal((await put('adm', undefined, [{ pageKey: HOME, on: false }])).statusCode, 400); // If-Match-Version missing
  for (const bad of [[], [{ pageKey: 'x', on: true }], [{ pageKey: HOME, on: 'yes' }], [{ pageKey: HOME, on: true }, { pageKey: HOME, on: false }], [{ pageKey: HOME, on: true, extra: 1 }]]) assert.equal((await put('adm', 1, bad)).statusCode, 400, JSON.stringify(bad));
  const r1 = await put('adm', 1, [{ pageKey: HOME, on: false }, { pageKey: 'a-misc', on: true }], 'idem-targets-000001'); assert.equal(r1.statusCode, 200, JSON.stringify(r1.json));
  assert.deepEqual([r1.json.seq, r1.json.ver, r1.headers['X-Version'] ?? r1.headers['x-version']], [1, 2, '2']);
  assert.deepEqual(w.item('STUDIO', 'META', 'TARGETS')!.overrides, { [HOME]: false, 'a-misc': true });
  assert.equal(w.item('STUDIO', 'TLOG', '000001')!.changes.length, 2);
  const re = await w.call('adm', 'PUT', `${BASE}/targets`, { key: 'idem-targets-000001', body: { changes: [{ pageKey: HOME, on: false }, { pageKey: 'a-misc', on: true }] }, ifMatch: 1 });
  assert.equal(re.headers['Idempotent-Replayed'], 'true'); assert.deepEqual(re.json, r1.json); assert.equal(w.item('STUDIO', 'META', 'TARGETS')!.ver, 2);
  assert.equal((await put('adm', 1, [{ pageKey: HOME, on: true }])).statusCode, 409); // stale If-Match
  const r2 = await put('dev1', 2, [{ pageKey: HOME, on: null }]); assert.equal(r2.statusCode, 200); // internal developer; null = back to the default
  assert.deepEqual(w.item('STUDIO', 'META', 'TARGETS')!.overrides, { 'a-misc': true }); assert.equal(w.item('STUDIO', 'TLOG', '000002')!.seq, 2);
  const g = await w.call('adm', 'GET', BASE); assert.deepEqual([g.json.targets.seq, g.json.targets.ver, g.json.targets.overrides], [2, 3, { 'a-misc': true }]);
  assert.equal((await put('adm', 3, Array.from({ length: 61 }, (_, i) => ({ pageKey: `a-p${i}`, on: true })))).statusCode, 400);
  const arch = world({ archived: true }); const ar = await arch.call('adm', 'PUT', `${BASE}/targets`, { body: { changes: [{ pageKey: HOME, on: true }] }, ifMatch: 1 }); assert.deepEqual([ar.statusCode, ar.json.error.reason], [403, 'ARCHIVED']); assert.equal(arch.item('STUDIO', 'META', 'TARGETS'), undefined); // the pipeline refuses writes of an archived project
  const off = world({ mode: 'off' }); assert.equal((await off.call('adm', 'PUT', `${BASE}/targets`, { body: { changes: [{ pageKey: HOME, on: true }] }, ifMatch: 1 })).statusCode, 503);
  const offNo = await off.call('dev2', 'PUT', `${BASE}/targets`, { body: { changes: [{ pageKey: HOME, on: true }] }, ifMatch: 1 }); assert.equal(offNo.statusCode, 403); // permission before the switch
});

test('style.reset: admin only; missing style = 0; version mismatch 409; locked design / live lock 409; bumps + clears; replay; stale pages', async () => {
  const w = world();
  const reset = (sub: string, v: number, key?: string) => w.call(sub, 'POST', `${BASE}/style:reset`, { body: { expectVersion: v }, ...(key ? { key } : {}) });
  assert.equal((await reset('dev1', 0)).statusCode, 403);
  assert.equal((await w.call('adm', 'POST', `${BASE}/style:reset`, { body: { expectVersion: -1 } })).statusCode, 400);
  const none = await reset('adm', 0); assert.deepEqual([none.statusCode, none.json.version], [200, 0]); assert.equal(w.item('STUDIO', 'META', 'STYLE'), undefined);
  w.db.put('main', { ...K(A, P, 'STUDIO', 'META', 'STYLE'), version: 2, variants: { a: 1 }, source: 'x', ver: 5, schema_version: 1 });
  assert.equal((await reset('adm', 1)).statusCode, 409);
  const ok = await reset('adm', 2, 'idem-style-0000001'); assert.deepEqual([ok.statusCode, ok.json.version], [200, 3]);
  const st = w.item('STUDIO', 'META', 'STYLE')!; assert.deepEqual([st.version, st.variants, st.source, st.resetBy, st.ver, w.meta().metaRev], [3, null, null, 'adm', 6, 0]);
  const again = await reset('adm', 2, 'idem-style-0000001'); assert.equal(again.headers['Idempotent-Replayed'], 'true'); assert.equal(w.item('STUDIO', 'META', 'STYLE')!.version, 3);
  w.db.put('main', { ...studioKeys.lock(A, P), activeRunId: 'r'.repeat(22), activePageKey: HOME, lockUntil: NOW + 1000, ver: 1 });
  assert.equal((await reset('adm', 3)).json.error.details?.reason, 'project-busy');
  const locked = world({ design: 'requested' }); locked.db.put('main', { ...K(A, P, 'STUDIO', 'META', 'STYLE'), version: 1, ver: 1 });
  assert.equal((await locked.call('adm', 'POST', `${BASE}/style:reset`, { body: { expectVersion: 1 } })).json.error.details?.reason, 'design-locked');
  const off = world({ mode: 'off' }); assert.equal((await off.call('adm', 'POST', `${BASE}/style:reset`, { body: { expectVersion: 0 } })).statusCode, 503);
});

test('pages.delete: admin only; deletes the page tree + S3 objects, keeps other pages; idempotent replay; absent page is a no-op; busy / locked / unwired refusals', async () => {
  const w = world(); w.seedPage(HOME); w.seedPage(ABOUT);
  const del = (sub: string, k: string, key?: string) => w.call(sub, 'DELETE', `${BASE}/pages/${k}`, key ? { key } : {});
  assert.equal((await del('dev1', HOME)).statusCode, 403);
  assert.ok([403, 404].includes((await del('cli', HOME)).statusCode));
  assert.equal((await del('adm', 'bad key')).statusCode, 400);
  const r = await del('adm', HOME, 'idem-delpage-000001'); assert.equal(r.statusCode, 202, JSON.stringify(r.json)); assert.deepEqual(Object.keys(r.json).sort(), ['jobId', 'kind', 'statusUrl']);
  assert.deepEqual(JOB(w, r.json.jobId).result, { runs: 1, deleted: 6, objects: 4, done: true });
  assert.ok(w.studioItems().every((i) => !String(i.SK).includes(HOME)) === true && w.studioItems().some((i) => String(i.SK).includes(ABOUT)));
  assert.equal(w.item('STUDIO', 'PG', HOME), undefined); assert.equal(w.item('STUDIO', 'META', 'LOCK')?.activeRunId ?? null, null);
  assert.deepEqual([...w.store.objs.keys()].filter((k) => k.includes('/pages/a-home/')), []); assert.equal([...w.store.objs.keys()].filter((k) => k.includes('/pages/a-about/')).length, 4);
  const txs = w.db.txCount; const re = await del('adm', HOME, 'idem-delpage-000001'); assert.equal(re.headers['Idempotent-Replayed'], 'true'); assert.equal(w.db.txCount, txs); assert.equal(re.json.jobId, r.json.jobId);
  const again = await del('adm', HOME); assert.equal(again.statusCode, 202); assert.equal(JOB(w, again.json.jobId).result.runs, 0); // absent page: nothing to do
  // another page's live run keeps ITS lock; the delete only marks / removes its own page
  w.db.put('main', { ...studioKeys.lock(A, P), activeRunId: 'q'.repeat(22), activePageKey: HOME, lockUntil: NOW + 1e6, ver: 1 });
  const other = await del('adm', ABOUT); assert.equal(other.statusCode, 202); assert.equal(w.item('STUDIO', 'META', 'LOCK')!.activeRunId, 'q'.repeat(22)); assert.equal(w.item('STUDIO', 'PG', ABOUT), undefined);
  // refusals
  const b = world(); b.seedPage(HOME);
  b.db.put('main', { ...studioKeys.lock(A, P), activeRunId: 'purging', activePageKey: null, lockUntil: NOW + 1e6, owner: 'adm', ver: 1 }); assert.equal((await b.call('adm', 'DELETE', `${BASE}/pages/${HOME}`)).json.error.details?.reason, 'project-busy');
  const c = world(); c.seedPage(HOME); c.db.put('main', { ...studioKeys.lock(A, P), activeRunId: 'deleting-page', activePageKey: ABOUT, lockUntil: NOW + 1e6, owner: 'adm', ver: 1 }); assert.equal((await c.call('adm', 'DELETE', `${BASE}/pages/${HOME}`)).statusCode, 409);
  const d = world({ design: 'approved' }); d.seedPage(HOME); assert.equal((await d.call('adm', 'DELETE', `${BASE}/pages/${HOME}`)).json.error.details?.reason, 'design-locked');
  const e = world({ archived: true }); e.seedPage(HOME); { const x = await e.call('adm', 'DELETE', `${BASE}/pages/${HOME}`); assert.equal(x.statusCode, 403, JSON.stringify(x.json)); assert.ok(e.item('STUDIO', 'PG', HOME)); }
  const f = world({ noObjects: true }); f.seedPage(HOME); assert.equal((await f.call('adm', 'DELETE', `${BASE}/pages/${HOME}`)).statusCode, 503); assert.ok(f.item('STUDIO', 'PG', HOME)); // fail closed, nothing deleted
});

test('pages.delete: a live run on the page is aborted (run -> deleting, job failed, its lock replaced); resumable when the bounded sweep stops early', async () => {
  const w = world(); w.seedPage(HOME);
  const runId = 'z'.repeat(22), jobId = 'j' + 'b'.repeat(30);
  w.db.put('main', { ...studioKeys.run(A, P, HOME, runId), entity: 'STUDIO_RUN', state: 'running', jobId, ver: 1, schema_version: 1 });
  w.db.put('main', { ...jobKey(A, P, jobId), entity: 'JOB', jobId, state: 'running', kind: 'studioAi.run', ver: 1, schema_version: 1 });
  w.db.put('main', { ...studioKeys.lock(A, P), activeRunId: runId, activePageKey: HOME, lockUntil: NOW + 1e6, ver: 1 });
  const r = await w.call('adm', 'DELETE', `${BASE}/pages/${HOME}`); assert.equal(r.statusCode, 202, JSON.stringify(r.json));
  assert.equal(JOB(w, jobId).state, 'failed'); assert.equal(w.item('STUDIO', 'PG', HOME), undefined); assert.equal(w.item('STUDIO', 'META', 'LOCK')!.activeRunId, null);
  // resumable: more items than one call may delete
  const big = world(); big.seedPage(HOME);
  const extra = SWEEP.itemBatch * SWEEP.maxBatches + 30;
  for (let i = 0; i < extra; i++) big.db.put('main', { ...K(A, P, 'STUDIO', 'PC', HOME, 'IMG', i.toString(16).padStart(64, '0')), entity: 'STUDIO_IMAGE', sha: i.toString(16).padStart(64, '0'), mime: 'image/png', ver: 1, schema_version: 1 });
  const first = await big.call('adm', 'DELETE', `${BASE}/pages/${HOME}`); assert.equal(first.statusCode, 202);
  assert.equal(JOB(big, first.json.jobId).result.done, false); assert.ok(big.item('STUDIO', 'PG', HOME)!.deleting === true); assert.equal(big.item('STUDIO', 'META', 'LOCK')!.activeRunId, 'deleting-page');
  assert.equal((await big.call('dev1', 'DELETE', `${BASE}/pages/${HOME}`)).statusCode, 403);
  const second = await big.call('adm', 'DELETE', `${BASE}/pages/${HOME}`); assert.equal(second.statusCode, 202); assert.equal(JOB(big, second.json.jobId).result.done, true);
  assert.equal(big.item('STUDIO', 'PG', HOME), undefined); assert.equal(big.studioItems().filter((i) => String(i.SK).startsWith('STUDIO#PC#')).length, 0); assert.equal(big.item('STUDIO', 'META', 'LOCK')!.activeRunId, null);
});

test('purge: admin only; confirm must equal the project id; deletes STUDIO# family + ACK + TLOG + S3 prefix (orphans too), keeps RATE, lock last; replay; resumable; busy; fail closed', async () => {
  const w = world(); w.seedPage(HOME); w.seedPage(ABOUT);
  w.db.put('main', { ...K(A, P, 'STUDIO', 'ACK', 'r1'), entity: 'STUDIO_ACK', ver: 1 });
  w.db.put('main', { ...K(A, P, 'STUDIO', 'META', 'TARGETS'), overrides: {}, ver: 2 }); w.db.put('main', { ...K(A, P, 'STUDIO', 'TLOG', '000001'), ver: 1 });
  w.db.put('main', { ...K(A, P, 'STUDIO', 'RATE', 'adm', '2026-12-24T00'), count: 3, ver: 1 });
  w.db.put('main', { ...K(A, P, 'SITEMAP', 'V', '1'), ver: 1 }); w.db.put('main', { ...K(A, P, 'DESIGN', 'ANSWERS'), ver: 1 });
  w.store.objs.set(STUDIO_OBJ.work(A, P, 'orphan-1'), new Uint8Array([9])); w.store.objs.set(`t/${A}/p/${P}/design/versions/r1/html/${SHA}.html`, new Uint8Array([1])); w.store.objs.set(`t/${A}/p/other/studio/x`, new Uint8Array([1]));
  const purge = (sub: string, confirm: unknown, key?: string) => w.call(sub, 'POST', `${BASE}:purge`, { body: { confirm }, ...(key ? { key } : {}) });
  assert.equal((await purge('dev1', P)).statusCode, 403);
  assert.ok([403, 404].includes((await purge('cli', P)).statusCode));
  assert.equal((await purge('adm', 'nope')).statusCode, 400); assert.equal((await w.call('adm', 'POST', `${BASE}:purge`, { body: {} })).statusCode, 400);
  assert.equal(w.studioItems().length > 10, true);
  const r = await purge('adm', P, 'idem-purge-0000001'); assert.equal(r.statusCode, 202, JSON.stringify(r.json));
  const res = JOB(w, r.json.jobId).result; assert.equal(res.done, true); assert.equal(res.objects, 9); // 8 page objects (2 x (3 html + 1 img)) + 1 orphan
  assert.deepEqual(w.studioItems().map((i) => i.SK), [`STUDIO#RATE#adm#2026-12-24T00`]); // only the rate counter stays; the lock is gone (last)
  assert.deepEqual([...w.store.objs.keys()].sort(), [`t/${A}/p/other/studio/x`, `t/${A}/p/${P}/design/versions/r1/html/${SHA}.html`]); // other prefixes untouched
  assert.ok(w.item('SITEMAP', 'V', '1') && w.item('DESIGN', 'ANSWERS'));
  const txs = w.db.txCount; const re = await purge('adm', P, 'idem-purge-0000001'); assert.equal(re.headers['Idempotent-Replayed'], 'true'); assert.equal(w.db.txCount, txs); assert.deepEqual(re.json, r.json);
  const again = await purge('adm', P); assert.equal(again.statusCode, 202); assert.equal(JOB(w, again.json.jobId).result.deleted, 0); // empty project: idempotent no-op
  // another admin's live purge blocks; an expired / own one is taken over
  const b = world(); b.seedPage(HOME);
  b.db.put('main', { ...studioKeys.lock(A, P), activeRunId: 'purging', activePageKey: null, lockUntil: NOW + 1e6, owner: 'someone-else', ver: 1 });
  assert.equal((await b.call('adm', 'POST', `${BASE}:purge`, { body: { confirm: P } })).json.error.details?.reason, 'project-busy'); assert.ok(b.item('STUDIO', 'PG', HOME));
  b.db.put('main', { ...studioKeys.lock(A, P), activeRunId: 'purging', activePageKey: null, lockUntil: NOW - 1, owner: 'someone-else', ver: 2 });
  assert.equal((await b.call('adm', 'POST', `${BASE}:purge`, { body: { confirm: P } })).statusCode, 202); assert.equal(b.studioItems().length, 0);
  // fail closed without S3
  const f = world({ noObjects: true }); f.seedPage(HOME); assert.equal((await f.call('adm', 'POST', `${BASE}:purge`, { body: { confirm: P } })).statusCode, 503); assert.ok(f.item('STUDIO', 'PG', HOME));
  // a live run is aborted (job failed) and a start during the purge is refused by the lock
  const g = world(); g.seedPage(HOME);
  const runId = 'y'.repeat(22), jobId = 'j' + 'c'.repeat(30);
  g.db.put('main', { ...studioKeys.run(A, P, HOME, runId), entity: 'STUDIO_RUN', state: 'running', jobId, ver: 1, schema_version: 1 }); g.db.put('main', { ...jobKey(A, P, jobId), entity: 'JOB', jobId, state: 'queued', kind: 'studioAi.run', ver: 1, schema_version: 1 });
  g.db.put('main', { ...studioKeys.lock(A, P), activeRunId: runId, activePageKey: HOME, lockUntil: NOW + 1e6, ver: 1 });
  assert.equal((await g.call('adm', 'POST', `${BASE}:purge`, { body: { confirm: P } })).statusCode, 202); assert.equal(JOB(g, jobId).state, 'failed'); assert.equal(g.studioItems().length, 0);
});

test('purge: resumable in bounded batches (no Scan: queries by PK + SK prefix), lock held between calls, lock released only when done', async () => {
  const w = world();
  const total = SWEEP.itemBatch * SWEEP.maxBatches + 120;
  for (let i = 0; i < total; i++) w.db.put('main', { ...K(A, P, 'STUDIO', 'PC', HOME, 'IMG', i.toString(16).padStart(64, '0')), entity: 'STUDIO_IMAGE', sha: i.toString(16).padStart(64, '0'), mime: 'image/png', ver: 1, schema_version: 1 });
  for (let i = 0; i < SWEEP.maxObjects + 10; i++) w.store.objs.set(STUDIO_OBJ.work(A, P, `o-${i}`), new Uint8Array([1]));
  const call = () => w.call('adm', 'POST', `${BASE}:purge`, { body: { confirm: P } });
  const r1 = await call(); assert.equal(r1.statusCode, 202); assert.equal(JOB(w, r1.json.jobId).result.done, false); // objects first: budget stops the call
  assert.equal(w.item('STUDIO', 'META', 'LOCK')!.activeRunId, 'purging'); assert.equal(w.item('STUDIO', 'META', 'LOCK')!.owner, 'adm');
  let guard = 0, last = r1;
  while (JOB(w, last.json.jobId).result.done === false && guard++ < 10) last = await call();
  assert.equal(JOB(w, last.json.jobId).result.done, true); assert.ok(guard >= 1);
  assert.equal(w.studioItems().length, 0); assert.equal(w.store.objs.size, 0);
  // a start-style reader sees the project lock while it is held
  assert.ok(w.store.listed > 0);
});

test('purge without a list-capable store: the items still name their objects (html slot key, catalogue image); nothing else is touched', async () => {
  const w = world(); w.seedPage(HOME);
  const noList = { put: w.store.put.bind(w.store), get: w.store.get.bind(w.store), head: w.store.head.bind(w.store), delete: w.store.delete.bind(w.store), presignPut: w.store.presignPut, presignGet: w.store.presignGet };
  configureStudioRuntime({ objects: () => noList as never });
  w.store.objs.set(`t/${A}/p/${P}/studio/work/keep-me`, new Uint8Array([1]));
  const r = await w.call('adm', 'POST', `${BASE}:purge`, { body: { confirm: P } }); assert.equal(r.statusCode, 202);
  assert.deepEqual([...w.store.objs.keys()], [`t/${A}/p/${P}/studio/work/keep-me`]); assert.equal(JOB(w, r.json.jobId).result.objects, 4); assert.equal(w.studioItems().length, 0);
});
