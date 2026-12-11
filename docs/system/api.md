---
doc_id: DOC-API-SYSTEM
doc_type: api-spec
title: アフロCMS API 仕様書（Cloud Functions 一覧）
features: [SYSTEM]
version: 0.3.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-09
updated: 2026-12-11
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
| 基準コミット | `origin/main` 88ae9d1 を含む 09742db（2026-12-10）。段階 5〜8（品質・制作の完了・CMS・診断）を反映 |
| 書き方 | 現状調査。コードから読んだ「いまの動き」。正式な仕様ではない |

> アフロCMS には REST の公開 API は無い。サーバーの入口は Cloud Functions だけで、**画面から呼ぶ callable（`httpsCallable`）**・**内部の worker（Cloud Tasks）**・**Firestore トリガー**・**定期実行**の 4 種類。
> 多くの書き込みは画面から Firestore へ直接行い、Rules が検査する（この資料の対象外。DOC-PERM-SYSTEM・DOC-DB-SYSTEM）。

---

## 1. 共通事項

| 項目 | 内容 | 根拠 |
|---|---|---|
| 関数の数 | **37**（`functions/src/index.ts` の export 20 と、段階 5〜8 の 4 つの barrel `export *` の 17。下の §2 の表）。ドリフト: `functions/package.json` の説明は「招待のアカウント作成だけ」のまま [OPEN Q-111] | [FACT:code functions/src/index.ts:118] [FACT:code functions/src/index.ts:221] [FACT:code functions/src/index.ts:249] [FACT:code functions/src/index.ts:253] [FACT:code functions/src/index.ts:255] [FACT:code functions/src/index.ts:260] [FACT:code functions/src/index.ts:262] [FACT:code functions/src/index.ts:266] [FACT:code functions/src/index.ts:269] [FACT:code functions/src/index.ts:31] [FACT:code functions/src/index.ts:34] |
| リージョン | 全関数 asia-northeast1 | [FACT:code functions/src/index.ts:44] [FACT:code functions/src/index.ts:62] |
| 既定の設定 | 最大 2 インスタンス・256MiB・30 秒・SA `afro-cms-functions@` | [FACT:code functions/src/index.ts:62] |
| 段階 5〜8 の設定 | barrel は全体既定より先に読まれるため、リージョン・SA・メモリ・時間を各関数に明示している。CMS の公開系 3 本（`deliverCmsPublishTask`・`cmsTick`・`runCmsTickNow`）だけ SA `afro-cms-publisher@`、診断の worker は `afro-cms-ai-worker@` | [FACT:code functions/src/quality/index.ts:16] [FACT:code functions/src/cms/callables.ts:30] [FACT:code functions/src/cms/callables.ts:31] [FACT:code functions/src/diagnosis/index.ts:47] |
| App Check | 全 callable で**未強制** [OPEN Q-101] | [FACT:code functions/src/index.ts:50] |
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
| `resource-exhausted` | 回数の上限（`quota-project-day`・`quota-project-month`・`quota-user-day`・`quota-global-month`） | [FACT:code functions/src/ai/quota.ts:113] [FACT:code functions/src/ai/quota.ts:116] |
| `aborted` | 生成中の二重押下など | [FACT:code functions/src/ai/request.ts:104] |
| `already-exists` | 招待と無関係の同じメールのアカウントがある | [FACT:code functions/src/index.ts:133] |
| `internal`・`unavailable` | 想定外の失敗・キュー投入の失敗（内容はログだけ） | [FACT:code functions/src/ai/request.ts:139] [FACT:code functions/src/ai/request.ts:158] |
| `not-found` | CMS のページ・版・アップロード、診断の結果が無い | [FACT:code functions/src/cms/callables.ts:175] [FACT:code functions/src/diagnosis/share.ts:28] |
| 段階 5〜8 の `aborted` | 見た版と今の版が違う（`conflict`。承認は「見た版」だけ）| [FACT:code functions/src/cms/transition.ts:81] [FACT:code functions/src/quality/transition.ts:155] |
| デザインのピン（`designPin`）固有 | `failed-precondition` の `state`・`version-changed`・`archived`、`resource-exhausted` の `pin-limit`・`pin-limit-key`・`rate`、`already-exists` の `request-id`（同じ requestId を別の内容で再送）、`not-found`（他案件・存在しない・削除済みのピン） | [FACT:code functions/src/design/pin.ts:180] [FACT:code functions/src/design/pin.ts:193] [FACT:code functions/src/design/pin.ts:218] [FACT:code functions/src/design/pin.ts:237] |
| 営業プレゼン固有 | `PRESENT_ERROR_CODES`（`url-*`・`feature-disabled`・`rate-limited`・`not-found`・`cap-*` など） | [FACT:code functions/src/ai/shared/presentContract.ts:169] |

### 1.2 上限（レート制限・費用）

