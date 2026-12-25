// stg-only login / API E2E (API level; no browser). Re-runnable. Contains NO secrets.
// Run from anywhere:  AWS_PROFILE=afro-cms-stg E2E_DIR=<dir outside any repo> node backend/scripts/stg-e2e/stg-e2e.mjs
// Account guard: refuses to run unless STS says 226609361066 (stg). Test passwords / TOTP secrets live ONLY in $E2E_DIR/state.json.
// Output never prints e-mail addresses, passwords, codes, tokens or response bodies (status + error code only).
// Test accounts use the REAL Cognito SignUp (PreSignUp checks the INVITE#), then AdminConfirmSignUp (+ email_verified) instead of the mailed code => PostConfirmation(claimInvite) runs for real.
// NOTE: AdminCreateUser is rejected by PreSignUp by design (triggerSource != PreSignUp_SignUp), so it cannot be used. SignUp makes Cognito (COGNITO_DEFAULT) mail a code to the address: addresses are plus-variants of the stg SES identity only.
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CognitoIdentityProviderClient, AdminUpdateUserAttributesCommand, AdminConfirmSignUpCommand, AdminGetUserCommand } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { LambdaClient, GetFunctionConfigurationCommand, InvokeCommand } from '@aws-sdk/client-lambda';

const STG = '226609361066', REGION = 'ap-northeast-1', PREFIX = 'afrocms-stg';
const DIR = process.env.E2E_DIR; if (!DIR) throw new Error('E2E_DIR required');
mkdirSync(DIR, { recursive: true });
const STATE = join(DIR, 'state.json');
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {};
const save = () => writeFileSync(STATE, JSON.stringify(state));
const aws = (...a) => execFileSync('aws', [...a, '--region', REGION, '--output', 'json'], { encoding: 'utf8', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const rec = (id, ok, note) => { results.push({ id, ok }); console.log(`${ok === null ? 'NOT TESTED' : ok ? 'PASS' : 'FAIL'}  ${id}${note ? '  ' + note : ''}`); };

// ---- guards + wiring
const acct = JSON.parse(aws('sts', 'get-caller-identity')).Account;
if (acct !== STG) throw new Error('not the stg account');
const out = (stack) => Object.fromEntries(JSON.parse(aws('cloudformation', 'describe-stacks', '--stack-name', `${PREFIX}-${stack}`)).Stacks[0].Outputs.map((o) => [o.OutputKey, o.OutputValue]));
const API = out('api').ApiUrl.replace(/\/$/, '') + '/v1';
const { PoolId: POOL, AppClientId: CLIENT, SignupClientId: SIGNUP_CLIENT } = out('auth');
const lam = new LambdaClient({ region: REGION });
const env = (await lam.send(new GetFunctionConfigurationCommand({ FunctionName: `${PREFIX}-fn-api-identity` }))).Environment.Variables;
const MAIL = env.MAIL_FROM; // never printed
const [mlocal, mdomain] = MAIL.split('@');
const plus = (tag) => `${mlocal}+${tag}@${mdomain}`.toLowerCase(); // only addresses derived from the stg SES identity
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));
// Break-glass (stg, user-approved, bootstrap only): explicit creds from BG_* env, used ONLY for the 2 cms-main writes below.
const ddbBG = process.env.BG_AK ? DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION, credentials: { accessKeyId: process.env.BG_AK, secretAccessKey: process.env.BG_SK, sessionToken: process.env.BG_ST } })) : ddb;
const cog = new CognitoIdentityProviderClient({ region: REGION });
const MAIN = env.MAIN_TABLE, COUNTER = env.COUNTER_TABLE;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const nameHash = (u) => sha(u.trim().toLowerCase());

// ---- TOTP (RFC 6238, SHA1, 6 digits)
const b32 = (s) => { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const c of s.replace(/=+$/, '').toUpperCase()) bits += A.indexOf(c).toString(2).padStart(5, '0'); const b = []; for (let i = 0; i + 8 <= bits.length; i += 8) b.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(b); };
const totp = (secret, t = Date.now()) => { const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(t / 30000))); const h = createHmac('sha1', b32(secret)).update(c).digest(); const o = h[19] & 15; return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, '0'); };
const nextStep = async () => { const ms = 30000 - (Date.now() % 30000); await sleep(ms + 1500); }; // a TOTP step is not reusable: wait for a fresh one

