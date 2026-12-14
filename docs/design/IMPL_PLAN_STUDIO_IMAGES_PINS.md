# IMPL PLAN: スタジオ AI 3 案の画像（F1）とピン（F2）

- 作成: 2026-12-13 data-backend-architect（計画の案）／r2: 同日 Plan Review 1 回目（CR・security の REVISE）を反映。**次の Review が最後**（2 往復まで）。承認は lead が判定（自分で承認しない）
- 正: 要件＝`REQ_STUDIO_IMAGES_PINS.md`（AC は REQ §9）、データ＝`DATA_STUDIO_IMAGES_PINS.md`（DATA）、脅威＝`THREAT_STUDIO_IMAGES_PINS.md`（SO2-SEC / SO2-TEST）
- ブランチ: `feat/studio-images-pins`（origin/main 370ec60 から）。規模の見立て **XL** → security-engineer 同席・別系統モデルレビュー対象

## 0. 方針

1. 画像は「サーバーが取得 → **全部 sharp で再エンコード** → 内容 sha の文書 → HTML は sha 参照 → 画面で sha を再計算して差し込む」。ライブ提案の部品（`present/*`・`ai/site/*`・`afterHtml.ts`・`afterSrcDoc` の挙動）は変えない
2. ピンは callable 1 本。作業中は `projects/{pid}/designPins`、版は `designVersions/{vid}/designPins`。描画は既存の `LiveFrame kind="after"`（**agentId を渡さない**）の外側に固定の高さの箱と透明な層
3. `STUDIO_AI_IMAGES=off` が既定。on は deploy 関門（U0d）が法務の行を確かめてから

## 1. 変更しない部分（宣言）

- `functions/src/present/*`（`site.ts` を含む。SVG の拒否は `SiteSnapshotDeps` への注入で行う）・`functions/src/ai/site/*`（SSRF・DNS rebinding・固定ヘッダー）: **変更なし**
- ライブ提案（/present）の画面・データ・テスト（AC-I-19）
- `PRESENT_AFTER_CSP`・`LiveFrame` の sandbox / frameAttrs（AC-I-13・AC-P-11）
- `checkStudioAiHtml` / `validateStudioSavedVariant`（保存 HTML は外部 URL・data URL の画像を含まない。AC-I-05）
- `contentHash` の式（`dsg-ai@1`）・既存の承認記録・既存の版（AC-I-18）
- Stitch・Claude へ送る入力（AC-I-11）。台帳の項目と課金額（AC-I-16）
- 既存メモの文書と Rules（`firestore.rules:583-590`）・ポータルの「以前のメモ」表示
- `storage.rules`。`STUDIO_AI_MODE` の意味。`STUDIO_AI_PROJECT_COLLECTIONS` の中身（ピンのコレクションは別の定数）

## 2. 単位（Write Scope。1 単位 ≤5 ファイルを目安）

依存: U1 → U2・U4・U6・U8a ／ U2 → U3 ／ U6 → U7 ／ U8a → U8b・U9 → U10 ／ U0・U0d は先行可 ／ U5 は U1 の後（出すのは最初）

