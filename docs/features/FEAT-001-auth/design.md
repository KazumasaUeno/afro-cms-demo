---
doc_id: DOC-DSN-FEAT001
doc_type: detailed-design
title: 認証・ログイン 詳細設計書
features: [FEAT-001]
version: 0.1.0
status: draft
owner: lead-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-REQ-FEAT001, DOC-DB-SYSTEM, DOC-PERM-SYSTEM, DOC-API-SYSTEM]
code: [src/live/auth.tsx, src/live/session.ts, src/live/pages/LiveLoginPage.tsx, src/live/LiveApp.tsx, src/live/LiveShell.tsx, src/live/pendingWrites.ts]
tests: [tests/rules/accounts.test.mjs, tests/unit/liveNav.test.mjs, tests/unit/pendingWrites.test.mjs]
prs: []
superseded_by: null
---
# 認証・ログイン 詳細設計書（FEAT-001）

## 1. 概要
| 項目 | 値 |
|---|---|
| 目的 | Firebase Auth（メール＋パスワード）と accounts 文書で、役割ごとの画面を出す |
| 対象要件 | FR-001-01〜13 ／ AC-FEAT001-01〜10（[requirements.md](requirements.md)） |
| 範囲 | 含む: ログイン・招待の受け取り・確認メール・再設定・ログアウト・役割ごとの振り分け ／ 含まない: 招待の作成（FEAT-002） |
| 前提 | Firebase Auth・Firestore。権限の実体は `firestore.rules` |

## 2. 処理フロー
```mermaid
sequenceDiagram
  actor U as 利用者
  participant W as ログイン画面
  participant A as Firebase Auth
  participant D as Firestore
  U->>W: メール・パスワード
  W->>A: signInWithEmailAndPassword
  A-->>W: User（emailVerified）
  W->>D: accounts/{uid} を購読
  alt accounts が無い
    W->>D: invites/{email} を読む
    W->>D: バッチ（accounts 作成＋invites claimed）
  end
  D-->>W: accounts（サーバーの値）
  W-->>U: 役割の最初の画面
```
| ID | 手順 | 根拠 |
|---|---|---|
| DSN-FEAT001-01 | 認証状態は `AuthState`（loading / signedOut / unverified / noInvite / active）の 5 つ | [FACT:code src/live/auth.tsx:19] |
| DSN-FEAT001-02 | 未確認は accounts を読まずに unverified | [FACT:code src/live/auth.tsx:98] |
| DSN-FEAT001-03 | accounts を `includeMetadataChanges` で購読。書き込み待ち・キャッシュ由来の値は無視 | [FACT:code src/live/auth.tsx:107] |
| DSN-FEAT001-04 | 無ければ claimInvite（招待の項目を写す。status invited のときだけ） | [FACT:code src/live/auth.tsx:59] |
| DSN-FEAT001-05 | 「確認した」は `reload` と ID トークンの取り直し（Rules は token の email_verified を見る） | [FACT:code src/live/auth.tsx:164] |
| DSN-FEAT001-06 | ログイン後の画面は LiveShell が LiveSessionContext と LiveDataProvider で包む | [FACT:code src/live/LiveShell.tsx:213] |

## 3. API 仕様
| ID | method | path | 認証 | リクエスト | レスポンス | エラー |
|---|---|---|---|---|---|---|
| DSN-FEAT001-10 | SDK | Firebase Auth `signInWithEmailAndPassword` | 不要 | email, password | User | auth/invalid-credential ほか（§5） |
| DSN-FEAT001-11 | SDK | Firebase Auth `sendPasswordResetEmail` | 不要 | email | なし | user-not-found は成功扱い [FACT:code src/live/auth.tsx:160] |
| DSN-FEAT001-12 | SDK | Firebase Auth `sendEmailVerification` | 要 | なし | なし | — |

自前の callable は無い。招待のアカウント作成（provisionInvitee）は FEAT-002 / `docs/system/api.md`。

## 4. 入出力・入力検証
| 項目 | 型 | 必須 | 制約 | 検証する場所 | 違反時 |
|---|---|---|---|---|---|
| メール | string | 必須 | EMAIL_RE | 画面（補助）／ Auth | 「形式を確認」 [FACT:code src/live/pages/LiveLoginPage.tsx:150] |
| パスワード | string | 必須 | 空でない | 画面 ／ Auth | 「入力してください」 [FACT:code src/live/pages/LiveLoginPage.tsx:154] |
| next | string | 任意 | アプリ内パス・ログイン画面以外 | 画面 | 無視して最初の画面 [FACT:code src/live/pages/LiveLoginPage.tsx:16] |

## 5. 例外処理
| ID | 状況 | 期待する動き | 表示 |
|---|---|---|---|
| DSN-FEAT001-30 | Auth のエラー | コードを文言へ（登録有無を推測させない） | authErrorMessage [FACT:code src/live/auth.tsx:180] |
| DSN-FEAT001-31 | accounts の購読が失敗 | ログアウト | 「権限を確認できなかった」 [FACT:code src/live/auth.tsx:135] |
| DSN-FEAT001-32 | status ≠ active ／ メール不一致 | ログアウト | 理由を表示 [FACT:code src/live/auth.tsx:127] |
| DSN-FEAT001-33 | ログアウト前の保存が失敗・時間切れ | ログアウトを止めてダイアログ | [FACT:code src/live/LiveShell.tsx:88] |

## 6. DB アクセス
テーブル定義は `docs/system/database.md`（DOC-DB-SYSTEM）の accounts・invites。
| ID | 操作 | テーブル | 条件 | 使う Index | トランザクション |
|---|---|---|---|---|---|
| DSN-FEAT001-40 | 読む（購読） | accounts | `accounts/{uid}` 1 件 | — | — |
| DSN-FEAT001-41 | 読む | invites | `invites/{token.email}` 1 件 | — | — |
| DSN-FEAT001-42 | 作る＋更新 | accounts・invites | 受け取り | — | バッチ（Rules の claimOk が両方を照合） [FACT:code firestore.rules:120] |

- 削除: accounts は誰も消せない（Console の運用） [FACT:code firestore.rules:161]

## 7. 非機能
| 観点 | 目標・制約 | 根拠 |
|---|---|---|
| セキュリティ | メール列挙を防ぐ文言。戻り先は内部パスだけ。無効化は即時（Rules が毎回 accounts を読む） | [FACT:code firestore.rules:18] |
| 監視・ログ | 失敗は console.warn だけ（サーバーの記録なし） | [FACT:code src/live/auth.tsx:120] |
| 性能 | 未計測 | — |

## 8. live と demo の違い
demo はブラウザ内のセッション（SESSION_KEY）で、live の認証とは別。live は demo の状態を読まない [FACT:code src/live/main.tsx:18]。

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-250 [OPEN Q-250] | NON-BLOCKING | 管理者は Console 作成のままか（requirements.md 参照） | 推奨 A: Console のまま | [FACT:code firestore.rules:185] |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
