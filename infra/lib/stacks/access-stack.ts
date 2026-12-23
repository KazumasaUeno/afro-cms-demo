import { Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as destinations from 'aws-cdk-lib/aws-lambda-destinations';
import * as sources from 'aws-cdk-lib/aws-lambda-event-sources';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as sns from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import { appFn } from '../constructs/fn.ts';
import {
  GLOBAL_ASSUMERS, cmsBucketName, TENANT_BROKER_INVOKERS, authCounterTableName, breakGlassRoleName, fnArn, fnName, fnRoleArn, globalRoleName, migrationRoleName, pfx, roleArn, tableArn, tableName, tenantRoleName,
} from '../names.ts';
import type { FnKey } from '../names.ts';
import type { AppEnv } from '../names.ts';
import { TENANT_TRUST_CONDITIONS, breakGlassStatements, breakGlassTrust, globalStatements, projectionStatements, migrationStatements, migrationTrust, tenantStatements } from '../policies/data-access.ts';

export interface AccessStackProps extends StackProps {
  appEnv: AppEnv;
  keyArn: string;
  alertTopic: sns.ITopic;
  /** 認証スタックのユーザープール（api-identity の PreSignUp / PostConfirmation の呼び出し許可と Cognito 操作の権限に使う） */
  userPoolId: string;
  userPoolArn: string;
  /** cms-main の Streams の ARN（INVITE# の変更を api-identity が受ける） */
  mainStreamArn: string;
  /** backend の MAIL_FROM（SES で確認済みの送信元。値はコミットしない＝環境変数で渡す）と SIGNUP_URL */
  mailFrom: string;
  signupUrl: string;
}

/** 関数キー → backend/dist/src/lambda/{名前}.js */
const DIST_NAME: Partial<Record<FnKey, string>> = {
  apiIdentity: 'api-identity', apiAdmin: 'api-admin', authPresignup: 'auth-presignup', authPostconfirmation: 'auth-postconfirmation', sweep: 'sweep', streamInvite: 'stream-invite', stsBroker: 'sts-broker',
  authDefine: 'auth-define', authCreate: 'auth-create', authVerify: 'auth-verify', authPretoken: 'auth-pretoken',
  apiCms: 'api-cms', cmsTick: 'cms-tick', cmsWorker: 'cms-worker',
};

/** U3c の関数の実行時間。api-cms は HTTP API の上限（30 秒）の内側・tick は会社を巡回・worker は配信の 1 仕事。 */
const TIMEOUT: Partial<Record<FnKey, Duration>> = { apiCms: Duration.seconds(25), cmsTick: Duration.seconds(300), cmsWorker: Duration.seconds(120) };

const doc = (stmts: Record<string, unknown>[]) => iam.PolicyDocument.fromJson({ Version: '2012-10-17', Statement: stmts });

/**
 * U1 権限: STS 仲介 Lambda（sts-broker）・会社用ロール（tenant-data）・全社共通ロール（global-data）・移行専用ロール（U6）。
 * 会社用の実行ロール（API の Lambda）は cms-main と S3 t/ へのデータ操作を持たない。データは仲介役が渡す一時権限だけで触る（計画 §10）。
 */
export class AccessStack extends Stack {
  readonly identityFn: lambda.IFunction;
  readonly adminFn: lambda.IFunction;
  readonly cmsFn: lambda.IFunction;

  constructor(scope: Construct, id: string, props: AccessStackProps) {
    super(scope, id, props);
    const env = props.appEnv;

    // ---- 仲介 Lambda（会社用の一時権限だけ。#16）。呼べる関数は Lambda の資源ポリシーで固定する（呼び出し元の素性は入力ではなく IAM が決める）
    const broker = appFn(this, 'Broker', {
      env, key: 'stsBroker', src: 'placeholder', dist: 'sts-broker', handler: 'src/lambda/sts-broker.handler', alarmTopic: props.alertTopic,
      environment: { TENANT_ROLE_ARN: roleArn(env, tenantRoleName(env)) },
    });
    broker.role.addToPolicy(new iam.PolicyStatement({ actions: ['sts:AssumeRole', 'sts:TagSession'], resources: [roleArn(env, tenantRoleName(env))] }));

    // ---- 会社用ロール（REQ-AWS-305）: 信頼は仲介役のロールだけ＋セッションタグの形の条件
    new iam.Role(this, 'TenantRole', {
      roleName: tenantRoleName(env),
      description: 'afro-cms per-request tenant role. Trust: sts-broker only, with session tag org (format-checked). Data access only via LeadingKeys hard form.',
      maxSessionDuration: Duration.hours(1),
      assumedBy: new iam.PrincipalWithConditions(new iam.ArnPrincipal(fnRoleArn(env, 'stsBroker')).withSessionTags(), TENANT_TRUST_CONDITIONS),
      inlinePolicies: { data: doc(tenantStatements(env, props.keyArn)) },
    }).node.addDependency(broker.role);

    // ---- backend の関数（GLOBAL_ASSUMERS）。env は backend の cold start が必須とする一覧（欠けると起動に失敗する）
    const dataEnv = {
      MAIN_TABLE: tableName(env, 'main'), AUDIT_TABLE: tableName(env, 'audit'), FORM_ACCESS_TABLE: tableName(env, 'formAccess'),
      BROKER_FUNCTION: fnName(env, 'stsBroker'), GLOBAL_ROLE_ARN: roleArn(env, globalRoleName(env)),
    };
    const apiEnv = { ...dataEnv, COUNTER_TABLE: authCounterTableName(env), MAIL_FROM: props.mailFrom, SIGNUP_URL: props.signupUrl };
    // U3c: CMS の 3 関数は api-admin の一覧から MAIL_FROM・SIGNUP_URL（メールを送らない）を除き、CMS_BUCKET を足す。api-cms だけ cms-worker の非同期呼び出し先を持つ。
    const cmsEnv = { ...dataEnv, COUNTER_TABLE: authCounterTableName(env), CMS_BUCKET: cmsBucketName(env) };
    const envOf: Partial<Record<FnKey, Record<string, string>>> = {
      apiCms: { ...cmsEnv, CMS_WORKER_FUNCTION: fnName(env, 'cmsWorker'), ...(process.env.AFROCMS_AFRO_ORG_ID ? { AFRO_ORG_ID: process.env.AFROCMS_AFRO_ORG_ID } : {}) }, // AFRO_ORG_ID は任意（値はデプロイ時の環境変数。未設定なら入れない）
      cmsTick: cmsEnv, cmsWorker: cmsEnv,
      apiIdentity: apiEnv, apiAdmin: apiEnv, authPresignup: dataEnv, authPostconfirmation: dataEnv, sweep: dataEnv,
      streamInvite: { ...dataEnv, USER_POOL_ID: props.userPoolId },
    };
    const fns = Object.fromEntries(GLOBAL_ASSUMERS.map((k) => [k, appFn(this, `Fn-${k}`, {
      env, key: k, src: 'placeholder', dist: DIST_NAME[k], handler: `src/lambda/${DIST_NAME[k]}.handler`, environment: envOf[k],
      timeout: TIMEOUT[k] ?? (k === 'sweep' || k === 'streamInvite' ? Duration.seconds(60) : Duration.seconds(15)), alarmTopic: props.alertTopic,
    })])) as Record<string, ReturnType<typeof appFn>>;
    // ---- 全社共通ロール: 信頼は GLOBAL_ASSUMERS の実行ロールだけ（自分のロールで直接引き受ける。細かい絞りは U3a 段階末の security 確認）
    new iam.Role(this, 'GlobalRole', {
      roleName: globalRoleName(env),
      description: 'afro-cms global (cross-tenant) items role. Trust: listed Lambdas only (GLOBAL_ASSUMERS). Cannot read T# (tenant) keys.',
      maxSessionDuration: Duration.hours(1),
      assumedBy: new iam.CompositePrincipal(...GLOBAL_ASSUMERS.map((k) => new iam.ArnPrincipal(fns[k].role.roleArn))),
      inlinePolicies: { data: doc(globalStatements(env, props.keyArn)) },
    });
    for (const k of GLOBAL_ASSUMERS) fns[k].role.addToPolicy(new iam.PolicyStatement({ actions: ['sts:AssumeRole'], resources: [roleArn(env, globalRoleName(env))] }));
    // 会社用の仲介を呼べる相手（資源ポリシー）
    for (const k of TENANT_BROKER_INVOKERS) broker.fn.addPermission(`InvokeBroker-${k}`, { principal: fns[k].role, action: 'lambda:InvokeFunction' });
    // 仲介の呼び出し（identity 側。同一アカウントでも明示）
    for (const k of TENANT_BROKER_INVOKERS) fns[k].role.addToPolicy(new iam.PolicyStatement({ actions: ['lambda:InvokeFunction'], resources: [fnArn(env, 'stsBroker')] }));

    // 認証の回数の表（名前から組み立てる）: 画面の API は読むだけ（P0 のロック確認）、api-admin は解除のため書く（Put）
    const counterArn = tableArn(env, authCounterTableName(env));
    fns.apiIdentity.role.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:GetItem'], resources: [counterArn] }));
    fns.apiAdmin.role.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:GetItem', 'dynamodb:PutItem'], resources: [counterArn] }));
    fns.apiCms.role.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:GetItem'], resources: [counterArn] })); // P0 のロック確認だけ
    // api-cms → cms-worker（SQS が承認されるまでは非同期の呼び出し。承認後に差し替え）。実行先は名前から組み立てた ARN
    fns.apiCms.role.addToPolicy(new iam.PolicyStatement({ actions: ['lambda:InvokeFunction'], resources: [fnArn(env, 'cmsWorker')] }));
    // cms-worker の非同期呼び出し（InvocationType Event・AWS が 2 回まで再試行）が最終的に失敗したら、失敗先キュー（SSE-SQS・14 日）へ。1 件でもあれば警報。
    const workerFailQ = new sqs.Queue(this, 'CmsWorkerFailQueue', { queueName: `${pfx(env)}-cms-worker-failed`, enforceSSL: true, encryption: sqs.QueueEncryption.SQS_MANAGED, retentionPeriod: Duration.days(14), removalPolicy: env === 'prod' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY });
    fns.cmsWorker.fn.configureAsyncInvoke({ onFailure: new destinations.SqsDestination(workerFailQ), retryAttempts: 2 }); // sqs:SendMessage はこのキューだけ（実行ロールへ自動付与）
    new cloudwatch.Alarm(this, 'CmsWorkerFailAlarm', {
      alarmName: `${pfx(env)}-cms-worker-failed-not-empty`,
      metric: workerFailQ.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5) }),
      threshold: 1, evaluationPeriods: 1, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    }).addAlarmAction(new cwActions.SnsAction(props.alertTopic));
    // 招待メール（MAIL_FROM。stg は SES sandbox＝確認済み宛先のみ・Q-028）
    for (const k of ['apiIdentity', 'apiAdmin'] as const) fns[k].role.addToPolicy(new iam.PolicyStatement({ actions: ['ses:SendEmail'], resources: [`arn:aws:ses:${this.region}:${this.account}:identity/*`] }));
    // Cognito の権限は別の IAM Policy（トリガー登録との循環を避ける）。招待取り消しで利用者を消す stream-invite だけ
    new iam.Policy(this, 'StreamInvitePoolAccess', {
      policyName: `${pfx(env)}-fn-stream-invite-pool`,
      roles: [fns.streamInvite.role],
      statements: [new iam.PolicyStatement({ actions: ['cognito-idp:ListUsers', 'cognito-idp:AdminDeleteUser'], resources: [props.userPoolArn] })],
    });
    // PreSignUp / PostConfirmation の呼び出し許可（関数のあるスタックで付ける）
    for (const k of ['authPresignup', 'authPostconfirmation'] as const) {
      new lambda.CfnPermission(this, `InvokeFromPool-${k}`, { action: 'lambda:InvokeFunction', functionName: fns[k].fn.functionName, principal: 'cognito-idp.amazonaws.com', sourceArn: props.userPoolArn });
    }
    this.identityFn = fns.apiIdentity.fn;
    this.adminFn = fns.apiAdmin.fn;
    this.cmsFn = fns.apiCms.fn;
    // 招待の取り消し（cms-main の INVITE# の変更）→ stream-invite。Streams は表全体の記録を読める権限になる（キーでの絞りは IAM で不可。filter は境界ではない）
    const si = fns.streamInvite.role;
    si.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:DescribeStream', 'dynamodb:GetRecords', 'dynamodb:GetShardIterator'], resources: [props.mainStreamArn] }));
    si.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:ListStreams'], resources: [`arn:aws:dynamodb:${this.region}:${this.account}:table/${pfx(env)}-cms-*/stream/*`] }));
    si.addToPolicy(new iam.PolicyStatement({ actions: ['kms:Decrypt'], resources: [props.keyArn], conditions: { StringEquals: { 'kms:ViaService': `dynamodb.${this.region}.amazonaws.com` } } }));
    const inviteDlq = new sqs.Queue(this, 'InviteStreamDlq', { queueName: `${pfx(env)}-invite-stream-dlq`, enforceSSL: true, retentionPeriod: Duration.days(14), removalPolicy: env === 'prod' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY });
    new cloudwatch.Alarm(this, 'InviteStreamDlqAlarm', {
      alarmName: `${pfx(env)}-invite-stream-dlq-not-empty`,
      metric: inviteDlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5) }),
      threshold: 1, evaluationPeriods: 1, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    }).addAlarmAction(new cwActions.SnsAction(props.alertTopic));
    const inviteMap = new lambda.EventSourceMapping(this, 'InviteStream', {
      target: fns.streamInvite.fn,
      eventSourceArn: props.mainStreamArn,
      startingPosition: lambda.StartingPosition.LATEST,
      batchSize: 10,
      maxBatchingWindow: Duration.seconds(0),
      retryAttempts: 3,
      bisectBatchOnError: true,
      onFailure: new sources.SqsDlq(inviteDlq),
      filters: [lambda.FilterCriteria.filter({ dynamodb: { Keys: { PK: { S: lambda.FilterRule.beginsWith('INVITE#') } } } })],
    });
    inviteMap.node.addDependency(si);

    // ---- 移行専用の書き込みロール（U6。計画 §13 #14）: Identity Center の人だけ・T_switch まで・追記専用表は Put 系のみ
    new iam.CfnRole(this, 'MigrationRole', {
      roleName: migrationRoleName(env),
      description: 'afro-cms U6 migration writer. Assumable by Identity Center role only, until T_switch. Append-only tables: Put/BatchWrite (Put) only.',
      maxSessionDuration: 3600,
      assumeRolePolicyDocument: migrationTrust(env),
      policies: [{ policyName: 'migration', policyDocument: { Version: '2012-10-17', Statement: migrationStatements(env, props.keyArn) } }],
    });

    // ---- 射影 Lambda（cms-main の Streams → PROJ#・USER# の写し）。自前のロール（仲介役を通さない）。コードは後（backend projection.ts）・Streams の結びは未作成
    const proj = appFn(this, 'Projection', { env, key: 'projection', src: 'placeholder', alarmTopic: props.alertTopic });
    proj.role.addToPolicy(new iam.PolicyStatement({
      actions: ['dynamodb:PutItem', 'dynamodb:DeleteItem'],
      resources: [`arn:aws:dynamodb:${this.region}:${this.account}:table/${tableName(env, 'main')}`, `arn:aws:dynamodb:${this.region}:${this.account}:table/${tableName(env, 'main')}/index/*`],
      conditions: projectionStatements(env, props.keyArn)[0].Condition as Record<string, unknown>,
    }));
    proj.role.addToPolicy(iam.PolicyStatement.fromJson(projectionStatements(env, props.keyArn)[1]));
    proj.role.addToPolicy(iam.PolicyStatement.fromJson(projectionStatements(env, props.keyArn)[2]));

    // ---- 非常用（break-glass）ロール: Identity Center の人だけ・1 時間。使うと警報（引き受け＋そのロールでの全操作。計画 §10 監査）
    const bgName = breakGlassRoleName(env);
    new iam.CfnRole(this, 'BreakGlassRole', {
      roleName: bgName,
      description: 'afro-cms emergency (break-glass) role. Assumable by Identity Center role only, 1h. Any use alerts. Append-only tables read-only.',
      maxSessionDuration: 3600,
      assumeRolePolicyDocument: breakGlassTrust(env),
      policies: [{ policyName: 'break-glass', policyDocument: { Version: '2012-10-17', Statement: breakGlassStatements(env, props.keyArn) } }],
    });
    const bgArn = roleArn(env, bgName);
    const p = pfx(env);
    new events.Rule(this, 'BreakGlassAssumed', {
      ruleName: `${p}-break-glass-assumed`,
      description: 'break-glass role AssumeRole (management event, this region)',
      eventPattern: { source: ['aws.sts'], detailType: ['AWS API Call via CloudTrail'], detail: { eventSource: ['sts.amazonaws.com'], eventName: ['AssumeRole'], requestParameters: { roleArn: [bgArn] } } },
      targets: [new targets.SnsTopic(props.alertTopic)],
    });
    new events.Rule(this, 'BreakGlassUsed', {
      ruleName: `${p}-break-glass-used`,
      description: 'any API call made with the break-glass role session (management events, this region)',
      eventPattern: { detailType: ['AWS API Call via CloudTrail'], detail: { userIdentity: { sessionContext: { sessionIssuer: { arn: [bgArn] } } } } },
      targets: [new targets.SnsTopic(props.alertTopic)],
    });
  }
}
