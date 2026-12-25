// U3e part 2b: projects.design.submitStudio (studio AI 3 variants -> review request). Parity: afro-cms-demo functions/src/design/submitStudio.ts @ origin/main.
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
import { OBJ } from '../src/api/cms/objects.ts';
import { PRESENT_AFTER_CSP } from '../src/shared/vendor/presentContract.ts';
import { studioDesignWorkHash } from '../src/shared/vendor/studioDesignVersion.ts';
import { STUDIO_OBJ, studioKeys } from '../src/jobs/studio/model.ts';
import type { TxOp } from '../src/platform/ports.ts';

const A = 'org-a', P = 'p1', HOME = 'a-home', ABOUT = 'a-about', MISC = 'a-misc';
const NOW = Date.parse('2026-12-24T00:00:00Z');
const V3 = ['minimal', 'creative', 'premium'];
const lines: string[] = [];
const sha = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex');
const SMHASH = sha('sitemap');
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const IMG = sha(PNG);
const U = (sub: string, role: string, extra: Record<string, unknown> = {}) => ({ ...G.user(sub), sub, email: `${sub}@x.com`, name: sub, role, status: 'active', ver: 1, schema_version: 1, ...extra });
class Counter implements CounterStore {
  m = new Map<string, CounterItem>();
  async get(id: string) { return this.m.get(id) ?? null; }
  async put(i: CounterItem, v: number | null) { const c = this.m.get(i.PK); if ((v === null) !== (c === undefined) || (c && c.ver !== v)) return false; this.m.set(i.PK, i); return true; }
}
class Store {
  objs = new Map<string, { body: Uint8Array; contentType?: string }>();
  async put(k: string, b: Uint8Array, c: string) { this.objs.set(k, { body: b, contentType: c }); }
  async get(k: string) { return this.objs.get(k) ?? null; }
  async head(k: string) { const o = this.objs.get(k); return o ? { size: o.body.length } : null; }
  async delete(k: string) { this.objs.delete(k); }
  async presignPut(): Promise<never> { throw new Error('unused'); }
  async presignGet(k: string) { return `https://s3.test/${k}?get`; }
}
class RaceDb extends FakeDb {
  onTx: ((ops: TxOp[]) => boolean | void) | null = null;
  override async transact(ops: TxOp[]): Promise<void> { const h = this.onTx; if (h && h(ops) === true) this.onTx = null; return super.transact(ops); }
}
const page = (t: string, img = false) => `<!doctype html><html lang="ja"><head><meta http-equiv="Content-Security-Policy" content="${PRESENT_AFTER_CSP}"><meta charset="utf-8"><title>t</title></head><body><h1>${t}</h1>${img ? `<div data-pimg="${IMG}"></div>` : ''}</body></html>`;

