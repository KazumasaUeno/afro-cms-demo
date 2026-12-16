---
doc_id: DOC-UTS-FEAT013
doc_type: unit-test-spec
title: CMS 運用（段階7）テスト仕様書（単体・結合）
features: [FEAT-013]
version: 0.1.0
status: draft
owner: qa-engineer
approver: null
created: 2026-12-10
updated: 2026-12-10
related: [DOC-REQ-FEAT013, DOC-DSN-FEAT013]
code: [functions/src/cms/**, functions/src/shared/cms/**, src/live/cms.ts, src/live/cmsIds.ts, src/live/pages/LiveCmsPage.tsx, src/live/pages/LivePublishApprovalsPage.tsx, firestore.rules#cms, storage.rules]
tests: [tests/unit/stg58Cms.client.test.mjs, tests/unit/stg58Cms.deliver.test.mjs, tests/unit/stg58Cms.fixes.test.mjs, tests/unit/stg58Cms.image.test.mjs, tests/unit/stg58Cms.save.test.mjs, tests/unit/stg58Cms.stage.test.mjs, tests/unit/stg58Cms.tick.test.mjs, tests/unit/stg58Cms.transition.test.mjs, tests/unit/stg58Cms.wiring.test.mjs, tests/unit/stg58Publish.test.mjs, tests/unit/stg58SharedCms.test.mjs, tests/unit/stg58UiCms.test.mjs, tests/unit/finalFix58.test.mjs, tests/unit/stg58Rules.test.mjs, tests/functions/stg58-cms-emu.test.mjs, tests/rules/stg58-stage0.test.mjs, tests/storage/stg58-storage.test.mjs]
prs: []
superseded_by: null
---
# CMS 運用（段階7）テスト仕様書

> 単体（DOC-UTS-FEAT013）と結合（「## 結合」節 = DOC-ITS-FEAT013）を 1 ファイルに置く。既存テストは計画メモの ID（AC-O・ST-・PUB- 等）を名前に持つが、本書は AC とファイル:行で対応を示す（テスト番号は振らない）。AC は [DOC-REQ-FEAT013 §8](requirements.md)。

## 単体テスト
（`npm run test:unit`。事前に `npm --prefix functions run build`。純関数と、ソースの文字列の検査を含む）

| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT013-01 | 管理者・担当・お客様は保存でき、担当外の開発者は拒否 | tests/unit/stg58Cms.save.test.mjs:12 | 既存 |
| AC-FEAT013-02 | 運用・改善でない段階は保存・公開系とも not-operation。段階は要約から導き、保存された stage を信じない | tests/unit/stg58Cms.save.test.mjs:17 ／ tests/unit/stg58Cms.transition.test.mjs:29 ／ tests/unit/stg58Cms.stage.test.mjs:10〜:25 ／ tests/unit/stg58Cms.client.test.mjs:28 | 既存 |
| AC-FEAT013-03 | 開発者は公開系をどれも行えない（サーバー・画面）。行えるのは承認依頼・取り下げ・復元・削除 | tests/unit/stg58Cms.transition.test.mjs:17 ／ :24 ／ tests/unit/stg58Cms.client.test.mjs:15 | 既存 |
| AC-FEAT013-04 | 承認依頼で reviewSeq・reviewCount が 1 進み、記録 submit が 1 件 | tests/unit/stg58Cms.transition.test.mjs:70 | 既存 |
| AC-FEAT013-05 | 公開で公開版・publishSeq+1・仕事 1 件・記録 1 件。公開する画像は本文から数え直す | tests/unit/stg58Cms.transition.test.mjs:36 ／ tests/unit/stg58Cms.fixes.test.mjs:114 | 既存 |
| AC-FEAT013-06 | 承認は見た版（draftHash・editSeq）だけ。draftHash は正規化（キー順に依らない）。画面は見た版をそのまま送る | tests/unit/stg58Cms.transition.test.mjs:45 ／ :54 ／ tests/unit/stg58Cms.client.test.mjs:56 ／ tests/unit/stg58UiCms.test.mjs:118 | 既存 |
| AC-FEAT013-07 | 差し戻しはコメント任意・200 字まで、下書きへ・reviewCount-1 | tests/unit/stg58Cms.transition.test.mjs:63 | 既存 |
| AC-FEAT013-08 | 予約は 5 分後以降だけ・公開版はまだ写さない。到来の対象は日時を過ぎた scheduled だけ（100 件で区切る）。条件外は scheduledCancelled。予約中の取り消し・復元は予約の取り消しの記録を残す | tests/unit/stg58Cms.transition.test.mjs:76 ／ :135 ／ tests/unit/stg58Cms.tick.test.mjs:11 ／ tests/unit/stg58Cms.fixes.test.mjs:295〜:309 | 既存 |
| AC-FEAT013-09 | 公開中ページの保存は hasPublished を保つ。取り消しで公開版を消す | tests/unit/stg58Cms.save.test.mjs:52 ／ tests/unit/stg58Cms.transition.test.mjs:87 | 既存 |
| AC-FEAT013-10 | 公開版あり・トップは削除できない（サーバー・画面） | tests/unit/stg58Cms.transition.test.mjs:94 ／ tests/unit/stg58Cms.client.test.mjs:35 | 既存 |
| AC-FEAT013-11 | editSeq の不一致は全操作で conflict。同じ requestId の再送は二重に進めない。作成の再送で page を二重に作らない | tests/unit/stg58Cms.save.test.mjs:21 ／ :25 ／ tests/unit/stg58Cms.transition.test.mjs:120 ／ tests/unit/stg58Cms.fixes.test.mjs:60 | 既存 |
| AC-FEAT013-12 | script・onerror・外部画像・未知ノードの拒否、HTML のエスケープ、リンクは http/https、レイアウトの検査と 1 回の置換 | tests/unit/stg58Cms.save.test.mjs:30 ／ tests/unit/stg58SharedCms.test.mjs:23 ／ :31 ／ :59 ／ :83 ／ :92 ／ tests/unit/stg58UiCms.test.mjs:87 | 既存 |
| AC-FEAT013-13 | 版は 50 まで（記録は消えない）。復元は現行の検査を通し、版の画像が無ければ拒否 | tests/unit/stg58Cms.save.test.mjs:62 ／ tests/unit/stg58Cms.transition.test.mjs:101 ／ tests/unit/stg58Cms.fixes.test.mjs:130 | 既存 |
| AC-FEAT013-14 | スラッグの重複・形式・予約語・除外パス（除外は publishTargets が正） | tests/unit/stg58Cms.save.test.mjs:47 ／ tests/unit/stg58SharedCms.test.mjs:74 ／ tests/unit/stg58Cms.fixes.test.mjs:34 | 既存 |
| AC-FEAT013-15 | 管理者の代理は理由 1〜200 字必須、記録に proxy・note | tests/unit/stg58Cms.transition.test.mjs:110 ／ tests/unit/stg58Cms.client.test.mjs:47 ／ tests/unit/stg58UiCms.test.mjs:69 | 既存 |
| AC-FEAT013-16 | DryRun が既定、両方の条件で AWS。キーは news/・_cms/・p/ だけ、Content-Type・無効化の上限、ACL 不使用、古い公開で上書き・削除しない、audience を保存しない、STS 900 秒、SDK は動的 import | tests/unit/stg58Publish.test.mjs:51〜:334 ／ tests/unit/stg58Cms.deliver.test.mjs:17 ／ :31 ／ :38 ／ :54 ／ :60 | 既存 |
| AC-FEAT013-16 | 公開版が参照する画像を HTML より先に置き、読めなければ公開済みにしない | tests/unit/stg58Cms.fixes.test.mjs:161 ／ :168 | 既存 |
| AC-FEAT013-17 | 画像: 20MB 超・GIF・SVG・偽の宣言を拒否、Exif が落ちる、4,000 万画素の上限、パスの uid は呼び出し者 | tests/unit/stg58Cms.image.test.mjs:15〜:51 | 既存 |
| AC-FEAT013-18 | 再試行 8 回（1・2・4・8・15… 分）、lease 回復も失敗に数える、全件再配信は admin・1 時間に 1 回・100 件で区切る | tests/unit/stg58Cms.tick.test.mjs:36 ／ :50 ／ :55 ／ tests/unit/stg58Cms.fixes.test.mjs:196〜:213 ／ :267〜:281 | 既存 |
| （非機能・構成） | publisher SA は 3 本だけ、ユーザー向け callable は AWS を import しない、記録は create() だけ、enqueue の失敗は WARN だけ | tests/unit/stg58Cms.wiring.test.mjs:17 ／ :24 ／ :39 ／ :47 | 既存 |
| （画面） | 保存直後に「未保存」と出ない、作成 → 承認依頼が実 ID へ届く、記録の操作名がすべて日本語 | tests/unit/finalFix58.test.mjs:36 ／ :68 ／ :84 | 既存 |

## 結合
（本節が DOC-ITS-FEAT013。エミュレータで実行。Functions は `npm run test:functions`（firestore・auth・functions・storage）、Rules は `npm run test:rules`、Storage Rules は `node scripts/test-storage.mjs`）

| AC | 内容 | ファイル:行 | 状態 |
|---|---|---|---|
| AC-FEAT013-13 | 51 回保存＋公開 → 取り消し → 削除の後、記録はその 3 件ちょうど・版は 50 | tests/functions/stg58-cms-emu.test.mjs:7 | 既存 |
| AC-FEAT013-11 | 2 タブの同時保存は片方だけ成功、もう片方は aborted | tests/functions/stg58-cms-emu.test.mjs:16 | 既存 |
| AC-FEAT013-05 | 同じ公開の 2 回送信で記録・仕事は 1 件 | tests/functions/stg58-cms-emu.test.mjs:19 | 既存 |
| AC-FEAT013-08 | 予約後にアーカイブした案件は cmsTick が公開せず、schedule と scheduledCancelled が残る | tests/functions/stg58-cms-emu.test.mjs:22 | 既存 |
| AC-FEAT013-16,18 | enqueue が失敗しても TX は成立し、cmsTick が拾って DryRun で完了 | tests/functions/stg58-cms-emu.test.mjs:26 | 既存 |
| AC-FEAT013-03 | 開発者が role・side を偽っても拒否、記録は増えない | tests/functions/stg58-cms-emu.test.mjs:29 | 既存 |
| AC-FEAT013-02 | 品質チェック中の案件は保存も状態の変更も拒否 | tests/functions/stg58-cms-emu.test.mjs:36 | 既存 |
| （FR-013-30） | cmsEvents は管理者でも更新・削除できない。cmsSlugs は誰も読めない。publishJobs はお客様が読めない | tests/rules/stg58-stage0.test.mjs:65 ／ :81 | 既存 |
| AC-FEAT013-17 | Storage の受け口: 本人・担当・お客様は作成可、担当外・他案件・無効・未確認は拒否、他人の uid・6MB・画像以外・上書き・削除は拒否、ほかの場所はクライアントが書けない、読み取りの条件 | tests/storage/stg58-storage.test.mjs:46 ／ :50 ／ :60 ／ :70 ／ :74 | 既存 |

## 不足（未実装のケース）
| 内容 | 期待結果 | 状態 |
|---|---|---|
| 実際の AWS（S3・CloudFront）への配信と疎通確認 | 書いたキー・無効化が届く | 未実装（AWS は SDK の差し替えで単体だけ）[INFERENCE] |
| finalizeCmsAsset・deleteCmsAsset・setPublishTarget・retryPublish の callable をエミュレータで通す | 権限・段階・Storage の書き込みが揃う | 未実装（単体は純関数とソースの文字列。stg58-cms-emu に該当の test 名なし） |
| 画面の E2E（作成 → 承認依頼 → ポータルで承認 → 配信の記録） | 一連が通る | 未実装（E2E のテストは無い） |
| 公開中にスラッグを変えて保存 → 再公開・取り消し後に古い場所が残らない | Q-530 の結論どおり | 未実装（仕様未決 [OPEN Q-530]） |
| 画面とサーバーの入力の上限の一致（タイトル・説明・スラッグ） | Q-523 の結論どおり | 未実装（仕様未決 [OPEN Q-523]） |

## 実行結果
| 層 | 結果 | 実施日 | 環境 | 件数（合格 / 失敗 / skip） | 備考 |
|---|---|---|---|---|---|
| 型チェック | 成功 | 2026-12-10 | ローカル（docs/formal-docs-a 09742db ＝ origin/main 88ae9d1 を取り込み） | — | `npm run typecheck` エラー 0 |
| 単体（unit） | 成功 | 2026-12-10 | ローカル（docs/formal-docs-a 09742db ＝ origin/main 88ae9d1 を取り込み） | 1243 / 0 / 0 | `npm run test:unit`（事前に functions を build）。スイート全体の件数で、この機能の行だけを数えた件数ではない |
| 結合（rules・functions） | 未実施 | — | — | — | エミュレータ（firebase-tools）が JDK 21 以上を要求し、この PC は JDK 17 のため起動できない |

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-523 | IMPORTANT | （正は [DOC-REQ-FEAT013](requirements.md#未決定事項)）画面とサーバーの入力の上限をどちらに揃えるか。不足の 5 行目の期待結果がこれで決まる | 要件定義書の Q-523 を参照 | functions/src/cms/save.ts:49 |
| Q-530 | IMPORTANT | （正は要件定義書）公開中のスラッグ変更の扱い。不足の 4 行目の期待結果がこれで決まる | 要件定義書の Q-530 を参照 | functions/src/cms/deliver.ts:18 |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-10 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
