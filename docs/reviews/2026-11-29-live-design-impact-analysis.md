# 影響分析: live のデザイン（設計 47b08e6、実装前）

impact-analyzer、2026-11-29。保存は lead-architect（担当は書き込みツールを持たない）。**深刻度: CRITICAL**（Rules・認可・外部 AI・承認の証跡・全利用者）。設計の骨格（E-1〜E-7）は成り立つ。実装前に直す穴が 11 件ある。

## 実装前に直す穴

1. **[FACT] 既存テストが `'design'` を「未知の kind」として固定している**: `tests/unit/liveSitemapHistory.test.mjs:21`（`approvalKindOf({kind:'design'})==='unknown'`）と `:59`。`approvalKindOf`（`src/live/model.ts:339`）に design を足すと落ちる → Write Scope に入れ、未知の kind の例を `'build'` などに替える
2. **[FACT] 共用モジュールの置き場所が `gen-ai-shared.mjs` と合わない**: 写すのは `src/types/index.ts`・`src/types/aiDraft.ts`・`src/shared/ai/*.ts`（平置き。`scripts/gen-ai-shared.mjs:15-19`）だけ。`@/`・`../` の import は throw（`:27`）。正の無い写しは `--check` で失敗（`:37-41`）。`designContextOf` は `@/data/sitemap`（`designContext.ts:3`）・`@/store`（`:4-5`）に、`designReq` は `@/data/designRequirements`・`@/features/requirements/validation`（`validation.ts:2` が `@/data/requirements`）に依存。functions で `personalize` を使うには `DESIGN_VARIANTS`（`src/data/designs.ts`）の写しも要る → lead 判定
3. **[FACT] `QuotaScope` に `'design'` を足しても型で気づけない**: `userDayKey`（`functions/src/ai/quota.ts:60-61`）・`scopeCaps`（`:64`）は `scope === 'sitemap' ? … : …` の 2 択。design は要件定義書の鍵と `AI_QUOTA` を黙って使う → never 検査つきの switch。`refund`（`request.ts:175,186`）も揃える
4. **[INFERENCE] 承認後の見た目が版文書ではなくコードで決まる部分がある**: previews は描画時に `DESIGN_VARIANTS` を読み（`previews/MinimalPreview.tsx:1,12` ほか）、`paletteFor(v, ctx)`（`designContext.ts:229-237`）で配色を計算し直す。版の `meta.palette` を描画が使わない → lead 判定（UK-2 と同時）
5. **[FACT] live の画面がデザインの状態を持たない**: `liveProjectView` は `design: work.design`（空。`src/live/projectView.ts:25`）、`approvalRequests` に design 無し（`:29`）。`clientStatus.ts:55` は `approvalSteps(w)` を既定 `designAvailable=true` で呼ぶため、live の ClientStatusPanel（`LiveProjectDetailPage.tsx:95`）はサイトマップ承認後にデザインを「準備中」と出す（`portalSteps.ts:66-69`・gate `:45-48`） → `liveProjectView` に design の要約を渡す
6. **[FACT] 削除ジョブの順番が既存の決定と食い違う**: `docs/TODO.md:105` はサイトマップの削除ジョブを「mode を internal 以上にする前」とする。DATA §8・§9.1 は段 2（削除）より前に internal を出す前提。実装 0 件（`AI_DRAFT_PURGE_TARGETS`・`purgeAiDraft` の Grep 0） → lead 判定
7. **[FACT] ログアウト時の保存にデザインの回答が無い**: `src/live/LiveShell.tsx:63` は `requirements.saveNow() && flushSitemapSaves()` だけ
8. **[FACT] live にデザインのルートが無い**: `LiveApp.tsx:44-82`。行き先は `projectRoutes.ts:47-48`（`/ai-studio/design`・`/ai-studio/design/requirements`）・`:60-61`（`/dev/design`…）。`/design-preview` は demo の `src/App.tsx:148` だけ。demo の `DesignStudioPage.tsx:167`・`DesignRequirementsPage.tsx:24` は `useDemo(` を呼ぶので live から import しない。新しい live 画面は `liveNoDemoStore.test.mjs:33` の入口に足す
9. **[FACT] デプロイの関門と env**: `checkAiLegalClearance` は内部でサイトマップの関門を呼ぶ（`deploy-firebase.mjs:153-159`）→ design も同所に。「段 2 がデプロイ済み」をスクリプトから判定する方法は [UNKNOWN]。`tests/rules/deploy-guard.test.mjs:138` は実 env（sitemap off）を固定 → design も。`flags.ts` に `defineString('AI_DESIGN_MODE')` を足すなら**同じコミットで** `functions/.env.afro-cms-4a6ff`（git 管理。`:7` が `AI_SITEMAP_MODE=off`）に `AI_DESIGN_MODE=off` と allowlist
10. **[FACT] 画面のフラグ `VITE_FEATURE_AI_DESIGN` が無い**: `vite.config.ts:64-76`（build-meta `aiDesignFlag`）・`src/vite-env.d.ts:10-12`・`deploy-firebase.mjs:105-131,236-241`・`.env.example`
11. **[FACT] 変異テストが Rules の行を文字列で探す**: `tests/rules/mutation.test.mjs:347`（`"return k == 'requirements' ? reqApprCreateOk(pid, aid, a)"`）・`:440`（`": k == 'sitemap' ? siteApprOk(pid, aid, a)"`）→ `firestore.rules:324-327` の 2 行は文字どおり残し、design は `: false` の前に新しい行。関数名は `dsgn*`

