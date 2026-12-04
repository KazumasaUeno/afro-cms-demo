# Implementation Plan: 0.60.0 After を「感動する」ものにする（演出パック・マスコット・案3 の性格）と、④ 3 案一覧の段をなくす

- **作成**: 2026-12-04 / ai-engineer（計画のみ。実装は Plan Review 後。12-05 朝に着手）
- **状態**: Plan Review 待ち（lead-architect ＋ ui-ux-designer。security-engineer は §10 の実装後確認のみ）
- **規模**: **L**（複数領域: functions の After 生成・プロンプト 2 本・画面の導線。DB スキーマ・認証・課金の変更なし。外部 AI へ送る項目はコード固定の英文 1 行だけ増える）
- **対象アプリ**: afro-cms（/present ライブ営業プレゼン。本番 0.59.0 = origin/main f946881〈merge 7d7558c〉）
- **ブランチ**: `feat/present-060`（origin/main f946881 から。`feat/present-hide-cost`〈b73d19a・6b3dbfd。レビュー済み〉を merge 済み = e48108d）
- **期限**: 12-06 正午 切り線 → 12-06 午後 デプロイ（ユーザーの GO）→ 12-07 リハーサル → 12-08 プレゼン
- **関連**: 試作 `prototypes/present-wow/`（branch `proto/present-wow` 41d5ec9。README の検証設計・既知の制限）／ `docs/design/PLAN_0.59.0_RESEMBLANCE.md`（動きの層の安全条件 AC-8/AC-9・役割の固定）／ `docs/design/PLAN_0.58.0_AFTER_SITE_IMAGES.md`（After の CSP・afterCss・画像の差し替え）／ `functions/src/present/prompts.ts`（プロンプトレジストリ）

---

### 1. 目的

12-04 のお客様の指摘（「画像をぺたぺた貼っただけ」「マスコットの画像も使ってほしい」「3 案とも見た目も動きも似ていて面白くない」「After は感動するくらい面白く」「案3 はサイトにあったイメージで自由に変えてほしい」「デザイン案はビフォーアフターを並べる画面だけでいい」）に、12-08 のプレゼンまでに応える。

User Request（12-04 チャット。すべてユーザーが決定済み）:
1. お客様に見せる画面で金額を出さない（済。`feat/present-hide-cost` を merge）
2. After を「感動する」ものにする: 承認済みの試作（present-wow）を本番コードへ移す。案1 = 上品（editorial）パック、案2 = ポップ＋マスコット、案3 = サイトごとに性格（dynamic / storybook / natural / luxe）を選ぶ
3. 「デザイン案はビフォーアフターを並べる画面だけでいい」= ④ 3 案一覧の段をなくし、生成が終わったら Before/After へ直接進み、案1/2/3 のボタンで切り替える

デザインエンジンは Stitch のまま。**変えるのはコードが持つ表示層（CSS と飾りの枠）と、案3 の Stitch への 1 行だけ。**

---

### 2. 変更対象

| ファイル / 領域 | 変更内容 | 種別 | Unit |
|---|---|---|---|
| `src/shared/ai/presentContract.ts`（正）→ `functions/src/ai/shared/presentContract.ts`（`npm run ai:gen` で生成） | §5.1 の契約の名前（性格の列挙・選び方・マスコットの選び方・パックの鍵）。`PresentBrief.personality?` を任意で追加 | 変更 | U0 |
| `tests/unit/presentContract.test.mjs` | 契約の純粋関数のテスト（T-U0-*） | 変更 | U0 |
| `functions/src/present/afterPacks.ts` | **新規**。試作 `packs.cjs` の移植（パック CSS の組み立て・サイトの色・飾りの HTML `decorateAfterHtml`）。既知の 3 件の修正込み | 追加 | A |
| `functions/src/present/afterHtml.ts` | `AfterBuildOptions.pack` を追加。photoPicker がマスコットを飛ばす。飾りを手順 3（ロゴ）と 4（CSS）の間で入れる（大きさ・unsafe の検査の前）。パック CSS を `AFTER_MOTION_CSS` の位置に入れる（無い案は 0.59.0 の動きのまま）。`AFTER_WOW_PACKS` 定数 | 変更 | A |
| `functions/src/present/task.ts` | `afterHtmlFor` に brief を渡し、`pack: { index, persona }` を付ける。ログに `pack`（列挙）とマスコットの枠数だけ足す | 変更 | A |
| `tests/functions/present-after.test.mjs`・`tests/functions/present-after-packs.test.mjs`（新規） | T-A-* | 変更・追加 | A |
| `prototypes/present-wow/eval060.cjs`（新規。体制外へ出さない評価ハーネス） | 本番の `functions/lib` を呼んで 3 サイト × 3 案を作り、機械の検査（§11.3）とスクリーンショット | 追加 | A |
| `functions/src/present/claude.ts` | `BRIEF_SCHEMA` に `personality`（enum 4 つ）、`validateBrief` が 12 キー（旧）と 13 キーの両方を受け、不正な値は**落とすだけ**（brief を失敗にしない） | 変更 | B |
| `functions/src/present/prompts.ts` | BRF-001@1.2.0（BRIEF_SYSTEM に personality の 1 行）・STC-001@1.3.0（案3 だけ `MOOD_EN[persona]` の 1 行と色の行の言い換え）・レジストリのコメント・`PRESENT_PROMPT_VERSIONS` | 変更 | B |
| `functions/src/present/mock.ts` | mock の brief に personality（impressions から choosePresentPersona）を入れる | 変更 | B |
| `tests/functions/present-ai.test.mjs` | T-B-* | 変更 | B |
| `src/features/present/live/presentLiveModel.ts` | `LIVE_STEPS` から `designs` を外す。`stepForRunState('ready')` → `beforeAfter`。`firstChoosable(summary)` を追加 | 変更 | C |
| `src/features/present/live/LiveSteps.tsx` | `DesignsStep` を削除。`BeforeAfterStep` に案1/2/3 のボタン（作成中・失敗も出す）、失敗した案の「作り直す」、「残りを作り直す」、案の方向性の一言、AIチェック（たたんだ状態）。「3案に戻る」を外す | 変更・削除 | C |
| `src/features/present/live/LivePresentPage.tsx` | `onShow` → 最初にできた案を選んで `beforeAfter` へ。`beforeAfter` で `chosen` が無い／できていない案なら最初にできた案を選ぶ（effect）。`DesignsStep` の import を外す | 変更 | C |
| `tests/unit/presentLiveUi.test.mjs`・`presentAfterImages.test.mjs`・`presentBeforeManual.test.mjs` | T-C-*（`designs` を前提にした期待値を直す） | 変更 | C |
| `docs/CHANGELOG.md`・`docs/design/PRESENT_LIVE_PLAN.md`（段の一覧）・本書 | 0.60.0 の記録 | 変更 | 統合（親） |

