# DATA: スタジオ AI 3 案の「画像」（F1）と「ピン」（F2）

- 作成: 2026-12-13 data-backend-architect（設計のみ。コードは書いていない）
- 入力: `docs/design/REQ_STUDIO_IMAGES_PINS.md`（以下 REQ）、12-13 のユーザー・lead 決定（下 §0）
- 前提の版: origin/main 370ec60（本番 studio-ai-only）。行番号はこの作業ツリーで確認したもの
- 実装計画: `docs/design/IMPL_PLAN_STUDIO_IMAGES_PINS.md`

## 0. 固定された決定（12-13。ユーザー・lead）

| ID | 決定 |
|---|---|
| D-U1 | 画像はまず今のサイトの写真（ライブ提案と同じ取得の部品）。使える写真が 3 枚未満なら、残りの枠を **Stitch が作った画像を当社サーバーが取得**して埋める（追加 AI なし・1 ページ ¥1,000 の中） |
| D-U2 | 生成画像を使った案に「イメージ画像（AI 生成）」。**ロゴに生成画像を使わない** |
| D-U3 | 画像は内容の sha256 で参照（HTML の sha が画像まで束ねる）。依頼時に版へ `aiImg/{sha}` として写す |
| D-U4 | ピンはメモの置き換え。鍵＝ページ × 案 × 端末（pc1280 / tablet820 / phone390）＋ htmlSha。座標＝端末幅での文書座標 |
| D-U5 | 描画＝(c) ピンモード＋(a) 端末ごとの固定の高さ。iframe は中でスクロールさせず、外の箱がスクロール、透明な層がクリックを受ける |
| D-U6 | 書けるのは admin・社内の担当開発者（協力会社は見るだけ）。お客様は mode `on` かつ版が requested のときだけ（internal ではサーバーが拒否） |
| D-U7 | 既存メモは読むだけで残す。`saveDesignMemo` は書き込みを拒否 |
| D-U8 | 法務の記録に画像の 2 行（REQ NC-1）を「12-13 ユーザー判断」として足す（実装の単位に含める） |

## 1. Source of Truth

| データ | 正 | 複製（4 分類） | 同期 |
|---|---|---|---|
| 画像のバイト列（作業中） | `projects/{pid}/studioAiPages/{pageKey}/studioAiImages/{sha}` | — | 作成のみ・不変（ID＝中身の sha） |
| 画像のバイト列（版） | `projects/{pid}/designVersions/r{rev}/aiImg/{sha}` | **不変の写し**（版の証跡。作業中が消えても描ける） | 依頼（submitStudioDesign）で 1 回だけ create |
| 案がどの画像を使うか | **案の HTML の `data-pimg` / `data-pbg` の値（sha）** | 案の文書の `images[]`＝**派生の目録**（表示の補助・GC の参照集合） | worker が同じ commit TX で書く。食い違ったら HTML が正 |
| 版で読める画像の集合 | 版の目録 `imgHashes[]` | **派生**（版の aiHtml の参照から submit が計算） | 版の create と同じ TX。以後不変 |
| 今のサイトの画像の目録（ページ） | brief の部品 `studioAiParts/brief` の `siteImages[]` | — | brief 段で書く。brief を使い回す run は再取得しない |
| ピン | `projects/{pid}/designPins/{pinId}` | — | callable `designPin` だけが書く |
| 未解決の件数 | ピン文書（数えれば分かる） | `designPinStats/{pageKey}`＝**派生の集計** | ピンの書き込みと同じ TX で増減。壊れたらピンから作り直せる（§6.4） |
| ピンの版の公開可否 | 版の目録 `customerVisible` | ピンの `customerVisible`＝**不変の写し**（版の値は不変） | ピンの作成時に 1 回 |

## 2. F1 画像 — 置き場の判断（REQ D-2）

**[DECISION data] Firestore（`Bytes` 型で保存）。Storage は使わない。**

