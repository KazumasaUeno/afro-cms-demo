# 実装計画: スタジオを「ページごとの AI 3 案」だけにし、承認を新しい欄で行う（段階 2 の前倒し）

- Status: **r2・Plan Review r1 の指摘を反映（§10）。r2 の確認待ち**（作成 2026-12-13 lead-architect。実装者は自分で承認しない）
- 正本（再設計しない）: 要件 `REQ_STUDIO_AI_ONLY.md`（§1.1 ユーザー決定＝FINAL、AC-SO-01..18）／データ `DATA_STUDIO_AI_ONLY.md`（末尾「LA 裁定」SO-D0..D4＝FINAL。§9 の off/on 2 値は SO-D0 で取り下げ済み）／脅威 `THREAT_STUDIO_AI_ONLY.md`（SO-SEC-01..28・SO-TEST-01..13・§5 関門・§6 法務）。段階 1 の `IMPL_PLAN_STUDIO_AI_DESIGN.md`・THREAT-1 の統制は引き続き有効
- 規模: **XL**（お客様の承認・外部 AI の生成物をお客様に出す・全案件・後工程の関門・個人情報の外部送信の全案件化）
- base: feat/studio-ai-only 438708c（origin/main cfb27ee を含む）。実装しない（この文書は計画だけ）

## 1. lead-architect の裁定（入力文書に残っていた選択）

| # | 論点 | 裁定 | 理由 |
|---|---|---|---|
| P-1 | SO-SEC-22（表示文字の電話・メール・URL・ドメイン）は置き換えか依頼不可か | **写すときに置き換え**（`[連絡先]`。式は `redactText` と同じ）。版には置き換え後の HTML とその sha を入れ、スタジオの「版の中身」も版から描くので社内もお客様と同じ物を見る。置き換え件数は社内ログだけ | 依頼不可だと作り直し ¥1,000/頁 が積み上がる。置き換えは純関数で決定的・テストできる |
| P-2 | SO-SEC-23 の「指摘の確認」の入力 | `submitStudioDesign` の strictInput に `ackCheckNotes: true` を足す（DATA §3 の 4 項目＋1）。指摘ありのページがあるのに false なら `checks-unacknowledged`。確認した uid・日時は承認記録ではなく **`studioAiPages/{pageKey}/studioAiParts/ack-r{N}`**（ページごと。既存の match で **admin だけ**読める＝協力会社・担当・お客様は不可。新しいコレクションを足さないので purge の対象・関門の期待値も不変） | 承認記録はお客様が読む（SO-SEC-21）。`studioAi/*` は担当（協力会社を含む）が読めるので置かない |
| P-3 | 旧 `submitDesign` を止める条件（SO-D3） | **`STUDIO_AI_MODE === 'on'` のときだけ `legacy-flow`**。新しい画面（Hosting）と on を同じ作業枠で出す（§5） | 1 つのスイッチで「新しい依頼口が開く＝旧い依頼口が閉じる」。戻しも .env 1 行 |
| P-4 | `on` のときの許可リスト | .env の行は**残す**（on では読まない・関門は「無視」をログ）。戻しは `STUDIO_AI_MODE=internal` の 1 行 | SO-D0 の「戻しが .env の 1 行」を保つ |
| P-5 | お客様向け PDF（SO-SEC-08） | 既定は「**PDF に AI 版を出さない**」をテストで固定。U9 の最初に INV-SO-4 を調べ、デザインの版が PDF に出ている場合だけ検査済み HTML＋CSP meta の経路を足す（Plan の差分として報告） | 出す理由が要件に無い。出さない方が攻撃面が小さい |
| P-6 | SO-SEC-26（purge と版） | 既定案どおり **`purgeStudioAiProject` は版（目録・aiHtml）を消さない**。[FACT] `designVersions` を消す経路は今どこにも無い（`recursiveDelete` は `present/delete.ts`・`studioAi/handlers.ts` だけ。Grep 2026-12-13）→ **版は無期限に残る**と DATA_RETENTION に書き、保持期間・退会時の扱いを G-LEGAL の判断項目に入れる | 承認の証跡。削除経路を新しく作るのは今回の範囲外 |
| P-7 | 依頼の TX 失敗で残る孤児の aiHtml（DATA §4.2） | **明示的に受け入れる**（片付けの駆動部は作らない）。admin・担当だけが読め（お客様は目録に無いので不可）、量は失敗 1 回あたり版 1 つ分以下、P-6 により無期限に残る。件数は `design.submitAi.orphan`（warn）で数え、月 10 件を超えたら片付けを設計し直す | 作る費用に対して害が小さい。数えて見直す |
| P-8 | 共有の `assertDesignEditor`（`design/common.ts:134`）は build・quality・design/save・ai/designRequest も使う | **変えない**。新関数 `assertInHouseDesignEditor`（＝`assertDesignEditor`＋`accounts.affiliation !== 'partner'`）を足し、依頼（新旧）・取り下げ・下書きに戻す・メモだけが使う | 制作・品質・回答保存の協力会社の挙動を変えない |

