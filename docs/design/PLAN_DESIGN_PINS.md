---
doc_id: DOC-PLAN-FEAT008-PINS
doc_type: implementation-plan
title: デザイン ピンメモ（第 2 段階）実装計画
features: [FEAT-008]
version: 0.2.1
status: draft   # Plan Review r2＝最終
owner: lead-architect
approver: null
created: 2026-12-11
updated: 2026-12-11
related: [DOC-REQ-FEAT008-PINS, DOC-UX-FEAT008-PINS, DOC-DSN-FEAT008-PINS-DATA, DOC-SEC-FEAT008-PINS, docs/design/IMPACT_DESIGN_PINS.md]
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
| **UD-9** | **担当に入った協力会社の開発者は、今のデザインの権限をそのまま持つ（12-11）。U0 は取り下げ**。ピンのスタッフの書き込み＝admin か、所属を問わず担当の開発者（`assertDesignEditor` と同じ）。所属の確認を足さない。THREAT MUST-A1/A2・旧 C-9・旧 NC-1 を上書きする |
| **UD-10** | **吹き出し（ポップオーバー）は、CMS の画面の中であればプレビューの枠からはみ出してよい（12-11）**。印（ピン）の位置は中身の範囲に収めたまま。U4 の「スマホ幅の枠で吹き出しが右端で切れる」の扱いを決めたもの。実装は未対応（`docs/TODO.md`。UX §5） |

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
| C-9 | MUST-A1（担当の社内開発者だけ書ける）と既存 `assertDesignEditor` は affiliation を見ない [FACT: functions/src/ai/authz.ts:54-59] | **UD-9 で解消（r2）**: ピンのスタッフ側の認可は `assertDesignEditor` だけ（admin か担当の開発者。所属は見ない）。pin.ts に所属のガードを持たない。common.ts:132 のコメント「協力会社は不可」を実際の挙動（所属を問わず担当の開発者は可）に直す（r2 で別コミット済み） | ユーザー決定 UD-9。第 1 段階とピンで書ける人を揃える |
| C-10 | OP-4/OP-6: 前の版の一覧に要るページ名を、お客様は前の版の文書を読めないことがある [FACT: firestore.rules の `dsgnVerVisible` は今の版と前回承認の版だけ] | ピン文書に **`pageLabel`（サーバーが版文書から写す。トップは空文字＝画面で「トップ」）** を持つ。案の名前は DesignId の固定表示（画面側）。削除件数は `designPinRevs`（お客様も読める）から | 版は不変なので写しは古くならない。お客様が一度見た版の名前なので新しい公開にならない |
| C-11 | DATA の event 種別に「復元」が残る REQ 旧版 | 復元なし（UD-2）。kind は created / edited / resolved / unresolved / deleted の 5 つ | UD-2 |
| C-12（r2・M1） | §4.2④（保存済みピンの revision ≠ 要約 → version-changed）と THREAT F-03・REQ AC-PIN-15（前の版の pinId → not-found）が食い違う | **前の版のピンへの edit / resolve / delete は `failed-precondition{reason:'version-changed'}`**。not-found は「自分の案件のパスに無い pinId」（他案件の pinId・存在しない・削除済み）だけ。F-03・AC-PIN-15 を揃えた | 認可を通った自分の案件の中の事実を返すだけで、他案件の存在は漏れない。画面は E-4 と同じ扱い（入力を残し再読み込み）で 1 通りになる |
| C-13（r2・L） | REQ §5.2 の末尾「他案件の projectId → not-found」 | **他案件・存在しない projectId は permission-denied**（O-1 のとおり）。REQ を修正 | 既存 design callable と同じ |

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
| O-5 | 案件の手動削除手順 | **RUNBOOK_FIREBASE.md に §17 は無い（§12 で終わる。impact j）**。U6 で新しい **§13「デザインのピン」**（4 コレクション・手動削除・O-2 の 1 行・Rollback）を足し、:83 の戻し方の関数の数を直す（下記 U6） |
| O-6/AR-3 | privacy-review への追記 | **NEED CONFIRMATION**（§10。LEGAL REVIEW REQUIRED。結論は出さない） |
| AR-2 | App Check 無効のまま新しい経路 | [DECISION] lead-architect が既存の受容の拡大として受け入れ、MUST-R1/R2 を必須にする。SECURITY.md の受容リスクに AR-1・AR-2・AR-4 を追記（U6） |
| AR-4（r2） | 担当の協力会社の開発者がピンの全操作（作成・編集・解決・削除。他人のピンも）をできる | ユーザー決定 UD-9 による受容。記録（MUST-L1）の byRole で分かる。SECURITY.md へ（U6） |
| SA-1〜12 | REQ の安全な仮定 | そのまま採用（上限値は [TARGET]） |