| 観点 | Firestore | Storage |
|---|---|---|
| お客様の読み取り条件（版が customerVisible・依頼中/承認済み・目録に載る sha） | aiHtml と同じ式で書ける（accounts・project・版の 3 get。`firestore.rules:598-602` と同型） | Rules の Firestore 参照は 2 文書まで（`storage.rules:3`）→ 版文書を読めず書けない |
| 1 件の大きさ | 1 枚 ≤300KB（G-7）を `Bytes` で保存＝base64 の膨張なし。1MB の上限に十分余裕 | 制限なし |
| 表示 | getDoc → Uint8Array → 画面で data URL（sandbox iframe は `img-src data:` のみ＝どちらでも data URL 化が必要） | getBytes（同じ） |
| 削除の連鎖 | ページ削除の `listCollections → recursiveDelete`（`handlers.ts:308`）と purge（`:380`）にそのまま入る | 別に消す処理が要る |

- `data` を base64 文字列でなく `Bytes` にする理由: 保存量と転送量が約 25% 減る。画面は bytes から sha を再計算できる
- 1 枚の上限 300KB（縮めても超えたら使わない）。1 ページ（run）20 枚・合計 4MB（REQ §3.2-3）

## 3. F1 画像 — スキーマ

### 3.1 `studioAiPages/{pageKey}/studioAiImages/{sha}`（作業中。作成のみ）

| 項目 | 型 | 内容 |
|---|---|---|
| schemaVersion | 1 | |
| data | Bytes | 縮小後のバイト列。`sha256(data) == 文書 ID` |
| mime | `image/png` \| `image/jpeg` \| `image/webp` | 先頭バイトで判定した値（申告ではない） |
| w, h | int | 画素（w×h ≤ 8,000,000） |
| bytes | int | data の長さ |
| role | `logo` \| `photo` \| `illustration` | site は `annotateBeforeImages` の分類、stitch は常に `photo` |
| source | `site` \| `stitch` | AI 生成の表示（D-U2）の根拠 |
| createdAt | number(ms) | GC の猶予の判定 |

- URL・alt・ファイル名・取得元ホストは**保存しない**（個人情報・ログ方針。REQ §12）
- 同じ sha の 2 回目は `create` が already-exists → 再利用（冪等。鍵＝中身なので世代を含める必要がない）

### 3.2 案の文書（`studioAiVariants/{variant}-{slot}`）に足す項目

| 項目 | 内容 |
|---|---|
| images | `[{ sha, role, source }]` ≤20。HTML が参照する sha と一致（worker が同じ関数で作る） |
| imageStatus | `ok`（全枠が画像）/ `partial`（一部プレースホルダー）/ `none`（画像なし）/ `error`（保存失敗で `data-pimg=""` に戻した） |
| imageNotes | `site-partial` / `site-failed` / `stitch-partial` / `save-failed` の配列（社内の画面の注記。REQ §3.3） |

`htmlSha256` は画像の sha を含んだ HTML の sha（`worker.ts:367` の計算のまま）。

### 3.3 brief（`studioAiParts/brief`。admin のみ）に足す項目

`siteImages: [{ id, sha, role, w, h, bytes }]` ≤20（`buildAfterHtml` に渡す数値 ID の目録。`PresentBeforeImage` と同形＋sha）、`siteImageStatus: read | partial | none | failed`、`siteLogo: 'page' | 'top' | null`。

### 3.4 版（`designVersions/r{rev}`）

- 目録に `imgHashes: string[]` を足す（全ページ・全案の参照の和集合・重複なし・上限 `STUDIO_DESIGN_MAX_PAGES × 20`）。`STUDIO_DESIGN_MANIFEST_KEYS`（`studioDesignVersion.ts:182`）に追加。画像なしの版は `[]`
- `contentHash` の式は**変えない**（HTML の sha が画像の sha を含むので推移的に束ねる。既存の承認記録・`dsg-ai@1` を壊さない）
- `aiImg/{sha}`: §3.1 と同じ項目（createdAt は版の時刻）。submit が作業中の文書を読み、**sha を再計算・型を再判定してから** create（保存物を信用しない＝`copyOne` と同じ方針 `submitStudio.ts:359-384`）

## 4. F1 画像 — 書き込みの経路と冪等性

