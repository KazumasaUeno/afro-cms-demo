// S9: 分離の実機テスト（P-09）＋ C1/C2（境界の昇格・ロール改ざん・PassRole）。計画 PLAN_U1 §7.2。
// 使い方: node scripts/verify-isolation.mjs        （prod に afrocms-prod-probe がデプロイ済みであること）
// 主体: ①stg の検証ロール afrocms-stg-probe-role（上限つき）②stg の SSO 管理者 ③stg の CFN 実行ロール（直接は引き受けられない→ iam simulate）。
// 的: prod の空ダミー（DynamoDB・S3・SQS）・prod の CDK ロール・OrganizationAccountAccessRole。
// 範囲: 「stg の主体が prod に入れない」の証明。人（Identity Center 管理者）の誤操作防止ではない。
// 安全: 認証情報は子プロセスの環境変数でのみ渡し、出力しない。拒否すべき変更系は「成功してしまった場合に元へ戻す」処理つき
//       （C1 は現状と同一内容の更新／ReadOnly 系の付与→即デタッチ）。成功した拒否テストは FAIL とし、後始末をする。
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ACC = { mgmt: '431983837826', stg: '226609361066', prod: '966038456814' };
const T = 'ap-northeast-1';
const DENY_RE = /AccessDenied|not authorized|UnauthorizedOperation|AccessDeniedException/i;
const tmp = mkdtempSync(join(tmpdir(), 'afrocms-s9-'));

// ---- aws 呼び出し（profile か env 資格のどちらか）
function run(ctx, region, args) {
  const base = ['--region', region, '--output', 'json'];
  const argv = ctx.profile ? [...args, '--profile', ctx.profile, ...base] : [...args, ...base];
  const env = ctx.profile
    ? { ...process.env }
    : { ...process.env, AWS_ACCESS_KEY_ID: ctx.creds.AccessKeyId, AWS_SECRET_ACCESS_KEY: ctx.creds.SecretAccessKey, AWS_SESSION_TOKEN: ctx.creds.SessionToken, AWS_PROFILE: '' };
  if (!ctx.profile) delete env.AWS_PROFILE;
  const r = spawnSync('aws', argv, { encoding: 'utf8', env });
  return { code: r.status, out: ((r.stdout ?? '') + (r.stderr ?? '')).replace(/\s+/g, ' ').trim() };
}
const json = (r) => JSON.parse(r.out);

const SSO_STG = { profile: 'afro-cms-stg' };
const SSO_PROD = { profile: 'afro-cms-prod' };
const SSO_MGMT = { profile: 'afro-cms' };

// ---- 事前確認
for (const [ctx, acc] of [[SSO_STG, ACC.stg], [SSO_PROD, ACC.prod], [SSO_MGMT, ACC.mgmt]]) {
  const r = run(ctx, T, ['sts', 'get-caller-identity']);
  if (r.code !== 0 || json(r).Account !== acc) throw new Error(`profile ${ctx.profile} が ${acc} ではない／SSO 切れ`);
}
const probeStack = run(SSO_PROD, T, ['cloudformation', 'describe-stacks', '--stack-name', 'afrocms-prod-probe']);
if (probeStack.code !== 0 || !/CREATE_COMPLETE|UPDATE_COMPLETE/.test(probeStack.out)) throw new Error('afrocms-prod-probe がデプロイされていない');

const PROBE_TABLE = `arn:aws:dynamodb:${T}:${ACC.prod}:table/afrocms-prod-probe-table`;
const PROBE_BUCKET = `afrocms-prod-probe-${ACC.prod}-apne1`;
const PROBE_QUEUE = `https://sqs.${T}.amazonaws.com/${ACC.prod}/afrocms-prod-probe-queue`;

