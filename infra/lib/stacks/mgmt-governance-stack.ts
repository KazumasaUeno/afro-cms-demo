import { Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as organizations from 'aws-cdk-lib/aws-organizations';
import type { Construct } from 'constructs';
import { BUDGET_ALARM_USD, BUDGET_NOTICE_USD, SCP_NAME } from '../config.ts';
import { scpBaselineDocument } from '../policies/scp-baseline.ts';
import { alertTopic } from './alert-topic.ts';
import { budget } from './budget.ts';

interface Props extends StackProps {
  alertEmail: string;
}

/** M2: SCP（作成のみ・アタッチは別操作）＋ 予算（組織全体 2 本）＋ ルートログイン検知。us-east-1。 */
export class MgmtGovernanceStack extends Stack {
  constructor(scope: Construct, id: string, props: Props) {
    super(scope, id, props);

    new organizations.CfnPolicy(this, 'ScpBaseline', {
      name: SCP_NAME,
      type: 'SERVICE_CONTROL_POLICY',
      description: 'afro-cms baseline guardrails (deny only). Attach is a separate manual step.',
      content: scpBaselineDocument(),
    });

    budget(this, 'BudgetNotice', 'afrocms-mgmt-budget-notice', BUDGET_NOTICE_USD,
      [{ type: 'ACTUAL', pct: 100 }, { type: 'FORECASTED', pct: 100 }], props.alertEmail);
    budget(this, 'BudgetAlarm', 'afrocms-mgmt-budget-alarm', BUDGET_ALARM_USD,
      [{ type: 'ACTUAL', pct: 80 }, { type: 'ACTUAL', pct: 100 }, { type: 'FORECASTED', pct: 100 }], props.alertEmail);

    const topic = alertTopic(this, 'RootLoginTopic', 'afrocms-mgmt-rootlogin', props.alertEmail);
    new events.Rule(this, 'RootLoginRule', {
      ruleName: 'afrocms-mgmt-root-login',
      eventPattern: {
        source: ['aws.signin'],
        detailType: ['AWS Console Sign In via CloudTrail'],
        detail: { userIdentity: { type: ['Root'] } },
      },
      targets: [new targets.SnsTopic(topic)],
    });
  }
}
