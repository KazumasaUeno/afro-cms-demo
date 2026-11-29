# Plan Review r1（code-reviewer。コードと構成の観点）: LIVE_DESIGN_IMPL_PLAN.md @be20d05

保存は lead-architect（担当は書き込みツールを持たない）。**判定: 条件付き承認**。BLOCKER 0・MAJOR 4・MINOR 7。MAJOR を直せば r2 不要（修正 1 回）。

## 問題なし [FACT]
- testCmd は全てファイル列挙（ディレクトリ指定・角括弧なし）。deploy-guard・deploy-build はエミュレータ不要（deploy-guard.test.mjs:7-9、deploy-build.test.mjs:9-10）。新しい tests/rules/design.test.mjs・tests/functions/design-submit|ai-design-* は test-rules.mjs:42・test-functions.mjs:57 の glob で拾われる
- 生成物 functions/src/ai/shared/ の書き手は U2-0 → U-S1 → U-S2 の順に 1 本ずつ。U-B を移動前に別コミットは sitemapDemoSame.test.mjs:11-22 と同じ型
- mutation のアンカー :347・:440 と §3 は矛盾しない。穴 1〜11 は §10 で全て担当あり。見積 16.5 人日は Unit の和と一致

## MAJOR
- **M-1 U3 ∥ U4 の隠れた依存（§4.1 Wave 4）**: `DesignPreviewPage.tsx:8`（U4）が `FloatingDeviceSwitch, ScreenToggle`、`PortalApprovalsPage.tsx:19`（U4）が `PageTabs, screenLabelOf` を `DesignStudioPage`（U3 が分割。`useDemo` を import :8）から import。並行だと置き場が衝突するか live から useDemo に届く（R-9）。→ 4 部品を demo 非依存のモジュール（例 `DesignControls.tsx`）へ移す作業を U-P か Wave 3 の 1 単位で先に行い、U3・U4 は import だけ
- **M-2 Rules の fixture が Write Scope に無い（§4 U1-1・U1-2）**: サイトマップの G1 は fixtures.mjs:410 `sitemapSeed`・:435 `siteApproveBatch` 等を使う（adminRights.test.mjs:366-373）。デザインの G1 5 経路にも seed と batch が要るが fixtures.mjs は U1-0 だけ。→ U1-1・U1-2 に「fixtures.mjs の末尾に追加だけ」を加える
- **M-3 `designAMissing` の検査関数の置き場（§3 U-S1・UK-7）**: demo は `isAnswered`・`validateAnswer`（validation.ts:24,47）に依存。validation.ts は `@/data/requirements` を import（:2）で src/shared/ai へ写せず、どの Unit の Write Scope にも無い。→ 純関数を src/shared/ai/ へ移し validation.ts は再 export、U-S1 の範囲に加え、要件定義の回帰（reqDoc 系・requirements）を testCmd に
- **M-4 エミュレータでの検証が遅い（§4.1・§7）**: (a) 段 0 のコミット自体がエミュレータで未検証（親の初回 test:rules は U1-1 の後）→ 段 0 のコミット上で 1 回回す。(b) U-F1・U-F2（4 人日）は export が INT だけ（index.ts:245-248 の型）で test:functions の初回が Wave 5。test-functions.mjs:57 はファイルで絞れない → Wave 3 の終わりに export を仮統合して親が test:functions を 1 回

## MINOR
- m-1（Q-3）: 「`@/`・`../` 以外の import 不可」は逆。使えるのは `./` と `../../types/{index,aiDraft}` だけ（gen-ai-shared.mjs:24-27）
- m-2（Q-8・U1-1）: gen-rules-questions.mjs:16-17,154-155 は区間を 1 つに固定（BEGIN/END 定数・「2 つあります」の throw）。複数区間を扱う改修が要る。要件定義書の出力が 1 バイトも変わらないことを確認項目に
- m-3（§3 hooks）: サイトマップは純関数 `src/live/sitemap.ts`（:7「React・Firebase を import しない」）・hooks `repositories.tsx:649,732`。デザインも `design.ts` は純関数、hooks は repositories.tsx
- m-4（U2）: `liveProjectView` は位置引数 6 個（projectView.ts:16）、呼び出し 5 か所（LiveProjectDetailPage:65、PortalApprovalPage:87,167、LiveSchedulePage:97、LivePortalSchedulePage:43）。7 番目は任意と契約に明記。§6 は LiveSchedulePage を変えない
- m-5（Q-10）: deploy-firebase.mjs の削除配線の検出を U-F2 と U5 が両方書く → 検出ロジックと internal 拒否のテストは U-F2、U5 は定数と export だけ
- m-6（U-F1 ∥ U-F2）: `design/internal.aiCopy` の型を 2 単位が別々に定義する恐れ → 正を U-S2（designVersion.ts）か src/types に固定
- m-7（R-9）: U3・U4 の testCmd では live の新画面から useDemo に届くかを INT まで検出できない（サイトマップは Unit で入口を足した。liveNoDemoStore.test.mjs:33「U3-b」）→ U3・U4 に入口の追加を認めるか、liveDesignUi／livePortalDesign に import 経路の検査

## 未検証
- 見積は U3（DesignStudioPage 420 行の分割）・U-P（356 行）の規模から妥当と推測 [INFERENCE]
- G1 の式数は UNKNOWN（UK-1）

## r2（差分 aa3830a..7de28fa の確認だけ）— 判定: 承認

- r1 の 11 件はすべて解消（M-1 Q-13 DesignControls・M-2 fixtures 追加・M-3 Q-14 answerValidation・M-4 段 0 の test:rules と INT-a、m-1〜m-7）。見積 17.0＋U5 で 18.0 人日
- **N-1 [MAJOR] → U-F2 の実装条件**: Q-10 の検出が `functions/lib` の index を import すると、`functions/src/index.ts:35` の `initializeApp()` と :29-32 のエミュレータ検査が、デプロイのプロセスの中で走る（このPCの ADC・gcloud 既定は別のお客様の本番）。lib が古いと古いビルドを判定する（BUG-0004 の型）。条件: (a) 定数は副作用の無いモジュール（例 `functions/lib/ai/purge.js`）だけから読み、export 名は index を import せずに確かめる（読むなら initializeApp が走らないことをテストで固定）(b) 検出の直前にビルドするか lib が src より新しいことを確かめる (c) deploy-guard のテストは一時ディレクトリの `functionsDir` を使う
- security 側の対応の妥当性はこの担当の範囲外（未確認）