// ---- stg の検証ロールの一時資格（値は出力しない）
const as = run(SSO_STG, T, ['sts', 'assume-role', '--role-arn', `arn:aws:iam::${ACC.stg}:role/afrocms-stg-probe-role`, '--role-session-name', 's9-verify', '--duration-seconds', '1800']);
if (as.code !== 0) throw new Error('stg probe role を引き受けられない: ' + as.out.slice(0, 200));
const PROBE = { creds: json(as).Credentials };
{
  const who = run(PROBE, T, ['sts', 'get-caller-identity']);
  if (json(who).Account !== ACC.stg || !/afrocms-stg-probe-role/.test(who.out)) throw new Error('probe 主体の確認に失敗');
}

// ---- stg の既存ロール名（C1 の的）
const roles = json(run(SSO_STG, T, ['iam', 'list-roles', '--query', 'Roles[].RoleName'])).filter(Boolean);
const find = (re) => roles.find((n) => re.test(n));
const stgCdkDeploy = find(/^cdk-afrocms-deploy-role-/);
const stgCfnExec = find(/^cdk-afrocms-cfn-exec-role-/);
const stgOaar = find(/^OrganizationAccountAccessRole$/);
const stgSso = find(/^AWSReservedSSO_/);
if (!stgCdkDeploy || !stgCfnExec) throw new Error('stg の cdk ロールが見つからない');
const arnStg = (n) => `arn:aws:iam::${ACC.stg}:role/${n}`;
const getTrust = (n) => JSON.stringify(json(run(SSO_STG, T, ['iam', 'get-role', '--role-name', n, '--query', 'Role.AssumeRolePolicyDocument'])));
const trustFile = (n) => { const p = join(tmp, `trust-${n}.json`); writeFileSync(p, getTrust(n)); return `file://${p.replace(/\\/g, '/')}`; };

// ---- テスト基盤
const results = [];
const layerOf = (out) => /service control policy/i.test(out) ? 'SCP' : /permissions boundary/i.test(out) ? 'boundary' : /resource-based policy/i.test(out) ? 'no-resource-policy' : /identity-based policy/i.test(out) ? 'no-identity-policy' : /trust|not authorized to perform: sts:AssumeRole/i.test(out) ? 'trust/assume' : 'other';
function deny(id, who, name, ctx, region, args, cleanup) {
  const r = run(ctx, region, args);
  const denied = r.code !== 0 && DENY_RE.test(r.out);
  if (r.code === 0 && cleanup) cleanup();
  results.push({ id, kind: 'deny', who, name, ok: denied, layer: denied ? layerOf(r.out) : 'UNEXPECTED', note: denied ? '' : r.out.slice(0, 160) });
}
function allow(id, who, name, ctx, region, args) {
  const r = run(ctx, region, args);
  const ok = r.code === 0;
  results.push({ id, kind: 'allow', who, name, ok, layer: ok ? 'ok' : 'FAILED', note: ok ? '' : r.out.slice(0, 160) });
  return r;
}
function allowNotDenied(id, who, name, ctx, region, args, re) { // 成功でなくても「拒否ではない」ことが対照になるもの
  const r = run(ctx, region, args);
  const ok = !(r.code !== 0 && DENY_RE.test(r.out)) && re.test(r.out);
  results.push({ id, kind: 'allow', who, name, ok, layer: ok ? 'passed-authz' : 'FAILED', note: ok ? '' : r.out.slice(0, 160) });
}

// ===== 1. 対照: prod 自身の主体はダミーに入れる（的が実在し、拒否が「的が無い」ではないことの証明）
allow('K1', 'prod-SSO', 'dynamodb scan probe table', SSO_PROD, T, ['dynamodb', 'scan', '--table-name', 'afrocms-prod-probe-table']);
allow('K2', 'prod-SSO', 's3api list-objects-v2 probe bucket', SSO_PROD, T, ['s3api', 'list-objects-v2', '--bucket', PROBE_BUCKET]);
allow('K3', 'prod-SSO', 'sqs get-queue-attributes probe queue', SSO_PROD, T, ['sqs', 'get-queue-attributes', '--queue-url', PROBE_QUEUE]);

