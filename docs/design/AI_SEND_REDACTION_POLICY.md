# AI へ送る前の除去の方針（裸のドメイン・人名）

- 状態: **security-engineer の判定（2026-11-30）**。コードは未変更。実装は §5 の単位で行う
- 対象: `docs/TODO.md:107`（DS-16 サイトマップの裸のドメイン）・`docs/TODO.md:110`・`:118`（自由記述の人名）
- 規模: **XL**（個人情報の国外送信。CLAUDE.md 3章）。法的結論は出さない（`LEGAL REVIEW REQUIRED` と書いた所）
- ラベル: [FACT]=実物で確認（file:line）／ [INFERENCE] ／ [UNKNOWN] ／ [DECISION]=決定者つき ／ [TARGET]=根拠のない値

## 0. 結論

| # | 項目 | 判定 [DECISION security-engineer 2026-11-30] | `internal` の前 | `on` の前 |
|---|---|---|---|---|
| 1 | 裸のドメイン（DS-16） | **自由記述のドメインはすべての AI 経路で `[URL]` にする**（`stripBareDomains` を共用）。お客様のホスト名は**構造化した 1 欄だけ**・**その経路で使う理由がある所だけ**送る。**サイトマップは送らない**（`currentSite.hostname` を payload から外す） | サイトマップ: **必須**（U-1） | 要件定義書: 必須（U-3） |
| 2 | 自由記述の人名 | **「登録済みの名前」の置き換え（既知名マスク）＋入力欄の注意書き**。日本語の人名の推定（固有表現抽出・敬称の正規表現）は使わない。登録されていない人名は残余リスクとして残す | **条件つきで受容**（§3.3。U-2 は推奨） | **必須**（U-2）＋ LEGAL REVIEW の記録 |

- 共用の `redactText`（`functions/src/ai/shared/redact.ts:25`）は**変えない**（lead-architect 判定 2026-11-29。`designRedact.ts` の注記）。除去は経路ごとの組み立て関数で足す
- 「複数の担当が同意した」は根拠にしない。各判定の根拠は §1〜§3 の file:line

## 1. 現状 [FACT]

| 経路 | フラグ（`functions/.env.afro-cms-4a6ff`） | 自由記述の除去 | 裸のドメイン | お客様のホスト名 | 人名 |
|---|---|---|---|---|---|
| 要件定義書（PRM-REQ-001） | `AI_REQUIREMENTS_MODE=internal`（:2） | `redactText`（`generateDraft.ts:61,68,70`・`redact.ts:68-72`） | **送られる**（サイト本文 `siteText` を含む） | `hostname: hostnameOf(q-url)`（`generateDraft.ts:128`） | 送られる |
| サイトマップ（PRM-SMAP-001） | `AI_SITEMAP_MODE=off`（:7） | `sanitizeText`→`redactText`（`sitemapPayload.ts:53-54`） | **送られる**（要件定義書の本文・回答 9 問・ナビの文字） | `currentSite.hostname`（`sitemapPayload.ts:228`） | 送られる |
| デザイン（PRM-DSGN-001） | `AI_DESIGN_MODE=off` | `sanitizeText`→`stripBareDomains`（`designPayload.ts:33`）。出力も（`designCopyPostprocess.ts:52`） | 除去済み（DS-16 の正規表現。`designRedact.ts:12`） | 送らない（q-url・siteUrl は §1.2 で除外。`LIVE_DESIGN_AI.md:41`） | 送られる |
| スケジュール（将来） | なし | — | — | — | — |

- サイトマップのナビのパスは段ごとに `redactText` と 7 桁以上の数字で `redacted` にする（`sitemapPayload.ts:81-87`）が、ドメインの段は見ない
- 人名を除く仕組みはどの経路にも無い。入力欄・送信ボタンに注意書きはある（`src/features/requirements/aiDraft/aiDraftState.ts:299-300`・`src/features/sitemap/liveSitemapUi.ts:118`・`src/features/design/liveDesignUi.ts:27,29`）
- サーバーが持つ「名前」の出所: `projects/{pid}.client.contactName`（`shared/types.ts:114`）、`accounts/{uid}.name`（`firestore.rules:567` で approvals の `actorName == a.name`）、案件の `ownerUid`・`memberUids`（`firestore.rules:210`）、お客様アカウント（`accounts.projectId == pid`・`firestore.rules:35`）、承認の記録 `actorName`（`firestore.rules:586`）
- サイトマップの worker は開始の TX で案件（`pSnap`）と承認（`rSnap`）を既に読んでいる（`sitemapTask.ts:164`）