## 3. 変更しない部分（Do Not Change）

- 第 1 段階のメモ: `design/memo` の文書・`saveDesignMemo` の入出力と認可・Rules の `match /design/{sid}`・`DesignMemoPanel`・`DesignMemosForCustomer`。memo.ts は C-8 の import の置き換え 1 か所だけ
- 版文書 `designVersions/*`・要約 `projects/{pid}.design`・承認の文書（ピンの callable は読むだけ。MUST-A6）
- `submitDesign`・`transitionDesign`・`saveDesignAnswers` と `assertDesignEditor`／`assertCanEdit` の挙動（U0 は取り下げ。common.ts は r2 のコメント 1 行と U1 の `DesignReason` 4 値だけ）
- メモの画面の協力会社の非表示（`LiveDesignStudioPage.tsx:288-289` の memo `canEdit`）。ピンの画面と食い違うが範囲外（`docs/TODO.md` に記録済み）
- `DeviceFrameView` の `overlay` を渡さないときの出力（サムネイル・PDF・プレゼン・LiveFrame・demo の既存表示は 1 文字も変えない）。`const [avail, setAvail] = useState(0)` の行（designDemoSame・livePortalDesign の目印）を変えない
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

処理順（すべて 1 TX。MUST-A5 の順）: ① 認証 → 入力の形（DB を読まない）② TX で project・account を読む → 認可（client → `assertProjectClient`／それ以外 → **`assertDesignEditor` だけ**＝admin か所属を問わず担当の開発者（UD-9。所属のガードを足さない）。side は通った方で決める。他案件・存在しない projectId は permission-denied）③ archived → `failed-precondition{archived}` ④ status ∉ {requested, approved} → `{state}`、対象 revision ≠ 要約の revision → `{version-changed}`（create は入力の revision。edit / resolve / delete は**保存済みピンの revision。前の版のピンはここで version-changed**＝C-12。pin が自分の案件のパスに無ければ not-found）⑤ op ごと（DATA §5.2。create は版を読み offered・pageKey を照合し screen・pageLabel を決める → 回数 → 上限 200 / byKey 50 / createdTotal 1,000）⑥ ログ `design.pin` は `{op, status, projectId, uid, pinId, revision, side, errorCode, durationMs}` だけ。

エラー: DATA §5.3 のとおり（`DesignReason` に `version-changed`・`pin-limit`・`pin-limit-key`・`rate` を足す）。details はフィールド名と code だけ。TX の再試行で尽きた競合は Admin SDK の最終エラーをそのまま internal にせず、**`aborted{reason:'conflict'}` に揃える**（M2 のテストで「明示的なエラー」を確かめるため。DATA §5.3 の aborted と同じ形）。

配線（impact k）: `designPin` は **`makeDesignFunctions`（functions/src/design/index.ts:14）の返り値に足し**、functions/src/index.ts:260 の分割代入に `designPin` を足す。直接 `onCall` を index.ts に書かない（region-all.test がリージョンを確かめる経路に乗せる）。

### 4.3 Rules（THREAT MUST-D1〜D3・C-2。impact i: **match は 2 ブロック**。Firestore Rules はカンマで 2 パスを 1 つの match に書けない）

```
match /projects/{pid}/designPins/{pinId} {
  allow get, list: if pinReadable(pid);
  allow create, update, delete: if false;
}
match /projects/{pid}/designPinRevs/{rid} {
  allow get, list: if pinReadable(pid);
  allow create, update, delete: if false;
}
function pinReadable(pid) {
  return isAdmin() || assigned(pid)
    || (clientOf(pid) && proj(pid).design.get('status','') in ['requested','approved']
        && resource.data.revision <= proj(pid).design.get('revision', 0));
}
// designPinEvents・designPinRate: match を書かない（クライアント全拒否）
```
（実際の置き場所・関数名は firestore.rules の既存の `match /projects/{pid}` の入れ子と既存の関数に合わせる。条件の意味は変えない。）
クエリの形（画面が守る）: お客様は `where('revision','==',N)` か `where('revision','<=',N)`。**orderBy を付けない**（並びはクライアントで pinNo 昇順。等号＋orderBy の複合 Index を作らない。impact h）。担当の開発者（所属を問わず）は `assigned()` で読める。

**G-R1 の結果（U1。2026-12-11）**: 通常形で緑。`resource.data.revision <= proj(pid).design.get('revision',0)` 付きの Rules で、お客様の `revision ==`・`<=` の list は許可、条件なし・未来の revision・上限なしの list は拒否（tests/rules/design-pins.test.mjs R-01〜R-06、エミュレータ。全 test:rules 1475/1475）。以下の代替（パス形）は採らない。U2・U5 は §4.1 のパスのまま進める。注意: エミュレータの結果であり本番での確認は Rules デプロイ後（§7 の順 1）。types.ts は型のために `@/shared/ai/designPins` を type import する（純粋な共有契約。@/store 等は不可のまま）。

