# データ設計（追補）: スタジオを「ページごとの AI 3 案」だけにし、承認を新しい欄で行う

- **Status: DRAFT r1（data-backend-architect 版。Data Design Review（lead-architect）前）** / 2026-12-13
- 入力: `docs/design/REQ_STUDIO_AI_ONLY.md`（以下 REQ-SO。§1.1 はユーザー決定＝拘束）、`DATA_STUDIO_AI_DESIGN.md`（以下 DATA-1。段階 1）、`functions/src/design/*`・`functions/src/studioAi/*`・`firestore.rules`・`scripts/deploy-firebase.mjs`
- 規模: XL（お客様の承認・外部 AI の生成物をお客様に出す・全案件・後工程の関門）
- ラベル: [FACT]（file:line）/ [INFERENCE] / [UNKNOWN] / [DECISION ユーザー] / [DECISION 提案 DBA]（lead-architect の承認待ち）/ [TARGET]
- コードは書かない。実装・Rules・関門の実体は database-engineer / backend-engineer
- **2026-12-21 追記（AWS 移行の準備 F2・本番未反映）**: スタジオの生成の出口を Stitch から image2html（Claude＋Gemini。ライブ提案と同じ部品）へ切り替えた。Stitch の鍵はスタジオへ渡さない（Secret は ANTHROPIC_API_KEY・GEMINI_API_KEY）。画像はサイトの写真だけを使い、費用は呼び出しごとの最悪値（`image2htmlWorstJpyPerCall`）で予約する。本文中の「Stitch」はこの切り替え前の記述（正は `functions/src/studioAi/index.ts`・`worker.ts`）

## 0. 結論

1. **AI 版は「小さな目録（manifest）1 文書＋HTML を 1 案 1 文書」に分ける**。目録 `projects/{pid}/designVersions/r{N}`（今と同じパス・`source: 'studio-ai'` で旧版と区別）、HTML `projects/{pid}/designVersions/r{N}/aiHtml/{htmlSha256}`（内容アドレス）。1 文書 1 MiB・1 コミット 10 MiB の上限に、最大 60 ページ×3 案×300KB＝54MB を入れられないため（INV-SO-5 の結論。§2）
2. **HTML の写しは TX の外で先に置き、TX では目録・承認記録・要約の 3 件だけを書く**。HTML の中身は (slot, gen) が変わらない限り不変なので、TX ではページ文書の `cur`・`curGen` の一致だけを確かめれば十分（§4）
3. **承認（approve / proxyApprove）・取り下げ・下書きに戻すの callable（`transitionDesign`）は形を変えない**。AI 版の目録も `revision`・`contentHash`・`offered` を持つので、既存の 3 者一致（`transition.ts:147-150`）と variant ∈ offered がそのまま効く。要約のキー（`SUMMARY_KEYS`、`common.ts:79-85`）も増やさない → **後工程（`design.status === 'approved'`）は無変更で互換**（§6）
4. 依頼は**新しい callable `submitStudioDesign`**。旧 `submitDesign`（テンプレの版）は `legacy-flow` で拒否する（D1・REQ-SO §9「draft / none は AI 版でしか依頼できない」）
5. **許可リスト `STUDIO_AI_PROJECT_ALLOWLIST` を廃止し、`STUDIO_AI_MODE` を off / on の 2 値にする**（internal は関門で拒否）。on は「全案件で admin が生成できる」「AI 版の依頼ができる」。関門は on に法務の行 2 本（`design-studio` と新しい `design-studio-client`）を要求（AC-SO-18。§9）
6. INV-SO-3: **[FACT] デザインの「下書きに戻す」は後工程の状態を見ていない**。制作が承認済み・品質チェック開始後でも戻せ、戻しても制作・品質は止まらない（§7）。推奨の制限を lead / RA へ渡す
7. Migration なし。追加だけ（新しい部分コレクション・目録の discriminator）。旧版の文書・承認記録・要約は 1 バイトも書き換えない（§11）

## 1. Source of Truth

