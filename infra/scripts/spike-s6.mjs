// U1c / 試作 S6: Cognito CUSTOM_AUTH(SRP_A 起点)＋自前カウンタ — REQ-AWS-205, D-35/D-36。ゲート: U2 ログイン実装。
// 前提: `cdk deploy afrocms-stg-spk6-customauth -c env=stg -c spike=spk6 --profile afro-cms-stg`。測定後 `cdk destroy`（プール・表・関数ごと消える）。
// 安全: ユーザーは *@example.invalid・メール不送信(SUPPRESS)・パスワード/TOTP 種はメモリ内の乱数のみ・トークンと秘密は出力しない。
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { ADMIN, aws, ok, jfile, mustBeStg, stackOutputs, rec, summary, sleep, rid, S, N as DN } from './_spike-lib.mjs';
import { srpStart, srpResponse } from './_srp.mjs';

mustBeStg();
const { PoolId: POOL, ClientId: CLIENT, AdminClientId: CLIENT2, TableName: TABLE, FnName: FN } = stackOutputs('afrocms-stg-spk6-customauth');
const R = rid();
const ENDPOINT = 'https://cognito-idp.ap-northeast-1.amazonaws.com/';
const newPw = () => 'Aa1!' + randomBytes(12).toString('base64url');
const idp = (args) => aws(ADMIN, ['cognito-idp', ...args]);
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
const keyOf = (u) => createHash('sha256').update(u.toLowerCase()).digest('hex');

/** 未認証の Cognito JSON API（時間は応答待ちだけを測る）。 */
async function cog(target, body) {
  const t = performance.now();
  const r = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': 'AWSCognitoIdentityProviderService.' + target }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  const ms = performance.now() - t;
  const err = r.ok ? null : `${(j.__type ?? '?').split('#').pop()}: ${j.message ?? ''}`;
  return { status: r.status, j, ms, err };
}
function mkUser(name, pw) {
  let r = idp(['admin-create-user', '--user-pool-id', POOL, '--username', name, '--message-action', 'SUPPRESS', '--user-attributes', `Name=email,Value=${name}@example.invalid`, 'Name=email_verified,Value=true']);
  if (!ok(r)) throw new Error('create: ' + r.out.slice(0, 120));
  r = idp(['admin-set-user-password', '--user-pool-id', POOL, '--username', name, '--password', pw, '--permanent']);
  if (!ok(r)) throw new Error('setpw: ' + r.out.slice(0, 120));
}
/** SRP ログイン（CUSTOM_AUTH）。mfa: 追加の応答 {name, field, value}。 */
async function loginSrp(name, pw, { mfa } = {}) {
  const s = srpStart();
  const r1 = await cog('InitiateAuth', { AuthFlow: 'CUSTOM_AUTH', ClientId: CLIENT, AuthParameters: { USERNAME: name, SRP_A: s.srpA, CHALLENGE_NAME: 'SRP_A' } });
  const out = { step1: r1, ms1: r1.ms, ms2: 0, ms3: 0, err: r1.err, errAt: r1.err ? 1 : 0, tokens: null, challenge: r1.j.ChallengeName ?? null };
  if (r1.err || r1.j.ChallengeName !== 'PASSWORD_VERIFIER') return out;
  const resp = srpResponse(s, POOL, pw, r1.j.ChallengeParameters);
  const r2 = await cog('RespondToAuthChallenge', { ChallengeName: 'PASSWORD_VERIFIER', ClientId: CLIENT, ChallengeResponses: resp, Session: r1.j.Session });
  out.step2 = r2; out.ms2 = r2.ms; out.err = r2.err; out.errAt = r2.err ? 2 : 0; out.challenge = r2.j.ChallengeName ?? null; out.tokens = r2.j.AuthenticationResult ?? null;
  if (r2.err || !r2.j.ChallengeName || !mfa) { out.session = r2.j.Session; out.params = r2.j.ChallengeParameters; return out; }
  const r3 = await cog('RespondToAuthChallenge', { ChallengeName: r2.j.ChallengeName, ClientId: CLIENT, Session: r2.j.Session, ChallengeResponses: { USERNAME: name, [mfa.field]: typeof mfa.value === 'function' ? await mfa.value() : mfa.value } });
  out.step3 = r3; out.ms3 = r3.ms; out.err = r3.err; out.errAt = r3.err ? 3 : 0; out.tokens = r3.j.AuthenticationResult ?? null; out.challenge2 = r3.j.ChallengeName ?? null;
  return out;
}
const good = (x) => !!x.tokens;
const shape = (x) => (x.err ? `fail@step${x.errAt} ${x.err}` : good(x) ? 'tokens' : `challenge=${x.challenge}`);

