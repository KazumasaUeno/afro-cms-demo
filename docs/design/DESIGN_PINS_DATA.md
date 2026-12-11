---
doc_id: DOC-DSN-FEAT008-PINS-DATA
doc_type: data-design
title: デザイン ピンメモ（第 2 段階）データ・バックエンド設計
features: [FEAT-008]
version: 0.1.0
status: draft
owner: data-backend-architect
approver: null
created: 2026-12-11
updated: 2026-12-11
related: [DOC-REQ-FEAT008-PINS, DOC-DSN-FEAT008, LIVE_DESIGN_DATA]
---
# デザイン ピンメモ データ・バックエンド設計（FEAT-008 第 2 段階）

> 入力: `docs/features/FEAT-008-design/requirements-pins.md`（以下 REQ）。**ユーザー決定（12-11）が REQ の既定より優先**:
> Q-P1=**B**（承認済みの後も両側が全操作）／Q-P2=**A**（お客様は /design-preview で置く）／Q-P3=**pc / tablet / phone の 3 端末**／Q-P4=**C**（削除の記録は本文なし・復元なし）。
> 第 1 段階（`functions/src/design/memo.ts`・`common.ts`・`firestore.rules:542-562`・`src/live/repositories.tsx:965`）の型に揃える。実装・Rules・Index の定義は書かない（database-engineer / backend-engineer）。
> 規模 XL。運用費は最小（常駐・定期ジョブ・カウンタ用バッチを足さない）。

## 0. REQ からの読み替え（ユーザー決定の反映）

| REQ の箇所 | この設計での扱い |
|---|---|
| §5.2 approved 行「お客様は読むだけ」・AC-PIN-12 後半・E-11 | **無効**。approved でも両側が作成・編集・削除・解決できる（Q-P1=B） |
| §7 text の Delete Behavior「Soft（本文を社内に残す）」・§9「管理者が手順書で戻す」・記録の「復元」 | **Hard delete**。本文・座標は消える。残るのは本文なしの記録（§6）と件数（§2.2 deletedCount）。復元は無い（Q-P4=C） |
| D-2「pc / sp」・§3.1 device | `pc` / `tablet` / `phone` の 3 値（Q-P3） |
| AC-PIN-21「本文の保持は Q-P4 の答えどおり」 | 本文は保持しない（Firestore・ログ・記録のどこにも残らない） |

## 1. 決定の要約

| # | 決定 | ラベル |
|---|---|---|
| 1 | ピンは **`projects/{pid}/designPins/{pinId}`（案件直下の 1 コレクション・フラット）**。版は `revision` フィールドで持つ。版ごとのサブコレクションにしない | [DECISION] data-backend-architect。§3 |
| 2 | 版ごとの採番・上限・削除件数は **`projects/{pid}/designPinRevs/r{N}`**（1 版 1 文書）。サーバーだけが書く | [DECISION] |
| 3 | 未解決数・新着数の **Source of Truth はピン文書そのもの**（画面が購読中の一覧から数える）。カウンタ文書に未解決数を持たない（二重データを作らない） | [DECISION] |
| 4 | 削除済み件数の SoT は `designPinRevs/r{N}.deletedCount`（ピンは消えるのでここにしか無い） | [DECISION] |
| 5 | 書き込みは **callable 1 本 `designPin`（`op` で分岐）**。`transitionDesign` の action 分岐と同じ型。関数を 4 本に分けない（冷えた起動の回数・デプロイ対象を増やさない。minInstances 0 なので待機費用はどちらも 0） | [DECISION]。代案は §10 |
| 6 | 作成の冪等: 記録の文書 ID を `c-{sha256(uid + ':' + requestId) 先頭 32 桁}` にし、TX で get → あれば同じ pinId を返す（記録＝冪等表。別のコレクションを作らない） | [DECISION]。§5.2 |
| 7 | 回数制限は **`projects/{pid}/designPinRate/current` 1 文書**（固定窓。人ごと分・案件ごと日）。書き込み TX の中で読み書き | [DECISION]。§7 |
| 8 | お客様の読み取りは **`design.status in ['requested','approved']` の間だけ、その案件の全版のピン**（memo と同じ条件。draft＝取り下げ・やり直し中は 0 件） | [DECISION]。§4 |
| 9 | Composite Index は**不要**（等値 1 項目＋並びはクライアント）。`text` は索引から外す（fieldOverrides） | [DECISION]。§3.3 |

## 2. データ構造

