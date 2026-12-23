import { Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as sources from 'aws-cdk-lib/aws-lambda-event-sources';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as sns from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import { appFn } from '../constructs/fn.ts';
import {
  GLOBAL_ASSUMERS, TENANT_BROKER_INVOKERS, authCounterTableName, breakGlassRoleName, fnName, fnRoleArn, globalRoleName, migrationRoleName, pfx, roleArn, tableArn, tableName, tenantRoleName,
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
}

const doc = (stmts: Record<string, unknown>[]) => iam.PolicyDocument.fromJson({ Version: '2012-10-17', Statement: stmts });

/**
 * U1 権限: STS 仲介 Lambda（sts-broker）・会社用ロール（tenant-data）・全社共通ロール（global-data）・移行専用ロール（U6）。
 * 会社用の実行ロール（API の Lambda）は cms-main と S3 t/ へのデータ操作を持たない。データは仲介役が渡す一時権限だけで触る（計画 §10）。
 */
export class AccessStack extends Stack {
  readonly identityFn: lambda.IFunction;
  readonly adminFn: lambda.IFunction;

  constructor(scope: Construct, id: string, props: AccessStackProps) {
    super(scope, id, props);
    const env = props.appEnv;

    // ---- 仲介 Lambda（2 本。U3a）。呼び出し元の素性を入力から受け取らないため権限ごとに分け、呼べる関数は Lambda の資源ポリシーで固定する
    const brokerTenant = appFn(this, 'BrokerTenant', {
      env, key: 'stsBrokerTenant', src: 'sts-broker-tenant', alarmTopic: props.alertTopic,
      environment: { TENANT_ROLE_ARN: roleArn(env, tenantRoleName(env)) },
    });
    brokerTenant.role.addToPolicy(new iam.PolicyStatement({
      actions: ['sts:AssumeRole', 'sts:TagSession'],
      resources: [roleArn(env, tenantRoleName(env))],
    }));
    const brokerGlobal = appFn(this, 'BrokerGlobal', {
      env, key: 'stsBrokerGlobal', src: 'sts-broker-global', alarmTopic: props.alertTopic,
      environment: { GLOBAL_ROLE_ARN: roleArn(env, globalRoleName(env)) },
    });
    brokerGlobal.role.addToPolicy(new iam.PolicyStatement({ actions: ['sts:AssumeRole'], resources: [roleArn(env, globalRoleName(env))] }));

    // ---- 会社用ロール（REQ-AWS-305）: 信頼は会社用の仲介役のロールだけ＋セッションタグの形の条件
    new iam.Role(this, 'TenantRole', {
      roleName: tenantRoleName(env),
      description: 'afro-cms per-request tenant role. Trust: sts-broker-tenant only, with session tag org (format-checked). Data access only via LeadingKeys hard form.',
      maxSessionDuration: Duration.hours(1),
      assumedBy: new iam.PrincipalWithConditions(new iam.ArnPrincipal(fnRoleArn(env, 'stsBrokerTenant')).withSessionTags(), TENANT_TRUST_CONDITIONS),
      inlinePolicies: { data: doc(tenantStatements(env, props.keyArn)) },
    }).node.addDependency(brokerTenant.role);

    // ---- API の Lambda（GLOBAL_ASSUMERS＝api-identity・api-admin。backend の成果物）。資格情報は仲介役の Lambda を呼んで受け取る（STS を直接は呼ばない）
    const apiEnv = {
      USER_POOL_ID: props.userPoolId,
      COUNTER_TABLE: authCounterTableName(env),
      STS_BROKER_TENANT_FN: fnName(env, 'stsBrokerTenant'),
      STS_BROKER_GLOBAL_FN: fnName(env, 'stsBrokerGlobal'),
    };
    const assumers = GLOBAL_ASSUMERS.map((k) => ({
      k,
      f: appFn(this, `Fn-${k}`, { env, key: k, src: 'placeholder', dist: k === 'apiIdentity' ? 'api-identity' : 'api-admin', environment: apiEnv, timeout: Duration.seconds(15), alarmTopic: props.alertTopic }),
    }));
    // ---- 全社共通ロール: 信頼は全社共通の仲介役のロールだけ（API の Lambda は直接引き受けない）
    new iam.Role(this, 'GlobalRole', {
      roleName: globalRoleName(env),
      description: 'afro-cms global (cross-tenant) items role. Trust: sts-broker-global only. Cannot read T# (tenant) keys.',
      maxSessionDuration: Duration.hours(1),
      assumedBy: new iam.ArnPrincipal(brokerGlobal.role.roleArn),
      inlinePolicies: { data: doc(globalStatements(env, props.keyArn)) },
    });
    // 呼べる相手を Lambda の資源ポリシーで固定（呼び出し元の素性は入力ではなく IAM が決める）
    const roleOf = (k: FnKey) => assumers.find((a) => a.k === k)!.f.role;
    for (const a of assumers) brokerGlobal.fn.addPermission(`InvokeBrokerGlobal-${a.k}`, { principal: a.f.role, action: 'lambda:InvokeFunction' });
    for (const k of TENANT_BROKER_INVOKERS) brokerTenant.fn.addPermission(`InvokeBrokerTenant-${k}`, { principal: roleOf(k), action: 'lambda:InvokeFunction' });

    // 認証の回数の表（名前から組み立てる。認証スタックに依存しない）。api-identity は自分の確認、api-admin は解除で使う（GetItem/UpdateItem のみ）
    const counterArn = tableArn(env, authCounterTableName(env));
    for (const a of assumers) a.f.role.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:GetItem', 'dynamodb:UpdateItem'], resources: [counterArn] }));
    // Cognito の権限は別の IAM Policy（トリガー登録との循環を避ける）
    const identity = assumers.find((a) => a.k === 'apiIdentity')!.f;
    this.identityFn = identity.fn;
    this.adminFn = assumers.find((a) => a.k === 'apiAdmin')!.f.fn;
    new iam.Policy(this, 'IdentityPoolAccess', {
      policyName: `${pfx(env)}-fn-api-identity-pool`,
      roles: [identity.role],
      statements: [new iam.PolicyStatement({ actions: ['cognito-idp:AdminGetUser', 'cognito-idp:AdminDeleteUser'], resources: [props.userPoolArn] })],
    });
    // PreSignUp / PostConfirmation（招待の確認・claimInvite）。呼び出し許可はここ（関数のあるスタック）で付ける
    new lambda.CfnPermission(this, 'InvokeIdentityFromPool', {
      action: 'lambda:InvokeFunction', functionName: identity.fn.functionName, principal: 'cognito-idp.amazonaws.com', sourceArn: props.userPoolArn,
    });
    // 招待の取り消し（cms-main の INVITE# の変更）→ api-identity。Streams は表全体の記録を読める権限になる（キーでの絞りは IAM で不可。絞りは filter のみ＝境界ではない）
    identity.role.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:DescribeStream', 'dynamodb:GetRecords', 'dynamodb:GetShardIterator'], resources: [props.mainStreamArn] }));
    identity.role.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:ListStreams'], resources: [`arn:aws:dynamodb:${this.region}:${this.account}:table/${pfx(env)}-cms-*/stream/*`] }));
    identity.role.addToPolicy(new iam.PolicyStatement({ actions: ['kms:Decrypt'], resources: [props.keyArn], conditions: { StringEquals: { 'kms:ViaService': `dynamodb.${this.region}.amazonaws.com` } } }));
    const inviteDlq = new sqs.Queue(this, 'InviteStreamDlq', { queueName: `${pfx(env)}-invite-stream-dlq`, enforceSSL: true, retentionPeriod: Duration.days(14), removalPolicy: env === 'prod' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY });
    new cloudwatch.Alarm(this, 'InviteStreamDlqAlarm', {
      alarmName: `${pfx(env)}-invite-stream-dlq-not-empty`,
      metric: inviteDlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5) }),
      threshold: 1, evaluationPeriods: 1, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    }).addAlarmAction(new cwActions.SnsAction(props.alertTopic));
    const inviteMap = new lambda.EventSourceMapping(this, 'InviteStream', {
      target: identity.fn,
      eventSourceArn: props.mainStreamArn,
      startingPosition: lambda.StartingPosition.LATEST,
      batchSize: 10,
      maxBatchingWindow: Duration.seconds(0),
      retryAttempts: 3,
      bisectBatchOnError: true,
      onFailure: new sources.SqsDlq(inviteDlq),
      filters: [lambda.FilterCriteria.filter({ dynamodb: { Keys: { PK: { S: lambda.FilterRule.beginsWith('INVITE#') } } } })],
    });
    inviteMap.node.addDependency(identity.role);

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