| 対象 | 上限 | 数える場所 | 根拠 |
|---|---|---|---|
| AI 下書き（要件定義書） | 案件 5 回/日・20 回/月、利用者 10 回/日 | `projects/{pid}/aiDrafts/requirements.quota`・`aiUsage/{月}` | [FACT:code functions/src/ai/limits.ts:7] [FACT:code functions/src/ai/limits.ts:9] |
| AI 下書き（サイトマップ・デザイン） | それぞれ別枠で同じ値 | `aiDrafts/sitemap`・`aiDrafts/design` | [FACT:code functions/src/ai/limits.ts:72] [FACT:code functions/src/ai/limits.ts:82] |
| AI 全体 | 200 回/月（要件定義書・サイトマップ・デザイン・診断（AI あり）で共用） | `aiUsage` | [FACT:code functions/src/ai/limits.ts:10] [FACT:code functions/src/ai/quota.ts:116] |
| AI の出力トークン | 要件定義書 v2 12,000・v3 24,000・サイトマップ 8,000・デザイン 6,000 | — | [FACT:code functions/src/ai/limits.ts:59] |
| AI worker | 540 秒・512MiB・最大 2 インスタンス・同時 2 件・再試行なし | — | [FACT:code functions/src/ai/limits.ts:20] [FACT:code functions/src/ai/index.ts:87] |
| 営業プレゼン | 1 回 1,000 円・月 10,000 円・Stitch 月 300 単位・開始 20 回/時/管理者 | `presentUsage/{yyyymm}`・`presentRuns/*/presentReservations` | [FACT:code functions/src/ai/shared/presentContract.ts:15] [FACT:code functions/src/present/request.ts:165] [FACT:code functions/src/present/cost.ts:225] |
| 診断（AI あり） | 1 回（4 か月）あたり 3 回・全体 月 50 回・診断だけの月の費用 $8。AI なし（off）は回の枠だけ数える | `aiDrafts/diagnosis.quota`・`aiDiagnosisUsage/{yyyymm}`・`aiUsage`（共用の月・利用者の日） | [FACT:code functions/src/ai/limits.ts:92] [FACT:code functions/src/ai/limits.ts:99] [FACT:code functions/src/diagnosis/plan.ts:88] [FACT:code functions/src/diagnosis/request.ts:113] |
| CMS の公開 worker | 540 秒・512MiB・最大 5 インスタンス・同時 5 件・再試行なし（失敗は job の `attempts` で人が再開） | `publishJobs` | [FACT:code functions/src/cms/callables.ts:431] [FACT:code functions/src/cms/callables.ts:432] |
| CMS の全件再配信 | 1 時間に 1 回 | `system/cmsTick.lastRedeliverAllAt` | [FACT:code functions/src/cms/tick.ts:50] |
| デザインのピン（`designPin`） | 1 人 30 回/分・1 案件 600 回/日（JST）。成功した書き込みだけ数える。1 版あたり有効なピン 200・案×端末×画面ごと 50・作った累計 1,000 | `projects/{pid}/designPinRate/current`・`designPinRevs/r{N}` | [FACT:code functions/src/ai/shared/designPins.ts:23] [FACT:code functions/src/ai/shared/designPins.ts:27] [FACT:code functions/src/design/pin.ts:94] [FACT:code functions/src/design/pin.ts:218] |
| 営業プレゼン worker | 720 秒・1GiB・最大 4 インスタンス・再試行なし | — | [FACT:code functions/src/present/index.ts:41] [FACT:code functions/src/present/index.ts:99] |

- 日付・月は JST で数える [FACT:code functions/src/ai/limits.ts:4]。上限値の変更はユーザー確認（`limits.ts` の注記）
- 失敗したときは worker が回数を返す（返金）[FACT:code functions/src/ai/task.ts:111] [INFERENCE]（返金の範囲は `refundWith` の分岐ごとに異なる。詳細は各機能の DSN 資料）

---

## 2. 関数一覧

種別: **callable**＝画面から `httpsCallable` で呼ぶ ／ **task**＝Cloud Tasks の worker（画面から直接呼べない）／ **trigger**＝Firestore の更新で動く ／ **scheduled**＝Cloud Scheduler。

