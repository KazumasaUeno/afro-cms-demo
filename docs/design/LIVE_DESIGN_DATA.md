# live のデザイン（デザイン要件定義＋3 案×2 画面＋お客様の採用・承認）— データ／Backend 設計

| Version / Status | 規模・リスク | 要件（正） | 最終更新 |
|---|---|---|---|
| 0.2 / r3（2026-11-29 lead-architect: G1 不合格 → fallback ③。**デザインのクライアント発の書き込みはすべて callable**。§1.2 E-1・E-6・§3・§4） | XL（外部 AI 送信・Rules・承認の証跡・継続費用・AI 出力の表示） | [`LIVE_DESIGN_PLAN.md`](LIVE_DESIGN_PLAN.md)（REQ-LIVE-DESIGN-01・§19 ユーザー決定 2026-11-29） | 2026-11-29 data-backend-architect |

> 設計資料のみ。Rules の式・callable・テストの実体は database-engineer / backend-engineer。画面は demo と同一（範囲外）。
> 型は**サイトマップ**（[`LIVE_SITEMAP_DATA.md`](LIVE_SITEMAP_DATA.md)。以下 SMD）。**違う点は §1.2 の E-1〜E-7**。AI の中身は [`LIVE_DESIGN_AI.md`](LIVE_DESIGN_AI.md)。
> ラベル: [FACT]=実物で確認（file:line。worktree `feat/live-design` @34150cd）／ [INFERENCE] ／ [UNKNOWN] ／ [DECISION]=決定者つき ／ [PROPOSAL]=本設計の案（lead-architect の判定待ち）／ [TARGET]・[ASSUMPTION]=根拠のない値

---

## 0. 確認した実物（[FACT]）

| 対象 | 確認した内容 |
|---|---|
| `firestore.rules:215-222` | `validProject` の `hasOnly` に `consult`・`schedule`・`sitemap`（任意・map）。`design` は無い |
| `firestore.rules:364` | `projCreateOk` は作成時に `['consult','schedule','sitemap']` を禁止 |
| `firestore.rules:322-328` | `apprCreateOk` は kind で振り分け（requirements / schedule / sitemap、他は false） |
| `firestore.rules:464-467` | 案件の update は分岐を OR で後ろに足す型（`siteProjOk` が最後） |
| `firestore.rules:487-490` | `aiDrafts/{did}`: get/list は admin・担当、クライアント書き込みは全員 false（`aiDrafts/design` も自動的に同じ） |
| `firestore.rules:526-530` | `sitemapVersions/{vid}`: get は admin・担当・お客様（全版）、書き込みは全員 false |
| `firestore.rules:830-900` | サイトマップの状態遷移（`siteAfroMove`・`siteApproveMove` 6 キー・`siteClientLog`/`siteProxyLog` の `contentHash` 照合 `siteHashOk`） |
| `firestore.rules:564` | 要件定義書の approve の記録は `answers`・`proposal` の写しを持つ（不変） |
| `firestore.rules:726-738` | スケジュール internal は Rules で `editSeq == b.editSeq + 1` の楽観的排他（本設計の回答の保存の型） |
| `firestore.rules:73,219` | `accent` は 8 色の列挙 `accentOptions()` のどれか（Rules で強制）→ PLAN X-12「不正な色」は live では起きない。空も不可 |
| `firestore.rules:76-79` ・ `src/features/requirements/validation.ts:5-6` | 回答の文字数は text 120・longtext 600（`MAX_TEXT`・`MAX_LONGTEXT`）。PLAN §7 の 200/1,000 [ASSUMPTION] は**この値に直す** |
| `functions/src/sitemap/submit.ts:52-98` | submit は 1 TX で版文書 `create`＋承認記録 `create`＋要約 requested。2 回目は WARN `sitemap.submit.duplicate` |
| `functions/src/ai/sitemapTask.ts:163-183` | AI の入力は承認の写し `approvals/{requirements.approvalId}` の `proposal`・`answers` から読む |
| `functions/src/ai/quota.ts:56-64,47-53` | `QuotaScope = 'requirements'\|'sitemap'`、利用者の鍵 `sitemap:{day}:{uid}`。`readUsage` は byUid の全鍵を写す（他 scope の鍵が消えない） |
| `functions/src/ai/quota.ts:9` | 「aiUsage に新しい項目を足さない」（merge:false の書き戻し） |
| `src/live/model.ts:337-340` | `approvalKindOf` は未知の kind を `'unknown'` と読む（要件定義と誤表示しない。`'design'` は足す必要あり） |
| `src/features/design/designContext.ts:159-205` | `designContextOf` は純関数。サイトマップ未作成なら `sitemapFor(projectId)`（業種の見本）へ落ちる＝**live では使えない分岐** |
| `src/features/design/designContext.ts:180-202` | `mood`・`brandNote` はデザイン要件定義の回答そのもの（q-image・q-brand）。`sub` に mood を埋める |
| `src/features/design/DesignStudioPage.tsx:283-284` | `brandNote`・`mood` はスタジオ（社内）だけに出る。previews は使わない（`previews/*` に `ctx.mood`・`ctx.brandNote` の参照 0 件＝Grep） |
| `src/data/designs.ts:32` | 出す案は固定 `['minimal','creative','premium']` |
| `src/store/reducer.ts:479-494` | demo はお客様の選択を承認前に `selectDesign` で保存 |
| Grep `AI_DRAFT_PURGE_TARGETS` | 実装 0 件（SMD §7 の段 2 は未実装）。デザインは同じ関数の対象に**足す予定**として書く |

---

## 1. 結論

### 1.1 Source of Truth と重複の分類

| データ | 正 | 複製（4 分類） | 同期 |
|---|---|---|---|
| 状態・版・採用した案・承認の印 | `projects/{pid}.design`（要約） | なし | — |
| デザイン要件定義の回答 | `projects/{pid}/design/requirements` | なし | — |
| 作業中の AI 文言（反映済み） | `projects/{pid}/design/internal.aiCopy` | `aiDrafts/design.generated` の **Historical Snapshot**（AI が何を出したか。期限で削除） | 生成成功の TX で写す |
| 規則の文言（AI なし） | **保存しない**（共用の純関数で毎回計算） | — | — |
| お客様に出した版 N（3 案を描く値すべて） | `projects/{pid}/designVersions/r{N}`（**不変**） | 案件・サイトマップ版・要件定義の写し・回答・AI 文言の **Historical Snapshot**（C-04。元が後で変わっても追従しない） | submit の TX でだけ作る |
| 承認の対象の証明 | `approvals/design-r{N}-{action}` の `contentHash`＋`variant` | 版文書の**ハッシュだけ**（中身は写さない。SMD D-3 と同じ） | create のみ |
| 前提のサイトマップ | `sitemapVersions/r{approvedRevision}` | 要約 `design.sitemapRevision` は**参照（版番号）だけ** | submit で固定 |
| 案件の AI 上限（日/月） | `aiDrafts/design.quota`（別枠） | — | — |
| 利用者の日・全体の月・費用 | `aiUsage/{yyyymm}`（共用。鍵 `design:{day}:{uid}`） | — | — |

