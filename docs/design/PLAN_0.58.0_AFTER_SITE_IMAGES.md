# Implementation Plan: 0.58.0 After に今のサイトの画像を使う（After keeps the site's own images）

- **作成**: 2026-12-03 / backend-engineer（計画のみ。実装は Plan Review 後）
- **規模**: **XL**（外部 AI への送信内容の変更・第三者サイトのデータ・functions のメモリ/時間・iframe の CSP/sandbox・新規依存）
- **対象アプリ**: afro-cms（/present ライブ営業プレゼン。本番 0.57.4）
- **ブランチ**: `feat/present-after-images`（origin/main 852b06d から）
- **関連**: `docs/design/PRESENT_LIVE_PLAN.md` §7（脅威）・§15（表示方式の決定）／ スパイク `prototypes/present-after-images`（spike/after-images b800552。4/4 ok）／ `docs/TODO.md` 852b06d の項目（下の「方式の変更」参照）
- **Plan Review**: lead-architect ＋ **security-engineer（必須）** ＋ ui-ux-designer（トグルの見せ方だけ）

> **方式の変更（要承認）**: 852b06d の TODO は「サーバーのヘッドレス Chromium で撮り直す・12-08 後に着手」だった。12-03 のスパイクで **Chromium なし（サーバーで静的 CSS ＋ 画面で画像差し替え）** で再現できたため、本計画はこちらを採る（ユーザー 12-03: 汎用機能を 12-07 まで・tailwindcss 3 の依存追加は承認済み）。Chromium（Before の本物のスクショ）は従来どおり 12-08 後の別件。

---

### 1. 目的

> ユーザー SPEC（2026-12-03）: 「**どのサイトでも**、After はそのサイト自身の画像（ロゴ・イラスト・写真）を残したまま、デザインだけを変える。お客様の画像は外部 AI へ送らない。」

12-08 のプレゼンで、After（Stitch 案）が他人の店のストック写真ではなく「自社のロゴ・写真が入った新しいページ」に見え、商談相手が自分事として判断できる状態にする。

---

### 2. 変更対象

