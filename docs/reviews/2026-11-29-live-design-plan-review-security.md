# Plan Review r1（セキュリティ）: live のデザイン 実装計画（XL）

- 日付: 2026-11-29 ／ 担当: security-engineer（読み取りのみ。コード・設定・デプロイ・gcloud・本番には触れていない）
- 対象: `docs/design/LIVE_DESIGN_IMPL_PLAN.md`（branch `feat/live-design` @be20d05）
- 照合: 脅威モデル `docs/reviews/2026-11-29-live-design-threat-model.md`（DS-1〜24・DT-01〜34・RC-1〜7）、`LIVE_DESIGN_DATA.md` §2.1・§2.4・§4.2・§9、実物 `src/features/design/designContext.ts`・`src/data/designs.ts`・`src/types/index.ts:266-291`・`firestore.rules:322-328`・`scripts/deploy-firebase.mjs:147-247`・`functions/src/ai/flags.ts:12-23`・`tests/rules/adminRights.test.mjs:321-392`

## 判定: APPROVED WITH CONDITIONS（BLOCKER 0・HIGH 2・MEDIUM 7・LOW 4）

- G1 の fallback の規則（Q-2・§5）は DS-20 に適合: 許可は ② と ③ だけ、DATA §4.2 ①・条件の省略・`||` での緩和は不可、③ は DENY 表（DT-08〜12）の Functions への全件移植＋r2 の Plan Review 付き。**認可は弱まらない**
- 段 0 → 段 1 の順と戻し方（§9）は安全: 段 0 の戻し先を `a8a91073`（いまの本番）に限り、`d318736d` へは戻さないと明記。段 1 は Hosting → Functions → Rules の逆順で戻し、段 0 より前へ戻さない。順番違い（新 Hosting × 旧 Rules）は拒否側に倒れる
- デプロイの関門（Q-10）は DS-17 より厳しい（internal も削除の配線が無ければ止める）。**この強化を security-engineer として採用し、TM DT-27 の「off/internal は通る」は「off は通る・internal は配線ありのときだけ通る」と読み替える**
- フラグは同じコミットで off: `functions/.env.afro-cms-4a6ff` の `AI_DESIGN_MODE=off`・allowlist 空を `flags.ts` と同じコミットで足す（U-F2）。param の既定も `AI_MODE_DEFAULT='off'`（`flags.ts:12` の型を踏襲）。クライアントの `VITE_FEATURE_AI_DESIGN` は未設定・不一致で deploy が拒否（U-F2 の deploy-guard）。適合
- invoker（§9）: `generatedesigncopytask` に `afro-cms-functions@` の `roles/run.invoker` だけ・`allUsers`/`allAuthenticatedUsers` 不可・`get-iam-policy` の members と etag を記録。DS-19・RC-3 に適合
- HIGH 2 件は U-F1・U-F2（Wave 3）と U5 の内容に関わる。Wave 0〜2（U1-0・U2-0・U1-1・U-B・U-S1・U-P・U-S2・U1-2）は影響を受けない。修正 1 回で §4・§7 に反映し、§13 に対応を記録すれば r2 は不要（HIGH が残れば Wave 3 の着手前に再確認）

## 正誤表の判定（§2 の「TM DS-3 12/21 キー」）

**[DECISION security-engineer] DATA が正しい。要約 11 キー・版の `ctx` 18 キー・`meta` 6 キー。TM の 12/21 は誤り**（TM の DS-3・DT-05 は本書で訂正する。INT が TM の本文を直す）。

