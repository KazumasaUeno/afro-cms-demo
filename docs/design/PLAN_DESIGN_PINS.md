---
doc_id: DOC-PLAN-FEAT008-PINS
doc_type: implementation-plan
title: デザイン ピンメモ（第 2 段階）実装計画
features: [FEAT-008]
version: 0.1.0
status: draft（Plan Review 待ち）
owner: lead-architect
approver: null
created: 2026-12-11
updated: 2026-12-11
related: [DOC-REQ-FEAT008-PINS, DOC-UX-FEAT008-PINS, DOC-DSN-FEAT008-PINS-DATA, DOC-SEC-FEAT008-PINS]
---
# デザイン ピンメモ（第 2 段階）実装計画（XL）

> 入力 4 文書: 要件 `docs/features/FEAT-008-design/requirements-pins.md`（以下 REQ。0.2.0 でユーザー回答を反映済み）／UX `DESIGN_PINS_UX.md`（UX）／データ `DESIGN_PINS_DATA.md`（DATA）／脅威 `DESIGN_PINS_THREAT.md`（THREAT）。
> **優先順位**: ユーザー決定（12-11）＞ 本計画 §1 の統合判断 ＞ THREAT の MUST ＞ DATA ＞ UX ＞ REQ。
> 規模 **XL**（お客様の新しい書き込み経路・認可・個人が書いた文・取り返しのつかない削除）。Plan Review（security-engineer 同席）を通るまで実装しない。実装者はこの計画を自分で承認しない。

## 0. ユーザー決定（12-11。再検討しない）

| # | 決定 |
|---|---|
| UD-1 | 承認の後も両側（スタッフ・その案件のお客様）が全操作（Q-P1=B） |
| UD-2 | 削除は Hard delete。記録は本文なし。復元なし（Q-P4=C） |
| UD-3 | お客様は /design-preview（新しいタブ）で置く。ポータルの見た目は変えない（Q-P2=A） |
| UD-4 | 端末は pc / tablet / phone のそれぞれ（Q-P3=A） |
| UD-5 | 見られる人は誰でも、誰のピンでも編集・削除できる（D-3） |
| UD-6 | 解決済みフラグ（両側。薄く表示＋未解決だけの絞り込み）（D-4） |
| UD-7 | ピンは版ごと。前の版のピンは読むだけで一覧（D-5） |
| UD-8 | 通知は件数表示だけ。メールなし（D-6） |

## 1. 文書間の食い違いの解決（[DECISION] lead-architect 12-11）

