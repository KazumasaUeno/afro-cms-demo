// AWS ログイン（Cognito CUSTOM_AUTH）の通信・状態の遷移・トークンの保存。実行: npm run test:unit（通信しない）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCognito, CognitoError, otpauthUri } from '../../src/aws/auth/cognito.ts';
import { afterPassword, afterTotp, failureText, isSixDigits, LOGIN_FAILED_TEXT, CODE_FAILED_TEXT, NETWORK_TEXT } from '../../src/aws/auth/machine.ts';
import { createTokenStore, needsRefresh, pendingReplayable, PENDING_MAX_AGE_MS, SESSION_END_TEXT } from '../../src/aws/auth/tokenStore.ts';
import { pickActiveOrg, hasOrgChoice } from '../../src/aws/org.ts';
import { signUpMessage, SIGNUP_BAD_CODE, SIGNUP_NO_INVITE } from '../../src/aws/auth/signup.ts';
import { awsPasswordOk, AWS_PASSWORD_TEXT } from '../../src/aws/auth/passwordPolicy.ts';
import { authErrorMessage } from '../../src/live/authErrors.ts';

const ok = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
const ng = (type, status = 400) => ({ ok: false, status, text: async () => JSON.stringify({ __type: type, message: 'secret detail' }) });
function cog(replies) {
  const calls = [];
  const c = createCognito({ region: 'ap-northeast-1', clientId: 'CID', now: () => 1_000_000, fetchFn: async (url, init) => { calls.push({ url, target: init.headers['X-Amz-Target'], body: JSON.parse(init.body) }); const r = replies.shift(); if (r instanceof Error) throw r; return r; } });
  return { c, calls };
}
const AUTH = { IdToken: 'I', AccessToken: 'A', RefreshToken: 'R', ExpiresIn: 3600 };

test('password then 6-digit code (CUSTOM_AUTH protocol of the define/create/verify triggers)', async () => {
  const { c, calls } = cog([
    ok({ ChallengeName: 'CUSTOM_CHALLENGE', Session: 's1', ChallengeParameters: { kind: 'password' } }),
    ok({ ChallengeName: 'CUSTOM_CHALLENGE', Session: 's2', ChallengeParameters: { kind: 'totp' } }),
    ok({ AuthenticationResult: AUTH }),
  ]);
  const ch = await c.start('a@b.jp');
  assert.deepEqual(calls[0].body, { AuthFlow: 'CUSTOM_AUTH', ClientId: 'CID', AuthParameters: { USERNAME: 'a@b.jp' } });
  assert.equal(calls[0].target, 'AWSCognitoIdentityProviderService.InitiateAuth');
  assert.equal(calls[0].url, 'https://cognito-idp.ap-northeast-1.amazonaws.com/');
  const s2 = await c.answer('a@b.jp', ch, 'pw');
  assert.equal(s2.kind, 'challenge');
  assert.deepEqual(calls[1].body.ChallengeResponses, { USERNAME: 'a@b.jp', ANSWER: 'pw' });
  assert.equal(calls[1].body.Session, 's1');
  const s3 = await c.answer('a@b.jp', s2.challenge, '123456');
  assert.equal(calls[2].body.Session, 's2');
  assert.equal(s3.kind, 'tokens');
  assert.equal(s3.tokens.idToken, 'I');
  assert.equal(s3.tokens.expiresAt, 1_000_000 + 3600_000);
});

test('every Cognito rejection is the same kind (no oracle); offline is separate', async () => {
  for (const t of ['NotAuthorizedException', 'UserNotFoundException', 'PasswordAttemptsExceeded', 'CodeMismatchException', 'TooManyRequestsException']) {
    const { c } = cog([ng(t)]);
    await assert.rejects(c.start('x'), (e) => e instanceof CognitoError && e.kind === 'rejected' && failureText(e, 'password') === LOGIN_FAILED_TEXT && failureText(e, 'code') === CODE_FAILED_TEXT);
  }
  const { c } = cog([new TypeError('x')]);
  await assert.rejects(c.start('x'), (e) => e.kind === 'network' && failureText(e, 'password') === NETWORK_TEXT);
  assert.equal(authErrorMessage({ code: 'auth/invalid-credential' }), LOGIN_FAILED_TEXT); // the screen text is the existing single one
  assert.equal(authErrorMessage({ code: 'aws/bad-code' }), CODE_FAILED_TEXT);
});

