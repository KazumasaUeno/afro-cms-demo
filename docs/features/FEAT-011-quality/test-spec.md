---
doc_id: DOC-UTS-FEAT011
doc_type: unit-test-spec
title: 品質管理（段階5）テスト仕様書（単体・結合）
features: [FEAT-011]
version: 0.1.0
status: draft
owner: qa-engineer
approver: null
created: 2026-12-10
updated: 2026-12-10
related: [DOC-REQ-FEAT011, DOC-DSN-FEAT011]
code: [functions/src/quality/**, src/shared/quality/**, src/shared/stage58/**, src/live/quality.ts, src/live/qualityV1.ts, src/live/pages/LiveQualityPage.tsx, src/live/pages/LiveQualityData.tsx, src/live/pages/LivePortalQualityPage.tsx, src/features/quality/**, firestore.rules#quality]
tests: [tests/unit/stg58BuildParse.test.mjs, tests/unit/stg58BuildSource.test.mjs, tests/functions/stg58-build-transition.test.mjs, tests/unit/qualityV1Registry.test.mjs, tests/unit/qualityV1Ui.test.mjs, tests/unit/stg58QualityParse.test.mjs, tests/unit/stg58SharedQuality.test.mjs, tests/unit/stg58SharedStage.test.mjs, tests/unit/stg58Hardening.test.mjs, tests/unit/stg58UiQuality.test.mjs, tests/unit/stg58Rules.test.mjs, tests/unit/stg58SharedWiring.test.mjs, tests/unit/finalFix58.test.mjs, tests/unit/qaFix2Live.test.mjs, tests/unit/p0Quality.test.mjs, tests/functions/stg58-quality-flow.test.mjs, tests/functions/quality-na.test.mjs, tests/functions/region-all.test.mjs, tests/rules/stg58-stage0.test.mjs]
prs: []
superseded_by: null
---
# 品質管理（段階5）テスト仕様書

> 単体（DOC-UTS-FEAT011）と結合（「## 結合」節 = DOC-ITS-FEAT011）を 1 ファイルに置く。既存テストは作業メモの ID（Q06〜Q17・NC-3・ST-14・C1〜C9 など）を持つが、本書は [DOC-REQ-FEAT011](requirements.md) の AC とファイル:行で対応を示す（テスト番号は振らない）。
> 一部の単体テストはソースの文字列を読む静的な確認（配線・文言・import の有無）で、画面を描画して確かめるものではない [FACT:code tests/unit/stg58UiQuality.test.mjs:1]。

## 単体テスト
（`npm run test:unit`。純関数を直接読む。functions の関数を読むものは事前に `npm --prefix functions run build` が要る [INFERENCE: FEAT-006 の実行記録と同じ前提]）

| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT011-01 | v1: 161 件・ID の一意性と形式・23 章・区分と時期の値。登録簿の ID の並び＝文言の並び、hash の再計算が定数と一致 | tests/unit/qualityV1Registry.test.mjs:10 ／ :28 ／ :93 | 既存 |
| AC-FEAT011-01 | 版の不変: 文言を 1 字・並びを変えると別の hash。生成器の不変条件（件数・重複・形式・区分・時期・制御文字） | tests/unit/qualityV1Registry.test.mjs:41 ／ :101 | 既存 |
| AC-FEAT011-01 | 画面のアダプター: 161 項目・23 章・区分 96/36/29。demo の既定値（58 収録・12 カテゴリ・110 問）は変わらない | tests/unit/qualityV1Ui.test.mjs:20 ／ :37 | 既存 |
| AC-FEAT011-01 | 文言（checklistV1）を import するのは qualityV1.ts だけ・registry は文言を import しない | tests/unit/qualityV1Ui.test.mjs:130 ／ tests/unit/qualityV1Registry.test.mjs:36 | 既存 |
| AC-FEAT011-01 | demo の「代表 N 問を収録」を live に出さない | tests/unit/stg58UiQuality.test.mjs:69 | 既存 |
| AC-FEAT011-02 | applyOps は自分の側だけ付け外しし、相手の側・他の項目を巻き込まない | tests/unit/stg58QualityParse.test.mjs:68 | 既存 |
| AC-FEAT011-03 | 入力の形（1〜200 件・itemId・checked）。側・uid・name・役割を偽るキーは拒否（トップレベルも各 op も）。側は役割から決まる | tests/unit/stg58QualityParse.test.mjs:14 ／ :28 ／ :51 ／ :58 | 既存 |
| AC-FEAT011-05 | 対象外は両側とも済み扱い（isComplete・computeStats・お客様の進捗） | tests/unit/qualityV1Ui.test.mjs:48 | 既存 |
| AC-FEAT011-05 | 上限 200 は共有の定数ひとつ。対象外の入力は理由の有無で形が決まる | tests/unit/qualityV1Ui.test.mjs:64 ／ tests/unit/stg58QualityParse.test.mjs:109 | 既存 |
| AC-FEAT011-05 | 対象外の理由は向きの制御文字・行／段落区切りを拒否 | tests/unit/stg58QualityParse.test.mjs:116 | 既存 |
| AC-FEAT011-06 | doneCount・missingItems は版の項目 ID を基準に数える | tests/unit/stg58QualityParse.test.mjs:84 | 既存 |
| AC-FEAT011-06 | 完了 hash: 画面とサーバーの式が一致（対象外 0 件・N 件）。未済・版なし・読めない時刻は null。二重実装を持たない | tests/unit/qualityV1Ui.test.mjs:93 ／ :108 ／ :122 | 既存 |
| AC-FEAT011-06 | checksHash: キー順に依存しない。projectId・版・hash・項目のどれを変えても変わる。digest の形（対象外は {na}）・重複の除去・ISO でない at の拒否・純 JS の sha256 | tests/unit/stg58SharedQuality.test.mjs:24 ／ :30 ／ tests/unit/qualityV1Registry.test.mjs:48〜:87 | 既存 |
| AC-FEAT011-06 | 完了ボタンは全項目が両側済みでないと押せず、拒否されたら読み直す（静的） | tests/unit/stg58UiQuality.test.mjs:83 | 既存 |
| AC-FEAT011-04 | お客様は依頼前は「準備中」、完了後は鍵の表示（静的） | tests/unit/stg58UiQuality.test.mjs:75 | 既存 |
| AC-FEAT011-07 | 段階の導出: build approved で quality・64、依頼中は 64＋round(30×done/total)（全項目済み 94・要対応 1）、完了で operation・88 | tests/unit/stg58SharedStage.test.mjs:9 ／ :21 ／ :29 ／ tests/unit/stg58Hardening.test.mjs:176 ／ :190 | 既存 |
| AC-FEAT011-09 | revision 0 の withdraw・complete・proxyComplete は拒否（submit の 0 は可）。complete は editSeq と checksHash、withdraw・proxyComplete は note | tests/unit/stg58QualityParse.test.mjs:36 ／ :100 | 既存 |
| AC-FEAT011-11 | 登録簿は v1 だけ。未登録の版は checklist-missing、版に無い項目 ID は拒否 | tests/unit/stg58SharedQuality.test.mjs:7 ／ :13 | 既存 |
| AC-FEAT011-12 | お客様の進捗（お客様の印＋対象外）／項目数。ポータルの節目 ⑥ と ⑦ の表示 | tests/unit/stg58UiQuality.test.mjs:89 ／ :106 ／ :115 | 既存 |
| AC-FEAT011-12 | 案件詳細の件数は登録簿・要約から（0/110 を出さない） | tests/unit/finalFix58.test.mjs:115 | 既存 |
| AC-FEAT011-14 | 履歴と CSV: 完了の対象外（件数・ID）と代理が出る。理由の本文は出ない | tests/unit/qualityV1Ui.test.mjs:140 | 既存 |
| AC-FEAT011-14 | 承認 ID の形（quality-r{N}-{action}）。kind quality は不明な記録にならない | tests/unit/stg58SharedStage.test.mjs:51 ／ :76 | 既存 |
| AC-FEAT011-15 | 鍵の理由の文言は理由ごとに 1 つ（制作の承認前に「お客様が完了済み」と出さない） | tests/unit/qualityV1Ui.test.mjs:166 | 既存 |
| AC-FEAT011-16 | 登録簿が空なら demo の見本の項目を出さず「未登録」 | tests/unit/qaFix2Live.test.mjs:78 | 既存 |
| （画面の配線） | 全ルートの登録・live 画面は props だけの View を使い demo の container を使わない・callable は入力づくりを通す・依頼ボタンは draft だけ・拒否理由の日本語の文 | tests/unit/stg58UiQuality.test.mjs:22 ／ :45 ／ :57 ／ :142 ／ :149 ／ :161 | 既存 |
| （画面の分割） | 品質の画面は props だけの View に分かれ、demo の container は View を通して描く | tests/unit/p0Quality.test.mjs:60〜:83 | 既存 |
| （Rules の静的確認） | build・quality の記録 kind はクライアントから作れない式。quality/current の get はお客様に requested・completed だけ、list は開けない | tests/unit/stg58Rules.test.mjs:86 ／ :131 | 既存 |
| （共有コードの写し） | src/shared/quality が functions/src/shared へ写り、--check が通る | tests/unit/stg58SharedWiring.test.mjs:10 ／ :19 | 既存 |
| （既存案件。作業メモ AC-Q17） | build・quality・operation を持たない既存の案件は段階が変わらない | tests/unit/stg58SharedStage.test.mjs:68 | 既存 |
| AC-FEAT011-30 | 制作の完了: declare・updateUrl は https の URL が必須（http・javascript・ホスト無し・制御文字・長すぎを拒否）。URL の判定は shared の isStagingUrl 1 か所 | tests/unit/stg58BuildParse.test.mjs:17 ／ :28 ／ tests/unit/stg58BuildSource.test.mjs:114 | 既存 |
| AC-FEAT011-32,33 | 制作の完了: 承認系は revision 必須、withdraw・reopen は note 必須、偽の申告・未知の action は拒否、記録 ID はサーバーが組む、未ログインは拒否 | tests/unit/stg58BuildParse.test.mjs:34 ／ :43 ／ :51 ／ :58 ／ :66 ／ :72 | 既存 |
| （制作の完了・品質の記録） | build・quality の承認記録は tx.create だけ（set・update・delete 0 件）・連鎖・complete は release を書かない（静的） | tests/unit/stg58BuildSource.test.mjs:21 ／ :36 ／ :42 ／ :52 | 既存 |

## 結合
（本節が DOC-ITS-FEAT011。`npm run test:functions` は functions をビルドしてエミュレータ（demo-afro-cms 固定）で callable の本体を実行する [FACT:code scripts/test-functions.mjs:2]。テストは登録簿を注入する（版 1 = 3 項目の小さな表）[FACT:code tests/functions/stg58-quality-flow.test.mjs:14]。`npm run test:rules` は Firestore Rules をエミュレータで検査）

| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT011-11,16 | 登録簿に無い版は checklist-missing。依頼も current も作らない | tests/functions/stg58-quality-flow.test.mjs:36 ／ tests/functions/quality-na.test.mjs:29 | 既存 |
| AC-FEAT011-15 | build が approved でなければ拒否（build-not-approved） | tests/functions/stg58-quality-flow.test.mjs:43 ／ tests/functions/quality-na.test.mjs:50 | 既存 |
| AC-FEAT011-02,03 | 側はサーバーが決める（開発者＝afro・お客様＝client）。name は accounts から。偽の side は拒否 | tests/functions/stg58-quality-flow.test.mjs:49 | 既存 |
| AC-FEAT011-11 | 版に無い項目 ID・存在しない版は拒否し何も書かない。版は最初の書き込みで固定。current が無くても固定した版と違えば mismatch | tests/functions/stg58-quality-flow.test.mjs:59 ／ :65 ／ tests/functions/quality-na.test.mjs:123 ／ :205 | 既存 |
| AC-FEAT011-04 | お客様は依頼前（draft）に付けられない（not-requested）。依頼後は付けられる | tests/functions/stg58-quality-flow.test.mjs:72 | 既存 |
| AC-FEAT011-03 | 担当外の開発者・他案件のお客様・協力会社は付け外しできない | tests/functions/stg58-quality-flow.test.mjs:80 | 既存 |
| AC-FEAT011-10 | withdraw（note 必須）でお客様のチェックは消えない | tests/functions/stg58-quality-flow.test.mjs:85 | 既存 |
| AC-FEAT011-06 | 全項目が両側済みでなければ incomplete {count}。complete 直前に 1 件外されたら aborted。checksHash が合わなければ完了しない | tests/functions/stg58-quality-flow.test.mjs:93 ／ :101 ／ :125 | 既存 |
| AC-FEAT011-07 | お客様の complete は記録に checksHash（再計算した値）を持ち、同じ TX で operation.acceptedAt を書く | tests/functions/stg58-quality-flow.test.mjs:110 | 既存 |
| AC-FEAT011-08 | 完了後はどのキーも変えない（付け外し・withdraw・再 complete を拒否）。対象外も拒否 | tests/functions/stg58-quality-flow.test.mjs:131 ／ tests/functions/quality-na.test.mjs:50 | 既存 |
| AC-FEAT011-09 | 開発者は complete できない。お客様は proxyComplete できない。admin の proxyComplete は note 必須・記録に proxy | tests/functions/stg58-quality-flow.test.mjs:143 | 既存 |
| AC-FEAT011-14 | 承認記録の連鎖（2 件目の prevHash は直前の build/quality の記録の hash） | tests/functions/stg58-quality-flow.test.mjs:151 | 既存 |
| AC-FEAT011-05 | 対象外の認可: お客様・担当外・協力会社・無効・メール不一致・未ログイン・archived は拒否し何も書かない | tests/functions/quality-na.test.mjs:36 ／ :44 | 既存 |
| AC-FEAT011-05 | 対象外の入力: 理由 0 字・201 字・制御文字・空白だけ・na:false の note・未知キー・空配列・201 件・不正 ID は拒否 | tests/functions/quality-na.test.mjs:60 | 既存 |
| AC-FEAT011-05 | 保存の形（reason・uid・ISO の at・name）、前後の空白の除去、done の増加、最初の書き込みで draft・total | tests/functions/quality-na.test.mjs:70 | 既存 |
| AC-FEAT011-05 | 冪等（同じ理由は noop・違えば上書き・重複 ID は 1 件）。外しても印は残る。印を外しても理由は残る | tests/functions/quality-na.test.mjs:83 ／ :101 ／ :112 | 既存 |
| AC-FEAT011-06,07 | 対象外を含めて complete が通り、記録に naCount・naIds（版の並び）。対象外でない未確認は incomplete に数える | tests/functions/quality-na.test.mjs:129 ／ :145 | 既存 |
| AC-FEAT011-06 | お客様が見たあとに対象外を変えると editSeq 不一致で aborted。理由を変えると hash も変わる | tests/functions/quality-na.test.mjs:152 | 既存 |
| AC-FEAT011-09 | 代理完了は全項目が対象外でも通る（記録に proxy・naCount・naIds・note）。対象外でない項目にお客様の印が無ければ incomplete | tests/functions/quality-na.test.mjs:168 ／ :183 | 既存 |
| AC-FEAT011-06 | 共有の digest の hash とサーバーの記録の hash が一致（画面と同じ関数） | tests/functions/quality-na.test.mjs:190 | 既存 |
| AC-FEAT011-14 | submit・withdraw の記録の naCount は固定した版の ID だけ数える | tests/functions/quality-na.test.mjs:216 | 既存 |
| （ログ） | 理由の本文をログに出さない。全項目が対象外の代理完了は WARN＋naCount、一部は INFO＋naCount | tests/functions/quality-na.test.mjs:95 ／ :225 ／ :237 | 既存 |
| （配備） | checkQuality・transitionQuality が asia-northeast1 のエンドポイントとして出て、SA・メモリ・時間・最大台数を持つ | tests/functions/region-all.test.mjs:15 ／ :21 ／ :26 | 既存 |
| AC-FEAT011-08,13 | Rules: 要約キー quality はクライアント（管理者を含む）から書けない・作成時に持てない | tests/rules/stg58-stage0.test.mjs:19〜:36 | 既存 |
| AC-FEAT011-08 | Rules: quality/current の create・update・delete は全員拒否 | tests/rules/stg58-stage0.test.mjs:47 | 既存 |
| AC-FEAT011-04 | Rules: quality/current はお客様が依頼前に読めず、requested・completed で読める。list は admin・担当だけ | tests/rules/stg58-stage0.test.mjs:92 | 既存 |
| AC-FEAT011-03 | Rules: approvals に kind quality をクライアントから作れない | tests/rules/stg58-stage0.test.mjs:108 | 既存 |
| AC-FEAT011-30 | 制作の完了: デザイン未承認の declare は拒否。担当外・お客様の declare は拒否し何も書かない。archived は拒否 | tests/functions/stg58-build-transition.test.mjs:20 ／ :27 ／ :102 | 既存 |
| AC-FEAT011-31 | declare → submit で requested・版 1・記録 build-r1-submit。withdraw → 再 submit で版 2・過去の記録は残る。2 回目の同じ操作は WARN duplicate | tests/functions/stg58-build-transition.test.mjs:34 ／ :82 ／ :93 | 既存 |
| AC-FEAT011-32 | お客様の approve（版と URL が一致）・版の不一致は aborted・開発者／他案件のお客様は approve 不可・admin の代理は note 必須で proxy | tests/functions/stg58-build-transition.test.mjs:47 ／ :57 ／ :63 ／ :71 | 既存 |
| AC-FEAT011-33 | reopen は品質の依頼中・完了で quality-started。承認後の updateUrl は再承認不要・build-u1 | tests/functions/stg58-build-transition.test.mjs:107 ／ :116 | 既存 |
| AC-FEAT011-30〜33 | Rules: 要約 build・kind build の記録はクライアントから書けない | tests/rules/stg58-stage0.test.mjs:19 ／ :108 | 既存 |

## 不足（未実装の計画ケース）
| 内容 | 期待結果 | 状態 |
|---|---|---|
| アーカイブ中の案件で checkQuality・transitionQuality を呼ぶ（AC-FEAT011-13） | 拒否・何も書かない | 未実装（setQualityNa の archived はある tests/functions/quality-na.test.mjs:44。check・transition の archived の結合テストは grep で見当たらない）[INFERENCE] |
| 二重送信（同じ submit・complete を 2 回）で 2 回目が duplicate として成功する | 記録は 1 件・成功・WARN | 未実装（grep "duplicate" で quality の結合テストに該当なし）[INFERENCE] |
| 版の上限（revision 50）で submit が revision-limit | 拒否 | 未実装 [INFERENCE] |
| setQualityNa がエンドポイントとして出て、リージョン等を持つ | region-all の一覧に含まれる | 未実装（region-all の一覧に setQualityNa が無い [FACT:code tests/functions/region-all.test.mjs:23]） |
| 画面の E2E（アフロ側のチェック → 依頼 → お客様のチェック → 完了 → 段階が運用へ） | 一連が通る | 未実装（E2E のテストは無い） |
| 実際の 161 項目の登録簿での callable の実行（結合テストは 3 項目の注入表） | 1 回の一括で 161 件が通る | 未実装（単体で入力の分割だけ確認 tests/unit/qualityV1Ui.test.mjs:64） |
| 完了の取り消し | Q-501 の結論どおり | 未実装（仕様未決 [OPEN Q-501]） |

## 実行結果
| 層 | 結果 | 実施日 | 環境 | 件数（合格 / 失敗 / skip） | 備考 |
|---|---|---|---|---|---|
| 型チェック | 成功 | 2026-12-10 | ローカル（docs/formal-docs-a 09742db ＝ origin/main 88ae9d1 を取り込み） | — | `npm run typecheck` エラー 0 |
| 単体（unit） | 成功 | 2026-12-10 | ローカル（docs/formal-docs-a 09742db ＝ origin/main 88ae9d1 を取り込み） | 1243 / 0 / 0 | `npm run test:unit`（事前に functions を build）。スイート全体の件数で、この機能の行だけを数えた件数ではない |
| 結合（rules・functions） | 未実施 | — | — | — | エミュレータ（firebase-tools）が JDK 21 以上を要求し、この PC は JDK 17 のため起動できない |

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-501 | IMPORTANT | （正は [DOC-REQ-FEAT011](requirements.md#未決定事項)）完了の取り消しを設けるか。「完了の取り消し」テストの期待結果がこれで決まる | 要件定義書の Q-501 を参照 | functions/src/quality/transition.ts:29 |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-10 | 0.1.0 | 初版（live の現状調査。制作の完了を含む） | 正式資料化 | | |
