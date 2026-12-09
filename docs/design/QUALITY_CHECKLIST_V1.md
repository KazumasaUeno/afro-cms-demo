# 品質チェック v1（161 項目）の登録と「対象外」— データ／Backend 設計

- 対象: afro-cms live。基準コミット origin/main `37ca3a2`（読んだ実物は detached worktree `wt-rel58` = 37ca3a2）
- 前提の正本: `docs/design/LIVE_STAGES_5_8_DATA.md` §2.2・§2.4・§2.5・§5.2、F-2・F-3、ST-14・ST-15
- ユーザー決定（2026-12-10）: 161 項目すべてを両側（アフロ・お客様）で確認する。「対象外」を追加する
- lead の SAFE ASSUMPTION: 対象外を付けたり外したりできるのはアフロ側（admin・担当の開発者）だけとし、理由は必須（200 字以内）。対象外は両側とも済み扱い。checksHash に対象外と理由を含める。公開後の項目は「時期」のラベルを付けて残す。demo（110 問）は変えない

---

## 0. 確認した事実（設計の根拠）

| # | 事実 | 確認方法 |
|---|---|---|
| F1 | 登録簿は空。版が無ければ `checklist-missing` を返す | `src/shared/quality/registry.ts:7`・`:10-13` |
| F2 | `checkQuality` は版を解決する前に何も書かない（拒否するのは `tx.set` より前） | `functions/src/quality/check.ts:77-78`・`:97` |
| F3 | `submit` は `quality.checklistVersion` が無ければ拒否する（これを作るのは check だけ） | `functions/src/quality/transition.ts:129` |
| F4 | クライアントは `quality/current` を作れない。書き込みはすべて callable | `firestore.rules:563-567` |
| F5 | 1 回の付け外しは 110 件まで（サーバーと画面で同じ値） | `check.ts:26`・`src/live/quality.ts:18` |
| F6 | 項目 ID の形式は `QA-01-01` と `QA-04-X1` の両方に合う | `check.ts:27` `/^[A-Za-z0-9_.-]{1,64}$/` |
| F7 | 共有コードの写しは `src/shared/quality/` 直下の `*.ts` だけ（サブディレクトリと JSON は写らない） | `scripts/gen-ai-shared.mjs:13`・`:23` |
| F8 | live の画面は demo の `QUALITY_ITEMS`・`QUALITY_CATEGORIES` を View の中で直接 import している | `QualityView.tsx:6,92-103`・`CategoryDetailView.tsx:5,79`・`PortalQualityView.tsx:7,44-50,126-127`・`LiveQualityPage.tsx:5,87`・`LivePortalQualityPage.tsx:5,89` |
| F9 | 完了用の digest がサーバーと画面に二重に書かれている | `transition.ts:147-149`・`LiveQualityData.tsx:157-162` |
| F10 | 元データの区分は **個別 96・固定 36・選択 29**（STATE にある「必 96」は誤記）。時期は公開前 160・公開後 1（QA-18-X1）。固定 36 件の合格基準は全件「標準仕様確認中」 | qc-source.json を Grep で数えた（161 / 96 / 36 / 36） |
| F11 | 章は 01〜23。X1 行の章の欄は「NN  追加品質確認」で、23 は X1 だけ | qc-source.json |

**Migration は不要**（[INFERENCE]・強）。F1〜F4 から、本番に `projects/{pid}/quality/current` も `projects/{pid}.quality` も作られる経路は無い。本番データは見ていない。デプロイ前の確認として、platform-engineer に「quality キーを持つ案件が 0 件」を 1 回数えてもらうよう依頼する（任意）。

---

## 1. v1 の登録

### 1.1 文言の置き場所（Source of Truth）

| 物 | 正 | 備考 |
|---|---|---|
| 項目の文言 | **`src/shared/quality/checklistV1.ts`**（生成した TS。コミットする） | F-2（マスターはコードに置く）。F7 のため直下に置く（`checklists/v1.ts` にはしない）。写しは gen-ai-shared が `functions/src/shared/quality/` へ作る |
| 生成器 | `scripts/gen-quality-checklist.mjs <xlsx を JSON にしたもの>` | 1 回だけ使う。`--check` は TS の中身から hash を再計算し、定数と一致するかを見る（元の xlsx が無くても検査できる） |
| 元の xlsx・JSON | リポジトリに入れない | 版は不変。文言を直すときは v2 を足す（v1 は消さない。F-2） |