## 2. 作業の単位（U0 は直列で先。U1〜U9 は並列 worktree。書き込み範囲は互いに素）

> 各単位: **テストを先に書いて赤を確認 → 実装 → 緑**。`src/shared/ai/` を触る単位は `npm run ai:gen && npm run ai:check` を完了条件に含む（生成物 `functions/src/ai/shared/` は**その単位が足したファイルだけ**をコミット。統合時に ai:gen を再実行して差分 0 を確認）。

| U | 中身 | 書き込み範囲（これ以外を触らない） | 先に書くテスト（件数は報告に書く） | AC / TEST |
|---|---|---|---|---|
| **U0 基盤（直列）** | ①純関数 `studioDesignContentHashOf`・`studioDesignWorkHash`・目録の**許可リスト型の組み立て** `buildStudioDesignManifest`（DATA §2.2 の項目だけ）・`replaceContactsInHtml`（P-1）・版の種類の判定 `designVersionSource`（キー無し＝template・未知＝unknown）②flags: `StudioAiMode` に `on`、`studioAiEnabled` は `on`＝全案件／`internal`＝今のまま、新 `studioAiCustomerEnabled = mode==='on'`、`studioWorkerSecretNames` を on 対応 ③クライアントの読み口 `loadAiVersionPage`（目録→ページの 3 案を ID で get→sha256 再計算・`validateStudioSavedVariant`・`studioAiHtmlRenderable`。Listener なし・版ごとにメモリキャッシュ）④`assertInHouseDesignEditor` を `design/common.ts` に**追加だけ**（P-8。既存関数は不変） | `src/shared/ai/studioDesignVersion.ts`（新）・`functions/src/ai/shared/studioDesignVersion.ts`（生成）・`functions/src/studioAi/flags.ts`・`functions/src/studioAi/index.ts`（Secret の結び付けの条件だけ）・`src/features/design/aiVersionRead.ts`（新）・`functions/src/design/common.ts`（関数の追加だけ）・`tests/unit/studioDesignVersion.test.mjs`（新）・`tests/functions/design-inhouse-editor.test.mjs`（新）・**`tests/functions/studio-ai-callables.test.mjs:46`**（`parseStudioMode('on')==='off'` → `'on'` へ書き換え）・**`tests/functions/studio-ai-worker.test.mjs:574`**（`studioWorkerSecretNames` の on＝`[]` → Secret 2 本へ書き換え）の 2 行だけ | unit: contentHash の安定性・source 混入で旧式と衝突しない・目録に禁止項目（費用・uid・runId・brief・Stitch・checkCodes・stale）が入らない（項目集合の固定）・置き換えの両方向・flags の表（off/internal/on/不明値→off）・読み口の sha 不一致→表示不可・`assertInHouseDesignEditor`（admin・社内担当→可、協力会社→`permission-denied`）。上の 2 行の書き換えは**仕様変更（SO-D0）**として報告 | AC-SO-05・06／SO-SEC-11・22／SO-TEST-04(項目集合)・06(flags)・09(置き換え) |
| **U1 検査の穴** | `checkStudioAiHtml` 強化（SO-SEC-06）: form・input・button[type=submit]・textarea・select・SVG の animate/set/animateMotion/animateTransform/foreignObject/外部参照の use・`values/to/from` の URL 形・`data:image/svg+xml`・`target` 属性を拒否 | `src/shared/ai/studioAiSaved.ts`・生成物 `functions/src/ai/shared/studioAiSaved.ts`・`tests/unit/studioAi.test.mjs`（追記） | SO-TEST-02 の fixture 全部が拒否・既存の正常 fixture が通る（両方向）・**本番相当の既存 Stitch 出力の fixture（tests/fixtures の手持ち）が通るか**を数える | SO-SEC-06／SO-TEST-02 |
| **U1a 入力の部品を飾りに（12-14）** | 生成時に `neutralizeFormControls`（functions/src/studioAi/page.ts）→ 検査。検査は変えない。THREAT SO-SEC-06a・SO-TEST-14a |
| **U2 既知名マスク** | スタジオの送信の唯一の通り道 `redactForAi` を `redactText → stripBareDomains → maskKnownNames → 上限` に。Claude 入力・Stitch 指示文・Stitch 題名の全部。**保存済みの brief・siteText を使い回す経路（`worker.ts:120-133`・`:261` outlineText・`:297-298` knownText）と生成物の Claude チェックの呼び出しも、外部へ出す直前の 1 箇所でマスクを掛ける**（保存物を信用しない）。加えて `BRIEF_BASIS_KEYS`（`worker.ts:43`）に `maskVersion` を足し、マスク前に作った brief は使い回さず作り直す。既知名の出所（`functions/src/ai/knownNames.ts`）が 1 つでも読めなければ AI を呼ばず `ai-names-unavailable`・予約返金（fail-closed）。関門 U7 が確かめる**ビルド済み lib の配線確認関数** `studioRedactUsesKnownNames()` を export | `functions/src/studioAi/page.ts`・`functions/src/studioAi/worker.ts`（名前の取得と fail-closed の部分だけ）・`tests/functions/studio-ai-names.test.mjs`（新） | SO-TEST-05: 送信スナップショット（Claude・Stitch とも）で登録名カナリア 0・屋号は残る・メール/電話/URL/裸ドメイン/clientName/siteUrl 0。**使い回し経路**（マスク前の brief を seed→再生成）と**チェックの呼び出し**でもカナリア 0、maskVersion が古い brief は使い回されない。出所 1 つを失敗させる→AI 呼び出し 0 回（spy）・予約返金 | SO-SEC-12・13・14／SO-TEST-05 |
| **U3 Rules** | `designVersions/{vid}/aiHtml/{h}`: get＝admin・担当・（お客様∧`dsgnVerVisible`∧h∈目録.htmlHashes）、list＝admin・担当、write＝false（DATA §8） | `firestore.rules`・`tests/rules/design.test.mjs`（追記）・`tests/rules/fixtures.mjs`（AI 版の seed を追加だけ） | SO-TEST-04 の表（お客様×今の版/目録に無い HTML/前回承認版/draft/他案件、協力会社、担当外）・`studioAi*` にお客様の分岐が無い・SO-TEST-01(d) 全員 create/update/delete 拒否・旧版（htmlHashes 無し）で拒否側 | AC-SO-08／SO-SEC-04・09・10 |
| **U4 依頼の callable** | 新 `submitStudioDesign`（DATA §3・§4。事前読み→HTML を TX 外で create（逐次・sha の文書 ID・already-exists は再利用ログ）→TX で目録・submit 記録（`source`・`pageCount`・`contentHash`）・要約を 3 件だけ。写す前に `neutralizeLinks`→`replaceContactsInHtml`→`validateStudioSavedVariant` の順で再検査。`ackCheckNotes`（P-2）・Claude チェック未完了/失敗のページは不可。`callableOpts`（enforceAppCheck）。認可は `assertInHouseDesignEditor`（U0）。ack は P-2 の path。TX 失敗時の孤児は P-7（warn で数える）。timeout 300s・512MiB | `functions/src/design/submitStudio.ts`（新）・`functions/src/design/index.ts`（**U4 が持つ**: deps に flags を足し、新 callable の onCall を足す。旧 `submitDesign` にも同じ deps が渡る）・`functions/src/index.ts`（export 1 行）・`tests/functions/design-submit-studio.test.mjs`（新）・`src/live/designStudioSubmitApi.ts`（新。callable の呼び出し 1 関数。既存 `src/live/design.ts` は触らない） | §3 の判定順 1〜12 を 1 本ずつ（画面を通さない呼び出し）・pages-not-ready の details にページ・SO-TEST-01(c) 悪性 HTML→版なし・SO-TEST-06（off/internal/不明→`ai-version-disabled`）・冪等（同じ鍵で 2 回→duplicate・別人→state）・TX conflict の再試行 1 回・途中失敗で目録なし・SO-TEST-08（依頼後に作り直しても版不変）・SO-TEST-09・SO-TEST-12 ログのカナリア 0・**SO-TEST-07（新 callable 側）**: 協力会社の担当→`permission-denied`、担当外・無効アカウント・お客様・未ログイン→拒否、archived→`archived`、他案件と存在しない案件で同じ文言、定義に `enforceAppCheck`。ack が admin だけの path に書かれる | AC-SO-04・05・06・14／SO-SEC-02・05・15・17・18・19・21・22・23・27 |
| **U5 設計側の統制** | ①旧 `submitDesign`・withdraw・reopen を `assertInHouseDesignEditor`（U0）へ切り替え（P-8。`assertDesignEditor` 本体と build・quality・save・designRequest の呼び出しは触らない）②メモの保存も `assertInHouseDesignEditor`（SO-D4）③`transitionDesign` の reopen を `build.status ∈ {requested, approved}` で `build-started`（SO-D1）④旧 `submitDesign` は `deps.flags?.mode === 'on'` で `legacy-flow`（P-3。deps の型に `flags?` を足すだけ。flags が無ければ on でない扱い。配線は U4 の `design/index.ts`）⑤承認・代理承認は版の種類を見ない（変更なしをテストで固定） | `functions/src/design/memo.ts`・`transition.ts`・`submit.ts`・`tests/functions/design-transition.test.mjs`・`design-memo.test.mjs`・`design-submit.test.mjs`（追記）・`tests/functions/design-fixture.mjs`（AI 版の seed を追加だけ） | SO-TEST-07（旧 callable 側: 協力会社→`permission-denied`・担当外・無効アカウント・他案件と存在しない案件で同じ文言）・**協力会社の制作・品質・回答保存の既存テストが無変更で green**・reopen×build 状態の表・SO-TEST-10（off で旧版の取り下げ/代理承認/承認は可）・**AI 版を seed して**: 古い revision/contentHash・offered に無い variant・サイトマップ差し戻し後の承認/代理承認→拒否、承認/代理承認のログに HTML・理由のカナリア 0（SO-SEC-27）・AI 版の承認で要約のキーが今と同じ（後工程無変更） | AC-SO-09・10・11・13・14・15・16／SO-SEC-17・18・19・24 |
| **U6 生成側の排他** | `startStudioAiRun`・`deleteStudioAiPage`・`resetStudioAiStyle` の TX で要約を読み requested/approved なら `design-locked`（SO-SEC-20）。`getStudioAiStatus` に Stitch の残り単位（staff だけ）と天井到達の ERROR ログ（SO-SEC-25）。不可能な組（requested 中の run 開始）は `design.invariant` | `functions/src/studioAi/handlers.ts`・`tests/functions/studio-ai-callables.test.mjs`（追記） | SO-TEST-08 の生成側（画面を通さない呼び出しで拒否・外部呼び出し 0 回）・SO-TEST-10 の天井 ERROR 1 行 | AC-SO-12／SO-SEC-20・25 |
| **U7 関門・設定・運用文書** | `parseStudioModeStrict` が on を受ける。`checkDesignStudioGuard` の on: ①行 `AI-SCOPE: design-studio-customer`（完全一致。`design-studio` だけでは止める）②U2 の配線をビルド済み lib で確認（ソース文字列一致にしない）③費用 params ④Secret 2 本 ⑤削除の配線（今のまま。`STUDIO_AI_COLLECTIONS_EXPECTED` 不変）⑥Rules テストの件数 ≥1・失敗 0。internal は今と同じ。`.env` は**コメントだけ**更新（値は §5 の作業枠で）。RUNBOOK に停止手順（on→internal/off）。`DATA_RETENTION_DRAFT.md` に「**designVersions（目録・aiHtml・孤児を含む）を消す経路は無い＝無期限に保持**。purge は版を消さない。保持期間・退会時の扱いは G-LEGAL の判断待ち」（P-6・P-7） | `scripts/deploy-firebase.mjs`・`tests/rules/studio-guard.test.mjs`（追記）・`functions/.env.afro-cms-4a6ff`（コメント）・`docs/operations/RUNBOOK_FIREBASE.md`・`docs/design/DATA_RETENTION_DRAFT.md`・`tests/functions/studio-ai-purge-keeps-version.test.mjs`（新） | §5 の関門の表（on×行なし/`design-studio` だけ/配線なし/全部あり、internal の既存 green、綴り違い throw、on で許可リストありは無視ログ）・SO-TEST-11（purge 後も承認済み AI 版の親子が残る・`STUDIO_AI_COLLECTIONS_EXPECTED` のテスト無変更で green） | AC-SO-18／SO-SEC-16・26 |
| **U8 スタジオの画面** | `LiveDesignStudioPage.tsx` から `DesignStudioView` を外す（全案件）。工程ナビ（`BuildFlowNavView`）・承認の区画・版の履歴・メモ欄は残す。`LiveStudioAiSection` は承認の区画を**常に出す**（状態取得の失敗・off・internal の許可リスト外でも）。出さないのは生成ボタンだけ。承認の区画は AI の状態取得と**別の読み込み**。依頼中・承認済みは版の中身を U0 の読み口＋`LiveFrame kind="after"` で描き、作業中と違えば「依頼後に作り直したページがあります」。旧版で requested/approved は旧版の描画を**読むだけ**＋取り下げ・代理承認。未知の source は「表示できません」。依頼できない理由をページ名つき（承認版サイトマップの after から引く）。指摘の確認チェック（P-2）。purge の文言に「お客様に依頼した版の写しは残る」 | `src/live/pages/LiveDesignStudioPage.tsx`・`src/live/LiveStudioAiSection.tsx`・`src/features/studioAi/StudioAiSectionView.tsx`・`src/features/studioAi/studioAiUi.ts`・`src/features/studioAi/StudioApprovalArea*.tsx`（新）・`tests/unit/studioAiUi.test.mjs`・`tests/unit/liveDesignUi.test.mjs`（追記と下の書き換え） | **仕様変更（AC-SO-01・02）として書き換える既存の assert**: `liveDesignUi.test.mjs:172`・`:187-190`・`:206-209`、`studioAiUi.test.mjs:280`（書き換えた行と理由を報告に列挙。それ以外の既存 assert は変えない）。**完了条件として無変更で green**: `designXss.test.mjs:36`・`buildFlowNav.test.mjs:121`。AC-SO-01（DesignStudioView の import 0 件を Grep で固定）・AC-SO-02（状態取得の失敗・off で承認の区画・工程ナビ・メモが出る）・AC-SO-03・SO-TEST-01(a) sandbox `""`＋CSP meta・SO-TEST-13 理由を文字で出す・新コードの `dangerouslySetInnerHTML` 0 件 | AC-SO-01・02・03・10・12・16・17／SO-SEC-01・03・28 |
| **U9 お客様ポータル** | `PortalApprovalPage` 第 4 段: `designVersionSource` で分岐。AI 版はページ一覧→今のページの 3 案だけ遅延読み込み（U0 の読み口）→`LiveFrame kind="after"`（スマホ/PC 幅）。案は A/B/C で全ページ共通。承認ボタンは「選んだ案の全ページを読めて sha 一致・検査通過」のときだけ有効（SO-D2）。旧版は今の描画のまま。未知の source は表示不可・承認不可。PDF は P-5（INV-SO-4 を最初に調べる） | `src/live/pages/PortalApprovalPage.tsx`・`src/live/portalDesign.ts`・`src/features/portal/PortalAiDesign*.tsx`（新）・`tests/unit/livePortalDesign.test.mjs`（追記）・PDF の固定テスト（新ファイル）・`tests/unit/portalCspFixed.test.mjs`（新） | **SO-SEC-07 の固定**: `vite.config.ts` を読み親 CSP に `frame-src 'none'`・`form-action 'self'`、`PRESENT_AFTER_CSP` が完全一致。**SO-TEST-01(a)** ポータルの AI 版 iframe が `sandbox=""`・srcdoc 先頭に CSP meta。**戻しの互換（R3 の戻し）**: 旧版用の `designVersionFrames`（`designXss.test.mjs:78` の経路）に AI 版の目録を渡しても throw せず HTML を描かない。SO-TEST-01(b) emulator で版の HTML を直接改ざん→その案を出さず承認不可・AC-SO-07（未選択・一部読めない→無効）・SO-TEST-03（PDF sandbox `"allow-same-origin"` 完全一致・PDF の入力に AI 版 0 件）・SO-TEST-13 | AC-SO-07・13・17／SO-SEC-01・03・07・08 |

