# ライブ提案 PDF の After をサーバーで画像にする（計画）

- 状態: **計画のみ（未実装・未承認）**。2026-12-08 作成（lead-architect）
- 発端: 2026-12-08 ユーザー判断「提案者は Mac の Safari を使う。3 案の After の PDF は Safari でも同じにしたい → サーバーで画像にする」
- 規模: **L**（新規依存の追加・新しい関数＝実行基盤の追加・保存データの追加。認証・課金は変えない）。Plan Review 必須、security-engineer 同席
- この文書で決めないこと: 依存の採用と継続費用（ユーザー確認事項。§9）

## 1. 現状と問題

| | 内容 | 根拠 |
|---|---|---|
| [FACT] | PDF はブラウザで作る。After の HTML を sandbox="allow-same-origin"（script なし）の iframe に入れ、html2canvas-pro で画像化 → jsPDF | `src/features/present/live/pdf/presentPdfRender.ts` 冒頭コメント |
| [FACT] | WebKit（Safari）は script を止めた文書の listener を呼ばないため html2canvas-pro が止まる。描く前に `listenersRunIn` で確かめ、だめならその案は Stitch のスクリーンショットに戻る | 同上 / `presentPdfDoc.ts` `listenersRunIn` |
| [FACT] | After の HTML はサーバーで生成・無害化済み（`functions/src/present/afterHtml.ts` / `sanitize.ts`）。表示用の srcdoc はクライアントで Before の画像と合成する（`afterImages.ts` `afterSrcDoc`） | 各ファイル |
| [FACT] | 画像は Storage ではなく Firestore の塊（≤900 KB、`presentBlobPath`）に保存している。`storage.rules` は存在しない | `task.ts` 保存部 / `presentContract.ts:120` |
| [FACT] | worker `presentRunTask`: 1GiB・720 秒・maxInstances 4・concurrency 1。費用台帳 `cost.ts`（1 回 ¥1,000 ／ 月 ¥10,000 の上限） | `functions/src/present/index.ts:41` / `cost.ts:225-226` |

結果: Safari では 3 案が「After の HTML」ではなく「Stitch の画面」で PDF になり、Chrome と中身が変わる。
sandbox を緩めて描かせる案は採らない（同一オリジンで任意コードが動く。Critical。`presentPdfRender.ts` の注意書き）。

## 2. 案の比較

| | A. 生成時に worker 内で描く | **B. 生成時に専用関数で描く（推奨）** | C. PDF 作成時に描く関数（都度） | D. Playwright コンテナ（Cloud Run サービス） |
|---|---|---|---|---|
| 構成 | `presentRunTask` に puppeteer-core ＋ @sparticuz/chromium を同梱 | 新関数 `presentRenderTask`（Task Queue、2GiB）。variant 保存後に enqueue | callable で HTML → PNG を返す | Dockerfile で別サービス。functions から呼ぶ |
| Safari で同じ PDF | 可 | 可 | 可 | 可 |
| PDF 作成の待ち時間 | 増えない（生成済み画像を読むだけ） | 増えない | 1 案 5〜15 秒 × 3 [INFERENCE] | 増えない（生成時に呼ぶ場合） |
| 案の生成時間 | 1 案 +5〜15 秒（直列） | 並列・案の ready を待たせない | 変わらない | 並列 |
| 既存 worker への影響 | メモリ 1GiB → 2GiB 以上、コールドスタート増、全タスクが重くなる | なし | なし | なし |
| 配備 | 既存の `firebase deploy` | 既存の `firebase deploy` | 同左 | **別の配備経路**（Artifact Registry・Cloud Run・IAM）。体制の手動デプロイが 1 本増える |
| 依存 | 2 件 | 2 件 | 2 件 | Playwright イメージ（約 1.5 GB）＋ 呼び出し用の認証 |
| 運用 | 中 | 小 | 中（PDF 押下ごとに課金・失敗点） | 大 |

- A は「1 関数で済む」が、Claude・Stitch 呼び出し中心の worker に Chromium の重さを持ち込み、`presentRunTask` の memory 根拠（`index.ts:35`）を作り直すことになる
- C は描画回数が PDF 押下回数に比例し、提案の場で待たせる。ライブの品質要件（制作と同等・待たせない）に合わない
- D は描画品質は最良だが、継続運用（イメージ更新・別デプロイ）が重い。B が成立しないときの予備

## 3. 推奨（B）

[DECISION 案] **案の生成時に専用関数 `presentRenderTask` で After を画像化し、Firestore の既存の塊方式で保存する。クライアントは保存済み画像から jsPDF で PDF を組む（ブラウザ差が出ない）。**

