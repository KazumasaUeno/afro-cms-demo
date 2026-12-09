/**
 * 公開 Port（U-P。LIVE_STAGES_5_8_DATA §6.2）。DryRun が既定。
 * AwsPublisher は publishTargets.mode='aws' かつ環境変数 CMS_PUBLISH_MODE='aws' の両方があるときだけ（O17）。
 */
import { AwsPublisher, type LoadSdk } from './aws';
import { DryRunPublisher, type DryRunStorage } from './dryrun';
import type { AwsTarget, PublishTarget, SitePublisher } from './types';

export { AwsPublisher, DryRunPublisher };
export * from './keys';
export type { AwsTarget, PublishTarget, SitePublisher, PutMeta, PutResult } from './types';

/** publishTargets の aws 保存形の検査。audience は持たない（ST-02）。prefix は空不可（ST-04） */
export function validateAwsTarget(a: unknown): AwsTarget {
  if (!a || typeof a !== 'object') throw new Error('aws target required');
  const o = a as Record<string, unknown>;
  if ('audience' in o) throw new Error('audience must not be stored');
  const allowed = ['region', 'bucket', 'prefix', 'distributionId', 'roleArn'];
  for (const k of Object.keys(o)) if (!allowed.includes(k)) throw new Error(`unknown key: ${k}`);
  const s = (k: string) => { if (typeof o[k] !== 'string' || !o[k]) throw new Error(`${k} required`); return o[k] as string; };
  const prefix = s('prefix');
  if (!/^[a-z0-9][a-z0-9/-]{0,100}\/$/.test(prefix)) throw new Error('invalid prefix');
  const roleArn = s('roleArn');
  if (!/^arn:aws:iam::\d{12}:role\/[\w+=,.@/-]{1,128}$/.test(roleArn)) throw new Error('invalid roleArn');
  return { region: s('region'), bucket: s('bucket'), prefix, distributionId: s('distributionId'), roleArn };
}

export interface PublisherDeps { storage: DryRunStorage; loadSdk?: LoadSdk; getIdToken: (audience: string) => Promise<string> }

export function selectPublisher(o: { pid: string; jobId: string; target?: PublishTarget; env: Record<string, string | undefined>; deps: PublisherDeps }): SitePublisher {
  if (o.target?.mode === 'aws' && o.env.CMS_PUBLISH_MODE === 'aws') {
    return new AwsPublisher({ pid: o.pid, cfg: validateAwsTarget(o.target.aws), loadSdk: o.deps.loadSdk, getIdToken: o.deps.getIdToken });
  }
  return new DryRunPublisher({ pid: o.pid, jobId: o.jobId, storage: o.deps.storage });
}
