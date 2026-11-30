# REQ-LIVE-SCHED-02: スケジュールの自動下書き（AI またはルール）— 詳細要件

| Version / Status | リスク | 関連 | 最終更新 |
|---|---|---|---|
| 0.1 / DRAFT（Requirement Review 前・NC 未回答） | 案 B（ルール）: **M〜L**（Rules・Functions・外部送信なし）／ 案 A（AI）: **XL**（お客様データの外部 AI 送信・継続費用・法務の関門） | 既存の正: [`LIVE_SCHEDULE_WBS.md`](LIVE_SCHEDULE_WBS.md)（REQ-LIVE-SCHED-01・AC-01〜14）・[`LIVE_SCHEDULE_PLAN.md`](LIVE_SCHEDULE_PLAN.md)（L-1〜23）・[`LIVE_SCHEDULE_WBS_DATA.md`](LIVE_SCHEDULE_WBS_DATA.md) ／ 流用する AI の型: [`LIVE_SITEMAP_AI.md`](LIVE_SITEMAP_AI.md)・[`LIVE_SITEMAP_IMPL_PLAN.md`](LIVE_SITEMAP_IMPL_PLAN.md) | 2026-11-30 |

> 要件のみ。コード・Rules・Functions は変えていない。実現手段は lead-architect / data-backend-architect / ai-engineer が決める。本書の「推奨」は要件側の候補。
> 確認した実物: worktree `wt-ai-gates`（main ab907a8・0.54.0）。ラベル: [FACT]=file:line で確認 ／ [INFERENCE] ／ [UNKNOWN] ／ [DECISION]=決定者つき ／ [TARGET]・[ASSUMPTION]=根拠の無い数値。

---

## 0. ユーザーの指示（2026-11-30。原文）と、ここから読み取ったこと

| # | 原文 | 要件への読み替え |
|---|---|---|
| U-1 | 「スケジュールも大体はAIが作って編集は手動でやる方向で」 | **予定日（と WBS）の初期値を機械が用意し、担当開発者・管理者がそれを直して保存する**。保存後の流れ（承認の依頼 → お客様の承認 ／ 管理者の代理承認）は**変えない** |
| U-2 | （サイトマップ）「URLから自動でAIが作る方向がいい」 | サイトマップ AI は実装済み・関門つき（`LIVE_SITEMAP_AI.md` §7）。スケジュールにも同じ型が使えるかを §10 で比べる |
| 前提 | 継続費用は最小に（ユーザーの既定方針） | 「AI でなくても同じ結果になる部分」は AI に作らせない（サイトマップ AI の P-4「事実はルールで」と同じ考え方） |

### 0.1 最初の確認: WBS はすでにルールで決定的に作られている [FACT]

- `src/data/schedule.ts:104-127` `defaultWbs`: **3 つの予定日（制作の完了予定・納品予定日・公開予定日）と開始日だけ**から 6 行を計算する（サイトマップ 約15%／デザイン 約25%／構築 残り／制作の完了の承認 3 日／品質チェック〜納品予定日／公開＝納品の翌日〜公開予定日）。乱数・外部入力なし
- `src/data/schedule.ts:133-140` `wbsOf`: 保存済みの行があればそれ、無ければ上の初期値。live も同じ関数を使う（`src/features/schedule/liveScheduleUi.ts:22-25`）
- 開始日は「要件定義書の承認の翌日」（`src/features/schedule/wbsProgress.ts:30-33` `wbsStartOf`）
- 予定日の入力ダイアログは**空欄から始まる**（`src/features/schedule/ScheduleView.tsx:45` `draftOf` は保存値だけを使う。案件の `launchDate` も入れない）
- 予定日そのものの機械的な初期値は demo の種データ用にだけある（`src/data/schedule.ts:44-53` `seedSchedule`: 公開予定日＝launchDate → 無ければ承認の 120 日後、納品＝7 日前、制作の完了＝30 日前）。live では使っていない [FACT: Grep `seedSchedule` は src/live・src/features/schedule に 0 件]

**結論**: 「WBS を作る」部分は既に自動。今の手作業は**予定日 3 つを決めて打つこと**だけ。したがって自動化の対象は「予定日 3 つ（＋必要なら WBS の配分）の初期値」であり、AI が要るのは**自由記述の解釈**（公開希望時期「決算前」「来年の春」、機能の重さ）に限られる。

---

## 1. Goal

担当開発者・管理者がスケジュール画面を開いたとき、**入力済みの案（予定日 3 つ＋それから導く WBS）**が出ていて、直すだけで保存・承認の依頼に進める。
出口: 要件定義書の承認からスケジュールの承認依頼までの手間を「日付を考えて 3 つ打つ」から「案を確認して必要な所だけ直す」にする。案の根拠（どの値から作ったか）が開発者に見える。

非 Goal: 日程の確定を機械に任せること（保存・依頼は必ず人）／ お客様に案を見せること ／ 構築タスクの自動作成。

## 2. Actors と Permission Matrix

役割の定義は REQ-LIVE-SCHED-01 §2.1 と同じ（管理者は全案件で開発者の全操作＋代理承認。`afro-cms-admin-full-dev-rights` 方針）。

