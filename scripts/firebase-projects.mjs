// 本案件の Firebase 本番プロジェクト ID の許可リスト（コミットする定数）。
// - このPCの gcloud の既定は「別のお客様の本番」なので、既定や .firebaserc には頼らない（BACKEND_FIREBASE.md §16.1）
// - ユーザーから本番 ID を受け取るまでは 'TBD'。'TBD' のままではデプロイスクリプトは必ず失敗する
// - ID を変えるときは lead-architect の確認を通す（他案件の ID を入れない）
export const PRODUCTION_PROJECT_IDS = Object.freeze(['afro-cms-4a6ff']);

// エミュレータ専用の ID（`demo-` で始まる ID は実在のリソースに接続しない）
export const EMULATOR_PROJECT_ID = 'demo-afro-cms';

// デプロイしてよい対象（Storage などは使わない）。functions は招待のアカウント作成だけ（functions/。0.46.0）
// hosting = app + frame の両方 / hosting:app = CMS 本体（dist-live）/ hosting:frame = 枠サイト（frame-site。サイト afro-cms-4a6ff-frame。IMPL_PLAN_SITE_AVATAR P-5）
export const DEPLOY_TARGETS = Object.freeze(['hosting', 'hosting:app', 'hosting:frame', 'firestore:rules', 'firestore:indexes', 'functions', 'storage']);

// Hosting のサイト ID（firebase.json の hosting[].site と一致させる。P-1: projectId から組み立てず直書き。.firebaserc は使わない）。
// app は既定サイト（= プロジェクト ID）。frame の値は src/shared/ai/siteAvatar.ts の FRAME_SITE_ID と一致する（deploy-guard が検査）
export const HOSTING_SITE_FRAME = 'afro-cms-4a6ff-frame';
export const hostingSiteApp = (project) => project;
