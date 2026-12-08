# Plan Review — PLAN_0.63.1_NEW_SITE_FILES（要件の抜け・実現性）

- レビュー: requirements-architect ／ 2026-12-08 ／ 対象 `docs/design/PLAN_0.63.1_NEW_SITE_FILES.md`（XL）
- 範囲: AC の矛盾・例外漏れ、費用設計の実現性、§4「変更しない」の妥当性。**脅威（プロンプトインジェクション・個人情報の送信可否）は security-engineer の別レビュー**のため扱わない
- 判定: **REVISE**（BLOCKER 2・HIGH 5。下記を計画へ反映してから実装）

## BLOCKER

### B-1 台帳は run が無いと予約できない（`info:{uid}:{requestId}` はそのままでは入らない）
- [FACT] `reserve` は run 文書が無ければ `not-found` で拒否（`functions/src/present/cost.ts:216`）。予約の置き場は `presentRuns/{runId}/presentReservations/{callKey}`（`presentContract.ts:121`、`cost.ts:211-212`）、予約の TTL は run の `expireAt` を写す（`cost.ts:232`）、run 上限 `cap-run` も run を読む（`cost.ts:225`）
- [FACT] 鍵は `CALL_KEY_RE = /^[A-Za-z0-9_-]{1,700}$/`（`cost.ts:111`）。`info:{uid}:{requestId}` は `:` を含むため `assert` で例外（`cost.ts:116-117`）
- [FACT] open のまま残った予約を閉じる手段は run 単位の `chargeOpen`（sweep / 削除 / lease 切れ。`request.ts:98-103`）だけ。run が無い予約は**誰も閉じない** → 関数がクラッシュ・タイムアウトで落ちると `presentUsage.reservedJpy` が月末まで残り、月上限を圧迫する（項目21: 実行主体なし）
- 修正（最小）: run 無しの台帳を別に足す。既存の `reserve/settle/chargeWorst/release` は変えない
  1. 契約: `PRESENT_COLLECTIONS.infoCalls = 'presentInfoCalls'`、`presentInfoCallPath(key)`、鍵は `presentRunIdFor` と同じ形の sha256（`request.ts:77` の型。`i` + 39 hex）
  2. cost.ts: `reserveInfo({ key, worstJpy, nowMs, by, expireAt })`（usage の月上限だけ検査・`tx.create`）と、`close` を「runRef が無い版」で使えるようにする（`close` は既に `runSnap.exists` で run 更新を分岐している＝`cost.ts:192,195,133`。run の path だけ引数化すれば済む）
  3. 掃除: `presentInfoCalls` の `state=='open' && createdAt < now-（関数 timeout + 余裕）` を `chargeWorst` に（extractPresentInfo の入口か startPresentRun の sweep で ≤20 件）。**等価＋範囲で複合 index が要る**（firestore.indexes.json）
  4. TTL: `presentInfoCalls.expireAt`（例 48h）を `PRESENT_TTL_GROUPS` へ（→ §4 の変更、M-? 参照）

### B-2 callable は Anthropic の鍵を持たない構成（同期で Claude を呼べない）
- [FACT] callable は全体既定の SA・Secret なし（`index.ts:3`、`request.ts:5`「この関数は Secret を持たない（AI を呼ばない）」）。`ANTHROPIC_API_KEY` は worker だけに結ばれ（`index.ts:41,91`）、SA は `AI_WORKER_SERVICE_ACCOUNT`（`index.ts:90`）
- [FACT] `resolveLiveAdapters` は Anthropic と Stitch の**両方**の鍵が無いと null（`index.ts:49`）
- 影響: 計画 §3「index.ts に登録・presentGate / guarded を使う」だけでは本番で鍵が空 → 常に失敗（fail-closed）。worker 経由にするとファイルを Firestore に置く必要があり AC6（保存しない）と矛盾
- 修正: 「extractPresentInfo だけは Secret（ANTHROPIC_API_KEY のみ）を結び、SA は AI worker の SA」を [DECISION] として計画に書く（lead-architect / security-engineer の承認事項。原則「callable は鍵を持たない」の例外）。Claude だけの組み立て関数（`createClaudeAdapter` を直接）を使い、`resolveLiveAdapters` は使わない。mode=mock は鍵無しでデプロイできること（`presentWorkerSecretNames` と同じ扱い）

## HIGH

### H-1 同じ requestId の同時2回（二度押し・2タブ）で Claude を2回呼び、2回目の費用が計上されない
- [FACT] 既存 `reserve` は open の予約があれば `reused: true` で通す（`cost.ts:220-222`）。worker は lease で一意化しているが、callable にはそれが無い
- 結果: 2本とも Claude を呼ぶ → 先に閉じた方だけ計上、後は `ledger.noop`（`cost.ts:199-201`）＝**過小計上**
- 修正: `reserveInfo` は既存の鍵があれば state に関係なく拒否（新コード `info-busy`：open／`info-done`：settled・charged）。AC に追加: 「同じ requestId の2回目は読み取らず課金しない。画面はボタンを読み取り中は押せない＋**押すたびに新しい requestId**（再試行も新しい ID）」。結果は保存しない（AC6）ため、2回目に1回目の結果は返せないことも明記