### 2.1 `projects/{pid}/designPins/{pinId}`（お客様も読む＝uid・名前・メールを入れない）

pinId はサーバーの自動 ID（`collection().doc().id`）。

| フィールド | 型 | 出所 | 備考 |
|---|---|---|---|
| schemaVersion | 1 | サーバー | |
| revision | int ≥1 | 入力 → 要約の revision と一致を TX で確認 | |
| variant | `minimal`/`creative`/`premium` | 入力 → 版文書の `offered` に含まれること | |
| pageKey | string（`top` または版の `variants[variant].ctx.pages[].key`） | 入力 → 版文書で照合 | 形: 1〜100 文字・BAD_CHARS なし |
| device | `pc`/`tablet`/`phone` | 入力 | |
| x | int、0 ≦ x < 1280 / 820 / 390（device ごと） | 入力 → 範囲検査 | 論理 px |
| y | int、0 ≦ y ≦ 20000 | 入力 → 範囲検査 | |
| pinNo | int ≥1 | サーバー（`designPinRevs.nextPinNo`） | 版ごと・再利用しない |
| text | string 1〜500 コードポイント・20 行以内 | 入力 → trim・BAD_CHARS（memo と同じ正規表現を共用） | CONFIDENTIAL |
| resolved | bool | 作成時 false。以後は目標の値 | |
| side | `afro`/`client` | サーバー（呼び出し者の役割） | 作成した側 |
| createdAt | Timestamp | サーバー（TX 時刻） | |
| editSeq | int（作成時 1） | サーバー | 本文の編集ごとに +1。解決の切り替えでは増やさない |
| textSide / textAt | side / Timestamp | サーバー | 最後に本文を作成・編集した側と時刻（新着の判定用。作成時は side / createdAt） |
| resolvedSide / resolvedAt | side / Timestamp（任意） | サーバー | 最後に解決を切り替えた側 |
| updatedAt | Timestamp | サーバー | 何かが変わるたび |

- 「編集済み（側）」の表示 = `editSeq > 1` のとき `textSide`。
- 文書は TX で**丸ごと set**（memo と同じ。不明なキーを残さない）。

### 2.2 `projects/{pid}/designPinRevs/r{N}`（お客様も読む。uid を入れない）

| フィールド | 型 | 用途 |
|---|---|---|
| schemaVersion, revision | 1, int | |
| nextPinNo | int（初期 1） | 採番 |
| activeCount | int | 版 200 件の上限判定（TX 内）。**画面の件数表示には使わない**（表示の SoT はピン文書） |
| byKey | map `{"{variant}|{device}|{pageKey}": int}` | (案・端末・ページ) 50 件の上限判定。キーは高々 3×3×ページ数 |
| deletedCount | int | 「削除されたピン n 件」（SA-10）の SoT |
| createdTotal | int | 版あたりの作成の累計（§7 の上限・観測用） |
| updatedAt | Timestamp | |

- 文書が無い版 = ピン 0 件・nextPinNo 1 として扱う（最初の作成で create）。
- 複製の分類: activeCount・byKey は「制約判定用の派生値（同じ TX で更新）」。ピン文書から再計算できる（§9 の整合チェック）。

### 2.3 `projects/{pid}/designPinEvents/{eventId}`（社内だけ。Rules に match を書かない＝クライアント全拒否）

追記のみ（`tx.create()`）。**本文・座標を入れない**（Q-P4=C・REQ-PIN-14）。

| フィールド | 値 |
|---|---|
| schemaVersion | 1 |
| kind | `pin-created` / `pin-edited` / `pin-resolved` / `pin-unresolved` / `pin-deleted` |
| pinId, pinNo, revision, variant, pageKey, device | ピンの識別（場所の大枠まで。x・y は入れない） |
| side, byUid, byRole, byName? | 誰が（名前は accounts から。memo の記録と同じ） |
| at | TX 時刻 |
| editSeq | pin-edited のときの新しい値 |
| status | 操作時の design.status |

eventId（決定的・二重作成を create() で拒否）:

| kind | eventId |
|---|---|
| pin-created | `c-{reqKey}`（reqKey = sha256(uid + ':' + requestId) の hex 先頭 32 桁）。**冪等表を兼ねる** |
| pin-edited | `e-{pinId}-{editSeq}` |
| pin-resolved / unresolved | `r-{pinId}-{atMs}` |
| pin-deleted | `d-{pinId}` |

