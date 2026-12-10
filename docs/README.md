---
doc_id: DOC-README-SYSTEM
doc_type: project-overview
title: アフロCMS — 資料の入口
features: [SYSTEM]
version: 0.1.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-FEAT-SYSTEM, DOC-DOCREG-SYSTEM, DOC-ARCH-SYSTEM]
code: []
tests: []
prs: []
superseded_by: null
---
# アフロCMS — 資料の入口（docs/）

## 概要

- アフロCMS は、Web サイト制作会社が **営業 → ヒアリング・要件定義 → スケジュール → サイトマップ → デザイン → 品質 → 運用 → 改善** を 1 か所で進めるための、AI 搭載の制作管理プラットフォームです。制作会社の社員（管理者・開発者）とお客様が、同じ案件を別々の画面から扱います。
- 2026-12-09 に、デモから **販売する製品** へ方針が変わりました。そのため、正式資料（要件・設計・DB・テスト仕様など）をこのフォルダに整備しています。
- 構成は React + TypeScript（Vite）と Firebase（Auth・Firestore・Cloud Functions・Hosting。Cloud Storage は使っていない）、AI は Anthropic Claude です。詳しくは [システム構成](system/architecture.md) を見てください。
- **2 つのビルドがあります。** live（本番。Firebase を使う）と demo（営業説明用。ブラウザ内のモックデータだけで動く）。資料は live を基準に書いています。demo にしか無い機能は [`FEATURES.md`](FEATURES.md) の「段階」欄で区別しています。

## ★ 画面・入口の区別（混同しやすい「顔」）

| 顔 | URL / 入口 | 使う人 | コード |
|---|---|---|---|
| 管理者画面（live） | `https://afro-cms-4a6ff.web.app/login` → `/dashboard`・`/projects`・`/ai-studio/**` など | 制作会社の管理者 | `src/live/**`、`src/features/**` |
| 開発者画面（live） | `/dev/login` → `/dev/**` | 制作会社の開発者（管理者が許可した人） | 同上（`src/live/LiveApp.tsx` の `dev` ルート） |
| お客様ポータル（live） | `/portal/login` → `/portal/approvals`・`/portal/schedule`・`/portal/chat` | 発注元のお客様 | `src/features/portal/**`、`src/live/pages/PortalApprovalPage.tsx` |
| 営業プレゼン（live） | `/present`・`/present/live` | 管理者（営業の場で使う） | `src/features/present/**`、`functions/src/present/**` |
| demo 版 | `https://kazumasaueno.github.io/afro-cms-demo/` | 社内説明・営業デモ | `src/main.tsx` 以下（データは localStorage） |
| サーバー側 | Cloud Functions（callable） | 画面から呼ばれる | `functions/src/**`。一覧は [API 仕様](system/api.md) |

## ★ 読む順

1. このファイル
2. [`FEATURES.md`](FEATURES.md) — 機能台帳（FEAT-001〜016）。**担当が決まっている人は、自分の行の「作業範囲」と「接続部分」を確認する**
3. [システム構成](system/architecture.md) — 全体の構成・環境・デプロイ
4. 担当する機能の `features/FEAT-NNN-*/requirements.md`（要件）→ `design.md`（設計）→ `test-spec.md`（テスト仕様）
5. [DB 設計書](system/database.md)・[権限一覧](system/permissions.md)・[API 仕様](system/api.md)
6. [`DELIVERABLES.md`](DELIVERABLES.md) — 資料台帳（どこに何があるか・何が未作成か）
7. 運用するときは [運用手順（Firebase）](operations/RUNBOOK_FIREBASE.md) と [Rollback 手順](system/runbooks.md)

## ★ 参加の手順（作業の登録）

1. リポジトリのルートの `README.md` で起動方法を確認する（demo は `npm run dev`、live は `npm run build:live` と Firebase 設定が必要）
2. [`FEATURES.md`](FEATURES.md) で自分の行（機能 ID・作業範囲）を確認し、ブランチを切る（既存の命名: `feat/…`・`fix/…`・`docs/…`）
3. 着手したらすぐ Draft PR を作り、本文に作業範囲（Write Scope）を書く。**これが作業の登録になります**
4. 本番へのデプロイ（`npm run deploy:firebase`）は、毎回プロダクトオーナーの了承を得てから行う（[運用手順](operations/RUNBOOK_FIREBASE.md) §6）

> 2026-12-09 時点では開発者は 1 名で、PR テンプレートはまだありません（`.github/pull_request_template.md` 未作成）。

## ★ 現在の進捗はどこで見るか

- **進行中の作業の正**: GitHub のオープンな PR とブランチ（`gh pr list --state open`）。2026-12-09 時点では、段階5〜8 の live 実装がブランチ `feat/live-stages-5-8` で進行中です（未マージ）
- **リリースされた内容**: [`CHANGELOG.md`](CHANGELOG.md)（本番に反映した日時の記録を含む）
- 機能ごとの状態: [`FEATURES.md`](FEATURES.md) の「実装状況」「テスト状況」欄（2026-12-09・`origin/main` 2093672 時点）
- 残っている作業: [`TODO.md`](TODO.md)

## ★ 共有領域（テスト・共通ファイル）の担当

- `tests/`（unit・rules・functions）: 担当は未割当。触るときは Draft PR の Write Scope に書いてから
- `firestore.rules`・`firestore.indexes.json`: すべての機能に影響します。変更するときは [権限一覧](system/permissions.md) と [DB 設計書](system/database.md) を同時に更新し、`npm run test:rules` を通す
- `src/theme/**`・`src/components/**`・`src/shared/**`（共通部品）: 担当は未割当。デザインのトークンは [`DESIGN.md`](DESIGN.md) が正
- `functions/src/ai/shared/**` は生成物です。正は `src/shared/ai/*.ts`・`src/types/aiDraft.ts`・`src/types/index.ts` で、`npm run ai:gen` で写します。手で編集しない [FACT:code scripts/gen-ai-shared.mjs:2]

## 資料の置き場所

- 正式資料の一覧は [`DELIVERABLES.md`](DELIVERABLES.md)。全体にかかわる資料は `system/`、機能ごとの資料は `features/FEAT-NNN-*/`
- `records/` は作業の記録（レビュー・監査・プライバシーレビューなど）。正式な仕様ではありません。索引は [`records/README.md`](records/README.md)
- **この案件だけの置き場所（作業メモ。正式資料ではない）**:
  - `design/` — 機能ごとの設計・計画メモ（PLAN・DATA・AI など約 45 本）。正式資料はこれらを根拠に書き、リンクしています。食い違いはコードを正とし、正式資料に注記しています
  - `reviews/`・`design/reviews/` — 過去のレビュー記録
  - `operations/` — 運用手順と IAM 一覧（正式な運用手順書として扱う）
  - `legal/` — 法務確認の記録
  - `reference/` — お客様から受け取った要件定義書のひな型

## ★ 未決定事項（OPEN）の所在

- [未決定事項一覧](system/open-questions.md) にまとめています
- 本文中の `[OPEN Q-xxx]` はこの一覧の ID です。過去の設計メモにある `Q-1`〜`Q-7`（`design/AI_REQUIREMENTS.md`）などの番号とは別の番号体系（Q-001 以降の 3 桁）です