- **並列の前提**: U0 をコミットしてから U1〜U9 を分岐（U4・U8・U9 は U0 の関数を使う。U4 は U1 の強化後の検査を統合時に通す＝U4 のテストは検査関数の**呼び出し順**を固定し、強化分の fixture は U1 側）
- **統合の順**（M-4）: U0 → U1・U2・U3 → U4・U5・U6（U5 の legacy-flow は U4 の deps 配線で効く）→ U8・U9 → **U7 を最後**（②は U2 を含むビルド済み lib、⑥は U3 の Rules テスト件数が要る）。各段の統合後に Fast を全部。SO-TEST-07 は U4（新）・U5（旧）の両方が統合後に green であることを完了条件にする
- 依存の向き: U7 の②は U2 の export 名に依存（名前は本計画で固定: `studioRedactUsesKnownNames`）。U8・U9 は U4 の callable 名・reason の語彙（§3 の表＋`ai-version-disabled`・`checks-unacknowledged`・`design-locked`・`build-started`・`legacy-flow`）に依存（本計画で固定）
- demo（GitHub Pages）から旧スタジオを外すのは**別タスク**（NC-SO-7）。本計画では `designDemoSame`・`portalSitemapDemoSame` を緑のまま保つ（DemoStore を触らない）

## 3. 変更しない部分（Do Not Change）

