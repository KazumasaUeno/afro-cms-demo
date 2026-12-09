# RUNBOOK: CMS 公開（cmsTick / deliverCmsPublishTask / runCmsTickNow）

> 正: `docs/design/LIVE_STAGES_5_8_DATA.md` v0.2 §6（AWS への公開）・§9（日次の突合）・§13（段とロールバック）・§15（実行基盤）。
> 値・名前が食い違ったら設計書を正とし、本書を直す。**本書は手順であって、実行済みの記録ではない。** 実行結果は Release GO の証跡へ別に残す。
> 実体（Scheduler・Tasks キュー・SA・IAM・AWS）を作るのは platform-engineer。ここでは「何を・どの順で・何を確認するか」を書く。
> **【実装】**（2026-12-09 照合済み）: `cmsTick`・`deliverCmsPublishTask`・`runCmsTickNow`・`retryPublish`・`setPublishTarget`・`transitionCmsPage` は `functions/src/cms/callables.ts` に実装済み。下の各節の値はコードと 1 項目ずつ照合し、**食い違いは「【実装】」の注で書き換えた**。コードに無いものは「【未実装】」と明記。
> CMS の日時（`scheduledAt`・`publishedAt`・`nextAttemptAt`・`leaseUntil`・`savedAt` 等）は **ISO 文字列**で保存する（Timestamp ではない。リード決定 2026-12-09。データ設計書 §2.6 参照）。
> 本書の 0〜1 章・3 章・4 章の関数名・キュー・SA・上限値（maxConcurrent・lease・件数・頻度など）は**設計書の値であって実装値ではない**。
> 統合（INT）の段階で、U-B のコードの定義（関数名・キュー名・上限・SA）と 1 項目ずつ照合し、一致したものから印を外す。食い違えば設計書を正として本書かコードを直す。

## 0. 先に知っておくこと【実装】

| 項目 | 内容 |
|---|---|
| 公開の流れ | callable の TX（公開版・メタ・`cmsEvents`・job=`queued`）→ TX 成功後に Cloud Tasks へ enqueue → `deliverCmsPublishTask` が配信 |
| outbox が正 | enqueue が失敗しても job は `queued` のまま残り、`cmsTick` の ② が拾う |
| publisher SA で動く関数 | `deliverCmsPublishTask`・`cmsTick`・`runCmsTickNow` の **3 本だけ**（ST-05）。ユーザー入力を扱う `transitionCmsPage`・`setPublishTarget`・`retryPublish` は既定の SA |
| 総スイッチ | 環境変数 `CMS_PUBLISH_MODE`（§2）。既定は dryrun |
| 無限再試行しない | Cloud Tasks は maxAttempts 1。再試行は job の `attempts` とバックオフが持つ |

## 1. 関数の働き【実装】

### 1.1 `deliverCmsPublishTask`（onTaskDispatched）

- 入力 `{projectId, jobId}`。SA は `afro-cms-publisher@afro-cms-4a6ff.iam.gserviceaccount.com`、maxAttempts 1、maxConcurrent 5（`rateLimits.maxConcurrentDispatches`）、maxInstances 5、timeout 540s。
- TX で lease を取り（【実装】**lease は 10 分**＝`LEASE_MS`。設計値の 60 秒とは異なる）、archived・段階・`publishTargets.mode` を読み直す（ST-06）。満たさなければ job を `superseded`（reason つき）にする。
- 配信は **job の内容ではなく、その時点の公開版**を描く。描く前に現行スキーマで再検査する（ST-13）。何度走っても同じ結果に収束する。
- `publishSeq` がメタより古い job は `superseded`（WARN `cms.publish.superseded`）。
- 成功: job は `delivered`（dryrun なら `dryrun`）・メタの `deliveryState` を更新。
- 失敗: job は `queued`・`attempts+1`・`nextAttemptAt`（【実装】バックオフ 1・2・4・8・15 分…、最大 8 回で `failed`）・`lastError.code`。
- タスク名は `{jobId}-a{attempts}`（世代入り。`retryPublish` 後は `-r{retries}` が付く）。dispatchDeadline 1800 秒。`ALREADY_EXISTS` は WARN `cms.enqueue.duplicate` で残し、握り潰さない（その他の失敗は WARN `cms.enqueue.failed`）。

### 1.2 `cmsTick`（onSchedule・15 分ごと）

SA は publisher SA、【実装】timeout 540s（設計値 300s から変更）、maxInstances 1、Scheduler の再試行は 0（15 分後が本当の再試行）。

