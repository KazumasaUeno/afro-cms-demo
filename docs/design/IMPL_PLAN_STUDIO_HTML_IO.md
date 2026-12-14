# 実装計画: 採用デザインの HTML 書き出し → 手直し → 取り込み ＋ お客様の再承認

- Status: **r1・Plan Review 待ち**（作成 2026-12-14 lead-architect。実装者は自分で承認しない。Plan Review は 2 往復まで）
- 正本（再設計しない）: 要件 `REQ_STUDIO_HTML_IO.md` r3（AC-HIO-01..37）／脅威 `THREAT_STUDIO_HTML_IO.md` r1（SO-SEC-HIO-01..19・HIO-TEST-01..19。**§3 の HIGH 統制はすべて下の単位に入れた＝§3.2 の対応表**）／データ `DATA_STUDIO_HTML_IO.md` r1（本計画と同時に作成）。`THREAT_STUDIO_AI_ONLY`（SO-SEC）・`THREAT_STUDIO_IMAGES_PINS`（SO2-SEC）は引き続き有効
- 規模: **XL**（お客様の承認の新しい経路・保存型 XSS の新しい入口・個人情報を含むファイルの持ち出し・後工程の関門）→ security-engineer 同席・別系統モデルレビュー対象
- base: feat/studio-html-io 555f0d0。実装しない（この文書は計画だけ）
- ユーザーの順序の指定: **取り込みを先に作る**（D-HIO-5）→ §5 の出し方を 2 段（R-A 取り込み・戻す・書き出し ／ R-B 再承認）に分けた

## 0. INV-HIO の結果（コードを読んで決めたもの・残りは実装の確認点）

| # | 結果 | 確認方法 |
|---|---|---|
| INV-HIO-1 | [FACT] `injectCspMeta` は `<head>` の直後に CSP meta を入れ、`<head>` が無ければ `<html>` の直後・DOCTYPE の直後・先頭の順で `<head>…</head>` を**作る**。既存の CSP meta は**消さない**。`functions/src/present/sanitize.ts` にあり共有されていない（画面から呼べない）→ **P-4** | `functions/src/present/sanitize.ts:313-323` |
| INV-HIO-2 | [INFERENCE] 承認版の HTML に S-2〜S-4 を掛けても変わらない見込み: `neutralizeLinks` は href を消して末尾に `href="#"` を足す＝2 回目も同じ（`page.ts:174-178`）、`neutralizeFormControls` は部品が残っていない・button は `type="button"` を末尾に付け直す（`page.ts:156-171`）、コメントは保存検査で拒否済み（`unreadable-lt`）、CSP は head の先頭。**崩れうる点は charset の書き換えと書き出しの印・画像の埋め込みの往復**→ P-5・P-6 で設計し、**確認点 C-2**（実データの承認版で冪等をテスト）で確定 | 読んだ行は左 |
| INV-HIO-3 | [FACT] 背景は `data-pbg` を持つ要素の style の印 `url(data:,)` を差し込み時に置き換える。`studioSrcDoc` は img の src を**消して別の位置に足す**ので往復できない → 書き出しは `studioSrcDoc` を使わず、その場で値だけ置き換える専用の関数（P-6） | `src/features/studioAi/studioImages.ts:119-173` |
| INV-HIO-4 | [FACT] `build.status` は `declared`・`requested`・`approved`（と無し）。制作の reopen は approved → declared、withdraw は requested → declared ＝ **戻した後は手直し・再承認の依頼が再開できる**（A-HIO-8 の条件 `∉ {requested, approved}` で足りる） | `functions/src/build/transition.ts:21-23,124-126` |
| INV-HIO-5 | 系列は `designVersions` の外 `projects/{pid}/designRefine/r{N}/…`、監査は `assignedInternal`（THREAT §2.2 の回答どおり）→ DATA §2・§7 | THREAT §2.2 |
| INV-HIO-6 | [FACT] 案件を消す経路は無く、`purgeStudioAiProject` は `designVersions` を消さない → **系列も purge で消さない**（DATA §6）。保持期間は G-LEGAL の判断項目 | `functions/src/studioAi/handlers.ts:376-389`、Grep `recursiveDelete` |

**実装の確認点**（単位の最初に調べ、結果を本書に追記して Review。外れたら止める）:

- **C-1**（U0）: `buildStudioDesignManifest` が offered の数・`OFFERED_DESIGN_IDS` を固定で検査していないか。固定なら refine の分岐を足す（既存の 3 案の検査は変えない）
- **C-2**（U1）: アイグランの承認版（r{N}。本番の読み取りはユーザー許可・無ければ emulator の seed の AI 版）の全ページで「書き出し → 手を入れず取り込み」が `unchanged` になるか。ならないページは原因（charset・img の src の位置・inline の `data:image`・`data:font`）を記録し、AC-HIO-06 の扱いを lead が決める（TARGET。REQ §7.2）
- **C-3**（U1）: 最悪形 4 種（300KB）で正規化＋検査が 2 秒以内か（HIO-TEST-07）。超えたら P-12
- **C-4**（U2）: callable の `timeoutSeconds`・メモリの既存値（THREAT §7）。取り込みは既定値で足りる見込み（300KB・AI なし）

## 1. lead-architect の裁定

