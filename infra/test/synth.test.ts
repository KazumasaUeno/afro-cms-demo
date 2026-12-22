import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { App, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { build } from '../lib/build.ts';
import { applyBoundary } from '../lib/aspects.ts';
import { ACCOUNTS, TOKYO } from '../lib/config.ts';
import { scpBaselineDocument, scpBaselineSize } from '../lib/policies/scp-baseline.ts';
import { stgBoundaryArn, stgBoundaryDocument } from '../lib/policies/stg-boundary.ts';

function all() {
  const app = new App();
  const stacks = build(app, { envs: ['mgmt', 'stg', 'prod'], allowPlaceholderEmail: true });
  return Object.fromEntries(stacks.map((s) => [s.stackName, Template.fromStack(s)]));
}

test('stg の全 IAM ロールに上限が付く（0 件なら失敗）', () => {
  const t = all()['afrocms-stg-baseline'];
  const roles = Object.values(t.findResources('AWS::IAM::Role'));
  assert.ok(roles.length > 0, 'ロールが 0 件（偽の緑を防ぐ）');
  for (const r of roles) assert.equal(r.Properties.PermissionsBoundary, stgBoundaryArn());
});

test('カスタムリソースの自動生成ロール（autoDeleteObjects）にも上限が付く', () => {
  const app = new App();
  const st = new Stack(app, 'afrocms-stg-x', { env: { account: ACCOUNTS.stg, region: TOKYO } });
  new s3.Bucket(st, 'B', { removalPolicy: RemovalPolicy.DESTROY, autoDeleteObjects: true });
  applyBoundary(st, stgBoundaryArn());
  const roles = Object.values(Template.fromStack(st).findResources('AWS::IAM::Role'));
  assert.ok(roles.length > 0);
  for (const r of roles) assert.equal(r.Properties.PermissionsBoundary, stgBoundaryArn());
});

test('全スタックのタグ（Project/Env/Unit/Disposable）', () => {
  const app = new App();
  const stacks = build(app, { envs: ['mgmt', 'stg', 'prod'], allowPlaceholderEmail: true });
  assert.equal(stacks.length, 11); // mgmt 2 + stg 1+6（data/access/auth/platform/edge/api） + prod 2（prod の U1 本体は includeProdApp のときだけ）
  const asm = app.synth();
  for (const s of stacks) {
    const tags = asm.getStackByName(s.stackName).tags;
    for (const k of ['Project', 'Env', 'Unit', 'Disposable']) assert.ok(tags[k], `${s.stackName} に ${k} が無い`);
  }
  const probe = asm.getStackByName('afrocms-prod-probe').tags;
  assert.equal(probe.Disposable, 'true');
  assert.ok(probe.ExpireAfter);
});

test('S3 バケットは全て BPA・SSL 強制。証跡バケットは RETAIN・バージョニング・Deny 方針', () => {
  const ts = all();
  let n = 0;
  for (const [name, t] of Object.entries(ts)) {
    for (const b of Object.values(t.findResources('AWS::S3::Bucket'))) {
      n++;
      assert.equal(b.Properties.PublicAccessBlockConfiguration.BlockPublicAcls, true, name);
      assert.equal(b.Properties.PublicAccessBlockConfiguration.RestrictPublicBuckets, true, name);
    }
    for (const p of Object.values(t.findResources('AWS::S3::BucketPolicy'))) {
      assert.ok(JSON.stringify(p).includes('aws:SecureTransport'), `${name}: SSL 強制が無い`);
    }
  }
  assert.ok(n >= 2);
  const trail = ts['afrocms-mgmt-trail'];
  const bucket = Object.values(trail.findResources('AWS::S3::Bucket'))[0];
  assert.equal(bucket.DeletionPolicy, 'Retain');
  assert.equal(bucket.Properties.VersioningConfiguration.Status, 'Enabled');
  const pol = JSON.stringify(trail.findResources('AWS::S3::BucketPolicy'));
  assert.ok(pol.includes('s3:PutBucketPolicy') && pol.includes('aws:SourceArn') && pol.includes('ArnNotLike'));
  trail.hasResourceProperties('AWS::CloudTrail::Trail', {
    IsOrganizationTrail: true, IsMultiRegionTrail: true, EnableLogFileValidation: true, IsLogging: true,
  });
});

test('SNS トピックのポリシーに aws:SourceAccount', () => {
  const ts = all();
  let n = 0;
  for (const name of ['afrocms-mgmt-trail', 'afrocms-mgmt-governance']) {
    for (const p of Object.values(ts[name].findResources('AWS::SNS::TopicPolicy'))) {
      n++;
      assert.ok(JSON.stringify(p).includes('aws:SourceAccount'), name);
    }
  }
  assert.ok(n >= 2);
});

test('SCP は 5,120 文字以内・拒否のみ・主要項目を含む', () => {
  const size = scpBaselineSize();
  assert.ok(size > 0 && size <= 5120, `SCP size ${size}`);
  const doc = scpBaselineDocument();
  assert.ok(doc.Statement.every((s) => s.Effect === 'Deny'));
  const j = JSON.stringify(doc);
  for (const k of ['LeaveOrganization', 'arn:aws:iam::*:root', 's3:PutAccountPublicAccessBlock', 'CreateOpenIDConnectProvider', 'FunctionUrlAuthType', 'aws:RequestedRegion', 'iam:CreateUser']) {
    assert.ok(j.includes(k), k);
  }
  const t = all()['afrocms-mgmt-governance'];
  t.resourceCountIs('AWS::Organizations::Policy', 1);
  t.resourceCountIs('AWS::Budgets::Budget', 2);
});

test('境界に C1・C2 の拒否がある', () => {
  const j = JSON.stringify(stgBoundaryDocument());
  for (const k of ['iam:UpdateAssumeRolePolicy', 'iam:AttachRolePolicy', 'iam:PutRolePolicy', 'cdk-afrocms-', 'OrganizationAccountAccessRole', 'AWSReservedSSO', 'iam:PassRole', 'cdk-afrocms-cfn-exec-role-226609361066-ap-northeast-1', 'NotResource', 'iam:PermissionsBoundary']) {
    assert.ok(j.includes(k), k);
  }
  const size = j.length;
  assert.ok(size < 6144, `boundary size ${size}（管理ポリシー上限 6,144）`);
});

test('スクリプトに認証情報を出力するコードが無い', () => {
  const dir = new URL('../scripts/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.mjs'));
  assert.ok(files.length > 0);
  for (const f of files) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    assert.ok(!/console\.(log|error|info)\([^)]*(creds|credentials|SecretAccessKey|SessionToken)/i.test(src), f);
    assert.ok(!/--debug|set -x/.test(src), f);
  }
});