---

### 3. 変更しない部分（重要）

| 領域 | 触らない理由 |
|---|---|
| CSP（`PRESENT_AFTER_CSP`）・iframe の `sandbox=""`・`frameSrcDoc`・`afterSrcDoc` の差し替え規則（ID ごと photoUses=2・srcdoc 12 MB） | 0.58.0 の安全の境界。マスコットの枠は既存の `data-pimg` の経路にそのまま乗る（試作で確認: build-report の pimgUses ≤ 2） |
| `afterCss`・`unsafeAfterHtml`・`sanitizeStitchHtml`・`AFTER_BASE_CSS` | 判定を緩めない。パックは afterCss を**通しても変わらない**ことをテストで縛る（緩めて通さない） |
| `imageInventory.ts`（Before の画像の目録・`PresentBeforeImage` の形） | マスコットは「イラストのうち面積最大」で決める（ユーザー指定）。alt で判定する案は目録の形を変える（DB の項目が増える）ので 12-08 後 |
| run / variant 文書の形・Firestore rules・index・TTL | 性格は brief から毎回同じ関数で決める（保存しない）。`brief.personality` は brief の中の任意項目（サーバだけが書く） |
| 費用（cost.ts・上限・予約）・Stitch の呼び出し回数・Claude の max_tokens | 呼び出しは増えない。BRF の出力が enum 1 語増えるだけ |
| 案1・案2 の Stitch への指示（STC の役割・色・構成・動きの行） | 0.59.0 の「面影」を保つ。STC@1.3.0 で変えるのは案3 の 2 行だけ |
| PDF の中身（presentPdfDoc の 3 案・AIチェックのページ） | PDF は 3 案と AIチェックを今まで通り載せる。対象の案は Before/After で選んでいる案（`s.chosen`）のまま |
| ヒアリング・生成中・PDF・削除・おわりの段 | ④ を外す以外の導線は変えない |
| 0.59.1 の費用を出さない変更（merge 済み） | レビュー済み。触らない |

---

### 4. 影響範囲

| 影響先 | 内容 | 深刻度 | 対策 |
|---|---|---|---|
| `buildAfterHtml` の呼び出し元 | `task.ts:425`（afterHtmlFor）の 1 か所と、テスト・試作のハーネス（Grep 済み） | 中 | `pack` は任意。未指定は 0.59.0 と同じ出力（T-A-9） |
| photoPicker | マスコットを写真枠に入れなくなる → イラストが 1 枚だけのサイトでは写真枠のイラストが消え、写真の使い回し／灰色の枠が増える | 中 | マスコットが選ばれるのは pack 指定時だけ。pack なしは 0.59.0 と同じ順（T-A-9）。灰色の枠の数は §11.3 で数える |
| After の HTML の大きさ | パック 3〜6 KB ＋ 枠 2〜3 個。上限 300 KB（`variantHtmlBytes`） | 低 | 超えたら既存の `too-large` → スクリーンショット表示（壊れない） |
| 画面の srcdoc | マスコットは同じ data URL を最大 2 回 → srcdoc が最大で数百 KB 増える | 低 | 既存の srcdoc 12 MB と photoUses=2 の上限で止まる（afterSrcDoc は変えない） |
| 既存の run（0.59.0 以前に作った案） | `afterHtml` は保存済み。再生成しない限り 0.59.0 の動きのまま | 低 | 仕様どおり（古い run は作り直すとパックになる） |
| BRF の構造化出力 | Schema に必須の 1 項目が増える | 中 | `validateBrief` は旧 12 キーも受ける（mock・古い fixture）。enum 外は落として keyword fallback（T-B-2/3） |
| 「最近のライブ提案」から開き直す | `ready` の run は `beforeAfter` へ | 中 | `chosen` が null のときは effect で最初にできた案を選ぶ（T-C-3） |
| E2E | present の E2E は無い（`tests/` は unit / functions / rules）。[FACT] `ls tests` | — | 画面は unit の静的描画と手元の操作確認（§11.2） |

---

### 5. 実装方法

#### 5.1 契約の名前（U0。最初に 1 コミット。A・B・C はここだけを共有する）

`src/shared/ai/presentContract.ts` に足し、`npm run ai:gen` で functions へ写す（`ai:check` で一致を確かめる）。