| ID | 関数名 | 種別 | 機能 | 呼べる人（認可） | 鍵（Secret） | 根拠 |
|---|---|---|---|---|---|---|
| API-01 | `provisionInvitee` | callable | FEAT-002 | 有効な admin だけ | なし | [FACT:code functions/src/index.ts:112] [FACT:code functions/src/index.ts:120] |
| API-02 | `onInviteRevoked` | trigger（`invites/{email}` 更新） | FEAT-002 | —（サーバー） | なし | [FACT:code functions/src/index.ts:221] |
| API-03 | `requestRequirementsDraft` | callable | FEAT-005 | admin、または担当の developer（フラグの内側） | なし | [FACT:code functions/src/ai/request.ts:70] [FACT:code functions/src/ai/request.ts:89] |
| API-04 | `saveAiDraftEdits` | callable | FEAT-005 | admin、または担当の developer | なし | [FACT:code functions/src/ai/edits.ts:52] |
| API-05 | `generateRequirementsDraftTask` | task | FEAT-005 | Cloud Tasks だけ | `ANTHROPIC_API_KEY` | [FACT:code functions/src/ai/index.ts:78] |
| API-06 | `saveSitemapEdits` | callable | FEAT-007 | admin、または担当の developer | なし | [FACT:code functions/src/sitemap/edits.ts:80] [FACT:code functions/src/sitemap/common.ts:101] |
| API-07 | `submitSitemap` | callable | FEAT-007 | admin、または担当の developer | なし | [FACT:code functions/src/sitemap/submit.ts:58] |
| API-08 | `requestSitemapDraft` | callable | FEAT-007 | admin、または担当の developer（フラグの内側） | なし | [FACT:code functions/src/ai/sitemapRequest.ts:113] |
| API-09 | `generateSitemapDraftTask` | task | FEAT-007 | Cloud Tasks だけ | `ANTHROPIC_API_KEY` | [FACT:code functions/src/ai/index.ts:128] |
| API-10 | `saveDesignAnswers` | callable | FEAT-008 | admin、または担当の developer | なし | [FACT:code functions/src/design/save.ts:71] [FACT:code functions/src/design/common.ts:132] |
| API-10b | `saveDesignMemo` | callable | FEAT-008 | admin、または担当の developer（所属を問わない。お客様は不可）。※画面は協力会社の開発者に保存欄を出さない（`docs/TODO.md`） | なし | [FACT:code functions/src/design/memo.ts:63] [FACT:code functions/src/design/index.ts:21] |
| API-10c | `designPin` | callable | FEAT-008 | admin、または担当の developer（所属を問わない＝ユーザー決定 UD-9）、またはその案件のお客様本人。デザインが依頼中・承認済みのときだけ | なし | [FACT:code functions/src/design/pin.ts:175] [FACT:code functions/src/design/index.ts:22] |
| API-11 | `submitDesign` | callable | FEAT-008 | admin、または担当の developer | なし | [FACT:code functions/src/design/submit.ts:66] |
| API-12 | `transitionDesign` | callable | FEAT-008・FEAT-010 | 操作で異なる（下記） | なし | [FACT:code functions/src/design/transition.ts:6] [FACT:code functions/src/design/transition.ts:120] |
| API-13 | `requestDesignCopy` | callable | FEAT-008 | admin、または担当の developer（フラグの内側） | なし | [FACT:code functions/src/ai/designRequest.ts:173] |
| API-14 | `generateDesignCopyTask` | task | FEAT-008 | Cloud Tasks だけ | `ANTHROPIC_API_KEY` | [FACT:code functions/src/ai/index.ts:179] |
| API-15 | `purgeAiDraftOutputs` | scheduled（毎日 03:30 JST） | FEAT-007・FEAT-008・FEAT-014 | —（サーバー） | なし | [FACT:code functions/src/ai/index.ts:214] [FACT:code functions/src/ai/limits.ts:158] |
| API-16 | `startPresentRun` | callable | FEAT-004 | admin だけ | なし | [FACT:code functions/src/present/request.ts:53] [FACT:code functions/src/present/index.ts:86] |
| API-17 | `submitPresentHearing` | callable | FEAT-004 | admin で、その run を作った本人 | なし | [FACT:code functions/src/present/request.ts:253] |
| API-18 | `retryPresentStage` | callable | FEAT-004 | admin で、その run を作った本人 | なし | [FACT:code functions/src/present/request.ts:308] |
| API-19 | `deletePresentRun` | callable | FEAT-004 | admin で、その run を作った本人 | なし | [FACT:code functions/src/present/delete.ts:21] |
| API-20 | `presentRunTask` | task | FEAT-004 | Cloud Tasks だけ | `PRESENT_AI_MODE=on` のときだけ `ANTHROPIC_API_KEY`・`STITCH_API_KEY` | [FACT:code functions/src/present/index.ts:93] [FACT:code functions/src/present/flags.ts:70] |
| API-21 | `transitionBuild` | callable | FEAT-011（制作の完了）[INFERENCE] | 操作で異なる（API-12 と同じ型。§3） | なし | [FACT:code functions/src/build/index.ts:13] [FACT:code functions/src/build/transition.ts:81] |
| API-22 | `checkQuality` | callable | FEAT-011 | admin・担当の developer（アフロ側）／お客様本人（依頼中だけ） | なし | [FACT:code functions/src/quality/index.ts:18] [FACT:code functions/src/quality/check.ts:67] |
| API-23 | `setQualityNa` | callable | FEAT-011 | admin・担当の developer | なし | [FACT:code functions/src/quality/index.ts:19] [FACT:code functions/src/quality/na.ts:67] |
| API-24 | `transitionQuality` | callable | FEAT-011 | 操作で異なる（§3） | なし | [FACT:code functions/src/quality/index.ts:20] [FACT:code functions/src/quality/transition.ts:87] |
| API-25 | `saveCmsPage` | callable | FEAT-013 | admin・担当の developer・お客様本人 | なし | [FACT:code functions/src/cms/callables.ts:163] [FACT:code functions/src/cms/save.ts:38] |
| API-26 | `transitionCmsPage` | callable | FEAT-013 | 操作で異なる（§3） | なし | [FACT:code functions/src/cms/callables.ts:194] [FACT:code functions/src/cms/transition.ts:70] |
| API-27 | `finalizeCmsAsset` | callable（1GiB・120 秒） | FEAT-013 | admin・担当の developer・お客様本人 | なし | [FACT:code functions/src/cms/callables.ts:202] [FACT:code functions/src/cms/callables.ts:209] |
| API-28 | `deleteCmsAsset` | callable | FEAT-013 | admin・担当の developer・お客様本人 | なし | [FACT:code functions/src/cms/callables.ts:243] [FACT:code functions/src/cms/callables.ts:250] |
| API-29 | `setPublishTarget` | callable | FEAT-013 | admin だけ | なし | [FACT:code functions/src/cms/callables.ts:261] [FACT:code functions/src/cms/callables.ts:267] |
| API-30 | `retryPublish` | callable | FEAT-013 | admin・担当の developer | なし | [FACT:code functions/src/cms/callables.ts:302] [FACT:code functions/src/cms/callables.ts:309] |
| API-31 | `deliverCmsPublishTask` | task（publisher SA） | FEAT-013 | Cloud Tasks だけ | なし（AWS へは AssumeRole。鍵を保存しない） | [FACT:code functions/src/cms/callables.ts:430] |
| API-32 | `cmsTick` | scheduled（15 分ごと・JST。publisher SA） | FEAT-013 | —（サーバー） | なし | [FACT:code functions/src/cms/callables.ts:490] [FACT:code functions/src/cms/callables.ts:491] |
| API-33 | `runCmsTickNow` | callable（publisher SA・540 秒） | FEAT-013 | admin だけ | なし | [FACT:code functions/src/cms/callables.ts:496] [FACT:code functions/src/cms/tick.ts:48] |
| API-34 | `requestDiagnosis` | callable | FEAT-014 | admin・担当の developer | なし | [FACT:code functions/src/diagnosis/index.ts:30] [FACT:code functions/src/diagnosis/plan.ts:77] |
| API-35 | `shareDiagnosis` | callable | FEAT-014 | admin・担当の developer | なし | [FACT:code functions/src/diagnosis/index.ts:43] [FACT:code functions/src/diagnosis/share.ts:23] |
| API-36 | `createFollowUpProject` | callable | FEAT-014 | admin・担当の developer | なし | [FACT:code functions/src/diagnosis/index.ts:44] [FACT:code functions/src/diagnosis/share.ts:65] |
| API-37 | `diagnoseSiteTask` | task（AI worker SA） | FEAT-014 | Cloud Tasks だけ | `ANTHROPIC_API_KEY` | [FACT:code functions/src/diagnosis/index.ts:45] [FACT:code functions/src/diagnosis/index.ts:48] |

