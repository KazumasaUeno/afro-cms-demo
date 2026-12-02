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

- 3 並列 × 2 回（n=6）だけの観察。IMAGE の頻度・所要時間の分布・混雑時の挙動は n が小さい
- DESKTOP 指定で画面なしで返る（K-7）は今回 3 回では再現しなかった（起きないとは言えない。回収は list_screens のまま）
- 復号後 4 MiB を超える DESKTOP の画像は sharp 0.35.6 で幅 1280 の JPEG へ縮小する（F5。2026-12-02 決定）。本番の Cloud Functions（linux-x64・512MiB）での縮小時間とメモリは未計測（ローカルでは 2560×10600 PNG で約 0.6 秒・+133 MB）

## 6. live run 2026-12-02 の結果（鍵はユーザーのシェルにだけ入れた。鍵・URL 本体・本文はどこにも記録していない）

出所: `prototypes/present-stitch-spike/out/2026-12-02T01-24-53-180Z/result.json`（deviceType 指定なし）と `out/2026-12-02T01-31-51-520Z/result.json`（DESKTOP）。各 3 並列 × 1 回。

| # | 結果 [FACT] | U3 への反映（`functions/src/present/stitch.ts`） |
|---|---|---|
| L-1 | `htmlCode.downloadUrl`・`screenshot.downloadUrl` のホストはどちらも `stitch.googleapis.com` だけ。素の GET は 401、`X-Goog-Api-Key` 付きは 200（`application/json`） | allowlist は `stitch.googleapis.com` のまま（K-8 は解消）。鍵の規則は変えない |
| L-2 | `generate_screen_from_text` は 1 案 83〜116 秒（3 並列の壁時計 100〜108 秒）。全 6 案が画面を返した | 1 案の予算 180 → 300 秒（作り直し 1 回分）、案の lease 300 → 420 秒（worker 540 秒の内側） |
| L-3 | 画面なし・接続切れは 0/6。応答 69〜87 KB。画面の項目: designSystem, deviceType, generatedBy, height, htmlCode, id, name, prompt, screenMetadata, screenType, screenshot, theme, title, width（width / height は文字列。例 "2560" / "8960"）。`screenType` は通常 `DESIGN`、**6 回中 2 回 `IMAGE`**（写真 1 枚。1024×1024 / 1376×768・htmlCode なし・screenshot だけ） | `DESIGN` でなければ同じプロジェクト・同じ指示で 1 回だけ作り直す（残り 120 秒以上のとき。各呼び出しは予約を通す）。だめなら step `not-design`。指示文に「単一の Web ページの UI 画面。写真・イラスト単体ではない」を追加 |
| L-4 | 生成直後の `get_screen` は 9/9 回ツールエラー（INVALID_ARGUMENT。公式 SDK と同じ引数） | URL がどちらも無いときだけ呼び、失敗しても致命にしない（HTML が無いのは構わない。表示は画像だけ §15） |
| L-5 | HTML の本文は `{"dataString":"<!DOCTYPE html>…"}`。画像の本文は `{"imageMetadata":{"mimeType":"png"\|"jpeg"},"dataString":"<base64>"}`（生の画像ではない）。復号後: スマホ相当 780px 幅で最大 2.4 MB、DESKTOP 2560px 幅で 4.6〜8.7 MB（包みの取得は最大 11.6 MB） | `unwrapImage` で包みを外し、magic byte と申告の MIME を照合。取得の上限は包みの分（約 16 MiB）、復号後の上限 12 MiB、契約 `imageBytes`（4 MiB）超えは `resize.ts`（sharp 0.35.6）で幅 1280 の JPEG へ縮小（失敗は `screenshot-resize`、縮小後も超えれば `screenshot-oversize`） |
| L-6 | `Mcp-Session-Id` は発行されなかった | セッション ID なしでも動く今の作りのまま |

deviceType は mobile → `MOBILE`、pc・both → `DESKTOP`（2026-12-02 ユーザー決定）。

追加の観察（2026-12-02 の 2 回目以降・コーディネーターからの報告）:
- [FACT] screenshot.downloadUrl に FIFE の `=w1280` を付けた取得は 6/6 回 404（鍵なし。404 は 401/403 ではないので鍵付きの取り直しはしていない）→ 縮小はサーバー側（sharp。F5）で行う
- [FACT] 指示文の「Web ページの UI 画面で、写真・イラスト単体ではない」の 1 行だけでは IMAGE を防げない（その行ありで 1/6、通算 3/15）→ 作り直し 1 回を残す。2 回目のラウンドの所要時間は 208〜231 秒（混雑時は作り直しを含めると 300 秒の予算を超えうる）
