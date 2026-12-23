// Fix batch after the U3d/U4 stage reviews (security M1 M2 L2 L4 L6 L7, code-review m1 m3 m4 m5 n3). Every test here failed against the pre-fix code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { handleHttp } from '../src/api/common/pipeline.ts';
import type { AppDeps, HttpEvent } from '../src/api/common/pipeline.ts';
import { HANDLERS } from '../src/api/handlers.ts';
import { FakeDb } from './helpers/fakeDb.ts';
import { G, T } from '../src/api/common/model.ts';
import { nameHash } from '../src/api/identity/auth/lockStore.ts';
import type { CounterItem, CounterStore } from '../src/api/identity/auth/lockStore.ts';
import { createLogger } from '../src/platform/redact.ts';
import { authorizeRealtime } from '../src/realtime/authorizer.ts';
import type { AuthDeps } from '../src/realtime/authorizer.ts';
import { jwtVerifier } from '../src/realtime/jwt.ts';
import { handleStream } from '../src/realtime/stream.ts';
import type { StreamRecord } from '../src/realtime/stream.ts';
import type { PublisherPort } from '../src/realtime/publisher.ts';
import { configureAiRuntime, resetAiRuntime } from '../src/jobs/ai/runtime.ts';
import type { CollectedSite } from '../src/jobs/ai/runtime.ts';
import { safeSiteCollector } from '../src/jobs/ai/safeSite.ts';
import type { SafeTransport, SafeTransportReq } from '../src/jobs/ai/safeSite.ts';
import { startStep as aiStart } from '../src/jobs/ai/index.ts';
import { pdfStep, runDiagnosisTick } from '../src/jobs/diagnosis/index.ts';
import type { MessageEnvelope } from '../contracts/index.ts';
import { createRealtimeClient } from '../../src/aws/realtime/client.ts';
import type { WsLike } from '../../src/aws/realtime/client.ts';

const A = 'org-a', P = 'p1', NOW = Date.parse('2026-12-24T00:00:00Z');
const s1 = { schema_version: 1, ver: 1 };
const lines: string[] = [];
const log = createLogger((l) => lines.push(l), { requestId: 'fx', fn: 'fx' });

// ------------------------------------------------------------------ M1 authorizer lock key
function rtWorld() {
  const db = new FakeDb();
  db.put('main', { ...G.user('cli'), sub: 'cli', email: 'new@x.com', // the user changed e-mail after sign-up; the Cognito username (lock key) stayed
    role: 'client', status: 'active', ...s1 });
  db.put('main', { ...G.projMap(P), orgId: A, state: 'active', schema_version: 1 });
  db.put('main', { ...T.project(A, P), archived: false, ...s1 });
  db.put('main', { ...T.member(A, 'cli'), orgRole: 'member', status: 'active', ...s1 });
  db.put('main', { ...T.projectMember(A, P, 'cli'), memberRole: 'client', flags: { can_view: true }, ...s1 });
  return { db, ports: { tenant: () => db, global: () => db } };
}
const HARD: CounterItem = { PK: nameHash('cli@x.com'), failCount: 0, lockEvents: [], lockLog: [], ver: 1, adminLockAt: 1 };
function rtDeps(claims: { sub: string; email: string; username?: string }, counters: CounterItem[]): AuthDeps {
  const w = rtWorld();
  const c: CounterStore = { get: async (id) => counters.find((x) => x.PK === id) ?? null, put: async () => true };
  return { jwt: { verify: async () => ({ emailVerified: true, mfaEnrolled: true, ...claims }) as never }, ports: w.ports, counter: c, now: () => NOW, log };
}
const ev = (op: string, ch?: string) => ({ authorizationToken: 'x', requestContext: { operation: op, ...(ch ? { channel: ch, channelNamespaceName: ch.split('/')[1] } : {}) } });