`checklistV1.ts` の 1 行の形（シートの並び順のまま。並び順も版の一部とする）:

```ts
{ id: 'QA-04-X1', chapterNo: 4, chapterTitle: 'サイトマップ・ページ一覧', extra: true, title: '…', kind: '個別'|'固定'|'選択',
  target: '…', method: '…', criterion: '…', timing: '公開前'|'公開後' }
```

- 正規化（生成器）: NFC・前後の空白を除く・制御文字があれば失敗にする。章の欄 `"04  追加品質確認"` は章番号 4 と `extra:true` に分ける。章名は同じ番号の通常行から取る（23 は「追加品質確認」）
- 生成器は次を満たさなければ失敗にする: 161 件、ID の重複なし、ID が `^QA-\d{2}-(\d{2}|X\d)$` に合う、章が 1〜23、kind と timing が許可した値だけ

### 1.2 hash と登録簿

- `registry.ts` に `checklistHashOf(items)` を足す。式は `sha256Hex(canon({ version, items }))`（今ある `canon`・`sha256Hex` を使い、**表示する全欄**を入れる＝文言が 1 字変われば別の版になる）。§2.4 の「版の項目 ID と文言」を具体化したもの
- **[実装との差分・C3] ID と文言を分ける**: `CHECKLISTS = { 1: { version: 1, hash: CHECKLIST_V1_HASH, itemIds: CHECKLIST_V1_IDS } }`。ID の配列（`CHECKLIST_V1_IDS`）と hash 定数は `registry.ts` に置き、161 件の文言（約 70KB）は `checklistV1.ts` にだけ置く。`registry.ts` を import しても文言は付いてこない。hash は定数で持ち、起動時には計算しない。ID と文言の一致・定数 hash が再計算と一致することは単体テストで固定する
- **版番号は 1**（`version: 1`）。文言を直すときは v2 を足し、v1 は消さない
- **生成器の `--check`（C9）**: 毎回の検査には回さず、単体テスト「定数 hash が再計算と一致」で代える（`ai-verify` の `test:unit` に含まれる）
- 画面用の文言は `checklistItemsOf(version)` で返す（登録簿と同じ版の表）
- サーバーも同じファイルを持つ（写し）。サーバーが使うのは itemIds と hash だけ

### 1.3 demo への影響

`src/data/quality.ts`（110 問）と demo の reducer・store は変更しない。View は「項目とカテゴリを props で受け取り、既定値は demo の表」にする（§3）。demo の見た目と数は変わらない。

---

## 2. 対象外（N/A）

### 2.1 データ（`projects/{pid}/quality/current.items[id]`）

```
items[id] = { afro?: {uid, at, name}, client?: {uid, at, name}, na?: {reason, uid, at, name} }
```
- `reason`: 前後の空白を除いて 1〜200 コードポイント。制御文字・双方向制御文字は拒否する（`functions/src/design/transition.ts:54-67` の `noteOf` をそのまま使う。入力のキーは `note`、保存するキーは `reason`）
- `uid`・`name`・`at` はサーバーが決める（`accounts` を TX で読む。入力では受け取らない）
- 対象外にしても afro・client の印は**消さない**（作業の証跡を残す。外せば元に戻る）。対象外の項目では、印は完了の判定にも hash にも使わない
- `editSeq` は付け外しのたびに +1 する（check と同じ）。`quality.done` は TX の中で数え直す

### 2.2 callable `setQualityNa`（新規。`functions/src/quality/na.ts`）

| 項目 | 内容 |
|---|---|
| 入力 | `{projectId, checklistVersion, itemIds: string[] (1〜200), na: boolean, note?: string}`。`na:true` なら note は必須、`na:false` なら note を送ると拒否。未知のキーは invalid-argument（`strictInput`） |
| 認可 | `assertDesignEditor`（admin・担当の開発者だけ）。お客様は `sideOfRole` が client なので permission-denied。archived も拒否 |
| 状態 | `buildApproved` でなければ `build-not-approved`、完了後は `completed`（完了後は変えられない）。draft・requested・未着手のどれでも可。最初の書き込みなら check と同じ処理（版の固定・status draft・total） |
| 版 | `resolveChecklist` → `checklist-missing`。版が `current` と違えば `checklist-mismatch`。項目 ID は `validateItemIds` |
| 適用 | set: `na={reason,uid,at,name}`（同じ理由が既にあれば何もしない。理由が違えば上書き）。clear: `na` を消し、印も無くなればキーごと消す |
| 0 件の変更 | 書かずに `{changed:0}` を返す。INFO ログ `quality.na status:'noop'` を出す（何も記録しない return にはしない） |
| 出力 | `{changed, editSeq, done, total}`（check と同じ形） |
| ログ | `quality.na {projectId, uid, na, changed, durationMs}`。**理由の本文はログに出さない** |
| 配線 | `functions/src/quality/index.ts:17-18` の隣に `export const setQualityNa`（opts は同じ） |

