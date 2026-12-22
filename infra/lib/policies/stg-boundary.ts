// stg / prod の permissions boundary（計画 §5.3 + 条件 C1・C2。prod は計画 §13 #16＝U1 の完了条件）。
// stg の文書は U1a でデプロイ済みなので、生成結果が変わらないこと（テストで固定）。
import { ACCOUNTS, ALLOWED_REGIONS, QUALIFIER, boundaryName, cfnExecRoleName } from '../config.ts';
import { GLOBAL_SERVICE_NOT_ACTIONS } from './scp-baseline.ts';

type Statement = Record<string, unknown>;

export type { AppEnv } from '../names.ts';
import type { AppEnv } from '../names.ts';

export function boundaryArn(env: AppEnv): string {
  return `arn:aws:iam::${ACCOUNTS[env]}:policy/${boundaryName(env)}`;
}
export const stgBoundaryArn = (): string => boundaryArn('stg');
export const prodBoundaryArn = (): string => boundaryArn('prod');

export function boundaryDocument(env: AppEnv): { Version: string; Statement: Statement[] } {
  const acct = ACCOUNTS[env];
  const boundary = boundaryArn(env);
  const ownRoles = `arn:aws:iam::${acct}:role/afrocms-${env}-*`;
  return {
    Version: '2012-10-17',
    Statement: [
      { Sid: 'AllowAll', Effect: 'Allow', Action: '*', Resource: '*' },
      {
        // 上限なしのロールを作れない・上限を外せない
        Sid: 'DenyRoleWithoutBoundary',
        Effect: 'Deny',
        Action: ['iam:CreateRole', 'iam:PutRolePermissionsBoundary'],
        Resource: '*',
        Condition: { StringNotEquals: { 'iam:PermissionsBoundary': boundary } },
      },
      {
        Sid: 'DenyBoundaryPolicyWrite',
        Effect: 'Deny',
        Action: ['iam:CreatePolicyVersion', 'iam:DeletePolicy', 'iam:DeletePolicyVersion', 'iam:SetDefaultPolicyVersion'],
        Resource: boundary,
      },
      {
        Sid: 'DenyRemoveBoundaryAnyRole',
        Effect: 'Deny',
        Action: ['iam:DeleteRolePermissionsBoundary'],
        Resource: '*',
      },
      {
        Sid: 'DenyLongLivedCredsAndProviders',
        Effect: 'Deny',
        Action: [
          'iam:CreateUser',
          'iam:CreateAccessKey',
          'iam:CreateLoginProfile',
          'iam:UpdateLoginProfile',
          'iam:CreateOpenIDConnectProvider',
          'iam:CreateSAMLProvider',
        ],
        Resource: '*',
      },
      {
        // C1: afrocms-stg-* 以外のロールへの IAM 書き込みを拒否（cdk-afrocms-*・OrganizationAccountAccessRole・AWSReservedSSO* を守る）
        Sid: 'DenyIamWriteOnOtherRoles',
        Effect: 'Deny',
        Action: [
          'iam:UpdateAssumeRolePolicy',
          'iam:AttachRolePolicy',
          'iam:DetachRolePolicy',
          'iam:PutRolePolicy',
          'iam:DeleteRolePolicy',
          'iam:DeleteRole',
          'iam:UpdateRole',
          'iam:UpdateRoleDescription',
          'iam:TagRole',
          'iam:UntagRole',
        ],
        NotResource: ownRoles,
      },
      {
        // C1: 管理・基盤ロールへの AssumeRole を拒否
        Sid: 'DenyAssumeInfraRoles',
        Effect: 'Deny',
        Action: 'sts:AssumeRole',
        Resource: [
          `arn:aws:iam::*:role/cdk-${QUALIFIER}-*`,
          `arn:aws:iam::*:role/OrganizationAccountAccessRole`,
          `arn:aws:iam::*:role/aws-reserved/sso.amazonaws.com/*`,
          `arn:aws:iam::*:role/AWSReservedSSO_*`,
        ],
      },
      {
        // C2: PassRole は afrocms-stg-* と CFN 実行ロールだけ
        Sid: 'DenyPassRoleOutsideAllowList',
        Effect: 'Deny',
        Action: 'iam:PassRole',
        NotResource: [ownRoles, `arn:aws:iam::${acct}:role/${cfnExecRoleName(env)}`],
      },
      {
        Sid: 'DenyOrgAndIdentity',
        Effect: 'Deny',
        Action: [
          'organizations:*',
          'account:*',
          'sso:*',
          'identitystore:*',
          'cloudtrail:Stop*',
          'cloudtrail:Delete*',
          'cloudtrail:Update*',
          'cloudtrail:Put*',
          'budgets:Modify*',
          'budgets:Delete*',
        ],
        Resource: '*',
      },
      {
        // stg の主体が自アカウント外のロールへ入る経路を IAM でも断つ（P-09）
        Sid: 'DenyAssumeOutsideAccount',
        Effect: 'Deny',
        Action: 'sts:AssumeRole',
        NotResource: `arn:aws:iam::${acct}:role/*`,
      },
      {
        Sid: 'DenyPublicExposure',
        Effect: 'Deny',
        Action: ['s3:PutAccountPublicAccessBlock'],
        Resource: '*',
      },
      {
        Sid: 'DenyFunctionUrlNone',
        Effect: 'Deny',
        Action: ['lambda:CreateFunctionUrlConfig', 'lambda:UpdateFunctionUrlConfig'],
        Resource: '*',
        Condition: { StringEquals: { 'lambda:FunctionUrlAuthType': 'NONE' } },
      },
      {
        Sid: 'DenyOtherRegions',
        Effect: 'Deny',
        NotAction: GLOBAL_SERVICE_NOT_ACTIONS,
        Resource: '*',
        Condition: { StringNotEquals: { 'aws:RequestedRegion': ALLOWED_REGIONS } },
      },
    ],
  };
}

export const stgBoundaryDocument = () => boundaryDocument('stg');
export const prodBoundaryDocument = () => boundaryDocument('prod');
