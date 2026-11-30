# 2026-11-29 トップデザイン（live）画面確認 — QA

- 対象: `feat/live-design` @ 5d162c1。エミュレータ `demo-afro-cms` のみ（本番・デプロイ・gcloud なし）。担当: qa-engineer（プロダクションコードは変更していない）
- 基準: `docs/design/LIVE_DESIGN_PLAN.md` §4（Exception）・§13 AC・§15 画面要件（P-1〜P-6）。手順は `docs/reviews/2026-11-28-live-sitemap-qa.md` と同じ
- 環境: Windows 11 Pro 10.0.26200 / Node v22.14.0 / JDK 21.0.12 / Vite（`--mode emulator`・5180）/ ヘッドレス Chrome 158（CDP 9333・使い捨てプロファイル・ロールごとに別の browser context）。demo の比較は GitHub Pages（`https://kazumasaueno.github.io/afro-cms-demo/`）を同じヘッドレス Chrome で閲覧
- 自動テストは今回再実行していない（依頼時点の値: test:functions 480/480・test:rules 1287/1287・unit 375/375。いずれも fail 0）

## 1. 手順

1. 起動前に 5180/8080/9099/5001/4400/4500/9150/9333/4000 の LISTEN 0 件・java 0 件を確認
2. `functions/.env.local`（gitignore 済み）に `AI_DESIGN_MODE=off`・`AI_SITEMAP_MODE=off`・`AI_REQUIREMENTS_MODE=off`（allowlist 空）→ `npm run emulators`。functions に `saveDesignAnswers`・`submitDesign`・`transitionDesign`・`requestDesignCopy`・`generateDesignCopyTask` が読み込まれたことをログで確認
3. `node scripts/seed-emulator.mjs` → `--set-password` → `node scripts/seed-emulator-reqdoc.mjs --with-dev --with-schedule --with-client --with-sitemap --with-design`（パスワードはスクラッチのファイルから環境変数で渡し、表示していない）。結果: `reqdoc-v3-approved` にデザイン第 1 版（承認依頼中・規則の文言）
4. emulator の REST（owner・127.0.0.1・demo- のみ）で `reqdoc-v3-approved` を写し、`qa-d-new`（サイトマップ承認済み・デザインなし＝none・お客様なし）を作成
5. `npx vite --mode emulator --port 5180`（`.env.emulator.local` は作っていない＝AI ボタンは出ない設定）

## 2. 結果

