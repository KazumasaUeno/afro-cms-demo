import { Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import { BUDGET_MEMBER_USD } from '../config.ts';
import { budget } from './budget.ts';

/** B2: prod の目印のみ。prod の上限・実行ロールの絞りは U1 では入れない（計画 §11。S10 の指摘事項）。 */
export class ProdBaselineStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps & { alertEmail: string }) {
    super(scope, id, props);
    // アカウント別予算（案 A）。通知は管理アカウントの予算と同じ宛先。
    budget(this, 'MonthlyBudget', 'afrocms-prod-budget', BUDGET_MEMBER_USD.prod,
      [{ type: 'ACTUAL', pct: 100 }, { type: 'FORECASTED', pct: 100 }], props.alertEmail);
    new ssm.StringParameter(this, 'EnvMarker', { parameterName: '/afrocms/prod/env', stringValue: 'prod' });
  }
}