| 単位 | 内容 | Write Scope |
|---|---|---|
| **U0** 法務・保持・関門の値 | 法務の記録 §3 の下に「3.0.2 画像」: REQ NC-1 の 2 行を「2026-12-13 ユーザー判断」で追記し、行 `AI-SCOPE: studio-images` を置く。REQ §11 と「版の画像・版のピンの保持と退会時の扱い」を LEGAL REVIEW REQUIRED の候補に追加（SO2-SEC-14）。DATA_RETENTION に DATA §7 の保持（印 `STUDIO-IMAGES-PINS-RETENTION:`）。params `STUDIO_AI_IMAGES`（off\|on・既定 off・不明は off） | `docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md`、`docs/design/DATA_RETENTION_DRAFT.md`、`functions/src/studioAi/flags.ts`、`tests/functions/studio-ai-flags.test.mjs` |
| **U0d** deploy 関門（SO2-SEC-15） | `scripts/deploy-firebase.mjs` に `checkStudioImagesGuard`（`checkDesignStudioGuard` と同じ型）: ①`STUDIO_AI_IMAGES` の値が off/on 以外 → 止める ②on なのに `AI-SCOPE: studio-images` の行が無い／`STUDIO_AI_MODE=off` → 止める ③DATA_RETENTION に印が無い → 止める ④functions/lib の `DESIGN_PIN_COLLECTIONS` が期待値と違う（purge の配線漏れ）→ 止める | `scripts/deploy-firebase.mjs`、`tests/rules/studio-guard.test.mjs` |
| **U1** 共有の契約 | `src/shared/ai/studioAiImages.ts`（新）: 上限（20 枚・300KB・4MB・800 万画素・幅 1200・1 案 Stitch ≤6・`STUDIO_SITE_PHOTO_MIN=3`）、**`STUDIO_STITCH_IMAGE_ALLOW`（コード定数 `{host, pathPrefix}[]`。初期値は INV-1 の結果を Plan に追記してから。それまで空）**、`studioImageRefs(html)`、`isStudioImageDoc`。`src/shared/ai/designPins.ts`（新）: 型・`PIN_DEVICES`（幅 1280/820/390・H 8000/10000/14000・名目の画面の高さ 800/1180/844）・上限（D-U9）・入力検査・`pinPolicy`・`DESIGN_PIN_COLLECTIONS`。`studioDesignVersion.ts`: `imgHashes` | `src/shared/ai/studioAiImages.ts`、`src/shared/ai/designPins.ts`、`src/shared/ai/studioDesignVersion.ts`、`tests/unit/studioAiImages.test.mjs`、`tests/unit/designPins.test.mjs`（＋ `studioDesignVersion.test.mjs` のキー一覧 1 行） |
| **U2** 画像の取得・再エンコード・割り当て（server） | `functions/src/studioAi/images.ts`（新）: ①`reencodeStudioImage`（DATA §4.1）②`fetchStudioSiteImages`（`snapshotSite` に**常に拒否する `rasterizeSvg`** を注入・finalHost の照合・data URL → bytes → ①・トップのロゴ）③`stitchImageUrls(rawHtml)`（その案の応答だけ・許可定数の完全一致＋接頭辞）④`fetchStitchImages`（`fetchFollow`・`maxRedirects: 0`・ヘッダーを足さない → ①）⑤`assignStudioImages`（DATA §4.4 の対応の規則）⑥`saveStudioImages`（create・already-exists は件数を info）⑦`gcStudioImages` | `functions/src/studioAi/images.ts`、`tests/functions/studio-images.test.mjs`、`tests/fixtures/studio-images/*`（Stitch の生 HTML・GPS 入り JPEG・SVG・ポリグロット・巨大画素 PNG） |
| **U3** worker の配線 | brief: hasBefore かつ関門 on で U2 ②→保存→ brief に `siteImages` ほか。使い回しの run は目録の文書を getAll で確認。variant: `buildAfterHtml(..., siteImages, ...)`（`worker.ts:322`）→ 写真 <3 なら U2 ③④ → ⑤ → 保存 → commit に `images`・`imageStatus`・`imageNotes`。**`commit`（`worker.ts:349-388`）は `{ ok, finished }` を返し、finished なら ⑦**（M-4）。画像の失敗で案を失敗にしない | `functions/src/studioAi/worker.ts`、`functions/src/studioAi/index.ts`（deps）、`tests/functions/studio-ai-worker.test.mjs` |
| **U4** 依頼で版へ写す | `copyOne` の後、HTML の `studioImageRefs` ごとに作業中の画像を読み → sha・型・画素を再検査 → `aiImg/{sha}` を create（並行 4・版の中で重複は 1 回）。欠けたら `images-missing`。目録に `imgHashes`。孤児の件数を既存の `design.submitAi.orphan` に足す | `functions/src/design/submitStudio.ts`、`tests/functions/design-submit-studio.test.mjs` |
| **U5** Rules・Index | `studioAiImages`・`aiImg`・作業中 / 版の `designPins`（＋`revs`）・`designPinEvents`・`designPinStats`・`designPinMeta`・`designPinRate`（DATA §5・§6.5）。Index 1 本 | `firestore.rules`、`firestore.indexes.json`、`tests/rules/studio-images-pins.test.mjs` |
| **U6** 画面: 差し込み（純粋） | `afterImages.ts` の走査と置換を「ID → data URL を引く関数」を受ける内部関数に切り出す（`afterSrcDoc` の挙動不変）。`src/features/studioAi/studioImages.ts`（新）: `loadStudioImages`（sha 再計算・型・画素・キャッシュ）・`studioSrcDoc`・`usesAiImages` | `src/features/present/live/afterImages.ts`、`src/features/studioAi/studioImages.ts`、`tests/unit/studioImages.test.mjs`（`presentAfterImages.test.mjs` は**変えずに**通す） |
| **U7** 画面: 画像の配線 | 作業中の案・承認欄の版・**ポータルの版**で U6 を使い、**3 か所すべてに「イメージ画像（AI 生成）を含みます」**。社内だけの注記（`imageNotes`）。読み取り関数 | `src/live/studioAiApi.ts`、`src/live/aiVersionApi.ts`、`src/features/studioAi/StudioAiSectionView.tsx`、`src/features/studioAi/StudioApprovalArea.tsx`、`src/features/portal/PortalAiDesignSection.tsx`、`tests/unit/studioAiUi.test.mjs` |
| **U8a** ピンの callable（配線まで） | `functions/src/design/pins.ts`（新）: `designPin`（DATA §6.4 の順・1 TX・requestId の冪等）。`design/index.ts` で作り、**`functions/src/index.ts:261` の export に `designPin` を足す**（B-1） | `functions/src/design/pins.ts`、`functions/src/design/index.ts`、`functions/src/index.ts`、`tests/functions/design-pins.test.mjs` |
| **U8b** メモの拒否・purge | `memo.ts`: 入力検査の前に `memo-readonly`。`purgeStudioAiProject`（`handlers.ts:376-383` 付近）に `DESIGN_PIN_COLLECTIONS` と各版の `designPins`（＋revs）の削除を足す（版文書・aiHtml・aiImg は残す） | `functions/src/design/memo.ts`、`functions/src/studioAi/handlers.ts`、`tests/functions/design-memo.test.mjs`、`tests/functions/studio-ai-purge-keeps-version.test.mjs` |
| **U9** ピンの画面部品 | `PinStage`（端末を選ぶ・`LiveFrame` を幅 W×s・高さ H×s の箱に入れ外側でスクロール・透明な層でクリック → x=比・y=px/s・**y ≥ H は置かせない**・**agentId を渡さない**・srcdoc に名目の画面の高さの上書き CSS＝R-2）、`PinList`（今の HTML のピン／前の版のピン・キーボードで位置へ・座標入力で追加）、API（Q1〜Q4・callable・requestId の発行） | `src/features/studioAi/pins/PinStage.tsx`、`src/features/studioAi/pins/PinList.tsx`、`src/features/studioAi/pins/pinGeometry.ts`、`src/live/designPinsApi.ts`、`tests/unit/pinGeometry.test.mjs` |
| **U10** ピンの配線 | スタジオ 2 画面から `StudioMemoSection` を外し「ピンを見る / 置く」・未解決の件数（stats）・折りたたみの「以前のメモ（読むだけ）」。ポータル: on かつ版が依頼中/承認済みの間「ピンを見る / 置く」 | `src/features/design/DesignStudioPage.tsx`、`src/live/pages/LiveDesignStudioPage.tsx`、`src/features/studioAi/StudioApprovalArea.tsx`、`src/features/portal/PortalAiDesignSection.tsx` |

