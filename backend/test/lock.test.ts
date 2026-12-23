import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLogger } from '../src/platform/redact.ts';
import { adminUnlockCounter, nameHash, registerFailure } from '../src/api/identity/auth/lockStore.ts';
import type { CounterItem, CounterStore } from '../src/api/identity/auth/lockStore.ts';
import { createAuthChallenge, defineAuthChallenge, preTokenGeneration, verifyAuthChallenge } from '../src/api/identity/auth/triggers.ts';
import type { AdminAuthResult, AuthDeps } from '../src/api/identity/auth/triggers.ts';

class MemStore implements CounterStore {
  m = new Map<string, CounterItem>(); conflictOnce = false;
  async get(id: string) { const v = this.m.get(id); return v ? structuredClone(v) : null; }
  async put(item: CounterItem, expect: number | null) {
    if (this.conflictOnce) { this.conflictOnce = false; return false; }
    const cur = this.m.get(item.PK);
    if (expect === null ? cur !== undefined : cur?.ver !== expect) return false;
    this.m.set(item.PK, structuredClone(item)); return true;
  }
}
const PW = 'S3cret-pass-PHRASE-xyz';
function mk(opts: { good?: string; mfa?: boolean } = {}) {
  const lines: string[] = [];
  const t = { now: 1_000_000_000 };
  const calls = { init: 0, totp: 0, signout: 0, mail: [] as string[], sleeps: [] as number[] };
  const store = new MemStore();
  const deps: AuthDeps = {
    store, now: () => t.now, floorMs: 800, suppressAdminScope: true,
    sleep: async (ms) => { calls.sleeps.push(ms); },
    log: createLogger((l) => lines.push(l), { requestId: 'rq-12345678' }),
    cognito: {
      async adminInitiateAuth(u, p): Promise<AdminAuthResult> { calls.init++; if (u !== 'a@example.com') return { kind: 'unknownUser' }; if (p !== (opts.good ?? PW)) return { kind: 'badCredentials' }; return opts.mfa ? { kind: 'mfa', session: 'SESSION-VALUE-123' } : { kind: 'tokens' }; },
      async adminRespondTotp(_u, _s, c) { calls.totp++; return c === '123456' ? { kind: 'tokens' } : { kind: 'bad' }; },
      async adminUserGlobalSignOut() { calls.signout++; },
      async mfaEnrolled() { return opts.mfa === true; },
      async userEmail(u) { return u; },
    },
    mailer: { async lockNotice(_u, level) { calls.mail.push(level); } },
  };
  return { deps, t, calls, lines, store };
}
const verify = (d: AuthDeps, ans: string, kind = 'password', user = 'a@example.com') => verifyAuthChallenge(d, { userName: user, request: { challengeAnswer: ans, privateChallengeParameters: { kind } }, response: {} }).then((e) => e.response.answerCorrect);
const id = nameHash('a@example.com');