### 2.4 `projects/{pid}/designPinRate/current`（社内だけ。Rules に match なし）

`{ schemaVersion:1, day:"YYYYMMDD"(JST), dayCount:int, users:{ [uid]: { m:int(epoch 分), n:int } }, updatedAt }`。
書くたびに `users` から今の分以外の項目を落とす（map が増え続けない）。

## 3. Query-first

### 3.1 主要クエリと読み取り件数

n_N = 版 N の生きているピン数（上限 200。想定 10〜50 [INFERENCE: 3 案 × 数ページ × 3 端末に数件ずつ]）。

| 画面 | クエリ | 方式 | 開いたときの Read | 変更 1 件あたり |
|---|---|---|---|---|
| スタジオ（依頼中・承認済み） | `designPins where revision == N`＋`designPinRevs/rN` get | onSnapshot 2 本 | n_N + 1 | 1（購読中の人数分） |
| スタジオ「前の版のピン」区画 | `designPinRevs orderBy revision desc`（件数の見出し）→ 開いた版だけ `designPins where revision == k` | getDocs（**区画を開いたとき・版を開いたときだけ**。購読しない） | 版数 + 開いた版の n_k | 0 |
| スタジオ（draft＝取り下げ・やり直し中） | 今の版 rN も「前の版」と同じ遅延読み | getDocs | 0（開くまで） | 0 |
| /design-preview（1 版・1 案・1 ページ・1 端末） | **スタジオと同じ `revision == N` を 1 本**購読し、案・ページ・端末はクライアントで絞る＋rN get | onSnapshot 2 本 | n_N + 1 | 1 |
| ポータルのデザイン区画（未解決・新着の件数） | `designPins where revision == N` | onSnapshot 1 本（status が requested/approved のときだけ） | n_N | 1 |

- /design-preview を「案・ページ・端末」まで絞らない理由: REQ-PIN-05 の「この版の全体の未解決数」が要る／n_N ≦ 200 で十分小さい／絞ると案・端末を切り替えるたびに張り直し（Read が増える）。
- 並び（pinNo 順・版の新しい順）はクライアントで行う（≦200 件）。
- 全件取得は無い（すべて revision の等値か、版数ぶんのメタ文書）。

### 3.2 費用の見積（[INFERENCE]・未計測）

| 操作 | Read | Write |
|---|---|---|
| 作成 | 6（project, account, 版文書, designPinRevs, 冪等の記録, rate） | 4（pin, revs, event, rate） |
| 編集・解決 | 4（project, account, pin, rate） | 3（pin, event, rate）。解決で値が同じなら 0 write（no-op） |
| 削除 | 5（project, account, pin, revs, rate） | 4（pin delete, revs, event, rate） |

1 案件・1 版で 50 ピン・編集 50 回・画面を開く 100 回と置くと、Read ≒ 100×51 + 書き込み時 ≒ 6k、Write ≒ 0.4k。Firestore 無料枠（Read 5 万/日）の範囲内に収まる規模 [INFERENCE]。Functions も呼び出し数百回/月で無料枠内 [INFERENCE]。
**実測ループ**: リリース後 2 週間、Firestore の使用量（Read/Write）と `design.pin` ログの件数を platform-engineer が確認し、`docs/knowledge/PERFORMANCE.md` へ転記する。見積との差が 3 倍を超えたら §3.1 を見直す。

### 3.3 Index

- Composite Index: **不要**（`revision ==` 単独・`designPinRevs` の `revision` 単独 orderBy）。[FACT ではない] 本番で 1 度 `failed-precondition (index)` が出ないことを確認する（**エミュレータの緑を根拠にしない**。database-engineer がステージング／本番で確認）。
- fieldOverrides（database-engineer が `firestore.indexes.json` に足す）: `designPins.text`・`designPinRevs.byKey` を索引から外す（検索しない・索引の書き込みと容量を減らす）。

## 4. 読み取りの Rules（database-engineer が書く。設計の条件だけ）

```
match /designPins/{pinId} / match /designPinRevs/{rid}:
  get, list: isAdmin() || assigned(pid)
             || (clientOf(pid) && proj(pid).design.get('status','') in ['requested','approved'])
  create, update, delete: false
designPinEvents・designPinRate: match を書かない（全拒否）
```

