# 詳細要件: 採用したデザイン（承認済みの AI 版の 1 案）の「HTML 書き出し → 手直し → 取り込み」

- **Status: DRAFT r3（RA 版。Requirement Review 前）**。作成 2026-12-14 / requirements-architect
  - r1 → r2（2026-12-14 ユーザー訂正）: 書き出し・取り込みは **3 案の段階ではなく、1 案が承認された後**の手直しのための機能。3 案の段階には書き出しを出さない
  - r2 → r3（2026-12-14 ユーザー回答）: NC-HIO-1〜3 を決定（**お客様は手直しを見て再承認する**＝§9A を新設）。NC-HIO-4〜9 は SAFE ASSUMPTION へ（NC-HIO-1 の影響で変えたものは §14 に明記）
- 規模: **XL**（お客様が承認した成果物の「その後」を新しく持つ・HTML の新しい入口＝保存型 XSS の経路・個人情報を含みうるファイルが社外のツールへ出る・後工程（制作）との関係）
- 前提の文書（書き写さない。食い違いは §3 の C-xx で解決先を持つ）:
  - `docs/design/REQ_STUDIO_AI_ONLY.md`（承認の単位 §5.1・状態遷移 §8・監査 §10。以下 REQ-SO）
  - `docs/design/REQ_STUDIO_IMAGES_PINS.md`（画像の sha 参照 §4・ピン §7。以下 REQ-IP）
  - `docs/design/DATA_STUDIO_AI_ONLY.md`（版の形 §2。以下 DATA-SO）/ `docs/design/DATA_STUDIO_IMAGES_PINS.md`
  - `docs/design/THREAT_STUDIO_AI_ONLY.md`（SO-SEC-xx）
- 次の担当: product-manager（意図: お客様に見せるか・誰が手直しするか）・lead-architect（実現性・正規化の方式）→ data-backend-architect（手直しの置き場と履歴）＋ security-engineer（新しい入口の脅威分析）→ impact-analyzer
- **この文書の AC（§13）が正**。PM 版の AC があれば「RA 版が正」とする
- ラベル: [FACT]（確認方法つき）/ [INFERENCE] / [UNKNOWN] / [DECISION] / [ASSUMPTION] / [TARGET]

---

## 1. ユーザーの決定 [DECISION ユーザー]

| # | 決定（2026-12-14 チャット） |
|---|---|
| D-HIO-1 | 流れは **AI が 3 案を作る → 1 案が選ばれる（お客様の承認 / 管理者の代理承認）→ その後**、担当者が HTML を書き出し → 手や他のツールで直し → 取り込む、を**ページごとに繰り返して、採用したデザインを仕上げる** |
| D-HIO-2 | **3 案の段階では HTML の書き出しは無い**（作業中の 3 案に書き出し・取り込みのボタンを出さない） |
| D-HIO-3 | 書き出しは 1 ページ＝1 つの `.html`（CSS は中に入れる。画像は今の参照のまま）。取り込みは**同じページ**への差し替え |
| D-HIO-4 | 例: アイグランの「応募フォーム」ページ（AI がうまく作れなかった）を手で直す |
| D-HIO-5 | **取り込みを先に作る**（12-15 のデモに間に合わない可能性は了承） |
| D-HIO-6（NC-HIO-1） | **お客様は手直ししたページを見て、もう一度承認する**（再承認）。管理者の代理承認も使える（§9A） |
| D-HIO-7（NC-HIO-2） | 取り込み・戻す・書き出し・再承認の依頼＝**admin と社内の担当開発者**。**協力会社の開発者は見るだけ** |
| D-HIO-8（NC-HIO-3） | 書き出しは**画像を埋め込む**。取り込みで使える画像は**承認版の画像だけ**（段階 1 では新しい写真を受け付けない） |

**Goal（出口）**: 承認された 1 案の各ページを、社内の担当者が安全に手直しでき、「今どれが最新の手直しか・誰がいつ何を変えたか・元の承認版はどれか」が分かり、**手直しをお客様（または管理者の代理）が再承認した版**が、制作（後工程）の基準になること。**承認済みの版そのものは変えない**（再承認は新しい版を作る）。

---

## 2. 確認した事実

| # | 事実 | 確認方法 |
|---|---|---|
| F-1 | 承認されたのは **AI 版** `projects/{pid}/designVersions/r{N}`（目録: `pages[]` の各ページに `html: { [v]: { sha, bytes } }`・`contentHash`・`customerVisible` 等）と `…/r{N}/aiHtml/{sha}`（1 案 1 文書・内容アドレス）・`…/r{N}/aiImg/{sha}`（画像）。**不変**（Admin SDK の create だけ） | DATA-SO §2.2（`DATA_STUDIO_AI_ONLY.md:44-74`）、`functions/src/design/submitStudio.ts:373-396`、REQ-IP §4 |
| F-2 | 承認の要約は `projects/{pid}.design` に `status: 'approved'`・`approvedRevision`・`selected`（案 id 1 つ）等。**案件で 1 案・全ページ** | REQ-SO G-6・§5.1 |
| F-3 | 版へ写すとき、作業中の案を信用せず `neutralizeLinks` → `replaceContactsInHtml`（連絡先の形の文字を置き換え）→ `validateStudioSavedVariant` で再検査する | `submitStudio.ts:373-396`、SO-SEC-02・05・22 |
| F-4 | **後工程（制作）は承認された HTML を読まない**: 制作の完了の宣言・承認は `design.status === 'approved'` だけを見る。制作の成果は `stagingUrl`（検証用サイトの URL）で、お客様は制作の承認でそれを見る | `functions/src/build/common.ts:51`、`functions/src/build/transition.ts:21-30,105,150`。`aiHtml` を読むコードは design・portal・studio の範囲だけ（Grep `aiHtml|aiImg`: `functions/src/design/submitStudio.ts`・`src/live/aiVersionApi.ts`・`src/features/design/aiVersionRead.ts`・`src/live/pages/PortalApprovalPage.tsx`・`LiveDesignStudioPage.tsx` 等。build/quality/release に 0 件） |
| F-5 | 品質チェック等の「制作中のサイトを見る」はデモのデータ（テンプレのデザイン id）だけを開き、**live では出ない** | `src/features/quality/SitePreviewButton.tsx:17-22` |
| F-6 | 保存した HTML の画像は URL ではない: `<img src="data:," data-pimg="<sha256>">`・背景は `data-pbg`。バイト列は別文書で、**画面が描く直前に差し込む** | `functions/src/ai/shared/studioAiImages.ts:43-44,68-83`、REQ-IP §5 |
| F-7 | 安全の検査 `checkStudioAiHtml`: `PRESENT_AFTER_CSP` の meta が無ければ `no-csp`。URL は `#`・`data:image/`（svg 以外）・`data:,`・空だけ。コメント等の読めない `<` は `unreadable-lt`。上限 300KB | `functions/src/ai/shared/studioAiSaved.ts:13,39-45,51-55,96-97` |
| F-8 | 生成の保存の順序: `neutralizeLinks` → `neutralizeFormControls` → `checkStudioAiHtml`＋`unsafeAfterHtml` → 300KB | `functions/src/studioAi/worker.ts:443-446` |
| F-9 | `buildAfterHtml` は元の `data-pimg`/`data-pbg` を消して画像を割り当て直し、Tailwind の CSS をコンパイルし直し、CSP の meta を head の先頭に入れる | `functions/src/present/afterHtml.ts:562-566,676-697` |
| F-10 | ピンの置き場は `work`（作業中の案）と `version`（版）の 2 つ。版のピンの htmlSha はサーバーが目録の `pages[].html[variant].sha` から決める。版が approved のとき、お客様は見るだけ・社内は解決のみ | `functions/src/design/pins.ts:207-212,226-244`、REQ-IP §7.3 |
| F-11 | 承認後に「下書きに戻す」（approved → draft）がある。戻すと後工程の関門が閉じ、次の依頼は新しい版 r{N+1} | REQ-SO §8 |
| F-12 | `designVersions` の書き込みは Rules で全員 false。お客様が読めるのは `dsgnVerVisible` かつ `customerVisible` のとき | `firestore.rules:624-627`（版の `designPins` の条件。版本体の行は未再確認）、SO-SEC-04・10 |