| ファイル / 領域 | 変更内容 | 種別 | Unit |
|---|---|---|---|
| `src/shared/ai/presentContract.ts`（→ `node scripts/gen-ai-shared.mjs` で `functions/src/ai/shared/presentContract.ts` を再生成） | `PresentBeforeImage` 型（id・role・w・h・bytes）、`PresentRunDoc.beforeImages?: PresentBeforeImage[] \| null`、`PresentVariantDoc.afterHtml?: string \| null`、`PRESENT_AFTER_CSP`、`PRESENT_AFTER_LIMITS`（差し替えに使う画像の画素上限・srcdoc の上限・写真の使い回し回数） | 変更（追加のみ） | U0 |
| `functions/src/present/imageInventory.ts`（新規） | Before の data: 画像の寸法（PNG/JPEG/GIF/WebP の先頭バイト）・役割（logo / photo / illustration / skip）の判定、Before の `<img>` へ `data-pid` を付ける、Stitch 用の要約（件数・縦横の区分だけ） | 追加 | U1 |
| `functions/src/present/afterHtml.ts`（新規） | `parseTailwindConfig`（eval しない・許可リスト）→ 静的 CSS（tailwindcss 3）→ script 全削除・`<link>` 削除・Material Symbols を隠す・画像枠に `data-pimg` / `data-pbg` を付けて割り当て → CSP meta → 300KB 上限 | 追加 | U1 |
| `functions/src/present/site.ts` | 末尾（`fits` の判定の前）で `annotateBeforeImages` を通し、`beforeImages` を snapshot に足す | 変更 | U1 |
| `functions/src/present/ports.ts` | `SiteSnapshot.beforeImages`、`StitchScreen.tailwindConfig`、`StitchInput.images`（要約） | 変更 | U1 |
| `functions/src/present/request.ts` | `handleStartPresentRun` の run 作成で `beforeImages` を書く（1 行） | 変更 | U1 |
| `functions/src/present/stitch.ts` | 生 HTML から `parseTailwindConfig` を取り `StitchScreen` に載せる（生 HTML は外へ出さない） | 変更 | U1 |
| `functions/src/present/task.ts` | 保存（:474 付近）で `buildAfterHtml(screen.html, screen.tailwindConfig, run.beforeImages)` → `afterHtml` を variant に書く（失敗は null ＋ warn。案は失敗にしない）。:444 で `images` を Stitch へ渡す | 変更 | U1 |
| `functions/src/present/prompts.ts` | `buildStitchPrompt` に画像の要約（件数・縦横）を 2〜3 行。`PRESENT_PROMPT_VERSIONS.stitch` を `@1.1.0` | 変更 | U1c |
| `functions/src/present/mock.ts`・`fixtures/` | mock の Stitch HTML に tailwind.config と img 枠、mock の Before に data: 画像（合成 PNG） | 変更 | U1 |
| `functions/package.json`・`package-lock.json` | `tailwindcss` 3.4.19（exact）・`postcss` 8.5.6（exact。tailwind の実行に必要） | 変更 | U1 |
| `src/features/present/live/afterImages.ts`（新規） | `afterSrcDoc(afterHtml, beforeHtml)`: Before の `data-pid` → data URL の表、`data-pimg` / `data-pbg` を置き換え、検査（data:image の形・sniff）、srcdoc 上限 | 追加 | U2 |
| `src/features/present/live/presentLiveModel.ts` | `FrameKind` に `'after'`、`FRAME_CSP.after`（= PRESENT_AFTER_CSP）・`FRAME_SANDBOX.after = ''` | 変更 | U2 |
| `src/features/present/live/LiveFrame.tsx` | `kind` と描画幅を受け取る（既定は今の Before と同じ） | 変更 | U2 |
| `src/features/present/live/LiveSteps.tsx` | Before/After の After 欄と全画面: afterSrcDoc があれば iframe、無ければ今のスクショ。トグル「元のデザイン（Stitch の画像）」 | 変更 | U2 |
| `src/features/present/live/LivePresentPage.tsx` | variant の `afterHtml` と Before HTML を LiveSteps へ渡す | 変更 | U2 |
| `src/features/present/live/mockPresentPort.ts` | mock variant に `afterHtml` | 変更 | U2 |
| `src/features/present/live/pdf/presentPdfRender.ts`（＋入口 `LivePresentPage` の PDF 入力） | **Should**: After のページを差し替え後の描画から撮る（画面外 iframe → html2canvas-pro → JPEG bytes → 既存 `screenshot` に入れる）。失敗はその案だけ Stitch のスクショ | 変更 | U3 |
| `LiveSteps.tsx` の 3 案カード | **Should**: カードも差し替え後（縮小 iframe） | 変更 | U4 |
| `tests/functions/present-after.test.mjs`（新規）・`present-site.test.mjs`・`present-flow.test.mjs`・`present-ai.test.mjs` | 下 §11 | 追加/変更 | U1 |
| `tests/unit/presentAfterImages.test.mjs`（新規）・`presentLiveUi.test.mjs`・`presentPdf.test.mjs`・`presentContract.test.mjs` | 下 §11 | 追加/変更 | U0/U2/U3 |
| `docs/CHANGELOG.md`・`docs/TODO.md`・`docs/design/PRESENT_LIVE_PLAN.md` §15 追記 | 0.58.0・TODO の方式変更・表示方式の決定の更新 | 変更 | 最後 |

---

### 3. 変更しない部分（重要）

| 領域 | 触らない理由 |
|---|---|
| Before の取得・安全化・画像の取り込み（`fetchFollow`・SSRF ガード・`sanitizeBeforeHtml` の規則・`BEFORE_IMAGE_LIMITS`） | 0.57.3/0.57.4 で本番確認済み。今回は**完成した Before HTML に属性を足すだけ** |
| variant の `html` フィールドと Claude チェック（`visibleTextOf`）・`sanitizeStitchHtml` | チェックの入力を変えない。`afterHtml` は別フィールド（加算のみ） |
| Stitch のスクリーンショット取得・保存（`presentBlobs`）・`no-screenshot` 失敗の扱い | トグルの「元のデザイン」とフォールバックに使う。必須のまま |
| 費用の上限・予約・精算（`cost.ts`・`PresentReservationDoc`）・回数制限 | 送る回数・単価は変わらない |
| 認証・Rules（`firestore.rules` の present 系）・callable の入出力 | 新しいコレクション・新しい callable を作らない。書き込みは従来どおり functions だけ |
| アプリ全体の CSP（`vite.config.ts`）・`frame-src 'none'` | 緩めない（§15 の決定を維持）。srcdoc の iframe だけで完結させる |
| Before の iframe（`FrameKind 'before'` の CSP・sandbox・1280px の縮小） | After は別の kind で足す |
| PDF の作り方（jsPDF ＋ html2canvas-pro、アプリ文書の画面外に並べる） | U3 は After の画像の作り方だけを変える |
| functions のメモリ・timeout（worker 1GiB / 540s、startPresentRun 512MiB） | 実測で足りなければ platform-engineer へ（独断で上げない） |
| ディレクトリ構成・MUI / tokens・状態管理 | 既存の流儀に従う |