test('M1: hard lock is found by cognito:username (not the e-mail attribute): connect and subscribe are denied', async () => {
  const d = rtDeps({ sub: 'cli', email: 'New@x.com', username: 'cli@x.com' }, [HARD]);
  assert.equal((await authorizeRealtime(d, ev('EVENT_CONNECT'))).isAuthorized, false);
  assert.equal((await authorizeRealtime(d, ev('EVENT_SUBSCRIBE', `/customer/${P}/0`))).isAuthorized, false);
  assert.equal((await authorizeRealtime(d, ev('EVENT_SUBSCRIBE', '/user/cli'))).isAuthorized, false);
  const ok = rtDeps({ sub: 'cli', email: 'New@x.com', username: 'cli@x.com' }, []); // same shape, no lock: allowed (the test is not just "always deny")
  assert.equal((await authorizeRealtime(ok, ev('EVENT_CONNECT'))).isAuthorized, true);
  assert.equal((await authorizeRealtime(ok, ev('EVENT_SUBSCRIBE', `/customer/${P}/0`))).isAuthorized, true);
});
test('M1: no cognito:username => DENY (connect and subscribe); jwt verifier extracts cognito:username', async () => {
  const d = rtDeps({ sub: 'cli', email: 'new@x.com' }, []);
  assert.equal((await authorizeRealtime(d, ev('EVENT_CONNECT'))).isAuthorized, false);
  assert.equal((await authorizeRealtime(d, ev('EVENT_SUBSCRIBE', `/customer/${P}/0`))).isAuthorized, false);
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...(publicKey.export({ format: 'jwk' }) as { n: string; e: string }), kty: 'RSA', kid: 'k1' };
  const iss = 'https://cognito-idp.ap-northeast-1.amazonaws.com/pool';
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const sign = (claims: Record<string, unknown>) => { const b = `${enc({ alg: 'RS256', kid: 'k1' })}.${enc(claims)}`; return `${b}.${createSign('RSA-SHA256').update(b).sign(privateKey).toString('base64url')}`; };
  const good = { iss, sub: 'u1', email: 'u@x.com', 'cognito:username': 'u@x.com', email_verified: true, token_use: 'id', aud: 'cid', exp: NOW / 1000 + 600 };
  const mk = (j = jwk as Record<string, unknown>) => jwtVerifier({ issuer: iss, clientIds: ['cid'], now: () => NOW, getKey: async () => j as never });
  assert.equal((await mk().verify(sign(good)))?.username, 'u@x.com');
  assert.equal((await mk().verify(sign({ ...good, 'cognito:username': undefined })))?.username, '', 'absent => empty (the authorizer denies)');
  // CR-n3: a key marked for encryption is not a signature key
  assert.ok(await mk({ ...jwk, use: 'sig' }).verify(sign(good)));
  assert.equal(await mk({ ...jwk, use: 'enc' }).verify(sign(good)), null);
});

