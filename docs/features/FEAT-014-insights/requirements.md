---
doc_id: DOC-REQ-FEAT014
doc_type: requirements-spec
title: 改善・AI 診断（段階8）要件定義書
features: [FEAT-014]
version: 0.1.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT013, DOC-REQ-FEAT010, DOC-REQ-FEAT003]
code: [src/features/insights/**, src/data/insights.ts, src/data/reportSend.ts, src/data/projectContent.ts, src/features/portal/PortalReportsPage.tsx, src/store/reducer.ts]
tests: []
prs: []
superseded_by: null
---
# 改善・AI 診断（段階8）要件定義書（FEAT-014）

> **本書は demo 版の画面から読み取った要件。live 版は未実装／開発中。live 実装のマージ後に改訂する。**
> **demo の AI サイト診断は「AI シミュレーション」で、実際の AI もサイトの検査も使わない。** 診断の結果は案件ごとに決めたひな形を返す [FACT:code src/features/insights/DiagnosisDialog.tsx:16] [FACT:code src/data/projectContent.ts:296]。アクセス数などの数値もすべてデモデータ（実測値ではない） [FACT:code src/data/insights.ts:4] [FACT:code src/features/insights/InsightsPage.tsx:195]。レポートの自動送信も記録だけで、メールは送らない [FACT:code src/data/reportSend.ts:6]。
> ここに書く「仕様」は**いまの demo のコードの動き**であり、正式な仕様かどうかは未承認 [INFERENCE]。AI 診断の設計案は `docs/design/AI_REQUIREMENTS.md`（未承認。`docs/TODO.md` の記載）を参照し、本書には写さない。

| 項目 | 値 |
|---|---|
| リスク | HIGH（AI の利用・外部の計測データ・お客様へのメール送信） [INFERENCE] |
| 関連 | FEAT-013 CMS 運用（運用の段階）、FEAT-010 お客様ポータル（レポート）、FEAT-003 案件（追加開発の案件を起こす） |
| demo の画面 | 管理者 `/insights`、開発者 `/dev/insights`、お客様 `/portal/reports` [FACT:code src/App.tsx:134] [FACT:code src/App.tsx:104] [FACT:code src/App.tsx:125] |

## 1. 目的
公開後のサイトのアクセスと問い合わせの推移を見ながら、4 か月ごとの AI サイト診断で次の改善を決め、お客様に改善レポートを届ける。採用した改善提案は追加開発の案件として起こす [INFERENCE]（画面の説明文 [FACT:code src/features/insights/InsightsPage.tsx:189]）。

## 2. 利用者（Actors）
| 利用者 | demo でできること | 根拠 |
|---|---|---|
| 開発者（担当案件） | 運用の段階で第 1 回診断を実行／改善の段階で診断を実行／自動送信のオン・オフとテスト送信／改善提案から追加開発の案件を起こす | [FACT:code src/features/insights/InsightsPage.tsx:94] [FACT:code src/features/insights/InsightsPage.tsx:100] [FACT:code src/features/insights/ReportSendPanel.tsx:32] |
| 管理者 | 改善の段階の案件でインサイトを見る・診断を実行する（実行ボタンは開発者と同じく出る）。自動送信の設定と追加開発は見るだけ | [FACT:code src/features/insights/InsightsPage.tsx:190] [FACT:code src/features/insights/ReportSendPanel.tsx:95] |
| お客様 | レポートの画面で、サイトの状況と診断の結果（改善レポート）を見る | [FACT:code src/features/portal/PortalReportsPage.tsx:57] [FACT:code src/features/portal/PortalReportsPage.tsx:118] |

## 3. ユーザーストーリー
- US-014-1: 開発者として、公開後（運用の段階）に第 1 回の AI サイト診断を実行し、改善の段階へ進めたい。
- US-014-2: 開発者・管理者として、アクセス・問い合わせの推移と診断の結果から、次の改善を決めたい。
- US-014-3: お客様として、診断のたびに改善レポートを受け取り、ポータルで見たい。
- US-014-4: 開発者として、改善提案から採用したものを、追加開発の案件として始めたい。

## 4. 機能要件
| ID | 要件 | 根拠 |
|---|---|---|
| FR-014-01 | 診断は 8 カテゴリ・資料上 60 問。結果はカテゴリごとの点数、総合点、優先度（高・中・低）つきの改善提案 | [FACT:code src/data/insights.ts:37] [FACT:code src/data/insights.ts:48] [FACT:code src/data/insights.ts:62] |
| FR-014-02 | 【AI シミュレーション】診断を実行すると演出（進捗）の後、案件ごとのひな形の結果を「第 N 回」として追加する。N は診断の件数＋1 | [FACT:code src/features/insights/DiagnosisDialog.tsx:115] [FACT:code src/store/reducer.ts:680] |
| FR-014-03 | 運用の段階の案件で最初の診断をすると、改善の段階（進捗 100%）へ進める | [FACT:code src/store/reducer.ts:686] [FACT:code src/store/reducer.ts:687] |
| FR-014-04 | 診断のサイクルは 4 か月ごと（リニューアル・4・8・12 か月後）。次回の予定日を目安として出す | [FACT:code src/features/insights/InsightsPage.tsx:169] [FACT:code src/data/reportSend.ts:30] |
| FR-014-05 | インサイトには月ごとのアクセス数・問い合わせ数・CVR、流入元、ページ別の成績を出す（すべてデモデータ） | [FACT:code src/data/insights.ts:4] [FACT:code src/data/insights.ts:21] [FACT:code src/data/insights.ts:29] |
| FR-014-06 | 改善レポートの自動送信: 案件ごとのオン・オフ（設定の無い案件はオン）。オンなら診断のたびに送信の記録を残す。テスト送信も記録だけ。履歴は最大 50 件 | [FACT:code src/data/reportSend.ts:11] [FACT:code src/store/reducer.ts:683] [FACT:code src/store/reducer.ts:706] [FACT:code src/data/reportSend.ts:15] |
| FR-014-07 | 送信の宛先は、その案件のお客様アカウント（無効を除く）。アカウントが無ければ担当者名だけ（メールアドレスなし） | [FACT:code src/data/reportSend.ts:21] [FACT:code src/data/reportSend.ts:24] |
| FR-014-08 | 自動送信の設定とテスト送信は開発者だけ | [FACT:code src/store/reducer.ts:698] [FACT:code src/store/reducer.ts:707] |
| FR-014-09 | 追加開発: 改善の段階の案件で、最新の診断の改善提案から 1 件以上を選び、元の案件とつながった新しい案件（ヒアリングの段階・0%）を作る。ヒアリングの回答と担当開発者を引き継ぎ、ほかのデータは空から | [FACT:code src/store/reducer.ts:312] [FACT:code src/store/reducer.ts:316] [FACT:code src/store/reducer.ts:322] [FACT:code src/store/reducer.ts:329] |
| FR-014-10 | 選んだ提案が最新の診断に無いもの・重複を含むときは作らない | [FACT:code src/store/reducer.ts:316] |
| FR-014-11 | 画面にデモデータである旨と「デモ」の印を出す | [FACT:code src/features/insights/InsightsPage.tsx:195] [FACT:code src/features/insights/ReportSendPanel.tsx:29] |

## 5. 業務ルール
| # | ルール | 根拠 |
|---|---|---|
| BR-014-1 | 改善の段階へ進むきっかけは、運用の段階での最初の診断 | [FACT:code src/store/reducer.ts:686] |
| BR-014-2 | 追加開発は改善の段階の案件だけ。元の案件は変えない | [FACT:code src/store/reducer.ts:312] [FACT:code src/store/reducer.ts:54] |
| BR-014-3 | `addDiagnosis` は reducer で操作者を確かめない（管理者画面からも実行できる）。誰が実行してよいかは未確認 | [FACT:code src/store/reducer.ts:679] [FACT:code src/features/insights/InsightsPage.tsx:190] [OPEN Q-433] |
| BR-014-4 | 送信の宛先は送った時点のものを記録に残す | [FACT:code src/store/reducer.ts:244] [FACT:code src/store/reducer.ts:249] |

## 6. 例外・エラー
| # | 条件 | demo の挙動 | 根拠 |
|---|---|---|---|
| EX-014-1 | 改善の段階でない・数値の無い案件でインサイトを開いた | 段階に応じた案内を出す（運用の段階なら第 1 回診断の入口） | [FACT:code src/features/insights/InsightsPage.tsx:124] [FACT:code src/features/insights/InsightsPage.tsx:131] |
| EX-014-2 | 診断がまだ無い案件でレポートを開いた | 「まだ診断がありません」 | [FACT:code src/features/insights/DiagnosisDialog.tsx:123] |
| EX-014-3 | お客様のレポート画面から問い合わせを送ろうとした | 「デモのため、お問い合わせは送信されません」 | [FACT:code src/features/portal/PortalReportsPage.tsx:111] |
| EX-014-4 | 実際の AI・計測サービスが止まった・失敗した | demo では起きない（外部を呼ばない）。live の扱いは未定 | [INFERENCE] [OPEN Q-431] |

## 7. 権限
権限表の正は `docs/system/permissions.md`（DOC-PERM-SYSTEM）。demo の出し分けはセキュリティの境界ではない（demo は実際の認証をしない [FACT:code src/App.tsx:56]）。2 節の表が demo の現状。

## 8. 受入基準（demo の動きから作成。正式な基準かは未承認 [INFERENCE]）
| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT014-01 | 運用の段階の案件で、開発者画面に「第 1 回 AIサイト診断を実行」が出て、実行すると改善の段階になる | 正常 |
| AC-FEAT014-02 | 診断を実行するたびに回数が 1 つ増え、結果に 8 カテゴリの点数と改善提案が出る | 正常 |
| AC-FEAT014-03 | 自動送信がオンのとき、診断の後に送信の記録が 1 件増える。オフなら増えない | 正常 |
| AC-FEAT014-04 | 管理者画面・お客様の画面には自動送信のスイッチとテスト送信が出ない | 異常 |
| AC-FEAT014-05 | 改善提案を 1 件以上選ぶと、元の案件とつながったヒアリングの段階の案件ができ、ヒアリングの回答が引き継がれる | 正常 |
| AC-FEAT014-06 | 画面にデモデータである旨が出る | 正常 |

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-430 | BLOCKER（live のインサイト） | アクセス数・問い合わせ数の実データをどこから取るか（解析サービスとの連携）。新しい外部サービス・費用が絡む | 選択肢は live の設計で提示。ユーザー判断 | [FACT:code src/data/insights.ts:4] |
| Q-431 | BLOCKER（live の AI 診断） | 実際の AI 診断の方式（60 問の原本、使う AI、表示速度の実測の要否、費用、失敗時の扱い）。表示速度の実測は v1 見送りの記録あり（`docs/TODO.md`） | `docs/design/AI_REQUIREMENTS.md` の案をユーザーが承認するか判断 | [FACT:code src/features/insights/DiagnosisDialog.tsx:16] [FACT:code src/data/insights.ts:37] |
| Q-432 | IMPORTANT | 改善レポートの実際のメール送信をするか。する場合の宛先・送信元・停止方法。設定の無い案件の初期値をオンにするか | A: 初期値オフ・開発者がオンにする（推奨。意図しない送信を防ぐ）／B: demo と同じ初期値オン | [FACT:code src/data/reportSend.ts:11] |
| Q-433 | NON-BLOCKING | 診断の実行を管理者にも許すか（demo は管理者画面にも実行ボタンがある） | A: 開発者と管理者（現状）／B: 開発者だけ | [FACT:code src/features/insights/InsightsPage.tsx:190] |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（demo の現状調査） | 正式資料化 | | |
