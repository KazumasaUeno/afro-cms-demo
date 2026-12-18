import { Aspects, CfnResource, Tags } from 'aws-cdk-lib';
import type { IAspect, Stack } from 'aws-cdk-lib';
import type { IConstruct } from 'constructs';

/** ツリー内の全 AWS::IAM::Role（CDK 自動生成のカスタムリソースのロールを含む）に permissions boundary を付ける。 */
export class BoundaryAspect implements IAspect {
  private readonly arn: string;
  private readonly dependsOn?: CfnResource;
  constructor(arn: string, dependsOn?: CfnResource) {
    this.arn = arn;
    this.dependsOn = dependsOn;
  }
  visit(node: IConstruct): void {
    // CfnRole だけでなく、CDK の CustomResourceProvider が作る素の CfnResource(AWS::IAM::Role) も対象にする
    if (node instanceof CfnResource && node.cfnResourceType === 'AWS::IAM::Role') {
      node.addPropertyOverride('PermissionsBoundary', this.arn);
      if (this.dependsOn && node !== this.dependsOn) node.addResourceDependency(this.dependsOn);
    }
  }
}

export function applyTags(stack: Stack, tags: Record<string, string>): void {
  for (const [k, v] of Object.entries(tags)) Tags.of(stack).add(k, v);
}

export function applyBoundary(stack: Stack, arn: string, dependsOn?: CfnResource): void {
  Aspects.of(stack).add(new BoundaryAspect(arn, dependsOn));
}