| 操作 | 管理者 | 担当の開発者 | 担当外の開発者 | お客様 | 制御する場所 |
|---|---|---|---|---|---|
| 案を作る（案 B: 画面で計算 ／ 案 A: AI 生成を依頼） | 可（担当外の案件も） | 可 | 不可（案件が見えない） | 不可 | 案 B: 画面＋**既存の保存 Rules が正**（案は保存しない限りどこにも残らない）／ 案 A: callable の `resolveCaller`・`assertCanGenerate`（`LIVE_SITEMAP_AI.md` §9 と同じ）＋ `aiDrafts` の Rules |
| 案を見る | 可 | 可 | 不可 | **不可**（案 A の `aiDrafts` はお客様に読めない。既存 `aiDrafts` は `if false`＝`LIVE_SCHEDULE_PLAN.md` §4） | Rules |
| 案を入力欄へ反映・編集・保存 | 可 | 可 | 不可 | 不可 | **既存の保存の Rules のまま**（REQ-LIVE-SCHED-01 §4.2。変えない） |
| 承認の依頼・取り下げ・再計画・代理承認・お客様の承認 | 既存どおり | 既存どおり | — | 既存どおり | 既存（変えない） |

- 「ボタンが無いから安全」ではない: 案 B は案そのものに権限上の意味が無い（入力欄へ入れる値の候補にすぎず、保存は既存 Rules を通る）。案 A は生成の呼び出し自体に費用がかかるため**サーバー側で認可と上限**をかける
- アーカイブ中の案件: 案を作る入口を出さない（既存の「見るだけ」表示）。案 A の callable も拒否

## 3. Trigger / Preconditions / Postconditions

| 項目 | 内容 |
|---|---|
| Trigger | 案 B: スケジュール未作成の案件で「予定日を入れる」ダイアログを開いたとき自動で案を入れる ＋ ダイアログ内の「案を作り直す」 ／ 案 A: 「AI で案を作る」ボタン（費用があるため自動では呼ばない） |
| Preconditions | 要件定義書 `approved`（既存ゲート `LIVE_SCHEDULE_WBS.md` §3）・アーカイブでない・書き手が §2 で可。**状態が `requested`（承認依頼中）なら案を作らない**（予定日を変えられないため。§5） |
| 成立しない場合 | 承認前・アーカイブ: 既存の空表示／見るだけ。依頼中: 入口を出さない（既存の `SCHEDULE_BLOCKED_TEXT` と矛盾しない） |
| Postconditions | 案を作っただけでは**何も保存されない**（案 B）／ `aiDrafts` の案だけが残る（案 A）。保存したときだけ、既存の `internal.draft`（＋WBS を作り直すなら `current.wbs`）が変わる |

## 4. 入力（どのデータを使うか・何を外へ送るか）

### 4.1 使う値（両案共通の材料）

| 材料 | 出所 | 使い方 | 値の出所の種類 |
|---|---|---|---|
| 要件定義書の承認日 | `requirements.approvedAt`（サーバー時刻） | 開始日（既存 `wbsStartOf` と同じ＝承認の翌日） | サーバー記録 |
| 今日 | 端末の日付（既存 `todayYmd` と同じ） | 開始日が過去なら計算の起点を今日へ寄せる（§6.2） | クライアント（表示用の計算だけ。権限判定に使わない） |
| 案件の公開予定日 `projects.launchDate` | 案件作成時にアフロ側が入力（`LiveNewProjectPage.tsx:109`「公開予定日（任意）」） | 公開予定日の第 1 候補 | 入力値（アフロ側） |
| 公開希望時期 `q-schedule` | 要件定義の回答（`src/data/requirements.ts:51`・自由記述・お客様が回答） | 公開予定日の第 2 候補（解釈できたときだけ）。原文を案の根拠として表示 | 入力値（お客様） |
| 掲載したいコンテンツ `q-content`・必要な機能 `q-feature` | 同 `:45`・`:46`（自由記述） | 規模の目安（案 B: 区切りの数・既知の語。案 A: AI が読む） | 入力値 |
| （あれば）サイトマップのページ数 | サイトマップの保存値 | 規模の目安。**通常はスケジュールの後の工程なので無い**（C-06） | 入力値 |

使わない: お客様・担当者の氏名・メール、社内メモ、担当名、承認記録の actor 情報、相談、構築タスク、現行サイト本文。

### 4.2 外部へ送るもの

| 案 | 外部送信 |
|---|---|
| **案 B（ルール）** | **なし**（画面内の計算。Functions も呼ばない） |
| 案 A（AI） | Anthropic API へ: 承認済み要件定義書のうち目的・コンテンツ・機能・公開時期に当たる部分（`LIVE_SITEMAP_AI.md` §1.1 と同じ選び方・`redactText` を通す・合計 8,000 字 [TARGET]）、回答 q-schedule・q-content・q-feature・q-ops（各 1,000 字）、開始日・今日・launchDate（日付だけ）。**送らない**: §4.1 の「使わない」すべて・siteName・ホスト名。送信 payload のスナップショットテストで固定（サイトマップ AC-19 と同じ型） |

## 5. 出力（案の形）

両案とも同じ形を返す（画面は案の作り方を気にしない）:

