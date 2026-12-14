# 実装計画: 採用デザインの HTML 書き出し → 手直し → 取り込み ＋ お客様の再承認

- Status: **r2・ready-for-implementation**（作成 2026-12-14 lead-architect。Plan Review r1 = security / data-backend-architect / code-reviewer すべて APPROVE WITH CHANGES・BLOCKER 0。HIGH・MED は全部 §10 のとおり反映済み。r2 の差分の確認は 2 往復目の範囲＝§10 の行だけ。実装者は自分で承認しない）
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
| P-3 | `neutralizeLinks`・`neutralizeFormControls` は functions にしか無い（`studioAi/page.ts:77-178`。依存は正規表現だけ） | **`src/shared/ai/studioNeutralize.ts` へ移し、`page.ts` は同じ名前で再公開**（中身の変更なし。生成の経路のテストは無変更で green が完了条件）。**再公開の書き方は固定（PR r1 CR-H2）**: `export { … } from` を**使わない**（commonjs では getter になり、`tests/functions/design-submit-studio.test.mjs:66` の `pageMod.neutralizeLinks = …` の代入が TypeError）。`page.ts` は `import * as shared from '../ai/shared/studioNeutralize'` ＋ `export const neutralizeLinks = shared.neutralizeLinks;`（`neutralizeFormControls` も同じ）。U3 の `versionCopy.ts` は **`../studioAi/page` から** import する（テストの差し替えが効く経路を 1 つに保つ） | 1.11（重複を作らない）。写すと 2 つが別々に直される |
| P-4 | CSP の入れ方（C-05・INV-HIO-1） | 共有の `injectRefineCsp`: `meta http-equiv` を**全部消してから**、`injectCspMeta` と**同じ出力の形**で 1 つ入れる。`<head>` が無ければ作る（拒否しない）。保存の直前に不変条件「CSP meta がちょうど 1 つ・`<head>` の最初の要素・値が `PRESENT_AFTER_CSP` と完全一致」を確かめ、違えば `no-csp`（SO-SEC-HIO-04）。`present/sanitize.ts` は変えない | ライブ提案の部品を変えない（Do Not Change）。出力の形を揃えるので承認版と同じ文字列になる |
| P-5 | charset（S-2「utf-8 に揃える」） | **書き換えない**: `<meta charset>` が utf-8（大小・引用符を問わない）ならそのまま、utf-8 以外は拒否（`shape`）、無ければ足さない | 書き換えると承認版との往復で 1 バイト変わる（AC-HIO-06）。画面は B-4 で UTF-8 を強制済み・srcdoc は文字列なので charset に依らない |
| P-6 | 書き出しの画像の埋め込みと書き出しの印 | 共有の `embedForExport` / `unembedForImport`: `<img data-pimg>` の `src="data:,"` と `data-pbg` の style の `url(data:,)` の**値だけ**をその場で置き換える（位置・他の属性を動かさない）。戻すは逆（バイト列の sha が根の版の `imgHashes` にあるときだけ。`data-pimg` が消えていれば sha から足し直す）。書き出しの印 `<meta name="afro-studio-export" …>` は `<head>` の CSP meta の直後に入れ、取り込みの S-2 で**黙って**消す（`fixed[]` に出さない） | 往復の冪等（AC-HIO-06）。`studioSrcDoc` は往復できない（INV-HIO-3） |
| P-7 | `design.refine` の持ち方（C-13） | REQ どおり `status` は approved のまま別項目。ただし**承認・取り下げの後も `{status:'none', revision}` を残す**（DATA §3）。`nextDesignRevision` を 3 つの依頼（新旧 AI・旧方式・再承認）で共有。**番号を使う箇所は全部この式へ（PR r1 DBA-H1＝CR-H1。1 つの指摘として直す）**: ①新しい版の番号（`submitStudio.ts:178`・`submit.ts:103`）②同じ依頼の再送の判定 `curRev === expectRevision + 1`（`submitStudio.ts:118`・`submit.ts:81`）→ `curRev === max(expectRevision, design.refine?.revision ?? 0) + 1` ③事前読みの記録 `designApprovalId(curRev + 1, 'submit')`（`submitStudio.ts:136` の doneSnap）→ `designApprovalId(nextDesignRevision(design), 'submit')` ④上限 `DESIGN_MAX_REVISION`（P-19） | DF-1。番号の衝突で依頼が止まる・再送の判定がずれると冪等が壊れる |
| P-8 | 再承認の callable | 新しく 3 本: `designRefine`（op: status / import / revert）・`submitDesignRefine`（依頼）・`transitionDesignRefine`（withdraw / approve / proxyApprove）。**`transitionDesign` の承認の TX は変えない**（reopen に `refine-pending` を足すだけ） | 承認の TX（3 者一致・`SUMMARY_KEYS`）を壊さない。権限の判定は既存の `assertInHouseDesignEditor`・`assertProjectClient`・`assertProxyAdmin` を使い回す |
| P-9 | 写しの関数の共有（SO-SEC-HIO-13「同じ順序・同じ関数」） | `submitStudio.ts` の `copyOne` の検査部分と `verifiedImage` を `functions/src/design/versionCopy.ts` へ**切り出し**（挙動不変）、`submitStudio` と `submitRefine` が同じ関数を呼ぶ | 写しの規則が 2 か所に分かれない。`design-submit-studio.test.mjs` の無変更 green が完了条件 |
| P-10 | contentHash の式 | 変えない（`dsg-ai@1`・offered を `[selected]` で計算） | DATA §4 |
| P-11 | `data:` の扱い（SO-SEC-HIO-05） | 正規化の後に `data:,` 以外の `data:`（`data:image`・`data:font`・その他）が 1 つでも残れば拒否（`image-new`）。**C-2 で承認版に inline の data: があれば、その版は往復できない**と記録（緩めない） | THREAT の統制どおり |
| P-12 | 検査の二乗（H-7・HIO-T-05） | `checkStudioAiHtml` は**変えない**（差分 0 が AC-HIO-05）。C-3 で 2 秒を超えたら、正規化の**前**にタグ数の上限（C-2 の実データの最大の 4 倍・`too-complex`）を共有関数に足す | 検査の結果を変えない |
| P-13 | フラグ | `STUDIO_HTML_IO = off | internal | on`（DATA §5。既定 off・不明 off・関門の parse は綴り違いで throw）。画面は `designRefine({op:'status'})` の `mode` で区画を出し分け（Hosting には値を持たない＝**functions の値 1 つで dark に出せる**） | 既存の `STUDIO_AI_MODE`・`STUDIO_AI_IMAGES` と同じ型 |
| P-14 | A-HIO-14（承認後に前の承認版を「前の版」として見せる） | **段階 1 では出さない**（THREAT §2.2 の推奨。D-4 決定済み）。今の Rules では読めない | Rules の分岐を増やさない |
| P-15 | 書き出しの組み立て | 画面（Firestore の読み取り＋画像の検査＋P-6）。サーバーの記録なし（A-HIO-5）。協力会社にはボタンを出さない（UI だけ＝THREAT §6 の受容。**D-1 決定済み: 受容リスクとして `SECURITY.md` に記録＝U7**） | REQ §8.1 |
| P-16 | 拒否の記録 | Firestore には書かない（TX を abort。REQ §7.5 の「何も書かない」）。構造化ログだけ（SO-SEC-HIO-18・19） | DATA §2.5 |
| P-17 | 品質チェックの関門 | `quality/check.ts`（`buildApproved` の判定・1ccfc5f 後の行）・`quality/na.ts:69`・**`quality/transition.ts:123`（submit・complete の `buildApproved`。PR r1 CR-M5）** の直後に `designRefinePending` → `design-refine-pending`（多重の防御。A-HIO-8 で通常は起きない） | REQ §9A.5 |
| P-18 | **U-R0: お客様の版の目録の読み取りを fail-closed に（PR r1 SEC-1〜3・CR-H3）** | `firestore.rules:600` のお客様の分岐を `clientOf(pid) && dsgnVerVisible(proj(pid).design, vid) && (resource.data.get('customerVisible', false) == true \|\| (!('source' in resource.data) && !('kind' in resource.data)))` にする。`source != 'studio-ai'` で判定しない（未知の source を通さない）。旧方式（テンプレ。`source`・`kind`・`customerVisible` が無い＝`studioDesignVersion.ts:85`）だけを今どおり通す。HTML-IO と独立の単位として**先に統合し、Hosting → Rules の順で先に出す**（画面が denied を「社内で確認中」と扱えるようになってから Rules を締める） | 今の Rules は `dsgnVerVisible` だけで、社内確認用の AI 版（`customerVisible:false`）の目録をお客様が get できる |
| P-19 | 版の上限 `DESIGN_MAX_REVISION = 50`（`common.ts:28`・`transition.ts:77`）を再承認も消費する（PR r1 DBA-H3） | 上限は**共有**（別の枠を作らない）。`submitDesignRefine` も `nextDesignRevision(design) > DESIGN_MAX_REVISION` → `revision-limit`（`submit.ts:104`・`submitStudio.ts:179` と同じ語）。`designRefine({op:'status'})` は `revisionsLeft` を返し、画面は残り 5 以下で依頼の区画に「あと n 回」を出す。到達後は 3 案の依頼・再承認とも新しい版を作れない（段階 1 に戻り道は無い＝§6 K-9。上限を上げるのは別の変更） | 上限を分けると `transition.ts:77` の検査と番号の式が 2 つになる |
| P-20 | `SUMMARY_KEYS` の型（PR r1 CR-H4。`common.ts:79` は `Record<DesignRecordAction, …>`） | **要約の key 用の型を分ける**: `export type DesignSummaryAction = DesignRecordAction \| 'refineSubmit' \| 'refineWithdraw' \| 'refineApprove'`、`SUMMARY_KEYS: Readonly<Record<DesignSummaryAction, readonly string[]>>`、`summaryUpdate(action: DesignSummaryAction, …)`。`DesignRecordAction` と `designApprovalId` は**変えない**（承認記録の ID は今の 5 語のまま。再承認の記録も `design-r{M}-{submit\|withdraw\|approve\|proxyApprove}`）。代理承認も `refineApprove` のキー（`approvedVia` で区別） | 既存の呼び出しは部分型なので無変更でコンパイルが通る。記録 ID の語彙を増やさない |
| P-21 | `STUDIO_HTML_IO=off` と取り下げ（PR r1 SEC-8） | **社内（`assertInHouseDesignEditor`）・admin の withdraw だけは `disabled` の対象外**（off でも通る）。import・revert・submit・approve・proxyApprove は off で `disabled`。画面: off で手直しの区画は出さないが、`design.refine.status === 'requested'` のとき制作パネル（U10）の「デザインの変更をお客様が確認中です」に社内・admin 向けの「取り下げる」を出す（mode に依らない） | off に戻すと依頼中の再承認が制作を止め続ける（取り下げる手段が消える） |