---

### 4. 影響範囲

| 影響先 | 内容 | 深刻度 | 対策 |
|---|---|---|---|
| Stitch へ送る文（外部 AI） | 画像の要約（件数・縦横の区分）が増える。画像そのもの・alt・ファイル名・URL は送らない | 高（XL） | 要約は数値と固定語だけで組む純関数。テストで `data:`・`http`・alt の文字列が入らないことを固定。U1c を別コミットにし単独で戻せる |
| variant 文書の大きさ | `afterHtml` ≤ 300KB が増える（`html` ≤ 300KB と合わせて 1MiB 未満） | 中 | 上限超えは null（スクショ表示） |
| run 文書 | `beforeImages`（最大 20 件 × 数十バイト） | 低 | — |
| functions worker の時間・メモリ | tailwindcss の JIT を 1 案ごとに 1 回（スパイク実測 182ms・CSS 30KB） | 中 | 締め切り 10s（`Promise.race`）、失敗は afterHtml null。エミュレータで RSS を測って報告 |
| functions のデプロイ量・コールドスタート | 依存 +約 14MB | 中 | worker の該当経路でだけ `require`（遅延読み込み）。callable は読み込まない |
| startPresentRun | Before HTML（≤4MB）の走査が 1 回増える | 低 | 先頭バイトだけ base64 復号。上限を超える HTML は今までどおり null |
| 画面のメモリ | After の srcdoc に Before の画像を埋める（3 案 × 最大数 MB） | 中 | 写真の使い回しは 2 回まで、srcdoc 上限（`PRESENT_AFTER_LIMITS.srcdocBytes`）超えは残りの枠をプレースホルダーに。表示中の案だけ組み立てる（useMemo） |
| 既存 run（0.57.4 で作った run） | `beforeImages` / `afterHtml` が無い | 低 | 今のスクショ表示のまま（フォールバック）。リハーサルは新しい run で行う |
| 手動の Before（0.57.4 のスクショ貼り付け） | Before HTML が無い → 差し替え不可 | 低 | スクショ表示のまま [INFERENCE: presentBeforeManual は画像だけを扱う。実装時に確認] |
| PDF（U3） | After のページの画像が変わる | 中 | 失敗は案ごとに Stitch のスクショへ戻す。PDF 全体は失敗させない |

---

### 5. 実装方法

**前提の流れ**: サーバーは「画像の役割の判定」と「枠への割り当て」までを行い、画像の中身は動かさない。画面は ID を data URL に置き換えるだけ（判定の規則は 1 か所＝サーバー）。

#### U0 契約（0.15d）
1. `src/shared/ai/presentContract.ts` に型と定数を足し、`node scripts/gen-ai-shared.mjs` で functions 側を再生成。`PRESENT_AFTER_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'"`（Before と同じ。外部通信なし）。
2. [DECISION 提案] `afterHtml` は**新しいフィールド**にする（`html` の意味を変えない）。理由: 古い run と Claude チェックを壊さない・加算だけで戻せる。約 60KB の重複は TTL 48h で消える。→ data-backend-architect の確認事項（§13 U-6）。

