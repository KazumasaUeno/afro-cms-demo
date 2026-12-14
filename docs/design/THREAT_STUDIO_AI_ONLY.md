# 脅威分析（設計段階）: スタジオを AI 3 案だけにし、お客様へ AI 案を見せて承認に使う（段階 2 の前倒し）

- **Status: DRAFT r1（設計段階の脅威モデル。Plan Review の入力）**。作成 2026-12-13 / security-engineer（skill: reviewing-security の設計段階）。コードは変更していない
- 入力: `REQ_STUDIO_AI_ONLY.md`（§1.1 はユーザーの決定＝FINAL）、`THREAT_STUDIO_AI_DESIGN.md`（以下 THREAT-1。T-09 / C-09d の「段階 2 の前の別の脅威分析」がこの文書）、`AI_SEND_REDACTION_POLICY.md`
- 対象: worktree wt-studio-only（HEAD 7b0b3a5）。本番 Firestore・GCP・Secret Manager は読んでいない（リポジトリ外は §7 で「未確認」）
- 判定: **APPROVED WITH CONDITIONS（設計）**。§3 の BLOCKER 2 件・HIGH 6 件の統制（SO-SEC-xx）が Plan に入り、§4 のテストが qa-engineer へ渡ること、§6 の法務の記録がユーザーの判断で更新されることが条件。**§6 の記録が無いまま、お客様へ AI 版を出す設定・許可リストを外す設定を本番へ出さない**
- ラベル: [FACT]（確認方法つき）/ [INFERENCE] / [UNKNOWN] / [DECISION]
- THREAT-1 の T-01〜T-16 と統制 C-xx は**引き続き有効**（この文書は差分だけを書く）

---

## 1. 確認した事実（この分析の根拠）

| # | 事実 | 確認方法 |
|---|---|---|
| F-1 | `PRESENT_AFTER_CSP` = `default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'`（script 不可・外部通信不可） | `src/shared/ai/presentContract.ts:650-651` |
| F-2 | `frameAttrs` は `sandbox=FRAME_SANDBOX[kind]`（before / after とも `""`）・`srcDoc=frameSrcDoc(html)`（DOCTYPE の直後に CSP meta を差し込む）・`referrerPolicy=no-referrer`・`loading=lazy` | `src/features/present/live/presentLiveModel.ts:386-412` |
| F-3 | スタジオの案の表示は `frameAttrs('after', …)` と `FRAME_SANDBOX.after` をそのまま使う（`STUDIO_AI_FRAME_SANDBOX`） | `src/features/studioAi/studioAiUi.ts:9,476-482`、`StudioAiSectionView.tsx:56` |
| F-4 | スタジオは保存された案を**表示の前に毎回** `validateStudioSavedVariant`（形・≤300KB・bytes 一致・`htmlSha256` 一致・`checkStudioAiHtml`）＋ `studioAiHtmlRenderable`（`<script` なし）で検査し、通らない案は出さない | `src/live/LiveStudioAiSection.tsx:81-112` |
| F-5 | `checkStudioAiHtml` が拒否するもの: script・on* 属性・読めない `<`（コメント・CDATA を含む）・iframe/frame/object/embed/applet/base/link・`http-equiv` が CSP 以外の meta（refresh 等）・URL 属性（src/srcset/href/action/formaction/poster/data/xlink:href/background/ping）の外部 URL と `javascript:`・style の外部 `url()`/`@import`・CSP meta 文字列の欠落。**許すもの**: `#`・空・`data:,`・`data:image/*`（SVG を含む） | `src/shared/ai/studioAiSaved.ts:18-79` |
| F-6 | **見ていない属性がある**: SVG の `<animate>`/`<set>` の `values`/`to`/`from`/`attributeName`（href を書き換えうる）。`<form>`・`<input>` 自体は拒否しない（CSP `form-action 'none'` 頼み） | `studioAiSaved.ts:20-21`（`BAD_TAGS`・`URL_ATTRS` の一覧） |
| F-7 | live（ポータルを含む同じ SPA [INFERENCE: `vite.config.ts` が index.html に一律で入れる]）の親 CSP は `frame-src 'none'`・`img-src 'self' data: blob:`・`form-action 'self'`。hosting は `X-Frame-Options: DENY`・`frame-ancestors 'none'` | `vite.config.ts:39-53`、`firebase.json:21-26` |
| F-8 | PDF の描画 iframe は `sandbox="allow-same-origin"`（script なしが前提。コメントに「allow-scripts を足すと Critical」）。present の PDF は After を `afterSrcDoc → shownAfterView → frameSrcDoc` で入れる | `src/features/present/live/pdf/presentPdfRender.ts:12-13,48,114`、`presentPdfDoc.ts:4,76-84` |
| F-9 | 生成時にリンクを無効化する `neutralizeLinks`（`<a>`/`<area>` の href → `#`、action/formaction/ping を削除）。**SVG の `<a xlink:href>` は対象外**（検査 F-5 側で外部 URL として拒否される） | `functions/src/studioAi/page.ts:56-61` |
| F-10 | **スタジオの送信経路に既知名マスク（U-2）が無い**。`redactForAi` は `redactText → stripBareDomains → 上限` だけ。`maskKnownNames`/`collectKnownNames` は `functions/src/studioAi/` に 0 件。除去の方針は「デザイン経路の U-2 は `on` の前に必須」 | `functions/src/studioAi/page.ts:13-16`、Grep 2026-12-13、`AI_SEND_REDACTION_POLICY.md:13,94,110` |
| F-11 | 生成可否は `mode === 'internal' && allowlist.includes(pid)` だけ。worker の Secret は `internal` のときだけ結び付く | `functions/src/studioAi/flags.ts:25`、`functions/src/studioAi/index.ts:28` |
| F-12 | deploy の関門: `STUDIO_AI_MODE=on` は「段階 1 では出せない」で throw。`internal` は `AI-SCOPE: design-studio`・許可リスト空でない・費用 params・Secret 2 本の有効な版・削除の配線を要求 | `scripts/deploy-firebase.mjs:558-565,633-653` |
| F-13 | 法務の記録 §3（`AI-SCOPE: design-studio`）は「段階 1・お客様に見せない・許可リストの案件だけ」。**段階 2 は範囲外で別の判断が要る** | `docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md:36-60` |
| F-14 | Rules: `studioAi*` はお客様の分岐なし（admin・担当だけ。本文 `studioAiParts`・予約は admin だけ）。`designVersions/{vid}` はお客様が **get だけ**、`dsgnVerVisible`（requested/approved の今の版か前回承認の版）。list は admin・担当だけ。書き込みは全員 false | `firestore.rules:502-533,575-595` |
| F-15 | `assertDesignEditor` は admin（担当外も）か担当の開発者・archived 不可。**協力会社の判定がサーバーに無い** | `functions/src/design/common.ts:134`、THREAT-1 S-2 |
| F-16 | 承認の TX は contentHash 一致・variant ∈ 版.offered・サイトマップ版一致を確認し、承認記録を 1 TX で作る | `REQ_STUDIO_AI_ONLY.md` G-5（`functions/src/design/transition.ts:8-11,142-150`） |

