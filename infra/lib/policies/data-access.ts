// 会社用・全社共通・移行専用の権限の文書（純関数。stack と合成テストの両方が使う）。
// 形の根拠: 試作 S2（LeadingKeys の hard 形・仲介役だけの信頼・セッションタグの形の条件）・S5（追記専用）。
// 規則: Allow に Scan/PartiQL/Streams を入れない・LeadingKeys は Null 必須つきで書く・Deny の資源も ARN で列挙する（'*' を使わない）。
import { ACCOUNTS, TOKYO } from '../config.ts';
import {
  GLOBAL_KEY_PATTERNS, PROJECTION_WRITE_PATTERNS, MIGRATION_CUTOFF, MIGRATION_SSO_PERMISSION_SET_PATTERN, TABLE_KEYS, assetsBucketName, authCounterTableName, tableArn, tableName,
} from '../names.ts';
import type { AppEnv } from '../names.ts';

export type Stmt = Record<string, unknown>;

export const TENANT_TAG = '${aws:PrincipalTag/org}';
const TENANT_KEY = `T#${TENANT_TAG}#*`;

export const DATA_RW = ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:BatchGetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:ConditionCheckItem'];
export const DATA_APPEND = ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:BatchGetItem', 'dynamodb:PutItem', 'dynamodb:ConditionCheckItem'];
export const MUTATE = ['dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:BatchWriteItem'];
export const SCAN_LIKE = ['dynamodb:Scan', 'dynamodb:PartiQLSelect', 'dynamodb:PartiQLInsert', 'dynamodb:PartiQLUpdate', 'dynamodb:PartiQLDelete'];
export const STREAM_ACTIONS = ['dynamodb:GetRecords', 'dynamodb:GetShardIterator', 'dynamodb:DescribeStream', 'dynamodb:ListStreams'];

const tabs = (env: AppEnv) => ({
  main: tableName(env, 'main'),
  audit: tableName(env, 'audit'),
  formAccess: tableName(env, 'formAccess'),
});
const withIdx = (env: AppEnv, n: string): string[] => [tableArn(env, n), `${tableArn(env, n)}/index/*`];
const streams = (env: AppEnv, n: string): string => `${tableArn(env, n)}/stream/*`;

/** Scan/PartiQL/Streams の明示 Deny（資源は表・索引・ストリームの ARN を列挙）。 */
function denyScanStreams(env: AppEnv): Stmt[] {
  const t = tabs(env);
  const all = [t.main, t.audit, t.formAccess, authCounterTableName(env)];
  return [
    { Sid: 'DenyScanPartiQL', Effect: 'Deny', Action: SCAN_LIKE, Resource: all.flatMap((n) => withIdx(env, n)) },
    { Sid: 'DenyStreams', Effect: 'Deny', Action: STREAM_ACTIONS, Resource: all.map((n) => streams(env, n)) },
  ];
}

const hardLeading = (patterns: string[]) => ({
  'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': patterns },
  Null: { 'dynamodb:LeadingKeys': 'false' },
});

export function kmsStatement(env: AppEnv, keyArn: unknown): Stmt {
  return {
    Sid: 'UseDataKeyViaServices',
    Effect: 'Allow',
    Action: ['kms:Decrypt', 'kms:Encrypt', 'kms:GenerateDataKey', 'kms:DescribeKey'],
    Resource: keyArn,
    Condition: { StringEquals: { 'kms:ViaService': [`dynamodb.${TOKYO}.amazonaws.com`, `s3.${TOKYO}.amazonaws.com`] } },
  };
}

/**
 * U4: realtime-authorizer / realtime-stream 専用の全社共通の読み取りロール（共有の global-data には入れない。SEC M4）。
 * 読めるのは cms-main の USER#（利用者）と PROJ#（案件→会社の対応）の GetItem だけ。書き込み・Query・T# ・他の表は無し。
 */
