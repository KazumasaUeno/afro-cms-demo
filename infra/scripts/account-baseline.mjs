// S3: アカウント単位の S3 Block Public Access を 4 項目 ON（冪等）。CFN にリソースが無いため例外的にスクリプト管理。
// 使い方: node scripts/account-baseline.mjs --env stg [--apply]   （--apply 無しは確認のみ）
import { execFileSync } from 'node:child_process';

const ACCOUNTS = { mgmt: '431983837826', stg: '226609361066', prod: '966038456814' };
const PROFILES = { mgmt: 'afro-cms', stg: 'afro-cms-stg', prod: 'afro-cms-prod' };
const REGION = 'ap-northeast-1';
const env = process.argv[process.argv.indexOf('--env') + 1];
const apply = process.argv.includes('--apply');
if (!ACCOUNTS[env]) throw new Error('--env mgmt|stg|prod が必要');
const profile = PROFILES[env];
const aws = (...a) => execFileSync('aws', [...a, '--profile', profile, '--region', REGION, '--output', 'json'], { encoding: 'utf8' });

const who = JSON.parse(aws('sts', 'get-caller-identity')).Account;
if (who !== ACCOUNTS[env]) throw new Error(`アカウント不一致: 期待 ${ACCOUNTS[env]} / 実際 ${who}。中止`);
console.log(`account ${who} (${env}) OK`);
if (apply) {
  aws('s3control', 'put-public-access-block', '--account-id', who, '--public-access-block-configuration',
    'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true');
}
const cfg = JSON.parse(aws('s3control', 'get-public-access-block', '--account-id', who)).PublicAccessBlockConfiguration;
const on = Object.values(cfg).filter((v) => v === true).length;
console.log(`BPA ${env}: ${on}/4 true`, JSON.stringify(cfg));
if (apply && on !== 4) process.exit(1);