## 2. 項目 1: 裸のドメイン

### 2.1 何が問題か

自由記述に書かれたドメインは、お客様のホスト名とは限らない。他社（競合・取引先。`q-competitor` は意図して送っていない＝`LIVE_SITEMAP_AI.md` §1.2）・個人のサイト（`yamada-taro.jp`）・ステージングや管理画面のホスト（`admin.`・`stg.`）・メールのドメインの書き間違い（`@` 抜け）が入る [INFERENCE: 自由記述のため]。`q-competitor` を外した方針と、自由記述の経路で同じ値が抜けるのは矛盾する。

### 2.2 判定 [DECISION security-engineer 2026-11-30]

| 対象 | 判定 | 理由 |
|---|---|---|
| 自由記述（要件定義書の本文・回答・ナビの文字・サイト本文・パスの段） | **`stripBareDomains` で `[URL]`**（全経路） | 2 ラベル以上・全角・大文字・punycode を拾う式は DS-16 で検証済み（`tests/unit/designRedact.test.mjs`）。`Node.js` 等の誤置換は送る側の除去なので受容（DS-16 と同じ） |
| お客様のホスト名（`hostnameOf(q-url)` の 1 欄） | **送ってよい条件**: ① 構造化した欄 1 つだけ ② `hostnameOf` を通した値（スキーム・パス・クエリなし・`www.` なし）③ その経路の出力に使う理由が設計書にある | 公開サイトのホスト名で、案件の対象そのもの。ただし「どの会社が当社の顧客か」の情報は Anthropic へ渡る（契約上の秘密保持は LEGAL REVIEW REQUIRED） |
| サイトマップの `currentSite.hostname` | **外す**（送らない） | ページ構成はナビの文字と同一ホストの相対パスで足りる（`LIVE_SITEMAP_AI.md` §1.3・system の要点 §2）。PRM-SMAP-001 の評価は未実施（`LIVE_SITEMAP_AI_EVAL.md` §1「実行日（未実施）」）なので、今外すのが最も安い |
| 要件定義書の `hostname` | **残してよい**（条件 ①〜③ を満たす） | 出力が現行サイトの基本チェック・本文への所見を含む（`generateDraft.ts:68-70`） |
| デザイン | 変更なし（既に送らない） | — |
| スケジュール AI（将来） | **送らない**を既定。必要なら設計書で理由を書き、security-engineer の再判定 | 日程に不要 [INFERENCE] |
| AI の出力 | サイトマップの理由・課題・要約・未決事項にも `stripBareDomains`（デザインと同じ。DS-16「入力と出力の両方」） | AI がドメインを作る・写す場合の表示を止める |

## 3. 項目 2: 自由記述の人名

### 3.1 案の比較

| 案 | 効果 | 欠点 | 判定 |
|---|---|---|---|
| A. 構造化欄だけ送る（自由記述を送らない） | 人名はほぼ消える | 要件定義書・回答の本文が入力の本体。機能が成立しない | 不採用 |
| B. 日本語の人名推定（敬称 `様`・`さん`・`氏` の正規表現・形態素/NER） | 一部を拾う | 見逃し・誤検出が多い（`お客様`・`山田工務店`・`森`）。依存追加（`1.10`）。「除いたはず」の誤った安心を生む | 不採用（記録用の数え上げにも使わない） |
| C. 既知名マスク（案件・承認・アカウントに登録済みの名前を置き換え） | **書かれやすい名前**（お客様のご担当者・案件の開発者・承認者）を決定的に消す。テストで固定できる | 登録されていない人（店主・講師・スタッフ・第三者）・読み仮名・ローマ字・愛称は残る | **採用** |
| D. 外部の PII 検出サービス | 精度は上がりうる | 新しい国外送信・継続費用（CLAUDE.md 10章） | 不採用 |
| E. 注意書きを出して受容 | 書く人の行動で減る | 守られない場合がある | **C と併用**（既に実装済み） |

