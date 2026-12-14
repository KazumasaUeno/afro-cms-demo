# 脅威分析（設計段階）: スタジオ AI 3 案の画像（F1）とピン（F2）

- **Status: DRAFT r1**。作成 2026-12-13 / security-engineer（reviewing-security の設計段階）。コードは変更していない
- 入力: `REQ_STUDIO_IMAGES_PINS.md`（以下 REQ）、`THREAT_STUDIO_AI_ONLY.md`（SO-SEC-01..28 は**引き続き有効**。この文書は差分）
- 対象: worktree wt-img-pins（HEAD f426563）。本番 Firestore・GCP・Stitch の実応答は見ていない（§7 未確認）
- 判定: **APPROVED WITH CONDITIONS（設計）**。BLOCKER は REQ NC-1（法務の記録・ユーザー判断）のみ。§3 の HIGH 統制が Plan に入り、§4 のテストが qa-engineer へ渡ることが条件
- ラベル: [FACT]（確認方法つき）/ [INFERENCE] / [UNKNOWN] / [DECISION]（security-engineer の推奨。lead が確定）

---

## 1. 確認した事実

| # | 事実 | 確認方法 |
|---|---|---|
| F-1 | `fetchFollow` はリダイレクトを自動で追わず最大 3 回・毎回 URL/ポート/IP を再検査・https→http 禁止・`agent: false` | `functions/src/ai/site/fetch.ts:3-4,140-161` |
| F-2 | 名前解決の検査はソケットの `lookup` に差し込まれている（`guardedLookup`）＝**検査した IP にそのまま接続**。DNS rebinding の TOCTOU は構造上起きない | `fetch.ts:68` |
| F-3 | 受信の上限は生バイトと gunzip 後の両方で `maxBytes` を見て打ち切る（圧縮爆弾の通信側は止まる） | `fetch.ts:117-129` |
| F-4 | 縮小（sharp）は `limitInputPixels`（JPEG 8192²・他は別値）・`failOn: 'error'`。**ただし maxBytes 以下の画像は縮小を通らず**、先頭バイトの型判定だけで保存される | `functions/src/present/shrink.ts:7,28`、`present/site.ts:132-141` |
| F-5 | ライブ提案は SVG を sharp で PNG に描いて入れる（`rasterizeSvg`）。REQ §3.2-3 は「SVG は使わない」 | `present/site.ts:13,32,40`、REQ:81 |
| F-6 | 版の AI HTML のお客様 get は `dsgnVerVisible`・`clientOf`・`h in htmlHashes`・`customerVisible == true`。書き込みは false | `firestore.rules:591-604` |
| F-7 | 作業中の `studioAiPages/**` は admin・担当（協力会社を含む）だけ読める・write false | `firestore.rules:514-520` |
| F-8 | iframe は `sandbox=""`＋CSP `img-src data:`（script・外部通信不可） | THREAT_STUDIO_AI_ONLY F-1〜F-3 |
| F-9 | [UNKNOWN] Stitch の画像 URL のホスト・鍵の要否・有効期限（REQ G-14 / INV-1）。ピンの枝の入力形・レート制限値（REQ G-13 / INV-2） | REQ・git 未参照 |

## 2. 資産・信頼境界・クライアントが決められる値

- **資産**: 内部ネットワーク・メタデータサーバ（SSRF）／worker のメモリ・時間（爆弾）／承認の同一性（HTML sha と画像）／今のサイトの画像に写る人物（個人情報）／ピン本文（お客様・社内の発言。個人情報を含みうる）／Stitch の API キー
- **境界**: ①外部サイト・Stitch 画像ホスト → worker ②Firestore → 画面（画像を data: で差し込む）③クライアント → ピン callable ④アプリ DOM（ピンの層）↔ sandbox iframe
- **クライアントが決められる値（ピン callable）**: pid・pageKey・variant・device・context（work / version:rN）・x・y・本文・pinId・操作種別。**安全判定に使ってよいのは「どれを指すか」だけ**。役割・担当・mode・版の status・customerVisible・htmlSha・作成者 uid・日時は**サーバーが決める**（REQ §7.2 末尾と一致）
- **クライアントが決められる値（画像）**: なし（生成は admin 起点の worker。sha はサーバー計算・REQ §4 値の出所）。画面側の差し込みは Firestore の値を**信用せず再検査**（SO2-SEC-10）