| # | 論点 | 裁定 | 理由 |
|---|---|---|---|
| P-1 | 系列の置き場 | `designRefine/r{N}`（DATA §2）。`designVersions` の下に置かない | SO-SEC-HIO-10。`dsgnVerVisible` の分岐に入る事故を避ける |
| P-2 | 正規化・検査の実装の場所 | **共有の純関数** `src/shared/ai/studioRefineHtml.ts` の `normalizeRefineImport`（S-1〜S-8。画像の存在の確認だけはサーバー）。画面のプレビュー（SO-SEC-HIO-03）・デモ（A-HIO-10。サーバーが無い）・callable が**同じ関数**を通る。サーバーは加えて `unsafeAfterHtml`（functions だけにある）と画像の存在・再検査 | 「プレビューで見た物＝保存される物」。デモにサーバーが無い |
| P-3 | `neutralizeLinks`・`neutralizeFormControls` は functions にしか無い（`studioAi/page.ts:77-178`。依存は正規表現だけ） | **`src/shared/ai/studioNeutralize.ts` へ移し、`page.ts` は同じ名前で re-export**（中身の変更なし。生成の経路のテストは無変更で green が完了条件） | 1.11（重複を作らない）。写すと 2 つが別々に直される |
| P-4 | CSP の入れ方（C-05・INV-HIO-1） | 共有の `injectRefineCsp`: `meta http-equiv` を**全部消してから**、`injectCspMeta` と**同じ出力の形**で 1 つ入れる。`<head>` が無ければ作る（拒否しない）。保存の直前に不変条件「CSP meta がちょうど 1 つ・`<head>` の最初の要素・値が `PRESENT_AFTER_CSP` と完全一致」を確かめ、違えば `no-csp`（SO-SEC-HIO-04）。`present/sanitize.ts` は変えない | ライブ提案の部品を変えない（Do Not Change）。出力の形を揃えるので承認版と同じ文字列になる |
| P-5 | charset（S-2「utf-8 に揃える」） | **書き換えない**: `<meta charset>` が utf-8（大小・引用符を問わない）ならそのまま、utf-8 以外は拒否（`shape`）、無ければ足さない | 書き換えると承認版との往復で 1 バイト変わる（AC-HIO-06）。画面は B-4 で UTF-8 を強制済み・srcdoc は文字列なので charset に依らない |
| P-6 | 書き出しの画像の埋め込みと書き出しの印 | 共有の `embedForExport` / `unembedForImport`: `<img data-pimg>` の `src="data:,"` と `data-pbg` の style の `url(data:,)` の**値だけ**をその場で置き換える（位置・他の属性を動かさない）。戻すは逆（バイト列の sha が根の版の `imgHashes` にあるときだけ。`data-pimg` が消えていれば sha から足し直す）。書き出しの印 `<meta name="afro-studio-export" …>` は `<head>` の CSP meta の直後に入れ、取り込みの S-2 で**黙って**消す（`fixed[]` に出さない） | 往復の冪等（AC-HIO-06）。`studioSrcDoc` は往復できない（INV-HIO-3） |
| P-7 | `design.refine` の持ち方（C-13） | REQ どおり `status` は approved のまま別項目。ただし**承認・取り下げの後も `{status:'none', revision}` を残す**（DATA §3）。`nextDesignRevision` を 3 つの依頼（新旧 AI・旧方式・再承認）で共有 | DF-1。番号の衝突で依頼が止まる |
| P-8 | 再承認の callable | 新しく 3 本: `designRefine`（op: status / import / revert）・`submitDesignRefine`（依頼）・`transitionDesignRefine`（withdraw / approve / proxyApprove）。**`transitionDesign` の承認の TX は変えない**（reopen に `refine-pending` を足すだけ） | 承認の TX（3 者一致・`SUMMARY_KEYS`）を壊さない。権限の判定は既存の `assertInHouseDesignEditor`・`assertProjectClient`・`assertProxyAdmin` を使い回す |
| P-9 | 写しの関数の共有（SO-SEC-HIO-13「同じ順序・同じ関数」） | `submitStudio.ts` の `copyOne` の検査部分と `verifiedImage` を `functions/src/design/versionCopy.ts` へ**切り出し**（挙動不変）、`submitStudio` と `submitRefine` が同じ関数を呼ぶ | 写しの規則が 2 か所に分かれない。`design-submit-studio.test.mjs` の無変更 green が完了条件 |
| P-10 | contentHash の式 | 変えない（`dsg-ai@1`・offered を `[selected]` で計算） | DATA §4 |
| P-11 | `data:` の扱い（SO-SEC-HIO-05） | 正規化の後に `data:,` 以外の `data:`（`data:image`・`data:font`・その他）が 1 つでも残れば拒否（`image-new`）。**C-2 で承認版に inline の data: があれば、その版は往復できない**と記録（緩めない） | THREAT の統制どおり |
| P-12 | 検査の二乗（H-7・HIO-T-05） | `checkStudioAiHtml` は**変えない**（差分 0 が AC-HIO-05）。C-3 で 2 秒を超えたら、正規化の**前**にタグ数の上限（C-2 の実データの最大の 4 倍・`too-complex`）を共有関数に足す | 検査の結果を変えない |
| P-13 | フラグ | `STUDIO_HTML_IO = off | internal | on`（DATA §5。既定 off・不明 off・関門の parse は綴り違いで throw）。画面は `designRefine({op:'status'})` の `mode` で区画を出し分け（Hosting には値を持たない＝**functions の値 1 つで dark に出せる**） | 既存の `STUDIO_AI_MODE`・`STUDIO_AI_IMAGES` と同じ型 |
| P-14 | A-HIO-14（承認後に前の承認版を「前の版」として見せる） | **段階 1 では出さない**（THREAT §2.2 の推奨）。今の Rules では読めない | Rules の分岐を増やさない |
| P-15 | 書き出しの組み立て | 画面（Firestore の読み取り＋画像の検査＋P-6）。サーバーの記録なし（A-HIO-5）。協力会社にはボタンを出さない（UI だけ＝THREAT §6 の受容。**ユーザー確認 D-1**） | REQ §8.1 |
| P-16 | 拒否の記録 | Firestore には書かない（TX を abort。REQ §7.5 の「何も書かない」）。構造化ログだけ（SO-SEC-HIO-18・19） | DATA §2.5 |
| P-17 | 品質チェックの関門 | `quality/check.ts`・`quality/na.ts` の `buildApproved` の直後に `designRefinePending` → `design-refine-pending`（多重の防御。A-HIO-8 で通常は起きない） | REQ §9A.5 |