| 対象 | 数 | 根拠 |
|---|---|---|
| 要約 `projects/{pid}.design` | **11**: status・revision・requestedAt・contentHash・sitemapRevision・approvedRevision・approvedAt・approvedBy・approvalId・approvedVia・selected | [FACT] live の要約の型はまだコードに無い（新設）。正は `LIVE_DESIGN_DATA.md:78-88` の表。`src/types/index.ts:277-291` の `DesignState`（selected・answers・answerMeta・buildStartedAt…）は **demo の形**で、live の要約に使ってはならない（answers・answerMeta が要約に入るとお客様が読める＝DS-3 違反） |
| 版 `ctx` | **18**: siteName・logo・domain・nav・ctaLabel・ctaShort・eyebrow・headline・sub・display・strip・accent・highlights・listTitle・items・coffee・footer・pages | [FACT] `designContext.ts:23-52` の `DesignContext` は 22 キー。ここから `projectId`（版に要らない）・`mood`・`brandNote`（回答そのもの＝AC-03）・`variantCopy`（`copyFor` で畳み込む）の 4 つを除いて 18。TM の 21 は 22 − variantCopy で、DS-3 自身が除くとした mood・brandNote と projectId を含んでいた（数え間違い） |
| 版 `meta` | **6**: label・name・tagline・description・palette・fonts | [FACT] `src/types/index.ts:266-275` の `DesignVariant` から `id`（キーに使う）・`score`（C-06）を除く。`personalize` は `{...v, palette}` のスプレッドで `score` を残す（`designContext.ts:239-249`）ので、`toDesignVersion` の allowlist でしか落ちない |
| 入れ子（深い allowlist に含める） | highlights[] = {no, title, en, text}・items[] = {name, note, meta}・pages[] = {key, label, path, lead, blocks, cta}・blocks[] = {title, text}・display = 3 要素・pages ≦ 2・palette = 4 要素 | [FACT] `designContext.ts:15-18,38,44-46`。`accent` は任意（`project.accent` が無ければキー無し＝`undefined`）。**キー無しと既定値のどちらで書くかを U-S2 が決め、contentHash がぶれないようテストで固定** |
| basis | 6（sitemapRevision・sitemapContentHash・reqRevision・answersSeq・aiRequestId?・promptVersion?） | DATA §2.4・DS-3（一致） |

## HIGH

### H-1 callable の認可（DS-2・DT-01・DT-02 の Functions 側）にテストが割り当てられていない（§4 U-F1・U-F2、§7）
- 問題: §7 の functions emulator の行は DT-15〜19・23〜25・28〜31・34 だけで、**DT-01（admin 担当外・担当は許可）と DT-02（担当外・協力会社・他案件のお客様・未ログイン・disabled・email 不一致・email_verified=false は拒否）の Functions 分が、どの Unit にも名前つきで無い**。U-F1 は `assertCanEdit on TX snapshot`（担当解除・archived）だけ、U-F2 の `ai-design-request` には認可の行が無い。Rules のテスト（`design.test.mjs` の DT-01〜03）は callable を通らない（Admin SDK は Rules を通らない＝TM B2）
- 攻撃シナリオ: `resolveCaller` の呼び忘れ・役割の取り違えがあると、他案件のお客様や担当外の開発者が `submitDesign` で他人の案件に版と承認依頼を作る／`requestDesignCopy` で他案件の回答を国外 AI へ送らせ、共用の上限（200 回/月・$20）を消費する。Rules 側が緑でもこの経路は見えない
- 必要な変更: U-F1 の Test Scope に `design-submit: authz matrix (DT-01/DT-02)`、U-F2 に `ai-design-request: authz matrix (DT-01/DT-02)`（どちらも 7 種の拒否＋admin 担当外・担当の許可。件数を記録）を足し、§7 の functions の行に DT-01・DT-02 を足す。worker は「job 文書の作成者の役割を TX で再読み」（DS-2）を `ai-design-worker` に `role revoked between request and run → discard+refund` として 1 件
- 防ぐ層: callable（`resolveCaller`／`assertCan*`。TX で読んだ記録で判定）

