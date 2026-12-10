---
doc_id: DOC-REQ-FEAT009
doc_type: requirements-spec
title: 相談チャット 要件定義書
features: [FEAT-009]
version: 0.1.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-DSN-FEAT009, DOC-UTS-FEAT009, DOC-PERM-SYSTEM]
code: [src/live/consult.ts, src/live/pages/LiveConsultPage.tsx, src/live/repositories.tsx, src/features/chat/**]
tests: [tests/rules/consult.test.mjs, tests/rules/adminRights.test.mjs, tests/unit/liveConsult.test.mjs, tests/unit/chatScroll.test.mjs, tests/unit/liveNav.test.mjs]
prs: []
superseded_by: null
---
# 相談チャット 要件定義書（FEAT-009）

> 現状調査の草案。「仕様」はいまのコードの動き [INFERENCE]。権限表の正は `docs/system/permissions.md`。

| 項目 | 値 |
|---|---|
| リスク | HIGH（お客様の入力・個人情報が入りうる） [INFERENCE] |
| 背景資料 | `docs/design/LIVE_DASHBOARD_TASKS_CONSULT.md` §1.3・§2.2 |

## 1. 目的
お客様と制作側（担当の開発者・管理者）が、案件ごとに 1 本の会話で質問・相談をやり取りできるようにする [INFERENCE]。

## 2. 利用者
| 利用者 | 画面 | 送れる案件 |
|---|---|---|
| お客様 | `/portal/chat`（自分の案件の会話 1 本） | 自分の案件（side client） [FACT:code src/live/LiveApp.tsx:100] |
| 開発者 | `/dev/chat`（担当案件の一覧 → 会話） | 担当の案件（担当の全員が返信できる。side afro） [FACT:code src/live/LiveApp.tsx:87] |
| 管理者 | `/chat`（全案件の一覧 → 会話） | 全案件（side afro） [FACT:code src/live/LiveApp.tsx:66] |
送った側（client / afro）は役割から決まり、利用者は選べない [FACT:code src/live/consult.ts:26] [FACT:code firestore.rules:428]。

## 3. ユーザーストーリー
- US-009-1: お客様として、制作の担当者に質問を送り、返信をこの画面で見たい。
- US-009-2: 開発者・管理者として、返事をしていない相談（未対応）がどれかを知り、返信したい。

## 4. 機能要件
| ID | 要件 | 根拠 |
|---|---|---|
| FR-009-01 | メッセージは本文だけ（添付なし）。編集・削除はできない | [FACT:code firestore.rules:559] [FACT:code src/live/pages/LiveConsultPage.tsx:22] |
| FR-009-02 | 送信はメッセージ作成と案件の要約（consult: 件数・最終時刻・最後の側・名前）の更新を 1 回のトランザクションで行う | [FACT:code src/live/repositories.tsx:235] [FACT:code src/live/repositories.tsx:248] |
| FR-009-03 | 未対応＝最後のメッセージがお客様。既読は持たない | [FACT:code src/live/consult.ts:34] |
| FR-009-04 | 未対応の数は案件の数（アーカイブした案件は数えない）。開発者は担当、管理者は全件 | [FACT:code src/live/consult.ts:44] |
| FR-009-05 | お客様には、最後が制作側なら「返信あり」の印（メニューと画面） | [FACT:code src/live/consult.ts:37] [FACT:code src/live/liveNav.ts:83] |
| FR-009-06 | 一覧は最後のメッセージの新しい順。本文のプレビューは出さず「誰から」だけ | [FACT:code src/live/consult.ts:50] [FACT:code src/live/consult.ts:58] |
| FR-009-07 | 会話は新しい方から 50 件。「前のメッセージを読む」で 50 件ずつ増やす | [FACT:code src/live/consult.ts:14] |
| FR-009-08 | 送る前に、文字の向きを変える制御文字・改行以外の制御文字を除く。改行は LF、タブは空白 | [FACT:code src/live/consult.ts:67] |
| FR-009-09 | 送れない人（担当外の開発者など）には「閲覧のみ」を出し、入力欄を出さない | [FACT:code src/live/pages/LiveConsultPage.tsx:22] |
| FR-009-10 | 返信のメール通知は無い（画面で案内） | [FACT:code src/live/pages/LiveConsultPage.tsx:52] |

## 5. 業務ルール
| # | ルール | 根拠 |
|---|---|---|
| BR-009-1 | 本文は trim 後 1〜1000 字 | [FACT:code src/live/consult.ts:73] [FACT:code firestore.rules:450] |
| BR-009-2 | 1 案件 5,000 件まで | [FACT:code firestore.rules:442] |
| BR-009-3 | 同じ案件へは前のメッセージから 2 秒以上あける | [FACT:code firestore.rules:444] |
| BR-009-4 | アーカイブした案件へは誰も送れない | [FACT:code src/live/consult.ts:84] [FACT:code firestore.rules:435] |
| BR-009-5 | 保存期間は未決定（いまは消さない） | [OPEN Q-253] |

## 6. 例外・エラー
| # | 状況 | 表示 | 根拠 |
|---|---|---|---|
| EX-009-1 | 空・1000 字超 | 入力のエラー | [FACT:code src/live/consult.ts:73] |
| EX-009-2 | 2 秒以内・担当が変わった（Rules の拒否） | 「少し時間をおいて」 | [FACT:code src/live/repositories.tsx:254] |
| EX-009-3 | 5,000 件到達・アーカイブ | 入力欄の代わりに理由 | [FACT:code src/live/consult.ts:83] |
| EX-009-4 | 送信失敗 | 入力を残してエラー表示 | [FACT:code src/live/pages/LiveConsultPage.tsx:182] |
| EX-009-5 | メッセージを読めない | 再読み込みの案内 | [FACT:code src/live/pages/LiveConsultPage.tsx:221] |

## 7. 権限
`docs/system/permissions.md` を参照。

## 8. 受入基準（現在の動きから作成 [INFERENCE]）
| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT009-01 | その案件のお客様・担当の開発者・管理者は会話を読める。担当外・他案件のお客様・無効化・未ログインは読めない | 正常／異常 |
| AC-FEAT009-02 | お客様は自分の案件へ、担当の開発者と管理者は返信を送れる（どちらから始めてもよい） | 正常 |
| AC-FEAT009-03 | 送った側は役割で決まり、偽れない（管理者が client を名乗る・名前を偽る → 拒否） | 異常 |
| AC-FEAT009-04 | メッセージと要約は片方だけでは書けない。番号の重複・二重送信は拒否 | 異常 |
| AC-FEAT009-05 | 本文 1000 字・5000 件までは送れ、超えると拒否。2 秒以内の連投は拒否 | 境界 |
| AC-FEAT009-06 | 向きの制御・制御文字を含む本文は拒否（画面は送る前に除く） | 異常 |
| AC-FEAT009-07 | 誰もメッセージを編集・削除できない | 異常 |
| AC-FEAT009-08 | アーカイブした案件へは誰も送れない | 異常 |
| AC-FEAT009-09 | 未対応の数・返信ありの印が、最後の側どおりに出る（アーカイブは数えない） | 正常 |

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-253 [OPEN Q-253] | IMPORTANT | 相談のメッセージの保存期間と削除の方法（個人情報が入りうる） | A: 案件の終了後○年で削除する方針を決める（推奨。期間はユーザー判断）／B: 無期限 | [FACT:code firestore.rules:559]、`docs/design/DATA_RETENTION_DRAFT.md` |
| Q-254 [OPEN Q-254] | NON-BLOCKING | 返信・新しい相談のメール通知を付けるか | A: 当面なし（推奨。外部サービスの追加になる）／B: 付ける | [FACT:code src/live/pages/LiveConsultPage.tsx:52] |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
