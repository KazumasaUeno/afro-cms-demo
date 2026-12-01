# PRESENT_STITCH_SPIKE — U0 Stitch 検証（鍵なし部分）

> Status: 鍵なし部分は完了（2026-12-01 ai-engineer）。**実測（live run）は未実施**（STITCH_API_KEY 待ち。NC-1）。
> 計画: [`PRESENT_LIVE_PLAN.md`](PRESENT_LIVE_PLAN.md) §8 U0 / §7 Secret leakage / §11 NC-1〜3 / §12。Provider の事実（規約・データ利用）は [`AI_ROUTER.md`](AI_ROUTER.md) の Stitch 節が正。
> コード: `prototypes/present-stitch-spike/`（SDK なし。`fetch` で MCP JSON-RPC を直接送る）。入力は架空のサンプルだけ。

## 1. 分かっていること（鍵なしで確認）

| # | 事実 | 確認方法 |
|---|---|---|
| K-1 | [FACT] MCP エンドポイントは `https://stitch.googleapis.com/mcp`（HTTP / Streamable HTTP）。API キーは `X-Goog-Api-Key` ヘッダ。OAuth なら `Authorization: Bearer` + `X-Goog-User-Project` | `@google/stitch-sdk@0.3.5` dist `src/constants.js` / `src/auth.js`（unpkg、2026-12-01）。Stitch docs「Setup & Authentication」（後述 §4 の出所注記） |
| K-2 | [FACT] ツールと引数: `create_project{title?}` / `list_screens{projectId}` / `get_screen{name, projectId, screenId}`（3 つとも現時点で必須。projectId・screenId は非推奨）/ `generate_screen_from_text{projectId, prompt, deviceType?, modelId?}` | Stitch MCP Reference（2026-12-01） |
| K-3 | [FACT] `modelId` 列挙 = `GEMINI_3_FLASH` / `GEMINI_3_1_PRO`（`GEMINI_3_PRO` は非推奨）。`deviceType` = MOBILE / DESKTOP / TABLET / AGNOSTIC | 同上 |
| K-4 | [FACT] 生成は「通常数分」。**接続エラーでも再試行しない**こと、数分後に `get_screen` で確認すること、と公式に書かれている | 同上 generate_screen_from_text |
| K-5 | [FACT] 応答: ツール結果は `structuredContent` か text 内の JSON。画面は `outputComponents[].design.screens[0]`。Screen は `htmlCode` / `screenshot`（File = `{name, downloadUrl, mimeType}`）。`screenshot.downloadUrl` は「FIFE base URL」。`fileContentBase64` は**書き込み専用**（get_screen で中身は返らない＝URL からのダウンロードが必須） | Reference の Screen / File 型、SDK `generated/src/project.js`・`screen.js`・`src/client.js` |
| K-6 | [FACT] 生 `fetch` で実装可能（SDK は `@modelcontextprotocol/sdk` + `zod` + `cheerio` を引く）。→ **NC-2（SDK 依存追加）は不要の見込み** | `stitch-mcp.mjs` をテスト 14/14 で確認（擬似サーバー）。npm registry の依存一覧 |
| K-7 | [FACT（前回プロトの記録）] 2026-12-01 の比較評価で: HTML ダウンロード URL は素の GET が 401、`X-Goog-Api-Key` 付きで取得でき、本文は `{"dataString":"<!DOCTYPE html>…"}`。`modelId` 指定は invalid argument、`DESKTOP` 指定は応答に画面が無いことがあった。画像は gstatic の仮画像に置き換わる | ブランチ `proto/ai-design-eval-1130` の `run-stitch-eval.mjs` コメント（コードのみ読んだ。実行ログは未確認） |
| K-8 | [UNKNOWN] **ダウンロード URL のホスト名**。前回プロトは `googleapis|googleusercontent|google.com` の接尾辞一致で鍵を付けており、ホスト名そのものは記録が無い | 前回コードを読んだ。結果ファイルは見ていない（鍵・出力は読まない指示） |