```
ScheduleProposal {
  buildDue: 'YYYY-MM-DD'            // 制作の完了予定
  deliveryDate: 'YYYY-MM-DD'        // 納品予定日
  releaseDate: 'YYYY-MM-DD'         // 公開予定日
  wbs?: 6 行 { id, start, end }     // 省略時は既存 defaultWbs で導く（推奨: 第 1 段は省略）
  basis: {                          // 根拠（開発者にだけ表示）
    releaseFrom: 'launchDate' | 'q-schedule' | 'standard'   // 公開予定日をどこから決めたか
    scheduleText?: string           // q-schedule の原文（表示用。最大 100 字で切る）
    sizeHint?: 'small' | 'standard' | 'large'
  }
  warnings: string[]                // 例: 「公開希望時期まで標準より N 日短い」「案件の公開予定日と希望時期が違います」
  origin: 'rule' | 'ai'
}
```

- 出力は**必ず既存の検査を通す**: `validateSchedule`（`src/data/schedule.ts:16-30`）・`validateWbs`（`:145-158`）。通らない案は捨て、案 B なら空欄（従来どおり）、案 A なら `lastError.code = 'schema'`
- 案 A の AI 出力は DB の正（`schedule/internal`・`current`）へ**直接書かない**。開発者が反映 → 保存したときだけ既存の保存経路で書く（サイトマップ AI §3.2 と同じ原則）
- `origin`・`basis` は**保存しない**（推奨。Rules の `hasOnly` を変えずに済む。§12 C-07）

## 6. 案の作り方

### 6.1 案 B（ルール）の規則（数値はすべて [TARGET]。NC-2 で置き換える）

1. 開始日 S = max(要件定義書の承認の翌日, 今日)
2. 公開予定日 R:
   - `launchDate` があり S より後 → それ（`releaseFrom:'launchDate'`）
   - 無ければ `q-schedule` を解釈（下表）して S より後なら → それ（`'q-schedule'`）
   - どちらも無い・解釈できない → S + 標準期間 **120 日**（既存 `seedSchedule` の値。`'standard'`）
   - `launchDate` と `q-schedule` の両方があり 15 日以上違う → launchDate を使い、warnings に「お客様の公開希望時期（原文）と違います」
3. 納品予定日 D = R − **7 日**、制作の完了予定 B = R − **30 日**（既存 `seedSchedule` と同じ）。B < S や D < S になる短納期は、S〜R を同じ比率で縮め、warnings に「標準（120 日）より N 日短い期間です」
4. 規模の補正（任意・第 2 段でもよい）: `q-feature` に「予約・EC・決済・会員・多言語・ブログ／お知らせの更新」等の既知語があれば 1 語ごとに標準期間 +10 日 [TARGET]、`q-content` の区切り数（、・,／改行）が 10 を超えれば +15 日 [TARGET]。**公開予定日が launchDate／q-schedule から決まっているときは日付を動かさず warnings だけ出す**
5. WBS: 既存 `defaultWbs(B, D, R, S)` をそのまま使う（新しい配分を作らない）

**q-schedule の解釈（決定的。外れたら「解釈できない」として標準期間へ）**

| 表現 | 解釈 |
|---|---|
| `2027年3月31日`・`2027/3/31`・`2027-03-31` | その日 |
| `2027年3月末`・`3月中`・`3月下旬` | その月の末日（下旬は末日、中旬は 20 日、上旬は 10 日） |
| `2027年3月`・`2027年3月頃` | その月の末日 |
| 年の無い `3月末` 等 | 今日より後で最も近いその月 |
| `年度末` | 次の 3 月 31 日 |
| `春`・`夏`・`決算前`・`なるべく早く`・`未定`・空欄・その他 | **解釈しない**（原文だけ根拠に表示） |
| 複数の日付（「3月か4月」） | 最も遅い日付 ＋ warnings「希望時期に複数の候補があります」 |

### 6.2 案 A（AI）の追加部分（`LIVE_SITEMAP_AI.md` の型をそのまま使い、違う所だけ）

- 流れ: callable `requestScheduleDraft` → Cloud Tasks worker → `projects/{pid}/aiDrafts/schedule` → 画面で反映（サイトマップと同じ。`LIVE_SITEMAP_IMPL_PLAN.md`）
- AI に任せるのは **q-schedule・q-content・q-feature の自由記述の解釈と、予定日 3 つの案・根拠の文（200 字以内）だけ**。開始日・日付の順序・WBS の行の計算・検査は**ルール**（サイトマップ AI §0.1 の境界と同じ）
- モデル・パラメータはサイトマップ AI と同じ（Sonnet 5.5・effort low・`fallbacks` なし・自動再試行なし）。`max_tokens` は新定数 `AI_MAX_TOKENS.schedule` 2,000 [TARGET]
- フラグ `AI_SCHEDULE_MODE`（off/internal/on。未設定は off）・`AI_SCHEDULE_PROJECT_ALLOWLIST`・画面の表示フラグ `VITE_FEATURE_AI_SCHEDULE`。`on` のデプロイ関門は `checkAiLegalClearance` に `AI-SCOPE: schedule` を足す（サイトマップ §7 と同じ方式）
- 上限: 案件・利用者の枠は**別枠**（scope `'schedule'`）、全体 200 回/月と Anthropic 月 20 USD は**共用**（サイトマップ P-2 と同じ考え方。値は NC-3）
- AI が使えないとき（off・許可リスト外・上限・失敗）は**案 B の案に落とす**（推奨。§8）

## 7. 編集の流れ（案 → 手で直す → 承認。承認の流れは不変）