---

## 3. 矛盾・ずれ（C-xx）と解決先

| # | 内容 | 解決（案）・解決先 |
|---|---|---|
| **C-01** | 承認された版は**不変**（F-1。お客様が承認した物の証跡・contentHash）。手直しを版に書くと承認の証跡が壊れる | 版は変えない。手直しは**版とは別の置き場**（§6「手直しの系列」）に、版 r{N} の採用案を起点（第 0 版）として積む [DECISION 提案 RA → data-backend-architect が形を確定] |
| **C-02** | 後工程は承認された HTML を読まない（F-4・F-5）。手直しの成果を「誰が使うか」が今のシステムに無い | 制作の基準は**最後に承認された版**（元の承認版、または再承認された手直しの版）。制作の担当者はそれを書き出して使う。制作・品質の画面に HTML は出さず、**再承認の待ちだけを理由として出す**（§9A.5。SAFE A-HIO-11） |
| **C-03** | 承認後の手直しをお客様に**もう一度承認してもらうか** | **[DECISION ユーザー 12-14] 再承認する**（D-HIO-6）。§9A |
| **C-04** | 「画像は今の URL のまま」と、保存物の実態（F-6: URL は無く `data:,`＋sha） | **[DECISION ユーザー 12-14]** 書き出しで画像を `data:image/...;base64` で埋め込み（`data-pimg` も残す）、取り込みで**バイト列の sha256 で承認版の画像に戻す**（§7.3。D-HIO-8） |
| **C-13** | 再承認に今の「依頼 → 承認」（`design.status: approved → draft → requested`）をそのまま使うと、①依頼中は `design.status !== 'approved'` になり制作の関門が閉じ、案件詳細の制作パネルも消える（REQ-SO G-9）②取り下げると `draft` に落ち、元の承認まで外れる | 要約の `status` は `approved` のまま、**再承認の待ちを別の項目 `design.refine` に持つ**（§9A.2）。版・承認記録・承認の callable の型は今のものを使い回す [DECISION 提案 RA → lead-architect が確定] |
| **C-05** | 取り込みを `buildAfterHtml` で包み直すか CSP を足すか | `buildAfterHtml` は**使わない**（F-9: 画像の参照を消す・Tailwind の設定が要る・手直しを書き換える）。取り込み専用の正規化（§7.2）で CSP の meta を `injectCspMeta` と同じ形で入れ直す。**検査（`checkStudioAiHtml`・`unsafeAfterHtml`）は緩めない** [DECISION 提案 RA → lead-architect が方式を確定] |
| **C-06** | 版の HTML は連絡先の形の文字が置き換え済み（F-3）。応募フォームの手直しで本当の電話番号・メールを入れたい。**お客様が見るので（D-HIO-6）、再承認の版へ写すときの置き換え（SO-SEC-22）が効く** | 取り込みでは置き換えない（系列は社内の作業物。件数だけ出す）。**再承認の版へ写すときは今と同じく置き換える**（SO-SEC-22 を変えない）＝人が入れた本当の連絡先もお客様には `[連絡先]` 等で見える。これでよいかは **NC-HIO-10**（残る確認） |
| **C-07** | Claude の点検（SO-SEC-23）は依頼の前提。手直しは AI を呼ばない。**再承認でお客様に見せる**ので SO-SEC-23 の対象になる | 手直しは点検しない（費用 0 円）。代わりに、①取り込みの「内容を確認しました」②再承認の依頼のとき**手直しのページ全部を ack の対象**にする（依頼者の uid・日時を社内の記録へ。今の `ack-r{N}` と同じ型）。SO-SEC-23 の例外として security-engineer の確認が要る（§9A.3） |
| **C-08** | 承認後の「下書きに戻す」（F-11）で、手直しの起点の版が承認でなくなる | 手直しの系列は**3 案から選ばれた最初の承認版 r{N}（根の版）に結びつける**。再承認された手直しの版 r{N+k} も同じ系列に属し、系列は続く。下書きに戻したら系列は読むだけ（書き出しは可・取り込みは不可）。次に 3 案から承認された版 r{M} では新しい系列が第 0 版から始まる。引き継ぎは**しない**（担当者が書き出して新しい系列へ取り込む）[ASSUMPTION A-HIO-6] |
| **C-09** | 版のピン（お客様の指摘を含む）は版の HTML の sha に付く（F-10）。手直しで HTML が変わると位置が合わない | 版のピンは版に付いたまま（動かさない）。手直しの画面で「承認版へのピン」として一覧に出し、**表示中の手直しと sha が同じときだけ位置に出す**。**再承認の版は今の版のピンの仕組み（context `version`）にそのまま乗る**＝依頼中はお客様がピンで指摘でき（mode `on`・customerVisible のとき）、承認後は見るだけ（REQ-IP §7.3）。作業中の系列への新しいピンは段階 2（A-HIO-12） |
| **C-10** | 本番の画面はデモ（GitHub Pages）と同じにする（ユーザーの既定） | デモにも同じボタン。保存はしない（A-HIO-10） |
| **C-11** | 書き出したファイルは今のサイトの本文由来の文字（氏名を含みうる）を含む。他の AI ツールへ入れると既知名マスク（SO-SEC-12）を通らずに外部 AI へ出る | 画面の注意書き。社内の規則にも書く（A-HIO-16）・法務の候補 §15 |
| **C-12** | 旧方式（テンプレ＋文言）で承認された案件には HTML が無い（REQ-SO §9） | 手直しの機能は **AI 版（`source: 'studio-ai'`）で承認された案件だけ**。旧版は「この案件は旧方式のデザインです」で出さない |

---

## 4. 用語

- **承認版**: `design.status === 'approved'` のときの `designVersions/r{approvedRevision}`（AI 版）。そのうち `design.selected` の案を**採用案**と呼ぶ
- **根の版**: 3 案から 1 案が選ばれて最初に承認された AI 版 r{N}。手直しの系列の鍵
- **再承認の版（手直しの版）**: 手直しをお客様に確認してもらうために作る新しい版 r{N+k}（`kind: 'refine'`・採用案 1 つだけ）。§9A
- **手直しの系列**: 1 つの根の版に結びつく、ページごとの手直しの履歴。各ページの**第 0 版＝根の版の採用案の HTML**（写さず参照してよい。DBA）。取り込むたびに第 k+1 版が積まれる（追記のみ）
- **今の手直し**: 各ページの系列で「今の版」を指すもの。取り込み・戻すで動く
- **書き出し**: 今の手直し（未手直しなら第 0 版）を 1 つの `.html` としてダウンロードすること
- **取り込み**: 1 つの `.html` を、指定したページの新しい版として積み、今の手直しにすること
- **戻す**: 今の手直しを、同じページの系列の前の版に向け直すこと（新しい版として積む＝履歴は消さない）

---

## 5. 使える状態と権限

### 5.1 使える状態（サーバーで判定。画面は補助）

