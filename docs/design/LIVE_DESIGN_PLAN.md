# REQ-LIVE-DESIGN-01: live のデザイン（デザイン要件定義＋3 案×2 画面＋お客様の採用・承認）— 詳細要件

| Version / Status | リスク | 関連 | 最終更新 |
|---|---|---|---|
| 0.1 / **DRAFT（Requirement Review 前）** | **CRITICAL**（外部 AI へのお客様データ送信・お客様の承認の証跡・継続費用・AI 出力の表示＝XSS 面） | 次の段階（サイトマップ 0.53.0 の次）／型: [`LIVE_SITEMAP_PLAN.md`](LIVE_SITEMAP_PLAN.md)・[`LIVE_SITEMAP_DATA.md`](LIVE_SITEMAP_DATA.md)・[`LIVE_SITEMAP_AI.md`](LIVE_SITEMAP_AI.md)／デザイン AI の候補: `DESIGN_AI_SELECTION_2026-11-25.md`（branch `proto/ai-design-eval`） | 2026-11-29 requirements-architect |

- 本書は**要件**（何が成り立てばよいか）。保存先・Rules の式・callable の形は data-backend-architect / lead-architect が決める。**コードは含まない**
- ラベル: [FACT]=実物で確認（file:line。確認元は `origin/main` = `ff9d831` と同じ `feat/live-sitemap` の作業ツリー）／ [INFERENCE] ／ [UNKNOWN] ／ [DECISION]=決定者つき ／ [ASSUMPTION]・[TARGET]=根拠のない値
- 画面は **demo と全く同じ**（demo = 承認済みデザイン。2026-11-26 ユーザー決定）。demo に無い要素は demo の部品の中に、live の props があるときだけ出す（`LIVE_SITEMAP_PLAN.md:9` と同じ）
- 既定の規則（ユーザー決定）: **admin は全案件で開発者と同じ書き込み＋代理承認**（2026-11-26。新機能も既定で含める）／**お客様は要件を入力しない**（2026-11-10。デザイン要件定義もアフロが聞いて入力）

---

## 1. Goal と前提

**Goal**: お客様承認済みの要件定義書とサイトマップ、アフロが聞き取ったデザイン要件定義（6 問）から、3 つのデザイン案（A ミニマル／B クリエイティブ／C プレミアム）× 2 画面（トップ＋改善後サイトマップの主要ページ 1 つ）を用意し、お客様がポータルで 1 案を選んで承認した記録を残す。承認された案（と、そのとき見せた中身）が次の段階（全ページの構築）の入力になる。

### 1.1 demo の挙動（[FACT]。live はこれに合わせる）

| # | 事実 | 根拠 |
|---|---|---|
| F-1 | **デザイン案は AI ではなく、固定の React テンプレート 3 つ**に案件ごとの中身（`DesignContext`: サイト名・ナビ・CTA・見出し・強み・色など）を差し込んで描く。英字見出しは業種の正規表現で選ぶ（「AI の生成の代わり」） | `src/features/design/designContext.ts:7-13,56-65`・`DeviceFrame.tsx:13-17`・`previews/*Preview.tsx` |
| F-2 | 中身の出所: 案件（siteName・siteUrl・industry・accent）、ヒアリング（q-strength・q-target・q-cv・q-content）、デザイン要件定義（q-image・q-brand）、改善後サイトマップ（第 1 階層→ナビ、2 画面目） | `designContext.ts:159-205` |
| F-3 | 2 画面目 = 改善後サイトマップの第 1 階層から中身のページ（new / section）を 1 つ、無ければ CTA のページ | `designContext.ts:126-134` |
| F-4 | デザイン要件定義は 6 問（A 必須 4: q-design-dislike・q-image・q-design-ref・q-design-sp／B 任意 2: q-brand・q-design-media）。入力はヒアリングと同じ部品・自動保存。**サイトマップ承認前でも入力できる**。採用・承認後は閲覧だけ | `src/data/designRequirements.ts:12-18`・`DesignRequirementsPage.tsx:17-22,71-73`・`reducer.ts:482-488` |
| F-5 | 案を出す条件 = **サイトマップのお客様承認 ＋ デザイン要件定義の A がそろう**。足りないときは案内の画面（サイトマップへ／デザイン要件定義へ） | `DesignStudioPage.tsx:185-191,223-254`・`designReq.ts:17-19` |
| F-6 | デザインスタジオ（管理者 `/ai-studio/design`・開発者 `/dev/design`）は**比較だけ**。採用・承認はお客様ポータルだけ。開発者・管理者が案を選んでもお客様の選択は変わらない | `DesignStudioPage.tsx:161-165,193-194,345-363` |
| F-7 | 承認依頼は `RequestApprovalButton approvalKey="design"`。デザイン要件定義が未完なら依頼できない理由を出す | `DesignStudioPage.tsx:218`・`reducer.ts:546` |
| F-8 | ポータルの「4. トップデザイン」: ページを選ぶタブ → 3 案のカード（radiogroup）から 1 つ選ぶ → 「新しいタブで全画面表示」→ 承認（確認ダイアログ「承認後は案を変更できません」） | `PortalApprovalsPage.tsx:197-259`・`PortalApprovalParts.tsx:74` |
| F-9 | お客様の選択は承認前に state に保存される（`selectDesign`）。承認は選択済み・サイトマップ承認済み・依頼済みのときだけ | `reducer.ts:479-494` |
| F-10 | 全画面プレビュー `/design-preview?project&design&screen&device`（管理画面の枠の外・新しいタブ・不正値は既定へ・表示だけ）。`mode=site` は品質チェック用 | `DesignPreviewPage.tsx:17-38`・`src/App.tsx:148` |
| F-11 | 各案のカードに固定のスコア（ブランド・成約導線・読みやすさ。例 82/74/93）。案件で変わらない | `src/data/designs.ts:11,17,23`・`DesignStudioPage.tsx:151-155` |
| F-12 | 承認後は「採用しました」＋「承認済み 日時」。管理者画面は「全ページ構築へ進む」（BuildSequence。シミュレーション）、開発者画面は「全ページ構築は管理者画面で行います」 | `DesignStudioPage.tsx:300-343` |
| F-13 | **取り下げ・承認後のやり直しは無い** | `DesignStudioPage.tsx`（操作は依頼だけ） |
| F-14 | 端末は PC 1280／タブレット 820／スマホ 390 の実寸で描いて縮小。顧客サイトの見本は常にライトテーマ | `DeviceFrame.tsx:40-44,70-73` |

### 1.2 live の現状（[FACT]）