付け外しの op の形を広げるのではなく、別の callable にする理由: お客様を入口で拒否できる（認可が分かれる）、理由が必須かどうかが入力の形で決まる、check の既存テストを変えずに済む。

### 2.3 既存ロジックの変更

| 箇所 | 変更 |
|---|---|
| `functions/src/quality/core.ts:6-7` | `ItemMarks` に `na?` を足す |
| `core.ts:35` `both()` | 済みの判定を `(afro && client) \|\| na` にする → `doneCount`・`missingItems` は自動で対象外を済みとして数える |
| `core.ts:27-29` `applyOps` | 印が両方無くなってもキーを消すのは `na` が無いときだけにする（今のままだと、印を外したときに対象外の理由まで消える） |
| `check.ts:26`・`src/live/quality.ts:18` | `MAX_OPS` と `CHECK_OPS_MAX` を **200** にする（161 件を 1 回で送れる＝一括が途中で分かれない） |
| `checkQuality` が対象外の項目を付け外しした場合 | **拒否しない**（hash に影響しないので無害。画面では押せなくする）。お客様の一括チェックと、アフロ側が対象外にする操作が同時に来ても失敗させないため |
| 完了用の digest | `registry.ts` に `checksDigest(items, itemIds)` を足し、サーバー（`transition.ts:147-148`）と画面（`LiveQualityData.tsx:157-162`）の二重実装をこれ 1 つに置き換える |

### 2.4 checksHash（ST-14 の拡張）

digest の 1 項目分:
- 対象外でない項目: `{afro:{uid,at}, client:{uid,at}}` ← **今と同じ形**
- 対象外の項目: `{na:{uid, at, reason}}`

対象外が 0 件なら hash は今の式と完全に一致する。今の hash の入力とも互換になる（そもそも本番に既存データは無い。§0）。テストで固定すること: 理由を 1 字変える、対象外を 1 件外す、対象外の項目 ID を入れ替える、のどれでも hash が変わる。

### 2.5 承認記録・履歴・CSV

- **[決定・C1=(b)] 代理完了（`proxyComplete`）**: admin の代理完了でも対象外を許す（全項目が対象外でも通る）。承認記録に `proxy: true`・`naCount`・`naIds`・`note`（代理の理由）を残す。サーバーのログ（`quality.transition`）には対象外が 1 件以上なら `naCount` を出し、**全項目が対象外なら WARN**（`allNa: true`）にする。理由の本文はログにも記録にも写さない。対象外でない項目にお客様の印が無ければ `incomplete`（代理でも通らない）
- submit・withdraw の `naCount` は、固定された版の項目 ID だけを数える（`naIdsOf` と同じ。版に無い ID は数えない）
- 対象外の理由は、`noteOf` の制御文字に加え U+200E・U+200F・U+061C・U+2028・U+2029 を拒否する（`setQualityNa` だけ）
- `quality/current` が無くても、案件に `quality.checklistVersion` があり入力の版と違えば `checklist-mismatch`（`checkQuality`・`setQualityNa`）
- approve 記録（`transition.ts:151`）に `naCount` と `naIds`（版の並び順。最大 161 件 × 約 9 字 ≒ 1.5KB）を足す。submit・withdraw の記録（`:131`・`:133`）には `naCount` だけを足す
- 理由の本文は記録に写さない。正は `quality/current`。完了後は変わらず、checksHash で記録と結び付いている
- 履歴（`src/live/model.ts:317-337` `approvalLogFrom`）: quality の approve なら「（対象外 N 件）」を付ける。CSV（`src/features/projects/approvalCsv.ts:18-21`）は「（対象外：QA-xx-xx、…）」を付ける。理由は品質チェックの画面で見る
- 承認記録は追記のみ（ST-15）。今の Grep テストはそのまま通る

