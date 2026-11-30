# デザイン AI の評価（prototypes/。本番 DB・認証・API に接続しない）

## 何を検証するか
LLM が案件ごとに **3 案 × 2 画面（トップ＋改善後サイトマップの主要ページ 1 つ）を、完結した HTML/CSS** で出せるか（2026-11-25 ユーザー決定: 出力は HTML）。
候補選びは `docs/design/DESIGN_AI_SELECTION_2026-11-25.md`。既定は作り物の案件 6 件（`cases.mjs`。実在の会社・人物なし）。実在のお客様の入力は下の「`--cases-file`」の条件でだけ使う。

## 検証設計（着手前に固定。結果を見て緩めない）
| 仮説 | 指標 | 合否基準 [TARGET] | 本数 | 比較条件 | バイアス対策 |
|---|---|---|---|---|---|
| 上位モデルは、入力どおりで安全な HTML の 3 案を出せる | 機械の検査（下）・p90・費用 | 機械: 全回で合格（`checks.mjs` MACHINE_CRITERIA）／盲検: 5 観点の平均 ≥3.5 かつ現行テンプレートより上 かつ 2 名とも「3 案が見分けられる」 | 6 件 × 1 回 × モデル（n=6 回＝18 案）。**n=6 は傾向まで**。採用前に同設定 2 回目 | モデルだけ変える（プロンプト `PRM-DES-001@0.1.0`・入力・effort medium・max_tokens 64000 は同じ） | 盲検（出し手・案の順・ファイル名を伏せる）・決まった種で並べ替え・採点者 2 名は別ファイル |

機械の検査（1 画面ごと）: HTML の形（doctype・lang=ja・charset・viewport・タグの対応）／`<script>`・on* 属性・javascript:・外部 URL（http(s)://・//・@import・url()・link・外部画像・iframe・form action・# 以外の href）が 0／ブランド色（案件の `accent`）が CSS にそのまま／トップに CTA の語（q-cv）／日本語 30 字以上・文字化け 0／本文の文字色と背景のコントラスト ≥4.5（CSS から計算。gradient・読めない色は UNKNOWN として数え、目視へ）／1.5KB〜60KB／@media あり／入力に無い数字（参考）。1 回ごと: Schema・3 案の違い（配色とレイアウトの目安）・時間・費用。
**時間の基準**: §3.2 は「1 案 p90 ≤180 秒」。この道具は 3 案を 1 回で出すので「1 回 p90 ≤540 秒」と読んでいる（**解釈はユーザー確認待ち**。本番で 3 案を並列に呼ぶなら待ち時間は 1 案分）。

| ファイル | 役割 |
|---|---|
| `run-eval.mjs` | 実行（既定は dry-run＝通信 0・費用 0。`--go` で実 API）。`out/<実行日時>/` に summary.json・rows.json・html/・raw/・index.html |
| `cases.mjs` / `prompt.mjs` | 案件 6 件（製品と同じ入力欄）／プロンプト・出力 Schema（Anthropic・OpenAI strict・Gemini で共通の形） |
| `checks.mjs` / `evaluate.mjs` | 機械の検査・集計・合格基準／1 回の呼び出しと検査 |
| `clients.mjs` | Anthropic は `functions/node_modules` の既存 SDK（本番と同じ設定）、OpenAI / Gemini は `../ai-requirements-eval/providers.mjs` の既存アダプタ |
| `render-template.mjs` | **現行テンプレート**（`src/features/design/previews/*.tsx` の本物）を同じ 6 件で静的 HTML に（既存の vite / react で SSR。盲検の比較対象） |
| `gallery.mjs` / `shots.mjs` | 幅 375 / 1280 の iframe 一覧（sandbox）／Playwright があればスクショ（**このリポジトリには無いので一覧で見る**。依存は足さない） |
| `make-blind.mjs` / `score-blind.mjs` | 盲検の採点表（モデル＋テンプレート混在・key.json は伏せる）と集計 |
| `redact-real.mjs` | 実在の案件の送信前の消毒（本番の部品）と canary の検査 |
| `design-eval.test.mjs` | Stub だけのテスト（要求の形・読み取り・各検査の失敗見本・dry-run の通信 0・キー非表示・実在の入力の送信先と canary） |