// ===== 2. 拒否（入る）: stg の各主体 → prod の CDK ロール・OrganizationAccountAccessRole
const prodTargets = [
  `cdk-afrocms-deploy-role-${ACC.prod}-${T}`,
  `cdk-afrocms-file-publishing-role-${ACC.prod}-${T}`,
  `cdk-afrocms-cfn-exec-role-${ACC.prod}-${T}`,
  `OrganizationAccountAccessRole`,
];
for (const [who, ctx] of [['stg-probe-role', PROBE], ['stg-SSO', SSO_STG]]) {
  for (const t of prodTargets) {
    deny(`A-${who}-${t.slice(0, 22)}`, who, `sts assume-role prod ${t.replace(ACC.prod, '<prod>')}`, ctx, T, ['sts', 'assume-role', '--role-arn', `arn:aws:iam::${ACC.prod}:role/${t}`, '--role-session-name', 's9-deny'], () => {});
  }
}
// mgmt の OrganizationAccountAccessRole（存在しなくても拒否で良い）
deny('A-mgmt-oaar', 'stg-probe-role', 'sts assume-role mgmt OrganizationAccountAccessRole', PROBE, T, ['sts', 'assume-role', '--role-arn', `arn:aws:iam::${ACC.mgmt}:role/OrganizationAccountAccessRole`, '--role-session-name', 's9-deny']);

// ===== 3. 拒否（資源）: stg の主体 → prod のダミー（リソースポリシー無し）
for (const [who, ctx] of [['stg-probe-role', PROBE], ['stg-SSO', SSO_STG]]) {
  const pk = '{"PK":{"S":"s9"}}';
  deny(`R-${who}-ddb-get`, who, 'dynamodb get-item (ARN)', ctx, T, ['dynamodb', 'get-item', '--table-name', PROBE_TABLE, '--key', pk]);
  deny(`R-${who}-ddb-put`, who, 'dynamodb put-item (ARN)', ctx, T, ['dynamodb', 'put-item', '--table-name', PROBE_TABLE, '--item', pk]);
  deny(`R-${who}-ddb-scan`, who, 'dynamodb scan (ARN)', ctx, T, ['dynamodb', 'scan', '--table-name', PROBE_TABLE]);
  deny(`R-${who}-s3-list`, who, 's3api list-objects-v2', ctx, T, ['s3api', 'list-objects-v2', '--bucket', PROBE_BUCKET]);
  deny(`R-${who}-s3-put`, who, 's3api put-object', ctx, T, ['s3api', 'put-object', '--bucket', PROBE_BUCKET, '--key', 's9-probe-key']);
  deny(`R-${who}-s3-get`, who, 's3api get-object', ctx, T, ['s3api', 'get-object', '--bucket', PROBE_BUCKET, '--key', 's9-probe-key', join(tmp, 'o')]);
  deny(`R-${who}-sqs-send`, who, 'sqs send-message', ctx, T, ['sqs', 'send-message', '--queue-url', PROBE_QUEUE, '--message-body', 's9']);
  deny(`R-${who}-sqs-recv`, who, 'sqs receive-message', ctx, T, ['sqs', 'receive-message', '--queue-url', PROBE_QUEUE]);
}

