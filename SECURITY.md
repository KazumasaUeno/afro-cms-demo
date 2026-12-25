# セキュリティ: 受容したリスク

権限の境界は `firestore.rules`（設計: `docs/design/BACKEND_FIREBASE.md` §8・§26・§28）。ここには**分かっていて受け入れたリスク**と、その条件だけを書く。

## R-2026-11-10-01: `npm audit` の high（`@grpc/grpc-js`。firebase 13.2.0 の依存）

| 項目 | 内容 |
|---|---|
| 状態 | **受容（条件つき）**。判断: security-engineer（設計書 §28.9 判断 (2)、2026-11-10） |
| 指摘 | `npm audit` が `@grpc/grpc-js`（`firebase` 13.2.0 経由）を high と報告 |
| 受容の理由 | gRPC のサーバ側の問題で、ブラウザ用の SDK は webchannel を使い grpc-js を同梱しない [INFERENCE]。grpc-js を使うのは Node 上の `@firebase/rules-unit-testing` からローカルのエミュレータ（`demo-afro-cms`）への接続だけで、外部の入力を受けない。`overrides` で版を上げるとその経路を壊しうるうえ、本番のブラウザには効かない |
| 入れないもの | `package.json` の `overrides` |

### 条件（1 つでも満たさなくなったら受容を取り消して対応する）

1. **live ビルドに grpc が入っていない**: B（live ビルド）の後に `grep -rl grpc dist-live` が 0 件であることを確認し、日付つきでこの表に追記する（demo の `dist` は Firebase 導入前のビルドで 0 件 [FACT] 2026-11-10）
2. **firebase を上げるたびに再確認**: `npm audit --omit=dev` をやり直し、結果をこの表に追記する
3. **本番の依存で grpc-js 以外の high が出たら受容しない**（その時点で対応を決める）

| 確認日 | 内容 | 結果 |
|---|---|---|
| 2026-11-10 | demo の `dist` に grpc | 0 件（security-engineer） |
| （B の後） | `grep -rl grpc dist-live` | 未実施 |

## R-2026-12-01-01: ライブ営業プレゼン（/present）の残るリスク（PRESENT_LIVE_PLAN §7・§14）

| 項目 | 内容 |
|---|---|
| 状態 | **受容（条件つき）**。判断: security-engineer（Plan Review R2、2026-12-01） |
| (1) Secret の読み手 | worker の SA `afro-cms-ai-worker@` は `ANTHROPIC_API_KEY` と `STITCH_API_KEY` の両方を読める（Secret は関数ごとに結ぶが、IAM は SA 単位）。キーは `presentRunTask` にだけ結び、PRESENT_AI_MODE=on のときだけ結ぶ（mock / off は結ばない。`functions/src/present/flags.ts` presentWorkerSecretNames） |
| (2) Stitch の iframe からの外部送信 | 生成した HTML は CSP `img-src https:` と `'unsafe-inline'` を許すため、画像の URL を使った外部への送信は残る（LOW）。生成物は自社で作ったもので、`connect-src 'none'`・`sandbox="allow-scripts"`（同一オリジンなし）・フォーム不可 |

### 条件
1. Secret の accessor は `afro-cms-ai-worker@` だけ（リリース前に確認する）
2. Stitch の HTML に自社・お客様の秘密を入れない（送るのは検査済みの brief と redact 済みの outline だけ。§3）

## R-2026-12-08-01: ライブ提案のスタイルの補足（styleNote。1208 U4）が指示文へ入る