## 実行（PowerShell。リポジトリのルートで）
```powershell
git fetch origin; git switch proto/ai-design-eval
npm --prefix functions ci            # functions/node_modules に SDK が無いときだけ（既存の依存）
node --test prototypes/ai-design-eval/design-eval.test.mjs

# 1. dry-run（既定）: 送信本文と推定費用だけ。通信 0・費用 0
node prototypes/ai-design-eval/run-eval.mjs

# 2. キーを入れる（表示されない。評価専用キー）
$s = Read-Host -AsSecureString "ANTHROPIC_API_KEY"
$env:ANTHROPIC_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
Remove-Variable s

# 3. 実 API（上限 $15。安い Sonnet から）。429 が続くなら --concurrency 1
node prototypes/ai-design-eval/run-eval.mjs --go --cap 15
Remove-Item Env:ANTHROPIC_API_KEY

# 4. 現行テンプレート → 一覧 → 盲検
node prototypes/ai-design-eval/render-template.mjs
start prototypes/ai-design-eval/out/<実行日時>/index.html
node prototypes/ai-design-eval/make-blind.mjs              # 機械に合格したモデルだけ（見たいだけなら --models claude-opus-5-5）
#   blind/sheet.html を 2 名で採点 → scores-scorer1.csv / scores-scorer2.csv
node prototypes/ai-design-eval/score-blind.mjs out/<実行日時>
```
Gemini も回すなら `--models claude-sonnet-5-5,claude-opus-5-5,gemini-4-hydrogen`（`GEMINI_API_KEY`。有料プロジェクトのキーだけ）。

## 費用の見込み（6 件 × 2 モデル × 1 回 = 12 回。dry-run の出力と同じ）
| モデル | 単価 入力/出力 $/1M | 推定（1 回 入力 6k / 出力 40k） | 最悪（入力 8k / 出力 64k 全部） |
|---|---|---|---|
| claude-sonnet-5-5 | 2 / 10 | $2.47 | $3.94 |
| claude-opus-5-5 | 4 / 20 | $4.94 | $7.87 |
| 合計 | | **約 $7.4** | $11.8（上限 $15 の内） |

出力 40k は仮定（HTML 6 画面 × 約 15,000 文字＋思考）[見込み]。正は請求。道具は「累計＋次の 1 回の最悪」が `--cap` を超えるなら呼ばずに止まり、モデルごとに最初の 3 回がすべて失敗したら止まる。

## 実在のお客様の入力（`--cases-file`。2026-11-30 アイグラン: Claude と Gemini の比較）
ユーザー判断（2026-11-30）: アイグランの実データ（ヒアリング・要件定義書・サイトマップ・デザイン要件定義）を **名前とドメインを伏せて** Anthropic と Google（有料プロジェクトのキー）へ送ってよい。上限 **$20**。キーはユーザーが実行の直前に入れる。

- 入力ファイルは `prototypes/ai-design-eval/out/` 配下だけ（`.gitignore` の `out/`。コミットしない）。形は `cases.mjs` の 1 件と同じ＋`knownNames: { names: [ご担当者・お客様アカウント・承認者・担当者の氏名], keep: [clientName, siteName] }`（無い・空なら止まる＝fail-closed）。id は `r01-…`
- Anthropic 以外へは **`--allow-real-provider gemini` を付けたときだけ** 送る（付け忘れ・openai は送信本文を作る前に断る）
- 送る前に本番の送信側と同じ消毒を全文字列へ掛ける（`redact-real.mjs`: `sanitizeText` → `stripBareDomains` → `maskKnownNames`。部品は `functions/lib/ai` の本番のもの）。本番と同じく `clientName`・`siteUrl`・`q-design-ref` は送らない（LIVE_DESIGN_AI.md P-3・§1.2）。作り物の 6 件は従来どおり
- **canary の関門**: 消毒前の入力の登録名（フルネーム 3 形と keep に含まれない 2 文字以上の部分）と裸のドメインが、各社の形の送信本文に 1 つでも残れば **dry-run でも `--go` でも送る前に exit 3**。画面には件数だけ出す（値は出さない）
- `--include-fake` で作り物の 6 件も同じ実行に入れる（同じ一覧・盲検で比べる）