| # | 確認 | 結果 | 根拠 |
|---|---|---|---|
| Q1 | 開発者 案件詳細（`qa-d-new`・サイトマップ承認済み）→「デザイン要件定義」 | **PASS** | 案件詳細に「デザイン要件定義」「デザインスタジオ」のボタン。押すと `/dev/design/requirements`、対象のプロジェクト＝QA デザイン新規。必須 0/4・回答済み 0/6、DS-4 の注意書き「この回答の文（特に企業イメージ・ターゲット）は、お客様に見せるデザイン案の文言に使われます。社内向けのメモは書かないでください。」。サイトマップ未承認の案内は出ない（承認済みのため） |
| Q2 | 回答の保存（**longtext の改行**を含む） | **PASS** | `q-design-dislike` に「QA不満1行目⏎QA不満2行目」（CDP のキー入力で Enter）、`q-design-sp` に改行入り。画面「保存中…」→「保存済み 19:21」。ログ `design.answers saved` editSeq 1・2。REST `design/requirements.answers` に `\n` を含む値がそのまま。再読み込み後も同じ値・必須 4/4・回答済み 4/6・各問に「入力 2026/11/29 19:21」 |
| Q3 | デザインスタジオ（none）: 3 案 | **PASS（文言は D-1）** | ページタブ「トップページ/トップ」「下層ページ/お問い合わせ」、Design A ミニマル・B クリエイティブ・C プレミアム、PC/タブレット/スマホ、大きくプレビュー。AI のボタンは出ない（フラグ off）。「全ページ構築」は出ない |
| Q4 | 依頼（DS-4 の確認ダイアログ） | **PASS** | 「承認を依頼する」→ ダイアログ「お客様へデザイン案の承認を依頼しますか？／表示している 3 案（各 2 画面）が、このままお客様ポータルに出ます。お客様に見える文言（見出し・説明・ボタン）を確認しましたか？ 社内向けの記述が入っていないか確かめてください。」＋「キャンセル」「確認したので依頼する」。キャンセルでは何も書かれない（要約なし）。依頼 →「お客様へデザイン案の承認を依頼しました」、要約 requested・revision 1・sitemapRevision 1・contentHash（64 hex）、`designVersions/r1` と `approvals/design-r1-submit`（actorRole developer・copySource rule・同じ contentHash）。画面は「お客様の承認待ちの間は変更できません。直すときは依頼を取り下げてください。」 |
| Q5 | お客様 `/portal/approvals`: 3 案から 1 つ選ぶ | **PASS** | 「4 トップデザイン」区画、「第1版のデザイン案です」、ページタブ、3 案の radio。選ぶ前は「承認する」disabled＋「案を 1 つ選ぶと承認できます」。選ぶと文言が消え、全画面表示のリンクが選んだ案に変わる（`/design-preview?project=reqdoc-v3-approved&design=creative&screen=0`） |
| Q6 | 確認ダイアログを開いたまま admin が 取り下げ→再依頼（r2→r3）→ お客様が「承認する」（AC-09・X-6） | **PASS** | 「内容が変わりました。最新を読み込みました」。`design-r3-approve` は作られない。読み直した r3 で選んで承認 →「トップデザインを承認しました」、要約 approved・approvedRevision 3・selected premium、記録 side client・actorRole client・variant premium |
| Q7 | 確認ダイアログを開いたまま admin が取り下げ（draft）→ お客様が「承認する」 | **PASS** | 「いまは承認できる状態ではありません」。approve の記録なし |
| Q8 | 取り下げ（理由必須） | **PASS** | 空・空白だけは「取り下げる」disabled。「この理由はお客様に見えます（0/200字）」。実行 →「お客様への承認の依頼を取り下げました」、`design-rN-withdraw` に note。お客様の画面にも理由が出る |
| Q9 | やり直し（承認後 → 下書き。理由必須） | **PASS** | 空・空白は disabled。実行 →「デザインを下書きに戻しました。…」、要約 draft（approvedRevision 3・selected premium は残る）、`design-r3-reopen` note・actorRole admin。お客様には「アフロがトップデザインを調整しています。…下は前回ご承認いただいたデザインです。」＋第3版・準備中 |
| Q10 | admin の代理承認（`qa-d-new`。案と理由が必須） | **PASS** | ダイアログに「お客様が選んだ案」3 択。何も無し・理由だけでは「代理で承認する」disabled、案＋理由で enabled。実行 →「デザインを代理で承認しました」。記録 `design-r1-proxyApprove`: side afro・proxy true・actorRole admin・variant creative・note。要約 approvedVia proxy。スタジオ「代理で承認済み（案: クリエイティブ）」「採用」 |
| Q11 | 承認後は閲覧だけ | **PASS** | admin の要件定義「デザイン案を採用済みのため、閲覧だけできます。」（改行はそのまま 2 行で表示）、スタジオは「下書きに戻す」だけ |
| Q12 | 回答の 2 タブ競合（X-5。開発者の保存要求を CDP の Fetch で止めている間に admin が保存） | **PASS** | admin 保存で editSeq 3→4。開発者を流すと通知「ほかの人が先に保存しました。最新を読み込みました」、ログ `design.answers rejected aborted/conflict`、REST は 4 のまま（開発者の値は書かれない）、開発者の画面は admin の値 |
| Q13 | **保存待ちの間にログアウト** | **PASS** | 入力の 11ms 後に「ログアウト」→ `/login`。REST editSeq 3、`q-design-sp` にログアウト直前の入力が入っている（flush された） |
| Q14 | 全画面プレビュー `/design-preview`（AC-04） | **PASS** | お客様・自案件: 「…のデザイン案（Design B・クリエイティブ）」「見本の表示だけです。承認は元の画面で行ってください。」（draft 中は前回承認の版）。**他案件**（`qa-d-new`）・デザインの無い案件・存在しない ID はどれも「表示できるデザイン案がありません」（同じ文言＝存在を漏らさない）。未ログインは `/login` へ。不正な design/screen/device は既定（design は minimal。screen は demo と同じく上限に丸める）。開発者は作業中（draft）の案も表示 |
| Q15 | 承認の履歴（AC-31・P-6） | **PASS** | 「トップデザイン（第1〜4版）・人」、取り下げ・やり直しの「理由：…」、代理は「アフロ（管理者 太郎）が代理で承認」「代理の理由：…」。要件定義と誤表示しない（サイトマップ・スケジュール・要件定義の行も従来どおり） |
| Q16 | 案件詳細「次に必要な作業」（AC-30） | **PASS** | 開発者: none・draft で「デザイン案の承認を依頼する」、承認後「デザインを確認する」。制作の段に「デザイン 未選択／採用済み」 |
| Q17 | demo（GitHub Pages）との見た目（AC-29） | **PASS（目視）** | スタジオ（Pages の p3 依頼中 vs live の承認済み）・デザイン要件定義（1280）を並べて目視: 段のナビ・見出し・説明・ページタブ・3 案カード・A/B バッジ・進み具合のカードの構成と見た目が同じ。違いは live の殻（対象のプロジェクト行・ヘッダ）と live だけの要素（承認済みの説明・代理の表記・閲覧表示）だけ。ポータルは Pages の demo のお客様がデザイン準備中のため、依頼中の区画どうしは比べていない |
| Q18 | 横はみ出し（1280・768・320） | **PASS（デザインの画面）／既存の別件あり** | スタジオ・要件定義・プレビュー: `scrollWidth - clientWidth = 0`、ビューポートを出る要素 0 件。お客様 `/portal/approvals` は 320 で 136px（サイトマップ QA の O-2 と同じ「改善提案書」。このブランチの design の区画ではない） |
| Q19 | コンソール error / warning・例外 | **PASS** | 全 context 0 件 |
| Q20 | emulator の拒否 | **PASS（想定どおりのみ）** | design.answers saved 5・rejected 2（どちらも競合の確認で作ったもの）、design.submit 4、design.transition draft 4・approved 2。permission-denied 0 件 |

