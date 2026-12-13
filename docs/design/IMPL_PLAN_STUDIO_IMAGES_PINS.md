# IMPL PLAN: スタジオ AI 3 案の画像（F1）とピン（F2）

- 作成: 2026-12-13 data-backend-architect（計画の案。**承認は lead-architect 以外のレビューを経て lead が判定**。自分で承認しない）
- 正: 要件＝`REQ_STUDIO_IMAGES_PINS.md`（AC の ID は REQ §9）、データ＝`DATA_STUDIO_IMAGES_PINS.md`（以下 DATA）
- ブランチ: `feat/studio-images-pins`（origin/main 370ec60 から）。規模の見立て: **XL**（Rules・新コレクション・外部取得・個人情報を含みうる画像・お客様が書ける機能）→ security-engineer 同席・別系統モデルレビュー対象

## 0. 方針（3 行）

1. 画像は「サーバーが取得・検査・縮小 → 内容 sha の文書 → HTML は sha 参照 → 画面で sha を再計算して差し込む」。ライブ提案（`present/*`・`afterHtml.ts`・`afterSrcDoc` の挙動）は変えない
2. ピンは新しい callable 1 本と 4 コレクション。描画は既存の `LiveFrame kind="after"` をそのまま使い、外側に固定の高さの箱と透明な層を重ねる（iframe・sandbox・CSP に触らない）
3. 関門 `STUDIO_AI_IMAGES=off` を既定にし、法務の記録（U0）が入るまで画像は動かない

## 1. 変更しない部分（宣言）

- `functions/src/present/afterHtml.ts`・`present/imageInventory.ts`・`present/sanitize.ts`・`ai/site/*`（SSRF の守り）: **変更なし**（読むだけ・呼ぶだけ）。`present/site.ts` は内部関数 1 つを export するだけ（中身を変えない）
- ライブ提案（/present）の画面・データ・テスト（AC-I-19）
- `PRESENT_AFTER_CSP`・`LiveFrame` の sandbox / frameAttrs（AC-I-13・AC-P-11）
- `checkStudioAiHtml` / `validateStudioSavedVariant` の規則（保存 HTML は今と同じく外部 URL・data URL の画像を含まない。AC-I-05）
- `contentHash` の式（`dsg-ai@1`）・既存の承認記録・既存の版（画像なしでそのまま描ける。AC-I-18）
- Stitch・Claude へ送る入力（AC-I-11）。台帳（studioBook）の項目と課金額（AC-I-16）
- 既存メモの文書と Rules（`firestore.rules:583-590`）。ポータルの「以前のメモ」表示
- `storage.rules`（Storage は使わない）
- `STUDIO_AI_MODE` の意味（internal / on）

## 2. 単位（Write Scope。1 単位 ≤5 ファイルを目安）

依存: U0 → U3 の on 化 ／ U1 → U2・U4・U6・U8 ／ U2 → U3 ／ U6 → U7 ／ U8 → U9 → U10 ／ U5 は U1 の後いつでも（出すのは最初）

