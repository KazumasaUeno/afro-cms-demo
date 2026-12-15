---
doc_id: DOC-REQ-FEAT004
doc_type: requirements-spec
title: 営業プレゼン（ライブ提案）要件定義書
features: [FEAT-004]
version: 0.2.0
status: draft
owner: requirements-architect
approver: null
created: 2026-12-09
updated: 2026-12-10
related: [DOC-DSN-FEAT004, DOC-UTS-FEAT004, DOC-PERM-SYSTEM, DOC-API-SYSTEM, DOC-DB-SYSTEM, DOC-PRIV-SYSTEM]
code: [src/features/present/**, functions/src/present/**, src/shared/ai/presentContract.ts]
tests: [tests/functions/present-*.test.mjs, tests/rules/present*.test.mjs, tests/unit/present*.test.mjs]
prs: []
superseded_by: null
---
# 営業プレゼン（ライブ提案）要件定義書

> 2026-12-10 時点（`origin/main` 88ae9d1）の**現在の動き**をコードから読んだ記録。業務上の「あるべき姿」ではない（承認前）。意図は [`docs/design/PRESENT_LIVE_PLAN.md`](../../design/PRESENT_LIVE_PLAN.md) を参照（ここへ写さない）。

| 項目 | 値 |
|---|---|
| Requirement ID | REQ-FEAT004 |
| リスク | HIGH（外部 AI への送信・費用・見込み客サイトの取得）[INFERENCE] |
| 関連 | FEAT-001（ログイン）。他の機能のデータは読まない・書かない [FACT:code functions/src/present/request.ts:1] |

## 1. 目的
営業の場で、管理者が見込み客のサイト（またはこれから作るサイトの条件）を入力し、その場で AI に 3 つのデザイン案を作らせ、今のサイトとの比較（Before/After）と PDF を見せる [FACT:code src/live/LiveApp.tsx:37]。あわせて固定の説明スライド（/present）を全画面で見せる [FACT:code src/live/LiveApp.tsx:26]。

## 2. 利用者
| 利用者 | できること |
|---|---|
| 管理者（admin・有効） | スライド表示、ライブ提案の開始・回答・作り直し・削除・PDF [FACT:code functions/src/present/request.ts:53] |
| 開発者・お客様 | 画面に入れない（自分のホームへ戻す）[FACT:code src/live/LiveApp.tsx:41]。callable は permission-denied |
| 未ログイン | callable は unauthenticated [FACT:code functions/src/ai/authz.ts:26] |
| 外部 | 見込み客のサイト（取得先）、Anthropic（Claude）、Google Stitch |

権限の正は [`docs/system/permissions.md`](../../system/permissions.md)。ここに表を重複させない。

## 3. ユーザーストーリー
- US-01 管理者として、商談中に見込み客の今のページの URL を入れ、10 問に答えるだけで 3 案を見せたい。
- US-02 管理者として、サイトが無い見込み客には、種類・参考サイト 3 件・追加情報から 3 案を見せたい（新設）。
- US-03 管理者として、気に入った案を今のページと並べて見せ、PDF で渡したい。
- US-04 管理者として、商談後に提案データを消したい（残っても期限で消える）。

## 4. 機能要件
| ID | 要件 | 根拠 |
|---|---|---|
| FR-004-01 | /present で固定の説明スライドを全画面で出す（データは見本。ライブ提案とは連動しない）。背の低い画面（高さ 1000px 以下・幅 900px 以上）では文字・余白を段階的に小さくし、スライドが下で切れないようにする（2026-12-10 F6） | [FACT:code src/live/LiveShell.tsx:201] [FACT:code src/features/present/PresentPage.tsx:193] [FACT:code src/features/present/PresentPage.tsx:34] |
| FR-004-02 | スライドの「ライブ提案を始める」から /present/live へ進む（live のときだけボタンを出す） | [FACT:code src/features/present/PresentPage.tsx:646] |
| FR-004-03 | 段は はじめに → サイトの入力 → ヒアリング → AIが作成中 → ビフォーアフター → おわりに。「おわりに」へ進むのは提案データを削除した後だけ（ビフォーアフターに「次へ」は無い。2026-12-10） | [FACT:code src/features/present/live/presentLiveModel.ts:49] [FACT:code src/features/present/live/presentLiveModel.ts:142] |
| FR-004-04 | リニューアル: URL は必須（「URLなしで進める」は無い）。サーバーが今のページと CSS・画像を取得し、安全化した Before を保存 | [FACT:code functions/src/present/request.ts:171] |
| FR-004-05 | 新設: 種類（5 種）・参考サイトちょうど 3 件・追加情報 20〜4,000 字。参考サイトは色・書体の種類だけ使い、文章は保存しない。1 件も読めなければ refs-unreachable | [FACT:code functions/src/ai/shared/presentContract.ts:1085] [FACT:code functions/src/present/request.ts:134] |
| FR-004-06 | ヒアリングは要件 5 問＋デザイン 5 問（チップ＋自由記述 ≤300 字）。新設は一部の選択肢が違う | [FACT:code functions/src/ai/shared/presentContract.ts:313] [FACT:code functions/src/ai/shared/presentContract.ts:57] |
| FR-004-07 | 送信で「要件整理（Claude）」→ 3 案（Stitch で生成 → Claude でチェック）を並行で作る。各案の役割は 面影／中間／大胆 | [FACT:code functions/src/present/task.ts:3] [FACT:code functions/src/ai/shared/presentContract.ts:730] |
| FR-004-08 | 主の色とスタイルの補足（designPick）を回答と一緒に送れる | [FACT:code functions/src/present/request.ts:265] |
| FR-004-09 | 案を作り始めた後は回答を変えられない（同じ回答の再送は同じ結果、違う回答は answers-locked） | [FACT:code functions/src/present/request.ts:258] |
| FR-004-10 | 失敗した段・案だけを作り直せる（brief／失敗した案だけ。止まった段は lease 切れとして失敗にしてから） | [FACT:code functions/src/present/request.ts:318] |
| FR-004-11 | ビフォーアフターで案 1〜3 を選んで今のページと並べる。案は画像か、今のサイトの画像を入れた After HTML（スクリプトなしの iframe）で出す | [FACT:code src/features/present/live/LivePresentPage.tsx:258] |
| FR-004-11a | 選んでいる案の「改善ポイント」（新設は「この案のポイント」）を見出しの下に箇条書きで出す（最大 6 件）。項目は 狙い・構成・色・印象・写真・イラスト・必ず残す（新設は「載せる情報」）。AI は呼ばず、run に保存済みの値（回答・brief.mustKeep・designPick・siteStyle）だけで組む。材料が無い項目は出さない。PDF には入れない（2026-12-10） | [FACT:code src/features/present/live/presentLiveModel.ts:547] [FACT:code src/features/present/live/LiveSteps.tsx:645] |
| FR-004-11b | 「狙い」の行は 3 案共通。質問 r1（増やしたい行動）と r2（困りごと／実現したいこと。最大 2 つ）から 1 行を作る。「その他」と未知の選択肢は出さない（2026-12-10 ユーザー決定） | [FACT:code src/features/present/live/presentLiveModel.ts:526] [FACT:code src/features/present/live/presentLiveModel.ts:522] |
| FR-004-11c | 「構成」「色」の文は生成へ渡した方針の固定文（案1 面影／案2 中間／案3 大胆、色は案1 明るい・案2 深い色＋補色・案3 パステル）。できた画面を測った値ではない | [FACT:code src/features/present/live/presentLiveModel.ts:495] [FACT:code src/features/present/live/presentLiveModel.ts:509] |
| FR-004-11d | 各案の説明（AI の文）の先頭の「案1:」「【案1】」などは取り除いてから出す（画面と PDF の両方。「案1：案1:…」の重複を防ぐ。2026-12-10 F4） | [FACT:code src/features/present/live/presentLiveModel.ts:463] [FACT:code src/features/present/live/LiveSteps.tsx:640] [FACT:code src/features/present/live/presentLiveModel.ts:484] |
| FR-004-11e | ビフォーアフターの主ボタンは「スライドに戻る」。ビフォーアフター・おわりにから戻るとスライド「④ 制作 — サイト構成」（/present?slide=sitemap）を開く。それより前の段で戻るとスライドの先頭 | [FACT:code src/features/present/live/LiveSteps.tsx:702] [FACT:code src/features/present/slideLink.ts:31] |
| FR-004-12 | PDF は 3 案の After だけ（作れなかった案は飛ばす）。ブラウザの中で作る（サーバーへ送らない） | [FACT:code src/features/present/live/pdf/presentPdfDoc.ts:3] |
| FR-004-13 | 「提案データを削除して終了」（PDF 前は「保存せず削除」）で run と子を全部消す | [FACT:code src/features/present/live/LiveSteps.tsx:699] [FACT:code functions/src/present/delete.ts:26] |
| FR-004-14 | 「最近のライブ提案」: 自分の run を新しい順に**すべて**開き直せる（1 ページ 20 件・「もっと見る」で続き）。各行に「開く」と「削除」（確認あり）（0.68.0） | [FACT:code src/features/present/live/presentApi.ts listRecent] [FACT:code src/features/present/live/LiveSteps.tsx IntroStep] |
| FR-004-15 | 保存期間（PRESENT_RUN_TTL_HOURS。1〜72 時間、または `none`＝期限なし。本番は 2026-12-15 から `none`＝管理者が削除するまで残す）。時間を入れたときは過ぎた run が TTL と開始時の掃除で消える | [FACT:code functions/src/present/flags.ts parsePresentTtlHours] [FACT:code functions/.env.afro-cms-4a6ff] |
| FR-004-16 | /present は ?slide=<キー> で開くスライドを選べる（番号でなくキーで指す）。読んだら ?slide= を URL から消す（再読込では先頭）。知らないキーは先頭 | [FACT:code src/features/present/slideLink.ts:5] [FACT:code src/features/present/slideLink.ts:19] [FACT:code src/features/present/PresentPage.tsx:578] |
| FR-004-17 | ヒアリングを送ると（run が作成前のときだけ）、作成待ちの間に紹介動画（同じオリジンの mp4。約 3 分）をモーダルで流す。2 回流したら止める。動きを減らす設定では自動再生しない。いつでも閉じられ、作成は続く。案ができたら「N案ができました（結果を見る）」を出す。エラー・止まった段・案の失敗が出たら閉じ、閉じた後は開き直さない（2026-12-09 U8） | [FACT:code src/features/present/live/presentLiveModel.ts:841] [FACT:code src/features/present/live/presentLiveModel.ts:808] [FACT:code src/features/present/live/presentLiveModel.ts:819] [FACT:code src/features/present/live/presentLiveModel.ts:846] [FACT:code src/features/present/live/LivePresentPage.tsx:212] |

## 5. 業務ルール
| # | ルール | 根拠 |
|---|---|---|
| BR-01 | 費用の上限: 1 回 ¥1,000・月 ¥10,000（JST）・月の Stitch 呼び出し 300 回。AI を呼ぶ前に最悪値で予約し、超えるなら呼ばない | [FACT:code functions/src/ai/shared/presentContract.ts:15] |
| BR-02 | 開始は管理者 1 人あたり 1 時間 20 回まで（サイト取得の前に数える） | [FACT:code functions/src/present/request.ts:163] |
| BR-03 | 送信後の失敗・タイムアウトは最悪値で計上、送信前の失敗は戻す | [FACT:code functions/src/present/task.ts:715] |
| BR-04 | 動作モード PRESENT_AI_MODE: off（callable は feature-disabled）／ mock（架空データ・費用 0）／ on。本番は on | [FACT:code functions/src/present/flags.ts:3] [FACT:code functions/.env.afro-cms-4a6ff:16] |
| BR-05 | 同じ requestId の開始は同じ run を返す（二重押し） | [FACT:code functions/src/present/request.ts:76] |
| BR-06 | 上限の値の変更はユーザー確認事項 | [FACT:code functions/src/ai/shared/presentContract.ts:4] |

## 6. 例外・エラー
画面の文言は契約の PRESENT_ERROR_MESSAGES（種別のコードから決める。サーバーの文言・例外は出さない）[FACT:code functions/src/ai/shared/presentContract.ts:213]。

| 失敗 | 動き | 表示 |
|---|---|---|
| URL 不正・非公開アドレス・接続不可・15 秒超・HTML でない・大きすぎ・転送過多 | AI を呼ばない・費用なし・入力の段に留まる | url-* の文言 |
| 参考サイトが 1 件も読めない（新設） | run を作らない | refs-unreachable |
| 開始の回数超過 | 取得しない | rate-limited |
| 費用の上限 | その AI 呼び出しをしない・案は失敗。結果と PDF は使える | cap-run／cap-month／cap-stitch-month |
| Claude の要件整理の失敗・タイムアウト（150 秒） | run を failed（brief）。「もう一度」 | brief-failed／ai-timeout |
| Stitch の失敗（1 案 480 秒） | その案だけ失敗。1 つでもできれば ready、全部失敗なら failed | stitch-failed |
| AI チェックの失敗 | 案は隠さず ready（チェックだけ失敗） | check-failed |
| 段が止まった（lease 切れ） | retry の前に failed（lease-expired）、予約は最悪値で計上 | lease-expired |
| タスクを積めない | 段・案を failed（unavailable） | unavailable |
| 権限なし／機能 off／run が無い・他人の run | 拒否 | permission-denied／feature-disabled／not-found |
| 通信断 | 操作ボタンを止める。再接続で続きを表示 | offline |
| PDF 作成の失敗 | 「もう一度」。削除は確認つき | pdf-failed |

lease・タイムアウトの値は [FACT:code functions/src/ai/shared/presentContract.ts:41] [FACT:code functions/src/present/claude.ts:60]。

## 7. AI の利用
| 宛先 | 使う場面 | 送るもの | 送らないもの |
|---|---|---|---|
| Anthropic（モデル claude-sonnet-5-5・effort low） | 要件整理（brief）、各案のチェック | 今のページの要約（タイトル・見出し・本文 ≤12,000 字・redact 後）、回答（redact 後）、新設の追加情報（redact 後）、案の見える文字 ≤4,000 字 | URL・画像・生の HTML・管理者の情報 [INFERENCE: PLAN §3 の表とプロンプトの入力表から] |
| Google Stitch | 3 案の画面生成 | brief の項目、要約の一部 ≤6,000 字、色・書体の種類、見出し、designPick、新設は種類だけ | 新設の追加情報の原文 |

根拠: [FACT:code functions/src/present/claude.ts:56] [FACT:code functions/src/present/prompts.ts:6] [FACT:code functions/src/present/task.ts:695]。新設の入力欄の下に「AI（Anthropic・Google）へ送られる」注意書きを出す [FACT:code functions/src/ai/shared/presentContract.ts:1100]。個人情報の扱いの判断は [`docs/records/privacy-review.md`](../../records/privacy-review.md)。アートディレクションの段は無効（PRESENT_ART_DIRECTION=false）[FACT:code functions/src/present/task.ts:127]。「今のページの気づき」（analyze）は 2026-12-08 に廃止 [FACT:code functions/src/present/request.ts:188]。

## 8. 受け入れ基準（現状の動きから作成。これが意図した仕様かは [INFERENCE]）
| AC ID | 条件 | 種別 |
|---|---|---|
| AC-FEAT004-01 | 管理者が URL を入れると run が hearing で作られ、Before が保存される。同じ requestId は同じ run | 正常 |
| AC-FEAT004-02 | 回答を送ると brief → 3 案ができ、run は ready。mock では費用 0 | 正常 |
| AC-FEAT004-03 | 1 案が失敗しても他ができれば ready。作り直しは失敗した案だけ（attempt+1） | 異常 |
| AC-FEAT004-04 | 費用の予約が上限を超えると AI を呼ばずに cap-* | 異常 |
| AC-FEAT004-05 | 1 時間 21 回目の開始は rate-limited。サイト取得の前に数える | 異常 |
| AC-FEAT004-06 | 非管理者・他の管理者は拒否、mode off は feature-disabled | 権限 |
| AC-FEAT004-07 | run と子は作成者の管理者だけが読める。クライアントからは誰も書けない | 権限 |
| AC-FEAT004-08 | 案を作り始めた後の違う回答は answers-locked、同じ回答は同じ gen | 異常 |
| AC-FEAT004-09 | lease 切れの段は retry で failed（lease-expired）になり、予約は最悪値で計上 | 異常 |
| AC-FEAT004-10 | 削除で run と子が消え、open の予約は最悪値で計上（返金しない） | 正常 |
| AC-FEAT004-11 | PDF は作れた案の After だけを案 1→3 の順に入れる | 正常 |
| AC-FEAT004-12 | URL のエラーは入力の段に留まり、AI を呼ばない | 異常 |
| AC-FEAT004-13 | 新設: 参考 3 件のうち 1 件以上読めれば進む。全滅は refs-unreachable。追加情報は redact 後だけ保存 | 正常／異常 |
| AC-FEAT004-14 | Before・After は script を動かさない iframe（CSP つき）で出す | セキュリティ |
| AC-FEAT004-15 | mode on のデプロイは、Secret・TTL 5 件 ACTIVE・費用 params・法務の行がそろわないと止まる | 運用 |
| AC-FEAT004-16 | 案を選ぶと改善ポイントが切り替わる。リニューアルの案1 は「構成を変えた」と書かない。新設は「今の」を使わず見出しが「この案のポイント」。材料が無い項目は出さない。PDF の入力は変わらない | 正常 |
| AC-FEAT004-17 | 「狙い」は r1 の行動と r2 の困りごとから 1 行。「その他」は出さない | 正常 |
| AC-FEAT004-18 | 説明の先頭の「案N」ラベルは取る。「案1は…」のような文の一部は取らない。取った後が空なら元の文字 | 正常 |
| AC-FEAT004-19 | ビフォーアフター・おわりにの「スライドに戻る」で /present?slide=sitemap が開き、URL から ?slide= が消える | 正常 |
| AC-FEAT004-20 | 紹介動画は作成前の run への送信でだけ開き、2 回で止まる。エラー・止まった段・案の失敗で閉じる | 正常／異常 |

## 9. 計画メモとのずれ（コードが正）
- PDF の中身: 計画 AC6 は表紙・要約・気づき等を含む → 今は 3 案の After だけ（2026-12-08 ユーザー決定とコメント）[FACT:code src/features/present/live/pdf/presentPdfDoc.ts:3]
- 費用の表示（計画 AC11「今回 ¥x / 今月 ¥y」）: 通信口 watchMonthUsage はあるが、画面からの呼び出しは 0 件（grep 確認）[OPEN Q-300]
- CSS の取得: 計画「同じホストの CSS ≤5 本・@import を追わない」→ 今は別ホストも・@import 1 段・15 本まで [FACT:code functions/src/ai/shared/presentContract.ts:83]
- 「URLなしで進める」: 計画 AC13 にあるが 0.57.2 で廃止。ただしエラー文言 url-unreachable 等に「URLなしで進める」の案内が残る（画面は別の文言 liveErrorMessage を使う）[FACT:code functions/src/ai/shared/presentContract.ts:216]
- 3 案の画面: 計画 §15 は画像だけ → 0.58.0 から After HTML も iframe で出す [FACT:code src/features/present/live/pdf/presentPdfDoc.ts:4]
- 改善ポイントの固定文（構成・色）は、サーバーのプロンプト側の設定 STC_VARIANT_PALETTES_DEFAULT を戻すと食い違う。今はコードの注記で人が合わせる運用 [FACT:code src/features/present/live/presentLiveModel.ts:507] [OPEN Q-600]

## 未決定事項
| Q-ID | 種別 | 質問 | 選択肢と推奨 | 根拠 |
|---|---|---|---|---|
| Q-300 | IMPORTANT | 生成中の費用表示（今回・今月の円）を画面に出すか | A 出す（計画 AC11 どおり）／B 出さない（今の動き）。推奨 A（上限で止まったとき理由が分かる） | watchMonthUsage の利用 0 件 |
| Q-301 | NON-BLOCKING | 契約の url-* 文言に残る「URLなしで進める」を消すか | A 契約の文言を直す（推奨）／B そのまま | 画面は別文言で回避している |
| Q-302 | IMPORTANT | 見込み客サイトの画像を取得して Before に埋め込み保存する（2026-12-15 から期限なし。管理者が削除するまで）ことの説明・同意の要否 | A プライバシー記録に追記して説明文を出す（推奨）／B 今のまま | 計画 §3 は「画像は送らない」だが取得・保存はしている（site.ts） |
| Q-600 | NON-BLOCKING | 改善ポイントの固定文とサーバーの配色・役割の設定の食い違いを、テストで自動検知するか | A 両方の版をテストで照合（推奨）／B 今のまま注記で運用 | presentLiveModel.ts:507 の注記 |
| Q-303 | NON-BLOCKING | 上限値（¥1,000／¥10,000／300 回／20 回）を正式値として承認するか | 承認／変更 | presentContract.ts の注記「変更はユーザー確認」 |

## 変更履歴
| 日付 | 版 | 変更（節） | 理由 | PR | 承認者 |
|---|---|---|---|---|---|
| 2026-12-09 | 0.1.0 | 初版（現状調査） | 正式資料化 | | |
| 2026-12-10 | 0.2.0 | §4 FR-004-01/03/11a〜e/16/17、§8 AC-16〜20、§9 追記、行番号の更新 | 2093672 以降の変更（改善ポイント・狙い・F4/F6・スライドへ戻る・紹介動画）を反映 | | |
