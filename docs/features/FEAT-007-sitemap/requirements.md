---
doc_id: DOC-REQ-FEAT007
doc_type: requirements-spec
title: サイトマップ 要件定義書
features: [FEAT-007]
version: 0.1.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-DSN-FEAT007, DOC-UTS-FEAT007, DOC-PERM-SYSTEM, DOC-PRIV-SYSTEM, DOC-DB-SYSTEM, DOC-API-SYSTEM]
code: [functions/src/sitemap/**, functions/src/ai/generateSitemap.ts, functions/src/ai/sitemapTask.ts, functions/src/ai/sitemapRequest.ts, src/live/sitemap.ts, src/live/portalSitemap.ts, src/features/sitemap/**, firestore.rules]
tests: [tests/functions/sitemap-*.test.mjs, tests/functions/ai-sitemap-*.test.mjs, tests/rules/sitemap.test.mjs, tests/unit/liveSitemap*.test.mjs, tests/unit/livePortalSitemap.test.mjs]
prs: []
superseded_by: null
---
# サイトマップ 要件定義書（FEAT-007）

> この資料は 2026-12-09 時点の**いまの動き**をコードから読んだもの。業務仕様として正しいかは未承認 [INFERENCE]。
> 以前の作業メモ: `docs/design/LIVE_SITEMAP_PLAN.md`・`LIVE_SITEMAP_DATA.md`・`LIVE_SITEMAP_AI.md`・`LIVE_SITEMAP_IMPL_PLAN.md`（コードと違う所はコードが正）。

| 項目 | 値 |
|---|---|
| リスク | HIGH（お客様の承認・外部 AI 送信を含む）[INFERENCE] |
| 関連 | FEAT-005（要件定義書の承認が前提）・FEAT-006（スケジュールの承認が依頼の前提）・FEAT-008（承認済みサイトマップがデザインの前提）・FEAT-010（ポータルの承認） |

## 1. 目的
新しいサイトのページ構成（「現在」と「改善後」の 2 つの図）を作り、お客様に承認してもらう。承認した構成をデザインの前提にする [INFERENCE]。

## 2. 利用者と役割

| 役割 | できること | 根拠 |
|---|---|---|
| 管理者（admin） | 全案件で作成・編集・依頼・取り下げ・再計画・AI 下書き・代理承認 | [FACT:code functions/src/sitemap/common.ts:98] [FACT:code firestore.rules:881] [FACT:code firestore.rules:886] |
| 担当の開発者 | 担当案件で作成・編集・依頼・取り下げ・再計画・AI 下書き | [FACT:code firestore.rules:881] |
| お客様 | 自分の案件の「依頼中・承認済み・前回承認」の版を見て承認する | [FACT:code firestore.rules:530] [FACT:code firestore.rules:883] |
| 担当外の開発者・他案件のお客様・未ログイン | 何もできない | [FACT:code functions/src/sitemap/common.ts:108] |

権限の全体表は `docs/system/permissions.md`（DOC-PERM-SYSTEM）を正とし、ここに写さない。

## 3. ユーザーストーリー
- US-1: 開発者として、要件定義書の承認後に、AI の下書きまたは手でサイトマップを作りたい。
- US-2: 開発者として、図を編集し、自動保存されたい（ほかの人と同時に編集しても上書きされない）。
- US-3: 開発者として、お客様がスケジュールを承認した後に、サイトマップの承認を依頼したい。
- US-4: お客様として、依頼された構成を見て承認したい。
- US-5: 管理者として、打ち合わせで口頭承認を得たとき、理由を残して代理で承認したい。
- US-6: 開発者として、依頼を取り下げたり、承認後に作り直し（再計画）したい。

## 4. 機能要件

| ID | 要件 | 根拠 |
|---|---|---|
| REQ-FEAT007-01 | 要約が無い案件で「手で作る」と、改善後はトップ 1 件だけ・現在は空の下書き（版 0）ができる | [FACT:code functions/src/sitemap/edits.ts:24-29] [FACT:code functions/src/sitemap/edits.ts:83-95] |
| REQ-FEAT007-02 | 保存は図を丸ごと置き換え、editSeq を 1 増やす。送った baseEditSeq が今と違えば競合で拒否 | [FACT:code functions/src/sitemap/edits.ts:97-111] |
| REQ-FEAT007-03 | 保存できるのは下書き（draft）のときだけ | [FACT:code functions/src/sitemap/edits.ts:97] |
| REQ-FEAT007-04 | 図の上限: 1 図 60 ページ・120 接続・ラベル 24 字・パス 60 字・理由 140 字・開発者コメント 500 字。トップは各図にちょうど 1 件 | [FACT:code functions/src/ai/shared/sitemapRules.ts:76-89] |
| REQ-FEAT007-05 | 依頼（submit）は、版文書 r{N}（以後変えない）・依頼の記録・要約 requested を 1 つの処理で作る | [FACT:code functions/src/sitemap/submit.ts:83-97] |
| REQ-FEAT007-06 | 依頼の前提: スケジュールが一度でも承認済み（approvedRevision ≧ 1）・改善後にトップ＋1 ページ以上・図の検査が全件通る | [FACT:code functions/src/sitemap/submit.ts:59-60] [FACT:code functions/src/sitemap/submit.ts:77-79] |
| REQ-FEAT007-07 | 版番号はサーバーが決め、最大 50 | [FACT:code functions/src/sitemap/submit.ts:80-81] [FACT:code functions/src/sitemap/common.ts:23] |
| REQ-FEAT007-08 | お客様の承認は、表示した版の contentHash が版文書と一致するときだけ通る | [FACT:code firestore.rules:857] [FACT:code firestore.rules:911-916] |
| REQ-FEAT007-09 | 取り下げ（requested → draft）・再計画（approved → draft）は理由（1〜200 字）必須。理由はお客様にも見える | [FACT:code firestore.rules:905-910] |
| REQ-FEAT007-10 | AI 下書き: 要件定義書の承認の写しと現行サイトのナビ（トップ 1 枚）から図を作る。作業中の版があれば「捨てる指定」と「確認」の両方が要る | [FACT:code functions/src/ai/sitemapRequest.ts:139-145] [FACT:code functions/src/ai/sitemapTask.ts:201-212] |
| REQ-FEAT007-11 | AI の結果は、依頼時から編集されていなければ下書きに反映し、編集されていれば AI の結果だけ残す（上書きしない） | [FACT:code functions/src/ai/sitemapTask.ts:295-311] |

## 5. 業務ルール

| # | ルール | 根拠 |
|---|---|---|
| BR-1 | 状態は 下書き → 依頼中 → 承認済み。依頼中・承認済みは編集不可 | [FACT:code src/live/sitemap.ts:228-230] |
| BR-2 | 再依頼しても前回承認の印（approvedRevision 等）は残し、お客様には「調整中（前回承認版）」を見せる | [FACT:code functions/src/sitemap/submit.ts:93] [FACT:code src/live/sitemap.ts:166-170] |
| BR-3 | スケジュールの判定は「一度でも承認したか」。スケジュールが再計画中でも依頼できる | [FACT:code functions/src/sitemap/submit.ts:59-60] [OPEN Q-351] |
| BR-4 | 代理承認は管理者だけ。理由必須。記録は side afro・proxy true | [FACT:code firestore.rules:917-921] |
| BR-5 | 本人が承認すると、前回の代理の印（approvedVia）は消える | [FACT:code src/live/repositories.tsx:808-811] |
| BR-6 | AI の利用回数: 案件 5 回/日・20 回/月、利用者 10 回/日（要件定義書とは別枠）、全体 200 回/月は共用 | [FACT:code functions/src/ai/limits.ts:72-76] [FACT:code functions/src/ai/limits.ts:6-11] |
| BR-7 | 手で作る・編集・依頼は AI の設定が off でも使える | [FACT:code functions/src/sitemap/index.ts:3-4] |

## 6. 例外・エラー

| 状況 | 動き | 根拠 |
|---|---|---|
| 同時保存（2 タブ） | 2 回目は aborted（競合）。画面は「ほかの人が先に保存しました。最新を読み込みました」 | [FACT:code functions/src/sitemap/edits.ts:99] [FACT:code src/live/sitemap.ts:212] |
| 依頼の再送（応答が届かず押し直し） | 同じ結果を返し、警告ログ `sitemap.submit.duplicate` | [FACT:code functions/src/sitemap/submit.ts:66-74] [FACT:code functions/src/sitemap/submit.ts:100-101] |
| 承認の確認中に版が変わった | 承認を送らず「内容が変わりました」 | [FACT:code src/live/portalSitemap.ts:51-53] |
| 承認の二重押し | 同じ種類の記録なら成功扱い、違う種類（本人と代理）なら「すでに承認しています」 | [FACT:code src/live/repositories.tsx:792-799] |
| AI の失敗（拒否・出力切れ・形の不正・API 失敗） | 下書きは変えず lastError に種別コードだけ。回数は戻さない・費用は足す | [FACT:code functions/src/ai/sitemapTask.ts:276-285] |
| AI 処理中の時間切れ・前提の変化 | 結果を捨て、回数を戻し、費用だけ足す | [FACT:code functions/src/ai/sitemapTask.ts:266-275] |
| 現行サイトが取れない | 「現在」はトップだけで続ける | [FACT:code functions/src/ai/sitemapTask.ts:205-210] |
| アーカイブ中・要件定義書が未承認 | 書き込みは全部拒否（読み取りは可） | [FACT:code functions/src/sitemap/common.ts:100-110] [FACT:code firestore.rules:855] |
| 版 50 の後の依頼 | revision-limit で拒否（その後の手段は無い） | [FACT:code functions/src/sitemap/submit.ts:81] [OPEN Q-352] |

## 7. 権限
`docs/system/permissions.md`（DOC-PERM-SYSTEM）のサイトマップの行を正とする。制御する場所: callable（作成・保存・依頼・AI）と Firestore Rules（状態だけの遷移・読み取り）[FACT:code firestore.rules:847-850]。画面の出し分けは境界ではない。

## 8. AI の利用
外部 AI（Anthropic）へ送るのは、要件定義書の承認の写しと現行サイトのナビから組んだデータだけ。既知の名前は送る前に伏せ、読めなければ送らない [FACT:code functions/src/ai/sitemapTask.ts:198-200]。ログには本文を出さない [FACT:code functions/src/ai/sitemapTask.ts:333-341]。個人情報の扱いは `docs/records/privacy-review.md`（DOC-PRIV-SYSTEM）を正とする。
本番の設定ファイルでは AI 下書きは off [FACT:code functions/.env.afro-cms-4a6ff:7] [OPEN Q-350]。

## 9. 受入条件（いまの動きから作った。仕様として承認待ち [INFERENCE]）

| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT007-01 | 要件定義書 approved・要約なしで admin／担当が手で作ると、要約 {draft, 0}・改善後トップ 1 件の下書きができる。2 回目は state | 正常/異常 |
| AC-FEAT007-02 | 同じ editSeq から 2 回保存すると 2 回目は aborted、中身は 1 回目のまま | 異常 |
| AC-FEAT007-03 | 依頼中・承認済み・要約なしでは保存できない（state） | 異常 |
| AC-FEAT007-04 | 上限を超える図・トップが 1 件でない図は invalid-argument。上限ちょうどは保存できる | 境界 |
| AC-FEAT007-05 | 依頼で版文書 r{N}・記録 submit・要約 requested が同時にでき、記録と版の contentHash が一致する | 正常 |
| AC-FEAT007-06 | スケジュール未承認なら schedule-not-approved、改善後がトップだけなら too_few_pages | 異常 |
| AC-FEAT007-07 | 版 50 の後の依頼は revision-limit。49 からは 50 を作れる | 境界 |
| AC-FEAT007-08 | 同じ依頼の 2 回目は同じ結果を返し、記録は 1 件のまま | 冪等 |
| AC-FEAT007-09 | お客様は版文書の get だけでき、作業中の版・AI 下書き・版の一覧は読めない | 権限 |
| AC-FEAT007-10 | お客様の承認は表示した版の contentHash でだけ通る。他案件・draft・approved では拒否 | 正常/異常 |
| AC-FEAT007-11 | 代理承認は admin だけ・理由 1〜200 字。開発者の代理は拒否 | 権限 |
| AC-FEAT007-12 | 取り下げ・再計画は理由必須で、admin／担当だけ | 正常/異常 |
| AC-FEAT007-13 | アーカイブ中・要件定義書未承認ではすべての書き込みが拒否される | 異常 |
| AC-FEAT007-14 | AI が off なら依頼は ai-disabled。internal は admin かつ許可リストの案件だけ | 設定 |
| AC-FEAT007-15 | 作業中の版があると、捨てる指定と確認の両方が無ければ AI を依頼できない | 異常 |
| AC-FEAT007-16 | AI の結果は、依頼後に編集されていれば下書きに反映しない（kept） | 競合 |
| AC-FEAT007-17 | AI の失敗は lastError に種別だけ残し、下書きを変えない | 異常 |
| AC-FEAT007-18 | AI の回数の上限（案件 5/日）で止まり、要件定義書の枠とは別に数える | 上限 |
| AC-FEAT007-19 | 成功・失敗のログと失敗の details に、ページ名・コメントなど入力の文字列が出ない | セキュリティ |
| AC-FEAT007-20 | 画面で編集できるのは下書きで、AI 実行中・アーカイブ中・お客様は編集できない | UI |

## 10. 仮定

| 仮定 | 理由 | リスク | 確かめ方 |
|---|---|---|---|
| いまの動きを仕様とみなす | 正式な仕様書が無い | 意図と違う動きを固定する | 承認者のレビュー |

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-350 | IMPORTANT | サイトマップ・デザインの AI は本番で使う範囲に入るか（FEATURES は「稼働中」、本番設定は off） | A: AI 部分は「未提供」と台帳に書く（推奨）／B: on にする（費用・個人情報の確認が要る） | [FACT:code functions/.env.afro-cms-4a6ff:7] |
| Q-351 | NON-BLOCKING | スケジュールが再計画中（承認歴あり）でもサイトマップを依頼できてよいか | A: いまのまま（推奨）／B: 今のスケジュールが承認済みのときだけ | [FACT:code functions/src/sitemap/submit.ts:59-60] |
| Q-352 | IMPORTANT | 版 50 に達した案件をどう続けるか（いまは手段が無い） | A: 運用で起きない前提を明記／B: 上限を上げる／C: 管理者の手順を用意 | [FACT:code functions/src/sitemap/common.ts:23] |
| Q-357 | IMPORTANT | 依頼・承認のときにお客様・担当へ通知（メール等）を送るか。今回の調査で送る処理は見つけていない（全体は未確認） | A: 相談チャット・電話で連絡する運用を明記（推奨）／B: 通知を作る | 調査範囲: functions/src/sitemap/**・design/**（送信処理なし） |
