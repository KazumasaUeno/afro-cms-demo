# Implementation Plan: 0.59.0 3 案を「今のサイトの面影 → 中間 → 思いっきり」に分け、CSS だけの動きを付ける

- **作成**: 2026-12-04 / ai-engineer（計画のみ。実装は Plan Review 後）
- **状態**: 計画（Plan Review 待ち）
- **規模（提案）**: **XL**（CLAUDE.md 3章のリスク要因が 2 つ: External API（Stitch へ送る中身が変わる）＋ Database（run 文書に項目を追加）。どちらも軽いが「複数なら XL」に従う。最終判定は lead-architect）
- **対象アプリ**: afro-cms（/present ライブ営業プレゼン。本番 0.58.0 = origin/main fb789d4）
- **ブランチ**: `feat/present-resemblance`（origin/main fb789d4 から）
- **関連**: `docs/design/PLAN_0.58.0_AFTER_SITE_IMAGES.md`（After の静的 CSS・CSP）／ `docs/design/PRESENT_LIVE_PLAN.md` §7（脅威）／ `docs/design/AI_SEND_REDACTION_POLICY.md` §4（経路ごとの範囲）／ `functions/src/present/prompts.ts`（プロンプトレジストリ）
- **Plan Review**: lead-architect ＋ **security-engineer（外部 AI へ送る項目が増えるため必須）**

---

### 1. 目的

> ユーザー（2026-12-04 チャット）: 「今のサイトの面影を残した改善案。今のデザインと似ているが動きもあっていいと思うイメージにしたい」
> ユーザー決定（2026-12-04 チャット。lead の段階案を置き換え）:
> - 案1 = 今の見た目（面影）を残す: 同じ色・同じセクション順と構成のまま整え、CSS の動きを足す
> - 案2 = 中間: 色と雰囲気は残し、構成を組み替え、動きあり
> - 案3 = 思いっきり: 色も構成も自由に変える（今日の Stitch の挙動に近い）

12-08 のプレゼンで、お客様が「自分のサイトが良くなった」と感じられる案（案1）から「ここまで変えられる」案（案3）まで、**変化の幅が保証された 3 案**を出す。今日は 3 案とも今のサイトと全く違って見え、比較の起点が無い。

#### 1.1 なぜ今は似ないのか（原因）

| # | 事実 / 推論 | 根拠 |
|---|---|---|
| 1 | [FACT] Stitch のプロンプトに今のサイトの色は入らない。色の行は `brandColor`（有効な hex）→ それ以外で colorPolicy='keep' なら固定文「Use a calm, neutral palette with one accent color.」 | `functions/src/present/prompts.ts:228`・`:241` |
| 2 | [FACT] `brandColor` は brief（Claude）が「**回答に**色の指定があれば "#RRGGBB"、無ければ null」で作る。brief に渡るのは outline（タイトル・見出し・ナビ・本文の文字）と回答だけで、CSS は渡らない | `prompts.ts:141`・`:162-168`／`site.ts:146-149`（outline は文字だけ） |
| 3 | [FACT] 回答の色の入口は d2-color の自由記述（「使いたい色（例：#1E88E5、明るい緑）」）だけ | `src/shared/ai/presentContract.ts:336-340` |
| 4 | [INFERENCE] よって、お客様が色を口で言わない限り `brandColor` は null で、「今の色を残す」を選んでも Stitch は今の色を知らない。3 案の方向性（`directions[3]`）も Claude 任せで「互いに違う方向」とだけ指示している（`prompts.ts:144`）ため、3 案とも今のサイトから離れる | 1〜3 から |
| 5 | [UNKNOWN] 12-04 本番 aigran run の `brandColor` の値。handoff（体制側 `docs/knowledge/handoff/task-afro-cms-live-presentation-stitch-12-08.md:28`）・CHANGELOG・TODO に記録が無い。本番 Firestore の run 文書は読んでいない（このPCの gcloud 既定が別案件の本番であり、読み取りでも本番に触れないため）。確かめるなら lead がユーザーの GO を得て run 文書の `brief.brandColor` を 1 項目だけ読む（TTL 48h のうちに）。**計画は値に依存しない**（新しい経路は brief の外で色を取る） |

---

### 2. 変更対象

