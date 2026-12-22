import { Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import * as iam from 'aws-cdk-lib/aws-iam';
import { BUDGET_MEMBER_USD, PROD_BOUNDARY_NAME } from '../config.ts';
import { prodBoundaryArn, prodBoundaryDocument } from '../policies/stg-boundary.ts';
import { applyBoundary } from '../aspects.ts';
import { budget } from './budget.ts';

/** B2: prod の目印・予算・permissions boundary（計画 §13 #16＝U1 の完了条件。prod へ基準線以外を出す前に必要）。 */
export class ProdBaselineStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps & { alertEmail: string }) {
    super(scope, id, props);
    // アカウント別予算（案 A）。通知は管理アカウントの予算と同じ宛先。
    budget(this, 'MonthlyBudget', 'afrocms-prod-budget', BUDGET_MEMBER_USD.prod,
      [{ type: 'ACTUAL', pct: 100 }, { type: 'FORECASTED', pct: 100 }], props.alertEmail);
    new ssm.StringParameter(this, 'EnvMarker', { parameterName: '/afrocms/prod/env', stringValue: 'prod' });
    const boundary = new iam.CfnManagedPolicy(this, 'Boundary', {
      managedPolicyName: PROD_BOUNDARY_NAME,
      description: 'afro-cms prod permissions boundary (upper limit for CDK exec role and all roles in prod)',
      policyDocument: prodBoundaryDocument(),
    });
    applyBoundary(this, prodBoundaryArn(), boundary);
  }
}