| # | 食い違い | 決定 | 理由 |
|---|---|---|---|
| C-1 | REQ §5.2/§7/§9/E-11/AC-12/AC-21 が UD-1・UD-2 と逆 | REQ を 0.2.0 に修正済み（OP-1） | ユーザー決定が正 |
| C-2 | DATA §4 のお客様の読み取り条件は status だけ。THREAT MUST-D2 は `resource.data.revision <= 要約の revision` も要求 | **MUST-D2 を採る**。お客様のクエリは必ず `revision ==` か `revision <=` を含める | 安全側。費用は同じ（proj() の get は既に評価している）。Rules が list を証明できない場合の扱いは §9 R-1 |
| C-3 | DATA §2.2 `byKey` のキー `{variant}|{device}|{pageKey}` が THREAT MUST-I3（pageKey を map キーに連結しない）に反する | キーを **`{variant}|{device}|{screen}`**（screen = 0 がトップ、1..n が版の pages の添字＋1）にする。列挙値と数字だけ | 版は不変（submit.ts:129 の create だけ）なので添字は版の中で安定。ページは案あたり最大 2 [FACT: src/shared/ai/designVersion.ts:29 `maxPages: 2`] |
| C-4 | DATA §2.3 の解決の記録 ID `r-{pinId}-{atMs}` は同じミリ秒で衝突し TX が失敗する | 解決・未解決の記録は**自動 ID**（`collection().doc()`）。冪等は目標値の no-op で足りる | 衝突でユーザー操作が internal になるのを防ぐ |
| C-5 | DATA §2.3 の記録に THREAT MUST-L1 の「対象ピンの作成側 side」が無い | 記録に `pinSide`（対象の作成側）を足す。`side` は操作者の側 | MUST-L1・F-12 |
| C-6 | DATA の削除件数は合計だけ。THREAT SHOULD-L4 は「お客様が削除 n 件」 | `designPinRevs.deletedBy: { afro: int, client: int }` を足し、`deletedCount` は合計として残す。スタッフの一覧にだけ「うちお客様が削除 n 件」を出す | 記録の閲覧画面が無いため（O-2）。キーは列挙値だけ |
| C-7 | DATA pageKey の形「1〜100 字・BAD_CHARS なし」と THREAT MUST-I3 `^[a-z0-9][a-z0-9-]{0,63}$` | **`^(top|[a-z0-9][a-z0-9-]{0,63})$` ＋版文書の `variants[variant].ctx.pages[].key` に実在** | ページの key はサイトマップのノード ID [FACT: src/shared/ai/designRules.ts:121 `key: node.id`]、ID の形は `^[ab]-[a-z0-9-]{1,40}$` [FACT: src/shared/ai/sitemapRules.ts:91]。THREAT の正規表現に収まり、`top` と衝突しない。版の検査 `str()` は形を見ない [FACT: designVersion.ts:142-145] ので callable 側で正規表現を必ず当てる |
| C-8 | MUST-I5「本文検査を共用・複製しない」に対し BAD_CHARS は memo.ts の非公開定数 [FACT: functions/src/design/memo.ts:27] | 正規表現を共有モジュール `src/shared/ai/designPins.ts` の `DESIGN_TEXT_BAD_CHARS` へ移し、**memo.ts は import に置き換えるだけ**（値は 1 文字も変えない。既存 design-memo テストで回帰確認） | 複製を作らない。memo の挙動は不変 |
| C-9 | MUST-A1（担当の社内開発者だけ書ける）と既存 `assertDesignEditor` は affiliation を見ない [FACT: functions/src/ai/authz.ts:54-59。functions/src 本体に affiliation の参照なし（grep）] | ピンの callable は **`assertDesignEditor` の後に TX で読んだ accounts の `affiliation === 'internal'` を確かめる独自のガード**を pin.ts に持つ（admin は対象外。無い・その他は permission-denied＝fail-closed。Rules の `internalDev()` [firestore.rules:24] と同じ判定）。第 1 段階の修正は U0（ユーザー GO 待ち） | ピンを U0 に依存させない。U0 が入れば二重の確認になるだけ（害なし） |
| C-10 | OP-4/OP-6: 前の版の一覧に要るページ名を、お客様は前の版の文書を読めないことがある [FACT: firestore.rules の `dsgnVerVisible` は今の版と前回承認の版だけ] | ピン文書に **`pageLabel`（サーバーが版文書から写す。トップは空文字＝画面で「トップ」）** を持つ。案の名前は DesignId の固定表示（画面側）。削除件数は `designPinRevs`（お客様も読める）から | 版は不変なので写しは古くならない。お客様が一度見た版の名前なので新しい公開にならない |
| C-11 | DATA の event 種別に「復元」が残る REQ 旧版 | 復元なし（UD-2）。kind は created / edited / resolved / unresolved / deleted の 5 つ | UD-2 |

## 2. 未決事項の処理

