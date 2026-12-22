# 要件定義: AI 生成サイトへの AgentBase アバター（チャット）埋め込み

- 版: 0.2（2026-12-11 夜 / lead-architect: ユーザー回答と LA 決定を §12 に反映）。0.1（2026-12-11 / requirements-architect）。ブランチ `feat/site-avatar`（origin/main d3812fc）
- 規模: **XL**（外部サービスへの通信・iframe sandbox と CSP の変更・Firestore rules の変更・個人情報になりうる会話）
- 最初の利用: アイグラン採用サイト
- **この文書の AC が正**。PM 版・計画書の AC と食い違ったらこちらを正とし、食い違いは §9 に記録する
- 関連: `docs/design/PLAN_0.58.0_AFTER_SITE_IMAGES.md`（After の HTML）、agent-base-single（以下 abs。読み取りのみ・変更しない）

## 1. 目的と範囲

| | 内容 |
|---|---|
| Goal | AFRO CMS で見せる **AI 生成サイトの中**に、abs のアバター（チャット）を実際に動く状態で表示し、お客様が「自社サイトに AI 案内役がいる姿」を CMS 内で体験できるようにする |
| CMS がやること | abs の Agent の **publicId を 1 つ紐づける**だけ。表示時にタグを差し込む |
| CMS がやらないこと | AI の振る舞い・学習・会話の閲覧（すべて abs の管理画面）。本番サイトへの書き出し・公開（D5）。利用量の制限・プレビュー専用 Agent（D4） |

ユーザー決定（2026-12-11。再検討しない）: D1 本番機能 / D2 案件とライブ提案の run の両方に設定できる / D3 生成サイトは別の sandbox Hosting オリジンから表示 / D4 abs の allowedOrigins は空（publicId の流用リスクを受容）/ D5 CMS 内のみ。

## 2. 用語

| 用語 | 意味 |
|---|---|
| 紐づけ | CMS のデータに保存する `abs の publicId`（＋設定者・設定日時）。**タグそのものは保存しない**（C2） |
| ウィジェット枠 | 紐づけがあるときだけ使う、別オリジン（新しい Firebase Hosting サイト）から読む iframe。`sandbox="allow-scripts"`（＋§5.3 の popups） |
| abs オリジン | widget.js を配る abs の origin。**環境ごとのコード定数 / 環境変数**。データには持たない（C1） |

## 3. 紐づけの単位と優先順位（D2）

| 紐づけ先 | 効く画面 | 設定できる人 |
|---|---|---|
| ライブ提案の run（`presentRuns`） | ライブ提案の After（`src/features/present/live/LiveSteps.tsx:501` の `LiveFrame kind="after"`）。**現時点で生成 HTML を描く唯一の画面** | その run を作った管理者のみ（`firestore.rules:1091` の `by == 本人` と同じ範囲） |
| 案件（`projects`） | 案件に属する生成サイトの表示面。**今は該当画面が無い**。並行ブランチ `feat/studio-ai-design`（未マージ）のスタジオのページごと AI デザインが最初の利用先になる見込み（**依存。スタジオの中身はこの文書で決めない**） | admin（全案件）と、担当の開発者（`memberUids` に含まれる人）。`firestore.rules:288-296` の基本情報と同じ範囲。お客様は不可 |

- 優先順位: [FACT] run は案件に紐づかない（`presentRuns` は `by` で管理。`firestore.rules:1085-1113`）ので、**今は両方が同じ画面に効く場面が無い**。各画面は自分の紐づけ先だけを見る（run → After、案件 → 案件の表示面）。**継承・上書きはしない**
- 将来 run が案件を持つ場合の優先順位は OQ-05（NON-BLOCKING）
- Before（今のサイト）の枠には**いかなる場合もウィジェットを入れない**。`sandbox=""` のまま（D3。`presentLiveModel.ts:395`）

## 4. 機能要件

### 4.1 設定・変更・解除

