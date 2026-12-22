// S14 / 試作 S4: Cognito の MFA（利用者ごと）とロック — AC-F01-04・AC-F01-06（AC-F01-03）。計画 PLAN_U1 §8。
// 前提: `cdk deploy afrocms-stg-spk4-cognito -c env=stg -c spike=spk4 --profile afro-cms-stg`。測定後に destroy（プールごとユーザーも消える）。
// 安全: ユーザーは *@example.invalid・メール不送信(SUPPRESS)・パスワードはメモリ内の乱数のみ・TOTP の秘密/トークンは出力しない（JWT は要求の名前と種類だけ）。
import { createHmac, randomBytes } from 'node:crypto';
import { ADMIN, aws, ok, mustBeStg, stackOutputs, rec, summary, sleep, rid } from './_spike-lib.mjs';

mustBeStg();
const { PoolId: POOL, ClientId: CLIENT } = stackOutputs('afrocms-stg-spk4-cognito');
const R = rid();
const newPw = () => 'Aa1!' + randomBytes(12).toString('base64url');
const idp = (args, sign = true) => aws(ADMIN, ['cognito-idp', ...args], { noSign: !sign });
const claims = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));

function mkUser(name, pw) {
  let r = idp(['admin-create-user', '--user-pool-id', POOL, '--username', name, '--message-action', 'SUPPRESS', '--user-attributes', `Name=email,Value=${name}@example.invalid`, 'Name=email_verified,Value=true']);
  if (!ok(r)) throw new Error('create: ' + r.out.slice(0, 120));
  r = idp(['admin-set-user-password', '--user-pool-id', POOL, '--username', name, '--password', pw, '--permanent']);
  if (!ok(r)) throw new Error('setpw: ' + r.out.slice(0, 120));
}
const login = (name, pw) => idp(['initiate-auth', '--client-id', CLIENT, '--auth-flow', 'USER_PASSWORD_AUTH', '--auth-parameters', `USERNAME=${name},PASSWORD=${pw}`], false);
const errOf = (r) => (/\((\w+)\)/.exec(r.out)?.[1] ?? '?') + ':' + (/: (.*)$/.exec(r.out)?.[1] ?? '').slice(0, 80);

// ---- RFC 6238（SHA-1・30 秒・6 桁）
function b32(s) { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const c of s.replace(/=+$/, '')) bits += A.indexOf(c).toString(2).padStart(5, '0'); const b = []; for (let i = 0; i + 8 <= bits.length; i += 8) b.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(b); }
function totp(secret, t = Date.now()) {
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = createHmac('sha1', b32(secret)).update(c).digest(); const o = h[19] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, '0');
}
let lastStep = -1;
/** Cognito は同じ 30 秒枠のコードを再利用不可（ExpiredCodeException）。次の枠まで待って発行する。 */
async function freshTotp(secret) { while (Math.floor(Date.now() / 30000) <= lastStep) await sleep(1000); lastStep = Math.floor(Date.now() / 30000); return totp(secret); }
// RFC 6238 付録 B のテストベクタで自己検証（SHA-1・秘密 "12345678901234567890"・T=59s → 8 桁 94287082 の下 6 桁 287082）
const rfcSecret = '12345678901234567890';
const rfcB32 = (() => { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const x of Buffer.from(rfcSecret)) bits += x.toString(2).padStart(8, '0'); let o = ''; for (let i = 0; i < bits.length; i += 5) o += A[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return o; })();
rec('S4-0', 'TOTP 実装の RFC 6238 テストベクタ（T=59）', '287082', totp(rfcB32, 59000), totp(rfcB32, 59000) === '287082');

// ===== ① MFA 未登録（OPTIONAL）でログインでき、登録の有無が改ざん不能に判定できるか
const u1 = `u1${R}`, p1 = newPw();
mkUser(u1, p1);
let r = login(u1, p1);
const tok1 = ok(r) ? r.json().AuthenticationResult : null;
const c1 = tok1 ? claims(tok1.AccessToken) : {};
const id1 = tok1 ? claims(tok1.IdToken) : {};
rec('S4-1a', 'MFA 未登録でもログインでき、トークンが返る（OPTIONAL）', 'success・チャレンジなし', ok(r) ? (tok1 ? 'tokens issued' : 'challenge=' + r.json().ChallengeName) : errOf(r), !!tok1);
rec('S4-1b', '署名つきトークンの要求に mfa_enrolled（サーバー側 Lambda が付与）がある', 'access/id とも mfa_enrolled="false"', `access=${c1.mfa_enrolled}; id=${id1.mfa_enrolled}; access.claim.names=${Object.keys(c1).filter((k) => !['sub', 'jti', 'origin_jti', 'event_id'].includes(k)).sort().join(',')}; id.has_amr=${'amr' in id1}`, c1.mfa_enrolled === 'false' && id1.mfa_enrolled === 'false');
const ag = idp(['admin-get-user', '--user-pool-id', POOL, '--username', u1]).json();
rec('S4-1c', '対案: AdminGetUser の UserMFASettingList（サーバー側 API）で登録有無が分かる', '空配列', `list=${JSON.stringify(ag.UserMFASettingList ?? [])} preferred=${ag.PreferredMfaSetting ?? 'none'}`, (ag.UserMFASettingList ?? []).length === 0);

