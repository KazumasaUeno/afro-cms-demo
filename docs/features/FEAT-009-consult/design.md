---
doc_id: DOC-DSN-FEAT009
doc_type: detailed-design
title: 相談チャット 詳細設計書
features: [FEAT-009]
version: 0.1.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT009, DOC-DB-SYSTEM, DOC-PERM-SYSTEM]
code: [src/live/consult.ts, src/live/pages/LiveConsultPage.tsx, src/live/repositories.tsx, src/features/chat/**]
tests: [tests/rules/consult.test.mjs, tests/rules/adminRights.test.mjs, tests/unit/liveConsult.test.mjs, tests/unit/chatScroll.test.mjs, tests/unit/liveNav.test.mjs]
prs: []
superseded_by: null
---
# 相談チャット 詳細設計書（FEAT-009）

## 1. 概要
| 項目 | 値 |
|---|---|
| 目的 | 会話の正は messages。案件文書の consult は最後の 1 件の写しで、一覧・未対応・印は追加の読み取りなしで出す |
| 対象要件 | FR-009-01〜10 ／ AC-FEAT009-01〜09（[requirements.md](requirements.md)） |
| 範囲 | 含む: 3 画面・送信・未対応の導出 ／ 含まない: 通知・添付 |

## 2. 処理フロー（送信）
```mermaid
sequenceDiagram
  actor U as 利用者
  participant W as 相談画面
  participant D as Firestore
  U->>W: 本文を送る
  W->>W: cleanConsultText・validateConsultText
  W->>D: トランザクション: projects/{pid} を読む
  W->>D: messages/{seq 6桁} 作成 ＋ projects/{pid}.consult 更新
  D-->>W: 成功（Rules が両方の一致を検査）
  W-->>U: 入力欄を空に
```
| ID | 手順 | 根拠 |
|---|---|---|
| DSN-FEAT009-01 | seq ＝ consult.count＋1、文書 ID は 6 桁ゼロ埋め（000001〜005000） | [FACT:code src/live/consult.ts:17] |
| DSN-FEAT009-02 | consult の更新では updatedAt を変えない（一覧の並びを相談で動かさない） | [FACT:code src/live/repositories.tsx:248] |
| DSN-FEAT009-03 | 同時に送ると片方が競合でやり直し、次の番号になる | [FACT:code src/live/repositories.tsx:235] |
| DSN-FEAT009-04 | 画面の二重送信は ref で止める | [FACT:code src/live/pages/LiveConsultPage.tsx:170] |
| DSN-FEAT009-05 | 会話の購読は `orderBy seq limitToLast(max)`。読み足す間は前の会話を出し続ける | [FACT:code src/live/repositories.tsx:212] |

## 3. 画面とルート
| 役割 | ルート | 形 |
|---|---|---|
| お客様 | `/portal/chat` | 会話 1 本 |
| 開発者 | `/dev/chat` | 一覧 → 会話（選んだ案件は `?p=`） |
| 管理者 | `/chat` | 同上（全案件） |
見た目は demo の部品（src/features/chat/ChatParts.tsx）を使う [FACT:code src/live/pages/LiveConsultPage.tsx:7]。

## 4. API 仕様
callable なし（Firestore への直接の読み書き。権限は Rules の consultOk・msgCreateOk） [FACT:code firestore.rules:435] [FACT:code firestore.rules:450]。

## 5. 入力検証
| 項目 | 制約 | 画面 | サーバー（Rules） |
|---|---|---|---|
| 本文 | trim 後 1〜1000 字 | validateConsultText | reMaxChat |
| 制御文字 | 向きの制御・C0（改行以外）・DEL を含まない | cleanConsultText で除く | reChatControl で拒否 |
| 間隔 | 2 秒超 | consultBlock（表示時は間隔を見ない） | consultOk |
| 件数 | 5,000 件以下 | consultBlock | consultOk |

## 6. 例外処理
| ID | 状況 | 動き |
|---|---|---|
| DSN-FEAT009-30 | permission-denied | 「少し時間をおいて」に置き換え、ログに残す [FACT:code src/live/repositories.tsx:254] |
| DSN-FEAT009-31 | 通信が切れて結果が分からないまま再送 | 二重になりうる（設計で許容） [FACT:code src/live/repositories.tsx:235] [INFERENCE] |

## 7. DB アクセス
定義は `docs/system/database.md` の projects（consult）・projects/{pid}/messages。
| ID | 操作 | テーブル | 条件・並び順 | Index | トランザクション |
|---|---|---|---|---|---|
| DSN-FEAT009-40 | 読む（購読） | messages | `orderBy seq limitToLast(50×n)` | 単一フィールド | — |
| DSN-FEAT009-41 | 作る | messages | ID ＝ seq 6 桁 | — | あり |
| DSN-FEAT009-42 | 更新 | projects | consult だけ | — | あり（同上） |

- 削除: なし（Rules で全員禁止） [FACT:code firestore.rules:559]。保存期間は [OPEN Q-253]

## 8. 非機能
| 観点 | 内容 | 根拠 |
|---|---|---|
| 読み取り数 | 一覧・未対応・印は案件一覧の consult から（追加 0） | [FACT:code src/live/liveNav.ts:80] |
| セキュリティ | 本文のプレビューを一覧に出さない（写しと本文の一致を Rules で検査できないため） | [FACT:code src/live/consult.ts:57] |
| 個人情報 | 入力欄に「パスワード・カード番号などは送らない」の注意 | [FACT:code src/live/pages/LiveConsultPage.tsx:22] |

## 9. live と demo の違い
demo は担当ディレクターだけが返信し、保存は 200 件で古い分を捨てる。live は担当の開発者全員と管理者が返信でき、5,000 件まで捨てない [FACT:code src/data/chatLimits.ts:6] [FACT:code src/live/pages/LiveConsultPage.tsx:27]。

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-253 [OPEN Q-253] | IMPORTANT | 保存期間（requirements.md 参照） | 推奨 A | [FACT:code firestore.rules:559] |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
