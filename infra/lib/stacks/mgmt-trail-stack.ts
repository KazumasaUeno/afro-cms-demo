import { Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as cloudtrail from 'aws-cdk-lib/aws-cloudtrail';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as s3 from 'aws-cdk-lib/aws-s3';
import type { Construct } from 'constructs';
import { ACCOUNTS, ORG_ID, TOKYO, TRAIL_BUCKET, TRAIL_NAME, TRAIL_RETENTION_DAYS, QUALIFIER } from '../config.ts';
import { alertTopic } from './alert-topic.ts';
import { formsBucketName } from '../names.ts';

interface Props extends StackProps {
  alertEmail: string;
}

/** M1: 組織の証跡（管理イベントのみ・全リージョン・検証 ON）＋ログのバケット（RETAIN）＋改ざん検知。 */
export class MgmtTrailStack extends Stack {
  constructor(scope: Construct, id: string, props: Props) {
    super(scope, id, props);
    const acct = ACCOUNTS.mgmt;
    const trailArn = `arn:aws:cloudtrail:${TOKYO}:${acct}:trail/${TRAIL_NAME}`;

    const bucket = new s3.Bucket(this, 'LogBucket', {
      bucketName: TRAIL_BUCKET,
      versioned: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.RETAIN,
      lifecycleRules: [
        {
          id: 'expire-logs',
          expiration: Duration.days(TRAIL_RETENTION_DAYS),
          noncurrentVersionExpiration: Duration.days(TRAIL_RETENTION_DAYS),
        },
      ],
    });

    const cloudtrailSvc = new iam.ServicePrincipal('cloudtrail.amazonaws.com');
    bucket.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'CloudTrailAclCheck',
        principals: [cloudtrailSvc],
        actions: ['s3:GetBucketAcl'],
        resources: [bucket.bucketArn],
        conditions: { StringEquals: { 'aws:SourceArn': trailArn } },
      }),
    );
    bucket.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'CloudTrailWrite',
        principals: [cloudtrailSvc],
        actions: ['s3:PutObject'],
        resources: [bucket.arnForObjects(`AWSLogs/${acct}/*`), bucket.arnForObjects(`AWSLogs/${ORG_ID}/*`)],
        conditions: { StringEquals: { 'aws:SourceArn': trailArn, 's3:x-amz-acl': 'bucket-owner-full-control' } },
      }),
    );
    // 人（SSO 管理者）は直接変更できない。例外は管理アカウントの CDK CFN 実行ロールのみ（C3: 実効の統制は下の EventBridge 通知）。
    bucket.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'DenyTamperExceptCdkExecRole',
        effect: iam.Effect.DENY,
        principals: [new iam.AnyPrincipal()],
        actions: ['s3:Delete*', 's3:PutBucketPolicy', 's3:PutLifecycleConfiguration', 's3:PutBucketVersioning'],
        resources: [bucket.bucketArn, bucket.arnForObjects('*')],
        conditions: {
          ArnNotLike: { 'aws:PrincipalArn': `arn:aws:iam::${acct}:role/cdk-${QUALIFIER}-cfn-exec-role-${acct}-${TOKYO}` },
        },
      }),
    );

    const trail = new cloudtrail.CfnTrail(this, 'OrgTrail', {
      trailName: TRAIL_NAME,
      s3BucketName: bucket.bucketName,
      isLogging: true,
      isMultiRegionTrail: true,
      isOrganizationTrail: true,
      includeGlobalServiceEvents: true,
      enableLogFileValidation: true,
      // 管理イベント全部＋フォームのバケットの S3 データイベント（計画 §10 監査。メンバーアカウントの SCP は PutEventSelectors を拒否するため、記録は組織の証跡＝管理アカウントで行う）
      advancedEventSelectors: [
        { name: 'management', fieldSelectors: [{ field: 'eventCategory', equalTo: ['Management'] }] },
        {
          name: 'forms-s3-data',
          fieldSelectors: [
            { field: 'eventCategory', equalTo: ['Data'] },
            { field: 'resources.type', equalTo: ['AWS::S3::Object'] },
            { field: 'resources.ARN', startsWith: (['stg', 'prod'] as const).map((e) => `arn:aws:s3:::${formsBucketName(e)}/`) },
          ],
        },
      ],
    });
    trail.node.addDependency(bucket.policy!);

    // 改ざん検知（EventBridge → SNS）。home リージョン（東京）の API 呼び出しを対象にする。
    const topic = alertTopic(this, 'TamperTopic', 'afrocms-mgmt-tamper', props.alertEmail);
    new events.Rule(this, 'TrailTamperRule', {
      ruleName: 'afrocms-mgmt-trail-tamper',
      eventPattern: {
        source: ['aws.cloudtrail'],
        detailType: ['AWS API Call via CloudTrail'],
        detail: {
          eventSource: ['cloudtrail.amazonaws.com'],
          eventName: ['StopLogging', 'DeleteTrail', 'UpdateTrail', 'PutEventSelectors'],
        },
      },
      targets: [new targets.SnsTopic(topic)],
    });
    new events.Rule(this, 'TrailBucketTamperRule', {
      ruleName: 'afrocms-mgmt-trail-bucket-tamper',
      eventPattern: {
        source: ['aws.s3'],
        detailType: ['AWS API Call via CloudTrail'],
        detail: {
          eventSource: ['s3.amazonaws.com'],
          eventName: ['PutBucketPolicy', 'DeleteBucketPolicy', 'PutBucketLifecycle', 'PutBucketLifecycleConfiguration', 'DeleteBucket', 'PutBucketVersioning'],
          requestParameters: { bucketName: [TRAIL_BUCKET] },
        },
      },
      targets: [new targets.SnsTopic(topic)],
    });
  }
}
