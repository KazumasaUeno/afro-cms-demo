import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync, createSign } from 'node:crypto';
import { FakeDb } from './helpers/fakeDb.ts';
import { classify, SIGNAL_ROWS, SIGNAL_KINDS } from '../src/realtime/registry.ts';
import { encodeSignal } from '../src/realtime/signal.ts';
import { handleStream, plan } from '../src/realtime/stream.ts';
import type { StreamRecord } from '../src/realtime/stream.ts';
import { PublishError, appSyncPublisher } from '../src/realtime/publisher.ts';
import type { PublisherPort } from '../src/realtime/publisher.ts';
import { signPost } from '../src/realtime/sigv4.ts';
import { jwtVerifier } from '../src/realtime/jwt.ts';
import { authorizeRealtime } from '../src/realtime/authorizer.ts';
import type { AuthDeps } from '../src/realtime/authorizer.ts';
import { bumpPermGeneration } from '../src/platform/permgen.ts';
import { G, T } from '../src/api/common/model.ts';
import { createLogger } from '../src/platform/redact.ts';
import { createRealtimeClient } from '../../src/aws/realtime/client.ts';
import type { WsLike, RealtimeSignal } from '../../src/aws/realtime/client.ts';

const A = 'org-a', B = 'org-b', P = 'pabc123', Q = 'pq9';
const logs: string[] = [];
const log = createLogger((l) => logs.push(l), { requestId: 'rt', fn: 'rt' });
const ARN = (t: string) => `arn:aws:dynamodb:ap-northeast-1:1:table/${t}/stream/2026`;
const TN = { main: 'cms-main', audit: 'cms-audit' };
let seqN = 100;
const rec = (o: { table?: 'cms-main' | 'cms-audit'; ev?: string; pk: string; sk: string; ver?: number; gen?: number; oldGen?: number; seq?: string }): StreamRecord => ({
  eventName: o.ev ?? 'MODIFY', eventSourceARN: ARN(o.table ?? 'cms-main'),
  dynamodb: {
    SequenceNumber: o.seq ?? String(++seqN), Keys: { PK: { S: o.pk }, SK: { S: o.sk } },
    NewImage: { PK: { S: o.pk }, SK: { S: o.sk }, ...(o.ver !== undefined ? { ver: { N: String(o.ver) } } : {}), ...(o.gen !== undefined ? { gen: { N: String(o.gen) } } : {}), secretText: { S: 'DO-NOT-LEAK' } },
    ...(o.oldGen !== undefined ? { OldImage: { gen: { N: String(o.oldGen) } } } : {}),
  },
});
const pk = (o = A, p = P) => `T#${o}#P#${p}`;

class Pub implements PublisherPort {
  calls: { channel: string; events: Record<string, unknown>[] }[] = [];
  failWith: Error | null = null;
  async publish(channel: string, events: string[]) { if (this.failWith) throw this.failWith; this.calls.push({ channel, events: events.map((e) => JSON.parse(e) as Record<string, unknown>) }); }
  channels() { return this.calls.map((c) => c.channel).sort(); }
}
function world() {
  const db = new FakeDb();
  const s = { schema_version: 1, ver: 1 };
  for (const [o, p] of [[A, P], [A, Q], [B, 'pb1']] as const) {
    db.put('main', { ...G.projMap(p), orgId: o, state: 'active', ...s });
    db.put('main', { ...T.project(o, p), archived: false, ...s });
  }
  const U = (sub: string, role: string, extra: Record<string, unknown> = {}) => db.put('main', { ...G.user(sub), sub, email: `${sub}@x.com`, role, status: 'active', ...s, ...extra });
  U('adm', 'admin'); U('devIn', 'developer', { affiliation: 'internal' }); U('devOut', 'developer', { affiliation: 'internal' }); U('cliOk', 'client'); U('cliNo', 'client'); U('cliB', 'client'); U('off', 'client', { status: 'disabled' });
  db.put('main', { ...T.projectMember(A, P, 'devIn'), memberRole: 'developer', flags: {}, ...s });
  db.put('main', { ...T.projectMember(A, P, 'cliOk'), memberRole: 'client', flags: { can_view: true }, ...s });
  db.put('main', { ...T.projectMember(A, P, 'cliNo'), memberRole: 'client', flags: { can_view: false, can_chat: true }, ...s });
  for (const u of ['cliOk', 'cliNo']) db.put('main', { ...T.member(A, u), orgRole: 'member', status: 'active', ...s });
  db.put('main', { ...T.member(B, 'cliB'), orgRole: 'member', status: 'active', ...s });
  return { db, ports: { tenant: () => db, global: () => db } };
}