| 単位 | 内容 | Write Scope |
|---|---|---|
| **U0** 法務の記録と関門 | 法務の記録 §3 の下に「3.0.2 画像」として REQ NC-1 の 2 行を「2026-12-13 ユーザー判断」で追記（LEGAL REVIEW REQUIRED の候補 REQ §11 も併記）。params `STUDIO_AI_IMAGES`（off\|on・既定 off・不明は off）と `STUDIO_STITCH_IMAGE_HOSTS`（空なら Stitch の画像を取らない）を足す | `docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md`、`functions/src/studioAi/flags.ts`、`tests/functions/studio-ai-flags.test.mjs` |
| **U1** 共有の契約 | `src/shared/ai/studioAiImages.ts`（新）: 上限（20 枚・300KB・4MB・1 案 Stitch ≤6・`STUDIO_SITE_PHOTO_MIN=3`）、`studioImageRefs(html)`（`data-pimg`/`data-pbg` の sha を文書の順に・hex64 だけ）、`isStudioImageDoc`。`src/shared/ai/designPins.ts`（新）: 型・`PIN_DEVICES`（幅 1280/820/390・固定の高さ 8000/10000/14000・名目の画面の高さ 800/1180/844）・入力の検査・`pinPolicy`（REQ §7.2 の表を純粋関数に）。`studioDesignVersion.ts`: 目録に `imgHashes`（キー一覧も）。`gen-ai-shared` で functions へ写す | `src/shared/ai/studioAiImages.ts`、`src/shared/ai/designPins.ts`、`src/shared/ai/studioDesignVersion.ts`、`tests/unit/studioAiImages.test.mjs`、`tests/unit/designPins.test.mjs`（＋ `tests/unit/studioDesignVersion.test.mjs` のキー一覧 1 行） |
| **U2** 画像の取得と割り当て（server） | `functions/src/studioAi/images.ts`（新）: ①`fetchStudioSiteImages`（`snapshotSite` を呼び、`finalHost` が siteUrl と同じでなければ使わない。Before の `data-pid` の data URL を bytes に戻し sha。ロゴが無く path≠`/` ならトップから logo だけ）②`stitchImageUrls(rawHtml)`（img src・inline background-image を文書の順に）③`fetchStitchImages`（許可ホストだけ・`fetchInlineImage` を使う）④`assignStudioImages(builtHtml, idToSha, stitchShas)`（数値 ID → sha、空の枠を Stitch で 1 回ずつ。ロゴ・隠した枠は触らない）⑤`saveStudioImages`（create・already-exists は再利用を件数で info）⑥`gcStudioImages`。`present/site.ts` は `fetchInlineImage` を export するだけ | `functions/src/studioAi/images.ts`、`functions/src/present/site.ts`（export 1 行）、`tests/functions/studio-images.test.mjs`、`tests/fixtures/studio-images/*`（Stitch の生 HTML の見本） |
| **U3** worker の配線 | brief: hasBefore かつ関門 on のとき U2 ①→保存→ brief に `siteImages`・`siteImageStatus`。使い回しの run は brief の目録を使い、文書の存在を getAll で確かめる。variant: `buildAfterHtml(..., siteImages, ...)`（`worker.ts:322` の null を置き換え）→ 写真 <3 なら U2 ②③ → ④ → 保存 → commit に `images`・`imageStatus`・`imageNotes`。commit が finished を返したら ⑥。画像の失敗で案を失敗にしない | `functions/src/studioAi/worker.ts`、`functions/src/studioAi/index.ts`（deps に site fetcher・codec）、`tests/functions/studio-ai-worker.test.mjs` |
| **U4** 依頼で版へ写す | `copyOne` の後に、HTML の `studioImageRefs` ごとに作業中の画像を読み → sha 再計算・型・上限 → `aiImg/{sha}` を create（ページ内 並行 4・版の中で sha の重複は 1 回）。欠けたら `images-missing`（failed-precondition）。目録に `imgHashes`。孤児は既存の `design.submitAi.orphan` に画像の件数を足す | `functions/src/design/submitStudio.ts`、`tests/functions/design-submit-studio.test.mjs` |
| **U5** Rules・Index | `studioAiImages`（admin・担当の get/list）、`aiImg`（aiHtml と同型＋ `imgHashes`）、`designPins`（社内 get/list・お客様 list/get は DATA §6.3 の式）、`designPins/*/revs`・`designPinEvents`・`designPinStats`（社内だけ）、`designPinRate`（全拒否）。書き込みは全員 false。Index 2 本 | `firestore.rules`、`firestore.indexes.json`、`tests/rules/studio-images-pins.test.mjs` |
| **U6** 画面: 差し込み（純粋） | `afterImages.ts` の走査と置換を「ID → data URL を引く関数」を受け取る内部関数に切り出し、`afterSrcDoc` はそれを呼ぶだけにする（挙動不変）。`src/features/studioAi/studioImages.ts`（新）: `loadStudioImages(shas, fetchDoc)`（bytes の sha 再計算・型・画素・sha でキャッシュ）、`studioSrcDoc(html, images)`、`usesAiImages(html, images)` | `src/features/present/live/afterImages.ts`、`src/features/studioAi/studioImages.ts`、`tests/unit/studioImages.test.mjs`（`presentAfterImages.test.mjs` は**変えずに**通す） |
| **U7** 画面: 画像の配線 | スタジオの案（作業中）・承認欄の版・ポータルの版で U6 を使う。「イメージ画像（AI 生成）を含みます」と社内だけの注記（`imageNotes`）。読み取り関数（作業中 `studioAiImages`・版 `aiImg`） | `src/live/studioAiApi.ts`、`src/live/aiVersionApi.ts`、`src/features/studioAi/StudioAiSectionView.tsx`、`src/features/studioAi/StudioApprovalArea.tsx`、`src/features/portal/PortalAiDesignSection.tsx` |
| **U8** ピンの callable・メモの拒否 | `functions/src/design/pins.ts`（新）: `designPin`（op＝create/edit/resolve/reopen/delete。DATA §6.4 の順で判定・1 TX）。`memo.ts`: 入力検査の前に `memo-readonly`。登録 | `functions/src/design/pins.ts`、`functions/src/design/memo.ts`、`functions/src/design/index.ts`、`tests/functions/design-pins.test.mjs`、`tests/functions/design-memo.test.mjs` |
| **U9** ピンの画面部品 | `PinStage`（端末を選ぶ・`LiveFrame` を幅 W×s・高さ H×s の箱に入れ外側でスクロール・透明な層でクリック → x=比・y=px/s。srcdoc に名目の画面の高さの上書き CSS を足す＝R-2）、`PinList`（今の HTML のピン／前の版のピン・キーボードで位置へ・「この位置に追加」で座標入力）、API（Q1・Q2 の購読・callable） | `src/features/studioAi/pins/PinStage.tsx`、`src/features/studioAi/pins/PinList.tsx`、`src/live/designPinsApi.ts`、`src/features/studioAi/pins/pinGeometry.ts`、`tests/unit/pinGeometry.test.mjs` |
| **U10** ピンの配線 | スタジオ 2 画面から `StudioMemoSection` を外し「ピンを見る / 置く」と未解決の件数（stats）・折りたたみの「以前のメモ（読むだけ）」。ポータル: `on` かつ版が依頼中/承認済みの間、版の案に「ピンを見る / 置く」 | `src/features/design/DesignStudioPage.tsx`、`src/live/pages/LiveDesignStudioPage.tsx`、`src/features/studioAi/StudioApprovalArea.tsx`、`src/features/portal/PortalAiDesignSection.tsx` |