| # | 内容 | 処理 |
|---|---|---|
| OP-1 | REQ の修正 | **済**（REQ 0.2.0: D-2・§3.1・§5.2・§6.2・§7・§9・E-11・AC-PIN-12/15/21・§12.1） |
| O-1 | 他案件 ID の応答 | [DECISION] **pinId は not-found、projectId（案件レベル）は既存の design callable と同じ permission-denied**。理由: ① 既存の `assertCanEdit` は案件が無いときも permission-denied [FACT: functions/src/ai/authz.ts:55]、`assertProjectClient` も `!pSnap.exists` で denied [FACT: functions/src/design/common.ts:143] → 存在する他案件と存在しない案件の応答は同じで、存在は漏れない ② pinId は認可を通った自分の案件のパスの下で引くので、他案件の pinId は構造的に「無い」＝not-found が事実どおり ③ design 系 callable の応答を揃える（画面の扱いが 1 通り）。AC-PIN-15 を修正済み |
| O-2 | 削除の記録を誰が見るか | [DECISION・既定] **UI では誰も見ない。admin が Console で `designPinEvents` を見る**。Rules に match を書かない（クライアント全拒否）。RUNBOOK に 1 行（U6）。スタッフの一覧には「削除されたピン n 件（うちお客様 m 件）」だけ（C-6）。ユーザーが閲覧画面を望めば別起票 |
| OP-2 | ポータルの caption に 1 文 | [SAFE ASSUMPTION] **共有部品 `DesignApprovalSection`（PortalApprovalParts.tsx）の caption 末尾に 1 文を足す**。demo（PortalApprovalsPage）と live（PortalApprovalPage）は同じ部品を通るので demo＝live。部品・配置は変えない。`pinSummary` を渡さなければ今と同じ出力 |
| O-3 | pageKey の場所 | [FACT] 版文書の `variants[variant].ctx.pages[i].key`（型 `DesignVersionPage.key` src/shared/ai/designVersion.ts:46、`ctx.pages` :68、`variants` :94、組み立て :191-194）。functions/src/design/version.ts:31-37 は `designDraftVariants` の ctx をそのまま `toDesignVersion` に渡す。key の出所はサイトマップのノード ID（C-7） |
| OP-4/6 | 前の版の名前・削除件数 | C-10・C-6 |
| OP-5 | 側の色 | [SAFE] 既存トークン `primary`（アフロ）・`info`（お客様）・`faint`/`muted`（解決済み）。新しい色を足さない。**visual-designer の Visual Gate をリリース前に通す**（U6 の条件） |
| OP-3 | スタジオの件数の位置 | [SAFE] UX の解釈どおり「プレビューの見出しの下」。Mock Review で確認 |
| OP-7 | /design-preview の版の切り替え | [FACT] `useLiveDesign` は案件文書を onSnapshot し、要約から読む版 rev を決め、`dsv:${pid}:${rev}` のキーで版文書を張り直す [src/live/repositories.tsx:921-929]。`clientDesignView` は表示中の版を要約から決める [src/live/design.ts:184-195]。→ **開いているタブは新しい版へ自動で切り替わる**（お客様は draft 中は前回承認の版＝`adjusting`、承認歴が無ければ notFound）。対処: ピンの binding は `(revision, status)` をキーに張り直し、書きかけ（仮のピン・入力中）がある状態で revision か status が変わったら**サーバーへ送る前に** UX §5.5 の version-changed の表示（入力を残す・［内容をコピー］）を出す。`adjusting`（お客様の draft 中）ではピンの道具を出さない（UX §2） |
| O-4 | 張り続けた購読が draft で切れるか | [SAFE] OP-7 の張り直しで足りる（DATA O-4） |
| O-5 | 案件の手動削除手順 | U6 で RUNBOOK §17 に 4 コレクションを追記 |
| O-6/AR-3 | privacy-review への追記 | **NEED CONFIRMATION**（§10。LEGAL REVIEW REQUIRED。結論は出さない） |
| AR-2 | App Check 無効のまま新しい経路 | [DECISION] lead-architect が既存の受容の拡大として受け入れ、MUST-R1/R2 を必須にする。SECURITY.md の受容リスクに AR-1・AR-2 を追記（U6） |
| SA-1〜12 | REQ の安全な仮定 | そのまま採用（上限値は [TARGET]） |

## 3. 変更しない部分（Do Not Change）

