import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { handleHttp } from '../src/api/common/pipeline.ts';
import type { AppDeps, Handler, HttpEvent } from '../src/api/common/pipeline.ts';
import { HANDLERS } from '../src/api/handlers.ts';
import { FakeDb } from './helpers/fakeDb.ts';
import { G, T, emailHash, usernameOf } from '../src/api/common/model.ts';
import { nameHash } from '../src/api/identity/auth/lockStore.ts';
import type { CounterItem, CounterStore } from '../src/api/identity/auth/lockStore.ts';
import { cognitoAdminPort } from '../src/api/identity/adapters/cognitoAdmin.ts';
import { lockMailer } from '../src/api/identity/auth/lockMail.ts';
import { claimInvite, inviteRevoked, preSignUp, SignupRejected } from '../src/api/identity/handlers/signup.ts';
import { projectReservationSweep } from '../src/api/identity/handlers/projects.ts';
import { brokerHandle, bindCredentials, functionKeyFromContext } from '../src/api/broker/broker.ts';
import { createCredentialProvider } from '../src/platform/credentials.ts';
import { project } from '../src/platform/projection.ts';
import { dynamoDataPort, toTransactItem } from '../src/api/common/dynamoTx.ts';
import { createLogger } from '../src/platform/redact.ts';
import { deriveProjectId } from '../src/platform/projectId.ts';

const A = 'org-a', B = 'org-b';
const NOW = Date.parse('2026-12-23T00:00:00Z');
const lines: string[] = [];
const log = (id: string) => createLogger((l) => lines.push(l), { requestId: id });
const U = (sub: string, role: string, extra: Record<string, unknown> = {}) => ({ ...G.user(sub), sub, email: `${sub}@x.com`, name: sub, role, status: 'active', ver: 1, schema_version: 1, ...extra });
const mem = (o: string, uid: string, orgRole: string, status = 'active') => ({ ...T.member(o, uid), orgRole, status, ver: 1, schema_version: 1 });

class Counter implements CounterStore {
  m = new Map<string, CounterItem>();
  async get(id: string) { return this.m.get(id) ?? null; }
  async put(i: CounterItem, v: number | null) { const c = this.m.get(i.PK); if ((v === null) !== (c === undefined) || (c && c.ver !== v)) return false; this.m.set(i.PK, i); return true; }
}
function world(handlers: Readonly<Record<string, Handler>> = HANDLERS) {
  const db = new FakeDb(); const counter = new Counter(); const sent: string[] = [];
  db.put('main', U('adm', 'admin')); db.put('main', U('dev1', 'developer', { affiliation: 'internal' })); db.put('main', U('dev2', 'developer', { affiliation: 'partner' }));
  db.put('main', U('own', 'client')); db.put('main', U('cli', 'client')); db.put('main', U('cli2', 'client')); db.put('main', U('lockme', 'client'));
  db.put('main', { ...G.org(A), name: 'A', status: 'active', ver: 1, schema_version: 1 }); db.put('main', { ...G.org(B), name: 'B', status: 'active', ver: 1, schema_version: 1 });
  db.put('main', mem(A, 'own', 'owner')); db.put('main', mem(A, 'cli', 'member')); db.put('main', mem(B, 'cli2', 'member'));
  const deps: AppDeps = { now: () => NOW, log, ports: { tenant: () => db, global: () => db }, counter, handlers,
    services: { mailer: { sendInvite: async (m) => { sent.push(m.to); } }, signupUrl: 'https://app.test/signup', afroOrgId: B } };
  let n = 0;
  const call = (sub: string, method: string, path: string, o: { body?: unknown; org?: string; ver?: number; key?: string | null; authTime?: number; iat?: number } = {}) => {
    const headers: Record<string, string> = {};
    if (o.org) headers['x-active-org'] = o.org;
    if (o.ver !== undefined) headers['if-match-version'] = String(o.ver);
    if (o.key !== null) headers['idempotency-key'] = o.key ?? `key-${String(++n).padStart(16, '0')}`;
    const ev: HttpEvent = { requestContext: { http: { method, sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub, email: `${sub}@x.com`, email_verified: 'true', mfa_enrolled: 'true', ...(o.authTime !== undefined ? { auth_time: o.authTime } : {}), ...(o.iat !== undefined ? { iat: o.iat } : {}) } } } }, rawPath: path, headers, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  return { db, counter, deps, call, sent };
}