## 2. 資産・信頼境界・クライアントが決められる値（差分）

**新しい資産**: お客様に見せる AI 版（承認の対象＝契約上のデザインの合意。NC-SO-5）／承認の記録の完全性（後工程の関門）／お客様のブラウザのセッション（承認できる主体）。
**新しい境界**: ⑥ studioAiVariants（社内）→ AI 版（お客様に見える）への**写し**（サーバー）⑦ Firestore → **お客様**の iframe（ポータル）・PDF ⑧ 承認の callable（依頼・取り下げ・代理承認・下書きに戻す・承認）。

**クライアントが決められる値の一覧**（すべて「指定」だけ。権限・金額・送信先・安全判定に使わない）:

| 値 | 出所 | 使ってよい用途 | 使ってはならない用途 |
|---|---|---|---|
| `projectId` | staff・お客様のブラウザ | 対象の指定（TX で案件・役割・担当・所属を読み直す） | 権限の根拠 |
| `variant`（承認の案） | お客様・admin | 選択（版の offered の中だけ） | 版に無い案・HTML の指定 |
| `revision`（期待する版の番号）・`contentHash` | ブラウザ | 古さの検出（サーバーの値と不一致なら拒否） | 版の中身の指定 |
| 取り下げ・下書きに戻す・代理承認の理由（自由文） | staff | 表示用の文字（長さ上限・React の文字として出す） | HTML として描画 |
| pageKey の一覧・HTML | — | **受け取らない**（サーバーが印と studioAiVariants から組む。REQ §7） | — |

「該当なし」の確認: 金額・率・送信先をクライアントから受け取る設計は REQ_STUDIO_AI_ONLY に無い。協力会社か否か（`affiliation`）は `accounts` のサーバー値で判定する（token の custom claim・入力では判定しない）。

## 3. 脅威と統制（SO-T-xx ↔ SO-TEST-xx は 1:1。§4）

重大度: BLOCKER（本番に出す前に必須・設計の前提）/ HIGH / MEDIUM / LOW。

