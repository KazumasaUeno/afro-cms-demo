---
doc_id: DOC-DSN-FEAT008
doc_type: detailed-design
title: デザイン 詳細設計書
features: [FEAT-008]
version: 0.2.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-09
updated: 2026-12-11
related: [DOC-REQ-FEAT008, DOC-UTS-FEAT008, DOC-DB-SYSTEM, DOC-API-SYSTEM, DOC-PERM-SYSTEM]
code: [functions/src/design/**, functions/src/ai/design*.ts, functions/src/ai/generateDesignCopy.ts, src/live/design.ts, src/live/designPins.ts, functions/src/ai/shared/designPins.ts, src/live/portalDesign.ts, src/live/pages/LiveDesign*.tsx, src/features/design/**, firestore.rules#design]
tests: [tests/functions/design-*.test.mjs, tests/functions/design-pins*.test.mjs, tests/rules/design-pins.test.mjs, tests/unit/*Pin*.test.mjs, tests/functions/ai-design-*.test.mjs, tests/rules/design.test.mjs, tests/unit/liveDesign.test.mjs, tests/unit/livePortalDesign.test.mjs]
prs: []
superseded_by: null
---
# デザイン 詳細設計書（FEAT-008）

## 1. 概要

| 項目 | 値 |
|---|---|
| 目的 | デザイン要件から 3 案の版を作り、お客様に 1 案を承認してもらう |
| 対象要件 | REQ-FEAT008-01〜11 ／ AC-FEAT008-01〜20（[requirements.md](requirements.md)） |
| 範囲 | 含む: 回答の保存・依頼・取り下げ・やり直し・承認・代理承認・AI 文言・全画面プレビュー ／ 含まない: 実サイトの構築 |
| 前提・依存 | FEAT-005・FEAT-007（承認済み版）・Anthropic API（AI 文言のみ） |

## 2. 画面とルート

| ルート | 役割 | 画面 | 根拠 |
|---|---|---|---|
| `/ai-studio/design` ・ `/ai-studio/design/requirements` | 管理者 | LiveDesignStudioPage・LiveDesignRequirementsPage | [FACT:code src/live/LiveApp.tsx:80-81] |
| `/dev/design` ・ `/dev/design/requirements` | 開発者 | 同上 | [FACT:code src/live/LiveApp.tsx:96-97] |
| `/portal/approvals#design` | お客様 | PortalApprovalPage の DesignApproval 区画 | [FACT:code src/live/pages/PortalApprovalPage.tsx:264-301] |
| `/design-preview` | 全役割（お客様は自分の案件だけ） | LiveDesignPreviewPage | [FACT:code src/live/LiveApp.tsx:102] [FACT:code src/live/portalDesign.ts:82-86] |

部品は `src/features/design/**`（DeviceFrameView 等。demo と共用）。お客様の区画は版文書だけを購読し、回答・作業中・AI 下書きを購読しない [FACT:code src/live/pages/PortalApprovalPage.tsx:259-262]。

### 2.1 案ごとのメモ（2026-12-11・未リリース）

- スタッフ（管理者・担当の開発者）: DesignStudioView の「表示中の案」の説明の下に、案ごとのメモ欄（`DesignMemoPanel`）。ラベル「メモ（お客様のポータルにも表示されます）」・複数行・n/2000・保存ボタン。承認済み（locked）でも隠さず、承認の後も書ける（ユーザー判断）。アーカイブ中は読むだけ。協力会社の開発者は**画面では**読むだけ（`LiveDesignStudioPage.tsx:291`）だが、サーバーは所属を問わず担当の開発者に書かせる（ユーザー決定 UD-9。既知の食い違い＝`docs/TODO.md`）
- お客様: DesignApprovalSection（live の PortalApprovalPage・demo の PortalApprovalsPage で共通）に「アフロからのメモ」。選んだ案があればその案、なければメモのある案すべて。空の案は出さない。React のテキスト＋`white-space: pre-wrap` だけ（HTML・Markdown・リンクにしない）
- live: 文書 `projects/{pid}/design/memo` を別フック `useLiveDesignMemo` で購読（`useLiveDesign` には入れない＝メモが読めなくても版の表示は消えない）。お客様は `designVersionToRead(summary) !== null` の間だけ購読し、permission-denied は「メモなし」。保存は callable `saveDesignMemo` のみ（直接書かない）。競合は入力を残して最新を見せる
- demo: `DesignState.memos?`（案ごと）・reducer `setDesignMemo`。`STATE_VERSION` は上げない（memos の無い保存データはメモなしとして読む）
- メモは PDF・プレゼン・LiveFrame・sanitize・AI の入力に入れない

### 2.2 ピンメモ（第 2 段階。2026-12-11・未リリース。`docs/design/PLAN_DESIGN_PINS.md`・`DESIGN_PINS_UX.md`）

- デザイン案のプレビューの上の点（x・y の論理 px）にメモを置く。案・ページ（トップ＋2 画面まで）・端末（pc／tablet／phone）ごと。**置いた端末のプレビューにだけ出る**
- 書ける人: スタッフ（admin・所属を問わず担当の開発者）と、その案件のお客様本人。デザインが**依頼中・承認済み**のときだけ（下書き中はスタッフは読むだけ、お客様には出さない）。アーカイブ中は全員読むだけ。誰でも誰のピンも編集・解決・削除できる（ユーザー決定）[FACT:code src/live/designPins.ts:36]
- 出す場所: スタッフはスタジオ（`LiveDesignStudioPage`）と全画面プレビュー、お客様は全画面プレビュー（`/design-preview`）だけ。ポータルは案内の 1 文に件数（未解決・新着）だけ [FACT:code src/live/pages/LiveDesignStudioPage.tsx:140] [FACT:code src/live/pages/LiveDesignPreviewPage.tsx:34] [FACT:code src/live/pages/PortalApprovalPage.tsx:295]
- 部品は `src/features/design/pins/**`（印 `PinMarker`・吹き出し `PinPopover`・一覧 `PinPanel`・層 `PinLayer`・削除の確認 `PinDeleteDialog`。文言は `pinText.ts` だけ）。demo と live で同じ型（Binding）を使い、demo は `useDemoPins`、live は `useLiveDesignPinBinding`（今の版を `revision ==` の onSnapshot 1 本・前の版は開いたときだけ読むだけで 1 回）[FACT:code src/features/design/pins/types.ts:3] [FACT:code src/live/repositories.tsx:984]
- 吹き出しは画面幅 600px 以上で印の横（プレビューの枠の中に置き、右端・下端で内側へ折り返す）、未満は下からのシート [FACT:code src/features/design/pins/PinPopover.tsx:171] [FACT:code src/features/design/pins/pinModel.ts:197]。**ユーザー決定 12-11: 吹き出しは CMS の画面の中であればプレビューの枠からはみ出してよい**（印の位置は中身の範囲に収める）。いまの実装は枠（`overflow: hidden`）の中に描くため、スマホ幅の枠の右端で切れることがある（`docs/TODO.md`）
- 本文は 500 文字・20 行まで、React のテキストとして出す（HTML にしない）。ピンは PDF・プレゼン・AI の入力に入れない

## 3. 処理フロー

```mermaid
sequenceDiagram
  actor D as 開発者/管理者
  actor C as お客様
  participant F as callable
  participant DB as Firestore
  D->>F: saveDesignAnswers(baseEditSeq, answers)
  F->>DB: design/requirements 置換・editSeq+1
  D->>F: submitDesign(expectRevision, baseAnswersSeq, copy)
  F->>DB: TX: designVersions/rN・approvals design-rN-submit・要約 requested
  C->>F: transitionDesign(approve, revision, contentHash, variant)
  F->>DB: TX: approvals design-rN-approve・要約 approved/selected
```

| ID | 手順 | 根拠 |
|---|---|---|
| DSN-FEAT008-01 | デザインの書き込みは画面から Firestore へ直接書かず、すべて callable | [FACT:code src/live/repositories.tsx:1015] |
| DSN-FEAT008-02 | 版は designDraftVariants（スタジオの下書きと同じ関数）で組み、深い allowlist で形を決めてハッシュを取る | [FACT:code functions/src/design/version.ts:25-38] |

## 4. API（callable）
定義の正は `docs/system/api.md`（DOC-API-SYSTEM）。

| ID | 名前 | 認証 | 入力 | 出力 | 主なエラー | 根拠 |
|---|---|---|---|---|---|---|
| DSN-FEAT008-10b | saveDesignMemo | admin・担当の開発者（所属を問わない。画面は協力会社に保存欄を出さない） | `{projectId, baseEditSeq, variant, text}` | `{editSeq}` | invalid-argument（text: too-long / invalid）・permission-denied・archived・aborted(conflict)。状態は問わない | [FACT:code functions/src/design/memo.ts:1-9] |
| DSN-FEAT008-10c | designPin | admin・担当の開発者（所属を問わない）・その案件のお客様本人。依頼中・承認済みだけ | op ごと: create `{projectId, requestId, revision, variant, pageKey, device, x, y, text}`／edit `{projectId, pinId, baseEditSeq, text}`／resolve `{projectId, pinId, resolved}`／delete `{projectId, pinId}` | create `{pinId, pinNo, replayed}`／edit `{editSeq}`／resolve `{resolved, changed}`／delete `{deleted}` | invalid-argument（text・variant not_offered・pageKey not_in_version ほか）・permission-denied・failed-precondition（state・version-changed・archived）・not-found・aborted(conflict)・resource-exhausted（pin-limit・pin-limit-key・rate）・already-exists（request-id） | [FACT:code functions/src/design/pin.ts:1-10] |
| DSN-FEAT008-10 | saveDesignAnswers | admin・担当 | `{projectId, baseEditSeq, answers}` | `{editSeq}` | invalid-argument・permission-denied・state・archived・aborted | [FACT:code functions/src/design/save.ts:2-9] |
| DSN-FEAT008-11 | submitDesign | admin・担当 | `{projectId, expectRevision, baseAnswersSeq, copy:'ai'/'rule'}` | `{revision, contentHash}` | req-not-approved・sitemap-not-approved・job-running・answers-missing(count)・ai-copy-stale・revision-limit・aborted | [FACT:code functions/src/design/submit.ts:2-12] |
| DSN-FEAT008-12 | transitionDesign | action 別（下表） | `{projectId, action, revision, contentHash?, variant?, note?}` | `{status, revision, duplicate?}` | state・conflict・sitemap-not-approved・sitemap-version-mismatch・not_offered | [FACT:code functions/src/design/transition.ts:2-14] |
| DSN-FEAT008-13 | requestDesignCopy | admin・担当（internal 時は admin＋許可リスト） | `{projectId, requestId, regenerate?, replaceCopy?, confirmReplace?}` | `{state, requestId}` | ai-disabled・design-req-incomplete・copy-exists・confirm-replace-required・unavailable | [FACT:code functions/src/ai/designRequest.ts:4-11] |
| DSN-FEAT008-14 | generateDesignCopyTask | Cloud Tasks | `{projectId, requestId}` | なし | 外へ投げない | [FACT:code functions/src/ai/designTask.ts:2-15] |

transitionDesign の action: withdraw・reopen は admin・担当、approve はお客様本人だけ、proxyApprove は admin だけ [FACT:code functions/src/design/transition.ts:116-120]。side・actorRole・proxy・approvedVia は入力で受けずサーバーが決める [FACT:code functions/src/design/transition.ts:5]。

## 5. 状態遷移

| 遷移 | action | 誰が | 要約に書くキー | 根拠 |
|---|---|---|---|---|
| none/draft → requested | submit | admin・担当 | status・revision・requestedAt・contentHash・sitemapRevision | [FACT:code functions/src/design/common.ts:75-81] |
| requested → draft | withdraw | admin・担当 | status | 同上 |
| approved → draft | reopen | admin・担当 | status | 同上 |
| requested → approved | approve / proxyApprove | お客様 / admin | status・approvedRevision・approvedAt・approvedBy・approvalId・selected・approvedVia | 同上 |

許可外のキーを書こうとすると実装の誤りとして例外 [FACT:code functions/src/design/common.ts:84-92]。記録 ID は `design-r{N}-{submit/withdraw/approve/proxyApprove/reopen}` [FACT:code functions/src/design/common.ts:42-43]。

## 6. DB アクセス
定義の正は `docs/system/database.md`（#projects・#design・#designVersions・#approvals・#aiDrafts）。

| ID | 操作 | 文書 | 備考 |
|---|---|---|---|
| DSN-FEAT008-40 | 置換 | `projects/{pid}/design/requirements` | answers・answerMeta（サーバーが決める）・editSeq・savedByName [FACT:code functions/src/design/save.ts:81-88] |
| DSN-FEAT008-41 | 書く | `projects/{pid}/design/internal` | AI 文言 aiCopy と前提 basis（worker だけ）[FACT:code functions/src/ai/designTask.ts:265-268] |
| DSN-FEAT008-41b | 書く | `projects/{pid}/design/memo`・`projects/{pid}/designMemoEvents/e{editSeq}-{ms}` | saveDesignMemo だけ。memo は `{schemaVersion, notes{案別}, editSeq, updatedAt}`（uid・名前なし＝お客様も get 可: 依頼中・承認済みの間だけ）。記録は追記のみ・本文なし・社内専用 [FACT:code functions/src/design/memo.ts:74-82] |
| DSN-FEAT008-41c | 書く（1 TX） | `projects/{pid}/designPins/{pinId}`・`designPinRevs/r{N}`・`designPinEvents/{id}`・`designPinRate/current` | designPin だけ。ピンは丸ごと set（uid・名前なし＝お客様も読む）、delete は Hard delete。記録は追記のみ・本文と座標なし・社内専用（Rules に match なし）。要約・版・承認の文書には書かない [FACT:code functions/src/design/pin.ts:227-230] [FACT:code functions/src/design/pin.ts:272-275] |
| DSN-FEAT008-42 | 作る（不変） | `projects/{pid}/designVersions/r{N}` | 3 案の ctx・meta・offered・contentHash [FACT:code functions/src/design/submit.ts:129] |
| DSN-FEAT008-43 | 作る（追記のみ） | `projects/{pid}/approvals/design-r{N}-*` | [FACT:code functions/src/design/submit.ts:130-134] |
| DSN-FEAT008-44 | 読む | `projects/{pid}/sitemapVersions/r{N}`・要件定義書の承認の写し | 依頼の前提の照合 [FACT:code functions/src/design/submit.ts:101-109] |

## 7. AI の流れ
requestDesignCopy（前提・同じ入力なら reused・確認・上限・job）→ Cloud Tasks → worker（実行権 execToken を取った配達だけ AI を呼ぶ・前提と依頼者の有効性を見直す・既知名を伏せる・1 回だけ呼ぶ・形を検査・fencing して書く）[FACT:code functions/src/ai/designTask.ts:5-15]。モデルは既定・effort low・max_tokens 6,000 [FACT:code functions/src/ai/generateDesignCopy.ts:20] [FACT:code functions/src/ai/limits.ts:65]。

## 8. 例外処理

| ID | 状況 | 動き | 表示 | 根拠 |
|---|---|---|---|---|
| DSN-FEAT008-30 | aborted | 競合として読み直す | 競合の文言 | [FACT:code src/live/design.ts:364] |
| DSN-FEAT008-31 | resource-exhausted | 上限 | 「AI の利用回数の上限に達しました…規則の文言で依頼してください」 | [FACT:code src/live/design.ts:366] |
| DSN-FEAT008-32 | failed-precondition | reason を利用者向け文言へ | 理由別の文言 | [FACT:code src/live/design.ts:368-371] |
| DSN-FEAT008-33 | 版の形が不正 | invalid-argument（field version） | 「内容を確認してください」 | [FACT:code functions/src/design/submit.ts:150-152] |

## 9. live と demo の違い
- live のお客様区画とプレビューは版文書だけから描き、demo の見本データ（sitemapFor・P1_PRESET）を通らない [FACT:code src/live/portalDesign.ts:9-12]。
- 版番号の表示（「第 N 版のデザイン案です」）は live だけ [FACT:code src/live/portalDesign.ts:49-50]。

## 10. 非機能

| 観点 | 値 | 根拠 |
|---|---|---|
| callable | asia-northeast1・Secret なし・AI のフラグに依存しない | [FACT:code functions/src/design/index.ts:2-4] |
| ログ | 種別だけ（DS-22） | [FACT:code functions/src/design/common.ts:4] |

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-353 | NON-BLOCKING | 代理承認の記録 ID の形の違い | requirements.md 参照 | [FACT:code functions/src/design/transition.ts:107] |
| Q-356 | NON-BLOCKING | firestore.rules のコメントは「段 0: 全拒否」のまま。デザインの記録は callable だけで書く設計がいまの正か（コメントの更新が要るか） | A: コメントだけ直す（推奨） | [FACT:code firestore.rules:329] |

## 変更履歴

| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
| 2026-12-11 | 0.2.0 | §2.2 ピンメモ、§4 DSN-FEAT008-10c、§6 DSN-FEAT008-41c を追加。メモの認可をコードに合わせた（UD-9） | デザインのピン（feat/design-pins） | | |