- **`assertDesignEditor` 本体と、それを使う build・quality・design/save・ai/designRequest の認可**（P-8。協力会社の制作・品質・回答保存の挙動は不変）
- 要約のキー（`SUMMARY_KEYS`）・承認の TX の 3 者一致・`approvals/design-r{N}-{action}` の鍵・後工程（`build/common.ts:51`・`quality/check.ts:71`）
- 旧版の文書・承認記録・要約（Migration なし。1 バイトも書き換えない）・旧版の描画部品（ポータルと読むだけの表示のため消さない）
- メモの鍵・文書の形（`design/memo`）／Rules の `studioAi*`・`designVersions/{vid}` 本体の match／`STUDIO_AI_PROJECT_COLLECTIONS`・`STUDIO_AI_COLLECTIONS_EXPECTED`
- `internal` の意味（許可リストの案件だけ生成・お客様に見せない）／ライブ提案（present）のコード・上限・テスト／新しいキュー・Scheduler・Index・依存パッケージは足さない
- **例外（実質の変化）**: SO-D1 で旧方式の案件も「制作が依頼・承認済みならデザインを下書きに戻せない」になる（RA の REQ-SO §8 の行の更新が U5 の前提）。U1 の検査強化で、既存の作業中の案（アイグラン）のうち form・target 等を含む案はスタジオで「表示できません」になる（作り直しが要る）

