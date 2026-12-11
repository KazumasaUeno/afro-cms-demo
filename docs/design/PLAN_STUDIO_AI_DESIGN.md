# 計画（たたき台）: デザインスタジオで、ページごとに AI（Stitch）で 3 案を作る

- **Status: DRAFT（NC 回答済み 2026-12-11。RA・データ設計・脅威分析・Plan Review の前）**。実装・課金・デプロイはまだ何もしない
- 作成: 2026-12-11 / lead-architect。依頼: ユーザー「本番のアイグラン求人サイトで、ページごとに 3 つのデザイン案を AI で作って」→「ライブ提案からではない」→ 案 1（スタジオに AI 生成を入れる）
- 規模: **XL**（外部 AI へ実案件のデータを送る・新しい保存先・お客様の承認に乗る）
- 関連: [[afro-cms-live-production-parity]]（12-06: ライブ提案と制作は同品質・部品共通）、`docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md`、`docs/design/LIVE_DESIGN_AI.md`

## 1. 今の作り [FACT]

| 項目 | 事実 | 出所 |
|---|---|---|
| スタジオの 3 案 | 固定の React テンプレ（minimal/creative/premium）に文言を流し込む。AI は文言だけ・本番は off | `src/features/design/previews/*`、`functions/src/ai/flags.ts:30-31` |
| ページ | トップ＋1 ページの 2 画面だけ（`choosePages`） | `src/shared/ai/designRules.ts:96-103` |
| 版 | `designVersions/r{N}` は不変・text だけの許可リスト。HTML は入らない | `src/shared/ai/designVersion.ts:20-30,89-97` |
| Stitch | ライブ提案だけ。1 URL＝1 ページ×3 案。HTML は sanitize（script 全除去）→ sandbox iframe の srcDoc | `functions/src/present/{stitch,task,sanitize,afterHtml}.ts`、`src/features/present/live/LiveFrame.tsx:29-52` |
| 再利用できる部品 | `stitch.ts` の generator（ports 経由）・`prompts.ts`（単ページ前提の文言）・`sanitize.ts`・`afterHtml.ts`・`presentPalette.ts` | 調査報告 |
| 費用の上限 | ライブ提案: 1 回 ¥1,000・月 ¥10,000・Stitch 月 300 回 | `src/shared/ai/presentContract.ts:15-23` |
| 法務 | `AI-SCOPE: present` だけ。デザイン（`design`）は未判断 | `docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md` §2 |
| 他の作業 | メモ（0.64.0 本番）とピン（feat/design-pins 未マージ）が案 id（minimal/creative/premium）と画面番号に依存 | `functions/src/design/memo.ts:19`、`src/shared/ai/designPins.ts` |

## 2. 作るもの（案）

1. スタジオで「AI でこのページの 3 案を作る」（ページを選んで 1 回＝Stitch 3 回）。入力はヒアリング・要件定義書・承認済みサイトマップの当該ページ・デザイン要件定義の回答。**今のサイトの URL があれば、そのページの本文（伏せたもの）も**
2. 案の id は今の **minimal / creative / premium のまま**（メモ・ピン・承認の仕組みを壊さない）。3 案それぞれの方向（色・書体・雰囲気）を**ページをまたいで固定**し、どのページでも「A は A の見た目」にする（2 ページ目以降は 1 ページ目の色・書体を Stitch に渡す）
3. 表示はライブ提案と同じ sandbox iframe（script なし・CSP）。AI 案が無いページは今のテンプレを出す（後退させない）
4. 保存: 新しい下書き `projects/{pid}/designAi/{pageKey}`（3 案の HTML・各 ≤300KB・作った日時・費用）。お客様へ依頼する時に版へ写す（版の不変性を保つ）
5. 費用: ライブ提案の部品（呼ぶ前に予約）を共通化し、**1 ページ ¥1,000・案件ごとの月上限**で止める

## 3. 段階（12-15 デモとの兼ね合い）

