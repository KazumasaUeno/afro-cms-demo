---
doc_id: DOC-PERM-SYSTEM
doc_type: permissions
title: アフロCMS 権限設計書（役割と操作の可否）
features: [SYSTEM]
version: 0.3.0
status: draft
owner: data-backend-architect
approver: null
created: 2026-12-09
updated: 2026-12-23
related: [DOC-DB-SYSTEM, DOC-ARCH-SYSTEM, DOC-FEAT-SYSTEM]
code: [firestore.rules, storage.rules, functions/src/build/**, functions/src/quality/**, functions/src/cms/**, functions/src/diagnosis/**, src/live/LiveApp.tsx, src/live/session.ts, src/live/proxyApproval.ts, functions/src/index.ts, functions/src/ai/authz.ts, functions/src/ai/flags.ts, functions/src/design/common.ts, functions/src/sitemap/common.ts, functions/src/present/request.ts, functions/src/studioAi/**, functions/src/design/**, functions/src/common/freeze.ts]
tests: [tests/rules/**, tests/functions/**]
prs: []
superseded_by: null
---
# アフロCMS — 権限設計書（PERMISSIONS）

| 項目 | 値 |
|---|---|
| 管理担当 | data-backend-architect（現状調査として作成。仕様の確定は requirements-architect と承認者） |
| 最終更新 | 2026-12-23 |
| 基準コミット | `origin/main` d1c28e3（2026-12-22）。0.2.0（09742db）からの差分（スタジオ AI・ピン・手直し・社内だけの操作・品質の代理チェック・新しい画面）を反映 |
| 対象 | live モード（Firebase）。demo モードには権限の仕組みが無い |

> **画面に出ない・ボタンが無いことは、安全の根拠ではない。** 画面の出し分け（`RoleRoute`）は表示のためだけで、コード自身が「権限の実体は Firestore Rules」と書いている [FACT:code src/live/LiveApp.tsx:45]。
> **守りの境界は 3 つ**: ① クライアントが直接読み書きする所は `firestore.rules`、② 画像のアップロード・表示は `storage.rules`（段階 7 で追加）、③ サーバーが書く所は Cloud Functions（callable）の中の役割の検査。
> **行番号について**: 0.3.0 で書き換えた行・足した行の行番号は d1c28e3。**書き換えていない行は 09742db 時点**で、`firestore.rules` は約 166 行増えたためずれている場合がある（パスと内容で探す）。
> 本書は「いまこう動く」の調査結果で、「こう動くべき」は承認者が決める。データの項目は [`database.md`](database.md)（DOC-DB-SYSTEM）。

---

## 1. 役割

| 役割 | 値 | 主な人 | 入口 |
|---|---|---|---|
| 管理者 | `admin` | アフロの社内管理者 | `/login` → `/dashboard` |
| 開発者 | `developer`（所属 `internal` 社内 / `partner` 協力会社） | 制作担当 | `/dev/login` → `/dev` |
| お客様 | `client` | 発注企業の担当者（1 アカウント＝1 案件） | `/portal/login` → `/portal/approvals` |

入口と最初の画面 [FACT:code src/live/LiveApp.tsx:61] [FACT:code src/live/session.ts:10]

### 1.1 役割の持ち方と判定

- 役割は Firestore の `accounts/{uid}.role` に持つ。Auth のカスタムクレームは使っていない（`setCustomUserClaims` は 0 件。grep 確認）
- 判定は毎回: ① メール確認済み ② `accounts/{uid}` がある ③ `status == 'active'` ④ `accounts.email == トークンのメール`。どれか欠けると役割なし（何も読めない）[FACT:code firestore.rules:14] [FACT:code firestore.rules:18]
- サーバー（callable）も同じ判定 `resolveCaller` を使う [FACT:code functions/src/ai/authz.ts:25]。さらにトランザクションの中で accounts を読み直し、途中で無効化・役割変更があれば拒否する [FACT:code functions/src/design/common.ts:112]
- ④ のため、Auth 側でメールを変えると全権限を失う [FACT:code firestore.rules:17]

### 1.2 役割の付け方（誰が・どうやって）

| 操作 | できる人 | 仕組み | 根拠 |
|---|---|---|---|
| 開発者・お客様を招待 | admin | `invites/{email}` を作る → callable `provisionInvitee` が Auth アカウントを作る → 本人がパスワード設定メールから入り、招待の値を写して `accounts` を作る | [FACT:code firestore.rules:191] [FACT:code functions/src/index.ts:118] [FACT:code src/live/auth.tsx:58] |
| 招待を受け取る | 招待された本人だけ（関数がこの招待のために作った uid のときだけ） | `claimOk`（役割・名前・案件などを招待から**変えずに**写すことを強制） | [FACT:code firestore.rules:120] |
| admin を作る | **アプリからは不可**。Firebase Console の運用だけ [OPEN Q-157] | `validInvite` が role `admin` を許さない | [FACT:code firestore.rules:185] |
| 役割・案件・メールを変える | 誰もできない（admin も不可） | admin が変えられるのは `status`・`disabledAt`・`name`・`devRole` だけ | [FACT:code firestore.rules:152] |
| 無効化／有効化 | admin（自分自身と他の admin は不可） | `accounts.status` | [FACT:code firestore.rules:150] [FACT:code firestore.rules:151] |
| 招待の取り消し | admin | `invites.status = 'revoked'`。関数が未受け取りの Auth アカウントを消す | [FACT:code firestore.rules:192] [FACT:code functions/src/index.ts:221] |
| アカウントの削除 | アプリからは不可（Console の運用） | `delete: if false` | [FACT:code firestore.rules:161] [OPEN Q-154] |

- admin は他の admin を無効化できず、自分も変更できないので、**アプリの操作で最後の admin がいなくなることは無い** [FACT:code firestore.rules:150] [FACT:code firestore.rules:151]
- お客様は `accounts.projectId` の 1 案件だけ。複数案件のお客様は案件ごとに別アカウントが要る [INFERENCE]（projectId が 1 つの文字列のため [FACT:code firestore.rules:35]）[OPEN Q-158]

### 1.3 案件への所属（スコープ）

| 役割 | どの案件に触れるか | 根拠 |
|---|---|---|
| admin | **全案件**（担当の割り当て不要） | [FACT:code firestore.rules:36] |
| developer | `projects.memberUids` に自分の uid がある案件（担当） | [FACT:code firestore.rules:32] |
| client | `accounts.projectId` の案件だけ | [FACT:code firestore.rules:35] |

- 担当の割り当て（`memberUids` の変更）は admin だけ。最大 20 人 [FACT:code firestore.rules:284]
- 開発者が案件を作ると担当は自分 1 人。admin が作ると画面で選んだ開発者（0〜20 人。admin 自身は入れない）[FACT:code firestore.rules:376] [FACT:code firestore.rules:377]
- 協力会社（`partner`）の開発者の制限は、**accounts の読み取り**（社内の人のアカウントしか読めない）と、**デザインの一部の操作**（デザインの依頼・取り下げ・やり直し、スタジオ AI の印、ピンの書き込み、手直しの操作。§4・§7）。それ以外の担当案件の中の操作は社内の開発者と同じ [FACT:code firestore.rules:142] [FACT:code firestore.rules:143] [FACT:code functions/src/design/common.ts:172] [OPEN Q-152]
- Rules には社内の担当だけを表す `assignedInternal(pid)` がある（ピンの編集前の本文 `revs`・手直しの `audit`・`req`・`ack` だけが使う）[FACT:code firestore.rules:35]

---

## 2. 画面ごとの表示（UI の出し分け。境界ではない）

`RoleRoute` が役割の合わない画面を各役割の最初の画面へ戻す [FACT:code src/live/LiveApp.tsx:46]。

| 画面 | admin | developer | client | 根拠 |
|---|---|---|---|---|
| ダッシュボード・タスク・相談・案件一覧／作成／詳細 | `/dashboard` ほか | `/dev` ほか | — | [FACT:code src/live/LiveApp.tsx:78] [FACT:code src/live/LiveApp.tsx:114] |
| ヒアリング・要件定義・スケジュール・サイトマップ・デザイン | `/ai-studio/**`・`/schedule`・`/site` | `/dev/hearing` ほか | — | [FACT:code src/live/LiveApp.tsx:87] [FACT:code src/live/LiveApp.tsx:120] |
| デザインスタジオの AI 3 案（デザイン画面の中の区画） | 見る・生成・削除 | 担当なら見る。印の変更は社内の担当だけ | — | 区画の出し分けは `getStudioAiStatus` の `canGenerate`（admin だけ）・`canEditTargets`（admin・社内の担当）[FACT:code functions/src/studioAi/handlers.ts:93] |
| ユーザー管理 | `/users` | — | — | [FACT:code src/live/LiveApp.tsx:107] |
| 営業プレゼン | `/present`・`/present/live` | — | — | [FACT:code src/live/LiveApp.tsx:112] |
| 承認・スケジュール・相談（ポータル） | — | — | `/portal/approvals`・`/portal/schedule`・`/portal/chat` | [FACT:code src/live/LiveApp.tsx:133] [FACT:code src/live/LiveApp.tsx:142] |
| デザイン案の全画面プレビュー | ○ | ○ | ○（自分の案件の、見せてよい版だけ。実体は Rules） | [FACT:code src/live/LiveApp.tsx:144] |

| 品質チェック・CMS（ページ・お知らせ）・分析（診断） | `/quality`・`/cms`・`/cms/news`・`/insights` | `/dev/quality`・`/dev/cms`・`/dev/news`・`/dev/insights` | — | [FACT:code src/live/LiveApp.tsx:99] [FACT:code src/live/LiveApp.tsx:102] [FACT:code src/live/LiveApp.tsx:127] [FACT:code src/live/LiveApp.tsx:130] |
| リリース（見るだけ。承認は無い）・AI SEO（見た目だけのモック） | `/release`・`/seo` | `/dev/release`・`/dev/seo` | — | [FACT:code src/live/LiveApp.tsx:104] [FACT:code src/live/LiveApp.tsx:106] [FACT:code src/live/LiveApp.tsx:131] [FACT:code src/live/LiveApp.tsx:132] |
| プライバシーポリシー（ログインした全員。公開ページではない） | `/privacy` | `/dev/privacy` | `/portal/privacy` | [FACT:code src/live/LiveApp.tsx:109] 〜 [FACT:code src/live/LiveApp.tsx:111] |
| 制作の完了の承認・品質確認・ページ／お知らせ・公開の承認・レポート（ポータル） | — | — | `/portal/build`・`/portal/quality`・`/portal/pages`・`/portal/news`・`/portal/publish`・`/portal/reports` | [FACT:code src/live/LiveApp.tsx:136] [FACT:code src/live/LiveApp.tsx:141] |

サイネージ・設定の画面は live には無い（demo だけ）[INFERENCE]（`LiveApp.tsx` のルート一覧に無い）。リリースは 0.3.0 時点で live にある（見るだけ）。

---

## 3. Permission Matrix（Firestore Rules。クライアントの直接読み書き）

記号: ○ = できる／担 = 担当案件だけ／自 = 自分の案件だけ／— = できない／S = サーバー（Admin SDK）だけが書く。**削除はすべてのコレクションで全員不可**（§3 の表には書かない）。

| コレクション | admin 読 | admin 書 | developer 読 | developer 書 | client 読 | client 書 | 根拠 |
|---|---|---|---|---|---|---|---|
| `accounts` | ○ | 他人の状態・名前・役割名（admin 以外） | 本人／社内の人／担当案件のお客様（社内の開発者は協力会社の人も） | 本人の作成（招待の受け取り）だけ | 本人だけ | 本人の作成だけ | [FACT:code firestore.rules:139] 〜 [FACT:code firestore.rules:161] |
| `invites` | ○ | 作成・取り消し | 自分宛てだけ | 自分宛ての受け取り | 自分宛てだけ | 自分宛ての受け取り | [FACT:code firestore.rules:188] 〜 [FACT:code firestore.rules:203] |
| `siteKeys` | ○ | 案件作成と同時 | ○ | 案件作成と同時 | — | — | [FACT:code firestore.rules:1132] |
| `projects` | ○（一覧も） | 作成・基本情報・アーカイブ・担当割当・要件の確認依頼／差し戻し・代理承認 | 担（一覧も） | 作成・担当案件の基本情報・アーカイブ・確認依頼／差し戻し | 自（get だけ） | 要件・スケジュール・サイトマップの**本人の承認**だけ | [FACT:code firestore.rules:469] 〜 [FACT:code firestore.rules:478] [FACT:code firestore.rules:279] |
| `…/requirements/current` | ○ | 回答（draft の間）・提案 | 担 | 回答（draft の間）・提案 | 自 | — | [FACT:code firestore.rules:481] [FACT:code firestore.rules:308] |
| `…/approvals` | ○（横断一覧も） | 依頼・取り下げ・代理承認（design は S） | 担 | 依頼・取り下げ（design・sitemap の submit は S） | 自 | 本人の承認（design は S 経由） | [FACT:code firestore.rules:503] [FACT:code firestore.rules:328] [FACT:code firestore.rules:1071] |
| `…/tasks` | ○ | 作成・状態変更 | 担 | 作成・状態変更 | — | — | [FACT:code firestore.rules:511] |
| `…/messages` | ○ | 送信（側は afro） | 担 | 送信（側は afro） | 自 | 送信（側は client） | [FACT:code firestore.rules:629] [FACT:code firestore.rules:435] |
| `…/schedule/current` | ○ | 保存・依頼 | 担 | 保存・依頼 | 自（版 1 以上のときだけ） | — | [FACT:code firestore.rules:521] |
| `…/schedule/internal` | ○ | 保存 | 担 | 保存 | — | — | [FACT:code firestore.rules:522] |
| `…/sitemap/internal` | ○ | S | 担 | S | — | — | [FACT:code firestore.rules:533] [FACT:code firestore.rules:534] |
| `…/sitemapVersions` | ○ | S | 担 | S | 自（get だけ） | S | [FACT:code firestore.rules:537] |
| `…/design/{requirements,internal,memo}` | ○ | S | 担 | S | `memo` だけ自（デザインが依頼中・承認済みの間の get だけ） | S | [FACT:code firestore.rules:606] 〜 [FACT:code firestore.rules:612] |
| `…/designVersions` | ○ | S | 担 | S | 自（依頼中・承認済みの版・前回承認の版・**再承認が依頼中の版**の get だけ。目録に `customerVisible: true` があるか旧テンプレの版だけ） | S | [FACT:code firestore.rules:587] [FACT:code firestore.rules:597] [FACT:code firestore.rules:615] |
| `…/designVersions/{vid}/aiHtml`・`aiImg` | ○ | S | 担 | S | 自（親の目録が `customerVisible: true` で、`htmlHashes`／`imgHashes` に載った sha の get だけ。list 不可） | S | [FACT:code firestore.rules:621] [FACT:code firestore.rules:629] |
| `…/designVersions/{vid}/designPins`（版のピン） | ○ | S | 担 | S | 自（親の目録が `customerVisible: true` の版。get・list） | S | [FACT:code firestore.rules:637] |
| `…/designPins/{pinId}/revs`（作業中・版とも。編集前の本文） | ○ | S | **社内の担当だけ** | S | — | S | [FACT:code firestore.rules:641] [FACT:code firestore.rules:688] |
| `…/designPins`（作業中）・`designPinEvents`・`designPinStats` | ○ | S | 担（協力会社を含む） | S | — | S | [FACT:code firestore.rules:685] [FACT:code firestore.rules:693] [FACT:code firestore.rules:697] |
| `…/designPinMeta`・`designPinRate` | — | S | — | S | — | S | [FACT:code firestore.rules:701] [FACT:code firestore.rules:704] |
| `…/designRefine` と `pages`・`revs`・`html` | ○ | S | 担（協力会社を含む） | S | — | S | [FACT:code firestore.rules:650] |
| `…/designRefine/{rid}/audit`・`req`・`ack` | ○ | S | **社内の担当だけ** | S | — | S | [FACT:code firestore.rules:665] 〜 [FACT:code firestore.rules:673] |
| `…/designRefineMeta` | ○ | S | — | S | — | S | [FACT:code firestore.rules:678] |
| `…/studioAi`・`studioAiTargetLog`・`studioAiPages`・`studioAiVariants`・`studioAiImages`・`studioAiRuns` | ○ | S | 担（協力会社を含む） | S | — | S | [FACT:code firestore.rules:508] 〜 [FACT:code firestore.rules:534] |
| `…/studioAiParts`（今のサイトの本文）・`studioAiReservations`（費用の予約） | ○ | S | — | S | — | S | [FACT:code firestore.rules:523] [FACT:code firestore.rules:537] |
| `studioUsage`・`byProject` | ○ | S | — | — | — | — | [FACT:code firestore.rules:1259] |
| `…/aiDrafts` | ○ | S | 担 | S | — | — | [FACT:code firestore.rules:498] [FACT:code firestore.rules:499] |
| `aiUsage` | ○ | S | — | — | — | — | [FACT:code firestore.rules:1224] |
| `presentRuns` と子 | 自分が作ったものだけ | S | — | — | — | — | [FACT:code firestore.rules:1234] |
| `presentUsage` | ○ | S | — | — | — | — | [FACT:code firestore.rules:1267] |
| `aiPurgeState` | — | S | — | — | — | — | Rules に match なし [FACT:code functions/src/ai/purge.ts:107] |
| `…/quality/current` | ○ | S | 担 | S | 自（品質が依頼中・完了のときだけ get） | S | [FACT:code firestore.rules:563] 〜 [FACT:code firestore.rules:569] |
| `…/cmsPages` と `body`・`versions` | ○ | S | 担 | S | 自 | S | [FACT:code firestore.rules:571] [FACT:code firestore.rules:576] [FACT:code firestore.rules:582] |
| `…/cmsAssets` | ○ | S | 担 | S | 自 | S | [FACT:code firestore.rules:589] |
| `…/cmsEvents`（追記のみ） | ○ | S（create だけ） | 担 | S | 自 | S | [FACT:code firestore.rules:595] |
| `…/cmsSlugs` | — | S | — | S | — | S | [FACT:code firestore.rules:602] |
| `…/publishJobs` | ○ | S | 担 | S | — | — | [FACT:code firestore.rules:608] |
| `…/diagnoses`（費用・モデルを含む） | ○ | S | 担 | S | — | — | [FACT:code firestore.rules:614] |
| `…/reports`（お客様向けの写し） | ○ | S | 担 | S | 自 | — | [FACT:code firestore.rules:620] |
| `…/followUps` | — | S | — | S | — | — | Rules に match なし（全員読めない）[FACT:code functions/src/diagnosis/share.ts:74] [OPEN Q-560] |
| `publishTargets` | ○（一覧も） | S | 担（get だけ） | S | — | — | [FACT:code firestore.rules:1117] |
| `aiDiagnosisUsage`・`system/cmsTick` | — | S | — | — | — | — | [FACT:code firestore.rules:1124]。`system` は match なし [FACT:code functions/src/cms/callables.ts:501] |

### 3.1 Storage（`storage.rules`）

役割の判定は Firestore の Rules と同じ条件（メール確認済み・active・メール一致）で、参照は `accounts`・`projects` の 2 文書だけ [FACT:code storage.rules:12] [FACT:code storage.rules:16]。

| パス | 読む | 書く | 根拠 |
|---|---|---|---|
| `cms-uploads/{pid}/{uid}/{uploadId}` | 全員不可 | 案件を読める人が**自分の uid のパスへ新規作成だけ**（5MB 以下・jpeg/png/webp）。上書き・削除は不可 | [FACT:code storage.rules:19] [FACT:code storage.rules:22] [FACT:code storage.rules:25] [FACT:code storage.rules:26] |
| `cms/{pid}/assets/…` | admin・担当・お客様本人 | S | [FACT:code storage.rules:30] [FACT:code storage.rules:31] |
| `cms-dryrun/{pid}/…`・`cms/{pid}/layout/…` | admin・担当 | S | [FACT:code storage.rules:35] [FACT:code storage.rules:39] |
| それ以外 | 不可 | 不可 | [FACT:code storage.rules:43] |

- **スタジオ AI・ピン・手直しも、クライアントからの書き込みは全員不可**（admin も）。Storage の Rules は 0.2.0 から変わっていない（`git diff 88ae9d1 d1c28e3 -- storage.rules` が空）
- **段階 5〜8 の Firestore の書き込みは、クライアントからは全員不可**（admin も）。書くのは callable だけ（§4）。案件の `build`・`quality`・`operation` の要約も、作成時に持たせられず、どの更新の分岐にも入っていない [FACT:code firestore.rules:226] [FACT:code firestore.rules:374]

補足:
- 「本人の承認」は、同じ書き込みで作る承認記録が `side: 'client'` で代理の印を持たないことまで Rules が照合する [FACT:code firestore.rules:260]
- 開発者ができる要件定義書の状態の遷移は「確認依頼（draft→analyzed）」と「差し戻し（analyzed→draft）」の 2 つだけ。承認済みへの遷移・承認済みからの遷移はどの分岐にも無い [FACT:code firestore.rules:232]
- スケジュール・サイトマップは、要件定義書が承認済みでアーカイブでない案件だけ書ける [FACT:code firestore.rules:720] [FACT:code firestore.rules:928]
- 承認記録（`approvals`）と相談（`messages`）は admin を含めて誰も更新・削除できない [FACT:code firestore.rules:506] [FACT:code firestore.rules:632]

---

## 4. callable ごとの役割の検査（サーバー。Admin SDK で書く所）

| 関数 | 呼べる人 | 追加の条件 | 根拠 |
|---|---|---|---|
| `provisionInvitee` | 有効な admin | 招待中の `invites` があること | [FACT:code functions/src/index.ts:104] [FACT:code functions/src/index.ts:118] |
| `requestRequirementsDraft` | admin・担当の開発者 | アーカイブ不可。機能フラグ（`internal` は admin かつ許可リストの案件だけ） | [FACT:code functions/src/ai/authz.ts:46] [FACT:code functions/src/ai/flags.ts:102] |
| `saveAiDraftEdits` | admin・担当の開発者 | アーカイブ不可。フラグ（`internal` は許可リストの案件） | [FACT:code functions/src/ai/authz.ts:54] [FACT:code functions/src/ai/flags.ts:113] |
| `requestSitemapDraft` | admin・担当の開発者 | 同上＋要件定義書が承認済み | [FACT:code functions/src/ai/sitemapRequest.ts:113] |
| `saveSitemapEdits`・`submitSitemap` | admin・担当の開発者 | 要件定義書が承認済み・AI 実行中でない・アーカイブ不可 | [FACT:code functions/src/sitemap/common.ts:98] |
| `saveDesignAnswers`・`requestDesignCopy` | admin・担当の開発者 | アーカイブ不可 | [FACT:code functions/src/design/common.ts:160] [FACT:code functions/src/design/save.ts:71] |
| `submitDesign`（依頼） | admin・**担当の社内開発者**（協力会社は不可） | アーカイブ不可 | [FACT:code functions/src/design/submit.ts:70] [FACT:code functions/src/design/common.ts:172] |
| `saveDesignMemo` | **誰も書けない**（ログインしていれば入力を見ずに `failed-precondition` `memo-readonly`）。メモはピンに置き換わった | 既存の `design/memo` は読むだけで残る。お客様は依頼中・承認済みの間だけ get 可（Rules） | [FACT:code functions/src/design/memo.ts:19] [FACT:code firestore.rules:610] |
| `designPin`（作成・編集・解決・未解決に戻す・削除） | admin・担当の社内開発者／お客様本人（版のピンだけ。版が依頼中・今の版・`customerVisible` で、機能が `on` のとき。編集・削除は自分のピンだけ） | 協力会社は不可。作業中の古い案のピンは解決・未解決に戻すだけ。案件の全削除の最中は不可 | [FACT:code functions/src/design/pins.ts:95] [FACT:code functions/src/ai/shared/designPins.ts:161] [FACT:code functions/src/ai/shared/designPins.ts:164] |
| `submitStudioDesign`（AI 版の依頼） | admin・担当の社内開発者 | `STUDIO_AI_MODE` が internal／on。お客様に見せる版（`customerVisible`）になるのは on のときだけ | [FACT:code functions/src/design/submitStudio.ts:100] [FACT:code functions/src/design/submitStudio.ts:283] |
| `designRefine`（status・書き出し・取り込み・戻す） | status: admin・担当の開発者（協力会社を含む）／その他: admin・担当の社内開発者 | `STUDIO_HTML_IO` と `STUDIO_AI_MODE` の両方が internal／on（status は関門で止めない）。承認版が AI 版であること | [FACT:code functions/src/ai/shared/studioRefine.ts:182] 〜 [FACT:code functions/src/ai/shared/studioRefine.ts:186] |
| `submitDesignRefine`（再承認の依頼） | admin・担当の社内開発者 | 同上の関門。デザインが承認済み | [FACT:code functions/src/design/submitRefine.ts:110] |
| `transitionDesignRefine` | 承認: お客様本人（版が `customerVisible`）／代理承認: admin だけ／取り下げ: admin・担当の社内開発者（関門が off でも可） | アーカイブ不可 | [FACT:code functions/src/design/transitionRefine.ts:96] 〜 [FACT:code functions/src/design/transitionRefine.ts:100] [FACT:code functions/src/ai/shared/studioRefine.ts:192] |
| `getStudioAiStatus` | admin・担当の開発者（協力会社を含む） | 月の円は admin にだけ返す | [FACT:code functions/src/studioAi/handlers.ts:87] [FACT:code functions/src/studioAi/handlers.ts:97] |
| `saveStudioAiTargets`（印） | admin・担当の社内開発者 | 権限の確認の後に機能の関門 | [FACT:code functions/src/studioAi/handlers.ts:125] [FACT:code functions/src/studioAi/handlers.ts:130] |
| `startStudioAiRun`・`deleteStudioAiPage`・`resetStudioAiStyle`・`purgeStudioAiProject` | admin だけ（担当外も可） | 機能の関門（`STUDIO_AI_MODE` が internal／on。許可リストは廃止で判定に使わない [FACT:code functions/src/studioAi/flags.ts:4]）。全削除は確認に案件 ID の入力が要る | [FACT:code functions/src/studioAi/handlers.ts:172] [FACT:code functions/src/studioAi/handlers.ts:272] [FACT:code functions/src/studioAi/handlers.ts:364] |
| `transitionDesign`（取り下げ・やり直し） | admin・**担当の社内開発者**（協力会社は不可） | 同上 | [FACT:code functions/src/design/transition.ts:120] |
| `transitionDesign`（承認） | その案件のお客様本人だけ | admin・開発者は不可 | [FACT:code functions/src/design/common.ts:179] |
| `transitionDesign`（代理承認） | admin だけ（担当外も可） | 理由（note）必須 | [FACT:code functions/src/design/common.ts:189] |
| `startPresentRun`・`submitPresentHearing`・`retryPresentStage`・`deletePresentRun`・`setPresentAvatar`・`setPresentPhoto` | admin だけ | 機能フラグ。削除・アバター・写真は作った本人の run だけ | [FACT:code functions/src/present/request.ts:54] [FACT:code functions/src/present/delete.ts:21] [FACT:code functions/src/present/avatar.ts:24] |
| `transitionBuild`（宣言・URL 変更・依頼・取り下げ・やり直し） | admin・担当の開発者 | 宣言はデザイン承認済みだけ。やり直しは品質が依頼前だけ | [FACT:code functions/src/build/transition.ts:85] [FACT:code functions/src/design/common.ts:130] |
| `transitionBuild`（承認）・`transitionQuality`（完了＝納品検収） | その案件のお客様本人だけ | admin・開発者は不可 | [FACT:code functions/src/build/transition.ts:82] [FACT:code functions/src/quality/transition.ts:88] [FACT:code functions/src/design/common.ts:138] |
| `transitionBuild`（代理承認）・`transitionQuality`（代理完了） | admin だけ | 理由（note）必須 | [FACT:code functions/src/design/common.ts:148] |
| `checkQuality` | admin・担当の開発者（アフロ側の印）／お客様本人（お客様側の印。依頼中だけ）／admin の代理（`proxyClient: true`。お客様側の印を `proxy: true` で記録。依頼中だけ） | 側は役割と `proxyClient` から決める（側そのものは入力で選べない）。admin 以外の `proxyClient` は permission-denied | [FACT:code functions/src/quality/core.ts:13] [FACT:code functions/src/quality/check.ts:4] [FACT:code functions/src/quality/check.ts:66] [FACT:code functions/src/quality/check.ts:72] |
| `setQualityNa`・`transitionQuality`（依頼・取り下げ） | admin・担当の開発者 | 制作の完了が承認済み | [FACT:code functions/src/quality/na.ts:67] [FACT:code functions/src/quality/transition.ts:123] |
| `saveCmsPage`・`finalizeCmsAsset`・`deleteCmsAsset` | admin・担当の開発者・お客様本人 | 運用・改善の段階で archived でない | [FACT:code functions/src/cms/save.ts:38] [FACT:code functions/src/cms/save.ts:39] [FACT:code functions/src/cms/callables.ts:209] |
| `transitionCmsPage` | 下の表 | 運用・改善の段階・見た版と同じ | [FACT:code functions/src/cms/transition.ts:70] 〜 [FACT:code functions/src/cms/transition.ts:75] |
| `setPublishTarget`・`runCmsTickNow` | admin だけ | 全件再配信は 1 時間に 1 回 | [FACT:code functions/src/cms/callables.ts:267] [FACT:code functions/src/cms/tick.ts:48] |
| `retryPublish` | admin・担当の開発者 | — | [FACT:code functions/src/cms/callables.ts:309] |
| `requestDiagnosis`・`shareDiagnosis`・`createFollowUpProject` | admin・担当の開発者 | 運用・改善の段階・archived 不可 | [FACT:code functions/src/diagnosis/plan.ts:77] [FACT:code functions/src/diagnosis/share.ts:23] |
| Cloud Tasks の worker（`generate*Task`・`presentRunTask`・`studioAiTask`・`deliverCmsPublishTask`・`diagnoseSiteTask`）・`cmsTick` | 公開しない（Cloud Tasks・Scheduler の既定の認証だけ） | — | [FACT:code functions/src/ai/index.ts:109] [FACT:code functions/src/diagnosis/index.ts:4] |

**CMS のページ操作（`transitionCmsPage`）の可否** [FACT:code functions/src/cms/transition.ts:14] 〜 [FACT:code functions/src/cms/transition.ts:16]

| 操作 | admin | developer（担当） | client（本人） |
|---|---|---|---|
| 保存（`saveCmsPage`）・承認依頼・依頼の取り下げ・履歴から復元・下書きの削除 | ○ | ○ | ○ [INFERENCE]（コードは client を止めていない。画面で出すかは FEAT-013 の設計書）[OPEN Q-562] |
| 公開の承認・差し戻し・直接公開・予約・予約の取り消し・公開の取り消し | 代理（`proxy: true`＋理由）だけ | — | ○ |

- 開発者は公開系の操作が一切できない。admin は公開系を代理としてだけ行い、記録に `proxy: true`・理由が残る [FACT:code functions/src/cms/transition.ts:72] [FACT:code functions/src/cms/transition.ts:74]

- **移行の書き込み停止**: すべての関数は `guardedOn*` の包みで登録され、`MIGRATION_FREEZE` が drain／on のとき書き込み callable は役割に関係なく `unavailable` になる（既定 off）[FACT:code functions/src/common/freeze.ts:4]
- App Check は**強制していない**（`ENFORCE_APP_CHECK = false`）。callable はログインと役割の検査だけで守っている [FACT:code functions/src/index.ts:50] [OPEN Q-153]
- `assertDesignEditor` のコメントは「協力会社は不可」と書くが、コードは所属を見ていない（担当なら協力会社の開発者も通る）。所属を見るのは `assertInHouseDesignEditor` を使う操作（デザインの依頼・取り下げ・やり直し、AI 版、手直し）だけ [FACT:code functions/src/design/common.ts:159] [FACT:code functions/src/design/common.ts:174] [OPEN Q-152]

---

## 5. 制御の実装場所

| 操作 | UI | API（callable） | DB Rules |
|---|---|---|---|
| 画面を開く | `RoleRoute` | — | — |
| 案件・回答・タスク・相談・スケジュールの書き込み | ボタンの出し分け | — | ○（境界） |
| 要件定義書・スケジュール・サイトマップの承認／代理承認 | ダイアログ（代理の理由の整形と文字数の確認）[FACT:code src/live/proxyApproval.ts:13] | — | ○（境界。理由 1〜200 字・制御文字拒否）[FACT:code firestore.rules:675] |
| サイトマップの作成・保存・依頼 | ボタン | ○（境界） | クライアントは全拒否 |
| デザインのすべての書き込み（承認・代理承認を含む） | ボタン | ○（境界） | クライアントは全拒否 [FACT:code firestore.rules:333] [FACT:code firestore.rules:553] |
| AI 下書き | ボタン | ○（境界） | クライアントは全拒否 |
| スタジオ AI・ピン・手直し | ボタン（`getStudioAiStatus` の可否で出し分け） | ○（境界） | クライアントは全拒否（読み取りだけ §3） |
| 制作の完了・品質チェック・CMS・診断（段階 5〜8） | ボタン | ○（境界） | クライアントは全拒否（読み取りだけ §3） |
| CMS の画像のアップロード | ファイル選択 | ○（`finalizeCmsAsset` が形式を再判定） | Storage Rules（本人のパス・5MB・形式）[FACT:code storage.rules:22] |
| 招待・アカウント作成 | ユーザー管理画面 | ○（`provisionInvitee`） | ○（`invites`・`claimOk`） |

## 6. 代理承認（管理者がお客様の代わりに承認する）

- 対象: 要件定義書・スケジュール・サイトマップ（Rules）、デザイン・デザインの再承認（`transitionDesignRefine` の `proxyApprove`）・制作の完了・品質チェックの完了・CMS の公開系（callable）
- **品質チェックのお客様側の印**も admin が代理で付けられる（`checkQuality` の `proxyClient: true`。依頼中だけ。記録は `side: client`・`proxy: true`）[FACT:code functions/src/quality/check.ts:4]
- できるのは admin だけ。記録は `side: 'afro'`・`proxy: true`・`actorRole: 'admin'`・理由 `note`（必須）。要約に `approvedVia: 'proxy'` が付く [FACT:code firestore.rules:266] [FACT:code firestore.rules:669]
- 承認記録の ID はお客様本人の承認と同じなので、**本人の承認と代理承認はどちらか 1 回だけ** [FACT:code firestore.rules:663]
- 画面はダイアログを開いた時点と承認時点で版（依頼日時）が同じかを確かめる [FACT:code src/live/proxyApproval.ts:27]（画面の確認であり境界ではない）
- 代理の記録はお客様の承認として数えない（画面の表示文「アフロ（名前）が代理で承認」）[FACT:code src/live/model.ts:305]
- **開発者の AWS への直接デプロイ（`AfroSiteDeployer`）も対象。お客様の承認か管理者の代理承認が無ければ出せない**（決定 2026-12-11 ユーザー・食い違い一覧 #3。FEAT-013 FR-013-62・BR-013-6。仕組みは未実装）。AWS の権限は §1 のロールとは別に、許可セットで開発者だけに付く（`AWS_PUBLISH_INFRA_PLAN.md` §1.2・§5。ブランチ docs/aws-publish-infra）

## 7. 特殊ケース

- [x] **最後の管理者**: アプリから admin を無効化・変更できないので起きない（§1.2）。Console の操作は対象外
- [x] **権限が作業中に変わった**: Rules は毎回 accounts を読む。callable はトランザクション内で読み直して拒否 [FACT:code functions/src/design/common.ts:112]
- [ ] **一括操作・エクスポート**: アプリにエクスポート機能は無い [INFERENCE]（grep で見つからない）。Console のバックアップは運用（`docs/design/DATA_RETENTION_DRAFT.md` D8）
- [x] **他人のデータを ID 指定で取得**: 案件の下の文書は親案件の担当・お客様の判定を毎回通る（§3）。お客様は他の案件を get できない [FACT:code firestore.rules:470]
- [x] **協力会社の開発者と社内の開発者の違い**: どちらも担当案件のスタジオ AI・作業中のピン・手直しの本体を読める（`assigned`）。編集前の本文（`revs`）と手直しの監査（`audit`・`req`・`ack`）は社内の担当だけ（`assignedInternal`）。書き込みの callable は社内の担当と admin だけ（§4）[FACT:code firestore.rules:35] [FACT:code functions/src/design/common.ts:174]
- [x] **お客様に見せない版**: AI 版は `STUDIO_AI_MODE=on` のときだけ `customerVisible: true` で作る。internal では作られた版もお客様は目録・HTML・画像・ピンを読めない（fail-closed）[FACT:code functions/src/design/submitStudio.ts:283] [FACT:code firestore.rules:597] [FACT:code firestore.rules:602]
- [ ] **Console のオーナー**は Rules に関係なく全データを見て・変えて・消せる [INFERENCE]（`DATA_RETENTION_DRAFT.md` §1 の記述。Firebase の仕組み）

---

## 設計メモとの違い（drift）

| # | 場所 | 記述 | いまのコード |
|---|---|---|---|
| P-1 | `firestore.rules:5` のコメント | 「Rules が唯一の境界」 | callable も境界（§4）。コメントが古い |
| P-2 | `functions/src/design/common.ts:129` のコメント | 「協力会社は不可」 | 所属を検査していない |
| P-3 | `docs/FEATURES.md` | 利用者のコレクションを `users` と記載 | `accounts` |
| P-4 | `LIVE_STAGES_5_8_DATA.md` §3.1 | CMS の代理は `proxy*` の action、`setSiteLaunchDate` がある | 代理は `proxy: true` の旗。`setSiteLaunchDate` は無い（API 仕様書 Q-561） |
| P-5 | `LIVE_STAGES_5_8_DATA.md` §2.4 | `quality/current` は admin・担当・お客様（依頼後） | 一覧（list）は admin・担当だけ。お客様は `current` の get だけ [FACT:code firestore.rules:566] |
| P-7 | `functions/src/studioAi/ledger.ts:1`・`DATA_STUDIO_AI_DESIGN.md` §7 | スタジオは Stitch の単位を数える | スタジオの出口は image2html（Stitch の鍵を渡さない）[FACT:code functions/src/studioAi/index.ts:34]。権限には影響しない（DOC-DB-SYSTEM の D-10） |
| P-6 | `docs/FEATURES.md` | FEAT-011・013・014 は「live 未マージ」 | live の画面・関数・Rules がマージ済み（§2・§4） |

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-152 | IMPORTANT | 協力会社の開発者に、担当案件の AI 下書き・サイトマップ・デザインの操作を許すか | A: 許す（いまの動き。コメントを直す）／B: 社内だけにする（callable と Rules に所属の条件を足す）。推奨はユーザー判断（業務の分担次第） | §1.3・§4 |
| Q-153 | IMPORTANT | App Check を有効にして callable で強制するか | A: 有効化して `ENFORCE_APP_CHECK = true`（推奨。`docs/TODO.md` に手順の記載あり）／B: いまのまま | [FACT:code functions/src/index.ts:50] |
| Q-154 | IMPORTANT | 退職者・契約終了のお客様のアカウントを消す手順を決めるか（いまは無効化だけ。消すと uid が担当・証跡に残る） | A: 無効化のまま保持（いまの動き）／B: Console で消す手順を Runbook に書く。保存期間の判断（DOC-DB-SYSTEM の Q-150）とまとめて決める | [FACT:code firestore.rules:161] |
| Q-560 | NON-BLOCKING | `followUps`（診断のフォローアップの下書き）を読む Rules・画面が無い。誰が読めるべきか（問いの本体は DOC-API-SYSTEM の Q-560） | A: admin・担当だけ読める Rules と画面を足す（推奨）／ B: いまのまま | `firestore.rules` に match なし |
| Q-562 | IMPORTANT | CMS でお客様本人が承認依頼・復元・下書きの削除までできる（コードは止めていない）。お客様の役割を「承認・公開だけ」にするか | A: いまのまま（お客様も編集できる運用）／ B: お客様は公開系と保存だけにする（`DEV_ACTIONS` と同じ形で絞る）。推奨はユーザー判断（REQ の権限表 §4.2 と突き合わせ） | `functions/src/cms/transition.ts:75` |
| Q-157 | NON-BLOCKING | admin の追加・無効化を Console だけで行う運用でよいか（アプリからは不可） | A: このまま（推奨。admin の乗っ取りでの権限拡大を防げる）／B: アプリに機能を足す | [FACT:code firestore.rules:185] [FACT:code firestore.rules:151] |
| Q-158 | IMPORTANT | 複数の案件を持つお客様をどう扱うか（いまは 1 アカウント＝1 案件） | A: 案件ごとに別のメールで招待（いまの動き）／B: projectId を複数持てるようにする（Rules・画面・データの変更＝L 以上） | [FACT:code firestore.rules:35] |



## 変更履歴

| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 新規作成（現状調査） | 正式資料化 | — | — |
| 2026-12-10 | 0.2.0 | §2・§3（Storage の §3.1 を追加）・§4・§5・§6 に段階 5〜8 を追加。行番号を 09742db に更新 | live の段階 5〜8 のマージ | — | — |
| 2026-12-23 | 0.3.0 | §1.3・§2（リリース・AI SEO・プライバシー・スタジオ AI の区画）・§3（スタジオ AI・ピン・手直し・memo・版の子）・§4（新しい callable 13 本・社内だけの操作・品質の代理チェック・書き込み停止）・§5・§6・§7・drift P-7 を差分更新。触った行の行番号を d1c28e3 に更新 | main d1c28e3 までの変更 | — | — |
