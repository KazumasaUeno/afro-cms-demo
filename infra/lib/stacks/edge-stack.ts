import { CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as wafv2 from 'aws-cdk-lib/aws-wafv2';
import type { Construct } from 'constructs';
import { FORM_INTAKE_RATE_LIMIT_PER_5MIN, WEB_RATE_LIMIT_PER_5MIN, pfx, webBucketName } from '../names.ts';
import type { AppEnv, WebKind } from '../names.ts';

export interface EdgeStackProps extends StackProps {
  appEnv: AppEnv;
}

const vis = (name: string) => ({ cloudWatchMetricsEnabled: true, metricName: name, sampledRequestsEnabled: true });
const rateRule = (name: string, priority: number, limit: number, metric: string): wafv2.CfnWebACL.RuleProperty => ({
  name,
  priority,
  statement: { rateBasedStatement: { limit, aggregateKeyType: 'IP', evaluationWindowSec: 300 } },
  action: { count: {} }, // COUNT で始める（止めるのは実測の後。REQ-AWS-801）
  visibilityConfig: vis(metric),
});

/**
 * U1 配信（us-east-1。CloudFront の WAF はここにしか置けない）:
 *  - CMS 画面（D-32）とアバター枠（D-34）の CloudFront。RETAIN（作り直さない＝初期アドレスを固定）・初期ドメインのまま・OAC で非公開バケットを読む
 *  - CloudFront 用 WebACL（COUNT）。フォーム受付口用の WebACL の枠（回数制限だけ・COUNT。何にも付けない＝U3f が付ける）
 * 配信元バケットは CloudFront の OAC と同じスタックに置く（別リージョンのスタックとの循環・クロスリージョン参照を避ける）。中身は静的ファイルのみ（個人情報なし）。
 */
export class EdgeStack extends Stack {
  readonly distributions: Record<WebKind, cloudfront.Distribution>;
  constructor(scope: Construct, id: string, props: EdgeStackProps) {
    super(scope, id, props);
    const env = props.appEnv;
    const p = pfx(env);

    // ---- WebACL（CLOUDFRONT スコープ。COUNT のみ）
    const webAcl = new wafv2.CfnWebACL(this, 'WebAcl', {
      name: `${p}-web-acl`,
      scope: 'CLOUDFRONT',
      defaultAction: { allow: {} },
      visibilityConfig: vis(`${p}-web-acl`),
      rules: [
        rateRule('WebIpRateLimit', 0, WEB_RATE_LIMIT_PER_5MIN, `${p}-web-ip-rate`),
        {
          name: 'AwsCommonRules',
          priority: 1,
          statement: { managedRuleGroupStatement: { vendorName: 'AWS', name: 'AWSManagedRulesCommonRuleSet' } },
          overrideAction: { count: {} }, // グループの中の BLOCK を COUNT に落とす
          visibilityConfig: vis(`${p}-web-common`),
        },
      ],
    });
    const formAcl = new wafv2.CfnWebACL(this, 'FormIntakeAcl', {
      name: `${p}-form-intake-acl`,
      scope: 'CLOUDFRONT',
      defaultAction: { allow: {} },
      visibilityConfig: vis(`${p}-form-intake-acl`),
      rules: [rateRule('FormIpRateLimit', 0, FORM_INTAKE_RATE_LIMIT_PER_5MIN, `${p}-form-ip-rate`)],
    });

    // ---- 配信（kind ごとに 1 組）
    const mk = (kind: WebKind): cloudfront.Distribution => {
      const bucket = new s3.Bucket(this, `Bucket-${kind}`, {
        bucketName: webBucketName(env, kind),
        blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
        enforceSSL: true,
        encryption: s3.BucketEncryption.S3_MANAGED, // 公開の静的ファイルのみ。OAC は SSE-S3 をそのまま読める
        versioned: true,
        objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
        lifecycleRules: [{ noncurrentVersionExpiration: Duration.days(30), abortIncompleteMultipartUploadAfter: Duration.days(7) }],
        removalPolicy: RemovalPolicy.RETAIN, // 配信と同じ寿命（stg も。破棄は手で）
      });
      const headers = new cloudfront.ResponseHeadersPolicy(this, `Headers-${kind}`, {
        responseHeadersPolicyName: `${p}-${kind}-security-headers`,
        securityHeadersBehavior: {
          strictTransportSecurity: { accessControlMaxAge: Duration.days(365), includeSubdomains: true, override: true },
          contentTypeOptions: { override: true },
          referrerPolicy: { referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN, override: true },
          // 画面は埋め込み禁止。枠（アバター）は顧客サイトの iframe に載るので X-Frame-Options を付けない（CSP は画面側の meta。メモ参照）
          ...(kind === 'cms' ? { frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true } } : {}),
        },
      });
      const dist = new cloudfront.Distribution(this, `Dist-${kind}`, {
        comment: `afro-cms ${env} ${kind} (D-${kind === 'cms' ? '32' : '34'})`,
        defaultRootObject: 'index.html',
        defaultBehavior: {
          origin: origins.S3BucketOrigin.withOriginAccessControl(bucket),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
          cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
          compress: true,
          responseHeadersPolicy: headers,
        },
        errorResponses: [403, 404].map((c) => ({ httpStatus: c, responseHttpStatus: 200, responsePagePath: '/index.html', ttl: Duration.seconds(10) })), // SPA の画面遷移
        priceClass: cloudfront.PriceClass.PRICE_CLASS_200, // 日本を含む
        httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
        enableIpv6: true,
        webAclId: webAcl.attrArn,
        // 既定の *.cloudfront.net 証明書（独自ドメインは後で決める。D-32）
      });
      dist.applyRemovalPolicy(RemovalPolicy.RETAIN);
      new CfnOutput(this, `Domain-${kind}`, { value: dist.distributionDomainName });
      new CfnOutput(this, `DistId-${kind}`, { value: dist.distributionId });
      return dist;
    };
    this.distributions = { cms: mk('cms'), frame: mk('frame') };
    new CfnOutput(this, 'FormIntakeAclArn', { value: formAcl.attrArn });
  }
}
