---
doc_id: DOC-REQ-FEAT016
doc_type: requirements-spec
title: 設定 要件定義書
features: [FEAT-016]
version: 0.1.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT001]
code: [src/features/settings/SettingsPage.tsx, src/components/layout/ResetDemoDialog.tsx, src/store/DemoStore.tsx, src/store/seed.ts]
tests: []
prs: []
superseded_by: null
---
# 設定 要件定義書（FEAT-016）

> **本書は demo 版の画面から読み取った要件。live 版は未実装／開発中。live 実装のマージ後に改訂する。**
> **FEAT-016 は live の計画が無い**（`docs/FEATURES.md` の段階は「Demo・live なし」）。この画面は demo 環境の表示と動作の設定で、変更はそのブラウザにだけ保存する [FACT:code src/features/settings/SettingsPage.tsx:59]。live 側には設定の型を満たすための固定値だけがある [FACT:code src/live/projectView.ts:41]。
> ここに書く「仕様」は**いまの demo のコードの動き**であり、正式な仕様かどうかは未承認 [INFERENCE]。

| 項目 | 値 |
|---|---|
| リスク | LOW（demo の表示設定と、ブラウザ内のデモデータの初期化だけ） [INFERENCE] |
| demo の画面 | 管理者 `/settings`（メニューは管理者画面だけ） [FACT:code src/App.tsx:142] [FACT:code src/components/layout/nav.ts:129] |

## 1. 目的
商談で demo を見せる人が、会社名・配色・動きの量を調整し、商談の前後にデモデータを最初の状態に戻せるようにする [INFERENCE]（[FACT:code src/features/settings/SettingsPage.tsx:126]）。

## 2. 利用者（Actors）
| 利用者 | demo でできること | 根拠 |
|---|---|---|
| 管理者（営業・説明する人） | 会社名・配色・動きを減らす・デモの初期化 | [FACT:code src/components/layout/nav.ts:129] |
| 開発者・お客様 | メニューに設定は無い（`settings` を持つのは管理者のエリアだけ） | [FACT:code src/components/layout/nav.ts:129] |

## 3. ユーザーストーリー
- US-016-1: 説明する人として、提案書やレポートの発行元に出す会社名を変えたい。
- US-016-2: 説明する人として、ライト／ダークや動きの量を見る人に合わせたい。
- US-016-3: 説明する人として、商談の前後にすべての操作を最初の状態に戻したい。

## 4. 機能要件
| ID | 要件 | 根拠 |
|---|---|---|
| FR-016-01 | 会社名: 必須・40 文字以内・「<」「>」は使えない。変更があるときだけ保存でき、前後の空白は除く | [FACT:code src/features/settings/SettingsPage.tsx:12] [FACT:code src/features/settings/SettingsPage.tsx:14] [FACT:code src/features/settings/SettingsPage.tsx:52] |
| FR-016-02 | 配色: ライト／ダーク／システム（端末の設定に従う）。デモの初期化では戻らない | [FACT:code src/features/settings/SettingsPage.tsx:81] |
| FR-016-03 | 動きを減らす: システム／オン／オフ | [FACT:code src/features/settings/SettingsPage.tsx:102] [FACT:code src/features/settings/SettingsPage.tsx:105] |
| FR-016-04 | 保存場所の説明: 入力・承認・編集の結果はこのブラウザの localStorage に保存し、サーバーには送らない | [FACT:code src/features/settings/SettingsPage.tsx:121] |
| FR-016-05 | デモの初期化: 確認のダイアログの後、保存したデモデータを消して初期データに戻す。ログイン状態は残す | [FACT:code src/components/layout/ResetDemoDialog.tsx:24] [FACT:code src/store/DemoStore.tsx:289] [FACT:code src/store/reducer.ts:270] |
| FR-016-06 | 初期値: 会社名は既定の社名、動きを減らすは「システム」 | [FACT:code src/store/seed.ts:53] |

## 5. 業務ルール
| # | ルール | 根拠 |
|---|---|---|
| BR-016-1 | 設定と初期化の対象は、そのブラウザに保存したデモデータだけ（ほかの端末・サーバーには影響しない） | [FACT:code src/components/layout/ResetDemoDialog.tsx:26] |

## 6. 例外・エラー
| # | 条件 | demo の挙動 | 根拠 |
|---|---|---|---|
| EX-016-1 | 会社名が空・41 文字以上・「<」「>」を含む | 理由を出し保存しない | [FACT:code src/features/settings/SettingsPage.tsx:14] [FACT:code src/features/settings/SettingsPage.tsx:51] |
| EX-016-2 | localStorage に書けない（プライベートモード・容量超過） | 共通の保存失敗の状態を持ち、次に保存できたら解除する | [FACT:code src/store/DemoStore.tsx:33] [FACT:code src/store/DemoStore.tsx:294] |

## 7. 権限
メニューは管理者だけ。ただし `/settings` のルートは 3 つのエリアの共通の枠の中にあり、ルート自体では役割を確かめていない [FACT:code src/App.tsx:142] [INFERENCE]。demo は実際の認証をしない [FACT:code src/App.tsx:56]ので、境界としての意味は無い。

## 8. 受入基準（demo の動きから作成。正式な基準かは未承認 [INFERENCE]）
| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT016-01 | 会社名を変えて保存すると、保存の通知が出て、再読み込み後も残る | 正常 |
| AC-FEAT016-02 | 空・41 文字・「<」を含む会社名は保存できない | 異常 |
| AC-FEAT016-03 | デモの初期化を確認して実行すると、品質チェック・CMS のページ・診断履歴などが最初の状態に戻り、ログインは残る | 正常 |
| AC-FEAT016-04 | 初期化しても配色の設定は変わらない | 正常 |

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-445 | NON-BLOCKING | live に「設定」画面（会社名＝提案書・レポートの発行元など）が必要か。live は固定値で持っている | A: 当面は不要（推奨。発行元が 1 社のため）／B: 管理者用の設定画面を作る | [FACT:code src/live/projectView.ts:41] |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（demo の現状調査） | 正式資料化 | | |
