import { RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import type { Construct } from 'constructs';

/** C: prod の空のダミー（S9 の「stg の主体が入れない」の的）。使い捨て。 */
export class ProdProbeStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);
    new dynamodb.Table(this, 'Table', {
      tableName: 'afrocms-prod-probe-table',
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const bucket = new s3.Bucket(this, 'Bucket', {
      bucketName: `afrocms-prod-probe-966038456814-apne1`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    // C3 の実機確認（任意）: `-c c3=1|2`。CFN 実行ロール経由の呼び出しに aws:CalledVia=cloudformation が付くかを、
    // 「CalledVia が無い／cloudformation でない PutBucketPolicy を拒否」する方針で更新できるかで測る（c3=2 の更新が通れば付く）。
    // DeleteBucketPolicy だけは後始末のため SSO 管理者を除外（人の PutBucketPolicy は拒否＝負の対照）。
    const c3 = this.node.tryGetContext('c3');
    if (c3) {
      const res = [bucket.bucketArn];
      const sso = { 'ArnNotLike': { 'aws:PrincipalArn': 'arn:aws:iam::*:role/aws-reserved/sso.amazonaws.com/*/AWSReservedSSO_*' } };
      const mk = (sid: string, actions: string[], cond: Record<string, Record<string, string | string[]>>) =>
        bucket.addToResourcePolicy(new iam.PolicyStatement({ sid, effect: iam.Effect.DENY, principals: [new iam.AnyPrincipal()], actions, resources: res, conditions: cond }));
      mk('PutNoCalledVia', ['s3:PutBucketPolicy'], { Null: { 'aws:CalledVia': 'true' } });
      mk('PutOtherCalledVia', ['s3:PutBucketPolicy'], { 'ForAnyValue:StringNotEquals': { 'aws:CalledVia': 'cloudformation.amazonaws.com' } });
      mk('DelNoCalledVia', ['s3:DeleteBucketPolicy'], { Null: { 'aws:CalledVia': 'true' }, ...sso });
      mk('DelOtherCalledVia', ['s3:DeleteBucketPolicy'], { 'ForAnyValue:StringNotEquals': { 'aws:CalledVia': 'cloudformation.amazonaws.com' }, ...sso });
      if (String(c3) === '2') mk('Phase2Marker', ['s3:PutBucketWebsite'], { Bool: { 'aws:SecureTransport': 'false' } });
    }
    new sqs.Queue(this, 'Queue', { queueName: 'afrocms-prod-probe-queue', enforceSSL: true, removalPolicy: RemovalPolicy.DESTROY });
  }
}