- **実装時の確認**: `origin/feat/design-pins` の callable の判定・レート制限・Revs の型・requestId（枝の `designPins.ts:40`）・PinLayer は DATA §6 と合う部分だけ流用（鍵と上限は DATA を正。そのままマージしない＝REQ §8.4）
- U7 と U10 は同じ 2 ファイル → **U7 を閉じてから U10**（並行しない）
- デモ（GitHub Pages・`demoStudioAi.ts`）は範囲外（Q-4）

## 3. テスト

### 3.1 AC ごと

| AC | 単位 | テスト |
|---|---|---|
| AC-I-01 | U3 | site の写真 3 枚 → 3 案の `images` が site のみ・Stitch の取得 0 回 |
| AC-I-02 | U2/U3 | ロゴあり → header に logo の sha／なし・SVG のみ → 隠す・Stitch をロゴ枠に入れない |
| AC-I-03 | U2/U3 | site 2 枚 → site を先に、空き枠に Stitch（対応の規則どおり・数の不一致では文書の順） |
| AC-I-04 | U3 | hasBefore 偽 → site の取得 0 回・Stitch だけ |
| AC-I-05 | U2/U3 | 保存 HTML ≤300KB・`checkStudioAiHtml` 空・`data-pimg` は hex64 か空 |
| AC-I-06 | U6 | bytes を 1 バイト変える → プレースホルダー |
| AC-I-07 | U4 | 依頼 → 作業中の画像を全削除 → 版だけで描ける |
| AC-I-08 | U4 | 参照画像を 1 枚消して依頼 → `images-missing`・版も承認記録も無い |
| AC-I-09 | U3 | site 全失敗 → 案 ready・`site-failed`・台帳の額は同じ |
| AC-I-10 | U2 | 許可外ホスト・3xx・SVG・5MB 超・型の偽装 → 保存 0 |
| AC-I-11 | U3 | `stitch.generate`・`claude.*` の引数が画像 on/off で同一 |
| AC-I-12 | U6/U7 | source=stitch を使う案だけ文言（作業中・承認欄・**ポータル**の 3 か所） |
| AC-I-13 | U6/U7 | sandbox="" と CSP を固定（`studioAiUi.test.mjs`） |
| AC-I-14 | U5 | 下の SO2-TEST-12 |
| AC-I-15 | U3/U8b | ページ削除 → 作業中の画像 0・版の画像は残る |
| AC-I-16 | U3 | 画像 on/off で台帳の額が同じ |
| AC-I-17 | U2 | 30 枚・10MB の入力 → 20 枚・4MB 以下 |
| AC-I-18 | U6/U7 | 既存の版・案がそのまま描ける |
| AC-I-19 | U6 | `presentAfterImages`・`presentAfterRoundtrip` を変えずに全件緑（件数を報告） |
| AC-I-20 | U0/U3 | off / 未設定 / 不明 → fetch 0 回・画像文書 0 |
| AC-P-01 | U8b/U10 | `saveDesignMemo` → `memo-readonly`・文書不変／「以前のメモ」が読める |
| AC-P-02 | U9/U8a | 3 端末 × 縮尺 3 種でクリック → 保存値 → 表示位置が往復一致・H 以上は置けない |
| AC-P-03 | U8a | 協力会社の 5 op すべて拒否（Rules では読める） |
| AC-P-04 | U8a/U9 | curSha を変える → 前の版へ・status 不変 |
| AC-P-05〜08・12 | U8a/U5 | 下の SO2-TEST-17・23 |
| AC-P-09 | U8a | SO2-TEST-22 |
| AC-P-10 | U9 | SO2-TEST-20 |
| AC-P-11 | U9 | SO2-TEST-21・PinStage の iframe 属性が `frameAttrs` と同一 |
| AC-P-13 | U8a/U10 | stats が作成・解決・削除で増減し画面に出る |
| AC-P-14 | U9 | キーボードだけで一覧 → 位置へ・座標入力で追加 |