**R-1 の代替（r2）**: R-03 で `resource.data.revision <=` 付きの list が拒否された場合は、**パスで版を表す形へ移す**: ピンを `projects/{pid}/designPinRevs/r{N}/pins/{pinId}` に置き、Rules は `rid.matches('^r[0-9]{1,4}$') && int(rid.split('r')[1]) <= proj(pid).design.get('revision',0)` で判定する（パスの変数は list でも証明できる）。status だけに緩める案（DATA §4）は採らない。切り替えは §5 の G-R1 で決め、U2・U5 の着手前に U1 が契約（§4.1 のパス・§4.3）を差し替える。

### 4.4 画面の契約（UX §13。U1 で凍結）

- `src/features/design/pins/types.ts` の `DesignPinBinding`: `pins / previous(lazy) / revStats{deletedCount, deletedBy} / revision / status / canWrite / side / readOnlyReason? / loading / error / onCreate / onEdit / onResolve / onDelete / onLoadPrevious`。demo は DemoStore、live は購読＋callable が同じ型を作る。
- `DeviceFrameOverlay = (frame: {scale, width, height, box: HTMLElement}) => ReactNode` を types.ts に置き、**`DeviceFrameView` の Props・`DeviceFrame.tsx` の Props（impact b。DesignStudioPage.tsx:80 が `{...p}` で渡す）・`StudioFrameProps`（DesignStudioView.tsx:31）の 3 か所に `overlay?: DeviceFrameOverlay`** を足す。StudioFrameProps は U1 で凍結し、以後 U3〜U5 は変えない（impact e）。
- types.ts は型だけ（import は `react` の型と `@/types` だけ）。`pins/` のどのファイルも `@/store`・`useDemo*`・`designVariants`・`@/data/designs` を import しない（designViewSplit・designPreviewProps の純粋性テスト。impact f）。demo の値は入れ物（DesignStudioPage 等）が binding にして props で渡す。
- 購読の張り直しのキー（live）: **`${pid}:${status}:${revision}`**（impact h。status が変わっても張り直す）。ピンの React key は `${pinId}`、一覧の並びはクライアントで pinNo 昇順。
- 描画（impact g）: overlay は **DeviceFrameView:88-100 の拡大縮小する箱（`transform: scale` の Box）の中**、Preview の兄弟として `position:absolute; inset:0` で描く（中身と一緒にスクロールする。印は `scale(1/s)`）。**Preview は `React.memo`** にして、ピンの状態の変化で見本を描き直さない。入力中の文字・吹き出しの開閉は **PinLayer の state**（binding・親へ毎打鍵で上げない）。**`thumbnail` のときは overlay を受け取っても描かない**（サムネイル・PDF・プレゼン・LiveFrame には渡さない）。`bare` は **/design-preview（DesignPreviewView.tsx:82。UD-3 でお客様が置く場所）とスタジオの拡大 Dialog（DesignStudioView.tsx:357。UX §2 で ○）にだけ渡す**。impact g の「bare には出さない」は UD-3・UX §2 と衝突するため採らず、「overlay を渡すのはこの 3 か所（スタジオの大きいプレビュー・拡大 Dialog・/design-preview）だけ」に読み替えた [DECISION lead-architect r2]。fill（bare かつ pc、最大 1.5 倍）の座標は designPinModel の s=1.5 で確かめる。
- LightThemeOnly（DeviceFrameView.tsx:77）: overlay の中の印・吹き出しは常にライト。MUI の Popover/Dialog は body へ portal されて**ダーク時はダーク**になる → 吹き出しは枠の中に描く（portal しない）か、`PinDeleteDialog` だけ portal してダーク時の配色を Visual Gate で確かめる。**Visual Gate の確認項目に「ダークテーマで枠内の印（ライト）と枠外のダイアログ（ダーク）が並ぶ見え方」を入れる**。

### 4.5 demo の版（impact l）

