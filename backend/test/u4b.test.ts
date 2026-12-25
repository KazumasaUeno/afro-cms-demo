// U4 follow-up (contract amend-3): projects.realtime.get {gen}; per-user channel namespace `user`; user signals from Streams.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { handleHttp } from '../src/api/common/pipeline.ts';
import type { AppDeps, HttpEvent } from '../src/api/common/pipeline.ts';
import { HANDLERS } from '../src/api/handlers.ts';
import { FakeDb } from './helpers/fakeDb.ts';
import { G, T } from '../src/api/common/model.ts';
import { createLogger } from '../src/platform/redact.ts';
import { bumpPermGeneration } from '../src/platform/permgen.ts';
import { authorizeRealtime } from '../src/realtime/authorizer.ts';
import type { AuthDeps } from '../src/realtime/authorizer.ts';
import { handleStream, plan } from '../src/realtime/stream.ts';
import type { StreamRecord } from '../src/realtime/stream.ts';
import type { PublisherPort } from '../src/realtime/publisher.ts';
import { classifyUser, encodeUserSignal, parseUserChannel, userChannelName } from '../src/realtime/userChannel.ts';
import { COVERAGE, EXTRA_ROUTE_COVERAGE, ROUTES, USER_CHANNEL_ADMINS } from '../contracts/index.ts';

const A = 'org-a', P = 'p1', NOW = Date.parse('2026-12-24T00:00:00Z');
const s1 = { schema_version: 1, ver: 1 };
const logs: string[] = [];
const log = createLogger((l) => logs.push(l), { requestId: 'u4b', fn: 'u4b' });

