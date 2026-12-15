# RUNBOOK: Firebase 本番プロジェクト（live 版）

- 正の設計: `docs/design/BACKEND_FIREBASE.md` §2.5（初代管理者）・§15（環境設定）・`docs/TODO.md`（段階 C の条件）
- **このPCの gcloud の既定は別のお客様の本番**。`gcloud`・ADC・`firebase init`・`.firebaserc` の default を使わない。デプロイは必ず `--project <ID>` 付きの `npm run deploy:firebase`
- 作業者の欄: 【ユーザー】＝ご本人の Google アカウントで Console 操作、【開発】＝リポジトリ側

## 1. プロジェクトを作る【ユーザー】

> 2026-11-12 作成済み: **ID `afro-cms-4a6ff`**（作成は別アカウント。普段のアカウントもオーナー）。§2〜4 も設定済み。Console の URL の `/u/<n>/` はブラウザのログイン順で変わるので、操作前に右上のアカウントを確かめる

1. https://console.firebase.google.com →「プロジェクトを作成」
2. 名前: 例 `afro-cms`（プロジェクト ID は自動で付く。**ID は後から変えられない**ので確認する）
3. Google アナリティクス: **オフ**（使わない。個人情報を増やさない）
4. 料金プラン: 作成時は Spark（無料）。**0.46.0 から Blaze**（招待のアカウント作成を Cloud Functions で行うため。2026-11-19 ユーザー決定。手順と予算アラート 1,000 円は `docs/TODO.md`、条件は設計書 §21）

## 2. Authentication【ユーザー】

1. 構築 → Authentication →「始める」
2. ログイン方法: **メール / パスワード を有効**（「メールリンク」はオフ）。他のプロバイダ・**匿名はオフ**
3. 設定 → ユーザー アクション: **メール列挙の保護 = オン**
4. 設定 → パスワード ポリシー: **8 文字以上**
5. 設定 → 承認済みドメイン: **`localhost` を削除**（`<ID>.firebaseapp.com`・`<ID>.web.app` は残す）

## 3. Firestore【ユーザー】

1. 構築 → Firestore Database →「データベースを作成」
2. エディション: Standard ／ データベース ID: `(default)`
3. ロケーション: **`asia-northeast1`（東京）**（設計書 §25-10。**後から変えられない**）
4. セキュリティ ルール: **本番モード**（すべて拒否から始める。ルールは【開発】がデプロイする）

## 4. Web アプリを登録【ユーザー】

1. プロジェクトの設定（歯車）→ マイアプリ →「</>（ウェブ）」
2. ニックネーム: `afro-cms-web` ／「Firebase Hosting も設定する」: チェックする
3. 表示される `firebaseConfig` のうち **`apiKey`・`authDomain`・`projectId`・`appId`** の 4 つを開発へ渡す
   - これらは公開される値（秘密ではない）。**サービス アカウントの鍵（JSON）は作らない・渡さない**

## 5. CLI のログイン【ユーザー】

- Claude Code で `! npx firebase login`（ブラウザで同じ Google アカウントを選ぶ）
- 確認: `! npx firebase projects:list` に 1 の ID が出る

## 6. 設定とデプロイ【開発】（デプロイはユーザーの了承の後）

1. `scripts/firebase-projects.mjs` の `PRODUCTION_PROJECT_IDS` を `['<ID>']` に（lead-architect 確認）
2. `.env.live.local`（コミットしない）に 4 の値
3. `npm run build:live` → `npm run deploy:firebase -- --project <ID> --only firestore:rules,firestore:indexes` → **`--only functions`（0.46.0 から。`npm --prefix functions ci` の後。hosting より先）** → `--only hosting`
   - **0.51.0 から: 画面が新しい承認の記録に `actorRole` を付けるので、古い Rules のまま Hosting を出すと確認依頼・差し戻し・承認が全件失敗する。必ず Rules → Functions → Hosting の順。戻すときは Hosting → Rules**（security 実装後監査 A-1 2026-11-26）
   - functions と hosting を 1 回（`--only functions,hosting`）で出さない。画面が先に替わると招待が失敗する（順番の詳細は `docs/TODO.md`）
4. `https://<ID>.web.app` を開いてログイン画面が出ること、応答ヘッダ（X-Frame-Options 等）を確認

### 6.1 スケジュール（LIVE_SCHEDULE_PLAN §8。段ごとにユーザーの GO をもらう）

- **段 0 の前**: Firebase Console → Firestore → ルール で、本番の**いまの Rules のリリース ID と日時**を控え、リポジトリの `firestore.rules`（main）と食い違っていないかを確認する（リポジトリ外のドリフト）。控えた値は `docs/TODO.md` の「スケジュールの Rules の床」に書く
- **段 0**（専用のコミットをチェックアウトした作業ツリーから。段 1 の変更を混ぜない）: ① `npm run deploy:firebase -- --project <ID> --only firestore:rules` → ② 別の実行で `npm run build:live` → `npm run deploy:firebase -- --project <ID> --only hosting`。**`--only hosting,firestore:rules` のようにまとめない**（Rules を先に、別々の CLI 実行で）
- **段 0 を出した版が Rules の床**。リリース ID を `docs/TODO.md` に記録する。**以後、Rules を段 0 より前へ戻さない**（`schedule` を持つ案件で旧 `validProject` が落ち、基本情報・アーカイブが全件失敗する）
- **段 1**: ① Rules（全部）→ ② 別の実行で Hosting。Functions は変更なし
- **戻し方（段 1 から）**: Hosting を段 0 の版へ（Console の Hosting のリリース履歴）→ その後 Rules を段 0 の版へ。重い不具合は Rules を前へ直す（forward fix）。作られた文書・承認の記録は消さない
- 順番を誤った場合（新 Hosting × 旧 Rules）はスケジュールの書き込みが全件拒否（安全側）、要件定義書は影響なし
- 公開後 1 週間で Firestore の Read 件数を確認する（データ設計 §10）

### 6.2 サイトマップ（LIVE_SITEMAP_IMPL_PLAN §8。段ごとにユーザーの GO をもらう。2026-11-29 段 0 → 段 1 を本番反映。床 `d318736d`）