// ---- 表の補助（aws CLI）
const getItem = (pk) => { const r = aws(ADMIN, ['dynamodb', 'get-item', '--table-name', TABLE, '--key', jfile({ PK: S(pk) }), '--consistent-read']); return ok(r) ? r.json().Item ?? {} : { _err: r.out.slice(0, 100) }; };
const ctr = (name) => { const i = getItem(keyOf(name)); return { fails: Number(i.fails?.N ?? 0), defineCalls: Number(i.defineCalls?.N ?? 0), last: i.lastSession?.S ?? '-', nf: i.userNotFound?.BOOL, lockUntil: Number(i.lockUntil?.N ?? 0), hard: i.hardFlag?.BOOL === true, locks: (i.lockLog?.L ?? []).length, mfaPending: i.mfaPending?.BOOL, _raw: i }; };
let AUTHMODE = 'srp';
const cfgSet = (o) => {
  const item = { PK: S('CFG'), maxFails: DN(o.maxFails ?? 5), lockSeconds: DN(o.lockSeconds ?? 60), hardLocks: DN(o.hardLocks ?? 3), mfaMode: S(o.mfaMode ?? 'issue'), authMode: S(AUTHMODE), client2: S(CLIENT2) };
  const r = aws(ADMIN, ['dynamodb', 'put-item', '--table-name', TABLE, '--item', jfile(item)]); if (!ok(r)) throw new Error('cfg: ' + r.out);
};
const settle = () => sleep(2600); // 関数内の設定キャッシュ(2s)を越える
const wrong = (n) => login(n, newPw());

// ---- RFC 6238
function b32(s) { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const c of s.replace(/=+$/, '')) bits += A.indexOf(c).toString(2).padStart(5, '0'); const b = []; for (let i = 0; i + 8 <= bits.length; i += 8) b.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(b); }
function totp(secret, t = Date.now()) { const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(t / 30000))); const h = createHmac('sha1', b32(secret)).update(c).digest(); const o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0'); }
const lastSteps = new Map();
async function freshTotp(secret) { const k = secret; while (Math.floor(Date.now() / 30000) <= (lastSteps.get(k) ?? -1)) await sleep(1000); lastSteps.set(k, Math.floor(Date.now() / 30000)); return totp(secret); }
const rndB32 = () => { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; return [...randomBytes(20)].map((b) => A[b % 32]).join(''); };

/** 設計 B: パスワードも CUSTOM_CHALLENGE の答えとして送る（Verify が AdminInitiateAuth で検証）。 */
async function loginPw(name, pw, { mfa } = {}) {
  const r1 = await cog('InitiateAuth', { AuthFlow: 'CUSTOM_AUTH', ClientId: CLIENT, AuthParameters: { USERNAME: name } });
  const out = { step1: r1, ms1: r1.ms, ms2: 0, ms3: 0, err: r1.err, errAt: r1.err ? 1 : 0, tokens: null, challenge: r1.j.ChallengeName ?? null, params: r1.j.ChallengeParameters };
  if (r1.err || r1.j.ChallengeName !== 'CUSTOM_CHALLENGE') return out;
  const r2 = await cog('RespondToAuthChallenge', { ChallengeName: 'CUSTOM_CHALLENGE', ClientId: CLIENT, Session: r1.j.Session, ChallengeResponses: { USERNAME: name, ANSWER: pw } });
  out.step2 = r2; out.ms2 = r2.ms; out.err = r2.err; out.errAt = r2.err ? 2 : 0; out.challenge = r2.j.ChallengeName ?? null; out.tokens = r2.j.AuthenticationResult ?? null; out.session = r2.j.Session; out.params = r2.j.ChallengeParameters;
  if (r2.err || !r2.j.ChallengeName || !mfa) return out;
  const r3 = await cog('RespondToAuthChallenge', { ChallengeName: 'CUSTOM_CHALLENGE', ClientId: CLIENT, Session: r2.j.Session, ChallengeResponses: { USERNAME: name, ANSWER: typeof mfa.value === 'function' ? await mfa.value() : mfa.value } });
  out.step3 = r3; out.ms3 = r3.ms; out.err = r3.err; out.errAt = r3.err ? 3 : 0; out.tokens = r3.j.AuthenticationResult ?? null; out.challenge2 = r3.j.ChallengeName ?? null;
  return out;
}
const login = (n, p, o) => (AUTHMODE === 'pwchal' ? loginPw(n, p, o) : loginSrp(n, p, o));
async function loginRetry(n, p, o, secs = 40) { const t = Date.now(); let x; do { x = await login(n, p, o); if (good(x)) return x; await sleep(2000); } while (Date.now() - t < secs * 1000); return x; }
// ############ フェーズ A: 設計どおり（SRP_A 起点・パスワードは Cognito が検証）############
AUTHMODE = 'srp'; cfgSet({}); await settle();
const u1 = `u1${R}`, p1 = newPw(); mkUser(u1, p1);
let x = await login(u1, p1);
const cA = ctr(u1);
rec('S6-0', 'SRP クライアント計算（node:crypto+BigInt）で CUSTOM_AUTH(SRP_A 起点) が成功', 'tokens', shape(x), good(x), `step1 challenge=${x.step1.j.ChallengeName}; params=${Object.keys(x.step1.j.ChallengeParameters ?? {}).sort().join(',')}; tokenKinds=${x.tokens ? Object.keys(x.tokens).sort().join(',') : '-'}; Define: calls=${cA.defineCalls} lastSession=${cA.last}`, '成功時の Define の session は SRP_A:true,PASSWORD_VERIFIER:true（初回呼出しの session は空ではなく SRP_A:true）');

