# DATA: 採用デザインの手直しの系列（HTML 書き出し → 取り込み）と再承認（`design.refine`）

- **Status: DRAFT r1**（作成 2026-12-14 lead-architect。DBA の役を兼ねた＝その事実をここに記録する。Plan Review で data-backend-architect 観点の確認を受ける）
- 入力: `REQ_STUDIO_HTML_IO.md` r3（REQ）、`THREAT_STUDIO_HTML_IO.md` r1（THREAT。SO-SEC-HIO-NN）。前提: `DATA_STUDIO_AI_ONLY.md`（DATA-SO）・`DATA_STUDIO_IMAGES_PINS.md`（DATA-IP）
- 実装計画: `IMPL_PLAN_STUDIO_HTML_IO.md`（IMPL）。行番号は worktree wt-html-io（HEAD 555f0d0）で確認したもの
- ラベル: [FACT]（確認方法つき）/ [INFERENCE] / [DECISION]（決めた人）/ [TARGET]

---

## 0. 調査の結果（REQ INV-HIO-5・6 と、データに効く事実）

| # | 事実 | 確認方法 |
|---|---|---|
| DF-1 | 版の番号は「要約の `design.revision` + 1」で決まる（AI 版・旧方式とも）。`design.revision` を動かさない再承認の版を作ると、取り下げの後の次の依頼が同じ番号を作ろうとして `already-exists` になる | `functions/src/design/submitStudio.ts:136,178`、`functions/src/design/submit.ts:103` |
| DF-2 | 要約へ書けるキーは action ごとの許可リスト `SUMMARY_KEYS`（外は throw） | `functions/src/design/common.ts:79-95` |
| DF-3 | お客様の画面は `designSummaryOf` で要約の既知のキーだけを読む（未知のキー `refine` は無視される＝古い Hosting は壊れない） | `src/live/design.ts:42-58` |
| DF-4 | 案件を消す経路は無い。`recursiveDelete` は `present/*` と `studioAi/handlers.ts` だけ。`purgeStudioAiProject` はピンのコレクション・各版の `designPins`・`STUDIO_AI_PROJECT_COLLECTIONS` を消し、`designVersions` は残す | Grep `recursiveDelete`（`functions/src/studioAi/handlers.ts:310,386-389`）＝INV-HIO-6 |
| DF-5 | 版の目録の組み立ては許可リスト型 `buildStudioDesignManifest`。`srcGen` は offered の各案に整数を要求する | `src/shared/ai/studioDesignVersion.ts:137-162` |
| DF-6 | 画面の版の読み口は offered の数に依らない（offered が 1 つでも読める） | `src/features/design/aiVersionRead.ts:57-73` |
| DF-7 | 版のピンの状態は `approvedRevision === rev` → approved、`summaryStatus === 'requested'` → requested、他は other。再承認の版（status は approved のまま）は other になる＝お客様はピンを置けない | `functions/src/design/pins.ts:205-211` |
| DF-8 | Rules の `assignedInternal(pid)` が既にある（協力会社を外す読み取りの式） | `firestore.rules:34-35` |

## 1. Source of Truth

| データ | 正 | 複製（4 分類） | 同期 |
|---|---|---|---|
| 承認された HTML（根の版・再承認の版） | `designVersions/r{M}/aiHtml/{sha}` | — | 作成のみ・不変（今のまま） |
| 手直しの HTML（作業中・社内） | `designRefine/r{N}/html/{sha}`（内容アドレス） | — | callable `designRefine` の TX で create だけ |
| ページの履歴 | `designRefine/r{N}/pages/{pageKey}/revs/{k}`（k≥1） | 第 0 版は**持たない**（根の版の `pages[].html[selected].sha` を参照） | 追記のみ |
| ページの「今の手直し」 | `designRefine/r{N}/pages/{pageKey}` の `cur`・`curSha` | **派生**（最後の revs と一致すべき。食い違えば revs の最大の k が正・`design.invariant`） | revs の create と同じ TX |
| 再承認の待ち | `projects/{pid}.design.refine` | — | `submitDesignRefine`・`transitionDesignRefine` の TX だけ |
| 再承認の版の中身 | `designVersions/r{M}`（`kind: 'refine'`） | 系列の今の手直しの**不変の写し**（連絡先を置き換え済み） | 依頼の 1 回だけ |
| 監査・ack・冪等の鍵 | `designRefine/r{N}/audit/{id}` | — | 各 callable の TX |
| レート制限 | `designRefineMeta/rate` | — | 取り込み・戻すの TX |