- demo の `DesignState` に版は無い [FACT: src/types/index.ts:277-293 に revision なし]。**demo のピンの revision は常に 1**（定数 `DEMO_PIN_REVISION = 1`。src/shared/ai/designPins.ts）。demo で version-changed は起きない。前の版の一覧は demo では空。
- 置ける状態（demo）: スタジオはスタッフ（canWrite true）、/design-preview とポータルの caption はお客様側（side client）。demo に status の区別が無い画面では「依頼中」と同じ扱い。
- 保存: `design.pins?: Record<pinId, Pin>`・`design.pinRevs?: Record<'r1', Rev>`。STATE_VERSION は上げない。**localStorage の大きさ**: 上限どおり（版 200 件・本文 500 字）で 1 案件の最悪 ≈ 200 ×（本文 1.5KB（UTF-16 の JSON）＋項目 0.3KB）≈ **360KB** [INFERENCE: 計算]。demo の案件数は seed の数件で、ブラウザの上限 5MB 前後に対して余裕はあるが無限ではない → demo の上限は **案件あたり 50 件**（`DEMO_PIN_LIMIT`。最悪 ≈ 90KB）に絞り、超えたら live と同じ pin-limit の文言を出す。保存失敗は既存の `saveFailed`（DemoStore.tsx:273）の表示に任せる。

## 5. 実装単位（Write Scope は単位間で重ならない）

依存: **U1 → UT-R（G-R1）→ (U2 ‖ U3 ‖ UT) → (U4 ‖ U5) → 統合 → U6**。U0 は**取り下げ**（UD-9）。

- **G-R1（ゲート）**: U1 の直後に UT が `tests/rules/design-pins.test.mjs` の R-03 だけを先に書いて回す。緑なら §4.1 のパスで進む。赤なら U1 が §4.3 の R-1 の代替へ契約を差し替えてから U2〜U5 を始める（security-engineer へ差分だけ再確認）。
- 共通部品（DeviceFrameView・DeviceFrame・PortalApprovalParts・designMemo.ts）の変更は U3 の中で**別コミット**にする（効く範囲が全画面のため）。
- 各単位の「テスト」は担当がそのまま実行するコマンド。functions のテストは **`npm run test:functions`（= `node scripts/test-functions.mjs`。`emulators:exec`・エミュレータ専用の環境だけ）以外で走らせない**。実プロジェクトや gcloud の既定のプロジェクトへ向けて node --test を直接実行しない。単体は `npm run test:unit` が全件、1 ファイルは `node --experimental-strip-types --no-warnings --import ./tests/unit/register.mjs --test tests/unit/<file>.test.mjs`（以下 `UNIT <file>` と書く）。

