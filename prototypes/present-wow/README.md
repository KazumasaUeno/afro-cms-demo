# present-wow — After の「演出パック」（PROTOTYPE）

## 何を検証するデモか
ライブプレゼンの After（Stitch の HTML ＋ 今のサイトの画像）を、**デザインエンジンは Stitch のまま**、コードが持つ表示層（CSS と飾りの枠）だけで「感動する」ものにできるか。
12-04 のお客様の指摘への答え:
「画像をぺたぺた貼っただけ」「マスコットの画像も使ってほしい」「3 案とも見た目も動きも似ていて面白くない」「After は感動するくらい面白く」。

本番コードは変えない。`functions/lib`（build 済み）と `src/features/present/live/*.ts` を**読み込んで呼ぶだけ**。

## 検証設計（着手前に書いたもの）
| 仮説 | 指標 | 合否基準 | 本数 / 人数 | 比較条件（1 変数） | バイアス対策 |
|---|---|---|---|---|---|
| 案ごとに別の演出パック（CSS）とコードが置くマスコットの枠を足せば、Stitch のレイアウトが似ていても 3 案は別物に見え、0.59.0 より「面白い」と感じる | (1) 3 案を並べて「違いが言える」か (2) 0.59.0 と並べてどちらが良いか (3) マスコットが 3 案すべてで見えるか | (1)(2) 社内 3 人中 3 人が wow を選ぶ [TARGET]。(3) 3/3 | 同じ Stitch の出力 1 組（3 案）× 社内 3 人 [TARGET] | Stitch の HTML・画像・Before は同じ。変えるのは表示層だけ（base = 本番 0.59.0 の動き / wow = 演出パック） | 評価者は作った本人以外。index.html の上下（wow / base）を伏せて順序を入れ替えて見せる |
| 安全の条件を守ったまま作れる | afterCss を通した後の一致・unsafeAfterHtml・2 s 後に見えない中身の数・prefers-reduced-motion | すべて合格（不一致 0・unsafe false・見えない中身 0・動きを止めても中身が見える） | 3 案 | — | 機械の検査 |

**測れないもの**: お客様本人の反応（12-07/08 の発表前に社内で見るだけ）。Stitch の出力が別の構成（section が無い・grid が無い）のときの見え方は、この 1 組では n=1。

## 起動方法（顧客のデータは出力ディレクトリだけ。リポジトリに置かない）
```
# 0) functions/lib を build（cd functions && npm run build）
# 1) サーバー側（本物の buildAfterHtml・afterCss を通す）
node prototypes/present-wow/build.cjs <worktree> <before.html> <Stitch の r0-v0..2.html のディレクトリ> <出力（リポジトリの外）>
# 2) 画面側（本物の afterSrcDoc・frameSrcDoc）→ 単体の HTML（sandbox="" の iframe ＋ srcdoc）と index.html
node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs prototypes/present-wow/swap.mjs <worktree> <出力>
# 3) 127.0.0.1 で配って Playwright で撮る（playwright はリポジトリの依存に無い。既存の場所を渡す）
PLAYWRIGHT_DIR=<…/node_modules/playwright> node prototypes/present-wow/shoot.cjs <出力>
```
出力: `wow-v1..3.html`（演出パック）/ `base-v1..3.html`（本番 0.59.0 と同じ）/ `index.html`（3 案を並べる。上 wow・下 base）/ `shots/*.png`。

## 触ってほしいポイント（タスク形式）
1. index.html を開き、上段の 3 案の違いを一言ずつ言ってください
2. 上段と下段のどちらを発表で見せたいか選んでください（理由も）
3. 各案を単体で開き、下までスクロールしてください。読みにくい・邪魔だと感じた所を教えてください

## 演出パック（packs.cjs）
| 案 | 形（動きを止めても残る） | 動き（prefers-reduced-motion: no-preference の中だけ） |
|---|---|---|
| 案1 上品・面影 | 写真はアーチと角丸の額縁＋細い線、カードの段差、見出しの下に短い線、マスコットは hero の右下に小さく | 見出しを行ごとに下から出す（clip-path）、hero の写真のゆっくりしたズーム（Ken Burns）、マスコットはゆっくり呼吸、スクロールで写真が落ち着く（scale） |
| 案2 ポップ・親しみ | 写真は不定形の丸＋色のずれた影、背景にやわらかい丸、見出しに波線、ボタンは丸く影 | マスコットが跳ねて登場→ふわふわ、見出しのそばでマスコットがのぞいて揺れる、2 枚目のイラストが背景を飛ぶ、カードがばねのように順に出る、丸の形がゆっくり変わる |
| 案3 ダイナミック | 大きな文字、見出しに大きな番号（01, 02…）、hero の斜めの色の面、写真はポラロイド（白い余白・交互に傾く）、2 本の交差するキーワード帯、偶数の section は色の面 | 色の面と写真が右から入る、マスコットが右から入って跳ねる、帯が左右に流れる、イラストが帯の上を飛ぶ、スクロールでカードが左右から入る（translate / rotate だけ） |