| 段 | 何を | TX | 失敗時 |
|---|---|---|---|
| brief | 今のページを `snapshotSite`（`present/site.ts:157`）で取得 → 最終ホストが siteUrl と同じ origin か確認 → Before の `data-pid` 画像を bytes に戻し sha → `studioAiImages` に create（並行 4）。ロゴが無く path≠`/` ならトップを 1 回取得しロゴだけ使う | TX 外（create は冪等） | 取れた分だけ。0 枚でも run は続ける。brief の TX が捨てられたら孤児 → GC |
| variant | Stitch の生 HTML から `img src` と inline `background-image` の URL を文書の順に抜く → **許可ホストだけ** `fetchFollow` で取得（1 案 ≤6 枚・≤(4MB−site 合計)/3）→ create | TX 外 | その枠はプレースホルダー。案は失敗にしない |
| variant | `buildAfterHtml(stitchHtml, cfg, siteImages, …)`（`worker.ts:322` の null を site の目録に）→ 後段 `assignStudioImages`: 数値 ID → sha に置換、残った `data-pimg=""` / `data-pbg=""` の枠（ロゴ・隠した枠を除く）を Stitch の画像で文書の順に 1 回ずつ埋める | — | 例外なら画像なし（今と同じ HTML）で続け `imageStatus=error` |
| commit | 案の文書に `images`・`imageStatus`・`imageNotes` を足す | 既存の commit TX（`worker.ts:352`） | 今と同じ |
| GC | run が終わった（finished）後、そのページの `studioAiImages` のうち「6 スロット（a/b × 3 案）の `images[]` ＋ brief の `siteImages`」に無く、作成から 30 分を過ぎたものを削除 | TX 外・best effort | 失敗はログ（件数のみ）。次の run で再試行 |

- **`afterHtml.ts` は変えない**（ライブ提案の回帰 AC-I-19 を守る）。Stitch 画像の割り当ては studio 側の後段で行う
- 使える site の写真（`presentUsableImageIds` の photo＋illustration）が 3 枚以上 → Stitch の画像を取りに行かない（AC-I-01）。閾値は設定値 `STUDIO_SITE_PHOTO_MIN = 3` [TARGET]
- 新設・hasBefore 偽（`worker.ts:171`）→ site を取らず Stitch だけ。ロゴは隠す（`afterHtml.ts:622-627` のまま）
- 外部 AI へ送る内容は変えない（site の取得結果は Stitch・Claude の入力に入れない。AC-I-11）
- 関門: `STUDIO_AI_IMAGES`（off | on。既定 off）が off なら取得・保存を一切しない（AC-I-20）。on にするのは法務の記録（D-U8）の後

## 5. F1 画像 — 読み取り・Rules・表示

| 主体 | 作業中の画像 | 版の画像 |
|---|---|---|
| admin・担当（協力会社を含む） | get / list 可 | get / list 可 |
| お客様 | 不可（分岐を書かない） | `dsgnVerVisible(proj(pid).design, vid) && clientOf(pid) && h in 版.imgHashes && 版.customerVisible == true`（aiHtml と同型。get 3 回） |
| クライアントの書き込み | 全員 false | 全員 false |

- 画面: HTML の `data-pimg` / `data-pbg` の sha を集め（共有関数 `studioImageRefs`）→ 重複を除き getDoc（1 ページ 3 案で ≤20 件）→ **bytes の sha を再計算して ID と一致・先頭バイトの型が mime と一致・画素上限**のものだけ data URL にして差し込む。一致しない枠はプレースホルダー（AC-I-06）
- 画像は不変なので sha をキーにセッション中メモリでキャッシュ（再取得なし）。Listener は張らない（案の文書の購読 `studioAiApi.ts:106` が HTML の変化を知らせる）
- 差し込みは `afterImages.ts` の走査を共通化して使う（ID → data URL の引き方だけ関数で渡す）。CSP・sandbox は変えない（AC-I-13）
- 「イメージ画像（AI 生成）を含みます」: その案の HTML が参照し、読めた画像のうち `source == 'stitch'` が 1 枚以上（AC-I-12）

