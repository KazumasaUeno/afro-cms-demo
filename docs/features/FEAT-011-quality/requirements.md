---
doc_id: DOC-REQ-FEAT011
doc_type: requirements-spec
title: 品質管理（段階5）要件定義書
features: [FEAT-011]
version: 0.1.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT012, DOC-REQ-FEAT010, DOC-REQ-FEAT003]
code: [src/features/quality/**, src/data/quality.ts, src/features/portal/PortalQualityPage.tsx, src/features/portal/portalSteps.ts, src/store/reducer.ts]
tests: []
prs: []
superseded_by: null
---
# 品質管理（段階5）要件定義書（FEAT-011）

> **本書は demo 版の画面から読み取った要件。live 版は未実装／開発中。live 実装のマージ後に改訂する。**
> demo 版はブラウザの localStorage にデータを持つ見本で、サーバーへは送らない。ここに書く「仕様」は**いまの demo のコードの動き**であり、正式な仕様かどうかは未承認 [INFERENCE]。
> live 版は別ブランチ（`feat/live-stages-5-8`）で開発中で、本書の対象外。

| 項目 | 値 |
|---|---|
| リスク | HIGH（納品検収の証跡。お客様の承認が公開の条件になる） [INFERENCE] |
| 関連 | FEAT-010 お客様ポータル（お客様側の確認）、FEAT-012 リリース（公開の条件）、FEAT-003 案件の段階 |
| demo の画面 | 管理者 `/quality`、開発者 `/dev/quality`、お客様 `/portal/quality` [FACT:code src/App.tsx:81] [FACT:code src/App.tsx:100] [FACT:code src/App.tsx:124] |
| live の状況 | live のルート表に品質の画面は無い（`src/live/LiveApp.tsx` を grep して quality の経路 0 件） [INFERENCE] |

## 1. 目的
サイトの公開前に、決まった品質基準の項目を「アフロ側の確認」と「お客様側の確認」の両方で済ませ、納品検収の証跡（誰がいつ確認したか）を残す [INFERENCE]。

## 2. 利用者（Actors）
| 利用者 | demo でできること | 根拠 |
|---|---|---|
| 管理者（アフロ社内） | アフロ側のチェック・一括チェック。お客様側は表示だけ | [FACT:code src/features/quality/CategoryDetail.tsx:167] [FACT:code src/features/quality/CategoryDetail.tsx:168] |
| 開発者（担当案件だけ） | 管理者と同じ。チェックした人の名前はログイン中の開発者になる。お客様への品質チェックの依頼は開発者だけ | [FACT:code src/features/quality/useQualityDevBy.ts:11] [FACT:code src/store/reducer.ts:198] [FACT:code src/features/portal/RequestApprovalButton.tsx:25] |
| お客様 | お客様側のチェック・カテゴリごとのまとめて確認・「完了する」（納品検収） | [FACT:code src/features/portal/PortalQualityPage.tsx:153] [FACT:code src/features/portal/PortalQualityPage.tsx:160] [FACT:code src/store/reducer.ts:570] |
| 未ログイン | demo はログインの見た目だけで、実際の認証はしない | [FACT:code src/App.tsx:56] |

## 3. ユーザーストーリー
- US-011-1: 開発者として、全ページの制作が終わったら、お客様へ品質チェック（納品検収）を依頼したい。
- US-011-2: 管理者・開発者として、品質基準の各項目をアフロ側で確認し、A 区分（機械的に確認できる項目）と B 区分（目視・判断が必要な項目）をまとめてチェックしたい。
- US-011-3: お客様として、各項目を確認してチェックを付け、全部済んだら「完了」を押して納品検収を終えたい。
- US-011-4: 全員として、誰がいつ確認したかの履歴を見たい。

## 4. 機能要件
| ID | 要件 | 根拠 |
|---|---|---|
| FR-011-01 | 品質基準は 12 カテゴリ・資料上 110 問。demo に収録しているのは 58 問だけ（カテゴリ 1・2 は資料の全項目、3〜12 は代表項目）。画面にも「デモでは代表 58 問を収録」「○問中 ○問を収録」と出す | [FACT:code src/data/quality.ts:4] [FACT:code src/data/quality.ts:19] [FACT:code src/data/quality.ts:23] [FACT:code src/data/quality.ts:24] [FACT:code src/features/quality/QualityPage.tsx:122] [FACT:code src/features/quality/QualityPage.tsx:244] |
| FR-011-02 | 各項目は優先度 A / B を持つ | [FACT:code src/data/quality.ts:21] [FACT:code src/features/quality/QualityPage.tsx:64] |
| FR-011-03 | 1 項目はアフロ側（日時・確認者）とお客様側（日時・確認者）の 2 つのチェックを持つ。両方そろった項目を「完了」とする | [FACT:code src/features/quality/qualityStats.ts:15] [FACT:code src/store/reducer.ts:585] |
| FR-011-04 | チェックはもう一度押すと取り消せる（日時と確認者を消す）。付けた・取り消したの両方を承認履歴に残す | [FACT:code src/store/reducer.ts:585] [FACT:code src/store/reducer.ts:590] |
| FR-011-05 | アフロ側の一括チェック: 全体（A 区分 / B 区分）とカテゴリ単位。まだチェックしていない項目だけに付け、件数を履歴に残す。対象 0 件なら何もしない | [FACT:code src/features/quality/QualityPage.tsx:45] [FACT:code src/features/quality/CategoryDetail.tsx:88] [FACT:code src/store/reducer.ts:605] [FACT:code src/store/reducer.ts:609] |
| FR-011-06 | お客様側の一括: カテゴリごとの「このカテゴリをまとめて確認」 | [FACT:code src/features/portal/PortalQualityPage.tsx:160] |
| FR-011-07 | 画面に、全体の完了率、アフロ確認率、お客様承認率、未完了件数、カテゴリ別の進捗、未完了の項目（上位 5 カテゴリ・各 3 件）を出す | [FACT:code src/features/quality/QualityPage.tsx:81] [FACT:code src/features/quality/QualityPage.tsx:93] [FACT:code src/features/quality/QualityPage.tsx:197] |
| FR-011-08 | 承認履歴（選んでいる案件の分・新しい順に最大 30 件）を出す | [FACT:code src/features/quality/QualityPage.tsx:266] |
| FR-011-09 | お客様への品質チェックの依頼は、前の節目（制作の完了の承認）が済み、まだ依頼していないときだけ開発者画面で出す | [FACT:code src/features/portal/portalSteps.ts:81] [FACT:code src/features/portal/portalSteps.ts:115] [FACT:code src/store/reducer.ts:546] |
| FR-011-10 | お客様の画面は、依頼される前に URL を直接開いてもチェックを出さず、理由を出す | [FACT:code src/features/portal/PortalQualityPage.tsx:52] |
| FR-011-11 | お客様の「完了する」は、依頼済み・全ページ構築済み・全項目でお客様側とアフロ側の両方が済んでいるときだけ。押す前に確認のダイアログを出す | [FACT:code src/store/reducer.ts:572] [FACT:code src/features/portal/PortalQualityPage.tsx:37] [FACT:code src/features/portal/PortalQualityPage.tsx:175] |
| FR-011-12 | お客様側が全部済んでもアフロ側が残っているときは「アフロの確認が終わると完了を押せます」と件数を出す | [FACT:code src/features/portal/PortalQualityPage.tsx:88] |
| FR-011-13 | 完了の後は、お客様側もアフロ側も（一括も含めて）チェックを変えられない。画面でも鍵の表示を出す | [FACT:code src/store/reducer.ts:580] [FACT:code src/store/reducer.ts:594] [FACT:code src/features/quality/QualityPage.tsx:137] [FACT:code src/features/quality/CategoryDetail.tsx:79] |
| FR-011-14 | 完了の後、管理者・開発者画面は一括チェックの代わりに「リリース画面へ」を出す | [FACT:code src/features/quality/QualityPage.tsx:130] [FACT:code src/features/quality/QualityPage.tsx:131] |
| FR-011-15 | 制作中のサイトを新しいタブで見るボタンを出す（デザイン採用前は押せず、理由を出す） | [FACT:code src/features/quality/SitePreviewButton.tsx:29] [FACT:code src/features/quality/SitePreviewButton.tsx:36] |

**AI シミュレーションについて**: demo の reducer には「自動チェックで A 区分を確認」する操作（`runAutoChecks`）があり、アクティビティに「シミュレーション」と残す。実際のサイトは検査しない [FACT:code src/store/reducer.ts:876] [FACT:code src/store/reducer.ts:890]。この操作を呼ぶ画面は現在無い（`src/**/*.tsx` を grep して 0 件。`/dev/checks` はダッシュボードへ転送） [FACT:code src/App.tsx:117]。

## 5. 業務ルール
| # | ルール | 根拠 |
|---|---|---|
| BR-011-1 | 「完了」はアフロ側とお客様側の両方のチェックがそろった項目 | [FACT:code src/features/quality/qualityStats.ts:15] |
| BR-011-2 | お客様の「完了」（納品検収）は、アフロ側も全部済んでからでないと押せない（完了後はアフロ側も変えられず、公開できなくなるのを防ぐため） | [FACT:code src/store/reducer.ts:571] [FACT:code src/store/reducer.ts:572] |
| BR-011-3 | お客様側のチェックは、管理者・開発者画面からは付けられない（表示だけ） | [FACT:code src/features/quality/CategoryDetail.tsx:168] [FACT:code src/features/quality/QualityPage.tsx:36] |
| BR-011-4 | 品質チェックの「承認済み」は、全項目にチェックしただけでは付かず、お客様が「完了」を押したときに付く | [FACT:code src/features/portal/portalSteps.ts:80] [FACT:code src/features/portal/portalSteps.ts:81] |
| BR-011-5 | 品質チェックの完了は、公開（FEAT-012）の条件の 1 つ | [FACT:code src/features/release/releaseState.ts:28] |
| BR-011-6 | 承認履歴は件数で消さない（証跡） | [FACT:code src/store/reducer.ts:210] |
| BR-011-7 | 正式な品質基準は全 110 問。収録が 58 問なのは demo の都合で、正式な運用では全問を対象にする | [INFERENCE] 根拠: `src/data/quality.ts:23` の注記。全問の原本はユーザーから受領待ち [OPEN Q-400] |

## 6. 例外・エラー
| # | 条件 | demo の挙動 | 根拠 |
|---|---|---|---|
| EX-011-1 | 一括チェックの対象がすべてチェック済み | 「すべてチェック済みです」と出し、何も変えない | [FACT:code src/features/quality/QualityPage.tsx:46] [FACT:code src/store/reducer.ts:609] |
| EX-011-2 | 完了後にチェックを変えようとした | 画面では押せない。reducer も変更を受け付けない | [FACT:code src/features/portal/PortalQualityPage.tsx:153] [FACT:code src/store/reducer.ts:580] |
| EX-011-3 | 依頼前にお客様が URL を直接開いた | チェック欄を出さず「準備中」の理由を出す | [FACT:code src/features/portal/PortalQualityPage.tsx:52] |
| EX-011-4 | 依頼前でも、お客様側の `toggleQuality` を reducer は止めていない（止めているのは完了後だけ）。画面が出ないので demo では起きない | [FACT:code src/store/reducer.ts:580] [INFERENCE]。live ではサーバー側で止めるか [OPEN Q-403] |
| EX-011-5 | 保存（localStorage）に失敗 | 共通の保存失敗の通知（FEAT-016 参照）。品質固有の処理は無い | [INFERENCE] |

## 7. 権限
権限表の正は `docs/system/permissions.md`（DOC-PERM-SYSTEM）。demo の権限は**画面と reducer の出し分けだけ**で、セキュリティの境界ではない（demo は実際の認証をしない [FACT:code src/App.tsx:56]）。live ではサーバー側（Rules / Functions）で同じ制約を持たせる必要がある [INFERENCE]。

| 操作 | 管理者 | 開発者 | お客様 |
|---|---|---|---|
| アフロ側チェック・一括 | ○ | ○（担当案件） | × |
| お客様側チェック・完了 | × | × | ○ |
| お客様への依頼 | ×（表示だけ） | ○ | — |

## 8. 受入基準（demo の動きから作成。正式な基準かは未承認 [INFERENCE]）
| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT011-01 | 12 カテゴリが出て、各カテゴリに資料上の問数と収録数が出る（demo は合計 58 問収録） | 正常 |
| AC-FEAT011-02 | アフロ側のチェックを付けると日時と確認者が残り、もう一度押すと消える。どちらも承認履歴に 1 件残る | 正常 |
| AC-FEAT011-03 | アフロ側とお客様側の両方が付いた項目だけが完了率に数えられる | 正常 |
| AC-FEAT011-04 | A 区分の一括チェックで、未チェックの A 区分だけにチェックが付き、件数が履歴に残る。対象 0 件なら何も変わらない | 正常／異常 |
| AC-FEAT011-05 | 依頼前のお客様の品質画面にはチェック欄が出ない | 異常 |
| AC-FEAT011-06 | お客様側が全部済んでも、アフロ側が 1 件でも残っていれば「完了する」は出ない | 異常 |
| AC-FEAT011-07 | 「完了する」を確認して押すと完了日時が付き、以後どちらの側もチェックを変えられない | 正常 |
| AC-FEAT011-08 | 管理者・開発者画面からお客様側のチェックは付けられない | 異常 |
| AC-FEAT011-09 | 完了後、管理者・開発者画面に「リリース画面へ」が出て、一括チェックは出ない | 正常 |

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-400 | BLOCKER（live の品質機能） | 品質基準 110 問の全文（原本）を受け取りたい。demo は 58 問だけ収録している | A: ユーザーから原本を受領して全問を登録（推奨）／B: 58 問で運用を始める | [FACT:code src/data/quality.ts:23] [FACT:code src/data/quality.ts:24] |
| Q-401 | IMPORTANT | A 区分（機械的に確認できる項目）の自動チェックを live でも行うか。demo はシミュレーションの操作だけがあり、画面からは呼ばれていない | A: v1 は手動チェックだけ（推奨。外部の検査サービスは新規採用・費用が必要）／B: 自動検査を入れる | [FACT:code src/store/reducer.ts:876] [FACT:code src/App.tsx:117] |
| Q-402 | IMPORTANT | お客様が「完了」を押した後に不備が見つかったとき、完了を取り消す手段が必要か（demo には取り消しが無い） | A: 管理者だけが取り消せるようにする（推奨。理由を残す）／B: 取り消し不可のまま | [FACT:code src/store/reducer.ts:580] [FACT:code src/store/reducer.ts:572] |
| Q-403 | NON-BLOCKING | 依頼前のお客様側チェックをサーバー側でも拒否するか | A: 拒否する（推奨。画面の出し分けは境界ではない）／B: 画面だけで止める | [FACT:code src/store/reducer.ts:580] [FACT:code src/features/portal/PortalQualityPage.tsx:52] |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（demo の現状調査） | 正式資料化 | | |