| ファイル / 領域 | 変更内容 | 種別 | Unit |
|---|---|---|---|
| `src/shared/ai/presentContract.ts`（→ `node scripts/gen-ai-shared.mjs` で functions 側を再生成） | `PresentSiteStyle` 型（`bg` / `text` / `primary` / `accent`: `'#RRGGBB' \| null`、`fontKind`: `'sans' \| 'serif' \| 'rounded' \| null`、`fontName`: 許可リストの名前 \| null）と型ガード `isPresentSiteStyle`、`PresentRunDoc.siteStyle?: PresentSiteStyle \| null`、`PRESENT_FONT_ALLOWLIST`（約 30 件の公開 Web フォント名）、`PRESENT_VARIANT_ROLES`（案ごとの役割の ID: `resemble` / `middle` / `bold`） | 変更（追加のみ） | U0 |
| `functions/src/present/siteStyle.ts`（新規） | 取得済みの CSS 文字列と HTML の `<style>`・style 属性から、規則だけで色 4 つと書体の種類を決める純粋関数 `extractSiteStyle`（LLM を使わない。§5.2） | 追加 | U1 |
| `functions/src/present/site.ts` | `snapshotSite` の中で、すでに取得・安全化した CSS（`usedSheets` / `usedStyleImports`。`site.ts:224-244`）と HTML から `extractSiteStyle` を呼び、snapshot に `siteStyle` を足す（**新しい通信なし**） | 変更 | U2 |
| `functions/src/present/ports.ts` | `SiteSnapshot.siteStyle` と `StitchGenerateInput.siteStyle?` の型 | 変更 | U2 |
| `functions/src/present/request.ts` | run 文書を作るとき `siteStyle: snap?.siteStyle ?? null` を書く（`request.ts:142-146` の並び） | 変更 | U2 |
| `functions/src/present/task.ts` | 案の生成で `isPresentSiteStyle(claimed.siteStyle)` を通した値を `rt.stitch.generate` へ渡す（`task.ts:471`）。After の組み立て（`afterHtmlFor`・`task.ts:417-423`）へ案の番号から決めた動きの強さを渡す | 変更 | U2・U4 |
| `functions/src/present/prompts.ts` | **PRM-PRES-STC-001 → 1.2.0**: 案の役割を**コードの固定文**にし、brief の `directions[i]` は役割の中のニュアンスに格下げ。案1・案2 は抽出した色、案1 は今の見出しの順をそのまま。動きは CSS だけと明記（§5.3）。**PRM-PRES-BRF-001 → 1.1.0**: `directions` の説明を「3 案の役割（今の面影／中間／思いっきり）の中でのニュアンス」に変える（§5.5） | 変更 | U3・U5 |
| `functions/src/present/stitch.ts`・`functions/src/present/mock.ts` | 入力の型に `siteStyle` を通すだけ（mock は固定の色を返す） | 変更 | U2 |
| `functions/src/present/afterHtml.ts` | コード所有の動きの層 `AFTER_MOTION_CSS`（`:where()` で詳細度 0・`prefers-reduced-motion` で無効・`@supports (animation-timeline: view())` で段階的に強化）を `AFTER_BASE_CSS` の直後に足す。`buildAfterHtml` の options に `motion: 'subtle' \| 'lively' \| 'none'`（§5.4） | 変更 | U4 |
| テスト（`functions` のユニット・`tests/unit/presentContract.test.mjs`・`tests/unit/presentAfterImages.test.mjs` 等） | §11 | 追加 | 各 U |
| `docs/design/AI_SEND_REDACTION_POLICY.md` §4・`docs/CHANGELOG.md`・`docs/TODO.md` | Stitch へ送る項目（色の hex・許可リストの書体名・書体の種類）を追記 | 変更 | U6 |

---

### 3. 変更しない部分（重要）

| 領域 | 触らない理由 |
|---|---|
| After の安全化（`afterCss`・`cleanCss`・`unsafeAfterHtml`・script の全削除）と `PRESENT_AFTER_CSP` | 0.58.0 で security が APPROVED WITH CONDITIONS を出した境界。動きは今の境界の中で足す（§5.4 で通ることを確認済み） |
| `parseTailwindConfig` の許可リスト `ALLOWED_THEME_KEYS`（`afterHtml.ts:38`） | `keyframes` / `animation` を足せば Stitch の tailwind.config の動きも After に出るが、S4（eval しない字句解析）の守りを広げる変更になる。今回は `<style>` 経由とコード所有の層で足りる。必要なら 12-08 後に別件 |
| iframe の sandbox=""・LiveFrame の縮小表示・`afterSrcDoc` の画像差し替え | 画面側は変えない（動きは iframe の中の CSS だけで完結） |
| PRM-PRES-ANL-001・PRM-PRES-CHK-001・Claude の JSON Schema（`claude.ts`） | brief の形（`directions` は 3 件の文字列のまま）を変えない。BRF は説明文だけ変える |
| 費用の上限・予約（`cost.ts`・`reserveFor`）・Stitch の呼び出し回数 | 呼び出し回数は変わらない（プロンプトが約 400 字長くなるだけ。Stitch は 1 回あたりの課金） |
| Before の取得・画像の埋め込み・SSRF の守り（`fetchFollow`） | 色の抽出は取得済みの CSS を読むだけ |
| ヒアリングの質問（`PRESENT_QUESTIONS`） | 質問を増やさない。d2-color の「残す／変えてよい」は残すが、案の役割は回答で変えない（§5.1） |
| 画面（/present の UI 文言・ラベル） | 案のラベルの変更（「面影」「中間」「思いっきり」と出すか）は ui-ux / PM の判断。今回は入れない（§13 U-4） |

---

### 4. 影響範囲