### H-2 Q-10 の関門の実装が U-F2 と U5 に割れ、「配線あり → 通る」の向きが今回のリリースで検査されない（§1 Q-10、§4 U-F2・U5、§7）
- 問題: U-F2 が `deploy-firebase.mjs` に design の関門と `internal without purge wiring rejected` を足し、U5 が**INT の後（＝レビューの後）**に同じ `deploy-firebase.mjs` を「Q-10 の配線の検出」で書き換える。今回は配線が無いので、U-F2 の関門は「常に拒否」でもテストが緑になる。検出の本体が U5 で後から入ると、**外部送信の唯一の関門が、レビューを通っていない差分で決まる**
- 攻撃シナリオ（工程）: U5 の検出が素朴な文字列一致（コメント行・テストの fixture・`docs/` の記述の `'design'` に一致）だと、削除ジョブが export されていないのに internal が通り、法務前・削除なしで実データが国外へ出る（D-17・D-25）。逆に検出が常に偽なら internal に永久に上げられず、急いで関門を外す
- 必要な変更:
  1. 検出ロジックは **U-F2 が全部実装する**（`functionsDir` を引数に取る既存の形＝`checkAiLegalClearance(project, {functionsDir, legalFile})` に合わせる）。U5 は `purge.ts` と export を足すだけで、`deploy-firebase.mjs` を書かない（U5 の Write Scope から外す）
  2. 検出は文字列 grep ではなく、**ビルド済みの `functions/lib` を import して export 名と `AI_DRAFT_PURGE_TARGETS` の値を読む**か、コメント・文字列を除いた静的解析にする（どちらでもよいが、コメント行・fixture・別ファイルの言及で通らないこと）
  3. `deploy-guard` に fixture の `functionsDir` で両方向を足す: `internal + wiring → pass`・`internal + commented-out target → reject`・`internal + target but no export → reject`・`on + AI-SCOPE: design + wiring → pass`・`on + line + no wiring → reject`・`on + requirements clearance file only → reject`・`off → pass (wiring 無しでも)`。実リポジトリの値（`:138` の型）で `design off in real env` は今のまま
- 防ぐ層: デプロイ（`scripts/deploy-firebase.mjs`）

## MEDIUM

### M-1 版の深い allowlist の定数を「数」ではなく「形」で固定する（§2 正誤表・§3 U-S2・§4 U-S2）
- 問題: 計画は「実物と突き合わせて数を §1 に記録」とするが、入れ子（highlights・items・pages・blocks）の allowlist と配列の長さが契約に無い。トップレベルだけの allowlist だと、`pages[].blocks[]` に将来足したキーが黙って版（お客様が読む）へ写る（D-03）
- 必要な変更: §2 の TM 行を「11／18／6（本レビューで判定）」に直す。§3 U-S2 の `DESIGN_CTX_KEYS` を上の表の入れ子つきの形として書き、`deep allowlist keys exact` のテストに入れ子の未知キー（`pages[0].blocks[0].secret`・`highlights[0].x`）と配列の上限（pages 3 件・display 4 要素）を足す。`accent` の「キー無し」の扱いを決めて hash の安定をテストで固定。INT は TM の DS-3（12→11・21→18）と DT-05 を直す

### M-2 `designContextFrom` の契約に clientName が無く、demo の既定値（MINAMO COFFEE・`minamo-coffee.example.jp`）が live から届く（§3 U-S1）
- 問題: [FACT] `designContext.ts:165,184,189,190` は `project?.siteName ?? 'MINAMO COFFEE'`・`project?.siteUrl ?? 'https://minamo-coffee.example.jp'`・`project?.clientName ?? siteName` を使う。§3 の `designContextFrom({project:{siteName, siteUrl, industry, accent}, ...})` は clientName を持たず、siteUrl が無い live の案件では**お客様の版に demo の架空ドメインが固定される**（DS-9・D-27 の型。承認の証跡に別の中身が残る）
- 必要な変更: live の入口は `project` の `siteName`・`clientName` を必須、`siteUrl` は `string | null`（null なら `domain` は空文字など、demo のリテラルを使わない）とする。demo の既定値は demo の `designContextOf` 側に残す。U-S1 に `live entry has no demo literals (MINAMO / minamo-coffee / p1 preset)` と `clientName fallback same as demo` を足す（AC-18 の同値表は demo の案件で取るので崩れない）

### M-3 表示側の色・書体の検査と XSS の grep 範囲が名前で決まっていない（§4 U-P・U3・U4、DS-13・DT-21・DT-22）
- 問題: 版は Admin SDK が書くので Rules は中身を検査しない。`toDesignVersion` の検査（U-S2）は書く側だけで、**描画側の「非 hex なら既定の色」（正誤表 X-12 の行・DT-22 後半）にテスト名が無い**。palette が `background` に入る描画では、`url(https://x)` が有効な値になり外部 beacon になる。また DT-21 の grep 対象は TM が `src/shared/design/**` と書いたまま（正誤表で読み替えたのは DATA §9.2 だけ）
- 必要な変更: U-P に `non-hex palette/accent in props → default colour, no "url(" in markup`・`unknown font → default font` を足す。U3 の `designXss` の対象を列挙する: `src/features/design/**`・`src/shared/ai/design*.ts`・`src/live/pages/LiveDesign*.tsx`・`src/features/portal/PortalApprovalParts.tsx`（`DesignApprovalSection`）・`DeviceFrameView.tsx`。検査語に `dangerouslySetInnerHTML`・`innerHTML`・`srcDoc`・版の値の `href={`/`src={`・`url(` を入れ、検査したファイル数 > 0 を assert

