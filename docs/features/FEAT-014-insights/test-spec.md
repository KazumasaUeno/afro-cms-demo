---
doc_id: DOC-UTS-FEAT014
doc_type: unit-test-spec
title: 改善・AI 診断（段階8）テスト仕様書（単体・結合）
features: [FEAT-014]
version: 0.1.0
status: draft
owner: qa-engineer
approver: null
created: 2026-12-10
updated: 2026-12-10
related: [DOC-REQ-FEAT014, DOC-DSN-FEAT014]
code: [functions/src/diagnosis/**, functions/src/ai/diagnosis*.ts, functions/src/ai/site/**, functions/src/shared/diagnosis/**, src/live/pages/LiveInsightsPage.tsx, src/live/pages/LivePortalReportsPage.tsx, firestore.rules#diagnoses]
tests: [tests/unit/stg58ImproveLogic.test.mjs, tests/unit/stg58ImproveAudit.test.mjs, tests/unit/stg58ImproveStatic.test.mjs, tests/unit/stg58Aidiag.catalog.test.mjs, tests/unit/stg58Aidiag.payload.test.mjs, tests/unit/stg58Aidiag.postprocess.test.mjs, tests/unit/stg58Aidiag.site.test.mjs, tests/unit/stg58Hardening.test.mjs, tests/unit/stg58SharedDiag.test.mjs, tests/unit/stg58DiagnosisStage.test.mjs, tests/unit/stg58UiInsights.test.mjs, tests/unit/stg58Rules.test.mjs, tests/unit/deployDiagnosisGuard.test.mjs, tests/unit/aiPurge.test.mjs, tests/functions/stg58-improve-diagnosis.test.mjs, tests/functions/ai-site.test.mjs, tests/functions/ai-draft-purge.test.mjs, tests/rules/stg58-stage0.test.mjs]
prs: []
superseded_by: null
---
# 改善・AI 診断（段階8）テスト仕様書

> 単体（DOC-UTS-FEAT014）と結合（「## 結合」節 = DOC-ITS-FEAT014）を 1 ファイルに置く。既存テストは計画メモの ID（AC-I・NC-D・G-・PL- など）を持つが、本書は AC とファイル:行で対応を示す（テスト番号は振らない）。外部（Cloud Tasks・対象サイト・Anthropic）はすべて Stub で、実際の AI は呼ばない。

## 単体テスト
（`npm run test:unit`。事前に `npm --prefix functions run build`。純関数・ソースの静的検査）

| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT014-01 | 認可: admin・担当は可、お客様・担当外・無効・未ログインは拒否。role の偽申告は担当の判定で決まる | tests/unit/stg58ImproveLogic.test.mjs:31 ／ :35 ／ :46 | 既存 |
| AC-FEAT014-01 | 権限の無い人には archived・requestId の有無を教えない（認可が先） | tests/unit/stg58ImproveAudit.test.mjs:111 | 既存 |
| AC-FEAT014-02 | 段階: 運用・改善だけ。制作中・品質中・要約なし・archived は不可。operation の無い案件は拒否 | tests/unit/stg58DiagnosisStage.test.mjs:6 ／ :10 ／ tests/unit/stg58ImproveLogic.test.mjs:50 | 既存 |
| AC-FEAT014-01 | requestId が UUID v4 でなければ拒否・URL の無い案件は no-site-url | tests/unit/stg58ImproveLogic.test.mjs:54 ／ :118 | 既存 |
| （FR-014-04,05） | 回と ID（d{回}-{n}）・回が変われば数え直し・第 1 回の期日前は 0・JST の境界 | tests/unit/stg58ImproveLogic.test.mjs:61〜:73 | 既存 |
| （FR-014-04） | 期日の計算（月末の丸め・閏年・起点 siteLaunchedAt → acceptedAt・次の期日） | tests/unit/stg58SharedDiag.test.mjs:6〜:62 | 既存 |
| AC-FEAT014-04 | 上限: 同じ回の 4 回目・全体の月 51 回目（AI のときだけ）・JST の月境界。off は予約しない・不明な mode は off | tests/unit/stg58ImproveLogic.test.mjs:79〜:104 | 既存 |
| AC-FEAT014-05 | job が running なら job-running | tests/unit/stg58ImproveLogic.test.mjs:112 | 既存 |
| AC-FEAT014-06 | 返金の規則（AI を呼ぶ前の失敗は返金・後は返金しない） | tests/unit/stg58ImproveLogic.test.mjs:122 | 既存 |
| AC-FEAT014-03 | 最初の診断で improvement・2 回目以降は count+1・lastCycle は最大値・入力を書き換えない・基本チェックだけの診断 | tests/unit/stg58ImproveLogic.test.mjs:130〜:142 ／ :207 | 既存 |
| AC-FEAT014-05 | lease 切れの置き換え・fenced・AI 呼び出し後の例外での予約と費用の扱い・lease 延長は Transaction の中 | tests/unit/stg58ImproveAudit.test.mjs:122〜:192 | 既存 |
| AC-FEAT014-10 | 写しは allowlist だけ（費用・モデル・実行者・生出力・プロンプト版なし）・共有していない診断は写せない・文字列を加工しない | tests/unit/stg58ImproveLogic.test.mjs:155 ／ :164 ／ :170 | 既存 |
| AC-FEAT014-10 | includeAi が true（mode=on）のときだけ AI を写す | tests/unit/stg58ImproveAudit.test.mjs:91 ／ :98 | 既存 |
| AC-FEAT014-01 | shareDiagnosis は admin・担当だけ | tests/unit/stg58ImproveLogic.test.mjs:177 | 既存 |
| AC-FEAT014-12 | 下書きは選んだ所見だけ・新しい案件を作らない・存在しない所見・空・重複・多すぎる選択の拒否 | tests/unit/stg58ImproveLogic.test.mjs:188 ／ :196 | 既存 |
| AC-FEAT014-07 | 送る欄（pages・ruleResults だけ）・除去の順・パスの置き換え・字数とページ数・登録名が読めなければ AI を呼ばない | tests/unit/stg58Aidiag.payload.test.mjs:13〜:62 ／ tests/unit/stg58Hardening.test.mjs:249 | 既存 |
| AC-FEAT014-07 | 送信内容のスナップショット（ホスト名・画像 URL・URL を含まない） | tests/unit/stg58Hardening.test.mjs:257 | 既存 |
| AC-FEAT014-06 | AI 前の関門（トップが取れない・robots 禁止・本文 200 字未満）と失敗の記録は種別だけ | tests/unit/stg58Aidiag.payload.test.mjs:70 ／ :81 | 既存 |
| AC-FEAT014-08 | 後処理 G-1〜G-10（形・欠け・字数・連絡先・引用の照合・失敗率・数字・根拠・優先度・空の結果） | tests/unit/stg58Aidiag.postprocess.test.mjs:11〜:168 ／ tests/unit/stg58Hardening.test.mjs:199〜:234 | 既存 |
| AC-FEAT014-08 | 点数（項目・カテゴリ・総合・未評価・版の違い）と項目表（32 項目・id 一意） | tests/unit/stg58Aidiag.catalog.test.mjs:14〜:64 | 既存 |
| AC-FEAT014-09 | robots のパス判定・パターン照合が線形時間（ReDoS なし） | tests/unit/stg58Aidiag.site.test.mjs:43 ／ tests/unit/stg58Hardening.test.mjs:121 ／ :134 | 既存 |
| （FR-014-06） | ルール項目だけで診断できる（21 項目） | tests/unit/stg58Aidiag.site.test.mjs:49 | 既存 |
| AC-FEAT014-13 | 画面: 通信口の配線・押すたびの requestId・公開ボタン・下書きで案件を作らない・ポータルは reports だけ・文字として描く・未接続の表示 | tests/unit/stg58UiInsights.test.mjs:19〜:79 | 既存（ソースの文字列を確かめる静的検査） |
| AC-FEAT014-11 | Rules の静的検査: diagnoses は admin・担当だけ | tests/unit/stg58Rules.test.mjs:142 | 既存 |
| AC-FEAT014-14 | デプロイの関門（off は通す・internal から法務の記録・保持日数・削除の配線を要求・本番の .env は off） | tests/unit/deployDiagnosisGuard.test.mjs:37〜:85 | 既存 |
| （BR-014-1） | 上限の値・mode の既定 off・削除の対象に diagnosis | tests/unit/stg58ImproveStatic.test.mjs:24 ／ :38 ／ :44 ／ tests/unit/aiPurge.test.mjs:16 | 既存 |

## 結合
（本節が DOC-ITS-FEAT014。`npm run test:functions`・`npm run test:rules`（Firebase エミュレータ）。Cloud Tasks・取得・AI は Stub）

| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT014-01 | お客様・担当外・未ログインは拒否、admin・担当は積める（off でも） | tests/functions/stg58-improve-diagnosis.test.mjs:41 | 既存 |
| AC-FEAT014-02 | 制作中の案件は not-operation。job・予約・enqueue を作らない | tests/functions/stg58-improve-diagnosis.test.mjs:48 | 既存 |
| AC-FEAT014-05 | 同じ requestId は積み直さない・別の requestId は job-running・task-already-exists は warn | tests/functions/stg58-improve-diagnosis.test.mjs:56 ／ :136 | 既存 |
| AC-FEAT014-03 | off: AI を呼ばず基本チェックだけ保存・operation.diagnosis が進む。積んだ内容をそのまま worker へ渡して保存まで通る | tests/functions/stg58-improve-diagnosis.test.mjs:63 ／ :121 | 既存 |
| AC-FEAT014-06 | 取得失敗は AI を呼ばず、診断を作らず、回の数えを戻す | tests/functions/stg58-improve-diagnosis.test.mjs:76 | 既存 |
| AC-FEAT014-04 | 同じ回の 4 回目は resource-exhausted | tests/functions/stg58-improve-diagnosis.test.mjs:84 | 既存 |
| AC-FEAT014-10 | 公開するまで reports は無い・公開で allowlist の写し・2 回目は何もしない・お客様は公開できない | tests/functions/stg58-improve-diagnosis.test.mjs:93 | 既存 |
| AC-FEAT014-12 | 下書きだけ（新しい案件・siteKeys を作らない）・存在しない所見は拒否 | tests/functions/stg58-improve-diagnosis.test.mjs:106 | 既存 |
| （FR-014-04） | 品質チェックの完了だけで運用に入った実データ（acceptedAt が Timestamp）でも依頼できる | tests/functions/stg58-improve-diagnosis.test.mjs:143 | 既存 |
| AC-FEAT014-09 | SSRF: 私設・予約の IP（URL・解決結果）・名前・rebinding・リダイレクト（私設・ポート・4 回目・https→http・相対・file:）・robots と sitemap の取得 | tests/functions/ai-site.test.mjs:29〜:115 | 既存（共用の取得部品。サイトマップと共通） |
| AC-FEAT014-09 | 上限: 2 MB・gzip bomb・全体の時間・HTML 以外・robots で `/` 禁止 | tests/functions/ai-site.test.mjs:137〜:158 | 既存 |
| AC-FEAT014-09 | テスト用の宛先は本番で使えない | tests/functions/ai-site.test.mjs:199 | 既存 |
| AC-FEAT014-11 | Rules: diagnoses はお客様拒否・担当と admin は可、aiDiagnosisUsage は全員読めない、diagnoses・reports はクライアントから書けない | tests/rules/stg58-stage0.test.mjs:81 ／ :47 ／ :57 | 既存 |
| （FR-014 保持） | 期限切れの aiDrafts/diagnosis の生出力だけ消す | tests/functions/ai-draft-purge.test.mjs:164 | 既存 |

## 不足（未実装の計画ケース）
| 内容 | 期待結果 | 状態 |
|---|---|---|
| お客様が reports を読める（公開した案件の本人）・他の案件のお客様は読めない（Rules の実行） | 本人は可・他は拒否 | 未実装（stg58-stage0.test.mjs の読み取りの検査は diagnoses だけ）[INFERENCE: :81 の対象に reports が無い] |
| mode=internal / on で AI を Stub にした worker の通し（AI の結果の保存・費用の加算・AI 失敗で state=failed） | 保存の形と費用が正しい | 未実装（functions の通しは off だけ）[INFERENCE: stg58-improve-diagnosis.test.mjs の題名が off・取得失敗だけ] |
| 画面の E2E（実行 → 結果 → 公開 → ポータルで表示） | 一連が通る | 未実装（E2E のテストは無い） |
| 実際の AI の品質評価（架空・公開サイトの評価セット） | メモ §10 の合格基準 | 未実施（`prototypes/ai-diagnosis-eval`。課金の承認待ち）[INFERENCE] |
| followUps の下書きを社内で見られる | 一覧に出る | 未実装（仕様未決 [OPEN Q-543]） |

## 実行結果
| 層 | 結果 | 実施日 | 環境 | 件数（合格 / 失敗 / skip） | 備考 |
|---|---|---|---|---|---|
| 型チェック | 成功 | 2026-12-10 | ローカル（docs/formal-docs-a 09742db ＝ origin/main 88ae9d1 を取り込み） | — | `npm run typecheck` エラー 0 |
| 単体（unit） | 成功 | 2026-12-10 | ローカル（docs/formal-docs-a 09742db ＝ origin/main 88ae9d1 を取り込み） | 1243 / 0 / 0 | `npm run test:unit`（事前に functions を build）。スイート全体の件数で、この機能の行だけを数えた件数ではない |
| 結合（rules・functions） | 未実施 | — | — | — | エミュレータ（firebase-tools）が JDK 21 以上を要求し、この PC は JDK 17 のため起動できない |

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-543 | IMPORTANT | （正は [DOC-REQ-FEAT014](requirements.md#未決定事項)）followUps を誰がどこで見るか。「下書きを見られる」テストの期待結果がこれで決まる | 要件定義書の Q-543 を参照 | functions/src/diagnosis/share.ts:74 |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-10 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
