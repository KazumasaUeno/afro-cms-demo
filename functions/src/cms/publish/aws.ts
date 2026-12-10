/**
 * AwsPublisher（LIVE_STAGES_5_8_DATA §6.6。ST-02 / ST-04 / ST-22 / ST-23 / ST-24）。
 * - AWS SDK v3 はこのファイルの動的 import だけで読む（functions/src/index.ts から静的に辿れない）
 * - 認証: SA の ID トークン（audience は pid から毎回組み立て）→ STS AssumeRoleWithWebIdentity（900 秒）。長期鍵なし
 * - ACL は使わない（ACL 操作・ACL 引数なし）
 * - 古い内容で上書きしない: HeadObject の cms-publish-seq を比べ、PutObject は条件付き（既存あり=IfMatch ETag／無い=IfNoneMatch *）。
 *   HEAD の 403 は「無い（ListBucket 無し）」として IfNoneMatch * で書く。GetObject 権限が無く既存があると 412 で止まる（黙って上書きしない）
 * - ログはキーと pid のハッシュだけ（本文・キーそのものを出さない）
 */
import crypto from 'node:crypto';
import { functionsLogger, type AiLogger } from '../../ai/log';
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
  log?: Pick<AiLogger, 'warn'>;
}

interface Session { s3: any; cf: any; sdk: AwsSdk; expiresAt: number }
type Head = { state: 'found'; seq: number | null; etag: string | null } | { state: 'absent' } | { state: 'forbidden' };

const h12 = (v: string) => crypto.createHash('sha256').update(v).digest('hex').slice(0, 12);
const statusOf = (e: any): number | undefined => e?.$metadata?.httpStatusCode;
const isPrecondition = (e: any) => statusOf(e) === 412 || statusOf(e) === 409 || e?.name === 'PreconditionFailed' || e?.name === 'ConditionalRequestConflict';

/** CloudFront の CallerReference: jobId と Paths から決める（同じ batch の再送は既存を返し、中身が違えば別参照になる） */
export function invalidationCallerRef(jobId: string, items: readonly string[]): string {
  return `${jobId}-${crypto.createHash('sha256').update(items.join('\n')).digest('hex').slice(0, 16)}`;
}

export class AwsPublisher implements SitePublisher {
  readonly mode = 'aws' as const;
  private readonly pid: string;
  private readonly cfg: AwsTarget;
  private readonly loadSdk: LoadSdk;
  private readonly getIdToken: (audience: string) => Promise<string>;
  private readonly log: Pick<AiLogger, 'warn'>;
  private session: Session | null = null;

  constructor(o: AwsPublisherOpts) {
    this.pid = o.pid;
    this.cfg = o.cfg;
    this.loadSdk = o.loadSdk ?? defaultLoadSdk;
    this.getIdToken = o.getIdToken;
    this.log = o.log ?? functionsLogger;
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

  /** prefix 付きの完全キーでも相対キーでも受け、CMS パス検査後に prefix 付きの完全キーを返す（prefix は許可ルートと同名にできない） */
  private fullKey(key: string): string {
    if (key.startsWith(this.cfg.prefix)) { stripPrefix(key, this.cfg.prefix); return key; }
    assertKeyAllowed(key);
    return this.cfg.prefix + key;
  }

  private warn(event: string, full: string, extra: Record<string, unknown> = {}): void {
    this.log.warn(event, { event, keyHash: h12(full), pidHash: h12(this.pid), ...extra });
  }

  private async head(s: Session, full: string): Promise<Head> {
    try {
      const h = await s.s3.send(new s.sdk.s3.HeadObjectCommand({ Bucket: this.cfg.bucket, Key: full }));
      const v = Number(h?.Metadata?.['cms-publish-seq']);
      return { state: 'found', seq: Number.isFinite(v) ? v : null, etag: typeof h?.ETag === 'string' ? h.ETag : null };
    } catch (e: any) {
      const code = statusOf(e);
      if (code === 404 || e?.name === 'NotFound') return { state: 'absent' };
      if (code === 403) { this.warn('cms.deliver.head-forbidden', full); return { state: 'forbidden' }; }
      throw e;
    }
  }

  async put(key: string, body: Buffer, contentType: string, cacheControl: string, meta: PutMeta): Promise<PutResult> {
    const full = this.fullKey(key);
    assertContentType(contentType);
    const s = await this.open();
    for (let attempt = 0; attempt < 2; attempt++) {
      const h = await this.head(s, full);
      if (h.state === 'found' && h.seq !== null && h.seq > meta.publishSeq) {
        this.warn('cms.deliver.skip-older', full, { existingSeq: h.seq, publishSeq: meta.publishSeq });
        return { skipped: 'older' };
      }
      // 403 は「無い」扱い。ただし IfNoneMatch * で書くので、実は在る（GetObject 権限なし）なら 412 で止まる
      const cond = h.state === 'found' ? (h.etag ? { IfMatch: h.etag } : {}) : { IfNoneMatch: '*' };
      try {
        await s.s3.send(new s.sdk.s3.PutObjectCommand({
          Bucket: this.cfg.bucket, Key: full, Body: body, ContentType: contentType, CacheControl: cacheControl,
          Metadata: { 'cms-publish-seq': String(meta.publishSeq) }, ...cond,
        }));
        return {};
      } catch (e: any) {
        if (!isPrecondition(e)) throw e;
        this.warn('cms.deliver.put-conflict', full, { attempt, headState: h.state });
      }
    }
    throw new Error('cms.deliver.put-conflict');
  }

  async remove(key: string, meta: PutMeta): Promise<PutResult> {
    const full = this.fullKey(key);
    if (!meta || !Number.isFinite(meta.publishSeq)) throw new Error('publishSeq required');
    const s = await this.open();
    const h = await this.head(s, full);
    if (h.state === 'found' && h.seq !== null && h.seq > meta.publishSeq) {
      this.warn('cms.deliver.skip-older', full, { existingSeq: h.seq, publishSeq: meta.publishSeq, op: 'remove' });
      return { skipped: 'older' };
    }
    await s.s3.send(new s.sdk.s3.DeleteObjectCommand({ Bucket: this.cfg.bucket, Key: full }));
    return {};
  }

  async invalidate(paths: string[], jobId: string, opts: { all?: boolean } = {}): Promise<void> {
    const items = capInvalidation(paths, opts);
    if (items.length === 0) return;
    const s = await this.open();
    await s.cf.send(new s.sdk.cloudfront.CreateInvalidationCommand({
      DistributionId: this.cfg.distributionId,
      InvalidationBatch: { CallerReference: invalidationCallerRef(jobId, items), Paths: { Quantity: items.length, Items: items } },
    }));
  }
}