### M-4 AI のモードをデプロイの外（Console・`gcloud run services update`）で変えると Q-10・DS-17 を迂回できる（§9 の `internal`・`on` 行）
- 問題: §9 は `internal`・`on` を「設定（platform-engineer）」とだけ書く。関門は `deploy-firebase.mjs` の functions の対象のときだけ走る（`deploy-firebase.mjs:243-246`）。Cloud Run の環境変数を Console で直すと関門を通らない
- 必要な変更: Runbook §6.3 に「`AI_DESIGN_MODE`・allowlist は `functions/.env.afro-cms-4a6ff` を変えて `deploy-firebase.mjs` で出すだけ。Console・gcloud で直接変えない」を書く。Release GO の確認（§9 の箇条）に「デプロイ後の `generatedesigncopytask`・`requestdesigncopy` の環境変数 `AI_DESIGN_MODE` の値（秘密ではない）を `gcloud run services describe` で読み、`off` を記録」を足す

### M-5 段の本番反映と `main` の差（床）（§1 Q-12・§9 の床）
- 問題: Q-12 は「`main` への merge は release GO まで」。段 1 を branch から出した後 `main` へ入るまでの間に、別の作業が `main`（または別 branch）から Rules を出すと、`design` を持つ案件が出来た後の本番が段 0 の床より前へ戻る（D-22: 基本情報・アーカイブ・アサインが全件失敗）。床の守りは Runbook の手順だけで、`deploy-firebase.mjs` に床の検査は無い（[FACT] grep `床|floor` 0 件）
- 必要な変更: Q-12 の「release GO」を「段 1 の本番反映の GO」と明記し、**段 1 を出したら同じ日に `main` へ merge**（サイトマップの前例 `ff9d831` と同じ）。それまでは他の Rules のデプロイを止める旨を Runbook §6.3 に書く。あわせて段 0 のビルドは共有の作業ツリーで checkout せず、`git worktree add` か `git archive <段0のSHA>` で行う（§9 の「チェックアウトしてビルド」を置き換え）。床を機械で守る検査（`validProject` の hasOnly に `design` が無い Rules は送らない）は任意（LOW 相当）だが、入れるなら U1-0 の範囲

### M-6 回答の保存の検査（DS-8）の拒否側にテスト名が無い（§4 U1-2）
- 問題: q-image・q-target は規則の文言 `sub` に**そのまま**入り、お客様が見る（TM F-6・`designContext.ts:190`）。DS-8 の文字数（text 120・longtext 600）・制御文字・向き制御（U+202E 等）・未知の qid・`answerMeta` の偽装（他人の byUid・過去の at）・`savedByName` の偽装が、U1-2 の列挙（DT-01〜03・06・08〜16・18・33＋mutation）に名前で無い
- 必要な変更: U1-2 に `dsgnReqOk rejects 121/601 chars, C0, U+202E, unknown qid`・`dsgnReqOk answerMeta byUid/at forged rejected`・`savedByName forged rejected` を足す。生成区間（Q-8）の出力は requirements と同じ関数を使うなら、その旨を書いて同じ関数に掛かっていることをテストで 1 件確認

### M-7 deploy-guard のテストが DT-27 の行を全部覆っていない（§4 U-F2）
- 問題: 列挙は `design-copy / code block / sitemap-only rejected` までで、DT-27 の「要件定義書のファイルだけ → 拒否」と、Q-10 の強化で増えた組み合わせ（H-2 の 3.）が無い
- 必要な変更: H-2 の 3. の 7 件で置き換え、§7 の unit 行の対応に DT-27 を明記。TM の DT-27 は INT で Q-10 に合わせて直す（internal は配線ありのときだけ通る）

## LOW