- **段 0 の前**: Console（または API）で本番のいまの Rules のリリース ID を控え、`docs/TODO.md` の床（スケジュール段 1 = `d0649c16-3b5c-4791-8b31-dac2af4f25fc`）と一致するかを確認する（ドリフト）
- **段 0**（Rules `a1dc725`＋Hosting に U2-0 `430ec7f`。**Hosting は main ＋ `430ec7f` だけの作業ツリー**から出す。段 1 の画面・Functions を混ぜない）: ① `a1dc725` の `firestore.rules` で `npm run deploy:firebase -- --project <ID> --only firestore:rules` → ② 別の実行で `npm run build:live` → `npm run deploy:firebase -- --project <ID> --only hosting`
- **段 0 を出した ruleset が新しい床**。リリース ID を `docs/TODO.md` に記録する。**以後、Rules を段 0 より前へ戻さない**（段 1 で `sitemap` を持つ案件が出来ると、それより前の Rules では基本情報の編集・アーカイブが落ちる）
- **段 1**（このブランチ）: ① Rules → ② 別の実行で `--only functions`（`npm --prefix functions ci` の後。`functions/.env.<ID>` は **`AI_SITEMAP_MODE=off` のまま先に出す**。`internal`＋allowlist へ変えるのはユーザー GO の後に platform-engineer）→ ③ 別の実行で Hosting。**`--only functions,hosting` のようにまとめない**
- **段 1 の ② の後（sec L-1）**: 新しい worker の invoker は空で出る（要件定義書の worker と同じ。`IAM_INVENTORY_2026-11-24.md:230`）。Cloud Tasks の OIDC の SA にだけ付ける: `gcloud run services add-iam-policy-binding generatesitemapdrafttask --region asia-northeast1 --member serviceAccount:afro-cms-functions@afro-cms-4a6ff.iam.gserviceaccount.com --role roles/run.invoker --project afro-cms-4a6ff`。**`allUsers`・`allAuthenticatedUsers` には付けない**。確認: `gcloud run services get-iam-policy generatesitemapdrafttask --region asia-northeast1 --project afro-cms-4a6ff` の `roles/run.invoker` の members が `serviceAccount:afro-cms-functions@…` だけ（出力を記録する）。戻し: `remove-iam-policy-binding`（同じ引数）
- `.env.live.local` に `VITE_FEATURE_AI_SITEMAP` が要る（`off` / `internal`。`scripts/deploy-firebase.mjs` が `dist-live/build-meta.json` と突き合わせる。無いと Hosting のデプロイが止まる）
- **戻し方**: 段 0 から → Hosting を前の版へ（Console のリリース履歴）→ Rules を `d0649c16`（スケジュール段 1）へ（段 0 では sitemap を持つ案件がまだ無い）。段 1 から → Hosting を段 0 の版へ → Functions の 4 関数を削除（または `AI_SITEMAP_MODE=off`）→ Rules を段 0 の ruleset へ。**段 0 より前へは戻さない**。重い不具合は forward fix。作られた文書・承認の記録は消さない
- Smoke（段 1 の後。エミュレータでは `node scripts/seed-emulator-reqdoc.mjs --with-dev --with-schedule --with-client --with-sitemap` で同じ状態を作れる）: 開発者 `/dev/sitemap` で作成→保存→提出、お客様 `/portal/approvals` でサイトマップの区画が出て承認できる、管理者 `/site` で代理承認・再計画、案件詳細の「次に必要な作業」がサイトマップになる
- リリース前に確認（`docs/TODO.md`）: worker `generateSitemapDraftTask` の呼び出し元（invoker）が既定で非公開か、Cloud Tasks のキューの登録、Anthropic の利用上限（USD）

### 6.3 トップデザイン（LIVE_DESIGN_IMPL_PLAN §9。段ごとにユーザーの GO をもらう。2026-11-30 段 0 → 段 1 を本番反映。床 `a4f737d3`）

- **段 0 の前**: 本番のいまの Rules のリリース ID を控え、サイトマップ段 1 `a8a91073-7e61-43db-9819-e38f1eb2cb0c`（`docs/TODO.md`）と一致するかを確認する（ドリフト。platform-engineer）
- **段 0**（Rules `de7c47a`＋Hosting に U2-0 `6247a66`。**main ＋ `de7c47a` / main ＋ `6247a66` だけの作業ツリー**から出す。`git worktree add <scratch> <SHA>` で作り、共有の作業ツリーで checkout しない。段 1 の画面・Functions を混ぜない）: ① main ＋ `de7c47a` の `firestore.rules` で `npm run deploy:firebase -- --project <ID> --only firestore:rules` → ② 別の実行で main ＋ `6247a66` を `npm run build:live` → `npm run deploy:firebase -- --project <ID> --only hosting`
- **段 0 を出した ruleset が新しい床**。リリース ID を `docs/TODO.md` に記録する。**以後、Rules を段 0 より前へ戻さない**（`design` を持つ案件が出来ると、それより前の Rules では基本情報の編集・アーカイブ・アサインが落ちる）
- **段 1**（このブランチ `feat/live-design`）: ① Rules（読み取りの 2 か所。書き込みは callable だけ）→ ② 別の実行で `--only functions`（`npm --prefix functions ci` の後。`functions/.env.<ID>` は **`AI_DESIGN_MODE=off`・allowlist 空のまま出す**。新しい関数は `saveDesignAnswers`・`saveDesignMemo`・`submitDesign`・`transitionDesign`・`requestDesignCopy`（afro-cms-functions@・Secret なし）と worker `generateDesignCopyTask`（afro-cms-ai-worker@・`ANTHROPIC_API_KEY` はここだけ））→ ③ 下の invoker → ④ 別の実行で Hosting。**`--only functions,hosting` のようにまとめない**
- **段 1 の ② の後（DS-19・RC-3）**: 新しい worker の invoker は空で出る。Cloud Tasks の OIDC の SA にだけ付ける: `gcloud run services add-iam-policy-binding generatedesigncopytask --region asia-northeast1 --member serviceAccount:afro-cms-functions@afro-cms-4a6ff.iam.gserviceaccount.com --role roles/run.invoker --project afro-cms-4a6ff`。**`allUsers`・`allAuthenticatedUsers` には付けない**。確認: `gcloud run services get-iam-policy generatedesigncopytask --region asia-northeast1 --project afro-cms-4a6ff` の `roles/run.invoker` の members が `serviceAccount:afro-cms-functions@…` だけ（**出力と etag を記録する**）。戻し: `remove-iam-policy-binding`（同じ引数）
- `.env.live.local` に **`VITE_FEATURE_AI_DESIGN=off`** が要る（`scripts/deploy-firebase.mjs` が `dist-live/build-meta.json` と突き合わせる。無い・不一致だと Hosting のデプロイが止まる）。`VITE_FEATURE_AI_SITEMAP`・`VITE_FEATURE_AI_REQUIREMENTS` も従来どおり明示
- **AI のモードを Console・gcloud で変えない（Q-16）**: `AI_DESIGN_MODE`・allowlist は `functions/.env.<ID>` を変えて `deploy-firebase.mjs` で出すだけ。**Console の環境変数の編集・`gcloud run services update --update-env-vars` は禁止**（法務・削除の配線の関門はデプロイ経路でしか走らない）。デプロイ後に `gcloud run services describe generatedesigncopytask` と `requestdesigncopy` で `AI_DESIGN_MODE` の値（秘密ではない）を読んで `off` を記録する
- **戻し方**: 段 0 から → Hosting を前の版へ（Console のリリース履歴）→ Rules を `a8a91073`（サイトマップ段 1）へ（段 0 では design を持つ案件がまだ無い）。**`d318736d`（サイトマップ段 0）へは戻さない**（サイトマップの書き込みが落ちる）。段 1 から → Hosting を段 0 の版へ → Functions の 5 関数を削除（`firebase functions:delete`。または `AI_DESIGN_MODE=off` のまま）→ Rules を段 0 の ruleset へ。**段 0 より前へは戻さない**。重い不具合は forward fix。作られた文書・版・承認の記録は消さない
- **AI の文言を止めるとき（セキュリティ LOW-3）**: `AI_DESIGN_MODE=off` に戻しても、作成済みの `design/internal.aiCopy` は `submitDesign` の `copy:'ai'` で版として出せる（off は新しい作成だけを止める）。止めるときは、既にある aiCopy の扱い（使わせない・消す）を先に決めてから off にする（platform-engineer。消すときは本番データの操作として承認を取る）
- **床**: `a4f737d3-b060-4975-89f8-ab04b7fecb15`（トップデザイン段 0。2026-11-30。`docs/TODO.md`）。段 1 を出した同じ日に `main` へ merge し、それまで他の作業の Rules デプロイを止める（Q-12）
- **2026-11-30 の記録**: 段 0 前の本番 `a8a91073`（ドリフトなし）→ 段 0 Rules `a4f737d3`（01:09:27Z。test:rules 1246/1246）→ 段 0 Hosting 版 `f0ca8c1d842ec84e`（01:11:13Z。前の版 `d5bbb5fb0c0d4328`）→ 段 1 Rules `373e8f1a-ac69-401f-b4bd-53904f7e7e25`（01:24:12Z。test:rules 1289/1289）→ Functions（新規 5・更新 9・test:functions 486/486。5 関数とも `AI_DESIGN_MODE=off`・allowlist 空）→ worker の invoker = `afro-cms-functions@` だけ（etag `BwZhdFfgU6k=`）→ 段 1 Hosting 版 `678cb55457c23a8e`（01:31:42Z。build-meta aiDesignFlag=off）
- Smoke（段 1 の後。エミュレータでは `npm run build:functions` の後に `node scripts/seed-emulator-reqdoc.mjs --with-dev --with-schedule --with-client --with-design` で同じ状態を作れる）: 開発者 `/dev/design/requirements` で回答→保存、`/dev/design` で依頼（規則の文言）、お客様 `/portal/approvals` でデザインの区画が出て案を選んで承認できる、管理者 `/ai-studio/design` で代理承認・やり直し、AI のボタンが出ない（callable は `ai-disabled`）
- リリース前に確認（`docs/TODO.md`）: 新しい callable 4・worker 1 の export と呼び出し元、Cloud Tasks のキュー、`ANTHROPIC_API_KEY` の secretAccessor が `afro-cms-ai-worker@` のまま、Scheduler 0 件（段 1）、Anthropic の利用上限（USD）

