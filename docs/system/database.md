---
doc_id: DOC-DB-SYSTEM
doc_type: db-design
title: アフロCMS DB 設計書（Firestore）・テーブル定義
features: [SYSTEM]
version: 0.1.0
status: draft
owner: data-backend-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-PERM-SYSTEM, DOC-ARCH-SYSTEM, DOC-FEAT-SYSTEM]
code: [firestore.rules, firestore.indexes.json, firebase.json, src/live/**, functions/src/**]
tests: [tests/rules/**, tests/functions/**, tests/unit/**]
prs: []
superseded_by: null
---
# アフロCMS — DB 設計書（Firestore）

| 項目 | 値 |
|---|---|
| 管理担当 | data-backend-architect |
| 最終更新 | 2026-12-09 |
| 基準コミット | `origin/main` 2093672（2026-12-09） |
| 対象 | live モード（Firebase）。demo モード（ブラウザの localStorage）は対象外 |

> **このファイルの役割**: いまのコードが Firestore に**何を・どこに・誰が書くか**の現状調査。仕様の確定ではない（`[FACT:code]` は「いまこう動く」まで）。
> **テーブル定義（DOC-TBL-SYSTEM）は、このファイルの「## テーブル定義」の節**として置く（別ファイルを作らない。参照は `DOC-DB-SYSTEM#テーブル定義`）。
> 権限（誰が読めて・書けるか）の正は [`permissions.md`](permissions.md)（DOC-PERM-SYSTEM）。ここでは「書く経路」だけを書く。
> 以前の設計メモ（`docs/design/BACKEND_FIREBASE.md`・`LIVE_*_DATA.md`・`AI_DRAFT_PURGE.md`・`DATA_RETENTION_DRAFT.md`）は意図の参考。**コードと違う所はコードを正とし、「設計メモとの違い」の節に書く。**

---

## 0. 全体像

### 0.1 使っている保存先

| 保存先 | 使い方 | 根拠 |
|---|---|---|
| Cloud Firestore（既定のデータベース） | すべての業務データ | Rules と Index の設定 [FACT:code firebase.json:2] |
| Firebase Authentication | ログイン（メールとパスワード）。役割は持たせない（下の 0.3） | [FACT:code functions/src/index.ts:165] |
| Cloud Storage | **使っていない**。`storage.rules` は無く、`firebase.json` に storage の設定も無い。`firebase/storage`・`firebase-admin/storage` の import も 0 件（`src/services/storage.ts` は demo の localStorage） | [FACT:code firebase.json:1] [FACT:code src/services/storage.ts:8] |
| ブラウザの sessionStorage | ログイン状態だけ（タブを閉じると消える） | [FACT:code src/live/firebase.ts:31] |

### 0.2 書く経路は 2 種類

| 経路 | 内容 | 境界 |
|---|---|---|
| **クライアント（Rules）** | 画面が Firebase SDK で直接書く。値の形・遷移・本人であることは `firestore.rules` が検査する | 明示的に許していないパスはすべて拒否 [FACT:code firestore.rules:9] |
| **サーバー（Admin SDK）** | Cloud Functions（callable・Cloud Tasks の worker・スケジュール・トリガー）が書く。Rules を通らないので、関数の中で役割と前提を検査する | callable の一覧と役割の検査は [`permissions.md`](permissions.md) §4 |

### 0.3 役割の持ち方

- 役割（`admin` / `developer` / `client`）は **`accounts/{uid}.role`** に持つ。Auth のカスタムクレームは使っていない（`setCustomUserClaims` の呼び出しは src・functions で 0 件。grep 確認）[FACT:code firestore.rules:20]
- Rules もサーバーも、毎回 `accounts/{uid}` を読み「`status == 'active'` かつ `accounts.email == トークンのメール` かつ メール確認済み」のときだけ役割を認める [FACT:code firestore.rules:18] [FACT:code functions/src/ai/authz.ts:25]

### 0.4 コレクションの木

```mermaid
erDiagram
  accounts ||--o| invites : "招待を受け取って作る（invites.claimedBy）"
  accounts }o--o| projects : "client は accounts.projectId で 1 案件 / developer は projects.memberUids"
  siteKeys ||--|| projects : "siteKeys.projectId（URL の重複防止）"
  projects ||--|| requirements_current : "requirements/current"
  projects ||--o{ approvals : "approvals/{kind}-r{rev}-{action}（追記のみ）"
  projects ||--o{ tasks : "tasks/{自動ID}"
  projects ||--o{ messages : "messages/{seq 6桁}"
  projects ||--o| schedule_current : "schedule/current"
  projects ||--o| schedule_internal : "schedule/internal"
  projects ||--o| sitemap_internal : "sitemap/internal"
  projects ||--o{ sitemapVersions : "sitemapVersions/r{N}（不変）"
  projects ||--o| design_requirements : "design/requirements"
  projects ||--o| design_internal : "design/internal"
  projects ||--o{ designVersions : "designVersions/r{N}（不変）"
  projects ||--o{ aiDrafts : "aiDrafts/{requirements|sitemap|design}"
  presentRuns ||--o{ presentParts : "Before の HTML"
  presentRuns ||--o{ presentVariants : "3 案"
  presentRuns ||--o{ presentBlobs : "スクリーンショット等の塊"
  presentRuns ||--o{ presentReservations : "費用の予約"
  aiUsage {
    string yyyymm PK
  }
  presentUsage {
    string yyyymm PK
  }
  aiPurgeState {
    string cursor PK
  }
```

`requirements_current` などの下線は、図の都合でパスの `/` を置き換えたもの。実際のパスは `projects/{pid}/requirements/current`。

### 0.5 コレクション一覧

| パス | 目的 | 機能 | 書く経路 | 文書 ID |
|---|---|---|---|---|
| `accounts/{uid}` | 利用者の役割・状態・表示名 | FEAT-001・002 | 作成: クライアント（招待の受け取り）／更新: クライアント（admin） | Auth の uid |
| `invites/{email}` | 招待 | FEAT-002 | 作成・取り消し: クライアント（admin）／受け取り: クライアント（本人）／`provisionedUid`: サーバー | 小文字のメール |
| `siteKeys/{key}` | サイト URL の重複防止 | FEAT-003 | クライアント（案件作成と同じ書き込み） | サイトのホスト名 |
| `projects/{pid}` | 案件と、各段階の要約 | FEAT-003 ほか | クライアント（Rules）＋サーバー（sitemap・design の要約） | 自動 ID |
| `projects/{pid}/requirements/current` | ヒアリング回答と要件定義書 | FEAT-005 | クライアント | 固定 `current` |
| `projects/{pid}/approvals/{aid}` | 承認・依頼・取り下げの証跡（追記のみ） | FEAT-005〜008・010 | クライアント（Rules）＋サーバー（sitemap の submit・design 全部） | `{kind}-r{rev}-{action}` |
| `projects/{pid}/tasks/{tid}` | 構築タスク | FEAT-003 | クライアント | 自動 ID |
| `projects/{pid}/messages/{mid}` | 相談のメッセージ（追記のみ） | FEAT-009 | クライアント | seq の 6 桁ゼロ埋め |
| `projects/{pid}/schedule/{current\|internal}` | 予定日と WBS | FEAT-006 | クライアント | 固定 |
| `projects/{pid}/sitemap/internal` | 作業中のサイトマップ | FEAT-007 | サーバーだけ | 固定 |
| `projects/{pid}/sitemapVersions/r{N}` | お客様に出したサイトマップの版（不変） | FEAT-007 | サーバーだけ | `r` + 版番号 |
| `projects/{pid}/design/{requirements\|internal}` | デザイン要件定義・AI 文言 | FEAT-008 | サーバーだけ | 固定 |
| `projects/{pid}/designVersions/r{N}` | お客様に出したデザインの版（不変） | FEAT-008 | サーバーだけ | `r` + 版番号 |
| `projects/{pid}/aiDrafts/{did}` | AI 下書きのジョブと生成結果 | FEAT-005・007・008 | サーバーだけ | `requirements` / `sitemap` / `design` |
| `aiUsage/{yyyymm}` | AI の月次使用量と上限のカウンタ | FEAT-005・007・008 | サーバーだけ | 日本時間の年月 |
| `aiPurgeState/cursor` | AI 生出力の期限削除の走査位置 | FEAT-007・008 | サーバーだけ | 固定 |
| `presentRuns/{runId}` と子 4 種 | ライブ営業プレゼンの 1 回分 | FEAT-004 | サーバーだけ | 画面が決める requestId 由来 [INFERENCE] |
| `presentUsage/{yyyymm}` | ライブ営業プレゼンの月次の回数・費用 | FEAT-004 | サーバーだけ | 日本時間の年月 |

- `aiPurgeState` は Rules に match が無い＝クライアントは読み書きできない [FACT:code functions/src/ai/purge.ts:106]
- 削除: Rules はすべてのコレクションで `delete` を許していない（`accounts`・`invites`・`projects`・各子コレクション）[FACT:code firestore.rules:161] [FACT:code firestore.rules:471]。削除はサーバー（ライブ営業プレゼン）と Console の運用だけ（§5）

---

## 1. DATA PATTERNS（保存の型）

### 1.1 Source of Truth と複製

| 対象 | Source of Truth | 複製先 | 複製の分類 | 同期方法 |
|---|---|---|---|---|
| 役割・有効／無効 | `accounts/{uid}` | 画面のセッション（`LiveAccount`） | 表示用キャッシュ | `onSnapshot` で購読 [FACT:code src/live/auth.tsx:107] |
| 承認者の名前・メール | `accounts/{uid}.name`・トークンのメール | `approvals.actorName`・`actorEmail` | **証跡の写し（意図した複製）**。後で名前が変わっても記録は変えない | 書き込み時に Rules が一致を検査 [FACT:code firestore.rules:564] |
| 承認時の回答・要件定義書 | `requirements/current` | `approvals.answers`・`proposal` | 証跡の写し | 同じ書き込みで等式を検査 [FACT:code firestore.rules:584] |
| 相談の最後の 1 件 | `messages` | `projects.consult` | 一覧表示用の要約 | 同じトランザクションで両方を書く（片方だけは Rules が拒否）[FACT:code firestore.rules:435] [FACT:code firestore.rules:450] |
| スケジュールの状態 | `projects.schedule`（要約が状態の正） | — | — | [FACT:code src/live/schedule.ts:18] |
| サイトマップの状態 | `projects.sitemap` | — | — | [FACT:code src/live/sitemap.ts:14] |
| デザインの状態 | `projects.design` | — | — | [FACT:code src/live/design.ts:20] |
| お客様に出した版の中身 | `sitemapVersions/r{N}`・`designVersions/r{N}`（不変） | 要約の `contentHash` | 照合用ハッシュ | 承認時に一致を検査 [FACT:code firestore.rules:857] |
| 案件の段階・進捗率・次の作業 | **保存しない**（要約の状態から画面で導く） | — | 派生値 | `toProject` [FACT:code src/live/model.ts:166] |
| 公開予定日（一覧） | `projects.schedule.releaseDate`（依頼済み）→ 無ければ `projects.launchDate` | — | 派生値 | [FACT:code src/live/model.ts:173] |

**段階と進捗率の導き方**（保存しない。[FACT:code src/live/model.ts:121] 〜 [FACT:code src/live/model.ts:172]）:

| 条件（上から順に判定） | 段階 | 進捗率 |
|---|---|---|
| 要件定義書が承認前（draft / analyzed） | hearing / requirements | 5% / 15% |
| 要件定義書は承認済み・スケジュールが未承認 | schedule | 21〜23% |
| スケジュール承認済み・サイトマップ未承認かつデザインの要約なし | build | 25〜30% |
| それ以降 | build（デザイン） | 38〜52% |

### 1.2 このアプリの決まり

| 決まり | 内容 | 根拠 |
|---|---|---|
| 版番号 | 文書に `schemaVersion: 1` を持たせる（Rules が値を検査） | [FACT:code firestore.rules:208] |
| 更新の印 | クライアントの更新は `updatedAt == サーバー時刻` かつ `updatedBy == 自分` を必須 | `stamped()` [FACT:code firestore.rules:43] |
| 日時 | Firestore の Timestamp（サーバー時刻）。予定日・WBS は `YYYY-MM-DD` の文字列（2000〜2099 年） | [FACT:code firestore.rules:637] |
| 承認記録の ID | `{kind}-r{rev}-{action}`（例 `requirements-r1-approve`）。ID が冪等キーで、同じ ID の 2 回目は拒否（create だけ許可） | [FACT:code firestore.rules:49] [FACT:code firestore.rules:499] |
| 追記のみ | `approvals`・`messages` は admin を含めて更新・削除できない | [FACT:code firestore.rules:499] [FACT:code firestore.rules:559] |
| 版文書は不変 | `sitemapVersions`・`designVersions` はサーバーが `create` するだけ | [FACT:code functions/src/sitemap/submit.ts:86] [FACT:code functions/src/design/submit.ts:129] |
| 楽観ロック | `schedule`・`sitemap/internal`・`design/requirements` は `editSeq` を保存ごとに +1。基にした値と違えば失敗 | [FACT:code firestore.rules:737] [FACT:code functions/src/sitemap/edits.ts:99] |
| 案件の分離キー | 案件の下の文書は親の `memberUids`（開発者）・`accounts.projectId`（お客様）で読める範囲が決まる | [FACT:code firestore.rules:32] [FACT:code firestore.rules:35] |
| 入力の上限 | 回答の文字数・選択肢は `src/` の定数から Rules を生成（手で編集しない区間） | [FACT:code firestore.rules:69] |

---

## 2. QUERY PATTERNS（読み方の型）

| 用途 | クエリの形 | 絞り込み | 並び順 | 上限 | 根拠 |
|---|---|---|---|---|---|
| 案件一覧（admin） | `projects` | なし | `updatedAt` 降順 | 500 | [FACT:code src/live/repositories.tsx:104] |
| 案件一覧（開発者） | `projects` | `memberUids array-contains 自分` | `updatedAt` 降順 | 500 | 同上 |
| 案件（お客様） | `projects/{自分の projectId}` を 1 件 get | — | — | 1 | [FACT:code src/live/repositories.tsx:99] |
| タスク | `projects/{pid}/tasks` | — | `createdAt` 降順 | 300 | [FACT:code src/live/repositories.tsx:170] |
| 相談 | `projects/{pid}/messages` | — | `seq` 昇順・新しい方から N 件 | 画面の指定 | [FACT:code src/live/repositories.tsx:215] |
| 承認の履歴 | `projects/{pid}/approvals` | — | `at` 降順 | 500 | [FACT:code src/live/repositories.tsx:1361] |
| ユーザー一覧（admin） | `accounts` | `role ==` | なし | 500 | [FACT:code src/live/repositories.tsx:1526] |
| 招待中の一覧（admin） | `invites` | `role ==` かつ `status == 'invited'` | なし | 500 | [FACT:code src/live/repositories.tsx:1528] |
| 最近のライブ提案 | `presentRuns` | `by == 自分` | `createdAt` 降順 | 5 | [FACT:code src/features/present/live/presentApi.ts:118] |
| 期限切れのライブ提案（掃除） | `presentRuns` | `expireAt < 今` | — | 20 | [FACT:code functions/src/present/request.ts:97] |
| AI 生出力の期限削除 | `collectionGroup('aiDrafts')` | — | `generatedAt` 昇順 | ページ単位 | [FACT:code functions/src/ai/purge.ts:186] |
| 案件のお客様の名前（AI 送信前のマスク用） | `accounts` | `projectId ==` かつ `role == 'client'` | — | 定数 | [FACT:code functions/src/ai/knownNames.ts:56] |

**必ず付ける条件**: 開発者が `projects` を一覧するときは `memberUids array-contains 自分` が必須（Rules はフィルタではないので、付けないと一覧全体が拒否される）[FACT:code firestore.rules:464]。開発者が `accounts` を一覧するときは `role == 'client'` と `projectId ==` の両方が必須 [FACT:code firestore.rules:146]。

- 一覧の上限 500 件を超えた古い案件は画面に出ない（ページ送りは無い）[FACT:code src/live/repositories.tsx:102]

---

## 3. INDEX PATTERNS

`firestore.indexes.json` の内容 [FACT:code firestore.indexes.json:1]:

| Index | 対応するクエリ | 使っているか |
|---|---|---|
| `projects`: `archived` 昇順 ＋ `updatedAt` 降順 | `where('archived', …)` ＋ `orderBy('updatedAt')` | **使っている箇所が見つからない**（src・functions を grep。`where('archived'` は 0 件）[INFERENCE] |
| `projects`: `memberUids` CONTAINS ＋ `updatedAt` 降順 | 開発者の案件一覧 | 使っている [FACT:code src/live/repositories.tsx:104] |
| `accounts`: `role` 昇順 ＋ `activatedAt` 降順 | `where('role')` ＋ `orderBy('activatedAt')` | **使っている箇所が見つからない**（ユーザー一覧は `orderBy` なし）[INFERENCE] |
| `invites`: `status` 昇順 ＋ `createdAt` 降順 | `where('status')` ＋ `orderBy('createdAt')` | **使っている箇所が見つからない**（招待一覧は等号 2 つだけ）[INFERENCE] |
| `presentRuns`: `by` 昇順 ＋ `createdAt` 降順 | 最近のライブ提案 | 使っている [FACT:code functions/src/present/request.ts:102] |
| fieldOverride `approvals.at`（collection group 降順を含む） | 管理者の横断一覧 `collectionGroup('approvals')` | Rules には横断一覧の許可がある [FACT:code firestore.rules:998] が、**src にそのクエリは見つからない** [INFERENCE] |
| fieldOverride `aiDrafts.generatedAt`（collection group 昇順） | AI 生出力の期限削除 | 使っている [FACT:code functions/src/ai/purge.ts:186] |

- 使われていない Index の扱いは未決 [OPEN Q-151]
- TTL ポリシー（`expireAt`）は `firestore.indexes.json` ではなく Console / gcloud で設定する。対象は `presentRuns`・`presentParts`・`presentVariants`・`presentBlobs`・`presentReservations` の 5 つ [FACT:code functions/src/ai/shared/presentContract.ts:106]。本番で ACTIVE かは未確認（gcloud で確かめる必要がある）

---

## 4. API PATTERNS

| 項目 | このアプリの決まり |
|---|---|
| エンドポイント命名 | Firebase の callable（動詞＋名詞。例 `submitSitemap`・`transitionDesign`）。リージョンは `asia-northeast1` [FACT:code functions/src/index.ts:39] |
| 認証・認可の位置 | クライアントの直接書き込みは Rules、callable は関数の中（`resolveCaller` が Rules の `roleOf` と同じ判定）[FACT:code functions/src/ai/authz.ts:25]。一覧は `permissions.md` §4 |
| エラー形式 | `HttpsError`（`permission-denied`・`failed-precondition`・`aborted` など）。文言は固定で入力値を入れない [FACT:code functions/src/ai/authz.ts:8] |
| Pagination | なし（上限件数で打ち切り。§2） |
| Idempotency | 承認記録の文書 ID を冪等キーにする（同じ ID の 2 回目は拒否、サーバーは同じ内容なら `duplicate: true` で成功を返す）[FACT:code functions/src/design/transition.ts:13] |
| Rate Limit | AI は `aiUsage` の日・月・利用者ごとのカウンタ [FACT:code functions/src/ai/quota.ts:4]。相談は 2 秒に 1 件まで [FACT:code firestore.rules:444] |
| 同時実行の上限 | 関数のインスタンスは最大 2（既定）[FACT:code functions/src/index.ts:57] |
| バージョニング | 文書の `schemaVersion`、要件定義書の提案は `version` を持たない＝v1・2・3 を Rules が分けて検査 [FACT:code firestore.rules:993] |

詳しい入出力は API 仕様書（`docs/system/api.md`）を正とする。

## 5. 非同期処理・保持と削除

### 5.1 非同期処理

| 処理 | 駆動 | Retry | 失敗時 |
|---|---|---|---|
| AI 下書き（要件定義書・サイトマップ・デザイン文言） | callable が Cloud Tasks に積み、worker が書く | worker は 1 回だけ（`maxAttempts: 1`）[FACT:code functions/src/ai/index.ts:87] | `aiDrafts.state = 'failed'`・`lastError` を残す [FACT:code functions/src/ai/task.ts:237] |
| ライブ営業プレゼン | callable ＋ `presentRunTask`（Cloud Tasks） | — | — |
| 招待の取り消しで Auth アカウントを消す | `invites` の更新トリガー `onInviteRevoked` | 再試行あり（`retry: true`）[FACT:code functions/src/index.ts:216] | ログに残る |
| AI 生出力の期限削除 | スケジュール（毎日 03:30 JST）`purgeAiDraftOutputs` | Scheduler の再試行 1 回 [FACT:code functions/src/ai/index.ts:206] | ERROR ログ |

### 5.2 保持と削除（いまの動き）

| データ | 消えるか | 仕組み | 根拠 |
|---|---|---|---|
| `aiDrafts/sitemap`・`aiDrafts/design` の `generated`・`generatedAt` | `generatedAt` から N 日で**その 2 項目だけ**消す（文書は残し `purgedAt` を足す） | `purgeAiDraftOutputs`。N は環境変数 `AI_SITEMAP_RETENTION_DAYS`・`AI_DESIGN_RETENTION_DAYS`（1〜400。**コードに既定値なし**。未設定ならその対象は消さず ERROR）[OPEN Q-160] | [FACT:code functions/src/ai/purge.ts:3] [FACT:code functions/src/ai/purge.ts:21] [FACT:code functions/src/ai/purge.ts:59] |
| `aiDrafts/requirements` | **消さない**（削除ジョブの対象外。`generatedAt` も書かない） | — | [FACT:code functions/src/ai/purge.ts:16] [FACT:code functions/src/ai/task.ts:211] [OPEN Q-156] |
| `presentRuns` と子 4 種 | 期限（`expireAt` = 作成から `PRESENT_RUN_TTL_HOURS` 時間。1〜72）で消える。開始時の掃除と TTL ポリシー、作った管理者の削除操作の 3 つ | 掃除 [FACT:code functions/src/present/request.ts:97]・削除 callable（子ごと `recursiveDelete`）[FACT:code functions/src/present/delete.ts:21]・期限 [FACT:code functions/src/present/request.ts:182] |
| `presentUsage`・`aiUsage` | 消さない | — | 削除の処理が見つからない（grep）[INFERENCE] |
| `accounts`・`invites`・`projects` と子・`approvals`・`messages` | **アプリからは消せない**（Rules がすべて `delete: if false`）。無効化（`status: 'disabled'`）・取り消し（`revoked`）・アーカイブ（`archived: true`）で止める | Console の運用手順だけ | [FACT:code firestore.rules:161] [FACT:code firestore.rules:203] [FACT:code firestore.rules:471] |
| Auth アカウント | 招待の取り消し時、関数が作ったもので未受け取りなら消す | `onInviteRevoked` | [FACT:code functions/src/index.ts:216] |

- 保存期間の方針は `docs/design/DATA_RETENTION_DRAFT.md` が**たたき台（未決定・法務確認待ち）**のまま [OPEN Q-150]
- アカウントを Console で消しても、案件の `memberUids`・証跡の `actorUid` に uid が残る [INFERENCE]（`memberUids` を自動で掃除する処理は見つからない）

## 6. MIGRATION LESSONS

| 日付 | 変更内容 | 学んだこと |
|---|---|---|
| — | 現状調査では移行の記録を確認していない | 要件定義書の提案は v1・v2・v3 の 3 つの形を**バックフィルせずに**そのまま受け付ける方式 [FACT:code firestore.rules:991]。形を変えるときは同じ方式を使える [INFERENCE] |

## 7. 実測値

| 指標 | 値 | 計測日 | 条件 |
|---|---|---|---|
| 主要画面の Read 数 | 未計測 | — | — |
| 主要操作の Write 数 | 未計測 | — | — |
| Rules の 1 リクエストの式の数（上限 1,000） | 設計メモに計測記録あり（`LIVE_SCHEDULE_WBS_DATA.md` §12.1、`LIVE_SITEMAP_DATA.md` §12.1、`LIVE_DESIGN_DATA.md` §4.1） | 2026-11-27〜29 | エミュレータ。本書では再計測していない |
| 月間コスト | 未計測（試算は `docs/design/AI_COST_ESTIMATE_2026-12.md`） | — | — |

---

## テーブル定義

> **DOC-TBL-SYSTEM（テーブル定義書）はこの節。** Firestore なので「テーブル」＝コレクション、「列」＝フィールド。子コレクションは `親/子`、マップの中は `親.子` で書く。
> 「NULL」は **NO = 必ずある／YES = 無いことがある（キー自体が無い）**。「制約」には**書く経路**（クライアント＝Rules を通る／サーバー＝Admin SDK）を入れる。
> 【個人情報】の印は個人情報、またはそれが入りうる項目。
> 根拠は各コレクションの見出しに付けた行（Rules のキー一覧・書き込みのコード）。

### accounts/{uid}

根拠: 作成のキー一覧 [FACT:code firestore.rules:134] [FACT:code firestore.rules:135]・作成のコード [FACT:code src/live/auth.tsx:68]・更新できる項目 [FACT:code firestore.rules:152]

| テーブル | 列 | 型 | NULL | 既定 | 制約 | インデックス | 説明 |
|---|---|---|---|---|---|---|---|
| accounts | (id) | string | NO | Auth の uid | PK。クライアント（招待の受け取りで本人が作る） | PK | 利用者 |
| accounts | schemaVersion | int | NO | 1 | == 1 | | 文書の版 |
| accounts | role | string | NO | 招待の値 | `admin`/`developer`/`client`。作成後は変えられない | 複合（role＋activatedAt） | 役割。権限判定の正 |
| accounts | status | string | NO | `active` | `active`/`disabled`。admin が変える | | 有効／無効 |
| accounts | email | string | NO | トークンのメール | == トークンのメール（毎回照合） | | 【個人情報】メール |
| accounts | name | string | NO | 招待の値 | 1〜40 字。admin が変える | | 【個人情報】氏名（証跡に写る） |
| accounts | company | string | YES | 招待の値 | client のみ・1〜80 字 | | 【個人情報】会社名 |
| accounts | projectId | string | YES | 招待の値 | client のみ。作成後は変えられない | | お客様の担当案件（1 件だけ） |
| accounts | affiliation | string | YES | 招待の値 | developer のみ。`internal`/`partner` | | 所属（社内／協力会社） |
| accounts | partnerCompany | string | YES | 招待の値 | affiliation=partner のとき必須・1〜80 字 | | 【個人情報】協力会社名 |
| accounts | devRole | string | YES | 招待の値 | developer のみ・1〜40 字。admin が変える | | 開発の役割名 |
| accounts | activatedAt | timestamp | NO | サーバー時刻 | 作成時 | 複合（role＋activatedAt） | 有効化日時 |
| accounts | disabledAt | timestamp | YES | | 無効化の時刻（有効へ戻しても残る） | | 無効化日時 |
| accounts | updatedAt | timestamp | NO | サーバー時刻 | stamped | | 更新日時 |
| accounts | updatedBy | string | NO | 本人／admin の uid | stamped | | 更新者 uid |

### invites/{email}

根拠: [FACT:code firestore.rules:165] 〜 [FACT:code firestore.rules:202]・`provisionedUid` [FACT:code functions/src/index.ts:154]

| テーブル | 列 | 型 | NULL | 既定 | 制約 | インデックス | 説明 |
|---|---|---|---|---|---|---|---|
| invites | (id) | string | NO | 小文字のメール | PK。254 字以内。クライアント（admin）が作る | PK | 【個人情報】招待先のメール |
| invites | schemaVersion | int | NO | 1 | == 1 | | |
| invites | role | string | NO | | `developer`/`client`（`admin` はアプリから招待できない） | | 招待する役割 |
| invites | status | string | NO | `invited` | `invited`→`claimed`（本人）／`invited`→`revoked`（admin） | 複合（status＋createdAt） | 状態 |
| invites | name | string | NO | | 1〜40 字 | | 【個人情報】氏名 |
| invites | company | string | YES | | client のとき必須・1〜80 字 | | 【個人情報】会社名 |
| invites | projectId | string | YES | | client のとき必須。存在する案件だけ | | 担当案件 |
| invites | affiliation | string | YES | | developer のとき必須 | | 所属 |
| invites | partnerCompany | string | YES | | partner のとき必須 | | 【個人情報】協力会社名 |
| invites | devRole | string | YES | | developer のみ・1〜40 字 | | 開発の役割名 |
| invites | createdAt | timestamp | NO | サーバー時刻 | | 複合（status＋createdAt） | 招待日時 |
| invites | createdBy | string | NO | admin の uid | | | 招待した人 |
| invites | provisionedUid | string | YES | | **サーバーだけ**（`provisionInvitee`）。クライアントは書けない | | この招待のために作った Auth の uid |
| invites | claimedBy | string | YES | | 受け取り時・本人の uid | | 受け取った人 |
| invites | claimedAt | timestamp | YES | | 受け取り時 | | 受け取り日時 |
| invites | revokedAt | timestamp | YES | | 取り消し時 | | 取り消し日時 |

### siteKeys/{key}

根拠: [FACT:code firestore.rules:1044] 〜 [FACT:code firestore.rules:1054]

| テーブル | 列 | 型 | NULL | 既定 | 制約 | インデックス | 説明 |
|---|---|---|---|---|---|---|---|
| siteKeys | (id) | string | NO | サイトのホスト名 | PK。クライアント（案件作成と同じ書き込み）。更新・削除不可 | PK | URL の重複防止の鍵 |
| siteKeys | projectId | string | NO | | 同じ書き込みで作る新しい案件だけ | | 案件 ID |
| siteKeys | createdAt | timestamp | NO | サーバー時刻 | | | |

### projects/{pid}

根拠: キー一覧 [FACT:code firestore.rules:209] [FACT:code firestore.rules:216]・作成のコード [FACT:code src/live/repositories.tsx:1238]・読み取りの型 [FACT:code src/live/model.ts:39]

| テーブル | 列 | 型 | NULL | 既定 | 制約 | インデックス | 説明 |
|---|---|---|---|---|---|---|---|
| projects | (id) | string | NO | 自動 ID | PK。クライアント（admin・開発者）が作る | PK | 案件 |
| projects | schemaVersion | int | NO | 1 | == 1 | | |
| projects | clientName | string | NO | | trim 後 1〜40 字 | | お客様の会社名 |
| projects | siteName | string | NO | | trim 後 1〜40 字 | | サイト名 |
| projects | siteUrl | string | NO | | http(s) の URL・200 字。作成後は変えない | | サイト URL |
| projects | siteUrlKey | string | NO | | 1〜253 字。作成後は変えない | | `siteKeys` の ID |
| projects | industry | string | NO | | trim 後 1〜20 字 | | 業種 |
| projects | accent | string | NO | | 決まった 8 色のどれか | | 表示色 |
| projects | launchDate | timestamp | YES | | | | 公開予定日（基本情報） |
| projects | ownerUid | string | NO | 作成者 | == 作成者 | | 作成者 uid |
| projects | memberUids | array<string> | NO | | 最大 20。開発者が作ると `[自分]`。admin が変える | 複合（memberUids＋updatedAt） | 担当の開発者 |
| projects | requirements.status | string | NO | `draft` | `draft`/`analyzed`/`approved`。遷移は Rules が固定 | | 要件定義書の状態 |
| projects | requirements.revision | int | NO | 0 | 確認依頼ごとに +1 | | 要件定義書の版 |
| projects | requirements.analyzedAt | timestamp | YES | | 確認依頼時 | | |
| projects | requirements.approvedAt | timestamp | YES | | 承認時 | | |
| projects | requirements.approvedBy | string | YES | | 承認した人の uid（代理なら admin） | | |
| projects | requirements.approvalId | string | YES | | `requirements-r{rev}-approve` | | 承認記録の ID |
| projects | requirements.approvedVia | string | YES | | `proxy`（代理承認のときだけ） | | |
| projects | archived | bool | NO | false | admin・担当の開発者が変える | 複合（archived＋updatedAt） | アーカイブ |
| projects | consult | map | YES | | `{count, lastAt, lastSide, lastName}`。メッセージと同じ書き込みだけ | | 相談の要約。lastName は【個人情報】氏名 |
| projects | schedule | map | YES | | クライアント（Rules）。キーは §「schedule 要約」 | | スケジュールの要約（状態の正） |
| projects | sitemap | map | YES | | 作成・submit はサーバー、取り下げ・承認・再計画はクライアント | | サイトマップの要約（状態の正） |
| projects | design | map | YES | | **サーバーだけ** | | デザインの要約（状態の正） |
| projects | createdAt | timestamp | NO | サーバー時刻 | | | |
| projects | createdBy | string | NO | 作成者 | | | |
| projects | updatedAt | timestamp | NO | サーバー時刻 | stamped（相談の送信では変えない） | 複合（2 つ） | 一覧の並び |
| projects | updatedBy | string | NO | | stamped | | |

**要約マップ（projects の中）** — 根拠: スケジュール [FACT:code src/live/schedule.ts:19]・サイトマップ [FACT:code src/live/sitemap.ts:15]・デザイン [FACT:code src/live/design.ts:21]・相談 [FACT:code firestore.rules:433]

| テーブル | 列 | 型 | NULL | 既定 | 制約 | インデックス | 説明 |
|---|---|---|---|---|---|---|---|
| projects | consult.count | int | NO | | 1 ずつ増える・最大 5000 [OPEN Q-159] | | メッセージ数 |
| projects | consult.lastAt | timestamp | NO | | | | 最後の送信日時 |
| projects | consult.lastSide | string | NO | | `client`/`afro` | | 最後に送った側 |
| projects | consult.lastName | string | NO | | == 送った人の accounts.name | | 【個人情報】最後に送った人 |
| projects | schedule.status | string | NO | `draft` | `draft`/`requested`/`approved` | | |
| projects | schedule.revision | int | NO | 0 | 依頼ごとに +1・最大 50 | | |
| projects | schedule.releaseDate | string | YES | | 依頼時に current から写す | | 公開予定日（YYYY-MM-DD） |
| projects | schedule.requestedAt | timestamp | YES | | | | |
| projects | schedule.approvedRevision | int | YES | | | | |
| projects | schedule.approvedAt | timestamp | YES | | | | |
| projects | schedule.approvedBy | string | YES | | | | |
| projects | schedule.approvalId | string | YES | | | | |
| projects | schedule.approvedVia | string | YES | | `proxy` | | |
| projects | sitemap.status | string | NO | `draft` | `draft`/`requested`/`approved` | | |
| projects | sitemap.revision | int | NO | 0 | submit で +1（サーバー） | | |
| projects | sitemap.requestedAt | timestamp | YES | | サーバー | | |
| projects | sitemap.contentHash | string | YES | | サーバー。版文書と一致 | | |
| projects | sitemap.approvedRevision | int | YES | | | | |
| projects | sitemap.approvedAt | timestamp | YES | | | | |
| projects | sitemap.approvedBy | string | YES | | | | |
| projects | sitemap.approvalId | string | YES | | | | |
| projects | sitemap.approvedVia | string | YES | | `proxy` | | |
| projects | design.status | string | NO | | `draft`/`requested`/`approved`。サーバーだけ | | |
| projects | design.revision | int | NO | | submit で +1 | | |
| projects | design.requestedAt | timestamp | YES | | | | |
| projects | design.contentHash | string | YES | | 版文書と一致 | | |
| projects | design.sitemapRevision | int | YES | | 依頼時のサイトマップ承認版 | | |
| projects | design.approvedRevision | int | YES | | | | |
| projects | design.approvedAt | timestamp | YES | | | | |
| projects | design.approvedBy | string | YES | | | | |
| projects | design.approvalId | string | YES | | | | |
| projects | design.approvedVia | string | YES | | `proxy` | | |
| projects | design.selected | string | YES | | 採用された案の ID | | |

### projects/requirements/current

根拠: [FACT:code firestore.rules:342] 〜 [FACT:code firestore.rules:347]・提案 [FACT:code firestore.rules:316]・回答のメタ [FACT:code src/types/index.ts:181]

| テーブル | 列 | 型 | NULL | 既定 | 制約 | インデックス | 説明 |
|---|---|---|---|---|---|---|---|
| projects/requirements | (id) | string | NO | `current` | PK。クライアント（案件作成と同じ書き込み） | PK | 1 案件 1 文書 |
| projects/requirements | schemaVersion | int | NO | 1 | | | |
| projects/requirements | mode | string | YES | `afro` | `afro` だけ | | |
| projects/requirements | answers | map | NO | `{}` | 質問 ID ごとの値。上限は Rules の生成区間。draft の間だけ admin・担当が書ける | | 【個人情報】ヒアリング回答（自由記述に入りうる） |
| projects/requirements | answerMeta | map | NO | `{}` | キーは answers と同じ。`{by, at, confirmedAt?}` | | 回答した側と日時 |
| projects/requirements | proposal | map | YES | | 確認依頼と同じ書き込みだけ。v1 / v2 / v3 の形 | | 要件定義書（提案） |
| projects/requirements | proposalRevision | int | YES | | == requirements.revision | | 提案の版 |
| projects/requirements | updatedAt | timestamp | NO | | stamped | | |
| projects/requirements | updatedBy | string | NO | | stamped | | |

### projects/approvals/{aid}

根拠: 要件定義書 [FACT:code firestore.rules:586] [FACT:code firestore.rules:607] [FACT:code firestore.rules:622]・スケジュール [FACT:code firestore.rules:640]・サイトマップ submit [FACT:code functions/src/sitemap/submit.ts:87]・デザイン [FACT:code functions/src/design/submit.ts:130] [FACT:code functions/src/design/transition.ts:155]

| テーブル | 列 | 型 | NULL | 既定 | 制約 | インデックス | 説明 |
|---|---|---|---|---|---|---|---|
| projects/approvals | (id) | string | NO | `{kind}-r{rev}-{action}` | PK。create だけ（更新・削除は全員不可） | PK | 証跡 |
| projects/approvals | schemaVersion | int | NO | 1 | | | |
| projects/approvals | kind | string | NO | | `requirements`/`schedule`/`sitemap`/`design` | | 対象 |
| projects/approvals | action | string | NO | | `submit`/`approve`/`withdraw`/`reopen` | | 操作 |
| projects/approvals | revision | int | NO | | 対象の版 | | |
| projects/approvals | side | string | NO | | `client`（お客様本人）/`afro`（社内・代理） | | 操作した側 |
| projects/approvals | actorUid | string | NO | | == 本人 | | |
| projects/approvals | actorName | string | NO | | == accounts.name | | 【個人情報】氏名 |
| projects/approvals | actorEmail | string | NO | | == トークンのメール | | 【個人情報】メール |
| projects/approvals | actorRole | string | YES | | 役割と一致。admin は必須 | | |
| projects/approvals | at | timestamp | NO | サーバー時刻 | | fieldOverride | 日時 |
| projects/approvals | answers | map | YES | | requirements の submit・approve で回答の写し | | 【個人情報】回答の写し |
| projects/approvals | proposal | map | YES | | requirements の submit・approve で提案の写し | | |
| projects/approvals | proxy | bool | YES | | 代理承認だけ `true` | | |
| projects/approvals | note | string | YES | | 代理・取り下げ・再計画の理由（1〜200 字。お客様にも見える） | | 理由 |
| projects/approvals | buildDue | string | YES | | schedule の submit・approve の写し | | |
| projects/approvals | deliveryDate | string | YES | | 同上 | | |
| projects/approvals | releaseDate | string | YES | | 同上 | | |
| projects/approvals | wbs | map | YES | | 同上 | | |
| projects/approvals | contentHash | string | YES | | sitemap・design。版文書と一致 | | |
| projects/approvals | pageCount | map | YES | | sitemap の submit（サーバー） | | ページ数 |
| projects/approvals | copySource | string | YES | | design の submit（サーバー） | | `ai`/`rule` |
| projects/approvals | sitemapRevision | int | YES | | design の submit（サーバー） | | |
| projects/approvals | variant | string | YES | | design の approve（サーバー） | | 採用した案 [INFERENCE]（`LIVE_DESIGN_DATA.md` §2.5 による。transition.ts の該当行は未読） |

### projects/tasks/{tid}

根拠: [FACT:code firestore.rules:383] 〜 [FACT:code firestore.rules:411]

| テーブル | 列 | 型 | NULL | 既定 | 制約 | インデックス | 説明 |
|---|---|---|---|---|---|---|---|
| projects/tasks | (id) | string | NO | 自動 ID | PK。クライアント（admin・担当） | PK | 構築タスク |
| projects/tasks | schemaVersion | int | NO | 1 | | | |
| projects/tasks | title | string | NO | | trim 後 1〜60 字 | | 題名 |
| projects/tasks | page | string | NO | | trim 後 1〜40 字 | | 対象ページ |
| projects/tasks | assigneeUids | array<string> | NO | | 1〜20・重複なし・作成時は memberUids の中 | | 担当 |
| projects/tasks | status | string | NO | `todo` | `todo`/`doing`/`review`/`done`（更新はこれだけ） | | 状態 |
| projects/tasks | createdAt | timestamp | NO | | | 単一（createdAt） | |
| projects/tasks | createdBy | string | NO | | | | |
| projects/tasks | updatedAt | timestamp | NO | | stamped | | |
| projects/tasks | updatedBy | string | NO | | stamped | | |

### projects/messages/{mid}

根拠: [FACT:code firestore.rules:447] 〜 [FACT:code firestore.rules:459]・作成のコード [FACT:code src/live/repositories.tsx:245]

| テーブル | 列 | 型 | NULL | 既定 | 制約 | インデックス | 説明 |
|---|---|---|---|---|---|---|---|
| projects/messages | (id) | string | NO | seq の 6 桁ゼロ埋め | PK。create だけ | PK | |
| projects/messages | schemaVersion | int | NO | 1 | | | |
| projects/messages | seq | int | NO | | == consult.count | 単一（seq） | 通し番号 |
| projects/messages | text | string | NO | | trim 後 1〜1000 字・制御文字なし | | 【個人情報】本文（自由記述） |
| projects/messages | side | string | NO | | 役割から決まる `client`/`afro` | | |
| projects/messages | authorUid | string | NO | | == 本人 | | |
| projects/messages | authorName | string | NO | | == accounts.name | | 【個人情報】氏名 |
| projects/messages | at | timestamp | NO | サーバー時刻 | | | |

### projects/schedule/{current|internal}

根拠: current [FACT:code firestore.rules:717] 〜 [FACT:code firestore.rules:719]・internal [FACT:code firestore.rules:697] [FACT:code firestore.rules:698]・型 [FACT:code src/live/schedule.ts:39]

| テーブル | 列 | 型 | NULL | 既定 | 制約 | インデックス | 説明 |
|---|---|---|---|---|---|---|---|
| projects/schedule | (id) | string | NO | `current`/`internal` | PK。クライアント（admin・担当）。要件定義書の承認後だけ | PK | |
| projects/schedule | schemaVersion | int | NO | 1 | | | |
| projects/schedule | revision | int | NO | 0 | current のみ。依頼時に要約の revision へ | | お客様は 1 以上のときだけ読める |
| projects/schedule | buildDue | string | YES | | current のみ。YYYY-MM-DD・納品日以前 | | 構築期限 |
| projects/schedule | deliveryDate | string | YES | | current のみ（依頼後は必ずある） | | 納品日 |
| projects/schedule | releaseDate | string | YES | | current のみ（同上）・納品日以降 | | 公開日 |
| projects/schedule | wbs | map | YES | | current のみ。6 行固定 `{start, end, doneAt?}` | | WBS |
| projects/schedule | draft | map | YES | | internal のみ。予定日の下書き | | |
| projects/schedule | note | string | YES | | internal のみ・0〜200 字 | | 社内メモ |
| projects/schedule | assignees | map | YES | | internal のみ・行ごと 1〜30 字 | | 【個人情報】担当者名（自由入力） |
| projects/schedule | marks | map | YES | | internal のみ。完了印の記録 `{state, at, by}` | | |
| projects/schedule | savedByName | string | YES | | internal のみ・== accounts.name | | 【個人情報】保存者名 |
| projects/schedule | editSeq | int | NO | 0 | 保存ごとに +1 | | 楽観ロック |
| projects/schedule | updatedAt | timestamp | NO | | stamped | | |
| projects/schedule | updatedBy | string | NO | | stamped | | |

### projects/sitemap/internal と projects/sitemapVersions/r{N}

根拠: internal の作成 [FACT:code functions/src/sitemap/edits.ts:86]・更新 [FACT:code functions/src/sitemap/edits.ts:108]・AI の反映 [FACT:code functions/src/ai/sitemapTask.ts:297]・版 [FACT:code functions/src/sitemap/version.ts:34]・型 [FACT:code src/live/sitemap.ts:30]

| テーブル | 列 | 型 | NULL | 既定 | 制約 | インデックス | 説明 |
|---|---|---|---|---|---|---|---|
| projects/sitemap | (id) | string | NO | `internal` | PK。**サーバーだけ** | PK | 作業中の版 |
| projects/sitemap | schemaVersion | int | NO | 1 | | | |
| projects/sitemap | before | map | NO | | `{nodes, edges}` | | 今のサイトの図 |
| projects/sitemap | after | map | NO | | `{nodes, edges}` | | 新しいサイトの図 |
| projects/sitemap | devComment | map | YES | | `{text, at, byUid, byName}` | | 【個人情報】byName |
| projects/sitemap | origin | string | NO | | `ai`/`manual` | | |
| projects/sitemap | sourceReqRevision | int | YES | | | | 作成時の要件定義書の版 |
| projects/sitemap | aiRequestId | string | YES | | AI を反映したとき | | |
| projects/sitemap | editSeq | int | NO | 0 | 保存ごとに +1 | | |
| projects/sitemap | savedByName | string | NO | | | | 【個人情報】保存者名 |
| projects/sitemap | updatedAt | timestamp | NO | | | | |
| projects/sitemap | updatedBy | string | NO | | | | |
| projects/sitemapVersions | (id) | string | NO | `r{N}` | PK。**サーバーだけ**・create のみ（不変） | PK | お客様に出した版 |
| projects/sitemapVersions | revision | int | NO | | == N | | |
| projects/sitemapVersions | before | map | NO | | internal の写し | | |
| projects/sitemapVersions | after | map | NO | | internal の写し | | |
| projects/sitemapVersions | devComment | map | YES | | byUid は写さない | | 【個人情報】byName |
| projects/sitemapVersions | contentHash | string | NO | | sha256 | | 承認の照合 |
| projects/sitemapVersions | submittedAt | timestamp | NO | | | | |
| projects/sitemapVersions | submittedBy | string | NO | | | | |

### projects/design/{requirements|internal} と projects/designVersions/r{N}

根拠: requirements [FACT:code functions/src/design/save.ts:81]・internal [FACT:code functions/src/ai/designTask.ts:266]・版 [FACT:code functions/src/design/submit.ts:129]。版の中身（`variants` など）は設計メモ `LIVE_DESIGN_DATA.md` §2.4 による [INFERENCE]

| テーブル | 列 | 型 | NULL | 既定 | 制約 | インデックス | 説明 |
|---|---|---|---|---|---|---|---|
| projects/design | (id) | string | NO | `requirements`/`internal` | PK。**サーバーだけ** | PK | |
| projects/design | schemaVersion | int | NO | 1 | | | |
| projects/design | answers | map | YES | | requirements のみ。6 問 | | 【個人情報】デザインの回答（自由記述） |
| projects/design | answerMeta | map | YES | | requirements のみ `{at, byUid}` | | |
| projects/design | editSeq | int | YES | | requirements のみ | | |
| projects/design | savedByName | string | YES | | requirements のみ | | 【個人情報】保存者名 |
| projects/design | aiCopy | map | YES | | internal のみ。AI 文言 | | |
| projects/design | basis | map | YES | | internal のみ。生成時の前提 | | |
| projects/design | aiRequestId | string | YES | | internal のみ | | |
| projects/design | promptVersion | string | YES | | internal のみ | | |
| projects/design | model | string | YES | | internal のみ | | |
| projects/design | updatedAt | timestamp | NO | | | | |
| projects/design | updatedBy | string | NO | | | | |
| projects/designVersions | (id) | string | NO | `r{N}` | PK。**サーバーだけ**・create のみ（不変） | PK | お客様に出した版 |
| projects/designVersions | contentHash | string | NO | | sha256 | | |
| projects/designVersions | submittedAt | timestamp | NO | | | | |
| projects/designVersions | submittedBy | string | NO | | | | |
| projects/designVersions | variants | map | NO | | 3 案の表示内容 [INFERENCE] | | |
| projects/designVersions | offered | array<string> | NO | | 出した案の ID [INFERENCE] | | |

### projects/aiDrafts/{requirements|sitemap|design}

根拠: 作成 [FACT:code functions/src/ai/request.ts:128]・完了 [FACT:code functions/src/ai/task.ts:211]・編集 [FACT:code functions/src/ai/edits.ts:72]・生成日時 [FACT:code functions/src/ai/sitemapTask.ts:326]・削除 [FACT:code functions/src/ai/purge.ts:59]

| テーブル | 列 | 型 | NULL | 既定 | 制約 | インデックス | 説明 |
|---|---|---|---|---|---|---|---|
| projects/aiDrafts | (id) | string | NO | `requirements`/`sitemap`/`design` | PK。**サーバーだけ**。お客様は読めない | PK | |
| projects/aiDrafts | schemaVersion | int | NO | 1 | | | |
| projects/aiDrafts | state | string | NO | `failed` | `ready`/`failed` | | |
| projects/aiDrafts | job | map | NO | | `{state, requestId, by, role, startedAt, leaseUntil, …}` | | 実行中のジョブ |
| projects/aiDrafts | quota | map | YES | | | | 案件の日次上限 |
| projects/aiDrafts | generated | map | YES | | AI の出力（検査済み） | | 【個人情報】入りうる（回答から作るため）[INFERENCE] |
| projects/aiDrafts | generatedAt | timestamp | YES | | sitemap・design だけ | fieldOverride（CG 昇順） | 削除ジョブの検索キー |
| projects/aiDrafts | purgedAt | timestamp | YES | | 削除ジョブが付ける | | |
| projects/aiDrafts | usage | map | YES | | | | トークン数 |
| projects/aiDrafts | lastError | map | YES | | | | |
| projects/aiDrafts | answersHash | string | YES | | requirements | | |
| projects/aiDrafts | inputHash | string | YES | | sitemap・design | | |
| projects/aiDrafts | configHash | string | YES | | | | |
| projects/aiDrafts | edited | map | YES | | requirements。`saveAiDraftEdits` が検査して書く | | 開発者の編集 |
| projects/aiDrafts | editedAt | timestamp | YES | | | | |
| projects/aiDrafts | editedBy | string | YES | | | | |
| projects/aiDrafts | submitReady | map | YES | | requirements v3 の必須章の判定 | | |
| projects/aiDrafts | discardLog | array<map> | YES | `[]` | admin が編集を捨てた記録 | | |
| projects/aiDrafts | updatedAt | timestamp | NO | | | | |
| projects/aiDrafts | updatedBy | string | NO | | uid または `server` | | |

### aiUsage/{yyyymm}・aiPurgeState/cursor

根拠: [FACT:code functions/src/ai/quota.ts:40]・[FACT:code functions/src/ai/purge.ts:220]

| テーブル | 列 | 型 | NULL | 既定 | 制約 | インデックス | 説明 |
|---|---|---|---|---|---|---|---|
| aiUsage | (id) | string | NO | 日本時間の年月 | PK。**サーバーだけ**。admin が読める | PK | |
| aiUsage | count | number | NO | 0 | | | 回数 |
| aiUsage | costMicroUsd | number | NO | 0 | | | 費用（100 万分の 1 ドル） |
| aiUsage | byDay | map | NO | | | | 日ごとの回数 |
| aiUsage | byUid | map | NO | | 鍵 `{日付}:{uid}` | | 利用者ごとの回数 |
| aiPurgeState | (id) | string | NO | `cursor` | PK。**サーバーだけ**。クライアントは読めない | PK | |
| aiPurgeState | afterMs | number | YES | | | | 走査の続き |
| aiPurgeState | cycleStartedMs | number | YES | | | | |
| aiPurgeState | updatedAt | timestamp | NO | | | | |

### presentRuns/{runId} と子・presentUsage/{yyyymm}

根拠: 作成 [FACT:code functions/src/present/request.ts:191]・子の共通項目 [FACT:code functions/src/present/task.ts:158]・コレクション名 [FACT:code functions/src/ai/shared/presentContract.ts:96]・月次 [FACT:code functions/src/ai/shared/presentContract.ts:610]

| テーブル | 列 | 型 | NULL | 既定 | 制約 | インデックス | 説明 |
|---|---|---|---|---|---|---|---|
| presentRuns | (id) | string | NO | | PK。**サーバーだけ**。作った admin だけ読める | PK | ライブ提案 1 回 |
| presentRuns | by | string | NO | | 作った admin の uid | 複合（by＋createdAt） | |
| presentRuns | requestId | string | NO | | | | |
| presentRuns | createdAt | number | NO | | エポックミリ秒 | 複合（by＋createdAt） | |
| presentRuns | expireAt | timestamp | NO | | 作成＋TTL 時間（1〜72） | TTL ポリシー | 期限 |
| presentRuns | state | string | NO | `hearing` | | | |
| presentRuns | stage | string | NO | | | | |
| presentRuns | targetHost | string | YES | | | | 対象サイトのホスト |
| presentRuns | outline | map | YES | | 対象サイトの要約 | | |
| presentRuns | answers | map | YES | | ヒアリング回答 | | 【個人情報】入りうる（自由記述 300 字）[INFERENCE] |
| presentRuns | brief | map | YES | | | | |
| presentRuns | spentJpy | number | NO | 0 | | | 実費 |
| presentRuns | reservedJpy | number | NO | 0 | | | 予約中の費用 |
| presentRuns | kind | string | YES | | 新規サイトのとき `new` | | |
| presentRuns/presentParts | html | string | NO | | 900KB 以下の塊。子 4 種とも `by`・`expireAt` を持つ | | Before の HTML |
| presentRuns/presentVariants | (id) | string | NO | `0`/`1`/`2` | | PK | 3 案 |
| presentRuns/presentBlobs | (id) | string | NO | `{案}-{n}` | | PK | 画像などの塊 |
| presentRuns/presentReservations | state | string | NO | `open` | | | 費用の予約 |
| presentUsage | runs | number | NO | | | | 月の回数 |
| presentUsage | byDay | map | NO | | | | |
| presentUsage | startsByUidHour | map | NO | | 鍵 `{日時}:{uid}` | | 回数制限 |
| presentUsage | reservedJpy | number | NO | | | | |
| presentUsage | spentJpy | number | NO | | | | |

### ER 図

主な関係は §0.4 の図を正とする。

---

## 個人情報の項目（まとめ）

| 項目 | 場所 | 読める人（詳細は permissions.md） |
|---|---|---|
| メール・氏名・会社名・協力会社名 | `accounts`・`invites` | 本人・admin・役割に応じた開発者 |
| 氏名・メール（証跡の写し） | `approvals.actorName`・`actorEmail` | 案件を読める人（お客様を含む） |
| 氏名（要約・保存者） | `projects.consult.lastName`・`messages.authorName`・各 `savedByName`・`devComment.byName` | 文書ごとに異なる |
| 自由記述（個人名などが入りうる） | `requirements.answers`・`messages.text`・`design/requirements.answers`・`schedule/internal.assignees`・`presentRuns.answers` | 文書ごとに異なる |
| Auth の情報（メール・パスワードのハッシュ） | Firebase Authentication | Console のオーナーだけ |

- 外部 AI へ送る前に氏名などを伏せる処理がある（お客様・担当の名前を集めてマスク）[FACT:code functions/src/ai/knownNames.ts:56]。方針は `docs/design/AI_SEND_REDACTION_POLICY.md`

---

## 設計メモとの違い（drift）

| # | メモ | メモの記述 | いまのコード |
|---|---|---|---|
| D-1 | `firestore.rules` の冒頭コメント | 「サーバー側コードが無いので…Rules が唯一の境界」[FACT:code firestore.rules:5] | Cloud Functions があり、sitemap・design・AI 下書き・招待はサーバーが書く（§0.2）。コメントが古い |
| D-2 | `docs/FEATURES.md` | 利用者のコレクションを `users`、`storage.rules` と Storage を使うと記載 | コレクション名は `accounts`。Storage は使っていない（§0.1） |
| D-3 | `docs/design/DATA_RETENTION_DRAFT.md` §1 | データの一覧は D1〜D9（accounts・invites・projects・siteKeys・requirements・approvals ほか） | `messages`・`tasks`・`schedule`・`sitemap*`・`design*`・`aiDrafts`・`aiUsage`・`presentRuns`・`presentUsage` が一覧に無い（メモが 2026-11-19 時点） |
| D-4 | `firestore.indexes.json` | 複合 Index 3 つ（projects archived、accounts role＋activatedAt、invites status＋createdAt） | それを使うクエリが見つからない（§3）[INFERENCE] |
| D-5 | `docs/design/LIVE_SITEMAP_DATA.md` §2.1 | 要約の `status` は「作成: callable」 | 手動作成（`saveSitemapEdits`）と AI の反映（worker）の 2 経路で作る [FACT:code functions/src/sitemap/edits.ts:94] [FACT:code functions/src/ai/sitemapTask.ts:301] |

---

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-150 | BLOCKER（実際のお客様を招待する前） | 各データの保存期間と、消す手順を決めるか | A: `DATA_RETENTION_DRAFT.md` を法務確認して確定（推奨。LEGAL REVIEW REQUIRED）／B: いまのまま「消さない」を明文化 | §5.2。Rules はすべて削除不可、メモは未決定 |
| Q-151 | NON-BLOCKING | 使われていない複合 Index 3 つを消すか | A: 使う予定が無ければ消す（書き込みのコストが下がる）／B: 残す。推奨は A（予定の確認後） | §3 |
| Q-156 | IMPORTANT | 要件定義書の AI 下書き（`aiDrafts/requirements.generated`）を期限削除の対象にしないままでよいか | A: 対象外のまま（いまの動き）／B: サイトマップ・デザインと同じく期限で消す。推奨は法務の判断（Q-150）に合わせる | [FACT:code functions/src/ai/purge.ts:3] |
| Q-159 | NON-BLOCKING | 1 案件の相談が 5000 件に達したら送れなくなるが、それでよいか | A: このまま（上限を画面で案内）／B: 上限を上げる・分割する | [FACT:code firestore.rules:442] |
| Q-160 | IMPORTANT | 本番の保持日数（`AI_SITEMAP_RETENTION_DAYS`・`AI_DESIGN_RETENTION_DAYS`・`PRESENT_RUN_TTL_HOURS`）と TTL ポリシーの状態を、この資料に記録するか | A: 本番の値を確認して記録（推奨）／B: Runbook だけに置く | コードに既定値が無い [FACT:code functions/src/ai/purge.ts:4]。本書では本番を確認していない |

## 変更履歴

| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 新規作成（現状調査） | 正式資料化 | — | — |
