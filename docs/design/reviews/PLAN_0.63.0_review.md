# PLAN 0.63.0 レビュー（要件の抜け・実現性）— requirements-architect

- 対象: `docs/design/PLAN_0.63.0_NEW_SITE.md`（ブランチ feat/present-new-site）
- レビュー日: 2026-12-08 ／ 観点: 要件の矛盾・抜け・例外漏れ、新設でフィールドを使い回したときのプロンプトの意味、「変更しない部分」の妥当性
- 判定: **REJECT（計画の書き直しで解消できる。1 回の改訂で再レビュー）**
  - BLOCKER 1 件（新設での 3 案の役割が未定義で、AC5 と矛盾する指示文が出る）。HIGH 7 件。いずれもコードを書く前に計画の文で決められる
  - ユーザー確認が要るのは B-1 の既定案の承認と、§6 の外部 AI 送信の告知の文言だけ（PM 経由）

根拠のラベル: [FACT] = この worktree のコードで確認（file:line）／ [INFERENCE] = コードから推定

---

## BLOCKER

### B-1 新設では 3 案の「役割」が決まっておらず、案1 が参考サイトの模倣になる（AC5・AC7 と矛盾）
- [FACT] `functions/src/present/prompts.ts:266-271` の ROLE_EN: 案1 resemble = 「今のページの見た目（色・書体・全体の印象）を残し、同じサイトだと分かるようにする」。案2 middle = 「今のページの色と雰囲気を残す」
- [FACT] `prompts.ts:348-350`: 案1 の色は **brandColor・colorPolicy を見ず**、siteStyle があれば `Use the current page's colors exactly` になる。`prompts.ts:356`: 案1・案2 は「今のページに似た書体」
- [FACT] `prompts.ts:359-360` と `task.ts:645`: 案1 は currentSections（見出し）を `Keep the current section order exactly` で Stitch へ送る。計画 §4.2 は new で「referenceOutline を参考の構成として渡すか空」と未決
- [FACT] `prompts.ts:181`（BRIEF_SYSTEM の directions）と `prompts.ts:412`（ART_SYSTEM）も「案1 = 今の見た目を残して整える／案2 = 色と雰囲気を残す」で固定
- 計画のとおり siteStyle に参考サイトの値を入れると、新設の案1 は **他社サイトの色を hex のまま・書体の種類・見出しの順まで写した案**になる。AC5「色と書体の**傾向**・見出しの**構成**だけ使う」と矛盾し、d2 で「新しく決める」を選んでも案1 は参考の色のまま（AC7 の回答が効かない）
- 直し方（計画へ書く）: kind='new' の役割表を別に定義する。既定案:
  - 案1 = 「参考サイトの傾向に寄せる」（d2=keep のときだけ参考の色を `tints and shades` 可の範囲で使う。d2=change なら CALM_PALETTE / brandColor）
  - 案2 = 「サイトの種類の定番構成で、印象（d1）を優先」
  - 案3 = 今と同じ（大胆・Mood 行）
  - 見出し: **Stitch へは参考サイトの見出しを送らない**（currentSections = []、`sectionsLine` は brief.sections）。参考の見出しは brief（Claude）へ「構成の参考。固有名詞・文言を写さない」として渡すだけ
  - ROLE_EN・BRIEF_SYSTEM の directions 文・ART_SYSTEM の役割行を kind で切り替える（`presentVariantRole` は index→role のまま、文を差し替える）
  - 役割の既定案は PM 経由でユーザーへ 1 行確認（デザインの方向性＝重要 UX）

---

## HIGH

### H-1 r2・d2 の選択肢を kind で変えると、ラベルを PRESENT_QUESTIONS から引く箇所が全部ずれる
- [FACT] `prompts.ts:125-126` answersForPrompt は PRESENT_QUESTIONS 固定で `presentAnswerText` → 新設の r2 の新しい選択肢 id はラベルが引けず **空文字になり brief へ送られない**。d2 は「残す／変えてよい」のラベルで送られる
- [FACT] `prompts.ts:163` QUESTION_LIST（BRIEF_SYSTEM に埋め込み）は「今のページの困りごとは？」「今の色を残しますか？」のまま
- [FACT] `src/features/present/live/pdf/presentPdfDoc.ts:141-142` PDF のヒアリング要約も PRESENT_QUESTIONS 固定
- [FACT] `src/features/present/live/presentLiveModel.ts:261`（questionsOf）・`:287`（未回答数）も固定
- [FACT] `functions/src/present/request.ts:186` submit は run を読む**前**に `validateAnswers(input.answers)` を呼ぶ → kind を渡すには run を先に読む（または tx 内で検査）必要がある
- 直し方: `presentQuestionsFor(kind)` を上の 5 箇所すべてに通す。BRIEF_SYSTEM は kind ごとに 2 本（文字列定数を 2 つ）。submit は run を読んでから kind 付きで検査（kind 不明＝renewal）。r2 の新しい選択肢 id を計画に明記（例 `awareness / more-actions / trust / mobile / other`。既存 id を別の意味で使い回さない）。AC7「ID・回答の形は変えない」は「**問いの ID** と回答の形は変えない。r2 の選択肢 id は新設用を足す」に直す
- テスト: renewal の選択肢 id を new の run に送ると bad-answers（逆も）