- 画面から実際に呼んでいる callable: 招待 [FACT:code src/live/invite.ts:31]、要件定義書の AI [FACT:code src/live/aiDraftPort.ts:37] [FACT:code src/live/aiDraftPort.ts:42]、サイトマップ・デザイン（関数名を引数で渡す共通の呼び出し）[FACT:code src/live/repositories.tsx:633] [FACT:code src/live/repositories.tsx:889]、営業プレゼン [FACT:code src/features/present/live/presentApi.ts:43]、制作の完了・品質 [FACT:code src/live/pages/LiveQualityData.tsx:57]、CMS [FACT:code src/live/cmsActions.ts:23]〜[FACT:code src/live/cmsActions.ts:29]、診断 [FACT:code src/live/diagnosis.ts:67] [FACT:code src/live/diagnosis.ts:72] [FACT:code src/live/diagnosis.ts:77]。`cmsTick`・worker は画面から呼ばない
- 「担当の developer」＝ 案件の `memberUids` に入っている developer [FACT:code functions/src/ai/authz.ts:43]。アーカイブ済みの案件は全関数で拒否する [FACT:code functions/src/ai/authz.ts:50]

---

## 3. 関数ごとの詳細

入力は callable の `data`。「書く場所」はその関数が書き込む Firestore の文書（`{pid}` は案件 ID）。

### API-01 `provisionInvitee`（FEAT-002）

| 項目 | 内容 |
|---|---|
| 入力 | `{ email: string }`（前後の空白を除き小文字。254 文字以内）[FACT:code functions/src/index.ts:68] [FACT:code functions/src/index.ts:72] |
| 出力 | `'created'` ／ `'resent'` |
| 前提 | `invites/{email}` が `status: 'invited'` で存在すること |
| 書く場所 | `invites/{email}.provisionedUid` [FACT:code functions/src/index.ts:159]、Firebase Auth のアカウント作成 [FACT:code functions/src/index.ts:170]。作成中に招待が取り消されたらアカウントを消す [FACT:code functions/src/index.ts:197] |
| エラー | `invalid-argument`・`permission-denied`（admin 以外）・`failed-precondition`（招待が無い）・`already-exists`・`aborted`・`internal` |
| 備考 | パスワード設定のメールは画面側が送る（`src/live/invite.ts`）。ログにメールは出さない |

### API-02 `onInviteRevoked`（FEAT-002）

- 動く条件: `invites/{email}` が `invited` → `revoked` に変わったとき [FACT:code functions/src/index.ts:224]
- 処理: `provisionedUid` の Auth アカウントを削除 [FACT:code functions/src/index.ts:235]。`accounts/{uid}` がある（受け取り済み）なら消さない
- 再試行あり（`retry: true`）[FACT:code functions/src/index.ts:221]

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

### API-10b `saveDesignMemo`（FEAT-008。スタッフが案ごとに書くメモ。お客様も読める）