- live にデザインの画面・ルートは無い（`src/live/LiveApp.tsx:45-86` に design 無し）。段は「準備中」で止めてある: `designAvailable={false}` を `src/live/pages/LiveProjectDetailPage.tsx:98`・`LiveSitemapPage.tsx:326`（`BuildFlowNavView`）・`PortalApprovalPage.tsx:185`（`approvalSteps(view, { designAvailable: false })`）の 3 か所で渡している。`approvalSteps` は false のとき design の段を locked にする（`src/features/portal/portalSteps.ts:35-38,93-96`）
- サイトマップ: 承認版は不変の `projects/{pid}/sitemapVersions/r{N}`＋`contentHash`、中身の書き込みは callable（Admin SDK）だけ、状態だけの遷移（取り下げ・本人承認・代理承認・再計画）は Rules（`LIVE_SITEMAP_DATA.md:54-58` D-1〜D-5）。承認の振り分けは kind（`firestore.rules:322-326`、`siteApprOk` :869）
- サイトマップの**承認後の再計画（reopen）がある**（ユーザー決定 2026-11-28 `LIVE_SITEMAP_PLAN.md:349`）。→ デザインの前提が後から変わりうる（C-03）
- 案件の項目 siteName・siteUrl・industry・accent は live にある（`src/live/model.ts:41-44`）。**承認後も編集できる**（C-04）
- AI: Claude API（Sonnet 5.5・effort low）、callable → Cloud Tasks の worker、フラグ `AI_SITEMAP_MODE`（internal＋allowlist。on は法務記録が無いとデプロイ拒否）、上限は案件・利用者が別枠、全体 200 回/月・Anthropic 20 USD/月は共用（`LIVE_SITEMAP_PLAN.md:351`）
- デザイン AI の評価（試作。`prototypes/` のみ）: HTML 3 案×2 画面を架空 6 件で実施。Sonnet 5.5 6/6 機械合格（p90 63 秒・計 $0.62）、Opus 5.5 6/6（p90 226 秒・$2.75）、Gemini 4 Hydrogen は HTTP 402 で 0/3。**盲検の採点は未実施（採点者が未定）**。モデルと出力の形は**未決定**（`AIDevelopmentTeam/docs/knowledge/handoff/task-afro-cms-design-ai-eval.md` STATE）

## 2. Actors と権限（Permission Matrix）

役割の判定は既存の `roleOf`。**画面の出し分けはセキュリティ境界ではない**（全行を Rules か callable で止める）。

| 操作 | admin（全案件） | 開発者（担当） | 開発者（担当外） | お客様（自案件） | 未ログイン・無効・メール不一致 | 制御する場所 |
|---|---|---|---|---|---|---|
| デザイン要件定義を読む | ○ | ○ | × | **×**（F-4。ポータルに出ない） | × | Rules |
| デザイン要件定義を入力する | ○ | ○ | × | ×（お客様は入力しない） | × | Rules または callable |
| 作業中の案（下書き）・AI の生出力・ジョブ・使用量を読む | ○ | ○ | × | **×** | × | Rules（`aiDrafts` と同じ） |
| AI で案の文言を作る／作り直す（OQ-N1 の既定） | ○ | ○ | × | × | × | callable（フラグ・上限・前提） |
| 承認を依頼する／取り下げる | ○ | ○ | × | × | × | callable（submit）／Rules（withdraw） |
| お客様に出した版（依頼中・承認済み）を読む・全画面プレビュー | ○ | ○ | × | ○（自案件・依頼中と承認済みだけ） | × | Rules（版の文書） |
| 1 案を選んで承認する（本人） | × | × | × | ○ | × | Rules（`side:'client'`・proxy なし・選んだ案つき） |
| 代理で承認する（案と理由が必須） | ○ | × | × | × | × | Rules（`proxy:true`・`actorRole:'admin'`・note・選んだ案） |
| 承認後のやり直し（reopen。OQ-S1） | ○ | ○ | × | × | × | Rules（note 必須） |
| 文書・記録の削除 | × | × | × | × | × | Rules（delete false。追記のみ） |

- 他案件の ID を指定した読み取り・書き込みは拒否（存在の有無で応答を変えない）。全画面プレビューの URL の `project` を書き換えても他案件は出ない
- 自分で依頼 → 自分で代理承認は止めない（サイトマップと同じ受容）。履歴に「代理」を出す

## 3. 状態と遷移

状態の正は 1 か所（案件文書の要約 `projects/{pid}.design`。サイトマップと同じ型）。AI のジョブ状態は別に持つ。

| 状態 | 意味 | 編集（要件定義の回答・AI 文言の再生成） | お客様に見えるもの |
|---|---|---|---|
| `none` | 版がまだ無い（依頼したことが無い） | ○ | 段は「準備中」（demo の PREPARING） |
| `draft` | 作業中（初回、取り下げ後、やり直し後） | ○ | 前に承認した版があればそれ＋「調整中」、無ければ準備中 |
| `requested` | お客様へ依頼中（版 N。3 案の中身を固定） | **×**（取り下げてから。サイトマップ OQ-N4 と同じ） | 版 N の 3 案 |
| `approved` | 承認済み（版 N・採用した案 1 つ。本人 or 代理） | × | 版 N と採用した案 |

| 遷移 | 可否 | 誰が | 条件 | 副作用 |
|---|---|---|---|---|
| none/draft で回答を保存 | ○ | admin・担当 | 未アーカイブ。サイトマップ承認前でも可（F-4） | 回答ごとに入力日時・入力者 |
| none/draft で AI 文言を作る | ○（OQ-N1） | admin・担当 | **サイトマップ approved**・デザイン要件定義の A がそろう・フラグと上限 | 下書きの文言を置く。上限に 1 加算 |
| none/draft → requested | ○ | admin・担当 | サイトマップ approved かつ**下書きの前提（サイトマップ版）＝今の approvedRevision**・A がそろう・AI ジョブが動いていない | 版 +1。3 案の**描画に使う中身をすべて解決済みの値で**版の文書に固定（C-04）。承認記録（submit）＋`contentHash` |
| requested → draft（取り下げ） | ○ | admin・担当 | 理由 1〜200 字（お客様にも見える） | 承認記録（withdraw） |
| requested → approved（本人） | ○ | お客様 | 表示した版・`contentHash` が今と同じ・選んだ案が版の 3 案のどれか | 承認記録（approve・side client・`variant`）。要約に `selected` |
| requested → approved（代理） | ○ | admin | 同上＋理由 1〜200 字 | 承認記録（approve・proxy・`variant`）、`approvedVia:'proxy'` |
| approved → draft（やり直し） | ○（OQ-S1） | admin・担当 | 理由 1〜200 字 | 承認記録（reopen）。前回承認の版と案は記録に残る |
| どの状態 → none・削除 | × | 誰も | — | — |
| アーカイブ中の全遷移 | × | 誰も | 事前・事後とも `archived == false` | 読み取りは可 |

