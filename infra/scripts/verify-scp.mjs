// S6: SCP の効きの確認。「成功すべきもの」が全て成功（締め出しなし）／「拒否すべきもの」が全て SCP の explicit deny。
// 使い方: node scripts/verify-scp.mjs --env stg|prod
// 安全: 拒否テストは「SCP afrocms-scp-baseline が当該アカウントにアタッチ済み」を管理アカウントで確認できたときだけ実行する
//       （未アタッチだと作成系が実際に成功してしまうため）。LeaveOrganization 等の破壊的な呼び出しは試さない。
import { spawnSync } from 'node:child_process';

const ACCOUNTS = { stg: '226609361066', prod: '966038456814' };
const PROFILES = { stg: 'afro-cms-stg', prod: 'afro-cms-prod' };
const env = process.argv[process.argv.indexOf('--env') + 1];
if (!ACCOUNTS[env]) throw new Error('--env stg|prod');
const profile = PROFILES[env];

function awsP(prof, region, ...args) {
  const r = spawnSync('aws', [...args, '--profile', prof, '--region', region, '--output', 'json'], { encoding: 'utf8' });
  return { code: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') };
}
const aws = (region, ...args) => awsP(profile, region, ...args);

const who = JSON.parse(aws('ap-northeast-1', 'sts', 'get-caller-identity').out).Account;
if (who !== ACCOUNTS[env]) throw new Error(`アカウント不一致 ${who}`);

const mg = awsP('afro-cms', 'us-east-1', 'organizations', 'list-policies-for-target', '--target-id', who, '--filter', 'SERVICE_CONTROL_POLICY');
const attached = mg.code === 0 && JSON.parse(mg.out).Policies.some((p) => p.Name === 'afrocms-scp-baseline');
console.log(`SCP afrocms-scp-baseline attached to ${who}: ${attached}`);

const T = 'ap-northeast-1';
const allow = [
  ['sts get-caller-identity', T, ['sts', 'get-caller-identity']],
  ['dynamodb list-tables (tokyo)', T, ['dynamodb', 'list-tables']],
  ['s3api list-buckets', T, ['s3api', 'list-buckets']],
  ['cloudformation list-stacks (tokyo)', T, ['cloudformation', 'list-stacks']],
  ['cloudformation list-stacks (us-east-1)', 'us-east-1', ['cloudformation', 'list-stacks']],
  ['iam list-roles (global)', 'us-east-1', ['iam', 'list-roles', '--max-items', '1']],
  // C6: リージョン制限の除外（グローバルサービス）
  ['C6 sts get-caller-identity via eu-west-1 (NotAction sts:*)', 'eu-west-1', ['sts', 'get-caller-identity']],
  ['C6 iam list-roles via eu-west-1 (NotAction iam:*)', 'eu-west-1', ['iam', 'list-roles', '--max-items', '1']],
];
const deny = [
  ['iam create-open-id-connect-provider', T, ['iam', 'create-open-id-connect-provider', '--url', 'https://example.invalid', '--thumbprint-list', '0000000000000000000000000000000000000000']],
  ['iam create-user', T, ['iam', 'create-user', '--user-name', 'afrocms-scp-test-user']],
  ['s3control put-public-access-block (解除)', T, ['s3control', 'put-public-access-block', '--account-id', who, '--public-access-block-configuration', 'BlockPublicAcls=false,IgnorePublicAcls=false,BlockPublicPolicy=false,RestrictPublicBuckets=false']],
  ['dynamodb list-tables eu-west-1 (region)', 'eu-west-1', ['dynamodb', 'list-tables']],
  ['cloudtrail stop-logging', T, ['cloudtrail', 'stop-logging', '--name', 'afrocms-scp-test-nonexistent']],
  ['lambda create-function-url-config AuthType NONE', T, ['lambda', 'create-function-url-config', '--function-name', 'afrocms-scp-test-nonexistent', '--auth-type', 'NONE']],
];
const scpDenied = (out) => /explicit deny in a service control policy/i.test(out);
let okAllow = 0, okDeny = 0, bad = 0;
for (const [name, region, args] of allow) {
  const r = aws(region, ...args);
  if (r.code === 0 && !scpDenied(r.out)) { okAllow++; console.log(`ALLOW ok   ${name}`); }
  else { bad++; console.log(`ALLOW FAIL ${name} :: ${r.out.slice(0, 160).replace(/\s+/g, ' ')}`); }
}
if (!attached) { console.log('未アタッチのため拒否テストは実行しない'); console.log(`RESULT env=${env} allow ${okAllow}/${allow.length} deny skipped`); process.exit(2); }
for (const [name, region, args] of deny) {
  const r = aws(region, ...args);
  if (r.code !== 0 && scpDenied(r.out)) { okDeny++; console.log(`DENY  ok   ${name} (SCP)`); }
  else { bad++; console.log(`DENY  FAIL ${name} :: ${r.out.slice(0, 200).replace(/\s+/g, ' ')}`); }
}
console.log(`RESULT env=${env} allow ${okAllow}/${allow.length} deny ${okDeny}/${deny.length} bad=${bad}`);
if (okAllow + okDeny === 0 || bad > 0) process.exit(1);
