# 影響分析: スタジオのページごと AI 3 案（PLAN_STUDIO_AI_DESIGN）

- 作成: 2026-12-11 / impact-analyzer（書き込み権限なし。保存先: `docs/design/IMPACT_STUDIO_AI_DESIGN.md`）
- 対象: worktree wt-studio-ai（origin/main e8d7572）。計画 §1〜§5。規模 XL（計画どおり）
- 確認方法: Grep / file:line / `node scripts/gen-ai-shared.mjs --check`（ok 29 files）/ `git diff --stat` で pins 枝と比較。本番 Firestore・GCP は読んでいない

## 0. 結論（先に読む）

1. **[FACT] 印（フラグ）を SitemapNodeData に足すと、今の検査が保存を全部拒否する。** `validateSitemapDoc` は data のキーを `label/path/kind/reason` に限る（`src/shared/ai/sitemapRules.ts:162` onlyKeys → `unknown_key`）。検査は保存（`functions/src/sitemap/edits.ts:53`）・依頼（`functions/src/sitemap/submit.ts:77`）・AI worker（`functions/src/ai/sitemapTask.ts:233`）で使う。テストが固定（`tests/unit/sitemapRules.test.mjs:275` html キーで unknown_key）。
2. **[FACT] 印は 4 か所の「決めた項目だけで組み直す」処理で黙って消える**: `cleanSitemapDiagram`（sitemapRules.ts:231-245）、`diagramOf`（`src/live/sitemap.ts:95` 表示用）、`sitemapPostprocess` の toDiagram（`functions/src/ai/sitemapPostprocess.ts:198-201`）、`sitemapSig`（`src/live/sitemap.ts:276`。比較署名に無い＝印だけ変えても「変更なし」と見なされ保存されない）。
3. **[FACT] contentHash は保存済みの版から再計算して照合している**: `functions/src/ai/designRequest.ts:118`・`functions/src/design/submit.ts:107` が `sitemapContentHashOf(smv) !== smOk.contentHash` で `sitemap-version-mismatch`。正規化 `canonicalSitemapJson`（sitemapRules.ts:264-286）に印を足す際、**既存の版（印なし）で値が変わる形（既定値を埋めるなど）にすると、全案件のデザイン依頼・提出が止まる**。`canonicalJson` は undefined のキーを捨てる（`src/shared/ai/answersHash.ts:13`）ので「無いときは undefined」なら既存ハッシュは不変 [INFERENCE: コードから。テスト未実施]。
4. **[FACT] 印をサイトマップの版（hash 対象）に入れると、承認後は変えられない。** 承認後は編集不可（`src/features/sitemap/SitemapView.tsx:62`、store の setSitemap）、版は不変（`firestore.rules:536-539`）、hash を変えると新しい版→お客様の再承認、さらにデザインの前提が古くなる（`functions/src/design/transition.ts:145`、`DESIGN_BASIS_KEYS` `src/shared/ai/designVersion.ts:37`）。**アイグランのサイトマップが承認済みなら、段階 1 で印を付けるには差し戻し→再承認が要る** [UNKNOWN: 本番の承認状態は未確認]。→ 印を「お客様に見える版の項目（hash 対象）」にするか、「スタジオ側の別文書（hash 対象外）」にするかは **lead-architect / data-backend-architect の判断事項**（NC 候補。ユーザーは「サイトマップで事前に決める」と回答 §4.1）。
5. **[FACT] pins 枝（未マージ）と pageKey の取り決めが重なる**: `DESIGN_PIN_PAGE_KEY_RE = /^(top|[a-z0-9][a-z0-9-]{0,63})$/`・`DESIGN_PIN_MAX_SCREEN = 2`（origin/feat/design-pins:src/shared/ai/designPins.ts:33,36）。designAi/{pageKey} は同じ形にそろえるべき。段階 2 でページ数が 3 以上になると pins の MAX_SCREEN と衝突。

## 1. SitemapNodeData の読み手・書き手（Grep 全件。`SitemapNodeData|SitemapNode|SitemapState`）