## 2. 作業の単位（書き込み範囲は互いに素。各単位: テストを先に書いて赤 → 実装 → 緑）

> `src/shared/ai/` を触る単位は `npm run ai:gen && npm run ai:check` を完了条件に含む（生成物 `functions/src/ai/shared/` は**その単位が足した・変えたファイルだけ**をコミット。統合時に ai:gen を再実行して差分 0）。

### 2.0 波 0（HTML-IO と独立。最初に統合し、単独で本番へ出せる＝§5 R-0）

| U | 中身 | 書き込み範囲（これ以外を触らない） | 先に書くテスト | AC / 統制 |
|---|---|---|---|---|
| **U-R0 お客様の版の目録を fail-closed に**（PR r1 SEC-1〜3・CR-H3） | ①Rules: P-18 の述語を関数 `dsgnVerClientOk(pid, vid)`（`resource.data` を見る）として足し、`designVersions/{vid}` の get のお客様の分岐だけに使う（子の `aiHtml`・`aiImg`・`designPins` への適用は U6）②画面の denied の扱い（**`dz.error` に混ぜない**）: `useLiveDesign`（`src/live/repositories.tsx:920-935` の版の購読 `v`）で、お客様・要約 `requested`/`approved`・版の読み取りが permission-denied のとき `versionDenied: true`・`error: null` を返す（案件の購読 `p` の denied は今どおり error）／`PortalApprovalPage.tsx:298-351`: `versionDenied` または目録の denied（`man.error`）を **internalOnly と同じ表示**「社内で確認中です」にする（エラー表示なし・承認ボタンなし・HTML の reader を張らない・トーストなし）／`LiveDesignPreviewPage.tsx`（`LiveApp.tsx:134` の `design-preview`）: 同じ条件で「社内で確認中です」（権限なしの画面にしない）③判定は純関数 `designVersionDeniedView(role, summaryStatus, error)` を `src/live/design.ts` に置き、3 か所が同じ関数を呼ぶ | `firestore.rules`（`designVersions/{vid}` の get の 1 行と関数 1 つ）・`tests/rules/design.test.mjs`（**追記。期待値が変わる既存の行は行番号と理由を報告**＝下）・`src/live/repositories.tsx`（`useLiveDesign` だけ）・`src/live/design.ts`（関数の追加だけ）・`src/live/pages/PortalApprovalPage.tsx`（298-351 のデザイン欄だけ）・`src/live/pages/LiveDesignPreviewPage.tsx`・`tests/unit/designVersionDenied.test.mjs`（新） | **Rules**（`design.test.mjs` に追記）: studio-ai の目録 × {requested の現行版, approved の現行版, 前の `approvedRevision`} × `customerVisible` {true, false, 無し, 文字列 `'true'`} → **true だけ通る**（前の承認版は `dsgnVerVisible` で今どおり拒否）／旧テンプレ（source 無し）は requested・approved で通る／`source:'x'`・`kind:'refine'` で customerVisible 無しは拒否／staff・admin は可、他案件のお客様・inactive・匿名は拒否／**述語の customerVisible の条件を外すとテストが落ちることを一度確かめる**。**UI 単体**: denied（要約 requested/approved）→ 「社内で確認中」・承認ボタン無し・reader を張らない・トースト無し・`LoadError` を出さない／案件の denied は今どおりエラー／`useLiveDesign` を使う他の画面（`LiveDesignRequirementsPage`・`LiveDesignStudioPage`＝社内）の結果が変わらない | SO-SEC-HIO-10 の前提・SO-INT（社内確認用の版をお客様に見せない） |