### 2.6 Rules・Index

- **Rules の変更なし**: `quality/current` は Admin SDK だけが書く（F4）。お客様は依頼後に文書ごと読めるので、理由も見える（意図どおり。依頼前の draft で付けた理由は依頼後に見える）
- Index なし（文書 1 件の get とリスナー 1 本）

### 2.7 大きさ（1 MiB 制限）

| 場合 | 見積 [INFERENCE] |
|---|---|
| 通常（両側の印 161 件・対象外なし） | 161 × 約 210B ≒ **34KB** |
| 最悪（161 件すべてに印 2 つ＋対象外の理由 200 字（UTF-8 で約 600B）） | 161 × 約 920B ≒ **148KB**（1 MiB の約 14%。TH-2 の 200KB より下） |

Read・Write のコストは今と同じ（リスナー 1 本。対象外 1 操作につき Write 2 件：current と案件）。費用は 0 円の想定のまま。

---

## 3. 画面

| 場所 | 内容 |
|---|---|
| アダプター `src/live/qualityV1.ts`（新規・純関数） | `checklistItemsOf(v)` → `QualityCategory[]`（23 章。`questionCount` は章の件数）と `QualityItem[]` |
| 型（`src/types/index.ts:303-316`） | `QualityItem` に任意の欄 `kind・target・method・criterion・timing・extra` を足す。`QualityCheck` に `na?: {reason, by, at}` を足す（demo は使わない） |
| `qualityStats.ts:15` `isComplete` | `(afroAt && clientAt) \|\| na`。demo は `na` を持たないので結果は変わらない |
| `QualityView`・`CategoryDetailView`・`PortalQualityView` | 任意の props `items`・`categories`・`bulkGroups` を足す（既定値は demo の表と A/B）。live は v1 を渡す。一括は「章ごと」と「区分（個別・固定・選択）ごと」。対象外の項目は印を付けない |
| 項目の行 | 番号・検証項目・区分・時期（**公開後**は目立つ色）を表示。開くと確認対象・検証方法・合格基準。対象外なら「対象外」の札と理由・付けた人・日時 |
| アフロ側（admin・担当） | 行のメニューに「対象外にする」（理由のダイアログ。200 字。`LiveBuildPanel` の `ReasonDialog` を **import だけ**して使う）と「対象外を外す」。章ごとに一括で対象外にする操作も付ける（同じ理由・1 回の呼び出し） |
| お客様 | 対象外の札と理由を見られる（変更はできない）。進捗の分母は 161、分子は「自分の印 ＋ 対象外」 |
| `src/live/quality.ts:45-64` | 進捗の数え方に `na` を含める。`setQualityNaInput()` を足す |
| `LiveQualityData.tsx` | `markOf`・`checksOf` で `na` を読む。`completeHashOf` は `checksDigest` を使う。`stageCall` の名前に `setQualityNa` を足す。文言「（110問）」を外す（`:30`・`:65-67`） |
| 性能 | 161 行は章ごとに開く（1 章 ≦ 11 行）ので仮想スクロールは不要。文言の分だけバンドルが増える（161 行で約 70KB、gzip で 15〜20KB [INFERENCE]）。登録簿の import は live の画面だけなので、demo の初期表示には載らない見込み（[INFERENCE]。U-F がビルドの chunk を見て確認する） |

---

## 4. 影響と実装ユニット

### 4.1 ユニット（書く範囲は重ならない。U-B が先、U-F は U-B の型を使う）

**U-B（backend・共有）**
- 新規: `scripts/gen-quality-checklist.mjs`・`src/shared/quality/checklistV1.ts`・`functions/src/quality/na.ts`
- 変更: `src/shared/quality/registry.ts`（v1・`checklistHashOf`・`checksDigest`・`checklistItemsOf`）・`src/types/index.ts`（QualityItem・QualityCheck・ApprovalLog の `naCount?/naIds?`）・`functions/src/quality/{core,check,transition,index}.ts`・生成物の `functions/src/shared/quality/*` と `functions/src/ai/shared/types.ts`（`node scripts/gen-ai-shared.mjs`）
- `functions/src/build/common.ts` は**変更しない**（新しい拒否理由を作らない）

