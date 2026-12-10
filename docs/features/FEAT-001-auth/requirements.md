---
doc_id: DOC-REQ-FEAT001
doc_type: requirements-spec
title: 認証・ログイン 要件定義書
features: [FEAT-001]
version: 0.1.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-09
related: [DOC-DSN-FEAT001, DOC-UTS-FEAT001, DOC-PERM-SYSTEM, DOC-REQ-FEAT002]
code: [src/live/auth.tsx, src/live/session.ts, src/live/pages/LiveLoginPage.tsx, src/live/LiveApp.tsx, src/live/LiveShell.tsx]
tests: [tests/rules/accounts.test.mjs, tests/rules/projects.test.mjs, tests/unit/liveNav.test.mjs, tests/unit/pendingWrites.test.mjs]
prs: []
superseded_by: null
---
# 認証・ログイン 要件定義書（FEAT-001）

> 現状調査で書いた草案。ここにある「仕様」は**いまのコードの動き**であり、正式な仕様かどうかは未承認 [INFERENCE]。
> 権限の一覧表は `docs/system/permissions.md`（DOC-PERM-SYSTEM）が正。ここでは重ねて書かない。

| 項目 | 値 |
|---|---|
| リスク | CRITICAL（認証・権限） [INFERENCE] |
| 関連 | FEAT-002（招待でアカウントを作る）、全機能（ログインが前提） |

## 1. 目的
管理者・開発者・お客様の 3 種類の利用者が、自分の役割の画面だけを使えるようにする。招待された人だけがログインできる [INFERENCE]。

## 2. 利用者（Actors）
| 利用者 | 説明 |
|---|---|
| 管理者（admin） | アフロ社内。最初の画面は `/dashboard` [FACT:code src/live/session.ts:10] |
| 開発者（developer） | 社内または協力会社。最初の画面は `/dev` [FACT:code src/live/session.ts:10] |
| お客様（client） | 1 案件に結び付く。最初の画面は `/portal/approvals` [FACT:code src/live/session.ts:10] |
| 未ログイン・メール未確認・招待なし・無効化された人 | どの画面のデータも読めない [FACT:code firestore.rules:14] [FACT:code firestore.rules:18] |

## 3. ユーザーストーリー
- US-001-1: 利用者として、メールとパスワードでログインし、自分の役割の最初の画面を開きたい。
- US-001-2: 招待された人として、招待メール（パスワード設定）でパスワードを決め、初回ログインで利用を始めたい。
- US-001-3: パスワードを忘れた人として、再設定のメールを受け取りたい。
- US-001-4: 管理者として、無効にした人がその場で使えなくなるようにしたい。

## 4. 機能要件
| ID | 要件 | 根拠 |
|---|---|---|
| FR-001-01 | ログイン画面は `/login`・`/dev/login`・`/portal/login` の 3 つで、中身は同じ。役割は accounts の値で決まる | [FACT:code src/live/LiveApp.tsx:53] [FACT:code src/live/pages/LiveLoginPage.tsx:42] |
| FR-001-02 | ログインはメール＋パスワードだけ。画面からの新規登録は無い | [FACT:code src/live/auth.tsx:149] [FACT:code src/live/pages/LiveLoginPage.tsx:43] |
| FR-001-03 | メールは正規化（小文字化など）してから送る | [FACT:code src/live/auth.tsx:149] |
| FR-001-04 | メール未確認なら「確認メールの再送」「確認した（再確認）」「ログアウト」だけを出す | [FACT:code src/live/pages/LiveLoginPage.tsx:79] |
| FR-001-05 | 確認済みで accounts が無ければ、自分のメールの招待（invites）を読み、accounts 作成と招待の claimed を 1 つのバッチで行う（招待の受け取り） | [FACT:code src/live/auth.tsx:59] [FACT:code src/live/auth.tsx:113] |
| FR-001-06 | 受け取れる招待が無ければ「ご利用いただけません」を出す（どのメールが招待済みかは示さない） | [FACT:code src/live/auth.tsx:118] [FACT:code src/live/pages/LiveLoginPage.tsx:95] |
| FR-001-07 | ログイン中は accounts を購読し続け、無効化・メール不一致・読めない、のどれかでその場でログアウトして理由を出す | [FACT:code src/live/auth.tsx:127] [FACT:code src/live/auth.tsx:133] |
| FR-001-08 | 判定はサーバーの値だけで行う（端末のキャッシュ・書き込み待ちの値では判定しない） | [FACT:code src/live/auth.tsx:109] [FACT:code src/live/auth.tsx:112] |
| FR-001-09 | パスワード再設定メールは、未登録のメールでも成功と同じ表示にする | [FACT:code src/live/auth.tsx:160] [FACT:code src/live/pages/LiveLoginPage.tsx:125] |
| FR-001-10 | ログイン後は `?next=` の戻り先（アプリ内のパスだけ。外部 URL・ログイン画面は不可）、無ければ役割の最初の画面へ移る | [FACT:code src/live/pages/LiveLoginPage.tsx:16] [FACT:code src/live/pages/LiveLoginPage.tsx:76] |
| FR-001-11 | 未ログインで中の画面を開くと `/login?next=…` へ移る | [FACT:code src/live/LiveShell.tsx:197] |
| FR-001-12 | 役割に合わない URL を開くと、その役割の最初の画面へ移る（表示の出し分け。権限の実体は Rules） | [FACT:code src/live/LiveApp.tsx:33] |
| FR-001-13 | ログアウトの前に、保存待ちの入力（ヒアリング回答・サイトマップ・デザイン回答）を書き切る。書けなければ確認ダイアログを出し、「保存せずにログアウト」を選べる | [FACT:code src/live/LiveShell.tsx:58] [FACT:code src/live/LiveShell.tsx:99] |

