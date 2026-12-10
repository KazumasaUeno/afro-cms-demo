---
doc_id: DOC-UTS-FEAT001
doc_type: unit-test-spec
title: 認証・ログイン テスト仕様書（単体・結合）
features: [FEAT-001]
version: 0.1.0
status: draft
owner: qa-engineer
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT001, DOC-DSN-FEAT001]
code: [src/live/auth.tsx, src/live/session.ts, src/live/pages/LiveLoginPage.tsx]
tests: [tests/rules/accounts.test.mjs, tests/rules/projects.test.mjs, tests/unit/liveNav.test.mjs, tests/unit/pendingWrites.test.mjs]
prs: []
superseded_by: null
---
# 認証・ログイン テスト仕様書（FEAT-001）

> この 1 ファイルに単体テスト仕様（DOC-UTS-FEAT001）と結合テスト仕様（「## 結合」節 ＝ DOC-ITS-FEAT001）を置く。
> 既存のテストは baseline 前のため、テスト名に TEST-ID は入っていない。対応は AC とファイル:行で示す（テスト番号は振らない）。

## 単体テスト
| ファイル:行 | 確かめること | AC |
|---|---|---|
| tests/unit/liveNav.test.mjs:62 | 役割ごとの最初の画面（ROLE_HOME）がメニューの先頭と同じ | AC-FEAT001-01 |
| tests/unit/pendingWrites.test.mjs:6 | ログアウト前の保存: 成功で saved | AC-FEAT001-10 |
| tests/unit/pendingWrites.test.mjs:10 | 保存が false なら failed（ログアウトさせない） | AC-FEAT001-10 |
| tests/unit/pendingWrites.test.mjs:18 | 終わらない保存は timeout | AC-FEAT001-10 |
| tests/unit/pendingWrites.test.mjs:32 | 強制ログアウト時に予約を止め、呼び出し元へ失敗を返す | AC-FEAT001-06 |

## 結合
Rules エミュレータでの結合テスト（DOC-ITS-FEAT001 はこの節）。

| ファイル:行 | 確かめること | AC |
|---|---|---|
| tests/rules/accounts.test.mjs:59 | 未ログイン・メール未確認は accounts を読めない | AC-FEAT001-03 |
| tests/rules/accounts.test.mjs:64 | accounts の無いログインは他人を読めない | AC-FEAT001-03 |
| tests/rules/accounts.test.mjs:89 | 招待どおりの写しで受け取れる | AC-FEAT001-04 |
| tests/rules/accounts.test.mjs:116 | 他人のメールの招待は受け取れない | AC-FEAT001-04 |
| tests/rules/accounts.test.mjs:121 | revoked の招待は受け取れない | AC-FEAT001-04 |
| tests/rules/accounts.test.mjs:125 | 二重受け取りは拒否 | AC-FEAT001-04 |
| tests/rules/accounts.test.mjs:139 | provisionedUid の無い招待は受け取れない | AC-FEAT001-04 |
| tests/rules/accounts.test.mjs:143 | provisionedUid が他人の uid なら受け取れない | AC-FEAT001-04 |
| tests/rules/accounts.test.mjs:157 | 片側だけ（招待だけ・accounts だけ）の書き込みは拒否 | AC-FEAT001-04 |
| tests/rules/accounts.test.mjs:168 | 大文字混在の token.email は拒否（安全側） | AC-FEAT001-04 |
| tests/rules/projects.test.mjs:28 | 未ログイン・未確認・招待未受け取りは案件を get できない | AC-FEAT001-03 |
| tests/rules/projects.test.mjs:33 | accounts.email と違う token.email では get できない | AC-FEAT001-05 |
| tests/rules/accounts.test.mjs:252 | 無効化されたユーザーは全権限を失う | AC-FEAT001-06 |

### 不足しているテスト（未実装）
| 内容 | AC | 種別 |
|---|---|---|
| 未実装: authErrorMessage が誤パスワード・未登録・形式違いで同じ文を返す | AC-FEAT001-02 | 単体 |
| 未実装: resetPassword が auth/user-not-found を成功として返す | AC-FEAT001-07 | 単体 |
| 未実装: safeNext が `https://…`・`//x`・`\`・`/login` を拒否し、`/projects?x=1` は通す（関数は export されていないので切り出しが要る） | AC-FEAT001-08 | 単体 |
| 未実装: RoleRoute が役割外の URL を ROLE_HOME へ移す | AC-FEAT001-09 | 結合（画面） |
| 未実装: 有効なアカウントでログイン → 役割の最初の画面（Auth エミュレータ） | AC-FEAT001-01 | E2E |
| 未実装: ログイン中に無効化 → 画面がログアウトし理由を出す | AC-FEAT001-06 | E2E |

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