#### U1 サーバー（1.4d）
3. **Before の画像の目録**（`imageInventory.ts`）: `site.ts` が組み立てた Before HTML の `<img src="data:image/…">` を、既存の `mapBeforeImages` の文脈（`ctx.logo`・`ctx.inHeader`）で走査。同じ src は同じ ID。`<img` の直後に ` data-pid="n"` を入れる。寸法は先頭バイト（PNG IHDR / JPEG SOF / GIF / WebP VP8・VP8L・VP8X）。役割はスパイクの規則: logo（ロゴの文脈 or 横長 ≥2:1 かつ高さ ≤120）／ illustration（透過あり・短辺 ≥200・縦横 0.5〜2）／ photo（短辺 ≥300・縦横 1/3〜3）／ 残りは skip。画素数が `PRESENT_AFTER_LIMITS.maxPixels` を超えるものは skip（TODO 0.57.3 (5) の巨大 PNG 対策を After 側で先に入れる）。CSS の background の画像は**今回は対象外**（Cut line）。
4. **静的 CSS**（`afterHtml.ts`）: `parseTailwindConfig` はスパイクの字句解析（eval しない）に**許可リスト**を足す: `darkMode`（'class'|'media'）と `theme.extend` の `colors / fontFamily / fontSize / borderRadius / spacing / boxShadow` だけ。値は文字列・数値・配列・入れ子のオブジェクトで、`[<>{};\\]`・`url(`・`@`・`expression` を含む値は捨てる。`__proto__` / `constructor` / `prototype` のキーは捨てる。解析不能なら config なし（Tailwind の既定）で続行。`postcss([tailwindcss({ content:[{raw}], theme, darkMode, corePlugins は既定 })])`。出力を既存の `cleanCss` に通し、`</` を `<\/` にしてから `<style>` へ入れる。
5. **HTML の組み立て**: 入力は `sanitizeStitchHtml` 済みの `html`（script は CDN の 1 本だけ）→ script 全削除・`<link>` 全削除・既存の CSP meta を `PRESENT_AFTER_CSP` に置き換え → Material Symbols / Material Icons の要素は中身を空にし `display:none`（[DECISION 提案] 12-07 は隠す。埋め込みは後）→ フォントは `body` に日本語のシステムフォントの並びを足す（Google Fonts は使えないため）。
6. **枠への割り当て**（スパイク `swapImages` の規則を `mapBeforeImages` の属性解析で書き直す。正規表現の HTML 解析はしない）: header 内の最初の非アバター img かロゴの alt → `data-pimg=<logoId>`・contain・高さ 40px／アバター（alt profile|avatar|user、`rounded-full w-8〜12`）→ `hidden`／その他の img と inline の `background-image` → 文書順に、写真を面積の大きい順に、尽きたらイラストを 1 回（contain）、その後は写真を使い回す（**1 枚 2 回まで**）、それも尽きたら**中立のプレースホルダー**（灰色・`data-pimg=""`）。ロゴ枠が無く header があれば header の最初のリンクの先頭へロゴを挿入。Stitch の外部 URL（lh3.googleusercontent.com 等）は**すべて消す**（`src="data:,"`）。Before に使える画像が 0 件なら afterHtml は作るが割り当てなし（画面はスクショを既定にする: §9）。
7. 300KB 超・例外・締め切り超え → `afterHtml: null`、`log.warn('present.after', { status, runId, index, bytes, ms })`（中身はログに出さない）。案の status は変えない。
8. **U1c プロンプト**（別コミット）: 「現在のサイトの画像: ロゴ 1（横長）、写真 6（横長 4・縦長 2）、イラスト 1。写真は `<img>` で置き、ヘッダーにロゴ用の `<img alt="logo">` を 1 つ置く」程度。数値と固定語だけ。

#### U2 画面（0.9d）
9. `afterSrcDoc(afterHtml, beforeHtml)`: Before HTML から `<img … data-pid="n" … src="…">` を集め、src が `^data:image/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$` を満たし、先頭バイトを `sniffImageMime` で確かめたものだけを表にする。afterHtml の `data-pimg="n"` の `src="data:,"` と `data-pbg="n"` の style を置き換え、`frameSrcDoc(…, 'after')` で CSP meta を先頭に入れる。合計が上限を超えたら残りはプレースホルダー。純関数（node の単体テストで回せる文字列処理）。
10. After 欄・全画面: srcdoc が作れれば `LiveFrame kind="after"`（sandbox=""、幅は device が mobile なら 390・それ以外 1280 [U-3]）、作れなければ今の `<img>`。トグル「元のデザイン（Stitch の画像）」⇔「今のサイトの画像」。差し替えた枚数が 0 のときは既定を「元のデザイン」にする。

#### U3 PDF（Should・0.5d）
11. 画面外に `sandbox="allow-same-origin"`（**allow-scripts なし**）の iframe を 1 枚作り srcdoc を入れ、load と img.decode を待って `html2canvas(iframe.contentDocument.documentElement)` → 上から PDF の枠の比率で切る → JPEG bytes → 既存の `PresentPdfVariant.screenshot` に入れる（`presentPdfDoc` は変更なし）。**最初の 0.1d で動くか確かめ**、動かなければ U3 は落とし、PDF は Stitch のスクショのまま（§13 U-4）。