- U-R0 と既存テストの扱い（PR r1 CR-M6）: U-R0 は**既存の期待値を変えてよい唯一の単位**。ただし変えるのは「studio-ai の版で `customerVisible` が true でない目録をお客様が get する」行だけで、変えた行は全部（ファイル:行・前→後・理由）を報告に書く。他の単位（U5・U6 を含む）は「既存のケースを無変更で green」のまま
- 出す前の確認（platform）: 本番の Rules がリポジトリの `firestore.rules`（U-R0 の前の版）と同じか（ドリフト）。違えば止めて lead へ。本番の studio-ai の版で `customerVisible` を持たない物（bb4a389 より前の依頼）の件数を数える（0 でなければ、その版は R-0 の後にお客様から「社内で確認中」に見える＝意図どおりだが、承認待ちの案件が無いことを確かめる）

### 2.1 波 A（先に並列。B・C はこれをコミットしてから分岐）

| U | 中身 | 書き込み範囲（これ以外を触らない） | 先に書くテスト | AC / 統制 |
|---|---|---|---|---|
| **U0 契約・フラグ・要約** | ①`src/shared/ai/studioRefine.ts`（新）: 型・上限（50 版・10MB・10 分 20 回・性能の目標）・reason の語彙（REQ §5.1・§7.5・§9A.3・§12.1 ＋ `history-full`・`too-complex`・`disabled`）・`refinePolicy`（op × 役割 × affiliation × mode × 要約 × 制作 × archived → reason。純関数）・`refineRootOf`（承認版の目録 → 根の番号・旧方式は `legacy-version`）・`nextDesignRevision`・`designRefineOf`（要約の refine の形の検査）・`versionPinStatus`（DF-7 の refine 分岐を含む）・書き出しの印の組み立て/読み取り・ファイル名 ②`studioDesignVersion.ts`: 目録の `kind:'refine'` の分岐（C-1。srcGen なし・offered 1 つ・`rootRevision`・`prevApprovedRevision`・`changedPages`）③flags: `STUDIO_HTML_IO` の param・`parseStudioHtmlIo`・`refineCustomerVisible`（DATA §5）④`design/common.ts` に**追加だけ**: 型 `DesignSummaryAction` と `SUMMARY_KEYS` の 3 行・`summaryUpdate` の第 1 引数の型を `DesignSummaryAction` へ（P-20。既存 5 行・`DesignRecordAction`・`designApprovalId` は不変）・`designRefinePending(p)`・系列の ref ヘルパ・`nextDesignRevision`（P-7 の 4 か所が呼ぶ） ⑤テスト用の seed `design-refine-fixture.mjs`（承認済み AI 版＋画像・系列・依頼中の refine・旧方式の承認） | `src/shared/ai/studioRefine.ts`（新）・`src/shared/ai/studioDesignVersion.ts`・生成物 2 つ・`functions/src/studioAi/flags.ts`・`functions/src/design/common.ts`（追加だけ）・`tests/unit/studioRefine.test.mjs`（新）・`tests/unit/studioDesignVersion.test.mjs`（追記）・`tests/functions/studio-ai-flags.test.mjs`（追記）・`tests/functions/design-refine-fixture.mjs`（新） | `refinePolicy` の全行（REQ §5.1 の 1〜8・§5.2 の表・§9A.3 の 1〜9・§9A.7）・目録の項目の集合（refine に系列の番号・uid・ack が無い＝AC-HIO-27 の形）・既存の 3 案の目録の項目の集合が不変・flags の表（off/internal/on/不明→off）・`nextDesignRevision`（refine の番号を越える・refine が無ければ今と同じ値）・`versionPinStatus`（refine requested → requested・current）・`SUMMARY_KEYS` の既存 5 行が不変（型の分離で値が変わらない）・`refinePolicy` で off × withdraw（社内・admin）は通り、off × 他の op は `disabled`（P-21） | AC-HIO-04 の判定部・27（形）／SO-SEC-HIO-09（判定）・11 |
| **U1 正規化・画像の出し入れ（純関数）** | ①`studioNeutralize.ts`（新）へ P-3 の移動（`page.ts` は `export const 名前 = shared.名前` の再公開だけ。`export … from` は使わない）②`studioRefineHtml.ts`（新）: `normalizeRefineImport`（S-1: 文字列・UTF-8 長 ≤300KB を**正規化の前に**・U+FFFD/NUL/孤立サロゲート → `shape`／S-2: コメント・`meta http-equiv`・`<link>`・書き出しの印の除去、読めない `<` → `&lt;`、P-4 の CSP、P-5 の charset／S-3・S-4／S-6: `checkStudioAiHtml`／S-7: P-11／S-8: 300KB／S-9: sha。返り値 `{ok, html, sha, bytes, fixed[], codes[], contacts, refs}`）・`cspInvariantOk`・`embedForExport`・`unembedForImport`（SO-SEC-HIO-06: png/jpeg/webp・1 枚 ≤ `eachBytes`・base64 の文字種・sha が `imgHashes` にあるものだけ）・`buildExportFile`（印・UTF-8・BOM なし） | `src/shared/ai/studioNeutralize.ts`（新）・`src/shared/ai/studioRefineHtml.ts`（新）・生成物 2 つ・`functions/src/studioAi/page.ts`（2 関数と fc* の本体を消して re-export の行だけ）・`tests/unit/designRefineIo.test.mjs`（新）・`tests/fixtures/studio-refine/*`（新） | IO-01〜07（REQ §13）・HIO-TEST-01（純関数側）・03（検査に落ちる物は html を返さない）・04（CSP の不変条件・壊した HTML → `no-csp`）・05（data: の種類ごと）・06・07（性能・300KB+1）・08・16・17。**往復の冪等**（`unembed(embed(x)) === x`・`normalize(x).html === x` を承認版の fixture で）。**完了条件**: `git diff` で `studioAiSaved.ts`・`present/afterHtml.ts` の差分 0、`studio-ai-*` の既存テストが無変更で green。C-2・C-3 の結果を本書に追記 | AC-HIO-05・06・07・08・09・10・11・22／SO-SEC-HIO-01（S 列）・03・04・05・06・07・08・16・17 |

### 2.2 波 B（サーバー・Rules・読み口。並列）

