/**
 * AwsPublisher（LIVE_STAGES_5_8_DATA §6.6。ST-02 / ST-04 / ST-22 / ST-23 / ST-24）。
 * - AWS SDK v3 はこのファイルの動的 import だけで読む（functions/src/index.ts から静的に辿れない）
 * - 認証: SA の ID トークン（audience は pid から毎回組み立て）→ STS AssumeRoleWithWebIdentity（900 秒）。長期鍵なし
 * - ACL は使わない（ACL 操作・ACL 引数なし）
 */
import { assertContentType, assertKeyAllowed, assertPrefix, buildAudience, capInvalidation, stripPrefix } from './keys';
import type { AwsTarget, PutMeta, PutResult, SitePublisher } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface AwsSdk { s3: any; cloudfront: any; sts: any }
export type LoadSdk = () => Promise<AwsSdk>;

export async function defaultLoadSdk(): Promise<AwsSdk> {
  const [s3, cloudfront, sts] = await Promise.all([
    await import('@aws-sdk/client-s3'),
    await import('@aws-sdk/client-cloudfront'),
    await import('@aws-sdk/client-sts'),
  ]);
  return { s3, cloudfront, sts };
}

export interface AwsPublisherOpts {
  pid: string;
  cfg: AwsTarget;
  loadSdk?: LoadSdk;
  getIdToken: (audience: string) => Promise<string>;
}

interface Session { s3: any; cf: any; sdk: AwsSdk; expiresAt: number }

export class AwsPublisher implements SitePublisher {
  readonly mode = 'aws' as const;
  private readonly pid: string;
  private readonly cfg: AwsTarget;
  private readonly loadSdk: LoadSdk;
  private readonly getIdToken: (audience: string) => Promise<string>;
  private session: Session | null = null;

  constructor(o: AwsPublisherOpts) {
    this.pid = o.pid;
    this.cfg = o.cfg;
    this.loadSdk = o.loadSdk ?? defaultLoadSdk;
    this.getIdToken = o.getIdToken;
    assertPrefix(o.cfg.prefix);
  }

  private async open(): Promise<Session> {
    if (this.session && this.session.expiresAt - Date.now() > 60_000) return this.session;
    const sdk = await this.loadSdk();
    const { region, roleArn } = this.cfg;
    const token = await this.getIdToken(buildAudience(this.pid)); // 保存値の audience は使わない（ST-02）
    const sts = new sdk.sts.STSClient({ region });
    const out = await sts.send(new sdk.sts.AssumeRoleWithWebIdentityCommand({
      RoleArn: roleArn,
      RoleSessionName: `cms-${this.pid}`.replace(/[^\w+=,.@-]/g, '-').slice(0, 64),
      WebIdentityToken: token,
      DurationSeconds: 900,
    }));
    const c = out?.Credentials;
    if (!c) throw new Error('sts: no credentials');
    const credentials = { accessKeyId: c.AccessKeyId, secretAccessKey: c.SecretAccessKey, sessionToken: c.SessionToken, expiration: c.Expiration };
    this.session = {
      sdk,
      s3: new sdk.s3.S3Client({ region, credentials }),
      cf: new sdk.cloudfront.CloudFrontClient({ region: 'us-east-1', credentials }),
      expiresAt: c.Expiration ? new Date(c.Expiration).getTime() : Date.now() + 900_000,
    };
    return this.session;
  }

  /** prefix 付きの完全キーでも相対キーでも受け、CMS パス検査後に prefix 付きの完全キーを返す */
  private fullKey(key: string): string {
    if (key.startsWith(this.cfg.prefix)) { stripPrefix(key, this.cfg.prefix); return key; }
    assertKeyAllowed(key);
    return this.cfg.prefix + key;
  }

  async put(key: string, body: Buffer, contentType: string, cacheControl: string, meta: PutMeta): Promise<PutResult> {
    const full = this.fullKey(key);
    assertContentType(contentType);
    const s = await this.open();
    const bucket = this.cfg.bucket;
    let existing: number | null = null;
    try {
      const h = await s.s3.send(new s.sdk.s3.HeadObjectCommand({ Bucket: bucket, Key: full }));
      const v = Number(h?.Metadata?.['cms-publish-seq']);
      if (Number.isFinite(v)) existing = v;
    } catch (e: any) {
      const code = e?.$metadata?.httpStatusCode;
      if (!(code === 404 || code === 403 || e?.name === 'NotFound')) throw e; // 403/404 は「無い」
    }
    if (existing !== null && existing > meta.publishSeq) return { skipped: 'older' };
    await s.s3.send(new s.sdk.s3.PutObjectCommand({
      Bucket: bucket, Key: full, Body: body, ContentType: contentType, CacheControl: cacheControl,
      Metadata: { 'cms-publish-seq': String(meta.publishSeq) },
    }));
    return {};
  }

  async remove(key: string): Promise<void> {
    const full = this.fullKey(key);
    const s = await this.open();
    await s.s3.send(new s.sdk.s3.DeleteObjectCommand({ Bucket: this.cfg.bucket, Key: full }));
  }

  async invalidate(paths: string[], jobId: string, opts: { all?: boolean } = {}): Promise<void> {
    const items = capInvalidation(paths, opts);
    if (items.length === 0) return;
    const s = await this.open();
    await s.cf.send(new s.sdk.cloudfront.CreateInvalidationCommand({
      DistributionId: this.cfg.distributionId,
      InvalidationBatch: { CallerReference: jobId, Paths: { Quantity: items.length, Items: items } },
    }));
  }
}
