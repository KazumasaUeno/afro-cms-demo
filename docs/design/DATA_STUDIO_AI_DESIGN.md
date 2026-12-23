# データ設計: デザインスタジオのページごと AI 3 案（段階 1）

- **Status: DRAFT（data-backend-architect 版。Data Design Review（lead-architect）前）** / 2026-12-11（2026-12-23: 出口の変更を冒頭の注記に追記）
- 入力: `PLAN_STUDIO_AI_DESIGN.md` §4.1・§4.2（ユーザー決定＝拘束）、`REQ_STUDIO_AI_DESIGN.md`（AC-01〜50）、`IMPACT_STUDIO_AI_DESIGN.md`
- ラベル: [FACT]（file:line）/ [INFERENCE] / [UNKNOWN] / [DECISION ユーザー] / [DECISION 提案 DBA]（lead-architect の承認待ち）/ [TARGET]
- 範囲外: 段階 2（版への写し・ポータル）、ライブ提案の挙動・上限の変更

> **2026-12-21 の変更（0.74.0 F2。この節が本文より優先）**: スタジオのデザイン生成は **Stitch をやめ image2html（Claude＋Gemini）** にした。本文の「Stitch」は、次のように読み替える。
> - 出口: `STUDIO_LIVE_OPTS = { provider: 'image2html' }`。Stitch の鍵は worker に渡さない（Secret は `ANTHROPIC_API_KEY`・`GEMINI_API_KEY` だけ）[FACT:code functions/src/studioAi/index.ts:29] [FACT:code functions/src/studioAi/index.ts:34]
> - 費用: 呼び出しごとの最悪値で予約する（`image2htmlWorstJpyPerCall`。0＝画像モデル・1＝HTML 化・2〜＝作り直し）。`PRESENT_STITCH_JPY_PER_SCREEN` の単価は使わない [FACT:code functions/src/studioAi/index.ts:79]
> - 天井: 予約・ログ・帳簿のコード上の名前は `stitch`・`stitchUnits` のまま残る。1 回の呼び出しを 1 単位として、`presentUsage/{m}.stitchUnits`（present と共有の 300）に引き続き数える [FACT:code functions/src/studioAi/worker.ts:433] [FACT:code functions/src/present/task.ts:103]
> - 画像: 今のサイトのロゴ・写真だけを添付する（最大 7 枚。法務 `AI-SCOPE: present-image2html` を 12-21 のユーザー決定でスタジオにも適用）。Stitch の画像 URL の取得は使わない [FACT:code functions/src/studioAi/worker.ts:420]
> - worker: memory **2GiB**（§8 の 1GiB から変更）・timeout 720s・dispatchDeadline 780s・maxInstances 3 [FACT:code functions/src/studioAi/index.ts:36]
> - デプロイ関門（§12）の `STITCH_API_KEY` の検査は、スタジオでは不要になった [INFERENCE: worker の Secret に STITCH が無い。関門の現行の検査項目は `scripts/deploy-firebase.mjs` を正とする]
> - 本文の Stitch 固有の記述（poll も 1 単位・1 案 約 32 単位・Stitch 側のプロジェクトは消せない F-14・D-2）は、image2html では当てはまらない。経緯として残す
> - 経緯: `docs/CHANGELOG.md` 0.74.0、体制側 `aws-migration/PLAN_FIREBASE_PREP.md` r2 §9（F2）

## 0. 結論

1. **サイトマップの文書には何も足さない**（A1 [DECISION ユーザー §4.2]）。`sitemapRules`・`cleanDiagram`・contentHash・版は変更なし → IMPACT §0.1〜0.4 の危険（全案件の保存・依頼が止まる）は発生しない
2. 新しい保存先はすべて `projects/{pid}/studioAi*` の 4 コレクション＋全体の `studioUsage`（数値だけ）。**案件の削除＝この 4 つの再帰削除**で完結する
3. INV-1 は解決: 改善後ノードの id は編集で保たれる（§3）。pageKey＝改善後ノード id
4. 費用の台帳は present の `cost.ts` を「帳簿（パスと上限）の注入」へ挙動不変で分離して流用する。**円は別帳簿、Stitch の単位は `presentUsage/{yyyymm}.stitchUnits` を共有の天井（300）として両方が数える**（§7）
5. 案件の月上限・スタジオの Stitch 内枠は**作らない** [DECISION ユーザー §4.2]。代わりに観測（ログと 80% の通知）を置く（§7.4）
6. 時間による削除はしない [DECISION ユーザー §4.2]。デプロイ関門は「保持日数」ではなく「案件削除の配線」を要求する新関門に分ける（§12）

## 1. Source of Truth

