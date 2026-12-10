---
doc_id: DOC-UTS-FEAT005
doc_type: unit-test-spec
title: ヒアリング・要件定義書 テスト仕様書（単体・結合）
features: [FEAT-005]
version: 0.1.0
status: draft
owner: qa-engineer
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT005, DOC-DSN-FEAT005]
code: [src/features/requirements/**, functions/src/ai/**]
tests: [tests/functions/ai-*.test.mjs, tests/rules/requirements.test.mjs, tests/rules/approvals.test.mjs, tests/rules/aiDrafts.test.mjs, tests/unit/reqDoc*.test.mjs]
prs: []
superseded_by: null
---
# ヒアリング・要件定義書 テスト仕様書

> 単体（DOC-UTS-FEAT005）と結合（「## 結合」節 = DOC-ITS-FEAT005）を 1 ファイルに置く。既存テストは ID を持たない。対応は AC とファイル:行で示す（テスト番号は振らない）。

## 単体テスト
| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT005-02 | フラグ: 未設定・空・未知は off、本番の値の確認 | tests/functions/ai-flow.test.mjs:86 / :91 | 既存 |
| AC-FEAT005-06 | v3 の後処理（ひな型の id・固定項目・根拠のない数字の扱い） | tests/functions/ai-reqdoc.test.mjs:41〜 | 既存 |
| AC-FEAT005-06 | v3 のカタログ・目次・表示 | tests/unit/reqDocCatalog.test.mjs ／ reqDocToc.test.mjs ／ reqDocView.test.mjs | 既存（行は未確認） |

## 結合
（本節が DOC-ITS-FEAT005。Functions・Rules はエミュレータ）

| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT005-02 | internal で admin 以外・許可リスト外・空リストは拒否 | tests/functions/ai-flow.test.mjs:99〜:101 | 既存 |
| AC-FEAT005-05 | 積んだ後に off → AI 0 回・返金・lease 解除 | tests/functions/ai-flow.test.mjs:105 | 既存 |
| AC-FEAT005-02 | off・許可リスト外で文書も上限も変わらない | tests/functions/ai-flow.test.mjs:116 | 既存 |
| AC-FEAT005-01 | 回答の読み書きの権限（お客様は書けない・admin は書ける） | tests/rules/requirements.test.mjs:20〜:50 | 既存 |
| AC-FEAT005-07 | aiDrafts はお客様・担当外が読めない | tests/rules/aiDrafts.test.mjs:21〜:52 | 既存 |
| AC-FEAT005-08,09 | submit・差し戻し・再 submit、古い提案は拒否 | tests/rules/approvals.test.mjs:24〜:127 | 既存 |
| AC-FEAT005-08 | v2／v3 の提案の等式・submitReady | tests/rules/proposalV2.test.mjs ／ proposalV3.test.mjs | 既存（行は未確認） |
| AC-FEAT005-10 | 代理承認の検査 | tests/unit/adminProxyApproval.test.mjs ／ tests/rules/adminRights.test.mjs | 既存（行は未確認） |
| AC-FEAT005-03,06 | 生成の流れ（予約 → worker → ready） | tests/functions/ai-generate.test.mjs | 既存（行は未確認） |

## 不足（未実装の計画ケース）
| 内容 | 期待結果 | 状態 |
|---|---|---|
| 上限の境界（案件 5 回目は通り 6 回目は quota-project-day、全体 200 回） | resource-exhausted・加算なし | 未確認（ai-*.test.mjs に有無を未確認）[INFERENCE] |
| AI の timeout（400 秒）・429 で lastError が ai-timeout／ai-rate_limited、回数は戻さない | lastError 記録・前の下書きは残る | 未確認 |
| 送る回答にインフラ・DNS の回答が入らない・URL はホスト名だけ | 入らない | 未確認（redact の単体の有無を未確認） |
| 承認済みから draft／analyzed へ戻せない | Rules が拒否 | 未確認 |
| 実 AI（本番の許可リスト案件）で v3 の下書きができる | ready | 未実装（手動・費用あり） |

## 実行結果
2026-12-09 実施（基準コミット `origin/main` 2093672。ローカルの作業ツリーで実行）

| 層 | コマンド | 結果 | 件数 | 備考 |
|---|---|---|---|---|
| 型チェック | `npm run typecheck` | 成功 | — | エラー 0 |
| 単体（unit） | `npm run test:unit`（事前に `npm --prefix functions run build`） | 成功 | 677 件中 677 件合格・失敗 0・skip 0 | スイート全体の結果。この機能の行だけを数えた件数ではない |
| 結合（rules） | `npm run test:rules` | **未実施** | — | Firebase エミュレータが必要。今回は資料作成のため実行していない |
| 結合（functions） | `npm run test:functions` | **未実施** | — | 同上 |

> functions を先にビルドしないと、`tests/unit/presentAfterRoundtrip.test.mjs` などが `functions/lib` 不在で失敗します（初回の実行で確認）。

| 層 | 結果 | 実施日 | 環境 | 件数（合格 / 失敗 / skip） | 備考 |
|---|---|---|---|---|---|

## 未決定事項
本書固有の未決定事項は無い。

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
