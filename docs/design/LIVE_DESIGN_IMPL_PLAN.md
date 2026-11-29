# live のデザイン（デザイン要件定義＋3 案×2 画面＋お客様の採用・承認）— 実装計画（XL）

- 日付: 2026-11-29 ／ 作成: lead-architect ／ 状態: **Plan Review r1 changes applied; r2 = diff check only**（r1 = code-reviewer 条件付き承認 [`../reviews/2026-11-29-live-design-plan-review-code.md`](../reviews/2026-11-29-live-design-plan-review-code.md) M-1〜M-4・m-1〜m-7 ／ security-engineer APPROVED WITH CONDITIONS [`../reviews/2026-11-29-live-design-plan-review-security.md`](../reviews/2026-11-29-live-design-plan-review-security.md) H-1・H-2・M-1〜M-7・L-1〜L-4。対応は §13）。レビュー: security-engineer（必須・XL）・code-reviewer（Unit の境界と契約）。**作成者はこの計画を承認しない**（`planning-implementation`）。往復は 2 回まで（残る HIGH は実装後の確認条件へ）
- 依頼: REQ-LIVE-DESIGN-01。入力（正。本書で再導出しない）: 要件 [`LIVE_DESIGN_PLAN.md`](LIVE_DESIGN_PLAN.md)（AC-01〜32・§19 ユーザー決定 N1〜N3・SAFE OQ-S1〜S10）、データ設計 [`LIVE_DESIGN_DATA.md`](LIVE_DESIGN_DATA.md)（E-1〜E-7・末尾の lead 判定は拘束）、AI 設計 [`LIVE_DESIGN_AI.md`](LIVE_DESIGN_AI.md)、脅威モデル [`../reviews/2026-11-29-live-design-threat-model.md`](../reviews/2026-11-29-live-design-threat-model.md)（DS-1〜DS-24・DT-01〜34・RC-1〜7）、影響分析 [`../reviews/2026-11-29-live-design-impact-analysis.md`](../reviews/2026-11-29-live-design-impact-analysis.md)（穴 1〜11・回帰 1〜13・リリース順・末尾の lead 判定は拘束）
- 型: [`LIVE_SITEMAP_IMPL_PLAN.md`](LIVE_SITEMAP_IMPL_PLAN.md)（段 0 → 段 1、U1-0〜INT）。**本書はコードを含まない**
- 画面: **demo と全く同じ**（`src/features/design/*`・`PortalApprovalsPage.tsx` のトップデザイン区画）。差分は役割の出し分けと、demo の部品の中に live の props があるときだけ出す要素（AC-29）
- 出荷の形（本計画の範囲）: **段 0 → 段 1 まで。AI は `AI_DESIGN_MODE=off`・`VITE_FEATURE_AI_DESIGN=off` で出す**（規則の文言だけで依頼・承認ができる＝AC-26）。internal は段 2（削除ジョブ）・法務・spend limit の後（§9）

---

## 1. DECISION（本計画で追加。E-1〜E-7 と影響分析の lead 判定は上位資料が正）

| # | 決定 | 理由 |
|---|---|---|
| Q-1 | **Unit 1（段 0 の Rules と G1 の計測）を最初に行い、G1 の合格を本書に記録するまで他の単位に着手しない**（例外は段 0 の Hosting＝U2-0。段 0 の専用コミットに入るため） | DATA 末尾の lead 判定。代理承認の projects 側の見積 約 750 式が上限 1,000 に近く、外れると fallback ③（承認の callable 化）で U-F1・U2・U4 の契約が変わる |
| Q-2 | G1 の止める規則（§5）: 合格線 ≦ 800 式・余裕 20%。801〜1,000 は fallback ② を当てて再計測、> 1,000 は**全単位を止める**。使ってよい fallback は **② と ③ だけ**（DS-20）。DATA §4.2 ①（分岐の順の入れ替え）・条件の省略・`\|\|` での緩和は不可 | D-21（式予算を理由に認可が弱まる） |
| Q-3 | 共用の純関数は `src/shared/ai/` に**平置き**（使える import は `./` と `../../types/index`・`../../types/aiDraft` だけ。`@/` とそれ以外の `../` は不可＝`gen-ai-shared.mjs:24-27`。スクリプトは改修しない）。demo の `designContext.ts`・`designReq.ts`・`src/data/designs.ts`・`src/data/designRequirements.ts` は**再 export と demo だけの分岐（`sitemapFor` の見本・P1_PRESET・`useDemoOptional`）を残すだけ** | 影響分析 穴 2 の lead 判定 |
| Q-4 | **共用への移動の前に、demo のデザイン画面の SSR sha256 基準値テストを別コミットで入れる**（U-B）。移動（U-S1）と previews の props 化（U-P）はその後の別コミット。基準値は移動前のコミットで取った値を定数として持ち、以後の全コミットで一致を要求する | 影響分析 穴 2・4 の lead 判定・回帰 6 |
| Q-5 | previews（`previews/*Preview.tsx`）は**版の `meta`（palette・fonts・名前）と案ごとに解決済みの `ctx` を props で受けて描く**。描画時に `DESIGN_VARIANTS`・`copyFor`・`paletteFor` を読まない。demo は今と同じ計算結果を同じ props で渡す。`DeviceFrame` は View（props だけ）＋demo の入れ物に分ける | 影響分析 穴 4 の lead 判定・E-3・AC-17 |
| Q-6 | `toDesignVersion`・`designContentHashOf`・`stripBareDomains`（DS-16）も `src/shared/ai/` に置く（U-S2）。サーバー（submit・AI）とクライアント（スタジオの下書き表示・版の検査）が同じ関数を使い、`tests/unit` でエミュレータ無しに検査できる | E-2（表示と依頼の中身の一致）・DT-05・DT-26 |
| Q-7 | `sanitizeText`・`cutUnits` は**移さない**。デザインの AI は `functions/src/ai/sitemapPayload.ts` から import するだけ（AI §8 の [PROPOSAL] は採らない） | サイトマップの経路の差分を 0 にする |
| Q-8 | `dsgnReqOk` の回答の検査は `gen-rules-questions.mjs` の生成区間 `<GENERATED:design>` で作る。**スクリプトは区間 1 つ固定（:16-17・:154-155 の BEGIN/END 定数と「2 つあります」の throw）なので、区間の一覧を持つ形へ改修する。`<GENERATED:requirements>` の出力は 1 バイトも変えない**（改修前後の `firestore.rules` のその区間の sha256 一致をテストで固定）。文字数・制御文字・向き制御の判定は requirements と同じ生成関数を使う。質問の定義は `src/shared/ai/designQuestions.ts`（U-S1 が移す）を正とし、U1-1 は**移動前の `src/data/designRequirements.ts` を読む形で先に作り、U-S1 が読み先を差し替える**（生成の出力は同じであることを `rules:check` で確認） | 影響分析の lead 判定（生成化）。G1 を先に測るため |
| Q-9 | `AI_DRAFT_PURGE_TARGETS` は `['design']` だけで作る（U5・段 2）。サイトマップの削除ジョブは同じ関数の対象に足すだけの別作業（`docs/TODO.md:105` のまま） | サイトマップの挙動を本計画で変えない |
| Q-10 | デプロイの関門は `AI_DESIGN_MODE=internal` でも**削除の配線（`AI_DRAFT_PURGE_TARGETS` に `'design'`・削除関数の export）が確認できなければ止める**。`on` はさらに行 `AI-SCOPE: design`。**検出の本体とテストは U-F2 が全部持つ**（`checkAiLegalClearance(project, {functionsDir, legalFile})` の形。ビルド済みの `functions/lib` を import して export 名と `AI_DRAFT_PURGE_TARGETS` の値を読む＝コメント・fixture・docs の文字列では通らない）。U5 は `purge.ts` と export を足すだけで `deploy-firebase.mjs` を書かない | 影響分析 穴 6 の lead 判定（削除の後でなければ internal にしない）をコードで守る。DS-17 より強い |
| Q-11 | 版の `templateVersion` の初期値は `'dsg-tpl@1'`（U-S2 の定数）。承認済みの版はまだ 1 件も無いので、U-P の props 化で上げない。以後 `previews/*`・`DeviceFrameView` の見た目を変える PR は上げて旧テンプレートを残す（DS-24。INT が PR の確認項目へ） | DATA §9.3 (a) |
| Q-12 | `main` への merge は**段 1 の本番反映の GO まで**（`pages.yml` が demo を公開）。**段 1 を出したら同じ日に `main` へ merge**（サイトマップの前例 `ff9d831`）。merge までは他の作業の Rules デプロイを止める（Runbook §6.3） | 未承認の差分を demo に出さない／branch と main の Rules の差で段 0 の床より前へ戻る事故（D-22）を防ぐ |
| Q-13 | `FloatingDeviceSwitch`・`ScreenToggle`・`PageTabs`・`screenLabelOf` を `DesignStudioPage.tsx`（`useDemo` を import）から demo 非依存の `src/features/design/DesignControls.tsx` へ**移すだけ**（U-P。Wave 2）。`DesignPreviewPage.tsx:8`・`PortalApprovalsPage.tsx:19` の import を同じ単位で張り替え、U3・U4 は import するだけ | U3 ∥ U4 の隠れた依存・live から `useDemo` に届く経路（R-9）を Wave 4 の前に消す |
| Q-14 | `isAnswered`・`validateAnswer`・`answerText`・`MAX_TEXT`・`MAX_LONGTEXT`・`MAX_URL` の純関数を `src/shared/ai/answerValidation.ts` へ移し、`src/features/requirements/validation.ts` は再 export＋`@/data/requirements` に依存する部分（`KEY_QUESTIONS`・`analysisBlockers` ほか）だけを残す（U-S1）。要件定義の回帰を testCmd に入れる | `designAMissing` が demo と同じ判定を共用で使う（UK-7 を同値表でなく同じ関数で閉じる） |
| Q-15 | `design/internal.aiCopy`・`DesignCopy` の型の正は `src/shared/ai/designVersion.ts`（U-S2）。U-F1・U-F2 は import するだけ（別々に定義しない） | 並行する 2 単位の型の食い違い |
| Q-16 | `AI_DESIGN_MODE`・allowlist は `functions/.env.afro-cms-4a6ff` を変えて `deploy-firebase.mjs` で出すだけ。**Console・`gcloud run services update` で直接変えない**（Runbook §6.3）。デプロイ後に `gcloud run services describe` で値を読んで記録 | 関門（Q-10・DS-17）はデプロイ経路でしか走らない（`deploy-firebase.mjs:243-246`） |