- **実装時の確認**: `origin/feat/design-pins` の callable の権限判定・レート制限・Revs の型・PinLayer は、DATA §6 と合う部分だけ流用する（鍵は §6.1 に作り直す。そのままマージしない＝REQ §8.4）。値が DATA の [TARGET]（1 分 30 件・200 件）と違えば枝の値を採り DATA を直す
- U7 と U10 は同じ 2 ファイル（`StudioApprovalArea.tsx`・`PortalAiDesignSection.tsx`）に触る → **U7 を先に閉じてから U10**（並行しない）
- デモ（GitHub Pages・`demoStudioAi.ts`）: 今回は範囲外。デモのメモ欄の扱いは Q-4

## 3. テスト（AC ごと）

| AC | 単位 | テスト（種類） |
|---|---|---|
| AC-I-01 | U3 | site の写真 3 枚の fixture → 3 案の `images` が source=site のみ・Stitch の取得 0 回（functions） |
| AC-I-02 | U2/U3 | ロゴあり → header の img が logo の sha／ロゴなし → 隠す・Stitch の画像をロゴ枠に入れない（unit） |
| AC-I-03 | U2/U3 | site 2 枚 → site を先に（各 2 回まで）、残りの空き枠に Stitch（文書の順・1 回ずつ） |
| AC-I-04 | U3 | hasBefore 偽 → site の取得 0 回・Stitch だけ |
| AC-I-05 | U2/U3 | 保存 HTML ≤300KB・`checkStudioAiHtml` 空・`data-pimg` は hex64 か空だけ |
| AC-I-06 | U6 | 画像文書の bytes を 1 バイト変える → その枠はプレースホルダー（unit） |
| AC-I-07 | U4 | 依頼 → 作業中の `studioAiImages` を全削除 → 版の `aiImg` だけで全画像が描ける |
| AC-I-08 | U4 | 参照画像を 1 枚消して依頼 → `images-missing`・版も承認記録も作られない |
| AC-I-09 | U3 | site の取得を全失敗に → 案 ready・`imageNotes` に site-failed・台帳の額は同じ |
| AC-I-10 | U2 | 許可外ホスト・私設 IP へのリダイレクト・SVG（Stitch 側）・5MB 超・拡張子 png で中身 html → いずれも保存 0（偽申告の fixture） |
| AC-I-11 | U3 | `stitch.generate`・`claude.brief`・`claude.check` の引数を画像の on/off で比較し同一 |
| AC-I-12 | U6/U7 | source=stitch を 1 枚使う案だけ表示文言が出る（unit＋画面のテスト） |
| AC-I-13 | U6/U7 | `frameAttrs` の sandbox="" と CSP の文字列を固定（既存 `studioAiUi.test.mjs` に追記） |
| AC-I-14 | U5 | internal 版（customerVisible false）の `aiImg` をお客様が読めない・on 版で imgHashes にある sha だけ読める・作業中は常に拒否（rules） |
| AC-I-15 | U3 | `deleteStudioAiPage` → `studioAiImages` 0 件・版の `aiImg` は残る |
| AC-I-16 | U3 | 画像 on/off で台帳の settle 額が同じ |
| AC-I-17 | U2 | 30 枚・合計 10MB の入力 → 20 枚・4MB 以下 |
| AC-I-18 | U6/U7 | 既存の版（imgHashes なし・`data-pimg=""`）と既存の案がそのまま描ける |
| AC-I-19 | U6 | `presentAfterImages`・`presentAfterRoundtrip` を変更せずに全件緑（件数を報告に書く） |
| AC-I-20 | U0/U3 | `STUDIO_AI_IMAGES` が off / 未設定 / 不明 → fetch の呼び出し 0 回・画像文書 0 件 |
| AC-P-01 | U8/U10 | `saveDesignMemo` → `memo-readonly`・文書不変／スタジオにメモ欄が無く「以前のメモ」が読める |
| AC-P-02 | U9 | `pinGeometry`: 3 端末 × 縮尺 3 種で「クリック → 保存値 → 表示位置」が往復で一致（unit）＋作成の callable |
| AC-P-03 | U8 | 協力会社の 5 op すべて permission-denied（Rules では読める） |
| AC-P-04 | U8/U9 | curSha を変える → そのピンは「前の版」へ・status 不変 |
| AC-P-05 | U8 | mode internal でお客様の create → 拒否（UI を通さない直接呼び出し） |
| AC-P-06 | U8/U5 | on・requested でお客様が作成・社内のピンも list できる／approved で create・edit・delete 拒否 |
| AC-P-07 | U8 | お客様が社内・他のお客様のピンを edit / delete → permission-denied |
| AC-P-08 | U8/U5 | 他案件の pid・他案件の pinId → permission-denied（存在しない場合と同じ応答） |
| AC-P-09 | U8 | 31 件/分 → `rate`、201 件目 → `limit`（理由のコード） |
| AC-P-10 | U9 | 本文 `<img src=x onerror=…>` が文字として出る |
| AC-P-11 | U9 | PinStage の iframe の属性が `frameAttrs` と同一・srcdoc 以外の経路で中へ書かない |
| AC-P-12 | U8 | archived → 全 op が `archived` |
| AC-P-13 | U8/U10 | stats の open / openClient が作成・解決・削除で増減し、画面に出る |
| AC-P-14 | U9 | キーボードだけで一覧 → 位置へスクロール・座標入力で追加（画面のテスト） |