| データ | 正（SoT） | 複製（4 分類） | 同期 |
|---|---|---|---|
| デザインの状態・承認（後工程の関門） | `projects/{pid}.design`（要約。今のまま） | 承認記録 `approvals/design-r{N}-{action}`（**履歴スナップショット**） | 同一 TX（今のまま） |
| 作業中の AI 案 | `studioAiPages/{pageKey}/studioAiVariants/{v}-{a|b}`（DATA-1 §2.5） | AI 版の HTML（**履歴スナップショット**: 依頼の時点の写し。以後同期しない） | 同期しない（不変の記録） |
| お客様が承認する物 | AI 版 `designVersions/r{N}`（目録）＋ `…/aiHtml/{sha}` | なし | — |
| 対象ページの集合（お客様との合意範囲＝NC-SO-5） | AI 版の目録 `pages[]`（依頼の時点で固定） | 印 `studioAi/targets` は作業中の正（社内）。版とは別物 | 同期しない |
| ページ名・パス | 承認済みサイトマップの版 `sitemapVersions/r{M}.after` | 目録 `pages[].label/path`（**スナップショット**） | 同期しない（版はお客様が見た時点の名前で残す） |
| 案の名前・説明 | `DESIGN_VARIANTS`（静的。`src/shared/ai/designVariants.ts`） | 目録 `variants`（**スナップショット**） | 同期しない |
| メモ | `design/memo`（今のまま。案 id ごと） | なし | — |

- 生成の正（作業中の案）と承認の正（版）を混ぜない。**承認されたのは版の HTML であり、作業中の案ではない**（REQ-SO §10）

## 2. 版の形（INV-SO-5 の結論）

### 2.1 大きさの事実と判断

- [FACT] 1 案の HTML は ≤300KB（`STUDIO_AI_HTML_MAX_BYTES = 300 * 1024`、`src/shared/ai/studioAiSaved.ts:13`）
- [FACT] 1 図のページは最大 60（`SITEMAP_LIMITS.pages`、`src/shared/ai/sitemapRules.ts:77`）
- 最大 60×3×300KB ＝ **54MB**。[INFERENCE: Firestore の公開上限（1 文書 1 MiB・1 リクエスト 10 MiB）。本文書では再確認していない] → **1 文書にも 1 TX にも入らない**
- 典型 [UNKNOWN]: Stitch の 1 案の実サイズは未計測（DATA-1 §17 D-2 と同じく qa の実測）。仮に 10 ページ×3×100KB＝3MB

### 2.2 採用する形 [DECISION 提案 DBA]

**目録** `projects/{pid}/designVersions/r{N}`（パスは旧版と同じ＝要約の `revision`・Rules の `dsgnVerVisible` をそのまま使う）:

```
{ schemaVersion: 1,
  source: 'studio-ai',                 // discriminator。旧版はキー無し（＝'template' とみなす）
  revision: N,
  offered: ['minimal','creative','premium'],   // OFFERED_DESIGN_IDS。transition の variant ∈ offered をそのまま使う
  variants: { [v]: { label: 'A'|'B'|'C', name, tagline, description } },   // DESIGN_VARIANTS の静的な値だけ（AI の mood は入れない）
  pages: [ { pageKey, label, path,                  // 承認済みサイトマップの版から。順序＝after.nodes の順（トップ先頭）
             html: { [v]: { sha: hex64, bytes: int } },
             srcGen: { [v]: int } } ],              // 写した作業中の案の世代（スタジオの「依頼後に作り直したページ」表示用。contentHash には入れない）
  htmlHashes: [hex64 …],               // pages の html.sha の一覧（重複なし・≤180）。Rules の照合用
  pageCount: int, bytesTotal: int,
  basis: { sitemapRevision, sitemapContentHash, reqRevision, answersSeq, styleVersion },
  workHash: hex64,                     // 依頼した人が見ていた作業状態（§4.3。冪等の照合用）
  contentHash: hex64,                  // §2.3
  submittedAt, submittedBy }           // 旧版と同じ（submittedBy は社内 uid。旧版も同じ形でお客様が読める＝既存の扱いを変えない）
```

- 目録の大きさ: 60 ページ × 約 500B ＋ htmlHashes 180×65B ≒ **40KB 以下**
- 入れない（REQ-SO §5.3）: 費用・run・runId・生成者・brief・今のサイトの本文・Stitch の情報・エラーコード・checkCodes・印・stale の印・作業中の basis.nodeHash

**HTML** `projects/{pid}/designVersions/r{N}/aiHtml/{sha}`（1 案 1 文書・文書 ID ＝ htmlSha256）:

```
{ schemaVersion: 1, html: string(≤300KB), bytes: int, htmlSha256: hex64, createdAt }
```

- 内容アドレスにする理由: ①同じ版の中で同じ HTML は 1 文書（再送・競合で上書きしても中身が同じ）②TX の外で先に置いても、目録に載らない限りお客様は読めない（§8）③競合した依頼の残りが「別の中身で上書き」されない
- 版をまたいだ共有はしない（r{N} ごとに写す）。版の削除（＝案件の削除）で一緒に消えるため。ストレージは典型 3MB/版（§10）
- 入れない: variant・slot・gen・runId・createdBy（どの案かは目録が決める）