## 3. 脅威と統制（SO2-T-NN ↔ SO2-TEST-NN は 1:1。重大度 = BLOCKER / HIGH / MEDIUM / LOW）

### 3.1 F1 画像の取得（worker）

| ID | 脅威 | 重大度 | 統制 SO2-SEC-NN |
|---|---|---|---|
| SO2-T-01 | SSRF: 今のサイトの HTML・CSS に書かれた画像 URL で内部 IP・169.254.169.254・localhost を取らせる | HIGH | **SO2-SEC-01** 画像の取得はすべて `fetchFollow` を通す（独自の fetch・`axios`・`node-fetch` を足さない）。新しいコードで `fetch(` / `https.get(` を書かないことをテストと Grep で固定 |
| SO2-T-02 | リダイレクトで許可外ホスト・私設 IP へ逃がす | HIGH | **SO2-SEC-02** 私設 IP は F-1 の各段検査で拒否。**Stitch 画像は各段で許可リストも再検査**（fetchFollow の SSRF 検査は許可リストを知らない）。推奨: Stitch 画像は `maxRedirects: 0`、要るなら各ホップのホストを許可リストで照合する `onRedirect` を足す |
| SO2-T-03 | DNS rebinding（検査時は公開 IP、接続時は私設 IP） | MEDIUM | **SO2-SEC-03** F-2 の構造（検査した lookup で接続）を維持。**IP を先に引いてから別途接続する実装に変えない**。テストで「1 回目公開・2 回目私設」を返す resolver に対し拒否を固定 |
| SO2-T-04 | Stitch の画像 URL の許可リストが広すぎる（`*.googleusercontent.com` は誰でもコンテンツを置ける共用ホスト）。サイト本文由来のプロンプト注入で Stitch に任意 URL を書かせる | HIGH | **SO2-SEC-04** 許可リストは **INV-1 で確認したホスト名の完全一致＋パスの接頭辞**（例 `lh3.googleusercontent.com` かつ Stitch の生成物のパス形）。ワイルドカード禁止。**その案の Stitch 応答 HTML に実在した URL だけ**を取る（他案・他ページの URL を混ぜない）。許可リストは設定値でなくコード定数（変更はレビューを通す） |
| SO2-T-05 | Stitch 画像に鍵が要る場合、Stitch の API キーを画像ホストへ送る／URL のクエリの署名をログに出す | HIGH | **SO2-SEC-05** 画像の取得に `Authorization`・`X-Goog-Api-Key`・Cookie を**付けない**（fetchFollow は付けない＝現状維持）。INV-1 で鍵が要ると分かったら**実装を止めて再レビュー**（鍵付きで取る設計は別の脅威分析）。署名付き URL は保存もログもしない |
| SO2-T-06 | 画像の圧縮爆弾・巨大画素（300KB 以下の PNG に 30000×30000 を宣言）→ worker の OOM、または**閲覧者のブラウザ**の固まり | HIGH | **SO2-SEC-06** **すべての画像を sharp で再エンコードしてから保存**（maxBytes 以下でも縮小を通す。F-4 の抜けを塞ぐ）。`limitInputPixels` は F-4 の値、さらに出力 ≤ 800 万画素（REQ G-7）・幅 ≤1200。w/h は**再エンコード後の実寸**を保存。画面でも w×h ≤ 800 万を検査（SO2-SEC-10） |
| SO2-T-07 | 能動的な内容: SVG（script・外部参照）・GIF・HTML と画像のポリグロット・EXIF の位置情報 | HIGH | **SO2-SEC-07** 許すのは先頭バイトで PNG / JPEG / WebP のものだけ。**スタジオでは SVG を受け付けない**（present の `rasterizeSvg` を呼ばない。SVG のロゴは「無し」扱いで隠す）[DECISION 推奨。SVG ロゴを出したいなら librsvg の外部参照無効を確認してから別途]。再エンコード（SO2-SEC-06）で**メタデータ（EXIF・GPS・ICC 以外）を落とす**＝ポリグロットも壊れる |
| SO2-T-08 | Content-Type の詐称（`image/png` で中身 HTML、`text/html` で中身 PNG） | MEDIUM | **SO2-SEC-08** 型は先頭バイトで決め、宣言の型と食い違えば捨てる（REQ §3.2-3）。保存する `mime` は再エンコード後の型。data: の mime は保存値ではなく**画面で先頭バイトから再判定**（SO2-SEC-10）。HTTP で配信しないので nosniff は該当なし |
| SO2-T-09 | 量による負荷・費用（1 run で数百枚、長い応答で lease 超過） | MEDIUM | **SO2-SEC-09** 1 run 20 枚・1 枚取得 5MB・保存 300KB・合計 4MB・同時取得数の上限・1 枚と全体の締め切り（REQ §3.2-3・§12 の 15 秒）。上限超過は**黙って打ち切り**（案は失敗にしない）。起点は admin の生成だけ（REQ §6） |