| # | 要件 |
|---|---|
| F-01 | run: After を表示する画面の管理者向け設定欄で publicId を入力して保存できる。生成の前後どちらでも設定・変更・解除できる |
| F-02 | 案件: 案件の基本情報の編集と同じ場所（admin・担当開発者）で設定・変更・解除できる。お客様の画面には設定欄を出さない |
| F-03 | 解除 = 紐づけを消す。次の描画からウィジェット枠を使わず、今の `sandbox=""` の After に戻る |
| F-04 | 変更・解除は、開いている画面では**次の描画（再読み込みまたは案の切り替え）**から効けばよい（SAFE ASSUMPTION A-03） |
| F-05 | 紐づけは run・案件の削除やアーカイブと運命を共にする（Delete Behavior: **CASCADE**。run は既存の保持期間で一緒に消える。[INFERENCE] TTL 48h: `PLAN_0.58.0_AFTER_SITE_IMAGES.md:92`） |
| F-06 | 既存の run・案件は紐づけなし＝今と全く同じ表示（移行不要。加算のみ） |

### 4.2 入力検証（値の出所 = 人の入力。クライアント申告なのでサーバ側でも検査する）

| # | 要件 |
|---|---|
| V-01 | 形式は **半角英数字ちょうど 10 文字**（[FACT] abs が受け付ける形式: `agent-base-single/src/widget/main.ts:35,112` の `/^[A-Za-z0-9]{10}$/`） |
| V-02 | 前後の空白は保存前に取り除く。全角英数字は**自動変換しない**でエラーにする（意図しない別 ID を作らない） |
| V-03 | 利用者が埋め込みタグ全体（`<script ... data-agent-id="xxxx">`）を貼った場合は、エラー文で「ID の 10 文字だけを入力してください」と案内する（自動抽出しない。SAFE ASSUMPTION A-04） |
| V-04 | 検査は 3 か所: 画面（保存ボタン前）・保存経路（rules または callable）・**描画時**（保存後に壊れた値があってもタグを作らない） |
| V-05 | 保存時に abs へ問い合わせて存在確認は**しない**（CMS トップの connect-src を広げないため。A-05）。存在しない ID は §4.4 のとおり「ウィジェットが出ない」だけ |
| V-06 | エラー文（画面要件。見た目は designer）: 「AgentBase の公開 ID（半角英数字 10 文字）を入力してください」。保存できなかった通信エラーは既存の保存失敗の表示に従う |

### 4.3 表示（ウィジェット枠）

| # | 要件 |
|---|---|
| R-01 | 紐づけがある After だけ、ウィジェット枠（別オリジン）で描く。紐づけが無ければ今の `LiveFrame`（srcdoc・`sandbox=""`）のまま |
| R-02 | widget のタグは**描画時に DOM API で作る**（`createElement('script')`・`setAttribute('data-agent-id', id)`・src は abs オリジン定数＋`/widget.js`）。文字列連結で HTML に入れない（C1） |
| R-03 | タグは AI の出力（`afterHtml` 等）・Firestore・PDF の素材に**一切保存しない**（C2） |
| R-04 | AI の HTML から次を取り除いてから枠へ入れる（CSP に次ぐ 2 段目）: すべての `<script>`・`on*` 属性・`javascript:` を含む URL 属性・`iframe` `object` `embed` `base` `form`・`meta http-equiv="refresh"`。取り除いた件数は表示に出さない（開発用ログのみ） |
| R-05 | ウィジェット枠の文書の CSP（§5.2）を、どのスクリプトより先に効かせる |
| R-06 | 案の切り替え・端末幅（PC / スマホ幅 `AFTER_MOBILE_WIDTH`）の切り替えで、ウィジェットが二重に出ない（[FACT] abs 側も同じ publicId の二重読み込みを防ぐ: `main.ts:122-124`） |

### 4.4 失敗時・異常時（**サイト本体は常に表示する**）