| ID | 脅威 | 重大度 | 必要な統制（テストできる条件） |
|---|---|---|---|
| **SO-T-01** | **保存型 XSS（お客様のポータル）**: Stitch の HTML（または保存後に改ざんされた版の HTML）がお客様のセッションで script を実行し、本人になりすまして承認・データ読み出し | **BLOCKER** | **SO-SEC-01** AI 版の描画は**ポータル・スタジオとも** `LiveFrame kind="after"`（`frameAttrs`）だけ。`sandbox` は `""` 固定（`allow-scripts`・`allow-same-origin`・`allow-popups`・`allow-forms`・`allow-top-navigation*` なし）、srcdoc の先頭に `PRESENT_AFTER_CSP` の meta。`dangerouslySetInnerHTML`・`innerHTML`・新しい iframe 部品を作らない。**SO-SEC-02** 版へ写すとき（サーバー）に、写す元の各案を `validateStudioSavedVariant` で**再検査**し（保存時の検査を信用しない＝C-09a）、1 案でも失敗なら依頼全体を `failed-precondition`（ページ名つき）で拒否。写す HTML の `htmlSha256` を版に記録し、版の `contentHash` はページ×案の `htmlSha256` を全部含めて計算する。**SO-SEC-03** お客様の画面でも表示の前に毎回 `validateStudioSavedVariant`＋`studioAiHtmlRenderable` を通す（F-4 と同じ。検査に落ちた案は「表示できません」で承認ボタン無効＝REQ §6.4）。**SO-SEC-04** 版の文書（ページ×案の HTML を含む）は Admin SDK の `create()` だけ。Rules の write は全員 false・以後不変 |
| **SO-T-02** | **外部への発信・追跡・フィッシング誘導**: HTML 内の追跡用画像・外部 CSS/フォント・リンク・フォーム・meta refresh・SVG のアニメーションによる href 書き換えで、お客様の閲覧が第三者へ通知される／偽サイトへ誘導される | **HIGH** | **SO-SEC-05** 写すときに `neutralizeLinks` を**もう一度**掛け、その後に SO-SEC-02 の検査を行う（順序固定）。**SO-SEC-06** `checkStudioAiHtml` を強化: `form`・`input`・`button[type=submit]`・`textarea`・`select`・SVG の `animate`/`set`/`animateMotion`/`animateTransform`/`foreignObject`/`use`（外部参照）を拒否、`values`/`to`/`from` に URL 形を含む属性を拒否、`data:image/svg+xml` は拒否（SVG はインラインの静的要素だけ）、`target` 属性を拒否（F-6 の穴）。**SO-SEC-06a（12-14 ユーザー決定）** 生成のとき（worker）は `neutralizeLinks` → `neutralizeFormControls`（form・select・textarea を div、checkbox・radio 以外の input を文字の span、button を type="button"・送信属性を除去、hidden は削除、textarea の中身は文字に）→ 検査、の順で固定。**検査は緩めない**: 置き換えの後に残った部品は従来どおり `form` で拒否する。写すとき（submitStudio）は置き換えを通さずに検査だけ（保存物の書き換えはそこで拒否）。理由: 検索欄・応募フォームのページの案が全部拒否され、承認の対象ページを満たせなかった。**SO-SEC-07** 親 CSP の `frame-src 'none'`・`form-action 'self'` と `PRESENT_AFTER_CSP` を**テストで固定**（どちらかが緩むと落ちる）。フレーム内の遷移が親の `frame-src 'none'` で止まることを E2E 1 本で確認 |
| **SO-T-03** | **PDF 経路**: お客様向け PDF に AI 版を入れると `sandbox="allow-same-origin"`（F-8）の iframe に入る。将来 `allow-scripts` が足されると AI の HTML がアプリの origin で動く（Critical） | **HIGH** | **SO-SEC-08** お客様向けの PDF に AI 版を入れるかは INV-SO-4 の結果で決める。入れる場合は `shownAfterView` と同じ「検査済み HTML＋`frameSrcDoc` の CSP meta」だけを使い、PDF の sandbox 値を `"allow-same-origin"` の**完全一致でテスト固定**（`allow-scripts` を含んだら落ちる）。入れない場合は「PDF に AI 版の HTML が出ない」をテストで固定 |
| **SO-T-04** | **社内の作業中データの露出**: お客様が作業中の AI 案（`studioAiVariants`）・印・本文（`studioAiParts`）・run・費用・前回の案を読む／版の分割文書の list で他の版や未依頼の版を読む | **HIGH** | **SO-SEC-09** `studioAi*` にお客様の分岐を**書かない**（F-14 を維持）。**SO-SEC-10** 版の HTML を別文書に分けるとき（INV-SO-5。1 MiB 上限）は `designVersions/{vid}/<子>/{id}` の形にし、子の get・list ともお客様は `dsgnVerVisible(proj(pid).design, vid)` のときだけ。親 `designVersions` の list はお客様に開けない（今のまま）。**SO-SEC-11** 版に入れない項目（費用・生成者 uid・runId・brief・Stitch の id/URL・エラーコード・checkCodes の社内向け詳細・stale の印）を**許可リスト型の写し**（入れてよい項目だけを列挙して組む）で除き、項目の集合をテストで固定（AC-SO-05） |
| **SO-T-05** | **外部送信の全案件化と伏せ字の不足**: 許可リストを外すと全案件のサイト本文・回答が Anthropic・Stitch へ出る。スタジオ経路には既知名マスク（U-2）が無い（F-10）ため、ご担当者・承認者・開発者の登録済みの氏名がそのまま送られる | **BLOCKER** | **SO-SEC-12** 許可リストを外す前に、スタジオの送信の唯一の通り道（`redactForAi`）に U-2 の既知名マスクを入れる: `redactText → stripBareDomains → maskKnownNames → 上限`。Claude への入力・Stitch への指示文・Stitch の題名の全部に掛ける。**SO-SEC-13** 既知名の出所が 1 つでも読めなければ AI を呼ばない（fail-closed。REDACTION_POLICY §8 の U-2 と同じ。`ai-names-unavailable`・予約は返金）。**SO-SEC-14** 送信内容のスナップショット: 登録名のカナリア（ご担当者・お客様アカウント・承認者・開発者）が 0 件、`clientName`・`siteUrl`・メール・電話・URL・裸のドメインが 0 件（THREAT-1 TEST-07 を拡張） |
| **SO-T-06** | **お客様に見せない設定のまま AI 版が出る／法務の記録なしで出る**: フラグ `off`・`internal` のままでも、過去に作った AI 案が依頼の callable で版へ写され、お客様に出る（REQ AC-SO-02 で承認の区画はフラグに関係なく出るため） | **HIGH** | **SO-SEC-15** AI 版を**作る**（依頼）は、サーバーで `STUDIO_AI_MODE === 'on'` のときだけ（`off`・`internal`・不明値は `failed-precondition: ai-version-disabled`）。取り下げ・代理承認・下書きに戻す・旧版の承認はモードに関係なく可（進行中の案件を止めない）。**SO-SEC-16** deploy の関門（§5）: `on` は法務の新しい行 `AI-SCOPE: design-studio-customer` を要求し、`design-studio` だけでは通さない |
| **SO-T-07** | **承認の権限の抜け（IDOR・協力会社・archived）**: 他案件の projectId で依頼・取り下げ・代理承認・承認／協力会社の開発者が依頼・取り下げ（NC-SO-6 で不可）／archived で操作 | **HIGH** | **SO-SEC-17** 新しい callable は TX で案件・accounts を読み直し、依頼・取り下げ・下書きに戻す＝admin（担当外も）または**社内の**担当開発者（`accounts.affiliation !== 'partner'` をサーバーで判定。F-15 の穴を塞ぐ）、代理承認＝admin（`assertProxyAdmin`・理由必須）、承認＝当該案件のお客様（`assertProjectClient`）。archived は全部 `failed-precondition: archived`。他案件・存在しない案件・存在しない版はエラー文言を区別しない。**SO-SEC-18** 新しい callable は既存と同じ `callableOpts`（`enforceAppCheck` を引き継ぐ）。旧 callable（`submitDesign` 等）で同じ操作ができる道を残すなら、同じ判定（協力会社の拒否）を旧側にも入れる（片方だけ塞がない） |
| **SO-T-08** | **承認の完全性（見た物と承認した物の不一致・競合）**: 依頼の後に作り直した案・stale の案・読めなかったページを含めて承認される／依頼中に生成が始まり、承認の前提が変わる／版に無い variant を指定 | **HIGH** | **SO-SEC-19** 承認・代理承認の TX は、入力の `revision`・`contentHash` がサーバーの版と一致し、`variant ∈ 版.offered`、サイトマップの承認版が版の前提と一致するときだけ（F-16 を AI 版にも）。**SO-SEC-20** 生成・作り直し・ページ削除・案の型の作り直し（`startStudioAiRun` 等）は、同じ TX の中で `design.status ∈ {requested, approved}` なら拒否（A-SO-4。画面の判定に頼らない）。依頼の TX は running のページが 0 件であることを同じ TX で確認する。**SO-SEC-21** 承認記録に AI 版であること・ページ数・版の `contentHash` を残す（お客様に見えてよい値だけ。費用・生成者は入れない） |
| SO-T-09 | **生成物の中身による誤認（フィッシングに見える内容・虚偽の表示）**: 伏せた入力から作った HTML に、AI が作った電話番号・メール・URL（文字として）・他社名・入力に無い給与/実績が入り、お客様がそれを「承認したデザイン」として受け取る | MEDIUM（LEGAL REVIEW REQUIRED §6） | **SO-SEC-22** 写すときに、HTML の**表示文字**から電話番号・メール・URL・裸のドメインの形を検出したら置き換える（`[連絡先]` 等）か、その案を依頼不可にする（どちらかを lead-architect が決める。検出の式は `redactText` と同じものを使う）。**SO-SEC-23** 生成物の Claude チェック（THREAT-1 C-06c）が未完了・失敗のページがあれば依頼不可。指摘があるページは、依頼の前にスタジオで指摘を見せ、依頼者の確認（チェック）を依頼の入力に要求する（確認した uid・日時を社内の記録へ） |
| SO-T-10 | **可用性（後工程の停止）**: 旧スタジオを全案件で外すため、Stitch の月 300 の共有天井・Anthropic/Stitch の障害・フラグ off で、全案件がデザインの依頼・承認・制作へ進めなくなる | MEDIUM（A04） | **SO-SEC-24** フラグを `off` に戻す停止手順で、**旧版で進行中の案件の取り下げ・代理承認・承認は止まらない**ことをテストで固定（SO-SEC-15 の可の側）。**SO-SEC-25** Stitch の残り単位を `getStudioAiStatus` で staff に出し、天井に達したら ERROR ログ（THREAT-1 C-10e と同じ監視）。代替手段（旧スタジオに一時的に戻す等）の要否は lead-architect / ユーザー（NEED CONFIRMATION の候補） |
| SO-T-11 | **保持と削除の食い違い**: AI 版（お客様の承認の証跡）を案件単位の一括削除（`purgeStudioAiProject`）が消す／消さない、のどちらかが決まっていない。消すと承認の証跡が失われ、消さないと「削除まで保持」の範囲が増える | MEDIUM | **SO-SEC-26** AI 版は `designVersions`（承認の証跡）として扱い、`purgeStudioAiProject` の対象**外**とするのを既定案とし、法務の記録（§6）に「承認された版は承認の記録として保持」と書く（決めるのはユーザー）。deploy の関門の `STUDIO_AI_COLLECTIONS_EXPECTED` は変えないことをテストで固定（版の子コレクションを足しても studioAi 側の削除の範囲は変わらない） |
| SO-T-12 | **ログ・承認記録への本文・HTML の混入** | LOW | **SO-SEC-27** 依頼・承認のログは pid・revision・ページ数・variant・結果コードだけ。HTML・本文・理由の自由文をログに出さない（canary テスト。THREAT-1 TEST-12 を拡張） |
| SO-T-13 | **理由の自由文の注入**: 取り下げ・代理承認の理由がポータルで HTML として描画される | LOW | **SO-SEC-28** 理由は長さ上限つきの文字（React の text）で出す。`dangerouslySetInnerHTML` を使わない（Grep 0 件を確認条件に） |

