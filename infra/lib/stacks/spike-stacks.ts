// U1b 試作 5 本（stg のみ・使い捨て・合成データのみ）。計画 PLAN_U1 §8。スタック名は afrocms-stg-*（S10 L-5）。
import { CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as appsync from 'aws-cdk-lib/aws-appsync';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as sources from 'aws-cdk-lib/aws-lambda-event-sources';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as subs from 'aws-cdk-lib/aws-sns-subscriptions';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import type { Construct } from 'constructs';
import { ACCOUNTS } from './../config.ts';

const ACC = ACCOUNTS.stg;
const S = (n: string) => ({ name: n, type: dynamodb.AttributeType.STRING });
const PK_SK = { partitionKey: S('PK'), sortKey: S('SK') };
const tableDefaults = { billingMode: dynamodb.BillingMode.PAY_PER_REQUEST, removalPolicy: RemovalPolicy.DESTROY };
const srcDir = (n: string) => new URL(`../../spikes-src/${n}/`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const lg = (scope: Construct, id: string) => new logs.LogGroup(scope, id, { retention: logs.RetentionDays.ONE_DAY, removalPolicy: RemovalPolicy.DESTROY });

/** S1（S11）: 複数表のトランザクション（A-03）。 */
export class Spike1Txn extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);
    const mk = (cid: string, name: string) =>
      new dynamodb.Table(this, cid, { tableName: name, ...PK_SK, ...tableDefaults, stream: dynamodb.StreamViewType.NEW_AND_OLD_IMAGES });
    const tables = [mk('Main', 'afrocms-stg-spk1-main'), mk('Audit', 'afrocms-stg-spk1-audit'), mk('FormsA', 'afrocms-stg-spk1-forms-orgA')];
    for (const org of ['A', 'B']) {
      new iam.Role(this, `Org${org}`, {
        roleName: `afrocms-stg-spk1-org${org}`,
        assumedBy: new iam.AccountPrincipal(ACC),
        inlinePolicies: {
          p: new iam.PolicyDocument({
            statements: [
              new iam.PolicyStatement({
                actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:ConditionCheckItem'],
                resources: tables.map((t) => t.tableArn),
                conditions: { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': [`T#org-${org.toLowerCase()}#*`] } },
              }),
            ],
          }),
        },
      });
    }
  }
}

/** S2（S12）: LeadingKeys＋セッションタグ（GSI・Scan）（AC-COM-11）。 */
export class Spike2LeadingKeys extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);
    const table = new dynamodb.Table(this, 'Data', { tableName: 'afrocms-stg-spk2-data', ...PK_SK, ...tableDefaults, stream: dynamodb.StreamViewType.NEW_IMAGE });
    table.addGlobalSecondaryIndex({ indexName: 'gsi-org', partitionKey: S('gpk'), sortKey: S('gsk') });
    table.addGlobalSecondaryIndex({ indexName: 'gsi-shared', partitionKey: S('spk'), sortKey: S('ssk') });
    const bucket = new s3.Bucket(this, 'Files', {
      bucketName: `afrocms-stg-spk2-${ACC}-apne1`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });
    const tag = '${aws:PrincipalTag/org}';
    const tableRes = [table.tableArn, `${table.tableArn}/index/*`];
    const s3Stmts = [
      new iam.PolicyStatement({ actions: ['s3:GetObject', 's3:PutObject'], resources: [`${bucket.bucketArn}/t/${tag}/*`] }),
      new iam.PolicyStatement({ actions: ['s3:ListBucket'], resources: [bucket.bucketArn], conditions: { StringLike: { 's3:prefix': [`t/${tag}/*`] } } }),
    ];
    // 仲介役（broker）だけがテナント用ロールを引き受けられる。組織タグは「org-」＋1 文字以上の形式のみ・タグキーは org のみ。
    // 論理の循環を避けるため、broker のポリシーは名前パターンで参照する。
    const broker = new iam.Role(this, 'Broker', { roleName: 'afrocms-stg-spk2-broker', assumedBy: new iam.AccountPrincipal(ACC) });
    broker.addToPolicy(new iam.PolicyStatement({ actions: ['sts:AssumeRole', 'sts:TagSession'], resources: [`arn:aws:iam::${ACC}:role/afrocms-stg-spk2-tenant-*`] }));
    const mkTenant = (cid: string, name: string, stmts: iam.PolicyStatement[]) =>
      new iam.Role(this, cid, {
        roleName: name,
        assumedBy: new iam.PrincipalWithConditions(new iam.ArnPrincipal(`arn:aws:iam::${ACC}:role/afrocms-stg-spk2-broker`).withSessionTags(), {
          StringLike: { 'aws:RequestTag/org': 'org-?*' },
          'ForAllValues:StringEquals': { 'aws:TagKeys': ['org'] },
          Null: { 'aws:RequestTag/org': 'false' },
        }),
        inlinePolicies: { p: new iam.PolicyDocument({ statements: stmts }) },
      });
    const lk = { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': [`T#${tag}#*`] } };
    // hard: キーの存在を必須（Null）＋ Scan・PartiQL は明示 Deny
    mkTenant('TenantHard', 'afrocms-stg-spk2-tenant-hard', [
      new iam.PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:BatchGetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:ConditionCheckItem'],
        resources: tableRes,
        conditions: { ...lk, Null: { 'dynamodb:LeadingKeys': 'false' } },
      }),
      new iam.PolicyStatement({
        effect: iam.Effect.DENY,
        actions: ['dynamodb:Scan', 'dynamodb:PartiQLSelect', 'dynamodb:PartiQLInsert', 'dynamodb:PartiQLUpdate', 'dynamodb:PartiQLDelete', 'dynamodb:GetRecords', 'dynamodb:GetShardIterator', 'dynamodb:DescribeStream'],
        resources: ['*'],
      }),
      ...s3Stmts,
    ]);
    // naive: ForAllValues のみ（Scan も許可リストに入れた形＝落とし穴の確認用）
    mkTenant('TenantNaive', 'afrocms-stg-spk2-tenant-naive', [
      new iam.PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:BatchGetItem', 'dynamodb:Scan', 'dynamodb:PartiQLSelect'],
        resources: tableRes,
        conditions: lk,
      }),
      ...s3Stmts,
    ]);
    new CfnOutput(this, 'Bucket', { value: bucket.bucketName });
  }
}

