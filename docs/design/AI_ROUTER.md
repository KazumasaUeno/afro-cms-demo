# AI_ROUTER — AI Provider の事実記録（afro-cms-demo）

> この文書は **Provider ごとの事実**（規約・データ利用・料金・上限）を verifiedAt つきで残す。**法的な判断は書かない**（判断はユーザー。PRESENT_LIVE_PLAN.md §11 NC-3）。
> 12 か月以上前の verifiedAt は再確認するまで使わない。

## Google Stitch（design AI。PRESENT_LIVE_PLAN.md D-1 / U0）

verifiedAt: **2026-12-01**（ai-engineer。公開ページを WebFetch / curl で確認）。[FACT] = 公開ページで確認 ／ [UNKNOWN] = 公開ページで確認できなかった。

### 規約

| 項目 | 内容 | 出典 |
|---|---|---|
| 適用される規約 | [FACT] Google の「サービス固有の追加規約」一覧に **Stitch** の行があり、紐づくのは Google 利用規約（/terms）と **Generative AI Prohibited Use Policy**。Stitch 固有の追加規約は一覧に無い | https://policies.google.com/terms/service-specific ／ https://policies.google.com/terms ／ https://policies.google.com/terms/generative-ai/use-policy |
| API（MCP）利用 | [FACT] Stitch docs（Setup）は **Google APIs Terms of Service** へリンクしている | https://console.cloud.google.com/tos?id=universal（docs の静的版 https://app-companion-430619.appspot.com/docs/mcp/setup/index.html。正規ドメインかは [UNKNOWN]） |
| Stitch 固有のプライバシー通知 | [UNKNOWN] `https://stitch.google.com/privacy` / `/terms` / `/pricing` は JS 描画でテキスト取得できず。フォーラム回答（Google 社員かは不明）は「プロフィール写真横の ⋮ → Privacy Notice」から辿ると案内 | https://discuss.ai.google.dev/t/is-there-official-terms-and-conditions-to-use-stitch-google-com-if-yes-please-share-the-links/142714 |

### データ利用（学習・人による確認・保持・削除）

| 項目 | 内容 | 出典 |
|---|---|---|
| Stitch での学習利用 | [UNKNOWN]（Stitch 固有の通知を読めていない） | — |
| 参考: Labs（labs.google/fx）の通知 | [FACT] **labs.google/fx のみが対象で Stitch には言及なし**。内容: 操作・出力・利用情報・フィードバックを収集し「Google の製品・サービスと機械学習技術の提供・改善・開発」に使う ／ 人のレビュアーが読み・注釈する（アカウントから切り離した後）／ 履歴は既定で最大 18 か月、レビュー済みは履歴削除後も最大 18 か月 ／ 履歴オフでも最大 72 時間 ／ Workspace の署名済みユーザーのデータは生成 AI の学習に使わない ／ 日付の記載は取得内容に無し | https://labs.google/fx/privacy |
| Stitch の保持期間 | [UNKNOWN] | — |
| 削除 API | [FACT] MCP ツール一覧（create/get/list project, list/get screen, generate/edit/variants, design system 系）に**削除系のツールが無い** → 生成物は Stitch 側に残る。手動削除の可否は [UNKNOWN] | Stitch MCP Reference（静的版）https://app-companion-430619.appspot.com/docs/mcp/reference/index.html |
| 前回のユーザー判断（参考） | 2026-12-01: 比較評価でアイグラン実データ（伏せ字後）の送信を Labs 系規約の扱いを受け入れて許可（D-2 と同日）。本件（AI-SCOPE: present）の法務記録への追記は NC-3 でユーザーが行う | memory afro-cms-stitch-eval ／ PRESENT_LIVE_PLAN.md D-2・NC-3 |

### 料金・上限

| 項目 | 内容 | 出典 |
|---|---|---|
| 料金・クレジット | [UNKNOWN] 公式の料金ページを取得できず。第三者記事は「無料・日次クレジット（UTC 0 時リセット）」、利用者投稿に「Daily Credits 0/400」の画面報告（いずれも非公式） | https://www.mindstudio.ai/blog/google-stitch-pricing-free-limits ／ https://discuss.ai.google.dev/t/unable-to-create-stitch-api-key-from-settings-failed-to-create-api-key/186091 |
| API のレート制限・クォータ | [UNKNOWN] docs（Setup / Reference）に記載なし。アクセストークンは約 1 時間で失効 | 静的版 docs |
| 計画上の値 | ¥50/画面・300 units/月は**計画の仮置き**（NC-1 でユーザー確認）。実請求・実クレジット消費で置き換える | PRESENT_LIVE_PLAN.md §11 NC-1 |

### 接続の事実（詳細は PRESENT_STITCH_SPIKE.md §1）

- エンドポイント `https://stitch.googleapis.com/mcp`、`X-Goog-Api-Key`。鍵はこのホストにだけ送る
- 生成物の配信 URL のホスト・鍵の要否は **live run 待ち**（PRESENT_STITCH_SPIKE.md L-1）
- 既知の不安定さ（非公式）: API キーで `generate_screen_from_text` が認証エラーになるという利用者報告あり（https://discuss.ai.google.dev/t/mcp-generate-screen-from-text-rejects-all-credentials-api-key-and-oauth-both-fail-management-tools-work/174160）。前回プロト（2026-12-01）は API キーで生成できた記録がコードに残る

### Stitch の料金（追記 2026-12-01、web 調査）
- 無料（有料プラン・クレジット買い足しなし）[FACT: Google 社員 discuss.ai.google.dev/t/about-increasing-stitch-credits/106684（2025-10-03）／REPORTED: FAQ 文言 "currently provided free of charge"（uithings.com/google-stitch-pricing、2026-11-24。公式 FAQ は JS 描画で未取得）]
- 上限は 1 アカウント 1 日のクレジット。約 400/日・00:00 UTC リセット [REPORTED、公式の数値なし]。消費: Rapid 1・Pro 3・Redesign 3/画面 [REPORTED: @stitchbygoogle 2025-12-03]。MCP も同じ枠 [REPORTED]
- 超えたら翌日まで生成不可。費用で回避する手段なし。Labs の実験サービスで SLA なし・枠は予告なく変わってきた
- 見積もりへの反映: 当面 Stitch は 0 円。費用の上限より「1 日のクレジット」が実際の制約（Pro 3 案 = 9 クレジット/回 → 1 日 約 44 回）