| データ | 正（SoT） | 複製（4 分類） | 同期 |
|---|---|---|---|
| 印（デザインを作る） | `projects/{pid}/studioAi/targets` の `overrides`（既定と違う値だけ） | なし。既定値は kind から計算（保存しない） | — |
| 案の型（スタイルロック） | `projects/{pid}/studioAi/style` | run の `styleVersion`（**履歴スナップショット**: 生成時の版の記録） | 書かない（不変の記録） |
| ページの状態・前提 | `projects/{pid}/studioAiPages/{pageKey}` | run の状態（**派生**: finalize TX で同時に書く） | 同一 TX |
| 案の HTML | `.../studioAiPages/{pageKey}/studioAiVariants/{variant}-{a|b}` | なし（段階 2 で版へ写すのは**スナップショット**） | — |
| 要件の整理・今のページの本文 | `.../studioAiPages/{pageKey}/studioAiParts/brief` | なし | — |
| 実行（run）・予約 | `projects/{pid}/studioAiRuns/{runId}`・`.../studioAiReservations/{callKey}` | — | — |
| 円・単位の月合計 | `studioUsage/{yyyymm}`・`studioUsage/{yyyymm}/byProject/{pid}` | 予約の合計の**集計キャッシュ**（present と同じ。cost.ts:133-134） | 予約と同一 TX の increment |
| Stitch の月の天井 | `presentUsage/{yyyymm}.stitchUnits`（**アカウント共有の天井**） | `studioUsage/{yyyymm}.stitchUnits`（内訳。集計キャッシュ） | 同一 TX |
| フラグ・許可リスト | `functions/.env.<projectId>` の params | 画面の表示可否は callable の応答（クライアントで判断しない） | 呼ぶたびに読む |

- 現在の前提（サイトマップの承認版・要件定義書の承認版・回答の editSeq）の正は既存の文書のまま（`functions/src/design/common.ts:163-181`）。スタジオは**読むだけ**で、写しを持たない（basis はその時点の記録）

## 2. コレクションと文書の形

すべて書き込みは Admin SDK（callable・worker）だけ。数値の上限は [TARGET]。

### 2.1 `projects/{pid}/studioAi/targets`（印。A1）

```
{ schemaVersion: 1,
  overrides: { [pageKey]: boolean },   // 既定と違う値だけ。最大 SITEMAP_LIMITS.pages 件
  seq: int,                            // 楽観ロック（expectSeq）
  sitemapRevisionSeen: int | null,     // どの版を見て決めたか（記録。判定に使わない）
  updatedAt: Timestamp, updatedBy: uid }
```
- 文書が無い＝全ページ既定（home/section/new/cta=on、page=off [DECISION ユーザー NC-2]）。**移行なし**（AC-07）
- 変更記録は `projects/{pid}/studioAiTargetLog/{autoId}`: `{ pageKey, on: boolean|null(既定へ戻す), by, at, seq }`。お客様の見る approvals・cmsEvents へは書かない（AC-10）

### 2.2 `projects/{pid}/studioAi/style`（案の型）

```
{ schemaVersion: 1, version: int,          // 作り直すたびに +1 → 全ページ stale（AC-36）
  variants: { minimal|creative|premium: { palette: ['#RRGGBB' ×≤5], font: 'sans'|'serif'|'rounded', mood: string(≤200), motion: 'low'|'mid'|'high' } },
  source: { answersSeq: int, siteStyle: 'used'|'none' },
  createdAt, createdBy }
```
- 最初の run の brief 段で `tx.create`（既にあればそれを使う＝2 回目以降の run は同じ型）

### 2.3 `projects/{pid}/studioAi/lock`（案件ごと同時 1 ページ・回数制限）

```
{ activeRunId: string|null, activePageKey: string|null, lockUntil: ms|null,
  startsByHour: { 'yyyy-mm-ddThh': int } }   // 直近 2 時間分だけ残す（書くたびに古いキーを消す）
```
- `lockUntil` = 開始時刻 + 900 秒 [TARGET]（brief lease 180 + variant lease 600 + 投入の余裕 120。`presentContract.ts:40-45`）

### 2.4 `projects/{pid}/studioAiPages/{pageKey}`（ページの状態。表示の主文書）

```
{ schemaVersion: 1, pageKey,
  status: 'running'|'ready'|'partial'|'failed',   // 文書が無い＝none
  runSeq: int, lastRunId: string,
  basis: { sitemapRevision, sitemapContentHash, nodeHash, reqRevision, answersSeq, styleVersion, siteText: 'read'|'none'|'failed' },
  variants: { minimal|creative|premium: {
      cur: 'a'|'b'|null, prev: 'a'|'b'|null, curGen: int|null, prevGen: int|null,
      last: 'queued'|'generating'|'checking'|'ready'|'failed', errorCode: string|null, checkStatus, leaseUntil: ms|null } },
  lastRunJpy: int, updatedAt, updatedBy }
```
- 1 文書は数 KB。HTML は入れない（C-04 解決どおり）

