import type { App, Stack } from 'aws-cdk-lib';
import { ACCOUNTS, TOKYO, baseTags } from './config.ts';
import { applyBoundary, applyTags } from './aspects.ts';
import { stgBoundaryArn } from './policies/stg-boundary.ts';
import { Spike1Txn, Spike2LeadingKeys, Spike3Events, Spike4Cognito, Spike5AppendOnly, Spike6CustomAuth } from './stacks/spike-stacks.ts';

export const SPIKES = {
  spk1: { name: 'afrocms-stg-spk1-txn', ctor: Spike1Txn },
  spk2: { name: 'afrocms-stg-spk2-leadingkeys', ctor: Spike2LeadingKeys },
  spk3: { name: 'afrocms-stg-spk3-events', ctor: Spike3Events },
  spk4: { name: 'afrocms-stg-spk4-cognito', ctor: Spike4Cognito },
  spk5: { name: 'afrocms-stg-spk5-appendonly', ctor: Spike5AppendOnly },
  spk6: { name: 'afrocms-stg-spk6-customauth', ctor: Spike6CustomAuth },
} as const;
export type SpikeKey = keyof typeof SPIKES;

/** 試作スタックを 1 本作る（stg のみ。全 IAM ロールに上限・使い捨てタグ）。 */
export function buildSpike(app: App, key: SpikeKey, opts: { callerAccount?: string; expireAfter?: string } = {}): Stack {
  if (opts.callerAccount && opts.callerAccount !== ACCOUNTS.stg) {
    throw new Error(`アカウント不一致: 試作は stg(${ACCOUNTS.stg}) のみ。現在の認証は ${opts.callerAccount}。中止します。`);
  }
  const s = SPIKES[key];
  const stack = new s.ctor(app, s.name, { env: { account: ACCOUNTS.stg, region: TOKYO } });
  applyBoundary(stack, stgBoundaryArn());
  applyTags(stack, baseTags('stg', true, opts.expireAfter ?? '2026-12-24'));
  return stack;
}