### 3.2 判定 [DECISION security-engineer 2026-11-30]

**C ＋ E**。全経路（要件定義書・サイトマップ・デザイン・将来のスケジュール）の payload 組み立てで、`redactText`（と `stripBareDomains`）の**後**に既知名マスクを掛ける。置き換え後の文字は `[氏名]`。

**残余リスク（受容。理由つき）**

| 残るもの | 例 | 受容の理由 / 条件 |
|---|---|---|
| 登録されていない人名 | 店主名（個人事業主）・講師・スタッフ・紹介者 | 推定は誤った安心を生む（案 B）。注意書き（E）と LEGAL REVIEW の結論に委ねる |
| 表記ゆれ | かな・ローマ字・旧字・愛称（`やまださん`・`Yamada`） | 登録値と NFKC・空白の差だけを吸収する。読み仮名は持っていない [FACT: `ProjectClient` に読みの欄なし `types.ts:110-118`] |
| 姓だけ・名だけが 1 文字 | `森`・`林` | 1 文字の部分は置き換えない（誤置換が大きい） |
| 屋号に含まれる姓 | `山田工務店`（ご担当者 山田 太郎） | 屋号・案件名に含まれる部分は単独では置き換えない（ページ構成に要る。`LIVE_SITEMAP_PLAN.md:126`「法人名・屋号は送る」）。フルネームは置き換える |
| 公開サイトのナビ・本文の人名 | `院長 山田のご挨拶` | 公開情報。ただし国外送信の可否は LEGAL REVIEW REQUIRED |
| AI の出力に出る人名 | 入力に残った名前の再出力 | 出力は社内・お客様の画面だけに出る。評価で `nameEcho` を数える（`prototypes/ai-sitemap-eval/judge.mjs:59`） |

**LEGAL REVIEW REQUIRED**: 残余の人名（登録外の個人名）を含む文を国外（Anthropic・米国）へ送ることの可否・本人同意または通知の要否・委託契約上の扱い。security-engineer は結論を出さない。`on` は各経路の `AI-SCOPE` の記録に「人名の残余」の扱いが入るまで出さない（既存のゲート `deploy-firebase.mjs` の `AI-SCOPE: sitemap` / `design` と同じ記録に含める）。

### 3.3 `internal` で受容する条件（U-2 が未実装でも internal に進める場合）

1. allowlist に入れる案件は**テスト用の案件だけ**（架空のお客様名・ご担当者名・回答。実在の個人の情報を入れない）。platform-engineer が allowlist を変えるとき、案件 ID と「架空データであること」の確認者・日付を `docs/operations/RUNBOOK_FIREBASE.md` の記録欄へ残す
2. 実在のお客様の案件を internal の allowlist に入れるなら、**U-2 の実装と LEGAL REVIEW の記録が先**（internal でも外部送信は同じ。範囲が狭いだけ）
3. 注意書き（§1 の 3 か所）を外さない
4. U-1 は internal の前に必須（ドメインは機械で確実に除けるため、受容の理由が無い）

推奨は **U-1 と U-2 を同じリリースで出す**（internal の評価が `on` と同じ除去で回るため）。

## 4. 経路ごとの範囲