### 6.4 AI 下書きの生出力の期限削除（docs/design/AI_DRAFT_PURGE.md §11。0.55.0。2026-11-30 本番反映。ジョブ 1 件）

- 順: 2a `--only firestore:indexes`（`aiDrafts.generatedAt` の fieldOverride）→ READY を待つ → T-P9（本番で §6 のクエリを `limit(1)`。読むだけ）→ 2b `gcloud services enable cloudscheduler.googleapis.com --project afro-cms-4a6ff` → 2c `functions/.env.afro-cms-4a6ff` に `AI_SITEMAP_RETENTION_DAYS`・`AI_DESIGN_RETENTION_DAYS`（mode は変えない）→ `--only functions` → T-P10 → Hosting
- T-P10: `gcloud scheduler jobs list --location asia-northeast1 --project afro-cms-4a6ff` が 1 件（`firebase-schedule-purgeAiDraftOutputs-asia-northeast1`）→ `gcloud scheduler jobs run <ジョブ> --location asia-northeast1 --project afro-cms-4a6ff` → 30 秒以上待って関数のログに `ai.purge` `status:'done'`・ERROR `config-invalid` が無い → `gcloud run services get-iam-policy purgeaidraftoutputs --region asia-northeast1 --project afro-cms-4a6ff` に `allUsers` が無い
- 止める（速い順）: `gcloud scheduler jobs pause firebase-schedule-purgeAiDraftOutputs-asia-northeast1 --location asia-northeast1 --project afro-cms-4a6ff`（即時・デプロイ不要）→ 関数の export を外して再デプロイし、ジョブが残っていないか list で確かめる
- **2026-11-30 の記録**: 前の Rules `373e8f1a`（ローカルの firestore.rules と一致・ドリフトなし。Rules のデプロイなし）→ PITR 無効・バックアップのスケジュール 0 件 → `aiDrafts` は 1 文書（requirements）・`generatedAt` を持つ文書 0＝30 日で消える対象 0 → 2a Index（3 本 READY、約 4 分）→ T-P9 HTTP 200・0 件・エラーなし → 2b API 有効 → 2c functions（test:functions 514/514。更新 14 は成功、**新規 `purgeAiDraftOutputs` は関数（Cloud Run `purgeaidraftoutputs-00001-rep`）だけ作られ、Scheduler のジョブ作成が HTTP 400 INVALID_ARGUMENT で失敗**）。ジョブは 0 件＝削除は一度も走らない（安全側）。invoker は `afro-cms-functions@` だけ（etag `BwZhdyU5gk0=`）。env は全関数で `AI_REQUIREMENTS_MODE=internal`（従来どおり）・`AI_SITEMAP_MODE=off`・`AI_DESIGN_MODE=off`・日数 30/30。Hosting は 0.54.0 の版 `678cb55457c23a8e` のまま（未デプロイ）
- **1 回目の 2c の失敗の原因**（888b4bb で修正済み）: firebase-tools 15.35.0 はジョブの `oidcToken.serviceAccountEmail` に関数の `serviceAccount` をそのまま入れる（`lib/gcp/cloudscheduler.js:136`）。関数の SA は短縮形 `afro-cms-functions@`（`functions/src/index.ts:53`）で、Cloud Functions 側は補完するが Scheduler は完全なメールアドレスでないと拒否する。直し方（backend-engineer）: `makePurgeFunctions` の `onSchedule` に `serviceAccount: 'afro-cms-functions@afro-cms-4a6ff.iam.gserviceaccount.com'`（完全形）を明示してから 2c をやり直す
- **2026-11-30 の 2c やり直し以降**: functions（888b4bb。test:functions 515/515。15 関数 Successful）→ ジョブ `firebase-schedule-purgeAiDraftOutputs-asia-northeast1` 1 件（`30 3 * * *` Asia/Tokyo・ENABLED・OIDC SA は完全形・retryCount 1・minBackoff 600s・attemptDeadline 300s）→ `jobs run`（05:01:38Z）→ ログ `ai.purge` `status:'done'`・scanned 0・purged sitemap 0/design 0・hitPageLimit false・573ms、WARNING 以上 0 件（04:40Z 以降）→ revision `purgeaidraftoutputs-00002-poq`・invoker は `afro-cms-functions@` だけ（etag `BwZhdyU5gk0=`）→ Hosting 版 `4831ea86e5d4bed7`（05:05:01Z。前の版 `678cb55457c23a8e`。index-4dCoAjI0.js → index-Rk66aXrq.js・build-meta aiFlag=internal/aiSitemapFlag=off/aiDesignFlag=off）。戻し: ジョブの pause → Hosting を `678cb55457c23a8e` へ → functions を ab907a8 で再デプロイ（purge のジョブが残らないか list）

### 6.4a スタジオ AI 専用化（`STUDIO_AI_MODE=on`。docs/design/IMPL_PLAN_STUDIO_AI_ONLY.md §5。U7）

- 値: `off`（何も出さない）／ `internal`（許可リストの案件だけ）／ `on`（お客様の案件すべて）。綴り違いは deploy が止まる。**on への変更は G-LEGAL（法務の行 `AI-SCOPE: design-studio-customer`）・G-PLAT・G-DATA・ユーザーの GO の後、同じ作業枠で Functions → 直後に Hosting**（間の数分は旧画面から旧依頼口が拒否される）
- on の deploy 前の関門（`checkDesignStudioGuard`。`deploy:firebase` が functions の前に実行）: ①法務の行（`design-studio` だけでは止まる）②既知名マスクの配線（ビルド済み lib の `studioRedactUsesKnownNames()` を実行）③費用 params（`PRESENT_JPY_PER_USD`・`PRESENT_STITCH_JPY_PER_SCREEN`）④Secret 2 本（`STITCH_API_KEY`・`ANTHROPIC_API_KEY`）の有効な版 ⑤削除の配線（`purgeStudioAiProject`・コレクション一覧）⑥Rules テスト 1 件以上・失敗 0。`STUDIO_AI_PROJECT_ALLOWLIST` は on では無視（あれば警告ログ）
- **止める・戻す（速い順）**: ① `functions/.env.afro-cms-4a6ff` の `STUDIO_AI_MODE` を `internal`（許可リストのアイグラン案件だけ生成・新しい AI 版の依頼は止まり旧依頼口が開く）または `off` にして Functions を再デプロイ ② Hosting を前の版へ（前の画面は AI 版を描けない → **戻す前に依頼中の AI 版を取り下げる**。承認済みの AI 版は approved のまま）。戻せないもの: 外部（Stitch・Anthropic）へ送った内容・お客様の承認
- 版（`designVersions`）を消す経路は無い（無期限に保持。`docs/design/DATA_RETENTION_DRAFT.md` §3.3）

### 6.5 Hosting だけのリリースの記録