test('unknown route => 404 without reason and no handler runs', async () => {
  let ran = 0; const w = world({ 'users.list': async () => { ran++; return { statusCode: 200, body: {} }; } });
  const r = await w.call('adm', 'GET', '/nope'); assert.equal(r.statusCode, 404); assert.equal(r.json.error.reason, undefined); assert.equal(ran, 0);
  assert.ok(lines.some((l) => l.includes('unknown_route')));
});
test('#13 ADM-only route oracle: non-admins get the same 403 whether or not the target exists; unassigned developer on a project => 404', async () => {
  const w = world();
  for (const who of ['dev1', 'cli']) {
    const a = await w.call(who, 'POST', '/users/lockme:unlock', { org: who === 'cli' ? A : undefined }); const b = await w.call(who, 'POST', '/users/ghost:unlock', { org: who === 'cli' ? A : undefined });
    assert.equal(a.statusCode, 403); assert.deepEqual(a.json.error.reason, b.json.error.reason); assert.equal(b.statusCode, 403);
  }
  w.db.put('main', { ...G.projMap('p1'), orgId: A, state: 'active', schema_version: 1 }); w.db.put('main', { ...T.project(A, 'p1'), archived: false, ver: 1, schema_version: 1 });
  assert.equal((await w.call('dev1', 'GET', '/projects/p1/members')).statusCode, 404);
});
test('P0 lock: counter adminLockAt => ACCOUNT_LOCKED_ADMIN on every route; users.unlock clears it (only admin); not locked => 409; replay is idempotent', async () => {
  const w = world();
  w.counter.m.set(nameHash('lockme@x.com'), { PK: nameHash('lockme@x.com'), failCount: 0, lockEvents: [1, 2, 3], adminLockAt: 5, lockLog: [], ver: 3 });
  const locked = await w.call('lockme', 'GET', '/me/orgs'); void locked; // route without handler => 404 only after auth; use a handled one:
  const l2 = await w.call('lockme', 'GET', '/users'); assert.equal(l2.statusCode, 403); assert.equal(l2.json.error.reason, 'ACCOUNT_LOCKED_ADMIN');
  assert.equal((await w.call('lockme', 'POST', '/users/lockme:unlock')).statusCode, 403);
  const ok = await w.call('adm', 'POST', '/users/lockme:unlock', { key: 'unlock-key-0000000001' }); assert.equal(ok.statusCode, 200);
  assert.equal(w.counter.m.get(nameHash('lockme@x.com'))?.adminLockAt, undefined);
  const again = await w.call('adm', 'POST', '/users/lockme:unlock', { key: 'unlock-key-0000000001' }); assert.equal(again.statusCode, 200); assert.equal(again.headers['Idempotent-Replayed'], 'true');
  assert.equal((await w.call('adm', 'POST', '/users/lockme:unlock')).statusCode, 409);
});
test('C1 handlers never see the path org: ctx.params.o is absent and ctx.orgId is the decision org; sources never read params.o', async () => {
  let seen: unknown; const w = world({ 'orgs.members.list': async (ctx) => { seen = [ctx.params.o, ctx.orgId]; return { statusCode: 200, body: { items: [] } }; } });
  await w.call('adm', 'GET', '/orgs/org-a/members'); assert.deepEqual(seen, [undefined, A]);
  assert.equal((await w.call('cli', 'GET', '/orgs/org-b/members', { org: A })).statusCode, 404); // client: path org must equal the verified active org
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  for (const f of walk(join(import.meta.dirname, '..', 'src', 'api')).filter((x) => x.endsWith('.ts') && !x.endsWith('pipeline.ts'))) assert.ok(!/params\.o\b|params\['o'\]/.test(readFileSync(f, 'utf8')), f);
});
test('C2 status: only listed transitions, only allow-listed fields, conditional on version', async () => {
  const w = world();
  assert.equal((await w.call('adm', 'PATCH', '/users/cli', { ver: 1, body: { status: 'invited' } })).statusCode, 400);
  assert.equal((await w.call('adm', 'PATCH', '/users/cli', { ver: 1, body: { status: 'active' } })).statusCode, 409); // active -> active is not a transition
  assert.equal((await w.call('adm', 'PATCH', '/users/cli', { ver: 1, body: { role: 'admin' } })).statusCode, 400);
  assert.equal((await w.call('adm', 'PATCH', '/users/adm', { ver: 1, body: { name: 'x' } })).statusCode, 403); // not self
  const off = await w.call('adm', 'PATCH', '/users/cli', { ver: 1, body: { status: 'disabled' } }); assert.equal(off.statusCode, 200); assert.equal(off.headers['X-Version'], '2');
  assert.equal((await w.call('adm', 'PATCH', '/users/cli', { ver: 1, body: { status: 'active' } })).statusCode, 409); // stale version
  assert.equal((await w.call('cli', 'GET', '/orgs/org-a/members', { org: A })).statusCode, 403); // disabled user: USER_NOT_ACTIVE
});
test('invites: ADM/OWNER limits, mail, resend, revoke (invited only)', async () => {
  const w = world();
  w.db.put('main', { ...G.projMap('p1'), orgId: A, state: 'active', schema_version: 1 });
  const bodyC = { email: 'New@x.com', name: 'N', role: 'client', flags: { can_view: true, can_chat: true }, projectIds: ['p1'] };
  assert.equal((await w.call('cli', 'POST', '/invites', { org: A, body: bodyC })).statusCode, 403);
  assert.equal((await w.call('own', 'POST', '/invites', { org: A, body: { ...bodyC, role: 'developer' } })).statusCode, 403);
  assert.equal((await w.call('own', 'POST', '/invites', { org: A, body: { ...bodyC, orgRole: 'owner' } })).statusCode, 403);
  assert.equal((await w.call('own', 'POST', '/invites', { org: A, body: { ...bodyC, targetOrgId: B } })).statusCode, 400);
  assert.equal((await w.call('own', 'POST', '/invites', { org: A, body: { ...bodyC, flags: { can_view: 'yes' } } })).statusCode, 400);
  const c = await w.call('own', 'POST', '/invites', { org: A, body: bodyC }); assert.equal(c.statusCode, 201); assert.equal(c.json.mailSent, true); assert.deepEqual(w.sent, ['new@x.com']);
  const id = c.json.id as string; assert.equal(id, emailHash('new@x.com'));
  assert.equal((await w.call('own', 'POST', '/invites', { org: A, body: bodyC })).statusCode, 409);
  assert.equal((await w.call('adm', 'POST', '/invites', { body: { ...bodyC, email: 'o@x.com', targetOrgId: B, orgRole: 'owner' } })).statusCode, 400); // REQ-AWS-317: no owner in AFRO org
  assert.equal((await w.call('adm', 'GET', '/invites')).json.items.length, 1);
  assert.equal((await w.call('own', 'GET', '/invites', { org: A })).statusCode, 403);
  assert.equal((await w.call('own', 'POST', `/invites/${id}:resend`, { org: A })).json.sentCount, 1);
  assert.equal((await w.call('adm', 'POST', `/invites/${id}:revoke`)).statusCode, 200);
  assert.equal((await w.call('adm', 'POST', `/invites/${id}:revoke`)).statusCode, 409);
  assert.equal((await w.call('adm', 'POST', `/invites/${id}:resend`)).statusCode, 409);
});
const sd = (db: FakeDb) => ({ ports: { tenant: () => db, global: () => db }, now: () => NOW, log: log('t') });
const preEv = (email: string, src = 'PreSignUp_SignUp', userName: string | undefined = email.trim().toLowerCase()) => ({ triggerSource: src, userName, request: { userAttributes: { email } }, response: {} as Record<string, boolean | undefined> });
const invItem = (extra: Record<string, unknown> = {}) => ({ ...G.invite(emailHash('c@x.com')), email: 'c@x.com', name: 'C', role: 'client', status: 'invited', orgId: A, orgRole: 'owner', flags: { can_view: true }, projectIds: ['p1', 'pX'], ver: 1, schema_version: 1, ...extra });
test('D4 preSignUp: only with an active matching invite, never auto-confirms', async () => {
  const db = new FakeDb();
  await assert.rejects(preSignUp(sd(db), preEv('c@x.com')), SignupRejected);
  db.put('main', invItem({ status: 'revoked' })); await assert.rejects(preSignUp(sd(db), preEv('c@x.com')), SignupRejected);
  db.put('main', invItem({ status: 'claimed' })); await assert.rejects(preSignUp(sd(db), preEv('c@x.com')), SignupRejected);
  db.put('main', invItem()); await assert.rejects(preSignUp(sd(db), preEv('c@x.com', 'PreSignUp_AdminCreateUser')), SignupRejected);
  await assert.rejects(preSignUp(sd(db), preEv('other@x.com')), SignupRejected);
  const e = await preSignUp(sd(db), preEv('C@X.com')); assert.deepEqual([e.response.autoConfirmUser, e.response.autoVerifyEmail], [false, false]);
  assert.ok(!lines.some((l) => l.includes('c@x.com')));
});
test('preSignUp: username must equal lowercase(invite e-mail); mixed-case / other / missing username is rejected, lower-case username with mixed-case attribute is accepted', async () => {
  const db = new FakeDb(); db.put('main', invItem());
  for (const u of ['C@x.com', 'other@x.com', 'c@x.com ', null as unknown as string, '']) await assert.rejects(preSignUp(sd(db), preEv('c@x.com', 'PreSignUp_SignUp', u)), SignupRejected);
  await assert.rejects(preSignUp(sd(db), preEv('C@X.com', 'PreSignUp_SignUp', 'C@X.com')), SignupRejected); // the sign-up flow must send the normalized username
  const e = await preSignUp(sd(db), preEv('C@X.com')); assert.equal(e.userName, 'c@x.com');
  assert.ok(lines.some((l) => l.includes('username_mismatch')));
});
test('lock key consistency: Verify trigger (userName) and API P0 (cognito:username / email claim) read ONE counter key; usernameOf is the lowercase e-mail', async () => {
  assert.equal(usernameOf(' A@X.com '), 'a@x.com'); assert.equal(nameHash('A@X.com'), nameHash(usernameOf('a@x.com'))); assert.equal(nameHash('A@X.com'), emailHash('a@x.com'));
  const w = world(); w.counter.m.set(nameHash('lockme@x.com'), { PK: nameHash('lockme@x.com'), failCount: 0, lockEvents: [1, 2, 3], adminLockAt: 5, lockLog: [], ver: 3 });
  const ev = (claims: Record<string, string>): HttpEvent => ({ requestContext: { http: { method: 'GET', sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub: 'lockme', email_verified: 'true', mfa_enrolled: 'true', ...claims } } } }, rawPath: '/users', headers: {} });
  for (const c of [{ email: 'lockme@x.com' } as Record<string, string>, { 'cognito:username': 'lockme@x.com', email: 'lockme@x.com' }, { username: 'LockMe@X.com', email: 'lockme@x.com' }]) { const r = await handleHttp(w.deps, ev(c)); assert.equal(r.statusCode, 403); assert.equal(JSON.parse(r.body).error.reason, 'ACCOUNT_LOCKED_ADMIN'); }
  const r2 = await handleHttp(w.deps, ev({ 'cognito:username': 'someone-else@x.com', email: 'lockme@x.com' })); assert.notEqual(JSON.parse(r2.body).error?.reason, 'ACCOUNT_LOCKED_ADMIN');
});
test('lock mail: destination comes from AdminGetUser by username; no user / no e-mail => skipped with a warn, never throws', async () => {
  const sent: string[] = []; const asked: string[] = [];
  const m = lockMailer({ userEmail: async (u) => { asked.push(u); return u === 'a@x.com' ? 'a@x.com' : null; } }, { sendLockNotice: async (to) => { sent.push(to); } }, log('lm'));
  await m.lockNotice('a@x.com', 'locked'); await m.lockNotice('gone', 'hardLocked'); assert.deepEqual(sent, ['a@x.com']); assert.deepEqual(asked, ['a@x.com', 'gone']);
});
test('Cognito admin adapter: AdminGetUser by username (no e-mail filter); UserNotFound => null', async () => {
  const seen: any[] = [];
  const mk = (e: Error | null) => cognitoAdminPort({ send: async (c: any) => { seen.push(c); if (e) throw e; return { Username: 'a@x.com', UserStatus: 'UNCONFIRMED' }; } }, { userPoolId: 'p' });
  assert.deepEqual(await mk(null).findByUsername('a@x.com'), { username: 'a@x.com', status: 'UNCONFIRMED' }); assert.equal(seen[0].constructor.name, 'AdminGetUserCommand'); assert.equal(seen[0].input.Username, 'a@x.com'); assert.equal(seen[0].input.Filter, undefined);
  assert.equal(await mk(Object.assign(new Error('x'), { name: 'UserNotFoundException' })).findByUsername('z'), null);
  await assert.rejects(mk(Object.assign(new Error('x'), { name: 'TooManyRequestsException' })).findByUsername('z'));
});
test('me.get / me.mfa.get / me.orgs.list: SELF only; orgs list is display-only and never grants an org', async () => {
  const w = world();
  const me = await w.call('cli', 'GET', '/me', { key: null }); assert.equal(me.statusCode, 200); assert.equal(me.json.sub, 'cli'); assert.equal(me.json.role, 'client'); assert.equal(me.json.adminLockAt, undefined);
  assert.equal((await w.call('ghost', 'GET', '/me', { key: null })).statusCode, 403); // no USER# => P0
  assert.deepEqual((await w.call('adm', 'GET', '/me/mfa', { key: null })).json, { enrolled: true, required: true });
  assert.deepEqual((await w.call('cli', 'GET', '/me/mfa', { key: null })).json, { enrolled: true, required: false });
  w.db.put('main', { PK: 'USER#cli', SK: 'ORG#org-a', orgRole: 'member', status: 'active' }); w.db.put('main', { PK: 'USER#cli', SK: 'ORG#org-b', orgRole: 'owner', status: 'disabled' }); // B: not active in the feed
  w.db.put('main', { PK: 'USER#cli2', SK: 'ORG#org-b', orgRole: 'member', status: 'active' });
  let l = await w.call('cli', 'GET', '/me/orgs', { key: null }); assert.equal(l.statusCode, 200); assert.deepEqual(l.json.items, [{ orgId: 'org-a', name: 'A', orgRole: 'member', active: false }]); // only mine, only active
  l = await w.call('cli', 'GET', '/me/orgs', { key: null, org: A }); assert.equal(l.json.items[0].active, true);
  assert.deepEqual((await w.call('adm', 'GET', '/me/orgs', { key: null })).json.items, []); // staff: no memberships
  // negative (N2): a forged feed entry lists the org for display, but the header is verified against T#{org}#MEMBERS
  w.db.put('main', { PK: 'USER#cli', SK: 'ORG#org-b', orgRole: 'owner', status: 'active' });
  l = await w.call('cli', 'GET', '/me/orgs', { key: null }); assert.equal(l.json.items.length, 2);
  assert.equal((await w.call('cli', 'GET', '/me/orgs', { key: null, org: B })).statusCode, 404); assert.equal((await w.call('cli', 'GET', '/orgs/org-b/members', { org: B })).statusCode, 404);
  // a disabled user gets nothing; a locked user is stopped by P0
  w.db.put('main', U('off', 'client', { status: 'disabled' })); assert.equal((await w.call('off', 'GET', '/me/orgs', { key: null })).statusCode, 403);
});
test('claimInvite copies from the invite (not the event), creates membership, is re-runnable, and fails closed without an invite', async () => {
  const db = new FakeDb(); db.put('main', invItem()); db.put('main', { ...G.projMap('p1'), orgId: A, state: 'active', schema_version: 1 }); db.put('main', { ...G.projMap('pX'), orgId: B, state: 'active' });
  const ev = { triggerSource: 'PostConfirmation_ConfirmSignUp', userName: 'c@x.com', request: { userAttributes: { sub: 'sub1', email: 'c@x.com', email_verified: 'true', 'custom:role': 'admin' } } };
  await assert.rejects(claimInvite(sd(db), { ...ev, userName: 'C@x.com' })); await assert.rejects(claimInvite(sd(db), { ...ev, userName: 'other' })); assert.equal(await db.get('main', G.user('sub1')), null); // username must be the lowercase invite e-mail
  await claimInvite(sd(db), ev); await claimInvite(sd(db), ev);
  const u = await db.get('main', G.user('sub1')); assert.equal(u?.role, 'client'); assert.equal(u?.status, 'active');
  assert.equal((await db.get('main', G.invite(emailHash('c@x.com'))))?.status, 'claimed');
  assert.equal((await db.get('main', T.member(A, 'sub1')))?.orgRole, 'owner');
  assert.ok(await db.get('main', T.projectMember(A, 'p1', 'sub1'))); assert.equal(await db.get('main', T.projectMember(A, 'pX', 'sub1')), null); // foreign-org project skipped
  assert.ok(await db.get('main', G.userProject('sub1', 'p1')));
  await assert.rejects(claimInvite(sd(new FakeDb()), ev)); assert.equal(await new FakeDb().get('main', G.user('sub1')), null);
});
test('N2 activeOrg is verified against T#{org}#MEMBERS, never the USER#/ORG# reverse-lookup copy', async () => {
  const w = world(); w.db.put('main', { PK: 'USER#cli', SK: 'ORG#org-b', orgRole: 'owner', status: 'active' });
  assert.equal((await w.call('cli', 'GET', '/orgs/org-b/members', { org: B })).statusCode, 404);
});
test('N1 projection writes a feed item only when the PROJ# map names the same org', () => {
  const rec = { table: 'main' as const, eventName: 'INSERT' as const, newImage: { PK: `T#${B}#P#p1`, SK: 'META', updatedAt: 'x', name: 'n' } };
  assert.equal(project(rec, { orgId: A, state: 'active' }), null); assert.equal(project(rec, null), null); assert.ok(project(rec, { orgId: B, state: 'active' }));
});
test('#16 broker: payload identity is ignored/rejected, caller name comes from the Lambda context', async () => {
  const calls: string[] = []; const d = { assumeTenant: async (o: string) => { calls.push(o); return { accessKeyId: 'a', secretAccessKey: 'b', sessionToken: 'c', expiration: 1 }; }, log: log('b') };
  await assert.rejects(brokerHandle(d, { kind: 'global', caller: 'api-admin' })); await assert.rejects(brokerHandle(d, { orgId: '*' }));
  await brokerHandle(d, { orgId: A, caller: 'api-admin' }); assert.deepEqual(calls, [A]);
  assert.equal(functionKeyFromContext({ functionName: 'afrocms-stg-fn-api-admin' }), 'api-admin'); assert.equal(functionKeyFromContext({ functionName: 'evil' }), null);
  const prov = createCredentialProvider({ assume: async () => ({ accessKeyId: 'a', secretAccessKey: 'b', sessionToken: 'c', expiration: 1 }) });
  await bindCredentials(prov, { functionName: 'afrocms-stg-fn-api-admin' }).global('r1');
  await assert.rejects(bindCredentials(prov, { functionName: 'afrocms-stg-fn-auth-verify' }).global('r1')); await assert.rejects(bindCredentials(prov, { functionName: 'x' }).global('r1'));
});
test('org members: B-10 owner limits, status transitions, permission generation bump', async () => {
  const w = world(); w.db.put('main', mem(A, 'own2', 'owner')); w.db.put('main', U('own2', 'client')); w.db.put('main', { ...T.project(A, 'p1'), ...{ GSI1PK: `T#${A}#PROJECTS`, GSI1SK: 'a#p1' }, archived: false, ver: 1, schema_version: 1 });
  assert.equal((await w.call('own', 'POST', '/orgs/org-a/members/own:disable', { org: A })).statusCode, 403); // self
  assert.equal((await w.call('own', 'POST', '/orgs/org-a/members/own2:disable', { org: A })).statusCode, 403); // other owner
  assert.equal((await w.call('cli', 'POST', '/orgs/org-a/members/cli:disable', { org: A })).statusCode, 403);
  assert.equal((await w.call('own', 'POST', '/orgs/org-a/members/cli:disable', { org: A })).statusCode, 200);
  assert.equal((await w.db.get('main', T.member(A, 'cli')))?.status, 'disabled'); assert.equal((await w.db.get('main', { PK: `T#${A}#P#p1`, SK: 'PERMGEN' }))?.gen, 1);
  assert.equal((await w.call('own', 'POST', '/orgs/org-a/members/cli:disable', { org: A })).statusCode, 409);
  assert.equal((await w.call('own', 'POST', '/orgs/org-a/members/cli:enable', { org: A })).statusCode, 200);
  assert.equal((await w.call('adm', 'GET', '/orgs/org-b/members')).statusCode, 200); assert.equal((await w.call('cli2', 'GET', '/orgs/org-b/members', { org: B })).statusCode, 403);
});
test('orgs.projects.create: 3 steps, deterministic id, SITEKEY# conflicts, replay; sweep removes orphans only', async () => {
  const w = world(); const key = 'create-key-000000001'; const body = { clientName: 'c', siteName: 's', siteUrl: 'https://www.Example.com/x' };
  const r = await w.call('adm', 'POST', '/orgs/org-a/projects', { key, body: { ...body, devIds: ['dev1'] } }); assert.equal(r.statusCode, 201);
  const p = deriveProjectId(A, key); assert.equal(r.json.id, p);
  assert.equal((await w.db.get('main', G.projMap(p)))?.state, 'active'); assert.equal((await w.db.get('main', G.siteKey('example.com')))?.projectId, p);
  assert.ok(await w.db.get('main', T.projectMember(A, p, 'dev1'))); assert.deepEqual((await w.db.get('main', T.project(A, p)))?.requirements, { status: 'draft', revision: 0 });
  assert.equal((await w.call('adm', 'POST', '/orgs/org-a/projects', { key, body: { ...body, devIds: ['dev1'] } })).headers['Idempotent-Replayed'], 'true');
  assert.equal((await w.call('dev1', 'POST', '/orgs/org-a/projects', { body })).statusCode, 409); // URL already used
  // orphan: reservation without META, 2h old; and one WITH a META (kept)
  const old = new Date(NOW - 2 * 3600_000).toISOString();
  w.db.put('main', { ...G.projMap('orph'), orgId: A, state: 'reserved', siteUrlKey: 'o.com', createdAt: old, GSI1PK: 'PROJ#RESERVED', GSI1SK: `${old}#orph` }); w.db.put('main', { ...G.siteKey('o.com'), projectId: 'orph' });
  w.db.put('main', { ...G.projMap('live'), orgId: A, state: 'reserved', siteUrlKey: 'l.com', createdAt: old, GSI1PK: 'PROJ#RESERVED', GSI1SK: `${old}#live` }); w.db.put('main', { ...T.project(A, 'live'), archived: false, schema_version: 1 });
  assert.deepEqual(await projectReservationSweep(sd(w.db)), { swept: 1, kept: 1 });
  assert.equal(await w.db.get('main', G.projMap('orph')), null); assert.equal(await w.db.get('main', G.siteKey('o.com')), null); assert.ok(await w.db.get('main', G.projMap('live')));
});
test('D1 projects.members.put: tenant authoritative then global copy; a retry after a failed copy step repairs it; stale version => 409', async () => {
  const w = world(); w.db.put('main', { ...G.projMap('p1'), orgId: A, state: 'active', schema_version: 1 }); w.db.put('main', { ...T.project(A, 'p1'), archived: false, ver: 1, schema_version: 1 }); w.db.put('main', { PK: `T#${A}#P#p1`, SK: 'MEMBERS', ver: 1, schema_version: 1 });
  const body = { members: [{ uid: 'cli', flags: { can_view: true, can_chat: true } }] };
  assert.equal((await w.call('own', 'PUT', '/projects/p1/members', { org: A, ver: 1, body: { members: [{ uid: 'cli2', flags: { can_view: true } }] } })).statusCode, 400); // not a member of this org
  assert.equal((await w.call('cli', 'PUT', '/projects/p1/members', { org: A, ver: 1, body })).statusCode, 403);
  const key = 'members-key-0000001'; const real = w.db.transact.bind(w.db); let n = 0;
  w.db.transact = async (ops) => { if (++n === 2) throw new Error('global step down'); return real(ops); }; // 1st = tenant Tx, 2nd = global copies+IDEM
  assert.equal((await w.call('own', 'PUT', '/projects/p1/members', { org: A, ver: 1, body, key })).statusCode, 500);
  assert.ok(await w.db.get('main', T.projectMember(A, 'p1', 'cli'))); assert.equal(await w.db.get('main', G.userProject('cli', 'p1')), null);
  const retry = await w.call('own', 'PUT', '/projects/p1/members', { org: A, ver: 1, body, key }); assert.equal(retry.statusCode, 200); assert.equal(retry.headers['X-Version'], '2');
  assert.ok(await w.db.get('main', G.userProject('cli', 'p1'))); assert.equal((await w.db.get('main', { PK: `T#${A}#P#p1`, SK: 'PERMGEN' }))?.gen, 1);
  assert.equal((await w.call('own', 'PUT', '/projects/p1/members', { org: A, ver: 1, body: { members: [] } })).statusCode, 409);
  assert.equal((await w.call('cli', 'GET', '/projects/p1/members', { org: A })).statusCode, 403); // can_view only: list is ADM/DEV/OWNER
});
test('inviteRevoked deletes the Cognito user unless an account exists', async () => {
  const del: string[] = []; const db = new FakeDb();
  const cog = { findByUsername: async (e: string) => (e === 'a@x.com' ? { username: 'ua', status: 'UNCONFIRMED' } : null), deleteUser: async (u: string) => { del.push(u); } };
  const rec = (email: string, from = 'invited', to = 'revoked') => ({ eventName: 'MODIFY', dynamodb: { OldImage: { status: { S: from } }, NewImage: { PK: { S: 'INVITE#h' }, status: { S: to }, email: { S: email } } } });
  assert.deepEqual(await inviteRevoked({ ports: sd(db).ports, cognito: cog, log: log('s') }, { Records: [rec('a@x.com'), rec('a@x.com', 'invited', 'claimed'), rec('none@x.com')] }), { deleted: 1, kept: 0, skipped: 2 });
  db.put('main', { ...U('ua', 'client', { email: 'a@x.com' }), GSI1PK: 'EMAIL#a@x.com' });
  assert.deepEqual(await inviteRevoked({ ports: sd(db).ports, cognito: cog, log: log('s') }, { Records: [rec('a@x.com')] }), { deleted: 0, kept: 1, skipped: 0 }); assert.deepEqual(del, ['ua']);
});
test('DynamoDB adapter: expressions, cancellation reasons, query cursor', async () => {
  const names = { main: 'm', audit: 'a', formAccess: 'f' };
  const t = toTransactItem({ op: 'Update', table: 'main', key: { PK: 'k', SK: 's' }, set: { x: 1 }, cond: { kind: 'attrEquals', attr: 'ver', value: 1 }, label: 'version:x' }, names) as any;
  assert.ok(t.Update.UpdateExpression.startsWith('SET') && t.Update.ConditionExpression); assert.equal(t.Update.TableName, 'm');
  assert.ok(!('ExpressionAttributeValues' in (toTransactItem({ op: 'Delete', table: 'main', key: { PK: 'k', SK: 's' }, label: 'd' }, names) as any).Delete));
  const port = dynamoDataPort({ send: async () => { throw Object.assign(new Error('x'), { name: 'TransactionCanceledException', CancellationReasons: [{ Code: 'None' }, { Code: 'ConditionalCheckFailed' }] }); } }, names);
  await assert.rejects(port.transact([{ op: 'Check', table: 'main', key: { PK: 'a', SK: 'b' }, cond: { kind: 'exists' }, label: 'x' }]), (e: any) => e.name === 'TxCanceledError' && e.reasons[0] === null && e.reasons[1] === 'ConditionalCheckFailed');
  const q = dynamoDataPort({ send: async (c: any) => ({ Items: [{ PK: 'z' }], LastEvaluatedKey: { PK: 'z', SK: 'y' }, in: c.input }) }, names);
  const r = await q.query({ table: 'main', pk: 'P', limit: 1 }); assert.ok(r.nextCursor); await assert.rejects(q.query({ table: 'main', pk: 'P', limit: 1, cursor: '!!' }));
});
test('M3: a token without any usable username claim fails closed (401), the handler never runs', async () => {
  let ran = 0; const w = world({ 'users.list': async () => { ran++; return { statusCode: 200, body: {} }; } });
  const ev: HttpEvent = { requestContext: { http: { method: 'GET', sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub: 'adm', email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: '/users', headers: {} };
  const r = await handleHttp(w.deps, ev); assert.equal(r.statusCode, 401); assert.equal(ran, 0);
});
test('L4: org idleMinutes with no activity record yet: request is allowed (no 500), the record is written; stale record => IDLE_TIMEOUT', async () => {
  const w = world(); w.db.put('main', { ...T.settings(A), mfaRequired: false, ipAllowlist: [], idleMinutes: 30, ver: 1, schema_version: 1 });
  const first = await w.call('own', 'GET', `/orgs/${A}/members`, { org: A }); assert.equal(first.statusCode, 200);
  assert.equal(w.db.tables.main.get(`${G.user('own').PK}||${G.user('own').SK}`)?.lastActivityAt, NOW);
  w.db.put('main', { ...U('own', 'client'), lastActivityAt: NOW - 31 * 60_000 });
  const idle = await w.call('own', 'GET', `/orgs/${A}/members`, { org: A }); assert.equal(idle.json.error?.reason, 'IDLE_TIMEOUT');
});
test('SEC-L4: after idle a NEW sign-in (auth_time) is allowed and refreshes the record; the OLD token stays denied; orgs without idleMinutes still refresh', async () => {
  const w = world(); w.db.put('main', { ...T.settings(A), mfaRequired: false, ipAllowlist: [], idleMinutes: 30, ver: 1, schema_version: 1 });
  const rec = () => w.db.tables.main.get(`${G.user('own').PK}||${G.user('own').SK}`)?.lastActivityAt;
  w.db.put('main', { ...U('own', 'client'), lastActivityAt: NOW - 120 * 60_000 });
  const old = await w.call('own', 'GET', `/orgs/${A}/members`, { org: A, authTime: Math.floor((NOW - 130 * 60_000) / 1000) }); assert.equal(old.json.error?.reason, 'IDLE_TIMEOUT');
  assert.equal(rec(), NOW - 120 * 60_000); // denied: not touched
  const fresh = await w.call('own', 'GET', `/orgs/${A}/members`, { org: A, authTime: Math.floor((NOW - 5 * 60_000) / 1000) }); assert.equal(fresh.statusCode, 200);
  assert.equal(rec(), NOW);
  const w2 = world(); w2.db.put('main', { ...U('own', 'client'), lastActivityAt: NOW - 120 * 60_000 });
  assert.equal((await w2.call('own', 'GET', `/orgs/${A}/members`, { org: A })).statusCode, 200);
  assert.equal(w2.db.tables.main.get(`${G.user('own').PK}||${G.user('own').SK}`)?.lastActivityAt, NOW);
});
test('SEC-L4 re-check: a fresh iat (refreshed token) without auth_time does NOT reset idle', async () => {
  const w = world(); w.db.put('main', { ...T.settings(A), mfaRequired: false, ipAllowlist: [], idleMinutes: 30, ver: 1, schema_version: 1 });
  w.db.put('main', { ...U('own', 'client'), lastActivityAt: NOW - 120 * 60_000 });
  const r = await w.call('own', 'GET', `/orgs/${A}/members`, { org: A, iat: Math.floor(NOW / 1000) });
  assert.equal(r.json.error?.reason, 'IDLE_TIMEOUT');
});
test('Tx: two operations on the same item are refused (runTx and FakeDb), like DynamoDB', async () => {
  const { runTx } = await import('../src/platform/tx.ts'); const db = new FakeDb();
  const k = { PK: 'a', SK: 'b' };
  await assert.rejects(runTx(db, [{ op: 'Put', table: 'main', item: { ...k }, label: 'x' }, { op: 'Check', table: 'main', key: k, cond: { kind: 'exists' }, label: 'y' }]), (e: Error) => e.name === 'KeyError');
  await assert.rejects(db.transact([{ op: 'Put', table: 'main', item: { ...k }, label: 'x' }, { op: 'Delete', table: 'main', key: k, label: 'y' }]), (e: Error) => e.name === 'KeyError');
});