| 条件 | 書き出し | 取り込み・戻す | 満たさないとき（reason → 文言） |
|---|---|---|---|
| 1. 要約が `approved`・`approvedRevision` の版が AI 版（根の版か、その系列の再承認の版）（C-12） | 要 | 要 | `not-approved`「デザインが承認されると使えます」／`legacy-version`「旧方式のデザインです」 |
| 2. 下書きに戻した後の古い系列（C-08） | 可（読むだけ） | **不可** | `base-not-approved`「この手直しの元の承認は外れています」 |
| 2a. 再承認を依頼中でない（`design.refine` が空。§9A） | 可 | **不可** | `refine-pending`「お客様の確認待ちです。取り下げてから手直ししてください」[ASSUMPTION A-HIO-13。お客様が見ている物と作業を混ぜない] |
| 3. 案件が archived でない | 可 | 要 | `archived` |
| 4. 制作の完了を**依頼中・承認済み**でない（`build.status ∉ {requested, approved}`）[INFERENCE: 状態の値は `build/transition.ts:23`] | 可 | 要（SAFE A-HIO-8＝旧 NC-HIO-4。不可＝制作を戻してから） | `build-locked`「制作の確認を依頼中・承認済みです。制作を戻してから手直ししてください」 |
| 5. 対象ページが承認版の `pages[]` にある（お客様と合意したページだけ。REQ-SO NC-SO-5） | 要 | 要 | `permission-denied`（存在を区別しない） |
| 6. 画面が見ていた今の手直しと同じ（`expectCurSha`） | — | 要 | `state-moved`「別の操作で変わりました。読み込み直してください」 |
| 7. `STUDIO_AI_MODE` が `internal` か `on` | 要 | 要 | `disabled` [ASSUMPTION A-HIO-1] |
| 8. レート制限 [TARGET] 1 案件 10 分に 20 回 | — | 要 | `rate-limited` |

- 承認の経路（お客様本人・管理者の代理承認）は区別しない。internal（お客様に見せない）での代理承認の後も使える（アイグランの例）
- **3 案の段階（none / draft / requested）では、作業中の 3 案・依頼中の版のどちらにも書き出し・取り込みを出さない**（D-HIO-2。サーバーも条件 1 で拒否）
- 1・2・3・4・6 は**同じ TX の中で**判定する（下書きに戻す・制作の宣言/依頼の TX と同じ project 文書を読むので直列化される）

### 5.2 Permission Matrix

| 操作 | admin | 担当開発者（社内） | 担当開発者（協力会社） | 担当外 | お客様 | 制御する場所 |
|---|---|---|---|---|---|---|
| 手直しの系列（作業中）を見る | ○ | ○ | ○（見るだけ） | × | ×（お客様が見るのは再承認の版だけ） | Rules（admin・担当だけ。系列にお客様の分岐を書かない） |
| 書き出し | ○ | ○ | ×（D-HIO-7） | × | × | UI＋ Rules（読める人＝組める人。協力会社の × は UI だけ [INFERENCE]） |
| 取り込み・戻す | ○ | ○（D-HIO-7） | ×（`permission-denied`） | × | × | **callable**（TX で `accounts/{uid}` の role・status・`affiliation`・担当・案件を読み直す。`affiliation` はサーバーの値） |
| 再承認の依頼・取り下げ | ○ | ○（社内） | × | × | × | callable（SO-SEC-17 と同じ判定） |
| 再承認の代理承認 | ○（担当外も） | × | × | × | × | callable（`assertProxyAdmin`・理由必須） |
| 再承認（本人） | × | × | × | × | ○（mode `on`・customerVisible のときだけ） | callable（`assertProjectClient`） |
| 再承認の版を見る | ○ | ○ | ○ | × | ○（mode `on`・customerVisible・依頼中か承認済みのとき） | Rules（版。§9A.6） |

- callable がクライアントから受け取るのは **projectId・pageKey・html・expectCurSha・requestId・confirmReviewed**（戻すは projectId・pageKey・toRev・expectCurSha・requestId）だけ。版の番号・案・系列の版の番号・origin・作成者・画像の目録はサーバーが決める
- 他人の案件・存在しないページ: `permission-denied`（存在を区別しない文言）
- 既存と同じ `callableOpts`（`enforceAppCheck` を引き継ぐ）

---

## 6. 手直しの系列（データ要件。data-backend-architect への入力）

| 項目 | 要件 |
|---|---|
| 鍵 | 案件 × **起点の承認版の番号 r{N}** × pageKey。案は `design.selected`（承認時に固定）なので鍵に入れなくてよいが、記録には残す |
| 第 0 版 | 承認版の `pages[].html[selected].sha` の HTML（`aiHtml/{sha}`）。写さず参照でよい |
| 第 k 版（k≥1） | HTML（≤300KB・内容アドレス推奨＝同じ HTML は 1 文書）・htmlSha256・bytes・画像の参照の目録（sha のみ）・**origin**（`import` / `revert`）・revert なら戻した先の版の番号・前の版の sha・作成者 uid・作成日時 |
| 今の手直し | ページごとに「今の版の番号・sha」。取り込み・戻すで TX の中で動かす |
| 不変 | 第 k 版は作成のみ・更新不可（追記のみ）。**承認版（目録・aiHtml・aiImg・contentHash・承認記録）には一切書かない**（AC-HIO-03） |
| 上限 | [TARGET] 1 ページ 50 版。超えたら取り込み不可（「履歴が上限です」）。合計の大きさは 50×300KB/頁で、DBA が置き場（Firestore の文書 1MB 未満）を決める |
| 保持 | 案件の削除まで [ASSUMPTION A-HIO-7。承認版と同じ。`purgeStudioAiProject` の対象に入れるかは SO-SEC-26 と同じ判断を DBA・security] |
| Delete Behavior | 案件の削除 → Cascade。下書きに戻す → **Retain（読むだけ）**。ページの AI 案の削除（作業中）→ 影響なし（系列は版に結びつく） |
| 値の出所 | HTML＝staff のブラウザ（**信用しない**。サーバーで正規化・検査）。sha・版の番号・作成者・時刻＝サーバー |
| 既存データの移行 | 無し（今ある承認版から第 0 版を参照するだけ） |
| 読める人 | admin・担当（協力会社を含む）。**系列にお客様の分岐を Rules に書かない**（お客様が見るのは §9A の再承認の版＝`designVersions` の写しだけ） |

---

## 7. 取り込み（優先 1）

### 7.1 流れ（画面）

ファイル選択 → 画面の検査（§7.2 B-1〜B-6）→ **今の手直しと並べてプレビュー**（`LiveFrame kind="after"`・sandbox=""・CSP。SO-SEC-01 と同じ部品）→「自動で直す点」「連絡先の形の文字 n 件」「AI の点検はありません」の表示 →「内容を確認しました」のチェック → 取り込む → 結果（新しい版の番号）

### 7.2 ファイルの検査と正規化（順序を固定する）

**画面（ブラウザ）で行うこと**（使いやすさのため。安全の根拠にしない）:

| # | 処理 | 失敗時の文言 |
|---|---|---|
| B-1 | 拡張子 `.html` / `.htm` だけ（MIME は信用しない） | 「HTML ファイル（.html）を選んでください」 |
| B-2 | 元のファイル ≤ [TARGET] 10MB（画像を埋め込んだ書き出しを読み戻せる大きさ） | 「ファイルが大きすぎます（10MB まで）」 |
| B-3 | 先頭が PDF・ZIP・画像などのバイナリの印でない・NUL を含まない | 「HTML として読めません」 |
| B-4 | UTF-8 として厳密に読む（`TextDecoder('utf-8', { fatal: true })`）。BOM は外す。`<meta charset>` が utf-8 以外なら拒否 | 「文字コードは UTF-8 で保存してください」 |
| B-5 | 埋め込み画像を参照へ戻す（§7.3） | §7.3 |
| B-6 | 書き出しの印（§8.1）: 別の案件の系列・別のページなら**拒否**。印が無い・元の sha が今の手直しと違うなら確認ダイアログ（「書き出した後に別の手直しが取り込まれています。上書きしますか」） | 「別のページのファイルです」 |