## 6. F2 ピン — スキーマ

### 6.1 `projects/{pid}/designPins/{pinId}`（pinId＝サーバーの乱数 20 字）

| 項目 | 型 | 内容 |
|---|---|---|
| schemaVersion | 1 | |
| pageKey / variant / device | string | variant ∈ minimal・premium・creative、device ∈ pc1280・tablet820・phone390 |
| ctx | `work` \| `r{rev}` | 置いた HTML の文脈 |
| htmlSha | hex64 | **サーバーが決める**（work＝ページ文書の `variants.{v}.curSha`＝`worker.ts:370`、版＝目録の `pages[].html[v].sha`）。クライアントの `expectHtmlSha` は一致の照合にだけ使う |
| customerVisible | bool | work は false、版は版の値の写し |
| x | number | 0〜1（小数 4 桁）。端末幅に対する比 |
| y | int | 0〜`PIN_FRAME_HEIGHT[device]`。端末幅で描いた文書の上端からの px |
| text | string | 1〜1,000 字（コードポイント）。制御文字等は `memo.ts:27` と同じ規則で拒否。表示は文字として |
| status | `open` \| `resolved` | |
| authorSide | `afro` \| `client` | 表示は「AFRO」「お客様」 |
| authorKey | hex64 | `sha256("{pid}:{uid}")`。お客様が「自分のピン」を判定できる・uid は見せない（メモが uid を入れない方針 `memo.ts:4` に合わせる） |
| seq | int | 更新ごと +1（楽観ロック） |
| createdAt / updatedAt / resolvedAt | Timestamp / null | |

### 6.2 付随するコレクション

| path | 中身 | 読める人 |
|---|---|---|
| `designPins/{pinId}/revs/{seq}` | 編集前の本文・byUid・at（1 ピン 20 版まで [TARGET]。超えたら古い順に捨てる） | admin・担当 |
| `designPinEvents/{autoId}` | 追記のみ: pinId・op（create/edit/resolve/reopen/delete）・byUid・side・pageKey・ctx・at。**本文なし** | admin・担当 |
| `designPinStats/{pageKey}` | `open`・`openClient`・`total.{variant}\|{device}\|{ctx}` | admin・担当 |
| `designPinRate/{uid}` | 1 分の窓の開始と件数 | 誰も（Admin SDK だけ） |

削除: ピン文書とその `revs` を同じ TX で消し、event を 1 件 create（「誰がいつ消したか」は残す・本文は残さない。REQ §7.3）。

### 6.3 Query と Index（Query-first）

| # | 画面 | Query | Index |
|---|---|---|---|
| Q1 | スタジオのピンモード（社内） | `pageKey == K, variant == V, device == D` orderBy `createdAt` limit 500。ctx・htmlSha で「今の HTML の上」と「前の版のピン」に画面で分ける | 複合 (pageKey, variant, device, createdAt) |
| Q2 | ポータル（お客様） | `ctx == 'r{rev}', customerVisible == true, pageKey == K, variant == V, device == D` orderBy `createdAt` limit 200 | 複合 (ctx, customerVisible, pageKey, variant, device, createdAt) |
| Q3 | スタジオのページ一覧の件数 | `designPinStats` の collection（≤60 文書）を 1 本購読 | 不要 |

- Rules（お客様の list）: `clientOf(pid) && resource.data.customerVisible == true && resource.data.ctx != 'work' && dsgnVerVisible(proj(pid).design, resource.data.ctx)`。Q2 の等号の条件でこれが証明できる形にする。**エミュレータの緑だけを根拠にしない**（本番の Rules で一度確認＝IMPL の確認条件）
- 社内の list / get: `isAdmin() || assigned(pid)`（協力会社を含む＝見るだけ）。クライアントの書き込みは全員 false

### 6.4 書き込み（callable `designPin`。1 本で op を分ける）

TX で読む: project・account・（work）ページ文書 /（版）版文書・stats・rate・（op≠create）ピン。書く: ピン・stats・rate・event（＋ edit は revs、delete は revs の削除）。