| 状況 | ユーザーに見えるもの |
|---|---|
| abs が落ちている / widget.js が読めない / オフライン | 生成サイトは通常どおり表示。ウィジェットだけ出ない。CMS 側にエラー表示は出さない |
| publicId は形式正しいが存在しない・停止中（config が 404 / 403） | 同上（[FACT] abs は何も描画しない: `main.ts:6`） |
| 保存済みの値が形式不正（V-04 で検出） | タグを作らない。サイトは表示。開発用ログに 1 行 |
| ウィジェット枠のオリジン（sandbox Hosting）が読めない | **紐づけなしの表示（今の srcdoc After）へ戻す**。After が見えなくなる状態を作らない（判定方法は lead-architect。OQ-06） |
| 会話の継続 | 枠は不透明オリジンのため sessionStorage が使えず、**再読み込みで会話は新しくなる**（[INFERENCE] `main.ts:134-149` が例外を握って毎回新規にする）。既知の挙動として受け入れる |

## 5. セキュリティ要件（security-engineer 条件付き承認 C1・C2 の展開）

### 5.1 sandbox

| 枠 | sandbox |
|---|---|
| Before | `""`（変更なし） |
| After・紐づけなし | `""`（変更なし） |
| After・紐づけあり | `allow-scripts` ＋ `allow-popups allow-popups-to-escape-sandbox`（A-06）＋ `allow-forms`（2026-12-22 変更: チャットの送信に要る。widget は form の submit イベントで送り、無いとブラウザが止める）。フォームの外部送信は CSP `form-action 'none'`（§5.2）と shell.js の form 除去で止める。**`allow-same-origin` / `allow-top-navigation*` / `allow-modals` は付けない** |

- `allow="microphone"` 等の Permissions Policy を**付けない**（音声入力を CMS 側でも封じる。§5.4）
- `referrerpolicy="no-referrer"` を維持（CMS の URL・run ID を abs へ渡さない）

### 5.2 ウィジェット枠の CSP

- `script-src` = **abs オリジンのみ**（`'unsafe-inline'`・`'unsafe-eval'`・`'self'` を含めない）
- `connect-src` / `media-src` = abs オリジン。`img-src` = abs オリジン＋`data:`（AI の HTML の画像は data:。`PRESENT_AFTER_CSP`: `src/shared/ai/presentContract.ts:650`）
- `style-src` = abs オリジン＋`'unsafe-inline'`（AI の HTML はインライン style 前提。script 側の unsafe-inline とは別。C-04）
- `font-src data:` / `form-action 'none'` / `base-uri 'none'` / `object-src 'none'` / `frame-src 'none'`
- sandbox Hosting サイトのレスポンスヘッダ: `frame-ancestors` = CMS の本番・検証オリジンのみ（他サイトに枠ごと埋め込ませない）

### 5.3 CMS 本体

- CMS トップの CSP（`vite.config.ts:39-50`）の `script-src` / `connect-src` は広げない（D3）。**`frame-src 'none'`（`vite.config.ts:47`）に sandbox Hosting オリジンを 1 つ足す必要がある**（C-01。ユーザー確認待ち）
- CMS の Cookie / Firebase Auth のトークン（IndexedDB）に枠から到達できないこと（不透明オリジン＋別オリジンで担保）

### 5.4 音声（v1 は OFF）

- v1 で紐づける Agent は abs 側で**音声入力（stt）・読み上げ（tts）とも OFF** にする運用とする（[INFERENCE] abs の公開 config `voice.stt.enabled` / `voice.tts.enabled` で決まる: `main.ts:245`）。アバターのカード自体は右下・左下配置なら音声 OFF でも出る（[FACT] `main.ts:243-246`）
- CMS 側の強制: マイクは §5.1 で Permissions Policy を渡さないため、不透明オリジンの枠では使えない見込み（[INFERENCE]。実機確認は T-09）。**読み上げ（speechSynthesis）は権限不要のため CMS からは止められない**（OQ-02）

### 5.5 PDF

- PDF の経路（`presentPdfDoc.ts:87` の `frameSrcDoc(view.html,'after')` → `presentPdfRender.ts:50,114`）は**ウィジェット枠を通らない**。PDF の srcdoc に `widget.js`・`data-agent-id`・abs オリジンが含まれないこと（T-07）

### 5.6 受容済みリスク（D4）

- allowedOrigins が空なので、publicId を知る第三者が別サイトで同じ Agent を使える（費用・学習データへの混入）。ユーザー受容済み。この文書では対策しない

## 6. 既知の挙動（利用者へ周知する）