### H-2 AC9「After 3 案は今と同じ」は、計画のままでは成り立たない（After がスクリーンショット表示に落ちる）
- [FACT] `src/features/present/live/afterImages.ts:236-237` afterSrcDoc は beforeHtml・beforeImages が無いと null（＝スクリーンショット表示）。`:297` hasAfterParts も同じ。`LiveSteps.tsx:239,255,273` がこれで「操作して見る」等の可否を決める
- 新設は Before HTML・beforeImages を保存しない（計画 §4.2）ので、新設の After は常にスクリーンショットになり、リニューアルの HTML 表示（動き・全画面）と品質が揃わない（「ライブ＝制作と同等品質」のメモにも反する）
- [FACT] サーバー側は `afterHtml.ts:539` で beforeImages null を [] として After HTML を作れる
- 直し方: 画面側 afterSrcDoc / hasAfterParts に「kind='new'（beforeHtml・beforeImages が無い）なら画像の枠は全部プレースホルダーで HTML を出す」分岐を足す。これは §5 の「afterHtml の生成は変えない」とは別の、**画面の afterImages.ts の変更**として計画に入れる。AC9 に「After は HTML 表示（画像は置き場所の表示）」と書く

### H-3 PDF は「今と同じ・触らない」と宣言しているが、新設では誤った文言のまま顧客に渡る
- [FACT] `presentPdfDoc.ts:149-151` 「今のページの気づき」ページ（insights [] → 「AIの分析結果はありません」）と「今のページ」カード（title = サイト種類ラベル・見出しなし → 「見出しは取得できませんでした」）
- [FACT] `presentPdfDoc.ts:169-171` 「Before（今のページ）」、`:129` 表紙のサイト名、`:199` ファイル名 `ライブ提案_URLなし_…`
- [FACT] `LiveSteps.tsx:480` PDF の段の「PDFのBeforeに使います（スクリーンショット）」も新設では意味がない（§5 で触らないと宣言した範囲）
- 直し方: feat/present-pdf-after-only の確定内容を先に確認し、(a) その枝が Before・気づきのページを消すならマージ後に kind 分岐を最小で足す、(b) 消さないなら新設は「参考サイト（ホスト名の一覧）」「サイトの種類」に差し替え・気づきページを出さない・ファイル名を `ライブ提案_新設-{種類}_日付` にする。§5 の宣言から PDF を外し、AC に PDF の新設表示を足す。順番（どちらの枝を先にマージするか）を計画に書く

### H-4 追加情報（最大 4,000 字・顧客の非公開情報）が Stitch（Google）と Claude へ送られる。データの性質が変わるのに告知・確認が無い
- [FACT] `prompts.ts:233` の方針は「Stitch へは redact 済み outline の一部だけ。自由記述の原文は入れない」。計画は info を outline.body に入れるので `task.ts:641` outlineText 経由で Stitch の `<content>` に入る（`prompts.ts:394`）
- 今までの outline は**公開済みの Web ページ**の文字だった。新設の info は営業が貼る**未公開の求人条件・製品情報・担当者名**になりうる。redactText は連絡先を伏せるが人名・社外秘は伏せない [INFERENCE]
- CLAUDE.md 9「ユーザー入力を確認なしに外部 AI へ送る」に当たる。規模判定の Personal Data 要因にも当たる
- 直し方: 入力欄の下に送信先の告知（「入力内容はデザイン作成のため AI（Anthropic・Google）へ送られます。個人名・社外秘は入れないでください」）を AC に足す。security-engineer の確認を Phase A にも入れる（計画は Phase B だけ）。規模は lead-architect が L→XL 引き上げを再判定

