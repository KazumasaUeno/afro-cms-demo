---
doc_id: DOC-REQ-FEAT006
doc_type: requirements-spec
title: スケジュール・WBS 要件定義書
features: [FEAT-006]
version: 0.1.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-DSN-FEAT006, DOC-UTS-FEAT006, DOC-REQ-FEAT005, DOC-PERM-SYSTEM, DOC-DB-SYSTEM]
code: [src/features/schedule/**, src/live/schedule.ts, src/live/portalSchedule.ts, src/live/pages/LiveSchedulePage.tsx, src/live/pages/LivePortalSchedulePage.tsx, src/live/pages/PortalApprovalPage.tsx, src/live/repositories.tsx#useLiveScheduleActions, firestore.rules#schedule]
tests: [tests/unit/liveSchedule*.test.mjs, tests/unit/livePortalSchedule.test.mjs, tests/unit/scheduleProposal.test.mjs, tests/rules/schedule.test.mjs, tests/rules/mutation.test.mjs, tests/rules/adminRights.test.mjs]
prs: []
superseded_by: null
---
# スケジュール・WBS 要件定義書

> 2026-12-09 時点の現在の動き（コードから読んだもの）。意図は [`docs/design/LIVE_SCHEDULE_WBS.md`](../../design/LIVE_SCHEDULE_WBS.md)（要件）・[`LIVE_SCHEDULE_WBS_DATA.md`](../../design/LIVE_SCHEDULE_WBS_DATA.md)（データ）・[`LIVE_SCHEDULE_PLAN.md`](../../design/LIVE_SCHEDULE_PLAN.md)（実装計画）・[`LIVE_SCHEDULE_AI_REQUIREMENTS.md`](../../design/LIVE_SCHEDULE_AI_REQUIREMENTS.md)（予定日の案）を参照（写さない）。計画メモとのずれは §9。

| 項目 | 値 |
|---|---|
| Requirement ID | REQ-FEAT006 |
| リスク | HIGH（お客様の承認は納期の合意の根拠・代理承認・お客様へ見せる日付）[INFERENCE] |
| 依存 | FEAT-005（要件定義書の承認が前提）[FACT:code firestore.rules:647]。FEAT-007（サイトマップの確認依頼はスケジュールの承認が前提）[FACT:code functions/src/sitemap/submit.ts:60] |

## 1. 目的
要件定義書の承認の後、アフロの担当者が予定日 3 つ（制作の完了予定・納品予定日・公開予定日）と作業ごとの予定（WBS 6 行）を入れ、お客様の承認を得る。承認の後は WBS で進み具合を見せる [FACT:code src/live/schedule.ts:10] [FACT:code src/live/pages/LiveSchedulePage.tsx:35]。

## 2. 利用者（権限の正は [`docs/system/permissions.md`](../../system/permissions.md)）
| 利用者 | できること |
|---|---|
| 管理者 | 全案件で開発者と同じ操作（予定日・WBS・依頼・取り下げ・再計画）＋代理承認 [FACT:code firestore.rules:794] [FACT:code firestore.rules:799] |
| 担当の開発者（memberUids） | 予定日・WBS・担当名・完了印の保存、承認の依頼・取り下げ・再計画。承認はできない [FACT:code firestore.rules:794] [FACT:code src/live/repositories.tsx:597] |
| お客様（自分の案件） | 依頼された版を見て承認する。下書き・メモ・担当名・保存者・構築タスクは見えない [FACT:code firestore.rules:514] [FACT:code firestore.rules:515] [FACT:code src/live/portalSchedule.ts:6] |
| 担当外の開発者・他案件のお客様・無効化・未ログイン | 読み書きとも拒否 [FACT:code firestore.rules:514] |

## 3. ユーザーストーリー
- US-01 担当者として、要件定義書の承認の後に、案を元に予定日を入れて保存したい。
- US-02 担当者として、予定日から自動で作られた WBS を直し、担当名と完了印を付けたい。
- US-03 担当者として、お客様に承認を依頼し、必要なら理由を付けて取り下げたい。
- US-04 お客様として、依頼された予定日と WBS を確認して承認したい。
- US-05 管理者として、口頭で承認をもらったときに理由つきで代理承認したい。
- US-06 担当者として、承認済みの予定日を理由つきで変え（再計画）、もう一度承認をもらいたい。
- US-07 お客様として、再計画の間も最後に承認した日程と「調整中」の案内を見たい。

## 4. 機能要件
| ID | 要件 | 根拠 |
|---|---|---|
| FR-006-01 | 書けるのは要件定義書が approved で、案件がアーカイブでないときだけ（事後の archived も見る） | [FACT:code firestore.rules:647] [FACT:code src/live/repositories.tsx:392] |
| FR-006-02 | 最初の保存（init）は、要約 `schedule {draft, revision 0}`・current・internal を同じ書き込みで作る。WBS・完了印は持たない | [FACT:code src/live/repositories.tsx:422] [FACT:code firestore.rules:707] |
| FR-006-03 | 予定日の案: 開始日＝max(要件定義書の承認の翌日, 今日)。公開予定日＝案件の公開予定日 → ヒアリングの希望時期（q-schedule）→ 標準 120 日の順。納品＝公開の 7 日前、制作の完了＝30 日前。短いときは同じ比率で縮める。案は入力欄の初期値だけで、保存するまで何も書かない | [FACT:code src/features/schedule/proposeSchedule.ts:114] [FACT:code src/features/schedule/proposeSchedule.ts:147] [FACT:code src/live/pages/LiveSchedulePage.tsx:121] [FACT:code src/features/schedule/ScheduleView.tsx:48] |
| FR-006-04 | 予定日の検査: YYYY-MM-DD・2000〜2099 年・制作の完了 ≤ 納品 ≤ 公開（同日可）・制作の完了は任意。暦に無い日（2/30）は画面だけで止める | [FACT:code firestore.rules:642] [FACT:code src/live/schedule.ts:70] [FACT:code src/live/schedule.ts:240] |
| FR-006-05 | WBS は 6 行固定（サイトマップ・デザイン・構築・制作の確認・品質・公開）。行ごとに開始 ≤ 終了。初期値は予定日と開始日から計算する | [FACT:code firestore.rules:638] [FACT:code firestore.rules:670] [FACT:code src/features/schedule/liveScheduleUi.ts:22] |
| FR-006-06 | 完了印は構築以外の 5 行に付ける。付けた・外したときは internal.marks に本人・時刻・状態を同じ書き込みで残す。構築の進捗は構築タスクの完了数から出す | [FACT:code firestore.rules:657] [FACT:code firestore.rules:673] [FACT:code src/live/schedule.ts:387] |
| FR-006-07 | 予定日を変える保存で、保存済みの WBS を新しい予定日で作り直すかを聞く（完了印は残す） | [FACT:code src/live/pages/LiveSchedulePage.tsx:178] [FACT:code src/live/pages/LiveSchedulePage.tsx:153] |
| FR-006-08 | 承認の依頼（submit）: draft → requested、版 +1（最大 50）。下書きの予定日を current に写し、approvals に submit の記録（予定日と WBS の写し）を作る。直前の保存が失敗していたら依頼しない | [FACT:code src/live/repositories.tsx:475] [FACT:code src/live/repositories.tsx:479] [FACT:code firestore.rules:767] |
| FR-006-09 | 取り下げ（withdraw）: requested → draft。理由が必須（お客様にも見える） | [FACT:code src/live/repositories.tsx:515] [FACT:code firestore.rules:825] |
| FR-006-10 | お客様の承認: requested → approved。表示した版の予定日と WBS を承認の記録に写す。要約に approvedRevision・approvedAt・approvedBy・approvalId を書く | [FACT:code src/live/repositories.tsx:571] [FACT:code firestore.rules:779] [FACT:code firestore.rules:832] |
| FR-006-11 | 代理承認: 管理者だけ・理由必須。要約に approvedVia proxy。依頼の日時が開いたときと同じこと | [FACT:code src/live/repositories.tsx:601] [FACT:code src/live/repositories.tsx:561] [FACT:code firestore.rules:839] |
| FR-006-12 | 再計画（reopen）: approved → draft。理由必須。予定日の変更と同じ書き込み。approvedRevision は残す | [FACT:code src/live/repositories.tsx:531] [FACT:code firestore.rules:758] [FACT:code firestore.rules:828] |
| FR-006-13 | 承認の記録（approvals の schedule-r{版}-{操作}）は追記だけ | [FACT:code firestore.rules:499] |
| FR-006-14 | お客様の表示: 未作成・版 0・差し戻し後で承認歴なし → 「ご用意します」。依頼中・承認済み → その版。再計画中 → 最後に承認した版と「調整中」の案内 | [FACT:code src/live/schedule.ts:209] [FACT:code src/live/portalSchedule.ts:39] |
| FR-006-15 | 案件の段階: スケジュール未作成 21%・下書き 23%・依頼中 23%（承認待ち 1）・承認済み 25%。一度承認されたら段階はサイトマップへ進む（再計画中も戻らない） | [FACT:code src/live/model.ts:132] [FACT:code src/live/model.ts:169] |
| FR-006-16 | 一覧の公開予定日は、依頼済みの公開予定日、無ければ案件の launchDate（日本時間の暦日）。launchDate は書き換えない | [FACT:code src/live/schedule.ts:420] [FACT:code src/live/model.ts:173] |

## 5. 業務ルール
| # | ルール | 根拠 |
|---|---|---|
| BR-01 | 状態は draft／requested／approved の 3 つ。状態の正は案件文書の要約 `projects.schedule` | [FACT:code src/live/schedule.ts:16] [FACT:code src/live/schedule.ts:18] |
| BR-02 | revision（版）は依頼のたびに +1。approvedRevision は最後に承認された版で、再計画しても消えない（本人の承認で approvedVia を消す） | [FACT:code firestore.rules:767] [FACT:code firestore.rules:775] [FACT:code src/live/repositories.tsx:575] |
| BR-03 | 予定日（internal.draft）を変えられるのは draft の間だけ。依頼中は止める（取り下げてから）。承認済みは再計画で変える | [FACT:code firestore.rules:758] [FACT:code src/live/repositories.tsx:432] [FACT:code src/live/repositories.tsx:433] |
| BR-04 | WBS・担当名・メモは依頼中・承認済みでも変えられる（承認は外れない）。依頼中に変えたら、お客様は開き直してから承認する | [FACT:code firestore.rules:738] [FACT:code src/live/pages/LiveSchedulePage.tsx:108] [OPEN Q-320] |
| BR-05 | 楽観ロック: current・internal の editSeq は保存ごとに +1。開いた時点と違えば「ほかの人が先に保存しました」 | [FACT:code firestore.rules:737] [FACT:code src/live/schedule.ts:352] |
| BR-06 | 承認の記録の写し（予定日・WBS）は current と完全に一致すること（古い表示のままの承認は拒否） | [FACT:code firestore.rules:649] [FACT:code firestore.rules:832] |
| BR-07 | 理由（取り下げ・再計画・代理承認）: 前後の空白を除いて 1〜200 字・改行と制御文字は不可。メモは 0〜200 字、担当名は 1〜30 字 | [FACT:code firestore.rules:653] [FACT:code firestore.rules:701] [FACT:code firestore.rules:690] |
| BR-08 | 版の上限は 50（51 回目の依頼は拒否） | [FACT:code firestore.rules:767] [FACT:code src/live/repositories.tsx:488] [OPEN Q-322] |

## 6. 例外・エラー
| 失敗 | 動き | 画面の文言（要旨） |
|---|---|---|
| 要件定義書が未承認・アーカイブ中 | 画面は見るだけ。Rules も拒否 | 「要件定義書の承認の後に…」「アーカイブ中の案件は変更できません」[FACT:code src/live/repositories.tsx:392] |
| ほかの人が先に保存（editSeq の違い） | 保存しない。最新を読み込む | 「ほかの人が先に保存しました」[FACT:code src/live/schedule.ts:360] |
| 承認時に内容が変わっていた | 承認しない | 「内容が変わりました。最新を読み込みました」[FACT:code src/live/repositories.tsx:566] |
| 代理承認の時に再依頼されていた | 承認しない | 「スケジュールが更新されました…」[FACT:code src/live/repositories.tsx:561] |
| 同じ版の二重の承認（2 タブ） | 同じ種類の記録があれば成功扱い。お客様と代理がぶつかれば事実を出す | 「お客様がすでに承認しています」等 [FACT:code src/live/repositories.tsx:556] [FACT:code src/live/repositories.tsx:582] |
| 依頼中に予定日を変える | 保存しない | 「依頼を取り下げてから変えてください」[FACT:code src/live/repositories.tsx:432] |
| WBS の作り直しだけ失敗（予定日は保存済み） | 注意と再実行のボタンを出す。他の端末で予定日が変わっていたら書かない | [FACT:code src/live/pages/LiveSchedulePage.tsx:159] |
| Rules の拒否（担当が外れた等） | 「権限がありません」 | [FACT:code src/live/repositories.tsx:386] |
| お客様が読めない版（Rules の拒否） | 未作成と同じ表示 | [FACT:code src/live/pages/LivePortalSchedulePage.tsx:35] |

## 7. AI の利用
該当なし（予定日の案はルールで作る。外部 AI へ何も送らない）[FACT:code src/features/schedule/proposeSchedule.ts:162]。計画メモの「案 A（AI）」は未実装（§9）。

## 8. 受け入れ基準（現状から作成。意図した仕様かは [INFERENCE]）
| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT006-01 | 要件定義書が承認前・アーカイブ中の案件では、admin・担当の開発者とも保存できない | 異常 |
| AC-FEAT006-02 | admin（担当外でも）・担当の開発者は init・保存できる。担当外の開発者・お客様・無効化は拒否 | 権限 |
| AC-FEAT006-03 | 予定日の順序逆転・範囲外の年・6 行に足りない WBS・201 字のメモ・31 字の担当名は画面で止まり、直接書いても Rules が拒否する（暦に無い日は画面だけ） | 異常 |
| AC-FEAT006-04 | 依頼すると版が +1、submit の記録が 1 件増え、要約は requested。依頼中は予定日を変えられない（WBS は変えられる） | 正常 |
| AC-FEAT006-05 | 承認はお客様本人（side client・proxy なし）か、admin の代理（理由つき）だけ。開発者は承認できない | 権限 |
| AC-FEAT006-06 | 古い版・古い WBS の写しでの承認、取り下げ後の承認、二重の承認は拒否 | 異常 |
| AC-FEAT006-07 | 同じ editSeq から 2 回保存すると 2 回目は拒否（黙って上書きしない） | 異常 |
| AC-FEAT006-08 | お客様は internal を読めず、版 0 の current も読めない。画面にメモ・担当名・保存者・構築タスクが出ない | 権限 |
| AC-FEAT006-09 | 取り下げ・再計画は理由が必須で、成立後に再依頼すると版が +1 になる | 正常 |
| AC-FEAT006-10 | 構築の行の進捗は構築タスクの完了数で、他の行は完了印。お客様の「遅れ」は「調整中」 | 正常 |
| AC-FEAT006-11 | 承認の記録は誰も更新・削除できない | 権限 |
| AC-FEAT006-12 | 予定日の案は決められた規則で決まり（同じ入力なら同じ案）、保存するまで何も書かない | 正常 |
| AC-FEAT006-13 | 再計画中のお客様には、最後に承認した版と「調整中」の案内が出て、承認のボタンは出ない | 正常 |

## 9. 計画メモとのずれ
- LIVE_SCHEDULE_AI_REQUIREMENTS §0.1 は「予定日の入力は空欄から始まる」と書くが、今はルールの案（案 B）が初期値に入る [FACT:code src/features/schedule/ScheduleView.tsx:48]。案 A（AI）は作っていない（origin は rule だけ）[FACT:code src/features/schedule/proposeSchedule.ts:162] [OPEN Q-324]
- LIVE_SCHEDULE_WBS §13 は「サイトマップ・デザインの live 化は範囲外」だが、今はスケジュールの承認後にサイトマップへ進む [FACT:code src/live/model.ts:171]。model.ts のコメント「承認済みの先（制作）は live にまだ無い」は古い [FACT:code src/live/model.ts:129]
- FEATURES.md は「スケジュール・WBS の作成、お客様の承認」。お客様の差し戻しボタンは無い（相談で代替。LIVE_SCHEDULE_WBS §13 どおり）。FEAT-005 の [OPEN Q-313] と同じ論点
- demo では管理者は見るだけ（開発者画面だけ入力）だが、live の管理者は全操作できる（L-14）[FACT:code src/features/schedule/SchedulePage.tsx:13] [FACT:code src/live/pages/LiveSchedulePage.tsx:36]

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-320 | IMPORTANT | お客様の承認の対象に WBS を含めるか。今は承認後も WBS を変えられ、承認は外れない（承認の記録の WBS と今の WBS がずれる） | A 合意は予定日 3 つだけ、WBS は「予定」として変えてよいと販売資料・画面に明記（推奨: 今の動き・運用の手間が小さい）／B WBS を変えたら再承認 | firestore.rules:738（WBS の分岐は状態を問わない）・:726 の受容コメント L-B |
| Q-321 | NON-BLOCKING | 取り下げ後（draft・版 1 以上）の current を、お客様は直接読めば読める（画面は出さない）。このままでよいか | A 受容（L-15。中身は一度お客様に見せた版。推奨）／B Rules で状態も見る | firestore.rules:514、tests/rules/schedule.test.mjs:411 |
| Q-322 | NON-BLOCKING | 版の上限 50 に達した案件の扱い（今は依頼できなくなり、戻す手段が無い） | A 上限のまま運用で避ける（推奨: 実害が出るほどの回数は想定しにくい）／B 管理者が解除する手段を作る | firestore.rules:767 |
| Q-323 | NON-BLOCKING | 暦に無い日（2/30）は Rules では通る（画面だけで止める）。このままでよいか | A 受容（L-12。推奨）／B Rules で暦を検査（式数の上限との兼ね合い） | firestore.rules:636 の注記、tests/rules/schedule.test.mjs:291 |
| Q-324 | IMPORTANT | 販売資料で「AI がスケジュールを作る」と書くか | A「ルールで案を作り、担当者が直す」と書く（推奨: 実装どおり）／B 案 A（AI）を作ってから書く | proposeSchedule.ts:162 の origin 'rule' |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