## 4. 脅威 ↔ テスト（qa-engineer へ渡す。偽申告テストを含む。件数を報告に書く）

| TEST | 対応 | 中身（期待） |
|---|---|---|
| SO-TEST-01 | SO-T-01 | (a) ポータル・スタジオの AI 版の iframe の `sandbox` が `""`、srcdoc の先頭に `PRESENT_AFTER_CSP` の meta（単体で固定）。(b) **偽申告**: 版の文書を emulator で直接書き換え（script・`onerror` を足す、htmlSha256 を合わせても合わせなくても）→ ポータルはその案を出さず承認ボタン無効。(c) 依頼の callable: 写す元の `studioAiVariants` に `<img src=x onerror>`・`<svg onload>`・`<script>`・`<iframe>`・`javascript:` を仕込む → 依頼が拒否され版が作られない。(d) Rules: お客様・担当・admin のだれも版を create/update/delete できない |
| SO-TEST-02 | SO-T-02 | `checkStudioAiHtml` の追加 fixture: `<form action>`・`<input>`・`<svg><a><animate attributeName="href" values="https://evil">`・`<set to="javascript:…">`・`<img src="data:image/svg+xml,…">`・`<use href="https://…">`・`target="_blank"`・`<meta http-equiv="refresh">` → すべて拒否。正常な静的 HTML（既存の fixture）→ 通る（両方向）。親 CSP の `frame-src 'none'` と `form-action 'self'` の文字列固定。E2E 1 本: AI 版の中のリンクを押しても iframe が外部へ遷移しない |
| SO-TEST-03 | SO-T-03 | PDF の iframe の sandbox が `"allow-same-origin"` と完全一致（`allow-scripts` を含めると落ちる）。AI 版を PDF に入れる場合は検査済み HTML＋CSP meta だけ、入れない場合は PDF の入力に AI 版の HTML が 0 件 |
| SO-TEST-04 | SO-T-04 | Rules（emulator）: お客様が `studioAi`・`studioAiPages`・`studioAiVariants`・`studioAiParts`・`studioAiRuns`・予約を get/list → 全拒否。版の子文書: requested/approved の今の版・前回承認の版 → get/list 可、draft・未依頼・古い版 → 拒否、他案件のお客様 → 拒否。版の項目集合が許可リストと一致（費用・uid・runId・brief・Stitch の情報が無い） |
| SO-TEST-05 | SO-T-05 | 送信のスナップショット（Claude と Stitch の両方）: 登録名（ご担当者・お客様アカウント・承認者・開発者）のカナリアが 0 件で `[氏名]`、屋号は残る、メール・電話・URL・裸のドメイン・`clientName`・`siteUrl` が 0 件。既知名の出所を 1 つ読めなくする → AI の呼び出し 0 回（モックで数える）・予約が返金 |
| SO-TEST-06 | SO-T-06 | `STUDIO_AI_MODE` が `off`・`internal`・不明値で AI 版の依頼 → `ai-version-disabled`、`studioAiVariants` があっても版が作られない。`on` で依頼可。`off` でも旧版の取り下げ・代理承認・承認は可 |
| SO-TEST-07 | SO-T-07 | 依頼・取り下げ・下書きに戻す: admin（担当外）・社内の担当開発者 → 可、**協力会社の担当開発者 → `permission-denied`（新旧どちらの callable でも）**、担当外の開発者・お客様・未ログイン・無効アカウント → 拒否。代理承認: admin 以外 → 拒否・理由なし → 拒否。承認: 他案件のお客様 → 拒否。archived → 全操作拒否。他案件と存在しない案件でエラー文言が同じ。新 callable の定義に `enforceAppCheck` |
| SO-TEST-08 | SO-T-08 | 古い `revision`/`contentHash`・版の offered に無い variant・サイトマップが差し戻された後 → 承認・代理承認とも拒否。requested/approved の間に生成・作り直し・ページ削除・案の型の作り直し → 拒否（画面を通さない呼び出しで）。running のページがあると依頼不可。依頼後に作り直しても版の HTML と contentHash が変わらない。承認記録に AI 版・ページ数・contentHash があり、費用・生成者が無い |
| SO-TEST-09 | SO-T-09 | 表示文字に `03-1234-5678`・`info@example.com`・`example.co.jp` を含む案 → 置き換え or 依頼不可（決めた方）。Claude チェック未完了・失敗のページ → 依頼不可。指摘ありで確認の入力なし → 依頼不可 |
| SO-TEST-10 | SO-T-10 | フラグ off で旧版の依頼中案件を取り下げ・代理承認・承認できる。天井到達で ERROR ログが 1 行出る |
| SO-TEST-11 | SO-T-11 | `purgeStudioAiProject` の後も承認済みの AI 版（親・子文書）が残る（既定案の場合）。`STUDIO_AI_COLLECTIONS_EXPECTED` の関門のテストが変更なしで green |
| SO-TEST-12 | SO-T-12 | 依頼・承認のログに、HTML・本文・理由に入れたカナリアが 0 件 |
| SO-TEST-13 | SO-T-13 | 理由に `<img src=x onerror=alert(1)>` → ポータルに文字として出る。新しいコードで `dangerouslySetInnerHTML` の Grep 0 件 |
| SO-TEST-14a | SO-T-02 | SO-SEC-06a: `tests/functions/studio-ai-worker.test.mjs` FORMS-01〜05（入力の部品が残らない・文字は残る・検査を緩めない・textarea の終わりの形・select/button）と、worker 経由で form 入りの HTML が 3 案 ready になる（FORMS-03） |

