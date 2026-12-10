# Plan Review: live の段階 5・7・8（制作の完了／品質管理・納品検収／運用 CMS と AWS 公開／改善 AI 診断）

- 日付: 2026-12-09 ／ レビュー: lead-architect（作者ではない。作者は requirements-architect・data-backend-architect・ai-engineer）
- 対象: `feat/live-stages-5-8` @ 63b00a9 の `docs/design/LIVE_STAGES_5_8_REQUIREMENTS.md`（REQ）・`LIVE_STAGES_5_8_DATA.md`（DATA）・`LIVE_DIAGNOSIS_AI.md`（DIAG）。同時に出た `docs/reviews/2026-12-09-stages58-threat-model.md`（ST。security-engineer）を統合した
- 規模: **XL**（認証・認可・外部への書き込み・個人情報（AI 送信）・課金（AI 原価）・Rules）。Plan Review 必須・security-engineer 同席（ST がそれに当たる）・別系統モデルレビュー必須
- 並行中の作業: phase0（`pu/stages58-p0/*`。`src/features/{quality,cms,insights}/**` と `src/features/portal/{PortalQuality,PublishApprovals,PortalReports}*` の View 分割）。[FACT] `git diff --stat feat/live-stages-5-8...pu/stages58-p0/p0-quality` は上記と `tests/unit/p0Quality.test.mjs` だけ

## 1. 判定

**APPROVED WITH CONDITIONS**（作り直し不要。条件は §5）。

- Wave 0 は**今すぐ着手してよい**（phase0 と Write Scope が重ならない。§3）
- Wave 1 の U-B は ST-01・ST-02 の反映（本書 §2 で裁定済み・DATA への追記は U-DOC）後、U-C は ST-16 の解消（U-AI が DIAG を直す）後
- Wave 2（画面）は phase0 の統合が `feat/live-stages-5-8` に入ってから

## 2. F-1〜F-10 の判定

| # | 判定 | 理由（1 行） |
|---|---|---|
| F-1 callable のみ・Rules は読み取り | **APPROVE** | projects の update は約 850/1000 式（DATA §0 `firestore.rules:467-470`）で分岐を足す余地が無い。設計の型（sitemap/design）と同じ。計測ゲートは §4 |
| F-2 品質マスターをコードに | **APPROVE** | 変更が PR レビューを通る・読み取り 0・Rules 不要。旧版を消さない条件つき |
| F-3 版の固定は最初の書き込み | **APPROVE** | 依頼前のアフロ側チェックの ID が宙に浮かない。マスター未登録（NC-3 待ち）は `checklist-missing` で拒否 |
| F-4 本文は Tiptap JSON・HTML は描画時に生成 | **APPROVE（修正）** | 依存なしで XSS を構造上止める。追加: 画像は `assetId` だけ（外部 `src` 拒否＝ST-09）、リンクは `new URL()` で http/https のみ・正規化 href を属性エスケープ（ST-10）、restore・deliver で現行スキーマを再検査（ST-13）。**live の表示も `renderCmsHtml` を使い、demo の `sanitize.ts`（DOMParser）に頼らない** |
| F-5 CMS の承認は `approvals` と別 | **APPROVE（修正）** | 名前を **`projects/{pid}/cmsEvents/{eventId}`（追記のみ）** にし、承認系に加えて publish・schedule・cancelSchedule・unpublish・scheduledPublish（actor=system＋予約者 uid）・scheduledCancelled・restore・delete を 1 件ずつ `create()`。`publishSeq`・`draftHash` を持つ。Rules は読み取り `canRead(pid)`・書き込み/削除は全員 false、削除の対象にしない（ST-01 BLOCKER をこれで閉じる） |
| F-6 outbox＋その場で 1 回＋見回り | **MODIFY** | outbox を正とするのは採用。ただし「その場で 1 回」を**ユーザー向け callable が publisher SA で行うのをやめる**（ST-05）。callable は TX で job を積み、TX 後に Cloud Tasks の配信関数 `deliverCmsPublishTask`（publisher SA・maxAttempts 1・maxConcurrent 5）へ enqueue。enqueue 失敗は WARN のみ（`cmsTick` が拾う）。publisher SA で動くのは `deliverCmsPublishTask`・`cmsTick`・`runCmsTickNow` の 3 本だけ。キュー 1 本の費用はほぼ 0（月 ≦ 数百タスク）だが**新しい常設リソース**なので NC-S2 と一緒にユーザーへ確認 |
| F-7 Scheduler 1 本（`cmsTick`）・期限一覧は計算 | **APPROVE** | DIAG §0.1「Scheduler は一覧を作るだけ」は**本判定で廃止**（期限一覧は要約から計算。Scheduler は `cmsTick` の 1 本だけ追加＝計 2 本）。2 本目の設置はユーザー確認（NC-S2） |
| F-8 Scheduler 停止時の備え 3 つ | **APPROVE（修正）** | ② の「案件の CMS 書き込みのたびに期限切れ予約を拾う」は**ユーザー操作の TX に入れない**（TX 後・その案件だけ・limit 10）。各予約の公開・配信の TX で archived・段階・公開先 mode を読み直す（ST-06）。`runCmsTickNow` の全件再配信は 1 時間に 1 回（ST-18） |
| F-9 `SitePublisher` Port＋DryRun 既定＋Aws | **APPROVE** | AWS アカウント・ドメイン未確定でも段階 7 を出せる。総スイッチ `CMS_PUBLISH_MODE` は本番も既定 dryrun |
| F-10 SA の ID トークン → `AssumeRoleWithWebIdentity` | **APPROVE（修正）** | 長期鍵ゼロ。**audience は保存しない。毎回サーバーが `afro-cms-4a6ff/publish/{pid}` を組み立てる**（`publishTargets.aws.audience` を廃止＝ST-02 BLOCKER）。信頼ポリシーは `aud`(azp)・`sub`・`oaud` を StringEquals（ST-24）。IAM の Resource は CMS が書くパスだけ（空 prefix 禁止・ST-04） |