## 2. 正誤表（計画が上位資料を読み替えた箇所。qa と実装はこの列を正とする）

| 元 | 元の記述 | 本計画での読み方 |
|---|---|---|
| PLAN §7 | 回答の文字数 200／1,000 | **text 120・longtext 600**（`firestore.rules:76-79`・`validation.ts:5-6`。DATA §0） |
| PLAN §5.1 | q-design-ref は URL を置換して文だけ送る | **送らない**（N3・DS-15） |
| PLAN X-12・AC-19 | 不正な accent | live では Rules の列挙で起きない（DATA §0）。それでも `toDesignVersion` と描画は `^#[0-9A-Fa-f]{6}$` 以外を既定の色にする（DS-13・DT-22） |
| DATA §9.2 | 置き場 `src/shared/design/` | `src/shared/ai/design*.ts`（Q-3）。DS-13・DT-21 の検査対象も同じに読む |
| DATA §9.1 段 1 | Functions を `AI_DESIGN_MODE=internal`＋allowlist で出す | **off**（allowlist は空）。internal は §9 の条件の後 |
| DATA §9.1 段 0 | 戻し先「サイトマップ段 0/1 の ruleset」 | **`a8a91073`（サイトマップ段 1。いまの本番）だけ**。`d318736d`（サイトマップ段 0）へ戻すとサイトマップの書き込みが落ちる |
| DATA §4.2 | fallback ①②③ | **② と ③ だけ**（Q-2・DS-20） |
| 影響分析「変えてはいけない」 | `previews/*` | props の受け方だけ変える（Q-5。出力の sha256 不変を条件に） |
| AI §8 | `sanitizeText` を shared へ | 移さない（Q-7） |
| TM DS-3・DT-05 | 要約 12 キー・ctx 21 キー | **要約 11・ctx 18・meta 6**（security r1 の判定。DATA が正）。形は §3 U-S2 の入れ子つき allowlist。`src/types/index.ts` の demo の `DesignState` を live の要約に使わない。**INT が TM の DS-3・DT-05・DT-27（internal は配線ありのときだけ通る）を直す** |
| TM DT-31 | Secret を持つ関数は worker 2→3 本 | 同じ（要件定義書・サイトマップ・デザインの worker） |
| AC-30 | `designAvailable` 3 か所を true | `LiveProjectDetailPage.tsx:98`・`LiveSitemapPage.tsx:326`（U3）・`PortalApprovalPage.tsx:185`（U4）。`portalSteps.ts`・`BuildFlowNavView.tsx` は変えない |
| エラーコード | — | 競合 `aborted`（details `conflict`）・検査 `invalid-argument`（details `{field, count}`）・前提 `failed-precondition`（`ai-disabled`/`req-not-approved`/`sitemap-not-approved`/`sitemap-version-mismatch`/`design-req-incomplete`/`state`/`job-running`/`archived`/`ai-copy-stale`）・上限 `resource-exhausted`・権限 `permission-denied` |

## 3. 契約（Unit 間で同じものを見る。項目の正は DATA §2）

| 対象 | 契約 |
|---|---|
| 純関数（U-S1。`src/shared/ai/designQuestions.ts`・`designVariants.ts`・`designRules.ts`） | `DESIGN_QUESTIONS`（6 問・A/B・text/longtext）・`DESIGN_VARIANTS`・`OFFERED_DESIGN_IDS`・`personalize`・`copyFor`・`paletteFor`・`firstLevel`・`choosePages`（demo と同じ結果＝AC-18）・`designAMissing(answers) → qid[]`（Q-14 の共用 `isAnswered` を使う）・**`designContextFrom({project:{siteName: string, clientName: string, siteUrl: string\|null, industry, accent?}, hearing, designAnswers, sitemapAfter})`（`siteName`・`clientName`・`sitemapAfter` 必須。`siteUrl` が null なら `domain` は空文字。`sitemapFor`・P1_PRESET・store・demo の既定値 `MINAMO COFFEE`・`minamo-coffee.example.jp` を通らない＝DS-9・D-27・sec M-2）**。demo の `designContextOf` は見本・P1・demo の既定値の分岐を足して `designContextFrom` を呼ぶだけ |
| 純関数（U-S2。`src/shared/ai/designVersion.ts`・`designRedact.ts`） | `DESIGN_TEMPLATE_VERSION='dsg-tpl@1'`・**`DESIGN_CTX_SHAPE`（入れ子つきの形: トップ 18 キー＝siteName・logo・domain・nav・ctaLabel・ctaShort・eyebrow・headline・sub・display（3 要素）・strip・accent・highlights[]{no,title,en,text}・listTitle・items[]{name,note,meta}・coffee・footer・pages[≦2]{key,label,path,lead,blocks[]{title,text},cta}）**・`DESIGN_META_KEYS`（6: label・name・tagline・description・palette（4 要素）・fonts）・`accent` はキー無しで書く（`undefined` を書かない。hash の安定をテストで固定）・`DesignCopy`／`DesignInternalDoc` の型（Q-15）・`toDesignVersion({ctxByVariant, metaByVariant, copySource, basis, revision}) → DesignVersionDoc`（**深い allowlist**。未知キー・`mood`・`brandNote`・`score` を捨てる。色は hex、書体は列挙＝DS-3・DS-13）・`designContentHashOf(doc)`（`canonicalJson`＋sha256。`templateVersion`・`offered`・`variants`・`copySource` を覆う）・`stripBareDomains(text)`（NFKC 後に DS-16 の正規表現 → `[URL]`） |
| 描画（U-P。`src/features/design/DeviceFrameView.tsx`・`previews/*`） | `PreviewProps` に `ctx`（案ごとに解決済み）・`meta`（palette・fonts・名前）。`DeviceFrameView({variant, ctx, meta, screen, device, ...})` は props だけ・`useDemo` なし。demo の `DeviceFrame` は `useDesignContext` から同じ値を作って渡す |
| callable（U-F1。`functions/src/design/**`） | `submitDesign({projectId, expectRevision:int, baseAnswersSeq:int, copy:'ai'\|'rule'}) → {revision, contentHash}`。strictInput（未知キー拒否）。版は**サーバーが記録から組む**（`designContextFrom`＋`internal.aiCopy`（`copy:'ai'` で basis 一致のときだけ）→ `toDesignVersion`）。1 TX で版 `create()`＋承認 submit（actor* はトークンと accounts）＋要約 requested。2 回目は WARN `design.submit.duplicate`。新しい rev は TX 内の事前 rev+1（`expectRevision` は一致検査だけ） |
| AI（U-F2） | `requestDesignCopy({projectId, requestId(UUID v4), regenerate?, replaceCopy?, confirmReplace?: boolean}) → {state:'queued'\|'running'\|'reused', requestId}`／worker `generateDesignCopyTask({projectId, requestId})`。Secret `ANTHROPIC_API_KEY` は worker だけ・SA `afro-cms-ai-worker@`・SDK `maxRetries 0`・`retryConfig.maxAttempts 1`・`onTaskDispatched` の既定の OIDC・invoker を公開しない。書き込み先は定数 `aiDrafts/design`・`design/internal` |
| Rules（U1-0・U1-1） | 段 0: `validProject` に `design`（任意 map）・`projCreateOk` で禁止・`design/{sid}`・`designVersions/{vid}` 全拒否・`apprCreateOk` に `: k == 'design' ? false` を **`: false;` の前の新しい行**に（`firestore.rules:324-327` の既存行は文字どおり）。段 1: `dsgnReqOk`（生成）・`dsgnProjOk`（`siteProjOk` の後ろ）・`dsgnApprOk`（同じ行を差し替え。submit は常に拒否）・`design/{sid}` get・`designVersions/{vid}` get/list（DS-1 の式） |
| live の hooks（U2。純関数は `src/live/design.ts`＝React・Firebase を import しない／hooks は `src/live/repositories.tsx`。サイトマップ `sitemap.ts:7`・`repositories.tsx:649,732` の型。`liveProjectView` は **7 番目の引数（任意）** に design 要約を足し、既存の呼び出し 5 か所は変えない） | `useLiveDesign(pid) → {summary, requirements?, internal?, aiDraft?, version?, approvedVersion?, sitemapVersion?, loading, error}`（**お客様は版文書だけ**。requirements・internal・aiDrafts を購読しない）／`useLiveDesignActions(pid) → saveAnswers(answers, openedEditSeq)・submit({expectRevision, baseAnswersSeq, copy})・withdraw(note)・reopen(note)・approve(shown:{revision, contentHash, variant})・proxyApprove(shown, note)・requestCopy({regenerate, replaceCopy, confirmReplace})`。失敗の形はサイトマップと同じ（`DesignConflictError`・二重承認は WARN で成功扱い） |
| 部品のデータ源（U3・U4） | `DesignSource`（上の値と操作＋`role`・`canEdit`・`canProxy`・`aiEnabled`・`copySource`）。**props が無ければ従来どおり DemoStore**（`useDemoOptional()`）。live は View だけを import |
| 型（U2-0。`src/types/index.ts`） | `ApprovalLog.kind` に `'design'`。変えたら `npm run ai:gen` → `ai:check` |