| 項目 | 内容 |
|---|---|
| 状態 | **受容（条件つき）**。判断: lead-architect（U4 レビュー SE LOW-3、2026-12-08） |
| 残るリスク | 担当者が入力した補足（≤80 字）は、Stitch の指示文の `<style_note>` のデータ欄に入る。「指示として読まない」と書いて分けているが、生成 AI がデータ欄の文に従う可能性は残る（**封じ込めは弱い**＝soft containment）。影響は案1 の見た目まで |
| 入口の対策 | `validatePresentDesign`（画面と callable が同じ関数）: 改行・制御文字・書式文字（\p{Cc} \p{Cf}・bidi・U+00AD・U+180E・U+2060-2064）・異体字セレクタ・TAG 文字 U+E0000-E007F を拒否 → NFKC → ≤80 字。保存前に redactText |
| 出口の対策 | 指示文へ入れる直前に `cleanText`（同じ文字を消す・redact・80 字で切る）→ JSON・`<` はエスケープ。生成物は従来どおり `sanitizeStitchHtml` と CHK（品質チェック）を通る。画面に「名前・連絡先は書かない」と出す |

### 条件
1. 補足を案1 以外へ広げる、または上限を 80 字より増やすときは受容を見直す
2. `sanitizeStitchHtml` と CHK を通さない経路を作らない

## R-2026-12-14-01: スタジオの手直し（STUDIO_HTML_IO）— 協力会社の開発者への「書き出し禁止」は画面だけ（D-1）

| 項目 | 内容 |
|---|---|
| 状態 | **受容（条件つき）**。判断: lead-architect（PLAN_REVIEW D-1。2026-12-14、ユーザー「残課題を終わらせて」を受けた既定） |
| 残るリスク | 協力会社の開発者に「HTML を書き出す」ボタンを出さないのは**画面（UI）だけ**。サーバー（Rules・callable）は書き出しを止めていない |
| Rules が実際に止めていること（`firestore.rules` の `designRefine/{rid}`） | 頭・`pages`・`pages/*/revs`・`html` の get / list は **admin または `assigned(pid)`（協力会社の担当者を含む）**。`audit`・`req`・`ack` は admin または `assignedInternal(pid)`（協力会社は不可）。`designRefineMeta` は admin のみ。お客様・未担当・未ログインは全て拒否。クライアントからの書き込みはすべて `false`（書くのは Admin SDK の callable だけ） |
| 何が起きうるか | 担当の協力会社の開発者は、Firestore を直接読めば系列の HTML（置き換え前の本当の連絡先を含みうる）を手元に写せる。callable `designRefine` の取り込み・戻す・`submitDesignRefine` は社内（internal）の担当だけ。協力会社は読み取りのみ |
| 受容の理由 | 協力会社の担当者は同じ案件の承認版・作業中の案をすでに読める（`designVersions`・`aiHtml`）ため、系列を足しても読み取れる範囲の質は変わらない。書き出しの記録（誰がいつ写したか）は取らない設計（A-HIO-5） |

### 条件（1 つでも満たさなくなったら受容を取り消して対応する）
1. 協力会社の読み取りの範囲を広げる（`designRefine` の `audit`・`req`・`ack` を `assigned` へ緩める等）ときは見直す
2. 書き出しの記録が要る案件（契約上・個人情報の委託先管理）が出たら、取り消して書き出し callable ＋記録へ変える
3. `firestore.rules` の `designRefine` の式を変えたら、この表の「Rules が実際に止めていること」を直す

### 出す前の必須（STUDIO_HTML_IO を on にする条件）
- **SO-SEC-HIO-19 の警報**: 拒否の多発（`design.refine` の `unsafe-html`）が **1 日 50 件を超えたら WARN** を出す設定（ログベースの警報。担当: platform-engineer）が**入っていること**が、`STUDIO_HTML_IO` を on にする前の条件。未設定のまま on にしない（拒否の総当たり・攻撃の試行を見逃す。THREAT HIO-T-15・REQ §11）。設定したらこの行に設定日・警報名を記録する（`docs/TODO.md` の同名の項目が閉じるまで未設定として扱う）

## R-2026-12-15-01: ライブ提案の「自由設計」の自由記述（0.66.0）が Claude・Stitch の指示文へ入る

