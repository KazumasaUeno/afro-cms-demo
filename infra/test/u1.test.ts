// U1 本体（data/access/auth/platform）の合成テスト。計画 §10・§11/§12 の U1 行・要件 REQ-AWS-205/305/803/807/801/802/809。
// 方針: 0 件ヒットは失敗（偽の緑を防ぐ）。stg と prod の両方で同じ検査を行う（prod は合成だけ・デプロイしない）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { build } from '../lib/build.ts';
import { ACCOUNTS } from '../lib/config.ts';
import { ACCESS_PATTERNS, globMatch } from '../lib/access-patterns.ts';
import {
  FN, GLOBAL_ASSUMERS, GLOBAL_KEY_PATTERNS, MIGRATION_CUTOFF, TENANT_BROKER_INVOKERS, assetsBucketName, fnRoleArn, fnRoleName, globalRoleName, migrationRoleName, pfx, roleArn, tableName, tenantRoleName,
} from '../lib/names.ts';
import type { AppEnv, FnKey } from '../lib/names.ts';
import { KEY_USERS } from '../lib/stacks/data-stack.ts';
import { boundaryArn, prodBoundaryDocument, stgBoundaryDocument } from '../lib/policies/stg-boundary.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const ENVS: AppEnv[] = ['stg', 'prod'];
const PARTS = ['data', 'access', 'auth', 'platform', 'api'] as const;
/** U1a でデプロイ済みの stg boundary 文書の SHA-256（変えると stg の全ロールの上限が変わる＝意図しない変更の検出）。 */
const STG_BOUNDARY_SHA256 = '515538d9c3162147cf2f8b591788719d088427e433ead689ae166d4fde47d86d';