### 費用（7 件＝作り物 6＋アイグラン 1 × 3 モデル × 1 回 = 21 回。dry-run の出力。単価は pricing-design.json / functions/src/ai/pricing.json・verifiedAt 2026-11-25）
| モデル | 単価 入力/出力 $/1M | 推定（入力 6k / 出力 40k） | 最悪（入力 8k / 出力 64k） |
|---|---|---|---|
| gemini-4-hydrogen | 1.5 / 7.5 | $2.16 | $3.44 |
| claude-sonnet-5-5 | 2 / 10 | $2.88 | $4.59 |
| claude-opus-5-5 | 4 / 20 | $5.77 | $9.18 |
| 合計 | | **約 $10.8** | **$17.2（上限 $20 の内）** |

アイグランの入力が 8k トークンを大きく超えると最悪の額が増える。dry-run の合計が $20 を超えたら、`--models` から sonnet を外す（Opus＋Gemini で最悪 $12.6）か `--cases` で作り物を減らす。

### 実行（PowerShell。この worktree のルートで）
```powershell
npm run build:functions                                   # 本番の消毒部品（functions/lib/ai）を作る
node --test prototypes/ai-design-eval/design-eval.test.mjs
$f = "prototypes/ai-design-eval/out/real-aigran-1130/case.mjs"
git check-ignore -v $f                                    # out/ が無視されていること（何も出なければ止める）
$m = "gemini-4-hydrogen,claude-sonnet-5-5,claude-opus-5-5"
node prototypes/ai-design-eval/run-eval.mjs --cases-file $f --include-fake --allow-real-provider gemini --models $m --cap 20   # dry-run。「canary 0」と最悪 ≤ $20 を確認

$s = Read-Host -AsSecureString "ANTHROPIC_API_KEY"
$env:ANTHROPIC_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
$s = Read-Host -AsSecureString "GEMINI_API_KEY"
$env:GEMINI_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
Remove-Variable s
node prototypes/ai-design-eval/run-eval.mjs --go --cases-file $f --include-fake --allow-real-provider gemini --models $m --cap 20 --concurrency 2
Remove-Item Env:ANTHROPIC_API_KEY, Env:GEMINI_API_KEY
```

## 実装した範囲 / していない範囲・既知の制限
- HTML の検査は依存なしの字句解析（ブラウザの解釈と同じではない）。コントラストは body / p の宣言（と body 直下の要素の地）だけ。画面の全要素は見ない
- 3 案の違いは目安（配色の距離とタグ・レイアウト値の Jaccard）。正は盲検
- テンプレートは端末ごとに描き分ける部品（phone 390px / pc 1280px）なので幅ごとに別ファイル。書体は端末の書体（アプリの @fontsource は使わない。AI 案も同じ条件）
- 画像生成（案 b）・トークン JSON の別出力・本番の functions への組み込みは範囲外
- 構造化出力の Schema に長さ・件数の制約は入れていない（各社で非対応があるため）。3 案・色の形はコードで検査

## ステータス / 次のアクション / 期限 / 担当
検証中（2026-11-25 作成）。次: ユーザーが dry-run → `--go`（2026-11-26 のレビュー前）→ 機械の結果と一覧をレビューに出す → 盲検 2 名（担当未定）。結果の集計は `docs/design/DESIGN_AI_EVAL.md` へ（ai-engineer）。

## PRM-DES-002: 今のページ → 同じページの改善版（2026-11-30。PRM-DES-001 はそのまま）
目的（ユーザー 11-30）: 白紙のトップ案ではなく、**お客様の今の対象ページをデザイン要件定義どおりに作り直すとこうなる**（Before → After）を再現できる AI を選ぶ。

| 手順 | コマンド（リポジトリのルート） |
|---|---|
| 1. 今のページを取る（curl・汎用 UA・同じサイトの CSS/画像だけ・out/ に保存） | `node prototypes/ai-design-eval/snapshot.mjs --pages-file prototypes/ai-design-eval/out/<案件>/pages.mjs` |
| 2. dry-run（通信 0。canary・送信本文の字数・主要な要素・推定/最悪の費用） | `node prototypes/ai-design-eval/run-page-eval.mjs --cases-file …/case.mjs --pages-file …/pages.mjs --models claude-sonnet-5-5,claude-opus-5-5,gemini-4-hydrogen --allow-real-provider gemini` |
| 3. 実行 | 上に `--go`（Gemini を含むなら `--concurrency 1`） |
| 4. 盲検の集計 | `node prototypes/ai-design-eval/gallery-page.mjs score prototypes/ai-design-eval/out/page-<日時>` |

