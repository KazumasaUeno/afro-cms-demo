# 実装後セキュリティ監査: live のデザイン（デザイン要件定義＋3 案×2 画面＋お客様の採用・承認）（XL）

- 日付: 2026-11-29 ／ 担当: security-engineer（読み取りのみ。コード・設定は未変更。デプロイ・gcloud・本番には触れていない）
- 対象: worktree `wt-design-live`・branch `feat/live-design` @5d162c1（`git diff origin/main...HEAD`。119 files）
- 照合元: `docs/reviews/2026-11-29-live-design-threat-model.md`（DS-1〜24・RC-1〜7）、計画 r3（Q-17: クライアント発の書き込みはすべて callable）、前例 `2026-11-28-live-sitemap-security-audit.md`
- 親の実行結果（親が確認。本書では再実行していない）: functions 480/480、rules 1287/1287、unit 375/375
- 本書で実行したもの: `node --test` で `designXss`・`designRedact`・`designVersion`・`livePortalDesign` の 4 ファイル → **28/28 pass・0 fail**（2026-11-29）

## 判定: **APPROVED WITH CONDITIONS**

- Critical・High は**無い**。段 0・段 1 を **`AI_DESIGN_MODE=off`**（`functions/.env.afro-cms-4a6ff:9` で確認）のまま出すことに、セキュリティ上の支障は無い
- 条件は §4 の MED 2 件・LOW 3 件と、脅威モデル §8 の RC-1〜RC-7（未完了のまま）

## 1. callable の認可（functions/src/design/*・functions/src/ai/designRequest.ts）

| 観点 | 判定 | 根拠 |
|---|---|---|
| 呼び出し者の確認（email_verified・accounts active・メール一致） | 確認済み | `ai/authz.ts:27-34` の `resolveCaller` は email_verified が true でない・active でない・メール不一致なら role none。TX の中で `assertActiveAccount`（`design/common.ts:112-117`）が accounts を読み直し、status・role・email がずれていれば拒否（無効化・役割の変更・メールの付け替えが同時に起きても通さない） |
| 認可は TX の中のスナップショットで（DS-2） | 確認済み | save `save.ts:68-71`・submit `submit.ts:166-170`・transition `transition.ts:112-120`・requestDesignCopy `designRequest.ts:155-160`。どれも案件・accounts を `tx.get` で読んでから `assertDesignEditor`／`assertProjectClient`／`assertProxyAdmin` に通す。archived は `assertCanEdit` が見る（`common.ts:120-135`） |
| お客様本人（approve） | 確認済み | `assertProjectClient`（`common.ts:138-145`）: role client・TX で読んだ `accounts.projectId == pid`・archived でない。他案件のお客様・開発者・admin は拒否 |
| 代理は admin だけ＋理由（proxyApprove） | 確認済み | `assertProxyAdmin`（`common.ts:148-151`）。note は必須（`transition.ts:42,87`）。制御文字・向き制御を拒否し、前後の空白を除いて 1〜200（`transition.ts:54-67`）。記録は `proxy:true`・`note`・`actorRole:'admin'`（`:161`）、要約は `approvedVia:'proxy'`（`:170`） |
| D-11（自分で依頼して自分で代理承認） | 受容どおり | callable は止めない（`transition.ts:7`）。履歴は `sameAsRequester` を出す（`src/live/model.ts:376-383`・`ApprovalHistory.tsx:69`）。**案の名前は出ていない → LOW-1** |
| E-6（承認時にサイトマップが承認済みで、依頼時と同じ版） | 確認済み | `transition.ts:141-145`: 要件定義書 approved・`approvedSitemap`（`common.ts:170-177`。approvedRevision == revision・ハッシュの形）・`sm.revision === b.sitemapRevision` |
| contentHash の 3 者一致 | 確認済み | `transition.ts:147-149`: 版 r{rev} が存在し `v.revision === revision`、入力・版・要約の contentHash がすべて同じ（違えば conflict） |
| variant ∈ offered | 確認済み | 入力の形 `^[a-z]{1,20}$`（`:51,83`）＋ `v.offered.includes(variant)`（`:150`）。offered は `toDesignVersion` が定数 `OFFERED_DESIGN_IDS` から書く（`src/shared/ai/designVersion.ts:252`） |
| 二重送信の再生 | 確認済み | transition: 同じ ID の記録があれば、action・revision・actorUid（approve 系は hash・variant・proxy も）が一致し、要約が遷移後のままのときだけ duplicate。それ以外は conflict（`:125-133`）。submit: `isRetry` の時は何も書かず、版・要約・記録の hash と actorUid・copySource が一致したときだけ同じ結果を返す（`submit.ts:223-230`）。create の衝突は state／conflict（`:254`・`transition.ts:185`） |
| サーバーが決める値 | 確認済み | actor*・side・actorRole・savedByName・answerMeta・revision（TX で読んだ値＋1）・contentHash（記録から組み直す）・copySource・basis はすべてサーバーが決める。要約は `SUMMARY_KEYS`（`common.ts:75-81`）の allowlist で、外れたら throw |
| 入力の allowlist（DS-10） | 確認済み | `strictInput` で未知キーを拒否: save `{projectId, baseEditSeq, answers}`・submit `{projectId, expectRevision, baseAnswersSeq, copy}`・transition は action ごとのキー（`transition.ts:38-43`。side・proxy・approvedVia は来たら unknown_key）・requestDesignCopy `{projectId, requestId(UUID v4), 真偽値 3 つ}`（`designRequest.ts:59-80`）。回答は 6 問の id・文字列・長さ・制御文字（`src/shared/ai/designAnswers.ts:20-49`） |
| copy:'ai' の鮮度 | 確認済み | `internal.aiCopy` があり、basis（サイトマップの版とハッシュ・要件定義書の版・answersSeq）が今と同じときだけ（`submit.ts:211-216`）。違えば `ai-copy-stale` |
| details・ログ（DS-22） | 確認済み | details は `{reason, count?}`／`{field, code, count}` だけ。ログは projectId・uid・revision・errorCode・durationMs だけで、回答・文言は出さない |