- 「どの分類か言えない複製」は無い。お客様の承認前の選択は**どこにも保存しない**（OQ-S4。画面の state だけ）。選択は承認の記録 `variant` と要約 `selected` にだけ残る

### 1.2 型（サイトマップ）との違い（[DECISION] data-backend-architect。lead-architect の Review 対象）

| # | 内容 | 理由 |
|---|---|---|
| **E-1** | **r3（[DECISION] lead-architect 2026-11-29。G1 不合格の fallback ③）: デザインのクライアント発の書き込みはすべて callable（Admin SDK・TX 内のスナップショットで認可。`functions/src/sitemap/*` と同じ型）**。回答の保存 `saveDesignAnswers`（サイトマップ `saveSitemapEdits` と同じ）・版の作成 `submitDesign`・状態遷移 `transitionDesign`（withdraw／approve／proxyApprove／reopen）。AI 結果は worker。Rules はデザインの書き込みを**全員拒否**（`design/*`・`designVersions/*`・approvals kind `'design'`・案件の `design` 要約）し、読み取り（DS-1・E-5）だけを持つ | G1 の実測（§4）: 回答の保存 650 式（合格線 300）・お客様の承認の projects 側 800（余裕 15%）・代理 850。projects 側の費用は**先に評価される既存 4 分岐（projUpdateOk・consultOk・schedProjOk・siteProjOk）で決まり**、順の入れ替えは禁止（Q-2・DS-20）なので ② では下がらない。認可は弱めずに callable へ移す（§3.2 の対応表）。旧 E-1（回答は Rules・遷移は Rules）は**廃止**（r2 まで） |
| **E-2** | **規則の文言は保存しない**。submit で、サーバーが `designContextOf` 相当の共用純関数を記録から計算し、AI 文言（選んだとき）を重ねて版へ固定する | 規則の値は記録から決定的に作れる（同期の要らない複製を作らない）。スタジオの下書き表示も同じ純関数をクライアントで使う＝表示と依頼の中身が一致 |
| **E-3** | 版文書は**案ごとに描画値を解決済み**で持つ（`variants.{id}.ctx`＝`copyFor` を畳み込んだ `DesignContext`、`variants.{id}.meta`＝`personalize` 済みの案）。描画時に規則を通さない | C-04・AC-17（承認後に色・サイト名・サイトマップを変えても同じ見た目）。templates は `ctx` を props で受ける（`DeviceFrame.tsx:31-32` の ctx。OQ-I4 で確認） |
| **E-4** | 版文書に `templateVersion` を持つ | 見た目＝版の中身×テンプレートのコード（PLAN §6・OQ-I3）。運用は §9.3 |
| **E-5** | お客様が読める版は **依頼中の版と承認済みの版だけ**（取り下げた版は読めない） | AC-02。サイトマップ（全版を get 可 `firestore.rules:527`）より狭い |
| **E-6** | 承認（本人・代理）の **callable `transitionDesign` が TX 内の案件スナップショットで**サイトマップの前提を検査: `p.sitemap.status == 'approved' && p.sitemap.approvedRevision == p.design.sitemapRevision`（違えば `failed-precondition: sitemap-not-approved`／`sitemap-version-mismatch`）。取り下げ・やり直しには掛けない（r3。r2 までは Rules） | C-03・X-7・AC-15。案件文書の値なので追加の読み取りなし。サイトマップ側の Rules・callable は変えない（OQ-S8） |
| **E-7** | submit の入力で **文言の出所を明示**（`copy: 'ai' \| 'rule'`）。`'ai'` は AI 文言の前提（サイトマップ版・要件定義の版・回答の連番）が今と同じときだけ通す | AI 文言の前提が古いとき黙って規則へ落とさない（AiBadge の虚偽表示 C-02 を防ぎ、無音の切り替えを作らない） |

---

## 2. 文書と項目

### 2.1 `projects/{pid}.design`（要約。任意マップ。お客様も読める＝案件文書）

| Field | Type | 書く経路 | 制約 |
|---|---|---|---|
| status | `'draft'\|'requested'\|'approved'`（キー無し＝none） | submit: `submitDesign` ／ withdraw・approve・proxyApprove・reopen: `transitionDesign`（すべて Admin SDK。**クライアントは書けない**＝Rules の既存分岐の `hasOnly` に `design` が無い） | §5 の遷移だけ |
| revision | int | submit で +1（初回 1。≦50） | 版・承認記録の ID の世代 |
| requestedAt | ts | submit | — |
| contentHash | string（hex 64） | submit | `== designVersions/r{revision}.contentHash` |
| sitemapRevision | int | submit | 依頼した版の前提＝その時の `sitemap.approvedRevision`（E-6） |
| approvedRevision / approvedAt / approvedBy / approvalId | int / ts / uid / string | approve | サイトマップの 6 キーと同じ |
| approvedVia | `'proxy'` | 代理だけ | 本人の承認では持たない |
| **selected** | `'minimal'\|'creative'\|'premium'` | approve | `== 承認記録.variant`・版の `offered` の中 |

- **none → requested は submit が要約を作る**（サイトマップのような「作成」の段が無い。回答の保存 `saveDesignAnswers` は要約を作らない＝案件文書に触れない）
- 要約を書くのは Admin SDK だけ。段 0 の `validProject` は `design` キー（map）を受け入れたまま（基本情報・アーカイブ・アサインの編集が `design` を持つ案件でも通る＝AC-31）
- やり直し（reopen）は status だけ draft へ。`approvedRevision`・`selected` は残す（前回承認の版を「調整中」の下でお客様に出すため）。次の approve で上書き
- 「承認後にサイトマップが変わった」（X-8・AC-16）は**保存しない**: 画面が `design.status=='approved' && (sitemap.status!='approved' || sitemap.approvedRevision != design.sitemapRevision)` で判定（派生値。複製を作らない）

### 2.2 `projects/{pid}/design/requirements`（デザイン要件定義。admin・担当だけ。お客様不可）