## 2. 作業の単位（書き込み範囲は互いに素。各単位: テストを先に書いて赤 → 実装 → 緑）

> `src/shared/ai/` を触る単位は `npm run ai:gen && npm run ai:check` を完了条件に含む（生成物 `functions/src/ai/shared/` は**その単位が足した・変えたファイルだけ**をコミット。統合時に ai:gen を再実行して差分 0）。

### 2.1 波 A（先に並列。B・C はこれをコミットしてから分岐）

| U | 中身 | 書き込み範囲（これ以外を触らない） | 先に書くテスト | AC / 統制 |
|---|---|---|---|---|
| **U0 契約・フラグ・要約** | ①`src/shared/ai/studioRefine.ts`（新）: 型・上限（50 版・10MB・10 分 20 回・性能の目標）・reason の語彙（REQ §5.1・§7.5・§9A.3・§12.1 ＋ `history-full`・`too-complex`・`disabled`）・`refinePolicy`（op × 役割 × affiliation × mode × 要約 × 制作 × archived → reason。純関数）・`refineRootOf`（承認版の目録 → 根の番号・旧方式は `legacy-version`）・`nextDesignRevision`・`designRefineOf`（要約の refine の形の検査）・`versionPinStatus`（DF-7 の refine 分岐を含む）・書き出しの印の組み立て/読み取り・ファイル名 ②`studioDesignVersion.ts`: 目録の `kind:'refine'` の分岐（C-1。srcGen なし・offered 1 つ・`rootRevision`・`prevApprovedRevision`・`changedPages`）③flags: `STUDIO_HTML_IO` の param・`parseStudioHtmlIo`・`refineCustomerVisible`（DATA §5）④`design/common.ts` に**追加だけ**: `SUMMARY_KEYS` の 3 行（DATA §3）・`designRefinePending(p)`・系列の ref ヘルパ ⑤テスト用の seed `design-refine-fixture.mjs`（承認済み AI 版＋画像・系列・依頼中の refine・旧方式の承認） | `src/shared/ai/studioRefine.ts`（新）・`src/shared/ai/studioDesignVersion.ts`・生成物 2 つ・`functions/src/studioAi/flags.ts`・`functions/src/design/common.ts`（追加だけ）・`tests/unit/studioRefine.test.mjs`（新）・`tests/unit/studioDesignVersion.test.mjs`（追記）・`tests/functions/studio-ai-flags.test.mjs`（追記）・`tests/functions/design-refine-fixture.mjs`（新） | `refinePolicy` の全行（REQ §5.1 の 1〜8・§5.2 の表・§9A.3 の 1〜9・§9A.7）・目録の項目の集合（refine に系列の番号・uid・ack が無い＝AC-HIO-27 の形）・既存の 3 案の目録の項目の集合が不変・flags の表（off/internal/on/不明→off）・`nextDesignRevision`（refine の番号を越える）・`versionPinStatus`（refine requested → requested・current） | AC-HIO-04 の判定部・27（形）／SO-SEC-HIO-09（判定）・11 |
| **U1 正規化・画像の出し入れ（純関数）** | ①`studioNeutralize.ts`（新）へ P-3 の移動（`page.ts` は re-export だけ）②`studioRefineHtml.ts`（新）: `normalizeRefineImport`（S-1: 文字列・UTF-8 長 ≤300KB を**正規化の前に**・U+FFFD/NUL/孤立サロゲート → `shape`／S-2: コメント・`meta http-equiv`・`<link>`・書き出しの印の除去、読めない `<` → `&lt;`、P-4 の CSP、P-5 の charset／S-3・S-4／S-6: `checkStudioAiHtml`／S-7: P-11／S-8: 300KB／S-9: sha。返り値 `{ok, html, sha, bytes, fixed[], codes[], contacts, refs}`）・`cspInvariantOk`・`embedForExport`・`unembedForImport`（SO-SEC-HIO-06: png/jpeg/webp・1 枚 ≤ `eachBytes`・base64 の文字種・sha が `imgHashes` にあるものだけ）・`buildExportFile`（印・UTF-8・BOM なし） | `src/shared/ai/studioNeutralize.ts`（新）・`src/shared/ai/studioRefineHtml.ts`（新）・生成物 2 つ・`functions/src/studioAi/page.ts`（2 関数と fc* の本体を消して re-export の行だけ）・`tests/unit/designRefineIo.test.mjs`（新）・`tests/fixtures/studio-refine/*`（新） | IO-01〜07（REQ §13）・HIO-TEST-01（純関数側）・03（検査に落ちる物は html を返さない）・04（CSP の不変条件・壊した HTML → `no-csp`）・05（data: の種類ごと）・06・07（性能・300KB+1）・08・16・17。**往復の冪等**（`unembed(embed(x)) === x`・`normalize(x).html === x` を承認版の fixture で）。**完了条件**: `git diff` で `studioAiSaved.ts`・`present/afterHtml.ts` の差分 0、`studio-ai-*` の既存テストが無変更で green。C-2・C-3 の結果を本書に追記 | AC-HIO-05・06・07・08・09・10・11・22／SO-SEC-HIO-01（S 列）・03・04・05・06・07・08・16・17 |

### 2.2 波 B（サーバー・Rules・読み口。並列）