- 第 1 段階のメモ: `design/memo` の文書・`saveDesignMemo` の入出力と認可・Rules の `match /design/{sid}`・`DesignMemoPanel`・`DesignMemosForCustomer`。memo.ts は C-8 の import の置き換え 1 か所だけ
- 版文書 `designVersions/*`・要約 `projects/{pid}.design`・承認の文書（ピンの callable は読むだけ。MUST-A6）
- `submitDesign`・`transitionDesign`・`saveDesignAnswers` と `assertDesignEditor`／`assertCanEdit`（U0 を除く）
- `DeviceFrameView` の `overlay` を渡さないときの出力（サムネイル・PDF・プレゼン・LiveFrame・demo の既存表示は 1 文字も変えない）
- `designPayload`・PDF・プレゼン・LiveFrame の入力（ピンのコレクションを読まない。MUST-P2）
- `STATE_VERSION`（src/store/seed.ts:11）。pins の無い保存データは 0 件として読む
- 既存の Rules の match・既存の Index・`setGlobalOptions`（functions/src/index.ts:62。maxInstances 2・256MiB・30 秒）・ENFORCE_APP_CHECK
- ポータルの承認区画のレイアウト（caption の文だけ足す）・`/design-preview` で案を切り替えない（11-19 指示）
- 新しい依存・フォント・アイコンセット（lucide-react の既存アイコンだけ）・定期ジョブ・常駐・メール

## 4. 契約（U1 で先に確定。以後の変更は lead-architect の承認）

### 4.1 データ（DATA §2 に C-3〜C-6・C-10 を反映した最終形）

`projects/{pid}/designPins/{pinId}`（お客様も読む。uid・名前・メールを入れない）

| フィールド | 型 | 出所 |
|---|---|---|
| schemaVersion | 1 | サーバー |
| revision | int ≥1 | 入力 → TX で要約の revision と一致 |
| variant | `minimal`/`creative`/`premium` | 入力 → 版の offered に含まれる |
| pageKey | `top` または版の pages の key（C-7） | 入力 → 正規表現＋版で照合 |
| screen | int 0..2（0＝トップ） | **サーバーが版から求める**（入力しない） |
| pageLabel | string ≤60（トップは空） | サーバーが版の `pages[screen-1].label` を写す（C-10） |
| device | `pc`/`tablet`/`phone` | 入力 |
| x / y | int。0 ≦ x < 1280/820/390、0 ≦ y ≦ 20000 | 入力 → 範囲検査 |
| pinNo | int ≥1 | サーバー（版ごと。再利用しない） |
| text | 1〜500 コードポイント・20 行以内 | 入力 → trim・`DESIGN_TEXT_BAD_CHARS` |
| resolved | bool | 作成時 false。以後は目標の値 |
| side | `afro`/`client` | サーバー（作成した側） |
| createdAt / updatedAt | Timestamp | サーバー |
| editSeq | int（作成時 1） | サーバー（本文の編集だけで +1） |
| textSide / textAt | side / Timestamp | サーバー（最後に本文を書いた側。新着の判定） |
| resolvedSide / resolvedAt | 任意 | サーバー |

`projects/{pid}/designPinRevs/r{N}`（お客様も読む）: `schemaVersion, revision, nextPinNo, activeCount, byKey{"{variant}|{device}|{screen}": int}, deletedCount, deletedBy{afro, client}, createdTotal, updatedAt`

`projects/{pid}/designPinEvents/{eventId}`（Rules に match なし＝クライアント全拒否）: `schemaVersion, kind(created|edited|resolved|unresolved|deleted), pinId, pinNo, revision, variant, pageKey, device, side（操作者）, pinSide（対象の作成側）, byUid, byRole, byName?, at, editSeq?, status`。**本文・x・y・pageLabel を入れない**。ID: 作成 `c-{sha256(uid:requestId) 先頭 32 hex}`（冪等表を兼ねる）、編集 `e-{pinId}-{editSeq}`、削除 `d-{pinId}`、解決は自動 ID（C-4）

`projects/{pid}/designPinRate/current`（match なし）: DATA §2.4 のとおり

### 4.2 callable `designPin`（1 本。`op` で分岐。DATA §5）

| op | 入力（これ以外のキーは invalid-argument） | 出力 |
|---|---|---|
| create | `op, projectId, requestId(UUID v4 形), revision, variant, pageKey, device, x, y, text` | `{pinId, pinNo, replayed}` |
| edit | `op, projectId, pinId(^[A-Za-z0-9]{20}$), baseEditSeq, text` | `{editSeq}` |
| resolve | `op, projectId, pinId, resolved(boolean。目標値)` | `{resolved, changed}` |
| delete | `op, projectId, pinId` | `{deleted: true}` |