### 3.2 THREAT のテスト（SO2-TEST-NN → 単位・テストファイル）

| SO2-TEST | 単位 | 置き場 |
|---|---|---|
| 01 私設 IP・メタデータ IP・10 進 IP | U2 | `studio-images.test.mjs` |
| 02 許可ホストの URL が 302 | U2 | 同上（maxRedirects 0 で不採用） |
| 03 DNS rebinding（1 回目公開・2 回目私設） | U2 | 同上（`ai/site/*` は変えず、呼び出し経路で固定） |
| 04 `evil.googleusercontent.com`・別パス・応答に無い URL | U2 | 同上 |
| 05 Authorization・API キー・Cookie が無い（ヘッダーを記録するスタブ） | U2 | 同上 |
| 06 300KB 以下で 30000×30000・圧縮爆弾 → 拒否／≤800 万画素・w/h は実寸 | U2 | 同上 |
| 07 SVG・GIF・script 入り SVG・ポリグロット・GPS 入り JPEG（**site 側の SVG**・**300KB 未満の画像も再エンコード**・EXIF が消える） | U2 | 同上 |
| 08 image/png の中身 HTML・.png の HTML | U2 | 同上 |
| 09 50 枚・10MB・遅い応答 → 打ち切り・案は ready | U2/U3 | 同上・`studio-ai-worker.test.mjs` |
| 10 sha 不一致・mime 詐称・`"` を含む値・13MB → 差し込まない | U6 | `studioImages.test.mjs` |
| 11 承認後の画像の set（Admin 経路も）→ 失敗・欠けた sha → failed-precondition | U4 | `design-submit-studio.test.mjs` |
| 12 Rules: internal・他案件・目録に無い sha・customerVisible=false → 拒否、list 拒否、担当外拒否 | U5 | `studio-images-pins.test.mjs` |
| 13 協力会社は担当案件だけ | U5 | 同上 |
| 14 ページ削除・purge で作業中の画像 0・版の画像は残る | U3/U8b | `studio-ai-worker`・`studio-ai-purge-keeps-version` |
| 15 on・法務の行なし → deploy 関門が失敗・既定 off | U0d | `studio-guard.test.mjs` |
| 16 送信スナップショットが前後で同じ | U3 | `studio-ai-worker.test.mjs` |
| 17 役割×mode×ctx×status×作成者の全行（直呼び出し） | U1/U8a | `designPins.test.mjs`（`pinPolicy`）・`design-pins.test.mjs` |
| 18 承認とピン作成の並行 → approved 後のお客様のピンが残らない | U8a | `design-pins.test.mjs`（エミュレータの TX） |
| 19 余分なキー・htmlSha・uid・x=1.5・NaN・y=-1・device="watch" | U1/U8a | 同上 |
| 20 本文の `<img onerror>`・`<svg onload>`・U+202E・`dangerouslySetInnerHTML` の Grep 0 件 | U8a/U9 | `design-pins.test.mjs`・`pinGeometry.test.mjs`（Grep は verifying-work で実行） |
| 21 ピン操作の前後で sandbox・srcdoc が同一 | U9 | `pinGeometry.test.mjs` |
| 22 1 分 31 件・鍵 201 件・案件 5,001 件・当日 601 件・Revs 51 → resource-exhausted | U8a | `design-pins.test.mjs` |
| 23 お客様が work・他版・Revs を get/list → 拒否・client write 全拒否 | U5 | `studio-images-pins.test.mjs` |
| 24 削除後に本文が文書にも Revs にも無い・purge でピン・Revs 0 | U8a/U8b | `design-pins`・`studio-ai-purge-keeps-version` |
| 25 `saveDesignMemo` の直呼び出し → 拒否 | U8b | `design-memo.test.mjs` |
| 26 取得失敗・ピン作成のログに URL のパス・クエリ・本文・画像のバイトが無い | U2/U8a | **画像側（U2）＝`tests/functions/studio-images.test.mjs` の「TEST-26」**（ログを捕まえて検査・実装済み）。ピン側は `design-pins.test.mjs`（U8a） |