**あり得ない組み合わせ（どれもサーバーで拒否できること）**: サイトマップ ≠ approved でデザイン = requested ／ approved なのに承認記録が無い・`variant` が無い ／ `variant` が版の 3 案に無い ／ 承認記録が `side:'client'` かつ `proxy` ／ お客様が読める文書にデザイン要件定義の回答・AI の生出力・社内メモ ／ 版の前提のサイトマップ版 ≠ 依頼時の approvedRevision ／ AI ジョブ `running` 中に requested。

## 4. 流れ

**Main**: ① サイトマップの承認 → ② 案件詳細の「次に必要な作業」がデザインへ（今は準備中で止まっている）→ ③ デザイン要件定義の 6 問をアフロが入力（サイトマップ承認前からでも可）→ ④ デザインスタジオに 3 案×2 画面が出る（ページを選ぶ → 案を比べる → 端末切替・拡大）→ ⑤（OQ-N1 の既定なら）「AI で文言を作る」→ 生成中表示 → 文言が差し替わる → ⑥ 承認を依頼 → ⑦ お客様がポータルでページを切り替えて 3 案を比べ、全画面プレビューで確認、1 案を選んで承認 → ⑧ アフロ側に「採用しました」「承認済み 日時」。全ページ構築は live に無いので出さない（OQ-S6）。

**Alternate**: AI を使わない（フラグ off・上限・失敗 → 規則で組んだ文言のまま依頼できる）／ 回答を直して作り直す ／ 取り下げ → 直して再依頼（版 +1）／ 代理承認（admin が案を選び理由を書く）／ やり直し ／ お客様が選んだ後にタブを閉じる（選択は保存しない。OQ-S4）。

**Exception**（ユーザーへ見えるもの）:

| # | 事象 | 期待 |
|---|---|---|
| X-1 | AI 失敗（形式不正・refusal・max_tokens・429/5xx・timeout） | 規則で組んだ文言（demo と同じ）のまま使える。「AI の文言を作れませんでした（理由の種別）」と再試行。自動再試行しない |
| X-2 | 上限超過 | 押せない理由と次に使える日。上限に数えない |
| X-3 | 生成中にもう一度押す・別タブで押す | 同じジョブを返す（二重課金しない） |
| X-4 | lease 切れ | 失敗表示、次の押下で引き継ぐ |
| X-5 | 2 人が同時に回答を保存・同時に依頼 | 後の方に「他の人が変更しました。最新を読み込みました」。黙って上書きしない |
| X-6 | お客様が見ている間に取り下げ・再依頼・やり直し | 承認は送らず「内容が変わりました。最新を読み込みました」 |
| X-7 | サイトマップが再計画された（approved → draft） | デザインは依頼・承認できない（依頼中なら承認ボタンを出さず「サイトマップを調整中です」）。下書きの回答は残る。再承認後に前提の版が変わっていれば「サイトマップが更新されました」と出し、2 画面目・ナビは新しい版から作り直す（C-03） |
| X-8 | 承認後にサイトマップが再計画された | デザインの承認は残る（記録は過去の事実）。アフロ側に「承認後にサイトマップが変わりました」と出し、やり直すかは人が決める（C-03・OQ-S8） |
| X-9 | アーカイブ中 | 全員閲覧だけ。AI ボタンは出さず、callable も拒否 |
| X-10 | 権限なし（担当外・役割変更・無効化）・他案件の preview URL | 画面は「権限がありません」。データは返さない |
| X-11 | 改善後サイトマップの第 1 階層に中身のページも CTA も無い | 2 画面目は出さずトップだけ（demo の `pages.length === 0` と同じ表示） |
| X-12 | 案件の accent が空・不正な色 | 各案の既定の色（demo の p1 と同じ扱い）。不正な色で描画しない |
| X-13 | 通信断 | 「保存できませんでした」。入力は画面に残す |
| X-14 | お客様が案を選ばずに承認を押す | 押せない（demo「案を 1 つ選ぶと承認できます」） |

## 5. AI（外部送信）の要件

> **出力の形は OQ-N1（ユーザー確認）**。以下は推奨の既定「**(T) テンプレートは demo のまま、AI は文言だけを構造化 JSON で返す**」の要件。(H)「AI が HTML を書く」を選ぶ場合の追加要件は §5.2。

### 5.1 既定（T）: AI は文言だけ

| 項目 | 要件 |
|---|---|
| 提供元・モデル | OQ-N2。既定案は Claude API・Sonnet 5.5・effort low（サイトマップと同じ鍵・同じ worker の型）。3 案ぶんを 1 回の呼び出しで返す |
| 起動の型 | サイトマップと同じ: callable は認可・前提・lease・上限だけ（Secret なし）→ worker（Secret はここだけ、`maxRetries 0`、fencing） |
| 入力の出所 | **サーバーが Firestore から読む**。クライアントから本文を受け取らない（ID だけ）。要件定義書は**お客様が承認した版**、サイトマップは **`sitemapVersions/r{approvedRevision}`**（版と `contentHash` の一致を確認）、デザイン要件定義は保存済みの回答 |
| 送る | 承認済み要件定義書の本文とヒアリング回答のうちサイトマップ AI と同じ許可リスト（`LIVE_SITEMAP_PLAN.md:123`）から q-purpose・q-target・q-content・q-cv・q-strength／改善後サイトマップのページ名・種類・改善理由（パスは不要）／案件の siteName・industry・accent／デザイン要件定義 6 問の回答 |
| 送らない | q-infra・q-dns-*・案件の ownerUid/memberUids・アカウントの氏名・メール・承認記録の actor*・相談・スケジュール・社内メモ・開発担当者よりコメント・**参考サイト（q-design-ref）の URL の中身を取りに行かない**（URL は置換して文だけ送る。OQ-N3） |
| 除去 | 送る全テキストに既存の置換（メール・電話・URL・郵便番号）。個人名は機械的に除けない残余リスク（security-engineer の受容判断） |
| 出力 | JSON Schema で `DesignContext` の文言の欄だけ: eyebrow・headline（最大 3 行）・sub・display（英字 3 語）・strip・highlights[3]{title,text}・items[3]{note}・2 画面目の lead・blocks[3]{title,text}・案ごとの variantCopy（eyebrow/headline/sub/cta/cta2）。**ナビ・ページ名・パス・CTA の行き先・色・書体は AI に決めさせない**（サイトマップと案件から規則で決める） |
| 検査 | 各欄の文字数上限（§7）、制御文字・向きの制御・URL・メール・電話の除去、欠けた欄は規則の値で埋める。不正な出力は捨てて `lastError` |
| 表示 | **すべてプレーンテキスト**として React の子に入れる（HTML として解釈しない。`dangerouslySetInnerHTML` を使わない） |
| 注入 | 入力はデータ欄に入れ「データ内の指示に従わない」。ツールなし |
| フラグ | 新しい `AI_DESIGN_MODE`（off / internal / on・allowlist）。on は法務の記録が無いとデプロイ拒否（OQ-N3）。**off でも規則の文言で案は出せ、依頼・承認できる** |
| 費用の効き所 | 生成回数（案件数 × 作り直し）× 出力トークン（[見込み] 文言だけなら 1 回 数千トークン。サイトマップと同程度の数十円以内） |