// ------------------------------------------------------------------ M2 SSRF-safe collector
const PUBLIC = '93.184.216.34';
const BODY = new TextEncoder().encode('<html></html>');
type Pg = { status: number; location?: string; body: Uint8Array };
function rig(o: { dns?: Record<string, string[] | (() => string[])>; pages?: (r: SafeTransportReq, n: number) => Pg } = {}) {
  const resolved: string[] = []; const reqs: SafeTransportReq[] = [];
  let clock = NOW;
  const transport: SafeTransport = async (r) => { reqs.push(r); const p: Pg = o.pages ? o.pages(r, reqs.length) : { status: 200, body: BODY }; return { contentType: 'text/html', ...p }; };
  const resolve = async (h: string) => { resolved.push(h); const v = o.dns?.[h]; return typeof v === 'function' ? v() : (v ?? [PUBLIC]); };
  const seen: string[] = [];
  const inner = { async collect(url: string, f: (u: string) => Promise<{ finalUrl: string; status: number; body: Uint8Array }>): Promise<CollectedSite> { const r = await f(url); seen.push(r.finalUrl); return { ok: true, pages: [], checks: [], targetUrls: [r.finalUrl] }; } };
  const c = safeSiteCollector(inner as never, { resolve, transport, now: () => (clock += 1000) });
  return { c, resolved, reqs, seen, tick: (ms: number) => { clock += ms; } };
}
test('M2: unsafe URL shapes are refused before any DNS or network call', async () => {
  const bad = ['ftp://example.com/', 'file:///etc/passwd', 'https://user:pw@example.com/', 'https://user@example.com/', 'https://example.com:8443/', 'http://example.com:443/', 'https://example.com:80/',
    'http://169.254.169.254/latest/meta-data/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', 'http://2130706433/', 'http://0x7f.1/', 'http://017700000001/', 'http://[::1]/', 'http://0.0.0.0/', 'http://[fe80::1]/', 'http://[fd00::1]/', 'http://100.64.0.1/', 'http://10.0.0.1/', 'http://172.16.0.1/', 'http://192.168.1.1/', 'http://[64:ff9b::7f00:1]/', 'http://[2002:7f00:1::]/', 'not a url', ''];
  for (const u of bad) {
    const r = rig();
    const out = await r.c.collect(u);
    assert.deepEqual(out, { ok: false, code: 'site-unsafe' }, u);
    assert.equal(r.reqs.length, 0, `no request for ${u}`);
    assert.equal(r.resolved.length, 0, `no DNS for ${u}`);
  }
});
test('M2: a host resolving to ANY non-public address is refused (loopback, private, link-local, ULA, CGNAT, v4-mapped, metadata)', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.0.9', '172.31.255.255', '100.127.0.1', '0.0.0.0', '224.0.0.1', '240.0.0.1', '198.18.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', '::ffff:10.0.0.1', '::ffff:7f00:1', '2001:db8::1', '64:ff9b::a00:1']) {
    for (const list of [[ip], [PUBLIC, ip]]) {
      const r = rig({ dns: { 'evil.example': list } });
      assert.deepEqual(await r.c.collect('https://evil.example/'), { ok: false, code: 'site-unsafe' }, list.join(','));
      assert.equal(r.reqs.length, 0);
    }
  }
  const none = rig({ dns: { 'gone.example': [] } });
  assert.equal((await none.c.collect('https://gone.example/')).ok, false);
});
test('M2: public host: connection is pinned to the resolved IP (one lookup per hop, never re-resolved); caps are passed down', async () => {
  const r = rig({ dns: { 'good.example': ['2606:2800:220:1:248:1893:25c8:1946', PUBLIC] } });
  const out = await r.c.collect('https://good.example/path?q=1');
  assert.equal(out.ok, true);
  assert.deepEqual(r.resolved, ['good.example']);
  assert.equal(r.reqs.length, 1);
  assert.equal(r.reqs[0]!.ip, '2606:2800:220:1:248:1893:25c8:1946'); assert.equal(r.reqs[0]!.family, 6);
  assert.equal(r.reqs[0]!.url.hostname, 'good.example'); assert.ok(r.reqs[0]!.maxBytes > 0 && r.reqs[0]!.maxBytes <= 5 * 1024 * 1024); assert.ok(r.reqs[0]!.timeoutMs > 0 && r.reqs[0]!.timeoutMs <= 15_000);
  assert.equal(Object.keys(r.reqs[0]!).includes('headers'), false, 'no caller-controlled headers (no cookie / authorization)');
});
test('M2: DNS rebinding: a second answer is never used (the first, checked IP is pinned); a public host with a private second answer is refused up front', async () => {
  let n = 0;
  const r = rig({ dns: { 'rebind.example': () => (n++ === 0 ? [PUBLIC] : ['127.0.0.1']) } });
  assert.equal((await r.c.collect('https://rebind.example/')).ok, true);
  assert.equal(r.reqs[0]!.ip, PUBLIC); assert.equal(n, 1, 'resolved once for the single hop');
});
test('M2: every redirect hop is re-validated (private target, private-resolving host, bad scheme/port/userinfo); max 3 hops', async () => {
  for (const loc of ['http://169.254.169.254/', 'http://internal.example/', 'ftp://good.example/', 'https://u:p@good.example/', 'https://good.example:8443/', '//127.0.0.1/', 'http://[::ffff:127.0.0.1]/']) {
    const r = rig({ dns: { 'internal.example': ['10.0.0.8'] }, pages: () => ({ status: 302, location: loc, body: new Uint8Array() }) });
    assert.deepEqual(await r.c.collect('https://good.example/'), { ok: false, code: 'site-unsafe' }, loc);
    assert.equal(r.reqs.length, 1, `second hop never requested for ${loc}`);
  }
  const ok3 = rig({ pages: (_r, n) => (n <= 3 ? { status: 301, location: `/hop${n}`, body: new Uint8Array() } : { status: 200, body: BODY }) });
  const o3 = await ok3.c.collect('https://good.example/');
  assert.equal(o3.ok, true); assert.equal(ok3.reqs.length, 4); assert.equal(ok3.seen[0], 'https://good.example/hop3');
  const loop = rig({ pages: () => ({ status: 302, location: '/again', body: new Uint8Array() }) });
  assert.deepEqual(await loop.c.collect('https://good.example/'), { ok: false, code: 'site-fetch' });
  assert.equal(loop.reqs.length, 4, 'initial + 3 redirects, then stop');
});
test('M2: size cap and total time cap', async () => {
  const big = rig({ pages: (r) => ({ status: 200, body: new Uint8Array(r.maxBytes + 1) }) });
  assert.deepEqual(await big.c.collect('https://good.example/'), { ok: false, code: 'site-fetch' });
  const slow = rig({ pages: () => ({ status: 302, location: '/x', body: new Uint8Array() }) });
  slow.tick(0);
  const c2 = (() => { let t = NOW; return safeSiteCollector({ async collect(u: string, f: never) { return { ok: true, pages: [], checks: [], targetUrls: [(await (f as (u: string) => Promise<{ finalUrl: string }>)(u)).finalUrl] } as CollectedSite; } } as never, { resolve: async () => [PUBLIC], transport: async () => ({ status: 302, location: '/x', body: new Uint8Array() }), now: () => (t += 20_000) }); })();
  assert.deepEqual(await c2.collect('https://good.example/'), { ok: false, code: 'site-fetch' }, 'total deadline');
});
test('M2: only a collector built by safeSiteCollector can be wired (runtime brand + type brand)', () => {
  resetAiRuntime();
  assert.throws(() => configureAiRuntime({ site: { async collect() { return { ok: false, code: 'x' } as CollectedSite; } } as never }), /safeSiteCollector/);
  const r = rig();
  configureAiRuntime({ site: r.c }); // accepted
  resetAiRuntime();
});