| 単位 | 担当 | Write Scope（このファイルだけ） | 内容 | テスト（そのまま実行） |
|---|---|---|---|---|
| **U1 契約** | lead-architect（転記作業） | `src/shared/ai/designPins.ts`（新）、`functions/src/ai/shared/designPins.ts`（`npm run ai:gen` の生成物）、`functions/src/design/common.ts`（`DesignReason` に 4 値を足すだけ）、`src/features/design/pins/types.ts`（新）、`src/features/design/DesignStudioView.tsx`（**`StudioFrameProps` の interface（:31-39）だけ**。`overlay?` を足して凍結）、`firestore.rules`（§4.3）、`firestore.indexes.json`（fieldOverrides: `designPins.text`・`designPinRevs.byKey` を索引から外す） | 定数（端末・幅・上限・`DEMO_PIN_REVISION`・`DEMO_PIN_LIMIT`・正規表現）、入出力の型、`checkPinText`・`DESIGN_TEXT_BAD_CHARS`、`pinKeyOf`、型ガード `pinDocOf`（MUST-X2）、Binding・`DeviceFrameOverlay` の型 | `npm run ai:gen` → `npm run ai:check` → `npm run typecheck` → `npm run build:functions` → `npm run test:rules -- tests/rules/design.test.mjs`（既存 Rules の回帰） |
| **UT テスト先行** | qa-engineer | `tests/rules/design-pins.test.mjs`、`tests/functions/design-pins.test.mjs`・`design-pins-abuse.test.mjs`・`design-pins-fixture.mjs`（新。既存 design-fixture.mjs は import だけ）、`tests/unit/designPinsContract.test.mjs`・`designPinModel.test.mjs`・`designPinsUi.test.mjs`・`liveDesignPins.test.mjs`（新）、`tests/unit/liveDesign.test.mjs`（**CR-2 の理由の一覧に `version-changed` を足す 1 行と、ピンの resource-exhausted の文言のテストの追加だけ**） | §6。G-R1 では R-03 を最初に書く。U1 の契約に対して先に書き、U2〜U5 で緑にする | 書いた直後に赤であることを確かめる（0 件緑の禁止）: `npm run test:rules -- tests/rules/design-pins.test.mjs`、`npm run test:functions -- tests/functions/design-pins.test.mjs tests/functions/design-pins-abuse.test.mjs`、`UNIT designPinsContract`・`designPinModel`・`designPinsUi`・`liveDesignPins` |
| **U2 callable** | backend-engineer | `functions/src/design/pin.ts`（新）、`functions/src/design/index.ts`（`makeDesignFunctions` に `designPin`）、`functions/src/index.ts`（:260 の分割代入に `designPin`）、`functions/src/design/memo.ts`（C-8 の import 置き換えだけ） | §4.2。所属のガードは**持たない**（UD-9）。冪等・回数・上限・記録・ログ・C-12・競合を aborted に揃える | `npm run build:functions` → `npm run test:functions -- tests/functions/design-pins.test.mjs tests/functions/design-pins-abuse.test.mjs` → 回帰 `npm run test:functions -- tests/functions/design-memo.test.mjs tests/functions/design-save.test.mjs tests/functions/design-submit.test.mjs tests/functions/design-transition.test.mjs tests/functions/region-all.test.mjs tests/functions/region.test.mjs tests/functions/quality-na.test.mjs tests/functions/stg58-build-transition.test.mjs tests/functions/stg58-cms-emu.test.mjs tests/functions/stg58-improve-diagnosis.test.mjs tests/functions/stg58-quality-flow.test.mjs` |
| **U3 画面部品** | frontend-engineer A | `src/features/design/pins/`（types.ts 以外: pinModel.ts・pinText.ts・PinLayer・PinMarker・PinPopover・PinDeleteDialog・PinPanel・PinButtons）、`src/features/design/DeviceFrameView.tsx`（overlay・Preview の memo）、`src/features/design/DeviceFrame.tsx`（Props に `overlay?` を足し View へ渡すだけ。impact b）、`DesignControls.tsx`（`right?`）、`DesignStudioView.tsx`（StudioFrameProps 以外）、`DesignPreviewView.tsx`、`src/features/portal/PortalApprovalParts.tsx`（`pinSummary?` → caption の 1 文）、`src/features/design/designMemo.ts`（:18 の `MEMO_FORBIDDEN_CHARS` を `DESIGN_TEXT_BAD_CHARS` の再 export にする。値は不変。impact d） | UX §3〜§12・§4.4 の描画の決まり。文言は pinText.ts（pin-limit / pin-limit-key / rate / version-changed / not-found の画面文言もここ） | `npm run typecheck` → `UNIT designPinModel`・`designPinsUi`・`designViewSplit`・`designPreviewProps`・`designMemo`・`designXss`・`livePortalDesign`・`designDemoSame`（**pins を渡さない既存の BASELINE は 1 つも変わらないこと**） |
| **U4 demo の配線** | frontend-engineer B | `src/types/index.ts`（`design.pins?`・`design.pinRevs?`。:277-293）、`functions/src/ai/shared/types.ts`（ai:gen の生成物）、`src/store/designPins.ts`（新。reducer 用の純関数: 冪等・editSeq・上限・`DEMO_PIN_LIMIT`）、`src/store/reducer.ts`（pin の 4 action）、`src/features/design/DesignStudioPage.tsx`、`DesignPreviewPage.tsx`、`src/features/portal/PortalApprovalsPage.tsx`、**`tests/unit/designDemoSame.test.mjs`（持ち主。impact a）** | demo の Binding（§4.5）。STATE_VERSION は上げない。designDemoSame は **既存の `BASELINE` を変えない**（pins を渡さない描画の出力が同じであることを残す）うえで、pins ありの場合を **`BASELINE_PINS` として足す**。値は `UPDATE_DEMO_SNAPSHOT=1` で出し、コミットに理由（「ピンの道具と caption の 1 文の追加」）と `DUMP_DIR` の前後差分が pin の要素だけであることを書く | `npm run ai:gen` → `npm run ai:check` → `npm run typecheck` → `UNIT designDemoSame`・`designViewSplit`・`designPreviewProps`・`designMemo` → `npm run test:unit` |
| **U5 live の配線** | frontend-engineer A（U3 の後） | `src/live/designPins.ts`（新。文書の読み、binding のモデル、新着、張り直しのキー `${pid}:${status}:${revision}`、**`pinCallableError`**）、`src/live/design.ts`（**`PRECONDITION_TEXT` に `version-changed` の 1 行だけ**。impact c）、`src/live/repositories.tsx`（`useLiveDesignPins`・`useLiveDesignPinRevs`・`useDesignPinActions`）、`src/live/pages/LiveDesignStudioPage.tsx`（ピンの binding。**:288-289 のメモの canEdit は変えない**）、`LiveDesignPreviewPage.tsx`、`PortalApprovalPage.tsx` | 購読（今の版は onSnapshot 2 本・orderBy なし、前の版は開いたときだけ getDocs）、`previewProjectToRead` の pid だけ（MUST-V1）、permission-denied はピン区画を出さない、OP-7。**ピンの canWrite は「admin か担当の開発者（所属を問わない）か requested/approved のお客様」**（サーバーと同じ。UD-9）。`pinCallableError` は resource-exhausted（pin-limit / pin-limit-key / rate）と not-found をピンの文言にし、それ以外は `designCallableError` に渡す（`designCallableError` の resource-exhausted＝AI の文言は変えない） | `npm run typecheck` → `UNIT liveDesignPins`・`liveDesign`（CR-2）・`livePortalDesign`・`liveDesignUi`・`liveDesignHistory` → `npm run build:live` |
| **統合** | lead-architect | （書かない。衝突の解消だけ） | U1〜U5 を取り込む | `npm run ai:check`（U1・U4 の両方が生成物を作るため**取り込み後に必ず再実行**。impact e）→ `npm run typecheck` → `npm run test:unit` → `npm run test:rules` → `npm run test:functions` → `npm run build:live` → 体制の `node C:/Users/afro/Documents/GitHub/AIDevelopmentTeam/scripts/ai-verify.mjs`（件数・skip を記録） |
| **U6 文書・運用** | lead-architect | `docs/CHANGELOG.md`、`docs/SECURITY.md`（AR-1・AR-2・AR-4）、`docs/operations/RUNBOOK_FIREBASE.md`（**新しい §13**「デザインのピン」: 4 コレクション・手動削除・O-2 の 1 行・Rollback。**:83 の「Functions の 5 関数を削除」に designPin を含めるか別の段として書き分ける**。impact j）、DB/API/権限の設計書（doc-index で該当節）、`DEVELOPMENT_PROGRESS.md`・`RELEASE_NOTES.md` | 文書の追従 | なし（文書のみ）。統合の検証の後に行う |