| U | 中身 | 書き込み範囲 | 先に書くテスト | AC / 統制 |
|---|---|---|---|---|
| **U2 取り込み・戻す・状態**（優先 1） | `functions/src/design/refine.ts`（新）`handleDesignRefine`: op `status`（mode・使える状態の reason・customerVisible の見込み・`revisionsLeft`）／`import`／`revert`。**TX の外（入力と不変の根の版だけで決まる。PR r1 DBA-M4）**: 根の版の目録を読む → `normalizeRefineImport` ＋ `unsafeAfterHtml` ＋ 画像の sha が根の版の `aiImg` にあり `isStudioImageDoc`（`getAll`・fieldMask）。**TX の中**: project・account（`assertInHouseDesignEditor`）・系列の頭とページ・rate・冪等の鍵・`html/{sha}` の存在（fieldMask）を読み直し → `refinePolicy`（要約・制作・archived・担当を TX の値で）→ 冪等の照合（下）→ `expectCurSha` の照合 → rev・ページ・html（無ければ create）・audit・rate・鍵を書く。**冪等の鍵（PR r1 DBA-M5）**: 鍵は `designRefine/r{N}/req/{q-hex40}`（audit と別のコレクション）に `fp = sha256(op + ':' + pageKey + ':' + (htmlSha \| 'rev:' + toRev))` を持つ。同じ鍵で `fp` が違えば `invalid-argument`（`request-reuse`）。判定は **`expectCurSha` より先**（再送が「先を越された」に見えない）。`unchanged`（今の手直しと同じ sha）は**何も書かない（鍵も書かない）**＝AC-HIO-06 の「何も変わらない」と一致・再送しても同じ `unchanged` が返る。`history-full`（`cur ≥ 50`）は戻り道が無い（段階 1。§6 K-9）。拒否は何も書かずログだけ（P-16）。入力は REQ §5.2 のキーだけ（strictInput）。`callableOpts` | `functions/src/design/refine.ts`（新）・`tests/functions/design-refine.test.mjs`（新） | REF-01〜20（REQ §13）・HIO-TEST-01（直接呼び出し）・02（系列を改ざん→ status の読み口で拒否）・05・07（rate・300KB+1）・08・09（協力会社・affiliation 無し・担当外・お客様・未ログイン・inactive・他案件・承認版に無い pageKey → 同じ `permission-denied`）・18（canary。**一度わざとログに出して検出が落ちるのを確かめてから戻す**）・**12（`design.refine.status === 'requested'` の間の import・revert → `refine-pending`。PR r1 SEC-6）**・冪等（同じ requestId・同じ中身 → 前の結果／同じ requestId・別の中身 → `request-reuse`（`expectCurSha` が古くても先にこちら）／`unchanged` の後に鍵が無い）・`history-full`（50 版目の次）・off × import/revert → `disabled`。承認版・承認記録・要約・作業中の 3 案・`meta/lock`・台帳が 1 バイトも変わらない（AC-HIO-03・17） | AC-HIO-01〜04・06・07・09・10・11・13・14・15・17・18・20・25・35／SO-SEC-HIO-01・05・07・08・09・18 |
| **U3 再承認の依頼** | `functions/src/design/versionCopy.ts`（新。P-9 の切り出し）・`functions/src/design/submitRefine.ts`（新）`handleSubmitDesignRefine`: 入力 `{projectId, expectRefineHash, acks:[{pageKey, sha}]}`。事前読み → 変わったページを `versionCopy` で写す（検査 → `neutralizeLinks` → `replaceContactsInHtml` → 再検査・系列の sha を再計算して照合）→ 画像は根の版の `aiImg` から再検査して写す → TX で目録（DATA §4）・submit 記録・`design.refine`・`ack/r{M}`。**写すのは全ページ**（変わらないページも前の承認版の `aiHtml` から `r{M}/aiHtml` へ。版は単独で描ける＝REQ R-1。PR r1 DBA-M6）。**`changedPages` と `no-changes` は写した後（連絡先を置き換えた後）の sha** を前の承認版のページの sha と比べて決める。**再送の判定（PR r1 DBA-M7）**: `refine.status === 'requested' && refine.revision === M && 版 r{M} の workHash === 今の系列の workHash` のときだけ既存の版を返す。取り下げの後の同じ組は**新しい版**（M+1 以降）。上限: `nextDesignRevision(design) > DESIGN_MAX_REVISION` → `revision-limit`（P-19）。`versionCopy.ts` は `neutralizeLinks` を `../studioAi/page` から import（P-3）。**版の番号は P-7 の 4 か所すべて**（`submitStudio.ts:118`（再送の判定）・`:136`（doneSnap の `designApprovalId`）・`:178`（新しい番号）、`submit.ts:81`（再送の判定）・`:103`（新しい番号））を `nextDesignRevision` 系の式へ | `functions/src/design/versionCopy.ts`（新）・`functions/src/design/submitRefine.ts`（新）・`functions/src/design/submitStudio.ts`（切り出しの置き換えと番号の 3 か所）・`functions/src/design/submit.ts`（番号の 2 か所）・`tests/functions/design-submit-refine.test.mjs`（新）・`tests/functions/design-submit-studio.test.mjs`・`design-submit.test.mjs`（**番号の衝突のケースを追記だけ**） | REF-21〜24（AC-HIO-27〜30）・HIO-TEST-11・13・14・15・12（依頼の後に系列を変えても版は不変）・§9A.3 の 9 条件を 1 本ずつ（画面を通さない）・`changedPages` の外のページは ack 不要・**取り下げの後の次の依頼（再承認・3 案とも）が番号を衝突させない**・**refine 取り下げ後の 3 案の依頼の 2 回目の送信（再送）が duplicate として前の結果を返す**（`submitStudio`・`submit` とも。PR r1 CR-H1・DBA-H1）・取り下げ後に同じ組で依頼 → 新しい番号（M7）・変わらないページも `r{M}/aiHtml` にある・連絡先だけが違うページは `changedPages` に入らない（M6）・49 → 50 は通り 50 → 51 は `revision-limit`（refine と 3 案の両方）。**完了条件**: `design-submit-studio.test.mjs`・`design-submit.test.mjs` の既存のケースが無変更で green | AC-HIO-27〜30／SO-SEC-HIO-11・12・13・14・15 |
| **U4 再承認の遷移** | `functions/src/design/transitionRefine.ts`（新）: withdraw（`assertInHouseDesignEditor`・理由必須。**`STUDIO_HTML_IO=off` でも通る**＝P-21。テスト: off × withdraw 可・off × approve/proxyApprove は `disabled`）／approve（`assertProjectClient`・`customerVisible === true`）／proxyApprove（`assertProxyAdmin`・理由必須）。TX で `refine.status === 'requested'`・入力の revision == `refine.revision`・contentHash が版と要約に一致・`variant === selected`・サイトマップの前提（SO-SEC-19 と同じ）・archived。承認で DATA §3 の `refineApprove` のキーだけを書く。記録の冪等は `recordMatches` を使い回す | `functions/src/design/transitionRefine.ts`（新）・`tests/functions/design-transition-refine.test.mjs`（新） | REF-25〜27（AC-HIO-31〜33）・HIO-TEST-12（revision・contentHash・variant 違い・refine が requested でない → 拒否）・internal の版はお客様の承認を拒否・代理承認は通る・承認記録に `kind:'refine'`・`changedPageCount`・代理・ログのカナリア 0 | AC-HIO-31〜33／SO-SEC-HIO-12 |
| **U5 既存の関門** | ①`design/transition.ts`: reopen で `refine.status === 'requested'` → `refine-pending`（他は不変）②`build/transition.ts`: declare・submit・approve・proxyApprove で `designRefinePending` → `design-refine-pending`（updateUrl・withdraw・reopen は不変）③`quality/check.ts`・`quality/na.ts`・**`quality/transition.ts:123`（submit・complete）**: P-17。**`quality/check.ts` は main 1ccfc5f で proxyClient の変更が入った**（`parseCheckQuality`・`side` の決め方・import 行）→ U5 は**rebase の後に**着手し、足すのは `buildApproved` の判定の直後の 1 行だけ（proxyClient の分岐に触らない。代理のチェックも同じく止まる） | `functions/src/design/transition.ts`・`functions/src/build/transition.ts`・`functions/src/quality/check.ts`・`functions/src/quality/na.ts`・`functions/src/quality/transition.ts`・`tests/functions/design-transition.test.mjs`・`stg58-build-transition.test.mjs`・`stg58-quality-flow.test.mjs`・`quality-na.test.mjs`・`quality-proxy-client.test.mjs`（main で新設。**追記だけ**） | REF-28（AC-HIO-34）・HIO-TEST-12（制作側）・reopen × refine requested の表・品質の submit・complete・check（代理を含む）・na × refine requested → `design-refine-pending`。**完了条件**: 5 つのテストファイルの既存のケースが無変更で green（U-R0 以外は期待値を変えない＝PR r1 CR-M6） | AC-HIO-34／SO-SEC-HIO-12 |
| **U5p 版のピン** | `design/pins.ts` の版の状態を `versionPinStatus`（U0）に置き換え（refine の依頼中の版をお客様の requested・current として扱う。他は今と同じ結果） | `functions/src/design/pins.ts`・`tests/functions/design-pins.test.mjs`（追記だけ） | REF-30（AC-HIO-36）・依頼中の再承認の版にお客様がピン（mode on）・承認後は見るだけ・internal の版は拒否。既存のケースが無変更で green | AC-HIO-36 |
| **U6 Rules** | DATA §7: `dsgnVerVisible` の 3 つ目の分岐（THREAT §2.2 の式・`is map`・**`design.get('refine', null)`** で読む＝PR r1 DBA-M8）。**お客様の分岐はすべて U-R0 の述語 `dsgnVerClientOk` を使う**（版の目録の get＝U-R0 のまま・子の `aiHtml`・`aiImg`・`designPins` の get/list も親の目録の `customerVisible == true` か旧方式のときだけ。PR r1 SEC-4）。`kind` の無い既存の版は AI 版（または旧方式）として扱う。**明示の行（PR r1 SEC-5）**: お客様は `designRefine/**`（頭・pages・revs・html・audit・req・ack）を全部拒否／協力会社の開発者は `audit`・`req`・`ack` を拒否・頭・pages・revs・html は可（D-1）／`designRefineMeta/**` は admin だけ／すべて write false・`{document=**}` を使わない | `firestore.rules`・`tests/rules/design-refine.test.mjs`（新）・`tests/rules/fixtures.mjs`（seed の追加だけ） | RUL-01〜03・HIO-TEST-10（全行）・09 の Rules 側（自分の `affiliation` を internal に変える → 拒否）・**refine の目録で `customerVisible` 無し・false は `refine.status == 'requested'` でもお客様の get・子の aiHtml/aiImg を拒否**・上の明示の行を 1 行 1 ケース・`design.refine` が無い案件で refine の分岐が評価エラーにならない。**完了条件**: `design.test.mjs`（U-R0 の後の状態）・`studio-images-pins.test.mjs`・`design-pins.test.mjs` が無変更で green | AC-HIO-19・32（Rules）・37／SO-SEC-HIO-10 |
| **U8 画面の読み口と API** | `src/live/designRefineApi.ts`（新）: 3 callable の呼び出し・系列の読み取り（ページ一覧・履歴・HTML。**表示の前に sha の再計算と `checkStudioAiHtml`**＝SO-SEC-HIO-02）・書き出しのファイルの組み立て（画像を `loadStudioImages` で検査してから P-6）とダウンロード。`src/live/design.ts`: `designSummaryOf` に `refine`（`designRefineOf`）・`refineVersionToRead`（THREAT §2.2。`designVersionToRead` は変えない） | `src/live/designRefineApi.ts`（新）・`src/live/design.ts`・`tests/unit/designRefineRead.test.mjs`（新） | 改ざんした HTML・sha 不一致 → 表示不可・書き出し不可（HIO-TEST-02 の読み口・17）・書き出しのファイルの印と禁止文字（HIO-TEST-16）・`refineVersionToRead` の表（status × refine）・`designVersionToRead` の既存のテストが無変更で green | AC-HIO-21（読み口）・22／SO-SEC-HIO-02・16・17 |

