---
doc_id: DOC-RB-SYSTEM
doc_type: rollback-procedure
title: アフロCMS 戻し手順書（Rollback）
features: [SYSTEM]
version: 0.2.0
status: draft
owner: platform-engineer
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-ARCH-SYSTEM, DOC-API-SYSTEM, DOC-DMIG-SYSTEM]
code: [scripts/deploy-firebase.mjs, scripts/firebase-projects.mjs, firebase.json, storage.rules, functions/src/cms/publish/**, functions/src/cms/callables.ts, functions/src/ai/flags.ts, functions/src/present/flags.ts, .github/workflows/pages.yml]
tests: []
prs: []
superseded_by: null
---
# アフロCMS — 戻し手順書（Runbook / Rollback）

| 項目 | 値 |
|---|---|
| 管理担当 | platform-engineer |
| 基準コミット | `origin/main` 88ae9d1（2026-12-10。初版 2093672 に段階 5〜8 を追記） |
| 手順の正 | [`docs/operations/RUNBOOK_FIREBASE.md`](../operations/RUNBOOK_FIREBASE.md)（作業ごとの詳細・本番の記録）・CMS の公開は [`docs/operations/RUNBOOK_CMS.md`](../operations/RUNBOOK_CMS.md)。この資料は**全体の判断表**で、手順の全文は写さない |

> 本番の操作（デプロイ・Console・gcloud）はユーザーの了承の後に行う（RUNBOOK §6 の見出し）。プロジェクト ID は `<ID>` と書く（正は `scripts/firebase-projects.mjs`）。
> 「未検証」と書いた手順は、本番でもエミュレータでも試した記録が見つからないもの。

---

## 1. デプロイの単位と順番

| 単位 | コマンド | 戻せるか |
|---|---|---|
| Firestore Rules | `npm run deploy:firebase -- --project <ID> --only firestore:rules` | 戻せる（ただし「床」より前へは戻さない。§2.2） |
| Firestore Indexes | `--only firestore:indexes` | 戻せる（§2.3） |
| Functions | `--only functions` | 前のコミットから出し直す（§2.4） |
| Hosting（live） | `npm run build:live` → `--only hosting` | Console の履歴から戻せる（§2.1） |
| Storage Rules | `--only storage`（送る前に `test-storage.mjs`） | 戻せる。ただし初回リリースなので「前の版」は無い（§2.7） |
| demo（GitHub Pages） | `main` へ push で自動 | 戻すコミットを push（§2.5） |

- デプロイ対象はこの 5 つだけ（2026-12-09 に `storage` を追加）[FACT:code scripts/firebase-projects.mjs:11]。`functions` と `hosting` を 1 回で出すのは拒否される [FACT:code scripts/deploy-firebase.mjs:60]
- **出す順は Rules → Functions → Hosting、戻す順は Hosting → Rules**（新しい画面が新しい Rules を前提にするため）。正は RUNBOOK §6 の 3 番

## Rollback

### 2.0 まず止める（戻すより速い手段）

障害時は**復旧を原因分析より先にする**。速い順:

| # | 手段 | 効き目 | 所要 | 正の手順 |
|---|---|---|---|---|
| 1 | AI のモードを off（`functions/.env.<ID>` の `AI_REQUIREMENTS_MODE`・`AI_SITEMAP_MODE`・`AI_DESIGN_MODE`・`AI_DIAGNOSIS_MODE`・`PRESENT_AI_MODE`）→ `--only functions` | 新しい AI 呼び出しが止まる。キューに残ったタスクも開始時に off を見て終わる [FACT:code functions/src/ai/task.ts:111] | 数分 | RUNBOOK §9.6・§11.3 |
| 2 | Cloud Tasks のキューを一時停止（`gcloud tasks queues pause`） | worker が呼ばれなくなる | 秒 | RUNBOOK §9.6 |
| 3 | Anthropic / Stitch のキーを失効 | AI の呼び出しがすべて失敗し、費用が止まる | 秒 | RUNBOOK §9.3・§11.3 |
| 4 | 削除ジョブの一時停止（`gcloud scheduler jobs pause`） | 期限削除が止まる | 秒 | RUNBOOK §6.4 |
| 5 | CMS の反映を止める: `cmsTick` の Scheduler を pause（予約公開・再送が止まる） | 新しい配信が止まる（画面からの公開は job が積まれたまま）[FACT:code functions/src/cms/callables.ts:491] | 秒 | RUNBOOK_CMS の「反映を止めたい」 |
| 6 | 公開先を DryRun へ: 環境変数 `CMS_PUBLISH_MODE` を aws 以外にして functions を出し直す、または admin が `setPublishTarget` で dryrun | AWS へ書かなくなる。公開サイトは最後の内容のまま [FACT:code functions/src/cms/publish/index.ts:40] | 数分 | RUNBOOK_CMS §2 |
| 7 | 関数の削除（`firebase functions:delete`） | 最後の手段 | 数分 | RUNBOOK §9.6 |

- AI のモードは **Console や `gcloud run services update` で変えない**。法務・削除の配線の関門はデプロイスクリプトでしか走らない（RUNBOOK §6.3）
- 未設定・不明な値は off として扱われる（fail-closed）[FACT:code functions/src/ai/flags.ts:68] [FACT:code functions/src/present/flags.ts:29]

### 2.1 Hosting（live）

1. Firebase Console → Hosting → リリース履歴 → 戻したい版の「ロールバック」（RUNBOOK §6.5 に実施の記録がある）
2. 戻した後、`/` が 200・ログイン画面が出る・応答ヘッダ（X-Frame-Options 等）を確認（RUNBOOK §6 の 4 番）
- **戻し先の下限**: 要件定義書の v2 の提案が保存された後は、v2 を描けない古い画面へ戻さない（RUNBOOK §9.7）
- コマンドで戻す方法（`firebase hosting:rollback` 等）はスクリプトに無い。使う場合は事前に確認が要る [INFERENCE] 未検証 [OPEN Q-105]

### 2.2 Firestore Rules

1. 戻したいコミットの `firestore.rules` がある作業ツリー（`git worktree add`）で `npm run deploy:firebase -- --project <ID> --only firestore:rules`。スクリプトが `rules:check` と `test:rules`（失敗 0）を通してから送る [FACT:code scripts/deploy-firebase.mjs:573] [FACT:code scripts/deploy-firebase.mjs:579]
2. または Console の Rules の履歴から前の版を公開する [INFERENCE] 未検証（テストの関門を通らない）
- **床（これより前へ戻さない ruleset）がある**。新しいデータの形（例: `sitemap`・`design` を持つ案件）ができた後に古い Rules へ戻すと、既存の案件の編集・アーカイブが落ちる。床のリリース ID は `docs/TODO.md` と RUNBOOK §6.2・§6.3 に段階ごとに記録されている。今の最新の床は、最後の Rules のデプロイの記録で確かめる [INFERENCE]
- Hosting を先に戻してから Rules を戻す（逆にすると、新しい画面が古い Rules に拒否される）

### 2.3 Firestore Indexes

1. 戻したいコミットの `firestore.indexes.json` で `--only firestore:indexes`
- ファイルから消したインデックスが本番から自動で消えるかは確認していない [INFERENCE] 未検証。残っていても読み取りは壊れないが、コストが残る
- インデックスを消すと、それを使うクエリ（例: 期限削除の `aiDrafts.generatedAt`、営業プレゼンの `presentRuns` の by + createdAt）が失敗する。関数を戻してから消す [INFERENCE]

### 2.4 Functions

1. 戻したいコミットの作業ツリーで `npm --prefix functions ci` → `npm run deploy:firebase -- --project <ID> --only functions`。スクリプトがビルド・`test:functions`・`knowledge:check` を通す [FACT:code scripts/deploy-firebase.mjs:583]
2. **戻したコミットに無い関数は消えない** [INFERENCE] 未検証。不要なら `firebase functions:delete <名前> --project <ID>` で消す（RUNBOOK §6.2・§6.3 の戻し方）
3. 新しく作った worker の invoker（`roles/run.invoker`）は手で付けたもの。戻すときは `remove-iam-policy-binding`（RUNBOOK §6.2）
4. 削除ジョブ（Scheduler）が残っていないか `gcloud scheduler jobs list` で確かめる（RUNBOOK §6.4）
- `functions/.env.<ID>` のフラグもコミットと一緒に戻る。**AI を on にしたまま戻さない**よう、戻す前に off を確認する [INFERENCE]

### 2.5 demo（GitHub Pages）

- `main` への push で `npm run build` → GitHub Pages に自動公開される [FACT:code .github/workflows/pages.yml:5] [FACT:code .github/workflows/pages.yml:28]
- 戻し方: 問題のコミットを `git revert` して `main` へ push（workflow が再公開）。または Actions 画面で前の成功した実行を再実行 [INFERENCE] 未検証
- demo はバックエンドを持たない（localStorage だけ）。戻してもお客様のデータには影響しない [FACT:code src/services/storage.ts:8]

### 2.7 Storage Rules

- 2026-12-09 が初回リリースで、前の ruleset は無い。「戻す」は**全拒否の Rules を出す**（CMS の画像のアップロード・表示が止まる）（CHANGELOG 2026-12-09 の戻し方）[INFERENCE] 未検証
- 送る前に `test-storage.mjs`（1 件以上・失敗 0）を通す [FACT:code scripts/deploy-firebase.mjs:566]

### 2.8 CMS の公開（DryRun / AWS）

- 本番は DryRun（`CMS_PUBLISH_MODE` 未設定。CHANGELOG 2026-12-09 の記録）。DryRun は Storage の `cms-dryrun/` に記録するだけで外へは出さない [FACT:code functions/src/cms/publish/dryrun.ts:26]
- AWS を有効にした後に誤った内容を公開した場合: ① 画面で公開を取り消す（S3 から `DeleteObject`）[FACT:code functions/src/cms/publish/aws.ts:149] または前の版を復元して公開し直す ② CloudFront のキャッシュは無効化（1 回のパスは上限あり）[FACT:code functions/src/cms/publish/aws.ts:153] ③ S3 のバージョン管理で前の版へ戻す（設計メモ DATA の手順。バージョン管理は有効・旧版 30 日で失効＝**決定 2026-12-10（ユーザー）: 有効にする。旧版は 30 日で失効**（`AWS_PUBLISH_INFRA_PLAN.md` §2.2。ブランチ docs/aws-publish-infra）。AWS は未構築のため実物は未確認）
- **削除を頼まれた場合**（人物写真など。食い違い一覧 #16。AWS 未構築のため手順は設計段階）: ① 画面で公開を取り消す（未使用の画像も公開先から消える＝FR-013-52。未実装の間は画像を手で消す）② S3 の**古い版も消す**（バージョン管理で 30 日残るため。`AfroBreakGlass` などバケットの版を消せる権限で、対象のキーの版だけ）③ 見える URL（`/{スラッグ}/`）と保管のキーの両方を無効化する ④ 何をいつ消したかを記録する。操作の記録（CloudTrail）は 90 日消せない（privacy-review §3）
- 古い内容での上書きは、S3 のメタデータ `cms-publish-seq` を比べて止める [FACT:code functions/src/cms/publish/aws.ts:120]
- Functions を古いコミットへ戻しても、公開済みのページは S3 に残る（関数の戻しとサイトの戻しは別）[INFERENCE]
- 2026-12-09 の段階 5〜8 の本番反映の戻し方（Hosting の前版・Rules の前 ruleset・Functions の前リビジョン）は CHANGELOG と RUNBOOK §12.1 に記録がある。本書へは写さない

### 2.6 戻せないもの（Irreversible）

| もの | 理由 | 備えと対処 |
|---|---|---|
| Firestore に書かれたデータ（案件・承認の記録・版・相談など） | デプロイを戻してもデータは戻らない。**PITR は無効・バックアップのスケジュールは 0 件**（12-11 に「毎日・30 日保存」と決定。有効化までは 0 件のまま [OPEN Q-104 は解消・作業は TODO]）（2026-11-30 時点の記録。`docs/TODO.md` 150 行目） | 消さずに前へ直す（forward fix）。作られた文書・承認の記録は消さない（RUNBOOK §6.2・§6.3）[OPEN Q-104] |
| AI 下書きの期限削除で消えた `generated` | 削除後は戻せない（同上） | 日数を変える前にユーザー確認 [FACT:code functions/src/ai/purge.ts:3] |
| 営業プレゼンのデータ | TTL（`expireAt`）で自動削除 [FACT:code functions/src/ai/shared/presentContract.ts:115] | 月の集計（`presentUsage`）だけ残る |
| AI・外部への送信 | Anthropic・Stitch へ送った内容は取り消せない。費用も発生済み | 送る前の関門（モード・法務の記録・上限）で止める |
| Auth のアカウント作成・削除 | 招待で作ったアカウント、取り消しで消したアカウントは戻らない [FACT:code functions/src/index.ts:170] [FACT:code functions/src/index.ts:235] | 招待をやり直す |
| メールの送信（パスワード設定） | 送ったメールは取り消せない | — |
| Secret の失効 | 失効した鍵は戻せない | 新しい版を作り直す（RUNBOOK §9.2） |
| 公開サイトに出した内容（AWS） | 閲覧者・検索エンジン・CDN の外のキャッシュに残る。消しても「出した事実」は戻らない | 公開前のお客様の承認・予約時の再確認で止める。記録は `cmsEvents`（追記のみ）[FACT:code firestore.rules:595] |
| CMS の公開の記録（`cmsEvents`）・納品検収の記録 | 誰も変更・削除できない（Rules） | 誤りは新しい記録で上書きの意図を残す |
| 画像の原本（アップロード後） | `finalizeCmsAsset` が処理後に原本を消す（`storage.rules` の注記）[FACT:code storage.rules:18] | 元のファイルはお客様の手元に残す運用 [INFERENCE] |

---

## 3. 確認されていない手順

| 手順 | 状態 |
|---|---|
| Hosting を Console から戻す | RUNBOOK §6.5 に手順の記載あり。実施の記録は見つからない [INFERENCE] 未検証 |
| Rules を床の ruleset へ戻す | 手順の記載のみ [INFERENCE] 未検証 |
| Functions を前のコミットから出し直す | 2026-11-30 に「やり直し」の形の実施記録あり（RUNBOOK §6.4）。純粋な戻しの記録は無い [INFERENCE] |
| Indexes の戻し・demo の戻し | 未検証 |
| Storage Rules を全拒否にする・CMS の公開を AWS から戻す | 未検証（AWS は未設定） |

---

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-104 | IMPORTANT | Firestore の PITR・定期バックアップを有効にするか（継続費用が出る） | **決定 2026-12-11（ユーザー・食い違い一覧 #10）: Firestore を毎日決まった時刻にバックアップし、1 か月（30 日）保存する（12-11 に 2 週間から変更）**（Firestore のスケジュールバックアップ・日次。戻せるのは最大 1 日前まで＝RPO 24 時間）。本番での有効化は未実施（`docs/TODO.md`）。A: 外部のお客様の本番データが入る前に有効化（推奨）／ B: 当面なし（データの誤削除は戻せない） | `docs/TODO.md` 150 行目 |
| Q-105 | NON-BLOCKING | 戻し手順を一度リハーサルするか（Hosting・Rules・Functions） | A: 引き渡し前にエミュレータ＋本番の Hosting で 1 回（推奨）／ B: 手順書のまま | §3 |

## 変更履歴

| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 販売・引き継ぎ用の正式資料 | | |
| 2026-12-10 | 0.2.0 | §1・§2.0・§2.6・§2.7・§2.8・§3（Storage・CMS の公開） | 段階 5〜8 の本番反映に追従 | | |
| 2026-12-10 | 0.2.1 | 未決定事項 Q-589 | AWS は「お客様の AWS」から「AFRO の単一アカウント」へ（ユーザー決定 D-1） | | |
| 2026-12-10 | 0.2.2 | §2.8・未決定事項（Q-589 を削除） | Q-589 決定: バージョン管理を有効・旧版 30 日（ユーザー決定） | | |
| 2026-12-10 | 0.2.3 | §2.8（削除を頼まれた場合） | 食い違い一覧 #16 | | |