export function realtimeGlobalStatements(env: AppEnv, keyArn: unknown): Stmt[] {
  const t = tabs(env);
  return [
    { Sid: 'RealtimeGlobalRead', Effect: 'Allow', Action: ['dynamodb:GetItem'], Resource: tableArn(env, t.main), Condition: hardLeading(['USER#*', 'PROJ#*']) },
    { Sid: 'DenyTenantKeysAndMutate', Effect: 'Deny', Action: 'dynamodb:*', Resource: withIdx(env, t.main), Condition: { 'ForAnyValue:StringLike': { 'dynamodb:LeadingKeys': ['T#*'] } } },
    { Sid: 'RealtimeKms', Effect: 'Allow', Action: ['kms:Decrypt', 'kms:DescribeKey'], Resource: keyArn, Condition: { StringEquals: { 'kms:ViaService': `dynamodb.${TOKYO}.amazonaws.com` } } },
  ];
}

/** 会社用の一時権限（REQ-AWS-305）。仲介役が会社 ID をセッションタグ org に入れて引き受ける。 */
export function tenantStatements(env: AppEnv, keyArn: unknown): Stmt[] {
  const t = tabs(env);
  const bucketArn = `arn:aws:s3:::${assetsBucketName(env)}`;
  return [
    { Sid: 'TenantMain', Effect: 'Allow', Action: DATA_RW, Resource: withIdx(env, t.main), Condition: hardLeading([TENANT_KEY]) },
    { Sid: 'TenantAuditAppendRead', Effect: 'Allow', Action: DATA_APPEND, Resource: withIdx(env, t.audit), Condition: hardLeading([TENANT_KEY]) },
    { Sid: 'DenyMutateAppendOnly', Effect: 'Deny', Action: MUTATE, Resource: [tableArn(env, t.audit), tableArn(env, t.formAccess)] },
    ...denyScanStreams(env),
    { Sid: 'TenantFilesObjects', Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'], Resource: `${bucketArn}/t/${TENANT_TAG}/*` },
    // 一時オブジェクトのタグ（cms-kind=upload|dryrun|refine-export。ライフサイクルが使う）だけ。置ける場所は 3 つの接頭辞（U3e: 手直しの書き出しファイル）・付けられるタグのキーは cms-kind だけ（SEC L4）
    { Sid: 'TenantFilesTagging', Effect: 'Allow', Action: 's3:PutObjectTagging', Resource: [`${bucketArn}/t/${TENANT_TAG}/cms-uploads/*`, `${bucketArn}/t/${TENANT_TAG}/cms-dryrun/*`, `${bucketArn}/t/${TENANT_TAG}/p/*/design/refine-export/*`, `${bucketArn}/t/${TENANT_TAG}/p/*/studio/work/*`, `${bucketArn}/t/${TENANT_TAG}/present/*/work/*`], Condition: { 'ForAllValues:StringEquals': { 's3:RequestObjectTagKeys': ['cms-kind'] } } },
    { Sid: 'TenantFilesList', Effect: 'Allow', Action: 's3:ListBucket', Resource: bucketArn, Condition: { StringLike: { 's3:prefix': [`t/${TENANT_TAG}/*`] } } },
    kmsStatement(env, keyArn),
  ];
}

/** 全社共通の一時権限。会社の接頭辞 T# の項目は読めない（LeadingKeys に含まれない＋明示 Deny）。 */
export function globalStatements(env: AppEnv, keyArn: unknown): Stmt[] {
  const t = tabs(env);
  return [
    { Sid: 'GlobalMain', Effect: 'Allow', Action: DATA_RW, Resource: withIdx(env, t.main), Condition: hardLeading(GLOBAL_KEY_PATTERNS) },
    { Sid: 'GlobalAuditRecentApprovals', Effect: 'Allow', Action: ['dynamodb:Query'], Resource: `${tableArn(env, t.audit)}/index/*`, Condition: hardLeading(['APPROVALS']) },
    { Sid: 'GlobalFormAccessAppend', Effect: 'Allow', Action: ['dynamodb:PutItem', 'dynamodb:Query'], Resource: withIdx(env, t.formAccess), Condition: hardLeading(['ORG#*']) },
    { Sid: 'DenyTenantKeysAndMutate', Effect: 'Deny', Action: 'dynamodb:*', Resource: withIdx(env, t.main), Condition: { 'ForAnyValue:StringLike': { 'dynamodb:LeadingKeys': ['T#*'] } } },
    { Sid: 'DenyMutateAppendOnly', Effect: 'Deny', Action: MUTATE, Resource: [tableArn(env, t.audit), tableArn(env, t.formAccess)] },
    ...denyScanStreams(env),
    kmsStatement(env, keyArn),
  ];
}

/** 移行専用の書き込みロール（U6。計画 §13 #14 の推奨）。追記専用表へ BatchWriteItem（Put のみ）。T_switch 以降は全操作を拒否。 */
export function migrationStatements(env: AppEnv, keyArn: unknown): Stmt[] {
  const t = tabs(env);
  const bucketArn = `arn:aws:s3:::${assetsBucketName(env)}`;
  return [
    {
      Sid: 'MigrationWriteMain',
      Effect: 'Allow',
      Action: ['dynamodb:PutItem', 'dynamodb:BatchWriteItem', 'dynamodb:ConditionCheckItem', 'dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:DescribeTable'],
      Resource: withIdx(env, t.main),
    },
    {
      // 追記専用表は PutItem（1 件ずつ・attribute_not_exists 付き）だけ。BatchWriteItem は Allow しない:
      // IAM は要求の中身（PutRequest か DeleteRequest か）を縛れず、BatchWriteItem は削除が通る（S5 F-5.1）。
      // 一括投入が使えるのは cms-main だけ（MigrationWriteMain）。表の資源ポリシーも全員の BatchWriteItem を拒否する。
      Sid: 'MigrationAppendAudit',
      Effect: 'Allow',
      Action: ['dynamodb:PutItem', 'dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:DescribeTable'],
      Resource: [t.audit, t.formAccess].flatMap((n) => withIdx(env, n)),
    },
    { Sid: 'MigrationDenyUpdateDelete', Effect: 'Deny', Action: ['dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:BatchWriteItem'], Resource: [tableArn(env, t.audit), tableArn(env, t.formAccess)] },
    ...denyScanStreams(env).slice(0, 2),
    { Sid: 'MigrationFiles', Effect: 'Allow', Action: ['s3:PutObject', 's3:GetObject'], Resource: `${bucketArn}/*` },
    { Sid: 'MigrationFilesList', Effect: 'Allow', Action: 's3:ListBucket', Resource: bucketArn },
    kmsStatement(env, keyArn),
    // T_switch（切り替えの時刻）を過ぎたら、このロールのすべての操作を拒否する（新しい引き受けも信頼側で拒否）
    { Sid: 'DenyAfterSwitch', Effect: 'Deny', Action: '*', Resource: '*', Condition: { DateGreaterThan: { 'aws:CurrentTime': MIGRATION_CUTOFF } } },
  ];
}

/** 射影 Lambda（cms-main の Streams → PROJ#・USER# の写し）。会社の接頭辞 T# は書けない（許可の条件＋明示 Deny）。仲介役を通さない自前のロール。 */
export function projectionStatements(env: AppEnv, keyArn: unknown): Stmt[] {
  const t = tabs(env);
  return [
    { Sid: 'ProjectionWrite', Effect: 'Allow', Action: ['dynamodb:PutItem', 'dynamodb:DeleteItem'], Resource: withIdx(env, t.main), Condition: hardLeading(PROJECTION_WRITE_PATTERNS) },
    { Sid: 'DenyProjectionTenantKeys', Effect: 'Deny', Action: 'dynamodb:*', Resource: withIdx(env, t.main), Condition: { 'ForAnyValue:StringLike': { 'dynamodb:LeadingKeys': ['T#*'] } } },
    kmsStatement(env, keyArn),
  ];
}

/** 非常用ロール（break-glass）。cms-main は条件なしで読み書き（会社をまたいで調べて直す）・追記専用表は読むだけ・ストリーム/PartiQL 書き込みなし。 */
export function breakGlassStatements(env: AppEnv, keyArn: unknown): Stmt[] {
  const t = tabs(env);
  const bucketArn = `arn:aws:s3:::${assetsBucketName(env)}`;
  return [
    { Sid: 'BreakGlassMain', Effect: 'Allow', Action: [...DATA_RW, 'dynamodb:Scan', 'dynamodb:DescribeTable'], Resource: withIdx(env, t.main) },
    { Sid: 'BreakGlassReadAppendOnly', Effect: 'Allow', Action: ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:BatchGetItem', 'dynamodb:Scan', 'dynamodb:DescribeTable'], Resource: [t.audit, t.formAccess].flatMap((n) => withIdx(env, n)) },
    { Sid: 'DenyMutateAppendOnly', Effect: 'Deny', Action: [...MUTATE, 'dynamodb:PutItem'], Resource: [tableArn(env, t.audit), tableArn(env, t.formAccess)] },
    { Sid: 'BreakGlassFiles', Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject'], Resource: `${bucketArn}/*` },
    { Sid: 'BreakGlassFilesList', Effect: 'Allow', Action: 's3:ListBucket', Resource: bucketArn },
    kmsStatement(env, keyArn),
  ];
}

/** 非常用ロールの信頼: Identity Center の許可セットのロールだけ（移行ロールと同じ形。期限はなし＝使用のたびに警報）。 */
export function breakGlassTrust(env: AppEnv): Record<string, unknown> {
  return {
    Version: '2012-10-17',
    Statement: [{
      Effect: 'Allow',
      Principal: { AWS: `arn:aws:iam::${ACCOUNTS[env]}:root` },
      Action: 'sts:AssumeRole',
      Condition: { ArnLike: { 'aws:PrincipalArn': `arn:aws:iam::${ACCOUNTS[env]}:role/aws-reserved/sso.amazonaws.com/*/${MIGRATION_SSO_PERMISSION_SET_PATTERN}` } },
    }],
  };
}

/** 追記専用の表（cms-audit・cms-form-access）の資源ポリシー。ID ベースの Deny を迂回する管理者も含め全員の更新・削除・一括書き込みを拒否する（REQ-AWS-803）。 */
export function appendOnlyResourcePolicy(env: AppEnv, tableNameStr: string, cfnExecRoleArn: string): Stmt[] {
  const res = withIdx(env, tableNameStr);
  return [
    {
      Sid: 'DenyMutateEveryone',
      Effect: 'Deny',
      Principal: '*',
      Action: ['dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:BatchWriteItem', 'dynamodb:PartiQLUpdate', 'dynamodb:PartiQLDelete'],
      Resource: res,
    },
    {
      // 資源ポリシーを変えられるのは IaC の実行ロールだけ（管理者が外して迂回できない）。ロックアウト時は CFN 経由で直す
      Sid: 'DenyPolicyTamperExceptIac',
      Effect: 'Deny',
      Principal: '*',
      Action: ['dynamodb:PutResourcePolicy', 'dynamodb:DeleteResourcePolicy'],
      Resource: res.slice(0, 1),
      Condition: { ArnNotLike: { 'aws:PrincipalArn': cfnExecRoleArn } },
    },
  ];
}

/** 仲介役（STS broker）の信頼条件つきの会社用ロールの信頼（S2: タグ形式 org-?*・タグキーは org だけ・必須）。 */
export const TENANT_TRUST_CONDITIONS = {
  StringLike: { 'aws:RequestTag/org': 'org-?*' },
  'ForAllValues:StringEquals': { 'aws:TagKeys': ['org'] },
  Null: { 'aws:RequestTag/org': 'false' },
};

/** 移行ロールの信頼: Identity Center の許可セットのロールだけ・T_switch まで。 */
export function migrationTrust(env: AppEnv): Record<string, unknown> {
  return {
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow',
        Principal: { AWS: `arn:aws:iam::${ACCOUNTS[env]}:root` },
        Action: 'sts:AssumeRole',
        Condition: {
          ArnLike: { 'aws:PrincipalArn': `arn:aws:iam::${ACCOUNTS[env]}:role/aws-reserved/sso.amazonaws.com/*/${MIGRATION_SSO_PERMISSION_SET_PATTERN}` },
          DateLessThan: { 'aws:CurrentTime': MIGRATION_CUTOFF },
        },
      },
    ],
  };
}

export { TABLE_KEYS };