### H-2 時間切れ 60 秒が関数の上限と同じ（エラーを返す前に関数が殺される）
- [FACT] `onCall` の既定 timeoutSeconds は 60（startPresentRun だけ 60 を明示。`index.ts:84-86`）。AC10 は AI の時間切れ 60 秒
- [INFERENCE] 60 秒で関数が止まると、AC10 の文言も予約の close も実行されず、B-1 の残留予約になる。Web SDK の httpsCallable 既定 timeout は 70 秒
- 修正: 3つの時間を順に決めて計画へ: AI `timeoutMs.info`（例 75s）＜ 関数 `timeoutSeconds`（例 120）＜ 画面の `httpsCallable({ timeout })`（例 130s）。表示「30秒ほど」は [TARGET] とし、実 API の1回で測る

### H-3 PDF のページ数・画像の画素数の上限が無い（API が拒否する入力と ¥200 の最悪値が決まらない）
- [FACT] 予約の最悪値は**文字数**から作る（`claude.ts:406-413` `worstCaseOf` = INPUT_CAP_CHARS + system）。画像・PDF のトークンはこの式に乗らない
- [INFERENCE]（Anthropic 公式の制約。実装前に一次情報で確認）: PDF は 1 リクエスト 100 ページまで・1 ページ ≒ 画像＋文字で数千トークン、画像は長辺 8000px 超を拒否・長辺 1568px 超は縮小。4MB の PDF でも数百ページ・暗号化はありうる
- 修正: AC に「PDF は最大 N ページ（例 10）、暗号化・破損は `file-type` と同じ扱いの文言（または新コード `file-unreadable`）」「画像は長辺 ≤ 8000px（ヘッダで読む。sharp は既存 `resize.ts`）」を足し、最悪値 = ファイル数 × 1 ファイルの最悪トークン（PDF: N ページ × ページあたり上限）+ system + max_tokens で計算して ¥200 に収まることを示す。ページ数をサーバで数えられない（依存追加不可）なら、**API の 400 は送信前扱いで release（課金しない）**とし、上限超過は API に任せる旨を明記（H-4）

### H-4 API が入力を拒否（400/413）しても最悪値 ¥200 を計上する
- [FACT] adapter は API 例外をすべて `sent: true` で返す（`claude.ts:454-457`）→ `closeClaudeReservation` が `chargeWorst`（`cost.ts:286`）
- 修正: info の呼び出しでは httpStatus 400 / 413 は `release`（入力不正で課金されない）。AC に「形式・ページ数で API に拒否されたときは費用を計上せず、AC10 とは別の文言（例『読み取れないファイルが含まれています』）」を追加

### H-5 失敗・境界の振る舞いが AC に無い
| 条件 | 足すべき期待値 |
|---|---|
| 3 ファイルのうち 1 つが形式外・大きすぎ | **全体を拒否**（どのファイルかを番号で示す）か、通ったものだけ読むか。推奨: 全体拒否（費用ゼロ・単純） |
| 資料に載せる事実が無い（白紙・風景写真） | 空文字で返す → 「資料から読み取れる内容がありませんでした」。追記しない |
| 既存が既に 4,000 字 | 何も追記せず AC3 の文言。区切り（改行）も字数に数える。**字数の数え方を `validateNewSiteInput`（infoMax 4000。`presentContract.ts:987`）と同じにする**（trim・改行・サロゲート） |
| 切り詰めの位置 | 文の途中で切らない（直前の改行・句点まで）か、途中で切ってよいか |
| redact 後に 3,000 字を超える | redact は置換文字列で長くなりうる → 「redact の後に 3,000 字で切る」と順序を明記 |
| 読み取り中に画面を離れる・前の段へ戻る | 結果は捨てる（費用は計上される）と明記 |
| mode=off / mock | off は `feature-disabled`、mock は費用 0 円・**時間あたりの回数は数えるか**を決める |
| 月をまたぐ | 予約した月へ精算（既存規則 `cost.ts:6`）で可。明記だけ |

## MEDIUM