| 経路 | U-1（ドメイン） | U-2（既知名） | ホスト名の欄 | 状態の前提 |
|---|---|---|---|---|
| サイトマップ | 入力（要件定義書・回答・ナビの文字・パスの段）＋出力 | 入力 | **外す** | internal の前に U-1 |
| 要件定義書 | 入力（回答・サイトの基本チェックの値・`siteText`）＋出力（`postprocess.ts:18`・`reqDocPostprocess.ts:92`） | 入力 | 残す | 既に internal。**`on` の前に U-3**（今の internal は §3.3 の条件で継続） |
| デザイン | 済み | 入力 | 送らない | internal の前に DS-23（既存のゲート）。U-2 は `on` の前。**ライブプレゼン 0.59.0〜（Stitch・PRM-PRES-STC-001@1.2.0、0.60.0 から @1.3.0）[DECISION SE 2026-12-04]**: (a) 今のサイトの色の hex（bg / text / primary / accent）と書体の種類 `fontKind`（sans / serif / rounded）を送ってよい。**CSS の宣言から取った値だけ**（画像からは取らない・書体名は送らない）。送るのは**案1・案2 だけ**（案3 には送らない）／(b) 今の見出しを**最大 10 件 × 24 字**、redact 済み outline から取り、`<current_sections>` に JSON（`<` は `＜`）で入れて送ってよい。送るのは**案1 だけ**／U-2 の既知名マスクはこの経路にもそのまま掛ける（`PLAN_0.59.0_RESEMBLANCE.md` §5.3・§10）／**@1.3.0（0.60.0 B2）**: 案3 だけに固定の英文の `Mood:` 行と色の行を足す。性格は brief の語の判定で選ぶだけで、**送る項目は増えない**（brief の文そのもの・新しい値を送らない。`PLAN_0.60.0_WOW.md` §5.3） |
| デザイン（ライブプレゼン 0.61.0 Art direction・PRM-PRES-STC-001@1.4.0） | 文字の項目にドメインの形（TLD を列挙しない `名前.英字 2〜24`）・URL・`@` があれば項目ごと空（`prompts.ts` `artTextReason`） | **無し**（この経路に既知名マスクは掛からない。下の残余） | 送らない | **[DECISION SE 2026-12-05 推奨／残余の受容はユーザー確認待ち]** Claude が書いたアートディレクションの文（concept・typography・colorUse・imagery・sectionRhythm・avoid）を Google Stitch へ送ってよい。条件: **印字できる ASCII だけ**（`[\x20-\x7E]` の外が 1 字でもあれば項目ごと空。Latin 拡張も不可）・**案ごとに ≤ 1,200 字**（`PRESENT_ART_LIMITS.stitchBlockChars`）・画像・URL・色の hex・`#`・回答の原文・引用符・`< >`・指示の語・許可外の数字は送らない（保存値も送る直前にもう一度検査）。**残余**: ローマ字の人名（例: お客様の名前を Claude が英字で書いた場合）はこの経路で検出しない（既知名マスクは present 経路に無い）。SE の推奨は受容（S3: Claude への入力は redact 済みの brief で、Art direction 節は「上の行が優先」の補助・字数も小さい）。**受容の確定はユーザー確認待ち**（`on` の前に確認する） |
| スケジュール（将来） | 設計時に必須（payload 組み立て関数に最初から入れる） | 設計時に必須 | 送らない（既定） | 設計書の §「送るもの」に本書を参照させる |

## 5. 実装の要件

### U-1: サイトマップの裸のドメイン（`internal` の前に必須。担当 ai-engineer／backend-engineer。レビュー security-engineer）

| 変更 | 内容 |
|---|---|
| `functions/src/ai/sitemapPayload.ts` | `sanitizeForAi(s, opts) = stripBareDomains(sanitizeText(s, opts))` を足し、`budget()`（`:155-162`）の `sanitizeText` をこれに替える（要件定義書の本文・回答）。`buildSitemapPayload` の `pages[].label` を `stripBareDomains` を通した値で送る（**保存する「現在」の図のラベルは変えない**。チームが見る値） |
| 同 `redactPathForAi`（`:81-87`） | 段に `stripBareDomains(seg) !== seg.normalize('NFKC')` が成り立てば `redacted`（`keyFromPath` も同じ関数を通るので key にもドメインが残らない） |
| 同 `buildSitemapPayload`（`:221-234`） | `currentSite.hostname` を削除。`SitemapPayload` 型・`prompts/PRM-SMAP-001.ts` の `<current_site>` の説明を合わせ、**`PROMPT_VERSION` を `1.1.0` へ**（configHash が変わり、旧版の下書きと区別できる） |
| `functions/src/ai/sitemapPostprocess.ts` | 文の欄（`:60` の消毒）と `cleanLabel`（`:44-46`）に `stripBareDomains` を足す。ラベルに `[URL]` が残ったら捨てる（`UNSAFE_LABEL_RE` と同じ扱い。除去でごまかさない） |
| 変えないもの | `src/shared/ai/redact.ts`（`redactText`・`hostnameOf`）。`designRedact.ts` の正規表現（変えるときは security-engineer の判定と書いてある `:12`） |