## 3. 不具合

### D-1（Medium・要修正）規則の文言の案（AI 不使用）でもスタジオの説明が「AI が 3 つのデザイン案…を作ります」（AC-28・C-02・OQ-S2）

- 再現: AI フラグ off で、デザインが none または draft の案件の `/dev/design`（`/ai-studio/design` も同じ部品）を開く。見出しの下に「ヒアリング・要件定義書・サイトマップ・デザイン要件定義をもとに、AI が 3 つのデザイン案（各 2 画面: トップと主要ページ）を作ります。…」が出る（`qa-d-new`・copySource rule で確認。スクリーンショット `s3_dev_studio`）
- [FACT] 原因: live の説明は requested / approved / アーカイブのときだけ差し替え、none・draft は `undefined`（`src/features/design/liveDesignUi.ts:118-123`）。`undefined` のとき View が demo の既定文 `DEFAULT_DESCRIPTION`（`src/features/design/DesignStudioView.tsx:92`）を出す
- 基準: AC-28「AiBadge と『AI が』の文言は、AI の文言を使った版だけに出る」、C-02「規則だけで組んだ案に出すと虚偽表示」。AiBadge（「AIシミュレーション」）は出ていない（正しい）。文言だけが残っている
- 差し戻し先: frontend（none・draft で規則の文言のときの説明を AI を含まない文にする。AI の文言のときだけ demo の文。demo の DOM は変えない）。回帰テスト: `liveDesignUi` に「none/draft・copySource rule の説明に 'AI が' を含まない」

## 4. 見つけたこと（軽微・判断待ち）

- **O-1（P3）** 案件詳細の「次に必要な作業」は、デザイン要件定義の必須が 0/4 のときも「デザイン案の承認を依頼する」。押した先で理由は出るが、先に要件定義の入力へ案内するかは product / ui の判断（demo の同じ状態は未確認）
- **O-2（P3・既存）** お客様 `/portal/approvals` の幅 320 で「改善提案書」が約 136px はみ出す（`2026-11-28-live-sitemap-qa.md` の O-2 と同じ）
- **O-3（参考）** emulator の初回の callable（`transitionDesign` の初回）は応答まで 3 秒以上かかった（関数の起動。2 回目以降は数百 ms）。本番の cold start とは別の値

## 5. 未検証・未実施（UNVERIFIED）

- AI の経路（AI で文言を作る・生成中・失敗・上限・AiBadge）: `AI_DESIGN_MODE=off`・画面フラグ off のため、ボタンが出ないことだけ確認。外部 AI は呼んでいない
- AC-15・AC-16（X-7・X-8）サイトマップの再計画との連動、AC-17（承認後に accent・siteName を変えても同じ描画）、AC-19（不正な accent）は画面で未確認（単体・Rules・functions テストのみ）
- アーカイブ中・担当外の開発者・無効アカウントの画面は未確認（Rules / functions テストのみ）
- demo との比較は目視（データが違うため画素差分は取っていない）。ポータルの依頼中の区画と全画面プレビューは demo 側の同じ状態を見ていない。ライトテーマ・iOS 実機・キーボードだけの操作は未確認（ヘッドレスはダーク）
- 2 タブ競合は CDP で一方の保存要求を止めて作った（実際の同時押しではない）。通信失敗（X-13）は未実施
- 承認の履歴の CSV の中身は未確認
- D-1 は未修正（QA はプロダクションコードを変更しない）

スクリーンショット（コミットしていない。スクラッチの一時ファイル）: `scratchpad/dqa/shots/`（s1〜s11 の各段階、d_demo_*・d_live_* の比較）

## 6. 後片付け

Vite（5180）・エミュレータ（java・node）・ヘッドレス Chrome（9333）を停止し、上記ポートの LISTEN 0 件・java 0 件・使い捨てプロファイルの chrome 0 件を確認した。emulator のデータは保存していない。`functions/.env.local` は gitignore 済み（コミットしていない）。
