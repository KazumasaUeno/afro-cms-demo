---
doc_id: DOC-REQ-FEAT008
doc_type: requirements-spec
title: デザイン 要件定義書
features: [FEAT-008]
version: 0.1.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-DSN-FEAT008, DOC-UTS-FEAT008, DOC-REQ-FEAT007, DOC-PERM-SYSTEM, DOC-PRIV-SYSTEM, DOC-DB-SYSTEM, DOC-API-SYSTEM]
code: [functions/src/design/**, functions/src/ai/generateDesignCopy.ts, functions/src/ai/designTask.ts, functions/src/ai/designRequest.ts, src/live/design.ts, src/live/portalDesign.ts, src/features/design/**, firestore.rules]
tests: [tests/functions/design-*.test.mjs, tests/functions/ai-design-*.test.mjs, tests/rules/design.test.mjs, tests/unit/liveDesign*.test.mjs, tests/unit/livePortalDesign.test.mjs]
prs: []
superseded_by: null
---
# デザイン 要件定義書（FEAT-008）

> 2026-12-09 時点の**いまの動き**をコードから読んだもの。仕様として正しいかは未承認 [INFERENCE]。
> 以前の作業メモ: `docs/design/LIVE_DESIGN_PLAN.md`・`LIVE_DESIGN_DATA.md`・`LIVE_DESIGN_AI.md`・`LIVE_DESIGN_IMPL_PLAN.md`（コードが正）。

| 項目 | 値 |
|---|---|
| リスク | HIGH（お客様の採用・外部 AI 送信）[INFERENCE] |
| 関連 | FEAT-005（要件定義書の承認）・FEAT-007（承認済みサイトマップ）・FEAT-010（ポータル） |

## 1. 目的
デザイン要件（6 問）を聞き取り、トップと主要ページ 1 つの 2 画面 × 3 案（ミニマル・クリエイティブ・プレミアム）を見せ、お客様に 1 案を選んで承認してもらう [FACT:code functions/src/ai/shared/designVariants.ts:29-34]。

## 2. 利用者と役割

| 役割 | できること | 根拠 |
|---|---|---|
| 管理者 | 全案件で回答の保存・依頼・取り下げ・やり直し・AI 文言・代理承認 | [FACT:code functions/src/design/common.ts:129-151] |
| 担当の開発者 | 担当案件で回答の保存・依頼・取り下げ・やり直し・AI 文言 | [FACT:code functions/src/design/common.ts:129-135] |
| お客様 | 自分の案件の依頼中・承認済み・前回承認の版を見て 1 案を選び承認 | [FACT:code functions/src/design/common.ts:137-145] [FACT:code firestore.rules:539-549] |
| その他 | 何もできない | [FACT:code functions/src/design/common.ts:112-117] |

権限の全体表は `docs/system/permissions.md`（DOC-PERM-SYSTEM）。

## 3. ユーザーストーリー
- US-1: 開発者として、デザイン要件（不満点・企業イメージ・参考サイト・スマホの改善点など）を記録したい。
- US-2: 開発者として、承認済みのサイトマップから 3 案を作り、お客様に依頼したい（文言は規則で作るか AI で作るか選ぶ）。
- US-3: お客様として、3 案をパソコン・タブレット・スマホの見え方で比べ、1 案を選んで承認したい。
- US-4: 管理者として、口頭で決まった案を理由つきで代理承認したい。

## 4. 機能要件

| ID | 要件 | 根拠 |
|---|---|---|
| REQ-FEAT008-01 | デザイン要件の回答は丸ごと置換で保存し editSeq を 1 増やす。基準が違えば競合 | [FACT:code functions/src/design/save.ts:74-89] |
| REQ-FEAT008-02 | 回答を保存できるのは要約が none か draft のとき。要件定義書の状態と AI 実行中は問わない | [FACT:code functions/src/design/save.ts:7-8] [FACT:code functions/src/design/save.ts:72-73] |
| REQ-FEAT008-03 | 質問は 6 問（必須 A が 4 問・任意 B が 2 問） | [FACT:code functions/src/ai/shared/designQuestions.ts:10-17] |
| REQ-FEAT008-04 | 依頼（submit）の前提: 要件定義書 approved（承認の写しあり）・サイトマップ approved（版のハッシュ一致）・AI 実行中でない・必須回答がそろう | [FACT:code functions/src/design/submit.ts:89-109] |
| REQ-FEAT008-05 | 版の中身（色・書体・文言・ページ）はサーバーが記録から組み、クライアントからは受け取らない | [FACT:code functions/src/design/submit.ts:6] [FACT:code functions/src/design/version.ts:25-38] |
| REQ-FEAT008-06 | 文言の出どころ copy は 'rule'（規則）か 'ai'。'ai' は今の前提で作った AI 文言があるときだけ | [FACT:code functions/src/design/submit.ts:116-121] |
| REQ-FEAT008-07 | お客様は版に出した案（offered）から 1 案を選んで承認。選んだ案は要約の selected | [FACT:code functions/src/design/transition.ts:150] [FACT:code functions/src/design/transition.ts:168-171] |
| REQ-FEAT008-08 | 承認は 入力・版・要約 の contentHash が一致し、サイトマップの承認版が依頼時と同じときだけ | [FACT:code functions/src/design/transition.ts:141-149] |
| REQ-FEAT008-09 | 取り下げ（requested → draft）・やり直し（approved → draft）・代理承認は理由 1〜200 字が必須 | [FACT:code functions/src/design/transition.ts:59-67] [FACT:code functions/src/design/transition.ts:87] |
| REQ-FEAT008-10 | 全画面プレビュー（/design-preview）は版文書だけから描く | [FACT:code src/live/portalDesign.ts:97-115] |
| REQ-FEAT008-11 | AI 文言: 承認の写し・承認済みサイトマップ・デザイン要件から送るデータを組み、AI が作るのは文言だけ（色・構成は規則）[INFERENCE: copy を畳み込む設計から] | [FACT:code functions/src/ai/designTask.ts:9-10] |

## 5. 業務ルール

| # | ルール | 根拠 |
|---|---|---|
| BR-1 | 状態は 下書き → 依頼中 → 承認済み。依頼中・承認済みは回答を保存できない | [FACT:code functions/src/design/save.ts:72-73] |
| BR-2 | 再依頼しても前回承認の印（approvedRevision・selected）は残す | [FACT:code functions/src/design/submit.ts:135] |
| BR-3 | サイトマップが再計画中（draft）になると、デザインの承認を止める（「サイトマップを調整中です」） | [FACT:code src/live/design.ts:239-243] [FACT:code functions/src/design/transition.ts:143-145] |
| BR-4 | デザインの依頼にスケジュールの承認は要らない（サイトマップの依頼で既に要る） | [FACT:code functions/src/design/submit.ts:89-97] [OPEN Q-354] |
| BR-5 | 管理者が自分で依頼した版を自分で代理承認できる（履歴で同じ人と分かる） | [FACT:code functions/src/design/transition.ts:7] [OPEN Q-355] |
| BR-6 | 本人の承認は前回の代理の印（approvedVia）を消す | [FACT:code functions/src/design/transition.ts:167-171] |
| BR-7 | AI の回数: 案件 5/日・20/月・利用者 10/日（要件定義書・サイトマップと別枠）、全体 200/月は共用 | [FACT:code functions/src/ai/limits.ts:82-86] |
| BR-8 | 版は最大 50 | [FACT:code functions/src/design/common.ts:28] [FACT:code functions/src/design/submit.ts:98-99] |

## 6. 例外・エラー

| 状況 | 動き | 根拠 |
|---|---|---|
| 同時保存 | aborted（競合） | [FACT:code functions/src/design/save.ts:77] |
| 依頼の再送 | 何も書かず同じ結果＋WARN。別の人・別の copy なら state | [FACT:code functions/src/design/submit.ts:76-87] |
| 承認の再送 | 同じ人・同じ内容なら成功（duplicate）、違えば conflict | [FACT:code functions/src/design/transition.ts:125-133] |
| 取り下げと承認が同時 | 片方だけ通る | [INFERENCE] 記録の create の衝突を conflict にする [FACT:code functions/src/design/transition.ts:183-185] |
| AI 文言が古い（回答・サイトマップが変わった） | copy 'ai' の依頼は ai-copy-stale | [FACT:code functions/src/design/submit.ts:117] |
| AI 実行中に回答が変わった | AI の結果は下書きに反映せず aiDrafts に残す（kept） | [FACT:code functions/src/ai/designTask.ts:256] |
| 既知の名前が読めない | AI を依頼しない（unavailable） | [FACT:code functions/src/ai/designRequest.ts:193] |
| プレビューで他案件・権限なし・版なし | 同じ「表示できるデザイン案がありません」 | [FACT:code src/live/portalDesign.ts:128-129] |

## 7. 権限
`docs/system/permissions.md` を正とする。デザインの書き込みはすべて callable（Admin SDK）で、クライアントからは全員書けない [FACT:code firestore.rules:543-552] [FACT:code firestore.rules:329]。

## 8. AI の利用
送るデータはサーバーが組み、既知名を伏せる。ログに文言・回答を出さない [FACT:code functions/src/ai/designTask.ts:15]。個人情報は `docs/records/privacy-review.md`（DOC-PRIV-SYSTEM）を正とする。本番設定では off [FACT:code functions/.env.afro-cms-4a6ff:10] [OPEN Q-350]。

## 9. 受入条件（いまの動きから作った [INFERENCE]）

| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT008-01 | admin・担当は none/draft で回答を保存でき、依頼中・承認済みでは state。お客様は保存できない | 正常/権限 |
| AC-FEAT008-02 | 同じ editSeq から 2 回保存すると 2 回目は aborted | 競合 |
| AC-FEAT008-03 | 回答の形の不正（長さ・制御文字・未知の質問）は invalid-argument（details は件数だけ） | 異常 |
| AC-FEAT008-04 | 依頼は要件定義書・サイトマップ未承認・AI 実行中・必須未回答（件数つき）で拒否 | 異常 |
| AC-FEAT008-05 | 依頼で版 r{N}・記録 submit・要約 requested を 1 処理で作り、3 者の contentHash が一致 | 正常 |
| AC-FEAT008-06 | 版の中身を入力で送ると invalid-argument（受け取らない） | セキュリティ |
| AC-FEAT008-07 | copy 'ai' で AI 文言が無い・古いと ai-copy-stale | 異常 |
| AC-FEAT008-08 | 同じ依頼の 2 回目は何も書かず同じ結果 | 冪等 |
| AC-FEAT008-09 | お客様が案を選んで承認すると要約 approved・selected＝選んだ案。出していない案は拒否 | 正常/異常 |
| AC-FEAT008-10 | サイトマップが draft・版が違うと承認は拒否。ハッシュが古いと conflict | 異常 |
| AC-FEAT008-11 | 代理承認は admin だけ・理由必須・記録は proxy true／side afro | 権限 |
| AC-FEAT008-12 | 取り下げは requested だけ、やり直しは approved だけ。理由必須 | 状態 |
| AC-FEAT008-13 | お客様は依頼中・承認済み・前回承認の版だけ get できる。一覧・回答・作業中は読めない | 権限 |
| AC-FEAT008-14 | クライアントからデザインの文書・記録・要約は誰も書けない | 権限 |
| AC-FEAT008-15 | AI 文言の依頼: off は ai-disabled。作業中の AI 文言があれば入れ替えの指定と確認が要る | 設定/異常 |
| AC-FEAT008-16 | AI の結果は回答が依頼時のままのときだけ下書きに反映 | 競合 |
| AC-FEAT008-17 | 同じタスクが 2 回届いても AI 呼び出しは 1 回 | 冪等 |
| AC-FEAT008-18 | 版 50 の後の依頼は拒否 | 境界 |
| AC-FEAT008-19 | プレビューは他案件・権限なし・版なしを同じ表示にする | セキュリティ |
| AC-FEAT008-20 | ログ・details に入力の文字列が出ない | セキュリティ |

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-350 | IMPORTANT | AI 文言を本番で提供するか（本番設定は off） | FEAT-007 と同じ | [FACT:code functions/.env.afro-cms-4a6ff:10] |
| Q-353 | NON-BLOCKING | デザインの代理承認の記録 ID は `design-r{N}-proxyApprove`、サイトマップ・要件定義書は `-approve`＋proxy。揃えるか | A: 揃えない（推奨。動作に影響なし）／B: 揃える（データ移行が要る） | [FACT:code functions/src/design/transition.ts:107] [FACT:code src/live/sitemap.ts:161] |
| Q-354 | NON-BLOCKING | デザインの依頼にスケジュールの承認を要しなくてよいか | A: いまのまま（推奨）／B: 要る | [FACT:code functions/src/design/submit.ts:89-97] |
| Q-355 | IMPORTANT | 同じ管理者が依頼と代理承認の両方をしてよいか（内部統制） | A: 許可し履歴で分かるようにする（いまの動き）／B: 禁止 | [FACT:code functions/src/design/transition.ts:7] |
| Q-357 | IMPORTANT | 依頼・承認の通知（FEAT-007 と同じ） | FEAT-007 参照 | 同左 |