## 4. テストの段（`docs/rules/TEST_EXECUTION.md`）

| 段 | いつ | 中身 |
|---|---|---|
| Fast | 各単位・毎回 | `npm run test:unit`・該当の `test:functions`・`test:rules`・型・lint・`ai:check`（`node scripts/ai-verify.mjs` で要約） |
| **L1 Focused**（Critical なので必須） | 統合直後 | emulator＋seed（`scripts/seed-emulator-reqdoc.mjs` に AI 版の seed を足す＝統合時の小変更）で: スタジオ（admin・社内開発者・協力会社）→ 依頼 → ポータルで 3 案を見て承認 → 制作の完了パネルが出る。AI 版のリンクを押しても iframe が外へ遷移しない（SO-TEST-02 E2E）。旧版 requested の案件を取り下げ・代理承認 |
| **L2 Smoke**（必須。認可・Rules・個人情報） | 統合直後 | ログイン→ホーム→案件詳細→スタジオ→ポータル→品質チェックの入口、`getStudioAiStatus` 失敗の注入で承認の区画が残る |
| L3 Full | Release Candidate だけ | それまで `DEFERRED_TO_RELEASE_GATE`。**出す commit と同じ commit の PASS** が Release Gate の条件 |

- ブラウザで確かめられない環境なら「未検証」と書く（Playwright MCP はユーザーの Chrome。localStorage を書き換えない）
- 別系統モデルレビュー（XL・認可・個人情報）を統合後に 1 回