// ===== S6-1 失敗時に Define が呼ばれ session に challengeResult=false が入るか
const u2 = `u2${R}`; mkUser(u2, newPw());
const w = await wrong(u2);
const aft = ctr(u2);
rec('S6-1a', '誤パスワード(PASSWORD_VERIFIER 失敗): Define が challengeResult=false つきで再呼出され、カウンタが +1', 'defineCalls=2, last=PASSWORD_VERIFIER:false, fails=1', `defineCalls=${aft.defineCalls}; lastSession=${aft.last}; fails=${aft.fails}; client sees ${shape(w)}`, aft.defineCalls === 2 && aft.last === 'PASSWORD_VERIFIER:false' && aft.fails === 1, aft.defineCalls === 1 ? 'Cognito は失敗時に Define を呼ばずに終了 = 自前カウンタは増やせない' : '');
await sleep(1500);
const failLogA = aft.defineCalls;
const u2b = `u2b${R}`; mkUser(u2b, newPw());
const s0 = srpStart(); const o0 = await cog('InitiateAuth', { AuthFlow: 'CUSTOM_AUTH', ClientId: CLIENT, AuthParameters: { USERNAME: u2b, SRP_A: s0.srpA, CHALLENGE_NAME: 'SRP_A' } });
const c0 = ctr(u2b);
rec('S6-1b', 'SRP_A だけ送って応答しない場合（参考）', 'Define は 1 回・fails=0', `defineCalls=${c0.defineCalls}; fails=${c0.fails}; step1=${o0.err ?? o0.j.ChallengeName}`, c0.defineCalls === 1 && c0.fails === 0);
const u2c = `u2c${R}`; mkUser(u2c, newPw());
const ns = await cog('InitiateAuth', { AuthFlow: 'CUSTOM_AUTH', ClientId: CLIENT, AuthParameters: { USERNAME: u2c } });
rec('S6-1c', 'SRP_A なしの CUSTOM_AUTH でパスワード検証を迂回できない', 'tokens が出ない', ns.err ? `error ${ns.err.slice(0, 110)}` : `challenge=${ns.j.ChallengeName}; tokens=${!!ns.j.AuthenticationResult}`, !ns.j.AuthenticationResult);
// Cognito 標準ロックは CUSTOM_AUTH+SRP でも働くか（自前カウンタとは別）
const u2d = `u2d${R}`; mkUser(u2d, newPw());
const nat = []; for (let i = 1; i <= 9; i++) { const y = await wrong(u2d); nat.push(`${i}:${/exceeded/i.test(y.err ?? '') ? 'EXCEEDED@' + y.errAt : 'bad'}`); }
const cNat = ctr(u2d);
rec('S6-1d', 'Cognito 標準ロック(Password attempts exceeded)が CUSTOM_AUTH+SRP でも働くか', '[実測]', `${nat.join(' ')}; ownCounter fails=${cNat.fails} defineCalls=${cNat.defineCalls}`, null, '標準ロックは働くが誤答時メッセージが「Password attempts exceeded」へ変わる（ロック状態が外から分かる）。自前の 5 回/15 分とは別物');

