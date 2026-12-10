---
doc_id: DOC-API-SYSTEM
doc_type: api-spec
title: アフロCMS API 仕様書（Cloud Functions 一覧）
features: [SYSTEM]
version: 0.1.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-ARCH-SYSTEM, DOC-PERM-SYSTEM, DOC-DB-SYSTEM, DOC-RB-SYSTEM]
code: [functions/src/**]
tests: [tests/functions/**]
prs: []
superseded_by: null
---
# アフロCMS — API 仕様書（Cloud Functions）

| 項目 | 値 |
|---|---|
| 管理担当 | lead-architect / platform-engineer |
| 基準コミット | `origin/main` 2093672（2026-12-09） |
| 書き方 | 現状調査。コードから読んだ「いまの動き」。正式な仕様ではない |

> アフロCMS には REST の公開 API は無い。サーバーの入口は Cloud Functions だけで、**画面から呼ぶ callable（`httpsCallable`）**・**内部の worker（Cloud Tasks）**・**Firestore トリガー**・**定期実行**の 4 種類。
> 多くの書き込みは画面から Firestore へ直接行い、Rules が検査する（この資料の対象外。DOC-PERM-SYSTEM・DOC-DB-SYSTEM）。

---

## 1. 共通事項

| 項目 | 内容 | 根拠 |
|---|---|---|
| 関数の数 | **20**（`functions/src/index.ts` の export。下の §2 の表）。ドリフト: `functions/package.json` の説明は「招待のアカウント作成だけ」のまま [OPEN Q-111] | [FACT:code functions/src/index.ts:113] [FACT:code functions/src/index.ts:216] [FACT:code functions/src/index.ts:244] [FACT:code functions/src/index.ts:248] [FACT:code functions/src/index.ts:250] [FACT:code functions/src/index.ts:255] [FACT:code functions/src/index.ts:257] [FACT:code functions/src/index.ts:261] [FACT:code functions/src/index.ts:264] |
| リージョン | 全関数 asia-northeast1 | [FACT:code functions/src/index.ts:39] [FACT:code functions/src/index.ts:57] |
| 既定の設定 | 最大 2 インスタンス・256MiB・30 秒・SA `afro-cms-functions@` | [FACT:code functions/src/index.ts:57] |
| App Check | 全 callable で**未強制** [OPEN Q-101] | [FACT:code functions/src/index.ts:45] |
| CORS | 本番の Hosting の 2 オリジンだけ（エミュレータは許可） | [FACT:code functions/src/cors.ts:15] |
| 呼び出し元の判定 | ログイン・メール確認済み・`accounts/{uid}` が active でメール一致 → その role。違えば `none` | [FACT:code functions/src/ai/authz.ts:3] [FACT:code functions/src/ai/authz.ts:25] |
| worker の公開範囲 | invoker を指定しない（Cloud Tasks の OIDC だけ）。本番では invoker を `afro-cms-functions@` にだけ付ける運用（`RUNBOOK_FIREBASE.md` §6.2） | [FACT:code functions/src/ai/index.ts:109] |
| AI の鍵 | worker だけに Secret を結ぶ。callable は持たない | [FACT:code functions/src/ai/index.ts:3] [FACT:code functions/src/ai/index.ts:4] |

### 1.1 エラーの種類（callable）

> この表を全機能共通のエラー一覧として扱うか、別資料にするかは未決定 [OPEN Q-112]


| コード | 意味 | 例 |
|---|---|---|
| `unauthenticated` | 未ログイン | 全 callable |
| `permission-denied` | 役割・担当が合わない、アカウントが無効 | `assertCanGenerate` [FACT:code functions/src/ai/authz.ts:48] |
| `invalid-argument` | 入力の形が違う（余分なキーも拒否する関数が多い） | `parseRequestInput` [FACT:code functions/src/ai/request.ts:45] |
| `failed-precondition` | 前提が満たない。`details.reason` に種別（`feature-disabled`・`ai-disabled`・`req-not-approved`・`archived` など） | [FACT:code functions/src/ai/request.ts:67] [FACT:code functions/src/ai/designRequest.ts:60] |
| `resource-exhausted` | 回数の上限（`quota-project-day`・`quota-project-month`・`quota-user-day`・`quota-global-month`） | [FACT:code functions/src/ai/quota.ts:108] [FACT:code functions/src/ai/quota.ts:111] |
| `aborted` | 生成中の二重押下など | [FACT:code functions/src/ai/request.ts:104] |
| `already-exists` | 招待と無関係の同じメールのアカウントがある | [FACT:code functions/src/index.ts:128] |
| `internal`・`unavailable` | 想定外の失敗・キュー投入の失敗（内容はログだけ） | [FACT:code functions/src/ai/request.ts:139] [FACT:code functions/src/ai/request.ts:158] |
| 営業プレゼン固有 | `PRESENT_ERROR_CODES`（`url-*`・`feature-disabled`・`rate-limited`・`not-found`・`cap-*` など） | [FACT:code functions/src/ai/shared/presentContract.ts:169] |

### 1.2 上限（レート制限・費用）

| 対象 | 上限 | 数える場所 | 根拠 |
|---|---|---|---|
| AI 下書き（要件定義書） | 案件 5 回/日・20 回/月、利用者 10 回/日 | `projects/{pid}/aiDrafts/requirements.quota`・`aiUsage/{月}` | [FACT:code functions/src/ai/limits.ts:7] [FACT:code functions/src/ai/limits.ts:9] |
| AI 下書き（サイトマップ・デザイン） | それぞれ別枠で同じ値 | `aiDrafts/sitemap`・`aiDrafts/design` | [FACT:code functions/src/ai/limits.ts:72] [FACT:code functions/src/ai/limits.ts:82] |
| AI 全体 | 200 回/月（3 種で共用） | `aiUsage` | [FACT:code functions/src/ai/limits.ts:10] [FACT:code functions/src/ai/quota.ts:111] |
| AI の出力トークン | 要件定義書 v2 12,000・v3 24,000・サイトマップ 8,000・デザイン 6,000 | — | [FACT:code functions/src/ai/limits.ts:59] |
| AI worker | 540 秒・512MiB・最大 2 インスタンス・同時 2 件・再試行なし | — | [FACT:code functions/src/ai/limits.ts:20] [FACT:code functions/src/ai/index.ts:87] |
| 営業プレゼン | 1 回 1,000 円・月 10,000 円・Stitch 月 300 単位・開始 20 回/時/管理者 | `presentUsage/{yyyymm}`・`presentRuns/*/presentReservations` | [FACT:code functions/src/ai/shared/presentContract.ts:15] [FACT:code functions/src/present/request.ts:165] [FACT:code functions/src/present/cost.ts:225] |
| 営業プレゼン worker | 720 秒・1GiB・最大 4 インスタンス・再試行なし | — | [FACT:code functions/src/present/index.ts:41] [FACT:code functions/src/present/index.ts:99] |

- 日付・月は JST で数える [FACT:code functions/src/ai/limits.ts:4]。上限値の変更はユーザー確認（`limits.ts` の注記）
- 失敗したときは worker が回数を返す（返金）[FACT:code functions/src/ai/task.ts:111] [INFERENCE]（返金の範囲は `refundWith` の分岐ごとに異なる。詳細は各機能の DSN 資料）

---

## 2. 関数一覧

種別: **callable**＝画面から `httpsCallable` で呼ぶ ／ **task**＝Cloud Tasks の worker（画面から直接呼べない）／ **trigger**＝Firestore の更新で動く ／ **scheduled**＝Cloud Scheduler。

| ID | 関数名 | 種別 | 機能 | 呼べる人（認可） | 鍵（Secret） | 根拠 |
|---|---|---|---|---|---|---|
| API-01 | `provisionInvitee` | callable | FEAT-002 | 有効な admin だけ | なし | [FACT:code functions/src/index.ts:107] [FACT:code functions/src/index.ts:115] |
| API-02 | `onInviteRevoked` | trigger（`invites/{email}` 更新） | FEAT-002 | —（サーバー） | なし | [FACT:code functions/src/index.ts:216] |
| API-03 | `requestRequirementsDraft` | callable | FEAT-005 | admin、または担当の developer（フラグの内側） | なし | [FACT:code functions/src/ai/request.ts:70] [FACT:code functions/src/ai/request.ts:89] |
| API-04 | `saveAiDraftEdits` | callable | FEAT-005 | admin、または担当の developer | なし | [FACT:code functions/src/ai/edits.ts:52] |
| API-05 | `generateRequirementsDraftTask` | task | FEAT-005 | Cloud Tasks だけ | `ANTHROPIC_API_KEY` | [FACT:code functions/src/ai/index.ts:78] |
| API-06 | `saveSitemapEdits` | callable | FEAT-007 | admin、または担当の developer | なし | [FACT:code functions/src/sitemap/edits.ts:80] [FACT:code functions/src/sitemap/common.ts:101] |
| API-07 | `submitSitemap` | callable | FEAT-007 | admin、または担当の developer | なし | [FACT:code functions/src/sitemap/submit.ts:58] |
| API-08 | `requestSitemapDraft` | callable | FEAT-007 | admin、または担当の developer（フラグの内側） | なし | [FACT:code functions/src/ai/sitemapRequest.ts:113] |
| API-09 | `generateSitemapDraftTask` | task | FEAT-007 | Cloud Tasks だけ | `ANTHROPIC_API_KEY` | [FACT:code functions/src/ai/index.ts:128] |
| API-10 | `saveDesignAnswers` | callable | FEAT-008 | admin、または担当の developer | なし | [FACT:code functions/src/design/save.ts:71] [FACT:code functions/src/design/common.ts:132] |
| API-11 | `submitDesign` | callable | FEAT-008 | admin、または担当の developer | なし | [FACT:code functions/src/design/submit.ts:66] |
| API-12 | `transitionDesign` | callable | FEAT-008・FEAT-010 | 操作で異なる（下記） | なし | [FACT:code functions/src/design/transition.ts:6] [FACT:code functions/src/design/transition.ts:120] |
| API-13 | `requestDesignCopy` | callable | FEAT-008 | admin、または担当の developer（フラグの内側） | なし | [FACT:code functions/src/ai/designRequest.ts:173] |
| API-14 | `generateDesignCopyTask` | task | FEAT-008 | Cloud Tasks だけ | `ANTHROPIC_API_KEY` | [FACT:code functions/src/ai/index.ts:179] |
| API-15 | `purgeAiDraftOutputs` | scheduled（毎日 03:30 JST） | FEAT-007・FEAT-008 | —（サーバー） | なし | [FACT:code functions/src/ai/index.ts:214] [FACT:code functions/src/ai/limits.ts:145] |
| API-16 | `startPresentRun` | callable | FEAT-004 | admin だけ | なし | [FACT:code functions/src/present/request.ts:53] [FACT:code functions/src/present/index.ts:86] |
| API-17 | `submitPresentHearing` | callable | FEAT-004 | admin で、その run を作った本人 | なし | [FACT:code functions/src/present/request.ts:253] |
| API-18 | `retryPresentStage` | callable | FEAT-004 | admin で、その run を作った本人 | なし | [FACT:code functions/src/present/request.ts:308] |
| API-19 | `deletePresentRun` | callable | FEAT-004 | admin で、その run を作った本人 | なし | [FACT:code functions/src/present/delete.ts:21] |
| API-20 | `presentRunTask` | task | FEAT-004 | Cloud Tasks だけ | `PRESENT_AI_MODE=on` のときだけ `ANTHROPIC_API_KEY`・`STITCH_API_KEY` | [FACT:code functions/src/present/index.ts:93] [FACT:code functions/src/present/flags.ts:70] |

- 画面から実際に呼んでいる callable: 招待 [FACT:code src/live/invite.ts:31]、要件定義書の AI [FACT:code src/live/aiDraftPort.ts:37] [FACT:code src/live/aiDraftPort.ts:42]、サイトマップ・デザイン（関数名を引数で渡す共通の呼び出し）[FACT:code src/live/repositories.tsx:633] [FACT:code src/live/repositories.tsx:889]、営業プレゼン [FACT:code src/features/present/live/presentApi.ts:43]
- 「担当の developer」＝ 案件の `memberUids` に入っている developer [FACT:code functions/src/ai/authz.ts:43]。アーカイブ済みの案件は全関数で拒否する [FACT:code functions/src/ai/authz.ts:50]

---

## 3. 関数ごとの詳細

入力は callable の `data`。「書く場所」はその関数が書き込む Firestore の文書（`{pid}` は案件 ID）。

### API-01 `provisionInvitee`（FEAT-002）

| 項目 | 内容 |
|---|---|
| 入力 | `{ email: string }`（前後の空白を除き小文字。254 文字以内）[FACT:code functions/src/index.ts:63] [FACT:code functions/src/index.ts:67] |
| 出力 | `'created'` ／ `'resent'` |
| 前提 | `invites/{email}` が `status: 'invited'` で存在すること |
| 書く場所 | `invites/{email}.provisionedUid` [FACT:code functions/src/index.ts:154]、Firebase Auth のアカウント作成 [FACT:code functions/src/index.ts:165]。作成中に招待が取り消されたらアカウントを消す [FACT:code functions/src/index.ts:192] |
| エラー | `invalid-argument`・`permission-denied`（admin 以外）・`failed-precondition`（招待が無い）・`already-exists`・`aborted`・`internal` |
| 備考 | パスワード設定のメールは画面側が送る（`src/live/invite.ts`）。ログにメールは出さない |

### API-02 `onInviteRevoked`（FEAT-002）

- 動く条件: `invites/{email}` が `invited` → `revoked` に変わったとき [FACT:code functions/src/index.ts:219]
- 処理: `provisionedUid` の Auth アカウントを削除 [FACT:code functions/src/index.ts:230]。`accounts/{uid}` がある（受け取り済み）なら消さない
- 再試行あり（`retry: true`）[FACT:code functions/src/index.ts:216]

### API-03 `requestRequirementsDraft`（FEAT-005）

| 項目 | 内容 |
|---|---|
| 入力 | `{ projectId, requestId(UUID v4), regenerate?, discardEdits?, confirmDiscard? }` [FACT:code functions/src/ai/request.ts:19] |
| 出力 | `{ state: 'running', requestId }` ／ `{ state: 'ready', reused: true }` ／ `{ state: 'ready'｜'failed', requestId }` [FACT:code functions/src/ai/request.ts:27] |
| 前提 | `AI_REQUIREMENTS_MODE` が off でない・要件定義書が `draft`・必須の回答がそろう・生成中でない [FACT:code functions/src/ai/request.ts:67] [FACT:code functions/src/ai/request.ts:91] [FACT:code functions/src/ai/request.ts:93] |
| 書く場所 | `projects/{pid}/aiDrafts/requirements`（job・quota）、`aiUsage/{月}` [FACT:code functions/src/ai/request.ts:128] [FACT:code functions/src/ai/request.ts:129]。その後 Cloud Tasks に積む |
| 上限 | §1.2 の要件定義書の枠 [FACT:code functions/src/ai/request.ts:114] |

### API-04 `saveAiDraftEdits`（FEAT-005）

- 入力: `{ projectId, edited }`（AI 下書きを人が直した内容）
- 前提: フラグが off でない・allowlist（internal のとき）・要件定義書が `draft`・生成済み・生成中でない [FACT:code functions/src/ai/edits.ts:31] [FACT:code functions/src/ai/edits.ts:53] [FACT:code functions/src/ai/edits.ts:56]
- 書く場所: `projects/{pid}/aiDrafts/requirements` の `edited` ほか [FACT:code functions/src/ai/edits.ts:72]
- 出力: `{ ok: true }`

### API-05 `generateRequirementsDraftTask`（FEAT-005）

- 入力（キューから）: `{ projectId, requestId }`
- 処理: 開始時にフラグを再確認し、許されなければ返金して終わる [FACT:code functions/src/ai/task.ts:111]。お客様サイトの基本チェック → Claude で下書き → `aiDrafts/requirements` に保存
- 外部送信: Anthropic API（要件定義書の回答・サイトの本文の一部）、お客様サイトへの取得
- 設定: SA `afro-cms-ai-worker@`・540 秒・512MiB・再試行なし [FACT:code functions/src/ai/index.ts:78]

### API-06 `saveSitemapEdits`（FEAT-007）

- 入力: `{ projectId, op: 'createManual' }` ／ `{ projectId, op: 'save', baseEditSeq, before, after, devComment? }` [FACT:code functions/src/sitemap/edits.ts:39] [FACT:code functions/src/sitemap/edits.ts:46]
- 前提: 要件定義書が承認済み・AI 生成中でない [FACT:code functions/src/sitemap/common.ts:110] [FACT:code functions/src/sitemap/common.ts:111]
- 書く場所: `projects/{pid}/sitemap/internal`・`projects/{pid}`（`sitemap` の状態）[FACT:code functions/src/sitemap/edits.ts:86] [FACT:code functions/src/sitemap/edits.ts:94]
- 出力: `{ editSeq }`

### API-07 `submitSitemap`（FEAT-007）

- 入力: `{ projectId, baseEditSeq, expectRevision }` [FACT:code functions/src/sitemap/submit.ts:26]
- 書く場所: `projects/{pid}/sitemapVersions/r{N}`（新しい版）・`projects/{pid}/approvals/{id}`（確認依頼の記録）・`projects/{pid}` [FACT:code functions/src/sitemap/submit.ts:86] [FACT:code functions/src/sitemap/submit.ts:87] [FACT:code functions/src/sitemap/submit.ts:94]
- 出力: `{ revision, contentHash }`
- 承認（お客様）・代理承認・取り下げはこの関数ではなく、画面から Firestore へ直接書く（Rules が検査）[FACT:code src/live/sitemap.ts:200] [FACT:code src/live/repositories.tsx:781]

### API-08 `requestSitemapDraft`（FEAT-007）

- 入力: `{ projectId, requestId, regenerate?, discardEdits?, confirmDiscard? }` [FACT:code functions/src/ai/sitemapRequest.ts:25]
- 出力: `{ state: 'queued'｜'running'｜'reused', requestId }` [FACT:code functions/src/ai/sitemapRequest.ts:33]
- 前提の理由: `ai-disabled`・`req-not-approved`・`state`・`job-running`・`archived`・`edits-exist`・`confirm-discard-required` [FACT:code functions/src/ai/sitemapRequest.ts:45]
- 書く場所: `aiDrafts/sitemap`・`aiUsage` [FACT:code functions/src/ai/sitemapRequest.ts:165] [FACT:code functions/src/ai/sitemapRequest.ts:166]

### API-09 `generateSitemapDraftTask`（FEAT-007）

- 開始時にフラグを再確認 [FACT:code functions/src/ai/sitemapTask.ts:158]。現行サイトのナビを取得 → Claude → `aiDrafts/sitemap` に保存。初回は `sitemap/internal` を作り `projects/{pid}.sitemap` を draft にする [FACT:code functions/src/ai/sitemapTask.ts:297] [FACT:code functions/src/ai/sitemapTask.ts:301]
- 外部送信: Anthropic API、お客様サイト

### API-10 `saveDesignAnswers`（FEAT-008）

- 入力: `{ projectId, baseEditSeq, answers }`（余分なキーは拒否）[FACT:code functions/src/design/save.ts:26]
- 書く場所: `projects/{pid}/design/requirements` [FACT:code functions/src/design/save.ts:81] [FACT:code functions/src/design/common.ts:34]
- 出力: `{ editSeq }`

### API-11 `submitDesign`（FEAT-008）

- 入力: `{ projectId, expectRevision, baseAnswersSeq, copy: 'ai'｜'rule' }` [FACT:code functions/src/design/submit.ts:34]
- 書く場所: `projects/{pid}/designVersions/r{N}`・`approvals/{id}`・`projects/{pid}` [FACT:code functions/src/design/submit.ts:129] [FACT:code functions/src/design/submit.ts:130] [FACT:code functions/src/design/submit.ts:136]
- 出力: `{ revision, contentHash }`

### API-12 `transitionDesign`（FEAT-008・FEAT-010）

| action | 呼べる人 | 入力 |
|---|---|---|
| `approve` | その案件のお客様本人 [FACT:code functions/src/design/common.ts:138] | `projectId, revision, contentHash, variant` |
| `proxyApprove` | admin（担当外も可）[FACT:code functions/src/design/common.ts:148] | 上に加えて `note` |
| `withdraw`・`reopen` | admin、または担当の developer | `projectId, revision, note` |

[FACT:code functions/src/design/transition.ts:4]

- 書く場所: `approvals/{id}`（記録）・`projects/{pid}`（状態）[FACT:code functions/src/design/transition.ts:163] [FACT:code functions/src/design/transition.ts:173]
- 出力: `{ status, revision, duplicate? }` [FACT:code functions/src/design/transition.ts:35]

### API-13 `requestDesignCopy`（FEAT-008）

- 入力: `{ projectId, requestId, regenerate?, replaceCopy?, confirmReplace? }` [FACT:code functions/src/ai/designRequest.ts:38]
- 前提の理由: 上記に加えて `sitemap-not-approved`・`sitemap-version-mismatch`・`design-req-incomplete`・`copy-exists` など [FACT:code functions/src/ai/designRequest.ts:60]
- 書く場所: `aiDrafts/design`・`aiUsage` [FACT:code functions/src/ai/designRequest.ts:232] [FACT:code functions/src/ai/designRequest.ts:233]

### API-14 `generateDesignCopyTask`（FEAT-008）

- 開始時にフラグを再確認 [FACT:code functions/src/ai/designTask.ts:136]。Claude → `aiDrafts/design`・`design/internal`（AI 文言）に保存 [FACT:code functions/src/ai/designTask.ts:266]
- 外部送信: Anthropic API

### API-15 `purgeAiDraftOutputs`（FEAT-007・FEAT-008）

- 対象: `projects/{pid}/aiDrafts/{sitemap|design}` の `generated`・`generatedAt` の 2 項目だけ（文書は消さない。要件定義書は対象外）[FACT:code functions/src/ai/purge.ts:3] [FACT:code functions/src/ai/purge.ts:16]
- 条件: `generatedAt` から N 日。N は環境変数で、未設定なら消さずにエラーログ [FACT:code functions/src/ai/purge.ts:4]
- 1 回 100 件 × 10 ページまで・256MiB・300 秒・再試行 1 回 [FACT:code functions/src/ai/limits.ts:144]
- AI のモードに関係なく動く [FACT:code functions/src/ai/index.ts:208]

### API-16〜API-20 営業プレゼン（FEAT-004）

共通: 順に モード（off なら `feature-disabled`）→ 設定の検査 → 入力の形 → admin の判定 [FACT:code functions/src/present/request.ts:44] [FACT:code functions/src/present/request.ts:53]。

| 関数 | 入力 | 出力 | 書く場所 |
|---|---|---|---|
| `startPresentRun` | `{ requestId, url｜null, newSite? }` [FACT:code functions/src/ai/shared/presentContract.ts:1186] | `{ runId, state, created }` | `presentUsage/{yyyymm}`（回数）・`presentRuns/{runId}`・`presentParts` [FACT:code functions/src/present/request.ts:166] [FACT:code functions/src/present/request.ts:207] [FACT:code functions/src/present/request.ts:213] |
| `submitPresentHearing` | `{ runId, answers, design? }` | `{ runId, gen }` | `presentRuns/{runId}` [FACT:code functions/src/present/request.ts:265] |
| `retryPresentStage` | `{ runId, target: 'analyze'｜'brief'｜'variants' }` | `{ runId, gen, variants }` | `presentRuns/{runId}`・`presentVariants` [FACT:code functions/src/present/request.ts:321] [FACT:code functions/src/present/request.ts:332] |
| `deletePresentRun` | `{ runId }` | `{ deleted: true }` | `presentRuns/{runId}` とその下を再帰削除 [FACT:code functions/src/present/delete.ts:26] |
| `presentRunTask`（task） | キューから | — | `presentRuns`・`presentVariants`・`presentBlobs`・`presentReservations`・`presentUsage` |

- `startPresentRun` は 60 秒・512MiB（お客様サイトの取得を含む）[FACT:code functions/src/present/index.ts:86]。同じ `requestId` は同じ run を返す（二重課金しない）[FACT:code functions/src/present/request.ts:155]
- 外部送信（worker）: mock は送らない。on は Anthropic API と Google Stitch [FACT:code functions/src/present/index.ts:112] [FACT:code functions/src/present/index.ts:113]
- データは `expireAt` の TTL で消える（TTL policy は Firestore 側の設定）[FACT:code functions/src/ai/shared/presentContract.ts:105] [FACT:code functions/src/ai/shared/presentContract.ts:115]

---

## 4. 冪等性・競合

- AI の依頼は押下ごとの `requestId` を鍵に Cloud Tasks の task ID を作る（同じ押下の二重投入を防ぐ）[FACT:code functions/src/ai/index.ts:71]
- サイトマップ・デザインの保存は `baseEditSeq`・`expectRevision` で楽観ロック（違えば競合のエラー）[INFERENCE]（`conflict` の使用箇所から。詳細は FEAT-007・FEAT-008 の DSN）
- 一覧の読み出しは件数を絞る（営業プレゼンの最近の run 5 件・掃除 20 件）[FACT:code functions/src/ai/shared/presentContract.ts:89] [FACT:code functions/src/ai/shared/presentContract.ts:90]

---

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-101 | IMPORTANT | App Check をいつ強制するか（architecture.md と同じ問い） | A: 外部のお客様を招待する前（推奨）／ B: 当面このまま | `functions/src/index.ts:45` |
| Q-111 | NON-BLOCKING | 関数の数が増えたが、`functions/package.json` の description と `scripts/firebase-projects.mjs` のコメントが「招待のアカウント作成だけ」のまま。直してよいか | A: 実装に合わせて直す（推奨）／ B: そのまま | `functions/package.json:4`・`scripts/firebase-projects.mjs:10` |
| Q-112 | NON-BLOCKING | エラーコード一覧を独立した資料（全機能共通）にするか | A: この資料の §1.1 を正とする（推奨）／ B: 別資料を作る | テンプレートの「エラーコード一覧」 |

## 変更履歴

| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 販売・引き継ぎ用の正式資料 | | |