| 段 | 処理 | 上限 |
|---|---|---|
| ① 予約 | `cmsPages` の `status == 'scheduled' && scheduledAt <= now` を 1 件ずつ TX で公開（job 作成）。公開時に archived・段階・公開先を読み直し、満たさなければ取り消し（WARN `cms.schedule.cancelled`） | 100 件/回 |
| ② 配信 | `publishJobs` の `state == 'queued' && nextAttemptAt <= now` を lease を取って deliver（【実装】直列。並列 5 は `deliverCmsPublishTask` 側の maxConcurrent） | 50 件/回 |
| ③ lease 切れ | `state == 'running' && leaseUntil < now` を `queued` へ戻す | — |
| ④ 日次 | **【未実装】**（`lastDailyDay`・突合・完了 job の 90 日削除はコードに無い。`system/cmsTick` は `runCmsTickNow` の `lastRedeliverAllAt` だけに使用）。実装するまで Release GO の条件に含めない | — |

#### 1.2.1 書き込み後の ① の遅延実行（**【未実装】** 該当コード無し。予約の取りこぼしは `cmsTick`（15 分）と `runCmsTickNow` が拾う）

- 案件の CMS 書き込み（既定 SA の callable）の TX 成功後に、その案件の ① だけを `limit 10` で遅延実行する。
- 既定 SA で動くので、公開の TX と job の作成・enqueue だけを行い、AWS は呼ばない（配信は publisher SA の `deliverCmsPublishTask`／`cmsTick` ②）。`runCmsTickNow` の働きではない。

### 1.3 `runCmsTickNow`（callable・admin のみ）

- `cmsTick` が止まったときの手動実行口。publisher SA で動く。
- 「全件再配信」オプションは **1 時間に 1 回**まで（ST-18）。公開版から全オブジェクトを描き直す（冪等）。開発者の `aws s3 sync --delete` で CMS のオブジェクトが消された場合の復旧にも使う。

## 2. CMS_PUBLISH_MODE（DryRun と AWS モード）

| モード | 条件 | 動き |
|---|---|---|
| DryRun（既定） | `CMS_PUBLISH_MODE` が `aws` 以外、**または** `publishTargets/{pid}.mode != 'aws'` | key・sha256・バイト数を job.keys に記録。HTML は Storage `cms-dryrun/{pid}/{jobId}/{key}` に `text/plain` で置く。AWS は呼ばない。画面に「公開先（AWS）未設定のため、反映は記録のみです」と出る |
| AWS | `CMS_PUBLISH_MODE == 'aws'` **かつ** `publishTargets/{pid}.mode == 'aws'` の両方 | S3 `PutObject`／`DeleteObject`・CloudFront `CreateInvalidation`（`CallerReference` は jobId と Paths から決まる値。`functions/src/cms/publish/aws.ts` の `invalidationCallerRef(jobId, items)`。jobId そのものでは検索できない） |

- エミュレータ・ステージングは常に DryRun。本番の総スイッチも段 2 までは dryrun（設計 §6.2・§13）。
- AWS への認証は、publisher SA の ID トークン（audience は毎回サーバーが `afro-cms-4a6ff/publish/{pid}` と組み立てる）→ STS `AssumeRoleWithWebIdentity`。長期アクセスキーは作らない。
- 古い内容で新しい内容を上書きしない（`HeadObject` の `cms-publish-seq` を比較。WARN `cms.deliver.skip-older`）。
- AwsPublisher の AWS SDK は `await import()` で遅延ロードする。
- 実 AWS へ繋いだかどうか（疎通の記録）は本書ではなく Release GO の証跡に残す。

### 2.1 AWS モードへ切り替える手順（案件ごと・段 2-aws）

1. AWS 側のロール・バケット・ディストリビューションが揃い、信頼／権限ポリシーが設計 §6.6 どおりであること（platform-engineer）。
2. ST C-8 の証跡を揃える。publisher SA の IAM 棚卸し、Cloud Run invoker に `allUsers`／`allAuthenticatedUsers` が無いこと、別 SA・別案件 audience の AssumeRole が拒否されること、範囲外が AccessDenied になること。
3. 環境変数 `CMS_PUBLISH_MODE=aws` で functions を再デプロイ（値は platform-engineer が管理。本書には書かない）。
4. admin が `setPublishTarget mode:'aws'`（`verifying` → 疎通確認）。
5. 1 件公開し、S3 のオブジェクトと CloudFront の Invalidation を目で確認する。

## 3. Cloud Tasks キュー【実装】

