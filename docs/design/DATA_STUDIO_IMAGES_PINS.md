# DATA: スタジオ AI 3 案の「画像」（F1）と「ピン」（F2）

- 作成: 2026-12-13 data-backend-architect（設計のみ）／r2: 同日 Plan Review 1 回目（CR・security の REVISE）を反映
- 入力: `REQ_STUDIO_IMAGES_PINS.md`（REQ）、`THREAT_STUDIO_IMAGES_PINS.md`（THREAT。SO2-SEC / SO2-TEST）、12-13 のユーザー・lead 決定（§0）
- 前提の版: origin/main 370ec60。行番号はこの作業ツリーで確認したもの。実装計画: `IMPL_PLAN_STUDIO_IMAGES_PINS.md`

## 0. 固定された決定（12-13。ユーザー・lead）

| ID | 決定 |
|---|---|
| D-U1 | 画像はまず今のサイトの写真（ライブ提案と同じ取得の部品）。使える写真が 3 枚未満なら、残りの枠を **Stitch が作った画像を当社サーバーが取得**して埋める（追加 AI なし・1 ページ ¥1,000 の中） |
| D-U2 | 生成画像を使った案に「イメージ画像（AI 生成）」（スタジオ・**ポータルとも**）。**ロゴに生成画像を使わない** |
| D-U3 | 画像は内容の sha256 で参照（HTML の sha が画像まで束ねる）。依頼時に版へ `aiImg/{sha}` として写す |
| D-U4 | ピンはメモの置き換え。鍵＝ページ × 案 × 端末（pc1280 / tablet820 / phone390）＋ htmlSha。座標＝端末幅での文書座標 |
| D-U5 | 描画＝(c) ピンモード＋(a) 端末ごとの固定の高さ H。iframe は中でスクロールさせず外の箱がスクロール、透明な層がクリックを受ける。**H より下にはピンを置けない**（y ≤ H−1） |
| D-U6 | 書けるのは admin・社内の担当開発者（協力会社は見るだけ）。お客様は mode `on` かつ版が requested のときだけ（internal ではサーバーが拒否） |
| D-U7 | 既存メモは読むだけで残す。`saveDesignMemo` は書き込みを拒否 |
| D-U8 | 法務の記録に画像の行（REQ NC-1）を「12-13 ユーザー判断」として足す（実装の単位 U0） |
| D-U9 | 上限（LA 決定）: ピン本文 ≤**500 字**・Revs ≤**50**/ピン・案件の総数 ≤**5,000**・案件の作成 ≤**600/日**・1 人 1 分 30 件・鍵（文脈×ページ×案×端末）ごと 200 件 |

## 1. Source of Truth

| データ | 正 | 複製（4 分類） | 同期 |
|---|---|---|---|
| 画像のバイト列（作業中） | `projects/{pid}/studioAiPages/{pageKey}/studioAiImages/{sha}` | — | 作成のみ・不変（ID＝中身の sha） |
| 画像のバイト列（版） | `projects/{pid}/designVersions/r{rev}/aiImg/{sha}` | **不変の写し**（版の証跡） | 依頼（submitStudioDesign）で 1 回だけ create |
| 案がどの画像を使うか | **案の HTML の `data-pimg` / `data-pbg` の値（sha）** | 案の文書の `images[]`＝**派生の目録**（表示の補助・GC の参照集合） | worker が同じ commit TX で書く。食い違えば HTML が正 |
| 版で読める画像の集合 | 版の目録 `imgHashes[]` | **派生**（版の aiHtml の参照から submit が計算） | 版の create と同じ TX。以後不変 |
| 今のサイトの画像の目録 | brief `studioAiParts/brief` の `siteImages[]` | — | brief 段で書く |
| ピン（作業中の案） | `projects/{pid}/designPins/{pinId}` | — | callable `designPin` だけ |
| ピン（版） | `projects/{pid}/designVersions/r{rev}/designPins/{pinId}` | — | 同上 |
| 未解決の件数・上限の計数 | ピン文書 | `designPinStats/{pageKey}`・`designPinMeta/project`＝**派生の集計** | ピンの書き込みと同じ TX。壊れたらピンから数え直す（§6.4） |

## 2. F1 画像 — 置き場の判断（REQ D-2）

**[DECISION data] Firestore（`Bytes` 型）。Storage は使わない。**

