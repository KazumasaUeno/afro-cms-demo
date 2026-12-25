import { CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as appsync from 'aws-cdk-lib/aws-appsync';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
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
import { readFileSync } from 'node:fs';
import { appFn, builtCode } from '../constructs/fn.ts';
import { RENDER_ENV, RENDER_RESERVED_CONCURRENCY } from '../render-config.ts';
import {
  GLOBAL_ASSUMERS, REALTIME_FNS, REALTIME_NAMESPACES, realtimeGlobalRoleName, TENANT_ONLY_FNS, cmsBucketName, diagnosisFlowArn, studioFlowArn, presentFlowArn, TENANT_BROKER_INVOKERS, authCounterTableName, breakGlassRoleName, fnArn, fnName, fnRoleArn, globalRoleName, migrationRoleName, pfx, roleArn, tableArn, tableName, tenantRoleName,
} from '../names.ts';
import type { FnKey } from '../names.ts';
import type { AppEnv } from '../names.ts';
import { TENANT_TRUST_CONDITIONS, breakGlassStatements, breakGlassTrust, globalStatements, projectionStatements, realtimeGlobalStatements, migrationStatements, migrationTrust, tenantStatements } from '../policies/data-access.ts';

export interface AccessStackProps extends StackProps {
  appEnv: AppEnv;
  keyArn: string;
  alertTopic: sns.ITopic;
  /** 認証スタックのユーザープール（api-identity の PreSignUp / PostConfirmation の呼び出し許可と Cognito 操作の権限に使う） */
  userPoolId: string;
  userPoolArn: string;
  /** cms-main の Streams の ARN（INVITE# の変更を api-identity が受ける） */
  mainStreamArn: string;
  /** cms-audit の Streams の ARN（承認の記録 APPROVAL# の INSERT を realtime-stream が受ける） */
  auditStreamArn: string;
  /** 画面のアプリクライアント ID（realtime-authorizer が JWT の audience として確かめる） */
  appClientId: string;
  /** backend の MAIL_FROM（SES で確認済みの送信元。値はコミットしない＝環境変数で渡す）と SIGNUP_URL */
  mailFrom: string;
  signupUrl: string;
}

/** 関数キー → backend/dist/src/lambda/{名前}.js */
const DIST_NAME: Partial<Record<FnKey, string>> = {
  apiIdentity: 'api-identity', apiAdmin: 'api-admin', authPresignup: 'auth-presignup', authPostconfirmation: 'auth-postconfirmation', sweep: 'sweep', streamInvite: 'stream-invite', stsBroker: 'sts-broker',
  authDefine: 'auth-define', authCreate: 'auth-create', authVerify: 'auth-verify', authPretoken: 'auth-pretoken',
  apiCms: 'api-cms', cmsTick: 'cms-tick', cmsWorker: 'cms-worker',
  realtimeAuthorizer: 'realtime-authorizer', realtimeStream: 'realtime-stream', diagnosisWorker: 'diagnosis-worker', diagnosisTick: 'diagnosis-tick', studioWorker: 'studio-worker', presentWorker: 'present-worker',
};

/** U3c の関数の実行時間。api-cms は HTTP API の上限（30 秒）の内側・tick は会社を巡回・worker は配信の 1 仕事。 */
const TIMEOUT: Partial<Record<FnKey, Duration>> = {
  apiCms: Duration.seconds(25), cmsTick: Duration.seconds(300), cmsWorker: Duration.seconds(120),
  realtimeAuthorizer: Duration.seconds(10), realtimeStream: Duration.seconds(60), diagnosisWorker: Duration.seconds(120), diagnosisTick: Duration.seconds(300),
  studioWorker: Duration.minutes(15), presentWorker: Duration.minutes(15) }; // U3e part 2: SFN の task は 900 秒（Lambda の上限） // 認可は AppSync の上限 10 秒・worker はステートマシンの task 150 秒の内側

/** studio / present の worker が image と render を呼ぶための名前（env）。 */
const RENDER_CLIENT_ENV = (env: AppEnv): Record<string, string> => ({ IMAGE_FUNCTION_NAME: fnName(env, 'image'), RENDER_FUNCTION_NAME: fnName(env, 'render') });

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
      // U3e: IMAGE_FUNCTION_NAME（assets:finalize の画像処理）。STUDIO_HTML_IO（手直しの書き出し・取り込み）は stg だけ internal・prod は off。STUDIO_AI_MODE は両方 off（AI は外部送信・費用の判断後）
      apiCms: { ...cmsEnv, CMS_WORKER_FUNCTION: fnName(env, 'cmsWorker'), IMAGE_FUNCTION_NAME: fnName(env, 'image'), STUDIO_HTML_IO: env === 'stg' ? 'internal' : 'off', STUDIO_AI_MODE: 'off', ...(process.env.AFROCMS_AFRO_ORG_ID ? { AFRO_ORG_ID: process.env.AFROCMS_AFRO_ORG_ID } : {}) }, // AFRO_ORG_ID は任意（値はデプロイ時の環境変数。未設定なら入れない）
      cmsTick: cmsEnv, cmsWorker: cmsEnv,
      // U4: 認可は JWT の検証（プール・クライアント）＋認証の回数表（ロック確認）＋ dataEnv。signal は dataEnv ＋ AppSync の HTTP ドメイン（API 作成後に足す）
      realtimeAuthorizer: { ...dataEnv, GLOBAL_ROLE_ARN: roleArn(env, realtimeGlobalRoleName(env)), COUNTER_TABLE: authCounterTableName(env), USER_POOL_ID: props.userPoolId, USER_POOL_CLIENT_IDS: props.appClientId },
      realtimeStream: { ...dataEnv, GLOBAL_ROLE_ARN: roleArn(env, realtimeGlobalRoleName(env)) },
      // U3d: 診断。AI_*_MODE は未設定＝off（既定で全部 off。on にするのは費用・外部送信の判断後）。DIAGNOSIS_FLOW_ARN は backend の SFN キュー実装が読む（名前から組み立てた ARN。下の StartExecution 権限と対）
      diagnosisWorker: dataEnv, diagnosisTick: { ...dataEnv, DIAGNOSIS_FLOW_ARN: diagnosisFlowArn(env) },
      // U3e part 2: studio / present。AI は off（外部送信・費用の判断後）。*_FLOW_ARN の名前は ASSUMPTION（backend は未結線＝読むコードが無い。DIAGNOSIS_FLOW_ARN と同形）。AFRO_ORG_ID は任意（stg は AFRO 組織が未作成＝未設定。backend は未設定だと present の経路が 503 FEATURE_OFF で閉じる）
      studioWorker: { ...dataEnv, CMS_BUCKET: cmsBucketName(env), ...RENDER_CLIENT_ENV(env), STUDIO_AI_MODE: 'off' }, presentWorker: { ...dataEnv, CMS_BUCKET: cmsBucketName(env), ...RENDER_CLIENT_ENV(env), PRESENT_AI_MODE: 'off' },
      apiIdentity: { ...apiEnv, USER_POOL_ID: props.userPoolId, CMS_BUCKET: cmsBucketName(env), RUN_CONCURRENCY_CAP: '3', DIAGNOSIS_FLOW_ARN: diagnosisFlowArn(env), STUDIO_FLOW_ARN: studioFlowArn(env), PRESENT_FLOW_ARN: presentFlowArn(env), STUDIO_AI_MODE: 'off', PRESENT_AI_MODE: 'off', ...(process.env.AFROCMS_AFRO_ORG_ID ? { AFRO_ORG_ID: process.env.AFROCMS_AFRO_ORG_ID } : {}) }, apiAdmin: { ...apiEnv, RUN_CONCURRENCY_CAP: '3' }, authPresignup: dataEnv, authPostconfirmation: dataEnv, sweep: dataEnv,
      streamInvite: { ...dataEnv, USER_POOL_ID: props.userPoolId },
    };
    const fns = Object.fromEntries([...GLOBAL_ASSUMERS, ...REALTIME_FNS, ...TENANT_ONLY_FNS].map((k) => [k, appFn(this, `Fn-${k}`, {
      env, key: k, src: 'placeholder', dist: DIST_NAME[k], handler: `src/lambda/${DIST_NAME[k]}.handler`, environment: envOf[k],
      timeout: TIMEOUT[k] ?? (k === 'sweep' || k === 'streamInvite' ? Duration.seconds(60) : Duration.seconds(15)), alarmTopic: props.alertTopic,
    })])) as Record<string, ReturnType<typeof appFn>>;
    // ---- U3e: image（sharp だけ。会社用の一時権限を仲介役から受ける＝TENANT_BROKER_INVOKERS）と render（Chromium。データ権限なし）。どちらも zip（infra/.build/。scripts/build-render-bundle.mjs）。
    //      image は自分では S3・DynamoDB・KMS に何の権限も持たない（lambda:InvokeFunction は仲介役だけ＋ログ）。呼び出し元は api-cms だけ（下）。
    fns.image = appFn(this, 'Fn-image', {
      env, key: 'image', src: 'placeholder', code: builtCode('image-fn', 'placeholder'), handler: 'src/lambda/image.handler',
      environment: { BROKER_FUNCTION: fnName(env, 'stsBroker'), CMS_BUCKET: cmsBucketName(env) }, memorySize: 1024, timeout: Duration.seconds(30), alarmTopic: props.alertTopic,
    });
    fns.apiCms.role.addToPolicy(new iam.PolicyStatement({ actions: ['lambda:InvokeFunction'], resources: [fnArn(env, 'image')] }));
    // render（Chromium）: SEC C1 = 隔離サブネット（NAT 無し・IGW 無し・VPC エンドポイント無し・SG の egress 無し＝外へ出られない）／ C2 = フォントは同梱（RENDER_FONT_DIR・FONTCONFIG_PATH。実行時の外部取得なし＝許可ホストは空）／ C3 = reserved concurrency（stg はアカウント上限 10 で予約不可＝RENDER_RESERVED_CONCURRENCY 参照）。
    //      ログ以外の権限なし（+ ENI の作成・削除だけ。下）・仲介役を呼ばない・全社共通を引き受けない。詳細: infra/docs/RENDER_ISOLATION_TODO.md
    const iso = new ec2.Vpc(this, 'RenderVpc', {
      vpcName: `${pfx(env)}-render-iso`, ipAddresses: ec2.IpAddresses.cidr('10.77.0.0/24'), maxAzs: 2, natGateways: 0,
      createInternetGateway: false, restrictDefaultSecurityGroup: false, enableDnsSupport: false, enableDnsHostnames: false, // SEC M-A: VPC の DNS も無効（名前解決の経路も無い。render はフォントを同梱しており DNS を使わない）
     
      subnetConfiguration: [{ name: 'isolated', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 28 }],
    });
    const renderSg = new ec2.SecurityGroup(this, 'RenderSg', { vpc: iso, securityGroupName: `${pfx(env)}-render-iso`, description: 'render fn: NO egress, NO ingress (isolated)', allowAllOutbound: false });
    const chromium: { name: string } = JSON.parse(readFileSync(new URL('../render-layer.json', import.meta.url), 'utf8'));
    const chromiumLayer = new lambda.LayerVersion(this, 'ChromiumLayer', {
      layerVersionName: `${pfx(env)}-chromium`,
      description: `Sparticuz chromium ${chromium.name} (pinned by version + sha256 in lib/render-layer.json)`,
      code: builtCode(`layer/${chromium.name}`, 'placeholder'),
      compatibleRuntimes: [lambda.Runtime.NODEJS_22_X], compatibleArchitectures: [lambda.Architecture.ARM_64],
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const renderFn = appFn(this, 'Fn-render', {
      env, key: 'render', src: 'placeholder', code: builtCode('render-fn', 'placeholder'), handler: 'src/lambda/render.handler',
      layers: [chromiumLayer], memorySize: 2048, timeout: Duration.seconds(60), alarmTopic: props.alertTopic,
      environment: RENDER_ENV, reservedConcurrentExecutions: RENDER_RESERVED_CONCURRENCY[env],
      vpc: iso, vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED }, securityGroups: [renderSg],
    });
    // ENI の作成・削除だけ（AWSLambdaVPCAccessExecutionRole 相当を、この VPC のサブネット・SG・ENI に絞る。Describe 系は資源を絞れない）
    const subnetArns = iso.isolatedSubnets.map((sn) => `arn:aws:ec2:${this.region}:${this.account}:subnet/${sn.subnetId}`);
    renderFn.role.addToPolicy(new iam.PolicyStatement({ sid: 'EniCreate', actions: ['ec2:CreateNetworkInterface'], resources: [...subnetArns, `arn:aws:ec2:${this.region}:${this.account}:security-group/${renderSg.securityGroupId}`, `arn:aws:ec2:${this.region}:${this.account}:network-interface/*`] }));
    renderFn.role.addToPolicy(new iam.PolicyStatement({ sid: 'EniManage', actions: ['ec2:DeleteNetworkInterface', 'ec2:AssignPrivateIpAddresses', 'ec2:UnassignPrivateIpAddresses'], resources: ['*'] }));  // Lambda は作成時に資源 * で削除権限を試す（ENI の ARN や ec2:Subnet 条件では CreateFunction が失敗 = 2026-12-24 実測 2 回）。ENI 操作の 3 種だけ
    renderFn.role.addToPolicy(new iam.PolicyStatement({ sid: 'EniDescribe', actions: ['ec2:DescribeNetworkInterfaces', 'ec2:DescribeSubnets'], resources: ['*'] }));
    // ---- 全社共通ロール: 信頼は GLOBAL_ASSUMERS の実行ロールだけ（自分のロールで直接引き受ける。細かい絞りは U3a 段階末の security 確認）
    new iam.Role(this, 'GlobalRole', {
      roleName: globalRoleName(env),
      description: 'afro-cms global (cross-tenant) items role. Trust: listed Lambdas only (GLOBAL_ASSUMERS). Cannot read T# (tenant) keys.',
      maxSessionDuration: Duration.hours(1),
      assumedBy: new iam.CompositePrincipal(...GLOBAL_ASSUMERS.map((k) => new iam.ArnPrincipal(fns[k].role.roleArn))),
      inlinePolicies: { data: doc(globalStatements(env, props.keyArn)) },
    });
    for (const k of GLOBAL_ASSUMERS) fns[k].role.addToPolicy(new iam.PolicyStatement({ actions: ['sts:AssumeRole'], resources: [roleArn(env, globalRoleName(env))] }));
    // U4: 専用の読み取りロール（USER#・PROJ# の GetItem だけ）。信頼は realtime-authorizer と realtime-stream の 2 本だけ。共有の global-data には入れない
    new iam.Role(this, 'RealtimeGlobalRole', {
      roleName: realtimeGlobalRoleName(env),
      description: 'afro-cms U4 realtime read-only global role. Trust: realtime-authorizer and realtime-stream only. GetItem on USER# / PROJ# of cms-main; no writes, no T# keys.',
      maxSessionDuration: Duration.hours(1),
      assumedBy: new iam.CompositePrincipal(...REALTIME_FNS.map((k) => new iam.ArnPrincipal(fns[k].role.roleArn))),
      inlinePolicies: { data: doc(realtimeGlobalStatements(env, props.keyArn)) },
    });
    for (const k of REALTIME_FNS) fns[k].role.addToPolicy(new iam.PolicyStatement({ actions: ['sts:AssumeRole'], resources: [roleArn(env, realtimeGlobalRoleName(env))] }));
    // 会社用の仲介を呼べる相手（資源ポリシー）
    for (const k of TENANT_BROKER_INVOKERS) broker.fn.addPermission(`InvokeBroker-${k}`, { principal: fns[k].role, action: 'lambda:InvokeFunction' });
    // 仲介の呼び出し（identity 側。同一アカウントでも明示）
    for (const k of TENANT_BROKER_INVOKERS) fns[k].role.addToPolicy(new iam.PolicyStatement({ actions: ['lambda:InvokeFunction'], resources: [fnArn(env, 'stsBroker')] }));

    // 認証の回数の表（名前から組み立てる）: 画面の API は読むだけ（P0 のロック確認）、api-admin は解除のため書く（Put）
    const counterArn = tableArn(env, authCounterTableName(env));
    fns.apiIdentity.role.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:GetItem'], resources: [counterArn] }));
    // パスワード再設定（公開経路）の回数制限・確認コード: 書けるのは PWR# / PWRIP# で始まるキーだけ（ログインの回数・ロックの項目は書けない）
    fns.apiIdentity.role.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:PutItem'], resources: [counterArn], conditions: { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['PWR#*', 'PWRIP#*'] }, Null: { 'dynamodb:LeadingKeys': 'false' } } }));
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
    // ---- U4: AppSync Events（チャンネル internal / customer / user）。認可は realtime-authorizer（接続・購読・発行のすべて）、発行は IAM のみ（realtime-stream だけ）。REQ-AWS-601〜604
    const api = new appsync.CfnApi(this, 'EventsApi', {
      name: `${pfx(env)}-events`,
      eventConfig: {
        authProviders: [
          { authType: 'AWS_LAMBDA', lambdaAuthorizerConfig: { authorizerUri: fns.realtimeAuthorizer.fn.functionArn, authorizerResultTtlInSeconds: 60, identityValidationExpression: '^.+$' } },
          { authType: 'AWS_IAM' },
        ],
        connectionAuthModes: [{ authType: 'AWS_LAMBDA' }],
        defaultPublishAuthModes: [{ authType: 'AWS_IAM' }],
        defaultSubscribeAuthModes: [{ authType: 'AWS_LAMBDA' }],
      },
    });
    new lambda.CfnPermission(this, 'AuthorizerInvoke', { action: 'lambda:InvokeFunction', functionName: fns.realtimeAuthorizer.fn.functionName, principal: 'appsync.amazonaws.com', sourceAccount: this.account, sourceArn: `arn:aws:appsync:${this.region}:${this.account}:apis/${api.attrApiId}` });
    for (const ns of REALTIME_NAMESPACES) {
      new appsync.CfnChannelNamespace(this, `Ns-${ns}`, {
        apiId: api.attrApiId, name: ns, publishAuthModes: [{ authType: 'AWS_IAM' }], subscribeAuthModes: [{ authType: 'AWS_LAMBDA' }],
      });
    }
    new CfnOutput(this, 'EventsApiId', { value: api.attrApiId });
    new CfnOutput(this, 'EventsDnsHttp', { value: api.attrDnsHttp });
    new CfnOutput(this, 'EventsDnsRealtime', { value: api.attrDnsRealtime });
    // 認証の回数表（ロック確認）: authorizer は読むだけ
    fns.realtimeAuthorizer.role.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:GetItem'], resources: [counterArn] }));
    // signal Lambda: 発行は名前空間ごとの ARN だけ（API 全体にしない）。HTTP のドメインは API ができてから環境変数へ
    fns.realtimeStream.fn.addEnvironment('APPSYNC_EVENTS_HTTP_DOMAIN', api.attrDnsHttp);
    fns.realtimeStream.role.addToPolicy(new iam.PolicyStatement({ actions: ['appsync:EventPublish'], resources: REALTIME_NAMESPACES.map((ns) => `arn:aws:appsync:${this.region}:${this.account}:apis/${api.attrApiId}/channelNamespace/${ns}`) }));
    // Streams（cms-main と cms-audit）→ realtime-stream。読めるのはこの 2 本の Streams だけ。1 つの Stream の同時の読み手は 2 まで（main: stream-invite＋これ・audit: audit-detector＋これ）
    const rs = fns.realtimeStream.role;
    rs.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:DescribeStream', 'dynamodb:GetRecords', 'dynamodb:GetShardIterator'], resources: [props.mainStreamArn, props.auditStreamArn] }));
    rs.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:ListStreams'], resources: [`arn:aws:dynamodb:${this.region}:${this.account}:table/${pfx(env)}-cms-*/stream/*`] }));
    rs.addToPolicy(new iam.PolicyStatement({ actions: ['kms:Decrypt'], resources: [props.keyArn], conditions: { StringEquals: { 'kms:ViaService': `dynamodb.${this.region}.amazonaws.com` } } }));
    // 監査の射影（APPROVAL# -> 管理者の承認フィード PROJ#{p}）は cms-audit の 3 本目の読み手を避けるため realtime-stream に同居（audit は detector＋これの 2 本）。書き込みは PROJ#* だけ（USER# 不要・T# は明示 Deny）・PROJ#*/MAP の GetItem だけ
    const rsMain = `arn:aws:dynamodb:${this.region}:${this.account}:table/${tableName(env, 'main')}`;
    const projOnly = { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['PROJ#*'] }, Null: { 'dynamodb:LeadingKeys': 'false' } };
    rs.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:PutItem', 'dynamodb:DeleteItem'], resources: [rsMain, `${rsMain}/index/*`], conditions: projOnly }));
    rs.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:GetItem'], resources: [rsMain], conditions: projOnly }));
    rs.addToPolicy(new iam.PolicyStatement({ effect: iam.Effect.DENY, actions: ['dynamodb:*'], resources: [rsMain, `${rsMain}/index/*`], conditions: { 'ForAnyValue:StringLike': { 'dynamodb:LeadingKeys': ['T#*'] } } }));
    const rtDlq = new sqs.Queue(this, 'RealtimeStreamDlq', { queueName: `${pfx(env)}-realtime-stream-dlq`, enforceSSL: true, retentionPeriod: Duration.days(14), removalPolicy: env === 'prod' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY });
    new cloudwatch.Alarm(this, 'RealtimeStreamDlqAlarm', {
      alarmName: `${pfx(env)}-realtime-stream-dlq-not-empty`,
      metric: rtDlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5) }),
      threshold: 1, evaluationPeriods: 1, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    }).addAlarmAction(new cwActions.SnsAction(props.alertTopic));
    for (const [id, arn] of [['Main', props.mainStreamArn], ['Audit', props.auditStreamArn]] as const) {
      const m = new lambda.EventSourceMapping(this, `RealtimeStream${id}`, {
        target: fns.realtimeStream.fn, eventSourceArn: arn, startingPosition: lambda.StartingPosition.LATEST,
        batchSize: 50, maxBatchingWindow: Duration.seconds(0), retryAttempts: 3, bisectBatchOnError: true, reportBatchItemFailures: true, // backend は ReportBatchItemFailures で返す
        onFailure: new sources.SqsDlq(rtDlq),
      });
      m.node.addDependency(rs);
    }

    // ---- U3d: 診断。ステートマシン（platform）を開始できるのは tick と、手動の作成を受ける api-identity だけ（開始の実装は backend が後で入れる。権限だけ先に・実行先は 1 本）
    for (const k of ['diagnosisTick', 'apiIdentity'] as const) fns[k].role.addToPolicy(new iam.PolicyStatement({ actions: ['states:StartExecution'], resources: [diagnosisFlowArn(env)] }));
    // U3e part 2: studio / present の開始は api-identity だけ（経路 /v1/projects/{p}/studio-ai/*, /v1/present/* は汎用の /v1/{proxy+}）。worker は image と render を呼ぶ（render は隔離済み）
    fns.apiIdentity.role.addToPolicy(new iam.PolicyStatement({ actions: ['states:StartExecution'], resources: [studioFlowArn(env), presentFlowArn(env)] }));
    for (const k of ['studioWorker', 'presentWorker'] as const) fns[k].role.addToPolicy(new iam.PolicyStatement({ actions: ['lambda:InvokeFunction'], resources: [fnArn(env, 'image'), fnArn(env, 'render')] }));

    // 招待メール（MAIL_FROM。stg は SES sandbox＝確認済み宛先のみ・Q-028）
    for (const k of ['apiIdentity', 'apiAdmin'] as const) fns[k].role.addToPolicy(new iam.PolicyStatement({ actions: ['ses:SendEmail'], resources: [`arn:aws:ses:${this.region}:${this.account}:identity/*`] }));
    // Cognito の権限は別の IAM Policy（トリガー登録との循環を避ける）。招待取り消しで利用者を消す stream-invite だけ
    new iam.Policy(this, 'StreamInvitePoolAccess', {
      policyName: `${pfx(env)}-fn-stream-invite-pool`,
      roles: [fns.streamInvite.role],
      statements: [new iam.PolicyStatement({ actions: ['cognito-idp:ListUsers', 'cognito-idp:AdminDeleteUser'], resources: [props.userPoolArn] })],
    });
    // パスワード再設定: 利用者の取得・パスワード設定・全端末ログアウト（このプールだけ）。api-identity だけ
    new iam.Policy(this, 'ApiIdentityPoolAccess', {
      policyName: `${pfx(env)}-fn-api-identity-pool`,
      roles: [fns.apiIdentity.role],
      statements: [new iam.PolicyStatement({ actions: ['cognito-idp:AdminGetUser', 'cognito-idp:AdminSetUserPassword', 'cognito-idp:AdminUserGlobalSignOut'], resources: [props.userPoolArn] })],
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
      reportBatchItemFailures: true, // 招待の取り消し＋射影を 1 つの Lambda で処理（それぞれ独立。backend の handleMainStream）。filter なし＝射影が全記録を見る
      onFailure: new sources.SqsDlq(inviteDlq),
    });
    inviteMap.node.addDependency(si);
    // 射影（USER#/ORG#/PROJ# の写し）は cms-main の 3 本目の読み手を避けるため stream-invite に同居。書き込みは PROJ#*・USER#* だけ（T# は明示 Deny）・PROJ#*/MAP の GetItem だけ読む
    const ps = projectionStatements(env, props.keyArn);
    const mainArn = `arn:aws:dynamodb:${this.region}:${this.account}:table/${tableName(env, 'main')}`;
    si.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:PutItem', 'dynamodb:DeleteItem'], resources: [mainArn, `${mainArn}/index/*`], conditions: ps[0].Condition as Record<string, unknown> }));
    si.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:GetItem'], resources: [mainArn], conditions: { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['PROJ#*'] }, Null: { 'dynamodb:LeadingKeys': 'false' } } }));
    si.addToPolicy(iam.PolicyStatement.fromJson(ps[1]));

    // ---- 移行専用の書き込みロール（U6。計画 §13 #14）: Identity Center の人だけ・T_switch まで・追記専用表は Put 系のみ
    new iam.CfnRole(this, 'MigrationRole', {
      roleName: migrationRoleName(env),
      description: 'afro-cms U6 migration writer. Assumable by Identity Center role only, until T_switch. Append-only tables: Put/BatchWrite (Put) only.',
      maxSessionDuration: 3600,
      assumeRolePolicyDocument: migrationTrust(env),
      policies: [{ policyName: 'migration', policyDocument: { Version: '2012-10-17', Statement: migrationStatements(env, props.keyArn) } }],
    });

    // ---- 射影 Lambda（cms-main の Streams → PROJ#・USER# の写し）。自前のロール（仲介役を通さない）。Streams の結びは作らない（stream-invite に同居。上）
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