- **0.56.0（2026-11-30）**: 46270b9（制作の段階ナビ）。`git diff --stat 3c8074c 46270b9 -- functions firestore.rules firestore.indexes.json storage.rules` が空＝Hosting だけ → worktree で `npm run build:live`（build-meta internal/off/off）→ `npm run deploy:firebase -- --project afro-cms-4a6ff --only hosting` → 版 `86514d75056ed3f5`（07:18:30Z。前 `4831ea86e5d4bed7`）。確認: `/` 200・index-Rk66aXrq.js → index-Bmxi34oO.js・本番の build-meta.json internal/off/off・X-Frame-Options DENY。戻し: Hosting を `4831ea86e5d4bed7` へ（Console の Hosting の履歴からロールバック。§9.7 の下限より新しい）
- **注意（2026-11-30）**: 本体の `.env.live.local` には `VITE_FEATURE_AI_*` の 3 行が無い（Firebase の 4 キーだけ）。そのまま worktree へ写すと build-meta が off/off/off になり、deploy:firebase が止める。worktree の写しに本番と同じ値（REQUIREMENTS=internal・SITEMAP=off・DESIGN=off）を明示してからビルドする。本体の写しを直すかはユーザー判断

## 7. 初代管理者【ユーザー → 開発が確認】（§2.5）

1. Firestore →「コレクションを開始」→ `invites`、文書 ID = 管理者のメール（**小文字**）
   - フィールド: `role`=`admin`（string）、`name`=氏名（string）、`status`=`invited`（string）、`createdAt`=今（timestamp）、`createdBy`=`console`（string）
2. Authentication →「ユーザー」→「ユーザーを追加」で同じメール（**小文字**）と仮のパスワードを入れる → ログイン画面の「パスワードを忘れた方」で自分のパスワードを設定 → ログイン → 管理者画面が出る
   - 「作成（登録）を許可」が OFF（0.46.0 以降の運用）だと、アプリの新規登録は使えない。Console の「ユーザーを追加」は OFF でも使える [INFERENCE。初回に確かめて記録する]
   - **0.47.0 から**: 作った Auth ユーザーの「ユーザー UID」をコピーし、1 の招待の文書に `provisionedUid`（string）＝その UID を足す（**ログインより前に**）。無いと Rules が受け取りを拒否する（招待のために作ったアカウントだけが受け取れる。`docs/design/INVITE_EXISTING_ACCOUNT.md`）。既に受け取り済みの管理者は何もしなくてよい
3. 2 人目以降の管理者も同じ手順（アプリから管理者は招待できない）。開発者・お客様はアプリの「ユーザー」から招待する

## 8. 外部のお客様を招待する前に（`docs/TODO.md` 段階 C）

- App Check（reCAPTCHA）を Firestore・Auth で **enforce**
- Google Cloud Console → API とサービス → 認証情報 → ブラウザ キー: リファラーを `https://<ID>.web.app/*`・`https://<ID>.firebaseapp.com/*` に、API を Identity Toolkit / Token Service / Cloud Firestore に制限
- 招待の方式（再設定リンク方式にするか）と保存期間（LEGAL REVIEW REQUIRED）を決める

## 9. AI 下書き（`docs/design/AI_REQUIREMENTS_PLAN.md` §4 U5・§5・§7）

> **クラウドの変更はすべてユーザーの GO の後**。下のコマンドは手順の文面で、実行済みではない。`gcloud` は**必ず `--project afro-cms-4a6ff` を付ける**（このPCの既定は別のお客様の本番）。Secret の**値を表示するコマンド（`gcloud secrets versions access`）は使わない**（2026-11-20 の教訓）。見るのは名前と版番号だけ

### 9.1 Secret と実行 SA の一覧（値は書かない）

| 名前 | 置き場 | 使う関数 | 権限 |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | Secret Manager（`afro-cms-4a6ff`）。有効なのは v3 だけ（2026-11-20） | worker `generateRequirementsDraftTask` だけ（`functions/src/ai/index.ts` の `secrets: [ANTHROPIC_API_KEY]`） | `afro-cms-ai-worker@afro-cms-4a6ff.iam.gserviceaccount.com` に、**この Secret だけ**を対象にした `roles/secretmanager.secretAccessor` |
| （スタジオも使う）`ANTHROPIC_API_KEY`・`STITCH_API_KEY` | 上と同じ（新しい Secret は作らない。THREAT_STUDIO_AI_DESIGN C-11d） | ページごとの AI デザインの worker `studioAiTask` にも結び付く。ただし `STUDIO_AI_MODE=internal` のときだけ（`functions/src/studioAi/index.ts`）。callable には結び付けない | 上と同じ（`afro-cms-ai-worker@`）。版を替えるとライブ提案とスタジオの両方に効く |

| 実行 SA | 関数 | 持つ role | 持たないもの |
|---|---|---|---|
| `afro-cms-ai-worker@` | worker（Cloud Tasks から起動） | Secret 1 本の `secretAccessor`／プロジェクトの `roles/datastore.user` | プロジェクト単位の `secretAccessor`・Editor・Owner |
| `afro-cms-functions@` | callable 全部（`requestRequirementsDraft`・`saveAiDraftEdits`・招待など） | 既存の role ＋ `roles/cloudtasks.enqueuer`（プロジェクト）＋ 自分自身への `roles/iam.serviceAccountUser`（タスクに OIDC トークンを付けるため）＋ worker の Cloud Run への `roles/run.invoker` | **Secret は持たない**（AI のクライアントを作らない） |

- [INFERENCE] Admin SDK の `taskQueue().enqueue()` は、呼び出した関数の実行 SA（＝`afro-cms-functions@`）を OIDC トークンの SA にする。公式（https://firebase.google.com/docs/functions/task-functions 、2026-11-24 WebFetch）に書いてあるのは「enqueue する主体には `cloudtasks.tasks.create` と、タスクに結ぶ SA を使う権限が要る」「起動する主体には invoke の権限が要る」までで、OIDC の SA 名は書かれていない → **G-7 の後にタスクの `oidcToken.serviceAccountEmail` を見て確定し、この表を直す**
- キューは functions のデプロイで作られる（同ページ: the CLI creates a task queue in Cloud Tasks ... when you first deploy [FACT WebFetch]）。設定（並列 2・再試行なし・deadline 600 秒）は `functions/src/ai/limits.ts` の `AI_WORKER`
- `ANTHROPIC_LOG` はデプロイの env（`functions/.env*`）に入れない（入れると SDK が本文をログに出す）

### 9.2 ローテーション（期限 2027-11-20 の 1 か月前、または漏えいの疑い）

順序は **新しい版を足す → 出し直す → 疎通を確かめる → 古い版を無効にする → 削除する**。

1. 【ユーザー】Anthropic Console（Workspace `afro-cms`）で新しいキーを作る。キーはチャットにも docs にも貼らない
2. 【ユーザー】`gcloud secrets versions add ANTHROPIC_API_KEY --data-file=- --project afro-cms-4a6ff`（標準入力に貼り付けて終える。ファイルに保存しない）
3. 【開発】`npm run deploy:firebase -- --project afro-cms-4a6ff --only functions`（Secret の版はデプロイ時に決まるため、出し直すまで新しい版は使われない）
4. 【開発】`internal` の社内試験案件で 1 回生成し、成功を確かめる（MODE=off のときは疎通を省き、「未検証」と記録する）
5. 【ユーザー】Anthropic Console で古いキーを失効させる → `gcloud secrets versions disable <古い版> --secret ANTHROPIC_API_KEY --project afro-cms-4a6ff` → 1 週間問題が無ければ `gcloud secrets versions destroy <古い版> --secret ANTHROPIC_API_KEY --project afro-cms-4a6ff`
6. `docs/TODO.md` にあるキー名と期限の行を更新する

### 9.3 漏えい時（削除より先に失効させる）