| 観点 | Firestore | Storage |
|---|---|---|
| お客様の読み取り条件 | aiHtml と同じ式（`firestore.rules:598-602`。get 3 回） | Rules の Firestore 参照は 2 文書まで（`storage.rules:3`）→ 版文書を読めない |
| 1 件の大きさ | 1 枚 ≤300KB を `Bytes` で保存（base64 の膨張なし）。1MB の上限に余裕 | 制限なし |
| 表示 | getDoc → Uint8Array → 画面で data URL（iframe は `img-src data:` のみ） | getBytes（同じ） |
| 削除の連鎖 | ページ削除の `listCollections → recursiveDelete`（`handlers.ts:308`）と purge（`:380`）にそのまま入る | 別処理が要る |

上限: 1 枚 ≤300KB・≤800 万画素・幅 ≤1200、1 ページ（run）20 枚・合計 4MB（REQ §3.2-3・THREAT SO2-SEC-06）。

## 3. F1 画像 — スキーマ

### 3.1 `studioAiImages/{sha}`（作業中。作成のみ）／ `aiImg/{sha}`（版。同じ項目）

| 項目 | 型 | 内容 |
|---|---|---|
| schemaVersion | 1 | |
| data | Bytes | **sharp で再エンコードした後**のバイト列。`sha256(data) == 文書 ID` |
| mime | `image/png` \| `image/jpeg` \| `image/webp` | 再エンコード後の先頭バイトで判定 |
| w, h | int | **再エンコード後の実寸**（w×h ≤ 8,000,000） |
| bytes | int | data の長さ |
| role | `logo` \| `photo` \| `illustration` | site は `annotateBeforeImages` の分類、stitch は常に `photo` |
| source | `site` \| `stitch` | AI 生成の表示（D-U2）の根拠 |
| createdAt | number(ms) | GC の猶予の判定 |

- URL・alt・ファイル名・取得元ホスト・署名付きクエリは**保存しない・ログに出さない**（SO2-SEC-05・REQ §12）
- 同じ sha の 2 回目は already-exists → 再利用（冪等。鍵＝中身なので世代は不要）

### 3.2 案の文書（`studioAiVariants/{variant}-{slot}`）に足す項目

`images: [{ sha, role, source }]` ≤20（HTML の参照と同じ関数で作る）、`imageStatus: ok | partial | none | error`、`imageNotes: site-partial | site-failed | stitch-partial | save-failed`（社内の画面の注記。REQ §3.3）。`htmlSha256` は画像の sha を含んだ HTML の sha（`worker.ts:367` のまま）。

### 3.3 brief（admin のみ）に足す項目

`siteImages: [{ id, sha, role, w, h, bytes }]` ≤20（`buildAfterHtml` に渡す数値 ID の目録＝`PresentBeforeImage` と同形＋sha）、`siteImageStatus: read | partial | none | failed`、`siteLogo: 'page' | 'top' | null`。

### 3.4 版（`designVersions/r{rev}`）

- 目録に `imgHashes: string[]`（全ページ・全案の参照の和集合・重複なし）。`STUDIO_DESIGN_MANIFEST_KEYS`（`studioDesignVersion.ts:182`）に追加。画像なしは `[]`。古い画面は未知のキーを無視する（`aiVersionRead.ts:94-113`）
- `contentHash` の式は**変えない**（HTML の sha が画像の sha を含む＝推移的に束ねる。`dsg-ai@1` と既存の承認記録を壊さない）
- `aiImg/{sha}` は submit が作業中の文書を読み、**sha・型・画素を再検査してから** create（`copyOne` と同じ方針 `submitStudio.ts:359-384`）

## 4. F1 画像 — 取得・検査・割り当て（書き込みの経路）

### 4.1 共通の検査（SO2-SEC-06・07。site と Stitch の両方）

1. 受け取り ≤5MB。先頭バイトが PNG / JPEG / WebP のものだけ（GIF・SVG・その他は不採用）
2. **すべて sharp で再エンコード**（300KB 以下でも通す）: `limitInputPixels` は present の shrink と同じ値、出力 ≤800 万画素・幅 ≤1200、メタデータ（EXIF・GPS）を付けない、出力は同じ形式（透過なら WebP）。300KB を超えたら幅 800 → それでも超えたら不採用
3. 再エンコード後の bytes で sha・mime・w/h を決める

### 4.2 今のサイトの画像（brief 段。hasBefore が真・関門 on のときだけ）

