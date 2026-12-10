# Plan Review — 品質チェック v1（161 項目）＋ 対象外

- 対象: `docs/design/QUALITY_CHECKLIST_V1.md` @ aca4646（作成: data-backend-architect）
- レビュー: lead-architect（作成者とは別の担当）／ 2026-12-10
- 基準: origin/main 37ca3a2

## 判定: **条件付き APPROVE**（BLOCKER なし。HIGH 1・MED 4・LOW 4）

U-B は着手してよい。C1 は U-B を実装する前に決める。C2〜C5 は実装に入れる。Q1 はデプロイ前のユーザー確認のまま残す。

## 確かめたこと [FACT]

| 論点 | 結果 | 根拠 |
|---|---|---|
| 版が無ければ何も書かない（Migration 不要） | 設計の F1〜F4 と合う | `registry.ts:7,10-13`、`check.ts:75-78`（版の解決は `tx.set` より前）、`firestore.rules:563-569`（create/update/delete false） |
| `both()` を変えれば `doneCount`/`missingItems` に効く | 合う | `core.ts:35-45` |
| `applyOps` は印が無くなるとキーを消す（na も消える） | 設計 §2.3 の指摘どおり | `core.ts:27-29` |
| digest が二重に書かれている | 合う（共通化は妥当） | `transition.ts:147-148`、`LiveQualityData.tsx:157-162` |
| 理由の検証は `noteOf` を使える（1〜200 字・制御文字/向き制御を拒否・前後の空白を除く） | 合う | `functions/src/design/transition.ts:54-67` |
| 写しは `src/shared/quality/*.ts` 直下だけ | 合う | `scripts/gen-ai-shared.mjs:13,23` |
| `ReasonDialog` は export 済み | 合う | `LiveBuildPanel.tsx:15` |
| 並行ブランチのファイルを書く範囲に入れていない | U-F の一覧に LiveBuildPanel / LiveInsightsPage / InsightsView / CmsEditorView / DiagnosisReportView は無い（ReasonDialog は import のみ） | 設計 §4.1 |
| 認可（お客様は対象外を変えられない） | `assertDesignEditor` で入口を分けている。Rules は変えない（Admin SDK だけが書く） | 設計 §2.2、`check.ts:65-67` |
| ログに理由を出さない | 設計 §2.2 で明記 | — |

## 条件

| # | 重大度 | 内容 |
|---|---|---|
| C1 | **HIGH** | **代理完了（`proxyComplete`）で、お客様が関わらずに完了できる経路が新しくできる。** 今は代理完了でも全項目にお客様の印が要る（`missingItems`、`transition.ts:145-146`。admin は afro 側なのでお客様の印を付けられない）。対象外を足すと、admin が 161 件すべてを対象外にしてから代理完了でき、お客様の確認が 0 件のまま運用へ入る。ユーザーの決定は「お客様の最終承認が対象外を含めて承認する」なので、これと矛盾する。次のどちらかを設計に書いてから実装する: (a) `proxyComplete` は `naCount>0` のとき拒否する（`precondition('na-proxy')`）、(b) 許すが、approve 記録に `proxy:true` と `naIds` が残ること・履歴と CSV に「代理・対象外 N 件」が出ることをテストで固定する。lead の推奨は (b)（admin は全権の運用。証跡で足りる）。ただしどちらにしてもテストは要る |
| C2 | MED | **`na.at` は ISO 文字列で保存する**（Timestamp にしない）。`canon` は `at` というキーに ISO 文字列以外が来ると throw する（`registry.ts:24,28`）。Timestamp で保存すると完了の hash が作れず、お客様は完了を押せない。§2.1 の型に「ISO 文字列」と書き、単体テストに入れる |
| C3 | MED | **161 件の文言を登録簿から分ける。** `CHECKLISTS` が `CHECKLIST_V1.map(i=>i.id)` を持つと、`registry.ts` を import するだけで約 70KB の文言が付いてくる。`registry.ts` は `LiveProjectDetailPage.tsx:28` も import している（品質画面ではない）。生成器が `itemIds` の配列と hash を `registry.ts`（または文言を持たない小さいファイル）に書き、文言は `checklistV1.ts` に置いて、文言を import するのは `qualityV1.ts` だけにする。§3「demo の初期表示には載らない」の確認に、案件詳細の chunk も入れる |
| C4 | MED | **テストの追加**（§4.2 に足す）: ① 代理完了と対象外（C1 の (a) または (b)）② `na.at` が ISO（C2）③ 担当でない開発者・archived の案件は `setQualityNa` を拒否 ④ `itemIds` に同じ ID が重なったときの扱い（重複を除いてから数える。`changed` が過大にならない）⑤ 画面の `completeHashOf` とサーバーの hash が、対象外を含む同じ入力で一致する（共通関数にしても、呼び出し側の入力の作り方がずれうる） |
| C5 | MED | **依頼後（requested）に対象外を変えたときの見え方。** 設計は requested 中も付け外しを許す。お客様の完了は editSeq と hash で守られるので安全上の穴は無いが、お客様の画面で「確認中に対象外が変わった」ことが分からないと、`conflict` だけが返って原因が分からない。conflict で再読み込みしたときに対象外の項目が分かる表示（札と理由）を U-F の受け入れ条件に入れる。通知までは要らない |
| C6 | LOW | `setQualityNa` の `itemIds` 上限 200 と、`MAX_OPS`/`CHECK_OPS_MAX` の 200 は同じ定数にする（2 か所の数字をそろえ続けない） |
| C7 | LOW | `ReasonDialog` は並行ブランチ `fix/stages58-live-ui-gates` が触る `LiveBuildPanel.tsx` の中にある。U-F をマージする前に、相手のブランチで `ReasonDialog` の引数が変わっていないかを確認する（今は 37ca3a2 との差分が無く、確認できていない [UNKNOWN]） |
| C8 | LOW | `src/types/index.ts` と `src/live/model.ts` も並行ブランチが触る可能性がある。上と同じく、マージ前に差分を確認する |
| C9 | LOW | 生成器の `--check` を `ai-verify`（またはテスト）で毎回回す。単体テストの「定数 hash が再計算と一致」で代えるなら、その旨を §1.1 に書く |

## 問題なしとしたもの

- 別の callable にする判断（§2.2 末尾）: 認可が入口で分かれ、check の既存テストを変えずに済む。妥当
- 対象外 0 件で今の hash と完全一致（§2.4）: 既存データが無いので互換は必須ではないが、テストで固定するのは良い
- 承認記録は追記のみ（ST-15）・理由の本文を記録へ写さない（§2.5）: `quality/current` が完了後に変わらず、hash で結び付くので足りる
- Rollback（§4.3）: 旧コードは対象外を未完了と数えるだけで、壊れ方が限られ、回避策がある。v1 を消さない注意も正しい
- 大きさ（§2.7）: 最悪 約 148KB で 1 MiB に十分な余裕
- demo（110 問）を変えない: View の props の既定値を demo の表にする方式で、`src/data/quality.ts`・store・reducer を書く範囲から外している
- 公開後の項目（Q2）・CSV に理由を入れない（Q3）・印を残す（Q4）: SAFE ASSUMPTION として妥当

## 残る確認

- Q1（固定 36 件の合格基準が「標準仕様確認中」）: **NEED CONFIRMATION のまま**。v1 の登録（hash を固定するコミット）とデプロイの前にユーザーへ確認する。文言を直すと hash が変わるので、確認の前に本番へ出さない
- Q5: TASK の STATE の「必96」は lead が「個別96」に直す