- 社内スタッフ・お客様が枠内でした会話は **abs の会話履歴・学習・分析に入る**（[INFERENCE] 通常のウィジェット経路と同じ API を使うため）。abs 側で区別はされない
- 会話の利用経路は abs 上で「widget」チャネル扱い（[FACT] Origin が null のとき allowedOrigins 未設定なら `Allow-Origin: *` で許可: `src/server/security/origin.ts:16`、`src/server/public/service.ts:62-71`）
- 枠内で入力された内容（個人情報になりうる）が abs（外部 AI を使う）へ送られる → 法務確認の起票候補（§8）
- 仮予約フォームも同じ submit の仕組みなので、つないだアバターで予約を使っていれば枠内から送れる（2026-12-22〜）。**氏名・電話番号が abs へ送られる**。デモでは架空の値を使う。実在のお客様の情報を扱う前に法務確認（LEGAL REVIEW REQUIRED）

## 7. 非機能要件

| # | 要件 |
|---|---|
| N-01 | ウィジェットの読み込みが After のサイト表示を遅らせない。紐づけあり/なしで After の最初の描画の差 `[TARGET] 200ms 以内`（計測で確定） |
| N-02 | 通常回線でウィジェットが見えるまで `[TARGET] 3 秒以内`（abs 側の性能に依存。`[ASSUMPTION]`） |
| N-03 | ウィジェット枠が出す通信は sandbox Hosting と abs オリジンのみ（それ以外は CSP で拒否される） |
| N-04 | 費用: CMS 側の追加費用は Hosting サイト 1 つ（無料枠内の見込み `[ASSUMPTION]`）。会話の費用は abs 側に発生 |
| N-05 | アクセシビリティ: iframe の `title` を維持。ウィジェット自体の WCAG 対応は abs の責任範囲（CMS では検査しない） |
| N-06 | 監査: 紐づけの設定・変更・解除で、設定者 uid と日時を残す（案件は既存の `updatedBy` / `updatedAt` に加え紐づけ自体にも保持。run は callable が `by` と日時を記録）。履歴（過去の値）は v1 では持たない（A-07） |

## 8. データ要件（data-backend-architect への入力。物理設計はしない）

| 項目 | 内容 |
|---|---|
| 値 | publicId（10 文字）、設定者 uid、設定日時。タグ・abs オリジンは持たない |
| 分類 | 業務設定値（個人情報ではない）。保持期間・削除は親（run / 案件）に従う（CASCADE） |
| 案件 | `projects` に新しいキー。**`validProject` の `hasOnly`（`firestore.rules:216-217`）に追加必須**（無いと既存案件の基本情報の編集が落ちる）。書ける分岐は admin と担当開発者（`firestore.rules:288-296` と同じ範囲）。rules で形式（V-01）を検査 |
| run | [FACT] `presentRuns` はクライアント書き込み不可（`firestore.rules:1092`）→ 設定は callable（Admin SDK）経由。callable で「作った管理者本人」と形式を検査 |
| 法務・会計の候補 | 個人情報保護法（会話内容の第三者提供・委託、abs 経由の外部 AI 送信）/ 電気通信事業法の外部送信規律（CMS の画面から abs へ送信）→ `LEGAL_REVIEW_BRIEF` へ起票が必要（**この作業ではファイル制約により未起票**） |

## 9. 矛盾・未決事項

### 9.1 矛盾（C-xx）

| ID | 内容 | 解決先 |
|---|---|---|
| C-01 | D3「CMS トップの CSP を広げない」⇔ 別オリジンの枠を出すには `frame-src 'none'`（`vite.config.ts:47`）に sandbox オリジン追加が必要（srcdoc は frame-src の対象外なので今は 'none' で動いている） | ユーザー確認（frame-src の 1 オリジン追加は D3 の範囲内と解釈してよいか）→ ADR |
| C-02 | 「script-src は abs オリジンのみ」⇔ sandbox オリジンの文書へ AI の HTML を届ける仕組み（受け渡しのスクリプト）が要る | lead-architect（例: 外側の受け渡しページと内側の厳格 CSP 文書の 2 層）→ ADR |
| C-03 | 「音声 OFF」⇔ アバターのカードは音声コード（widget-voice.js）と同じファイルで配られる（`main.ts:10,243-246`）。OFF の定義は「stt・tts の enabled が false」であって「widget-voice を読まない」ではない | 本文 §5.4 で定義済み |
| C-04 | 「style-src は abs オリジン」⇔ AI の HTML はインライン style と data: 画像が前提（`presentContract.ts:650`） | 本文 §5.2 で union と定義（script の unsafe-inline 禁止は維持） |
| C-05 | abs のアバター画像は登録画像の URL（`avatar.ts:12`）を使える。abs オリジン以外にあると `img-src` で拒否される | 調査（OQ-03） |

