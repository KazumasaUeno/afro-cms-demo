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