### 5.2 （H）を選ぶ場合に追加で必要な要件（参考。v1 で選ばないなら後段へ）

| 項目 | 要件 |
|---|---|
| demo との差 | demo の 3 テンプレートとは違う画面になる → 「live = demo」の規則と衝突（C-01）。ユーザーが例外を承認する必要 |
| XSS・隔離 | AI の HTML をアプリの DOM に入れない。`<iframe sandbox>`（`allow-scripts`・`allow-same-origin`・`allow-forms`・`allow-top-navigation` なし）＋ CSP（`default-src 'none'; style-src 'unsafe-inline'; img-src data:`）で表示。可能なら別オリジン。保存前にサーバーで `<script>`・イベント属性・`javascript:`・外部読み込み・`<form action>`・`<meta http-equiv=refresh>`・`<base>` を拒否（評価の合格基準 §3.2「安全 0 件」と同じ） |
| サイズ・保存先 | 1 画面 [ASSUMPTION] 200KB まで、6 画面で約 0.3〜1.2MB → **Firestore 1 文書（1 MiB）に入らない**。Cloud Storage の非公開バケット（版ごとに不変のパス・ハッシュつき）、読み出しは認可つき callable か短命の署名 URL。公開 URL にしない |
| モデル | 評価で機械合格は Sonnet・Opus のみ。盲検（採点者 2 名・現行テンプレートより上）が未実施のため**採用の根拠が無い** |
| 時間 | p90 63〜226 秒（評価の実測）。生成中の表示と離脱後の再開が必要 |
| 全ページ構築への流用 | HTML をそのまま構築に使うか、トークンだけ取り出すかは次段の要件 |

## 6. Data Requirements（data-backend-architect へ）

| Entity（案） | 項目 | 分類 | 保持 | Delete Behavior | 値の出所 | お客様 |
|---|---|---|---|---|---|---|
| 案件の要約 `projects/{pid}.design` | status・revision・requestedAt・approvedAt・approvedRevision・approvedVia・**selected**（採用した案）・basis（sitemapRevision）・contentHash | INTERNAL | 案件と同じ | Retain | サーバー時刻・Rules／callable が遷移で強制 | 読める（案件文書） |
| デザイン要件定義（作業中） | answers{6 問}・answerMeta{at, byUid}・editSeq | CONFIDENTIAL | 案件と同じ | Retain | 編集者 | **読めない** |
| 作業中の文言（AI 結果または規則） | context（§5.1 の欄）・source（`ai`/`rule`）・basis{sitemapRevision, reqdocRevision, answersSeq} | CONFIDENTIAL | 案件と同じ | Retain | Functions／規則 | 読めない |
| **お客様に出した版 `designVersions/r{N}`（不変）** | offered（3 案の ID）・**描画に必要な値をすべて解決した中身**（siteName・logo・domain・nav・ctaLabel・accent・pages・全文言・案ごとの palette/description/tagline）・basis・source・contentHash | CONFIDENTIAL | 案件と同じ | Retain（submit で 1 回だけ create。以後変えない） | submit の TX で作業中から写す | **依頼中と承認済みの版だけ** |
| AI 下書き `aiDrafts/design` | job・lastError・generated（生出力）・inputHash・configHash・usage・quota | CONFIDENTIAL | **generated は期限で削除**（サイトマップの削除ジョブ R1 と同じ日数。法務待ち） | Hard（generated だけ）／他は Retain | Functions だけ | 読めない |
| 承認記録 `approvals/design-r{N}-{action}` | kind:'design'・action（submit/withdraw/approve/reopen）・revision・side・actor*・note?・proxy?・**variant**（approve のとき）・contentHash | CONFIDENTIAL・証跡 | 永続 | Retain（追記のみ） | Rules が等式で照合（submit は callable） | 読める（自案件） |
| `aiUsage/{yyyymm}` | 回数・推定費用（全体と費用はサイトマップ・要件定義書と共用） | INTERNAL | 現行どおり | Retain | Functions | 読めない |

- **要件**（実現手段は data-backend-architect）: 「同じ版への承認が二重にできない」「承認記録と要約が食い違わない」「お客様が承認した 3 案の見た目を後から**同じに**再現できる（案件の色・サイト名・サイトマップを後から変えても変わらない）」「採用した案が承認記録から分かる」
- **保存先**: 既定（T）なら版 1 件は文言と解決済みの値だけで [INFERENCE] 5〜20KB → Firestore で足りる（Storage は不要）。（H）なら §5.2 のとおり Storage が要る
- **テンプレートの版**: 承認した見た目は「版の中身 × テンプレートのコード」で決まる。テンプレート（`previews/*`）を後で変えると承認済みの見た目が変わる → 版に `templateVersion` を持ち、テンプレートを変えるときは承認済みの版の見た目を変えない運用（スクリーンショットの保存か旧テンプレートの保持）を lead-architect が決める（OQ-I3）
- 既存案件の移行: 要約が無い案件は `none`（バックフィルなし）。`validProject` の hasOnly に `design` を足す段 0 が要る（サイトマップの段 0 と同じ順序の注意 `LIVE_SITEMAP_DATA.md:246`）。kind 'design' の承認記録を履歴が要件定義と誤表示しないこと（`approvalKindOf`）
- 書き込み経路: 回答の保存は小さい（6 問）ので Rules でも検査できる見込み [INFERENCE]。submit（版の作成）は callable（サイトマップ D-1 と同じ）。状態だけの遷移は Rules（D-2 と同じ）→ OQ-I1

## 7. Validation（サーバー側で必ず検査）

| 項目 | 規則 | 値の出所 |
|---|---|---|
| デザイン要件定義の回答 | 質問 ID は 6 問のどれか。text 0〜200 字・longtext 0〜1,000 字 [ASSUMPTION。既存の `validateAnswer` の上限に合わせる]・制御文字拒否 | 編集者 |
| A がそろったか | サーバーが保存済みの回答で判定（クライアント申告を使わない） | Firestore |
| AI 文言の各欄 | eyebrow 40・headline 1 行 24 字×3・sub 120・display 1 語 12 字×3・strip 80・highlight title 16/text 80・block title 24/text 120・cta 16 字 [ASSUMPTION。demo の見本の長さから。テンプレートが崩れない長さを ui-ux-designer が確定] | AI |
| accent | `^#[0-9A-Fa-f]{6}$`。違えば既定の色（X-12） | 案件 |
| 承認の対象 | **表示した revision・contentHash** と**選んだ variant**（版の offered の中）で送る | お客様の画面 |
| 取り下げ・代理・やり直しの理由 | `cleanProxyNote` → 1〜200 字（`src/live/proxyApproval.ts`） | 編集者 |
| 生成・依頼の前提 | サイトマップ approved・版一致・要件定義書 approved は**サーバー記録**で判定 | Firestore |

