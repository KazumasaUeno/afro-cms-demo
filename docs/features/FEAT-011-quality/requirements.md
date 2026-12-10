---
doc_id: DOC-REQ-FEAT011
doc_type: requirements-spec
title: 品質管理（段階5）要件定義書
features: [FEAT-011]
version: 0.2.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-DSN-FEAT011, DOC-UTS-FEAT011, DOC-REQ-FEAT012, DOC-REQ-FEAT010, DOC-REQ-FEAT003]
code: [functions/src/quality/**, functions/src/build/**, src/live/build.ts, src/live/pages/LiveBuildPanel.tsx, src/shared/quality/**, src/shared/stage58/**, src/live/quality.ts, src/live/qualityV1.ts, src/live/pages/LiveQualityPage.tsx, src/live/pages/LiveQualityData.tsx, src/live/pages/LivePortalQualityPage.tsx, src/features/quality/**, src/features/portal/PortalQualityView.tsx, firestore.rules#quality]
tests: [tests/unit/qualityV1Registry.test.mjs, tests/unit/qualityV1Ui.test.mjs, tests/unit/stg58QualityParse.test.mjs, tests/unit/stg58SharedQuality.test.mjs, tests/unit/stg58UiQuality.test.mjs, tests/functions/stg58-quality-flow.test.mjs, tests/functions/quality-na.test.mjs, tests/rules/stg58-stage0.test.mjs]
prs: []
superseded_by: null
---
# 品質管理（段階5）要件定義書（FEAT-011）

> 本書は **live 版（Firebase）の現在の動き**をコードから読み取ったもの（基準: worktree HEAD 09742db）。正式な仕様として承認されたものではない [INFERENCE]。
> demo 版（localStorage の見本）は §9 に違いだけを書く。
> 作業メモ: [LIVE_STAGES_5_8_REQUIREMENTS.md](../../design/LIVE_STAGES_5_8_REQUIREMENTS.md) §3（AC-Q01〜Q17）・[LIVE_STAGES_5_8_DATA.md](../../design/LIVE_STAGES_5_8_DATA.md)・[QUALITY_CHECKLIST_V1.md](../../design/QUALITY_CHECKLIST_V1.md)。コードと違う点は §10 に書く。

| 項目 | 値 |
|---|---|
| リスク | HIGH（納品検収の証跡。お客様の完了で案件が運用の段階へ進む） [INFERENCE] |
| 関連 | FEAT-010 お客様ポータル、FEAT-012 リリース（live では省略）、FEAT-003 案件の段階、FEAT-013 CMS（運用の段階） |
| live の画面 | 管理者 `/quality`、開発者 `/dev/quality`、お客様 `/portal/quality` [FACT:code src/live/LiveApp.tsx:91] [FACT:code src/live/LiveApp.tsx:111] [FACT:code src/live/LiveApp.tsx:119] |
| 書き込み | すべてサーバーの callable（checkQuality・setQualityNa・transitionQuality）。クライアントからの直接の書き込みは Rules が全員拒否 [FACT:code functions/src/quality/index.ts:18] [FACT:code firestore.rules:567] |

## 1. 目的
サイトの納品前に、決まった品質基準（チェックリスト v1。161 項目）を「アフロ側の確認」と「お客様側の確認」の両方で済ませ、お客様の「完了」（納品検収）で案件を運用の段階へ進める。誰がいつ確認したか・どの項目を対象外にしたかを証跡として残す [INFERENCE]。

## 2. 利用者（Actors）
| 利用者 | live でできること | 根拠 |
|---|---|---|
| 管理者（担当外の案件も可） | アフロ側のチェック・一括・対象外、お客様への依頼・取り下げ、お客様に代わる完了（代理完了。理由必須） | [FACT:code functions/src/design/common.ts:129] [FACT:code functions/src/design/common.ts:148] [FACT:code src/live/pages/LiveQualityPage.tsx:106] |
| 開発者（担当案件だけ） | 管理者と同じ。ただし代理完了はできない | [FACT:code functions/src/design/common.ts:129] [FACT:code functions/src/quality/transition.ts:91] |
| お客様（自分の案件だけ） | 依頼後に、お客様側のチェック・章ごとのまとめて確認・「完了する」（納品検収） | [FACT:code functions/src/design/common.ts:138] [FACT:code functions/src/quality/check.ts:74] |
| 協力会社・無効なアカウント・未ログイン | 何もできない | [FACT:code functions/src/design/common.ts:129] [FACT:code functions/src/quality/check.ts:48] |

## 3. ユーザーストーリー
- US-011-1: 開発者として、制作の完了がお客様に承認されたら、品質チェックを始めてお客様へ依頼したい。
- US-011-2: 管理者・開発者として、161 項目をアフロ側で確認し、区分（個別・固定・選択）ごとにまとめてチェックしたい。確認しなくてよい項目は理由をつけて「対象外」にしたい。
- US-011-3: お客様として、各項目を確認してチェックを付け、全部済んだら「完了する」を押して納品検収を終えたい。
- US-011-4: 管理者として、お客様が操作できない事情があるとき、理由を残して代わりに完了したい。
- US-011-5: 全員として、誰がいつ依頼・取り下げ・完了したか（対象外の件数を含む）の履歴を見て、CSV で出したい。

## 4. 機能要件
| ID | 要件 | 根拠 |
|---|---|---|
| FR-011-01 | 品質基準はチェックリスト v1 の 161 項目・23 章。各項目は ID（例 `QA-01-01`・追加確認は `QA-04-X1`）、区分（個別 96・固定 36・選択 29）、時期（公開前 160・公開後 1）、確認対象・検証方法・合格基準を持つ | [FACT:code src/shared/quality/checklistV1.ts:19] [FACT:code tests/unit/qualityV1Registry.test.mjs:10] [FACT:code tests/unit/qualityV1Ui.test.mjs:20] |
| FR-011-02 | チェックリストは版で管理し、版の中身は変えない（文言を直すときは版を足す）。登録簿に無い版は「項目が未登録」とし、チェックも依頼もできない | [FACT:code src/shared/quality/registry.ts:44] [FACT:code src/shared/quality/registry.ts:49] [FACT:code src/live/pages/LiveQualityPage.tsx:60] |
| FR-011-03 | 案件で使う版は最初の書き込みで固定し、以後は別の版・別の内容の版を受け付けない | [FACT:code functions/src/quality/check.ts:82] [FACT:code functions/src/quality/check.ts:84] |
| FR-011-04 | 1 項目はアフロ側（確認者・日時）とお客様側（確認者・日時）の 2 つの印を持つ。どちらの側に付くかはサーバーが役割から決める（admin・開発者＝アフロ、お客様＝お客様）。確認者の名前・日時もサーバーが決める | [FACT:code functions/src/quality/core.ts:13] [FACT:code functions/src/quality/check.ts:89] |
| FR-011-05 | チェックはもう一度押すと外せる。既に付いている印は付け直さない（最初の確認者・日時を残す） | [FACT:code functions/src/quality/core.ts:26] [FACT:code functions/src/quality/core.ts:29] |
| FR-011-06 | アフロ側の一括チェック: 区分（個別・固定・選択）ごとに、全体または章の中で。未チェックで対象外でない項目だけに付ける。対象 0 件なら「すべてチェック済み（または対象外）」と出して送らない | [FACT:code src/live/qualityV1.ts:22] [FACT:code src/live/pages/LiveQualityPage.tsx:92] [FACT:code src/live/pages/LiveQualityPage.tsx:93] |
| FR-011-07 | お客様側の一括: 章ごとの「まとめて確認」。未確認で対象外でない項目だけ | [FACT:code src/live/pages/LivePortalQualityPage.tsx:93] |
| FR-011-08 | 対象外（N/A）: アフロ側（admin・担当の開発者）だけが、1 項目または章まとめて、理由（1〜200 字）を付けて対象外にでき、外せる。対象外の項目は両側とも済みとして数える。対象外にしても既に付いた印は消さない | [FACT:code functions/src/quality/na.ts:67] [FACT:code functions/src/quality/na.ts:41] [FACT:code functions/src/quality/core.ts:38] [FACT:code src/features/quality/CategoryDetailView.tsx:149] |
| FR-011-09 | 対象外の札・理由・付けた人・日時はお客様にも見える。お客様の画面は対象外の件数を案内する | [FACT:code src/features/quality/QualityItemParts.tsx:50] [FACT:code src/features/portal/PortalQualityView.tsx:112] |
| FR-011-10 | お客様への依頼（submit）は admin・担当の開発者が、制作の完了の承認後・品質チェックが下書き（draft）のときだけ。依頼で版（revision）が +1 になる | [FACT:code functions/src/quality/transition.ts:121] [FACT:code functions/src/quality/transition.ts:123] [FACT:code functions/src/quality/transition.ts:106] |
| FR-011-11 | 依頼の取り下げ（withdraw）は理由（1〜200 字）必須。お客様のチェックは消えない。理由はお客様にも履歴で見える | [FACT:code functions/src/quality/transition.ts:31] [FACT:code src/live/pages/LiveQualityPage.tsx:145] [FACT:code src/live/model.ts:328] |
| FR-011-12 | お客様は依頼中（requested）だけチェックを付け外しできる。依頼前は画面に「準備中」を出し、チェックの内容も読めない | [FACT:code functions/src/quality/check.ts:74] [FACT:code src/live/pages/LivePortalQualityPage.tsx:84] [FACT:code firestore.rules:565] |
| FR-011-13 | お客様の「完了する」（complete）は、全項目が「両側済み」または「対象外」のときだけ。押す前に確認のダイアログを出す。お客様側が全部済んでもアフロ側が残っていれば、その旨と件数を出す | [FACT:code functions/src/quality/transition.ts:158] [FACT:code src/features/portal/PortalQualityView.tsx:62] [FACT:code src/features/portal/PortalQualityView.tsx:117] |
| FR-011-14 | 完了は「画面に出ていた内容」と同じときだけ通す（押す直前に誰かが変えたら拒否し、最新を読み直す） | [FACT:code functions/src/quality/transition.ts:155] [FACT:code functions/src/quality/transition.ts:164] [FACT:code src/live/pages/LivePortalQualityPage.tsx:57] |
| FR-011-15 | 管理者の代理完了（proxyComplete）: 理由必須。条件は FR-011-13 と同じ。記録に「代理」と理由が残る | [FACT:code functions/src/quality/transition.ts:33] [FACT:code functions/src/quality/transition.ts:136] |
| FR-011-16 | 完了すると同じ書き込みで、承認の記録 1 件と、運用の開始（acceptedAt）を作る。案件の段階は運用（進捗 88）へ進み、リリースの段階は経由しない | [FACT:code functions/src/quality/transition.ts:173] [FACT:code functions/src/quality/transition.ts:179] [FACT:code src/shared/stage58/stage.ts:17] |
| FR-011-17 | 完了後・アーカイブ中・制作の完了の承認前は、誰も（管理者も）チェック・対象外・依頼を変えられない。画面には理由を 1 つだけ出す（完了 → アーカイブ → 承認前の順） | [FACT:code functions/src/quality/check.ts:71] [FACT:code functions/src/quality/check.ts:73] [FACT:code src/live/quality.ts:117] |
| FR-011-18 | 画面に、全体の完了率・アフロ確認率・お客様承認率・未完了件数・章ごとの進捗（対象外の件数）・未完了の項目（上位 5 章・各 3 件）を出す | [FACT:code src/features/quality/QualityView.tsx:119] [FACT:code src/features/quality/QualityView.tsx:259] |
| FR-011-19 | 承認の履歴（案件の分・新しい順に最大 30 件）を品質の画面に出す。依頼・取り下げ・完了の行に「（対象外 N 件）」を付ける。CSV には完了の行に対象外の項目 ID を付ける（理由の本文は入れない） | [FACT:code src/features/quality/QualityView.tsx:281] [FACT:code src/live/model.ts:326] [FACT:code src/features/projects/approvalCsv.ts:18] |
| FR-011-20 | 案件の段階・進捗: 制作の完了の承認後は「品質」（進捗 64）。下書き・依頼中は 64＋round(30×済み数/項目数)。依頼中で全項目済みならお客様の完了待ち（要対応 1） | [FACT:code src/shared/stage58/stage.ts:22] [FACT:code src/shared/stage58/stage.ts:25] [FACT:code src/shared/stage58/stage.ts:31] |
| FR-011-21 | お客様ポータルの節目「品質チェック」に、お客様側の済み数（対象外を含む）／項目数を出す | [FACT:code src/live/quality.ts:60] [FACT:code src/live/pages/LiveProjectDetailPage.tsx:85] |

**自動チェックについて**: live には項目を自動で検査する機能は無い（functions/src/quality に検査の処理は無い。callable は 3 つだけ）[FACT:code functions/src/quality/index.ts:18]。

## 5. 業務ルール
| # | ルール | 根拠 |
|---|---|---|
| BR-011-1 | 項目の「済み」は、アフロ側とお客様側の両方の印がある、または対象外 | [FACT:code functions/src/quality/core.ts:38] [FACT:code src/features/quality/qualityStats.ts:29] |
| BR-011-2 | お客様の完了は、アフロ側も全部済んでからでないと押せない（完了後は誰も変えられないため） | [FACT:code src/features/portal/PortalQualityView.tsx:60] [FACT:code src/features/portal/PortalQualityView.tsx:62] |
| BR-011-3 | 側・確認者・日時・状態・件数はサーバーが決める。入力にそれらのキーがあれば拒否する | [FACT:code functions/src/quality/check.ts:32] [FACT:code functions/src/quality/transition.ts:38] |
| BR-011-4 | 対象外を付け外しできるのはアフロ側だけ。お客様は変えられない（不明点はアフロへ連絡） | [FACT:code functions/src/quality/na.ts:67] [FACT:code src/features/portal/PortalQualityView.tsx:112] |
| BR-011-5 | 完了の記録には、完了時点の全項目の内容から作った確認用の値（checksHash）と、対象外の件数・項目 ID を残す（理由の本文は記録に写さない。正は quality/current） | [FACT:code functions/src/quality/transition.ts:165] |
| BR-011-6 | 承認の記録は追記のみ（作るだけ。上書き・削除できない）。同じ案件の制作の完了・品質の記録は前の記録と連鎖させる | [FACT:code functions/src/quality/transition.ts:178] [FACT:code functions/src/build/common.ts:95] |
| BR-011-7 | 品質チェックの完了で納品検収とし、リリース（FEAT-012）の段階は live では飛ばして運用へ入る | [FACT:code functions/src/quality/transition.ts:170] [FACT:code src/shared/stage58/stage.ts:17] |
| BR-011-8 | 全項目を対象外にしても完了できる（サーバーは WARN ログを残すだけ） | [FACT:code functions/src/quality/transition.ts:188] [OPEN Q-505] |

## 6. 例外・エラー
画面の文言は `stageErrorText` が理由のコードから作る [FACT:code src/live/pages/LiveQualityData.tsx:43]。

| # | 条件 | live の挙動 | 根拠 |
|---|---|---|---|
| EX-011-1 | 一括の対象がすべてチェック済み（または対象外） | 「…すべてチェック済み（または対象外）です」と出し、送らない | [FACT:code src/live/pages/LiveQualityPage.tsx:93] |
| EX-011-2 | 制作の完了の承認前に操作 | 拒否（build-not-approved）「制作の完了がお客様に承認されてから行えます」。画面は鍵の理由を出す | [FACT:code functions/src/quality/check.ts:71] [FACT:code src/live/pages/LiveQualityData.tsx:30] |
| EX-011-3 | 完了後に操作 | 拒否（completed）。画面は鍵の表示 | [FACT:code functions/src/quality/check.ts:73] [FACT:code src/features/portal/PortalQualityView.tsx:107] |
| EX-011-4 | お客様が依頼前に操作・URL を直接開いた | 拒否（not-requested）。画面は「準備中」 | [FACT:code functions/src/quality/check.ts:74] [FACT:code src/live/pages/LivePortalQualityPage.tsx:84] |
| EX-011-5 | 押す直前に内容が変わった（editSeq・checksHash の不一致） | aborted「画面を開いたあとに内容が変わりました…」。最新を読み直す | [FACT:code functions/src/quality/transition.ts:155] [FACT:code src/live/pages/LiveQualityData.tsx:46] |
| EX-011-6 | 未済の項目が残っている | 拒否（incomplete・件数）「まだ両側のチェックが済んでいない項目があります」。お客様の画面は読み直す | [FACT:code functions/src/quality/transition.ts:158] [FACT:code src/live/pages/LiveQualityData.tsx:37] |
| EX-011-7 | 版が未登録・版の不一致・版に無い項目 ID | checklist-missing ／ checklist-mismatch ／ invalid-argument。何も書かない | [FACT:code functions/src/quality/check.ts:78] [FACT:code functions/src/quality/check.ts:86] |
| EX-011-8 | 権限なし（担当外・アーカイブ等） | 「権限がありません（担当が変わった・アーカイブされた可能性があります）」 | [FACT:code src/live/pages/LiveQualityData.tsx:47] |
| EX-011-9 | 通信の失敗 | 「通信に失敗しました…」 | [FACT:code src/live/pages/LiveQualityData.tsx:53] |
| EX-011-10 | 同じ依頼・完了が二重に届いた（同じ内容の記録が既にある） | 成功として返す（duplicate）。内容が違えば conflict | [FACT:code functions/src/quality/transition.ts:111] [FACT:code functions/src/quality/transition.ts:117] |
| EX-011-11 | 版の上限（50）を超える依頼 | 拒否（revision-limit） | [FACT:code functions/src/quality/transition.ts:107] [FACT:code functions/src/build/common.ts:25] |

## 7. 権限
権限表の正は `docs/system/permissions.md`（DOC-PERM-SYSTEM）。live の境界はサーバー（callable の認可と Rules）。画面の出し分けは境界ではない [INFERENCE]。

| 操作 | 管理者 | 開発者 | お客様 | 根拠 |
|---|---|---|---|---|
| quality/current を読む | ○ | ○（担当） | 依頼中・完了後だけ | [FACT:code firestore.rules:564] [FACT:code firestore.rules:565] |
| アフロ側チェック・一括・対象外 | ○（担当外も可） | ○（担当） | × | [FACT:code functions/src/design/common.ts:129] |
| お客様側チェック・完了 | × | × | ○（自分の案件・依頼中） | [FACT:code functions/src/design/common.ts:138] |
| 依頼・取り下げ | ○ | ○（担当） | × | [FACT:code functions/src/quality/transition.ts:91] |
| 代理完了 | ○（理由必須） | × | × | [FACT:code functions/src/design/common.ts:148] |
| quality/current・品質の記録を直接書く | × | × | × | [FACT:code firestore.rules:567] [FACT:code firestore.rules:335] |

## 8. 受入基準（live の動きから作成。正式な基準かは未承認 [INFERENCE]。作業メモの AC-Q を括弧で対応させる）
| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT011-01 | 161 項目・23 章・区分 96/36/29 が出る。demo の「代表 N 問を収録」は出ない（AC-Q05） | 正常 |
| AC-FEAT011-02 | アフロ側のチェックを付けると確認者と日時が残り、もう一度押すと消える。区分の一括は未チェックかつ対象外でない項目だけに付く（AC-Q06） | 正常 |
| AC-FEAT011-03 | お客様・開発者が側・uid・名前を偽って送ると拒否される（AC-Q08） | 異常 |
| AC-FEAT011-04 | お客様は依頼前にチェックを付けられず、quality/current も読めない（AC-Q07） | 異常 |
| AC-FEAT011-05 | 対象外は理由（1〜200 字）必須。アフロ側だけが付け外しでき、両側とも済みとして数えられる。印は消えない | 正常／異常 |
| AC-FEAT011-06 | 全項目が両側済み（または対象外）でないと完了できない。押す直前に 1 件外されたら aborted（AC-Q09） | 異常 |
| AC-FEAT011-07 | お客様が完了すると、承認の記録 1 件（checksHash・対象外の件数と ID）と運用の開始が同時にでき、段階が運用・88 になる（AC-Q10） | 正常 |
| AC-FEAT011-08 | 完了後は管理者を含め誰もチェック・対象外・依頼・取り下げを書けない（AC-Q11） | 異常 |
| AC-FEAT011-09 | 管理者は理由を付けて代理完了できる。条件は AC-FEAT011-06 と同じ。開発者は代理完了できない（AC-Q12） | 正常／異常 |
| AC-FEAT011-10 | 取り下げ（理由必須）→ 再依頼で版が +1 になり、お客様のチェックは残る（AC-Q13） | 正常 |
| AC-FEAT011-11 | 版に無い項目 ID・案件に固定した版と違う版は書けない（AC-Q14） | 異常 |
| AC-FEAT011-12 | お客様ポータルの節目「品質チェック」に済み数／項目数が出る（AC-Q15） | 正常 |
| AC-FEAT011-13 | アーカイブ中の案件では、どの書き込みも拒否される（AC-Q16） | 異常 |
| AC-FEAT011-14 | 履歴に依頼・取り下げ・完了（代理）と「対象外 N 件」が出て、CSV の完了の行に対象外の項目 ID が出る（理由の本文は出ない） | 正常 |
| AC-FEAT011-15 | 鍵の理由は 1 つだけ出る（制作の承認前の案件に「お客様が完了済み」と出さない） | 異常 |
| AC-FEAT011-16 | 登録簿に版が無いときは demo の見本の項目を出さず「未登録」を出し、チェックも依頼もできない | 異常 |

## 9. demo との違い
| 項目 | demo（localStorage） | live |
|---|---|---|
| 項目 | 12 カテゴリ・資料上 110 問のうち 58 問を収録、A/B 区分 [FACT:code src/data/quality.ts:3] [FACT:code tests/unit/qualityV1Ui.test.mjs:37] | v1 の 161 項目・23 章、区分は個別・固定・選択（A/B は使わない） [FACT:code src/live/qualityV1.ts:57] |
| 対象外 | 無い | あり（FR-011-08） |
| 依頼できる人 | 開発者だけ | admin・担当の開発者（FR-011-10） |
| 取り下げ・代理完了・二重送信・競合 | 無い | あり |
| 完了後 | 「リリース画面へ」 | 運用の段階へ（リリースは省略） |
| 画面 | `/quality`・`/dev/quality`・`/portal/quality` [FACT:code src/App.tsx:81] [FACT:code src/App.tsx:100] [FACT:code src/App.tsx:124] | 同じパス・同じ見た目の部品（View）に live の値を渡す [FACT:code src/live/pages/LiveQualityPage.tsx:116] |

## 10. 作業メモとコードの違い（drift）
| # | メモ | コード（正） |
|---|---|---|
| D-1 | AC-Q05「110 問・12 カテゴリ」（NC-3） | 161 項目・23 章（2026-12-10 のユーザー決定で v1 を登録）[FACT:code src/shared/quality/checklistV1.ts:19] |
| D-2 | AC-Q06「A 区分一括・B 区分一括」 | 区分は個別・固定・選択 [FACT:code src/live/qualityV1.ts:22] |
| D-3 | QUALITY_CHECKLIST_V1 F5「1 回 110 件まで」 | 200 件まで [FACT:code src/shared/quality/registry.ts:8] |
| D-4 | NC-2「制作中のサイト（ステージング URL）を新しいタブで開く」 | 品質の画面のボタンは常に押せない（SitePreviewPendingButton）。URL は制作の完了の欄にだけ出る [FACT:code src/live/pages/LiveQualityPage.tsx:125] [FACT:code src/features/quality/SitePreviewButton.tsx:43] [OPEN Q-503] |
| D-5 | お客様の完了の確認文「アフロが公開の準備に進みます」 | live は公開（リリース）を経由せず運用へ [FACT:code src/features/portal/PortalQualityView.tsx:211] [OPEN Q-504] |
| D-6 | — | 依頼ボタンは draft のときだけ出る。draft は最初のチェックか対象外の書き込みで作られるので、1 件も触っていない案件では依頼できない [FACT:code src/live/pages/LiveQualityPage.tsx:108] [FACT:code functions/src/quality/check.ts:103] [FACT:code functions/src/quality/transition.ts:141] [OPEN Q-506] |

## 11. 制作の完了（build。品質チェックへ入る前の節目）
品質チェックの前提となる節目。callable は transitionBuild 1 つ（操作 declare・updateUrl・submit・withdraw・approve・proxyApprove・reopen）[FACT:code functions/src/build/transition.ts:25]。段階の番号の呼び方の違い（コードは制作の完了＝段階5・品質＝段階6 [FACT:code src/live/LiveApp.tsx:90]、FEATURES は品質＝段階5）は FEAT-012 の [OPEN Q-601] を参照。

| ID | 要件 | 根拠 |
|---|---|---|
| FR-011-30 | admin・担当の開発者が、トップデザイン承認後に「全ページの構築 完了」を宣言（declare）し、ステージングの URL を入れる。URL は https・ホスト必須・2,048 字以内・空白／制御文字／認証情報（@）なし | [FACT:code functions/src/build/transition.ts:105] [FACT:code src/shared/stage58/url.ts:8] |
| FR-011-31 | 宣言後に、お客様へ制作の完了の承認を依頼（submit。版 +1）。取り下げ（withdraw）は理由必須で宣言済みに戻る | [FACT:code functions/src/build/transition.ts:129] [FACT:code functions/src/build/transition.ts:29] |
| FR-011-32 | お客様本人が承認（approve）。画面で見た版と URL が今と同じときだけ。admin は理由つきで代理承認（proxyApprove） | [FACT:code functions/src/build/transition.ts:154] [FACT:code functions/src/build/transition.ts:156] [FACT:code functions/src/build/transition.ts:32] |
| FR-011-33 | 承認で案件は品質の段階（進捗 64）に入り、品質チェックを始められる | [FACT:code src/shared/stage58/stage.ts:31] [FACT:code functions/src/quality/check.ts:71] |
| FR-011-34 | 承認後の URL の変更（updateUrl）は再承認不要。変更ごとに記録 build-u{N}（前の URL つき）。上限 50 回 | [FACT:code functions/src/build/transition.ts:110] [FACT:code functions/src/build/transition.ts:112] |
| FR-011-35 | 承認後のやり直し（reopen。理由必須）は、品質チェックの依頼前だけ。依頼中・完了後は quality-started で拒否 | [FACT:code functions/src/build/transition.ts:160] |
| FR-011-36 | 画面: LiveBuildPanel を案件詳細・お客様の /portal/build・品質の画面（承認前だけ）に出す。代理承認のボタンは admin だけ | [FACT:code src/live/pages/LiveProjectDetailPage.tsx:138] [FACT:code src/live/LiveApp.tsx:118] [FACT:code src/live/pages/LiveQualityPage.tsx:142] [FACT:code src/live/pages/LiveBuildPanel.tsx:145] |

| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT011-30 | デザイン未承認・http・ホスト無しの URL では宣言できない。担当外・お客様は宣言できない（AC-Q01） | 異常 |
| AC-FEAT011-31 | 宣言 → 依頼で requested・版 1・記録 build-r1-submit。取り下げ → 再依頼で版 2、過去の記録は残る（AC-Q02） | 正常 |
| AC-FEAT011-32 | お客様の承認で approved・記録に URL の写し。版が違えば aborted。admin の代理は理由必須で記録に proxy（AC-Q03・Q04） | 正常／異常 |
| AC-FEAT011-33 | 品質が依頼中・完了後の reopen は拒否。承認後の URL 変更は再承認なしで記録 build-u{N} が残る | 異常／正常 |

## 以前の未決定事項の扱い（0.1.0 の Q-400〜403）
| 旧 Q | 今の状態 | 根拠 |
|---|---|---|
| Q-400（110 問の原本） | 解決: ユーザーが 2026-12-10 に v1（161 項目）を決め、登録済み | [FACT:code src/shared/quality/registry.ts:44] |
| Q-401（自動チェック） | 未決定のまま → Q-500 へ移す | — |
| Q-402（完了の取り消し） | 未決定のまま → Q-501 へ移す | — |
| Q-403（依頼前のお客様チェックをサーバーで拒否） | 解決: サーバーが not-requested で拒否する | [FACT:code functions/src/quality/check.ts:74] |

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-500 | NON-BLOCKING | 機械的に確認できる項目の自動検査を入れるか（旧 Q-401）。live には無い | A: v1 は手動だけ（推奨。外部の検査サービスは新規採用・費用が必要）／B: 自動検査を入れる | functions/src/quality/index.ts:18 |
| Q-501 | IMPORTANT | 完了の後に不備が見つかったとき、完了を取り消す手段が必要か（旧 Q-402・メモ NC-9）。live には取り消しが無い（transitionQuality の操作は submit・withdraw・complete・proxyComplete だけ） | A: v1 は取り消し不可。不備は運用の段階で直す（推奨。メモ NC-9 の既定）／B: 管理者だけが理由つきで取り消せる | functions/src/quality/transition.ts:29 |
| Q-502 | IMPORTANT | 固定 36 項目の合格基準が「標準仕様確認中」のまま v1 に入り、お客様にもそう見える。標準仕様が決まったら v2 を足すか | A: 標準仕様を決めて v2 を登録（進行中の案件は v1 のまま）（推奨）／B: v1 のまま運用 | src/shared/quality/checklistV1.ts:19、QUALITY_CHECKLIST_V1 §5 Q1 |
| Q-503 | IMPORTANT | 品質の画面の「制作中のサイトを見る」が live では常に押せない。制作の完了で入力したステージング URL を開けるようにするか | A: ステージング URL を開く（推奨。メモ NC-2 の意図）／B: 今のまま（URL は制作の完了の欄で見る） | src/live/pages/LiveQualityPage.tsx:125 |
| Q-504 | NON-BLOCKING | お客様の完了確認の文「アフロが公開の準備に進みます」を live の流れ（運用へ入る）に合わせて直すか | A: live では「運用の段階に入ります」等に変える（推奨）／B: 今のまま | src/features/portal/PortalQualityView.tsx:211 |
| Q-505 | IMPORTANT | 全項目（または大半）を対象外にしても完了できる。上限や管理者の確認を設けるか | A: 今のまま（WARN ログで監視）（推奨。対象外はお客様にも理由が見える）／B: 対象外の割合に上限を設ける | functions/src/quality/transition.ts:188 |
| Q-506 | NON-BLOCKING | 1 件もチェック・対象外を付けていない案件では依頼ボタンが出ない。チェック前でも依頼できるようにするか | A: 今のまま（アフロ側の確認を始めてから依頼）（推奨）／B: 制作の承認後すぐ依頼できる | src/live/pages/LiveQualityPage.tsx:108 |
| Q-507 | NON-BLOCKING | 公開後の項目（QA-18-X1 公開後スモークテスト）は完了の前に両側の確認が要る。運用上どう扱うか | A: 対象外（理由「公開後に実施」）かステージングで確認（推奨。メモ Q2 の既定）／B: 公開後の項目を完了の条件から外す仕組みを入れる | src/shared/quality/checklistV1.ts:147 |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（demo の現状調査） | 正式資料化 | | |
| 2026-12-10 | 0.2.0 | §11 制作の完了（build）を追加。全面改訂: live（v1 161 項目・対象外・依頼／取り下げ／完了／代理完了・履歴と CSV）の現状に書き換え。demo は §9 だけ。旧 Q-400〜403 を整理し Q-500〜507 に | live 実装のマージ（段階 5〜8） | | |
