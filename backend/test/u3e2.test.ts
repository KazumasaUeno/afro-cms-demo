// U3e part 1b: design refine export / import (staff only), the 2.9 key layout in the reads, and the D3 idempotency rules.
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

test('import: normalized + stored under the 2.9 layout in ONE Tx (HEAD, PG, REV, REQ ttl, RATE, audit); HTML in S3 by sha; nothing else changes', async () => {
  const w = await world();
  const r = await imp(w, PAGE('edited'), w.root.sha);
  assert.equal(r.statusCode, 200, JSON.stringify(r.json));
  const n = await norm('edited');
  assert.deepEqual([r.json.k, r.json.sha, r.json.unchanged, r.json.rootRevision], [1, n.sha, false, 1]);
  const get = (...sk: string[]) => w.db.tables.main.get(`${K(A, P, ...sk).PK}||${K(A, P, ...sk).SK}`) as Record<string, any> | undefined;
  assert.equal(get('REFINE', 'r1', 'HEAD')?.variant, 'minimal');
  assert.deepEqual([get('REFINE', 'r1', 'PG', PK)?.cur, get('REFINE', 'r1', 'PG', PK)?.curSha, get('REFINE', 'r1', 'PG', PK)?.rootSha], [1, n.sha, w.root.sha]);
  assert.equal(get('REFINE', 'r1', 'PC', PK, 'REV', '0001')?.prevSha, w.root.sha);
  const req = [...w.db.tables.main.values()].find((i) => String(i.SK).startsWith('REFINE#r1#REQ#q-'));
  assert.equal(typeof req?.ttl, 'number'); assert.equal((req!.ttl as number) - Math.floor(NOW / 1000), 30 * 86400);
  assert.equal(get('REFINE', 'RATE')?.count, 1);
  const aud = [...w.db.tables.audit.values()].filter((i) => String(i.SK).startsWith('APPROVAL#designRefine#r1#import#a-home#0001'));
  assert.equal(aud.length, 1); assert.equal(JSON.stringify(aud[0]).includes('edited'), false); // never the html
  assert.equal(Buffer.from(w.store.objs.get(OBJ.refineHtml(A, P, 1, n.sha))!.body).toString('utf8'), n.html);
  assert.equal(w.store.tags.get(OBJ.refineHtml(A, P, 1, n.sha)), undefined);
  assert.equal((w.db.tables.main.get(`${META(A, P).PK}||META`) as any).design.status, 'approved'); // approval untouched
  assert.equal(lines.some((l) => l.includes('edited')), false);
});

test('import: staff only (partner developer and customer denied), flags off => 503, unwired => 503, unconfirmed / unsafe / bad body => 400', async () => {
  const w = await world();
  assert.equal((await imp(w, PAGE('x'), w.root.sha, { sub: 'dev2' })).statusCode, 403);
  assert.equal((await imp(w, PAGE('x'), w.root.sha, { sub: 'cli' })).statusCode, 403);
  assert.equal((await imp(w, PAGE('x'), w.root.sha, { sub: 'dev1' })).statusCode, 200); // internal developer
  const off = await world({ mode: 'off' }); const o = await imp(off, PAGE('x'), off.root.sha); assert.equal(o.statusCode, 503); assert.equal(o.json.error.reason, 'FEATURE_OFF');
  const un = await world({ noSvc: true }); assert.equal((await imp(un, PAGE('x'), un.root.sha)).statusCode, 503);
  const w2 = await world();
  assert.equal((await imp(w2, PAGE('x'), w2.root.sha, { confirm: false })).json.error.details.reason, 'not-confirmed');
  const sc = await imp(w2, PAGE('x') .replace('<h1>', '<script>alert(1)</script><h1>'), w2.root.sha); assert.equal(sc.statusCode, 400);
  assert.equal(w2.db.tables.main.size, (await world()).db.tables.main.size); // nothing written by the rejected calls
  assert.equal((await w2.call('adm', 'POST', `${base}:import`, { body: { pageKey: PK, html: 'x' } })).statusCode, 400); // required keys
  assert.equal((await w2.call('adm', 'POST', `${base}:import`, { body: { pageKey: PK, html: PAGE('x'), expectCurSha: w2.root.sha, requestId: 'req-0123456789abcdef', confirmReviewed: true, uid: 'evil' } })).statusCode, 400);
  assert.equal((await w2.call('adm', 'POST', `${base}:import`, { body: { pageKey: 'nope', html: PAGE('x'), expectCurSha: w2.root.sha, requestId: 'req-0123456789abcdef', confirmReviewed: true } })).statusCode, 400);
  assert.equal((await w2.call('adm', 'POST', `${base}:import`, { body: { pageKey: 'a-other', html: PAGE('x'), expectCurSha: w2.root.sha, requestId: 'req-0123456789abcdef', confirmReviewed: true } })).statusCode, 403); // unknown page: no existence leak
});

