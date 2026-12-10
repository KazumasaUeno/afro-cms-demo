---
doc_id: DOC-SECRV-SYSTEM
doc_type: security-review-result
title: アフロCMS セキュリティレビュー結果（システム全体・現状）
features: [SYSTEM]
version: 0.2.0
status: draft
owner: security-engineer
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-THR-SYSTEM, DOC-PRIV-SYSTEM, DOC-PERM-SYSTEM]
code: [firestore.rules, storage.rules, firebase.json, vite.config.ts, functions/src/**, src/live/**, src/features/present/live/**, src/features/cms/sanitize.ts]
tests: [tests/rules/**, tests/functions/**, tests/unit/**]
prs: []
superseded_by: null
---
# セキュリティレビュー結果: アフロCMS（システム全体・現状）

| 項目 | 値 |
|---|---|
| レビュー担当 | security-engineer |
| 基準 | `origin/main` 88ae9d1（2026-12-10。初版 2093672 に段階 5〜8 を追記） |
| 方法 | コードの読み取りと grep だけ（静的な確認）。**テスト・エミュレータ・`npm audit`・本番の設定（Console・IAM・TTL policy）の確認は実行していない** |
| 対象 | live モード。demo モードは XSS の確認だけ（画面のコードを共有するため） |
| 対象外 | 0.63.1 のファイル添付（未実装）。段階 5〜8 は設計時の ST-01〜ST-24（[`docs/reviews/2026-12-09-stages58-threat-model.md`](../../reviews/2026-12-09-stages58-threat-model.md)）と品質 161 項目のレビュー（[`docs/reviews/2026-12-10-qc161-security.md`](../../reviews/2026-12-10-qc161-security.md)）があり、本書は今のコードで確かめた点だけ（C-23〜C-27） |
| 脅威モデル | [`docs/system/threat-model.md`](../../system/threat-model.md)（DOC-THR-SYSTEM） |
| 個人情報 | [`docs/records/privacy-review.md`](../privacy-review.md)（DOC-PRIV-SYSTEM） |

> この資料は**指摘の記録**であり、修正はしていない。印の意味: `[FACT:code …]` はコードから読んだ事実、`[INFERENCE]` は推測、`[OPEN Q-…]` は未決定。

---

## 1. チェックリストの結果

| # | 観点 | 結果 | 根拠 |
|---|---|---|---|
| C-01 | 認証（ログイン） | **確認済み**: メール確認済みを要求。Auth の保存は sessionStorage | [FACT:code firestore.rules:14] [FACT:code src/live/firebase.ts:32] |
| C-02 | 認証（登録の経路） | **確認済み（コード）**: 招待の受け取りは関数が作った uid だけ | [FACT:code firestore.rules:126]。Console の「登録 OFF」の設定は本番で未確認（`docs/TODO.md:66` の記録だけ） |
| C-03 | 認可（Firestore） | **確認済み**: 既定拒否・役割はアカウントから毎回・メール一致・無効化で即失効 | [FACT:code firestore.rules:9] [FACT:code firestore.rules:18]。Rules のテストは `tests/rules/*.test.mjs` にあるが**今回は実行していない** |
| C-04 | 認可（Callable） | **確認済み**: Rules と同じ判定（`resolveCaller`）。present・招待は admin だけ。書き込みはトランザクションの中で再確認 | [FACT:code functions/src/ai/authz.ts:25] [FACT:code functions/src/present/request.ts:53] [FACT:code functions/src/index.ts:112] |
| C-05 | 認可（直接の削除・改ざん） | **確認済み**: 削除はほぼ全コレクションで不可。承認の記録は不変 | [FACT:code firestore.rules:161] [FACT:code firestore.rules:506] |
| C-06 | 入力検証（Rules） | **確認済み（一部に穴）**: 文字数・選択肢・制御文字・URL の形を検査。差し戻しの理由だけ制御文字の検査なし（F-04） | [FACT:code firestore.rules:456] [FACT:code firestore.rules:700] |
| C-07 | 入力検証（Callable） | **確認済み**: メールの形と長さ、提案の回答の検査 | [FACT:code functions/src/index.ts:75] [FACT:code functions/src/present/request.ts:256] |
| C-08 | XSS の入口（`dangerouslySetInnerHTML`） | **確認済み**: 使うのは CMS の 3 箇所だけで、すべて許可リスト型の `sanitizeHtml` を通す。**2026-12-09 から live の CMS も同じ部品を使う**（初版の「CMS は demo だけ」は古い） | [FACT:code src/features/cms/CompareDialog.tsx:35] [FACT:code src/features/cms/SitePreviewView.tsx:27] [FACT:code src/live/pages/LiveCmsPage.tsx:14] [FACT:code src/live/pages/LivePublishApprovalsPage.tsx:10] |
| C-09 | XSS の入口（iframe `srcdoc`） | **確認済み**: 提案の Before / After は `sandbox=""`＋CSP（`img-src data:`・`connect-src 'none'`）。PDF 用は `allow-same-origin` だけ（スクリプト不可）。要件定義書の PDF も `allow-same-origin` だけ | [FACT:code src/features/present/live/presentLiveModel.ts:395] [FACT:code src/shared/ai/presentContract.ts:651] [FACT:code src/features/present/live/pdf/presentPdfRender.ts:108] [FACT:code src/features/requirements/requirementsPdf.ts:57] |
| C-10 | XSS（AI 出力の表示） | **確認済み**: AI 下書きはプレーンテキストで表示 | [FACT:code src/features/requirements/aiDraft/ProposalV2Body.tsx:14] |
| C-11 | 画面の CSP・ヘッダ | **確認済み**: build 時の meta CSP（`script-src 'self'`＋ハッシュ）、Hosting のヘッダで `frame-ancestors 'none'`・`DENY`・`nosniff` | [FACT:code vite.config.ts:39] [FACT:code firebase.json:25] |
| C-12 | CORS | **確認済み**: 本番の Hosting のオリジンだけ。プロジェクトが不明なら拒否 | [FACT:code functions/src/cors.ts:14] [FACT:code functions/src/cors.ts:15] |
| C-13 | App Check | **未導入**（F-01） | [FACT:code functions/src/index.ts:50]。画面側の初期化コード 0 件（grep で確認） |
| C-14 | SSRF（外部サイトの取得） | **確認済み**: 名前解決後の私設 IP 拒否・リダイレクトごとの再検査。診断の取得も同じ関数を通る | [FACT:code functions/src/ai/site/fetch.ts:3] [FACT:code functions/src/ai/site/fetch.ts:68] [FACT:code functions/src/diagnosis/site.ts:3]。`ipGuard.ts` の網羅性は今回は読んでいない |
| C-15 | 回数・費用の上限 | **確認済み**: AI の回数枠、提案の 1 回・月の上限、関数の同時実行の上限 | [FACT:code functions/src/ai/limits.ts:6] [FACT:code src/shared/ai/presentContract.ts:16] [FACT:code functions/src/index.ts:62] |
| C-16 | Secret の扱い | **確認済み（コード）**: Secret Manager（`defineSecret`）・worker だけに結ぶ（診断の worker を含む）・present は `on` のときだけ。AWS は長期の鍵を持たない（ID トークン→STS） | [FACT:code functions/src/ai/index.ts:57] [FACT:code functions/src/ai/index.ts:81] [FACT:code functions/src/present/flags.ts:70] [FACT:code functions/src/diagnosis/index.ts:48] [FACT:code functions/src/cms/publish/aws.ts:72]。IAM の accessor が worker の SA だけかは本番で未確認 |
| C-17 | リポジトリ内の秘密情報 | **該当なし（実キー）**: 追跡しているファイルを鍵の形（Google API キー・Anthropic / OpenAI 形式・秘密鍵・GitHub / Slack トークン・AWS キー）で grep。1 件ヒットはテスト用のダミー（F-08）。`functions/.env.afro-cms-4a6ff`（Git で追跡）は機能フラグ・案件 ID の allowlist・日数・円換算の数値だけ（2026-12-10 にキー名と値の形を再確認。追加は `AI_DIAGNOSIS_MODE`・`AI_DIAGNOSIS_RETENTION_DAYS`）。`CMS_PUBLISH_MODE` と AWS の設定はこのファイルに無い（AWS の設定は Firestore の `publishTargets`。鍵ではない）。`.env.example` はキー名だけ | `tests/functions/ai-flow.test.mjs:33`（値はここに書かない）。[FACT:code functions/.env.afro-cms-4a6ff:1] |
| C-18 | ログへの個人情報・秘密の混入 | **確認済み（コード）**: 回答・本文・プロンプト・キー・例外の文言を出さない。canary のテストあり（今回は未実行） | [FACT:code functions/src/ai/log.ts:3] [FACT:code functions/src/ai/log.ts:21] |
| C-19 | 外部 AI への送信前の除去 | **確認済み（経路で差あり）**: F-05・DOC-PRIV-SYSTEM §3 | [FACT:code functions/src/ai/shared/redact.ts:25] [FACT:code functions/src/present/prompts.ts:143] |
| C-20 | 本番とエミュレータの取り違え | **確認済み**: エミュレータは `demo-` の案件で Auth・Firestore のエミュレータが揃わないと起動しない | [FACT:code functions/src/index.ts:37] |
| C-21 | 依存関係の脆弱性（`npm audit`） | **未実施**（今回は実行していない）。既知の受容は `SECURITY.md` R-2026-11-10-01。その条件 1（live ビルドに grpc が無いことの確認）も記録上「未実施」 | [`SECURITY.md`](../../../SECURITY.md) [OPEN Q-211] |
| C-23 | Storage の Rules | **確認済み（コード）**: Firestore と同じ役割の条件・本人の `cms-uploads/` への新規作成だけ・既定拒否。テストは `tests/storage/stg58-storage.test.mjs`（今回は実行していない） | [FACT:code storage.rules:12] [FACT:code storage.rules:22] [FACT:code storage.rules:44] |
| C-24 | AWS の公開（テナント分離・書けるパス） | **確認済み（コード）／未確認（AWS 側）**: audience を保存しない・CMS のパスと予約語だけ。AWS 側のポリシーは AWS 未設定で確認できない（F-12） | [FACT:code functions/src/cms/publish/index.ts:18] [FACT:code functions/src/cms/publish/keys.ts:9] |
| C-25 | CMS の公開 HTML（閲覧者への XSS） | **確認済み（一部）**: 画像は資産 ID からだけ組み立てる・レイアウトの型は危険な属性を拒否。`renderCmsHtml` の網羅性は今回は読んでいない | [FACT:code functions/src/shared/cms/doc.ts:119] [FACT:code functions/src/shared/cms/layout.ts:4] |
| C-26 | 画面の CSP と Storage | **疑い**: `connect-src` に Storage のオリジンが無い（F-10） | [FACT:code vite.config.ts:35] |
| C-27 | 診断の AI | **確認済み（コード）**: 本番は off。internal 以上は法務の記録・保持日数・削除の配線を deploy の関門が要求 | [FACT:code functions/.env.afro-cms-4a6ff:22] [FACT:code scripts/deploy-firebase.mjs:429] |
| C-22 | 本番の設定（IAM・TTL policy・Auth の登録 OFF） | **未確認**（Console・gcloud を見ていない） | `docs/operations/RUNBOOK_FIREBASE.md`・`docs/operations/IAM_INVENTORY_2026-11-24.md` |

## 2. 指摘

重さ: BLOCKER（出してはいけない）／ HIGH（お客様への公開前に必ず直す）／ MEDIUM（計画して直す・判断が要る）／ LOW（余裕があれば・受容可）／ INFO（記録だけ）。

| # | 重さ | 内容 | 場所 | 推奨 |
|---|---|---|---|---|
| — | BLOCKER | **該当なし**（今回の静的な確認の範囲） | — | — |
| — | HIGH | **該当なし**（同上） | — | — |
| F-01 | MEDIUM | App Check を強制していない。画面側にも App Check の初期化が無い。Auth のトークンを持つ人が自作のクライアントから Firestore・関数を直接呼べる（権限の範囲内に限る）。費用の上限はあるが、濫用の検知手段が弱い | [FACT:code functions/src/index.ts:50] | App Check を導入して強制する（`docs/TODO.md:46`・`:79`）。[OPEN Q-200] |
| F-02 | MEDIUM | 要件定義書の AI が `internal` で動き、ヒアリング回答と現行サイトの本文を Anthropic へ送る。この対象の法務の判断の記録（`AI-SCOPE: requirements`）が無い。deploy の関門は `on` のとき記録ファイルの**存在だけ**を見る | [FACT:code functions/.env.afro-cms-4a6ff:2] [FACT:code scripts/deploy-firebase.mjs:172] | お客様の実データを送る前に法務の判断を記録する。関門を `AI-SCOPE: requirements` の行で確かめる形にする（`docs/TODO.md:17`）。[OPEN Q-201] |
| F-03 | MEDIUM | 要件定義書の AI の生出力（`aiDrafts/requirements`）が期限削除の対象外で、無期限に残る | [FACT:code functions/src/ai/purge.ts:3] [FACT:code functions/src/ai/purge.ts:16] | サイトマップ・デザインと同じ期限削除に入れるか、保存期間を決める。[OPEN Q-203] |
| F-04 | LOW | 差し戻し・取り下げの理由（`note`）が長さだけの検査で、文字の向きの制御文字・制御文字を拒否しない（代理承認の note は拒否している）。表示の偽装に使われうる | [FACT:code firestore.rules:700] と比較 [FACT:code firestore.rules:675] | `reNoteControl` を同じく当てる（`docs/TODO.md:29` に記録済み）。[OPEN Q-208] |
| F-05 | LOW | 営業提案（present）の経路は `redactText` だけで、裸のドメインの除去・登録済みの名前のマスクが無い。見込み客のサイトの人名や、追加情報に書かれた氏名・住所は外部 AI へ渡る | [FACT:code functions/src/present/prompts.ts:143] [FACT:code functions/src/present/request.ts:139] | 残余の受容をユーザーが決める（`docs/design/AI_SEND_REDACTION_POLICY.md` §4）。[OPEN Q-206] |
| F-06 | LOW | `SECURITY.md` の受容記録 R-2026-12-01-01 (2)（Stitch の iframe は `img-src https:`・`allow-scripts`）が今の実装（`sandbox=""`・`img-src data:`）と合わない。記録が古いと、条件の見直しを誤る | [FACT:code src/features/present/live/presentLiveModel.ts:395] [FACT:code src/shared/ai/presentContract.ts:651] | 記録を今の実装に合わせる。[OPEN Q-212] |
| F-07 | INFO | サイトマップの書き込み（トランザクションの中の再確認）は役割と状態だけを見て、メールの一致は見ない（デザインは見る）。`accounts.email` は Rules で変更できない項目のため、実害は無いと思われる | [FACT:code functions/src/sitemap/common.ts:108] [FACT:code functions/src/ai/sitemapRequest.ts:119] と比較 [FACT:code functions/src/design/common.ts:115]。変更できない根拠 [FACT:code firestore.rules:152] | 揃えるなら次に触るとき（任意） |
| F-08 | INFO | テストに API キーの形をした文字列がある（canary。ログに出ないことの確認用のダミーと思われる） | `tests/functions/ai-flow.test.mjs:33` [INFERENCE] | 秘密の検出ツールを入れるなら除外に登録する |
| F-09 | INFO | 画面のプレビュー用の許可リスト（`sanitizeHtml`）は `https:` の画像を許す。live の公開 HTML は資産 ID からだけ画像を組むので、影響は画面のプレビューまで [INFERENCE] | [FACT:code src/features/cms/sanitize.ts:16] [FACT:code functions/src/shared/cms/doc.ts:119] | 揃えるなら次に触るとき |
| F-10 | MEDIUM | live の CSP の `connect-src` に Storage のオリジンが無い。live の CMS は画面から Storage を読み書きするので、本番で画像のアップロード・表示が拒否されている可能性（セキュリティの穴ではなく、機能の不具合の疑い） | [FACT:code vite.config.ts:35] [FACT:code src/live/pages/LiveCmsPage.tsx:256] | 本番でログインして確かめる。拒否されていれば Storage のオリジンだけを足す [OPEN Q-581] |
| F-11 | MEDIUM | 本番の `diagnoseSiteTask` の invoker の記録が食い違う（「未付与」と「付与」）。付いていなければ診断が進まず、付け方を誤ると worker が公開される | CHANGELOG 2026-12-09 の本番記録 | `get-iam-policy` で確かめて記録 [OPEN Q-585] |
| F-12 | INFO | AWS 側（信頼ポリシーの `oaud` の完全一致・権限ポリシーのパス・publisher SA を使える主体）は確認できない（AWS 未設定）。設計時の条件 C-8 | — | AWS を有効にする前に確認 [OPEN Q-583] |
| F-13 | INFO | 代理完了＋全項目対象外で admin 1 人が検収を完了できる（受容・条件つき）。条件のログはレビュー時点で未対応 | `docs/reviews/2026-12-10-qc161-security.md` MEDIUM-1 | [OPEN Q-584] |

**件数**: BLOCKER 0 / HIGH 0 / MEDIUM 5 / LOW 3 / INFO 5（2026-12-10 に F-10〜F-13 を追加）。

## 3. 判定

**APPROVED WITH CONDITIONS（社内利用の現状）**／お客様の実データを外部 AI へ送る運用は **LEGAL REVIEW REQUIRED**。security-engineer の現状評価であり、承認ではない（承認者は未指名）。

条件: F-01（App Check）と F-02（法務の記録）を、お客様を本格的に招待する前に決着させる。F-10・F-11 は本番の確認で白黒をつける。AWS の公開を有効にする前に F-12。C-21（`npm audit`）と C-22（本番の設定）は未実施なので、リリースの判定の前に実行する。

## 4. 既存のレビュー（作業メモ。計画とコードが違う場合はコードが正）

- `SECURITY.md`（受容したリスク 3 件）
- `docs/reviews/*-security-audit.md`（スケジュール・サイトマップ・デザイン）、`docs/reviews/*-threat-model.md`、`docs/reviews/2026-11-26-reqdoc-u3-security.md`、`docs/reviews/2026-11-30-ai-gates.md`
- `docs/design/reviews/0.63.0_security_review.md`（APPROVED WITH CONDITIONS・Medium 1）、`docs/design/reviews/0.63.1_threat_model.md`（未実装の機能）
- 各レビューの持ち越しは `docs/TODO.md` に記録されている（本書の F-01・F-02・F-03・F-04 と重なる）

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-200 | IMPORTANT | App Check を導入して強制するか | A: 導入して強制（推奨。お客様を招待する前）／B: 導入しない（濫用を受容し費用アラートで検知） | F-01 |
| Q-201 | BLOCKER（お客様の実データを送る前） | 要件定義書の AI でヒアリング回答を Anthropic へ送ることの法務判断 | A: 法務の判断を得て記録（推奨）／B: 判断まで試験用の案件だけ。**LEGAL REVIEW REQUIRED** | F-02 |
| Q-203 | IMPORTANT | 要件定義書の AI の生出力を期限で消すか | A: 期限削除に入れる（推奨）／B: 案件と同じ期間残す | F-03 |
| Q-206 | NON-BLOCKING | 営業提案の経路の除去の残余を受容するか | A: 受容（SE 推奨）／B: マスクを足す | F-05 |
| Q-208 | NON-BLOCKING | 差し戻しの理由の制御文字の検査を足すか | A: 足す（推奨。Rules とテストの小さな変更）／B: 受容 | F-04 |
| Q-211 | IMPORTANT | `npm audit`（ルートと functions）と、`SECURITY.md` R-2026-11-10-01 の条件 1（live ビルドに grpc が無いこと）の確認をいつ実行するか | A: 次のリリースの判定の前に実行して記録（推奨）／B: firebase の更新時だけ | C-21 |
| Q-212 | NON-BLOCKING | `SECURITY.md` R-2026-12-01-01 (2) を今の実装に合わせて更新するか | A: 更新（推奨）／B: 現状維持 | F-06 |
| Q-581 | IMPORTANT | live の CSP に Storage のオリジンが無い件を本番で確かめるか | A: 確かめて、拒否されていれば足す（推奨）／ B: 現状のまま | F-10（`docs/system/architecture.md` と同じ問い） |
| Q-583 | IMPORTANT（AWS を有効にする前） | AWS の信頼・権限ポリシーと publisher SA の IAM の確認 | A: 案件ごとに有効化の前に記録（推奨）／ B: AWS を使わない | F-12 |
| Q-584 | NON-BLOCKING | 代理完了＋対象外の件数のログ | A: 実装（推奨）／ B: 受容 | F-13 |
| Q-585 | IMPORTANT | `diagnoseSiteTask` の invoker の確認 | A: 確かめて記録（推奨）／ B: 保留 | F-11 |

## 変更履歴

| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 新規作成（全節） | 正式資料化（現状調査） | — | — |
| 2026-12-10 | 0.2.0 | C-08・C-14・C-16・C-17 更新、C-23〜C-27・F-10〜F-13 追加、F-09 更新 | 段階 5〜8 の本番反映に追従 | — | — |
