---
doc_id: DOC-THR-SYSTEM
doc_type: threat-model
title: アフロCMS 脅威モデル（システム全体・現状）
features: [SYSTEM]
version: 0.2.0
status: draft
owner: security-engineer
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-ARCH-SYSTEM, DOC-PERM-SYSTEM, DOC-PRIV-SYSTEM, DOC-SECRV-SYSTEM]
code: [firestore.rules, storage.rules, firebase.json, functions/src/**, src/live/**, src/features/present/live/**, vite.config.ts]
tests: [tests/rules/**, tests/functions/**, tests/unit/**]
prs: []
superseded_by: null
---
# 脅威モデル: アフロCMS（システム全体・live モード）

| 項目 | 値 |
|---|---|
| 作成者 | security-engineer |
| 基準 | `origin/main` 88ae9d1（2026-12-10）の**現状調査**（初版 2093672 に段階 5〜8 を追記）。設計時の脅威モデルではない |
| 対象 | live モード（Firebase Hosting / Auth / Firestore / **Cloud Storage** / Cloud Functions / 外部 AI / **AWS（公開先。本番は未設定）**）。demo モード（localStorage だけ）は対象外 |
| 段階 5〜8 | 2026-12-09 に本番反映。設計時の脅威モデル（ST-01〜ST-24）は [`docs/reviews/2026-12-09-stages58-threat-model.md`](../reviews/2026-12-09-stages58-threat-model.md)、品質 161 項目・対象外のレビューは [`docs/reviews/2026-12-10-qc161-security.md`](../reviews/2026-12-10-qc161-security.md)。本書 §5.7 は今のコードでの要点だけ（全文は写さない） |
| 対象外 | 0.63.1 のファイル添付（`docs/design/reviews/0.63.1_threat_model.md`）もコードに無い（`functions/src` に `file-type` の参照 0 件。grep で確認） |
| 結果の置き場 | 個別の指摘と重さ: [`docs/records/security/SYSTEM.md`](../records/security/SYSTEM.md)（DOC-SECRV-SYSTEM）／個人情報: [`docs/records/privacy-review.md`](../records/privacy-review.md)（DOC-PRIV-SYSTEM） |

> 印の意味: `[FACT:code …]` はコードから読んだ「いまの動き」。仕様とは限らない。`[INFERENCE]` は推測。`[OPEN Q-…]` は未決定（末尾の表）。

---

## 1. Asset（守るもの）

| Asset | 価値 | 失われた・漏れた場合の影響 |
|---|---|---|
| A1 アカウント（メール・氏名・会社名・役割） | 権限の判定のもと | なりすまし・越権。個人情報の漏えい |
| A2 案件・ヒアリング回答・要件定義書 | お客様の事業情報。自由記述に個人名が入りうる | お客様の秘密の漏えい。他社のお客様に見える |
| A3 承認の記録（誰が・いつ・何を承認したか） | 合意の証拠 | 改ざん・否認。契約上の争い |
| A4 相談メッセージ | 社内とお客様のやり取り | 漏えい・なりすまし投稿 |
| A5 AI の下書き（`aiDrafts`）・提案の生成物（`presentRuns` 以下） | 作業成果。見込み客サイトの写しを含む | 漏えい。費用の浪費 |
| A6 Secret（`ANTHROPIC_API_KEY`・`STITCH_API_KEY`） | 外部 AI の課金キー | 第三者の利用による費用発生 |
| A7 費用の上限と回数の枠（`aiUsage`・`presentUsage`・quota） | 費用の歯止め | 上限の迂回で想定外の請求 |
| A8 サービスの稼働（Hosting・Functions） | 業務の継続 | 停止・遅延 |
| A9 納品検収の記録（制作の完了・品質チェックの承認。`checksHash`・`prevHash`） | 契約上の検収の証拠 | 改ざん・否認 |
| A10 お客様の公開サイト（CMS の出力。S3＋CloudFront） | 不特定多数の閲覧者に届く | 改ざん・XSS・ブランドの毀損 |
| A11 AWS のロール（サイトごと。全サイトが AFRO の単一アカウント＝D-1）と publisher SA | 公開サイトへの書き込み権 | 同じアカウント内の他のお客様のバケットへの越境。アカウントの乗っ取り・障害は全お客様のサイトに及ぶ（設計で受容。`AWS_PUBLISH_INFRA_PLAN.md` §8.1） |
| A12 CMS の画像（公開前。人物写真は個人情報） | お客様の素材 | 漏えい |

## 2. Threat Actor

| Actor | 動機 | 持ちうる権限 |
|---|---|---|
| 外部の第三者 | 情報の窃取・費用の浪費・踏み台 | 未認証。公開されている Firebase の設定値（API キー等。公開前提の値）は見える |
| 正規ユーザー（越権）: お客様 | 他社の案件を見る・承認を偽る | `client`。自分の案件 1 件だけ |
| 正規ユーザー（越権）: 協力会社の開発者 | 担当外の案件・社内の情報を見る | `developer`（`affiliation` が社内でない） |
| 内部者: 管理者 | 誤操作・持ち出し | `admin`。ほぼ全データを読める |
| 内部者: Firebase Console のオーナー | 誤操作 | 全データの読み書き・削除（Rules の外） |
| 公開サイトに第三者が書いた文章（口コミ・埋め込み） | 診断 AI への指示の注入・誤った所見 | 診断で取得される本文を操れる |
| 悪意のある Web サイト（見込み客のサイト・参考サイト） | サーバーからの内部アクセス（SSRF）・生成物への埋め込み | サーバーが取りに行く HTML・CSS・画像を操れる |
| 外部 AI の出力 | 指示の乗っ取り（プロンプトインジェクション）の結果 | 生成した文・HTML を返す |

## 3. Entry Point

| # | 入口 | 種別 |
|---|---|---|
| E1 | Hosting の画面（`dist-live`。SPA） | 公開画面 |
| E2 | Firebase Auth（メール・パスワードのログイン） | 認証 |
| E3 | Firestore への直接の読み書き（ブラウザの SDK） | API |
| E4 | Callable 関数（招待・AI 下書き・サイトマップ・デザイン・提案、段階 5〜8 の制作・品質・CMS・診断） [FACT:code functions/src/index.ts:118] [FACT:code functions/src/index.ts:249] [FACT:code functions/src/index.ts:269] [FACT:code functions/src/index.ts:31]。本番の関数は全 36 本（CHANGELOG 2026-12-09 の記録） | API |
| E5 | タスクキューの worker（AI の生成。`onTaskDispatched`） [FACT:code functions/src/ai/index.ts:78] [FACT:code functions/src/present/index.ts:90] | 内部 API |
| E6 | 定期実行（`purgeAiDraftOutputs` 毎日・`cmsTick` 15 分ごと） [FACT:code functions/src/ai/index.ts:214] [FACT:code functions/src/cms/callables.ts:491] | 内部 |
| E7 | Firestore のトリガー（招待の取り消し） [FACT:code functions/src/index.ts:221] | 内部 |
| E8 | サーバーが外部サイトを取りに行く経路（現行サイトの確認・提案の Before） [FACT:code functions/src/present/site.ts:3] | 外向きの通信 |
| E9 | 外部 AI（Anthropic・Google Stitch）の応答 | 外部 API の応答 |
| E10 | Cloud Storage へのブラウザからの直接アップロード（`cms-uploads/`） [FACT:code storage.rules:19] | API |
| E11 | 診断のサイト取得（公開サイト。`AI_DIAGNOSIS_MODE=off` でも基本チェックのため取得する） [FACT:code functions/src/diagnosis/task.ts:104] | 外向きの通信 |
| E12 | AWS STS・S3・CloudFront への書き込み（`CMS_PUBLISH_MODE=aws` のときだけ） [FACT:code functions/src/cms/publish/index.ts:40] | 外向きの通信 |

**使っていないもの**: 公開 HTTP 関数（`onRequest`）の定義 0 件（grep で確認。2026-12-09 時点）／ Webhook なし。（初版の「Cloud Storage を使っていない」は段階 5〜8 で変わった）

## 4. Trust Boundary と既存の対策

| # | 境界 | 信用しないもの | どこで検証するか |
|---|---|---|---|
| B1 | ブラウザ ↔ Firestore | 役割・案件 ID・時刻・承認者名・文書の形 | **Security Rules が唯一の境界**（明示していないパスは拒否） [FACT:code firestore.rules:5] [FACT:code firestore.rules:9]。役割は `accounts/{uid}` から毎回引き、メール確認済み・`active`・メールの一致を要求 [FACT:code firestore.rules:14] [FACT:code firestore.rules:18]。時刻は `request.time` と一致を要求（`stamped()`） [FACT:code firestore.rules:43]。承認者の uid・メール・氏名はトークンとアカウントの値と一致を要求 [FACT:code firestore.rules:637] |
| B2 | ブラウザ ↔ Callable 関数 | 呼び出し者・入力値 | 関数の中で Rules と同じ判定（`resolveCaller`: メール確認済み・`active`・メール一致） [FACT:code functions/src/ai/authz.ts:25] [FACT:code functions/src/ai/authz.ts:32]。案件への権限は admin か担当の開発者 [FACT:code functions/src/ai/authz.ts:48]。提案（present）は admin だけ [FACT:code functions/src/present/request.ts:53]。招待は有効な admin だけ [FACT:code functions/src/index.ts:104]。CORS は本番の Hosting のオリジンだけ（分からなければ何も許可しない） [FACT:code functions/src/cors.ts:8] [FACT:code functions/src/cors.ts:14]。**App Check は強制していない** [FACT:code functions/src/index.ts:50] |
| B3 | 関数 ↔ Firestore（Admin SDK） | — | Rules を通らない。関数の中の認可が境界。書き込みはトランザクションの中で案件・アカウントを読み直す（例: [FACT:code functions/src/design/common.ts:115] [FACT:code functions/src/sitemap/common.ts:108]） |
| B4 | 関数 ↔ 外部サイト（取得） | URL・リダイレクト先・名前解決の結果・中身 | URL・ポート・認証情報・IP リテラルの検査、名前解決後の私設 IP の拒否、リダイレクトごとの再検査（最大 3 回） [FACT:code functions/src/ai/site/fetch.ts:3] [FACT:code functions/src/ai/site/fetch.ts:68]。取得した HTML は `sanitize.ts` で安全化し CSP meta を入れる [FACT:code functions/src/present/sanitize.ts:17] |
| B5 | 関数 → 外部 AI（送信） | 自由記述の中の個人情報・秘密 | 送る前に `redactText`（URL・メール・電話・郵便番号を印に置き換える） [FACT:code functions/src/ai/shared/redact.ts:25]。経路によって裸のドメインの除去・登録済みの名前のマスクを追加（§5.4） |
| B6 | 外部 AI → 関数（応答） | 生成した文・HTML | スキーマ検査と後処理（例: サイトマップ [FACT:code functions/src/ai/sitemapPayload.ts:57]、デザイン文言 [FACT:code functions/src/ai/designCopyPostprocess.ts:52]、Stitch の HTML `sanitizeStitchHtml` [FACT:code functions/src/present/stitchHtml.ts:41]） |
| B7 | 生成した HTML → ブラウザ表示 | HTML の中身 | 提案の Before / After は `sandbox=""`（スクリプト不可・別オリジン）の iframe [FACT:code src/features/present/live/presentLiveModel.ts:395]、CSP は `img-src data:`・`connect-src 'none'` [FACT:code src/shared/ai/presentContract.ts:650]。AI 下書きの表示はプレーンテキスト（`dangerouslySetInnerHTML` を使わない） [FACT:code src/features/requirements/aiDraft/AiDraftEditor.tsx:18] |
| B8 | Hosting（画面全体） | 埋め込み・型の推測 | `X-Frame-Options: DENY`・`frame-ancestors 'none'`・`nosniff`・Referrer-Policy [FACT:code firebase.json:25]。画面の CSP は build 時に meta で入れる（`script-src 'self'`＋ハッシュ・`frame-src 'none'`・`object-src 'none'`） [FACT:code vite.config.ts:39] |
| B10 | ブラウザ ↔ Cloud Storage | 書き込む人・サイズ・形式 | `storage.rules`: Firestore の `roleOf` と同じ条件（メール確認済み・`active`・メール一致）[FACT:code storage.rules:12]。書けるのは本人の `cms-uploads/` への新規作成（20MB 以下・jpeg/png/webp）だけ [FACT:code storage.rules:22]。画像はサーバーが sharp で形式を判定し再エンコード（Exif・GPS を落とす）[FACT:code functions/src/cms/image.ts:1]。画面は `getDownloadURL` を使わず `getBytes` で読む [FACT:code src/live/pages/LiveCms/useCmsData.ts:52] |
| B11 | 関数 ↔ AWS（公開） | 書くパス・相手のロール | audience は保存せず pid から毎回組み立てる（ST-02）[FACT:code functions/src/cms/publish/aws.ts:70] [FACT:code functions/src/cms/publish/index.ts:18]。書けるのは `news/`・`_cms/`・`p/` の下だけ・予約語を拒否（ST-04）[FACT:code functions/src/cms/publish/keys.ts:9] [FACT:code functions/src/cms/publish/keys.ts:10]。AWS 側の信頼・権限ポリシーの実物は**未確認**（AWS 未設定）[OPEN Q-583] |
| B12 | CMS の本文 → 公開サイトの HTML | 本文・レイアウトの型 | 本文は構造化（Tiptap JSON）してサーバーが HTML を組む・レイアウトの型は危険な属性を拒否 [FACT:code functions/src/shared/cms/layout.ts:4]。画面のプレビューは許可リスト型の `sanitizeHtml` [FACT:code src/features/cms/SitePreviewView.tsx:27] |
| B9 | Secret | — | Secret Manager（`defineSecret`）。キーを結ぶのは worker だけ（callable には結ばない） [FACT:code functions/src/ai/index.ts:57] [FACT:code functions/src/ai/index.ts:81]。提案のキーは `PRESENT_AI_MODE=on` のときだけ結ぶ [FACT:code functions/src/present/flags.ts:70]。関数は専用のサービスアカウント [FACT:code functions/src/index.ts:62] |

## 5. 脅威と対策（STRIDE。境界ごと）

S=なりすまし、T=改ざん、R=否認、I=情報漏えい、D=サービス妨害、E=権限昇格。「発生可能性」は現状の対策を前提にした見積もり [INFERENCE]。

### 5.1 B1 ブラウザ ↔ Firestore

| # | STRIDE | Attack | Impact | 発生可能性 | Mitigation（現状） | 実装場所 |
|---|---|---|---|---|---|---|
| T-01 | S | 招待されていない人が登録し、他人の招待を受け取る | 越権 | 低 | 招待の受け取りは、関数が招待のために作った uid だけ（`provisionedUid`） [FACT:code firestore.rules:120] [FACT:code firestore.rules:126]。アカウントの作成は招待の写しと一致を要求 | DB Rules / Functions |
| T-02 | E | お客様が `projectId` を書き換えて他社の案件を読む | 他社の情報漏えい | 低 | 案件の読み取りは admin・担当の開発者・`accounts.projectId` が一致するお客様だけ [FACT:code firestore.rules:35] [FACT:code firestore.rules:470]。`accounts` の更新は admin だけで、`projectId` は更新できる項目に無い [FACT:code firestore.rules:150] [FACT:code firestore.rules:152] | DB Rules |
| T-03 | E | 開発者が自分を担当に足す・承認済みにする | 越権・承認の偽装 | 低 | 開発者の遷移は 2 つだけ（承認への遷移は無い） [FACT:code firestore.rules:232] [FACT:code firestore.rules:233] | DB Rules |
| T-04 | T/R | 承認の記録を書き換える・消す | 合意の証拠の喪失 | 低 | `approvals` は誰も更新・削除できない（admin を含む） [FACT:code firestore.rules:506]。作成時に承認者の uid・メール・氏名・時刻を検査 [FACT:code firestore.rules:639] | DB Rules |
| T-05 | T | 相談メッセージで他人になりすます・向きの制御文字で表示を偽る | なりすまし | 低 | メッセージの作成は `msgCreateOk`、文字の向きの制御・制御文字を拒否 [FACT:code firestore.rules:456] [FACT:code firestore.rules:631]。更新・削除不可 [FACT:code firestore.rules:632] | DB Rules |
| T-06 | T | 差し戻しの理由（note）に向きの制御文字を入れる | 表示の偽装（軽微） | 低 | **長さだけ検査**（制御文字の検査なし） [FACT:code firestore.rules:700]。表示は React の文字ノード [INFERENCE] | DB Rules（未対策。SECRV の F-04） |
| T-07 | I | 無効化された人・メールを変えた人が読み続ける | 漏えい | 低 | 毎回 `active` とメールの一致を要求（Auth 側でメールを変えると全権限を失う） [FACT:code firestore.rules:17] [FACT:code firestore.rules:18] | DB Rules |
| T-08 | I | 他の管理者の提案（presentRuns）を読む | 見込み客の情報の漏えい | 低 | 作った管理者本人だけ読める・書けない [FACT:code firestore.rules:1088] [FACT:code firestore.rules:1089] | DB Rules |
| T-09 | I | お客様・開発者が AI の生出力（aiDrafts）を読む | 未確認の AI 出力の流出 | 低 | admin と担当の開発者だけ。書き込みは関数だけ [FACT:code firestore.rules:498] [FACT:code firestore.rules:499] | DB Rules |
| T-10 | D | Firestore を大量に読み書きして費用を上げる | 費用 | 中 | 認証済み・`active` が前提。App Check は未導入（ブラウザ側に App Check の初期化コード 0 件。grep で確認） [OPEN Q-200] | — |

### 5.2 B2 ブラウザ ↔ Callable 関数

| # | STRIDE | Attack | Impact | 発生可能性 | Mitigation（現状） | 実装場所 |
|---|---|---|---|---|---|---|
| T-11 | E | 管理者用の関数（招待・提案）を一般ユーザーが呼ぶ | 越権・費用 | 低 | 関数の中で admin を確認 [FACT:code functions/src/index.ts:112] [FACT:code functions/src/present/request.ts:53] | Functions |
| T-12 | E | 担当外の開発者・お客様が AI 生成を呼ぶ | 費用・情報漏えい | 低 | `assertCanGenerate`（admin か担当の開発者。アーカイブ済みは不可） [FACT:code functions/src/ai/authz.ts:46] | Functions |
| T-13 | D | AI 生成を連打して費用を上げる | 費用 | 低〜中 | 案件の日・月、利用者の日、全体の月の回数枠 [FACT:code functions/src/ai/limits.ts:6]。提案は 1 回 1,000 円・月 10,000 円・1 時間 20 回/人 [FACT:code src/shared/ai/presentContract.ts:16] [FACT:code src/shared/ai/presentContract.ts:22]。関数の同時実行の上限 [FACT:code functions/src/index.ts:62] [FACT:code functions/src/present/index.ts:41] | Functions |
| T-14 | S | 盗んだトークン以外の手段（自作のクライアント）から関数を呼ぶ | 上の対策の範囲内での濫用 | 中 | CORS はブラウザからの呼び出しにしか効かない [INFERENCE]。App Check は強制していない [FACT:code functions/src/index.ts:50] [OPEN Q-200] | Functions（未対策） |
| T-15 | I | エラーの文言から存在・内容を探る | 情報漏えい | 低 | エラーは固定の文言・種別だけ [FACT:code functions/src/ai/authz.ts:8]。提案の削除は他人の run を「無い」と同じに返す [FACT:code functions/src/present/delete.ts:21] | Functions |
| T-16 | R | 誰が招待・提案・削除をしたか追えない | 否認 | 低 | 関数のログに uid・種別を残す（本文は出さない） [FACT:code functions/src/ai/log.ts:2] [FACT:code functions/src/present/delete.ts:27] | Functions |

### 5.3 B4 関数 ↔ 外部サイト（取得）

| # | STRIDE | Attack | Impact | 発生可能性 | Mitigation（現状） | 実装場所 |
|---|---|---|---|---|---|---|
| T-17 | E/I | URL にメタデータサーバー・社内 IP を指定する（SSRF） | クラウドの資格情報の漏えい | 低 | 名前解決後の私設 IP を拒否・リダイレクトごとに再検査 [FACT:code functions/src/ai/site/fetch.ts:3] [FACT:code functions/src/ai/site/fetch.ts:68] | Functions |
| T-18 | D | 巨大なページ・遅いサーバーで関数を止める | 費用・遅延 | 低 | ページ 2 MB・画像の枚数とサイズ・全体の締め切り [FACT:code functions/src/present/site.ts:5] [FACT:code functions/src/present/sanitize.ts:337] | Functions |
| T-19 | T | 取得した HTML にスクリプトを仕込み、画面で動かす | XSS | 低 | 安全化＋CSP meta（サーバー）＋ `sandbox=""` の iframe（画面） [FACT:code functions/src/present/sanitize.ts:314] [FACT:code src/features/present/live/presentLiveModel.ts:395] | Functions / UI |

### 5.4 B5・B6 関数 ↔ 外部 AI

| # | STRIDE | Attack | Impact | 発生可能性 | Mitigation（現状） | 実装場所 |
|---|---|---|---|---|---|---|
| T-20 | I | 自由記述の個人情報が外部 AI へ渡る | 個人情報の国外送信 | 中 | 全経路で `redactText`（メール・電話・URL・郵便番号のみ。**氏名・住所は消さない**） [FACT:code functions/src/ai/shared/redact.ts:25]。要件定義書・サイトマップ・デザインは登録済みの名前もマスク [FACT:code functions/src/ai/generateDraft.ts:71] [FACT:code functions/src/ai/sitemapPayload.ts:195] [FACT:code functions/src/ai/designPayload.ts:42]。**提案（present）経路は `redactText` だけ**（裸のドメイン・登録済みの名前の処理なし） [FACT:code functions/src/present/prompts.ts:143]。法務の判断は DOC-PRIV-SYSTEM | Functions |
| T-21 | T | ヒアリング回答・見込み客のサイトに AI への指示を仕込む（プロンプトインジェクション） | 出力の乗っ取り | 中 | データ欄を区切って「指示として読まない」と書く（封じ込めは弱い）。出力はスキーマ検査・後処理・表示側の安全化で影響を見た目までに抑える（受容済み R-2026-12-08-01。[`SECURITY.md`](../../SECURITY.md)） | Functions / UI |
| T-22 | I | AI の出力に入力の個人名が再び出る | 社内・お客様の画面での表示 | 中 | 出力にも裸のドメインの除去（サイトマップ・デザイン） [FACT:code functions/src/ai/designCopyPostprocess.ts:52]。人名の再出力は残余リスク（`docs/design/AI_SEND_REDACTION_POLICY.md` §3.2） | Functions |
| T-23 | I | Secret の漏えい | 第三者の課金 | 低 | Secret Manager・worker だけに結ぶ・ログにキーを出さない（canary テスト） [FACT:code functions/src/ai/index.ts:81] [FACT:code functions/src/ai/log.ts:3]。worker の SA は両方のキーを読める（受容済み R-2026-12-01-01 (1)） | IAM / Functions |
| T-24 | I | 外部 AI 側での保存・学習 | 送った内容が残る | 不明 | Stitch の学習・保持は未確認で、ユーザーが受け入れた（2026-12-02） [`docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md`](../legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md) §1。要件定義書の AI は法務の記録なしで `internal` 運用中 [FACT:code functions/.env.afro-cms-4a6ff:2] [OPEN Q-201] | 運用 |
| T-25 | E | worker を外部から直接起動する | 費用 | 低 | `onTaskDispatched` の既定（OIDC・非公開。invoker を指定しない） [FACT:code functions/src/ai/index.ts:109] | Functions |

### 5.5 B7・B8 表示と Hosting

| # | STRIDE | Attack | Impact | 発生可能性 | Mitigation（現状） | 実装場所 |
|---|---|---|---|---|---|---|
| T-26 | T | 生成した HTML から外部へ送信する・親の画面を操作する | 漏えい・XSS | 低 | iframe は `sandbox=""`、CSP は `img-src data:`・`connect-src 'none'`・`form-action 'none'` [FACT:code src/shared/ai/presentContract.ts:651] | UI |
| T-27 | T | PDF 書き出し用の iframe（同一オリジン）でスクリプトを動かす | XSS | 低 | `sandbox="allow-same-origin"` だけ（スクリプト不可） [FACT:code src/features/present/live/pdf/presentPdfRender.ts:108]。`allow-scripts` を足すと Critical になる旨がコードに書かれている [FACT:code src/features/present/live/pdf/presentPdfRender.ts:45] | UI |
| T-28 | T | 画面を他サイトに埋め込む（クリックジャッキング） | 誤操作 | 低 | `X-Frame-Options: DENY`・`frame-ancestors 'none'` [FACT:code firebase.json:25] [FACT:code firebase.json:26] | Hosting |
| T-29 | I | ブラウザに残るログイン状態を共用端末で使われる | なりすまし | 低 | Auth の保存は sessionStorage（タブを閉じると消える） [FACT:code src/live/firebase.ts:32] | UI |

### 5.7 段階 5〜8（品質・CMS・公開・診断）の要点

設計時の ST-01〜ST-24 の対応状況の全件はここでは確かめていない。今のコードで確かめた主な点だけを書く。

| # | STRIDE | Attack | Mitigation（現状） | 状態 |
|---|---|---|---|---|
| T-33 | R | 公開・取り消しの記録が消える（ST-01） | `cmsEvents` は追記だけ（Rules で create・update・delete 全員 false。callable は create() だけ）[FACT:code firestore.rules:595] [FACT:code functions/src/cms/callables.ts:6] | 対策あり |
| T-34 | E | 同じ AWS アカウント内の他のお客様のバケットへ書く（ST-02） | B11。publisher SA を使える主体の棚卸し（ST-05）は本番の IAM で未確認 | AWS は未設定。設定時に確認 [OPEN Q-583] |
| T-35 | T | CMS が公開サイトのトップ・開発者のページを上書きする（ST-04） | B11 のパスの制限と予約語 | 対策あり（IAM 側は未確認） |
| T-36 | E/I | 無効化したアカウントが画像を読み書きする（ST-07） | B10 | 対策あり |
| T-37 | D | 巨大な画像で関数を止める（ST-08） | sharp の取り込み上限・`finalizeCmsAsset` は 1GiB・120 秒 [FACT:code functions/src/cms/callables.ts:202] | 対策あり |
| T-38 | E/I | 診断のサイト取得で SSRF | 既存の `fetchFollow`（B4）をそのまま通る [FACT:code functions/src/diagnosis/site.ts:3] | 対策あり |
| T-39 | T | 公開サイトの文章で診断 AI を乗っ取る・誤った所見をお客様に出す（ST-17） | お客様への掲載は `shareDiagnosis`（人が押す）を通ったときだけ [FACT:code functions/src/diagnosis/share.ts:3]。AI は今 off | 対策あり |
| T-40 | E | admin 1 人が全項目を対象外にして代理で検収を完了する（qc161 MEDIUM-1） | admin だけ・理由必須・記録に `proxy`・対象外の件数。ログに件数を出す条件は未対応（レビューの記録） | 受容（条件つき）[OPEN Q-584] |
| T-41 | D | 予約公開・再送が実行時の状態を見直さない（ST-06） | 予約の到来は TX の中で案件と公開先を読み直してから計画する [FACT:code functions/src/cms/callables.ts:456] | 対策あり |
| T-42 | E | Scheduler・Tasks の worker を外から呼ぶ（ST-18） | invoker を指定しない（既定の OIDC）。`deliverCmsPublishTask` の invoker は `afro-cms-functions@` だけ（CHANGELOG 12-09 の記録）。`diagnoseSiteTask` の invoker は記録が食い違う [OPEN Q-585] | 一部未確認 |

### 5.6 内部者・運用

| # | STRIDE | Attack | Impact | 発生可能性 | Mitigation（現状） |
|---|---|---|---|---|---|
| T-30 | I/T | Console のオーナー・管理者の誤操作・持ち出し | 全データ | 低 | Rules の外。運用手順（`docs/operations/RUNBOOK_FIREBASE.md`・`docs/operations/IAM_INVENTORY_2026-11-24.md`）に依存 [INFERENCE] |
| T-31 | T | 本番でエミュレータ用の設定のまま関数が動く | 本番への誤書き込み | 低 | エミュレータは `demo-` のプロジェクトと Auth・Firestore のエミュレータが揃わないと起動しない [FACT:code functions/src/index.ts:37] |
| T-32 | E | フラグを誤って `on` にして未承認の外部送信を始める | 法令・契約違反 | 低 | 既定は `off` [FACT:code functions/src/ai/flags.ts:3]。deploy の関門が法務の記録の行を確かめる（ただし要件定義書の `on` は記録ファイルの存在だけを見る。`docs/TODO.md:17`） |

**定番の確認**

- [x] API を直接叩かれたら: Rules と関数の中の認可が境界（B1・B2）
- [x] ID を書き換えられたら: T-02・T-08・T-15
- [x] 管理者 API を一般ユーザーが呼んだら: T-11
- [x] Webhook を偽装されたら: 該当なし（Webhook なし）
- [ ] 同じリクエストを大量送信されたら: 回数枠・費用の上限はある。App Check なし（T-10・T-14） [OPEN Q-200]
- [x] 退会済み・削除済みの権限で操作されたら: T-07（無効化で即時に失う）
- [x] クライアントの role / 金額 / 時刻を信用していないか: 役割はアカウントから、時刻は `request.time`、費用はサーバーで計算 [FACT:code firestore.rules:43]
- [x] エラーメッセージが存在の有無を漏らしていないか: T-15。招待の関数は「既にアカウントがある」を返す（admin だけが呼べる） [FACT:code functions/src/index.ts:133]

## 6. 受容するリスク（記録済みのもの）

| リスク | 受容する理由 | 記録 |
|---|---|---|
| `npm audit` の `@grpc/grpc-js` high | ブラウザのバンドルに入らない [INFERENCE] | [`SECURITY.md`](../../SECURITY.md) R-2026-11-10-01。条件 1 の live ビルドの確認は「未実施」のまま |
| worker の SA が両方のキーを読める | IAM が SA 単位 | `SECURITY.md` R-2026-12-01-01 (1) |
| スタイルの補足が Stitch の指示文に入る | 影響は案1 の見た目まで | `SECURITY.md` R-2026-12-08-01 |
| Stitch の学習・保持が未確認 | ユーザー判断（2026-12-02） | `docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md` §1 |
| 登録されていない人名が AI へ送られる | 人名の推定は誤った安心を生む | `docs/design/AI_SEND_REDACTION_POLICY.md` §3.2 |

**記録と実装のずれ**: `SECURITY.md` R-2026-12-01-01 (2) は「Stitch の iframe は `img-src https:`・`sandbox="allow-scripts"`」と書くが、今の画面の After は `sandbox=""`・`img-src data:` だけ [FACT:code src/features/present/live/presentLiveModel.ts:395] [FACT:code src/shared/ai/presentContract.ts:651]。生の Stitch HTML を `allow-scripts` で表示する画面のコードは見つからない（`src` で `allow-scripts` を属性に使う箇所 0 件。grep で確認）。0.58.0 で置き換わったと思われる [INFERENCE]。`SECURITY.md` の更新はこの資料の範囲外（[OPEN Q-212]）。

## 7. 判定

**APPROVED WITH CONDITIONS（社内利用の現状について。お客様への本格公開の判定ではない）** — security-engineer の現状評価。承認ではない（承認者は未指名）。

条件:

1. App Check を導入して強制するか、導入しない理由と代わりの検知をユーザーが決める [OPEN Q-200]
2. 要件定義書の AI（`internal`）でお客様の実データを送る前に、法務の判断の記録（`AI-SCOPE: requirements`）を得る [OPEN Q-201]
3. 指摘の対応は [`docs/records/security/SYSTEM.md`](../records/security/SYSTEM.md) の表に従う
4. AWS の公開を有効にする前に（始める条件の全体は FEAT-013 要件 §10 が正本。ここはその S-3）、AWS の信頼・権限ポリシーの実物と publisher SA の IAM を確認する（設計時の C-8）[OPEN Q-583]
5. 診断の AI を internal 以上にする前に、法務の記録 `AI-SCOPE: diagnosis` を得る（deploy の関門が要求）[FACT:code scripts/deploy-firebase.mjs:429]

## 関連する既存のレビュー（作業メモ。計画とコードが違う場合はコードが正）

- 全体: [`SECURITY.md`](../../SECURITY.md)、`docs/design/BACKEND_FIREBASE.md` §8・§26・§28
- 機能別: `docs/reviews/2026-11-26-admin-full-rights-threat-model.md`、`docs/reviews/2026-11-27-live-schedule-threat-model.md`、`docs/reviews/2026-11-28-live-sitemap-threat-model.md`、`docs/reviews/2026-11-29-live-design-threat-model.md`、`docs/reviews/2026-11-26-reqdoc-u3-security.md`、`docs/reviews/2026-11-30-ai-gates.md` ほか `docs/reviews/*-security-audit.md`
- 提案（present）: `docs/design/reviews/0.63.0_security_review.md`、`docs/design/reviews/0.63.1_threat_model.md`（0.63.1 は未実装）
- AI 送信: `docs/design/AI_SEND_REDACTION_POLICY.md`

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-200 | IMPORTANT | App Check を導入して Firestore・Auth・関数で強制するか | A: 導入して強制（推奨。お客様を招待する前）／B: 導入しない（自作クライアントからの濫用を受容し、費用アラートで検知） | `functions/src/index.ts:45` が false。画面側に初期化コードなし。`docs/TODO.md:46`・`:79` |
| Q-201 | BLOCKER（お客様の実データを送る前） | 要件定義書の AI（`AI_REQUIREMENTS_MODE=internal`）でヒアリング回答を Anthropic へ送ることの法務判断 | A: 法務の判断を得て `AI-SCOPE: requirements` を記録（推奨）／B: 判断まで試験用の案件だけに限る（allowlist の運用で担保）。**LEGAL REVIEW REQUIRED** | `functions/.env.afro-cms-4a6ff:2`、`docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md` §2 |
| Q-583 | IMPORTANT（AWS を有効にする前） | AWS の信頼ポリシー（`oaud` の完全一致）・権限ポリシー（CMS のパスだけ）と、publisher SA を使える主体の棚卸しを誰がいつ確認するか | A: 案件ごとに AWS を有効にする前に platform-engineer が実物を記録（推奨。設計時の C-8）／ B: 当面 AWS を使わない | `docs/reviews/2026-12-09-stages58-threat-model.md` §5 C-8 |
| Q-584 | NON-BLOCKING | 代理完了＋全項目対象外のとき、ログに件数（全件なら WARN）を出す条件を実装するか | A: 実装する（推奨。レビューの条件）／ B: 受容のまま | `docs/reviews/2026-12-10-qc161-security.md` MEDIUM-1 |
| Q-585 | IMPORTANT | 本番の `diagnoseSiteTask` に `afro-cms-functions@` の invoker が付いているか（CHANGELOG の 12-09 の 2 つの記録で「未付与」と「付与」が食い違う）。付いていないと AI off の基本診断も進まない | A: `gcloud run services get-iam-policy diagnosesitetask` で確かめて記録（推奨）／ B: 診断を使うまで保留 | `docs/CHANGELOG.md` 2026-12-09 の本番記録・`docs/operations/RUNBOOK_FIREBASE.md` §12 |
| Q-212 | NON-BLOCKING | `SECURITY.md` R-2026-12-01-01 (2) を今の実装（`sandbox=""`・`img-src data:`）に合わせて更新するか | A: 更新（推奨。担当 security-engineer の別作業）／B: 現状維持 | §6 の「記録と実装のずれ」 |

## 変更履歴

| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 新規作成（全節） | 正式資料化（現状調査） | — | — |
| 2026-12-10 | 0.2.0 | 対象・§1〜§4 に Storage・AWS・診断を追加、§5.7 新設、§7 条件 4・5 | 段階 5〜8 の本番反映に追従 | — | — |
| 2026-12-10 | 0.2.1 | §1 A11・T-34 | AWS は「お客様ごと」から「AFRO の単一アカウント・サイトごとのロール」へ（ユーザー決定 D-1） | — | — |