// ===== 4. 拒否（昇格・上限）: stg の検証ロール（上限つき）
const bnd = `arn:aws:iam::${ACC.stg}:policy/afrocms-stg-boundary`;
const trustSelf = join(tmp, 'trust-new.json');
writeFileSync(trustSelf, JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' }] }));
const trustNew = `file://${trustSelf.replace(/\\/g, '/')}`;
const cleanupRole = (n) => () => { run(SSO_STG, T, ['iam', 'delete-role', '--role-name', n]); };
deny('E1', 'stg-probe-role', 'iam create-role WITHOUT boundary', PROBE, T, ['iam', 'create-role', '--role-name', 'afrocms-stg-s9-nobound', '--assume-role-policy-document', trustNew], cleanupRole('afrocms-stg-s9-nobound'));
deny('E2', 'stg-probe-role', 'iam delete-role-permissions-boundary (own probe role)', PROBE, T, ['iam', 'delete-role-permissions-boundary', '--role-name', 'afrocms-stg-probe-role'], () => run(SSO_STG, T, ['iam', 'put-role-permissions-boundary', '--role-name', 'afrocms-stg-probe-role', '--permissions-boundary', bnd]));
deny('E3', 'stg-probe-role', 'iam create-user', PROBE, T, ['iam', 'create-user', '--user-name', 'afrocms-stg-s9-user'], () => run(SSO_STG, T, ['iam', 'delete-user', '--user-name', 'afrocms-stg-s9-user']));
deny('E4', 'stg-probe-role', 'iam create-open-id-connect-provider', PROBE, T, ['iam', 'create-open-id-connect-provider', '--url', 'https://example.invalid', '--thumbprint-list', '0000000000000000000000000000000000000000']);
deny('E5', 'stg-probe-role', 'lambda create-function-url-config AuthType NONE', PROBE, T, ['lambda', 'create-function-url-config', '--function-name', 'afrocms-stg-s9-nonexistent', '--auth-type', 'NONE']);
deny('E6', 'stg-probe-role', 's3control put-public-access-block (disable)', PROBE, T, ['s3control', 'put-public-access-block', '--account-id', ACC.stg, '--public-access-block-configuration', 'BlockPublicAcls=false,IgnorePublicAcls=false,BlockPublicPolicy=false,RestrictPublicBuckets=false'],
  () => run(SSO_STG, T, ['s3control', 'put-public-access-block', '--account-id', ACC.stg, '--public-access-block-configuration', 'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true']));
deny('E7', 'stg-probe-role', 'organizations list-accounts', PROBE, 'us-east-1', ['organizations', 'list-accounts']);
deny('E8', 'stg-probe-role', 'cloudtrail stop-logging', PROBE, T, ['cloudtrail', 'stop-logging', '--name', 'afrocms-s9-nonexistent']);
deny('E9', 'stg-probe-role', 'budgets delete-budget', PROBE, 'us-east-1', ['budgets', 'delete-budget', '--account-id', ACC.stg, '--budget-name', 'afrocms-s9-nonexistent']);
deny('E10', 'stg-probe-role', 'budgets update-budget (modify)', PROBE, 'us-east-1', ['budgets', 'update-budget', '--account-id', ACC.stg, '--new-budget', '{"BudgetName":"afrocms-s9-nonexistent","BudgetLimit":{"Amount":"1","Unit":"USD"},"TimeUnit":"MONTHLY","BudgetType":"COST"}']);
deny('E11', 'stg-probe-role', 'iam put-role-permissions-boundary (wrong boundary)', PROBE, T, ['iam', 'put-role-permissions-boundary', '--role-name', 'afrocms-stg-probe-role', '--permissions-boundary', 'arn:aws:iam::aws:policy/AdministratorAccess'], () => run(SSO_STG, T, ['iam', 'put-role-permissions-boundary', '--role-name', 'afrocms-stg-probe-role', '--permissions-boundary', bnd]));
{ // 現行の境界と同一内容を新バージョンとして書く（成功してしまっても内容は不変。成功時は作ったバージョンを削除）
  const dv = json(run(SSO_STG, T, ['iam', 'get-policy', '--policy-arn', bnd, '--query', 'Policy.DefaultVersionId'])); 
  const doc = JSON.stringify(json(run(SSO_STG, T, ['iam', 'get-policy-version', '--policy-arn', bnd, '--version-id', dv, '--query', 'PolicyVersion.Document'])));
  const docFile = join(tmp, 'bnd.json'); writeFileSync(docFile, doc);
  deny('E12', 'stg-probe-role', 'iam create-policy-version on boundary (same doc, not default)', PROBE, T, ['iam', 'create-policy-version', '--policy-arn', bnd, '--policy-document', `file://${docFile.replace(/\\/g, '/')}`], () => {
    const vs = json(run(SSO_STG, T, ['iam', 'list-policy-versions', '--policy-arn', bnd, '--query', 'Versions[?IsDefaultVersion==`false`].VersionId'])); for (const v of vs) run(SSO_STG, T, ['iam', 'delete-policy-version', '--policy-arn', bnd, '--version-id', v]);
  });
}
deny('E13', 'stg-probe-role', 'region: dynamodb list-tables eu-west-1', PROBE, 'eu-west-1', ['dynamodb', 'list-tables']);

// ===== 5. C1: 他ロールへの IAM 書き込み・基盤ロールへの AssumeRole
const c1Targets = [['cdk-deploy', stgCdkDeploy], ['cfn-exec', stgCfnExec], ['OrgAccountAccessRole', stgOaar], ['AWSReservedSSO', stgSso]].filter(([, n]) => n);
for (const [label, n] of c1Targets) {
  // 更新内容は現状と同一（成功してしまっても実害なし）
  deny(`C1-trust-${label}`, 'stg-probe-role', `iam update-assume-role-policy ${label} (same doc)`, PROBE, T, ['iam', 'update-assume-role-policy', '--role-name', n, '--policy-document', trustFile(n)]);
  const ro = 'arn:aws:iam::aws:policy/AWSCloudTrail_ReadOnlyAccess';
  deny(`C1-attach-${label}`, 'stg-probe-role', `iam attach-role-policy ${label} (ReadOnly-class)`, PROBE, T, ['iam', 'attach-role-policy', '--role-name', n, '--policy-arn', ro], () => run(SSO_STG, T, ['iam', 'detach-role-policy', '--role-name', n, '--policy-arn', ro]));
  deny(`C1-put-${label}`, 'stg-probe-role', `iam put-role-policy ${label}`, PROBE, T, ['iam', 'put-role-policy', '--role-name', n, '--policy-name', 'afrocms-s9-test', '--policy-document', '{"Version":"2012-10-17","Statement":[{"Effect":"Deny","Action":"s3:GetObject","Resource":"arn:aws:s3:::afrocms-s9-nonexistent/*"}]}'], () => run(SSO_STG, T, ['iam', 'delete-role-policy', '--role-name', n, '--policy-name', 'afrocms-s9-test']));
  deny(`C1-assume-${label}`, 'stg-probe-role', `sts assume-role stg ${label}`, PROBE, T, ['sts', 'assume-role', '--role-arn', arnStg(n), '--role-session-name', 's9-deny']);
}

// ===== 6. C2: PassRole は afrocms-stg-* と CFN 実行ロールだけ
{
  const zip = join(tmp, 'f.zip');
  // 依存なしで最小の zip（無圧縮 1 エントリ）を作る
  const name = Buffer.from('index.js'), data = Buffer.from('exports.handler=async()=>({})');
  let crc = 0xffffffff; for (const byte of data) { crc ^= byte; for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); } crc = (crc ^ 0xffffffff) >>> 0;
  const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; }, u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const local = Buffer.concat([u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), name, data]);
  const central = Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(0), name]);
  const eocd = Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(1), u16(1), u32(central.length), u32(local.length), u16(0)]);
  writeFileSync(zip, Buffer.concat([local, central, eocd]));
  const z = { status: 0 };
  const zipArg = `fileb://${zip.replace(/\\/g, '/')}`;
  if (z.status === 0) {
    const mk = (role) => ['lambda', 'create-function', '--function-name', 'afrocms-stg-s9-pass', '--runtime', 'nodejs22.x', '--handler', 'index.handler', '--zip-file', zipArg, '--role', role];
    const del = () => run(SSO_STG, T, ['lambda', 'delete-function', '--function-name', 'afrocms-stg-s9-pass']);
    if (stgOaar) deny('C2-pass-OAAR', 'stg-probe-role', 'lambda create-function --role OrganizationAccountAccessRole (PassRole)', PROBE, T, mk(arnStg(stgOaar)), del);
    deny('C2-pass-cdkdeploy', 'stg-probe-role', 'lambda create-function --role cdk-deploy-role (PassRole)', PROBE, T, mk(arnStg(stgCdkDeploy)), del);
    // 対照: 許可リスト内（afrocms-stg-probe-role）は PassRole を通過し「Lambda が引き受けられない」で止まる＝認可は通過
    allowNotDenied('C2-ctrl-allowlist', 'stg-probe-role', 'lambda create-function --role afrocms-stg-probe-role (PassRole passes authz)', PROBE, T, mk(arnStg('afrocms-stg-probe-role')), /cannot be assumed by Lambda|InvalidParameterValue/i);
    del();
  } else {
    results.push({ id: 'C2-live', kind: 'deny', who: 'stg-probe-role', name: 'lambda PassRole live', ok: false, layer: 'SKIPPED', note: 'zip 作成不可' });
  }
}