## 8. 実行主体・観測手段（項目 21）

| 約束 | 実行主体 | 観測 | 状態 |
|---|---|---|---|
| AI ジョブの完了検知 | Cloud Tasks の worker・画面は onSnapshot | `running` の lease 切れ件数・`lastError.code` 別件数 | サイトマップの型を流用 |
| 上限・費用 | callable の TX・`aiUsage` | 月次の回数と推定費用・Anthropic 請求と月 1 突き合わせ | 既存の運用に design を追加 |
| AI 生出力の期限削除 | **サイトマップ用の削除ジョブ R1 に `aiDrafts/design` を足す**（L-3 の型） | 削除件数ログ・期限超過 0 件の確認 | **要件未完**（日数は法務待ち。`AI_DESIGN_MODE=on` の前提条件） |
| 承認・依頼の記録 | callable（submit）＋Rules | 履歴の画面と CSV（kind で区別） | — |

## 9. 非機能

| 項目 | 要件 |
|---|---|
| 性能 | スタジオとポータルで 3 案のサムネイル（実寸 1280 を縮小）が固まらない（demo と同じ部品）。AI の所要は幅で扱い ETA を出さない |
| 可用性 | AI が止まっても規則の文言で案を出し、依頼・承認できる |
| RPO | 承認記録は 0（TX）。回答は最後の保存まで |
| セキュリティ | §2・§5。AI 出力はプレーンテキスト表示（T）／sandbox iframe（H）。Secret は worker だけ |
| アクセシビリティ | WCAG 2.2 AA（demo の部品のまま。カードは radiogroup・端末切替は radio・プレビューは region） |
| 端末 | スタジオは PC 優先。ポータルの選択・承認と全画面プレビューはスマホでも使える |
| 地域・時刻 | 日本先行・日本語。上限の日付は JST。日時は既存の `formatDateTime` |

## 10. Edge Case Matrix

| Condition | Expected | Priority | Test |
|---|---|---|---|
| サイトマップ未承認で依頼・AI 生成 | 拒否（回答の保存は可） | HIGH | Rules/Functions |
| A が 1 問欠けて依頼 | 拒否・画面は理由（demo の blockedReason） | HIGH | Functions |
| 依頼中に回答を保存・AI 生成 | 拒否 | HIGH | Rules/Functions |
| 取り下げ → 再依頼 | 版 +1・記録 3 件 | HIGH | Rules |
| お客様が古い版・違う contentHash で承認 | 拒否・文言 | HIGH | Rules |
| お客様が offered に無い variant で承認 | 拒否 | CRITICAL | Rules |
| お客様が variant 無しで承認 | 拒否 | HIGH | Rules |
| お客様が proxy 付きで承認 | 拒否 | CRITICAL | Rules |
| お客様がデザイン要件定義・作業中の文言・AI 生出力を get | 拒否 | CRITICAL | Rules |
| お客様が別案件の designVersions を get（preview URL の書き換え） | 拒否 | CRITICAL | Rules |
| 担当外の開発者が読む・書く・生成・依頼 | 拒否 | CRITICAL | Rules/Functions |
| 承認後に案件の accent・siteName を変える | 承認済みの版の表示は変わらない | HIGH | Unit/E2E |
| 承認後にサイトマップを再計画 | デザインの承認は残り、アフロ側に注記 | HIGH | Unit |
| 依頼中にサイトマップを再計画 | お客様の承認は拒否（前提が approved でない） | HIGH | Rules |
| AI 出力に `<script>`・HTML タグ・URL・電話 | 文字として表示（T）／除去 | CRITICAL | Unit/Functions |
| AI 出力の欄が上限超え・欠け | 切る／規則の値で埋める | MEDIUM | Functions |
| 送信 payload に q-infra・氏名・メール・q-design-ref の URL | 含まれない（スナップショット） | CRITICAL | Functions |
| 同じ requestId 2 回・同時 2 本 | AI 呼び出し 1 回 | HIGH | Functions |
| フラグ off／internal で allowlist 外 | 生成拒否・規則の文言で依頼は可 | HIGH | Functions |
| 第 1 階層が CTA だけ・0 件 | 2 画面目は CTA／トップだけ | MEDIUM | Unit |
| 同じ版に承認 2 回（二重送信） | 記録 1 件 | HIGH | Rules |
| アーカイブと保存を同じバッチ | 拒否 | MEDIUM | Rules |
| 既存案件（design キー無し）の基本情報の保存 | 通る（段 0） | CRITICAL | Rules |

## 11. 矛盾・抜け（C-xx）

| # | 指摘 | 状態 | 解決先 |
|---|---|---|---|
| C-01 | demo の案は**AI ではなく固定テンプレート**（F-1）。AI が HTML を書く方式（評価中）を live に入れると「live = demo」と衝突し、XSS・保存先・費用の要件が一段重くなる | 要決定 | **OQ-N1** |
| C-02 | demo は見出し・説明に「AI が 3 つのデザイン案を作ります」・AiBadge を出す（`DesignStudioPage.tsx:212-216`）。規則だけで組んだ案に出すと虚偽表示（サイトマップ C-05 と同型） | 既定: AI の文言を使った版だけ AiBadge と「AI が」の文言。規則だけの版は出さない | OQ-S2 |
| C-03 | サイトマップに承認後の再計画が入った（2026-11-28）。デザインの 2 画面目・ナビはサイトマップの版に依存する。demo には「サイトマップが後で変わる」が無い | 前提の版を記録し、不一致なら依頼・承認を止める（X-7・X-8） | OQ-S8 |
| C-04 | demo は描画のたびに案件・サイトマップから中身を作る（`designContextOf`）。live で同じことをすると、承認後に色・サイト名・サイトマップを変えたとき**お客様が承認した見た目が変わる** | 版に解決済みの値を固定して描く（§6） | — |
| C-05 | demo はお客様の選択を承認前に保存する（F-9）。live でお客様の書き込みを増やすと Rules の面が増え、選択だけ残って承認されない状態ができる | 既定: 選択は画面の中だけ、承認の記録に案を入れる | OQ-S4 |
| C-06 | demo のスコア（F-11）は案件に関係ない固定値。live で数字を出すと評価したように見える | 既定: スタジオ（社内）だけなので demo のまま出す。ポータルには元から出ない。TODO に記録 | OQ-S5 |
| C-07 | demo に取り下げ・やり直し・代理承認が無い（F-13）。live の他の段にはある | 取り下げ・代理は入れる（demo の部品の中）。やり直しはサイトマップの決定に合わせる | OQ-S1 |
| C-08 | demo の承認後の「全ページ構築へ進む」（シミュレーション）の行き先が live に無い | 出さない | OQ-S6 |
| C-09 | デザイン要件定義の質問の `owner: 'client'`（`designRequirements.ts:13-18`）と「お客様は要件を入力しない」 | 入力はアフロだけ（ユーザー決定を優先）。`owner` の値は表示に使わない | — |
| C-10 | 段の名前は「トップデザイン」だが中身は 2 画面 | demo のまま（名前は変えない） | — |
| C-11 | demo の全画面プレビューは `?project=` で案件を切り替える。live で同じ URL を使うと他案件の ID を試せる | Rules で拒否（§2）。存在の有無で応答を変えない | AC-04 |
| C-12 | 承認の確認文「承認すると、採用したデザインで全ページの制作に進みます」（`PortalApprovalParts.tsx:74`）。live に全ページの制作の段がまだ無い | 文言は demo のまま（実際にアフロが次に制作する事実と合う）。NON-BLOCKING | — |