**サーバー（callable）で行うこと**（正。画面の処理を信用せず全部やり直す）:

| # | 処理 | 結果 |
|---|---|---|
| S-1 | 入力の形: `html` は空でない文字列・UTF-8 で ≤300KB（正規化の前にも見る）・`confirmReviewed === true` | `shape` / `too-large` / `not-confirmed` |
| S-2 | **自動で直すもの**（安全に直せるものだけ）: NUL・コメント `<!-- -->` の除去、`meta http-equiv`（CSP を含む）の除去 → `PRESENT_AFTER_CSP` の meta を head の先頭に 1 つ入れる（`injectCspMeta` と同じ形）、`<meta charset="utf-8">` に揃える、タグとして読めない `<` を `&lt;`（`buildAfterHtml` F3 と同じ）、`<link>` の除去 | 直したことを `fixed[]` で返す（画面で「自動で直した点」） |
| S-3 | `neutralizeLinks` | 自動 |
| S-4 | `neutralizeFormControls`（応募フォームの入力欄・ボタンは飾りに。SO-SEC-06a と同じ） | 自動 |
| S-5 | 画像の参照の検査（§7.3 R-3〜R-6） | `image-*` |
| S-6 | `checkStudioAiHtml` と `unsafeAfterHtml`。**1 つでも当たれば拒否**。script・on* 属性・iframe 等・外部 URL（img・CSS `url()`・`@import`）・`javascript:`・`target`・動く SVG・`data:image/svg` は**自動で消さない**（気づかないまま見た目が変わるのを避ける） | `unsafe-html`＋`codes[]` |
| S-7 | `data:image/` が残っていれば拒否（新しい画像。§7.3 R-4） | `image-new` |
| S-8 | 正規化後 ≤ `STUDIO_AI_HTML_MAX_BYTES`（300KB） | `too-large` |
| S-9 | `htmlSha256` を計算。今の手直しと同じなら**書かずに成功**（`unchanged: true`） | 冪等 |

- 連絡先の置き換え（`replaceContactsInHtml`）は取り込みでは**掛けない**（SAFE A-HIO-9）。検出だけして件数を返し、「再承認の版ではお客様に `[連絡先]` 等で見えます」と出す（C-06・NC-HIO-10）
- 文書の形（`<html>`・`<head>`・`<body>`）は直さない。`<head>` が無いときの CSP の挿入先は INV-HIO-1
- CSS は `<style>` と `style` 属性だけ。**Tailwind の class を新しく書いても CSS は作られない**（コンパイルしない。C-05）→ 画面の注意書き
- 書き出し → 手を入れずに取り込み、で `unchanged: true` になること（AC-HIO-06）[TARGET。変わるなら理由を lead-architect が記録]

### 7.3 画像

| # | 規則 |
|---|---|
| R-1 | 使える画像は、**根の版の画像**（`designVersions/r{N}/aiImg/{sha}`）だけ（ページを問わない）[DECISION ユーザー 12-14 D-HIO-8]。再承認の版は根の版の画像を自分の `aiImg` へ写す（今の依頼と同じ。版が単独で描ける） |
| R-2 | 画面（B-5）: `<img src="data:image/(png|jpeg|webp);base64,…">` と style の `url(data:image/…)` のバイト列の sha256 が R-1 と一致すれば、`src="data:,"`＋`data-pimg="<sha>"`（背景は `data-pbg`）の保存形に戻す。**`data-pimg` が他のツールで消されていても、バイト列で戻せる** |
| R-3 | サーバー: `studioImageRefs` の sha が全部 R-1 に存在し `isStudioImageDoc` を通る。欠けていれば `image-missing`「使えない画像が含まれています（n 枚）」 |
| R-4 | 一致しない埋め込み画像（新しい写真）は**拒否**（`image-new`「新しい画像は取り込めません。承認されたデザインの画像だけ使えます」）[DECISION ユーザー 12-14 D-HIO-8。段階 2 で受け付けるなら別に要件化] |
| R-5 | 外部 URL の画像は検査で `external-url`（今の規則のまま。緩めない） |
| R-6 | 参照の数 ≤ `STUDIO_IMAGE_LIMITS.perRun`（20） |
| R-7 | サーバーが参照の目録（sha の一覧）を組んで版に書く。承認版の画像は版と同じく消えない（作業中の画像の GC の対象外）[INFERENCE: GC は `studioAiPages` 配下だけ。`worker.ts:341-350`] |
| R-8 | 「イメージ画像（AI 生成）を含みます」の表示は今の判定（`usesAiGeneratedImages`）のまま |

### 7.4 保存（1 つの TX）

1. §5.1 の条件を TX の中で読み直す（project・account・系列の今の手直し・承認版の目録）
2. 第 k+1 版を作成（§6 の項目。`origin: 'import'`）
3. 今の手直しを第 k+1 版へ
4. 監査の記録（§11）を同じ TX で作る
5. **承認版・承認記録・要約（`design.*`）・作業中の 3 案・`meta/lock`・費用の台帳は変えない**（AI を呼ばない。費用 0 円）

### 7.5 失敗時（ユーザーに見えるもの）

| reason / code | 文言（案。PM が確定） |
|---|---|
| `script` / `event-handler` | 「動く処理（script・onclick 等）は使えません。削除してから取り込んでください」 |
| `external-url` | 「外部のファイル・画像・フォントへの参照は使えません（n か所）」 |
| `target` / `js-url` / `svg-*` / `bad-tag` | 「使えない書き方が含まれています: {種類}」 |
| `too-large` | 「大きすぎます（画像を除いて 300KB まで）」 |
| `image-new` / `image-missing` | §7.3 |
| `not-approved` / `base-not-approved` / `build-locked` / `state-moved` / `archived` | §5.1 |
| 通信・サーバーの失敗 | 「取り込めませんでした。今の手直しは変わっていません」 |

- 拒否したときは何も書かない（部分的な保存をしない）

---

## 8. 書き出し（優先 2）

### 8.1 中身

| 項目 | 要件 |
|---|---|
| 対象 | 承認版の採用案の 1 ページの**今の手直し**（未手直しなら第 0 版＝承認版の HTML）。系列の過去の版も選んで書き出せる [ASSUMPTION A-HIO-3] |
| 3 案の段階 | **書き出せない**（作業中の 3 案・依頼中の版・採用されなかった案にボタンを出さない。D-HIO-2） |
| 検査 | 組む前に保存物を `validateStudioSavedVariant` 相当で検査（sha の再計算）。落ちる版は書き出せない |
| CSS / CSP | 保存物の `<style>`・CSP の meta のまま（ファイルをブラウザで開いても script・外部読み込みは動かない） |
| 画像 | [DECISION ユーザー 12-14 D-HIO-8] 参照中の画像を（今の画面の差し込みと同じ検査をしてから）`data:image/...;base64` で埋め込み、`data-pimg`/`data-pbg` は残す。読めない画像は灰色の枠のまま |
| 文字コード | UTF-8（BOM なし）・`<meta charset="utf-8">` |
| 書き出しの印 | head に `<meta name="afro-studio-export" content="v1;r{N};{pageKey};{版の番号};{htmlSha256}">`。**pid・会社名・uid は入れない**。取り込みの確認（B-6）だけに使い、権限の根拠にしない |
| ファイル名 | `{ページ名}_手直し{版の番号}_{YYYYMMDD}.html`（使えない文字は `_`。会社名・サイト名は入れない）[ASSUMPTION A-HIO-4] |
| 組む場所 | ブラウザ（Firestore の読み取りだけ。サーバーの処理なし・AI なし）。サーバーの記録は作らない [ASSUMPTION A-HIO-5] |