## 5. deploy の関門の変更（`scripts/deploy-firebase.mjs` の `checkDesignStudioGuard`・`parseStudioModeStrict`）

| モード | 意味（新） | 要求すること |
|---|---|---|
| `off`（既定・未設定・空） | 生成なし・AI 版の依頼なし。承認の区画・旧版の操作は動く | なし（今と同じ） |
| `internal` | **意味を変えない**: 許可リストの案件だけ生成・お客様には見せない（AI 版の依頼は不可＝SO-SEC-15） | 今と同じ（`AI-SCOPE: design-studio`・許可リスト空でない・費用 params・Secret 2 本・削除の配線） |
| **`on`（新規。今は throw）** | 全案件で admin が生成できる（許可リストを見ない）・AI 版の依頼でお客様へ出す | ① 法務の行 **`AI-SCOPE: design-studio-customer`**（行頭・完全一致。`hasAiScopeLine` を流用）。`design-studio` だけ・`design` だけでは止める ② 既知名マスクの配線（スタジオの `redactForAi` が `maskKnownNames` を通すことを**ビルド済み lib の関数で確かめる**か、配線のテストの件数 ≥1・失敗 0 を要求。ソースの文字列一致だけにしない）③ 費用 params ④ Secret 2 本の有効な版 ⑤ 削除の配線（今と同じ）⑥ Rules のテスト（版の子コレクションの SO-TEST-04 を含む）件数 ≥1・失敗 0。許可リストは**要求しない**（設定されていても無視することをログに出す） |

