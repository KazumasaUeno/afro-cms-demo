---
doc_id: DOC-DSN-FEAT006
doc_type: detailed-design
title: スケジュール・WBS 詳細設計書
features: [FEAT-006]
version: 0.1.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT006, DOC-UTS-FEAT006, DOC-DB-SYSTEM, DOC-PERM-SYSTEM]
code: [src/features/schedule/**, src/live/schedule.ts, src/live/portalSchedule.ts, src/live/pages/LiveSchedulePage.tsx, src/live/pages/LivePortalSchedulePage.tsx, src/live/pages/PortalApprovalPage.tsx, src/live/repositories.tsx#useLiveScheduleActions, firestore.rules#schedule]
tests: [tests/unit/liveSchedule*.test.mjs, tests/unit/livePortalSchedule.test.mjs, tests/unit/scheduleProposal.test.mjs, tests/rules/schedule.test.mjs, tests/rules/mutation.test.mjs]
prs: []
superseded_by: null
---
# スケジュール・WBS 詳細設計書

> 計画メモ: [`LIVE_SCHEDULE_PLAN.md`](../../design/LIVE_SCHEDULE_PLAN.md)・[`LIVE_SCHEDULE_WBS_DATA.md`](../../design/LIVE_SCHEDULE_WBS_DATA.md)。本書はコードの現状（2026-12-09）。

## 1. 概要
| 項目 | 値 |
|---|---|
| 対象要件 | FR-006-01〜16 ／ AC-FEAT006-01〜13（[DOC-REQ-FEAT006](requirements.md)） |
| 範囲 | 含む: 予定日・WBS の入力、承認の依頼・取り下げ・再計画・承認・代理承認、お客様の表示 ／ 含まない: 承認の履歴の画面（FEAT-010）、構築タスク（FEAT-003 の tasks）、サイトマップ以降（FEAT-007〜） |
| サーバー処理 | 無し。すべてクライアントの runTransaction と Firestore Rules [FACT:code src/live/repositories.tsx:371] [FACT:code src/live/repositories.tsx:375] |

## 2. 画面
| ルート | 画面 | 役割 | 根拠 |
|---|---|---|---|
| /schedule | スケジュール（LiveSchedulePage） | admin | [FACT:code src/live/LiveApp.tsx:76] |
| /dev/schedule | 同上 | developer | [FACT:code src/live/LiveApp.tsx:94] |
| /portal/schedule | お客様のスケジュール（LivePortalSchedulePage。見るだけ） | client | [FACT:code src/live/LiveApp.tsx:99] |
| /portal/approvals#schedule | お客様の承認（PortalApprovalPage の「承認する」） | client | [FACT:code src/live/LiveApp.tsx:98] [FACT:code src/live/pages/PortalApprovalPage.tsx:116] |
| 案件詳細のスケジュール欄 | ProjectScheduleSection（入口・WBS の要約） | admin／developer | [FACT:code src/live/pages/LiveProjectDetailPage.tsx:112] |

- アフロ側の 2 画面は HearingGate の内側（選んでいる案件）。上部のナビ項目は無く、案件詳細から入る [FACT:code src/live/LiveApp.tsx:75]
- 見た目は demo と同じ部品（ScheduleView・WbsSection・ScheduleEditDialog・WbsEditDialog）に live の値と操作を渡す [FACT:code src/live/pages/LiveSchedulePage.tsx:36]
- 編集できるか（canEdit）= admin／developer × 要件定義書 approved × アーカイブでない。表示の出し分けで、境界は Rules [FACT:code src/live/pages/LiveSchedulePage.tsx:50]

## 3. 部品
| ID | 部品 | 役割 | 根拠 |
|---|---|---|---|
| DSN-FEAT006-01 | src/live/schedule.ts | 文書 ⇔ 画面の写像・入力の検査・保存の写像・お客様の表示・進捗・競合判定（純関数。単体テストが直接読む） | [FACT:code src/live/schedule.ts:10] |
| DSN-FEAT006-02 | src/live/portalSchedule.ts | お客様に見せる state（clientScheduleView から組む。下書き・担当を入れない） | [FACT:code src/live/portalSchedule.ts:15] |
| DSN-FEAT006-03 | src/features/schedule/liveScheduleUi.ts | 画面の判定（ボタンの出し分け・保存の種類・WBS の作り直し・版の token） | [FACT:code src/features/schedule/liveScheduleUi.ts:229] [FACT:code src/features/schedule/liveScheduleUi.ts:114] |
| DSN-FEAT006-04 | src/features/schedule/proposeSchedule.ts | 予定日の案（ルール） | [FACT:code src/features/schedule/proposeSchedule.ts:114] |
| DSN-FEAT006-05 | useLiveSchedule | 購読。admin／dev は要約があれば current と internal。お客様は版 1 以上のときだけ current、internal は読まない。再計画中は承認の記録の写しも読む | [FACT:code src/live/repositories.tsx:325] [FACT:code src/live/repositories.tsx:328] [FACT:code src/live/repositories.tsx:331] |
| DSN-FEAT006-06 | useLiveScheduleActions | save／saveWbs／submit／withdraw／reopenAndSave／approve／proxyApprove。1 操作 = 1 runTransaction | [FACT:code src/live/repositories.tsx:344] |

## 4. 処理フロー（書き込み）
| ID | 操作 | 書く文書（同じ transaction） | 根拠 |
|---|---|---|---|
| DSN-FEAT006-10 | save（初回 init） | projects.schedule = {draft, 0} ／ current {revision 0, editSeq 0} ／ internal {draft, note?, savedByName, editSeq 0} | [FACT:code src/live/repositories.tsx:422] |
| DSN-FEAT006-11 | save（2 回目以降） | internal（予定日は変わったときだけ。依頼中・承認済みで予定日が変われば止める） | [FACT:code src/live/repositories.tsx:432] |
| DSN-FEAT006-12 | saveWbs | current.wbs（変わったときだけ）＋ internal.marks・assignees（変わったときだけ） | [FACT:code src/live/repositories.tsx:459] |
| DSN-FEAT006-13 | submit | current（版・予定日の写し）＋ approvals/schedule-r{版}-submit ＋ projects.schedule（requested・版・requestedAt・releaseDate）。先に送信中の保存を待つ | [FACT:code src/live/repositories.tsx:479] [FACT:code src/live/repositories.tsx:499] [FACT:code src/live/repositories.tsx:505] |
| DSN-FEAT006-14 | withdraw | approvals/schedule-r{版}-withdraw（note）＋ projects.schedule.status = draft | [FACT:code src/live/repositories.tsx:510] |
| DSN-FEAT006-15 | reopenAndSave | internal（新しい予定日）＋ approvals/schedule-r{版}-reopen（note）＋ status = draft | [FACT:code src/live/repositories.tsx:523] |
| DSN-FEAT006-16 | approve／proxyApprove | approvals/schedule-r{版}-approve（表示した値の写し。代理は proxy・note）＋ 要約の approved* | [FACT:code src/live/repositories.tsx:544] [FACT:code src/live/repositories.tsx:571] |

予定日を変える保存で WBS を作り直すときは、予定日の保存の後に別の transaction で saveWbs を呼ぶ（失敗すると再実行の入口を出す）[FACT:code src/live/pages/LiveSchedulePage.tsx:153] [FACT:code src/live/pages/LiveSchedulePage.tsx:190]。

## 5. 状態遷移
```mermaid
stateDiagram-v2
  [*] --> draft: init（admin／担当 dev）
  draft --> requested: submit（版+1・記録 submit）
  requested --> draft: withdraw（理由・記録 withdraw）
  requested --> approved: approve（お客様）／ proxy（admin・理由）
  approved --> draft: reopen（理由・記録 reopen・予定日の変更）
```
- 遷移の検査: アフロ側 [FACT:code firestore.rules:763]、承認 [FACT:code firestore.rules:779]、記録の組 [FACT:code firestore.rules:804]
- 要約は状態の正。approvedRevision は再計画後も残り、お客様の「調整中」の表示と案件の段階に使う [FACT:code src/live/schedule.ts:219] [FACT:code src/live/model.ts:169]

## 6. DB アクセス（定義の正は [database.md](../../system/database.md) の「projects/{pid}」「projects/schedule/{current|internal}」「projects/approvals/{aid}」）
| ID | 操作 | 文書 | 誰が読めるか |
|---|---|---|---|
| DSN-FEAT006-40 | 読む／更新 | projects/{pid}.schedule（要約） | 案件を読める人 |
| DSN-FEAT006-41 | 読む／作る／更新 | projects/{pid}/schedule/current（版・予定日・WBS・editSeq） | admin・担当。お客様は版 1 以上だけ [FACT:code firestore.rules:514] |
| DSN-FEAT006-42 | 読む／作る／更新 | projects/{pid}/schedule/internal（下書き・メモ・担当名・完了印の記録・保存者） | admin・担当だけ [FACT:code firestore.rules:515] |
| DSN-FEAT006-43 | 作る | projects/{pid}/approvals/schedule-r{版}-{submit\|withdraw\|reopen\|approve} | 追記のみ [FACT:code firestore.rules:499] |
| DSN-FEAT006-44 | 読む | projects/{pid}/tasks（構築の行の進捗。アフロ側だけ） | [FACT:code src/live/pages/LiveSchedulePage.tsx:59] |

schedule の list・delete は誰もできない [FACT:code firestore.rules:519]。Index は使わない（文書 ID で読む）[INFERENCE: 読み取りはすべて doc 参照の onSnapshot／tx.get]。

## 7. 競合・二重送信
- 楽観ロック: 開いた時点の editSeq と transaction 内の値を比べ、違えば ScheduleConflictError。Rules も editSeq == 前 + 1 [FACT:code src/live/schedule.ts:352] [FACT:code firestore.rules:737]
- 承認: 表示した版・editSeq と同じときだけ。承認の記録は表示した値（読んだままの値）を写し、Rules が current との等式で確かめる [FACT:code src/live/repositories.tsx:571] [FACT:code firestore.rules:649]
- 画面の操作は 1 つずつ（busy の間は押せない）[FACT:code src/live/pages/LiveSchedulePage.tsx:132]

## 8. エラー処理
- permission-denied は「権限がありません（担当が変わった・アーカイブされた…）」に置き換え、console.warn に案件 ID だけ残す [FACT:code src/live/repositories.tsx:386]
- 読み取りの失敗: アフロ側は LoadError。お客様は拒否なら未作成と同じ表示、それ以外は LoadError [FACT:code src/live/pages/LiveSchedulePage.tsx:150] [FACT:code src/live/pages/LivePortalSchedulePage.tsx:48]
- 文言の一覧は [DOC-REQ-FEAT006 §6](requirements.md)

## 9. live と demo の違い
| 項目 | demo | live |
|---|---|---|
| 保存先 | DemoStore（localStorage） | Firestore（§6） |
| 管理者 | 見るだけ（入力は開発者画面だけ）[FACT:code src/features/schedule/SchedulePage.tsx:13] | 全操作＋代理承認 [FACT:code src/live/pages/LiveSchedulePage.tsx:36] |
| 予定日の案 | 無し | ルールの案を入力欄の初期値に入れる [FACT:code src/live/pages/LiveSchedulePage.tsx:124] |
| 取り下げ・再計画・代理承認・競合 | 無し | あり |

## 未決定事項
本書固有の未決定事項は無い（[DOC-REQ-FEAT006 の未決定事項](requirements.md#未決定事項)を参照）。

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
