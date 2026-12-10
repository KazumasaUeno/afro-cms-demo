---
doc_id: DOC-DSN-FEAT011
doc_type: detailed-design
title: 品質管理（段階5）詳細設計書
features: [FEAT-011]
version: 0.1.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-10
updated: 2026-12-10
related: [DOC-REQ-FEAT011, DOC-UTS-FEAT011, DOC-DB-SYSTEM, DOC-PERM-SYSTEM, DOC-API-SYSTEM]
code: [functions/src/quality/**, functions/src/build/**, src/live/build.ts, src/live/pages/LiveBuildPanel.tsx, src/shared/quality/**, src/shared/stage58/**, src/live/quality.ts, src/live/qualityV1.ts, src/live/pages/LiveQualityPage.tsx, src/live/pages/LiveQualityData.tsx, src/live/pages/LivePortalQualityPage.tsx, src/features/quality/**, src/features/portal/PortalQualityView.tsx, src/live/model.ts#approvalLogFrom, src/features/projects/approvalCsv.ts, firestore.rules#quality]
tests: [tests/unit/qualityV1Registry.test.mjs, tests/unit/qualityV1Ui.test.mjs, tests/unit/stg58QualityParse.test.mjs, tests/unit/stg58SharedQuality.test.mjs, tests/unit/stg58SharedStage.test.mjs, tests/unit/stg58UiQuality.test.mjs, tests/functions/stg58-quality-flow.test.mjs, tests/functions/quality-na.test.mjs, tests/rules/stg58-stage0.test.mjs]
prs: []
superseded_by: null
---
# 品質管理（段階5）詳細設計書

> 計画メモ: [LIVE_STAGES_5_8_DATA.md](../../design/LIVE_STAGES_5_8_DATA.md) §2.2・§2.4・§2.5・§3.1・§5.2、[QUALITY_CHECKLIST_V1.md](../../design/QUALITY_CHECKLIST_V1.md)。本書はコードの現状（2026-12-10。worktree HEAD 09742db）。メモとの違いは [DOC-REQ-FEAT011 §10](requirements.md#10-作業メモとコードの違いdrift)。

## 1. 概要
| 項目 | 値 |
|---|---|
| 対象要件 | FR-011-01〜21 ／ AC-FEAT011-01〜16（[DOC-REQ-FEAT011](requirements.md)） |
| 範囲 | 含む: チェックリスト v1 の登録簿、アフロ側・お客様側のチェック、対象外、依頼・取り下げ・完了・代理完了、段階の導出、履歴と CSV の品質の行 ／ 含まない: 制作の完了（build。FEAT-003／段階 4 の最後）、運用以降（FEAT-013・014）、承認の履歴の画面そのもの（FEAT-010） |
| サーバー処理 | callable 3 つ（checkQuality・setQualityNa・transitionQuality）。リージョン・メモリ 256MiB・30 秒・最大 2 インスタンスを関数ごとに明示。App Check は使わない [FACT:code functions/src/quality/index.ts:16] [FACT:code functions/src/quality/index.ts:18] |
| クライアントの書き込み | 無し。quality/current と品質の承認記録は Rules で全員拒否 [FACT:code firestore.rules:567] [FACT:code firestore.rules:335] |

## 2. 画面
| ルート | 画面 | 役割 | 根拠 |
|---|---|---|---|
| /quality | LiveQualityPage（アフロ側） | admin | [FACT:code src/live/LiveApp.tsx:91] |
| /dev/quality | 同上 | developer | [FACT:code src/live/LiveApp.tsx:111] |
| /portal/quality | LivePortalQualityPage（お客様側） | client | [FACT:code src/live/LiveApp.tsx:119] |
| 案件詳細の品質の件数 | liveQualityProgress（登録簿の項目数。無ければ要約の total。どちらも無ければ「—」） | admin／developer | [FACT:code src/live/pages/LiveProjectDetailPage.tsx:85] [FACT:code src/live/quality.ts:71] |

- アフロ側は HearingGate の内側（選んでいる案件）。選んでいなければ「プロジェクトを選んでください」 [FACT:code src/live/pages/LiveQualityPage.tsx:31]
- お客様は自分の 1 案件（一覧の先頭）だけ [FACT:code src/live/pages/LivePortalQualityPage.tsx:22]
- 見た目は demo と同じ props だけの View（QualityView・CategoryDetailView・PortalQualityView）に live の値と操作を渡す [FACT:code src/live/pages/LiveQualityPage.tsx:116] [FACT:code src/live/pages/LivePortalQualityPage.tsx:79]
- 制作の完了の承認前は、品質の画面の下に制作の完了の欄（LiveBuildPanel）を出す [FACT:code src/live/pages/LiveQualityPage.tsx:142]

## 3. 部品
| ID | 部品 | 役割 | 根拠 |
|---|---|---|---|
| DSN-FEAT011-01 | src/shared/quality/registry.ts | 登録簿（版 → ID 一覧と hash）、項目 ID の検査、checksDigest・checksHash（純 JS の sha256）。functions/src/shared へ生成で写す（手で直さない） | [FACT:code src/shared/quality/registry.ts:44] [FACT:code src/shared/quality/registry.ts:136] [FACT:code functions/src/shared/quality/registry.ts:1] |
| DSN-FEAT011-02 | src/shared/quality/checklistV1.ts | v1 の文言（161 行。約 70KB）。import してよいのは画面のアダプターだけ（他の画面の chunk に載せない） | [FACT:code src/shared/quality/checklistV1.ts:19] [FACT:code src/live/qualityV1.ts:3] |
| DSN-FEAT011-03 | src/live/qualityV1.ts | 文言 → 画面用の項目・章・区分の一括（個別・固定・選択）。版ごとにキャッシュ | [FACT:code src/live/qualityV1.ts:31] [FACT:code src/live/qualityV1.ts:22] |
| DSN-FEAT011-04 | src/live/quality.ts | callable の入力づくり（送るキーを絞る）・進捗・完了用 hash（completeHashFor）・鍵の理由の文言（純関数） | [FACT:code src/live/quality.ts:23] [FACT:code src/live/quality.ts:91] [FACT:code src/live/quality.ts:117] |
| DSN-FEAT011-05 | src/live/pages/LiveQualityData.tsx | 案件文書の build・quality の購読、quality/current の購読（enabled のときだけ）、callable の呼び出し（60 秒）と拒否理由の文言 | [FACT:code src/live/pages/LiveQualityData.tsx:85] [FACT:code src/live/pages/LiveQualityData.tsx:136] [FACT:code src/live/pages/LiveQualityData.tsx:57] |
| DSN-FEAT011-06 | functions/src/quality/core.ts | 純ロジック: 役割 → 側、印の付け外し、対象外の付け外し、済みの判定・件数・未済の ID | [FACT:code functions/src/quality/core.ts:13] [FACT:code functions/src/quality/core.ts:38] |
| DSN-FEAT011-07 | functions/src/quality/check.ts・na.ts・transition.ts | 3 つの callable の本体（1 回 = 1 transaction） | [FACT:code functions/src/quality/check.ts:46] [FACT:code functions/src/quality/na.ts:48] [FACT:code functions/src/quality/transition.ts:63] |
| DSN-FEAT011-08 | src/shared/stage58/stage.ts・summary.ts | 段階・進捗・次の作業の導出（保存しない）、要約を壊れた値に強く読む | [FACT:code src/shared/stage58/stage.ts:11] [FACT:code src/shared/stage58/summary.ts:18] |
| DSN-FEAT011-09 | src/live/model.ts（approvalLogFrom）・src/features/projects/approvalCsv.ts | 承認記録 → 履歴の行（対象外の件数・ID・取り下げの理由・代理）・CSV | [FACT:code src/live/model.ts:317] [FACT:code src/features/projects/approvalCsv.ts:24] |

## 4. 処理フロー（書き込み）
共通: 未ログインは unauthenticated。入力は許可したキーだけ（未知のキーは invalid-argument）。認可は transaction の中で読んだ案件・accounts に当てる（TX の外の判定と食い違えば拒否）[FACT:code functions/src/quality/check.ts:48] [FACT:code functions/src/design/common.ts:112]。

| ID | 操作 | 入力 | 検査（順） | 書く文書（同じ transaction） | 根拠 |
|---|---|---|---|---|---|
| DSN-FEAT011-10 | checkQuality | projectId・checklistVersion（1〜1000）・ops[1〜200]{itemId, checked} | 側（役割）→ 本人／担当 → build approved → 完了でない → お客様は requested → 版が登録済み → 版が固定値と一致 → 項目 ID が版にある | quality/current（items・editSeq+1・版・版の hash）＋ projects.quality.done。最初の書き込みで status draft・checklistVersion・total を付ける。何も変わらなければ書かない | [FACT:code functions/src/quality/check.ts:35] [FACT:code functions/src/quality/check.ts:66] [FACT:code functions/src/quality/check.ts:95] [FACT:code functions/src/quality/check.ts:99] [FACT:code functions/src/quality/check.ts:103] |
| DSN-FEAT011-11 | setQualityNa | projectId・checklistVersion・itemIds[1〜200]・na・note（na:true は 1〜200 字必須。向きの制御文字・行区切りを拒否。na:false は note 不可） | admin・担当 → build approved → 完了でない → 版 → 項目 ID（重複は除く） | checkQuality と同じ 2 文書。na = {reason, uid, at(ISO), name}。同じ理由は変更なし（noop）、違う理由は上書き、外しても印は残す | [FACT:code functions/src/quality/na.ts:26] [FACT:code functions/src/quality/na.ts:44] [FACT:code functions/src/quality/core.ts:52] [FACT:code functions/src/quality/na.ts:93] |
| DSN-FEAT011-12 | transitionQuality: submit | revision（見ている版。0 から） | admin・担当 → draft → 版の一致 → build approved → 版の固定と total がある | approvals/quality-r{版+1}-submit（版・total・done・naCount）＋ quality.status requested・revision・requestedAt | [FACT:code functions/src/quality/transition.ts:141] [FACT:code functions/src/quality/transition.ts:142] [FACT:code functions/src/quality/transition.ts:143] |
| DSN-FEAT011-13 | transitionQuality: withdraw | revision（1 以上）・note | admin・担当 → requested → 版の一致 | approvals/quality-r{版}-withdraw（note・naCount）＋ status draft。お客様の印は消さない | [FACT:code functions/src/quality/transition.ts:145] [FACT:code functions/src/quality/transition.ts:102] |
| DSN-FEAT011-14 | transitionQuality: complete／proxyComplete | revision・editSeq・checksHash（＋代理は note） | お客様本人／admin → requested → 版 → build approved → quality/current を TX で読み直し → 版 → editSeq 一致 → 未済 0 → checksHash 再計算と一致 | approvals/quality-r{版}-approve（checksHash・naCount・naIds・代理は proxy:true と note、actorRole admin）＋ quality.done=total・completedAt・completedBy・approvalId・completedVia ＋ operation {acceptedAt, reviewCount 0, diagnosis.count 0} | [FACT:code functions/src/quality/transition.ts:148] [FACT:code functions/src/quality/transition.ts:158] [FACT:code functions/src/quality/transition.ts:165] [FACT:code functions/src/quality/transition.ts:166] [FACT:code src/shared/stage58/stage.ts:66] |

- 承認記録は `tx.create` だけ（既にあれば失敗＝上書き不能）。記録には連鎖（prevHash・prevId・chainSeq）を入れる [FACT:code functions/src/quality/transition.ts:176] [FACT:code functions/src/quality/transition.ts:178]
- 記録の ID は `quality-r{版}-{submit|withdraw|approve}` [FACT:code src/shared/stage58/stage.ts:60]
- 画面の一括は 200 件ごとに分けて順に送る（v1 の 161 件は 1 回）[FACT:code src/live/quality.ts:23] [FACT:code tests/unit/qualityV1Ui.test.mjs:64]

## 5. 状態遷移
```mermaid
stateDiagram-v2
  [*] --> none: 制作の完了の承認（build approved）
  none --> draft: 最初の checkQuality／setQualityNa（版を固定）
  draft --> requested: submit（版+1・記録 submit）
  requested --> draft: withdraw（理由・記録 withdraw・お客様の印は残る）
  requested --> completed: complete（お客様）／proxyComplete（admin・理由）
  completed --> [*]: 運用の段階（operation を同時に作る）
```
- 遷移の検査は transitionQuality の中（from の状態と版）[FACT:code functions/src/quality/transition.ts:102] [FACT:code functions/src/quality/transition.ts:121] [FACT:code functions/src/quality/transition.ts:122]
- 完了からの戻り（やり直し）は無い。履歴の文には「品質チェックをやり直し」（reopen）があるが、作る処理は無い [FACT:code src/live/model.ts:365] [FACT:code functions/src/quality/transition.ts:29] [OPEN Q-501]（DOC-REQ-FEAT011）
- 段階の導出: build approved で quality・64、draft／requested は 64＋round(30×done/total)、completed で operation・88（診断 1 件以上で improvement・100）[FACT:code src/shared/stage58/stage.ts:14] [FACT:code src/shared/stage58/stage.ts:22]

## 6. DB アクセス
> `docs/system/database.md`（DOC-DB-SYSTEM）にはまだ quality の節が無い（grep で 0 件）。下の形は本書が正とし、database.md への追記は親の作業とする [INFERENCE]。

| ID | 操作 | 文書 | 誰が読めるか |
|---|---|---|---|
| DSN-FEAT011-40 | 読む（callable が更新） | projects/{pid}.quality = {status draft\|requested\|completed, revision, checklistVersion, total, done, requestedAt, completedAt, completedBy, approvalId, completedVia?} | 案件を読める人。クライアントの書き込みは拒否（要約は map であることだけ Rules が見る） [FACT:code firestore.rules:227] [FACT:code functions/src/quality/transition.ts:166] |
| DSN-FEAT011-41 | 読む（callable が作る・更新） | projects/{pid}/quality/current = {schemaVersion 1, checklistVersion, checklistHash, items{ID: {afro?{uid,at,name}, client?{uid,at,name}, na?{uid,at,name,reason}}}, editSeq, updatedAt} | get: admin・担当、お客様は status が requested／completed のときだけ。list: admin・担当 [FACT:code functions/src/quality/check.ts:99] [FACT:code firestore.rules:564] [FACT:code firestore.rules:566] |
| DSN-FEAT011-42 | 作る（callable） | projects/{pid}/approvals/quality-r{N}-{action} = {kind quality, action, revision, side, actorUid, actorName, actorEmail, actorRole, at, checklistVersion, total, done, naCount, (approve) checksHash・naIds, note?, proxy?, prevHash, prevId, chainSeq} | 承認の記録と同じ（DOC-DB-SYSTEM の approvals）。クライアントは kind quality を作れない [FACT:code functions/src/quality/transition.ts:132] [FACT:code firestore.rules:335] |
| DSN-FEAT011-43 | 作る（完了と同時） | projects/{pid}.operation = {acceptedAt(Timestamp), reviewCount 0, diagnosis {count 0}} | 案件を読める人 [FACT:code src/shared/stage58/stage.ts:66] |

- items の時刻 `at` は ISO 文字列で保存する（hash の正規化が ISO 以外を拒否するため）[FACT:code functions/src/quality/core.ts:6] [FACT:code src/shared/quality/registry.ts:68]
- Index: 連鎖の読み取りに approvals の chainSeq 降順（単一フィールド）と kind in（移行用）を使う [FACT:code functions/src/build/common.ts:97] [FACT:code functions/src/build/common.ts:99]
- quality/current の大きさ: 161 項目 × 両側＋理由 200 字で 1 MiB の上限には届かない見込み（メモ §2.7）[INFERENCE]

## 7. 競合・二重送信・改ざん防止
- 版の固定: 最初の書き込みで checklistVersion と checklistHash を current に入れ、以後の不一致は checklist-mismatch [FACT:code functions/src/quality/check.ts:82]
- 完了の楽観ロック: 画面で見た editSeq と checksHash を送り、TX の中で current を読み直して比べる。違えば aborted（画面は読み直す）[FACT:code functions/src/quality/transition.ts:155] [FACT:code functions/src/quality/transition.ts:164] [FACT:code src/live/pages/LiveQualityPage.tsx:78]
- checksHash = sha256(正規化 JSON {projectId, revision, checklistVersion, checklistHash, items の digest})。digest は対象外の項目を {na:{uid,at,reason}}、他を {afro:{uid,at}, client:{uid,at}} にする。画面とサーバーは同じ関数を使う [FACT:code src/shared/quality/registry.ts:124] [FACT:code src/shared/quality/registry.ts:136] [FACT:code src/live/quality.ts:107]
- 二重送信: 同じ ID の記録が同じ内容で既にあれば成功（duplicate）＋WARN ログ。違えば conflict。create の already-exists も conflict にそろえる [FACT:code functions/src/quality/transition.ts:111] [FACT:code functions/src/quality/transition.ts:194]
- 画面の操作は 1 つずつ（busy の間は押せない。お客様の画面は busy 中の呼び出しを捨てる）[FACT:code src/live/pages/LiveQualityPage.tsx:105] [FACT:code src/live/pages/LivePortalQualityPage.tsx:49]

## 8. エラー処理・ログ
- 拒否理由のコード → 文言の表は `REASONS`。aborted・permission-denied・invalid-argument・通信の失敗は別の文 [FACT:code src/live/pages/LiveQualityData.tsx:29] [FACT:code src/live/pages/LiveQualityData.tsx:43]
- archived の拒否は precondition('archived') だが、文言の表に 'archived' が無いため「今の状態ではこの操作はできません」になる [FACT:code functions/src/design/common.ts:124] [FACT:code src/live/pages/LiveQualityData.tsx:51]（画面はアーカイブ中の操作を先に隠す [FACT:code src/live/quality.ts:119]）
- ログ: event quality.check／quality.na／quality.transition。status（ok・rejected・noop・duplicate）・projectId・uid・件数・durationMs。対象外の理由の本文は出さない。全項目が対象外の完了は WARN（allNa）[FACT:code functions/src/quality/check.ts:107] [FACT:code functions/src/quality/na.ts:6] [FACT:code functions/src/quality/transition.ts:188]
- 想定外の例外は internal にして返す（内部の内容を出さない）[FACT:code functions/src/quality/check.ts:115]

## 9. live と demo の違い
| 項目 | demo | live |
|---|---|---|
| 保存先 | DemoStore（localStorage） | Firestore（§6）。書き込みは callable だけ |
| 項目 | src/data/quality.ts（12 カテゴリ・58 問収録・A/B）[FACT:code src/data/quality.ts:3] | v1 の 161 項目・23 章・個別／固定／選択 [FACT:code src/live/qualityV1.ts:22] |
| 対象外・取り下げ・代理完了・競合・hash | 無し | あり |
| 完了後 | リリースの段階へ | 運用の段階へ（リリース省略）|

## 10. 制作の完了（build）
品質チェックへ入る前の節目（要件は [DOC-REQ-FEAT011 §11](requirements.md)）。段階の番号の違いは FEAT-012 の [OPEN Q-601] を参照。

| ID | 操作 | 入力 | 検査 | 書く文書（同じ transaction） | 根拠 |
|---|---|---|---|---|---|
| DSN-FEAT011-50 | declare | stagingUrl | admin・担当 → 未宣言 → デザイン承認済み → URL の形 | projects.build {status declared, stagingUrl, declaredAt, declaredBy}。記録は作らない | [FACT:code functions/src/build/transition.ts:105] [FACT:code functions/src/build/transition.ts:119] |
| DSN-FEAT011-51 | updateUrl | stagingUrl | 宣言済みか承認済み。承認済みなら urlSeq+1（上限 50） | 承認済みのときだけ approvals/build-u{seq}（stagingUrl・previousUrl・連鎖）＋ build.stagingUrl・urlSeq | [FACT:code functions/src/build/transition.ts:110] [FACT:code functions/src/build/transition.ts:112] [FACT:code functions/src/build/transition.ts:116] |
| DSN-FEAT011-52 | submit／withdraw | （withdraw は note） | declared → requested（URL が必要）／requested → declared | approvals/build-r{N}-{submit\|withdraw}（submit は URL の写し）＋ build.status・revision・requestedAt | [FACT:code functions/src/build/transition.ts:126] [FACT:code functions/src/build/transition.ts:152] [FACT:code functions/src/build/transition.ts:175] |
| DSN-FEAT011-53 | approve／proxyApprove | revision・stagingUrl?（代理は note） | お客様本人／admin → requested → デザイン承認済み → 版と URL が画面と一致 | approvals/build-r{N}-approve（URL の写し・代理は proxy と actorRole admin）＋ build.approvedRevision・approvedAt・approvedBy・approvalId・approvedVia | [FACT:code functions/src/build/transition.ts:81] [FACT:code functions/src/build/transition.ts:154] [FACT:code functions/src/build/transition.ts:178] |
| DSN-FEAT011-54 | reopen | note | approved → declared。品質が依頼中・完了なら quality-started | approvals/build-r{N}-reopen ＋ 承認の項目を消す | [FACT:code functions/src/build/transition.ts:160] [FACT:code functions/src/build/transition.ts:182] |

```mermaid
stateDiagram-v2
  [*] --> declared: declare（URL）
  declared --> requested: submit（版+1）
  requested --> declared: withdraw（理由）
  requested --> approved: approve（お客様）／proxyApprove（admin・理由）
  approved --> declared: reopen（理由。品質の依頼前だけ）
  approved --> approved: updateUrl（記録 build-u{N}）
```
- 記録は tx.create だけ・連鎖つき。同じ操作の 2 回目は duplicate（WARN）[FACT:code functions/src/build/transition.ts:172] [FACT:code functions/src/build/transition.ts:144]
- 画面の入力づくりは src/live/build.ts、URL の判定は画面とサーバーで同じ isStagingUrl [FACT:code src/live/build.ts:16] [FACT:code src/shared/stage58/url.ts:8]
- DB: projects/{pid}.build（要約。クライアントからは書けない）[FACT:code firestore.rules:225]、approvals の kind build はクライアントから作れない [FACT:code firestore.rules:334]

## 未決定事項
本書固有の未決定事項は無い（[DOC-REQ-FEAT011 の未決定事項](requirements.md#未決定事項)を参照。特に Q-501・Q-503）。

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-10 | 0.1.0 | 初版（live の現状調査。§10 制作の完了を含む） | 正式資料化 | | |