| U | 中身 | 書き込み範囲 | 先に書くテスト | AC / 統制 |
|---|---|---|---|---|
| **U2 取り込み・戻す・状態**（優先 1） | `functions/src/design/refine.ts`（新）`handleDesignRefine`: op `status`（mode・使える状態の reason・customerVisible の見込み）／`import`／`revert`。1 TX（DATA §2）: project・account（`assertInHouseDesignEditor`）・根の版の目録・系列の頭とページ・rate・冪等の鍵を読む → `refinePolicy` → `normalizeRefineImport` ＋ `unsafeAfterHtml` ＋ 画像の sha が根の版の `aiImg` にあり `isStudioImageDoc`（`getAll`・fieldMask）→ rev・ページ・html（create）・audit・rate を書く。拒否は何も書かずログだけ（P-16）。入力は REQ §5.2 のキーだけ（strictInput）。`callableOpts` | `functions/src/design/refine.ts`（新）・`tests/functions/design-refine.test.mjs`（新） | REF-01〜20（REQ §13）・HIO-TEST-01（直接呼び出し）・02（系列を改ざん→ status の読み口で拒否）・05・07（rate・300KB+1）・08・09（協力会社・affiliation 無し・担当外・お客様・未ログイン・inactive・他案件・承認版に無い pageKey → 同じ `permission-denied`）・18（canary。**一度わざとログに出して検出が落ちるのを確かめてから戻す**）。承認版・承認記録・要約・作業中の 3 案・`meta/lock`・台帳が 1 バイトも変わらない（AC-HIO-03・17） | AC-HIO-01〜04・06・07・09・10・11・13・14・15・17・18・20・25・35／SO-SEC-HIO-01・05・07・08・09・18 |
| **U3 再承認の依頼** | `functions/src/design/versionCopy.ts`（新。P-9 の切り出し）・`functions/src/design/submitRefine.ts`（新）`handleSubmitDesignRefine`: 入力 `{projectId, expectRefineHash, acks:[{pageKey, sha}]}`。事前読み → 変わったページを `versionCopy` で写す（検査 → `neutralizeLinks` → `replaceContactsInHtml` → 再検査・系列の sha を再計算して照合）→ 画像は根の版の `aiImg` から再検査して写す → TX で目録（DATA §4）・submit 記録・`design.refine`・`ack-r{M}`。同じ組の再送は既存の版を返す。`submitStudio.ts`・`submit.ts` の版の番号を `nextDesignRevision` へ | `functions/src/design/versionCopy.ts`（新）・`functions/src/design/submitRefine.ts`（新）・`functions/src/design/submitStudio.ts`（切り出しの置き換えと番号の 1 行）・`functions/src/design/submit.ts`（番号の 1 行）・`tests/functions/design-submit-refine.test.mjs`（新）・`tests/functions/design-submit-studio.test.mjs`・`design-submit.test.mjs`（**番号の衝突のケースを追記だけ**） | REF-21〜24（AC-HIO-27〜30）・HIO-TEST-11・13・14・15・12（依頼の後に系列を変えても版は不変）・§9A.3 の 9 条件を 1 本ずつ（画面を通さない）・`changedPages` の外のページは ack 不要・**取り下げの後の次の依頼（再承認・3 案とも）が番号を衝突させない**。**完了条件**: `design-submit-studio.test.mjs`・`design-submit.test.mjs` の既存のケースが無変更で green | AC-HIO-27〜30／SO-SEC-HIO-11・12・13・14・15 |
| **U4 再承認の遷移** | `functions/src/design/transitionRefine.ts`（新）: withdraw（`assertInHouseDesignEditor`・理由必須）／approve（`assertProjectClient`・`customerVisible === true`）／proxyApprove（`assertProxyAdmin`・理由必須）。TX で `refine.status === 'requested'`・入力の revision == `refine.revision`・contentHash が版と要約に一致・`variant === selected`・サイトマップの前提（SO-SEC-19 と同じ）・archived。承認で DATA §3 の `refineApprove` のキーだけを書く。記録の冪等は `recordMatches` を使い回す | `functions/src/design/transitionRefine.ts`（新）・`tests/functions/design-transition-refine.test.mjs`（新） | REF-25〜27（AC-HIO-31〜33）・HIO-TEST-12（revision・contentHash・variant 違い・refine が requested でない → 拒否）・internal の版はお客様の承認を拒否・代理承認は通る・承認記録に `kind:'refine'`・`changedPageCount`・代理・ログのカナリア 0 | AC-HIO-31〜33／SO-SEC-HIO-12 |
| **U5 既存の関門** | ①`design/transition.ts`: reopen で `refine.status === 'requested'` → `refine-pending`（他は不変）②`build/transition.ts`: declare・submit・approve・proxyApprove で `designRefinePending` → `design-refine-pending`（updateUrl・withdraw・reopen は不変）③`quality/check.ts`・`quality/na.ts`: P-17 | `functions/src/design/transition.ts`・`functions/src/build/transition.ts`・`functions/src/quality/check.ts`・`functions/src/quality/na.ts`・`tests/functions/design-transition.test.mjs`・`stg58-build-transition.test.mjs`・`stg58-quality-flow.test.mjs`・`quality-na.test.mjs`（**追記だけ**） | REF-28（AC-HIO-34）・HIO-TEST-12（制作側）・reopen × refine requested の表。**完了条件**: 4 つのテストファイルの既存のケースが無変更で green | AC-HIO-34／SO-SEC-HIO-12 |
| **U5p 版のピン** | `design/pins.ts` の版の状態を `versionPinStatus`（U0）に置き換え（refine の依頼中の版をお客様の requested・current として扱う。他は今と同じ結果） | `functions/src/design/pins.ts`・`tests/functions/design-pins.test.mjs`（追記だけ） | REF-30（AC-HIO-36）・依頼中の再承認の版にお客様がピン（mode on）・承認後は見るだけ・internal の版は拒否。既存のケースが無変更で green | AC-HIO-36 |
| **U6 Rules** | DATA §7: `dsgnVerVisible` の 3 つ目の分岐（THREAT §2.2 の式・`is map`）・版の目録の get のお客様の部分を「今の 2 分岐」または「refine の分岐 かつ `resource.data.get('customerVisible', false) == true`」・`designRefine/**` と `designRefineMeta` の match | `firestore.rules`・`tests/rules/design-refine.test.mjs`（新）・`tests/rules/fixtures.mjs`（seed の追加だけ） | RUL-01〜03・HIO-TEST-10（全行）・09 の Rules 側（自分の `affiliation` を internal に変える → 拒否）。**完了条件**: `design.test.mjs`・`studio-images-pins.test.mjs`・`design-pins.test.mjs` が無変更で green | AC-HIO-19・32（Rules）・37／SO-SEC-HIO-10 |
| **U8 画面の読み口と API** | `src/live/designRefineApi.ts`（新）: 3 callable の呼び出し・系列の読み取り（ページ一覧・履歴・HTML。**表示の前に sha の再計算と `checkStudioAiHtml`**＝SO-SEC-HIO-02）・書き出しのファイルの組み立て（画像を `loadStudioImages` で検査してから P-6）とダウンロード。`src/live/design.ts`: `designSummaryOf` に `refine`（`designRefineOf`）・`refineVersionToRead`（THREAT §2.2。`designVersionToRead` は変えない） | `src/live/designRefineApi.ts`（新）・`src/live/design.ts`・`tests/unit/designRefineRead.test.mjs`（新） | 改ざんした HTML・sha 不一致 → 表示不可・書き出し不可（HIO-TEST-02 の読み口・17）・書き出しのファイルの印と禁止文字（HIO-TEST-16）・`refineVersionToRead` の表（status × refine）・`designVersionToRead` の既存のテストが無変更で green | AC-HIO-21（読み口）・22／SO-SEC-HIO-02・16・17 |