// ===== S6-5 SRP / パスワード直送の拒否
const srp5 = await cog('InitiateAuth', { AuthFlow: 'USER_SRP_AUTH', ClientId: CLIENT, AuthParameters: { USERNAME: u1, SRP_A: srpStart().srpA } });
const pw5 = await cog('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', ClientId: CLIENT, AuthParameters: { USERNAME: u1, PASSWORD: p1 } });
rec('S6-5', 'USER_SRP_AUTH / USER_PASSWORD_AUTH の InitiateAuth は拒否（正しい資格情報でも）', '拒否・トークンなし', `SRP=${srp5.err}; PW(correct)=${pw5.err}`, !!srp5.err && !!pw5.err && !pw5.j.AuthenticationResult);
const cc = idp(['describe-user-pool-client', '--user-pool-id', POOL, '--client-id', CLIENT]).json().UserPoolClient;
rec('S6-5b', 'クライアントの許可フロー（実機設定値）', 'ALLOW_CUSTOM_AUTH, ALLOW_REFRESH_TOKEN_AUTH のみ', `${[...cc.ExplicitAuthFlows].sort().join(',')}; PreventUserExistenceErrors=${cc.PreventUserExistenceErrors}`, [...cc.ExplicitAuthFlows].sort().join(',') === 'ALLOW_CUSTOM_AUTH,ALLOW_REFRESH_TOKEN_AUTH' && cc.PreventUserExistenceErrors === 'ENABLED');

// ===== S6-3（フェーズ A）標準 MFA と Define
const u5 = `u5${R}`, p5 = newPw(); mkUser(u5, p5);
x = await login(u5, p5);
let secret = null;
if (x.tokens) {
  const as = await cog('AssociateSoftwareToken', { AccessToken: x.tokens.AccessToken });
  secret = as.j.SecretCode ?? null;
  const vr = secret ? await cog('VerifySoftwareToken', { AccessToken: x.tokens.AccessToken, UserCode: await freshTotp(secret), FriendlyDeviceName: 'spk' }) : { err: 'no secret', j: {} };
  const sp = await cog('SetUserMFAPreference', { AccessToken: x.tokens.AccessToken, SoftwareTokenMfaSettings: { Enabled: true, PreferredMfa: true } });
  rec('S6-3-0', 'カスタム認証で取ったトークンで TOTP 登録（associate→verify→preference）', 'SUCCESS', `associate=${!!secret}; verify=${vr.err ?? vr.j.Status}; preference=${sp.err ?? 'ok'}`, !!secret && vr.j.Status === 'SUCCESS' && !sp.err);
}
const ag = idp(['admin-get-user', '--user-pool-id', POOL, '--username', u5]).json();
const enrolled = (ag.UserMFASettingList ?? []).includes('SOFTWARE_TOKEN_MFA');
const ia = await login(u5, p5);
rec('S6-3a', '[A] 登録済みユーザー: Define が issueTokens=true を返しても Cognito 標準 MFA は掛かるか（迂回リスク）', '[実測]', `enrolled=${enrolled}; ${shape(ia)}`, null, ia.challenge === 'SOFTWARE_TOKEN_MFA' ? 'Cognito 自身が SOFTWARE_TOKEN_MFA を要求する（Define は関与せず）= 標準 MFA の迂回は起きない' : good(ia) ? 'MFA が掛からず発行 = 迂回あり' : '');
const cb0 = ctr(u5);
const wr = ia.session ? await cog('RespondToAuthChallenge', { ChallengeName: 'SOFTWARE_TOKEN_MFA', ClientId: CLIENT, Session: ia.session, ChallengeResponses: { USERNAME: u5, SOFTWARE_TOKEN_MFA_CODE: '000000' } }) : { err: 'no session', j: {} };
await sleep(1000);
const cb1 = ctr(u5);
rec('S6-3c', '[A] 標準 TOTP の誤コードは Define（カウンタ）に見えるか', 'fails が増える', `err=${wr.err}; lastSession=${cb1.last}; fails ${cb0.fails}→${cb1.fails}; defineCalls ${cb0.defineCalls}→${cb1.defineCalls}`, cb1.fails === cb0.fails + 1);
const nb2 = await login(u5, p5);
const rr = nb2.session ? await cog('RespondToAuthChallenge', { ChallengeName: 'SOFTWARE_TOKEN_MFA', ClientId: CLIENT, Session: nb2.session, ChallengeResponses: { USERNAME: u5, SOFTWARE_TOKEN_MFA_CODE: await freshTotp(secret) } }) : { err: 'no session', j: {} };
const cb2 = ctr(u5);
rec('S6-3d', '[A] 標準 TOTP の正コード: トークン発行。Define が成功だけ見る', 'tokens', `${rr.err ?? (rr.j.AuthenticationResult ? 'tokens' : 'no tokens')}; lastSession=${cb2.last}`, !!rr.j.AuthenticationResult, 'Define は SOFTWARE_TOKEN_MFA:true を見て issueTokens を返す。失敗側は見えない');
cfgSet({ mfaMode: 'native' }); await settle();
const nb = await login(u5, p5);
rec('S6-3b', '[A] Define が challengeName=SOFTWARE_TOKEN_MFA を明示して返した場合', '[実測]', shape(nb), null, '(上の S6-3a と同じ: どちらでも Cognito 自身が標準 MFA を実行)');