```
要件定義書 承認
  → スケジュール画面「予定日を入れる」
  → ダイアログが案で埋まって開く（案 B）／「AI で案を作る」→ 生成中 → 案が届いたら反映（案 A）
     ・各欄の下に根拠（「案件の公開予定日から」「お客様の希望『2027年3月末』から」「標準 120 日」）と warnings
  → 開発者・管理者が直す（既存の検査・既存の文言）
  → 保存（既存の save。ここで初めて internal.draft に書く）→ WBS は既存どおり自動で作られる（バーのドラッグで直す）
  → 承認を依頼 → お客様の承認 ／ 管理者の代理承認（すべて既存のまま）
```

- 案は**入力欄の初期値**であって保存値ではない。「キャンセル」で閉じれば何も残らない（案 B）
- 画面の新しい要素は最小にする: ①入力欄の helperText に根拠（既存の部品の中）②ダイアログ内の「案を作り直す」テキストボタン ③（案 A のみ）「AI で案を作る」ボタンと生成中・失敗の表示。**demo と同じ画面**の方針（U-4・L-13）に合わせ、demo にも同じ要素を入れるかは designer（C-02）

## 8. 状態と遷移（作り直し・編集の破棄を含む）

### 8.1 スケジュールの状態ごとの可否

| スケジュールの状態 | 案を作る | 案を反映した後の保存 | 備考 |
|---|---|---|---|
| 文書なし（未作成） | 可（案 B は自動で入る） | 既存の init | — |
| `draft` | 可（「案を作り直す」） | 既存の save | 入力欄に手で直した値があれば確認（§8.2） |
| `requested` | **不可**（入口を出さない） | — | 予定日を変えられない（既存 §4.2）。先に取り下げる |
| `approved` | 可 | **既存の再計画（reopen・理由必須）** | 案を反映して予定日が変われば `scheduleSaveKind` が `'reopen'` を返す（`liveScheduleUi.ts:114-119`）。予定日が同じなら何もしない |
| アーカイブ | 不可 | 不可 | 既存（NC-5） |

### 8.2 作り直しと手で直した値の扱い

| 状況 | 期待 |
|---|---|
| ダイアログで手で直した後に「案を作り直す」 | 確認「入力中の日付を案で置き換えます」→ はいで置き換え、いいえで何もしない（既存の確認の部品） |
| 保存済みの予定日がある状態でダイアログを開く | **保存値を出す**（案で上書きしない）。案は「案を作り直す」を押したときだけ |
| 案を反映して予定日を変え、**WBS が保存済み**（バーを手で動かした） | 既存仕様では予定日を変えても保存済み WBS は残る（`LIVE_SCHEDULE_WBS.md` §7.2・demo `reducer.ts:518-519`）。推奨: 保存時に「作業ごとの予定（WBS）も新しい予定日に合わせて作り直しますか」→ はい: `current.wbs` の日付を `defaultWbs` の値に置き換える（完了印・担当は残す）／ いいえ: 従来どおり残す（C-03） |
| 案 A: 生成中にダイアログを閉じた | 生成は続く。次に開いたとき案があれば「AI の案があります（日時）。反映する」を出す。自動では入れない |
| 案 A: 生成後に要件定義書・launchDate が変わった | 案の `inputHash` が今の入力と違えば「古い案です」と表示（反映は可）。サイトマップ AI と同じ扱い |
| 案 A: 同じ案件で 2 人が同時に生成 | 1 本だけ走る（既存の lease・requestId）。後の人は「生成中です」 |
| 案 A: `aiDrafts/schedule` の案を破棄 | 「案を消す」で aiDrafts の案だけ消える（保存済みスケジュールは不変）。上限は戻さない |

## 9. 失敗・上限・オフ時の挙動

| 状況 | 案 B | 案 A |
|---|---|---|
| 材料が足りない（launchDate も q-schedule も無い） | 標準期間で案を作り、根拠「標準 120 日」 | 同じ（AI に送る前にルールで決まる部分は決める） |
| 案が検査に通らない（あり得ないが） | 空欄で開く（従来どおり）。エラーは出さない | `lastError.code='schema'`→「AI の案を作れませんでした。ルールの案を入れました」＋案 B |
| AI オフ・許可リスト外 | — | ボタンを出さない（表示フラグ）。呼ばれたら `failed-precondition: ai-disabled` → 案 B |
| 上限（案件/日・利用者/日・全体/月・月 20 USD） | — | 「今月（今日）の AI の上限に達しました」＋案 B。手入力は常に可 |
| refusal・timeout・429・5xx | — | 自動再試行しない。種類別の文言＋案 B。呼んだ後の失敗は上限を戻さない（既存 `task.ts` の流れ） |
| オフライン | 案は作れる（計算だけ）。保存は既存どおり失敗表示 | 生成を呼べない →「通信できません」＋案 B |

**AI が無くても業務は止まらない**（案・手入力・保存・承認はすべて AI フラグに依存しない）。

## 10. 案の比較（AI vs ルール）と費用

