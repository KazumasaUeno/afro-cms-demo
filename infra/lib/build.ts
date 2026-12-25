import { App } from 'aws-cdk-lib';
import type { Stack } from 'aws-cdk-lib';
import { ACCOUNTS, TOKYO, VIRGINIA, alertEmail, alertEmails, deployVar, baseTags, stackName } from './config.ts';
import type { EnvName } from './config.ts';
import { applyTags } from './aspects.ts';
import { MgmtTrailStack } from './stacks/mgmt-trail-stack.ts';
import { MgmtGovernanceStack } from './stacks/mgmt-governance-stack.ts';
import { StgBaselineStack } from './stacks/stg-baseline-stack.ts';
import { ProdBaselineStack } from './stacks/prod-baseline-stack.ts';
import { ProdProbeStack } from './stacks/prod-probe-stack.ts';
import { DataStack } from './stacks/data-stack.ts';
import { AccessStack } from './stacks/access-stack.ts';
import { AuthStack } from './stacks/auth-stack.ts';
import { PlatformStack } from './stacks/platform-stack.ts';
import { EdgeStack } from './stacks/edge-stack.ts';
import { ApiStack } from './stacks/api-stack.ts';
import { setAllowStubCode } from './constructs/fn.ts';
import { boundaryArn } from './policies/stg-boundary.ts';
import { applyBoundary } from './aspects.ts';
import type { AppEnv } from './names.ts';
import { MIGRATION_CUTOFF_IS_PLACEHOLDER } from './names.ts';

export interface BuildOptions {
  envs: EnvName[];
  /** プロファイルから解決されたアカウント（CDK_DEFAULT_ACCOUNT）。あれば環境のアカウントと一致しなければ失敗。 */
  callerAccount?: string;
  allowPlaceholderEmail: boolean;
  expireAfter?: string;
  /** prod の U1 本体（data/access/auth/platform）を作るか。既定 false＝prod へは基準線だけ（このランでは prod をデプロイしない）。合成テストと synth-all だけが true にする。 */
  includeProdApp?: boolean;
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
      stacks.push(s, ...appStacks(app, 'stg', tokyo, opts.allowPlaceholderEmail));
    } else {
      const p = new ProdBaselineStack(app, stackName('prod', 'baseline'), { env: tokyo, terminationProtection: true, alertEmail: alertEmail(opts.allowPlaceholderEmail) });
      applyTags(p, baseTags('prod', false));
      const c = new ProdProbeStack(app, stackName('prod', 'probe'), { env: tokyo });
      applyTags(c, baseTags('prod', true, expire));
      stacks.push(p, c);
      if (opts.includeProdApp) stacks.push(...appStacks(app, 'prod', tokyo, opts.allowPlaceholderEmail));
    }
  }
  return stacks;
}

/** U1 本体の 4 スタック。全 IAM ロールに上限（環境ごとの boundary）・タグ。データ→権限/認証/基盤の順（別スタックは名前で参照し、鍵と通知先だけ直接参照）。 */
function appStacks(app: App, env: AppEnv, tokyo: { account: string; region: string }, synthOnly: boolean): Stack[] {
  if (env === 'prod' && MIGRATION_CUTOFF_IS_PLACEHOLDER && !synthOnly) throw new Error('prod: 移行ロールの T_switch が仮の値です（runbook で確定して names.ts を更新するまで prod は合成のみ）');
  const prodLike = env === 'prod';
  setAllowStubCode(synthOnly); // 合成だけのときは backend の成果物が無くてもスタブで通す（実デプロイでは成果物が無ければ失敗）
  const mk = <T extends Stack>(s: T): T => {
    applyBoundary(s, boundaryArn(env));
    applyTags(s, baseTags(env, false));
    return s;
  };
  const emails = alertEmails(synthOnly); // 実デプロイは環境変数が必須（無いと失敗。レビュー #4）
  const mailFrom = deployVar('AFROCMS_MAIL_FROM', synthOnly);
  const signupUrl = deployVar('AFROCMS_SIGNUP_URL', synthOnly);
  const cmsOrigin = deployVar('AFROCMS_CMS_ORIGIN', synthOnly); // CMS 画面の CloudFront の配信元（edge の出力 Domain-cms から。末尾の / なし）
  if (!/^https:\/\/[a-z0-9.-]+$/.test(cmsOrigin)) throw new Error('AFROCMS_CMS_ORIGIN は https://host の形（パス・末尾スラッシュなし）');
  const data = mk(new DataStack(app, stackName(env, 'data'), { env: tokyo, appEnv: env, terminationProtection: prodLike, alertEmails: emails, cmsOrigin }));
  const auth = mk(new AuthStack(app, stackName(env, 'auth'), { env: tokyo, appEnv: env, terminationProtection: prodLike, alertTopic: data.alertTopic, mailFrom }));
  const access = mk(new AccessStack(app, stackName(env, 'access'), {
    env: tokyo, appEnv: env, terminationProtection: prodLike, keyArn: data.key.keyArn, alertTopic: data.alertTopic,
    userPoolId: auth.pool.userPoolId, userPoolArn: auth.pool.userPoolArn, mainStreamArn: data.tables.main.tableStreamArn!, auditStreamArn: data.tables.audit.tableStreamArn!, appClientId: auth.appClient.userPoolClientId, mailFrom, signupUrl,
  }));
  const platform = mk(new PlatformStack(app, stackName(env, 'platform'), { env: tokyo, appEnv: env, terminationProtection: prodLike, alertTopic: data.alertTopic }));
  platform.addStackDependency(access); // 毎時ジョブの実行先（api-admin）が先にあること
  // 配信（us-east-1。CloudFront の WAF はここにしか置けない）と HTTP API（認証のプールに依存）。edge は固定アドレスなので終了保護を両環境で付ける（D-32・D-34）
  const edge = mk(new EdgeStack(app, stackName(env, 'edge'), { env: { account: tokyo.account, region: VIRGINIA }, appEnv: env, terminationProtection: true }));
  const api = mk(new ApiStack(app, stackName(env, 'api'), {
    env: tokyo, appEnv: env, terminationProtection: prodLike, userPoolId: auth.pool.userPoolId, appClientId: auth.appClient.userPoolClientId, alertTopic: data.alertTopic,
    identityFn: access.identityFn, adminFn: access.adminFn, cmsFn: access.cmsFn, cmsOrigin,
  }));
  return [data, access, auth, platform, edge, api];
}