### 9.2 Open Questions

| ID | 分類 | 内容 |
|---|---|---|
| OQ-01 | **NEED CONFIRMATION**（BLOCKER） | デモ版（GitHub Pages・CSP なし・`pages.yml`）での挙動。案: デモは設定欄を見本データで表示し、枠は実際の abs の widget を読まない。ただしアイグランのデモ（12-15）でアバターを実際に動かす必要があるなら別の扱いが要る |
| OQ-02 | NEED CONFIRMATION | 読み上げ（tts）を CMS から強制的に止められない。abs 側の Agent 設定で OFF にする運用で足りるか |
| OQ-03 | INVESTIGATION REQUIRED | アバター画像・widget.css・widget-voice.js の配信元がすべて abs オリジンか（`next.config.ts:37-38` は widget に `ACAO *` を付ける。登録画像の URL の置き場は未確認） |
| OQ-04 | INVESTIGATION REQUIRED | 不透明オリジンの枠で SpeechRecognition・localStorage（`readTtsPref`）・`crossorigin` 付き SRI 読み込みが例外なく動く/止まるか（実機: Chrome・Safari・iPad） |
| OQ-05 | NON-BLOCKING | 将来 run が案件に紐づく場合、run と案件の紐づけのどちらを優先するか |
| OQ-06 | INVESTIGATION REQUIRED | sandbox オリジンが読めないことを親から検知して srcdoc 表示へ戻す方法（不透明オリジンなので onload だけでは成否が分からない） |
| OQ-07 | NEED CONFIRMATION | 法務: 枠内会話の外部送信（§8）。お客様の前で使う前に法務確認が要るか（実データ送信は法務 §1.1 待ちの既存方針あり） |

### 9.3 SAFE ASSUMPTION（仮定して進める。戻せる）

A-03 変更は次の描画から / A-04 タグ全体を貼られても自動抽出しない / A-05 保存時の存在確認なし / A-06 privacy 等のリンク用に popups を許可（不要なら外す）/ A-07 紐づけの履歴は持たない

## 10. 受け入れ基準（AC）