## 5. 本番への出し方（各段にユーザーの GO を別に取る）

| 段 | 何を出す | 本番の状態 | 待つもの |
|---|---|---|---|
| R1 | Rules（aiHtml の match 追加。追加だけ） | 不変 | Rules テスト green |
| R2 | Functions（U0・U1・U2・U4・U5・U6・U7。U1 は worker の保存時の検査に効く）。.env は **`internal`＋アイグランのまま** | 生成はアイグランだけ（**既知名マスクが今から効く**）。`submitStudioDesign` は `ai-version-disabled`、旧 `submitDesign` は使える。SO-D1・協力会社の拒否はここから効く | R1 |
| **G-LEGAL（ユーザーの行動）** | ユーザーが THREAT §6 の内容を判断し、`docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md` に行 **`AI-SCOPE: design-studio-customer`**（判断日・判断者。**判断項目に版の保持期間・退会時の扱い（今は削除経路が無く無期限＝P-6・P-7）を含める**）を記録（記録は lead、判断はユーザー） | — | **NEED CONFIRMATION。この行が無ければ R3 は関門で止まる** |
| G-PLAT | platform: 本番 HTML の親 CSP（THREAT §7）・worker SA/Secret 権限・天井の通知の配線 | — | 確認結果の記録 |
| G-DATA | INV-SO-1・2（本番の各案件のデザインの状態・旧版 requested の数）＝本番の読み取り（ユーザー許可） | — | 進行中の案件への影響の見積 |
| R3（同じ作業枠） | `.env` を `STUDIO_AI_MODE=on` → Functions（関門）→ **直後に** Hosting（U8・U9） | 全案件で AI 版の依頼・お客様の閲覧。旧依頼口は `legacy-flow` | G-LEGAL・G-PLAT・G-DATA・L3 PASS |

- R2〜R3 の間は今の画面のまま（旧スタジオ＋アイグランの AI 欄）で業務は止まらない。**R3 の Functions と Hosting の間（数分）は旧画面から旧依頼口が拒否される**→ 作業枠は利用の少ない時間（lead が日時を提案）
- 戻し方:
  1. **R3 の戻し**: `.env` を `STUDIO_AI_MODE=internal` → Functions 再デプロイ（生成はアイグランだけ・新しい AI 版の依頼が止まり、旧依頼口が開く）＋ Hosting を前の版へ clone。**前の画面は AI 版を描けない → 戻す前に依頼中の AI 版を取り下げる**（承認済みの AI 版は approved のまま。後工程は止まらない）。お客様に AI 版を見せたこと・承認記録は戻らない。**戻した後のお客様の見え方**: 前のポータルは AI 版の目録を旧版として扱う → U9 のテスト（目録を渡しても throw せず HTML を描かない）と、R3 の前に emulator で「前の Hosting ビルド＋AI 版（approved）を seed」を 1 回確かめた結果をここに記録する（未確認のうちは [UNKNOWN]）。承認済みの AI 版の中身はお客様から見えなくなる（承認の状態・日時は残る）想定
  2. R2 の戻し: Functions のコミットを revert → 再デプロイ（データの追加は無い。SO-D1・協力会社の拒否も戻る）
  3. R1 の戻し: Rules を前の版へ（aiHtml が読めなくなるだけ）
  4. **戻せないもの**: Stitch・Anthropic へ送った内容（全案件化で範囲が広がる）、お客様の承認