- 関門のテスト: `on` で行なし → 止まる／`AI-SCOPE: design-studio` だけ → 止まる／`design-studio-customer` あり・既知名マスクの配線なし → 止まる／全部あり → 通る／`internal` の判定が今と同じ（既存テスト green）／綴り違い → throw（今と同じ）
- `studioWorkerSecretNames`（`functions/src/studioAi/index.ts:28`）と `studioAiEnabled`（`flags.ts:25`）を `on` に対応させる（`on` は許可リストを見ない）。`internal` の判定は変えない
- 停止手順（RUNBOOK）: `on → off` で生成と AI 版の依頼が止まり、依頼中・承認済みの版の表示・承認・取り下げは止まらない（SO-SEC-24）

## 6. 法務の記録の追記案（LEGAL REVIEW REQUIRED。ユーザーの判断の記録であって法的結論ではない）

`docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md` に新しい節（例 §4）を足す案。記録するのは lead-architect、**判断するのはユーザー（必要なら法務の専門家）**。この文書の作成者は法的結論を出していない。

```markdown
## 4. デザインスタジオの AI 案をお客様に見せ、承認に使う・全案件へ広げる（段階 2 の前倒し。`docs/design/REQ_STUDIO_AI_ONLY.md` §1.1）

AI-SCOPE: design-studio-customer

- 判断日: （ユーザーが記入）／判断者: ユーザー（記録: lead-architect）
- 判断の内容: ①§3 の送信を**全案件**へ広げる（許可リストを外す）②Google Stitch の生成物（HTML）を**お客様のポータルに表示し、デザインの承認に使う**
- 前提として受け入れる未確認事項・制約: 登録されていない人名（店主・スタッフ等）は伏せずに送られうる（既知名マスクの残余）／Stitch の学習利用・保持期間は未確認／Stitch 側のデータは削除できない／生成物に入力に無い表示（給与・実績・連絡先）が入りうる（写すときの検出と社内の確認で減らすが、無くならない）／承認された版は承認の記録として保持し、AI 案の一括削除では消さない（SO-SEC-26）

### 4.1 LEGAL REVIEW REQUIRED（未判断の論点）
1. 個人情報保護法: 全案件のデータを外国にある事業者（Google・Anthropic）へ送ることの位置づけ（委託か第三者提供か）、外国にある第三者への提供に関する対応、お客様への説明の要否
2. お客様との契約: (a) 既存の全案件の契約で、外部 AI への送信が秘密保持・再委託の条項上許されるか（許可リストの 1 社から全案件へ広がる）(b) 外部 AI の生成物を成果物（デザイン）として承認させることの説明・同意の要否 (c) 「版に入ったページの集合」を契約上の範囲として扱うこと（NC-SO-5）
3. 著作権: Stitch の生成物の権利の帰属と利用条件（Stitch の規約）、お客様へ成果物として渡せるか
4. 職業安定法（求人の的確表示）: 求人ページの案に入力に無い給与・時間・休日が書かれ、お客様の承認を経て制作の基準になること
5. 景品表示法: 生成された実績・数字・比較表現がお客様の承認を経て公開サイトに入ること
6. 承認の記録の保持: お客様の承認の証跡としての版の保持期間と、退会時の扱い
```