| 影響先 | 内容 | 深刻度 | 対策 |
|---|---|---|---|
| Stitch への送信内容 | 色の hex（最大 4）・書体の種類・許可リストの書体名（最大 1）・固定の役割文・今の見出しの順（outline の見出しは今も `<content>` で送っている） | 中 | security の Plan Review。値は正規表現と許可リストを通したものだけ。サイト由来の自由文字列は増えない（§10） |
| run 文書（`presentRuns/{id}`） | `siteStyle` を追加（約 150 バイト）。書くのは Functions だけ（`firestore.rules:1011-1014`）、読むのは所有者の管理者だけ。TTL（expireAt）は既存のまま | 低 | 追加のみ。古い run は `siteStyle` が無い → 案1・案2 は従来の色の行に戻る（§5.3） |
| callable（run の作成）の CPU 時間 | CSS（最大 `cssTotalBytes` = 1.5 MB）を 1 回走査 | 低 | 線形の走査だけ（入れ子の繰り返しの正規表現を使わない）。上限 50 ms [TARGET] を超えたら打ち切って null（テストで 1.5 MB の合成 CSS を測る） |
| After の HTML の大きさ | 動きの層 約 1.5 KB | 低 | `variantHtmlBytes` の上限内（今の 48〜62 KB に対して小さい） |
| Stitch のスクリーンショット（fallback 表示・案カード） | 静止画なので動きは見えない | 低 | 想定どおり。動きは After（iframe）でだけ見える |
| 0.58.0 より前・0.59.0 より前の run | `siteStyle` 無し・動きの層は After を作るときに付くので、0.59.0 以降に生成された案だけ | 低 | 新しい run で見せる（リハーサルは新規 run） |
| 案の性格の変化 | 今日の 3 案（全部違う方向）→ 案1 は今に近い | 中（UX） | ユーザー決定どおり。評価（§11.3）で案1 の近さ・案3 の大胆さを確かめる |

---

### 5. 実装方法

#### 5.1 案の役割はコードで固定する [DECISION ai-engineer 2026-12-04・ユーザー決定 12-04 に従う]

`PRESENT_VARIANT_ROLES = ['resemble', 'middle', 'bold']`（index 0/1/2）。役割の英文はプロンプトのコードにだけ書く（レジストリ = `prompts.ts`）。

| 案 | 役割 | 色 | 構成 | 動き |
|---|---|---|---|---|
| 案1 resemble | 今のページの見た目と雰囲気をそのまま残し、余白・文字の大きさの階層・揃えを整える | 抽出した 4 色を**そのまま**使う（濃淡の変化は可・新しい色相は足さない） | **今の見出しの順**（outline の見出し・上から最大 10 件）を同じ順で残す。ヘッダー → ヒーロー → 各セクション → フッターの並びを変えない | 控えめ（subtle） |
| 案2 middle | 色と雰囲気は残し、目的（goal）に合わせて構成を組み替える | 抽出した 4 色 | brief の `sections`（提案の順）。統合・並べ替え可 | ふつう（lively） |
| 案3 bold | 今のページから**はっきり違う**大胆な案。色も構成も自由 | 抽出した色は**送らない**（データ最小化。今の挙動と同じ） | brief の `sections` | ふつう（lively） |

- `brief.directions[i]` は「Additional nuance (must not override the role above): …」として役割の後ろに置く（120 字で切る。今と同じ `line()`）。役割と矛盾する指示（例: 案1 で「色を一新」）は役割が優先とプロンプトに書く
- **お客様が色を口で指定した（`brandColor` が有効な hex）**: 3 案すべてで primary をその色にする（お客様の明示の希望 > 抽出）。[SAFE ASSUMPTION] 戻せる・プロンプトだけ
- **d2-color で「変えてよい」（colorPolicy='change'）**: 役割は変えない（案1 は今の色のまま）。ユーザー決定「3 案の分かれ方を保証する」を優先。[SAFE ASSUMPTION] lead の確認事項（§13 U-2）
- 抽出に失敗した（`siteStyle` が null か primary が null）: 案1・案2 は「Keep the colors of the current page as described in <content>」ではなく、今の固定文（calm, neutral palette…）に戻す。案1 の構成（見出しの順）は色が無くても効く

#### 5.2 色と書体の抽出（`siteStyle.ts`。規則だけ・LLM を使わない）

LLM 以外で決まる（CSS の宣言を数えるだけ）ので規則で行う（ai-engineer §1「正規化・補完・検証 = ルール」）。