---

## 9. 戻す（取り込みの取り消し）

- 「この版に戻す」: 系列の任意の前の版（第 0 版＝承認版を含む）を選び、**同じ HTML を指す新しい版**（`origin: 'revert'`・戻した先の番号）を積んで今の手直しにする。履歴は消さない（追記のみ）
- 条件は取り込みと同じ（§5.1）。権限も同じ
- 取り込みより先に作るのを推奨（誤って取り込んだときの唯一の戻り道。追記のみの系列なら実装は取り込みと同じ TX の形）

---

## 9A. 再承認（お客様が手直しを見て、もう一度承認する）[DECISION ユーザー 12-14 D-HIO-6]

### 9A.1 流れ

1. 担当者（admin・社内の担当開発者）がページを手直しする（§7。何回でも。系列は社内の作業）
2. 「手直しの確認を依頼」→ サーバーが**再承認の版 r{N+k}** を作り、`design.refine` を「依頼中」にする（1 TX）
3. お客様（mode `on`）がポータルで変わったページを見て承認する。または admin が代理承認する（internal の案件＝アイグランは代理承認だけ。SO-INT と同じ）
4. 承認 → `approvedRevision` が r{N+k} になり、`design.refine` が空に。**これが制作の新しい基準**
5. 直したいことがあれば: お客様は依頼中の版にピンで指摘（今の仕組み）→ 担当者が取り下げ → 手直し → もう一度依頼。**お客様の「差し戻し」ボタンは作らない**（REQ-SO A-SO-3 と同じ）

### 9A.2 要約の持ち方（C-13）[DECISION 提案 RA → lead-architect / data-backend-architect]

| 項目 | 依頼中 | 承認後 | 取り下げ後 |
|---|---|---|---|
| `design.status` | **`approved` のまま** | `approved` | `approved` |
| `design.approvedRevision`・`selected` | 前の承認のまま（制作の基準は変わらない） | r{N+k}・selected は同じ | 前のまま |
| `design.refine`（新） | `{ status: 'requested', revision: N+k, rootRevision: N, requestedAt, requestedBy, contentHash, changedPages }` | 空（`null`） | 空 |
| `design.revision`（お客様が読む版の番号） | 変えない [INFERENCE: ポータルは `refine.revision` を別に読む。`src/live/design.ts:183` の `clientVersionToRead` に分岐を足す] | r{N+k} | 変えない |

- 採らない案: 今の `approved → draft → requested` を使う（C-13 の ①②）。`下書きに戻す`（REQ-SO §8）は今のまま残す（3 案からやり直すとき用）

### 9A.3 依頼できる条件（サーバーで判定）

| # | 条件 | reason |
|---|---|---|
| 1 | 依頼者が admin・社内の担当開発者（協力会社は不可） | `permission-denied` |
| 2 | archived でない | `archived` |
| 3 | `design.status === 'approved'`・承認版が AI 版・`design.refine` が空 | `state` / `refine-pending` |
| 4 | 制作が依頼中・承認済みでない（A-HIO-8） | `build-locked` |
| 5 | 系列の今の手直しが、**今の承認版と 1 ページ以上違う** | `no-changes`「承認済みのデザインから変わったページがありません」 |
| 6 | 全ページの今の手直しが、写す時の再検査（`neutralizeLinks` → `replaceContactsInHtml` → `validateStudioSavedVariant`。SO-SEC-02・05・22。**今の依頼と同じ順序・同じ関数**）に通り、参照する画像が根の版にそろう | `pages-not-ready`（ページ名つき） |
| 7 | 変わったページ全部を ack（「手直しの内容を確認しました」）。Claude の点検の代わり（C-07） | `checks-unacknowledged` |
| 8 | サイトマップが今も承認済みで、根の版の前提（`basis.sitemapRevision`）と同じ | `sitemap-changed`「サイトマップが変わっています。3 案からやり直してください」 |
| 9 | `STUDIO_AI_MODE` が `internal` か `on`。`internal` は `customerVisible: false`（お客様に見せない・代理承認だけ）。`on` は `customerVisible: true`（SO-SEC-15・16 と同じ。法務の記録の関門も同じ） | `disabled` |

### 9A.4 再承認の版の中身（今の AI 版の形を使い回す）

- 置き場は今と同じ `designVersions/r{N+k}`（目録）＋ `aiHtml/{sha}` ＋ `aiImg/{sha}`。**作成のみ・不変**（SO-SEC-04）
- 目録: `source: 'studio-ai'`・**`kind: 'refine'`**・`rootRevision: N`・`prevApprovedRevision`・**`offered: [selected]`（採用案 1 つだけ）**・`pages[]` は**根の版と同じページ・同じ順序**（合意範囲を変えない）・各ページ `html[selected]` は今の手直しの写し・**`changedPages[]`**（前の承認版と sha が違う pageKey）・`basis` は根の版のまま・`contentHash`（今の式を `offered` 1 つで計算。`kind` を式に入れるかは DBA）
- 入れない: 系列の版の番号・取り込んだ人・監査の記録・ファイル名（SO-SEC-11 の許可リスト型の写し）
- 承認の callable は今の `transitionDesign`（approve / proxyApprove）の判定を使い回す: `revision`・`contentHash` 一致・`variant ∈ offered`（＝selected だけ）・サイトマップの前提（SO-SEC-19）。**再承認の版の承認は `design.refine.revision` に対して行い、`status` は変えない**（§9A.2）
- 承認記録: 今と同じ `approvals/design-r{N+k}-{submit|withdraw|approve|proxyApprove}`。足すのは `kind: 'refine'`・`changedPageCount`（お客様に見えてよい値だけ。SO-SEC-21）

### 9A.5 依頼中の後工程（制作・品質・リリース）

| 操作 | 依頼中の扱い | 理由の文言（案） |
|---|---|---|
| 制作の完了の宣言（declare）・依頼（submit）・承認（approve / proxyApprove） | **拒否** `design-refine-pending` | 「デザインの変更をお客様が確認中です」 |
| 検証用 URL の変更（updateUrl）・制作の取り下げ・戻す | 可（今のまま） | — |
| 品質チェック・リリース | 制作が承認済みなら A-HIO-8 で再承認の依頼自体ができないので、依頼中に始まることは無い。サーバーでも `design.refine` が空でなければ開始を拒否（多重の防御） | 同上 |
| 案件詳細・工程ナビ | 「デザイン済み」は済みのまま（`status === 'approved'`）。制作パネルは**出したまま**、押せないボタンに理由を出す | 同上 |

- 判定は各 callable の TX で `project.design.refine` を読む（画面に頼らない）。`designApproved()`（`build/common.ts:51`）は変えず、**別の判定を足す**

### 9A.6 お客様ポータル

- 依頼中: 第 4 段に「デザインの変更の確認」を出す。**採用案 1 つ・変わったページに「変更あり」**・前の承認版と並べて比べられる。承認はページまとめて 1 回（A-SO-1 と同じ）。iframe・検査は今の AI 版と同じ（SO-SEC-01・03）
- 承認後: 最新の承認版を出す。前の承認版は「前の版」として読める [ASSUMPTION A-HIO-14]
- Rules: お客様が読める版は「承認版」「依頼中の版（今の `revision`）」に加えて「**依頼中の再承認の版（`refine.revision`）**」。条件は今と同じく `customerVisible == true`（`dsgnVerVisible` の分岐を足す。security-engineer）
- お客様に出さない: 系列・取り込んだ人・監査の記録・「手直し」という語（内部の印。お客様向けは「デザインの変更」）[ASSUMPTION A-HIO-15]