test('state machine: password -> totp | enroll | done', () => {
  const tokens = { idToken: 'I', accessToken: 'A', expiresAt: 1 };
  const totp = afterPassword('a@b.jp', { kind: 'challenge', challenge: { session: 's', kind: 'totp' } });
  assert.equal(totp.kind, 'totp');
  assert.equal(afterPassword('a', { kind: 'tokens', tokens }, { enrolled: false, required: true }).kind, 'enroll');
  assert.equal(afterPassword('a', { kind: 'tokens', tokens }, { enrolled: true, required: true }).kind, 'done');
  assert.equal(afterPassword('a', { kind: 'tokens', tokens }, { enrolled: false, required: false }).kind, 'done');
  assert.equal(afterPassword('a', { kind: 'challenge', challenge: { session: 's', kind: 'password' } }).kind, 'credentials');
  assert.equal(afterTotp({ kind: 'tokens', tokens }).kind, 'done');
  assert.equal(afterTotp({ kind: 'challenge', challenge: { session: 's', kind: 'totp' } }).kind, 'credentials');
  assert.deepEqual(['123456', '12345', '12345a', ''].map(isSixDigits), [true, false, false, false]);
});

test('enrolment calls: associate -> verify -> SetUserMFAPreference; refresh keeps the refresh token', async () => {
  const { c, calls } = cog([ok({ SecretCode: 'SEC' }), ok({ Status: 'SUCCESS' }), ok({}), ok({ AuthenticationResult: { IdToken: 'I2', AccessToken: 'A2', ExpiresIn: 60 } })]);
  assert.equal(await c.associateTotp('A'), 'SEC');
  await c.verifyTotp('A', '123456');
  assert.deepEqual(calls.map((x) => x.target.split('.').pop()), ['AssociateSoftwareToken', 'VerifySoftwareToken', 'SetUserMFAPreference']);
  assert.deepEqual(calls[2].body.SoftwareTokenMfaSettings, { Enabled: true, PreferredMfa: true });
  const t = await c.refresh('R');
  assert.equal(t.refreshToken, 'R');
  assert.equal(calls[3].body.AuthFlow, 'REFRESH_TOKEN_AUTH');
  const bad = cog([ok({ Status: 'ERROR' })]);
  await assert.rejects(bad.c.verifyTotp('A', '000000'));
  assert.match(otpauthUri('SEC', 'a@b.jp', 'AFRO CMS'), /^otpauth:\/\/totp\/AFRO%20CMS:a%40b\.jp\?secret=SEC&issuer=AFRO%20CMS/);
});

function mem() { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), m }; }

test('token store: remember picks the storage; pending input survives for after the re-login', () => {
  const local = mem(); const session = mem();
  const s = createTokenStore(local, session);
  const t = { idToken: 'I', accessToken: 'A', refreshToken: 'R', expiresAt: 5 };
  s.save(t, false);
  assert.equal(local.m.size, 0);
  assert.deepEqual(s.load(), { tokens: t, remember: false });
  s.save(t, true);
  assert.equal(session.getItem('aws.tokens'), null);
  assert.equal(s.load().remember, true);
  s.stashPending({ method: 'GET', path: '/g' }, 'u1', 1000);
  assert.equal(s.takePending(), null); // a GET never takes the slot
  s.stashPending({ method: 'PUT', path: '/p', body: { a: 1 } }, 'u1', 1000);
  assert.deepEqual(s.takePending(), { method: 'PUT', path: '/p', body: { a: 1 }, sub: 'u1', ts: 1000 });
  assert.equal(s.takePending(), null);
  s.clear();
  assert.equal(s.load(), null);
  local.setItem('aws.tokens', '{broken');
  assert.equal(s.load(), null);
  assert.equal(needsRefresh({ expiresAt: 100_000 }, 50_000), true);
  assert.equal(needsRefresh({ expiresAt: 200_000 }, 50_000), false);
  assert.match(SESSION_END_TEXT.idle, /元の画面に戻ります/);
});