追加の裁定:

| # | 内容 |
|---|---|
| R-1 | ST-16（DIAG と DATA の食い違い）は **DATA を正**: `diagnoses`＝社内、`reports`＝allowlist の写し、callable/worker は `functions/src/diagnosis/`、AI の純粋部は `functions/src/ai/diagnosis*.ts`。DIAG は U-AI が合わせる |
| R-2 | 診断の項目表（catalog）は **functions 側だけ**に置く（`functions/src/ai/diagnosisCatalog.ts`）。画面は保存された結果（版・ラベルを含む写し）から描く。共有しない＝gen-ai-shared の対象を増やさない |
| R-3 | 共有の純関数（段階の導出・CMS 文書・品質の登録簿と hash・期限一覧）は `src/shared/{stage58,cms,quality,diagnosis}/`。functions への写しは **`functions/src/shared/**`（新しい出力先）**。`scripts/gen-ai-shared.mjs` が `--check` も含めて扱う |
| R-4 | レイアウトの型は admin だけの callable で受け取る（≦200KB・UTF-8）。登録時に ST-03 の検査、置き換えは 1 回の走査（ST-12・ST-03）。Storage への書き込み経路は作らない |
| R-5 | storage.rules は ST-07 の条件（active・email 一致・email_verified）で Firestore 参照 2 のまま。**3 つ目禁止**。クライアントは `getDownloadURL` を使わない |
| R-6 | `functions/src/index.ts` の export は W0（U-0S）で**空の barrel** `functions/src/{build,quality,cms,diagnosis}/index.ts` を先に作って結線する（W1 の各単位は自分の barrel だけを書く＝index.ts を取り合わない。呼び出し元 0 件を防ぐ） |

## 3. 単位（/parallel-dev。Write Scope は互いに・phase0 とも重ならない）

**testCmd 共通の頭**: `node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test`（以下 `UT`）。単位の testCmd はエミュレータを使わない。エミュレータの suite（`tests/rules/stg58-*`・`tests/storage/stg58-*`・`tests/functions/stg58-*`）は各単位が**書き**、INT が直列で**回す**（ポートの衝突を避ける）。純粋部は firebase-admin を import しないファイルに分けて単体テストで検証する（既存 `tests/unit/aiPurge.test.mjs` の型）。

### Wave 0（今すぐ・5 並列。phase0 と並行可）

