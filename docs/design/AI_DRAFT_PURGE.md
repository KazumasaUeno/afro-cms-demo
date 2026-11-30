# AI 下書きの生出力の期限削除（`purgeAiDraftOutputs`）— データ／Backend 設計

| Version / Status | 規模・リスク（案。判定は lead-architect） | 上位の設計 | 最終更新 |
|---|---|---|---|
| 0.1 / DRAFT（Data Design Review 前） | XL 相当（戻せない削除・外部 AI 由来データの保持・本番に新しい GCP API と定期実行） | [`LIVE_SITEMAP_DATA.md`](LIVE_SITEMAP_DATA.md) §6・§7（段 2）／[`LIVE_DESIGN_DATA.md`](LIVE_DESIGN_DATA.md) §7・§8（DS-23）／[`LIVE_SITEMAP_IMPL_PLAN.md`](LIVE_SITEMAP_IMPL_PLAN.md) P-8・U5／[`LIVE_DESIGN_IMPL_PLAN.md`](LIVE_DESIGN_IMPL_PLAN.md) Q-9・Q-10・U5 | 2026-11-30 data-backend-architect |

> 設計資料のみ。関数・Index・デプロイ関門・テストの実体は backend-engineer / database-engineer、Scheduler・IAM・API の有効化は platform-engineer。
> 背景（ユーザー方針 2026-11-30）: AI は初稿を作り（URL からサイトマップ、のちにスケジュール）、人が直す。**サイトマップ AI を許可リストの試験案件で `internal` に早く上げたい。** `docs/TODO.md:117` により、その前にこの削除ジョブが要る。
> **保持日数の法的な値は決めない**（LEGAL REVIEW REQUIRED。`docs/TODO.md:116`・`:106`）。本書は `internal` 用の**暫定値**を NEED CONFIRMATION として提案するだけ。

---

## 0. 確認した実物（[FACT]。worktree `docs/ai-draft-gates`・main ab907a8）

| 対象 | 確認した内容 |
|---|---|
| `scripts/deploy-firebase.mjs:200-208` | `checkAiSitemapLegalClearance` は **`on` のときだけ**法務の行を見る。**`internal` には削除の配線の関門が無い**（デザインと違う） |
| `scripts/deploy-firebase.mjs:249-377` | デザインには関門あり: `AI_DESIGN_MODE=internal\|on` で src `functions/src/ai/purge.ts` の `export const AI_DRAFT_PURGE_TARGETS = [...'design'...]`・`functions/src/index.ts` の `purgeAiDraftOutputs` export、ビルド済み `lib/ai/purge.js`（firebase-functions を読み込むと拒否 `:306-324`）・`lib/index.js` を確認。**対象名 `'design'` は関数内に固定**（`:340`・`:349`） |
| `scripts/deploy-firebase.mjs:6` | 「gcloud・ADC に頼らない」方針（関門は手元のファイルだけで判定する） |
| `functions/src/ai/purge.ts` | **存在しない**（Glob 確認） |
| `functions/.env.afro-cms-4a6ff:2,7,10` | `AI_REQUIREMENTS_MODE=internal`・`AI_SITEMAP_MODE=off`・`AI_DESIGN_MODE=off` |
| `functions/src/ai/sitemapTask.ts:306-323` | 成功時に `aiDrafts/sitemap` へ `generated{schemaVersion,before,after,summary,openQuestions,beforeSource,siteFetch,notes,flags,origin,reqDocRevision,applied}`・`generatedAt`・`inputHash`・`configHash`・`usage` を書く。`before/after` は `sitemap/internal` にも写る（`:292-304`）。`summary`・`openQuestions`・`notes` は **generated にしか無い** |
| `functions/src/ai/designTask.ts:261-276` | 成功時に `aiDrafts/design.generated`・`generatedAt`。適用時は `design/internal.aiCopy` に**同じ文言**を写す（`:263`） |
| `functions/src/ai/task.ts`（要件定義書） | `generatedAt` を**書かない**（Grep: `generatedAt` は sitemapTask.ts:321・designTask.ts:276 の 2 件だけ）→ `generatedAt` の collection group クエリに要件定義書の文書は出てこない |
| `generated` の読み手 | サーバー: `functions/src/sitemap/**`・`functions/src/design/**` は 0 件。`designRequest.ts:186` は再利用（reused）の判定で `generated.applied===true` を要求（無ければ新しく生成＝上限に数える）。`sitemapRequest.ts` は読まない。要件定義書だけが中身に依存（`edits.ts:54`・`src/live/repositories.tsx:1301`）。クライアント: `src/live/sitemap.ts:153` が `generated.applied===false`（kept の表示）だけを読む。デザインも同じ関数（`src/live/design.ts:175`） |
| `src/live/sitemap.ts:152` | `state==='failed'` で失敗表示 → 削除時に `state` を変えてはいけない |
| `firestore.indexes.json:36-47` | fieldOverride は `approvals.at` だけ。`aiDrafts.generatedAt` は無い |
| 体制 `docs/knowledge/tech/firestore.md:262-308` | **collection group の単一フィールド Index は自動で作られない**（KARTEA 本番で `COLLECTION_GROUP_ASC index` 不足を実測）。fieldOverride を書くと COLLECTION 側の自動 Index も置き換わるので両方書く。エミュレータは Index を強制しない → LIVE_SITEMAP_DATA UK-3 は「要る」で確定 |
| 体制 `docs/knowledge/tech/cloud-scheduler.md` T-001〜T-004 | `onSchedule` はジョブ `firebase-schedule-<関数名>-<region>` を自動登録。`lastAttemptTime` は数十秒遅れる。ログのサービス名は小文字 |
| 依頼文（2026-11-30 確認済みとして受領） | 本番 `afro-cms-4a6ff` は **Cloud Scheduler API が無効・ジョブ 0 件** |

