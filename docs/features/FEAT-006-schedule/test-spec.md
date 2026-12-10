---
doc_id: DOC-UTS-FEAT006
doc_type: unit-test-spec
title: スケジュール・WBS テスト仕様書（単体・結合）
features: [FEAT-006]
version: 0.1.0
status: draft
owner: qa-engineer
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT006, DOC-DSN-FEAT006]
code: [src/features/schedule/**, src/live/schedule.ts, src/live/portalSchedule.ts, firestore.rules#schedule]
tests: [tests/unit/liveSchedule.test.mjs, tests/unit/liveScheduleHistory.test.mjs, tests/unit/liveScheduleUi.test.mjs, tests/unit/livePortalSchedule.test.mjs, tests/unit/scheduleProposal.test.mjs, tests/rules/schedule.test.mjs, tests/rules/mutation.test.mjs, tests/rules/adminRights.test.mjs]
prs: []
superseded_by: null
---
# スケジュール・WBS テスト仕様書

> 単体（DOC-UTS-FEAT006）と結合（「## 結合」節 = DOC-ITS-FEAT006）を 1 ファイルに置く。既存テストは計画メモの ID（SU-・SR-・ST-・AC-12〜17）を持つが、本書は AC とファイル:行で対応を示す（テスト番号は振らない）。tests/functions にスケジュールのテストは無い（サーバー処理が無いため）[FACT:code src/live/repositories.tsx:371]。

## 単体テスト
（`npm run test:unit`。純関数を直接読む）

| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT006-08,13 | お客様の表示: 未作成／依頼中／承認済み／再計画中（同じ版・写し）／差し戻し後で承認歴なし | tests/unit/liveSchedule.test.mjs:56 | 既存 |
| AC-FEAT006-03 | 入力の検査: 2000〜2099 年・Rules と同じ形・暦に無い日（2/30）は画面で拒否 | tests/unit/liveSchedule.test.mjs:86 ／ tests/unit/liveScheduleUi.test.mjs:128 | 既存 |
| AC-FEAT006-03 | 保存の写像: Rules が受けるキーだけ・メモの整え・完了印と marks・構築に doneAt を付けない | tests/unit/liveSchedule.test.mjs:98 | 既存 |
| AC-FEAT006-10 | 進捗: 構築は構築タスク、他は完了印、お客様の「遅れ」→「調整中」、構築タスクが読めないときは％を出さない | tests/unit/liveSchedule.test.mjs:117 ／ :130 ／ tests/unit/liveScheduleUi.test.mjs:42 | 既存 |
| AC-FEAT006-06 | 二重の承認の判定（同じ種類は same・違えば other） | tests/unit/liveSchedule.test.mjs:159 | 既存 |
| AC-FEAT006-06,07 | 競合: 保存の editSeq・承認の版と editSeq（WBS だけ変わっても承認しない） | tests/unit/liveSchedule.test.mjs:176 ／ tests/unit/liveScheduleUi.test.mjs:84 ／ :94 | 既存 |
| AC-FEAT006-04,09 | 保存の種類（依頼中は止める・承認済みは再計画）とボタンの出し分け（代理は admin だけ） | tests/unit/liveScheduleUi.test.mjs:102 ／ :111 | 既存 |
| AC-FEAT006-04 | 直前の保存が失敗していたら依頼しない | tests/unit/liveScheduleUi.test.mjs:134 | 既存 |
| AC-FEAT006-04 | WBS の作り直し（再実行の版・他の端末の変更で書かない・失敗の残し方） | tests/unit/liveScheduleUi.test.mjs:150〜:198 | 既存 |
| AC-FEAT006-08 | お客様の state は WBS の日付だけ（担当・完了印の日時なし）・差し戻し後は null・承認ボタンの版は依頼中だけ | tests/unit/livePortalSchedule.test.mjs:18 ／ :32 ／ :57 | 既存 |
| AC-FEAT006-13 | 再計画中: 承認の写しの予定日と「調整中」の案内・承認ボタンの版を出さない | tests/unit/livePortalSchedule.test.mjs:37 | 既存 |
| AC-FEAT006-09 | 承認の履歴の文: 取り下げ・再計画・代理承認の理由、要件定義書と版の取り違えなし | tests/unit/liveScheduleHistory.test.mjs:14〜:58 ／ tests/unit/livePortalSchedule.test.mjs:73 | 既存 |
| AC-FEAT006-12 | 予定日の案: launchDate・q-schedule・標準 120 日、短納期の縮め、15 日の差の注意、決定的、長文の切り詰め | tests/unit/scheduleProposal.test.mjs:42〜:263 | 既存 |
| （FR-006-15） | 段階と一覧の公開予定日（launchDate を上書きしない・JST の境界） | tests/unit/liveSchedule.test.mjs:73 | 既存 |

## 結合
（本節が DOC-ITS-FEAT006。Firestore Rules をエミュレータで検査。`npm run test:rules`。書き込みの形は tests/rules/fixtures.mjs の batch が画面と同じ形を組む）

| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT006-01,02 | init の権限とゲート（担当・担当外の admin は許可、担当外の開発者・お客様・メール不一致は拒否、要件定義書が未承認・アーカイブ中は拒否） | tests/rules/schedule.test.mjs:198〜:236 | 既存 |
| AC-FEAT006-03 | 予定日・WBS・internal の形（順序・6 行・メモ 200 字・担当名 30 字・完了印の偽装） | tests/rules/schedule.test.mjs:269 ／ :296 ／ :361 | 既存 |
| AC-FEAT006-08 | 読み取り: お客様は版 0 の current と internal を読めない・list は全員拒否・社内値をお客様の読める文書に置けない | tests/rules/schedule.test.mjs:383 ／ :402〜:431 | 既存 |
| AC-FEAT006-04 | submit（版 +1・記録 1 件・要約）、版 50 → 51 は拒否、current だけの更新は拒否 | tests/rules/schedule.test.mjs:444〜:484 | 既存 |
| AC-FEAT006-04,06 | 依頼中は予定日を変えられず WBS は変えられる。WBS が変わった後の古い写しの承認は拒否 | tests/rules/schedule.test.mjs:490〜:513 | 既存 |
| AC-FEAT006-09 | 取り下げ（理由の検査・再依頼で rev 2）・再計画（理由・記録・要約の組） | tests/rules/schedule.test.mjs:523 ／ :646 | 既存 |
| AC-FEAT006-05,06 | お客様本人の承認（偽装の拒否・開発者と admin は本人として承認できない）・代理承認・二重の承認 | tests/rules/schedule.test.mjs:557〜:592 ／ :593〜:634 | 既存 |
| AC-FEAT006-11 | 承認の記録は追記のみ（update・delete・上書きは拒否） | tests/rules/schedule.test.mjs:688〜:699 | 既存 |
| AC-FEAT006-01 | アーカイブ中は全員読むだけ（同じバッチでアーカイブしても拒否） | tests/rules/schedule.test.mjs:728〜:763 | 既存 |
| AC-FEAT006-07 | 楽観ロック（同じ editSeq から 2 回目は拒否） | tests/rules/schedule.test.mjs:769〜:786 | 既存 |
| AC-FEAT006-05,06 | 変異テスト（条件を 1 つ外すと攻撃が通る＝その条件が効いている） | tests/rules/mutation.test.mjs:318 | 既存 |
| （非機能） | 6 経路の最大の書き込みで Rules の式数の上限に 20% 以上の余裕 | tests/rules/adminRights.test.mjs:349 | 既存 |
| （回帰） | schedule を持つ案件でも既存の操作（基本情報・要件定義書の依頼）が通る | tests/rules/schedule.test.mjs:26 | 既存 |

## 不足（未実装の計画ケース）
| 内容 | 期待結果 | 状態 |
|---|---|---|
| repositories.tsx の transaction（save／submit／approve…）そのものをエミュレータで実行する | Rules を通り、要約・current・記録が揃う | 未実装（Rules テストは fixtures の batch で同じ形を組む。liveScheduleUi.test.mjs:139 はソースの文字列を確かめるだけ）[INFERENCE] |
| 案を表示しただけでは何も書かれない（AC-FEAT006-12 の後半） | Firestore に書き込みなし | 未実装 |
| 画面の E2E（予定日の入力 → 依頼 → ポータルで承認 → 段階がサイトマップへ） | 一連が通る | 未実装（E2E のテストは無い）|
| 画面が demo と同じ（スクリーンショット比較。計画メモ AC-13） | 差分が役割の出し分けだけ | 未実装 |
| 承認後に WBS を変えたときのお客様の表示（承認済みのまま新しい WBS が見える） | Q-320 の結論どおり | 未実装（仕様未決 [OPEN Q-320]）|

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
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-320 | IMPORTANT | （正は [DOC-REQ-FEAT006](requirements.md#未決定事項)）承認の対象に WBS を含めるか。「承認後に WBS を変えたときのお客様の表示」テストの期待結果がこれで決まる | 要件定義書の Q-320 を参照 | firestore.rules:738 |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