### H-5 デプロイ順を誤ると、古いサーバーが newSite を黙って捨て「材料なしの run」を作り AI 費用を使う
- [FACT] `presentContract.ts:968-971` isStartPresentRunInput は余分なキーを拒否しない。`request.ts:127,146` は url=null なら outline null・insights [] で run を作る
- 新しい画面＋古い functions の組み合わせ（Hosting 先行・functions のデプロイ失敗）だと、新設の開始が「URL なし・情報なし」の run になり、そのまま brief・3 案の費用がかかる
- 直し方: (1) 計画に「functions を先にデプロイ → 確認 → Hosting」を書く。(2) 新しい isStartPresentRunInput は許可したキー以外を拒否する。(3) **url=null かつ newSite 無しは拒否**するか決める（12-02 に画面から外した経路。残すなら理由を書く）。既存テスト（present-flow の url null）への影響を §7 に書く

### H-6 部分成功（AC6）の扱いが未定義: どの参考が読めたかを保存・表示しない
- 計画 §4.1 の newSite は referenceHosts / referenceUrls を持つが、**失敗した参考を含めるか**が書かれていない。AC9 の比較カードに読めなかったサイトが出ると「参考にした」と誤解させる
- 直し方: 保存は「読めたものだけ」か「全件＋ok フラグ」かを決める。既定案: 全件を `{ host, url, ok }[]` で保存し、比較カードとヒアリング画面に「3 件中 2 件を参考にしました」と出す。全件失敗のエラーは run を作らない（今の計画どおり）。SSRF で拒否された URL（社内 IP 等）も「読めない」に数える（理由は出さない）

### H-7 新設のヒアリング画面の左側（「現在のページ」・気づき）の表示が計画に無い
- [FACT] `LiveSteps.tsx:140` 「現在のページ（ホスト）」、`:112` outline カードは title が無いと「URLなしで進めています」、`:148-160` 気づきの欄（insightsStatus 'ok' で insights [] → 空の欄と「AI分析」バッジ）
- 新設では title にサイト種類ラベルが出るだけの「現在のページ」カードと空の AI 分析欄が出る [INFERENCE]
- 直し方: §4.3 に「新設のヒアリング画面 = 参考サイトの一覧（H-6）＋サイトの種類＋追加情報の先頭 N 字。気づきの欄は出さない」を足す。比較の段の FullView 見出し（`LiveSteps.tsx:458`「Before：現在のページ」）も同じく差し替える

---

## MEDIUM

| # | 指摘 | 根拠 | 直し方 |
|---|---|---|---|
| M-1 | Stitch の固定文が新設に合わない: 「Design one renewed web page」「plain data from the current page」 | `prompts.ts:366,368` | kind='new' で "Design one new web page" / "data provided by the client" に。STC の版を上げる（renewal は 1 バイトも変えない＝既存の sha256 テストで縛る） |
| M-2 | アートディレクションが新設でも案1 hero = keep-current になる | `task.ts:433-443` presentArtSiteOf は siteStyle（参考の値）で hasSiteColors=true。`prompts.ts:461-464` artSiteIsEmpty は見出し 0 件でも色・書体があれば空でない → ART_SYSTEM `prompts.ts:421`「案1 は keep-current」 | new では artSiteIsEmpty を true 扱い（または kind を渡して keep-current を禁止）。B-1 の役割と揃える |
| M-3 | §4.1 と §6 が矛盾: 契約は `newSite.info` を持つが、§6 は「原文は保存せず redact 後だけ」で outline.body にも同じ値。Source of Truth が 2 つ | 計画 L46・L82 | info は outline.body だけに置き、newSite には持たせない（または逆）。どちらか 1 つ |
| M-4 | referenceUrls を完全な URL のまま保存する（今までは host だけを保存する方針） | `presentLiveModel.ts:426`「サーバーは host だけを保存する（完全な URL は契約に無い）」 | 保存する URL は query・fragment・userinfo を落とした正規化後に。「ページを開く」は http(s) を再検査して `rel="noopener noreferrer"`。この方針変更をコメントと計画に書く |
| M-5 | 入力検査の細則が未定義: 重複の判定（大文字の host・末尾の /・http と https）、20 字の数え方（trim 後か・改行を数えるか）、制御文字・bidi 文字、全角スペースだけの入力 | AC3・AC4 | 共有関数 `validateNewSiteInput` の仕様として「URL は `new URL()` の正規化後の href で重複判定」「info は trim 後のコードポイント数・CONTROL（`presentContract.ts:380`）を拒否・改行可」を計画に書き、境界値（19/20/4000/4001 字、0/1/3/4 件、同じ URL の大小違い）を §7 の unit に足す |
| M-6 | 参考サイトに色が取れなかった（全件 siteStyle null）ときに d2「参考サイトの色に寄せますか？」を聞くのは意味が無い | `validateBrief` `claude.ts:154-155`（keep → CALM_PALETTE に落ちる） | siteStyle が無い run では d2 の文言を「色の希望は？」系にするか、寄せる＝keep でも落ち着いた配色になる旨を画面に出す。既定: 選択肢はそのまま・補足文を出す |
| M-7 | 参考サイトの**見出し**を Claude へ送ると、他社の社名・商品名が brief.sections / mustKeep 経由で 3 案に入りうる。check は数字・連絡先しか見ない | `claude.ts:320-341` validateCheck | BRIEF_SYSTEM（new）に「参考サイトの固有名詞・文言を使わない」。参考の見出しは brief へも件数・種類（「会社概要」「募集要項」等の一般語）に限るか、見出しを送らず siteType の定番構成を使う方が安全 |
| M-8 | 1 回の開始で参考 3 件を並行取得する負荷: callable は 60 秒・512MiB | `functions/src/present/index.ts:84`、`site.ts:157`（1 件 15 秒） | images:false で画像を取らないなら足りる [INFERENCE]。CSS の取得は残るので「3 件並行でメモリの最悪値」を一行見積もって §4.2 に書く |
| M-9 | 法規制の候補が未列挙（結論は出さない） | — | `LEGAL_REVIEW_BRIEF` へ起票: 参考サイトの見た目の模倣（著作権・不正競争防止法の商品等表示/形態）、追加情報の外部 AI 送信（個人情報保護法の委託・越境）、採用ページの求人表示（職業安定法の求人情報の的確表示。給与等を作らない規則は `prompts.ts:335-336` で既にある）、製品ページの表示（景品表示法） |