// ############ フェーズ B: パスワードも CUSTOM_CHALLENGE（Verify が AdminInitiateAuth で検証）############
AUTHMODE = 'pwchal'; cfgSet({}); await settle();
const uB = `ub${R}`, pB = newPw(); mkUser(uB, pB);
x = await login(uB, pB);
rec('S6-B0', '[B] パスワード=CUSTOM_CHALLENGE の答え → Verify が内部クライアントの AdminInitiateAuth で検証 → トークン', 'tokens', shape(x), good(x), `step1 params=${JSON.stringify(x.step1.j.ChallengeParameters ?? {})}`);
const wB = await wrong(uB); const cBw = ctr(uB);
rec('S6-1B', '[B] 誤パスワードが Verify→Define に見え、カウンタが +1（challengeResult=false つきで Define 再呼出し）', 'last=CUSTOM_CHALLENGE:false, fails=1', `lastSession=${cBw.last}; fails=${cBw.fails}; defineCalls=${cBw.defineCalls}; client sees ${shape(wB)}`, cBw.last === 'CUSTOM_CHALLENGE:false' && cBw.fails === 1);
const wrongErr = wB.err, wrongAt = wB.errAt;

// ===== 成功でリセット: 3 失敗 → 成功 → 3 失敗 でロックしない
for (let i = 0; i < 3; i++) await wrong(uB);
const c3 = ctr(uB);
x = await login(uB, pB);
const cr = ctr(uB);
for (let i = 0; i < 3; i++) await wrong(uB);
const c6 = ctr(uB);
rec('S6-2a', '[B] 成功で連続失敗が 0 に戻る（失敗3→成功→失敗3 でロックしない）', 'fails 4(1+3) → 0 → 3、lockUntil=0', `after=${c3.fails}; afterSuccess=${cr.fails} (login ${shape(x)}); after3more=${c6.fails}; lockUntil=${c6.lockUntil}`, c3.fails === 4 && cr.fails === 0 && c6.fails === 3 && c6.lockUntil === 0);

// ===== S6-2 5 回失敗→ロック（60 秒）→解除
const u3 = `u3${R}`, p3 = newPw(); mkUser(u3, p3);
const seq = []; for (let i = 1; i <= 5; i++) { const y = await wrong(u3); seq.push(`${i}:${y.err ? 'denied' : 'ok'}`); }
const cl = ctr(u3); const nowS = Math.floor(Date.now() / 1000);
const lockedGood = await login(u3, p3);
const lockedWrong = await wrong(u3);
const cl2 = ctr(u3);
rec('S6-2b', '[B] 5 回目の失敗でロック（lockUntil が約 60 秒先）。ロック中は正しいパスワードも拒否', '5 回で lockUntil≈now+60; 正→拒否', `attempts ${seq.join(' ')}; lockUntil-now=${cl.lockUntil - nowS}s; locks=${cl.locks}; fails=${cl.fails}; correct-while-locked=${shape(lockedGood)}`, cl.lockUntil - nowS > 40 && cl.lockUntil - nowS <= 60 && !!lockedGood.err);
rec('S6-2c', '[B] ロック中の応答が誤パスワードと同一（例外型・文言・失敗ステップ）。ロック中の失敗は延長しない', '同一・lockUntil 不変', `wrong@unlocked="${wrongErr}"@${wrongAt}; correct@locked="${lockedGood.err}"@${lockedGood.errAt}; wrong@locked="${lockedWrong.err}"@${lockedWrong.errAt}; lockUntil same=${cl2.lockUntil === cl.lockUntil}; failsDuringLock=${cl2.fails}`, lockedGood.err === wrongErr && lockedWrong.err === wrongErr && lockedGood.errAt === wrongAt && cl2.lockUntil === cl.lockUntil);
// ロック中/非ロックの応答時間差（ロック中は Verify が Cognito を呼ばない）
const tLock = []; for (let i = 0; i < 8; i++) { const y = await wrong(u3); tLock.push(y.ms1 + y.ms2); }
let unlockAt = null;
for (let i = 0; i < 40 && unlockAt === null; i++) { const y = await login(u3, p3); if (good(y)) unlockAt = Date.now() / 1000 - (cl.lockUntil - 60); else await sleep(3000); }
rec('S6-2d', '[B] LOCK_SECONDS(60) 経過後に正しいパスワードで通る', 'ロック設定から約 60s 後に tokens', unlockAt === null ? '解除されない(>120s)' : `first success ${unlockAt.toFixed(1)}s after lock set (poll every 3s)`, unlockAt !== null && unlockAt >= 59 && unlockAt < 75);

