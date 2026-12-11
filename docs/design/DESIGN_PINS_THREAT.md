---
doc_id: DOC-SEC-FEAT008-PINS
doc_type: threat-model
title: デザイン ピンメモ（第 2 段階）脅威モデル（設計段階）
features: [FEAT-008]
version: 0.2.0
status: draft
owner: security-engineer
created: 2026-12-11
updated: 2026-12-11
related: [DOC-REQ-FEAT008-PINS]
---
# デザイン ピンメモ 脅威モデル（設計段階・実装なし）

> 規模 XL。お客様に**新しい書き込み経路**ができる。入力: `docs/features/FEAT-008-design/requirements-pins.md`（以下 REQ）と、ユーザー決定（12-11。REQ より優先）:
> Q-P1=**B**（承認済みの後も両側が全操作）／Q-P2=**A**（お客様は /design-preview の新しいタブで置く）／Q-P3=pc・tablet・phone ／Q-P4=**C**（削除は本文なしの記録だけ・復元なし）／D-3 見られる人は誰のピンでも編集・削除できる。
> REQ §5.2「承認済み＝お客様は読むだけ」・§7/§9 の Soft 削除（本文を社内に残す）は**この決定で置き換わる**。データ設計（DESIGN_PINS_DATA.md）は本書の MUST を満たすこと。
> 判定: **APPROVED WITH CONDITIONS（設計）** — §3 の MUST をすべて満たし、§5 のテストが緑になるまで実装を APPROVED にしない。

## 1. 前提として確認した事実

| # | 事実 | 根拠 |
|---|---|---|
| F-1 | デザインの書き込みはすべて callable（Admin SDK）。`design/{sid}`・`designVersions/{vid}` のクライアント書き込みは全拒否 | [FACT] firestore.rules:550-562 |
| F-2 | 第 1 段階の `saveDesignMemo` は strictInput・BAD_CHARS・trim・editSeq・TX 内認可・本文なしの追記記録・ログに本文なし | [FACT] functions/src/design/memo.ts:22-93 |
| F-3 | **`assertDesignEditor` は協力会社を除外していない**。`assertCanEdit` は role developer かつ memberUids に含まれれば通し、affiliation を見ない（functions/src 本体に `affiliation` 参照 0 件・型定義のみ）。コメント「協力会社は不可」（common.ts:133）と食い違う。テストは架空の role `'partner'`（＝none）で拒否を見ているだけで、**担当に入った affiliation partner の開発者**は未テスト | [FACT] functions/src/ai/authz.ts:54-59、functions/src/design/common.ts:133-139、grep `affiliation` functions/src、tests/functions/design-fixture.mjs:56、tests/functions/design-memo.test.mjs:38 |
| F-4 | Rules 側の協力会社の判定は `internalDev()`（affiliation 無し＝協力会社扱い） | [FACT] firestore.rules:23-24 |
| F-5 | /design-preview は全ロールに開いている。お客様の案件の絞り込み `previewProjectToRead` は**画面側だけ**で、実際の境界は Rules | [FACT] src/live/LiveApp.tsx:55,130、src/live/portalDesign.ts:82-86 |
| F-6 | App Check は全 callable で無効（`ENFORCE_APP_CHECK = false`） | [FACT] functions/src/index.ts:50 |
| F-7 | design 系 callable に回数制限の仕組みは無い | [FACT] REQ §2（grep resource-exhausted） |
| F-8 | Hosting に `X-Frame-Options: DENY`・`frame-ancestors 'none'` | [FACT] firebase.json:25-26（live のホスティング先に効いているかは [UNKNOWN]：本番の応答ヘッダを未確認） |
| F-9 | ポータルの「新しいタブで開く」は `rel="noopener"` | [FACT] src/features/portal/PortalApprovalParts.tsx:225 |
| F-10 | 案件削除の経路・バックアップが無い（既存の課題） | [FACT] REQ §7（RUNBOOK_FIREBASE:95。本書では未再確認） |

## 2. 脅威一覧（STRIDE。T-xx は §5 のテストと 1:1）

