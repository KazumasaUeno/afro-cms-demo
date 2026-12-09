/** SitePublisher の Port と型（LIVE_STAGES_5_8_DATA §6.2） */
export interface AwsTarget { region: string; bucket: string; prefix: string; distributionId: string; roleArn: string }
export interface PublishTarget { mode: 'dryrun' | 'verifying' | 'aws'; aws?: AwsTarget }
export interface PutMeta { publishSeq: number }
export interface PutResult { skipped?: 'older' }
export interface SitePublisher {
  readonly mode: 'dryrun' | 'aws';
  put(key: string, body: Buffer, contentType: string, cacheControl: string, meta: PutMeta): Promise<PutResult | void>;
  /** meta.publishSeq より新しい既存は消さない（古い unpublish / delete の遅延・再試行で新しい公開を消さない） */
  remove(key: string, meta: PutMeta): Promise<PutResult | void>;
  invalidate(paths: string[], jobId: string, opts?: { all?: boolean }): Promise<void>;
}