1. 入力: `usedSheets`・`usedStyleImports` の CSS（`cleanCss` 済み）＋ HTML の `<style>` の中身 ＋ style 属性（先頭から最大 2,000 個）。合計の文字数は既存の上限（`cssTotalBytes`）以内
2. いちばん内側の `{…}` ごとに（`afterHtml.ts:316` と同じ `/\{([^{}]*)\}/g`）直前のセレクタと宣言を読む。対象の宣言: `color` / `background` / `background-color` / `border(-*)-color` / `fill` / `--*`（カスタムプロパティ）
3. 値の正規化: `#rgb` / `#rrggbb` / `#rrggbbaa`（α ≥ 0.5）/ `rgb()` / `rgba()`（α ≥ 0.5）/ `hsl()` → `#RRGGBB`（大文字）。`var()`・`currentColor`・名前色（`white`・`black` 以外）は数えない
4. 重み: セレクタに `body` / `html` / `:root` → 3、`header` / `nav` / `.btn` / `button` / `.cta` / `h1` / `h2` / `a` → 2、それ以外 1
5. 決め方:
   - `bg` = `body`/`html` の背景（無ければ `#FFFFFF`）。`text` = `body`/`html` の `color`（無ければ明度の低い無彩色で最多）
   - `primary` = 彩度 ≥ 0.25 かつ明度 0.15〜0.85 の色（HSL）で重みの合計が最大のもの
   - `accent` = 同じ条件で、primary と色相が 30° 以上離れた次点（無ければ null）
6. 書体: `font-family` の先頭の名前を重みで数え、最多のものを `PRESENT_FONT_ALLOWLIST` と照合（一致したときだけ `fontName`）。`fontKind` は総称（serif / sans-serif）・名前の手がかり（`Mincho` / `明朝` / `Serif` → serif、`Rounded` / `丸ゴ` / `Maru` → rounded、他 → sans）。**許可リスト外の名前は送らない**
7. 締め切り 50 ms [TARGET]・例外は null（`snapshotSite` は例外を投げない方針のまま）。結果は**値だけ**（セレクタ・URL・CSS の断片は持たない）

#### 5.3 PRM-PRES-STC-001@1.2.0 の組み立て

`buildStitchPrompt(input: { index; brief; outlineText; images?; siteStyle? })`。今の行（Japanese・UI 画面・`<content>` はデータ・連絡先を作らない・JS 禁止・Goal・Audience・Impression・Imagery・Sections・Must keep・Summary・画像の件数）は残す。変える行だけ:

- `Role for this variant (n of 3): <固定の役割文>` ＋ `Additional nuance …: <directions[i]>`
- 色の行（案1・案2 で siteStyle あり）: `Use the current page's colors exactly: background #…, text #…, primary #…, accent #…. Do not introduce other hues; tints and shades of these are fine.`（案2 は "Keep these colors and mood"）。案3: `brandColor` があればその色、無ければ `Choose a bold, fresh palette that is clearly different from a typical corporate page.`
- 書体の行（案1・案2）: `Typeface: <fontName> (<fontKind>) or a similar Japanese <fontKind> font.` / fontName が無ければ種類だけ
- 構成の行: 案1 = `Keep the current section order exactly: <outline の見出し最大 10 件・各 24 字・ / 区切り>`（見出しが 2 件未満なら brief.sections）。案2・案3 = 今の `Sections in order:`（brief.sections）
- 動きの行（3 案共通。強さは案で変える）:
  - `Add CSS-only motion. Define @keyframes and the animation classes inside a <style> element in <head>, not in tailwind.config. Use Tailwind transition/duration/hover utilities for hover effects.`
  - `Do not use JavaScript, IntersectionObserver, AOS, GSAP or any scroll library. Wrap animations in @media (prefers-reduced-motion: no-preference).`
  - 案1: `Motion must be subtle: short fade-in of the hero on load and gentle hover feedback on buttons and cards.` 案2・案3: `Use fade-up reveals for sections (staggered animation-delay) and hover lift on cards and buttons.`
- 上限: 全体 `stitchPromptChars`（20,000）は変えない。追加は最大約 700 字

#### 5.4 動きが After まで残るか（調査結果）と、コード所有の動きの層

| # | 事実 | 根拠 |
|---|---|---|
| M1 | [FACT] After では script が全部消える。IntersectionObserver の表示は**動かない** | `afterHtml.ts:483`（script の削除）・`:451-462`（`<script` が残れば使わない）・`PRESENT_AFTER_CSP` に script-src が無い（`presentContract.ts:571-572`）・iframe は sandbox=""（`presentLiveModel.ts:369`・`:400-401`） |
| M2 | [FACT] Stitch の `<style>` は退避して `afterCss` を通し、head に戻る。`afterCss` が消すのは `@font-face`・data:image 以外の `url()`・バックスラッシュ・`image-set(`・`@import`・エスケープした at-rule・`expression(`・`behavior`。**`@keyframes`・`animation*`・`transition*`・`@media`・`@supports` は消さない** | `afterHtml.ts:485-488`（退避）・`:312-320`（afterCss）・`:618`（戻す）・`sanitize.ts:122-146`（cleanCss） |
| M3 | [FACT] Tailwind の組み込みのクラス（`transition`・`duration-*`・`ease-*`・`delay-*`・`hover:*`・`animate-pulse` 等）は class 属性の語として tailwindcss 3 に渡り、静的 CSS になる。任意値（`animate-[fadeUp_.6s_ease-out_both]`）も語として通る（`[` `]` は禁止文字に無い） | `afterHtml.ts:327`（BAD_CLASS_RE）・`:330-344`（classTokens）・`:349-363`（compile） |
| M4 | [FACT] tailwind.config の `theme.extend.keyframes` / `animation` は After では**捨てられる**（許可リストは colors・fontFamily・fontSize・borderRadius・spacing・boxShadow の 6 つ）。Stitch が config で `animate-fade-in` を定義すると、After ではクラスが空になる | `afterHtml.ts:38` |
| M5 | [INFERENCE] iframe は欄の高さに固定で、スクロールは iframe の文書の中で起きる（`LiveFrame.tsx:47-57`）。`animation-timeline: view()` は iframe の中のスクロールで効く。対応は Chromium 115 以降 [INFERENCE・公式の互換表は実装時に WebFetch で確認]。Firefox は未対応 → `@supports` で段階的に強化 |

