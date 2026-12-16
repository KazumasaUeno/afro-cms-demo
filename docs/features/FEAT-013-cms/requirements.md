---
doc_id: DOC-REQ-FEAT013
doc_type: requirements-spec
title: CMS 運用（段階7）要件定義書
features: [FEAT-013]
version: 0.2.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-DSN-FEAT013, DOC-UTS-FEAT013, DOC-REQ-FEAT010, DOC-REQ-FEAT011, DOC-REQ-FEAT014, DOC-PERM-SYSTEM, DOC-DB-SYSTEM]
code: [functions/src/cms/**, functions/src/shared/cms/**, src/live/cms.ts, src/live/cmsActions.ts, src/live/cmsIds.ts, src/live/pages/LiveCmsPage.tsx, src/live/pages/LivePublishApprovalsPage.tsx, src/live/pages/LiveCms/**, src/features/cms/**, firestore.rules#cms, storage.rules]
tests: [tests/unit/stg58Cms*.test.mjs, tests/unit/stg58Publish.test.mjs, tests/unit/stg58SharedCms.test.mjs, tests/unit/stg58UiCms.test.mjs, tests/functions/stg58-cms-emu.test.mjs, tests/rules/stg58-stage0.test.mjs, tests/storage/stg58-storage.test.mjs]
prs: []
superseded_by: null
---
# CMS 運用（段階7）要件定義書（FEAT-013）

> **本書は live 版（Firebase）のコードの現状**（2026-12-10、基準 HEAD 09742db）。0.1.0 は demo 版から書いたため全面的に書き直した。
> 計画メモ: [`LIVE_STAGES_5_8_REQUIREMENTS.md`](../../design/LIVE_STAGES_5_8_REQUIREMENTS.md) §4（AC-O01〜O17）・[`LIVE_STAGES_5_8_DATA.md`](../../design/LIVE_STAGES_5_8_DATA.md)・運用手順 [`RUNBOOK_CMS.md`](../../operations/RUNBOOK_CMS.md)。メモとコードが違うところは 9 節。
> ここに書く「仕様」は**いまのコードの動き**であり、正式な仕様かどうかは未承認 [INFERENCE]。

| 項目 | 値 |
|---|---|
| リスク | HIGH（お客様のサイトへの外部書き込み（AWS S3・CloudFront）・公開の承認の記録・画像の保存） [INFERENCE] |
| 関連 | FEAT-010 お客様ポータル（公開承認の入口）、FEAT-011 品質（段階の判定）、FEAT-014 改善 |
| live の範囲 | ページ・お知らせの編集と公開／公開承認／画像（Storage）／公開先への配信（DryRun が既定・AWS は条件つき）／予約公開の自動実行。**フォームと素材ドライブ（demo の 13.3・13.4）は live に画面が無い**（live のルートに forms・assets が無い。`src/live/LiveApp.tsx` を grep して該当なし） [OPEN Q-528] |
| live の画面 | 管理者 `/cms` `/cms/news`、開発者 `/dev/cms` `/dev/news`、お客様 `/portal/pages` `/portal/news` `/portal/publish` [FACT:code src/live/LiveApp.tsx:92] [FACT:code src/live/LiveApp.tsx:93] [FACT:code src/live/LiveApp.tsx:112] [FACT:code src/live/LiveApp.tsx:113] [FACT:code src/live/LiveApp.tsx:120] [FACT:code src/live/LiveApp.tsx:121] [FACT:code src/live/LiveApp.tsx:122] |
| サーバー処理 | Cloud Functions 9 本（callable 7・Cloud Tasks 1・Scheduler 1） [FACT:code functions/src/cms/index.ts:3] |

## 1. 目的
公開後（運用・改善の段階）のサイトのページとお知らせを、アフロとお客様が分担して更新する。開発者は下書きを作って承認を依頼し、お客様が確認して公開する。公開した内容は公開先（AWS の S3・CloudFront）へ配信する（計画メモのユーザー決定 2026-12-09 で公開先＝AWS）。いまの本番設定では配信は「記録だけ」（DryRun）になる（4.4 節） [INFERENCE] [OPEN Q-522]。

## 2. 利用者（Actors）
| 利用者 | ページ・お知らせ | 公開系（公開・予約・取り消し・承認・差し戻し） | 画像 | 公開先の設定・再送・手動実行 | 根拠 |
|---|---|---|---|---|---|
| お客様（その案件） | 作成・保存・承認依頼・取り下げ・復元・削除 | できる | アップロード | できない | [FACT:code functions/src/cms/transition.ts:75] [FACT:code functions/src/cms/callables.ts:61] |
| 担当の開発者 | 作成・保存・承認依頼・取り下げ・復元・削除 | できない | アップロード | 再送（retryPublish）だけ | [FACT:code functions/src/cms/transition.ts:16] [FACT:code functions/src/cms/transition.ts:72] [FACT:code functions/src/cms/callables.ts:309] |
| 管理者 | 作成・保存・承認依頼・取り下げ・復元・削除 | **代理のときだけ**（理由 1〜200 字が必須） | アップロード | 公開先の設定・再送・手動実行 | [FACT:code functions/src/cms/transition.ts:74] [FACT:code functions/src/cms/transition.ts:77] [FACT:code functions/src/cms/callables.ts:267] [FACT:code functions/src/cms/tick.ts:48] |
| 担当外の開発者・他案件のお客様 | 読めない・書けない | — | — | — | [FACT:code functions/src/cms/save.ts:38] [FACT:code firestore.rules:572] |

- 役割はサーバーが accounts から決める（メール確認済み・active・メール一致）。画面から送られた role・side は使わない [FACT:code functions/src/cms/callables.ts:53] [FACT:code functions/src/cms/callables.ts:55] [FACT:code functions/src/cms/callables.ts:184]
- 公開先の設定・再送・手動実行・画像の削除の**画面は無い**（src を grep して呼び出し 0 件。`src/live/cmsActions.ts` に関数だけある） [FACT:code src/live/cmsActions.ts:26] [OPEN Q-521]

## 3. ユーザーストーリー
- US-013-1: 開発者として、ページの下書きを直してお客様に承認を依頼したい。
- US-013-2: お客様として、承認待ちの変更をプレビュー・比較し、承認して公開するか、コメントを付けて差し戻したい。
- US-013-3: お客様として、お知らせを自分で書き、すぐ公開するか日時を決めて予約公開したい。
- US-013-4: お客様として、公開中のページを取り下げ（下書きに戻し）、不要なら削除したい。
- US-013-5: 誰でも、ページの過去の版を見て、以前の版に戻したい。
- US-013-6: 管理者として、お客様が操作できないとき、理由を残して代わりに公開・承認したい。
- US-013-7: 公開したページが、お客様のサイト（AWS）に自動で反映されてほしい。

## 4. 機能要件

### 13.1 ページ・お知らせの保存
| ID | 要件 | 根拠 |
|---|---|---|
| FR-013-01 | 使えるのは運用・改善の段階で、アーカイブでない案件だけ。段階はサーバーが要約から導く（保存された stage は使わない）。それ以外は画面に案内を出し、サーバーも拒否する | [FACT:code functions/src/cms/common.ts:32] [FACT:code functions/src/cms/common.ts:28] [FACT:code src/live/pages/LiveCmsPage.tsx:59] |
| FR-013-02 | ページの状態は 下書き／承認待ち／予約公開／公開中 の 4 つ（サーバーの値 draft・review・scheduled・published） | [FACT:code src/live/cms.ts:55] |
| FR-013-03 | 保存の検査（サーバー）: タイトル 1〜120 字、SEO タイトル 60 字・説明 160 字まで、制御文字・向き制御文字は不可。種類は page／news。お知らせのカテゴリーは 1〜20 字 | [FACT:code functions/src/cms/save.ts:49] [FACT:code functions/src/cms/save.ts:50] [FACT:code functions/src/cms/save.ts:51] [FACT:code functions/src/cms/save.ts:59] [FACT:code functions/src/cms/common.ts:34] |
| FR-013-04 | URL（スラッグ）は 1〜100 字の小文字英数字と「-」だけ（「-」の連続・先頭末尾は不可）。予約語（index・news・_cms・assets・robots.txt 等）と、公開先で除外したパスは不可。同じ種類の中で重複不可（サーバーの鍵 cmsSlugs で検査）。公開中でもスラッグを変えられる | [FACT:code functions/src/shared/cms/slug.ts:3] [FACT:code functions/src/shared/cms/slug.ts:4] [FACT:code functions/src/cms/save.ts:55] [FACT:code functions/src/cms/save.ts:57] [FACT:code functions/src/cms/callables.ts:145] [OPEN Q-530] |
| FR-013-05 | 本文は許可リストの構造（段落・見出し 1〜6・箇条書き・引用・改行・区切り線・画像・太字・斜体・コード・リンク）だけ。リンクは http／https だけ。深さ 20・ノード 5,000・文字 100,000・本文 200KB まで | [FACT:code functions/src/shared/cms/doc.ts:13] [FACT:code functions/src/shared/cms/doc.ts:24] [FACT:code functions/src/shared/cms/doc.ts:6] [FACT:code functions/src/shared/cms/doc.ts:7] [FACT:code functions/src/cms/save.ts:62] |
| FR-013-06 | 本文の画像は同じ案件の登録済み画像（cmsAssets）の ID だけ。1 ページ 50 枚まで（公開中の本文の画像も数える） | [FACT:code functions/src/cms/save.ts:66] [FACT:code functions/src/cms/save.ts:67] [FACT:code functions/src/cms/callables.ts:149] |
| FR-013-07 | 楽観ロック: 画面が開いた時点の editSeq と違えば保存しない（「他の端末で更新されました」）。同じ requestId の再送は成功扱いで二重に進めない | [FACT:code functions/src/cms/save.ts:48] [FACT:code functions/src/cms/save.ts:43] [FACT:code src/live/pages/LiveCmsPage.tsx:33] |
| FR-013-08 | 保存すると状態は下書きに戻る。承認待ちなら取り下げの記録、予約公開なら予約の取り消しの記録を残す。公開中の版はそのまま残る | [FACT:code functions/src/cms/save.ts:76] [FACT:code functions/src/cms/save.ts:79] [FACT:code functions/src/cms/save.ts:86] |
| FR-013-09 | 版の履歴: 作成・保存・承認依頼・公開・予約・取り消し・復元で版を足す。1 ページ 50 版まで（超えたら古い版から消す）。画面は新しい 30 版を読む | [FACT:code functions/src/cms/common.ts:20] [FACT:code functions/src/cms/common.ts:50] [FACT:code src/live/pages/LiveCms/useCmsData.ts:134] |
| FR-013-10 | 版の復元: 版の内容を下書きに戻す。版の画像が消えていれば復元しない。予約中なら予約を取り消す | [FACT:code functions/src/cms/transition.ts:171] [FACT:code functions/src/cms/transition.ts:172] |
| FR-013-11 | 削除: 公開中の版があるページ・トップページは削除できない。削除すると本文・版・スラッグの鍵も消える（操作の記録 cmsEvents は残る）。トップにする処理は無い | [FACT:code functions/src/cms/transition.ts:185] [FACT:code functions/src/cms/callables.ts:102] [FACT:code functions/src/cms/callables.ts:115] [OPEN Q-525] |
| FR-013-12 | 一覧は 1 案件 200 件まで読む（超えた分は画面に出ない） | [FACT:code src/live/pages/LiveCms/useCmsData.ts:39] |

### 13.2 公開・承認・予約
| ID | 要件 | 根拠 |
|---|---|---|
| FR-013-20 | 承認依頼（下書き → 承認待ち）は全員（開発者は担当だけ）。お知らせの承認依頼ボタンは開発者画面だけに出る | [FACT:code functions/src/cms/transition.ts:97] [FACT:code src/features/cms/CmsEditorView.tsx:228] |
| FR-013-21 | 承認して公開・差し戻しは承認待ちのときだけ。承認は「画面で見た版」（editSeq・draftHash）に対してだけ通る。違えば「内容が変わりました」 | [FACT:code functions/src/cms/transition.ts:116] [FACT:code functions/src/cms/transition.ts:118] [FACT:code src/live/pages/LivePublishApprovalsPage.tsx:92] |
| FR-013-22 | 差し戻しのコメントは任意・200 字まで。操作の記録（cmsEvents）に残る（編集画面には出ない） | [FACT:code functions/src/cms/transition.ts:111] [FACT:code functions/src/cms/transition.ts:113] [OPEN Q-527] |
| FR-013-23 | 公開（下書き・承認待ち → 公開中）: そのときの本文を公開版にし、publishSeq を 1 進め、配信の仕事（publishJobs）を積む | [FACT:code functions/src/cms/transition.ts:41] [FACT:code functions/src/cms/transition.ts:50] [FACT:code functions/src/cms/transition.ts:51] |
| FR-013-24 | 予約公開: 現在から 5 分後〜366 日後の日時だけ。ページ・お知らせの両方（公開メニューに出る） | [FACT:code functions/src/cms/transition.ts:17] [FACT:code functions/src/cms/transition.ts:132] [FACT:code src/features/cms/CmsEditorView.tsx:509] |
| FR-013-25 | 予約の到来: 15 分ごとの定期処理（cmsTick、東京時間）が、日時を過ぎた予約を公開する。案件がアーカイブ・運用でない段階なら公開せず「予約を自動で取り消し」を残す | [FACT:code functions/src/cms/callables.ts:491] [FACT:code functions/src/cms/tick.ts:34] [FACT:code functions/src/cms/callables.ts:457] |
| FR-013-26 | 公開の取り消し: 公開中の版があるとき。公開版を消して下書きに戻し、配信先から消す仕事を積む | [FACT:code functions/src/cms/transition.ts:147] [FACT:code functions/src/cms/transition.ts:157] |
| FR-013-27 | 管理者の公開系は代理だけ。理由を入れる確認画面を出し、記録に proxy と理由が残る。お客様にも「管理者が代理」と見える | [FACT:code src/live/pages/LiveCmsPage.tsx:214] [FACT:code src/live/pages/LiveCmsPage.tsx:317] [FACT:code src/live/pages/LiveCms/useCmsData.ts:215] |
| FR-013-28 | お客様の公開承認の画面は承認待ちを古い順に出し、操作の記録の新しい 8 件を出す。お客様本人の「承認して公開」は確認を挟む | [FACT:code src/live/cms.ts:62] [FACT:code src/live/pages/LiveCms/useCmsData.ts:213] [FACT:code src/live/pages/LivePublishApprovalsPage.tsx:115] |
| FR-013-29 | 承認待ちの件数を案件の要約（operation.reviewCount）で増減し、段階の「承認待ち」に使う | [FACT:code functions/src/cms/callables.ts:119] [FACT:code src/shared/stage58/stage.ts:17] |
| FR-013-30 | すべての操作は操作の記録（cmsEvents）を 1 件以上残す。記録は追記だけ（誰も書き換え・削除できない） | [FACT:code functions/src/cms/callables.ts:115] [FACT:code firestore.rules:600] |

### 13.3 画像
| ID | 要件 | 根拠 |
|---|---|---|
| FR-013-40 | 画面は JPEG・PNG・WebP の 20MB 以下だけを受け付け、Storage の受け口（cms-uploads/{案件}/{本人}/{ID}）へ置く [DECISION: user 2026-12-16 上限を 5MB から 20MB へ。画素数の上限 4,000 万は変更なし] | [FACT:code src/live/pages/LiveCmsPage.tsx:250] [FACT:code src/live/pages/LiveCmsPage.tsx:256] [FACT:code storage.rules:22] |
| FR-013-41 | サーバー（finalizeCmsAsset）が中身で形式を判定し（申告の種類は使わない）、4,000 万画素まで、長辺 2,560px 以内の WebP に作り直す（位置情報などのメタデータは落ちる）。受け口の原本は消す | [FACT:code functions/src/cms/image.ts:24] [FACT:code functions/src/cms/image.ts:25] [FACT:code functions/src/cms/image.ts:26] [FACT:code functions/src/cms/callables.ts:231] |
| FR-013-42 | 画面は画像を Storage から読んだ bytes で表示する（期限の無いダウンロード URL を使わない） | [FACT:code src/live/pages/LiveCms/useCmsData.ts:52] |
| FR-013-43 | 画像の削除（deleteCmsAsset）は、どのページ（本文・公開版）も使っていないときだけ。画面からは呼ばれない | [FACT:code functions/src/cms/callables.ts:252] [FACT:code functions/src/cms/callables.ts:253] [OPEN Q-526] |

### 13.4 配信（公開先への反映）
| ID | 要件 | 根拠 |
|---|---|---|
| FR-013-50 | 既定は DryRun（Storage の cms-dryrun へ HTML を置き、記録するだけ）。AWS へ書くのは「案件の公開先が aws」かつ「環境変数 CMS_PUBLISH_MODE が aws」の両方のときだけ | [FACT:code functions/src/cms/publish/index.ts:40] [FACT:code functions/src/cms/publish/dryrun.ts:26] |
| FR-013-51 | 配信の置き場所: ページ p/{スラッグ}/index.html、お知らせ news/{スラッグ}/index.html、画像 _cms/assets/{ID}.webp。これ以外のキーは書かない | [FACT:code functions/src/cms/deliver.ts:18] [FACT:code functions/src/cms/publish/keys.ts:9] [FACT:code functions/src/cms/publish/keys.ts:29] |
| FR-013-52 | HTML は公開版を許可リストで HTML にし、レイアウト（管理者が登録。無ければ既定の型）の 4 か所（タイトル・説明・本文・構造化データ）に入れる | [FACT:code functions/src/cms/deliver.ts:46] [FACT:code functions/src/cms/deliver.ts:47] [FACT:code functions/src/cms/deliver.ts:16] |
| FR-013-53 | 配信の時点で案件のアーカイブ・段階を読み直し、条件外なら配信しない。より新しい公開があれば古い仕事は書かない | [FACT:code functions/src/cms/deliver.ts:24] [FACT:code functions/src/cms/deliver.ts:25] |
| FR-013-54 | 失敗は最大 8 回まで再試行（1・2・4・8・15・15・15・15 分後）。8 回目で失敗のまま止まり、人が再送（retryPublish）する | [FACT:code functions/src/cms/tick.ts:5] [FACT:code functions/src/cms/tick.ts:8] [FACT:code functions/src/cms/callables.ts:314] |
| FR-013-55 | 公開先の設定（setPublishTarget）は管理者だけ。aws を選ぶとまず「確認中」で保存し、疎通確認が通ったら aws になる。通らなければ dryrun に戻る | [FACT:code functions/src/cms/callables.ts:291] [FACT:code functions/src/cms/callables.ts:351] [FACT:code functions/src/cms/callables.ts:355] |
| FR-013-56 | 全件の描き直し（runCmsTickNow の redeliverAll）は管理者だけ・1 時間に 1 回・1 回 100 ページまで | [FACT:code functions/src/cms/tick.ts:50] [FACT:code functions/src/cms/callables.ts:34] |
| FR-013-57 | 公開の取り消し・ページの削除のとき、そのページだけが使っていた画像（ほかのページの本文・公開版が使っていないもの）も公開先（AWS）から消し、キャッシュを無効化する。人物写真が URL から見え続けないようにする（食い違い一覧 #5） | [DECISION: ユーザー 2026-12-10・未実装] |
| FR-013-58 | スラッグの予約語に `p`（AWS の中の保管場所の名前）と `api`（将来の動く機能のために予約。AWS 計画 §11）を加える（食い違い一覧 #21） | [DECISION: ユーザー 2026-12-10・未実装] |
| FR-013-59 | お知らせの一覧: お知らせを公開・取り消し・削除するたびに、公開先の一覧データ（`news/index.json`）を作り直し、キャッシュを無効化する。DB は使わない（ファイルを置くだけ）。項目は題名・日付・カテゴリ・URL（サーバーが組み立てる）だけで、サイト側は文字として表示する（ST-11）。サイトのお知らせ一覧・トップの新着はこのデータを読む（食い違い一覧 #7） | [DECISION: ユーザー 2026-12-10・未実装] |
| FR-013-60 | 確認画面（プレビュー）は、本番と同じそのサイトのデザインの型（開発者が登録したレイアウト）で表示する。型が登録されていない案件は、公開先を AWS にできない（食い違い一覧 #8） | [DECISION: ユーザー 2026-12-10・未実装] |
| FR-013-61 | 公開先の設定・再送・手動実行・画像の削除は**管理画面**から行う。配信の失敗（deliveryState）は**管理者とお客様の画面に出す**（お客様には「反映に失敗・アフロが対応中」、管理者には再送の操作）。この画面ができるまで公開先を AWS にしない（食い違い一覧 #12） | [DECISION: ユーザー 2026-12-11・Q-521=A・未実装] |
| FR-013-62 | 開発者が AWS のお客様サイトへ直接デプロイする（静的書き出し・修正。許可セット `AfroSiteDeployer`）ときも、**デプロイの前にお客様の承認、または管理者の代理承認（理由必須）**を得て、誰が・いつ・何を・どの承認で出したかを記録する。承認の無いデプロイはできないようにする（食い違い一覧 #3） | [DECISION: ユーザー 2026-12-11・未実装] |

## 5. 業務ルール
| # | ルール | 根拠 |
|---|---|---|
| BR-013-1 | 開発者は公開系の操作をできない（サーバーで拒否）。お客様の承認を経て公開する | [FACT:code functions/src/cms/transition.ts:72] |
| BR-013-2 | 管理者は公開系を「代理」としてだけ行い、理由を残す | [FACT:code functions/src/cms/transition.ts:74] |
| BR-013-3 | 公開中のページの削除は「公開を取り消す → 削除」の 2 段階 | [FACT:code functions/src/cms/transition.ts:185] |
| BR-013-4 | 予約した後に本文を保存したら、予約は取り消す（予約した本文と違う内容を勝手に公開しない） | [FACT:code functions/src/cms/save.ts:80] |
| BR-013-5 | お客様が自分で承認依頼を出したページも、承認するのはお客様（お客様は承認依頼・承認の両方ができる） | [FACT:code src/live/cms.ts:18] [FACT:code src/live/cms.ts:22] [OPEN Q-520] |
| BR-013-6 | BR-013-1 は CMS の外（開発者の AWS への直接デプロイ）にも適用する。お客様の承認か管理者の代理承認が無いと出せない（FR-013-62） | [DECISION: ユーザー 2026-12-11・未実装] |

## 6. 例外・エラー
| # | 条件 | live の挙動 | 根拠 |
|---|---|---|---|
| EX-013-1 | 他の人（別タブ）が先に更新した | 保存・操作をせず「ページを開き直して…（上書きしていません）」 | [FACT:code functions/src/cms/transition.ts:81] [FACT:code src/live/pages/LiveCmsPage.tsx:128] |
| EX-013-2 | 承認の画面で見た版と今の版が違う | 承認も差し戻しも送らず「内容が変わりました」 | [FACT:code src/live/pages/LivePublishApprovalsPage.tsx:27] [FACT:code src/live/pages/LivePublishApprovalsPage.tsx:92] |
| EX-013-3 | スラッグの重複 | 「この URL はすでに使われています」 | [FACT:code src/live/pages/LiveCms/cmsErrors.ts:21] |
| EX-013-4 | スラッグの形式・本文の不正 | 理由の文言を出す（入力の値はエラーに入れない） | [FACT:code src/live/pages/LiveCms/cmsErrors.ts:23] [FACT:code functions/src/cms/callables.ts:40] |
| EX-013-5 | 運用の段階でない | 「サイトの公開後（運用の段階）から使えます」 | [FACT:code src/live/pages/LiveCms/cmsErrors.ts:19] |
| EX-013-6 | 画像が 20MB 超・形式外・壊れている | 画面で止めるか、サーバーが拒否し受け口と途中の画像を消す | [FACT:code src/live/pages/LiveCmsPage.tsx:251] [FACT:code functions/src/cms/callables.ts:236] |
| EX-013-7 | 配信の失敗 | 再試行、8 回で失敗。ページに配信の状態（deliveryState）が残るが、画面には出ない（src を grep して deliveryState の表示 0 件）。**決定 2026-12-11: 管理者とお客様の画面に出す（FR-013-61。未実装）** | [FACT:code functions/src/cms/callables.ts:347] [INFERENCE] |
| EX-013-8 | 予約の時刻に定期処理が止まっていた | 次の実行で拾う。30 分以上遅れた予約の件数を WARN に出す | [FACT:code functions/src/cms/tick.ts:25] [FACT:code functions/src/cms/callables.ts:450] |
| EX-013-9 | 画面の入力の検査とサーバーの検査が違う（9 節） | 画面で通ってもサーバーが拒否する | [OPEN Q-523] |

## 7. 権限
権限表の正は `docs/system/permissions.md`（DOC-PERM-SYSTEM）。CMS の書き込みはすべて callable（Admin SDK）で、Firestore Rules はクライアントの書き込みを管理者を含めて全部拒否する [FACT:code firestore.rules:573] [FACT:code firestore.rules:591]。読み取りは案件を読める人（cmsPages・cmsAssets・cmsEvents）、配信の仕事と公開先は管理者・担当だけ、スラッグの鍵は誰も読めない [FACT:code firestore.rules:572] [FACT:code firestore.rules:609] [FACT:code firestore.rules:1118] [FACT:code firestore.rules:603]。画面の出し分け（allowedCmsActions）は補助で、境界はサーバー [FACT:code src/live/cms.ts:3]。

## 8. 受入基準（コードの動きから作成。正式な基準かは未承認 [INFERENCE]。カッコは計画メモの AC）
| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT013-01 | 運用・改善の案件で、管理者・担当の開発者・お客様が保存できる。担当外の開発者は拒否（O01） | 正常／異常 |
| AC-FEAT013-02 | 運用・改善でない／アーカイブの案件では、保存・公開系がサーバーで拒否され、画面は案内になる（O02） | 異常 |
| AC-FEAT013-03 | 開発者は公開・予約・取り消し・承認をサーバーでも行えない（偽の role を送っても）（O03） | 異常 |
| AC-FEAT013-04 | 承認依頼で承認待ちになり、承認待ちの件数が 1 増える（O04） | 正常 |
| AC-FEAT013-05 | お客様が承認／公開すると、その時点の本文が公開版になり、配信の仕事が 1 件積まれ、記録が 1 件残る（O05） | 正常 |
| AC-FEAT013-06 | 見た版と今の版が違うと承認されない（O06） | 異常 |
| AC-FEAT013-07 | 差し戻しはコメント任意・200 字までで下書きに戻る（O07） | 正常 |
| AC-FEAT013-08 | 予約は 5 分後以降だけ。時刻を過ぎると定期処理が公開する。予約の後に取り消し・保存したら公開されない（O08・O09） | 正常／異常 |
| AC-FEAT013-09 | 公開中のページを保存しても公開版は残る。取り消すと公開版が消える（O10） | 正常 |
| AC-FEAT013-10 | 公開中の版があるページ・トップページは削除できない（O11） | 異常 |
| AC-FEAT013-11 | 同じページを 2 タブで保存すると、後の方は上書きしない（O12） | 異常 |
| AC-FEAT013-12 | 本文の script・イベント属性・外部画像・未知の構造は保存されず、表示・配信の HTML でも実行されない（O13） | 異常 |
| AC-FEAT013-13 | 版から復元できる。50 版を超えたら古い版から消え、記録は消えない（O14） | 正常 |
| AC-FEAT013-14 | スラッグの重複・形式外・予約語は保存できない（O15） | 異常 |
| AC-FEAT013-15 | 管理者の代理は理由必須で、記録に代理と残る（O16） | 正常／異常 |
| AC-FEAT013-16 | 公開は既定で DryRun の記録だけ。両方の条件が揃ったときだけ AWS へ書き、CMS のパスの外へは書かない（O17） | 正常／異常 |
| AC-FEAT013-17 | 画像は本人の受け口へ 20MB 以下の画像だけ置け、サーバーが WebP に作り直してメタデータを落とす | 正常／異常 |
| AC-FEAT013-18 | 配信の失敗は 8 回まで再試行し、止まった仕事は再送できる | 異常 |
| AC-FEAT013-19 | 公開を取り消す・ページを削除すると、そのページだけが使っていた画像の URL も見えなくなる（公開先から消え、キャッシュも無効化）。ほかのページが使う画像は消えない（FR-013-57。未実装） | 正常／異常 |
| AC-FEAT013-20 | スラッグ `p`・`api` は保存できない（FR-013-58。未実装） | 異常 |
| AC-FEAT013-21 | お知らせを公開すると数分以内にサイトのお知らせ一覧に出て、取り消すと消える。一覧データに題名・日付・カテゴリ・URL 以外が入らない（FR-013-59。未実装） | 正常／異常 |
| AC-FEAT013-22 | 確認画面と公開後のページが同じデザイン（同じ型）で表示される。型が無い案件は公開先を AWS にできない（FR-013-60。未実装） | 正常／異常 |
| AC-FEAT013-23 | 8 回の再試行で失敗したページが、管理者とお客様の画面に「反映に失敗」と出て、管理者が管理画面から再送できる（FR-013-61。未実装） | 異常 |
| AC-FEAT013-24 | 承認（お客様本人または管理者の代理）が無いまま開発者が AWS へデプロイしようとすると拒否され、承認があるデプロイは承認者・日時・内容が記録に残る（FR-013-62。未実装） | 正常／異常 |

## 9. 設計メモとの差（ドリフト）
| 箇所 | メモの記述 | コードの動き |
|---|---|---|
| REQ §4.2・§4.3 | お客様は承認依頼をしない（自分で公開できるので不要） | お客様もページの承認依頼を出せる [FACT:code src/live/cms.ts:18] [FACT:code src/features/cms/CmsEditorView.tsx:228] [OPEN Q-520] |
| REQ §4.4 | 1 案件 500 件・履歴 50 版 | 一覧は 200 件まで読む・版は 50（画面は 30 版を読む） [FACT:code src/live/pages/LiveCms/useCmsData.ts:39] [FACT:code src/live/pages/LiveCms/useCmsData.ts:134] |
| REQ §4.4 | スラッグの形式は demo の validateSlug | 画面は demo の検査（「/」始まり・「_」「/」可・80 字・タイトル 60 字・説明 120 字）、サーバーは別の検査（4 節）。画面で通ってもサーバーが拒否する [FACT:code src/features/cms/cmsUtils.ts:62] [FACT:code src/features/cms/cmsUtils.ts:41] [FACT:code src/features/cms/cmsUtils.ts:40] [OPEN Q-523] |
| RUNBOOK §2・§5・§6.1 | 画面に「反映は記録のみです」「反映に失敗」が出る。retryPublish を画面から実行 | 該当の文言・ボタンは src に無い（grep 0 件） [OPEN Q-521] |
| RUNBOOK §1.2 ④ | 日次の突合・完了した仕事の 90 日削除 | 未実装（メモ自身も【未実装】と明記） [OPEN Q-529] |
| 画面のスラッグの見え方 | ページ /{スラッグ}、お知らせ /journal/{スラッグ}（お客様のサイトで実際に見える URL はページ `/{スラッグ}/`・お知らせ `/news/{スラッグ}/`。画面の表示を合わせるのは未対応） | 配信の置き場所は p/{スラッグ}/・news/{スラッグ}/ [FACT:code src/live/pages/LiveCms/slug.ts:2] [FACT:code functions/src/cms/deliver.ts:18] [OPEN Q-524] |
| AWS 計画 §2.2（キャッシュ） | ページは `max-age=60, s-maxage=86400`（配信拠点に 1 日置き、公開のたびに無効化） | `public, max-age=60` だけ [FACT:code functions/src/cms/deliver.ts:56]。計画側にそろえる（食い違い一覧 #21。未実装） |
| demo 版 0.1.0 の 13.3・13.4 | フォーム・素材ドライブ | live に画面が無い [OPEN Q-528] |

## 10. AWS で公開を始める条件（**この節が正本**。決定 2026-12-11 ユーザー・食い違い一覧 #20）

AWS への配信（`CMS_PUBLISH_MODE=aws`・`publishTargets.mode=aws`）を始めてよいのは、次がすべて済んだときだけ。ほかの資料（threat-model §7 条件 4・open-questions Q-522・`docs/TODO.md`「AWS 公開の前に作る機能」・`AWS_PUBLISH_INFRA_PLAN.md` G-5・S-6）はこの節を参照する。条件を足す・外すときはこの節だけを直す。**始める時期はユーザーが決める**（Q-522。いまは保留）。

### 10.1 全体（最初の 1 案件の前に 1 回）

| # | 条件 | 出典 | 状態 |
|---|---|---|---|
| S-1 | AWS の SDK を使う ADR（ADR_AWS_SDK_PUBLISH）の承認 | 計画 G-5 | 未 |
| S-2 | AFRO の既存 AWS アカウントの読み取りの棚卸しと、基盤（ログ・予算 10 USD・通知・権限）の構築 | 計画 B-1〜B-3・D-1・D-4 | 未 |
| S-3 | AWS の信頼・権限ポリシーの実物と publisher SA の IAM を確認して記録 | threat-model §7 条件 4・Q-583 | 未 |
| S-4 | 認証の否定試験（9 件）がすべて合格 | 計画 S-6 | 未 |
| S-5 | Firestore の日次バックアップが本番で有効（30 日保存） | Q-104・#10 | 未 |
| S-6 | 試験環境（Firebase の試験用プロジェクト＋AWS の試験用サイト）で公開・取り消し・失敗・再送を一通り確認 | Q-592・#9 | 未 |
| S-7 | 機能: 配信の失敗の表示と管理画面（FR-013-61）／取り消し時の画像削除（FR-013-57）／お知らせ一覧（FR-013-59）／確認画面のサイトの型（FR-013-60）／予約語とキャッシュ（FR-013-58）／見える URL の読み替え（計画 G-9 の承認と security のレビュー）／開発者の直接デプロイの承認（FR-013-62） | #12 #5 #7 #8 #21 #6 #3・`docs/TODO.md` | 未 |
| S-8 | お客様のサイトを AFRO の AWS で預かることの法務の判断（委託・契約への記載） | Q-590 | 未 |
| S-9 | お客様との契約の条件: 費用の請求（Q-591）・サポート時間（#11）・掲載内容の責任と削除依頼（#18）・契約終了時の扱い（#19） | 疑問点一覧 | 未 |

### 10.2 案件ごと（その案件を AWS にする前）

| # | 条件 | 出典 |
|---|---|---|
| P-1 | サイトの型（レイアウト）を登録済み | FR-013-60 |
| P-2 | 公開先の設定（RUNBOOK §2.1）と、その案件の試験 | runbooks §2.1 |
| P-3 | フォームのあるサイトは、フォームの受け取り先が決まっている（決まるまで移行しない） | 疑問点 #1 |
| P-4 | 移行サイトは、移行結果の検収とお客様の切替日の承認が済んでいる | FEAT-012 FR-012-L1・疑問点「移行結果の検収」 |

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-520 | IMPORTANT | （旧 Q-420）お客様が自分でページに承認依頼を出したとき、誰が承認するのか。いまはお客様自身が承認できる | A: お客様のページは承認依頼を出さず直接公開（お知らせと同じ）／B: お客様の中で編集者と承認者を分ける（推奨は業務の確認後） | src/live/cms.ts:18・:22 |
| Q-521 | IMPORTANT | 公開先の設定・再送・手動実行・画像の削除を、誰がどこから行うか（画面が無い。RUNBOOK は画面からの再送を前提） | **決定 2026-12-11（ユーザー）: A（管理画面を作る。失敗は管理者とお客様に表示。FR-013-61。未実装）**。A: 管理者画面を作る（推奨）／B: 当面は運用者がコンソール等から callable を呼ぶ手順を RUNBOOK に書く | src/live/cmsActions.ts:26〜:29 |
| Q-522 | BLOCKER（実際の公開） | 本番で AWS へ配信を始めるか、いつ始めるか。いまの functions の環境ファイルに CMS_PUBLISH_MODE が無く、全案件 DryRun（記録だけ）。AWS は継続費用・お客様のアカウントが絡む | **始める条件は §10 に統一（12-11）。時期はユーザーが決める（保留）**。A: 案件ごとに RUNBOOK §2.1 の手順で切り替える（推奨。ユーザー判断）／B: 当面 DryRun のまま | functions/.env.afro-cms-4a6ff（キー名を grep して無し）・functions/src/cms/publish/index.ts:40 |
| Q-523 | IMPORTANT | 画面とサーバーの入力の上限・形式をどちらに揃えるか（タイトル 60/120・説明 120/160・スラッグの「_」「/」） | A: 画面をサーバーに揃える（推奨）／B: サーバーを画面に揃える | src/features/cms/cmsUtils.ts:40〜:62・functions/src/cms/save.ts:49〜:55 |
| Q-524 | IMPORTANT | （URL の形は決定済み）**決定 2026-12-10（ユーザー）: お客様・訪問者に見える URL は `/{スラッグ}/`（`/p/` を付けない）。`p/` は AWS の中の保管場所の名前としてだけ残し、CloudFront で読み替える**（`AWS_PUBLISH_INFRA_PLAN.md` §5・D-5。ブランチ docs/aws-publish-infra）。お知らせの一覧は FR-013-59 で作ると決定（DB 不要）。**残り**: CMS の画面の URL 表示（/journal/）を実際の URL に合わせる | 表示を合わせる（推奨） | functions/src/cms/deliver.ts:18・functions/src/cms/publish/keys.ts:65 |
| Q-525 | NON-BLOCKING | トップページ（isTop）を CMS で扱うか。isTop を true にする処理が無く、トップの保護は使われていない | A: トップは CMS の外（推奨。現状どおり）／B: トップを作る処理を足す | functions/src/cms/save.ts:85（作成時 false。src・functions を grep して true にする所 0 件） |
| Q-526 | IMPORTANT | 画像の上限と後片付け。案件ごとの枚数・容量の上限が無く、使われない画像を消す画面も無い（Storage の継続費用） | A: 案件の上限を決め、使っていない画像の一覧と削除を画面に出す（推奨）／B: 現状 | functions/src/cms/callables.ts:202〜:241 |
| Q-527 | NON-BLOCKING | （旧 Q-422）差し戻しのコメントを開発者が編集画面で見られるようにするか。いまは記録に入るが画面の履歴には操作名だけ | A: 編集画面に出す（推奨）／B: 現状のまま | functions/src/cms/transition.ts:113・src/live/pages/LiveCms/useCmsData.ts:215 |
| Q-528 | IMPORTANT | フォーム（問い合わせ）と素材ドライブを live で作るか（demo だけにある。個人情報の扱いが絡む＝旧 Q-424） | A: 範囲外として FEATURES を直す／B: 次の段で要件から作る（ユーザー判断） | src/live/LiveApp.tsx（forms・assets のルート無し） |
| Q-529 | NON-BLOCKING | 配信の仕事（publishJobs）・操作の記録の保存期間（削除の処理が無い） | A: 完了した仕事は 90 日で消す（RUNBOOK の案）／B: 消さない。記録は法務の結論まで残す（NC-12） | docs/operations/RUNBOOK_CMS.md §1.2 |
| Q-530 | IMPORTANT | 公開中のページのスラッグを変えて保存すると、配信は新しい場所に書き、古い場所の HTML は残る。公開の取り消しも新しい場所を消すので、古い場所が公開されたまま残ると読める [INFERENCE]。公開中のスラッグの変更を禁止するか | A: 公開中はスラッグを変えられないようにする（推奨）／B: 変更時に古い場所を消す仕事を積む | functions/src/cms/save.ts:86・functions/src/cms/deliver.ts:18・:38 |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（demo の現状調査） | 正式資料化 | | |
| 2026-12-10 | 0.2.0 | 全節を live 版の動きで書き直し。Q-420〜426 を Q-520〜530 へ引き継ぎ・整理 | live 実装のマージ | | |
| 2026-12-10 | 0.2.1 | §4 FR-013-57〜60、§8 AC-19〜22、§9 キャッシュ、Q-524 | 食い違い一覧 #5・#7・#8・#21（ユーザー決定） | | |
