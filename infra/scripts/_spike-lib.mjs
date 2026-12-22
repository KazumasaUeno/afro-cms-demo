// U1b 試作の共通部品。AWS CLI v2 のみ使用。認証情報は子プロセスの環境変数にだけ渡し、出力しない（計画 §5.8）。
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, createHmac, randomBytes } from 'node:crypto';

export const ACC_STG = '226609361066';
export const REGION = 'ap-northeast-1';
export const PROFILE = 'afro-cms-stg';
export const ADMIN = { profile: PROFILE };
const tmp = mkdtempSync(join(tmpdir(), 'afrocms-spk-'));
process.on('exit', () => { try { rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ } });

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const rid = () => randomBytes(3).toString('hex');

/** 出力を 1 行に潰して返す。code!==0 は失敗。 */
export function aws(ctx, args, { region = REGION, noSign = false } = {}) {
  const argv = [...args, '--region', region, '--output', 'json'];
  const env = { ...process.env };
  if (noSign) argv.push('--no-sign-request');
  else if (ctx.profile) argv.push('--profile', ctx.profile);
  else {
    env.AWS_ACCESS_KEY_ID = ctx.cred.AccessKeyId;
    env.AWS_SECRET_ACCESS_KEY = ctx.cred.SecretAccessKey;
    env.AWS_SESSION_TOKEN = ctx.cred.SessionToken;
    delete env.AWS_PROFILE;
  }
  const r = spawnSync('aws', argv, { encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 });
  const out = ((r.stdout ?? '') + (r.stderr ?? '')).replace(/\s+/g, ' ').trim();
  return { code: r.status, out, json: () => (r.stdout && r.stdout.trim() ? JSON.parse(r.stdout) : {}) };
}
export const ok = (r) => r.code === 0;
export const denied = (r) => r.code !== 0 && /AccessDenied|not authorized|UnauthorizedOperation/i.test(r.out);

/** JSON をファイルにして file:// を返す。 */
export function jfile(obj) {
  const p = join(tmp, randomBytes(4).toString('hex') + '.json');
  writeFileSync(p, JSON.stringify(obj));
  return `file://${p.replace(/\\/g, '/')}`;
}

export function mustBeStg() {
  const r = aws(ADMIN, ['sts', 'get-caller-identity']);
  if (r.code !== 0 || r.json().Account !== ACC_STG) throw new Error(`profile ${PROFILE} が stg(${ACC_STG}) ではない／SSO 切れ。中止`);
}

/** ロールを引き受けて ctx（env 資格）を返す。tags があればセッションタグ。 */
export function assume(from, roleName, { tags, session = 'spk', seconds = 3000 } = {}) {
  const args = ['sts', 'assume-role', '--role-arn', `arn:aws:iam::${ACC_STG}:role/${roleName}`, '--role-session-name', session, '--duration-seconds', String(seconds)];
  if (tags) args.push('--tags', jfile(Object.entries(tags).map(([Key, Value]) => ({ Key, Value }))));
  const r = aws(from, args);
  if (r.code !== 0) return { error: r.out.slice(0, 220) };
  return { cred: r.json().Credentials };
}

export function stackOutputs(stack) {
  const r = aws(ADMIN, ['cloudformation', 'describe-stacks', '--stack-name', stack]);
  if (r.code !== 0) throw new Error(`stack ${stack} が無い: ${r.out.slice(0, 120)}`);
  return Object.fromEntries((r.json().Stacks[0].Outputs ?? []).map((o) => [o.OutputKey, o.OutputValue]));
}

// ---- 結果表
export const results = [];
export function rec(id, name, expected, actual, pass, note = '') {
  results.push({ id, name, expected, actual, verdict: pass === null ? 'INFO' : pass ? 'PASS' : 'FAIL', note });
  console.log(`[${pass === null ? 'INFO' : pass ? 'PASS' : 'FAIL'}] ${id} ${name} | expected: ${expected} | actual: ${actual}${note ? ' | ' + note : ''}`);
}
export function summary() {
  const c = { PASS: 0, FAIL: 0, INFO: 0 };
  for (const r of results) c[r.verdict]++;
  console.log(`SUMMARY pass=${c.PASS} fail=${c.FAIL} info=${c.INFO}`);
  return c;
}

// ---- DynamoDB の型付き JSON の短縮
export const S = (v) => ({ S: v });
export const N = (v) => ({ N: String(v) });

// ---- SigV4（AppSync Events の発行用。標準 crypto のみ）
const h = (d) => createHash('sha256').update(d).digest('hex');
const hm = (k, d) => createHmac('sha256', k).update(d).digest();
export function sigv4Headers({ cred, host, path, body, service, region }) {
  const t = new Date();
  const amz = t.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amz.slice(0, 8);
  const hdrs = { 'content-type': 'application/json', host, 'x-amz-date': amz, 'x-amz-security-token': cred.SessionToken };
  const keys = Object.keys(hdrs).sort();
  const canon = ['POST', path, '', ...keys.map((k) => `${k}:${hdrs[k]}`), '', keys.join(';'), h(body)].join('\n');
  const scope = `${date}/${region}/${service}/aws4_request`;
  const sts = ['AWS4-HMAC-SHA256', amz, scope, h(canon)].join('\n');
  const key = hm(hm(hm(hm('AWS4' + cred.SecretAccessKey, date), region), service), 'aws4_request');
  const sig = createHmac('sha256', key).update(sts).digest('hex');
  return { 'Content-Type': hdrs['content-type'], 'X-Amz-Date': amz, 'X-Amz-Security-Token': cred.SessionToken, Authorization: `AWS4-HMAC-SHA256 Credential=${cred.AccessKeyId}/${scope}, SignedHeaders=${keys.join(';')}, Signature=${sig}` };
}

export function exportAdminCred() {
  const r = spawnSync('aws', ['configure', 'export-credentials', '--profile', PROFILE, '--format', 'process'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('export-credentials 失敗');
  const j = JSON.parse(r.stdout);
  return { AccessKeyId: j.AccessKeyId, SecretAccessKey: j.SecretAccessKey, SessionToken: j.SessionToken };
}