test('アカウント ID が不一致なら synth 失敗', () => {
  const app = new App();
  assert.throws(() => build(app, { envs: ['stg'], callerAccount: ACCOUNTS.prod, allowPlaceholderEmail: true }), /アカウント不一致/);
});

test('メール未設定の実デプロイは失敗（プレースホルダ不可）', () => {
  const saved = process.env.AFROCMS_ALERT_EMAIL;
  delete process.env.AFROCMS_ALERT_EMAIL;
  try {
    assert.throws(() => build(new App(), { envs: ['mgmt'], allowPlaceholderEmail: false }), /AFROCMS_ALERT_EMAIL/);
  } finally {
    if (saved !== undefined) process.env.AFROCMS_ALERT_EMAIL = saved;
  }
});

test('リポジトリのコードにメールアドレスの実値が無い', () => {
  const dir = new URL('../lib/', import.meta.url);
  const walk = (u: URL): string[] =>
    readdirSync(u, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(new URL(e.name + '/', u)) : [new URL(e.name, u).pathname]));
  for (const f of walk(dir)) {
    const src = readFileSync(f.replace(/^\/([A-Za-z]:)/, '$1'), 'utf8');
    const hits = (src.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) ?? []).filter((m) => !m.endsWith('example.invalid'));
    assert.deepEqual(hits, [], f);
  }
});

test('アカウント別予算（prod 1 本・stg はユーザー決定で 0 本）とメール購読の版', () => {
  const a = all();
  a['afrocms-stg-baseline'].resourceCountIs('AWS::Budgets::Budget', 0); // 2026-12-22 ユーザー決定: stg は予算なし（境界が予算の変更を禁じる）
  a['afrocms-prod-baseline'].resourceCountIs('AWS::Budgets::Budget', 1);
  a['afrocms-mgmt-governance'].resourceCountIs('AWS::SNS::Subscription', 1);
  assert.ok(Object.keys(a['afrocms-mgmt-governance'].findResources('AWS::SNS::Subscription'))[0].includes('EmailSubR2'));
});

// ---- U1b 試作（S11〜S15）
import { buildSpike, SPIKES } from '../lib/spikes.ts';
import type { SpikeKey } from '../lib/spikes.ts';
import { classify } from '../spikes-src/s5/detect.mjs';

