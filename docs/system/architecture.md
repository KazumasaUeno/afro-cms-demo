---
doc_id: DOC-ARCH-SYSTEM
doc_type: system-architecture
title: アフロCMS システム構成書
features: [SYSTEM]
version: 0.1.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-FEAT-SYSTEM, DOC-API-SYSTEM, DOC-RB-SYSTEM, DOC-DMIG-SYSTEM, DOC-DB-SYSTEM, DOC-PERM-SYSTEM]
code: [vite.config.ts, firebase.json, functions/src/**, src/live/**, scripts/deploy-firebase.mjs, scripts/firebase-projects.mjs, .github/workflows/pages.yml]
tests: [tests/functions/**, tests/rules/**, tests/unit/**]
prs: []
superseded_by: null
---
# アフロCMS — システム構成書（ARCHITECTURE）

| 項目 | 値 |
|---|---|
| 管理担当 | lead-architect / platform-engineer |
| 基準コミット | `origin/main` 2093672（2026-12-09） |
| 書き方 | 現状調査。コードから読んだ「いまの動き」を書く。正式な仕様ではない |

> この資料は全体の地図。関数ごとの入出力は [api.md](api.md)（DOC-API-SYSTEM）、戻し方は [runbooks.md](runbooks.md)（DOC-RB-SYSTEM）、データ移行は [data-migration.md](data-migration.md)（DOC-DMIG-SYSTEM）。
> 設計の経緯は `docs/design/BACKEND_FIREBASE.md`・`docs/design/BACKEND_PLAN.md`（作業メモ。コードと違うところはコードが正）。

---

## 1. 技術スタック

| 層 | 使っているもの | 根拠 |
|---|---|---|
| 画面 | React 18・MUI 5・React Router 7・Vite 8（TypeScript） | `package.json` の dependencies |
| 画面のデータ（live） | Firebase JS SDK（Auth・Firestore・Functions の呼び出し） | [FACT:code src/live/firebase.ts:31] [FACT:code src/live/firebase.ts:32] |
| 画面のデータ（demo） | ブラウザの localStorage（キー 1 つ） | [FACT:code src/services/storage.ts:8] |
| サーバー | Cloud Functions for Firebase（第 2 世代 API・Node.js 22） | [FACT:code firebase.json:10] [FACT:code functions/package.json:7] |
| DB | Cloud Firestore | `firebase.json` の firestore 節 |
| 認証 | Firebase Authentication（メール＋パスワード。セッションはタブ単位の sessionStorage） | [FACT:code src/live/firebase.ts:31] |
| AI | Anthropic Claude（全用途で同じモデル `claude-sonnet-5-5`）／ Google Stitch（営業プレゼンの画面案だけ） | [FACT:code functions/src/ai/generateDraft.ts:30] [FACT:code functions/src/present/stitch.ts:25] |

- **Firebase Storage は使っていない**。`firebase.json` に storage 節が無く、リポジトリに `storage.rules` も無い。デプロイ対象の許可リストにも無い [FACT:code scripts/firebase-projects.mjs:11]。`src/services/storage.ts` は localStorage の読み書き（名前が紛らわしいが Firebase Storage ではない）[FACT:code src/services/storage.ts:8]
  - ドリフト: `docs/FEATURES.md` のヘッダの `code` に `storage.rules` がある。実在しない [OPEN Q-100]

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
| `functions/src/present/` | ライブ営業プレゼン（Claude＋Stitch） |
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
| Scheduler | AI 下書きの生出力の期限削除（毎日 03:30 JST） | [FACT:code functions/src/ai/limits.ts:145] [FACT:code functions/src/ai/limits.ts:146] |

- 実行のサービスアカウントは 2 種類: callable・トリガー・削除ジョブは `afro-cms-functions@`、AI の worker は `afro-cms-ai-worker@` [FACT:code functions/src/index.ts:54] [FACT:code functions/src/ai/index.ts:45]
- 全関数の既定: リージョン asia-northeast1・最大 2 インスタンス・256MiB・30 秒 [FACT:code functions/src/index.ts:57]。個別に上書きする関数は [api.md](api.md) に書く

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
    SM["Secret Manager<br/>ANTHROPIC_API_KEY / STITCH_API_KEY"]
  end

  subgraph EXT["外部サービス"]
    CLAUDE["Anthropic API<br/>api.anthropic.com"]
    STITCH["Google Stitch<br/>stitch.googleapis.com"]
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
```

- ブラウザから直接つながる先は Firestore・Auth（identitytoolkit / securetoken）・Functions のオリジンだけ。CSP の `connect-src` で固定している [FACT:code vite.config.ts:35] [FACT:code vite.config.ts:37]。AI・Stitch・お客様サイトへはブラウザから接続しない（サーバー経由）
- Functions のリージョンは画面側の定数と関数側の定数を一致させている [FACT:code src/live/functionsRegion.ts:5] [FACT:code functions/src/index.ts:39]
- Firestore のロケーションはコードに無い。コメントに「Firestore と同じ東京」とある [FACT:code src/live/functionsRegion.ts:2]。実際のロケーションは Console で確認が要る [INFERENCE]
- 営業プレゼンの Stitch の鍵は `stitch.googleapis.com` にだけ送る [FACT:code functions/src/present/stitch.ts:12]
- Claude の接続先は `https://api.anthropic.com` [FACT:code functions/src/present/claude.ts:357]

## 5. 外部サービス・依存

| サービス | 用途 | 使う関数 | 鍵の置き場 | 止め方 |
|---|---|---|---|---|
| Anthropic Claude | 要件定義書・サイトマップ・デザイン文言の下書き、営業プレゼンの分析・確認 | 4 つの worker | Secret `ANTHROPIC_API_KEY`（worker だけに結ぶ）[FACT:code functions/src/ai/index.ts:57] | 各 `*_MODE=off`（§6.2） |
| Google Stitch | 営業プレゼンの画面案の生成 | `presentRunTask` | Secret `STITCH_API_KEY`（`PRESENT_AI_MODE=on` のときだけ結ぶ）[FACT:code functions/src/present/flags.ts:70] | `PRESENT_AI_MODE=off` |
| お客様の現行サイト | 基本チェック・ナビ取得・営業プレゼンの Before | AI worker・`startPresentRun` | なし | 各モード off |
| GitHub Pages | demo 版の公開 | — | なし（GitHub Actions の OIDC） | workflow を止める |

- AI のモデル選択（ルーティング）は無い。要件定義書・サイトマップ・デザイン・営業プレゼンのすべてが `DEFAULT_AI_CONFIG.model`（`claude-sonnet-5-5`）を使う [FACT:code functions/src/ai/generateDraft.ts:30] [FACT:code functions/src/ai/generateSitemap.ts:20] [FACT:code functions/src/ai/generateDesignCopy.ts:21] [FACT:code functions/src/present/claude.ts:56]。単価表（`functions/src/ai/pricing.json`）に無いモデルは実行時に拒否する [FACT:code functions/src/ai/generateDraft.ts:90]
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
| 同上 | `AI_REQUIREMENTS_PROPOSAL_VERSION`（2 / 3。既定 2） | 要件定義書の提案の版 [FACT:code functions/src/ai/flags.ts:40] | する |
| 同上 | `AI_SITEMAP_RETENTION_DAYS`・`AI_DESIGN_RETENTION_DAYS` | 期限削除の日数（コードに既定値なし）[FACT:code functions/src/ai/purge.ts:4] | する |
| 同上 | `PRESENT_AI_MODE`（off / mock / on）・`PRESENT_RUN_TTL_HOURS`・費用の params | 営業プレゼン [FACT:code functions/src/present/flags.ts:19] [FACT:code functions/src/present/flags.ts:20] | する |
| Secret Manager | `ANTHROPIC_API_KEY`・`STITCH_API_KEY` | worker だけ | — |
| `scripts/firebase-projects.mjs` | 本番プロジェクト ID の許可リスト・エミュレータ ID・デプロイ対象 | デプロイ・エミュレータ | する |

- **AI フラグの意味**: off＝使えない、internal＝admin かつ allowlist の案件だけ生成できる、on＝全員（役割の判定は別にある）[FACT:code functions/src/ai/flags.ts:90] [FACT:code functions/src/ai/flags.ts:91] [FACT:code functions/src/ai/flags.ts:92]。不明な値は off に倒す [FACT:code functions/src/ai/flags.ts:61]
- **営業プレゼンのモード**: off＝静的スライドだけ、mock＝固定データ（外部へ送らない）、on＝Claude＋Stitch [FACT:code functions/src/present/flags.ts:3] [FACT:code functions/src/present/flags.ts:29]
- ドリフト: `.env.example` に `VITE_FEATURE_AI_REQUIREMENTS` の行が無い。デプロイスクリプトはこのキーの明示を要求する（`scripts/deploy-firebase.mjs:9`）[OPEN Q-102]
- 本番の今のフラグの値は Firebase 上の設定で、このリポジトリの main からは確定できない。運用記録（`docs/operations/RUNBOOK_FIREBASE.md` §6.4・§6.5）には 2026-11-30 時点で要件定義書 internal・サイトマップ off・デザイン off とある [INFERENCE]（記録時点の値。今の値は未確認）
- **App Check は未強制**（`ENFORCE_APP_CHECK = false`）[FACT:code functions/src/index.ts:45] [OPEN Q-101]
- callable の CORS は本番の Hosting の 2 オリジン（`<projectId>.web.app`・`.firebaseapp.com`）だけ。独自ドメインは未対応 [FACT:code functions/src/cors.ts:15] [OPEN Q-110]

### 6.3 環境の種類

| 環境 | 画面 | バックエンド | 用途 |
|---|---|---|---|
| demo | GitHub Pages（`main` への push で自動公開）[FACT:code .github/workflows/pages.yml:5] | なし | 営業説明・操作体験 |
| emulator | `npm run dev:emulator` | Auth・Firestore・Functions のエミュレータ（`demo-afro-cms`）[FACT:code scripts/emulators.mjs:14] | 開発・テスト |
| live | Firebase Hosting | 本番プロジェクト（許可リストの 1 件） | 実運用 |

- ステージング環境は無い（本番の許可リストは 1 件、他はエミュレータだけ）[FACT:code scripts/firebase-projects.mjs:5] [INFERENCE]（「ステージングが無い」は許可リストの件数からの推測）
- エミュレータの関数は、Auth・Firestore もエミュレータで `demo-` のプロジェクトでなければ起動しない（本番へ書かない）[FACT:code functions/src/index.ts:34]

## 7. ビルド・デプロイ

| 項目 | 内容 |
|---|---|
| ビルド | `npm run build:live`（型チェック＋vite）。関数は `npm run build:functions` |
| デプロイ（live） | `npm run deploy:firebase -- --project <ID> --only <対象>`。対象は `hosting`・`firestore:rules`・`firestore:indexes`・`functions` だけ [FACT:code scripts/firebase-projects.mjs:11] |
| デプロイ（demo） | GitHub Actions（`pages.yml`）が `main` への push で `npm run build` → GitHub Pages [FACT:code .github/workflows/pages.yml:28] [FACT:code .github/workflows/pages.yml:46] |
| CI | GitHub Actions は demo の公開だけ。live のテスト・デプロイの CI は無い（手元で `deploy-firebase.mjs` を実行）[INFERENCE]（workflows が `pages.yml` 1 本だけであることから） |
| ブランチ運用 | `main` が基準。段階ごとの作業ブランチを main へ merge（運用記録より）[INFERENCE] |

`scripts/deploy-firebase.mjs` の関門（送る前に止める条件）:

- `--project` は許可リストと完全一致だけ。`demo-` は拒否 [FACT:code scripts/deploy-firebase.mjs:46]
- `functions` と `hosting` を 1 回で出すのは拒否（functions を先に出す）[FACT:code scripts/deploy-firebase.mjs:60]
- hosting: `dist-live` が同じプロジェクト向けか、AI の表示フラグ 3 つが明示され `build-meta.json` と一致するか [FACT:code scripts/deploy-firebase.mjs:66] [FACT:code scripts/deploy-firebase.mjs:150]
- firestore:rules: `rules:check` と `test:rules`（1 件以上・失敗 0）を通す [FACT:code scripts/deploy-firebase.mjs:542] [FACT:code scripts/deploy-firebase.mjs:548]
- functions: ビルド・`test:functions`・`knowledge:check` を通す。AI のモードを on にするときは法務の記録（`docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md` の `AI-SCOPE` 行）を要求。営業プレゼン on は Secret・TTL policy を gcloud で確かめる [FACT:code scripts/deploy-firebase.mjs:170] [FACT:code scripts/deploy-firebase.mjs:499] [FACT:code scripts/deploy-firebase.mjs:552]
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
| `scripts/deploy-firebase.mjs`・`scripts/firebase-projects.mjs` | 本番への唯一の入口と関門。この PC の gcloud の既定は別案件の本番なので、既定に頼らない作り [FACT:code scripts/firebase-projects.mjs:2] | 本番 |

---

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-100 | NON-BLOCKING | Firebase Storage は今後も使わない方針でよいか（`FEATURES.md` の `storage.rules` の記載を消すか） | A: 使わない・記載を消す（推奨。実装も許可リストも無い）／ B: 今後使う予定がある | `firebase.json`・`scripts/firebase-projects.mjs:11` |
| Q-101 | IMPORTANT | App Check をいつ強制するか（今は全 callable で未強制） | A: 外部のお客様を招待する前に有効化（推奨）／ B: 当面このまま | `functions/src/index.ts:45` |
| Q-102 | NON-BLOCKING | `.env.example` に `VITE_FEATURE_AI_REQUIREMENTS` を足すか | A: 足す（推奨。デプロイが要求するキー）／ B: 運用手順だけで足りる | `scripts/deploy-firebase.mjs:9`・`.env.example` |
| Q-103 | NON-BLOCKING | AI のモデルを用途で使い分ける方針を持つか。`AI_ROUTER.md` に Claude の記録を足すか | A: 単一モデルのまま、`AI_ROUTER.md` に現状を追記（推奨）／ B: 用途別ルーティングを設計する（費用・品質の評価が要る） | `functions/src/ai/generateDraft.ts:30` |
| Q-110 | NON-BLOCKING | 独自ドメインで公開するか（callable の CORS と Auth の承認済みドメインの追加が要る） | A: 当面 web.app のまま／ B: 独自ドメインを決めて追加 | `functions/src/cors.ts:15` |

## 変更履歴

| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 販売・引き継ぎ用の正式資料 | | |