- **Rules はエミュレータの緑を根拠にしない**: U5 のお客様 list の式（`resource.data.ctx` を `dsgnVerVisible` に渡す）は、本番の Rules で 1 回だけ実機確認する（確認用の案件で・qa）
- E2E: Focused（スタジオでピンを置く・版の画像が出る）だけ毎回。Full は Release Gate（`DEFERRED_TO_RELEASE_GATE`）

## 4. Migration / Rollback

| 項目 | 内容 |
|---|---|
| 既存データの移行 | なし。既存の案・版は画像なしのまま描ける（後方互換）。既存メモは移行しない・消さない |
| 新しいコレクション | `studioAiImages`・`aiImg`・`designPins`(+`revs`)・`designPinEvents`・`designPinStats`・`designPinRate`。どれも追加だけ |
| 版の目録 | `imgHashes` を足すだけ（古いクライアントは未知のキーを無視する＝`aiVersionRead.ts:94-113` で確認） |
| Rollback（画像） | ①`STUDIO_AI_IMAGES=off`（即時・再 deploy 不要の範囲は params の扱い次第＝platform 確認）②functions を前の版へ → 新しい案は画像なし。保存済みの画像入りの案は古い画面でもプレースホルダーで描ける（`data-pimg` の値を見ないため） |
| Rollback（ピン） | hosting と functions を前の版へ → メモ欄と `saveDesignMemo` の書き込みが戻る。ピンのデータは残るが読む画面が無いだけ（壊れない） |
| 戻せないもの | なし（削除・型変更を含まない）。法務の記録の追記は文書なので戻せる |