### 2.3 contentHash（お客様が承認する物の同一性）

`contentHash = sha256(canonicalJson({ v: 'dsg-ai@1', source: 'studio-ai', offered, variants, pages: pages.map(p => ({ pageKey, label, path, html: { [v]: sha } })) }))`

- 旧版の式（`designContentHashOf`、`designVersion.ts:265-267`）とは入力の形が違い、`source` を含むので衝突しない
- 純関数 `studioDesignContentHashOf` を `src/shared/ai/` に置き、gen-ai-shared で functions へ写す（画面とサーバーで同じ値）。お客様の画面は各 HTML の sha256 を再計算し目録と照合してから描画する（改ざん検知。描画の安全は security-engineer の T-09 判定）

## 3. 依頼の前提（REQ-SO §5.2 をサーバーで）

`submitStudioDesign` の入力（strictInput。中身はサーバーが読む）: `{ projectId, expectRevision, baseAnswersSeq, expectWorkHash }`

判定順（最初に当たったものを返す。`failed-precondition` の reason）:

| # | 条件 | reason |
|---|---|---|
| 1 | admin（担当外も可）、または担当の開発者で `accounts.affiliation === 'internal'`（NC-SO-6）。TX で読んだ account が有効 | `permission-denied` |
| 2 | archived でない | `archived` |
| 3 | `STUDIO_AI_MODE === 'on'` | `feature-disabled` |
| 4 | 要約が none / draft | `state` |
| 5 | 要件定義書 approved（承認記録の写しあり。`submit.ts:89-105` と同じ） | `req-not-approved` |
| 6 | サイトマップ approved・版あり・contentHash 一致（`submit.ts:91-108` と同じ） | `sitemap-not-approved` |
| 7 | デザイン要件定義の必須回答 0 件残り（`designAMissing`。A-SO-2） | `answers-missing` |
| 8 | 対象ページ ≥1（承認版の after のうち `studioTargetOn` が true） | `no-target-pages` |
| 9 | lock が空（または lockUntil 経過）・対象に running が無い | `page-running` |
| 10 | 対象の全ページが ready・新しい（下記）・HTML の再検査に通る | `pages-not-ready`（details に `[{ pageKey, why }]`、why ∈ none / partial / failed / stale / unsafe） |
| 11 | `expectRevision`・`baseAnswersSeq`・`expectWorkHash` が今と一致 | `conflict`（再読込を促す） |
| 12 | N ≤ `DESIGN_MAX_REVISION`（50。`common.ts:28`） | `revision-limit` |

- **「ready」**: page.status === 'ready' かつ 3 案すべて `cur != null`・`last === 'ready'`
- **「新しい」**（DATA-1 §4 の stale 判定をサーバーで同じ式に）: page.basis.nodeHash == `studioNodeHash(承認版.after, pageKey)`（`src/shared/ai/studioAiPage.ts:83-89`）、reqRevision == 承認版、answersSeq == 今の editSeq、styleVersion == `studioAi/style.version`
- **「再検査」**: 各スロット文書に `validateStudioSavedVariant`（`studioAiSaved.ts:89-104`）。さらにスロット文書の `gen == page.variants[v].curGen`・`basis.nodeHash == page.basis.nodeHash`。通らなければ `unsafe`（**起きてはならない**ので error ログ `design.invariant`）
- 画面はページ名を承認版の after から引いて出す（details には pageKey だけ。本文を入れない）

## 4. 依頼の TX 境界・冪等性

### 4.1 段取り

1. **事前読み（TX 外）**: 要約・targets・style・lock・承認版サイトマップ・要件定義書・対象ページ文書・各ページの cur スロット文書を読み、§3 の 1〜10 を判定（早く断る・ページ名つきの理由を返す）。N ＝ revision＋1 を仮に決める
2. **重複の判定（TX 外の早見）**: 要約が requested・revision == expectRevision＋1 なら §4.3 の重複判定へ（HTML を写さない）
3. **HTML を置く（TX 外）**: 各 (page, v) について `designVersions/r{N}/aiHtml/{sha}` を `create`。already-exists は「同じ中身」とみなして続ける（文書 ID ＝ sha。info ログ `design.submitAi.htmlReuse` に件数）。逐次（1 案ずつ読み・検査・書き）でメモリに全部を持たない
4. **TX**: project・account・要件定義書・承認記録（要件）・サイトマップの版・targets・style・lock・対象ページ文書（≤60。各数 KB）・`approvals/design-r{N}-submit` を読む → §3 の 1〜12 を**もう一度**判定 → 事前読みのときの各ページの `(cur, curGen)` と一致することを確認（一致＝スロットの中身も同じ。スロットは gen を進める TX でしか書かれない＝`worker.ts:324-335`）→ 書く:
   - 目録 r{N} を `create`
   - 承認記録 `approvals/design-r{N}-submit` を `create`（今の項目＋ `source: 'studio-ai'`・`pageCount`。REQ-SO §10）
   - 要約を `summaryUpdate('submit', { status: 'requested', revision: N, requestedAt, contentHash, sitemapRevision })`（**キーは今と同じ**）
