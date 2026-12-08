# PLAN 0.63.0 — ライブ提案の新設サイト対応（既存 URL なし）

- 状態: 計画（Plan Review 前）／ ブランチ `feat/present-new-site`（origin/main 25d15db から）
- 規模: **L**（契約・サーバー・画面・プロンプトの複数領域。DB はフィールド追加のみ・既存データ互換）。期限 2026-12-17（木）
- 出典: 2026-12-08 定例（新設サイト対応）。先方の要件定義・デザイン資料は未共有 → 届いたら差分を反映する（§9）

## 1. 目的

既存のサイトが無いお客様にも、ライブ提案（/present/live）で 3 案のデザインを見せられるようにする。
**最初に「リニューアル／新設」を選ぶ**。新設は「サイトの種類」「参考サイト（最大 3 件）」「追加情報（求人の概要・製品の特徴・会社の特徴など）」を入力して始める。
**参考元が違うだけで、ヒアリング → 3 案 → 比較 → PDF の工程は共通**（会議の決定）。デザイン生成の部品は共通のまま（ライブ＝制作と同等品質。分岐を増やさない）。

## 2. 受け入れ条件（AC）

1. ①の段で「リニューアル（今のサイトがある）」「新設（サイトがまだない）」を最初に選べる。リニューアルを選ぶと今までと同じ URL 入力（挙動は変えない）
2. 新設では サイトの種類（採用／ブランド・会社紹介／製品・サービス／店舗・施設／その他）を 1 つ選ぶ（必須）
3. 参考サイトの URL を **1〜3 件**入れられる（1 件以上必須。http(s) のみ・重複不可・各 2,048 字以内）
4. 追加情報を自由記述で入れられる（**20〜4,000 字・必須**。例示の文言: 求人の概要、製品チラシの内容、会社の特徴）
5. 開始すると参考サイトを読み込み（既存の SSRF 対策 fetchFollow を通る）、**色と書体の傾向・見出しの構成だけ**を使う。参考サイトの**文章・画像・ロゴは 3 案に使わない**（プロンプトで禁止し、画像は Before 画像の差し替え対象にしない）
6. 参考サイトの一部が読めなくても、1 件以上読めれば進める。**全部読めなければ**エラー文（「参考サイトを読み込めませんでした。URL を確認するか、別のサイトを入れてください」）で①に留まる
7. ヒアリングは同じ 10 問。新設では文言だけ変える: r2「今のページの困りごとは？」→「新しいサイトで解決したいことは？」（選択肢: 知ってもらいたい／応募・問い合わせを増やしたい／信頼を伝えたい／スマホで見やすく／その他）、d2「今の色を残しますか？」→「参考サイトの色に寄せますか？」（寄せる／新しく決める）。ID・回答の形は変えない
8. ブリーフと 3 案の生成は、追加情報を「載せる内容」、サイトの種類と参考サイトの傾向を「方向性」として使う。追加情報に無い数字・連絡先を作らない（既存のチェック `check` の knownText に追加情報を含める）
9. 比較の段: Before の代わりに「参考サイト」（ホスト名と「ページを開く」）を出し、After 3 案は今と同じ。PDF は今と同じ（After のみのブランチと競合しない形）
10. 「最近のライブ提案」で新設の run は「新設・{サイトの種類}」と表示（URLなし の表示にしない）
11. 費用: 参考サイトの取得は AI 費用なし。1 run の費用上限（¥1,000）・月の上限・時間あたりの開始回数は今のまま（参考サイト 3 件の取得も開始 1 回として数える）
12. 既存の run（kind なし）はリニューアルとして今まで通り動く（後方互換）。既存テスト全通過

## 3. 対象外（今回やらない）

- 製品チラシ等の **ファイル取り込み**（画像・PDF のアップロード → 文字起こし）は **Phase B**（§8）。Phase A は「チラシの文字を貼り付け」で代替
- 参考サイトの画像を After に使うこと（著作権。やらない）
- 制作工程（④制作）側の新設対応（ライブで合意後に別計画）
- ヒアリング設問の増減・順番の変更

## 4. 設計

### 4.1 契約（正 = src/shared/ai/presentContract.ts。functions へは `node scripts/gen-ai-shared.mjs` で写す）

```ts
export const PRESENT_SITE_TYPES = ['recruit', 'brand', 'product', 'store', 'other'] as const;
export interface PresentNewSiteInput { siteType: PresentSiteType; references: string[]; /* 1..3 */ info: string; /* 20..4000 */ }
export interface StartPresentRunInput { requestId: string; url: string | null; newSite?: PresentNewSiteInput; }
// newSite がある ⇒ url は null 必須。両方ある・newSite の形が違う ⇒ invalid
// run doc 追加（任意フィールド。無い＝renewal）
kind?: 'renewal' | 'new';
newSite?: { siteType: PresentSiteType; referenceHosts: string[]; referenceUrls: string[]; info: string; referenceOutline: string[] } | null;
```

- `presentQuestionsFor(kind)`：PRESENT_QUESTIONS を元に r2・d2 の text/options（d2 は id keep/change のまま label だけ）を差し替えた配列を返す。`validateAnswers` は kind を受けて対応する選択肢で検査する
- `PRESENT_SITE_TYPE_LABELS`、`PRESENT_NEW_SITE_LIMITS = { refsMin:1, refsMax:3, infoMin:20, infoMax:4000 }`
- エラーコード追加: `refs-unreachable`（AC6 の文言）