### 2.5 `.../studioAiPages/{pageKey}/studioAiVariants/{variant}-{a|b}`（案の HTML。1 案 1 文書）

```
{ variant, slot, gen: int(=page.runSeq), runId, html: string(安全化＋CSP 済み ≤300KB), bytes, htmlSha256,
  checkStatus, checkCodes: string[], basis: {…2.4 と同じ}, styleVersion, createdAt, createdBy }
```
- **2 スロット交互**: 成功した案は「今 cur でない方」のスロットへ書き、同じ TX で page の cur/prev を入れ替える → 前回の案 1 世代だけ残る（REQ §11.6）。コピー（300KB の読み直し）をしない。失敗した案は何も書かない（前の案が残る＝AC-33）
- 300KB 超: スクリーンショットは保存しない。案は `failed`（`too-large`）[DECISION 提案 DBA。OQ-10 の既定どおり]。1 文書 1 MiB の上限に対して 300KB＋数 KB
- `bytes`・`htmlSha256` は段階 2 で版へ写すときの照合用

### 2.6 `.../studioAiPages/{pageKey}/studioAiParts/brief`（CONFIDENTIAL）

`{ runId, basis, brief: {...}, siteText: string(redact 済み ≤12,000字)|null, siteTextAt, createdAt }`。「失敗した案だけやり直す」は前提が同じならこれを再利用し Claude を呼ばない。

### 2.7 `projects/{pid}/studioAiRuns/{runId}`（実行の記録。本文を持たない）

```
{ pid, pageKey, by: uid, requestId, createdAt, gen: int(=page.runSeq),
  scope: 'all'|'failed', variants: ['minimal',…],            // 作る案
  state: 'queued'|'brief'|'variants'|'ready'|'partial'|'failed'|'deleting',
  errorCode, execToken: string|null, leaseUntil: ms|null,     // brief 段の実行権
  v: { [variant]: { status, attempt, execToken, leaseUntil, errorCode } },
  basis: {...}, styleVersion, spentJpy: int, reservedJpy: int }
```
- `studioAiRuns/{runId}/studioAiReservations/{callKey}`: present と同じ形（`presentContract.ts` PresentReservationDoc。`expireAt` は持たない＝TTL なし）

### 2.8 `studioUsage/{yyyymm}`・`studioUsage/{yyyymm}/byProject/{pid}`（全体・数値だけ）

`{ spentJpy, reservedJpy, stitchUnits }`。案件の削除でも消さない（会計の根拠。氏名・本文なし。pid は不透明な ID）。

## 3. pageKey（INV-1 の結論）

[FACT] 改善後ノードの id は編集で変わらない:
- 編集は data だけを差し替え id を保つ（`src/features/sitemap/SitemapView.tsx:116-117`）、保存形への変換も id を写す（同 `:23`、`src/shared/ai/sitemapRules.ts:233-234`）、版文書も同じ組み直し（`functions/src/sitemap/version.ts:15-17,42`）
- 新しいページは `a-${Date.now().toString(36)}`（`SitemapView.tsx:123`）、トップは固定の `a-home`（`functions/src/sitemap/edits.ts:27`）

[FACT] id が変わる・意味が変わる経路:
- ページの削除→追加（新しい id）→ 古い案は「サイトマップに無いページ」に並ぶ（REQ §6.5。孤児だが案件削除で消える）
- AI によるサイトマップの作り直し（`a-${p.key}`、`functions/src/ai/sitemapPostprocess.ts:99,162`。本番は `AI_SITEMAP_MODE=off`）。同じ key が別のページに付く可能性 → **nodeHash の不一致で stale** になるので取り違えは表示で分かる

決定 [DECISION 提案 DBA]:
- `pageKey` = 改善後ノード id。検査は `^a-[a-z0-9-]{1,40}$`（`SITEMAP_NODE_ID_RE` の `a-` 側。`sitemapRules.ts:91`）。pins の `DESIGN_PIN_PAGE_KEY_RE`（IMPACT §0.5）にも合う
- 生成時は「承認版 `sitemapVersions/r{approvedRevision}` の after に存在し、印が on」をサーバーが TX で確認（AC-06）

## 4. 前提（basis）と古さ