## 4. 単位（Write Scope／Test Scope は重ならない。これ以外は書かない）

testCmd はエミュレータを使わない（Rules・Functions のエミュレータテストは親が §4.1 の 2 か所で 1 回ずつ回す）。`UNIT` = `node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test`。

| Unit | 担当・規模・見積 | Write Scope | Test Scope（新規・追加） | 内容・AC／DS／穴 | testCmd |
|---|---|---|---|---|---|
| **U1-0** 段 0 Rules | database-engineer・S・0.5 人日 | `firestore.rules`（段 0 の 4 箇所だけ）・`tests/rules/design.test.mjs`（新規。段 0 の部分）・`tests/rules/fixtures.mjs`（末尾に追加だけ） | `design.test.mjs`: `stage0 design key keeps basic edit/archive/assign`・`stage0 create with design denied`・`stage0 basic branch cannot write design`・`stage0 design subcollections denied`・`stage0 kind design approvals denied`・`stage0 schedule+sitemap flows unchanged` | §3 Rules 段 0。AC-31（一部）・DS-7・DS-21・穴 11・回帰 2・DT-33。既存分岐の `ch.hasOnly` に `design` を入れない | `npm run rules:check` |
| **U2-0** 段 0 Hosting | frontend-engineer・S・0.5 人日 | `src/live/model.ts`（`approvalKindOf`・`approvalLogFrom`・`keyOf` だけ）・`src/types/index.ts`（kind だけ）・`functions/src/ai/shared/`（`ai:gen` の出力だけ）・`tests/unit/liveDesignHistory.test.mjs`（新規）・`tests/unit/liveSitemapHistory.test.mjs`（**:21・:59 の未知 kind の例を `'build'` に替える 2 行だけ**） | `liveDesignHistory`: `kind design reads as design`・`label トップデザイン（第N版）`・`countsAsLastCheck excludes design`・`keyOf separates design r1 from requirements r1`・`missing kind stays requirements`・`unknown kind build stays unknown` | 穴 1・回帰 1・DS-7・OQ-I5・AC-31（履歴） | `npm run typecheck` ／ `npm run ai:check` ／ `UNIT tests/unit/liveDesignHistory.test.mjs tests/unit/liveSitemapHistory.test.mjs tests/unit/liveScheduleHistory.test.mjs` |
| **U1-1** 段 1 Rules＋**G1** | database-engineer・M・1.5 人日 | `firestore.rules`（段 1 の分岐）・`scripts/gen-rules-questions.mjs`（`<GENERATED:design>` の区間を足すだけ。requirements の出力は不変）・`src/data/designRequirements.ts`（:8 のコメントだけ）・`tests/rules/adminRights.test.mjs`（OPS と TEST-09 PATHS に追加だけ）・**`tests/rules/fixtures.mjs`（末尾に `designSeed`・`dsgnApproveBatch` 等を追加だけ）**・`tests/unit/genRulesQuestions.test.mjs`（新規）・本書 §1 と `LIVE_DESIGN_DATA.md` §4（計測値だけ） | `adminRights` TEST-09 PATHS: `design save answers`・`design client approve (projects/approvals)`・`design proxy approve (projects/approvals)`・`design withdraw`・`design reopen`／`genRulesQuestions`: `requirements section byte-identical (sha256)`・`design section generated from DESIGN_QUESTIONS`・`two sections parsed` | §5 を測ってから他を始める（Q-1・Q-2）。DS-1・DS-2・DS-5・DS-6・DS-8・DS-12（editSeq）・DS-20・穴 11・Rules 生成化の lead 判定・回帰 3・code m-2 | `npm run rules:check` ／ `npm run typecheck` ／ `UNIT tests/unit/genRulesQuestions.test.mjs`（G1 はエミュレータ＝親が実行） |
| **U-B** demo SSR 基準値 | qa-engineer・S・0.5 人日 | `tests/unit/designDemoSame.test.mjs`（新規。**移動前のコミットで取った sha256 を定数に**） | 同ファイル: Studio（サイトマップ未承認／要件未完／3 案）× admin・dev、Requirements（未承認・承認後）、Preview（3 案×2 画面×3 端末）、Present・PetitResult、previews 3 案×2 画面、ポータルのトップデザイン区画（選択前・承認後） | Q-4・回帰 6・AC-32。**本単位のコミットにプロダクションコードの差分を入れない** | `UNIT tests/unit/designDemoSame.test.mjs tests/unit/sitemapDemoSame.test.mjs tests/unit/portalSitemapDemoSame.test.mjs` |
| **U-S1** 共用へ移す | frontend-engineer・M・1.0 人日 | `src/shared/ai/designQuestions.ts`・`designVariants.ts`・`designRules.ts`（新規）・`src/features/design/designContext.ts`・`designReq.ts`（本体を import／再 export に置換。demo だけの分岐は残す）・`src/data/designs.ts`・`src/data/designRequirements.ts`（再 export だけ）・**`src/shared/ai/answerValidation.ts`（新規）・`src/features/requirements/validation.ts`（純関数を再 export に置換だけ。Q-14）**・`scripts/gen-rules-questions.mjs`（読み先の差し替えだけ。出力は同じ）・`functions/src/ai/shared/`（生成物）・`tests/unit/designRules.test.mjs`（新規） | `designRules`: `designContextFrom equals demo designContextOf for all demo projects`・`choosePages same as demo (AC-18)`・`designAMissing equals demo designBlockers (isAnswered の空白・配列を含む)`・`live entry never uses sitemapFor/P1_PRESET`・**`live entry has no demo literals (MINAMO / minamo-coffee / p1 preset)`・`clientName fallback same as demo`・`siteUrl null → empty domain`**・`accent invalid falls back (AC-19)`・`gen-rules-questions output unchanged`・`answerValidation re-export same results as before` | Q-3・Q-14・sec M-2・code M-3・穴 2・回帰 6・8・AC-18・AC-19・AC-32・DS-9。U-B が緑のまま | `npm run typecheck` ／ `npm run ai:check` ／ `npm run rules:check` ／ `npm run build` ／ `UNIT tests/unit/designRules.test.mjs tests/unit/designDemoSame.test.mjs tests/unit/genRulesQuestions.test.mjs tests/unit/reqDocCatalog.test.mjs tests/unit/reqDocView.test.mjs tests/unit/reqDocEditMemo.test.mjs tests/unit/reqDocTemplateText.test.mjs tests/unit/reqDocU4Review.test.mjs`（要件定義の回帰。Rules の requirements の検査は test:rules） |
| **U-P** previews の props 化＋DesignControls | frontend-engineer・M・1.0 人日 | `src/features/design/previews/*.tsx`・`src/features/design/DeviceFrame.tsx`・`src/features/design/DeviceFrameView.tsx`（新規）・**`src/features/design/DesignControls.tsx`（新規。Q-13）・`DesignStudioPage.tsx`（4 部品を取り除き import に替えるだけ）・`DesignPreviewPage.tsx`・`src/features/portal/PortalApprovalsPage.tsx`（import の行だけ）** | `designDemoSame`（U-B。変えない）・`tests/unit/designPreviewProps.test.mjs`（新規）: `previews render from props only`・`no DESIGN_VARIANTS/copyFor/paletteFor import in previews`・`DeviceFrameView has no useDemo`・**`DesignControls has no useDemo`・`non-hex palette/accent in props → default colour, no url( in markup`・`unknown font → default font`** | Q-5・Q-13・code M-1・sec M-3・穴 4・E-3・UK-2・AC-17・DS-13（style に版の値で url() を作らない） | `npm run typecheck` ／ `npm run build` ／ `UNIT tests/unit/designPreviewProps.test.mjs tests/unit/designDemoSame.test.mjs` |
| **U-S2** 版と除去の純関数 | backend-engineer・S・0.5 人日 | `src/shared/ai/designVersion.ts`・`src/shared/ai/designRedact.ts`（新規）・`functions/src/ai/shared/`（生成物。U-S1 の後）・`tests/unit/designVersion.test.mjs`・`tests/unit/designRedact.test.mjs`（新規） | `designVersion`: `deep allowlist keys exact (ctx 18/meta 6/basis 6)`・**`nested unknown keys dropped (pages[0].blocks[0].secret, highlights[0].x)`・`array caps (pages 3 → 2, display 4 → 3, palette 5 → 4)`・`accent absent key keeps hash stable`**・`unknown/mood/brandNote/score dropped`・`canary in answers not in version JSON`・`accent/palette non-hex and unknown font rejected`・`offered equals constant exactly`・`hash changes per visible field`／`designRedact`: DT-26 の 5 件＋`1.2.3` 不変・`redactText existing tests unchanged` | Q-6・DS-3・DS-13・DS-16・DS-24・DT-05・DT-22・DT-26・TM の「12/21 キー」の突き合わせ | `npm run ai:check` ／ `UNIT tests/unit/designVersion.test.mjs tests/unit/designRedact.test.mjs` |
| **U1-2** 段 1 Rules テスト | database-engineer・M・1.5 人日 | `tests/rules/design.test.mjs`（段 1 の部分を追加）・`tests/rules/mutation.test.mjs`（**追加だけ**。:347・:440 のアンカーは再利用しない）・**`tests/rules/fixtures.mjs`（末尾に追加だけ。U1-1 の後）** | `design.test.mjs`: DT-01〜03・DT-06（Rules）・DT-08〜16（Rules 分）・DT-18（Rules 分）・DT-33・**`dsgnReqOk rejects 121/601 chars, C0, U+202E, unknown qid`・`dsgnReqOk answerMeta byUid/at forged rejected`・`savedByName forged rejected`・`dsgnReqOk uses same generated validator as requirements`**／`mutation`: `dsgn variant check`・`dsgn E-6 sitemap premise`・`dsgn contentHash equality`・`dsgn proxy/actorRole forced`・`dsgn archived before/after`・`dsgn summary diff allowlist (revision/contentHash/sitemapRevision)`・`dsgn submit always false`・`design subcollections opened to isAdmin`・`dsgnReqOk status gate` | DS-1・DS-5〜DS-8・DS-21・回帰 2・4・AC-01〜03・AC-08〜14（Rules 部分） | `npm run rules:check`（本体はエミュレータ＝親） |
| **U-F1** submit の callable | backend-engineer・M・1.5 人日 | `functions/src/design/**`（新規: `submit.ts`・`common.ts`・`index.ts` の factory）・`tests/functions/design-submit.test.mjs`（新規） | `design-submit`: **`authz matrix (DT-01/DT-02)`（担当外・協力会社・他案件のお客様・未ログイン・disabled・email 不一致・email_verified=false の 7 種を拒否、admin 担当外・担当は許可。件数記録）**・AC-05〜07・AC-13（submit）・AC-14・AC-15・AC-17（承認後に accent・siteName・サイトマップを変えても版が同じ）・AC-20（偽の本文・偽の版番号）・DT-15〜18（Functions 分）・`strictInput unknown keys`・`copy ai stale → ai-copy-stale`・`copy rule never AiBadge`・`assertCanEdit on TX snapshot (担当解除・archived)`・`details/log carry codes only (DT-34)`・`rev 51 rejected`・`duplicate WARN` | DS-2・DS-3・DS-8・DS-10・DS-12・DS-22・E-2・E-3・E-4・E-7・UK-3 | `npm run build:functions`（本体はエミュレータ＝親） |
| **U-F2** AI 文言＋フラグの配線 | ai-engineer・L・2.5 人日 | `functions/src/ai/` 新規 6 ファイル（`designPayload.ts`・`designCopySchema.ts`・`designCopyPostprocess.ts`・`generateDesignCopy.ts`・`designRequest.ts`・`designTask.ts`）・`functions/src/ai/prompts/PRM-DSGN-001.ts`・`quota.ts`（`QuotaScope 'design'`・`userDayKey`・`scopeCaps` を **never 検査つきの switch** に）・`request.ts`（refund の scope の型を揃えるだけ。:175・:186）・`limits.ts`（`AI_QUOTA_DESIGN`・`AI_MAX_TOKENS.design`・`DESIGN_AI_LIMITS` の追加だけ）・`flags.ts`（`AI_DESIGN_MODE`・`AI_DESIGN_PROJECT_ALLOWLIST`・`readDesignFlags` の追加だけ）・**`functions/.env.afro-cms-4a6ff`（`AI_DESIGN_MODE=off`・allowlist 空。flags.ts と同じコミット）**・`functions/src/ai/index.ts`（`makeAiFunctions` に並べる）・`scripts/deploy-firebase.mjs`（`checkAiLegalClearance` に design の関門と**削除配線の検出の本体（Q-10。`functions/lib` を import）**・`checkLiveAiFlag`・`checkBuiltAiFlag` に design の分岐を**追加だけ**）・`src/vite-env.d.ts`・`vite.config.ts`（buildMeta `aiDesignFlag`）・`.env.example`（追加だけ）・`tests/functions/ai-design-request.test.mjs`・`ai-design-worker.test.mjs`・`ai-design-quota.test.mjs`・`ai-design-payload.test.mjs`（新規）・`tests/functions/ai-flow.test.mjs`・`workerServiceAccount.test.mjs`・`tests/rules/deploy-guard.test.mjs`・`deploy-build.test.mjs`（**追加だけ**） | **`ai-design-request`: `authz matrix (DT-01/DT-02)`・`strictInput unknown keys`・`requestId not UUID v4 → invalid-argument`／`ai-design-worker`: `role revoked between request and run → discard+refund`／`ai-design-payload`: `prompt forbids evaluation/insult/internal matters (snapshot)`**・AC-20〜27・DT-17（AI 分）・DT-19・DT-23〜25・DT-27〜31・DT-34・回帰 5・9・12（要件定義書・サイトマップの payload スナップショット不変）・`deploy-guard`（fixture の `functionsDir`。H-2・M-7・DT-27）: `design off in real env (:138 の型)`・`off → pass (wiring 無しでも)`・`internal + wiring → pass`・`internal + commented-out target → reject`・`internal + target but no export → reject`・`on + AI-SCOPE: design + wiring → pass`・`on + line + no wiring → reject`・`on + requirements clearance file only → reject`・`design-copy / code block / sitemap-only rejected`・`VITE_FEATURE_AI_DESIGN unset or mismatch rejected` | AI 設計 §1〜§7。DS-2・DS-4（プロンプト）・DS-8・DS-10・DS-12・DS-14〜DS-19・DS-22・穴 3・9・10。payload と出力の両方に `stripBareDomains`（U-S2）。サイトマップの経路は import するだけ（Q-7） | `npm run build:functions` ／ `npm run typecheck` ／ `node --test tests/rules/deploy-guard.test.mjs tests/rules/deploy-build.test.mjs` |
| **U2** live のデータ層 | frontend-engineer・M・1.5 人日 | `src/live/design.ts`（新規）・`src/live/model.ts`（`toProject` の design 要約・段階と進捗だけ。U2-0 の後）・`src/live/projectView.ts`（design 要約と `approvalRequests` の design＝穴 5）・`src/live/repositories.tsx`（hooks）・`src/live/dashboard.ts`・`src/live/LiveShell.tsx`（:63 のログアウト時の保存にデザインの回答＝穴 7）・`tests/unit/liveDesign.test.mjs`（新規） | `liveDesign`: `client subscribes versions only (DS-1)`・`approve sends shown revision/contentHash/variant (AC-09)`・`stale shown → reload message`・`sitemap reopened blocks approve/submit (AC-15)`・`approved then sitemap changed → note derived (AC-16)`・`clientStatus/approvalSteps design waiting→approved (回帰 10)`・`logout flushes design answers (回帰 11)`・`proxy uses cleanProxyNote/proxyVersionOk` | DS-5・DS-6・DS-12（クライアント側）・穴 5・7・AC-09・AC-15・AC-16・AC-30（データ） | `npm run typecheck` ／ `UNIT tests/unit/liveDesign.test.mjs tests/unit/liveDashboard.test.mjs tests/unit/adminProxyApproval.test.mjs` |
| **U3** アフロ側の画面 | frontend-engineer・L・2.0 人日 | `src/features/design/DesignRequirementsPage.tsx`・`DesignStudioPage.tsx`（View＋demo の入れ物に分割。新規 `DesignRequirementsView.tsx`・`DesignStudioView.tsx`）・`src/live/pages/LiveDesignRequirementsPage.tsx`・`LiveDesignStudioPage.tsx`（新規）・`src/live/pages/LiveProjectDetailPage.tsx`（:98 true・次の作業）・`src/live/pages/LiveSitemapPage.tsx`（:326 の値だけ）・`tests/unit/liveDesignUi.test.mjs`・`tests/unit/designXss.test.mjs`（新規） | `liveDesignUi`: P-1・P-2 の状態一覧（PLAN §15）・`AI button only when aiEnabled`・`AiBadge only copySource ai (AC-28)`・`no 全ページ構築 in live (OQ-S6)`・DS-4／DS-15 の注意書きと依頼の確認文（DT-07）・`proxy needs variant+note, shows 代理 (DS-11)`・`archived read only`／`designXss`: DT-20（3 案×2 画面・スタジオ）・DT-21（**対象を列挙: `src/features/design/**`・`src/shared/ai/design*.ts`・`src/live/pages/LiveDesign*.tsx`・`src/features/portal/PortalApprovalParts.tsx`・`DeviceFrameView.tsx`／検査語 `dangerouslySetInnerHTML`・`innerHTML`・`srcDoc`・版の値の `href={`・`src={`・`url(`／0 件かつ検査ファイル数 > 0**）・**`live design pages import graph never reaches useDemo(`（code m-7）・`proxy by same requester shows 依頼と同じ人`（L-2）・`withdraw/reopen note shows この理由はお客様に見えます`（L-3。既存の部品を使う）** | AC-01（画面）・AC-06（理由の文言）・AC-08・AC-12・AC-27〜30・DS-4・DS-11・DS-13・DS-15・穴 8（live は demo のページを import しない） | `npm run typecheck` ／ `npm run build` ／ `UNIT tests/unit/liveDesignUi.test.mjs tests/unit/designXss.test.mjs tests/unit/designDemoSame.test.mjs tests/unit/sitemapDemoSame.test.mjs` |
| **U4** ポータル・全画面プレビュー・履歴 | frontend-engineer・M・1.5 人日 | `src/features/portal/PortalApprovalsPage.tsx`（トップデザイン区画を切り出して呼ぶだけ）・`src/features/portal/PortalApprovalParts.tsx`（`DesignApprovalSection` を**追加だけ**。props だけ）・`src/features/design/DesignPreviewPage.tsx`（View＋入れ物。新規 `DesignPreviewView.tsx`）・`src/live/pages/LiveDesignPreviewPage.tsx`（新規）・`src/live/pages/PortalApprovalPage.tsx`（:185 true・区画）・`src/features/projects/ApprovalHistory.tsx`（design の note 表示だけ）・`tests/unit/livePortalDesign.test.mjs`（新規） | `livePortalDesign`: `radiogroup select then approve (AC-10)`・`no variant → 案を 1 つ選ぶと承認できます`・`版番号・調整中（前回承認版）・サイトマップを調整中です`・`preview other project/unknown id → same empty state, no siteName in DOM (DT-04)`・`design=evil → default`・`mode=site not in live`・`XSS in portal/preview static markup (DT-20)`・`history withdraw/reopen note via csvCell`・`portal design step waiting after request (AC-30)`・**`portal/preview import graph never reaches useDemo(`（m-7）・`proxy same requester label`（L-2）** | AC-02（画面）・AC-04・AC-09・AC-10・AC-11（表示）・AC-29・AC-30・DS-1（お客様は版だけ）・DS-6・DS-9・DS-11・DS-13 | `npm run typecheck` ／ `npm run build` ／ `UNIT tests/unit/livePortalDesign.test.mjs tests/unit/portalSitemapDemoSame.test.mjs tests/unit/designDemoSame.test.mjs` |
| **INT** 統合 | lead-architect・M・1.0 人日 | `functions/src/index.ts`（3 関数の export）・`src/live/LiveApp.tsx`（`/ai-studio/design`・`/ai-studio/design/requirements`・`/dev/design`・`/dev/design/requirements`・`/design-preview`）・`tests/unit/liveNoDemoStore.test.mjs`（入口に新しい live 画面 4 つを**追加だけ**＝回帰 7）・`tests/unit/liveNav.test.mjs`（件数が変わる場合だけ）・`scripts/seed-emulator.mjs`（種の追加だけ）・`docs/CHANGELOG.md`・`docs/operations/RUNBOOK_FIREBASE.md`（§6.3。Q-16 の Console 禁止・Q-12 の merge と Rules デプロイの停止・worktree での段 0 ビルド）・`docs/TODO.md`・本書 §1・**TM の DS-3・DT-05・DT-27 の訂正（§2）** | 全テスト（§7）。emulator UI の確認 | 上部ナビ・ポータルのナビは足さない。`docs/TODO.md` に: サイトマップ payload の裸のドメインの漏れ（DS-16 の横展開。範囲外）・LEGAL・床 ID・spend limit・allowlist の記録・段 2・`templateVersion` の PR 確認項目（DS-24）・スコアは固定値（OQ-S5） | `npm run typecheck` ／ `npm run build` ／ `npm run build:live` ／ `npm run build:emulator` ／ `npm run build:functions` ／ `npm run ai:check` ／ `npm run rules:check` ／ `npm run test:unit` ／ `node scripts/ai-verify.mjs` |
| **U5**（段 2）削除ジョブ | backend-engineer・M・1.0 人日 | `functions/src/ai/purge.ts`（新規。`AI_DRAFT_PURGE_TARGETS = ['design']`）・`firestore.indexes.json`（fieldOverride の追加だけ）・`tests/functions/ai-design-purge.test.mjs`（新規）。INT の後に `functions/src/ai/index.ts`（export だけ）。**`scripts/deploy-firebase.mjs` は書かない**（検出は U-F2。sec H-2・code m-5） | DT-27（配線あり→通る）・T-07（時刻を進めて承認済み・期限超えの generated だけ消える） | DS-17・DS-23・穴 6・Q-9。保存日数は法務の結論（定数を置かない）。**今回のリリースに含めない（実装とテストまで）** | `npm run build:functions` |

