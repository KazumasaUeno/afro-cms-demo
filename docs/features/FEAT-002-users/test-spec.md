---
doc_id: DOC-UTS-FEAT002
doc_type: unit-test-spec
title: ユーザー・権限管理 テスト仕様書（単体・結合）
features: [FEAT-002]
version: 0.1.0
status: draft
owner: qa-engineer
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT002, DOC-DSN-FEAT002]
code: [src/live/pages/LiveUsersPage.tsx, src/live/invite.ts, functions/src/index.ts]
tests: [tests/rules/accounts.test.mjs, tests/functions/provision.test.mjs, tests/rules/projects.test.mjs]
prs: []
superseded_by: null
---
# ユーザー・権限管理 テスト仕様書（FEAT-002）

> 単体テスト仕様（DOC-UTS-FEAT002）と結合テスト仕様（「## 結合」節 ＝ DOC-ITS-FEAT002）を 1 ファイルに置く。既存テストは baseline 前で名前に ID が無い。

## 単体テスト
この機能の単体テスト（画面・invite.ts の関数単位）は現在ない。下の「不足」を参照。

## 結合
Rules エミュレータ（tests/rules）と Functions＋Auth エミュレータ（tests/functions）。

| ファイル:行 | 確かめること | AC |
|---|---|---|
| tests/rules/accounts.test.mjs:261 | admin は開発者（社内・協力会社）・お客様を招待できる | AC-FEAT002-01 |
| tests/rules/accounts.test.mjs:269 | 開発者・お客様は招待できない | AC-FEAT002-01 |
| tests/rules/accounts.test.mjs:266 | admin を招待で作れない | AC-FEAT002-02 |
| tests/rules/accounts.test.mjs:273 | お客様の招待の入力違反は拒否 | AC-FEAT002-03 |
| tests/rules/accounts.test.mjs:278 | 開発者の招待の所属・会社名の違反は拒否 | AC-FEAT002-03 |
| tests/rules/accounts.test.mjs:284 | 文書 ID が小文字でない・形式違いは拒否 | AC-FEAT002-03 |
| tests/rules/accounts.test.mjs:306 | 二重招待は拒否 | AC-FEAT002-03 |
| tests/rules/accounts.test.mjs:294 | provisionedUid は関数だけが書ける | AC-FEAT002-04 |
| tests/rules/accounts.test.mjs:309 | 未使用の招待だけ取り消せる | AC-FEAT002-07 |
| tests/rules/accounts.test.mjs:316 | 招待の削除は誰もできない | AC-FEAT002-10 |
| tests/functions/provision.test.mjs:118 | 有効な管理者: アカウントを作り created | AC-FEAT002-04 |
| tests/functions/provision.test.mjs:135 | 送り直し: resent。uid・パスワードは変わらない | AC-FEAT002-05 |
| tests/functions/provision.test.mjs:195 | 同時 2 回: 1 アカウント・created と resent | AC-FEAT002-05 |
| tests/functions/provision.test.mjs:149 | 招待より前のアカウント: already-exists。何も書かない | AC-FEAT002-06 |
| tests/functions/provision.test.mjs:167 | 別 uid の同じメール: already-exists | AC-FEAT002-06 |
| tests/functions/provision.test.mjs:181 | 印の後にアカウントが無い: 同じ uid で作り直す | AC-FEAT002-05 |
| tests/functions/provision.test.mjs:205 | 作成中に取り消し: アカウントを残さず failed-precondition | AC-FEAT002-07 |
| tests/functions/provision.test.mjs:220 | 取り消しで関数が作った Auth アカウントを消す | AC-FEAT002-07 |
| tests/functions/provision.test.mjs:228 | 受け取り済み・印なしの招待では消さない | AC-FEAT002-07 |
| tests/functions/provision.test.mjs:256 | 未ログイン: unauthenticated | AC-FEAT002-04 |
| tests/functions/provision.test.mjs:263 | 管理者以外: permission-denied | AC-FEAT002-04 |
| tests/functions/provision.test.mjs:285 | 無効・メール不一致・accounts なしの管理者: permission-denied | AC-FEAT002-04 |
| tests/functions/provision.test.mjs:298 | 招待なし・取り消し済み: failed-precondition | AC-FEAT002-04 |
| tests/functions/provision.test.mjs:310 | メールの形・長さが不正: invalid-argument | AC-FEAT002-04 |
| tests/rules/accounts.test.mjs:192 | admin は無効化できる（disabledAt = 今） | AC-FEAT002-08 |
| tests/rules/accounts.test.mjs:197 | 無効化を戻せる・改名できる | AC-FEAT002-08 |
| tests/rules/accounts.test.mjs:208 | 他の admin の無効化・改名は拒否 | AC-FEAT002-08 |
| tests/rules/accounts.test.mjs:213 | 自分の無効化は拒否 | AC-FEAT002-08 |
| tests/rules/accounts.test.mjs:216 | role・email・projectId は誰も変えられない | AC-FEAT002-08 |
| tests/rules/accounts.test.mjs:247 | accounts の削除は誰もできない | AC-FEAT002-10 |
| tests/rules/projects.test.mjs:206 | admin はアサインを変えられる（20 人まで） | AC-FEAT002-09 |
| tests/rules/projects.test.mjs:210 | 21 人・list 以外は拒否 | AC-FEAT002-09 |
| tests/rules/projects.test.mjs:203 | 開発者は memberUids を変えられない | AC-FEAT002-09 |

### 不足しているテスト（未実装）
| 内容 | AC | 種別 |
|---|---|---|
| 未実装: provisionErrorKind がエラーコード 6 種を正しく分ける | AC-FEAT002-11 | 単体 |
| 未実装: setDevProjects が差分の案件だけ更新し、招待中の人では例外 | AC-FEAT002-09 | 単体（Firestore のモックが要る） |
| 未実装: 招待 → メール → 受け取り → ログインの通し | AC-FEAT002-01・05 | E2E |

## 実行結果
2026-12-09 実施（基準コミット `origin/main` 2093672。ローカルの作業ツリーで実行）

| 層 | コマンド | 結果 | 件数 | 備考 |
|---|---|---|---|---|
| 型チェック | `npm run typecheck` | 成功 | — | エラー 0 |
| 単体（unit） | `npm run test:unit`（事前に `npm --prefix functions run build`） | 成功 | 677 件中 677 件合格・失敗 0・skip 0 | スイート全体の結果。この機能の行だけを数えた件数ではない |
| 結合（rules） | `npm run test:rules` | **未実施** | — | Firebase エミュレータが必要。今回は資料作成のため実行していない |
| 結合（functions） | `npm run test:functions` | **未実施** | — | 同上 |

> functions を先にビルドしないと、`tests/unit/presentAfterRoundtrip.test.mjs` などが `functions/lib` 不在で失敗します（初回の実行で確認）。

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
