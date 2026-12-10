---
doc_id: DOC-REQ-FEAT003
doc_type: requirements-spec
title: 案件管理・ダッシュボード・タスク 要件定義書
features: [FEAT-003]
version: 0.2.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-DSN-FEAT003, DOC-UTS-FEAT003, DOC-PERM-SYSTEM, DOC-DB-SYSTEM]
code: [src/live/model.ts, src/live/dashboard.ts, src/live/tasks.ts, src/live/projectView.ts, src/live/pages/ProjectsListPage.tsx, src/live/pages/LiveNewProjectPage.tsx, src/live/pages/LiveProjectDetailPage.tsx, src/live/pages/LiveDashboardPage.tsx, src/live/pages/LiveTasksPage.tsx, src/features/projects/**, src/features/dev/**, src/features/home/**]
tests: [tests/rules/projects.test.mjs, tests/rules/tasks.test.mjs, tests/rules/adminRights.test.mjs, tests/unit/liveDashboard.test.mjs, tests/unit/liveTasks.test.mjs, tests/unit/liveProjectView.test.mjs]
prs: []
superseded_by: null
---
# 案件管理・ダッシュボード・タスク 要件定義書（FEAT-003）

> 現状調査の草案（2026-12-10 に `origin/main` 88ae9d1 で更新）。「仕様」はいまのコードの動き [INFERENCE]。権限表の正は `docs/system/permissions.md`。

| 項目 | 値 |
|---|---|
| リスク | HIGH（全案件のデータの入口・案件の分離） [INFERENCE] |
| 関連 | FEAT-001・FEAT-002（担当の割り当て）、FEAT-005〜008（段階の状態を表示）、FEAT-011（制作の完了・品質チェック）、FEAT-012（リリースの省略）、FEAT-013・014（運用・改善の段階） |

## 1. 目的
制作案件を登録し、どの案件がどの段階にあり、次に何をするかを、管理者と開発者がひと目で分かるようにする [INFERENCE]。

## 2. 利用者
| 利用者 | 見える案件 | 画面 |
|---|---|---|
| 管理者 | 全案件（更新の新しい順 500 件まで） | `/dashboard` `/projects` `/projects/new` `/projects/:id` `/tasks` [FACT:code src/live/LiveApp.tsx:70] |
| 開発者 | 担当（memberUids に自分）の案件だけ | `/dev` `/dev/projects` `/dev/projects/new` `/dev/projects/:id` `/dev/tasks` [FACT:code src/live/LiveApp.tsx:98] |
| お客様 | 自分の 1 案件（この機能の画面は開けない。タスクは読めない） | — [FACT:code firestore.rules:512] |

## 3. ユーザーストーリー
- US-003-1: 開発者として、新しい案件を作り、すぐヒアリングの入力に進みたい。
- US-003-2: 管理者として、担当の開発者を選んで案件を作りたい。
- US-003-3: 管理者・開発者として、ダッシュボードで状態ごとの件数・相談の未対応・構築状況を見たい。
- US-003-4: 案件の詳細で、段階・進捗・次に必要な作業を見たい。
- US-003-5: 構築タスクを追加し、未着手 → 作業中 → レビュー待ち → 完了と進めたい。

## 4. 機能要件
| ID | 要件 | 根拠 |
|---|---|---|
| FR-003-01 | 案件一覧: 管理者は全件、開発者は担当の案件。更新の新しい順に 500 件まで | [FACT:code src/live/repositories.tsx:90] [FACT:code src/live/model.ts:423] |
| FR-003-02 | 案件の作成項目: 会社名・サイト名・現在のサイト URL・業種・公開予定日（任意）・ブランド色。URL は作成後に変えられない | [FACT:code src/live/pages/LiveNewProjectPage.tsx:18] [FACT:code src/live/pages/LiveNewProjectPage.tsx:95] |
| FR-003-03 | 開発者が作ると担当は自分だけ。管理者は担当の開発者を 0〜20 人選べる（有効で受け取り済みの人だけ。自分は入らない） | [FACT:code src/live/repositories.tsx:1227] [FACT:code src/live/pages/LiveNewProjectPage.tsx:148] |
| FR-003-04 | 同じサイト（URL のホスト）の案件は 2 つ作れない（siteKeys で全体の重複を防ぐ） | [FACT:code src/live/repositories.tsx:1234] [FACT:code firestore.rules:370] |
| FR-003-05 | 作成は案件・siteKeys・要件（requirements/current）を 1 バッチ。作成後、開発者はヒアリングへ、管理者は一覧へ | [FACT:code src/live/repositories.tsx:1237] [FACT:code src/live/pages/LiveNewProjectPage.tsx:65] |
| FR-003-06 | 段階・進捗・次の作業は保存せず、各段階の状態から導く（要件定義 → スケジュール → サイトマップ → トップデザイン → 制作の完了 → 品質チェック → 運用 → 改善）。要件・デザインが承認済みで、案件に build・quality・operation の要約のどれかがあるときだけ、段階 5〜8 の導出（laterStageOf）を使う。無い案件は従来どおり | [FACT:code src/live/model.ts:176] [FACT:code src/live/model.ts:179] [FACT:code src/shared/stage58/stage.ts:42] |
| FR-003-07 | ダッシュボード: 要件の状態ごとの件数、相談の未対応の数、表示中の 1 案件の構築状況、案件カード。500 件に達したら注記 | [FACT:code src/live/pages/LiveDashboardPage.tsx:28] [FACT:code src/live/dashboard.ts:82] |
| FR-003-08 | 案件詳細: 担当者名・承認履歴・スケジュール・サイトマップ・デザインの状態と次の作業を出す。一覧に無い案件は「見つからない」 | [FACT:code src/live/pages/LiveProjectDetailPage.tsx:52] |
| FR-003-09 | 構築タスク: 表示中の 1 案件。追加・状態変更は担当の開発者と管理者。削除は無い（誤登録は完了で閉じる） | [FACT:code src/live/pages/LiveTasksPage.tsx:25] [FACT:code firestore.rules:511] |
| FR-003-10 | タスクの担当はその案件の担当の開発者の中から 1〜20 人。担当 0 人の案件では管理者も追加できず、理由を出す | [FACT:code src/live/tasks.ts:98] [FACT:code src/live/tasks.ts:66] |
| FR-003-11 | タスクは 1 案件で新しい順 300 件まで表示。超えたら古いものが出ないと注記 | [FACT:code src/live/tasks.ts:17] |
| FR-003-12 | 「構築で次にやること」: レビュー待ち → 要件の状態 → タスク 0 件の順に案内 | [FACT:code src/live/tasks.ts:77] |
| FR-003-13 | 案件詳細（管理者・開発者）: トップデザインが承認済みのとき、制作の完了の欄（staging URL の宣言・承認の依頼・代理承認。FEAT-011）と「品質チェックを開く」を出す。あわせて「この案件では公開の承認はありません（納品検収の完了で運用の段階へ進みます）」を出す | [FACT:code src/live/pages/LiveProjectDetailPage.tsx:136] [FACT:code src/live/pages/LiveProjectDetailPage.tsx:138] [FACT:code src/live/pages/LiveProjectDetailPage.tsx:141] |
| FR-003-14 | 案件詳細の承認の節目（7 段）とお客様の状況の欄は、⑥ 品質チェックに done／total（項目の登録簿が読めないときは件数を出さない）、⑦ 公開（リリース）は隠さず「この案件では公開の承認はありません」として出す（releaseSkipped） | [FACT:code src/live/pages/LiveProjectDetailPage.tsx:85] [FACT:code src/features/portal/portalSteps.ts:103] [FACT:code src/features/projects/clientStatus.ts:56] |
| FR-003-15 | 承認の記録（履歴・CSV）に制作の完了（build）と品質チェック（quality）の操作を出す。品質の依頼・取り下げ・承認には「（対象外 N 件）」を付け、CSV の承認の行には対象外の項目 ID を足す | [FACT:code src/live/model.ts:368] [FACT:code src/live/model.ts:326] [FACT:code src/features/projects/approvalCsv.ts:18] |

## 5. 業務ルール
| # | ルール | 根拠 |
|---|---|---|
| BR-003-1 | 段階と進捗: 要件 作成中 5% → 承認待ち 15% → スケジュール 21〜25% → サイトマップ 25〜30% → デザイン 38〜52% | [FACT:code src/live/model.ts:131] [FACT:code src/live/model.ts:165] |
| BR-003-1a | 段階 5〜8 の進捗: 制作 52（宣言前）・60（宣言済み／依頼中）→ 品質 64＋30×済み／全項目（最大 94）→ 運用 88 → 改善 100（診断が 1 件以上）。リリース（release）の段階は通らない | [FACT:code src/shared/stage58/stage.ts:11] [FACT:code src/shared/stage58/stage.ts:17] [FACT:code src/shared/stage58/stage.ts:23] |
| BR-003-1b | 案件の build・quality・operation の要約はサーバー（callable）だけが書く。作成時に持たせることも、画面から更新することもできない | [FACT:code firestore.rules:226] [FACT:code firestore.rules:374] |
| BR-003-2 | 案件は誰も削除できない | [FACT:code tests/rules/projects.test.mjs:233] |
| BR-003-3 | 入力の上限: 会社名・サイト名 40 字、業種 20 字、URL 200 字、色は 8 色から | [FACT:code firestore.rules:207] |
| BR-003-4 | タスク: 題名 60 字・ページ 40 字・状態は 4 つ（todo / doing / review / done）。状態はどの向きにも変えられる | [FACT:code firestore.rules:392] [FACT:code tests/rules/tasks.test.mjs:136] |

## 6. 例外・エラー
| # | 状況 | 表示 | 根拠 |
|---|---|---|---|
| EX-003-1 | 同じ URL の案件がある | 「このURLのプロジェクトはすでにあります」 | [FACT:code src/live/repositories.tsx:1234] |
| EX-003-2 | 入力違反 | 項目の下にメッセージ、最初の項目へ移動 | [FACT:code src/live/pages/LiveNewProjectPage.tsx:51] |
| EX-003-3 | 一覧を読めない | 再読み込みの案内 | [FACT:code src/live/pages/ProjectsListPage.tsx:22] |
| EX-003-4 | タスクの追加・変更に失敗 | 「接続と担当を確かめて」 | [FACT:code src/live/pages/LiveTasksPage.tsx:72] |
| EX-003-5 | 担当を外れた案件の詳細 | 「担当から外れたか、削除された可能性」 | [FACT:code src/live/pages/LiveProjectDetailPage.tsx:53] |

## 7. 権限
`docs/system/permissions.md` を参照。

## 8. 受入基準（現在の動きから作成 [INFERENCE]）
| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT003-01 | 管理者は全案件、担当の開発者・担当のお客様は自分の案件だけを読める。担当外・他案件のお客様・無効化された人は読めない | 正常／異常 |
| AC-FEAT003-02 | 開発者は自分だけを担当にした案件を、案件・siteKeys・要件の 1 バッチで作れる | 正常 |
| AC-FEAT003-03 | 管理者は担当 0〜20 人で案件を作れる。お客様を担当に入れても開発者の権限は得ない | 正常／異常 |
| AC-FEAT003-04 | 同じ URL の鍵が既にあると作れない。鍵だけを先に作る・書き換える・消すことはできない | 異常 |
| AC-FEAT003-05 | 段階・進捗・次の作業が、要件・スケジュール・サイトマップ・デザインの状態どおりに出る | 正常 |
| AC-FEAT003-06 | ダッシュボードの件数は状態ごと（0 の状態も出す）。500 件に達したら注記 | 正常 |
| AC-FEAT003-07 | タスクは担当の開発者と管理者だけが作成・状態変更でき、お客様は読めない。誰も削除できない | 正常／異常 |
| AC-FEAT003-08 | タスクの担当は案件の担当の中から 1〜20 人。題名 60・ページ 40 字まで。担当 0 人の案件では作れない | 異常 |
| AC-FEAT003-09 | 担当を外れた開発者は、その案件とタスクをすぐに読めず、変更もできない | 異常 |
| AC-FEAT003-10 | 案件は誰も削除できない | 異常 |
| AC-FEAT003-11 | build・quality・operation の要約がある案件は、段階 5〜8 の段階・進捗・次の作業が出る。無い案件は従来どおり | 正常 |
| AC-FEAT003-12 | トップデザイン承認前の案件の詳細には、制作の完了の欄と品質チェックへの入口が出ない | 異常 |
| AC-FEAT003-13 | 承認の節目の ⑦ は「この案件では公開の承認はありません」で、承認待ち・依頼にならない | 正常 |
| AC-FEAT003-14 | クライアントは案件の build・quality・operation を作成時にも更新でも書けない | 権限 |

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-251 [OPEN Q-251] | IMPORTANT | 案件の基本情報の編集とアーカイブは Rules で許されているが、live の画面に操作が無い（demo だけ）。live に付けるか | A: live に編集・アーカイブを付ける（推奨。誤入力を直す手段が無い）／B: 当面なし（Console で直す） | [FACT:code src/repositories/types.ts:33] [FACT:code firestore.rules:279] |
| Q-252 [OPEN Q-252] | NON-BLOCKING | 案件一覧は 500 件まで（ページ送りなし） | A: 当面このまま（推奨）／B: ページ送りを足す | [FACT:code src/live/dashboard.ts:82] |
| Q-255 [OPEN Q-255] | NON-BLOCKING | アーカイブした案件でもタスクの作成・状態変更が Rules で止まらない（相談は止まる）。意図どおりか | A: 意図どおり（記録の整理のため）／B: アーカイブ中は止める | [FACT:code firestore.rules:403] [FACT:code src/live/consult.ts:84] |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
| 2026-12-10 | 0.2.0 | §4 FR-003-06/13〜15、§5 BR-003-1a/1b、§8 AC-11〜14、行番号の更新 | 2093672 以降の段階 5〜8（制作の完了・品質・運用・改善）の追加を反映 | | |