5. TX が conflict（同時の依頼・生成の開始・印の変更）で失敗したら 1 からやり直す（自動 1 回まで。それ以上は `conflict` を返す）

- TX の読み: ≈70 文書・数百 KB（HTML は読まない）。書き: 3 文書・≈50KB
- 外部 API は呼ばない（写しだけ）

### 4.2 途中失敗の正しい状態

| どこで失敗 | 状態 | 扱い |
|---|---|---|
| 3 の途中 | r{N}/aiHtml に一部の HTML。目録なし・要約は draft のまま | 無害（目録に載らない HTML はお客様が読めない＝§8）。次の依頼で同じ sha は再利用、違う sha は残る（孤児。案件の削除で消える） |
| 4 が conflict | 同上 | 同上 |
| 4 の後で応答が届かない | requested | 押し直し → §4.3 で duplicate |

孤児の HTML は「お客様は読めない・admin と担当は読める・案件削除で消える」。片付けの駆動部は作らない [DECISION 提案 DBA。理由: 量が版の大きさ以下で、読まれず、費用が無視できる。§10 の閾値を超えたら見直す]

### 4.3 冪等性の鍵

| 対象 | 鍵 | 2 回目の応答 |
|---|---|---|
| 依頼 | 要約 requested・`revision == expectRevision+1`・目録の `workHash == expectWorkHash`・submit 記録の `actorUid` が同じ | 何も書かず同じ `{ revision, contentHash }` ＋ WARN `design.submitAi.duplicate`（今の `design.submit.duplicate` と同じ型。`submit.ts:76-87`） |
| 依頼（別人・別の作業状態） | 上が 1 つでも違う | `state`（他人の依頼を自分の成功に見せない） |
| HTML の写し | 文書 ID ＝ sha | already-exists → 再利用（info ログ。無音にしない） |
| 承認・取り下げ等 | 今のまま（`approvals/design-r{N}-{action}`、`transition.ts:124-133`） | 今のまま |

- `workHash = sha256(canonicalJson(対象ページを pageKey 順に [{ pageKey, cur: { [v]: [slot, curGen] } }]))`。画面はスタジオが購読しているページ文書から同じ純関数で作る（`src/shared/ai/`）。**クライアントの値は照合にだけ使い、版に入れる中身はサーバーが読む**（REQ-SO §7）
- 世代: 版の番号 N（要約の revision＋1。取り下げ後の再依頼は N＋1 で新しい鍵）＋ ページの curGen。「次に同じものを作る」場面（再依頼）で鍵が割れる

## 5. 生成との相互排他（A-SO-4）・無効化

- `startStudioAiRun`・`deleteStudioAiPage`・`resetStudioAiStyle` の TX で**要約を読み**、status ∈ {requested, approved} なら `design-locked`（新しい reason）で拒否。依頼の TX は lock・ページの running を読む → 両方向で同じ文書（project・lock・page）を読むので Firestore の楽観ロックで直列化される
- 依頼後の変化と版:

| 変化 | 版 | 要約・承認 |
|---|---|---|
| 印の変更（可） | 変わらない | 変わらない。スタジオは「承認の対象外のページ」を表示（版の pages と比較） |
| サイトマップの差し戻し・再依頼 | 変わらない | 承認・代理承認は E-6 で拒否（`transition.ts:143-145`。今のまま）。取り下げを促す |
| 要件定義書の差し戻し | 変わらない | 承認は `req-not-approved`（今のまま） |
| 取り下げ → 作り直し → 再依頼 | r{N+1} を新しく作る | — |
| 承認後に下書きに戻す → 作り直し → 再依頼 | r{N+1}。前回承認の r{approvedRevision} はお客様が読める（`dsgnVerVisible`、`firestore.rules:579-582`。今のまま） | — |

