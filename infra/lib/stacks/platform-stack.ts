import { CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as appsync from 'aws-cdk-lib/aws-appsync';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import type { Construct } from 'constructs';
import { appFn } from '../constructs/fn.ts';
import { CMS_TICK_SCHEDULE, SWEEP_SCHEDULE, fnArn, pfx } from '../names.ts';
import type { AppEnv } from '../names.ts';

export interface PlatformStackProps extends StackProps {
  appEnv: AppEnv;
  alertTopic: sns.ITopic;
}

/** 秘密の置き場（値は入れない。PowerShell の手順で入れる。Stitch の鍵は置かない）。 */
export const SECRET_NAMES = ['anthropic', 'google', 'openai'] as const;

/**
 * U1 基盤の残り（CloudFront・HTTP API を除く）: SQS＋DLQ・Step Functions の枠・EventBridge Scheduler のグループ・Secrets Manager の枠・AppSync Events（認可はスタブ）。
 */
export class PlatformStack extends Stack {
  constructor(scope: Construct, id: string, props: PlatformStackProps) {
    super(scope, id, props);
    const env = props.appEnv;
    const prodLike = env === 'prod';
    const p = pfx(env);
    const removal = prodLike ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;
    const act = new cwActions.SnsAction(props.alertTopic);
    const alarm = (aid: string, name: string, metric: cloudwatch.IMetric) =>
      new cloudwatch.Alarm(this, aid, {
        alarmName: name, metric, threshold: 1, evaluationPeriods: 1, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      }).addAlarmAction(act);

    // ---- SQS ＋ DLQ（非同期の仕事の待ち行列。U3c〜 が使う）
    const dlq = new sqs.Queue(this, 'JobsDlq', { queueName: `${p}-jobs-dlq`, enforceSSL: true, retentionPeriod: Duration.days(14), removalPolicy: removal });
    const jobs = new sqs.Queue(this, 'Jobs', {
      queueName: `${p}-jobs`, enforceSSL: true, visibilityTimeout: Duration.seconds(120), retentionPeriod: Duration.days(4),
      deadLetterQueue: { queue: dlq, maxReceiveCount: 5 }, removalPolicy: removal,
    });
    alarm('JobsDlqAlarm', `${p}-jobs-dlq-not-empty`, dlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5) }));
    alarm('JobsAgeAlarm', `${p}-jobs-stuck`, new cloudwatch.MathExpression({
      expression: 'IF(age > 900, 1, 0)', // 15 分以上滞留（処理の詰まり。REQ-AWS-809）
      usingMetrics: { age: jobs.metricApproximateAgeOfOldestMessage({ period: Duration.minutes(5) }) }, period: Duration.minutes(5),
    }));

    // ---- Step Functions の枠（Standard。中身は U3e 以降）
    const sfnRole = new iam.Role(this, 'SfnRole', { roleName: `${p}-sfn-skeleton`, assumedBy: new iam.ServicePrincipal('states.amazonaws.com') });
    new sfn.StateMachine(this, 'Skeleton', {
      stateMachineName: `${p}-skeleton`,
      stateMachineType: sfn.StateMachineType.STANDARD,
      definitionBody: sfn.DefinitionBody.fromChainable(new sfn.Pass(this, 'Start').next(new sfn.Succeed(this, 'Done'))),
      role: sfnRole,
      removalPolicy: removal,
    });

    // ---- EventBridge Scheduler: グループと実行ロール（スケジュール本体は U3c〜）
    const group = new scheduler.CfnScheduleGroup(this, 'ScheduleGroup', { name: p });
    const schedRole = new iam.Role(this, 'SchedulerRole', {
      roleName: `${p}-scheduler`,
      assumedBy: new iam.PrincipalWithConditions(new iam.ServicePrincipal('scheduler.amazonaws.com'), { StringEquals: { 'aws:SourceAccount': this.account } }),
    });
    schedRole.addToPolicy(new iam.PolicyStatement({ actions: ['sqs:SendMessage'], resources: [jobs.queueArn] }));
    // 毎時の予約掃除（projectReservationSweep: 1 時間より古い孤立した PROJ#/SITEKEY# の予約を消す）。実行先は関数名から組み立てた ARN（関数は AccessStack）
    const sweepTarget = fnArn(env, SWEEP_SCHEDULE.target);
    schedRole.addToPolicy(new iam.PolicyStatement({ actions: ['lambda:InvokeFunction'], resources: [sweepTarget] }));
    new scheduler.CfnSchedule(this, 'ProjectReservationSweep', {
      name: `${p}-${SWEEP_SCHEDULE.name}`,
      groupName: p,
      scheduleExpression: SWEEP_SCHEDULE.cron,
      scheduleExpressionTimezone: 'Asia/Tokyo',
      flexibleTimeWindow: { mode: 'OFF' },
      state: 'ENABLED',
      target: {
        arn: sweepTarget,
        roleArn: schedRole.roleArn,
        input: JSON.stringify({ source: 'scheduler', job: SWEEP_SCHEDULE.job }),
        retryPolicy: { maximumEventAgeInSeconds: 3600, maximumRetryAttempts: 2 },
      },
    }).node.addDependency(group);

    // CMS の定期処理（15 分ごと・cms-tick 宛。ENABLED。会社が 0 件なら何もしない）
    const tickTarget = fnArn(env, CMS_TICK_SCHEDULE.target);
    schedRole.addToPolicy(new iam.PolicyStatement({ actions: ['lambda:InvokeFunction'], resources: [tickTarget] }));
    new scheduler.CfnSchedule(this, 'CmsTick', {
      name: `${p}-${CMS_TICK_SCHEDULE.name}`,
      groupName: p,
      scheduleExpression: CMS_TICK_SCHEDULE.rate,
      flexibleTimeWindow: { mode: 'OFF' },
      state: 'ENABLED',
      target: {
        arn: tickTarget,
        roleArn: schedRole.roleArn,
        input: JSON.stringify({ source: 'scheduler', job: 'cmsTick' }),
        retryPolicy: { maximumEventAgeInSeconds: 900, maximumRetryAttempts: 1 }, // 次の回が 15 分後に来るので再試行は最小
      },
    }).node.addDependency(group);

    // ---- Secrets Manager の枠（値なし。関数ごとの読み取り権限は各関数の単位で足す）
    for (const n of SECRET_NAMES) {
      new secretsmanager.CfnSecret(this, `Secret-${n}`, {
        name: `afrocms/${env}/${n}`,
        description: `afro-cms ${env} ${n} API key. Placeholder: value is set out-of-band (never in code/CI/chat).`,
      }).applyRemovalPolicy(removal);
    }

    // ---- AppSync Events（チャンネル: internal / client。REQ-AWS-602・603。認可はスタブ＝全拒否。実装は U4）
    const authz = appFn(this, 'EventsAuthorizer', { env, key: 'eventsAuthorizer', src: 'events-authorizer', alarmTopic: props.alertTopic });
    const api = new appsync.CfnApi(this, 'EventsApi', {
      name: `${p}-events`,
      eventConfig: {
        authProviders: [
          { authType: 'AWS_LAMBDA', lambdaAuthorizerConfig: { authorizerUri: authz.fn.functionArn, authorizerResultTtlInSeconds: 60, identityValidationExpression: '^.+$' } },
          { authType: 'AWS_IAM' },
        ],
        connectionAuthModes: [{ authType: 'AWS_LAMBDA' }],
        defaultPublishAuthModes: [{ authType: 'AWS_IAM' }],
        defaultSubscribeAuthModes: [{ authType: 'AWS_LAMBDA' }],
      },
    });
    new lambda.CfnPermission(this, 'AuthorizerInvoke', { action: 'lambda:InvokeFunction', functionName: authz.fn.functionName, principal: 'appsync.amazonaws.com', sourceAccount: this.account, sourceArn: `arn:aws:appsync:${this.region}:${this.account}:apis/${api.attrApiId}` });
    for (const ns of ['internal', 'client']) {
      new appsync.CfnChannelNamespace(this, `Ns-${ns}`, {
        apiId: api.attrApiId, name: ns, publishAuthModes: [{ authType: 'AWS_IAM' }], subscribeAuthModes: [{ authType: 'AWS_LAMBDA' }],
      });
    }
    new CfnOutput(this, 'JobsQueueUrl', { value: jobs.queueUrl });
    new CfnOutput(this, 'EventsApiId', { value: api.attrApiId });
    new CfnOutput(this, 'EventsDnsHttp', { value: api.attrDnsHttp });
    new CfnOutput(this, 'EventsDnsRealtime', { value: api.attrDnsRealtime });
  }
}