test('import: state gates (not approved, refine pending, build locked, archived) and the optimistic lock (expectCurSha)', async () => {
  const na = await world({ design: { status: 'draft' } }); assert.equal((await imp(na, PAGE('x'), na.root.sha)).json.error.details.reason, 'not-approved');
  const rp = await world({ design: { refine: { status: 'requested', revision: 2 } } }); assert.equal((await imp(rp, PAGE('x'), rp.root.sha)).json.error.details.reason, 'refine-pending');
  const bl = await world({ build: { status: 'requested' } }); assert.equal((await imp(bl, PAGE('x'), bl.root.sha)).json.error.details.reason, 'build-locked');
  const w = await world();
  assert.equal((await imp(w, PAGE('a'), w.root.sha)).statusCode, 200);
  const stale = await imp(w, PAGE('b'), w.root.sha, { rid: 'req-other-0123456789' }); assert.equal(stale.statusCode, 409); assert.equal(stale.json.error.details.reason, 'state-moved');
  const na2 = await norm('a'); assert.equal((await imp(w, PAGE('b'), na2.sha, { rid: 'req-other-0123456789' })).statusCode, 200);
  assert.equal((w.db.tables.main.get(`${K(A, P, 'REFINE', 'r1', 'PG', PK).PK}||${K(A, P, 'REFINE', 'r1', 'PG', PK).SK}`) as any).cur, 2);
});

test('import idempotency (D3): same Idempotency-Key replays; same requestId + new key replays by fp; same requestId + other html = IDEMPOTENCY_KEY_REUSED; unchanged writes nothing', async () => {
  const w = await world();
  const a = await imp(w, PAGE('a'), w.root.sha, { key: 'idem-key-0000000001' });
  const again = await imp(w, PAGE('a'), w.root.sha, { key: 'idem-key-0000000001' });
  assert.equal(again.headers['Idempotent-Replayed'], 'true'); assert.deepEqual(again.json, a.json);
  const na = await norm('a');
  const byRid = await imp(w, PAGE('a'), w.root.sha, { key: 'idem-key-0000000002' }); // a second key, same requestId, stale expectCurSha: still the first result
  assert.equal(byRid.statusCode, 200); assert.equal(byRid.json.replayed, true); assert.equal(byRid.json.k, 1);
  const reuse = await imp(w, PAGE('zzz'), w.root.sha, { key: 'idem-key-0000000003' }); assert.ok(reuse.statusCode >= 400); assert.equal(reuse.json.error.code, 'IDEMPOTENCY_KEY_REUSED');
  const before = w.db.tables.main.size + w.db.tables.audit.size;
  const same = await imp(w, PAGE('a'), na.sha, { rid: 'req-third-0123456789' }); assert.equal(same.json.unchanged, true); assert.equal(w.db.tables.main.size + w.db.tables.audit.size, before + 1); // only the idempotency record of this call: no REFINE item, no audit
});