#### U4 3 案カード（Should・0.25d）
12. カードの画像も縮小 iframe に（表示中のステップだけ組み立てる）。間に合わなければスクショのまま。

---

### 6. 再利用する既存機能

| 用途 | 既存資産 | 再利用可否 | 不可の場合の理由 |
|---|---|---|---|
| HTML の属性解析・画像の文脈（ロゴ・header） | `sanitize.ts` `mapBeforeImages`・`beforeImageCandidates`（LOGO_RE・inHeader） | 可 | — |
| script・on*・危険要素の削除 | `sanitizeBeforeHtml`（`sanitizeStitchHtml` 経由で済んでいる） | 可 | — |
| CSS の安全化 | `sanitize.ts` `cleanCss` | 可（tailwind の出力にも通す） | — |
| iframe の CSP meta 挿入・sandbox | `presentLiveModel.ts` `frameSrcDoc` / `frameAttrs` / `LiveFrame` | 可（kind を足す） | — |
| 画像の先頭バイト検査 | 契約の `sniffImageMime` | 可（画面・PDF とも） | — |
| 全画面 | `FullView.tsx` | 可 | — |
| PDF | `presentPdfRender.ts`（html2canvas-pro・jsPDF） | 可（After の画像の作り方だけ足す） | — |
| 寸法の取得 | functions の `sharp`（metadata） | **使わない** | startPresentRun で 20 枚を sharp に通すとメモリ・時間が増える。先頭バイトの解析で足りる（スパイク `dataUrlSize`） |
| tailwind.config の解析 | スパイク `parseTailwindConfig` | 移植（許可リストを足す） | スパイクは本番品質でない |
| 画像の割り当て | スパイク `swapImages` | 規則だけ移植 | 正規表現で HTML を扱っている |

---

### 7. DB 変更

あり（**加算のみ**・Migration なし）

- スキーマ変更: `presentRuns/{id}.beforeImages`（配列 ≤20）、`presentRuns/{id}/presentVariants/{i}.afterHtml`（文字列 ≤300KB か null）。Rules は変更不要（書き込みは false のまま・読み取り条件は既存）
- 既存データとの互換性: 古い文書はフィールドが無い → 画面は undefined をスクショ表示として扱う。古いコードは新しいフィールドを無視する
- Migration: 不要（TTL 48h で入れ替わる）
- **ロールバック手順**: コードを 0.57.4 に戻すだけ。残ったフィールドは読まれず TTL で消える
- バックアップ: 不要（本番の既存データを書き換えない）

---

### 8. API 変更

なし（callable の入出力は変えない）。契約ファイルの型の追加（任意フィールド）のみ。後方互換: あり。

---

### 9. UI 変更

あり

- 変更する画面: /present の Before/After のステップ（After 欄・全画面）、Should で 3 案カード
- 既存 UI との一貫性: トグルは既存の小さな操作（FullView の `actions` と同じ IconButton / Button の流儀・tokens）。文言案「今のサイトの画像」「元のデザイン（Stitch の画像）」
- Designer の設計: なし → ui-ux-designer にトグルの位置と既定だけ確認（Plan Review 同席）

---

### 10. Security 影響

あり（security-engineer のレビュー対象。脅威分析の入力として書く）