1. 【ユーザー】**Anthropic Console でそのキーをすぐ失効させる**（ここで外部からの利用が止まる。最優先）
2. 止める（9.6 の 1）。そのあと新しいキーで 9.2 の 1〜3 を行う
3. 漏れた版を `gcloud secrets versions destroy <版> --secret ANTHROPIC_API_KEY --project afro-cms-4a6ff` で消す（**戻せない**）
4. Anthropic Console の Usage で漏えい期間の利用を確かめ、`aiUsage` と食い違う分を記録する。Git に入った場合は、履歴の扱いを lead-architect と決める（キーは失効済みなので急がない）

### 9.4 フラグの切り方

| 値 | 置き場 | 効き方 |
|---|---|---|
| `AI_REQUIREMENTS_MODE`（`off`｜`internal`｜`on`。不明な値・空は off） | `functions/.env.afro-cms-4a6ff`（コミットする。秘密ではない値だけ） | **サーバーが正**。callable の最初と worker の開始時に判定 |
| `AI_REQUIREMENTS_PROJECT_ALLOWLIST`（カンマ区切りの案件 ID） | 同上 | `internal` のとき、admin の生成と開発者の編集を許す案件。空なら全部拒否 |
| `VITE_FEATURE_AI_REQUIREMENTS`（`off`｜`internal`｜`on`） | `.env.live.local`（コミットしない）→ `npm run build:live` | 画面の表示だけ（セキュリティの境界ではない）。**必ず明示する**（無いと `deploy:firebase --only hosting` が止まる。2026-11-26 に worktree で抜けて本番が off になった） |

- 出す順は **functions が先、hosting が後**（別々の `--only` で出す）。戻すときも、functions の `off` を先に出す
- `on` は `docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md` が無いと `deploy:firebase` が止める（計画 §5 L-c）。この記録は、ユーザーが内容を承認してから作る

### 9.5 上限を変える

- 値は `functions/src/ai/limits.ts` の 1 箇所だけにある（`AI_QUOTA` が回数、`AI_WORKER` が時間と並列、`SITE_LIMITS` がサイト取得）。**変更はユーザー確認**（計画 L-d）
- 変えたら `npm --prefix functions test` を通してから `--only functions` で出し直す。回数は JST の日付で数える（`quota.ts`）

### 9.6 止める手順（速い順）

1. **フラグ**: `functions/.env.afro-cms-4a6ff` を `AI_REQUIREMENTS_MODE=off` にして `--only functions` で出す（数分）。押下はすぐ拒否され、キューに残ったタスクは worker の開始時に off を見て返金して終わる
2. **キューの一時停止**（秒単位）: `gcloud tasks queues pause <キュー名> --location asia-northeast1 --project afro-cms-4a6ff`。戻すときは `resume`。キュー名は `gcloud tasks queues list --location asia-northeast1 --project afro-cms-4a6ff` で確かめ、9.9 に記録する
3. **キーの失効**（Anthropic Console）。AI の呼び出しがすべて失敗し、費用は止まる
4. 関数の削除（最後の手段）: `npx firebase functions:delete requestRequirementsDraft saveAiDraftEdits generateRequirementsDraftTask --project afro-cms-4a6ff`

### 9.7 Hosting の戻し先の下限

- v2 の提案（`requirements/current.proposal.version == 2`）が 1 件でも保存された後は、**計画 §7 段 3（v2 を描ける画面）より前の版へ Hosting を戻さない**（戻すと v2 を描けない画面になる）。段 3 で出した版の ID を `docs/TODO.md` に記録する
- Rules の v2 受け付けも、同じ時点から外さない

### 9.8 月 1 回の請求の突き合わせ【ユーザー＋開発】

1. 【ユーザー】Anthropic Console（Workspace `afro-cms`、月 $20 上限）→ Usage／Cost で前月分を見る
2. 【開発】Firestore の `aiUsage/{yyyymm}`（admin で読む）の回数と推定費用を見る
3. 差が 20% を超えたら理由を調べる（`pricing.json` の単価・失敗時の費用の計上・評価キーの混入）。結果は日付つきで `docs/design/AI_REQUIREMENTS_EVAL.md` の末尾（運用の実績）に書く
4. 同じ月に GCP の請求（Cloud Functions・Cloud Tasks・Secret Manager）も見る。予算アラート ¥1,000 は通知するだけで、請求は止まらない

### 9.9 Release Gate: IAM の証拠（SEC-H2・計画 §11 T-05・T-06。段 4 の前に出力を記録する）

> 読み取りのコマンドも、実行するのはユーザーの GO の後（G-0）。残すのは role と主体の一覧だけで、鍵や値は残さない。

- [ ] プロジェクトの IAM: `gcloud projects get-iam-policy afro-cms-4a6ff --flatten="bindings[].members" --format="table(bindings.role,bindings.members)"` → `afro-cms-ai-worker@` が持つのは `roles/datastore.user` だけ／プロジェクト単位の `roles/secretmanager.secretAccessor` を持つのは、棚卸しで残すと決めた主体だけ／実行 SA に Editor・Owner が無い
- [ ] worker SA 自体: `gcloud iam service-accounts get-iam-policy afro-cms-ai-worker@afro-cms-4a6ff.iam.gserviceaccount.com --project afro-cms-4a6ff`（この SA を使える主体。想定はデプロイする人だけ）
- [ ] Secret: `gcloud secrets get-iam-policy ANTHROPIC_API_KEY --project afro-cms-4a6ff` → `secretAccessor` は `afro-cms-ai-worker@` だけ。`gcloud secrets versions list ANTHROPIC_API_KEY --project afro-cms-4a6ff`（名前と状態だけ）
- [ ] 他の Secret: `gcloud secrets list --project afro-cms-4a6ff`（名前だけ）
- [ ] Cloud Tasks: `gcloud tasks queues describe <キュー名> --location asia-northeast1 --project afro-cms-4a6ff`（並列 2・maxAttempts 1）／`gcloud tasks queues get-iam-policy <キュー名> --location asia-northeast1 --project afro-cms-4a6ff` に `allUsers`・`allAuthenticatedUsers` が無い
- [ ] OIDC: 生成を 1 回押した直後に `gcloud tasks list --queue <キュー名> --location asia-northeast1 --project afro-cms-4a6ff --format="value(httpRequest.oidcToken.serviceAccountEmail)"`（タスクが残っている間だけ見える）→ 9.1 の [INFERENCE] を確定させる
- [ ] worker の Cloud Run: `gcloud run services get-iam-policy generaterequirementsdrafttask --region asia-northeast1 --project afro-cms-4a6ff` → `roles/run.invoker` を持つのは OIDC の SA だけで、**`allUsers`・`allAuthenticatedUsers` が無い**（サービス名は `gcloud run services list --region asia-northeast1 --project afro-cms-4a6ff` で確かめる）
- [ ] 関数の env: `grep -r ANTHROPIC_LOG functions/.env*` が 0 件
- [ ] 予算アラート: G-6 の後、`gcloud billing budgets list --billing-account <請求先 ID>` に ¥1,000 の予算がある

### 9.10 ユーザーの GO が要るクラウド作業（計画 §7 段 0・段 2。番号ごとに GO をもらう）

