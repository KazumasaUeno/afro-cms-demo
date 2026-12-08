# PLAN 0.63.0 — ライブ提案の新設サイト対応（既存 URL なし）

- 状態: 計画 **改訂 1**（Plan Review 1 回目 REJECT → 全指摘を反映。reviews/PLAN_0.63.0_review.md）
- ブランチ `feat/present-new-site`（**feat/present-pdf-after-only a930a1b の上**。PDF は After のみが先に出る前提。マージ順: pdf-after-only → new-site）
- 規模: **XL**（個人情報を含みうる自由記述を外部 AI へ送るため L から引き上げ。security-engineer の確認を実装後に必須）。期限 2026-12-17（木）
- 出典: 2026-12-08 定例。先方の要件定義・デザイン資料は未共有 → 届いたら差分を反映（§9）

## 1. 目的

既存サイトが無いお客様にもライブ提案（/present/live）で 3 案を見せる。**最初に「リニューアル／新設」を選ぶ**。
新設は「サイトの種類」「参考サイト（3 件）」「追加情報（求人の概要・製品の特徴・会社の特徴など）」で始める。
参考元が違うだけで、ヒアリング → 3 案 → 比較 → PDF は共通。デザイン生成の部品（Stitch・After 組み立て・検査）は共通のまま。

## 2. 受け入れ条件（AC）

1. ①で「リニューアル（今のサイトがある）」「新設（サイトがまだない）」を最初に選ぶ。リニューアルは今までと同じ（挙動を変えない）
2. 新設: サイトの種類（採用／ブランド・会社紹介／製品・サービス／店舗・施設／その他）を 1 つ選ぶ（必須）
3. 参考サイト URL を **3 件（全部必須。2026-12-08 ユーザー指示で 1〜3 件から変更）**（http(s) のみ・各 2,048 字以内・`new URL()` 正規化後の href で重複不可）
4. 追加情報（**trim 後 20〜4,000 コードポイント・必須**。改行可、制御文字は拒否）。入力欄の下に注意書き:「入力した内容は提案の作成のため AI（Anthropic・Google）へ送られます。個人の氏名・電話番号・メールアドレスは入れないでください」
5. 参考サイトから使うのは **色と書体の種類だけ**（siteStyle）。参考サイトの**文章・見出し・画像・ロゴ・社名は保存も AI への送信もしない**
6. 参考の一部が読めなくても 1 件以上読めれば進む（色が 1 件も取れなくても進む）。**全部読めなければ** `refs-unreachable`「参考サイトを読み込めませんでした。URL を確認するか、別のサイトを入れてください」で①に留まる。どれが読めたかを保存し、画面に「参考サイト 2/3 件を読み込みました」と出す
7. ヒアリングは同じ 10 問・同じ **質問 ID**。新設では r2 の文言と選択肢（`awareness` 知ってもらいたい／`more-actions` 応募・問い合わせを増やしたい／`trust` 信頼を伝えたい／`mobile` スマホで見やすく／`other` その他）と d2 の文言（「参考サイトの色に寄せますか？」寄せる=keep／新しく決める=change。参考の色が取れなかった run では補足「参考サイトから色を読み取れなかったため、寄せる場合は落ち着いた配色になります」）を変える。kind に合わせた設問を、検査・ブリーフ・PDF・画面のすべてで使う
8. 3 案の役割は新設用（§4.3）。案1 が参考サイトの複製にならない。追加情報に無い数字・連絡先を作らない（check の knownText に追加情報を含める）
9. 比較の段: Before の枠に「参考サイト」一覧（ホスト名＋「ページを開く」）。After は新設では **Stitch のスクリーンショット表示**（Before の画像が無いため差し替えなし。画面と PDF で同じ）
10. ヒアリング画面の左側は「新設・{種類}」と参考サイト一覧・追加情報の冒頭 120 字。気づきカードは出さない。全画面表示の見出しも同様。「最近のライブ提案」は「新設・{種類}」、PDF のファイル名は `ライブ提案_新設-{種類}_{日付}.pdf`
11. 費用: 参考取得は AI 費用なし。上限（run ¥1,000・月・時間あたり開始回数）は今のまま（参考 3 件の取得も開始 1 回）
12. 後方互換: kind の無い run はリニューアル。既存テスト全通過。**デプロイは functions を先**（古いサーバーへ newSite が届かない順）。`isStartPresentRunInput` は未知のキーを拒否する
13. ~~analyze の再試行は新設 run では `bad-state`~~ → 2026-12-08 main で analyze 廃止。retry analyze は kind によらず積まずに ok（main に合わせた）

## 3. 対象外

- ファイル取り込み（チラシの画像・PDF → 文字起こし）は **別計画 0.63.1**（Phase A は貼り付けで代替）
- 参考サイトの画像・文章の利用、制作工程（④）側の新設対応、設問の増減・順番変更
- `url: null` かつ newSite なしの開始（12-02 に画面から外した経路）はサーバーで今まで通り受け付ける（変えない）