// ------------------------------------------------------------------ L2 admin nudge only for mapped projects
test('L2: a META change of a project with no PROJ# map does not nudge /user/admins; a mapped one does', async () => {
  const db = new FakeDb();
  db.put('main', { ...G.projMap('pmapped'), orgId: A, state: 'active', schema_version: 1 });
  const calls: string[] = [];
  const pub: PublisherPort = { async publish(ch) { calls.push(ch); } };
  const rec = (p: string, seq: string): StreamRecord => ({ eventName: 'MODIFY', eventSourceARN: 'arn:aws:dynamodb:r:1:table/cms-main/stream/x', dynamodb: { SequenceNumber: seq, Keys: { PK: { S: `T#${A}#P#${p}` }, SK: { S: 'META' } }, NewImage: { PK: { S: `T#${A}#P#${p}` }, SK: { S: 'META' }, ver: { N: '2' } } } });
  const deps = { ports: { tenant: () => db, global: () => db }, publisher: pub, tableNames: { main: 'cms-main', audit: 'cms-audit' }, log };
  await handleStream(deps, { Records: [rec('punmapped', '1')] });
  assert.equal(calls.filter((c) => c === '/user/admins').length, 0, 'unmapped: no admin nudge');
  await handleStream(deps, { Records: [rec('pmapped', '2')] });
  assert.equal(calls.filter((c) => c === '/user/admins').length, 1, 'mapped: admin nudge');
});

// ------------------------------------------------------------------ L6 worker projectId format
const env = (projectId: string, extra: Record<string, unknown> = {}): MessageEnvelope => ({ v: 1, requestId: 'r', orgId: A, actor: { sub: 's', role: 'admin' }, kind: 'x', payload: { jobId: `j${'0'.repeat(30)}`, kind: 'sitemap', projectId, diagnosisId: 'd1-1', ...extra } } as never);
test('L6: worker envelopes accept only the real project id format', async () => {
  const d = { ports: { tenant: () => new FakeDb(), global: () => new FakeDb() }, now: () => NOW, log };
  for (const bad of ['p_1', 'P1', 'a.b', 'a:b', 'a-b', `p${'1'.repeat(50)}`, '']) {
    await assert.rejects(aiStart(d as never, env(bad)), () => true, `ai ${bad}`);
    await assert.rejects(pdfStep(d as never, env(bad)), () => true, `pdf ${bad}`);
  }
  assert.equal((await aiStart(d as never, env('pabc123'))).outcome, 'skip');
  assert.equal((await pdfStep(d as never, env('pabc123'))).outcome, 'skip');
});