/** S3（S13）: AppSync Events の購読の認可と取り消し（PERM-04・AC-COM-10）。 */
export class Spike3Events extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);
    const perm = new dynamodb.Table(this, 'Perm', { tableName: 'afrocms-stg-spk3-perm', partitionKey: S('PK'), ...tableDefaults });
    const fn = new lambda.Function(this, 'AuthFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'index.handler',
      code: lambda.Code.fromAsset(srcDir('s3')),
      environment: { PERM_TABLE: perm.tableName },
      timeout: Duration.seconds(5),
      logGroup: lg(this, 'AuthLg'),
    });
    perm.grantReadData(fn);
    const lambdaAuth = { authType: 'AWS_LAMBDA' };
    const api = new appsync.CfnApi(this, 'Api', {
      name: 'afrocms-stg-spk3-events',
      eventConfig: {
        authProviders: [
          { authType: 'AWS_LAMBDA', lambdaAuthorizerConfig: { authorizerUri: fn.functionArn, authorizerResultTtlInSeconds: 300, identityValidationExpression: '^tok-[a-z0-9]+$' } },
          { authType: 'AWS_IAM' },
        ],
        connectionAuthModes: [lambdaAuth],
        defaultPublishAuthModes: [{ authType: 'AWS_IAM' }],
        defaultSubscribeAuthModes: [lambdaAuth],
      },
    });
    new lambda.CfnPermission(this, 'AuthInvoke', { action: 'lambda:InvokeFunction', functionName: fn.functionName, principal: 'appsync.amazonaws.com', sourceAccount: this.account });
    for (const ns of ['internal', 'customer', 'user']) {
      new appsync.CfnChannelNamespace(this, `Ns-${ns}`, {
        apiId: api.attrApiId,
        name: ns,
        publishAuthModes: [{ authType: 'AWS_IAM' }],
        subscribeAuthModes: [lambdaAuth],
      });
    }
    new CfnOutput(this, 'ApiId', { value: api.attrApiId });
    new CfnOutput(this, 'DnsHttp', { value: api.attrDnsHttp });
    new CfnOutput(this, 'DnsRealtime', { value: api.attrDnsRealtime });
    new CfnOutput(this, 'PermTable', { value: perm.tableName });
    new CfnOutput(this, 'AuthFnName', { value: fn.functionName });
  }
}

