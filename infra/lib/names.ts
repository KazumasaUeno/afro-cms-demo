// U1 本体（stg/prod 共通）の名前・値の唯一の定義場所。環境ごとの違いはここと build.ts だけに置く。
import { ACCOUNTS, TOKYO } from './config.ts';

export type AppEnv = 'stg' | 'prod';

export const pfx = (env: AppEnv): string => `afrocms-${env}`;

/** 表の論理名（設計書 #keys）。実名は afrocms-{env}-{論理名}。 */
export const TABLE_KEYS = {
  main: 'cms-main',
  audit: 'cms-audit',
  formAccess: 'cms-form-access',
} as const;
export type TableKey = keyof typeof TABLE_KEYS;
export const tableName = (env: AppEnv, k: TableKey): string => `${pfx(env)}-${TABLE_KEYS[k]}`;
export const tableArn = (env: AppEnv, name: string): string => `arn:aws:dynamodb:${TOKYO}:${ACCOUNTS[env]}:table/${name}`;
export const streamArnPattern = (env: AppEnv, name: string): string => `${tableArn(env, name)}/stream/*`;

export const authCounterTableName = (env: AppEnv): string => `${pfx(env)}-cms-auth-counter`;
export const assetsBucketName = (env: AppEnv): string => `${pfx(env)}-assets-${ACCOUNTS[env]}-apne1`;

/** Lambda 関数名 = 実行ロール名の末尾。1 関数＝1 ロール（REQ-AWS-802）。 */
export const FN = {
  stsBroker: 'sts-broker',
  apiIdentity: 'api-identity',
  apiAdmin: 'api-admin',
  authDefine: 'auth-define',
  authCreate: 'auth-create',
  authVerify: 'auth-verify',
  authPretoken: 'auth-pretoken',
  auditDetector: 'audit-detector',
  eventsAuthorizer: 'events-authorizer',
} as const;
export type FnKey = keyof typeof FN;
export const fnName = (env: AppEnv, k: FnKey): string => `${pfx(env)}-fn-${FN[k]}`;
/** 実行ロールの名前。boundary の PassRole 許可（afrocms-{env}-*）の中に収まる。 */
export const fnRoleName = (env: AppEnv, k: FnKey): string => `${pfx(env)}-fn-${FN[k]}`;
export const fnRoleArn = (env: AppEnv, k: FnKey): string => `arn:aws:iam::${ACCOUNTS[env]}:role/${fnRoleName(env, k)}`;

/**
 * [DECISION 案] 全社共通の一時権限（global-data）を引き受けられる Lambda の一覧（計画 §10・U1 で決める）。
 * USER#・INVITE#・SITEKEY#・ORG#・DOMAIN# と全社横断の索引を扱う API だけ。会社用の API・認証トリガー・仲介 Lambda は含めない。
 * 変更は IAM の変更＝security-engineer の確認事項（テストが一覧を固定している）。
 */
export const GLOBAL_ASSUMERS: FnKey[] = ['apiIdentity', 'apiAdmin'];

export const tenantRoleName = (env: AppEnv): string => `${pfx(env)}-tenant-data`;
export const globalRoleName = (env: AppEnv): string => `${pfx(env)}-global-data`;
export const migrationRoleName = (env: AppEnv): string => `${pfx(env)}-migration-writer`;
export const roleArn = (env: AppEnv, name: string): string => `arn:aws:iam::${ACCOUNTS[env]}:role/${name}`;

/** 全社共通の項目のキー（会社の接頭辞 T# が付かないもの。authz-mapping G-2）。GSI のパーティションキーの値を含む。 */
export const GLOBAL_KEY_PATTERNS = ['USER#*', 'INVITE#*', 'SITEKEY#*', 'ORG#*', 'DOMAIN#*', 'EMAIL#*', 'PROJECTS', 'APPROVALS', 'EXPIRY'];

/** 移行専用ロール（U6）の有効期限 T_switch。[ASSUMPTION] 仮の日付。切り替えの日程が決まったら変える（過ぎると全操作が拒否される）。 */
export const MIGRATION_CUTOFF_IS_PLACEHOLDER = true; // runbook で日時を確定したら false にする（prod の合成以外が通るようになる）
export const MIGRATION_CUTOFF = '2027-02-28T00:00:00Z';
/** Identity Center の AdministratorAccess（stg）。移行ロールを引き受けられるのはこの許可セットの人だけ（prod は専用の許可セットを U6 で作る）。 */
export const MIGRATION_SSO_PERMISSION_SET_PATTERN = 'AWSReservedSSO_AdministratorAccess_*';

export const LOG_RETENTION_DAYS = 30;
/** [TARGET] ログインの WAF: 同一 IP から 5 分間に 300 回の認証系の依頼（会社の NAT の内側の複数人で当たらない値。U3a の stg・U10 で確かめる）。 */
export const AUTH_RATE_LIMIT_PER_5MIN = 300;
export const ACCESS_TOKEN_MINUTES = 15;
export const REFRESH_TOKEN_DAYS = 30; // [ASSUMPTION]
export const BACKUP_RETAIN_DAYS = 3; // REQ-AWS-807: 毎日・3 世代