**[DECISION ai-engineer 2026-12-04] コード所有の動きの層 `AFTER_MOTION_CSS` を足す**（Stitch が動きを書かなくても必ず動く・有料の実行なしでテストできる）:

- すべて `@media (prefers-reduced-motion: no-preference)` の中。セレクタは `:where(...)` で詳細度 0 → Stitch が自分で書いた動き（クラスのセレクタ）が常に勝つ。`AFTER_BASE_CSS` の直後・Tailwind の前に置く
- subtle（案1）: `:where(body > header, body > main > section:first-child, body > section:first-of-type)` に 0.6 s の fade-in（読み込み時）／ `:where(a[class*="bg-"], button)` に `transition: transform .2s, box-shadow .2s` と hover で `translateY(-1px)`
- lively（案2・案3）: 上に加えて `:where(section)` に fade-up。既定は読み込み時に `nth-of-type(1〜6)` で 0.08 s ずつ遅らせる。`@supports (animation-timeline: view())` のときは `animation-timeline: view(); animation-range: entry 0% entry 40%` でスクロールに合わせる
- **見えなくなる事故を防ぐ**: 要素の宣言には opacity を書かず、透明は `@keyframes` の `from` だけに置き、`animation-fill-mode: backwards` にする（アニメーションが走らない・CSS の一部が落ちた環境でも中身は見える）。view() の範囲は「入り始めて 40% で完了」にし、画面の途中で半透明のまま残さない。PDF（U3・未実装）で静止画にするときは `motion: 'none'` で組む
- 自前の `@keyframes` の名前は `pmotion-*`（Stitch の名前と衝突しない接頭辞）

#### 5.5 PRM-PRES-BRF-001@1.1.0（説明文だけ）

- `directions` の説明を「3 案それぞれのニュアンス（案1 = 今の見た目を残して整える／案2 = 色と雰囲気を残して構成を変える／案3 = 色も構成も大胆に変える。その役割の中で goal と impressions に合わせた一言。各 100 字以内）」に変える。JSON Schema・件数・字数は変えない
- STC@1.2.0 は BRF の版に依存しない（directions はニュアンス扱いなので、BRF を revert しても役割はコードで保証される）

#### 5.6 コミットの分け方（それぞれ単独で revert できる）

| # | コミット | 単独で revert したとき |
|---|---|---|
| C1 | U0＋U1＋U2: 型・`siteStyle.ts`・site/request/task/stitch/mock の配線（プロンプトは 1.1.0 のまま。`siteStyle` を保存して渡すだけ） | C2 が無ければ影響なし。C2 があると siteStyle が undefined → C2 の既定の行（§5.1 最後）に戻る（型は C1 で入るので C2 単独 revert を先にする） |
| C2 | U3: **STC-001@1.2.0**（役割・色・構成・動きの行。`PRESENT_PROMPT_VERSIONS.stitch`・レジストリ表・変更理由） | 1.1.0 に戻る。siteStyle は保存されるが使われない（無害） |
| C3 | U4: `AFTER_MOTION_CSS` と `motion` の option・task.ts の受け渡し | 動きの層だけ消える。プロンプトの動きの行は残る（Stitch が書いた `<style>` の動きは M2 で残る） |
| C4 | U5: **BRF-001@1.1.0**（directions の説明文） | 1.0.0 に戻る。役割は C2 で保証されるので 3 案の分かれ方は残る |
| C5 | U6: docs（AI_SEND_REDACTION_POLICY §4・CHANGELOG・TODO・レジストリの評価欄） | — |

---

### 6. 再利用する既存機能

| 用途 | 既存資産 | 再利用可否 | 不可の場合の理由 |
|---|---|---|---|
| CSS の取得 | `site.ts` の `usedSheets` / `usedStyleImports`（`site.ts:224-244`） | 可 | — |
| CSS の宣言の走査 | `afterHtml.ts:316` のいちばん内側の `{…}` の走査 | 型だけ流用 | afterCss は書き換え用。抽出は読むだけの別関数（同じ正規表現の形） |
| 送る値の要約の型 | `presentImageSummary`（件数だけの型を作って Stitch へ）`presentContract.ts:627-640` | 同じ設計で作る | 型・型ガード・`count20` と同じ「値の型だけを送る」方式 |
| プロンプトの組み立て | `buildStitchPrompt`・`cleanText`・`line()` | 可 | — |
| 色の検査 | `/^#[0-9A-Fa-f]{6}$/`（`prompts.ts:228`） | 可 | 型ガードと送る直前の 2 か所で使う |
| HSL 変換 | 既存に無い（Grep `hsl\|toHsl` で functions/src 0 件を実装時に確認） | 新規（20 行程度） | 依存を足さない |

