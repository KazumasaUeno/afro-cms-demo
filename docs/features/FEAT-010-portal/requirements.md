---
doc_id: DOC-REQ-FEAT010
doc_type: requirements-spec
title: お客様ポータル・承認 要件定義書
features: [FEAT-010]
version: 0.2.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-DSN-FEAT010, DOC-UTS-FEAT010, DOC-REQ-FEAT005, DOC-REQ-FEAT006, DOC-REQ-FEAT007, DOC-REQ-FEAT008, DOC-PERM-SYSTEM]
code: [src/live/pages/PortalApprovalPage.tsx, src/live/proxyApproval.ts, src/live/portalSitemap.ts, src/live/portalDesign.ts, src/live/portalSchedule.ts, src/features/portal/**, firestore.rules]
tests: [tests/unit/adminProxyApproval.test.mjs, tests/unit/livePortal*.test.mjs, tests/rules/approvals.test.mjs, tests/rules/sitemap.test.mjs, tests/rules/adminRights.test.mjs]
prs: []
superseded_by: null
---
# お客様ポータル・承認 要件定義書（FEAT-010）

> 2026-12-09 時点の**いまの動き**をコードから読んだもの [INFERENCE]。各承認の中身の規則は各機能の資料（FEAT-005〜008）が正。ここは「お客様が承認する場所」と「管理者の代理承認」の共通部分だけを書く。
> 以前の作業メモ: `docs/design/ADMIN_FULL_RIGHTS_PLAN.md`（代理承認）。

## 1. 目的
お客様が自分の案件の 要件定義書・スケジュール・サイトマップ・トップデザイン を 1 つの画面で確認・承認できるようにする。お客様が画面で操作できないとき、管理者が理由を残して代理で承認できるようにする。

## 2. 利用者と役割

| 役割 | できること | 根拠 |
|---|---|---|
| お客様 | 自分の 1 案件（accounts.projectId）の確認・承認・スケジュール・相談 | [FACT:code firestore.rules:35] [FACT:code src/live/LiveApp.tsx:115-124] |
| 管理者 | 4 つの承認すべてを代理で承認（担当外の案件も） | [FACT:code firestore.rules:266-275] [FACT:code firestore.rules:959-960] [FACT:code functions/src/design/common.ts:147-151] |
| 開発者 | 代理承認はできない | [FACT:code src/live/repositories.tsx:856-857] |

権限表の正は `docs/system/permissions.md`（DOC-PERM-SYSTEM）。

## 3. ユーザーストーリー
- US-1: お客様として、ポータルの「確認・承認」で、いま承認が必要なものと承認済みのものが分かる。
- US-2: お客様として、承認の前に確認のダイアログが出て、押した時点の内容で承認したい。
- US-3: お客様として、アフロが調整中のときは前回承認した内容を見たい。
- US-4: 管理者として、口頭で承認を得たとき、理由を書いて代理承認し、お客様にもそれが見えるようにしたい。

## 4. 機能要件

| ID | 要件 | 根拠 |
|---|---|---|
| REQ-FEAT010-01 | お客様のメニューは 確認・承認（/portal/approvals）・スケジュール（/portal/schedule）・相談（/portal/chat）・レポート（/portal/reports）・サイトの更新（/portal/pages）・お知らせ（/portal/news）。スマホの下部タブは先頭 4 つだけで、残りはメニューから開く。サイトの更新・お知らせは段階に関係なく常に出し、公開前は各画面が空の状態を出す | [FACT:code src/live/LiveApp.tsx:115-124] [FACT:code src/live/liveNav.ts:74] [FACT:code src/live/liveNav.ts:80] |
| REQ-FEAT010-11 | 確認・承認の画面に「制作の完了・品質チェック・公開」の入口（/portal/build・/portal/quality・/portal/publish）を常に出す。中身は各画面（FEAT-011・FEAT-013）。開いている間はメニューの「確認・承認」を選択中にする | [FACT:code src/live/pages/PortalApprovalPage.tsx:75] [FACT:code src/live/laterSteps.ts:2] [FACT:code src/live/liveNav.ts:68] |
| REQ-FEAT010-12 | 承認の節目の ⑦ 公開（リリース）は、live では隠さず「この案件では公開の承認はありません」と出す（FEAT-012） | [FACT:code src/features/portal/portalSteps.ts:103] |
| REQ-FEAT010-02 | 要件定義書が下書きの間は中身を見せず「準備しています」 | [FACT:code src/live/pages/PortalApprovalPage.tsx:60-61] |
| REQ-FEAT010-03 | 確認・承認の画面の順: 要件定義書（4 タブ）→ スケジュール → サイトマップ → トップデザイン → 承認の履歴 | [FACT:code src/live/pages/PortalApprovalPage.tsx:63-76] |
| REQ-FEAT010-04 | 承認は「承認する」を押した時点の版（revision・contentHash、デザインは選んだ案も）で送る | [FACT:code src/live/portalSitemap.ts:44-48] [FACT:code src/live/portalDesign.ts:59-63] |
| REQ-FEAT010-05 | 確認の間に版が変わったら送らず「内容が変わりました」 | [FACT:code src/live/pages/PortalApprovalPage.tsx:204-211] |
| REQ-FEAT010-06 | 承認後にアフロが下書きに戻したら「調整中」と前回承認の版を見せる | [FACT:code src/live/portalSitemap.ts:33-42] [FACT:code src/live/portalDesign.ts:38-47] |
| REQ-FEAT010-07 | 代理承認は理由（改行・制御文字を除いて 1〜200 字）必須。理由と「代理で承認」はお客様にも見える | [FACT:code src/live/proxyApproval.ts:7-24] [FACT:code src/live/pages/LiveSitemapPage.tsx:63] |
| REQ-FEAT010-08 | 代理承認はダイアログを開いた時点の確認依頼の日時と、今の日時が同じときだけ送る | [FACT:code src/live/proxyApproval.ts:26-27] [FACT:code src/live/repositories.tsx:802-804] |
| REQ-FEAT010-09 | 代理承認された承認は「代理で承認済み」と表示 | [FACT:code src/live/portalSitemap.ts:37] [FACT:code src/live/portalDesign.ts:42] |
| REQ-FEAT010-10 | 承認の記録は追記だけ（誰も変更・削除できない） | [FACT:code firestore.rules:503-507] |

## 5. 業務ルール

| # | ルール | 根拠 |
|---|---|---|
| BR-1 | 承認の順番: 要件定義書 → スケジュール → サイトマップ → デザイン（前の承認が無いと次は準備中） | [FACT:code src/live/portalSitemap.ts:17-24] [FACT:code src/live/portalDesign.ts:28-36] |
| BR-2 | 本人の承認と代理承認は記録で区別する（本人: side client・proxy なし／代理: side afro・proxy true） | [FACT:code firestore.rules:945-946] |
| BR-3 | 本人の承認は前回の代理の印を消す | [FACT:code firestore.rules:956] [FACT:code functions/src/design/transition.ts:167-171] |
| BR-4 | お客様は承認だけができ、差し戻し・修正依頼のボタンは無い（相談チャットで伝える）[INFERENCE: 画面に承認のボタンしか無い] | [FACT:code src/live/pages/PortalApprovalPage.tsx:236-245] [OPEN Q-359] |
| BR-5 | 承認の二重押しは、同じ種類の記録が既にあれば成功扱い、本人と代理が交差したら「すでに承認しています」 | [FACT:code src/live/repositories.tsx:788-799] |

## 6. 例外・エラー

| 状況 | 動き | 根拠 |
|---|---|---|
| 読み込み失敗 | 「…を読み込めませんでした」の表示 [INFERENCE: LoadError の文言は未確認] | [FACT:code src/live/pages/PortalApprovalPage.tsx:48] |
| 案件が無い | 「ご確認いただく内容はまだありません」 | [FACT:code src/live/pages/PortalApprovalPage.tsx:49] |
| 権限なし（読み取り拒否） | 区画を準備中として扱う | [FACT:code src/live/pages/PortalApprovalPage.tsx:176-177] |
| アーカイブ中 | 承認ボタンを押せない | [FACT:code src/live/portalSitemap.ts:45-46] |
| 承認の送信失敗 | エラー文をトーストで表示し、ダイアログを閉じる | [FACT:code src/live/pages/PortalApprovalPage.tsx:216-219] |

## 7. 権限
`docs/system/permissions.md` を正とする。画面の出し分け（RoleRoute）は表示だけで、権限の実体は Firestore Rules と callable [FACT:code src/live/LiveApp.tsx:40]。

## 8. AI の利用
該当なし（ポータルは AI を呼ばない）[INFERENCE: ポータルの live のファイルに AI の callable の呼び出しが無い]。

## 9. 受入条件 [INFERENCE]

| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT010-01 | お客様は自分の案件だけを読め、他案件の承認記録は読めない | 権限 |
| AC-FEAT010-02 | 要件定義書が下書きの間は中身が出ない | 正常 |
| AC-FEAT010-03 | お客様は要件定義書を承認でき（本人の記録・approvedVia なし）、承認済みを戻せない | 正常/異常 |
| AC-FEAT010-04 | 段階の表示: 未作成・下書きは準備中、依頼中は承認待ち、承認済み（代理の表記） | 表示 |
| AC-FEAT010-05 | 承認の対象は表示した版。アーカイブ中・ハッシュなしは押せない | 正常/異常 |
| AC-FEAT010-06 | 確認の間に版が変わったら送らない | 競合 |
| AC-FEAT010-07 | デザインは案を 1 つ選ばないと承認できない | 異常 |
| AC-FEAT010-08 | 調整中は前回承認の版を見せる | 表示 |
| AC-FEAT010-09 | 代理の理由は制御文字を除き 1〜200 字。空・超過は拒否 | 入力 |
| AC-FEAT010-10 | 代理承認は確認依頼の日時が変わっていたら送らない | 競合 |
| AC-FEAT010-11 | 開発者・お客様は代理承認できない | 権限 |
| AC-FEAT010-12 | 本人の承認は前回の代理の印を消す | 状態 |
| AC-FEAT010-13 | 承認の記録は admin を含め誰も更新・削除できない | 監査 |
| AC-FEAT010-14 | 履歴に代理承認は「アフロ（名前）が代理で承認」と理由つきで出る | 表示 |
| AC-FEAT010-15 | お客様は確認・承認から制作の完了・品質チェック・公開の承認を開ける。メニューにレポート・サイトの更新・お知らせが出て、下部タブは 4 つまで | 到達性 |
| AC-FEAT010-16 | 履歴に制作の完了・品質チェックの操作が出る。品質の依頼・取り下げ・承認には「（対象外 N 件）」が付く | 表示 |

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-355 | IMPORTANT | 依頼した管理者が自分で代理承認してよいか | FEAT-008 参照 | [FACT:code functions/src/design/transition.ts:7] |
| Q-357 | IMPORTANT | 承認待ちになったときのお客様への通知（メール等）の有無 | FEAT-007 参照 | 同左 |
| Q-359 | IMPORTANT | お客様がポータルから「修正をお願いする（差し戻す）」操作を持たなくてよいか | A: 相談チャットで伝える運用を明記（推奨。いまの動き）／B: 差し戻しボタンを作る | [FACT:code src/live/pages/PortalApprovalPage.tsx:236-245] |
| Q-360 | NON-BLOCKING | 代理承認の証跡（口頭承認の日時・相手）を理由の自由記述だけで足りるとするか | A: 足りる（推奨）／B: 項目を分ける | [FACT:code src/live/proxyApproval.ts:20-24] |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
| 2026-12-10 | 0.2.0 | §4 REQ-01/11/12、§9 AC-15/16、行番号の更新 | 2093672 以降の段階 5〜8 の入口・メニューの追加を反映 | | |
