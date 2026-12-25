import { Duration, RemovalPolicy, Stack, Tags } from 'aws-cdk-lib';
import { createHash } from 'node:crypto';
import type { StackProps } from 'aws-cdk-lib';
import * as backup from 'aws-cdk-lib/aws-backup';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as sources from 'aws-cdk-lib/aws-lambda-event-sources';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import type { Construct } from 'constructs';
import { appFn } from '../constructs/fn.ts';
import { cfnExecRoleName } from '../config.ts';
import { appendOnlyResourcePolicy } from '../policies/data-access.ts';
import { BACKUP_RETAIN_DAYS, assetsBucketName, formsBucketName, pfx, tableName } from '../names.ts';
import type { AppEnv } from '../names.ts';

/** 鍵を使えるロール（名前の末尾）。変更は security-engineer の確認事項。 */
export const KEY_USERS = ['tenant-data', 'global-data', 'migration-writer', 'break-glass', 'fn-projection', 'fn-audit-detector', 'fn-api-identity', 'backup', 'fn-realtime-stream', 'fn-stream-invite', 'realtime-global'];

export interface DataStackProps extends StackProps {
  env: StackProps['env'] & object;
  appEnv: AppEnv;
  /** 空なら通知先メールの購読は作らない（確認メールを勝手に送らない）。 */
  alertEmails?: string[];
  /** U3c: CMS 画面の CloudFront の配信元（https://xxxx.cloudfront.net）。presigned PUT の CORS を許す唯一の相手。合成だけなら仮の値。 */
  cmsOrigin: string;
}

const S = (n: string) => ({ name: n, type: dynamodb.AttributeType.STRING });

/**
 * U1 データ層: KMS・DynamoDB 3 表（cms-main / cms-audit / cms-form-access）・S3・AWS Backup（毎日・3 世代）・追記専用の検知・警報。
 * 会社ごとのフォーム表 cms-forms-{会社} と会社ごとの KMS は U3f（会社の登録時にアプリが作る）。ここには作らない。
 */
export class DataStack extends Stack {
  readonly key: kms.Key;
  readonly alertTopic: sns.Topic;
  readonly tables: Record<'main' | 'audit' | 'formAccess', dynamodb.TableV2>;
  readonly assets: s3.Bucket;