処理順（すべて 1 TX。MUST-A5 の順）: ① 認証 → 入力の形（DB を読まない）② TX で project・account を読む → 認可（client → `assertProjectClient`／それ以外 → `assertDesignEditor` ＋ C-9 の affiliation ガード。side は通った方で決める）③ archived → `failed-precondition{archived}` ④ status ∉ {requested, approved} → `{state}`、対象 revision（create は入力、他は保存済みピン）≠ 要約の revision → `{version-changed}` ⑤ op ごと（DATA §5.2。create は版を読み offered・pageKey を照合し screen・pageLabel を決める → 回数 → 上限 200 / byKey 50 / createdTotal 1,000）⑥ ログ `design.pin` は `{op, status, projectId, uid, pinId, revision, side, errorCode, durationMs}` だけ。

エラー: DATA §5.3 のとおり（`DesignReason` に `version-changed`・`pin-limit`・`pin-limit-key`・`rate` を足す）。details はフィールド名と code だけ。

### 4.3 Rules（THREAT MUST-D1〜D3・C-2）

```
match /designPins/{pinId}, /designPinRevs/{rid}:
  allow get, list: if isAdmin() || assigned(pid)
     || (clientOf(pid) && proj(pid).design.get('status','') in ['requested','approved']
         && resource.data.revision <= proj(pid).design.get('revision', 0));
  allow create, update, delete: if false;
designPinEvents・designPinRate: match を書かない
```
クエリの形（画面が守る）: お客様は `where('revision','==',N)` か `where('revision','<=',N)`。協力会社の担当は `assigned()` で読める（書けない＝SA-1）。

### 4.4 画面の契約（UX §13）

`src/features/design/pins/types.ts` の `DesignPinBinding`: `pins / previous(lazy) / revStats{deletedCount, deletedBy} / revision / canWrite / side / readOnlyReason? / loading / error / onCreate / onEdit / onResolve / onDelete / onLoadPrevious`。demo は DemoStore、live は購読＋callable が同じ型を作る。`DeviceFrameView` に `overlay?: (frame: {scale, width, height, box: HTMLElement}) => ReactNode`。

## 5. 実装単位（Write Scope は単位間で重ならない）

依存: **U1 → (U2 ‖ U3 ‖ UT) → (U4 ‖ U5) → U6**。U0 は独立（ユーザー GO 後、別コミット・別デプロイ）。