- 入力: 今のページの構造＋見えている文字（`page-snapshot.mjs`。本体 9,000 字・共通部分 3,500 字まで、リスト 14 項目・同じ形のカード 5 件まで）＋サイト共通部分（site: true のページのヘッダー・ナビ・フッター・CSS の色と書体）＋デザイン要件定義＋求人に関係するヒアリング＋サイトマップの該当ページ（改善の理由つき）。URL は送らない（画像は下の「素材」）。全行に本番と同じ消毒、canary は今のページに現れるホストも照合
- 出力: 同じページの改善版 3 案（案 1 今に近いまま不満だけ直す／案 2 流れを組み直す／案 3 スマホ主）。Schema は `prompt-page.mjs`
- 機械の検査: 既存の `checkPage`（形・禁止・ブランド色・日本語・コントラスト・@media・応募の語。サイズは 80KB まで）＋**主要な要素**（ナビ第 1 階層 80%・絞り込みの項目 60%・送った求人カードの名前すべて・本体の入口 60%・応募の語・フッター 50%。今のページから自動で作る。[TARGET]・結果を見て緩めない）
- 一覧: `out/page-<日時>/gallery/index.html`（Before と案 A/B/C を 375・1280 で、モデルごと）。盲検: `blind/sheet.html`（モデル・案の順を伏せ、今のページを参考に並べる）。観点 = 要望の反映／今のサイトらしさ／スマホの使いやすさ／情報の正しさ／そのまま使えるか。合否 [TARGET]: 平均 ≥3.5 かつ 情報の正しさ 全案 ≥4
- Before はスクリプトなしの写しなので、動きのある部分（スライダー・開閉）は実物と違う

### 素材（PRM-DES-002@0.2.0。2026-11-30 ユーザー判断 B: 公開サイトの画像を評価用の素材フォルダに取り込んで使わせる。本番の素材ドライブは別に設計する）
| 手順 | コマンド（リポジトリのルート） |
|---|---|
| 1'. 素材を取り込む（snapshot.mjs の後。同じサイトの `<img>` だけ・汎用 UA・1 つずつ 0.4 秒空ける・転送は自分で解決して同じサイトのときだけ追う・1MB 超は捨てる＝縮小は依存が要るのでしない） | `node prototypes/ai-design-eval/assets.mjs --pages-file prototypes/ai-design-eval/out/<案件>/pages.mjs [--max 30]` |
| 2'. dry-run（素材の一覧は文字だけ。画像も渡すなら `--send-images`） | 手順 2 と同じ（`out/<案件>/assets/manifest.json` があれば自動で使う。`--no-assets` で使わない） |

- 出力: `out/<案件>/assets/`（Git に入らない）`a01.png …` と `manifest.json`（id・file・mime・幅高さ・bytes・取ったページ・alt・近くの文字・役割の推定 logo/mascot/photo/banner/illust/icon・日本語の説明）。説明は字句からの推定。人が書いた説明は `out/<案件>/assets-notes.json`（`{ "<取ったパス>": { "role", "description" } }`）で上書き（素材ドライブで人が付ける説明の代わり）
- 送るもの: 一覧（ID・種類・大きさ・説明・alt）だけ。説明・alt にも本番と同じ消毒を掛け、canary の照合に入る。ファイル名・URL・取ったパスは送らない
- `--send-images`（既定 off）: **ロゴとマスコットで、人が目で確かめて `assets-notes.json` に `"sendImage": true, "checkedBy": "…", "sha1": "<manifest の sha1>"` を付けたものだけ**（画像の中身が変われば sha1 が合わず渡さない）（PNG/JPEG/WebP・500KB まで）を画像として Anthropic と Gemini へ渡す（文字より前）。**写真は職員・子どもの顔が写り得るので渡さない**（中身を見分けられないため）。OpenAI は画像を断る。費用は dry-run に「画像なし／あり」を並べて出す（画像のトークンは 幅×高さ÷750 の目安 [INFERENCE]）
- 出力の決まり: `<img src="asset:a01">` か CSS の `url(asset:a01)` だけ。一覧に無い ID は検査で不合格（`assetOk=false`。置き換えないので禁止の検査でも数える）。`http(s)` の画像は従来どおり禁止。案ごとに使った素材の数を数える
- 一覧・盲検: `asset:<id>` を素材フォルダの data URI に差し替えて Before / After を本物の画像で見せる（検査は出力そのもの）
