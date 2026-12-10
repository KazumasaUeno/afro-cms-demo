---
doc_id: DOC-UTS-FEAT007
doc_type: unit-test-spec
title: サイトマップ テスト仕様書（単体・結合）
features: [FEAT-007]
version: 0.1.0
status: draft
owner: qa-engineer
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT007, DOC-DSN-FEAT007]
code: [functions/src/sitemap/**, functions/src/ai/sitemap*.ts, src/live/sitemap.ts, src/live/portalSitemap.ts, firestore.rules#sitemap]
tests: [tests/functions/sitemap-edits.test.mjs, tests/functions/sitemap-submit.test.mjs, tests/functions/ai-sitemap-request.test.mjs, tests/functions/ai-sitemap-worker.test.mjs, tests/functions/ai-sitemap-quota.test.mjs, tests/rules/sitemap.test.mjs, tests/unit/liveSitemap.test.mjs, tests/unit/livePortalSitemap.test.mjs]
prs: []
superseded_by: null
---
# サイトマップ テスト仕様書（FEAT-007）

> 既存テストを AC に対応づけたもの。既存テストの名前には TEST ID が無い（baseline より前）。下の TEST ID は本書での呼び名。
> 「## 結合」の節は結合テスト仕様書 **DOC-ITS-FEAT007** を兼ねる（Functions・Rules をエミュレータで動かすテスト）。

## 単体テスト

純関数・画面の値の組み立て（`tests/unit/**`、Firebase なし）。

| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT007-20 | 編集できるのは下書きだけ（依頼中・承認済み・アーカイブ・AI 実行中・お客様は不可） | tests/unit/liveSitemap.test.mjs:85 | 実装済み |
| AC-FEAT007-06 | 依頼できない理由（スケジュール未承認・不正件数・トップ＋1） | tests/unit/liveSitemap.test.mjs:93 | 実装済み |
| AC-FEAT007-10 | 表示した版と違えば承認を送らない・記録は表示した revision/contentHash から | tests/unit/liveSitemap.test.mjs:69 | 実装済み |
| AC-FEAT007-09 | お客様が読む版（依頼中・承認済み → revision、下書き → 前回承認版） | tests/unit/liveSitemap.test.mjs:57 | 実装済み |
| AC-FEAT007-02 | 保存のまとめ: 競合で SitemapConflictError・基準を戻す | tests/unit/liveSitemap.test.mjs:220 | 実装済み |
| AC-FEAT007-19 | callable の失敗の文言に details の文字列を入れない | tests/unit/liveSitemap.test.mjs:101 | 実装済み |
| AC-FEAT007-10 | ポータル: 承認の対象は表示した版。アーカイブ・ハッシュなしは押せない | tests/unit/livePortalSitemap.test.mjs:69 | 実装済み |
| AC-FEAT007-10 | ポータル: 確認の間に版が変わったら送らない | tests/unit/livePortalSitemap.test.mjs:77 | 実装済み |
| AC-FEAT007-19 | ページ名・理由・コメントが HTML 要素にならない | tests/unit/livePortalSitemap.test.mjs:121 | 実装済み |
| AC-FEAT007-04 | 図の検査（共有の sitemapRules） | tests/unit/sitemapRules.test.mjs（16 件。行の対応は未確認） | 実装済み |

## 結合

DOC-ITS-FEAT007 を兼ねる。callable のハンドラ（エミュレータの Firestore）と Rules（`@firebase/rules-unit-testing`）[INFERENCE: 実行方法は package.json を未確認]。

| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT007-01 | 担当が手で作る → editSeq 0・トップ 1 件・{draft,0} | tests/functions/sitemap-edits.test.mjs:69 | 実装済み |
| AC-FEAT007-01 | 2 回目の作成は state | tests/functions/sitemap-edits.test.mjs:103 | 実装済み |
| AC-FEAT007-02 | 同じ editSeq から 2 回保存 → 2 回目 aborted | tests/functions/sitemap-edits.test.mjs:206 | 実装済み |
| AC-FEAT007-03 | 依頼中・承認済み・none は保存できない | tests/functions/sitemap-edits.test.mjs:218 | 実装済み |
| AC-FEAT007-04 | 不正な図は invalid-argument・上限ちょうどは保存可 | tests/functions/sitemap-edits.test.mjs:262, :292 | 実装済み |
| AC-FEAT007-13 | 要件未承認・アーカイブ中・AI 生成中は拒否 | tests/functions/sitemap-edits.test.mjs:137, :144, :151 | 実装済み |
| AC-FEAT007-05 | 版 r1＋記録＋要約 requested を 1 TX・ハッシュ一致 | tests/functions/sitemap-submit.test.mjs:80, :115 | 実装済み |
| AC-FEAT007-06 | スケジュール未承認 → schedule-not-approved | tests/functions/sitemap-submit.test.mjs:188 | 実装済み |
| AC-FEAT007-06 | 改善後がトップだけ → too_few_pages | tests/functions/sitemap-submit.test.mjs:249 | 実装済み |
| AC-FEAT007-07 | 版 50 → revision-limit・49 → 50 可 | tests/functions/sitemap-submit.test.mjs:141 | 実装済み |
| AC-FEAT007-08 | 同じ依頼の 2 回目は同じ結果・WARN | tests/functions/sitemap-submit.test.mjs:174 | 実装済み |
| AC-FEAT007-09 | お客様は版文書の get だけ・internal/aiDrafts/list は拒否 | tests/rules/sitemap.test.mjs:189 | 実装済み |
| AC-FEAT007-10 | 表示した版の contentHash で承認 → 許可 | tests/rules/sitemap.test.mjs:271 | 実装済み |
| AC-FEAT007-10 | draft・approved・他案件のお客様・開発者の承認 → 拒否 | tests/rules/sitemap.test.mjs:311 | 実装済み |
| AC-FEAT007-11 | 代理承認の正しい形 → 許可・note 不正 → 拒否・開発者の代理 → 拒否 | tests/rules/sitemap.test.mjs:329, :334, :354 | 実装済み |
| AC-FEAT007-12 | 取り下げ・再計画 → 許可・note 不正 → 拒否 | tests/rules/sitemap.test.mjs:208, :220 | 実装済み |
| AC-FEAT007-13 | アーカイブ中・要件未承認の遷移 → 拒否 | tests/rules/sitemap.test.mjs:367, :374 | 実装済み |
| AC-FEAT007-14 | フラグ off → ai-disabled・internal は admin＋許可リスト | tests/functions/ai-sitemap-request.test.mjs:161 | 実装済み |
| AC-FEAT007-15 | 編集あり: discardEdits と confirmDiscard の両方が要る | tests/functions/ai-sitemap-request.test.mjs:223 | 実装済み |
| AC-FEAT007-16 | editSeq が変わった → kept（下書きに触らない） | tests/functions/ai-sitemap-worker.test.mjs:216 | 実装済み |
| AC-FEAT007-17 | 不正な出力・API 失敗 → failed・lastError はコードだけ | tests/functions/ai-sitemap-worker.test.mjs:242, :272 | 実装済み |
| AC-FEAT007-18 | 案件の日 5 回で止まる・要件定義書の枠とは別 | tests/functions/ai-sitemap-request.test.mjs:246 | 実装済み |
| AC-FEAT007-19 | ログ・details に入力の文字列が無い（保存・依頼・worker） | tests/functions/sitemap-edits.test.mjs:349 / sitemap-submit.test.mjs:318 / ai-sitemap-worker.test.mjs:432 | 実装済み |

### 足りないテスト（計画。未実装）

| AC | 内容 | 状態 |
|---|---|---|
| AC-FEAT007-10 | 承認の二重押し（本人と代理が交差）で「すでに承認しています」が出る（repositories の approveAs）。画面のフックを通すテストが見当たらない | 未実装 |
| AC-FEAT007-20 | LiveSitemapPage を描画して、依頼中は編集の操作が出ないこと（純関数のテストはあるが画面の結合は無い） | 未実装 |
| AC-FEAT007-05 | 実ブラウザ＋エミュレータでの 作成 → 依頼 → お客様承認 の通し（E2E） | 未実装（Release Gate 扱い） |
| AC-FEAT007-17 | 実 API（Anthropic）での出力の質の評価。いまはモックだけ | 未実装（AI が off のため保留） |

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
