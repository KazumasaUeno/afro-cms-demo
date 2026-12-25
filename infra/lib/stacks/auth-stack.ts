import { CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as wafv2 from 'aws-cdk-lib/aws-wafv2';
import type { Construct } from 'constructs';
import { appFn } from '../constructs/fn.ts';
import { ACCESS_TOKEN_MINUTES, AUTH_FLOOR_MS, AUTH_RATE_LIMIT_PER_5MIN, REFRESH_TOKEN_DAYS, authCounterTableName, fnArn, pfx } from '../names.ts';
import type { AppEnv } from '../names.ts';

export interface AuthStackProps extends StackProps {
  appEnv: AppEnv;
  alertTopic: sns.ITopic;
  /** backend の MAIL_FROM（SES で確認済みの送信元。環境変数で渡す） */
  mailFrom: string;
}

export const WAF_RATE_RULE = 'AuthIpRateLimit';
export const WAF_ALLOWLIST_RULE = 'AuthTargetAllowlist';
/** 本人のトークンで許す Cognito の操作だけ（DeleteUser・UpdateUserAttributes・ChangePassword 等は WAF で拒否。レビュー #2）。 */
export const ALLOWED_TARGETS = ['InitiateAuth', 'RespondToAuthChallenge', 'RevokeToken', 'GetUser', 'AssociateSoftwareToken', 'VerifySoftwareToken', 'SetUserMFAPreference', 'GlobalSignOut', 'SignUp', 'ConfirmSignUp', 'ResendConfirmationCode'];
/** 利用者が自分で書ける属性（空リスト＝全属性になるため必ず明示）。名前だけ。権限は sub 基準（属性を認可に使わない）。 */
const WRITABLE = new cognito.ClientAttributes().withStandardAttributes({ fullname: true });

/**
 * U1 認証: Cognito（案 B の CUSTOM_AUTH）・トリガーの結び（スタブ。ロジックは U3a）・ユーザープールに付ける地域の WAF（COUNT で始める）。
 * REQ-AWS-205 (a)〜(f)。トリガーの Cognito 権限は別の IAM Policy に分けて循環を避ける。
 */
export class AuthStack extends Stack {
  readonly pool: cognito.UserPool;
  readonly appClient: cognito.UserPoolClient;

  constructor(scope: Construct, id: string, props: AuthStackProps) {
    super(scope, id, props);
    const env = props.appEnv;
    const prodLike = env === 'prod';
    const p = pfx(env);
    const removal = prodLike ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;

    // ---- ログインの回数の表（案 B。キー = 名前のハッシュ。TTL で期限削除）。中身の設計は U3a。AWS 所有の鍵で暗号化（ハッシュのみ保存）
    const counter = new dynamodb.TableV2(this, 'Counter', {
      tableName: authCounterTableName(env),
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      billing: dynamodb.Billing.onDemand(),
      timeToLiveAttribute: 'ttl',
      removalPolicy: removal,
      deletionProtection: prodLike,
    });
    this.pool = new cognito.UserPool(this, 'Pool', {
      userPoolName: `${p}-pool`,
      featurePlan: cognito.FeaturePlan.ESSENTIALS, // Plus・SMS は使わない
      selfSignUpEnabled: true, // U3a: 招待からの自己登録。PreSignUp（api-identity）が招待を確認して通す（招待が無ければ拒否）。API の経路は WAF の許可表で SignUp 系だけ開く
      signInAliases: { username: true },
      signInCaseSensitive: false,
      keepOriginal: { email: true }, // メール変更は確認後に切替（確認までは元のメールを保つ）
      autoVerify: { email: true }, // 自己登録の確認コード（ConfirmSignUp）用
      mfa: cognito.Mfa.OPTIONAL, // 必須判定は API の前処理（mfa_enrolled。REQ-AWS-205 ①）
      mfaSecondFactor: { otp: true, sms: false },
      accountRecovery: cognito.AccountRecovery.NONE,
      passwordPolicy: { minLength: 12, requireLowercase: true, requireUppercase: true, requireDigits: true, requireSymbols: true, tempPasswordValidity: Duration.days(7) }, // [ASSUMPTION] 値は U3a で確定
      removalPolicy: removal,
      deletionProtection: prodLike,
    });
    // トリガーの結びは関数名から組み立てた ARN（関数は env に pool の ID を持つので、直接参照すると循環する）。呼び出し許可は別の CfnPermission（下）。
    //  PreSignUp / PostConfirmation は auth-presignup / auth-postconfirmation（AccessStack。招待の確認・claimInvite）。
    (this.pool.node.defaultChild as cognito.CfnUserPool).lambdaConfig = {
      defineAuthChallenge: fnArn(env, 'authDefine'),
      createAuthChallenge: fnArn(env, 'authCreate'),
      verifyAuthChallengeResponse: fnArn(env, 'authVerify'),
      preTokenGenerationConfig: { lambdaArn: fnArn(env, 'authPretoken'), lambdaVersion: 'V2_0' },
      preSignUp: fnArn(env, 'authPresignup'),
      postConfirmation: fnArn(env, 'authPostconfirmation'),
    };

    const tokens = { accessTokenValidity: Duration.minutes(ACCESS_TOKEN_MINUTES), idTokenValidity: Duration.minutes(ACCESS_TOKEN_MINUTES), refreshTokenValidity: Duration.days(REFRESH_TOKEN_DAYS) };
    // 画面のクライアント: CUSTOM_AUTH と更新トークンだけ（SRP・パスワード直送を許すと回数管理を飛ばせる。AC-AWS-205）
    const client = this.pool.addClient('AppClient', {
      userPoolClientName: `${p}-app`,
      generateSecret: false,
      authFlows: { custom: true }, // CDK が ALLOW_REFRESH_TOKEN_AUTH を常に足す
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      disableOAuth: true,
      writeAttributes: WRITABLE, // 明示の最小リスト（空だと全属性が書ける。レビュー #1）
      ...tokens,
    });
    this.appClient = client;
    // 登録専用クライアント: SignUp / ConfirmSignUp / ResendConfirmationCode だけに使う（SignUp は email を送る必要がある）。
    // email の書き込みはこのクライアントだけに限る（画面のクライアントに足すと、ログイン済みの本人が UpdateUserAttributes で
    // メールを変えられる。書き込み権限はトークンを発行したクライアントで判定されるため）。ログイン用のフローは持たない
    // （CDK が付ける ALLOW_REFRESH_TOKEN_AUTH だけ。トークンは発行されず、API の JWT audience は画面のクライアントのみ）。
    const signupClient = this.pool.addClient('SignupClient', {
      userPoolClientName: `${p}-signup`,
      generateSecret: false,
      authFlows: {},
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      disableOAuth: true,
      writeAttributes: new cognito.ClientAttributes().withStandardAttributes({ email: true, fullname: true }),
      ...tokens,
    });
    // 空の authFlows だと CDK は項目を出さず、Cognito の既定（SRP 等）が有効になるため、明示で更新トークンだけにする
    (signupClient.node.defaultChild as cognito.CfnUserPoolClient).explicitAuthFlows = ['ALLOW_REFRESH_TOKEN_AUTH'];
    // 内部クライアント: 確かめの Lambda が AdminInitiateAuth で使う（IAM の署名が要る。画面は使わない）
    const adminClient = this.pool.addClient('InternalClient', {
      userPoolClientName: `${p}-internal`,
      generateSecret: false,
      authFlows: { adminUserPassword: true },
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      disableOAuth: true,
      writeAttributes: WRITABLE,
      ...tokens,
    });

    // ---- 認証トリガー 4 本（同じ env を持つ。backend が cold start で必須とする。pool 側は名前の ARN で結ぶので循環しない）
    const trigEnv = { COUNTER_TABLE: counter.tableName, USER_POOL_ID: this.pool.userPoolId, INTERNAL_CLIENT_ID: adminClient.userPoolClientId, MAIL_FROM: props.mailFrom, FAILURE_FLOOR_MS: AUTH_FLOOR_MS };
    const t = { alarmTopic: props.alertTopic, timeout: Duration.seconds(10), environment: trigEnv };
    const define = appFn(this, 'Define', { env, key: 'authDefine', src: 'auth-define', dist: 'auth-define', handler: 'src/lambda/auth-define.handler', ...t });
    const create = appFn(this, 'Create', { env, key: 'authCreate', src: 'auth-create', dist: 'auth-create', handler: 'src/lambda/auth-create.handler', ...t });
    const pretoken = appFn(this, 'PreToken', { env, key: 'authPretoken', src: 'auth-pretoken', dist: 'auth-pretoken', handler: 'src/lambda/auth-pretoken.handler', ...t });
    const verify = appFn(this, 'Verify', { env, key: 'authVerify', src: 'auth-verify', dist: 'auth-verify', handler: 'src/lambda/auth-verify.handler', ...t });
    // 3 回目のロック（hard_locked）の警報。backend は console.log(JSON) = {"level":"info","msg":"verify done",...,"outcome":"hard_locked",...}。
    // Lambda の既定（テキスト）ログは行頭に時刻・ID が付き JSON として解析されないため、語の一致（"verify done" と "hard_locked" の両方）で数える。
    new logs.MetricFilter(this, 'HardLockedFilter', {
      logGroup: verify.logGroup,
      filterPattern: logs.FilterPattern.allTerms('verify done', 'hard_locked'),
      metricNamespace: 'AfroCms/Auth', metricName: `${p}-hard-locked`, metricValue: '1', defaultValue: 0,
    });
    new cloudwatch.Alarm(this, 'HardLockedAlarm', {
      alarmName: `${p}-auth-hard-locked`,
      metric: new cloudwatch.Metric({ namespace: 'AfroCms/Auth', metricName: `${p}-hard-locked`, statistic: 'Sum', period: Duration.minutes(5) }),
      threshold: 1, evaluationPeriods: 1, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    }).addAlarmAction(new cwActions.SnsAction(props.alertTopic));
    // 権限は関数ごとに最小（回数の表: define/create は読むだけ・verify は読み書き）
    for (const f of [define, create]) f.role.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:GetItem'], resources: [counter.tableArn] }));
    verify.role.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem'], resources: [counter.tableArn] }));
    // ロック通知メール（SES。stg は sandbox＝確認済みの宛先だけ。Q-028）。送信元 ID の絞りは U3a の stg 確認の後（今は自アカウントの ID 全体）
    verify.role.addToPolicy(new iam.PolicyStatement({ actions: ['ses:SendEmail'], resources: [`arn:aws:ses:${this.region}:${this.account}:identity/*`] }));
    // Cognito の権限は別の IAM Policy（プール ARN に絞る。トリガー登録との循環を避ける。REQ-AWS-205 (f)）
    new iam.Policy(this, 'VerifyPoolAccess', {
      policyName: `${p}-fn-auth-verify-pool`,
      roles: [verify.role],
      statements: [new iam.PolicyStatement({
        actions: ['cognito-idp:AdminInitiateAuth', 'cognito-idp:AdminRespondToAuthChallenge', 'cognito-idp:AdminUserGlobalSignOut', 'cognito-idp:AdminGetUser'],
        resources: [this.pool.userPoolArn],
      })],
    });
    new iam.Policy(this, 'PreTokenPoolAccess', {
      policyName: `${p}-fn-auth-pretoken-pool`,
      roles: [pretoken.role],
      statements: [new iam.PolicyStatement({ actions: ['cognito-idp:AdminGetUser'], resources: [this.pool.userPoolArn] })],
    });
    const trig: [string, lambda.IFunction][] = [['Define', define.fn], ['Create', create.fn], ['Verify', verify.fn], ['PreToken', pretoken.fn]];
    for (const [id, f] of trig) {
      new lambda.CfnPermission(this, `Invoke${id}`, { action: 'lambda:InvokeFunction', functionName: f.functionName, principal: 'cognito-idp.amazonaws.com', sourceArn: this.pool.userPoolArn });
    }

    // ---- 地域の WAF（ユーザープールに付ける）。IP ごとの回数制限を COUNT で始める（REQ-AWS-205 ③。止めるのは U3a の stg で確かめた後）
    const acl = new wafv2.CfnWebACL(this, 'PoolAcl', {
      name: `${p}-cognito-acl`,
      scope: 'REGIONAL',
      defaultAction: { allow: {} },
      visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: `${p}-cognito-acl`, sampledRequestsEnabled: true },
      rules: [{
        name: WAF_RATE_RULE,
        priority: 0,
        statement: { rateBasedStatement: { limit: AUTH_RATE_LIMIT_PER_5MIN, aggregateKeyType: 'IP', evaluationWindowSec: 300 } },
        action: { count: {} }, // COUNT → 検証後に block へ
        visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: `${p}-${WAF_RATE_RULE}`, sampledRequestsEnabled: true },
      }, {
        name: WAF_ALLOWLIST_RULE,
        priority: 1,
        statement: {
          notStatement: {
            statement: {
              orStatement: {
                statements: ALLOWED_TARGETS.map((t) => ({
                  byteMatchStatement: {
                    searchString: `AWSCognitoIdentityProviderService.${t}`,
                    fieldToMatch: { singleHeader: { Name: 'x-amz-target' } },
                    positionalConstraint: 'EXACTLY',
                    textTransformations: [{ priority: 0, type: 'NONE' }],
                  },
                })),
              },
            },
          },
        },
        action: { block: {} },
        visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: `${p}-${WAF_ALLOWLIST_RULE}`, sampledRequestsEnabled: true },
      }],
    });
    new wafv2.CfnWebACLAssociation(this, 'PoolAclAssoc', { resourceArn: this.pool.userPoolArn, webAclArn: acl.attrArn });
    const wafAlarm = new cloudwatch.Alarm(this, 'RateLimitCounted', {
      alarmName: `${p}-cognito-ip-rate-counted`,
      metric: new cloudwatch.Metric({
        namespace: 'AWS/WAFV2', metricName: 'CountedRequests', statistic: 'Sum', period: Duration.minutes(5),
        dimensionsMap: { WebACL: `${p}-cognito-acl`, Rule: WAF_RATE_RULE, Region: this.region },
      }),
      threshold: 1, evaluationPeriods: 1, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    });
    wafAlarm.addAlarmAction(new cwActions.SnsAction(props.alertTopic));

    // 公開値のみ（ID。秘密ではない）
    new CfnOutput(this, 'PoolId', { value: this.pool.userPoolId });
    new CfnOutput(this, 'AppClientId', { value: client.userPoolClientId });
    new CfnOutput(this, 'SignupClientId', { value: signupClient.userPoolClientId });
    new CfnOutput(this, 'InternalClientId', { value: adminClient.userPoolClientId });
  }
}