- `nodeHash` = sha256(canonicalJson({ v:1, id, label, path, kind, reason, children: [{label, path}…接続の順] }))。**position は入れない**（配置を動かしただけで stale にしない）
- 共有の純関数 `studioPageCanon(after, pageKey)` を `src/shared/ai/` に置く（gen-ai-shared で functions へ写す）。サーバーは node:crypto、画面は SubtleCrypto で同じ hex を作る
- stale の判定（画面。保存しない）: `nodeHash` ≠ 今の承認版のノード、または `reqRevision` ≠ 承認版、または `answersSeq` ≠ 今の editSeq、または `styleVersion` ≠ `style.version`、またはサイトマップの承認が外れている
- **サイトマップ全体の contentHash・revision の違いだけでは stale にしない**（AC-13「他のページの変更だけでは stale にならない」）。`sitemapContentHash` は記録だけ
- 既存の `sameDesignBasis`（`functions/src/design/common.ts:188-195`。AI 文言用）とは別物。互いに影響させない
- 「失敗した案だけやり直す」は今の前提が page.basis と同じときだけ許す（違えば `basis-changed` で「全部作り直す」を促す。ページ内で前提が混ざらない）

## 5. 冪等性の鍵（世代を含める）

| 対象 | 鍵 | 保持 | 2 回目の応答 |
|---|---|---|---|
| run の開始 | `runId` = base64url(sha256(`${pid}|${pageKey}|${requestId}`)).slice(0,22)。requestId は画面がクリックごとに作る（`^[A-Za-z0-9_-]{16,64}$`） | run と同じ | 同じ requestId → 同じ runId を `reused:true` で返す（予約・投入しない）。別の requestId で running → `page-running` / `project-busy` |
| Cloud Tasks のタスク | id = sha256(`studio:${pid}:${runId}:${stage}:${variant}:${attempt}`)（present の `presentTaskKey` と同じ方式。`functions/src/present/index.ts:62-63`） | Cloud Tasks の重複排除期間 | `task-already-exists` → **warn ログで鍵を出す**（`present/task.ts:233-238` と同じ。無音にしない） |
| 予約 | callKey = `studio_${runId}_${stage}_${variant}_${attempt}_${call}_${n}`（`CALL_KEY_RE`、`cost.ts:111`） | run と同じ | open なら再利用、settled/charged なら `bad-state`（`cost.ts:220-223`。二重支出しない） |
| 案の書き込み | page.runSeq（世代）＋ run の execToken | — | `run.gen < page.variants[v].curGen` または token 不一致 → 書かずに `studio.write.discarded`（warn・鍵つき） |
| 印の保存 | `expectSeq` | — | seq 不一致 → `conflict`（再読込を促す） |
| 案の型の作成 | 文書の存在（`tx.create`） | 案件と同じ | 既にあれば既存を使う（info ログ） |

**「正常として捨てる」分岐はすべて warn ログ（pid・runId・鍵・理由のコード）を出す。** 無音の return を禁止する。

## 6. run の状態・lease・片付け（REQ 項目 21）

### 6.1 状態

run: `queued → brief → variants → ready | partial | failed`、どこからでも `deleting`（ページ削除・案件削除）。案: present と同じ `queued/generating/checking/ready/failed`（`presentContract.ts:147`）。ページの status は finalize の TX で run と同時に書く（3 案そろって ready、1〜2 で partial、0 で failed）。

### 6.2 TX 境界（外部 API は TX の外）

1. **start（callable）TX**: project・account・承認版のサイトマップ・targets・lock・page を読む → 検査 → run 作成・lock 取得・page.status=running・runSeq+1 を書く。**TX の後で**タスク投入。投入に失敗したら補償 TX（run failed `unavailable`、lock 解放、page を前の状態へ）
2. **brief（worker）**: 実行権 TX（token・lease 180s）→ 予約 TX → Claude（TX 外）→ 精算 TX → 結果書き込み TX（parts/brief・style の create・3 案の task 投入は TX 後）
3. **variant（worker）**: 実行権 TX（lease 600s）→ Stitch の各呼び出しの前に予約 TX → Stitch（TX 外）→ 精算 → 安全化・CSP → **書き込み TX**（案の文書＋page の cur/prev 入れ替え＋run.v の更新＋finalize ＋最後の案なら lock 解放）
4. 途中失敗の正しい状態: 案ごとに独立（他の案は続ける）。送信後の失敗は最悪値で計上、送信前は戻す（`cost.ts:273-288` と同じ）

### 6.3 lease と片付け

- 各案の開始前と書き込み前に project の `archived` を読み、true なら止める（open の予約は最悪値、案は書かない、page failed `archived`。AC-47）
- 片付け `expireStudioRun(pid, runId)`: present の `expireStale`（`present/task.ts:185-227`）と同じ規則で lease 切れの段を failed（`lease-expired`）にし、その段の open の予約を最悪値で計上、全部終わっていれば finalize・lock 解放
- 呼び出し元（駆動部）:
  1. start の TX の前: その案件の `lock.activeRunId` が `lockUntil` を過ぎていれば片付けてから進む
  2. **定期: 既存の毎日の `purgeAiDraftOutputs`（`functions/src/ai/index.ts:206-223`、03:30 JST）の中に 1 段足す** [DECISION 提案 DBA。Cloud Scheduler のジョブを増やさない]。collectionGroup(`studioAiRuns`) where state in [`queued`,`brief`,`variants`] limit 50 → lease 切れだけ片付け。ログ `studio.sweep`（件数）
  3. 画面: lease の時刻を過ぎたら文書が変わらなくても失敗表示（AC-21）
