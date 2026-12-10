---
doc_id: DOC-UTS-FEAT010
doc_type: unit-test-spec
title: お客様ポータル・承認 テスト仕様書（単体・結合）
features: [FEAT-010]
version: 0.2.0
status: draft
owner: qa-engineer
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-REQ-FEAT010, DOC-DSN-FEAT010]
code: [src/live/pages/PortalApprovalPage.tsx, src/live/proxyApproval.ts, src/live/portalSitemap.ts, src/live/portalDesign.ts, firestore.rules#approvals]
tests: [tests/unit/adminProxyApproval.test.mjs, tests/unit/livePortalSitemap.test.mjs, tests/unit/livePortalDesign.test.mjs, tests/rules/approvals.test.mjs, tests/rules/sitemap.test.mjs, tests/functions/design-transition.test.mjs]
prs: []
superseded_by: null
---
# お客様ポータル・承認 テスト仕様書（FEAT-010）

> 既存テストを AC に対応づけたもの（既存テスト名に TEST ID は無い）。「## 結合」は結合テスト仕様書 **DOC-ITS-FEAT010** を兼ねる。各承認の中身のテストは FEAT-005〜008 の資料を正とし、ここは共通部分だけ。

## 単体テスト

| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT010-09 | cleanProxyNote: 向きの制御・C0・DEL を除き、改行は空白 | tests/unit/adminProxyApproval.test.mjs:11 | 実装済み |
| AC-FEAT010-09 | validateProxyNote: trim 後 1〜200 字・空・制御文字だけは拒否 | tests/unit/adminProxyApproval.test.mjs:22 | 実装済み |
| AC-FEAT010-10 | proxyVersionOk: 確認依頼の日時が一致するときだけ | tests/unit/adminProxyApproval.test.mjs:84 | 実装済み |
| AC-FEAT010-14 | 履歴: 代理承認は「アフロ（名前）が代理で承認」・理由つき | tests/unit/adminProxyApproval.test.mjs:42, :69 | 実装済み |
| AC-FEAT010-04 | 段階: 未作成・下書きは準備中／依頼中は承認待ち／承認済み（代理の表記） | tests/unit/livePortalSitemap.test.mjs:38 | 実装済み |
| AC-FEAT010-05 | 承認の対象は表示した版・アーカイブ・ハッシュなしは押せない | tests/unit/livePortalSitemap.test.mjs:69 | 実装済み |
| AC-FEAT010-06 | 確認の間に版が変わったら送らない | tests/unit/livePortalSitemap.test.mjs:77 | 実装済み |
| AC-FEAT010-07 | デザインは 1 案を選んでから承認・選ばないと押せない | tests/unit/livePortalDesign.test.mjs:152, :174 | 実装済み |
| AC-FEAT010-08 | 調整中（前回承認版）・「サイトマップを調整中です」の表示 | tests/unit/livePortalDesign.test.mjs:184 | 実装済み |
| AC-FEAT010-15 | お客様の確認・承認から 制作の完了・品質チェック・公開の承認 へ開ける | tests/unit/stg58UiQuality.test.mjs:121 | 追加（2026-12-09） |
| AC-FEAT010-15 | メニューにサイトの更新・お知らせ。下部タブは先頭 4 つ | tests/unit/stg58UiQuality.test.mjs:130 | 追加（2026-12-09） |
| AC-FEAT010-12 相当 | ⑦ は隠さず「この案件では公開の承認はありません」・⑥ は done/total | tests/unit/stg58UiQuality.test.mjs:89 / :106 | 追加（2026-12-09） |
| AC-FEAT010-16 | 履歴と CSV に品質の対象外（件数・ID）と代理が出る | tests/unit/qualityV1Ui.test.mjs:140 | 追加（2026-12-10） |

## 結合

DOC-ITS-FEAT010 を兼ねる（Rules・callable をエミュレータで）。

| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT010-01 | 担当のお客様は承認記録を読める・他案件のお客様は読めない | tests/rules/approvals.test.mjs:243, :251 | 実装済み |
| AC-FEAT010-03 | お客様は要件定義書を 1 バッチ／トランザクションで承認できる | tests/rules/approvals.test.mjs:149, :153 | 実装済み |
| AC-FEAT010-03 | お客様は approved を戻せない | tests/rules/approvals.test.mjs:207 | 実装済み |
| AC-FEAT010-11 | サイトマップ: 開発者の代理承認 → 拒否 | tests/rules/sitemap.test.mjs:354 | 実装済み |
| AC-FEAT010-11 | デザイン: 開発者・お客様の代理承認 → 拒否 | tests/functions/design-transition.test.mjs:205 | 実装済み |
| AC-FEAT010-12 | 本人の承認で前回の代理の印が消える（サイトマップ・デザイン） | tests/rules/sitemap.test.mjs:277 / tests/functions/design-transition.test.mjs:128 | 実装済み |
| AC-FEAT010-13 | 承認ログの update・delete は admin を含め全員拒否 | tests/rules/approvals.test.mjs:262 | 実装済み |
| AC-FEAT010-11 | 要件定義書の admin 代理承認の Rules | tests/rules/adminRights.test.mjs（行の対応は未確認） | 実装済み [INFERENCE: ファイル名から] |

### 足りないテスト（計画。未実装）

| AC | 内容 | 状態 |
|---|---|---|
| AC-FEAT010-02 | 要件定義書が下書きのとき PortalApprovalPage が中身を出さない（画面の描画テスト） | 未実装 |
| AC-FEAT010-10 | 代理承認のダイアログを開いた後に再依頼されたら送らない（repositories の approveAs を通す結合） | 未実装 |
| AC-FEAT010-05 | 承認の二重押し（2 タブ）・本人と代理の交差の文言（approveAs の結合） | 未実装 |
| AC-FEAT010-04 | 4 段（要件→スケジュール→サイトマップ→デザイン）を順に承認する通し（E2E） | 未実装（Release Gate 扱い） |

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
| 型チェック | 成功 | 2026-12-10 | ローカル（docs/formal-docs-a 09742db ＝ origin/main 88ae9d1 を取り込み） | — | `npm run typecheck` エラー 0 |
| 単体（unit） | 成功 | 2026-12-10 | ローカル（docs/formal-docs-a 09742db ＝ origin/main 88ae9d1 を取り込み） | 1243 / 0 / 0 | `npm run test:unit`（事前に functions を build）。スイート全体の件数で、この機能の行だけを数えた件数ではない |
| 結合（rules・functions） | 未実施 | — | — | — | エミュレータ（firebase-tools）が JDK 21 以上を要求し、この PC は JDK 17 のため起動できない |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
| 2026-12-10 | 0.2.0 | 単体に段階 5〜8 の入口・メニュー・⑦ の表示・履歴のテストを追加 | 2093672 以降の変更を反映 | | |