| id | agentType | writeScope | testScope | testCmd | ACs | risk |
|---|---|---|---|---|---|---|
| U-0R | database-engineer | `firestore.rules`・`storage.rules`(新)・`firebase.json`（storage 節・storage エミュレータ 9199）・`firestore.indexes.json`（DATA §10＋cmsEvents）・`tests/rules/fixtures.mjs`(末尾追加)・`tests/rules/stg58-*.test.mjs`・`tests/storage/**`(新)・`scripts/test-storage.mjs`(新)・`tests/unit/stg58Rules*.test.mjs` | 同左の tests | `UT "tests/unit/stg58Rules*.test.mjs"`（静的: 新 match の write false・hasOnly のキー）／emu(INT): `node scripts/test-rules.mjs tests/rules/stg58-stage0.test.mjs tests/rules/adminRights.test.mjs`・`node scripts/test-storage.mjs` | Q01・Q06・Q07・Q08・Q11・Q16 のクライアント書き込み拒否、O01（読み取り）、O03（直接書き込み拒否）、X03（Rules 部）、ST-01（cmsEvents 削除不可）、ST-07、§4 の G-1〜G-3 | security auth db migration shared-component |
| U-0S | backend-engineer | `src/live/model.ts`・`src/types/stg58.ts`(新)・`src/shared/stage58/**`・`src/shared/cms/**`（スキーマ・`renderCmsHtml`・slug・予約語・layout 1 回置換）・`src/shared/quality/**`（空の登録簿・`checksHash`）・`src/shared/diagnosis/due.ts`・`scripts/gen-ai-shared.mjs`・`functions/src/shared/**`(生成)・`functions/src/index.ts`・`functions/src/{build,quality,cms,diagnosis}/index.ts`(空 barrel)・`src/live/firebase.ts`（Storage を lazy export）・`scripts/test-functions.mjs`（ファイル指定の引数。test-rules と同じ形）・`tests/unit/stg58Shared*.test.mjs` | 同左 | `UT "tests/unit/stg58Shared*.test.mjs"` ＋ 既存回帰 `UT "tests/unit/live*.test.mjs"` | Q03・Q10・Q17（段階の導出）、X01（kind）、I02（段階）、I03（期限計算）、O13（描画のエスケープ）、O15（slug）、Q14（登録簿の照合）、ST-03・ST-10・ST-14 | shared-component db security ui |
| U-P | backend-engineer | `functions/src/cms/publish/**`（port・dryRun・aws・awsAuth（メタデータ ID トークン・audience を pid から組立）・keys（予約語・正規化・Invalidation ≦5 パス））・`functions/package.json`・`functions/package-lock.json`・`tests/unit/stg58Publish*.test.mjs` | 同左（SDK クライアントは注入して mock） | `UT "tests/unit/stg58Publish*.test.mjs"` | O17（Adapter 部: dryrun の記録・aws の put/remove/invalidate・skip-older・CallerReference 冪等）、ST-02・ST-04（キー）・ST-22・ST-23・ST-24（セッション値） | security token secrets |
| U-AI | ai-engineer | `functions/src/ai/diagnosis{Catalog,Schema,Payload,Postprocess,Score}.ts`・`functions/src/ai/generateDiagnosis.ts`・`functions/src/ai/prompts/PRM-DIAG-001.ts`・`functions/src/ai/site/extract.ts`（欄の追加のみ）・`functions/src/ai/site/checks.ts`（追加のみ）・`docs/design/LIVE_DIAGNOSIS_AI.md`（R-1・R-2・F-7 に合わせる）・`tests/unit/stg58Aidiag*.test.mjs` | 同左 ＋ 既存 site の回帰（INT: `tests/functions/ai-site.test.mjs`） | `UT "tests/unit/stg58Aidiag*.test.mjs"` | I05（送信内容の固定テスト）、I06（取得失敗の分類＝AI を呼ばない）、I07（点数はサーバー計算）、I08（数字を作らない）、ST-16・ST-17（所見は文字ノード前提の出力） | pii security shared-component performance |
| U-DOC | data-backend-architect（パイプライン外の単独作業） | `docs/design/LIVE_STAGES_5_8_DATA.md` のみ | — | なし（security-engineer が差分だけ再確認） | 本書 §2 の裁定と ST-01〜ST-15 を DATA へ反映（C-1・C-2） | security |

### Wave 1（W0 統合後・3 並列）

