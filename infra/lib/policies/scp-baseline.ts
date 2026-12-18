// メンバーアカウント用 SCP（計画 §5.4）。拒否のみ・最小。FullAWSAccess は残す。
import { ALLOWED_REGIONS } from '../config.ts';

export const GLOBAL_SERVICE_NOT_ACTIONS: string[] = [
  'iam:*', 'sts:*', 'organizations:*', 'account:*', 'support:*', 'trustedadvisor:*', 'health:*',
  'cloudfront:*', 'route53:*', 'route53domains:*', 'waf:*', 'shield:*', 'globalaccelerator:*',
  'budgets:*', 'ce:*', 'cur:*', 'billing:*', 'payments:*', 'consolidatedbilling:*', 'aws-portal:*',
  'invoicing:*', 'tax:*', 'pricing:*', 'freetier:*', 'sso:*', 'sso-directory:*', 'sso-oauth:*',
  'signin:*', 'tag:*', 'notifications:*', 'notifications-contacts:*',
  's3:ListAllMyBuckets', 's3:GetAccountPublicAccessBlock',
];

export function scpBaselineDocument(): { Version: string; Statement: Record<string, unknown>[] } {
  return {
    Version: '2012-10-17',
    Statement: [
      { Sid: 'DenyLeaveOrg', Effect: 'Deny', Action: 'organizations:LeaveOrganization', Resource: '*' },
      {
        Sid: 'DenyMemberRoot',
        Effect: 'Deny',
        Action: '*',
        Resource: '*',
        Condition: { StringLike: { 'aws:PrincipalArn': 'arn:aws:iam::*:root' } },
      },
      { Sid: 'DenyBpaChange', Effect: 'Deny', Action: 's3:PutAccountPublicAccessBlock', Resource: '*' },
      {
        Sid: 'DenyTrailTamper',
        Effect: 'Deny',
        Action: ['cloudtrail:Stop*', 'cloudtrail:Delete*', 'cloudtrail:Update*', 'cloudtrail:PutEventSelectors'],
        Resource: '*',
      },
      {
        Sid: 'DenyLongLivedCreds',
        Effect: 'Deny',
        Action: ['iam:CreateUser', 'iam:CreateAccessKey', 'iam:CreateLoginProfile'],
        Resource: '*',
      },
      {
        Sid: 'DenyOidcSaml',
        Effect: 'Deny',
        Action: ['iam:CreateOpenIDConnectProvider', 'iam:CreateSAMLProvider'],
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

/** SCP の文字数（空白除去後。上限 5,120） */
export function scpBaselineSize(): number {
  return JSON.stringify(scpBaselineDocument()).length;
}