// ---------------- registry ----------------
test('classify: one case per key kind; org from PK only; unknown/nested/non-tenant dropped', () => {
  const c = (t: 'main' | 'audit', k: string, s: string) => classify(t, k, s);
  const row = (x: ReturnType<typeof classify>) => (x && x.row !== 'PERMGEN' ? `${x.row.kind}/${x.row.audience}` : x?.row ?? null);
  assert.equal(row(c('main', pk(), 'META')), 'project/customer');
  assert.equal(row(c('main', pk(), 'MSG#0001')), 'messages/customer');
  assert.equal(row(c('main', pk(), 'TASK#t1')), 'tasks/internal');
  assert.equal(row(c('main', pk(), 'SCHEDULE#CURRENT')), 'schedule/customer');
  assert.equal(row(c('main', pk(), 'SCHEDULE#INTERNAL')), 'schedule-internal/internal');
  assert.equal(row(c('main', pk(), 'SITEMAP#AI')), 'sitemap-internal/internal');
  assert.equal(row(c('main', pk(), 'DESIGN#VER#r3')), 'design/customer');
  assert.equal(row(c('main', pk(), 'DESIGN#INTERNAL')), 'design-internal/internal');
  assert.equal(row(c('main', pk(), 'CMSPAGE#home#BODY#DRAFT')), 'cms/customer');
  assert.equal(row(c('main', pk(), 'STUDIO#targets')), 'studio-ai/internal');
  assert.equal(row(c('audit', pk(), 'APPROVAL#requirements-r1-approve')), 'approvals/customer');
  assert.equal(c('main', pk(), 'PERMGEN')?.row, 'PERMGEN');
  assert.equal(c('main', pk(), 'PERMGEN')?.orgId, A);
  assert.equal(c('main', pk(), 'SOMETHING#NEW'), null, 'unknown SK => no signal (fail closed)');
  assert.equal(c('main', pk(), 'SCHEDULE#INTERNALX'), null, 'prefix must not bleed into a longer unknown name');
  assert.equal(c('audit', pk(), 'META'), null, 'table matters');
  assert.equal(c('main', 'PROJ#pabc123', 'MAP'), null, 'global PK');
  assert.equal(c('main', `T#${A}#MEMBERS`, 'MEMBER#u1'), null, 'org-level item');
  assert.equal(c('main', `T#${A}#P#${P}#X`, 'META'), null, 'nested pk');
  assert.equal(c('main', 'T#evil#P#p1', 'META'), null, 'not an org id');
  assert.equal(c('main', `T#${A}#P#P_UPPER`, 'META'), null, 'channel-unsafe project id');
});
test('registry invariants: every kind has one audience; internal-only kinds never appear on customer', () => {
  const aud = new Map<string, Set<string>>();
  for (const r of SIGNAL_ROWS) (aud.get(r.kind) ?? aud.set(r.kind, new Set()).get(r.kind)!).add(r.audience);
  for (const [k, s] of aud) assert.equal(s.size, 1, `${k} on both audiences`);
  for (const k of ['members', 'tasks', 'schedule-internal', 'sitemap-internal', 'design-internal', 'pins', 'studio-ai', 'diagnosis', 'publish']) assert.deepEqual([...(aud.get(k) ?? [])], ['internal'], k);
  for (const k of SIGNAL_KINDS) if (k !== 'perm') assert.ok(aud.has(k), `kind ${k} has a row`);
});
test('signal payload: only kind/projectId/ver can be encoded', () => {
  assert.equal(encodeSignal({ kind: 'tasks', projectId: P, ver: 3 }), `{"kind":"tasks","projectId":"${P}","ver":3}`);
  assert.throws(() => encodeSignal({ kind: 'nope' as never, projectId: P }));
  assert.throws(() => encodeSignal({ kind: 'tasks', projectId: 'P/../x' }));
  assert.throws(() => encodeSignal({ kind: 'tasks', projectId: P, ver: -1 }));
  assert.equal(encodeSignal({ kind: 'tasks', projectId: P, extra: 'x' } as never).includes('extra'), false);
});