| 名前 | 形 | 用途（使う Unit） |
|---|---|---|
| `PRESENT_PERSONAS` | `['dynamic','storybook','natural','luxe'] as const` | 案3 の性格の列挙（A・B） |
| `PresentPersona` | 上の型 | |
| `isPresentPersona(v: unknown): v is PresentPersona` | 型ガード | B（validateBrief）・A |
| `PresentBrief.personality?: PresentPersona` | **任意**の項目 | B が書く。無い brief（旧 run・mock）は fallback |
| `PRESENT_PERSONA_KEYWORDS` | `Record<PresentPersona, readonly string[]>`（試作 `personality.cjs` の KEYWORDS をそのまま） | fallback |
| `choosePresentPersona(brief: Pick<PresentBrief,'impressions'|'audience'|'goal'|'summary'> & { personality?: unknown } \| null): { persona: PresentPersona; source: 'brief'\|'keywords'\|'default' }` | 純粋関数。brief.personality が列挙ならそれ。無ければ impressions（重み 2）・audience/goal/summary（重み 1）の語の点数。同点は natural > storybook > luxe > dynamic、0 点は natural | A（パック）・B（STC の 1 行）が**同じ関数**で同じ答えを出す |
| `PRESENT_PERSONA_PACK` | `Readonly<Record<PresentPersona, 'dynamic'\|'storybook'\|'natural'>>`（luxe → natural） | A。luxe のパックを 12-08 後に作ったらここを変えるだけ |
| `PresentAfterPackKey` | `'v1' \| 'v2' \| 'v3-dynamic' \| 'v3-storybook' \| 'v3-natural'` | A・ログ |
| `presentAfterPackKey(index: PresentVariantIndex, persona: PresentPersona): PresentAfterPackKey` | 純粋関数 | A |
| `presentMascotPick(images): { mascotId: number \| null; decoId: number \| null }` | 使える（`presentUsableImageIds`）イラストのうち面積最大 = マスコット、2 番目 = 飾り。同面積は id の小さい方 | A（photoPicker と飾りの両方） |

[DECISION ai-engineer 2026-12-04] 性格は**保存しない**。brief から毎回 `choosePresentPersona` で決める（プロンプトとパックで答えが割れない・DB の形を変えない）。
[DECISION ai-engineer 2026-12-04] **luxe のパックは 12-08 には作らない**。`PRESENT_PERSONA_PACK.luxe = 'natural'`。STC には luxe の Mood 行を送る（Stitch が上品な画面を作り、表示層は控えめな natural）。理由: 12-08 の題材は aigran（保育の求人。keyword では storybook）で luxe に当たる見込みが低く、パック 1 つ＝約 2 h と 3 サイトの評価が要る。12-06 正午の時点で A が予定より早く緑なら Should として作る（§14）。

#### 5.2 Unit A: 演出パック ＋ マスコット（`afterPacks.ts`・`afterHtml.ts`・`task.ts`）

1. `afterPacks.ts` に試作 `packs.cjs` を TypeScript で移す（`packV1`・`packV2`・`packDynamic`・`packStorybook`・`packNatural`・`siteColors`・`decorateAfterHtml`）。入力の色は `parseTailwindConfig` 済みの #hex だけ（それ以外は既定の色）
2. 0.59.0 の安全の規則をパックにもかける（テストで縛る。T-A-1〜5）:
   - CSS だけ（script・イベント属性を足さない。`unsafeAfterHtml` は飾りの後に通す）
   - **見えないままにならない**: opacity / clip-path で隠すのは `@keyframes` の `from` だけ。`animation-fill-mode` は `backwards` / `both`。遅れは**開始の遅れ（5.2-6）込みで 1.6 s 以内** [TARGET]
   - すべての動きは `@media (prefers-reduced-motion: no-preference)` の中。形・枠・色は動きを止めても残る
   - `afterCss(pack) === pack`（通しても変わらない）
   - `url(`・`@import`・バックスラッシュを含まない
   - `animation-timeline: view()` を使う規則の keyframes は **translate / scale だけ**（試作の rotate は外す。dynamic の `pw3-card-l/r`・`pw3-type` を書き直す）。`@supports (animation-timeline: view())` の中だけ
3. `afterHtml.ts`:
   - `AfterBuildOptions.pack?: { index: PresentVariantIndex; persona: PresentPersona }`
   - photoPicker: `pack` があるとき `presentMascotPick(images).mascotId` を候補から外す（イラスト 1 回の枠は 2 番目のイラストが使う）。`pack` が無いときは 0.59.0 と同じ
   - 手順 3（ロゴ）の後・手順 4（CSS）の前に `decorateAfterHtml(h, images, pack)` を入れる（大きさの上限・`unsafeAfterHtml` は飾りを含めて検査される）。ID ごとの使用回数は **photoUses（2）を超えない**（超える枠は置かない）
   - CSS: `pack` があり `AFTER_WOW_PACKS === true` なら `AFTER_MOTION_CSS[...]` の代わりに `afterPackCss(key, config)`。パックが無い鍵は 0.59.0 の動きのまま
   - `AFTER_WOW_PACKS`（コードの定数。環境変数ではない）: 当日おかしければ false にして 1 行で 0.59.0 の動きへ戻す