| 判断 | 内容 |
|---|---|
| 条件が `resource.data` に依らない | list のクエリの形に縛られない（Rules is not a filter で落ちない）。memo（`firestore.rules:554`）と同じ条件 |
| お客様が読める版 | requested / approved の間は**全版**（今の版＋前の版。SA-12）。前の版は一度は依頼中としてお客様に見えていた版だけ（submit＝依頼）なので新しい公開にならない [INFERENCE: submit.ts:129 が版を作るのは依頼のときだけ] |
| draft（取り下げ・reopen 後） | お客様は 0 件（件数も出さない）。**reopen 後も同じ**（status が draft になるため）。再依頼で r{N+1} が requested になれば、r1..rN は「前の版」として再び読める |
| none / draft（初回） | お客様は読めない（ピンも無い） |
| 協力会社の開発者 | `assigned()` で読める・書けない（SA-1。callable 側の assertDesignEditor で拒否） |
| archived | 読み取りは今の canRead と同じ（archived を見ない）。書き込みは callable が拒否 |
| 張り続けている購読 | 状態が draft に変わったとき、既存の onSnapshot が即座に拒否されるかは [UNKNOWN]。クライアントは memo と同じく key（status・revision を含む）で張り直す。お客様が数分前まで読めていた物なので境界上の害は小さい [INFERENCE] |

## 5. callable `designPin` の契約

共通: `onCall({ enforceAppCheck, cors })`（既存と同じ）。入力は `strictInput`（未知キーは invalid-argument）。`side`・作成者・pinNo・時刻・editSeq（編集の base を除く）を送ったら invalid-argument（未知キー扱い）。

### 5.1 入力と出力

| op | 入力 | 出力 |
|---|---|---|
| `create` | `{op, projectId, requestId, revision, variant, pageKey, device, x, y, text}` | `{pinId, pinNo, replayed: boolean}` |
| `edit` | `{op, projectId, pinId, baseEditSeq, text}` | `{editSeq}` |
| `resolve` | `{op, projectId, pinId, resolved: boolean}`（**目標の値**） | `{resolved, changed: boolean}` |
| `delete` | `{op, projectId, pinId}` | `{deleted: true}` |

- requestId: クライアントが**新しいピンの入力欄を開くたびに** UUID v4 を作る（＝世代。次のピンは別の鍵）。形 `^[0-9a-f-]{36}$`。
- pinId: 形 `^[A-Za-z0-9]{20}$`（自動 ID）。

### 5.2 処理（すべて 1 TX）

1. 認証なし → unauthenticated。入力の形 → invalid-argument（TX の前・DB を読まない）。
2. TX で project・account（＋op ごとの文書・rate）を読む。
3. 認可: `caller.role === 'client'` → `assertProjectClient`、それ以外 → `assertDesignEditor`（admin・担当の社内開発者。協力会社・担当外は permission-denied、archived は failed-precondition archived）。**side は通った方で決める**（client / afro）。
4. 状態: `design.revision` が無い・0 → `failed-precondition {reason:'state'}`。`design.status ∉ {requested, approved}` か、対象の revision（create は入力、他は保存済みピン）≠ `design.revision` → `failed-precondition {reason:'version-changed'}`。
5. op ごと:
   - **create**: 冪等の記録 `c-{reqKey}` が在る → 書かずに `{pinId: 記録.pinId, pinNo, replayed:true}`（そのピンが後で削除されていても同じ pinId を返す。画面には出ない）。在る記録の revision・variant・pageKey・device が入力と違えば `already-exists`（同じ鍵の別依頼＝クライアントの誤り）。無い → 版文書 r{N} を読み variant ∈ offered（`not_offered`）・pageKey ∈ ページ（`not_in_version`）を確認 → 回数（§7）→ 上限（activeCount < 200・byKey < 50）→ pin set・revs set（nextPinNo+1, activeCount+1, byKey+1, createdTotal+1）・event create・rate 更新。
   - **edit**: pin 無し → not-found。`pin.editSeq !== baseEditSeq` → aborted（既存の `conflict()`）。本文が同じなら書かずに `{editSeq: 現在}`。違えば editSeq+1・textSide・textAt・updatedAt・event・rate。
   - **resolve**: pin 無し → not-found。`pin.resolved === resolved` → 書かずに `{resolved, changed:false}`（同時に押しても反転しない。E-3）。違えば更新・event・rate。
   - **delete**: pin 無し → not-found（クライアントは「既に削除済み」として成功扱いにしてよい）。pin delete・revs（activeCount−1, byKey−1, deletedCount+1）・event `d-{pinId}`・rate。