### 2.3 波 C（画面。U8 の後に並列。U10 は U9 の後）

| U | 中身 | 書き込み範囲 | 先に書くテスト | AC / 統制 |
|---|---|---|---|---|
| **U9 手直しの区画（新しい部品だけ）** | `src/features/studioAi/refine/`（新）: `RefinePanel`（ページ一覧・押せない理由を文字で）・`RefinePageView`（今の手直しを `LiveFrame kind="after"`・端末幅・承認版と比べる・履歴・戻す・承認版のピンの一覧＝第 0 版のときだけ位置）・`RefineImportDialog`（B-1〜B-6 → U1 の `normalizeRefineImport` を通した物だけプレビュー・codes を出す・「AI の点検はありません」「連絡先 n 件」・確認のチェック・取り込み）・`RefineRequestArea`（変わったページ・比べる・ページごとの ack・連絡先の件数「確認画面では伏せて表示されます」・依頼・取り下げ・代理承認）・`refineUi.ts`（文言・reason の対応。純関数）。書き出しの近くの注意書き（REQ §12-5）。協力会社には書き出し・取り込み・依頼を出さない | `src/features/studioAi/refine/*`（新）・`tests/unit/refineUi.test.mjs`（新） | reason の全語彙に文言がある・押せない理由を出す・協力会社にボタンが無い・iframe が `sandbox=""` と `frameAttrs` と同一・**`dangerouslySetInnerHTML`・`innerHTML =`・`DOMParser` の結果の挿入・Blob URL の表示が新コードで 0 件**（Grep を完了条件に）・キーボードの順序と `aria-live`（AC-HIO-24 の単体側） | AC-HIO-12・16・21・24（単体）／SO-SEC-HIO-02・03・16 |
| **U10 配線（スタジオ・制作パネル）** | `StudioApprovalArea.tsx`: 承認版が offered 1 つ（refine）でも描ける・承認済みの表示の中に `RefinePanel`（mode が off・状態取得の失敗なら出さない。承認の区画は今どおり出す）。`LiveDesignStudioPage.tsx`: 配線。`LiveBuildPanel.tsx`・`LiveQualityData.tsx`: `design.refine` が requested のとき制作パネルは出したまま押せないボタンに「デザインの変更をお客様が確認中です」・reason の文言・社内・admin には「取り下げる」（mode に依らない＝P-21）。**`LiveQualityData.tsx` は main 1ccfc5f で代理チェックの変更が入った** → rebase の後に着手し、足すのは refine の文言だけ | `src/features/studioAi/StudioApprovalArea.tsx`・`src/live/pages/LiveDesignStudioPage.tsx`・`src/live/pages/LiveBuildPanel.tsx`・`src/live/pages/LiveQualityData.tsx`・`tests/unit/studioAiUi.test.mjs`・`tests/unit/liveDesignUi.test.mjs`（追記だけ） | 承認前（none/draft/requested）に区画もボタンも無い（AC-HIO-01 の画面側）・旧方式の承認に区画が無い（AC-HIO-25）・依頼中に制作パネルが理由つきで残る（AC-HIO-34 の画面側）。既存の assert を変えない（変えるなら行と理由を報告） | AC-HIO-01・25・34（画面） |
| **U11 お客様ポータル** | `PortalApprovalPage` 第 4 段: `refineVersionToRead` が値を返すとき「デザインの変更の確認」: 採用案 1 つ・変わったページに「変更あり」・前の承認版と並べて比べる・全ページまとめて 1 回の承認（`transitionDesignRefine` approve）。`customerVisible !== true` は HTML を読まず「社内で確認中です」。語は「デザインの変更」（「手直し」を出さない）。系列・監査・取り込んだ人を読まない | `src/live/pages/PortalApprovalPage.tsx`・`src/features/portal/PortalAiDesignSection.tsx`・`src/live/portalDesign.ts`・`tests/unit/livePortalDesign.test.mjs`（追記）・`tests/unit/portalRefine.test.mjs`（新） | AC-HIO-23（取り込みだけではポータル・PDF が変わらない）・31（画面側）・37（画面が系列を読まない＝Grep）・iframe の sandbox と CSP（SO-SEC-01 の固定テストが無変更で green） | AC-HIO-23・31・37 |
| **U12 デモ（GitHub Pages）** | A-HIO-10: デモのスタジオに同じ区画。取り込み・戻す・依頼・代理承認はその場の表示だけ（保存しない）。U1 の共有関数をそのまま使う（デモでも検査は同じ） | `src/features/design/DesignStudioPage.tsx`・`src/features/design/demoStudioAi.ts`・`src/features/design/demoRefine.ts`（新）・`tests/unit/demoRefine.test.mjs`（新） | AC-HIO-26・`designDemoSame` 系の既存テストが green | AC-HIO-26 |