  constructor(scope: Construct, id: string, props: DataStackProps) {
    super(scope, id, props);
    const env = props.appEnv;
    const prodLike = env === 'prod';
    const removal = prodLike ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;
    const p = pfx(env);

    // ---- 通知先（SNS）。メールはあれば購読（確認メールが 1 通届く）
    this.alertTopic = new sns.Topic(this, 'Alerts', { topicName: `${p}-alerts`, enforceSSL: true });
    for (const svc of ['events.amazonaws.com', 'cloudwatch.amazonaws.com']) {
      this.alertTopic.addToResourcePolicy(new iam.PolicyStatement({
        sid: `Allow${svc.split('.')[0]}Publish`,
        principals: [new iam.ServicePrincipal(svc)],
        actions: ['sns:Publish'],
        resources: [this.alertTopic.topicArn],
        conditions: { StringEquals: { 'aws:SourceAccount': this.account } },
      }));
    }
    // 宛先ごとに 1 購読。論理 ID はアドレス（小文字）の sha256 先頭 10 桁＝順序・追加削除で他の購読が作り直されない（作り直すと確認リンクが無効になる）
    for (const addr of new Set((props.alertEmails ?? []).map((a) => a.toLowerCase()))) {
      const h = createHash('sha256').update(addr).digest('hex').slice(0, 10);
      new sns.Subscription(this, `AlertsEmail${h}`, { topic: this.alertTopic, protocol: sns.SubscriptionProtocol.EMAIL, endpoint: addr });
    }

    // ---- KMS（顧客管理鍵 1 本・自動ローテーション）。鍵の管理者（IaC）と使用者（会社用/全社共通ロール）を分ける: 鍵ポリシーは既定のまま
    //      アカウント委任＋IAM ポリシーでの許可。使用者は ViaService 条件つき（data-access.ts）
    this.key = new kms.Key(this, 'DataKey', {
      alias: `alias/${p}-data`,
      description: `afro-cms ${env} data key (DynamoDB / S3)`,
      enableKeyRotation: true,
      // レビュー #3: アカウント委任は管理操作のみ（Decrypt/Encrypt/GenerateDataKey なし）。使用は名前で列挙したロールだけ・ViaService 条件つき。
      policy: new iam.PolicyDocument({
        statements: [
          new iam.PolicyStatement({
            sid: 'AdminWithoutUse',
            principals: [new iam.AccountRootPrincipal()],
            actions: ['kms:Create*', 'kms:Describe*', 'kms:Enable*', 'kms:List*', 'kms:Put*', 'kms:Update*', 'kms:Revoke*', 'kms:Disable*', 'kms:Get*', 'kms:Delete*', 'kms:TagResource', 'kms:UntagResource', 'kms:ScheduleKeyDeletion', 'kms:CancelKeyDeletion'],
            resources: ['*'],
          }),
          new iam.PolicyStatement({
            sid: 'UseByListedRolesViaServices',
            principals: [new iam.AccountRootPrincipal()],
            actions: ['kms:Decrypt', 'kms:Encrypt', 'kms:GenerateDataKey*', 'kms:ReEncrypt*', 'kms:DescribeKey', 'kms:CreateGrant'],
            resources: ['*'],
            conditions: {
              ArnLike: { 'aws:PrincipalArn': KEY_USERS.map((n) => `arn:aws:iam::${this.account}:role/${pfx(env)}-${n}`) },
              StringEquals: { 'kms:ViaService': [`dynamodb.${this.region}.amazonaws.com`, `s3.${this.region}.amazonaws.com`] },
            },
          }),
        ],
      }),
      pendingWindow: Duration.days(prodLike ? 30 : 7),
      removalPolicy: removal,
    });

    // ---- DynamoDB
    const common = {
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryptionV2.customerManagedKey(this.key),
      removalPolicy: removal,
      deletionProtection: prodLike,
      partitionKey: S('PK'),
      sortKey: S('SK'),
    };
    // 索引は 2 本（GSI1・GSI2。設計書 #keys）。キーの値はサーバー（U2 の保存の部品）だけが決める（REQ-AWS-305-b）
    const gsi = (name: string) => ({ indexName: name, partitionKey: S(`${name}PK`), sortKey: S(`${name}SK`) });
    const main = new dynamodb.TableV2(this, 'Main', { ...common, tableName: tableName(env, 'main'), globalSecondaryIndexes: [gsi('GSI1'), gsi('GSI2')], timeToLiveAttribute: 'ttl', dynamoStream: dynamodb.StreamViewType.NEW_AND_OLD_IMAGES });
    // 追記専用の表の資源ポリシー（ID ベースの Deny を管理者が外しても効く。REQ-AWS-803）。資源は名前から組み立てる（自分の ARN の参照で循環しない）
    const appendOnlyPolicy = (n: string) => iam.PolicyDocument.fromJson({
      Version: '2012-10-17',
      Statement: appendOnlyResourcePolicy(env, n, `arn:aws:iam::${this.account}:role/${cfnExecRoleName(env)}`),
    });
    const audit = new dynamodb.TableV2(this, 'Audit', { ...common, resourcePolicy: appendOnlyPolicy(tableName(env, 'audit')), tableName: tableName(env, 'audit'), globalSecondaryIndexes: [gsi('GSI1'), gsi('GSI2')], dynamoStream: dynamodb.StreamViewType.NEW_AND_OLD_IMAGES });
    const formAccess = new dynamodb.TableV2(this, 'FormAccess', { ...common, resourcePolicy: appendOnlyPolicy(tableName(env, 'formAccess')), tableName: tableName(env, 'formAccess'), globalSecondaryIndexes: [gsi('GSI1')], dynamoStream: dynamodb.StreamViewType.NEW_AND_OLD_IMAGES });
    this.tables = { main, audit, formAccess };
    for (const t of [main, audit, formAccess]) Tags.of(t).add('Backup', 'daily');

    // ---- S3（ファイル。キーは t/{会社}/...）
    this.assets = new s3.Bucket(this, 'Assets', {
      bucketName: assetsBucketName(env),
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: this.key,
      bucketKeyEnabled: true,
      versioned: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      lifecycleRules: [
        { noncurrentVersionExpiration: Duration.days(1), noncurrentVersionsToRetain: BACKUP_RETAIN_DAYS, abortIncompleteMultipartUploadAfter: Duration.days(7) },
        // タグで絞る（接頭辞 t/{会社}/ の途中にワイルドカードを置けないため）。backend がオブジェクトに cms-kind=upload / dryrun を付ける（lead 判断）。付くまでは無害。
        // 日数: uploads は 1 日（LIVE_STAGES_5_8_DATA.md §11 表）、dry-run は 30 日（設計表 [TARGET]・lead DECISION 2026-12-24）。
        // 一時オブジェクトは古い版も 1 日で消す（一般の規則の「古い版を 3 つ残す」＝3 世代バックアップ REQ-AWS-807 は一時オブジェクトに不要。noncurrentVersionsToRetain は付けない。SEC M3）
        { id: 'cms-upload-1d', enabled: true, tagFilters: { 'cms-kind': 'upload' }, expiration: Duration.days(1), noncurrentVersionExpiration: Duration.days(1) },
        { id: 'cms-dryrun-30d', enabled: true, tagFilters: { 'cms-kind': 'dryrun' }, expiration: Duration.days(30), noncurrentVersionExpiration: Duration.days(1) },
        // U3e 1b: 手直しの書き出しファイル（t/{会社}/p/{案件}/design/refine-export/…）は 1 日（upload と同じ形）
        // U3e part 2: studio / present の作業ファイル（image.shrink 待ちのスクリーンショット等。t/{会社}/p/{案件}/studio/work/ と t/{AFRO}/present/{run}/work/）は 7 日。キーの途中にワイルドカードを置けないのでタグ（cms-kind=work）で絞る（backend が work 置き場に付ける。付くまでは無害）
        { id: 'work-7d', enabled: true, tagFilters: { 'cms-kind': 'work' }, expiration: Duration.days(7), noncurrentVersionExpiration: Duration.days(1) },
        { id: 'cms-refine-export-1d', enabled: true, tagFilters: { 'cms-kind': 'refine-export' }, expiration: Duration.days(1), noncurrentVersionExpiration: Duration.days(1) },
        // 期限切れで付いた削除マーカーの後始末（タグ付きの規則には付けられないので別の規則。全体に効くが、版のない削除マーカーだけが対象）
        { id: 'cms-delete-marker-cleanup', enabled: true, expiredObjectDeleteMarker: true },
      ],
      cors: [{ allowedMethods: [s3.HttpMethods.PUT], allowedOrigins: [props.cmsOrigin], allowedHeaders: ['Content-Type', 'Content-Length', 'x-amz-tagging'], exposedHeaders: ['ETag'], maxAge: 3000 },
        // 画面が署名つき URL の GET を fetch する（スタジオの案・手直し HTML・present のスクリーンショット等）。ヘッダは付けない（Authorization なし）
        { allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.HEAD], allowedOrigins: [props.cmsOrigin], maxAge: 600 }],
      removalPolicy: removal,
      autoDeleteObjects: !prodLike,
    });