- 作業中の案の stale はページ文書と現在の前提から**表示時に計算**（保存しない。DATA-1 §4 のまま）

## 6. 後工程との互換（下流が読む「承認済み」）

[FACT] 下流が読むのは要約の `status` だけ:
- サーバー: `designApproved = p.design?.status === 'approved'`（`functions/src/build/common.ts:51`）を制作の宣言・依頼・承認が使う（`functions/src/build/transition.ts:105,150`）。品質チェックは制作の承認だけを見る（`functions/src/quality/check.ts:71`、`transition.ts:123`）
- 画面: `LiveQualityData.tsx:93`（status）、案件詳細・工程ナビ（REQ-SO G-9・G-10）
- [INFERENCE] `src/components/layout/nav.ts:36`・`src/features/dev/DevDeploysPage.tsx:32` の `state.design.approvedAt` はデモの状態（`src/data/`）で、本番の要約は読まない。impact-analyzer で確認

→ AI 版の承認も同じ `transitionDesign` が同じキー（`status・approvedRevision・approvedAt・approvedBy・approvalId・selected・approvedVia`）を書くので、**下流は無変更**（AC-SO-11）。`selected` は案 id 1 つ（全ページ一括＝NC-SO-3）

`transitionDesign` に入れる変更は 2 つだけ:
1. withdraw・reopen の認可に `affiliation === 'internal'`（開発者のとき）を足す（NC-SO-6）。[FACT] 今の `assertDesignEditor` は所属を見ていない（`common.ts:133-138` → `functions/src/ai/authz.ts:54-58` は `isMember` だけ。`functions/src/design/` に affiliation の参照 0 件＝Grep）。コメント（`common.ts:133`「協力会社は不可」）と実装が食い違っている
2. （§7 の推奨が採用されたら）reopen の前提に `build-started`

## 7. INV-SO-3 の結論（下書きに戻すと後工程）

- [FACT] `transitionDesign` の reopen は要約の状態（approved）・revision・archived だけを見る。TX で読むのは project・account・承認記録だけで、制作・品質の状態を見ていない（`functions/src/design/transition.ts:110-115,135-137`）
- [FACT] 制作側の reopen は品質チェック開始後を拒否する（`functions/src/build/transition.ts:158-159` の `project.quality?.status`、reason `quality-started`、`build/common.ts:18`）
- [FACT] デザインを draft に戻しても制作の要約は変わらない。以後、制作の宣言・依頼・承認は `design-not-approved` で止まるが、**制作が approved なら品質チェックは進められる**（`quality/check.ts:71` は制作の承認だけを見る）
- 帰結: 「デザインは下書き・品質チェックは完了」という組み合わせが作れる（REQ-SO §8「後工程の関門が閉じる」と食い違う）
- **推奨 [DECISION 提案 DBA → lead / RA]**: デザインの reopen を `build.status ∈ {requested, approved}` のとき `build-started` で拒否（先に制作を戻させる。制作の reopen は品質開始後に止まるので連鎖が閉じる）。旧方式の案件にも効く挙動の変更なので、RA の要件更新（REQ-SO §8 の行）と PM の確認を経てから入れる。入れない場合は画面で「後工程は止まりません」と明示

## 8. Rules の変更

```
match /designVersions/{vid} {          // 今のまま（firestore.rules:591-595）
  …
  match /aiHtml/{h} {                  // 追加
    allow get: if isAdmin() || assigned(pid)
               || (clientOf(pid) && dsgnVerVisible(proj(pid).design, vid)
                   && h in get(/databases/$(db)/documents/projects/$(pid)/designVersions/$(vid)).data.get('htmlHashes', []));
    allow list: if isAdmin() || assigned(pid);
    allow create, update, delete: if false;   // Admin SDK（submitStudioDesign）だけ
  }
}
```

- お客様が読めるのは「依頼中・承認済みの今の版、または前回承認した版」の目録と、**その目録に載った HTML だけ**。孤児の HTML・作業中の案（`studioAi*`。お客様の分岐なし＝`firestore.rules:502-533` のまま）は読めない（AC-SO-08）
- 協力会社の担当は `assigned` に入るので読める（REQ-SO §7「AI 版を見る」○）
- get の数: お客様 1 回の HTML 読み取りで accounts・project・目録の 3 回（上限 10 の内）
- 旧版の目録には `htmlHashes` が無い → `get('htmlHashes', [])` で拒否側に倒れる
- Rules テスト（DBE）: お客様×{今の版の HTML / 目録に無い HTML / 前回承認版 / draft 中 / 他案件}、協力会社、担当外、書き込み全拒否