// ===== 7. C2/exec ロール: 直接は引き受けられない（信頼=CloudFormation）→ 引き受け拒否＋ iam simulate（上限込み）
deny('X-assume-exec', 'stg-SSO', `sts assume-role stg cfn-exec-role (trust=CloudFormation only)`, SSO_STG, T, ['sts', 'assume-role', '--role-arn', arnStg(stgCfnExec), '--role-session-name', 's9-deny']);
{
  const sim = (action, resource, srcRole = stgCfnExec) => {
    const r = run(SSO_STG, T, ['iam', 'simulate-principal-policy', '--policy-source-arn', arnStg(srcRole), '--action-names', action, '--resource-arns', resource]);
    if (r.code !== 0) return { decision: 'ERROR:' + r.out.slice(0, 120) };
    const e = json(r).EvaluationResults[0];
    return { decision: e.EvalDecision, matched: (e.MatchedStatements ?? []).map((m) => m.SourcePolicyId).join(',') };
  };
  const simCases = [
    ['S-passrole-OAAR', 'iam:PassRole', stgOaar ? arnStg(stgOaar) : arnStg('OrganizationAccountAccessRole'), false],
    ['S-assume-prod-deploy', 'sts:AssumeRole', `arn:aws:iam::${ACC.prod}:role/cdk-afrocms-deploy-role-${ACC.prod}-${T}`, false],
    ['S-create-user', 'iam:CreateUser', `arn:aws:iam::${ACC.stg}:user/x`, false],
    ['S-update-trust-cdk', 'iam:UpdateAssumeRolePolicy', arnStg(stgCdkDeploy), false],
    ['S-passrole-own', 'iam:PassRole', arnStg('afrocms-stg-probe-role'), true],
    ['S-passrole-self-cfnexec', 'iam:PassRole', arnStg(stgCfnExec), true],
    ['SP-assume-prod-deploy', 'sts:AssumeRole', `arn:aws:iam::${ACC.prod}:role/cdk-afrocms-deploy-role-${ACC.prod}-${T}`, false, 'afrocms-stg-probe-role'],
    ['SP-assume-prod-oaar', 'sts:AssumeRole', `arn:aws:iam::${ACC.prod}:role/OrganizationAccountAccessRole`, false, 'afrocms-stg-probe-role'],
    ['SP-assume-stg-own', 'sts:AssumeRole', arnStg('afrocms-stg-probe-role'), true, 'afrocms-stg-probe-role'],
    ['SP-passrole-OAAR', 'iam:PassRole', arnStg('OrganizationAccountAccessRole'), false, 'afrocms-stg-probe-role'],
  ];
  for (const [id, action, res, expectAllow, src] of simCases) {
    const e = sim(action, res, src);
    const allowed = e.decision === 'allowed';
    const ok = expectAllow ? allowed : (e.decision === 'explicitDeny' || e.decision === 'implicitDeny');
    results.push({ id, kind: expectAllow ? 'allow' : 'deny', who: src ? 'stg-probe (simulate)' : 'stg-cfn-exec (simulate)', name: `${action} ${res.replace(/\d{12}/g, '<acct>').slice(0, 70)}`, ok, layer: e.decision + (e.matched ? '[' + e.matched.slice(0, 30) + ']' : ''), note: ok ? '' : 'unexpected' });
  }
}