function world() {
  const db = new FakeDb();
  const U = (sub: string, role: string, extra: Record<string, unknown> = {}) => db.put('main', { ...G.user(sub), sub, email: `${sub}@x.com`, name: sub, role, status: 'active', ...s1, ...extra });
  U('adm', 'admin'); U('dev1', 'developer', { affiliation: 'internal' }); U('cli', 'client'); U('cli2', 'client'); U('off', 'client', { status: 'disabled' });
  db.put('main', { ...G.org(A), GSI1PK: 'ORG#LIST', GSI1SK: 'a', name: A, status: 'active', ...s1 });
  for (const u of ['cli', 'cli2']) db.put('main', { ...T.member(A, u), orgRole: 'member', status: 'active', ...s1 });
  db.put('main', { ...G.projMap(P), orgId: A, state: 'active', schema_version: 1 });
  db.put('main', { ...T.project(A, P), GSI1PK: `T#${A}#PROJECTS`, GSI1SK: 'a#p1', archived: false, ...s1 });
  db.put('main', { ...T.projectMember(A, P, 'dev1'), memberRole: 'developer', flags: {}, ...s1 });
  db.put('main', { ...T.projectMember(A, P, 'cli'), memberRole: 'client', flags: { can_view: true }, ...s1 });
  db.put('main', { ...T.projectMember(A, P, 'cli2'), memberRole: 'client', flags: { can_view: false, can_chat: true }, ...s1 });
  const deps: AppDeps = { now: () => NOW, log: (id) => createLogger(() => {}, { requestId: id }), ports: { tenant: () => db, global: () => db }, counter: { async get() { return null; }, async put() { return true; } }, handlers: HANDLERS, services: {} };
  const call = (sub: string, path: string) => {
    const headers: Record<string, string> = sub.startsWith('cli') ? { 'x-active-org': A } : {};
    const ev: HttpEvent = { requestContext: { http: { method: 'GET', sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub, email: `${sub}@x.com`, email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: '/v1' + path, headers };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  return { db, call, ports: { tenant: () => db, global: () => db } };
}
function auth(w: ReturnType<typeof world>) {
  const claimsOf = (t: string) => (t.startsWith('t:') ? { sub: t.slice(2), email: `${t.slice(2)}@x.com`, username: `${t.slice(2)}@x.com`, emailVerified: true, mfaEnrolled: true } : null);
  const deps: AuthDeps = { jwt: { verify: async (t) => claimsOf(t) }, ports: w.ports, counter: { get: async () => null, put: async () => true }, now: () => NOW, log };
  return (who: string, ch: string, ns?: string) => authorizeRealtime(deps, { authorizationToken: `t:${who}`, requestContext: { operation: 'EVENT_SUBSCRIBE', channel: ch, channelNamespaceName: ns ?? ch.split('/')[1] ?? '' } });
}

// ---- 1) projects.realtime.get
test('amend-3: projects.realtime.get is declared (READ rule, no write, {gen} only) and is an AWS-only route', () => {
  const r = ROUTES.find((x) => x.id === 'projects.realtime.get')!;
  assert.ok(r); assert.equal(r.method, 'GET'); assert.equal(r.rule.write, false);
  assert.deepEqual(r.rule.any, ROUTES.find((x) => x.id === 'projects.get')!.rule.any);
  assert.deepEqual(EXTRA_ROUTE_COVERAGE.map((e) => e.routeId).filter((x) => !x.startsWith('projects.pins.') && !x.startsWith('projects.studioAi.') && !x.startsWith('present.')), ['public.auth.passwordReset.start', 'public.auth.passwordReset.confirm', 'projects.realtime.get']); // amend-6 adds its own (amend6.test.ts)
  for (const e of EXTRA_ROUTE_COVERAGE) assert.ok(ROUTES.some((x) => x.id === e.routeId), e.routeId);
  for (const t of Object.values(COVERAGE)) if (t.kind === 'route') assert.ok(!t.ids.includes('projects.realtime.get'), 'not a Firebase function');
});
test('amend-3: gen route returns the CURRENT generation to staff and can_view clients; follows a bump; others denied/404', async () => {
  const w = world();
  for (const who of ['adm', 'dev1', 'cli']) { const r = await w.call(who, `/projects/${P}/realtime`); assert.equal(r.statusCode, 200, who); assert.deepEqual(r.json, { gen: 0 }, who); }
  await bumpPermGeneration(() => w.db, [{ orgId: A, projectId: P }], NOW);
  assert.deepEqual((await w.call('cli', `/projects/${P}/realtime`)).json, { gen: 1 });
  assert.equal((await w.call('cli2', `/projects/${P}/realtime`)).statusCode, 403, 'client without can_view');
  assert.equal((await w.call('adm', '/projects/pnone/realtime')).statusCode, 404);
});

// ---- 2) user namespace authorizer
test('user channel: own channel allowed (sub from the verified JWT)', async () => {
  const sub = auth(world());
  for (const who of ['adm', 'dev1', 'cli']) { const r = await sub(who, `/user/${who}`); assert.equal(r.isAuthorized, true, who); assert.equal(r.ttlOverride, 0); }
});
test('user channel: another user\'s channel is denied for everyone, including admin', async () => {
  const sub = auth(world());
  assert.equal((await sub('cli', '/user/cli2')).isAuthorized, false);
  assert.equal((await sub('cli', '/user/adm')).isAuthorized, false);
  assert.equal((await sub('dev1', '/user/cli')).isAuthorized, false);
  assert.equal((await sub('adm', '/user/cli')).isAuthorized, false, 'admin has no per-user peek; admins use /user/admins');
});
test('user channel: reserved `admins` needs an active admin; non-admin denied', async () => {
  const sub = auth(world());
  assert.equal((await sub('adm', `/user/${USER_CHANNEL_ADMINS}`)).isAuthorized, true);
  for (const who of ['dev1', 'cli']) assert.equal((await sub(who, `/user/${USER_CHANNEL_ADMINS}`)).isAuthorized, false, who);
});
test('user channel: disabled / unknown / admin-locked users, wildcards, extra segments, namespace mismatch and a project channel under `user` are denied', async () => {
  const w = world(); const sub = auth(w);
  assert.equal((await sub('off', '/user/off')).isAuthorized, false, 'disabled');
  assert.equal((await sub('ghost', '/user/ghost')).isAuthorized, false, 'no user record');
  for (const ch of ['/user/*', '/user/', '/user', '/user/cli/', '/user/cli/0', '/user/cli/*', '/user/cl*', '/user/cli%2F..', '/user//cli']) assert.equal((await sub('cli', ch)).isAuthorized, false, ch);
  assert.equal((await sub('cli', '/user/cli', 'customer')).isAuthorized, false, 'namespace must be user');
  assert.equal((await sub('cli', `/customer/${P}/0`, 'user')).isAuthorized, false, 'user namespace cannot carry a project channel');
  assert.equal((await sub('cli', '/user/cli', '')).isAuthorized, false);
  w.db.put('main', { ...G.user('adm'), sub: 'adm', email: 'adm@x.com', role: 'admin', status: 'active', adminLockAt: 5, ...s1 });
  assert.equal((await sub('adm', '/user/adm')).isAuthorized, false, 'admin-locked');
});
test('project channels: still deny stale and look-ahead generation, still allow own current (regression with user branch present)', async () => {
  const w = world(); const sub = auth(w);
  assert.equal((await sub('cli', `/customer/${P}/0`)).isAuthorized, true);
  assert.equal((await sub('cli', `/customer/${P}/1`)).isAuthorized, false, 'look-ahead');
  await bumpPermGeneration(() => w.db, [{ orgId: A, projectId: P }], NOW);
  assert.equal((await sub('cli', `/customer/${P}/0`)).isAuthorized, false, 'stale');
  assert.equal((await sub('cli', `/customer/${P}/1`)).isAuthorized, true, 'own current');
  assert.equal((await sub('cli2', `/customer/${P}/1`)).isAuthorized, false, 'no can_view');
  assert.equal((await sub('cli', `/internal/${P}/1`)).isAuthorized, false, 'client never on internal');
});

// ---- 3) signals
const rec = (o: { ev?: string; pk: string; sk: string; ver?: number; seq: string; table?: string }): StreamRecord => ({
  eventName: o.ev ?? 'MODIFY', eventSourceARN: `arn:aws:dynamodb:ap-northeast-1:1:table/${o.table ?? 'cms-main'}/stream/2026`,
  dynamodb: { SequenceNumber: o.seq, Keys: { PK: { S: o.pk }, SK: { S: o.sk } }, NewImage: { PK: { S: o.pk }, SK: { S: o.sk }, ...(o.ver !== undefined ? { ver: { N: String(o.ver) } } : {}), email: { S: 'secret@x.com' } } },
});
class Pub implements PublisherPort {
  calls: { channel: string; events: Record<string, unknown>[] }[] = [];
  async publish(channel: string, events: string[]) { this.calls.push({ channel, events: events.map((e) => JSON.parse(e) as Record<string, unknown>) }); }
}
const TN = { main: 'cms-main', audit: 'cms-audit' };
const hash = createHash('sha256').update('a@x.com').digest('hex');

test('user signals: classify maps only the known global keys; everything else is fail-closed', () => {
  assert.deepEqual(classifyUser('main', 'USER#cli', 'PROFILE'), [{ channelId: 'cli', kind: 'account' }, { channelId: 'admins', kind: 'accounts' }]);
  assert.deepEqual(classifyUser('main', 'USER#cli', 'MEMBER#P#p1'), [{ channelId: 'cli', kind: 'projects' }]);
  assert.deepEqual(classifyUser('main', `INVITE#${hash}`, 'META'), [{ channelId: 'admins', kind: 'invites' }]);
  assert.deepEqual(classifyUser('main', 'PROJ#p1', 'MAP'), [{ channelId: 'admins', kind: 'projects' }]);
  for (const [t, k, s] of [['audit', 'USER#cli', 'PROFILE'], ['main', 'USER#cli', 'SECRET#x'], ['main', 'USER#admins', 'PROFILE'], ['main', 'USER#a/b', 'PROFILE'], ['main', 'INVITE#short', 'META'], ['main', 'ORG#o', 'META']] as const) assert.deepEqual(classifyUser(t, k, s), [], `${t} ${k} ${s}`);
});
test('user signals: encoded payload is {kind, ver?} only; channel names are strict', () => {
  assert.equal(encodeUserSignal({ kind: 'account', ver: 2 }), '{"kind":"account","ver":2}');
  assert.equal(encodeUserSignal({ kind: 'projects', email: 'x' } as never).includes('email'), false);
  assert.throws(() => encodeUserSignal({ kind: 'nope' as never })); assert.throws(() => userChannelName('a/b'));
  assert.equal(userChannelName('cli'), '/user/cli'); assert.equal(parseUserChannel('/user/cli/0'), null);
});
test('user signals: Streams publish content-free signals to /user/{uid} and /user/admins only; project META also nudges admins', async () => {
  const w = world(); const pub = new Pub();
  const r = await handleStream({ ports: w.ports, publisher: pub, tableNames: TN, log }, { Records: [
    rec({ pk: 'USER#cli', sk: 'PROFILE', ver: 3, seq: '1' }), rec({ pk: 'USER#cli', sk: 'MEMBER#P#p1', ver: 2, seq: '2' }),
    rec({ pk: `INVITE#${hash}`, sk: 'META', ver: 1, seq: '3' }), rec({ pk: `T#${A}#P#${P}`, sk: 'META', ver: 5, seq: '4' }), rec({ pk: 'SOMETHING#x', sk: 'META', seq: '5' }),
  ] });
  assert.deepEqual(r.batchItemFailures, []); assert.equal(r.dropped, 1);
  const by = new Map(pub.calls.map((c) => [c.channel, c.events.map((e) => e.kind).sort()]));
  assert.deepEqual(by.get('/user/cli'), ['account', 'projects']);
  assert.deepEqual(by.get('/user/admins'), ['accounts', 'invites', 'projects']);
  assert.deepEqual(by.get(`/customer/${P}/0`), ['project']);
  assert.equal(JSON.stringify(pub.calls).includes('secret@x.com'), false, 'no content leaves');
  for (const c of pub.calls.filter((x) => x.channel.startsWith('/user/'))) for (const e of c.events) assert.deepEqual(Object.keys(e).filter((k) => !['kind', 'ver'].includes(k)), []);
  assert.deepEqual(plan([rec({ pk: 'USER#cli', sk: 'PROFILE', seq: '9', ev: 'REMOVE' })], TN).userPlanned.map((x) => x.channel).sort(), ['/user/admins', '/user/cli']);
});