## 2. コレクション（すべて `projects/{pid}/` の下。**`designVersions` の下に置かない**＝THREAT §2.2・SO-SEC-HIO-10）[DECISION lead-architect]

### 2.1 `designRefine/r{N}`（系列の頭。N＝根の版）

| 項目 | 型 | 説明 |
|---|---|---|
| schemaVersion | 1 | |
| rootRevision | int | N（文書 ID と一致） |
| variant | string | 根の版の承認時の `design.selected`（以後不変） |
| pageKeys | string[] | 根の版の `pages[]` の順（合意範囲。以後不変） |
| createdAt | Timestamp | 最初の取り込み・戻すで作る（作るまで系列は「全ページ第 0 版」） |

### 2.2 `designRefine/r{N}/pages/{pageKey}`（ページの今の手直し）

| 項目 | 型 | 説明 |
|---|---|---|
| schemaVersion | 1 | |
| pageKey | string | 文書 ID と一致・`pageKeys` に含まれる |
| rootSha | hex64 | 根の版の `pages[].html[variant].sha`（第 0 版） |
| cur / curSha | int / hex64 | 今の手直しの版の番号と sha（cur=0 なら curSha=rootSha） |
| last | int | 積んだ最大の k（≤ 50 [TARGET]。超えたら `history-full`） |
| updatedAt / updatedBy | Timestamp / uid | 一覧の「最終更新の人と日時」（社内・協力会社が読む。お客様は読めない） |

### 2.3 `designRefine/r{N}/pages/{pageKey}/revs/{k}`（k≥1。文書 ID は 10 進の k。追記のみ）

`{ schemaVersion: 1, k, htmlSha, bytes, imgRefs: hex64[], origin: 'import' | 'revert', revertTo?: int, prevSha, byUid, at }`

- `imgRefs` は `studioImageRefs(html)` の結果（サーバーが組む）。各 sha は根の版の `aiImg/{sha}` に存在する（取り込みの時に確認）
- 戻す（revert）は `htmlSha` が戻した先の版の sha（第 0 版なら rootSha）。HTML 本体は 2.4 に無ければ根の版の `aiHtml` から写す（読む側を 1 経路にするため）

### 2.4 `designRefine/r{N}/html/{sha}`（HTML 本体。文書 ID＝sha256）

`{ schemaVersion: 1, html, bytes, htmlSha256, createdAt }`。≤ `STUDIO_AI_HTML_MAX_BYTES`（300KB）＝文書の 1MiB 未満。同じ HTML は 1 文書（同じページ・別ページで共有）

### 2.5 `designRefine/r{N}/audit/{id}`（社内だけ。協力会社・お客様は読めない）

| id | 中身 |
|---|---|
| 自動 ID | 取り込み・戻すの記録（REQ §11）: `op`・`pageKey`・`k`・`prevSha`・`sha`・`bytes`・`refs`（件数）・`fixed[]`（種類）・`contacts`（件数）・`result`・`codes[]`・`uid`・`at`。**HTML・本文・ファイル名を入れない**（SO-SEC-HIO-18） |
| `q-{hex40}` | 冪等の鍵（`sha256(uid + ':' + requestId)` の先頭 40 桁）→ `{ op, k, sha, unchanged, at }`。同じ鍵の再送は前の結果を返す |
| `ack-r{M}` | 再承認の依頼の ack（SO-SEC-HIO-14）: `{ revision: M, acks: [{pageKey, sha}], byUid, at }`。**お客様が読む承認記録には置かない** |

- 拒否（unsafe-html 等）の監査は **Firestore に書かない**（TX を abort するため。ログだけ＝REQ §11 の構造化ログ）[DECISION lead-architect: 拒否で書くと「拒否したときは何も書かない」（REQ §7.5）と矛盾する]

### 2.6 `designRefineMeta/rate`（admin だけ読める）

`{ windowStartMs, count, byUid: { [uid]: n } }`。10 分の窓で案件 20 回・1 人 20 回 [TARGET]（THREAT SO-SEC-HIO-07: 案件と uid の両方）。取り込み・戻すの TX で読んで書く（同じ案件の取り込みは直列化される。量は少ない）