| Field | Type | 制約（r3: **`saveDesignAnswers` が TX 内で検査・決定**。クライアントは書けない） |
|---|---|---|
| schemaVersion | int | 1 |
| answers | map | キーは 6 問だけ。text（q-image・q-brand・q-design-media）1〜120・longtext（q-design-dislike・q-design-ref・q-design-sp）1〜600。文字の規則は要件定義書の Rules（`reMaxText`・`reMaxLongtext`）と同じ判定＋制御文字・向き制御（`reNoteControl` と同じ範囲）を拒否。**共用の純関数 `validateDesignAnswers`（`src/shared/ai/designAnswers.ts`）**。空にする＝キーを消す（空文字は拒否） |
| answerMeta | map `{qid: {at, byUid}}` | **サーバーが決める**: 保存前の answers と比べて変わった質問だけ `{at: TX の時刻, byUid: caller.uid}`、消した質問は meta も消す。キーは常に `answers` のキーと同じ |
| editSeq | int | 文書なし＝0。保存ごとに +1（入力 `baseEditSeq` が今の値と違えば `aborted: conflict`。X-5） |
| savedByName | string | **サーバーが `accounts/{uid}.name` を書く**（入力で受け取らない） |
| updatedAt / updatedBy | ts / uid | サーバー |

- `owner: 'client'`（`designRequirements.ts:13-18`）は使わない（C-09）。A がそろったかは**サーバーが submit・AI 依頼の TX でこの文書から判定**（`designBlockers` と同じ規則の共用関数。クライアント申告を使わない）

### 2.3 `projects/{pid}/design/internal`（作業中の AI 文言。admin・担当だけ。書き込みは worker だけ）

| Field | 内容 |
|---|---|
| schemaVersion | 1 |
| aiCopy | LIVE_DESIGN_AI §3 の**検査・正規化済み**の文言（案×画面）。無ければキー無し |
| basis | `{sitemapRevision, sitemapContentHash, reqRevision, answersSeq}`（生成時の前提） |
| aiRequestId / promptVersion / model | 最後に反映した生成 |
| updatedAt / updatedBy | サーバー |

- 手で文言を直す機能は無い（OQ-S9）ので、クライアントの書き込み経路は無い
- 文書が無い＝AI 文言なし。下書きの表示と submit は規則の文言（E-2）

### 2.4 `projects/{pid}/designVersions/r{N}`（お客様に出した版。不変）

| Field | 内容 |
|---|---|
| schemaVersion・revision（== N） | — |
| templateVersion | 例 `'dsg-tpl@1'`（共用モジュールの定数。§9.3） |
| offered | `['minimal','creative','premium']`（`OFFERED_DESIGN_IDS` の写し） |
| variants.{id}.meta | `{label, name, tagline, description, palette[4], fonts}`（`personalize` 済み）。**score は入れない**（ポータルに出さない。C-06） |
| variants.{id}.ctx | `DesignContext` を解決した値（`copyFor` を畳み込み、`variantCopy` は持たない）: siteName・logo・domain・nav・ctaLabel・ctaShort・eyebrow・headline[]・sub・display[3]・strip・accent・highlights[]・listTitle・items[]・coffee:false・footer・pages[0..1]。**`mood`・`brandNote` は入れない**（回答そのもの＝AC-03） |
| copySource | `'ai'\|'rule'`（AiBadge と「AI が」の文言はこれが `'ai'` のときだけ＝OQ-S2・AC-28） |
| basis | `{sitemapRevision, sitemapContentHash, reqRevision, answersSeq, aiRequestId?, promptVersion?}` |
| contentHash | `sha256(canonicalJSON({templateVersion, offered, variants, copySource}))`（`canonicalJson`・`sha256Hex` を共用。純関数 1 か所） |
| submittedAt / submittedBy | サーバー |

- **書く項目は allowlist の純関数 `toDesignVersion()` だけで組む**（単体テストで `mood`・`brandNote`・answers・editSeq・lastError・usage・score が入らないこと＝AC-03）
- 大きさ [INFERENCE]: 1 案 ctx 約 1.5〜3KB（文言 約 600〜900 字×UTF-8 3B＋キー）× 3 ＋ meta → **約 6〜12KB**。最悪（全欄上限＝AI §3.2）でも 25KB 未満（1 MiB の 3%）→ Storage 不要（PLAN §6 の見込みと同じ）
- 読み取り（E-5）: admin・担当は get/list、お客様は get で `vid == 'r'+revision かつ status ∈ {requested, approved}` または `vid == 'r'+approvedRevision`

### 2.5 `approvals/design-r{N}-{action}`（既存コレクション・追記のみ）

共通: `schemaVersion:1, kind:'design', action, revision, side, actorUid, actorName, actorEmail, at, actorRole?`（`schedLogBase()` と同じ）

| action | 経路 | 追加の項目 | 照合 |
|---|---|---|---|
| submit | `submitDesign` | `contentHash`・`copySource`・`sitemapRevision` | 同じ TX で版文書と要約 |
| withdraw | `transitionDesign` | `note`（必須 1〜200。`schedNoteOk` と同じ判定） | 要約 requested → draft |
| approve（本人） | `transitionDesign` | `contentHash`・**`variant`** | TX で読んだ版 `r{rev}` の `contentHash` と入力・要約の 3 者一致・`variant in 版.offered`・要約 `selected = variant` をサーバーが書く・side `'client'`（caller が案件のお客様のときだけ）・proxy なし・E-6 |
| approve（代理） | `transitionDesign`（action `proxyApprove`） | 同上＋`proxy:true`・`note`・`actorRole:'admin'`（サーバーが付ける） | 同上＋要約 `approvedVia:'proxy'` |
| reopen | `transitionDesign` | `note`（必須） | 要約 approved → draft |

- actor*（uid・名前・メール・役割）・`side`・`at` は**サーバーがトークンと `accounts` から決める**（入力で受け取らない）

- **ID が冪等キー**（AC-13）。次に同じ操作をする場面（取り下げ後・やり直し後の再依頼）は必ず revision が上がる → 世代は revision で足りる（SMD §2.4 と同じ）
- Rules の `apprCreateOk` は段 0 の行 `: k == 'design' ? false` を**そのまま残す**（r3。`dsgnApprOk` は作らない）。書くのは Admin SDK だけ。読み取りは既存の `canRead(pid)`（お客様も履歴で note を読む＝「この理由はお客様に見えます」）

### 2.6 `projects/{pid}/aiDrafts/design`（Rules は既存の `aiDrafts/{did}` のまま）

| Field | 内容 |
|---|---|
| state / job / quota / usage / lastError / inputHash / configHash | `aiDrafts/sitemap` と同じ形（SMD §7）。job に `{sitemapRevision, sitemapContentHash, reqRevision, approvalId, answersSeq, replaceCopy}` を足す（fencing の照合値） |
| generated | 検査済みの文言＋`origin{promptVersion, model}`＋`notes`＋`flags`＋`applied`（モデルの生テキストは保存しない） |
| generatedAt | 削除ジョブの検索キー（§8） |

---

## 3. 書き込み経路

### 3.1 callable（すべて `asia-northeast1`・Secret なし・`authz.ts` を共用）

