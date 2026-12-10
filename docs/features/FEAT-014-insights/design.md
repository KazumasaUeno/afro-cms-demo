---
doc_id: DOC-DSN-FEAT014
doc_type: detailed-design
title: 改善・AI 診断（段階8）詳細設計書
features: [FEAT-014]
version: 0.1.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-10
updated: 2026-12-10
related: [DOC-REQ-FEAT014, DOC-UTS-FEAT014, DOC-DB-SYSTEM, DOC-PERM-SYSTEM]
code: [functions/src/diagnosis/**, functions/src/ai/diagnosis*.ts, functions/src/ai/generateDiagnosis.ts, functions/src/ai/site/**, functions/src/ai/prompts/PRM-DIAG-001.ts, functions/src/shared/diagnosis/**, src/live/diagnosis.ts, src/live/pages/LiveInsightsPage.tsx, src/live/pages/LivePortalReportsPage.tsx, src/live/pages/LiveInsights/**, firestore.rules#diagnoses]
tests: [tests/unit/stg58Improve*.test.mjs, tests/unit/stg58Aidiag.*.test.mjs, tests/functions/stg58-improve-diagnosis.test.mjs, tests/functions/ai-site.test.mjs, tests/rules/stg58-stage0.test.mjs]
prs: []
superseded_by: null
---
# 改善・AI 診断（段階8）詳細設計書

> 計画メモ: [`LIVE_STAGES_5_8_DATA.md`](../../design/LIVE_STAGES_5_8_DATA.md) §7・[`LIVE_DIAGNOSIS_AI.md`](../../design/LIVE_DIAGNOSIS_AI.md)。本書はコードの現状（2026-12-10、HEAD 09742db）。メモとの違いは [DOC-REQ-FEAT014 §9](requirements.md)。

## 1. 概要
| 項目 | 値 |
|---|---|
| 対象要件 | FR-014-01〜15 ／ AC-FEAT014-01〜14（[DOC-REQ-FEAT014](requirements.md)） |
| 範囲 | 含む: 診断の依頼・サイト取得・基本チェック・AI 判定・点数・保存・お客様への公開・追加開発の下書き ／ 含まない: アクセス指標（未接続）・メール送信（無い）・CMS（FEAT-013） |
| サーバー処理 | callable 3 本（requestDiagnosis・shareDiagnosis・createFollowUpProject）＋ Cloud Tasks の worker 1 本（diagnoseSiteTask）[FACT:code functions/src/diagnosis/index.ts:68] |
| Secret | ANTHROPIC_API_KEY を結ぶのは worker だけ（SA afro-cms-ai-worker@）。callable は Secret を持たない [FACT:code functions/src/diagnosis/index.ts:3] [FACT:code functions/src/diagnosis/index.ts:48] |
| 実行の設定 | callable: 東京・256MiB・30 秒・最大 2 インスタンス ／ worker: 540 秒・512MiB・再試行なし・同時 2 [FACT:code functions/src/diagnosis/index.ts:29] [FACT:code functions/src/diagnosis/index.ts:54] [FACT:code functions/src/ai/limits.ts:21] |

## 2. 画面
| ルート | 画面 | 役割 | 根拠 |
|---|---|---|---|
| /insights | インサイト（LiveInsightsPage） | admin | [FACT:code src/live/LiveApp.tsx:94] |
| /dev/insights | 同上 | developer | [FACT:code src/live/LiveApp.tsx:114] |
| /portal/reports | レポート（LivePortalReportsPage。見るだけ） | client | [FACT:code src/live/LiveApp.tsx:123] |

- 見た目は demo と同じ View（InsightsView・DiagnosisDialogView・DiagnosisReportView・FollowUpDialogView）に live の値を渡す [FACT:code src/live/pages/LiveInsightsPage.tsx:37]
- 「診断を実行」は段階が運用・改善のときだけ押せる（表示の出し分け。境界はサーバー）[FACT:code src/live/stageGates.ts:4] [FACT:code src/live/pages/LiveInsightsPage.tsx:142]
- 依頼 ID は押すたびに crypto.randomUUID() [FACT:code src/live/pages/LiveInsightsPage.tsx:78]
- 社内の一覧: 点数（AI があれば AI の総合、無ければ基本チェックの合格率）・基本 m/n・公開済みの印・AI を呼ばなかった理由 [FACT:code src/live/pages/LiveInsightsPage.tsx:156] [FACT:code src/live/pages/LiveInsightsPage.tsx:165] [FACT:code src/live/pages/LiveInsightsPage.tsx:167]
- 追加開発のダイアログは選んだ所見の title から ID を引いて送る [FACT:code src/live/pages/LiveInsightsPage.tsx:100]

## 3. 部品
| ID | 部品 | 役割 | 根拠 |
|---|---|---|---|
| DSN-FEAT014-01 | functions/src/diagnosis/plan.ts | 依頼の判定（認可・段階・回・上限・mode）。純関数 | [FACT:code functions/src/diagnosis/plan.ts:73] |
| DSN-FEAT014-02 | functions/src/diagnosis/request.ts | requestDiagnosis。1 Transaction で認可・予約・job を書き、Cloud Tasks に積む。返金 releaseDiagnosis | [FACT:code functions/src/diagnosis/request.ts:52] [FACT:code functions/src/diagnosis/request.ts:161] |
| DSN-FEAT014-03 | functions/src/diagnosis/task.ts | worker 本体。取得 → 基本チェック → AI → 最後の Transaction で保存 | [FACT:code functions/src/diagnosis/task.ts:43] |
| DSN-FEAT014-04 | functions/src/diagnosis/site.ts | サイトの取得（robots.txt・トップ・sitemap.xml・http→https・ナビの下層最大 4） | [FACT:code functions/src/diagnosis/site.ts:20] |
| DSN-FEAT014-05 | functions/src/ai/site/{url,lookup,ipGuard,fetch}.ts | 取得の守り（URL・名前解決・IP・リダイレクト・大きさ・時間） | 6 節 |
| DSN-FEAT014-06 | functions/src/ai/diagnosisCatalog.ts | 項目表 diag-catalog@1（8 カテゴリ・ルール 21・AI 11）とルール判定 | [FACT:code functions/src/ai/diagnosisCatalog.ts:11] [FACT:code functions/src/ai/diagnosisCatalog.ts:13] |
| DSN-FEAT014-07 | functions/src/ai/diagnosisPayload.ts | AI へ送る内容の組み立てと除去・AI 前の関門 | [FACT:code functions/src/ai/diagnosisPayload.ts:81] [FACT:code functions/src/ai/diagnosisPayload.ts:133] |
| DSN-FEAT014-08 | functions/src/ai/generateDiagnosis.ts・prompts/PRM-DIAG-001.ts | Anthropic を 1 回呼ぶ（再試行なし・ツールなし・構造化出力）。モデル claude-haiku-5-5・effort low・max_tokens 6,000 | [FACT:code functions/src/ai/generateDiagnosis.ts:24] [FACT:code functions/src/ai/generateDiagnosis.ts:52] |
| DSN-FEAT014-09 | functions/src/ai/diagnosisPostprocess.ts | 出力の検査 G-1〜G-10（形・件数・引用の照合・数字・連絡先・根拠） | [FACT:code functions/src/ai/diagnosisPostprocess.ts:3] |
| DSN-FEAT014-10 | functions/src/ai/diagnosisScore.ts | 点数（項目 → カテゴリ → 総合）。AI は数字を出さない | [FACT:code functions/src/ai/diagnosisScore.ts:2] |
| DSN-FEAT014-11 | functions/src/diagnosis/report.ts・share.ts | 公開の写し（allowlist）と shareDiagnosis | [FACT:code functions/src/diagnosis/report.ts:37] [FACT:code functions/src/diagnosis/share.ts:32] |
| DSN-FEAT014-12 | functions/src/diagnosis/followUp.ts・share.ts | 追加開発の下書きと createFollowUpProject | [FACT:code functions/src/diagnosis/followUp.ts:12] [FACT:code functions/src/diagnosis/share.ts:61] |
| DSN-FEAT014-13 | functions/src/shared/diagnosis/due.ts | 回・期日の計算（src/ 側が正。生成で写す） | [FACT:code functions/src/shared/diagnosis/due.ts:1] |
| DSN-FEAT014-14 | src/live/diagnosis.ts | クライアントの通信口（callable 3 本・購読 2 本。上限 30 件） | [FACT:code src/live/diagnosis.ts:16] |

## 4. 処理フロー
| ID | 段 | 内容 | 根拠 |
|---|---|---|---|
| DSN-FEAT014-20 | 入力 | projectId（英数・_-・128 字）・requestId（UUID v4）以外のキーは拒否 | [FACT:code functions/src/diagnosis/request.ts:35] [FACT:code functions/src/diagnosis/request.ts:37] |
| DSN-FEAT014-21 | 認可 | 最初に認可（権限の無い人にアーカイブや依頼の有無を教えない）→ アーカイブ → 段階 | [FACT:code functions/src/diagnosis/request.ts:63] [FACT:code functions/src/diagnosis/request.ts:64] [FACT:code functions/src/diagnosis/request.ts:66] |
| DSN-FEAT014-22 | 予約 | 回の数え（aiDrafts/diagnosis.quota）。AI を使う mode なら aiUsage（共用枠）と aiDiagnosisUsage（月 50 回・月 $8）も同じ Transaction で数える | [FACT:code functions/src/diagnosis/request.ts:112] [FACT:code functions/src/diagnosis/request.ts:117] |
| DSN-FEAT014-23 | job | aiDrafts/diagnosis.job = running・lease 630 秒・回・何回目・useAi | [FACT:code functions/src/diagnosis/request.ts:121] [FACT:code functions/src/ai/limits.ts:15] |
| DSN-FEAT014-24 | 積む | Cloud Tasks の ID は sha256("diagnosis:{pid}:{requestId}")（重複を防ぐ）。積めなければ返金して unavailable | [FACT:code functions/src/diagnosis/index.ts:39] [FACT:code functions/src/diagnosis/request.ts:149] |
| DSN-FEAT014-25 | worker 開始 | job が自分（同じ requestId・running・lease 内）でなければ何もしない。lease を 570 秒延ばす（Transaction） | [FACT:code functions/src/diagnosis/task.ts:73] [FACT:code functions/src/diagnosis/task.ts:96] |
| DSN-FEAT014-26 | 取得 | 失敗なら返金して終わる（診断を作らない） | [FACT:code functions/src/diagnosis/task.ts:104] [FACT:code functions/src/diagnosis/task.ts:107] |
| DSN-FEAT014-27 | AI | 予約時の useAi と今の mode の両方が AI を許すときだけ。本文 200 字以上・API キーあり・登録名が読める → 送る | [FACT:code functions/src/diagnosis/task.ts:85] [FACT:code functions/src/diagnosis/task.ts:114] [FACT:code functions/src/diagnosis/task.ts:118] |
| DSN-FEAT014-28 | 保存 | 最後の Transaction で job がまだ自分か確かめ（fencing）、diagnoses/d{回}-{n} を create、operation.diagnosis を更新、job を idle | [FACT:code functions/src/diagnosis/task.ts:191] [FACT:code functions/src/diagnosis/task.ts:221] [FACT:code functions/src/diagnosis/task.ts:223] |

## 5. AI へ送る内容（外部送信）
- 送る: ページ（p0〜p4）の相対パス・title・description・見出し・ナビの文字・本文と、ルール項目の結果（id・合否・表示値）[FACT:code functions/src/ai/diagnosisPayload.ts:3]
- 送らない: ホスト名・画像（URL も alt も）・ヒアリング回答・要件定義書・アカウント・案件名 [FACT:code functions/src/ai/diagnosisPayload.ts:4]
- 除去の順: メール・電話・URL・郵便番号 → 裸のドメイン → 案件に登録された名前を [氏名] に → 制御文字 [FACT:code functions/src/ai/diagnosisPayload.ts:61]。登録名の出所は案件の担当者名・オーナー・メンバー・お客様アカウント（同じ案件だけ）[FACT:code functions/src/ai/knownNames.ts:3]
- 量: トップ 6,000 字・下層 各 3,000 字・合計 15,000 字・5 ページまで [FACT:code functions/src/ai/diagnosisSchema.ts:38] [FACT:code functions/src/ai/diagnosisSchema.ts:40]
- プロンプトはデータ内の指示に従わないよう指示し、`<` をエスケープしてタグを閉じられないようにする [FACT:code functions/src/ai/prompts/PRM-DIAG-001.ts:27] [FACT:code functions/src/ai/prompts/PRM-DIAG-001.ts:58]
- 残るリスク: 登録されていない人名（公開サイトのスタッフ紹介など）は置き換わらない [INFERENCE: 置き換えは登録名だけ（knownNames.ts:3）] [OPEN Q-542]
- 1 回の原価の見込みは Haiku で最悪 約 0.9 円（メモの試算。未計測）[INFERENCE]

## 6. 外部サイトの取得の守り
| 守り | 内容 | 根拠 |
|---|---|---|
| URL | http/https だけ・user:pass@ 拒否・既定ポートだけ・IP 直書き拒否・localhost／*.internal／*.local／metadata 系の名前を拒否 | [FACT:code functions/src/ai/site/url.ts:43] [FACT:code functions/src/ai/site/url.ts:44] [FACT:code functions/src/ai/site/url.ts:46] [FACT:code functions/src/ai/site/url.ts:47] [FACT:code functions/src/ai/site/url.ts:48] [FACT:code functions/src/ai/site/url.ts:19] |
| 名前解決 | 解決した全部のアドレスを検査し、1 つでも私設・予約済みなら拒否。検査したアドレスにだけ接続（DNS rebinding 対策・接続を使い回さない） | [FACT:code functions/src/ai/site/lookup.ts:34] [FACT:code functions/src/ai/site/fetch.ts:67] [FACT:code functions/src/ai/site/fetch.ts:68] |
| IP の範囲 | IPv4 の私設・予約範囲、IPv6 は 2000::/3 の中だけ（特殊用途を除く） | [FACT:code functions/src/ai/site/ipGuard.ts:9] [FACT:code functions/src/ai/site/ipGuard.ts:14] [FACT:code functions/src/ai/site/ipGuard.ts:58] |
| リダイレクト | 自動で追わず最大 3 回・毎回検査・https→http を拒否 | [FACT:code functions/src/ai/site/fetch.ts:150] [FACT:code functions/src/ai/site/url.ts:56] |
| 大きさ・時間 | 接続 5 秒・全体 10 秒・受信と展開後 2 MB（gzip bomb 対策）・gzip 以外の圧縮は拒否 | [FACT:code functions/src/ai/limits.ts:31] [FACT:code functions/src/ai/limits.ts:32] [FACT:code functions/src/ai/limits.ts:34] [FACT:code functions/src/ai/site/fetch.ts:103] |
| robots.txt | `/` が Disallow なら全体を取らない。下層はパスごとに判定（正規表現を使わない） | [FACT:code functions/src/diagnosis/site.ts:36] [FACT:code functions/src/diagnosis/site.ts:52] |
| 名乗り | User-Agent `AfroCMS-SiteCheck/1.0` | [FACT:code functions/src/ai/limits.ts:39] |
| テスト用の宛先 | 本番（NODE_ENV=production・K_SERVICE あり）では使えない | [FACT:code functions/src/ai/site/lookup.ts:45] |
| 負荷 | 取得は 1 ページずつ順に（並列にしない）| [INFERENCE: site.ts の for ループで await（functions/src/diagnosis/site.ts:56）] |

## 7. DB アクセス（定義の正は [database.md](../../system/database.md)）
| ID | 文書 | 書く人 | 読める人 |
|---|---|---|---|
| DSN-FEAT014-40 | projects/{pid}.operation.diagnosis（count・lastCycle・lastAt・lastId） | worker | 案件を読める人 |
| DSN-FEAT014-41 | projects/{pid}/aiDrafts/diagnosis（job・quota・lastError・generated・usage） | callable・worker | admin・担当 [FACT:code firestore.rules:498] |
| DSN-FEAT014-42 | projects/{pid}/diagnoses/{d回-n}（基本チェック・AI の判定と引用・所見・提案・点数・費用・モデル・実行者） | worker（create だけ）・share（shared 欄） | admin・担当 [FACT:code firestore.rules:615] |
| DSN-FEAT014-43 | projects/{pid}/reports/{d回-n}（allowlist の写し） | shareDiagnosis | 案件を読める人（お客様を含む）[FACT:code firestore.rules:621] |
| DSN-FEAT014-44 | projects/{pid}/followUps/{id} | createFollowUpProject | Rules に match が無く、クライアントは読めない（Grep 0 件）[OPEN Q-543] |
| DSN-FEAT014-45 | aiDiagnosisUsage/{yyyymm}（count・costMicroUsd） | callable・worker | 誰も読めない [FACT:code firestore.rules:1125] |
| DSN-FEAT014-46 | aiUsage/{yyyymm}（共用の AI 枠） | callable・worker | 既存（FEAT-005 の AI と共用） |
| DSN-FEAT014-47 | publishTargets/{pid}.baseUrl（読むだけ） | FEAT-013 | admin・担当 |

- 一覧は orderBy（at／sharedAt）desc・limit 30 [FACT:code src/live/diagnosis.ts:83] [FACT:code src/live/diagnosis.ts:88]
- AI の生出力（generated）は保持日数（本番 30 日）を過ぎると毎日の削除ジョブが消す [FACT:code functions/src/ai/purge.ts:16] [FACT:code functions/.env.afro-cms-4a6ff:24]。diagnoses・reports には削除の処理が無い [INFERENCE: purge の対象は aiDrafts だけ] [OPEN Q-550]

## 8. 競合・二重実行・費用
- 同じ requestId は状態を返すだけ。別の依頼が running なら job-running [FACT:code functions/src/diagnosis/request.ts:70] [FACT:code functions/src/diagnosis/plan.ts:87]
- lease 切れの job を別の依頼が置き換えるとき、置き換えられる側の予約をその場で戻す（予約の漏れを防ぐ）[FACT:code functions/src/diagnosis/request.ts:76]
- 保存の直前に job が自分でなければ結果を捨てる（fenced）。AI を呼んだ後なら費用だけ足す [FACT:code functions/src/diagnosis/task.ts:191] [FACT:code functions/src/diagnosis/task.ts:203]
- 同じ ID の診断が既にあれば作らない（create）[FACT:code functions/src/diagnosis/task.ts:213]
- 予期しない例外: AI を呼ぶ前なら返金、後なら費用を足して failed [FACT:code functions/src/diagnosis/task.ts:239] [FACT:code functions/src/diagnosis/task.ts:250]

## 9. ログ・エラー
- ログは種別・件数・所要・費用・ID だけ。本文・URL・名前を出さない [FACT:code functions/src/diagnosis/task.ts:3] [FACT:code functions/src/diagnosis/site.ts:4]
- 画面の失敗は一律「…できませんでした。時間をおいてもう一度お試しください」[FACT:code src/live/pages/LiveInsightsPage.tsx:81] [FACT:code src/live/pages/LiveInsightsPage.tsx:92]
- AI の出力は文字ノードとしてだけ描く（HTML として入れない）[FACT:code src/live/pages/LiveInsightsPage.tsx:41]

## 10. フラグと本番の関門
| mode | 動き | 根拠 |
|---|---|---|
| off（既定・不明な値も） | AI を呼ばない。基本チェックだけ保存 | [FACT:code functions/src/ai/flags.ts:68] [FACT:code functions/src/diagnosis/plan.ts:60] |
| internal | AI を呼ぶ。お客様に公開しても AI の結果は写さない。allowlist は見ない | [FACT:code functions/src/diagnosis/share.ts:39] [OPEN Q-540] |
| on | AI を呼び、公開時に AI の結果も写す | [FACT:code functions/src/diagnosis/report.ts:51] |

internal / on のデプロイには法務の記録・保持日数・削除の配線が要る [FACT:code scripts/deploy-firebase.mjs:433]。本番は off [FACT:code functions/.env.afro-cms-4a6ff:22]。戻し方は mode を off に戻すだけ（保存済みの診断は残る）[INFERENCE]。

## 11. live と demo の違い
| 項目 | demo | live |
|---|---|---|
| 診断 | 案件ごとのひな形を返す演出 | サーバーが実サイトを取得して判定（AI は mode 次第） |
| 指標 | 見本の数値 | 未接続と表示 |
| 自動送信 | 記録だけの設定とテスト送信 | 無い |
| 追加開発 | 新しい案件を作る | 社内の下書きだけ |

## 未決定事項
本書固有の未決定事項は無い（[DOC-REQ-FEAT014 の未決定事項](requirements.md#未決定事項)を参照。本文の Q-540・542・543・550）。

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-10 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