| 段階 | 中身 | お客様に見えるか | 12-15 |
|---|---|---|---|
| **段階 1** | スタジオ（管理者・担当開発者）でページごとに AI 3 案を作って見る。許可リストの案件だけ（アイグラン） | 見えない | **間に合わせる目標**（4 営業日。レビュー・本番反映まで含めると厳しい。見込みは計画レビュー後に出す） |
| 段階 2 | 依頼の版に AI 案を入れ、お客様ポータルで比べて選ぶ・承認・メモ・ピン | 見える | 12-15 には入れない |

## 4. ユーザーの判断が要るもの（NEED CONFIRMATION）

- **NC-1 法務**: 案件のデータ（ヒアリング・要件定義書・サイトマップ・デザイン要件定義・今のサイトの本文）を **Stitch と Anthropic** へ送ってよいか。`AI-SCOPE: present` の範囲外（実在のお客様の案件データ）。Stitch 側のプロジェクトは消せない点も同じ
- **NC-2 ページの範囲**: 段階 1 で作れるページ（推奨: サイトマップの全ページから**ボタンで 1 ページずつ**。自動で全ページは作らない）
- **NC-3 費用の上限**: 1 ページ ¥1,000・案件ごと月 ¥5,000（推奨）。ライブ提案の月 ¥10,000 と別枠にするか共有か（推奨: 別枠）
- **NC-4 段階 1 で 12-15 を目標にするか**（推奨: する。間に合わなければ 12-15 は今のテンプレ＋ライブ提案の AI 案で見せる）
- **NC-5 送らない情報**: 今のサイトの URL がある案件では、そのページの本文を読みに行ってよいか（推奨: 求人ページのように URL があるページだけ読む）

### 4.1 ユーザーの回答（2026-12-11）[DECISION ユーザー]

- NC-1: **送ってよい**（案件のデータを Stitch・Anthropic へ。法務の記録に `AI-SCOPE: design-studio`（名前は設計で決める）の行を足す）
- NC-2: **A**: サイトマップの各ページに「デザインを作る」の印を足す（編集画面でオン・オフ。既定: home/section/new/cta はオン、page はオフ）。スタジオは印の付いたページだけ AI 生成を出す。ユーザーは「サイトマップで事前に決められる仕様のはず」と認識（文書は未発見 [UNKNOWN]）
- NC-3: 1 ページ ¥1,000・案件ごと月 ¥5,000・ライブ提案と別枠 → OK
- NC-4: 段階 1 を 12-15 デモの目標 → OK
- NC-5: 今のサイトに URL があるページは本文を読んで使う → OK

## 5. 変更しない部分

- お客様ポータル・承認（transitionDesign）・版の形（段階 1 では触らない）
- ライブ提案の挙動・費用の上限（部品の共通化はするが、挙動とテストは同じ）
- メモ・ピンの案 id と鍵

## 6. 次の工程

NC 回答 → requirements-architect（例外: 失敗・途中で止まる・サイトマップ改訂後の古い案）→ data-backend-architect（保存・費用・削除）＋ security-engineer（送信・sanitize・Rules）→ planning-implementation（Plan Review）→ 実装 → QA・CR・security・別系統レビュー → 本番反映（ユーザー GO）

### 4.2 ユーザーの回答（2026-12-11 2 回目）[DECISION ユーザー]

- 印の置き場所: **A1**（サイトマップの編集画面で付けるが、保存はお客様の承認の外のスタッフ用の文書。再承認なし。REQ §5.2）
- 案件ごとの月の上限: **設けない**（1 ページ ¥1,000 の 1 回の上限は維持）
- Stitch のスタジオ内の回数枠: **設けない**（アカウント全体の月 300 回はライブ提案と共有のまま。取り合いの監視は運用で）
- AI 案の保存期間: **お客様の退会（案件の削除）まで保持してよい**（時間での削除はしない。案件の削除で一緒に消す経路が要る＝IMPACT §7）
- 段階 1 で生成できるのは **管理者だけ**（lead-architect。`generationAllowed('internal')` と同じ。担当開発者は閲覧）
