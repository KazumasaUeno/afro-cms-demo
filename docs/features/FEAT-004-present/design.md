---
doc_id: DOC-DSN-FEAT004
doc_type: detailed-design
title: 営業プレゼン（ライブ提案）詳細設計書
features: [FEAT-004]
version: 0.2.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-REQ-FEAT004, DOC-DB-SYSTEM, DOC-API-SYSTEM, DOC-PERM-SYSTEM]
code: [src/features/present/**, functions/src/present/**, functions/src/ai/shared/presentContract.ts]
tests: [tests/functions/present-*.test.mjs, tests/rules/present*.test.mjs, tests/unit/present*.test.mjs]
prs: []
superseded_by: null
---
# 営業プレゼン（ライブ提案）詳細設計書

## 1. 概要
| 項目 | 値 |
|---|---|
| 目的 | 商談中に 3 案を作って見せる（[DOC-REQ-FEAT004](requirements.md)） |
| 対象要件 | FR-004-01〜17（11a〜e を含む）／ AC-FEAT004-01〜20 |
| 範囲 | 含む: /present・/present/live、present 系 callable 4 本と worker 1 本 ／ 含まない: 案件データ（projects）。/present/petit は demo だけ [FACT:code src/App.tsx:165] |
| 契約の正 | `src/shared/ai/presentContract.ts`（functions 側は scripts/gen-ai-shared.mjs の写し。手で直さない）[FACT:code functions/src/ai/shared/presentContract.ts:1] |

## 2. 画面
| ルート | 画面 | 部品 | 役割 |
|---|---|---|---|
| /present | 固定スライド 10 枚（見本データ） | PresentPage.tsx | admin [FACT:code src/live/LiveApp.tsx:96] |
| /present/live | ライブ提案 | LivePresentPage.tsx・LiveSteps.tsx・LiveFrame.tsx・IntroVideoModal.tsx・presentLiveModel.ts（状態は reducer）・pdf/ | admin [FACT:code src/live/LiveApp.tsx:97] |

全画面（LiveShell の枠を出さない）[FACT:code src/live/LiveShell.tsx:201]。通信口は presentApi.ts だけ（dev で VITE_PRESENT_UI_MOCK=1 のときだけ mockPresentPort）[FACT:code src/features/present/live/LivePresentPage.tsx:25]。

### 2.1 2026-12-09〜10 に足した画面の部品
| ID | 部品 | 動き | 根拠 |
|---|---|---|---|
| DSN-FEAT004-50 | slideLink.ts | スライドを番号でなくキー（title〜closing の 10 個）で指す。/present?slide=<キー> を最初の 1 回だけ読み、URL から消す。ライブ提案のビフォーアフター・おわりにから戻る先は ?slide=sitemap、それより前は /present | [FACT:code src/features/present/slideLink.ts:5] [FACT:code src/features/present/slideLink.ts:31] [FACT:code src/features/present/PresentPage.tsx:578] |
| DSN-FEAT004-51 | BeforeAfterStep の改善ポイント | improvementPoints(run, 選んだ案) を画面で計算（AI・通信なし）。狙い（improvementAim）→構成→色→印象→写真・イラスト→必ず残す（1 件 20 字・最大 4 件）。色は resolvePresentVariantPalettes（サーバーと同じ関数）で決めた基準色を名前つきで出す | [FACT:code src/features/present/live/presentLiveModel.ts:547] [FACT:code src/features/present/live/presentLiveModel.ts:518] [FACT:code src/features/present/live/LiveSteps.tsx:645] |
| DSN-FEAT004-52 | cleanDirection | 説明の先頭の「案N」＋区切り、または括弧つき「【案N】」だけを取る。画面（cleanDirections）と PDF の入力（buildPdfInput）の両方で使う | [FACT:code src/features/present/live/presentLiveModel.ts:463] [FACT:code src/features/present/live/presentLiveModel.ts:484] |
| DSN-FEAT004-53 | IntroVideoModal | 状態は introVideoPhase（closed／playing／ready）。開くのは submitHearing の成功時で、送信時の run が hearing／fetched のときだけ。動画は public/media の mp4（720p）とポスター画像。音ありで始め、止められたら消音で再生 | [FACT:code src/features/present/live/presentLiveModel.ts:819] [FACT:code src/features/present/live/presentLiveModel.ts:841] [FACT:code src/features/present/live/presentLiveModel.ts:805] [FACT:code src/features/present/live/LivePresentPage.tsx:212] |
| DSN-FEAT004-54 | スライドの高さ合わせ（F6） | 高さ 1000／900／800px 以下（幅 900px 以上）の 3 段で文字・余白を小さくする CSS メディアクエリ。大きい画面は変えない | [FACT:code src/features/present/PresentPage.tsx:34] |

## 3. 処理フロー
```mermaid
sequenceDiagram
  actor A as 管理者
  participant W as 画面
  participant F as callable
  participant Q as Cloud Tasks
  participant K as worker presentRunTask
  participant D as Firestore
  A->>W: URL（または新設の入力）
  W->>F: startPresentRun
  F->>D: 掃除・回数・サイト取得・run(hearing)・Before の塊
  A->>W: 10 問に回答
  W->>F: submitPresentHearing
  F->>D: run generating(brief)・gen+1
  F->>Q: brief タスク
  Q->>K: brief: 予約→Claude→3 案 queued
  K->>Q: 案 0..2 のタスク
  Q->>K: 案 i: 予約→Stitch→保存→Claude チェック
  K->>D: 案を ready／failed、3 案そろえば run を ready／failed
  D-->>W: onSnapshot（run・案）
  W->>W: Before/After・PDF（ブラウザ内）
  W->>F: deletePresentRun
```

| ID | 手順 | 根拠 |
|---|---|---|
| DSN-FEAT004-01 | 入口の検査の順: mode → 設定 → 入力の形 → 管理者 | [FACT:code functions/src/present/request.ts:44] |
| DSN-FEAT004-02 | runId = sha256(present:uid:requestId) の先頭（同じ押下は同じ run） | [FACT:code functions/src/present/request.ts:77] |
| DSN-FEAT004-03 | worker は最初に「実行権」（execToken と lease）を transaction で取る。取れなければ何もしない | [FACT:code functions/src/present/task.ts:3] |
| DSN-FEAT004-04 | タスク ID は presentTaskKey の sha256（同じ仕事の二重投入を防ぐ）。再試行なし | [FACT:code functions/src/present/index.ts:63] [FACT:code functions/src/present/index.ts:99] |
| DSN-FEAT004-05 | 3 案がそろったら: 1 つでも ready → run ready。全部失敗 → failed（上限なら cap-*、他は stitch-failed） | [FACT:code functions/src/present/task.ts:167] |

## 4. API（callable。正は [`docs/system/api.md`](../../system/api.md)）
| ID | 名前 | 認証 | リクエスト | レスポンス | 主なエラー |
|---|---|---|---|---|---|
| DSN-FEAT004-10 | startPresentRun（60 秒・512MiB） | admin | `{requestId, url \| null, newSite?}` | `{runId, state, created}` | feature-disabled／bad-request／permission-denied／rate-limited／url-*／refs-unreachable |
| DSN-FEAT004-11 | submitPresentHearing | admin（作成者） | `{runId, answers, design?}` | `{runId, gen}` | not-found／deleting／bad-answers／answers-locked／unavailable |
| DSN-FEAT004-12 | retryPresentStage | admin（作成者） | `{runId, target: brief \| variants \| analyze}` | `{runId, gen, variants}` | bad-state／unavailable |
| DSN-FEAT004-13 | deletePresentRun（60 秒） | admin（作成者） | `{runId}` | `{deleted: true}` | not-found |
| DSN-FEAT004-14 | presentRunTask（worker。720 秒・1GiB・最大 4 インスタンス・同時 1） | Cloud Tasks のみ | タスク payload | — | 例外を外へ出さずログ |

根拠: [FACT:code functions/src/present/index.ts:86] [FACT:code functions/src/present/index.ts:41]。HttpsError の details.code が種別、画面は契約の文言を出す [FACT:code functions/src/present/request.ts:41]。target 'analyze' は廃止済みで、何も積まずに成功を返す [FACT:code functions/src/present/request.ts:314]。

## 5. 状態
- run.state: fetched（古い文書だけ）→ hearing → generating → ready／failed、削除中は deleting [FACT:code functions/src/ai/shared/presentContract.ts:141]
- run.stage: analyze（作成時の値。廃止済み）→ brief → variants [FACT:code functions/src/present/request.ts:192]
- 案 status: queued → generating → checking → ready／failed。checkStatus: pending／ok／failed [FACT:code functions/src/ai/shared/presentContract.ts:148]
- 予約: open → settled（実費）／charged（最悪値）[FACT:code functions/src/ai/shared/presentContract.ts:156]

| 遷移 | 誰が | 条件 |
|---|---|---|
| hearing → generating(brief) | submit | 回答が検査を通る [FACT:code functions/src/present/request.ts:256] |
| generating(brief) → generating(variants) | worker | brief 成功 |
| generating(brief) → failed | worker／retry 時の lease 切れ | brief 失敗・lease 切れ |
| failed(brief) → generating | retry(brief) | answers がある [FACT:code functions/src/present/request.ts:319] |
| 任意 → deleting → 消える | delete | 作成者 |

## 6. DB アクセス（定義の正は [`docs/system/database.md#presentRuns`](../../system/database.md#presentruns)）
| ID | 操作 | コレクション | 条件 | Index |
|---|---|---|---|---|
| DSN-FEAT004-40 | 作る | presentRuns/{runId}・presentParts/before[-n]（≤900KB の塊） | transaction | — |
| DSN-FEAT004-41 | 読む | presentRuns where expireAt < now limit 20（掃除） | 開始時 | 単一 |
| DSN-FEAT004-42 | 読む | presentRuns where by==uid orderBy createdAt desc limit 5 | 最近の提案・lease 掃除 | 複合 [FACT:code firestore.indexes.json:36] |
| DSN-FEAT004-43 | 作る／更新 | presentVariants/{0..2}・presentBlobs/{i}-{n}（画像の塊） | worker の transaction（token 一致） | — |
| DSN-FEAT004-44 | 作る／更新 | presentReservations/{callKey}・presentUsage/{yyyymm} | 予約と精算 | — |
| DSN-FEAT004-45 | 削除 | presentRuns/{runId} を子ごと（recursiveDelete） | delete・掃除 | — |

全文書に by と expireAt を付け、5 つのコレクショングループに TTL ポリシー（expireAt）[FACT:code functions/src/ai/shared/presentContract.ts:106]。Rules はクライアントの書き込みを全部拒否し、読みは作成者の管理者だけ（presentUsage は管理者全員）[FACT:code firestore.rules:1087] [FACT:code firestore.rules:1111]。

## 7. AI パイプライン
| 段 | プロンプト | 出力の検査 | 上限 |
|---|---|---|---|
| 要件整理 | PRM-PRES-BRF-001@1.1.0 | claude.ts BRIEF_SCHEMA | max_tokens 4,000・150 秒 |
| チェック | PRM-PRES-CHK-001@1.0.0 | CHECK_SCHEMA | 1,500・60 秒 |
| Stitch 指示文 | PRM-PRES-STC-001@1.7.0 | 画面の HTML ≤300KB・画像 ≤4MB（先頭バイトで型確認） | 1 案 480 秒 |
| アートディレクション | PRM-PRES-ART-001@1.0.0 | 無効（フラグ false） | — |

根拠: [FACT:code functions/src/present/prompts.ts:108] [FACT:code functions/src/present/claude.ts:58] [FACT:code functions/src/present/task.ts:731]。Stitch の生 HTML はサーバーで安全化した After HTML（afterHtml.ts・sanitize.ts）にして保存し、画面は CSP つき・スクリプト不可の iframe で出す [FACT:code functions/src/present/task.ts:740]。費用: 円換算 PRESENT_JPY_PER_USD・Stitch 単価 PRESENT_STITCH_JPY_PER_SCREEN（コードに既定値なし。無い・不正なら on で始めない）[FACT:code functions/src/present/cost.ts:32]。

## 8. 例外処理
| ID | 状況 | 動き |
|---|---|---|
| DSN-FEAT004-30 | 想定外の例外 | internal（種別だけログ）[FACT:code functions/src/present/request.ts:71] |
| DSN-FEAT004-31 | 掃除の失敗 | warn を残し、開始は続ける [FACT:code functions/src/present/request.ts:105] |
| DSN-FEAT004-32 | タスクを積めない | brief → run failed(unavailable)、案 → その案 failed [FACT:code functions/src/present/request.ts:276] |
| DSN-FEAT004-33 | 生成中の削除 | worker の書き込みは deleting で捨てる。open の予約は最悪値で計上 [FACT:code functions/src/present/delete.ts:22] |

ログは ID・段・種別・HTTP 状態・時間・円だけ（本文・回答・HTML を出さない）[FACT:code functions/src/present/task.ts:9]。

## 9. live と demo の違い
- demo（GitHub Pages）は /present のスライドと /present/petit（プチ要件定義）だけ。ライブ提案は live だけ [FACT:code src/App.tsx:165] [INFERENCE: demo のルートに present/live が無い]
- live の /present のスライドも見本データ（demo と同じ）[FACT:code src/live/LiveApp.tsx:26]

## 10. 運用・デプロイ
mode on のデプロイ前に、Secret（ANTHROPIC_API_KEY・STITCH_API_KEY）、TTL 5 件 ACTIVE、費用 params、法務の記録の行「AI-SCOPE: present」を検査する（tests/rules/present-guard.test.mjs）。Secret は mode on のときだけ worker に結ぶ [FACT:code functions/src/present/flags.ts:69]。

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-304 | NON-BLOCKING | 廃止した analyze の互換の項目（insights・analyze*・target 'analyze'）をいつ消すか | A TTL（最大 72 時間）経過後に消す（推奨）／B 残す | request.ts:188 のコメント |
| Q-305 | NON-BLOCKING | アートディレクション（評価で不合格・フラグ false）のコードを残すか | A 消す／B 残す（今）。推奨: 再評価の予定が無ければ A | task.ts:127 |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
| 2026-12-10 | 0.2.0 | §1 対象要件、§2 部品、§2.1 新設、行番号の更新 | 2093672 以降の変更（改善ポイント・F4/F6・スライドへ戻る・紹介動画）を反映 | | |