- 入力: `{ projectId, baseEditSeq, variant: 'minimal'｜'creative'｜'premium', text }`（余分なキーは拒否）。text はサーバーで trim。空＝その案のキーを消す。2000 文字（コードポイント）超は `invalid-argument {field:'text', code:'too-long'}`。制御文字（`\n` `\t` 以外）・双方向制御・ゼロ幅（U+200B-200F・U+202A-202E・U+2060-2069・U+FEFF・U+2028・U+2029・U+061C・U+180E）は `{field:'text', code:'invalid'}`
- 状態: デザインの状態は問わない（依頼中・承認済みでも書ける）。archived は不可。`baseEditSeq` が文書の editSeq（文書なし＝0）と違えば `aborted: conflict`（何も書かない）
- 書く場所: `projects/{pid}/design/memo` = `{schemaVersion:1, notes:{minimal?,creative?,premium?}, editSeq, updatedAt}`（uid・名前を入れない＝お客様が読める）と、同じ TX で追記専用の記録 `projects/{pid}/designMemoEvents/e{editSeq}-{ms}`（kind `design-memo-saved`・variant・editSeq・status・revision・byUid・byName・at。**本文は入れない**。Rules に match が無く、クライアントは読み書きとも不可）
- AI へは送らない。ログ・エラー details は種別だけ（本文を出さない）
- 出力: `{ editSeq }`

### API-10c `designPin`（FEAT-008。デザインのプレビューに置くピンメモ。スタッフとお客様の両方が書く）

1 本の callable で `op` を分ける。入力は op ごとのキーだけ（未知のキーは `invalid-argument`。`side`・`by*`・`pinNo`・`editSeq` を送っても未知のキー）[FACT:code functions/src/design/pin.ts:51] [FACT:code functions/src/ai/shared/designPins.ts:91]

| op | 入力 | 出力 |
|---|---|---|
| `create` | `{ op, projectId, requestId（UUID v4）, revision, variant: 'minimal'｜'creative'｜'premium', pageKey（'top' か版のページ key）, device: 'pc'｜'tablet'｜'phone', x, y（整数の論理 px）, text }` | `{ pinId, pinNo, replayed }` |
| `edit` | `{ op, projectId, pinId, baseEditSeq, text }` | `{ editSeq }` |
| `resolve` | `{ op, projectId, pinId, resolved: boolean }` | `{ resolved, changed }` |
| `delete` | `{ op, projectId, pinId }` | `{ deleted: true }` |

- 認可: お客様（role client）は `assertProjectClient`（その案件のお客様本人）、それ以外は `assertDesignEditor`（admin、または所属を問わず担当の開発者。ユーザー決定 UD-9）。ピンの側 `side`（`afro`／`client`）は通った方でサーバーが決める（入力で選べない）[FACT:code functions/src/design/pin.ts:175] [FACT:code functions/src/design/pin.ts:176]
- 順序（すべて 1 TX）: 入力の形（DB を読まない）→ 案件・アカウントを読む → 認可 → アーカイブ → デザインの状態（`requested`・`approved` 以外は `failed-precondition{state}`）→ 版 → op [FACT:code functions/src/design/pin.ts:5] [FACT:code functions/src/design/pin.ts:180]
- text: 改行を `\n` に揃えて trim。空は `{field:'text', code:'empty'}`、500 文字（コードポイント）超は `too-long`、21 行以上は `too-many-lines`、制御文字・双方向制御・ゼロ幅は `invalid`（`saveDesignMemo` と同じ文字の集合）[FACT:code functions/src/ai/shared/designPins.ts:53]
- create: `revision` が要約の版と違えば `failed-precondition{version-changed}`。案が版の `offered` に無ければ `invalid-argument{field:'variant', code:'not_offered'}`、`pageKey` が版のページに無い（または 3 画面目以降）なら `{field:'pageKey', code:'not_in_version'}`。`screen`・`pageLabel` はサーバーが版から決める。座標は端末の幅（1280/820/390）未満・y は 20,000 以下 [FACT:code functions/src/design/pin.ts:186] [FACT:code functions/src/design/pin.ts:201] [FACT:code functions/src/design/pin.ts:209] [FACT:code functions/src/ai/shared/designPins.ts:17]
- edit / resolve / delete: ピンが自分の案件のパスに無い（他案件・存在しない・削除済み）なら `not-found`。前の版のピンは `failed-precondition{version-changed}`（前の版は読むだけ）。edit は `baseEditSeq` がピンの `editSeq` と違えば `aborted`（conflict）[FACT:code functions/src/design/pin.ts:237] [FACT:code functions/src/design/pin.ts:238] [FACT:code functions/src/design/pin.ts:242]
- 何も変わらない操作（同じ本文の edit・同じ値の resolve）は書かず、回数にも数えない（no-op）[FACT:code functions/src/design/pin.ts:243] [FACT:code functions/src/design/pin.ts:253]
- 上限: 1 版の有効なピン 200・作った累計 1,000 を超えると `resource-exhausted{pin-limit}`、案×端末×画面ごと 50 で `{pin-limit-key}`、1 人 30 回/分・1 案件 600 回/日で `{rate}`（何も書かない）[FACT:code functions/src/design/pin.ts:218] [FACT:code functions/src/design/pin.ts:219] [FACT:code functions/src/design/pin.ts:94]
- 書く場所（同じ TX）: `projects/{pid}/designPins/{pinId}`（ピン）・`designPinRevs/r{N}`（版ごとの集計）・`designPinEvents/{id}`（記録。本文・座標なし）・`designPinRate/current`（回数）。要約 `projects/{pid}.design`・版文書・承認の文書には書かない [FACT:code functions/src/design/pin.ts:6] [FACT:code functions/src/design/pin.ts:227]
- delete は Hard delete（ピンの文書を消す。本文・座標はどこにも残らない。復元手段なし）[FACT:code functions/src/design/pin.ts:262] [FACT:code functions/src/design/pin.ts:272]
- TX は最大 20 回まで再試行し、競合で尽きたら `aborted`（conflict）。想定外の失敗は `internal`（`could not save pin`）[FACT:code functions/src/design/pin.ts:28] [FACT:code functions/src/design/pin.ts:285] [FACT:code functions/src/design/pin.ts:291]
- AI へは送らない（AI の入力を組む処理は `designPins` を読まない。grep）。ログ `design.pin` は `op・status・projectId・uid・pinId・revision・side・errorCode・durationMs` だけ（本文・座標・pageKey を出さない）[FACT:code functions/src/design/pin.ts:278]
- 呼び出し元: `src/live/repositories.tsx` の `useDesignPinActions`（スタジオ・全画面プレビュー）[FACT:code src/live/repositories.tsx:1015]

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

