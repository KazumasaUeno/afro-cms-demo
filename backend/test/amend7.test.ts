// amend-7: design refine status / revert / history / html url (Firebase designRefine ops status + revert, firestore.rules designRefine reads). Harness copied from u3e2.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { handleHttp } from '../src/api/common/pipeline.ts';
import type { AppDeps, HttpEvent } from '../src/api/common/pipeline.ts';
import { HANDLERS } from '../src/api/handlers.ts';
import { FakeDb } from './helpers/fakeDb.ts';
import { G, T } from '../src/api/common/model.ts';
import type { CounterItem, CounterStore } from '../src/api/identity/auth/lockStore.ts';
import { createLogger } from '../src/platform/redact.ts';
import { K, META } from '../src/api/project/common.ts';
import { CMS_TAG, OBJ } from '../src/api/cms/objects.ts';
import { normalizeRefineImport } from '../src/shared/vendor/studioRefineHtml.ts';
import { unsafeAfterHtml } from '../src/shared/vendor/afterHtml.ts';
import { sniffStudioImageMime } from '../src/shared/vendor/studioAiImages.ts';

const A = 'org-a', P = 'p1', PK = 'a-home';
const NOW = Date.parse('2026-12-23T00:00:00Z');
const lines: string[] = [];
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const U = (sub: string, role: string, extra: Record<string, unknown> = {}) => ({ ...G.user(sub), sub, email: `${sub}@x.com`, name: sub, role, status: 'active', ver: 1, schema_version: 1, ...extra });
class Counter implements CounterStore {
  m = new Map<string, CounterItem>();
  async get(id: string) { return this.m.get(id) ?? null; }
  async put(i: CounterItem, v: number | null) { const c = this.m.get(i.PK); if ((v === null) !== (c === undefined) || (c && c.ver !== v)) return false; this.m.set(i.PK, i); return true; }
}
class Store {
  objs = new Map<string, { body: Uint8Array; contentType?: string }>(); tags = new Map<string, string | undefined>(); presigned: { key: string; exp: number; cd?: string }[] = [];
  async put(k: string, b: Uint8Array, c: string, t?: string) { this.objs.set(k, { body: b, contentType: c }); this.tags.set(k, t); }
  async get(k: string) { return this.objs.get(k) ?? null; }
  async head(k: string) { const o = this.objs.get(k); return o ? { size: o.body.length } : null; }
  async delete(k: string) { this.objs.delete(k); }
  async presignPut(): Promise<never> { throw new Error('unused'); }
  async presignGet(k: string, e: number, o?: { contentDisposition?: string }) { this.presigned.push({ key: k, exp: e, cd: o?.contentDisposition }); return `https://s3.test/${k}?get`; }
}
const PAGE = (t: string) => `<!doctype html><html><head><meta charset="utf-8"><title>x</title><style>body{margin:0}</style></head><body><h1>${t}</h1></body></html>`;
const norm = async (t: string) => { const r = await normalizeRefineImport(PAGE(t)); assert.equal(r.ok, true); return r as Extract<typeof r, { ok: true }>; };