- `snapshotSite`（`present/site.ts:157`）を、**SVG を必ず拒否する `rasterizeSvg`**（`() => Promise.reject()`）を `SiteSnapshotDeps` に注入して呼ぶ（`site.ts:131-135` で例外 → その画像は null。**site.ts は変えない**）。SVG のロゴは「無し」＝隠す
- `finalHost` が siteUrl のホストと違えば画像を使わない
- Before の `<img data-pid>` の data URL を bytes に戻し → §4.1 → `studioAiImages` に create（並行 4）。ロゴが無く path≠`/` ならトップを 1 回取り、ロゴだけ使う
- 取れた分だけ使う。0 枚でも run は続ける

### 4.3 Stitch の画像（variant 段。site の使える写真 <3 のときだけ）

- 許可リストは**コードの定数**（設定値にしない。SO2-SEC-04）: `{ host（完全一致）, pathPrefix }` の配列。初期値は INV-1 の結果を Plan に書いてから入れる。ワイルドカード禁止。**空なら Stitch の画像を取らない**
- 対象は**その案の Stitch 応答 HTML に実在した URL だけ**（他案・他ページの URL を混ぜない）
- 取得は `fetchFollow` を `limits.maxRedirects: 0` で呼ぶ（3xx は不採用＝リダイレクト先を許可リストで再検査する必要を無くす。SO2-SEC-02）。私設 IP・DNS rebinding の守りは `ai/site/*` のまま（変えない。SO2-SEC-03）
- **鍵・Authorization・Cookie を付けない**（`fetchOnce` の固定ヘッダー `fetch.ts:69-74` のまま。`FetchDeps` にヘッダーの経路は無い `fetch.ts:24-30`）。**INV-1 で鍵が要ると分かったら実装を止めて再レビュー**（SO2-SEC-05）
- 1 案 ≤6 枚・≤(4MB − site の合計)/3 バイト

### 4.4 枠への割り当て（M-3。`afterHtml.ts` は変えない）

1. `buildAfterHtml(stitchHtml, cfg, siteImages, …)`（`worker.ts:322` の null を site の目録に）。site の写真は今の規則（大きい順・1 枚 2 回まで）で入る
2. 後段 `assignStudioImages`:
   - 数値 ID → sha に置き換える
   - 空き枠（`data-pimg=""` の img・`data-pbg=""` の要素。ロゴ枠・隠した枠＝`hidden` は除く）に Stitch の画像を入れる。**対応の規則**: 生の Stitch HTML の `<img>` 開始タグを文書の順に数えた k 番目と、built の `<img>` 開始タグの k 番目を同じ枠とみなす（afterHtml は src を落とすだけでタグの数と順を変えない `afterHtml.ts:600-607`）。背景も同様に「inline の background-image を持つ要素」の k 番目 ↔ `data-pbg` を持つ要素の k 番目
   - 生と built で数が一致しないとき（飾りの追加など）は対応を使わず、空き枠へ Stitch の画像を文書の順に 1 回ずつ
   - 対応先の生の URL が許可外・取得失敗ならその枠はプレースホルダーのまま
3. 例外なら画像なしの HTML（今と同じ）で続け `imageStatus=error`

### 4.5 書き込みと GC

| 段 | TX | 失敗時 |
|---|---|---|
| 画像の create（brief・variant） | TX 外（冪等） | 孤児は GC |
| commit（`images`・`imageStatus`・`imageNotes`） | 既存の commit TX（`worker.ts:352`）。**commit は `{ ok, finished }` を返すように変える**（M-4） | 今と同じ |
| GC（finished のとき） | TX 外・best effort。そのページの `studioAiImages` のうち「6 スロットの `images[]` ＋ brief の `siteImages`」に無く、作成から 30 分を過ぎたものを削除 | 件数だけログ。次の run で再試行 |

- 外部 AI へ送る内容は変えない（SO2-SEC-16・AC-I-11）
- 関門: `STUDIO_AI_IMAGES`（off | on。既定 off・不明は off）。off なら取得・保存を一切しない（AC-I-20）。on は deploy 関門（IMPL U0d）が法務の行を確かめる

## 5. F1 画像 — 読み取り・Rules・表示

