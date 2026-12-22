import { Stack } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as sns from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';

/** 版: r2 = 2026-12-22 に再作成（r1 は確認されず期限切れ）。 */
export const EMAIL_SUB_REV = 'R2';

/** 警報用 SNS。発行できるのは自アカウントの EventBridge のみ（aws:SourceAccount 条件）。 */
export function alertTopic(scope: Construct, id: string, topicName: string, email: string): sns.Topic {
  const stack = Stack.of(scope);
  const topic = new sns.Topic(scope, id, { topicName, enforceSSL: true });
  topic.addToResourcePolicy(
    new iam.PolicyStatement({
      sid: 'AllowEventBridgePublish',
      principals: [new iam.ServicePrincipal('events.amazonaws.com')],
      actions: ['sns:Publish'],
      resources: [topic.topicArn],
      conditions: { StringEquals: { 'aws:SourceAccount': stack.account } },
    }),
  );
  // 論理 ID に版を含める。未確認メールは 3 日で SNS が破棄するため、版を上げて CFN に作り直させる（再送）。
  new sns.Subscription(scope, `EmailSub${EMAIL_SUB_REV}`, { topic, protocol: sns.SubscriptionProtocol.EMAIL, endpoint: email });
  return topic;
}
