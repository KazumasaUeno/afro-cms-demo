import { App } from 'aws-cdk-lib';
import type { Stack } from 'aws-cdk-lib';
import { ACCOUNTS, TOKYO, VIRGINIA, alertEmail, baseTags, stackName } from './config.ts';
import type { EnvName } from './config.ts';
import { applyTags } from './aspects.ts';
import { MgmtTrailStack } from './stacks/mgmt-trail-stack.ts';
import { MgmtGovernanceStack } from './stacks/mgmt-governance-stack.ts';
import { StgBaselineStack } from './stacks/stg-baseline-stack.ts';
import { ProdBaselineStack } from './stacks/prod-baseline-stack.ts';
import { ProdProbeStack } from './stacks/prod-probe-stack.ts';

export interface BuildOptions {
  envs: EnvName[];
  /** プロファイルから解決されたアカウント（CDK_DEFAULT_ACCOUNT）。あれば環境のアカウントと一致しなければ失敗。 */
  callerAccount?: string;
  allowPlaceholderEmail: boolean;
  expireAfter?: string;
}

/** 環境ごとに、呼び出し元のアカウントが期待値と一致することを検証してからスタックを作る（R-8 の取り違え防止）。 */
export function build(app: App, opts: BuildOptions): Stack[] {
  const stacks: Stack[] = [];
  for (const env of opts.envs) {
    if (opts.callerAccount && opts.callerAccount !== ACCOUNTS[env]) {
      throw new Error(`アカウント不一致: env=${env} は ${ACCOUNTS[env]} 用ですが、現在の認証は ${opts.callerAccount} です。中止します。`);
    }
  }
  const expire = opts.expireAfter ?? '2027-01-31';
  for (const env of opts.envs) {
    const account = ACCOUNTS[env];
    const tokyo = { account, region: TOKYO };
    if (env === 'mgmt') {
      const email = alertEmail(opts.allowPlaceholderEmail);
      const t = new MgmtTrailStack(app, stackName('mgmt', 'trail'), { env: tokyo, terminationProtection: true, alertEmail: email });
      applyTags(t, baseTags('mgmt', false));
      const g = new MgmtGovernanceStack(app, stackName('mgmt', 'governance'), { env: { account, region: VIRGINIA }, terminationProtection: true, alertEmail: email });
      applyTags(g, baseTags('mgmt', false));
      stacks.push(t, g);
    } else if (env === 'stg') {
      const s = new StgBaselineStack(app, stackName('stg', 'baseline'), { env: tokyo, terminationProtection: true, alertEmail: alertEmail(opts.allowPlaceholderEmail) });
      applyTags(s, baseTags('stg', false));
      stacks.push(s);
    } else {
      const p = new ProdBaselineStack(app, stackName('prod', 'baseline'), { env: tokyo, terminationProtection: true, alertEmail: alertEmail(opts.allowPlaceholderEmail) });
      applyTags(p, baseTags('prod', false));
      const c = new ProdProbeStack(app, stackName('prod', 'probe'), { env: tokyo });
      applyTags(c, baseTags('prod', true, expire));
      stacks.push(p, c);
    }
  }
  return stacks;
}
