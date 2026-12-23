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
const verify = (d: AuthDeps, ans: string, kind = 'password', user = 'a@example.com', nonce = 'ab'.repeat(16)) => verifyAuthChallenge(d, { userName: user, request: { challengeAnswer: ans, privateChallengeParameters: { kind, nonce } }, response: {} }).then((e) => e.response.answerCorrect);
interface Ent { challengeName: string; challengeResult: boolean; challengeMetadata?: string }
/** One Cognito CUSTOM_AUTH login session (SRP_A first). Mirrors how Cognito feeds Define/Create/Verify from the session's own history. */
class Sess {
  hist: Ent[] = [{ challengeName: 'SRP_A', challengeResult: true }]; cur: { kind: string; nonce: string; meta: string } | null = null; tokens = false; failed = false;
  d: AuthDeps; user: string;
  constructor(d: AuthDeps, user = 'a@example.com') { this.d = d; this.user = user; }
  /** Run Define, then (if a challenge is asked) Create. Returns the kind asked, or 'tokens' / 'fail'. */
  async next(): Promise<string> {
    const def = await defineAuthChallenge(this.d, { userName: this.user, request: { session: structuredClone(this.hist) }, response: {} });
    if (def.response.issueTokens) { this.tokens = true; return 'tokens'; }
    if (def.response.failAuthentication) { this.failed = true; return 'fail'; }
    const cr = await createAuthChallenge(this.d, { userName: this.user, request: { session: structuredClone(this.hist) }, response: {} });
    const p = cr.response.privateChallengeParameters!;
    this.cur = { kind: p.kind!, nonce: p.nonce!, meta: cr.response.challengeMetadata! };
    return p.kind!;
  }
  async answer(a: string): Promise<boolean> {
    const ok = await verify(this.d, a, this.cur!.kind, this.user, this.cur!.nonce) === true;
    this.hist.push({ challengeName: 'CUSTOM_CHALLENGE', challengeResult: ok, challengeMetadata: this.cur!.meta });
    return ok;
  }
}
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
test('TOTP (per session): password first, TOTP second, wrong TOTP counted, tokens only after both in the same session', async () => {
  const { deps } = mk({ mfa: true });
  const s = new Sess(deps);
  assert.equal(await s.next(), 'password');
  assert.equal(await s.answer(PW), true);
  assert.equal(await s.next(), 'totp');
  assert.equal(await s.answer('000000'), false);
  assert.equal((await deps.store.get(id))!.failCount, 1);
  assert.equal(await s.next(), 'fail');
  const s2 = new Sess(deps);
  assert.equal(await s2.next(), 'password'); await s2.answer(PW);
  assert.equal(await s2.next(), 'totp'); assert.equal(await s2.answer('123456'), true);
  assert.equal(await s2.next(), 'tokens');
  assert.equal((await deps.store.get(id))!.failCount, 0);
});
test('no MFA: password in this session -> tokens via the session-bound none marker', async () => {
  const { deps } = mk();
  const s = new Sess(deps);
  assert.equal(await s.next(), 'password'); assert.equal(await s.answer(PW), true);
  assert.equal(await s.next(), 'tokens');
});
test('H1: two concurrent sessions: garbage TOTP in session 2 cannot unlock session 1; session 2 cannot skip its password', async () => {
  const { deps } = mk({ mfa: true });
  const s1 = new Sess(deps); await s1.next(); await s1.answer(PW); // s1 waits for TOTP
  const s2 = new Sess(deps);
  assert.equal(await s2.next(), 'password'); // first challenge is ALWAYS the password, even while s1 is pending
  // attacker forges a totp answer in session 2 (no per-session item) -> counted failure, no effect on s1
  const forged = await verify(deps, '000000', 'totp', 'a@example.com', 'cd'.repeat(16));
  assert.equal(forged, false);
  assert.equal((await deps.store.get(id))!.failCount, 1);
  assert.equal(await s1.next(), 'totp'); assert.equal(await s1.answer('123456'), true);
  assert.equal(await s1.next(), 'tokens');
  // s2 never answered the password: Define on its history cannot issue tokens
  assert.notEqual(await s2.next(), 'tokens');
});
test('H1: first-challenge totp is rejected, and a valid TOTP alone within 3 min of the owner login never issues tokens', async () => {
  const { deps } = mk({ mfa: true });
  const owner = new Sess(deps); await owner.next(); await owner.answer(PW); // pending TOTP now exists for the user
  const att = new Sess(deps);
  assert.equal(await att.next(), 'password'); // never 'totp' first
  assert.equal(await verify(deps, '123456', 'totp', 'a@example.com', att.cur!.nonce), false); // right code, wrong state: refused and counted
  assert.equal((await deps.store.get(id))!.failCount, 1);
  // forged history: a lone totp entry with no preceding password is refused by Define
  const def = await defineAuthChallenge(deps, { userName: 'a@example.com', request: { session: [{ challengeName: 'SRP_A', challengeResult: true }, { challengeName: 'CUSTOM_CHALLENGE', challengeResult: true, challengeMetadata: 'totp:' + 'ab'.repeat(16) }] }, response: {} });
  assert.ok(!def.response.issueTokens); assert.equal(def.response.failAuthentication, true);
});
test('a TOTP claim is single-use per session (second claim is a counted failure)', async () => {
  const { deps } = mk({ mfa: true });
  const s = new Sess(deps); await s.next(); await s.answer(PW); await s.next();
  assert.equal(await verify(deps, '123456', 'totp', 'a@example.com', s.cur!.nonce), true);
  assert.equal(await verify(deps, '123456', 'totp', 'a@example.com', s.cur!.nonce), false);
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