## 3. 要約 `projects/{pid}.design.refine`（お客様が読める文書の中）

| 項目 | 型 | 説明 |
|---|---|---|
| status | `'requested'` \| `'none'` | requested＝お客様（または代理）の確認待ち |
| revision | int | **最後に作った再承認の版の番号**（requested の間は依頼中の版。none の後も残す） |
| requestedAt | Timestamp \| null | |
| contentHash | hex64 \| null | 依頼中の版の contentHash |
| changedPages | string[] | 前の承認版と sha が違う pageKey（お客様の「変更あり」） |

- **入れない**: 依頼者の uid・ack・系列の版の番号・取り込んだ人・rootRevision（THREAT §2.2 の許可リスト。SO-SEC-HIO-11。根の版は版の目録の `rootRevision` をサーバーが辿る）
- **REQ §9A.2 との差**: REQ は承認・取り下げの後を「空（null）」とした。**`status: 'none'` で `revision` を残す**へ変える [DECISION lead-architect]。理由: DF-1。番号を覚えていないと取り下げの後の次の依頼（3 案の依頼を含む）が同じ版番号を作れず止まる。Rules・画面は `status == 'requested'` だけを見るので意味は同じ
- 次の版の番号: `nextDesignRevision(design) = max(design.revision, design.refine?.revision ?? 0) + 1`（`submitStudioDesign`・旧 `submitDesign`・`submitDesignRefine` の 3 つが同じ関数を使う）
- 要約のキーの許可リスト（`SUMMARY_KEYS` に追加。既存の 5 行は変えない）:
  - `refineSubmit`: `['refine']`
  - `refineWithdraw`: `['refine']`
  - `refineApprove`: `['refine', 'revision', 'contentHash', 'approvedRevision', 'approvedAt', 'approvedBy', 'approvalId', 'approvedVia']`（`status`・`selected`・`sitemapRevision` は変えない）
- あり得ない組（`design.invariant` をログ・表示しない）: requested なのに `status !== 'approved'`／`refine.revision ≤ approvedRevision`（requested のとき）／版の `offered` が 1 つでない・`selected` と違う

## 4. 再承認の版 `designVersions/r{M}`（`kind: 'refine'`。今の AI 版の形を使い回す）

- 今の目録の項目に**足す**: `kind: 'refine'`・`rootRevision: N`・`prevApprovedRevision`・`changedPages: string[]`
- 変える: `offered: [selected]`（1 つ）・`pages[]` は根の版と同じページ・同じ順序で `html: { [selected]: {sha, bytes} }`・**`srcGen` は持たない**（系列の版の番号を版に入れない＝AC-HIO-27。DF-5 の検査は `kind === 'refine'` のとき srcGen を要求しない）・`basis` は根の版のまま・`workHash` は系列の今の組（`{pageKey: curSha}` を並べた sha256。依頼の冪等に使う）・`customerVisible`（§5）・`imgHashes`
- `contentHash` の式は**変えない**（`dsg-ai@1`。offered を 1 つで計算）[DECISION lead-architect: 版の番号と refine.revision の一致を承認の TX が別に見るので、kind を式に入れなくても取り違えは起きない。式を変えると既存の版の検査に触る]
- 入れない: 系列の版の番号・取り込んだ人・監査・ファイル名・ack（AC-HIO-27 の項目の集合をテストで固定）
- 承認記録: `approvals/design-r{M}-{submit|withdraw|approve|proxyApprove}` に `kind: 'refine'`・`changedPageCount` を足す（お客様が読んでよい値だけ）

## 5. フラグと `customerVisible`

`STUDIO_HTML_IO`: `off`（既定・不明値）| `internal` | `on`（`functions/.env`。`defineString`＝変更は functions の再 deploy）

| STUDIO_HTML_IO | STUDIO_AI_MODE | 取り込み・戻す・書き出し・依頼 | 再承認の版の customerVisible |
|---|---|---|---|
| off | 何でも | 全部 `disabled`（画面は区画を出さない） | — |
| internal | internal / on | 可 | **false**（代理承認だけ） |
| on | on | 可 | **true** |
| on | internal | 可 | false |
| internal / on | off | `disabled`（A-HIO-1） | — |

## 6. Delete Behavior / 保持

