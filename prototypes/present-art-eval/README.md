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
| `stage1.mjs`・`stage2.mjs` | 段階 1・2（課金あり）の **stub**。`PRESENT_ART_EVAL_PAID=1` と `PRESENT_ART_EVAL_USER_OK=<OK の日付>` が無ければ拒否。あっても何も呼ばない |

## 段階 0 の実行（リポジトリの直下）

```bash
(cd functions && npm run build)
node prototypes/present-art-eval/stage0.mjs --ref-lib <0.60.0 の functions/lib>
```

- `--ref-lib`（または `REF_060_LIB`）: 「art が null なら STC は 1.3.0 と 1 バイトも違わない」を 0.60.0 の `buildStitchPrompt` と突き合わせる。無ければ C11 は UNVERIFIED
- 終了コード: FAIL が 1 つでもあれば 1。FINDING（所見）は合否に数えない

## 段階 1・2

**ユーザーの OK を取るまで実行しない**（課金あり。§11.3・§13 #2）。実装は OK の後に、円と回数の上限をハーネス自身に持たせて書く（段階 2 は本番の費用の台帳を通らない。§11.3 r1 M6）。