### 2.4 波 D（最後。統合した lib が要る）

| U | 中身 | 書き込み範囲 | 先に書くテスト | AC / 統制 |
|---|---|---|---|---|
| **U7 配線・関門・運用文書** | ①`functions/src/design/index.ts` に 3 callable（`designRefine`・`submitDesignRefine`（timeout 300s・512MiB＝今の依頼と同じ）・`transitionDesignRefine`）、`functions/src/index.ts` の export に 3 つ ②`scripts/deploy-firebase.mjs` に `checkStudioHtmlIoGuard`（`checkStudioImagesGuard` と同じ型）: 綴り違い throw／internal・on で `STUDIO_AI_MODE` が off なら止める／internal・on で `DATA_RETENTION_DRAFT.md` の印 `STUDIO-HTML-IO-RETENTION:` が無ければ止める／**on で法務の行 `AI-SCOPE: studio-html-io` が無ければ止める**／on で Rules のテスト件数 ≥1・失敗 0／functions/lib に 3 callable の export があること（配線漏れ）。呼び出しは既存の 2 か所（`:341-342` 付近・`:997-1002` 付近）③`functions/.env.afro-cms-4a6ff` は**コメントだけ**（値の行を足さない＝既定 off）④`DATA_RETENTION_DRAFT.md`（DATA §6 の印）・`RUNBOOK_FIREBASE.md`（止め方: off → 再 deploy・依頼中の再承認は先に取り下げるのが基本＝off でも取り下げは通る（P-21）・R-A4 で依頼した後は Functions を前の版へ戻せない（§5 戻し方 3.））・`AI_REQUIREMENTS_LEGAL_CLEARANCE.md`（REQ §15 を LEGAL REVIEW REQUIRED の候補として追記。**`AI-SCOPE` の行は書かない＝ユーザーの判断**）⑤purge が系列を消さないテスト ⑥**受容リスク D-1 の記録（PR r1 SEC-7）**: リポジトリ直下の `SECURITY.md`（アプリの受容リスクの台帳。`docs/apps/afro-cms/SECURITY.md` は**このリポジトリに無い**＝`docs/apps/afro-cms/` は AWS の資料 2 つだけ。確認 2026-12-14 `ls`）に `R-2026-12-14-01`: 協力会社の開発者は系列を読めるので HTML を手元に写せる・「書き出させない」は画面だけ・判断 lead（12-14、ユーザー「残課題を終わらせて」を受けた既定）・条件（協力会社の読み取りの範囲が広がったら取り消す・書き出しの記録が要る案件が出たら取り消す） | `functions/src/design/index.ts`・`functions/src/index.ts`・`scripts/deploy-firebase.mjs`・`tests/rules/studio-guard.test.mjs`（追記）・`functions/.env.afro-cms-4a6ff`（コメント）・`docs/design/DATA_RETENTION_DRAFT.md`・`docs/operations/RUNBOOK_FIREBASE.md`・`docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md`・`SECURITY.md`（追記だけ）・`tests/functions/studio-ai-purge-keeps-version.test.mjs`（追記） | 関門の表（off は何も要求しない・internal×印なし・internal×STUDIO_AI_MODE off・on×法務の行なし・on×全部あり・綴り違い）・既存の関門のテストが無変更で green・purge の後も `designRefine` が残る・3 callable の定義に `enforceAppCheck` | HIO-TEST-19（監視の設定は platform。U7 では RUNBOOK に WARN の条件を書くだけ） |

- **統合の順**: **U-R0（単独で先に統合。§5 R-0 で先に出せる）** → U0・U1 → U2・U6・U8 → U9 → U10 → U3・U4・U5・U5p・U11（U11 は U-R0 の後の `PortalApprovalPage.tsx` に足す）→ U12 → **U7 を最後**。各段の統合後に Fast を全部。**R-A（internal）で出す範囲は U3〜U5p を含む全部**（PR r1 CR-M7。§5）
- **名前の固定**（並列の前提。本計画で決める）: callable `designRefine`・`submitDesignRefine`・`transitionDesignRefine`／共有の関数名（U0・U1 の表のとおり）／reason の語彙（U0 の `studioRefine.ts` が正。`request-reuse` を足す）／Rules の関数 `dsgnVerClientOk`（U-R0）
- 同時進行（別セッションの main への修正）: **最初に 1 回 rebase する**（着手前。base 555f0d0 → 今の main 1ccfc5f。1ccfc5f は品質チェックの代理（proxyClient）: `functions/src/quality/check.ts`・`core.ts`・`src/live/quality.ts`・`src/live/pages/LiveQualityData.tsx`・`LiveQualityPage.tsx`・`tests/functions/quality-proxy-client.test.mjs`（新）・`tests/unit/stg58UiQuality.test.mjs`）。**重なり**: `quality/check.ts`（U5。1 行の追加だけ・proxyClient の分岐に触らない）・`LiveQualityData.tsx`（U10。文言の追加だけ）。`core.ts`・`quality.ts`・`LiveQualityPage.tsx` は書き込み範囲の外。以後も統合の前に `git fetch && git rebase origin/main`。重なりうるファイル: `functions/src/studioAi/page.ts`（U1）・`functions/src/design/submitStudio.ts`（U3）・`functions/src/design/pins.ts`（U5p）・`functions/src/quality/*.ts`（U5）・`src/features/studioAi/StudioApprovalArea.tsx`（U10）・`src/live/pages/LiveQualityData.tsx`（U10）・`src/live/pages/PortalApprovalPage.tsx`・`src/live/repositories.tsx`（U-R0・U11）・`firestore.rules`（U-R0・U6）・`scripts/deploy-firebase.mjs`（U7）・`docs/CHANGELOG.md`。意味が衝突したら止めて lead へ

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
- **実質の変化（例外として報告する）**: ①版の番号の決め方が `max(revision, refine.revision)+1` になる（refine が無い案件では今と同じ値。再送の判定・doneSnap も同じ式）②依頼中の再承認がある間、デザインの reopen・制作の宣言/依頼/承認・品質チェックの開始/完了/チェック/対象外が止まる ③**U-R0: お客様は `customerVisible` が true でない AI 版の目録を読めなくなる**（社内確認用の版。画面は「社内で確認中です」）④`SUMMARY_KEYS` の型が `DesignSummaryAction` になる（値の既存 5 行は不変）