- キュー: **公開の配信キュー 1 本**（`deliverCmsPublishTask` 用。ユーザー承認 2026-12-09）。診断のキューとは別。
- 設定: maxConcurrent 5・maxAttempts 1（`deliverCmsPublishTask` の `onTaskDispatched` 設定。キューは関数デプロイで作られる）。【実装】enqueue の dispatchDeadline は 1800 秒（関数 timeout 540 秒以上）。キュー名は関数名 `deliverCmsPublishTask`（`taskQueue('locations/asia-northeast1/functions/deliverCmsPublishTask')`）。
- enqueue する主体は既定 SA `afro-cms-functions@`（`deliverCmsPublishTask` への enqueue 権限が必要）。実行は publisher SA。
- キューが無い・enqueue に失敗した場合は WARN `cms.enqueue.failed` だけが出て job は `queued` のまま残る。**ユーザーからは動いて見えるが即時配信されず、15 分以内に `cmsTick` ② が配信する**（エラーが無いのに遅いときはこれを疑う）。

### 3.1 作成と確認の手順（platform-engineer）

1. `gcloud tasks queues list --location=asia-northeast1` でキューを確認。無ければ作成（名前は設計・コードの定義に合わせる。推測で付けない）。
2. functions デプロイ後、キューが 1 件増えていること（初回は関数デプロイで自動作成される場合もある。**作成されたかを必ず `list` で確認**する）。
3. `gcloud run services get-iam-policy delivercmspublishtask --region asia-northeast1 --project afro-cms-4a6ff` で `allUsers`／`allAuthenticatedUsers` が無いこと。**Cloud Run のサービス名は関数名の小文字**（`deliverCmsPublishTask` → `delivercmspublishtask`。RUNBOOK_FIREBASE.md T-P10 の `purgeaidraftoutputs` と同じ）。関数名のまま渡すと「見つからない」になり、確認できていない。

## 4. Scheduler（2 本目のジョブ作成）【実装】

- 登録の目標: **Scheduler 2 件**＝`purgeAiDraftOutputs`（03:30）と `cmsTick`（`*/15`）。タイムゾーン Asia/Tokyo。
- `cmsTick` のジョブ名は `firebase-schedule-cmsTick-asia-northeast1`（`onSchedule` のデプロイで作られる）。

### 4.1 作成手順

1. functions（`cmsTick`・`deliverCmsPublishTask` を含む）をデプロイ。
2. **デプロイ直後に** `gcloud scheduler jobs list --location=asia-northeast1` で **2 件**あり、`cmsTick` が ENABLED であることを確認。
3. `gcloud scheduler jobs run firebase-schedule-cmsTick-asia-northeast1 --location=asia-northeast1` → 30 秒以上待ち、ログに `cms.tick status:'ok'` が出ることを確認（RUNBOOK T-P10 と同じ確かめ方）。
4. Tasks のキュー 1 件・Scheduler 2 件が揃うまで **Hosting を出さない**。

### 4.2 11-30 の 400 エラーの対策（SA は完全形のメールで書く）

- 事象: 似た **400** が 2 回出ている。
  - 2026-11-30: **Cloud Scheduler のジョブ作成**が 400 INVALID_ARGUMENT（`oidcToken.serviceAccountEmail` に短縮形 `afro-cms-functions@` が渡った。`functions/src/ai/index.ts:47-52`・RUNBOOK_FIREBASE.md §6.4）。Cloud Tasks のキュー作成で失敗した記録は無い。
  - 2026-11-25: **Secret の IAM 設定**（`setIamPolicy`）が 400「Invalid service account」（同じく短縮形が原因。`functions/src/ai/index.ts:31-37`）。
- 対策: 関数の `serviceAccount` は **完全形のメールアドレス**にする。文字列を直接書くのではなく、`fullServiceAccount()`（`functions/src/ai/index.ts:38-43`）で `GCLOUD_PROJECT` からプロジェクト ID を読んで完全形を組み立てる型に合わせる（分からないときは短縮形のまま＝同じ 400 で止まる。fail-closed）。
  - publisher: `afro-cms-publisher@afro-cms-4a6ff.iam.gserviceaccount.com`
  - 既定: `afro-cms-functions@afro-cms-4a6ff.iam.gserviceaccount.com`
- デプロイが 400 で落ちたら、まず `serviceAccount` が完全形か、SA が実在するか（`gcloud iam service-accounts list`）、デプロイ担当に対象 SA の `roles/iam.serviceAccountUser` があるかを確認する。
- `serviceAccountUser`／`TokenCreator` を付けるのはデプロイ担当の 1 主体だけ（プロジェクト単位で付けない）。

## 5. 点検（heartbeat・overdueScheduled30m）