| 区分 | file:line | 印への影響 |
|---|---|---|
| 型 | src/types/index.ts:231-237（`[key: string]: unknown` あり＝型は通る）→ 写し functions/src/ai/shared/types.ts | 型は追加だけで可。gen-ai-shared で写す |
| 検査（拒否） | src/shared/ai/sitemapRules.ts:162（写し functions/src/ai/shared/sitemapRules.ts） | **許可キーへ追加必須**。boolean 以外は拒否のテスト追加 |
| 組み直し（消える） | sitemapRules.ts:231-245 cleanSitemapDiagram／functions/src/sitemap/version.ts:15 cleanDiagram（保存形・hash の入口）／src/live/sitemap.ts:95 diagramOf／functions/src/ai/sitemapPostprocess.ts:198-201 | すべて通す必要 |
| hash | sitemapRules.ts:264-286 canonicalSitemapJson／functions/src/sitemap/version.ts:27-30 | 0.3 の注意。「版文書に項目を足すなら同時にここへ足す（sec L-3）」と明記（sitemapRules.ts:278） |
| 比較署名 | src/live/sitemap.ts:274-279 sitemapSig | 印を入れないと保存されない |
| 送信 | src/live/sitemap.ts:357-361 sitemapSaveInput（cleanSitemapDiagram 経由） | 同上 |
| 編集 UI | src/features/sitemap/SitemapView.tsx:22-25（toStoreNodes は data をそのまま）・:129（新規ノード）・:220-230（右パネル）／PageNode.tsx:8-48／AddPageDialog.tsx:12-75／addPageRules.ts:4-10／flowConfig.ts:13 | 切替 UI・既定値（home/section/new/cta=on, page=off） |
| live 編集 | src/live/pages/LiveSitemapPage.tsx:132-164／src/features/sitemap/liveSitemapUi.ts:32 | 保存のまとめ経由 |
| 閲覧・ポータル | src/features/sitemap/SitemapViewer.tsx:18／src/features/portal/PortalApprovalParts.tsx:104 SitemapApprovalSection／src/live/portalSitemap.ts:12 | お客様に印を見せるかは UX 判断 [UNKNOWN] |
| デモ | src/data/sitemap.ts:8-187（seed・PLANS・tree）／src/store/reducer.ts:70,437／src/store/seed.ts:11,66（STATE_VERSION=1。任意項目なら上げなくてよい＝memo の前例 types/index.ts:283） | 既定値で表示 |
| AI 生成 | functions/src/ai/sitemapPostprocess.ts:39-201／sitemapPayload.ts:31／sitemapTask.ts:233-238 | 本番は AI_SITEMAP_MODE=off（functions/.env.afro-cms-4a6ff）。出力に印を付けるか既定に任せるか |
| デザイン入力 | src/shared/ai/designRules.ts:96-103 choosePages（トップ＋1）・:135-142／src/features/design/designContext.ts:55／src/features/design/liveDesignUi.ts:180／src/features/present/petit/petitPlan.ts:112-211／src/data/assets.ts:88 | 印を読む側。既存テンプレ経路は変えない（計画 §5） |

## 2. 19 観点