| T | 脅威 | 攻撃者 | 影響 | 重大度 |
|---|---|---|---|---|
| T-01 | 他案件のお客様・担当外の開発者が、他案件の projectId でピンを作成・編集・削除・解決 | 正規ログインの別案件ユーザー | 他社案件の改ざん | CRITICAL |
| T-02 | ~~担当に入った協力会社の開発者が書く~~ → **ユーザー決定 12-11 で脅威ではなく仕様**（担当の協力会社の開発者は今の権限のまま＝ピンも全操作）。残る受容リスクは AR-4 | 協力会社 | （SUPERSEDED） | — |
| T-03 | 自案件の path で、他案件・他の版・削除済み・凍結（前の版）の pinId を指定（IDOR） | お客様 | 前の版の改ざん・存在の推測 | HIGH |
| T-04 | pinId / pageKey / requestId に `/`・`..`・`.`・`` ` ``・`__x__` を入れて**文書パス・フィールドパス・map キー**を差し替える | お客様 | 別文書・別フィールドへの書き込み | HIGH |
| T-05 | side・作成者・pinNo・時刻・editSeq・revision を偽る（お客様が「アフロ」のピンを装う等） | お客様 | なりすまし・記録の偽装 | HIGH |
| T-06 | none / draft（版なし・取り下げ後）・archived・凍結した版への書き込み | お客様・古いタブ | 版と指摘の食い違い | MEDIUM |
| T-07 | 大量作成・高速な作成→削除の繰り返し・長文で費用と画面を荒らす（App Check 無効・F-6/F-7） | 正規ユーザーのスクリプト | 費用・DoS・記録の肥大 | MEDIUM |
| T-08 | 本文・座標・pageKey 経由の XSS／CSS 注入／リンク化 | お客様 | スタッフのセッション乗っ取り | HIGH |
| T-09 | /design-preview で他案件の ID を試して、ピンの購読の応答差で存在を知る | お客様・担当外 | 存在の漏えい | LOW |
| T-10 | お客様がスタッフのピンを削除・書き換え（D-3・**受容済みリスク**） | お客様 | スタッフの指摘の消失 | 受容（記録必須） |
| T-11 | お客様が読める文書に uid・名前・メールが入る | — | 個人情報の漏えい | MEDIUM |
| T-12 | 本文がログ・AI 送信・PDF・プレゼン・LiveFrame に出る | — | 第三者への送信 | HIGH |
| T-13 | 本文の個人情報が無期限に残る（案件削除の経路なし F-10） | — | 保持・削除依頼に応えられない | MEDIUM（法的判断は対象外） |
| T-14 | ピンの操作が承認状態・版文書（contentHash）を書き換える | — | 承認の完全性 | HIGH |
| T-15 | クリックジャッキングで置く操作をさせる | 外部サイト | 不正なピン | LOW（F-8 次第） |
| T-16 | requestId の再利用で他人の作成結果（pinId）を得る | お客様 | 情報漏えい | LOW |

## 3. 必須の制御

### 3.1 認可（callable。TX 内で読んだスナップショットに当てる）

- **MUST-A1（SUPERSEDED 12-11 ユーザー決定。PLAN_DESIGN_PINS UD-9）**: ~~書ける人 = admin（担当外も）／担当の**社内**開発者（`affiliation == 'internal'`。**無い・その他は協力会社として拒否**＝Rules の Low-1(b) と同じ fail-closed）／その案件のお客様（`assertProjectClient`）。`assertDesignEditor` をそのまま使わない（F-3）。~~ → **置き換え**: 書ける人 = admin（担当外も）／**所属を問わず担当の開発者**（`assertDesignEditor` をそのまま使う。所属のガードを足さない）／その案件のお客様（`assertProjectClient`）。
- **MUST-A2（SUPERSEDED 12-11 ユーザー決定）**: ~~第 1 段階（saveDesignMemo・saveDesignAnswers・submit・transition）の F-3 は**別起票で修正**（本機能の範囲外だが同じ関数を共用するため、ピン実装の前に backend-engineer へ）。~~ → **修正しない**（協力会社の担当は今の権限のまま。U0 は取り下げ）。代わりに common.ts のコメント「協力会社は不可」を実装どおりに直した（r2）。
- **MUST-A3**: 状態ゲート: 要約の status ∈ {requested, approved} のときだけ書ける（Q-P1=B で approved もお客様可）。none / draft は全員 `failed-precondition(state)`。archived は全員 `failed-precondition(archived)`。
- **MUST-A4**: 版ゲート: 作成は入力 revision == 要約の revision、編集・削除・解決は**保存済みピンの** revision == 要約の revision。違えば `version-changed`。
- **MUST-A5**: 認可の順序: ①入力の形 → ②案件への権限（他案件は `permission-denied`）→ ③ピンの取得。ピンが無い・削除済み・他の版は**同じ `not-found`**（details に理由を入れない）。
- **MUST-A6**: ピンの操作は**ピンの文書と記録だけ**を書く。`projects/{pid}.design`・`designVersions/*`・承認関係の文書に書かない（T-14）。

### 3.2 入力（strictInput。値を返さない details）

- **MUST-I1**: 許すキーは操作ごとに固定。`side`・`by*`・`pinNo`・`createdAt`・`updatedAt`・`editSeq`（基準値 `baseEditSeq` を除く）は**未知キーとして invalid-argument**。
- **MUST-I2**: `pinId` は**サーバーが採番**（Firestore 自動 ID か同等の乱数）。入力の pinId は `^[A-Za-z0-9]{20}$` 等の固定正規表現を通してから `db.doc()` に使う（`/` でパスがずれるのを防ぐ。T-04）。
- **MUST-I3**: `pageKey` は `^[a-z0-9][a-z0-9-]{0,63}$`（または `top`）かつ**その版文書の pages に実在**。pageKey・variant・device を**文書 ID・フィールドパス・map キーに連結しない**（件数の集計を map で持つ設計なら、キーは列挙値と番号だけで作る）。
- **MUST-I4**: `variant` は版の offered に含まれる案、`device` ∈ {pc, tablet, phone}、`x`・`y` は `Number.isInteger` かつ 0 ≦ x < 論理幅[device]、0 ≦ y ≦ 20,000。`resolved` は boolean（目標値）。
- **MUST-I5**: 本文は第 1 段階と同じ BAD_CHARS・trim・1〜500 コードポイント・20 行。関数を共用し、複製しない。
- **MUST-I6**: `requestId`（冪等）は固定正規表現。冪等の記録キーは **(uid, projectId, requestId)** で、他人の requestId では一致しない（T-16）。

### 3.3 濫用

- **MUST-R1**: 版あたり有効 200 件・(案・ページ・端末) 50 件を TX 内で数えて拒否（`resource-exhausted` pin-limit）。数え方は全件取得でなく count 集計か要約の件数で（データ設計が決める）。
- **MUST-R2**: 回数制限 1 人 30 回/分・案件 600 回/日（作成・編集・削除・解決の合計）。**作成→削除の繰り返しも数える**（削除済みは件数上限に入らないため、記録の肥大を回数で抑える）。超過は書き込みを一切行わない。
- **SHOULD-R3**: App Check 無効（F-6）は既存の受容事項。ピンで受容を広げることを SECURITY.md の受容リスクに追記する。

### 3.4 表示（XSS）

- **MUST-X1**: 本文は React のテキストとしてだけ描く（`dangerouslySetInnerHTML`・Markdown・自動リンク・`href` 化を禁止）。`title`・`aria-label` に入れるのは可。
- **MUST-X2**: 読み取った文書は型ガードで検査（x・y が整数・範囲内、device・variant が列挙、pageKey が正規表現）。外れた文書は**描かずに捨てる**（style の left/top に文字列を渡さない）。
- **MUST-X3**: pageKey・本文を URL・クエリ・CSS セレクタ・`id` 属性に入れない（一覧の選択は pinId の内部状態で）。

### 3.5 読み取り（Rules）

- **MUST-D1**: ピンと記録のクライアント `create/update/delete` は**全員 false**（admin も）。
- **MUST-D2**: 読む: admin ／ `assigned(pid)`（協力会社も読む＝SA-1）／ `clientOf(pid)` かつ要約の status ∈ {requested, approved} かつ `resource.data.revision <= 要約の revision`（SA-12 の前の版を含む）。お客様の list は `revision` の条件を**クエリに含めた場合だけ**通る形にする。
- **MUST-D3**: 操作の記録（events）は admin・担当だけが読める（お客様は読めない）。
- **MUST-D4**: お客様が読める文書には `side`（afro/client）・時刻・editSeq・pinNo だけ。**uid・名前・メールを入れない**（T-11。第 1 段階 M-2 と同じ）。誰がは記録にだけ残す。

### 3.6 削除と記録（Q-P4=C・受容リスク T-10）

- **MUST-L1**: 作成・編集・解決・削除のすべてで、同じ TX に追記専用の記録を `create()`: 種類・pinId・pinNo・revision・variant・pageKey・device・**操作者 uid と side**・**対象ピンの作成側 side**・時刻。**本文と座標は入れない**。
- **MUST-L2**: 削除は**本文を物理的に消す**（墓石を残すなら text フィールドを持たない）。社内用の保管場所を作らない（Q-P4=C。復元はできない＝受容）。
- **MUST-L3**: 「削除されたピン n 件」（SA-10）・「編集済み（側）」を両側に出す。
- **SHOULD-L4**: お客様によるスタッフのピンの削除・編集を、スタッフの件数表示で「お客様が削除 n 件」と分かるようにする（記録の閲覧画面が無いため。誰が観測するかを RUNBOOK に 1 行）。

### 3.7 ログ・外部送信・個人情報

- **MUST-P1**: Cloud Logging に出すのは event・status・projectId・uid・pinId・revision・side・errorCode・durationMs だけ。本文・座標・pageKey は出さない。HttpsError の details はフィールド名と code だけ。
- **MUST-P2**: `designPayload`・PDF・プレゼン・LiveFrame がピンのコレクションを読まない。テストで番兵文字列が送信データに無いことを確認。
- **MUST-P3**: 本文は CONFIDENTIAL・個人情報を含みうる。保持は「案件の手動削除まで」、自動削除なし（F-10 の既存課題を継承）。`docs/records/privacy-review.md` への追記の要否は **LEGAL REVIEW REQUIRED** として PM へ（結論は出さない）。案件の手動削除手順（RUNBOOK §17）にピンと記録のコレクションを**追加**する。

### 3.8 /design-preview（新しいタブ）

- **MUST-V1**: ピンの購読は `previewProjectToRead` が返した pid に対してだけ行い、permission-denied は版と同じ notFound に寄せる（T-09。存在で応答を変えない）。
- **MUST-V2**: 「置く」ボタンの表示はロール・案件・状態から決めるが、**境界は callable**（画面の判定を信用しない）。担当外・archived・お客様の adjusting には出さない（担当の協力会社の開発者には出す＝UD-9。第 1 段階のメモの画面だけ協力会社を隠すのは既知の食い違い＝TODO）。
- **SHOULD-V3**: 本番の live ホスティングの応答に `frame-ancestors 'none'` が付いていることを curl で確認（F-8 の UNKNOWN。T-15）。

## 4. 未確認（取り寄せ先）

| 項目 | 状態 | 取り寄せ先 |
|---|---|---|
| 本番の Rules が repo と一致（console ドリフト） | [UNKNOWN] | platform-engineer（`firebase firestore:rules` の取得と diff） |
| live ホスティングの応答ヘッダ | [UNKNOWN] | platform-engineer（curl -I） |
| ピンのコレクションに必要な複合 Index の適用 | [UNKNOWN]（データ設計待ち） | data-backend-architect → platform |
| 実際の協力会社アカウントが担当に入っている案件があるか（F-3 の実害） | [UNKNOWN] | admin（Console で accounts の affiliation と projects.memberUids） |

## 5. 必須テスト（qa-engineer へ。T-xx と 1:1。**偽申告テストを含む**）

### 5.1 Rules（emulator。`tests/rules/`）

| TEST | 対応 | 内容 |
|---|---|---|
| R-01 | T-01 | 他案件のお客様・担当外の開発者・無効アカウント・未ログインは get / list とも拒否 |
| R-02 | MUST-D1 | admin・担当・お客様の create / update / delete を全拒否（ピンと記録） |
| R-03 | MUST-D2 | お客様: requested・approved で今の版と前の版を読める ／ none・draft で拒否 ／ revision > 要約の revision は拒否 ／ revision 条件なしの list は拒否 |
| R-04 | SA-1（12-11 改） | 担当の協力会社の開発者は読める（Rules での直接の書き込みは全員不可。書き込みは callable で通る＝F-02） |
| R-05 | MUST-D3 | お客様は記録を get / list できない |
| R-06 | AC-PIN-24 | 第 1 段階の design/memo の Rules テストがそのまま緑 |

### 5.2 Functions（emulator。`tests/functions/design-pins*.test.mjs`）

| TEST | 対応 | 内容 |
|---|---|---|
| F-01 | T-01 | 他案件の projectId（お客様・担当外の開発者）→ permission-denied、文書・記録が増えない |
| F-02 | MUST-A1（置き換え後） | 担当外の開発者・他案件のお客様・無効アカウント → permission-denied。**affiliation partner・無しで担当に入った開発者は全 op が通る**（UD-9。AR-4 の固定） |
| F-03 | T-03/MUST-A5 | 自分の案件の projectId で送った他案件の pinId・存在しない pinId・削除済み pinId → すべて同じ not-found（code と details が一致）。**前の版の pinId への edit/resolve/delete → failed-precondition{reason:'version-changed'}**（r2・PLAN C-12）。他案件・存在しない projectId → permission-denied（C-13） |
| F-04 | T-04/MUST-I2,I3 | pinId に `a/b`・`..`、pageKey に `a.b`・`` ` ``・`__name__`・版に無い key → invalid-argument、他の文書が変わらない |
| F-05 | T-05/MUST-I1 | **偽申告**: side=afro（お客様から）・byUid・pinNo・createdAt・editSeq を入れる → invalid-argument。正常作成で side がトークンの役割どおり |
| F-06 | T-06/MUST-A3,A4 | none・draft・archived・取り下げ後の古い revision → failed-precondition（state / archived / version-changed） |
| F-07 | Q-P1=B | approved でお客様が作成・編集・削除・解決できる。**要約・版文書・承認の文書が 1 バイトも変わらない**（T-14・MUST-A6） |
| F-08 | T-07/MUST-R1 | 版 201 件目・(案・ページ・端末) 51 件目 → resource-exhausted、何も書かれない |
| F-09 | T-07/MUST-R2 | 1 人 31 回/分目・作成→削除の繰り返しが回数に入る・案件 601 回/日目 → resource-exhausted |
| F-10 | MUST-I4,I5 | x=-1・x=幅・y=20001・x=1.5・x="10"・本文 0/501 字・21 行・BAD_CHARS 各種 → invalid-argument、details に値が無い |
| F-11 | T-16/MUST-I6 | 同じ requestId の 2 回目は同じ pinId ／ **別ユーザーが同じ requestId** → 別のピン（他人の pinId を返さない） |
| F-12 | T-10/MUST-L1 | お客様がスタッフのピンを削除 → 記録 1 件（操作者 side=client・対象の作成側 side=afro・pinId）、記録に本文・座標が無い |
| F-13 | MUST-L2 | 削除後、ピンの文書（墓石）にも他のどの文書にも本文が残らない（コレクション全体を番兵文字列で検索） |
| F-14 | T-11/MUST-D4 | お客様が読める文書に uid・name・email のキーが無い |
| F-15 | T-12/MUST-P1,P2 | 番兵文字列を本文にした操作の後、ログ出力・designPayload の送信データ・HttpsError に番兵が無い |
| F-17 | T-07/MUST-R1,R2（r2） | 同時の押し寄せ: 2 人（スタッフ・お客様）から約 20 操作を同時に送り、`activeCount`・`byKey` が実在の文書と一致、当日の回数＝成功数、失敗はすべて明示的なエラー（internal 0 件）（PLAN §6） |
| F-16 | AC-PIN-08 | 同じ baseEditSeq から 2 回編集 → 2 回目 aborted |

### 5.3 画面（unit / Focused E2E）

| TEST | 対応 | 内容 |
|---|---|---|
| U-01 | T-08/MUST-X1 | 本文 `<img src=x onerror=alert(1)>`・`javascript:`・`[a](http://x)` が文字として表示され、`<a>`・`<img>` が生成されない |
| U-02 | MUST-X2 | x が文字列・範囲外・device が列挙外の文書は描かれない（例外で落ちない） |
| U-03 | T-09/MUST-V1 | /design-preview でお客様が他案件の ID → 版と同じ notFound、ピンの購読が張られない |
| U-04 | MUST-V2 | 担当外・archived・お客様の adjusting で「置く」が出ない。担当の協力会社の開発者には出る（画面の確認。境界は F-02） |

## 6. 受容リスク（SECURITY.md へ記録）

| R | 内容 | 受容者 |
|---|---|---|
| AR-1 | お客様がスタッフのピンを削除・書き換えでき、本文は戻せない（D-3・Q-P4=C）。記録（MUST-L1）で誰が消したかだけ分かる | ユーザー（12-11） |
| AR-2 | App Check 無効のまま新しいお客様書き込み経路を開く。濫用は MUST-R1/R2 で抑える | 既存の受容の拡大（lead-architect が確認） |
| AR-3 | 本文の自動削除なし・案件削除の経路なし（F-10 の既存課題） | LEGAL REVIEW REQUIRED（PM） |
| AR-4 | 担当に入った協力会社の開発者がピンの全操作（作成・編集・解決・削除。他人・お客様のピンも）をできる。第 1 段階（回答・依頼・取り下げ・メモ）も同じ権限のまま（F-3 を修正しない） | ユーザー（12-11） |

## 変更履歴

| 日付 | 版 | 変更 | 理由 |
|---|---|---|---|
| 2026-12-11 | 0.1.0 | 初版 | 第 2 段階（ピン）の脅威モデル |
| 2026-12-11 | 0.2.0 | MUST-A1/A2・T-02 を SUPERSEDED、MUST-V2・U-04・F-02・F-03 の書き換え、F-17・AR-4 を追加 | ユーザー決定 12-11（協力会社の担当は今の権限のまま）、Plan Review r1（M1・M2） |