## 5. 業務ルール
| # | ルール | 根拠 |
|---|---|---|
| BR-001-1 | 権限の実体は Firestore Rules。画面の出し分けは補助 | [FACT:code src/live/LiveApp.tsx:32] |
| BR-001-2 | 有効な利用者＝メール確認済み・accounts あり・status active・accounts.email と ID トークンのメールが一致 | [FACT:code firestore.rules:18] |
| BR-001-3 | 管理者アカウントはアプリから招待できない（Console で作る） | [FACT:code firestore.rules:185] |
| BR-001-4 | 招待の受け取りは、関数がその招待のために作った uid（provisionedUid）の本人だけ | [FACT:code firestore.rules:120] |

## 6. 例外・エラー
| # | 状況 | 挙動 / 表示 | 根拠 |
|---|---|---|---|
| EX-001-1 | メールかパスワードが違う・未登録 | 「メールアドレスまたはパスワードが正しくありません」（区別しない） | [FACT:code src/live/auth.tsx:183] |
| EX-001-2 | 試行回数が多い | 「しばらく待ってから」 | [FACT:code src/live/auth.tsx:193] |
| EX-001-3 | 通信できない | 「接続を確かめて」 | [FACT:code src/live/auth.tsx:195] |
| EX-001-4 | 入力の形式違い・パスワード空 | 送信前にメッセージ | [FACT:code src/live/pages/LiveLoginPage.tsx:150] |
| EX-001-5 | 管理者が無効にした | 即ログアウト＋「管理者が無効にしました」 | [FACT:code src/live/auth.tsx:128] |
| EX-001-6 | 招待の受け取りが失敗 | 「ご利用いただけません」（noInvite） | [FACT:code src/live/auth.tsx:119] |
| EX-001-7 | ログアウトが失敗 | トーストで案内、ボタンを戻す | [FACT:code src/live/LiveShell.tsx:53] |

## 7. 権限
役割ごとの画面と操作は `docs/system/permissions.md` を参照。この機能の画面（ログイン）は誰でも開ける [FACT:code src/live/LiveApp.tsx:53]。

## 8. 受入基準（現在の動きから作成。正式な基準かは未承認 [INFERENCE]）
| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT001-01 | 有効なアカウントでログインすると、役割ごとの最初の画面（admin `/dashboard`・developer `/dev`・client `/portal/approvals`）が開く | 正常 |
| AC-FEAT001-02 | 誤ったパスワードと未登録メールで、同じエラー文が出る | 異常 |
| AC-FEAT001-03 | メール未確認・accounts なし・未ログインの人は、他人の accounts や案件を読めない（Rules） | 異常 |
| AC-FEAT001-04 | 招待どおりの写しでだけ招待を受け取れる。他人の招待・取り消し済み・2 回目・provisionedUid 不一致は拒否 | 異常 |
| AC-FEAT001-05 | accounts.email と ID トークンのメールが違うと、全データを読めない | 異常 |
| AC-FEAT001-06 | 無効化された人は、その場で全権限を失う（Rules）／画面はログアウトして理由を出す | 異常 |
| AC-FEAT001-07 | パスワード再設定は、未登録メールでも登録済みと同じ表示 | 異常 |
| AC-FEAT001-08 | `?next=` に外部 URL・`//`・ログイン画面を入れても、そこへは移らない | 異常 |
| AC-FEAT001-09 | 役割に合わない URL を開くと自分の最初の画面へ移る | 異常 |
| AC-FEAT001-10 | 保存待ちの入力が書けないとき、ログアウトは止まり確認が出る | 異常 |

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-250 [OPEN Q-250] | NON-BLOCKING | 管理者アカウントは Console で作る運用のままでよいか | A: Console のまま（推奨。権限昇格の経路を増やさない）／B: アプリから招待 | [FACT:code firestore.rules:185] |
| Q-256 [OPEN Q-256] | NON-BLOCKING | パスワードの強さ（文字数など）の決まり。画面の文言は「8 文字以上」だが、設定は Firebase 側でコードから確認できない | A: Firebase のパスワードポリシーで 8 文字以上を設定して記録（推奨）／B: 現状維持 | [FACT:code src/live/auth.tsx:192] |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