---

## 1. 結論

1. **駆動部は Cloud Scheduler（毎日 03:30 JST）→ `onSchedule` 関数 `purgeAiDraftOutputs`**（Firestore TTL は不採用。§4）
2. **対象は `AI_DRAFT_PURGE_TARGETS = ['sitemap', 'design']`**（同じ関数・同じ条件。要件定義書は対象外）[DECISION 案: data-backend-architect → lead-architect の Review。P-8（sitemap だけ）と Q-9（design だけ）は「相手の挙動を変えない」ための制限で、本番で `AI_DESIGN_MODE=off`＝デザインの generated は 0 件の見込み [INFERENCE] なので、両方入れても挙動は変わらない。入れないとデザインの関門のために同じ変更をもう一度出すことになる]
3. **消すのは `aiDrafts/{sitemap|design}` の `generated` と `generatedAt` の 2 項目だけ**。文書は消さない。`state`・job・quota・usage・internal・版・承認は残す（§2）
4. **条件は「`generatedAt` から N 日経過」だけ**（承認を条件にしない）。旧設計（LIVE_SITEMAP_DATA §7・LIVE_DESIGN_DATA §8 の「承認済みかつ approvedAt から N 日」）から変える。理由: (a) 未承認のまま放置された案件の生出力が永久に残る（LIVE_DESIGN_DATA §8:291 の [UNKNOWN] がそのまま漏れになる）(b) 保持日数の上限が保証できない (c) サイトマップ・デザインは generated の中身を誰も読まない（§0）ので、承認前に消しても機能は壊れない。**承認まで保持する必要が法務から出たら、その時に条件を足す**（§3.2）
5. **保持日数は環境変数（対象ごと）**: `AI_SITEMAP_RETENTION_DAYS`・`AI_DESIGN_RETENTION_DAYS`（`functions/.env.<projectId>`）。コードに既定値を置かない（P-8）。**暫定値 30 日（internal＝許可リストの試験案件だけ）を NEED CONFIRMATION**（§9 N-1）
6. **デプロイ関門をサイトマップにも付ける**: `AI_SITEMAP_MODE=internal|on` で、`AI_DRAFT_PURGE_TARGETS` に `'sitemap'`（src と lib）・`purgeAiDraftOutputs` の export・`AI_SITEMAP_RETENTION_DAYS` が正しい整数、を要求する。デザインにも保持日数の検査を足す（§8）
7. **出す順は「削除ジョブを mode off のまま先に出す → Scheduler 1 件と手動実行のログを確認 → mode を internal」の 2 回に分ける**（関門はファイルしか見られないので、本番で動いていることは Runbook と Release GO で確かめる。§8.3）

---

## 2. 何を消し、何を残すか

### 2.1 対象のパスと項目

| パス | 項目 | 扱い | 理由 |
|---|---|---|---|
| `projects/{pid}/aiDrafts/sitemap` | `generated`（before・after・summary・openQuestions・beforeSource・siteFetch・notes・flags・origin・reqDocRevision・applied） | **削除**（`FieldValue.delete()`） | AI 出力そのもの（Historical Snapshot。LIVE_SITEMAP_DATA §1.1）。summary・openQuestions・notes は他に写っていない |
| 同上 | `generatedAt` | **削除** | 検索キー。消すと次回のクエリに出なくなる（冪等の仕組み。§5） |
| 同上 | `purgedAt` | **追加**（サーバー時刻） | 「最後に削除した時刻」。**現在の状態の印ではない**（次の生成で generated が戻っても purgedAt は残る。worker を変えないため。現在の状態は generated の有無が正）[SAFE ASSUMPTION] |
| 同上 | `state`・`job`・`quota`・`usage`・`lastError`・`inputHash`・`configHash`・`updatedAt/By` | **残す** | quota・usage を消すと上限の数え直しになる。`state` を変えると画面が失敗表示になる（`sitemap.ts:152`）。`inputHash` は一方向ハッシュで中身を含まない [SAFE ASSUMPTION]。`updatedAt/By` は触らない（利用者の操作ではないため）[SAFE ASSUMPTION] |
| `projects/{pid}/aiDrafts/design` | 同じ（`generated`・`generatedAt` 削除、`purgedAt` 追加、他は残す） | 同上 | 同上 |
| `projects/{pid}/aiDrafts/requirements` | — | **対象外** | 中身が編集・提出の前提（`edits.ts:54`・`repositories.tsx:1301`）。消すと v2/v3 の流れが壊れる。`docs/TODO.md:11` の別設計のまま |

### 2.2 残すもの（Retain）と、未決の点