| | **案 B: ルールの案（推奨・第 1 段）** | 案 A: AI の案 | 案 C: B ＋ 解釈できなかったときだけ AI |
|---|---|---|---|
| 何ができる | launchDate／希望時期（定型の書き方）／標準期間から予定日 3 つ。WBS は既存の自動計算 | 「決算前」「来年の春」「ECあり・30ページ」のような自由記述も読んで日数を調整し、根拠の文を書く | B で `releaseFrom:'standard'` になった案件だけ AI に読ませる |
| 精度の根拠 | 会社の標準日数（NC-2）をそのまま使う。**結果が毎回同じで説明できる** | AI は会社の実績（何日かかるか）を知らない。もっともらしい日数を出すが、根拠は要件の文だけ [INFERENCE] | B と同じ＋一部だけ AI |
| 外部送信 | なし | お客様の回答・要件定義書を Anthropic へ | 一部の案件だけ |
| 法務の関門 | 不要 | `AI-SCOPE: schedule` の法務記録まで `on` にできない（サイトマップ P-3 と同じ。LEGAL REVIEW REQUIRED） | 同左 |
| 継続費用 | **0 円**（Functions・Firestore の追加なし） | 1 回 見込み 約 4〜5 円（入力 6,000・出力 1,500 トークン: $0.012＋$0.015＝$0.027）／最悪 約 10 円（12,000・4,000: $0.064）。月 20 案件 × 2 回 ≒ **約 200〜400 円**＋Cloud Tasks・Functions の呼び出し（微小）。単価は `functions/src/ai/pricing.json`（Sonnet 5.5 入力 $2・出力 $10／100 万トークン）、1 USD＝160 円 [ASSUMPTION。サイトマップ AI §5 と同じ] [INFERENCE・未計測] | A より少ない（B で決まらない案件だけ） |
| 共用枠への影響 | なし | 全体 200 回/月・月 20 USD を要件定義書・サイトマップの AI と取り合う | 小 |
| 作る量 | 純関数 1 つ（`proposeSchedule`）＋単体テスト＋ダイアログの初期値と根拠表示。**Rules・Functions・データ構造は変えない** | callable・worker・プロンプト・Schema・評価（架空案件 ×数十回 ≒ $3 [TARGET]）・フラグ・関門・Rules（aiDrafts/schedule）・観測。サイトマップ AI と同規模（XL） | A とほぼ同じ |
| リスク | 規則が会社の実態と合わない（→ NC-2 の標準日数で直す） | 作り話の期間・外部送信・費用・上限で止まる | A と同じ |

**推奨: 案 B を先に入れる**（継続費用 0・外部送信なし・既存の保存と承認を一切変えない）。WBS は既に自動なので、AI を入れて増える価値は「定型でない希望時期・機能の重さの読み取り」に限られる。公開後に「案のまま保存された割合」「開発者が直した日数」を担当者へ聞き（記録は持たない。§11）、直しが多い場合だけ案 C を検討する。

> ユーザーの言葉は「AI が作って」。案 B は AI（LLM）を使わない自動作成なので、**これで指示に合うかを NC-1 で確認する**（勝手に読み替えない）。

## 11. データ要件（data-backend-architect への入力）

| Entity | Field | 案 | 分類 | Retention | Delete Behavior | 値の出所 |
|---|---|---|---|---|---|---|
| （案 B）案 | — | 保存しない（画面のメモリだけ） | — | — | — | 計算結果 |
| `schedule/internal.draft` 等 | 既存 | 変更なし | 既存 | 既存（Retain） | 既存 | 入力値（案を反映しても「入力値」） |
| `schedule/current.wbs` | 既存 | §8.2 の WBS 作り直しで既存の saveWbs 経路を使うだけ | 既存 | 既存 | 既存 | 入力値 |
| （案 A のみ）`projects/{pid}/aiDrafts/schedule` | `generated`（§5 の形）・`inputHash`・`status`・`lastError`・`quota`・`origin{promptVersion,model}` | 新規（サイトマップ AI の `aiDrafts/sitemap` と同じ形） | CONFIDENTIAL（社内） | 案件と同じ [ASSUMPTION]／生出力の期限削除は既存方針（`docs/TODO.md` の生出力の項）に従う | 開発者の「案を消す」で Hard（案だけ） | 外部 AI の応答（**検査後**） |

- `origin`・`basis` を保存しない理由: 保存すると `internal` の `hasOnly` と G1（Rules の式の上限計測。`LIVE_SCHEDULE_WBS_DATA.md` §12.1）をやり直すことになる。「案から作ったか」は権限・承認の判断に使わない値で、必要性が言えない（`rules/PRIVACY_COMPLIANCE.md` の「なぜ必要か」）
- 既存データの移行: なし（保存済みのスケジュールには案を当てない）
- Idempotency（案 A）: 同じ案件で同時に 1 本（既存の lease＋requestId）

## 12. 矛盾・抜けの検出（C-xx）