| 関数 | 入力 | TX で読む | TX で書く | 主な拒否 |
|---|---|---|---|---|
| **`saveDesignAnswers`**（r3） | `{projectId, baseEditSeq:int, answers:{qid: string}}`（strictInput。answers は丸ごと置換） | accounts・案件・`design/requirements` | `design/requirements`（answers・answerMeta（変えた質問だけ）・editSeq+1・savedByName・updatedAt/By） | 未ログイン・role none・お客様・担当外の開発者 → `permission-denied`・archived・要約 status ∉ {none, draft}（`state`）・`baseEditSeq ≠ editSeq` → `aborted: conflict`・未知の qid／文字数・空文字・制御文字・向き制御 → `invalid-argument {field:'answers', count}`。要件定義書の状態は問わない（r2 と同じ）。AI 実行中は止めない（worker が editSeq で反映を止める） |
| **`transitionDesign`**（r3） | `{projectId, action:'withdraw'\|'reopen'\|'approve'\|'proxyApprove', revision:int, contentHash?, variant?, note?}`（action ごとの strictInput。approve＝`contentHash`・`variant` 必須・note 不可／proxyApprove＝`contentHash`・`variant`・`note` 必須／withdraw・reopen＝`note` 必須・他不可） | accounts・案件・`designVersions/r{revision}`（approve 系）・`approvals/design-r{revision}-{action}` | 案件の要約（§2.1 の差分だけ）・承認記録 `create()`（§2.5） | 認可（§3.2）・archived・`requirements.status ≠ approved`・`revision ≠ 要約.revision` → `aborted: conflict`・状態（withdraw: requested だけ／approve 系: requested だけ／reopen: approved だけ）・hash 不一致 → `aborted: conflict`・`variant ∉ offered` → `invalid-argument`・E-6・note の文字（1〜200・制御／向き制御）。**同じ ID の記録が既にある**: 同じ内容（action・revision・hash・variant・actor）なら成功＋WARN `design.transition.duplicate {projectId, revision, action}`、違えば `aborted: conflict` |
| `submitDesign` | `{projectId, expectRevision, baseAnswersSeq, copy:'ai'\|'rule'}` | accounts・案件・`design/requirements`・`design/internal`・`aiDrafts/design`・`approvals/{requirements.approvalId}`・`sitemapVersions/r{sitemap.approvedRevision}` | 版 r{N+1}（`create`）・承認 submit（`create`）・要約（requested・revision・requestedAt・contentHash・sitemapRevision） | archived・要件定義書 ≠ approved・**サイトマップ ≠ approved**・サイトマップ版が無い／ハッシュ不一致・status ∉ {none, draft}・AI 実行中・A 未完（`details.count`）・`baseAnswersSeq ≠ editSeq` / `expectRevision ≠ revision` → `aborted: conflict`・`copy:'ai'` で aiCopy 無し／basis ≠ 今 → `failed-precondition: ai-copy-stale`・N > 50 |
| `requestDesignCopy` | `{projectId, requestId(UUID v4), regenerate?, replaceCopy?, confirmReplace?}` | 案件・accounts・`design/*`・`aiDrafts/design`・aiUsage・承認の写し・サイトマップ版 | `aiDrafts/design`（job・quota）・aiUsage | `AI_DESIGN_MODE`・allowlist・前提（submit と同じ＋status ∈ {none,draft}）・A 未完・実行中・aiCopy があるのに `replaceCopy`/`confirmReplace` 無し・上限（`requestSitemapDraft` と同じ順序 `sitemapRequest.ts:82-168`）。**`failed-precondition` の `details.reason`**（`designRequest.ts` の `DesignCopyReason`）: `ai-disabled`（フラグ off は入力より先）・`archived`・`req-not-approved`・`sitemap-not-approved`・`sitemap-version-mismatch`（要約の contentHash と版が違う・版が無い）・`state`・`job-running`・`design-req-incomplete`（`details.count`＝A の未回答数）・`copy-exists`（作業中の aiCopy があり `replaceCopy` 無し）・`confirm-replace-required`（`replaceCopy` だけで `confirmReplace` 無し） |
| `generateDesignCopyTask`（onTaskDispatched） | `{projectId, requestId}` | 同上 | 成功の TX（fencing）: `aiDrafts/design`（generated・usage・job idle）・`design/internal`（aiCopy・basis）・aiUsage（費用） | job が自分でない・lease 切れ・前提（サイトマップ版・要件定義の版・status・archived）が job と違う → 捨てる＋返金。**回答の `editSeq` が job と違う → generated は残し internal は変えない（`applied:false`。'kept'）**。`lastError.code`（種別だけ）: `ai-lease-expired`・`ai-precondition-changed`・**`ai-actor-revoked`（依頼者が無効・役割の変更・担当から外れた。開始時なら AI を呼ばず返金、書き込み時なら結果を捨てて返金＋費用）**・`ai-feature-disabled`・`ai-config-missing`・**`ai-names-unavailable`（既知名の出所が読めない。AI を呼ばず返金。callable は積まずに unavailable。AI_SEND_REDACTION_POLICY.md §8）**・`ai-config`・`ai-internal`・`ai-{schema\|refusal\|max_tokens\|timeout\|rate_limited\|upstream}`（AI の失敗は返金しない） |

- **submit の冪等**: 2 回目（要約 requested・`revision == expectRevision+1`・回答の editSeq 同じ・再計算したハッシュが版と同じ）は同じ結果を返し **WARN `design.submit.duplicate {projectId, revision}`**（無音にしない。`submit.ts:66-73` の型）
- 版の中身はサーバーが記録から組む（E-2）。**クライアントから本文・色・ページを受け取らない**（AC-20 と同じ原則を submit にも）
- 外部 API（Anthropic）は TX の外（worker の処理中）。TX の後に enqueue、enqueue 失敗は返金して `unavailable`（`sitemapRequest.ts:184-197`）
- 共通（4 本）: `callableOpts`（App Check・CORS）は `functions/src/sitemap/index.ts:13` と同じ。`resolveCaller`（`functions/src/ai/authz.ts:25`）で役割を決め、**案件・accounts は TX の中で読み直して判定**（担当解除・アーカイブ・お客様の案件の付け替えが TX と交差しても古い値で通さない）。`authz.ts` は変えない（お客様の判定 `assertProjectClient` は `functions/src/design/common.ts` に置く）。ログと details は種別だけ（DS-22）

### 3.2 Rules から callable へ移した検査（r3。認可を弱めない対応表。各行に名前つきテスト＝IMPL §4 U-F1）