---

### 7. DB 変更

あり（追加のみ）

- スキーマ変更: `presentRuns/{runId}.siteStyle?: PresentSiteStyle | null`（約 150 バイト）
- 既存データとの互換性: 項目が無い run は `isPresentSiteStyle` が false → 従来のプロンプトの行。読む側は型ガードを必ず通す
- Migration: 不要（run は TTL で消える一時データ）
- ロールバック手順: C1 を revert して functions を再デプロイ。残った `siteStyle` は TTL で消える（読む側が無ければ無害）
- バックアップ: 不要（新規項目・一時データ）
- Rules: 変更なし（書くのは Admin SDK だけ・`firestore.rules:1011-1014`）

### 8. API 変更

なし（callable の入出力は変わらない。run 文書の項目が 1 つ増えるだけで、画面は読まない）

### 9. UI 変更

なし（画面のコードは変えない）。After の iframe の中の見た目（動き）が変わる。案のラベル（面影／中間／思いっきり）を画面に出すかは §13 U-4。

### 10. Security 影響

あり（外部 AI へ送る内容が増える）。security-engineer の Plan Review を必須とする。

| 観点 | 内容 |
|---|---|
| 送るもの（追加分） | 色の hex 最大 4（案1・案2 だけ）・書体の種類（固定の 3 語）・書体名（許可リストに一致したときだけ・最大 1）・固定の役割文・今の見出しの順（**今も `<content>` で送っている outline の見出しの並べ直し**。新しい文字ではない） |
| 送らないもの | 画像・画像の URL・CSS の断片・セレクタ・クラス名・サイトの URL / ホスト。案3 には色を送らない |
| 「お客様の画像を外部 AI へ送らない」（0.58.0 U-1） | 満たす。色は CSS の宣言から規則で数えた値で、画像から取らない（画像の画素は読まない） |
| 個人情報 | 該当なし（公開サイトの CSS の色・公開フォント名）。[INFERENCE] 色の組み合わせはブランドの手がかりにはなるが、すでに送っている outline（会社名を含みうる文字）より識別性は低い |
| インジェクション | サイト由来の自由文字列は増えない（hex は正規表現、書体名は許可リスト、それ以外は固定語）。型ガードを保存時と送る直前の 2 か所で通す |
| ログ | 抽出結果（色）はログに出さない（成否と ms だけ）。今の方針（site.ts は何も記録しない）を維持 |
| CSP / sandbox | 変更なし。動きは CSS だけ（M1〜M4） |
| 方針の文書 | `AI_SEND_REDACTION_POLICY.md` §4（経路ごとの範囲）の Stitch の行に追記（C5） |

---

### 11. テスト方法

#### 11.1 自動（CI。有料の呼び出しなし）

| AC（案） | テストケース | 種別 |
|---|---|---|
| AC-1 案1・案2 に今の色が入り、案3 に入らない | `buildStitchPrompt` を index 0/1/2 × siteStyle あり/なし × brandColor あり/なし で組み、色の行・hex の有無を検査（12 件） | Unit |
| AC-2 役割がコードで固定 | directions に「色を一新」等の矛盾を入れても案1 の役割文が先頭にある／役割文が 3 案で互いに違う | Unit |
| AC-3 案1 は今の見出しの順 | outline の見出し 12 件 → 最大 10 件が同じ順で入る／見出し 1 件なら brief.sections | Unit |
| AC-4 色の抽出 | 合成 CSS の fixture 8 件以上（hex 3/6/8 桁・rgb/rgba/hsl・`:root` 変数・body 背景・ボタン・灰色だけのサイト → primary null・CSS なし → null） | Unit |
| AC-5 送る値の検査 | 許可リスト外の書体名は落ちる／`#12345G` や `</content>` を含む値は型ガードで落ちる | Unit |
| AC-6 抽出が速い | 1.5 MB の合成 CSS で 50 ms 未満 [TARGET]（CI の揺れを見て 3 回の中央値） | Unit |
| AC-7 動きが After に残る | Stitch 風の fixture（`<style>@keyframes fadeUp{…}.fu{animation:fadeUp .6s}</style>` ＋ `transition hover:-translate-y-1 animate-[fadeUp_.6s_ease-out_both]`）を `buildAfterHtml` に通し、出力に `@keyframes fadeUp`・`animation`・`transition` が残る／`<script` が無い | Unit（compileCss は実物の tailwindcss） |
| AC-8 動きの層 | motion=subtle/lively/none で `pmotion-` の有無・`prefers-reduced-motion` で包まれている・`@supports (animation-timeline: view())` がある・`:where(` で始まる | Unit |
| AC-9 古い run | `siteStyle` 無しの run で案が作れる（task のテスト。従来の色の行） | Functions（エミュレータ） |
| AC-10 版 | `PRESENT_PROMPT_VERSIONS.stitch === 'PRM-PRES-STC-001@1.2.0'`・`brief === 'PRM-PRES-BRF-001@1.1.0'` | Unit |