**見積の合計**: 段 0〜段 1（U1-0〜INT）**17.0 人日**（r1 で U-P を +0.5）＋U5 1.0 人日＝**18.0 人日**。レビュー 1 回＋修正 1 回に別途 約 2 人日 [INFERENCE: サイトマップ（同型・Unit 数 11）の実績に近い規模]。最も重いのは U-F2（2.5）・U3（2.0）。

### 4.1 順番と依存

```
[Wave 0] U1-0 ∥ U2-0 → 段 0 の専用コミット（専用ブランチ）→ **親が段 0 のコミット上で npm run test:rules を 1 回**（code M-4a）→［段 0 を出せる状態］（デプロイはユーザー GO 後）
[Wave 1] U1-1（段 1 Rules の下書き＋G1）→ 親が npm run test:rules を 1 回（G1・段 0 の回帰）→ §1 に結果を記録
         ── G1 合格まで以下に着手しない（Q-1）。外れたら §5 の止める規則 ──
[Wave 2] U-B（基準値コミット）→ U-S1（移動コミット）→ U-P ∥ U-S2      ／ 並行: U1-2
[Wave 3] U-F1 ∥ U-F2 ∥ U2         （U-F1・U-F2 は U-S1・U-S2 の後。U2 は U2-0 の後・§3 の契約で先行）
         → **INT-a（親）: functions/src/index.ts に 3 関数を仮 export（INT の Write Scope の前倒し）→ 親が npm run test:functions を 1 回**（code M-4b。test-functions.mjs:57 はファイルで絞れない）
[Wave 4] U3 ∥ U4                  （U-P・U2 の後）
[Wave 5] INT → 親が npm run test:rules と npm run test:functions を 1 回ずつ（最終） → レビュー（同時に 1 回）→ 統合 → 修正 1 回
[後段]   U5（段 2。今回はテストまで）
```