| データ | 扱い | 状態 |
|---|---|---|
| `sitemap/internal`（AI 由来のノードを含む作業中の版） | 残す | 人が直す下書き＝業務の記録。**法務の「保持日数」が採用・編集後の内容にも及ぶかは未決** → N-3 |
| `sitemapVersions/r{N}`・`designVersions/r{N}`・`approvals/*` | 残す | お客様に出した版と承認の証跡（不変）。版の `origin:'ai'`／`copySource:'ai'` が「AI 由来」の記録になるので、generated を消しても承認の効力の説明に要るものは残る [INFERENCE] |
| **`design/internal.aiCopy`** | **今は残す**（LIVE_DESIGN_DATA §8:288 のまま） | **要注意**: generated.copy と**同じ文言**（`designTask.ts:263`）。generated だけ消しても AI の文言はここに残る＝デザインでは削除の意味が薄い。**デザインを `internal` にする前に決める** → N-4（サイトマップの `internal` は止めない） |
| `aiUsage/{yyyymm}` | 残す | 件数・費用・`byUid` の鍵（uid）だけで本文を含まない。uid を鍵に持つ文書の保持は別の項目（本設計の範囲外。TODO に起票を提案）[SAFE ASSUMPTION] |
| Cloud Logging | 対象外 | worker は本文をログに出さない（`sitemapTask.ts:13`）。保持はログバケットの設定（既定 30 日 [INFERENCE]） |
| Anthropic 側 | 対象外 | 最大 30 日保持（`AI_REQUIREMENTS.md` Q-4）。こちらからは消せない |

---

## 3. 条件と保持日数

### 3.1 条件（[DECISION 案]。lead-architect の Review 対象）

```
対象 = collectionGroup('aiDrafts') の文書で
       パスが projects/{pid}/aiDrafts/{target}（target ∈ AI_DRAFT_PURGE_TARGETS）
       かつ generatedAt ≤ now − days(target)
```

- `days(target)` が未設定・不正（整数でない・1 未満・[TARGET] 400 超）の target は**削除しない**で ERROR ログ（他の target は続ける）。関門（§8）が internal / on の前にこれを止める
- 実行中の job（`job.state==='running'`）は**除外しない**。古い generated を消すだけで、worker の書き込みとは §5 の前提条件で衝突しない。worker の失敗経路は `state: ai.generated ? 'ready' : 'failed'`（`sitemapTask.ts:277`）を TX で読むので、削除の後の失敗は正しく `failed` になる [FACT: コード]
- 保持の上限の保証: **最長 days + 1 日（日次）＋滞留**。滞留は §6 の件数上限を超えたときだけ起き、ログで分かる

### 3.2 承認を条件にしない理由と、戻す場合

| 案 | 長所 | 短所 |
|---|---|---|
| **A. 生成からの日数だけ（推奨）** | 上限が保証される・案件文書を読まない（Read が半分）・未承認の放置も消える | 承認前に生出力が消える（中身を使う機能が無いので実害なし [FACT §0]） |
| B. 承認済み かつ 承認から N 日（旧設計） | 承認の前後で AI が何を出したか追える | 未承認の案件は永久に残る。案件の要約を毎回読む（Read 2 倍）。`reopen` で approved が外れると条件が揺れる |

法務が「承認まで（または承認後 N 日まで）残す」と結論したら、`planPurge` に「親案件の要約 `{target}.status==='approved'` かつ `approvedAt ≤ cutoff`」の判定を足す（親文書の get が 1 件増える）。データ形は変えない。

### 3.3 保持日数（法的な値は決めない）

| 変数 | 置き場 | 暫定値の提案（internal のみ） | 状態 |
|---|---|---|---|
| `AI_SITEMAP_RETENTION_DAYS` | `functions/.env.afro-cms-4a6ff` | **30** | **NEED CONFIRMATION（N-1）** |
| `AI_DESIGN_RETENTION_DAYS` | 同上 | 30（デザインを internal にするとき） | NEED CONFIRMATION（N-1） |

暫定 30 日の理由 [INFERENCE]: internal は admin かつ許可リストの試験案件（「社内の試験案件・合成データだけ」`LIVE_SITEMAP_AI.md:177`）。生出力は機能上いらないので短くて困らない。Anthropic 側の最大 30 日とそろう。法務の結論（案 90 日 `AI_REQUIREMENTS.md:194`）より短いので、後で法務の値に変えても「法務より長く持っていた」期間は生じない。短すぎる（例 7 日）と、試験中に AI が何を出したかの見直しができない。
**`on` の前に法務の結論の値へ置き換える**（§8.2 の G-5 で法務の記録と照合する案）。

---

## 4. 駆動部の比較（Firestore TTL / Scheduler＋関数 / 承認時）

