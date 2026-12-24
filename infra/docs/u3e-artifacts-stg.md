# U3e 成果物の sha256（stg デプロイ 2026-12-24, feat/aws-integ-u3 @ 2dc12a9）

Lambda が持つ zip の CodeSha256（デプロイ済みの実物から取得。hex 表記）。再ビルドで同じ入力（lock + npm ci）なら一致を確認する。

| 関数 | sha256 (hex) | size (bytes) |
|---|---|---|
| afrocms-stg-fn-render | cb1534022455a334f3317df6b58a2460a66c156e826515d9438c705a31e07295 | 27544638 |
| afrocms-stg-fn-image | f4d5025a7efc351f5a803d3480c8acca0461018b0953cf3b91a851999f67fc65 | 21830836 |

- Chromium レイヤー: lib/render-layer.json（v158.0.1 arm64, sha256 33380908981ae19fb16ae46bf81ee5b2aa32519c0fc520c50b0f60f97087f196。ダウンロード時に検証）。stg の版は 1。
- スモーク（stg）: render 実行は PNG 返却（cold 約 4.9 s 実行 + 初期化 0.15 s、warm 約 1.8 s、最大メモリ 556 MB / 2048）。image は不正キーで {ok:false, code:bad-request}。
- L1（render 子プロセスの環境に AWS_* が無いこと）: プローブ用の op が無いので未実施。