- コミットの切れ目（別コミット必須）: ① 段 0（U1-0＋U2-0）② U1-1 ③ **U-B（テストだけ）** ④ **U-S1（移動だけ）** ⑤ U-P。以降は Unit ごと
- 並行は最大 3 本（`/parallel-dev` の単位）。Unit ごとに worktree。生成物 `functions/src/ai/shared/` は `ai:gen` の出力で、同じ Wave に書く Unit を 1 つにしてある（Wave 2 は U-S1 → U-S2 の順）
- `liveNoDemoStore.test.mjs` は INT だけが書く（U3 ∥ U4 の重なりを無くすため）。代わりに U3・U4 は自分のテストで import 経路の検査を持つ（code m-7）
- `DesignStudioPage.tsx` は U-P（4 部品の取り出し）→ U3（分割）の順。`DesignPreviewPage.tsx`・`PortalApprovalsPage.tsx` は U-P（import 行）→ U4 の順（重ならない）
- `tests/rules/fixtures.mjs` は U1-0 → U1-1 → U1-2 の順に末尾追加だけ

## 5. 計測ゲート G1（Rules の式数。UK-1・DT-32・DS-20）

| 経路（最大 payload: 回答 6 問を上限まで・note 200 字・actor* 最大長） | 読む文書（get/getAfter） | 合格 |
|---|---|---|
| 回答の保存（`dsgnReqOk` create／update。answerMeta 6 問ぶん） | accounts・案件 | **≦ 300 式**（DATA §4.1） |
| お客様の承認（projects 側: 要約 7 キー＋E-6／approvals 側: `contentHash == get(designVersions/r{rev}).contentHash`・`variant in offered`・existsAfter） | accounts・案件・版文書・承認文書（getAfter） | ≦ 800 式・余裕 20%・**参照は `exists` の残り ≥ 1（emulator で実測。`adminRights.test.mjs:362,391` と同じ判定）** |
| **代理承認**（同上＋proxy・note・actorRole・approvedVia。**見積 約 750 式＝最も重い**） | 同上 | 同上 |
| 取り下げ（requested→draft＋withdraw note） | accounts・案件・承認文書 | 同上 |
| やり直し（approved→draft＋reopen note） | 同上 | 同上 |
| 回帰: 既存の TEST-09 PATHS（スケジュール 8 経路・サイトマップ 4 経路） | — | 既存の k 以上（`adminRights.test.mjs:365`・:388-392。段 0 の追加で増えていない） |