- **L-1**（§5 表の「get ≦ 20」）: 参照の上限は数字ではなく、既存の TEST-09 と同じ「`exists` の残り ≥ 1（emulator で実測）」で判定する（`adminRights.test.mjs:362,391`）。表の合格欄をその書き方に揃える。[INFERENCE] 承認は案件の更新と承認文書の作成の一括書き込みで、1 文書ごとの参照の上限と一括の上限の両方が効くため、実測の方が誤らない
- **L-2**（DS-4・DS-11 のテスト）: プロンプトの禁止事項（「入力の評価・悪口・社内の事情を文言にしない」）を `ai-design-payload` か PRM のスナップショットで 1 件固定。代理承認の「依頼者と承認者が同じ」の表示を U3／U4 のテストに 1 件
- **L-3**（取り下げ・やり直しの note）: note はお客様が承認の履歴で読む（TM A6）。入力欄に「この理由はお客様に見えます」が既存（スケジュール・サイトマップ）にあるなら同じ部品を使う、無ければ U3 に足す
- **L-4**（`requestDesignCopy` の入力）: `ai-design-request` に `strictInput unknown keys`・`requestId not UUID v4 → invalid-argument` を名前で足す（DS-10。U-F1 には同等がある）

## DS → Unit → テスト名の照合結果

| DS | 判定 | 注記 |
|---|---|---|
| DS-1 | OK | U1-2 DT-03（`design` 無し案件の r1 を含む）・U2 `client subscribes versions only`・U4 DT-04 |
| DS-2 | **不足（H-1）** | Rules 側は TEST-09 PATHS と DT-15 のみ。callable の認可表が無い |
| DS-3 | 要修正（M-1） | 数は 11／18／6。入れ子の形を契約へ |
| DS-4 | OK（L-2） | DT-07 は U3。プロンプト側の固定が無い |
| DS-5〜DS-7 | OK | U1-2 DT-08〜14・mutation、U2-0 の履歴 6 件 |
| DS-8 | 要修正（M-6） | 許可側と前提（DT-15・16）はある。拒否側の値検査が無い |
| DS-9 | 要修正（M-2） | DT-04・`live entry never uses sitemapFor/P1_PRESET` はある。demo の既定値の経路が残る |
| DS-10 | OK（L-4） | U-F1 は十分 |
| DS-11 | OK（L-2） | |
| DS-12 | OK | DT-18・19・UK-3 |
| DS-13 | 要修正（M-3） | 書く側は U-S2。描く側と grep 範囲 |
| DS-14〜DS-16 | OK | DT-23〜26。DS-16 は入力・出力の両方（U-F2）と TODO 横展開（INT） |
| DS-17 | **要修正（H-2・M-4・M-7）** | Q-10 の強化は採用。実装の持ち主と迂回経路 |
| DS-18・DS-19 | OK | DT-29〜31・§9 の invoker・RC-3・RC-4 |
| DS-20 | OK | Q-2・§5 の止める規則が DS-20 と一致 |
| DS-21 | 要修正（M-5） | 段の順と戻し先は正しい。`main` との差の間の床 |
| DS-22〜DS-24 | OK | DT-34・U5・Q-11 |
| RC-1〜RC-7 | OK | §9・§12 に全件。RC-3 に M-4 の環境変数の記録を足す |

## 未確認（本レビューで確かめていないもの）

- [UNKNOWN] 本番 Console の Rules が `a8a91073` のままか（§9 の段 0 前の確認。platform-engineer）
- [UNKNOWN] `deploy-firebase.mjs` 以外の経路（CI・手作業）で Rules・Functions が出る運用の有無（M-4・M-5 の前提。Runbook のとおり手動デプロイと推定）
- [INFERENCE] G1 の式数は未計測（UK-1。Wave 1 で親が実行）。本レビューの判定は計測結果に依存しない（止める規則の妥当性だけを見た）

---

## r2（差分確認のみ。`git diff aa3830a 7de28fa -- docs/design/LIVE_DESIGN_IMPL_PLAN.md`）

- 日付: 2026-11-29 ／ 担当: security-engineer（読み取りのみ）
- **判定: APPROVED**（r1 の HIGH 2・MEDIUM 7・LOW 4 はすべて計画上は解消。新しい HIGH は無い。新しい MEDIUM が 1 件あり、実装時の確認条件として U-F2 に持ち込む）