// ---------------- stream handler ----------------
test('stream: customer item -> /customer only; internal-only item -> /internal only (customer gets 0)', async () => {
  const w = world(); const pub = new Pub();
  const r = await handleStream({ ...w, publisher: pub, tableNames: TN, log }, { Records: [rec({ pk: pk(), sk: 'MSG#1', ver: 4 }), rec({ pk: pk(), sk: 'TASK#t1', ver: 2 }), rec({ pk: pk(), sk: 'SCHEDULE#INTERNAL' })] });
  assert.deepEqual(r.batchItemFailures, []);
  assert.deepEqual(pub.channels(), [`/customer/${P}/0`, `/internal/${P}/0`]);
  const cust = pub.calls.find((c) => c.channel.startsWith('/customer'))!;
  assert.deepEqual(cust.events, [{ kind: 'messages', projectId: P, ver: 4 }]);
  const int = pub.calls.find((c) => c.channel.startsWith('/internal'))!;
  assert.deepEqual(int.events.map((e) => e.kind).sort(), ['schedule-internal', 'tasks']);
  assert.ok(!JSON.stringify(pub.calls).includes('DO-NOT-LEAK'), 'never data');
});
test('stream: channel carries the CURRENT generation (strong read at send time)', async () => {
  const w = world(); const pub = new Pub();
  await bumpPermGeneration(() => w.db, [{ orgId: A, projectId: P }], 1);
  await bumpPermGeneration(() => w.db, [{ orgId: A, projectId: P }], 2);
  await handleStream({ ...w, publisher: pub, tableNames: TN, log }, { Records: [rec({ pk: pk(), sk: 'META', ver: 1 })] });
  assert.deepEqual(pub.channels().filter((c) => !c.startsWith('/user/')), [`/customer/${P}/2`]); // META also nudges /user/admins (U4 amend-3; u4b.test.ts)
});
test('stream: perm bump -> one "perm" signal on the OLD generation of both audiences; nothing on the new one', async () => {
  const w = world(); const pub = new Pub();
  await bumpPermGeneration(() => w.db, [{ orgId: A, projectId: P }], 1);
  await handleStream({ ...w, publisher: pub, tableNames: TN, log }, { Records: [rec({ pk: pk(), sk: 'PERMGEN', gen: 1, oldGen: 0 })] });
  assert.deepEqual(pub.channels(), [`/customer/${P}/0`, `/internal/${P}/0`]);
  for (const c of pub.calls) assert.deepEqual(c.events, [{ kind: 'perm', projectId: P, ver: 1 }]);
  const pub2 = new Pub();
  await handleStream({ ...w, publisher: pub2, tableNames: TN, log }, { Records: [rec({ ev: 'REMOVE', pk: pk(), sk: 'PERMGEN', gen: 1, oldGen: 0 }), rec({ pk: pk(), sk: 'PERMGEN', gen: 1, oldGen: 1 })] });
  assert.equal(pub2.calls.length, 0);
});
test('stream: unknown keys, other tables, global items, non-INSERT approvals are dropped (fail closed)', async () => {
  const w = world(); const pub = new Pub();
  const r = await handleStream({ ...w, publisher: pub, tableNames: TN, log }, { Records: [
    rec({ pk: pk(), sk: 'UNMAPPED#1' }), rec({ pk: 'SOMETHING#u1', sk: 'PROFILE' }), rec({ pk: pk(), sk: 'META', seq: '5' }),
    { ...rec({ pk: pk(), sk: 'META' }), eventSourceARN: ARN('other-table') }, rec({ table: 'cms-audit', ev: 'MODIFY', pk: pk(), sk: 'APPROVAL#x' }),
    { eventName: 'INSERT' } as StreamRecord,
  ] });
  assert.equal(pub.calls.filter((c) => !c.channel.startsWith('/user/')).length, 1); assert.equal(r.dropped, 5);
  assert.deepEqual(plan([rec({ table: 'cms-audit', ev: 'INSERT', pk: pk(), sk: 'APPROVAL#x' })], TN).planned.map((p) => p.signal.kind), ['approvals']);
});
test('stream: a project that does not map to the SAME org is dropped (forged T#org-b#P#p)', async () => {
  const w = world(); const pub = new Pub();
  const r = await handleStream({ ...w, publisher: pub, tableNames: TN, log }, { Records: [rec({ pk: pk(B, P), sk: 'MSG#1' }), rec({ pk: pk(A, 'nomap'), sk: 'MSG#1' })] });
  assert.equal(pub.calls.length, 0); assert.equal(r.dropped, 2);
});
test('stream: batch is coalesced and idempotent (same channel+kind => one event, max ver); chunks of 5 events', async () => {
  const w = world(); const pub = new Pub();
  await handleStream({ ...w, publisher: pub, tableNames: TN, log }, { Records: [rec({ pk: pk(), sk: 'MSG#1', ver: 3 }), rec({ pk: pk(), sk: 'MSG#2', ver: 9 }), rec({ pk: pk(), sk: 'MSG#3', ver: 5 })] });
  assert.deepEqual(pub.calls.map((c) => c.events), [[{ kind: 'messages', projectId: P, ver: 9 }]]);
  const pub2 = new Pub();
  const sks = ['TASK#1', 'SCHEDULE#INTERNAL', 'SITEMAP#AI', 'DESIGN#REQ', 'PIN#1', 'STUDIO#x', 'DIAG#1'];
  await handleStream({ ...w, publisher: pub2, tableNames: TN, log }, { Records: sks.map((s) => rec({ pk: pk(), sk: s })) });
  assert.deepEqual(pub2.calls.map((c) => c.events.length), [5, 2]);
});
test('stream: transient publish failure => first failing sequence reported; non-retryable is dropped (no poison loop)', async () => {
  const w = world(); const pub = new Pub(); pub.failWith = new PublishError('publish http 503', true);
  const r = await handleStream({ ...w, publisher: pub, tableNames: TN, log }, { Records: [rec({ pk: pk(), sk: 'MSG#1', seq: '300' }), rec({ pk: pk(), sk: 'TASK#1', seq: '200' })] });
  assert.deepEqual(r.batchItemFailures, [{ itemIdentifier: '200' }]);
  const pub2 = new Pub(); pub2.failWith = new PublishError('publish http 403', false);
  const r2 = await handleStream({ ...w, publisher: pub2, tableNames: TN, log }, { Records: [rec({ pk: pk(), sk: 'MSG#1' })] });
  assert.deepEqual(r2.batchItemFailures, []); assert.equal(r2.dropped, 1);
  const bad = { tenant: () => ({ get: async () => { throw new Error('ddb down'); } }) as never, global: w.ports.global };
  const pub3 = new Pub();
  const r3 = await handleStream({ ports: bad, publisher: pub3, tableNames: TN, log }, { Records: [rec({ pk: pk(), sk: 'MSG#1', seq: '9' })] });
  assert.deepEqual(r3.batchItemFailures, [{ itemIdentifier: '9' }]);
});

