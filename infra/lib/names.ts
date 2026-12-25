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
  authPresignup: 'auth-presignup',
  authPostconfirmation: 'auth-postconfirmation',
  streamInvite: 'stream-invite',
  sweep: 'sweep',
  apiIdentity: 'api-identity',
  apiAdmin: 'api-admin',
  authDefine: 'auth-define',
  authCreate: 'auth-create',
  authVerify: 'auth-verify',
  authPretoken: 'auth-pretoken',
  auditDetector: 'audit-detector',
  realtimeAuthorizer: 'realtime-authorizer',
  realtimeStream: 'realtime-stream',
  diagnosisWorker: 'diagnosis-worker',
  diagnosisTick: 'diagnosis-tick',
  apiHealth: 'api-health',
  projection: 'projection',
  apiCms: 'api-cms',
  cmsTick: 'cms-tick',
  cmsWorker: 'cms-worker',
  render: 'render',
  studioWorker: 'studio-worker',
  presentWorker: 'present-worker',
  image: 'image',
} as const;
export type FnKey = keyof typeof FN;
export const fnName = (env: AppEnv, k: FnKey): string => `${pfx(env)}-fn-${FN[k]}`;
/** 実行ロールの名前。boundary の PassRole 許可（afrocms-{env}-*）の中に収まる。 */
export const fnRoleName = (env: AppEnv, k: FnKey): string => `${pfx(env)}-fn-${FN[k]}`;
/** 関数の ARN（名前から組み立てる。別スタックの関数を循環なしに参照する。Cognito は存在しない関数名でも登録できる＝stg で確認済み）。 */
export const fnArn = (env: AppEnv, k: FnKey): string => `arn:aws:lambda:${TOKYO}:${ACCOUNTS[env]}:function:${fnName(env, k)}`;
export const fnRoleArn = (env: AppEnv, k: FnKey): string => `arn:aws:iam::${ACCOUNTS[env]}:role/${fnRoleName(env, k)}`;

/**
 * [DECISION 案] 全社共通の一時権限（global-data）を引き受けられる Lambda の一覧（計画 §10・U1 で決める）。
 * USER#・INVITE#・SITEKEY#・ORG#・DOMAIN# と全社横断の索引を扱う API だけ。会社用の API・認証トリガー・仲介 Lambda は含めない。
 * 変更は IAM の変更＝security-engineer の確認事項（テストが一覧を固定している）。
 */