| r2 で Rules にあった検査 | r3 の置き場（TX 内） | テスト名（`tests/functions/design-*.test.mjs`） |
|---|---|---|
| 担当（admin・アサインされた開発者だけ。お客様・担当外・協力会社は不可） | save・withdraw・reopen: `assertCanEdit`（`authz.ts:54`） | `authz matrix save/withdraw/reopen (DT-01/DT-02)` |
| お客様本人（`clientOf(pid)` = role client かつ `accounts.projectId == pid`） | approve: `assertProjectClient`（accounts を TX で読む） | `authz matrix approve: other project client / developer / admin denied` |
| 代理は admin だけ・`actorRole:'admin'`・`proxy:true`・`approvedVia:'proxy'` | proxyApprove: role admin（担当外の admin も可＝既存の代理と同じ） | `proxyApprove by developer/client denied`・`proxy fields forced by server` |
| 代理の note（1〜200・`reNoteControl` の範囲を拒否） | proxyApprove・withdraw・reopen | `note empty/201/C0/U+202E rejected` |
| archived（事前事後） | 全 action・save（TX の案件。TX の書き込みは archived を変えない＝事後も同じ） | `archived blocks save/transition` |
| E-6 サイトマップの前提 | approve・proxyApprove | `E-6 sitemap draft / revision mismatch rejected` |
| `contentHash == 版.contentHash == 要約.contentHash`・revision の一致 | approve・proxyApprove | `stale hash/revision → conflict (X-6)` |
| `variant in 版.offered`・`selected == variant` | approve・proxyApprove（selected はサーバーが書く） | `variant not offered / missing rejected`・`selected written from variant` |
| 要約の差分の allowlist（7 キー・取り下げ／やり直しは status だけ） | 全 action（サーバーが書くキーを定数で持つ） | `summary diff allowlist per action` |
| kind・ID 接頭辞（`design-r{N}-{action}`）・submit をクライアントから作れない | ID はサーバーが組む。Rules は kind design を全拒否のまま | `client cannot create kind design (rules)`・`id built by server` |
| editSeq（+1・競合） | save | `baseEditSeq stale → conflict`・`2 tabs: later save conflict` |
| answerMeta の `{at, byUid}`・`hasOnly(answers.keys())` | save（サーバーが決める） | `answerMeta set only for changed qids, byUid = caller`・`removed qid drops meta` |
| savedByName == accounts.name | save（サーバーが書く） | `savedByName from accounts, input ignored/rejected` |
| 6 問・文字数・制御文字・向き制御 | save（`validateDesignAnswers`） | `answers 121/601/empty/C0/U+202E/unknown qid rejected`・`validator same outcomes as requirements Rules table` |
| 回答の保存中ゲート（none・draft だけ） | save | `save in requested/approved rejected (AC-08/AC-12)` |
| 二重承認（同じ ID）= 1 件 | 全 action（`create()` と既存記録の照合） | `duplicate approve → one record + WARN` |


### 3.3 Rules（r3: 読み取りだけ。デザインの書き込みはクライアント全員拒否）。実装は database-engineer

| パス | get / list | create / update / delete |
|---|---|---|
| `design/{sid}` | `sid in ['requirements','internal'] && (isAdmin() \|\| assigned(pid))`（お客様は不可＝DS-1） | **すべて false**（段 0 のまま。書くのは `saveDesignAnswers`・worker） |
| `designVersions/{vid}` | get: admin・担当・お客様（E-5 の式）／ list: admin・担当 | **すべて false**（書くのは `submitDesign` の `create()` だけ） |
| `projects/{pid}` の `design` 要約 | 既存の案件の読み取り | **どの分岐も変えない**（`dsgnProjOk` は作らない）。段 0 の `validProject` は `design` キー（map）を受け入れ、既存分岐の `ch.hasOnly` に `design` が無い＝クライアントは要約を変えられない |
| `approvals`（kind `'design'`） | 既存（`canRead(pid)`） | **段 0 の `: k == 'design' ? false` を残す** |

- 段 1 の Rules の差分は **`design/{sid}`・`designVersions/{vid}` の `allow read` の 2 か所だけ**（r2 の `dsgnReqOk`・`dsgnProjOk`・`dsgnApprOk` と `<GENERATED:design>` は作らない）。projects 側の評価の費用は増えない

---

## 4. Rules の式（G1）— r2 の見積・実測と r3 の判断

### 4.1 実測（[FACT] 2026-11-29。U1-1 の下書き a0f706c・ブランチ `feat/live-design-u11`・`npm run test:rules`（1283/1288）の `[measure] G1-design` 行。方法は `adminRights.test.mjs` TEST-09（pad10＝約 50 式を何個足せるか）。上限 1,000 式）

| 経路 | r2 の見積 [INFERENCE] | 実測の消費 | 余裕 | 合格線 | 判定 |
|---|---|---|---|---|---|
| 回答の保存（`design/requirements`: `dsgnReqOk`） | 120〜170 | **約 650**（pad10 6 個） | 30% | ≦ 300 | **不合格** |
| お客様の承認（projects: `dsgnProjOk`） | 約 700 | **約 800**（pad10 3 個） | **15%** | ≦ 800・余裕 20% | **不合格**（余裕） |
| お客様の承認（approvals: `dsgnApprOk`） | 約 400 | 約 400（11 個） | 55% | 同上 | 合格 |
| 代理承認（projects） | 約 750 | **約 850**（2 個） | **10%** | 同上 | **不合格** |
| 代理承認（approvals） | 約 450 | 約 450（10 個） | 50% | 同上 | 合格 |
| 取り下げ（projects ／ approvals） | 約 650 ／ 300 | 約 750 ／ 350 | 20% ／ 60% | 同上 | 合格（境界） |
| やり直し（projects ／ approvals） | 約 650 ／ 300 | 約 750 ／ 300 | 20% ／ 65% | 同上 | 合格（境界） |

- `exists` の残りはどの経路も 6 以上（参照の上限は問題ではない）
- 見積が外れた理由 [INFERENCE: 実測と分岐の並びから]: projects の update は**先に評価される既存 4 分岐（projUpdateOk・consultOk・schedProjOk・siteProjOk）が落ちるまでの式**が費用の大半で、デザインの分岐の中身ではない。回答の保存は `ansText` の正規表現と answerMeta の diff の評価が見積より重い

### 4.2 判断（[DECISION] lead-architect 2026-11-29。IMPL Q-2 の止める規則どおり）

- fallback ①（分岐の順の入れ替え）は禁止（Q-2・DS-20）。**② は projects 側を下げられない**（定数比較で減るのは approvals 側の式。projects 側の費用は既存 4 分岐で決まる）→ **③ を採る**
- ③ の範囲は**承認だけでなく、デザインのクライアント発の書き込みすべて**（回答の保存も 650 で不合格のため）: `saveDesignAnswers`・`submitDesign`・`transitionDesign`（§3.1）。Rules は書き込みを全拒否し読み取りだけ（§3.3）
- 認可は弱めない: r2 の Rules の検査は全部 callable の TX へ移し、行ごとに名前つきテスト（§3.2）
- r3 の Rules は projects・approvals の分岐を足さないので、**既存の TEST-09 PATHS（スケジュール 8・サイトマップ 4）の k が段 0 から変わらないこと**を再計測して記録する（IMPL §5）。デザインの G1 の行は「書き込み経路なし」と記録する
- 失ったもの: お客様の承認が「本人のトークンで Rules を通った書き込み」ではなくなる。代わりに callable が本人のトークン（`resolveCaller`）と TX 内の accounts で本人を確認し、actor* と side をサーバーが付ける（サイトマップの `submitSitemap` と同じ証跡の作り方）