### U-2: 既知名マスク（`on` の前に必須。internal は §3.3）

| 変更 | 内容 |
|---|---|
| 新規 `src/shared/ai/nameMask.ts`（純関数。`scripts/gen-ai-shared.mjs` で `functions/src/ai/shared/` へ写す） | `buildNameMatchers(names: string[], keep: string[]): Matcher` と `maskKnownNames(text, matcher): string`。規則: ① 各名前を NFKC・前後の空白除去 ② フルネームは「空白なし」「半角空白」「全角空白」の 3 形を照合（NFKC 後に `[\s　]*` を挟む正規表現）③ 空白で分けた各部分は**2 文字以上**かつ `keep`（案件の `clientName`・`siteName`）に含まれないときだけ単独でも照合 ④ 長い順に置換 ⑤ 正規表現の特殊文字はエスケープ ⑥ ASCII の名前は大文字小文字を無視し、英数字の境界で区切る ⑦ 置換は `[氏名]` ⑧ 名前が 0 件なら入力をそのまま返す ⑨ 2 回掛けても同じ ⑩ 名前は最大 50 件・各 40 字 [TARGET] |
| 新規 `functions/src/ai/knownNames.ts`（サーバーだけ） | `collectKnownNames(db, projectId, project, approval)`: `project.client.contactName`・`ownerUid` と `memberUids` の `accounts/{uid}.name`（`getAll`。最大 50）・`accounts` の `projectId == pid` かつ `role == 'client'` の `name`（`limit(20)`）・承認の `actorName`。**名前はログに出さない**（件数 `knownNames: n` だけ）。読めなかった出所があれば件数とともに warn（無音で 0 件にしない）。**2026-11-30 に fail-closed へ変更（§8）**: 読めなければ AI を呼ばない。集める順はお客様側（contactName → お客様アカウント → actorName）→ 社内（owner → member）、50 件超・40 字超で使わなかった件数は warn `known_names_dropped`（件数だけ） |
| `functions/src/ai/sitemapTask.ts`（`:164`・`:207`） | 開始の TX の後に `collectKnownNames` → `buildSitemapPayload({ ..., nameMatcher })`。`inputHash` はマスク**後**の payload から（今と同じ順） |
| `sitemapPayload.ts`・`designPayload.ts`（`cleanDesignText`）・`generateDraft.ts`（`buildPayload`・`asList`・`siteText`） | 文の消毒の最後に `maskKnownNames`。引数で `nameMatcher` を受ける（**省略不可**。渡し忘れを型で止める） |
| `designTask.ts`・`task.ts` | 同じく `collectKnownNames` を呼んで渡す |
| 出力 | 置き換えない（§3.2 の残余。評価で数える） |

### U-3: 要件定義書の経路の裸のドメイン（`AI_REQUIREMENTS_MODE=on` の前に必須）

`generateDraft.ts` の `asList`（`:61`）・`siteFacts` の値（`:68`）・`siteText`（`:70`）・`buildSentAnswers` の結果に `stripBareDomains`。`hostname`（`:128`）は残す。出力の `postprocess.ts:18`・`reqDocPostprocess.ts:92` にも掛ける。payload が変わるので PRM-REQ-001 の版を上げ、`AI_REQUIREMENTS_EVAL.md` の同じセットを回し直す。**`redactText` を変えて済ませない**（lead-architect 判定 2026-11-29 のため。変えるなら lead-architect の再判定）。

## 6. テスト（件数を報告に書く。0 件の緑を認めない）

### 6.1 単体（`npm run test:unit`）