- 方法は `adminRights.test.mjs` TEST-09（pad で通る最大 k を数える）に PATHS を追加。結果（式数・k・余裕）を本書 §1 と DATA §4 に記録
- **止める規則**:
  - 全経路 ≦ 800・余裕 20% 以上 → 合格。Wave 2 へ
  - 801〜1,000 の経路がある → **fallback ②**（`a.variant in ['minimal','creative','premium']` の定数比較。条件: U-S2 の `offered equals constant exactly` テストで `toDesignVersion` が `offered` を定数と完全一致で書くことを固定）を当てて再計測。なお > 800 なら停止し、lead-architect が ③ を判断（ユーザーへの説明を伴う）
  - **> 1,000 の経路がある → 全単位を止める**。選べるのは ② と ③ だけ
  - **③（承認の callable 化）を選ぶ場合**: 本人の承認は本人のトークン（caller が `clientOf` のときだけ `side:'client'`）、DT-08〜12 の DENY 表を Functions 単体へ全件移植、Rules の approvals create の design 分岐は false。U-F1・U2・U4 の契約（§3）を改訂し、本計画を r2 として Plan Review をやり直す
  - **不可**: 分岐の順の入れ替え（DATA §4.2 ①）・E-6・archived の事前事後・existsAfter の相互照合・proxy/side/actorRole・revision/hash の等式を省く・条件を `||` で緩める（DS-20）
- fallback を使ったときは DT-08〜12 が同じ件数で緑であることを記録する

## 6. 変更しない部分（Do Not Change。触れたら計画違反）

- **demo の挙動**: 画面・DOM・文言・DemoStore・reducer・`designContext.ts` の規則（業種の英字見出し・CV からの CTA・`sitemapFor` の見本・P1_PRESET）・`src/data/designs.ts` の値（固定スコア含む）・`src/data/designRequirements.ts` の 6 問・demo の承認前の選択保存（`selectDesign`）。**移すだけ・props で渡すだけで、SSR sha256 は U-B の基準値と一致**。demo の build は Firebase 非依存のまま
- **既存の Rules**: `firestore.rules:324-327` の既存行の文字列・`projUpdateOk`・`consultOk`・`schedProjOk`・`siteProjOk` の本体と評価順・`<GENERATED:requirements>` の出力・既存の変異テストのアンカー（`mutation.test.mjs:347`・`:440`）と TEST-09 の既存 PATHS・`aiDrafts/{did}` の Rules。approvals・`designVersions` は追記のみ（update/delete は admin も false）
- **AI の既存経路**: `quota.ts` の要件定義書 `{day}:{uid}`・サイトマップ `sitemap:{day}:{uid}` の鍵と上限・`aiUsage` の 4 項目と `merge:false`（:9）・`readUsage`・`AI_QUOTA.globalPerMonth`。`limits.ts`・`flags.ts` の既存の値と param。`redact.ts`・`sanitizeText`・`cutUnits`（import だけ）。要件定義書・サイトマップの callable・worker・payload（スナップショット不変）。`AI_REQUIREMENTS_MODE`・`AI_SITEMAP_MODE` の意味。`checkAiLegalClearance` の既存 2 判定（`deploy-firebase.mjs:154-158`）。`request.ts` の reservedDay の二重 enqueue（`docs/TODO.md` の LOW。別の単位）。**ただし全体 200 回/月と Anthropic 月 $20 は N2 によりデザインとも共用**（意図した変化。CHANGELOG・Runbook に明記）
- `approvalKindOf` の「kind 無し＝要件定義書」（`model.ts:338`）・`countsAsLastCheck`（:328）・`portalSteps.ts`・`BuildFlowNavView.tsx`（値を渡すだけ）・`src/live/proxyApproval.ts`（呼ぶだけ）・`LiveRequirementsPage.tsx`・`LiveSchedulePage.tsx`・`src/live/schedule.ts`・`src/live/sitemap.ts`・`clientStatus.ts` の lastLog の意味
- サイトマップの Rules・callable・AI・削除ジョブの対象（Q-9）・裸のドメインの漏れ（TODO への起票だけ）
- `firestore.indexes.json` は段 1 で変えない（U5 の段 2 だけ）。`gen-ai-shared.mjs`（Q-3）。`prototypes/ai-design-eval`（本番から参照しない）
- **AI の出荷値**: `functions/.env.afro-cms-4a6ff` の `AI_DESIGN_MODE=off`・allowlist 空、live ビルドの `VITE_FEATURE_AI_DESIGN=off`。§9 の条件の前に変えない
- 依存の追加なし（見込み）。`main` への merge（段 1 の本番反映の GO まで。反映した日に merge。Q-12）

## 7. テスト（AC・DT → 置き場。件数は着手前に基準を**実行して**取り TASK に記録）

| 種別 | ファイル | 対応 |
|---|---|---|
| rules emulator | `tests/rules/design.test.mjs` | AC-01〜03・AC-05（Rules）・AC-08〜14・AC-15（承認）・AC-31・DT-01〜03・DT-06・DT-08〜16・DT-18・DT-33。段 0 の部分は U1-0 で先に |
| rules emulator（既存へ追加） | `adminRights.test.mjs`（TEST-09）／`mutation.test.mjs`／既存全ファイル無変更 | G1（DT-32）／DT-14（変異）／AC-31・回帰 2〜4（件数記録） |
| functions emulator | `design-submit`・`ai-design-request`・`ai-design-worker`・`ai-design-quota`・`ai-design-payload`（＋`ai-flow`・`workerServiceAccount` に追加） | **DT-01・DT-02（Functions 分。H-1）**・AC-05〜07・AC-13・AC-14・AC-17・AC-20〜27・DT-15〜19・DT-23〜25・DT-28〜31・DT-34・回帰 5・12・13 |
| unit（node test。エミュレータ無し） | `deploy-guard`・`deploy-build`（追加） | **DT-27（全行＋Q-10 の両方向）**・Q-10・回帰 9・穴 9・10 |
| unit | `designDemoSame`（U-B）・`designRules`・`designPreviewProps`・`designVersion`・`designRedact` | AC-17〜19・AC-32・DT-05・DT-22・DT-26・回帰 6・8 |
| unit | `liveDesignHistory`・`liveDesign`・`liveDesignUi`・`designXss`・`livePortalDesign` | AC-09〜11・AC-15・AC-16・AC-23・AC-28〜30・DT-04・DT-07・DT-09（表示）・DT-20・DT-21・回帰 1・10・11 |
| 既存 unit（無変更で緑。例外は U2-0 の 2 行） | `liveNoDemoStore`（INT が入口を追加）・`liveNav`・`adminProxyApproval`・`liveDashboard`・`liveSchedule*`・`liveSitemap*`・`sitemapDemoSame`・`portalSitemapDemoSame`・`sitemapXss` | 回帰 |
| emulator UI（Chrome。使えなければ「未検証」） | `npm run emulators`＋`seed:emulator`＋`dev:emulator` | AC-04・AC-29（demo とのスクリーンショット比較: P-1〜P-6）・X-5／X-6（2 タブ）・X-7／X-8（サイトマップ再計画）・UK-3 の再現 |
| 検査 | `typecheck`・`build`・`build:live`・`build:emulator`・`build:functions`・`ai:gen`→`ai:check`・`rules:check`・`node scripts/ai-verify.mjs` | 成功・差分なし |

- Rules・Functions のテストは `emulators:exec` 経由（`scripts/test-rules.mjs`・`scripts/test-functions.mjs`。gcloud の既定が本番のため直接実行しない）。**親が回す: test:rules = 段 0 のコミット上・Wave 1 の後（G1）・INT の後 ／ test:functions = Wave 3 の終わり（仮 export）・INT の後**
- 実 API は呼ばない（off で出す）。評価（AI §6。`prototypes/ai-design-copy-eval/`・架空 20 件×3 回・上限 $10）はユーザー GO 後、internal の前
- E2E: L1 Focused = emulator UI の上の確認 ／ L2 Smoke = 段 1 後の本番外形疎通（INT が Runbook に手順）／ L3 Full = `DEFERRED_TO_RELEASE_GATE`（Full E2E の仕組みは無い）