### 3.2 F1 画像の保存・表示・権限

| ID | 脅威 | 重大度 | 統制 |
|---|---|---|---|
| SO2-T-10 | 差し込みで HTML を壊す・巨大 data: URL（文書の改ざん・Rules の誤り経由） | HIGH | **SO2-SEC-10** 画面の差し込み関数は: 画像文書の `data` を base64 デコード → **sha256 を再計算して `data-pimg` と一致**（REQ §4.1-4）→ 先頭バイトで png/jpeg/webp → 1 枚 ≤300KB・w×h ≤800 万 → `isPresentAfterDataUrl` で形を検査 → **属性値として組み立て**（文字列連結で HTML に埋めない。`"`・`<` を含みえない base64 だけ）。srcdoc 全体 12MB で打ち切り。sandbox・CSP は変えない（AC-I-13） |
| SO2-T-11 | 承認後の画像すり替え（HTML の sha は同じで画像だけ変わる） | HIGH | **SO2-SEC-11** 参照＝内容ハッシュ（REQ C-01）・画像文書は create のみ（Rules write false・Admin SDK も `create()`。`set()` 禁止）・版へは `aiImg/{sha}` に写す・依頼時に全 sha の存在と再ハッシュ一致を確認して欠ければ `failed-precondition`（REQ §4.1-2） |
| SO2-T-12 | お客様が internal の間に画像を読む／他の版・他案件の画像を sha 推測で読む | HIGH | **SO2-SEC-12** 作業中の画像は `studioAiPages/{pageKey}/studioAiImages/{sha}` に置き F-7 と同じ（admin・担当のみ）。版の画像 `designVersions/{vid}/aiImg/{sha}` のお客様 get は **F-6 と同じ 4 条件＋`sha in 版.aiImageShas`**（版の文書に sha の目録を持つ。≤60）。list は admin・担当だけ。お客様の get の Rules 読み取りは accounts・project・版の 3 回に収める。mode `on` の判定は `dsgnVerVisible` の現行条件に従う |
| SO2-T-13 | 協力会社の開発者が作業中の画像を持ち出す（今のサイトの人物写真） | LOW（受容候補） | **SO2-SEC-13** 読めるのは担当案件だけ（REQ §6 の決定）。受容リスクとして §6 に記録 |
| SO2-T-14 | 保持: 人物の写る画像が版に写され、**版は無期限に残る**（IMPL_PLAN_STUDIO_AI_ONLY P-6）。退会で消えない | HIGH | **SO2-SEC-14** `purgeStudioAiProject` と案件削除で `studioAiImages` を消す（REQ §4 Cascade）。**版の `aiImg` は版と同じく残る**ことを DATA_RETENTION に明記し、§11-4 の法務項目（LEGAL REVIEW REQUIRED）へ「版の画像の保持期間・退会時の扱い」を追加。結論はこの担当が出さない |
| SO2-T-15 | 法務の記録（NC-1）が無いまま画像の取得が本番で動く | **BLOCKER（運用）** | **SO2-SEC-15** 設定の関門（AC-I-20）を `scripts/deploy-firebase.mjs` の studio 関門と同じ型で入れる: 画像取得の設定が on なのに法務の記録の該当行が無ければ deploy を止める。**既定は off** |
| SO2-T-16 | 外部 AI への送信が増える（画像・URL を Stitch / Anthropic へ） | MEDIUM | **SO2-SEC-16** 送信内容を変えない（AC-I-11）。送信のスナップショットテストで固定 |

### 3.3 F2 ピン