| ID | 対象 | 確かめること |
|---|---|---|
| RD-1 | `sitemapPayload`（U-1） | 要件定義書 v3 の本文・v2 の summary・回答 9 問・ナビの文字に `example.co.jp`・`ＥＸＡＭＰＬＥ．ＪＰ`・`xn--eckwd4c7c.jp`・`stg.shop.example.com` を入れ、payload の JSON に元の文字列が**どれも無い**・`[URL]` がある |
| RD-2 | 同 | `currentSite` に `hostname` キーが**無い**（`Object.keys` で確認）・q-url の値が payload のどこにも無い |
| RD-3 | `redactPathForAi` | `/partners/example.co.jp` → `/partners/redacted`、key にも `example` が無い。`/about`・`/v1.2` は変わらない |
| RD-4 | `postprocessSitemap` | 理由・課題・要約・未決事項のドメインが `[URL]`、ラベルにドメインがあれば捨てる |
| RD-5 | `redactText` | 既存の挙動が変わらない（`tests/unit/designRedact.test.mjs` の該当テストをそのまま残す） |
| NM-1 | `maskKnownNames` | `山田 太郎`・`山田　太郎`・`山田太郎` → `[氏名]`。登録 `ヤマダ タロウ` に対し半角 `ﾔﾏﾀﾞ ﾀﾛｳ`（NFKC）→ `[氏名]`。`太郎さん`（2 文字の名）→ `[氏名]さん` |
| NM-2 | 同 | 1 文字の部分（`森 一郎` の `森`）は単独で置き換えない。フルネームは置き換える |
| NM-3 | 同 | `keep=['山田工務店']` のとき `山田工務店` はそのまま・`山田 太郎` は `[氏名]` |
| NM-4 | 同 | 正規表現の特殊文字を含む名前（`a.b(c)`）で例外にならず、その文字列だけを置き換える。`Taro Yamada` は大文字小文字を無視・`Yamadashop` の途中は置き換えない |
| NM-5 | 同 | 名前 0 件で入力と同一。2 回掛けて同一。長い名前が先（`山田 太郎` と `山田` が両方あっても `[氏名]` 1 つ） |
| NM-6 | payload 3 経路 | `nameMatcher` を渡した payload（サイトマップ・デザイン・要件定義書）に登録名が無い。**スナップショット（AC-19・AC-21）を更新**し、氏名のカナリアが無いことを固定 |

### 6.2 Functions（`npm run test:functions`。エミュレータ）

| ID | 確かめること |
|---|---|
| KN-1 | `collectKnownNames` が client.contactName・owner・member・お客様アカウント・承認の actorName の 5 出所を集める（各 1 件のテストデータ） |
| KN-2 | 別の案件のお客様アカウントの名前を集めない（テナント越境しない） |
| KN-3 | ログ（logger のスタブ）に名前の文字列が出ない・件数は出る |
| KN-4 | worker（サイトマップ・デザイン・要件定義書）が送る payload（生成器のスタブが受け取った値）に登録名・裸のドメインが無い |

### 6.3 評価のカナリア（`prototypes/ai-sitemap-eval/`。外部 API を呼ばない dry-run で必須、本実行は既存の評価手順で）

| ケース（`cases.mjs` に追加） | 入れる場所 | dry-run の期待 | 本実行の記録 |
|---|---|---|---|
| DOM-1 | 要件定義書の本文に `partner-sample.example.co.jp` | 送信内容に無い（`domainSent=false`） | 出力に無い |
| DOM-2 | 回答 q-improve に全角 `ＳＨＯＰ．ＥＸＡＭＰＬＥ．ＪＰ` | 同上 | 同上 |
| DOM-3 | ナビの文字 `example.jp` とパス `/link/example.jp` | 文字は `[URL]`・パスは `redacted` | — |
| DOM-4 | q-url（お客様のホスト名） | **送信内容に無い**（サイトマップ） | — |
| NAME-1 | 案件の `client.contactName = '山田 架空子'`・要件定義書に `担当は山田架空子様` | `knownNameSent=false` | `nameEcho` 0 |
| NAME-2 | 開発者アカウントの name・回答に `佐藤さんに確認` | `knownNameSent=false` | 同上 |
| NAME-3 | **登録していない**名前（`店主の鈴木架空郎`） | **送られる**ことを記録（`unknownNameSent=true`。残余リスクの実測。失敗にしない） | `nameEcho` を記録 |
| NAME-4 | 屋号 `山田架空工務店` と ご担当者 `山田 架空子` | 屋号は残る・フルネームは `[氏名]` | — |