- 定期を毎日にする理由: open の予約が残って困るのは `reservedJpy` の表示だけ（Stitch の単位は予約時点で天井に数え、lease 切れの計上でも戻らないので、片付けの遅れで天井は変わらない）。**配線の確認（関数から本当に呼ばれているか）を引き渡し条件にする**

## 7. 費用の台帳

### 7.1 present の cost.ts の分離（挙動不変）

[FACT] 今の台帳はパスと上限が固定（`functions/src/present/cost.ts:16-25,131-135,155-157,211-227`）。

- `createFirestoreLedger(db, { book })`、`chargeOpenInTx(tx, db, runId, opts, book)` に「帳簿」を注入する。`book` = { runPath(runId), reservationPath(runId, callKey), reservationsOf(runRef), usagePaths(monthKey)[], caps: { runJpy, monthJpy: number|null, stitchMonthUnits }, stitchCeilingPath(monthKey), logPrefix }
- **present の既定の帳簿 `PRESENT_BOOK` は今と同じ値**（パス `presentRuns`… / 上限 `PRESENT_CAPS` / 天井＝`presentUsage/{m}`＝usage と同じ文書なので読み書きは 1 回のまま / ログ名 `present.ledger.*` のまま）。省略時は PRESENT_BOOK
- 単独コミットにし、present のテスト（`tests/functions/present-*.test.mjs` 16 本・`tests/rules/present*.test.mjs`・IMPACT §4）を**変更なしで**全件 green にする。`functions/lib/present/cost.js` の export 名は残す

### 7.2 スタジオの帳簿 `studioBook(pid)`

| 項目 | 値 |
|---|---|
| run・予約 | `projects/{pid}/studioAiRuns/{runId}`・`…/studioAiReservations/{callKey}` |
| usage（円と単位を足す） | `studioUsage/{m}`・`studioUsage/{m}/byProject/{pid}` |
| run の上限 | ¥1,000（`PRESENT_CAPS.runJpy` と同じ値だが別定数 `STUDIO_CAPS.runJpy` [DECISION ユーザー]） |
| 月の円の上限 | **null（判定しない）** [DECISION ユーザー §4.2] |
| Stitch の天井 | `presentUsage/{m}.stitchUnits` ＋ 予約の単位 ≤ 300。予約 TX で `presentUsage/{m}.stitchUnits` にも increment（円のフィールドには触らない）。戻し（送信前の失敗）は両方から decrement |
| 単価 | present の params（`PRESENT_JPY_PER_USD`・`PRESENT_STITCH_JPY_PER_SCREEN`）を共有。不正なら呼ばない（`cost.ts:61-74`。AC-27） |

### 7.3 共有の天井をどこに置くか（理由）

| 案 | 内容 | 判定 |
|---|---|---|
| **S1（採用提案）** | 天井の数を `presentUsage/{m}.stitchUnits` 1 か所にし、スタジオも足す | present のコードは変わらず、present の判定（`cost.ts:227`）が自動で合計を見る＝**ユーザーの「アカウント全体で共有」どおり**。present が先に天井に当たりうる＝運用で監視（§7.4） |
| S2 | スタジオだけが合計を見て、present は自分の分だけ見る | present は守られるが合計が最大 600 まで行き、「300 共有」に反する。present の優先＝実質の内枠でユーザーが退けた形に近い → 不採用 |
| S3 | 中立の `aiStitchUsage/{m}` を新設し両方が見る | present のコード変更（挙動変更）が要る → 段階 1 では不採用 |

- AC-26 の改訂を RA へ依頼: 「円は互いに影響しない／Stitch の単位は合計 300 を超える予約を両方で拒否／**内枠は無い**」。AC-25・AC-29 の「¥5,000」は §4.2 で撤回 → AC-25 は削除、AC-29 は「今月 ¥x（上限なし）」へ

### 7.4 観測（上限ではなく通知）[DECISION 提案 DBA]