| 観点 | **Scheduler＋`onSchedule`（推奨）** | Firestore TTL ポリシー | 承認時に遅延タスク（Cloud Tasks） |
|---|---|---|---|
| 消せる単位 | **項目**（generated・generatedAt だけ） | **文書ごと**。項目だけは消せない → generated を別文書（例 `aiDrafts/{kind}/outputs/{requestId}`）へ移すデータ構造の変更が要る。worker 2 本・`designRequest.ts:186`・`sitemap.ts:153` を直す | 項目 |
| 条件 | 任意（法務が承認条件を足しても対応できる） | 書き込み時に決めた時刻だけ | 承認の瞬間から。**未承認は消えない**。サイトマップの承認はクライアントの TX（Rules）でサーバーの入口が無い。Cloud Tasks の予約は最大 30 日先まで [INFERENCE: 公式の上限を要確認] で 90 日に届かない |
| 時間の精度 | 日次。上限は §3.1 | ベストエフォート（期限後しばらくして消える。公式は「通常 24 時間以内」[INFERENCE: 要確認]） | 予約どおり |
| 観測 | 実行ごとに件数のログ（§7）。失敗は ERROR | 実行ログが無い（Monitoring の削除件数の指標だけ [INFERENCE]）。**体制で「本番で実際に消えた」の確認例が無い**（`tech/firestore.md` T-023・T-073） | タスクごと |
| 試験 | `now` を注入して時刻を進めるテスト（エミュレータ） | エミュレータは TTL を動かさない [INFERENCE] → 時刻を進めるテストができない | 可 |
| 本番の準備 | **Cloud Scheduler API の有効化**（今は無効）・ジョブ 1 件・invoker の IAM・collection group の Index | TTL ポリシーの登録（gcloud か fieldOverride の `ttl` [INFERENCE: firebase-tools の対応を要確認]）。Timestamp 型の期限項目（T-023） | 既存のキュー機構 |
| デプロイ関門 | **今の形のまま**（`purgeAiDraftOutputs`・`AI_DRAFT_PURGE_TARGETS`。sec レビュー済み `deploy-firebase.mjs:249-377`） | 関門を作り直し（sec の再レビュー） | 作り直し |
| 継続費用 | Scheduler: 請求先アカウントあたり月 3 ジョブまで無料、超えたら 1 ジョブ月 $0.10 [INFERENCE: 公開単価。請求先の既存ジョブ数は UNKNOWN]。関数 月 30 回・Read は対象文書数・Write は削除件数（無料枠の内）→ **月 $0〜0.10** | $0（削除は通常の削除として課金。無料枠の内） | ほぼ $0 |

**推奨: Scheduler＋`onSchedule`。** TTL は費用が $0 だが、項目単位で消せないためデータ構造と 4 か所のコードを変えることになり、承認条件を後から足せず、実行の証拠が取れない。差は最大でも月 $0.10。承認時の遅延タスクは未承認の案件が漏れるので使わない。

---

## 5. 冪等・競合

| 項目 | 設計 |
|---|---|
| 冪等 | 削除した文書は `generatedAt` が無くなりクエリに出ない → 2 回目の実行は 0 件。決定的 ID・世代は要らない。**再生成すれば新しい `generatedAt` が付き、また N 日後に消える**（「次に同じものを作る場面」はこれで足りる） |
| 競合（読んだ後に worker が新しい generated を書く） | 1 文書ずつ `ref.update(patch, { lastUpdateTime: snap.updateTime })`（前提条件つきの更新）。違えば `FAILED_PRECONDITION` → **消さずに飛ばし、WARN `ai.purge.raced {projectId, target}`**（無音にしない）。新しい generated は次回の判定に回る |
| 重なった実行（再試行と手動実行など） | `maxInstances: 1`。それでも重なれば上と同じ前提条件で片方が raced になるだけ |
| TX | 使わない（1 文書 1 書き込みで、他の文書と原子性が要らない）。WriteBatch は 1 件の前提条件の失敗でまとめて失敗するので使わない |
| 対象の確認 | クエリの結果を**パスの正規表現** `^projects/[^/]+/aiDrafts/(sitemap\|design)$` と `AI_DRAFT_PURGE_TARGETS` で再確認。外れは `skippedNotTarget` に数える（要件定義書が将来 `generatedAt` を書いても消さない） |

---

## 6. 件数・上限・実行設定（[TARGET]。backend-engineer が `limits.ts` に定数で置く）