## 8. リスク

| # | リスク | 影響 | 対策 |
|---|---|---|---|
| R-1 | G1: 代理承認が 1,000 式に近い（見積 約 750） | 本番で承認が全件失敗 | Wave 1 で最初に計測・§5 の止める規則 |
| R-2 | U-S1・U-P で demo の判定・DOM が変わる | 承認済みデザイン（demo）の破壊 | U-B の基準値を先に別コミット・同値表・props の無い経路を一字も変えない・main へ merge しない |
| R-3 | `QuotaScope` の追加で要件定義書・サイトマップの鍵・上限が黙って変わる（穴 3） | 上限が効かない・二重課金 | never 検査つきの switch・DT-30（両方向の鍵保持・count 合算・トップレベルのキー数） |
| R-4 | 版に社内値（回答・mood・brandNote）が写る | お客様へ社内メモが出る | 深い allowlist（DS-3）・canary テスト（DT-05）。D-04 は DS-4 の注意書きと確認文を条件に受容 |
| R-5 | submit（callable の TX）と回答の保存・承認（クライアント TX）の交差（UK-3） | 古い回答の版・取り違え | TX 内で `baseAnswersSeq`・status を再検査・DT-18・2 タブ再現 |
| R-6 | 段 0 より前へ Rules を戻す／`d318736d` へ戻す | `design` を持つ案件の基本情報の編集が全件失敗／サイトマップの書き込みが落ちる | §9 の戻し先・床の記録・別々の CLI 実行・本番リリース ID の事前確認 |
| R-7 | 法務前の外部送信（internal に実在のお客様案件） | 契約・法令 | off で出す・Q-10 の関門・RC-5 の allowlist 記録 |
| R-8 | USD の月上限がコードに無い | 共用 $20 超過 | internal の前に spend limit を記録（RC-4） |
| R-9 | live の入口から `useDemo(` に届く | live 画面が落ちる | View 分割・INT の `liveNoDemoStore` |
| R-10 | テンプレートの変更で承認済みの見た目が変わる（D-26） | 証跡の再現性 | `templateVersion`・旧テンプレートの保持（DS-24） |

## 9. リリースの段と Rollback（ユーザー GO を段ごとに取る）

| 段 | 出す順（別々の CLI 実行） | 中身 | 戻し方 |
|---|---|---|---|
| **段 0** | Rules（U1-0）→ Hosting（U2-0） | `design` キーの許可（作成時禁止）・サブコレクション全拒否・kind design 全拒否／履歴の kind 対応。**誰もデザインを書けない** | Rules は**いまの本番 `a8a91073-7e61-43db-9819-e38f1eb2cb0c`（サイトマップ段 1）へ**（design のデータがまだ無いので可）。**`d318736d` へは戻さない**（サイトマップの書き込みが落ちる）。Hosting は前の版 |
| **段 1** | Rules（U1-1・U1-2）→ Functions（U-F1・U-F2。**`AI_DESIGN_MODE=off`・allowlist 空**）→ 新 worker の invoker 設定と記録 → Hosting（U2〜U4・INT。**`VITE_FEATURE_AI_DESIGN=off` を明示**・`designAvailable` true） | 規則の文言でデザイン要件定義・依頼・承認・取り下げ・代理・やり直し。AI ボタンは出ない・callable は `ai-disabled` | Hosting を段 0 へ → Functions の 3 関数を削除 → Rules を段 0 へ。**段 0 より前へは戻さない**。重い不具合は forward fix |
| **段 2** | Functions＋indexes（U5）＋Scheduler 1 件 | 削除ジョブ（保存日数は法務の結論） | 関数を止める（消えた generated は戻らない） |
| `internal` | 設定（platform-engineer） | 前提: 段 2 のデプロイ＋法務の保存日数＋**spend limit の記録（RC-4）**＋allowlist が全件架空・社内の試験案件である記録（RC-5）＋評価（AI §6）の dry-run＋ユーザー GO。Q-10 の関門が配線を確認 | `off` に戻す |
| `on` | 設定 | 上に加えて法務の記録に行 `AI-SCOPE: design`・評価合格（注入 0/15・PII 0・canary 0/20）・Anthropic の retention の `verifiedAt` 更新（RC-6） | `internal` に戻す |

- **床**: いまの床は `d318736d`（サイトマップ段 0）。**段 0 を出した ruleset が新しい床**（`docs/TODO.md` と Runbook §6.3 に ID を記録。以後それより前へ戻さない）
- 段 0 は専用コミット。**出すときは共有の作業ツリーで checkout せず、`git worktree add <scratch> <段0のSHA>`（または `git archive`）でビルドする**（段 1 を混ぜない・他セッションの作業ツリーを動かさない）。段 0 の前に本番のいまの Rules のリリース ID を取り、`a8a91073` と一致（ドリフト 0）を確認（platform-engineer）
- **新 worker の invoker**（DS-19・RC-3）: 段 1 の functions デプロイ直後に `generatedesigncopytask` へ `afro-cms-functions@afro-cms-4a6ff.iam.gserviceaccount.com` の `roles/run.invoker` を付ける。`allUsers`・`allAuthenticatedUsers` は付けない。`gcloud run services get-iam-policy generatedesigncopytask --region asia-northeast1` の members と etag を記録。compute 既定 SA がプロジェクト全体で run.invoker を持つ件（IAM_INVENTORY:49,112）は既知として記録
- **AI のモードの変え方（Q-16）**: `AI_DESIGN_MODE`・allowlist は `functions/.env.afro-cms-4a6ff` を変えて `deploy-firebase.mjs` で出すだけ。Console・`gcloud run services update` で直接変えない（Runbook §6.3 に禁止として書く）。デプロイ後に `gcloud run services describe generatedesigncopytask`・`requestdesigncopy` で `AI_DESIGN_MODE` の値（秘密ではない）を読み `off` を記録
- **段 1 の後の merge（Q-12）**: 段 1 を出した同じ日に `main` へ merge。それまで他の作業の Rules デプロイを止める（Runbook §6.3）
- Release GO の追加確認: 新しい callable 2・worker 1 の呼び出し元件数（Grep。0 件を実装済みにしない）・`functions/src/index.ts` の export・Cloud Tasks キュー 1（`gcloud tasks queues list`）・`ANTHROPIC_API_KEY` の secretAccessor が `afro-cms-ai-worker@` のまま（`gcloud secrets get-iam-policy`）・Scheduler 0 件（段 1）・外形疎通・CORS（`callableCors`）・環境変数の焼き込み（`VITE_FEATURE_AI_DESIGN=off`。deploy の検査）・`AI_DESIGN_MODE=off`
- 順番違い: 新 Hosting × 旧 Rules → 保存・承認は拒否（安全側）。Functions だけ先 → 版は読めないだけ
- 作った文書・版・承認の記録は戻しても消さない（Retain）。Migration なし。公開後 1 週間で Read 件数と callable 回数を確認

## 10. 脅威モデルの条件（DS-x）→ Unit

| DS | Unit | DS | Unit |
|---|---|---|---|
| DS-1 読み取りの主体 | U1-1・U1-2・U2・U4 | DS-13 表示（XSS・CSS） | U-S2・U-P・U3・U4 |
| DS-2 主体・archived（TX の記録で） | U1-1・U-F1・U-F2 | DS-14 注入 | U-F2 |
| DS-3 深い allowlist・要約 hasOnly | U-S2・U1-0・U1-2 | DS-15 送る項目・注意書き | U-F2・U3 |
| DS-4 回答がお客様に出る（受容の条件） | U3・U-F2（プロンプト） | DS-16 裸のドメイン | U-S2・U-F2・INT（TODO 横展開） |
| DS-5 承認の形・variant | U1-1・U2 | DS-17 法務ゲート・allowlist | U-F2・U5・INT |
| DS-6 承認の対象・E-6・差分 7 キー | U1-1・U2・U4 | DS-18 上限の名前空間・USD | U-F2・INT（記録） |
| DS-7 ID・kind | U1-0・U1-1・U2-0 | DS-19 worker・Secret・invoker | U-F2・§9 |
| DS-8 回答の保存ゲート・前提 | U1-1・U-F1・U-F2 | DS-20 fallback の制限 | U1-1（§5） |
| DS-9 全画面プレビュー・live の入口 | U-S1・U4・INT | DS-21 段 0・床 | U1-0・§9 |
| DS-10 callable の入力・copy | U-F1・U-F2 | DS-22 ログ・details | U-F1・U-F2 |
| DS-11 代理の表示（受容の条件） | U3・U4 | DS-23 期限削除 | U5 |
| DS-12 競合・fencing | U1-1・U-F1・U-F2・U2 | DS-24 templateVersion | U-S2・U-P・INT |