- 回帰として守る既存挙動: 0.58.0 の After のテスト（画像の割り当て・S1・F2〜F4）全件／`stitchImageLines`／Before の自己完結（外部参照 0）／費用の予約

#### 11.2 有料なしの手元確認（実装者。本番に触れない）

1. 色の抽出の目視 [n=3 サイト]: aigran（`https://aigran-recruit.net/`）と 0.57.3 で使った 2 サイトを手元の `snapshotSite`（公開ページの読み取りだけ・AI を呼ばない）に通し、出た 4 色を実ページの色と見比べる。合格: primary が見た目の主色と一致 [n=3 のうち 3]
2. 動きの目視: 0.58.0 の After の fixture ＋ AC-7 の fixture を `sandbox=""` の iframe に入れて Chrome で開き、読み込み時の fade-in・hover・スクロールの reveal・OS の「視差効果を減らす」で止まることを確認

#### 11.3 評価プロトコル（本番の有料実行。デプロイ後・ユーザーの GO で 1 回だけ）

- 条件: aigran トップ・ヒアリングは 12-04 と同じ回答（回答の原文を記録しない。選んだチップの id だけ控える）・Stitch の既定（seed は固定できない → **ばらつきで説明できる可能性を併記**）・費用は既存の上限（1 run 上限の中。追加の呼び出しなし）
- **合否基準（事前に固定。結果に合わせて緩めない）**:

| # | 観点 | 方法 | 合格 [TARGET] |
|---|---|---|---|
| E1 | 案1 の色が今に近い | 案1 の After の CSS に `extractSiteStyle` を通し、primary を今のサイトの primary と比べる（ΔE2000） | ΔE ≤ 15 |
| E2 | 案1 の構成が今に近い | 案1 の見える見出しの順と、今の見出しの順の最長共通部分列の比 | ≥ 0.6 |
| E3 | 案3 がはっきり大胆 | 案3 の primary と今の primary の ΔE ／ 構成の比 | ΔE ≥ 25 **または** 構成の比 ≤ 0.4 |
| E4 | 案2 は中間 | 色は E1 と同じ基準・構成の比は案1 より低い | 色 ΔE ≤ 15 かつ 構成の比 < 案1 |
| E5 | 動きがある | 3 案の After に `@keyframes` または `pmotion-` があり、iframe で目視して動く | 3/3 |
| E6 | 壊れていない | 見える文字が brief と矛盾しない（CHK の reflects）・中身が透明のまま残る要素が無い（目視） | 3/3 |
| E7 | 人の評価（ユーザー） | 「案1 は今のサイトの面影がある」「案3 は思いっきり変わった」を Yes/No | 両方 Yes |

- 結果は `[n=1]` で記録（プロンプトの評価欄）。**n=1 なので「傾向」まで**。この機能の失敗は「似ていない」であり致命的失敗（他人の顔・金額）ではないため、リハーサル判断は n=1 で可とする [DECISION ai-engineer。lead が覆せる]
- 不合格のとき: **モデルや Provider を変えず、プロンプトの 1 変数だけ**を変えて（例: 案1 の色の行の強さだけ）、ユーザーの GO を得てもう 1 回。変えた変数と結果を記録
- 盲検: 役割が分かる 3 案なので盲検にできない → E7 は「傾向」と明記

---

### 12. Rollback 方法

- コード: §5.6 のコミットを単独で revert → functions を再デプロイ（プロンプトは functions の中）。全部戻すなら 0.58.0 の手順（体制側 handoff の rollback 行: functions は fb789d4 の worktree から `npm run deploy:firebase -- --project afro-cms-4a6ff --only functions`）
- データ: 不要（`siteStyle` は追加のみ・TTL で消える）
- 設定 / 環境変数: なし（新しい flag を作らない）
- 想定所要時間: 15 分（functions の再デプロイ）

---

### 13. UNKNOWN（決まっていないこと）

