# present-layout-live（1210 案ごとの段組み STC-001@1.8.0 の有料の実確認）

prototypes/ だけ。本番の DB・認証・API・デプロイに触れない。本番のコードは `functions/lib`（ビルド済み）を require するだけ。

- ユーザーの OK: 2026-12-10（上限 ¥3,000・再試行なし・デプロイなし・本番 DB への書き込みなし）
- 題材: `cafe`（架空・リニューアル）→ `recruit`（架空・新設）→ `aigran`（公開 URL https://aigran-recruit.net/ のみ）。各 3 案
- 上限（run.mjs が送る前に止める。`out/live/ledger.json` に実行をまたいで数える）: generate は 1 案 1 回（作り直しは拒否）・1 題材 3 回・合計 9 回、Stitch 単位は 1 案 6・合計 ¥3,000（1 単位 = `PRESENT_STITCH_JPY_PER_SCREEN` 円）。同じ題材の再実行は拒否
- 鍵: `run.ps1` が `Read-Host -AsSecureString` で 1 回だけ聞き、env `STITCH_API_KEY` で渡して最後に消す（bash で聞かない。12-02 の漏えい）
- aigran の brief は公開ページの見出し・ナビから手で書いた（本番は Claude が書く。ここは Claude を呼ばない）。Before は本番の `snapshotSite`（GET だけ）

```
node prototypes/present-layout-live/run.mjs --run cafe --dry-run      # 擬似の Stitch・費用 0
node prototypes/present-layout-live/compare.mjs --mode dry-run
powershell -ExecutionPolicy Bypass -File prototypes/present-layout-live/run.ps1            # 課金（3 題材を順に。失敗で止まる）
powershell -ExecutionPolicy Bypass -File prototypes/present-layout-live/run.ps1 -Runs aigran
```

出力は `out/`（gitignore。お客様の画像を含むのでコミットしない）。比較は `out/compare.html`、目視の判定は `out/live/verdicts.json`。