### 9A.7 状態遷移（`design.refine`）

| 今 → 操作 | 結果 |
|---|---|
| 空 → 依頼 | requested（r{N+k} を作る） |
| requested → 承認 / 代理承認 | 空。`approvedRevision = N+k` |
| requested → 取り下げ（理由必須・お客様に見える） | 空。`approvedRevision` は前のまま。r{N+k} は残る（不変の記録） |
| requested → 下書きに戻す（3 案からやり直す） | **不可**（先に取り下げ）[ASSUMPTION] |
| requested → 取り込み・戻す | 不可（`refine-pending`。A-HIO-13） |
| requested → サイトマップの差し戻し | 承認・代理承認は拒否（今の E-6 と同じ）。取り下げは可 |
| archived | すべて拒否・見るだけ |

**あり得ない組み合わせ**（起きたらログ・表示しない）: `refine` が requested なのに `status !== 'approved'`／`refine.revision` の版の `offered` が 1 つでない・`selected` と違う／`refine.revision ≤ approvedRevision`。

---

## 10. 冪等・同時実行・他の操作との関係

| 場面 | 挙動 |
|---|---|
| 同じボタンを 2 回 | 2 回目は `expectCurSha` が古い → 中身が同じなら `unchanged`（成功）、違えば `state-moved`。版は 1 つだけ積まれる |
| 同じ `requestId` の再送 | 前の結果を返す（新しく書かない）[TARGET。置き場は DBA] |
| 2 人が同じページに同時に取り込み | 後の方が `state-moved` |
| 取り込み中に「下書きに戻す」（デザイン） | 両方が project を TX で読むので直列化。戻すが先 → 取り込みは `base-not-approved`。取り込みが先 → 戻した後、系列は読むだけ |
| 取り込み中に制作の完了の依頼 | 直列化。依頼が先 → `build-locked`（A-HIO-8） |
| 承認後に作業中の 3 案を作り直す | 今の規則で approved の間は生成不可（SO-SEC-20）。系列に影響なし |
| 承認版のピンの解決（社内） | 系列と独立（版に付く）。手直しの画面からも解決できる（今の権限のまま） |
| 取り込みと再承認の依頼が同時 | 依頼の TX は系列の今の手直し（ページごとの sha）を読み直し、画面が見ていた組（`expectWorkHash` と同じ型）と違えば `state-moved`。依頼が先なら取り込みは `refine-pending` |
| 再承認の依頼と制作の宣言・依頼が同時 | 両方が project を TX で読むので直列化。依頼が先 → 制作は `design-refine-pending`。制作が先 → 依頼は `build-locked` |
| 再承認の同じ依頼の再送 | 同じ組（系列の sha の組）なら既存の r{N+k} を返す（版を 2 つ作らない。今の依頼の冪等と同じ） |

---

## 11. 監査・記録・ログ

| 記録 | 中身 | 保持 |
|---|---|---|
| 系列の各版 | §6（作成者・日時・origin・前の sha） | 案件の削除まで |
| 取り込み・戻すの記録 | uid・時刻・pid・起点の版 r{N}・pageKey・案・操作・前後の sha・バイト数・画像の参照数・自動で直した点の種類・連絡先の形の件数・結果コード | 案件の削除まで。**お客様・協力会社は読めない** |
| 構造化ログ | `event: 'design.refine'`（`op: import / revert`）・pid・rev・pageKey・uid・result・codes・bytes・refs・durationMs | Cloud Logging の既定 |

- **ログ・記録に HTML・本文・ファイル名を出さない**（SO-SEC-27 と同じ型。canary テスト）
- 取り込み・戻すは承認記録（`approvals/design-r{N}-*`）に書かない（社内作業）。再承認の依頼・取り下げ・承認・代理承認は §9A.4 のとおり今と同じ承認記録を作る
- 再承認の依頼の ack（C-07）は今の `ack-r{N}` と同じ型で社内の記録へ（お客様が読む承認記録には置かない）

### 11.1 実行主体・観測手段（項目 21）

| 事象 | 実行主体 | 観測手段 |
|---|---|---|
| 取り込み・戻す | callable（同期） | 画面の結果・系列の一覧・監査の記録・ログ |
| 手直しの成果を制作が使う | 人（制作の担当者が**最新の承認版**を書き出す） | スタジオの「最新の承認版 r{N+k}・承認日時・承認者（本人 / 代理）」。**自動で制作へ渡す仕組みは無い**（C-02） |
| 再承認の待ち | お客様 / admin（人） | スタジオ・案件詳細・制作パネルに「お客様の確認待ち（n 日）」。**催促の通知は作らない**（今の依頼と同じ。通知が要るなら別機能）[ASSUMPTION] |
| 拒否の多発 | ログ | [TARGET] `unsafe-html` が 1 日 50 件超で WARN（監視の設定は platform-engineer） |
| 保持期限・失効・通知・集計 | — | **該当なし**（バッチ・通知を作らない） |

---

## 12. 画面要件（designer へ。見た目は決めない）

1. 置き場: デザインスタジオ（`/ai-studio/design`・`/dev/design`）の**承認済みの表示の中**に「採用したデザインの手直し」の区画。承認前は出さない（D-HIO-2）
2. ページ一覧: ページ名・今の手直しの版の番号（第 0 版なら「承認のまま」）・最終更新の人と日時・承認版へのピンの件数（未解決 n）
3. ページを開くと: 今の手直しの表示（端末幅の切替は今の部品）・「承認版と比べる」・履歴（版の番号・origin・人・日時）・書き出す・取り込む・この版に戻す
4. 承認版へのピン（お客様の指摘を含む）を一覧で出し、第 0 版の表示のときだけ位置に重ねる（C-09）
5. 書き出しの近くに注意: 「お客様のサイトの文章が含まれます。社外の AI サービスに貼り付けないでください」（C-11）
6. 押せない状態は理由を出す（隠さない）。協力会社の開発者には書き出し・取り込み・依頼を出さない（D-HIO-7）
7. キーボードだけでファイル選択・確認・取り込み・戻す・依頼が行える（ドラッグ＆ドロップは補助。WCAG 2.2 AA 2.5.7）。結果は `aria-live` で読まれる
8. 「手直しの確認を依頼」: 変わったページの一覧（承認版と並べて比べられる）・連絡先の置き換えの件数・ページごとの ack のチェック → 依頼。依頼中は「お客様の確認待ち」・取り下げ・代理承認（admin）。承認の区画（REQ-SO §6.1-3）と同じ場所・同じ部品
9. お客様ポータル: §9A.6

### 12.1 失敗時（再承認）

| reason | 文言（案） |
|---|---|
| `no-changes` / `refine-pending` / `build-locked` / `sitemap-changed` / `checks-unacknowledged` | §9A.3 |
| `pages-not-ready` | 「表示できないページがあります: {ページ名}」 |
| `design-refine-pending`（制作側） | 「デザインの変更をお客様が確認中です」 |

---

## 13. 受け入れ基準（AC。この文書が正）

テストの置き場（案）: `tests/functions/design-refine.test.mjs`（REF）・`tests/unit/designRefineIo.test.mjs`（IO）・`tests/rules/design-refine.test.mjs`（RUL）・E2E。