// ===== S6-4 存在しないユーザー（タイミング含む）
cfgSet({ maxFails: 100000 }); await settle();
const uEx = Array.from({ length: 8 }, (_, i) => `u4${i}${R}`); uEx.forEach((n) => mkUser(n, newPw()));
const u4 = uEx[0];
const probeU = await wrong(`nouser${R}`);
const cu = ctr(`nouser${R}`);
rec('S6-4a', '存在しないユーザー: Define/Verify が呼ばれ userNotFound=true・応答が既存ユーザー誤パスワードと同一', '同一・nf=true', `nf=${cu.nf}; defineCalls=${cu.defineCalls}; lastSession=${cu.last}; unknown="${probeU.err}"@${probeU.errAt}; existing="${wrongErr}"@${wrongAt}; step1 params unknown=${JSON.stringify(probeU.step1.j.ChallengeParameters ?? {})}`, cu.nf === true && probeU.err === wrongErr && probeU.errAt === wrongAt);
for (let i = 0; i < 4; i++) { await wrong(uEx[i]); await wrong(`warm${i}${R}`); }
const tE = [], tU = [], t1E = [], t1U = [];
for (let i = 0; i < 20; i++) {
  const a = await wrong(uEx[i % 8]); const b = await wrong(`nx${i}${R}`);
  tE.push(a.ms1 + a.ms2); tU.push(b.ms1 + b.ms2); t1E.push(a.ms2); t1U.push(b.ms2);
}
const f = (v) => v.toFixed(0);
const dMed = pct(tU, 50) - pct(tE, 50), dP95 = pct(tU, 95) - pct(tE, 95);
rec('S6-4b', '[B] タイミング差（20 回ずつ交互・ウォームアップ後・往復合計）。目標 <100ms', 'median/p95 の差 <100ms', `existing-wrong total p50=${f(pct(tE, 50))} p95=${f(pct(tE, 95))}ms; unknown total p50=${f(pct(tU, 50))} p95=${f(pct(tU, 95))}ms; diff(unknown-existing) p50=${f(dMed)} p95=${f(dP95)}; answer-step only p50 ex=${f(pct(t1E, 50))} unk=${f(pct(t1U, 50))}; locked-wrong total p50=${f(pct(tLock, 50))} (Cognito を呼ばない分)`, Math.abs(dMed) < 100 && Math.abs(dP95) < 100);
cfgSet({}); await settle();