| # | 作業 | コマンド（`--project afro-cms-4a6ff` は必須） | 変わるもの | 戻し方 |
|---|---|---|---|---|
| G-0 | 棚卸し（読むだけ） | `gcloud projects get-iam-policy afro-cms-4a6ff`・`gcloud secrets list --project afro-cms-4a6ff`・`gcloud services list --enabled --project afro-cms-4a6ff` | なし | — |
| G-1 | worker SA を作る | `gcloud iam service-accounts create afro-cms-ai-worker --display-name "AFRO CMS AI worker" --project afro-cms-4a6ff` | SA が 1 個増える | `gcloud iam service-accounts delete afro-cms-ai-worker@afro-cms-4a6ff.iam.gserviceaccount.com --project afro-cms-4a6ff` |
| G-2 | worker SA に権限を付ける | `gcloud secrets add-iam-policy-binding ANTHROPIC_API_KEY --member serviceAccount:afro-cms-ai-worker@afro-cms-4a6ff.iam.gserviceaccount.com --role roles/secretmanager.secretAccessor --project afro-cms-4a6ff`／`gcloud projects add-iam-policy-binding afro-cms-4a6ff --member serviceAccount:afro-cms-ai-worker@afro-cms-4a6ff.iam.gserviceaccount.com --role roles/datastore.user --condition=None` | Secret 1 本とプロジェクトの binding | 同じ引数で `remove-iam-policy-binding` |
| G-3 | callable SA に Tasks の権限を付ける | `gcloud projects add-iam-policy-binding afro-cms-4a6ff --member serviceAccount:afro-cms-functions@afro-cms-4a6ff.iam.gserviceaccount.com --role roles/cloudtasks.enqueuer --condition=None`／`gcloud iam service-accounts add-iam-policy-binding afro-cms-functions@afro-cms-4a6ff.iam.gserviceaccount.com --member serviceAccount:afro-cms-functions@afro-cms-4a6ff.iam.gserviceaccount.com --role roles/iam.serviceAccountUser --project afro-cms-4a6ff` | プロジェクトと SA の binding | 同じ引数で `remove-iam-policy-binding` |
| G-4 | Cloud Tasks API を有効にする（G-0 で無効だった場合） | `gcloud services enable cloudtasks.googleapis.com --project afro-cms-4a6ff` | API の有効化（費用は使った分だけ） | `gcloud services disable cloudtasks.googleapis.com --project afro-cms-4a6ff`（キューが無いときだけ） |
| G-5 | 棚卸しで不要と分かった、プロジェクト単位の `secretAccessor` を外す | `gcloud projects remove-iam-policy-binding afro-cms-4a6ff --member <主体> --role roles/secretmanager.secretAccessor` | 既存の主体の権限（外して壊れる関数が無いことを G-0 で確かめてから） | 同じ引数で `add-iam-policy-binding`（G-0 の一覧をもとに戻す） |
| G-6 | 予算アラート ¥1,000（通知だけ） | `gcloud billing budgets create --billing-account <請求先 ID> --display-name "afro-cms monthly" --budget-amount 1000JPY --filter-projects projects/afro-cms-4a6ff --threshold-rule percent=0.5 --threshold-rule percent=0.9 --threshold-rule percent=1.0` | 予算が 1 個増える（請求は止めない） | `gcloud billing budgets delete <予算 ID> --billing-account <請求先 ID>` |
| G-7 | functions のデプロイ（段 2。MODE=off）→ worker の invoker を確かめる | `npm run deploy:firebase -- --project afro-cms-4a6ff --only functions`。デプロイが invoker を付けていなければ `gcloud run services add-iam-policy-binding generaterequirementsdrafttask --region asia-northeast1 --member serviceAccount:<OIDC の SA> --role roles/run.invoker --project afro-cms-4a6ff` | 関数 3 本・キュー 1 個・invoker の binding | 9.6 の 4／`remove-iam-policy-binding` |

- 段 1（Rules）・段 3（hosting）・段 4（internal＋Smoke 1 回）は計画 §7 の順で、それぞれ別に GO をもらう

## 10. 相談（チャット）が上限 5,000 件に達した・荒らされた（2026-11-25 セキュリティ M-1。`docs/design/LIVE_DASHBOARD_TASKS_CONSULT.md` §2.2）

> **ここは手順の文面で、実行済みではない**。本番データへの直接操作は CLAUDE.md §9（バックアップ・影響の確定・実行計画・**ユーザーの承認**）を通してから。Admin SDK は **`projectId: 'afro-cms-4a6ff'` を明示**する（このPCの gcloud / ADC の既定は別のお客様の本番。`emulators:exec` を通さないスクリプトを既定のまま走らせない）

### 10.1 気づき方
- 画面: その案件の相談の返信欄の代わりに「上限の 5000 件に達しました」が出る（`src/live/consult.ts` consultBlock）。お客様からの問い合わせで気づくことが多い
- Console → Firestore → `projects/{pid}` の `consult.count`（5000 で止まる。Rules の `consultOk` が `count <= 5000`）。荒らしは `consult.count` が短時間に増えている・`messages` の `authorUid` が 1 人に偏っている
- 1 件 2 秒の間隔（Rules）があるので、1 人が 5,000 件に達するには最短でも約 2 時間45分かかる。日に 1 回 `consult.count` の大きい順を見れば間に合う（自動の通知は無い）

### 10.2 荒らしを止める（速い順。データは消さない）
1. 送っている人の `accounts/{uid}.status` を `disabled` にする（ユーザー管理の「無効にする」。Rules の roleOf が `none` になり、送信・閲覧とも止まる）
2. 案件をアーカイブする（`archived: true`。その案件へは誰も送れない。consultOk が `archived == false` を要求）
3. それでも続くなら Auth でそのユーザーを無効化する（Console → Authentication → ユーザー → 無効にする）

### 10.3 上限に達した会話を再び使えるようにする【開発 → ユーザーの承認の後】
Rules は番号（`seq` = 文書 ID `000001`〜`005000`）の重複を「上書き」として拒否するので、**`consult.count` だけを 0 に戻しても送れない**（000001 が既にある）。手順:
1. **退避**: `projects/{pid}/messages` を全件書き出す（Admin SDK で読んで JSON に保存。または `gcloud firestore export gs://<bucket> --collection-ids=messages --project afro-cms-4a6ff`）。件数が 5,000 で一致することを確かめる
2. 退避先をお客様・ユーザーに伝え、保存期間を決める（保持期間は NC-11 と一緒に決める。未決）
3. **削除**: `messages` を 500 件ずつ batch で削除（Admin SDK。Rules は通らない）
4. **戻す**: `projects/{pid}.consult` を消す（`FieldValue.delete()`。`updatedAt` は変えない）。consult が無ければ次の送信は seq 1 から始まる
5. 確かめる: その案件で 1 件送れる（担当の開発者）・画面の上限の案内が消える

- 戻し方: 1 の退避ファイルから `messages` と `consult`（count・最後の 1 件の lastAt / lastSide / lastName）を Admin SDK で書き戻す
- 急ぎでなければ、**新しい案件を作ってそちらで続ける**方が安全（データを消さない）。古い案件はアーカイブして読むだけにする

## 11. ライブ営業プレゼン（`docs/design/PRESENT_LIVE_PLAN.md` §4・§5・§8 U5・§11 NC-1〜NC-4）

### 11.1 モード（`PRESENT_AI_MODE`）

| 値 | 動き | 要るもの |
|---|---|---|
| `off`（未設定・空も off。実行時は不明な値も off） | callable は feature-disabled、worker は何もしない（0.57.0 の静的スライドだけ） | なし |
| `mock` | 架空の固定データで全工程を通す。外部 AI へ送らない・費用 0・Secret 不要 | `PRESENT_RUN_TTL_HOURS`（1〜72 の整数。または `none`＝期限なし。本番は 2026-12-15 から none） |
| `on` | Claude + Stitch | 上に加えて `PRESENT_JPY_PER_USD`・`PRESENT_STITCH_JPY_PER_SCREEN`（正の数。変更はユーザー確認）・Secret `STITCH_API_KEY`（有効な版・accessor は `afro-cms-ai-worker@` だけ）・TTL policy 5 件 ACTIVE・法務の記録の行 `AI-SCOPE: present` |