## 12. 法規制・会計の候補（結論は出さない。LEGAL REVIEW REQUIRED）

| トリガー | 候補 | 論点 | 起票 |
|---|---|---|---|
| 要件定義書・デザイン要件定義（自由記述）を国外の AI へ送る | 個人情報保護法（外国にある第三者への提供／委託） | 要件定義書 AI・サイトマップ AI の説明の範囲に「デザイン案の文言」も含まれるか | 既存 `AI_REQUIREMENTS_LEGAL_CLEARANCE` の論点に追記（PM が持ち込む） |
| 参考サイト（q-design-ref）を入力にする | 著作権・不正競争（他社サイトの模倣） | 参考サイトの中身を取りに行かない既定で足りるか。AI に似せさせない指示が要るか | 同上 |
| AI が作った文言・（H）なら画面をお客様に納品する | 生成物の権利・各社の規約 | 納品・商用利用の可否（`DESIGN_AI_SELECTION` §4 #7。規約本文は未取得 [UNKNOWN]） | 同上 |
| お客様・代理の承認 | 契約上の合意の効力 | デザインの採用が仕様の確定に当たるか（サイトマップと同型） | `docs/TODO.md` の LEGAL |
| テンプレートの書体（`fonts`） | フォントのライセンス | 承認後に本番サイトで同じ書体を使えるか（構築の段で確認） | 次段へ申し送り |
| AI 生出力の保持 | 保存期間 | サイトマップと同じ日数を適用するか | 同上 |

## 13. 受入基準（AC。RA 版が正）

**権限・可視性**
- AC-01 admin（担当外の案件を含む）と担当の開発者は、デザイン要件定義の入力・AI 生成・依頼・取り下げ・やり直しができる。担当外の開発者・お客様・未ログイン・無効アカウントは Rules／callable で拒否される（テスト件数を記録）
- AC-02 お客様は自案件の「依頼中または承認済みの版」だけを読める。デザイン要件定義・作業中の文言・AI の生出力・ジョブ・使用量は get で拒否される
- AC-03 お客様が読める文書（版・案件の要約・承認記録）に、デザイン要件定義の回答・作業中の文言・AI の生出力・lastError・usage を置けない（hasOnly の拒否テスト）
- AC-04 全画面プレビューは認証が要り、URL の `project` を他案件に変えても中身を返さない。お客様には依頼中・承認済みの版だけを描く

**状態・承認**
- AC-05 サイトマップが approved でない案件では、AI 生成と依頼がサーバーで拒否される。デザイン要件定義の入力は通る
- AC-06 A の 4 問がサーバーの記録でそろっていないと依頼が拒否され、画面は demo の理由（「デザイン要件定義の必須（A）の質問に答えると依頼できます」）を出す
- AC-07 依頼で版が +1 され、版の文書に 3 案を描く値がすべて解決済みで固定され、承認記録（submit）の `contentHash` と一致する
- AC-08 依頼中は回答の保存・AI 生成が拒否される。取り下げは理由 1〜200 字が必須で、理由は履歴（画面・CSV）とお客様に出る
- AC-09 お客様の承認は、表示した revision・contentHash が今と同じで、選んだ案が版の 3 案のどれかのときだけ送られる。違えば「内容が変わりました。最新を読み込みました」で送らない
- AC-10 案を選ばないと承認できない（demo「案を 1 つ選ぶと承認できます」）。承認の記録と要約に採用した案が残る
- AC-11 admin の代理承認は案と理由が必須で `side:'afro'`・`proxy:true`・`actorRole:'admin'`、要約に `approvedVia:'proxy'`。お客様はこれらを書けない
- AC-12 承認後は全員閲覧だけ（回答・生成・依頼が拒否）。やり直しは理由必須で、前回承認の版と案は記録に残る
- AC-13 同じ版への承認・二重送信で記録が 2 件にならない（決定的 ID）
- AC-14 アーカイブ中は全書き込みと生成が拒否され、読み取りはできる
- AC-15 依頼中・draft のときにサイトマップが再計画されると、お客様の承認と依頼が拒否される。再承認でサイトマップの版が変わったら、下書きに「サイトマップが更新されました」が出て、依頼すると新しい版から 2 画面目とナビが作られる
- AC-16 承認後にサイトマップが再計画されても、デザインの承認記録と表示は変わらず、アフロ側に「承認後にサイトマップが変わりました」が出る

**中身・再現**
- AC-17 承認済みの版の 3 案は、承認後に案件の accent・siteName・siteUrl・サイトマップを変えても、承認時と同じ文言・色・ナビ・2 画面目で描かれる（変更前後のスクリーンショット差分 0）
- AC-18 2 画面目は承認済みサイトマップの第 1 階層の中身のページ（無ければ CTA、どちらも無ければトップだけ）。demo の `choosePages` と同じ結果になる（同じ入力で単体テスト）
- AC-19 accent が不正・空のときは各案の既定の色で描かれる

**AI（OQ-N1 の既定 T）**
- AC-20 生成は callable 経由だけ。入力はサーバーが Firestore の承認済み要件定義書・承認済みサイトマップ版・保存済みの回答から読み、クライアントの本文を使わない（偽の本文・偽の版番号を送るテスト）
- AC-21 送信 payload に §5.1「送らない」の項目が含まれず、メール・電話・URL・郵便番号が置換されている（スナップショットテスト）
- AC-22 出力は文言の欄だけで、ナビ・パス・色・書体は AI の出力から取らない。欄ごとの上限で切られ、欠けた欄は規則の値で埋まる
- AC-23 AI の文言は HTML として解釈されない（`<script>alert(1)</script>`・`<img onerror>` を含む出力が文字として出て、実行されない）
- AC-24 同じ requestId・同時 2 本で AI の呼び出しは 1 回。lease 切れは次の押下で引き継ぐ。古いジョブの結果は捨てる
- AC-25 上限超過は `resource-exhausted` で AI を呼ばず、画面は理由と次に使える日を出す（上限は OQ-N2 の決定どおり）
- AC-26 `AI_DESIGN_MODE` が off／internal（allowlist 外）では生成が拒否され、規則の文言で依頼・承認できる。`on` は法務の記録が無いとデプロイが止まる
- AC-27 AI の失敗（形式・refusal・max_tokens・429/5xx・timeout）でも画面が止まらず、規則の文言のまま再試行が出る。既存の文言は消えない
- AC-28 AiBadge と「AI が」の文言は、AI の文言を使った版だけに出る（OQ-S2）