| # | 観点 | 判定 | 根拠 |
|---|---|---|---|
| 1 | 呼び出し元・共通部品 | あり | §1。sitemapRules は画面・callable・worker 共通 |
| 2 | 他画面 | あり | サイトマップ編集（demo/live）、ポータル承認、スタジオ（demo/live）、プチ提案 petitPlan |
| 3 | データ構造・既存データ | あり | 0.1〜0.4。既存の internal・版は印なしで読める必要（diagramOf は余計なキーを捨てるので読みは壊れない） |
| 4 | API・callable 入出力 | あり | saveSitemapEdits（strictInput＋validate）、新 callable＋worker。functions/src/index.ts の export 追加（pins 枝も同じ行 :257-260 を変更） |
| 5 | 認証・認可 | あり | 新 callable は admin・担当だけ（resolveCaller/assertDesignEditor 流用）。許可リスト案件（アイグラン）の判定場所 [UNKNOWN: 未設計] |
| 6 | Rules | あり | `projects/{pid}/designAi/{pageKey}` の match が無ければ既定拒否（catch-all 無し: firestore.rules の match 一覧で確認）。読ませるなら admin・担当のみの get/list を追加し、rules テスト（tests/rules/design.test.mjs 系）を追加。sitemap は callable のみ書込（:532-539）で Rules に印の検査は不要 |
| 7 | Index | UNKNOWN | 新クエリ（designAi の list・費用台帳の open 予約 where）次第。cost.ts:157 は reservations where state== 単一 |
| 8 | 費用 | あり | 新台帳は present と別枠（NC-3）。cost.ts は presentRuns/presentUsage に直結（cost.ts:3,134,157,193,213）→ 台帳のパスを注入する形への分離が要る。**Stitch の月 300 回はアカウント単位**（presentContract.ts:15-23）で、別台帳だと合算上限が効かない [INFERENCE] |
| 9 | 外部 API | あり | Stitch・Anthropic へ実案件データ（NC-1 済み）。Stitch のプロジェクトは消せない（stitch.ts:399 create_project） |
| 10 | セキュリティ・XSS | あり | sanitize（script 除去）＋sandbox iframe＋CSP（afterHtml→sanitize.ts injectCspMeta、LiveFrame.tsx:29-52）を流用。≤300KB 制限は Firestore 1MiB 上限内（3 案×300KB＝900KB＋メタ）→ **1 文書に 3 案は上限ぎりぎり** [INFERENCE]。present は presentBlobs に分けている |
| 11 | 個人情報 | あり | ヒアリング・要件定義書・今のサイト本文を送る。redact（prompts.ts:89）流用 |
| 12 | 性能 | なし（小） | 1 ページずつボタン（NC-2）。確認: 計画 §2 |
| 13 | 互換（旧データ・旧クライアント） | あり | 旧クライアントは印付き保存を送らない→新サーバーで可。**新クライアント＋旧サーバー（Hosting 先・Functions 後）だと印付き保存が unknown_key で全失敗** → Functions を先に出す順序が必須 |
| 14 | Feature Flag | あり | 新フラグ（例 STUDIO_AI_MODE off/mock/on）。present は PRESENT_AI_MODE=on（本番）。flags.ts:30-31（スタジオ AI 文言は本番 off） |
| 15 | テスト | あり | §4 |
| 16 | ドキュメント | あり | LIVE_SITEMAP_DATA（data のキー）、LIVE_DESIGN_AI、RUNBOOK_FIREBASE、legal、CHANGELOG |
| 17 | リポジトリ外の設定 | UNKNOWN | Cloud Tasks キュー（新 worker 関数ごと）・実行 SA afro-cms-ai-worker@ の権限・Secret STITCH_API_KEY/ANTHROPIC の新関数への結び付け・TTL policy（新 collection group）。取り寄せ: `gcloud tasks queues list`、`gcloud firestore fields ttls list`、`gcloud secrets get-iam-policy`（project afro-cms-4a6ff）。置き場所: docs/operations/RUNBOOK_FIREBASE.md |
| 18 | 影響の桁 | あり | sitemapRules/cleanDiagram/contentHash＝**全案件のサイトマップ保存・提出・デザイン依頼**（共通）。cost.ts の分離＝**本番 on のライブ提案全通信**。分離推奨: (i) present 部品の切り出しを挙動不変の単独コミット＋present テスト全件、(ii) 印のスキーマ変更、(iii) designAi 本体 |
| 19 | ライフサイクル（期限・削除） | あり | purge は aiDrafts だけ（functions/src/ai/purge.ts:187 collectionGroup('aiDrafts')）。案件削除は再帰削除なし（Grep: projects 配下の recursiveDelete 0 件、present/delete.ts:26 は run のみ）。designAi の保持日数・TTL・purge 配線が無いと残り続ける。deploy の design 関門は retention と削除の配線を要求（scripts/deploy-firebase.mjs:403-411） |

## 3. デプロイ関門・法務

- [FACT] 法務記録の AI-SCOPE 行は `present` だけ（docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md:8）。sitemap/design も未記録（:28）。本番 AI_SITEMAP_MODE=off・AI_DESIGN_MODE=off。
- 新関門は checkAiLegalClearance（deploy-firebase.mjs:170-177）へ追加。present 関門（:518-544）の形（mode・TTL・Secret 版・TTL ACTIVE・AI-SCOPE）を流用。PRESENT_TTL_GROUPS（:449）は presentContract.ts の PRESENT_TTL_GROUPS と同値の前提 → 新グループは別定数に。テスト: tests/rules/deploy-guard.test.mjs・present-guard.test.mjs・deploy-build.test.mjs、tests/unit/deployDiagnosisGuard.test.mjs。

## 4. present の挙動を固定しているテスト（部品切り出しで全件 green 必須）

tests/functions/present-*.test.mjs 16 本（prompts 12・task 9・afterHtml 8・cost 7・stitchHtml 5・sanitize 2・stitch 1 件の import。`functions/lib/present/*` を読む＝build 後に走る）、tests/rules/present.test.mjs・present-guard.test.mjs、tests/unit/presentContract/presentAfterRoundtrip/presentPdf 等 14 本。**import パスが functions/lib/present/<file>.js に固定**→ 移動するなら present 側に再 export を残す。

