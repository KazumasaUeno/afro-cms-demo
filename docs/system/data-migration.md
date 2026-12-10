---
doc_id: DOC-DMIG-SYSTEM
doc_type: data-migration-plan
title: アフロCMS データ移行計画書
features: [SYSTEM]
version: 0.1.0
status: draft
owner: platform-engineer
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-DB-SYSTEM, DOC-RB-SYSTEM, DOC-ARCH-SYSTEM]
code: [scripts/**, firestore.rules, src/store/DemoStore.tsx, src/services/storage.ts, functions/src/ai/purge.ts]
tests: [tests/rules/**]
prs: []
superseded_by: null
---
# アフロCMS — データ移行計画書

| 項目 | 値 |
|---|---|
| 管理担当 | platform-engineer |
| 基準コミット | `origin/main` 2093672（2026-12-09） |
| 結論 | **今の時点で、本番データの移行スクリプトは無い**。データの形の変更は「古い形も読める・書き換えない」方式で行ってきた |

> 雛形 `DATA_DESIGN_REVIEW.md` のうち移行に関わる節（Migration・Delete/Lifecycle・Transaction）だけを使う。保存するものの一覧は DOC-DB-SYSTEM。

---

## 1. 現状

### 1.1 移行スクリプトの有無

- `scripts/`・`functions/src/`・`src/` を `migrat|backfill` で検索した結果、移行スクリプトは無い（検索: `grep -rniE "migrat|backfill" scripts functions/src src`。当たったのは demo の型・demo の読み込み処理・コメントだけ）
- `scripts/` にあるデータ投入は**エミュレータ専用**の 2 本だけ（`seed-emulator.mjs`・`seed-emulator-reqdoc.mjs`）。`demo-` 以外のプロジェクトや 127.0.0.1 以外には書かない [FACT:code scripts/seed-emulator.mjs:13] [FACT:code scripts/seed-emulator.mjs:14]
- 本番への書き込みの経路は、画面（Rules が検査）と Cloud Functions だけ。管理用の一括書き込みツールは無い [INFERENCE]（`scripts/` の一覧から）

### 1.2 形の版（schemaVersion）

| 対象 | 版の持ち方 | 根拠 |
|---|---|---|
| `accounts`・`invites`・`projects` ほか多くの文書 | `schemaVersion: 1` を書き、Rules が `== 1` を要求 | [FACT:code firestore.rules:131] [FACT:code firestore.rules:169] [FACT:code firestore.rules:208] [FACT:code src/live/auth.tsx:69] |
| AI 下書き（`aiDrafts/*`） | `schemaVersion: 1` | [FACT:code functions/src/ai/request.ts:127] |
| 要件定義書の提案 | `version` なし＝v1、`2`、`3` が併存。**保存済みの文書は書き換えない（バックフィルしない）** | [FACT:code firestore.rules:991] [FACT:code firestore.rules:992] [FACT:code firestore.rules:994] |
| 提案の版を選ぶ設定 | `AI_REQUIREMENTS_PROPOSAL_VERSION`（既定 2） | [FACT:code functions/src/ai/flags.ts:40] |

- `schemaVersion` は今すべて 1。**2 へ上げたことは無い** [INFERENCE]（Rules が `== 1` だけを受け付けていることから）

### 1.3 demo のデータ（localStorage）

- demo はブラウザの localStorage のキー 1 つに保存する [FACT:code src/services/storage.ts:8]
- 読み込むときに、古い形を新しい形へ直す関数を順に通す（例: `withAfroMode`・`moveDesignAnswers`・`withScheduleAndRequests`）[FACT:code src/store/DemoStore.tsx:239]。一度だけ行う変換は印（`scheduleMigrated`）で 2 回目を飛ばす [FACT:code src/store/DemoStore.tsx:201]
- これはその利用者のブラウザの中だけの変換で、サーバーのデータには関係しない

### 1.4 demo → live の移行

- **無い**。live のコード（`src/live/`）は demo の保存（`DemoStore`・`services/storage`）を読み込んでいない（検索: `grep -rln "store/DemoStore\|services/storage\|STORAGE_KEY" src/live` が 0 件）
- demo で作ったデータは本番へ持ち込めない。必要かどうかは未決定 [OPEN Q-106]

### 1.5 データの寿命（自動で消えるもの）

| データ | 消え方 | 保持 | 根拠 |
|---|---|---|---|
| `aiDrafts/{sitemap,design}` の `generated`・`generatedAt` | 毎日の削除ジョブで項目だけ消す（文書は残す） | 環境変数の日数（コードに既定なし） | [FACT:code functions/src/ai/purge.ts:3] [FACT:code functions/src/ai/purge.ts:4] |
| 営業プレゼン（`presentRuns` と下位の 4 種） | Firestore の TTL（`expireAt`） | `PRESENT_RUN_TTL_HOURS`（1〜72） | [FACT:code functions/src/ai/shared/presentContract.ts:105] [FACT:code functions/src/present/flags.ts:7] |
| `presentUsage`（月の集計） | 消さない | — | RUNBOOK §11.3 |
| `aiDrafts/requirements` | 削除の対象外 | 無期限 | [FACT:code functions/src/ai/purge.ts:3] |

---

## 2. これまでの形の変更のやり方（実績）

コードと運用記録から読める方式。正式な方針ではない。

| やり方 | 内容 | 例 |
|---|---|---|
| 拡張（Expand）だけ | 新しい項目・版を足し、Rules が古い形と新しい形の両方を受け付ける。古い文書は書き換えない | 要件定義書の提案 v1/v2/v3 [FACT:code firestore.rules:992] |
| 機能フラグ | サーバーの `*_MODE` で新機能を off のまま先に出し、後で on にする | [FACT:code functions/src/ai/flags.ts:12] |
| 段階デプロイと床 | Rules（段 0）→ Functions・画面（段 1）の順に出し、段 0 の ruleset を「これより前へ戻さない床」にする | `docs/TODO.md`・RUNBOOK §6.2・§6.3 |
| 項目がない文書の扱い | 新しい項目は「無い＝初期状態」と読む（移行不要）| 相談の要約 [FACT:code src/live/model.ts:52] |

---

## 3. 今後の移行の方針（案）

> ここは提案。承認されるまで方針ではない。

| 観点 | 案 |
|---|---|
| 基本 | 拡張だけで済ませる（古い形も読める画面・Rules を先に出す）。書き換え（バックフィル）は最後の手段 |
| 書き換えが要るとき | ① 対象の件数・形を読み取りで確定 → ② バックアップ（PITR かエクスポート）→ ③ エミュレータで同じ形のデータに対しリハーサル → ④ 書き換えスクリプトは `--dry-run` 既定・プロジェクト ID は許可リストと完全一致 → ⑤ ユーザーの承認 → ⑥ 本番実行 → ⑦ 件数の突き合わせ |
| 置き場 | 移行スクリプトの置き場所と書き方の規則は未決定 [OPEN Q-107] |
| `schemaVersion` を 2 へ上げるとき | Rules を `in [1, 2]` にしてから書き手を 2 にする。1 を外すのは全件が 2 になったと数えた後 [INFERENCE] |
| ロールバック | 書き換えた文書は戻せない前提で、書き換え前のエクスポートから戻す。今はバックアップが無い（DOC-RB-SYSTEM §2.6）[OPEN Q-104] |
| 検証 | 移行の前後で件数・形を数える読み取りクエリを用意し、結果を記録する |

### 3.1 雛形の項目への回答（今の状態）

| 項目 | 回答 |
|---|---|
| Current → Target | 該当なし（予定された移行が無い） |
| 移行手順 / 所要時間 | 該当なし |
| Validation | 該当なし。今後は §3 の「検証」 |
| Rollback | 該当なし。今後はバックアップからの復元（バックアップ自体が未整備 [OPEN Q-104]） |
| 無停止化の方法 | 実績は Backward Compatible ＋ Feature Flag ＋ 段階デプロイ（§2） |

---

## 未決定事項

| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-104 | IMPORTANT | Firestore の PITR・定期バックアップを有効にするか（継続費用が出る） | A: 外部のお客様の本番データが入る前に有効化（推奨）／ B: 当面なし | `docs/TODO.md` 150 行目 |
| Q-106 | NON-BLOCKING | demo で作ったデータを本番へ持ち込む機能が要るか | A: 要らない（推奨。demo は架空データの体験用）／ B: 取り込み機能を作る | §1.4 |
| Q-107 | NON-BLOCKING | 本番データの書き換えスクリプトの置き場所と規則（dry-run 既定・許可リスト・承認）を決めるか | A: 最初の移行が必要になった時に §3 の案で決める（推奨）／ B: 今決める | §1.1・§3 |

## 変更履歴

| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 販売・引き継ぎ用の正式資料 | | |