| # | 指摘 | 状態 | 解決先 |
|---|---|---|---|
| C-01 | 公開予定日の材料が 2 つ（`launchDate`＝アフロ入力・timestamp、`q-schedule`＝お客様の自由記述）。既存 C-01（launchDate と releaseDate の二重）に 3 つ目が増える | 推奨: launchDate 優先・違えば warnings。**案は書き写さない**（launchDate を案から更新しない＝L-21） | OQ-1（IMPORTANT） |
| C-02 | 「画面は demo と全く同じ」（U-4・L-13）に対し、根拠表示・「案を作り直す」・（A）AI ボタンは demo に無い | demo の部品の中（ダイアログの helperText・既存のテキストボタン）に置く。demo 側にも入れるかは designer | ui-ux-designer |
| C-03 | 予定日を変えても保存済み WBS を残す既存仕様（`LIVE_SCHEDULE_WBS.md` §7.2）と、「案で作り直す」の期待がぶつかる（予定日だけ新しく WBS が古いまま） | §8.2 の確認を推奨（完了印・担当は残す） | NC-4 なしで PM 判断可（推奨案で進めてよい） |
| C-04 | 開始日 = 承認の翌日（`wbsStartOf`）。承認から日が経ってから開くと、案の起点（今日）と WBS の開始（過去）がずれ、最初の行が「遅れ」で出る | 案の予定日は今日起点で計算、`wbsStartOf` は変えない（demo と共用・L-13）。サイトマップ行が過去から始まるのは既存と同じ | lead-architect（`wbsStartOf` を変えるなら demo への波及＝impact-analyzer） |
| C-05 | `LIVE_SCHEDULE_WBS.md` §13「営業日・祝日の計算は範囲外」。案も暦日で計算する → 年末年始・お盆に納品日が落ちうる | 範囲外のまま（警告もしない）。必要なら後で | OQ-2（NON-BLOCKING） |
| C-06 | 工程の順は 要件定義 → **スケジュール** → サイトマップ。規模の目安にしたいページ数（サイトマップ）はスケジュールの時点で通常無い | 案 B は q-content・q-feature の簡易な目安だけ。サイトマップができた後の「作り直し」でページ数を使うかは第 2 段 | NON-BLOCKING |
| C-07 | 「AI の案から作ったか」を記録したくなるが、internal の `hasOnly`・G1 計測（L-23）に響く | 保存しない（§11） | data-backend-architect |
| C-08 | 案 A を選ぶと AI 共用枠（200 回/月・月 20 USD）を要件定義書 v3（最悪 約 $0.30/回）・サイトマップと取り合い、**スケジュールの生成で要件定義書の生成が止まる月がありうる** [INFERENCE] | 案 A なら別枠の上限を小さく（NC-3） | ユーザー |
| C-09 | 法務の記録（`docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md`）は要件定義書・サイトマップの範囲。スケジュールへ広げないと案 A を `on` にできない | 案 B なら不要 | PM（案 A を選んだ場合に起票） |

## 13. 法規制・会計の候補（結論は出さない。LEGAL REVIEW REQUIRED）

| トリガー | 候補 | 論点 | 起票 |
|---|---|---|---|
| （案 A）お客様の回答・要件定義書を外部 AI へ送る | 個人情報保護法（委託・越境移転）・お客様との契約（第三者送信の可否） | 既存の要件定義書 AI・サイトマップ AI と同じ論点の範囲拡大 | 案 A を選んだ場合、既存の法務記録に「AI-SCOPE: schedule」を足す依頼を PM へ（未起票） |
| 機械が作った納期の案をお客様が承認 | 民法（請負・納期の合意）— 既存 REQ-LIVE-SCHED-01 §15 と同じ | 案の出所は承認の意味を変えない（承認するのは人が保存・依頼した日程）[INFERENCE]。新しい論点ではない | 既存の起票に含める |
| 案 B | 該当なし（外部送信・新しい個人情報の保存なし） | — | — |

## 14. 地域・言語・通貨・時刻・アクセシビリティ

- 日本国内・日本語のみ。日付は暦日 'YYYY-MM-DD'、タイムゾーン変換しない（既存 §12）。`launchDate`（timestamp）は既存 `jstYmd` で暦日にしてから使う（`src/live/schedule.ts:420-421`）
- q-schedule の解釈は和暦（令和）を扱わない [SAFE ASSUMPTION: 解釈できない → 標準期間。原文は表示される]
- 根拠・warnings は色だけで示さない（文で出す。WCAG 2.2 AA）。専門用語（WBS 以外の新語）を足さない
- 通貨: 該当なし（費用は社内の判断材料。画面に出さない）

## 15. Acceptance Criteria（RA 版が正）

共通（案 B・案 A）
- AC-01 要件定義書が承認済みで未作成の案件で「予定日を入れる」を開くと、3 つの欄に `validateSchedule` を通る案が入っており、各欄に根拠（launchDate／希望時期の原文／標準 120 日）が出る
- AC-02 案を出しただけでは Firestore に何も書かれない（キャンセル後に `schedule` が存在しない。案 A は `aiDrafts/schedule` 以外に書かない）
- AC-03 案を直して保存すると、既存の保存（init／save）と同じ書き込みになり、**Rules・承認の依頼・お客様の承認・代理承認・取り下げ・再計画の既存テストが全件そのまま通る**（REQ-LIVE-SCHED-01 AC-01〜14 の回帰）
- AC-04 保存済みのスケジュールがあるときは、ダイアログは保存値で開き、案で上書きされない
- AC-05 `requested` の間は案を作る入口が出ない（API で案 A を呼んでも予定日は変わらない＝保存経路が既存 Rules で拒否）
- AC-06 `approved` で案を反映し予定日が変わると、保存は再計画（理由必須）になる。予定日が同じなら何も変わらない
- AC-07 手で直した値がある状態の「案を作り直す」は確認を出し、いいえなら値を保つ
- AC-08 案を反映して予定日を変えたとき、保存済み WBS があれば作り直すかを聞き、はいなら日付だけ `defaultWbs` の値になり完了印・担当は残る（C-03 の結論どおり）
- AC-09 お客様は案（案 A の aiDrafts を含む）を読めない（お客様の権限で get → 拒否）。お客様のポータルの表示は従来と同じ
- AC-10 担当外の開発者は案を作れない（案件が見えない）。管理者は担当外の案件でも作れる
- AC-11 アーカイブ中は入口が出ず、案 A の callable も拒否