// ---------------- authorizer ----------------
const NOW = Date.parse('2026-12-23T00:00:00Z');
function auth(w: ReturnType<typeof world>) {
  const claimsOf = (t: string) => (t.startsWith('t:') ? { sub: t.slice(2), email: `${t.slice(2)}@x.com`, username: `${t.slice(2)}@x.com`, emailVerified: true, mfaEnrolled: true } : null);
  const deps: AuthDeps = { jwt: { verify: async (t) => claimsOf(t) }, ports: w.ports, counter: { get: async () => null, put: async () => true }, now: () => NOW, log };
  const sub = (who: string, ch: string, ns?: string) => authorizeRealtime(deps, { authorizationToken: `t:${who}`, requestContext: { operation: 'EVENT_SUBSCRIBE', channel: ch, channelNamespaceName: ns ?? ch.split('/')[1] ?? '' } });
  return { deps, sub };
}
test('authorizer: connect = valid token + active user; publish always denied', async () => {
  const { deps } = auth(world());
  const c = (tok: string | undefined, op = 'EVENT_CONNECT') => authorizeRealtime(deps, { ...(tok ? { authorizationToken: tok } : {}), requestContext: { operation: op } });
  assert.equal((await c('t:cliOk')).isAuthorized, true);
  assert.equal((await c('t:cliOk')).ttlOverride, 60);
  assert.equal((await c('t:off')).isAuthorized, false, 'disabled');
  assert.equal((await c('t:ghost')).isAuthorized, false, 'unknown user');
  assert.equal((await c('bad')).isAuthorized, false, 'bad token');
  assert.equal((await c(undefined)).isAuthorized, false);
  assert.equal((await c('t:adm', 'EVENT_PUBLISH')).isAuthorized, false, 'clients never publish');
});
test('authorizer: subscribe matrix (audience x role), customer never gets internal', async () => {
  const w = world(); const { sub } = auth(w);
  const ok = async (who: string, ch: string) => (await sub(who, ch)).isAuthorized;
  const cust = `/customer/${P}/0`, int = `/internal/${P}/0`;
  assert.equal(await ok('adm', cust), true); assert.equal(await ok('adm', int), true);
  assert.equal(await ok('devIn', cust), true); assert.equal(await ok('devIn', int), true);
  assert.equal(await ok('devOut', cust), false, 'unassigned developer'); assert.equal(await ok('devOut', int), false);
  assert.equal(await ok('cliOk', cust), true, 'client with can_view');
  assert.equal(await ok('cliOk', int), false, 'client on internal');
  assert.equal(await ok('cliNo', cust), false, 'can_view=false'); assert.equal(await ok('cliNo', int), false);
  assert.equal(await ok('cliB', cust), false, 'other org client'); assert.equal(await ok('cliB', int), false);
  assert.equal(await ok('off', cust), false);
  assert.equal(await ok('cliOk', `/customer/${Q}/0`), false, 'project without membership');
  assert.equal(await ok('cliOk', '/customer/pnone/0'), false, 'unknown project');
  assert.equal((await sub('cliOk', cust)).ttlOverride, 0, 'subscribe is never cached');
  w.db.put('main', { ...G.user('own'), sub: 'own', email: 'own@x.com', role: 'client', status: 'active', schema_version: 1, ver: 1 });
  w.db.put('main', { ...T.member(A, 'own'), orgRole: 'owner', status: 'active', schema_version: 1, ver: 1 });
  assert.equal(await ok('own', cust), true); assert.equal(await ok('own', int), false);
});
test('authorizer: generation must equal the current one (stale and look-ahead denied); revoke + bump cuts the old channel', async () => {
  const w = world(); const { sub } = auth(w);
  const g = (n: number, a = 'customer') => `/${a}/${P}/${n}`;
  assert.equal((await sub('cliOk', g(0))).isAuthorized, true);
  assert.equal((await sub('cliOk', g(1))).isAuthorized, false, 'look-ahead before the bump');
  w.db.put('main', { ...T.projectMember(A, P, 'cliOk'), memberRole: 'client', flags: { can_view: false }, schema_version: 1, ver: 2 });
  await bumpPermGeneration(() => w.db, [{ orgId: A, projectId: P }], NOW);
  assert.equal((await sub('cliOk', g(0))).isAuthorized, false, 'stale generation (and no access)');
  assert.equal((await sub('cliOk', g(1))).isAuthorized, false, 'new generation but revoked');
  assert.equal((await sub('devIn', g(0))).isAuthorized, false, 'stale generation denied even for staff');
  assert.equal((await sub('devIn', g(1))).isAuthorized, true, 'remaining people move to the new generation');
  assert.equal((await sub('devIn', g(1, 'internal'))).isAuthorized, true);
});
test('authorizer: wildcards, bad shapes and namespace mismatch are denied', async () => {
  const { sub } = auth(world());
  for (const ch of [`/customer/${P}/*`, '/customer/*', `/customer/${P}`, `/customer/${P}/0/x`, `/customer/${P}/-1`, `customer/${P}/0`, `/other/${P}/0`, `/customer/${P}/00x`, `/customer/${P}/0/`]) assert.equal((await sub('adm', ch)).isAuthorized, false, ch);
  assert.equal((await sub('adm', `/customer/${P}/0`, 'internal')).isAuthorized, false, 'namespace must match the audience');
  assert.equal((await sub('adm', `/customer/${P}/0`, 'customer')).isAuthorized, true);
});
test('authorizer: admin-locked and MFA-less staff are denied (P0)', async () => {
  const w = world(); const { sub } = auth(w);
  w.db.put('main', { ...G.user('adm'), sub: 'adm', email: 'adm@x.com', role: 'admin', status: 'active', adminLockAt: 5, schema_version: 1, ver: 1 });
  assert.equal((await sub('adm', `/customer/${P}/0`)).isAuthorized, false);
  const w2 = world();
  const deps: AuthDeps = { jwt: { verify: async () => ({ sub: 'devIn', email: 'devIn@x.com', username: 'devin@x.com', emailVerified: true, mfaEnrolled: false }) }, ports: w2.ports, counter: { get: async () => null, put: async () => true }, now: () => NOW, log };
  assert.equal((await authorizeRealtime(deps, { authorizationToken: 'x', requestContext: { operation: 'EVENT_SUBSCRIBE', channel: `/internal/${P}/0`, channelNamespaceName: 'internal' } })).isAuthorized, false);
});