## 7. リポジトリに無い設定（未確認。取り寄せ先）

| 項目 | 状態 | 取り寄せ方 |
|---|---|---|
| 本番の全案件のデザインの状態の内訳・旧版で requested の件数（INV-SO-1・2） | 未確認 | lead-architect（本番の読み取りは承認を経て） |
| お客様向け PDF にデザインの版が出るか（INV-SO-4。SO-SEC-08 の分岐） | 未確認 | impact-analyzer |
| ポータルが live と同じ index.html（同じ親 CSP）で配信されるか（F-7 の [INFERENCE]） | 未確認 | platform-engineer: 本番の HTML の CSP meta を取得して確認 |
| Stitch の規約（生成物の権利・学習利用・保持） | 未確認（`AI_ROUTER.md` の verifiedAt 2026-12-01 以降の更新なし） | lead-architect が規約を取り直し verifiedAt を更新 |
| THREAT-1 §6 の未確認項目（worker SA の Secret 権限・実行 SA の最小権限・キューの OIDC・監視の通知） | 未確認のまま | platform-engineer |

これらと §6 の記録が揃うまで、`STUDIO_AI_MODE=on` のデプロイは NEED CONFIRMATION。実装の Plan 承認は妨げない。

## 8. OWASP Top 10（2021。差分）