async function world(o: { mode?: 'off' | 'internal' | 'on'; noSvc?: boolean; notes?: boolean; basisAnswers?: number; pageStatus?: string; reqApproved?: boolean } = {}) {
  const db = new RaceDb(); const store = new Store(); let n = 0;
  for (const [s, r, x] of [['adm', 'admin', {}], ['dev1', 'developer', { affiliation: 'internal' }], ['dev2', 'developer', { affiliation: 'partner' }], ['cli', 'client', {}]] as const) db.put('main', U(s, r, x));
  db.put('main', { ...G.org(A), name: 'A', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...T.member(A, 'cli'), orgRole: 'member', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...G.projMap(P), orgId: A, state: 'active', schema_version: 1 });
  db.put('main', {
    ...T.project(A, P), archived: false, ver: 1, schema_version: 1, metaRev: 0,
    requirements: { status: o.reqApproved === false ? 'draft' : 'approved', revision: 1, approvedRevision: 1 }, sitemap: { status: 'approved', revision: 1, approvedRevision: 1, contentHash: SMHASH }, design: { status: 'draft', revision: 0 },
  });
  db.put('main', { ...K(A, P, 'SITEMAP', 'V', '1'), revision: 1, contentHash: SMHASH, ver: 1, schema_version: 1, pages: [{ id: HOME, label: 'Top', path: '/', kind: 'home' }, { id: ABOUT, data: { label: 'About', path: '/about', kind: 'section' } }, { id: MISC, label: 'Misc', path: '/misc', kind: 'page' }, { id: 'b-old', label: 'Old' }] });
  db.put('main', { ...K(A, P, 'DESIGN', 'ANSWERS'), answers: { q1: 'a' }, ver: 3, schema_version: 1 });
  db.put('main', { ...T.projectMember(A, P, 'dev1'), memberRole: 'developer', flags: {}, ver: 1, schema_version: 1 });
  db.put('main', { ...T.projectMember(A, P, 'dev2'), memberRole: 'developer', flags: {}, ver: 1, schema_version: 1 });
  db.put('main', { ...T.projectMember(A, P, 'cli'), memberRole: 'client', flags: { can_view: true, can_approve: true }, ver: 1, schema_version: 1 });
  // two ready studio pages (3 variants each, slot a, gen 1); HOME references one image
  for (const k of [HOME, ABOUT]) {
    const variants: Record<string, unknown> = {};
    for (const v of V3) {
      const html = page(`${k}-${v}`, k === HOME);
      const h = sha(html), key = STUDIO_OBJ.html(A, P, k, v, 1, h);
      store.objs.set(key, { body: new Uint8Array(Buffer.from(html, 'utf8')) });
      db.put('main', { ...studioKeys.slot(A, P, k, v, 'a'), entity: 'STUDIO_VARIANT', variant: v, slot: 'a', runGen: 1, htmlS3Key: key, htmlSha256: h, bytes: html.length, checkStatus: o.notes && k === ABOUT && v === 'creative' ? 'notes' : 'ok', checkCodes: o.notes && k === ABOUT && v === 'creative' ? ['tone'] : [], ver: 1, schema_version: 1 });
      variants[v] = { cur: 'a', prev: null, curGen: 1, curSha: h, prevGen: null, last: 'ready', errorCode: null, checkStatus: o.notes && k === ABOUT && v === 'creative' ? 'notes' : 'ok' };
    }
    db.put('main', { ...studioKeys.page(A, P, k), entity: 'STUDIO_PAGE', pageKey: k, status: o.pageStatus ?? 'ready', runSeq: 1, variants: variants as never, ver: 4, schema_version: 1,
      basis: { sitemapRevision: 1, sitemapContentHash: SMHASH, reqRevision: 1, answersSeq: o.basisAnswers ?? 3, styleVersion: null } });
  }
  store.objs.set(STUDIO_OBJ.img(A, P, HOME, IMG, 'png'), { body: PNG });
  const mode = o.mode ?? 'on';
  const services = o.noSvc ? {} : { refine: { objects: () => store as never, flags: () => ({ htmlIo: mode, studioMode: mode }) } };
  const deps: AppDeps = { now: () => NOW, log: (id) => createLogger((l) => lines.push(l), { requestId: id }), ports: { tenant: () => db, global: () => db }, counter: new Counter(), handlers: HANDLERS, services };
  const call = (sub: string, method: string, path: string, x: { body?: unknown; key?: string } = {}) => {
    const headers: Record<string, string> = {};
    if (sub.startsWith('cli')) headers['x-active-org'] = A;
    if (method !== 'GET') headers['idempotency-key'] = x.key ?? `key-${String(++n).padStart(16, '0')}`;
    const ev: HttpEvent = { requestContext: { http: { method, sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub, email: `${sub}@x.com`, email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: '/v1' + path, headers, ...(x.body !== undefined ? { body: JSON.stringify(x.body) } : {}) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  const main = (...sk: string[]) => db.tables.main.get(`${K(A, P, ...sk).PK}||${K(A, P, ...sk).SK}`) as Record<string, any> | undefined;
  const audits = (prefix: string) => [...db.tables.audit.values()].filter((i) => String(i.SK).startsWith(prefix));
  const meta = () => db.tables.main.get(`${META(A, P).PK}||META`) as Record<string, any>;
  const workHash = () => studioDesignWorkHash([HOME, ABOUT].map((k) => ({ pageKey: k, cur: Object.fromEntries(V3.map((v) => [v, ['a', 1, (db.tables.main.get(`${studioKeys.page(A, P, k).PK}||${studioKeys.page(A, P, k).SK}`) as any).variants[v].curSha] as [string, number, string]])) })));
  return { db, store, call, main, audits, meta, workHash };
}
const URL_ = `/projects/${P}/design:submitStudio`;
const body = async (w: Awaited<ReturnType<typeof world>>, x: Record<string, unknown> = {}) => ({ expectRevision: 0, baseAnswersSeq: 3, expectWorkHash: await w.workHash(), ackCheckNotes: false, ...x });

test('submit: 202 JobRef (frozen shape), version manifest + S3 copies + record + summary in one Tx; then proxyApprove -> refine.get / export read the new root', async () => {
  const w = await world();
  const r = await w.call('adm', 'POST', URL_, { body: await body(w) }); assert.equal(r.statusCode, 202, JSON.stringify(r.json));
  assert.deepEqual(Object.keys(r.json).sort(), ['jobId', 'kind', 'statusUrl']);
  const job = await w.call('adm', 'GET', r.json.statusUrl); assert.equal(job.json.state, 'succeeded'); assert.equal(job.json.result.revision, 1);
  const v = w.main('DESIGN', 'V', '1')!;
  assert.deepEqual([v.source, v.kind, v.revision, v.offered, v.pageCount, v.imgHashes, v.customerVisible, v.submittedBy, v.basis.answersSeq, v.basis.reqRevision], ['studio-ai', undefined, 1, V3, 2, [IMG], true, 'adm', 3, 1]);
  assert.deepEqual(v.pages.map((p: any) => p.pageKey), [HOME, ABOUT]); // MISC is a `page` kind (mark OFF by default); b-old is not an after node
  for (const pg of v.pages) for (const vv of V3) assert.ok(w.store.objs.has(OBJ.versionHtml(A, P, 1, pg.html[vv].sha)), `${pg.pageKey}/${vv}`);
  assert.ok(w.store.objs.has(OBJ.versionImg(A, P, 1, IMG, 'png')));
  assert.deepEqual([v.workHash, v.contentHash], [await w.workHash(), w.meta().design.contentHash]);
  const d = w.meta().design; assert.deepEqual([d.status, d.revision, d.sitemapRevision, w.meta().metaRev], ['requested', 1, 1, 1]);
  const rec = w.audits('APPROVAL#design#r1#submit'); assert.equal(rec.length, 1); assert.deepEqual([rec[0]!.source, rec[0]!.contentHash, rec[0]!.pageCount], ['studio-ai', v.contentHash, 2]);
  assert.equal(lines.some((l) => l.includes('<h1>') || l.includes(IMG)), false);
  // approve (admin proxy) then the refine reads see the new version as the root
  const ap = await w.call('adm', 'POST', `/projects/${P}/design:proxyApprove`, { body: { revision: 1, contentHash: v.contentHash, variant: 'minimal', note: 'by phone' } }); assert.equal(ap.statusCode, 200, JSON.stringify(ap.json));
  const rg = await w.call('adm', 'GET', `/projects/${P}/design/refine`); assert.equal(rg.statusCode, 200); assert.equal(rg.json.work.rootRevision, 1);
  const ex = await w.call('adm', 'POST', `/projects/${P}/design/refine:export`, { body: { pageKey: HOME } }); assert.equal(ex.statusCode, 200, JSON.stringify(ex.json)); assert.equal(ex.json.rootRevision, 1); assert.equal(ex.json.missingImages, 0);
  assert.ok(Buffer.from(w.store.objs.get(OBJ.versionHtml(A, P, 1, v.pages[0].html.minimal.sha))!.body).toString('utf8').includes(IMG)); // the copied page still references the image the version carries
});

test('submit: idempotent (same key replays, new key = quiet duplicate, one record); stale hash / answers / revision => 409; read-only gates', async () => {
  const w = await world();
  const b = await body(w);
  const r = await w.call('adm', 'POST', URL_, { key: 'idem-studio-0000001', body: b });
  const again = await w.call('adm', 'POST', URL_, { key: 'idem-studio-0000001', body: b }); assert.equal(again.headers['Idempotent-Replayed'], 'true'); assert.deepEqual(again.json, r.json);
  assert.equal((await w.call('adm', 'POST', URL_, { key: 'idem-studio-0000001', body: { ...b, ackCheckNotes: true } })).json.error.code, 'IDEMPOTENCY_KEY_REUSED');
  const dup = await w.call('adm', 'POST', URL_, { body: b }); assert.equal(dup.statusCode, 202); assert.equal(w.audits('APPROVAL#design#r1#submit').length, 1); assert.equal(w.meta().metaRev, 1);
  const dj = await w.call('adm', 'GET', dup.json.statusUrl); assert.equal(dj.json.result.duplicate, true);
  const other = await w.call('dev1', 'POST', URL_, { body: b }); assert.equal(other.statusCode, 409); // another actor's request is not "your" success
  const w2 = await world();
  assert.equal((await w2.call('adm', 'POST', URL_, { body: await body(w2, { expectWorkHash: sha('x') }) })).json.error.details.reason, 'state-moved');
  assert.equal((await w2.call('adm', 'POST', URL_, { body: await body(w2, { baseAnswersSeq: 2 }) })).json.error.details.reason, 'state-moved');
  assert.equal((await w2.call('adm', 'POST', URL_, { body: await body(w2, { expectRevision: 1 }) })).json.error.details.reason, 'state-moved');
  assert.equal(w2.main('DESIGN', 'V', '1'), undefined); assert.equal(w2.meta().metaRev, 0); assert.equal(w2.audits('APPROVAL#design').length, 0);
});

test('submit: stale page basis / running page / not ready => 409 pages-not-ready or page-running; no target / requirements not approved / design already requested => 409', async () => {
  const stale = await world({ basisAnswers: 2 }); // the pages were made against other answers
  const s = await stale.call('adm', 'POST', URL_, { body: await body(stale) }); assert.equal(s.statusCode, 409); assert.equal(s.json.error.details.reason, 'pages-not-ready'); assert.match(s.json.error.details.pages, /a-home:stale/);
  const run = await world({ pageStatus: 'running' });
  assert.equal((await run.call('adm', 'POST', URL_, { body: await body(run) })).json.error.details.reason, 'page-running');
  const part = await world({ pageStatus: 'partial' }); assert.match((await part.call('adm', 'POST', URL_, { body: await body(part) })).json.error.details.pages, /partial/);
  const lock = await world(); lock.db.put('main', { ...studioKeys.lock(A, P), activeRunId: 'r'.repeat(22), activePageKey: HOME, lockUntil: NOW + 1000, ver: 1, schema_version: 1 });
  assert.equal((await lock.call('adm', 'POST', URL_, { body: await body(lock) })).json.error.details.reason, 'page-running');
  const none = await world(); none.db.put('main', { ...K(A, P, 'STUDIO', 'META', 'TARGETS'), overrides: { [HOME]: false, [ABOUT]: false }, seq: 1, ver: 1, schema_version: 1 });
  assert.equal((await none.call('adm', 'POST', URL_, { body: await body(none) })).json.error.details.reason, 'no-target-pages');
  const req = await world({ reqApproved: false }); assert.equal((await req.call('adm', 'POST', URL_, { body: await body(req) })).json.error.details.reason, 'req-not-approved');
  const on = await world(); on.db.put('main', { ...on.meta(), design: { status: 'approved', revision: 1, approvedRevision: 1 } });
  assert.equal((await on.call('adm', 'POST', URL_, { body: await body(on, { expectRevision: 5 }) })).json.error.details.reason, 'state');
  const ov = await world(); ov.db.put('main', { ...K(A, P, 'STUDIO', 'META', 'TARGETS'), overrides: { [MISC]: true, [ABOUT]: false }, seq: 1, ver: 1, schema_version: 1 }); // MISC on but has no page yet
  assert.match((await ov.call('adm', 'POST', URL_, { body: await body(ov) })).json.error.details.pages, /a-misc:none/);
});

test('submit: check notes need an explicit ack; the ack is one item (admin-only path), not in the approval record', async () => {
  const w = await world({ notes: true });
  const un = await w.call('adm', 'POST', URL_, { body: await body(w) }); assert.equal(un.statusCode, 409); assert.equal(un.json.error.details.reason, 'checks-unacknowledged'); assert.equal(un.json.error.details.count, 1);
  assert.equal(w.main('DESIGN', 'V', '1'), undefined);
  const r = await w.call('adm', 'POST', URL_, { body: await body(w, { ackCheckNotes: true }) }); assert.equal(r.statusCode, 202, JSON.stringify(r.json));
  const ack = w.main('STUDIO', 'ACK', 'r1')!; assert.deepEqual([ack.revision, ack.byUid, ack.pages], [1, 'adm', [{ pageKey: ABOUT, codes: ['tone'] }]]);
  assert.equal(JSON.stringify(w.audits('APPROVAL#design#r1#submit')).includes('tone'), false);
});

test('submit: permission (partner dev / customer 403), switch off / unwired => 503, strict body, internal mode = not customer visible', async () => {
  const w = await world();
  const b = await body(w);
  for (const s of ['dev2', 'cli']) assert.equal((await w.call(s, 'POST', URL_, { body: b })).statusCode, 403, s);
  assert.equal((await w.call('adm', 'POST', URL_, { body: { ...b, uid: 'evil' } })).statusCode, 400);
  assert.equal((await w.call('adm', 'POST', URL_, { body: { ...b, ackCheckNotes: 'yes' } })).statusCode, 400);
  assert.equal((await w.call('adm', 'POST', URL_, { body: { ...b, expectWorkHash: 'zz' } })).statusCode, 400);
  const off = await world({ mode: 'off' }); const o = await off.call('adm', 'POST', URL_, { body: b }); assert.equal(o.statusCode, 503); assert.equal(o.json.error.reason, 'FEATURE_OFF');
  assert.equal((await (await world({ noSvc: true })).call('adm', 'POST', URL_, { body: b })).statusCode, 503);
  const int = await world({ mode: 'internal' }); const ok = await int.call('dev1', 'POST', URL_, { body: await body(int) }); assert.equal(ok.statusCode, 202, JSON.stringify(ok.json)); // assigned internal developer
  assert.equal(int.main('DESIGN', 'V', '1')!.customerVisible, false);
});

test('submit: a page that moved between read and write (generate / delete) => 409, nothing written (version, record, ack, summary); S3 orphans are content-addressed', async () => {
  const w = await world();
  w.db.onTx = (ops) => {
    if (!ops.some((o) => o.label === 'create:design-version')) return false;
    const k = studioKeys.page(A, P, HOME); const cur = w.db.tables.main.get(`${k.PK}||${k.SK}`)!; w.db.put('main', { ...cur, ver: 5 }); return true;
  };
  const r = await w.call('adm', 'POST', URL_, { body: await body(w) }); assert.equal(r.statusCode, 409, JSON.stringify(r.json));
  assert.equal(w.main('DESIGN', 'V', '1'), undefined); assert.equal(w.audits('APPROVAL#design#r1').length, 0); assert.equal(w.meta().design.status, 'draft'); assert.equal(w.meta().metaRev, 0);
  assert.equal(lines.some((l) => l.includes('design.submitAi.orphan')), true);
});

test('submit: a tampered stored HTML (sha differs from the page item) and a missing image are refused (nothing written)', async () => {
  const w = await world();
  const k = studioKeys.slot(A, P, ABOUT, 'minimal', 'a'); const sl = w.db.tables.main.get(`${k.PK}||${k.SK}`)!;
  w.store.objs.set(sl.htmlS3Key as string, { body: new Uint8Array(Buffer.from(page('tampered'), 'utf8')) });
  const r = await w.call('adm', 'POST', URL_, { body: await body(w) }); assert.equal(r.statusCode, 409); assert.match(r.json.error.details.pages, /a-about:unsafe/);
  assert.equal(w.main('DESIGN', 'V', '1'), undefined);
  const w2 = await world(); w2.store.objs.delete(STUDIO_OBJ.img(A, P, HOME, IMG, 'png'));
  const r2 = await w2.call('adm', 'POST', URL_, { body: await body(w2) }); assert.equal(r2.json.error.details.reason, 'images-missing'); assert.equal(w2.main('DESIGN', 'V', '1'), undefined);
});

test('start (runs.create): answers the frozen JobRef only; runId / variants / reused are in the job result; a page whose mark is OFF => 409 page-not-target', async () => {
  const { configureStudioRuntime, resetStudioRuntime } = await import('../src/jobs/studio/runtime.ts');
  const w = await world();
  const sent: unknown[] = [];
  configureStudioRuntime({ mode: 'on', generator: {} as never, flow: { enqueue: async (e: unknown) => { sent.push(e); } } as never, objects: (() => w.store) as never, images: {} as never });
  try {
    w.db.put('main', { ...w.meta(), sitemap: { status: 'approved', revision: 1, approvedRevision: 1, contentHash: SMHASH } });
    const b = { pageKey: HOME, requestId: 'req-0123456789abcdef', scope: 'all', expect: { sitemapRevision: 1, styleVersion: null } };
    const r = await w.call('adm', 'POST', `/projects/${P}/studio-ai/runs`, { body: b }); assert.equal(r.statusCode, 202, JSON.stringify(r.json) + lines.slice(-3).join('|'));
    assert.deepEqual(Object.keys(r.json).sort(), ['jobId', 'kind', 'statusUrl']); assert.equal(sent.length, 1);
    const job = await w.call('adm', 'GET', r.json.statusUrl); assert.deepEqual([job.json.result.variants, job.json.result.reused, typeof job.json.result.runId], ['minimal,creative,premium', false, 'string']);
    assert.equal(w.main('STUDIO', 'PC', HOME, 'RUN', job.json.result.runId)!.basis.answersSeq, 3);
    const again = await w.call('adm', 'POST', `/projects/${P}/studio-ai/runs`, { body: b }); assert.equal(again.statusCode, 202); assert.equal(again.json.jobId, r.json.jobId); assert.equal(sent.length, 1); // same requestId = same job, nothing enqueued twice
    const off = await world(); off.db.put('main', { ...K(A, P, 'STUDIO', 'META', 'TARGETS'), overrides: { [HOME]: false }, seq: 1, ver: 1, schema_version: 1 });
    const o = await off.call('adm', 'POST', `/projects/${P}/studio-ai/runs`, { body: b }); assert.equal(o.statusCode, 409); assert.equal(o.json.error.details.reason, 'page-not-target');
  } finally { resetStudioRuntime(); }
});