// ===== S6-3（フェーズ B）標準 TOTP をパスワードの次の CUSTOM_CHALLENGE として検証
const uM = `um${R}`, pM = newPw(); mkUser(uM, pM);
x = await login(uM, pM);
let secM = null;
if (x.tokens) {
  const as = await cog('AssociateSoftwareToken', { AccessToken: x.tokens.AccessToken });
  secM = as.j.SecretCode ?? null;
  const vr = secM ? await cog('VerifySoftwareToken', { AccessToken: x.tokens.AccessToken, UserCode: await freshTotp(secM), FriendlyDeviceName: 'spk' }) : { err: 'no secret', j: {} };
  const sp = await cog('SetUserMFAPreference', { AccessToken: x.tokens.AccessToken, SoftwareTokenMfaSettings: { Enabled: true, PreferredMfa: true } });
  rec('S6-3-B0', '[B] 未登録ユーザーは MFA なしで入り、TOTP を登録できる（OPTIONAL・登録後は次回から要求）', 'SUCCESS', `associate=${!!secM}; verify=${vr.err ?? vr.j.Status}; preference=${sp.err ?? 'ok'}`, !!secM && vr.j.Status === 'SUCCESS' && !sp.err);
}
const m1 = await login(uM, pM);
rec('S6-3-B1', '[B] 登録済みユーザー: パスワード正解後に 2 つ目の CUSTOM_CHALLENGE(kind=totp)', 'challenge=CUSTOM_CHALLENGE kind=totp・tokens なし', `${shape(m1)}; params=${JSON.stringify(m1.params ?? {})}; mfaPending=${ctr(uM).mfaPending}`, m1.challenge === 'CUSTOM_CHALLENGE' && m1.params?.kind === 'totp' && !m1.tokens);
const mc0 = ctr(uM);
const mw = m1.session ? await cog('RespondToAuthChallenge', { ChallengeName: 'CUSTOM_CHALLENGE', ClientId: CLIENT, Session: m1.session, ChallengeResponses: { USERNAME: uM, ANSWER: '000000' } }) : { err: 'no session', j: {} };
const mc1 = ctr(uM);
rec('S6-3-B2', '[B] 誤った TOTP が Verify→Define に見え、カウントされ、拒否される', 'fails +1・NotAuthorizedException（パスワード誤りと同一文言）', `err=${mw.err}; lastSession=${mc1.last}; fails ${mc0.fails}→${mc1.fails}; sameTextAsWrongPw=${mw.err === wrongErr}`, mc1.fails === mc0.fails + 1 && !!mw.err);
const m2 = await login(uM, pM);
const m2r = m2.session ? await cog('RespondToAuthChallenge', { ChallengeName: 'CUSTOM_CHALLENGE', ClientId: CLIENT, Session: m2.session, ChallengeResponses: { USERNAME: uM, ANSWER: await freshTotp(secM) } }) : { err: 'no session', j: {} };
const mc2 = ctr(uM);
rec('S6-3-B3', '[B] 正しい TOTP でトークン発行・カウンタ reset・mfaPending 解除', 'tokens・fails=0', `${m2r.err ?? (m2r.j.AuthenticationResult ? 'tokens' : 'no tokens')}; fails=${mc2.fails}; mfaPending=${mc2.mfaPending}`, !!m2r.j.AuthenticationResult && mc2.fails === 0);
const m3 = await login(uM, newPw());
rec('S6-3-B4', '[B] パスワード誤りでは TOTP 段に進めない（TOTP オラクルにならない）', 'fail@step2・challenge なし', shape(m3), m3.errAt === 2 && !m3.challenge);
// 迂回の確認: 1 回目の答えに TOTP を送ってもトークンは出ない
const m4 = await cog('InitiateAuth', { AuthFlow: 'CUSTOM_AUTH', ClientId: CLIENT, AuthParameters: { USERNAME: uM } });
const m4r = await cog('RespondToAuthChallenge', { ChallengeName: 'CUSTOM_CHALLENGE', ClientId: CLIENT, Session: m4.j.Session, ChallengeResponses: { USERNAME: uM, ANSWER: await freshTotp(secM) } });
rec('S6-3-B5', '[B] 1 段目に TOTP コードを送ってもパスワード検証を迂回できない', 'tokens なし', m4r.err ?? (m4r.j.AuthenticationResult ? 'TOKENS(!)' : `challenge=${m4r.j.ChallengeName}`), !m4r.j.AuthenticationResult);
rec('S6-3h', '標準 MFA の種をトリガーから読めるか', '[仕様] 読めない', 'AdminGetUser は UserMFASettingList のみ。標準 TOTP を使うには B のとおり AdminInitiateAuth/AdminRespondToAuthChallenge に委譲する（種の自前保管は不要）', null);

