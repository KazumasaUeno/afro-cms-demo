---
doc_id: DOC-PRIV-SYSTEM
doc_type: privacy-review
title: アフロCMS プライバシーレビュー（システム全体・現状）
features: [SYSTEM]
version: 0.3.0
status: draft
owner: security-engineer
approver: null
created: 2026-12-09
updated: 2026-12-11
related: [DOC-THR-SYSTEM, DOC-SECRV-SYSTEM, DOC-DB-SYSTEM, DOC-PERM-SYSTEM]
code: [firestore.rules, storage.rules, functions/src/cms/**, functions/src/diagnosis/**, functions/src/ai/**, functions/src/present/**, functions/src/design/pin.ts, functions/src/index.ts, src/live/**]
tests: [tests/rules/**, tests/functions/**]
prs: []
superseded_by: null
---
# Privacy Review: アフロCMS（システム全体・live モード）

| 項目 | 値 |
|---|---|
| 作成者 | security-engineer（product-manager・requirements-architect の確認は未実施） |
| 基準 | `origin/main` 88ae9d1（2026-12-10）の**現状調査**（初版 2093672 に段階 5〜8 を追記） |
| 対象外 | demo モード（ブラウザの localStorage だけ。サーバーへ送らない） |
| 法的な結論 | **この資料は法的な結論を出さない。** 法令に関わる判断はすべて **LEGAL REVIEW REQUIRED** と書く |

> 印の意味: `[FACT:code …]` はコードから読んだ「いまの動き」。`[INFERENCE]` は推測。`[OPEN Q-…]` は未決定（末尾の表）。

---

## 1. 扱うデータ

保存先は Firebase Authentication・Cloud Firestore・**Cloud Storage**（2026-12-09 から。CMS の画像と公開の DryRun 出力）[FACT:code storage.rules:19] [FACT:code functions/src/cms/publish/dryrun.ts:26]。AWS（お客様の公開サイト）は口があるが本番は未設定 [INFERENCE]（`CMS_PUBLISH_MODE` が追跡ファイルに無い）。Storage のバケットの場所は CHANGELOG の記録で asia-northeast1。Firestore の場所は東京（asia-northeast1。`docs/design/DATA_RETENTION_DRAFT.md` §0 の記録）。

| # | データ | 保存先 | 分類 [INFERENCE] | なぜ必要か | いつ使うか | いつ削除するか |
|---|---|---|---|---|---|---|
| P1 | ログイン情報（メール・パスワードのハッシュ等） | Firebase Auth | CONFIDENTIAL（個人情報） | ログイン | 毎回のログイン | アプリからは消せない。招待の取り消し時だけ、関数が作ったアカウントを消す [FACT:code functions/src/index.ts:221] |
| P2 | アカウント（役割・状態・**メール・氏名・会社名**・担当案件・所属・協力会社名・開発の役割名） | `accounts/{uid}` [FACT:code firestore.rules:135] [FACT:code firestore.rules:136] | CONFIDENTIAL（個人情報） | 権限の判定・画面の表示 | 毎回の権限の判定 | アプリからは消せない [FACT:code firestore.rules:161]。無効化だけできる |
| P3 | 招待（メールが文書の名前・役割・氏名・会社名） | `invites/{email}` [FACT:code firestore.rules:188] | CONFIDENTIAL（個人情報） | 招待と本人確認 | 受け取りまで | アプリからは消せない [FACT:code firestore.rules:203] |
| P4 | 案件（お客様の会社名・サイト名・サイト URL・業種・公開予定日・担当の uid） | `projects/{pid}` [FACT:code firestore.rules:209] | INTERNAL〜CONFIDENTIAL（主に会社の情報） | 案件の管理 | 制作期間 | アプリからは消せない（アーカイブだけ） [FACT:code firestore.rules:478] |
| P5 | ヒアリング回答・要件定義書（**自由記述に個人名・住所が入りうる**） | `projects/{pid}/requirements/current` [FACT:code firestore.rules:481] | CONFIDENTIAL | 要件定義 | 制作期間 | アプリからは消せない [FACT:code firestore.rules:490] |
| P6 | 承認の記録（**承認者の uid・メール・氏名**・時刻・差し戻し理由・承認時の写し） | `projects/{pid}/approvals/{aid}` [FACT:code firestore.rules:639] | CONFIDENTIAL（個人情報） | 合意の証拠 | 争いがあるとき | **誰も変更・削除できない**（admin を含む） [FACT:code firestore.rules:506] |
| P7 | 相談メッセージ（本文・**投稿者の uid と氏名**） | `projects/{pid}/messages/{mid}` [FACT:code firestore.rules:454] | CONFIDENTIAL | やり取り | 制作期間 | アプリからは消せない [FACT:code firestore.rules:632] |
| P8 | タスク・スケジュール・サイトマップ・デザイン（担当者の uid・名前の欄を含む） | `projects/{pid}/tasks`・`schedule`・`sitemap*`・`design*` | INTERNAL〜CONFIDENTIAL | 制作の管理 | 制作期間 | アプリからは消せない [FACT:code firestore.rules:515] [FACT:code firestore.rules:526] |
| P9 | AI の下書き（入力の要約・生出力） | `projects/{pid}/aiDrafts/{requirements|sitemap|design}` | CONFIDENTIAL | 下書きの表示・編集 | 下書きの作成〜編集 | サイトマップ・デザインの生出力だけ期限で削除（現在 30 日） [FACT:code functions/src/ai/purge.ts:16] [FACT:code functions/.env.afro-cms-4a6ff:13] [FACT:code functions/.env.afro-cms-4a6ff:14]。**要件定義書の生出力は期限削除の対象外** [FACT:code functions/src/ai/purge.ts:3] [OPEN Q-203] |
| P10 | AI の利用回数（利用者の uid ごとの日の回数） | `aiUsage/{yyyymm}`（`byUid`） [FACT:code functions/src/ai/quota.ts:4] | INTERNAL（uid は個人に紐づく） | 回数の上限 | 生成のたび | 削除の仕組みなし [INFERENCE: purge の対象に無い] |
| P11 | 営業提案（見込み客のサイトの写し・ヒアリング回答・新設サイトの追加情報・生成した案） | `presentRuns/{runId}` と子コレクション 4 つ | CONFIDENTIAL（見込み客の情報。サイトに人名が載ることがある） | 営業提案 | 提案の当日 | 作成から 48 時間で期限（`expireAt`） [FACT:code functions/src/present/request.ts:182] [FACT:code functions/.env.afro-cms-4a6ff:17]。Firestore の TTL で消える（TTL policy 5 件は運用で設定。`docs/operations/RUNBOOK_FIREBASE.md` §11）。作った管理者は手で消せる [FACT:code functions/src/present/delete.ts:26] |
| P12 | 関数のログ（uid・種別・件数・時刻） | Cloud Logging | INTERNAL | 障害の調査 | 障害時 | Cloud Logging の保持期間に従う [INFERENCE] |
| P13 | ブラウザに残るログイン状態 | sessionStorage [FACT:code src/live/firebase.ts:32] | 本人の端末 | ログインの維持 | 利用中 | タブを閉じると消える |

| P14 | CMS の画像（**人物写真は個人情報**）。アップロードの原本は処理後に削除 | Storage `cms-uploads/`→`cms/{pid}/assets/` [FACT:code storage.rules:30]、`projects/{pid}/cmsAssets` | CONFIDENTIAL（公開前）→ PUBLIC（公開後） | ページの素材 | 運用期間 | 再エンコードで Exif・GPS を落とす [FACT:code functions/src/cms/image.ts:1]。削除は `deleteCmsAsset`。保存期間は未決 [OPEN Q-202] |
| P15 | CMS のページ・お知らせの本文・版の履歴・公開の記録（**操作した人の uid**） | `projects/{pid}/cmsPages`（`body`・`versions`）・`cmsEvents` [FACT:code firestore.rules:595] | CONFIDENTIAL（公開前） | サイトの更新・監査 | 運用期間 | `cmsEvents` は**誰も変更・削除できない**（追記のみ）[FACT:code firestore.rules:595] |
| P16 | サイト診断（公開サイトの要約・所見）とお客様向けの写し | `projects/{pid}/diagnoses`・`reports`・`aiDrafts/diagnosis` [FACT:code firestore.rules:614] [FACT:code firestore.rules:620] | INTERNAL〜CONFIDENTIAL | 改善提案 | 4 か月ごと | AI の生出力は期限削除の対象（`AI_DIAGNOSIS_RETENTION_DAYS`）[FACT:code functions/src/ai/purge.ts:16]。`diagnoses`・`reports` は削除の仕組みなし [INFERENCE] |
| P18 | **デザインのピンメモの本文**（お客様・スタッフの自由記述。**個人名などが入りうる**）と、操作の記録（操作した人の uid・氏名・役割・時刻。本文なし） | ピン `projects/{pid}/designPins`（本文・場所）・記録 `designPinEvents`・回数 `designPinRate`（uid） [FACT:code functions/src/design/pin.ts:227] [FACT:code functions/src/design/pin.ts:136] | CONFIDENTIAL | デザイン案への指摘のやり取り | デザインの依頼中・承認済みの間 | **お客様が書く**（スタッフも書く）。画面の削除で**ピンの文書ごと消える（Hard delete）**＝本文・座標はどこにも残らず復元できない [FACT:code functions/src/design/pin.ts:272]。記録・ログには本文を入れない [FACT:code functions/src/design/pin.ts:133] [FACT:code functions/src/design/pin.ts:278]。**自動では消さない**（期限削除・案件の削除の経路なし）。記録 `designPinEvents` は消さない。**外部 AI へは送らない**（AI の入力を組む処理は `designPins` を読まない。grep）。保存期間と削除の義務は **LEGAL REVIEW REQUIRED** [OPEN Q-213] |
| P17 | 公開したページ（お客様の公開サイト） | DryRun: Storage `cms-dryrun/`（text/plain）／ AWS: S3（未設定） | PUBLIC | 公開 | 公開中 | アプリに削除のコードは無く、計画は GCS のライフサイクル規則（30 日）。本番の登録は未確認 [OPEN Q-587] |

**取得しないと決めているもの**: 本文に回答・サイト本文・プロンプト・キーをログへ出さない [FACT:code functions/src/ai/log.ts:3]。招待の関数のログにメールを出さない（uid と状態だけ） [FACT:code functions/src/index.ts:204]。

## 2. 保護措置

| データ | Access Control | Logging | Encryption | Retention | Backup | Export | Delete |
|---|---|---|---|---|---|---|---|
| P2 アカウント | 本人・admin・条件つきで開発者 [FACT:code firestore.rules:140] | 変更は `updatedBy`・`updatedAt` [FACT:code firestore.rules:160] | Google の保存時暗号化 [INFERENCE] | 未決 [OPEN Q-202] | 未実装 [OPEN Q-207] | なし | Console の手作業だけ |
| P5 回答・要件定義書 | admin・担当の開発者・その案件のお客様 [FACT:code firestore.rules:482] | 承認の記録に写し | 同上 | 未決 [OPEN Q-202] | 未実装 | 要件定義書の PDF（画面） | Console の手作業だけ |
| P6 承認の記録 | 同上 [FACT:code firestore.rules:504]。横断の一覧は admin だけ [FACT:code firestore.rules:1072] | 自身が証跡 | 同上 | 未決（案件より長く残す案あり） | 未実装 | 履歴の CSV（画面） | 不可（不変） |
| P7 相談 | 同上 [FACT:code firestore.rules:630] | — | 同上 | 未決 | 未実装 | なし | Console の手作業だけ |
| P9 AI の下書き | admin・担当の開発者だけ（お客様は不可） [FACT:code firestore.rules:498] | 費用・回数 | 同上 | サイトマップ・デザインは 30 日。要件定義書は無期限 | 未実装 | なし | 期限削除（一部） |
| P14 CMS の画像 | admin・担当の開発者・その案件のお客様。`getDownloadURL` を使わない（恒久 URL を作らない）[FACT:code storage.rules:16] | — | Google の保存時暗号化 [INFERENCE] | 未決 | 未実装 | なし | `deleteCmsAsset` |
| P18 ピンの本文・記録 | 本文: admin・担当の開発者（所属を問わない）・その案件のお客様（依頼中・承認済みの間だけ）[FACT:code firestore.rules:567]。記録・回数: クライアントは誰も読めない（Rules に match なし。admin が Console で見る） | `designPinEvents`（誰が・いつ・何番を。本文なし） | Google の保存時暗号化 [INFERENCE] | 未決（自動削除なし）[OPEN Q-213] | 未実装 [OPEN Q-207] | なし | 画面の削除（Hard delete・誰でも）。記録は Console の手作業だけ |
| P11 営業提案 | 作った管理者本人だけ [FACT:code firestore.rules:1088] | `present.delete` に uid と runId [FACT:code functions/src/present/delete.ts:27] | 同上 | 48 時間 | なし | PDF（画面） | TTL・手動削除 |

## 3. 外部送信

| 送信先 | 送るデータ | 個人情報を含むか | 匿名化・除去 | 先方で保存/学習されるか | 同意・判断の記録 |
|---|---|---|---|---|---|
| Anthropic（要件定義書の AI 下書き。`AI_REQUIREMENTS_MODE=internal`・allowlist の案件だけ [FACT:code functions/.env.afro-cms-4a6ff:2] [FACT:code functions/src/ai/flags.ts:4]） | ヒアリング回答・現行サイトの本文（`siteText`）・サイトのホスト名・競合のホスト名 [FACT:code functions/src/ai/generateDraft.ts:81] [FACT:code functions/src/ai/generateDraft.ts:85] [FACT:code functions/src/ai/generateDraft.ts:143] | **含みうる**（自由記述の氏名・住所、サイトに載る人名） | `redactText`（URL・メール・電話・郵便番号） [FACT:code functions/src/ai/shared/redact.ts:25] ＋登録済みの名前のマスク [FACT:code functions/src/ai/generateDraft.ts:71]。氏名・住所の一般的な除去はしない | Anthropic の規約による。**この資料では未確認** | **法務の判断の記録なし**（`AI-SCOPE: requirements` が無い。`docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md` §2） [OPEN Q-201] |
| Anthropic（サイトマップの AI。`AI_SITEMAP_MODE=off` [FACT:code functions/.env.afro-cms-4a6ff:7]） | 要件定義書の本文・回答・ナビの文字・パス | 含みうる | `redactText`＋裸のドメインの除去＋登録済みの名前のマスク＋個人情報らしいパスの段を `redacted` に [FACT:code functions/src/ai/sitemapPayload.ts:74] [FACT:code functions/src/ai/sitemapPayload.ts:117] | 同上 | 法務の判断なし（`off` なので今は送らない） |
| Anthropic（デザインの AI 文言。`AI_DESIGN_MODE=off` [FACT:code functions/.env.afro-cms-4a6ff:10]） | 要件定義書の要約・サイトマップ・デザインの回答 | 含みうる | 同上（裸のドメイン・登録済みの名前） [FACT:code functions/src/ai/designPayload.ts:42] | 同上 | 法務の判断なし（`off`） |
| Anthropic・Google Stitch（営業提案。`PRESENT_AI_MODE=on` [FACT:code functions/.env.afro-cms-4a6ff:16]） | 見込み客のサイトの要約（outline）・ヒアリング回答・新設サイトの追加情報（最大 4,000 字）・スタイルの補足。Stitch へは検査済みの要約と outline の一部だけ | **含みうる**（見込み客のサイトの人名、追加情報の氏名・住所） | `redactText` だけ（保存時に追加情報とスタイルの補足 [FACT:code functions/src/present/request.ts:139] [FACT:code functions/src/present/request.ts:236]、送信時にもう一度 [FACT:code functions/src/present/prompts.ts:143]）。**裸のドメイン・登録済みの名前の処理はこの経路に無い**（`docs/design/AI_SEND_REDACTION_POLICY.md` §4。残余の受容はユーザー確認待ち） [OPEN Q-206] | Stitch の学習・保持は**未確認**。Stitch 側のプロジェクトは削除できない | ユーザーの判断（2026-12-02。`AI_REQUIREMENTS_LEGAL_CLEARANCE.md` §1）。**0.63.0 の追加情報を含めてよいかは未判断**（同 §1.1） [OPEN Q-204] |
| Anthropic（**サイト診断**。`AI_DIAGNOSIS_MODE=off` [FACT:code functions/.env.afro-cms-4a6ff:22]。今は送らない） | お客様の公開サイトのページ（相対パス・title・description・見出し・ナビ・本文。トップ＋最大 4 ページ）と基本チェックの結果。ホスト名・画像・ヒアリング回答・アカウントは送らない [FACT:code functions/src/ai/diagnosisPayload.ts:3] | **含みうる**（スタッフ紹介の人名・口コミ） | `redactText`→裸のドメインの除去→登録済みの名前のマスク。名前の一覧が読めないときは AI を呼ばない [FACT:code functions/src/ai/diagnosisPayload.ts:61] [FACT:code functions/src/ai/diagnosisPayload.ts:6] | 同上（未確認） | **法務の判断の記録なし**。internal 以上は deploy の関門が `AI-SCOPE: diagnosis` を要求 [FACT:code scripts/deploy-firebase.mjs:429]。**LEGAL REVIEW REQUIRED** [OPEN Q-586] |
| お客様の公開サイト（**診断の取得**。AI が off でも基本チェックのため取得） | HTTP の取得（当社サーバーから） | 送らない（取得だけ） | robots.txt の全体拒否なら取得をやめる [FACT:code functions/src/diagnosis/site.ts:36] | — | — |
| AWS（S3・CloudFront。お客様の公開サイト。**本番は未設定**） | 公開を承認したページの HTML・画像 | 含みうる（公開を意図した内容） | — | **AFRO の AWS アカウント（1 つ）**に全お客様のサイトを置く。サイトごとに別のバケット・配信・書き込みロール [DECISION: ユーザー 2026-12-10・`AWS_PUBLISH_INFRA_PLAN.md` §1.1・§9 D-1（ブランチ docs/aws-publish-infra）] | 公開の責任（景表法・肖像権ほか）は **LEGAL REVIEW REQUIRED**（設計時の脅威モデル §6）。AFRO がお客様のサイトの内容（人物写真を含みうる）を預かる形になるため、委託の扱いも **LEGAL REVIEW REQUIRED** [OPEN Q-590] |
| 見込み客・お客様のサイト（取得） | HTTP の取得（当社サーバーから） | 送らない（取得だけ） | robots.txt の拒否を守る（要件定義書の確認） [FACT:code functions/src/ai/site/checks.ts:143] | — | — |
| Google（Firebase のログ・Auth） | 運用ログ | 含みうる（IP 等） | — | Google の規約による [INFERENCE] | 未確認。Auth の保存場所も未確認（`DATA_RETENTION_DRAFT.md` §0 #3） [OPEN Q-210] |

**AWS に残るもの**（設計。AWS は未構築のため実物は未確認。`AWS_PUBLISH_INFRA_PLAN.md` §2.2・§2.3。食い違い一覧 #16）: ①**操作の記録（CloudTrail）**: アフロの担当者の識別名・接続元 IP・操作内容。**90 日間は誰も消せない**（D-9）②**サイトへの書き込みの記録**（データイベント）: 書いたファイル名（ページ名）と日時（D-7）③**古い版**: 公開を取り消した・上書きしたページと画像は 30 日残る（外からは見えない。Q-589 決定）④置き場所は東京リージョン。配信のキャッシュは国内外の拠点に一時的に残る。削除を頼まれたときは古い版も手で消す（runbooks §2.8）。①を個人情報の扱いとしてどう説明するかは **LEGAL REVIEW REQUIRED**（Q-590 とあわせて確認）。

**デザインのピンの本文は外部へ送らない**（AI・メール・PDF・プレゼンのどれにも入れない。AI の入力を組む `functions/src/ai/**` は型の import 以外で `designPins` を参照しない。grep で確認）。

**メールの送信**: 招待のパスワード設定メールは Firebase Auth の仕組み（`docs/TODO.md:54`）。アプリ独自のメール送信のコードは無い（grep で確認）。
**分析ツール（Analytics）**: 使っていない（`firebase/analytics` の参照 0 件。grep で確認）。

## 4. 同意・説明

| 何を | どこでどう示しているか |
|---|---|
| AI へ送ること | 営業提案の新設サイトの入力欄の下に「AI（Anthropic・Google）へ送られる」「氏名・電話番号・メールアドレスや社外秘の情報は入れない」（`AI_REQUIREMENTS_LEGAL_CLEARANCE.md` §1.1 の記録。画面のコードは未確認） [INFERENCE] |
| ピンの本文が相手にも見えること | 吹き出しに「お客様にも表示されます」／「アフロにも表示されます」[FACT:code src/features/design/pins/pinText.ts:112]。個人情報を書かない旨の注意は無い [INFERENCE: pinText.ts に該当の文言なし] |
| ヒアリング・相談で個人情報を書かない | 入力欄の注意書き（`AI_SEND_REDACTION_POLICY.md` §3.1 案 E「既に実装済み」） [INFERENCE] |
| プライバシーポリシー・利用規約 | **アプリの中に見当たらない**（live の画面のルートに該当なし。`src/live/LiveApp.tsx` の route 一覧で確認） [OPEN Q-205] |

## 5. ユーザー削除時の扱い（現状）

| 対象 | 方式（現状） | 法定保存の要否 |
|---|---|---|
| Profile（`accounts`） | アプリでは無効化だけ（Soft）。削除は Console の手作業 [FACT:code firestore.rules:161] | **LEGAL REVIEW REQUIRED** |
| Auth のアカウント | Console の手作業。招待の取り消し時だけ関数が削除 [FACT:code functions/src/index.ts:221] | 同上 |
| 招待 | Console の手作業 [FACT:code firestore.rules:203] | 同上 |
| Files / Images | CMS の画像は Storage（P14）。アカウントを消しても画像は案件に残る（アップロードした人の uid はパスと記録に残る）[INFERENCE]。営業提案の画像は data: で `presentRuns` に入り、TTL で消える | **LEGAL REVIEW REQUIRED**（人物写真） |
| CMS の公開の記録（`cmsEvents`） | **消せない（Retain）**。操作した人の uid が残る | 同上 |
| 公開サイト（AWS） | 公開を取り消すと S3 から消す（`DeleteObject`）[FACT:code functions/src/cms/publish/aws.ts:149]。CDN のキャッシュは無効化で消す | — |
| Messages（相談） | Console の手作業。投稿者名が本文と一緒に残る | 同上 |
| 承認の記録（氏名・メール） | **消せない（Retain）** [FACT:code firestore.rules:506] | **LEGAL REVIEW REQUIRED**（合意の証拠として残すか、氏名を置き換えるか） |
| 案件の担当 uid | 残る（uid だけ） | — |
| AI Data（`aiDrafts`） | サイトマップ・デザインは期限削除。要件定義書は残る | 同上 |
| AI Data（外部） | Anthropic・Stitch へ送った内容は当社から消せない（Stitch は削除 API なし。`AI_REQUIREMENTS_LEGAL_CLEARANCE.md` §1） | LEGAL REVIEW REQUIRED |
| デザインのピン（本文） | 誰でも画面で消せる（Hard delete。本文は残らない）。アカウントを消しても本人が書いたピンは案件に残る（ピンに uid は無いので、誰が書いたかは記録 `designPinEvents` の uid・氏名でだけ分かる）[INFERENCE] | **LEGAL REVIEW REQUIRED** |
| ピンの操作の記録（`designPinEvents`。uid・氏名） | **アプリからは消せない**（Console の手作業だけ） | 同上 |
| Analytics ID / Notification Token | 該当なし（使っていない） | — |

削除の手順と期間の案は `docs/design/DATA_RETENTION_DRAFT.md`（たたき台・未決）。[OPEN Q-202]

## 6. Export / Portability

必要か: **[OPEN Q-205]** — 理由: 本人からの開示請求への対応方法が決まっていない。いま画面にある書き出しは要件定義書の PDF と承認履歴の CSV だけ [INFERENCE]。月 1 回の JSON バックアップは決定済みだが未実装（`DATA_RETENTION_DRAFT.md` §0 #8） [OPEN Q-207]。

## 7. 法規制

| 項目 | 判断 |
|---|---|
| 該当しうる領域 | CMS の公開（景表法・著作権・肖像権・職業安定法）・診断の公開サイトの国外 AI への送信（設計時の脅威モデル §6）／ 個人情報保護法（委託・外国にある第三者への提供。米国の AI 事業者へ送る）／ 見込み客のサイトの取得・加工（著作権）／ 新設サイトの求人・製品の表示（職業安定法・景品表示法。`AI_REQUIREMENTS_LEGAL_CLEARANCE.md` §1.1）／ 承認・代理承認の効力（`docs/TODO.md:27`・`:34`）。医療・金融・子供・生体・位置の情報は扱う設計ではない [INFERENCE] |
| **LEGAL REVIEW REQUIRED か** | **はい**。確認したいこと: ① 要件定義書の AI でヒアリング回答を Anthropic へ送ってよいか（Q-201）② 保存期間・削除の義務（Q-202）③ 営業提案の追加情報の送信（Q-204）④ プライバシーポリシーの要否と記載（Q-205）⑤ 承認の記録の氏名を残す期間 ⑥ お客様の公開サイトを AFRO の AWS アカウントで預かることの委託の扱い（Q-590）⑦ デザインのピンの本文（お客様が書く自由記述）の保存期間・自動削除をしないこと・操作の記録の氏名を残す期間（Q-213） |

**AI はここで法的結論を出さない。**

## 8. 判定

**LEGAL REVIEW REQUIRED**（security-engineer の現状評価。承認ではない）。

技術的な保護（権限・ログ・送信前の除去）は社内利用の範囲で概ね揃っている [INFERENCE]。お客様の実データを外部 AI へ送る運用、保存期間、削除・開示の手順は、法務の確認とユーザーの決定が要る。

### ドキュメントと実装のずれ（作業メモが古い箇所）

| 資料 | 書いてあること | 今のコード |
|---|---|---|
| `docs/design/DATA_RETENTION_DRAFT.md` §0 #5 | 自動で消す仕組みは無い（Spark プラン） | `purgeAiDraftOutputs` が毎日動く [FACT:code functions/src/ai/index.ts:214]。営業提案は TTL [FACT:code functions/src/present/request.ts:182] |
| 同 §0 #6 | ヒアリング回答を外部 AI 会社へ渡すことは無い | 要件定義書の AI が `internal` で Anthropic へ送る [FACT:code functions/.env.afro-cms-4a6ff:2] |
| 同 §1 | データは D1〜D9 | `aiDrafts`・`aiUsage`・`presentRuns`・相談・タスク・スケジュール等が増えている（本書の §1） |
| `docs/design/AI_SEND_REDACTION_POLICY.md` §1 | サイトマップは裸のドメインを送る・`currentSite.hostname` を送る | 裸のドメインを除去し、パスの段も伏せる [FACT:code functions/src/ai/sitemapPayload.ts:74] [FACT:code functions/src/ai/sitemapPayload.ts:117]（§1 は 2026-11-30 時点の表） |

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-201 | BLOCKER（お客様の実データを送る前） | 要件定義書の AI でヒアリング回答を Anthropic へ送ることの法務判断 | A: 法務の判断を得て `AI-SCOPE: requirements` を記録（推奨）／B: 判断まで試験用の案件だけに限る。**LEGAL REVIEW REQUIRED** | §3。`functions/.env.afro-cms-4a6ff:2` |
| Q-202 | IMPORTANT | アカウント・回答・承認の記録・相談の保存期間と削除の方法 | `DATA_RETENTION_DRAFT.md` §2 の案 A/B/C から選ぶ（たたき台は案 B）。**LEGAL REVIEW REQUIRED** | §1・§5。`docs/TODO.md:98` |
| Q-203 | IMPORTANT | 要件定義書の AI の生出力（`aiDrafts/requirements`）を期限で消すか | A: サイトマップ・デザインと同じく期限削除の対象にする（推奨。日数は Q-202 と合わせる）／B: 案件と同じ期間残す | `functions/src/ai/purge.ts:3`・`:16`。`docs/TODO.md:24` |
| Q-204 | IMPORTANT | 営業提案の新設サイトの追加情報（最大 4,000 字）を外部 AI へ送ることの法務判断 | A: 判断を得て記録（推奨）／B: 判断まで実在のお客様の情報を入れない運用。**LEGAL REVIEW REQUIRED** | `AI_REQUIREMENTS_LEGAL_CLEARANCE.md` §1.1 |
| Q-205 | IMPORTANT | プライバシーポリシー・利用規約の掲示と、本人からの開示・削除の依頼の窓口 | A: アプリにポリシーへのリンクと窓口を置く（推奨）／B: 契約書で扱う。**LEGAL REVIEW REQUIRED** | §4・§6 |
| Q-206 | NON-BLOCKING | 営業提案の経路で、登録済みの名前のマスク・ローマ字の人名の検出が無い残余を受容するか | A: 受容（`AI_SEND_REDACTION_POLICY.md` §4 の SE 推奨）／B: present 経路にもマスクを足す | `functions/src/present/prompts.ts:143` |
| Q-207 | IMPORTANT | 月 1 回の JSON バックアップ（決定済み・未実装）をどうするか | A: 実装して保存先と世代を決める（推奨）／B: Firestore の管理されたバックアップ（費用が増える。ユーザー確認） | `DATA_RETENTION_DRAFT.md` §0 #8 |
| Q-586 | BLOCKER（診断の AI を internal 以上にする前） | 公開サイトの本文（登録されていない人名を含みうる）を Anthropic へ送ることの法務判断 | A: 法務の判断を得て `AI-SCOPE: diagnosis` を記録（推奨）／ B: off のまま基本チェックだけ。**LEGAL REVIEW REQUIRED** | §3。`scripts/deploy-firebase.mjs:429` |
| Q-587 | NON-BLOCKING | DryRun の出力（Storage `cms-dryrun/`）を期限で消すか | A: GCS のライフサイクル規則で一定日数後に消す（推奨）／ B: 残す | アプリに削除のコードが見つからない（grep `cms-dryrun`）。設計メモ `docs/design/LIVE_STAGES_5_8_DATA.md` の保存期間の表は `cms-dryrun/` を 30 日 [TARGET]・`cms-uploads/` を 1 日の GCS ライフサイクル規則で消す計画。本番に規則が登録されたかは未確認（CHANGELOG の本番記録に記載が見つからない） |
| Q-588 | IMPORTANT | CMS の画像（人物写真）・公開の記録（`cmsEvents`）の保存期間と、アカウント削除時の扱い | Q-202 と同じ案から選ぶ。**LEGAL REVIEW REQUIRED** | §1 P14・P15、§5 |
| Q-590 | IMPORTANT（AWS の配信を始める前） | お客様の公開サイト（HTML・画像。人物写真を含みうる）を **AFRO の AWS アカウント**で預かる（D-1）。個人情報保護法上の委託の扱い、お客様との契約に書くこと（預かる範囲・再委託先としての AWS・事故時の連絡・契約終了時の削除・古い版 30 日と操作の記録 90 日が残ること） | 法務の判断を得て契約書・本書 §3 に記録（推奨）。**LEGAL REVIEW REQUIRED** | §3 |
| Q-213 | IMPORTANT（実際のお客様がピンを使う前） | デザインのピンの本文（お客様・スタッフの自由記述。個人名が入りうる）を自動では消さず、画面の削除（Hard delete）だけで消す扱いでよいか。操作の記録 `designPinEvents`（uid・氏名）をいつまで残すか | A: Q-202 の保存期間の判断にまとめる（推奨）／ B: ピンだけ先に期限削除を作る。**LEGAL REVIEW REQUIRED**（AI は結論を出さない） | §1 P18・§5。ユーザー決定 12-11（この記載を足す。PLAN_DESIGN_PINS NC-2） |
| Q-210 | NON-BLOCKING | Firebase Auth のデータの保存場所（国）の確認 | 公開資料で確認して記録（推奨） | `DATA_RETENTION_DRAFT.md` §0 #3 |

## 変更履歴

| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 新規作成（全節） | 正式資料化（現状調査） | — | — |
| 2026-12-10 | 0.2.0 | §1 P14〜P17・§2・§3（診断・AWS）・§5・§7 | 段階 5〜8 の本番反映に追従 | — | — |
| 2026-12-10 | 0.2.1 | §3（AWS の置き場）・§7・未決定事項（Q-590） | AWS は「お客様のアカウント」から「AFRO の単一アカウント」へ（ユーザー決定 D-1） | — | — |
| 2026-12-10 | 0.2.2 | §3（AWS に残るもの）・Q-590 | 食い違い一覧 #16 | — | — |
| 2026-12-11 | 0.3.0 | §1 P18・§2・§3・§4・§5・§7・Q-213（デザインのピンの本文） | ユーザー決定 12-11（PLAN_DESIGN_PINS NC-2）。法的な結論は出さない（LEGAL REVIEW REQUIRED） | — | — |