| AC | 内容 | テスト |
|---|---|---|
| **AC-HIO-01** | 要約が none / draft / requested のとき、作業中の 3 案・依頼中の版のどちらにも書き出し・取り込みのボタンが無く、取り込みの callable は `not-approved` で拒否する | REF-01・E2E-01 |
| **AC-HIO-02** | 承認済み（本人・代理のどちらでも）の AI 版で、採用案のページに正しい HTML を取り込むと第 k+1 版が積まれ、今の手直しがそれを指す | REF-02 |
| **AC-HIO-03** | 取り込み・戻すの前後で、承認版の目録・`aiHtml`・`aiImg`・`contentHash`・承認記録・要約 `design.*` が 1 バイトも変わらない | REF-03 |
| **AC-HIO-04** | 権限（D-HIO-7）: 取り込み・戻す・再承認の依頼・取り下げは admin・社内の担当開発者だけ可。協力会社（`affiliation` はサーバーの値）・担当外・お客様・未ログイン・inactive は拒否。callable を直接呼んでも同じ | REF-04 |
| **AC-HIO-05** | script・on* 属性・iframe・外部 URL（img src・CSS url()・@import）・`javascript:`・`target`・`data:image/svg` を含む HTML は `unsafe-html`＋`codes[]` で拒否され、何も書かれない。**検査の関数（`checkStudioAiHtml`・`unsafeAfterHtml`）の差分が 0** | REF-05・IO-01 |
| **AC-HIO-06** | 書き出したファイルを手を入れずに取り込むと `unchanged: true` で、何も書かれない | IO-02・REF-06 |
| **AC-HIO-07** | コメント・他の CSP の meta・`<link>`・読めない `<` は自動で直され `fixed[]` に返る。保存された HTML の CSP の meta は `PRESENT_AFTER_CSP` と完全一致で 1 つだけ | REF-07 |
| **AC-HIO-08** | 応募フォーム（`form`・`input type=text`・`textarea`・`select`・`button type=submit`）を含む HTML は飾りに置き換えられて取り込める | REF-08 |
| **AC-HIO-09** | 正規化後 300KB 超は `too-large`。画像を埋め込んだ数 MB の書き出しファイルは、画面で参照に戻して 300KB 以下なら取り込める | REF-09・IO-03 |
| **AC-HIO-10** | UTF-8 でない・Shift_JIS の charset 宣言・NUL を含む・拡張子違いのファイルは画面で拒否され、サーバーも不正な入力・空文字・`confirmReviewed` 無しを拒否する | IO-04・REF-10 |
| **AC-HIO-11** | 埋め込み画像のバイト列が承認版の画像と一致すれば参照に戻る（`data-pimg` が消されていても）。一致しない画像は `image-new`、存在しない sha は `image-missing` | IO-05・REF-11 |
| **AC-HIO-12** | 別の系列・別のページの書き出しの印があるファイルは画面で拒否。印が無い・元の sha が古いときは確認ダイアログが出る | IO-06・E2E-02 |
| **AC-HIO-13** | 下書きに戻した後は古い系列が読むだけ（書き出し可・取り込み/戻すは `base-not-approved`）。次に承認された版では第 0 版から新しい系列が始まる | REF-12 |
| **AC-HIO-14** | 制作の完了が依頼中・承認済みなら、取り込み・戻す・再承認の依頼は `build-locked`（A-HIO-8） | REF-13 |
| **AC-HIO-15** | 戻すは前の版と同じ HTML を指す新しい版を積み、履歴の件数が 1 増える（消えない）。第 0 版へも戻せる | REF-14 |
| **AC-HIO-16** | 承認版のピンは系列の画面に一覧で出て、第 0 版の表示のときだけ位置に出る。手直し後もピンの文書（ctx・htmlSha）は変わらない | REF-15・E2E-03 |
| **AC-HIO-17** | 取り込みは AI（Stitch・Claude）を呼ばず、費用の台帳・作業中の 3 案・`meta/lock` を変えない | REF-16 |
| **AC-HIO-18** | 取り込み・戻すの監査の記録が 1 件ずつ作られ、HTML・本文・ファイル名を含まない。ログも同じ（canary） | REF-17 |
| **AC-HIO-19** | 系列・監査の記録は誰もクライアントから書けず、お客様・担当外は読めない。協力会社は系列を読めるが監査の記録は読めない | RUL-01 |
| **AC-HIO-20** | 同時の 2 つの取り込みで片方は `state-moved`。同じ内容の 2 回目は版を増やさない | REF-18 |
| **AC-HIO-21** | 手直しの表示は `sandbox=""` の `LiveFrame` だけで描かれる（新しい描画部品なし・`dangerouslySetInnerHTML` の Grep 0 件）。表示の前に sha を再計算して照合する | REF-19・E2E-04 |
| **AC-HIO-22** | 書き出しのファイルは UTF-8・`PRESENT_AFTER_CSP` の meta・保存物の `<style>`・書き出しの印を持ち、pid・会社名・uid を含まない | IO-07 |
| **AC-HIO-23** | 取り込み・戻すだけでは、お客様ポータルの表示・承認記録・PDF が変わらない（お客様に見えるのは §9A の依頼の後だけ） | E2E-05 |
| **AC-HIO-24** | ファイル選択・確認・取り込み・戻すがキーボードだけで行え、結果が `aria-live` で読まれる | E2E-06 |
| **AC-HIO-25** | 旧方式（テンプレ）で承認された案件には手直しの区画が出ず、callable は `legacy-version` | REF-20 |
| **AC-HIO-26** | デモ（GitHub Pages）にも同じ区画（再承認の依頼を含む）が出て、A-HIO-10 のとおりその場の表示だけで動く（保存しない） | E2E-07 |
| **AC-HIO-27** | 再承認の依頼で `designVersions/r{N+k}` が 1 つ作られ、`kind: 'refine'`・`offered: [selected]`・根の版と同じページ・同じ順序・`changedPages[]`・`contentHash` を持ち、根の版・前の承認版は変わらない。系列の版の番号・取り込んだ人を含まない（項目の集合をテストで固定） | REF-21 |
| **AC-HIO-28** | 依頼の間も `design.status === 'approved'`・`approvedRevision` は前のまま。`design.refine` が requested になる | REF-22 |
| **AC-HIO-29** | §9A.3 の条件を 1 つでも欠くと依頼は拒否され、ページ名つきの理由が出る（`no-changes`・`refine-pending`・`build-locked`・`pages-not-ready`・`checks-unacknowledged`・`sitemap-changed`） | REF-23 |
| **AC-HIO-30** | 写す時に `neutralizeLinks` → `replaceContactsInHtml` → `validateStudioSavedVariant` が今の依頼と同じ順序で掛かり、改ざんした系列の HTML（script を足したもの）は `pages-not-ready` で版にならない | REF-24 |
| **AC-HIO-31** | お客様（mode `on`・customerVisible）は依頼中の再承認の版を見て、採用案 1 つで全ページまとめて承認でき、`approvedRevision` が r{N+k} になる。variant が selected 以外・`contentHash` 不一致は拒否 | REF-25・E2E-08 |
| **AC-HIO-32** | admin の代理承認（理由必須）で同じ結果になり、承認記録に代理・`kind: 'refine'`・変わったページ数が残る。internal の案件では `customerVisible: false` で、お客様の承認・閲覧は拒否される | REF-26・RUL-02 |
| **AC-HIO-33** | 取り下げ（理由必須）で `design.refine` が空になり、`status`・`approvedRevision` は前のまま。r{N+k} は残る | REF-27 |
| **AC-HIO-34** | 依頼中は制作の宣言・依頼・承認・代理承認が `design-refine-pending` で拒否され、検証用 URL の変更・制作の取り下げは今どおりできる。案件詳細の制作パネルは出たまま理由を出す。品質チェックの開始もサーバーで拒否 | REF-28・E2E-09 |
| **AC-HIO-35** | 依頼中は取り込み・戻すが `refine-pending` で拒否される | REF-29 |
| **AC-HIO-36** | お客様は依頼中の再承認の版にピンを置け（mode `on`）、承認後は見るだけ（今のピンの規則のまま） | REF-30 |
| **AC-HIO-37** | お客様は系列（作業中の手直し）・監査の記録を読めず、再承認の版は customerVisible かつ依頼中・承認済みのときだけ読める | RUL-03 |

