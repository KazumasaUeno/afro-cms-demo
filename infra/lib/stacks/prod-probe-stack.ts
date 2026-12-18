import { RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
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
    new s3.Bucket(this, 'Bucket', {
      bucketName: `afrocms-prod-probe-966038456814-apne1`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    new sqs.Queue(this, 'Queue', { queueName: 'afrocms-prod-probe-queue', enforceSSL: true, removalPolicy: RemovalPolicy.DESTROY });
  }
}