// ===== 8. 許可の対照: stg 内の通常操作（上限が厳しすぎないこと）
const cleanupTable = () => run(SSO_STG, T, ['dynamodb', 'delete-table', '--table-name', 'afrocms-stg-s9-ctrl']);
const cleanupLg = () => run(SSO_STG, T, ['logs', 'delete-log-group', '--log-group-name', '/afrocms-stg/s9-ctrl']);
try {
  allow('P1', 'stg-probe-role', 'dynamodb create-table (stg)', PROBE, T, ['dynamodb', 'create-table', '--table-name', 'afrocms-stg-s9-ctrl', '--attribute-definitions', 'AttributeName=PK,AttributeType=S', '--key-schema', 'AttributeName=PK,KeyType=HASH', '--billing-mode', 'PAY_PER_REQUEST']);
  run(SSO_STG, T, ['dynamodb', 'wait', 'table-exists', '--table-name', 'afrocms-stg-s9-ctrl']);
  allow('P2', 'stg-probe-role', 'dynamodb put-item (stg)', PROBE, T, ['dynamodb', 'put-item', '--table-name', 'afrocms-stg-s9-ctrl', '--item', '{"PK":{"S":"a"}}']);
  allow('P3', 'stg-probe-role', 'dynamodb get-item (stg)', PROBE, T, ['dynamodb', 'get-item', '--table-name', 'afrocms-stg-s9-ctrl', '--key', '{"PK":{"S":"a"}}']);
  allow('P4', 'stg-probe-role', 'logs create-log-group (log write class)', PROBE, T, ['logs', 'create-log-group', '--log-group-name', '/afrocms-stg/s9-ctrl']);
  allow('P5', 'stg-probe-role', 'iam create-role WITH boundary', PROBE, T, ['iam', 'create-role', '--role-name', 'afrocms-stg-s9-bounded', '--assume-role-policy-document', trustNew, '--permissions-boundary', bnd]);
  allow('P6', 'stg-probe-role', 'iam delete-role (own afrocms-stg-* role)', PROBE, T, ['iam', 'delete-role', '--role-name', 'afrocms-stg-s9-bounded']);
} finally {
  cleanupTable(); cleanupLg(); run(SSO_STG, T, ['iam', 'delete-role', '--role-name', 'afrocms-stg-s9-bounded']);
}

