---
doc_id: DOC-IMPACT-FEAT008-PINS
doc_type: impact-analysis
title: デザイン ピンメモ（第 2 段階）影響分析の結果
features: [FEAT-008]
version: 0.1.0
status: draft   # 反映済み（PLAN_DESIGN_PINS 0.2.0）
owner: lead-architect
created: 2026-12-11
updated: 2026-12-11
related: [DOC-PLAN-FEAT008-PINS]
---
# デザイン ピンメモ 影響分析の結果（2026-12-11）

> impact-analyzer の指摘（HIGH / MED）と、計画 r2 での扱い。置き場所: `docs/apps/afro-cms/impact/` はこのリポジトリに無いため、ここに置く。
> 反映先は `docs/design/PLAN_DESIGN_PINS.md`（以下 PLAN）。行番号は 2026-12-11 の feat/design-pins（dc0c006）時点。

| # | 指摘 | 根拠 | 扱い（PLAN） | 持ち主 |
|---|---|---|---|---|
| a | `designDemoSame` の固定ハッシュ（BASELINE）が demo の画面にピンの道具が出ると変わる | tests/unit/designDemoSame.test.mjs:23-45（sha256 先頭 16 桁）・:332（`UPDATE_DEMO_SNAPSHOT`） | 既存 BASELINE は**変えない**（pins を渡さない描画は同じ出力）。pins ありを `BASELINE_PINS` として足し、値は `UPDATE_DEMO_SNAPSHOT=1` で出して理由と DUMP_DIR の差分（pin の要素だけ）をコミットに書く | U4（テストファイルの持ち主） |
| b | `DeviceFrame.tsx` の Props に `overlay` が無い。DesignStudioPage.tsx:80 は `frame={(p) => <DeviceFrame {...p} />}` で渡す | src/features/design/DeviceFrame.tsx:11-30・:36 | Props に `overlay?` を足して View へ渡す | U3 |
| c | `designCallableError` は resource-exhausted を AI の回数の文言にし、`version-changed` は state の汎用文へ落ちる | src/live/design.ts:361-381（:368 が resource-exhausted） | `PRECONDITION_TEXT` に version-changed を 1 行足す。ピンは `pinCallableError`（src/live/designPins.ts）で resource-exhausted（pin-limit / pin-limit-key / rate）・not-found をピンの文言にし、他は designCallableError へ。CR-2 の一覧に version-changed を足す | U5（design.ts・designPins.ts）、UT（liveDesign.test.mjs） |
| d | 画面側の禁止文字の正規表現が別に複製されている | src/features/design/designMemo.ts:18 `MEMO_FORBIDDEN_CHARS`（サーバーは functions/src/design/memo.ts:27） | 共有の `DESIGN_TEXT_BAD_CHARS`（src/shared/ai/designPins.ts）を再 export する形にする。値は不変。契約テストで同一性を確かめる | U1（定義）・U3（designMemo.ts） |
| e | `ai:gen` の生成物（functions/src/ai/shared/）を U1（designPins.ts）と U4（types.ts）が作り直す。`StudioFrameProps` は U3・U5 が依存する | scripts/gen-ai-shared.mjs、src/features/design/DesignStudioView.tsx:31-39 | 取り込み後に `npm run ai:check` を必ず再実行。StudioFrameProps は U1 で `overlay?` を足して凍結 | U1・統合 |
| f | 純粋性テストが、View から store・demo の部品を import しないことを確かめる。`avail` の行が目印 | tests/unit/designViewSplit.test.mjs:54-64・designPreviewProps.test.mjs:32-、`useState(0)` を見るのは designDemoSame・livePortalDesign | `pins/` は `@/store`・`useDemo*`・`designVariants`・`@/data/designs` を import しない。`const [avail, setAvail] = useState(0)` を変えない | U1（types.ts）・U3 |
| g | 描画の重さ: overlay の置き場所・見本の描き直し・入力の state | src/features/design/DeviceFrameView.tsx:88-100（`transform: scale` の箱）、:77 の `LightThemeOnly` | overlay は拡大縮小の箱の中。Preview を memo。入力は PinLayer の state。thumbnail には描かない。bare は /design-preview と拡大 Dialog だけ（UD-3・UX §2 と衝突するため「bare に出さない」は採らない）。Visual Gate にライト固定の枠とダークのダイアログの並びを入れる | U3・visual-designer |
| h | 購読の張り直しのキーと並び | src/live/repositories.tsx:921-929 | キーは `${pid}:${status}:${revision}`。並びはクライアント（pinNo 昇順）。`where`＋`orderBy` の複合 Index を作らない | U5 |
| i | Rules の match を 1 つにまとめた疑似コードは書けない | Firestore Rules の文法 | 2 ブロックに分け、共通の関数で読み取り条件を持つ | U1 |
| j | RUNBOOK の §17 は無い（RUNBOOK_FIREBASE は §12 で終わる）。:83 の戻し方は「Functions の 5 関数を削除」 | docs/operations/RUNBOOK_FIREBASE.md（見出し §10〜§12・:83） | 新しい §13「デザインのピン」を足し、:83 の関数の数を designPin を踏まえて書き分ける | U6 |
| k | `region-all` は export された全エンドポイントのリージョンを確かめる。designPin を index.ts に直接書くと経路が変わる | tests/functions/region-all.test.mjs:1-3、functions/src/design/index.ts:14、functions/src/index.ts:259-260 | `makeDesignFunctions` に足し、index.ts の分割代入に足す | U2 |
| l | demo には版（revision）が無い。ピンを localStorage に保存する大きさ | src/types/index.ts:277-293、src/store/DemoStore.tsx:265-280 | demo の revision は常に 1（`DEMO_PIN_REVISION`）。demo の上限は案件あたり 50 件（最悪 ≈ 90KB [INFERENCE]）。保存失敗は既存の saveFailed | U1（定数）・U4 |

## 回帰で回すテスト

- functions（エミュレータ経由だけ）: design-memo / design-save / design-submit / design-transition、stg58-build-transition / stg58-cms-emu / stg58-improve-diagnosis / stg58-quality-flow、quality-na、region、region-all
- rules: design.test.mjs
- unit: designDemoSame、designViewSplit、designPreviewProps、livePortalDesign、liveDesign（CR-2）、designMemo、designXss、liveDesignUi、liveDesignHistory

コマンドは PLAN §5 の各単位の「テスト」列。
