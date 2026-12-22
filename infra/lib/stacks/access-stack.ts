import { Duration, Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as sns from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import { appFn } from '../constructs/fn.ts';
import {
  GLOBAL_ASSUMERS, breakGlassRoleName, fnRoleArn, globalRoleName, migrationRoleName, pfx, roleArn, tableName, tenantRoleName,
} from '../names.ts';
import type { AppEnv } from '../names.ts';
import { TENANT_TRUST_CONDITIONS, breakGlassStatements, breakGlassTrust, globalStatements, projectionStatements, migrationStatements, migrationTrust, tenantStatements } from '../policies/data-access.ts';

export interface AccessStackProps extends StackProps {
  appEnv: AppEnv;
  keyArn: string;
  alertTopic: sns.ITopic;
}

const doc = (stmts: Record<string, unknown>[]) => iam.PolicyDocument.fromJson({ Version: '2012-10-17', Statement: stmts });

/**
 * U1 権限: STS 仲介 Lambda（sts-broker）・会社用ロール（tenant-data）・全社共通ロール（global-data）・移行専用ロール（U6）。
 * 会社用の実行ロール（API の Lambda）は cms-main と S3 t/ へのデータ操作を持たない。データは仲介役が渡す一時権限だけで触る（計画 §10）。
 */
export class AccessStack extends Stack {
  constructor(scope: Construct, id: string, props: AccessStackProps) {
    super(scope, id, props);
    const env = props.appEnv;

    // ---- 仲介 Lambda: 会社用ロールだけを引き受けられる。全社共通ロールは引き受けられない
    const broker = appFn(this, 'Broker', { env, key: 'stsBroker', src: 'placeholder', alarmTopic: props.alertTopic });
    broker.role.addToPolicy(new iam.PolicyStatement({
      actions: ['sts:AssumeRole', 'sts:TagSession'],
      resources: [roleArn(env, tenantRoleName(env))],
    }));

    // ---- 会社用ロール（REQ-AWS-305）: 信頼は仲介役のロールだけ＋セッションタグの形の条件
    new iam.Role(this, 'TenantRole', {
      roleName: tenantRoleName(env),
      description: 'afro-cms per-request tenant role. Trust: sts-broker only, with session tag org (format-checked). Data access only via LeadingKeys hard form.',
      maxSessionDuration: Duration.hours(1),
      assumedBy: new iam.PrincipalWithConditions(new iam.ArnPrincipal(fnRoleArn(env, 'stsBroker')).withSessionTags(), TENANT_TRUST_CONDITIONS),
      inlinePolicies: { data: doc(tenantStatements(env, props.keyArn)) },
    }).node.addDependency(broker.role);

    // ---- 全社共通ロール: 信頼は一覧（GLOBAL_ASSUMERS）の Lambda の実行ロールだけ
    const assumers = GLOBAL_ASSUMERS.map((k) => {
      const f = appFn(this, `Fn-${k}`, { env, key: k, src: 'placeholder', alarmTopic: props.alertTopic });
      return f;
    });
    const globalRole = new iam.Role(this, 'GlobalRole', {
      roleName: globalRoleName(env),
      description: 'afro-cms global (cross-tenant) items role. Trust: listed API Lambdas only. Cannot read T# (tenant) keys.',
      maxSessionDuration: Duration.hours(1),
      assumedBy: new iam.CompositePrincipal(...assumers.map((a) => new iam.ArnPrincipal(a.role.roleArn))),
      inlinePolicies: { data: doc(globalStatements(env, props.keyArn)) },
    });
    for (const a of assumers) a.role.addToPolicy(new iam.PolicyStatement({ actions: ['sts:AssumeRole'], resources: [roleArn(env, globalRoleName(env))] }));
    void globalRole;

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