| 分類 | 判定 |
|---|---|
| A01 アクセス制御 | 確認済み（設計）: SO-T-04・SO-T-07 |
| A02 暗号 | 該当なし（新しい暗号処理なし。contentHash は改ざん検出で秘匿ではない） |
| A03 インジェクション | 確認済み（設計）: SO-T-01・SO-T-02・SO-T-13 |
| A04 安全でない設計 | 確認済み（設計）: SO-T-06・SO-T-08・SO-T-10 |
| A05 設定ミス | 一部未確認: 親 CSP（SO-SEC-07 でテスト固定）、本番配信の CSP（§7） |
| A06 脆弱な部品 | 依存の追加なし（REQ）。`npm audit` は実装時に実行（未実施） |
| A07 認証 | 該当なし（既存の Firebase Auth・App Check。SO-SEC-18） |
| A08 データの完全性 | 確認済み（設計）: SO-SEC-02・SO-SEC-04・SO-SEC-19 |
| A09 ログ・監視 | 確認済み（設計）: SO-SEC-25・SO-SEC-27 |
| A10 SSRF | 変更なし（取得は THREAT-1 T-05 のまま。全案件化で取得先が増えるだけ） |

## 9. 受容リスク（SECURITY.md へ記録する候補）

| 受容 | 理由 | 決めた人 |
|---|---|---|
| 登録されていない人名が外部 AI へ送られうる | 既知名マスクの残余（REDACTION_POLICY §3.3） | ユーザー（§6 の記録で確定） |
| 生成物の誤った表示を完全には防げない | 検出と社内の確認で減らす（SO-SEC-22・23） | ユーザー（§6） |
| 協力会社の担当開発者が AI 版・作業中の案を見られる | REQ §7（閲覧は可・依頼は不可） | ユーザー（NC-SO-6） |
| 連絡先の置き換え（replaceContactsInHtml）の残余: ①複数の要素にまたがる連絡先（`<span>03</span>-<span>1234</span>` 等）②CSS の `content: "…"` 文字列 ③実体参照は数値・主要な名前付きだけ解除（未知の名前は触らない） | 表示文字の置き換えは検出と社内の確認（SO-SEC-22・23）を補う層で、完全にはしない。CSS content は SO-SEC の既受容。①は社内確認（チェックの指摘と ack）で拾う | lead-architect（12-13 レビュー。ユーザーへ報告） |

## 10. 次の工程への引き渡し

- lead-architect: §5 の関門の形、SO-SEC-22 の扱い（置き換え or 依頼不可）、SO-SEC-26 の既定案、§6 の記録をユーザーへ持ち込む
- data-backend-architect: 版の分割の形（SO-SEC-10。1 MiB）、写しの項目の許可リスト（SO-SEC-11）、contentHash の範囲（SO-SEC-02）
- backend-engineer: SO-SEC-02・05・12・13・15・17〜23・27
- frontend: SO-SEC-01・03・28（ポータルの AI 版表示は `LiveFrame kind="after"` と `validateStudioSavedVariant` を再利用。新しい iframe 部品を作らない）
- qa-engineer: §4 の SO-TEST-01〜13
- platform-engineer: §7 の取り寄せ
- impact-analyzer: INV-SO-4（PDF）

- **U-R0 追記（12-14）**: SO-INT（社内確認用の版をお客様に見せない）は子（aiHtml・aiImg）だけでなく、親の目録 `designVersions/{vid}` の get でも Rules で強制する（`dsgnVerClientOk`。`customerVisible == true` か旧テンプレ＝source・kind が無い版だけ。fail-closed）。画面は拒否を「社内で確認中」と扱う。