- **Rules はエミュレータの緑だけを根拠にしない**: お客様の版のピン・`aiImg` の読み取りを本番の Rules で 1 回確認（確認用案件で・qa）
- E2E: Focused（ピンを置く・版の画像が出る）だけ毎回。Full は Release Gate（`DEFERRED_TO_RELEASE_GATE`）

## 4. Migration / Rollback

| 項目 | 内容 |
|---|---|
| 既存データの移行 | なし。既存の案・版は画像なしで描ける。既存メモは移行しない・消さない |
| 新しいコレクション | 追加だけ（DATA §1・§6.3） |
| 版の目録 | `imgHashes` を足すだけ（古い画面は無視） |
| Rollback（画像） | `STUDIO_AI_IMAGES=off` に戻す → **`defineString` なので functions の再 deploy が要る**（即時ではない。M-5）。または functions を前の版へ。保存済みの画像入りの案は古い画面でもプレースホルダーで描ける |
| Rollback（ピン） | hosting と functions を前の版へ → メモ欄と書き込みが戻る。ピンのデータは残るが壊れない |
| 戻せないもの | なし（削除・型変更なし）。法務の記録・保持の追記は文書 |

## 5. コスト・読み取り（DATA §9）

追加の AI 費用 0。表示で画像 ≤20 読み。ピンを開く ≤500 読み・作成 1 件 読み 7／書き 5。月の増分 [INFERENCE] 数百円以下 → platform が on の 1 か月後に実測。依頼の所要時間は未計測 → qa（10 ページ × 20 枚）。

## 6. 出す順序

1. **Rules・Index**（U5）→ Index の構築完了を確認
2. **functions**（U0・U2〜U4・U8a・U8b）。`STUDIO_AI_IMAGES=off` のまま。deploy 関門（U0d）が通ること
3. **hosting**（U6・U7・U9・U10）。2 と 3 は**続けて出す**（間に `saveDesignMemo` が `memo-readonly` を返すのにメモ欄が見える時間を作らない）
4. internal で確認 → **on の前提条件**: ①法務の行がマージ済み（関門が確認）②INV-1 の結果で許可定数を入れた版が Review 済み ③**platform がメモリ（concurrency 3 × sharp）を確認**（M-6）→ `STUDIO_AI_IMAGES=on` で functions を再 deploy