| 論点 | 内容 | 対策 |
|---|---|---|
| Stitch へ送るもの | 追加は画像の**要約**（役割ごとの件数・横長/縦長/正方形の区分）だけ。画像の bytes・data URL・alt・ファイル名・URL・寸法の生値は送らない | 純関数で組む。テストで禁止文字列を固定。`PRESENT_PROMPT_VERSIONS.stitch` を上げて記録 |
| お客様の画像の行き先 | Before 取得時に我々の Firestore（TTL 48h）へ入るのは従来どおり。After では**画面の中でだけ**組み合わせる。新しい保存先・外部送信なし | afterHtml には画像を入れない（ID だけ） |
| Stitch HTML 経由の XSS | After を初めて HTML で出す（§15 では画像のみだった） | ①サーバーで script 全削除・on*・javascript: 削除（既存）②`PRESENT_AFTER_CSP`（script-src なし・default-src 'none'）をサーバーと画面で二重に入れる ③iframe `sandbox=""`（スクリプト・同一オリジン・フォーム・遷移なし）④アプリの DOM には入れない ⑤親の live CSP も継承 |
| PDF 用の iframe（U3） | `allow-same-origin` を付ける（親から DOM を読むため）。allow-scripts は付けない | script は ①②③で実行されない。画面外・`aria-hidden`・`pointer-events:none`・作ったら即削除。**security-engineer の可否判断が必要**（不可なら U3 は落とす） |
| CSS インジェクション | tailwind.config の値・任意値クラス（`w-[…]`）が CSS になる | config は eval しない・許可リスト・危険文字を含む値は捨てる。出力に `cleanCss`、`</` のエスケープ。iframe 内は外部通信できない（connect-src 'none'・img-src data:）ので CSS による外部送信は起きない |
| tailwind の JIT に任意の入力 | Stitch の HTML（≤300KB の後に処理）を content にする | 入力は 300KB 上限・締め切り 10s・失敗は null |
| data: 画像の大きさ | srcdoc が巨大化（使い回し）・巨大な寸法の PNG | 使い回し 2 回まで・srcdoc 上限・画素上限超えは使わない |
| 保存の大きさ・期限 | afterHtml ≤300KB × 3 案 / run、`expireAt` は既存（48h）、削除は既存の deletePresentRun（variant 文書ごと消える） | 新しいコレクションなし |
| 依存（供給網） | tailwindcss 3.4.19・postcss 8.5.6（MIT）。exact 固定・lock 更新・`npm audit` の結果を報告 | worker の経路でだけ読み込む |
| ログ | HTML・alt・URL を出さない。件数・バイト・ms・status だけ | — |
| 認証 / 認可 / Secrets / 外部公開面 | 変更なし（admin のみ・`by==uid`・Stitch の鍵は worker のみ） | — |

---

### 11. テスト方法

| AC | テストケース | 種別 |
|---|---|---|
| AC1 After に今のサイトの画像（ロゴは header、写真は大きい順） | 合成 Before（ロゴ・写真 3・透過イラスト 1 の PNG/JPEG）× スパイクの Stitch 見本 4 件（パン屋のダミー。顧客データでない）で、割り当て結果（logo→header・写真の順・イラスト 1 回・使い回し 2 回・プレースホルダー）を固定 | Unit（functions） |
| AC1 | `afterSrcDoc` が `data-pimg` / `data-pbg` を正しく置き換える | Unit |
| AC1 | エミュレータ（mock）で run → Before/After を画面で目視・スクショ（Playwright） | 手動 |
| AC2 外部へ画像を送らない | `buildStitchPrompt` の出力に `data:`・`http`・alt の文字列・数値の寸法が無い／要約だけ入る | Unit |
| AC3 トグル | 切り替えで iframe ⇔ スクショ、0 枚なら既定は「元のデザイン」 | Unit（presentLiveUi）＋手動 |
| AC4 フォールバック | afterHtml なし／Before HTML なし／画像 0 件／置き換え失敗 → スクショ表示・エラーなし | Unit |
| AC5 安全 | afterHtml に `<script` 0・`on…=` 0・外部参照 0（既存 `remoteRefCount` = 0）・CSP meta が先頭。悪意の config（関数呼び出し・`</style>`・`url(javascript:)`・`__proto__`・巨大な入れ子）→ 捨てて続行。iframe の sandbox が `''` | Unit |
| AC6 静的 CSS で Stitch の見た目 | 見本 4 件で主要クラス（grid・flex・config の色 `bg-primary` 等）が CSS に出る・config 解析に成功 | Unit ＋ 目視（スパイクの shoot.sh 相当をローカルで） |
| AC7 アイコンの英単語が出ない | Material Symbols の要素が空・非表示 | Unit |
| AC8 上限 | afterHtml >300KB → null／srcdoc 上限で残りをプレースホルダー／画素上限超えは skip | Unit |
| AC9（Should）PDF | 差し替え描画の画像が PDF に入る／失敗はその案だけスクショで PDF は完成 | Unit（入力の組み立て）＋手動（ダウンロードして確認） |
| AC10（Should）3 案カード | カードも差し替え後 | 手動 |
| AC11 既存挙動 | Before 表示・Claude チェック（`html` 入力）・費用・削除・TTL・古い run の表示が変わらない | 既存の全テスト（present-*・presentLiveUi・presentPdf・presentContract） |
| AC12 worker の失敗が案を落とさない | tailwind が投げる／締め切り → 案は checking→ready、afterHtml null、warn ログ 1 件 | Integration（present-flow） |

