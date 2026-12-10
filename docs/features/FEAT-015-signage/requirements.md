---
doc_id: DOC-REQ-FEAT015
doc_type: requirements-spec
title: サイネージ 要件定義書
features: [FEAT-015]
version: 0.1.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT010, DOC-REQ-FEAT013]
code: [src/features/portal/PortalSignagePage.tsx, src/features/portal/signage/**, src/data/signage.ts, src/store/reducer.ts]
tests: []
prs: []
superseded_by: null
---
# サイネージ 要件定義書（FEAT-015）

> **本書は demo 版の画面から読み取った要件。live 版は未実装／開発中。live 実装のマージ後に改訂する。**
> **FEAT-015 は live の計画が無い**（`docs/FEATURES.md` の段階は「Demo・live なし」）。さらに demo でも **2026-11-18 から一時停止中**で、メニューから外し、URL を直接開いてもホームへ転送する [FACT:code src/components/layout/nav.ts:120] [FACT:code src/App.tsx:127]。画面のコードは残っている。
> demo は実際の端末と接続しない。配信・端末のオンライン状態はシミュレーション [FACT:code src/data/signage.ts:8]。ここに書く「仕様」は**いまの demo のコードの動き**であり、正式な仕様かどうかは未承認 [INFERENCE]。

| 項目 | 値 |
|---|---|
| リスク | LOW（停止中・live なし） [INFERENCE] |
| 関連 | FEAT-010 お客様ポータル |
| demo の画面 | お客様 `/portal/signage`（停止中は `/portal` へ転送） [FACT:code src/App.tsx:127] |

## 1. 目的
お客様（店舗）が、店頭の画面に流すコンテンツ（おすすめ・メニュー・お知らせ）を自分で作り、店舗の端末へ配信できるようにする [INFERENCE]（[FACT:code src/data/signage.ts:6]）。

## 2. 利用者（Actors）
| 利用者 | demo でできること | 根拠 |
|---|---|---|
| お客様 | スライドの作成・編集・削除、端末ごとの再生内容の設定、配信、再生のプレビュー | [FACT:code src/features/portal/PortalSignagePage.tsx:241] [FACT:code src/features/portal/PortalSignagePage.tsx:250] [FACT:code src/features/portal/PortalSignagePage.tsx:365] [FACT:code src/features/portal/PortalSignagePage.tsx:391] |
| 管理者・開発者 | 該当画面なし（ルートは `/portal/signage` だけ） | [FACT:code src/App.tsx:127] |

## 3. ユーザーストーリー
- US-015-1: お客様として、季節のおすすめやメニューのスライドを作りたい。
- US-015-2: お客様として、店舗の画面ごとに流すスライドと順番を決め、配信したい。
- US-015-3: お客様として、期間限定のスライドを期間中だけ流したい。

## 4. 機能要件
| ID | 要件 | 根拠 |
|---|---|---|
| FR-015-01 | スライドの種類は 3 つ（おすすめ・メニュー・お知らせ）。差し色は 4 色から選ぶ | [FACT:code src/data/signage.ts:11] [FACT:code src/data/signage.ts:20] |
| FR-015-02 | 入力の制限: タイトル必須・40 文字、本文 120 文字、メニューは品目 1〜6 個（品名 20 文字・価格 0〜99,999 の整数）、表示秒数 5〜30 秒、期間は正しい日付で終了日 ≧ 開始日 | [FACT:code src/data/signage.ts:40] [FACT:code src/data/signage.ts:91] [FACT:code src/data/signage.ts:111] |
| FR-015-03 | 何も変えずに保存したときは更新日時を進めない（配信済みの端末を「未配信の変更あり」にしない） | [FACT:code src/store/reducer.ts:913] |
| FR-015-04 | 端末ごとの再生内容は最大 12 件。存在しないスライド・重複は落とす | [FACT:code src/data/signage.ts:43] [FACT:code src/store/reducer.ts:935] |
| FR-015-05 | 配信すると、そのときのスライドを写して端末に持たせる。配信後の編集・削除は、次の配信まで端末に届かない | [FACT:code src/store/reducer.ts:945] [FACT:code src/store/reducer.ts:950] |
| FR-015-06 | 編集中の内容と配信済みの内容が違う端末に「未配信の変更があります」を出す | [FACT:code src/data/signage.ts:139] [FACT:code src/features/portal/PortalSignagePage.tsx:107] |
| FR-015-07 | 再生は配信済みのスライドのうち、今日が期間内のものだけ | [FACT:code src/data/signage.ts:67] [FACT:code src/features/portal/signage/PlayerDialog.tsx:33] |
| FR-015-08 | スライドを削除すると、各端末の編集中の再生順から外す。配信済みの写しは残る | [FACT:code src/store/reducer.ts:923] [FACT:code src/store/reducer.ts:924] |
| FR-015-09 | オフラインの端末へ配信すると「オンラインになったら反映」と記録する（シミュレーション） | [FACT:code src/store/reducer.ts:956] |

## 5. 業務ルール
| # | ルール | 根拠 |
|---|---|---|
| BR-015-1 | サイネージは一時停止中（メニュー非表示・URL 転送）。戻すときは nav とアシスタントの候補の両方を戻す | [FACT:code src/components/layout/nav.ts:120] |
| BR-015-2 | 不正な値は画面でも reducer でも保存しない | [FACT:code src/store/reducer.ts:907] |

## 6. 例外・エラー
| # | 条件 | demo の挙動 | 根拠 |
|---|---|---|---|
| EX-015-1 | 停止中に URL を直接開いた | ポータルのホームへ転送 | [FACT:code src/App.tsx:127] |
| EX-015-2 | 入力の誤り | 項目ごとに理由を出し、保存しない | [FACT:code src/data/signage.ts:91] |
| EX-015-3 | 端末がオフライン | 配信の記録だけ残し、画面は「停止中」と最終接続を出す | [FACT:code src/store/reducer.ts:956] [FACT:code src/features/portal/PortalSignagePage.tsx:97] |

## 7. 権限
お客様の画面だけ。demo の出し分けはセキュリティの境界ではない（demo は実際の認証をしない [FACT:code src/App.tsx:56]）。

## 8. 受入基準（demo の動きから作成。正式な基準かは未承認 [INFERENCE]。停止を解いた場合に使う）
| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT015-01 | 停止中は、メニューに出ず、`/portal/signage` を開くと `/portal` へ移る | 正常 |
| AC-FEAT015-02 | 品目 7 個のメニュー・終了日が開始日より前のスライドは保存できない | 異常 |
| AC-FEAT015-03 | 配信後にスライドを編集すると「未配信の変更」が出て、配信し直すまで再生内容は変わらない | 正常 |
| AC-FEAT015-04 | 期間外のスライドは再生されない | 正常 |

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-440 | IMPORTANT | サイネージを製品として続けるか（2026-11-18 から停止中・live 計画なし）。販売資料に載せるか | A: 当面は販売対象から外し、コードは残す（推奨。停止中の現状どおり）／B: 再開して live を計画する／C: コードも削除 | [FACT:code src/components/layout/nav.ts:120] |
| Q-441 | NON-BLOCKING | 再開する場合、実際の店頭端末とどう接続するか（端末の種類・配信の方式）。新しい外部サービス・機器の費用が絡む | 再開を決めた後に提示 | [FACT:code src/data/signage.ts:8] |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（demo の現状調査） | 正式資料化 | | |
