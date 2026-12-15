---
doc_id: DOC-UTS-FEAT004
doc_type: unit-test-spec
title: 営業プレゼン（ライブ提案）テスト仕様書（単体・結合）
features: [FEAT-004]
version: 0.2.0
status: draft
owner: qa-engineer
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-REQ-FEAT004, DOC-DSN-FEAT004]
code: [src/features/present/**, functions/src/present/**]
tests: [tests/functions/present-*.test.mjs, tests/rules/present*.test.mjs, tests/unit/present*.test.mjs]
prs: []
superseded_by: null
---
# 営業プレゼン（ライブ提案）テスト仕様書

> この 1 ファイルに単体（DOC-UTS-FEAT004）と結合（「## 結合」節 = DOC-ITS-FEAT004）を置く。既存テストは ID を持たない（baseline 前）。対応は AC とファイル:行で示す（テスト番号は振らない）。
> 実行: 単体 `npm run test:unit`、Functions（エミュレータ）`npm run test:functions`、Rules `npm run test:rules`（package.json）。

## 単体テスト
| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT004-02 | 段の遷移（reducer）Intro→URL→Hearing→Generating→BeforeAfter | tests/unit/presentLiveUi.test.mjs:20 | 既存 |
| AC-FEAT004-04 | 上限のエラーで capped を残す・URL エラーは URL の段 | tests/unit/presentLiveUi.test.mjs:54 | 既存 |
| AC-FEAT004-06 | mode off の表示（feature-disabled の文言、スライドはそのまま） | tests/unit/presentLiveUi.test.mjs:97 | 既存 |
| AC-FEAT004-03 | 部分成功で「残りを作り直す」、全部失敗で allFailed | tests/unit/presentLiveUi.test.mjs:200 | 既存 |
| AC-FEAT004-09 | 止まった段を「もう一度」の対象にする | tests/unit/presentLiveUi.test.mjs:118 | 既存 |
| AC-FEAT004-14 | iframe の sandbox・CSP meta の位置 | tests/unit/presentLiveUi.test.mjs:216 / :234 | 既存 |
| AC-FEAT004-11 | PDF は案 1→3 の After だけ・作れなかった案は飛ばす | tests/unit/presentPdf.test.mjs:49 / :55 | 既存 |
| AC-FEAT004-14 | PDF 描画で script を動かさない・外部へ読みに行かない | tests/unit/presentPdf.test.mjs:194 | 既存 |
| AC-FEAT004-08 | answers-locked の文言と見本の通信口の動き | tests/unit/presentAnswersLocked.test.mjs:13 / :25 | 既存 |
| AC-FEAT004-12 | 「URLなしで進める」が無い・URL は必ず検査 | tests/unit/presentSlides.test.mjs:51 | 既存 |
| AC-FEAT004-04 | 予約: run ¥1,000 ちょうどは通し超えたら cap-run／月 ¥10,000／Stitch 300 | tests/functions/present-cost.test.mjs:124 / :135 / :146 | 既存 |
| AC-FEAT004-04 | 同時予約で上限を超えない | tests/functions/present-cost.test.mjs:207 / :218 | 既存 |
| AC-FEAT004-15 | デプロイの関門（mode・TTL・Secret・法務の行） | tests/rules/present-guard.test.mjs:45〜:200 | 既存 |
| AC-FEAT004-16 | 改善ポイント: リニューアルの案1/2/3（案1 は構成を変えたと書かない・色） | tests/unit/presentLiveUi.test.mjs:395 | 追加（2026-12-10） |
| AC-FEAT004-16 | 改善ポイント: 材料が無い項目は出さない・色の分岐 | tests/unit/presentLiveUi.test.mjs:412 | 追加（2026-12-10） |
| AC-FEAT004-16 | 改善ポイント: 新設の文言と見出し | tests/unit/presentLiveUi.test.mjs:426 | 追加（2026-12-10） |
| AC-FEAT004-16 | 改善ポイント: 画面への配線・PDF の入力は変えない | tests/unit/presentLiveUi.test.mjs:437 | 追加（2026-12-10） |
| AC-FEAT004-17 | 「狙い」: r1 × r2 から 1 行・その他は出さない | tests/unit/presentLiveUi.test.mjs:444 | 追加（2026-12-10） |
| AC-FEAT004-18 | F4: cleanDirection は先頭の「案N」ラベルだけを取る | tests/unit/presentLiveBeforeAfter060.test.mjs:250 | 追加（2026-12-10） |
| AC-FEAT004-18 | F4: 画面も PDF も正規化済みの説明を使う | tests/unit/presentLiveBeforeAfter060.test.mjs:265 | 追加（2026-12-10） |
| AC-FEAT004-19 | ④ の主ボタンは「スライドに戻る」（次へは無い）・作成中以外いつでも押せる | tests/unit/presentLiveBeforeAfter060.test.mjs:104 / :167 | 変更（2026-12-10） |
| AC-FEAT004-19 | slide キーの並びがスライドと一致・キーの解釈と戻り先 | tests/unit/presentSlideLink.test.mjs:11 / :22 | 追加（2026-12-09） |
| AC-FEAT004-20 | 紹介動画: 開く・閉じる・できた・エラーの判定／2 回で止める・自動再生／ファイルと配線／作成前の run でだけ開く | tests/unit/presentSlideLink.test.mjs:36 / :50 / :61 / :71 | 追加（2026-12-09） |

## 結合
（本節が DOC-ITS-FEAT004。Functions はエミュレータ、Rules は Rules エミュレータで実行）

| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT004-01,02 | mock e2e: start→hearing→brief→3 案 ready・費用 0 | tests/functions/present-flow.test.mjs:67 | 既存 |
| AC-FEAT004-01 | 同じ requestId は同じ run・回数 1 | tests/functions/present-flow.test.mjs:148 | 既存 |
| AC-FEAT004-06 | 非管理者・他の管理者は拒否、mode off は feature-disabled | tests/functions/present-flow.test.mjs:157 | 既存 |
| AC-FEAT004-08 | 案ができた後の違う回答は answers-locked | tests/functions/present-flow.test.mjs:90 | 既存 |
| AC-FEAT004-03 | 一部失敗 → ready、作り直しは失敗した案だけ | tests/functions/present-flow.test.mjs:225 | 既存 |
| AC-FEAT004-04 | run の上限で AI を呼ばずに cap-run | tests/functions/present-flow.test.mjs:238 | 既存 |
| AC-FEAT004-10 | 生成中の削除: 最悪値で計上・worker の書き込みは捨てる | tests/functions/present-flow.test.mjs:251 | 既存 |
| AC-FEAT004-09 | lease 切れ → failed（lease-expired）・brief を作り直せる | tests/functions/present-flow.test.mjs:271 / :319 | 既存 |
| AC-FEAT004-05 | 回数制限はサイト取得の前に数える | tests/functions/present-flow.test.mjs:287 | 既存 |
| AC-FEAT004-13 | 新設: 一部読めれば進む・全滅は refs-unreachable・入力不正は bad-request | tests/functions/present-new-site-flow.test.mjs:79 / :112 / :127 | 既存 |
| AC-FEAT004-07 | Rules: 作成者だけ読める・他の管理者・非管理者・未ログインは拒否・誰も書けない | tests/rules/present.test.mjs:32〜:105 | 既存 |
| AC-FEAT004-12 | サイト取得の失敗の種別（非公開アドレス・大きさ・転送 等） | tests/functions/present-site.test.mjs（57 件） | 既存 |

## 不足（未実装の計画ケース）
| 内容 | 期待結果 | 状態 |
|---|---|---|
| 実 AI（mode on）で 3 案が作れる（本番相当） | 1 案以上 ready | 未実装（手動・費用あり） |
| 費用表示（今回・今月の円）が出る | Q-300 の決定しだい | 未実装 [OPEN Q-300] |
| 削除後に presentParts・presentBlobs・presentReservations が残らない（子の全件） | 0 件 | 未実装 [INFERENCE: present-flow.test.mjs:251 は予約と worker を見るが子の全件は未確認] |
| 背の低い画面（1366x768 など）でスライドが下で切れない（F6） | 全スライドが画面内に収まる | 未実装（自動テストなし。手動・画面確認） |
| 紹介動画が iOS Safari で消音で自動再生に切り替わる | 再生が始まる、または再生ボタンで始められる | 未実装（手動） |
| iPad Safari で PDF が作れる（WebKit の分岐） | PDF が落ちる | 未実装（手動） |
| TTL ポリシーで期限切れの run が消える（本番） | 時間を入れた設定のときだけ。`none`（期限なし）では消えず expireAt も書かない（tests/functions/present-keep-runs.test.mjs） | 運用確認（本番は 2026-12-15 から none） |

## 実行結果
下の 2026-12-09 の表は基準コミット 2093672 での記録（参考）。2026-12-10 版（88ae9d1）の結果は最後の表。

2026-12-09 実施（基準コミット `origin/main` 2093672。ローカルの作業ツリーで実行）

| 層 | コマンド | 結果 | 件数 | 備考 |
|---|---|---|---|---|
| 型チェック | `npm run typecheck` | 成功 | — | エラー 0 |
| 単体（unit） | `npm run test:unit`（事前に `npm --prefix functions run build`） | 成功 | 677 件中 677 件合格・失敗 0・skip 0 | スイート全体の結果。この機能の行だけを数えた件数ではない |
| 結合（rules） | `npm run test:rules` | **未実施** | — | Firebase エミュレータが必要。今回は資料作成のため実行していない |
| 結合（functions） | `npm run test:functions` | **未実施** | — | 同上 |

> functions を先にビルドしないと、`tests/unit/presentAfterRoundtrip.test.mjs` などが `functions/lib` 不在で失敗します（初回の実行で確認）。

| 層 | 結果 | 実施日 | 環境 | 件数（合格 / 失敗 / skip） | 備考 |
|---|---|---|---|---|---|
| 型チェック | 成功 | 2026-12-10 | ローカル（docs/formal-docs-a 09742db ＝ origin/main 88ae9d1 を取り込み） | — | `npm run typecheck` エラー 0 |
| 単体（unit） | 成功 | 2026-12-10 | ローカル（docs/formal-docs-a 09742db ＝ origin/main 88ae9d1 を取り込み） | 1243 / 0 / 0 | `npm run test:unit`（事前に functions を build）。スイート全体の件数で、この機能の行だけを数えた件数ではない |
| 結合（rules・functions） | 未実施 | — | — | — | エミュレータ（firebase-tools）が JDK 21 以上を要求し、この PC は JDK 17 のため起動できない |

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-300 | IMPORTANT | 費用表示を出すか（「費用表示が出る」テストの期待結果が決まらない） | 正は DOC-REQ-FEAT004 の Q-300 | watchMonthUsage の利用 0 件 |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
| 2026-12-10 | 0.2.0 | 単体に改善ポイント・狙い・F4・スライドへ戻る・紹介動画のテストを追加、不足に F6・iOS 動画を追加 | 2093672 以降の変更を反映 | | |