| 主体 | 作業中の画像 | 版の画像 |
|---|---|---|
| admin・担当（協力会社を含む） | get / list | get / list |
| お客様 | 不可（分岐を書かない） | `clientOf(pid) && dsgnVerVisible(proj(pid).design, vid) && h in 版.imgHashes && 版.customerVisible == true`（list は不可） |
| クライアントの書き込み | 全員 false | 全員 false |

- 画面: HTML の sha を集め（共有関数 `studioImageRefs`）→ getDoc（1 ページ 3 案で ≤20 件）→ **bytes の sha 再計算・先頭バイトの型・w×h ≤800 万**を満たすものだけ差し込む。満たさない枠はプレースホルダー（AC-I-06・SO2-SEC-10）
- sha をキーにセッション中メモリでキャッシュ。Listener は張らない
- 差し込みは `afterImages.ts` の走査を「ID → data URL を引く関数」で共通化（`afterSrcDoc` の挙動は不変）。CSP・sandbox は変えない
- 「イメージ画像（AI 生成）を含みます」: その案の HTML が参照し読めた画像に `source == 'stitch'` が 1 枚以上。**スタジオの作業中の案・承認欄の版・ポータルの版のすべて**（REQ:132・AC-I-12）

## 6. F2 ピン — スキーマ

### 6.1 置き場（M-7 を採用）

- 作業中の案: `projects/{pid}/designPins/{pinId}`、版: `projects/{pid}/designVersions/{vid}/designPins/{pinId}`
- 採用理由: お客様の Rules が **path の vid だけで判定できる**（aiHtml と同じ式。resource.data を get の引数に使わない＝list で証明できる）。ページ × 案 × 端末は文書の項目なので崩れない。コレクション ID が同じ `designPins` なので複合 Index は 1 本で両方に効く
- 代償: 社内が「前の版のピン」を版をまたいで見るときは、旧版ごとに読む（必要なときだけ・新しい 10 版まで）

### 6.2 ピン文書

| 項目 | 型 | 内容 |
|---|---|---|
| schemaVersion | 1 | |
| pageKey / variant / device | string | variant ∈ minimal・premium・creative、device ∈ pc1280・tablet820・phone390 |
| ctx | `work` \| `r{rev}` | 置き場と一致（不変条件の検査用） |
| htmlSha | hex64 | **サーバーが決める**（work＝ページ文書の `variants.{v}.curSha` `worker.ts:370`、版＝目録の `pages[].html[v].sha`）。クライアントの `expectHtmlSha` は照合だけ |
| x | number | 0〜1（小数 4 桁） |
| y | int | 0〜H−1（H＝`PIN_FRAME_HEIGHT[device]`。H より下は置けない） |
| text | string | 1〜**500** 字（コードポイント）。制御文字・双方向制御は `memo.ts:27` と同じ規則で拒否 |
| status | `open` \| `resolved` | |
| authorSide | `afro` \| `client` | |
| authorKey | hex64 | `sha256("{pid}:{uid}")`（お客様は「自分のピン」を判定できる・uid は見せない） |
| seq | int | 更新ごと +1（楽観ロック） |
| createdAt / updatedAt / resolvedAt | Timestamp / null | |

**冪等（M-2）**: 作成の入力に `requestId`（クライアントの乱数 16〜64 字）。`pinId = sha256("{pid}:{uid}:{requestId}")` の先頭 32 桁。TX で同じ id があり作成者が同じなら**何も書かず既存を返す**（計数を増やさない。件数を info でログ）。

### 6.3 付随する文書

| path | 中身 | 読める人 |
|---|---|---|
| `…/designPins/{pinId}/revs/{seq}` | 編集前の本文・byUid・at。**1 ピン 50 まで**（51 回目の編集は `limit`） | admin・担当 |
| `projects/{pid}/designPinEvents/{autoId}` | 追記のみ: pinId・op・byUid・side・pageKey・ctx・at。**本文なし** | admin・担当 |
| `projects/{pid}/designPinStats/{pageKey}` | `open`・`openClient`・`keys.{ctx}\|{variant}\|{device}` | admin・担当 |
| `projects/{pid}/designPinMeta/project` | `total`（≤5,000）・`day`（JST の日付）・`dayCreates`（≤600） | 誰も |
| `projects/{pid}/designPinRate/{uid}` | 1 分の窓の開始と件数 | 誰も |

削除: ピンとその `revs` を同じ TX で消し、event を 1 件 create（本文は残さない。SO2-SEC-24）。

### 6.4 書き込み（callable `designPin`。op＝create / edit / resolve / reopen / delete）