| id | agentType | writeScope | testScope | testCmd | ACs | risk |
|---|---|---|---|---|---|---|
| U-A | backend-engineer | `functions/src/build/**`・`functions/src/quality/**`・`src/live/build.ts`・`src/live/quality.ts`・`tests/functions/stg58-build-*.test.mjs`・`tests/functions/stg58-quality-*.test.mjs`・`tests/unit/stg58Build*.test.mjs`・`tests/unit/stg58Quality*.test.mjs` | 同左 | `UT "tests/unit/stg58Build*.test.mjs" "tests/unit/stg58Quality*.test.mjs"`／emu(INT): `node scripts/test-functions.mjs tests/functions/stg58-build-*.test.mjs tests/functions/stg58-quality-*.test.mjs` | Q01〜Q04・Q06〜Q14・Q16（callable 側）・X03（build/quality）・ST-14・ST-15（prevHash・書き換え 0 件の Grep テスト） | security auth db |
| U-B | backend-engineer | `functions/src/cms/*.ts`（直下のみ。`publish/` は含まない: index・save・transition・assets・tick・deliverTask・target・layout・retry・render）・`src/live/cms.ts`・`tests/functions/stg58-cms-*.test.mjs`・`tests/unit/stg58Cms*.test.mjs` | 同左 | `UT "tests/unit/stg58Cms*.test.mjs"`／emu(INT): `node scripts/test-functions.mjs tests/functions/stg58-cms-*.test.mjs` | O01〜O16（callable 側）・O17（outbox→deliver→Port の配線。呼び出し元 Grep）・O08/O09（cmsTick）・ST-01・ST-03（登録時検査）・ST-06・ST-08・ST-09・ST-11・ST-12・ST-13・ST-18・F-6 修正 | security auth db webhook token performance |
| U-C | backend-engineer | `functions/src/diagnosis/**`・`functions/src/ai/{quota,limits,flags,purge,index}.ts`・`functions/src/ai/pricing.json`・`scripts/deploy-firebase.mjs`・`src/live/diagnosis.ts`・`tests/functions/stg58-improve-*.test.mjs`・`tests/unit/stg58Improve*.test.mjs`・`tests/unit/deployDiagnosisGuard.test.mjs` | 同左 ＋ 回帰 `tests/unit/aiPurge.test.mjs` | `UT "tests/unit/stg58Improve*.test.mjs" "tests/unit/deployDiagnosisGuard.test.mjs" "tests/unit/aiPurge.test.mjs"`／emu(INT): `node scripts/test-functions.mjs tests/functions/stg58-improve-*.test.mjs` | I01〜I04・I06・I09（掲載と記録のみ・メールなし。**開発者の「お客様に公開」ボタンを通らないとポータルに出ない**）・NC-D1（基本チェックだけの診断の保存で improvement へ）・I10・I11・ST-17（shareDiagnosis 既定）・ST-20・UK-1（siteKeys 衝突を調べ、衝突なら止めて lead へ） | billing pii security auth secrets db |

### Wave 2（phase0 統合＋W1 統合の後・3 並列）

phase0 が作る View のファイル名をそのまま使う（View の props を足すのはよい。demo の container は変えない＝AC-X02）。

| id | agentType | writeScope | testScope | testCmd | ACs | risk |
|---|---|---|---|---|---|---|
| W2-Q | frontend-engineer | `src/live/LiveApp.tsx`（**全ルートを登録**。W2-C/I の画面は下記の固定名を lazy 参照）・`src/live/liveNav.ts`・`src/live/pages/LiveProjectDetailPage.tsx`（制作の完了の区画）・`src/live/pages/LiveBuild*.tsx`・`LiveQuality*.tsx`・`LivePortalQuality*.tsx`・`src/features/quality/*View.tsx`・`src/features/portal/PortalQualityView.tsx`・`src/features/portal/portalSteps.ts`・`tests/unit/stg58UiQuality*.test.mjs` | 同左 ＋ `tests/unit/p0Quality.test.mjs` | `UT "tests/unit/stg58UiQuality*.test.mjs" "tests/unit/p0Quality.test.mjs"` | Q02・Q05・Q07（画面）・Q09（押せない・読み直し）・Q11（鍵）・Q15・X02（quality） | ui |
| W2-C | frontend-engineer | `src/features/cms/*View*.tsx`・`src/features/portal/PublishApprovals*View*.tsx`・`src/live/pages/LiveCms*.tsx`・`src/live/pages/LivePublishApprovals*.tsx`・`tests/unit/stg58UiCms*.test.mjs` | 同左 ＋ `tests/unit/p0CmsViews.test.mjs` | `UT "tests/unit/stg58UiCms*.test.mjs" "tests/unit/p0CmsViews.test.mjs"` | O02（画面）・O04・O05・O06（「内容が変わりました」）・O10・O11・O12（競合の文言）・O13（表示は `renderCmsHtml`）・O14・X02（cms）・R-5（`getDownloadURL` 不使用） | ui security |
| W2-I | frontend-engineer | `src/features/insights/*View*.tsx`・`src/features/portal/PortalReports*View*.tsx`・`src/live/pages/LiveInsights*.tsx`・`src/live/pages/LivePortalReports*.tsx`・`tests/unit/stg58UiInsights*.test.mjs` | 同左 ＋ `tests/unit/p0Insights.test.mjs` | `UT "tests/unit/stg58UiInsights*.test.mjs" "tests/unit/p0Insights.test.mjs"` | I01（画面）・I07（参考値・「デモデータ」ピルを出さない）・I08（未接続）・I09（画面。「お客様に公開」ボタン）・I10（画面）・「AI の所見は準備中」表示・X02（insights）・ST-17（文字ノード） | ui |

