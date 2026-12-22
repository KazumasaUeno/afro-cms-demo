import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sns from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import { FN, fnName, fnRoleName } from '../names.ts';
import type { AppEnv, FnKey } from '../names.ts';

export const srcDir = (n: string): string => new URL(`../../lambda-src/${n}/`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

export interface AppFnProps {
  env: AppEnv;
  key: FnKey;
  /** lambda-src/ の下のディレクトリ名 */
  src: string;
  handler?: string;
  environment?: Record<string, string>;
  timeout?: Duration;
  memorySize?: number;
  alarmTopic?: sns.ITopic;
}

/**
 * 1 関数＝1 ロール（名前つき）＋専用ロググループ。AWS 管理ポリシーは使わず、ログの権限は自分のロググループにだけ付ける。
 * （Lambda の既定の AWSLambdaBasicExecutionRole は logs の資源が '*' になるため使わない）
 */
export function appFn(scope: Construct, id: string, p: AppFnProps): { fn: lambda.Function; role: iam.Role; logGroup: logs.LogGroup } {
  const prodLike = p.env === 'prod';
  const logGroup = new logs.LogGroup(scope, `${id}Logs`, {
    logGroupName: `/aws/lambda/${fnName(p.env, p.key)}`,
    retention: logs.RetentionDays.ONE_MONTH, // = LOG_RETENTION_DAYS（30）
    removalPolicy: prodLike ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
  });
  const role = new iam.Role(scope, `${id}Role`, {
    roleName: fnRoleName(p.env, p.key),
    assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
    description: `afro-cms ${p.env} execution role for ${FN[p.key]} (1 function = 1 role)`,
  });
  role.addToPolicy(new iam.PolicyStatement({ actions: ['logs:CreateLogStream', 'logs:PutLogEvents'], resources: [`${logGroup.logGroupArn}:*`] }));
  const fn = new lambda.Function(scope, id, {
    functionName: fnName(p.env, p.key),
    runtime: lambda.Runtime.NODEJS_22_X,
    architecture: lambda.Architecture.ARM_64,
    handler: p.handler ?? 'index.handler',
    code: lambda.Code.fromAsset(srcDir(p.src)),
    role,
    logGroup,
    environment: p.environment,
    timeout: p.timeout ?? Duration.seconds(10),
    memorySize: p.memorySize ?? 256,
    description: `afro-cms ${p.env} ${FN[p.key]}`,
  });
  if (p.alarmTopic) {
    const a = new cloudwatch.Alarm(scope, `${id}ErrorsAlarm`, {
      alarmName: `${fnName(p.env, p.key)}-errors`,
      metric: fn.metricErrors({ period: Duration.minutes(5), statistic: 'Sum' }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    a.addAlarmAction(new cwActions.SnsAction(p.alarmTopic));
  }
  return { fn, role, logGroup };
}