| # | 内容 | 分類 | 対応 |
|---|---|---|---|
| U-1 | 12-04 aigran run の `brandColor` の値 | INVESTIGATION REQUIRED（任意） | 計画は値に依存しない。知りたければ lead がユーザーの GO で本番の run 文書の 1 項目を読む（TTL 内） |
| U-2 | d2-color で「変えてよい」を選んだとき、案1 も今の色のままでよいか | SAFE ASSUMPTION（プロンプトだけ・戻せる） | 役割を優先（§5.1）。lead がユーザーに一言確認 |
| U-3 | 発表 PC のブラウザ（`animation-timeline: view()` の対応）・OS の「視差効果を減らす」設定 | INVESTIGATION REQUIRED | 12-07 リハーサルの確認項目に追加。未対応でも読み込み時の動きに落ちる |
| U-4 | 画面に案の役割（面影／中間／思いっきり）を出すか | NEED CONFIRMATION（UX） | 今回は出さない。PM / ui-ux へ渡す |
| U-5 | iframe の上に重なる要素が hover を妨げないか（全画面表示・比較表示） | INVESTIGATION REQUIRED | 11.2-2 の目視とリハーサルで確認 |
| U-6 | Stitch が「tailwind.config ではなく `<style>` に keyframes を」の指示に従う率 | INVESTIGATION REQUIRED | 従わなくても C3 の層で動く（M4）。11.3 の E5 で記録 |
| U-7 | 許可リストの書体名を送る価値（After は書体を読めず、システムの書体で出る。効くのは Stitch のスクリーンショットだけ） | SAFE ASSUMPTION | 送る（効果が無ければ C2 の中の 1 行を外すだけ）。security が不要と判断すれば `fontKind` だけにする |

---

### 14. 想定所要時間・分割案と 12-07 リハーサルの切り線

| Unit | 内容 | 時間 |
|---|---|---|
| U0 | 型・型ガード・許可リスト・役割の定数・再生成 | 0.5 h |
| U1 | `siteStyle.ts` ＋ fixture 8 件以上 ＋ 速さのテスト | 3 h |
| U2 | site/request/task/stitch/mock の配線 ＋ エミュレータのテスト | 1.5 h |
| U3 | STC-001@1.2.0 ＋ テスト 12 件以上 | 2 h |
| U4 | 動きの層 ＋ AC-7/AC-8 ＋ 11.2-2 の目視 | 2 h |
| U5 | BRF-001@1.1.0 | 0.5 h |
| U6 | docs | 0.5 h |
| — | Plan Review（lead＋security）・code-review 1 回・修正 1 回・security の実装後確認・verifying-work | 3 h |
| **計** | | **約 13 h（1.5 日）** |

**切り線（12-07 リハーサルに載せるもの）**

- Must（12-06 正午までに緑でなければその Unit は 0.59.0 から外す）: U0・U1・U2・U3（色と役割。ユーザーの依頼の本体）・U4（動き）
- Should: U5（BRF。無くても役割は保証される）・書体名（U-7。fontKind だけでも可）
- 落とす順: 書体名 → U5 → U4（U4 を落としてもプロンプトの動きの行は残り、Stitch が `<style>` に書いた動きは After に出る）。U3 が緑でなければ 0.59.0 を出さず 0.58.0 のままリハーサル
- デプロイ: ユーザーの GO（12-06 夕方目安）→ 本番で 1 回の評価 run（11.3。ユーザーの GO）→ 12-07 リハーサル

---

### 15. 過去の問い（lesson-questions の出力に答える）

`node scripts/lesson-questions.mjs --plan`（体制側。2026-12-04 実行・8 件）の結果:

| 学びの ID | 問い | 回答 |
|---|---|---|
| kazumasaueno-2026-11-08-02 | 実装の子を並列にするなら子ごとに worktree | U0〜U6 は同じファイル（prompts.ts・task.ts）を触るので並列にしない。1 つの worktree（wt-059）で順に実装する |
| hq-2026-08-28-01 | where＋orderBy を書いたら indexes に足す | 該当なし（新しいクエリなし。run 文書の項目を 1 つ足すだけ） |
| kazumasaueno-2026-11-10-01 | 他の端末で同じ作業が進んでいないか | 確認済み: `git branch -r` と `git log --all --since=2026-12-01` で 0.59 / resemblance / motion / siteStyle 0 件（afro-cms-demo・2026-12-04） |
| kazumasaueno-2026-09-10-10 | 共有作業ツリーではコミット直前に `git diff --cached` | 専用 worktree だが、各コミット（§5.6 C1〜C5）の前に `git diff --cached --stat` で単独 revert の範囲に収まることを見る |
| kazumasaueno-2026-11-06-01 | スライス ID で branch / log を切らずに検索 | 上の 11-10-01 と同じ検索で 0 件（head で切っていない） |
| kazumasaueno-2026-09-07-02 | 判定を緩める変更は呼び出し元を全部 Grep | 判定は緩めない（CSP・sandbox・afterCss・許可リストは §3 で不変）。`buildStitchPrompt` の呼び出し元は `stitch.ts:402` の 1 か所（Grep 済み）、`buildAfterHtml` は `task.ts:423` の 1 か所 |
| kazumasaueno-2026-09-08-02 | バッチのクエリを本番前に確かめる | 該当なし（バッチ・定期実行を足さない） |
| kazumasaueno-2026-11-27-02 | 「無い」と結論する検索は範囲を書く | §1.1 #5 の brandColor の UNKNOWN: 探した範囲＝体制側 handoff・CHANGELOG・TODO・docs 全体の Grep。本番の run 文書は範囲外（読まない理由つき）。§6 の HSL 変換の「既存に無い」は実装時に functions/src 全体を Grep して確定する |
