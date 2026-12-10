---
doc_id: DOC-UTS-FEAT003
doc_type: unit-test-spec
title: 案件管理・ダッシュボード・タスク テスト仕様書（単体・結合）
features: [FEAT-003]
version: 0.1.0
status: draft
owner: qa-engineer
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT003, DOC-DSN-FEAT003]
code: [src/live/model.ts, src/live/dashboard.ts, src/live/tasks.ts, src/live/projectView.ts]
tests: [tests/rules/projects.test.mjs, tests/rules/tasks.test.mjs, tests/rules/adminRights.test.mjs, tests/unit/liveDashboard.test.mjs, tests/unit/liveTasks.test.mjs, tests/unit/liveProjectView.test.mjs, tests/unit/liveSchedule.test.mjs, tests/unit/liveSitemap.test.mjs, tests/unit/liveDesign.test.mjs]
prs: []
superseded_by: null
---
# 案件管理・ダッシュボード・タスク テスト仕様書（FEAT-003）

> 単体テスト仕様（DOC-UTS-FEAT003）と結合テスト仕様（「## 結合」節 ＝ DOC-ITS-FEAT003）を 1 ファイルに置く。既存テストは baseline 前で名前に ID が無い。

## 単体テスト
| ファイル:行 | 確かめること | AC |
|---|---|---|
| tests/unit/liveDashboard.test.mjs:13 | 状態ごとの件数（0 の状態も） | AC-FEAT003-06 |
| tests/unit/liveDashboard.test.mjs:26 | カードの段階・進捗・次の作業（要件の 3 状態） | AC-FEAT003-05 |
| tests/unit/liveDashboard.test.mjs:72 | 500 件で上限の注記 | AC-FEAT003-06 |
| tests/unit/liveSchedule.test.mjs:73 | 要件承認後はスケジュールの段階・公開予定日 | AC-FEAT003-05 |
| tests/unit/liveSitemap.test.mjs:164 | スケジュール承認後はサイトマップの段階 | AC-FEAT003-05 |
| tests/unit/liveDesign.test.mjs:145 | サイトマップ承認後はデザインの段階（38%→52%。同じテスト内の toProject の確認） | AC-FEAT003-05 |
| tests/unit/liveProjectView.test.mjs:13 | 詳細の承認依頼の日時の立て方（4 件、13〜28 行） | AC-FEAT003-05 |
| tests/unit/liveTasks.test.mjs:71 | 追加できるのは管理者と担当の開発者。担当 0 人は不可 | AC-FEAT003-07・08 |
| tests/unit/liveTasks.test.mjs:84 | prepareNewTask の trim | AC-FEAT003-08 |
| tests/unit/liveTasks.test.mjs:90 | 空・上限超え・担当なし・担当外・21 人は理由を返す | AC-FEAT003-08 |
| tests/unit/liveTasks.test.mjs:50 | 構築で次にやること（開発者） | AC-FEAT003-05 |
| tests/unit/liveTasks.test.mjs:60 | 構築で次にやること（管理者） | AC-FEAT003-05 |
| tests/unit/liveTasks.test.mjs:103 | 300 件で注記 | AC-FEAT003-08 |

## 結合
Rules エミュレータ（DOC-ITS-FEAT003 はこの節）。

| ファイル:行 | 確かめること | AC |
|---|---|---|
| tests/rules/projects.test.mjs:16 | admin・担当の開発者・担当のお客様は get できる | AC-FEAT003-01 |
| tests/rules/projects.test.mjs:22 | 担当外・他案件のお客様・無効化は get できない | AC-FEAT003-01 |
| tests/rules/projects.test.mjs:40 | 開発者の条件なしの一覧は拒否 | AC-FEAT003-01 |
| tests/rules/projects.test.mjs:54 | 開発者は 1 バッチで作れる | AC-FEAT003-02 |
| tests/rules/projects.test.mjs:90 | admin は担当なしで作れる | AC-FEAT003-03 |
| tests/rules/projects.test.mjs:93 | admin は担当 20 人まで選べる | AC-FEAT003-03 |
| tests/rules/projects.test.mjs:120 | お客様を担当に入れても開発者の権限を得ない | AC-FEAT003-03 |
| tests/rules/projects.test.mjs:167 | 鍵だけを先に作る → 拒否 | AC-FEAT003-04 |
| tests/rules/projects.test.mjs:170 | 鍵の更新・削除 → 拒否 | AC-FEAT003-04 |
| tests/rules/projects.test.mjs:233 | 案件の削除は誰もできない | AC-FEAT003-10 |
| tests/rules/tasks.test.mjs:48 | 担当の開発者と admin は読める | AC-FEAT003-07 |
| tests/rules/tasks.test.mjs:55 | お客様は自分の案件でも読めない | AC-FEAT003-07 |
| tests/rules/tasks.test.mjs:67 | 担当を外れると即座に読めない | AC-FEAT003-09 |
| tests/rules/tasks.test.mjs:87 | 上限ちょうど（60・40・20 人）で作れる | AC-FEAT003-08 |
| tests/rules/tasks.test.mjs:99 | admin は担当外の案件でも作れる | AC-FEAT003-07 |
| tests/rules/tasks.test.mjs:146 | お客様・担当外・無効化は状態を変えられない | AC-FEAT003-07 |
| tests/rules/tasks.test.mjs:155 | status 以外は変えられない | AC-FEAT003-07 |
| tests/rules/tasks.test.mjs:178 | 担当を外れた後は変えられない | AC-FEAT003-09 |
| tests/rules/tasks.test.mjs:187 | 誰も削除できない | AC-FEAT003-07 |
| tests/rules/adminRights.test.mjs:91 | 担当 0 人の案件では admin もタスクを作れない | AC-FEAT003-08 |

### 不足しているテスト（未実装）
| 内容 | AC | 種別 |
|---|---|---|
| 未実装: projects.create が admin の devIds から自分・招待中・重複を除き、21 人で例外 | AC-FEAT003-03 | 単体（Firestore のモック） |
| 未実装: 同じ URL の 2 件目の作成が画面で「すでにあります」になる | AC-FEAT003-04 | 結合（エミュレータ） |
| 未実装: 作成 → ヒアリングへ移る（開発者）・一覧へ戻る（管理者） | AC-FEAT003-02 | E2E |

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