## 19 観点

| # | 観点 | 判定 | 根拠 |
|---|---|---|---|
| 1 | 参照元 | あり | `designContext` の import 元: DesignPreviewPage:9・DesignStudioPage:20・DeviceFrame:11・PortalApprovalsPage:18・petitPlan.ts:5・PetitResult:8・PresentPage:23・previews/*:2。`designReq`: DesignRequirementsPage:15・DesignStudioPage:19・projectHelpers:4・projectRoutes:4・demoProject:6・DemoStore:21・reducer:36。`approvalKindOf`/`keyOf`: model.ts:290,350。`approvalSteps` 9 か所（answers.ts:31,67・PortalApprovalsPage:73・PortalHome:34・PortalQuality:46・PortalSchedule:14・portalSteps:116・RequestApprovalButton:19・clientStatus:55） |
| 2 | 参照先 | あり | 穴 2 |
| 3 | 共通部品 | あり | BuildFlowNavView.tsx:18,57・portalSteps.ts:38,93-96・ProjectDetailView.tsx:92,103・DeviceFrame（present・petit も） |
| 4 | API | あり | callable 2・worker 1 を新設。`functions/src/index.ts:241-248` に export（SA `afro-cms-functions@` `:55`）。タスク ID は `sha256('sitemap:'+…)`（`ai/index.ts:108`）の型 |
| 5 | DB | あり | `validProject` hasOnly（rules:215-216）・`projCreateOk`（:364）・`apprCreateOk`（:322-328）・新しい match（design/*・designVersions/*。いまは既定で拒否） |
| 6 | 認証 | なし | ログイン・トークンに触れない |
| 7 | 認可 | あり | `dsgnProjOk` を update の分岐の最後（rules:464-467 の後）。承認・代理承認・E-5 の版の get |
| 8 | 通知 | なし | — |
| 9 | 課金 | あり（間接） | 共用枠（quota.ts:7-9）。穴 3 |
| 10 | Storage | なし | 版は約 25KB 未満で Firestore |
| 11 | 状態 | あり | リスナー 3・ログアウト保存（穴 7）・liveProjectView（穴 5） |
| 12 | 他画面 | あり | 穴 5・8 |
| 13 | Regression | あり | 下の候補 |
| 14 | 外部 | あり | Anthropic（キーは worker だけ。ai/index.ts:65,115） |
| 15 | Build/Deploy | あり | 穴 2・9・10。rules:check がデプロイで走る（deploy-firebase.mjs:214） |
| 16 | 監査 | あり | approvals・版は追記のみ（rules:493-498）。admin は collectionGroup approvals を list（:976-978） |
| 17 | 外部設定 | UNKNOWN | 下表 |
| 18 | 影響の桁 | — | Rules は全利用者。quota/flags/deploy は要件定義書・サイトマップの AI 全体。defineString は functions デプロイ全体。designContext の移動は demo の全デザイン画面・present・petit。approvalKindOf・履歴・CSV（approvalCsv.ts:21）は live 全案件 |
| 19 | ライフサイクル | あり | `aiDrafts/design.generated` を消す経路 0（穴 6） |

### validProject と G1 の k

- [FACT] `validProject` が評価されるのは基本情報の分岐（rules:283-284 admin・:289-290 開発者）と作成（:363）だけ。アーカイブ・consultOk・schedProjOk（:765-779）・siteProjOk（:852-866）は通らない → 段 0 前に design を持つ案件ができると落ちるのは基本情報の編集だけ（callable は Admin SDK）
- [INFERENCE] 段 0 の追加（約 2〜3 式）は `ch.hasOnly(基本情報)` が真のときだけ評価 → スケジュール・サイトマップの G1 の k（LIVE_SITEMAP_DATA.md:299-302）は不変のはず。計測で確認。固定は adminRights.test.mjs:365（internal ≥4）・:388-392
- [INFERENCE] `dsgnProjOk` は既存 4 分岐の後なので代理承認が最も重い。約 750 式は最初の単位で計測

### Rules の回答の検査

- [FACT] `designRequirements.ts:8` に「live の Rules には含めない」。`gen-rules-questions.mjs:16-17` は `<GENERATED:requirements>` 1 区間だけ生成
- [INFERENCE] `dsgnReqOk` の 6 キーを手書きにすると `DESIGN_QUESTIONS` の変更を `rules:check` が検出できない → 生成に含めるかを lead 判定（推奨: 含める）

## リポジトリ外の設定

| 対象 | 状態 | 確認 |
|---|---|---|
| `functions/.env.afro-cms-4a6ff` | [FACT] git 管理・`AI_DESIGN_MODE` 無し | 同じコミットで off |
| `.env.live.local` | [UNKNOWN] worktree に無い | `VITE_FEATURE_AI_DESIGN` を明示 |
| Cloud Tasks のキュー | [INFERENCE] デプロイで作成（IAM_INVENTORY_2026-11-24.md:153） | デプロイ後に `gcloud tasks queues list --location asia-northeast1` |
| 新 worker の invoker | [UNKNOWN] 直後は空（TODO.md:108・IAM_INV:230） | `add-iam-policy-binding … afro-cms-functions@ roles/run.invoker`。allUsers 不可。compute 既定 SA はプロジェクト全体で run.invoker（IAM_INV:49,112） |
| Secret の secretAccessor | [UNKNOWN] | `gcloud secrets get-iam-policy ANTHROPIC_API_KEY` |
| 削除ジョブと Scheduler | [FACT] 実装 0・登録 [UNKNOWN] | `gcloud scheduler jobs list --location=asia-northeast1` |
| 法務の記録 | [FACT] `docs/legal/` 無し | on の前提（`AI-SCOPE: design`） |
| 本番の ruleset | [FACT] 床 `d318736d`、いま段 1 `a8a91073` | 段 0 前に読み戻して差分 0 |

## 回帰テスト候補（qa-engineer へ）

1. liveSitemapHistory・liveScheduleHistory: kind design の文「トップデザイン（第 N 版）」、未知 kind は `'build'`、`countsAsLastCheck` は design を数えない、`keyOf` でデザイン第 1 版と要件定義書第 1 版の代理を混ぜない（model.ts:349-361）
2. Rules 段 0: design を持つ案件で基本情報（admin・開発者）・アーカイブ・アサイン・相談・スケジュール・サイトマップの全操作が通る。作成時の design は拒否（sitemap.test.mjs:95 の型）
3. G1: スケジュール 8 経路・サイトマップ 4 経路の k が計測値以上。デザインは回答保存と承認 4 経路
4. mutation.test.mjs:347,440 のアンカーが残る。`dsgn*` の変異の組
5. quota: 要件定義書 `{day}:{uid}`・サイトマップ `sitemap:` 不変。design は `design:` と `AI_QUOTA_DESIGN`。3 機能予約後も byUid の全鍵が残り月 count 合算（readUsage quota.ts:47-53）。refund も scope ごと
6. demo SSR sha256: 既存 sitemapDemoSame・portalSitemapDemoSame に加え、**移動前のコミットで基準値を取る新テスト**（DesignStudio・DesignRequirements・DesignPreview・Present・PetitResult・previews 3 案 × 2 画面）
7. liveNoDemoStore: 新しい live のデザイン画面が `useDemo(` に届かない
8. `gen-ai-shared --check`・functions ビルド・同値テスト（クライアントとサーバーの designContextOf が同じ記録から同じ ctx・hash）
9. deploy-guard: `AI_DESIGN_MODE=on` で記録の行が無ければ停止。実 env off。build-meta `aiDesignFlag` 一致
10. approvalSteps・BuildFlowNavView: live で 4 段目が依頼前「準備中」・依頼中 waiting・承認 approved。clientStatus
11. ログアウト時の保存にデザインの回答（pendingWrites の timeout）
12. 要件定義書・サイトマップの AI payload のスナップショット不変（裸ドメイン除去はデザインだけ。redact.ts 不変）
13. 2 タブの競合（UK-3）。サイトマップの再計画中に承認すると拒否（E-6）

## リリース順の制約

1. 段 0（専用コミット）: Rules → Hosting。戻し先 `a8a91073`。出した ruleset が新しい床
2. 段 1: Rules → Functions（同じコミットに env の off と allowlist）→ worker の invoker と get-iam-policy の記録 → Hosting（`designAvailable` true、フラグ明示）。戻しは Hosting → Functions → Rules（段 0 まで。段 0 より前へは戻さない）
3. 段 2（削除ジョブ）と法務 → `AI_DESIGN_MODE=on`
4. 共用モジュールの移動は SSR 基準値を取ってから別コミット
5. 依存追加は無い見込み

## 変えてはいけないもの

- `firestore.rules:324-327` の既存行・`projUpdateOk`・`schedProjOk`・`siteProjOk` の本体と評価順・`GENERATED` の既存出力
- `quota.ts` の要件定義書・サイトマップの鍵と上限・aiUsage の 4 項目（:9）・`AI_QUOTA.globalPerMonth`
- `redact.ts`・`sanitizeText`・`flags.ts` の既存 param
- demo の `designContext.ts` の規則・`previews/*`・`src/data/designs.ts`・DemoStore・reducer（再 export だけ。AC-32）
- `approvalKindOf` の「kind 無し＝要件定義書」（model.ts:338）・`countsAsLastCheck`（:328）
- `checkAiLegalClearance` の既存 2 判定（deploy-firebase.mjs:154-158）

## lead-architect 判定（2026-11-29）

- **穴 2**: 共用は `src/shared/ai/` に平置き（`designCopy.ts` 等。`@/` を使わない純関数。sitemap・store への依存は引数で受ける）。`DESIGN_VARIANTS` も同所へ移し、`src/data/designs.ts`・demo の `designContext.ts` は再 export。スクリプトは改修しない
- **穴 4**: previews は版の `meta`（palette・fonts）を props で受けて描く。demo は今の計算結果を同じ props で渡す（出力の sha256 不変を回帰 6 で確認）。`templateVersion` は previews と共用モジュールの変更で上げる
- **穴 6**: 既存の決定（TODO.md:105）を正とする。**デザインの AI も削除ジョブ（段 2）の後でなければ internal にしない**。今回の出荷は off
- **Rules の生成化**: `dsgnReqOk` の回答の検査は `gen-rules-questions.mjs` の生成に含める（`designRequirements.ts:8` のコメントも直す）
- 穴 1・3・5・7〜11 は実装計画の各単位の必須項目にする
