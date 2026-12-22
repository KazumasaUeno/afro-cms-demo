import * as budgets from 'aws-cdk-lib/aws-budgets';
import type { Construct } from 'constructs';

export type Thr = { type: 'ACTUAL' | 'FORECASTED'; pct: number };

/** 月次コスト予算 1 本。メール通知は購読確認が不要（Budgets が直接送る）。 */
export function budget(self: Construct, id: string, name: string, usd: number, thresholds: Thr[], email: string) {
  return new budgets.CfnBudget(self, id, {
    budget: { budgetName: name, budgetType: 'COST', timeUnit: 'MONTHLY', budgetLimit: { amount: usd, unit: 'USD' } },
    notificationsWithSubscribers: thresholds.map((t) => ({
      notification: {
        notificationType: t.type,
        comparisonOperator: 'GREATER_THAN',
        threshold: t.pct,
        thresholdType: 'PERCENTAGE',
      },
      subscribers: [{ subscriptionType: 'EMAIL', address: email }],
    })),
  });
}