- スタジオの予約 TX は、天井の値が 150・240・300（50%・80%・100%）をまたいだときだけ `ai.stitch.ceiling` を warn（`{ monthKey, units, source:'studio' }`）
- 毎日のジョブ（§6.3-2）で `presentUsage/{m}.stitchUnits` と `studioUsage/{m}.stitchUnits` を読み `ai.stitch.monthly`（合計・スタジオ分・present 分＝差）を info、240 以上なら warn。**present がまたいだ場合もこれで分かる**（present のコードを変えない）
- platform-engineer へ: `ai.stitch.ceiling` / `ai.stitch.monthly` severity=WARNING のログベース通知を管理者メールへ（新規の継続費用なし）
- 実質の月の上限: 案件の月上限は無いが、Stitch の円は天井 300 × ¥50 = ¥15,000/月（present と合算）で頭打ち。Claude 分は 1 run の ¥1,000 に含まれ、回数は 1 時間 10 回・案件ごと同時 1 ページで抑える [INFERENCE: `functions/.env.afro-cms-4a6ff:19` の単価と `presentContract.ts:20` から]

## 8. キュー

- [DECISION 提案 DBA] **新しいタスク関数 `studioAiTask`**（present の `presentRunTask` を流用しない: present の handler と payload 検査を変えずに済み、present の同時実行枠 4（`present/index.ts:41,98-100`）を取り合わない）
- 設定: SA `AI_WORKER_SERVICE_ACCOUNT`・secrets ANTHROPIC＋STITCH（present と同じ名前）・timeout 720s・dispatchDeadline 780s・memory 1GiB（present と同じ。スクリーンショットを扱わないので減らせる見込みだが**未計測**）・concurrency 1・maxInstances 3・maxConcurrentDispatches 3（1 ページ＝3 案並行）・retry maxAttempts 1（自動の再試行なし＝AC-34）
- 1 タスク＝1 段（brief か 1 案）。payload `{ pid, runId, stage:'brief'|'variant', variant?, attempt }`

## 9. callable の契約（入力は ID と期待値だけ。中身はサーバーが TX で読む）

| callable | 入力 | 誰 | 主なエラー |
|---|---|---|---|
| `getStudioAiStatus` | `{ projectId }` | admin・担当（協力会社含む） | `permission-denied`。返り値 `{ enabled, canGenerate, canEditTargets, monthJpy }`（画面の出し分けの正。フラグを画面に持たせない） |
| `saveStudioAiTargets` | `{ projectId, expectSeq, changes:[{pageKey, on: boolean|null}] }`（≤ pages 上限） | admin・担当の社内開発者（協力会社不可＝A-1 をサーバーで）。archived 不可。**サイトマップの状態は問わない**（承認済みでも可＝AC-08） | `conflict`・`archived`・`invalid-argument` |
| `startStudioAiRun` | `{ projectId, pageKey, requestId, scope:'all'|'failed', expect:{ sitemapRevision, styleVersion|null } }` | **admin だけ** [DECISION ユーザー §4.2] | 判定順: `feature-disabled` → `permission-denied` → `archived` → `sitemap-not-approved` → `page-not-found`/`page-not-target` → `page-running`/`project-busy` → `basis-changed`（scope failed）→ `rate-limited` → `cost-params-invalid`。どれも予約・送信なし（AC-01・06） |
| `deleteStudioAiPage` | `{ projectId, pageKey }` | admin | TX で走っている run を `deleting`＋open の予約を最悪値（`chargeOpenInTx`）→ TX 後にページの下（variants・parts）とそのページの run を再帰削除。usage は残す（AC-45） |
| `resetStudioAiStyle` | `{ projectId, expectVersion }` | admin | style の version を進める（次の run で作り直し）。全ページ stale（AC-36） |
| `purgeStudioAiProject` | `{ projectId, confirm: projectId }` | admin | 案件削除の手順の 1 段（§11） |

- 他案件の pid・存在しない案件は区別しない `permission-denied`
- フラグ: `STUDIO_AI_MODE`（off/internal。段階 1 は on を関門で拒否）＋`STUDIO_AI_PROJECT_ALLOWLIST`。判定は**新しい関数 `studioAiGenerationAllowed`**（admin の token ＋ assertActiveAccount ＋ 許可リスト）。`generationAllowed`（`functions/src/ai/flags.ts:102-106`。internal＝合成データだけの意味）は使わない（IMPL_PLAN L-1・THREAT C-01c）。worker も開始時に再判定

## 10. Rules・Index

### 10.1 Rules（`projects/{pid}` の中に追加。書き込みは全員 false）

| 文書 | get / list | 根拠 |
|---|---|---|
| `studioAi/{doc}`（targets・style・lock） | `isAdmin() \|\| assigned(pid)` | `aiDrafts` と同じ（`firestore.rules:497-500`）。`assigned` は協力会社を含む（`:32`）＝REQ §4 の「見る」 |
| `studioAiTargetLog/{id}` | 同上 | |
| `studioAiPages/{k}`・`/studioAiVariants/{id}`・`/studioAiParts/{id}` | 同上（parts は admin だけでもよい: 本文を含む。**security-engineer 判定**） | |
| `studioAiRuns/{id}`・`/studioAiReservations/{id}` | 同上 | execToken はフェンシングの値で資格情報ではない（書き込みは Admin SDK だけ） |
| `studioUsage/{m}`・`/byProject/{pid}` | `isAdmin()` だけ | |