// ---- Cognito IdP JSON API (same protocol as src/aws/auth/cognito.ts)
async function idp(target, payload) {
  const r = await fetch(`https://cognito-idp.${REGION}.amazonaws.com/`, { method: 'POST', headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': `AWSCognitoIdentityProviderService.${target}` }, body: JSON.stringify(payload) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(String(b.__type ?? 'idp').split('#').pop()); e.status = r.status; throw e; }
  return b;
}
/** CUSTOM_AUTH login. Returns {idToken, accessToken, refreshToken} or throws (message = Cognito error type). totpSecret only when MFA is enrolled. */
async function login(username, password, totpSecret) {
  let b = await idp('InitiateAuth', { AuthFlow: 'CUSTOM_AUTH', ClientId: CLIENT, AuthParameters: { USERNAME: username } });
  if (b.ChallengeParameters?.kind !== 'password') throw new Error('UnexpectedChallenge');
  b = await idp('RespondToAuthChallenge', { ChallengeName: 'CUSTOM_CHALLENGE', ClientId: CLIENT, Session: b.Session, ChallengeResponses: { USERNAME: username, ANSWER: password } });
  if (b.ChallengeParameters?.kind === 'totp') {
    if (!totpSecret) throw new Error('TotpRequired');
    b = await idp('RespondToAuthChallenge', { ChallengeName: 'CUSTOM_CHALLENGE', ClientId: CLIENT, Session: b.Session, ChallengeResponses: { USERNAME: username, ANSWER: totp(totpSecret) } });
  }
  const a = b.AuthenticationResult; if (!a) throw new Error('NoTokens');
  return { idToken: a.IdToken, accessToken: a.AccessToken, refreshToken: a.RefreshToken };
}
async function enrollTotp(accessToken) {
  const s = (await idp('AssociateSoftwareToken', { AccessToken: accessToken })).SecretCode;
  const v = await idp('VerifySoftwareToken', { AccessToken: accessToken, UserCode: totp(s), FriendlyDeviceName: 'e2e' });
  if (v.Status !== 'SUCCESS') throw new Error('VerifyFailed');
  await idp('SetUserMFAPreference', { AccessToken: accessToken, SoftwareTokenMfaSettings: { Enabled: true, PreferredMfa: true } });
  return s;
}

// ---- API
async function api(method, path, { token, body, headers = {}, write } = {}) {
  const h = { 'content-type': 'application/json', ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  if ((write ?? method !== 'GET') && !h['Idempotency-Key']) h['Idempotency-Key'] = randomUUID();
  const r = await fetch(API + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let j = {}; try { j = text ? JSON.parse(text) : {}; } catch { /* */ }
  return { status: r.status, j, ver: r.headers.get('x-version'), code: j?.error?.code ?? j?.code, reason: j?.error?.reason ?? j?.reason };
}
const tag = (r) => `${r.status}${r.code ? ' ' + r.code : ''}${r.reason ? '/' + r.reason : ''}`;
const check = (id, r, want) => { const ok = [].concat(want).includes(r.status); rec(id, ok, tag(r)); return ok; };

async function invokeFn(name, event) {
  const r = await lam.send(new InvokeCommand({ FunctionName: `${PREFIX}-fn-${name}`, Payload: Buffer.from(JSON.stringify(event)) }));
  return { error: r.FunctionError ?? null, payload: Buffer.from(r.Payload ?? []).toString('utf8') };
}
async function signUpConfirm(email, pw) {
  await idp('SignUp', { ClientId: SIGNUP_CLIENT, Username: email, Password: pw, UserAttributes: [{ Name: 'email', Value: email }] });
  await cog.send(new AdminUpdateUserAttributesCommand({ UserPoolId: POOL, Username: email, UserAttributes: [{ Name: 'email_verified', Value: 'true' }] }));
  await cog.send(new AdminConfirmSignUpCommand({ UserPoolId: POOL, Username: email }));
  const u = await cog.send(new AdminGetUserCommand({ UserPoolId: POOL, Username: email }));
  return u.UserAttributes.find((a) => a.Name === 'sub').Value;
}
const strongPw = () => `Aa1!${randomBytes(12).toString('base64url')}`;
const run = randomBytes(3).toString('hex');

// ===== 1. bootstrap admin
try {
  if (!state.admin) {
    const email = plus(`e2e-admin-${run}`);
    const pw = strongPw();
    const now = new Date().toISOString();
    const id = sha(email);
    await ddbBG.send(new PutCommand({ TableName: MAIN, ConditionExpression: 'attribute_not_exists(PK)', Item: { PK: `INVITE#${id}`, SK: 'META', entity: 'INVITE', email, name: 'e2e admin', role: 'developer', affiliation: 'internal', status: 'invited', sentCount: 0, GSI1PK: 'INVITE#LIST', GSI1SK: `${now}#${id}`, ver: 1, schema_version: 1, createdAt: now, createdBy: 'e2e-bootstrap', updatedAt: now, updatedBy: 'e2e-bootstrap' } }));
    const sub = await signUpConfirm(email, pw); // claimInvite creates USER# (developer); then promote
    await ddbBG.send(new UpdateCommand({ TableName: MAIN, Key: { PK: `USER#${sub}`, SK: 'PROFILE' }, ConditionExpression: 'attribute_exists(PK)', UpdateExpression: 'SET #r = :a, ver = ver + :one REMOVE affiliation', ExpressionAttributeNames: { '#r': 'role' }, ExpressionAttributeValues: { ':a': 'admin', ':one': 1 } }));
    state.admin = { email, pw, sub }; save();
    rec('1.0 bootstrap admin (seeded INVITE# -> SignUp -> claim -> role=admin)', true);
  }
  const A = state.admin;
  const t1 = await login(A.email, A.pw, A.totp);
  rec('1.1 admin password login' + (A.totp ? ' + TOTP' : ' (no MFA yet)'), true);
  if (!A.totp) {
    const me = await api('GET', '/me', { token: t1.idToken });
    check('1.2 GET /me before MFA enrolment (mfaEnrollExempt)', me, 200);
    const u = await api('GET', '/users', { token: t1.idToken });
    rec('1.3 staff route before enrolment => 403 MFA_REQUIRED', u.status === 403 && u.reason === 'MFA_REQUIRED', tag(u));
    A.totp = await enrollTotp(t1.accessToken); save();
    rec('1.4 TOTP enrolment (Associate/Verify/SetUserMFAPreference)', true);
    await nextStep();
  }
  if (A.totp && !A.fresh) await nextStep(); // re-run: 1.1 used the current TOTP step; Cognito rejects reuse of the same code
  A.tokens = await login(A.email, A.pw, A.totp);
  rec('1.5 admin login with TOTP', true);
  check('1.6 GET /users as enrolled admin', await api('GET', '/users', { token: A.tokens.idToken }), 200);
} catch (e) { rec('1.x admin bootstrap/login', false, e.message); console.log('abort'); process.exit(1); }
const adm = state.admin; const AT = () => adm.tokens.idToken;

// ===== 2. org + project + invite -> sign-up -> login
const C = { email: plus(`e2e-client-${run}`), pw: strongPw() };
let org, proj;
try {
  const o = await api('POST', '/orgs', { token: AT(), body: { name: `e2e-org-${run}` } });
  if (!check('2.1 admin POST /orgs', o, 201)) throw new Error('org'); org = o.j.id;
  const p = await api('POST', `/orgs/${org}/projects`, { token: AT(), body: { clientName: `e2e-client-${run}`, siteName: `e2e-site-${run}`, siteUrl: `https://e2e-${run}.example.com` } });
  if (!check('2.2 admin POST /orgs/{o}/projects', p, 201)) throw new Error('project'); proj = p.j.id;
  const iv = await api('POST', '/invites', { token: AT(), body: { email: C.email, name: `e2e client ${run}`, role: 'client', targetOrgId: org, orgRole: 'owner', projectIds: [proj], flags: { can_view: true, can_chat: true, can_approve: true } } });
  check('2.3 admin POST /invites (mailSent=' + iv.j.mailSent + ')', iv, 201);
  const ps2 = await invokeFn('auth-presignup', { triggerSource: 'PreSignUp_SignUp', userName: plus(`e2e-nobody-${run}`), request: { userAttributes: { email: plus(`e2e-nobody-${run}`) } }, response: {} });
  rec('2.4 PreSignUp rejects an address without invite', !!ps2.error, ps2.error ?? 'NOT rejected');
  C.sub = await signUpConfirm(C.email, C.pw);
  rec('2.5 SignUp (PreSignUp allows) + confirm => PostConfirmation claimInvite', !!C.sub);
  const uu = await api('GET', '/me', { token: (await login(C.email, C.pw)).idToken });
  rec('2.6 USER# created by claim (GET /me 200)', uu.status === 200, tag(uu));
  rec('2.7 SignUp e-mail code path (user types the mailed code)', null, 'AdminConfirmSignUp used instead');
  const t = await login(C.email, C.pw);
  rec('2.8 client password login (no MFA yet)', true);
  C.totp = await enrollTotp(t.accessToken);
  await nextStep();
  C.tokens = await login(C.email, C.pw, C.totp);
  rec('2.9 client TOTP enrol + login with TOTP', true);
} catch (e) { rec('2.x invite/sign-up/login', false, e.message); }

// ===== 3. reads / writes
if (C.tokens && proj) {
  const H = { 'X-Active-Org': org };
  check('3.1 client GET /me', await api('GET', '/me', { token: C.tokens.idToken }), 200);
  const mo = await api('GET', '/me/orgs', { token: C.tokens.idToken });
  rec('3.2 client GET /me/orgs lists the org', mo.status === 200 && JSON.stringify(mo.j).includes(org), tag(mo));
  const pl = await api('GET', '/projects', { token: C.tokens.idToken, headers: H });
  rec('3.3 client GET /projects (X-Active-Org) contains the project', pl.status === 200 && JSON.stringify(pl.j).includes(proj), tag(pl));
  check('3.4 client GET /projects/{p}', await api('GET', `/projects/${proj}`, { token: C.tokens.idToken, headers: H }), 200);
  check('3.5 admin GET /projects/{p}', await api('GET', `/projects/${proj}`, { token: AT() }), 200);
  check('3.6 client PUT requirements denied (staff only)', await api('PUT', `/projects/${proj}/requirements`, { token: C.tokens.idToken, headers: { ...H, 'If-Match-Version': '1' }, body: { answers: { a: 'x' } } }), [403, 404]);
  const g = await api('GET', `/projects/${proj}/requirements`, { token: AT() });
  check('3.7 admin GET requirements', g, 200);
  const v0 = String(g.j.ver ?? g.ver ?? 1);
  const w1 = await api('PUT', `/projects/${proj}/requirements`, { token: AT(), headers: { 'If-Match-Version': v0 }, body: { answers: { goal: 'e2e one' } } });
  check(`3.8 admin PUT requirements If-Match=${v0}`, w1, [200, 201]);
  const w2 = await api('PUT', `/projects/${proj}/requirements`, { token: AT(), headers: { 'If-Match-Version': v0 }, body: { answers: { goal: 'e2e stale' } } });
  rec('3.9 stale If-Match => 409', w2.status === 409, tag(w2));
  const w3 = await api('PUT', `/projects/${proj}/requirements`, { token: AT(), headers: { 'If-Match-Version': String(w1.ver ?? Number(v0) + 1) }, body: { answers: { goal: 'e2e fresh' } } });
  check('3.10 PUT with the new version', w3, [200, 201]);
}

// ===== 6 (before locks): realtime
async function realtime() {
  const api2 = JSON.parse(aws('appsync', 'list-apis')).apis.find((a) => a.name === `${PREFIX}-events`);
  const dns = JSON.parse(aws('appsync', 'get-api', '--api-id', api2.apiId)).api.dns;
  const b64 = (s) => Buffer.from(s).toString('base64url');
  const token = AT();
  const ws = new WebSocket(`wss://${dns.REALTIME}/event/realtime`, [`header-${b64(JSON.stringify({ Authorization: token, host: dns.HTTP }))}`, 'aws-appsync-event-ws']);
  const ev = []; let ready = false, subbed = false, failed = null;
  ws.onopen = () => ws.send(JSON.stringify({ type: 'connection_init' }));
  ws.onmessage = (m) => { const d = JSON.parse(String(m.data)); if (d.type === 'connection_ack') { ready = true; ws.send(JSON.stringify({ type: 'subscribe', id: 'e2e1', channel: '/user/admins', authorization: { Authorization: token, host: dns.HTTP } })); } else if (d.type === 'subscribe_success') subbed = true; else if (d.type === 'subscribe_error' || d.type === 'connection_error' || d.type === 'error') failed = d.type + ':' + JSON.stringify(d.errors?.map((e) => e.errorType) ?? []); else if (d.type === 'data') ev.push(d.event); };
  ws.onerror = () => { failed ??= 'ws error'; };
  for (let i = 0; i < 40 && !subbed && !failed; i++) await sleep(250);
  if (!subbed) { rec('6.1 AppSync Events subscribe /user/admins', false, failed ?? 'timeout'); try { ws.close(); } catch { /* */ } return; }
  rec('6.1 AppSync Events subscribe /user/admins', true, `ready=${ready}`);
  const p = await api('POST', `/orgs/${org}/projects`, { token: AT(), body: { clientName: `e2e-rt-${run}`, siteName: `e2e-rt-${run}`, siteUrl: `https://e2e-rt-${run}.example.com` } });
  check('6.2 admin creates a second project', p, 201);
  for (let i = 0; i < 80 && ev.length === 0; i++) await sleep(500);
  rec('6.3 signal received on /user/admins after the write', ev.length > 0, ev.length ? String(ev[0]).replace(/"projectId":"[^"]*"/, '"projectId":"..."').slice(0, 80) : 'none in 40 s');
  try { ws.close(); } catch { /* */ }
}
if (org) { try { await realtime(); } catch (e) { rec('6.x realtime', false, e.message); } }

// ===== 5. password reset (runs BEFORE the lock test: a reset never clears a lock by design, and confirm is refused while the account is locked) (code hash is replaced by a known one: the mailed code cannot be read)
if (C.sub) {
  const key = `PWR#${nameHash(C.email)}`;
  const st = await api('POST', '/public/auth/password-reset:start', { body: { email: C.email }, write: false });
  if (st.status === 404) rec('5.x password reset routes', null, 'start => 404 (route not deployed on stg: rollout post-cutover?)');
  else {
    rec('5.1 password-reset:start => 200 accepted', st.status === 200 && st.j.accepted === true, tag(st));
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const cur = (await ddb.send(new GetCommand({ TableName: COUNTER, Key: { PK: key } }))).Item;
    if (!cur) rec('5.2 reset item exists', false, 'no PWR# item');
    else {
      await ddb.send(new UpdateCommand({ TableName: COUNTER, Key: { PK: key }, UpdateExpression: 'SET pwr.codeHash = :h, ver = ver + :one', ExpressionAttributeValues: { ':h': sha(`${key}:${code}`), ':one': 1 } }));
      const badc = await api('POST', '/public/auth/password-reset:confirm', { body: { email: C.email, code: code === '123456' ? '654321' : '123456', newPassword: strongPw() }, write: false });
      rec('5.2 wrong code => 400 details.field=code', badc.status === 400, tag(badc));
      const weak = await api('POST', '/public/auth/password-reset:confirm', { body: { email: C.email, code, newPassword: 'abc' }, write: false });
      rec('5.3 weak password with valid code => 400 (field newPassword)', weak.status === 400, tag(weak) + ' ' + JSON.stringify(weak.j?.details ?? weak.j?.error?.details ?? {}));
      const np = strongPw();
      const ok = await api('POST', '/public/auth/password-reset:confirm', { body: { email: C.email, code, newPassword: np }, write: false });
      check('5.4 confirm with the code + strong password', ok, 200);
      if (ok.status === 200) {
        let old = 'logged in'; try { await login(C.email, C.pw, C.totp); } catch (e) { old = e.message; }
        rec('5.5 old password refused', old === 'NotAuthorizedException', old);
        C.pw = np; await nextStep();
        try { C.tokens = await login(C.email, C.pw, C.totp); rec('5.6 login with the new password', true); } catch (e) { rec('5.6 login with the new password', false, e.message); }
        const again = await api('POST', '/public/auth/password-reset:confirm', { body: { email: C.email, code, newPassword: strongPw() }, write: false });
        rec('5.7 code is single-use => 400', again.status === 400, tag(again));
      }
    }
  }
}

// ===== 4. lock (client): 5 wrong -> 15 min lock; admin unlock
if (C.sub) {
  const id = nameHash(C.email);
  const wrong = async () => { try { await login(C.email, 'Wrong-' + randomBytes(6).toString('hex'), C.totp); return 'ok?!'; } catch (e) { return e.message; } };
  const kinds = new Set(); for (let i = 0; i < 5; i++) kinds.add(await wrong());
  const cnt = (await ddb.send(new GetCommand({ TableName: COUNTER, Key: { PK: id } }))).Item;
  rec('4.1 5 wrong passwords => lockedUntil set (15 min)', !!cnt?.lockedUntil && cnt.lockedUntil - Date.now() > 13 * 60_000, `errors=${[...kinds].join(',')} lockedFor=${cnt?.lockedUntil ? Math.round((cnt.lockedUntil - Date.now()) / 60000) + 'min' : 'none'}`);
  let right = 'logged in'; try { await login(C.email, C.pw, C.totp); } catch (e) { right = e.message; }
  rec('4.2 correct password while locked is refused (same NotAuthorized)', right === 'NotAuthorizedException', right);
  const u1 = await api('POST', `/users/${C.sub}:unlock`, { token: AT() });
  rec('4.3 users:unlock on a 15-min (soft) lock => 409 (only adminLockAt is clearable)', u1.status === 409, tag(u1));
  // reach adminLockAt (3 locks in 24 h). Method: seed the counter with TWO earlier lock events and failCount 4 (a state the product itself writes), then
  // keep sending wrong passwords until ONE is counted. Cognito has its own escalating temporary lockout ("cognito_locked", answers NotAuthorized and is NOT
  // counted by the product), so a rapid burst cannot be used: retry with a pause until the counter moves (up to ~8 min).
  const NOW = Date.now();
  await ddb.send(new UpdateCommand({ TableName: COUNTER, Key: { PK: id }, UpdateExpression: 'REMOVE lockedUntil SET ver = ver + :one, failCount = :f, lockEvents = :ev', ExpressionAttributeValues: { ':one': 1, ':f': 4, ':ev': [NOW - 2 * 3600_000, NOW - 3600_000] } }));
  for (let i = 0; i < 24; i++) {
    await wrong();
    const cc = (await ddb.send(new GetCommand({ TableName: COUNTER, Key: { PK: id } }))).Item;
    if (cc?.adminLockAt) break;
    await sleep(20_000);
  }
  const c3 = (await ddb.send(new GetCommand({ TableName: COUNTER, Key: { PK: id } }))).Item;
  rec('4.4 3rd lock in 24 h => adminLockAt set', !!c3?.adminLockAt, '');
  const me = await api('GET', '/me', { token: C.tokens.idToken });
  rec('4.5 hard-locked client token is refused by the API (ACCOUNT_LOCKED_ADMIN)', me.status === 403 && me.reason === 'ACCOUNT_LOCKED_ADMIN', tag(me));
  const u2 = await api('POST', `/users/${C.sub}:unlock`, { token: AT() });
  check('4.6 admin POST /users/{uid}:unlock', u2, 200);
  // Cognito's own temporary lockout may still be running after the wrong-password burst: retry (the product lock itself is already cleared)
  let ok47 = false, err47 = '';
  for (let i = 0; i < 24 && !ok47; i++) {
    await nextStep();
    try { C.tokens = await login(C.email, C.pw, C.totp); ok47 = true; } catch (e) { err47 = e.message; await sleep(15_000); }
  }
  rec('4.7 client can log in after unlock', ok47, err47);
}

console.log(`\nSUMMARY pass=${results.filter((r) => r.ok === true).length} fail=${results.filter((r) => r.ok === false).length} notTested=${results.filter((r) => r.ok === null).length}  run=${run} org=${org} project=${proj}`);