| 判定（順に） | 結果 |
|---|---|
| 未ログイン | unauthenticated |
| 他案件・存在しないピン・別案件のピン | permission-denied（区別しない） |
| 役割の表（REQ §7.2）を純粋関数 `pinPolicy` で判定 | 外れたら permission-denied |
| archived | failed-precondition `archived`（見るだけ） |
| お客様: mode≠on・版が customerVisible でない・design.status≠requested・rev≠design.revision | failed-precondition `not-open` |
| 版の文脈で rev == approvedRevision（承認済み） | お客様は全拒否、社内は resolve / reopen だけ |
| work の文脈で社内の書き込み | ページ文書の curSha と `expectHtmlSha` が違えば failed-precondition `html-changed`（作り直し中の誤配置を防ぐ） |
| 件数: stats の `total.{v}\|{d}\|{ctx}` ≥ 200 | resource-exhausted `limit` |
| rate: 同じ uid で 1 分 30 件超 | resource-exhausted `rate` |
| `baseSeq` ≠ ピンの seq | aborted `conflict` |

- 値の出所: htmlSha・customerVisible・authorSide・authorKey・時刻はすべてサーバーが決める（クライアントが決められる値は pageKey・variant・device・ctx・x・y・text・op・baseSeq・expectHtmlSha だけで、権限・表示の判定に使うのはサーバーの値）
- ログ: op・status・件数・errorCode だけ。本文・座標を出さない
- stats の作り直し: 不整合を見つけたら（件数が負など）`design.invariant` を error で出し、管理用の再計算（ピンを数え直す）で直す。**無音で 0 に丸めない**

### 6.5 「前の版のピン」

ピンの `htmlSha` ≠ 今表示している HTML の sha → 位置に置かず一覧だけ（REQ §7.3）。状態は持たない（表示の判定）。版の取り下げ→新しい版でも同じ判定。

### 6.6 既存メモ

`design/memo` は移行しない・消さない（REQ §8.3）。Rules は変えない（`firestore.rules:586-587`）。`saveDesignMemo` は入力検査の前に failed-precondition `memo-readonly` を返す（関数は残す＝古い画面からの呼び出しにも理由を返す）。

## 7. Delete Behavior / Orphan

| 消すもの | 連鎖 |
|---|---|
| ページの AI 案（`deleteStudioAiPage`） | `studioAiImages` も消える（`listCollections` で子を全部。AC-I-15）。**版の `aiImg` は残る**。そのページのピンは残る（ページを作り直しても「前の版のピン」として読める） |
| スタジオの purge（`purgeStudioAiProject`） | `studioAiPages` 配下と一緒に消える。ピン・版は残す（今の purge の範囲を広げない） |
| 案件の削除（退会） | [UNKNOWN] 案件ごと消す処理の実体を確認できなかった（functions に project の再帰削除が見当たらない。grep `recursiveDelete` は present / studio だけ）。**新しい 4 コレクション（designPins・designPinEvents・designPinStats・designPinRate）を、案件の削除の手順・処理の対象一覧へ足すことを引き渡し条件にする** |
| 孤児の画像 | 作業中は §4 の GC。版の `aiImg` の孤児（submit の TX が失敗した場合）は既存の `design.submitAi.orphan` と同じく数えて受け入れる |
| Soft Delete × Unique | 使わない（ピンは物理削除＋event） |

## 8. 整合性の不変条件（観測の要件）

| # | 不変条件 | どこで検査 | 破れたとき |
|---|---|---|---|
| I-1 | 案の HTML が参照する sha の画像は、同じページの `studioAiImages` に存在し sha が一致 | submit（版へ写す前） | `images-missing`（failed-precondition。AC-I-08）＋ `design.invariant` error |
| I-2 | 版の aiHtml が参照する sha ⊆ 版の `imgHashes` | submit の目録作成（同じ関数で計算） | 版を作らない |
| I-3 | 案の `images[]` の sha 集合 ＝ HTML の参照集合 | worker の commit 前 | warn `studio.image.mismatch`（HTML を正として表示） |
| I-4 | ピンの ctx が版なら版が存在・htmlSha が空でない・device が 3 種・お客様のピンが work に無い | 画面（REQ §7.3 のあり得ない組み合わせ） | 表示しない＋ログ（件数のみ） |
| I-5 | stats の件数 ≥ 0 | callable | `design.invariant` |