### 2.3 波 C（画面。U8 の後に並列。U10 は U9 の後）

| U | 中身 | 書き込み範囲 | 先に書くテスト | AC / 統制 |
|---|---|---|---|---|
| **U9 手直しの区画（新しい部品だけ）** | `src/features/studioAi/refine/`（新）: `RefinePanel`（ページ一覧・押せない理由を文字で）・`RefinePageView`（今の手直しを `LiveFrame kind="after"`・端末幅・承認版と比べる・履歴・戻す・承認版のピンの一覧＝第 0 版のときだけ位置）・`RefineImportDialog`（B-1〜B-6 → U1 の `normalizeRefineImport` を通した物だけプレビュー・codes を出す・「AI の点検はありません」「連絡先 n 件」・確認のチェック・取り込み）・`RefineRequestArea`（変わったページ・比べる・ページごとの ack・連絡先の件数「確認画面では伏せて表示されます」・依頼・取り下げ・代理承認）・`refineUi.ts`（文言・reason の対応。純関数）。書き出しの近くの注意書き（REQ §12-5）。協力会社には書き出し・取り込み・依頼を出さない | `src/features/studioAi/refine/*`（新）・`tests/unit/refineUi.test.mjs`（新） | reason の全語彙に文言がある・押せない理由を出す・協力会社にボタンが無い・iframe が `sandbox=""` と `frameAttrs` と同一・**`dangerouslySetInnerHTML`・`innerHTML =`・`DOMParser` の結果の挿入・Blob URL の表示が新コードで 0 件**（Grep を完了条件に）・キーボードの順序と `aria-live`（AC-HIO-24 の単体側） | AC-HIO-12・16・21・24（単体）／SO-SEC-HIO-02・03・16 |
| **U10 配線（スタジオ・制作パネル）** | `StudioApprovalArea.tsx`: 承認版が offered 1 つ（refine）でも描ける・承認済みの表示の中に `RefinePanel`（mode が off・状態取得の失敗なら出さない。承認の区画は今どおり出す）。`LiveDesignStudioPage.tsx`: 配線。`LiveBuildPanel.tsx`・`LiveQualityData.tsx`: `design.refine` が requested のとき制作パネルは出したまま押せないボタンに「デザインの変更をお客様が確認中です」・reason の文言 | `src/features/studioAi/StudioApprovalArea.tsx`・`src/live/pages/LiveDesignStudioPage.tsx`・`src/live/pages/LiveBuildPanel.tsx`・`src/live/pages/LiveQualityData.tsx`・`tests/unit/studioAiUi.test.mjs`・`tests/unit/liveDesignUi.test.mjs`（追記だけ） | 承認前（none/draft/requested）に区画もボタンも無い（AC-HIO-01 の画面側）・旧方式の承認に区画が無い（AC-HIO-25）・依頼中に制作パネルが理由つきで残る（AC-HIO-34 の画面側）。既存の assert を変えない（変えるなら行と理由を報告） | AC-HIO-01・25・34（画面） |
| **U11 お客様ポータル** | `PortalApprovalPage` 第 4 段: `refineVersionToRead` が値を返すとき「デザインの変更の確認」: 採用案 1 つ・変わったページに「変更あり」・前の承認版と並べて比べる・全ページまとめて 1 回の承認（`transitionDesignRefine` approve）。`customerVisible !== true` は HTML を読まず「社内で確認中です」。語は「デザインの変更」（「手直し」を出さない）。系列・監査・取り込んだ人を読まない | `src/live/pages/PortalApprovalPage.tsx`・`src/features/portal/PortalAiDesignSection.tsx`・`src/live/portalDesign.ts`・`tests/unit/livePortalDesign.test.mjs`（追記）・`tests/unit/portalRefine.test.mjs`（新） | AC-HIO-23（取り込みだけではポータル・PDF が変わらない）・31（画面側）・37（画面が系列を読まない＝Grep）・iframe の sandbox と CSP（SO-SEC-01 の固定テストが無変更で green） | AC-HIO-23・31・37 |
| **U12 デモ（GitHub Pages）** | A-HIO-10: デモのスタジオに同じ区画。取り込み・戻す・依頼・代理承認はその場の表示だけ（保存しない）。U1 の共有関数をそのまま使う（デモでも検査は同じ） | `src/features/design/DesignStudioPage.tsx`・`src/features/design/demoStudioAi.ts`・`src/features/design/demoRefine.ts`（新）・`tests/unit/demoRefine.test.mjs`（新） | AC-HIO-26・`designDemoSame` 系の既存テストが green | AC-HIO-26 |