**画面・回帰**
- AC-29 live のデザイン要件定義・デザインスタジオ・ポータルのトップデザイン・全画面プレビューは demo と同じ DOM・文言・見た目（スクリーンショット差分 0。差分は役割の出し分けと、demo の部品の中に置いた live だけの要素＝AI ボタン・生成中・失敗・取り下げ・代理承認・やり直し・前提変更の注記）。demo の build は Firebase に依存しないまま
- AC-30 `designAvailable` が live の 3 か所（`LiveProjectDetailPage.tsx:98`・`LiveSitemapPage.tsx:326`・`PortalApprovalPage.tsx:185`）で true になり、制作フローのナビが 要件 → 日程 → サイトマップ → デザイン、案件詳細の「次に必要な作業」がサイトマップ承認後にデザインへ、ポータルの段 4 が依頼後に承認待ちになる
- AC-31 既存の要件定義書・スケジュール・サイトマップの Rules テストと承認の履歴が変わらず緑。kind 'design' の記録が履歴で「トップデザイン（第 N 版）」と出る（要件定義と誤表示しない）。`design` キーを持つ案件で基本情報・アーカイブ・アサインが通る
- AC-32 demo の画面と挙動（DemoStore・reducer・`designContext.ts` の規則・`previews/*`）は変わらない。live と共用する純関数を移す場合は「移すだけ・demo は再 export」でスクリーンショット差分 0

## 14. Open Questions

### NEED CONFIRMATION（ユーザー。DB・費用・法務・UX が変わる 3 件だけ）

| # | 内容 | 推奨の既定 |
|---|---|---|
| **OQ-N1** | **v1 のデザイン案の作り方**: (T) demo の 3 テンプレートのまま、AI は文言だけ（構造化 JSON・プレーンテキスト表示）／(R) テンプレート＋規則だけ（AI なし。demo と完全に同じ）／(H) AI が HTML を書く（評価中の方式。sandbox iframe・Storage・盲検の採点が先に要る） | **(T)**。demo と同じ見た目を保ち（承認済みデザインの規則）、XSS の面を作らず、Firestore だけで足り、費用はサイトマップ並み。AI が使えないときは (R) に自動で落ちる。(H) は盲検の採点（採点者 2 名）が済んでから次の版で別に判断 |
| **OQ-N2** | **モデルと費用の上限** | **Sonnet 5.5・effort low**（文言だけなら Opus は不要。評価でも機械合格）。上限はサイトマップと同じ型: 1 案件 5 回/日・20 回/月、1 人 10 回/日は**デザイン用に別枠**、全体 200 回/月・Anthropic 20 USD/月は要件定義書・サイトマップと**共用**（総額を増やさない） |
| **OQ-N3** | **外部送信の範囲とフラグ**: 新しい `AI_DESIGN_MODE` を設け、`on` は `AI_REQUIREMENTS_LEGAL_CLEARANCE.md` を「デザイン案の文言」まで広げた記録が無いとデプロイ拒否、でよいか。参考サイト（q-design-ref）の中身は取りに行かない、でよいか | **はい**。法務の結論までは internal＋許可リスト（試験案件だけ）、お客様案件は規則の文言（AI なし）で進める。参考サイトは文だけ送り、URL は置換し、中身は取得しない |

### SAFE ASSUMPTION（既定で進める。戻せる）

| # | 内容 | 既定 |
|---|---|---|
| OQ-S1 | 取り下げ・代理承認・承認後のやり直し（C-07） | 入れる。理由 1〜200 字・お客様に見える・前回承認の版は記録に残る（サイトマップのユーザー決定 2026-11-28 と同じ）。ボタンは demo の状態表示の横 |
| OQ-S2 | 「AI が」・AiBadge（C-02） | AI の文言を使った版だけ出す。規則だけの版は出さない |
| OQ-S3 | お客様の選び方 | **3 案から 1 つ選んで承認**（demo のとおり）。コメントの機能は足さない（相談の画面がある） |
| OQ-S4 | 承認前のお客様の選択（C-05） | 保存しない（画面の中だけ）。承認の記録に `variant` を入れる。再読み込みで選び直し |
| OQ-S5 | スコアの表示（C-06） | スタジオ（社内）は demo のまま。ポータルには出さない（元から出ない）。`docs/TODO.md` に「固定値」と記録 |
| OQ-S6 | 承認後の「全ページ構築へ進む」（C-08） | live では出さず「採用しました」「承認済み 日時」だけ（開発者画面と同じ扱い） |
| OQ-S7 | デザイン要件定義の入力の時期 | サイトマップ承認前でも可（demo のとおり）。依頼中・承認後は不可 |
| OQ-S8 | サイトマップが再計画されたとき（C-03） | 依頼中・下書きは前提の版の不一致で依頼・承認を止める。承認済みのデザインは残し注記だけ（やり直すかは人が決める）。サイトマップ側の Rules は変えない（デザイン側で照合） |
| OQ-S9 | AI 文言の手直し | v1 は画面で文言を直す機能を足さない（demo に無い）。直したいときは回答を直して作り直す |
| OQ-S10 | AI を使わない案件の文言 | demo の `designContextOf` と同じ規則（業種の英字見出し・CV からの CTA 等） |

### INVESTIGATION REQUIRED（実装前に調べて閉じる）

| # | 内容 | 調べ方・既定 |
|---|---|---|
| OQ-I1 | 回答の保存を Rules で検査できるか（6 問・文字数・A 判定は submit 側） | サイトマップの G1 と同じ計測。超えれば callable |
| OQ-I2 | live のヒアリング回答と要件定義書の「承認した版」に q-strength・q-target・q-cv・q-content が固定されて残っているか（承認後に回答が変わると入力がずれる） | `requirements/current` と approve の写しを確認。無ければ承認版の本文だけを入力にする |
| OQ-I3 | テンプレートの変更で承認済みの見た目が変わる問題（§6） | lead-architect: `templateVersion` を版に持つ＋テンプレート変更時は承認済み版のスクリーンショットを保存、が既定案 |
| OQ-I4 | `designContext.ts` を live と共用する形（demo の store 依存 `useDemoOptional` を外した純関数が要る） | `designContextOf` は既に純関数（`designContext.ts:159`）。`useDesignContext` と `DeviceFrame` の ctx 受け渡し（`DeviceFrame.tsx:31-32` の `ctx` props）で足りるかを確認 |
| OQ-I5 | 承認の履歴・CSV・`clientStatus` で kind 'design' の出し方 | サイトマップの L-19 の型 |