| 指摘 | 判定 | 確認した箇所（7de28fa） |
|---|---|---|
| H-1 callable の認可 | 解消 | U-F1・U-F2 に `authz matrix (DT-01/DT-02)`（7 種拒否＋admin 担当外・担当の許可・件数記録）、`ai-design-worker` に `role revoked between request and run → discard+refund`、§7 の functions の行に DT-01・DT-02 |
| H-2 Q-10 の関門が割れる | 解消 | Q-10: 検出の本体とテストは U-F2 だけ、`functions/lib` を import して export 名と `AI_DRAFT_PURGE_TARGETS` を読む。U5 から `deploy-firebase.mjs` を外した。deploy-guard は fixture の `functionsDir` で両方向の 7 件以上 |
| M-1 allowlist を形で固定 | 解消 | §3 U-S2 `DESIGN_CTX_SHAPE`（18 キー・入れ子・配列上限）・meta 6・`accent` はキー無し。U-S2 に入れ子の未知キー・配列上限・hash 安定のテスト。§2 で TM の DS-3・DT-05・DT-27 を INT が直す |
| M-2 demo の既定値 | 解消 | §3 U-S1 `clientName` 必須・`siteUrl: string\|null`（null なら domain は空）。U-S1 に `live entry has no demo literals`・`clientName fallback same as demo`・`siteUrl null → empty domain` |
| M-3 描画側の検査・XSS の範囲 | 解消 | U-P に非 hex・未知の書体・`url(` 無し。U3 `designXss` の対象 5 か所と検査語を列挙し、検査ファイル数 > 0 |
| M-4 Console での変更 | 解消 | Q-16 新設・§9（Runbook で禁止、`gcloud run services describe` で値を記録）・INT の Runbook 更新 |
| M-5 段と main の差 | 解消 | Q-12（段 1 を出した同じ日に merge、それまで他の Rules デプロイを止める）・§9（段 0 は `git worktree add`／`git archive` でビルド） |
| M-6 回答保存の拒否側 | 解消 | U1-2 に文字数・C0・U+202E・未知の qid・answerMeta／savedByName の偽装・同じ生成関数。Q-8 で requirements の区間は sha256 一致を固定 |
| M-7 DT-27 の網羅 | 解消 | U-F2 の deploy-guard の列挙（off・internal±配線・コメント行・export 無し・on±行±配線・要件定義書のファイルだけ・design-copy／コードブロック／sitemap だけ・VITE）・§7 の unit の行 |
| L-1 参照の上限 | 解消 | §5 は `exists` の残り ≥ 1（emulator で実測） |
| L-2 プロンプト・同一人物の代理 | 解消 | `ai-design-payload` のスナップショット・U3／U4 の「依頼と同じ人」 |
| L-3 note がお客様に見える | 解消 | U3 `withdraw/reopen note shows この理由はお客様に見えます`（既存の部品） |
| L-4 `requestDesignCopy` の入力 | 解消 | U-F2 `strictInput unknown keys`・`requestId not UUID v4 → invalid-argument` |

### r2 で見つけた点（新規）

- **[MEDIUM] r2-M-1 削除配線の検出が古い `functions/lib` を読むおそれ（Q-10・U-F2）**: [FACT] `scripts/deploy-firebase.mjs:243-246` の `main()` は `checkAiLegalClearance(project)` を**先に**、ビルドを含む `checkFunctionsBeforeDeploy()`（`test-functions.mjs` が `functions/` をビルド）を**後に**呼ぶ。検出が `functions/lib` を import する形だと、前回のビルドの lib（配線あり）を読んで internal を通し、その後に配線を外したソースがビルドされて出る、という逆転がありうる。**実装時の条件**: design の関門（Q-10 の検出）は lib のビルドの後に走らせる（例: 検出を `checkFunctionsBeforeDeploy()` の後へ移す、または検出の直前に `build:functions` を実行する）。あわせて import の対象は副作用の無いモジュール（`purge.ts` のビルド結果と export 名の一覧）に限り、`functions/lib/index.js` を import して `initializeApp` 等を起動しない。deploy-guard に `stale lib (wiring) + source without wiring → reject` を 1 件。HIGH にしない理由: 逆転には「配線のあるビルドの後に配線を外す」操作が要り、U5 は今回出さないため段 1 の時点では検出は常に拒否側に倒れる
- その他の追加（Q-13 DesignControls・Q-14 answerValidation の共用化・Q-15 型の一本化・INT-a の仮 export）にセキュリティ上の新しい論点は無い。Q-14 は要件定義書の入力検査を動かすので、要件定義書の既存 Rules・unit テストの件数が減らないことを INT の記録で確認する（回帰。既に testCmd にある）