- U3 と U5 は同じ担当（境目の食い違いを減らす）。U4 は U3 の部品を import するだけ（部品のファイルは触らない）。
- 同じファイルを 2 単位が持つのは **DesignStudioView.tsx（U1 は StudioFrameProps だけ・U3 はそれ以外。U1 が先に終わる）** と **common.ts（r2 のコメント 1 行は済み・U1 は DesignReason）** だけで、どちらも時間で分かれている。
- 生成物 `functions/src/ai/shared/*` は U1（designPins.ts）と U4（types.ts）が別ファイルを作る。どちらかが `ai:gen` を回すと全ファイルを書き直すが、元が同じなら差分は出ない。統合で `ai:check` を再実行する。

## 6. テスト（THREAT §5 と AC の対応。UT が書く）

| 層 | ファイル | 中身 |
|---|---|---|
| Rules | design-pins.test.mjs | R-01〜R-06（**R-03 を最初に書く＝G-R1**。`revision ==`・`<=` の list が通り、条件なしの list と未来の revision が拒否されること）。R-04 は「担当の開発者は**所属を問わず**読める」。AC-PIN-12/13/16 の Rules 部分 |
| Functions | design-pins.test.mjs | F-01・F-02（**r2: 担当外の開発者・他案件のお客様・無効アカウントが permission-denied。担当の協力会社の開発者は全 op が通る（UD-9・AR-4）**）・F-03（**r2: 他案件の pinId・存在しない・削除済みは同じ not-found。前の版のピンへの edit/resolve/delete は `failed-precondition{reason:'version-changed'}`**＝C-12）・F-04〜F-07・F-10〜F-16、AC-PIN-01/05/07/08/09/10/11/15/17/18/20/21/23。F-07 は approved でお客様が全 op でき、要約・版・承認の文書が不変。**他案件・存在しない projectId は permission-denied**（C-13） |
| Functions | design-pins-abuse.test.mjs | F-08・F-09（版 201・byKey 51・累計 1,001・1 人 31 回/分・作成→削除の繰り返し・案件 601 回/日）、AC-PIN-14/19。**F-17（r2・M2）同時の押し寄せ**: スタッフ 1 人とお客様 1 人が同じ版へ約 20 の操作（create 中心＋同じピンへの edit・resolve・delete を混ぜる）を `Promise.allSettled` で同時に送る。確かめること: ① 終わった後の `designPinRevs/r{N}` の `activeCount` が実在のピン文書の数と一致 ② `byKey` の各値が実在のピンをキーごとに数えた値と一致（0 のキーの扱いを含む） ③ `designPinRate/current` の当日の数（dayCount）が成功した操作の数と一致（失敗は数えない） ④ 失敗はすべて明示的なエラー（aborted{conflict} / not-found / resource-exhausted / failed-precondition のいずれか。**internal と details の無い不明なエラーが 0 件**） ⑤ 記録（events）の数が成功した操作の数と一致。乱数を使わず操作の並びを固定し、3 回繰り返して同じ結論になること |
| Functions（回帰） | 既存 design-memo/save/submit/transition・region-all・region・quality-na・stg58-* | AC-PIN-24（そのまま緑）。region-all は designPin が asia-northeast1 だけであること（makeDesignFunctions 経由。impact k） |
| Rules（回帰） | design.test.mjs | 既存の design の Rules（第 1 段階のメモを含む）が緑 |
| Unit | designPinsContract | 端末幅が `previews/shared.tsx:5-7` と一致、`DESIGN_TEXT_BAD_CHARS` が memo の旧値（正規表現の source）と一致し、**`MEMO_FORBIDDEN_CHARS`（designMemo.ts）と同じもの**（impact d）、正規表現、`pinKeyOf` が列挙値と数字だけ、`DEMO_PIN_REVISION === 1` |
| Unit | designPinModel | 画面⇄論理座標（s 0.3/1/1.5・スクロール・fill）、AC-PIN-03/04 の ±2px、重なりのずらし、ANC-4 の寄せ、新着（相手側だけ・最後に開いた時刻以降）、件数の内訳、クライアントの並び（pinNo 昇順） |
| Unit（renderToStaticMarkup） | designPinsUi | U-01（`<img onerror>`・`javascript:`・Markdown が文字のまま）、U-02（型ガード外の文書を描かない）、U-04（r2: **担当外・archived・お客様の adjusting で「置く」が出ない。担当の協力会社の開発者には出る**）、overlay なしの DeviceFrameView 出力が不変、**thumbnail に overlay を渡しても描かれない**、caption の 1 文（OP-2） |
| Unit | liveDesignPins | U-03（他案件 ID で購読しない・notFound）、張り直しのキー（status だけ変わっても張り直す）、OP-7、`pinCallableError`（resource-exhausted の 3 理由がピンの文言・AI の文言にならない、version-changed・not-found）、AC-PIN-22/26 のモデル部分 |
| Unit（回帰） | designDemoSame・designViewSplit・designPreviewProps・livePortalDesign・liveDesign（CR-2）・designMemo・designXss | 既存 BASELINE 不変（pins なし）＋ BASELINE_PINS、純粋性（pins/ が store・useDemo・designVariants を import しない）、`avail` の目印 |
| Focused E2E（手動・ブラウザ） | — | AC-PIN-02/03/06/26/27 の実画面（pc/tablet/phone・2 タブで反映・キーボードだけ）。3 幅×2 テーマのスクショは Visual Gate（§4.4 の LightThemeOnly の見え方を含む）。Full E2E は Release Gate（DEFERRED_TO_RELEASE_GATE） |