4. `task.ts` `afterHtmlFor`: `brief` を受け取り、`pack: { index, persona: choosePresentPersona(brief).persona }` を渡す。ログに `pack`（列挙）と `mascotSlots`（数）だけ足す（HTML・alt・語は出さない）
5. 試作の既知の問題を直す:
   - **natural の h1 で「に、」が 1 行に残る**: 見出しの行の span に `word-break: auto-phrase; text-wrap: balance`、natural の h1 の文字の大きさを `clamp()` で 1 段下げる。合否は §11.3 の「1〜2 文字だけの行が 0」
   - **natural でマスコットの吹き出し（caption）が写真に重なる**: `.pw-m-cta` を absolute 配置から**流れの中の block（最後の section の末尾・中央寄せ）**に変える。合否は §11.3 の「マスコットの矩形と写真の矩形の重なり 0」（1280 / 390 の 2 幅）
   - **srcdoc の解析（約 1 s）の間に最初の動きが進んでしまう**: 最初の表示の動き（hero の行・Ken Burns・マスコットの登場）に**開始の遅れ `AFTER_PACK_START_DELAY_S`**（初期値 0.6 s [TARGET]、§11.3 で発表 PC 相当の計測から決める）を足す。スクロール連動（view()）には足さない。[DECISION] スクリプトは使えない（sandbox=""・CSP）ので CSS の遅れで吸収する。画面側で iframe の load 後に表示する案は、親から sandbox の中を触れない・load 時点では動きが既に始まっているため採らない
6. 飾りの文字（dynamic のキーワード帯）は After の HTML（sanitize 済み）の nav / h2 から取り、`< > "` を落として `&` をエスケープ（試作 `escText`）。T-A-7 で `<script>` 等を入れても出力が `unsafeAfterHtml` で false

#### 5.3 Unit B: 性格の契約を brief とプロンプトへ（`claude.ts`・`prompts.ts`・`mock.ts`）

1. **BRF-001@1.2.0**: `BRIEF_SCHEMA` に `personality: { type:'string', enum: PRESENT_PERSONAS }`。BRIEF_SYSTEM に 1 行:「personality: 案3 の雰囲気。dynamic（元気・大胆）／storybook（あたたかい・親しみ・子ども）／natural（自然・清潔・安心）／luxe（上質・洗練）から、goal・audience・impressions に合うものを 1 つ。迷ったら natural」。変更理由: 12-04 お客様「案3 はサイトにあったイメージで」。評価: T-B-1〜3 ＋ §11.3 の 3 サイトで keyword の答えと並べる
2. `validateBrief`: 12 キー（旧）と 13 キー（personality つき）の両方を受ける。personality が列挙外なら**項目を落とすだけ**（brief を失敗にしない → keyword fallback）。ルール層の上書き（色・画像・印象）は変えない
3. **STC-001@1.3.0**: 案3（role bold）だけ、役割の行の後ろに `Mood: …`（試作 `MOOD_EN`。persona はコードの列挙 → 固定の英文。LLM の文字は入らない）。案3 の色の行（brandColor が無いとき）を `Choose a palette that fits the mood below and is clearly different from the current page.` に替える（「bold, fresh palette」が natural / storybook と矛盾するため）。案1・案2 の文は 1 文字も変えない（T-B-5）
4. レジストリのコメント（prompts.ts 冒頭の表）と `PRESENT_PROMPT_VERSIONS` を更新。revert の順を書く
5. `mock.ts`: mock の brief に `personality: choosePresentPersona(...).persona`

#### 5.4 Unit C: ④ の段をなくす（画面の導線）

1. `LIVE_STEPS` = `intro, url, hearing, generating, beforeAfter, pdf, closing`。`stepForRunState('ready')` = `beforeAfter`
2. 生成中の「できた案を見る（N案）」→ 最初にできた案を選び `beforeAfter` へ（今の `toCompare` と同じ規則）
3. `BeforeAfterStep`:
   - 比べる案: **案1/案2/案3 の 3 つのボタンを常に出す**（`ChipSelect` の `ready` だけの選択肢を置き換え）。できていない案は押せない＋「作成中」／失敗した案は押せない＋「失敗」
   - 失敗した案があれば、ボタンの下に失敗の文言と**「作り直す」**（`retry('variants')`。今の DesignsStep・GeneratingStep と同じ呼び出し）。`summary.partial` なら「残りを作り直す」
   - 選んでいる案の方向性（`brief.directions[i]`）を After の見出しの下に 1 行（DesignsStep のラベルの移設）
   - **AIチェック**: After の枠の下に「AIチェック」の開閉（**既定は閉じる**）。中身は今の `CheckView` をそのまま移す
   - 「3案に戻る」は外す。左下は空ける（戻る先が無い）。右下の「PDFにまとめる」は今のまま
   - 全画面: 今の BeforeAfter の全画面（前後の案へ動ける）をそのまま使う（DesignsStep の「大きく見る」の代わり）
4. `LivePresentPage`: `step === 'beforeAfter'` で `chosen` が null か ready に無いとき、最初にできた案を `choose`（effect。開き直し・再生成で案が変わったときも）
5. eyebrow の番号: 生成中「③」の次の Before/After を「④ ビフォーアフター」にする（文言のみ）

**④ だけが持っていた機能の行き先**（何も到達不能にしない）:

| ④ が持っていたもの | 0.60.0 の行き先 | 根拠 |
|---|---|---|
| PDF の対象の案（`chosen`） | Before/After の案1/2/3 ボタンで選ぶ（既存の `onChoose`）。null のときは最初にできた案を自動で選ぶ | `LivePresentPage.tsx:212`（`buildPdfInput(..., s.chosen, ...)`）は変えない |
| 失敗した案の「作り直す」・「残りを作り直す」 | Before/After の案ボタンの下（失敗・partial のとき）。生成中の段の「作り直す」も残る | `LiveSteps.tsx:340,348` の移設 |
| AIチェック（要件の反映・気になる点・入力に無い数字） | Before/After の After の下の開閉（既定は閉じる）＋ PDF の AIチェックのページ（今まで通り） | お客様の前で既定で開かないようにする（[SAFE ASSUMPTION]。§13 #4） |
| 「3案に戻る」 | 不要（案の切り替えは同じ画面のボタン）。外す | ユーザー「ビフォーアフターを並べる画面だけでいい」 |
| 全画面（大きく見る・前後の案へ） | Before/After の「全画面」（前後の案へ動ける。既存） | `LiveSteps.tsx:394,431` |
| 案の方向性の一言（directions） | After の見出しの下に 1 行 | — |
| 3 案のサムネイルを並べる一覧 | **なくす**（ユーザー決定） | — |

#### 5.5 コミット（単独で revert できる順）

| # | コミット | 単独で revert したとき |
|---|---|---|
| C0 | U0 契約（型・純粋関数・テスト・ai:gen） | A・B が依存するので、戻すなら A・B の後（§12） |
| A1 | `afterPacks.ts` ＋ `afterHtml.ts` の `pack` 任意引数 ＋ photoPicker ＋ テスト（**呼び出し元はまだ渡さない**） | 何も変わらない（未使用のコードが消えるだけ） |
| A2 | `task.ts` で `pack` を渡す（ここで本番の出力が変わる） | 0.59.0 の動きへ戻る。または `AFTER_WOW_PACKS=false` の 1 行 |
| B1 | BRF-001@1.2.0（schema・validate・system・mock） | personality が無くなり keyword fallback（A は動き続ける） |
| B2 | STC-001@1.3.0（案3 の Mood 行と色の行） | 案3 の Stitch への文が 0.59.0 に戻る（パックは keyword の性格で付く） |
| C1 | ④ の段をなくす（model・page・steps・テスト） | ④ の段が戻る（A・B と独立） |
| D | docs（CHANGELOG・PRESENT_LIVE_PLAN・本書の結果） | — |

各コミットの前に `git diff --cached --stat` で上の範囲に収まることを確かめる。

---

### 6. 再利用する既存機能

| 用途 | 既存資産 | 再利用可否 | 不可の場合の理由 |
|---|---|---|---|
| パックの CSS・飾り | 試作 `prototypes/present-wow/packs.cjs`（承認済み） | **可（移植）** | CJS → TS。rotate の除去と既知 3 件の修正だけ足す |
| 性格の選び方・Mood 行 | 試作 `personality.cjs` | **可（契約へ移す）** | — |
| 画像の差し替え | `afterSrcDoc`（data-pimg の ID・photoUses=2） | 可（変更なし） | — |
| 使える画像の判定 | `presentUsableImageIds`（contract） | 可 | — |
| 安全の検査 | `afterCss`・`unsafeAfterHtml`・AC-8 のテストの括弧の対応の関数（`present-after.test.mjs:305`） | 可（パックのテストでも使う） | — |
| 色の取り出し | `parseTailwindConfig` | 可 | — |
| 案の切り替え・全画面 | `BeforeAfterStep` の `FullView`・`cycleIndex`・`useAfterView` | 可 | — |
| AIチェックの表示 | `CheckView`（LiveSteps.tsx:359） | 可（移設） | — |
| 作り直し | `retry('variants')`・`summarizeVariants` の `partial` | 可 | — |
| 評価ハーネス | 試作 `build.cjs`・`swap.mjs`・`shoot.cjs` | 可（本番の `pack` 引数を呼ぶ形に直して `eval060.cjs`） | — |

新しい依存は足さない（Playwright は既存の場所を `PLAYWRIGHT_DIR` で渡す。リポジトリの依存に入れない）。

### 7. DB 変更

なし。`brief.personality` は run 文書の `brief`（サーバだけが書く一時データ・TTL つき）の中の任意項目。rules・index の変更なし。古い run には無い（fallback）。

### 8. API 変更

なし（callable の入出力は変えない）。内部の `buildAfterHtml` に任意引数 `pack` が増えるだけ（未指定は 0.59.0 と同じ）。

### 9. UI 変更

あり。
- 変更する画面: /present のライブ提案（④ デザイン案の段を削除・ビフォーアフターの段に案ボタン・作り直し・方向性・AIチェックの開閉を移す）。After の iframe の中身（演出パック）
- 一貫性: 既存の `StatusPill`・`Button`・`SlideFrame`・`ChipSelect` の見た目（tokens）に従う。新しい部品は作らない
- Designer: ui-ux-designer の Plan Review で §5.4 の配置（ボタン・作り直し・AIチェックの開閉）を確認する

### 10. Security 影響

小（あり）。
- 認証・認可・Secrets・外部公開面: 変更なし
- 外部 AI へ送るもの: Stitch へ案3 だけ**コード固定の英文 1 行**（persona の列挙 → 固定文）。お客様の文字・URL は増えない。Claude（BRF）の出力に enum 1 語
- After の HTML: コードが足すのは `<img data-pimg="数字" src="data:," alt="" aria-hidden="true" class="pw-…">` と `<div class="pw-…">`・nav/h2 から取った語（エスケープ）だけ。`unsafeAfterHtml`・CSP・sandbox はそのまま、飾りの**後**に検査
- security-engineer: 実装後に A2・B2 の差分だけ確認（設計の承認は不要と判断。理由: 送る範囲・境界を変えない）

---

### 11. テスト方法

#### 11.1 自動テスト（AC と対応）

