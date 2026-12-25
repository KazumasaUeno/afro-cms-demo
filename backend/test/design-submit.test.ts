// projects.design.submit (in-house template design review request). Parity: afro-cms-demo functions/src/design/submit.ts @ origin/main.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleHttp } from '../src/api/common/pipeline.ts';
import type { AppDeps, HttpEvent } from '../src/api/common/pipeline.ts';
import { HANDLERS } from '../src/api/handlers.ts';
import { FakeDb } from './helpers/fakeDb.ts';
import { G, T } from '../src/api/common/model.ts';
import type { CounterItem, CounterStore } from '../src/api/identity/auth/lockStore.ts';
import { createLogger } from '../src/platform/redact.ts';
import { K, META, sha256, stable } from '../src/api/project/common.ts';

const A = 'org-a', P = 'p1';
const NOW = Date.parse('2026-12-25T00:00:00Z');
const lines: string[] = [];
const PAGES: any[] = [{ id: 'a-home', label: 'トップ', path: '/', kind: 'home' }, { id: 'a-about', data: { label: '会社案内', path: '/about', kind: 'section', reason: '信頼' } }, { id: 'a-contact', label: 'お問い合わせ', path: '/contact', kind: 'cta' }];
const SMHASH = sha256(stable(PAGES));
const OKANS = { 'q-design-dislike': '写真が暗くて読みにくい', 'q-image': '誠実で相談しやすい', 'q-design-ref': '大きい写真の見せ方', 'q-design-sp': 'メニューが押しにくい' };
const U = (sub: string, role: string, extra: Record<string, unknown> = {}) => ({ ...G.user(sub), sub, email: `${sub}@x.com`, name: sub, role, status: 'active', ver: 1, schema_version: 1, ...extra });
class Counter implements CounterStore {
  m = new Map<string, CounterItem>();
  async get(id: string) { return this.m.get(id) ?? null; }
  async put(i: CounterItem, v: number | null) { const c = this.m.get(i.PK); if ((v === null) !== (c === undefined) || (c && c.ver !== v)) return false; this.m.set(i.PK, i); return true; }
}
function world(o: { mode?: 'off' | 'internal' | 'on'; design?: Record<string, unknown>; answers?: Record<string, string> | null; reqApproved?: boolean; smHash?: string; job?: boolean; internal?: Record<string, unknown> } = {}) {
  const db = new FakeDb(); let n = 0;
  for (const [s, r, x] of [['adm', 'admin', {}], ['dev1', 'developer', { affiliation: 'internal' }], ['dev2', 'developer', { affiliation: 'partner' }], ['cli', 'client', {}]] as const) db.put('main', U(s, r, x));
  db.put('main', { ...G.org(A), name: 'A', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...T.member(A, 'cli'), orgRole: 'member', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', { ...G.projMap(P), orgId: A, state: 'active', schema_version: 1 });
  db.put('main', {
    ...T.project(A, P), archived: false, ver: 1, schema_version: 1, metaRev: 0, clientName: '月乃商店', siteName: '月乃コーヒー', siteUrl: 'https://tsukino.example', industry: '飲食', accent: '#336699',
    requirements: { status: o.reqApproved === false ? 'draft' : 'approved', revision: 1, approvedRevision: 1 }, sitemap: { status: 'approved', revision: 1, approvedRevision: 1, contentHash: o.smHash ?? SMHASH },
    ...(o.design !== undefined ? { design: o.design as any } : {}),
  });
  db.put('audit', { PK: `T#${A}#P#${P}`, SK: 'APPROVAL#requirements#r1#approve', kind: 'requirements', action: 'approve', revision: 1, answers: { 'q-strength': '焙煎したてを届ける。', 'q-target': '近所の方', 'q-cv': '来店予約' }, actorUid: 'cli' });
  db.put('main', { ...K(A, P, 'SITEMAP', 'V', '1'), revision: 1, contentHash: SMHASH, pages: PAGES, ver: 1, schema_version: 1 });
  if (o.answers !== null) db.put('main', { ...K(A, P, 'DESIGN', 'ANSWERS'), answers: o.answers ?? OKANS, ver: 3, schema_version: 1 });
  if (o.internal) db.put('main', { ...K(A, P, 'DESIGN', 'INTERNAL'), ver: 1, schema_version: 1, ...o.internal });
  if (o.job) db.put('main', { ...K(A, P, 'AIDRAFT', 'designCopy'), job: { state: 'running', leaseUntil: new Date(NOW + 60_000).toISOString() }, ver: 1, schema_version: 1 });
  for (const d of ['dev1', 'dev2']) db.put('main', { ...T.projectMember(A, P, d), memberRole: 'developer', flags: {}, ver: 1, schema_version: 1 });
  db.put('main', { ...T.projectMember(A, P, 'cli'), memberRole: 'client', flags: { can_view: true, can_approve: true }, ver: 1, schema_version: 1 });
  const services = o.mode ? { refine: { objects: () => ({}) as never, flags: () => ({ htmlIo: o.mode!, studioMode: o.mode! }) } } : {};
  const deps: AppDeps = { now: () => NOW, log: (id) => createLogger((l) => lines.push(l), { requestId: id }), ports: { tenant: () => db, global: () => db }, counter: new Counter(), handlers: HANDLERS, services };
  const call = (sub: string, body: unknown, key?: string, action = 'submit') => {
    const headers: Record<string, string> = { 'idempotency-key': key ?? `key-${String(++n).padStart(16, '0')}` };
    if (sub === 'cli') headers['x-active-org'] = A;
    const ev: HttpEvent = { requestContext: { http: { method: 'POST', sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub, email: `${sub}@x.com`, email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: `/v1/projects/${P}/design:${action}`, headers, body: JSON.stringify(body) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  const get = (t: 'main' | 'audit', pk: string, sk: string) => db.tables[t].get(`${pk}||${sk}`) as Record<string, any> | undefined;
  const meta = () => get('main', META(A, P).PK, 'META')!;
  const ver = (r: number) => get('main', K(A, P, 'DESIGN', 'V', String(r)).PK, K(A, P, 'DESIGN', 'V', String(r)).SK);
  const rec = (r: number) => get('audit', `T#${A}#P#${P}`, `APPROVAL#design#r${r}#submit`);
  return { db, call, meta, ver, rec };
}
const B = { expectRevision: 0, baseAnswersSeq: 3, copy: 'rule' };
const reason = (r: { json: Record<string, any> }) => r.json.error?.details?.reason;

test('submit: version + record + summary in one Tx; hash agrees; approval marks kept; then admin proxyApprove works on it', async () => {
  const w = world();
  const r = await w.call('adm', B); assert.equal(r.statusCode, 200, JSON.stringify(r.json));
  assert.equal(r.json.revision, 1); assert.match(r.json.contentHash, /^[0-9a-f]{64}$/);
  const v = w.ver(1)!; assert.deepEqual([v.revision, v.copySource, v.offered, v.source, v.submittedBy, v.contentHash, v.basis.answersSeq, v.basis.reqRevision, v.basis.sitemapRevision], [1, 'rule', ['minimal', 'creative', 'premium'], undefined, 'adm', r.json.contentHash, 3, 1, 1]);
  assert.equal(v.variants.minimal.ctx.siteName, '月乃コーヒー');
  const d = w.meta().design; assert.deepEqual([d.status, d.revision, d.contentHash, d.sitemapRevision, w.meta().metaRev], ['requested', 1, r.json.contentHash, 1, 1]);
  const rc = w.rec(1)!; assert.deepEqual([rc.kind, rc.action, rc.contentHash, rc.copySource, rc.actorUid, rc.side], ['design', 'submit', r.json.contentHash, 'rule', 'adm', 'afro']);
  const ap = await w.call('adm', { revision: 1, contentHash: r.json.contentHash, variant: 'minimal', note: 'by phone' }, undefined, 'proxyApprove'); assert.equal(ap.statusCode, 200, JSON.stringify(ap.json));
});
test('submit: deterministic (same inputs => same contentHash); dev1 internal allowed, partner dev / client denied', async () => {
  const a = await world().call('adm', B), b = await world().call('dev1', B);
  assert.equal(a.json.contentHash, b.json.contentHash);
  const w = world();
  assert.equal((await w.call('dev2', B)).statusCode, 403); assert.equal((await w.call('cli', B)).statusCode, 403);
  assert.equal(w.ver(1), undefined); assert.equal(w.meta().metaRev, 0);
});
test('submit: replay with the same key = same response; new key after success = quiet duplicate (no second write, WARN logged); other actor => 409', async () => {
  const w = world(); lines.length = 0;
  const r = await w.call('adm', B, 'idem-design-000001');
  const again = await w.call('adm', B, 'idem-design-000001'); assert.equal(again.headers['Idempotent-Replayed'], 'true'); assert.deepEqual(again.json, r.json);
  const dup = await w.call('adm', B); assert.equal(dup.statusCode, 200); assert.deepEqual(dup.json, r.json); assert.equal(w.meta().metaRev, 1);
  assert.ok(lines.some((l) => l.includes('design.submit.duplicate')));
  assert.equal((await w.call('dev1', B)).statusCode, 409);
});
test('submit: gates (each => 409 with a reason, nothing written)', async () => {
  const cases: [string, ReturnType<typeof world>, Record<string, unknown>?][] = [
    ['req-not-approved', world({ reqApproved: false })], ['sitemap-not-approved', world({ smHash: 'f'.repeat(64) })], ['job-running', world({ job: true })],
    ['state-moved', world(), { ...B, baseAnswersSeq: 2 }], ['state-moved', world(), { ...B, expectRevision: 1 }], ['answers-missing', world({ answers: { 'q-image': 'x' } })], ['answers-missing', world({ answers: null }), { ...B, baseAnswersSeq: 0 }],
    ['state', world({ design: { status: 'approved', revision: 1, approvedRevision: 1 } }), { ...B, expectRevision: 1 }], ['revision-limit', world({ design: { status: 'draft', revision: 50 } }), { ...B, expectRevision: 50 }],
    ['ai-copy-stale', world(), { ...B, copy: 'ai' }], ['legacy-flow', world({ mode: 'on' })],
  ];
  for (const [why, w, b] of cases) { const r = await w.call('adm', b ?? B); assert.equal(r.statusCode, 409, `${why}: ${JSON.stringify(r.json)}`); assert.equal(reason(r), why); assert.equal(w.ver(1), undefined); assert.equal(w.rec(1), undefined); assert.equal(w.meta().metaRev, 0); }
  const miss = await world({ answers: { 'q-image': 'x' } }).call('adm', B); assert.equal(miss.json.error.details.count, 3);
  const off = world({ mode: 'internal' }); assert.equal((await off.call('adm', B)).statusCode, 200); // only 'on' blocks the legacy path
});
test('submit: archived => 409; bad bodies => 400 (unknown key, missing key, bad copy, non-integer)', async () => {
  const w = world(); const m = w.meta(); w.db.put('main', { ...m, archived: true });
  const ar = await w.call('adm', B); assert.ok(ar.statusCode >= 400, String(ar.statusCode)); assert.equal(w.ver(1), undefined); assert.equal(w.rec(1), undefined);
  const v = world();
  for (const b of [{ ...B, x: 1 }, { expectRevision: 0, copy: 'rule' }, { ...B, copy: 'x' }, { ...B, expectRevision: 1.5 }, { ...B, baseAnswersSeq: -1 }]) assert.equal((await v.call('adm', b)).statusCode, 400, JSON.stringify(b));
});
test('submit: copy ai uses INTERNAL.aiCopy only when its basis equals the current one; basis carries aiRequestId / promptVersion; resubmit after withdraw uses revision 2', async () => {
  const basis = { sitemapRevision: 1, sitemapContentHash: SMHASH, reqRevision: 1, answersSeq: 3 };
  const top = { eyebrow: 'e', headline: ['a'], sub: 's', cta: 'c', cta2: 'c2', display: ['A', 'B', 'C'], strip: 'st', highlights: [], itemNotes: [] };
  const aiCopy = { minimal: { top, page: null }, creative: { top, page: null }, premium: { top, page: null } };
  const stale = world({ internal: { aiCopy, basis: { ...basis, answersSeq: 2 } } });
  assert.equal(reason(await stale.call('adm', { ...B, copy: 'ai' })), 'ai-copy-stale');
  const w = world({ internal: { aiCopy, basis, aiRequestId: 'req-1', promptVersion: 'p@1' } });
  const r = await w.call('adm', { ...B, copy: 'ai' }); assert.equal(r.statusCode, 200, JSON.stringify(r.json));
  assert.deepEqual([w.ver(1)!.copySource, w.ver(1)!.basis.aiRequestId, w.ver(1)!.basis.promptVersion], ['ai', 'req-1', 'p@1']);
  assert.notEqual(r.json.contentHash, (await world().call('adm', B)).json.contentHash);
  // withdraw -> draft; the next request is r2 (record and version never reused)
  const wd = await w.call('adm', { revision: 1, note: 'again' }, undefined, 'withdraw'); assert.equal(wd.statusCode, 200, JSON.stringify(wd.json));
  const r2 = await w.call('adm', { expectRevision: 1, baseAnswersSeq: 3, copy: 'rule' }); assert.equal(r2.statusCode, 200, JSON.stringify(r2.json)); assert.equal(r2.json.revision, 2); assert.equal(w.ver(2)!.copySource, 'rule'); assert.ok(w.ver(1));
});
test('submit: concurrent twins (two keys) => one version, one record (loser is a quiet duplicate or 409, never a second write)', async () => {
  const w = world();
  const rs = await Promise.all([w.call('adm', B), w.call('adm', B)]);
  assert.equal(w.db.tables.audit.size - 1, 1); assert.ok(w.ver(1)); assert.equal(w.ver(2), undefined); assert.equal(w.meta().metaRev, 1);
  for (const r of rs) assert.ok([200, 409].includes(r.statusCode));
});