| 項目 | 値 | 理由 |
|---|---|---|
| スケジュール | `30 3 * * *`・`timeZone: 'Asia/Tokyo'` | LIVE_SITEMAP_DATA §7 のまま。利用の少ない時間 |
| クエリ | `collectionGroup('aiDrafts').where('generatedAt','<=',cutoffMin).orderBy('generatedAt').limit(100)`、`startAfter(最後の文書)` で次のページ | `cutoffMin` は対象のうち**最も短い日数**の期限。日数が長い対象の若い文書は `skippedYoung` に数えて飛ばす（対象 2 種・件数が小さいので 1 本のクエリで足りる） |
| 1 回の上限 | 100 件 × **10 ページ**（1,000 件） | 残りは翌日。超えたら WARN（§7） |
| 続きの位置（2026-11-30 Fix Batch F8・F5） | 上限に届いたら最後に読んだ `generatedAt`（ミリ秒）と一巡の開始時刻を `aiPurgeState/cursor`（`afterMs`・`cycleStartedMs`・`updatedAt` だけ。Admin SDK だけが書く。Rules に match なし＝クライアント不可）に残し、次の実行は `generatedAt >= afterMs` から読む。末尾に届いたらページが残る限り先頭へ戻って `< afterMs` まで読み、一巡したら消す | 消さない文書（対象外のパス・日数が長い対象の若い文書・日数が不正な対象）が先頭の 1,000 件を占めても、後ろの期限切れに届かなくなることがない。境目の文書は読み直す（冪等）。件数の前提（S-5）: 1 案件に sitemap・design 各 1 文書なので、一巡が 1 日で終わらないのは案件が数百件を超えてから [INFERENCE] |
| 書き込みの並列 | 同時 10 件 | 1 文書 1 秒 1 書き込みの推奨に触れない（各文書 1 回だけ） |
| 関数 | `region asia-northeast1`・`memory 256MiB`・`timeoutSeconds 300`・`maxInstances 1`・SA は全体既定 `afro-cms-functions@`（**Secret を結ばない**・AI worker の SA を使わない） | 1,000 件でも数十秒の見込み [INFERENCE] |
| 再試行 | Scheduler の `retryCount: 1`・`minBackoffSeconds: 600` [INFERENCE: firebase-functions v2 `ScheduleOptions` の項目名は導入版で確認] | 冪等なので再試行は安全。Index 不足のような恒久的な失敗は再試行で直らないので 1 回だけ。翌日の実行が本当の再試行 |
| 費用の見積（Confidence LOW・未計測） | 1 回の Read ≒ 期限を過ぎた対象文書数（＋若い文書）、Write ≒ 削除件数。案件数 × 2 種 ≦ 数百件/日 → 無料枠（Read 5 万/日）の内 | |
| 作り替えの閾値 | 1 回 1,000 件に届く日が 3 日続く／Read が 1 日 1 万を超える | `kind` 項目＋複合 Index で対象を絞る、または日数ごとにクエリを分ける |

### 6.1 Index（database-engineer）

`firestore.indexes.json` の `fieldOverrides` に**追加だけ**（既存の `approvals.at` は変えない）:

```json
{
  "collectionGroup": "aiDrafts",
  "fieldPath": "generatedAt",
  "indexes": [
    { "order": "ASCENDING",  "queryScope": "COLLECTION" },
    { "order": "DESCENDING", "queryScope": "COLLECTION" },
    { "order": "ASCENDING",  "queryScope": "COLLECTION_GROUP" }
  ]
}
```

- COLLECTION の 2 本は自動 Index の置き換え分（`tech/firestore.md:289-291`）。`arrayConfig` は generatedAt が配列でないので不要 [INFERENCE]
- **エミュレータの緑を根拠にしない**。Index を出した後、本番で**読み取りだけ**のクエリ（`limit(1)`）を 1 回投げて通ることを確かめる（KARTEA の `preflight-purge` と同じ。§10 R-3）

---

## 7. 観測（`docs/apps/afro-cms/operations/OBSERVABILITY.md` 相当へ。platform-engineer がアラートを作る）

| ログ | レベル | 項目（**本文・ページ名・文言は出さない**） |
|---|---|---|
| `ai.purge`（1 回に 1 行・成功時も必ず出す） | INFO | `status:'done'`・`targets`・`cutoff`（target ごとの ISO）・`scanned`・`purged`（target ごと）・`skippedNotTarget`・`skippedYoung`・`raced`・`pages`・`hitPageLimit`・`durationMs` |
| `ai.purge.doc` | INFO | `projectId`・`target`・`generatedAt`（削除の監査。1 回最大 1,000 行） |
| `ai.purge.raced` | WARN | `projectId`・`target` |
| `ai.purge`（滞留） | WARN | `status:'backlog'`（`hitPageLimit:true`） |
| `ai.purge`（設定） | ERROR | `status:'config-invalid'`・`target`（日数が未設定・不正） |
| `ai.purge`（失敗） | ERROR | `status:'error'`・`errorCode`（例: 9 = `FAILED_PRECONDITION` は Index 不足） |

- **停止の検知**（「エラーが無いのに動いていない」）: 実行の最後に `generatedAt ≤ cutoffMin − 2 日` の対象が残っていないかを先頭の 1 ページで確かめ、残っていれば WARN `ai.purge.overdue`。先頭のページが消さない文書で埋まって届かない場合に備え、§6 の一巡が 2 日を超えたら WARN `ai.purge.overdue`（`status:'slow-cycle'`・`cycleStartedAt`）も出す。加えて、ログベースのアラート「`ai.purge` の `status:'done'` が 48 時間ない」・「`ai.purge` の ERROR」[TARGET] を platform-engineer が作る
- ログのサービス名は `purgeaidraftoutputs`（小文字。`cloud-scheduler.md` T-004）
- 0 件の日が続くのは正常（件数が小さい）

---

## 8. デプロイ関門の変更（`scripts/deploy-firebase.mjs`）

### 8.1 現状と穴

| mode | 要件定義書 | サイトマップ | デザイン |
|---|---|---|---|
| internal | 関門なし | **関門なし（穴。TODO:117 と食い違う）** | 削除の配線（design） |
| on | 法務の記録ファイル | 行 `AI-SCOPE: sitemap`（**削除の配線なし**） | 行 `AI-SCOPE: design`＋削除の配線 |

### 8.2 変更（[DECISION 案]。関門の検出の本体は sec レビュー済みの関数を流用する）