## 5. 本番への出し方（各段にユーザーの GO を別に取る。デプロイはユーザーの指示があるときだけ）

順序は R-0 だけ **Hosting → Rules**（締める変更なので、画面が denied を扱えるようになってから Rules を出す）。R-A 以降は **Rules → Functions → Hosting**（足すだけの変更）。

| 段 | 何を出す | 本番の状態 | 待つもの |
|---|---|---|---|
| R-0a | Hosting（U-R0 の画面の denied の扱い） | 不変（今の Rules では denied が起きない） | U-R0 の単体・Rules テスト green |
| R-0b | Rules（U-R0 の述語） | お客様は `customerVisible` が true でない AI 版の目録を読めない（社内確認用の版は「社内で確認中です」）。アイグランは社内確認用の版を代理承認済み＝お客様の画面は「社内で確認中です」のまま | R-0a・platform の本番 Rules のドリフト確認・`customerVisible` を持たない本番の AI 版の件数（§2.0） |
| R-A1 | Rules（U6。追加だけ・`design.refine` が無い間は今と同じ結果） | 不変 | R-0b・Rules テスト green |
| R-A2 | Functions（**U0〜U5p（U3・U4・U5・U5p を含む）**・U7 の全部。**`STUDIO_HTML_IO` は未設定＝off**） | callable は `disabled`（withdraw だけ P-21 で通るが、依頼中の refine が無いので結果は無い）。版の番号の式・reopen/制作/品質の追加条件は入るが `design.refine` が無いので結果は今と同じ | R-A1・関門（off は何も要求しない） |
| R-A3 | Hosting（U8〜U12） | 区画は mode off なので出ない（**dark**） | R-A2 |
| R-A4 | `.env` に `STUDIO_HTML_IO=internal` → Functions 再 deploy（関門: 保持の印・STUDIO_AI_MODE ≠ off） | 社内だけで取り込み・戻す・書き出し・**代理承認での再承認**（アイグラン） | ユーザー GO（D-1〜D-4 は決定済み＝§7） |
| G-LEGAL | ユーザーが REQ §15・THREAT §2.1 の受容（AI の点検なしでお客様に見せる）を判断し、行 `AI-SCOPE: studio-html-io` を記録（記録は lead、判断はユーザー） | — | **NEED CONFIRMATION。無ければ on は関門で止まる** |
| R-B | `.env` を `STUDIO_HTML_IO=on`（`STUDIO_AI_MODE=on` の案件でお客様の再承認） | お客様がポータルで再承認 | G-LEGAL・L3 PASS・platform の G-PLAT（WARN の設定・本番 Rules のドリフト） |

- D-HIO-5（取り込みを先に）: 実装の順は §2 の統合の順で取り込みの範囲を先に閉じる。**出すのは R-A で U3〜U5p も含めて一度に**（PR r1 CR-M7・lead 決定）。`internal` で依頼のボタンが見えて押すと失敗する状態を作らない。**今回出すのは R-A4（internal）まで**（D-3）
- **戻し方**:
  1. R-B / R-A4 の戻し: `STUDIO_HTML_IO=off`（または internal）→ Functions 再 deploy（`defineString` のため即時ではない）。**off でも社内・admin の取り下げは通る**（P-21）ので、依頼中の再承認は戻した後でも制作パネルから取り下げられる。RUNBOOK には「戻す前に取り下げるのが基本・戻した後でも取り下げは可」と書く
  2. R-A3 の戻し: Hosting を前の版へ clone（古い画面は `design.refine` を無視する＝DF-3。系列は見えなくなるだけ）
  3. R-A2 の戻し: Functions のコミットを revert → 再デプロイ。**依頼中の再承認が残っていると、前の版は `design.refine` を見ないので制作が進めてしまう** → 1. と取り下げを先に。**さらに、`design.refine` が 1 件でも残っている案件（取り下げ・承認の後の `{status:'none', revision}` を含む）がある限り、前の版は `design.revision + 1` で番号を作り、再承認が使った番号と衝突して `already-exists` で依頼が止まる**（PR r1 DBA-H2）→ R-A4 で 1 回でも依頼した後は **Functions は前の版へ戻せない（前へ直すだけ）**。R-A4 の前までは戻せる
  4. R-A1 の戻し: Rules を前の版へ（お客様は再承認の版を読めなくなるだけ）
  5. R-0 の戻し: Rules を U-R0 の前へ（お客様が社内確認用の版の目録を読める今の状態に戻る＝戻すのは障害時だけ）→ Hosting は戻さなくてよい（denied の扱いは今の Rules では起きないだけ）
  6. **戻せないもの**: お客様に見せた再承認の版・承認記録・お客様の承認／書き出したファイル（担当者の PC に残る）／**再承認の依頼が 1 回でもあった後の Functions の巻き戻し**（3.）／再承認が消費した版の番号（上限 50 に数える＝P-19）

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
| K-8 | 別セッションの main の修正（studio-ai・pins・submitStudio・quality）と衝突 | §2.4 の重なるファイル一覧・最初の rebase（1ccfc5f）・意味の衝突は止める |
| K-9 | 版の上限 50 と履歴の上限 50 に**戻り道が無い**（段階 1） | 残数を出す（P-19）・`history-full` は文言で理由を出す。上限の引き上げ・履歴の畳み込みは `docs/TODO.md` に積む（別の変更） |
| K-10 | U-R0 が今のお客様の画面を壊す（`useLiveDesign` の error でデザイン欄が「権限なし」になる） | U-R0 で denied を error に混ぜない・Hosting → Rules の順・UI 単体テスト・L2 Smoke でポータルとプレビューを確認 |
| K-11 | Functions を戻せなくなる（R-A4 で 1 回でも依頼した後） | §5 戻し方 3. を R-A4 の GO の時にユーザーへ伝える |

## 7. 判断事項（**D-1〜D-4 は決定済み**。[DECISION lead-architect 2026-12-14: ユーザー「残課題を終わらせて」を受けて安全側の既定で確定。ユーザーが変えてよい]。G-LEGAL だけが NEED CONFIRMATION のまま）

| # | 問い | 決定 |
|---|---|---|
| D-1 | 協力会社の開発者は系列を「見るだけ」（D-HIO-7）だが、読める以上は HTML を手元に写せる。「書き出させない」は画面だけになる（THREAT §6） | **決定: 受容する（UI だけで止める）**。受容リスクを `SECURITY.md`（リポジトリ直下）に `R-2026-12-14-01` として記録＝U7 ⑥ |
| D-2 | 再承認の画面で、手直しで入れた本当の電話・メールも `[連絡先]` に伏せる（NC-HIO-10。security の既定） | **決定: 伏せる**（U3 の `replaceContactsInHtml`。制作は系列から書き出すので本当の値は失われない） |
| D-3 | 法務の記録: `on`（お客様の再承認）は行 `AI-SCOPE: studio-html-io` を必須にする。`internal` は保持の印だけで出す | **決定: on は法務の行が必須（関門で止める）。今回は internal まで** |
| D-4 | 承認後に前の承認版をポータルで「前の版」として見せない（A-HIO-14 を段階 1 から外す） | **決定: 見せない**（P-14） |