## 5. 遷移と TX 境界

| 遷移 | 経路 | 書く文書（1 TX） | Write | 途中失敗 |
|---|---|---|---|---|
| 回答の保存（none/draft） | `saveDesignAnswers` | `design/requirements` | 1 | 競合は TX 内の editSeq で `aborted: conflict` → 「他の人が変更しました。最新を読み込みました」（X-5） |
| AI 文言（none/draft） | worker の成功 TX | aiDrafts・internal・aiUsage | 3 | 失敗なら何も置かず `lastError`（X-1）。既存の aiCopy は残る（AC-27） |
| none/draft → requested | callable | 版・承認 submit・案件 | 3 | `create()` が既存で失敗 → 全体失敗（重複版を作らない） |
| requested → draft | `transitionDesign` withdraw | 案件・承認 withdraw | 2 | 1 TX（要約と記録を同時に。片方だけ書かれない） |
| requested → approved | `transitionDesign` approve／proxyApprove | 案件・承認 approve | 2 | 取り下げとは TX 内の status（requested）の取り合いで一方だけ（Firestore の TX の再試行で後の方が `state`）。古い画面は hash・revision で拒否（X-6） |
| approved → draft | `transitionDesign` reopen | 案件・承認 reopen | 2 | 回答・aiCopy はそのまま（編集を再開できる） |

**サイトマップの再計画との関係（C-03）**

| サイトマップの出来事 | デザイン draft | requested | approved |
|---|---|---|---|
| approved → draft（再計画） | 回答の保存は可。AI 依頼・submit は拒否（`sitemap-not-approved`） | お客様の承認は Rules で拒否（E-6）。画面は承認ボタンを出さず「サイトマップを調整中です」。取り下げは可 | 変わらない。アフロ側に注記（§2.1 の派生判定） |
| 再承認で版が変わった | aiCopy.basis ≠ 今 → 「サイトマップが更新されました」。submit は `copy:'rule'` か作り直し（E-7）。ナビ・2 画面目は新しい版から規則で組む | 依頼中の版の `sitemapRevision` ≠ 今 → 承認は拒否のまま。取り下げ → 再依頼で新しい版から | 注記のまま。やり直すかは人が決める（OQ-S8） |

## 6. 画面の Read / Write 見積（Confidence: LOW・未計測）

| 画面・操作 | 読む | Read | Write |
|---|---|---|---|
| デザイン要件定義（P-1） | `design/requirements`（リスナー 1）＋案件（既存の購読） | 1＋変更ごと 1 | — |
| 回答の保存 1 回（1 秒以上まとめる） | callable の TX: accounts・案件・`design/requirements`（＋`resolveCaller` の accounts 1） | 4 | 1 |
| デザインスタジオ（P-2） | `design/requirements`・`design/internal`・`aiDrafts/design`（リスナー 3。離脱で解除）＋`sitemapVersions/r{approvedRevision}` 1＋承認の写し 1＋依頼中・承認済みの版 1 | 6 | — |
| AI 依頼 | callable TX 約 8 ＋ worker 約 12 | 約 20 | 4 |
| 承認の依頼 | callable TX 7 | 7 | 3 |
| ポータル（P-3・P-4） | 版文書 1〜2（要約の revision / approvedRevision で決める）＋案件 | 1〜2 | — |
| お客様の承認 | callable の TX: accounts 2・案件・版・承認記録 | 約 5 | 2 |
| 一覧・ダッシュボード | `projects` の購読だけ（`design.status`） | **0** | — |

- 1 案件（回答 6 問 × 数回の保存 約 50 回・AI 3 回・依頼 2 回）で Read 約 400・Write 約 70 [INFERENCE] → サイトマップ（Read 約 5,000）より 1 桁小さい。Firestore 無料枠の内
- callable の呼び出し（r3）: 1 案件 約 60 回（保存 約 50・遷移 数回・依頼 2）[INFERENCE]。Functions の無料枠（200 万回/月）の内。継続費用は増えない。自動保存はコールドスタート（minInstances 0）で数秒かかりうる → サイトマップの `saveSitemapEdits` と同じ（1 秒以上まとめる・送信中は次を待つ・競合は editSeq）
- 転送量: 版文書 最悪 25KB × 開くたび。ポータルで 2 版を開いても 50KB。Listener の総量は小さい

## 7. Index

- **新規なし**（すべて文書 ID の get。approvals の履歴は既存の `orderBy('at','desc') limit(500)`）
- 段 2（§8 の削除ジョブ）: サイトマップと同じコレクショングループの `generatedAt` の Index を**共用**（対象の定数に `'design'` を足すだけ。SMD §6・UK-3。エミュレータの緑を根拠にしない）

## 8. Lifecycle（保持・削除）

> **2026-11-30 変更（lead-architect N-7）**: 削除の条件は「承認済みかつ approvedAt から N 日」ではなく **「generatedAt から N 日」だけ**。駆動・対象・保持日数の正は [`AI_DRAFT_PURGE.md`](AI_DRAFT_PURGE.md)（本節の旧記述は経緯として残す）。

| データ | 保持 | 駆動部 |
|---|---|---|
| 要約・回答・internal・版・承認記録 | 案件と同じ（Retain。delete は Rules で全員 false） | — |
| `aiDrafts/design.generated` | **期限で削除**（日数は LEGAL。案 90 日＝サイトマップと同じ） | SMD §7 の `purgeAiDraftOutputs`（未実装）の `AI_DRAFT_PURGE_TARGETS` に `'design'` を足す。条件は「`generatedAt` ≦ 今 − 日数 かつ 要約 `design.status=='approved'` かつ `approvedAt` ≦ 今 − 日数」。job・quota・usage・internal・版は残す |
| `design/internal.aiCopy` | Retain（版に固定済みの値と同じ。やり直しで再利用） | — |

- **完了条件（配線）**: Scheduler の登録 1 件・`AI_DRAFT_PURGE_TARGETS` に `'design'` が入っている（Grep の file:line）・時刻を進めるテスト（qa）・`deploy-firebase.mjs` の `AI_DESIGN_MODE=on` の関門に「法務の記録（`AI-SCOPE: design`）**かつ** 削除関数がデプロイ済み」
- [UNKNOWN] 承認されないまま放置された案件の generated は消えない（サイトマップと同じ条件。法務で「未承認も N 日」となれば条件を変える）