// ===== ③ 登録を強制する流れ（登録 API だけは未登録トークンで通る）
let assoc = tok1 ? idp(['associate-software-token', '--access-token', tok1.AccessToken], false) : { code: 1, out: 'no token' };
const secret = ok(assoc) ? assoc.json().SecretCode : null;
rec('S4-3a', '未登録(mfa_enrolled=false)のトークンで登録 API(associate-software-token)は通る', 'success', ok(assoc) ? 'success' : errOf(assoc), ok(assoc));
if (secret) {
  const bad = idp(['verify-software-token', '--access-token', tok1.AccessToken, '--user-code', '000000', '--friendly-device-name', 'spk'], false);
  rec('S4-2a', '誤ったコードでは登録できない', '拒否', ok(bad) && bad.json().Status === 'SUCCESS' ? 'SUCCESS' : errOf(bad) || bad.json().Status, !(ok(bad) && bad.json().Status === 'SUCCESS'));
  const v = idp(['verify-software-token', '--access-token', tok1.AccessToken, '--user-code', await freshTotp(secret), '--friendly-device-name', 'spk'], false);
  rec('S4-2b', '正しい TOTP で登録完了', 'Status=SUCCESS', ok(v) ? v.json().Status : errOf(v), ok(v) && v.json().Status === 'SUCCESS');
  const pref = idp(['set-user-mfa-preference', '--access-token', tok1.AccessToken, '--software-token-mfa-settings', 'Enabled=true,PreferredMfa=true'], false);
  rec('S4-2c', 'MFA を有効に設定', 'success', ok(pref) ? 'success' : errOf(pref), ok(pref));
}

// ===== ② 登録後は次回ログインで TOTP のチャレンジ
r = login(u1, p1);
const j = ok(r) ? r.json() : {};
rec('S4-2d', '登録後のログインは SOFTWARE_TOKEN_MFA のチャレンジ', 'ChallengeName=SOFTWARE_TOKEN_MFA', j.ChallengeName ?? errOf(r), j.ChallengeName === 'SOFTWARE_TOKEN_MFA');
let tok2 = null;
if (j.ChallengeName === 'SOFTWARE_TOKEN_MFA') {
  const wrong = idp(['respond-to-auth-challenge', '--client-id', CLIENT, '--challenge-name', 'SOFTWARE_TOKEN_MFA', '--session', j.Session, '--challenge-responses', `USERNAME=${u1},SOFTWARE_TOKEN_MFA_CODE=000000`], false);
  rec('S4-2e', '誤った TOTP は拒否', '拒否', ok(wrong) ? 'accepted' : errOf(wrong), !ok(wrong));
  const r2 = login(u1, p1); const j2 = r2.json();
  const good = idp(['respond-to-auth-challenge', '--client-id', CLIENT, '--challenge-name', 'SOFTWARE_TOKEN_MFA', '--session', j2.Session, '--challenge-responses', `USERNAME=${u1},SOFTWARE_TOKEN_MFA_CODE=${await freshTotp(secret)}`], false);
  tok2 = ok(good) ? good.json().AuthenticationResult : null;
  const c2 = tok2 ? claims(tok2.AccessToken) : {};
  rec('S4-2f', '正しい TOTP でトークン発行・mfa_enrolled が true に変わる', 'access mfa_enrolled="true"', tok2 ? `mfa_enrolled=${c2.mfa_enrolled}; amr=${'amr' in claims(tok2.IdToken) ? JSON.stringify(claims(tok2.IdToken).amr) : 'absent'}` : errOf(good), tok2 && c2.mfa_enrolled === 'true');
  rec('S4-1d', '古いトークン(登録前に発行)の claim は更新されない（トークン寿命ぶん古い）', 'mfa_enrolled="false" のまま', `stale=${c1.mfa_enrolled}`, null, 'API 側は MFA 完了の証拠を claim だけに頼らず、必要ならサーバー側で再確認');
  // 利用者自身による MFA の解除（OPTIONAL の穴）
  if (tok2) {
  const off = idp(['set-user-mfa-preference', '--access-token', tok2.AccessToken, '--software-token-mfa-settings', 'Enabled=false'], false);
  const ag2 = idp(['admin-get-user', '--user-pool-id', POOL, '--username', u1]).json();
  rec('S4-3b', '利用者自身が自分の MFA を解除できるか（OPTIONAL の穴）', '[実測] 解除できるなら API 側の強制(403)が最終防衛', `set pref ok=${ok(off)}; after list=${JSON.stringify(ag2.UserMFASettingList ?? [])}`, null, ok(off) ? '解除可能: 「AFRO は必須」は API 側の mfa_enrolled 検査で強制し、解除後は再登録フローへ' : '解除不可');
  }
}