重複を「正常」として捨てる分岐（画像の already-exists・GC で既に無い）は warn ではなく info で**件数を出す**（無音にしない）。

## 9. コストと読み取り

| 項目 | 見積 | Confidence |
|---|---|---|
| 追加の AI 費用 | 0 円（Stitch の 1 回の中。台帳に項目を足さない。AC-I-16） | 高（INV-1 で鍵付き取得が要っても Stitch の回数は増えない [INFERENCE]） |
| 1 run の書き込み | 画像 ≤20 文書（≤4MB）＋ 既存の書き込み | 高 |
| 1 回の依頼 | 1 ページあたり画像 ≤20 読み ＋ ≤20 create（≤4MB）。60 ページの最悪で 240MB の読み書き → 300 秒の締め切り（`design/index.ts:23`）に収まるかは**未計測**（実測を qa へ依頼） | 低 |
| スタジオの 1 ページ表示 | 案の文書（既存）＋画像 ≤20 読み・転送 ≤4MB。sha でキャッシュ | 中 |
| ピンモードを開く | Q1: ≤500 読み（通常は数十）。作成 1 件: 読み 5〜6・書き 4 | 中 |
| 保存量 | 作業中 ≤ 約 8MB/ページ（GC 後。cur＋prev）、版 ≤4MB/ページ/版 | 中 |
| 月額の増分 | [INFERENCE] 10 案件・各 10 ページ・月 5 回の依頼・閲覧 1,000 回で、保存 ≈2GB・転送 ≈4GB → Firestore の料金で月数百円以下 | 低（実測で差し替える: platform-engineer が月末に Firestore の保存量と転送量を確認） |

作り替えの閾値: 1 案件の版の画像の合計が 1GB、またはスタジオ 1 ページの表示が 3 秒（REQ §12）を超えたら、版の画像の重複排除（案件単位の内容アドレスの置き場）か Storage＋署名なし getBytes への移行を検討する。

## 10. 実行基盤の要件（platform-engineer へ）

- worker（`studioAi/index.ts:61-62`）: brief 段の時間が site の取得（最大 `PRESENT_TIMEOUTS.siteFetchMs`＋トップの 1 回）だけ延びる → brief の lease 内に収まるか確認。メモリは画像の同時取得 6×5MB を想定（既存の 1GiB 以上なら変更不要か要確認）
- submitStudioDesign: 300 秒・512MiB のまま。画像の写しの実測で不足なら 1GiB へ（その判断は実測後）
- 新しい params: `STUDIO_AI_IMAGES`（off|on）、`STUDIO_STITCH_IMAGE_HOSTS`（カンマ区切り。初期値は INV-1 の結果。空なら Stitch の画像を取らない）
- 新しい callable: `designPin`（既存の callableOpts）。Queue・Scheduler の追加なし
- Index: §6.3 の 2 つ（Rules・Index → functions → hosting の順で出す）

## 11. 未確認（INVESTIGATION / UNKNOWN）

| ID | 内容 | 誰が |
|---|---|---|
| INV-1 | Stitch の画像 URL のホスト・鍵の要否・有効期限（鍵が要るなら、鍵を付けるのは許可ホストだけ・`fetchFollow` のリダイレクト先には付けない） | backend（最初の生成でホスト名と HTTP 状態だけ記録） |
| INV-2 | `origin/feat/design-pins` の callable・PinLayer・Revs の型が §6 と合う部分の流用 | 実装時に lead / impact-analyzer |
| U-1 | 案件の削除の実体（§7） | lead |
| U-2 | `fixed height` で描くと `100vh` / `min-h-screen` の区画が数千 px に伸びる（`afterHtml.ts` に vh の処理は無い＝grep 0 件）。対策は IMPL R-2 | 実装時に確認 |