test('import: 20 per 10 minutes per project; window resets; image refs must be in the root version catalogue', async () => {
  const w = await world();
  let cur = w.root.sha;
  for (let i = 0; i < 20; i++) { const r = await imp(w, PAGE(`v${i}`), cur, { rid: `req-loop-00000000${String(i).padStart(2, '0')}` }); assert.equal(r.statusCode, 200, `${i} ${JSON.stringify(r.json)}`); cur = r.json.sha; }
  const lim = await imp(w, PAGE('over'), cur, { rid: 'req-over-0123456789' }); assert.equal(lim.statusCode, 429);
  w.advance(11 * 60_000);
  assert.equal((await imp(w, PAGE('later'), cur, { rid: 'req-late-0123456789' })).statusCode, 200);
  const img = sha('img'); const w2 = await world({ imgs: [] });
  const withImg = PAGE('x').replace('<h1>', `<img data-pimg="${img}" src="data:,"><h1>`);
  const r = await imp(w2, withImg, w2.root.sha); assert.equal(r.statusCode, 400); assert.equal(r.json.error.details.reason, 'image-missing');
  const w3 = await world({ imgs: [img] }); assert.equal((await imp(w3, withImg, w3.root.sha)).statusCode, 200);
});

test('export: staff only; file passes the gate, carries the export mark, is a TAGGED temp object and a short presigned GET; no HTML or ids in logs', async () => {
  const w = await world();
  assert.equal((await w.call('dev2', 'POST', `${base}:export`, { body: { pageKey: PK } })).statusCode, 403);
  assert.equal((await w.call('cli', 'POST', `${base}:export`, { body: { pageKey: PK } })).statusCode, 403);
  const r = await w.call('adm', 'POST', `${base}:export`, { body: { pageKey: PK } });
  assert.equal(r.statusCode, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.k, r.json.sha, r.json.rootRevision, r.json.urlExpiresInSec], [0, w.root.sha, 1, 120]);
  assert.match(r.json.fileName, /^Top_page_手直し0_20261223\.html$/);
  const put = [...w.store.objs.keys()].find((k) => k.includes('/refine-export/'))!;
  assert.ok(put.startsWith(`t/${A}/p/${P}/design/refine-export/adm/`)); assert.equal(w.store.tags.get(put), CMS_TAG.refineExport);
  const text = Buffer.from(w.store.objs.get(put)!.body).toString('utf8');
  assert.match(text, /name="afro-studio-export"/); assert.equal(unsafeAfterHtml(text), false); assert.equal(text.includes(A), false); assert.equal(text.includes('adm'), false); // no org / uid in the file
  assert.deepEqual(w.store.presigned, [{ key: put, exp: 120, cd: 'attachment; filename="design-refine-k0.html"' }]); assert.ok(r.json.url.startsWith('https://s3.test/'));
  const imported = await imp(w, text, w.root.sha); assert.equal(imported.statusCode, 200); // the exported file round-trips (the mark is dropped, the content is the same)
  assert.equal(imported.json.unchanged, true);
  assert.equal((await w.call('adm', 'POST', `${base}:export`, { body: { pageKey: PK, k: 3 } })).statusCode, 400);
  assert.equal((await w.call('adm', 'POST', `${base}:export`, { body: { pageKey: PK, x: 1 } })).statusCode, 400);
  assert.equal(lines.some((l) => l.includes('afro-studio-export') || l.includes('<h1>')), false);
});

test('export: a revision, images embedded from the version store (sniffed), corrupted body (sha mismatch) => 409 state', async () => {
  const w = await world();
  const a = await imp(w, PAGE('a'), w.root.sha); assert.equal(a.statusCode, 200);
  const cur = await w.call('adm', 'POST', `${base}:export`, { body: { pageKey: PK } }); assert.equal(cur.json.k, 1); assert.equal(cur.json.sha, a.json.sha);
  const old = await w.call('adm', 'POST', `${base}:export`, { body: { pageKey: PK, k: 0 } }); assert.equal(old.json.sha, w.root.sha);
  w.store.objs.set(OBJ.refineHtml(A, P, 1, a.json.sha), { body: new Uint8Array(Buffer.from(PAGE('tampered'), 'utf8')) });
  const t = await w.call('adm', 'POST', `${base}:export`, { body: { pageKey: PK } }); assert.equal(t.statusCode, 409); assert.equal(t.json.error.details.reason, 'state');
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]); assert.equal(sniffStudioImageMime(png), 'image/png');
  const img = sha('img1'); const w2 = await world({ imgs: [img] });
  const withImg = PAGE('x').replace('<h1>', `<img data-pimg="${img}" src="data:,"><h1>`); const ni = await normalizeRefineImport(withImg); assert.equal(ni.ok, true);
  const hn = ni as Extract<typeof ni, { ok: true }>;
  w2.db.put('main', { ...K(A, P, 'DESIGN', 'V', '1'), source: 'studio-ai', revision: 1, offered: ['minimal'], pages: [{ pageKey: PK, label: 'Top', html: { minimal: { sha: hn.sha, bytes: hn.bytes } } }], imgHashes: [img], ver: 1, schema_version: 1 });
  w2.store.objs.set(OBJ.versionHtml(A, P, 1, hn.sha), { body: new Uint8Array(Buffer.from(hn.html, 'utf8')) });
  w2.store.objs.set(OBJ.versionImg(A, P, 1, img, 'png'), { body: png });
  const e = await w2.call('adm', 'POST', `${base}:export`, { body: { pageKey: PK } }); assert.equal(e.statusCode, 200, JSON.stringify(e.json)); assert.equal(e.json.embedded, 1);
});

