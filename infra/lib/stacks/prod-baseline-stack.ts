import { Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';

/** B2: prod の目印のみ。prod の上限・実行ロールの絞りは U1 では入れない（計画 §11。S10 の指摘事項）。 */
export class ProdBaselineStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);
    new ssm.StringParameter(this, 'EnvMarker', { parameterName: '/afrocms/prod/env', stringValue: 'prod' });
  }
}