TX で読む: project・account・（work）ページ文書 /（版）版文書・ピン・stats・meta・rate（7 件）。書く: ピン・stats・meta・rate・event（＋ revs）。**project（design の状態）を同じ TX で読む**ので承認と直列化される（SO2-SEC-18）。

| 判定（順に） | 結果 |
|---|---|
| 未ログイン | unauthenticated |
| 入力: 余分なキー・htmlSha・uid の送信・x∉[0,1]・NaN・y∉[0,H)・device が 3 種以外 | invalid-argument（SO2-TEST-19） |
| 他案件・存在しないピン | permission-denied（区別しない） |
| 役割の表（REQ §7.2）を純粋関数 `pinPolicy`（役割×mode×ctx×status×作成者） | 外れたら permission-denied |
| archived | failed-precondition `archived` |
| お客様: mode（サーバーの設定値）≠on・ctx=work・版が customerVisible でない・status≠requested・rev≠design.revision | failed-precondition `not-open`（ctx=work は permission-denied） |
| 版が承認済み（rev == approvedRevision） | お客様は全拒否、社内は resolve / reopen だけ |
| 社内が旧版（rev ≠ design.revision）に作成・編集・削除 | failed-precondition `old-version`（resolve / reopen は可）[DECISION data。Q-1] |
| work で `expectHtmlSha` ≠ curSha | failed-precondition `html-changed` |
| 上限: 鍵 ≥200・案件 ≥5,000・当日 ≥600・Revs ≥50 | resource-exhausted `limit` |
| rate: 同じ uid 1 分 30 件超 | resource-exhausted `rate` |
| `baseSeq` ≠ seq | aborted `conflict` |

- クライアントが決められる値: projectId・op・pageKey・variant・device・ctx・x・y・text・requestId・pinId・baseSeq・expectHtmlSha。権限・表示の判定はすべてサーバーの値
- ログ: op・status・件数・errorCode だけ（本文・座標・URL を出さない。SO2-TEST-26）
- stats / meta の不整合（負数など）は `design.invariant` を error で出し、管理用の数え直しで直す（無音で丸めない）

### 6.5 Query・Index・Rules

| # | 画面 | Query | Index |
|---|---|---|---|
| Q1 | スタジオ（作業中） | `projects/{pid}/designPins` で `pageKey, variant, device` 等号・orderBy `createdAt` limit 500 | 複合 (pageKey, variant, device, createdAt)・コレクション ID `designPins`（1 本で両方） |
| Q2 | 版（社内・お客様） | `designVersions/{vid}/designPins` で同じ条件 limit 200 | 同上 |
| Q3 | 前の版のピン（社内・必要時だけ） | 旧版ごとに Q2（新しい 10 版まで） | 同上 |
| Q4 | ページ一覧の件数 | `designPinStats` の collection（≤60 文書）を 1 本購読 | 不要 |

Rules: 作業中のピン・revs・events・stats は `isAdmin() || assigned(pid)`。版のピンは `isAdmin() || assigned(pid) || (clientOf(pid) && dsgnVerVisible(proj(pid).design, vid) && 版.customerVisible == true)`、その `revs` は社内だけ。meta・rate は全拒否。クライアントの書き込みは全員 false。

### 6.6 「前の版のピン」・既存メモ

- ピンの `htmlSha` ≠ 今表示している HTML の sha → 位置に置かず一覧だけ（状態は持たない＝表示の判定）
- `design/memo` は移行しない・消さない・Rules も変えない（`firestore.rules:586-587`）。`saveDesignMemo` は入力検査の前に failed-precondition `memo-readonly`

## 7. Delete Behavior / 保持

| 消すもの | 連鎖 |
|---|---|
| ページの AI 案（`deleteStudioAiPage`） | `studioAiImages` も消える（AC-I-15）。版の `aiImg`・ピンは残る |
| スタジオの purge（`purgeStudioAiProject`） | `studioAiPages` 配下（画像を含む）に加え、**`designPins`（＋revs）・`designPinEvents`・`designPinStats`・`designPinMeta`・`designPinRate` と、各版の `designPins`（＋revs）を消す**（SO2-SEC-24・SO2-TEST-24）。**版文書・`aiHtml`・`aiImg` は残す**（今の purge と同じ。SO2-TEST-14 で「残る」ことを明示） |
| 案件の削除（退会） | [UNKNOWN] 実体を確認できない（functions の `recursiveDelete` は present / studio だけ）。DATA_RETENTION に新しいコレクションを載せ、削除手順の対象にすることを引き渡し条件にする（Q-3） |
| 保持の記載 | `DATA_RETENTION_DRAFT.md` に: 作業中の画像＝ページ削除・purge まで／版の画像・版の文書＝**無期限（版と同じ）**／ピン＝purge まで。法務の候補（REQ §11）へ「版の画像・版のピンの保持期間と退会時の扱い」を追加（結論は出さない。SO2-SEC-14） |

