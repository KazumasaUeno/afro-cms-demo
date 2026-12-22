import { Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import { budget } from './budget.ts';
import { ACCOUNTS, BUDGET_MEMBER_USD, STG_BOUNDARY_NAME } from '../config.ts';
import { stgBoundaryDocument, stgBoundaryArn } from '../policies/stg-boundary.ts';
import { applyBoundary } from '../aspects.ts';

/** B1: stg の permissions boundary・目印・検証ロール（上限つき）。 */
export class StgBaselineStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps & { alertEmail: string }) {
    super(scope, id, props);
    // アカウント別予算（案 A）。通知は管理アカウントの予算と同じ宛先。
    budget(this, 'MonthlyBudget', 'afrocms-stg-budget', BUDGET_MEMBER_USD.stg,
      [{ type: 'ACTUAL', pct: 100 }, { type: 'FORECASTED', pct: 100 }], props.alertEmail);
    const boundary = new iam.CfnManagedPolicy(this, 'Boundary', {
      managedPolicyName: STG_BOUNDARY_NAME,
      description: 'afro-cms stg permissions boundary (upper limit for CDK exec role and all roles in stg)',
      policyDocument: stgBoundaryDocument(),
    });
    new ssm.StringParameter(this, 'EnvMarker', { parameterName: '/afrocms/stg/env', stringValue: 'stg' });

    // S9 の検証ロール: 同一アカウントの主体が AssumeRole できる。権限は Allow *（最悪ケースを想定）＋上限。
    new iam.Role(this, 'ProbeRole', {
      roleName: 'afrocms-stg-probe-role',
      assumedBy: new iam.AccountPrincipal(ACCOUNTS.stg),
      description: 'U1 S9 isolation probe. Admin-like identity policy, bounded by afrocms-stg-boundary.',
      inlinePolicies: {
        all: new iam.PolicyDocument({ statements: [new iam.PolicyStatement({ actions: ['*'], resources: ['*'] })] }),
      },
    });
    // 全ロール（自動生成含む）に上限。上限ポリシーの作成後に作る。
    applyBoundary(this, stgBoundaryArn(), boundary);
  }
}