### INT（親・直列）

- writeScope: `functions/.env.afro-cms-4a6ff`（`CMS_PUBLISH_MODE=dryrun`・`AI_DIAGNOSIS_MODE=off`）・`tests/unit/liveNoDemoStore.test.mjs`・`docs/operations/RUNBOOK_FIREBASE.md`・`docs/CHANGELOG.md`・`docs/TODO.md`
- 回すもの: `node scripts/gen-ai-shared.mjs --check` → `npm run test:unit` → `node scripts/test-rules.mjs` → `node scripts/test-storage.mjs` → `node scripts/test-functions.mjs` → 型チェック → `node scripts/ai-verify.mjs`（件数・skip を記録）
- 新しい出口の呼び出し元 Grep（file:line）: barrel 4 本の export・`deliverCmsPublishTask`・`cmsTick`・`SitePublisher` の 2 Adapter・purge 対象 `'diagnosis'`・deploy の関門
- 段階の終わりに 1 回だけレビュー: code-reviewer ＋ security-engineer（ST §4 T-01〜T-25 の 1:1）＋ qa-engineer、別系統モデルレビュー（XL 必須。顧客コードを外部モデルへ送る可否は既存の取り決めに従い、未確認ならユーザーへ）→ REVIEW_FINDINGS に統合 → 修正 1 回

## 4. Rules 予算のリスクとゲート

| # | ゲート | 合格線 | 落ちたら |
|---|---|---|---|
| G-1 | `validProject` に 3 キー追加の前後で TEST-09 の k（`adminRights.test.mjs` の pad 方式） | k が 1 つも減らない | U-0R を止めて lead へ。代案は「projects の update で新キーを `diff().affectedKeys()` に含めない」型への置き換え（lead が裁定） |
| G-2 | 代理承認の get/getAfter 回数（`docs/TODO.md:30`。推定 約 9/20） | 余り ≧ 4 | 同上。計測値を TODO から消して記録へ |
| G-3 | storage.rules の Firestore 参照 | 2 ちょうど。上限の現行値を公式で確認（UK-2） | 上限が 1 なら upload の役割判定を `finalizeCmsAsset` に移し、Rules は accounts の 1 参照だけにする |

リスク評価: [INFERENCE] 新しい書き込み経路が Rules を通らない（F-1）ので、増えるのは `hasOnly` の要素と `is map` 3 つ（約 +6〜9 式）だけ。約 850/1000 に対して収まる見込みだが**未計測**。計測を U-0R の完了条件にする。

## 5. 実装の条件（APPROVED WITH CONDITIONS の中身）

| # | 条件 | いつまで |
|---|---|---|
| C-1 | ST の C-1〜C-9 をそのまま採用（本書 §2 の裁定で中身を確定済み） | ST の表のとおり |
| C-2 | U-DOC の DATA 差分を security-engineer が差分だけ再確認（BLOCKER 2 件が閉じたこと） | U-B 着手前 |
| C-3 | U-AI の DIAG 修正（R-1・R-2・F-7）で ST-16 を閉じる | U-C 着手前 |
| C-4 | 各単位の完了条件に「呼び出し元 Grep（file:line）」と「件数つきテスト結果」 | 各単位 |
| C-5 | W1 の各単位は U-0S の共用関数の**署名を変えない**（変えるなら W0 へ戻す） | W1 |
| C-6 | Index は U-0R が DATA §10＋`cmsEvents` で持つ。W1 で新しい複合クエリが要るなら INT で追加し、本番で `limit(1)` を読んで確かめる | INT |

## 6. 新規依存（NC-A4）: AWS SDK v3 — **承認**（CLAUDE.md 1.10）