### 2.4 波 D（最後。統合した lib が要る）

| U | 中身 | 書き込み範囲 | 先に書くテスト | AC / 統制 |
|---|---|---|---|---|
| **U7 配線・関門・運用文書** | ①`functions/src/design/index.ts` に 3 callable（`designRefine`・`submitDesignRefine`（timeout 300s・512MiB＝今の依頼と同じ）・`transitionDesignRefine`）、`functions/src/index.ts` の export に 3 つ ②`scripts/deploy-firebase.mjs` に `checkStudioHtmlIoGuard`（`checkStudioImagesGuard` と同じ型）: 綴り違い throw／internal・on で `STUDIO_AI_MODE` が off なら止める／internal・on で `DATA_RETENTION_DRAFT.md` の印 `STUDIO-HTML-IO-RETENTION:` が無ければ止める／**on で法務の行 `AI-SCOPE: studio-html-io` が無ければ止める**／on で Rules のテスト件数 ≥1・失敗 0／functions/lib に 3 callable の export があること（配線漏れ）。呼び出しは既存の 2 か所（`:341-342` 付近・`:997-1002` 付近）③`functions/.env.afro-cms-4a6ff` は**コメントだけ**（値の行を足さない＝既定 off）④`DATA_RETENTION_DRAFT.md`（DATA §6 の印）・`RUNBOOK_FIREBASE.md`（止め方: off → 再 deploy・依頼中の再承認を先に取り下げる）・`AI_REQUIREMENTS_LEGAL_CLEARANCE.md`（REQ §15 を LEGAL REVIEW REQUIRED の候補として追記。**`AI-SCOPE` の行は書かない＝ユーザーの判断**）⑤purge が系列を消さないテスト | `functions/src/design/index.ts`・`functions/src/index.ts`・`scripts/deploy-firebase.mjs`・`tests/rules/studio-guard.test.mjs`（追記）・`functions/.env.afro-cms-4a6ff`（コメント）・`docs/design/DATA_RETENTION_DRAFT.md`・`docs/operations/RUNBOOK_FIREBASE.md`・`docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md`・`tests/functions/studio-ai-purge-keeps-version.test.mjs`（追記） | 関門の表（off は何も要求しない・internal×印なし・internal×STUDIO_AI_MODE off・on×法務の行なし・on×全部あり・綴り違い）・既存の関門のテストが無変更で green・purge の後も `designRefine` が残る・3 callable の定義に `enforceAppCheck` | HIO-TEST-19（監視の設定は platform。U7 では RUNBOOK に WARN の条件を書くだけ） |

- **統合の順**: U0・U1 → U2・U6・U8（R-A の範囲）→ U9 → U10 → U3・U4・U5・U5p・U11（R-B の範囲）→ U12 → **U7 を最後**。各段の統合後に Fast を全部
- **名前の固定**（並列の前提。本計画で決める）: callable `designRefine`・`submitDesignRefine`・`transitionDesignRefine`／共有の関数名（U0・U1 の表のとおり）／reason の語彙（U0 の `studioRefine.ts` が正）
- 同時進行（別セッションの main への修正）: 統合の前に `git fetch && git rebase origin/main`。重なりうるファイル: `functions/src/studioAi/page.ts`（U1）・`functions/src/design/submitStudio.ts`（U3）・`functions/src/design/pins.ts`（U5p）・`src/features/studioAi/StudioApprovalArea.tsx`（U10）・`scripts/deploy-firebase.mjs`（U7）・`docs/CHANGELOG.md`。意味が衝突したら止めて lead へ

## 3. テスト

### 3.1 段（`docs/rules/TEST_EXECUTION.md`）

| 段 | いつ | 中身 |
|---|---|---|
| Fast | 各単位・毎回 | `npm run test:unit`・該当の `test:functions`・`test:rules`・型・lint・`ai:check`（`node scripts/ai-verify.mjs` で要約）。**テストは emulators:exec の中だけ**（gcloud の既定が本番のため。memory: gcloud default project hazard） |
| L1 Focused | R-A・R-B の統合直後 | emulator＋seed: 承認済みの AI 版 → 書き出す → 手で直す（応募フォーム）→ 取り込む → 戻す（E2E-01〜04・06）。R-B: 依頼 → ポータルで承認（mode on）／代理承認（internal）→ 制作の宣言が依頼中は止まる（E2E-05・08・09） |
| L2 Smoke | 統合直後 | ログイン → 案件詳細 → スタジオ → ポータル → 制作パネル → 品質チェックの入口 |
| L3 Full | Release Candidate だけ | `DEFERRED_TO_RELEASE_GATE`。出す commit と同じ commit の PASS |

- Rules はエミュレータの緑だけを根拠にしない: お客様の再承認の版の読み取りを本番の Rules で 1 回確認（確認用の案件・qa）
- 別系統モデルレビュー（XL・認可・XSS）を統合後に 1 回

### 3.2 THREAT の統制 ↔ 単位（§3 の HIGH は全部ここ）