test('reads (2.9 layout): refine.get / result.get / audit.get follow REFINE#r{N}#...; the audit trail is staff-only and not in the customer approvals list', async () => {
  const w = await world();
  assert.equal((await w.call('adm', 'GET', `${base}`)).json.work.pages.length, 0);
  assert.equal((await w.call('adm', 'GET', `${base}/result`)).json.result, null);
  await imp(w, PAGE('a'), w.root.sha);
  const g = await w.call('adm', 'GET', base); assert.equal(g.json.work.rootRevision, 1); assert.equal(g.json.work.pages[0].cur, 1); assert.equal(g.json.work.head.variant, 'minimal'); assert.equal(g.headers['X-Version'], '2');
  const res = await w.call('cli', 'GET', `${base}/result`); assert.equal(res.statusCode, 200); assert.equal(res.json.result.pages[0].cur, 1); assert.equal(JSON.stringify(res.json).includes('updatedBy'), false);
  const au = await w.call('adm', 'GET', `${base}/audit`); assert.equal(au.json.items.length, 1); assert.equal(au.json.items[0].action, 'import');
  assert.equal((await w.call('cli', 'GET', `${base}/audit`)).statusCode, 403);
  const ap = await w.call('cli', 'GET', `/projects/${P}/approvals`); assert.equal(ap.json.items.length, 0);
  assert.equal((await w.call('adm', 'GET', `/projects/${P}/approvals`)).json.items.length, 1);
  const noRoot = await world({ design: { status: 'draft', approvedRevision: undefined } }); assert.equal((await noRoot.call('adm', 'GET', base)).json.work, null);
});

test('customer approvals list: staff-only rows are filtered INSIDE the query loop so a page is filled to limit and the cursor stays correct (CR-m5)', async () => {
  const w = await world();
  await imp(w, PAGE('a'), w.root.sha);
  const tpl = [...w.db.tables.audit.values()].find((i) => String(i.SK).startsWith('APPROVAL#designRefine#'))!;
  const put = (sk: string) => w.db.tables.audit.set(`${tpl.PK}||${sk}`, { ...tpl, SK: sk });
  for (const sk of [...w.db.tables.audit.keys()]) w.db.tables.audit.delete(sk);
  for (let i = 1; i <= 5; i++) put(`APPROVAL#designRefine#r1#import#a-home#000${i}`);
  put('APPROVAL#designz#r1#submit'); put('APPROVAL#designz#r2#submit'); put('APPROVAL#designz#r3#submit');
  const p1 = await w.call('cli', 'GET', `/projects/${P}/approvals`, { query: { limit: '2' } });
  assert.equal(p1.statusCode, 200, JSON.stringify(p1.json));
  assert.deepEqual(p1.json.items.map((i: any) => i.id), ['designz#r1#submit', 'designz#r2#submit']); // not an empty short page
  assert.ok(p1.json.nextCursor);
  const p2 = await w.call('cli', 'GET', `/projects/${P}/approvals`, { query: { limit: '2', cursor: p1.json.nextCursor } });
  assert.deepEqual(p2.json.items.map((i: any) => i.id), ['designz#r3#submit']); // nothing skipped, nothing repeated
});