// ===== ⑥ ユーザー列挙の防止
const u2 = `u2${R}`, p2 = newPw();
mkUser(u2, p2);
const wrongPw = login(u2, newPw());
const noUser = login(`nouser${R}`, newPw());
rec('S4-6a', '存在しないユーザー vs 誤パスワードで応答が同一（PreventUserExistenceErrors）', '同一のエラー', `real=${errOf(wrongPw)} | none=${errOf(noUser)}`, errOf(wrongPw) === errOf(noUser));
const fp1 = idp(['forgot-password', '--client-id', CLIENT, '--username', u2], false);
const fp2 = idp(['forgot-password', '--client-id', CLIENT, '--username', `nouser${R}`], false);
rec('S4-6b', 'forgot-password の応答が存在有無で同一', '同一', `real=${ok(fp1) ? 'ok' : errOf(fp1)} | none=${ok(fp2) ? 'ok' : errOf(fp2)}`, (ok(fp1) ? 'ok' : errOf(fp1)) === (ok(fp2) ? 'ok' : errOf(fp2)));

// ===== ④ ロック
const u3 = `u3${R}`, p3 = newPw();
mkUser(u3, p3);
const bad = () => login(u3, newPw());
const seq = [];
let lockedAt = -1;
for (let i = 1; i <= 12; i++) {
  const t = Date.now(); const x = bad(); const ms = Date.now() - t;
  const e = errOf(x); seq.push(`${i}:${/exceeded/i.test(e) ? 'LOCK' : 'bad'}`);
  if (/exceeded/i.test(e) && lockedAt < 0) { lockedAt = i; break; }
}
rec('S4-4a', '連続失敗でロックが掛かるまでの回数', '[実測]', `lock at attempt #${lockedAt} (${seq.join(' ')})`, null);
// 正しいパスワードでもロック中は拒否されるか・解除までの時間
const tL = Date.now();
let unlockS = null;
const first = login(u3, p3);
rec('S4-4b', 'ロック直後は正しいパスワードでも拒否', '拒否', ok(first) ? 'accepted' : errOf(first), null);
for (let i = 0; i < 80 && unlockS === null; i++) { const x = login(u3, p3); if (ok(x)) unlockS = (Date.now() - tL) / 1000; else await sleep(1500); }
rec('S4-4c', '1 回目のロックの長さ（正しいパスワードが通るまで）', '[実測]', unlockS === null ? '>120s（未解除）' : `${unlockS.toFixed(1)}s`, null);
// 成功でリセットされるか: 失敗 4 回→成功→失敗 4 回でロックしないか
let resetOk = true; const st = [];
for (let k = 0; k < 4; k++) bad(); const s1 = login(u3, p3); for (let k = 0; k < 4; k++) { const e = errOf(bad()); st.push(/exceeded/i.test(e) ? 'L' : 'b'); }
resetOk = !st.includes('L');
rec('S4-4d', '成功でカウンタがリセットされる（失敗4→成功→失敗4でロックなし）', 'ロックなし', `success=${ok(s1)}; seq=${st.join('')}`, null, resetOk ? 'リセットされる' : 'リセットされない or 先のロックの名残');
// 2 回目のロック（増え方）
const lock2 = () => { let n = 0; for (let i = 0; i < 15; i++) { n++; if (/exceeded/i.test(errOf(bad()))) return n; } return -1; };
const n2 = lock2(); const tL2 = Date.now(); let un2 = null;
for (let i = 0; i < 100 && un2 === null; i++) { const x = login(u3, p3); if (ok(x)) un2 = (Date.now() - tL2) / 1000; else await sleep(2000); }
rec('S4-4e', '2 回目のロック（増え方）', '[実測] 1 回目より長い', `lock after ${n2} bad; unlock after ${un2 === null ? '>200s' : un2.toFixed(1) + 's'} (1回目 ${unlockS === null ? '>120s' : unlockS.toFixed(1) + 's'})`, null);
// 管理者による解除
const n3 = lock2(); const gso = idp(['admin-user-global-sign-out', '--user-pool-id', POOL, '--username', u3]);
const afterGso = login(u3, p3);
const rp = idp(['admin-set-user-password', '--user-pool-id', POOL, '--username', u3, '--password', p3, '--permanent']);
const afterReset = login(u3, p3);
rec('S4-4f', '管理者の解除手段: GlobalSignOut / admin-set-user-password でロックが解けるか', '[実測]', `locked#${n3}; globalSignOut ok=${ok(gso)} → login ${ok(afterGso) ? 'ok' : 'still locked'}; set-password ok=${ok(rp)} → login ${ok(afterReset) ? 'ok' : 'still locked'}`, null);

// ===== ⑤ 補強案（公式仕様の確認は別途。実機では測らない）
rec('S4-5', '補強案(WAF 回数制限・脅威保護 Plus)', '見積のみ', '実機測定なし（Plus は使わない）。公式仕様・料金は証跡の注記を参照', null);
const c = summary();
process.exitCode = c.FAIL ? 1 : 0;