## 9. 許可リストの廃止とデプロイ関門

[FACT] 今: `STUDIO_AI_MODE=internal`＋`STUDIO_AI_PROJECT_ALLOWLIST=r3DKL56HfOq8HmvNBTTX`（`functions/.env.afro-cms-4a6ff:26-27`）。有効判定は `studioAiEnabled = mode === 'internal' && allowlist.includes(pid)`（`functions/src/studioAi/flags.ts:25`）で、`handlers.ts:63,78,116,167,321`・`worker.ts:57,316` が使う。関門は on を拒否し、internal に許可リストを要求（`scripts/deploy-firebase.mjs:559-564,644`）

変更 [DECISION 提案 DBA]（NC-SO-2 のユーザー決定の実装）:

| 項目 | 変更後 |
|---|---|
| `STUDIO_AI_MODE` | `off` / `on`。実行時の解釈: `on` 以外は off（fail-closed） |
| `studioAiEnabled(flags)` | `mode === 'on'`（pid を見ない）。`studioAiGenerationAllowed` は admin かつ on |
| `STUDIO_AI_PROJECT_ALLOWLIST` | 廃止。param の定義と `flags.ts` の allowlist を消す |
| 依頼 `submitStudioDesign` | on のときだけ（§3 #3）。**取り下げ・承認・代理承認・下書きに戻すは mode を見ない**（止めた後も依頼中を閉じられる） |
| 関門 `parseStudioModeStrict` | off / on を受ける。`internal` は throw（「段階 2 で廃止。on へ」）。綴り違いは throw（今のまま） |
| 関門 on の要求 | ①`AI-SCOPE: design-studio`（今ある。`docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md:38`）②**新しい行 `AI-SCOPE: design-studio-client`**（お客様に見せる・全案件。ユーザー判断の記録＝NC-SO-1/2。T-09 の脅威分析の完了後に書く）③`STUDIO_AI_PROJECT_ALLOWLIST` が .env に**残っていたら throw**（古い設定の取り違え防止）④費用の params・Secret・削除の配線（今のまま。`:645-652`） |
| テスト | `tests/rules/deploy-guard` 系の表を off / on / internal / 綴り違い × 各欠けで作り直す |

- 生成・印の保存は全案件で admin（印は担当の社内開発者も。DATA-1 §9 のまま）
- 共有の Stitch 天井 300（DATA-1 §7）に当たりやすくなる → 観測（DATA-1 §7.4 の `ai.stitch.ceiling`）が唯一の早期警報。platform に通知の配線を確認させる

## 10. 読み書きと費用の見積

| 操作 | Read | Write |
|---|---|---|
| ポータル第 4 段を開く | 目録 1（＋Rules の get 2）。要約は既存の project の購読 | 0 |
| 1 ページを見る | HTML 3（＋Rules の get 各 3。同じリクエスト内は重複計上しない [INFERENCE]） | 0 |
| 10 ページを全部見る | 1 ＋ 30（Rules 込みで ≈120 reads） | 0 |
| スタジオ（依頼中・承認済み） | 目録 1、開いたページの HTML 3 | 0 |
| 依頼 1 回 | 事前 ≈70＋スロット 3×P、TX ≈70 | HTML 3×P（≤180）＋3 |
| 承認 1 回 | 今のまま（≈4） | 2 |

- Firestore の費用は 1 依頼・1 閲覧とも 1 円未満 [INFERENCE: 単価からの概算。未計測]。**AI の費用は増えない**（写しと閲覧だけ）
- 転送量: 1 ページ最大 0.9MB（3×300KB）。**遅延読み込み**: 目録 → 今のページの 3 案だけ → 他のページは開いたとき。HTML は不変なので **get 1 回・Listener を張らない**・画面のメモリに版ごとにキャッシュ
- [TARGET] 1 ページ目の表示 3 秒以内（REQ-SO §11）。**未計測**（qa: 実機のスマホ・実サイズの Stitch HTML で）
- 承認ボタンの前提 [DECISION 提案 DBA → RA・designer]: 「選んだ案の全ページの HTML を読めて、sha が目録と一致した」ときだけ有効（REQ-SO §6.4「見ていない物を承認させない」を、読む量 P 件で満たす。3 案×全ページを必須にすると最大 54MB をスマホで読ませるため）
- ストレージ: 版ごとに写す。典型 3MB/版、最悪 54MB/版 × 版の上限 50 [INFERENCE]。ストレージ単価からみて月数円以下
- **作り替えの閾値**: 1 版の bytesTotal が 20MB を超える案件が出た、またはポータル 1 ページ目が 3 秒を超えた → 版の HTML を Cloud Storage へ移す設計を見直す（lead）