案 B の規則（純関数 `proposeSchedule` の単体テスト）
- AC-12 launchDate あり → R＝launchDate、D＝R−7、B＝R−30（S より前にならない）
- AC-13 launchDate なし・q-schedule「2027年3月末」→ R＝2027-03-31 ／「3月中旬」→ 今日以降で最も近い 3/20 ／「年度末」→ 次の 3/31 ／「春頃」「未定」「決算前」・空 → 標準（S＋120）
- AC-14 launchDate と q-schedule が 15 日以上違う → launchDate を使い warnings が 1 件
- AC-15 短納期（S〜R が 30 日未満）でも `validateSchedule` に通る案になり、warnings に短い旨が出る。R が S 以前（過去の launchDate）なら標準期間へ落とし warnings
- AC-16 同じ入力・同じ今日なら同じ案（決定的）。今日・承認日の境界（承認が今日／昨日／1 年前）で開始日が §6.1 の 1 どおり
- AC-17 q-schedule に URL・電話番号・長文（1,000 字）が入っていても根拠表示は 100 字で切れ、画面が崩れない

案 A を選んだ場合のみ（サイトマップ AI の AC-18〜26 と同じ型）
- AC-18 送信 payload のスナップショットに §4.2 の「送らない」が含まれない（canary 文字列テスト）
- AC-19 AI の出力が検査に通らない・refusal・timeout・上限・オフのとき、文言とともに案 B の案が入る（手入力・保存は常に可）
- AC-20 上限の別枠／共用枠が仕様どおり数えられる（JST の日付境界）。同じ requestId 2 回・同時 2 本で外部呼び出し 1 回
- AC-21 ログに要件・回答・日付の根拠文が出ない（既存 canary）

## 16. Edge Case Matrix（抜粋）

| Condition | Expected | Priority | Test |
|---|---|---|---|
| 承認が 1 年前・今日開く | S＝今日、WBS の開始は既存どおり承認の翌日（C-04） | MED | unit |
| launchDate が過去 | 標準期間へ落とし warnings | HIGH | unit |
| launchDate＝今日＋5 日 | 縮めた案・warnings（AC-15） | HIGH | unit |
| q-schedule「2027年2月30日」 | 解釈しない（暦に無い）→ 標準 | MED | unit |
| q-schedule「3月か4月」 | 4 月末＋warnings | LOW | unit |
| q-schedule が今日より前の月（年なし） | 翌年のその月 | MED | unit |
| 2099 年を超える解釈 | 解釈しない（既存の年の範囲 2000〜2099） | LOW | unit |
| 依頼中に古いダイアログから案を保存 | 既存の Rules で拒否・既存の文言 | HIGH | 既存 Rules テスト |
| 2 人が同時に案を反映して保存 | 既存の editSeq の競合（AC-08 of SCHED-01） | HIGH | 既存 |
| 案を反映 → WBS 作り直し「はい」→ 依頼中 | WBS の変更は依頼中も可（既存）。承認の写しの照合は既存 L-18 | MED | 既存＋unit |

## 17. 実行主体・観測手段（項目 21）

- 案 B: 期限・定期処理なし。**該当なし**。効果の観測は記録を持たない方針のため、公開後 2 週間で担当開発者に「案のまま使えたか・何日直したか」を聞く（PM）[DECISION 案: 記録を足さない理由は §11]
- 案 A: 実行主体は Cloud Tasks の worker（既存の型）。観測は `aiUsage/{yyyymm}.byFeature.schedule`・`lastError.code` 別件数・lease 切れ件数（サイトマップ AI §8 と同じ）

## 18. Open Questions

| # | 内容 | 分類 | 確認先 | 状態 |
|---|---|---|---|---|
| NC-1〜3 | 下の「ユーザーに確認すること」 | BLOCKER（NC-1）／ IMPORTANT（NC-2・NC-3） | ユーザー | 未 |
| OQ-1 | launchDate と q-schedule が違うときの優先（推奨: launchDate・警告） | IMPORTANT | PM | 推奨で進めてよい |
| OQ-2 | 年末年始・お盆・土日を納品・公開の日に避けるか | NON-BLOCKING | PM | 範囲外のまま |
| OQ-3 | 案の根拠・warnings の文言 | NON-BLOCKING | designer | 未 |
| OQ-4 | 案 B の規模の補正（§6.1-4）を第 1 段に入れるか | NON-BLOCKING | PM | 推奨: 入れない（warnings だけ） |

### ユーザーに確認すること（NEED CONFIRMATION・推奨つき）

1. **NC-1 まずは AI（外部の言語モデル）を使わない「ルールでの自動作成」で始めてよいですか。**
   推奨: **はい（案 B）**。作業ごとの予定（WBS）は今も予定日から自動で作られているため、手作業は予定日 3 つだけです。案件の公開予定日・お客様の公開希望時期（「2027年3月末」などの書き方）・標準日数から案を入れ、開発者が直して保存します。費用 0 円・お客様の回答を外部へ送りません。「決算前」「春頃」のような書き方は読めないので標準日数で案を出します。AI（月 約 200〜400 円・法務の確認が終わるまで社内試験のみ）は、使ってみて直しが多ければ追加します。
