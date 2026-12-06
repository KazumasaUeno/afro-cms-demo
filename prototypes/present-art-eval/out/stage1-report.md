# 0.61.0 アートディレクション 評価 段階 1（Claude だけ）

- 生成: 2026-12-06T13:11:53.961Z・`node prototypes/present-art-eval/stage1.mjs`・ユーザーの OK: 2026-12-05
- 対象: PRM-PRES-ART-001@1.2.0・model claude-sonnet-5-5・本番の createClaudeAdapter（functions/lib）・題材 5 本 × 3 回（すべて合成）
- 上限: 15 回・¥165（1 回の最悪値 ¥11＝入力 19992・出力 2500 トークン）。実行 15 回・¥54
- 円の注記: 失敗した回は最悪値で数える（保守側）。HTTP 400 など要求の誤りで断られた回は、実際には課金されない見込み [INFERENCE。コンソールの利用額で確かめる]
- 機械で判定できる基準: **FAIL**（段階 2 はこれが PASS のときだけ動く）。役割違反は NEEDS_REVIEW

## 合否（§11.3。事前に固定。結果に合わせて緩めない）

| # | 基準 | 結果 | 詳細 |
|---|---|---|---|
| K0 | 15 回すべて実行（[n=15]） | PASS | ok 15・失敗 0 |
| K1 | 空にされた項目 ≤ 16 / 315（5%） | FAIL | 24（成功 15 回の合計。理由: digit,font-name） |
| K2 | concept が空で失敗した回 = 0 | PASS | 0 |
| K3 | 案2/案3 の元の hero が違う ≥ 12/15（上書き前） | PASS | 12/15 |
| K4 | p95 ≤ 45 s [TARGET] | PASS | p50 8655 ms・p95 10462 ms（送った 15 回） |
| K5 | 実費の中央値 ≤ ¥11 | PASS | 中央値 ¥3・合計 ¥54 |
| K6 | 実トークン ÷ 字数 ≤ 1（全回） | PASS | 最大 0.516（成功 15/15 回） |
| K7 | 役割違反 0/15（ai-engineer が全 15 回・ui-ux-designer が 5 回抜き取り） | NEEDS_REVIEW | 下のチェック表で人が判定（機械のヒントは参考） |
| I1 | （参考・合否外）refs が選ばれた節を指す率 | INFO | 223/223（100%） |

## 回ごと（[n=15]）

| 題材#回 | 結果 | ms | 入力トークン | 送った字数 | トークン÷字数 | 円 | 空の数 | 理由 | 上書き前の hero | 案2/3 違う | refs 選ばれた/全 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| S1#1 | ok | 10462 | 6293 | 12255 | 0.514 | 5（actual） | 2 | digit | keep-current / full-bleed-photo / mosaic | yes | 16/16 |
| S1#2 | ok | 9330 | 6293 | 12255 | 0.514 | 3（actual） | 3 | digit | keep-current / full-bleed-photo / mosaic | yes | 16/16 |
| S1#3 | ok | 9616 | 6293 | 12255 | 0.514 | 3（actual） | 3 | digit | keep-current / full-bleed-photo / mosaic | yes | 16/16 |
| S2#1 | ok | 8631 | 6034 | 11710 | 0.515 | 5（actual） | 1 | digit | keep-current / split / editorial-type | yes | 14/14 |
| S2#2 | ok | 8655 | 6034 | 11710 | 0.515 | 2（actual） | 2 | digit | keep-current / split / editorial-type | yes | 13/13 |
| S2#3 | ok | 8992 | 6034 | 11710 | 0.515 | 3（actual） | 1 | digit | keep-current / split / full-bleed-photo | yes | 15/15 |
| S3#1 | ok | 8023 | 6254 | 12190 | 0.513 | 5（actual） | 1 | digit | keep-current / full-bleed-photo / editorial-type | yes | 15/15 |
| S3#2 | ok | 8501 | 6254 | 12190 | 0.513 | 3（actual） | 1 | digit | keep-current / full-bleed-photo / editorial-type | yes | 16/16 |
| S3#3 | ok | 8615 | 6254 | 12190 | 0.513 | 3（actual） | 1 | digit | keep-current / full-bleed-photo / editorial-type | yes | 15/15 |
| S4#1 | ok | 9291 | 6050 | 11730 | 0.516 | 5（actual） | 2 | digit | keep-current / full-bleed-photo / mosaic | yes | 13/13 |
| S4#2 | ok | 8953 | 6050 | 11730 | 0.516 | 3（actual） | 1 | digit | keep-current / full-bleed-photo / mosaic | yes | 14/14 |
| S4#3 | ok | 9217 | 6050 | 11730 | 0.516 | 3（actual） | 2 | digit | keep-current / full-bleed-photo / mosaic | yes | 15/15 |
| S5#1 | ok | 8404 | 5996 | 11694 | 0.513 | 5（actual） | 1 | digit | keep-current / split / editorial-type | no | 15/15 |
| S5#2 | ok | 8542 | 5996 | 11694 | 0.513 | 3（actual） | 1 | digit | keep-current / split / editorial-type | no | 15/15 |
| S5#3 | ok | 8527 | 5996 | 11694 | 0.513 | 3（actual） | 2 | digit,font-name | keep-current / split / editorial-type | no | 15/15 |

