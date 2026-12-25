import { CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { AccessLogFormat } from 'aws-cdk-lib/aws-apigateway';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sns from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import { appFn } from '../constructs/fn.ts';
import { ADMIN_ROUTE_PREFIX, API_THROTTLE, CMS_ROUTES, PUBLIC_ROUTES, PUBLIC_ROUTE_THROTTLE, USERS_ACTION_ROUTE, pfx } from '../names.ts';
import type { AppEnv } from '../names.ts';

export interface ApiStackProps extends StackProps {
  appEnv: AppEnv;
  userPoolId: string;
  appClientId: string;
  alertTopic: sns.ITopic;
  /** U3a: 業務の経路の実行先（AccessStack の関数）。 */
  identityFn: lambda.IFunction;
  adminFn: lambda.IFunction;
  /** U3c: CMS の経路の実行先（api-cms） */
  cmsFn: lambda.IFunction;
  /** 画面（CMS の CloudFront）の配信元。CORS の許可元（https://host）。 */
  cmsOrigin: string;
}

/**
 * U1 HTTP API の骨組み: Cognito の JWT 認可（アプリのクライアントのアクセストークン）・health の 1 本だけ。
 * 業務の経路は U2 以降。1 関数＝1 ロール（api-health はログ以外の権限なし）。HTTP API には WAF を付けられない（REQ-AWS-205 の決定）ので、
 * 守りは JWT 認可＋ステージのスロットル（公開経路は 1 本ずつさらに絞る）。CORS は下の corsPreflight（許可元は画面の 1 つだけ）。
 */
// ANY にしない: OPTIONS が ANY の経路（JWT 認可付き）に当たると、CORS のプリフライトが 401 になる（stg で実測）。OPTIONS は経路を持たせず API Gateway の CORS 応答に任せる
// 経路ごとの許可（SourceArn）は経路 × メソッドで増え、Lambda のリソースポリシー上限（20KB）を超える → 関数ごとに API 単位の許可 1 つにする（経路の絞り込みは API 側の経路定義が担う）
const SCOPED = { scopePermissionToRoute: false };
const API_METHODS = [apigwv2.HttpMethod.GET, apigwv2.HttpMethod.POST, apigwv2.HttpMethod.PUT, apigwv2.HttpMethod.PATCH, apigwv2.HttpMethod.DELETE];

export class ApiStack extends Stack {
  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);
    const env = props.appEnv;
    const prodLike = env === 'prod';
    const p = pfx(env);

    const health = appFn(this, 'Health', { env, key: 'apiHealth', src: 'api-health', alarmTopic: props.alertTopic });

    const api = new apigwv2.HttpApi(this, 'Api', { apiName: `${p}-http`, createDefaultStage: false,
      // CORS: 許可元は画面の 1 つだけ・資格情報なし（Bearer ヘッダ）。プリフライトは API Gateway が認可の前に答える（OPTIONS の経路は作らない）
      corsPreflight: {
        allowOrigins: [props.cmsOrigin],
        allowMethods: [apigwv2.CorsHttpMethod.GET, apigwv2.CorsHttpMethod.POST, apigwv2.CorsHttpMethod.PUT, apigwv2.CorsHttpMethod.PATCH, apigwv2.CorsHttpMethod.DELETE],
        allowHeaders: ['authorization', 'content-type', 'idempotency-key', 'if-match-version', 'x-active-org'],
        exposeHeaders: ['x-version', 'retry-after', 'idempotent-replayed'],
        maxAge: Duration.seconds(600),
      },
      description: `afro-cms ${env} HTTP API (U1 skeleton)` });
    const accessLogs = new logs.LogGroup(this, 'AccessLogs', {
      logGroupName: `/aws/apigw/${p}-http`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: prodLike ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
    const stage = new apigwv2.HttpStage(this, 'Stage', {
      httpApi: api,
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: API_THROTTLE.rate, burstLimit: API_THROTTLE.burst },
      // 項目は絞る（Authorization ヘッダ・本文・クエリの値は出さない）
      accessLogSettings: {
        destination: new apigwv2.LogGroupLogDestination(accessLogs),
        format: AccessLogFormat.custom('{"t":"$context.requestTime","rid":"$context.requestId","m":"$context.httpMethod","route":"$context.routeKey","s":$context.status,"lat":$context.responseLatency,"ip":"$context.identity.sourceIp"}'),
      },
    });
    const jwt = new HttpJwtAuthorizer('Jwt', `https://cognito-idp.${this.region}.amazonaws.com/${props.userPoolId}`, {
      jwtAudience: [props.appClientId],
      identitySource: ['$request.header.Authorization'],
      authorizerName: `${p}-cognito-jwt`,
    });
    api.addRoutes({ path: '/v1/health', methods: [apigwv2.HttpMethod.GET], integration: new HttpLambdaIntegration('HealthIntegration', health.fn), authorizer: jwt });

    // U3a: 業務の経路。/v1/admin/* は api-admin、それ以外の /v1/* は api-identity（どちらも JWT 認可つき）。
    // 経路の許可表は backend の contracts/routes.ts が正（表に無い (メソッド, パス) は Lambda が 404 にする＝拒否が既定）。
    // 「{id}:resend」のように 1 区間に固定文字と変数が混ざる経路は HTTP API の経路として宣言できないため、ここでは区間単位のワイルドカードで受ける。
    // U3c: CMS の経路は汎用の proxy より具体的なので先に当たる（HTTP API は最も具体的な経路を選ぶ）。api-cms も表に無い経路は 404。
    const cmsIntegration = new HttpLambdaIntegration('CmsIntegration', props.cmsFn, SCOPED);
    for (const path of CMS_ROUTES) api.addRoutes({ path, methods: API_METHODS, integration: cmsIntegration, authorizer: jwt });
    // 認証なし（パスワード再設定。ログイン前の人が呼ぶ）。具体的な経路なので汎用の proxy より先に当たる。api-identity が回数制限・応答の固定（列挙対策）をする
    const identityIntegration = new HttpLambdaIntegration('IdentityPublicIntegration', props.identityFn, SCOPED);
    const publicRoutes = PUBLIC_ROUTES.flatMap((path) => api.addRoutes({ path, methods: [apigwv2.HttpMethod.POST], integration: identityIntegration }));
    // 公開経路は認可なし＝ステージ全体の 50 rps を 2 本で食い潰されうる → 経路ごとに約 1 rps・burst 5（ステージの経路設定）。予約同時実行は付けない（アカウントの上限の都合）
    const cfnStage = stage.node.defaultChild as apigwv2.CfnStage;
    cfnStage.addPropertyOverride('RouteSettings', Object.fromEntries(PUBLIC_ROUTES.map((path) => [`POST ${path}`, { ThrottlingRateLimit: PUBLIC_ROUTE_THROTTLE.rate, ThrottlingBurstLimit: PUBLIC_ROUTE_THROTTLE.burst }])));
    for (const r of publicRoutes) cfnStage.node.addDependency(r); // 経路ができてから設定する（先に参照すると CFN が失敗する）
    const adminIntegration = new HttpLambdaIntegration('AdminIntegration', props.adminFn, SCOPED);
    api.addRoutes({ path: `${ADMIN_ROUTE_PREFIX}/{proxy+}`, methods: API_METHODS, integration: adminIntegration, authorizer: jwt });
    // POST /v1/users/{uid}:unlock（唯一の POST /users/*）は api-admin（認証の回数表への書き込み権限を持つのは api-admin だけ）。他の /users のメソッドは api-identity のまま。{seg} は 1 区間（「{uid}:unlock」を受ける）
    api.addRoutes({ path: USERS_ACTION_ROUTE, methods: [apigwv2.HttpMethod.POST], integration: adminIntegration, authorizer: jwt });
    api.addRoutes({ path: '/v1/{proxy+}', methods: API_METHODS, integration: new HttpLambdaIntegration('IdentityIntegration', props.identityFn, SCOPED), authorizer: jwt });

    new cloudwatch.Alarm(this, 'Api5xx', {
      alarmName: `${p}-http-5xx`,
      metric: new cloudwatch.Metric({ namespace: 'AWS/ApiGateway', metricName: '5xx', statistic: 'Sum', period: Duration.minutes(5), dimensionsMap: { ApiId: api.apiId } }),
      threshold: 1, evaluationPeriods: 1, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    }).addAlarmAction(new cwActions.SnsAction(props.alertTopic));
    void stage;
    new CfnOutput(this, 'ApiUrl', { value: api.apiEndpoint });
    new CfnOutput(this, 'ApiId', { value: api.apiId });
  }
}