6. ログ `design.pin`: `{op, status, projectId, uid, pinId, revision, side, errorCode, durationMs}` だけ（本文・座標・pageKey の値を出さない。REQ-PIN-14）。

### 5.3 エラー

| code | details | 場面 | 画面 |
|---|---|---|---|
| unauthenticated | — | 未ログイン | 既存の扱い |
| invalid-argument | `{field, code}`（code: shape / unknown / empty / too-long / too-many-lines / invalid / range / not_offered / not_in_version） | 入力・偽申告・offered 外・版に無いページ | 入力を残す |
| permission-denied | — | 役割・担当外・他案件・無効アカウント・**存在しない案件** | — |
| failed-precondition | `{reason: archived / state / version-changed}` | E-4・E-11 は不発生（Q-P1=B） | version-changed は再読み込みを促す・入力を残す |
| not-found | — | 認可を通った案件で pin が無い（削除済み・他案件の pinId） | E-1 |
| aborted | `{reason:'conflict'}` | editSeq 不一致（E-2） | 最新と並べる |
| already-exists | — | 同じ requestId で別の場所 | 新しい requestId で作り直す（クライアントの誤り） |
| resource-exhausted | `{reason: pin-limit / pin-limit-key / rate, count?}` | §7・上限 | 入力を残す |
| internal | — | 想定外 | — |

- AC-PIN-15 との差: 他案件の projectId は**既存の design callable と同じ permission-denied**（存在する案件と無い案件を区別しない点は満たす）。他案件の pinId を**自分の案件の projectId で**送ったときは not-found（パスが自分の案件の下なので存在しない）。→ security-engineer の確認事項（§11）。
- `DesignReason` に `version-changed`・`pin-limit`・`pin-limit-key`・`rate` を足す（backend-engineer）。

## 6. 削除と記録（Q-P4=C）

- ピン文書は **Hard delete**。本文・座標はどこにも残らない（バックアップも無い＝既存の課題 RUNBOOK_FIREBASE:95）。**復元手段は無い**（ユーザー決定）。
- 残るもの: `designPinEvents/d-{pinId}`（誰・いつ・pinId・pinNo・版・案・ページ・端末・side）と `designPinRevs/rN.deletedCount`。
- 個人情報の削除依頼（本文に個人名が書かれた）: 誰でも削除できる＝callable の delete で本文が消え、記録にも本文が無いので追加の作業は不要 [INFERENCE]。
- 記録の閲覧画面は無い（Console で確認）。観測者は REQ Q-P4 で未決のまま → §11。

## 7. 回数制限（design 系で初めて。最小構成）

| 枠 | 値 [TARGET・SA-3] | 実装 |
|---|---|---|
| 1 人あたり | 30 回 / 分（4 op 合算） | `designPinRate/current.users[uid]` の固定窓（epoch 分） |
| 1 案件あたり | 600 回 / 日（JST の日付） | `day`・`dayCount` |
| 版あたり作成の累計 | 1,000（`createdTotal`） | 生きている 200 件の上限だけでは「作って消す」を無限に繰り返せるため。読み取り費用には効かない（消えた文書は読まない）が記録の増加を抑える |

- 成功した書き込みだけを数える（拒否・no-op は数えない）。超過は書かずに resource-exhausted（reason rate）。
- 費用: 書き込みごとに +1 Read +1 Write。別基盤（Redis・Cloud Armor 等）を使わない。
- 1 文書に案件の書き込みが集まる（1 文書の書き込みは毎秒 1 回程度が目安）。この規模（600 / 日）では問題にならない [INFERENCE]。同時の TX は Firestore の再試行で直列になる。
- 作り替えの閾値: 1 案件で毎分 30 回を超える同時書き込みが常態化したら、rate を人ごとの文書へ分ける。

## 8. TX 境界・部分失敗・Retry

- 1 op = 1 TX。外部 API 呼び出しは無い。途中で失敗したら何も書かれない（ピン・revs・記録・rate は常にそろう）。
- TX の競合は Admin SDK の自動再試行（既定の回数）。最終失敗は internal → 画面は入力を残す。**自動の再送はしない**（E-13）。ユーザーが同じ入力欄から再送すると同じ requestId なので二重作成にならない。
- 応答が失われた作成: 同じ requestId で再送 → replayed:true で同じ pinId。

## 9. 整合性の不変条件と観測