test('company switcher: shown only with 2+ companies; saved company kept if still a member', () => {
  const orgs = [{ orgId: 'o1', name: 'A', orgRole: 'owner' }, { orgId: 'o2', name: 'B', orgRole: 'member' }];
  assert.equal(pickActiveOrg(orgs, 'o2'), 'o2');
  assert.equal(pickActiveOrg(orgs, 'gone'), 'o1');
  assert.equal(pickActiveOrg([], undefined), undefined);
  assert.equal(hasOrgChoice(null), false);
  assert.equal(hasOrgChoice({ orgs: [orgs[0]], activeOrg: 'o1', setActiveOrg() {} }), false);
  assert.equal(hasOrgChoice({ orgs, activeOrg: 'o1', setActiveOrg() {} }), true);
});

test('invited sign-up: SignUp (email + name) -> ConfirmSignUp -> Resend use the signup-only client; failures map to the screen texts', async () => {
  const calls = [];
  const rep = [ok({}), ok({}), ok({}), ng('UserLambdaValidationException'), ng('UsernameExistsException'), ng('CodeMismatchException'), ng('ExpiredCodeException'), ng('InvalidPasswordException')];
  const c = createCognito({ region: 'ap-northeast-1', clientId: 'CID', signupClientId: 'SID', fetchFn: async (url, init) => { calls.push({ target: init.headers['X-Amz-Target'], body: JSON.parse(init.body) }); return rep.shift(); } });
  await c.signUp('a@b.jp', '山田 太郎', 'password1');
  await c.confirmSignUp('a@b.jp', '123456');
  await c.resendCode('a@b.jp');
  assert.deepEqual(calls[0], { target: 'AWSCognitoIdentityProviderService.SignUp', body: { ClientId: 'SID', Username: 'a@b.jp', Password: 'password1', UserAttributes: [{ Name: 'email', Value: 'a@b.jp' }, { Name: 'name', Value: '山田 太郎' }] } });
  assert.deepEqual(calls[1], { target: 'AWSCognitoIdentityProviderService.ConfirmSignUp', body: { ClientId: 'SID', Username: 'a@b.jp', ConfirmationCode: '123456' } });
  assert.deepEqual(calls[2], { target: 'AWSCognitoIdentityProviderService.ResendConfirmationCode', body: { ClientId: 'SID', Username: 'a@b.jp' } });
  const texts = [];
  for (let i = 0; i < 5; i++) { try { await c.signUp('a@b.jp', 'n', 'p'); } catch (e) { texts.push(signUpMessage(e)); } }
  assert.equal(texts[0], SIGNUP_NO_INVITE);
  assert.equal(texts[1], SIGNUP_NO_INVITE); // exists = the same text as no invite (no enumeration)
  assert.equal(texts[2], SIGNUP_BAD_CODE);
  assert.equal(texts[3], SIGNUP_BAD_CODE);
  assert.equal(texts[4], AWS_PASSWORD_TEXT);
  assert.equal(signUpMessage(new CognitoError('network')), authErrorMessage({ code: 'auth/network-request-failed' }));
});

test('AWS password policy mirrors the pool: 12+, lower, upper, digit, symbol', () => {
  assert.equal(awsPasswordOk('Abcdefgh1234'), false);
  assert.equal(awsPasswordOk('Abcdefgh123!'), true);
  assert.equal(awsPasswordOk('Abc1234!'), false);
  assert.equal(awsPasswordOk('abcdefgh123!'), false);
  assert.equal(awsPasswordOk('Abcdefgh123 '), false); // a space is not a Cognito symbol
  assert.equal(awsPasswordOk('Abcdefgh123あ'), false); // nor is a non-ASCII character
  assert.equal(awsPasswordOk('Abcdefgh123_'), true);
});

test('pending replay: same person, within 10 minutes, a write only (security M6)', () => {
  const p = { method: 'PUT', path: '/p', sub: 'u1', ts: 1000 };
  assert.equal(pendingReplayable(p, 'u1', 1000 + PENDING_MAX_AGE_MS), true);
  assert.equal(pendingReplayable(p, 'u1', 1001 + PENDING_MAX_AGE_MS), false);
  assert.equal(pendingReplayable(p, 'u2', 2000), false);
  assert.equal(pendingReplayable({ ...p, sub: undefined }, 'u1', 2000), false);
  assert.equal(pendingReplayable({ ...p, method: 'GET' }, 'u1', 2000), false);
  assert.equal(pendingReplayable(null, 'u1', 2000), false);
});
