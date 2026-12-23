import { CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import type { StackProps } from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as targets from 'aws-cdk-lib/aws-route53-targets';
import * as s3 from 'aws-cdk-lib/aws-s3';
import type { Construct } from 'constructs';
import { SITE_DOMAIN, siteHost, lpBucketName } from '../names.ts';

/**
 * 製品ドメイン（afroaicms.ai。登録はムームードメインのまま・ネームサーバだけ Route 53 へ。ユーザー決定 2026-12-23）。
 * ゾーンだけを先に作る（ネームサーバの切り替え前に証明書を作ると DNS 検証が終わらずスタックが止まるため、LP とは別スタック）。
 * ゾーンは RETAIN（作り直すとネームサーバが変わり、登録業者側の設定をやり直すことになる）。
 */
export class SiteDnsStack extends Stack {
  readonly zone: route53.PublicHostedZone;
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);
    this.zone = new route53.PublicHostedZone(this, 'Zone', {
      zoneName: SITE_DOMAIN,
      comment: 'afro-cms product domain (registrar: muumuu-domain; NS delegated to Route 53)',
    });
    this.zone.applyRemovalPolicy(RemovalPolicy.RETAIN);
    new CfnOutput(this, 'ZoneId', { value: this.zone.hostedZoneId });
    new CfnOutput(this, 'NameServers', { value: Stack.of(this).toJsonString(this.zone.hostedZoneNameServers) });
  }
}

// トップ（afroaicms.ai）へのアクセスは www へ恒久転送する（LP の正の URL は www）
const REDIRECT_APEX_FN = `function handler(event) {
  var req = event.request;
  var host = (req.headers.host && req.headers.host.value) || '';
  if (host === '${SITE_DOMAIN}') {
    var qs = Object.keys(req.querystring).map(function (k) {
      var v = req.querystring[k];
      return v.value ? k + '=' + v.value : k;
    }).join('&');
    return { statusCode: 301, statusDescription: 'Moved Permanently',
      headers: { location: { value: 'https://${siteHost('www')}' + req.uri + (qs ? '?' + qs : '') } } };
  }
  return req;
}`;

export interface SiteLpStackProps extends StackProps {
  zone: route53.IHostedZone;
}

/**
 * LP（紹介ページ）の配信。www.afroaicms.ai が正、afroaicms.ai は www へ転送。
 *  - 証明書は us-east-1（CloudFront の条件）。afroaicms.ai・www・cms（cms は AWS 本番の CMS 画面をつなぐときに使う）
 *  - 中身は afro-cms-demo の lp/ と public/media の動画（scripts/publish-lp.mjs で同期）。個人情報なし
 *  - 検索除け（X-Robots-Tag: noindex）を付けたまま公開する（文言の根拠確認・問い合わせ方法が未決のため）
 *  - WAF は付けない（静的ファイルのみ・継続費用を増やさない）
 */
export class SiteLpStack extends Stack {
  constructor(scope: Construct, id: string, props: SiteLpStackProps) {
    super(scope, id, props);
    const apex = SITE_DOMAIN;
    const www = siteHost('www');

    const cert = new acm.Certificate(this, 'Cert', {
      domainName: apex,
      subjectAlternativeNames: [www, siteHost('cms')],
      validation: acm.CertificateValidation.fromDns(props.zone),
    });
    cert.applyRemovalPolicy(RemovalPolicy.RETAIN);

    const bucket = new s3.Bucket(this, 'Bucket', {
      bucketName: lpBucketName(),
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      versioned: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      lifecycleRules: [{ noncurrentVersionExpiration: Duration.days(30), abortIncompleteMultipartUploadAfter: Duration.days(7) }],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const headers = new cloudfront.ResponseHeadersPolicy(this, 'Headers', {
      responseHeadersPolicyName: 'afrocms-prod-lp-security-headers',
      securityHeadersBehavior: {
        strictTransportSecurity: { accessControlMaxAge: Duration.days(365), includeSubdomains: false, override: true },
        contentTypeOptions: { override: true },
        referrerPolicy: { referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN, override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
      },
      customHeadersBehavior: {
        customHeaders: [{ header: 'X-Robots-Tag', value: 'noindex, nofollow', override: true }],
      },
    });

    const redirect = new cloudfront.Function(this, 'RedirectApex', {
      functionName: 'afrocms-prod-lp-redirect-apex',
      code: cloudfront.FunctionCode.fromInline(REDIRECT_APEX_FN),
      runtime: cloudfront.FunctionRuntime.JS_2_0,
    });

    const dist = new cloudfront.Distribution(this, 'Dist', {
      comment: 'afro-cms prod LP (www.afroaicms.ai)',
      domainNames: [apex, www],
      certificate: cert,
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      defaultRootObject: 'index.html',
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(bucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        compress: true,
        responseHeadersPolicy: headers,
        functionAssociations: [{ function: redirect, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
      },
      errorResponses: [403, 404].map((c) => ({ httpStatus: c, responseHttpStatus: 404, responsePagePath: '/index.html', ttl: Duration.seconds(60) })),
      priceClass: cloudfront.PriceClass.PRICE_CLASS_200,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      enableIpv6: true,
    });
    dist.applyRemovalPolicy(RemovalPolicy.RETAIN);

    const target = route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(dist));
    for (const [id, name] of [['Apex', apex], ['Www', www]] as const) {
      new route53.ARecord(this, `A-${id}`, { zone: props.zone, recordName: name, target });
      new route53.AaaaRecord(this, `AAAA-${id}`, { zone: props.zone, recordName: name, target });
    }

    new CfnOutput(this, 'BucketName', { value: bucket.bucketName });
    new CfnOutput(this, 'DistId', { value: dist.distributionId });
    new CfnOutput(this, 'DistDomain', { value: dist.distributionDomainName });
    new CfnOutput(this, 'CertArn', { value: cert.certificateArn });
  }
}
