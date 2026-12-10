---
doc_id: DOC-REQ-FEAT014
doc_type: requirements-spec
title: 改善・AI 診断（段階8）要件定義書
features: [FEAT-014]
version: 0.2.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-DSN-FEAT014, DOC-UTS-FEAT014, DOC-REQ-FEAT013, DOC-REQ-FEAT010, DOC-REQ-FEAT011, DOC-PERM-SYSTEM]
code: [functions/src/diagnosis/**, functions/src/ai/diagnosis*.ts, functions/src/ai/generateDiagnosis.ts, functions/src/ai/site/**, functions/src/ai/prompts/PRM-DIAG-001.ts, functions/src/shared/diagnosis/**, src/live/diagnosis.ts, src/live/pages/LiveInsightsPage.tsx, src/live/pages/LivePortalReportsPage.tsx, src/live/pages/LiveInsights/**, src/features/insights/**, firestore.rules#diagnoses]
tests: [tests/unit/stg58Improve*.test.mjs, tests/unit/stg58Aidiag.*.test.mjs, tests/unit/stg58UiInsights.test.mjs, tests/unit/stg58SharedDiag.test.mjs, tests/unit/stg58DiagnosisStage.test.mjs, tests/unit/deployDiagnosisGuard.test.mjs, tests/functions/stg58-improve-diagnosis.test.mjs, tests/functions/ai-site.test.mjs, tests/rules/stg58-stage0.test.mjs]
prs: []
superseded_by: null
---
# 改善・AI 診断（段階8）要件定義書（FEAT-014）

> 本書は **live 版のコードの現状（2026-12-10、基準 HEAD 09742db）** を書く。コードから読めるのは「いまこう動く」までで、正式な仕様かどうかは未承認 [INFERENCE]。
> 計画メモ: [`LIVE_STAGES_5_8_REQUIREMENTS.md`](../../design/LIVE_STAGES_5_8_REQUIREMENTS.md)（AC-I01〜I11）・[`LIVE_STAGES_5_8_DATA.md`](../../design/LIVE_STAGES_5_8_DATA.md) §7・[`LIVE_DIAGNOSIS_AI.md`](../../design/LIVE_DIAGNOSIS_AI.md)。メモとコードが違うところは 9 節に書く。
> **本番では AI を使っていない。** 本番の設定は `AI_DIAGNOSIS_MODE=off` [FACT:code functions/.env.afro-cms-4a6ff:22]。off のときは外部 AI を呼ばず、決まった項目の「基本チェック」だけの診断を保存する [FACT:code functions/src/diagnosis/task.ts:7]。

| 項目 | 値 |
|---|---|
| リスク | HIGH（外部サイトの取得・国外の AI への送信・お客様への公開）[INFERENCE] |
| 関連 | FEAT-011 品質チェック（完了で運用の段階に入る）、FEAT-013 CMS（公開先の URL）、FEAT-010 お客様ポータル（レポート） |
| live の画面 | 管理者 `/insights`、開発者 `/dev/insights`、お客様 `/portal/reports` [FACT:code src/live/LiveApp.tsx:94] [FACT:code src/live/LiveApp.tsx:114] [FACT:code src/live/LiveApp.tsx:123] |

## 1. 目的
公開後のサイトを 4 か月ごとに診断し、次の改善を決める。診断の結果は開発者が確かめてから「お客様に公開」し、お客様はポータルのレポートで見る [INFERENCE]（画面の説明 [FACT:code src/live/pages/LiveInsightsPage.tsx:39] [FACT:code src/live/pages/LiveInsightsPage.tsx:40]）。

## 2. 利用者（Actors）
| 利用者 | live でできること | 根拠 |
|---|---|---|
| 管理者（有効なアカウント） | どの案件でも診断の実行・結果の閲覧・お客様に公開・追加開発の下書き作成 | [FACT:code functions/src/diagnosis/plan.ts:78] [FACT:code functions/src/diagnosis/report.ts:17] [FACT:code firestore.rules:615] |
| 開発者（担当の案件だけ） | 管理者と同じ操作（担当は案件の memberUids で判定） | [FACT:code functions/src/diagnosis/common.ts:41] [FACT:code functions/src/diagnosis/report.ts:18] |
| お客様 | 「お客様に公開」された診断の写し（レポート）を見るだけ | [FACT:code firestore.rules:621] [FACT:code src/live/pages/LivePortalReportsPage.tsx:31] |
| サーバー（worker） | サイトの取得・基本チェック・（AI がオンなら）AI の判定・保存 | [FACT:code functions/src/diagnosis/index.ts:45] |

## 3. ユーザーストーリー
- US-014-1: 開発者・管理者として、運用の段階の案件で診断を実行し、サイトの基本的な問題と改善の候補を知りたい。
- US-014-2: 開発者・管理者として、診断の結果を確かめてから、お客様に公開したい。
- US-014-3: お客様として、公開された診断の結果をポータルで見たい。
- US-014-4: 開発者・管理者として、所見から追加開発の下書きを作りたい。

## 4. 機能要件
| ID | 要件（いまの動き） | 根拠 |
|---|---|---|
| FR-014-01 | 診断は**人が押したときだけ**実行する。自動実行・時期の通知は無い | [FACT:code functions/src/diagnosis/request.ts:2] [OPEN Q-547] |
| FR-014-02 | 実行できるのは運用・改善の段階で、アーカイブされていない案件だけ。サーバーが段階を案件から導いて確かめる | [FACT:code functions/src/diagnosis/request.ts:32] [FACT:code functions/src/diagnosis/request.ts:64] [FACT:code functions/src/diagnosis/request.ts:66] |
| FR-014-03 | 診断の対象 URL は、CMS の公開先の baseUrl があればそれ、無ければ案件の siteUrl。画面からは URL を受け取らない。どちらも無ければ実行できない（no-site-url） | [FACT:code functions/src/diagnosis/request.ts:102] [FACT:code functions/src/diagnosis/plan.ts:85] [OPEN Q-541] |
| FR-014-04 | 回の数え方: 起点（siteLaunchedAt、無ければ acceptedAt の JST の日付）＋ 4n か月の期日が今日以前の最大の n が「今の回」。第 1 回の期日より前は 0 回目として実行できる | [FACT:code functions/src/shared/diagnosis/due.ts:35] [FACT:code functions/src/shared/diagnosis/due.ts:41] [OPEN Q-549] |
| FR-014-05 | 診断の ID は `d{回}-{その回の何回目}`。上限は 1 つの回で 3 回（AI の有無によらず数える） | [FACT:code functions/src/diagnosis/plan.ts:89] [FACT:code functions/src/diagnosis/plan.ts:98] [FACT:code functions/src/ai/limits.ts:93] |
| FR-014-06 | 基本チェック: サーバーがサイトを取得し、ルールで決まる 21 項目を判定する（AI を使わない）。結果は「良好／要確認／未確認」と合格数 m/n | [FACT:code functions/src/ai/diagnosisCatalog.ts:70] [FACT:code functions/src/diagnosis/plan.ts:120] [FACT:code src/live/pages/LiveInsights/BasicChecks.tsx:16] |
| FR-014-07 | AI 診断: `AI_DIAGNOSIS_MODE` が internal か on のときだけ、AI が 11 項目を判定し、所見（6 件まで）・改善提案（8 件まで）・総評を作る。**点数はサーバーが計算する**（AI に数字を出させない） | [FACT:code functions/src/diagnosis/plan.ts:60] [FACT:code functions/src/ai/diagnosisSchema.ts:31] [FACT:code functions/src/ai/diagnosisSchema.ts:32] [FACT:code functions/src/ai/diagnosisScore.ts:2] |
| FR-014-08 | AI を呼ばなかったときは、その理由の種別（例 diag-ai-disabled・site-too-little-text・ai-names-unavailable）を診断に残し、社内の画面に出す | [FACT:code functions/src/diagnosis/task.ts:146] [FACT:code src/live/pages/LiveInsightsPage.tsx:167] |
| FR-014-09 | 最初の診断が保存されると、案件は改善の段階（進捗 100）になる。基本チェックだけの診断でも進む | [FACT:code functions/src/diagnosis/apply.ts:24] [FACT:code functions/src/shared/stage58/stage.ts:17] |
| FR-014-10 | 「お客様に公開」を押したときだけ、診断の写しをお客様が読める場所（reports）に作る。写すのは決めた欄だけ（費用・モデル・プロンプトの版・実行者・取得した URL は写さない）。2 回目は何もしない | [FACT:code functions/src/diagnosis/report.ts:37] [FACT:code functions/src/diagnosis/share.ts:45] [FACT:code functions/src/diagnosis/share.ts:47] |
| FR-014-11 | 公開した時点の mode が on のときだけ AI の結果を写す。internal・off のときは基本チェックだけを写す | [FACT:code functions/src/diagnosis/share.ts:39] [FACT:code functions/src/diagnosis/report.ts:51] |
| FR-014-12 | 追加開発の下書き: 所見を 1〜20 件選ぶと、社内の下書き（followUps）を作る。**新しい案件は作らない**。同じ所見の組み合わせは同じ下書き（作り直さない） | [FACT:code functions/src/diagnosis/followUp.ts:14] [FACT:code functions/src/diagnosis/share.ts:73] [FACT:code functions/src/diagnosis/share.ts:76] [OPEN Q-543] |
| FR-014-13 | アクセス数・問い合わせ数は接続していない。「未接続」と出し、見本の数値で埋めない | [FACT:code src/live/pages/LiveInsightsPage.tsx:25] [FACT:code src/live/pages/LivePortalReportsPage.tsx:52] [OPEN Q-430] |
| FR-014-14 | 改善レポートのメール送信・自動送信は live に無い（設定欄を出さない） | [FACT:code src/live/pages/LiveInsightsPage.tsx:131] [FACT:code src/live/pages/LivePortalReportsPage.tsx:64] |
| FR-014-15 | レポートは画面で見るほか、HTML ファイルとしてダウンロードできる（中身はエスケープして書く） | [FACT:code src/features/insights/DiagnosisReportView.tsx:24] [FACT:code src/features/insights/DiagnosisReportView.tsx:33] |

## 5. 業務ルール
| # | ルール | 根拠 |
|---|---|---|
| BR-014-1 | 上限: 案件ごとに 1 つの回で 3 回／AI を使う診断は全体で月 50 回／AI の費用は全体で月 $8（8,000,000 マイクロドル）。さらに既存の AI 共用枠（全体 月 200 回・利用者 1 日 10 回）にも数える | [FACT:code functions/src/ai/limits.ts:92] [FACT:code functions/src/ai/limits.ts:99] [FACT:code functions/src/diagnosis/request.ts:113] [FACT:code functions/src/diagnosis/request.ts:115] [FACT:code functions/src/ai/quota.ts:115] [FACT:code functions/src/ai/quota.ts:116] |
| BR-014-2 | 月は JST の暦月で数える | [FACT:code functions/src/diagnosis/plan.ts:54] |
| BR-014-3 | AI を呼ぶ前に失敗したら数えを戻す。AI を呼んだ後の失敗は戻さず、費用だけ足す | [FACT:code functions/src/diagnosis/settle.ts:8] [FACT:code functions/src/diagnosis/task.ts:209] |
| BR-014-4 | 同じ案件で同時に 2 つの診断は走らない（job-running）。同じ依頼 ID の再送は状態を返すだけ | [FACT:code functions/src/diagnosis/plan.ts:87] [FACT:code functions/src/diagnosis/request.ts:70] |
| BR-014-5 | AI へ送るのは、公開サイトから取り出した文字（ページの相対パス・title・description・見出し・ナビの文字・本文）とルール項目の結果だけ。ヒアリング回答・案件名・アカウント・ホスト名・画像は送らない | [FACT:code functions/src/ai/diagnosisPayload.ts:3] [FACT:code functions/src/ai/diagnosisPayload.ts:4] |
| BR-014-6 | 送る前に、メール・電話・URL・郵便番号・裸のドメイン・案件に登録された人の名前を置き換える。登録名の一覧が読めなければ AI を呼ばない | [FACT:code functions/src/ai/diagnosisPayload.ts:61] [FACT:code functions/src/ai/diagnosisPayload.ts:82] [OPEN Q-542] |
| BR-014-7 | 本番で internal / on にするには、法務の記録の行 `AI-SCOPE: diagnosis`・保持日数・削除の配線が要る（デプロイの関門） | [FACT:code scripts/deploy-firebase.mjs:433] [FACT:code scripts/deploy-firebase.mjs:436] [FACT:code scripts/deploy-firebase.mjs:438] |
| BR-014-8 | お客様に見せたあと、公開の取り消し・所見の削除はできない（reports は誰も更新・削除できない） | [FACT:code firestore.rules:622] [FACT:code firestore.rules:624] [OPEN Q-548] |

## 6. 例外・エラー
| # | 条件 | live の挙動 | 根拠 |
|---|---|---|---|
| EX-014-1 | 運用の段階より前の案件 | ボタンを押せず「運用の段階に入ってから実行できます。」。サーバーも not-operation で拒否 | [FACT:code src/live/stageGates.ts:6] [FACT:code src/live/pages/LiveInsightsPage.tsx:142] [FACT:code functions/src/diagnosis/request.ts:66] |
| EX-014-2 | 上限に達した | resource-exhausted（quota-cycle・quota-global-month・quota-cost-month）。画面は「診断を依頼できませんでした…」 | [FACT:code functions/src/diagnosis/common.ts:51] [FACT:code functions/src/diagnosis/request.ts:113] [FACT:code src/live/pages/LiveInsightsPage.tsx:81] |
| EX-014-3 | サイトを取得できない（URL の拒否・名前解決・robots.txt が `/` を禁止・HTTP エラー・HTML でない） | 診断を作らず、数えを戻し、理由の種別を lastError に残す | [FACT:code functions/src/diagnosis/task.ts:107] [FACT:code functions/src/diagnosis/site.ts:36] [FACT:code functions/src/diagnosis/site.ts:38] |
| EX-014-4 | 本文が 200 字未満・登録名を読めない・API キーが無い | AI を呼ばず基本チェックだけを保存し、AI の予約を戻す | [FACT:code functions/src/ai/diagnosisPayload.ts:138] [FACT:code functions/src/diagnosis/task.ts:116] [FACT:code functions/src/diagnosis/task.ts:120] |
| EX-014-5 | AI が失敗した（通信・形の不正・後処理の検査で不合格） | 診断を作らず state=failed。数えは戻さない | [FACT:code functions/src/diagnosis/task.ts:207] [FACT:code functions/src/diagnosis/task.ts:208] |
| EX-014-6 | 処理中にアーカイブされた・同じ ID が既にある | 診断を作らず戻す（diag-precondition-changed・diag-duplicate-id） | [FACT:code functions/src/diagnosis/task.ts:213] [FACT:code functions/src/diagnosis/task.ts:216] |
| EX-014-7 | 診断の失敗の理由を画面に出すか | 社内の画面は「依頼しました」のあと結果を待つだけで、取得失敗・AI 失敗（診断が作られない場合）の理由は出さない（lastError は aiDrafts にだけ残る） | [INFERENCE: LiveInsightsPage.tsx は diagnoses だけ購読し aiDrafts を読まない（src/live/pages/LiveInsightsPage.tsx:60）] [OPEN Q-544] |

## 7. 権限
権限表の正は `docs/system/permissions.md`（DOC-PERM-SYSTEM）。診断の書き込みはすべて callable（Admin SDK）で、クライアントからは diagnoses・reports・aiDrafts・aiDiagnosisUsage に書けない [FACT:code firestore.rules:616] [FACT:code firestore.rules:622] [FACT:code firestore.rules:499] [FACT:code firestore.rules:1126]。callable の認可は accounts の role と status を Transaction の中で読んで決める（クライアントの申告を使わない）[FACT:code functions/src/diagnosis/common.ts:36]。

## 8. 受入基準（コードの現状から作成。正式な基準かは未承認 [INFERENCE]）
| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT014-01 | 管理者と担当の開発者は運用の段階の案件で診断を依頼できる。お客様・担当外の開発者・無効アカウント・未ログインは拒否される | 正常／異常 |
| AC-FEAT014-02 | 運用・改善の段階でない案件・アーカイブ中の案件では依頼が拒否され、予約も job も作られない | 異常 |
| AC-FEAT014-03 | mode=off では AI を呼ばず、基本チェックだけの診断が保存され、最初の 1 件で改善の段階になる | 正常 |
| AC-FEAT014-04 | 同じ回の 4 回目・全体の月 51 回目（AI のとき）・月の費用上限の超過は拒否され、AI を呼ばない | 異常 |
| AC-FEAT014-05 | 同じ依頼 ID の二重押しは積み直さない。別の依頼が走っている間は job-running | 異常 |
| AC-FEAT014-06 | サイトを取得できないとき、AI を呼ばず、診断を作らず、数えを戻す | 異常 |
| AC-FEAT014-07 | AI へ送る内容は決めた欄だけ（ホスト名・画像 URL・回答・案件名・登録名が入らない）。登録名を読めなければ AI を呼ばない | セキュリティ |
| AC-FEAT014-08 | AI の出力は後処理（形・件数・引用の照合・根拠の無い数字・連絡先）を通ったものだけを保存し、点数はサーバーが計算する | 正常／異常 |
| AC-FEAT014-09 | 私設・予約済みの IP・localhost・メタデータの名前・IP 直書き・既定外のポート・https→http のリダイレクト・4 回目のリダイレクト・2 MB 超の本文は取得しない | セキュリティ |
| AC-FEAT014-10 | 「お客様に公開」を押すまでお客様の reports は無い。公開すると決めた欄だけの写しができ、2 回目は何もしない。mode が on でなければ AI の結果は写らない | 正常／セキュリティ |
| AC-FEAT014-11 | お客様は diagnoses（社内）を読めず、reports（公開した写し）だけ読める | セキュリティ |
| AC-FEAT014-12 | 所見を選ぶと followUps の下書きができ、新しい案件は作られない。存在しない所見・空・21 件以上の選択は拒否 | 正常／異常 |
| AC-FEAT014-13 | アクセス・問い合わせの指標は「未接続」と出し、見本の数値を出さない。AI の出力は文字としてだけ描く | 正常 |
| AC-FEAT014-14 | 本番の設定が internal / on のとき、法務の記録・保持日数・削除の配線が無ければデプロイが止まる | セキュリティ |

## 9. 計画メモ・demo との違い（ドリフト）
| 項目 | メモ・demo | コード（live） | 根拠 |
|---|---|---|---|
| 定期実行 | AC-I03: 時期が来たら自動実行か通知、期限超過の件数を観測 | 自動実行・通知・期限一覧の画面は無い。期限一覧の関数 diagnosisDueOf は呼び出し元 0 件（Grep 確認） | [FACT:code functions/src/shared/diagnosis/due.ts:59] [OPEN Q-547] |
| 自動送信 | AC-I09・demo: 自動送信のオン／オフ・テスト送信・送信履歴 | live には無い（メールを送らない。NC-7） | [FACT:code src/live/pages/LiveInsightsPage.tsx:131] |
| 追加開発 | AC-I10・demo: ヒアリングを引き継いだ新しい案件を作る | 社内の下書き（followUps）だけ。新しい案件は作らない（UK-1） | [FACT:code functions/src/diagnosis/followUp.ts:3] |
| internal の範囲 | LIVE_DIAGNOSIS_AI §11: internal は admin かつ allowlist の案件だけ | allowlist を見ない。internal なら admin・担当の開発者がどの案件でも AI を使える | [FACT:code functions/src/diagnosis/plan.ts:59] [FACT:code functions/src/ai/flags.ts:35] [OPEN Q-540] |
| 項目数の表示 | demo: 全 8 カテゴリー 60 問 | 項目表 v1 は 32 項目（ルール 21・AI 11）だが、live の画面とダウンロードも「全8カテゴリー60問」と出す | [FACT:code functions/src/ai/diagnosisCatalog.ts:11] [FACT:code src/features/insights/DiagnosisReportView.tsx:77] [FACT:code src/data/insights.ts:48] [OPEN Q-545] |
| 改善提案の表示 | 所見と改善提案を分けて作る（§5） | 画面とお客様のレポートは所見（findings）を「改善提案」として出し、AI の proposals は表示しない | [FACT:code src/live/pages/LiveInsights/reportMap.ts:34] [OPEN Q-546] |
| 開発者が所見を消してから公開（OQ-D7） | 公開前に所見・提案を消せる | 消す操作は無い。公開は全部の写し（AI は mode が on のとき） | [FACT:code functions/src/diagnosis/report.ts:56] [OPEN Q-548] |

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-430 | BLOCKER（指標を出すなら） | アクセス数・問い合わせ数の実データをどこから取るか（解析サービスとの連携。新しい外部サービス・費用） | 選択肢は設計で提示。ユーザー判断（v0.1.0 から継続） | src/live/pages/LiveInsightsPage.tsx:25 |
| Q-540 | IMPORTANT | `AI_DIAGNOSIS_MODE=internal` で allowlist を見ない（どの案件でも AI を使える）。設計メモは admin かつ allowlist の案件だけ | A: allowlist を足す（推奨。社内の試験の範囲を案件で絞る）／B: いまのまま（デプロイの関門で法務の記録を必須にしているので可） | functions/src/diagnosis/plan.ts:59 |
| Q-541 | IMPORTANT | 対象 URL の正。公開先 baseUrl が無いと案件作成時の siteUrl（旧サイトの可能性。作成後は変えられない）を診断する | A: 公開先の baseUrl が無ければ実行させない（推奨）／B: いまのまま／C: 運用の段階で URL を登録する欄を足す（OQ-D1） | functions/src/diagnosis/request.ts:102、firestore.rules:294 |
| Q-542 | BLOCKER（AI を本番でオンにするなら） | 公開サイトに書かれた**登録されていない人名**（院長名・スタッフ紹介など）は置き換えずに国外の AI へ送られうる。法務の結論（`AI-SCOPE: diagnosis`）が無い | LEGAL REVIEW REQUIRED。ユーザー・法務の判断。結論が出るまで off のまま | functions/src/ai/diagnosisPayload.ts:61、docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md:28 |
| Q-543 | IMPORTANT | followUps の下書きは Rules に match が無く（Grep 0 件）、読む画面も無い。作っても誰も見られない | A: 下書きの一覧を社内の画面に出す（推奨）／B: 新しい案件を作る（UK-1 の調査が先）／C: 機能を外す | functions/src/diagnosis/share.ts:74 |
| Q-544 | NON-BLOCKING | 診断が失敗したとき（取得失敗・AI 失敗）画面に理由が出ない。次回の予定日も、画面は「最新の診断＋4 か月（ブラウザの時刻）」、サーバーは「起点＋4n か月（JST）」で計算が違う | A: 画面に最後の失敗の種別を出し、予定日はサーバーと同じ関数に揃える（推奨）／B: いまのまま | src/live/pages/LiveInsightsPage.tsx:28、functions/src/shared/diagnosis/due.ts:47 |
| Q-545 | NON-BLOCKING | 「全8カテゴリー60問」の表示。live の項目表は 32 項目。60 問の原本はあるか（OQ-D2） | A: live は実際の項目数を出す（推奨）／B: 原本を受け取り項目表 v2 にする | src/features/insights/DiagnosisReportView.tsx:77 |
| Q-546 | IMPORTANT | お客様に見せる「改善提案」は所見（findings）か、AI の改善提案（proposals。優先度・手間つき）か | A: proposals を「改善提案」、findings を「所見」に分けて出す（推奨）／B: いまのまま | src/live/pages/LiveInsights/reportMap.ts:34 |
| Q-547 | IMPORTANT | 4 か月ごとの診断を誰がいつ思い出すか（自動実行・通知・期限超過の一覧が無い） | A: 期限が来た案件の一覧を管理者の画面に出す（推奨。費用が増えない）／B: 自動実行（費用が増える。ユーザー確認）／C: いまのまま（手動） | functions/src/shared/diagnosis/due.ts:59 |
| Q-548 | NON-BLOCKING | お客様に公開した後の取り消し・公開前の所見の削除をできるようにするか | A: 公開前に所見を外す操作を足す（推奨。OQ-D7 の案）／B: いまのまま（取り消し不可） | firestore.rules:622 |
| Q-549 | NON-BLOCKING | 起点の siteLaunchedAt を書く処理が見つからない（Grep で書き込み 0 件）。実際は常に acceptedAt（品質チェックの完了日）が起点 | A: acceptedAt を正と決める（推奨）／B: 公開日を記録する処理を足す | functions/src/quality/transition.ts:173 |
| Q-550 | IMPORTANT | 診断の記録（diagnoses・reports。AI の引用を含む）の保存期間。いまは削除の処理が無い（AI の生出力 aiDrafts/diagnosis だけ 30 日で消す） | 法務の結論で決める（メモは LEGAL・法務まで消さない） | functions/.env.afro-cms-4a6ff:24、functions/src/ai/purge.ts:16 |

v0.1.0 の Q-431（AI 診断の方式）・Q-432（メール送信）・Q-433（管理者の実行）はコードで決着した: 方式は FR-014-06〜08、メールは送らない（FR-014-14）、管理者も実行できる（2 節）。正式な承認ではないため、承認者が確認するまで本書の記述は draft [INFERENCE]。

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（demo の現状調査） | 正式資料化 | | |
| 2026-12-10 | 0.2.0 | 全面改訂（live の実装に合わせる。旧 Q-431〜433 を閉じ、Q-540〜550 を追加） | live 段階 8 のマージ | | |