| 単位 | 担当 | Write Scope（このファイルだけ） | 内容 | 完了条件 |
|---|---|---|---|---|
| **U0（GO 待ち）** | backend-engineer | `functions/src/design/common.ts`（`assertDesignEditor` だけ）、`tests/functions/design-partner.test.mjs`（新） | 第 1 段階の協力会社の穴（THREAT F-3・MUST-A2）: `assertDesignEditor` で developer は accounts の `affiliation === 'internal'` のときだけ通す（admin は今のまま）。影響: saveDesignAnswers・saveDesignMemo・submitDesign・transitionDesign（proxy は admin なので不変） | affiliation partner・無しの担当開発者が 4 callable で permission-denied、internal・admin は今どおり（既存 design-*.test 緑） |
| **U1 契約** | lead-architect（自分で。転記作業） | `src/shared/ai/designPins.ts`（新）、`functions/src/ai/shared/designPins.ts`（`npm run ai:gen` の生成物）、`functions/src/design/common.ts`（`DesignReason` の型に 4 値を足すだけ）、`src/features/design/pins/types.ts`（新）、`firestore.rules`（§4.3）、`firestore.indexes.json`（fieldOverrides: `designPins.text`・`designPinRevs.byKey` を索引から外す） | 定数（端末・幅・上限・正規表現）、入出力の型、`checkPinText`・`DESIGN_TEXT_BAD_CHARS`、`pinKeyOf`、読み取った文書の型ガード `pinDocOf`（MUST-X2）、Binding の型 | `npm run ai:check` 緑・型チェック緑。U0 と common.ts が重なるので **U1 を先に入れ、U0 はその後**（行は別） |
| **U2 callable** | backend-engineer | `functions/src/design/pin.ts`（新）、`functions/src/design/index.ts`（配線）、`functions/src/index.ts`（:260 の export に `designPin`）、`functions/src/design/memo.ts`（C-8 の import 置き換えだけ） | §4.2。affiliation ガード（C-9）、冪等、回数制限、上限、記録、ログ | UT の functions テスト緑・既存 design-*.test 緑 |
| **U3 画面部品** | frontend-engineer A | `src/features/design/pins/`（types.ts 以外: pinModel.ts・pinText.ts・PinLayer・PinMarker・PinPopover・PinDeleteDialog・PinPanel・PinButtons）、`DeviceFrameView.tsx`（overlay）、`DesignControls.tsx`（`right?`）、`DesignStudioView.tsx`、`DesignPreviewView.tsx`、`src/features/portal/PortalApprovalParts.tsx`（`pinSummary?` → caption の 1 文） | UX §3〜§12。印は `scale(1/s)`、論理座標（REQ-ANC-2）、ANC-4/5、キーボード配置、5 状態、文言は pinText.ts | U-01/U-02/U-04・pinModel の単体緑。overlay なしの出力が不変（designDemoSame・既存スナップショット緑） |
| **UT テスト先行** | qa-engineer | `tests/rules/design-pins.test.mjs`、`tests/functions/design-pins.test.mjs`・`design-pins-abuse.test.mjs`・`design-pins-fixture.mjs`（新。既存 design-fixture.mjs は import するだけで変えない）、`tests/unit/designPinsContract.test.mjs`・`designPinModel.test.mjs`・`designPinsUi.test.mjs`・`liveDesignPins.test.mjs` | §6 の一覧。U1 の契約に対して先に書き、U2〜U5 で緑にする | 失敗するテストが先にある（0 件緑を禁止） |
| **U4 demo の配線** | frontend-engineer B | `src/types/index.ts`（`design.pins?`・`design.pinRevs?`。:284 付近）、`functions/src/ai/shared/types.ts`（ai:gen の生成物）、`src/store/reducer.ts`（pin の 4 action。冪等・editSeq・上限を DemoStore でも同じ純関数で）、`src/features/design/DesignStudioPage.tsx`、`DesignPreviewPage.tsx`、`src/features/portal/PortalApprovalsPage.tsx` | demo の Binding。STATE_VERSION は上げない | AC-PIN-25・designDemoSame 緑 |
| **U5 live の配線** | frontend-engineer A（U3 の後） | `src/live/designPins.ts`（新。純関数: 文書の読み、binding のモデル、新着の数え方、OP-7 の張り直し判定）、`src/live/repositories.tsx`（`useLiveDesignPins`・`useLiveDesignPinRevs`・`useDesignPinActions`）、`src/live/pages/LiveDesignStudioPage.tsx`、`LiveDesignPreviewPage.tsx`、`PortalApprovalPage.tsx` | 購読（今の版は onSnapshot 2 本、前の版は開いたときだけ getDocs。DATA §3.1）、`previewProjectToRead` の pid だけ購読（MUST-V1）、permission-denied はピン区画を出さない（デザインは消さない）、OP-7 | U-03・liveDesignPins 緑 |
| **U6 文書・運用** | lead-architect | `docs/CHANGELOG.md`、`docs/SECURITY.md`（AR-1・AR-2）、`docs/operations/RUNBOOK_FIREBASE.md`（§17 に 4 コレクション・O-2 の 1 行）、DB/API/権限の設計書（doc-index で該当節）、`DEVELOPMENT_PROGRESS.md`・`RELEASE_NOTES.md` | 文書の追従 | Docs 更新済み |

- U3 と U5 は同じ担当にして `DesignStudioView`／`LiveDesignStudioPage` の境目の食い違いを減らす。U4 は U3 の部品を import するだけ（部品のファイルは触らない）。
- 共通部品（DeviceFrameView・PortalApprovalParts）の変更は**別コミット**にする（効く範囲が全画面のため）。

## 6. テスト（THREAT §5 と AC の対応。UT が書く）