// ---------------- jwt ----------------
test('jwt: RS256 only; issuer, audience/client, expiry, tamper', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...(publicKey.export({ format: 'jwk' }) as { n: string; e: string }), kty: 'RSA', kid: 'k1' };
  const iss = 'https://cognito-idp.ap-northeast-1.amazonaws.com/pool';
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const sign = (claims: Record<string, unknown>, header: Record<string, unknown> = { alg: 'RS256', kid: 'k1' }) => {
    const body = `${enc(header)}.${enc(claims)}`;
    return `${body}.${createSign('RSA-SHA256').update(body).sign(privateKey).toString('base64url')}`;
  };
  const v = jwtVerifier({ issuer: iss, clientIds: ['cid'], now: () => NOW, getKey: async (k) => (k === 'k1' ? jwk : null) });
  const good = { iss, sub: 'u1', email: 'u@x.com', email_verified: true, mfa_enrolled: 'true', token_use: 'access', client_id: 'cid', exp: NOW / 1000 + 600 };
  assert.deepEqual(await v.verify(sign(good)), { sub: 'u1', email: 'u@x.com', username: '', emailVerified: true, mfaEnrolled: true });
  assert.equal((await v.verify(`Bearer ${sign(good)}`))?.sub, 'u1');
  assert.ok(await v.verify(sign({ ...good, token_use: 'id', aud: 'cid', client_id: undefined })));
  assert.equal(await v.verify(sign({ ...good, exp: NOW / 1000 - 600 })), null, 'expired');
  assert.equal(await v.verify(sign({ ...good, iss: 'https://evil' })), null);
  assert.equal(await v.verify(sign({ ...good, client_id: 'other' })), null);
  assert.equal(await v.verify(sign({ ...good, token_use: 'refresh' })), null);
  assert.equal(await v.verify(sign(good, { alg: 'none', kid: 'k1' })), null);
  assert.equal(await v.verify(sign(good, { alg: 'HS256', kid: 'k1' })), null);
  assert.equal(await v.verify(sign(good, { alg: 'RS256', kid: 'zzz' })), null, 'unknown kid');
  const t = sign(good).split('.'); t[1] = enc({ ...good, sub: 'admin' });
  assert.equal(await v.verify(t.join('.')), null, 'tampered payload');
  assert.equal(await v.verify('a.b'), null); assert.equal(await v.verify(''), null);
});