| ID | 脅威 | 重大度 | 統制 |
|---|---|---|---|
| SO2-T-17 | 認可の抜け: お客様が internal で作る／作業中の案に作る／他人のピンを編集・削除／協力会社が書く／他案件の pid | HIGH | **SO2-SEC-17** すべての操作を callable の**トランザクション内**で判定: 役割（accounts）・担当（協力会社は書き込み不可）・archived・**mode（サーバーの設定値。クライアントの申告を使わない）**・context が version なら版の `customerVisible==true` と status `requested`（作成・編集・削除）/ approved は社内の解決のみ・お客様は context=work を常に拒否・編集削除は作成者 uid 一致（admin・社内は REQ §7.2 のとおり）。他案件・存在しない id は区別せず `permission-denied` |
| SO2-T-18 | 承認との競合（承認の直後にお客様のピンが入る・承認後に編集） | MEDIUM | **SO2-SEC-18** 版の status をピンの書き込みと同じ TX で読む（approve と同じ文書を読むので Firestore の TX で直列化） |
| SO2-T-19 | 入力の偽装: htmlSha・作成者・状態・日時を送る／座標・端末に範囲外の値 | MEDIUM | **SO2-SEC-19** strictInput（未知のキーで `invalid-argument`）。htmlSha・uid・role・時刻はサーバーが決める。device は 3 値の enum、x は有限数 0〜1、y は整数 0〜固定の高さ（REQ §7.4 [TARGET] の最大 14,000）、variant 3 値、pageKey は既存の形の検査 |
| SO2-T-20 | 保存型 XSS: 本文が他の利用者の画面（スタジオ・ポータル・一覧・ツールチップ）で HTML として解釈される | HIGH | **SO2-SEC-20** 本文はプレーンテキスト。表示は React のテキストノードだけ（`dangerouslySetInnerHTML`・`innerHTML`・Markdown 描画を使わない。Grep で固定）。サーバーで NFC 正規化・制御文字（改行以外）と双方向上書き文字（U+202A–202E, U+2066–2069）を含む本文は**拒否**（除去ではなく `invalid-argument`。実装が正）・trim 後 1〜**500 字**。`title` 属性や `aria-label` へも文字列としてだけ渡す。将来メール通知を足すときは別の脅威分析 |
| SO2-T-21 | ピンの層・クリック座標を経由した iframe への干渉 | MEDIUM | **SO2-SEC-21** ピンの層は iframe の外の DOM（REQ §7.4）。sandbox・CSP を変えない・iframe の中へ書き込まない（AC-P-11）。描画方式 (b)（別オリジンの shell と postMessage）を選ぶ場合は**採用前に別の脅威分析**（origin・`event.source` の照合・数値の範囲検査・T-09 の見直し）。(a)/(c) なら postMessage 不要 |
| SO2-T-22 | 大量作成（スパム・費用・一覧の DoS） | MEDIUM | **SO2-SEC-22** レート制限（既存の `functions/src/studioAi/index.ts` 等の rateLimit の型を流用。値は INV-2、無ければ 1 人 1 分 30 件）・鍵ごと 200 件・**案件ごとの総数上限**（[TARGET] 5,000）・Revs は 1 ピン 50 件まで。超過は `resource-exhausted` と理由 |
| SO2-T-23 | ピンの閲覧の漏れ: お客様が作業中のピン・他版のピン・社内専用の Revs を読む | HIGH | **SO2-SEC-23** ピン文書に `context`・`rev` を必ず持たせ、お客様の read は `context` が version かつ版の 4 条件（F-6 と同じ）を Rules で判定（お客様のクエリは rev で絞る＝Rules はフィルタではない）。**Revs（前の本文・削除記録）は admin・社内の担当だけ**。client write はすべて false |
| SO2-T-24 | ピン本文の個人情報（お客様が電話・氏名を書く）・削除後の残存 | MEDIUM | **SO2-SEC-24** 削除は本文を消し Revs も本文を残さない（REQ §7.3）。案件の削除・purge の対象に `designPins`・Revs を追加し、DATA_RETENTION へ記載。版に付いたピンの保持は SO2-SEC-14 と同じ法務項目に入れる |
| SO2-T-25 | `saveDesignMemo` の旧経路から書き込み続けられる | LOW | **SO2-SEC-25** サーバーで拒否（REQ §8.1・AC-P-01）。UI で隠すだけにしない |

### 3.4 共通: ログ