| 事象 | 系列（2.1〜2.4） | 監査（2.5） | 再承認の版 |
|---|---|---|---|
| 下書きに戻す（reopen） | **Retain**（読むだけ。新しい根の版では新しい系列） | Retain | Retain（不変） |
| 再承認の取り下げ | 影響なし | Retain | Retain（不変の記録） |
| `purgeStudioAiProject` | **Retain**（消さない）[DECISION lead-architect: 系列は承認版に結びつく社内の作業物で、次の再承認の起点。版と同じ扱い（IMPL_PLAN_STUDIO_AI_ONLY P-6）] | Retain | 版のピンだけ消える（今のまま） |
| 案件の削除 | **経路が無い**（DF-4）＝無期限に残る | 同左 | 同左 |
| ページの AI 案の削除（作業中） | 影響なし | — | — |

- **系列は置き換え前の本当の連絡先を含みうる**（THREAT §2.3）。読めるのは admin・担当（協力会社を含む）。保持期間・退会時の扱いは G-LEGAL の判断項目（IMPL §5）。`DATA_RETENTION_DRAFT.md` に印 `STUDIO-HTML-IO-RETENTION:` で書く（関門が確かめる）

## 7. Rules（式の確定は IMPL U6。THREAT §2.2 の式を正とする）

| パス | get | list | write |
|---|---|---|---|
| `designRefine/{rid}` | admin・担当 | admin・担当 | false |
| `designRefine/{rid}/pages/{k}`・`…/revs/{k}`・`designRefine/{rid}/html/{sha}` | admin・担当 | admin・担当 | false |
| `designRefine/{rid}/audit/{id}` | admin・**`assignedInternal`** | 同左 | false |
| `designRefineMeta/{id}` | admin | admin | false |
| `designVersions/{vid}`（お客様の分岐） | 今の 2 分岐 **または**（refine の分岐 **かつ** `resource.data.customerVisible == true`） | 今のまま | 今のまま（false） |
| `dsgnVerVisible`（子の aiHtml・aiImg・designPins も使う） | THREAT §2.2 の 3 つ目の分岐（`status == 'approved' && refine is map && refine.status == 'requested' && vid == 'r' + refine.revision`） | — | — |

- お客様の分岐は系列に**書かない**。`{document=**}` を使わない

## 8. Query と Index

| 画面 | Query | 読み取り |
|---|---|---|
| ページ一覧 | `designRefine/r{N}/pages`（全件。≤ ページ数＝数十） | ページ数 |
| 履歴 | `…/pages/{pageKey}/revs` を `k` の降順・limit 50 | ≤ 50 |
| 表示・書き出し | `html/{sha}` か根の版の `aiHtml/{sha}` を 1 件＋画像 ≤ 20 | ≤ 21 |
| 監査（admin） | `audit` を `at` の降順・limit 50 | ≤ 50 |

- Index の追加: **なし**（単一フィールドの自動 Index で足りる）

## 9. 費用・量（[INFERENCE]。計測は qa / platform）

- AI 費用: **0 円**（取り込み・戻す・依頼で AI を呼ばない）
- 取り込み 1 回: 読み ~8（project・account・頭・ページ・根の版の目録・rate・冪等の鍵・画像の存在 ≤20 は `getAll` の fieldMask）・書き 4〜5（rev・ページ・html・audit・rate）＝1 回 1 円未満
- 保存量: 1 ページ 50 版 × 300KB ＝ 最大 15MB。内容アドレスで重複は 1 つ。10 案件 × 10 ページでも 1.5GB 以下＝月 数十円 [INFERENCE: Firestore の保存単価]
- 再承認の依頼: 今の AI 版の依頼（3 案分）より軽い（1 案分の写し＋画像）

## 10. Migration / Rollback

- 既存データの移行: **なし**（第 0 版は根の版を参照するだけ）。`design.refine` が無い案件は「待ちなし」
- Rollback: `STUDIO_HTML_IO=off` → functions の再 deploy（即時ではない）。系列・監査は残るが読み手がいなくなるだけ。**依頼中（requested）の再承認がある状態で functions を前の版へ戻すと、前の版は `design.refine` を見ないので制作の関門が開く** → 戻す前に依頼中の再承認を取り下げる（IMPL §6）
- 戻せないもの: お客様に見せた再承認の版・承認記録（不変の記録）