| # | 変更 | 内容 |
|---|---|---|
| G-1 | 配線の検査を対象名の引数つきに | `checkAiDesignPurgeWiring(functionsDir, opts)` → `checkAiPurgeWiring(functionsDir, target, opts)`（`'design'` の固定 `:340`・`:349`・エラー文を引数に）。デザインは `checkAiPurgeWiring(dir, 'design')` を呼ぶ同等の薄い関数として残す（既存テストの名前を壊さない） |
| G-2 | サイトマップの internal / on | `checkAiSitemapLegalClearance` を `AI_SITEMAP_MODE ∈ {internal, on}` で `checkAiPurgeWiring(dir, 'sitemap', {purgeWiring})` を要求する形に。`on` はさらに今の `AI-SCOPE: sitemap`。off・未設定・不明な値は今どおり通す。`checkAiLegalClearance` から `purgeWiring` を渡す（`:171` は今 渡していない） |
| G-3 | 保持日数 | `AI_{SITEMAP\|DESIGN}_MODE ∈ {internal, on}` のとき、`AI_{SITEMAP\|DESIGN}_RETENTION_DAYS` が 1〜400 の整数でなければ止める（解釈は `purge.ts` の `parseRetentionDays` と同じ規則。関門は TS を import しないので同じ規則を JS で持ち、テストで一致を固定する） |
| G-4 | ログ | `main()` の `:435` に `AI_SITEMAP_MODE` と日数も出す |
| G-5（任意・lead 判断） | `on` で法務の値と照合 | 法務の記録に行 `AI-RETENTION: sitemap=<日数>`（`hasAiScopeLine` と同じ書式の規則）を要求し、env の値と一致しなければ止める。暫定値のまま `on` へ出す事故を防ぐ。**NEED CONFIRMATION（N-5）** |

### 8.3 関門で守れないこと（Runbook と Release GO で守る）

関門は手元のファイルしか見ない（`:6`）ので「本番で Scheduler が登録され、動いた」は確かめられない。また、削除関数の追加と mode の変更を 1 回で出すと、Scheduler API が無効なまま関数だけ失敗し、他の関数（mode=internal）は出てしまう恐れがある [INFERENCE: firebase-tools は関数ごとに作成の成否が分かれる]。よって**必ず 2 回に分ける**（§11 の順序）。gcloud を関門に入れる案は `:6` の方針に反するので採らない。

---

## 9. 未決事項

| # | 内容 | 分類 | 誰が |
|---|---|---|---|
| **N-1** | 保持日数の暫定値（internal・試験案件だけ）: **サイトマップ 30 日**（デザインも同じ）でよいか | **NEED CONFIRMATION**（ユーザー。法的な値ではない。`on` の前に法務の値へ置き換える） | ユーザー |
| **N-2** | 本番 `afro-cms-4a6ff` で **Cloud Scheduler API を有効化**し、ジョブ 1 件を置いてよいか（継続費用は月 $0〜0.10。請求先の既存ジョブ数で決まる） | **NEED CONFIRMATION**（ユーザー。CLAUDE.md 10章「継続的コスト」・本番の設定変更） | ユーザー → platform-engineer |
| **N-3** | 法務の「保持日数」は生出力（generated）だけか、採用・編集後の内容（`sitemap/internal`・版）にも及ぶか。承認まで残す必要があるか（§3.2 B） | **NEED CONFIRMATION**（LEGAL REVIEW REQUIRED。`on` の前提。internal は止めない） | ユーザー（法務） |
| **N-4** | デザインの `design/internal.aiCopy`（generated と同じ文言）を残すか、同じ日数で消すか（消すと「やり直し」で AI 文言を再利用できず、作り直しか規則の文言になる） | **NEED CONFIRMATION**（ユーザー＋lead。**デザインの internal の前に**。サイトマップの internal は止めない） | lead-architect → ユーザー |
| N-5 | G-5（`on` で法務の日数と env を照合）を入れるか | NEED CONFIRMATION（lead-architect） | lead-architect |
| N-6 | 対象を `['sitemap','design']` にする（P-8・Q-9 の変更） | NEED CONFIRMATION（lead-architect の Review。§1-2 の理由） | lead-architect |
| N-7 | 条件を「生成からの日数だけ」に変える（LIVE_SITEMAP_DATA §7・LIVE_DESIGN_DATA §8 の変更） | NEED CONFIRMATION（lead-architect の Review） | lead-architect |
| S-1 | `purgedAt` は「最後に削除した時刻」で、次の生成でも消さない（worker を変えない） | SAFE ASSUMPTION | — |
| S-2 | `state`・`updatedAt/By`・`inputHash`・`configHash` は変えない | SAFE ASSUMPTION（§2.1） | — |
| S-3 | 実行中の job を除外しない（前提条件つき更新で衝突しない） | SAFE ASSUMPTION（§3.1・§5） | — |
| S-4 | `aiUsage` の uid 鍵の保持は本設計の範囲外（TODO へ起票） | SAFE ASSUMPTION | — |
| S-5 | 件数・再試行・timeout の値（§6） | SAFE ASSUMPTION（[TARGET]。実測で見直す） | — |
| U-1 | `onSchedule` の Scheduler ジョブが使う OIDC の SA と、関数（Cloud Run）の invoker の設定 | INVESTIGATION REQUIRED（platform-engineer。デプロイ後に `gcloud run services get-iam-policy purgeaidraftoutputs` で members を記録。`allUsers` が無いこと） | platform-engineer |
| U-2 | Firestore の PITR（誤削除の復元手段）の有無 | INVESTIGATION REQUIRED（platform-engineer） | platform-engineer |
| U-3 | firebase-functions の導入版での `ScheduleOptions` の項目名（retryCount 等）と、firebase-tools がデプロイ時に Scheduler API を自動で有効化しようとするか | INVESTIGATION REQUIRED（backend-engineer / platform-engineer） | — |