検証のまとめ: §5 の「統合」の行。件数と skip を報告に書く。emulator は `emulators:exec` 経由だけ（gcloud 既定が別プロジェクトの事故を避ける）。

## 7. デプロイ順と Rollback

| 順 | 対象 | 前提 | 確認 |
|---|---|---|---|
| 1 | **Rules ＋ indexes** | U1・Rules テスト緑。本番 Rules と repo の差分（console ドリフト）を platform-engineer が事前取得 | 既存画面が読める（回帰）。新しい match は使う人がいないので無害 |
| 2 | **functions（`designPin` 追加）** | U2・functions テスト緑 | 本番で `failed-precondition (index)` が出ないことを 1 回確認（エミュレータの緑を根拠にしない。DATA §3.3）。リージョンが asia-northeast1 |
| 3 | **hosting** | U3〜U5・統合の検証緑・Visual Gate | 外形疎通、/design-preview・スタジオ・ポータルの実物確認、`frame-ancestors` のヘッダを curl（SHOULD-V3） |

Rollback（逆順。いずれも戻せる）: ① hosting を前のリリースへ戻す（画面からピンが消える）→ ② `designPin` を削除（書き込み停止）→ ③ Rules の 2 match を外す（読み取り停止。データは休眠で害なし）。手順は RUNBOOK_FIREBASE §13（U6）。**データの削除は戻せない＝ユーザー承認**。戻せない仕様: 削除したピンの本文（UD-2）。

## 8. 規模・レビュー・Gate

- XL: analyzing-change-impact（済。`docs/design/IMPACT_DESIGN_PINS.md`）→ 本計画の Plan Review r2（最終。security-engineer 同席・実装者以外）→ 実装 → 段階の終わりに code-reviewer・security-engineer（THREAT の MUST の照合。A1/A2 は UD-9 で置き換え）・qa-engineer を同時に 1 回 → 統合 → 修正 1 回 → 別系統モデルレビュー（認可・削除・個人情報）→ acceptance-auditor（REQ §13）→ releasing-to-production。
- Visual Gate（visual-designer。OP-5・OP-8・§4.4 の LightThemeOnly）はリリース前に必須。

## 9. リスク