| 統制 | 重大度 | 単位 | テスト |
|---|---|---|---|
| SO-SEC-HIO-01（サーバーで S-1〜S-9 を順に・検査の差分 0・自動で消すのは S-2 の列挙だけ） | HIGH | U1・U2 | HIO-TEST-01 |
| SO-SEC-HIO-02（表示は `LiveFrame` だけ・表示前に sha と検査） | HIGH | U8・U9 | HIO-TEST-02 |
| SO-SEC-HIO-03（プレビューは共有関数を通した物だけ） | MED | U1・U9 | HIO-TEST-03 |
| SO-SEC-HIO-04（CSP の不変条件） | MED | U1 | HIO-TEST-04 |
| SO-SEC-HIO-05（埋め込みを受け取らない・根の版の画像だけ） | HIGH | U1・U2・U3 | HIO-TEST-05 |
| SO-SEC-HIO-06（画面の B-5 の制限） | HIGH | U1 | HIO-TEST-06 |
| SO-SEC-HIO-07（正規化前の 300KB・性能・rate） | MED | U1・U2 | HIO-TEST-07 |
| SO-SEC-HIO-08（U+FFFD・NUL・サロゲート・検査した物＝保存した物） | MED | U1・U2 | HIO-TEST-08 |
| SO-SEC-HIO-09（TX で役割・affiliation・担当・状態） | HIGH | U0・U2・U3・U4・U6 | HIO-TEST-09 |
| SO-SEC-HIO-10（Rules の refine の分岐・目録の customerVisible・系列は外） | HIGH | U6 | HIO-TEST-10 |
| SO-SEC-HIO-11（`design.refine` の許可リスト） | HIGH | U0・U3 | HIO-TEST-11 |
| SO-SEC-HIO-12（承認の照合・依頼中の取り込みと制作を止める） | HIGH | U2・U4・U5 | HIO-TEST-12 |
| SO-SEC-HIO-13（写しの再検査・sha の照合） | HIGH | U3 | HIO-TEST-13 |
| SO-SEC-HIO-14（ack は `{pageKey, sha}`・社内の記録） | MED | U3・U9 | HIO-TEST-14 |
| SO-SEC-HIO-15（再承認の版でも連絡先を置き換え） | MED | U3・U9 | HIO-TEST-15 |
| SO-SEC-HIO-16（書き出しに pid・会社名・uid を入れない） | MED | U0・U1・U8 | HIO-TEST-16 |
| SO-SEC-HIO-17（落ちる版は書き出さない） | LOW | U1・U8 | HIO-TEST-17 |
| SO-SEC-HIO-18（ログ・記録に本文を出さない） | MED | U2・U3・U4 | HIO-TEST-18 |
| SO-SEC-HIO-19（拒否の多発の WARN） | LOW | U7（RUNBOOK）＋ platform | HIO-TEST-19（リリース前に platform） |

- HIO-TEST-01〜19 は qa-engineer へ（各テストは「わざと違反させて落ちる」側を必ず持つ）。AC ごとのテストの置き場は REQ §13（REF / IO / RUL / E2E）に従い、単位は §2 の表の「AC / 統制」列

## 4. 変更しない部分（Do Not Change）

- **検査の関数** `checkStudioAiHtml`・`validateStudioSavedVariant`（`studioAiSaved.ts`）・`unsafeAfterHtml`（`present/afterHtml.ts`）: 差分 0（AC-HIO-05）
- `functions/src/present/*`（`injectCspMeta`・`buildAfterHtml` を含む）・`PRESENT_AFTER_CSP`・`LiveFrame` の sandbox / `frameAttrs`・`studioSrcDoc`
- **承認済みの版**（目録・`aiHtml`・`aiImg`・`contentHash`）と承認記録: 1 バイトも書き換えない（AC-HIO-03）。版を作るのは create だけ
- `transitionDesign` の承認・代理承認・取り下げの TX（変えるのは reopen の `refine-pending` の 1 条件だけ）・`SUMMARY_KEYS` の既存 5 行・`contentHash` の式（`dsg-ai@1`）
- `assertDesignEditor`・`assertInHouseDesignEditor` 本体（使い回すだけ）・`designApproved`（`build/common.ts:51`。別の判定を足す）
- `designVersionToRead`（今の承認版の表示）・旧方式（テンプレ）の版の描画と承認の経路
- 生成の経路（worker・Stitch・Claude への入力・台帳・`meta/lock`）。`neutralize*` は移すだけで中身を変えない
- `purgeStudioAiProject`・`STUDIO_AI_PROJECT_COLLECTIONS`・`STUDIO_AI_COLLECTIONS_EXPECTED`・`DESIGN_PIN_COLLECTIONS`
- `STUDIO_AI_MODE`・`STUDIO_AI_IMAGES` の意味。新しい依存パッケージ・キュー・Scheduler・Index を足さない
- **実質の変化（例外として報告する）**: ①版の番号の決め方が `max(revision, refine.revision)+1` になる（refine が無い案件では今と同じ値）②依頼中の再承認がある間、デザインの reopen・制作の宣言/依頼/承認・品質チェックの開始が止まる

## 5. 本番への出し方（各段にユーザーの GO を別に取る。デプロイはユーザーの指示があるときだけ）

順序は各段とも **Rules → Functions → Hosting**。

| 段 | 何を出す | 本番の状態 | 待つもの |
|---|---|---|---|
| R-A1 | Rules（U6。追加だけ・`design.refine` が無い間は今と同じ結果） | 不変 | Rules テスト green |
| R-A2 | Functions（U0〜U5p・U7 の全部。**`STUDIO_HTML_IO` は未設定＝off**） | callable は `disabled`。版の番号の式・reopen/制作/品質の追加条件は入るが `design.refine` が無いので結果は今と同じ | R-A1・関門（off は何も要求しない） |
| R-A3 | Hosting（U8〜U12） | 区画は mode off なので出ない（**dark**） | R-A2 |
| R-A4 | `.env` に `STUDIO_HTML_IO=internal` → Functions 再 deploy（関門: 保持の印・STUDIO_AI_MODE ≠ off） | 社内だけで取り込み・戻す・書き出し・**代理承認での再承認**（アイグラン） | ユーザー GO・D-1〜D-3 の回答 |
| G-LEGAL | ユーザーが REQ §15・THREAT §2.1 の受容（AI の点検なしでお客様に見せる）を判断し、行 `AI-SCOPE: studio-html-io` を記録（記録は lead、判断はユーザー） | — | **NEED CONFIRMATION。無ければ on は関門で止まる** |
| R-B | `.env` を `STUDIO_HTML_IO=on`（`STUDIO_AI_MODE=on` の案件でお客様の再承認） | お客様がポータルで再承認 | G-LEGAL・L3 PASS・platform の G-PLAT（WARN の設定・本番 Rules のドリフト） |

