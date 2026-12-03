# present-after-images（スパイク D・2026-12-03）

## 何を検証するデモか
After（Stitch 案）の画像を、今のページ（Before で取り込んだ data: 画像）のロゴ・キャラ・写真に差し替えて見せられるか。12-07 までに間に合う経路はどれか。

## 検証設計
| 仮説 | 指標 | 合否基準 [TARGET] | 本数 | 比較条件 | バイアス対策 |
|---|---|---|---|---|---|
| スクリプト無しでも Stitch の見た目を再現でき、画像だけ差し替えられる | スクショの目視（レイアウト崩れ・画像の当てはまり） | 4 案中 4 案で A（元）と E（差し替え＋静的 CSS）のレイアウトが一致 | Stitch 保存済み 4 案 × Before 1 ページ | 変えるのは描画方法だけ（B/C/D/E/F） | 内部確認のみ（盲検なし）。**傾向まで** |

## 起動方法
```
npm install            # tailwindcss 3.4.19 + postcss（このフォルダだけ。約 14 MB）
node render.mjs <before.html> <stitch-out-dir> <run/rX-vY.html ...>
bash shoot.sh 3000     # ローカルの Chrome（インストール済み）で out/*/*.png
```
- 変種: A 元 / B 差し替え＋Tailwind CDN / C 全 script 削除 / D CDN のみ（tailwind.config 削除＝本番 sanitizeStitchHtml 相当）/ E 全 script 削除＋サーバーで作った静的 CSS / F = E ＋ 外部通信を止める CSP
- 規則（swap.mjs）: ロゴ→ヘッダーのロゴ枠（無ければヘッダー先頭へ挿入）、Profile アバター→非表示、写真枠（img と inline の background-image・文書順）→写真を面積の大きい順、写真が尽きたらキャラを 1 回（contain）、その後は写真を使い回す
- tailwind.config は eval しない（小さな字句解析で JSON 化）

## 既知の制限・手抜き
- 正規表現で HTML を扱う（本番は sanitize.ts の mapBeforeImages 系に寄せる）
- Material Symbols / Google Fonts は外部。F（外部遮断）ではアイコンが英単語（arrow_forward 等）で出る
- 非表示のアバターの src に Stitch の外部 URL が残る（本番では消す）
- Stitch のサンプルはパン屋のダミー案（アイグランの案ではない）

## out/ はコミットしない（今のページ＝顧客の画像を含む）
