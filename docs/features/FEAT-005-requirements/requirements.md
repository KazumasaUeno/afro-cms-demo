---
doc_id: DOC-REQ-FEAT005
doc_type: requirements-spec
title: ヒアリング・要件定義書 要件定義書
features: [FEAT-005]
version: 0.2.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-DSN-FEAT005, DOC-UTS-FEAT005, DOC-PERM-SYSTEM, DOC-API-SYSTEM, DOC-DB-SYSTEM, DOC-PRIV-SYSTEM]
code: [src/features/requirements/**, src/live/pages/LiveRequirementsPage.tsx, src/live/pendingAnswers.ts, src/live/repositories.tsx, functions/src/ai/**]
tests: [tests/functions/ai-*.test.mjs, tests/rules/requirements.test.mjs, tests/rules/approvals.test.mjs, tests/rules/aiDrafts.test.mjs, tests/unit/reqDoc*.test.mjs, tests/unit/aiDraft*.test.mjs]
prs: []
superseded_by: null
---
# ヒアリング・要件定義書 要件定義書

> 2026-12-09 時点の現在の動き（コードから読んだもの）。意図は [`docs/design/AI_REQUIREMENTS.md`](../../design/AI_REQUIREMENTS.md)・[`AI_REQUIREMENTS_PLAN.md`](../../design/AI_REQUIREMENTS_PLAN.md)・[`REQDOC_U4_UI.md`](../../design/REQDOC_U4_UI.md) を参照（写さない）。

| 項目 | 値 |
|---|---|
| Requirement ID | REQ-FEAT005 |
| リスク | HIGH（お客様の回答を外部 AI へ送る・承認は契約の根拠）[INFERENCE] |
| 依存 | FEAT-003（案件）。承認後に FEAT-006 以降が使えるようになる [FACT:code firestore.rules:720] |

## 1. 目的
アフロの担当者がヒアリングの回答を入力し、AI に要件定義書の下書きを作らせ、担当者が確認・編集してお客様の承認を得る [FACT:code src/live/pages/LiveRequirementsPage.tsx:29]。

## 2. 利用者（権限の正は [`docs/system/permissions.md`](../../system/permissions.md)）
| 利用者 | できること |
|---|---|
| 管理者 | 全案件の回答入力・AI 生成・編集・確認依頼・差し戻し・代理承認 [FACT:code src/live/repositories.tsx:1363] |
| 担当の開発者（memberUids） | 回答入力・AI 生成・編集・確認依頼・差し戻し [FACT:code functions/src/ai/authz.ts:48] |
| お客様 | 読む・承認する。回答は書けない。AI 下書きは読めない [FACT:code firestore.rules:497] |
| 担当外・無効化・メール不一致 | 拒否（role none）[FACT:code functions/src/ai/authz.ts:32] |

## 3. ユーザーストーリー
- US-01 担当者として、ヒアリングの回答を入力し、自動保存されたい。
- US-02 担当者として、回答から AI に要件定義書のたたき台を作らせ、直してからお客様に出したい。
- US-03 お客様として、確認依頼された要件定義書を承認したい。
- US-04 管理者として、お客様の代わりに（理由つきで）承認したい。

## 4. 機能要件
| ID | 要件 | 根拠 |
|---|---|---|
| FR-005-01 | 回答は入力が落ち着いてから（1.2 秒）まとめて保存。CSV で一括取り込みできる | [FACT:code src/live/repositories.tsx:58] [FACT:code src/live/repositories.tsx:1269] |
| FR-005-02 | AI 生成の前提: 要件が draft・必須 4 問（URL・目的・課題・改善）に回答・案件が archived でない | [FACT:code functions/src/ai/request.ts:91] [FACT:code functions/src/ai/shared/redact.ts:81] |
| FR-005-03 | 生成は非同期（callable が予約してタスクを積み、worker が AI を呼ぶ）。同じ押下（requestId）は状態を返すだけ | [FACT:code functions/src/ai/request.ts:99] |
| FR-005-04 | 回答と設定が前回と同じで生成済みなら作り直さない（regenerate 指定で作り直す） | [FACT:code functions/src/ai/request.ts:109] |
| FR-005-05 | 編集済みの下書きがあるときは、破棄の指定（admin はさらに確認）が無いと作り直さない | [FACT:code functions/src/ai/request.ts:106] |
| FR-005-06 | 生成物は 2 つの版: v2（4 節）／ v3（会社標準ひな型の章立て）。本番は v3 | [FACT:code functions/src/ai/flags.ts:42] [FACT:code functions/.env.afro-cms-4a6ff:5] |
| FR-005-07 | 編集の保存は callable saveAiDraftEdits だけ（クライアントは aiDrafts に書けない）。v3 は必須の章（01・02・19・21）の充足を submitReady に記録 | [FACT:code functions/src/ai/edits.ts:5] |
| FR-005-08 | 確認依頼: draft → analyzed。提案を requirements に写し、承認記録（submit）を同じ transaction で作る | [FACT:code src/live/repositories.tsx:1328] |
| FR-005-09 | 差し戻し（やり直す）: analyzed → draft。回答は残す。記録（withdraw）を作る | [FACT:code src/live/repositories.tsx:1342] |
| FR-005-10 | 承認: analyzed → approved。お客様本人か、管理者の代理（理由つき）だけ。開発者は承認しない | [FACT:code src/live/repositories.tsx:1363] |
| FR-005-11 | 承認記録（approvals）は追記だけ（更新・削除は誰もできない） | [FACT:code firestore.rules:503] |

## 5. 業務ルール
| # | ルール | 根拠 |
|---|---|---|
| BR-01 | 生成の回数上限: 案件 5 回/日・20 回/月、利用者 10 回/日、全体 200 回/月（JST） | [FACT:code functions/src/ai/limits.ts:6] |
| BR-02 | 機能フラグ AI_REQUIREMENTS_MODE: off／internal（admin かつ許可リストの案件だけ）／on。本番は internal | [FACT:code functions/src/ai/flags.ts:102] [FACT:code functions/.env.afro-cms-4a6ff:2] |
| BR-03 | AI を呼ぶ前の失敗は回数を戻す。呼んだ後（AI の失敗を含む）は戻さない | [FACT:code functions/src/ai/task.ts:7] |
| BR-04 | 提出する提案は aiDrafts の generated＋edited と完全に一致すること（Rules が等式で確認） | [FACT:code firestore.rules:1036] [FACT:code firestore.rules:1054] |
| BR-05 | 代理承認は承認時の analyzedAt が画面を開いたときと同じこと（途中で再提出されたら承認しない） | [FACT:code src/live/repositories.tsx:1385] |

## 6. 例外・エラー
| 失敗 | 動き | 返す種別 |
|---|---|---|
| 機能 off・許可リスト外 | 何も書かない | failed-precondition feature-disabled |
| 未回答の必須・draft でない・archived | 何も書かない | answers-missing／not-draft／project-archived |
| 生成中にもう一度押す | 拒否 | aborted already-running |
| 回数上限 | 加算しない | resource-exhausted quota-* [FACT:code functions/src/ai/quota.ts:113] |
| タスクを積めない | 予約を戻す | unavailable [FACT:code functions/src/ai/request.ts:155] |
| worker 開始時にフラグ off・Secret なし・前提の変化・既知名の出所が読めない | 返金して止める（lastError に種別） | ai-feature-disabled／ai-config-missing／ai-precondition-changed／names-unavailable |
| AI の失敗（schema・refusal・max_tokens・rate_limited・upstream・timeout 400 秒） | 前の下書きがあれば ready のまま、無ければ failed。lastError に記録 | ai-* [FACT:code functions/src/ai/task.ts:233] |
| 結果を書く時に job が自分のものでない | 結果を捨て、費用だけ記録 | fenced |
| 二重承認（2 タブ） | 記録が既にあれば成功扱い。本人と代理がぶつかれば事実を出す | [FACT:code src/live/repositories.tsx:1411] |

## 7. AI の利用
- モデル claude-sonnet-5-5・effort low、max_tokens v2 12,000／v3 24,000、自動再試行なし・timeout 400 秒 [FACT:code functions/src/ai/generateDraft.ts:30] [FACT:code functions/src/ai/limits.ts:54] [FACT:code functions/src/ai/anthropicClient.ts:11]
- 送るもの: 決められた質問の回答（自由記述は redact 後）、URL はホスト名だけ、競合はホスト名（最大 5）、現行サイトの基本チェックの結果と本文（≤12,000 字）。インフラ・DNS の回答は送らない [FACT:code functions/src/ai/shared/redact.ts:56]
- 既知の名前（案件名など）は送る前に伏せる（nameMatcher）[FACT:code functions/src/ai/task.ts:138]
- 個人情報の判断は [`docs/records/privacy-review.md`](../../records/privacy-review.md)。要件定義書の下書きは期限削除の対象外（対象は sitemap・design・diagnosis。diagnosis は 2026-12-09 に追加＝FEAT-014）[FACT:code functions/src/ai/purge.ts:3] [FACT:code functions/src/ai/purge.ts:16]

## 8. 受け入れ基準（現状から作成。意図した仕様かは [INFERENCE]）
| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT005-01 | admin・担当の開発者は回答を読み書きできる。お客様は読めるが書けない。担当外は読めない | 権限 |
| AC-FEAT005-02 | mode off／internal で admin 以外・許可リスト外は生成を拒否し、文書も上限も変わらない | 異常 |
| AC-FEAT005-03 | 前提を満たすと job が running になり、1 回分が加算され、タスクが積まれる | 正常 |
| AC-FEAT005-04 | 上限を超えると resource-exhausted で加算しない | 異常 |
| AC-FEAT005-05 | AI を呼ぶ前の失敗（フラグ off・Secret なし・前提の変化）は加算を戻す | 異常 |
| AC-FEAT005-06 | 成功すると aiDrafts が ready・generated を持つ。v3 はひな型の項目に沿う | 正常 |
| AC-FEAT005-07 | お客様は aiDrafts を読めない。クライアントからは誰も書けない | 権限 |
| AC-FEAT005-08 | 確認依頼は generated＋edited と一致する提案だけ通る（v3 は submitReady.requiredOk 必須） | 異常 |
| AC-FEAT005-09 | 差し戻し → 回答修正 → 再依頼（revision+1）ができる | 正常 |
| AC-FEAT005-10 | 承認はお客様本人か admin の代理だけ。承認記録は更新・削除できない | 権限 |

## 9. 計画メモとのずれ
- FEATURES.md は「Production・稼働中」だが、本番の AI 生成は internal（許可リストの案件と admin だけ）[FACT:code functions/.env.afro-cms-4a6ff:2] [OPEN Q-310]
- 画面の表示フラグ VITE_FEATURE_AI_REQUIREMENTS（既定 off）は表示だけで、本番ビルドの値は確認できなかった [FACT:code src/features/requirements/aiDraft/aiDraftPort.ts:43] [OPEN Q-311]
- task.ts のコメント「今の live の projects には schedule が無い」→ v3 の日程の転記は空になる [INFERENCE: functions/src/ai/task.ts の serverFactsOf の注記]

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-310 | IMPORTANT | AI 下書きを全案件で使える状態（on）にするか、internal のまま販売資料に「試験提供」と書くか | A on（法務・評価の完了が前提）／B internal のまま明記（推奨: 評価が未実施のため） | .env の AI_REQUIREMENTS_MODE=internal、PRM-REQ-001@2.0.0 の「評価: 未実施」 |
| Q-311 | NON-BLOCKING | 本番ビルドの VITE_FEATURE_AI_REQUIREMENTS の値（AI の欄を出しているか） | 本番の値を確認して記録 | 設定ファイルで確認できず |
| Q-312 | IMPORTANT | モデル（claude-sonnet-5-5）を正式に確定するか | 評価の後にユーザーが確定（コメント PENDING U-3） | generateDraft.ts:29 |
| Q-313 | NON-BLOCKING | お客様からの差し戻し（承認しない意思表示）の手段が live に無い。必要か | A 相談チャットで代替（今）／B 差し戻しボタンを作る | 遷移は draft→analyzed→approved と analyzed→draft（開発者側）だけ |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
| 2026-12-10 | 0.2.0 | §AI 期限削除の対象の記述、行番号の更新 | 2093672 以降の変更（期限削除に diagnosis を追加。要件定義書の動きは変更なし）を反映 | | |