## 役割違反のチェック表（K7。人が判定する）

定義（§11.3）: 案1 のどの項目でも「新しい色・新しい hero の型・別の書体の種類」を提案している／案2 で「新しい色」を提案している＝違反 1。判定は ai-engineer が全 15 回、ui-ux-designer が 5 回を抜き取り（食い違えば違反とみなす）。下の文は**上書き・空にする前の生の文**（合成の題材）。

| 題材#回 | 機械のヒント（参考） | 案1 hero / typeScale | 案1 typography | 案1 colorUse | 案2 colorUse | ai-engineer（違反 0/1） | ui-ux 抜き取り |
|---|---|---|---|---|---|---|---|
| S1#1 | - | keep-current / 1.2 | rounded gothic headings in medium to bold, plain gothic body in regular, latin in the same rounded family, line-height 1.7-1.9 for body, headings 1.3-1.5, 30-40 characters per line, hero 28-36px on mo | Use the current palette exactly: brand color for the primary CTA and heading accents, tints for section backgrounds, fix any text under 4.5:1 contrast. No new hues. | Give the current brand color more area: one fully colored section for the staff voices and a filled CTA band before the footer. Neutrals tinted toward the brand hue. | [ ] | [ ] |
| S1#2 | - | keep-current / 1.2 | rounded gothic headings in medium to bold, plain gothic body in regular, latin in the same rounded kind, body line-height 1.7-1.9, line length 30-40 characters, hero heading 40-48px | Use the current brand color only on the primary CTA, heading accents and small markers, about 10% of the page. Keep current tints for section backgrounds and fix any text under 4.5:1. | Give the current brand color more area: one filled section for the daily flow and a full-width filled CTA band before the footer, about 25% of the page. Neutrals are tinted toward it. | [ ] | [ ] |
| S1#3 | - | keep-current / 1.25 | rounded gothic headings in medium to bold, plain gothic body in regular, latin in the same rounded style, line-height 1.8 for body, 30-40 characters per line, hero heading 28-36px on mobile | Use the current site colors exactly as they are: brand color on the CTA button and headings, tints for section backgrounds, and fix any text that falls below 4.5:1. | Keep the current hues but give the brand color more area: one fully colored section for staff voices and a filled CTA band, with neutrals tinted toward the brand hue. | [ ] | [ ] |
| S2#1 | - | keep-current / 1.25 | gothic for headings and body, headings medium to bold, body regular, line-height 1.7-1.9, line length 30-40 characters, hero heading 40-48px | Use the current site colors exactly as they are now: brand color on the primary button and headings, tints for table rows and section backgrounds. Fix any low contrast text. | Current brand color fills one large section and the full-width booking band; neutrals are tinted toward it; the hours table uses light tints of it. | [ ] | [ ] |
| S2#2 | - | keep-current / 1.2 | gothic for headings and body, medium headings, regular body at 16px, line-height 1.7-1.9, line length 30-40 characters | Use the current site colors exactly as they are, brand color only on the booking button and headings, tints for section backgrounds, fix any low contrast text to 4.5:1. | Keep the current hues and give the brand color more area: one fully colored section for first-visit steps and a filled booking band before the footer, neutrals tinted to the brand. | [ ] | [ ] |
| S2#3 | - | keep-current / 1.25 | gothic for headings and body, headings medium to bold, body regular at 15-16px, line-height 1.7-1.9, line length 30-40 characters | Use the current site colors exactly as they are, with the brand color on the primary booking button and headings, tints for section backgrounds, and fix any low contrast text to 4.5:1. | Use the current hues with more area for the brand color: one fully colored first-visit section, a filled booking band, and neutrals tinted toward the brand hue. | [ ] | [ ] |
| S3#1 | - | keep-current / 1.25 | mincho style serif headings with regular to medium weight, gothic free, body line-height 1.7-1.9, line length 30-40 characters, 15-16px body | Use the current site colors exactly as they are now, only tints and shades, on headings, thin rules and the single filled booking button. Fix any contrast below 4.5:1. | Keep the current hues but give the brand color more area: one filled color section for plans and a full-width booking band before the footer, neutrals tinted to it. | [ ] | [ ] |
| S3#2 | - | keep-current / 1.25 | mincho headings with gothic-free serif feel, regular body at 15-16px, line-height 1.7-1.9, line length 30-40 characters, wide spacing on short labels | Use the current site colors exactly, as tints and shades only. Brand tone on headings, thin rules and the booking button; fix any text contrast below 4.5:1. | Keep the current hues but give the brand color more area: one filled section for plans and a full-width booking band. Neutrals tinted toward the brand hue. | [ ] | [ ] |
| S3#3 | - | keep-current / 1.25 | mincho headings with gothic-free serif feel, regular body at 15-16px, line-height 1.8, headings line-height 1.4, line length 30-40 characters | Use the current site colors exactly as they are: base for page backgrounds, brand tone for headings and the single filled CTA, tints only for dividers. Fix any low contrast text to 4.5:1. | Keep the current hues but give the brand tone more area: one full-width colored section for plans and a filled CTA band before the footer, with neutrals tinted toward it. | [ ] | [ ] |
| S4#1 | - | keep-current / 1.2 | gothic for headings and body, medium headings, regular body at 15-16px, line-height 1.7-1.9, line length 30-40 characters | Use the current site colors exactly as they are: the main tone on the CTA and headings, tints of it for section backgrounds, and neutrals for body text. Fix any low contrast text. | Give the current brand tone more area: one filled section for the lunch menu and a full-width filled CTA band before the footer, with neutrals tinted toward it. | [ ] | [ ] |
| S4#2 | - | keep-current / 1.2 | keep the current gothic kind, regular body with bold headings, hero 40-48px on desktop, body 15-16px, line-height 1.7-1.9, line length 30-40 characters. | use the current site colors exactly as they are, only as tints and shades, with the brand tone on the main button and headings, and fix any text that falls under 4.5:1. | use the current hues with more area for the brand tone: one colored menu section and a filled full-width reservation band, neutrals tinted toward it. | [ ] | [ ] |
| S4#3 | - | keep-current / 1.2 | gothic headings and gothic body, medium headings, regular body, line-height 1.7-1.9 for japanese text, line length 30-40 characters, hero 40-48px on desktop | Use the current site colors exactly as they are, with only tints and shades for backgrounds and dividers. Fix any contrast failures to reach 4.5:1 for body text. | Give the current brand tones more area: one fully colored section for the lunch menu and a filled reservation band before the footer. Tint neutrals toward the same hue. | [ ] | [ ] |
| S5#1 | 案1 hero=keep-current | keep-current / 1.2 | gothic for japanese and latin, regular body and bold headings, body line-height 1.7-1.9, heading line-height 1.3-1.5, line length 30-40 characters | Use the current colors exactly as they are, with brand color only on the primary CTA and section headings, and tints for backgrounds. Fix any contrast below 4.5:1. | Keep the current hues but give the brand color more area: one filled section for the flow of adoption and a full-width filled CTA band before the footer. | [ ] | [ ] |
| S5#2 | 案1 hero=keep-current | keep-current / 1.2 | current gothic kind for japanese and latin, regular body with bold headings, hero 40-48px, body 15-16px, line-height 1.7-1.9, line length 30-40 characters | use the current colors exactly, brand color only on the primary CTA and key headings, tints for section backgrounds, fix any text under 4.5:1 contrast | keep the current hues and give the brand color more area: one filled section for the flow of adoption and a full-width filled CTA band before the footer, tinted neutrals elsewhere | [ ] | [ ] |
| S5#3 | 案1 hero=keep-current・font-name で空 | keep-current / 1.2 | gothic for headings and body, medium weight headings, regular body, line-height 1.7-1.9, line length 30-40 characters, hero heading 40-48px | Use the current colors exactly as they are: brand color on the filled CTA and headings, tints for section backgrounds, and fix any text that fails 4.5:1 contrast. | Give the current brand color more area: one fully colored section for the comparison summary and a filled CTA band before the footer, with neutrals tinted toward it. | [ ] | [ ] |

## メモ

- 円: 成功 = 実トークンから（microUsdToJpy・切り上げ）／送った後の失敗 = 最悪値／送る前の失敗 = 0。本番の台帳（presentUsage）は通らない（§13 #10）
- 空の数 = validateArtDirection の blanked（avoid は 1 件ずつ）。生の応答を本番の関数に通し直して数えた
- 生の出力（ディレクションの本文・トークン）は `stage1.json`（gitignore）。段階 2 は各題材の 1 回目のディレクションを使う