流れ:
1. `runVariant` が `afterHtml` を保存した直後に `{ kind: 'render', runId, index, gen, attempt }` を enqueue（失敗しても案は ready のまま。既存の「After 失敗は案を失敗にしない」と同じ扱い）
2. `presentRenderTask`（2GiB・1 vCPU・timeout 120 秒・maxInstances 3・concurrency 1・再試行 1）が
   - Firestore から `afterHtml`・`html`（Before）・Before 画像を読み、**`afterSrcDoc` と同じ合成をサーバーで行う**（`afterImages.ts` の合成部を `src/shared` へ移して両側で使う。二重実装しない）
   - 端末幅で描く: mobile 390px ／ pc 1280px（`AFTER_MOBILE_WIDTH` / `PDF_DESKTOP_WIDTH`）。`device: 'both'` は 2 枚（§9 Q3）
   - フルページを JPEG（品質 0.88、現行と同じ）で撮る。高さ上限 = PDF 20 ページ分（`PRESENT_PDF_MAX_PAGES_PER_VARIANT`）で切る
3. 保存: variant に `afterRender: { status: 'ready'|'failed'|'skipped', mime, bytes, chunks, width, height, view }`、本体は新しい塊 `blobs/{i}-r{view}-{n}`（既存の screenshot の塊と同じ規則・≤4 MB）
4. クライアント（`presentPdfRender.ts`）: `afterRender.status === 'ready'` ならその画像を **スクリーンショットと同じ経路**（切り分け・ラベル・説明）で PDF にする。無ければ現行の経路（html2canvas → 失敗時スクリーンショット）に落ちる
5. 画面表示（iframe の srcdoc）は変えない。PDF だけを置き換える

画像の読み込みは既存の塊取得（Firestore Rules で所有者に限定済み）を使うため、**Storage・署名付き URL・新しい Rules 面を増やさない**。

## 4. セキュリティ（描画器は「何も取りに行かない・何も動かさない」）

| 守り | 実装 |
|---|---|
| JS を動かさない | `page.setJavaScriptEnabled(false)`。After HTML はサーバーで Tailwind をコンパイル済みの静的 CSS（`afterHtml.ts`）なので JS 不要 |
| 通信しない | `page.setRequestInterception(true)` で **document 以外の全リクエストを abort**。`setContent` で渡し、`data:` 以外は描かない。加えて CSP meta（`img-src data:; font-src data:; connect-src 'none'; default-src 'none'`）を先頭に入れる |
| 入力は無害化済みだけ | `sanitize.ts` を通った `afterHtml` と Before の data: 画像だけ。クライアントの `rasterSafeHtml` と同じ掃除をサーバーでも掛ける（共有化） |
| 関数の外への出口 | 関数の SA は Firestore（該当 run のみ読み書き）だけ。Secret を持たせない。Chromium は `--no-sandbox` が必要な環境だが、上記で JS・通信を止めるため攻撃面は HTML/CSS パーサに限られる [INFERENCE] |
| 資源の上限 | 1 ページの描画タイムアウト 20 秒、全体 60 秒、高さ上限で打ち切り。超えたら `failed`（PDF は現行経路へ） |
| 保持・削除 | 新しい塊を `delete.ts` の run 削除対象に入れる（保持期限を持つデータの削除経路。入れ忘れは Release NO GO） |
| 呼び出し | Task Queue のみ（外から直接呼べない）。App Check / callable は増やさない |

security-engineer に確認する: `--no-sandbox` の扱い、HTML/CSS パーサ脆弱性への追随（Chromium 版の更新頻度）。

## 5. 費用の見積（[INFERENCE]。未計測。Spike で実測する）

前提: Cloud Functions 2nd gen（= Cloud Run 課金）asia-northeast1、CPU $0.000024/vCPU 秒、メモリ $0.0000025/GiB 秒、1 USD = ¥155。
1 案あたり 15 秒（コールドスタート 5 秒 ＋ 起動・描画・撮影 10 秒）を最悪寄りの値とする。

| 費目 | 1 回（3 案） | 月 100 回 | 月 1,000 回 |
|---|---|---|---|
| CPU 1 vCPU × 45 秒 | $0.00108 | $0.11 | $1.08 |
| メモリ 2GiB × 45 秒 | $0.000225 | $0.02 | $0.23 |
| Firestore 書き込み（塊 約 3〜5 件/案） | ≒ $0.00003 | ≒ $0.003 | ≒ $0.03 |
| Firestore 読み取り（PDF 作成時） | ≒ $0.00001 | ≒ $0.001 | ≒ $0.01 |
| 転送（画像 1〜3 MB/案 × 3） | ≒ $0.001 | ≒ $0.1 | ≒ $1 |
| 関数イメージの保管（Chromium 約 +60 MB） | — | ≒ $0.01 | ≒ $0.01 |
| **合計** | **約 ¥0.4** | **約 ¥40** | **約 ¥400** |

- 1 回の生成原価（Claude・Stitch）に対して 1% 未満の桁 [INFERENCE]。無料枠に入る月はほぼ ¥0
- 待機費用なし（min instances 0）。常時起動は入れない（継続費用を増やさない方針）
- 費用台帳 `cost.ts` へは入れない（外部 API 課金ではなく基盤費。金額が桁違いに小さい）。代わりに `present.render` ログに ms・bytes を出して月次で確認する

