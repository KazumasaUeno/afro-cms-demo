---
doc_id: DOC-UTS-FEAT008
doc_type: unit-test-spec
title: デザイン テスト仕様書（単体・結合）
features: [FEAT-008]
version: 0.1.0
status: draft
owner: qa-engineer
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT008, DOC-DSN-FEAT008]
code: [functions/src/design/**, functions/src/ai/design*.ts, src/live/design.ts, src/live/portalDesign.ts, firestore.rules#design]
tests: [tests/functions/design-save.test.mjs, tests/functions/design-submit.test.mjs, tests/functions/design-transition.test.mjs, tests/functions/ai-design-request.test.mjs, tests/functions/ai-design-worker.test.mjs, tests/rules/design.test.mjs, tests/unit/liveDesign.test.mjs, tests/unit/livePortalDesign.test.mjs]
prs: []
superseded_by: null
---
# デザイン テスト仕様書（FEAT-008）

> 既存テストを AC に対応づけたもの（既存テスト名に TEST ID は無い）。「## 結合」は結合テスト仕様書 **DOC-ITS-FEAT008** を兼ねる。

## 単体テスト

| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT008-14 | デザインの区間・design.ts に Firestore の書き込みが 0 件（すべて callable） | tests/unit/liveDesign.test.mjs:61 | 実装済み |
| AC-FEAT008-13 | お客様は版だけ購読（回答・作業中・AI 下書きを購読しない） | tests/unit/liveDesign.test.mjs:46 | 実装済み |
| AC-FEAT008-09 | 承認は表示した revision/contentHash/variant で送る | tests/unit/liveDesign.test.mjs:96 | 実装済み |
| AC-FEAT008-10 | サイトマップの再計画で承認・依頼を止める | tests/unit/liveDesign.test.mjs:118 | 実装済み |
| AC-FEAT008-09 | ポータル: 1 案を選んでから承認・選ばないと押せない | tests/unit/livePortalDesign.test.mjs:152, :174 | 実装済み |
| AC-FEAT008-19 | プレビュー: 他案件・不正 ID・権限なし・版なしは同じ「見つからない」 | tests/unit/livePortalDesign.test.mjs:253 | 実装済み |
| AC-FEAT008-19 | 版の文字列が HTML 要素にならない | tests/unit/livePortalDesign.test.mjs:233 | 実装済み |
| AC-FEAT008-11 | 代理の理由の事前検査（cleanProxyNote） | tests/unit/liveDesign.test.mjs:242 | 実装済み |

## 結合

DOC-ITS-FEAT008 を兼ねる（callable のハンドラ＋エミュレータ、Rules）。

| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT008-01 | 保存の認可の表（拒否・許可）・お客様は保存不可 | tests/functions/design-save.test.mjs:29, :41 | 実装済み |
| AC-FEAT008-01 | requested/approved では保存不可・none/draft は可 | tests/functions/design-save.test.mjs:63 | 実装済み |
| AC-FEAT008-02 | 2 タブの後の保存は aborted | tests/functions/design-save.test.mjs:93 | 実装済み |
| AC-FEAT008-03 | 回答の不正（121/601 字・空・C0・U+202E・未知の質問） | tests/functions/design-save.test.mjs:164 | 実装済み |
| AC-FEAT008-04 | 要件定義書・サイトマップ未承認・AI 実行中・必須未回答 | tests/functions/design-submit.test.mjs:131, :142, :156, :163 | 実装済み |
| AC-FEAT008-05 | 版 r1＋記録＋要約 requested・ハッシュ一致 | tests/functions/design-submit.test.mjs:48, :75 | 実装済み |
| AC-FEAT008-06 | 本文・色・ページを入力で受けない | tests/functions/design-submit.test.mjs:98 | 実装済み |
| AC-FEAT008-07 | copy ai が古い → ai-copy-stale | tests/functions/design-submit.test.mjs:209 | 実装済み |
| AC-FEAT008-08 | 同じ依頼の 2 回目・別の人／別の copy は state | tests/functions/design-submit.test.mjs:245, :260 | 実装済み |
| AC-FEAT008-18 | 版 51 は拒否 | tests/functions/design-submit.test.mjs:189 | 実装済み |
| AC-FEAT008-09 | お客様の承認で selected＝variant・出していない案は拒否 | tests/functions/design-transition.test.mjs:72, :344 | 実装済み |
| AC-FEAT008-10 | サイトマップ draft・版違いは拒否・古いハッシュは conflict | tests/functions/design-transition.test.mjs:314, :326 | 実装済み |
| AC-FEAT008-11 | 代理はサーバーが proxy/side/actorRole を決める・開発者/お客様の代理は拒否・理由の不正 | tests/functions/design-transition.test.mjs:91, :205, :256 | 実装済み |
| AC-FEAT008-12 | 状態ごとの可否（withdraw/approve は requested・reopen は approved） | tests/functions/design-transition.test.mjs:107, :118, :288 | 実装済み |
| AC-FEAT008-12 | 取り下げと承認の同時 → 片方だけ | tests/functions/design-transition.test.mjs:418 | 実装済み |
| AC-FEAT008-13 | お客様は依頼中・承認済みの版だけ get・取り下げた版と一覧は拒否 | tests/rules/design.test.mjs:210, :234, :252 | 実装済み |
| AC-FEAT008-14 | クライアントの書き込みは全役割で拒否 | tests/rules/design.test.mjs:258, :397, :417 | 実装済み |
| AC-FEAT008-15 | フラグ off → ai-disabled・作業中の文言の確認 | tests/functions/ai-design-request.test.mjs:86, :190 | 実装済み |
| AC-FEAT008-16 | 回答が依頼後に変わった → kept | tests/functions/ai-design-worker.test.mjs:315 | 実装済み |
| AC-FEAT008-17 | 同じタスクの 2 回目の配達・同時 2 回 → AI 1 回 | tests/functions/ai-design-worker.test.mjs:256, :274 | 実装済み |
| AC-FEAT008-20 | ログ・details に入力の文字列が無い | tests/functions/design-save.test.mjs:187 / design-submit.test.mjs:309 / design-transition.test.mjs:273 | 実装済み |

### 足りないテスト（計画。未実装）

| AC | 内容 | 状態 |
|---|---|---|
| AC-FEAT008-09 | 実ブラウザで 3 案 × 3 端末のプレビュー表示（見た目の回帰） | 未実装 |
| AC-FEAT008-05 | 依頼 → お客様承認 → サイトマップ再計画 → 承認停止の通し（E2E） | 未実装（Release Gate 扱い） |
| AC-FEAT008-16 | 実 API での AI 文言の質の評価（いまはモックだけ） | 未実装（AI が off のため保留） |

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
| | 未実行 | | | | |