- 置き場は **`functions/.env.afro-cms-4a6ff`**（秘密ではない値だけ）。**シェルの環境変数では効かない**: firebase-tools がデプロイの解析（discovery）に渡すのは `functions/.env`・`.env.<projectId>` と FIREBASE_CONFIG 等だけ（firebase-tools 15.35 `lib/deploy/functions/prepare.js:542-551`・`runtimes/node/index.js:116-123`）。worker の Secret の結び付けはこの値が `on` のときだけ（`functions/src/present/flags.ts` presentWorkerSecretNames）
- `npm run deploy:firebase -- --project afro-cms-4a6ff --only functions` の関門（`scripts/deploy-firebase.mjs` checkPresentGuard）: 値が off / mock / on 以外なら止める。mock は TTL 時間、on はさらに費用の params・法務の行・`flags.ts` の結び付け・`gcloud secrets versions list STITCH_API_KEY --project … --filter=state=ENABLED`・`gcloud firestore fields ttls list --project …` で 5 件 ACTIVE を確かめる。**gcloud が無い・未ログイン・失敗なら止める**（fail closed）

### 11.2 GO の順（番号ごとにユーザーの GO をもらう。NC-4）

1. **Rules と Index**: `npm run deploy:firebase -- --project afro-cms-4a6ff --only firestore:rules,firestore:indexes`（presentRuns の by + createdAt desc。Index が「有効」になるまで次へ進まない）
2. **functions を mock で**: `.env.afro-cms-4a6ff` に `PRESENT_AI_MODE=mock`・`PRESENT_RUN_TTL_HOURS=48` → `--only functions`。worker `presentRunTask` の export と SA `afro-cms-ai-worker@` を Console で確かめる
3. **Hosting**: `npm run build:live` → `--only hosting`。live で mock の 1 回を通す（L2 Smoke）
4. **Secret【ユーザー】**: Secret Manager に `STITCH_API_KEY` を作り、`afro-cms-ai-worker@afro-cms-4a6ff.iam.gserviceaccount.com` にだけ `roles/secretmanager.secretAccessor` を付ける（NC-1。値は画面・ログ・文書に出さない）
5. **TTL policy 5 件**: `presentRuns`・`presentParts`・`presentVariants`・`presentBlobs`・`presentReservations` のフィールド `expireAt` に TTL を付ける（例: `gcloud firestore fields ttls update expireAt --collection-group=presentRuns --enable-ttl --project afro-cms-4a6ff` を 5 回）。`gcloud firestore fields ttls list --project afro-cms-4a6ff` で 5 件とも `ACTIVE` になるまで待つ（CREATING の間は関門が止める）
6. **on**: 法務の記録に行 `AI-SCOPE: present` があること（ユーザーの判断。NC-3）・GCP の予算アラート・Anthropic の上限を確かめてから、`.env.afro-cms-4a6ff` に `PRESENT_AI_MODE=on` と費用の params を書き `--only functions`

### 11.3 戻す・止める（速い順）

1. **mode を off**: `.env.afro-cms-4a6ff` を `PRESENT_AI_MODE=off`（または `mock`）にして `--only functions`。新しい開始は止まり、キューに残ったタスクは worker が何もせずに終わる（Secret の結び付けも外れる）。途中の run は lease 切れの後、次の開始時の sweep で failed になり、open の予約は最悪値で計上される（安全側）
2. Stitch / Anthropic のキーを失効（呼び出しはすべて失敗。費用は止まる）
3. データは `PRESENT_RUN_TTL_HOURS` が時間のときだけ TTL で消える（2026-12-15 から本番は `none`＝期限なし。管理者が「最近のライブ提案」の「削除」か PDF 後の確認で消す＝`deletePresentRun`。本人の run だけ）。`none` にする前の run（expireAt あり）を期限なしにするのは一度きりの `node scripts/present-clear-expiry.mjs --project <ID>`（既定は読むだけ。`--apply` で書く。先に functions を none で deploy する）。`presentUsage` は月の数値だけで残す
- 既知の制限: TTL が sweep より先に open の予約を消すと、月の `reservedJpy` が戻らず過大計上になる（安全側。`docs/TODO.md`）

### 11.4 リリースの記録

- **0.57.0（2026-12-02。ユーザー GO NC-4・法務 NC-3）**: main bb45b87（feat/live-present を fast-forward）。test:unit 549/549・test:rules 1374/1374・test:functions 637/637（deploy の中でも再実行して同数）
  1. Rules + Index: ruleset `b61644ff-5a8c-4551-bb61-c3769b140c93`（03:00:25Z。前 `373e8f1a-ac69-401f-b4bd-53904f7e7e25`）。Index presentRuns（by + createdAt desc）READY 03:04:30Z
  2. functions（mock）: 1 回目は firebase-tools の非対話モードが `PRESENT_JPY_PER_USD`・`PRESENT_STITCH_JPY_PER_SCREEN`（`defineString` の default ''）に値を求めて止まった（何も変わらず）。`.env.afro-cms-4a6ff` に**空の値**で明示（値なし＝AI を呼ばない・on の関門が止める。値はユーザー確認 NC-1 の後）して再実行 → 20 本 Successful（新規 5・更新 15）。worker `presentruntask-00001-xub`・SA afro-cms-ai-worker@・Secret なし・timeout 540・maxInstances 4・concurrency 1。キュー `presentRunTask` RUNNING（maxConcurrentDispatches 4・maxAttempts 1）
  3. **worker の invoker は空で出た（未対応）**: 他の worker と同じく `afro-cms-functions@` にだけ `roles/run.invoker` を付ける（下のコマンド）。付けるまで mock の run も worker が呼ばれず失敗する
  4. Hosting 版 `86d2acee701c57de`（03:18:25Z。前 `86514d75056ed3f5`）。`/`・`/present`・`/login` 200、build-meta internal/off/off、X-Frame-Options DENY
  5. TTL policy 5 件（`expireAt`）ACTIVE 03:23:01Z（`gcloud firestore fields ttls list --project afro-cms-4a6ff`）
  - 同日 ユーザー: invoker を付与（`afro-cms-functions@` だけ）・`STITCH_API_KEY` v1 を作成（03:32）・accessor を `afro-cms-ai-worker@` だけに付与
  6. **mode on**（f5c1426。NC-1 の値 `PRESENT_JPY_PER_USD=160`・`PRESENT_STITCH_JPY_PER_SCREEN=50`）: 関門の出力 `PRESENT_AI_MODE=on PRESENT_RUN_TTL_HOURS=48（params・Secret・TTL policy・法務の関門を通過）`・test:functions 637/637 → 20 本 Successful。worker `presentruntask-00002-jaq` に Secret `ANTHROPIC_API_KEY`(v3)・`STITCH_API_KEY`(v1)（名前と版だけ確認）。callable `startpresentrun-00002-juk` は Secret なし。既存のフラグ internal/off/off 不変。Hosting は変更不要（present の画面フラグは無い）
  - 未実施: live での最初の実行（管理者のブラウザでユーザーが行う）
  - 最初の実行のログ: `gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name=("presentruntask" OR "startpresentrun" OR "submitpresenthearing" OR "retrypresentstage")' --project afro-cms-4a6ff --freshness=10m --limit=50 --format="table(timestamp,severity,resource.labels.service_name,jsonPayload.event,jsonPayload.code)"`
  7. **IAM の追加（2026-12-02。lead-architect・ユーザー OK）**: 本番 1 回目の run が enqueueVariant で `functions/permission-denied`（worker が自分で次の案のタスクを積むため）。追加: `afro-cms-ai-worker@` に `roles/cloudtasks.enqueuer`（プロジェクト）・`afro-cms-ai-worker@` 自身への `roles/iam.serviceAccountUser`（自分を OIDC の SA にする）・Cloud Run `presentruntask` の `roles/run.invoker`。確認（2026-12-02 0.57.1 のデプロイ直後。gcloud projects / iam service-accounts / run services の get-iam-policy）: get-iam-policy で 3 件とも存在、invoker の members は `afro-cms-ai-worker@`・`afro-cms-functions@` だけ。deploy script に IAM の事前確認は無い（`docs/TODO.md`）。戻し: 各 `remove-iam-policy-binding`（worker の後段の enqueue が止まる）