- 実行: `npm run test:unit`・`npm run test:functions`（**emulators:exec 経由**。gcloud 既定プロジェクトに触れない）・`npm run typecheck`・`npm run build:live`・`npm --prefix functions run build`・`node scripts/ai-verify.mjs`。件数と skip 数を報告
- 実サイトの確認: 有料の Stitch は回さない。保存済みの Stitch 出力（見本 4 件）＋エミュレータ。本物の run は 12-07 のリハーサル（ユーザーの GO で）
- **Regression として必ず守る既存挙動**: Before の見た目（0.57.4）、Stitch スクショの表示、PDF（古い run）、費用表示、削除、全画面の ← →・Esc
- **AC 正誤表**: なし（本計画の AC は新規）

---

### 12. Rollback 方法

- コード: hosting は Firebase Hosting の前の版（0.57.4）へ戻す／functions は 0.57.4 のコミットで再デプロイ。U1c（プロンプト）だけ戻すなら該当コミットの revert ＋ functions 再デプロイ
- 当日の即時回避: 画面のトグルで「元のデザイン」に切り替える（デプロイ不要）
- データ: 加算フィールドのみ。戻しても読まれず TTL で消える（データ移行なし）
- 設定 / 環境変数: 変更なし
- 想定所要時間: トグル 0 分／hosting 戻し 5 分／functions 再デプロイ 10 分

---

### 13. UNKNOWN（決まっていないこと）

| # | 内容 | 分類 | 対応 |
|---|---|---|---|
| U-1 | 方式を「Chromium で撮り直し（852b06d）」から「静的 CSS ＋ 画面で差し替え」に変えること、12-07 までに出すこと | **NEED CONFIRMATION**（ユーザー） | handoff では合意済みと読める [INFERENCE: handoff N:2・DEC:12-03]。計画承認時にユーザーの一言で確定し、TODO を書き換える |
| U-2 | `postcss` を直接の依存として足す（tailwindcss の実行に必須。tailwind 自身の依存でもある） | **NEED CONFIRMATION**（lead-architect。ユーザー承認は tailwindcss 3） | 承認されなければ tailwind の内部 API に依存することになるため推奨しない |
| U-3 | Stitch の DESKTOP / MOBILE の描画幅（After の iframe 幅） | INVESTIGATION REQUIRED | 見本のスクショの幅と Stitch の device を突き合わせる（U2 の最初に） |
| U-4 | html2canvas-pro が同一オリジンの iframe の文書を撮れるか、`allow-same-origin` の可否 | INVESTIGATION REQUIRED ＋ security-engineer 判断 | U3 の最初の 0.1d。不可なら U3 を落とす（Should） |
| U-5 | Stitch が `?plugins=forms,container-queries` を出すか（静的 CSS に plugin が無い） | SAFE ASSUMPTION | 見本 4 件は plugin なし [FACT: grep]。出たら該当クラスが効かないだけ（見た目の小差）。plugin は足さない |
| U-6 | `afterHtml` を新フィールドにするか、`html` を置き換えるか | SAFE ASSUMPTION（新フィールド） | data-backend-architect が Plan Review で異論なければ確定 |
| U-7 | 写真が少ないサイトでのプレースホルダー（灰色）とイラスト・使い回しの見え方 | SAFE ASSUMPTION | トグルで元に戻せる。12-07 リハーサルで見て規則を調整 |
| U-8 | worker での tailwind の実メモリ | INVESTIGATION REQUIRED | エミュレータで RSS を測って報告（1GiB 内の見込み） |
| U-9 | Material Symbols を隠すとボタン等が空いて見えるか | SAFE ASSUMPTION | 12-07 は隠す。埋め込み（フォントのサブセット）は後 |
| U-10 | 日本語フォントがシステムフォントになる（Stitch のスクショと字面が違う） | SAFE ASSUMPTION | 発表 PC（Windows）で目視。問題なら Noto Sans JP の埋め込みを後で |

---

### 14. 想定所要時間・分割案

