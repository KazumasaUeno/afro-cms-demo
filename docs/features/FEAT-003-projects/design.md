---
doc_id: DOC-DSN-FEAT003
doc_type: detailed-design
title: 案件管理・ダッシュボード・タスク 詳細設計書
features: [FEAT-003]
version: 0.2.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-REQ-FEAT003, DOC-DB-SYSTEM, DOC-PERM-SYSTEM]
code: [src/live/model.ts, src/live/dashboard.ts, src/live/tasks.ts, src/live/projectView.ts, src/live/repositories.tsx, src/live/pages/**]
tests: [tests/rules/projects.test.mjs, tests/rules/tasks.test.mjs, tests/unit/liveDashboard.test.mjs, tests/unit/liveTasks.test.mjs]
prs: []
superseded_by: null
---
# 案件管理・ダッシュボード・タスク 詳細設計書（FEAT-003）

## 1. 概要
| 項目 | 値 |
|---|---|
| 目的 | 案件の購読を 1 か所（LiveDataProvider）にまとめ、一覧・ダッシュボード・詳細・タスクがそこから導く |
| 対象要件 | FR-003-01〜15 ／ AC-FEAT003-01〜14（[requirements.md](requirements.md)） |
| 範囲 | 含む: 作成・一覧・詳細の枠・段階の導出・ダッシュボード・構築タスク ／ 含まない: 各段階の中身（FEAT-005〜008、制作の完了・品質は FEAT-011、運用・改善は FEAT-013・014）、相談（FEAT-009） |
| 背景資料 | `docs/design/LIVE_DASHBOARD_TASKS_CONSULT.md`、`docs/design/ADMIN_FULL_RIGHTS_PLAN.md` |

## 2. 画面とルート
| 画面 | 管理者 | 開発者 | 部品 |
|---|---|---|---|
| ダッシュボード | `/dashboard` | `/dev` | LiveDashboardPage |
| 一覧 | `/projects` | `/dev/projects` | ProjectsListPage |
| 作成 | `/projects/new` | `/dev/projects/new` | LiveNewProjectPage |
| 詳細 | `/projects/:id` | `/dev/projects/:id` | LiveProjectDetailPage → ProjectDetailView（demo と同じ部品） |
| 構築タスク | `/tasks` | `/dev/tasks` | LiveTasksPage |
根拠: [FACT:code src/live/LiveApp.tsx:70] [FACT:code src/live/LiveApp.tsx:98]

## 3. 処理フロー
| ID | 手順 | 根拠 |
|---|---|---|
| DSN-FEAT003-01 | ログイン後、役割ごとに案件を 1 回だけ購読（管理者: 全件 orderBy updatedAt desc limit 500 ／ 開発者: memberUids array-contains 自分 ／ お客様: 自分の 1 件 get） | [FACT:code src/live/repositories.tsx:90] |
| DSN-FEAT003-02 | 表示中の案件（currentId）は sessionStorage に覚える。一覧に無ければ先頭。お客様は自分の案件 | [FACT:code src/live/repositories.tsx:137] |
| DSN-FEAT003-03 | 段階の導出 toProject: まず laterStageOf（要件・デザインが承認済みで build／quality／operation の要約があれば stageOf）。無ければ 要件 ≠ approved → 要件の表 ／ スケジュール未承認 → スケジュールの表 ／ サイトマップ未承認かつデザイン要約なし → サイトマップの表 ／ それ以外 → デザインの表 | [FACT:code src/live/model.ts:176] [FACT:code src/live/model.ts:179] |
| DSN-FEAT003-03a | projectDoc は build・quality・operation を壊れた値に強い要約関数（buildSummaryOf 等）に通してから持つ。同じ stageOf をサーバー（CMS の callable）も使う | [FACT:code src/live/model.ts:125] [FACT:code src/shared/stage58/stage.ts:40] |
| DSN-FEAT003-06 | 詳細（管理者・開発者）は quality/current を購読し、項目の登録簿（checklistVersion）で done／total を数えて、承認の節目とお客様の状況へ approvalOptions（releaseSkipped: true・qualityProgress）として渡す | [FACT:code src/live/pages/LiveProjectDetailPage.tsx:85] [FACT:code src/features/projects/ProjectDetailView.tsx:105] |
| DSN-FEAT003-07 | トップデザインが承認済みなら LiveBuildPanel（制作の完了。宣言はデザイン承認済みのときだけ＝canDeclareBuild。正はサーバー）と品質チェックへのボタンを出す | [FACT:code src/live/pages/LiveProjectDetailPage.tsx:136] [FACT:code src/live/stageGates.ts:9] |
| DSN-FEAT003-04 | 詳細の状態は liveProjectView が demo の DemoState の形へ詰め替える（無い段階は空の値） | [FACT:code src/live/projectView.ts:18] |
| DSN-FEAT003-05 | ダッシュボードの数は既存の購読から数える（追加の読み取りなし）。構築状況だけタスクを購読 | [FACT:code src/live/dashboard.ts:5] |

### 段階の状態遷移（導出。保存しない）
```mermaid
stateDiagram-v2
  [*] --> 要件作成中: 作成
  要件作成中 --> 承認待ち: 確認依頼
  承認待ち --> 要件作成中: 差し戻し
  承認待ち --> スケジュール: お客様の承認
  スケジュール --> サイトマップ: スケジュール承認
  サイトマップ --> デザイン: サイトマップ承認
  デザイン --> デザイン承認済み: 採用
  デザイン承認済み --> 制作: 制作の完了を宣言
  制作 --> 品質: お客様の制作の完了の承認（または代理承認）
  品質 --> 運用: 納品検収（品質の完了。リリースは通らない）
  運用 --> 改善: 診断が 1 件以上
```
段階 5〜8 の数値と条件は src/shared/stage58/stage.ts の stageOf [FACT:code src/shared/stage58/stage.ts:11]。品質の完了と同じトランザクションで operation の初期値を書く（[FACT:code functions/src/quality/transition.ts:173]）。
進捗の数値は model.ts の 4 つの表（STAGE・SCHEDULE_STAGE・SITEMAP_STAGE・DESIGN_STAGE） [FACT:code src/live/model.ts:131]。

### タスクの状態
todo → doing → review → done が画面の「次へ」ボタン。メニューからはどの状態へも移せる（Rules も向きを制限しない） [FACT:code src/features/dev/devUi.ts:20] [FACT:code firestore.rules:413]。

## 4. API 仕様
callable は使わない（Firestore への直接の読み書き。権限は Rules）。

## 5. 入力検証
| 項目 | 制約 | 場所 |
|---|---|---|
| 案件の項目 | validateProject（画面）＋ validProject（Rules） | [FACT:code src/live/pages/LiveNewProjectPage.tsx:41] [FACT:code firestore.rules:207] |
| 担当 | 0〜20 人・重複なし・自分を含まない（管理者） | [FACT:code firestore.rules:363] |
| タスク | prepareNewTask（画面）＋ validTask・taskCreateOk（Rules） | [FACT:code src/live/tasks.ts:98] [FACT:code firestore.rules:392] |

## 6. 例外処理
| ID | 状況 | 動き |
|---|---|---|
| DSN-FEAT003-30 | 作成の二重押し | saving 中は押せない。押した時点の一覧で重複を見る [FACT:code src/live/pages/LiveNewProjectPage.tsx:37] |
| DSN-FEAT003-31 | 読み込み中 | 「見つからない」を出さずローダー [FACT:code src/live/pages/LiveProjectDetailPage.tsx:50] |
| DSN-FEAT003-32 | 承認の記録を読めない | 「履歴なし」と同じにせずエラー表示 [FACT:code src/live/pages/LiveProjectDetailPage.tsx:100] |

## 7. DB アクセス
定義は `docs/system/database.md` の projects・siteKeys・projects/{pid}/requirements・projects/{pid}/tasks。
| ID | 操作 | テーブル | 条件・並び順 | Index | トランザクション |
|---|---|---|---|---|---|
| DSN-FEAT003-40 | 読む（購読） | projects | 管理者 `orderBy updatedAt desc limit 500` ／ 開発者 `where memberUids array-contains uid` ＋同 | memberUids＋updatedAt（複合） | — |
| DSN-FEAT003-41 | 読む | siteKeys | `siteKeys/{host}` の有無 | — | — |
| DSN-FEAT003-42 | 作る | projects・siteKeys・requirements/current | 1 バッチ | — | バッチ（Rules が getAfter で照合） |
| DSN-FEAT003-43 | 読む（購読） | tasks | `orderBy createdAt desc limit 300`（画面は古い順に並べ直す） | 単一フィールド | — |
| DSN-FEAT003-44 | 作る・更新 | tasks | 作成 ／ status だけの更新 | — | — |
| DSN-FEAT003-45 | 読む | accounts | 担当者名を uid ごとに get（最大 20） | — | — |

- 削除: 案件・タスクとも物理削除なし。アーカイブ（archived）は Rules にあるが live の画面に操作が無い [OPEN Q-251]

## 8. 非機能
| 観点 | 内容 | 根拠 |
|---|---|---|
| 件数 | 案件 500 件・タスク 300 件で打ち切り、注記 | [FACT:code src/live/dashboard.ts:82] [FACT:code src/live/tasks.ts:17] |
| セキュリティ | 開発者のクエリには必ず memberUids 条件（Rules はフィルタではない） | [FACT:code src/live/repositories.tsx:90] |

## 9. live と demo の違い
- demo は案件の編集（update）があり、live には無い [FACT:code src/repositories/types.ts:33]
- demo のダッシュボードの「最近のデプロイ」は live に出さない [FACT:code src/live/dashboard.ts:8]
- 段階 5〜8（制作の完了・品質・運用・改善）は 2026-12-09〜10 に live へ入った。ただし詳細の DemoState への詰め替え（liveProjectView）は変わっておらず、品質の件数とリリースの省略だけを approvalOptions で別に渡す [FACT:code src/live/projectView.ts:18] [FACT:code src/live/pages/LiveProjectDetailPage.tsx:85]
- live の段階は release（リリース）を通らない。demo は通る（ADR-0002・FEAT-012）[FACT:code src/shared/stage58/stage.ts:1]

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-251 [OPEN Q-251] | IMPORTANT | live の基本情報の編集・アーカイブ（requirements.md 参照） | 推奨 A | [FACT:code src/repositories/types.ts:33] |
| Q-255 [OPEN Q-255] | NON-BLOCKING | アーカイブ中のタスク変更（requirements.md 参照） | — | [FACT:code firestore.rules:403] |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
| 2026-12-10 | 0.2.0 | §1、§3 DSN-03/03a/06/07・状態遷移、§9、行番号の更新 | 2093672 以降の段階 5〜8 の追加を反映 | | |