- M-1 **新しい上限は「変更はユーザー確認」の対象**（`presentContract.ts:14` PRESENT_CAPS のコメント、CLAUDE.md 10章）。¥200/回・20回/時は SAFE ASSUMPTION ではなく **NEED CONFIRMATION**（費用）。PRESENT_CAPS に `infoJpy` / `infoPerHour` を足す形で
- M-2 時間あたりの回数は実現可能: `presentUsage.startsByUidHour` と同じ形の別マップ `infosByUidHour`（`request.ts:160-167` の型をそのまま）。**数える時点**を決める（推奨: 形式検査の後・予約の前＝形式外の連打は数えない、か、開始と同じく「試み」を数える（SEC-LOW2 の理由））。数える transaction は月の上限の予約と別でよい
- M-3 エラーコードの追加先: `PRESENT_ERROR_CODES`（`presentContract.ts:168`）・文言（同 :221 付近）・`HTTPS_CODE`（`request.ts:36-40`。`file-type`/`file-size` → invalid-argument、`info-busy` → already-exists/failed-precondition）。AC10 の失敗文言は既存コードの文言と異なるので**専用コード（例 `info-failed`）**が要る
- M-4 adapter の拡張点: `PresentClaudeCall` に `'info'` を足すと `maxTokens`/`timeoutMs`/`INPUT_CAP_CHARS`/`SYSTEMS`/`FAIL_CODE` の Record（`claude.ts:53-73`）がすべて要る。`buildPresentRequest` は content が文字列固定（`claude.ts:398`）→ content blocks を受ける版が必要。出力は JSON（`claude.ts:467`）で `{ text }` に。`stop_reason !== 'end_turn'`（`claude.ts:463`）で max_tokens 到達は失敗＝最悪値計上 → max_tokens は 3,000 字の和文＋JSON に余裕を（例 4,000）
- M-5 メモリ: callable 既定 256MiB。base64 8MB の文字列＋復号 6MB＋SDK の送信 JSON（再度 base64 8MB）＋sharp を使うなら展開。**memory 512MiB を明示**（startPresentRun と同じ判断。`index.ts:83-84`）
- M-6 iPhone で撮ったチラシは既定 HEIC（`docs/knowledge/REQUIREMENT_PATTERNS.md`「入力形式は実機が吐くもので決める」）。`accept` に heic を入れない場合に iOS Safari が JPEG へ変換して渡すかは [UNKNOWN] → L1 に**実機の iPhone で写真を選ぶ確認**を追加。変換されない場合の文言は AC5 で可
- M-7 監査: 読み取りは管理者の操作で外部へ送信する。ログ（AC6）に `uid`・ファイル数・総バイト・種類・円・成否を残すことは AC にあるが、**誰がいつ送ったか**を後から引けるか（Cloud Logging の保持期間）を明記

## LOW

- L-1 AC1「callable の 10MB 上限」: [INFERENCE] v2 の onCall は Cloud Run（リクエスト上限 32MiB）で 10MB は gen1 の値。6MB→base64 約 8MB＋JSON は どちらでも収まるので値は変えなくてよいが、根拠の記述を直す
- L-2 画面の事前検査（件数・サイズ）とサーバの検査は同じ `PRESENT_INFO_FILE_LIMITS` を使う（二重定義しない）。base64 の長さから復号後バイトを先に計算して、復号前に拒否する
- L-3 AC9 の注意書きは「ファイルの中の氏名・電話番号も送られる」旨を足すか（文言は PM / designer）
- L-4 AC11 mock の固定文は 4,000 字切り詰めの境界テストにも使えるよう長さを選べるとよい

## §4「変更しない」のうち変える必要があるもの

| 項目 | 理由 | file:line |
|---|---|---|
| 「callable は Secret を持たない」原則 | B-2 | `index.ts:3`、`request.ts:5` |
| `PRESENT_CAPS`（値は不変・項目追加） | M-1（infoJpy・infoPerHour） | `presentContract.ts:15-24` |
| `PRESENT_TTL_GROUPS`（5 → 6）と deploy guard の写し | B-1 の新コレクションに TTL | `presentContract.ts:105-111`、`scripts/deploy-firebase.mjs:425-426` |
| Firestore index | B-1 の open 掃除の複合 index | `firestore.indexes.json` |
| Rules | 変更不要の見込み（新コレクションは match が無く既定で拒否、Admin SDK のみ書く）。[INFERENCE]: rules 全体に catch-all が無いことを Grep で確認（`document=**` 0 件）。**テストで拒否を1件確認** | `firestore.rules` |
| 月の表示 | 「今月 ¥x / ¥10,000」（`presentContract.ts:1190`）に読み取りの費用が含まれる。値は正しいが、run の内訳に出ないことを PM に共有 | — |

## Requirement Review 依頼

| Reviewer | 観点 | 判定 | 理由 |
|---|---|---|---|
| requirements-architect（本レビュー） | 抜け・矛盾 | **REVISE** | B-1・B-2・H-1〜H-5 |
| product-manager | 意図（追記・字数・失敗時の文言・二度押し） | （未記入。PM が判定） | H-5・M-1 |
| lead-architect | 実現性（run 無し台帳・Secret 例外・timeout 3 段） | （未記入） | B-1・B-2・H-2 |
| security-engineer | 脅威（別レビュー） | （未記入） | B-2 の Secret 例外を含めて |

学習の判断: 「run 単位の台帳に run の無い課金を足すと、閉じる実行主体が無い」は REQUIREMENT_PATTERNS 候補（項目21）。本レビューでは追記していない（親の判断へ）。