## 11. 旧版との互換（移行なし）

| 旧方式の状態 | データ | 動作 |
|---|---|---|
| approved（旧版） | そのまま | 後工程はそのまま（§6）。スタジオは目録の `source` が無い → 旧版の描画を読むだけで出す |
| requested（旧版） | そのまま | お客様は旧版で承認できる（`transitionDesign` は版の種類を見ない＝contentHash と offered だけ）。スタジオの新しい欄から取り下げ・代理承認 |
| draft / none | そのまま | `submitStudioDesign` だけ。旧 `submitDesign` は `legacy-flow`（画面を通さない呼び出しも） |

- 読む側の分岐（画面・PDF・ポータル）: `source === 'studio-ai'` → AI 版の描画、キー無し → 旧版の描画（`templateVersion` で今の部品）。**知らない source は描画せず「表示できません」＋承認不可**（将来の版の種類を旧画面で誤描画しない）
- 承認記録: AI 版の submit 記録に `source`・`pageCount` が足されるだけ。履歴の表示（`designApprovedText`、`src/features/design/liveDesignUi.ts:235`）は旧記録を今のまま読める
- メモ（`design/memo`）の鍵・形は無変更（AC-SO-16）

## 12. ライフサイクル・削除

- 保持: 版（目録・HTML）は**案件の削除まで不変**（旧版と同じ。承認の証拠）。時間では消さない（DATA-1 §11 のユーザー決定と同じ）
- 案件の削除: `designVersions` の再帰削除で `aiHtml` も消える。**[FACT] 削除手順の文書に `designVersions` の行が無い**（`docs/design/DATA_RETENTION_DRAFT.md` を Grep。`STUDIO-AI-PURGE:` は `:91` の 1 行だけ）→ DBE が手順へ「designVersions は部分コレクション（aiHtml）ごと再帰削除」を足す
- **`purgeStudioAiProject` は版の HTML を消さない**（`STUDIO_AI_PROJECT_COLLECTIONS` は studioAi* の 4 つ。`src/shared/ai/studioAiContract.ts:13`）。画面の文言「この案件の AI デザイン案をすべて削除」と `DATA_RETENTION_DRAFT.md:91` に「お客様に依頼した版の写しは残る（承認の記録）」を足す。関門の期待値（`STUDIO_AI_COLLECTIONS_EXPECTED`）は変えない
- 孤児の HTML（§4.2）は案件の削除で消える

## 13. Index

| クエリ | Index |
|---|---|
| 目録・HTML の取得（ID 指定の get） | 不要 |
| 対象ページの読み込み（studioAiPages の一覧。条件なし） | 不要（今のまま） |
| 版の履歴（designVersions の一覧。admin・担当） | 今のまま |
| aiHtml の一覧 | 使わない（画面は目録から ID で get） |

新しい複合 Index・fieldOverride は無し。

## 14. 観測・不変条件

- ログ: `design.submitAi`（info: pid・revision・pageCount・bytesTotal・htmlReuse 件数・durationMs）、`design.submitAi`（rejected: reason・pageKey の一覧。本文なし）、`design.submitAi.duplicate`（warn）、`design.invariant`（error）
- 不変条件（起きたら `internal`＋`design.invariant`）: 目録の pages が 0／ページに 3 案が無い／htmlHashes と pages の sha の集合が違う／approved なのに selected ∉ 目録.offered／requested 中に run が新しく始まった（start の TX で `design-locked` を返す側で検知）
- 定期の整合性チェックは作らない（版は不変で、作る経路が 1 つ）。必要になれば毎日のジョブ（DATA-1 §6.3）に足す

## 15. 実行基盤（platform-engineer へ）

- `submitStudioDesign`: timeout [TARGET] 300 秒・memory 512MiB（HTML を 1 件ずつ扱う）。**未計測**（60 ページ×3 の写しの時間を qa / platform が測る）
- 新しいキュー・スケジューラは無し
- 通知: `design.invariant`（ERROR）、`ai.stitch.ceiling`（DATA-1 §16 のまま。全案件化で重要度が上がる）

## 16. リリース順と戻し方

