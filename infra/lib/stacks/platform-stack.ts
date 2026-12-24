import { CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import * as tasks from 'aws-cdk-lib/aws-stepfunctions-tasks';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import type { Construct } from 'constructs';
import { CMS_TICK_SCHEDULE, DIAGNOSIS_TICK_SCHEDULE, SWEEP_SCHEDULE, diagnosisFlowName, fnArn, pfx } from '../names.ts';
import type { AppEnv } from '../names.ts';
import { buildWorkerFlows } from '../constructs/worker-flows.ts';

export interface PlatformStackProps extends StackProps {
  appEnv: AppEnv;
  alertTopic: sns.ITopic;
}

/** 秘密の置き場（値は入れない。PowerShell の手順で入れる。Stitch の鍵は置かない）。 */
export const SECRET_NAMES = ['anthropic', 'google', 'openai'] as const;

/**
 * U1 基盤の残り（CloudFront・HTTP API を除く）: SQS＋DLQ・Step Functions の枠・EventBridge Scheduler のグループ・Secrets Manager の枠・U3d の診断フロー（Step Functions）と毎日の tick。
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

    // 診断の毎日の処理（JST 7:00・diagnosis-tick 宛。site/pdf/docs の配線が揃うまで tick は何もしない＝警告ログだけ）
    const diagTickTarget = fnArn(env, DIAGNOSIS_TICK_SCHEDULE.target);
    schedRole.addToPolicy(new iam.PolicyStatement({ actions: ['lambda:InvokeFunction'], resources: [diagTickTarget] }));
    new scheduler.CfnSchedule(this, 'DiagnosisTick', {
      name: `${p}-${DIAGNOSIS_TICK_SCHEDULE.name}`,
      groupName: p,
      scheduleExpression: DIAGNOSIS_TICK_SCHEDULE.cron,
      scheduleExpressionTimezone: 'Asia/Tokyo',
      flexibleTimeWindow: { mode: 'OFF' },
      state: 'ENABLED',
      target: {
        arn: diagTickTarget,
        roleArn: schedRole.roleArn,
        input: JSON.stringify({ source: 'scheduler', job: 'diagnosisTick' }),
        retryPolicy: { maximumEventAgeInSeconds: 3600, maximumRetryAttempts: 1 },
      },
    }).node.addDependency(group);

    // ---- 診断フロー（U3d。入力は MessageEnvelope。start → run →（payload.auto のときだけ）pdf。どれかが例外なら fail → Fail）
    // 各 step は冪等で結果を {outcome:'ok'|'skip'|'failed'} で返す（ok 以外はそこで終わり＝再実行は何もしない）。worker は会社用の権限だけ（全社共通を引き受けない）。
    const diagWorker = lambda.Function.fromFunctionArn(this, 'DiagWorker', fnArn(env, 'diagnosisWorker'));
    const diagRole = new iam.Role(this, 'DiagFlowRole', { roleName: `${p}-sfn-diagnosis`, assumedBy: new iam.ServicePrincipal('states.amazonaws.com') });
    const step = (id: string, s: 'start' | 'run' | 'pdf' | 'fail') => new tasks.LambdaInvoke(this, `Diag-${s}`, {
      lambdaFunction: diagWorker,
      payload: sfn.TaskInput.fromObject({ step: s, envelope: sfn.JsonPath.objectAt('$.envelope') }),
      payloadResponseOnly: true,
      resultPath: '$.out',
      taskTimeout: sfn.Timeout.duration(Duration.seconds(150)),
      stateName: id,
    });
    const done = new sfn.Succeed(this, 'DiagDone');
    const failed = new sfn.Fail(this, 'DiagFailed', { error: 'DiagnosisFailed', cause: 'a step threw; fail step ran (count returned, lease freed)' });
    const failStep = step('fail', 'fail').next(failed);
    const guard = (t: tasks.LambdaInvoke) => t.addCatch(failStep, { resultPath: '$.error' });
    const ok = sfn.Condition.stringEquals('$.out.outcome', 'ok');
    const auto = sfn.Condition.and(sfn.Condition.isPresent('$.envelope.payload.auto'), sfn.Condition.booleanEquals('$.envelope.payload.auto', true));
    const pdfT = guard(step('pdf', 'pdf')).next(done);
    const runT = guard(step('run', 'run')).next(new sfn.Choice(this, 'DiagAuto?').when(sfn.Condition.and(ok, auto), pdfT).otherwise(done));
    const startT = guard(step('start', 'start')).next(new sfn.Choice(this, 'DiagStartOk?').when(ok, runT).otherwise(done));
    const wrap = new sfn.Pass(this, 'DiagWrap', { parameters: { envelope: sfn.JsonPath.objectAt('$') } }).next(startT);
    const diagFlow = new sfn.StateMachine(this, 'DiagnosisFlow', {
      stateMachineName: diagnosisFlowName(env),
      stateMachineType: sfn.StateMachineType.STANDARD,
      definitionBody: sfn.DefinitionBody.fromChainable(wrap),
      role: diagRole,
      timeout: Duration.minutes(15),
      removalPolicy: removal,
    });
    alarm('DiagnosisFlowFailedAlarm', `${p}-diagnosis-flow-failed`, diagFlow.metricFailed({ period: Duration.minutes(5) }));

    // ---- U3e part 2: studio / present フロー（定義と同時実行の考え方は constructs/worker-flows.ts）
    buildWorkerFlows(this, env, { alarm, removal });

    // ---- Secrets Manager の枠（値なし。関数ごとの読み取り権限は各関数の単位で足す）
    for (const n of SECRET_NAMES) {
      new secretsmanager.CfnSecret(this, `Secret-${n}`, {
        name: `afrocms/${env}/${n}`,
        description: `afro-cms ${env} ${n} API key. Placeholder: value is set out-of-band (never in code/CI/chat).`,
      }).applyRemovalPolicy(removal);
    }

    // AppSync Events（API・チャンネル・認可 Lambda・発行権限）は AccessStack へ移した（認可 Lambda と signal Lambda が全社共通ロールの信頼に入るため。access が先に作られる）。
    new CfnOutput(this, 'JobsQueueUrl', { value: jobs.queueUrl });
  }
}