- デプロイそのものはユーザーの指示があるときだけ（auto mode の規則）

## 7. リスク

| ID | リスク | 対策 |
|---|---|---|
| R-1 | Stitch の画像 URL が鍵必須・リダイレクト必須・短命（INV-1） | 鍵は付けない（SO2-SEC-05）。鍵・リダイレクトが要るなら**実装を止めて再レビュー**。それまで許可定数は空＝Stitch の画像なし（site だけ／プレースホルダー）。取得は生成直後の同じ task 内 |
| R-1 結果 | **INV-1（2026-12-15 実測。架空のパン屋の求人ページで Stitch に 2 回生成。1 回目は写真 1 枚で HTML なし→本番と同じく 1 回作り直し）**: 画像 3 枚とも `lh3.googleusercontent.com/aida/…`（長さ 279）。鍵なしの GET は **302 で lh3.google.com へ転送**（ログインが要る形）。公開の書き出しで見た `/aida-public`（鍵なし 200）には 0/3 一致 | **[DECISION] 許可定数は空のまま**（鍵・転送が要るため R-1 どおり実装しない。Stitch の画像は使わず、サイトの写真と AI の生成画像だけ）。再開するなら鍵を付けずに取れる方法が出たときに再レビュー |
| R-2 | 固定の高さで `100vh`・`min-h-screen`・`h-screen` の区画が数千 px に伸びる | ピンモードの srcdoc にだけ、名目の画面の高さで上書きする `<style>`（スタジオとポータルで同じ関数）。inline の `100vh` は残る → 見本 5 件で実測し、ずれが大きければ (b) 枠のサイトへ（lead 判断） |
| R-3 | 依頼の時間（60 ページ × 20 枚） | 版の中で重複 1 回・並行 4。実測で不足なら platform・lead と判断 |
| R-4 | worker のメモリ（sharp × concurrency 3） | on の前に platform が確認（§6-4） |
| R-5 | 今のサイトの画像の人物・著作物 | 外部 AI へ送らない・URL を残さない・EXIF を落とす・purge で作業中を消す。版の画像の保持は法務の候補（結論は出さない） |
| R-6 | stats・meta の二重計上・負数 | 同じ TX・requestId の冪等・不整合は `design.invariant` |
| R-7 | 画像込みの srcdoc が重い | 画面の 12MB 上限で打ち切り。3 秒の目標は qa が実測 |
| R-8 | 枝の流用で旧 DOM 前提が混ざる | 流用は callable の判定・Revs・requestId の型だけ。画面部品は U9 で作り直す |
| R-9 | Stitch 画像の対応の規則（生と built の `<img>` の数）が崩れる | 数の一致を検査し、不一致は文書の順の割り当てに落とす（fixture で両方をテスト） |

## 8. 引き渡し条件

- GC・関門・stats の検査・purge の追加は**呼び出し元まで配線**し、呼ばれたことをテストで確かめる
- 重複を正常として捨てる分岐（already-exists・GC 済み・同じ requestId）は件数をログに出す
- 完了報告に AC・SO2-TEST ごとのテスト件数と、未計測（依頼の時間・表示 3 秒・月額・メモリ）を「未計測」と書く

## 9. Open Questions

| ID | 問い | 推奨 | 誰へ |
|---|---|---|---|
| Q-1 | 社内が旧版（取り下げ済み）にピンを作れるか | 作れない（resolve / reopen のみ。DATA §6.4 で仮置き） | lead / PM |
| Q-2 | お客様に「前回承認した版」（`dsgnVerVisible` の第 2 条件）のピンも見せるか | 見せる（aiHtml と同じ式） | PM |
| Q-3 | 案件の削除（退会）の処理の実体と、新しいコレクションの追加先 | 確認して U8b に足す | lead |
| Q-4 | デモ（GitHub Pages）のメモ欄をピンに置き換えるか | 今回は範囲外（次の単位） | lead / ユーザー |
| Q-5 | INV-1 の結果（ホスト・パス形・鍵・リダイレクト・有効期限） | 結果を本書 U1 に追記して Review。鍵・リダイレクトが要るなら再レビュー | backend → security |