| 層 | ファイル | 中身 |
|---|---|---|
| Rules | design-pins.test.mjs | R-01〜R-06（R-03 は `revision ==`・`<=` の list が通り、条件なしの list と未来の revision が拒否されること。C-2）。AC-PIN-12/13/16 の Rules 部分 |
| Functions | design-pins.test.mjs | F-01〜F-07・F-10〜F-16、AC-PIN-01/05/07/08/09/10/11/15/17/18/20/21/23。F-02 は **affiliation partner・無し**の担当開発者（架空の role ではない）。F-07 は approved でお客様が全 op でき、要約・版・承認の文書が不変 |
| Functions | design-pins-abuse.test.mjs | F-08・F-09（版 201・byKey 51・累計 1,001・1 人 31 回/分・作成→削除の繰り返し・案件 601 回/日）、AC-PIN-14/19 |
| Functions（回帰） | 既存 design-memo/save/submit/transition | AC-PIN-24（そのまま緑） |
| Unit | designPinsContract | 端末幅が `previews/shared.tsx:5-7` と一致、`DESIGN_TEXT_BAD_CHARS` が memo の旧値と一致、正規表現、`pinKeyOf` が列挙値と数字だけ |
| Unit | designPinModel | 画面⇄論理座標（s 0.3/1/1.5・スクロール）、AC-PIN-03/04 の ±2px、重なりのずらし、ANC-4 の寄せ、新着（相手側だけ・最後に開いた時刻以降）、件数の内訳 |
| Unit（renderToStaticMarkup） | designPinsUi | U-01（`<img onerror>`・`javascript:`・Markdown が文字のまま）、U-02（型ガード外の文書を描かない）、U-04（協力会社・担当外・archived・お客様の adjusting で「置く」が出ない）、overlay なしの DeviceFrameView 出力が不変、caption の 1 文（OP-2） |
| Unit | liveDesignPins | U-03（他案件 ID で購読しない・notFound）、OP-7 の張り直し判定、AC-PIN-22/26 のモデル部分 |
| Focused E2E（手動・ブラウザ） | — | AC-PIN-02/03/06/26/27 の実画面（pc/tablet/phone・2 タブで反映・キーボードだけ）。3 幅×2 テーマのスクショは Visual Gate。Full E2E は Release Gate（DEFERRED_TO_RELEASE_GATE） |

検証のまとめ: `node scripts/ai-verify.mjs`（build・lint・型・unit）＋ `npm run test:rules` ＋ `npm run test:functions`。件数と skip を報告に書く。emulator は `emulators:exec` 経由だけ（gcloud 既定が別プロジェクトの事故を避ける）。

## 7. デプロイ順と Rollback

| 順 | 対象 | 前提 | 確認 |
|---|---|---|---|
| 0 | （U0 が GO なら先に単独で）functions の 4 callable | U0 のテスト緑 | 既存の操作がスタッフで通る |
| 1 | **Rules ＋ indexes** | U1・Rules テスト緑。本番 Rules と repo の差分（console ドリフト）を platform-engineer が事前取得 | 既存画面が読める（回帰）。新しい match は使う人がいないので無害 |
| 2 | **functions（`designPin` 追加）** | U2・functions テスト緑 | 本番で `failed-precondition (index)` が出ないことを 1 回確認（エミュレータの緑を根拠にしない。DATA §3.3） |
| 3 | **hosting** | U3〜U5・ai-verify 緑・Visual Gate | 外形疎通、/design-preview・スタジオ・ポータルの実物確認、`frame-ancestors` のヘッダを curl（SHOULD-V3） |

Rollback（逆順。いずれも戻せる）: ① hosting を前のリリースへ戻す（画面からピンが消える）→ ② `designPin` を削除（書き込み停止）→ ③ Rules の 2 match を外す（読み取り停止。データは休眠で害なし）。U0 は common.ts の 1 関数を戻して functions を再デプロイ。**データの削除は戻せない＝ユーザー承認**。戻せない仕様: 削除したピンの本文（UD-2）。

## 8. 規模・レビュー・Gate

