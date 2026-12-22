// S6 試作: Cognito CUSTOM_AUTH（SRP_A 起点）＋ 自前の連続失敗カウンタ（DynamoDB）。Define/Create/Verify を 1 関数で兼ねる。
import { DynamoDBClient, GetItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { CognitoIdentityProviderClient, AdminUserGlobalSignOutCommand, AdminInitiateAuthCommand, AdminRespondToAuthChallengeCommand } from '@aws-sdk/client-cognito-identity-provider';
import { createHash, createHmac } from 'node:crypto';

const ddb = new DynamoDBClient({});
const idp = new CognitoIdentityProviderClient({});
const T = process.env.TABLE;
const keyOf = (u) => createHash('sha256').update(String(u).toLowerCase()).digest('hex');
const nowS = () => Math.floor(Date.now() / 1000);

let cfgC = { at: 0, v: null };
async function cfg() {
  if (cfgC.v && Date.now() - cfgC.at < 2000) return cfgC.v;
  const r = await ddb.send(new GetItemCommand({ TableName: T, Key: { PK: { S: 'CFG' } }, ConsistentRead: true }));
  const n = (k, d) => (r.Item?.[k]?.N !== undefined ? Number(r.Item[k].N) : d);
  cfgC = { at: Date.now(), v: { maxFails: n('maxFails', 5), lockSeconds: n('lockSeconds', Number(process.env.LOCK_SECONDS ?? 60)), hardLocks: n('hardLocks', 3), mfaMode: r.Item?.mfaMode?.S ?? 'issue', authMode: r.Item?.authMode?.S ?? 'srp', client2: r.Item?.client2?.S ?? '' } };
  return cfgC.v;
}

function b32(s) { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const c of s.replace(/=+$/, '')) bits += A.indexOf(c).toString(2).padStart(5, '0'); const b = []; for (let i = 0; i + 8 <= bits.length; i += 8) b.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(b); }
function totp(secret, t) {
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = createHmac('sha1', b32(secret)).update(c).digest(); const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

async function registerFailure(key, e, c, now) {
  const r = await ddb.send(new UpdateItemCommand({ TableName: T, Key: { PK: { S: key } }, UpdateExpression: 'ADD fails :one', ExpressionAttributeValues: { ':one': { N: '1' } }, ReturnValues: 'UPDATED_NEW' }));
  const fails = Number(r.Attributes.fails.N);
  if (fails < c.maxFails) return { fails, locked: false };
  const g = await ddb.send(new GetItemCommand({ TableName: T, Key: { PK: { S: key } }, ConsistentRead: true }));
  const prev = (g.Item?.lockLog?.L ?? []).map((x) => Number(x.N)).filter((x) => now - x < 86400);
  const recent = [...prev, now];
  const hard = recent.length >= c.hardLocks;
  await ddb.send(new UpdateItemCommand({
    TableName: T, Key: { PK: { S: key } },
    UpdateExpression: 'SET fails = :z, lockUntil = :lu, lockLog = :l, hardFlag = :h, #ttl = :ttl',
    ExpressionAttributeNames: { '#ttl': 'ttl' },
    ExpressionAttributeValues: { ':z': { N: '0' }, ':lu': { N: String(now + c.lockSeconds) }, ':l': { L: recent.map((x) => ({ N: String(x) })) }, ':h': { BOOL: hard }, ':ttl': { N: String(now + 7 * 86400) } },
  }));
  let signedOut = null;
  if (hard && !e.request.userNotFound) {
    try { await idp.send(new AdminUserGlobalSignOutCommand({ UserPoolId: e.userPoolId, Username: e.userName })); signedOut = true; } catch (err) { signedOut = String(err.name); }
  }
  return { fails, locked: true, hard, signedOut };
}

async function define(e) {
  const t0 = Date.now();
  const c = await cfg();
  const key = keyOf(e.userName);
  const now = nowS();
  const s = e.request.session ?? [];
  const last = s[s.length - 1];
  const sess = s.map((x) => `${x.challengeName}:${x.challengeResult}`).join(',') || 'none';
  const up = await ddb.send(new UpdateItemCommand({
    TableName: T, Key: { PK: { S: key } },
    UpdateExpression: 'ADD defineCalls :one SET lastSession = :ls, userNotFound = :nf, #ttl = if_not_exists(#ttl, :ttl)',
    ExpressionAttributeNames: { '#ttl': 'ttl' },
    ExpressionAttributeValues: { ':one': { N: '1' }, ':ls': { S: sess }, ':nf': { BOOL: !!e.request.userNotFound }, ':ttl': { N: String(now + 7 * 86400) } },
    ReturnValues: 'ALL_OLD',
  }));
  const old = up.Attributes ?? {};
  const locked = old.hardFlag?.BOOL === true || Number(old.lockUntil?.N ?? 0) > now;
  const R = (challengeName, issueTokens, failAuthentication) => { e.response = { challengeName, issueTokens, failAuthentication }; };
  const deny = async (counted) => { if (counted && !locked) await registerFailure(key, e, c, now); R(undefined, false, true); };

  if (c.authMode === 'pwchal') {
    // 設計 B: パスワードも CUSTOM_CHALLENGE（Verify が AdminInitiateAuth で検証）。失敗が Verify→Define に見える
    if (!last) R('CUSTOM_CHALLENGE', false, false);
    else if (last.challengeName !== 'CUSTOM_CHALLENGE') await deny(false);
    else if (last.challengeResult !== true) await deny(true);
    else if (locked) await deny(false);
    else if (s.filter((x) => x.challengeName === 'CUSTOM_CHALLENGE').length === 1 && old.mfaPending?.BOOL === true) R('CUSTOM_CHALLENGE', false, false);
    else { await ddb.send(new UpdateItemCommand({ TableName: T, Key: { PK: { S: key } }, UpdateExpression: 'SET fails = :z, mfaPending = :f', ExpressionAttributeValues: { ':z': { N: '0' }, ':f': { BOOL: false } } })); R(undefined, true, false); }
  } else if (!last || last.challengeName === 'SRP_A') { R('PASSWORD_VERIFIER', false, false); } // Cognito は最初の呼出しで session=[SRP_A:true] を渡す（空ではない）
  else if (last.challengeName === 'PASSWORD_VERIFIER') {
    if (last.challengeResult !== true) await deny(true);
    else if (locked) await deny(false);
    else if (c.mfaMode === 'native') R('SOFTWARE_TOKEN_MFA', false, false);
    else if (c.mfaMode === 'custom') R('CUSTOM_CHALLENGE', false, false);
    else { await ddb.send(new UpdateItemCommand({ TableName: T, Key: { PK: { S: key } }, UpdateExpression: 'SET fails = :z', ExpressionAttributeValues: { ':z': { N: '0' } } })); R(undefined, true, false); }
  } else if (last.challengeName === 'SOFTWARE_TOKEN_MFA' || last.challengeName === 'CUSTOM_CHALLENGE') {
    if (last.challengeResult !== true) await deny(true);
    else if (locked) await deny(false);
    else { await ddb.send(new UpdateItemCommand({ TableName: T, Key: { PK: { S: key } }, UpdateExpression: 'SET fails = :z', ExpressionAttributeValues: { ':z': { N: '0' } } })); R(undefined, true, false); }
  } else await deny(false);
  console.log(JSON.stringify({ t: 'define', ms: Date.now() - t0, sess, nf: !!e.request.userNotFound, locked, out: e.response }));
  return e;
}

async function create(e) {
  const c = await cfg();
  const round = (e.request.session ?? []).filter((x) => x.challengeName === 'CUSTOM_CHALLENGE').length;
  const kind = c.authMode === 'pwchal' && round === 0 ? 'password' : 'totp';
  e.response.publicChallengeParameters = { kind };
  e.response.privateChallengeParameters = { kind };
  e.response.challengeMetadata = kind;
  console.log(JSON.stringify({ t: 'create' }));
  return e;
}

async function verify(e) {
  const c = await cfg();
  const key = keyOf(e.userName);
  const now = nowS();
  const kind = e.request.privateChallengeParameters?.kind;
  const ans = String(e.request.challengeAnswer ?? '');
  const g = await ddb.send(new GetItemCommand({ TableName: T, Key: { PK: { S: key } }, ConsistentRead: true }));
  const locked = g.Item?.hardFlag?.BOOL === true || Number(g.Item?.lockUntil?.N ?? 0) > now;
  let okk = false, how = '';
  if (c.authMode === 'pwchal' && kind === 'password') {
    if (locked) { how = 'skipped-locked'; } else {
      try {
        const r = await idp.send(new AdminInitiateAuthCommand({ UserPoolId: e.userPoolId, ClientId: c.client2, AuthFlow: 'ADMIN_USER_PASSWORD_AUTH', AuthParameters: { USERNAME: e.userName, PASSWORD: ans } }));
        if (r.AuthenticationResult) { okk = true; how = 'tokens-discarded'; await ddb.send(new UpdateItemCommand({ TableName: T, Key: { PK: { S: key } }, UpdateExpression: 'SET mfaPending = :f', ExpressionAttributeValues: { ':f': { BOOL: false } } })); }
        else if (r.ChallengeName === 'SOFTWARE_TOKEN_MFA') { okk = true; how = 'mfa-pending'; await ddb.send(new UpdateItemCommand({ TableName: T, Key: { PK: { S: key } }, UpdateExpression: 'SET mfaPending = :t, mfaSession = :s', ExpressionAttributeValues: { ':t': { BOOL: true }, ':s': { S: r.Session } } })); }
        else how = 'other:' + r.ChallengeName;
      } catch (err) { how = 'err:' + err.name; }
    }
  } else if (c.authMode === 'pwchal' && kind === 'totp') {
    const sess = g.Item?.mfaSession?.S;
    if (locked) how = 'skipped-locked'; else if (!sess) how = 'no-session'; else {
      try {
        const r = await idp.send(new AdminRespondToAuthChallengeCommand({ UserPoolId: e.userPoolId, ClientId: c.client2, ChallengeName: 'SOFTWARE_TOKEN_MFA', Session: sess, ChallengeResponses: { USERNAME: e.userName, SOFTWARE_TOKEN_MFA_CODE: ans } }));
        okk = !!r.AuthenticationResult; how = okk ? 'tokens-discarded' : 'other';
      } catch (err) { how = 'err:' + err.name; }
    }
  } else {
    const r = await ddb.send(new GetItemCommand({ TableName: T, Key: { PK: { S: 'SEED#' + key } }, ConsistentRead: true }));
    const seed = r.Item?.seed?.S;
    okk = !!seed && [-30000, 0, 30000].some((d) => totp(seed, Date.now() + d) === ans);
    how = 'own-seed';
  }
  e.response.answerCorrect = okk;
  console.log(JSON.stringify({ t: 'verify', kind, ok: okk, how }));
  return e;
}

export const handler = async (e) => {
  if (e.triggerSource === 'DefineAuthChallenge_Authentication') return define(e);
  if (e.triggerSource === 'CreateAuthChallenge_Authentication') return create(e);
  if (e.triggerSource === 'VerifyAuthChallengeResponse_Authentication') return verify(e);
  throw new Error('unexpected trigger ' + e.triggerSource);
};