/** S4（S14）: Cognito の MFA（利用者ごと）とロック（AC-F01-04・AC-F01-06）。SMS・Plus は使わない。 */
export class Spike4Cognito extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);
    const fn = new lambda.Function(this, 'PreTokenFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'index.handler',
      code: lambda.Code.fromAsset(srcDir('s4')),
      timeout: Duration.seconds(5),
      logGroup: lg(this, 'PreTokenLg'),
    });
    fn.addToRolePolicy(new iam.PolicyStatement({ actions: ['cognito-idp:AdminGetUser'], resources: [`arn:aws:cognito-idp:${this.region}:${this.account}:userpool/*`] }));
    const pool = new cognito.UserPool(this, 'Pool', {
      userPoolName: 'afrocms-stg-spk4-pool',
      featurePlan: cognito.FeaturePlan.ESSENTIALS,
      selfSignUpEnabled: false,
      signInAliases: { username: true },
      mfa: cognito.Mfa.OPTIONAL,
      mfaSecondFactor: { otp: true, sms: false },
      accountRecovery: cognito.AccountRecovery.NONE,
      removalPolicy: RemovalPolicy.DESTROY,
      deletionProtection: false,
    });
    pool.addTrigger(cognito.UserPoolOperation.PRE_TOKEN_GENERATION_CONFIG, fn, cognito.LambdaVersion.V2_0);
    const client = pool.addClient('Client', {
      userPoolClientName: 'afrocms-stg-spk4-client',
      generateSecret: false,
      preventUserExistenceErrors: true,
      authFlows: { userSrp: true, userPassword: true }, // userPassword は試験の簡略化のみ（本番は SRP）
    });
    new CfnOutput(this, 'PoolId', { value: pool.userPoolId });
    new CfnOutput(this, 'ClientId', { value: client.userPoolClientId });
  }
}