1. **Rules**（aiHtml の match 追加。追加だけで既存の読み取りは不変）→ Rules テスト
2. **Functions**: `submitStudioDesign`・`transitionDesign` の所属の確認・生成系の `design-locked`・flags（off / on）・旧 `submitDesign` の `legacy-flow`。.env は **`STUDIO_AI_MODE=off`・許可リストの行を削除**で出す（関門が internal を拒否するため）
3. **Hosting**: 新しい欄・ポータルの AI 版の描画（source の分岐）
4. 法務の記録に `AI-SCOPE: design-studio-client`（T-09 の脅威分析・ユーザー判断の後）→ `STUDIO_AI_MODE=on` → Functions 再デプロイ（関門）

- 2〜4 の間（mode off）は**全案件で生成も依頼もできない**（旧方式も止めているため）。進行中の案件の後工程が止まる時間を短くする: 2〜4 を同じ作業枠で行う（lead が日時を決める）。**2 と 4 の間を空ける運用なら、旧 `submitDesign` の停止を 4 と同時にする**（代案。lead の判断）
- 戻し方:
  1. mode を off → Functions 再デプロイ: 生成・新しい依頼が止まる。依頼中の AI 版は承認・取り下げできる。**お客様は依頼中・承認済みの AI 版を引き続き見られる**（隠すなら Rules の aiHtml の client 分岐を外して Rules を出す）
  2. コードを前の版へ戻す: .env を `internal`＋許可リストへ戻す必要がある（前の関門は on を拒否）。前の画面は AI 版を描画できない → **戻す前に依頼中の AI 版を取り下げる**（承認済みの AI 版は状態が approved のまま残るので後工程は止まらない）
  3. データ: 追加した文書（目録・aiHtml・承認記録）は消さない。前のコードは `source` を知らないだけで、要約は互換
  4. 戻せないもの: お客様が AI 版を見たこと・承認したこと（承認記録は不変）

## 17. 未決・未計測（Open）

| # | 内容 | 分類 | 誰へ |
|---|---|---|---|
| SO-D1 | §7 の推奨（design reopen を制作の依頼・承認後に拒否） | 要件の判断 | lead・RA（REQ-SO §8）・PM |
| SO-D2 | 承認ボタンの前提（選んだ案の全ページを読めたら有効） | 要件・画面 | RA・designer |
| SO-D3 | 旧 `submitDesign` を止める時期（§16） | DECISION 待ち | lead |
| SO-D4 | `design/memo` の保存も所属を見ていない（`functions/src/design/` に affiliation 0 件）。REQ G-13「協力会社は読むだけ」は画面だけで守られている可能性 | INVESTIGATION | impact-analyzer → security-engineer |
| SO-D5 | Stitch の 1 案の実サイズ・依頼 1 回の所要時間・ポータル 1 ページ目の表示時間 | 未計測 | qa（実測）・platform |
| SO-D6 | T-09（保存 HTML をお客様の画面に出す）の脅威分析。目録の sha 照合と `sandbox=""` で足りるか | 判定待ち | security-engineer |
| SO-D7 | `nav.ts:36`・`DevDeploysPage.tsx:32` の approvedAt がデモだけか | INVESTIGATION | impact-analyzer |
| SO-D8 | INV-SO-1・2（本番の案件ごとのデザインの状態。旧版で requested の数） | INVESTIGATION（本番の読み取りは承認を経て） | lead |

## LA 裁定（2026-12-13 lead-architect）

| # | 裁定 | 理由 |
|---|---|---|
| SO-D0 フラグ | THREAT §5 を採る: `internal` の意味は変えず、`on` を新設（全案件で生成・お客様へ AI 版）。`on` は法務の行 `AI-SCOPE: design-studio-customer`・既知名マスクの配線・費用・Secret・削除・Rules テストを要求。許可リストは `on` では要求しない。本 DATA §6 の「off/on の 2 値・internal 拒否」は取り下げ | 今の本番（internal・アイグラン）を壊さずに段階を進められる。戻しが .env の 1 行 |
| SO-D1 | 制作（build）が requested / approved のとき、デザインの「下書きに戻す」を `build-started` で拒否する | REQ §8 と実装の食い違いを要件側へ寄せる。後工程の前提を崩さない |
| SO-D2 | 承認ボタンは「選んだ案の全ページを読めたら有効」 | 3 案×全ページはスマホで最大 54MB |
| SO-D3 | 旧 `submitDesign` は新しい画面のリリースと同時に `legacy-flow` で拒否（旧版の取り下げ・承認は可） | 画面から旧方式の依頼が消えるので受け口も閉じる |
| SO-D4 | メモの保存も所属（協力会社）を確かめる。IMPL で確認して必要なら同じ統制 | NC-SO-6 と揃える |