## 4. 設計

### 4.1 契約（正 = src/shared/ai/presentContract.ts。functions へは `node scripts/gen-ai-shared.mjs`）

```ts
export const PRESENT_SITE_TYPES = ['recruit', 'brand', 'product', 'store', 'other'] as const;
export const PRESENT_SITE_TYPE_LABELS: Record<PresentSiteType, string>; // 採用／ブランド・会社紹介／製品・サービス／店舗・施設／その他
export const PRESENT_NEW_SITE_LIMITS = { refsMin: 1, refsMax: 3, infoMin: 20, infoMax: 4000, urlMax: 2048 } as const;
export interface PresentNewSiteInput { siteType: PresentSiteType; references: string[]; info: string }
export interface StartPresentRunInput { requestId: string; url: string | null; newSite?: PresentNewSiteInput } // newSite ⇒ url===null
export function validateNewSiteInput(v: unknown): { ok: true; value: PresentNewSiteInput /* 正規化済み */ } | { ok: false; reason: string } // 画面とサーバーで共用
export type PresentRunKind = 'renewal' | 'new';
export const presentRunKind = (run: { kind?: unknown } | null | undefined): PresentRunKind => (run?.kind === 'new' ? 'new' : 'renewal');
export function presentQuestionsFor(kind: PresentRunKind): PresentQuestion[]; // renewal は PRESENT_QUESTIONS そのもの（同じ参照）
export function validateAnswers(raw: unknown, kind?: PresentRunKind): ValidateAnswersResult; // 既定 renewal
// run doc（任意。無い＝renewal）
kind?: PresentRunKind;
newSite?: { siteType: PresentSiteType; info: string /* redactText 後。正はここだけ */; references: { host: string; url: string /* origin+pathname のみ */; ok: boolean }[]; styleFound: boolean } | null;
```
- エラーコード追加 `refs-unreachable`（isPresentUrlError と同じく①に留まる扱い）

### 4.2 サーバー（functions/src/present/）

- **request.ts start**: newSite のとき validateNewSiteInput → 参考を並行に `snapshot(url, { images: false })`（site.ts に既定 true のオプション。既存呼び出しは不変。images:false なら HTML ＋ CSS（≤1.5MB/件）だけ → 3 件並行で数 MB、512MiB に余裕 [INFERENCE]）
  - ok が 0 件 → refs-unreachable。siteStyle = 最初に primary を持つ参考の siteStyle（無ければ null。styleFound=false）
  - run: `kind:'new'`, `targetHost:null`, `outline:null`, `insights:[]`, `insightsStatus:'ok'`, `beforeImages:null`, `newSite`。info は `redactText` 後を保存。analyze は enqueue しない。ログは件数と ok 数だけ（URL・本文を出さない）
- **request.ts submit**: run を読んでから `validateAnswers(answers, presentRunKind(run))`（今は run を読む前に検査している L186 付近を並べ替え）。~~retry analyze は new で bad-state~~（2026-12-08 analyze 廃止で main の挙動＝積まずに ok に従う）
- **prompts.ts / claude.ts**（renewal の出力は 1 バイトも変えない。既存の sha256 / スナップショットのテストで縛る）
  - 設問ラベル（L125 付近・QUESTION_LIST L163）は `presentQuestionsFor(kind)` から
  - BRIEF（new）: 「今のページ」の節の代わりに「新設サイト: 種類／載せる内容（追加情報＝redact 済み）」。参考サイトについては「色・書体の傾向だけを使う。参考サイトの社名・文言・構成を使わない」。役割表は §4.3
  - STITCH（new）: 「Design one new web page」「data provided by the client」。**追加情報の原文は送らない**（今の方針「自由記述の原文は入れない」を維持。送るのは検査済み brief の項目だけ）。currentSections は空。色は §4.3
  - ART（new）: artSiteIsEmpty 扱い（keep-current を使わない）。PRESENT_ART_DIRECTION=false なので実害は無いが分岐は入れる
  - check: knownText に newSite.info を含める
- **task.ts**: runVariant/runBrief/runArtStage に kind を通す。beforeImages は null（差し替えなし）
- mock.ts: new の分岐（ブリーフ・3 案のモック）

### 4.3 新設の 3 案の役割（SAFE ASSUMPTION。先方の要件が来たら合わせる）

| 案 | 役割 | 色 | 書体 | 構成 |
|---|---|---|---|---|
| 案1 | 参考サイトの雰囲気に寄せる | d2=keep かつ styleFound なら参考の primary を「近い色」として（"exactly" にしない）。それ以外は brief/印象から | 参考の書体の種類（明朝/ゴシック）だけ | サイト種類の定番構成 |
| 案2 | サイト種類の王道（採用なら募集要項・働く人・応募の導線） | brief.brandColor があれば primary、無ければ印象から | 自由 | 定番構成 |
| 案3 | 印象を大胆に（与えたい印象を最大化） | 参考の色を使わない | 自由 | 自由 |