| ID | 基準 |
|---|---|
| AC-AV-01 | run 作成者の管理者が publicId を保存すると、その run の After にアバターが表示される（実機） |
| AC-AV-02 | 他の管理者・開発者・お客様は run の紐づけを設定できない（callable が拒否。テスト） |
| AC-AV-03 | 案件の紐づけは admin・担当開発者だけ保存でき、非担当の開発者・お客様は rules で拒否される（rules テスト） |
| AC-AV-04 | 紐づけキーを持つ案件でも、基本情報（社名等）の編集が保存できる（`validProject` の hasOnly 回帰。rules テスト） |
| AC-AV-05 | 形式不正（9 文字・11 文字・全角・記号・`<script` を含む文字列・空白のみ）は画面・保存経路の両方で拒否され、§4.2 V-06 の文言が出る |
| AC-AV-06 | Firestore に不正な値が入っていても、描画時にタグが作られない（単体テスト） |
| AC-AV-07 | 解除すると After は `sandbox=""` の srcdoc 表示に戻る（属性の単体テスト） |
| AC-AV-08 | Before の枠の sandbox は紐づけの有無にかかわらず `""`（単体テスト） |
| AC-AV-09 | 紐づけありの枠の sandbox に `allow-same-origin` / `allow-top-navigation` / `allow-modals` が含まれない。`allow-forms` を付ける条件として CSP `form-action 'none'` と form 除去がある（2026-12-22 変更。単体テスト） |
| AC-AV-10 | **AI の HTML に `<img src=x onerror="...">`・`<svg onload>`・`<script>`・`<a href="javascript:">`・`<iframe>`・`<meta http-equiv="refresh">` を入れても、紐づけありの枠で実行・遷移が起きない**（E2E: 実行されたら印を立てるペイロードで、印が立たないことを確認。Chromium・WebKit） |
| AC-AV-11 | 枠の CSP の script-src が abs オリジンのみで、`unsafe-inline` を含まない（単体テスト＋E2E で違反レポート確認） |
| AC-AV-12 | タグが `afterHtml`・Firestore・PDF の srcdoc に含まれない（単体テスト。PDF は `widget.js`・`data-agent-id`・abs オリジンの文字列の不在を検査） |
| AC-AV-13 | abs オリジンへの通信を遮断しても After のサイトは表示され、CMS にエラーが出ない（E2E でルート遮断） |
| AC-AV-14 | 存在しない publicId（形式は正しい）でもサイトは表示される（E2E。abs の 404 をスタブ） |
| AC-AV-15 | 枠内のスクリプトから `parent.document`・CMS の Cookie・IndexedDB に到達できない（E2E: 到達を試みるテスト用スクリプトを abs オリジン役のスタブから配り、例外になることを確認） |
| AC-AV-16 | 枠の通信先が sandbox Hosting と abs オリジンだけ（E2E のネットワーク記録） |
| AC-AV-17 | 案の切り替え・端末幅の切り替えでウィジェットが 1 つだけ（E2E） |
| AC-AV-18 | 紐づけありでもマイクの許可ダイアログが出ない／音声入力ボタンが使えない（実機。OQ-04 の結果で確定） |
| AC-AV-19 | CMS トップの CSP の script-src・connect-src が変更前と同じ（ビルド結果の差分検査） |
| AC-AV-20 | 設定・解除で設定者 uid と日時が記録される |
| AC-AV-21 | sandbox Hosting のページを CMS 以外のオリジンから iframe で開けない（frame-ancestors） |
| AC-AV-22 | 既存の run・案件（紐づけなし）の表示・PDF が変更前と同じ（回帰） |

## 11. Requirement Review 依頼

| 確認者 | 観点 | 判定 |
|---|---|---|
| product-manager | 意図（D1〜D5 と一致するか。OQ-01・OQ-07 をユーザーへ） | 未 |
| lead-architect | 実現性（C-01・C-02・OQ-06。枠の配信方式） | 未 |
| security-engineer | §5 が C1・C2 の展開として足りるか | 未 |

判定欄が埋まるまで実装へ渡さない。

## 12. 回答と決定（2026-12-11 夜）

| ID | 結果 | 決めた人 |
|---|---|---|
| C-01 | CMS の `frame-src` に枠オリジンを 1 つ足すのは D3 の範囲内。了承 | ユーザー |
| C-02 | 1 層の受け渡しページ（`IMPL_PLAN_SITE_AVATAR.md` LA-1・LA-2） | lead-architect |
| C-05 / OQ-03 | 解決。widget の部品・アバター画像・登録画像はすべて abs オリジンから配信（LA-4）。`img-src` は abs ＋ `data:` | lead-architect（コードで確認） |
| OQ-01 | **12-15 のアイグランのデモは、本番のライブ提案の After の中でアバターが動く必要がある**（GitHub Pages のデモ版ではない）。デモ版（`src/main.tsx`）は変更しない | ユーザー |
| OQ-02 | abs 側のエージェント設定で音声入力・読み上げを OFF にする運用で足りる | ユーザー |
| OQ-06 | 5 秒以内に shell の ready が来なければ srcdoc の After へ戻す（LA-3） | lead-architect |
| OQ-07 | 法務確認は不要（ユーザーが省略を判断） | ユーザー |
| 範囲 | v1 は run の紐づけだけ、案件の紐づけ（F-02・AC-AV-03・04）は v2 でスタジオの AI と一緒に（LA-7） | ユーザー了承 |
| 追加 | アイグラン用のエージェントは abs にまだ無い。ユーザーが作って公開 ID を渡す | ユーザー |
