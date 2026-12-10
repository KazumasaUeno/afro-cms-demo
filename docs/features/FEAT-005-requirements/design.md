---
doc_id: DOC-DSN-FEAT005
doc_type: detailed-design
title: ヒアリング・要件定義書 詳細設計書
features: [FEAT-005]
version: 0.2.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-REQ-FEAT005, DOC-DB-SYSTEM, DOC-API-SYSTEM, DOC-PERM-SYSTEM]
code: [src/features/requirements/**, src/live/pages/LiveRequirementsPage.tsx, src/live/repositories.tsx, functions/src/ai/**]
tests: [tests/functions/ai-*.test.mjs, tests/rules/requirements.test.mjs, tests/rules/approvals.test.mjs, tests/rules/aiDrafts.test.mjs]
prs: []
superseded_by: null
---
# ヒアリング・要件定義書 詳細設計書

## 1. 概要
| 項目 | 値 |
|---|---|
| 対象要件 | FR-005-01〜11 ／ AC-FEAT005-01〜10（[DOC-REQ-FEAT005](requirements.md)） |
| 範囲 | 含む: ヒアリング・AI 下書き・確認依頼・承認 ／ 含まない: お客様の承認画面の作り（FEAT-010）、サイトマップ・デザインの AI（FEAT-007・008） |

## 2. 画面
| ルート | 画面 | 役割 |
|---|---|---|
| /ai-studio・/dev/hearing | ヒアリング（RequirementsPage） | admin／developer [FACT:code src/live/LiveApp.tsx:79] [FACT:code src/live/LiveApp.tsx:104] |
| /ai-studio/hearing・/dev/hearing/answers | 回答一覧 | 同上 |
| /ai-studio/requirements・/dev/requirements | 要件定義書（AI 下書きの欄 AiDraftPanel） | 同上 [FACT:code src/live/LiveApp.tsx:82] |
| /portal/approvals | お客様の承認（FEAT-010） | client |

どの画面も HearingGate で「案件が選ばれていること」を確かめる [FACT:code src/live/pages/HearingGate.tsx:12]。

## 3. 処理フロー（AI 下書き）
| ID | 手順 | 根拠 |
|---|---|---|
| DSN-FEAT005-01 | callable の順: フラグ off → 入力 → 認可 → transaction（読む・前提・lease と同じ押下・上限の加算・job）→ タスク投入 | [FACT:code functions/src/ai/request.ts:5] |
| DSN-FEAT005-02 | タスク ID = sha256(projectId:requestId)。worker は再試行なし・540 秒・最大 2 | [FACT:code functions/src/ai/index.ts:66] [FACT:code functions/src/ai/limits.ts:20] |
| DSN-FEAT005-03 | worker: フラグ・Secret の再確認 → lease 延長と前提の再確認 → 送る回答の作成 → 既知名 → サイト診断 → 生成 → 再検証 → job が自分のときだけ書く（fencing） | [FACT:code functions/src/ai/task.ts:4] |
| DSN-FEAT005-04 | 確認依頼・差し戻し・承認はクライアントの runTransaction。Rules が状態と記録の組を検査 | [FACT:code src/live/repositories.tsx:55] [FACT:code firestore.rules:233] |

## 4. API（正は [docs/system/api.md](../../system/api.md)）
| ID | 名前 | 認証 | リクエスト | レスポンス | エラー |
|---|---|---|---|---|---|
| DSN-FEAT005-10 | requestRequirementsDraft | admin／担当 dev（＋フラグ） | `{projectId, requestId(UUIDv4), regenerate?, discardEdits?, confirmDiscard?}` | `{state: running\|ready\|failed, requestId?, reused?}` | feature-disabled／not-draft／answers-missing／already-running／edits-exist／confirm-discard-required／quota-*／unavailable |
| DSN-FEAT005-11 | saveAiDraftEdits | admin／担当 dev（＋editAllowed） | 編集内容 | `{ok: true}` | 前提・形の不正 |
| DSN-FEAT005-12 | generateRequirementsDraftTask（worker） | Cloud Tasks のみ | `{projectId, requestId}` | — | 外へ投げない |

入力の検査: [FACT:code functions/src/ai/request.ts:42]。

## 5. 状態
- projects.requirements.status: draft → analyzed（確認依頼）→ approved。analyzed → draft（差し戻し）。approved から戻す遷移は無い [FACT:code src/live/model.ts:17] [FACT:code firestore.rules:232]
- aiDrafts/requirements.state: failed（初期）／ready。job.state: running（lease 630 秒、worker 開始で 570 秒に延長）→ idle [FACT:code functions/src/ai/limits.ts:13]

## 6. DB アクセス（定義の正は [database.md](../../system/database.md#projects)）
| ID | 操作 | 文書 | 備考 |
|---|---|---|---|
| DSN-FEAT005-40 | 読む／更新 | projects/{pid}/requirements/current（answers・answerMeta・proposal） | 回答はクライアント。Rules reqUpdateOk |
| DSN-FEAT005-41 | 読む／更新（Admin SDK） | projects/{pid}/aiDrafts/requirements（generated・edited・job・quota・usage・lastError・submitReady・discardLog） | クライアントは書けない [FACT:code firestore.rules:497] |
| DSN-FEAT005-42 | 更新 | aiUsage/{日の鍵}（count・byDay・byUid・costMicroUsd） | admin だけ読める [FACT:code firestore.rules:1077] |
| DSN-FEAT005-43 | 作る | projects/{pid}/approvals/{rev}-{action}（submit／withdraw／approve） | 追記のみ |
| DSN-FEAT005-44 | 更新 | projects/{pid}.requirements | 状態の遷移 |

## 7. AI パイプライン
| 項目 | 値 |
|---|---|
| プロンプト | v2: PRM-REQ-001@1.0.0 ／ v3: PRM-REQ-001@2.0.0（ひな型 TPL-WEB-REQ の fill:'ai' の項目だけ）[FACT:code functions/src/ai/prompts/PRM-REQ-001-2.0.0.ts:4] |
| 出力の検査 | schema.ts／reqDocSchema.ts → postprocess／reqDocPostprocess → editable の検査 [FACT:code functions/src/ai/generateDraft.ts:13] |
| v3 のサーバー転記 | 案件名・お客様名・DNS の選択・日程は AI へ送らずサーバーが入れる [FACT:code functions/src/ai/task.ts:55] |
| 費用 | 推定費用（micro USD）を aiUsage へ足す。単価は pricing.json（2026-11-20 確認）[FACT:code functions/src/ai/pricing.json:3] |
| 版の切替 | AI_REQUIREMENTS_PROPOSAL_VERSION（既定 2・本番 3）。版が変わると configHash が変わる [FACT:code functions/src/ai/flags.ts:44] |

## 8. live と demo の違い
demo は localStorage の見本で、AI 下書きはモックの提案（buildProposal）[INFERENCE: completeAnalysis の非 AI 分岐 src/live/repositories.tsx と同じ関数を demo も使う]。live の「やり直す」は差し戻しの意味 [FACT:code src/live/repositories.tsx:1333]。

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-314 | NON-BLOCKING | 要件定義書の AI 生出力（generated）の保存期限を決めるか（今は期限削除の対象外） | A 対象外のまま（承認の根拠として残す。推奨）／B 期限を決める | purge.ts:3 |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
| 2026-12-10 | 0.2.0 | 行番号の更新だけ（要件定義書の動きに変更なし） | 2093672 以降の firestore.rules・LiveApp.tsx・flags.ts の行のずれ | | |