| AC | テストケース | 種別 |
|---|---|---|
| AC-1 契約 | T-U0-1 `choosePresentPersona`: brief.personality 優先／列挙外は無視／aigran 相当（保育・あたたかい・信頼）→ storybook／clinic → natural／hotel → luxe／IT → dynamic／語なし → natural（default）／null → natural | Unit |
| | T-U0-2 `presentMascotPick`: イラスト 0 枚 → null／1 枚 → mascot のみ／面積最大／skip・寸法 0 を除く／同面積は id 小 | Unit |
| | T-U0-3 `presentAfterPackKey`・`PRESENT_PERSONA_PACK.luxe === 'natural'`・`npm run ai:check` 一致 | Unit |
| AC-2 安全 | T-A-1 全パック（5 鍵 × 色あり／色なし）で `afterCss(css) === css`、`url(`・`@import`・`\` なし | Functions |
| | T-A-2 全パック: 動きの規則はすべて reduced-motion の中（括弧の対応で外を取り出し、外に `animation` が 0） | Functions |
| | T-A-3 全パック: opacity / clip-path は `@keyframes` の `from` の中だけ・fill は backwards/both・遅れ ≤ 1.6 s | Functions |
| | T-A-4 全パック: `animation-timeline:view()` の規則が使う keyframes は translate / scale だけ（rotate・opacity なし）・`@supports` の中 | Functions |
| | T-A-5 飾りの後の HTML が `unsafeAfterHtml` で false・CSP meta が先頭のまま | Functions |
| AC-3 マスコット | T-A-6 `pack` ありで photoPicker がマスコットの ID を写真枠に入れない／マスコットの枠が案ごとに 1〜2 個／ID ごとの `data-pimg` は ≤ 2（photoUses）／イラスト 0 枚のサイトは枠 0 で ok | Functions |
| | T-A-7 キーワード帯: nav に `<script>`・`"`・`&` を含む語 → 出力に生の `<script` なし・unsafe false | Functions |
| | T-A-8 section の無い HTML・main の無い HTML でも status ok（形だけ失う・壊れない） | Functions |
| AC-4 互換 | T-A-9 `pack` 未指定 / `AFTER_WOW_PACKS=false` 相当で出力が 0.59.0 と同一（既存の AC-8 のテストが緑のまま） | Functions |
| | T-A-10 `task.ts` 経由（present-flow の既存フロー）で案ごとに pack が付き、ログに HTML が出ない | Functions |
| AC-5 性格 | T-B-1 BRIEF_SCHEMA に personality（enum 4）・required | Functions |
| | T-B-2 `validateBrief`: 13 キー＋列挙 → 保持／列挙外 → 項目なしで brief は成功／12 キー（旧）→ 成功 | Functions |
| | T-B-3 mock の brief に personality が入る | Functions |
| | T-B-4 `buildStitchPrompt` 案3: persona ごとに `Mood:` 行が 1 本・色の行が新しい文・末尾は `</content>`・字数上限内 | Functions |
| | T-B-5 案1・案2 の prompt が 0.59.0 と**完全一致**（同じ入力で文字列比較） | Functions |
| AC-6 導線 | T-C-1 `LIVE_STEPS` に designs が無い・`stepForRunState('ready') === 'beforeAfter'`・`run` の前進が beforeAfter へ | Unit |
| | T-C-2 `BeforeAfterStep` に案1/2/3 のボタンが 3 つ・作成中/失敗は disabled・失敗時に「作り直す」・partial で「残りを作り直す」・「3案に戻る」が無い | Unit（静的描画） |
| | T-C-3 `firstChoosable`: chosen null → 最初の ready／chosen が失敗 → 最初の ready／ready 0 → null | Unit |
| | T-C-4 AIチェックの開閉が既定で閉じ、開くと CheckView の中身（○/△・気になる点）が出る | Unit |
| | T-C-5 `buildPdfInput` の `chosenIndex` は Before/After で選んだ案（既存テストの維持） | Unit |
| 全体 | `npm run test:unit`・`npm run test:functions`・`npm run test:rules`・`npm run typecheck`・build・`node scripts/ai-verify.mjs`（件数つきで報告） | — |

- **Regression として必ず守る既存挙動**: 0.59.0 の AC-8/AC-9（Stitch の動きが残る・pack なしの出力）、0.58.0 の画像差し替え（afterSrcDoc・photoUses）、0.59.1 の費用を出さない表示、PDF の 7 ページ構成、生成中の段の「作り直す」、削除の確認
- **既知の失敗**: 0.59.0 で「unit 1 件の既知の失敗」がある（`8ba806a` の記録）。0.60.0 の前後で件数と名前が同じであることを確かめ、増えたら原因を調べる

#### 11.2 手元の操作確認（mock port。`npm run dev`）

1. URL → ヒアリング → 生成中 →「できた案を見る」で Before/After に直接入る（④ が出ない）
2. 案1/2/3 のボタンで After が切り替わり、動きが最初から再生される
3. mock で案2 を失敗させ、ボタンが「失敗」・「作り直す」で案2 が戻る
4. 「最近のライブ提案」から ready の run を開くと Before/After・案1 が選ばれている
5. PDF の After が選んだ案になる・AIチェックのページがある

#### 11.3 評価プロトコル（ハーネス → 本番 1 回）

**ハーネス**（`prototypes/present-wow/eval060.cjs`。本番の `functions/lib` と `afterSrcDoc`・`frameSrcDoc` を呼ぶ。出力はリポジトリの外 `<scratchpad>/eval-060/`。お客様のデータはコミットしない）