## 9. Migration とリリースの段

### 9.1 段（RUNBOOK 0.51.0 の順）

| 段 | 出す順 | 中身 | Rollback |
|---|---|---|---|
| **0** | Rules → Hosting（**専用コミット**） | Rules: `validProject` の `hasOnly` に `'design'`＋`(!has('design') \|\| d.design is map)`・`projCreateOk` の禁止に `'design'`・`design/*`・`designVersions/*` の match（全拒否）・`apprCreateOk` に `k=='design' ? false`（明示）。Hosting: `approvalKindOf` に `'design'`・履歴「トップデザイン（第 N 版）」・`keyOf` | Rules はサイトマップ段 0/1 の ruleset（今の床）へ戻せる（design のデータがまだ無い） |
| **1** | Rules → Functions → Hosting | Rules: §3.3（読み取りの 2 か所だけ。書き込みは段 0 のまま全拒否）。Functions: `saveDesignAnswers`・`submitDesign`・`transitionDesign`・`requestDesignCopy`・`generateDesignCopyTask`（AI は IMPL §9 の読み替えで `off`）。Hosting: 画面・`designAvailable` true（AC-30） | Hosting を段 0 へ → Functions の 5 関数を削除（または AI は mode off）→ Rules を段 0 へ。**段 0 より前へは戻さない**（`design` を持つ案件で旧 `validProject` が落ち、基本情報・アーカイブ・アサインが全件失敗。SMD §9 と同じ罠） |
| **2** | Functions | §8 の削除の対象に `'design'`・`on` の関門 | 関数を止める（消えた generated は戻らない） |
| `on` | 設定 | 法務の記録に `AI-SCOPE: design`（N3）＋段 2＋AI §6 の評価合格 | `internal` に戻す |

- **データ移行なし**（`design` キーの無い案件は none。バックフィルしない）。既存の approvals に kind design は無い
- **床**: 段 0 を出したら、その ruleset ID が新しい床（`docs/TODO.md` と Runbook に記録）
- 順番違い: 新 Hosting × 旧 Rules → クライアントの保存・承認は拒否（安全側）。Functions だけ先 → 版は読めない（お客様に見えない）だけで壊れない
- 戻しても文書・版・承認記録は消さない（Retain）

### 9.2 共用モジュールへの移動（OQ-I4。demo のファイルに触る）

[PROPOSAL] `designContextOf`・`copyFor`・`personalize`・`paletteFor`・`designPageOf`・`firstLevel`・`designBlockers` の本体を `src/shared/design/`（純関数。`useDemoOptional` に依存しない）へ移し、`gen-ai-shared.mjs` で functions へ写す。demo の `designContext.ts`・`designReq.ts` は**再 export だけ**（AC-32。スクリーンショット差分 0）。live 用に「サイトマップ未作成なら `sitemapFor` の見本」の分岐を**通らない**入口（版の after を必須引数にする関数）を足す（`designContext.ts:164`）。p1 の `P1_PRESET` は live では使わない（`projectId === 'p1'` の分岐。live の案件 ID は Firestore の自動 ID なので衝突しない [INFERENCE]）。判定は lead-architect

### 9.3 テンプレートの版（OQ-I3。lead-architect が決める）

[PROPOSAL] `templateVersion` は `previews/*`・`DeviceFrame` の見た目を変えるたびに上げる定数。承認済みの版の見た目を守る方法は、(a) 旧テンプレートを `templateVersion` で選べるよう残す（推奨。コードの保持だけで費用 0）／(b) 承認時のスクリーンショットを Storage に保存（Storage・生成の仕組みが要る）。v1 は (a) の規則だけを書き、テンプレートを変える PR の確認項目に「`templateVersion` を上げたか・旧版を残したか」を入れる

## 10. クライアントが決められる値（security-engineer・qa-engineer へ）

| 値 | 用途 | 安全・料金・権限・証跡 | サーバー側の正 | 偽申告テスト |
|---|---|---|---|---|
| 回答の本文 | 規則の文言・AI 入力 | **外部送信**（AI へ）・お客様に出る文言（sub に mood） | `saveDesignAnswers` の文字数・文字種の検査のみ（中身は検証不能） | T-01 |
| baseEditSeq | 競合 | 照合だけ | 文書の editSeq（TX） | T-01 |
| answerMeta・savedByName | 入力者 | 証跡（入力者） | **受け取らない**（サーバーが TX の時刻・caller.uid・accounts から書く。r3） | T-01 |
| expectRevision / baseAnswersSeq | 競合・冪等 | 照合だけ | 要約の revision・回答の editSeq | T-04 |
| `copy: 'ai'\|'rule'` | 文言の出所 | **AiBadge の真偽**（C-02） | internal.aiCopy の有無と basis の一致 | T-04 |
| 承認の revision・contentHash | 対象の版 | 古い画面の承認を止める | 要約・版文書のハッシュ | T-02 |
| **variant（承認の案）** | 採用した案 | **証跡**（次段の入力） | 版の `offered`・要約 `selected` と相互照合 | T-02 |
| action（withdraw／approve／proxyApprove／reopen） | 本人か代理か・遷移 | 証跡 | **side・proxy・actorRole・approvedVia は受け取らない**。action と TX 内の役割・accounts から サーバーが決める（r3） | T-02 |
| note | 取り下げ・代理・やり直しの理由 | 証跡 | 文字の検査のみ | T-02 |
| requestId / regenerate / replaceCopy / confirmReplace | 冪等・作り直し | **料金** | job・quota は TX 内のサーバー値 | T-05 |
| 案件の色・サイト名・ページ・要件定義の本文 | 版の中身・AI 入力 | 表示・外部送信 | **受け取らない**（サーバーが記録から読む） | T-04・T-05 |
| preview URL の `project` | 表示する案件 | **他案件の参照** | Rules の get（E-5） | T-03 |

## 11. テスト観点（qa-engineer が確認）

| # | 観点 |
|---|---|
| T-01 | `saveDesignAnswers`（r3）: 6 問以外のキー・121/601 字・空文字・answerMeta の偽の at/byUid・editSeq 飛ばし・requested/approved/archived 中・担当外・お客様 → 拒否。2 タブ同時保存で後の方が拒否 |
| T-02 | `transitionDesign`（r3）: offered 外の variant・variant なし・`selected ≠ variant`・hash 不一致・古い revision・proxy 付きの本人・クライアントの直接書き込み（Rules で kind design・要約・`design/*`・`designVersions/*` 全拒否）・**サイトマップ draft 中／approvedRevision ≠ design.sitemapRevision** → 拒否。同じ版に 2 回 → 1 件 |
| T-03 | Rules 読み取り: お客様が `design/requirements`・`design/internal`・`aiDrafts/design`・取り下げた版・他案件の版を get → 拒否。依頼中・承認済みの版は可、list は不可 |
| T-04 | submit: 版の allowlist（mood・brandNote・answers・score 無し）・ハッシュ再計算の一致・2 回目の冪等（WARN）・A 未完・サイトマップ未承認・`copy:'ai'` の stale → 拒否。**承認後に案件の accent・siteName・サイトマップを変えても版の中身が同じ**（AC-17） |
| T-05 | AI: LIVE_DESIGN_AI §10 |
| T-06 | Rules 回帰: `design` を持つ案件で基本情報・アーカイブ・アサイン・相談・スケジュール・サイトマップの全操作が通る（段 0。AC-31）。既存の G1 の k が変わらない。**G1（r3）: デザインの書き込み経路は Rules に無い。既存 PATHS の k が段 0 から変わらないことを記録** |
| T-07 | 削除（段 2）: 時刻を進めて、承認済み・期限超えの design だけ generated が消える |