| 不変条件 | 確かめ方 |
|---|---|
| `revs/rN.activeCount == count(designPins where revision==N)`、byKey も同様 | 単体・統合テスト（qa-engineer）。本番の定期チェックは置かない（費用最小）。疑いがあれば手順書のスクリプトで再計算（database-engineer） |
| pin.revision ≦ design.revision | callable の TX でだけ作るので成立。テストで確認 |
| ピン文書・revs にクライアントが書けない | Rules テスト |
| ピン・revs に uid・名前・メールが無い | 単体テスト（書く文書のキーを allowlist で検査） |
| ログ・記録に本文・x・y が無い | 単体テスト（AC-PIN-23） |

観測: Cloud Logging の `design.pin`（status=rejected・errorCode 別）。新しい通知・ダッシュボードは足さない。

## 10. 代案と採らなかった理由

| 代案 | 不採用の理由 |
|---|---|
| 版ごとのサブコレクション `designVersions/r{N}/pins/{id}` | 版文書は不変（submitDesign の create だけ）で、その下に可変の物を置くと「版＝不変」の理解を崩す。前の版の一覧が版ごとの別クエリになるのは同じ。利点が無い |
| 1 文書に全ピン | 1 MiB・同時編集が全員に競合（REQ §7） |
| 未解決数のカウンタ文書 | 新着は「相手側・自分の最後に開いた時刻以降」でカウンタでは出せない。表示に要るピンはどうせ購読するので二重データになるだけ |
| count() 集計クエリでポータルの件数 | リアルタイムでない・新着が出せない・inequality＋等値で Composite Index が要る |
| Tombstone（削除済みの印つきで文書を残す） | 消した文書も毎回の購読で読まれ続ける。Q-P4=C は件数と記録で足りる |
| callable を 4 本 | 冷えた起動・デプロイ対象が 4 倍。費用は同じ（minInstances 0）。ログは op で分けられる |
| 既読をサーバーに保存 | SA-5 のとおり localStorage（書き込み経路・費用を増やさない） |

## 11. 未決・引き渡し

| # | 内容 | 先 | 区分 |
|---|---|---|---|
| O-1 | AC-PIN-15「他案件の projectId も not-found」を、既存 callable と同じ permission-denied に読み替えてよいか（§5.3） | security-engineer → lead-architect | NEED CONFIRMATION（内部） |
| O-2 | 削除の記録を誰が見るか（閲覧画面なし・Console）。Q-P4=C で本文が無いので「誰がいつ何番を消したか」だけ | product-manager | 未決（REQ Q-P4 の残り） |
| O-3 | ページの key の正確な場所。設計は `variants[variant].ctx.pages[].key`（`src/live/portalDesign.ts:22-24` の ctx から推定）＋`top` | backend-engineer が版文書の生成コードで確認 | INVESTIGATION REQUIRED |
| O-4 | お客様の張り続けている onSnapshot が draft への変化で即座に切れるか（§4 の UNKNOWN）。実害は小さい。クライアントが key で張り直して対処 | — | SAFE ASSUMPTION |
| O-5 | 案件の削除経路が無い（既存の課題）。手動削除の手順（RUNBOOK §17）に `designPins`・`designPinRevs`・`designPinEvents`・`designPinRate` を足す（recursiveDelete なら自動で含まれる） | platform-engineer / database-engineer | 引き渡し |
| O-6 | privacy-review（DOC-PRIV-SYSTEM）へ「ピンの本文（削除で消える・記録に残らない）」を追記する要否 | product-manager | REQ §12.3 |
| O-7 | 上限値（200 / 50 / 30 分 / 600 日 / 累計 1,000）はすべて [TARGET]。運用後に見直す | — | — |

実行基盤要件（platform-engineer へ）: 新しい Queue・Scheduler・常駐は無し。callable 1 本追加（グローバルの maxInstances 2・256MiB・30 秒のまま。`functions/src/index.ts:62`）。予算アラートの変更は不要 [INFERENCE]。

## 12. Migration / Rollback

- Migration: **無し**（新しいコレクションだけ。既存の文書・memo・Rules の既存 match は変えない）。demo の保存データは pins が無い＝0 件（REQ-PIN-16）。
- Rollback（戻せる）: ① 画面からピンの部品を外す → ② `designPin` を削除（書き込みが止まる）→ ③ Rules の 2 つの match を消す（読み取りも止まり、データは休眠）。データは残してよい（害が無い）。消す場合は案件ごとに 4 コレクションを削除（戻せない＝ユーザー承認）。
- 戻せない物: 削除したピンの本文（Q-P4=C の仕様どおり）。