    // ---- フォームの受付ファイルのバケット（U3f が使う枠。個人情報が入りうる: BPA・SSL・CMK・版管理。S3 データイベントは組織の証跡で記録＝mgmt-trail-stack）
    new s3.Bucket(this, 'Forms', {
      bucketName: formsBucketName(env),
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: this.key,
      bucketKeyEnabled: true,
      versioned: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: removal, // stg: 空なら破棄できる（autoDelete のカスタムリソースは使わない）
    });

    // ---- 追記専用の検知（REQ-AWS-803）: Streams → 検知 Lambda → 1 件ごとに SNS。失敗は DLQ（警報）
    const detectorDlq = new sqs.Queue(this, 'DetectorDlq', { queueName: `${p}-detector-dlq`, enforceSSL: true, retentionPeriod: Duration.days(14), removalPolicy: removal });
    const det = appFn(this, 'Detector', {
      env, key: 'auditDetector', src: 'audit-detector', environment: { ALERT_TOPIC_ARN: this.alertTopic.topicArn }, alarmTopic: this.alertTopic,
    });
    det.role.addToPolicy(new iam.PolicyStatement({ actions: ['sns:Publish'], resources: [this.alertTopic.topicArn] }));
    for (const [cid, t] of [['Audit', audit], ['FormAccess', formAccess]] as const) {
      det.role.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:DescribeStream', 'dynamodb:GetRecords', 'dynamodb:GetShardIterator'], resources: [t.tableStreamArn!] }));
      new lambda.EventSourceMapping(this, `Detect${cid}`, {
        target: det.fn,
        eventSourceArn: t.tableStreamArn!,
        startingPosition: lambda.StartingPosition.LATEST,
        batchSize: 10,
        maxBatchingWindow: Duration.seconds(0),
        retryAttempts: 2,
        onFailure: new sources.SqsDlq(detectorDlq),
        filters: [lambda.FilterCriteria.filter({ eventName: lambda.FilterRule.or('MODIFY', 'REMOVE') })],
      });
    }
    det.role.addToPolicy(new iam.PolicyStatement({ actions: ['dynamodb:ListStreams'], resources: [`arn:aws:dynamodb:${this.region}:${this.account}:table/${p}-cms-*/stream/*`] }));
    det.role.addToPolicy(new iam.PolicyStatement({ actions: ['kms:Decrypt'], resources: [this.key.keyArn], conditions: { StringEquals: { 'kms:ViaService': `dynamodb.${this.region}.amazonaws.com` } } }));