## 8. 整合性の不変条件

| # | 不変条件 | 検査 | 破れたとき |
|---|---|---|---|
| I-1 | 案の HTML が参照する sha の画像が同じページの `studioAiImages` に存在し再検査を通る | submit | `images-missing`（AC-I-08）＋ `design.invariant` |
| I-2 | 版の aiHtml の参照 ⊆ `imgHashes` | submit の目録作成 | 版を作らない |
| I-3 | 案の `images[]` ＝ HTML の参照集合 | worker の commit 前 | warn（HTML を正） |
| I-4 | ピンの ctx と置き場が一致・htmlSha 非空・device 3 種・お客様のピンが work に無い | 画面 | 表示しない＋ログ（件数） |
| I-5 | stats・meta ≥ 0 | callable | `design.invariant` |

重複を正常として捨てる分岐（画像の already-exists・GC 済み・ピンの同じ requestId）は info で**件数を出す**。

## 9. コスト

| 項目 | 見積 | Confidence |
|---|---|---|
| 追加の AI 費用 | 0（Stitch の 1 回の中。AC-I-16） | 高 |
| 1 run の書き込み | 画像 ≤20 文書（≤4MB） | 高 |
| 1 回の依頼 | 1 ページ 画像 ≤20 読み＋≤20 create。60 ページで最大 240MB → 300 秒（`design/index.ts:23`）に収まるか**未計測**（qa） | 低 |
| スタジオ 1 ページの表示 | 画像 ≤20 読み・≤4MB（キャッシュあり） | 中 |
| ピン | 開く ≤500 読み（通常は数十）。作成 1 件 読み 7・書き 5 | 中 |
| 月額の増分 | [INFERENCE] 10 案件・各 10 ページ・月 5 回の依頼・閲覧 1,000 回で、保存 ≈2GB・転送 ≈4GB → 月数百円以下 | 低（platform が on の 1 か月後に実測し差し替え） |

作り替えの閾値: 1 案件の版の画像が 1GB、または 1 ページの表示が 3 秒超 → 版の画像の案件単位の重複排除、または Storage への移行を検討。

## 10. 実行基盤の要件（platform-engineer へ）

- worker（`studioAi/index.ts:61-62`。concurrency 3）: brief が site の取得ぶん延びる → lease 内か確認。**sharp の再エンコード × 同時 3 リクエストのメモリを、`STUDIO_AI_IMAGES=on` の前に platform が確認する**（M-6。不足ならメモリを上げるか concurrency を下げる）
- submitStudioDesign: 300 秒・512MiB のまま。実測で不足なら判断
- params: `STUDIO_AI_IMAGES`（off|on）だけ。**`defineString` の値の変更・戻しは functions の再 deploy が要る**（即時の切替ではない。M-5）。Stitch の許可ホストはコード定数
- 新しい callable: `designPin`（`functions/src/index.ts:261` の export に追加）。Queue・Scheduler の追加なし
- Index: §6.5 の 1 本。順序は Rules・Index → functions → hosting

## 11. 未確認

| ID | 内容 | 誰が |
|---|---|---|
| INV-1 | Stitch の画像 URL のホスト・パス形・鍵の要否・有効期限・リダイレクトの有無。**鍵が要る・リダイレクトが必須なら実装を止めて再レビュー** | backend（最初の生成でホスト名と HTTP 状態だけ記録） |
| INV-2 | `origin/feat/design-pins` の callable・PinLayer・Revs の型のうち §6 と合う部分の流用（値は D-U9 を正） | 実装時に lead / impact-analyzer |
| U-1 | 案件の削除の実体（§7） | lead |
| U-2 | 固定の高さで描くと `100vh` 系の区画が伸びる（`afterHtml.ts` に vh の処理なし＝grep 0 件）。対策 IMPL R-2 | 実装時に確認 |
