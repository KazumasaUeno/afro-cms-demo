// 製品ドメイン（afroaicms.ai）のゾーンと LP の合成テスト。0 件ヒットは失敗。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { build } from '../lib/build.ts';
import { VIRGINIA } from '../lib/config.ts';
import { SITE_DOMAIN, lpBucketName } from '../lib/names.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const built = build(new App(), { envs: ['mgmt', 'stg', 'prod'], allowPlaceholderEmail: true, includeProdApp: true });
const get = (n: string) => {
  const s = built.find((x) => x.stackName === n);
  assert.ok(s, n);
  return { s, t: Template.fromStack(s).toJSON() as Json };
};
const res = (t: Json, type: string): Json[] => Object.values<Json>(t.Resources).filter((r) => r.Type === type);

test('dns: prod の us-east-1・ゾーン 1 つ（afroaicms.ai）・RETAIN・終了保護。stg/mgmt には無い', () => {
  const { s, t } = get('afrocms-prod-dns');
  assert.equal(s.region, VIRGINIA);
  assert.equal(s.terminationProtection, true);
  const z = res(t, 'AWS::Route53::HostedZone');
  assert.equal(z.length, 1);
  assert.equal(z[0].Properties.Name, `${SITE_DOMAIN}.`);
  assert.equal(z[0].DeletionPolicy, 'Retain');
  assert.equal(built.filter((x) => /-(dns|lp)$/.test(x.stackName)).length, 2);
});

test('lp: 証明書（apex・app・DNS 検証）・CloudFront は別名 apex だけ・TLS1.2・OAC・noindex・A/AAAA 各 1 件・www なし・RETAIN', () => {
  const { s, t } = get('afrocms-prod-lp');
  assert.equal(s.region, VIRGINIA);
  assert.equal(s.terminationProtection, true);
  const [c] = res(t, 'AWS::CertificateManager::Certificate');
  assert.equal(c.Properties.DomainName, SITE_DOMAIN);
  assert.deepEqual(c.Properties.SubjectAlternativeNames, [`app.${SITE_DOMAIN}`]);
  assert.equal(c.Properties.ValidationMethod, 'DNS');
  const ds = res(t, 'AWS::CloudFront::Distribution');
  assert.equal(ds.length, 1);
  const d = ds[0].Properties.DistributionConfig;
  assert.deepEqual(d.Aliases, [SITE_DOMAIN]);
  assert.equal(d.ViewerCertificate.MinimumProtocolVersion, 'TLSv1.2_2021');
  assert.equal(d.ViewerCertificate.SslSupportMethod, 'sni-only');
  assert.equal(d.DefaultCacheBehavior.ViewerProtocolPolicy, 'redirect-to-https');
  assert.equal(d.DefaultCacheBehavior.FunctionAssociations, undefined);
  assert.equal(ds[0].DeletionPolicy, 'Retain');
  assert.equal(res(t, 'AWS::CloudFront::OriginAccessControl').length, 1);
  const [b] = res(t, 'AWS::S3::Bucket');
  assert.equal(b.Properties.BucketName, lpBucketName());
  assert.equal(b.DeletionPolicy, 'Retain');
  assert.deepEqual(b.Properties.PublicAccessBlockConfiguration, { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true });
  const [h] = res(t, 'AWS::CloudFront::ResponseHeadersPolicy');
  assert.match(JSON.stringify(h), /X-Robots-Tag/);
  assert.equal(res(t, 'AWS::CloudFront::Function').length, 0);
  const recs = res(t, 'AWS::Route53::RecordSet');
  assert.equal(recs.filter((r) => r.Properties.Type === 'A').length, 1);
  assert.equal(recs.filter((r) => r.Properties.Type === 'AAAA').length, 1);
  assert.ok(!JSON.stringify(t).includes('www.'), 'www を使わない');
  assert.equal(res(t, 'AWS::IAM::Role').length, 0, 'IAM ロールを作らない');
  assert.equal(res(t, 'AWS::WAFv2::WebACL').length, 0, 'WAF なし（静的・費用を増やさない）');
});
