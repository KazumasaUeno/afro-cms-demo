# present-art-eval（0.61.0 アートディレクションの評価ハーネス・試作）

計画: `docs/design/PLAN_0.61.0_ART_DIRECTION.md` §5.5（Unit E）・§11.3（評価プロトコル）・AC-12。

- 本番のコードは `functions/lib`（ビルド済み）を **require するだけ**。本番のコードはこのディレクトリを import しない
- 題材は**すべて合成**（`briefs.mjs`）。お客様の実データ（aigran を含む）・会社名・人名・URL・電話・色の hex は入れない（§13 #3）
- 本番の DB・認証・API へつながない

| ファイル | 内容 |
|---|---|
| `briefs.mjs` | 合成の題材 5 本（S1 保育の求人・S2 医院・S3 ホテル・S4 カフェ・S5 IT BtoB〈今のサイトの情報なし〉）と最大入力 |
| `candidates.mjs` | 手書きのディレクション候補（good 4・adversarial 22。unicode・指示の語・数字・ドメイン・hex・引用・タグ・色名・書体名・列挙外・形） |
| `stage0.mjs` | **段階 0**（費用 0・ネットワークなし）。知識の選択・ART-001 の大きさ・検査・STC@1.4.0 を調べ `out/stage0-report.md` を書く |
| `common.mjs` | 共通（ガード・上限・合成の題材 → StitchInput・集計） |
| `stage1.mjs` | **段階 1**（課金あり）。5 題材 × 3 回 = 15 回の ART-001 を本番の `createClaudeAdapter` で。上限 15 回・¥165（次の 1 回を最悪値で足して超えるなら止める）。`out/stage1.json`（生・gitignore）と `out/stage1-report.md` |
| `stage2.mjs` | **段階 2**（課金あり）。[DECISION 12-05 user: 2 variants each] 3 題材 × 2 腕 × 2 案 = 12 画面を本番の `createStitchGenerator` で。上限 12 画面・36 単位・¥1,800（1 案 6 単位まで）。段階 1 の機械の基準が PASS でなければ拒否（`--ignore-stage1` は報告に残る）。`out/stage2/`（HTML・画像・`blind.html`・`blind-key.json`・`variants.html`。gitignore）と `out/stage2-report.md` |
| `run-paid.ps1` | ユーザーが実行する入口（PowerShell 5.1）。鍵 2 つを表示なしで聞き、env は try の中だけ。段階 1 が exit 0 のときだけ段階 2。finally で消す |
| `eval.test.mjs` | 上限・ガード・dry run の通し（ネットワークなし・鍵なし） |
| `quality.mjs` / `quality-checks.mjs` | **0.62.0-quality の有料確認**（12-08 の形 = art null・STC-001@1.5.0）。12-07 に問題が出た 3 画面（S2 案3・S2 案2・S3 案3）を本番の `buildStitchPrompt`・`createStitchGenerator` で作り、After（`buildAfterHtml`）・`validateCheck` のルール層・撮影（375・1280）で合否。上限 3 画面・7 単位・¥350（見積 ¥300。超えるなら呼ばない）。`--dry-run`（擬似の Stitch）・`--from-saved`（保存済みの HTML から今の lib で検査し直し。Stitch を呼ばない）。`out/quality/`（gitignore）と `out/quality-report.md` |
| `run-quality.ps1` | 有料確認の入口（PowerShell 5.1）。Stitch の鍵だけを表示なしで聞く。OK の日付 2026-12-07 |
| `quality.test.mjs` | ガード・上限・指示文 = 本番の組み立て（art null）・検査・dry run の通し（PLAYWRIGHT_DIR があればページの測りも） |

### 0.62.0-quality の有料確認（2026-12-07 ユーザー OK・¥350 まで）

| 項目 | 合否（事前に固定。画面ごと・[n=1]） |
|---|---|
| T1 | 入力に無い時刻・曜日の表・日付が無い（本番の validateCheck の印） |
| T2 | 連絡先以外の [ ] が無い（同・置き場所の印） |
| V1 | 375・1280 で横のはみ出しが無い（scrollWidth ≤ viewport・右端への scrollTo とホイールで動かない。fullPage 画像の幅は clip した飾りを含むので参考） |
| V2 | 375・1280 で低コントラストの文字 0（stage2 と同じ `probeFirstView`） |
| V3 | 375・1280 で日本語の見出しに助詞・約物だけの行が無い（1 字の行は参考として出す） |

```powershell
powershell -ExecutionPolicy Bypass -File prototypes/present-art-eval/run-quality.ps1 -PlaywrightDir <...\node_modules\playwright>
```

測れないもの: Claude のチェック（ルール層だけ通す）・Safari の改行・Stitch の非決定性（3 本で出なかった＝傾向まで）。

## 段階 0 の実行（リポジトリの直下）

```bash
(cd functions && npm run build)
node prototypes/present-art-eval/stage0.mjs --ref-lib <0.60.0 の functions/lib>
```

- `--ref-lib`（または `REF_060_LIB`）: 「art が null なら STC は 1.3.0 と 1 バイトも違わない」を 0.60.0 の `buildStitchPrompt` と突き合わせる。無ければ C11 は UNVERIFIED
- 終了コード: FAIL が 1 つでもあれば 1。FINDING（所見）は合否に数えない

## 段階 1・2（課金あり。2026-12-05 ユーザー OK）

実行の前に §11.3 の台帳を確かめる（今月の残り ≥ 段階 2 の最悪 ¥1,830・36 単位 ＋ 本番のライブ提案 3 run 分）。段階 2 は本番の費用の台帳を通らない（§11.3 r1 M6・§13 #10）。

```powershell
# リポジトリの直下で（functions のビルドもこの中でする）
powershell -ExecutionPolicy Bypass -File prototypes/present-art-eval/run-paid.ps1 -PlaywrightDir <既存の ...
ode_modules\playwright>
```

- 鍵（Anthropic・Stitch）はプロンプトで聞く。表示しない・ファイルに書かない
- 撮影は `PLAYWRIGHT_DIR`（または `-PlaywrightDir`）が無ければ UNVERIFIED。後から `node prototypes/present-art-eval/stage2.mjs --shots-only` で撮り直せる（Stitch を呼ばない）
- 盲検: `out/stage2/blind.html` を評価者に渡す（6 組・左右ランダム・腕を伏せる）。答えは `out/stage2/blind-key.json`（投票の後に開く）。2 案の違いは `out/stage2/variants.html`（腕つき・投票の後）

### 通しの確認（費用 0・ネットワークなし）

```bash
(cd functions && npm run build)
node prototypes/present-art-eval/stage1.mjs --dry-run      # mock の Claude client（本番の adapter のまま）
PLAYWRIGHT_DIR=<...> node prototypes/present-art-eval/stage2.mjs --dry-run   # 擬似の Stitch（本番の generator のまま。fetch だけ偽物）
node --test prototypes/present-art-eval/eval.test.mjs
```

出力は `out/dry-run/`（gitignore）。dry run の数字は評価に使わない。