function templates(): Record<string, Json> {
  const app = new App();
  const stacks = build(app, { envs: ['mgmt', 'stg', 'prod'], allowPlaceholderEmail: true, includeProdApp: true });
  return Object.fromEntries(stacks.map((s) => [s.stackName, Template.fromStack(s).toJSON()]));
}
const T = templates();
const stackOf = (env: AppEnv, part: (typeof PARTS)[number]): Json => T[`${pfx(env)}-${part}`];
const resources = (t: Json, type: string): [string, Json][] => Object.entries<Json>(t.Resources).filter(([, r]) => r.Type === type);
const arr = (x: unknown): unknown[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
const flat = (x: unknown): string => JSON.stringify(x);

interface Stmt { Effect: string; Action?: unknown; NotAction?: unknown; Resource?: unknown; Principal?: unknown; Condition?: Json; Sid?: string }
const actionsOf = (st: Stmt): string[] => arr(st.Action).map(String);
/** ロール（インライン）・AWS::IAM::Policy の全ての文を、所有者の論理 ID つきで集める。 */
function iamStatements(t: Json): { owner: string; st: Stmt }[] {
  const out: { owner: string; st: Stmt }[] = [];
  for (const [id, r] of resources(t, 'AWS::IAM::Role')) {
    for (const p of arr(r.Properties.Policies) as Json[]) for (const st of arr(p.PolicyDocument.Statement) as Stmt[]) out.push({ owner: id, st });
  }
  for (const [id, r] of resources(t, 'AWS::IAM::Policy')) {
    for (const st of arr(r.Properties.PolicyDocument.Statement) as Stmt[]) out.push({ owner: `${id}->${flat(r.Properties.Roles)}`, st });
  }
  return out;
}
/** Lambda 関数が実際に使うロールの論理 ID（Role プロパティの GetAtt から）。 */
function fnRoleIds(t: Json): Set<string> {
  const ids = new Set<string>();
  for (const [, f] of resources(t, 'AWS::Lambda::Function')) ids.add(f.Properties.Role['Fn::GetAtt'][0]);
  return ids;
}
function roleDoc(env: AppEnv, name: string): Json {
  for (const part of PARTS) for (const [, r] of resources(stackOf(env, part), 'AWS::IAM::Role')) if (r.Properties.RoleName === name) return r;
  throw new Error(`ロールが無い: ${name}`);
}
const inline = (r: Json): Stmt[] => arr(r.Properties.Policies).flatMap((p) => arr((p as Json).PolicyDocument.Statement)) as Stmt[];

test('スタック構成: stg に 4 本・prod は既定では基準線だけ（デプロイ禁止の保証）・includeProdApp でだけ合成', () => {
  const dflt = build(new App(), { envs: ['prod'], allowPlaceholderEmail: true }).map((s) => s.stackName);
  assert.deepEqual(dflt.sort(), ['afrocms-prod-baseline', 'afrocms-prod-probe']);
  for (const env of ENVS) for (const part of PARTS) assert.ok(stackOf(env, part), `${env}-${part}`);
});

test('全 IAM ロール（自動生成を含む）に環境ごとの permissions boundary・名前は afrocms-{env}- で始まる（0 件なら失敗）', () => {
  for (const env of ENVS) {
    let n = 0;
    for (const part of PARTS) {
      for (const [id, r] of resources(stackOf(env, part), 'AWS::IAM::Role')) {
        n++;
        assert.equal(r.Properties.PermissionsBoundary, boundaryArn(env), `${env}-${part} ${id}`);
        const name = r.Properties.RoleName;
        if (name !== undefined) assert.ok(String(name).startsWith(`${pfx(env)}-`), `${id} の名前 ${name}`);
      }
    }
    assert.ok(n >= 15, `${env}: ロール ${n} 件（少なすぎる）`);
  }
});

const ENI_DESCRIBE = ['ec2:DescribeNetworkInterfaces', 'ec2:DescribeSubnets', 'ec2:DeleteNetworkInterface', 'ec2:AssignPrivateIpAddresses', 'ec2:UnassignPrivateIpAddresses']; // render の VPC 接続（ENI）だけが資源 * を持てる
// 例外（AWS が要求する形）。ここに載せたものだけが AWS 管理ポリシーを持てる。
const MANAGED_ALLOWLIST: Record<string, string> = {
  CustomS3AutoDeleteObjectsCustomResourceProviderRole: 'stg の自動削除（prod では使わない）。boundary の内側',
  BackupRole: 'AWS Backup のサービスロール用の AWS 管理ポリシー（AWSBackupServiceRolePolicyForBackup）',
};
test('全部入りのロール 0 本: Allow に * の操作・サービス:* ・* の資源なし／管理者系の管理ポリシーなし（例外は 2 件のみ）', () => {
  for (const env of ENVS) {
    let checked = 0;
    for (const part of PARTS) {
      const t = stackOf(env, part);
      for (const { owner, st } of iamStatements(t)) {
        if (st.Effect !== 'Allow') continue; // Deny の '*' は安全側（DenyAfterSwitch 等）
        checked++;
        for (const a of actionsOf(st)) assert.ok(a !== '*' && !a.endsWith(':*'), `${env}-${part} ${owner}: Action ${a}`);
        // 例外: Lambda の VPC 接続に要る ec2 の Describe（資源を絞れない読み取りだけ。render の ENI 用）
        const describeOnly = actionsOf(st).every((a) => ENI_DESCRIBE.includes(a));
        for (const r of arr(st.Resource)) assert.ok(r !== '*' || describeOnly, `${env}-${part} ${owner}: Resource *`);
        assert.equal(st.NotAction, undefined, `${owner}: NotAction`);
      }
      for (const [id, r] of resources(t, 'AWS::IAM::Role')) {
        for (const m of arr(r.Properties.ManagedPolicyArns)) {
          const s = flat(m);
          assert.ok(!/AdministratorAccess|PowerUserAccess|IAMFullAccess/.test(s), `${id}: ${s}`);
          assert.ok(Object.keys(MANAGED_ALLOWLIST).some((k) => id.startsWith(k)), `許可リスト外の管理ポリシー: ${id} ${s}`);
        }
      }
    }
    assert.ok(checked > 30, `${env}: 検査した Allow が ${checked} 文（少なすぎる）`);
  }
});

test('1 関数＝1 ロール: Lambda 関数のロールは重複せず、実行ロールは名前つき（FN の全本が 1 件ずつ）', () => {
  for (const env of ENVS) {
    const seen = new Set<string>();
    let fns = 0;
    for (const part of PARTS) {
      for (const [id, f] of resources(stackOf(env, part), 'AWS::Lambda::Function')) {
        fns++;
        const roleRef = flat(f.Properties.Role);
        assert.ok(!seen.has(roleRef), `${env}-${part} ${id}: ロールを共有`);
        seen.add(roleRef);
      }
    }
    assert.ok(fns >= 9, `${env}: 関数 ${fns} 本`);
    for (const k of Object.keys(FN) as FnKey[]) {
      const owners = PARTS.flatMap((p) => resources(stackOf(env, p), 'AWS::IAM::Role').filter(([, r]) => r.Properties.RoleName === fnRoleName(env, k)));
      assert.equal(owners.length, 1, `${env} ${k}`);
    }
  }
});

test('関数のロールは cms-main と S3 バケットへのデータ操作を持たない（会社のデータは仲介の一時権限だけ）。追記専用表は検知のストリーム読みだけ', () => {
  for (const env of ENVS) {
    let n = 0;
    for (const part of PARTS) {
      for (const { owner, st } of iamStatements(stackOf(env, part))) {
        if (st.Effect !== 'Allow') continue;
        if (![...fnRoleIds(stackOf(env, part))].some((id) => owner === id || owner.includes(`"${id}"`))) continue; // 発見は Lambda の Role プロパティから（名前の正規表現に頼らない）
        n++;
        const res = flat(st.Resource);
        const acts = actionsOf(st);
        if (owner.includes('Projection')) continue; // 射影 Lambda は PROJ#/USER# だけの専用ロール（u1_edge.test.ts が固定）
        assert.ok(!res.includes(tableName(env, 'main')), `${owner} が cms-main に権限`);
        assert.ok(!res.includes(assetsBucketName(env)), `${owner} が assets バケットに権限`);
        if (res.includes(tableName(env, 'audit')) || res.includes(tableName(env, 'formAccess'))) {
          assert.ok(acts.every((a) => ['dynamodb:DescribeStream', 'dynamodb:GetRecords', 'dynamodb:GetShardIterator', 'dynamodb:ListStreams'].includes(a)), `${owner}: ${acts}`);
        }
      }
    }
    assert.ok(n > 10, `${env}: 検査した関数ロールの文 ${n}`);
  }
});

test('会社用ロール: LeadingKeys の hard 形（Null 必須＋T#{org}#*）・Scan/PartiQL/Streams は明示 Deny・Allow に Scan なし・S3 は t/{org}/ のみ', () => {
  for (const env of ENVS) {
    const st = inline(roleDoc(env, tenantRoleName(env)));
    const dyn = st.filter((s) => s.Effect === 'Allow' && actionsOf(s).some((a) => a.startsWith('dynamodb:')));
    assert.ok(dyn.length >= 2);
    for (const s of dyn) {
      assert.deepEqual(s.Condition?.Null, { 'dynamodb:LeadingKeys': 'false' }, s.Sid);
      assert.deepEqual(s.Condition?.['ForAllValues:StringLike'], { 'dynamodb:LeadingKeys': ['T#${aws:PrincipalTag/org}#*'] }, s.Sid);
      for (const a of actionsOf(s)) assert.ok(!/Scan|PartiQL|Stream|GetRecords|BatchWriteItem/.test(a), a);
    }
    const denyScan = st.find((s) => s.Effect === 'Deny' && actionsOf(s).includes('dynamodb:Scan'));
    assert.ok(denyScan && ['dynamodb:PartiQLSelect', 'dynamodb:PartiQLInsert', 'dynamodb:PartiQLUpdate', 'dynamodb:PartiQLDelete'].every((a) => actionsOf(denyScan).includes(a)));
    const denyStream = st.find((s) => s.Effect === 'Deny' && actionsOf(s).includes('dynamodb:GetRecords'));
    assert.ok(denyStream && actionsOf(denyStream).includes('dynamodb:DescribeStream'));
    const s3 = st.filter((s) => actionsOf(s).some((a) => a.startsWith('s3:')));
    assert.equal(s3.length, 3); // 実体・タグ（2 接頭辞だけ・SEC L4）・一覧
    assert.ok(s3.every((s) => flat(s).includes('t/${aws:PrincipalTag/org}/')));
    // U3c: 取り込みの後始末（cms-uploads の削除）のため、会社の接頭辞の中の DeleteObject だけ許す（バケット全体・他社には効かない）
    assert.ok(s3.every((s) => !actionsOf(s).includes('s3:DeleteObject') || flat(s.Resource).includes('t/${aws:PrincipalTag/org}/*')));
  }
});

test('会社用ロールの信頼: 仲介 Lambda のロールだけ＋タグ付き引き受け＋セッションタグの形の条件（org-?*・キーは org だけ・必須）', () => {
  for (const env of ENVS) {
    const doc = roleDoc(env, tenantRoleName(env)).Properties.AssumeRolePolicyDocument;
    assert.equal(doc.Statement.length, 1);
    const s = doc.Statement[0];
    assert.equal(flat(s.Principal), flat({ AWS: fnRoleArn(env, 'stsBroker') }));
    assert.deepEqual([...arr(s.Action)].sort(), ['sts:AssumeRole', 'sts:TagSession']);
    assert.deepEqual(s.Condition, {
      StringLike: { 'aws:RequestTag/org': 'org-?*' },
      'ForAllValues:StringEquals': { 'aws:TagKeys': ['org'] },
      Null: { 'aws:RequestTag/org': 'false' },
    });
  }
});

test('全社共通の権限を引き受けられるのは一覧（GLOBAL_ASSUMERS）の Lambda だけ（信頼と引き受けの権限の両方）。会社用の仲介は引き受けられず、仲介を呼べる相手は資源ポリシーで固定', () => {
  for (const env of ENVS) {
    const acc = stackOf(env, 'access');
    const g = roleDoc(env, globalRoleName(env));
    const trust = g.Properties.AssumeRolePolicyDocument.Statement as Stmt[];
    assert.ok(!flat(trust).includes('"*"'));
    const principals = trust.flatMap((s) => arr((s.Principal as Json).AWS)).map((p) => flat(p));
    assert.equal(principals.length, GLOBAL_ASSUMERS.length);
    const roleId = (k: FnKey): string => {
      for (const [id, r] of resources(acc, 'AWS::IAM::Role')) if (r.Properties.RoleName === fnRoleName(env, k)) return id;
      throw new Error(k);
    };
    for (const k of GLOBAL_ASSUMERS) assert.ok(principals.some((p) => p.includes(roleId(k))), `${k} が信頼に無い`);
    const gArn = roleArn(env, globalRoleName(env));
    const holders = new Set<string>();
    for (const part of PARTS) {
      for (const { owner, st } of iamStatements(stackOf(env, part))) {
        if (st.Effect === 'Allow' && actionsOf(st).includes('sts:AssumeRole') && flat(st.Resource).includes(gArn)) holders.add(owner);
      }
    }
    assert.equal(holders.size, GLOBAL_ASSUMERS.length);
    for (const k of GLOBAL_ASSUMERS) assert.ok([...holders].some((h) => h.includes(`Fn${k}`)), k);
    const broker = iamStatements(acc).filter((x) => x.owner.includes('BrokerRole') && actionsOf(x.st).includes('sts:AssumeRole'));
    assert.equal(broker.length, 1);
    assert.equal(flat(broker[0].st.Resource), flat(roleArn(env, tenantRoleName(env))));
    const inv = resources(acc, 'AWS::Lambda::Permission').filter(([, r]) => flat(r.Properties.FunctionName).includes('Broker') && r.Properties.Principal !== 'cognito-idp.amazonaws.com').map(([, r]) => flat(r.Properties.Principal));
    assert.equal(inv.length, TENANT_BROKER_INVOKERS.length);
    for (const k of TENANT_BROKER_INVOKERS) assert.ok(inv.some((p) => p.includes(roleId(k))), `仲介を呼べない: ${k}`);
    assert.ok(!inv.some((p) => p.includes('"*"') || p.includes('amazonaws.com')));
  }
});

test('全社共通ロール: 全社共通のキーだけ（T# は条件にも無く明示 Deny）・Scan 系 Deny・Allow に BatchWriteItem なし', () => {
  for (const env of ENVS) {
    const st = inline(roleDoc(env, globalRoleName(env)));
    const allows = st.filter((s) => s.Effect === 'Allow' && actionsOf(s).some((a) => a.startsWith('dynamodb:')));
    assert.ok(allows.length >= 3);
    for (const s of allows) {
      assert.deepEqual(s.Condition?.Null, { 'dynamodb:LeadingKeys': 'false' });
      for (const k of arr(s.Condition?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys']) as string[]) assert.ok(!k.startsWith('T#'), k);
      for (const a of actionsOf(s)) assert.ok(!/Scan|PartiQL|Stream|BatchWriteItem/.test(a), a);
    }
    assert.equal(flat(allows[0].Condition?.['ForAllValues:StringLike']), flat({ 'dynamodb:LeadingKeys': GLOBAL_KEY_PATTERNS }));
    assert.ok(st.some((s) => s.Effect === 'Deny' && flat(s.Condition).includes('T#*') && flat(s.Condition).includes('ForAnyValue:StringLike')));
    assert.ok(st.some((s) => s.Effect === 'Deny' && actionsOf(s).includes('dynamodb:Scan')));
  }
});

test('追記専用（REQ-AWS-803）: cms-audit / cms-form-access に触れる全ロールが UpdateItem・DeleteItem・BatchWriteItem の Deny を持つ（移行ロールの BatchWriteItem は cms-main だけ許可＝U6）', () => {
  for (const env of ENVS) {
    const appendOnly = [tableName(env, 'audit'), tableName(env, 'formAccess')];
    for (const name of [tenantRoleName(env), globalRoleName(env), migrationRoleName(env)]) {
      const isMig = name === migrationRoleName(env);
      const st = inline(roleDoc(env, name));
      const deny = st.filter((s) => s.Effect === 'Deny' && actionsOf(s).includes('dynamodb:UpdateItem'));
      assert.ok(deny.length >= 1, name);
      const need = ['dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:BatchWriteItem']; // 移行ロールも（BatchWrite の削除は IAM で縛れない＝S5 F-5.1。レビュー後の整理）
      assert.ok(need.every((a) => actionsOf(deny[0]).includes(a)), `${name}: ${actionsOf(deny[0])}`);
      for (const t of appendOnly) assert.ok(flat(deny[0].Resource).includes(t), `${name} の Deny が ${t} に無い`);
      const allowBatch = st.filter((s) => s.Effect === 'Allow' && actionsOf(s).includes('dynamodb:BatchWriteItem'));
      for (const a of allowBatch) for (const t of appendOnly) assert.ok(!flat(a.Resource).includes(`table/${t}"`) && !flat(a.Resource).includes(`table/${t}/`), `${name}: ${t} の BatchWriteItem を許可`);
      if (!isMig) assert.equal(allowBatch.length, 0, name);
    }
    // 追記専用表の更新・削除を Allow する文はどこにも無い
    for (const part of PARTS) {
      for (const { owner, st } of iamStatements(stackOf(env, part))) {
        if (st.Effect === 'Allow' && actionsOf(st).some((a) => ['dynamodb:UpdateItem', 'dynamodb:DeleteItem'].includes(a))) {
          for (const t of appendOnly) assert.ok(!flat(st.Resource).includes(`table/${t}"`), `${owner}: ${t} の更新/削除を許可`);
        }
      }
    }
  }
});

test('移行専用ロール（U6）: 信頼は Identity Center のロールだけ・T_switch まで・T_switch 後は全拒否・信頼に自前のロールなし', () => {
  for (const env of ENVS) {
    const r = roleDoc(env, migrationRoleName(env));
    const trust = r.Properties.AssumeRolePolicyDocument.Statement[0];
    assert.match(flat(trust.Condition.ArnLike['aws:PrincipalArn']), /aws-reserved\/sso\.amazonaws\.com\/.*AWSReservedSSO_/);
    assert.deepEqual(trust.Condition.DateLessThan, { 'aws:CurrentTime': MIGRATION_CUTOFF });
    assert.equal(r.Properties.MaxSessionDuration, 3600);
    const cut = inline(r).find((s) => s.Sid === 'DenyAfterSwitch');
    assert.ok(cut && cut.Effect === 'Deny' && flat(cut.Condition).includes(MIGRATION_CUTOFF));
    assert.ok(!flat(trust).includes(':role/afrocms'));
  }
});

test('DynamoDB: 3 表（cms-main[GSI1,GSI2]・cms-audit[GSI1,GSI2]・cms-form-access[GSI1]）・オンデマンド・CMK・PITR なし・追記専用表にストリーム・全アクセスパターンに表と索引と権限が対応', () => {
  for (const env of ENVS) {
    const tables = resources(stackOf(env, 'data'), 'AWS::DynamoDB::GlobalTable');
    assert.equal(tables.length, 3);
    const by = Object.fromEntries(tables.map(([, r]) => [r.Properties.TableName, r.Properties]));
    const idx = (n: string) => ((by[n].GlobalSecondaryIndexes as Json[] | undefined) ?? []).map((g) => g.IndexName).sort();
    assert.deepEqual(idx(tableName(env, 'main')), ['GSI1', 'GSI2']);
    assert.deepEqual(idx(tableName(env, 'audit')), ['GSI1', 'GSI2']);
    assert.deepEqual(idx(tableName(env, 'formAccess')), ['GSI1']);
    for (const p of Object.values<Json>(by)) {
      assert.equal(p.BillingMode, 'PAY_PER_REQUEST');
      assert.equal(p.SSESpecification.SSEEnabled, true);
      assert.equal(p.SSESpecification.SSEType, 'KMS');
      for (const rep of p.Replicas as Json[]) assert.ok(!rep.PointInTimeRecoverySpecification?.PointInTimeRecoveryEnabled, 'PITR なし（REQ-AWS-807）');
    }
    assert.equal(by[tableName(env, 'main')].StreamSpecification.StreamViewType, 'NEW_AND_OLD_IMAGES'); // U3a: 招待の取り消し（INVITE#）を api-identity が受ける
    assert.equal(by[tableName(env, 'audit')].StreamSpecification.StreamViewType, 'NEW_AND_OLD_IMAGES');
    assert.equal(by[tableName(env, 'formAccess')].StreamSpecification.StreamViewType, 'NEW_AND_OLD_IMAGES');
    assert.ok(ACCESS_PATTERNS.length >= 15);
    for (const p of ACCESS_PATTERNS) {
      const name = tableName(env, p.table);
      assert.ok(by[name], p.name);
      if (p.index) assert.ok(idx(name).includes(p.index), `${p.name}: ${p.index}`);
      const pk = p.pk.replace('{org}', 'org-a');
      const tenantReads = globMatch('T#org-a#*', pk);
      const globalReads = GLOBAL_KEY_PATTERNS.some((g) => globMatch(g, pk));
      assert.equal(p.scope === 'tenant' ? tenantReads && !globalReads : globalReads && !tenantReads, true, `${p.name}: ${p.pk}`);
    }
    assert.equal(globMatch('T#org-a#*', 'T#org-ab#P#1'), false); // 終端の # が効く
    assert.equal(globMatch('T#org-a#*', 'T#org-a'), false); // 設計書の「T#{会社ID}」だけのキーは読めない（U2 で T#{会社ID}#… にする）
  }
});

test('バックアップ（REQ-AWS-807）: 毎日・3 世代・タグ選択・連続（PITR）なし・失敗の通知／S3 はバージョニング＋古い版 3・暗号化・BPA', () => {
  for (const env of ENVS) {
    const t = stackOf(env, 'data');
    const [[, plan]] = resources(t, 'AWS::Backup::BackupPlan');
    const rules = plan.Properties.BackupPlan.BackupPlanRule as Json[];
    assert.equal(rules.length, 1);
    assert.equal(rules[0].Lifecycle.DeleteAfterDays, 3);
    assert.match(rules[0].ScheduleExpression, /cron\(0 18 \* \* \? \*\)/);
    assert.ok(!rules[0].EnableContinuousBackup);
    const [[, sel]] = resources(t, 'AWS::Backup::BackupSelection');
    assert.equal(flat(sel.Properties.BackupSelection.ListOfTags), flat([{ ConditionKey: 'Backup', ConditionType: 'STRINGEQUALS', ConditionValue: 'daily' }]));
    for (const [, r] of resources(t, 'AWS::DynamoDB::GlobalTable')) {
      assert.ok(flat(r.Properties).includes('"Key":"Backup","Value":"daily"') || flat(r.Properties).includes('"Value":"daily","Key":"Backup"'), r.Properties.TableName);
    }
    const [[, b]] = resources(t, 'AWS::S3::Bucket');
    assert.equal(b.Properties.VersioningConfiguration.Status, 'Enabled');
    const lc = b.Properties.LifecycleConfiguration.Rules.find((x: Json) => x.NoncurrentVersionExpiration);
    assert.equal(lc.NoncurrentVersionExpiration.NewerNoncurrentVersions, 3);
    assert.equal(b.Properties.PublicAccessBlockConfiguration.BlockPublicPolicy, true);
    assert.equal(b.Properties.BucketEncryption.ServerSideEncryptionConfiguration[0].ServerSideEncryptionByDefault.SSEAlgorithm, 'aws:kms');
    const rule = resources(t, 'AWS::Events::Rule').find(([, r]) => flat(r.Properties.EventPattern).includes('aws.backup'));
    assert.ok(rule && flat(rule[1].Properties.EventPattern).includes('FAILED'));
  }
});

test('Cognito（REQ-AWS-205）: 画面のクライアントは CUSTOM_AUTH と更新トークンだけ・内部クライアントは ADMIN_USER_PASSWORD と更新トークンだけ・MFA OPTIONAL・存在秘匿・OAuth なし・アクセストークン ≤15 分・属性の書き込みなし・トリガー 4 本', () => {
  for (const env of ENVS) {
    const t = stackOf(env, 'auth');
    const clients = resources(t, 'AWS::Cognito::UserPoolClient').map(([, r]) => r.Properties);
    assert.equal(clients.length, 3);
    const signup = clients.find((c) => c.ClientName === `${pfx(env)}-signup`);
    assert.deepEqual([...signup.ExplicitAuthFlows].sort(), ['ALLOW_REFRESH_TOKEN_AUTH'], '登録専用はログインのフローなし');
    assert.deepEqual([...signup.WriteAttributes].sort(), ['email', 'name'], 'email を書けるのは登録専用だけ');
    const app = clients.find((c) => c.ClientName === `${pfx(env)}-app`);
    const internal = clients.find((c) => c.ClientName === `${pfx(env)}-internal`);
    assert.deepEqual([...app.ExplicitAuthFlows].sort(), ['ALLOW_CUSTOM_AUTH', 'ALLOW_REFRESH_TOKEN_AUTH']);
    assert.deepEqual([...internal.ExplicitAuthFlows].sort(), ['ALLOW_ADMIN_USER_PASSWORD_AUTH', 'ALLOW_REFRESH_TOKEN_AUTH']);
    for (const c of clients) {
      assert.equal(c.PreventUserExistenceErrors, 'ENABLED');
      assert.ok(!c.AllowedOAuthFlowsUserPoolClient);
      assert.equal(c.GenerateSecret ?? false, false);
      assert.equal(c.TokenValidityUnits.AccessToken, 'minutes');
      assert.ok(c.AccessTokenValidity <= 15 && c.AccessTokenValidity > 0);
      assert.ok(Array.isArray(c.WriteAttributes) && c.WriteAttributes.length > 0, '空だと全属性が書ける（レビュー #1）');
      if (c !== signup) assert.deepEqual(c.WriteAttributes, ['name']);
      assert.equal(c.EnableTokenRevocation, true);
    }
    const [[, pool]] = resources(t, 'AWS::Cognito::UserPool');
    assert.equal(pool.Properties.MfaConfiguration, 'OPTIONAL');
    assert.equal(pool.Properties.UserPoolTier, 'ESSENTIALS');
    assert.deepEqual(pool.Properties.UserAttributeUpdateSettings, { AttributesRequireVerificationBeforeUpdate: ['email'] });
    assert.deepEqual(pool.Properties.EnabledMfas, ['SOFTWARE_TOKEN_MFA']);
    assert.equal(pool.Properties.UsernameConfiguration.CaseSensitive, false);
    assert.equal(pool.Properties.AdminCreateUserConfig.AllowAdminCreateUserOnly, false, 'U3a: 自己登録は PreSignUp（招待の確認）つきで許す');
    assert.deepEqual(pool.Properties.AutoVerifiedAttributes, ['email']);
    assert.deepEqual(Object.keys(pool.Properties.LambdaConfig).sort(), ['CreateAuthChallenge', 'DefineAuthChallenge', 'PostConfirmation', 'PreSignUp', 'PreTokenGenerationConfig', 'VerifyAuthChallengeResponse']);
    assert.equal(pool.Properties.LambdaConfig.PreTokenGenerationConfig.LambdaVersion, 'V2_0');
    assert.equal(pool.DeletionPolicy, env === 'prod' ? 'Retain' : 'Delete');
    assert.equal(pool.Properties.DeletionProtection, env === 'prod' ? 'ACTIVE' : 'INACTIVE');
  }
});

test('Cognito のトリガー Lambda の権限: プールへの権限は別の IAM Policy・プール ARN に限定・関数ロールのインラインに cognito-idp なし・回数の表は verify だけ', () => {
  for (const env of ENVS) {
    const t = stackOf(env, 'auth');
    const pols = resources(t, 'AWS::IAM::Policy').filter(([, p]) => flat(p.Properties.PolicyDocument).includes('cognito-idp:'));
    assert.equal(pols.length, 2);
    for (const [, p] of pols) {
      for (const s of p.Properties.PolicyDocument.Statement as Stmt[]) {
        assert.ok(flat(s.Resource).includes('Fn::GetAtt') && flat(s.Resource).includes('Pool') && flat(s.Resource).includes('Arn'), flat(s.Resource));
        for (const a of actionsOf(s)) assert.ok(/^cognito-idp:Admin/.test(a), a);
      }
    }
    for (const [id, r] of resources(t, 'AWS::IAM::Role')) assert.ok(!flat(r.Properties.Policies ?? []).includes('cognito-idp:'), id);
    assert.ok(pols.map(([, p]) => flat(p.Properties.PolicyDocument)).some((x) => x.includes('AdminInitiateAuth') && x.includes('AdminUserGlobalSignOut')));
    const writers = iamStatements(t).filter((x) => x.st.Effect === 'Allow' && flat(x.st.Resource).includes('Counter'));
    assert.equal(writers.length, 3); // define / create は GetItem だけ・verify だけが書ける（U3a）
    const w = writers.filter((x) => actionsOf(x.st).some((a) => a !== 'dynamodb:GetItem'));
    assert.equal(w.length, 1);
    assert.ok(w[0].owner.includes('Verify'));
  }
});

test('WAF（REQ-AWS-205 ③・801）: Cognito のユーザープールに付く REGIONAL の ACL・IP ごとの回数制限は COUNT から・関連付けはプール ARN', () => {
  for (const env of ENVS) {
    const t = stackOf(env, 'auth');
    const [[, acl]] = resources(t, 'AWS::WAFv2::WebACL');
    assert.equal(acl.Properties.Scope, 'REGIONAL');
    assert.deepEqual(acl.Properties.DefaultAction, { Allow: {} });
    assert.equal(acl.Properties.Rules.length, 2);
    const rule = acl.Properties.Rules.find((r: Json) => r.Name === 'AuthIpRateLimit');
    assert.equal(rule.Statement.RateBasedStatement.AggregateKeyType, 'IP');
    assert.ok(rule.Statement.RateBasedStatement.Limit >= 100);
    assert.deepEqual(rule.Action, { Count: {} }, '最初は数えるだけ（止めるのは U3a の stg で確かめた後）');
    assert.equal(rule.VisibilityConfig.CloudWatchMetricsEnabled, true);
    const [[, assoc]] = resources(t, 'AWS::WAFv2::WebACLAssociation');
    assert.ok(flat(assoc.Properties.ResourceArn).includes('Pool') && flat(assoc.Properties.ResourceArn).includes('Arn'));
  }
});

test('秘密: Secrets Manager は値なし 3 件（Stitch の鍵なし）・どのテンプレートにも他アカウント/メール/鍵の実値なし', () => {
  for (const env of ENVS) {
    const secrets = resources(stackOf(env, 'platform'), 'AWS::SecretsManager::Secret');
    assert.deepEqual(secrets.map(([, r]) => r.Properties.Name).sort(), [`afrocms/${env}/anthropic`, `afrocms/${env}/google`, `afrocms/${env}/openai`]);
    for (const [, r] of secrets) {
      assert.equal(r.Properties.SecretString, undefined);
      assert.equal(r.Properties.GenerateSecretString, undefined);
    }
    const other = env === 'stg' ? [ACCOUNTS.prod, ACCOUNTS.mgmt] : [ACCOUNTS.stg, ACCOUNTS.mgmt];
    for (const part of PARTS) {
      const j = JSON.stringify(stackOf(env, part));
      assert.ok(!/stitch/i.test(j));
      for (const a of other) assert.ok(!j.includes(a), `${env}-${part} に他アカウント ${a}`);
      const mails = (j.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) ?? []).filter((m) => !m.endsWith('example.invalid'));
      assert.deepEqual(mails, []);
      assert.ok(!/AKIA[0-9A-Z]{16}|aws_secret_access_key|-----BEGIN/.test(j));
    }
  }
});

test('基盤の残り: SQS は DLQ つき・Step Functions の枠・Scheduler のグループ・AppSync Events は access に移した（platform には無い）・診断フロー・関数 URL なし', () => {
  for (const env of ENVS) {
    const t = stackOf(env, 'platform');
    const qs = resources(t, 'AWS::SQS::Queue');
    assert.equal(qs.length, 2);
    const main = qs.find(([, q]) => q.Properties.QueueName === `${pfx(env)}-jobs`)?.[1];
    assert.equal(main.Properties.RedrivePolicy.maxReceiveCount, 5);
    assert.equal(resources(t, 'AWS::StepFunctions::StateMachine').length, 4); // 枠 ＋ U3d の診断フロー ＋ U3e part 2 の studio / present
    assert.equal(resources(t, 'AWS::AppSync::Api').length, 0);
    assert.equal(resources(t, 'AWS::Scheduler::ScheduleGroup').length, 1);
    const [[, api]] = resources(stackOf(env, 'access'), 'AWS::AppSync::Api');
    assert.deepEqual(api.Properties.EventConfig.DefaultPublishAuthModes, [{ AuthType: 'AWS_IAM' }]);
    assert.deepEqual(api.Properties.EventConfig.DefaultSubscribeAuthModes, [{ AuthType: 'AWS_LAMBDA' }]);
    const nss = resources(stackOf(env, 'access'), 'AWS::AppSync::ChannelNamespace');
    assert.deepEqual(nss.map(([, r]) => r.Properties.Name).sort(), ['customer', 'internal', 'user']);
    for (const [, r] of nss) { assert.deepEqual(r.Properties.PublishAuthModes, [{ AuthType: 'AWS_IAM' }]); assert.deepEqual(r.Properties.SubscribeAuthModes, [{ AuthType: 'AWS_LAMBDA' }]); } // user も他と同じ認可 Lambda
    for (const part of PARTS) assert.equal(resources(stackOf(env, part), 'AWS::Lambda::Url').length, 0);
  }
});

test('警報（REQ-AWS-809）: 検知 DLQ・追記専用の違反・表のスロットル/システムエラー・ジョブ DLQ/滞留・WAF 数え・各関数のエラー。全て通知先 SNS つき', () => {
  for (const env of ENVS) {
    const names: string[] = [];
    for (const part of PARTS) {
      for (const [, a] of resources(stackOf(env, part), 'AWS::CloudWatch::Alarm')) {
        names.push(a.Properties.AlarmName);
        assert.equal(arr(a.Properties.AlarmActions).length, 1, a.Properties.AlarmName);
      }
    }
    for (const s of ['detector-dlq-not-empty', 'append-only-violation', 'cms-main-throttled', 'cms-audit-system-errors', 'cms-form-access-throttled', 'jobs-dlq-not-empty', 'jobs-stuck', 'cognito-ip-rate-counted', 'fn-auth-verify-errors', 'fn-sts-broker-errors', 'fn-audit-detector-errors']) {
      assert.ok(names.some((n) => n.includes(s)), `警報 ${s} が無い（${names.length} 件）`);
    }
    assert.ok(names.length >= 18, `${names.length}`);
    const [[, topic]] = resources(stackOf(env, 'data'), 'AWS::SNS::Topic');
    assert.ok(topic.Properties.TopicName.endsWith('-alerts'));
    const subs = resources(stackOf(env, 'data'), 'AWS::SNS::Subscription');
    assert.equal(subs.length, 1);
    assert.equal(subs[0][1].Properties.Endpoint, 'alerts@example.invalid'); // 実値は環境変数から（合成テストは予約ドメイン）
  }
});

test('prod は削除保護・RETAIN・終了保護／stg は破棄できる（検証用）', () => {
  const prod = stackOf('prod', 'data');
  for (const [, r] of resources(prod, 'AWS::DynamoDB::GlobalTable')) {
    assert.equal(r.DeletionPolicy, 'Retain');
    assert.equal(r.Properties.Replicas[0].DeletionProtectionEnabled, true);
  }
  assert.equal(resources(prod, 'AWS::KMS::Key')[0][1].DeletionPolicy, 'Retain');
  assert.equal(resources(prod, 'AWS::S3::Bucket')[0][1].DeletionPolicy, 'Retain');
  assert.equal(resources(prod, 'Custom::S3AutoDeleteObjects').length, 0);
  const st = build(new App(), { envs: ['prod'], allowPlaceholderEmail: true, includeProdApp: true });
  const app4 = st.filter((x) => /-(data|access|auth|platform)$/.test(x.stackName));
  assert.equal(app4.length, 4);
  for (const s of app4) assert.equal(s.terminationProtection, true, s.stackName);
  for (const [, r] of resources(stackOf('stg', 'data'), 'AWS::DynamoDB::GlobalTable')) assert.equal(r.DeletionPolicy, 'Delete');
});

test('KMS: ローテーション有効・鍵ポリシーは「管理（使用なし）」＋「列挙ロールの使用」の 2 文だけ・鍵を使う Allow は ViaService 条件つき', () => {
  for (const env of ENVS) {
    const [[, k]] = resources(stackOf(env, 'data'), 'AWS::KMS::Key');
    assert.equal(k.Properties.EnableKeyRotation, true);
    const ks = k.Properties.KeyPolicy.Statement as Stmt[];
    assert.equal(ks.length, 2);
    const admin = ks.find((x) => x.Sid === 'AdminWithoutUse')!;
    assert.ok(!actionsOf(admin).some((a) => /Decrypt|Encrypt|GenerateDataKey|ReEncrypt/.test(a)), '管理側に使用の権限なし');
    const use = ks.find((x) => x.Sid === 'UseByListedRolesViaServices')!;
    assert.ok(use.Condition.StringEquals['kms:ViaService'] && use.Condition.ArnLike['aws:PrincipalArn'].length === KEY_USERS.length && KEY_USERS.includes('break-glass'));
    assert.ok(use.Condition.ArnLike['aws:PrincipalArn'].every((a: string) => a.includes(':role/' + pfx(env) + '-')));
    let n = 0;
    for (const part of PARTS) {
      for (const { owner, st } of iamStatements(stackOf(env, part))) {
        if (st.Effect === 'Allow' && actionsOf(st).some((a) => a.startsWith('kms:'))) {
          n++;
          assert.ok(st.Condition?.StringEquals?.['kms:ViaService'], `${owner}: ViaService 条件なし`);
        }
      }
    }
    assert.ok(n >= 3);
  }
});

test('boundary: stg の文書は U1a でデプロイ済みの内容から変わっていない（固定）・prod は同じ形で prod 用・prod 基準線に管理ポリシーがある', () => {
  const h = (o: unknown) => createHash('sha256').update(JSON.stringify(o)).digest('hex');
  assert.equal(h(stgBoundaryDocument()), STG_BOUNDARY_SHA256);
  const stg = JSON.stringify(stgBoundaryDocument());
  const prod = JSON.stringify(prodBoundaryDocument());
  assert.equal(prod, stg.replaceAll('afrocms-stg', 'afrocms-prod').replaceAll(ACCOUNTS.stg, ACCOUNTS.prod).replaceAll('cdk-afrocms-cfn-exec-role-' + ACCOUNTS.prod + '-ap-northeast-1', 'cdk-afrocms-cfn-exec-role-' + ACCOUNTS.prod + '-ap-northeast-1'));
  assert.ok(prod.length < 6144);
  for (const k of ['DenyRoleWithoutBoundary', 'DenyIamWriteOnOtherRoles', 'DenyAssumeInfraRoles', 'DenyPassRoleOutsideAllowList', 'DenyAssumeOutsideAccount', 'DenyOtherRegions', 'afrocms-prod-boundary', `cdk-afrocms-cfn-exec-role-${ACCOUNTS.prod}-ap-northeast-1`]) assert.ok(prod.includes(k), k);
  assert.ok(!prod.includes(ACCOUNTS.stg));
  const [[, mp]] = resources(T['afrocms-prod-baseline'], 'AWS::IAM::ManagedPolicy');
  assert.equal(mp.Properties.ManagedPolicyName, 'afrocms-prod-boundary');
  assert.deepEqual(mp.Properties.PolicyDocument, prodBoundaryDocument());
});

test('WAF 許可リスト（レビュー #2）: X-Amz-Target が一覧の操作以外は BLOCK（DeleteUser 等は含まれない）・回数制限は COUNT のまま', () => {
  for (const env of ENVS) {
    const [[, acl]] = resources(stackOf(env, 'auth'), 'AWS::WAFv2::WebACL');
    const rule = (acl.Properties.Rules as Json[]).find((r) => r.Name === 'AuthTargetAllowlist');
    assert.ok(rule);
    assert.deepEqual(rule.Action, { Block: {} });
    const j = flat(rule.Statement);
    assert.ok(j.includes('NotStatement') && j.includes('x-amz-target') && j.includes('EXACTLY'));
    for (const t of ['InitiateAuth', 'RespondToAuthChallenge', 'RevokeToken', 'GetUser', 'AssociateSoftwareToken', 'VerifySoftwareToken', 'SetUserMFAPreference', 'GlobalSignOut', 'SignUp', 'ConfirmSignUp', 'ResendConfirmationCode']) assert.ok(j.includes('.' + t + '"'), t);
    for (const t of ['DeleteUser', 'UpdateUserAttributes', 'ChangePassword', 'SetUserSettings', 'ForgotPassword', 'AdminCreateUser', 'AdminSetUserPassword']) assert.ok(!j.includes('.' + t + '"'), t);
    assert.deepEqual((acl.Properties.Rules as Json[]).find((r) => r.Name === 'AuthIpRateLimit').Action, { Count: {} });
  }
});

test('prod の実デプロイは T_switch が仮の値の間は失敗する（レビュー #5）・メール未設定の実デプロイも失敗（#4）', () => {
  const saved = process.env.AFROCMS_ALERT_EMAIL;
  process.env.AFROCMS_ALERT_EMAIL = 'ops@example.invalid';
  try {
    assert.throws(() => build(new App(), { envs: ['prod'], allowPlaceholderEmail: false, includeProdApp: true }), /T_switch/);
    delete process.env.AFROCMS_ALERT_EMAIL;
    assert.throws(() => build(new App(), { envs: ['stg'], allowPlaceholderEmail: false }), /AFROCMS_ALERT_EMAIL/);
  } finally {
    if (saved !== undefined) process.env.AFROCMS_ALERT_EMAIL = saved;
  }
});

test('AppSync の認可 Lambda への invoke 権限は SourceArn（API）つき（レビュー #7）・資源のワイルドカードは許可リストの形だけ（#8）', () => {
  for (const env of ENVS) {
    const [[, perm]] = resources(stackOf(env, 'access'), 'AWS::Lambda::Permission').filter(([, r]) => r.Properties.Principal === 'appsync.amazonaws.com');
    assert.ok(perm.Properties.SourceArn);
    const allowed = [/function:afrocms-(stg|prod)-fn-(diagnosis|studio|present)-worker:\*$/, /cms-(uploads|dryrun)\/\*$/, /\/p\/\*\/design\/refine-export\/\*$/, /\/p\/\*\/studio\/work\/\*$/, /\/present\/\*\/work\/\*$/, /\/index\/\*$/, /\/stream\/\*$/, /\/t\/\$\{aws:PrincipalTag\/org\}\/\*$/, /-assets-[^/]*\/\*$/];
    let seen = 0;
    for (const part of PARTS) {
      for (const { owner, st } of iamStatements(stackOf(env, part))) {
        if (st.Effect !== 'Allow') continue;
        for (const r of arr(st.Resource)) {
          const str = typeof r === 'string' ? r : flat(r);
          const w = (typeof r === 'string' ? r : '').includes('*');
          if (!w) continue;
          if (str === '*' && actionsOf(st).every((a) => ENI_DESCRIBE.includes(a))) continue; // render の ENI 用 Describe（資源を絞れない読み取り）
          seen++;
          assert.ok(allowed.some((re) => re.test(str)) || /table\/afrocms-(stg|prod)-cms-\*\/stream\/\*$/.test(str) || /:userpool\/\*$/.test(str) || /:identity\/\*$/.test(str) || /:network-interface\/\*$/.test(str), `${owner}: 許可リスト外のワイルドカード ${str}`);
        }
      }
    }
    assert.ok(seen >= 5, `${seen}`);
  }
});