- 対象: `projects/{pid}/aiDrafts/{sitemap|design|diagnosis}` の `generated`・`generatedAt` の 2 項目だけ（文書は消さない。要件定義書は対象外。診断は段階 8 で追加。保持日数は `AI_DIAGNOSIS_RETENTION_DAYS` [FACT:code functions/src/ai/purge.ts:24]）[FACT:code functions/src/ai/purge.ts:3] [FACT:code functions/src/ai/purge.ts:16]
- 条件: `generatedAt` から N 日。N は環境変数で、未設定なら消さずにエラーログ [FACT:code functions/src/ai/purge.ts:4]
- 1 回 100 件 × 10 ページまで・256MiB・300 秒・再試行 1 回 [FACT:code functions/src/ai/limits.ts:157]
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

### API-21 `transitionBuild`（制作の完了）

| action | 呼べる人 | 入力 | 主な拒否（`details.reason`） |
|---|---|---|---|
| `declare`・`updateUrl` | admin・担当の developer | `projectId, stagingUrl` | `design-not-approved`・`state` |
| `submit` | 同上 | `projectId` | `state` |
| `withdraw`・`reopen` | 同上 | `projectId, note` | reopen は品質が依頼中・完了なら `quality-started` |
| `approve` | その案件のお客様本人 | `projectId, revision, stagingUrl?` | 見た URL・版が今と違えば `aborted` |
| `proxyApprove` | admin だけ | 上に加えて `note` | 同上 |

[FACT:code functions/src/build/transition.ts:24] [FACT:code functions/src/build/transition.ts:105] [FACT:code functions/src/build/transition.ts:160]

- 書く場所: `projects/{pid}.build`・`approvals/build-r{N}-{action}`（承認後の URL 変更は `build-u{seq}`）。記録は `create` だけで、`prevHash`・`prevId`・`chainSeq` で前の記録とつなぐ [FACT:code functions/src/build/transition.ts:112] [FACT:code functions/src/build/transition.ts:172]
- 出力: `{ status, revision?, duplicate? }` [FACT:code functions/src/build/transition.ts:22]

### API-22〜API-24 品質チェック（FEAT-011）

| 関数 | 入力 | 書く場所 | 主な拒否 |
|---|---|---|---|
| `checkQuality` | `{ projectId, checklistVersion, ops: [{itemId, checked}] }`。側（アフロ／お客様）は役割からサーバーが決める | `projects/{pid}/quality/current`・案件 `quality.done`（初回は `quality.status: 'draft'` と版を固定）[FACT:code functions/src/quality/check.ts:99] [FACT:code functions/src/quality/check.ts:103] | `build-not-approved`・`completed`・お客様は依頼中以外 `not-requested`・`checklist-missing`・`checklist-mismatch` [FACT:code functions/src/quality/check.ts:71] [FACT:code functions/src/quality/check.ts:73] [FACT:code functions/src/quality/check.ts:74] |
| `setQualityNa` | `{ projectId, checklistVersion, itemIds, na, note? }`（対象外の付け外し）[INFERENCE]（入力名は `src/live/quality.ts:45` から） | 同上（項目の `na`）[FACT:code functions/src/quality/na.ts:95] | 同上 |
| `transitionQuality` | `{ projectId, action: submit｜withdraw｜complete｜proxyComplete, revision, editSeq?, checksHash?, note? }` [FACT:code functions/src/quality/transition.ts:29] | 案件 `quality`・`approvals/quality-r{N}-{action}`（完了は `approve`）。完了は同じ TX で `operation`（運用の開始）を書く [FACT:code functions/src/quality/transition.ts:173] [FACT:code functions/src/quality/transition.ts:178] | 全項目が両側済み（または対象外）でないと `incomplete`、`editSeq`・`checksHash` が今と違えば `aborted` [FACT:code functions/src/quality/transition.ts:158] |

