import { existsSync } from 'node:fs';
import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sns from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import { FN, fnName, fnRoleName } from '../names.ts';
import type { AppEnv, FnKey } from '../names.ts';

export const srcDir = (n: string): string => new URL(`../../lambda-src/${n}/`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

/** backend のビルド出力（backend/dist/{名前}/）。名前はビルド側の一覧と一致させる（[ASSUMPTION] backend が入口のパスを確定するまでの仮の配置）。 */
export const BACKEND_DIST_ROOT = new URL('../../../backend/dist/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
let allowStubCode = false;
/** build() が合成だけのときに true にする（実デプロイでは false のまま＝成果物が無ければ失敗）。 */
export function setAllowStubCode(v: boolean): void { allowStubCode = v; }

/** backend の成果物があればそれを、無ければ（合成だけのとき）スタブを使う。実デプロイで成果物が無ければ失敗する（スタブを本番の関数にしない）。 */
export function backendCode(_scope: Construct, dist: string, stub: string): lambda.Code {
  void dist; // 全関数が backend/dist（1 つの ESM パッケージ）を使い、handler で関数を選ぶ
  const dir = BACKEND_DIST_ROOT;
  if (existsSync(`${dir}src/lambda/`)) return lambda.Code.fromAsset(dir);
  if (allowStubCode) return lambda.Code.fromAsset(srcDir(stub));
  throw new Error(`backend の成果物が無い: ${dir}（backend で build してから。合成だけなら AFROCMS_SYNTH_ONLY=1）`);
}

/** U3e: build-render-bundle.mjs が作る成果物（infra/.build/）。実デプロイで無ければ失敗・合成だけならスタブ。 */
export const BUILD_ROOT = new URL('../../.build/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
export function builtCode(rel: string, stub: string): lambda.Code {
  const p = `${BUILD_ROOT}${rel}`;
  if (existsSync(p)) return lambda.Code.fromAsset(p);
  if (allowStubCode) return lambda.Code.fromAsset(srcDir(stub));
  throw new Error(`U3e の成果物が無い: ${p}（node scripts/build-render-bundle.mjs を先に実行。合成だけなら AFROCMS_SYNTH_ONLY=1）`);
}

export interface AppFnProps {
  env: AppEnv;
  key: FnKey;
  /** lambda-src/ の下のディレクトリ名（infra 側のコード。backend を使うときはスタブ） */
  src: string;
  /** 指定すると backend/dist/{dist}/ のコードを使う（無ければ合成時だけ src のスタブ） */
  dist?: string;
  handler?: string;
  environment?: Record<string, string>;
  timeout?: Duration;
  memorySize?: number;
  alarmTopic?: sns.ITopic;
  /** 指定すると dist / src の代わりにこのコードを使う（U3e: render / image の zip。native 依存を含む） */
  code?: lambda.Code;
  layers?: lambda.ILayerVersion[];
  /** 予約同時実行数（無指定＝予約しない）。アカウントの未予約枠が 10 を下回る設定は AWS が拒否する */
  reservedConcurrentExecutions?: number;
  vpc?: ec2.IVpc;
  vpcSubnets?: ec2.SubnetSelection;
  securityGroups?: ec2.ISecurityGroup[];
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
    code: p.code ?? (p.dist ? backendCode(scope, p.dist, p.src) : lambda.Code.fromAsset(srcDir(p.src))),
    layers: p.layers,
    role,
    logGroup,
    environment: p.environment,
    timeout: p.timeout ?? Duration.seconds(10),
    memorySize: p.memorySize ?? 256,
    reservedConcurrentExecutions: p.reservedConcurrentExecutions,
    vpc: p.vpc, vpcSubnets: p.vpcSubnets, securityGroups: p.securityGroups,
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