| 項目 | 内容 |
|---|---|
| 状態 | **受容（条件つき）**。判断: **ユーザー決定 2026-12-15**（自由設計を 10,000 字まで送る）。これにより `functions/src/present/task.ts` の security LOW-1「Stitch へ送る入力に自由記述を持たせない」を、自由設計の自由記述（`run.freeDesign`）に限って上書きする（ヒアリングのチップ以外の自由記述は従来どおり落とす） |
| 残るリスク | 担当者が入力した自由記述（≤10,000 字）は外部 AI（Claude の brief・Stitch の指示文）へ送られる。(1) 個人名・連絡先・社外秘が書かれると外部へ出る（redactText はメール・電話などの形だけを伏せ、人名・社外秘は伏せない）。(2) `<client_request>` のデータ欄に入れて「指示として読まない」と分けているが、生成 AI がデータ欄の文に従う可能性は残る（**封じ込めは弱い**＝soft containment）。影響は 3 案の見た目と文まで |
| 入口の対策 | `validatePresentFreeDesign`（画面と callable が同じ関数）: 改行以外の見えない文字・制御文字・bidi・TAG 文字を拒否 → NFKC → もう一度拒否 → trim → ≤10,000 字。保存前に `redactText`（submit。`request.ts`） |
| 出口の対策 | 指示文へ入れる直前にもう一度 `redactText`（2 回目）→ `<client_request>` に JSON（引用・`<` のエスケープ）で入れる。生成物は従来どおり `sanitizeStitchHtml` と CHK を通る。画面の入力欄のすぐ上に「個人名・連絡先・社外秘は書かないでください（外部AIへ送信されます）」を出す（`FREE_DESIGN_TEXT.textNotice`。SEC MEDIUM-2）。写真の画像は外部 AI へ送らない（種類・使い方 ≤100 字だけ） |
| 保持 | 自由記述・写真（`presentRuns` と子 `presentParts`・`presentVariants`・`presentBlobs`・`presentReservations`）は `expireAt` の TTL で消える。[FACT 2026-12-15 `gcloud firestore fields ttls list --project afro-cms-4a6ff`: presentBlobs / presentParts / presentReservations / presentRuns / presentVariants の expireAt が ACTIVE] |

### 条件（1 つでも満たさなくなったら受容を取り消して対応する）
1. 上限を 10,000 字より増やす、または自由記述を present 以外の経路（スタジオ・制作）へ広げるときは受容を見直す
2. `redactText` の 2 回（保存前・指示文の直前）と `<client_request>` の引用を外さない
3. 画面の注意書き（textNotice）を消さない
4. `sanitizeStitchHtml` と CHK を通さない経路を作らない
5. 上記の TTL が ACTIVE でなくなったら（コレクション名の変更を含む）受容を見直す

## R-2026-12-25-01: AWS 版の登録（Cognito SignUp）の API 直叩きによる利用者・招待の存在の判別（U5 security M7）

- **内容**: 画面の登録フォームは招待・既存アカウントの有無で文言を変えず 1 つのメッセージにする（画面側で対応）。ただし Cognito の SignUp API を直接呼ぶと、PreSignUp の拒否理由（招待なし）や `UsernameExistsException` の違いから、メールアドレスが招待済み・登録済みかを判別できる。
- **受容の理由**: Cognito の応答は pool 側の仕様で、サービス側からは完全には均せない。判別できるのは 1 件ずつの試行のみ（Cognito SignUp の自前の回数制限は未確認 [UNKNOWN]）。判別できる情報は「そのメールが登録/招待されているか」だけで、個人情報の中身・権限は得られない。
- **条件（1 つでも満たさなくなったら受容を取り消して対応する）**:
  1. [未確認・本番前に確認] Cognito SignUp の API 直叩きに対する回数制限の有無（HTTP API の WAF は不可。無ければ受容を再検討）
  2. 応答に氏名・組織・ロール等の追加情報を含めない
  3. [未確認・本番前に確認] アプリクライアントの `PreventUserExistenceErrors`（ログイン・パスワード忘れ側）の設定を確認する