| # | リスク | 影響 | 対策 |
|---|---|---|---|
| R-1 | Rules が `resource.data.revision <= proj().design.revision` 付きの list を証明できない（Rules is not a filter） | お客様の一覧が permission-denied | **G-R1 で最初に確かめる。拒否されたら §4.3 のパスで版を表す形（`designPinRevs/r{N}/pins/{pinId}`）へ移す（r2 の優先案）**。status だけへ緩める案は採らない |
| R-2 | 共通部品（DeviceFrameView・DeviceFrame）の変更がサムネイル・PDF・プレゼンへ波及 | 既存表示の崩れ | overlay 任意・未指定の出力不変・thumbnail では描かない、をテストで固定。designDemoSame の既存 BASELINE を変えない。別コミット |
| R-3 | 中身の高さがフォントの読み込み等で変わり印がずれる | 指す場所の食い違い | 論理 px・ANC-4 の寄せと注意書き。AC-PIN-03 を実画面で確認 |
| R-4 | App Check 無効のままお客様の新しい書き込み経路 | 濫用・費用 | MUST-R1/R2（回数・上限・累計）。AR-2 を SECURITY.md へ |
| R-5 | `designPinRate/current` 1 文書に案件の書き込みが集中 | TX の競合で遅延・失敗 | 600 回/日の規模では問題にならない [INFERENCE]。F-17（M2）で 20 並列の結果が明示的なエラーと数の一致になることを確かめる。常態化したら人ごとの文書へ分ける（DATA §7） |
| R-6 | 開いたタブが新しい版へ自動で切り替わり（OP-7）、書きかけが失われる | 入力の消失 | binding の張り直し前に書きかけを保持し version-changed の表示（§2 OP-7）。入力は PinLayer の state |
| R-7 | 担当の協力会社の開発者がピンの全操作をできる（UD-9） | 協力会社がお客様・スタッフのピンを消す・書き換える | ユーザーの受容（AR-4）。記録の byRole で追える。メモの画面だけ協力会社を隠す食い違いは TODO（範囲外） |
| R-8 | 本文に個人情報が書かれ、自動削除が無い | 保持・削除依頼 | 誰でも削除できる＝本文は消える。privacy-review の要否は NEED CONFIRMATION |
| R-9 | 費用見積は未計測（DATA §3.2 [INFERENCE]） | 想定外の Read | リリース後 2 週間で実測し PERFORMANCE.md へ。3 倍超で §3.1 見直し |
| R-10（r2） | Preview の memo 化で、今まで親の再描画に頼っていた見本の更新が止まる | 見本が古いまま | memo の比較は props の参照の同一性（既定）だけにし、DeviceFrame・live の入れ物が値を useMemo で作っていることを U3 が確かめる。designDemoSame（pins なし）が不変であること |

## 10. NEED CONFIRMATION（ユーザー）

| # | 質問 | 既定（答えが無い間） |
|---|---|---|
| ~~NC-1~~ | ~~U0~~ | **回答済み（12-11）: 協力会社の担当は今の権限のまま。U0 は取り下げ（UD-9）** |
| NC-2 | privacy-review（DOC-PRIV-SYSTEM）に「ピンの本文（お客様が書く・削除で消える・記録に残らない・自動削除なし）」を追記するか（LEGAL REVIEW REQUIRED。AI は結論を出さない） | リリース前の確認事項として残す（実装は止めない） |

ユーザーへの確認ではなく既定で進めるもの（変えたければ指示）: O-2（記録は Console だけ）、OP-2（caption に 1 文）、上限値（SA-3）、demo の上限 50 件（§4.5）、色（既存トークン・Visual Gate で確定）。

## 変更履歴

| 日付 | 版 | 変更 | 理由 |
|---|---|---|---|
| 2026-12-11 | 0.1.0 | 初版 | 4 文書の統合・食い違いの解決・単位分け |
| 2026-12-11 | 0.2.0 | UD-9（U0 取り下げ・所属のガードを持たない・AR-4）、C-12（前の版のピン＝version-changed。M1）、C-13（projectId＝permission-denied。L）、F-17 同時の押し寄せ（M2）、R-1 の代替をパスで版を表す形に（R-1）、Rules を 2 ブロック、§4.4 の描画・純粋性・張り直しのキー、§4.5 demo の版と localStorage、単位ごとのテストのコマンド、designDemoSame・DeviceFrame・designCallableError・designMemo の持ち主、RUNBOOK §13、§9 R-7・R-10 | Plan Review r1（security APPROVED WITH CONDITIONS）・影響分析（`docs/design/IMPACT_DESIGN_PINS.md`）・ユーザー決定 12-11 |
| 2026-12-11 | 0.2.1 | UD-10（吹き出しは CMS の画面の中なら枠からはみ出してよい）を追記 | ユーザー決定 12-11（U6 で文書へ反映） |