/** 射影 Lambda が書ける全社共通の接頭辞（cms-main の Streams → PROJ#・USER#。T# は書けない）。 */
export const PROJECTION_WRITE_PATTERNS = ['PROJ#*', 'USER#*'];
/** U3c: cms-tick・cms-worker は ORG#LIST（全社共通）を読んで会社を巡回するため一覧に入れる（[SAFE ASSUMPTION] lead 判断・security の確認事項）。api-cms は api-admin と同じ形（global ＋ tenant）。 */
export const GLOBAL_ASSUMERS: FnKey[] = ['apiIdentity', 'apiAdmin', 'authPresignup', 'authPostconfirmation', 'sweep', 'streamInvite', 'apiCms', 'cmsTick', 'cmsWorker', 'diagnosisTick'];
/** U3d: 会社用の権限だけで動く関数（全社共通を引き受けない。ステートマシンの worker）。 */
export const TENANT_ONLY_FNS: FnKey[] = ['diagnosisWorker', 'studioWorker', 'presentWorker'];
/** U4: 全社共通の「読み取り専用」専用ロール（realtime-global）を引き受ける関数。共有の global-data には入れない（SEC M4）。 */
export const REALTIME_FNS: FnKey[] = ['realtimeAuthorizer', 'realtimeStream'];
export const realtimeGlobalRoleName = (env: AppEnv): string => `${pfx(env)}-realtime-global`;
/** STS の仲介 Lambda（会社用の一時権限だけ。#16）。全社共通は GLOBAL_ASSUMERS が自分のロールで直接引き受ける。 */
export const STS_BROKER: FnKey = 'stsBroker';
/** 会社用の仲介を呼べる関数（Lambda の資源ポリシーで固定。呼び出し元の素性は IAM が決める）。 */
export const TENANT_BROKER_INVOKERS: FnKey[] = ['apiIdentity', 'apiAdmin', 'authPostconfirmation', 'sweep', 'apiCms', 'cmsTick', 'cmsWorker', 'realtimeAuthorizer', 'realtimeStream', 'diagnosisWorker', 'diagnosisTick', 'image', 'studioWorker', 'presentWorker'];
/** 定期ジョブ（EventBridge Scheduler）の実行先と名前。projectReservationSweep は毎時（backend contracts/coverage.ts）。 */
export const SWEEP_SCHEDULE = { name: 'project-reservation-sweep', cron: 'cron(5 * * * ? *)', target: 'sweep' as FnKey, job: 'projectReservationSweep' } as const;
/** U3c: CMS の定期処理（15 分ごと・cms-tick 宛）。 */
export const CMS_TICK_SCHEDULE = { name: 'cms-tick', rate: 'rate(15 minutes)', target: 'cmsTick' as FnKey } as const;
/** U3d: 診断の定期処理（毎日 JST 7:00・diagnosis-tick 宛。配線が揃うまで tick は何もしない）。 */
export const DIAGNOSIS_TICK_SCHEDULE = { name: 'diagnosis-tick', cron: 'cron(0 7 * * ? *)', target: 'diagnosisTick' as FnKey } as const;
/** U3d: 診断のステートマシン名（名前から ARN を組み立てる。関数側が循環なしに参照する）。 */
export const diagnosisFlowName = (env: AppEnv): string => `${pfx(env)}-diagnosis-flow`;
export const studioFlowName = (env: AppEnv): string => `${pfx(env)}-studio-flow`;
export const presentFlowName = (env: AppEnv): string => `${pfx(env)}-present-flow`;
export const studioFlowArn = (env: AppEnv): string => `arn:aws:states:${TOKYO}:${ACCOUNTS[env]}:stateMachine:${studioFlowName(env)}`;
export const presentFlowArn = (env: AppEnv): string => `arn:aws:states:${TOKYO}:${ACCOUNTS[env]}:stateMachine:${presentFlowName(env)}`;
export const diagnosisFlowArn = (env: AppEnv): string => `arn:aws:states:${TOKYO}:${ACCOUNTS[env]}:stateMachine:${diagnosisFlowName(env)}`;
/** U4: AppSync Events の名前空間（チャンネル /{ns}/...）。internal=職員のみ・customer=職員＋閲覧可の顧客・user=自分の sub（と admins）。 */
export const REALTIME_NAMESPACES = ['internal', 'customer', 'user'] as const;
/** U3c: CMS バケット = 既存の assets バケット（t/{会社}/ 配下。会社用ロールの S3 権限と同じ範囲）。 */
export const cmsBucketName = assetsBucketName;
/** Cognito トリガーの Lambda に渡す定数。 */
export const AUTH_FLOOR_MS = '800'; // 環境変数 FAILURE_FLOOR_MS
/**
 * HTTP API の CMS 経路（api-cms 宛。backend contracts/routes.ts の項目: projects.cms.* ・projects.uploads.create・projects.publishJobs.*・projects.publishTarget.*・admin.cms.tick.run・admin.publishTargets.list）。
 * 汎用の proxy（api-admin / api-identity）より具体的な経路なので先に当たる。
 */
export const CMS_ROUTES = ['/v1/projects/{p}/cms/{proxy+}', '/v1/projects/{p}/uploads', '/v1/projects/{p}/publish-jobs', '/v1/projects/{p}/publish-jobs/{proxy+}', '/v1/projects/{p}/publish-target', '/v1/admin/cms/{proxy+}', '/v1/admin/publish-targets',
  // U3e 1b: デザインの手直し（書き出し・取り込み）。Services.refine を結線しているのは api-cms だけ（cms-wiring.ts）。汎用の /v1/{proxy+}（api-identity）へ落ちると 503 FEATURE_OFF になる
  '/v1/projects/{p}/design/refine:export', '/v1/projects/{p}/design/refine:import', '/v1/projects/{p}/design/refine:submit', '/v1/projects/{p}/design/refine:withdraw', '/v1/projects/{p}/design/refine:approve', '/v1/projects/{p}/design/refine:proxyApprove', '/v1/projects/{p}/design/refine:revert',
  // amend-7 reads that need the object store / refine flags (api-cms only): status, page history, presigned html. (refine, refine/audit, refine/result are data-only and stay on api-identity)
  '/v1/projects/{p}/design/refine/status', '/v1/projects/{p}/design/refine/pages/{pageKey}/revs', '/v1/projects/{p}/design/refine/html/{sha}',
  // design:submit reads Services.refine.flags() (legacy-flow guard); on api-identity the service is unwired and the guard silently never fires
  '/v1/projects/{p}/design:submit'] as const;
