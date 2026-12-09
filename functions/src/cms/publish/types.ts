/** SitePublisher の Port と型（LIVE_STAGES_5_8_DATA §6.2） */
export interface AwsTarget { region: string; bucket: string; prefix: string; distributionId: string; roleArn: string }
export interface PublishTarget { mode: 'dryrun' | 'verifying' | 'aws'; aws?: AwsTarget }
export interface PutMeta { publishSeq: number }
export interface PutResult { skipped?: 'older' }
export interface SitePublisher {
  readonly mode: 'dryrun' | 'aws';
  put(key: string, body: Buffer, contentType: string, cacheControl: string, meta: PutMeta): Promise<PutResult | void>;
  remove(key: string): Promise<void>;
  invalidate(paths: string[], jobId: string, opts?: { all?: boolean }): Promise<void>;
}