## LOW

| # | 指摘 | 直し方 |
|---|---|---|
| L-1 | 同じ requestId で入力が違う再送は、前の run を返す（`request.ts:113-114`）。今の URL でも同じ挙動 | 画面は押下ごとに requestId を作り直している（`LivePresentPage.tsx:179`）ので実害は小さい。計画に「既存どおり」と 1 行 |
| L-2 | r4「必ず残す・載せたい情報は？」・紹介文「今のページから、その場で3つのデザイン案を」（`presentLiveModel.ts:516`）・削除の注記（`:520`）の「今のページ」 | 新設では文言を差し替えるか、両方に通じる文に |
| L-3 | Phase B（ファイル取り込み・新しい callable）を「同じブランチで」は、12-17 期限と security レビューの重さに対して範囲が広い | Phase B は別の計画・別レビューに分ける（計画 §8 を「別計画」に） |
| L-4 | retry('analyze') は新設 run では insightsStatus 'ok' のため bad-state（`request.ts:245`）。画面の止まり検出も pending のときだけ（`presentLiveModel.ts:211`） | 問題なし。テストに「new の run へ analyze の retry → bad-state」を 1 件足すだけ |

---

## 質問への回答の要約

1. **AC の矛盾・例外漏れ**: AC9 は H-2・H-3 で成り立たない。AC5 は B-1 で成り立たない。AC7 は H-1（ラベル参照 5 箇所と submit の検査順）。AC6 は部分成功の保存・表示が未定義（H-6）。retry('analyze')・最近の run を開き直す・requestId の冪等は既存のままで問題なし（L-1・L-4）。ただし url=null・newSite 無しの扱いとデプロイ順（H-5）は決める必要がある
2. **siteStyle・outline の使い回しで誤るプロンプトの箇所**: `prompts.ts:266-271`（役割）、`:348-356`（案1 は今の色を exactly・書体）、`:359-360`（見出しの順を exactly）、`:366-368`（renewed・current page）、`:181`（brief の役割）、`:163`（質問文）、`:125`（回答ラベル）、`:412,421` と `task.ts:433-443`・`prompts.ts:461`（アートディレクション）。outline.body を Stitch の `<content>` に入れること自体は意味として通る（載せる内容）が、H-4 の外部送信の扱いが変わる
3. **「変更しない部分」で実は変える必要があるもの**: PDF（`presentPdfDoc.ts:129,141-151,169-171,199` と `LiveSteps.tsx:480`）、After の表示（`afterImages.ts:236-237,297`）、「デザイン生成の部品は共通のまま」（役割・色・ART の文は kind で分岐が必要）、submit の検査順（`request.ts:186`）。cost.ts・Rules・fetch.ts は変えなくてよい