- `complete` はお客様本人、`proxyComplete` は admin、`submit`・`withdraw` は admin・担当の developer [FACT:code functions/src/quality/transition.ts:87]

### API-25〜API-33 CMS（FEAT-013）

- 共通: 呼び出し者は `loadCaller`（メール確認済み・active・メール一致。developer は担当か、client は自分の案件か）[FACT:code functions/src/cms/callables.ts:51]。運用・改善の段階で archived でない案件だけ（`not-operation`）[FACT:code functions/src/cms/transition.ts:79]
- `saveCmsPage`: `{ projectId, pageId?, requestId, baseEditSeq, type?, title, slug, doc, seoTitle, seoDescription, coverAssetId?, newsCategory? }`。書く場所はメタ `cmsPages/{pageId}`・本文 `body/draft`・版 `versions/{6 桁}`（50 版を超えたら最古を削除）・`cmsSlugs`・承認待ちを外したとき `cmsEvents` と `operation.reviewCount` [FACT:code functions/src/cms/callables.ts:108] [FACT:code functions/src/cms/callables.ts:156] [FACT:code functions/src/cms/save.ts:76]
- `transitionCmsPage`: action は `requestReview`・`withdrawReview`・`approvePublish`・`reject`・`publish`・`schedule`・`cancelSchedule`・`unpublish`・`restore`・`delete`。代理は別の action ではなく `proxy: true`＋`note`（admin だけ）[FACT:code functions/src/cms/transition.ts:15] [FACT:code functions/src/cms/transition.ts:70]。公開・取り消しは TX の後に `publishJobs` を積んで worker へ渡す [FACT:code functions/src/cms/callables.ts:196]
- `finalizeCmsAsset`: `{ projectId, uploadId, alt?, page? }`。Storage `cms-uploads/{pid}/{自分の uid}/{uploadId}` を読み、WebP 1 枚 `cms/{pid}/assets/{assetId}/main.webp` に変換して `cmsAssets` を作り、原本を消す [FACT:code functions/src/cms/callables.ts:218] [FACT:code functions/src/cms/callables.ts:227] [FACT:code functions/src/cms/callables.ts:231]
- `deleteCmsAsset`: どのページも参照していないときだけ（`assetIds array-contains` を 1 件読む）。Storage の画像と `cmsAssets` を消す [FACT:code functions/src/cms/callables.ts:252] [FACT:code functions/src/cms/callables.ts:255]
- `setPublishTarget`: `{ projectId, mode: dryrun｜aws, aws?, baseUrl, excludedPaths?, layoutHtml? }`。`audience` は受け取らない。aws は `verifying` で保存し、疎通確認の job（`verify-{ms}`）を積む。レイアウトは `cms/{pid}/layout/{hash}.html` に置く [FACT:code functions/src/cms/callables.ts:269] [FACT:code functions/src/cms/callables.ts:282] [FACT:code functions/src/cms/callables.ts:293]
- `retryPublish`: `{ projectId, jobId }`。失敗した job を再開 [FACT:code functions/src/cms/callables.ts:302]
- `deliverCmsPublishTask`・`cmsTick`・`runCmsTickNow`: 公開先が無い／dryrun なら Storage `cms-dryrun/{pid}/{jobId}/…` へ書き、aws なら S3・CloudFront へ出す。`cmsTick` は予約の到来・再送・lease の回復を 100 件・50 件ずつ [FACT:code functions/src/cms/publish/dryrun.ts:26] [FACT:code functions/src/cms/callables.ts:443] [FACT:code functions/src/cms/callables.ts:444]
- 外部送信: AWS（S3・CloudFront・STS）。公開先の設定の詳細は FEAT-013 の設計書 `docs/features/FEAT-013-cms/design.md`

### API-34〜API-37 診断（FEAT-014）

- `requestDiagnosis`: `{ projectId, requestId(UUID v4) }` → `{ state: 'queued', requestId }`。前提: 運用・改善の段階（`not-operation`）・サイト URL あり（`no-site-url`）・実行中でない（`job-running`）・回の上限（`quota-cycle`）・AI ありのとき全体の月（`quota-global-month`）と費用（`quota-cost-month`）[FACT:code functions/src/diagnosis/plan.ts:85] [FACT:code functions/src/diagnosis/common.ts:51] [FACT:code functions/src/diagnosis/request.ts:113]。書く場所 `aiDrafts/diagnosis`（job・quota）・`aiUsage`・`aiDiagnosisUsage` [FACT:code functions/src/diagnosis/request.ts:116] [FACT:code functions/src/diagnosis/request.ts:119]
- `diagnoseSiteTask`: お客様サイトを取得して基本チェック → `AI_DIAGNOSIS_MODE` が off でなければ Claude → `diagnoses/d{回}-{何回目}`・`operation.diagnosis` を書く [FACT:code functions/src/diagnosis/task.ts:221] [FACT:code functions/src/diagnosis/task.ts:223]。`AI_DIAGNOSIS_MODE` の既定は off（基本チェックだけ）[FACT:code functions/src/ai/flags.ts:38] [FACT:code functions/src/ai/flags.ts:12]
- `shareDiagnosis`: `{ projectId, diagnosisId }` → `{ state: 'shared'｜'already' }`。お客様向けの写し `reports/{id}` を作る。AI の所見を写すのはモードが `on` のときだけ [FACT:code functions/src/diagnosis/share.ts:39] [FACT:code functions/src/diagnosis/share.ts:47]
- `createFollowUpProject`: `{ projectId, diagnosisId, findingIds }` → `{ followUpId, state }`。名前に反して**新しい案件は作らず**、`projects/{pid}/followUps/{id}` に社内の下書きを作る [FACT:code functions/src/diagnosis/share.ts:4] [FACT:code functions/src/diagnosis/share.ts:74] [OPEN Q-560]
- 外部送信: Anthropic API（サイトの本文の一部。名前は伏せる）、お客様サイト
- 設計メモにある `setSiteLaunchDate`（公開日の登録）は**実装されていない**（functions・src を grep して 0 件）。周期の起点は `operation.siteLaunchedAt` が無ければ `acceptedAt` [FACT:code functions/src/shared/diagnosis/due.ts:30] [OPEN Q-561]