- XL: analyzing-change-impact（全観点。共通部品 DeviceFrameView・PortalApprovalParts・memo.ts の import）→ 本計画の Plan Review（security-engineer 同席・実装者以外）→ 実装 → 段階の終わりに code-reviewer・security-engineer（THREAT の MUST の照合）・qa-engineer を同時に 1 回 → 統合 → 修正 1 回 → 別系統モデルレビュー（認可・削除・個人情報）→ acceptance-auditor（REQ §13）→ releasing-to-production。
- Visual Gate（visual-designer。OP-5・OP-8）はリリース前に必須。

## 9. リスク

| # | リスク | 影響 | 対策 |
|---|---|---|---|
| R-1 | Rules が `resource.data.revision <= proj().design.revision` 付きの list を証明できない（Rules is not a filter） | お客様の一覧が permission-denied | UT の R-03 で最初に確かめる。通らなければ THREAT MUST-D2 の revision 条件を外し DATA §4（status だけ）に戻す案を security-engineer に再判定してもらう（無断で緩めない）。サーバーは revision ≦ 要約を不変条件で保証済み |
| R-2 | 共通部品（DeviceFrameView）の変更がサムネイル・PDF・プレゼンへ波及 | 既存表示の崩れ | overlay 任意・未指定の出力不変をテストで固定。別コミット |
| R-3 | 中身の高さがフォントの読み込み等で変わり印がずれる | 指す場所の食い違い | 論理 px・ANC-4 の寄せと注意書き。AC-PIN-03 を実画面で確認 |
| R-4 | App Check 無効のままお客様の新しい書き込み経路 | 濫用・費用 | MUST-R1/R2（回数・上限・累計）。AR-2 を SECURITY.md へ |
| R-5 | `designPinRate/current` 1 文書に案件の書き込みが集中 | TX の競合で遅延 | 600 回/日の規模では問題にならない [INFERENCE]。常態化したら人ごとの文書へ分ける（DATA §7） |
| R-6 | 開いたタブが新しい版へ自動で切り替わり（OP-7）、書きかけが失われる | 入力の消失 | binding の張り直し前に書きかけを保持し version-changed の表示（§2 OP-7） |
| R-7 | 第 1 段階の協力会社の穴（F-3）が U0 の GO まで残る | 協力会社の担当が memo 等を書ける | ピンは C-9 で独立に塞ぐ。実害の有無（協力会社が担当に入った案件があるか）は [UNKNOWN] → admin が Console で確認 |
| R-8 | 本文に個人情報が書かれ、自動削除が無い | 保持・削除依頼 | 誰でも削除できる＝本文は消える。privacy-review の要否は NEED CONFIRMATION |
| R-9 | 費用見積は未計測（DATA §3.2 [INFERENCE]） | 想定外の Read | リリース後 2 週間で実測し PERFORMANCE.md へ。3 倍超で §3.1 見直し |

## 10. NEED CONFIRMATION（ユーザー）

| # | 質問 | 既定（答えが無い間） |
|---|---|---|
| NC-1 | **U0**: 第 1 段階（回答の保存・依頼・取り下げ/やり直し・メモ）でも、担当に入った協力会社の開発者を書き込みから外してよいか（コメント「協力会社は不可」と実装の食い違いの修正。協力会社の担当が今それらを使っているなら止まる） | U0 は実装しない。ピンだけ社内に限定（C-9） |
| NC-2 | privacy-review（DOC-PRIV-SYSTEM）に「ピンの本文（お客様が書く・削除で消える・記録に残らない・自動削除なし）」を追記するか（LEGAL REVIEW REQUIRED。AI は結論を出さない） | リリース前の確認事項として残す（実装は止めない） |

ユーザーへの確認ではなく既定で進めるもの（変えたければ指示）: O-2（記録は Console だけ）、OP-2（caption に 1 文）、上限値（SA-3）、色（既存トークン・Visual Gate で確定）。

## 変更履歴

| 日付 | 版 | 変更 | 理由 |
|---|---|---|---|
| 2026-12-11 | 0.1.0 | 初版 | 4 文書の統合・食い違いの解決・単位分け |
