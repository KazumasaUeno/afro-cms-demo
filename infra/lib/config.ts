// 命名・タグ・アカウント・リージョンの唯一の定義場所。
// メールアドレスは含めない（環境変数 AFROCMS_ALERT_EMAIL で渡す。コミットしない）。

export type EnvName = 'mgmt' | 'stg' | 'prod';

export const ACCOUNTS: Record<EnvName, string> = {
  mgmt: '431983837826',
  stg: '226609361066',
  prod: '966038456814',
};

export const PROFILES: Record<EnvName, string> = {
  mgmt: 'afro-cms',
  stg: 'afro-cms-stg',
  prod: 'afro-cms-prod',
};

export const ORG_ID = 'o-9sgug66hyy';
export const QUALIFIER = 'afrocms';
export const TOKYO = 'ap-northeast-1';
export const VIRGINIA = 'us-east-1';
export const ALLOWED_REGIONS = [TOKYO, VIRGINIA];

export const STG_BOUNDARY_NAME = 'afrocms-stg-boundary';
export const PROD_BOUNDARY_NAME = 'afrocms-prod-boundary';
export const boundaryName = (env: 'stg' | 'prod'): string => (env === 'stg' ? STG_BOUNDARY_NAME : PROD_BOUNDARY_NAME);
export const SCP_NAME = 'afrocms-scp-baseline';
export const TRAIL_NAME = 'afrocms-org-trail';
export const TRAIL_BUCKET = `afrocms-mgmt-cloudtrail-${ACCOUNTS.mgmt}-apne1`;
export const TRAIL_RETENTION_DAYS = 365; // 仮（OQ-14 未決）

// 1 USD = 160 円（設計の費用資料と同じ）。$63 ≒ 10,080 円 / $125 = 20,000 円
export const BUDGET_NOTICE_USD = 63;
export const BUDGET_ALARM_USD = 125;

// アカウント別予算（案 A・計画 PLAN_U1 §予算: 暫定 $32 ≒ 5,000 円。ASSUMPTION＝初期値）
export const BUDGET_MEMBER_USD: Record<'prod', number> = { prod: 32 }; // stg はユーザー決定で予算なし（2026-12-22）

export function stackName(env: EnvName, purpose: string): string {
  return `afrocms-${env}-${purpose}`;
}

export function cfnExecRoleName(env: EnvName, region: string = TOKYO): string {
  return `cdk-${QUALIFIER}-cfn-exec-role-${ACCOUNTS[env]}-${region}`;
}

export const ALERT_EMAIL_ENV = 'AFROCMS_ALERT_EMAIL';
export const ALERT_EMAILS_ENV = 'AFROCMS_ALERT_EMAILS';

/** synth テスト・ローカル synth 用の宛先（実在しないドメイン）。実デプロイでは環境変数が必須。 */
export function alertEmail(allowPlaceholder: boolean): string {
  const v = process.env[ALERT_EMAIL_ENV];
  if (v && v.includes('@')) return v;
  if (allowPlaceholder) return 'alerts@example.invalid';
  throw new Error(`${ALERT_EMAIL_ENV} が未設定です（コミットせず環境変数で渡す）`);
}

/** カンマ区切りの宛先を整える（CR 除去・trim・小文字化・重複除去・'@' を含まないものは捨てる）。順序は入力順。 */
export function parseAlertEmails(raw: string | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.replace(/\r/g, '').split(',')) {
    const a = part.trim().toLowerCase();
    if (a.includes('@') && !/\s/.test(a) && !out.includes(a)) out.push(a);
  }
  return out;
}

/** data スタック用の宛先の一覧。AFROCMS_ALERT_EMAILS（複数）を優先し、無ければ AFROCMS_ALERT_EMAIL（単数）へ戻る。mgmt / baseline は従来どおり alertEmail()（単数）。 */
export function alertEmails(allowPlaceholder: boolean): string[] {
  const list = parseAlertEmails(process.env[ALERT_EMAILS_ENV]);
  if (list.length > 0) return list;
  return [alertEmail(allowPlaceholder)];
}

export function baseTags(env: EnvName, disposable: boolean, expireAfter?: string): Record<string, string> {
  const t: Record<string, string> = {
    Project: 'afro-cms',
    Env: env,
    Unit: 'U1',
    Disposable: disposable ? 'true' : 'false',
  };
  if (disposable && expireAfter) t.ExpireAfter = expireAfter;
  return t;
}

/** backend の MAIL_FROM / SIGNUP_URL（SES で確認済みの送信元・登録画面の URL）。コミットしない＝デプロイ時の環境変数。合成だけなら仮の値。 */
export function deployVar(name: 'AFROCMS_MAIL_FROM' | 'AFROCMS_SIGNUP_URL' | 'AFROCMS_CMS_ORIGIN', allowPlaceholder: boolean): string {
  const v = process.env[name];
  if (v) return v;
  if (allowPlaceholder) return name === 'AFROCMS_MAIL_FROM' ? 'noreply@example.invalid' : name === 'AFROCMS_CMS_ORIGIN' ? 'https://cms.example.invalid' : 'https://example.invalid/signup';
  throw new Error(`${name} が未設定です（コミットせず環境変数で渡す）`);
}
