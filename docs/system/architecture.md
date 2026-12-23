---
doc_id: DOC-ARCH-SYSTEM
doc_type: system-architecture
title: アフロCMS システム構成書
features: [SYSTEM]
version: 0.3.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-09
updated: 2026-12-23
related: [DOC-FEAT-SYSTEM, DOC-API-SYSTEM, DOC-RB-SYSTEM, DOC-DMIG-SYSTEM, DOC-DB-SYSTEM, DOC-PERM-SYSTEM]
code: [vite.config.ts, firebase.json, storage.rules, functions/src/**, src/live/**, scripts/deploy-firebase.mjs, scripts/firebase-projects.mjs, .github/workflows/pages.yml]
tests: [tests/functions/**, tests/rules/**, tests/unit/**]
prs: []
superseded_by: null
---
# アフロCMS — システム構成書（ARCHITECTURE）

| 項目 | 値 |
|---|---|
| 管理担当 | lead-architect / platform-engineer |
| 基準コミット | `origin/main` d1c28e3（2026-12-22。0.2.x は 88ae9d1。スタジオ AI・アバターの枠サイト・移行の書き込み停止・デザイン生成の出口の追加を反映） |
| 書き方 | 現状調査。コードから読んだ「いまの動き」を書く。正式な仕様ではない |

> **行番号について**: 0.3.0 で書き換えた行・足した行の行番号は d1c28e3。**書き換えていない行は 88ae9d1 時点**で、ずれている場合がある（パスと内容で探す）。
> この資料は全体の地図。関数ごとの入出力は [api.md](api.md)（DOC-API-SYSTEM）、戻し方は [runbooks.md](runbooks.md)（DOC-RB-SYSTEM）、データ移行は [data-migration.md](data-migration.md)（DOC-DMIG-SYSTEM）。
> 設計の経緯は `docs/design/BACKEND_FIREBASE.md`・`docs/design/BACKEND_PLAN.md`（作業メモ。コードと違うところはコードが正）。

---

## 1. 技術スタック

| 層 | 使っているもの | 根拠 |
|---|---|---|
| 画面 | React 18・MUI 5・React Router 7・Vite 8（TypeScript） | `package.json` の dependencies |
| 画面のデータ（live） | Firebase JS SDK（Auth・Firestore・Functions の呼び出し・Storage は CMS の画像だけ遅延読み込み [FACT:code src/live/firebase.ts:43]） | [FACT:code src/live/firebase.ts:32] [FACT:code src/live/firebase.ts:33] |
| 画面のデータ（demo） | ブラウザの localStorage（キー 1 つ） | [FACT:code src/services/storage.ts:8] |
| サーバー | Cloud Functions for Firebase（第 2 世代 API・Node.js 22） | [FACT:code firebase.json:13] [FACT:code functions/package.json:7] |
| DB | Cloud Firestore | `firebase.json` の firestore 節 |
| ファイル | Cloud Storage for Firebase（既定バケット。CMS の画像・公開の DryRun 出力・レイアウトの型） | [FACT:code firebase.json:6] [FACT:code storage.rules:19] |
| お客様サイトの公開先 | AWS（STS・S3・CloudFront。`@aws-sdk/client-*` を動的 import）。本番は未設定で DryRun。アカウントは **AFRO の単一アカウント**に全お客様のサイトを置き、サイトごとにバケット・配信・書き込みロールを分ける [DECISION: ユーザー 2026-12-10・`AWS_PUBLISH_INFRA_PLAN.md` §1.1・§9 D-1（ブランチ docs/aws-publish-infra）] | [FACT:code functions/src/cms/publish/aws.ts:19] [FACT:code functions/src/cms/publish/index.ts:40] |
| 認証 | Firebase Authentication（メール＋パスワード）。セッションは既定でタブ単位の sessionStorage、ログイン画面で「ログインしたままにする」を選んだときだけ localStorage | [FACT:code src/live/firebase.ts:34] [FACT:code src/live/auth.tsx:150] |
| AI | Anthropic Claude（下書き・営業プレゼンは `claude-sonnet-5-5`、サイト診断だけ `claude-haiku-5-5`）／ デザイン生成の出口（営業プレゼンは `PRESENT_DESIGN_PROVIDER` で stitch（既定）・gemini・openai・image2html を選ぶ。image2html＝画像 AI でデザイン画像→Gemini で HTML。スタジオ AI は image2html 固定で Stitch を使わない）[FACT:code functions/src/present/flags.ts:40] [FACT:code functions/src/present/flags.ts:46] [FACT:code functions/src/studioAi/index.ts:34] | [FACT:code functions/src/ai/generateDraft.ts:30] [FACT:code functions/src/ai/generateDiagnosis.ts:24] [FACT:code functions/src/present/stitch.ts:25] |

- **Cloud Storage は 2026-12-09 から使っている**（段階 5〜8 の CMS）。`firebase.json` に storage 節があり [FACT:code firebase.json:6]、デプロイ対象にも `storage` がある [FACT:code scripts/firebase-projects.mjs:11]。クライアントが書けるのは `cms-uploads/` への新規作成（本人・5MB 以下・jpeg/png/webp）だけで、ほかは Admin SDK が書く [FACT:code storage.rules:22] [FACT:code storage.rules:44]。`src/services/storage.ts` は demo の localStorage（名前が紛らわしいが Storage ではない）[FACT:code src/services/storage.ts:8]
  - 初版の Q-100（Storage を使わない方針）は実装で解消済み。`scripts/firebase-projects.mjs:10` のコメント「Storage などは使わない」は古い [INFERENCE]

## 2. ディレクトリ構成（主要部分のみ）

| パス | 役割 |
|---|---|
| `src/main.tsx`・`src/App.tsx` | demo の入口（localStorage） |
| `src/live/` | live の入口（`main.tsx`）、Firebase の初期化、Firestore の読み書き（`repositories.tsx` ほか） |
| `src/features/` | 画面（機能ごと）。demo と live で共有する部品が多い |
| `src/store/` | demo のデータ（`DemoStore.tsx`・`seed.ts`） |
| `functions/src/` | Cloud Functions。`index.ts` がすべての関数を export する |
| `functions/src/ai/` | AI 下書き（要件定義書・サイトマップ・デザイン文言）、上限、フラグ、期限削除 |
| `functions/src/sitemap/`・`functions/src/design/` | サイトマップ・デザインの保存と承認の callable |
| `functions/src/present/` | ライブ営業プレゼン（Claude＋デザイン生成の出口 Stitch／Gemini／OpenAI／image2html。アバター・写真の callable） |
| `functions/src/studioAi/` | デザインスタジオのページごと AI 3 案（callable 6 本と worker `studioAiTask`。生成の部品は present と共有） |
| `functions/src/common/` | 移行の書き込み停止の包み（`freeze.ts`）と関数の分類表（`freezeTable.ts`） |
| `functions/src/build/`・`functions/src/quality/` | 制作の完了・品質チェック（納品検収）の callable |
| `functions/src/cms/` | CMS の callable・配信 worker・Scheduler（`cmsTick`）・公開の Port（`publish/`: DryRun と AWS） |
| `functions/src/diagnosis/` | サイト診断（改善）の callable と worker |
| `functions/src/shared/` | 画面と共有する純関数（段階の導出・CMS の文書・品質の登録簿。`scripts/gen-ai-shared.mjs` が src から写す） |
| `storage.rules` | Storage のセキュリティルール |
| `firestore.freeze.rules`・`storage.freeze.rules`・`firebase.freeze.json` | 移行の書き込み停止版（`scripts/gen-freeze-rules.mjs` が生成。手で書かない） |
| `frame-site/` | AI アバター（AgentBase）を表示する枠サイト（Hosting の 2 つ目のサイト `afro-cms-4a6ff-frame`。`shell.js`・`after.html`） |
| `migration/` | AWS への移行の道具（棚卸し・書き出し・変換・投入・照合。既定は dry-run。本番では未実行）。説明は [data-migration.md](data-migration.md) |
| `lp/` | 紹介ページ。GitHub Pages のときだけ `/lp/` に入れる（本番の `dist-live` には入れない） |
| `firestore.rules`・`firestore.indexes.json` | Firestore のセキュリティルールとインデックス |
| `scripts/` | デプロイ（`deploy-firebase.mjs`）、エミュレータ、テスト、生成物のチェック |
| `tests/` | `unit`・`rules`（エミュレータ）・`functions`（エミュレータ） |
| `.github/workflows/pages.yml` | demo 版を GitHub Pages へ公開 |

## 3. レイヤ構成・責務

| 層 | 責務 | 境界の守り方 |
|---|---|---|
| 画面（live） | 表示・入力。多くの書き込みは Firestore へ直接（Rules が検査） | 画面の表示制御はセキュリティ境界ではない。判定の正は Rules と Functions |
| Firestore Rules | 直接書き込みの検査（役割・案件の担当・形） | `firestore.rules`。詳細は DOC-PERM-SYSTEM |
| Callable（Functions） | Rules では表せない処理（Auth アカウント作成、版の採番、承認の遷移、AI の依頼と上限の加算） | 認可は Rules の `roleOf` と同じ判定を関数側でも行う [FACT:code functions/src/ai/authz.ts:2] |
| Worker（Cloud Tasks の task queue 関数） | AI の呼び出し（時間がかかる処理）。callable からキューに積まれる | AI の鍵（Secret）は worker だけが持つ。callable は持たない [FACT:code functions/src/ai/index.ts:3] [FACT:code functions/src/ai/index.ts:4] |
| Scheduler | AI 下書きの生出力の期限削除（毎日 03:30 JST）／ CMS の予約公開・再送（`cmsTick`。15 分ごと） | [FACT:code functions/src/ai/limits.ts:158] [FACT:code functions/src/ai/limits.ts:159] [FACT:code functions/src/cms/callables.ts:491] |
| 公開の Port（CMS） | お客様サイトへの書き出し。既定は DryRun（Storage の `cms-dryrun/` に text/plain で記録）。`publishTargets.mode=aws` かつ環境変数 `CMS_PUBLISH_MODE=aws` の両方のときだけ AWS | [FACT:code functions/src/cms/publish/index.ts:40] [FACT:code functions/src/cms/publish/dryrun.ts:26] |

- 実行のサービスアカウントは 3 種類: callable・トリガー・削除ジョブは `afro-cms-functions@`、AI の worker（診断の `diagnoseSiteTask` を含む）は `afro-cms-ai-worker@`、CMS の配信（`deliverCmsPublishTask`・`cmsTick`・`runCmsTickNow`）は `afro-cms-publisher@` [FACT:code functions/src/index.ts:59] [FACT:code functions/src/ai/index.ts:45] [FACT:code functions/src/diagnosis/index.ts:47] [FACT:code functions/src/cms/callables.ts:31]。publisher SA の ID トークンで AWS のロールを引き受ける（長期のアクセスキーは無い）[FACT:code functions/src/cms/callables.ts:531] [FACT:code functions/src/cms/publish/aws.ts:72]
- 段階 5〜8 の関数は `setGlobalOptions` より先に評価されるため、リージョン・SA・メモリ・時間を各関数に明示している [FACT:code functions/src/build/index.ts:4]
- 全関数の既定: リージョン asia-northeast1・最大 2 インスタンス・256MiB・30 秒 [FACT:code functions/src/index.ts:62]。個別に上書きする関数は [api.md](api.md) に書く

## 4. データフロー

```mermaid
flowchart LR
  subgraph Browser["ブラウザ"]
    LIVE["live 版（dist-live）<br/>src/live/main.tsx"]
    DEMO["demo 版（dist）<br/>localStorage のみ"]
  end

  subgraph GH["GitHub"]
    PAGES["GitHub Pages<br/>（demo 版の公開）"]
  end

  subgraph FB["Firebase / Google Cloud（asia-northeast1）"]
    HOST["Hosting<br/>（dist-live）"]
    AUTH["Authentication"]
    FS[("Firestore")]
    CALL["Callable 関数<br/>SA: afro-cms-functions@"]
    TRG["Firestore トリガー<br/>onInviteRevoked"]
    Q["Cloud Tasks<br/>（task queue）"]
    WK["AI worker 関数<br/>SA: afro-cms-ai-worker@"]
    SCH["Cloud Scheduler<br/>毎日 03:30 JST"]
    PURGE["purgeAiDraftOutputs"]
    SM["Secret Manager<br/>ANTHROPIC / STITCH / GEMINI / OPENAI の API キー"]
    STW["スタジオ AI worker<br/>studioAiTask（SA: afro-cms-ai-worker@）"]
    FRAME["Hosting（2 つ目）<br/>afro-cms-4a6ff-frame（アバターの枠）"]
    ST[("Cloud Storage<br/>CMS の画像・DryRun")]
    PUB["CMS 配信 worker・cmsTick<br/>SA: afro-cms-publisher@"]
    DG["診断 worker<br/>diagnoseSiteTask"]
  end

  subgraph AWS["AWS（AFRO の単一アカウント。サイトごとにバケット・配信。本番は未設定）"]
    STS["STS"]
    S3["S3＋CloudFront<br/>（公開サイト）"]
  end

  subgraph EXT["外部サービス"]
    CLAUDE["Anthropic API<br/>api.anthropic.com"]
    STITCH["Google Stitch<br/>stitch.googleapis.com"]
    GEMINI["Google Gemini<br/>generativelanguage.googleapis.com"]
    OPENAI["OpenAI<br/>api.openai.com（設定したときだけ）"]
    ABS["AgentBase（アバター）<br/>agent-base-single.vercel.app"]
    SITE["お客様の現行サイト<br/>（URL を取得）"]
  end

  DEMO --> PAGES
  LIVE --> HOST
  LIVE -->|ログイン| AUTH
  LIVE -->|読み書き（Rules で検査）| FS
  LIVE -->|httpsCallable| CALL
  CALL --> FS
  CALL -->|招待のアカウント作成| AUTH
  CALL -->|enqueue| Q
  CALL -->|営業プレゼン開始時| SITE
  Q --> WK
  WK --> FS
  WK --> CLAUDE
  WK -->|営業プレゼンのみ| STITCH
  WK -->|要件定義書・サイトマップ| SITE
  SM -. 鍵 .-> WK
  FS -->|invites 更新| TRG
  TRG -->|アカウント削除| AUTH
  SCH --> PURGE --> FS
  LIVE -->|画像の読み書き（Rules で検査）| ST
  CALL -->|enqueue| PUB
  SCH -->|15 分ごと| PUB
  PUB --> FS
  PUB -->|DryRun| ST
  PUB -.->|aws のときだけ| STS
  STS -.-> S3
  Q --> DG
  DG -->|公開サイトの取得| SITE
  DG -.->|AI_DIAGNOSIS_MODE が off 以外| CLAUDE
  SM -. 鍵 .-> DG
```

- ブラウザから直接つながる先は Firestore・Auth（identitytoolkit / securetoken）・Functions のオリジンだけ。CSP の `connect-src` で固定している [FACT:code vite.config.ts:35] [FACT:code vite.config.ts:37]。**Storage のオリジンが `connect-src` に無い**（grep で `firebasestorage` 0 件）のに、live の CMS は画面から Storage を読み書きする [FACT:code src/live/pages/LiveCms/useCmsData.ts:52] [FACT:code src/live/pages/LiveCmsPage.tsx:256]。本番で画像のアップロード・表示が CSP に拒否される可能性がある [INFERENCE] [OPEN Q-581]。AI・Stitch・お客様サイトへはブラウザから接続しない（サーバー経由）
- Functions のリージョンは画面側の定数と関数側の定数を一致させている [FACT:code src/live/functionsRegion.ts:5] [FACT:code functions/src/index.ts:44]
- Firestore のロケーションはコードに無い。コメントに「Firestore と同じ東京」とある [FACT:code src/live/functionsRegion.ts:2]。実際のロケーションは Console で確認が要る [INFERENCE]
- 営業プレゼンの Stitch の鍵は `stitch.googleapis.com` にだけ送る [FACT:code functions/src/present/stitch.ts:12]。Gemini の鍵は `generativelanguage.googleapis.com` だけ [FACT:code functions/src/present/gemini.ts:26]、OpenAI の鍵は `api.openai.com` だけ [FACT:code functions/src/present/openai.ts:12]
- **スタジオ AI の流れ**: 画面 → `startStudioAiRun`（admin。run と lock を TX で作り Cloud Tasks に積む）→ `studioAiTask`（今のサイトの本文の取得 → Claude で brief → 案ごとに image2html で HTML → 検査 → `studioAiVariants` に保存）→ 画面は `studioAiPages` を購読 [FACT:code functions/src/studioAi/handlers.ts:241] [FACT:code functions/src/studioAi/worker.ts:504] [FACT:code src/live/studioAiApi.ts:104]。依頼すると `submitStudioDesign` が版（`designVersions` と `aiHtml`・`aiImg`）へ写す
- **アバターの枠**: アプリ（`afro-cms-4a6ff`）の中に枠サイト `afro-cms-4a6ff-frame` を iframe で開き、その中で AgentBase のスクリプトを動かす。枠サイトの CSP は AgentBase のオリジンと自分の `shell.js` だけを許し、埋め込めるのはアプリの 2 オリジンだけ（`frame-ancestors`）。マイク・カメラ・位置情報は Permissions-Policy で禁止 [FACT:code firebase.json:43] [FACT:code firebase.json:46]
- Claude の接続先は `https://api.anthropic.com` [FACT:code functions/src/present/claude.ts:357]

## 5. 外部サービス・依存

| サービス | 用途 | 使う関数 | 鍵の置き場 | 止め方 |
|---|---|---|---|---|
| Anthropic Claude | 要件定義書・サイトマップ・デザイン文言の下書き、営業プレゼンの分析・確認 | 4 つの worker | Secret `ANTHROPIC_API_KEY`（worker だけに結ぶ）[FACT:code functions/src/ai/index.ts:57] | 各 `*_MODE=off`（§6.2） |
| Google Stitch | 営業プレゼンの画面案の生成（出口が stitch のとき。スタジオ AI では使わない） | `presentRunTask` | Secret `STITCH_API_KEY`（`PRESENT_AI_MODE=on` のときだけ結ぶ）[FACT:code functions/src/present/flags.ts:152] | `PRESENT_AI_MODE=off` |
| Google Gemini | 出口 gemini・image2html の HTML 化と違和感チェック。スタジオ AI の 3 案 | `presentRunTask`・`studioAiTask` | Secret `GEMINI_API_KEY`（present は出口が gemini／image2html のとき、スタジオは `STUDIO_AI_MODE` が off 以外のときだけ結ぶ）[FACT:code functions/src/present/flags.ts:154] [FACT:code functions/src/studioAi/index.ts:29] | `PRESENT_AI_MODE=off`・`STUDIO_AI_MODE=off` |
| OpenAI | 出口 openai、または画像のモデルを `gpt-image…` にしたときだけ | `presentRunTask` | Secret `OPENAI_API_KEY`（その設定のときだけ結ぶ）[FACT:code functions/src/present/flags.ts:156] [FACT:code functions/src/present/flags.ts:158] | 出口・画像のモデルを戻す |
| AgentBase（AI アバター。別リポジトリの本番 `agent-base-single`） | 営業プレゼンの生成サイトの中の接客アバター | 枠サイト（ブラウザ）。`setPresentAvatar` が run に紐づけを保存 | 鍵なし（公開 ID だけ）[INFERENCE]（`avatar.publicId` だけを保存 [FACT:code functions/src/present/avatar.ts:21]） | 枠サイトを出さない・紐づけを外す |
| お客様の現行サイト・公開サイト | 基本チェック・ナビ取得・営業プレゼンの Before・**サイト診断**（トップ＋ナビの最大 4 ページ・robots.txt・sitemap.xml） | AI worker・`startPresentRun`・`diagnoseSiteTask` | なし | 各モード off。**診断の取得は `AI_DIAGNOSIS_MODE=off` でも動く**（基本チェックのため）[FACT:code functions/src/diagnosis/task.ts:104] [FACT:code functions/src/diagnosis/site.ts:2] |
| AWS（STS・S3・CloudFront） | CMS の公開サイトへの書き出しと CDN の無効化 | `deliverCmsPublishTask`・`cmsTick`・`runCmsTickNow` | 鍵なし（publisher SA の ID トークン→`AssumeRoleWithWebIdentity` 900 秒）。ロール ARN・バケット等は Firestore の `publishTargets/{pid}`（秘密ではない値）[FACT:code functions/src/cms/publish/index.ts:19] | `CMS_PUBLISH_MODE` を aws 以外へ・`setPublishTarget` で dryrun・`cmsTick` の Scheduler を pause |
| Cloud Storage | CMS の画像・DryRun の出力 | CMS の callable・配信 | なし（Rules と IAM） | storage.rules を全拒否にする |
| GitHub Pages | demo 版の公開 | — | なし（GitHub Actions の OIDC） | workflow を止める |

- AI のモデル選択（ルーティング）は用途ごとの固定値だけ。要件定義書・サイトマップ・デザイン・営業プレゼンは `DEFAULT_AI_CONFIG.model`（`claude-sonnet-5-5`）を使う [FACT:code functions/src/ai/generateDraft.ts:30] [FACT:code functions/src/ai/generateSitemap.ts:20] [FACT:code functions/src/ai/generateDesignCopy.ts:21] [FACT:code functions/src/present/claude.ts:56]、診断だけ `claude-haiku-5-5` [FACT:code functions/src/ai/generateDiagnosis.ts:24]。単価表（`functions/src/ai/pricing.json`）に無いモデルは実行時に拒否する [FACT:code functions/src/ai/generateDraft.ts:90]
  - ドリフト: `docs/design/AI_ROUTER.md` は名前に反して Stitch の規約・料金の記録だけで、Claude のモデルの使い分けは書かれていない [OPEN Q-103]
- AI の SDK は `@anthropic-ai/sdk` 1.11.0（`functions/package.json`）。Stitch は SDK なしで MCP のエンドポイントへ HTTP で接続する [FACT:code functions/src/present/stitch.ts:25]
- 依存パッケージの一覧は `package.json`・`functions/package.json` が正。ここに写さない

## 6. 環境・設定

### 6.1 ビルドのモード（3 種類）

モードは vite の `--mode` だけで決まる（`.env` の値では切り替わらない）[FACT:code vite.config.ts:13] [FACT:code vite.config.ts:106]。

| モード | コマンド | 出力先 | データ | 接続先 |
|---|---|---|---|---|
| demo（既定） | `npm run build` / `npm run dev` | `dist` | localStorage | なし（Firebase のコードはバンドルに入らない） |
| live | `npm run build:live` | `dist-live` | Firestore | 本番プロジェクト（`.env.live.local` の 4 キーが無いとビルド失敗）[FACT:code vite.config.ts:15] |
| emulator | `npm run build:emulator` / `npm run dev:emulator` | `dist-emulator` | エミュレータの Firestore | `127.0.0.1`。プロジェクト ID は `demo-afro-cms` 固定 [FACT:code vite.config.ts:14] |

[FACT:code vite.config.ts:115]

- live のビルドに `demo-` で始まるプロジェクトは使えない [FACT:code vite.config.ts:95]
- live のビルドは、焼き込んだ AI の表示フラグを `dist-live/build-meta.json` に書き出す。デプロイスクリプトがこれと `.env.live.local` を突き合わせる [FACT:code vite.config.ts:77]

### 6.2 環境変数・設定ファイル（名前だけ。値は書かない）

| ファイル | キー | 使う場面 | コミット |
|---|---|---|---|
| `.env.live.local` | `VITE_FIREBASE_API_KEY`・`VITE_FIREBASE_AUTH_DOMAIN`・`VITE_FIREBASE_PROJECT_ID`・`VITE_FIREBASE_APP_ID` | live のビルド | しない（雛形は `.env.example`） |
| 同上 | `VITE_FEATURE_AI_REQUIREMENTS`・`VITE_FEATURE_AI_SITEMAP`・`VITE_FEATURE_AI_DESIGN`（off / internal / on） | 画面の AI ボタンの表示だけ。サーバー側のフラグが正 | しない |
| `functions/.env.<projectId>` | `AI_REQUIREMENTS_MODE`・`AI_SITEMAP_MODE`・`AI_DESIGN_MODE`（off / internal / on）と各 `*_PROJECT_ALLOWLIST` | AI 下書きの可否（サーバーが正）[FACT:code functions/src/ai/flags.ts:14] [FACT:code functions/src/ai/flags.ts:22] [FACT:code functions/src/ai/flags.ts:30] | する（秘密ではない値だけ） |
| 同上 | `AI_REQUIREMENTS_PROPOSAL_VERSION`（2 / 3。既定 2） | 要件定義書の提案の版 [FACT:code functions/src/ai/flags.ts:47] | する |
| 同上 | `AI_SITEMAP_RETENTION_DAYS`・`AI_DESIGN_RETENTION_DAYS` | 期限削除の日数（コードに既定値なし）[FACT:code functions/src/ai/purge.ts:4] | する |
| 同上 | `PRESENT_AI_MODE`（off / mock / on）・`PRESENT_RUN_TTL_HOURS`・費用の params | 営業プレゼン [FACT:code functions/src/present/flags.ts:19] [FACT:code functions/src/present/flags.ts:20] | する |
| 同上 | `AI_DIAGNOSIS_MODE`（off / internal / on）・`AI_DIAGNOSIS_RETENTION_DAYS` | 診断の AI（off は基本チェックだけ）[FACT:code functions/src/ai/flags.ts:38]。internal 以上は deploy の関門が法務の行 `AI-SCOPE: diagnosis`・保持日数・削除の配線を要求 [FACT:code scripts/deploy-firebase.mjs:429] | する |
| Functions の環境変数（追跡ファイルに無い） | `CMS_PUBLISH_MODE`（aws 以外は DryRun） | CMS の公開先の総スイッチ [FACT:code functions/src/cms/publish/index.ts:40]。置き場は `docs/operations/RUNBOOK_CMS.md` §2（値は platform-engineer が管理） | — |
| Firestore `publishTargets/{pid}` | AWS の region・bucket・prefix・distributionId・roleArn（audience は保存しない） | 案件ごとの公開先 [FACT:code functions/src/cms/publish/index.ts:18] | — |
| 同上 | `PRESENT_DESIGN_PROVIDER`・`PRESENT_DESIGN_STRATEGY`・`PRESENT_ART_IMAGES`・`PRESENT_IMAGE_MODEL`・`PRESENT_IMAGE_JPY_PER_IMAGE`・`PRESENT_OPENAI_MODEL`・`PRESENT_OPENAI_EFFORT` | 営業プレゼンのデザイン生成の出口・画像 [FACT:code functions/src/present/flags.ts:41] | する |
| 同上 | `STUDIO_AI_MODE`（off / internal / on）・`STUDIO_AI_IMAGES`（off / on）・`STUDIO_HTML_IO` | スタジオ AI・画像・HTML の書き出し／取り込み。internal＝全案件で生成・社内の確認だけ、on＝お客様へ依頼できる [FACT:code functions/src/studioAi/flags.ts:3] [FACT:code functions/src/studioAi/flags.ts:41]。`STUDIO_AI_PROJECT_ALLOWLIST` は読むだけで判定に使わない（廃止）[FACT:code functions/src/studioAi/flags.ts:4] | する |
| 同上 | `MIGRATION_FREEZE`（off / drain / on。既定 off。それ以外の値は on 扱い） | 移行の書き込み停止 [FACT:code functions/src/common/freeze.ts:4] | する |
| Secret Manager | `ANTHROPIC_API_KEY`・`STITCH_API_KEY`・`GEMINI_API_KEY`・`OPENAI_API_KEY`（後ろ 2 つは設定によって結ぶ） | worker だけ（診断の worker も `ANTHROPIC_API_KEY` を結ぶ [FACT:code functions/src/diagnosis/index.ts:48]） | — |
| `scripts/firebase-projects.mjs` | 本番プロジェクト ID の許可リスト・エミュレータ ID・デプロイ対象 | デプロイ・エミュレータ | する |

- **AI フラグの意味**: off＝使えない、internal＝admin かつ allowlist の案件だけ生成できる、on＝全員（役割の判定は別にある）[FACT:code functions/src/ai/flags.ts:102] [FACT:code functions/src/ai/flags.ts:103] [FACT:code functions/src/ai/flags.ts:104]。不明な値は off に倒す [FACT:code functions/src/ai/flags.ts:68]
- **営業プレゼンのモード**: off＝静的スライドだけ、mock＝固定データ（外部へ送らない）、on＝Claude＋デザイン生成の出口 [FACT:code functions/src/present/flags.ts:3]
- **本番のフラグ（d1c28e3 の `functions/.env.afro-cms-4a6ff` で確認。値はフラグで鍵ではない）**: デザインの出口 image2html・ライブ提案の保持は期限なし・スタジオ AI は internal（全案件で生成・社内の確認だけ。お客様には AI 版を見せない）・スタジオの画像 on・HTML の書き出し／取り込み internal・書き込み停止 off。AI 下書き（サイトマップ・デザイン）と診断の AI は off [FACT:code functions/.env.afro-cms-4a6ff:23] [FACT:code functions/.env.afro-cms-4a6ff:29] [FACT:code functions/.env.afro-cms-4a6ff:43]。デプロイ済みの値と一致するかは未確認
- ドリフト: `.env.example` に `VITE_FEATURE_AI_REQUIREMENTS` の行が無い。デプロイスクリプトはこのキーの明示を要求する（`scripts/deploy-firebase.mjs:9`）[OPEN Q-102]
- 本番の今のフラグの値は Firebase 上の設定で、このリポジトリの main からは確定できない。運用記録（`docs/operations/RUNBOOK_FIREBASE.md` §6.4・§6.5）には 2026-11-30 時点で要件定義書 internal・サイトマップ off・デザイン off とある [INFERENCE]（記録時点の値。今の値は未確認）
- **App Check は未強制**（`ENFORCE_APP_CHECK = false`。段階 5〜8 の関数も `enforceAppCheck: false` を直書き）[FACT:code functions/src/index.ts:50] [FACT:code functions/src/cms/callables.ts:30] [OPEN Q-101]
- `functions/.env.afro-cms-4a6ff` は Git で追跡している。中身は機能フラグ・案件 ID の allowlist・日数・円換算の数値だけで、鍵の形の値は無い（2026-12-10 にキー名と値の形を確認。値はここに写さない）[FACT:code functions/.env.afro-cms-4a6ff:1]
- callable の CORS は本番の Hosting の 2 オリジン（`<projectId>.web.app`・`.firebaseapp.com`）だけ。独自ドメインは未対応 [FACT:code functions/src/cors.ts:15] [OPEN Q-110]

### 6.3 環境の種類

| 環境 | 画面 | バックエンド | 用途 |
|---|---|---|---|
| demo | GitHub Pages（`main` への push で自動公開）[FACT:code .github/workflows/pages.yml:5] | なし | 営業説明・操作体験 |
| emulator | `npm run dev:emulator` | Auth・Firestore・Functions・Storage のエミュレータ（`demo-afro-cms`）[FACT:code scripts/emulators.mjs:14] [FACT:code firebase.json:38] | 開発・テスト |
| live | Firebase Hosting | 本番プロジェクト（許可リストの 1 件） | 実運用 |

- ステージング環境は無い（本番の許可リストは 1 件、他はエミュレータだけ）[FACT:code scripts/firebase-projects.mjs:5] [INFERENCE]（「ステージングが無い」は許可リストの件数からの推測）
- **決定 2026-12-11（ユーザー・食い違い一覧 #9）: 試験用の環境を用意する**（本番の上での試験に頼らない。固定36 11-05 の推奨は採らない）。費用はアフロが持つ（お客様に請求しない。12-11 ユーザー）。中身は **Firebase の試験用プロジェクト（本番の許可リストに追加）＋ AWS の試験用サイト（同じアカウント・試験用の配信 1 つ）**（12-11 ユーザー・Q-592）。未作成。AWS への配信は、試験環境で確かめてから本番につなぐ
- Functions エミュレータで Storage エミュレータが無いと、CMS の Storage 利用を throw で止める（ADC で本物の Storage へ出た事故の対策）[FACT:code functions/src/cms/storageGuard.ts:9]
- エミュレータの関数は、Auth・Firestore もエミュレータで `demo-` のプロジェクトでなければ起動しない（本番へ書かない）[FACT:code functions/src/index.ts:39]

## 7. ビルド・デプロイ

| 項目 | 内容 |
|---|---|
| ビルド | `npm run build:live`（型チェック＋vite）。関数は `npm run build:functions` |
| デプロイ（live） | `npm run deploy:firebase -- --project <ID> --only <対象>`。対象は `hosting`（＝`hosting:app`＋`hosting:frame`）・`hosting:app`・`hosting:frame`・`firestore:rules`・`firestore:indexes`・`functions`・`storage` [FACT:code scripts/deploy-firebase.mjs:5] [FACT:code scripts/deploy-firebase.mjs:50] |
| Hosting のサイト | `afro-cms-4a6ff`（`dist-live`。SPA・`frame-ancestors 'none'`）と `afro-cms-4a6ff-frame`（`frame-site/`。rewrites なし・厳しい CSP）の 2 つ [FACT:code firebase.json:19] [FACT:code firebase.json:36] |
| デプロイ（demo） | GitHub Actions（`pages.yml`）が `main` への push で `npm run build` → GitHub Pages。紹介ページ `lp/` は Pages のときだけ `/lp/` に足す [FACT:code .github/workflows/pages.yml:33] |
| CI | GitHub Actions は demo の公開だけ。live のテスト・デプロイの CI は無い（手元で `deploy-firebase.mjs` を実行）[INFERENCE]（workflows が `pages.yml` 1 本だけであることから） |
| ブランチ運用 | `main` が基準。段階ごとの作業ブランチを main へ merge（運用記録より）[INFERENCE] |

`scripts/deploy-firebase.mjs` の関門（送る前に止める条件）:

- `--project` は許可リストと完全一致だけ。`demo-` は拒否 [FACT:code scripts/deploy-firebase.mjs:46]
- `functions` と `hosting` を 1 回で出すのは拒否（functions を先に出す）[FACT:code scripts/deploy-firebase.mjs:60]
- hosting: `dist-live` が同じプロジェクト向けか、AI の表示フラグ 3 つが明示され `build-meta.json` と一致するか [FACT:code scripts/deploy-firebase.mjs:66] [FACT:code scripts/deploy-firebase.mjs:150]
- firestore:rules: `rules:check` と `test:rules`（1 件以上・失敗 0）を通す [FACT:code scripts/deploy-firebase.mjs:573] [FACT:code scripts/deploy-firebase.mjs:579]
- functions: ビルド・`test:functions`・`knowledge:check` を通す。AI のモードを on にするときは法務の記録（`docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md` の `AI-SCOPE` 行）を要求。営業プレゼン on は Secret・TTL policy を gcloud で確かめる [FACT:code scripts/deploy-firebase.mjs:170] [FACT:code scripts/deploy-firebase.mjs:522] [FACT:code scripts/deploy-firebase.mjs:583]
- storage: `test-storage.mjs`（Storage の Rules のテスト。1 件以上・失敗 0）を通す [FACT:code scripts/deploy-firebase.mjs:566]
- hosting:frame: 送る前に枠サイトを静的に検査（`firebase.json` の 2 つ目の entry・public・rewrites なし・CSP の各項目・`shell.js` の定数との一致）[FACT:code scripts/deploy-firebase.mjs:155]
- `--freeze`（移行の書き込み停止版を出す）: `--only firestore:rules,storage` の両方だけを許す（片方だけ・他の対象との同時は拒否）。解除は `--freeze` 無しの通常のデプロイ [FACT:code scripts/deploy-firebase.mjs:80]
- 出す順は **Rules → Functions → Hosting**。手順の正は `docs/operations/RUNBOOK_FIREBASE.md` §6

## 8. 触ると影響が大きい箇所

| 箇所 | 理由 | 影響範囲 |
|---|---|---|
| `firestore.rules` | 直接書き込みのすべての境界。段階ごとに「これより前へ戻さない床」がある（[runbooks.md](runbooks.md)） | live の全画面 |
| `functions/src/ai/authz.ts` | 関数側の認可（Rules の `roleOf` と同じ判定）。Rules と食い違うと権限の穴になる | AI・サイトマップ・デザイン・営業プレゼンの callable |
| `functions/src/ai/limits.ts`・`functions/src/ai/shared/presentContract.ts` の `PRESENT_CAPS` | 回数・費用の上限の唯一の置き場。変更はユーザー確認 | AI の費用 |
| `functions/src/ai/flags.ts`・`functions/src/present/flags.ts` | 既定 off・不明値 off の fail-closed | AI の有効・無効 |
| `functions/src/index.ts` の `setGlobalOptions`・SA 名 | 全関数のリージョン・SA。SA が無いとデプロイが失敗する | 全関数 |
| `src/live/functionsRegion.ts` | 画面の送り先と CSP。関数のリージョンと一致必須（テストで検査） | live の callable 全部 |
| `vite.config.ts` | モードの分岐・CSP・build-meta | demo と live の両方 |
| `storage.rules` | Storage の境界。Firestore の参照は 2 回まで（3 回目を足すと全拒否になる旨がコードにある） [FACT:code storage.rules:3] | CMS の画像 |
| `functions/src/cms/publish/keys.ts`・`index.ts` | AWS へ書けるパス（`news/`・`_cms/`・`p/`）・予約語・audience の組み立て。緩めるとお客様の公開サイトの上書き・他のお客様への越境になる [FACT:code functions/src/cms/publish/keys.ts:9] [FACT:code functions/src/cms/publish/keys.ts:14] | お客様の公開サイト |
| `functions/src/common/freeze.ts`・`freezeTable.ts` | すべての関数の登録が通る包み。分類表に無い関数は読み込みで落ちる。`MIGRATION_FREEZE` の綴り違いは on（停止）扱い | 全関数 |
| `functions/src/studioAi/`・`functions/src/ai/shared/studioAiContract.ts`（`STUDIO_CAPS`・`STUDIO_AI_PROJECT_COLLECTIONS`） | スタジオ AI の上限と、案件の全削除が消すコレクションの一覧（足し忘れると削除漏れ） | スタジオ AI の費用・削除 |
| `firebase.json` の hosting の 2 つ目（frame）・`frame-site/` | アバターの枠の CSP。緩めるとアプリのオリジンから外部スクリプトを動かせてしまう | アバター |
| `scripts/deploy-firebase.mjs`・`scripts/firebase-projects.mjs` | 本番への唯一の入口と関門。この PC の gcloud の既定は別案件の本番なので、既定に頼らない作り [FACT:code scripts/firebase-projects.mjs:2] | 本番 |

---

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-100 | — | （解消 2026-12-10）Storage を使わない方針か → 段階 5〜8 で使うことになった | — | `firebase.json:6` |
| Q-581 | IMPORTANT | live の CSP（`connect-src`）に Storage のオリジンが無い。本番の CMS で画像のアップロード・表示が動いているか | A: 本番でログインして確かめ、拒否されていれば `vite.config.ts` に Storage のオリジンを足す（推奨）／ B: 現状のまま | `vite.config.ts:35`・`src/live/pages/LiveCmsPage.tsx:256`。CHANGELOG の本番記録は「ログインが要る画面は未検証」 |
| Q-101 | IMPORTANT | App Check をいつ強制するか（今は全 callable で未強制） | A: 外部のお客様を招待する前に有効化（推奨）／ B: 当面このまま | `functions/src/index.ts:45` |
| Q-102 | NON-BLOCKING | `.env.example` に `VITE_FEATURE_AI_REQUIREMENTS` を足すか | A: 足す（推奨。デプロイが要求するキー）／ B: 運用手順だけで足りる | `scripts/deploy-firebase.mjs:9`・`.env.example` |
| Q-103 | NON-BLOCKING | AI のモデルを用途で使い分ける方針を持つか。`AI_ROUTER.md` に Claude の記録を足すか | A: 単一モデルのまま、`AI_ROUTER.md` に現状を追記（推奨）／ B: 用途別ルーティングを設計する（費用・品質の評価が要る） | `functions/src/ai/generateDraft.ts:30` |
| Q-110 | NON-BLOCKING | 独自ドメインで公開するか（callable の CORS と Auth の承認済みドメインの追加が要る） | A: 当面 web.app のまま／ B: 独自ドメインを決めて追加 | `functions/src/cors.ts:15` |

## 変更履歴

| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 販売・引き継ぎ用の正式資料 | | |
| 2026-12-10 | 0.2.0 | §1・§2・§3・§4・§5・§6・§7・§8（Storage・AWS・診断・publisher SA・CMS_PUBLISH_MODE・CSP の疑い） | 段階 5〜8 の本番反映に追従 | | |
| 2026-12-10 | 0.2.1 | §1（公開先）・§4（構成図の AWS） | AWS は「お客様ごと」から「AFRO の単一アカウント」へ（ユーザー決定 D-1） | | |
| 2026-12-23 | 0.3.0 | §1（認証・AI の出口）・§2（studioAi・common・frame-site・migration・lp・停止版の Rules）・§4（構成図・スタジオ AI の流れ・アバターの枠）・§5（Gemini・OpenAI・AgentBase）・§6.2（出口・スタジオ・書き込み停止の名前、本番のフラグ）・§7（Hosting 2 サイト・frame の関門・--freeze・lp）・§8 を差分更新 | main d1c28e3 までの変更に追従 | | |