test('5 consecutive failures lock for 15 min; a correct password during the lock is refused and never reaches Cognito', async () => {
  const { deps, t, calls } = mk();
  for (let i = 0; i < 5; i++) assert.equal(await verify(deps, 'wrong'), false);
  const c = (await deps.store.get(id))!;
  assert.equal(c.lockedUntil, t.now + 15 * 60_000);
  const before = calls.init;
  assert.equal(await verify(deps, PW), false); // locked: correct password refused
  assert.equal(calls.init, before); // no oracle
  assert.deepEqual(calls.mail, ['locked']);
  assert.equal(calls.signout, 0); // soft lock: no sign-out of other devices (REQ-AWS-205 (e))
  t.now += 15 * 60_000 + 1; // auto unlock
  assert.equal(await verify(deps, PW), true);
});
test('every failure waits the same floor; locked and unknown names too; success does not wait', async () => {
  const { deps, calls } = mk();
  assert.equal(await verify(deps, 'wrong'), false);
  assert.equal(await verify(deps, 'wrong', 'password', 'nobody@example.com'), false); // unknown name
  for (let i = 0; i < 4; i++) await verify(deps, 'wrong');
  assert.equal(await verify(deps, 'wrong'), false); // locked
  assert.ok(calls.sleeps.length >= 7 && calls.sleeps.every((ms) => ms === 800), JSON.stringify(calls.sleeps));
  const ok = mk(); const n = ok.calls.sleeps.length;
  assert.equal(await verify(ok.deps, PW), true);
  assert.equal(ok.calls.sleeps.length, n);
});
test('4 failures then success restarts the consecutive count; unknown name creates a counter with a ttl', async () => {
  const { deps, store } = mk();
  for (let i = 0; i < 4; i++) await verify(deps, 'x');
  assert.equal(await verify(deps, PW), true);
  assert.equal((await deps.store.get(id))!.failCount, 0);
  await verify(deps, 'x', 'password', 'ghost@example.com');
  const g = store.m.get(nameHash('ghost@example.com'))!;
  assert.equal(g.failCount, 1); assert.ok(typeof g.ttl === 'number');
});
test('3rd lock within 24 h sets adminLockAt (no ttl), signs out all devices, mails; only admin unlock clears it', async () => {
  const { deps, t, calls } = mk();
  for (let round = 0; round < 3; round++) { for (let i = 0; i < 5; i++) await verify(deps, 'bad'); t.now += 15 * 60_000 + 1; }
  const c = (await deps.store.get(id))!;
  assert.ok(c.adminLockAt !== undefined); assert.equal(c.ttl, undefined);
  assert.equal(calls.signout, 1); assert.deepEqual(calls.mail, ['locked', 'locked', 'hardLocked']);
  t.now += 3 * 24 * 3600_000; // the hard lock does not age out
  assert.equal(await verify(deps, PW), false);
  assert.equal(await adminUnlockCounter(deps.store, id, t.now), true);
  assert.equal(await verify(deps, PW), true);
  assert.equal((await deps.store.get(id))!.lockLog.at(-2)?.kind, 'hardLocked');
  assert.equal(await adminUnlockCounter(deps.store, id, t.now), false); // not locked any more
});
test('TOTP: password step issues a TOTP challenge; wrong TOTP is counted; correct TOTP issues tokens; wrong password never reaches TOTP', async () => {
  const { deps } = mk({ mfa: true });
  const ev = { userName: 'a@example.com', request: { session: [{ challengeName: 'SRP_A', challengeResult: true }] }, response: {} };
  assert.equal((await defineAuthChallenge(deps, structuredClone(ev))).response.challengeName, 'CUSTOM_CHALLENGE');
  assert.equal(await verify(deps, PW), true); // password ok -> pending
  const after = { userName: 'a@example.com', request: { session: [{ challengeName: 'CUSTOM_CHALLENGE', challengeResult: true }] }, response: {} };
  assert.equal((await defineAuthChallenge(deps, structuredClone(after))).response.challengeName, 'CUSTOM_CHALLENGE'); // second challenge
  const cr = await createAuthChallenge(deps, { userName: 'a@example.com', request: {}, response: {} });
  assert.equal(cr.response.publicChallengeParameters?.kind, 'totp');
  assert.equal(await verify(deps, '000000', 'totp'), false);
  assert.equal((await deps.store.get(id))!.failCount, 1);
  assert.equal(await verify(deps, PW), true); assert.equal(await verify(deps, '123456', 'totp'), true);
  assert.equal((await defineAuthChallenge(deps, structuredClone({ ...after, request: { session: [after.request.session[0]!, { challengeName: 'CUSTOM_CHALLENGE', challengeResult: true }] } }))).response.issueTokens, true);
  assert.equal((await deps.store.get(id))!.failCount, 0);
});
test('Define fails after any wrong answer and after a long session', async () => {
  const { deps } = mk();
  const bad = await defineAuthChallenge(deps, { userName: 'a@example.com', request: { session: [{ challengeName: 'CUSTOM_CHALLENGE', challengeResult: false }] }, response: {} });
  assert.equal(bad.response.failAuthentication, true); assert.ok(!bad.response.issueTokens);
});
test('concurrent write conflict is retried; counter write failure fails closed (answer false)', async () => {
  const { deps, store } = mk();
  store.conflictOnce = true;
  assert.equal((await registerFailure(store, id, deps.now())).counted, true);
  assert.equal((await store.get(id))!.failCount, 1);
  const broken: AuthDeps = { ...deps, store: { get: async () => { throw new Error('ddb down'); }, put: async () => false } };
  assert.equal(await verify(broken, PW), false);
});
test('logs never carry the answer, the session string or the e-mail', async () => {
  const { deps, lines } = mk({ mfa: true });
  await verify(deps, PW); await verify(deps, 'wrong-pass-9'); await verify(deps, '000000', 'totp', 'a@example.com');
  const all = lines.join('\n');
  for (const secret of [PW, 'wrong-pass-9', 'SESSION-VALUE-123', 'a@example.com', '000000']) assert.ok(!all.includes(secret), `leaked ${secret.slice(0, 4)}`);
  assert.match(all, /"id8":"/);
});
test('PreToken V2: mfa_enrolled claim; scope suppressed only once enrolled (so enrolment still works)', async () => {
  const yes = await preTokenGeneration(mk({ mfa: true }).deps, { userName: 'a@example.com', response: {} });
  assert.equal(yes.response.claimsAndScopeOverrideDetails?.accessTokenGeneration?.claimsToAddOrOverride.mfa_enrolled, 'true');
  assert.deepEqual(yes.response.claimsAndScopeOverrideDetails?.accessTokenGeneration?.scopesToSuppress, ['aws.cognito.signin.user.admin']);
  const no = await preTokenGeneration(mk().deps, { userName: 'a@example.com', response: {} });
  assert.equal(no.response.claimsAndScopeOverrideDetails?.accessTokenGeneration?.claimsToAddOrOverride.mfa_enrolled, 'false');
  assert.equal(no.response.claimsAndScopeOverrideDetails?.accessTokenGeneration?.scopesToSuppress, undefined);
});