## 2. AI の経路（functions/src/ai/design*）

| 観点 | 判定 | 根拠 |
|---|---|---|
| q-design-ref を送らない | 確認済み | 送る回答は `DESIGN_SENT_ANSWER_IDS`（`designPayload.ts:22`）の 5 問だけ。`designContextFrom` が回答から読むのは q-image・q-brand だけ（`src/shared/ai/designRules.ts:145-146`）なので、slots からも漏れない。canary テストあり（`tests/functions/ai-design-payload.test.mjs:64-68`） |
| 送るデータの消毒（payload） | 確認済み | 全テキストに `sanitizeText`（redactText）→ `stripBareDomains` → 切り詰め（`designPayload.ts:32-35`）。サイトマップはラベル・種類・理由・親だけで、パス・ノード ID は送らない（`:93-117`）。clientName・siteUrl も送らない |
| 裸のドメイン（DS-16） | 確認済み | 正規表現は DS-16 と同じ文字列で、NFKC の後に掛ける（`src/shared/ai/designRedact.ts`）。**入力**（`cleanDesignText`）、**AI の出力**（`designCopyPostprocess.ts:49`）、**規則の文言**（`designCopyFold.ts:42-64` の foldRuleCopy。見出し・リード・強み・項目の説明・ページのリード・ブロック）の 3 か所。規則の文言は redactText を通さない → LOW-2 |
| 版に写らない項目 | 確認済み | `toDesignVersion` が 18 キー＋meta 6 キー＋basis 6 キーの深い allowlist（`designVersion.ts:20-37,162-257`）。mood・brandNote・projectId・variantCopy・回答は写らない |
| 注入・構造化出力 | 確認済み | system でデータのタグを「データ」と明示し、`<` をエスケープ（`prompts/PRM-DSGN-001.ts:22,50`）。json_schema・ツールなし・fallbacks なし（`generateDesignCopy.ts:3,36,45`）。後処理で入力に無い数字を規則の値に置き換え、補った欄が 50% を超えたら schema 失敗。worker は書く前に `isDesignCopyShape` で形を見直す（`designTask.ts:183`） |
| worker の再検査と返金 | 確認済み | 開始時の TX（`designTask.ts:129-152`）: job が自分・lease・`summaryOk`（未アーカイブ・要件定義書とサイトマップの版とハッシュが job と同じ・none/draft）・`actorOk`（active・同じ役割・開発者なら担当のまま）・`readDesignBasis`。書き込み時の TX（`:188-260`）で同じ照合を繰り返し、外れたら上限を戻して費用だけ足す。回答の editSeq が違えば internal は書かない（`:231`） |
| Secret は worker だけ | 確認済み | `secrets: [ANTHROPIC_API_KEY]` は `generateDesignCopyTask` だけで、SA は `afro-cms-ai-worker@`・`maxAttempts 1`（`functions/src/ai/index.ts`、差分）。callable `requestDesignCopy` と `makeDesignFunctions`（`design/index.ts`）は Secret を結ばない |
| フラグ | 確認済み | off ならまず拒否（`designRequest.ts:131`）。internal は admin＋allowlist だけ（`flags.ts:342-346`）。worker も開始時に同じ判定をする（`designTask.ts:123`） |
| 上限 | 確認済み | scope 'design'・鍵 `design:{day}:{uid}`、既存の鍵は変えない（`quota.ts` の差分。switch に assertNever） |