async function world(o: { mode?: 'off' | 'internal'; noSvc?: boolean; design?: Record<string, unknown>; build?: Record<string, unknown>; imgs?: string[] } = {}) {
  const db = new FakeDb(); const store = new Store(); let clock = NOW; let n = 0;
  const root = await norm('root');
  store.objs.set(OBJ.versionHtml(A, P, 1, root.sha), { body: new Uint8Array(Buffer.from(root.html, 'utf8')) });
  for (const [s, r, x] of [['adm', 'admin', {}], ['dev1', 'developer', { affiliation: 'internal' }], ['dev2', 'developer', { affiliation: 'partner' }], ['cli', 'client', {}]] as const) db.put('main', U(s, r, x));
  db.put('main', { ...G.org(A), name: 'A', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...T.member(A, 'cli'), orgRole: 'member', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...G.projMap(P), orgId: A, state: 'active', schema_version: 1 });
  db.put('main', { ...T.project(A, P), archived: false, ver: 1, schema_version: 1, metaRev: 0, design: { status: 'approved', revision: 1, approvedRevision: 1, selected: 'minimal', ...(o.design ?? {}) }, ...((o.build ? { build: o.build } : {}) as Record<string, never>) });
  db.put('main', { ...K(A, P, 'DESIGN', 'V', '1'), source: 'studio-ai', revision: 1, offered: ['minimal', 'creative', 'premium'], pages: [{ pageKey: PK, label: 'Top page', html: { minimal: { sha: root.sha, bytes: root.bytes } } }], imgHashes: o.imgs ?? [], ver: 1, schema_version: 1 });
  for (const d of ['dev1', 'dev2']) db.put('main', { ...T.projectMember(A, P, d), memberRole: 'developer', flags: {}, ver: 1, schema_version: 1 });
  db.put('main', { ...T.projectMember(A, P, 'cli'), memberRole: 'client', flags: { can_view: true }, ver: 1, schema_version: 1 });
  const services = o.noSvc ? {} : { refine: { objects: () => store as never, flags: () => ({ htmlIo: o.mode ?? 'internal', studioMode: o.mode ?? 'internal' }) } };
  const deps: AppDeps = { now: () => clock, log: (id) => createLogger((l) => lines.push(l), { requestId: id }), ports: { tenant: () => db, global: () => db }, counter: new Counter(), handlers: HANDLERS, services };
  const call = (sub: string, method: string, path: string, x: { body?: unknown; key?: string; query?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = {};
    if (sub === 'cli') headers['x-active-org'] = A;
    if (method !== 'GET' && !path.endsWith(':export')) headers['idempotency-key'] = x.key ?? `key-${String(++n).padStart(16, '0')}`;
    const ev: HttpEvent = { requestContext: { http: { method, sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub, email: `${sub}@x.com`, email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: '/v1' + path, headers, ...(x.query ? { queryStringParameters: x.query } : {}), ...(x.body !== undefined ? { body: JSON.stringify(x.body) } : {}) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  return { db, store, call, root, advance: (ms: number) => { clock += ms; } };
}
const base = `/projects/${P}/design/refine`;
const imp = async (w: Awaited<ReturnType<typeof world>>, html: string, expect: string, o: { sub?: string; rid?: string; key?: string; confirm?: boolean } = {}) =>
  w.call(o.sub ?? 'adm', 'POST', `${base}:import`, { ...(o.key ? { key: o.key } : {}), body: { pageKey: PK, html, expectCurSha: expect, requestId: o.rid ?? 'req-0123456789abcdef', confirmReviewed: o.confirm ?? true } });


const rev = (w: Awaited<ReturnType<typeof world>>, sub: string, to: number, expect: string, o: { rid?: string; key?: string } = {}) =>
  w.call(sub, 'POST', `${base}:revert`, { ...(o.key ? { key: o.key } : {}), body: { pageKey: PK, toRev: to, expectCurSha: expect, requestId: o.rid ?? 'req-revert-0123456789' } });

test('status: mode/usable/reason/revisionsLeft/pages (+changed), contractor views but usable=false, customer 403, flags off hides the series, unwired 503', async () => {
  const w = await world();
  const s0 = await w.call('adm', 'GET', `${base}/status`);
  assert.equal(s0.statusCode, 200, JSON.stringify(s0.json));
  assert.deepEqual([s0.json.mode, s0.json.usable, s0.json.reason, s0.json.customerVisible, s0.json.revisionsLeft, s0.json.rootRevision, s0.json.approvedRevision], ['internal', true, null, false, 49, 1, 1]);
  assert.deepEqual(s0.json.pages, [{ pageKey: PK, cur: 0, curSha: w.root.sha, rootSha: w.root.sha, prevSha: w.root.sha, changed: false }]);
  const r = await imp(w, PAGE('edited'), w.root.sha); const n = await norm('edited');
  assert.equal(r.statusCode, 200);
  const s1 = await w.call('dev1', 'GET', `${base}/status`);
  assert.deepEqual([s1.json.pages[0].cur, s1.json.pages[0].curSha, s1.json.pages[0].changed, s1.json.usable], [1, n.sha, true, true]);
  const c = await w.call('dev2', 'GET', `${base}/status`); // partner developer: view only
  assert.equal(c.statusCode, 200); assert.deepEqual([c.json.usable, c.json.reason, c.json.pages.length], [false, 'permission-denied', 1]);
  assert.equal((await w.call('cli', 'GET', `${base}/status`)).statusCode, 403);
  const off = await world({ mode: 'off' }); const o = await off.call('adm', 'GET', `${base}/status`);
  assert.deepEqual([o.statusCode, o.json.usable, o.json.reason, o.json.pages], [200, false, 'disabled', []]);
  const nap = await world({ design: { status: 'draft', approvedRevision: undefined } }); const na = await nap.call('adm', 'GET', `${base}/status`);
  assert.deepEqual([na.json.reason, na.json.pages, na.json.rootRevision], ['not-approved', [], null]);
  assert.equal((await (await world({ noSvc: true })).call('adm', 'GET', `${base}/status`)).statusCode, 503);
  const forged = await world(); forged.db.put('main', { ...K(A, P, 'REFINE', 'r1', 'PG', PK), pageKey: PK, rootSha: 'f'.repeat(64), cur: 0, curSha: 'f'.repeat(64) });
  assert.equal((await forged.call('adm', 'GET', `${base}/status`)).json.error.details.reason, 'state'); // forged series
});

test('revert: re-stores revision toRev as a NEW revision (history keeps growing); toRev 0 = the root page; unchanged / replay / reuse; authz', async () => {
  const w = await world();
  const a = await imp(w, PAGE('a'), w.root.sha, { rid: 'req-aaaa-0123456789' });
  const b = await imp(w, PAGE('b'), a.json.sha, { rid: 'req-bbbb-0123456789' });
  assert.deepEqual([a.json.k, b.json.k], [1, 2]);
  const r1 = await rev(w, 'adm', 1, b.json.sha);
  assert.equal(r1.statusCode, 200, JSON.stringify(r1.json)); assert.deepEqual([r1.json.k, r1.json.sha, r1.json.unchanged], [3, a.json.sha, false]);
  const row = w.db.tables.main.get(`${K(A, P, 'REFINE', 'r1', 'PC', PK, 'REV', '0003').PK}||${K(A, P, 'REFINE', 'r1', 'PC', PK, 'REV', '0003').SK}`) as Record<string, any>;
  assert.deepEqual([row.origin, row.revertTo, row.prevSha, row.htmlSha], ['revert', 1, b.json.sha, a.json.sha]);
  assert.equal([...w.db.tables.audit.values()].filter((i) => String(i.SK).startsWith('APPROVAL#designRefine#r1#revert#a-home#0003')).length, 1);
  const replay = await rev(w, 'adm', 1, b.json.sha); assert.equal(replay.json.replayed, true); assert.equal(replay.json.k, 3); // same requestId, stale expectCurSha
  const reuse = await rev(w, 'adm', 0, a.json.sha, { key: 'idem-key-0000000009' }); assert.equal(reuse.json.error.code, 'IDEMPOTENCY_KEY_REUSED'); // same requestId, other target
  const root = await rev(w, 'adm', 0, a.json.sha, { rid: 'req-root-0123456789' }); assert.deepEqual([root.statusCode, root.json.k, root.json.sha], [200, 4, w.root.sha]);
  const same = await rev(w, 'adm', 0, w.root.sha, { rid: 'req-same-0123456789' }); assert.equal(same.json.unchanged, true); assert.equal(same.json.k, 4);
  const stale = await rev(w, 'adm', 1, b.json.sha, { rid: 'req-stal-0123456789' }); assert.equal(stale.statusCode, 409); assert.equal(stale.json.error.details.reason, 'state-moved');
  assert.equal((await rev(w, 'adm', 9, w.root.sha, { rid: 'req-high-0123456789' })).json.error.details.field, 'toRev'); // above cur
  assert.equal((await rev(w, 'adm', 50, w.root.sha, { rid: 'req-high-0123456780' })).statusCode, 400);
  assert.equal((await rev(w, 'dev2', 0, w.root.sha, { rid: 'req-dev2-0123456789' })).statusCode, 403); // contractor
  assert.equal((await rev(w, 'cli', 0, w.root.sha, { rid: 'req-clnt-0123456789' })).statusCode, 403);
  assert.equal((await w.call('adm', 'POST', `${base}:revert`, { body: { pageKey: PK, toRev: 0, expectCurSha: w.root.sha, requestId: 'req-extr-0123456789', html: 'x' } })).statusCode, 400);
  const off = await world({ mode: 'off' }); assert.equal((await rev(off, 'adm', 0, off.root.sha)).statusCode, 503);
  assert.equal(lines.some((l) => l.includes('<h1>')), false);
});

test('history list: ascending revisions, metadata only, paged; staff only; unknown page 404', async () => {
  const w = await world();
  let cur = w.root.sha;
  for (const t of ['a', 'b', 'c']) cur = (await imp(w, PAGE(t), cur, { rid: `req-hist-0123456${t}89` })).json.sha;
  const h = await w.call('dev2', 'GET', `${base}/pages/${PK}/revs`);
  assert.equal(h.statusCode, 200, JSON.stringify(h.json)); assert.deepEqual(h.json.items.map((i: any) => i.k), [1, 2, 3]);
  assert.deepEqual(Object.keys(h.json.items[0]).sort(), ['at', 'byUid', 'bytes', 'htmlSha', 'imgRefs', 'k', 'origin', 'prevSha']);
  assert.equal(JSON.stringify(h.json).includes('<h1>'), false);
  const p1 = await w.call('adm', 'GET', `${base}/pages/${PK}/revs`, { query: { limit: '2' } });
  assert.equal(p1.json.items.length, 2); assert.ok(p1.json.nextCursor);
  const p2 = await w.call('adm', 'GET', `${base}/pages/${PK}/revs`, { query: { limit: '2', cursor: p1.json.nextCursor } }); assert.deepEqual(p2.json.items.map((i: any) => i.k), [3]);
  assert.equal((await w.call('cli', 'GET', `${base}/pages/${PK}/revs`)).statusCode, 403);
  assert.equal((await w.call('adm', 'GET', `${base}/pages/a-nope/revs`)).statusCode, 404);
  assert.equal((await w.call('adm', 'GET', `${base}/pages/BAD!/revs`)).statusCode, 404);
});

test('html url: presigned GET 120 s, series copy first then the root version html; tenant key; unknown sha 404; customer 403; nothing logged', async () => {
  const w = await world();
  const r = await imp(w, PAGE('edited'), w.root.sha); const n = await norm('edited');
  const u = await w.call('dev2', 'GET', `${base}/html/${r.json.sha}`);
  assert.equal(u.statusCode, 200, JSON.stringify(u.json));
  assert.deepEqual([u.json.urlExpiresInSec, u.json.sha], [120, n.sha]);
  assert.deepEqual(w.store.presigned.at(-1), { key: OBJ.refineHtml(A, P, 1, n.sha), exp: 120, cd: 'attachment; filename="page.html"' });
  const root = await w.call('adm', 'GET', `${base}/html/${w.root.sha}`); assert.equal(root.statusCode, 200);
  assert.equal(w.store.presigned.at(-1)!.key, OBJ.versionHtml(A, P, 1, w.root.sha)); // no series copy of the root html: the version's
  assert.ok(w.store.presigned.every((p) => p.key.startsWith(`t/${A}/p/${P}/`)));
  assert.equal((await w.call('adm', 'GET', `${base}/html/${'e'.repeat(64)}`)).statusCode, 404);
  assert.equal((await w.call('adm', 'GET', `${base}/html/notasha`)).statusCode, 404);
  assert.equal((await w.call('cli', 'GET', `${base}/html/${n.sha}`)).statusCode, 403);
  assert.equal((await (await world({ noSvc: true })).call('adm', 'GET', `${base}/html/${n.sha}`)).statusCode, 503);
  assert.equal(lines.some((l) => l.includes('s3.test') || l.includes('<h1>')), false);
});