## 5. gen-ai-shared

- [FACT] src/shared/ai/*.ts と src/types/index.ts を functions/src/ai/shared/ へ写す（scripts/gen-ai-shared.mjs:6,19-21）。`--check` 現在 ok。sitemapRules・types・新しい費用契約（src/shared/ai に置くなら）を変えたら `npm run ai:gen` → `ai:check`。`@/`・`../` の import は禁止（:31）。
- pins 枝も gen-ai-shared.mjs を 1 行変更（u4）→ 競合候補。

## 6. 進行中の枝・既存機能との競合

| 相手 | 重なるファイル | リスク |
|---|---|---|
| origin/feat/design-pins（未マージ・60 files） | firestore.rules（designPins の match 追加）、functions/src/index.ts:257-260、functions/src/design/{common,index,memo}.ts、src/types/index.ts（DesignState に pins）、src/features/design/DesignStudioView.tsx（+67）・DeviceFrameView.tsx、src/live/pages/LiveDesignStudioPage.tsx、src/live/repositories.tsx（+159）、src/store/reducer.ts、scripts/gen-ai-shared.mjs、firestore.indexes.json | テキスト競合ほぼ確実。**先に pins をマージしてから着手**か、Write Scope を分ける判断が要る（lead-architect） |
| メモ 0.64.0（本番） | functions/src/design/memo.ts:19 MEMO_VARIANTS=minimal/creative/premium | 案 id を変えない限り影響なし（計画 §2-2 で維持） |
| pins の画面番号 | DESIGN_PIN_MAX_SCREEN=2・pageKey 形 | 段階 2 で AI 案のページを版に入れると screen>2 で拒否 |
| サイトマップ再生成 | ノード ID `a-${key}`（sitemapPostprocess.ts:99、SITEMAP_NODE_ID_RE sitemapRules.ts:92） | designAi/{pageKey} をノード ID で持つと、サイトマップ改訂でページが消えた・変わったときに孤児・別ページ化。basis（sitemapRevision/contentHash）を下書きに持つべき [INFERENCE] |

## 7. UNKNOWN（分類は lead-architect）

- U-1 印は hash 対象（版・承認に乗る）か別文書か。アイグランのサイトマップが本番で承認済みか（Firestore 未読）
- U-2 印をお客様ポータルに見せるか
- U-3 「サイトマップで事前に決める仕様」の文書（計画 §4.1 で未発見）
- U-4 Stitch の月回数上限を present と合算で守るか
- U-5 リポジトリ外: キュー・SA 権限・Secret 結び付け・TTL policy（観点 17）
- U-6 3 案を 1 文書に入れるか（1MiB）／blob 分割か
- U-7 段階 1 で今のサイト本文を読む経路（present/site.ts の流用範囲）

## 8. Regression テスト候補（確認手段つき）

1. 印なしの既存版で contentHashOf が変わらない（固定の hex と比較する unit。旧 fixture tests/functions/design-fixture.mjs の hash を流用）
2. 印なし internal を saveSitemapEdits → submit → requestDesignCopy → submitDesign が通る（tests/functions/sitemap-submit・ai-design-request・design-submit を再実行）
3. validateSitemapDoc: 印 true/false 可・文字列や他キーは unknown_key/shape（tests/unit/sitemapRules.test.mjs に追加）
4. canonicalSitemapJson: 印を変えると hash が変わる（:326 の variants に追加）／印なしと既存出力が同一
5. sitemapSig: 印だけの変更で保存が走る（tests/unit/liveSitemapUi・liveSitemap）
6. diagramOf・cleanSitemapDiagram・sitemapPostprocess が印を保つ（tests/unit/livePortalSitemap、tests/functions/ai-sitemap-validate）
7. demo と live の同等（tests/unit/sitemapDemoSame・portalSitemapDemoSame・designDemoSame）
8. present テスト全件（§4）と present-guard／deploy-guard（関門の追加で既存 mode の判定が変わらない）
9. rules: designAi をお客様・他案件の開発者が読めない／誰も書けない（tests/rules）
10. 承認後に印を変えられない（または別文書なら変えられる）ことの確認
11. 実行順: Functions 先・Hosting 後で、旧サーバー＋新クライアントの期間が無いこと（リリース手順で確認）
12. スタジオ: AI 案の無いページは今のテンプレを出す（計画 §2-3）・choosePages の出力不変（tests/unit 系 designRules）