## 3. Rules の読み取り・XSS・デプロイゲート

| 観点 | 判定 | 根拠 |
|---|---|---|
| design/{sid} | 確認済み | get は sid ∈ {requirements, internal} かつ admin・担当だけ。list は admin・担当。書き込みは全員 false（`firestore.rules` 差分 :544-548）。お客様の分岐は無い（DS-1）。変異テストあり（`tests/rules/mutation.test.mjs` U1-2） |
| designVersions（E-5） | 確認済み | お客様は get だけで、`clientOf(pid) && dsgnVerVisible(...)` のとき（依頼中・承認済みの今の版、または前回承認した版）。design 要約が無い案件は式のエラーで拒否。list は admin・担当だけ。他案件のお客様（client2）は拒否する変異テストあり |
| approvals の kind design | 確認済み | `apprCreateOk` の `k == 'design' ? false`（後ろに足しただけ）。クライアントからは誰も作れない |
| 案件の design キー | 確認済み | `validProject` の hasOnly と `is map`、作成時は禁止（`projCreateOk`）。どの更新分岐の `ch.hasOnly` にも入っていない（`firestore.rules:280-298`） |
| XSS（プレーンテキスト） | 確認済み | design・live のデザイン・ポータルに `dangerouslySetInnerHTML`・`innerHTML`・`srcDoc`・`url(`・版の値を入れる `href`/`src` は 0 件（grep 2026-11-29）。`previewHref` は内部パスと `URLSearchParams` だけ（`PortalApprovalPage.tsx:375`）。`designXss.test.mjs` は検査対象のファイル数も確かめる（`:48-49`） |
| palette・fonts | 確認済み | 書くとき: `toDesignVersion` が hex `^#[0-9A-Fa-f]{6}$` と書体の列挙で検査し、違えば throw。描くとき: `paletteOf`・`fontsOf` が違う値を既定に置き換える（`previews/shared.tsx:30-49`）。font-family は定数だけで、版の文字列は入らない |
| デプロイゲート（DS-17・DT-27） | 確認済み | `checkAiDesignLegalClearance`（`scripts/deploy-firebase.mjs` 差分）: internal・on は、src（コメントを除く）と lib の両方で purge の配線（`AI_DRAFT_PURGE_TARGETS` に 'design'・`purgeAiDraftOutputs` の export）を要求する。on はさらに行 `AI-SCOPE: design` を要求（コードブロックの中の行は数えない＝`hasAiScopeLine`）。値は `.env` と `.env.<project>` の両方から読む。**現状は `functions/src/ai/purge.ts` が無い**ので、internal・on は必ず止まる（fail-closed。[FACT] ls で確認）。画面の `VITE_FEATURE_AI_DESIGN` は明示が要り、build-meta と一致していなければ止まる |
| env | 確認済み | `AI_DESIGN_MODE=off`・`AI_DESIGN_PROJECT_ALLOWLIST=`（空）。秘密の値は無い |