**サイトマップを internal にする前の、本書以外の関門**（参考。`docs/TODO.md`）: 裸のドメインの方針（`:107`・security-engineer）、自由記述の人名の方針（`:118`・security-engineer）、Anthropic の利用上限の確認（`:119`・platform-engineer）。本書の削除ジョブだけでは internal にできない。

---

## 10. テスト計画（実装者が追加し、qa-engineer が確認）

| # | 層 | 観点 |
|---|---|---|
| T-P1 | 単体（`purge.ts` の純関数） | `parseRetentionDays`（未設定・空・小数・0・401・`'30 '`）・期限の計算・パスの判定（sitemap/design のみ・requirements と他の階層は外れ）・patch の形（generated・generatedAt の削除と purgedAt だけ） |
| T-P2 | エミュレータ（`tests/functions/ai-draft-purge.test.mjs`。**`now` を注入して時刻を進める**） | 期限を過ぎた sitemap・design だけ generated・generatedAt が消え、`state`・job・quota・usage・lastError・inputHash・`sitemap/internal`・`design/internal`・版・承認・`aiUsage` は**バイト単位で同じ**。期限前は残る。`generatedAt` を持たせた requirements の文書も消えない |
| T-P3 | 同上 | 2 回目の実行は 0 件（冪等） |
| T-P4 | 同上 | 競合: クエリの後・書き込みの前に文書を更新するフックを注入 → 消さずに `raced`・WARN。新しい generated は残る |
| T-P5 | 同上 | ページ: 250 件・ページ 100・上限 2 ページで注入 → 200 件削除・`hitPageLimit`・WARN、次の実行で残り 50 |
| T-P6 | 同上 | 日数が不正な target は消さず ERROR、もう一方の target は続ける |
| T-P7 | 回帰（既存の単体） | 削除後の文書で `sitemapAiDraftOf` が running/failed/kept とも false（失敗表示にならない）。`requestDesignCopy` が reused を返さず queued（上限に数える）。削除後に worker が失敗すると `state:'failed'` |
| T-P8 | 関門（`tests/rules/deploy-guard.test.mjs`） | サイトマップ internal: 配線なし → 拒否／src だけ・lib が古い → 拒否／src と lib に `'sitemap'` → 通る／日数なし・不正 → 拒否。サイトマップ off → 配線なしでも通る（今の挙動）。デザイン: 対象に `'design'` が無い → 拒否（既存）・日数の検査。コメントアウトした配線は数えない（既存 DT-27）。G-3 の JS 規則と `parseRetentionDays` の一致（同じ表で両方を試す） |
| T-P9 | 本番（読み取りだけ。database-engineer） | Index を出した後、本番で §6 のクエリを `limit(1)` で 1 回 → エラーにならない。**エミュレータの緑は根拠にしない** |
| T-P10 | 本番（Release GO。platform-engineer） | `gcloud scheduler jobs list --location asia-northeast1 --project afro-cms-4a6ff` が 1 件（`firebase-schedule-purgeAiDraftOutputs-asia-northeast1`）・`jobs run` → **30 秒以上待って** describe → 関数のログに `ai.purge status:'done'`（`scanned` は 0 でよい）・invoker の members（U-1） |
| 完了条件（配線） | Grep | `purgeAiDraftOutputs` の呼び出し元＝Scheduler 1 件（T-P10）、`AI_DRAFT_PURGE_TARGETS` の file:line、`src/index.ts` の export の file:line を backend-engineer から受け取るまで完了としない |

---

## 11. 出す順と Rollback

| 段 | 出す | 確認 | Rollback |
|---|---|---|---|
| **2a** | `firestore:indexes`（§6.1 の追加だけ） | Index が READY・T-P9 | fieldOverride は残してよい（害なし）。外すときは COLLECTION 側の自動 Index に戻ることを確認 |
| **2b** | （N-2 の承認後）platform-engineer が Cloud Scheduler API を有効化 | API が有効 | 無効化（ジョブが無ければ影響なし） |
| **2c** | `functions`（削除関数。**mode は off のまま**、`AI_SITEMAP_RETENTION_DAYS` を設定） | T-P10・ログ | **ジョブの一時停止** `gcloud scheduler jobs pause firebase-schedule-purgeAiDraftOutputs-asia-northeast1`（デプロイ不要で即時）→ 必要なら関数の export を外して再デプロイし、残ったジョブを list で確認（関数を消してもジョブが残ることがある `cloud-scheduler.md` T-003） |
| **internal** | `functions`（`AI_SITEMAP_MODE=internal`＋許可リスト。関門 G-2・G-3 が通る） | `gcloud run services describe` で値を記録（Runbook §6.2） | `AI_SITEMAP_MODE=off` に戻して再デプロイ（関門は off に配線を要求しない）。**削除ジョブは止めない**（既にできた generated を消し続ける） |
| `on` | 法務の記録（`AI-SCOPE: sitemap`、G-5 を入れるなら `AI-RETENTION`）＋日数を法務の値へ | — | `internal` へ |