- 対象: `@aws-sdk/client-s3`・`@aws-sdk/client-cloudfront`・`@aws-sdk/client-sts` の 3 つだけ（`functions/` のみ。`credential-providers` 等は足さない）
- 理由: 署名（SigV4）の自作は誤りが認可の穴に直結し保守も重い。公式・Apache-2.0・モジュール分割で必要な 3 クライアントだけ入る。代替（SigV4 自作）は却下
- 条件: ① 版を固定（既存の `functions/package.json` と同じく完全一致）し lock をコミット ② **AwsPublisher の中で `await import()`**（他の関数のコールドスタートに乗せない。`functions/src/index.ts` から静的に辿れないことをテストで固定）③ `npm audit` の high 以上 0 ④ `docs/apps/afro-cms/DECISIONS.md` に ADR、DEPENDENCY_REVIEW の 10 項目を U-P の報告に添付 ⑤ AWS の長期アクセスキー・IAM ユーザーを作らない（F-10）
- 継続費用: SDK 自体は 0

## 7. ユーザー決定（2026-12-09・coordinator 経由）と、今すぐ始めてよいもの

ユーザー決定（再確認しない）: **AWS アカウントはまだ無い → 当面 DryRun だけ** ／ **Storage 有効化（NC-S1）OK** ／ **Scheduler 2 本目（NC-S2）OK** ／ **AWS SDK v3 の 3 パッケージ OK**（§6 と一致） ／ **NC-D1: 基本チェックだけの診断で改善へ進めてよい** ／ **NC-D2・OQ-D7: 開発者の「お客様に公開」ボタン必須**（`shareDiagnosis`。U-C・W2-I の AC に入れた） ／ **AI 評価の上限 $10 OK**。

| 始めてよい | 理由 |
|---|---|
| W0 全部（U-DOC を含む）・その後 W1・W2 | AWS は DryRun（F-9）、AI は `AI_DIAGNOSIS_MODE=off`、品質のマスター未登録は `checklist-missing` |
| U-P の AwsPublisher | 依存は承認済み。実 AWS へは繋がない（mock テストのみ）。本番の総スイッチ `CMS_PUBLISH_MODE=dryrun` |
| 診断の評価（prototype-engineer） | 上限 $10 承認済み。架空・公開サイトだけ（DIAG §10） |
| NC-D3・UK-4・ST-06 の予約者無効時 | 推奨の既定（cycle 0 を許す・予約公開はお知らせだけ・予約者が無効でも公開し記録に予約者を残す）。SAFE ASSUMPTION |

## 8. リリースの順（各段のデプロイはユーザーの GO 後）

1. **R0** Rules（＋Hosting の段階の表。見た目は不変）— 専用コミット。Rollback は直前の ruleset
2. **R1** Functions（build・quality）＋Hosting — 制作の完了（段階 4 の末尾）はすぐ使える。品質の依頼は NC-3 まで `checklist-missing`
3. **R2** Storage 有効化（承認済み）→ storage.rules → Index READY → Functions（CMS・`cmsTick`・`deliverCmsPublishTask`。dryrun）→ **Scheduler 2 件（＋Tasks キュー）を `gcloud` で確認**（Release GO の項目）→ Hosting
4. **R3** 診断（off＝基本チェックだけ・共有ボタン）＋Hosting
5. **R1b** 品質マスター v1（NC-3 の資料が届いてから。コードの PR）
6. **R2-aws**（案件ごと・AWS アカウントができてから）NC-A1〜A3 と ST の C-8 → `setPublishTarget mode:'aws'` → 1 件公開して確認
7. **R3-ai** 評価（$10 以内）→ 法務の記録 `AI-SCOPE: diagnosis` → internal → on

## 9. ユーザー待ち（NEED CONFIRMATION の残り）

| # | 内容 | 止まるもの |
|---|---|---|
| NC-Q1（新） | F-6 修正で足す **Cloud Tasks キュー 1 本**（`deliverCmsPublishTask`。月 ≒0 円）。不可なら公開の反映は `cmsTick` の最大 15 分遅れで出す（機能は落ちない） | R2 の即時反映だけ（非 BLOCKER） |
| NC-A1 / A2 / A3 | AWS アカウント（推奨: お客様ごとに Organizations 配下）・ドメイン/DNS の管理者・サイト本体と CMS のパス分担 | R2-aws（ST-04 の IAM 範囲も A3 で確定） |
| NC-3 | 110 問の資料 | R1b と品質の依頼 |
| NC-L1 / 法務 | 保持期間・PITR、`AI-SCOPE: diagnosis`、CMS 公開の責任（LEGAL REVIEW REQUIRED） | R3-ai／お客様への CMS 開放の前に法務の回答 |
| デプロイ | 各段の本番デプロイ | 各段 |