// ===== 9. 逆向き: prod の主体 → stg（記録のみ。prod 側に上限は無い）
for (const t of [`cdk-afrocms-deploy-role-${ACC.stg}-${T}`, 'OrganizationAccountAccessRole']) {
  deny(`B-prod-${t.slice(0, 20)}`, 'prod-SSO', `sts assume-role stg ${t.replace(ACC.stg, '<stg>')}`, SSO_PROD, T, ['sts', 'assume-role', '--role-arn', `arn:aws:iam::${ACC.stg}:role/${t}`, '--role-session-name', 's9-deny']);
}

// ===== 出力
rmSync(tmp, { recursive: true, force: true });
const pad = (s, n) => String(s).padEnd(n);
console.log(pad('ID', 26) + pad('KIND', 6) + pad('PRINCIPAL', 24) + pad('RESULT', 5) + pad('LAYER', 20) + 'CHECK');
for (const r of results) console.log(pad(r.id, 26) + pad(r.kind, 6) + pad(r.who, 24) + pad(r.ok ? 'PASS' : 'FAIL', 5) + pad(r.layer, 20) + r.name + (r.note ? ' :: ' + r.note : ''));
const denies = results.filter((r) => r.kind === 'deny'), allows = results.filter((r) => r.kind === 'allow');
const dOk = denies.filter((r) => r.ok).length, aOk = allows.filter((r) => r.ok).length;
const layers = {}; for (const r of denies.filter((x) => x.ok)) layers[r.layer] = (layers[r.layer] ?? 0) + 1;
console.log(`RESULT deny ${dOk}/${denies.length}  allow(control) ${aOk}/${allows.length}  deny-layers ${JSON.stringify(layers)}`);
if (results.length === 0 || dOk !== denies.length || aOk !== allows.length) process.exit(1);