## 4. 指摘

### MED-1 Rules の式の上限（expression limit）による拒否（admin が基本情報と design キーを一緒に書く場合）

- [FACT] `docs/TODO.md:107` に、admin が基本情報と design キーを一緒に書くと、偽の分岐（false を返す条件）ではなく**式の上限**で拒否される、と記録されている。テストの `assertFails` はどちらの理由で拒否されても通る（`tests/rules/design.test.mjs:87,458-461`）
- 判定（安全性）: **拒否は保たれている**。admin の基本情報の分岐（`firestore.rules:285`）の `ch.hasOnly` に design は入っていないので、論理上も false になる。式の上限に当たったときの Rules の評価エラーも拒否側に倒れる。お客様・担当外が design を書ける経路にはならない
- 判定（正しく使う側）: 正規の書き込みは、design を持つ案件でも通ることがテストで固定されている。AC-31 の `basic edit with design key passes`（`:433-450`。状態 3 つ × devA・devB・admin1 で基本情報・アーカイブ・アサイン）と、サイトマップ・スケジュールの全遷移（`:163-178`）。最後の分岐（`siteProjOk`）まで評価する経路も緑
- 問題は**検証が弱いこと**。変異テストで「hasOnly に design が無いから拒否される」と示しているのは開発者の分岐（`DEV_BASIC`）だけで、admin の分岐は理由まで示せていない。また、projects の update は式の上限のすぐ近くで動いている（[INFERENCE] 拒否する経路が上限に届いているため）。この先 projects の update に条件を足すと、正規の経路（最後の方の分岐 `schedProjOk`・`siteProjOk` を design のある案件で通る経路）が上限を超え、本番で「書けない」障害になりうる。これは可用性の問題で、権限が広がる問題ではない
- 修正案: (a) C-2 と同じ型で、`validAnswers` 等を軽くした Rules でも admin の「基本情報＋design」が拒否されるテストを 1 件足す（拒否の理由が hasOnly だと示す）。(b) admin の分岐の hasOnly に design を足す変異（元は拒否・変異は許可）を U1-2 に足す。(c) projects の update を変える PR では、AC-31 とサイトマップ・スケジュールの遷移を「design あり」で回すことを確認項目にする。TODO の書き方も「監視」から「段 1 の後に (a)(b) の結果を記録する」へ変える
- 防ぐ層: Rules のテスト（qa-engineer）

### MED-2 AI の文言の保持範囲（purge の対象の外にあるもの）

- [FACT] `LIVE_DESIGN_DATA.md:287` が期限で消すのは `aiDrafts/design.generated` だけで、「job・quota・usage・internal・版は残す」と決めている。`design/internal.aiCopy`（お客様に出していない AI の文言を含む）は消えずに残り続ける
- [FACT] `functions/src/ai/purge.ts` はまだ無い（ls で確認）。ゲートが internal・on を止めるので、今は送信が起きない
- 修正案: `on` の前提（RC-6）の LEGAL REVIEW の Brief に、「internal.aiCopy の保持（依頼されなかった AI の文言）」と「版の AI 文言（承認の証跡として残す）」を、別の行として載せる。日数や削除の要否は法務が決める（AI は結論を出さない）。internal.aiCopy を消すことになったら、purge の対象と、submit の `ai-copy-stale` の挙動を一緒に直す
- 防ぐ層: データの保持方針（RA・PM・lead-architect）→ 削除ジョブ（backend）

### LOW-1 代理承認の履歴に案の名前が出ない（DS-11）