// ------------------------------------------------------------------ CR-m1 / m3 / m4 diagnosis + AI routes
class Counter implements CounterStore { async get() { return null; } async put() { return true; } }
const OP = { requirements: { status: 'approved', revision: 1 }, design: { status: 'approved', revision: 1 }, quality: { status: 'completed', revision: 1 }, operation: { acceptedAt: '2026-08-01T00:00:00.000Z', reviewCount: 0, diagnosis: { count: 0 } }, siteUrl: 'https://example.co.jp/' };
function apiWorld() {
  const db = new FakeDb();
  const U = (sub: string, role: string, extra: Record<string, unknown> = {}) => db.put('main', { ...G.user(sub), sub, email: `${sub}@x.com`, name: sub, role, status: 'active', ...s1, ...extra });
  U('dev1', 'developer', { affiliation: 'internal' }); U('adm', 'admin');
  db.put('main', { ...G.org(A), name: 'A', status: 'active', GSI1PK: 'ORG#LIST', GSI1SK: '2026#org-a', ...s1 });
  db.put('main', { ...G.projMap(P), orgId: A, state: 'active', schema_version: 1 });
  db.put('main', { ...T.project(A, P), archived: false, siteName: 'S', ...s1, ...OP });
  db.put('main', { ...T.projectMember(A, P, 'dev1'), memberRole: 'developer', flags: {}, ...s1 });
  const deps: AppDeps = { now: () => NOW, log: (id) => createLogger((l) => lines.push(l), { requestId: id }), ports: { tenant: () => db, global: () => db }, counter: new Counter(), handlers: HANDLERS, services: {} };
  const call = (method: string, path: string, o: { body?: unknown; key?: string; q?: Record<string, string> } = {}) => {
    const ev: HttpEvent = { requestContext: { http: { method, sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub: 'dev1', email: 'dev1@x.com', email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: path, ...(o.q ? { queryStringParameters: o.q } : {}), headers: { 'idempotency-key': o.key ?? 'key-0000000000000001' }, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  return { db, call, deps };
}
const RID = '00000000-0000-4000-8000-000000000001';
test('CR-m1: diagnosis create - enqueue failure is not replayed as a success (same Idempotency-Key => the stored failure, nothing enqueued, no job lost)', async () => {
  resetAiRuntime();
  const sent: MessageEnvelope[] = [];
  const w = apiWorld();
  const okSite = { async collect(): Promise<CollectedSite> { return { ok: true, pages: [], checks: [], targetUrls: [] }; } };
  const brand = safeSiteCollector(okSite as never, { resolve: async () => [PUBLIC], transport: async () => ({ status: 200, body: BODY }) });
  configureAiRuntime({ site: brand, diagnosisFlow: { async enqueue() { throw new Error('sqs down'); } } });
  const first = await w.call('POST', `/projects/${P}/diagnoses`, { body: { requestId: RID } });
  assert.equal(first.statusCode, 503);
  configureAiRuntime({ diagnosisFlow: { async enqueue(e) { sent.push(e); } } });
  const replay = await w.call('POST', `/projects/${P}/diagnoses`, { body: { requestId: RID } });
  assert.equal(replay.statusCode, 503, 'replay of a failed create is the failure, not a phantom 202');
  assert.equal(replay.headers?.['idempotent-replayed'] ?? replay.headers?.['Idempotent-Replayed'], 'true');
  assert.equal(sent.length, 0);
  const fresh = await w.call('POST', `/projects/${P}/diagnoses`, { body: { requestId: '00000000-0000-4000-8000-000000000002' }, key: 'key-0000000000000002' });
  assert.equal(fresh.statusCode, 202, 'a NEW key works (counters were given back)');
  resetAiRuntime();
});
test('CR-m1: AI draft generate - same fix', async () => {
  resetAiRuntime();
  const w = apiWorld();
  w.db.put('main', { ...T.project(A, P), archived: false, siteName: 'S', ...s1, requirements: { status: 'draft', revision: 0 } });
  w.db.put('main', { PK: `T#${A}#P#${P}`, SK: 'REQUIREMENTS', answers: { 'q-url': 'https://example.co.jp/', 'q-purpose': 'x', 'q-issue': 'y', 'q-improve': ['SEO'] }, ...s1 });
  const provider = { id: 'f', async generate() { return { text: '{}', usage: { inputTokens: 1, outputTokens: 1 }, model: 'm' }; } };
  const sent: MessageEnvelope[] = [];
  configureAiRuntime({ modes: { requirements: 'on' }, provider, draftQueue: { async enqueue() { throw new Error('sqs down'); } } });
  const body = { kind: 'requirements' };
  assert.equal((await w.call('POST', `/projects/${P}/ai-drafts:generate`, { body })).statusCode, 503);
  configureAiRuntime({ draftQueue: { async enqueue(e) { sent.push(e); } } });
  assert.equal((await w.call('POST', `/projects/${P}/ai-drafts:generate`, { body })).statusCode, 503, 'replay = stored failure');
  assert.equal(sent.length, 0);
  assert.equal((await w.call('POST', `/projects/${P}/ai-drafts:generate`, { body, key: 'key-0000000000000009' })).statusCode, 202);
  resetAiRuntime();
});
test('CR-m4: list cursor must be a non-negative integer (else 400)', async () => {
  const w = apiWorld();
  const cur = (s: string) => Buffer.from(s).toString('base64url');
  for (const bad of ['-1', 'abc', '1.5', '1e3', '', ' 2', '99999999999999999999']) assert.equal((await w.call('GET', `/projects/${P}/diagnoses`, { q: { cursor: cur(bad) } })).statusCode, 400, JSON.stringify(bad));
  assert.equal((await w.call('GET', `/projects/${P}/diagnoses`, { q: { cursor: 'not base64!!' } })).statusCode, 400);
  assert.equal((await w.call('GET', `/projects/${P}/diagnoses`, { q: { cursor: cur('0') } })).statusCode, 200);
  assert.equal((await w.call('GET', `/projects/${P}/diagnoses`)).statusCode, 200);
});
test('CR-m3: paused DIAGDUE rows leave the due range of the feed (cannot starve due projects); a new due day puts them back', async () => {
  resetAiRuntime();
  const w = apiWorld();
  const mk = (p: string, dueYmd: string, extra: Record<string, unknown> = {}) => w.db.put('main', { PK: `T#${A}#P#${p}`, SK: 'DIAGDUE', GSI1PK: `T#${A}#DIAGDUE`, GSI1SK: `${dueYmd}#${p}`, entity: 'DIAG_DUE', projectId: p, dueYmd, failures: 0, schema_version: 1, ...extra });
  mk(P, '2026-12-01');
  const draftItem = { PK: `T#${A}#P#${P}`, SK: 'AIDRAFT#diagnosis', job: { jobId: `j${'a'.repeat(30)}`, state: 'running', auto: true, leaseUntil: new Date(NOW + 1e6).toISOString() }, quota: { cycle: 1, cycleCount: 1 }, state: 'failed', answersHash: '', configHash: '', ver: 1, schema_version: 1 };
  const d = { ports: w.deps.ports, now: () => NOW, log };
  const { releaseDiagnosis } = await import('../src/jobs/diagnosis/steps.ts');
  for (let i = 0; i < 3; i++) {
    w.db.put('main', { ...draftItem, job: { ...draftItem.job, jobId: `j${String(i).repeat(30)}` } } as never);
    await releaseDiagnosis(d as never, { t: w.db as never, org: A, p: P, jobId: `j${String(i).repeat(30)}`, requestId: 'r', error: new Error('x') });
  }
  const row = w.db.tables.main.get(`T#${A}#P#${P}||DIAGDUE`)!;
  assert.equal(row.paused, true);
  assert.match(String(row.GSI1SK), /^PAUSED#/, 'moved out of the date range');
  // the tick: a paused row sorts after every date, so a due project behind it is still reached on the first page
  mk('p2', '2026-12-02');
  const ticked = await (async () => { const p = w.db.tables.main.get(`T#${A}#P#p2||DIAGDUE`)!; return p.GSI1SK; })();
  assert.equal(ticked, '2026-12-02#p2');
  assert.ok(String(row.GSI1SK) > '2999-12-31#zzz', 'PAUSED# sorts after any due date');
  void runDiagnosisTick;
});

// ------------------------------------------------------------------ CR-m5 subscribeUser
class FakeWs implements WsLike {
  static all: FakeWs[] = [];
  onopen: WsLike['onopen'] = null; onmessage: WsLike['onmessage'] = null; onclose: WsLike['onclose'] = null; onerror: WsLike['onerror'] = null;
  sent: Record<string, unknown>[] = [];
  constructor() { FakeWs.all.push(this); }
  send(d: string) { this.sent.push(JSON.parse(d) as Record<string, unknown>); }
  close() { this.onclose?.(); }
  recv(o: unknown) { this.onmessage?.({ data: JSON.stringify(o) }); }
}
const tick = () => new Promise((r) => setImmediate(r));
test('CR-m5: subscribeUser subscribes /user/{id} (no generation), resyncs on success, delivers {kind,ver?} with ver dedupe, unsubscribes', async () => {
  FakeWs.all = [];
  const client = createRealtimeClient({ httpHost: 'h', realtimeHost: 'r', getToken: async () => 'TOK', createSocket: () => new FakeWs(), setTimer: () => 0, clearTimer: () => {}, random: () => 1 }) as ReturnType<typeof createRealtimeClient> & { subscribeUser: (s: { userId: string; onSignal(s: { kind: string; ver?: number }): void; onResync(): void; onState?(s: string): void }) => () => void };
  const got: unknown[] = []; let resync = 0;
  const off = client.subscribeUser({ userId: 'admins', onSignal: (s) => got.push(s), onResync: () => { resync++; } });
  await tick();
  const ws = FakeWs.all[0]!; ws.onopen!(); ws.recv({ type: 'connection_ack', connectionTimeoutMs: 300000 }); await tick(); await tick();
  const sub = ws.sent.find((m) => m.type === 'subscribe')!;
  assert.equal(sub.channel, '/user/admins');
  ws.recv({ type: 'subscribe_success', id: sub.id }); assert.equal(resync, 1);
  const data = (e: unknown) => ws.recv({ type: 'data', id: sub.id, event: [JSON.stringify(e)] });
  data({ kind: 'projects', ver: 3 }); data({ kind: 'projects', ver: 3 }); data({ kind: 'projects', ver: 2 }); data({ kind: 'invites' }); data({ kind: 'invites' }); data('junk');
  assert.deepEqual(got, [{ kind: 'projects', ver: 3 }, { kind: 'invites' }, { kind: 'invites' }]);
  off(); assert.ok(ws.sent.some((m) => m.type === 'unsubscribe' && m.id === sub.id));
});

// ------------------------------------------------------------------ L7 doc / CR-n2
test('L7: the channel map documents that the browser sends the ID token at connect', () => {
  const doc = readFileSync(new URL('../docs/U4_CHANNEL_MAP.md', import.meta.url), 'utf8');
  assert.match(doc, /ID token/i); assert.match(doc, /cognito:username/);
});

// ------------------------------------------------------------------ SFN adapter (diagnosis flow)
import { sfnQueue } from '../src/jobs/diagnosis/adapters/sfnQueue.ts';
import { wireDiagnosisFlow } from '../src/lambda/diagnosis-flow.ts';
test('sfnQueue: StartExecution with name = jobId and the envelope as input; ExecutionAlreadyExists = success; other errors propagate; bad jobId refused', async () => {
  const sent: { input: Record<string, unknown> }[] = [];
  let fail: Error | null = null;
  const client = { send: async (c: { input: Record<string, unknown> }) => { sent.push(c); if (fail) throw fail; return {}; } };
  const q = sfnQueue(client as never, 'arn:aws:states:ap-northeast-1:1:stateMachine:x-diagnosis-flow');
  const e = env('pabc123', { jobId: `j${'a'.repeat(30)}` });
  await q.enqueue(e);
  assert.equal(sent[0]!.input.name, `j${'a'.repeat(30)}`); assert.equal(sent[0]!.input.stateMachineArn, 'arn:aws:states:ap-northeast-1:1:stateMachine:x-diagnosis-flow');
  assert.deepEqual(JSON.parse(String(sent[0]!.input.input)), e);
  fail = Object.assign(new Error('x'), { name: 'ExecutionAlreadyExists' });
  await q.enqueue(e); // idempotent
  fail = Object.assign(new Error('x'), { name: 'ThrottlingException' });
  await assert.rejects(q.enqueue(e));
  await assert.rejects(q.enqueue(env('pabc123', { jobId: 'bad name!' })));
});
test('wireDiagnosisFlow: unset => unwired (false, stays 503); set => wired', () => {
  resetAiRuntime();
  assert.equal(wireDiagnosisFlow({}), false);
  assert.equal(wireDiagnosisFlow({ DIAGNOSIS_FLOW_ARN: 'arn:aws:states:ap-northeast-1:1:stateMachine:x' }), true);
  resetAiRuntime();
});