## 2. live run で決めること

| # | 決めること | 判定の使い道 |
|---|---|---|
| L-1 | `htmlCode.downloadUrl` / `screenshot.downloadUrl` の**ホスト名**と、素の GET / 鍵付き GET のステータス | **H2**: ホストが `stitch.googleapis.com` 以外で鍵が必要なら、鍵付き取得は禁止（§7）→ lead-architect へエスカレーション（URL の再発行・別経路・方針変更）。鍵不要ならそのホストを**完全一致の allowlist** に入れる（U3） |
| L-2 | 3 並列の所要時間（各案の画面取得まで / 壁時計）`[n=3]`、180 秒以内に収まる割合 | U3 の 180 秒予算と worker 設定、12-08 の待ち時間の見せ方 |
| L-3 | `generate` が画面なしで返る / 接続切れの頻度と、`list_screens` での回収可否（Screen.prompt 一致） | U3 の回収ロジック |
| L-4 | エラーの形（HTTP / JSON-RPC code / ツール isError の分類） | U1 のエラーコードと日本語文言 |
| L-5 | HTML の大きさ・`<script>` の数・Tailwind CDN の有無、スクリーンショットの形式（magic bytes）と大きさ | U3 のサイズ上限・サニタイズ（§7）、U7 PDF |
| L-6 | セッション ID（`Mcp-Session-Id`）が発行されるか | U3 のクライアント設計 |

## 3. 実行コマンド（鍵が用意できたら）

Git Bash（Windows）/ zsh（macOS）。**鍵はこのシェルにだけ入れ、ファイル・履歴に書かない。** 表示しない入れ方:

```bash
cd <afro-cms-demo の worktree>
read -rs STITCH_API_KEY && export STITCH_API_KEY      # 貼り付けて Enter（画面に出ない）
node prototypes/present-stitch-spike/run-live.mjs      # 既定: 3 並列 × 1 回、架空のパン屋サンプル、待ち上限 600 秒/案
unset STITCH_API_KEY
```

- 事前確認（通信なし）: `node prototypes/present-stitch-spike/run-live.mjs --dry-run` ／ テスト: `node --test prototypes/present-stitch-spike/spike.test.mjs`
- 追加計測: `--rounds 2`（n=6）・`--model GEMINI_3_FLASH`・`--device MOBILE`。生成 1 回ごとに Stitch の枠（クレジット）を使う
- 出力: `prototypes/present-stitch-spike/out/<時刻>/result.json`（ホスト名・ステータス・時間・サイズだけ。URL 本体・エラー本文・鍵は書かない）＋ 生成 HTML / 画像（gitignore 済み）
- 実行後に Stitch 側に「present-spike …」プロジェクトが残る（削除 API が無い。§4 参照）。架空データのみ

## 4. 実装上の決まり（U3 へ引き継ぐ）

- 鍵は `https:` かつ host === `stitch.googleapis.com` のときだけ付ける（`keyAllowedFor`）。リダイレクトは追わない（`redirect: 'manual'`）
- ダウンロードは素の GET を先に。401/403 でも、ホストが `stitch.googleapis.com` でなければ鍵付きで再試行しない（`keySkipped: host-not-allowlisted` として記録）
- サーバーのエラー本文は保持しない（固定コード + HTTP ステータス + JSON-RPC code のみ）
- `generate` は再試行しない（K-4）。回収は `list_screens` で prompt 一致
- 出所注記: Stitch docs の本体 `https://stitch.google.com/docs/...` は JS 描画でテキスト取得できなかった。同内容の静的版 `https://app-companion-430619.appspot.com/docs/mcp/reference/` を読んだ（Stitch ブランド・Google API 規約へのリンクあり。正規ドメインかは [UNKNOWN]）。SDK ソース（Google LLC 著作・Apache-2.0）と一致した点のみ [FACT] とした

## 5. 未検証

- 実 API への疎通・生成・ダウンロード（L-1〜L-6）全部。鍵が無いため未実施
- 前回プロトの観察（K-7）の再現
