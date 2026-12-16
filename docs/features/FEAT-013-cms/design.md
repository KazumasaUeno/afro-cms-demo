---
doc_id: DOC-DSN-FEAT013
doc_type: detailed-design
title: CMS 運用（段階7）詳細設計書
features: [FEAT-013]
version: 0.1.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-10
updated: 2026-12-10
related: [DOC-REQ-FEAT013, DOC-UTS-FEAT013, DOC-DB-SYSTEM, DOC-PERM-SYSTEM]
code: [functions/src/cms/**, functions/src/shared/cms/**, src/live/cms.ts, src/live/cmsActions.ts, src/live/cmsIds.ts, src/live/pages/LiveCmsPage.tsx, src/live/pages/LivePublishApprovalsPage.tsx, src/live/pages/LiveCms/**, firestore.rules#cms, storage.rules, firestore.indexes.json#cms]
tests: [tests/unit/stg58Cms*.test.mjs, tests/unit/stg58Publish.test.mjs, tests/unit/stg58SharedCms.test.mjs, tests/unit/stg58UiCms.test.mjs, tests/functions/stg58-cms-emu.test.mjs, tests/rules/stg58-stage0.test.mjs, tests/storage/stg58-storage.test.mjs]
prs: []
superseded_by: null
---
# CMS 運用（段階7）詳細設計書

> 計画メモ: [`LIVE_STAGES_5_8_DATA.md`](../../design/LIVE_STAGES_5_8_DATA.md) §2〜§6・脅威モデル [`2026-12-09-stages58-threat-model.md`](../../reviews/2026-12-09-stages58-threat-model.md)（ST-xx）・[`RUNBOOK_CMS.md`](../../operations/RUNBOOK_CMS.md)。本書はコードの現状（2026-12-10、HEAD 09742db）。

## 1. 概要
| 項目 | 値 |
|---|---|
| 対象要件 | FR-013-01〜56 ／ AC-FEAT013-01〜18（[DOC-REQ-FEAT013](requirements.md)） |
| 範囲 | 含む: ページ・お知らせの保存と状態の変更、公開承認、画像、配信（DryRun／AWS）、予約の自動実行 ／ 含まない: フォーム・素材ドライブ（live に無い）、段階の判定そのもの（FEAT-011） |
| サーバー処理 | Cloud Functions 9 本（東京リージョン）。書き込みはすべて Admin SDK。クライアントは読むだけ [FACT:code functions/src/cms/index.ts:3] [FACT:code functions/src/cms/common.ts:17] |
| 外部への書き込み | AWS S3（PutObject・DeleteObject）と CloudFront（CreateInvalidation）。両方の条件が揃ったときだけ（§7） [FACT:code functions/src/cms/publish/aws.ts:127] [FACT:code functions/src/cms/publish/aws.ts:149] [FACT:code functions/src/cms/publish/aws.ts:157] |

## 2. 画面
| ルート | 画面 | 役割 | 根拠 |
|---|---|---|---|
| /cms・/cms/news | LiveCmsPage（編集。公開系は代理の理由を聞く） | admin | [FACT:code src/live/LiveApp.tsx:92] |
| /dev/cms・/dev/news | 同上（公開メニューを出さない） | developer | [FACT:code src/live/LiveApp.tsx:112] |
| /portal/pages・/portal/news | 同上 | client | [FACT:code src/live/LiveApp.tsx:120] |
| /portal/publish | LivePublishApprovalsPage（承認待ち・承認・差し戻し・記録） | client | [FACT:code src/live/LiveApp.tsx:122] |

- 見た目は demo と同じ部品（CmsEditorView・InspectorView・ImagePickerDialogView・PreviewDialogView・PublishApprovalsView）に live の値と操作を渡す [FACT:code src/live/pages/LiveCmsPage.tsx:290]
- プレビュー・比較はサーバーが配信に使うのと同じ renderCmsHtml の出力だけを見せる [FACT:code src/live/pages/LiveCmsPage.tsx:277] [FACT:code src/live/pages/LivePublishApprovalsPage.tsx:122]
- 書き込みは 1 本ずつ順に送る（保存 → 承認依頼のように前の結果の editSeq を使う） [FACT:code src/live/pages/LiveCmsPage.tsx:107]
- 作成は画面の仮 ID で始め、保存の応答の pageId へ付け替える（サーバーが requestId から ID を決める） [FACT:code src/live/pages/LiveCmsPage.tsx:194] [FACT:code functions/src/cms/callables.ts:125]
- 公開先の設定・再送・手動実行・画像の削除の画面は無い（[OPEN Q-521]）

## 3. 部品
| ID | 部品 | 役割 | 根拠 |
|---|---|---|---|
| DSN-FEAT013-01 | functions/src/cms/callables.ts | callable・Tasks・Scheduler の入口、呼び出し者の解決（loadCaller）、TX（readBundle → plan → applyPlan） | [FACT:code functions/src/cms/callables.ts:50] [FACT:code functions/src/cms/callables.ts:73] [FACT:code functions/src/cms/callables.ts:85] |
| DSN-FEAT013-02 | functions/src/cms/save.ts | 保存の計画（純関数。検査・版・記録） | [FACT:code functions/src/cms/save.ts:36] |
| DSN-FEAT013-03 | functions/src/cms/transition.ts | 状態の変更の計画（純関数。権限・遷移・記録・配信の仕事） | [FACT:code functions/src/cms/transition.ts:63] |
| DSN-FEAT013-04 | functions/src/cms/tick.ts | 予約の到来・再試行の間隔・手動実行の計画 | [FACT:code functions/src/cms/tick.ts:19] [FACT:code functions/src/cms/tick.ts:29] |
| DSN-FEAT013-05 | functions/src/cms/deliver.ts | 1 件の配信（HTML の組み立て・画像・無効化） | [FACT:code functions/src/cms/deliver.ts:20] |
| DSN-FEAT013-06 | functions/src/cms/publish/*（index・dryrun・aws・keys） | 公開先の切り替え・DryRun・AWS・キーの検査 | [FACT:code functions/src/cms/publish/index.ts:39] |
| DSN-FEAT013-07 | functions/src/cms/image.ts | 画像の検査と WebP への作り直し（sharp） | [FACT:code functions/src/cms/image.ts:16] |
| DSN-FEAT013-08 | functions/src/shared/cms/*（doc・layout・slug） | 本文の許可リスト・HTML 化・レイアウト・スラッグ。src 側が正の生成物（手で直さない） | [FACT:code functions/src/shared/cms/doc.ts:1] |
| DSN-FEAT013-09 | src/live/cms.ts・cmsIds.ts | 画面の純関数（出せる操作・承認の引数・代理・ID の付け替え・記録の文言） | [FACT:code src/live/cms.ts:13] [FACT:code src/live/cmsIds.ts:63] |
| DSN-FEAT013-10 | src/live/pages/LiveCms/useCmsData.ts | 読み取り（ページ 200 件・本文・公開版・版 30・画像 300 件・記録 8 件） | [FACT:code src/live/pages/LiveCms/useCmsData.ts:39] [FACT:code src/live/pages/LiveCms/useCmsData.ts:40] |

## 4. 処理フロー（書き込み）
| ID | 操作 | 書く文書（同じ TX） | 根拠 |
|---|---|---|---|
| DSN-FEAT013-20 | saveCmsPage | cmsPages/{id}（メタ・editSeq+1・status draft）＋ body/draft ＋ versions/{seq}（50 超は最古を削除）＋ cmsSlugs の鍵（変わったとき）＋ 承認待ち・予約からの保存なら cmsEvents 1 件と reviewCount | [FACT:code functions/src/cms/callables.ts:107] [FACT:code functions/src/cms/callables.ts:112] [FACT:code functions/src/cms/callables.ts:156] [FACT:code functions/src/cms/callables.ts:119] |
| DSN-FEAT013-21 | transitionCmsPage | page ＋（公開なら）body/published と publishJobs ＋ versions ＋ cmsEvents（主 1 件・予約の取り消し 1 件）＋ reviewCount。TX の後で配信タスクを積む（失敗は WARN だけ。cmsTick が拾う） | [FACT:code functions/src/cms/callables.ts:110] [FACT:code functions/src/cms/callables.ts:117] [FACT:code functions/src/cms/callables.ts:118] [FACT:code functions/src/cms/callables.ts:196] [FACT:code functions/src/cms/callables.ts:522] |
| DSN-FEAT013-22 | 記録の ID | 決定的（例 {page}-v{reviewSeq}-submit・{page}-p{publishSeq}-publish・{page}-e{eventSeq}-schedule）。同じ ID の 2 回目は同じ中身なら重複として何も書かず、違えば conflict | [FACT:code functions/src/cms/transition.ts:102] [FACT:code functions/src/cms/callables.ts:93] [FACT:code functions/src/cms/callables.ts:97] |
| DSN-FEAT013-23 | finalizeCmsAsset | 受け口を読む → WebP を cms/{pid}/assets/{assetId}/main.webp へ → cmsAssets/{assetId} を create → 受け口を削除。失敗時は両方を消す | [FACT:code functions/src/cms/callables.ts:218] [FACT:code functions/src/cms/callables.ts:224] [FACT:code functions/src/cms/callables.ts:227] [FACT:code functions/src/cms/callables.ts:236] |
| DSN-FEAT013-24 | deleteCmsAsset | 使っているページが無いことを確かめ、Storage の画像フォルダと cmsAssets を削除 | [FACT:code functions/src/cms/callables.ts:252] [FACT:code functions/src/cms/callables.ts:254] |
| DSN-FEAT013-25 | setPublishTarget | レイアウト HTML を検査して cms/{pid}/layout/{sha256}.html へ置く → publishTargets/{pid} を保存（aws は verifying）→ aws なら疎通確認の仕事を積む | [FACT:code functions/src/cms/callables.ts:279] [FACT:code functions/src/cms/callables.ts:283] [FACT:code functions/src/cms/callables.ts:291] [FACT:code functions/src/cms/callables.ts:293] |
| DSN-FEAT013-26 | retryPublish | failed の仕事を queued・attempts 0・retries+1 に戻して積む | [FACT:code functions/src/cms/callables.ts:315] |

## 5. 状態遷移
```mermaid
stateDiagram-v2
  [*] --> draft: 作成（保存）
  draft --> review: requestReview
  review --> draft: withdrawReview／reject／保存
  review --> published: approvePublish（見た版だけ）／publish
  draft --> published: publish（お客様・管理者代理）
  draft --> scheduled: schedule（5 分後〜366 日後）
  review --> scheduled: schedule
  scheduled --> draft: cancelSchedule／保存／restore／到来時に条件外（scheduledCancelled）
  scheduled --> published: 到来（cmsTick・scheduledPublish）
  published --> draft: 保存（公開版は残る）／unpublish（公開版を消す）
  draft --> [*]: delete（公開版なし・トップでない）
```
- 遷移と権限の正は transition.ts の switch [FACT:code functions/src/cms/transition.ts:96]。hasPublished は status と別に持ち、「下書きだが公開版あり」を表す [FACT:code functions/src/cms/transition.ts:46]
- 配信の仕事の状態: queued → running（lease 10 分）→ delivered／dryrun／failed／superseded [FACT:code functions/src/cms/callables.ts:33] [FACT:code functions/src/cms/callables.ts:418] [FACT:code functions/src/cms/callables.ts:422]

## 6. DB・Storage（定義の正は [database.md](../../system/database.md)）
| ID | 対象 | 中身 | 誰が読めるか |
|---|---|---|---|
| DSN-FEAT013-40 | projects/{pid}/cmsPages/{pageId} ＋ body/{draft\|published} ＋ versions/{seq6 桁} | メタ・本文・公開版・版 | 案件を読める人 [FACT:code firestore.rules:572] |
| DSN-FEAT013-41 | projects/{pid}/cmsAssets/{assetId} | 画像のメタ（名前・大きさ・パス・sha256・作成者） | 案件を読める人 [FACT:code firestore.rules:590] |
| DSN-FEAT013-42 | projects/{pid}/cmsEvents/{id} | 操作の記録（操作者の名前・メール・役割・draftHash・代理の理由・コメント） | 案件を読める人。書き込みは誰も不可 [FACT:code firestore.rules:596] [FACT:code firestore.rules:600] |
| DSN-FEAT013-43 | projects/{pid}/cmsSlugs/{type:slug} | スラッグの重複検査の鍵 | 誰も読めない [FACT:code firestore.rules:603] |
| DSN-FEAT013-44 | projects/{pid}/publishJobs/{jobId} | 配信の仕事 | admin・担当 [FACT:code firestore.rules:609] |
| DSN-FEAT013-45 | publishTargets/{pid} | 公開先（mode・aws の 5 項目・baseUrl・除外パス・レイアウトの場所） | admin・担当（list は admin） [FACT:code firestore.rules:1118] |
| DSN-FEAT013-46 | system/cmsTick | 全件再配信の最終時刻 | （Rules の該当は本書の範囲外） [FACT:code functions/src/cms/callables.ts:501] |
| DSN-FEAT013-47 | Storage cms-uploads/{pid}/{uid}/{uploadId} | 画像の受け口。本人・20MB・jpeg/png/webp・新規作成だけ。誰も読めない | [FACT:code storage.rules:19] [FACT:code storage.rules:20] |
| DSN-FEAT013-48 | Storage cms/{pid}/assets/・cms-dryrun/{pid}/・cms/{pid}/layout/ | 画像（案件を読める人）・DryRun の出力とレイアウト（admin・担当）。クライアントは書けない | [FACT:code storage.rules:31] [FACT:code storage.rules:36] [FACT:code storage.rules:40] |

- Index: 予約の到来（status＋scheduledAt）と仕事（state＋nextAttemptAt・state＋leaseUntil）は collection group、全件再配信は hasPublished の fieldOverride [FACT:code firestore.indexes.json:44] [FACT:code firestore.indexes.json:60] [FACT:code firestore.indexes.json:68] [FACT:code firestore.indexes.json:94]
- 版はページの 50 件、一覧の読み取りは上限つき（全件取得しない） [FACT:code functions/src/cms/common.ts:20] [FACT:code src/live/pages/LiveCms/useCmsData.ts:118]

## 7. 配信と秘密情報
- 実行の分離: 配信の 3 本（deliverCmsPublishTask・cmsTick・runCmsTickNow）だけが publisher のサービスアカウントで動き、ほかは functions 用のサービスアカウント。名前は環境（GCLOUD_PROJECT）から組む [FACT:code functions/src/cms/callables.ts:30] [FACT:code functions/src/cms/callables.ts:31] [FACT:code functions/src/cms/common.ts:58]
- AWS の認証: **長期の鍵を持たない**。実行中のサービスアカウントの ID トークンをメタデータサーバーから取り、STS AssumeRoleWithWebIdentity で 900 秒の一時資格情報を得る。audience は保存せず毎回 pid から組む [FACT:code functions/src/cms/callables.ts:531] [FACT:code functions/src/cms/publish/aws.ts:70] [FACT:code functions/src/cms/publish/aws.ts:76] [FACT:code functions/src/cms/publish/keys.ts:16]
- 公開先の値（region・bucket・prefix・distributionId・roleArn）は publishTargets に保存し、形式を許可リストで検査（audience・未知のキーは拒否） [FACT:code functions/src/cms/publish/index.ts:18] [FACT:code functions/src/cms/publish/index.ts:20]
- 総スイッチ: 環境変数 CMS_PUBLISH_MODE。リポジトリの functions 環境ファイルにこのキーは無い（キー名を grep して確認）＝既定の DryRun [FACT:code functions/src/cms/publish/index.ts:40] [OPEN Q-522]
- AWS SDK は aws.ts の動的 import だけで読む（関数の起動時に読まない） [FACT:code functions/src/cms/publish/aws.ts:21]
- 書き込みの安全: キーは news/・_cms/・p/ の下だけ、Content-Type は 3 種だけ、ACL は使わない、古い公開で新しい公開を上書き・削除しない（S3 のメタデータ cms-publish-seq と条件付き PutObject）、無効化は 5 パスまで [FACT:code functions/src/cms/publish/keys.ts:29] [FACT:code functions/src/cms/publish/keys.ts:87] [FACT:code functions/src/cms/publish/aws.ts:120] [FACT:code functions/src/cms/publish/aws.ts:125] [FACT:code functions/src/cms/publish/keys.ts:82]
- ログはキーと pid のハッシュだけ（本文・キーそのものを出さない） [FACT:code functions/src/cms/publish/aws.ts:98]
- 疎通確認（verify）は S3 の _cms/verify.txt を HEAD・削除する（外部への書き込みを伴う） [FACT:code functions/src/cms/deliver.ts:35]
- エミュレータの安全弁: Functions エミュレータで Storage エミュレータが無いと Storage への接続を止める（本物へ出ない） [FACT:code functions/src/cms/storageGuard.ts:8] [FACT:code functions/src/cms/bucket.ts:6]
- App Check は callable で無効（全体の導入まで保留。認証・メール確認・担当・段階はサーバーで検査） [FACT:code functions/src/cms/callables.ts:28] [FACT:code functions/src/cms/callables.ts:30]

## 8. 競合・二重送信・再試行
- 保存・状態の変更は editSeq の一致、承認は draftHash（title・本文・SEO・カバーの正規化 JSON の sha256）の一致も見る [FACT:code functions/src/cms/save.ts:48] [FACT:code functions/src/cms/transition.ts:118] [FACT:code functions/src/cms/hash.ts:13]
- 保存の再送は requestId で検出、記録・仕事は決定的 ID で二重作成しない [FACT:code functions/src/cms/save.ts:43] [FACT:code functions/src/cms/callables.ts:99]
- タスクの ID は {jobId}-a{attempts}(-r{retries})。Cloud Tasks の再試行は 1 回、同時 5 本。再試行は cmsTick（15 分ごと・100 件と 50 件で区切る）が拾う [FACT:code functions/src/cms/callables.ts:514] [FACT:code functions/src/cms/callables.ts:432] [FACT:code functions/src/cms/callables.ts:443]
- lease 切れの回復も 1 回の失敗に数え、8 回で止める [FACT:code functions/src/cms/callables.ts:373] [FACT:code functions/src/cms/tick.ts:15]

## 9. エラー処理
- サーバーは CmsError を HttpsError へ写し、メッセージは固定の reason だけ（入力の値を入れない） [FACT:code functions/src/cms/callables.ts:37]
- 画面の文言は cmsErrors.ts、競合は専用の文言 [FACT:code src/live/pages/LiveCms/cmsErrors.ts:14] [FACT:code src/live/pages/LiveCmsPage.tsx:33]
- 配信の例外は deliver-error として再試行に回す。仕事と page.deliveryState に結果を書く（画面に出す所は無い） [FACT:code functions/src/cms/callables.ts:409] [FACT:code functions/src/cms/callables.ts:425]

## 10. live と demo の違い
| 項目 | demo | live |
|---|---|---|
| 保存先 | DemoStore（localStorage） | Firestore・Storage（§6） |
| 公開 | 状態の変更だけ | 公開版の固定と配信（DryRun／AWS） |
| 予約公開 | 状態だけ（自動で公開しない） | cmsTick が 15 分ごとに公開 |
| 管理者 | 画面なし | 編集・代理 |
| 画像 | 縮小 JPEG を本文に埋め込み | Storage の WebP を ID で参照 |
| フォーム・素材ドライブ | あり | 無し |

## 未決定事項
本書固有の未決定事項は無い（[DOC-REQ-FEAT013 の未決定事項](requirements.md#未決定事項) Q-520〜Q-530 を参照。特に Q-521・Q-522・Q-530 が本書の §2・§7 に関わる）。

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-10 | 0.1.0 | 初版（live の現状調査） | 正式資料化 | | |