### 未確認（r2）
- 本レビューは計画の差分だけを読んだ。実装・テストの実行結果は無い（実装後監査で DS-1〜24 と r2-M-1 を照合する）

---

## r3（差分確認のみ。`git diff 6247a66 a8ac12b -- docs/design/LIVE_DESIGN_DATA.md docs/design/LIVE_DESIGN_IMPL_PLAN.md`）

- 日付: 2026-11-29 ／ 担当: security-engineer（読み取りのみ）
- 変更: G1 の実測が不合格（IMPL §5.1・DATA §4.1。回答の保存 約 650・お客様の承認の projects 側 約 800（余裕 15%）・代理 約 850）。fallback ③ を、デザインのクライアント発の書き込み**すべて**に当てる（Q-17〜Q-21）。Rules は読み取りだけ（DS-1・E-5）で、書き込みは全員拒否（段 0 のまま）。`dsgnProjOk`・`dsgnApprOk`・`<GENERATED:design>` は作らない
- **判定: APPROVED（HIGH 0・MEDIUM 0・LOW 3）**。③ は DS-20 が許した 2 つの fallback の 1 つで、DS-20 の条件（DENY 表の全件を Functions へ移す・本人の承認は本人のトークン・Rules の approvals の design 分岐は false）を満たす。**r2 の一覧にあった認可は 1 つも失われていない**

### r2 の認可の一覧 → r3 の置き場（DATA §3.2・IMPL §4 U-F1）

| 観点 | r3 の置き場（TX 内のスナップショット） | 名前つきテスト | 判定 |
|---|---|---|---|
| E-6（サイトマップの前提） | `transitionDesign` approve・proxyApprove | `E-6 sitemap draft / revision mismatch rejected (AC-15)` | 維持 |
| archived | save・submit・transition の全 action（TX の案件。サーバーは archived を書かない＝事後も同じ） | `archived blocks`（save・transition）・submit の `assertCanEdit on TX snapshot` | 維持 |
| 担当（admin・アサインされた開発者） | save・withdraw・reopen・submit は `assertCanEdit`、TX で読み直す | `authz matrix`・`assignment removed before TX → denied` | 維持 |
| お客様本人・email_verified・disabled・email 不一致 | `resolveCaller`（token）＋`assertProjectClient`（TX で `accounts.projectId == pid`。`functions/src/design/common.ts`。`authz.ts` は不変） | 3 ファイル共通の `authz matrix (DT-01/DT-02)` の 7 種の拒否・`approve by other project client / developer / admin denied` | 維持 |
| 代理（admin だけ・proxy/actorRole/approvedVia はサーバーが付ける） | proxyApprove | `proxyApprove by developer/client denied`・`proxy fields forced by server`・`side/actorRole/approvedVia/actor* in input → invalid-argument` | 維持（Rules の「入力で偽る」型が、入力自体を拒否する型になり強くなった） |
| 代理・取り下げ・やり直しの note | 1〜200・C0・向き制御 | `note empty/201/C0/U+202E rejected`・`withdraw/reopen without note rejected` | 維持 |
| 自己依頼 → 自己代理（D-11。受容） | サーバーは許可（受容のまま）。表示は U3・U4 | `proxy by same requester shows 依頼と同じ人`（r2 の L-2） | 維持 |
| contentHash・revision | 入力・TX で読んだ版・要約の 3 者一致 | `stale hash/revision → conflict (X-6)` | 維持 |
| variant ∈ offered・selected == variant | approve 系。selected はサーバーが書く | `variant not offered / missing rejected`・`selected written from variant` | 維持 |
| 要約の差分の allowlist（7 キー・取り下げ／やり直しは status だけ） | サーバーが書くキーを action ごとの定数で持つ | `summary diff allowlist per action` | 維持 |
| editSeq（none = 0・初回 1） | save（`baseEditSeq` の一致・+1） | `baseEditSeq stale → conflict`・`2 tabs later save conflict` | 維持 |
| answerMeta・savedByName | サーバーが決める（変えた質問だけ `{TX の時刻, caller.uid}`・`accounts.name`）。入力に来たら拒否 | `answerMeta set only for changed qids, byUid = caller`・`removed qid drops meta`・`input savedByName/answerMeta/editSeq → invalid-argument`・`savedByName from accounts` | 維持（強化） |
| 文字の規則（6 問・text 120・longtext 600・空文字・C0・向き制御） | 共用 `validateDesignAnswers`（`src/shared/ai/designAnswers.ts`） | `answers 121/601/empty/C0/U+202E/unknown qid rejected`・`validator same outcomes as requirements Rules table` | 維持 |
| 保存中ゲート（none・draft だけ） | save（TX で要約の status を読む） | `save in requested/approved rejected (AC-08/AC-12)` | 維持 |
| 冪等・再送（replay） | ID はサーバーが `design-r{N}-{action}` で組む・`create()`。同じ内容なら成功＋WARN、違えば `aborted: conflict`。古い revision の再送は revision 一致と状態ゲートで拒否 | `duplicate approve → one record + WARN`・`different content same id → conflict`・`id built by server`・`state gate per action` | 維持 |
| TX の交差（submit・保存・遷移） | すべて callable の TX どうし（直列化） | `withdraw vs approve race: exactly one wins (DT-18・UK-3)`・submit の DT-18（保存と submit の交差） | 維持（UK-3 は INVESTIGATION REQUIRED のまま。再現できなければ「TX 内で読む」ことの単体固定と未再現の記録） |
| クライアントの直接書き込み | Rules 全拒否（`design/*`・`designVersions/*`・kind design の approvals・`projects.design` の要約） | U1-1 `client/dev/admin writes … all denied (stage 1)`・U1-2 `every role cannot write design summary keys`・`client cannot create design-r{N}-{action} for any action`・mutation 4 件（読み取りの拡大・kind design の開放・基本分岐の `hasOnly` に design） | 維持（Rules の DENY が単純になり、変異テストで固定） |

