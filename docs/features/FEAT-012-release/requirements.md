---
doc_id: DOC-REQ-FEAT012
doc_type: requirements-spec
title: リリース（段階6）要件定義書
features: [FEAT-012]
version: 0.2.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-REQ-FEAT011, DOC-REQ-FEAT013, DOC-REQ-FEAT010]
code: [src/features/release/**, src/features/portal/portalSteps.ts, src/store/reducer.ts, src/shared/stage58/stage.ts, functions/src/quality/transition.ts, src/live/pages/LiveProjectDetailPage.tsx]
tests: [tests/unit/stg58SharedStage.test.mjs, tests/unit/stg58UiQuality.test.mjs]
prs: []
superseded_by: null
---
# リリース（段階6）要件定義書（FEAT-012）

> **2026-12-10 改訂（`origin/main` 88ae9d1）**: 段階 5〜8 の live 実装がマージされ、本番に出た。**live には段階6（リリース）の画面・操作は無く、段階を「飛ばす」動きだけがある**（§0）。§1 以降は demo 版の段階6 の画面の記録。
> **FEAT-012 は live 版では作らない（ユーザー判断 2026-12-09。`docs/decisions/ADR-0002-skip-release-stage-live.md`）。** live では品質チェック（納品検収）の完了から運用へ直接進む。
> live の「制作の完了」（`functions/src/build/**`・`src/live/build.ts`。staging URL の宣言とお客様の承認）は段階6 ではなく、段階 4 の最後の節目＝品質チェックの入口である（FEAT-011 の範囲）[FACT:code functions/src/build/transition.ts:2] [INFERENCE: docs/design/LIVE_STAGES_5_8_REQUIREMENTS.md §2.2 の位置づけと、release への遷移がこのコードに無いことから]。
> ここに書く「仕様」は**いまの demo のコードの動き**であり、正式な仕様かどうかは未承認 [INFERENCE]。

| 項目 | 値 |
|---|---|
| リスク | MEDIUM（demo のみ。実際の公開作業はしない） [INFERENCE] |
| 関連 | FEAT-011 品質管理（公開の条件）、FEAT-010 お客様ポータル（公開の承認）、FEAT-003 案件の段階 |
| demo の画面 | 管理者 `/release`（見るだけ）、開発者 `/dev/release` [FACT:code src/App.tsx:82] [FACT:code src/App.tsx:101] |

## 0. live の動き（段階6 の省略）
| ID | 動き | 根拠 |
|---|---|---|
| LIVE-012-01 | 品質チェックの完了（お客様の承認、または管理者の代理完了）と同じトランザクションで、案件に operation（運用）の初期値を書く。release（リリース）の状態・承認は作らない | [FACT:code functions/src/quality/transition.ts:170] [FACT:code functions/src/quality/transition.ts:173] |
| LIVE-012-02 | 段階の導出は quality 完了 → operation（進捗 88）。どの入力でも段階 release は出ない | [FACT:code src/shared/stage58/stage.ts:1] [FACT:code src/shared/stage58/stage.ts:17] |
| LIVE-012-03 | 承認の節目の ⑦「公開（リリース）」は隠さず、番号を保ったまま「この案件では公開の承認はありません」（承認待ち・依頼にしない） | [FACT:code src/features/portal/portalSteps.ts:27] [FACT:code src/features/portal/portalSteps.ts:103] |
| LIVE-012-04 | 案件詳細（管理者・開発者）に「この案件では公開の承認はありません（納品検収の完了で運用の段階へ進みます）」を出す | [FACT:code src/live/pages/LiveProjectDetailPage.tsx:142] |
| LIVE-012-05 | お客様の公開の承認（release の承認）を書く callable・Rules の分岐は無い。demo のリリース画面（/release・/dev/release）は live のルートに無い | [INFERENCE: functions/src・src/live の grep で release の承認の書き込みが見つからない] |
| LIVE-012-06 | スケジュールの公開予定日・WBS の release 行は残る（Rules で固定）。release 行の完了の印と承認は無関係 | [FACT:code firestore.rules:711] |

live の受入基準:
| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT012-L1 | 品質チェックの完了で段階が operation・88 になる。release は経由しない | 正常 |
| AC-FEAT012-L2 | ⑦ は隠れず、「この案件では公開の承認はありません」と出る。承認待ちにならない | 正常 |
| AC-FEAT012-L3 | 品質チェック完了の記録と operation の初期値が同じトランザクションで書かれる（片方だけにならない） | 異常 |

### 0.1 本番の切り替えの承認を足す（決定 2026-12-11 ユーザー・Q-410=B・食い違い一覧 #4。未実装）

移行サイト（旧サイトと同じドメイン）を AWS へ切り替えるのは、ドメインの向き先（DNS）を旧サーバーから AWS へ書き換える作業で、旧サイトは上書きされず旧サーバーに残る。この切り替えにお客様の承認を必須にする。実装されるまでは §0 の動きのまま（LIVE-012-01〜05 は実装時に書き換える）。

| ID | 要件 | 根拠 |
|---|---|---|
| FR-012-L1 | 切り替えの日（DNS を書き換える日）は**お客様が承認**して決める。承認の無いまま切り替えない | [DECISION: ユーザー 2026-12-11・未実装] |
| FR-012-L2 | DNS（ネームサーバー・MX を含む）の作業は**お客様と一緒に**行う。お客様のドメイン登録先での操作はお客様、AWS（Route 53）側はアフロ。メールが止まらないよう MX を先に写す（`AWS_PUBLISH_INFRA_PLAN.md` §10.4・D-10） | [DECISION: ユーザー 2026-12-11] |
| FR-012-L3 | 旧サイト（旧サーバー）は切り替え後も**一定期間残し**、問題があれば DNS を旧サーバーへ戻して元に戻す。残す期間は [OPEN Q-593] | [DECISION: ユーザー 2026-12-11] |
| FR-012-L4 | 切り替え後、数時間〜最大 2 日ほどは旧サイトを見る人が残る。その間に旧サイトへ届いたお問い合わせの扱いをお客様へ事前に説明する | [INFERENCE: DNS の反映待ち] |

| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT012-L4 | お客様の切り替えの承認が無い案件は、切り替えの作業へ進めない（FR-012-L1。未実装） | 異常 |
| AC-FEAT012-L5 | 承認された切り替えの日・承認者・旧サイトを残す期限が記録に残る（FR-012-L1・L3。未実装） | 正常 |

既存テスト: tests/unit/stg58SharedStage.test.mjs:29（完了 → operation 88）・:41（release は出ない）・:47（operation の初期値）、tests/unit/stg58UiQuality.test.mjs:89（⑦ の文言）。

## 1. 目的
納品検収（品質チェックの完了）の後、お客様の公開の承認を得てサイトを公開し、案件を運用の段階へ進める [INFERENCE]。demo では「公開」は段階の書き換えだけで、実際のサーバーへの公開はしない [INFERENCE]（reducer は段階・進捗・次の作業を書き換えてアクティビティを残すだけ [FACT:code src/store/reducer.ts:566] [FACT:code src/store/reducer.ts:567]）。

## 2. 利用者（Actors）
| 利用者 | demo でできること | 根拠 |
|---|---|---|
| 管理者 | 公開までの条件と進み具合を見るだけ | [FACT:code src/features/release/ReleasePage.tsx:61] |
| 開発者 | お客様へ公開の承認を依頼する・条件がそろったら公開する | [FACT:code src/features/release/ReleasePage.tsx:66] [FACT:code src/features/release/ReleasePage.tsx:67] [FACT:code src/features/portal/RequestApprovalButton.tsx:25] |
| お客様 | ポータルの確認・承認で「公開（リリース）」を承認する | [FACT:code src/features/portal/portalSteps.ts:95] [FACT:code src/store/reducer.ts:472] |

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
| FR-012-05 | 公開の承認の依頼は、納品検収の後に開発者画面だけで出す | [FACT:code src/features/release/ReleasePage.tsx:66] [FACT:code src/features/portal/portalSteps.ts:96] |
| FR-012-06 | お客様の公開承認は、品質チェックの完了後・未承認・依頼済みのときだけ受け付ける | [FACT:code src/store/reducer.ts:473] |
| FR-012-07 | 公開すると、案件を運用の段階（進捗 88%・次の作業「ページ・お知らせを更新する」）へ進め、アクティビティに残す | [FACT:code src/store/reducer.ts:566] [FACT:code src/store/reducer.ts:567] |
| FR-012-08 | 画面は公開の前に同じ条件で確かめ、条件がそろわないときは「公開できませんでした」と出す（「公開しました」と誤って出さない） | [FACT:code src/features/release/ReleasePage.tsx:34] [FACT:code src/features/release/ReleasePage.tsx:36] |
| FR-012-09 | 品質チェックの画面への入口と、制作中のサイトのプレビューを置く | [FACT:code src/features/release/ReleasePage.tsx:64] [FACT:code src/features/release/ReleasePage.tsx:108] |

## 5. 業務ルール
| # | ルール | 根拠 |
|---|---|---|
| BR-012-1 | 公開は、表示中の案件と制作データの案件が同じときだけ | [FACT:code src/store/reducer.ts:560] [FACT:code src/features/release/releaseState.ts:34] |
| BR-012-2 | reducer でも条件（リリースの段階・構築完了・品質全項目・納品検収・公開承認）を確かめ、どれか欠ければ何もしない | [FACT:code src/store/reducer.ts:560] [FACT:code src/store/reducer.ts:561] [FACT:code src/store/reducer.ts:563] [FACT:code src/store/reducer.ts:565] |
| BR-012-3 | 公開承認の機能ができる前の保存データは、運用・改善の段階なら承認済みとみなす（移行せずに導く） | [FACT:code src/features/portal/portalSteps.ts:122] |
| BR-012-4 | 公開の操作は開発者だけ。ただし reducer の `launchSite` は開発者かどうかを確かめていない（画面だけで出し分け） | [FACT:code src/features/release/ReleasePage.tsx:67] [FACT:code src/store/reducer.ts:554] [FACT:code src/store/reducer.ts:560] |

## 6. 例外・エラー
| # | 条件 | demo の挙動 | 根拠 |
|---|---|---|---|
| EX-012-1 | リリースの段階より前の案件で開いた | 「この案件はまだリリースの段階ではありません」と出す | [FACT:code src/features/release/ReleasePage.tsx:113] |
| EX-012-2 | 条件がそろわないのに公開を押した | 「公開の条件がそろっていないため、公開できませんでした」 | [FACT:code src/features/release/ReleasePage.tsx:36] |
| EX-012-3 | 公開の後に取り消したい | demo に取り消しの手段は無い（運用から戻す reducer の操作が無い） | [INFERENCE] reducer の action 一覧（`src/store/reducer.ts:43` から）に該当なし |

## 7. 権限
権限表の正は `docs/system/permissions.md`（DOC-PERM-SYSTEM）。demo の出し分けはセキュリティの境界ではない（demo は実際の認証をしない [FACT:code src/App.tsx:56]）。live では本機能を作らない（§0。Q-410 は live の実装で A 案の動きになった）。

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
| Q-410 | IMPORTANT | live の実装は「公開承認は作らず、品質チェックの完了で自動的に運用へ進む」（§0）。この動きを正式な仕様として承認するか | **決定 2026-12-11（ユーザー）: B（本番の切り替えにお客様の承認を足す。§0.1）**。A: 承認（本番で動いている）／B: 公開承認を足す（callable・Rules の追加が必要） | [FACT:code src/features/portal/portalSteps.ts:95] [FACT:code src/store/reducer.ts:565] |
| Q-601 | NON-BLOCKING | 段階の番号の呼び方が資料によって違う（FEATURES: 品質＝段階5・リリース＝6・CMS＝7・改善＝8 ／ コードのコメント: 制作の完了＝5・品質＝6 [FACT:code src/live/LiveApp.tsx:90]）。どちらにそろえるか | A: FEATURES・草案の 8 段階にそろえ、コードのコメントを直す（推奨）／B: コードに合わせる | LiveApp.tsx・LiveProjectDetailPage.tsx のコメント |
| Q-411 | NON-BLOCKING | demo 版の段階6 の画面を、営業用の demo にいつまで残すか（ADR-0002 は「残す」） | A: 残す（現状）／B: live に合わせて demo からも外す | `docs/decisions/ADR-0002-skip-release-stage-live.md` |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（demo の現状調査） | 正式資料化 | | |
| 2026-12-10 | 0.2.0 | §0 live の動き（段階6 の省略）を追加、冒頭の注記、§7、Q-410 の更新、Q-601 追加、行番号の更新 | 段階 5〜8 の live 実装のマージ（2093672 以降） | | |