## 6. 待ち時間への影響

- PDF 作成: 現行（Chrome で 3 案 html2canvas、数秒〜十数秒）→ **画像の取得と jsPDF のみ**で短くなる見込み [INFERENCE]
- 案の生成: 描画は ready の後に並列で走る。PDF ボタンを押した時点で描画中なら「準備中」を表示し、最大 30 秒待って間に合わなければ現行経路で作る（ライブ提案を止めない）

## 7. 受け入れ条件（AC）

| # | 条件 |
|---|---|
| AC1 | Mac Safari・iPad Safari・Chrome で同じ run の PDF を作ると、3 案とも After の画像が**同一のバイト列**から作られる（スクリーンショットへ戻らない） |
| AC2 | After の HTML が無い案・描画に失敗した案は、現行どおりスクリーンショットで PDF になる（PDF 全体は失敗しない） |
| AC3 | 描画中に外部へのリクエストが 0 件（abort 件数をログで確認。テストで外部 URL 入りの HTML を渡して 0 件） |
| AC4 | 描画時に JS が実行されない（script・on* 入りの HTML で副作用が出ない） |
| AC5 | 日本語が豆腐にならない（Noto Sans JP を同梱。§9 Q4） |
| AC6 | 画面の After 表示（iframe）は変わらない |
| AC7 | run を削除すると描画画像の塊も消える |
| AC8 | 描画の失敗・タイムアウトで案が failed にならない。費用上限（¥1,000/回・¥10,000/月）の判定は変わらない |
| AC9 | 描画画像は所有者（と管理者）だけが読める（既存の塊と同じ Rules） |
| AC10 | 1 案の描画 p95 ≤ 20 秒、メモリ最大 < 2GiB（本番ログで計測） |

## 8. テスト・ロールバック・工程

テスト:
- unit: 合成（`afterSrcDoc` 共有化後の同値性。現行のクライアント結果とバイト一致）、塊の分割・復元、`afterRender` の状態遷移、`delete.ts` の対象
- 描画器 integration（エミュレータ＋実 Chromium、ローカル）: 外部 URL・script・巨大高さ・CJK の 4 種。リクエスト件数と JS 実行の有無を件数で確認
- E2E Focused: Safari（WebKit, Playwright）と Chromium で同じ run の PDF を作り、埋め込み画像のハッシュ一致
- 実機: Mac Safari で本番相当の 1 run（ユーザー確認）

ロールバック:
- 機能フラグ `flags.ts` に `presentServerRender`（既定 off で配備 → 本番で on）。off で enqueue しない → クライアントは現行経路
- 保存項目は追加だけ（既存項目を変えない）。関数は残しても待機費用 0

工程（Plan 承認後）:
1. **Spike（P、prototypes/ のみ・本番非接続）**: @sparticuz/chromium が Cloud Functions 2nd gen Node 22 で起動するか、CJK フォント、1 案の秒数とメモリを実測 [UNKNOWN の解消]
2. 合成の共有化（純粋な移動・挙動不変。別コミット）
3. `presentRenderTask` ＋ 保存 ＋ 削除経路
4. クライアントの切り替え（フラグつき）
5. 段階レビュー（code-reviewer・security-engineer 同時）→ 修正 1 回 → 別系統モデルレビュー → Release（platform-engineer: SA・Task Queue・関数サイズ・フラグ）

担当: 実装 backend-engineer（関数）・frontend-engineer（PDF）、基盤 platform-engineer、確認 qa-engineer。

[UNKNOWN]（Spike で確認）: @sparticuz/chromium の GCF 2nd gen での動作（同パッケージは AWS Lambda 向け。GCF での動作報告はあるが本案件で未確認）／ 関数の配備サイズ上限への余裕 ／ コールドスタート秒数。
Spike で起動しなければ案 D（Playwright コンテナ）へ切り替え、費用と配備を再見積する。

## 9. ユーザーに決めてもらうこと

| # | 確認 | 推奨 |
|---|---|---|
| Q1 | 継続費用: 月 100 回で約 ¥40、1,000 回で約 ¥400（見込み。待機費用なし）でよいか | 可 |
| Q2 | 依存の追加: `puppeteer-core` と `@sparticuz/chromium`（functions のみ。画面側には入れない）。Spike で動かなければ Playwright コンテナ（別配備）に切り替える | 採用 |
| Q3 | 端末が「両方（both）」の案件は、PDF をスマホ幅・PC 幅のどちらで作るか（現行の PDF の既定に合わせるか、両方載せるか） | 現行の既定に合わせる |
| Q4 | PDF の日本語書体を Noto Sans JP（OFL、関数に同梱）にしてよいか（Safari 画面のヒラギノとは字形が少し違う） | 可 |
| Q5 | 新設サイト対応（12-17 期限）より後の着手でよいか | 12-17 の後 |