/** S5（S15）: 追記専用表の上書き防止（AC-F27-01・BR-09）。数時間だけ立てる。 */
export class Spike5AppendOnly extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);
    const table = new dynamodb.Table(this, 'Log', {
      tableName: 'afrocms-stg-spk5-log',
      ...PK_SK,
      ...tableDefaults,
      timeToLiveAttribute: 'ttl',
      stream: dynamodb.StreamViewType.NEW_AND_OLD_IMAGES,
    });
    const denyMut = new iam.PolicyStatement({ effect: iam.Effect.DENY, actions: ['dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:BatchWriteItem'], resources: [table.tableArn] });
    const allowRw = () => new iam.PolicyStatement({ actions: ['dynamodb:PutItem', 'dynamodb:GetItem', 'dynamodb:Query'], resources: [table.tableArn] });
    // BatchWriteItem 自体の拒否は Put の一括も止めてしまうため、Delete だけを止める形（DeleteItem が BatchWrite の Delete 要求にも効くか）を測る
    const denyDelOnly = new iam.PolicyStatement({ effect: iam.Effect.DENY, actions: ['dynamodb:UpdateItem', 'dynamodb:DeleteItem'], resources: [table.tableArn] });
    // app2: BatchWriteItem 自体を拒否した形（app の DeleteItem 拒否が BatchWrite の Delete に効かないことの対策案）
    new iam.Role(this, 'App', {
      roleName: 'afrocms-stg-spk5-app',
      assumedBy: new iam.AccountPrincipal(ACC),
      inlinePolicies: { p: new iam.PolicyDocument({ statements: [allowRw(), new iam.PolicyStatement({ actions: ['dynamodb:BatchWriteItem'], resources: [table.tableArn] }), denyDelOnly] }) },
    });
    new iam.Role(this, 'App2', {
      roleName: 'afrocms-stg-spk5-app2',
      assumedBy: new iam.AccountPrincipal(ACC),
      inlinePolicies: { p: new iam.PolicyDocument({ statements: [allowRw(), denyMut] }) },
    });
    const writer = new lambda.Function(this, 'WriterFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'writer.handler',
      code: lambda.Code.fromAsset(srcDir('s5')),
      environment: { TABLE: table.tableName },
      timeout: Duration.seconds(5),
      logGroup: lg(this, 'WriterLg'),
    });
    writer.addToRolePolicy(allowRw());
    writer.addToRolePolicy(denyDelOnly);
    const detect = new lambda.Function(this, 'DetectFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'index.handler',
      code: lambda.Code.fromAsset(srcDir('s5')),
      timeout: Duration.seconds(10),
      logGroup: lg(this, 'DetectLg'),
    });
    detect.addToRolePolicy(new iam.PolicyStatement({ actions: ['cloudwatch:PutMetricData'], resources: ['*'], conditions: { StringEquals: { 'cloudwatch:namespace': 'AfroCmsSpike5' } } }));
    detect.addEventSource(
      new sources.DynamoEventSource(table, {
        startingPosition: lambda.StartingPosition.LATEST,
        batchSize: 10,
        maxBatchingWindow: Duration.seconds(0),
        retryAttempts: 2,
        filters: [lambda.FilterCriteria.filter({ eventName: lambda.FilterRule.or('MODIFY', 'REMOVE') })],
      }),
    );
    const topic = new sns.Topic(this, 'Topic', { topicName: 'afrocms-stg-spk5-alarm', enforceSSL: true });
    topic.addToResourcePolicy(new iam.PolicyStatement({ principals: [new iam.ServicePrincipal('cloudwatch.amazonaws.com')], actions: ['sns:Publish'], resources: [topic.topicArn], conditions: { StringEquals: { 'aws:SourceAccount': this.account } } }));
    const q = new sqs.Queue(this, 'Sink', { queueName: 'afrocms-stg-spk5-sink', enforceSSL: true, removalPolicy: RemovalPolicy.DESTROY });
    topic.addSubscription(new subs.SqsSubscription(q)); // メールは使わない（確認待ちと送信を避け、到着は SQS で測る）
    const alarm = new cloudwatch.Alarm(this, 'Alarm', {
      alarmName: 'afrocms-stg-spk5-append-only-violation',
      metric: new cloudwatch.Metric({ namespace: 'AfroCmsSpike5', metricName: 'AppendOnlyViolation', statistic: 'Sum', period: Duration.minutes(1) }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    alarm.addAlarmAction(new cwActions.SnsAction(topic));
    new CfnOutput(this, 'Table', { value: table.tableName });
    new CfnOutput(this, 'WriterFnName', { value: writer.functionName });
    new CfnOutput(this, 'SinkUrl', { value: q.queueUrl });
  }
}

/** S6（U1c）: Cognito CUSTOM_AUTH（SRP_A 起点）＋自前の連続失敗カウンタ（REQ-AWS-205, D-35/D-36）。SMS・Plus は使わない。 */
export class Spike6CustomAuth extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);
    const table = new dynamodb.Table(this, 'Counter', {
      tableName: 'afrocms-stg-spk6-counter',
      partitionKey: S('PK'),
      ...tableDefaults,
      timeToLiveAttribute: 'ttl',
    });
    const fn = new lambda.Function(this, 'AuthFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'index.handler',
      code: lambda.Code.fromAsset(srcDir('s6')),
      environment: { TABLE: table.tableName, LOCK_SECONDS: '60' },
      timeout: Duration.seconds(10),
      logGroup: lg(this, 'AuthLg'),
    });
    table.grantReadWriteData(fn);
    // プール ARN を直接参照すると トリガー登録と循環するため userpool/* （同アカウント・同リージョン）
    fn.addToRolePolicy(new iam.PolicyStatement({ actions: ['cognito-idp:AdminUserGlobalSignOut', 'cognito-idp:AdminInitiateAuth', 'cognito-idp:AdminRespondToAuthChallenge'], resources: [`arn:aws:cognito-idp:${this.region}:${this.account}:userpool/*`] }));
    const pool = new cognito.UserPool(this, 'Pool', {
      userPoolName: 'afrocms-stg-spk6-pool',
      featurePlan: cognito.FeaturePlan.ESSENTIALS,
      selfSignUpEnabled: false,
      signInAliases: { username: true },
      signInCaseSensitive: false,
      mfa: cognito.Mfa.OPTIONAL,
      mfaSecondFactor: { otp: true, sms: false },
      accountRecovery: cognito.AccountRecovery.NONE,
      removalPolicy: RemovalPolicy.DESTROY,
      deletionProtection: false,
    });
    pool.addTrigger(cognito.UserPoolOperation.DEFINE_AUTH_CHALLENGE, fn);
    pool.addTrigger(cognito.UserPoolOperation.CREATE_AUTH_CHALLENGE, fn);
    pool.addTrigger(cognito.UserPoolOperation.VERIFY_AUTH_CHALLENGE_RESPONSE, fn);
    const client = pool.addClient('Client', {
      userPoolClientName: 'afrocms-stg-spk6-client',
      generateSecret: false,
      preventUserExistenceErrors: true,
      authFlows: { custom: true }, // CDK は ALLOW_REFRESH_TOKEN_AUTH を常に付ける。SRP/パスワード直送は許可しない
    });
    // 設計 B 用: サーバー（トリガー Lambda）だけが AdminInitiateAuth で使う内部クライアント。利用者の画面は使わない（IAM 署名が要る）
    const adminClient = pool.addClient('AdminClient', {
      userPoolClientName: 'afrocms-stg-spk6-adminclient',
      generateSecret: false,
      preventUserExistenceErrors: true,
      authFlows: { adminUserPassword: true },
    });
    new CfnOutput(this, 'PoolId', { value: pool.userPoolId });
    new CfnOutput(this, 'ClientId', { value: client.userPoolClientId });
    new CfnOutput(this, 'AdminClientId', { value: adminClient.userPoolClientId });
    new CfnOutput(this, 'TableName', { value: table.tableName });
    new CfnOutput(this, 'FnName', { value: fn.functionName });
  }
}