| 題材 | 入力 | 確かめたい性格 |
|---|---|---|
| S1 aigran（実データ） | before.html と Stitch の r0-v0..2（12-04 の試作の入力。**置き場所は §13 #3**） | storybook（keyword）。dynamic は出ないこと |
| S2 合成: 医院（イラスト 0 枚・写真 3 枚） | 合成の before と、テストの Stitch fixture を元にした 3 案 | natural・マスコットの枠 0 で壊れない |
| S3 合成: ホテル（section の無い構成・イラスト 1 枚） | 同上 | luxe → natural のパック・形だけ失う |

| 観点 | 合否基準（事前に固定。結果に合わせて緩めない） | 測り方 |
|---|---|---|
| 安全 | 3 題材 × 3 案すべて: afterCss 一致・unsafe false・status ok（S3 は ok か既存の fallback） | build-report |
| 見えない中身 | 開始から 2.5 s 後に `opacity<0.05` か `visibility:hidden` の本文要素 0／reduced-motion で 0.3 s 後に 0 | Playwright（1280×860・390×844） |
| マスコット | S1 の 3 案すべてでマスコットが見える（矩形 > 0）／写真枠にマスコットの ID 0／ID ごとの使用 ≤ 2 | DOM ＋ スクショ |
| 既知 1: 孤立した行 | natural の h1 で 1〜2 文字だけの行 0（1280・390） | 行の矩形を数える |
| 既知 2: 重なり | natural のマスコットと写真の矩形の重なり面積 0（1280・390） | DOM |
| 既知 3: 最初の動き | iframe を挿入してから load までの時間 T を 5 回測り [n=5]、`AFTER_PACK_START_DELAY_S ≥ T の中央値` にする。load 直後のスクショで hero の行がまだ出始め（最初の行の translate が初期値の 80% 以上残る） | performance.now ＋ スクショ |
| 違いが言えるか | ユーザーが 3 案を並べて違いを一言ずつ言える・0.59.0 と並べて wow を選ぶ（**上下の順を入れ替え、どちらが新しいか伏せる**） | 12-06 午前、ユーザー 1 人 [n=1]（盲検。人数が少ないので「傾向」まで） |

**本番 1 回**（**ユーザーの GO が必要。課金あり**）: デプロイ後、aigran で 1 run（Stitch 3 案）。合否: 3 案すべて After が HTML で出る・案3 が storybook か natural（dynamic でない）・マスコットが 3 案で見える・見えない中身なし（目視）・ログに `pack` と `mascotSlots`。Stitch は非決定なので n=1 は「傾向」。案3 の性格が合わなければ B2 を revert（パックは残す）か、ユーザーと相談。

---

### 12. Rollback 方法

- コード: §5.5 のコミットを逆順に revert（D → C1 → B2 → B1 → A2 → A1 → C0）。**当日の速い戻し**: `AFTER_WOW_PACKS = false`（1 行）で 0.59.0 の動き＋写真の選び方に戻る（functions の再デプロイ）。④ の段だけ戻すなら C1 を revert（hosting の再デプロイ）
- データ: なし（brief.personality は任意項目。古いコードは読まない・無視する。run は TTL で消える）
- 設定 / 環境変数: なし
- 想定所要時間: 定数の切り替え＋functions デプロイ 約 10 分／hosting だけ 約 5 分／前の hosting 版への rollback（Firebase の版の切り替え）約 2 分

---

### 13. UNKNOWN（決まっていないこと）

| # | 内容 | 分類 | 対応 |
|---|---|---|---|
| 1 | 本番での評価 run（課金あり）の可否と時刻 | **NEED CONFIRMATION** | ユーザーの GO を 12-06 午後のデプロイ後に取る。取れなければ本番では動かさずハーネスの結果だけでリハーサル |
| 2 | 本番デプロイ（functions ＋ hosting）の GO | **NEED CONFIRMATION** | 12-06 午後目安（§14） |
| 3 | aigran の Stitch の生の出力（r0-v0..2.html）の置き場所。`<scratchpad>` の下を `find -maxdepth 6` で探して見つからない（`wow-out` には build 後の HTML と before しか無い） | INVESTIGATION REQUIRED | 12-05 朝に試作のセッションの記録を探す。無ければ (a) 本番の aigran の run の `variants.html` を読む（本番データの読み取り＝ユーザーの GO が要る）か (b) `wow-out/base-v*.after.html` から `<style>` と CSP を外して近似の入力を作る（[INFERENCE] 近似。評価は「傾向」まで） |
| 4 | AIチェックを Before/After に出すか（既定で閉じた開閉）、画面から外して PDF だけにするか | SAFE ASSUMPTION | 既定で閉じた開閉で出す（到達できる・お客様の前で自動では開かない）。ユーザーが外したいなら 1 行で外せる |
| 5 | 発表の PC のブラウザ（Chrome か）。`word-break: auto-phrase`・`animation-timeline: view()` は Chrome 系だけ | NEED CONFIRMATION（軽） | 他のブラウザでも「形は残る・見える」ように作る（§5.2-2）。孤立した行の修正は Chrome 前提 → ユーザーに確認 |
| 6 | 案3 の性格の名前（「絵本風」等）を画面に出すか | SAFE ASSUMPTION | 出さない（directions の一言だけ）。性格はログにだけ残す |
| 7 | luxe のパック | DECISION（§5.1） | 12-08 は natural で代用。12-08 後に作る（TODO） |

---

### 14. 想定所要時間・分割案と 12-06 正午の切り線

