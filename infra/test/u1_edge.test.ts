// U1 の残り（配信・HTTP API・WAF・監査・資源ポリシー・移行ロール・仲介 Lambda）の合成テスト。0 件ヒットは失敗（偽の緑を防ぐ）。stg と prod の両方。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { ACCESS_PATTERNS } from '../lib/access-patterns.ts';
import { build } from '../lib/build.ts';
import { ACCOUNTS, VIRGINIA, TOKYO } from '../lib/config.ts';
import {
  CMS_ROUTES, PUBLIC_ROUTES, FN, GLOBAL_ASSUMERS, GLOBAL_KEY_PATTERNS, PROJECTION_WRITE_PATTERNS, MIGRATION_CUTOFF, STS_BROKER, TENANT_BROKER_INVOKERS, breakGlassRoleName, formsBucketName, fnRoleArn, fnRoleName,
  globalRoleName, migrationRoleName, pfx, roleArn, tableName, tenantRoleName, webBucketName,
} from '../lib/names.ts';
import type { AppEnv } from '../lib/names.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const ENVS: AppEnv[] = ['stg', 'prod'];
const app = new App();
const built = build(app, { envs: ['mgmt', 'stg', 'prod'], allowPlaceholderEmail: true, includeProdApp: true });
const T: Record<string, Json> = Object.fromEntries(built.map((s) => [s.stackName, Template.fromStack(s).toJSON()]));
const REGION: Record<string, string | undefined> = Object.fromEntries(built.map((s) => [s.stackName, s.region]));
const S = (env: AppEnv, part: string): Json => {
  assert.ok(T[`${pfx(env)}-${part}`], `${env}-${part}`);
  return T[`${pfx(env)}-${part}`];
};
const res = (t: Json, type: string): [string, Json][] => Object.entries<Json>(t.Resources).filter(([, r]) => r.Type === type);
const arr = (x: unknown): unknown[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
const flat = (x: unknown): string => JSON.stringify(x);
const acts = (st: Json): string[] => arr(st.Action).map(String);
const inline = (r: Json): Json[] => arr(r.Properties.Policies).flatMap((p) => arr((p as Json).PolicyDocument.Statement)) as Json[];
function role(env: AppEnv, name: string): Json {
  for (const part of ['data', 'access', 'auth', 'platform', 'api']) for (const [, r] of res(S(env, part), 'AWS::IAM::Role')) if (r.Properties.RoleName === name) return r;
  throw new Error(`ロールが無い: ${name}`);
}

test('配信（D-32・D-34）: edge は us-east-1・CloudFront 2 本（cms・frame）・初期ドメイン（別名・証明書の指定なし）・RETAIN・終了保護・OAC・HTTPS のみ', () => {
  for (const env of ENVS) {
    const edge = S(env, 'edge');
    assert.equal(REGION[`${pfx(env)}-edge`], VIRGINIA);
    const dists = res(edge, 'AWS::CloudFront::Distribution');
    assert.equal(dists.length, 2, `${env}: 配信は 2 本（CMS 画面とアバター枠）`);
    for (const [id, d] of dists) {
      const cfg = d.Properties.DistributionConfig;
      assert.equal(d.DeletionPolicy, 'Retain', `${id}`);
      assert.equal(d.UpdateReplacePolicy, 'Retain', `${id}`);
      assert.equal(cfg.Aliases, undefined, `${id}: 独自ドメインなし`);
      assert.equal(cfg.ViewerCertificate, undefined, `${id}: 既定の証明書（独自の証明書の指定なし）`);
      assert.equal(cfg.DefaultCacheBehavior.ViewerProtocolPolicy, 'redirect-to-https');
      assert.deepEqual(cfg.DefaultCacheBehavior.AllowedMethods, ['GET', 'HEAD']);
      assert.ok(cfg.WebACLId, `${id}: WebACL つき`);
      assert.ok(cfg.Origins.every((o: Json) => o.OriginAccessControlId && o.S3OriginConfig?.OriginAccessIdentity === ''), `${id}: OAC（旧 OAI でない）`);
    }
    assert.equal(res(edge, 'AWS::CloudFront::OriginAccessControl').length, 2);
    assert.equal(flat(edge).includes('"CustomOriginConfig"'), false, '公開のオリジンなし');
    const stackJson = built.find((s) => s.stackName === `${pfx(env)}-edge`)!;
    assert.equal(stackJson.terminationProtection, true, `${env}: 終了保護`);
  }
});

test('配信の元バケット: 名前固定・BPA 全部・SSL 強制・RETAIN・バケットポリシーは OAC（cloudfront サービス＋配信の ARN）だけ', () => {
  for (const env of ENVS) {
    const edge = S(env, 'edge');
    const buckets = res(edge, 'AWS::S3::Bucket');
    assert.deepEqual(buckets.map(([, b]) => b.Properties.BucketName).sort(), [webBucketName(env, 'cms'), webBucketName(env, 'frame')].sort());
    for (const [id, b] of buckets) {
      assert.deepEqual(b.Properties.PublicAccessBlockConfiguration, { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true }, id);
      assert.equal(b.DeletionPolicy, 'Retain', id);
    }
    const pols = res(edge, 'AWS::S3::BucketPolicy');
    assert.equal(pols.length, 2);
    for (const [, p] of pols) {
      for (const st of arr(p.Properties.PolicyDocument.Statement) as Json[]) {
        if (st.Effect === 'Allow') {
          assert.deepEqual(st.Principal, { Service: 'cloudfront.amazonaws.com' });
          assert.ok(flat(st.Condition).includes('AWS:SourceArn'));
          assert.deepEqual(acts(st), ['s3:GetObject']);
        }
      }
    }
  }
});

test('CloudFront の WAF（REQ-AWS-801）: CLOUDFRONT スコープ・全ルールが COUNT（BLOCK 無し）・IP 回数制限あり・両配信に同じ ACL・フォーム受付口用の ACL は置かない（U3f が作る）', () => {
  for (const env of ENVS) {
    const edge = S(env, 'edge');
    const acls = res(edge, 'AWS::WAFv2::WebACL');
    assert.equal(acls.length, 1, 'ACL は web の 1 本だけ（未接続の枠なし）');
    for (const [id, a] of acls) {
      assert.equal(a.Properties.Scope, 'CLOUDFRONT', id);
      assert.equal(a.Properties.DefaultAction.Allow !== undefined, true);
      for (const r of a.Properties.Rules) {
        assert.ok(!flat(r).includes('"Block"'), `${id}/${r.Name}: BLOCK は実測の後`);
        assert.ok(r.Action?.Count !== undefined || r.OverrideAction?.Count !== undefined, `${id}/${r.Name}: COUNT`);
        assert.equal(r.VisibilityConfig.CloudWatchMetricsEnabled, true);
      }
    }
    const web = acls.find(([, a]) => String(a.Properties.Name).endsWith('-web-acl'))![1];
    assert.ok(!acls.some(([, a]) => String(a.Properties.Name).includes('form-intake')));
    assert.ok(web.Properties.Rules.some((r: Json) => r.Statement.RateBasedStatement?.AggregateKeyType === 'IP'));
    assert.ok(web.Properties.Rules.some((r: Json) => r.Statement.ManagedRuleGroupStatement?.Name === 'AWSManagedRulesCommonRuleSet'));
    // 両配信に付くのは web ACL だけ（フォームの枠は何にも付けない＝U3f が付ける）
    const webRef = flat(web) && acls.find(([, a]) => a === web)![0];
    for (const [, d] of res(edge, 'AWS::CloudFront::Distribution')) assert.ok(flat(d.Properties.DistributionConfig.WebACLId).includes(webRef));
    assert.equal(res(edge, 'AWS::WAFv2::WebACLAssociation').length, 0);
  }
});

test('HTTP API: 経路は GET /v1/health と U3a の 2 本（/v1/admin/{proxy+}・/v1/{proxy+}）だけ・全経路が Cognito の JWT 認可（アプリのクライアントの audience・プールの issuer）・NONE の経路なし・スロットル・アクセスログ', () => {
  for (const env of ENVS) {
    const api = S(env, 'api');
    assert.equal(REGION[`${pfx(env)}-api`], TOKYO);
    const routes = res(api, 'AWS::ApiGatewayV2::Route');
    const M = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']; // ANY は使わない（OPTIONS が JWT に当たりプリフライトが 401 になるため）
    assert.equal(routes.length, 2 + M.length * (2 + CMS_ROUTES.length) + PUBLIC_ROUTES.length, `${env}: 経路 ${routes.length} 本`); // U3c: CMS の経路 7 本（api-cms 宛。u3c.test.ts が宛先を検査）
    const want = [...['/v1/admin/{proxy+}', '/v1/{proxy+}', ...CMS_ROUTES].flatMap((r) => M.map((m) => `${m} ${r}`)), 'GET /v1/health', 'POST /v1/users/{seg}', ...PUBLIC_ROUTES.map((r) => `POST ${r}`)].sort();
    assert.deepEqual(routes.map(([, x]) => x.Properties.RouteKey).sort(), want);
    for (const [, r] of routes) {
      if (PUBLIC_ROUTES.some((p) => r.Properties.RouteKey === `POST ${p}`)) { assert.ok(!r.Properties.AuthorizerId, r.Properties.RouteKey); continue; } // パスワード再設定だけ認可なし（u5pwr.test.ts が他は無いことを検査）
      assert.equal(r.Properties.AuthorizationType, 'JWT', r.Properties.RouteKey);
      assert.ok(r.Properties.AuthorizerId);
    }
    const auth = res(api, 'AWS::ApiGatewayV2::Authorizer');
    assert.equal(auth.length, 1);
    const a = auth[0][1].Properties;
    assert.equal(a.AuthorizerType, 'JWT');
    assert.ok(flat(a.JwtConfiguration.Issuer).includes('cognito-idp'));
    assert.equal(a.JwtConfiguration.Audience.length, 1);
    assert.ok(flat(a.JwtConfiguration.Audience).includes('AppClientId') || flat(a.JwtConfiguration.Audience).includes('Fn::ImportValue'), '画面のクライアントの ID');
    const stages = res(api, 'AWS::ApiGatewayV2::Stage');
    assert.equal(stages.length, 1);
    const sp = stages[0][1].Properties;
    assert.ok(sp.DefaultRouteSettings.ThrottlingRateLimit > 0 && sp.DefaultRouteSettings.ThrottlingBurstLimit > 0);
    // SEC M3: 公開経路（認可なし）は 1 本ずつ約 1 rps・burst 5。ステージ既定より小さい。経路が先に作られる依存あり
    assert.deepEqual(Object.keys(sp.RouteSettings).sort(), PUBLIC_ROUTES.map((p) => `POST ${p}`).sort());
    for (const v of Object.values(sp.RouteSettings) as { ThrottlingRateLimit: number; ThrottlingBurstLimit: number }[]) { assert.equal(v.ThrottlingRateLimit, 1); assert.equal(v.ThrottlingBurstLimit, 5); assert.ok(v.ThrottlingRateLimit < sp.DefaultRouteSettings.ThrottlingRateLimit); }
    const pubIds = res(api, 'AWS::ApiGatewayV2::Route').filter(([, r]) => PUBLIC_ROUTES.some((p) => r.Properties.RouteKey === `POST ${p}`)).map(([id]) => id);
    assert.equal(pubIds.length, PUBLIC_ROUTES.length);
    for (const id of pubIds) assert.ok((stages[0][1].DependsOn ?? []).includes(id), `ステージの経路設定は公開経路 ${id} の後`);
    assert.equal(res(api, 'AWS::Lambda::Function').every(([, f]) => f.Properties.ReservedConcurrentExecutions === undefined), true); // 予約同時実行は使わない（アカウントの上限）
    assert.ok(sp.AccessLogSettings?.DestinationArn);
    assert.ok(!flat(sp.AccessLogSettings.Format).includes('Authorization'));
    assert.equal(res(api, 'AWS::ApiGatewayV2::Api').length, 1);
    assert.equal(res(api, 'AWS::Lambda::Url').length, 0);
  }
});

test('Lambda ごとのロール（計画 §10）: api-health は専用ロール・boundary・ログ以外の権限なし・全 IAM 文に * の操作/資源なし（api スタック）', () => {
  for (const env of ENVS) {
    const api = S(env, 'api');
    const roles = res(api, 'AWS::IAM::Role');
    assert.ok(roles.length >= 1);
    const hr = role(env, fnRoleName(env, 'apiHealth'));
    assert.ok(hr.Properties.PermissionsBoundary);
    const st = res(api, 'AWS::IAM::Policy').flatMap(([, p]) => arr(p.Properties.PolicyDocument.Statement) as Json[]); // api スタックのロールは health だけ
    assert.equal(roles.length, 1);
    assert.ok(st.length >= 1);
    for (const s of st) assert.ok(acts(s).every((x) => ['logs:CreateLogStream', 'logs:PutLogEvents'].includes(x)), `api-health: ${acts(s)}`);
    for (const [, p] of res(api, 'AWS::IAM::Policy')) for (const s of arr(p.Properties.PolicyDocument.Statement) as Json[]) {
      for (const x of acts(s)) assert.ok(x !== '*' && !x.endsWith(':*'), x);
      for (const x of arr(s.Resource)) assert.notEqual(x, '*');
    }
    const fns = res(api, 'AWS::Lambda::Function');
    assert.equal(fns.length, 1);
    assert.deepEqual(fns[0][1].Properties.Role['Fn::GetAtt'].length, 2);
  }
});

test('STS の仲介 Lambda と全社共通の権限を引き受けられる Lambda（計画 §10）: 名前を固定（変更はこのテストの変更＝security の確認）。会社用ロールを引き受けるのは仲介だけ・全社共通は一覧だけ', () => {
  assert.equal(STS_BROKER, 'stsBroker');
  assert.equal(FN.stsBroker, 'sts-broker');
  assert.deepEqual(TENANT_BROKER_INVOKERS, ['apiIdentity', 'apiAdmin', 'authPostconfirmation', 'sweep', 'apiCms', 'cmsTick', 'cmsWorker', 'realtimeAuthorizer', 'realtimeStream', 'diagnosisWorker', 'diagnosisTick', 'image', 'studioWorker', 'presentWorker']); // 追加: U3e の image（会社用の一時権限だけ）
  assert.deepEqual(GLOBAL_ASSUMERS, ['apiIdentity', 'apiAdmin', 'authPresignup', 'authPostconfirmation', 'sweep', 'streamInvite', 'apiCms', 'cmsTick', 'cmsWorker', 'diagnosisTick']); // 追加: U3d の tick（ORG#LIST を読む）。diagnosisWorker は会社用だけ・U4 の 2 本は専用の読み取りロール（入れない）
  assert.deepEqual(GLOBAL_ASSUMERS.map((k) => FN[k]), ['api-identity', 'api-admin', 'auth-presignup', 'auth-postconfirmation', 'sweep', 'stream-invite', 'api-cms', 'cms-tick', 'cms-worker', 'diagnosis-tick']);
  for (const env of ENVS) {
    assert.equal(fnRoleName(env, STS_BROKER), `afrocms-${env}-fn-sts-broker`);
    const tArn = roleArn(env, tenantRoleName(env));
    const gArn = roleArn(env, globalRoleName(env));
    const holders: Record<string, Set<string>> = { tenant: new Set(), global: new Set() };
    for (const part of ['data', 'access', 'auth', 'platform', 'api']) {
      const t = S(env, part);
      const owners: [string, Json][] = [
        ...res(t, 'AWS::IAM::Role').flatMap(([id, r]) => inline(r).map((s) => [id, s] as [string, Json])),
        ...res(t, 'AWS::IAM::Policy').flatMap(([id, p]) => (arr(p.Properties.PolicyDocument.Statement) as Json[]).map((s) => [`${id}->${flat(p.Properties.Roles)}`, s] as [string, Json])),
      ];
      for (const [owner, s] of owners) {
        if (s.Effect !== 'Allow' || !acts(s).some((a) => a === 'sts:AssumeRole' || a === 'sts:TagSession')) continue;
        if (flat(s.Resource).includes(tArn)) holders.tenant.add(owner);
        if (flat(s.Resource).includes(gArn)) holders.global.add(owner);
      }
    }
    assert.equal(holders.tenant.size, 1, `${env}: 会社用ロールを引き受けられる文は仲介 1 つだけ`);
    assert.ok([...holders.tenant][0].includes('Broker'));
    assert.equal(holders.global.size, GLOBAL_ASSUMERS.length);
    // 新しい関数（api-health 等）は一覧に無い＝全社共通を引き受けられない
    assert.ok(![...holders.global].some((h) => h.includes('Health') || h.includes('Broker')));
    // ロール名の実体
    assert.ok(fnRoleArn(env, STS_BROKER).endsWith(`:role/afrocms-${env}-fn-sts-broker`));
  }
});

test('追記専用の表の資源ポリシー（REQ-AWS-803）: cms-audit・cms-form-access は全員（管理者含む）の Update/Delete/BatchWrite/PartiQL 書き込みを拒否・資源ポリシーの変更は IaC の実行ロールだけ・cms-main には付けない', () => {
  for (const env of ENVS) {
    const data = S(env, 'data');
    const tables = res(data, 'AWS::DynamoDB::GlobalTable');
    assert.equal(tables.length, 3);
    let withPolicy = 0;
    for (const [, tb] of tables) {
      const name: string = tb.Properties.TableName;
      const rp = tb.Properties.Replicas[0].ResourcePolicy;
      if (name === tableName(env, 'main')) { assert.equal(rp, undefined, 'cms-main に資源ポリシーなし'); continue; }
      assert.ok([tableName(env, 'audit'), tableName(env, 'formAccess')].includes(name), name);
      withPolicy++;
      const st = rp.PolicyDocument.Statement as Json[];
      const deny = st.find((s) => s.Sid === 'DenyMutateEveryone')!;
      assert.equal(deny.Effect, 'Deny');
      assert.ok(deny.Principal === '*' || flat(deny.Principal) === flat({ AWS: '*' }));
      for (const a of ['dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:BatchWriteItem', 'dynamodb:PartiQLUpdate', 'dynamodb:PartiQLDelete']) assert.ok(acts(deny).includes(a), a);
      assert.ok(!flat(deny).includes('Condition'), '例外なし（管理者・移行・検知を含め全員）');
      assert.ok(flat(deny.Resource).includes(`table/${name}`) && flat(deny.Resource).includes(`table/${name}/index/*`));
      const tamper = st.find((s) => s.Sid === 'DenyPolicyTamperExceptIac')!;
      assert.deepEqual(acts(tamper).sort(), ['dynamodb:DeleteResourcePolicy', 'dynamodb:PutResourcePolicy']);
      assert.ok(flat(tamper.Condition).includes(`cdk-afrocms-cfn-exec-role-${ACCOUNTS[env]}-${TOKYO}`));
      assert.ok(!flat(st).includes('"dynamodb:*"'));
    }
    assert.equal(withPolicy, 2);
  }
});

test('移行専用の書き込みロール（U6・REQ-AWS-803 との両立）: 引き受けは Identity Center のロールだけ・T_switch まで・1 時間・追記専用表は PutItem だけ（BatchWriteItem は拒否）・一括投入は cms-main だけ', () => {
  for (const env of ENVS) {
    const r = role(env, migrationRoleName(env));
    const trust = r.Properties.AssumeRolePolicyDocument.Statement;
    assert.equal(trust.length, 1);
    assert.match(flat(trust[0].Condition.ArnLike['aws:PrincipalArn']), /aws-reserved\/sso\.amazonaws\.com\/.*AWSReservedSSO_/);
    assert.deepEqual(trust[0].Condition.DateLessThan, { 'aws:CurrentTime': MIGRATION_CUTOFF });
    assert.equal(r.Properties.MaxSessionDuration, 3600);
    assert.ok(r.Properties.PermissionsBoundary);
    const st = inline(r);
    const audit = tableName(env, 'audit');
    const fa = tableName(env, 'formAccess');
    const main = tableName(env, 'main');
    const touches = (s: Json, n: string) => flat(s.Resource).includes(`table/${n}"`) || flat(s.Resource).includes(`table/${n}/`);
    // 追記専用表: Allow に BatchWriteItem/Update/Delete なし・PutItem あり
    for (const n of [audit, fa]) {
      const allows = st.filter((s) => s.Effect === 'Allow' && touches(s, n));
      assert.ok(allows.length >= 1);
      for (const s of allows) for (const a of acts(s)) assert.ok(!['dynamodb:BatchWriteItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem'].includes(a), `${n}: ${a}`);
      assert.ok(allows.some((s) => acts(s).includes('dynamodb:PutItem')));
    }
    const deny = st.find((s) => s.Sid === 'MigrationDenyUpdateDelete')!;
    for (const a of ['dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:BatchWriteItem']) assert.ok(acts(deny).includes(a), a);
    assert.ok(touches(deny, audit) && touches(deny, fa));
    // 一括投入は cms-main だけ
    const batch = st.filter((s) => s.Effect === 'Allow' && acts(s).includes('dynamodb:BatchWriteItem'));
    assert.equal(batch.length, 1);
    assert.ok(touches(batch[0], main) && !touches(batch[0], audit) && !touches(batch[0], fa));
    // Scan は出来ない・T_switch 後は全拒否
    assert.ok(st.some((s) => s.Effect === 'Deny' && acts(s).includes('dynamodb:Scan')));
    const cut = st.find((s) => s.Sid === 'DenyAfterSwitch')!;
    assert.equal(cut.Effect, 'Deny');
    assert.ok(flat(cut.Condition).includes(MIGRATION_CUTOFF));
  }
});

test('非常用（break-glass）ロール: 引き受けは Identity Center のロールだけ・1 時間・追記専用表は読み取りだけ（書き込みは Deny）・引き受けと使用の両方で警報（SNS）', () => {
  for (const env of ENVS) {
    const r = role(env, breakGlassRoleName(env));
    const trust = r.Properties.AssumeRolePolicyDocument.Statement;
    assert.equal(trust.length, 1);
    assert.match(flat(trust[0].Condition.ArnLike['aws:PrincipalArn']), /aws-reserved\/sso\.amazonaws\.com\/.*AWSReservedSSO_/);
    assert.equal(r.Properties.MaxSessionDuration, 3600);
    assert.ok(r.Properties.PermissionsBoundary);
    const st = inline(r);
    for (const s of st.filter((x) => x.Effect === 'Allow')) {
      for (const a of acts(s)) assert.ok(a !== '*' && !a.endsWith(':*'), a);
      for (const x of arr(s.Resource)) assert.notEqual(x, '*');
    }
    for (const n of [tableName(env, 'audit'), tableName(env, 'formAccess')]) {
      for (const s of st.filter((x) => x.Effect === 'Allow' && flat(x.Resource).includes(`table/${n}`))) {
        for (const a of acts(s)) assert.ok(!/Put|Update|Delete|BatchWrite/.test(a), `${n}: ${a}`);
      }
    }
    const deny = st.find((s) => s.Effect === 'Deny' && acts(s).includes('dynamodb:PutItem'))!;
    assert.ok(deny && acts(deny).includes('dynamodb:BatchWriteItem'));
    // 警報: 2 本の EventBridge ルール（どちらも通知先 SNS つき・ロールの ARN に絞る）
    const rules = res(S(env, 'access'), 'AWS::Events::Rule').filter(([, x]) => String(x.Properties.Name).includes('break-glass'));
    assert.equal(rules.length, 2);
    const arn = roleArn(env, breakGlassRoleName(env));
    for (const [id, x] of rules) {
      assert.ok(flat(x.Properties.EventPattern).includes(arn), `${id}: ロール ARN`);
      assert.ok(arr(x.Properties.Targets).length === 1 && flat(x.Properties.Targets).includes('arn:aws:sns') || flat(x.Properties.Targets).includes('Alerts') || flat(x.Properties.Targets).includes('Ref'), `${id}: 通知先`);
      assert.equal(x.Properties.State, 'ENABLED');
    }
    assert.ok(rules.some(([, x]) => flat(x.Properties.EventPattern).includes('AssumeRole')));
    assert.ok(rules.some(([, x]) => flat(x.Properties.EventPattern).includes('sessionIssuer')));
  }
});

test('フォームのバケットの監査（計画 §10）: バケットは BPA・CMK・版管理・名前固定。S3 データイベントは組織の証跡（mgmt）の高度なセレクタで stg/prod 両方のバケットを記録・管理イベントは残す・メンバーの SCP は PutEventSelectors を拒否している前提', () => {
  for (const env of ENVS) {
    const b = res(S(env, 'data'), 'AWS::S3::Bucket').find(([, x]) => x.Properties.BucketName === formsBucketName(env));
    assert.ok(b, `${env}: フォームのバケット`);
    assert.equal(b[1].Properties.PublicAccessBlockConfiguration.BlockPublicAcls, true);
    assert.equal(b[1].Properties.BucketEncryption.ServerSideEncryptionConfiguration[0].ServerSideEncryptionByDefault.SSEAlgorithm, 'aws:kms');
    assert.equal(b[1].Properties.VersioningConfiguration.Status, 'Enabled');
  }
  const [[, trail]] = res(T['afrocms-mgmt-trail'], 'AWS::CloudTrail::Trail');
  assert.equal(trail.Properties.EventSelectors, undefined, '旧形式と併用しない');
  const sel = trail.Properties.AdvancedEventSelectors as Json[];
  assert.equal(sel.length, 2);
  assert.ok(sel[0].FieldSelectors.some((f: Json) => f.Field === 'eventCategory' && f.Equals?.[0] === 'Management'), '管理イベントは残す');
  const forms = sel[1].FieldSelectors;
  assert.ok(forms.some((f: Json) => f.Field === 'eventCategory' && f.Equals[0] === 'Data'));
  assert.ok(forms.some((f: Json) => f.Field === 'resources.type' && f.Equals[0] === 'AWS::S3::Object'));
  const prefixes = forms.find((f: Json) => f.Field === 'resources.ARN').StartsWith as string[];
  for (const env of ENVS) assert.ok(prefixes.includes(`arn:aws:s3:::${formsBucketName(env)}/`));
  assert.equal(prefixes.length, 2, '全バケットではなくフォームだけ（費用）');
  assert.equal(trail.Properties.IsOrganizationTrail, true);
  assert.equal(trail.Properties.EnableLogFileValidation, true);
});

test('射影 Lambda（U2 レビュー）: 自前のロール・boundary・cms-main への Put/Delete は PROJ#*・USER# だけ（hard 形）・T# は明示 Deny・仲介役/全社共通を引き受けない・Streams の結びはまだ無い', () => {
  assert.deepEqual(PROJECTION_WRITE_PATTERNS, ['PROJ#*', 'USER#*']);
  assert.equal(FN.projection, 'projection');
  assert.ok(!GLOBAL_ASSUMERS.includes('projection'));
  for (const env of ENVS) {
    const r = role(env, fnRoleName(env, 'projection'));
    assert.ok(r.Properties.PermissionsBoundary);
    const access = S(env, 'access');
    const pol = res(access, 'AWS::IAM::Policy').filter(([, p]) => flat(p.Properties.Roles).includes('ProjectionRole'));
    assert.equal(pol.length, 1);
    const st = arr(pol[0][1].Properties.PolicyDocument.Statement) as Json[];
    const allow = st.find((s) => s.Effect === 'Allow' && acts(s).includes('dynamodb:PutItem'))!;
    assert.deepEqual(acts(allow).sort(), ['dynamodb:DeleteItem', 'dynamodb:PutItem']);
    assert.ok(flat(allow.Resource).includes(`table/${tableName(env, 'main')}`) && !flat(allow.Resource).includes('cms-audit') && !flat(allow.Resource).includes('cms-form-access'));
    assert.deepEqual(allow.Condition['ForAllValues:StringLike']['dynamodb:LeadingKeys'], PROJECTION_WRITE_PATTERNS);
    assert.deepEqual(allow.Condition.Null, { 'dynamodb:LeadingKeys': 'false' });
    const deny = st.find((s) => s.Effect === 'Deny')!;
    assert.deepEqual(deny.Condition['ForAnyValue:StringLike']['dynamodb:LeadingKeys'], ['T#*']);
    assert.ok(acts(deny).includes('dynamodb:*'));
    // 他に dynamodb の Allow なし・sts:AssumeRole なし・Streams の読みはまだ付けない
    for (const s of st.filter((x) => x.Effect === 'Allow')) for (const a of acts(s)) assert.ok(!a.startsWith('sts:') && !/DescribeStream|ListStreams|GetShardIterator|GetRecords|Scan/.test(a) && (a.startsWith('logs:') || a.startsWith('kms:') || a === 'dynamodb:PutItem' || a === 'dynamodb:DeleteItem'), a);
    assert.equal(res(S(env, 'data'), 'AWS::Lambda::EventSourceMapping').filter(([, m]) => flat(m.Properties.EventSourceArn).includes('"Main"')).length, 0, 'cms-main の Streams の結びはコードが出来てから');
    for (const w of PROJECTION_WRITE_PATTERNS) assert.ok(GLOBAL_KEY_PATTERNS.includes(w));
    // 鍵の使用者リストに載っている（ViaService つき）
    assert.ok(flat(res(S(env, 'data'), 'AWS::KMS::Key')[0][1].Properties.KeyPolicy).includes(`${pfx(env)}-fn-projection`));
  }
});

test('全社共通のキー: backend の keys.ts（bdf1950）と同じ並び・PROJ#/IDEM# を含む。会社の案件一覧は T#{org}#PROJECTS（会社用）', () => {
  assert.deepEqual(GLOBAL_KEY_PATTERNS, ['USER#*', 'INVITE#*', 'SITEKEY#*', 'ORG#*', 'DOMAIN#*', 'EMAIL#*', 'PROJ#*', 'IDEM#*', 'RUNCAP#*', 'PROJECTS', 'APPROVALS', 'EXPIRY']);
  const p = ACCESS_PATTERNS.find((x) => x.name === '会社の案件一覧')!;
  assert.equal(p.pk, 'T#{org}#PROJECTS');
  assert.equal(p.scope, 'tenant');
});