| 見るもの | 基準 | 動き |
|---|---|---|
| `cms.tick` の heartbeat | **60 分ログが無い**でアラート（ログベース指標。platform-engineer） | §6 の手動実行・Scheduler の状態確認 |
| `cms.tick {status:'ok', arrivals, published, cancelled, delivered, recovered}`（INFO）と、別ログ WARN `cms.tick.overdue {count}`（30 分以上取り残された予約の件数） | `cms.tick.overdue` が出たら WARN | 予約が 30 分以上取り残されている。`cmsTick` の動作・Index・失敗を確認。【実装】`overdueScheduled30m` は `cms.tick` のフィールドではなく計画値で、ログ名は `cms.tick.overdue` |
| job が `failed` のまま 24 時間以上 | 件数を日次で確認 | 画面に「反映に失敗」。人が `retryPublish`（§6） |
| `cms.deliver` の失敗率 | 上昇を監視 | `lastError.code` を確認 |
| `cms.enqueue.failed` | 出たらキュー・権限を確認（`cms.enqueue.duplicate` は同名タスクの重複＝WARN で記録済み） | §3 |
| `cms.publish.superseded`／`cms.deliver.skip-older` | 想定内の WARN（古い job の自動整理） | 多発したら公開の連打・順序を調査 |

- ログには本文・名前を出さない設計。調査には projectId・jobId を使う。
- Index: `cmsPages (status, scheduledAt)`（collectionGroup と collection）・`publishJobs (state, nextAttemptAt)`・`publishJobs (state, leaseUntil)`。**エミュレータは Index を強制しない**ので、本番で `limit(1)` を読んで確かめる（T-P9 の型）。

## 6. 手動対応

### 6.1 手動 retryPublish

- 対象: 24 時間以上 `failed` の job、または画面が「反映に失敗」の案件。
- 手順: 開発者・admin が画面から `retryPublish`（callable・既定 SA）を実行 → job が `queued` に戻り enqueue される → `cmsTick` ② か `deliverCmsPublishTask` が配信。
- 再試行しても同じ `lastError.code` で失敗するなら、原因（AWS ロール・バケット・`publishTargets`）を直してからにする。**繰り返し押さない**。
- 全件を描き直したいとき（S3 のオブジェクトが消された等）は `runCmsTickNow` の全件再配信（1 時間に 1 回）。

### 6.2 `cmsTick` が止まったとき

1. `gcloud scheduler jobs list` で `cmsTick` が ENABLED か、最後の実行・結果を確認。
2. ログ `cms.tick` の最終時刻を確認。
3. admin が `runCmsTickNow` を実行して回復を確認。
4. 原因（SA の完全形・権限・Index・timeout）を直す。

## 7. rollback（戻し方）

設計 §13 の段 2 / 2-aws に対応する。**データ（公開版・`cmsEvents`・承認記録）は消さない（Retain）**。

| 状況 | 手順 |
|---|---|
| 反映を止めたい（即時） | `gcloud scheduler jobs pause firebase-schedule-cmsTick-asia-northeast1 --location=asia-northeast1`（`cmsTick` を止める）→ 必要なら `CMS_PUBLISH_MODE` を dryrun に戻して再デプロイ |
| 案件の AWS 反映だけ止める | admin が `setPublishTarget mode:'dryrun'`。以後は反映せず記録のみ。サイトは最後の内容のまま |
| 誤った内容を公開した | S3 のバージョニングで旧版へ戻し、CloudFront を無効化。CMS 側は修正版を公開し直す（`publishSeq` が新しいものが勝つ） |
| 段 2 全体を戻す | Scheduler を pause → Hosting を戻す → 関数を戻す。storage.rules は全拒否へ |

- 再開: `gcloud scheduler jobs resume …` 後に `jobs run` で `cms.tick status:'ok'` を確認。
- `cms-dryrun/` は 30 日、`cms-uploads/` は 1 日で GCS のライフサイクル規則が消す（登録件数 2 を Release GO で確認）。

## 8. Release GO の確認項目（配線の完了条件）

- [ ] Scheduler 2 件（`gcloud scheduler jobs list`）
- [ ] Tasks の配信キュー 1 件
- [ ] `cms.tick status:'ok'` のログ（`jobs run` 後 30 秒以上待って）
- [ ] Cloud Run invoker に `allUsers`／`allAuthenticatedUsers` が無い。3 本とも小文字のサービス名で確認する:
  - `gcloud run services get-iam-policy cmstick --region asia-northeast1 --project afro-cms-4a6ff`
  - `gcloud run services get-iam-policy delivercmspublishtask --region asia-northeast1 --project afro-cms-4a6ff`
  - `gcloud run services get-iam-policy diagnosesitetask --region asia-northeast1 --project afro-cms-4a6ff`
- [ ] publisher SA の IAM 棚卸しの出力（ST C-8）
- [ ] `CMS_PUBLISH_MODE` が環境の意図どおり（本番は段 2 まで dryrun）
- [ ] `cms.tick` の 60 分アラートと `cms.tick.overdue` のアラートが登録済み