**U-F（frontend）**
- 新規: `src/live/qualityV1.ts`
- 変更: `src/live/quality.ts`・`src/live/pages/{LiveQualityData,LiveQualityPage,LivePortalQualityPage}.tsx`・`src/features/quality/{QualityView,CategoryDetailView,qualityStats}.ts(x)`・`src/features/portal/PortalQualityView.tsx`・`src/live/model.ts`・`src/features/projects/approvalCsv.ts`
- **触らない**: `LiveBuildPanel.tsx`・`LiveInsightsPage`・`CmsEditorView`（並行ブランチ fix/stages58-live-ui-gates が使用中）と、`src/data/quality.ts`・store・reducer（demo）

### 4.2 テスト

| 種類 | 内容 |
|---|---|
| unit（U-B） | 新規 `tests/unit/qualityV1Registry.test.mjs`: 161 件・ID の一意性と形式・23 章・区分と時期の値・定数 hash が再計算と一致・純 JS の sha256 と node:crypto が一致。`checksDigest`: 対象外 0 件で旧式と同じ値、理由・対象外・ID のどれを変えても hash が変わる |
| unit 更新 | `stg58SharedQuality.test.mjs:7-9`（登録簿が空 → 未登録の版 2 が checklist-missing）・`stg58QualityParse.test.mjs:14-18`（上限 200）・`qaFix2Live.test.mjs:78-87`・`stg58UiQuality.test.mjs:158`（「110問」の文言） |
| functions（U-B） | `tests/functions/stg58-quality-flow.test.mjs:36`（既定の登録簿 → 版 2 で missing）。新規 `quality-na` 系: お客様は拒否・完了後は拒否・理由 0 字／201 字／制御文字は拒否・na:false に note があれば拒否・対象外で done が増える・対象外を含めて complete が通る・お客様が見たあとに対象外を変えると editSeq で conflict・未登録の版・2 回目の set は noop（ログあり）・`applyOps` で印を外しても na が残る |
| 承認記録 | approve に naIds と naCount が入る。ST-15 の Grep テストが通る |
| unit（U-F） | アダプター（23 章・件数の合計 161）、`isComplete` と進捗が na を数える、demo の View の既定値で数が 110 のまま、履歴と CSV の対象外の文言 |
| emulator | Rules は変更しないので回帰のみ（`quality/current` へのクライアントの書き込みが全拒否のまま） |
| E2E | L1 Focused: 品質チェック（アフロ側で対象外 → お客様の完了）／L2 Smoke: 必要（live の品質画面と portal）／L3 Full: DEFERRED_TO_RELEASE_GATE |

### 4.3 デプロイと Rollback

- 順番: Functions（`setQualityNa` の追加と互換の digest）→ Hosting
- Rollback: Hosting を戻す → Functions を戻す。データは消さない（Retain）
- **注意**: どれか 1 案件でも v1 を固定した後に v1 の登録を消すと、その案件は `checklist-missing` で止まる。v1 は消さない（F-2）
- 戻した後も対象外のデータは残る（旧コードは無視する。旧 `applyOps` で最後の印を外すと na も消える、という限られた損失があり得る）。旧コードは対象外の項目を未完了と数えるので、完了できなくなる。その間は対象外の項目を両側でチェックすれば回避できる

---

## 5. 未確定事項

| # | 内容 | 分類 |
|---|---|---|
| Q1 | 固定 36 件の合格基準が「標準仕様確認中」のまま v1 に固定され、お客様にもそう見える。標準仕様が決まったら v2 が必要になる（進行中の案件は v1 のまま） | **NEED CONFIRMATION**（実装は進めてよい。**登録とデプロイの前**にユーザーへ確認。代わりの案: 標準仕様の確定まで固定 36 件の基準欄を出さない、を v1 の文言に含める） |
| Q2 | QA-18-X1（公開後スモークテスト）は、完了（＝運用へ入る）の前に両側のチェックが必要。現時点では公開の前に確認できない | SAFE ASSUMPTION: 「公開後」の札を付けて残し、運用上は対象外（理由「公開後に実施」）か、ステージングで確認する。サーバーに特別な処理は入れない |
| Q3 | CSV に理由の本文を入れない（ID だけ） | SAFE ASSUMPTION（要望が出たら記録に理由を写す。1 件最大約 100KB） |
| Q4 | 対象外にしても印を残す | SAFE ASSUMPTION（作業を失わない） |
| Q5 | 「区分」の表記が STATE では「必」になっている | 事実は「個別」（F10）。STATE を直す |