| ID | 脅威 | 重大度 | 統制 |
|---|---|---|---|
| SO2-T-26 | ログへの内容の流出（画像・URL のパスとクエリの署名・ピン本文・サイトの本文） | MEDIUM | **SO2-SEC-26** 画像: ホスト名・件数・状態・失敗コード（`SiteFetchError` の code）・バイト数だけ。**URL のパス・クエリは出さない**。ピン: 操作・pid・pinId・件数・拒否理由のコードだけ（本文・座標の羅列なし）。握り潰す catch には必ずコードつきのログ |

## 4. 脅威 ↔ テスト（qa-engineer へ。偽申告テストを含む）

| テスト | 対応 | 内容（期待＝拒否／不変） |
|---|---|---|
| SO2-TEST-01 | T-01 | `<img src="http://169.254.169.254/...">`・`http://10.0.0.1`・`http://[::ffff:127.0.0.1]`・10 進 IP → 取得されない |
| SO2-TEST-02 | T-02 | 許可ホストの Stitch URL が許可外ホスト・私設 IP へ 302 → 保存されない |
| SO2-TEST-03 | T-03 | resolver が 1 回目公開・2 回目 127.0.0.1 → 接続先は検査済み IP のみ／拒否 |
| SO2-TEST-04 | T-04 | `evil.googleusercontent.com`・許可ホストの別パス・Stitch 応答に無い URL → 取らない |
| SO2-TEST-05 | T-05 | 画像取得のリクエストに Authorization・API キー・Cookie が無い（ヘッダーを記録するスタブ） |
| SO2-TEST-06 | T-06 | 300KB 以下で 30000×30000 を宣言する PNG・圧縮爆弾 → 拒否または ≤800 万画素に再エンコード。保存の w/h は実寸 |
| SO2-TEST-07 | T-07 | SVG・GIF・`<script>` 入り SVG・PNG+HTML ポリグロット・GPS 入り JPEG → SVG/GIF は不採用、JPEG は EXIF が消える |
| SO2-TEST-08 | T-08 | `image/png` で中身 HTML・`.png` 拡張子の HTML → 不採用 |
| SO2-TEST-09 | T-09 | 50 枚・合計 10MB・遅い応答 → 20 枚・4MB・締め切りで打ち切り、案は ready |
| SO2-TEST-10 | T-10 | 画像文書の data を書き換え（sha 不一致）・mime 詐称・`"` を含む値・13MB → 差し込まない（灰色）。sandbox/CSP 不変 |
| SO2-TEST-11 | T-11 | 承認後に画像文書を set しようとする（Admin 経路の関数も）→ 失敗。欠けた sha で依頼 → `failed-precondition` |
| SO2-TEST-12 | T-12 | Rules: internal のお客様・他案件のお客様・目録に無い sha・customerVisible=false の版 → get 拒否。list はお客様拒否。担当外の開発者拒否 |
| SO2-TEST-13 | T-13 | 協力会社は担当案件だけ読め、担当外は拒否 |
| SO2-TEST-14 | T-14 | ページの AI 案削除・purge で作業中の画像が 0 件。版の画像は残る（残ることをテストで明示） |
| SO2-TEST-15 | T-15 | 画像取得 on・法務の行なし → deploy 関門が失敗。既定値 off |
| SO2-TEST-16 | T-16 | Stitch・Anthropic への送信内容のスナップショットが機能の前後で同じ |
| SO2-TEST-17 | T-17 | 役割×mode×context×status×作成者の表（REQ §7.2）を callable の直呼び出しで全行。UI を迂回したお客様の作成（internal）→ 拒否 |
| SO2-TEST-18 | T-18 | 承認とピン作成を並行実行 → approved 後のお客様のピンが残らない |
| SO2-TEST-19 | T-19 | 余分なキー・htmlSha・uid を送る／x=1.5・NaN・y=-1・device="watch" → `invalid-argument`、保存値はサーバー決定 |
| SO2-TEST-20 | T-20 | 本文 `<img src=x onerror=alert(1)>`・`<svg onload>`・U+202E → 文字として表示、bidi 文字は除去。`dangerouslySetInnerHTML` の Grep 0 件（ピン関連） |
| SO2-TEST-21 | T-21 | ピン操作の前後で iframe の sandbox・srcdoc が同一 |
| SO2-TEST-22 | T-22 | 1 分 31 件目・鍵 201 件目・案件上限 → `resource-exhausted` |
| SO2-TEST-23 | T-23 | お客様が work のピン・他版のピン・Revs を get/list → 拒否。client write 全拒否 |
| SO2-TEST-24 | T-24 | 削除後に本文が文書にも Revs にも無い。purge でピン・Revs が 0 件 |
| SO2-TEST-25 | T-25 | `saveDesignMemo` の直呼び出し → 拒否 |
| SO2-TEST-26 | T-26 | 取得失敗・ピン作成のログに URL パス・クエリ・本文が出ない（ログを捕まえて検査） |

