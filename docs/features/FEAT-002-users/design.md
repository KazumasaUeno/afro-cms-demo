---
doc_id: DOC-DSN-FEAT002
doc_type: detailed-design
title: ユーザー・権限管理 詳細設計書
features: [FEAT-002]
version: 0.1.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT002, DOC-DB-SYSTEM, DOC-API-SYSTEM, DOC-PERM-SYSTEM]
code: [src/live/pages/LiveUsersPage.tsx, src/live/invite.ts, src/live/repositories.tsx, functions/src/index.ts]
tests: [tests/rules/accounts.test.mjs, tests/functions/provision.test.mjs]
prs: []
superseded_by: null
---
# ユーザー・権限管理 詳細設計書（FEAT-002）

## 1. 概要
| 項目 | 値 |
|---|---|
| 目的 | 招待（invites）→ サーバーでアカウント作成 → 本人がパスワードを決めて受け取る（accounts）、の流れと、有効／無効・担当の管理 |
| 対象要件 | FR-002-01〜10 ／ AC-FEAT002-01〜11（[requirements.md](requirements.md)） |
| 範囲 | 含む: `/users` 画面・招待・送り直し・取り消し・無効化・担当変更 ／ 含まない: 受け取りとログイン（FEAT-001） |
| 背景資料 | `docs/design/INVITE_EXISTING_ACCOUNT.md`（案 B。provisionedUid） |

## 2. 処理フロー（招待）
```mermaid
sequenceDiagram
  actor M as 管理者
  participant W as /users
  participant D as Firestore
  participant F as provisionInvitee
  participant A as Firebase Auth
  M->>W: 招待（名前・メール・…）
  W->>D: invites/{email} 作成（status invited）
  W->>F: callable { email }
  F->>D: provisionedUid を決めて書く（トランザクション）
  F->>A: createUser(uid, email, 未確認)
  F-->>W: created / resent
  W->>A: sendPasswordResetEmail（戻り先 /login）
```
| ID | 手順 | 根拠 |
|---|---|---|
| DSN-FEAT002-01 | 画面は invites を作ってから callable を呼ぶ | [FACT:code src/live/pages/LiveUsersPage.tsx:108] |
| DSN-FEAT002-02 | 関数は有効な管理者か確かめる（Rules の isAdmin と同じ条件） | [FACT:code functions/src/index.ts:99] |
| DSN-FEAT002-03 | uid は関数が決め、招待に provisionedUid として書く。既にあれば使い回す | [FACT:code functions/src/index.ts:148] |
| DSN-FEAT002-04 | 作成の間に取り消されたら、作ったアカウントを消して failed-precondition | [FACT:code functions/src/index.ts:190] |
| DSN-FEAT002-05 | メールは callable の成功後にクライアントが送る | [FACT:code src/live/invite.ts:54] |

## 3. API 仕様
詳細は `docs/system/api.md`（DOC-API-SYSTEM）。
| ID | method | path | 認証 | リクエスト | レスポンス | エラー |
|---|---|---|---|---|---|---|
| DSN-FEAT002-10 | callable | `provisionInvitee` | 要（有効な admin） | `{ email }` | `'created' \| 'resent'` | unauthenticated ／ permission-denied ／ failed-precondition（招待なし）／ already-exists ／ invalid-argument ／ aborted ／ internal |
| DSN-FEAT002-11 | trigger | `onInviteRevoked`（invites 更新） | — | invited → revoked | Auth アカウント削除 | 一時的な失敗は再試行 [FACT:code functions/src/index.ts:216] |

- 画面側の待ち時間は 60 秒（関数の 30 秒より長い） [FACT:code src/live/invite.ts:23]
- 冪等: 同時に 2 回呼んでも同じ uid（片方 created・片方 resent） [FACT:code functions/src/index.ts:148]

## 4. 入出力・入力検証
| 項目 | 制約 | 検証する場所 |
|---|---|---|
| メール（文書 ID） | 小文字・254 字以内・形式 | Rules [FACT:code firestore.rules:166]・関数・画面 |
| 名前 | 1〜40 字 | Rules |
| 会社名（お客様・協力会社） | 1〜80 字 | Rules |
| 担当案件（お客様） | 存在する案件 | Rules（exists） |
| 役割名（devRole） | 任意・1〜40 字 | Rules |

## 5. 例外処理
| ID | 状況 | 動き | 表示 |
|---|---|---|---|
| DSN-FEAT002-30 | callable のエラー | `provisionErrorKind` で 6 種に分ける | 種類ごとの文 [FACT:code src/live/invite.ts:61] |
| DSN-FEAT002-31 | 招待の保存後に失敗 | 招待は残る。一覧から送り直せる | [FACT:code src/live/pages/LiveUsersPage.tsx:30] |
| DSN-FEAT002-32 | 招待中の人の編集 | 例外（取り消して招待し直す） | [FACT:code src/live/repositories.tsx:1502] |

## 6. DB アクセス
定義は `docs/system/database.md` の accounts・invites・projects。
| ID | 操作 | テーブル | 条件 | トランザクション |
|---|---|---|---|---|
| DSN-FEAT002-40 | 読む（購読） | accounts | `where role == X limit 500` | — |
| DSN-FEAT002-41 | 読む（購読） | invites | `where role == X, status == invited limit 500` | — |
| DSN-FEAT002-42 | 作る | invites | 文書 ID ＝メール | バッチ（1 件） |
| DSN-FEAT002-43 | 更新 | invites | status → revoked | — |
| DSN-FEAT002-44 | 更新 | accounts | status / disabledAt / name / devRole | — [FACT:code src/live/repositories.tsx:1513] |
| DSN-FEAT002-45 | 更新 | projects | memberUids の足し引き | バッチ [FACT:code src/live/repositories.tsx:1468] |

- 削除: accounts・invites とも物理削除なし（Rules で禁止） [FACT:code firestore.rules:161]

## 7. 非機能
| 観点 | 内容 | 根拠 |
|---|---|---|
| セキュリティ | アカウント作成はサーバーだけ（クライアントの登録は使わない） | [FACT:code src/live/invite.ts:9] |
| ログ | 関数は uid・状態だけを記録（メールは出さない） | [FACT:code functions/src/index.ts:120] |
| App Check | 現在は強制していない（ENFORCE_APP_CHECK = false） | [FACT:code functions/src/index.ts:45] |

## 8. live と demo の違い
demo の `/users`（src/features/users/UsersPage.tsx）はメール送信もアカウント作成もしない。live は同じダイアログ部品（ClientAccountDialog・DevUserDialog・DevProjectsDialog）を使う [FACT:code src/live/pages/LiveUsersPage.tsx:11]。

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-257 [OPEN Q-257] | IMPORTANT | 個人情報の削除手順（requirements.md 参照） | 推奨 A | [FACT:code firestore.rules:161] |
| Q-259 [OPEN Q-259] | NON-BLOCKING | App Check を有効にする時期 | A: 本番公開前に有効化（推奨）／B: 現状 | [FACT:code functions/src/index.ts:45] |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