| Unit | 書く範囲（重ならない） | 見積 | 区分 |
|---|---|---|---|
| U0 契約 | `src/shared/ai/presentContract.ts`（＋生成物）・`tests/unit/presentContract.test.mjs` | 0.15d | **Must**（先に 1 人で） |
| U1 サーバー | `functions/src/present/**`（prompts.ts を除く）・`functions/package*.json`・`tests/functions/present-*` | 1.4d | **Must** |
| U1c プロンプト | `functions/src/present/prompts.ts`・`tests/functions/present-ai.test.mjs` | 0.2d | **Must（別コミット・単独で戻せる）** |
| U2 画面 | `src/features/present/live/**`（pdf/ を除く）・`tests/unit/presentAfterImages.test.mjs`・`presentLiveUi.test.mjs` | 0.9d | **Must** |
| U3 PDF | `src/features/present/live/pdf/**`・`tests/unit/presentPdf.test.mjs` | 0.5d | Should |
| U4 3 案カード | `LiveSteps.tsx` のカード部分（U2 の後に同じ人） | 0.25d | Should |
| レビュー・修正・ai-verify・デプロイ準備 | — | 0.5d | **Must** |

- **並行**: U0 の後、U1（サーバー）と U2（画面）は書く範囲が重ならないので並行可。境界は §5 の属性の形（Before の `data-pid`、afterHtml の `data-pimg` / `data-pbg` / `src="data:,"`）で、U2 は mock の afterHtml で先に進める
- **Cut line（12-07 リハーサルに必須）**: U0 ＋ U1 ＋ U1c ＋ U2 ＋ レビュー ≒ **3.15d**（並行なら暦で約 2.3d）→ **12-06 夕方にユーザーの GO で functions ＋ hosting をデプロイ**。12-07 のリハーサルで本物の run を 1 回
- **間に合えば（12-06 まで）**: U3 PDF、U4 カード。間に合わなければ PDF は Stitch のスクショのまま（画面のトグルと説明で補う）
- **12-08 の後**: CSS の background 画像の差し替え、Material Symbols・日本語フォントの埋め込み、TODO 0.57.3 (5) の Before 側、Chromium による Before のスクショ（別件）
- **保険**: 12-07 までに Must が出せない場合は、handoff の保険（スパイクで差し替え済みスクショをスライドに貼る）で 12-08 を行う

---

### 15. 過去の問い（lesson-questions の出力に答える）

`node scripts/lesson-questions.mjs --plan` 2026-12-03 実行: 8 件。

| 学びの ID | 問い | 回答（計画のどこで扱うか / 該当しない理由） |
|---|---|---|
| kazumasaueno-2026-11-08-02 | 実装の子を並列にするなら子ごとに worktree | §14: U1 と U2 を並行する場合は `/parallel-dev` で子ごとに worktree（wt-058 を 2 セッションで触らない） |
| kazumasaueno-2026-11-10-01 | 着手前に origin で同じ作業が無いか | 2026-12-03 `git fetch --all` ＋ `git log --all --since=2026-11-30`: 該当は `origin/spike/after-images`（b800552。本計画の元のスパイク）と 688297f（prototype ai-design-eval。本番コード外）だけ。重複なし |
| kazumasaueno-2026-09-10-10 | コミット直前に `git diff --cached` | 計画のコミット・実装の各コミットで実施（wt-058 は専用 worktree） |
| hq-2026-08-28-01 | where＋orderBy なら index | 該当なし（新しいクエリなし。既存の variant 一覧の購読をそのまま使う §7） |
| kazumasaueno-2026-11-06-01 | ID で枝と log を切らずに検索 | 上の 11-10-01 と同じ検索で実施（`head` で切っていない） |
| uekazu-420-2026-11-08-01 | 古いデータを読む経路ごとに攻撃者が書けたか | 新フィールドは functions だけが書く（Rules の write は false のまま §7）。画面は afterHtml を信用せず data URL を検査して置き換える（§5-9・§10）。古い run は新フィールドを持たずスクショ表示 |
| kazumasaueno-2026-11-27-02 | 「無い」の検索範囲を書く | 上の検索範囲: 全リモート枝・12-03 時点の fetch・期間 11-30 以降。それ以前は handoff（12-03 開始）から対象外 |
| kazumasaueno-2026-09-10-12 | 「ログインできたのに見えない」を認可の疑いに | 該当なし（認可・Rules を変えない §3） |