### 4.4 画面（src/features/present/live/）

- ①: 種別選択 → UrlStep（不変）／ NewSiteStep（種類チップ・URL 3 行・追加情報＋文字数＋注意書き・開始）。検査は validateNewSiteInput
- ヒアリング: `presentQuestionsFor(presentRunKind(run))`。左側パネル（L112・L140-160 付近）は AC10
- 比較: new なら Before 枠に参考サイト一覧（ok のものに「ページを開く」。http(s) を再検査・`rel="noopener noreferrer"`）
- 最近の一覧・全画面の見出し・PDF ファイル名（presentPdfDoc.ts presentPdfFileName）を kind 対応
- presentLiveModel.ts（L261・L287 の設問参照、L426 のコメント「host だけ保存」を「new は origin+pathname も保存」に更新）、presentApi.ts toRun、mockPresentPort.ts

## 5. 変更しない部分

- リニューアルの流れ（URL 取得・Before・気づき・画像差し替え・プロンプト出力）
- afterHtml / afterPacks / afterImages の組み立て、PDF のラスタ化（presentPdfRender.ts）
- cost.ts・Rules・index・ai/site/fetch.ts（SSRF の守り）・上限値

## 6. データ

- presentRuns に任意フィールド `kind`・`newSite` を追加（TTL で既存どおり消える。Migration 不要）
- 追加情報は redact 後を `newSite.info` の 1 か所だけに保存（outline には入れない）
- 参考 URL は origin+pathname（query・fragment・userinfo を落とす）

## 7. 検証

- unit（契約）: validateNewSiteInput の境界（info 19/20/4000/4001・空白だけ・制御文字、refs 0/1/3/4・大文字 host/末尾 / の重複・javascript: 拒否）、isStartPresentRunInput（url と newSite 同時・未知キー）、presentQuestionsFor（renewal は同一参照）、validateAnswers(kind)
- unit（functions）: start new（1/3 成功で進む・styleFound・全失敗で refs-unreachable・images:false が渡る・info は redact 後・analyze を enqueue しない）、submit が kind の設問で検査、retry analyze → 積まずに ok（analyze 廃止後）、prompts new に禁止文と役割表・Stitch に info 原文が入らない、renewal のプロンプトは不変
- 既存 unit・functions テスト・tsc・build（root と functions）
- L1 Focused: mock モードの画面で 新設 → ヒアリング → 3 案 → 比較 → PDF（スクショ）。L2 Smoke: エミュレータで start(newSite) 1 回。L3: DEFERRED_TO_RELEASE_GATE
- 実 API（Claude・Stitch）での 1 run と本番反映はユーザー確認

## 8. 法規制の候補（結論は出さない。LEGAL REVIEW REQUIRED）

参考サイトの見た目への寄せ方（著作権・不正競争防止法）、追加情報の外部 AI 送信（個人情報保護法の委託・越境）、採用ページの求人表示（職業安定法の的確表示。給与等を作らない規則は prompts.ts に既存）、製品ページの表示（景品表示法）

## 9. 未決・仮定

| 種別 | 内容 |
|---|---|
| SAFE ASSUMPTION | 種類 5 択・参考 3 件（ユーザー指示）・追加情報 20〜4,000 字・新設の役割表（§4.3） |
| SAFE ASSUMPTION | 新設の After は Stitch のスクリーンショット（画像差し替えなし） |
| SAFE ASSUMPTION | 注意書きで外部 AI 送信を告知（12-08 会議で追加情報を AI に取り込む方針は合意済み） |
| NEED CONFIRMATION（デプロイ前） | 実 API での確認 run・本番反映の時期 |
| 待ち | 先方の要件定義・デザイン資料 |

## 10. 実装で計画から変えたこと（2026-12-08 lead-architect）

- AC7: **r1 の文言も新設で変える**（「このページで一番増やしたい行動は？」→「新しいサイトで一番増やしたい行動は？」。選択肢・ID は同じ）。新設に「このページ」は無いため
- §5 の例外: 段の名前「URL」→「サイトの入力」、削除の説明「今のページ」→「読み込んだページ」は**リニューアルでも変わる**（表示の文言だけ）
- 新設・d2=寄せる で参考の色が取れなかったときは落ち着いた配色（画面の補足 PRESENT_D2_NO_STYLE_NOTE と一致させた）。brandColor の指定があればそれ
- 新設の mustKeep は 12 件・Stitch では各 60 字（Re-review 条件 1。内容が薄くならないように）
- 追加情報の検査は回答の CONTROL に加えてゼロ幅・行区切り・BOM を拒否、参考 URL は認証情報・ポート指定を拒否（SEC L-1・L-3）
- 注意書きに「社外秘の情報」を追加（SEC M-1）。法務の論点は docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md §1.1（未判断）
- レビュー: code Approve with comments（Minor 1〜4 は上で対応）／ security APPROVED WITH CONDITIONS（C-1 法務 §1.1 起票済み・判断待ち、C-2 エミュレータのテスト）
