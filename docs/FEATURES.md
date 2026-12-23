---
doc_id: DOC-FEAT-SYSTEM
doc_type: feature-list
title: アフロ AI CMS 機能台帳（FEATURES）
features: [SYSTEM]
version: 0.3.1
status: draft
owner: product-manager
approver: null
created: 2026-12-09
updated: 2026-12-23
related: [DOC-DOCREG-SYSTEM, DOC-ARCH-SYSTEM]
code: [src/**, functions/src/**, firestore.rules, firestore.indexes.json, storage.rules]
tests: [tests/**]
prs: []
superseded_by: null
---
# アフロ AI CMS — FEATURES（機能台帳）

| 項目 | 値 |
|---|---|
| 管理担当 | product-manager |
| 最終更新 | 2026-12-23 |
| 基準コミット | `origin/main` d1c28e3（2026-12-22。前回 88ae9d1、初版 2093672） |

> **このファイルの役割**: 機能一覧と、各機能が**本番（live）で動いているか／デモ版だけか**の管理。「実装済み」と「予定」を混同しない。
> 機能の区切りと FEAT 番号は 2026-12-09 の現状調査で AI が仮に付けたもの [INFERENCE]。ユーザーの確認待ち [OPEN Q-001]。

## アプリの 2 つの動作モード

| モード | 入口 | データ | 用途 |
|---|---|---|---|
| **live（本番）** | `src/live/main.tsx`（`npm run build:live`） | Firebase（Auth / Firestore / Functions / Hosting / Cloud Storage）。Storage は CMS の画像と公開の DryRun 出力だけ [FACT:code firebase.json:6] [FACT:code storage.rules:19]。お客様サイトの公開先として AWS（S3＋CloudFront）の口があるが、本番は未設定（DryRun）[INFERENCE: `CMS_PUBLISH_MODE` が追跡中の env ファイルに無い。`functions/src/cms/publish/index.ts:40`]。AI アバターを載せる枠サイト（Hosting `afro-cms-4a6ff-frame`、`frame-site/`）は 2026-12-13 から本番 [FACT:doc CHANGELOG「ライブ提案の After に AI アバター」]。AWS への移行は準備だけ（書き出し・変換・投入の道具 `migration/` と書き込み停止の仕組み。停止は off [FACT:code functions/.env.afro-cms-4a6ff:43]。本番データの移行は未実行 [FACT:doc CHANGELOG 0.74.0]） | Aigran 案件などの実運用 |
| **demo** | `src/main.tsx`（`npm run build`） | ブラウザの localStorage（モック） | 営業説明・操作体験（GitHub Pages）。紹介ページ（LP）も Pages の `/lp/` だけに置く（FEAT-019） |

## 段階の定義

| 段階 | 意味 |
|---|---|
| **Production** | live で本番稼働中 |
| **Demo** | demo 版の画面だけ（モックデータ。live には無い） |
| **開発中** | live 版を別ブランチで実装中（未マージ） |
| **見送り** | 作らないと決めた（理由を書く） |

## 機能一覧

| # | 機能 | 概要 | 誰のため | 段階 | 状態 | 要望元 |
|---|---|---|---|---|---|---|
| FEAT-001 | 認証・ログイン | 管理者・開発者・お客様の 3 つの入口のログイン、セッション管理。「ログインしたままにする」（任意・既定 off）とユーザー名の自動入力 | 全利用者 | Production | 稼働中（ログインしたままは 0.73.3・2026-12-18）[FACT:code src/live/auth.tsx] | アフロCMS草案.pptx |
| FEAT-002 | ユーザー・権限管理 | 社内メンバー・開発者・お客様アカウントの管理と招待 | 管理者 | Production | 稼働中 | 同上 |
| FEAT-003 | 案件管理・ダッシュボード・タスク | 案件の登録・一覧・詳細、制作段階と進捗の表示、タスク。公開後は「⑦ 運用」と「⑧ 改善」を並行して開ける | 管理者・開発者 | Production | 稼働中（運用・改善の並行は 2026-12-11）[FACT:doc commit 9c73c65] | 同上 |
| FEAT-004 | 営業プレゼン | 営業プレゼン、AI によるライブ提案（今のサイト URL → ヒアリング → 3 案〔ミニマル／クリエイティブ／リッチ〕→ Before/After・改善ポイントの番号 → PDF）。リニューアルと新設の両方、PC＋スマホ案、自由設計（文章＋写真）、AI デザイナーのコメント、After に AI アバター（チャット送信可）。提案は期限なしで残し一覧から削除できる。HTML のダウンロードは無し（PDF だけ） | 管理者（営業） | Production | 稼働中。デザイン生成は image2html・3 案の分け方は roles [FACT:code functions/.env.afro-cms-4a6ff:23] [FACT:code functions/.env.afro-cms-4a6ff:36]、保持期限なし [FACT:code functions/.env.afro-cms-4a6ff:18]。0.73.5（2026-12-18）とアバターのチャット送信（2026-12-22）まで本番 [FACT:doc CHANGELOG] | 同上 |
| FEAT-005 | ヒアリング・要件定義書 | ヒアリング入力、AI による要件定義書の下書き、お客様の承認 | 管理者・開発者・お客様 | Production | 稼働中。AI 下書きは internal（許可した 2 案件だけ）[FACT:code functions/.env.afro-cms-4a6ff:2] | 同上 |
| FEAT-006 | スケジュール・WBS | 制作スケジュールと WBS の作成、お客様の承認 | 管理者・開発者・お客様 | Production | 稼働中 | 同上 |
| FEAT-007 | サイトマップ | サイトマップの作成・編集（ページの URL パスも編集可）、お客様の承認（AI 生成は本番で off） | 管理者・開発者・お客様 | Production | 稼働中（AI 生成は off [FACT:code functions/.env.afro-cms-4a6ff:7] [OPEN Q-350]。URL パスの編集は 2026-12-14） | 同上 |
| FEAT-008 | デザイン（デザインスタジオ） | ページごとに AI のデザイン 3 案（今のサイトの画像を使用）、案ごとのメモ、ピン（指摘の印）、お客様の採用・承認。承認後の手直し（HTML の書き出し → 取り込み → 再承認）。旧来のスタジオは外し AI 3 案だけ（2026-12-13）。生成は Stitch をやめ image2html（Claude＋Gemini）（2026-12-21） | 管理者・開発者・お客様 | Production | 稼働中（**internal: 全案件で生成・社内の確認と代理承認まで。お客様には AI 版を見せない**。許可リスト `STUDIO_AI_PROJECT_ALLOWLIST` は 2026-12-13 から判定に使わない）[FACT:code functions/.env.afro-cms-4a6ff:29] [FACT:code functions/src/studioAi/flags.ts:3-4]。画像 on [FACT:code functions/.env.afro-cms-4a6ff:32]、手直しは internal [FACT:code functions/.env.afro-cms-4a6ff:34]（CHANGELOG 0.65.0 の見出しは「未デプロイ」のまま。後の functions の反映に含まれた [INFERENCE: 12-17・12-21 の functions 全件 deploy は main から]）。旧 AI デザイン生成は off [FACT:code functions/.env.afro-cms-4a6ff:10] | 同上 |
| FEAT-009 | 相談チャット | 社内・お客様との相談スレッド | 全利用者 | Production | 稼働中 | 同上 |
| FEAT-010 | お客様ポータル | お客様が承認・スケジュール・相談を行う画面、管理者による代理承認。デザインの手直し版の再承認（変わったページの印つき） | お客様 | Production | 稼働中 | 同上 |
| FEAT-011 | 品質管理（段階5） | 品質チェック（161 項目・対象外の指定）、お客様の品質確認（納品検収）。管理者はお客様側を代理でチェックできる（代理の印を残す）。live では「制作の完了」の宣言と承認もこの画面から行う | 管理者・開発者・お客様 | Production | 稼働中（2026-12-09 本番反映。161 項目は 12-10。代理チェックは 12-14）[FACT:code src/live/LiveApp.tsx:99] [FACT:code functions/src/quality/check.ts:4] | 同上 |
| FEAT-012 | リリース（段階6） | 公開予定日・公開日時・制作中サイトの URL の表示。live は読み取り専用（公開の承認・公開作業の管理は demo だけ） | 管理者・開発者 | Production（読み取り専用）／ 公開作業の管理は Demo | live の表示は 2026-12-15 のユーザー指示で demo と同じ見た目で追加 [FACT:code src/live/pages/LiveReleasePage.tsx:12] [FACT:code src/live/LiveApp.tsx:104]。公開作業の管理は live 見送りのまま（ユーザー判断 2026-12-09。ADR-0002）。live の段階の導出は release を通らない [FACT:code functions/src/shared/stage58/stage.ts:2] | 同上 |
| FEAT-013 | CMS 運用（段階7） | ページ編集・お知らせ・公開承認・予約公開・版の履歴・画像（live）。フォームは demo だけ | 管理者・開発者・お客様 | Production | 稼働中（2026-12-09 本番反映）。公開先は DryRun（Storage へ記録だけ。AWS へは出していない）[FACT:code src/live/LiveApp.tsx:100] [FACT:code functions/src/cms/publish/index.ts:40] | 同上 |
| FEAT-014 | 改善・AI 診断（段階8） | 4 か月ごとのサイト診断（基本チェック＋AI 分析）、お客様への共有、フォローアップの下書き。基本診断のレポートは「要約・分類別カード・直し方カード」。アクセス・問い合わせの数値は、解析が未接続の間は「デモ」と明記した見本を出し、表示の on/off を切り替えられる | 管理者・開発者・お客様 | Production | 稼働中（2026-12-09 本番反映。レポート刷新・デモ表示は 2026-12-21）。**AI の分析は off**（基本チェックだけ）[FACT:code functions/.env.afro-cms-4a6ff:25] [FACT:code src/live/LiveApp.tsx:102] | 同上 |
| FEAT-015 | サイネージ | 店頭サイネージのスライド編集・再生 | お客様 | Demo | live なし | 同上 |
| FEAT-016 | 設定 | アプリ設定・デモ初期化 | 管理者 | Demo | live なし | 同上 |
| FEAT-017 | AI SEO（見た目だけのモック） | AI による SEO の運用・改善の画面。固定の見本で、どこにも送らず保存もしない。案件の「⑦ 運用」「⑧ 改善」から開く（サイドメニューには無い）。改善はリリース後に開放予定 | 管理者・開発者 | Production（モック） | live にも同じモックを置く（2026-12-11 ユーザー判断）[FACT:code src/live/pages/LiveAiSeoPage.tsx:8] [FACT:code src/live/LiveApp.tsx:106] | 2026-12-11 定例 |
| FEAT-018 | プライバシーポリシー | ログイン後に読めるプライバシーポリシーのページ。アカウントのポップアップから開く | 全利用者 | Production | 稼働中（2026-12-21）。live だけ（demo には無い）[FACT:code src/live/LiveApp.tsx:109-111] | 2026-12-21 |
| FEAT-019 | 紹介ページ（LP） | 製品の紹介ページ（静的 HTML） | 見込み客 | Demo（公開デモの `/lp/` だけ） | GitHub Pages だけに置き、本番（hosting:app）には入れない（2026-12-22）[FACT:code lp/index.html] | 2026-12-22 定例 |

**要望元**: 業務要件の一次資料 `アフロCMS草案.pptx`（README 記載）。機能ごとの対応は未確認 [OPEN Q-001]。

## 機能台帳（担当・作業範囲・接続部分）

| 機能ID | 機能名 | 概要 | 担当 | 作業範囲 | 対象 画面/API/DB | 接続部分 | 依存 | 関連資料 | 実装状況 | テスト状況 | ブランチ/PR | 完了条件 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| FEAT-001 | 認証・ログイン | 3 入口のログインとセッション | 未割当 | `src/live/auth.tsx`, `src/live/session.ts`, `src/live/pages/LiveLoginPage.tsx`, `src/features/auth/**` | /login, /dev/login, /portal/login / Firebase Auth / `accounts` | `docs/system/permissions.md` | — | DOC-REQ-FEAT001, DOC-DSN-FEAT001, DOC-UTS-FEAT001 | 完了 | 一部 | — | 資料 approved |
| FEAT-002 | ユーザー・権限管理 | メンバー・お客様アカウントと招待 | 未割当 | `src/features/users/**`, `src/live/invite.ts`, `src/live/pages/LiveUsersPage.tsx` | /users / callable（招待） / `accounts`・`invites` ほか | `docs/system/permissions.md`, `docs/system/api.md` | FEAT-001 | DOC-REQ-FEAT002, DOC-DSN-FEAT002, DOC-UTS-FEAT002 | 完了 | 一部 | — | 資料 approved |
| FEAT-003 | 案件管理・ダッシュボード・タスク | 案件と段階・進捗 | 未割当 | `src/features/projects/**`, `src/features/home/**`, `src/features/dev/**`, `src/live/model.ts`, `src/live/dashboard.ts`, `src/live/tasks.ts`, `src/live/projectView.ts` | /dashboard, /projects/**, /tasks / — / `projects` ほか | `docs/system/database.md` | FEAT-001 | DOC-REQ-FEAT003, DOC-DSN-FEAT003, DOC-UTS-FEAT003 | 完了 | 一部 | — | 資料 approved |
| FEAT-004 | 営業プレゼン | プレゼンと AI ライブ提案・AI アバター | 未割当 | `src/features/present/**`, `functions/src/present/**`（`image2html.ts`・`avatar.ts` ほか）, `frame-site/**`（アバターの枠サイト。hosting:frame） | /present, /present/live / present 系 callable / present の run（期限なし） | `docs/system/api.md` | — | DOC-REQ-FEAT004, DOC-DSN-FEAT004, DOC-UTS-FEAT004 | 完了 | 一部 | — | 資料 approved |
| FEAT-005 | ヒアリング・要件定義書 | ヒアリングと AI 下書き | 未割当 | `src/features/requirements/**`, `src/live/pages/LiveRequirementsPage.tsx`, `src/live/pendingAnswers.ts`, `functions/src/ai/**` | /ai-studio/** / AI 系 callable / `projects/*/requirements` ほか | `docs/system/api.md`, `docs/system/database.md` | FEAT-003 | DOC-REQ-FEAT005, DOC-DSN-FEAT005, DOC-UTS-FEAT005 | 完了 | 一部 | — | 資料 approved |
| FEAT-006 | スケジュール・WBS | 日程と WBS | 未割当 | `src/features/schedule/**`, `src/live/schedule.ts`, `src/live/portalSchedule.ts` | /schedule, /portal/schedule / — / schedule 系 | `docs/system/database.md` | FEAT-005 | DOC-REQ-FEAT006, DOC-DSN-FEAT006, DOC-UTS-FEAT006 | 完了 | 一部 | — | 資料 approved |
| FEAT-007 | サイトマップ | AI サイトマップ | 未割当 | `src/features/sitemap/**`, `src/live/sitemap.ts`, `src/live/portalSitemap.ts`, `functions/src/sitemap/**` | /site / sitemap 系 callable / sitemap 系 | `docs/system/api.md` | FEAT-006 | DOC-REQ-FEAT007, DOC-DSN-FEAT007, DOC-UTS-FEAT007 | 完了 | 一部 | — | 資料 approved |
| FEAT-008 | デザイン（デザインスタジオ） | ページごとの AI 3 案・画像・ピン・メモ・手直しと再承認 | 未割当 | `src/features/design/**`, `src/live/design.ts`, `src/live/portalDesign.ts`, `src/live/pages/LiveDesignStudioPage.tsx`, `src/live/LiveStudioAiSection.tsx`, `src/live/LiveRefineSection.tsx`, `src/live/studioAiApi.ts`, `src/live/designPinsApi.ts`, `src/live/designRefine*.ts`, `functions/src/design/**`, `functions/src/studioAi/**` | /ai-studio/design/**, /dev/design/**, /design-preview / design・studioAi 系 callable（`submitStudioDesign`・`designPin`・`transitionDesignRefine` ほか） / design 系・版の目録・ピン・`designRefine/**` | `docs/system/api.md` | FEAT-007 | DOC-REQ-FEAT008, DOC-DSN-FEAT008, DOC-UTS-FEAT008 | 完了 | 一部 | — | 資料 approved |
| FEAT-009 | 相談チャット | 相談スレッド | 未割当 | `src/features/chat/**`, `src/live/consult.ts`, `src/live/pages/LiveConsultPage.tsx` | /chat, /dev/chat, /portal/chat / — / 相談系 | `docs/system/database.md` | FEAT-001 | DOC-REQ-FEAT009, DOC-DSN-FEAT009, DOC-UTS-FEAT009 | 完了 | 一部 | — | 資料 approved |
| FEAT-010 | お客様ポータル | 承認・代理承認 | 未割当 | `src/live/pages/PortalApprovalPage.tsx`, `src/live/LiveShell.tsx`（portal ルート）。`src/features/portal/**` の多くは demo 専用, `src/live/proxyApproval.ts` | /portal/** / 承認系 callable / 承認系 | `docs/system/permissions.md` | FEAT-005〜008 | DOC-REQ-FEAT010, DOC-DSN-FEAT010, DOC-UTS-FEAT010 | 完了 | 一部 | — | 資料 approved |
| FEAT-011 | 品質管理（＋制作の完了） | 品質チェックと納品検収 | 未割当 | `src/features/quality/**`, `src/live/pages/LiveQualityPage.tsx`, `src/live/pages/LivePortalQualityPage.tsx`, `src/live/pages/LiveBuildPanel.tsx`, `functions/src/quality/**`, `functions/src/build/**`, `functions/src/shared/quality/**` | /quality, /dev/quality, /portal/quality, /portal/build / quality・build 系 callable / `projects/*/quality` ほか | `docs/system/api.md`, `docs/system/database.md` | FEAT-008 | DOC-REQ-FEAT011（設計・テストは別担当が作成中） | 完了 | 一部 | main にマージ済み | 資料 approved |
| FEAT-012 | リリース | live は読み取り専用の表示だけ | 未割当 | `src/features/release/**`（`ReleaseLiveView` は live と共有）, `src/live/pages/LiveReleasePage.tsx`, `src/live/release.ts` | /release, /dev/release / — / 案件の要約・`build.stagingUrl`（読むだけ） | — | FEAT-011 | DOC-REQ-FEAT012 | 表示は完了。公開作業の管理は live 見送り | 未 | main にマージ済み | — |
| FEAT-013 | CMS 運用 | ページ・お知らせ・公開承認・公開 | 未割当 | `src/features/cms/**`（demo と共有の View）, `src/live/pages/LiveCmsPage.tsx`, `src/live/pages/LiveCms/**`, `functions/src/cms/**`, `storage.rules`。`src/features/forms/**`・`src/features/assets/**` は demo だけ | /cms, /cms/news, /dev/cms, /dev/news, /portal/pages, /portal/news, /portal/publish / CMS 系 callable・`cmsTick`・`deliverCmsPublishTask` / `cmsPages`・`cmsEvents`・`publishJobs`・`publishTargets` ほか・Storage | `docs/system/api.md`, `docs/system/database.md`, `docs/system/architecture.md` | FEAT-011 | DOC-REQ-FEAT013（設計・テストは別担当が作成中） | 完了（AWS 公開は未設定） | 一部 | main にマージ済み | 資料 approved |
| FEAT-014 | 改善・AI 診断 | サイト診断・共有・フォローアップ | 未割当 | `src/features/insights/**`（共有の View）, `src/live/pages/LiveInsightsPage.tsx`, `src/live/pages/LivePortalReportsPage.tsx`, `functions/src/diagnosis/**`, `functions/src/ai/diagnosis*.ts` | /insights, /dev/insights, /portal/reports / `requestDiagnosis`・`shareDiagnosis`・`createFollowUpProject`・`diagnoseSiteTask` / `diagnoses`・`reports`・`aiDrafts/diagnosis`・`aiDiagnosisUsage` | `docs/system/api.md`, `docs/records/privacy-review.md` | FEAT-013 | DOC-REQ-FEAT014（設計・テストは別担当が作成中） | 完了（AI 分析は off） | 一部 | main にマージ済み | 資料 approved |
| FEAT-015 | サイネージ | demo のみ | 未割当 | `src/features/portal/signage/**` | — | — | — | DOC-REQ-FEAT015 | demo のみ | 未 | — | — |
| FEAT-016 | 設定 | demo のみ | 未割当 | `src/features/settings/**` | — | — | — | DOC-REQ-FEAT016 | demo のみ | 未 | — | — |
| FEAT-017 | AI SEO（モック） | 固定の見本だけ。送信・保存なし | 未割当 | `src/features/seo/**`（`AiSeoView` は live と共有）, `src/live/pages/LiveAiSeoPage.tsx` | /seo, /dev/seo / — / — | — | FEAT-003 | なし（資料未作成） | モック完了 | 未 | main にマージ済み | — |
| FEAT-018 | プライバシーポリシー | ログイン後のページ | 未割当 | `src/live/pages/LivePrivacyPage.tsx`, `src/live/privacyPolicy.ts`, `src/live/AccountCard.tsx` | /privacy, /dev/privacy, /portal/privacy / — / — | — | FEAT-001 | なし（資料未作成） | 完了 | 未 | main にマージ済み | — |
| FEAT-019 | 紹介ページ（LP） | 公開デモの /lp/ だけ | 未割当 | `lp/**`, `.github/workflows/*`（Pages のときだけ `dist/lp` へ写す） | /lp/（GitHub Pages） / — / — | — | — | なし（資料未作成） | 完了 | 未 | main にマージ済み | — |

### 分担の取り決め

なし（開発者 1 名。[INFERENCE] 販売に向けて複数人体制になる場合は分担モードで追記する）。

- 「制作の完了」（デザイン承認の後、開発者が完了を宣言しお客様が承認する段階）は live で稼働中 [FACT:code src/live/LiveApp.tsx:136]。FEAT-012（リリース）とは別物で、今は FEAT-011 の行に含めている [INFERENCE] [OPEN Q-580]

## 見送った機能

| 機能 | 見送り理由 | 再検討の条件 | 判断日 |
|---|---|---|---|
| FEAT-012 リリース（live）の公開作業の管理 | 段階6 の公開の承認・作業管理を live で使わない（ユーザー判断）。2026-12-15 から読み取り専用の表示だけ live に置く | 公開作業を CMS で管理する必要が出たとき | 2026-12-09 |

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-580 | NON-BLOCKING | 「制作の完了」（build）をどの機能 ID で管理するか | A: FEAT-011 に含める（推奨。同じ画面・同じ段階の流れ）／ B: 新しい FEAT 番号を振る | `src/live/pages/LiveQualityPage.tsx:16`・`src/live/LiveApp.tsx:136` |

## 変更履歴

| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 販売・引き継ぎ用の正式資料 | | |
| 2026-12-10 | 0.2.0 | 動作モード・FEAT-011/013/014 を Production に、FEAT-012 の根拠、制作の完了の扱い | 段階 5〜8 の本番反映（2026-12-09）に追従 | | |
| 2026-12-23 | 0.3.0 | 製品名、動作モード（枠サイト・AWS 移行の準備・LP）、FEAT-001/003/004/005/007/008/010/011/012/014 の概要と状態、FEAT-017〜019 を追加、見送り（FEAT-012）、行番号の更新 | 12-10〜12-22 の本番反映（main d1c28e3）に追従 | | |
| 2026-12-23 | 0.3.1 | FEAT-008 の状態（internal の意味）を訂正 | 許可リストは 12-13 から判定に使っていない（system 資料の更新で判明） | | |