---

## 4. 冪等性・競合

- AI の依頼は押下ごとの `requestId` を鍵に Cloud Tasks の task ID を作る（同じ押下の二重投入を防ぐ）[FACT:code functions/src/ai/index.ts:71]
- サイトマップ・デザインの保存は `baseEditSeq`・`expectRevision` で楽観ロック（違えば競合のエラー）[INFERENCE]（`conflict` の使用箇所から。詳細は FEAT-007・FEAT-008 の DSN）
- 段階 5〜8 の記録（`approvals` の build・quality、`cmsEvents`）は `create` だけ。同じ ID・同じ内容の 2 回目は成功＋WARN、内容が違えば `aborted` [FACT:code functions/src/quality/transition.ts:9]
- CMS のページ作成は `requestId` からページ ID を決める（応答が消えた再送で 2 ページできない）[FACT:code functions/src/cms/callables.ts:125]。診断の task ID は `diagnosis:{pid}:{requestId}` のハッシュ [FACT:code functions/src/diagnosis/index.ts:39]
- デザインのピンの create は `designPinEvents/c-{sha256(uid:requestId) の先頭 32 桁}` が冪等表を兼ねる。同じ requestId・同じ内容の再送は前の結果を `replayed: true` で返し（WARN ログ）、内容が違えば `already-exists{request-id}`。edit は `baseEditSeq`、resolve は目標の値（同じなら `changed: false`）、delete は 2 回目が `not-found` [FACT:code functions/src/design/pin.ts:187] [FACT:code functions/src/design/pin.ts:193] [FACT:code functions/src/design/pin.ts:279]
- 一覧の読み出しは件数を絞る（営業プレゼンの最近の run 5 件・掃除 20 件）[FACT:code functions/src/ai/shared/presentContract.ts:89] [FACT:code functions/src/ai/shared/presentContract.ts:90]

---

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-101 | IMPORTANT | App Check をいつ強制するか（architecture.md と同じ問い） | A: 外部のお客様を招待する前（推奨）／ B: 当面このまま | `functions/src/index.ts:45` |
| Q-111 | NON-BLOCKING | 関数の数が増えたが、`functions/package.json` の description と `scripts/firebase-projects.mjs` のコメントが「招待のアカウント作成だけ」のまま。直してよいか | A: 実装に合わせて直す（推奨）／ B: そのまま | `functions/package.json:4`・`scripts/firebase-projects.mjs:10` |
| Q-560 | NON-BLOCKING | `createFollowUpProject` は名前と違い案件を作らず社内の下書き（`followUps`）を作る。しかもその下書きを読む Rules・画面が無い（クライアントは読めない） | A: 名前・資料を「フォローアップの下書き」に合わせ、読む画面を作る（推奨）／ B: 本当に案件を作る機能にする | `functions/src/diagnosis/share.ts:4`・`firestore.rules` に `followUps` の match なし |
| Q-561 | IMPORTANT | 診断の周期の起点（サイト公開日 `siteLaunchedAt`）を登録する手段が無い。いまは常に納品検収日 `acceptedAt` が起点 | A: 起点は検収日のままでよいと決める／ B: `setSiteLaunchDate` を実装する（設計メモどおり）。推奨はユーザー判断 | `functions/src/shared/diagnosis/due.ts:30`・`LIVE_STAGES_5_8_DATA.md` §3.1 |
| Q-112 | NON-BLOCKING | エラーコード一覧を独立した資料（全機能共通）にするか | A: この資料の §1.1 を正とする（推奨）／ B: 別資料を作る | テンプレートの「エラーコード一覧」 |

## 変更履歴

| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 販売・引き継ぎ用の正式資料 | | |
| 2026-12-10 | 0.2.0 | §1・§2・§3・§4 に段階 5〜8 の 17 関数（API-21〜37）を追加。行番号を 09742db に更新 | live の段階 5〜8 のマージ | | |
| 2026-12-11 | 0.3.0 | §1.1・§1.2・§2・§3・§4 にデザインのピン `designPin`（API-10c）を追加。API-10b の認可をコードに合わせて修正（所属を問わない） | デザインのピン（feat/design-pins）。ユーザー決定 UD-9 | | |