## 5. Plan への条件（要約）

1. SO2-SEC-06（全画像の再エンコード）と SO2-SEC-07（スタジオは SVG 不採用）は present の部品の**挙動を変えずに**スタジオ側の呼び出しで実現する（AC-I-19 の回帰）
2. SO2-SEC-04 の許可リストは INV-1 の結果（ホスト・パス形・鍵不要・有効期限）を Plan に書いてから実装。鍵が要るなら止めて再レビュー（SO2-SEC-05）
3. 版の文書に `aiImageShas`（≤60）を足し、Rules は aiHtml と同じ型（SO2-SEC-12）
4. 描画方式 (b) を選ぶなら、その前に別の脅威分析（SO2-SEC-21）

## 6. 受容リスク（SECURITY.md へ記録する候補）

- R-1: 協力会社の担当開発者は今のサイトの人物写真を含む作業中の画像を読める（SO2-T-13。REQ §6 の決定）
- R-2: 許可リストのホスト上の画像は、Stitch が選んだものであっても内容は保証されない（不適切な画像の可能性）。人が見てから版にする運用で受ける（SO2-T-04）
- R-3: 版の画像・ピンは版と同じく無期限に残る（SO2-T-14・T-24。法務の結論待ち）
- R-4: ピンの `authorKey` ＝ `sha256("{pid}:{uid}")`（塩なし）は、版のピンをお客様が読めるので、お客様にも見える（SO2-T-17・23 のレビュー指摘 LOW。**受容**）。理由: uid そのものはお客様へ出ない（逆算は uid の候補を知らないと不可能）、同じ作成者かどうか（自分のピンか）を Rules・画面が判定するのに要る。**見直す条件**: uid が別の経路で外へ漏れる場合（候補が分かれば照合できるため。塩の導入か HMAC への変更を検討）

### 6.1 実装との差（実装が正。レビュー指摘 INFO）

- ピンの本文: 実装は **500 字まで**・不正な文字は**拒否**（`PIN_LIMITS.textChars`。サーバー・shared とも）。当初案の「1,000 字・除去」より厳しい側で実装している（実装を正とし、SO2-SEC-20 の行を更新済み）
- `edit` は `expectHtmlSha` を受けない（サーバーの strictInput が拒否。shared の `parsePinInput` も同じ＝拒否に揃えた）
- ピンの作成・編集・解決・削除はすべて、purge の lock（`activeRunId='purging'`）を TX で読んで `failed-precondition: purging` で拒否する（purge が消している最中の作り直しを防ぐ）

## 7. リポジトリに無い設定（未確認。取り寄せ先）

| 項目 | 状態 | 取り寄せ先 |
|---|---|---|
| Stitch の画像 URL のホスト・鍵・期限（INV-1） | 未確認 | backend が最初の生成でホスト名と HTTP 状態だけ記録 |
| ピンの枝の入力形・レート制限値（INV-2） | 未確認 | lead / impact-analyzer が `origin/feat/design-pins` を `git show` で読む |
| 本番の Firestore Rules が repo と一致（console ドリフト） | 未確認 | platform-engineer が deploy 前に `firebase firestore:rules` の差分 |
| worker の実行 SA の権限・egress（VPC 経由か） | 未確認 | platform-engineer（私設 IP 拒否はアプリ層だけで守っている前提の確認） |
| 法務の記録 §3 の画像の行（NC-1） | 無い | ユーザー判断 → lead-architect |

## 8. 引き渡し

- qa-engineer: §4 の 26 件（偽申告: TEST-01〜08・10・12・17・19・20・23）。件数を報告に書く
- backend-engineer: §3 の SO2-SEC-01〜11・16〜20・22・25・26 の実装
- data-backend-architect: SO2-SEC-12・14・23・24（置き場・版の目録・purge・保持）
- platform-engineer: SO2-SEC-15（deploy 関門）・§7 の未確認 3 件