費用: AI 費用 0 円。保存・読み取りは月 数十円以下の見込み（DATA §9。未計測）。

## 8. 引き渡し条件

- 新しい callable・関門・purge の除外は**呼び出し元まで配線**し、呼ばれたことをテストで確かめる（U7 の lib の export 確認を含む）
- 重複を正常として捨てる分岐（同じ requestId・`unchanged`・同じ組の依頼・html の already-exists）は件数をログに出す
- 完了報告に AC・HIO-TEST ごとのテスト件数、C-1〜C-4 の結果、未計測（取り込みの所要時間・依頼の所要時間・月額）を「未計測」と書く

## 9. Plan Review 依頼

| 観点 | 担当 | 判定 |
|---|---|---|
| 単位の分け方・書き込み範囲の素・Do Not Change・版の番号の式（P-7）・リリース順・戻し | code-reviewer | r1: APPROVE WITH CHANGES（HIGH 4・MED 3）→ r2 で全反映（§10） |
| §3.2 の統制の割り当て漏れ・P-2/P-4/P-5/P-6/P-11/P-16・DATA §3 の `status:'none'` | security-engineer | r1: APPROVE WITH CHANGES（BLOCKER 0）→ r2 で全反映（§10） |
| DATA の置き場・SoT・冪等の鍵・rate の文書の競合 | data-backend-architect | r1: APPROVE WITH CHANGES（HIGH 3・MED 5）→ r2 で全反映（§10） |

**G-LEGAL が無いまま R-B を出さない。** 指摘の原文: `PLAN_REVIEW_STUDIO_HTML_IO.md`。

## 10. Plan Review r1 反映（2026-12-14 lead-architect）

| 指摘 | 直した場所 |
|---|---|
| SEC-1 U-R0 の新設・述語 | §1 P-18・§2.0 U-R0・§5 R-0a/R-0b |
| SEC-2 ポータルの denied・Hosting → Rules・本番 Rules のドリフト | §2.0（U-R0 ②・出す前の確認）・§5 R-0 |
| SEC-3 U-R0 のテスト（Rules・UI 単体・条件を外すと落ちる） | §2.0 U-R0「先に書くテスト」 |
| SEC-4 U6 の全分岐で U-R0 の述語・refine の customerVisible 無しの拒否 | §2.2 U6 |
| SEC-5 U6 の明示の行（お客様・協力会社・meta） | §2.2 U6・DATA §7 |
| SEC-6 HIO-TEST-12（requested 中の import/revert） | §2.2 U2 のテスト |
| SEC-7 D-1 の受容リスクの記録・D-1〜4 を決定済みに | §2.4 U7 ⑥（`SECURITY.md`＝リポジトリ直下。`docs/apps/afro-cms/SECURITY.md` は無い）・§7 |
| SEC-8 off と取り下げ | §1 P-21・U0・U4・U10・§5 戻し方 1.・DATA §5 |
| CR-H1 / DBA-H1 番号の式の全箇所（1 つの指摘として） | §1 P-7・§2.2 U3（中身・範囲・テスト） |
| CR-H2 commonjs の再公開 | §1 P-3・§2.1 U1 |
| CR-H3 U-R0 がポータル・`useLiveDesign`・`design-preview` を壊す | §2.0 U-R0 ②・§6 K-10 |
| CR-H4 要約の key の型 | §1 P-20・§2.1 U0 ④ |
| CR-M5 `quality/transition.ts:123` | §1 P-17・§2.2 U5 |
| CR-M6 既存テストの期待値の扱い | §2.0（U-R0 だけ変えてよい・行を報告）・U5・U6 の完了条件 |
| CR-M7 R-A に U3〜U5p | §2.4 統合の順・§5 R-A2・D-HIO-5 の段落 |
| DBA-H2 取り下げ後は Functions を戻せない | §5 戻し方 3.・6.・§6 K-11・DATA §10 |
| DBA-H3 版の上限 50 | §1 P-19・U3・§6 K-9・DATA §3 |
| DBA-M4 正規化は TX の外 | §2.2 U2・DATA §9 |
| DBA-M5 冪等の fingerprint・別コレクション・unchanged | §2.2 U2・DATA §2.5・§2.7 |
| DBA-M6 置き換え後の sha で比較・全ページを写す | §2.2 U3・DATA §4 |
| DBA-M7 依頼の再送の判定 | §2.2 U3・DATA §4 |
| DBA-M8 `get('refine', null)`・kind 無し・cur/last・history-full | §2.2 U6・DATA §2.2・§7・§6 K-9 |
| 最初の rebase（main 1ccfc5f の品質の代理） | §2.4（重なり: U5 `quality/check.ts`・U10 `LiveQualityData.tsx`） |

- 残る [UNKNOWN]（実装を止めない・出す前に platform）: 本番 Rules のドリフト・本番の CSP ヘッダ・`customerVisible` を持たない本番の AI 版の件数。未計測: 取り込み時間・競合の再試行率・月額（qa / platform）

## U1 の実装結果（C-2・C-3。2026-12-14）

- **C-3（実測。HIO-TEST-07）**: `checkStudioAiHtml` の時間は「タグ数 × 文字数」で増える（3,000 タグ×300KB ≒ 0.4 秒・6,000 ≒ 0.8〜1.1 秒・12,000 ≒ 1.7 秒。DOCTYPE がある文書で遅く、無いと 10ms 台）。**P-12 を発動**: 正規化の前（S-1 の後）に `<` の数が 12,000 超、または **`<` の数 × 文字数 > 0.9e9（300KB なら約 3,000 タグ。100KB なら 9,000）** → `too-complex`（`REFINE_PARSE_LIMITS`）。`<select` 200 超・空白の連続 1,000 超も `too-complex`（neutralizeLinks / fcCollapseSelects の二乗）。読めない `<` の判定は検査の TAG_RE と同じ文法の線形走査（作業量 50×文字数＋20 万で打ち切り）。最悪形 17 種（300KB）で 1 件も 2 秒を超えない（最大は 2,900 タグの通る形で約 0.4〜0.6 秒（並列の負荷で全体の unit を回すと 2 倍近く遅くなるため余裕を取った））。**`replaceContactsInHtml`（U0 の共有関数）は長い本文の連続に二乗**（40,000 文字で約 1 秒・`a.` の連続だと 5 秒）→ 取り込みの `contacts` は写しの上で 400 文字ごとに区切って数える（`countContacts`）。U3 が保存物へ `replaceContactsInHtml` を掛けるときも同じ注意（AI が作った HTML なので当面は実害なし。別途 TODO）
- **C-2（承認版の往復の実データ）: 未実施**。本番の読み取りの許可も emulator の seed の承認済み AI 版も無い。fixture（`tests/fixtures/studio-refine/approved-home.html`）での `normalize(x).html === x`・`unembed(embed(x)) === x` は緑。**実データで確かめる点**: 背景の枠 `data-pbg` の保存形（検査が `url(data:,)` を外部 URL と読むので、保存形は url() を持たないはず。書き出しは `background-image:url(data:…)` を style の末尾に足し、取り込みが外す）・style が `;` で終わる版は往復で `;` が 1 つ減る