### 4.2 サーバー（functions/src/present/）

- **request.ts `handleStartPresentRun`**: `input.newSite` のとき
  - 参考 URL を並行に `deps.site(mode).snapshot(url, { images: false })` → 画像を取らない軽い取得（site.ts に**既定 true のオプション**を足す。既存の呼び出しは変えない）。全体を開始の待ち時間内（≤ 45 秒）に収める
  - 成功したものから: `siteStyle` = 最初に primary を持つ参考の siteStyle（無ければ最初の非 null）、`referenceOutline` = 各参考の見出し（最大 各 12・合計 30・各 60 字）
  - `outline` = `{ title: サイト種類ラベル, headings: [], nav: [], body: redactText(info) }`（Before HTML・beforeImages は保存しない＝null）
  - analyze（今のページの気づき）は**走らせない**（insights: []・insightsStatus 'ok'。画面から気づきは 12-08 に外れている）
  - `targetHost: null`、`kind: 'new'`、`newSite` を保存。ログは件数と ok 数だけ（URL・本文を出さない）
- **claude.ts / prompts.ts（brief・variant・check）**: run の `kind==='new'` のとき、プロンプトの「今のページ」の節を「新設: サイトの種類／載せる内容（追加情報）／参考サイトの傾向（見出し構成・色と書体の種類）」に置き換える。**「参考サイトの文章・画像・ロゴ・社名を使わない」**を明記。check の knownText に info を含める（outline.body 経由で既に入る）
- **task.ts runVariant**: currentSections は new では referenceOutline を「参考の構成」として渡すか空（プロンプト側で扱う）。beforeImages は null のまま（参考の画像を使わない＝AC5）
- mock.ts: new の分岐をモックにも（テスト・画面開発用）

### 4.3 画面（src/features/present/live/）

- **LiveSteps.tsx**: ①を「種別選択 → (リニューアル) UrlStep ／ (新設) NewSiteStep」に。NewSiteStep = 種類のチップ・参考 URL 3 行・追加情報（文字数カウンタ）・開始ボタン。入力検査は契約の関数を使う（画面とサーバーで同じ規則）
- ヒアリング: `presentQuestionsFor(run.kind)` で表示
- 比較: run.kind==='new' なら Before 枠に参考サイトの一覧カード（ホスト名＋OpenPageButton）
- 最近の一覧: `新設・{種類}` 表示
- presentLiveModel.ts / LivePresentPage.tsx / mockPresentPort.ts / presentApi.ts の配線（toRun で newSite を通す）

## 5. 変更しない部分（宣言）

- リニューアルの流れ（URL 取得・Before・気づき・画像差し替え）・afterHtml/afterPacks の生成・PDF（feat/present-pdf-after-only と同じ所を触らない。LiveSteps の PDF 段 L~480-491 は触らない）
- 費用の上限・台帳（cost.ts）・Rules・index（run doc に任意フィールドが増えるだけ。Rules は presentRuns をクライアントから書かせない既存のまま）
- ai/site/fetch.ts（SSRF の守り）

## 6. データ

- presentRuns に任意フィールド `kind`・`newSite` を追加。TTL（expireAt）で既存どおり消える。Migration 不要（無い＝renewal）
- 保存する追加情報は最大 4,000 字。redactText 後の値を outline.body に、原文は newSite.info に（ヒアリング画面で見返す用）→ **原文は保存せず redact 後だけ保存**に統一（個人情報を増やさない）

## 7. 検証

- unit: 契約（isStartPresentRunInput・presentQuestionsFor・validateAnswers の kind 分岐）、request（new: 参考 3 件のうち 1 件成功で進む／全失敗で refs-unreachable／url と newSite 同時は invalid／images:false が渡る）、prompts（new の節に禁止文・info が入る、renewal は不変のスナップショット）
- 既存 unit 全件・functions のテスト・tsc・build
- L1 Focused: mock モードのローカル画面で 新設 → ヒアリング → 3 案 → 比較 → PDF を通す（スクショ）。L2 Smoke: エミュレータで start(newSite) 1 回。L3: DEFERRED_TO_RELEASE_GATE
- 実 API（Claude・Stitch）での 1 run は費用が出るのでデプロイ判断と一緒にユーザー確認

## 8. Phase B（ファイル取り込み）— Phase A の後、同じブランチで

- 画像（PNG/JPEG/WebP）・PDF を最大 3 ファイル・各 4MB を callable `extractPresentInfo` へ送り、Claude が「載せる内容」の文字に起こして返す → 追加情報欄に追記（**ファイルは保存しない**）。お客様が見て直してから開始
- 費用は月の使用量に加算（1 回 数円〜十数円の見込み・要計測）。security-engineer の確認対象（受け取るバイトの検査は sniffImageMime と %PDF の先頭確認）

## 9. 未決・仮定

| 種別 | 内容 |
|---|---|
| SAFE ASSUMPTION | サイトの種類 5 択・参考 1〜3 件・追加情報 20〜4,000 字（先方の要件が来たら合わせる） |
| SAFE ASSUMPTION | 参考サイトは色・書体・構成だけ使い、文章・画像は使わない（著作権の安全側） |
| SAFE ASSUMPTION | 新設では「気づき」を出さない（画面から 12-08 に外れたため） |
| NEED CONFIRMATION（デプロイ前） | 実 API での確認 run の実施・本番反映の時期 |
| 待ち | 先方の要件定義・デザイン資料（届いたら §2 を更新） |
