# PLAN 0.69.0 — ライブ提案 image2html

## 何を・なぜ
ライブ提案のデザイン生成に出口 `image2html` を足す。要望を先頭に置いた画像生成で全体の雰囲気を作り、その画像を HTML 化すると、動き（CSS）・写真（お客様の写真＋AI の写真）を含む品質が出やすい（2026-12-16 会議・プロトタイプ prototypes/present-image2html）。

## 流れ（1 案）
1. 予約 0 → gemini-3-pro-image（9:16・2K。お客様の写真を添付）→ デザイン画像
2. 予約 1 → gemini-4-hydrogen（thinkingLevel low）が画像＋写真を見て HTML
3. `img[data-crop]` をデザイン画像から sharp で切り出し → data:image/webp を `data-i2h-crop` 付きで埋め込む（HTML 予算超過分は placehold.co の枠）
4. sanitizeStitchHtml → afterHtml（動き・印を残す）→ 描画（animation 停止）→ スクリーンショット
画面は img[data-i2h-crop] だけのページも HTML 表示（CSS アニメーションを保つ）。

## フラグ
`PRESENT_DESIGN_PROVIDER=image2html`（stitch 既定 / gemini / image2html）。image2html のデプロイ関門: 法務の行 present-gemini と present-image2html、GEMINI_API_KEY の有効な版。

## 守ること
- 送る画像はデザイン画像とお客様の写真だけ（Before の画像は送らない）
- JS なし。キーはヘッダのみ。ログに本文・画像を出さない。再試行なし
- 指示文が上限超なら予約前に失敗（prompt-oversize）

## ロールバック
`PRESENT_DESIGN_PROVIDER` を stitch / gemini に戻して functions を deploy。データ移行なし。

## 未検証
実費（約 ¥35/案はプロトタイプ値）・Linux（Cloud Functions 第 2 世代）での描画とフォント・エミュレータでの写真の読み出しと呼び出しごとの精算・実ブラウザでの表示。docs/TODO.md 0.69.0。