影響分析の穴 → Unit: 1 U2-0 ／ 2 U-S1 ／ 3 U-F2 ／ 4 U-P ／ 5 U2 ／ 6 U5・§9・Q-10 ／ 7 U2 ／ 8 U3・U4・INT ／ 9 U-F2 ／ 10 U-F2 ／ 11 U1-0・U1-1。回帰 1〜13 → §7 の各ファイル（13 は U-F1＋emulator UI）。

## 11. UNKNOWN

最もリスクが高いのは UK-1〜UK-3。

| # | 内容 | 分類 | 解き方 |
|---|---|---|---|
| **UK-1** | 承認経路（特に代理承認の projects 側）の式数。見積 約 750 | INVESTIGATION REQUIRED | Wave 1 の G1（§5）。結果で Wave 2 以降の着手可否が決まる。外れたら ②、なお外れたら ③＝r2 |
| **UK-2** | previews・`DeviceFrame` が props の `ctx`・`meta` だけで同じ出力になるか（ストアや `DESIGN_VARIANTS` を隠れて読んでいないか。E-3 の前提） | INVESTIGATION REQUIRED | U-B の基準値 → U-P 後の sha256 一致＋`designPreviewProps` の import 検査。一致しなければ U-P を止めて隠れた読み取りを特定（基準値は変えない） |
| **UK-3** | submit（callable の TX）とクライアントの回答保存・承認の TX が交差したときの挙動 | INVESTIGATION REQUIRED | DT-18（functions emulator で交差を作る）＋emulator UI の 2 タブ。再現できなければ「TX 内で `baseAnswersSeq`・status を読む」ことを単体で固定し、未再現と記録 |
| UK-4 | Structured Outputs が `maxLength`・`maxItems` を強制するか | SAFE ASSUMPTION | 強制しない前提でサーバーが切る（AI §3） |
| UK-5 | worker の OIDC をエミュレータで試せるか | SAFE ASSUMPTION | 不可なら本番の invoker 確認（§9）を記録 |
| UK-6 | 「段 2 がデプロイ済み」をスクリプトから判定する方法（穴 9） | SAFE ASSUMPTION | 静的な配線（対象定数・export）で判定（Q-10）。本番の Scheduler 登録は platform-engineer が `gcloud scheduler jobs list` で記録 |
| UK-7 | demo の `isAnswered`（空白・配列）と共用の `designAMissing` の一致 | INVESTIGATION REQUIRED | U-S1 の同値表。違えば共用側を demo に合わせる |
| UK-8 | Anthropic の spend limit（リポジトリ外） | NEED CONFIRMATION | internal の前に platform-engineer → ユーザー。**今回の段 1 は止めない（off）** |
| UK-9 | 国外送信の範囲・保持日数・採用の効力 | NEED CONFIRMATION（LEGAL REVIEW REQUIRED） | 段 2・internal・on の前提。今回の段 1 は止めない |

## 12. 完了条件（DoD）

- AC-01〜32 と DT-01〜34 が §7 の置き場で満たされる（件数・skip 0・失敗 0。既存の件数が減らない。AC-29 はスクリーンショット比較）
- G1 の式数・k・余裕と、fallback の有無が本書 §1 と DATA §4 に記録されている
- U-B の基準値が移動前のコミットで取られ、以後のすべてのコミットで一致（コミット ID を本書 §1 に）
- 新しい callable 2・worker 1 の呼び出し元件数を Grep で確認。`functions/src/index.ts` の export を確認
- 画面確認（emulator UI）: サイトマップ承認前にデザイン要件定義を入力できる／承認後に次の作業がデザイン／A 未完では依頼できない理由／3 案×2 画面・端末切替／依頼→ポータルで選んで承認（選ばないと押せない）／見ている間の取り下げで承認が送られない／代理承認と履歴の「代理」／やり直し（note）／サイトマップ再計画中は承認できない・承認後の注記／他案件の preview URL／アーカイブ中は閲覧だけ／AI ボタンが出ない（off）
- レビュー: code-reviewer・security-engineer（実装後監査。DS-1〜24）・**別系統モデルレビュー**（認可・外部送信・承認の証跡。自社プロダクト [INFERENCE]。違えば止めて確認）・acceptance-auditor（XL）
- `docs/CHANGELOG.md`・Runbook §6.3（段・床・別 CLI・invoker）・`docs/TODO.md`（LEGAL・床 ID・spend limit・allowlist・段 2・サイトマップの裸のドメイン）が更新されている。学習の判断（G1 の値を `tech/firestore.md` へ載せるか）を INT で行う
- `node scripts/ai-verify.mjs` 失敗 0・`verifying-work` を通過

## 13. Plan Review の対応表

| 指摘 | 対応（本書の節） |
|---|---|
| code M-1 U3 ∥ U4 の隠れた依存 | Q-13 新設・§4 U-P の Write Scope に `DesignControls.tsx` と import 張り替え・§4.1 の順番 |
| code M-2 fixtures が Write Scope に無い | §4 U1-1・U1-2 に `fixtures.mjs` 末尾追加だけ・§4.1 の順番 |
| code M-3 `designAMissing` の検査関数の置き場 | Q-14 新設・§3 U-S1・§4 U-S1（`answerValidation.ts`＋`validation.ts` 再 export・reqDoc 5 本の回帰を testCmd に） |
| code M-4 エミュレータでの検証が遅い | §4.1 Wave 0（段 0 のコミット上で test:rules）・Wave 3 の INT-a（仮 export＋test:functions）・§7 |
| code m-1 import の規則の書き方 | Q-3 |
| code m-2 gen-rules-questions は区間 1 つ固定 | Q-8（複数区間へ改修・requirements の出力は sha256 一致）・§4 U1-1（`genRulesQuestions.test.mjs`） |
| code m-3 hooks の置き場 | §3 live の hooks（純関数 `design.ts`・hooks `repositories.tsx`） |
| code m-4 `liveProjectView` の引数 | §3（7 番目の任意引数・既存 5 か所は不変）。§6 の LiveSchedulePage 不変と両立 |
| code m-5 削除配線の検出を 2 単位が書く | Q-10・§4 U-F2（検出とテスト）・U5（`deploy-firebase.mjs` を外す） |
| code m-6 aiCopy の型の二重定義 | Q-15・§3 U-S2 |
| code m-7 Unit で useDemo の到達を検出できない | §4 U3・U4 の import 経路テスト・§4.1 |
| sec 正誤表（11／18／6） | §2（TM DS-3・DT-05 は INT が直す）・§3 U-S2 の入れ子つきの形・§4 INT |
| sec H-1 callable の認可のテスト | §4 U-F1・U-F2 の `authz matrix (DT-01/DT-02)`・U-F2 の `role revoked … discard+refund`・§7 |
| sec H-2 Q-10 の関門が割れる | Q-10（U-F2 が検出の本体・`functions/lib` を import）・§4 U-F2 の deploy-guard 両方向 7 件＋α・U5 から `deploy-firebase.mjs` を外す |
| sec M-1 allowlist を形で固定 | §3 U-S2（`DESIGN_CTX_SHAPE`・`accent` はキー無し）・§4 U-S2（入れ子の未知キー・配列上限・hash 安定） |
| sec M-2 demo の既定値の漏れ | §3 U-S1（`clientName` 必須・`siteUrl` null 可）・§4 U-S1（demo のリテラル無しのテスト） |
| sec M-3 描画側の色・書体と XSS の範囲 | §4 U-P（非 hex・未知の書体・`url(` 無し）・§4 U3 `designXss` の対象と検査語を列挙 |
| sec M-4 Console での設定変更による迂回 | Q-16・§9（Runbook の禁止・`gcloud run services describe` の記録）・§4 INT |
| sec M-5 段の本番反映と main の差 | Q-12（段 1 の同日 merge・それまで Rules デプロイ停止）・§9（段 0 は worktree／git archive でビルド）・§6 |
| sec M-6 回答の保存の拒否側テスト | §4 U1-2（文字数・C0・U+202E・未知の qid・answerMeta／savedByName の偽装・同じ生成関数） |
| sec M-7 deploy-guard が DT-27 を覆わない | §4 U-F2（H-2 の組み合わせで置き換え）・§7 unit 行・INT が TM DT-27 を直す |
| sec L-1 get ≦ 20 | §5（`exists` の残り ≥ 1 を実測） |
| sec L-2 プロンプトの禁止・同一人物の代理表示 | §4 U-F2（`ai-design-payload` のスナップショット）・U3／U4（`依頼と同じ人`） |
| sec L-3 note がお客様に見える注意 | §4 U3（既存の部品で「この理由はお客様に見えます」） |
| sec L-4 `requestDesignCopy` の入力 | §4 U-F2（`strictInput unknown keys`・`requestId not UUID v4`） |

r2 は上の差分の確認だけ（新しい観点の追加はしない）。

## Plan Review 結果（2026-11-29 lead-architect 記録）

- r2: code-reviewer 承認（N-1 は U-F2 の実装条件）・security-engineer 承認（r2-M-1 は U-F2 の実装条件: 検出はビルドの後・副作用の無い purge モジュールだけを import・古い lib のテスト）。**計画は承認済み。実装を開始する**