// ---------------- sigv4 / publisher ----------------
test('sigv4: identical to @smithy/signature-v4 for the same request', async () => {
  const { SignatureV4 } = (await import('@smithy/signature-v4' as string)) as { SignatureV4: new (c: object) => { sign(r: object, o: object): Promise<{ headers: Record<string, string> }> } };
  class Sha {
    h: ReturnType<typeof createHash> | ReturnType<typeof createHmac>; secret: unknown;
    constructor(secret?: string | Uint8Array) { this.secret = secret; this.h = secret ? createHmac('sha256', secret as string) : createHash('sha256'); }
    update(c: string | Uint8Array) { this.h.update(c as string); }
    digest() { return Promise.resolve(new Uint8Array(this.h.digest())); }
    reset() { this.h = this.secret ? createHmac('sha256', this.secret as string) : createHash('sha256'); }
  }
  const creds = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', sessionToken: 'tok/en+1==' };
  const now = new Date('2026-12-23T01:02:03.456Z'); const body = JSON.stringify({ channel: '/customer/pabc/0', events: ['{"kind":"messages"}'] }); const host = 'abc.appsync-api.ap-northeast-1.amazonaws.com';
  const mine = signPost({ host, path: '/event', body, region: 'ap-northeast-1', service: 'appsync', creds, now });
  const ref = await new SignatureV4({ credentials: creds, region: 'ap-northeast-1', service: 'appsync', sha256: Sha, applyChecksum: false, uriEscapePath: false }).sign({ method: 'POST', protocol: 'https:', hostname: host, path: '/event', query: {}, headers: { 'content-type': 'application/json', host }, body }, { signingDate: now });
  const refAuth = ref.headers.authorization ?? ref.headers.Authorization;
  assert.equal(mine.authorization, refAuth);
  assert.equal(mine['x-amz-date'], ref.headers['x-amz-date']);
});
test('publisher: signed POST /event, channel + events in body; 5xx retryable, 4xx not; partial failure retryable', async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const mk = (res: () => Response) => appSyncPublisher({ httpDomain: 'h.example.com', region: 'ap-northeast-1', creds: () => ({ accessKeyId: 'AKIA', secretAccessKey: 's', sessionToken: 't' }), fetch: (async (url: string, init: RequestInit) => { seen.push({ url, init }); return res(); }) as never });
  await mk(() => new Response('{"successful":[{}],"failed":[]}', { status: 200 })).publish('/customer/p/0', ['{"a":1}']);
  assert.equal(seen[0]!.url, 'https://h.example.com/event');
  assert.deepEqual(JSON.parse(String(seen[0]!.init.body)), { channel: '/customer/p/0', events: ['{"a":1}'] });
  const h = seen[0]!.init.headers as Record<string, string>;
  assert.match(h.authorization!, /^AWS4-HMAC-SHA256 Credential=AKIA\/\d{8}\/ap-northeast-1\/appsync\/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-security-token, Signature=[0-9a-f]{64}$/);
  const e5 = await mk(() => new Response('', { status: 503 })).publish('/c', ['1']).catch((e: PublishError) => e);
  assert.ok(e5 instanceof PublishError && e5.retryable);
  const e4 = await mk(() => new Response('', { status: 403 })).publish('/c', ['1']).catch((e: PublishError) => e);
  assert.ok(e4 instanceof PublishError && !e4.retryable);
  const ep = await mk(() => new Response('{"failed":[{"index":0}]}', { status: 200 })).publish('/c', ['1']).catch((e: PublishError) => e);
  assert.ok(ep instanceof PublishError && ep.retryable);
  await assert.rejects(mk(() => new Response('{}')).publish('/c', Array(6).fill('1')));
  assert.ok(!logs.join('\n').includes('wJalr'));
});