## 6. 同時進行（別セッションが main へ studio-ai の修正を入れている）

- 例: 8fe1ca5・630d224・cfb27ee（本 base に含む）。以後も main へ入りうる
- **統合の前に `git fetch && git rebase origin/main`**（各単位の worktree も統合ブランチへ入れる前に）。rebase 後に Fast を全部回し直す
- 重なるファイル（先方が触った実績のある物は★）: ★`functions/src/studioAi/worker.ts`（U2）・★`src/features/studioAi/StudioAiSectionView.tsx`・★`src/features/studioAi/studioAiUi.ts`（U8）・★`tests/functions/studio-ai-worker.test.mjs`・★`tests/unit/studioAiUi.test.mjs`・★`docs/CHANGELOG.md`／可能性: `functions/src/studioAi/page.ts`（U2）・`handlers.ts`（U6）・`src/live/LiveStudioAiSection.tsx`（U8）・`src/shared/ai/studioAiSaved.ts`（U1）・`scripts/deploy-firebase.mjs`（U7）
- 衝突の解き方: 先方の修正（check notes の文言・既知名フィルタの絞り込み・NFKC）を**残して**こちらを載せ直す。意味が衝突したら止めて lead へ（独断で片方を消さない）
- ピンの枝（feat/design-pins、未マージ）は画面番号の鍵に依存（REQ G-18）。本計画の範囲外。ピンが先に入れば rebase

## 7. リスク（上位）

| # | リスク | 対策 |
|---|---|---|
| K-1 | **全案件のお客様データが外部 AI へ**（未登録の人名は伏せきれない）。契約・個人情報の論点は未判断 | G-LEGAL を関門で強制。U2 を R2 で先に効かせ、アイグランで送信スナップショットを観測 |
| K-2 | **保存型 XSS**（お客様のセッションで承認の乗っ取り） | 描画は `LiveFrame kind="after"` だけ・写しと表示の二重検査・sha 照合・Rules の write false・改ざん E2E（SO-TEST-01(b)） |
| K-3 | **全案件で後工程が止まる**（旧スタジオを外すため、Stitch 月 300 の天井・障害・on の取り消しで依頼不可） | 天井の ERROR と残りの表示（U6）。戻しは internal＋前の Hosting。代替（旧スタジオに一時的に戻す）の要否は**ユーザーへ確認の候補** |
| K-4 | 検査強化（U1）で既存の Stitch 出力が多く落ちる→作り直し費用 | U1 で手持ちの実出力 fixture の通過率を数え、落ちる率が高ければ「拒否」ではなく写すときの除去へ寄せる案を lead へ（Plan の差分） |
| K-5 | 依頼の写し（最大 180 文書）の時間・メモリが 300s/512MiB を超える | 逐次・TX 外。qa が典型 10 ページで実測（SO-D5）。超えたら版の HTML を Cloud Storage へ（DATA §10 の閾値） |
| K-6 | 同時進行の main の修正との衝突・取りこぼし | §6 の rebase 手順・重なるファイルの一覧・意味の衝突は止める |
| K-7 | SO-D1 で旧方式の案件の挙動が変わる | RA の要件更新を U5 の前提に。CHANGELOG に明記 |

## 8. 未確定（実装中に測る／確認する）

- INV-SO-1・2（G-DATA）／INV-SO-4（U9 の最初）／SO-D5（Stitch の実サイズ・写しの所要時間・ポータル 1 ページ目の表示 3 秒）／THREAT §7 の platform 項目（G-PLAT）／Stitch の規約の取り直し（lead）
- REQ・DATA の文書側の追従（RA・DBA。U と並行可。コードの書き込み範囲と重ならない）: REQ-SO §8 の reopen の行（SO-D1）・AC-40/41 の廃止の参照・DATA §9 の off/on 記述に SO-D0 への参照

## 9. Plan Review 依頼

| 観点 | 担当 | 判定 |
|---|---|---|
| 単位の分け方・書き込み範囲の素・Do Not Change・リリース順・戻し | code-reviewer | （未） |
| SO-SEC の割り当て漏れ・P-1/P-2/P-5 の妥当性 | security-engineer | （未） |

**判定欄が空のまま実装へ渡さない。G-LEGAL が無いまま R3 を出さない。**

## 10. Plan Review r1 対応（code-reviewer: REQUEST CHANGES ／ security-engineer: APPROVE WITH CONDITIONS）