| Unit | 書き込み範囲（重ならない） | 内容 | 時間 |
|---|---|---|---|
| U0 | `src/shared/ai/presentContract.ts`・`functions/src/ai/shared/presentContract.ts`（生成）・`tests/unit/presentContract.test.mjs` | §5.1 | 0.5 h |
| A | `functions/src/present/afterPacks.ts`（新）・`afterHtml.ts`・`task.ts`・`tests/functions/present-after*.test.mjs`・`prototypes/present-wow/eval060.cjs` | §5.2 ＋ 既知 3 件 ＋ T-A-* | 5 h |
| B | `functions/src/present/claude.ts`・`prompts.ts`・`mock.ts`・`tests/functions/present-ai.test.mjs` | §5.3 ＋ T-B-* | 2 h |
| C | `src/features/present/live/presentLiveModel.ts`・`LiveSteps.tsx`・`LivePresentPage.tsx`・`tests/unit/presentLiveUi.test.mjs`・`presentAfterImages.test.mjs`・`presentBeforeManual.test.mjs` | §5.4 ＋ T-C-* | 3 h |
| — | 統合・docs（D）・code-review 1 回・修正 1 回・ハーネス評価（§11.3）・security の差分確認・verifying-work | | 4 h |
| **計** | 直列 約 14.5 h／**U0 のあと A・B・C を 3 並列（子ごとに別の worktree）で約 9〜10 h** | | |

**日程**: 12-05 朝 U0 → 12-05 昼〜夕 A・B・C 並列 → 12-05 夜 統合 → 12-06 午前 レビュー・修正・ハーネス評価・ユーザーの盲検の見比べ → **12-06 正午 切り線** → 12-06 午後 ユーザーの GO でデプロイ → 本番 1 run（GO）→ 12-07 リハーサル

**切り線（12-06 正午に緑でないものは 0.60.0 から外す）**

| 優先 | 内容 | 遅れたときに出すもの |
|---|---|---|
| Must | C1（④ をなくす。ユーザー決定・リスク低） | C1 が緑でなければ ④ を残したまま（0.59.1 の画面） |
| Must | A1・A2 の案1・案2 のパック＋マスコット＋安全のテスト（T-A-1〜9） | A が緑でなければ `AFTER_WOW_PACKS=false` で 0.59.0 の動き（= 0.59.1 ＋ C1 で出す） |
| Should | A の案3 の性格のパック（storybook・natural・dynamic）＋既知 3 件 | 間に合わない性格は 0.59.0 の lively の動き（パックの鍵が無い案は 0.59.0 のまま。§5.2-3） |
| Should | B1・B2（BRF の personality・STC の Mood 行） | **B が無くても案3 は keyword fallback で性格が決まる**（U0 の関数）。Mood 行なしの Stitch 出力にパックが付く |
| Could | luxe のパック | 12-08 後 |
| Won't（12-08） | alt によるマスコットの判定・view() での rotate・3 案のサムネイル一覧 | — |

落とす順: luxe → B2 → B1 → 案3 の性格パック（dynamic → natural → storybook の順に落とす。aigran は storybook）→ A 全体。C1 は最後まで残す。

---

### 15. 過去の問い（lesson-questions の出力に答える）

`node scripts/lesson-questions.mjs --plan`（体制側。2026-12-04 実行・8 件）の結果:

| 学びの ID | 問い | 回答 |
|---|---|---|
| kazumasaueno-2026-11-08-02 | 実装の子を並列にするなら子ごとに worktree | §14: U0 を wt-060 でコミットした後、A・B・C は**子ごとに別の worktree**（`feat/present-060` から枝 `feat/060-a`・`-b`・`-c`）。書き込み範囲は §14 の表で重ならない。親が wt-060 へ順に merge |
| kazumasaueno-2026-11-10-01 | 他の端末で同じ作業が進んでいないか | 確認済み（2026-12-04 afro-cms-demo）: `git branch -a` と `git log --all --since=2026-12-02` を 060 / wow / persona / mascot で検索 → 本ブランチと試作 `proto/present-wow` だけ |
| kazumasaueno-2026-09-10-10 | コミット直前に `git diff --cached` | §5.5: 各コミットの前に `git diff --cached --stat` で単独 revert の範囲を確かめる |
| kazumasaueno-2026-09-07-02 | 判定を緩める変更は呼び出し元を全部 Grep | 判定は緩めない（afterCss・unsafeAfterHtml・CSP・sandbox・photoUses は §3 で不変）。`buildAfterHtml` の呼び出し元は `task.ts:425` の 1 か所、`buildStitchPrompt` は `stitch.ts:402` の 1 か所、`validateBrief` は `claude.ts:332`（Grep 済み）。validateBrief は 12 キーも受けるように**広げる**が、受けた値の検査（型・列挙）は緩めない |
| kazumasaueno-2026-11-06-01 | ID で branch / log を切らずに検索 | 上の 11-10-01 と同じ検索（head で切っていない） |
| hq-2026-08-28-01 | where＋orderBy を書いたら indexes に足す | 該当なし（新しいクエリなし） |
| kazumasaueno-2026-11-27-02 | 「無い」と結論する検索は範囲を書く | §13 #3: aigran の Stitch の生の出力を探した範囲＝`C:/Users/afro/AppData/Local/Temp/claude` 以下 `-maxdepth 6` と afro-cms-demo の prototypes。それ以外（他の PC・本番の run）は範囲外 → INVESTIGATION REQUIRED のまま |
| kazumasaueno-2026-09-08-02 | バッチのクエリを本番前に確かめる | 該当なし（バッチ・定期実行を足さない） |