- D-HIO-5（取り込みを先に）: 実装の順は §2 の統合の順で R-A の範囲を先に閉じる。**取り込みだけ先に出す**場合は R-A2 の時点で U3〜U5p を含めない選択もできるが、`STUDIO_HTML_IO=internal` で依頼のボタンが見えて押すと失敗する → 含めない場合は U9 の依頼の区画を mode とは別に隠す（その場合は本書に差分を書いて Review）
- **戻し方**:
  1. R-B / R-A4 の戻し: `STUDIO_HTML_IO=off`（または internal）→ Functions 再 deploy（`defineString` のため即時ではない）。**依頼中の再承認は先に取り下げる**（off の間は取り下げの callable も `disabled` になるため、取り下げは戻す前に行う＝RUNBOOK に書く）
  2. R-A3 の戻し: Hosting を前の版へ clone（古い画面は `design.refine` を無視する＝DF-3。系列は見えなくなるだけ）
  3. R-A2 の戻し: Functions のコミットを revert → 再デプロイ。**依頼中の再承認が残っていると、前の版は `design.refine` を見ないので制作が進めてしまう** → 1. を先に
  4. R-A1 の戻し: Rules を前の版へ（お客様は再承認の版を読めなくなるだけ）
  5. **戻せないもの**: お客様に見せた再承認の版・承認記録・お客様の承認／書き出したファイル（担当者の PC に残る）

## 6. リスク（上位）

| # | リスク | 対策 |
|---|---|---|
| K-1 | **保存型 XSS の新しい入口**（担当者・他ツール経由の script） | サーバーで全検査（検査の関数は差分 0）・表示は `LiveFrame` だけ・表示前の sha と検査・Rules の write false・改ざん E2E |
| K-2 | **版の番号の式の変更**（DF-1）が既存の依頼に波及 | refine が無い案件では同じ値をテストで固定。新旧の依頼の既存テストを無変更で green |
| K-3 | 往復の冪等（AC-HIO-06）が実データで崩れる | C-2 で実測。崩れる原因ごとに記録し、検査を緩めずに lead が判断 |
| K-4 | 共有化（P-3 の neutralize の移動）が生成の経路を変える | 移すだけ・re-export・生成の経路のテストを無変更で green。main の並行修正と衝突しやすい（page.ts）→ rebase 手順 |
| K-5 | 依頼中に制作が止まる（お客様が承認しないまま） | 制作パネルに理由と日数。取り下げで戻る。**催促の通知は作らない**（REQ §11.1） |
| K-6 | 系列に本当の連絡先が残る・協力会社が読める・書き出しは記録が残らない | 受容リスク（THREAT §6）を `RUNBOOK`・法務の候補に記録。ユーザー確認 D-1 |
| K-7 | 検査の二乗による callable の遅延 | C-3 で実測・P-12 |
| K-8 | 別セッションの main の修正（studio-ai・pins・submitStudio）と衝突 | §2.4 の重なるファイル一覧・rebase・意味の衝突は止める |

## 7. ユーザーへ確認すること（NEED CONFIRMATION。実装は止めない＝R-A4・R-B の前に要る）

| # | 問い | 推奨 |
|---|---|---|
| D-1 | 協力会社の開発者は系列を「見るだけ」（D-HIO-7）だが、読める以上は HTML を手元に写せる。「書き出させない」は画面だけになる（THREAT §6） | 受容する（防ぐなら協力会社に手直しの区画自体を見せない＝D-HIO-7 の変更） |
| D-2 | 再承認の画面で、手直しで入れた本当の電話・メールも `[連絡先]` に伏せる（NC-HIO-10。security の既定） | 伏せる（制作は系列から書き出すので本当の値は失われない） |
| D-3 | 法務の記録: `on`（お客様の再承認）は行 `AI-SCOPE: studio-html-io` を必須にする。`internal`（社内の手直し・書き出し）は保持の印だけで出してよいか（書き出したファイルを社外の AI に入れない旨は画面と社内の規則で伝える） | internal は印だけで出す。on は G-LEGAL の後 |
| D-4 | 承認後に前の承認版をポータルで「前の版」として見せない（A-HIO-14 を段階 1 から外す） | 外す |

費用: AI 費用 0 円。保存・読み取りは月 数十円以下の見込み（DATA §9。未計測）。

## 8. 引き渡し条件

- 新しい callable・関門・purge の除外は**呼び出し元まで配線**し、呼ばれたことをテストで確かめる（U7 の lib の export 確認を含む）
- 重複を正常として捨てる分岐（同じ requestId・`unchanged`・同じ組の依頼・html の already-exists）は件数をログに出す
- 完了報告に AC・HIO-TEST ごとのテスト件数、C-1〜C-4 の結果、未計測（取り込みの所要時間・依頼の所要時間・月額）を「未計測」と書く

## 9. Plan Review 依頼

| 観点 | 担当 | 判定 |
|---|---|---|
| 単位の分け方・書き込み範囲の素・Do Not Change・版の番号の式（P-7）・リリース順・戻し | code-reviewer | （未） |
| §3.2 の統制の割り当て漏れ・P-2/P-4/P-5/P-6/P-11/P-16・DATA §3 の `status:'none'` | security-engineer | （未） |
| DATA の置き場・SoT・冪等の鍵・rate の文書の競合 | data-backend-architect | （未） |

**判定欄が空のまま実装へ渡さない。G-LEGAL が無いまま R-B を出さない。**
