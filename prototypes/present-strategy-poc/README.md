# present-strategy-poc（0.62.0 戦略の分岐・PoC 段階 A）

計画: `docs/design/PLAN_0.62.0_STRATEGY_BRANCHING.md` §2（[DECISION 12-06] ライブ /present にも同じ部品）・§3（段階 A）。§3.4 は作らない。

## 何を検証するか

戦略（主役・情報の順・主 CTA・FV の構図）を先に分けると、**違う 3 案**が出て、しかも**同じページを作り直した・お客様に見せてよい 3 案**になるか。Stitch は呼ばない（文字とワイヤーだけ）。

## 検証設計（着手前に固定。§3.3）

| 仮説 | 指標 | 合否基準 | 本数 | 比較条件 | バイアス対策 |
|---|---|---|---|---|---|
| 戦略から分けると 4 軸で違う 3 案が出る | A-M2: どの組も 4 軸のうち 3 つ以上違う回 | ≥ 12/15 | 5 題材 × 3 回 | 固定あり（fixed）／固定なし（free）。Claude の呼び出しは同じ（選択だけコード） | 機械で数える |
| 違っても要件は守る | A-M3 mustKeep・A-M4 捏造の数字/時刻/日付 | 45/45・0 件 | 同 | 同 | 補正しない（欠けはそのまま数える） |
| 1 回で使える | A-M1 成功・A-M5 中央値 | 15/15・≤ ¥22 | 同 | — | — |
| 人が見ても違う・同じページ・見せてよい | A-H1〜H3 | 5/5・15/15・4/5 以上 | 各題材の 1 回目 | セット X / Y（どちらが fixed かを伏せる） | 名前・理由・コンセプト文を伏せる。2 名で割れたら不合格側 |

n が小さいので結果は「傾向」まで。**不合格なら段階 B に進まない。**

## ファイル

| ファイル | 内容 |
|---|---|
| `strategyCore.mjs` | **純粋関数**（import・I/O・乱数・日付なし）。D1（id 付きの一覧・今の順・CTA 候補）・A1/A2 のプロンプトと Schema と検査・選択（fixed / free）・mustKeep・捏造の検出・ワイヤー HTML・上限と早期停止。後で `functions/src/present/strategy.ts` へ移す前提（そのとき `clean` → `cleanText`〈redact 込み〉） |
| `stepA.mjs` | 段階 A のハーネス（課金あり）。本番の `createPresentAnthropicClient` ＋ `buildPresentRequest`（json_schema・adaptive・effort low）。上限 30 呼び出し・¥350（次の 1 回を最悪値で足して判定）・同じ 4xx が 2 回続いたら停止・API の失敗文を記録 |
| `dryClient.mjs` | dry run の client（全部の経路を通す: 1 件目の補正・不適合・捨てる候補・捏造・max_tokens・HTTP 500・mustKeep 欠け・plan 不足・fixed ≠ free） |
| `humanTally.mjs` / `tally.mjs` | 人の判定（human-check.html の JSON）を通りごとに数える |
| `run-stepA.ps1` | ユーザーが実行する入口（PowerShell 5.1）。鍵を表示なしで聞き、env は try の中だけ・finally で消す |
| `strategy.test.mjs` | 純粋関数のテスト（`node --test`） |

題材は `prototypes/present-art-eval/briefs.mjs`（合成 5 本）、ガード・費用は `present-art-eval/common.mjs` を使う。

## 実行

```bash
# 費用 0・ネットワークなし（リポジトリの直下）
(cd functions && npm run build)
node prototypes/present-strategy-poc/stepA.mjs --dry-run      # 出力は out/dry-run/（数字は評価に使わない）
node --test prototypes/present-strategy-poc/strategy.test.mjs
```

```powershell
# 課金あり（2026-12-06 ユーザー OK・上限 ¥350・合成の題材だけ）。リポジトリの直下で
powershell -ExecutionPolicy Bypass -File prototypes/present-strategy-poc/run-stepA.ps1
```

出力: `out/stepA.json`（生・gitignore）・`out/stepA-report.md`（コミットする）・`out/wire/<題材>-<x|y>.html`（中立の id。どちらが固定ありかは `stepA.json` の wireKey だけが持つ）・`out/human-check.html`。

## 人の判定（A-H1〜H3）

1. `out/human-check.html` をブラウザで開く（**report と json は判定の後に開く**）
2. チェックを付け、「結果を JSON でコピー」→ `out/human-<名前>.json` に保存
3. `node prototypes/present-strategy-poc/tally.mjs out/human-<名前>.json [2 人目.json]` → 通りごとの A-H1〜H3

## 既知の制限・手抜き

- 円はハーネスの計算（pricing.json × 160 円/USD）。本番の台帳（presentUsage）を通らない。正は Anthropic の請求
- 最悪値 = 送る字数 × 1 トークン/字 ＋ 500 ＋ max_tokens（A1 4,000・A2 6,000）。dry run の字数で 1 回分 約 ¥21
- A2 は fixed と free の和集合（≤ 4 件）を 1 回で書く。fixed は「1 件目 ＋ free の組から 2 件」に限る（4 件を超えないため）
- CTA の候補は語の一覧（`CTA_CATALOG`）から拾う。一覧に無い語の CTA は出ない
- 1 件目が今の順を保てなければ、ルール層で今の順に置き換える（回数を報告に出す）。mustKeep の欠けは補わない
- 捏造の検出は本番の `notableNumbersIn` ＋ 時刻・日付の正規表現（自由文だけ。id は enum なので対象外）
- ワイヤーのファイル名には fixed / free が入る（ページの見出しは セット X / Y で伏せている）

## ステータス / 次のアクション

検証中。次: ユーザーが `run-stepA.ps1` を実行 → 人の判定 → lead-architect が段階 B（§4）に進むかを判断。