- H-1 の認可行列: U-F1 の 3 本（save・submit・transition。transition は action 別。お客様は approve だけ許可）に広がり、件数を記録する。`requestDesignCopy` は U-F2 のまま。**覆われている**
- 段と戻し方: 段 1 の Rules の差分は読み取り 2 か所だけ。戻すと読めなくなるだけで、書き込みは段 0 のまま全拒否。Functions の戻しは 5 関数の削除（§9・DATA §9.1 と一致）。段 0 の床・`validProject` が `design` キーを受け入れることは不変
- Release GO の確認対象は callable 4・worker 1 に更新済み（IMPL §9・§12）。callable は既存の `callableOpts`（App Check・CORS。`functions/src/sitemap/index.ts:13`）を使う

### LOW（実装時に確認。計画の変更は不要）

- **r3-L-1 重複の成功経路**: 「同じ ID・同じ内容 → 成功＋WARN」は、**要約と記録を書き直さない**こと、照合に actorUid を含めること（他人の再送を自分の成功に見せない）を `duplicate approve → one record + WARN` の中で assert する
- **r3-L-2 Rules の mutation が無くなった分の代わり**: r2 は Rules の変異テストで「検査を 1 つ外すと落ちる」を固定していた。r3 は §3.2 の各行が否定のテストを持つことで同等とみなす。実装後監査では、§3.2 の行数とテスト名の数が一致すること（取りこぼし＝R-11）を照合する
- **r3-L-3**（セキュリティではなく可用性）: `transitionDesign` が withdraw・reopen にも `requirements.status ≠ approved` を掛けると、要件定義書が差し戻されたときに取り下げられなくなる。意図かどうかを backend-engineer が確認（取り下げは安全側の操作なので、止めない方が良い [INFERENCE]）

### 未確認（r3）
- G1 の実測値は計画に書かれた値を読んだだけ（`[measure] G1-design` の出力は見ていない）。判定は「③ を選ぶこと」の妥当性で、値の再確認には依存しない
- 実装・テストの実行結果は無い。実装後監査で §3.2 と DS-1〜24・r2-M-1・r3-L-1〜L-2 を照合する