// ===== S6-6 ハードロック・失効・admin-set-user-password
const u6 = `u6${R}`, p6 = newPw(); mkUser(u6, p6);
const l6 = await login(u6, p6);
const RT = l6.tokens?.RefreshToken;
const rf0 = RT ? await cog('InitiateAuth', { AuthFlow: 'REFRESH_TOKEN_AUTH', ClientId: CLIENT, AuthParameters: { REFRESH_TOKEN: RT } }) : { err: 'no RT', j: {} };
rec('S6-6a', '対照: 通常時はリフレッシュトークンが使える', 'tokens', rf0.err ?? (rf0.j.AuthenticationResult ? 'tokens' : 'no tokens'), !!rf0.j.AuthenticationResult);
cfgSet({ lockSeconds: 6 }); await settle();
const lockRounds = [];
for (let k = 1; k <= 3; k++) {
  for (let i = 0; i < 5; i++) await wrong(u6);
  const c = ctr(u6); lockRounds.push(`#${k}:locks=${c.locks},hard=${c.hard}`);
  if (k === 1) {
    const rfSoft = await cog('InitiateAuth', { AuthFlow: 'REFRESH_TOKEN_AUTH', ClientId: CLIENT, AuthParameters: { REFRESH_TOKEN: RT } });
    rec('S6-6b', '通常ロック(1 回目)ではリフレッシュトークンは失効しない', '[実測]', rfSoft.err ?? (rfSoft.j.AuthenticationResult ? 'refresh still works' : 'no tokens'), null);
  }
  if (k < 3) await sleep(7500);
}
const ch = ctr(u6);
rec('S6-6c', '24 時間内 3 回目のロックでハードロック(hard=true)', 'locks=3, hard=true', lockRounds.join(' ') + `; hard=${ch.hard}`, ch.hard === true && ch.locks === 3);
await sleep(2000);
const rfHard = await cog('InitiateAuth', { AuthFlow: 'REFRESH_TOKEN_AUTH', ClientId: CLIENT, AuthParameters: { REFRESH_TOKEN: RT } });
rec('S6-6d', 'ハードロックで AdminUserGlobalSignOut が実行され、既存リフレッシュトークンが拒否される', '拒否', rfHard.err ?? 'STILL VALID', !!rfHard.err && !rfHard.j.AuthenticationResult);
await sleep(8000);
const hl = await login(u6, p6);
rec('S6-6e', 'ロック秒数が過ぎてもハードロックは残り、正しいパスワードを拒否（応答は通常と同一）', '拒否・同一文言', `${shape(hl)}; same text as wrong=${hl.err === wrongErr}`, !!hl.err && hl.err === wrongErr);
const np6 = newPw();
const sp6 = idp(['admin-set-user-password', '--user-pool-id', POOL, '--username', u6, '--password', np6, '--permanent']);
const hl2 = await login(u6, np6);
rec('S6-6f', 'admin-set-user-password ではロックが解けない（新パスワードでも拒否）', '拒否', `set-password ok=${ok(sp6)}; login=${shape(hl2)}; hard=${ctr(u6).hard}`, ok(sp6) && !!hl2.err);
const clr = aws(ADMIN, ['dynamodb', 'update-item', '--table-name', TABLE, '--key', jfile({ PK: S(keyOf(u6)) }), '--update-expression', 'SET hardFlag = :f, fails = :z REMOVE lockUntil, lockLog', '--expression-attribute-values', jfile({ ':f': { BOOL: false }, ':z': DN(0) })]);
const hl3 = await loginRetry(u6, np6);
rec('S6-6g', '管理者が自前カウンタを解除（hardFlag=false・履歴消去）すると新パスワードで入れる', 'tokens', `clear ok=${ok(clr)}${ok(clr) ? '' : ' err=' + clr.out.slice(0, 160)}; ${shape(hl3)}`, ok(clr) && good(hl3));

// ===== S6-7 トリガー遅延（CloudWatch Logs の Define/Verify 実行時間と REPORT）
await sleep(10000);
const lgName = aws(ADMIN, ['lambda', 'get-function-configuration', '--function-name', FN]).json().LoggingConfig?.LogGroup;
const ev = []; let token;
for (let pg = 0; pg < 30; pg++) {
  const args = ['logs', 'filter-log-events', '--log-group-name', lgName, '--filter-pattern', '?"\\"t\\":\\"define\\"" ?"REPORT RequestId"'];
  if (token) args.push('--next-token', token);
  const r = aws(ADMIN, args); if (!ok(r)) break; const j = r.json(); ev.push(...(j.events ?? [])); token = j.nextToken; if (!token) break;
}
const defMs = [], repMs = [], cold = [];
for (const e of ev) {
  const m = e.message;
  const d = /"ms":(\d+)/.exec(m); if (m.includes('"t":"define"') && d && m.includes('CUSTOM_CHALLENGE')) defMs.push(Number(d[1]));
  if (m.startsWith('REPORT')) { const rp = /Duration: ([\d.]+) ms/.exec(m); if (rp) repMs.push(Number(rp[1])); const ini = /Init Duration: ([\d.]+) ms/.exec(m); if (ini) cold.push(Number(ini[1])); }
}
rec('S6-7a', '[B] トリガー関数 1 回あたりの実行時間（Define: DynamoDB 2〜3 呼出し込み。REPORT は Create/Verify も含む全呼出し）', '[実測]', `Define n=${defMs.length} p50=${f(pct(defMs, 50))}ms p95=${f(pct(defMs, 95))}ms max=${f(Math.max(...defMs))}ms; all invocations (REPORT) n=${repMs.length} p50=${f(pct(repMs, 50))} p95=${f(pct(repMs, 95))} max=${f(Math.max(...repMs))}ms; cold starts=${cold.length} (Init avg ${cold.length ? f(cold.reduce((a, b) => a + b, 0) / cold.length) : 0}ms)`, null, '1 ログイン = Define×2 + Create×1 + Verify×1（MFA ありは各 +1）。Verify は AdminInitiateAuth 込みで最も重い');
rec('S6-7b', '[B] 1 ログイン（失敗応答）の往復合計', '[実測]', `p50=${f(pct(tE, 50))}ms p95=${f(pct(tE, 95))}ms (n=${tE.length}, ネットワーク往復込み・クライアント計算除く)`, null, 'トリガー無しの基準は spk6 では測れないため「追加分」は Lambda 内時間の和で示す');

const c = summary();
process.exitCode = c.FAIL ? 1 : 0;
