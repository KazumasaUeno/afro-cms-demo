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

## R-2026-12-11-01: デザインのピンメモ（`designPin`。FEAT-008 第 2 段階）の残るリスク（`docs/design/DESIGN_PINS_THREAT.md` §6・`PLAN_DESIGN_PINS.md`）

| 項目 | 内容 |
|---|---|
| 状態 | **受容（条件つき）**。AR-1・AR-4: ユーザー（2026-12-11）。AR-2: lead-architect（既存の App Check 無効の受容の拡大） |
| AR-1 | お客様がスタッフのピンを削除・書き換えでき、本文は戻せない（Hard delete・復元なし）。記録 `designPinEvents` で誰が・いつ・何番を消したかだけ分かる（本文なし） |
| AR-2 | App Check を強制しないまま（`ENFORCE_APP_CHECK = false`）、お客様の新しい書き込み経路を開く。濫用は回数（1 人 30 回/分・1 案件 600 回/日）と上限（1 版 200 件・案×端末×画面 50 件・累計 1,000 件）で抑える（`functions/src/design/pin.ts`） |
| AR-4 | 担当に入った協力会社の開発者が、ピンの全操作（作成・編集・解決・削除。他人・お客様のピンも）をできる（ユーザー決定 UD-9）。記録の `byRole` で分かる |

### 条件
1. 回数・上限の検査を外す・緩めるときは受容を見直す（`DESIGN_PIN_RATE_*`・`DESIGN_PIN_LIMIT_*` の変更はユーザー確認）
2. App Check を有効にするとき（`docs/TODO.md`）、`designPin` も同時に強制する
3. 記録 `designPinEvents` に本文・座標を入れない（本文の保存期間は `docs/records/privacy-review.md` P18・LEGAL REVIEW REQUIRED）