## 12. 実行基盤要件（platform-engineer へ）

| 項目 | 内容 |
|---|---|
| 関数 | callable 4（`saveDesignAnswers`・`submitDesign`・`transitionDesign`・`requestDesignCopy`。Secret なし・minInstances 0）＋ worker 1（`generateDesignCopyTask`。`AI_WORKER` と同じ: maxAttempts 1・maxConcurrentDispatches 2・maxInstances 2・timeout 540s・Secret `ANTHROPIC_API_KEY` はここだけ・SA `afro-cms-ai-worker@`） |
| Queue | Cloud Tasks キュー 1（デザインの worker 用。タスク ID は requestId＝押下ごとの UUID）。**登録件数を Release GO の確認項目に** |
| 権限 | callable SA: Firestore 読み書き・Cloud Tasks enqueuer。worker SA: Firestore・Secret accessor |
| 監視 | `ai.design.request`/`ai.design.task`・`design.save`・`design.submit`・`design.transition` の status・errorCode（中身・名前を出さない）。running の lease 切れ件数。月 1 の請求突合にデザインの件数を足す（件数はログの event で数える。aiUsage に項目を足さない `quota.ts:9`） |
| 継続費用 | Firestore・Functions は無料枠の内（§6。LOW）。AI は共用枠（全体 200 回/月・$20）の内で**総額の上限は増えない**（N2） |

## 13. 作り替えの閾値・未確認

| # | 内容 | 対応 |
|---|---|---|
| TH-1 | 案件あたり版が 50 に近づく／版文書が 100KB を超える（案や画面を増やす要件） | 案・画面の数を増やす要件が来たら版を案ごとの文書に分ける |
| TH-2 | テンプレートの版が 3 つを超えて残る | (b) スクリーンショット方式へ（§9.3） |
| TH-3 | 承認記録が 500 件に近づく | `where('kind','==',…)`＋`orderBy('at')`（複合 Index。SMD TH-3） |
| UK-1 | §4 の式数 | **解決**（[FACT] 実測 2026-11-29・§4.1。③ を採用＝§4.2） |
| UK-2 | `DeviceFrame`・`previews/*` が ctx を props だけで受け取り、ストアを読まないか（E-3 の前提） | INVESTIGATION REQUIRED（OQ-I4。`DeviceFrame.tsx:31-32`） |
| UK-3 | submit と回答の保存・遷移の競合（r3: すべて callable の TX どうし） | INVESTIGATION REQUIRED（functions emulator で交差を作る・2 タブ再現。TX の直列化で一方だけ通る想定） |
| LEGAL | AI 出力の保持日数・承認（採用）の効力 | LEGAL REVIEW REQUIRED（PLAN §12）。結論を出さない |

## 14. 引き渡しの未決（他担当）

**security-engineer（脅威モデル。サイトマップとの差分）**
1. 回答（自由記述 6 問のうち 5 問）を国外 AI へ送る範囲と個人名の残余リスク（AI §1）
2. お客様に出る文言に回答（q-image）がそのまま入る（規則の `sub`。demo の挙動）— 社内向けの記述が顧客に見える経路として受容するか
3. 版文書の allowlist（mood・brandNote を落とす）で AC-03 が足りるか
4. preview URL の他案件参照（E-5 の get の式）
5. AI 文言のプレーンテキスト表示（XSS）と、`sanitizeText` の二重の守り（AI §3.2）
6. 自分で依頼 → 自分で代理承認（受容。履歴に「代理」）

**impact-analyzer**
1. `validProject` の hasOnly 追加（段 0）と既存の全 update 分岐・G1 の k
2. `apprCreateOk`・`approvalKindOf`・履歴・CSV・`clientStatus`・`keyOf` への kind 'design'
3. `designContext.ts`・`designReq.ts` の共用モジュール化（demo・`gen-ai-shared.mjs`・functions のビルド）
4. `quota.ts` の `QuotaScope` 追加と要件定義書・サイトマップの経路（byUid の鍵の保持）
5. `designAvailable` の 3 か所と `approvalSteps`・`BuildFlowNavView`（AC-30）
6. `deploy-firebase.mjs` の関門の追加（`AI_DESIGN_MODE`）
7. `src/data/designRequirements.ts:8` のコメント「live の Rules には含めない」と `gen-rules-questions.mjs` に `validDesignAnswers` を生成させるか → **r3: 生成しない**（回答の検査は callable の共用 TS。コメントはそのまま正しい）

## lead-architect 判定（2026-11-29）

- E-1〜E-7 を採用する。条件: G1（代理承認の projects 側 約 750 式）は見積もりが 1000 の上限に近いため、**実装計画の最初の単位で Rules を書いて計測する**。超えるなら本書の代替案の順に落とす（計測前に他の単位を進めない）
- E-2（ルールの文言を保存せず submit で再計算）のため、`designContextOf` の共有化（demo は re-export だけ）は影響分析で demo の SSR 一致テストを必須の回帰にする
- 参考サイトのドメインだけの表記の除去（AI §）は採用。要件定義書・サイトマップの経路の挙動を変えないよう、デザインの送信だけに足す
- **r3（2026-11-29）**: G1 を実測（§4.1）し、回答の保存・お客様の承認・代理承認の projects 側が不合格。② では projects 側が下がらないため **③ を採用し、範囲をデザインのクライアント発の書き込みすべてに広げる**（§1.2 E-1・E-6・§3・§4.2）。Rules は読み取りだけ。r2 の Rules の検査は §3.2 の対応表で callable へ移し、認可を弱めない

### 計測 2026-11-29（r3 の U1-1 2204a8d）

- test:rules 1252/1252（skip 0）。TEST-09 合格。サイトマップの k = 6/12/5/11/7/13/6/13（r2 の下書き a0f706c の計測と同じ値）・スケジュールの internal 同時保存 k=4（床 ≥4）。projects・approvals の Rules は差分 0。デザインの書き込みは全て callable のため G1-design の経路は無い