## 15. 画面要件（ui-ux-designer へ。見た目は demo のまま）— demo との一致リスト

| # | live の画面（ルート） | demo の部品 | 一致させるもの | live だけの要素（demo の部品の中・props があるときだけ） |
|---|---|---|---|---|
| P-1 | デザイン要件定義 `/ai-studio/design/requirements`・`/dev/design/requirements` | `DesignRequirementsPage`・`AnswerInput`・`SaveAnswersButton` | 戻る導線・BuildFlowNav・「④ 制作」・進み具合（必須 n/4・回答済み n/6）・A/B バッジ・6 問の順・「サイトマップはまだ承認されていません。入力は先にしておけます」・承認後の閲覧表示・「デザインスタジオへ」 | 保存の競合・保存失敗の文言、依頼中の閲覧表示 |
| P-2 | デザインスタジオ `/ai-studio/design`・`/dev/design` | `DesignStudioPage`・`PageTabs`・`VariantCard`・`DeviceFrame`・`DeviceToggle`・`FloatingDeviceSwitch`・`ScreenToggle` | 3 つの状態（サイトマップ未承認の案内／要件定義未完の案内／3 案）・ページタブ → 3 案カード → 大きいプレビュー → 拡大ダイアログ・採用待ちの帯・承認後の「採用しました」「承認済み」・開発者画面で戻る導線を出さない | AI で文言を作る・生成中・失敗、依頼中の取り下げ、承認後のやり直し、代理承認（理由入力）、前提変更の注記（X-7・X-8）。「全ページ構築へ進む」は出さない |
| P-3 | ポータル 確認・承認の「4. トップデザイン」 `/portal/approvals` | `PortalApprovalsPage` の design 区画・`StepCard`・確認ダイアログ | ページタブ → 3 案の radiogroup → 全画面表示ボタン（案・ページ名つき）→ 「案を 1 つ選ぶと承認できます」→ 確認ダイアログの文言・承認後の表示 | 版番号、「内容が変わりました」、代理の表記、調整中（前回承認版）、「サイトマップを調整中です」 |
| P-4 | 全画面プレビュー `/design-preview?project&design&screen&device` | `DesignPreviewPage` | 枠の外・案名とサイト名・画面切替・浮かせた端末切替・「見本の表示だけです。承認は元の画面で行ってください。」・不正値は既定へ | 認証・権限なしの表示。表示する版（お客様は依頼中・承認済みの版、アフロは作業中も可）。`mode=site` は対象外 |
| P-5 | 案件詳細・ダッシュボード・制作フローのナビ | `ProjectDetailPage`・`BuildFlowNavView`・`approvalSteps` | `designAvailable` を true にした demo と同じ段・番号・文言 | — |
| P-6 | 承認の履歴・CSV | 既存の履歴の部品 | kind 'design' を「トップデザイン（第 N 版）」で出す | — |

状態の一覧（P-2）: 要件定義未完／サイトマップ未承認／案あり（規則の文言）／生成中／AI 失敗／AI の文言あり／依頼中／承認済み（本人・代理）／やり直し後／アーカイブ／権限なし／競合。確認ゲート: 作り直しで AI の文言を捨てる・取り下げ・やり直し・代理承認（案と理由）・お客様の承認（demo の CONFIRM）。

## 16. 引き渡し

- **data-backend-architect**: §6・§7・OQ-I1/I2/I3（段 0 の `validProject`・`designVersions` の不変・解決済みの値の固定・テンプレートの版）
- **security-engineer**: §2・§5（送るもの／送らないもの・除去・注入・AI 出力の表示＝XSS・preview URL の他案件）・脅威モデル（サイトマップとの差分だけ）。(H) を選ぶなら sandbox・CSP・Storage の配信
- **lead-architect**: 規模 XL の判定・Unit 分割（段 0 Rules → 回答 → 版と承認 → AI の worker → 画面）・リリースの段（フラグ internal → on）・OQ-I3/I4
- **qa-engineer**: §10・§13（偽の本文・偽の版・offered 外の案・他案件の preview・2 タブ・サイトマップ再計画・承認後の案件変更・XSS 文字列）
- **product-manager**: NEED CONFIRMATION 3 件をまとめてユーザーへ・§12 の法務の持ち込み

## 17. 変更しない部分

- 要件定義書・スケジュール・サイトマップの Rules と挙動（`siteApprOk` ほかの本体・既存の変異テストのアンカー）。kind の振り分けに `'design'` を**後ろに足すだけ**。サイトマップの再計画にデザインの照合を足さない（OQ-S8）
- `aiDrafts/requirements`・`aiDrafts/sitemap` と既存 callable の契約、`AI_REQUIREMENTS_MODE`・`AI_SITEMAP_MODE` の意味、`limits.ts` の既存の値
- demo の画面・DemoStore・reducer・`designContext.ts` の規則・`previews/*`・`src/data/designs.ts`（共用するが変えない）
- `prototypes/ai-design-eval`（評価の試作。本番から参照しない）
- `main` への merge は release GO まで

## 18. Requirement Review 依頼

| Reviewer | 観点 | 判定 | 理由 |
|---|---|---|---|
| product-manager | 意図と一致しているか（NEED CONFIRMATION 3 件の既定案を含む） | **未判定（実装前に必須）** | |
| lead-architect | 実現可能か・コスト（版の固定とテンプレートの版・AI の別枠上限） | **未判定（実装前に必須）** | |

## 19. ユーザー決定（2026-11-29）

- **N1 出力の形**: 推奨どおり (T)。見た目は demo のテンプレート 3 種のまま、AI は文言の欄だけを schema 付き JSON で書く（表示はプレーンテキストのみ。HTML として解釈しない）。AI がオフ・失敗のときは demo と同じ規則の文言
- **N2 モデル・上限**: サイトマップと同じ。Sonnet 5.5・effort low。デザイン専用の枠 1 案件 1 日 5 回・月 20 回、1 人 1 日 10 回。全体の月 200 回と Anthropic 月 $20 は要件定義書・サイトマップと共用
- **N3 公開の条件**: 法務の後。`AI_DESIGN_MODE` は法務の記録に `AI-SCOPE: design` が足されるまで off / internal＋許可リスト。参考サイト（q-design-ref）の中身は取得せず、URL も AI へ送らない
- SAFE ASSUMPTION 10 件は lead-architect が受け入れ（§14）