## 5. コスト・読み取り（DATA §9 の要約）

- 追加の AI 費用 0。1 ページの表示で画像 ≤20 読み（sha でキャッシュ）。ピンモード 1 回 ≤500 読み（通常は数十）・作成 1 件 読み 5〜6／書き 4
- 月の増分は [INFERENCE] 数百円以下。**実測**: platform-engineer が本番の on から 1 か月後に Firestore の保存量・転送量を確認し DATA §9 を差し替える
- 依頼の所要時間（画像の写し込み）は未計測 → qa が 10 ページ・各 20 枚の案件で計測（300 秒に対する余裕）

## 6. 出す順序

1. **Rules・Index**（U5）: `firebase deploy --only firestore:rules,firestore:indexes`。Index の構築完了を確認してから次へ
2. **functions**（U0・U2〜U4・U8）: `STUDIO_AI_IMAGES=off` のまま。`designPin` が出ても古い画面は呼ばない
3. **hosting**（U6・U7・U9・U10）
4. 社内で確認（internal）→ 法務の記録（U0）がマージ済みであることを確認 → `STUDIO_STITCH_IMAGE_HOSTS` を INV-1 の値に → `STUDIO_AI_IMAGES=on`（functions の再 deploy）

- functions 先・hosting 後の間: 新しい案は画像の sha を持つが古い画面はプレースホルダー（今と同じ見た目）。メモ欄はまだ見えるが `saveDesignMemo` は `memo-readonly` を返す → **2 と 3 は同じ作業の中で続けて出す**（間を空けない）
- デプロイそのものはユーザーの指示があるときだけ（auto mode の規則）

## 7. リスク