    // ---- AWS Backup（REQ-AWS-807: 毎日・3 世代・PITR なし）。タグ Backup=daily の表が自動で対象
    const vault = new backup.BackupVault(this, 'Vault', { backupVaultName: `${p}-vault`, removalPolicy: removal });
    const plan = new backup.BackupPlan(this, 'Plan', {
      backupPlanName: `${p}-daily-3gen`,
      backupVault: vault,
      backupPlanRules: [new backup.BackupPlanRule({
        ruleName: 'daily',
        scheduleExpression: events.Schedule.cron({ minute: '0', hour: '18' }), // 03:00 JST
        startWindow: Duration.hours(1),
        completionWindow: Duration.hours(3),
        deleteAfter: Duration.days(BACKUP_RETAIN_DAYS),
        enableContinuousBackup: false,
      })],
    });
    const backupRole = new iam.Role(this, 'BackupRole', {
      roleName: `${p}-backup`,
      assumedBy: new iam.ServicePrincipal('backup.amazonaws.com'),
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AWSBackupServiceRolePolicyForBackup')],
    });
    plan.addSelection('ByTag', { backupSelectionName: `${p}-by-tag`, role: backupRole, resources: [backup.BackupResource.fromTag('Backup', 'daily')] });
    new events.Rule(this, 'BackupFailed', {
      ruleName: `${p}-backup-failed`,
      eventPattern: { source: ['aws.backup'], detailType: ['Backup Job State Change'], detail: { state: ['FAILED', 'EXPIRED', 'ABORTED'] } },
      targets: [new targets.SnsTopic(this.alertTopic)],
    });

    // ---- 警報（REQ-AWS-809）
    const act = new cwActions.SnsAction(this.alertTopic);
    const dlqAlarm = new cloudwatch.Alarm(this, 'DetectorDlqAlarm', {
      alarmName: `${p}-detector-dlq-not-empty`,
      metric: detectorDlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5) }),
      threshold: 1, evaluationPeriods: 1, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    });
    dlqAlarm.addAlarmAction(act);
    const violation = new cloudwatch.Alarm(this, 'AppendOnlyViolationAlarm', {
      alarmName: `${p}-append-only-violation`,
      metric: new cloudwatch.Metric({ namespace: 'AfroCms/AppendOnly', metricName: 'Violation', statistic: 'Sum', period: Duration.minutes(1) }),
      threshold: 1, evaluationPeriods: 1, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    });
    violation.addAlarmAction(act); // 1 件ごとの通知は検知 Lambda の SNS。これは「発生した」状態の記録用
    const ops = [dynamodb.Operation.GET_ITEM, dynamodb.Operation.PUT_ITEM, dynamodb.Operation.QUERY, dynamodb.Operation.UPDATE_ITEM, dynamodb.Operation.DELETE_ITEM, dynamodb.Operation.TRANSACT_WRITE_ITEMS];
    for (const [cid, t] of [['Main', main], ['Audit', audit], ['FormAccess', formAccess]] as const) {
      const th = new cloudwatch.Alarm(this, `${cid}ThrottleAlarm`, {
        alarmName: `${tableName(env, cid === 'Main' ? 'main' : cid === 'Audit' ? 'audit' : 'formAccess')}-throttled`,
        metric: t.metricThrottledRequestsForOperations({ operations: ops, period: Duration.minutes(5) }),
        threshold: 1, evaluationPeriods: 1, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      });
      th.addAlarmAction(act);
      const se = new cloudwatch.Alarm(this, `${cid}SystemErrorAlarm`, {
        alarmName: `${tableName(env, cid === 'Main' ? 'main' : cid === 'Audit' ? 'audit' : 'formAccess')}-system-errors`,
        metric: t.metricSystemErrorsForOperations({ operations: ops, period: Duration.minutes(5) }),
        threshold: 1, evaluationPeriods: 1, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      });
      se.addAlarmAction(act);
    }
  }
}
