// U3e part 1c: design refine approval routes (submit / withdraw / approve / proxyApprove). Parity: afro-cms-demo functions/src/design/submitRefine.ts + transitionRefine.ts (8e94c35).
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
import { normalizeRefineImport } from '../src/shared/vendor/studioRefineHtml.ts';
import type { TxOp } from '../src/platform/ports.ts';

const A = 'org-a', P = 'p1', PK = 'a-home', PK2 = 'a-about';
const NOW = Date.parse('2026-12-24T00:00:00Z');
const lines: string[] = [];
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const SMHASH = sha('sitemap');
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
  onTx: ((ops: TxOp[]) => boolean | void) | null = null; // returns true when it fired (then it is removed)
  override async transact(ops: TxOp[]): Promise<void> { const h = this.onTx; if (h && h(ops) === true) this.onTx = null; return super.transact(ops); }
}
const PAGE = (t: string) => `<!doctype html><html><head><meta charset="utf-8"><title>x</title><style>body{margin:0}</style></head><body><h1>${t}</h1></body></html>`;
const norm = async (t: string) => { const r = await normalizeRefineImport(PAGE(t)); assert.equal(r.ok, true); return r as Extract<typeof r, { ok: true }>; };

async function world(o: { mode?: 'off' | 'internal' | 'on'; noSvc?: boolean; build?: Record<string, unknown>; smRev?: number } = {}) {
  const db = new RaceDb(); const store = new Store(); let n = 0;
  const root = await norm('root'); const root2 = await norm('about');
  store.objs.set(OBJ.versionHtml(A, P, 1, root.sha), { body: new Uint8Array(Buffer.from(root.html, 'utf8')) });
  store.objs.set(OBJ.versionHtml(A, P, 1, root2.sha), { body: new Uint8Array(Buffer.from(root2.html, 'utf8')) });
  for (const [s, r, x] of [['adm', 'admin', {}], ['adm2', 'admin', {}], ['dev1', 'developer', { affiliation: 'internal' }], ['dev2', 'developer', { affiliation: 'partner' }], ['cli', 'client', {}], ['cli2', 'client', {}]] as const) db.put('main', U(s, r, x));
  db.put('main', { ...G.org(A), name: 'A', status: 'active', ver: 1, schema_version: 1 });
  for (const c of ['cli', 'cli2']) db.put('main', { ...T.member(A, c), orgRole: 'member', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...G.projMap(P), orgId: A, state: 'active', schema_version: 1 });
  db.put('main', {
    ...T.project(A, P), archived: false, ver: 1, schema_version: 1, metaRev: 0, ...((o.build ? { build: o.build } : {}) as Record<string, never>),
    requirements: { status: 'approved', revision: 1 }, sitemap: { status: 'approved', revision: o.smRev ?? 1, approvedRevision: o.smRev ?? 1, contentHash: SMHASH },
    design: { status: 'approved', revision: 1, approvedRevision: 1, selected: 'minimal', sitemapRevision: 1, contentHash: sha('d1') },
  });
  db.put('main', {
    ...K(A, P, 'DESIGN', 'V', '1'), source: 'studio-ai', revision: 1, offered: ['minimal', 'creative', 'premium'], imgHashes: [], ver: 1, schema_version: 1,
    basis: { sitemapRevision: 1, sitemapContentHash: SMHASH, reqRevision: 1, answersSeq: 0, styleVersion: 1 },
    pages: [{ pageKey: PK, label: 'Top page', path: '/', html: { minimal: { sha: root.sha, bytes: root.bytes } } }, { pageKey: PK2, label: 'About', path: '/about', html: { minimal: { sha: root2.sha, bytes: root2.bytes } } }],
  });
  for (const d of ['dev1', 'dev2']) db.put('main', { ...T.projectMember(A, P, d), memberRole: 'developer', flags: {}, ver: 1, schema_version: 1 });
  db.put('main', { ...T.projectMember(A, P, 'cli'), memberRole: 'client', flags: { can_view: true, can_approve: true }, ver: 1, schema_version: 1 });
  db.put('main', { ...T.projectMember(A, P, 'cli2'), memberRole: 'client', flags: { can_view: true }, ver: 1, schema_version: 1 });
  const mode = o.mode ?? 'on';
  const services = o.noSvc ? {} : { refine: { objects: () => store as never, flags: () => ({ htmlIo: mode, studioMode: mode }) } };
  const deps: AppDeps = { now: () => NOW, log: (id) => createLogger((l) => lines.push(l), { requestId: id }), ports: { tenant: () => db, global: () => db }, counter: new Counter(), handlers: HANDLERS, services };
  const call = (sub: string, method: string, path: string, x: { body?: unknown; key?: string } = {}) => {
    const headers: Record<string, string> = {};
    if (sub.startsWith('cli')) headers['x-active-org'] = A;
    if (method !== 'GET') headers['idempotency-key'] = x.key ?? `key-${String(++n).padStart(16, '0')}`;
    const ev: HttpEvent = { requestContext: { http: { method, sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub, email: `${sub}@x.com`, email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: path, headers, ...(x.body !== undefined ? { body: JSON.stringify(x.body) } : {}) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  const main = (...sk: string[]) => db.tables.main.get(`${K(A, P, ...sk).PK}||${K(A, P, ...sk).SK}`) as Record<string, any> | undefined;
  const audits = (prefix: string) => [...db.tables.audit.values()].filter((i) => String(i.SK).startsWith(prefix));
  const meta = () => db.tables.main.get(`${META(A, P).PK}||META`) as Record<string, any>;
  return { db, store, call, root, root2, main, audits, meta };
}
type W = Awaited<ReturnType<typeof world>>;
const base = `/projects/${P}/design/refine`;
const imp = (w: W, html: string, expect: string, rid = 'req-0123456789abcdef') => w.call('adm', 'POST', `${base}:import`, { body: { pageKey: PK, html, expectCurSha: expect, requestId: rid, confirmReviewed: true } });
const hashOf = async (pages: { pageKey: string; curSha: string }[]) => { const { refineWorkHashOf } = await import('../src/api/project/refineApproval.ts'); return refineWorkHashOf(pages); };
/** import one edit then submit it: returns the submit response */
async function submitted(w: W, o: { sub?: string; key?: string } = {}) {
  const edited = await imp(w, PAGE('edited'), w.root.sha); assert.equal(edited.statusCode, 200, JSON.stringify(edited.json));
  const hash = await hashOf([{ pageKey: PK, curSha: edited.json.sha }, { pageKey: PK2, curSha: w.root2.sha }]);
  const r = await w.call(o.sub ?? 'adm', 'POST', `${base}:submit`, { ...(o.key ? { key: o.key } : {}), body: { expectRefineHash: hash, acks: [{ pageKey: PK, sha: edited.json.sha }] } });
  return { r, hash, editedSha: edited.json.sha as string };
}
const approveBody = (w: W) => ({ revision: 2, contentHash: w.meta().design.refine.contentHash, variant: 'minimal' });

test('submit: copies every page into version r2 (S3, content-addressed), ONE Tx writes version + submit record + summary + ack + job; 202 JobRef; customer sees the record, not the import trail', async () => {
  const w = await world();
  const { r, editedSha } = await submitted(w);
  assert.equal(r.statusCode, 202, JSON.stringify(r.json));
  assert.match(r.json.jobId, /^j[0-9a-f]{30}$/); assert.equal(r.json.statusUrl, `/projects/${P}/jobs/${r.json.jobId}`);
  const v = w.main('DESIGN', 'V', '2')!;
  assert.deepEqual([v.kind, v.source, v.rootRevision, v.prevApprovedRevision, v.customerVisible, v.changedPages, v.offered], ['refine', 'studio-ai', 1, 1, true, [PK], ['minimal']]);
  assert.equal(v.pages.length, 2);
  for (const pg of v.pages) assert.ok(w.store.objs.has(OBJ.versionHtml(A, P, 2, pg.html.minimal.sha)));
  assert.equal(Buffer.from(w.store.objs.get(OBJ.versionHtml(A, P, 2, w.root2.sha))!.body).toString('utf8'), w.root2.html); // unchanged page: verbatim
  const d = w.meta().design;
  assert.deepEqual([d.status, d.approvedRevision, d.selected, d.refine.status, d.refine.revision, d.refine.contentHash, d.refine.changedPages], ['approved', 1, 'minimal', 'requested', 2, v.contentHash, [PK]]);
  assert.equal(w.meta().metaRev, 1);
  assert.equal(JSON.stringify(d.refine).includes('adm'), false); // no uid in the summary (SO-SEC-HIO-11)
  const rec = w.audits('APPROVAL#design#r2#submit'); assert.equal(rec.length, 1);
  assert.deepEqual([rec[0]!.versionKind, rec[0]!.changedPageCount, rec[0]!.contentHash], ['refine', 1, v.contentHash]);
  const ack = w.main('REFINE', 'r1', 'ACK', 'r2')!; assert.deepEqual(ack.acks, [{ pageKey: PK, sha: editedSha }]);
  const job = await w.call('adm', 'GET', r.json.statusUrl); assert.equal(job.json.state, 'succeeded'); assert.equal(job.json.result.revision, 2);
  const ap = await w.call('cli', 'GET', `/projects/${P}/approvals`);
  const ids = ap.json.items.map((i: any) => i.id); assert.deepEqual(ids, ['design#r2#submit']); assert.equal(ap.json.items[0].versionKind, 'refine'); assert.equal(ap.json.items[0].changedPageCount, 1);
  assert.equal(lines.some((l) => l.includes('edited') || l.includes('<h1>')), false);
});

test('submit: staff only (partner dev, customer denied), switches off => 503, unwired => 503, body shape strict, gates (no-changes, unacked, stale hash, pending)', async () => {
  const w = await world();
  const b = { expectRefineHash: sha('x'), acks: [] };
  assert.equal((await w.call('dev2', 'POST', `${base}:submit`, { body: b })).statusCode, 403);
  assert.equal((await w.call('cli', 'POST', `${base}:submit`, { body: b })).statusCode, 403);
  assert.equal((await w.call('adm', 'POST', `${base}:submit`, { body: { ...b, uid: 'evil' } })).statusCode, 400);
  assert.equal((await w.call('adm', 'POST', `${base}:submit`, { body: { expectRefineHash: 'zz', acks: [] } })).statusCode, 400);
  assert.equal((await w.call('adm', 'POST', `${base}:submit`, { body: { ...b, acks: [{ pageKey: PK, sha: sha('a'), x: 1 }] } })).statusCode, 400);
  const off = await world({ mode: 'off' }); const o = await off.call('adm', 'POST', `${base}:submit`, { body: b }); assert.equal(o.statusCode, 503); assert.equal(o.json.error.reason, 'FEATURE_OFF');
  assert.equal((await (await world({ noSvc: true })).call('adm', 'POST', `${base}:submit`, { body: b })).statusCode, 503);
  const h0 = await hashOf([{ pageKey: PK, curSha: w.root.sha }, { pageKey: PK2, curSha: w.root2.sha }]);
  const nc = await w.call('adm', 'POST', `${base}:submit`, { body: { expectRefineHash: h0, acks: [] } }); assert.equal(nc.statusCode, 409); assert.equal(nc.json.error.details.reason, 'no-changes');
  const stale = await w.call('adm', 'POST', `${base}:submit`, { body: b }); assert.equal(stale.statusCode, 409); assert.equal(stale.json.error.details.reason, 'state-moved');
  const edited = await imp(w, PAGE('edited'), w.root.sha); const h1 = await hashOf([{ pageKey: PK, curSha: edited.json.sha }, { pageKey: PK2, curSha: w.root2.sha }]);
  const un = await w.call('adm', 'POST', `${base}:submit`, { body: { expectRefineHash: h1, acks: [] } }); assert.equal(un.statusCode, 409); assert.equal(un.json.error.details.reason, 'checks-unacknowledged');
  assert.equal(w.main('DESIGN', 'V', '2'), undefined); // nothing written by the rejected calls
  const bl = await world(); const e2 = await imp(bl, PAGE('edited'), bl.root.sha); bl.db.put('main', { ...bl.meta(), build: { status: 'requested', revision: 1 } }); // the build started after the edit
  const blr = await bl.call('adm', 'POST', `${base}:submit`, { body: { expectRefineHash: await hashOf([{ pageKey: PK, curSha: e2.json.sha }, { pageKey: PK2, curSha: bl.root2.sha }]), acks: [{ pageKey: PK, sha: e2.json.sha }] } });
  assert.equal(blr.json.error.details.reason, 'build-locked');
  const sm = await world({ smRev: 2 }); const e3 = await imp(sm, PAGE('edited'), sm.root.sha);
  const smr = await sm.call('adm', 'POST', `${base}:submit`, { body: { expectRefineHash: await hashOf([{ pageKey: PK, curSha: e3.json.sha }, { pageKey: PK2, curSha: sm.root2.sha }]), acks: [{ pageKey: PK, sha: e3.json.sha }] } });
  assert.equal(smr.json.error.details.reason, 'sitemap-changed');
});

test('submit: idempotent (same key replays; same key + other body = IDEMPOTENCY_KEY_REUSED); same request with a NEW key is a quiet duplicate; a second request while pending is refused', async () => {
  const w = await world();
  const { r, hash, editedSha } = await submitted(w, { key: 'idem-submit-0000001' });
  const again = await w.call('adm', 'POST', `${base}:submit`, { key: 'idem-submit-0000001', body: { expectRefineHash: hash, acks: [{ pageKey: PK, sha: editedSha }] } });
  assert.equal(again.headers['Idempotent-Replayed'], 'true'); assert.deepEqual(again.json, r.json);
  const reuse = await w.call('adm', 'POST', `${base}:submit`, { key: 'idem-submit-0000001', body: { expectRefineHash: hash, acks: [] } }); assert.equal(reuse.json.error.code, 'IDEMPOTENCY_KEY_REUSED');
  const dup = await w.call('adm', 'POST', `${base}:submit`, { body: { expectRefineHash: hash, acks: [{ pageKey: PK, sha: editedSha }] } });
  assert.equal(dup.statusCode, 202); assert.deepEqual(Object.keys(dup.json).sort(), Object.keys(r.json).sort()); assert.equal(dup.json.kind, 'design.refine.submit'); assert.match(dup.json.statusUrl, /\/jobs\//); assert.equal(w.audits('APPROVAL#design#r2#submit').length, 1);
  const other = await w.call('dev1', 'POST', `${base}:submit`, { body: { expectRefineHash: hash, acks: [{ pageKey: PK, sha: editedSha }] } });
  assert.equal(other.statusCode, 409); assert.equal(other.json.error.details.reason, 'refine-pending');
  assert.equal(w.meta().metaRev, 1);
});

test('submit: a concurrent import between read and write (curSha moved) => 409, nothing written (version / record / ack / summary)', async () => {
  const w = await world();
  const e = await imp(w, PAGE('edited'), w.root.sha);
  const hash = await hashOf([{ pageKey: PK, curSha: e.json.sha }, { pageKey: PK2, curSha: w.root2.sha }]);
  w.db.onTx = (ops) => {
    if (!ops.some((o) => o.label === 'create:design-version')) return false;
    const k = K(A, P, 'REFINE', 'r1', 'PG', PK); const cur = w.db.tables.main.get(`${k.PK}||${k.SK}`)!; w.db.put('main', { ...cur, curSha: sha('someone-else'), cur: 2 }); return true;
  };
  const r = await w.call('adm', 'POST', `${base}:submit`, { body: { expectRefineHash: hash, acks: [{ pageKey: PK, sha: e.json.sha }] } });
  assert.equal(r.statusCode, 409, JSON.stringify(r.json));
  assert.equal(w.main('DESIGN', 'V', '2'), undefined); assert.equal(w.audits('APPROVAL#design#r2').length, 0); assert.equal(w.main('REFINE', 'r1', 'ACK', 'r2'), undefined); assert.equal(w.meta().design.refine, undefined);
});

test('approve: customer with can_approve; ONE record; double approve (new key) = quiet duplicate, still one record; summary moves, design.status / selected stay', async () => {
  const w = await world(); await submitted(w);
  const body = approveBody(w);
  const a = await w.call('cli', 'POST', `${base}:approve`, { key: 'idem-approve-000001', body }); assert.equal(a.statusCode, 200, JSON.stringify(a.json)); assert.deepEqual(a.json, { revision: 2, refineStatus: 'none' });
  const d = w.meta().design;
  assert.deepEqual([d.status, d.selected, d.revision, d.approvedRevision, d.approvalId, d.approvedBy, d.refine, d.contentHash, d.approvedVia], ['approved', 'minimal', 2, 2, 'design#r2#approve', 'cli', { status: 'none', revision: 2 }, body.contentHash, undefined]);
  const recs = w.audits('APPROVAL#design#r2#approve'); assert.equal(recs.length, 1); assert.deepEqual([recs[0]!.side, recs[0]!.versionKind, recs[0]!.variant, recs[0]!.changedPageCount], ['client', 'refine', 'minimal', 1]);
  const rep = await w.call('cli', 'POST', `${base}:approve`, { key: 'idem-approve-000001', body }); assert.equal(rep.headers['Idempotent-Replayed'], 'true');
  const dup = await w.call('cli', 'POST', `${base}:approve`, { body }); assert.equal(dup.statusCode, 200); assert.equal(dup.json.duplicate, true);
  assert.equal(w.audits('APPROVAL#design#r2#approve').length, 1); assert.equal(w.meta().metaRev, 2);
  const px = await w.call('adm', 'POST', `${base}:proxyApprove`, { body: { ...body, note: 'by phone' } }); assert.equal(px.statusCode, 409); // already approved: no second record by another route either
  assert.equal(w.audits('APPROVAL#design#r2#approve').length, 1);
  const ap = await w.call('cli', 'GET', `/projects/${P}/approvals`); assert.deepEqual(ap.json.items.map((i: any) => i.id).sort(), ['design#r2#approve', 'design#r2#submit']);
});

test('approve gates: customer without can_approve => 403, partner / staff => 403, other customer content (hash / variant / revision) => 409/400, internal-only version => 409 not-customer-visible (proxy passes), switches off => 503', async () => {
  const w = await world(); await submitted(w);
  const body = approveBody(w);
  assert.equal((await w.call('cli2', 'POST', `${base}:approve`, { body })).statusCode, 403); // no can_approve
  for (const s of ['adm', 'dev1', 'dev2']) assert.equal((await w.call(s, 'POST', `${base}:approve`, { body })).statusCode, 403, s);
  assert.equal((await w.call('cli', 'POST', `${base}:approve`, { body: { ...body, note: 'x' } })).statusCode, 400); // note is not a key of approve
  assert.equal((await w.call('cli', 'POST', `${base}:approve`, { body: { ...body, contentHash: sha('other') } })).json.error.details.reason, 'changed');
  assert.equal((await w.call('cli', 'POST', `${base}:approve`, { body: { ...body, variant: 'creative' } })).statusCode, 400);
  assert.equal((await w.call('cli', 'POST', `${base}:approve`, { body: { ...body, revision: 3 } })).json.error.details.reason, 'revision');
  assert.equal(w.audits('APPROVAL#design#r2#approve').length, 0);
  const off = await world({ mode: 'internal' }); await submitted(off);
  const b2 = approveBody(off);
  const nv = await off.call('cli', 'POST', `${base}:approve`, { body: b2 }); assert.equal(nv.statusCode, 409); assert.equal(nv.json.error.details.reason, 'not-customer-visible');
  const px = await off.call('adm', 'POST', `${base}:proxyApprove`, { body: { ...b2, note: 'customer agreed by phone' } }); assert.equal(px.statusCode, 200, JSON.stringify(px.json));
});

test('proxyApprove: admin only (internal dev, partner dev, customer => 403); note required; records approve + proxy note (side afro, approvedVia proxy)', async () => {
  const w = await world(); await submitted(w);
  const body = { ...approveBody(w), note: 'agreed on the phone' };
  for (const s of ['dev1', 'dev2', 'cli', 'cli2']) assert.equal((await w.call(s, 'POST', `${base}:proxyApprove`, { body })).statusCode, 403, s);
  assert.equal((await w.call('adm', 'POST', `${base}:proxyApprove`, { body: { ...approveBody(w) } })).statusCode, 400); // note required
  const r = await w.call('adm2', 'POST', `${base}:proxyApprove`, { body }); assert.equal(r.statusCode, 200, JSON.stringify(r.json)); // any admin (assignment not required)
  const rec = w.audits('APPROVAL#design#r2#approve'); assert.equal(rec.length, 1);
  assert.deepEqual([rec[0]!.side, rec[0]!.approvedVia, rec[0]!.proxyNote, rec[0]!.byRole, rec[0]!.versionKind], ['afro', 'proxy', 'agreed on the phone', 'admin', 'refine']);
  assert.equal(w.meta().design.approvedVia, 'proxy'); assert.equal(w.meta().design.approvedBy, 'adm2');
  assert.equal((await w.call('cli', 'POST', `${base}:approve`, { body: { revision: 2, contentHash: w.meta().design.contentHash, variant: 'minimal' } })).statusCode, 409); // the customer cannot approve it again
});

test('withdraw: admin / internal dev only; works with the switches off; summary back to none; withdraw after approve => 409; approve after withdraw => 409', async () => {
  const w = await world(); await submitted(w);
  for (const s of ['dev2', 'cli']) assert.equal((await w.call(s, 'POST', `${base}:withdraw`, { body: { revision: 2, note: 'x' } })).statusCode, 403, s);
  assert.equal((await w.call('dev1', 'POST', `${base}:withdraw`, { body: { revision: 2 } })).statusCode, 400); // note required
  assert.equal((await w.call('dev1', 'POST', `${base}:withdraw`, { body: { revision: 3, note: 'x' } })).json.error.details.reason, 'revision');
  const body = approveBody(w);
  const r = await w.call('dev1', 'POST', `${base}:withdraw`, { body: { revision: 2, note: 'wrong page' } }); assert.equal(r.statusCode, 200, JSON.stringify(r.json));
  assert.deepEqual(w.meta().design.refine, { status: 'none', revision: 2 }); assert.equal(w.meta().design.approvedRevision, 1);
  const rec = w.audits('APPROVAL#design#r2#withdraw'); assert.equal(rec.length, 1); assert.deepEqual([rec[0]!.note, rec[0]!.versionKind, rec[0]!.side], ['wrong page', 'refine', 'afro']);
  assert.equal((await w.call('cli', 'POST', `${base}:approve`, { body })).statusCode, 409); // nothing pending any more
  assert.equal(w.audits('APPROVAL#design#r2#approve').length, 0);
  const w2 = await world(); await submitted(w2);
  assert.equal((await w2.call('cli', 'POST', `${base}:approve`, { body: approveBody(w2) })).statusCode, 200);
  const wa = await w2.call('adm', 'POST', `${base}:withdraw`, { body: { revision: 2, note: 'too late' } }); assert.equal(wa.statusCode, 409); assert.equal(wa.json.error.details.reason, 'state');
  assert.equal(w2.audits('APPROVAL#design#r2#withdraw').length, 0);
  // the switches turned off after the request: withdraw still passes (P-21), approve is refused with 503
  const w3 = await world(); await submitted(w3);
  const wb = await world({ mode: 'off' }); wb.db.tables.main = w3.db.tables.main; wb.db.tables.audit = w3.db.tables.audit; wb.db.tables.formAccess = w3.db.tables.formAccess;
  assert.equal((await wb.call('cli', 'POST', `${base}:approve`, { body: approveBody(w3) })).statusCode, 503);
  assert.equal((await wb.call('adm', 'POST', `${base}:withdraw`, { body: { revision: 2, note: 'off' } })).statusCode, 200);
});

test('approve: a stale META (another stage moved between read and write) => 409 and nothing written; build is gated while a refine is pending (P-17)', async () => {
  const w = await world(); await submitted(w);
  w.db.onTx = (ops) => { if (!ops.some((o) => o.label === 'state:design')) return false; const m = w.meta(); w.db.put('main', { ...m, metaRev: (m.metaRev ?? 0) + 1 }); return true; };
  const r = await w.call('cli', 'POST', `${base}:approve`, { body: approveBody(w) }); assert.equal(r.statusCode, 409, JSON.stringify(r.json));
  assert.equal(w.audits('APPROVAL#design#r2#approve').length, 0); assert.equal(w.meta().design.refine.status, 'requested');
  assert.equal((await w.call('adm', 'POST', `/projects/${P}/build:declare`, { body: { stagingUrl: 'https://s.example.com' } })).statusCode >= 400, true);
});
