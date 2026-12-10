---
doc_id: DOC-DSN-FEAT007
doc_type: detailed-design
title: サイトマップ 詳細設計書
features: [FEAT-007]
version: 0.1.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT007, DOC-UTS-FEAT007, DOC-DB-SYSTEM, DOC-API-SYSTEM, DOC-PERM-SYSTEM]
code: [functions/src/sitemap/**, functions/src/ai/sitemap*.ts, functions/src/ai/generateSitemap.ts, src/live/sitemap.ts, src/live/portalSitemap.ts, src/live/pages/LiveSitemapPage.tsx, src/features/sitemap/**, firestore.rules#sitemap]
tests: [tests/functions/sitemap-*.test.mjs, tests/functions/ai-sitemap-*.test.mjs, tests/rules/sitemap.test.mjs, tests/unit/liveSitemap.test.mjs]
prs: []
superseded_by: null
---
# サイトマップ 詳細設計書（FEAT-007）

## 1. 概要

| 項目 | 値 |
|---|---|
| 目的 | 現在／改善後の 2 図を作り、版を固定してお客様の承認を得る |
| 対象要件 | REQ-FEAT007-01〜11 ／ AC-FEAT007-01〜20（[requirements.md](requirements.md)） |
| 範囲 | 含む: 手で作る・編集・依頼・取り下げ・再計画・承認・代理承認・AI 下書き ／ 含まない: ポータル画面の共通部分（FEAT-010） |
| 前提・依存 | FEAT-005（要件定義書 approved）・FEAT-006（スケジュールの approvedRevision）・Anthropic API（AI 下書きのみ） |

## 2. 画面とルート

| ルート | 役割 | 画面 | 根拠 |
|---|---|---|---|
| `/site` | 管理者 | LiveSitemapPage | [FACT:code src/live/LiveApp.tsx:78] |
| `/dev/sitemap` | 開発者 | LiveSitemapPage | [FACT:code src/live/LiveApp.tsx:95] |
| `/portal/approvals#sitemap` | お客様 | PortalApprovalPage の SitemapApproval 区画 | [FACT:code src/live/LiveApp.tsx:98] [FACT:code src/live/pages/PortalApprovalPage.tsx:168-190] |

部品: `src/features/sitemap/**`（SitemapView・PageNode・AddPageDialog 等。demo と共用）。live の値の組み立ては `src/live/sitemap.ts`（純関数）、書き込みは `src/live/repositories.tsx` の useLiveSitemapActions [FACT:code src/live/repositories.tsx:741]。

## 3. 処理フロー

```mermaid
sequenceDiagram
  actor D as 開発者/管理者
  actor C as お客様
  participant W as 画面
  participant F as callable
  participant R as Firestore(Rules)
  D->>W: 編集
  W->>F: saveSitemapEdits(baseEditSeq)
  F->>R: TX: internal 置換・editSeq+1
  D->>W: 承認を依頼
  W->>F: submitSitemap(baseEditSeq, expectRevision)
  F->>R: TX: sitemapVersions/rN 作成・approvals submit・要約 requested
  C->>W: 承認する（表示した rN と contentHash）
  W->>R: runTransaction: approvals approve 作成＋要約 approved（Rules が照合）
```

| ID | 手順 | 根拠 |
|---|---|---|
| DSN-FEAT007-01 | 保存は 1 秒の間の変更を 1 回にまとめて送る | [INFERENCE] unit テスト名「1 秒の間の変更は 1 回にまとめる」（tests/unit/liveSitemap.test.mjs:123） |
| DSN-FEAT007-02 | 依頼の前に待ちの保存を書き切り、失敗していれば依頼しない | [FACT:code src/live/repositories.tsx:840-842] [FACT:code src/live/sitemap.ts:367] |
| DSN-FEAT007-03 | 状態だけの遷移（取り下げ・再計画・承認・代理）はクライアントの runTransaction。Rules が記録と要約の対応を照合 | [FACT:code src/live/repositories.tsx:773-822] [FACT:code firestore.rules:874-921] |

## 4. API（callable）
定義の正は `docs/system/api.md`（DOC-API-SYSTEM）。ここは要点だけ。

| ID | 名前 | 認証 | 入力 | 出力 | 主なエラー | 根拠 |
|---|---|---|---|---|---|---|
| DSN-FEAT007-10 | saveSitemapEdits | 要（admin・担当） | `{projectId, op:'createManual'}` ／ `{projectId, op:'save', baseEditSeq, before, after, devComment?:{text}}` | `{editSeq}` | invalid-argument・permission-denied・failed-precondition（state/archived/req-not-approved/job-running）・aborted | [FACT:code functions/src/sitemap/edits.ts:2-8] |
| DSN-FEAT007-11 | submitSitemap | 要（admin・担当） | `{projectId, baseEditSeq, expectRevision}` | `{revision, contentHash}` | 上記＋schedule-not-approved・revision-limit・too_few_pages | [FACT:code functions/src/sitemap/submit.ts:2-10] |
| DSN-FEAT007-12 | requestSitemapDraft | 要（admin・担当。internal 時は admin＋許可リスト） | `{projectId, requestId(UUID v4), regenerate?, discardEdits?, confirmDiscard?}` | `{state:'queued'/'running'/'reused', requestId}` | ai-disabled・edits-exist・confirm-discard-required・resource-exhausted・unavailable | [FACT:code functions/src/ai/sitemapRequest.ts:5-10] |
| DSN-FEAT007-13 | generateSitemapDraftTask | Cloud Tasks（公開しない） | `{projectId, requestId}` | なし（結果は aiDrafts/sitemap） | 例外を外へ投げない | [FACT:code functions/src/ai/sitemapTask.ts:14] |

- 入力は許可したキーだけ（未知キーは invalid-argument）。details に入力の文字列を入れない [FACT:code functions/src/sitemap/common.ts:3-4]。
- 冪等: 依頼は「同じ依頼の 2 回目」を判定して同じ結果 [FACT:code functions/src/sitemap/submit.ts:66-74]。AI 依頼は requestId が冪等キー [FACT:code functions/src/ai/sitemapRequest.ts:124-126]。承認の記録 ID `sitemap-r{N}-{action}` が冪等キー [FACT:code src/live/sitemap.ts:160-161]。

## 5. 状態遷移

```mermaid
stateDiagram-v2
  [*] --> draft: 手で作る / AI 下書き（版 0）
  draft --> requested: submit（版 N+1 を作る）
  requested --> draft: withdraw（理由必須）
  requested --> approved: approve（本人）/ 代理（admin）
  approved --> draft: reopen（理由必須）
```

| 遷移 | 誰が | 書く場所 | 根拠 |
|---|---|---|---|
| none → draft | admin・担当（手）／worker（AI） | callable / worker | [FACT:code functions/src/sitemap/edits.ts:84-94] [FACT:code functions/src/ai/sitemapTask.ts:296-302] |
| draft → requested | admin・担当 | submitSitemap | [FACT:code functions/src/sitemap/submit.ts:75-97] |
| requested → draft / approved → draft | admin・担当 | Rules siteAfroMove | [FACT:code firestore.rules:860-864] |
| requested → approved | お客様本人／admin（代理） | Rules siteApproveMove | [FACT:code firestore.rules:866-871] |

版（revision）は依頼ごとに 1 増え、版文書は作った後に変えない [FACT:code firestore.rules:532]。要約の revision・contentHash はクライアントのどの分岐でも変えられない [FACT:code firestore.rules:850]。

## 6. DB アクセス
定義の正は `docs/system/database.md`（DOC-DB-SYSTEM）の該当節（#projects・#sitemap・#sitemapVersions・#approvals・#aiDrafts・#aiUsage）。

| ID | 操作 | 文書 | 条件 | トランザクション |
|---|---|---|---|---|
| DSN-FEAT007-40 | 読む／更新 | `projects/{pid}`（sitemap 要約） | status・revision・contentHash・approved* | すべて TX |
| DSN-FEAT007-41 | 作る／置換 | `projects/{pid}/sitemap/internal`（作業中の版） | editSeq の一致 | TX [FACT:code functions/src/sitemap/common.ts:26] |
| DSN-FEAT007-42 | 作る（不変） | `projects/{pid}/sitemapVersions/r{N}` | create のみ | TX [FACT:code functions/src/sitemap/common.ts:27] |
| DSN-FEAT007-43 | 作る（追記のみ） | `projects/{pid}/approvals/sitemap-r{N}-{submit/approve/withdraw/reopen}` | update・delete は全員拒否 | TX [FACT:code firestore.rules:496-500] |
| DSN-FEAT007-44 | 作る／更新 | `projects/{pid}/aiDrafts/sitemap`・`aiUsage/{day}` | job・quota・generated・lastError | TX（Functions だけ）[FACT:code firestore.rules:490-493] |

削除: どの文書もクライアントからは削除できない。AI の生出力は期限削除の対象（`docs/design/AI_DRAFT_PURGE.md`）[INFERENCE]。

## 7. AI の流れ
1. requestSitemapDraft: フラグ → 入力 → 認可 → TX（前提・確認・上限の確保・job）→ Cloud Tasks へ積む。積めなければ返金して unavailable [FACT:code functions/src/ai/sitemapRequest.ts:184-197]。
2. worker: job が自分か・lease 内か → フラグ → Secret → 前提を見直し lease 延長 → 既知名の伏せ字 → 現行サイトのナビ（robots.txt を守る・トップ 1 枚）→ payload → Anthropic 1 回（再試行なし・構造化出力）→ 検査 → fencing して書く [FACT:code functions/src/ai/sitemapTask.ts:5-14] [FACT:code functions/src/ai/generateSitemap.ts:3-6]。
3. モデルは要件定義書と同じ既定・effort low・max_tokens 8,000 [FACT:code functions/src/ai/generateSitemap.ts:20] [FACT:code functions/src/ai/limits.ts:63]。AI 出力のページは 30 件まで [FACT:code functions/src/ai/shared/sitemapRules.ts:82]。

## 8. 例外処理

| ID | 状況 | 動き | 表示 | 根拠 |
|---|---|---|---|---|
| DSN-FEAT007-30 | AI の API 失敗・拒否・出力切れ | lastError に `ai-<種別>`。前の結果があれば state ready のまま | 画面は種別から文言 | [FACT:code functions/src/ai/sitemapTask.ts:276-285] |
| DSN-FEAT007-31 | 同時保存 | aborted → 最新を読み直す | 「ほかの人が先に保存しました…」 | [FACT:code src/live/sitemap.ts:212] |
| DSN-FEAT007-32 | 承認時の版の不一致 | 送らない | 「内容が変わりました。最新を読み込みました」 | [FACT:code src/live/sitemap.ts:191-195] |
| DSN-FEAT007-33 | 権限なし | Rules が拒否 | 「権限がありません（担当が変わった…）」 | [FACT:code src/live/repositories.tsx:749-756] |
| DSN-FEAT007-34 | 版文書の ID が既にある | state（重複を作らない） | 「いまの状態では操作できません」 | [FACT:code functions/src/sitemap/submit.ts:107-108] |

## 9. live と demo の違い
- demo は localStorage のモックで、承認も手元だけ。live は上記の callable・Rules [INFERENCE]（FEATURES の 2 モード定義）。
- 承認の確認文は live だけ「デザインを進めます」 [FACT:code src/live/portalSitemap.ts:31]。

## 10. 非機能

| 観点 | 値 | 根拠 |
|---|---|---|
| callable の資源 | asia-northeast1・256MiB/30s・Secret なし | [FACT:code functions/src/sitemap/index.ts:2-3] |
| AI の lease | 依頼 630 秒・worker 570 秒 | [FACT:code functions/src/ai/limits.ts:14-17] |
| ログ | 種別・ID・件数だけ。本文を出さない | [FACT:code functions/src/sitemap/edits.ts:8] |

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-350 | IMPORTANT | AI 下書きを本番で提供するか（本番設定は off） | requirements.md 参照 | [FACT:code functions/.env.afro-cms-4a6ff:7] |
| Q-358 | NON-BLOCKING | 処理中の AI 依頼が別の依頼に置き換わったとき、最初の予約の回数が戻らない（コードのコメントで既知） | A: 既知の制限として残す（推奨）／B: 直す | [FACT:code functions/src/ai/sitemapTask.ts:148-152] |

## 変更履歴

| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