---

## 14. Open Questions

### 決定済み（ユーザー 2026-12-14）[DECISION]

| # | 決定 |
|---|---|
| NC-HIO-1 | **お客様は手直しを見て再承認する**（推奨とは逆）→ D-HIO-6・§9A |
| NC-HIO-2 | **admin＋社内の担当開発者**。協力会社は見るだけ → D-HIO-7 |
| NC-HIO-3 | **書き出しは画像を埋め込む。取り込みは承認版（根の版）の画像だけ。段階 1 で新しい写真は無し** → D-HIO-8 |

### NC-HIO-4〜9 の扱い（ユーザー指示: 推奨を SAFE ASSUMPTION として採る。NC-HIO-1 で変えたものを明記）

| 元の # | SAFE ASSUMPTION | NC-HIO-1 による変更 |
|---|---|---|
| NC-HIO-4 → **A-HIO-8** | 制作の完了が依頼中・承認済みなら手直し不可（制作を戻してから） | **広げた**: 再承認の依頼も同じく不可。逆に再承認の依頼中は制作の宣言・依頼・承認を止める（§9A.5） |
| NC-HIO-5 → **A-HIO-9** | 取り込みでは連絡先を置き換えない（件数だけ出す） | **変えた**: お客様に見せるので、再承認の版へ写すときは今どおり置き換える（SO-SEC-22）。人が入れた本当の連絡先がお客様に `[連絡先]` で見えてよいかは **NC-HIO-10**（下） |
| NC-HIO-6 → **A-HIO-11** | 制作・品質の画面に手直しの HTML は出さない | **変えた**: 再承認の待ちを制作パネル・案件詳細に理由として出す。制作の基準は「最新の承認版」 |
| NC-HIO-7 → **A-HIO-12** | 作業中の系列への新しいピンは段階 2 | **変えた**: 再承認の版には今の版のピン（context `version`）がそのまま使える＝お客様は依頼中に指摘できる。新しい置き場は作らない |
| NC-HIO-8 → **A-HIO-10** | デモは区画を出し、その場の表示だけ差し替え（保存しない） | 再承認の依頼・代理承認もデモ上で同じく表示だけ |
| NC-HIO-9 → **A-HIO-16** | 書き出したファイルを社外の AI へ入れない旨を画面の注意書き＋社内の規則に書く | 変更なし |

### NEED CONFIRMATION（ユーザー）— 残り

| # | 問い | 推奨 | 重さ |
|---|---|---|---|
| **NC-HIO-10** | 手直しで入れた**本当の電話番号・メール**（応募フォーム等）を、お客様の再承認の画面でも `[連絡先]` 等に置き換えるか（C-06・SO-SEC-22） | 置き換える（今の安全側の規則を変えない。画面で「n 件は確認画面では伏せて表示されます」）。代案: 再承認の版だけ置き換えない＝人が入れた値をそのまま見せる（SO-SEC-22 の例外。security-engineer の判断も要る） | IMPORTANT |

### SAFE ASSUMPTION（進めてよい・後で直せる）

- A-HIO-1 `STUDIO_AI_MODE=off` では使えない ／ A-HIO-3 過去の版も書き出せる ／ A-HIO-4 ファイル名に会社名を入れない ／ A-HIO-5 書き出しはサーバーの記録なし ／ A-HIO-6 下書きに戻したら系列は読むだけ・新しい承認版へ引き継がない ／ A-HIO-7 系列・監査の記録は案件の削除まで ／ 承認版に無いページは手直しできない（合意範囲の外）
- A-HIO-8〜12・16 は上の表
- A-HIO-13 再承認の依頼中は取り込み・戻す不可 ／ A-HIO-14 承認後も前の承認版をポータルで「前の版」として読める ／ A-HIO-15 お客様向けの語は「デザインの変更」（「手直し」は社内の語）
- Claude の点検はしない。代わりに取り込みの確認と再承認の依頼時の ack（C-07）。**SO-SEC-23 の例外になるため security-engineer の承認が要る**（ユーザーの確認事項ではない）
- 再承認の状態は `design.status` と別の `design.refine` に持つ（C-13）。**方式は lead-architect が確定**
- 数値: 元ファイル 10MB・1 ページ 50 版・レート 10 分 20 回・拒否 1 日 50 件で WARN はすべて [TARGET]

### INVESTIGATION REQUIRED

| # | 調べること | 担当 |
|---|---|---|
| INV-HIO-1 | `injectCspMeta` が `<head>` の無い文書・既存の CSP がある文書でどう振る舞うか | lead-architect / backend |
| INV-HIO-2 | 承認版の HTML に S-2〜S-4 を掛けて変化が無いか（AC-HIO-06 の前提。版の HTML は `replaceContactsInHtml` 済み＝作業中の案とは違う） | backend（テスト） |
| INV-HIO-3 | 背景画像（`data-pbg`）の保存形と、画面の差し込み関数の逆変換 | frontend |
| INV-HIO-4 | `build.status` の値の一覧と、制作の「戻す」（reopen）の後に手直しを再開できるか | impact-analyzer |
| INV-HIO-5 | 系列の置き場（`designVersions/r{N}` の下に子を足すか別のコレクションか）と、Rules の `dsgnVerVisible`（お客様の分岐）に入らない形 | data-backend-architect / security-engineer |
| INV-HIO-6 | `purgeStudioAiProject`・案件の削除が系列を消すか（SO-SEC-26 と同じ判断） | data-backend-architect |

---

## 15. 法規制・契約の候補（結論は出さない。LEGAL REVIEW REQUIRED。`LEGAL_REVIEW_BRIEF` へ起票候補）

1. **個人情報保護法・委託先の管理**: 書き出したファイル（今のサイトの本文由来の氏名・連絡先を含みうる）が担当者の PC・他のツール（クラウドのエディタ・外部 AI）へ出る。外国の事業者なら越境移転の論点（C-11）
2. **お客様との契約・説明**: 承認後の変更を再承認で確かめる流れ（D-HIO-6）が、契約上の「デザインの確定」「修正回数」とどう関係するか／代理承認（internal）で通した変更の扱い
3. **著作権・利用規約**: Stitch の出力を書き出し・改変して成果物にすることの規約上の扱い（REQ-SO §12-4 の延長）／手直しで使ったテンプレート・意匠のライセンス
4. **職業安定法（求人の的確表示）・景品表示法**: 手直しは Claude の点検を通らない（C-07）。求人の条件・実績の文言の正確さが人の確認だけになる
5. 法務の記録（`AI-SCOPE`）: 取り込みは外部 AI へ何も送らないが、承認版の後の成果物の出所が「AI＋人」になる。記録の書き方の更新の要否

---

## 16. Requirement Review 依頼

| 観点 | 担当 | 判定 | 日付・メモ |
|---|---|---|---|
| 意図（再承認の要否・誰が手直しするか・制作との関係・文言） | product-manager | （未） | |
| 実現性（系列の置き場・正規化の方式 C-05・後工程の関門・デモ） | lead-architect | （未） | |
| 脅威分析（取り込み＝保存型 XSS の新しい入口・書き出しの持ち出し・Rules の分岐） | security-engineer | （未） | |

**判定欄が空のまま実装へ渡さない。**
