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
function world(meta: Record<string, unknown> = {}, svc: Record<string, unknown> = {}) {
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
  const deps: AppDeps = { now: () => NOWV, log: (id) => createLogger((l) => lines.push(l), { requestId: id }), ports: { tenant: () => db, global: () => db }, counter: new Counter(), handlers: HANDLERS, services: svc as never };
  const call = (sub: string, method: string, path: string, o: { body?: unknown; key?: string; ifMatch?: number } = {}) => {
    const headers: Record<string, string> = { 'idempotency-key': o.key ?? `key-${String(++n).padStart(16, '0')}` };
    if (['cli', 'nov', 'cli2'].includes(sub)) headers['x-active-org'] = A;
    if (o.ifMatch !== undefined) headers['if-match-version'] = String(o.ifMatch);
    const ev: HttpEvent = { requestContext: { http: { method, sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub, email: `${sub}@x.com`, email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: '/v1' + path.split('?')[0], ...(path.includes('?') ? { queryStringParameters: Object.fromEntries(new URLSearchParams(path.split('?')[1])) } : {}), headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  const meta0 = () => db.tables.main.get(`${META(A, P).PK}||META`) as Record<string, any>;
  return { db, call, meta0 };
}

import { configureStudioRuntime, resetStudioRuntime } from '../src/jobs/studio/runtime.ts';
import { studioKeys } from '../src/jobs/studio/model.ts';
const base = `/projects/${P}`;
const SHA1 = 'b'.repeat(64), SHA2 = 'c'.repeat(64);
const pinBody = (o: Record<string, unknown> = {}) => ({ ctx: 'r1', pageKey: 'a-top', variant: 'minimal', device: 'pc1280', x: 0.5, y: 100, text: 'move this', requestId: 'req-id-0000000001', ...o });
const rw = () => world({ requirements: { status: 'approved', revision: 1 }, design: { status: 'requested', revision: 1, contentHash: HASH } });
function pinWorld() {
  const w = rw();
  w.db.put('main', { ...K(A, P, 'DESIGN', 'V', '1'), revision: 1, contentHash: HASH, customerVisible: true, ver: 1, schema_version: 1, pages: [{ pageKey: 'a-top', html: { minimal: { sha: SHA1 } } }] });
  return w;
}
const pinItem = (w: ReturnType<typeof world>, id: string) => w.db.tables.main.get(`T#org-a#P#p1||PIN#${id}`) as Record<string, any> | undefined;

test('amend-6 pins: create stores seq/htmlSha (server sha, expectHtmlSha mismatch 409); list hides authorUid/revs from customers and work pins', async () => {
  const w = pinWorld();
  const bad = await w.call('dev1', 'POST', `${base}/pins`, { body: pinBody({ expectHtmlSha: SHA2 }) }); assert.equal(bad.statusCode, 409);
  const s = await w.call('dev1', 'POST', `${base}/pins`, { body: pinBody({ expectHtmlSha: SHA1 }) }); assert.equal(s.statusCode, 201);
  assert.equal(pinItem(w, s.json.pinId)!.htmlSha, SHA1); assert.equal(pinItem(w, s.json.pinId)!.seq, 1);
  const c = await w.call('cli', 'POST', `${base}/pins`, { body: pinBody({ requestId: 'req-id-0000000002' }) }); assert.equal(c.statusCode, 201);
  await w.call('dev1', 'POST', `${base}/pins`, { body: pinBody({ requestId: 'req-id-0000000003', ctx: 'work' }) });
  const staff = await w.call('dev1', 'GET', `${base}/pins`); assert.equal(staff.json.items.length, 3); assert.ok(staff.json.items.every((x: any) => x.seq === 1 && 'authorUid' in x));
  const cust = await w.call('cli', 'GET', `${base}/pins`); assert.equal(cust.statusCode, 200); assert.equal(cust.json.items.length, 2); // no work pin
  const other = cust.json.items.find((x: any) => x.pinId === s.json.pinId); assert.equal(other.authorUid, undefined);
  assert.equal(cust.json.items.find((x: any) => x.pinId === c.json.pinId).authorUid, 'cli');
  assert.equal((await w.call('nov', 'GET', `${base}/pins`)).statusCode, 200);
});

test('amend-6 pins: edit / resolve / reopen / delete authz matrix, seq conflict, counters', async () => {
  const w = pinWorld();
  const mk = async (sub: string, rid: string, ctx = 'r1') => (await w.call(sub, 'POST', `${base}/pins`, { body: pinBody({ requestId: rid, ctx }) })).json.pinId as string;
  const cp = await mk('cli', 'req-id-0000000001'), sp = await mk('dev1', 'req-id-0000000002'), wk = await mk('dev1', 'req-id-0000000003', 'work');
  const pinUrl = (id: string, tail = '') => `${base}/pins/${id}${tail}`;
  // validation / unknown
  assert.equal((await w.call('dev1', 'PATCH', pinUrl(sp), { body: { text: 'x', ctx: 'r1' }, ifMatch: 1 })).statusCode, 400);
  assert.equal((await w.call('dev1', 'PATCH', pinUrl(sp), { body: { text: '' }, ifMatch: 1 })).statusCode, 400);
  assert.equal((await w.call('dev1', 'POST', pinUrl('f'.repeat(32), ':resolve'), { body: { baseSeq: 1 } })).statusCode, 404);
  assert.equal((await w.call('dev1', 'POST', pinUrl(sp, ':resolve'), { body: {} })).statusCode, 400);
  // partner / no-chat customer / other customer: denied
  assert.equal((await w.call('dev2', 'POST', pinUrl(sp, ':resolve'), { body: { baseSeq: 1 } })).statusCode, 403);
  assert.equal((await w.call('nov', 'POST', pinUrl(cp, ':resolve'), { body: { baseSeq: 1 } })).statusCode, 403);
  // customer: own pin only, never staff's, never work
  assert.equal((await w.call('cli', 'PATCH', pinUrl(sp), { body: { text: 'hack' }, ifMatch: 1 })).statusCode, 403);
  assert.equal((await w.call('cli', 'POST', pinUrl(wk, ':resolve'), { body: { baseSeq: 1 } })).statusCode, 403);
  // edit: own only (dev1 cannot edit the customer's); seq conflict; keeps old text in revs
  assert.equal((await w.call('dev1', 'PATCH', pinUrl(cp), { body: { text: 'staff edit' }, ifMatch: 1 })).statusCode, 403);
  assert.equal((await w.call('cli', 'PATCH', pinUrl(cp), { body: { text: 'new text' }, ifMatch: 5 })).statusCode, 409);
  const ed = await w.call('cli', 'PATCH', pinUrl(cp), { body: { text: 'new text' }, ifMatch: 1 }); assert.equal(ed.statusCode, 200); assert.equal(ed.json.seq, 2);
  assert.equal(pinItem(w, cp)!.text, 'new text'); assert.equal(pinItem(w, cp)!.revs[0].text, 'move this');
  const custList = await w.call('cli', 'GET', `${base}/pins`); assert.equal(custList.json.items.find((x: any) => x.pinId === cp).revs, undefined);
  assert.ok((await w.call('adm', 'GET', `${base}/pins`)).json.items.find((x: any) => x.pinId === cp).revs); // internal staff see the old texts
  // resolve / reopen: stale seq 409; wrong state 409
  assert.equal((await w.call('dev1', 'POST', pinUrl(cp, ':reopen'), { body: { baseSeq: 2 } })).statusCode, 409); // not resolved
  assert.equal((await w.call('dev1', 'POST', pinUrl(cp, ':resolve'), { body: { baseSeq: 1 } })).statusCode, 409); // stale
  assert.equal((await w.call('dev1', 'POST', pinUrl(cp, ':resolve'), { body: { baseSeq: 2 } })).statusCode, 200); // staff may resolve a customer pin
  assert.equal(pinItem(w, cp)!.status, 'resolved');
  assert.equal((await w.call('cli', 'DELETE', `${pinUrl(cp)}?baseSeq=3`)).statusCode, 409); // customer cannot delete a resolved pin (not-open)
  assert.equal((await w.call('cli', 'POST', pinUrl(cp, ':reopen'), { body: { baseSeq: 3 } })).statusCode, 200);
  // delete: customer own open pin ok; internal DEV only own; admin any; counters
  assert.equal((await w.call('adm', 'DELETE', `${pinUrl(cp)}?baseSeq=3`)).statusCode, 409); // stale seq (now 4)
  assert.equal((await w.call('cli', 'DELETE', `${pinUrl(cp)}?baseSeq=x`)).statusCode, 400);
  assert.equal((await w.call('cli', 'DELETE', `${pinUrl(cp)}?baseSeq=4`)).statusCode, 200); assert.equal(pinItem(w, cp), undefined);
  const before = w.db.tables.main.get('T#org-a#P#p1||PINMETA')!.total; assert.equal(before, 2);
  const other = await mk('adm', 'req-id-0000000004');
  assert.equal((await w.call('dev1', 'DELETE', `${pinUrl(other)}?baseSeq=1`)).statusCode, 403); // internal DEV: own pins only
  assert.equal((await w.call('adm', 'DELETE', `${pinUrl(other)}?baseSeq=1`)).statusCode, 200);
  assert.equal(w.db.tables.main.get('T#org-a#P#p1||PINMETA')!.total, 2);
  // idempotent replay of the same key
  const r1 = await w.call('dev1', 'POST', pinUrl(sp, ':resolve'), { body: { baseSeq: 1 }, key: 'pin-resolve-key-0001' }); const r2 = await w.call('dev1', 'POST', pinUrl(sp, ':resolve'), { body: { baseSeq: 1 }, key: 'pin-resolve-key-0001' });
  assert.equal(r1.statusCode, 200); assert.equal(r2.headers['Idempotent-Replayed'], 'true');
});

test('amend-6 pins: version states (approved / old version) allow only resolve / reopen for staff; rebuilt work page is old-version', async () => {
  const w = pinWorld();
  const sp = (await w.call('dev1', 'POST', `${base}/pins`, { body: pinBody() })).json.pinId as string;
  const wk = (await w.call('dev1', 'POST', `${base}/pins`, { body: pinBody({ requestId: 'req-id-0000000002', ctx: 'work', expectHtmlSha: undefined }) })).json.pinId as string;
  w.db.put('main', { ...w.db.tables.main.get(`T#org-a#P#p1||PIN#${wk}`)!, htmlSha: SHA1 } as never);
  w.db.put('main', { ...K(A, P, 'STUDIO', 'PG', 'a-top'), variants: { minimal: { curSha: SHA2 } }, schema_version: 1 });
  assert.equal((await w.call('dev1', 'PATCH', `${base}/pins/${wk}`, { body: { text: 'x' }, ifMatch: 1 })).statusCode, 409); // old-version
  assert.equal((await w.call('dev1', 'POST', `${base}/pins/${wk}:resolve`, { body: { baseSeq: 1 } })).statusCode, 200);
  w.db.put('main', { ...w.meta0(), design: { status: 'approved', revision: 1, approvedRevision: 1, contentHash: HASH } } as never);
  assert.equal((await w.call('dev1', 'PATCH', `${base}/pins/${sp}`, { body: { text: 'x' }, ifMatch: 1 })).statusCode, 409);
  assert.equal((await w.call('dev1', 'POST', `${base}/pins/${sp}:resolve`, { body: { baseSeq: 1 } })).statusCode, 200);
});

test('amend-6 studio variant / image reads: staff only (customer 403, partner dev ok), tenant-scoped key, 404 unknown', async () => {
  const w = world();
  const presigned: string[] = [];
  const store = { presignGet: async (k: string) => { presigned.push(k); return `https://s3.example/${k}?sig=1`; } } as never;
  configureStudioRuntime({ mode: 'on', objects: () => store });
  try {
    const html = `t/${A}/p/${P}/studio/pages/a-top/html/minimal-g1-${SHA1}.html`;
    w.db.put('main', { ...studioKeys.page(A, P, 'a-top'), variants: { minimal: { cur: 'a', curGen: 1, curSha: SHA1 } }, schema_version: 1 });
    w.db.put('main', { ...studioKeys.slot(A, P, 'a-top', 'minimal', 'a'), htmlS3Key: html, htmlSha256: SHA1, bytes: 10, checkStatus: 'ok', schema_version: 1 });
    w.db.put('main', { ...studioKeys.image(A, P, 'a-top', SHA2), mime: 'image/webp', w: 1, h: 1, bytes: 5, role: 'photo', schema_version: 1 });
    const v = await w.call('dev2', 'GET', `${base}/studio-ai/pages/a-top/variants/minimal`); assert.equal(v.statusCode, 200); assert.equal(v.json.sha, SHA1); assert.match(v.json.url, /sig=1/); assert.equal(presigned[0], html);
    assert.equal(v.json.htmlS3Key, undefined);
    assert.equal((await w.call('cli', 'GET', `${base}/studio-ai/pages/a-top/variants/minimal`)).statusCode, 403);
    assert.equal((await w.call('adm', 'GET', `${base}/studio-ai/pages/a-top/variants/premium`)).statusCode, 404);
    assert.equal((await w.call('adm', 'GET', `${base}/studio-ai/pages/a-top/variants/evil`)).statusCode, 404);
    const im = await w.call('dev1', 'GET', `${base}/studio-ai/pages/a-top/images/${SHA2}`); assert.equal(im.statusCode, 200); assert.equal(presigned[1], `t/${A}/p/${P}/studio/pages/a-top/img/${SHA2}.webp`);
    assert.equal((await w.call('cli', 'GET', `${base}/studio-ai/pages/a-top/images/${SHA2}`)).statusCode, 403);
    assert.equal((await w.call('adm', 'GET', `${base}/studio-ai/pages/a-top/images/${SHA1}`)).statusCode, 404);
  } finally { resetStudioRuntime(); }
});

import { presentKeys, presentRunIdFor } from '../src/jobs/present/model.ts';
import { configurePresentRuntime, resetPresentRuntime } from '../src/jobs/present/runtime.ts';
test('amend-6 present usage + photo read: admin only, owner only, tenant key', async () => {
  const w = world({}, { afroOrgId: A });
  const signed: string[] = [];
  configurePresentRuntime({ mode: 'on', objects: () => ({ presignGet: async (k: string) => { signed.push(k); return `https://s3.example/x?k=1`; } }) as never });
  try {
    const runId = presentRunIdFor('adm', 'req-0000000001');
    const key = `t/${A}/present/${runId}/photo-0-${'a'.repeat(16)}.webp`;
    w.db.put('main', { ...presentKeys.run(A, runId), by: 'adm', state: 'hearing', photos: [{ slot: 0, kind: 'photo', usage: 'u', mime: 'image/webp', bytes: 9, sha256: 'a'.repeat(64), s3Key: key }], ver: 1, schema_version: 1 });
    w.db.put('main', { ...presentKeys.usage(A, '202612'), runs: 4, byDay: { '25': 4 }, ver: 1, schema_version: 1 });
    const u = await w.call('adm', 'GET', '/present/usage?month=202612'); assert.equal(u.statusCode, 200); assert.deepEqual(u.json, { month: '202612', runs: 4, byDay: { '25': 4 } });
    assert.equal((await w.call('adm', 'GET', '/present/usage?month=2026-12')).statusCode, 400);
    assert.equal((await w.call('adm', 'GET', '/present/usage?month=202601')).json.runs, 0);
    assert.equal((await w.call('dev1', 'GET', '/present/usage?month=202612')).statusCode, 403);
    assert.equal((await w.call('cli', 'GET', '/present/usage')).statusCode, 403);
    const ph = await w.call('adm', 'GET', `/present/runs/${runId}/photos/0`); assert.equal(ph.statusCode, 200); assert.equal(signed[0], key); assert.equal(ph.json.expiresInSec, 120);
    assert.equal((await w.call('adm', 'GET', `/present/runs/${runId}/photos/1`)).statusCode, 404);
    assert.equal((await w.call('dev1', 'GET', `/present/runs/${runId}/photos/0`)).statusCode, 403);
    w.db.put('main', { ...w.db.tables.main.get(`${presentKeys.run(A, runId).PK}||META`)!, by: 'other' } as never);
    assert.equal((await w.call('adm', 'GET', `/present/runs/${runId}/photos/0`)).statusCode, 404); // another admin's run is absent
  } finally { resetPresentRuntime(); }
});
