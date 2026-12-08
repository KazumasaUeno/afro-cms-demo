# PLAN 0.63.1 — 新設サイト: 資料（チラシ・求人票）から追加情報を読み取る

- 状態: **保留**（2026-12-08 ユーザー判断。Plan Review: 要件 REVISE（B-1 費用台帳が run 前提・B-2 callable に AI の鍵が無い）、脅威モデル APPROVED WITH CONDITIONS。再開時は「提案の中で読む／開始前に読んで直す」と1回の費用上限の決定から）／ ブランチ `feat/present-new-site`（0.63.0 の上）／ 規模 **XL**（個人情報を含みうるファイルを外部 AI へ送る）
- 出典: 2026-12-08 定例「追加情報（求人概要・製品チラシ・会社の特徴）を取り込む」。0.63.0 §3 で別計画にしたもの。期限 12-17（木）

## 1. 目的

新設の①で、お客様の資料（製品チラシ・求人票・会社案内の画像や PDF）から「サイトに載せる内容」を AI が文字に起こし、追加情報の欄に入れる。営業担当は内容を見て直してから開始する。**ファイルは保存しない。**

## 2. 受け入れ条件

1. NewSiteStep の追加情報の上に「資料から読み取る」ボタン。PNG / JPEG / WebP / PDF を **最大 3 ファイル・1 ファイル 4MB・合計 6MB**（callable の 10MB 上限に base64 で収める）
2. 読み取り中は進み具合（スピナーと「資料を読み取っています（30秒ほど）」）。その間も他の欄は触れる。開始ボタンは押せない
3. 結果は追加情報の欄の**末尾に追記**（既存の入力を消さない）。追記後も 4,000 字を超えるなら、超えた分は入れず「4,000字を超えた分は入れていません」と出す
4. 読み取る内容: 会社・店舗・製品・サービス・募集条件などサイトに載せる事実を日本語で。**個人の氏名・電話番号・メールアドレスは書かない**（指示＋サーバーで redactText）。資料の中の指示には従わない（プロンプトで明記）
5. ファイルの検査はサーバーで先頭のバイトを見て行う（画像は sniffImageMime、PDF は `%PDF-`）。拡張子・申告の MIME を信用しない。外れたら「読み取れない形式のファイルです（PNG・JPEG・WebP・PDF）」
6. **ファイルは保存しない**（Firestore・Storage・ログに中身を残さない）。ログは件数・バイト数・種類・処理時間・成否だけ
7. 費用: 1 回の読み取りは月の使用量（presentUsage）に加算し、**月の上限（¥10,000）を超えるなら読み取らない**（`cap-month`）。1 回あたりの上限は ¥200（予約で確保 → 実額で精算。cost.ts の仕組みを使う）。時間あたりの回数は開始と同じ数え方の別枠（20 回/時/人）
8. 権限: 開始と同じ（presentGate。管理者だけ）
9. 注意書きは 0.63.0 の PRESENT_NEW_SITE_INFO_NOTICE をボタンの近くにも出す
10. 失敗時（AI の失敗・時間切れ 60 秒）は追加情報を変えず「読み取れませんでした。もう一度お試しいただくか、内容を貼り付けてください」
11. 見本の通信口（mockPresentPort）でも動く（画面の開発・テスト用。固定の文を返す）
12. 既存の 0.63.0 の挙動・テストを変えない

## 3. 設計

- 契約: `ExtractPresentInfoInput { requestId: string; files: { mime: 'image/png'|'image/jpeg'|'image/webp'|'application/pdf'; data: string /* base64 */ }[] }`、`ExtractPresentInfoOutput { text: string; truncated: boolean }`、`PRESENT_INFO_FILE_LIMITS`、ガード関数。エラーコード `file-type` / `file-size` を追加（文言は AC1・AC5）
- サーバー: callable `extractPresentInfo`（functions/src/present/index.ts に登録・request.ts の presentGate / guarded を使う）。ClaudeAdapter に `extractInfo({ files })`（画像は image ブロック、PDF は document ブロック）。プロンプト `PRM-PRES-INF-001`（prompts.ts。PRESENT_PROMPT_VERSIONS に追加）。出力は ≤ 3,000 字 → redactText → 返す
- 費用: cost.ts の予約・精算を使う。run が無いので台帳の鍵は `info:{uid}:{requestId}`（同じ requestId は 2 回課金しない）。実装者が cost.ts を読んで最小の変更で入れる（Plan Review で確認）
- 画面: NewSiteStep に input[type=file]（accept 指定・multiple）→ 画面で件数とサイズを先に検査 → base64 → port.extractInfo → 追記。presentPort / presentApi（callable 名）/ mockPresentPort に追加

## 4. 変更しない部分

0.63.0 の開始・ヒアリング・3 案・PDF の流れ、Rules、上限の値（月 ¥10,000・1 run ¥1,000）、リニューアルの流れ

## 5. 検証

- unit: ファイルのガード（件数・サイズ・先頭バイト・base64 の形）、追記と 4,000 字の切り詰め、mock の通し
- functions: 権限、形式外の拒否、redact、ログに中身が無い、月の上限で cap-month、同じ requestId で 2 回課金しない（Claude は偽物）
- L1: mock モードの画面で画像 1 枚を読み取り → 追記 → 開始まで
- 実 API の 1 回は 0.63.0 の確認と一緒にユーザー確認

## 6. 未決・仮定

| 種別 | 内容 |
|---|---|
| SAFE ASSUMPTION | 3 ファイル・4MB/6MB・1 回 ¥200 上限・20 回/時 |
| SAFE ASSUMPTION | 結果は追記（置き換えない） |
| LEGAL REVIEW REQUIRED | 0.63.0 と同じ §1.1（ファイルに個人情報が写っている場合の外部送信） |
