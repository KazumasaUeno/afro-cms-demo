---
doc_id: DOC-UTS-FEAT009
doc_type: unit-test-spec
title: 相談チャット テスト仕様書（単体・結合）
features: [FEAT-009]
version: 0.1.0
status: draft
owner: qa-engineer
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT009, DOC-DSN-FEAT009]
code: [src/live/consult.ts, src/live/pages/LiveConsultPage.tsx, src/live/repositories.tsx, src/features/chat/**]
tests: [tests/rules/consult.test.mjs, tests/rules/adminRights.test.mjs, tests/unit/liveConsult.test.mjs, tests/unit/chatScroll.test.mjs, tests/unit/liveNav.test.mjs]
prs: []
superseded_by: null
---
# 相談チャット テスト仕様書（FEAT-009）

> 単体テスト仕様（DOC-UTS-FEAT009）と結合テスト仕様（「## 結合」節 ＝ DOC-ITS-FEAT009）を 1 ファイルに置く。既存テストは baseline 前で名前に ID が無い。

## 単体テスト
| ファイル:行 | 確かめること | AC |
|---|---|---|
| tests/unit/liveConsult.test.mjs:15 | 上限 1000 字・5000 件 | AC-FEAT009-05 |
| tests/unit/liveConsult.test.mjs:21 | seqId の 6 桁ゼロ埋め・範囲外は例外 | AC-FEAT009-04 |
| tests/unit/liveConsult.test.mjs:29 | 送る側の判定（お客様・担当・管理者） | AC-FEAT009-02・03 |
| tests/unit/liveConsult.test.mjs:42 | 未対応・返信ありの判定 | AC-FEAT009-09 |
| tests/unit/liveConsult.test.mjs:51 | 未対応の数（担当・全件・お客様 0） | AC-FEAT009-09 |
| tests/unit/liveConsult.test.mjs:78 | 本文 trim 後 1〜1000 字 | AC-FEAT009-05 |
| tests/unit/liveConsult.test.mjs:84 | アーカイブ・5000 件・2 秒以内は送れない | AC-FEAT009-05・08 |
| tests/unit/liveConsult.test.mjs:103 | 制御文字を除く | AC-FEAT009-06 |
| tests/unit/liveNav.test.mjs:69 | メニューの未対応の数（アーカイブ除く）・返信あり | AC-FEAT009-09 |
| tests/unit/liveConsult.test.mjs:72 | 一覧に本文を出さない | — （設計 §8） |

## 結合
Rules エミュレータ（DOC-ITS-FEAT009 はこの節）。

| ファイル:行 | 確かめること | AC |
|---|---|---|
| tests/rules/consult.test.mjs:51 | admin・担当の開発者・その案件のお客様は読める | AC-FEAT009-01 |
| tests/rules/consult.test.mjs:57 | 担当外・他案件・無効化・未ログイン・メール不一致は読めない | AC-FEAT009-01 |
| tests/rules/consult.test.mjs:68 | お客様が最初の 1 件を送れる | AC-FEAT009-02 |
| tests/rules/consult.test.mjs:71 | 担当の開発者は返信できる | AC-FEAT009-02 |
| tests/rules/consult.test.mjs:92 | admin は担当外の案件でも送れる | AC-FEAT009-02 |
| tests/rules/consult.test.mjs:99 | お客様が side を偽る → 拒否（100 行も同種） | AC-FEAT009-03 |
| tests/rules/adminRights.test.mjs:258 | admin の side client → 拒否 | AC-FEAT009-03 |
| tests/rules/consult.test.mjs:120 | 既にある番号へ送る（二重送信）→ 拒否 | AC-FEAT009-04 |
| tests/rules/consult.test.mjs:121 | メッセージだけ作る → 拒否（122 行: consult だけも拒否） | AC-FEAT009-04 |
| tests/rules/consult.test.mjs:80 | 上限ちょうど（1000 字・seq 5000）で送れる | AC-FEAT009-05 |
| tests/rules/consult.test.mjs:106 | 本文 1001 字 → 拒否 | AC-FEAT009-05 |
| tests/rules/consult.test.mjs:124 | 5,000 件を超える → 拒否 | AC-FEAT009-05 |
| tests/rules/consult.test.mjs:126 | 2 秒以内の連投 → 拒否 | AC-FEAT009-05 |
| tests/rules/consult.test.mjs:111 | 制御文字を含む本文 → 拒否（文字ごと） | AC-FEAT009-06 |
| tests/rules/consult.test.mjs:136 | 誰も編集・削除できない | AC-FEAT009-07 |
| tests/rules/consult.test.mjs:125 | アーカイブした案件へは送れない | AC-FEAT009-08 |
| tests/rules/adminRights.test.mjs:85 | admin がアーカイブすると相談は止まる | AC-FEAT009-08 |

### 不足しているテスト（未実装）
| 内容 | AC | 種別 |
|---|---|---|
| 未実装: useLiveConsultActions.send が同時送信で番号を重ねない（トランザクションのやり直し） | AC-FEAT009-04 | 結合（エミュレータ） |
| 未実装: 送信失敗で入力が残る・二重押しで 1 件だけ送る | AC-FEAT009-04 | 画面 |
| 未実装: お客様が送り、開発者が返信し、両方の画面の印が変わる通し | AC-FEAT009-09 | E2E |

## 実行結果
2026-12-09 実施（基準コミット `origin/main` 2093672。ローカルの作業ツリーで実行）

| 層 | コマンド | 結果 | 件数 | 備考 |
|---|---|---|---|---|
| 型チェック | `npm run typecheck` | 成功 | — | エラー 0 |
| 単体（unit） | `npm run test:unit`（事前に `npm --prefix functions run build`） | 成功 | 677 件中 677 件合格・失敗 0・skip 0 | スイート全体の結果。この機能の行だけを数えた件数ではない |
| 結合（rules） | `npm run test:rules` | **未実施** | — | Firebase エミュレータが必要。今回は資料作成のため実行していない |
| 結合（functions） | `npm run test:functions` | **未実施** | — | 同上 |

> functions を先にビルドしないと、`tests/unit/presentAfterRoundtrip.test.mjs` などが `functions/lib` 不在で失敗します（初回の実行で確認）。

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