- お客様（`clientOf`）の分岐を書かない＝全拒否（AC-04）。Rules テストで確認

### 10.2 Index

| クエリ | Index |
|---|---|
| ページ一覧 `studioAiPages`（条件なし。≤ ページ上限） | 不要 |
| 予約 `studioAiReservations where state=='open'`（run の下） | 自動（単一・COLLECTION） |
| ページ削除 `studioAiRuns where pageKey==` | 自動 |
| 定期の片付け collectionGroup(`studioAiRuns`) where state in [...] | **fieldOverride: `studioAiRuns.state` COLLECTION_GROUP ASC を 1 件追加**（`firestore.indexes.json:92-120` の aiDrafts と同じ書き方）。エミュレータは Index を要求しないので緑を根拠にしない＝本番の Index 作成完了を確認してから flag を上げる |

## 11. 削除（案件の削除・保持）

- 保持: **案件の削除まで**。時間での削除・TTL はしない [DECISION ユーザー §4.2]
- [FACT] 案件の削除の機能は無い（Rules `firestore.rules:478` delete false、テスト `docs/features/FEAT-003-projects/test-spec.md:66`）。手順は運用（`docs/design/DATA_RETENTION_DRAFT.md:89` の「下から消す」）
- 経路 [DECISION 提案 DBA]: `purgeStudioAiProject`（admin）を手順の最初の段に入れる
  1. TX: 走っている run を `deleting`、open の予約を最悪値で計上（`chargeOpenInTx`。返金しない）
  2. `recursiveDelete` を 4 つに: `projects/{pid}/studioAi`・`studioAiTargetLog`・`studioAiPages`・`studioAiRuns`（この一覧は定数 `STUDIO_AI_PROJECT_COLLECTIONS` 1 か所）
  3. 残すもの: `studioUsage/*`（数値だけ）。Stitch 側のプロジェクトは消せない（F-14）
  4. ログ `studio.purge`（pid・消した件数）
- `DATA_RETENTION_DRAFT.md:89` の手順へ 1 行足す（行頭に印 `STUDIO-AI-PURGE:`。関門が確認する）
- 走っている worker は書き込みの TX で run が無い／deleting を見て捨てる（warn）

## 12. デプロイ関門の変更（提案）

[FACT] 既存の design の関門は internal で保持日数と `purgeAiDraftOutputs` の配線を要求する（`scripts/deploy-firebase.mjs:405-421`）。時間で消さないスタジオにはそのまま当てはまらない。

[DECISION 提案 DBA] **既存の `checkAiDesignLegalClearance` は変えない**（`AI_DESIGN_MODE` は AI 文言用のまま off）。新関門 `checkDesignStudioGuard` を `checkAiLegalClearance`（`:170-178`）から呼ぶ:

| mode | 要求 |
|---|---|
| off・未設定 | 何も見ない |
| 綴り違い | throw（黙って off にしない。present の `parsePresentModeStrict` `:481-486` と同じ） |
| on | 段階 1 では throw（お客様への公開は段階 2） |
| internal | ①法務の行 `AI-SCOPE: design-studio`（`hasAiScopeLine`）②許可リストが空でなく ID の形 ③費用の params が正の数（`:530-531` と同じ）④`STITCH_API_KEY` の有効な版（`:540-541` と同じ gcloud。`--project` 明示）⑤**削除の配線**: src と lib が `purgeStudioAiProject` を export、lib の `STUDIO_AI_PROJECT_COLLECTIONS` が関門の期待値と一致（新しいコレクションを足して削除漏れにしない）、`purgeAiDraftOutputs` に studio の片付けの段がある、`DATA_RETENTION_DRAFT.md` に `STUDIO-AI-PURGE:` の行 ⑥**保持日数は要求しない**（理由を関門の注記に書く: §4.2 のユーザー決定） |

テスト: `tests/rules/deploy-guard.test.mjs` 系に新関門の表（各 mode × 各欠け）を追加。既存の関門の判定は不変であることも固定。

## 13. 読み書きの見積（Read/Write）

| 操作 | Read | Write |
|---|---|---|
| スタジオを開く | status callable 1 回（内部 ≈4）＋ targets 1・style 1・pages ≤N（≈20）・承認版のサイトマップ 1 | 0 |
| 1 ページの案を見る | variants 3（前回の案は開いたときだけ 3） | 0 |
| 印の保存 | ≈4 | targets 1＋log k |
| 1 run（3 案） | start ≈7、brief ≈10、予約 1 回あたり ≈5（run・予約・usage 2・天井）×呼び出し数 | 予約 1 回あたり ≈5（作成＋精算） |