## Requirement Review 依頼

| Reviewer | 観点 | 判定 | 理由 |
|---|---|---|---|
| product-manager | B-1 の新設の 3 案の役割の既定案・H-6 の部分成功の表示・H-4 の告知文 | （未判定。PM が記入） | |
| lead-architect | H-2・H-3 を §5 から外す判断、PDF の枝との順番、規模の再判定（H-4） | （未判定。lead が記入） | |

---

## Re-review 1（2026-12-08・改訂 @d0cc6b3・feat/present-pdf-after-only a930a1b の上）

**判定: APPROVE WITH CONDITIONS**（BLOCKER 0・HIGH 0。下の条件は実装後に確認する）

| 指摘 | 状態 | 根拠（改訂版の計画の行） |
|---|---|---|
| B-1 新設の役割 | 解消 | §4.3 の役割表（案1 は参考の primary を「近い色」として・"exactly" にしない・d2=keep かつ styleFound のときだけ／案3 は参考の色を使わない）、AC5（見出し・文章は保存も送信もしない）、§4.2 の Stitch で currentSections は空。役割は SAFE ASSUMPTION として明記 |
| H-1 設問のラベル | 解消 | AC7（r2 の新しい選択肢 id を明記・「質問 ID」は不変）、§4.1 presentQuestionsFor / validateAnswers(kind)、§4.2 submit の検査順の並べ替え、§4.4 で L261・L287 |
| H-2 After の表示 | 判断で閉じた | AC9・§9: 新設は Stitch のスクリーンショット表示（画面と PDF で同じ）。lead の判断として受け入れる。§5 の「afterImages を変えない」と矛盾しない |
| H-3 PDF | 解消 | after-only の枝の上に載せ替え。[FACT] 今の `presentPdfDoc.ts` には設問・気づき・Before のページが無い（grep の結果は `:190` のファイル名だけ）。ファイル名は AC10 で対応 |
| H-4 外部 AI への送信 | 解消 | AC4 の注意書き、§4.2「追加情報の原文は Stitch へ送らない」、規模 XL、実装後に security の確認 |
| H-5 デプロイ順・キー | 解消 | AC12（functions を先・未知のキーを拒否）。url:null・newSite なしは §3 で「今まで通り受け付ける」と明示（判断として受け入れる） |
| H-6 部分成功 | 解消 | AC6（2/3 件の表示）、§4.1 references `{host,url,ok}[]`・styleFound |
| H-7 ヒアリング画面の左側 | 解消 | AC10（種類・参考一覧・冒頭 120 字・気づきカードは出さない・全画面の見出しも） |
| M-1〜M-8 | 解消 | M-1 は §4.2 STITCH、M-2 は §4.2 ART、M-3 は §6（info は 1 か所）、M-4 は §6・§4.4（origin+pathname・noopener）、M-5 は AC3・AC4・§7、M-6 は AC7 の補足文、M-7 は AC5（見出しを送らない）、M-8 は §4.2 の見積り。M-9 は §8 に候補を列挙（BRIEF への起票は PM） |

### 実装後に確認する条件（新しい指摘。いずれも MEDIUM 以下）

1. **MEDIUM（品質）**: 追加情報の原文を Stitch へ送らないので、Stitch が受け取る「載せる内容」は brief の summary（≤240 字）・mustKeep（8 件 × 48 字）・sections だけになり、`<content>` は空になる（[FACT] `task.ts:641` の outlineText は outline=null で ''）。採用ページの募集要項のように中身の多い入力が薄い案になりうる。L1 の画面確認で、求人の概要（数百字）を入れた run の 3 案に主な項目が出るかを見る。足りなければ brief の mustKeep の件数・字数を new だけ増やす（Stitch へ送るのは検査済みの brief 項目のまま）
2. **LOW（計画の古い記述）**: §4.4「PDF の設問ラベル（L141 付近）」は、載せ替え後のコードには無い（[FACT] grep で 0 件）。この記述は削るだけでよい
3. **LOW（実装後に確認）**: ROLE_EN（`prompts.ts:266-271`）・BRIEF_SYSTEM の directions（`:181`）の文を new 用に差し替えること。§4.3 の表だけでは Stitch の「Role for this variant」の行の英文が決まっていない。§7 の「prompts new に役割表」のテストで縛る
4. **確認の条件**: check の knownText は outline=null のため newSite.info だけが根拠になる（§4.2）。test「info にある数字は unknownFacts にならない／無い数字はなる」を 1 件
