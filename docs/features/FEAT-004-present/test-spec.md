---
doc_id: DOC-UTS-FEAT004
doc_type: unit-test-spec
title: 営業プレゼン（ライブ提案）テスト仕様書（単体・結合）
features: [FEAT-004]
version: 0.1.0
status: draft
owner: qa-engineer
approver: null
created: 2026-12-09
updated: 2026-12-09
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
| iPad Safari で PDF が作れる（WebKit の分岐） | PDF が落ちる | 未実装（手動） |
| TTL ポリシーで期限切れの run が消える（本番） | 48 時間後に消える | 未実装（運用確認） |

## 実行結果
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

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-300 | IMPORTANT | 費用表示を出すか（「費用表示が出る」テストの期待結果が決まらない） | 正は DOC-REQ-FEAT004 の Q-300 | watchMonthUsage の利用 0 件 |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