守ること: url( ・@import ・バックスラッシュを使わない。透明は @keyframes の from だけ（fill backwards・遅れは最大 0.9 s）。スクロール連動（animation-timeline: view()）は translate / scale / rotate だけ（対応しないブラウザでは最終の位置＝見える）。色は Stitch の tailwind.config（parseTailwindConfig 済み）の #hex だけ。

## マスコットの仕組み（Stitch の枠に頼らない）
1. マスコット = run.beforeImages のうち role が illustration で面積がいちばん大きいもの。2 番目のイラストは飾り（飛ぶ）
2. Stitch の写真枠にイラストが入っていたら写真へ付け替える（object-fit:cover で切らない）
3. コードが `<img data-pimg="マスコットの ID" src="data:," alt="" aria-hidden="true" class="pw-mascot …">` を案ごとの位置に置く
4. 画面の afterSrcDoc は data-pimg の ID で Before の data URL に差し替える（写真と同じ経路。ID を指定しているので写真にはならない）
5. 1 枚あたり photoUses=2 回まで（本番の上限のまま。超える枠は灰色になる）

## 実装した範囲 / していない範囲
| 項目 | 状態 |
|---|---|
| 本番の buildAfterHtml / afterCss / unsafeAfterHtml / afterSrcDoc / frameSrcDoc を通す | した（読み込んで呼ぶだけ） |
| 演出パックを afterCss に通して変わらないこと | した（build-report.json の afterCssIdentical） |
| 本番の afterHtml.ts・task.ts・photoPicker への組み込み | していない（下の「昇格時に変えるもの」） |
| alt を見たマスコットの判定 | していない（beforeImages に alt が無い。面積で代用） |
| PDF（静止画）での見え方 | していない（motion none の静止状態は形だけ残る） |

## 既知の制限・手抜き箇所
- セレクタは Stitch の構造（main > section、.grid > カード、img の親）に依存する。section が無い出力では hero・帯・のぞき見が付かない（形だけ失われ、壊れはしない）
- `.grid > *` のばねは検索フォームの grid にも当たる
- srcdoc が大きい（1〜1.4 MB）ため、読み込み中に最初の動きが進む。発表の PC での見え方は未計測
- マスコット画像にキャラクター名の文字が入っていることがある。画像は切らない（contain）

## 検証結果
（作業メモ: 12-04 社内のみ。お客様の評価は未実施）

## ステータス / 次のアクション / 期限 / 担当
検証中。次: 社内で index.html を見て採否（12-05、lead / ユーザー）→ 採用なら本番へ組み込む（12-07 の発表まで）。

## 追記 12-04: 案3 の性格（personality.cjs）
お客様の指摘「案3 はサイトに合ったイメージで自由に変えてほしい」を受けて、案3 を「ダイナミック」に固定せず、決まった列挙から 1 つ選ぶ形にした: dynamic / storybook / natural / luxe。luxe のパックは未作成で、試作では natural を使う。
- 選び方: brief.personality を優先する（BRF が列挙で返す）。無い・不正なら impressions（重み 2）と audience・goal・summary（重み 1）の語で点数をつける。同点は natural > storybook > luxe > dynamic の順、0 点なら natural。例は `node personality.cjs` で確かめられる
- Stitch の案3 には MOOD_EN の 1 行を足す
- storybook: 色を交互にした紙＋上の辺がスカラップの section、手描き風の点線と揺れた角のカード、マスキングテープ、白い縁の写真を少し傾けて貼る、クレヨン風の蛍光ペン、紙ふぶき（サイトの色の丸）、飛び出す絵本風の出現、写真のページめくり、マスコットの手ふり、もう 1 体のマスコットが歩く、イラストが空を飛ぶ
- natural: 有機的な形の面と細い輪、葉の形とカプセル形の写真、上が丸い丘の section、ぼかしてから浮かび上がる出現、漂う葉、マスコットがゆれる、スクロールで写真とカードが上がる
- 案3 は `PERSONAS=dynamic,storybook,natural` の分だけ `wow-v3-<persona>.html` を作る。index.html の 2 段目で比べられる