| 指摘 | 変更 |
|---|---|
| CR B-1 共有の `assertDesignEditor` | P-8 を新設。`assertInHouseDesignEditor` を U0 で追加だけ、U4・U5 の依頼（新旧）・取り下げ・下書きに戻す・メモだけが使う。§3 に本体と build/quality/save/designRequest を Do Not Change。U5 の完了条件に協力会社の制作・品質の既存テスト無変更 green |
| CR H-1 U0 のテストと flags の既存 assert | U0 の範囲に新テスト 2 本と `studio-ai-callables.test.mjs:46`・`studio-ai-worker.test.mjs:574` の書き換え（仕様変更として報告） |
| CR H-2 旧 submitDesign の flags と design/index.ts | `design/index.ts` は U4 が持ち deps に flags。U5 は handler の `deps.flags?` だけ。SO-TEST-07 は新を U4・旧を U5、統合後に両方 green が完了条件 |
| CR H-3 使い回しの brief・siteText でマスクを迂回 | U2: 外部へ出す直前でマスク（使い回し経路・チェック呼び出しを含む）＋`BRIEF_BASIS_KEYS` に maskVersion。SO-TEST-05 に使い回し・チェック経路 |
| CR M-1 U8 が既存 assert を書き換える | U8 に書き換える行（liveDesignUi :172・:187-190・:206-209、studioAiUi :280）と無変更 green の行（designXss :36・buildFlowNav :121） |
| CR M-2 / SEC MED 戻した後の旧ポータル | U9 に `designVersionFrames` に AI 目録を渡すテスト。§5 の戻しにお客様の見え方と emulator の確認手順 |
| CR M-3 孤児の aiHtml | P-7 で明示的に受け入れ・warn で数え・閾値で見直し |
| CR M-4 統合の順 | §2 に順（U7 を最後） |
| SEC HIGH-1 親 CSP の固定テスト | U9 に `portalCspFixed.test.mjs` |
| SEC HIGH-2 SO-TEST-07 を新 callable に | U4 のテストに列挙 |
| SEC HIGH-3 AI 版を seed した承認系の拒否 | U5 のテストに列挙（SO-SEC-27 のカナリアを含む） |
| SEC HIGH-4 削除経路が無い | P-6 に [FACT]、U7 の DATA_RETENTION 文言、G-LEGAL の判断項目に保持・退会 |
| SEC MED R2 に U1 | §5 R2 に U1 |
| SEC MED submitLog の読み手 | P-2: `studioAiParts/ack-r{N}`（admin だけ） |
| SEC MED U9 に SO-TEST-01(a) | U9 のテストに追加 |


## 11. SO-INT（12-13 デモ用。ユーザー決定。lead-architect 承認）

目的: 12-15 のデモで、本番（STUDIO_AI_MODE=internal）のままアイグランの creative 案を **admin の代理承認**で通す。お客様には AI 版を見せない。

| 項目 | 内容 |
|---|---|
| internal の対象 | **全案件**。`studioAiEnabled(flags, pid)` は `mode in {internal, on}` だけを見る（`STUDIO_AI_PROJECT_ALLOWLIST` は読むだけで判定に使わない。値があれば起動時に warn `studioAi.allowlist.ignored`）。生成・状態取得・worker・submitStudioDesign が同じ関数を使う |
| 版の `customerVisible` | 依頼の時点で `studioAiCustomerEnabled`（mode==='on'）。目録の許可リストの項目・contentHash の入力に入れる（internal の版と on の版は同じ中身でも hash が違う） |
| サーバー | submitStudioDesign: mode が on・internal のとき通す（判定 3）。transition: お客様の approve で `source==='studio-ai' && customerVisible!==true` は `failed-precondition: not-customer-visible`。代理承認は通る（SO-SEC-19 の確認は従来どおり）。承認・代理承認の記録に `source`・`pageCount`（AI 版のみ。Sec LOW） |
| Rules | `aiHtml/{h}` のお客様の get は、版の `customerVisible == true` を追加で要求（既存の条件は残す）。キー無し・false・文字列は拒否 |
| ポータル | `customerVisible!==true` の AI 版は HTML を読まず、承認ボタンも出さず「社内で確認中です」（`PortalApprovalPage`） |
| 旧 submitDesign | `legacy-flow` で閉じるのは on のときだけ（internal では従来どおり使える。変更なし） |
| deploy guard | internal でも許可リストを要求しない（値があれば警告）。**仕様変更**: studio-guard テストの「internal: 許可リストが空 → 止まる」を「要求しない」へ変更。他の internal の条件（法務の行 `AI-SCOPE: design-studio`・費用 params・Secret・削除の配線）は据え置き |
| スタジオ UI | internal で「依頼できない」状態は無い（全案件で依頼できる）。協力会社の developer には依頼・取り下げ・下書きに戻すを出さない（BUG-1・2。assertInHouseDesignEditor と同じ規則） |
| 変更しない | `functions/.env.afro-cms-4a6ff` の値（STUDIO_AI_MODE は ユーザー・platform の作業）、旧版（template）の承認の経路、on の挙動（customerVisible=true で従来どおり） |
