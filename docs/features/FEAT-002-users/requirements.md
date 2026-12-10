---
doc_id: DOC-REQ-FEAT002
doc_type: requirements-spec
title: ユーザー・権限管理 要件定義書
features: [FEAT-002]
version: 0.1.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-DSN-FEAT002, DOC-UTS-FEAT002, DOC-PERM-SYSTEM, DOC-REQ-FEAT001]
code: [src/live/pages/LiveUsersPage.tsx, src/live/invite.ts, src/live/repositories.tsx, functions/src/index.ts, src/features/users/**]
tests: [tests/rules/accounts.test.mjs, tests/functions/provision.test.mjs, tests/rules/projects.test.mjs]
prs: []
superseded_by: null
---
# ユーザー・権限管理 要件定義書（FEAT-002）

> 現状調査の草案。「仕様」はいまのコードの動き [INFERENCE]。権限表の正は `docs/system/permissions.md`（DOC-PERM-SYSTEM）。

| 項目 | 値 |
|---|---|
| リスク | CRITICAL（アカウント作成・権限・個人情報） [INFERENCE] |
| 関連 | FEAT-001（受け取りとログイン）、FEAT-003（担当の割り当て） |

## 1. 目的
管理者が、お客様と開発者を招待し、有効／無効と担当案件を管理できるようにする [INFERENCE]。

## 2. 利用者
| 利用者 | できること |
|---|---|
| 管理者 | 画面 `/users`（上部バーのアカウントメニューから） [FACT:code src/live/LiveApp.tsx:82] [FACT:code src/live/liveNav.ts:46] |
| 開発者・お客様 | この画面は開けない（役割の最初の画面へ移る） [FACT:code src/live/LiveApp.tsx:33] |
| Cloud Functions（provisionInvitee・onInviteRevoked） | Auth アカウントの作成・削除 [FACT:code functions/src/index.ts:113] [FACT:code functions/src/index.ts:216] |

## 3. ユーザーストーリー
- US-002-1: 管理者として、お客様（会社名・担当者名・担当案件）を招待したい。
- US-002-2: 管理者として、開発者（社内／協力会社）を招待したい。
- US-002-3: 管理者として、届かなかった招待メールを送り直し、不要な招待を取り消したい。
- US-002-4: 管理者として、退職・契約終了の人を無効にし、必要なら有効に戻したい。
- US-002-5: 管理者として、開発者の担当案件を変えたい。

## 4. 機能要件
| ID | 要件 | 根拠 |
|---|---|---|
| FR-002-01 | 一覧はお客様と開発者の 2 区画。accounts（その役割）と招待中（invites の status invited）を合わせ、同じメールは accounts を優先。各 500 件まで | [FACT:code src/live/repositories.tsx:1519] [FACT:code src/live/model.ts:396] |
| FR-002-02 | 招待は ①invites 文書を作る → ②関数 provisionInvitee で Auth アカウントを作る → ③パスワード設定メールを送る、の順。①が失敗したら②③をしない | [FACT:code src/live/pages/LiveUsersPage.tsx:108] [FACT:code src/live/invite.ts:51] |
| FR-002-03 | お客様の招待は担当案件が 1 件以上あるときだけ押せる | [FACT:code src/live/pages/LiveUsersPage.tsx:154] |
| FR-002-04 | 招待中の人には「招待メールを送り直す」「招待を取り消す」だけを出す | [FACT:code src/live/pages/LiveUsersPage.tsx:166] |
| FR-002-05 | 送り直し: この招待のために関数が作ったアカウントがあればメールだけ送る（resent）、無ければ作る（created） | [FACT:code functions/src/index.ts:136] |
| FR-002-06 | 取り消しで invites を revoked にし、関数 onInviteRevoked がその招待用の Auth アカウントを消す（accounts がある場合は消さない） | [FACT:code src/live/repositories.tsx:1507] [FACT:code functions/src/index.ts:216] |
| FR-002-07 | 受け取り済みの人は「編集」（名前、開発者は役割名も）・「無効にする／有効にする」。開発者は「担当を変更」も | [FACT:code src/live/pages/LiveUsersPage.tsx:172] [FACT:code src/live/pages/LiveUsersPage.tsx:212] |
| FR-002-08 | 無効にする前に確認ダイアログ（ログイン中もその場でログアウト）。有効に戻すのは確認なし | [FACT:code src/live/pages/LiveUsersPage.tsx:226] |
| FR-002-09 | 担当の変更は、変わる案件だけ memberUids を足し引きする 1 バッチ。招待中の人には割り当てられない | [FACT:code src/live/repositories.tsx:1468] |
| FR-002-10 | メールアドレスは招待のときだけ入れる。後から変えられない | [FACT:code src/live/pages/LiveUsersPage.tsx:77] [FACT:code firestore.rules:150] |

## 5. 業務ルール
| # | ルール | 根拠 |
|---|---|---|
| BR-002-1 | 管理者はアプリから招待できない。他の管理者・自分を変更・無効化できない | [FACT:code firestore.rules:185] [FACT:code firestore.rules:150] |
| BR-002-2 | 招待の文書 ID は小文字のメール。同じメールの二重招待は拒否 | [FACT:code firestore.rules:166] [FACT:code src/live/repositories.tsx:1496] |
| BR-002-3 | 開発者の所属は社内／協力会社。協力会社だけ会社名が必須 | [FACT:code firestore.rules:166] |
| BR-002-4 | 担当の開発者は 1 案件 20 人まで | [FACT:code firestore.rules:279] [FACT:code src/live/model.ts:399] |
| BR-002-5 | アカウントの削除はアプリではできない（Console の運用） | [FACT:code firestore.rules:161] |
| BR-002-6 | 招待より前からある同じメールの Auth アカウントは受け付けない（already-exists。メールも送らない） | [FACT:code functions/src/index.ts:124] |

## 6. 例外・エラー
| # | 状況 | 表示 | 根拠 |
|---|---|---|---|
| EX-002-1 | 招待済み・入力が Rules に合わない | 「招待済みか、招待できない内容です」 | [FACT:code src/live/repositories.tsx:1496] |
| EX-002-2 | 既存アカウント（already-exists） | Console で削除してから送り直す案内 | [FACT:code src/live/pages/LiveUsersPage.tsx:27] |
| EX-002-3 | 招待中でない（failed-precondition） | 「取り消し済みか、受け取り済み」 | [FACT:code src/live/pages/LiveUsersPage.tsx:41] |
| EX-002-4 | 権限なし | 「管理者でログインし直して」 | [FACT:code src/live/pages/LiveUsersPage.tsx:43] |
| EX-002-5 | 時間切れ（60 秒） | 「作れたか確認できない。送り直しを」 | [FACT:code src/live/invite.ts:23] [FACT:code src/live/pages/LiveUsersPage.tsx:45] |
| EX-002-6 | 招待は保存できたがメール送信に失敗 | 「招待は保存した。送り直しを」 | [FACT:code src/live/pages/LiveUsersPage.tsx:30] |
| EX-002-7 | 一覧を読めない | 再読み込みの案内 | [FACT:code src/live/pages/LiveUsersPage.tsx:97] |

## 7. 権限
`docs/system/permissions.md` を参照。accounts・invites の書き込みは管理者だけ（受け取りは本人） [FACT:code firestore.rules:191]。

## 8. 受入基準（現在の動きから作成 [INFERENCE]）
| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT002-01 | 管理者は社内・協力会社の開発者とお客様を招待できる。開発者・お客様は招待できない | 正常／異常 |
| AC-FEAT002-02 | 管理者（admin 役割）を招待で作ることはできない | 異常 |
| AC-FEAT002-03 | 招待の入力違反（存在しない案件・会社名なし・協力会社で会社名なし・大文字のメール・二重招待）は拒否 | 異常 |
| AC-FEAT002-04 | provisionInvitee は有効な管理者だけが呼べ、招待中の文書があるときだけアカウントを作る | 異常 |
| AC-FEAT002-05 | 送り直しで同じアカウントにメールだけ送る。同時 2 回でもアカウントは 1 つ | 正常 |
| AC-FEAT002-06 | 招待より前からあるアカウントは already-exists で拒否し、何も書かない | 異常 |
| AC-FEAT002-07 | 取り消しで、その招待用に作った Auth アカウントが消える（受け取り済みは消さない） | 正常 |
| AC-FEAT002-08 | 管理者は開発者・お客様を無効化・有効化・改名できる。他の管理者・自分は不可。role・email・projectId は誰も変えられない | 正常／異常 |
| AC-FEAT002-09 | 管理者は案件の担当を 20 人まで変えられる。開発者は担当を変えられない | 正常／異常 |
| AC-FEAT002-10 | accounts・invites は誰も削除できない | 異常 |
| AC-FEAT002-11 | 招待の失敗の種類ごとに、別の案内文が出る | 異常 |

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-257 [OPEN Q-257] | IMPORTANT | 退職者・契約終了のお客様の個人情報（accounts の名前・メール）の削除手順と保存期間 | A: 無効化＋期間後に Console で削除する Runbook を作る（推奨）／B: 無期限で残す | [FACT:code firestore.rules:161]、`docs/design/DATA_RETENTION_DRAFT.md` |
| Q-258 [OPEN Q-258] | NON-BLOCKING | 一覧は役割ごとに 500 件まで（ページ送りなし）。超えたときの表示は無い | A: 当面このまま、件数が増えたら検索を足す（推奨）／B: いま追加 | [FACT:code src/live/repositories.tsx:1526] |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