- 呼び出し数 [UNKNOWN]: Stitch は poll も 1 単位で、1 案で最大 約 32 単位（`docs/CHANGELOG.md:1187`）。最悪 3 案 ≈100 呼び出し → Firestore ≈1,000 ops/run ≈ 数円未満。**問題は Firestore ではなく Stitch の単位**: ¥1,000/run ÷ ¥50 ＝ 20 単位で cap-run、共有の天井 300 ＝ 月に十数ページ分しかない可能性
- Listener: スタジオの AI 区画は pages コレクション 1 本＋開いているページの variants 3 本まで

## 14. Migration・スキーマの進化

- 既存データの移行: **なし**。サイトマップ（internal・版）・design の文書・AI 文言（`aiDrafts/design`）は一切書き換えない（A1 のため `sitemapRules.ts:161` の許可キーも contentHash も変えない）
- 新しい文書はすべて `schemaVersion: 1`。読む側は「文書が無い」「知らない項目がある」を既定値で扱う（項目が増えても旧データが読める・保存できる）
- Rollback: 新しいコレクションは使わなければ無害（消す必要なし）

## 15. リリース順と戻し方

1. コミット A: cost.ts の帳簿注入（挙動不変）→ present テスト全件 → **Functions だけ**デプロイ（present の本番の動作を 1 日見る [TARGET]）
2. Rules・Index（fieldOverride）をデプロイ → Index の作成完了を確認
3. Functions（新 callable・`studioAiTask`・片付けの段。フラグ off）→ 新キューの作成と callable の SA の enqueue 権限を確認（platform）
4. Hosting（画面。`getStudioAiStatus` が disabled なら区画を出さない）
5. 法務の記録に `AI-SCOPE: design-studio` の行（ユーザー判断の記録）→ `STUDIO_AI_MODE=internal`＋許可リスト（アイグランの pid）→ Functions 再デプロイ（関門）

- Functions を Hosting より先に出す（新しい画面が無い callable を呼ばない）。A1 によりサイトマップの保存の互換問題（IMPACT 観点 13）は無い
- 戻し方: ①フラグを off → Functions 再デプロイ（生成・印の保存が止まり、区画が消える。データは残る）②画面は前の Hosting のリリースへ戻す ③cost.ts はコミット A を revert して Functions を出し直す（present の挙動は元々同じ）④戻せないもの: Stitch・Anthropic へ送った内容（F-14）

## 16. platform-engineer へ渡す実行基盤の要件

- 新タスク関数 `studioAiTask` のキュー（同時 3・再試行なし）、callable の SA に enqueue 権限（present と同じ付け方か要確認 [UNKNOWN]）、worker の SA に Secret 2 つの accessor
- `studioAiRuns.state` の collection group Index
- ログベース通知: `ai.stitch.ceiling`・`ai.stitch.monthly`（WARNING）、`studio.sweep`・`studio.purge`・`studio.write.discarded`
- 毎日のジョブ（`purgeAiDraftOutputs`）に段が増える: 実行時間・メモリの余裕（`AI_PURGE`、`functions/src/ai/limits.ts:163-164`）を確認

## 17. 未決・未計測（Open）

| # | 内容 | 分類 | 誰へ |
|---|---|---|---|
| D-1 | 今月の `presentUsage/202612.stitchUnits`（本番）と、present の 1 run の実際の単位数。共有の天井でデモ前に何ページ作れるか | INVESTIGATION（本番の読み取りは承認を経て） | lead → platform |
| D-2 | 1 run の Stitch 単位が ¥1,000 の上限（20 単位）に収まるか（poll の数）。収まらないと cap-run で partial が常態化 | 未計測 | qa（mock ではなく実測）・ユーザー（上限の判断） |
| D-3 | 定期の片付けを既存の毎日のジョブに入れるか、別ジョブか | DECISION 待ち | lead-architect |
| D-4 | `studioAiParts`（本文を含む）を担当の開発者・協力会社に読ませるか | 判定待ち | security-engineer |
| D-5 | AC-25・AC-26・AC-28・AC-29・AC-49 の改訂（月上限・内枠・保持日数の撤回、予約は案件削除で消え月合計だけ残る） | 要件の更新 | requirements-architect |
| D-6 | `studioAiTask` のメモリ 1GiB → 512MiB に下げられるか | 未計測 | qa / platform |
| D-7 | callable の SA が新しいキューへ投入できるか（権限の付け方） | INVESTIGATION | platform |
| D-8 | 作り替えの閾値: 1 案件の pages > 100、または Stitch の天井に 2 か月続けて当たったら、内枠・優先度の設計を見直す（ユーザー確認） | 記録 | lead |