// ---------------- browser helper ----------------
class FakeWs implements WsLike {
  static all: FakeWs[] = [];
  onopen: WsLike['onopen'] = null; onmessage: WsLike['onmessage'] = null; onclose: WsLike['onclose'] = null; onerror: WsLike['onerror'] = null;
  sent: Record<string, unknown>[] = []; closed = false; url: string; protocols: string[];
  constructor(url: string, protocols: string[]) { this.url = url; this.protocols = protocols; FakeWs.all.push(this); }
  send(d: string) { this.sent.push(JSON.parse(d) as Record<string, unknown>); }
  close() { this.closed = true; this.onclose?.(); }
  recv(o: unknown) { this.onmessage?.({ data: JSON.stringify(o) }); }
}
const tick = () => new Promise((r) => setImmediate(r));
function rig(extra: Partial<Parameters<typeof createRealtimeClient>[0]> = {}) {
  FakeWs.all = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const client = createRealtimeClient({ httpHost: 'h.example.com', realtimeHost: 'r.example.com', getToken: async () => 'TOKEN', createSocket: (u, p) => new FakeWs(u, p), setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; }, clearTimer: (h) => { const i = timers.indexOf(h as never); if (i >= 0) timers.splice(i, 1); }, random: () => 1, ...extra });
  return { client, timers };
}
test('client: connect -> subscribe on {audience}/{project}/{gen} -> resync on success -> signals (dedupe by ver)', async () => {
  const { client } = rig(); const sig: RealtimeSignal[] = []; let resync = 0; let gen = 3;
  const off = client.subscribeProject({ projectId: P, audiences: ['customer'], getGeneration: async () => gen, onSignal: (s) => sig.push(s), onResync: () => { resync++; } });
  await tick();
  const ws = FakeWs.all[0]!;
  assert.equal(ws.url, 'wss://r.example.com/event/realtime');
  assert.equal(ws.protocols[1], 'aws-appsync-event-ws');
  assert.deepEqual(JSON.parse(Buffer.from(ws.protocols[0]!.slice('header-'.length), 'base64url').toString()), { Authorization: 'TOKEN', host: 'h.example.com' });
  ws.onopen!(); assert.deepEqual(ws.sent[0], { type: 'connection_init' });
  ws.recv({ type: 'connection_ack', connectionTimeoutMs: 300000 }); await tick(); await tick();
  const subMsg = ws.sent[1]!; assert.equal(subMsg.type, 'subscribe'); assert.equal(subMsg.channel, `/customer/${P}/3`);
  assert.deepEqual(subMsg.authorization, { Authorization: 'TOKEN', host: 'h.example.com' });
  ws.recv({ type: 'subscribe_success', id: subMsg.id }); assert.equal(resync, 1);
  const data = (e: unknown) => ws.recv({ type: 'data', id: subMsg.id, event: [JSON.stringify(e)] });
  data({ kind: 'messages', projectId: P, ver: 5 }); data({ kind: 'messages', projectId: P, ver: 5 }); data({ kind: 'messages', projectId: P, ver: 4 }); data({ kind: 'tasks', projectId: P }); data({ kind: 'tasks', projectId: P });
  data({ kind: 'messages', projectId: 'other', ver: 99 }); ws.recv({ type: 'data', id: subMsg.id, event: ['not json'] });
  assert.deepEqual(sig, [{ kind: 'messages', projectId: P, ver: 5 }, { kind: 'tasks', projectId: P }, { kind: 'tasks', projectId: P }]);
  gen = 4; data({ kind: 'perm', projectId: P, ver: 4 }); await tick(); await tick();
  assert.equal(ws.sent.at(-2)!.type, 'unsubscribe'); assert.equal(ws.sent.at(-1)!.channel, `/customer/${P}/4`);
  ws.recv({ type: 'subscribe_success', id: subMsg.id }); assert.equal(resync, 2);
  off(); assert.equal(ws.closed, true);
});
test('client: reconnect with backoff, re-subscribe and re-read after the socket drops; silent socket is closed', async () => {
  const { client, timers } = rig({ backoffMinMs: 1000 }); let resync = 0;
  client.subscribeProject({ projectId: P, audiences: ['internal', 'customer'], getGeneration: async () => 0, onSignal: () => {}, onResync: () => { resync++; } });
  await tick(); const ws1 = FakeWs.all[0]!; ws1.onopen!(); ws1.recv({ type: 'connection_ack', connectionTimeoutMs: 1234 }); await tick(); await tick();
  const subs = ws1.sent.filter((m) => m.type === 'subscribe'); assert.deepEqual(subs.map((s) => s.channel).sort(), [`/customer/${P}/0`, `/internal/${P}/0`]);
  for (const s of subs) ws1.recv({ type: 'subscribe_success', id: s.id });
  assert.equal(resync, 2);
  const ka = timers.find((t) => t.ms === 1234)!; assert.ok(ka, 'keep-alive watchdog armed from connectionTimeoutMs');
  ka.fn(); assert.equal(ws1.closed, true, 'silent socket closed');
  const rc = timers.find((t) => t.ms === 1000)!; assert.ok(rc, 'reconnect scheduled (backoff)');
  rc.fn(); await tick(); const ws2 = FakeWs.all[1]!; assert.ok(ws2);
  ws2.onopen!(); ws2.recv({ type: 'connection_ack' }); await tick(); await tick();
  const subs2 = ws2.sent.filter((m) => m.type === 'subscribe'); assert.equal(subs2.length, 2);
  for (const s of subs2) ws2.recv({ type: 'subscribe_success', id: s.id });
  assert.equal(resync, 4, 'every (re)subscribe re-reads (no replay of missed events)');
});
test('client: denied subscribe is retried spaced and capped, then ends as denied', async () => {
  const { client, timers } = rig({ maxSubscribeFailures: 3 }); const states: string[] = [];
  client.subscribeProject({ projectId: P, audiences: ['customer'], getGeneration: async () => 0, onSignal: () => {}, onResync: () => {}, onState: (s) => states.push(s) });
  await tick(); const ws = FakeWs.all[0]!; ws.onopen!(); ws.recv({ type: 'connection_ack' }); await tick(); await tick();
  const id = ws.sent.find((m) => m.type === 'subscribe')!.id;
  for (let i = 0; i < 3; i++) { ws.recv({ type: 'subscribe_error', id }); await tick(); const t = timers.filter((x) => x.ms >= 1000).at(-1); if (i < 2) { assert.ok(t); t!.fn(); await tick(); await tick(); } }
  assert.equal(states.at(-1), 'denied');
  assert.equal(ws.sent.filter((m) => m.type === 'subscribe').length, 3);
});