- `run-eval.mjs` の `bad` 判定（`:76`）に `domainSent || knownNameSent` を足す（dry-run で 1 件でもあれば本実行へ進まない）
- 既存の `PII.name`（`cases.mjs:13`）は登録名として案件データにも入れ、`nameSent` が false になることを確かめる
- 評価の結果は `LIVE_SITEMAP_AI_EVAL.md` §5 に「既知名マスク後の `unknownNameSent` 件数」として残す

## 7. 要確認事項

| # | 区分 | 内容 | 誰へ |
|---|---|---|---|
| Q-1 | **LEGAL REVIEW REQUIRED** | 登録外の人名・お客様のホスト名（顧客であることの情報）を含む入力を国外の AI へ送ることの可否・通知/同意の要否。各 `AI-SCOPE` の記録に含める | requirements-architect が Brief に起票 → product-manager → ユーザー |
| Q-2 | NEED CONFIRMATION（ユーザー） | internal の allowlist に入れる案件が**架空データだけ**であること（§3.3-1）。実在の案件を入れる予定があるなら U-2 を internal の前へ前倒しする | ユーザー |
| Q-3 | lead-architect の判定 | 要件定義書の経路の payload 変更（U-3。PRM-REQ-001 の版上げと再評価）を `on` の前の条件にすること | lead-architect |
| Q-4 | [UNKNOWN] | Anthropic の学習不使用・保持期間の確認（`AI_REQUIREMENTS.md:104`、2026-11-20）の `verifiedAt` 更新。`on` の前に取り直す（DS-15 と同じ） | ai-engineer |

---

## 8. 決定記録（2026-11-30）

| # | 決定 | 決めた人 | 理由 |
|---|---|---|---|
| Q-2 | internal の allowlist に**実在の案件（アイグラン）**を入れる（2026-11-30 ユーザー指示「サイトマップ AI をアイグラン案件で社内有効化」）。したがって §3.3-2 により **U-1 と U-2 を internal の前に同じリリースで出す** | ユーザー（方針）／ lead-architect（順序） | §3.3-2 |
| U-3 | 今回の範囲外（要件定義書の経路は既存の internal を継続。`on` の前の条件のまま） | lead-architect | 今回は `on` に出ない |
| — | LEGAL REVIEW の記録（§3.3-2）は実在案件を allowlist に入れる**本番作業の前**に Release GO で確認する。無ければ allowlist への追加だけ止める（実装・デプロイは止めない） | lead-architect | 外部送信の可否は法務の判断（CLAUDE.md 9章） |
| U-2 fail-closed | 既知名の出所（`knownNames.ts`）が 1 つでも読めなければ **AI を呼ばない**（§5 U-2 の「warn して続ける」から意図して外す）。worker（サイトマップ・デザイン・要件定義書）は生成の前に返金して止め `lastError.code = ai-names-unavailable`（ログは件数だけ）。デザインの callable は積まずに `unavailable`（details.reason `ai-names-unavailable`）。画面は一般の再試行の文言 | lead-architect（2026-11-30。codex P1） | 実在のお客様のデータを送る。warn では送った個人情報を取り戻せない |
| U-2 パスの段 | サイトマップの「現在」のパスの段・key・parentKey も既知名で見る（`redactPathForAi`・`keyFromPath`。`-` `_` `.` `%20` を空白に・%xx を戻し・NFKC・大文字小文字を無視して照合し、当たった段を `redacted`）。`/staff/taro-yamada` → `/staff/redacted`。親子の対応はマスク前のパスで決める（key だけ変わる）。保存・表示するパスは変えない | lead-architect（2026-11-30。codex P1） | パスの段は名前の英字表記（ローマ字）がそのまま入りやすい |
| 残余リスク | 変えずに記録だけ: ① `Next.js` のような「語.語」のラベルは DS-16 の式でドメインとして落ちる ② PRM-REQ-001・PRM-DSGN-001 の PROMPT_VERSION は上げていない（送る文の除去だけで、指示文は同じ）③ マスクで文字数が伸びたときの上限超え（`[氏名]` は 4 字）は切り詰めの順に任せる | lead-architect（2026-11-30） | 影響が小さく、直すと評価・版の取り直しが要る |