- **消えた generated は戻らない**（期限削除の性質）。PITR が有効なら期間内は復元の余地がある（U-2）
- 関門のコード（G-1〜G-3）は**戻さない**（戻すと削除なしで internal にできてしまう）
- データ移行なし（既存の文書に項目を足さない。削除の対象が無ければ何もしない）

---

## 12. 実装単位と書き込み範囲

| 単位 | 担当 | 書き込み範囲（これ以外は変えない） | 依存 |
|---|---|---|---|
| **P1** 削除関数 | backend-engineer | `functions/src/ai/purge.ts`（新規。**`import type` 以外の import をしない**＝関門が `lib/ai/purge.js` を単体で require する `deploy-firebase.mjs:296-328`。`AI_DRAFT_PURGE_TARGETS`・`parseRetentionDays`・`isPurgeTargetPath`・`purgePatch`・`runPurge(deps)`。`db`・`now`・`deleteField`・`serverTimestamp`・`log`・`env` は注入）、`functions/src/ai/limits.ts`（`AI_PURGE` 定数の追加だけ）、`functions/src/ai/index.ts`（`makePurgeFunctions` の追加だけ。`onSchedule` はここで import）、`functions/src/index.ts`（`export const { purgeAiDraftOutputs } = …` の 1 行追加）、`tests/functions/ai-draft-purge.test.mjs`（新規。T-P1〜T-P6）、既存単体への T-P7 の追加 | なし |
| **P2** Index | database-engineer | `firestore.indexes.json`（fieldOverride の追加だけ）。本番の読み取り確認（T-P9）の手順と結果の記録 | なし（P1 と並行可） |
| **P3** 関門 | backend-engineer（U-F2 の型の持ち主） | `scripts/deploy-firebase.mjs`（G-1〜G-4。G-5 は N-5 の後）、`tests/rules/deploy-guard.test.mjs`（T-P8） | P1 の `parseRetentionDays` の規則（表で一致を固定）。ファイルは重ならないので並行可 |
| **P4** 運用 | platform-engineer（N-1・N-2 の承認後） | `functions/.env.afro-cms-4a6ff`（`AI_SITEMAP_RETENTION_DAYS` の追加。mode は 2c では変えない）、`docs/operations/RUNBOOK_FIREBASE.md`（§11 の順序・停止手順・T-P10）、Scheduler API の有効化・invoker の確認（U-1）・アラート（§7）・PITR の確認（U-2） | P1〜P3 のマージ後 |
| **P5** 文書 | data-backend-architect（lead の Review 後） | `docs/design/LIVE_SITEMAP_DATA.md` §6・§7・§12 UK-3、`docs/design/LIVE_DESIGN_DATA.md` §7・§8（条件の変更・本書への参照）、`docs/TODO.md:105・117`（関門の状態・N-1〜N-4）、`docs/CHANGELOG.md` | N-6・N-7 の判定後 |

- P1・P2・P3 は書き込み範囲が重ならない（`/parallel-dev` の単位にできる）。P4 は本番操作なのでユーザーの承認（N-1・N-2）の後
- security-engineer: P3 の関門（sec H-2・r2-M-1 の前提を崩していないか）と、§2.2 の保持の範囲（N-3・N-4）を確認
- qa-engineer: T-P2〜T-P8 の実行結果（件数つき）と T-P10 の記録を確認

---

## 13. 決定記録（2026-11-30）

| # | 決定 | 決めた人 | 理由 |
|---|---|---|---|
| N-1 | `AI_SITEMAP_RETENTION_DAYS=30`（internal・試験案件の間の暫定値。`on` の前に法務の値へ置き換える）。デザインも internal にするときは 30 | ユーザー（2026-11-30 回答） | §3.3 の理由 |
| N-2 | 本番 `afro-cms-4a6ff` で Cloud Scheduler API を有効化し、ジョブ 1 件を置いてよい（月 $0〜0.10） | ユーザー（2026-11-30 回答） | 実行は P4（platform-engineer）・Release GO の後 |
| N-3 | 未決のまま（LEGAL REVIEW REQUIRED）。internal は止めない・`on` の前提 | — | — |
| N-4 | 未決のまま（デザインの internal の前に決める）。今回はサイトマップの internal だけ | — | 今回の範囲外 |
| N-5 | G-5 は今回入れない。`on` の前の条件として `docs/TODO.md` に残す | lead-architect | 今回は internal だけで `on` に出ない。法務の記録の書式が未決 |
| N-6 | 対象を `['sitemap','design']` にする（承認） | lead-architect（Plan Review） | §1-2。デザインの既存ゲート DS-23 と同じ関数で守れる |
| N-7 | 条件を「生成からの日数だけ」に変える（承認） | lead-architect（Plan Review） | §1-4 (a)(b)(c)。承認を条件にすると未承認の生出力が永久に残る |
