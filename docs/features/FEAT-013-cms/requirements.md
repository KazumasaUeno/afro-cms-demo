---
doc_id: DOC-REQ-FEAT013
doc_type: requirements-spec
title: CMS 運用（段階7）要件定義書
features: [FEAT-013]
version: 0.1.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT010, DOC-REQ-FEAT011, DOC-REQ-FEAT014]
code: [src/features/cms/**, src/features/forms/**, src/features/assets/**, src/features/portal/PublishApprovalsPage.tsx, src/data/cms.ts, src/data/forms.ts, src/data/assets.ts, src/data/assetFolders.ts, src/data/pageHistory.ts, src/store/reducer.ts]
tests: []
prs: []
superseded_by: null
---
# CMS 運用（段階7）要件定義書（FEAT-013）

> **本書は demo 版の画面から読み取った要件。live 版は未実装／開発中。live 実装のマージ後に改訂する。**
> demo 版はブラウザの localStorage にデータを持つ見本。**ページの「公開」は demo 上の状態変更だけで、実際のサーバーには反映されない**（画面の説明文にも明記 [FACT:code src/features/cms/CmsEditorPage.tsx:206]）。フォームは実際のサイトから受信せず、通知メールも送らない [FACT:code src/data/forms.ts:11]。
> ここに書く「仕様」は**いまの demo のコードの動き**であり、正式な仕様かどうかは未承認 [INFERENCE]。

| 項目 | 値 |
|---|---|
| リスク | HIGH（お客様サイトへの公開・お問い合わせの個人情報・ファイルの受け渡し） [INFERENCE] |
| 関連 | FEAT-010 お客様ポータル、FEAT-007 サイトマップ（素材のページ分け）、FEAT-014 改善 |
| 子機能 | 13.1 ページ・お知らせの編集と公開／13.2 公開承認／13.3 フォーム／13.4 素材ドライブ [INFERENCE]（FEAT 番号の区切りは仮 [FACT:code docs/FEATURES.md:27]） |
| demo の画面 | お客様 `/portal/pages` `/portal/news` `/portal/publish` `/portal/forms` `/portal/assets`、開発者 `/dev/cms` `/dev/news` `/dev/forms` `/dev/assets`、管理者 `/forms` `/assets`（見るだけ） [FACT:code src/App.tsx:84] [FACT:code src/App.tsx:102] [FACT:code src/App.tsx:106] [FACT:code src/App.tsx:129] [FACT:code src/App.tsx:133] [FACT:code src/App.tsx:135] |

## 1. 目的
公開後のサイトを、お客様とアフロの開発者が分担して更新できるようにする。開発者が下書きを作って承認を依頼し、お客様が確認して公開する。あわせて、お問い合わせフォームの受信の管理と、制作・運用に使う素材（写真・資料）の受け渡しを 1 か所で行う [INFERENCE]。

## 2. 利用者（Actors）
| 利用者 | ページ・お知らせ | フォーム | 素材ドライブ | 根拠 |
|---|---|---|---|---|
| お客様 | 編集・保存・公開・予約公開・公開の取り消し・削除。公開承認の一覧で承認／差し戻し | 受信した問い合わせの確認・対応状況・CSV 保存 | 見る・アップロード（画像・資料） | [FACT:code src/features/cms/CmsEditorPage.tsx:519] [FACT:code src/features/portal/PublishApprovalsPage.tsx:111] [FACT:code src/features/forms/FormsPage.tsx:109] [FACT:code src/store/reducer.ts:713] |
| 開発者（担当案件） | 下書きの編集・作成・承認依頼・削除（公開・予約公開・取り消しはできない） | フォームの作成・編集・受付の停止／再開 | アップロード・名前とカテゴリーとページの変更・削除・カテゴリーの作成／削除 | [FACT:code src/store/reducer.ts:631] [FACT:code src/store/reducer.ts:810] [FACT:code src/store/reducer.ts:735] |
| 管理者 | 該当画面なし（ルートは `/portal/*` と `/dev/*` だけ） | 件数だけ見る | 見るだけ | [FACT:code src/features/forms/FormsPage.tsx:111] [FACT:code src/data/assets.ts:9] |

## 3. ユーザーストーリー
- US-013-1: 開発者として、ページの下書きを直してお客様に承認を依頼したい。
- US-013-2: お客様として、承認待ちの変更を変更前と見比べて、承認して公開するか、コメントを付けて差し戻したい。
- US-013-3: お客様として、お知らせを自分で書き、すぐ公開するか日時を決めて予約公開したい。
- US-013-4: お客様として、公開中のページを取り下げ（下書きに戻し）、不要なら削除したい。
- US-013-5: 誰でも、ページの過去の版を見て、必要なら以前の版から復元したい。
- US-013-6: 開発者として、お問い合わせフォームの項目と通知先を決め、受付を止めたり再開したりしたい。
- US-013-7: お客様として、届いた問い合わせを確認し、対応済みにして CSV で保存したい。
- US-013-8: お客様・開発者として、写真や資料をページごとに分けて渡したい。

## 4. 機能要件

### 13.1 ページ・お知らせ
| ID | 要件 | 根拠 |
|---|---|---|
| FR-013-01 | ページとお知らせは別の画面。状態は 下書き／承認待ち／予約公開／公開中 の 4 つ | [FACT:code src/features/cms/cmsUtils.ts:5] [FACT:code src/App.tsx:85] |
| FR-013-02 | タイトル必須・60 文字以内。URL は「/」始まり・80 文字以内・半角英小文字と数字と「-」「_」「/」だけ・末尾の「/」不可・ほかのページと重複不可（全種類で検査） | [FACT:code src/features/cms/cmsUtils.ts:68] [FACT:code src/features/cms/cmsUtils.ts:58] [FACT:code src/features/cms/CmsEditorPage.tsx:256] |
| FR-013-03 | SEO タイトル 60 文字・説明 120 文字の目安を持つ | [FACT:code src/features/cms/cmsUtils.ts:39] [FACT:code src/features/cms/cmsUtils.ts:40] |
| FR-013-04 | 保存は内容が変わったときだけ記録し、最後に保存した人を残す | [FACT:code src/features/cms/CmsEditorPage.tsx:365] [FACT:code src/store/reducer.ts:620] |
| FR-013-05 | 公開すると、そのときの本文を「公開中の版」として持つ。以後の編集は公開中の版を変えない | [FACT:code src/store/reducer.ts:239] |
| FR-013-06 | 予約公開は日時を指定して状態を「予約公開」にする。指定日時に自動で公開へ変わる処理は demo に無い（reducer・画面を grep して該当なし） | [FACT:code src/features/cms/CmsEditorPage.tsx:525] [FACT:code src/store/reducer.ts:240] [INFERENCE] |
| FR-013-07 | 「公開を取り消す」は公開中の版がある（公開中・予約公開・公開中の変更の承認待ちなど）ページを下書きに戻し、公開中の版を消す。お客様だけ | [FACT:code src/features/cms/CmsEditorPage.tsx:529] [FACT:code src/store/reducer.ts:634] [FACT:code src/store/reducer.ts:638] [FACT:code src/features/cms/cmsUtils.ts:25] |
| FR-013-08 | 削除できないもの: トップページ（URL「/」）、公開中の版があるページ。理由を出す。下書き・承認待ちは削除できる。削除するとそのページの履歴も消える | [FACT:code src/features/cms/cmsUtils.ts:28] [FACT:code src/store/reducer.ts:670] [FACT:code src/store/reducer.ts:675] |
| FR-013-09 | 承認依頼: 開発者はページ・お知らせの両方、お客様はページだけ出せる（お知らせはお客様が自分で公開する） | [FACT:code src/features/cms/CmsEditorPage.tsx:255] [FACT:code src/features/cms/CmsEditorPage.tsx:518] |
| FR-013-10 | ページの履歴: 作成・保存・承認依頼・公開・予約・取り消し・復元を残す。1 ページ最大 15 件・本文の写しは最大 8 件 | [FACT:code src/store/reducer.ts:639] [FACT:code src/data/pageHistory.ts:11] [FACT:code src/data/pageHistory.ts:12] |
| FR-013-11 | 履歴の版をエディタに読み込み、保存すると「以前の版から復元して保存」と残す | [FACT:code src/store/reducer.ts:622] [FACT:code src/features/cms/CmsEditorPage.tsx:611] |
| FR-013-12 | 本文の表示（プレビュー・比較）は許可リスト方式で無害化する（p・h2・h3・ul・ol・li・strong・em・blockquote・br・img・a だけ。script 等は中身ごと捨てる。リンクは http(s)、画像は data:image・https・同梱の見本写真だけ） | [FACT:code src/features/cms/sanitize.ts:9] [FACT:code src/features/cms/sanitize.ts:11] [FACT:code src/features/cms/sanitize.ts:16] |
| FR-013-13 | 変更前後の比較は段落単位で、追加・削除を示す | [FACT:code src/features/cms/cmsUtils.ts:89] |
| FR-013-14 | 未保存の変更があるまま画面を離れようとすると確認を出す（アプリ内の移動とブラウザを閉じる操作） | [FACT:code src/features/cms/CmsEditorPage.tsx:414] [FACT:code src/features/cms/CmsEditorPage.tsx:422] |
| FR-013-15 | 本文に画像を入れるとき、素材ドライブから選ぶか、その場でアップロードできる（画像だけ） | [FACT:code src/features/cms/ImagePickerDialog.tsx:40] |

### 13.2 公開承認
| ID | 要件 | 根拠 |
|---|---|---|
| FR-013-16 | お客様の公開承認の一覧に、承認待ちのページを古い順に出す | [FACT:code src/features/portal/PublishApprovalsPage.tsx:66] |
| FR-013-17 | 承認すると公開になる。差し戻すと下書きに戻る。差し戻しのコメントは任意・200 文字以内 | [FACT:code src/store/reducer.ts:655] [FACT:code src/features/portal/PublishApprovalsPage.tsx:18] |
| FR-013-18 | 差し戻しのコメントはアクティビティの文に入るだけで、ページには保存しない | [FACT:code src/store/reducer.ts:661] [FACT:code src/store/reducer.ts:664] |
| FR-013-19 | 承認・差し戻しは承認履歴に残し、一覧の下に最近 8 件を出す | [FACT:code src/store/reducer.ts:657] [FACT:code src/features/portal/PublishApprovalsPage.tsx:68] |

### 13.3 フォーム
| ID | 要件 | 根拠 |
|---|---|---|
| FR-013-20 | フォームの定義: 名前（必須・30 文字・重複不可）、項目 1〜12 個（項目名必須・30 文字・重複不可）、項目の種類 6 つ（1 行・複数行・メール・電話・選択肢・チェックボックス）、選択肢 1〜10 個（各 30 文字）、通知先メール 1〜5 件（形式検査・重複不可） | [FACT:code src/data/forms.ts:14] [FACT:code src/data/forms.ts:16] [FACT:code src/data/forms.ts:37] [FACT:code src/data/forms.ts:62] |
| FR-013-21 | フォームの作成・編集・受付の停止／再開は開発者だけ | [FACT:code src/store/reducer.ts:810] [FACT:code src/store/reducer.ts:830] |
| FR-013-22 | 問い合わせは未対応を先に、それぞれ新しい順に出す。対応済み／未対応の切り替えはお客様だけで、対応した人と日時を残す | [FACT:code src/features/forms/FormsPage.tsx:77] [FACT:code src/store/reducer.ts:841] [FACT:code src/store/reducer.ts:850] |
| FR-013-23 | お客様は問い合わせを CSV（BOM 付き・数式として動く先頭文字は無害化）で保存できる | [FACT:code src/features/forms/FormsPage.tsx:109] [FACT:code src/services/csv.ts:10] |
| FR-013-24 | 管理者画面は件数（未対応・対応済み）だけで、内容は出さない | [FACT:code src/features/forms/FormsPage.tsx:111] |
| FR-013-25 | demo の問い合わせは架空の見本データ。実際のサイトからは受信せず、通知メールも送らない | [FACT:code src/data/forms.ts:11] |

### 13.4 素材ドライブ
| ID | 要件 | 根拠 |
|---|---|---|
| FR-013-26 | 受け付けるファイル: 画像（PNG・JPEG・WebP・GIF、10MB 以下）、資料（PDF・Word・テキスト・Excel・CSV など、10MB 以下）、動画（500MB 以下）。SVG は受け付けない | [FACT:code src/data/assets.ts:169] [FACT:code src/data/assets.ts:184] |
| FR-013-27 | demo は画像をブラウザで縮小した JPEG（長辺 480px・24KB 以下）だけ保存し、資料・動画は名前・種類・大きさだけ持つ（中身は保存しない） | [FACT:code src/data/assets.ts:7] [FACT:code src/data/assets.ts:8] [FACT:code src/store/reducer.ts:723] |
| FR-013-28 | アップロードは案件ごとに 20 件まで（見本の画像は数えない）。保存データ全体が 300 万文字を超えるなら受け付けない | [FACT:code src/data/assets.ts:13] [FACT:code src/data/assets.ts:28] [FACT:code src/store/reducer.ts:722] [FACT:code src/store/reducer.ts:725] |
| FR-013-29 | 名前 60 文字・カテゴリー 20 文字・ページの指定 200 文字まで。カテゴリーは 30 件まで・同名不可 | [FACT:code src/data/assets.ts:188] [FACT:code src/data/assetFolders.ts:12] [FACT:code src/data/assetFolders.ts:28] |
| FR-013-30 | 素材はページ（サイトマップのパス）ごとに分けられる | [FACT:code src/store/reducer.ts:721] |
| FR-013-31 | 公開中のページで使っている素材は削除できない。素材が入っているカテゴリーは削除できない | [FACT:code src/data/assets.ts:162] [FACT:code src/data/assetFolders.ts:39] [FACT:code src/store/reducer.ts:767] [FACT:code src/store/reducer.ts:787] |
| FR-013-32 | アップロードを始めた後に案件を切り替えた場合、その分は保存しない | [FACT:code src/store/reducer.ts:714] |

## 5. 業務ルール
| # | ルール | 根拠 |
|---|---|---|
| BR-013-1 | 公開・予約公開・公開の取り消しはお客様の操作。開発者画面からは reducer も受け付けない | [FACT:code src/store/reducer.ts:631] [FACT:code src/store/reducer.ts:635] |
| BR-013-2 | 公開中のページの削除は「公開を取り消す → 削除」の 2 段階（削除の承認の流れは作らない） | [FACT:code src/features/cms/cmsUtils.ts:28] |
| BR-013-3 | 問い合わせへの対応はお客様の業務なので、対応状況はお客様だけが変えられる | [FACT:code src/store/reducer.ts:840] |
| BR-013-4 | 素材の管理（名前・削除・カテゴリー）は開発者だけ。お客様はアップロードだけ | [FACT:code src/store/reducer.ts:735] [FACT:code src/store/reducer.ts:762] [FACT:code src/features/assets/AssetDrivePage.tsx:228] |
| BR-013-5 | お客様が自分でページに承認依頼を出したとき、承認するのもお客様（公開承認の一覧は承認待ちを全部出す）。この流れが意図どおりかは未確認 | [FACT:code src/features/cms/CmsEditorPage.tsx:255] [FACT:code src/features/portal/PublishApprovalsPage.tsx:66] [OPEN Q-420] |

## 6. 例外・エラー
| # | 条件 | demo の挙動 | 根拠 |
|---|---|---|---|
| EX-013-1 | タイトル・URL の検査に通らない | 保存せず理由を出し、タイトル欄へ移る | [FACT:code src/features/cms/CmsEditorPage.tsx:355] |
| EX-013-2 | 消せないページを削除しようとした | 理由を出す（reducer も消さない） | [FACT:code src/features/cms/cmsUtils.ts:29] [FACT:code src/store/reducer.ts:670] |
| EX-013-3 | 承認待ちでないページに承認・差し戻しが届いた | 何もしない | [FACT:code src/store/reducer.ts:651] |
| EX-013-4 | アップロードの件数・大きさ・種類が上限を超えた | 理由を出して受け付けない | [FACT:code src/data/assets.ts:170] [FACT:code src/data/assets.ts:185] |
| EX-013-5 | フォームの入力に誤り | 項目ごとに理由を出す（reducer も保存しない） | [FACT:code src/data/forms.ts:37] [FACT:code src/store/reducer.ts:812] |
| EX-013-6 | タイトル・URL の検査は画面だけで、reducer の `savePage` は検査しない | [FACT:code src/store/reducer.ts:616] [FACT:code src/features/cms/CmsEditorPage.tsx:355]。live ではサーバー側でも検査が要る [INFERENCE] |

## 7. 権限
権限表の正は `docs/system/permissions.md`（DOC-PERM-SYSTEM）。demo の出し分けは画面と reducer だけで、セキュリティの境界ではない（demo は実際の認証をしない [FACT:code src/App.tsx:56]）。2 節の表が demo の現状。

## 8. 受入基準（demo の動きから作成。正式な基準かは未承認 [INFERENCE]）
| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT013-01 | 開発者画面に「公開」メニューが出ず、承認依頼を押すと状態が承認待ちになる | 正常 |
| AC-FEAT013-02 | お客様が承認待ちのページを承認すると公開中になり、公開中の版がそのときの本文になる | 正常 |
| AC-FEAT013-03 | 差し戻すと下書きに戻り、承認履歴に「差し戻し」が残る | 正常 |
| AC-FEAT013-04 | トップページと公開中の版があるページは削除できず、理由が出る | 異常 |
| AC-FEAT013-05 | 公開を取り消すと下書きになり、その後は削除できる | 正常 |
| AC-FEAT013-06 | 重複した URL・不正な文字の URL では保存できない | 異常 |
| AC-FEAT013-07 | 本文に入れた script タグはプレビューで実行されない | 異常 |
| AC-FEAT013-08 | 履歴から以前の版を読み込んで保存すると「復元して保存」が履歴に残る | 正常 |
| AC-FEAT013-09 | 通知先が 0 件・6 件以上・形式誤りのフォームは保存できない | 異常 |
| AC-FEAT013-10 | 問い合わせの対応済み／未対応はお客様だけが切り替えられ、管理者画面には件数だけが出る | 正常／異常 |
| AC-FEAT013-11 | 21 件目のアップロード・SVG・10MB を超える画像は受け付けない | 異常 |
| AC-FEAT013-12 | 公開中のページで使っている素材は削除できない | 異常 |

## 9. 設計メモとの差（ドリフト）
| 箇所 | メモの記述 | コードの動き |
|---|---|---|
| `src/data/assets.ts:9` | お客様はページ編集の画像選択で使うだけ | お客様もアップロードできる（画像・資料） [FACT:code src/store/reducer.ts:711] [FACT:code src/store/reducer.ts:713] |
| `src/features/assets/useAssetUpload.ts:10` | reducer はお客様からは画像だけ受け付ける | reducer はお客様の資料も受け付ける（画像だけに絞るのは呼び出し側の `imagesOnly` のとき） [FACT:code src/store/reducer.ts:712] [FACT:code src/features/cms/ImagePickerDialog.tsx:40] |

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-420 | IMPORTANT | お客様が自分でページに「承認依頼」を出したとき、誰が承認するのか（demo ではお客様自身が公開承認の一覧で承認できる） | A: お客様のページは承認依頼を出さず直接公開にする（お知らせと同じ）／B: お客様の中で編集者と承認者を分ける（推奨は業務の確認後） | [FACT:code src/features/cms/CmsEditorPage.tsx:255] [FACT:code src/features/portal/PublishApprovalsPage.tsx:66] |
| Q-421 | IMPORTANT | 予約公開の日時が来たら自動で公開にするか（demo には自動の切り替えが無い） | A: サーバーの定期処理で公開にする（推奨）／B: 予約は目安の表示だけ | [FACT:code src/store/reducer.ts:240] |
| Q-422 | NON-BLOCKING | 差し戻しのコメントをページに残し、開発者が編集画面で見られるようにするか（demo はアクティビティの文だけ） | A: ページに残す（推奨）／B: 現状のまま | [FACT:code src/store/reducer.ts:664] |
| Q-423 | BLOCKER（live の CMS） | 「公開」でお客様の実際のサイトへどう反映するか（反映先・方式）。demo は状態の変更だけ | 選択肢は live の設計で提示。ホスティング・外部サービスの費用が絡むためユーザー判断 | [FACT:code src/features/cms/CmsEditorPage.tsx:206] |
| Q-424 | BLOCKER（live のフォーム） | 問い合わせ（個人情報）の受信方法・保存期間・通知メールの送信方法。demo は受信も送信もしない | A: 保存期間を決めて期限後に削除（推奨。`docs/design/DATA_RETENTION_DRAFT.md` と合わせる）／B: 無期限。個人情報の方針はユーザー判断 | [FACT:code src/data/forms.ts:11] |
| Q-425 | IMPORTANT | live の素材ドライブの上限（件数 20・画像は縮小のみ・資料は中身なし）は demo の localStorage の都合。live の上限と元ファイルの保存をどうするか | A: 元ファイルをストレージに保存し、案件ごとの容量上限を決める（推奨）／B: demo と同じ上限 | [FACT:code src/data/assets.ts:7] [FACT:code src/data/assets.ts:28] |
| Q-426 | NON-BLOCKING | お客様のアップロードを画像だけにするか、資料・動画も受けるか（9 節のドリフト） | A: 資料・動画も受ける（推奨。コードの現状。注記を直す）／B: 画像だけ | [FACT:code src/store/reducer.ts:711] |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（demo の現状調査） | 正式資料化 | | |