- **0.57.1（2026-12-02。ユーザー GO）**: main a136620。functions（46e39fa）: 関門 `PRESENT_AI_MODE=on`（Secret・TTL・法務 通過）・test:functions 642/642 → 20 本 Successful。worker `presentruntask-00003-toz`（1024Mi。前 `presentruntask-00002-jaq`）・Secret ANTHROPIC_API_KEY(v3)/STITCH_API_KEY(v1)・callable `startpresentrun-00003-kiq`（前 `-00002-juk`）・フラグ internal/off/off 不変。Hosting（a136620）: 版 `cab2dea967aa450c`（05:02:21Z。前 `86d2acee701c57de`）。`/present`・`/login` 200、bundle に秘密なし（AIza は Firebase の公開 Web 設定 1 件だけ）。戻し: Hosting を `86d2acee701c57de` へ・functions は 4c94206 で再デプロイ（または mode off）
  - invoker: `gcloud run services add-iam-policy-binding presentruntask --region asia-northeast1 --member serviceAccount:afro-cms-functions@afro-cms-4a6ff.iam.gserviceaccount.com --role roles/run.invoker --project afro-cms-4a6ff`（戻し: remove-iam-policy-binding）
  - 戻し: functions は mode off で再デプロイ（§11.3）または 46270b9 相当で 5 本を削除（削除はユーザー判断）・Hosting は `86514d75056ed3f5` へ・Rules は `373e8f1a` へ（present の読み取りが消えるだけ）・TTL は `--disable-ttl`

## 12. 診断（改善）の worker `diagnoseSiteTask` の動き方（段階 5〜8。docs/design/LIVE_DIAGNOSIS_AI.md・LIVE_STAGES_5_8_DATA.md §7）

- **本番で基本診断が終わる道**: 開発者・管理者が押す → `requestDiagnosis`（callable。Firestore の予約と `aiDrafts/diagnosis.job`）→ `getFunctions().taskQueue('locations/asia-northeast1/functions/diagnoseSiteTask').enqueue({ projectId, requestId })`（タスク名は `diagnosis:{projectId}:{requestId}` の SHA-256。押下ごとの requestId が世代）→ Cloud Tasks が OIDC（`afro-cms-functions@` の run.invoker）で `diagnoseSiteTask` を呼ぶ → `handleDiagnosisTask`（サイト取得・基本チェック・`AI_DIAGNOSIS_MODE` が off なら AI なし）→ `diagnoses/d{n}-{cycle}` を保存・`job.state` を idle へ。**worker が動かないと job は queued のまま進まない**（予約の期限切れ＝lease で次の押下は通る）
- **ローカル（`npm run emulators` は firestore・auth・functions・**storage**。2026-12-09 から storage を含む）**: Cloud Tasks の実体は無いが、**Functions エミュレータの task queue は enqueue を受けて worker `diagnoseSiteTask` を実際に呼ぶ（[FACT] 2026-12-09 QA で確認）**。ただし worker は外部サイト取得・Anthropic の Secret も要るので、本番相当の通しは `npm run test:functions` の `tests/functions/stg58-improve-diagnosis.test.mjs`（enqueue のペイロードをそのまま worker の本体 `handleDiagnosisTask` へ渡し、エミュレータの Firestore へ保存・再配信で二重にならないことまで確認。Cloud Tasks・外部サイト・Anthropic は Stub）で行う。**Storage エミュレータ無しで Functions エミュレータを起動すると、CMS の配信（DryRun）が Admin SDK の ADC（このPCでは別の本番プロジェクト）で本物の storage.googleapis.com へ出ていた**ため、`functions/src/cms/storageGuard.ts` が `FUNCTIONS_EMULATOR=true` かつ `STORAGE_EMULATOR_HOST` 無しの Storage 利用を throw で止める（`npm run emulators`・`test:functions` は storage を含めて起動する）
- **本番での確認（リリース時）**: ① `gcloud functions list`（または Console）で `diagnoseSiteTask` が asia-northeast1 にある（`tests/functions/region-all.test.mjs` が全エンドポイントを検査）② `gcloud tasks queues list --location asia-northeast1` に `diagnoseSiteTask` のキュー ③ `gcloud run services get-iam-policy diagnosesitetask`（§9.9。`afro-cms-functions@` の invoker）④ 1 回押して `diagnoses` が増え `aiDrafts/diagnosis.job.state` が idle に戻る。止まっているとき: Cloud Logging で `diagnosis.request` の `enqueue_failed` / `enqueue_duplicate`（warn）を見る

### 12.1 2026-12-09 本番反映（R0〜R3）の途中状態と戻し方

- 状態: 同日夜に全工程が完了（CHANGELOG の「R0〜R3 完了」を参照）。下の戻し方はそのまま使える
- 戻し方: Rules は `firebase` で前 ruleset `b61644ff-5a8c-4551-bb61-c3769b140c93` を release（`firestore.rules` を 23fc082 のものに戻して `--only firestore:rules`）。Functions は 23fc082 で `--only functions`（新規関数の削除は `--force` が要るので聞いてから）。Hosting は未反映なので不要（前版 `18d116f8d57fc689`）

## 13. スタジオの手直し（`STUDIO_HTML_IO`。`docs/design/IMPL_PLAN_STUDIO_HTML_IO.md` §2.4 U7・§5）

- **値**（`functions/.env.afro-cms-4a6ff`。未設定・空・不明は **off**）: `off`＝手直しの callable は `disabled`（取り下げだけ通る）／`internal`＝社内（admin・担当）が取り込み・戻す・再承認の依頼ができ、承認は**代理承認だけ**（お客様には見せない）／`on`＝お客様の承認画面にも出る（`STUDIO_AI_MODE=on` も要る）。**`STUDIO_AI_MODE` が off の間は何も動かない**（A-HIO-1）
- **deploy 前の検査**（`checkStudioHtmlIoGuard`。綴り違いは常に止める）: internal・on は ①`STUDIO_AI_MODE` が off でない ②`DATA_RETENTION_DRAFT.md` の印 `STUDIO-HTML-IO-RETENTION:` ③3 callable（`designRefine`・`submitDesignRefine`・`transitionDesignRefine`）が src と lib の index から export されている。**on は加えて** 法務の行 `AI-SCOPE: studio-html-io`（ユーザーの判断の記録。行は今ない＝on は出せない）・Rules のテスト件数 1 以上・失敗 0
- **出す順**: **Rules → functions → hosting**（画面が callable を呼ぶので functions が先。Rules は読み取りの式を足しただけで、先に出しても既存の画面に影響しない）。生成物（`functions/lib`）はビルドし直してから
- **止める・戻す（速い順）**:
  1. `.env.afro-cms-4a6ff` を `STUDIO_HTML_IO=off` にして `--only functions` で再 deploy。以後 import・revert・submit・approve は `disabled`。**取り下げ（withdraw）は off でも通る**（P-21）ので、依頼中（`design.refine.status === 'requested'`）の再承認は**先に画面から取り下げる**のが基本
  2. 依頼した後（R-A4）は、Functions を**前の版へ戻せない**（再承認の依頼が入った版を知らない版では扱えない。IMPL_PLAN §5 戻し方 3.）。戻すときは off ＋取り下げで止める
  3. データ（系列）は消さない（Retain）。見えなくするだけなら 1.
- **監視（HIO-TEST-19。設定は platform）**: 手直しの拒否（`permission-denied`・`resource-exhausted`・`invalid-argument` の `design.refine.*`）が短時間に多発したら WARN