test('試作 6 本: 名前は afrocms-stg-*・全ロールに上限・使い捨てタグ・stg 以外は拒否', () => {
  for (const key of Object.keys(SPIKES) as SpikeKey[]) {
    const app = new App();
    const st = buildSpike(app, key);
    assert.match(st.stackName, /^afrocms-stg-spk[1-6]-/);
    const t = Template.fromStack(st);
    const roles = Object.values(t.findResources('AWS::IAM::Role'));
    assert.ok(roles.length > 0, `${key}: ロール 0 件`);
    for (const r of roles) assert.equal(r.Properties.PermissionsBoundary, stgBoundaryArn(), key);
    const tags = app.synth().getStackByName(st.stackName).tags;
    assert.equal(tags.Disposable, 'true');
    assert.ok(tags.ExpireAfter);
    assert.throws(() => buildSpike(new App(), key, { callerAccount: ACCOUNTS.prod }), /アカウント不一致/);
  }
});

test('試作: Lambda 関数 URL なし・メール購読なし・SMS なし・DeletionPolicy は削除可', () => {
  for (const key of Object.keys(SPIKES) as SpikeKey[]) {
    const t = Template.fromStack(buildSpike(new App(), key));
    t.resourceCountIs('AWS::Lambda::Url', 0);
    t.resourceCountIs('AWS::SNS::Subscription', key === 'spk5' ? 1 : 0);
    const j = JSON.stringify(t.toJSON());
    assert.ok(!j.includes('"Protocol":"email"'), key);
    assert.ok(!j.includes('SmsConfiguration'), key);
    for (const r of Object.values(t.toJSON().Resources as Record<string, { DeletionPolicy?: string }>)) assert.notEqual(r.DeletionPolicy, 'Retain', key);
  }
});

test('S2: テナントのロールの信頼にタグ形式条件・LeadingKeys に PrincipalTag', () => {
  const t = Template.fromStack(buildSpike(new App(), 'spk2'));
  const j = JSON.stringify(t.toJSON());
  for (const k of ['aws:RequestTag/org', 'org-?*', 'aws:TagKeys', 'dynamodb:LeadingKeys', 'aws:PrincipalTag/org', 'sts:TagSession']) assert.ok(j.includes(k), k);
});

test('S5: 検知の分類（TTL の REMOVE は除外・MODIFY/ユーザーの REMOVE は違反）', () => {
  assert.equal(classify({ eventName: 'MODIFY' }).violation, true);
  assert.equal(classify({ eventName: 'REMOVE', userIdentity: { type: 'Service', principalId: 'dynamodb.amazonaws.com' } }).violation, false);
  assert.equal(classify({ eventName: 'REMOVE' }).violation, true);
  assert.equal(classify({ eventName: 'REMOVE', userIdentity: { type: 'Service', principalId: 'other.amazonaws.com' } }).violation, true);
  assert.equal(classify({ eventName: 'INSERT' }).violation, false);
});

test('S6: CUSTOM_AUTH のみ・SRP/パスワード直送なし・MFA OPTIONAL(TOTP)・3 トリガー・存在秘匿', () => {
  const t = Template.fromStack(buildSpike(new App(), 'spk6'));
  const clients = Object.values(t.findResources('AWS::Cognito::UserPoolClient'));
  assert.equal(clients.length, 2);
  const client = clients.find((c) => c.Properties.ClientName === 'afrocms-stg-spk6-client')!;
  const admin = clients.find((c) => c.Properties.ClientName === 'afrocms-stg-spk6-adminclient')!;
  assert.deepEqual([...admin.Properties.ExplicitAuthFlows].sort(), ['ALLOW_ADMIN_USER_PASSWORD_AUTH', 'ALLOW_REFRESH_TOKEN_AUTH']);
  assert.deepEqual([...client.Properties.ExplicitAuthFlows].sort(), ['ALLOW_CUSTOM_AUTH', 'ALLOW_REFRESH_TOKEN_AUTH']);
  assert.equal(client.Properties.PreventUserExistenceErrors, 'ENABLED');
  const [pool] = Object.values(t.findResources('AWS::Cognito::UserPool'));
  assert.equal(pool.Properties.MfaConfiguration, 'OPTIONAL');
  assert.deepEqual(Object.keys(pool.Properties.LambdaConfig).sort(), ['CreateAuthChallenge', 'DefineAuthChallenge', 'VerifyAuthChallengeResponse']);
  assert.equal(pool.Properties.UsernameConfiguration.CaseSensitive, false);
  t.hasResourceProperties('AWS::DynamoDB::Table', { TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true } });
});