| ID | リスク | 対策 |
|---|---|---|
| R-1 | Stitch の画像 URL が鍵必須・短命（INV-1） | 許可ホストが空なら Stitch の画像を取らない（site だけ／プレースホルダー）。鍵を付けるのは許可ホストへの最初のリクエストだけ・リダイレクト先には付けない。取得は生成の直後（同じ task 内）に行う |
| R-2 | 固定の高さ（8000 等）で描くと `100vh`・`min-h-screen`・`h-screen` の区画が数千 px に伸びる（`afterHtml.ts` に vh の処理なし＝grep 0 件） | ピンモードの srcdoc にだけ、名目の画面の高さで `min-h-screen`/`h-screen`/`h-[100vh]` 等を上書きする `<style>` を足す（スタジオとポータルで同じ関数＝座標が一致）。inline の `100vh` は残る → 見本 HTML 5 件で実測し、ずれが大きければ (b) 枠のサイトへ（lead 判断） |
| R-3 | 依頼の時間（最大 60 ページ × 20 枚の写し） | 版の中で sha の重複は 1 回・並行 4。実測で不足なら 1GiB／ページ単位の分割を platform・lead と判断 |
| R-4 | お客様の list の Rules 式が本番で拒否される（resource.data を get の引数に使う形） | Q2 に customerVisible の等号を必ず付ける。本番で 1 回確認。駄目なら版ごとの文書 ID 接頭辞の get に変更（設計の差し替えは data が行う） |
| R-5 | 今のサイトの画像に人物（個人情報）・他者の著作物 | 外部 AI へ送らない・URL を残さない・案件の削除で消す（DATA §7 の U-1 を閉じること）。法的結論は LEGAL REVIEW REQUIRED のまま |
| R-6 | stats の二重計上・負数 | 同じ TX で増減。不整合は `design.invariant` を出し、数え直しで直す（無音で丸めない） |
| R-7 | 画像込みの srcdoc が重い（最大 4MB × 3 案） | 画面の 12MB の上限（G-7）を超える分は灰色。3 秒の目標（REQ §12）は qa が実測 |
| R-8 | `feat/design-pins` の流用で旧 DOM 前提が混ざる | 流用は callable の判定・Revs の型だけ。画面部品は U9 で作り直す |

## 8. 引き渡し条件（実装担当へ）

- GC・関門・stats の検査は**呼び出し元まで配線**し、テストで「呼ばれたこと」を確かめる（定義だけで終えない）
- 重複を正常として捨てる分岐（already-exists・GC 済み）は件数をログに出す
- 新しい 4 コレクションを案件の削除の対象に入れる（DATA §7 U-1）
- 完了報告に、AC ごとのテスト件数と、未計測の項目（依頼の時間・表示の 3 秒・月額）を「未計測」と書く

## 9. Open Questions

| ID | 問い | 推奨 | 誰へ |
|---|---|---|---|
| Q-1 | 版の文脈で、社内が承認前の旧版（取り下げ済み）にピンを作れるか | 作れない（今の版だけ。旧版は resolve / reopen のみ） | lead / PM |
| Q-2 | お客様が見るピンの範囲に「前回承認した版」（`dsgnVerVisible` の第 2 条件）を含めるか | 含める（aiHtml と同じ式で揃える） | PM |
| Q-3 | 案件の削除（退会）の処理の実体と、新しいコレクションの追加先 | 確認して U8 の Write Scope に足す | lead |
| Q-4 | デモ（GitHub Pages）のメモ欄をピンに置き換えるか | 今回は範囲外（本番＝デモの見た目の原則に反するので次の単位で） | lead / ユーザー |
| Q-5 | INV-1 の結果、Stitch の画像の取得に鍵が要る場合の扱い（R-1） | 鍵は許可ホストへの最初の 1 回だけ。駄目なら Stitch の画像なし | security / lead |

## LA 判断（2026-12-13 lead-architect）
- Q-1 旧版へのピン: 付けない（前の版のピンは一覧で読むだけ）。
- Q-2 前回承認した版: そのまま残す（画像なしの HTML でも承認は有効。再依頼は任意）。
- Q-4 デモのメモ欄: 本番に合わせて外し、ピンは本番の部品で見本データを描く（本番反映と同時にデモも合わせる）。
- 案件の削除（退会）処理が見つからない件: 既存の版・aiHtml と同じ扱い（退会処理が入るときに一緒に対象へ入れる）として docs/TODO.md に積む。リリースは止めない。
- INV-1: U2 の最初に本番の Stitch 応答（保存済みの案は HTML のみで URL は消えているため、次の生成のログ・応答で）を読み取りだけで確かめる。分かるまで許可ホストは空（Stitch 画像は取らない＝今のサイトの写真だけ）で出してよい。
