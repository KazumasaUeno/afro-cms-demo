---
doc_id: DOC-REQ-FEAT012
doc_type: requirements-spec
title: リリース（段階6）要件定義書
features: [FEAT-012]
version: 0.1.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT011, DOC-REQ-FEAT013, DOC-REQ-FEAT010]
code: [src/features/release/**, src/features/portal/portalSteps.ts, src/store/reducer.ts]
tests: []
prs: []
superseded_by: null
---
# リリース（段階6）要件定義書（FEAT-012）

> **本書は demo 版の画面から読み取った要件。live 版は未実装／開発中。live 実装のマージ後に改訂する。**
> **FEAT-012 は live 版では作らない（ユーザー判断 2026-12-09。`docs/decisions/ADR-0002-skip-release-stage-live.md`）。** live では品質（段階5）から運用（段階7）へ直接進める。本書は demo 版の段階6 の画面の記録として残す。
> ここに書く「仕様」は**いまの demo のコードの動き**であり、正式な仕様かどうかは未承認 [INFERENCE]。

| 項目 | 値 |
|---|---|
| リスク | MEDIUM（demo のみ。実際の公開作業はしない） [INFERENCE] |
| 関連 | FEAT-011 品質管理（公開の条件）、FEAT-010 お客様ポータル（公開の承認）、FEAT-003 案件の段階 |
| demo の画面 | 管理者 `/release`（見るだけ）、開発者 `/dev/release` [FACT:code src/App.tsx:82] [FACT:code src/App.tsx:101] |

## 1. 目的
納品検収（品質チェックの完了）の後、お客様の公開の承認を得てサイトを公開し、案件を運用の段階へ進める [INFERENCE]。demo では「公開」は段階の書き換えだけで、実際のサーバーへの公開はしない [INFERENCE]（reducer は段階・進捗・次の作業を書き換えてアクティビティを残すだけ [FACT:code src/store/reducer.ts:566] [FACT:code src/store/reducer.ts:567]）。

## 2. 利用者（Actors）
| 利用者 | demo でできること | 根拠 |
|---|---|---|
| 管理者 | 公開までの条件と進み具合を見るだけ | [FACT:code src/features/release/ReleasePage.tsx:61] |
| 開発者 | お客様へ公開の承認を依頼する・条件がそろったら公開する | [FACT:code src/features/release/ReleasePage.tsx:66] [FACT:code src/features/release/ReleasePage.tsx:67] [FACT:code src/features/portal/RequestApprovalButton.tsx:25] |
| お客様 | ポータルの確認・承認で「公開（リリース）」を承認する | [FACT:code src/features/portal/portalSteps.ts:87] [FACT:code src/store/reducer.ts:472] |

## 3. ユーザーストーリー
- US-012-1: 開発者として、公開までの条件（誰が何をするか）を 1 画面で確かめたい。
- US-012-2: 開発者として、納品検収の後にお客様へ公開の承認を依頼し、承認されたらサイトを公開して運用へ進めたい。
- US-012-3: お客様として、公開予定日にサイトを公開してよいかを承認したい。

## 4. 機能要件
| ID | 要件 | 根拠 |
|---|---|---|
| FR-012-01 | 公開の条件は 4 つ: 全ページの構築／品質チェックの全項目／お客様の納品検収（品質チェックの完了）／お客様の公開承認。済んだものは日時、済んでいないものは「誰が何をするか」を出す | [FACT:code src/features/release/releaseState.ts:25] [FACT:code src/features/release/ReleasePage.tsx:102] |
| FR-012-02 | 公開できるのは、4 条件がすべて済み、案件がリリースの段階で、まだ公開していないとき | [FACT:code src/features/release/releaseState.ts:34] |
| FR-012-03 | 納品予定日・公開予定日（スケジュール。FEAT-006）を出す。未入力なら「未入力」 | [FACT:code src/features/release/ReleasePage.tsx:85] [FACT:code src/features/release/ReleasePage.tsx:87] |
| FR-012-04 | 状態の表示は「公開済み（運用の段階）」「公開できます」「リリースの段階の前」「公開の準備中」の 4 つ | [FACT:code src/features/release/ReleasePage.tsx:44] |
| FR-012-05 | 公開の承認の依頼は、納品検収の後に開発者画面だけで出す | [FACT:code src/features/release/ReleasePage.tsx:66] [FACT:code src/features/portal/portalSteps.ts:88] |
| FR-012-06 | お客様の公開承認は、品質チェックの完了後・未承認・依頼済みのときだけ受け付ける | [FACT:code src/store/reducer.ts:473] |
| FR-012-07 | 公開すると、案件を運用の段階（進捗 88%・次の作業「ページ・お知らせを更新する」）へ進め、アクティビティに残す | [FACT:code src/store/reducer.ts:566] [FACT:code src/store/reducer.ts:567] |
| FR-012-08 | 画面は公開の前に同じ条件で確かめ、条件がそろわないときは「公開できませんでした」と出す（「公開しました」と誤って出さない） | [FACT:code src/features/release/ReleasePage.tsx:34] [FACT:code src/features/release/ReleasePage.tsx:36] |
| FR-012-09 | 品質チェックの画面への入口と、制作中のサイトのプレビューを置く | [FACT:code src/features/release/ReleasePage.tsx:64] [FACT:code src/features/release/ReleasePage.tsx:108] |

## 5. 業務ルール
| # | ルール | 根拠 |
|---|---|---|
| BR-012-1 | 公開は、表示中の案件と制作データの案件が同じときだけ | [FACT:code src/store/reducer.ts:560] [FACT:code src/features/release/releaseState.ts:34] |
| BR-012-2 | reducer でも条件（リリースの段階・構築完了・品質全項目・納品検収・公開承認）を確かめ、どれか欠ければ何もしない | [FACT:code src/store/reducer.ts:560] [FACT:code src/store/reducer.ts:561] [FACT:code src/store/reducer.ts:563] [FACT:code src/store/reducer.ts:565] |
| BR-012-3 | 公開承認の機能ができる前の保存データは、運用・改善の段階なら承認済みとみなす（移行せずに導く） | [FACT:code src/features/portal/portalSteps.ts:110] |
| BR-012-4 | 公開の操作は開発者だけ。ただし reducer の `launchSite` は開発者かどうかを確かめていない（画面だけで出し分け） | [FACT:code src/features/release/ReleasePage.tsx:67] [FACT:code src/store/reducer.ts:554] [FACT:code src/store/reducer.ts:560] |

## 6. 例外・エラー
| # | 条件 | demo の挙動 | 根拠 |
|---|---|---|---|
| EX-012-1 | リリースの段階より前の案件で開いた | 「この案件はまだリリースの段階ではありません」と出す | [FACT:code src/features/release/ReleasePage.tsx:113] |
| EX-012-2 | 条件がそろわないのに公開を押した | 「公開の条件がそろっていないため、公開できませんでした」 | [FACT:code src/features/release/ReleasePage.tsx:36] |
| EX-012-3 | 公開の後に取り消したい | demo に取り消しの手段は無い（運用から戻す reducer の操作が無い） | [INFERENCE] reducer の action 一覧（`src/store/reducer.ts:43` から）に該当なし |

## 7. 権限
権限表の正は `docs/system/permissions.md`（DOC-PERM-SYSTEM）。demo の出し分けはセキュリティの境界ではない（demo は実際の認証をしない [FACT:code src/App.tsx:56]）。live では本機能を作らない [OPEN Q-410]。

## 8. 受入基準（demo の動きから作成。正式な基準かは未承認 [INFERENCE]）
| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT012-01 | 4 条件のうち済んだものに日時、済んでいないものに担当と作業が出る | 正常 |
| AC-FEAT012-02 | 4 条件がそろい、リリースの段階のとき、開発者画面にだけ「サイトを公開して運用へ進む」が出る | 正常 |
| AC-FEAT012-03 | 公開すると案件が運用の段階（進捗 88%）になり、状態が「公開済み」になる | 正常 |
| AC-FEAT012-04 | 管理者画面には公開・依頼のボタンが出ない | 異常 |
| AC-FEAT012-05 | お客様の公開承認は、品質チェックの完了前・未依頼では記録されない | 異常 |

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-410 | IMPORTANT | live で段階6 を飛ばすとき、demo にある「お客様の公開承認」（7 番目の節目）は live に残すか。残さないなら、運用の段階へ進める操作は誰がいつ行うか | A: 公開承認は残さず、開発者が品質完了の後に運用へ進める（ADR-0002 の延長）／B: 公開承認だけ段階5 の中に残す。推奨は live 実装（未マージ）を見てから決める | [FACT:code src/features/portal/portalSteps.ts:87] [FACT:code src/store/reducer.ts:565] |
| Q-411 | NON-BLOCKING | demo 版の段階6 の画面を、営業用の demo にいつまで残すか（ADR-0002 は「残す」） | A: 残す（現状）／B: live に合わせて demo からも外す | `docs/decisions/ADR-0002-skip-release-stage-live.md` |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（demo の現状調査） | 正式資料化 | | |