2. **NC-2 標準の日数を決めてください（無ければ下の値で始めて後で直します）。**
   推奨の初期値（今のデモの値）: 要件定義の承認から公開まで **120 日**、納品は公開の **7 日前**、制作の完了は公開の **30 日前**。作業の配分（サイトマップ 15%・デザイン 25%・構築 残り・完成承認 3 日）は今の自動作成のまま。
3. **NC-3（AI を使う場合だけ）上限はサイトマップと同じにしますか。**
   推奨: 案件 3 回/日・10 回/月・利用者 5 回/日の**別枠**、全体 200 回/月と月 20 USD は共用。スケジュールの生成で要件定義書の AI が止まらないよう、サイトマップより小さくします。

## 19. Assumptions

| ASSUMPTION | Reason | Risk | Validation Method |
|---|---|---|---|
| 標準 120 日・納品 −7・制作完了 −30 | demo `seedSchedule` の既存値 | 会社の実態と違う | NC-2 ／ 公開後の聞き取り |
| launchDate は q-schedule より信頼できる | アフロ側が案件作成時に入れた値 | お客様の最新の希望とずれる | warnings を出す・OQ-1 |
| 案の出所を保存しない | Rules・G1 をやり直さない | 効果を数値で測れない | 聞き取り（§17） |
| 「AI が作る」はルールの自動作成でも意図に合う | 費用最小の方針・WBS は既に自動 | 意図と違う | **NC-1 で確認（勝手に確定しない）** |

## 20. 画面要件（ui-ux-designer へ。UI の具体は designer）

| 画面（役割） | 入力 | 表示（必須の情報） | ユーザーの判断 | 状態 | 確認ゲート |
|---|---|---|---|---|---|
| 予定日の入力ダイアログ（既存 `ScheduleEditDialog`。アフロ側） | 既存 3 欄＋メモ | 案の値／各欄の根拠／warnings／（案 A）AI の案の日時・古い案の注意 | 案のまま保存か、直すか | 未作成（案入り）／保存済み（保存値）／再計画（理由欄・既存）／（A）生成中・失敗・上限 | 作り直し時の置き換え確認（§8.2）／ WBS 作り直しの確認 |
| スケジュール画面（既存） | （A）「AI で案を作る」 | 既存のまま | — | 依頼中・アーカイブは入口なし | — |
| お客様ポータル | — | **変更なし** | — | — | — |

## 21. 引き渡し

- lead-architect: 規模判定（案 B は M〜L：Rules・Functions 非変更・demo 部品の差し込み／案 A は XL）・C-04（`wbsStartOf`）・Requirement Review（実現性）
- product-manager: NC-1〜3 をユーザーへ・OQ-1・Requirement Review（意図）
- ui-ux-designer: §20・C-02（demo にも入れるか）
- data-backend-architect: §11（案 B は変更なしの確認・案 A の aiDrafts/schedule）
- impact-analyzer: `ScheduleEditDialog` の initial・`ScheduleView.tsx:45` `draftOf`・WBS 作り直し（saveWbs 経路）の demo への波及
- security-engineer: 案 A を選んだ場合のみ（外部送信の payload・aiDrafts の Rules・上限）
- qa-engineer: §15・§16（案 B は純関数の単体テストが中心）

## Requirement Review 依頼

| Reviewer | 観点 | 判定（APPROVED / APPROVED WITH OPEN QUESTIONS / REVISE / BLOCKED） | 理由 |
|---|---|---|---|
| product-manager | 意図（U-1「AI が作って編集は手動」）と一致しているか | 未判定（NC-1 の回答後に判定。空欄のまま実装へ渡さない） | |
| lead-architect | 実現可能か・コスト（案 B: 継続 0 円／案 A: 月 約 200〜400 円＋XL の実装） | 未判定 | |

---

## 22. 決定記録（2026-11-30）

| # | 決定 | 決めた人 | 理由 |
|---|---|---|---|
| NC-1 | **案 B（ルール）で始める**。AI（案 A）は使ってみて直しが多ければ別途 | ユーザー | 費用 0 円・外部送信なし |
| NC-2 | 標準値 120 日／納品 R−7 日／制作の完了 R−30 日（今の `seedSchedule` の値）。WBS の配分は既存 `defaultWbs` のまま | ユーザー | — |
| NC-3 | 不要（案 A を選んでいない） | — | — |
| OQ-1 | launchDate を優先し、q-schedule と 15 日以上違えば warnings | lead-architect（PM 推奨どおり） | C-01。案から launchDate を書き戻さない（L-21） |
| OQ-4 | 規模の補正（§6.1-4）は第 1 段に入れない | lead-architect（PM 推奨どおり） | 根拠の数値が [TARGET] のみ |
| C-02 | 新しい要素は既存 `ScheduleEditDialog` の部品の中（helperText・テキストボタン）だけ。案は live でだけ渡す（demo は既存の `seedSchedule` のまま、見た目は同じ部品） | lead-architect | 「本番の画面はデモと同じ」方針（デモの部品の中へ） |
| C-03 | §8.2 の確認（WBS を作り直すか）を入れる（AC-08） | lead-architect（推奨どおり） | — |
| C-04 | `wbsStartOf` は変えない | lead-architect | demo と共用（L-13） |
| Review | Requirement Review: 意図＝ユーザーが NC-1 で直接確認（product-manager の判定に代える）／ 実現性＝lead-architect APPROVED（案 B は Rules・Functions 非変更。規模 **M**: 単一領域・公開 I/F・DB 非影響） | ユーザー／lead-architect | — |