- [FACT] 承認の記録には `variant` があるが（`transition.ts:160`）、履歴の行と CSV に案の名前が出ない（`src/live/model.ts:304-324`・`approvalCsv.ts:12`）。ポータルは「代理で承認済み」と採用した案を出す（`src/live/portalDesign.ts:42`）
- 修正案: kind design の approve では、target か proxy の文に「（案: ミニマル）」等を足す。CSV も同じ。lead-architect の判断で、リリース後でもよい

### LOW-2 規則の文言は裸のドメインしか除かない

- お客様に見える規則の文言（ヒアリングの q-strength・q-target 等から作る）は、`stripBareDomains` だけを通り、redactText（メール・電話・`https://` の除去）は通らない。たとえば `https://example.co.jp` は `https://[URL]` になる。もとの文はお客様のヒアリングと社内の回答で、DS-4 の注意書きを条件に受容している。見た目の崩れが主で、漏洩の経路は新しく増えない
- 修正案: スタジオの確認ダイアログ（DS-4）で見つけられる。直すなら foldRuleCopy の `s` を redactText と stripBareDomains の両方にする（hash が変わるので templateVersion と一緒に）

### LOW-3 フラグを off に戻しても、保存済みの AI の文言は使える

- `submitDesign` の copy:'ai' は `AI_DESIGN_MODE` を見ない（`submit.ts:211-216`）。internal で作った aiCopy は、off に戻した後でも版として出せる
- 修正案: Runbook の Rollback に「AI の文言を止めるときは design/internal.aiCopy の扱い（使わせない・消す）を決める」を 1 行足す（platform-engineer）

### 参考（指摘ではない）

- Auth で無効にしたユーザーの ID トークンは、最大 1 時間有効なまま残る。ただし TX の中で accounts.status が active かを見るので、アプリとしての権限は止まる（既存の経路と同じ）

## 5. 脅威モデルとの照合（DS-1〜24）

- **実装で満たしている**: DS-1・2・3・5（callable の判定として）・6・7・8・9（`portalDesign.ts:79-99` が他案件と見つからないを同じ表示にする）・10・12・13・14・15・16・19（コード）・20（③）・21・22・24（`DESIGN_TEMPLATE_VERSION`）
- **条件つき**: DS-4（注意書き `liveDesignUi.ts:24-44` とプロンプト `PRM-DSGN-001.ts:44` はある。受容を続ける）・DS-11（LOW-1）・DS-17（ゲートはある。allowlist と「試験案件だけ」の記録は RC-5）・DS-18（spend limit の記録は RC-4）・DS-23（MED-2・purge 未実装）
- **未確認**: デプロイ後の IAM（DS-19 の invoker・secretAccessor。RC-3）・本番の Rules の床（RC-1）

## 6. リリース条件

1. **段 0・段 1**: `AI_DESIGN_MODE=off`・`VITE_FEATURE_AI_DESIGN=off` のまま出す。RC-1（段 0 の床の記録）・RC-2（件数を添付。親の 480／1287／375）・RC-3（invoker は `afro-cms-functions@` だけ、`allUsers` は無い、secretAccessor は 1 件、キューは 1 つ）・RC-7（別系統モデルのレビュー・ユーザーの GO）
2. **MED-1**: (a)(b) のテストを足し、段 1 の後に結果を記録する（緑にするまで、projects の update に条件を足さない）
3. **internal の前**: purge の実装（ゲートが要求する）・RC-4・RC-5・人名の方針（`docs/TODO.md:108`）
4. **on の前**: RC-6 に加えて、MED-2 の保持の行を LEGAL の Brief に入れる・Anthropic の retention の `verifiedAt` を更新する
5. LOW-1〜3 は lead-architect がいつ直すか決める（リリースは止めない）

## 7. 未確認（確認していないものを「無い」と書かない）

- 本番の Rules・IAM・Cloud Tasks のキュー・Anthropic Console の値（取り寄せていない。デプロイ前のため）
- MED-1 の「式の上限で拒否される」を自分では再現していない（TODO の記録に依っている）
- functions・rules のテストは再実行していない（親の件数に依っている）