/**
 * 認証なしの公開経路（api-identity 宛。JWT 認可を付けない。backend contracts/routes.ts の public.auth.passwordReset.*）。
 * HTTP API には WAF を付けられない（REQ-AWS-205）ので、守りはステージのスロットル＋ Lambda 内の回数制限（メールの hash・IP ごと。認証の回数表の PWR# / PWRIP# キーだけ）。
 */
export const PUBLIC_ROUTES = ['/v1/public/auth/password-reset:start', '/v1/public/auth/password-reset:confirm'] as const;
/** HTTP API の経路: 管理者専用の接頭辞は api-admin、残りの /v1/* は api-identity（経路の許可表は Lambda 側が持ち、表に無い経路は 404）。 */
export const ADMIN_ROUTE_PREFIX = '/v1/admin';
/** HTTP API の基底パス（backend contracts の API_BASE と同じ値。api-base.test.ts が照合）。 */
export const API_BASE = '/v1';
/** POST /v1/users/{uid}:unlock だけ api-admin 宛（{seg} は 1 区間）。 */
export const USERS_ACTION_ROUTE = `${API_BASE}/users/{seg}`;
/** 公開経路 1 本ごとのステージのスロットル（約 1 rps・burst 5。ステージ全体の 50 rps を 2 本が食い潰さない。予約同時実行は使わない＝アカウントの上限の都合）。 */
export const PUBLIC_ROUTE_THROTTLE = { rate: 1, burst: 5 };

export const tenantRoleName = (env: AppEnv): string => `${pfx(env)}-tenant-data`;
export const globalRoleName = (env: AppEnv): string => `${pfx(env)}-global-data`;
/** 非常用（break-glass）ロール。Identity Center の人だけ・1 時間・使用で警報（計画 §10 監査）。 */
export const breakGlassRoleName = (env: AppEnv): string => `${pfx(env)}-break-glass`;
/** CMS 画面・アバター枠の配信元バケット（us-east-1。CloudFront の OAC だけが読む。D-32・D-34）。 */
export type WebKind = 'cms' | 'frame';
export const webBucketName = (env: AppEnv, k: WebKind): string => `${pfx(env)}-web-${k}-${ACCOUNTS[env]}-use1`;
/** フォームの受付ファイルのバケット（U3f が使う。S3 データイベントを記録する対象。計画 §10）。 */
export const formsBucketName = (env: AppEnv): string => `${pfx(env)}-forms-${ACCOUNTS[env]}-apne1`;
export const FORMS_BUCKET_PREFIX = 'afrocms-';
export const migrationRoleName = (env: AppEnv): string => `${pfx(env)}-migration-writer`;
export const roleArn = (env: AppEnv, name: string): string => `arn:aws:iam::${ACCOUNTS[env]}:role/${name}`;

/** 全社共通の項目のキー（会社の接頭辞 T# が付かないもの。authz-mapping G-2）。GSI のパーティションキーの値を含む。 */
/** backend/src/platform/keys.ts（feat/aws-backend-u2 bdf1950）の GLOBAL_KEY_PATTERNS と同じ並び・同じ値（PROJ#・IDEM# を追加。ORG# は会社情報・フォーム閲覧記録で使うので残す）。 */
export const GLOBAL_KEY_PATTERNS = ['USER#*', 'INVITE#*', 'SITEKEY#*', 'ORG#*', 'DOMAIN#*', 'EMAIL#*', 'PROJ#*', 'IDEM#*', 'RUNCAP#*', 'PROJECTS', 'APPROVALS', 'EXPIRY']; // RUNCAP#*: 同時に走る studio / present の実行数の上限カウンタ（全社共通・RUN_CONCURRENCY_CAP）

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

/** [TARGET] CMS 画面・枠の WAF: 同一 IP から 5 分間 2000 回（COUNT。静的配信なので緩く）。 */
export const WEB_RATE_LIMIT_PER_5MIN = 2000;
export const API_THROTTLE = { rate: 50, burst: 100 };
