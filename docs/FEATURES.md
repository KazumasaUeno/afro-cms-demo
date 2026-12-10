---
doc_id: DOC-FEAT-SYSTEM
doc_type: feature-list
title: アフロCMS 機能台帳（FEATURES）
features: [SYSTEM]
version: 0.2.0
status: draft
owner: product-manager
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-DOCREG-SYSTEM, DOC-ARCH-SYSTEM]
code: [src/**, functions/src/**, firestore.rules, firestore.indexes.json, storage.rules]
tests: [tests/**]
prs: []
superseded_by: null
---
# アフロCMS — FEATURES（機能台帳）

| 項目 | 値 |
|---|---|
| 管理担当 | product-manager |
| 最終更新 | 2026-12-10 |
| 基準コミット | `origin/main` 88ae9d1（2026-12-10。初版は 2093672） |

> **このファイルの役割**: 機能一覧と、各機能が**本番（live）で動いているか／デモ版だけか**の管理。「実装済み」と「予定」を混同しない。
> 機能の区切りと FEAT 番号は 2026-12-09 の現状調査で AI が仮に付けたもの [INFERENCE]。ユーザーの確認待ち [OPEN Q-001]。

## アプリの 2 つの動作モード

| モード | 入口 | データ | 用途 |
|---|---|---|---|
| **live（本番）** | `src/live/main.tsx`（`npm run build:live`） | Firebase（Auth / Firestore / Functions / Hosting / Cloud Storage）。Storage は CMS の画像と公開の DryRun 出力だけ [FACT:code firebase.json:6] [FACT:code storage.rules:19]。お客様サイトの公開先として AWS（S3＋CloudFront）の口があるが、本番は未設定（DryRun）[INFERENCE: `CMS_PUBLISH_MODE` が追跡中の env ファイルに無い。`functions/src/cms/publish/index.ts:40`] | Aigran 案件などの実運用 |
| **demo** | `src/main.tsx`（`npm run build`） | ブラウザの localStorage（モック） | 営業説明・操作体験（GitHub Pages） |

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
| FEAT-001 | 認証・ログイン | 管理者・開発者・お客様の 3 つの入口のログイン、セッション管理 | 全利用者 | Production | 稼働中 | アフロCMS草案.pptx |
| FEAT-002 | ユーザー・権限管理 | 社内メンバー・開発者・お客様アカウントの管理と招待 | 管理者 | Production | 稼働中 | 同上 |
| FEAT-003 | 案件管理・ダッシュボード・タスク | 案件の登録・一覧・詳細、制作段階と進捗の表示、タスク | 管理者・開発者 | Production | 稼働中 | 同上 |
| FEAT-004 | 営業プレゼン | 営業プレゼンモード、AI による提案画面（Before/After）・PDF | 管理者（営業） | Production | 稼働中 | 同上 |
| FEAT-005 | ヒアリング・要件定義書 | ヒアリング入力、AI による要件定義書の下書き、お客様の承認 | 管理者・開発者・お客様 | Production | 稼働中 | 同上 |
| FEAT-006 | スケジュール・WBS | 制作スケジュールと WBS の作成、お客様の承認 | 管理者・開発者・お客様 | Production | 稼働中 | 同上 |
| FEAT-007 | サイトマップ | サイトマップの作成・編集、お客様の承認（AI 生成は本番で off） | 管理者・開発者・お客様 | Production | 稼働中（AI 生成は off [OPEN Q-350]） | 同上 |
| FEAT-008 | デザイン | デザイン要件の入力、デザイン案のプレビュー、お客様の採用（AI 生成は本番で off） | 管理者・開発者・お客様 | Production | 稼働中（AI 生成は off [OPEN Q-350]） | 同上 |
| FEAT-009 | 相談チャット | 社内・お客様との相談スレッド | 全利用者 | Production | 稼働中 | 同上 |
| FEAT-010 | お客様ポータル | お客様が承認・スケジュール・相談を行う画面、管理者による代理承認 | お客様 | Production | 稼働中 | 同上 |
| FEAT-011 | 品質管理（段階5） | 品質チェック（161 項目・対象外の指定）、お客様の品質確認（納品検収）。live では「制作の完了」の宣言と承認もこの画面から行う | 管理者・開発者・お客様 | Production | 稼働中（2026-12-09 本番反映。161 項目は 12-10。CHANGELOG の記録）[FACT:code src/live/LiveApp.tsx:91] | 同上 |
| FEAT-012 | リリース（段階6） | 公開作業の管理 | 管理者 | Demo（live は見送り） | live 見送り（ユーザー判断 2026-12-09。ADR-0002）。live の段階の導出は release を通らない [FACT:code functions/src/shared/stage58/stage.ts:2] | 同上 |
| FEAT-013 | CMS 運用（段階7） | ページ編集・お知らせ・公開承認・予約公開・版の履歴・画像（live）。フォームは demo だけ | 管理者・開発者・お客様 | Production | 稼働中（2026-12-09 本番反映）。公開先は DryRun（Storage へ記録だけ。AWS へは出していない）[FACT:code src/live/LiveApp.tsx:92] [FACT:code functions/src/cms/publish/index.ts:40] | 同上 |
| FEAT-014 | 改善・AI 診断（段階8） | 4 か月ごとのサイト診断（基本チェック＋AI 分析）、お客様への共有、フォローアップの下書き | 管理者・開発者・お客様 | Production | 稼働中（2026-12-09 本番反映）。**AI の分析は off**（基本チェックだけ）[FACT:code functions/.env.afro-cms-4a6ff:22] [FACT:code src/live/LiveApp.tsx:94] | 同上 |
| FEAT-015 | サイネージ | 店頭サイネージのスライド編集・再生 | お客様 | Demo | live なし | 同上 |
| FEAT-016 | 設定 | アプリ設定・デモ初期化 | 管理者 | Demo | live なし | 同上 |

**要望元**: 業務要件の一次資料 `アフロCMS草案.pptx`（README 記載）。機能ごとの対応は未確認 [OPEN Q-001]。

## 機能台帳（担当・作業範囲・接続部分）

| 機能ID | 機能名 | 概要 | 担当 | 作業範囲 | 対象 画面/API/DB | 接続部分 | 依存 | 関連資料 | 実装状況 | テスト状況 | ブランチ/PR | 完了条件 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| FEAT-001 | 認証・ログイン | 3 入口のログインとセッション | 未割当 | `src/live/auth.tsx`, `src/live/session.ts`, `src/live/pages/LiveLoginPage.tsx`, `src/features/auth/**` | /login, /dev/login, /portal/login / Firebase Auth / `accounts` | `docs/system/permissions.md` | — | DOC-REQ-FEAT001, DOC-DSN-FEAT001, DOC-UTS-FEAT001 | 完了 | 一部 | — | 資料 approved |
| FEAT-002 | ユーザー・権限管理 | メンバー・お客様アカウントと招待 | 未割当 | `src/features/users/**`, `src/live/invite.ts`, `src/live/pages/LiveUsersPage.tsx` | /users / callable（招待） / `accounts`・`invites` ほか | `docs/system/permissions.md`, `docs/system/api.md` | FEAT-001 | DOC-REQ-FEAT002, DOC-DSN-FEAT002, DOC-UTS-FEAT002 | 完了 | 一部 | — | 資料 approved |
| FEAT-003 | 案件管理・ダッシュボード・タスク | 案件と段階・進捗 | 未割当 | `src/features/projects/**`, `src/features/home/**`, `src/features/dev/**`, `src/live/model.ts`, `src/live/dashboard.ts`, `src/live/tasks.ts`, `src/live/projectView.ts` | /dashboard, /projects/**, /tasks / — / `projects` ほか | `docs/system/database.md` | FEAT-001 | DOC-REQ-FEAT003, DOC-DSN-FEAT003, DOC-UTS-FEAT003 | 完了 | 一部 | — | 資料 approved |
| FEAT-004 | 営業プレゼン | プレゼンと AI 提案画面 | 未割当 | `src/features/present/**`, `functions/src/present/**` | /present, /present/live / present 系 callable / — | `docs/system/api.md` | — | DOC-REQ-FEAT004, DOC-DSN-FEAT004, DOC-UTS-FEAT004 | 完了 | 一部 | — | 資料 approved |
| FEAT-005 | ヒアリング・要件定義書 | ヒアリングと AI 下書き | 未割当 | `src/features/requirements/**`, `src/live/pages/LiveRequirementsPage.tsx`, `src/live/pendingAnswers.ts`, `functions/src/ai/**` | /ai-studio/** / AI 系 callable / `projects/*/requirements` ほか | `docs/system/api.md`, `docs/system/database.md` | FEAT-003 | DOC-REQ-FEAT005, DOC-DSN-FEAT005, DOC-UTS-FEAT005 | 完了 | 一部 | — | 資料 approved |
| FEAT-006 | スケジュール・WBS | 日程と WBS | 未割当 | `src/features/schedule/**`, `src/live/schedule.ts`, `src/live/portalSchedule.ts` | /schedule, /portal/schedule / — / schedule 系 | `docs/system/database.md` | FEAT-005 | DOC-REQ-FEAT006, DOC-DSN-FEAT006, DOC-UTS-FEAT006 | 完了 | 一部 | — | 資料 approved |
| FEAT-007 | サイトマップ | AI サイトマップ | 未割当 | `src/features/sitemap/**`, `src/live/sitemap.ts`, `src/live/portalSitemap.ts`, `functions/src/sitemap/**` | /site / sitemap 系 callable / sitemap 系 | `docs/system/api.md` | FEAT-006 | DOC-REQ-FEAT007, DOC-DSN-FEAT007, DOC-UTS-FEAT007 | 完了 | 一部 | — | 資料 approved |
| FEAT-008 | デザイン | AI デザイン案 | 未割当 | `src/features/design/**`, `src/live/design.ts`, `src/live/portalDesign.ts`, `functions/src/design/**` | /ai-studio/design/**, /design-preview / design 系 callable / design 系 | `docs/system/api.md` | FEAT-007 | DOC-REQ-FEAT008, DOC-DSN-FEAT008, DOC-UTS-FEAT008 | 完了 | 一部 | — | 資料 approved |
| FEAT-009 | 相談チャット | 相談スレッド | 未割当 | `src/features/chat/**`, `src/live/consult.ts`, `src/live/pages/LiveConsultPage.tsx` | /chat, /dev/chat, /portal/chat / — / 相談系 | `docs/system/database.md` | FEAT-001 | DOC-REQ-FEAT009, DOC-DSN-FEAT009, DOC-UTS-FEAT009 | 完了 | 一部 | — | 資料 approved |
| FEAT-010 | お客様ポータル | 承認・代理承認 | 未割当 | `src/live/pages/PortalApprovalPage.tsx`, `src/live/LiveShell.tsx`（portal ルート）。`src/features/portal/**` の多くは demo 専用, `src/live/proxyApproval.ts` | /portal/** / 承認系 callable / 承認系 | `docs/system/permissions.md` | FEAT-005〜008 | DOC-REQ-FEAT010, DOC-DSN-FEAT010, DOC-UTS-FEAT010 | 完了 | 一部 | — | 資料 approved |
| FEAT-011 | 品質管理（＋制作の完了） | 品質チェックと納品検収 | 未割当 | `src/features/quality/**`, `src/live/pages/LiveQualityPage.tsx`, `src/live/pages/LivePortalQualityPage.tsx`, `src/live/pages/LiveBuildPanel.tsx`, `functions/src/quality/**`, `functions/src/build/**`, `functions/src/shared/quality/**` | /quality, /dev/quality, /portal/quality, /portal/build / quality・build 系 callable / `projects/*/quality` ほか | `docs/system/api.md`, `docs/system/database.md` | FEAT-008 | DOC-REQ-FEAT011（設計・テストは別担当が作成中） | 完了 | 一部 | main にマージ済み | 資料 approved |
| FEAT-012 | リリース | demo のみ | 未割当 | `src/features/release/**` | — | — | — | DOC-REQ-FEAT012 | live 見送り | 未 | — | — |
| FEAT-013 | CMS 運用 | ページ・お知らせ・公開承認・公開 | 未割当 | `src/features/cms/**`（demo と共有の View）, `src/live/pages/LiveCmsPage.tsx`, `src/live/pages/LiveCms/**`, `functions/src/cms/**`, `storage.rules`。`src/features/forms/**`・`src/features/assets/**` は demo だけ | /cms, /cms/news, /dev/cms, /dev/news, /portal/pages, /portal/news, /portal/publish / CMS 系 callable・`cmsTick`・`deliverCmsPublishTask` / `cmsPages`・`cmsEvents`・`publishJobs`・`publishTargets` ほか・Storage | `docs/system/api.md`, `docs/system/database.md`, `docs/system/architecture.md` | FEAT-011 | DOC-REQ-FEAT013（設計・テストは別担当が作成中） | 完了（AWS 公開は未設定） | 一部 | main にマージ済み | 資料 approved |
| FEAT-014 | 改善・AI 診断 | サイト診断・共有・フォローアップ | 未割当 | `src/features/insights/**`（共有の View）, `src/live/pages/LiveInsightsPage.tsx`, `src/live/pages/LivePortalReportsPage.tsx`, `functions/src/diagnosis/**`, `functions/src/ai/diagnosis*.ts` | /insights, /dev/insights, /portal/reports / `requestDiagnosis`・`shareDiagnosis`・`createFollowUpProject`・`diagnoseSiteTask` / `diagnoses`・`reports`・`aiDrafts/diagnosis`・`aiDiagnosisUsage` | `docs/system/api.md`, `docs/records/privacy-review.md` | FEAT-013 | DOC-REQ-FEAT014（設計・テストは別担当が作成中） | 完了（AI 分析は off） | 一部 | main にマージ済み | 資料 approved |
| FEAT-015 | サイネージ | demo のみ | 未割当 | `src/features/portal/signage/**` | — | — | — | DOC-REQ-FEAT015 | demo のみ | 未 | — | — |
| FEAT-016 | 設定 | demo のみ | 未割当 | `src/features/settings/**` | — | — | — | DOC-REQ-FEAT016 | demo のみ | 未 | — | — |

### 分担の取り決め

なし（開発者 1 名。[INFERENCE] 販売に向けて複数人体制になる場合は分担モードで追記する）。

- 「制作の完了」（デザイン承認の後、開発者が完了を宣言しお客様が承認する段階）は live で稼働中 [FACT:code src/live/LiveApp.tsx:118]。FEAT-012（リリース）とは別物で、今は FEAT-011 の行に含めている [INFERENCE] [OPEN Q-580]

## 見送った機能

| 機能 | 見送り理由 | 再検討の条件 | 判断日 |
|---|---|---|---|
| FEAT-012 リリース（live） | 段階6 を live で使わない（ユーザー判断） | 公開作業を CMS で管理する必要が出たとき | 2026-12-09 |

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-580 | NON-BLOCKING | 「制作の完了」（build）をどの機能 ID で管理するか | A: FEAT-011 に含める（推奨。同じ画面・同じ段階の流れ）／ B: 新しい FEAT 番号を振る | `src/live/pages/LiveQualityPage.tsx:64`・`src/live/LiveApp.tsx:118` |

## 変更履歴

| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 販売・引き継ぎ用の正式資料 | | |
| 2026-12-10 | 0.2.0 | 動作モード・FEAT-011/013/014 を Production に、FEAT-012 の根拠、制作の完了の扱い | 段階 5〜8 の本番反映（2026-12-09）に追従 | | |
