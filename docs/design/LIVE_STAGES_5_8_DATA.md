# live の段階 4 末尾〜8（制作の完了・品質管理と納品検収・運用 CMS と AWS への公開・改善 AI 診断）— データ／Backend 設計

| Version / Status | 規模・リスク | 要件（正） | 最終更新 |
|---|---|---|---|
| 0.2 / Plan Review 済み（APPROVED WITH CONDITIONS。lead-architect の裁定と ST-01〜ST-15 を反映＝U-DOC） | XL（納品検収の証跡・代理・外部公開（AWS）・予約実行・Storage・外部 AI・継続費用） | [`LIVE_STAGES_5_8_REQUIREMENTS.md`](LIVE_STAGES_5_8_REQUIREMENTS.md)（REQ-LIVE-STG58-01。以下 REQ）＋ユーザー決定 2026-12-09（NC-1〜NC-7・PR §7） | 2026-12-09 data-backend-architect |

> 設計資料のみ。Rules の式・callable・テストの実体は database-engineer / backend-engineer、Scheduler・IAM・Storage・AWS 側の実体は platform-engineer。画面は demo と同一（範囲外）。
> 型は**トップデザイン r3**（[`LIVE_DESIGN_DATA.md`](LIVE_DESIGN_DATA.md)。以下 DD）: **クライアント発の書き込みはすべて callable（Admin SDK・TX 内で認可）、Rules は読み取りだけ**。違う点は §1.2 の F-1〜F-10。
> レビューの正: **PR** = [`docs/reviews/2026-12-09-stages58-plan-review.md`](../reviews/2026-12-09-stages58-plan-review.md)（lead-architect の判定 F-1〜F-10・R-1〜R-6・単位）、**ST** = [`docs/reviews/2026-12-09-stages58-threat-model.md`](../reviews/2026-12-09-stages58-threat-model.md)（security-engineer。ST-01〜ST-25・T-01〜T-25）。本文の [DECISION] は出典（PR §x／ST-xx）を付ける。
> ラベル: [FACT]=実物で確認（file:line）／ [INFERENCE] ／ [UNKNOWN] ／ [DECISION]=決定者つき ／ [PROPOSAL]=本設計の案（まだ判定されていないもの）／ [TARGET]・[ASSUMPTION]=根拠のない値

---

## 0. 確認した実物（[FACT]）と前提の決定

| 対象 | 確認した内容 |
|---|---|
| `src/live/model.ts:121-172` | 段階は `requirements → SCHEDULE_STAGE → SITEMAP_STAGE → DESIGN_STAGE` の要約から導く（保存しない）。design approved = build 52「トップデザイン 承認済み」で止まる |
| `src/live/model.ts:341-363` | 承認の kind は 4 種。未知は `'unknown'`（「不明な記録」）。`keyOf` は kind＋版で代理と依頼を突き合わせる |
| `src/live/model.ts:396` | `LIST_LIMIT = 500`（承認履歴の購読上限） |
| `firestore.rules:207-226` | `validProject` の `hasOnly` に要約キー（consult・schedule・sitemap・design）。任意キーは `(!has || is map)` |
| `firestore.rules:324-331` | `apprCreateOk` は kind の振り分け。`design` は全拒否（callable だけが書く） |
| `firestore.rules:363-377` | `projCreateOk` は作成時に要約キーを禁止 |
| `firestore.rules:467-470` | projects の update は 4 分岐の OR。DD §4.1 で代理承認の projects 側が約 850 式（余裕 10%）＝**projects の update に分岐を足す余地は無い** |
| `firestore.rules:15-40` | `canRead(pid)` = admin・担当・お客様。`acctOrNull()`・`roleOf()` で accounts を 1 回だけ読む型 |
| `firestore.rules:525-552` | sitemap/design の中身・版はクライアント書き込み全拒否・読み取りだけ |
| `docs/TODO.md:30` | 代理承認の get/getAfter の参照回数（上限 20）は未計測（推定 約 9） |
| `functions/src/ai/index.ts:48-50,214` / `RUNBOOK_FIREBASE.md:95-97` | 11-30 の Scheduler ジョブ作成 400 の原因は `oidcToken.serviceAccountEmail` が短縮形だったこと。完全形を明示して解決済み（888b4bb）。本番の Scheduler ジョブは今 1 件（`purgeAiDraftOutputs` 03:30 JST） |
| `functions/src/ai/quota.ts:7-11,59` | `QuotaScope` は requirements/sitemap/design。scope を足すと switch が型エラーで漏れを止める。aiUsage に項目を足さない |
| `scripts/deploy-firebase.mjs:13-15,401-417` | AI 機能ごとの関門（`AI-SCOPE: <scope>` の行・削除の配線・保持日数） |
| `functions/package.json:18` / `functions/src/present/resize.ts:6` | **sharp 0.35.6 は導入済み（2026-12-02 承認）**。`withMetadata` を呼ばない＝Exif を落とす |
| `src/features/cms/sanitize.ts:9-17` | demo の本文の許可リストは 12 要素（p,h2,h3,ul,ol,li,strong,em,blockquote,br,img,a）。DOMParser 依存＝**サーバーでは使えない** |
| `src/types/index.ts:343-374,431-469` | demo の CmsPage・PageVersion・Asset の形（本文は Tiptap の HTML、画像は 24KB の data URL を埋め込み） |
| `firebase.json:1-37` | storage の節が無い。functions 側に Storage の使用 0 件（Grep `getStorage`） |
| `docs/design/AWS_HOSTING_COST_2026-12.md` §3・§8.5 | 構成 A（S3 非公開＋OAC＋CloudFront）。Invalidation 月 1,000 パス無料。お客様ごとのアカウント分離を推奨 |
| 公式・一次情報（2026-12-09 検索） | AWS は Google を組み込みの IdP として扱い、SA の ID トークンでは条件キー `accounts.google.com:aud`＝`azp`（SA の数値 ID）、`:oaud`＝`aud`（任意の audience）、`:sub`＝SA の数値 ID（[AWS Security Blog](https://aws.amazon.com/blogs/security/access-aws-using-a-google-cloud-platform-native-workload-identity)）。Storage Rules の Firestore 参照は 1 評価 2 回まで（[Firebase Blog 2022](https://firebase.blog/posts/2022/09/announcing-cross-service-security-rules)。現行の値は U-0 で再確認） |

**ユーザー決定 2026-12-09（再確認しない）**: NC-1 公開先＝AWS（S3＋CloudFront）／NC-2 制作の完了はステージング URL＋お客様の承認／NC-3 110 問は版つきのマスター、v1 が届くまで品質チェックの依頼は不可（59 問で始めない）／NC-4〜7 診断は公開テキスト＋基本チェック結果だけ送る・自動実行なし（期限一覧＋人が押す）・上限 案件あたり 4 か月に 3 回・全体 月 50 回・GA なし・レポートはポータル掲載のみ（メールなし）・本番は法務の記録（`AI-SCOPE: diagnosis`）まで AI 無効／段階 6 は省略し、納品検収の完了と**同じ書き込み**で運用へ。

---

## 1. 結論

### 1.1 Source of Truth と重複の分類

| データ | 正 | 複製（4 分類） | 同期 |
|---|---|---|---|
| 制作の完了の状態・URL・版・承認の印 | `projects/{pid}.build`（要約） | 承認記録の `stagingUrl` は **Historical Snapshot**（承認した時点の URL） | 遷移の TX で同時に |
| 品質チェックの項目ごとの確認 | `projects/{pid}/quality/current.items` | 要約 `projects/{pid}.quality.done/total` は **Intentional Denormalization**（一覧・進捗 α 用） | 付け外しの TX で同時に（日次で突合 §9） |
| 品質チェックのマスター（110 問） | **コード**（`src/shared/quality/checklists/v{N}.ts`。生成で `functions/src/shared/**` へ写す＝R-3） | `quality/current.checklistVersion`・`checklistHash` は**参照（版番号とハッシュ）だけ** | 最初の書き込みで固定 |
| 納品検収の証跡 | `approvals/quality-r{N}-approve`（`checksHash`） | 項目そのもの（完了後は不変）＝証跡。ハッシュで突き合わせ | 完了の TX |
| CMS ページのメタ（一覧に出す値） | `projects/{pid}/cmsPages/{pageId}` | — | — |
| CMS 本文（下書き） | `cmsPages/{pageId}/body/draft`（Tiptap JSON） | — | — |
| CMS 本文（公開版） | `cmsPages/{pageId}/body/published` | **Historical Snapshot**（公開した時点の本文。下書きの編集に追従しない） | 公開の TX でだけ |
| 公開先に出ている HTML | **AWS S3 のオブジェクト**（外部） | 公開版から**決定的に再生成できる派生物**（Cache 扱い。正は Firestore の公開版） | outbox（§6）で収束。不一致は再配信で直す |
| ページの履歴 | `cmsPages/{pageId}/versions/{seq}` | 本文の Snapshot（50 版まで） | 保存・状態変更の TX |
| 承認待ちの件数 | `cmsPages.status == 'review'` の件数 | 要約 `projects/{pid}.operation.reviewCount`（Denormalization。一覧の承認待ち用） | 遷移の TX で ±1・日次で再計算して突合（§9） |
| 画像 | Firebase Storage `cms/{pid}/assets/{assetId}/…`（処理済み） | メタ `projects/{pid}/cmsAssets/{assetId}`、S3 の `…/_cms/assets/` は公開時の複製（派生物） | finalize・配信 |
| CMS の操作の証跡（承認・公開・予約・取り消し・予約の到来・復元・削除） | `projects/{pid}/cmsEvents/{eventId}`（追記のみ・Retain） | — | 各遷移の TX で `create()`（§2.10） |
| 公開先の設定（バケット・ロール） | `publishTargets/{pid}`（トップレベル） | — | admin の callable だけ。**audience は保存しない**（pid からサーバーが組み立て。§6.6） |
| 診断の結果 | `projects/{pid}/diagnoses/{id}`（検査・正規化済み） | `aiDrafts/diagnosis.generated` は **Historical Snapshot**（AI が何を返したか。期限削除） | worker の成功 TX |
| 診断の回数・次の時期 | 要約 `projects/{pid}.operation.diagnosis`（count・lastCycle） | 「期限一覧」は**保存しない**（要約と JST 暦日から毎回計算） | — |

- 「どの分類か言えない複製」は無い。**運用・改善の段階は保存しない**（§4 の表で要約から導く。DD と同じ）

### 1.2 型（DD）との違い — [DECISION] lead-architect 2026-12-09（PR §2）

| # | 確定した内容（判定） | 理由 |
|---|---|---|
| **F-1** | [APPROVE] **本書のクライアント発の書き込みはすべて callable**。Rules は全コレクションで書き込み全拒否・読み取りだけ。projects の update 分岐は**足さない**（`validProject` の `hasOnly` に 3 キー足すだけ）。計測ゲートは PR §4 G-1〜G-3（§3.3） | DD §4.1: projects の update は既存 4 分岐だけで約 750〜850 式。110×2 項目・CMS の遷移を Rules に置く余地は無い。認可は TX 内のスナップショットで（DD §3.2 と同じ対応表を §3.4 に持つ） |
| **F-2** | [APPROVE] **品質チェックのマスターはコードに置く**（Firestore に置かない）。案件は `checklistVersion`＋`checklistHash` を最初の書き込みで固定。**旧版は消さない** | 版の追加は PR のレビューを通る（誰がいつ変えたかが Git に残る）。読み取り 0・Rules 不要 |
| **F-3** | [APPROVE] **版の固定は「最初の書き込み（アフロ側の最初のチェック か 依頼）」の時点**。マスター未登録（NC-3 待ち）は `checklist-missing` で拒否 | 依頼前に付けた ID が新版に無い場合に宙に浮かない |
| **F-4** | [APPROVE（修正）] **CMS 本文は Tiptap の JSON で保存し、HTML は保存しない**。HTML は共用の純関数 `renderCmsHtml()` が**エスケープしながら生成**。修正: 画像は **`assetId` だけ**（外部 `src` は拒否＝ST-09）・リンクは `new URL()` で解析し正規化した href を属性エスケープ（ST-10）・**restore と deliver で現行スキーマを再検査**（ST-13）・**live の表示も `renderCmsHtml` を使い、demo の `sanitize.ts`（DOMParser）に頼らない**（§2.6） | 依存なしで XSS を構造上止める（AC-O13） |
| **F-5** | [APPROVE（修正）] CMS の記録は `approvals` に入れず、**`projects/{pid}/cmsEvents/{eventId}`（追記のみ）**に置く。承認系に加えて publish・schedule・cancelSchedule・unpublish・scheduledPublish（actor=system＋予約者 uid）・scheduledCancelled・restore・delete を 1 件ずつ `create()`。`publishSeq`・`draftHash` を持つ。Rules は読み取り `canRead(pid)`・書き込み／削除は全員 false・削除の対象にしない（§2.10。ST-01 BLOCKER をこれで閉じる）。`build`・`quality` は従来どおり `approvals` | `approvals` は購読上限 500（`model.ts:396`）で、お知らせの記録が節目を埋める。`versions`（50 版・削除で消える）と `publishJobs`（90 日）では公開の証跡にならない（ST-01） |
| **F-6** | [MODIFY] outbox（`publishJobs`）を正とする。**ユーザー向け callable は publisher SA で配信しない**（ST-05）: callable は TX で job を積み、TX 後に **Cloud Tasks の配信関数 `deliverCmsPublishTask`**（publisher SA・maxAttempts 1・maxConcurrent 5）へ enqueue。enqueue 失敗は WARN のみ（`cmsTick` が拾う）。**publisher SA で動くのは `deliverCmsPublishTask`・`cmsTick`・`runCmsTickNow` の 3 本だけ**。キュー 1 本は**ユーザー承認済み（2026-12-09・NC-Q1）** | 外部 API を TX に入れない。AWS を引き受けられる主体を最小にする。配信は「その時点の公開版」を描くので何度走っても同じ結果に収束する |
| **F-7** | [APPROVE] 予約公開・再送・日次の突合を **1 本の Scheduler（`cmsTick` 15 分ごと）**にまとめる。診断の「期限一覧」は要約から計算（**DIAG §0.1「Scheduler は一覧を作るだけ」は廃止**）。Scheduler は計 2 本（ユーザー承認済み・NC-S2） | 継続費用を最小に |
| **F-8** | [APPROVE（修正）] Scheduler が止まっても予約は遅れるだけ: ① 管理者の callable `runCmsTickNow`（「全件再配信」は **1 時間に 1 回まで**＝ST-18）② 案件の CMS 書き込みの後に、その案件の期限切れ予約を拾う。**ユーザー操作の TX には入れない（TX 後・その案件だけ・limit 10）** ③ 心拍ログが 60 分途絶えたらアラート。各予約の公開・配信の TX で **archived・段階・公開先 mode を読み直す**（ST-06。§6.3） | 11-30 の 400 の前例（RUNBOOK:95） |
| **F-9** | [APPROVE] 公開先は Port（`SitePublisher`）と 2 つの Adapter（`DryRunPublisher`＝既定・`AwsPublisher`）。環境の総スイッチ `CMS_PUBLISH_MODE` は**本番も既定 dryrun** | AWS アカウントはまだ無い（ユーザー決定 12-09）。当面 DryRun だけ |
| **F-10** | [APPROVE（修正）] AWS の認証は SA の ID トークン → STS `AssumeRoleWithWebIdentity`（長期鍵ゼロ）。**audience は保存しない。毎回サーバーが `afro-cms-4a6ff/publish/{pid}` を組み立てる**（`publishTargets.aws.audience` は廃止＝ST-02 BLOCKER）。信頼ポリシーは `aud`(azp)・`sub`・`oaud` を StringEquals（ST-24）。IAM の Resource は CMS が書くパスだけ（空 prefix 禁止・ST-04）（§6.6） | 保存値の audience では A の公開で B のバケットへ書けてしまう（ST-02） |

**追加の裁定（[DECISION] lead-architect・PR §2）**

| # | 内容 | 本書での反映 |
|---|---|---|
| R-1 | ST-16（DIAG と DATA の食い違い）は **DATA を正**: `diagnoses`＝社内、`reports`＝allowlist の写し、callable/worker は `functions/src/diagnosis/`、AI の純粋部は `functions/src/ai/diagnosis*.ts`。DIAG は U-AI が合わせる | §2.13・§7 |
| R-2 | 診断の項目表（catalog）は **functions 側だけ**（`functions/src/ai/diagnosisCatalog.ts`）。画面は保存された結果（版・ラベルを含む写し）から描く | §2.13 |
| R-3 | 共有の純関数（段階の導出・CMS 文書・品質の登録簿と hash・期限一覧）は `src/shared/{stage58,cms,quality,diagnosis}/`。functions への写しは **`functions/src/shared/**`**（`scripts/gen-ai-shared.mjs` が `--check` も含めて扱う） | §1.1・§2.6・§4 |
| R-4 | レイアウトの型は **admin だけの callable** で受け取る（≦200KB・UTF-8）。登録時に ST-03 の検査、置き換えは 1 回の走査。**Storage への書き込み経路は作らない** | §2.11・§3.1・§6.4 |
| R-5 | storage.rules は ST-07 の条件（active・email 一致・email_verified）で Firestore 参照 2 のまま。**3 つ目禁止**。クライアントは `getDownloadURL` を使わない | §3.2 |
| R-6 | `functions/src/index.ts` の export は W0（U-0S）で空の barrel `functions/src/{build,quality,cms,diagnosis}/index.ts` を先に作って結線（W1 は自分の barrel だけ書く） | §16 |

### 1.3 セキュリティ条件 ST-01〜ST-15 の反映先（[DECISION] security-engineer ST §3・§5、lead-architect PR §5 C-1 で採用）

| ST | 重大度 | 決定 | 反映先 |
|---|---|---|---|
| ST-01 | BLOCKER | 公開系の操作を追記のみの `cmsEvents` に残す（F-5 修正） | §2.10・§3.2・§5.3・§11 |
| ST-02 | BLOCKER | audience を保存せず pid から組み立てる（F-10 修正） | §2.11・§6.6 |
| ST-03 | HIGH | レイアウトの置き換えは 1 回の走査・プレースホルダは要素の中身か二重引用符の属性値の中だけ（登録時に検査）・title/description は文字検査＋属性エスケープ。JSON-LD は専用プレースホルダ | §6.4 |
| ST-04 | HIGH | IAM は CMS のパスだけ・空 prefix 禁止・予約語の拒否・キーの正規化・ACL 無効 | §2.6（slug）・§6.4・§6.6 |
| ST-05 | HIGH | publisher SA で動くのは 3 本だけ（F-6 修正）・`serviceAccountUser`／`TokenCreator` はデプロイ担当 1 主体だけ | §6.1・§6.6・§15 |
| ST-06 | HIGH | 予約公開・配信の TX で archived・段階・mode を読み直す。満たさなければ `scheduledCancelled{reason}`・job を `superseded`。予約者が無効でも公開し記録に予約者を残す（PR §7 SAFE ASSUMPTION） | §5.3・§6.3 |
| ST-07 | HIGH | storage.rules に active・email 一致・email_verified。`getDownloadURL` 不使用 | §3.2 |
| ST-08 | HIGH | sharp の資源上限・形式は `metadata().format` で判定・ID の形式検査・パスの uid は呼び出し元 | §2.9 |
| ST-09 | MEDIUM | 外部画像 `src` を拒否（`assetId` だけ） | §2.6 |
| ST-10 | MEDIUM | リンクは `new URL()`・http/https・ユーザー情報なし・≦2,048 字・正規化 href を属性エスケープ | §2.6 |
| ST-11 | MEDIUM | `news/index.json` は title・date・category・url（サーバー組立）だけ・「`textContent` で表示」を NC-A3 の取り決めに・応答ヘッダ・Content-Type 明示 | §6.4 |
| ST-12 | MEDIUM | レイアウトは admin の callable で受け取り Admin SDK で `cms/{pid}/layout/{hash}.html` へ（R-4） | §2.11・§3.1 |
| ST-13 | MEDIUM | restore と deliver で現行スキーマを再検査 | §2.6・§3.1 |
| ST-14 | MEDIUM | `checksHash` の範囲に projectId・revision・版・版の hash・項目 ID を含める | §2.5 |
| ST-15 | MEDIUM | 記録への set/update/delete 0 件を Grep テストで固定・`build`・`quality` の approve に `prevHash` | §2.5・§3.4・§11 |

ST-16〜ST-25 は本書の範囲外の条件（R-1・U-AI・platform の証跡 C-8）として ST・PR に残す。T-01〜T-25 は qa の TESTING に 1:1（ST C-9）。

---

## 2. 文書と項目

### 2.1 `projects/{pid}.build`（制作の完了の要約。任意マップ。お客様も読む）

| Field | Type | 書く経路 | 制約 |
|---|---|---|---|
| status | `'declared'\|'requested'\|'approved'`（キー無し＝未宣言） | `transitionBuild` だけ | §5.1 の遷移だけ |
| stagingUrl | string | declare・updateUrl | `https://` のみ・≦ 2,048 字・ホスト必須・制御文字なし（`ansUrl` と同じ判定の共用関数）。**IP ガードは掛けない**（取得しない。リンクを出すだけ） |
| revision | int | submit で +1（初回 1・≦ 50） | 承認記録 ID の世代 |
| declaredAt / declaredBy | ts / uid | declare・updateUrl | サーバー |
| requestedAt | ts | submit | — |
| approvedRevision / approvedAt / approvedBy / approvalId / approvedVia? | int / ts / uid / string / `'proxy'` | approve・proxyApprove | DD の 6 キーと同じ |
| urlSeq | int | updateUrl（承認後の URL 変更。OQ-01 既定＝再承認不要） | 記録 ID `build-u{urlSeq}` の世代 |

### 2.2 `projects/{pid}.quality`（品質チェックの要約。任意マップ。お客様も読む）

| Field | Type | 書く経路 | 制約 |
|---|---|---|---|
| status | `'draft'\|'requested'\|'completed'`（キー無し＝依頼前で未着手） | `checkQuality`（初回に draft を作る）・`transitionQuality` | §5.2 |
| checklistVersion / total | int / int | 最初の書き込み（F-3） | `QUALITY_CHECKLISTS[v]` に存在・total = 版の問数 |
| done | int | 付け外し・完了 | 両側済みの項目数（`quality/current` から TX で再計算して書く。加減算しない） |
| revision / requestedAt | int / ts | submit で +1 | ≦ 50 |
| completedAt / completedBy / approvalId / completedVia? | ts / uid / string / `'proxy'` | complete・proxyComplete | 以後どのキーも変えない（AC-Q11） |

### 2.3 `projects/{pid}.operation`（運用・改善の要約。任意マップ）

| Field | Type | 書く経路 | 用途 |
|---|---|---|---|
| acceptedAt | ts | `transitionQuality` complete（**納品検収と同じ TX**） | 運用へ入った印（段階 6 の省略＝REQ §2.3） |
| siteLaunchedAt | ts（JST 暦日の 00:00） | `setSiteLaunchDate`（admin・担当） | 診断の周期の起点。無ければ acceptedAt |
| reviewCount | int ≧ 0 | CMS の遷移の TX で ±1 | 承認待ち件数（`pendingApprovals`） |
| diagnosis | map `{count, lastCycle, lastAt, lastId}` | 診断 worker の成功 TX | count ≧ 1 で improvement。期限一覧の計算 |

- 3 キー（`build`・`quality`・`operation`）は段 0 で `validProject` の `hasOnly` と `(!has || is map)` に足し、`projCreateOk` の禁止に足す。**どの update 分岐の `ch.hasOnly` にも入れない**（クライアントは変えられない）
- CMS の遷移は `updatedAt` を変えない（相談 `consultOk` と同じ。一覧の並びを動かさない）

### 2.4 `projects/{pid}/quality/current`（項目ごとの確認。admin・担当・お客様（依頼後））

| Field | 内容 |
|---|---|
| schemaVersion | 1 |
| checklistVersion / checklistHash | 固定（F-3）。`checklistHash = sha256(canonicalJSON(版の項目 ID と文言))` |
| items | map `{itemId: {afro?: {at, uid, name}, client?: {at, uid, name}}}`。**キーは版の項目 ID だけ**。外したら側のキーを消す |
| editSeq | int（書くたび +1。画面の「最新を読み込みました」と complete の照合に使う） |
| updatedAt | ts |

- 大きさ [INFERENCE]: 110 項目 × 2 側 × 約 90B ≒ **約 20KB**（1 MiB の 2%）。版が 300 問になっても 60KB
- `name` は TX で読んだ `accounts/{uid}.name`（入力で受け取らない）。**側（afro/client）は役割から決める**（AC-Q08）
- **お客様側の代理チェック（[DECISION] 2026-12-14・ユーザー指示「代理承認も可能に」）**: `checkQuality` の入力に任意の `proxyClient: true`。**admin だけ**（developer・お客様は permission-denied）・**依頼後（requested）だけ**（それ以外は not-requested／completed）。印は `client` キーに admin の uid・name で書き、`proxy: true` を足す（`{at, uid, name, proxy:true}`）。**`checksHash` の入力は uid・at だけなので hash の式・形式は変わらない**（`proxy` は入らない）。代理の `checked:false` は代理で付けた印（`proxy:true`）だけ外し、お客様本人の印は外さない。ログは `quality.check` に `side:'client', proxy:true`（本文・名前は出さない）。画面（/quality）は admin に「お客様側を代理で一括チェック」（未チェック・対象外でない項目だけ。確認ダイアログ）を出し、印は「（氏名）（アフロ代理）」と表示する（お客様ポータルも同じ）。揃ったあとの完了は既存の `proxyComplete`（note 必須・承認記録に `proxy:true`）。Rules は変更なし（quality/current は callable のみ書く）
- 付け外しの全履歴は持たない（REQ OQ-05 の既定）。必要になったら追記専用 `qualityEvents` を足す（1 操作 1 Write・購読しない。TH-4）

### 2.5 `approvals`（既存コレクション・追記のみ）に足す kind

| kind | ID | action | 追加の項目 |
|---|---|---|---|
| `build` | `build-r{N}-{action}` | submit／withdraw（note 必須）／approve（本人）／approve＋`proxy:true`（代理・note 必須）／reopen（note 必須） | `stagingUrl`（submit・approve。承認した URL の Snapshot） |
| `build` | `build-u{seq}` | `urlChange`（承認後の URL 変更） | `stagingUrl`・`previousUrl` |
| `quality` | `quality-r{N}-{action}` | submit／withdraw（note 必須）／approve（＝納品検収）／approve＋`proxy:true`（代理完了・note 必須） | `checklistVersion`・`total`・`done`・**`checksHash`**（approve。下記） |

- 共通: `schemaVersion:1, kind, action, revision, side, actorUid, actorName, actorEmail, at, actorRole?`（DD §2.5 と同じ。**actor*・side・proxy・actorRole はサーバーが決める**）
- **`checksHash`**（[DECISION] ST-14）= `sha256(canonicalJSON({projectId, revision, checklistVersion, checklistHash, items: {itemId: {afro:{uid,at}, client:{uid,at}}}}))`。キーを並べ替え・`at` は ISO 文字列。テストで「項目 ID を 1 つ入れ替えると hash が変わる」を固定（U-A）
- **連鎖 hash の正規化**（[DECISION] lead 2026-12-09 F2）: `build/common.ts` の `stable()` を承認連鎖記録の正本とし、Timestamp は ISO 文字列へ正規化してから hash する（`checksHash` の `at` と同じ表現。単体テストで固定）
- **`prevHash`**（[DECISION] ST-15 ②）: `build`・`quality` の approve 記録に、同じ案件の直前の `build`/`quality` 記録の内容 hash を入れて連鎖させる（最初は `null`）。callable のコードに `approvals`・`cmsEvents` への `set`/`update`/`delete` が 0 件であることを Grep テストで固定（ST-15 ①。U-A・U-B）。保持ロック付き GCS への写しは任意・継続費用＝ユーザー判断（未決）
- Rules の `apprCreateOk` に `: k == 'build' ? false : k == 'quality' ? false` を段 0 で**明示**（既定の false と同値だが、意図を残す）
- 画面: `approvalKindOf` に `build`・`quality`、`KIND_TARGET` 「制作の完了」「品質チェック（納品検収）」。`countsAsLastCheck` は従来どおり requirements だけ（AC-X01）。withdraw・reopen の note はお客様に見せる（DD と同じ）

### 2.6 CMS: `projects/{pid}/cmsPages/{pageId}`（メタ。一覧の購読対象。admin・担当・お客様）

| Field | 内容 |
|---|---|
| schemaVersion | 1 |
| type | `'page'\|'news'` |
| title | 1〜120 字・制御文字なし |
| slug / slugKey | `validateSlug` と同じ規則（共用）＋ [DECISION] ST-04: 小文字 ASCII・数字・`-` だけ（`..`・`/` 始まり・`%`・大文字・非 ASCII を拒否）、**予約語**（`index.html`・`index`・`_cms`・`news`・`assets`・`.well-known`・`robots.txt`・`sitemap.xml`・`publishTargets` に開発者が登録した除外パス）を拒否。S3 のキーは正規化済みのスラッグから組み立てる（`src/shared/cms/`）。`slugKey = type + ':' + slug` |
| status | `'draft'\|'review'\|'scheduled'\|'published'` |
| hasPublished / publishedAt / publishSeq | 公開版があるか・最後の公開日時・公開／取り消しの世代（outbox の鍵） |
| scheduledAt? | **ISO 文字列**（[DECISION] リード 2026-12-09: CMS の日時 `scheduledAt`・`publishedAt`・`savedAt`・`nextAttemptAt`・`leaseUntil` 等は Timestamp でなく ISO 文字列で保存。実装 `functions/src/cms/*`）。status = scheduled のときだけ。現在＋5 分以上・1 年以内 [TARGET] |
| reviewSeq | int（承認依頼のたび +1。`cmsEvents` の承認系 ID の世代） |
| eventSeq | int（`cmsEvents` の `e` 系の ID の世代。§2.10） |
| newsCategory? | 1〜20 字（news のときだけ） |
| seoTitle / seoDescription | 0〜60 / 0〜160 字 [TARGET: demo の上限に合わせて U-B で確認] |
| coverAssetId? / assetIds[] | 本文・カバーが参照する画像（下書き∪公開版。≦ 50）。削除の可否の判定（§2.9） |
| editSeq / draftHash | 下書きの連番（楽観的排他）・`sha256(canonicalJSON(draft の title・doc・seo・cover))`（承認の照合） |
| deliveryState? | `{seq, state: 'pending'\|'delivered'\|'dryrun'\|'failed', at, code?}`（画面の「反映済み／反映待ち／失敗」） |
| lastRequestId | 最後に成功した保存の requestId（応答消失の再送を重複として扱う。TODO.md:19 の教訓） |
| updatedAt / updatedBy / updatedByName | サーバー |

**`cmsPages/{pageId}/body/{draft|published}`**（本文。一覧では読まない）: `{schemaVersion, docSchema:1, title, doc, seoTitle, seoDescription, coverAssetId?, savedAt}`。`doc` は ≦ 200KB [TARGET]（JSON のバイト数）。公開版は公開の TX で下書きを**そのまま写す**（＝承認した内容）。

**本文のスキーマ（F-4。共用 `src/shared/cms/doc.ts`。`functions/src/shared/**` へ生成で写す＝R-3）**

| ノード / マーク | 属性 | 対応する demo の要素 |
|---|---|---|
| doc・paragraph・heading（level 2/3）・bulletList・orderedList・listItem・blockquote・hardBreak・text | なし（text は 1 ノード ≦ 10,000 字・制御文字／向き制御を拒否） | p・h2・h3・ul・ol・li・blockquote・br |
| image | **`assetId` だけ**（`cmsAssets` に存在・同じ案件）・`alt` ≦ 200。外部の `src` は保存時に拒否（[DECISION] F-4 修正・ST-09） | img |
| mark bold / italic | なし | strong・em |
| mark link | `href`: [DECISION] ST-10 — `new URL()` で解析し protocol が `http:`/`https:`・ユーザー情報なし・≦ 2,048 字・制御文字／空白／`\` なし。**正規化した `href` を属性エスケープして出す**（`mailto:`・`tel:` は OQ＝UK-4 の既定どおり不可） | a（出力時に `rel="noopener noreferrer nofollow"`） |

- 未知のノード・マーク・属性は**拒否**（`invalid-argument {path}`。黙って落とさない）。深さ ≦ 20・ノード数 ≦ 5,000
- `renderCmsHtml(doc, {assetUrl})`: テキストは HTML エスケープ、属性値は属性エスケープ。HTML 文字列を連結する箇所は関数内の固定タグだけ
- **スキーマ検査の適用点**（[DECISION] F-4 修正・ST-13）: ① 保存（`saveCmsPage`）② 復元（`transitionCmsPage restore` が `snap` を**現行スキーマで再検査**。通らなければ `invalid-argument {path}`）③ 公開（`deliver` が公開版を**現行スキーマで再検査**してから描く。古い `docSchema` を描く分岐は許可を広げない方向だけ）④ 表示（**live の画面は同じ `renderCmsHtml` で描く。demo の `sanitize.ts`（DOMParser・`data:image/svg+xml` を許す）には頼らない**）
- demo との差: demo は HTML を保存、live は JSON。demo の `RichEditor`（Tiptap）は `getJSON()/setContent(json)` で受け渡す（View の props で切り替え。U-D2）。**demo の挙動は変えない**

### 2.7 `projects/{pid}/cmsPages/{pageId}/versions/{seq}`（履歴。50 版まで）

`{seq, kind: create|save|restore|review|schedule|publish|unpublish, at, byUid, byName, snap?}`。`snap` は内容が直前と違うときだけ（demo `PageVersion` と同じ）。**保存の TX の中で 51 版目以降の最古を削除**（バッチ不要。REQ §6）。ID は `seq` の 6 桁ゼロ埋め（`seqId` の型）。

### 2.8 `projects/{pid}/cmsSlugs/{slugKey}`（スラッグの一意性）

`{pageId}`。作成・スラッグ変更・削除の TX で `create()`／`delete()`。既にあれば `already-exists` → `invalid-argument {field:'slug', reason:'duplicate'}`（AC-O15）。Rules は全員読み書き不可（サーバー専用）。

### 2.9 `projects/{pid}/cmsAssets/{assetId}` と Storage

| Field | 内容 |
|---|---|
| name / mime / size / width / height | 処理後の値。mime は `image/jpeg` か `image/webp` |
| path / variants | `cms/{pid}/assets/{assetId}/orig.jpg`・`w1280.webp`・`w640.webp`（処理済み） |
| contentHash | sha256（S3 のキーに使う＝不変・長期キャッシュ） |
| page? | 素材ドライブの分類（サイトマップの path） |
| createdAt / createdBy | サーバー |

- **アップロード**: クライアント → Storage `cms-uploads/{pid}/{uid}/{uploadId}`（storage.rules: 本人・≦ 20MB・`image/(jpeg|png|webp)`・案件に読み書きできる役割）→ callable `finalizeCmsAsset {projectId, uploadId, page?, alt?}` が sharp で ① `rotate()`（向きを反映）② 長辺 2,560px までに縮小 ③ **メタデータを付けずに再エンコード（Exif・GPS・ICC を落とす。`resize.ts:6` と同じ）** ④ `cms/{pid}/assets/…` へ保存 ⑤ アップロード原本を削除 ⑥ `cmsAssets` を作成。画像として読めない・ピクセル数 > 40M [TARGET] → `invalid-argument`
- **資源上限と入力の扱い**（[DECISION] ST-08）: `sharp(input, { limitInputPixels: 40_000_000, failOn: 'error', pages: 1, animated: false })`・関数のメモリと timeout を明示・**形式は宣言 mime ではなく `metadata().format` で判定**（jpeg/png/webp 以外は拒否。SVG・GIF・HEIC を受けない）・出力は常に JPEG/WebP・`withMetadata` を呼ばない。`uploadId`・`projectId` は `^[A-Za-z0-9_-]{1,64}$` を検査してからパスを組み立て、パスの uid は**入力でなく呼び出し元の uid**
- HEIC は v1 で受け付けない（`image/heic` を Rules で拒否し画面で案内。sharp の同梱ビルドは HEIC を読めない [INFERENCE]）。iPhone の Safari は `accept="image/*"` で JPEG に変換して渡すことが多い [INFERENCE: 実機で確認＝qa]。REQ OQ-07
- **finalize されなかった原本**: バケットのライフサイクル規則 `matchesPrefix: cms-uploads/`・1 日で削除（platform-engineer。費用 0）
- 削除 `deleteCmsAsset`: `cmsPages where assetIds array-contains assetId limit 1` が 0 件のときだけ（公開版・下書きのどちらかが参照していれば拒否。REQ §4.5）

### 2.10 `projects/{pid}/cmsEvents/{eventId}`（CMS の操作の証跡。追記のみ・Retain。[DECISION] F-5 修正・ST-01）

`{schemaVersion, pageId, pageTitle, action, reviewSeq?, publishSeq?, draftHash, scheduledAt?, versionSeq?（restore）, reason?（scheduledCancelled）, comment?（reject・任意 ≦ 200）, proxy?, note?（代理・必須 1〜200）, side, actorUid, actorName, actorEmail, actorRole?, scheduledByUid?, at}`。

| action | いつ | eventId（決定的・世代つき） |
|---|---|---|
| `submit`・`withdraw`・`approve`・`reject`（承認系） | requestReview・withdrawReview（save による取り下げを含む）・approvePublish・reject | `{pageId}-v{reviewSeq}-{action}` |
| `publish`・`unpublish` | 直接の公開・取り消し（お客様／代理） | `{pageId}-p{publishSeq}-{action}` |
| `schedule`・`cancelSchedule` | 予約・予約の取り消し | `{pageId}-e{eventSeq}-{action}` |
| `scheduledPublish` | 予約の到来（actor=`system`・`scheduledByUid`＝予約した人。予約者が無効でも公開する＝PR §7） | `{pageId}-p{publishSeq}-scheduledPublish` |
| `scheduledCancelled` | 到来時に archived・段階外・公開先の不整合で取り消した（`reason`。ST-06） | `{pageId}-e{eventSeq}-scheduledCancelled` |
| `restore`・`delete` | 履歴からの復元・下書きの削除 | `{pageId}-e{eventSeq}-{action}` |

- `eventSeq` はメタ（§2.6）の連番で、上の `e` 系の記録を作るたびに TX で +1（予約→取り消し→再予約を本文の保存なしで繰り返しても ID が衝突しない＝世代を鍵に含める）。`delete` はメタを消す TX の中で最後の値を使う

- 代理（admin）の操作は同じ action に `proxy:true`・`actorRole:'admin'`・note 必須（`proxyPublish` 等の別 action は作らない）
- `draftHash` は公開・承認・予約した本文の指紋。`publishSeq` で `publishJobs`・S3 の `cms-publish-seq` と突き合わせられる
- **書くのは各遷移の TX の `create()` だけ**。2 回目（同じ ID）は既存と同内容なら成功＋WARN、違えば `aborted: conflict`（§3.1）。update/delete の経路をコードに作らない（ST-15 ① の Grep テスト）。Rules は読み取り `canRead(pid)`・書き込み／削除は全員 false。ページの削除・50 版の切り捨て・`publishJobs` の 90 日削除の対象にしない
- 量: 1 案件で年に数百〜千件 [INFERENCE]。画面は `orderBy('at','desc') limit 50`＋カーソル（全件購読しない）

### 2.11 `publishTargets/{pid}`（トップレベル。admin・担当が読む。書くのは admin の callable だけ）

| Field | 内容 |
|---|---|
| mode | `'dryrun'\|'verifying'\|'aws'`（文書が無い＝dryrun。verifying は dryrun 扱い） |
| aws | `{region, bucket, prefix, distributionId, roleArn}`。`prefix` は `^[a-z0-9][a-z0-9/-]{0,100}/$`（**空は不可**＝ST-04）、`roleArn` は `^arn:aws:iam::\d{12}:role/[\w+=,.@/-]{1,128}$`。**`audience` は持たない**（[DECISION] F-10 修正・ST-02。毎回 pid から組み立てる。§6.6） |
| baseUrl | `https://…`（公開 URL の組み立て・診断の対象） |
| layout | `{storagePath, version, hash, updatedAt, updatedBy}`（公開ページを包む HTML の型。開発者が用意。§6.4）。`storagePath = cms/{pid}/layout/{hash}.html` |
| excludedPaths | 開発者が登録したスラッグの除外（予約語に足す。ST-04） |
| paths | `{page: '/{slug}/', news: '/news/{slug}/', newsIndex: '/news/index.json', assets: '/_cms/assets/'}`（既定値。CMS が書いてよいパスの範囲＝§6.5。IAM の Resource と一致させる） |
| updatedAt / updatedBy | サーバー |

- **秘密情報を持たない**（ロール ARN・バケット名は秘密ではない。資格情報は保存しない＝F-10）
- `mode:'aws'` への切り替えは**疎通確認（pid から組み立てた audience で AssumeRole の成功）**を通ったときだけ（`verifying` を経由。§3.1 `setPublishTarget`）。`mode` は `'dryrun'\|'verifying'\|'aws'`、`verifying` の間は dryrun として扱う
- **レイアウトの型の登録**（[DECISION] R-4・ST-12）: admin だけの callable（`setPublishTarget` の `layoutHtml` 引数）で本文を受け取る（≦ 200KB・UTF-8・`text/html`）→ ST-03 の検査（§6.4）→ Admin SDK で `cms/{pid}/layout/{hash}.html` へ置き、`layout.hash`・更新者を記録。**Storage へのクライアントの書き込み経路は作らない**（`layoutUploadId` は廃止）

### 2.12 `projects/{pid}/publishJobs/{pageId}-p{publishSeq}`（outbox。admin・担当が読む）

`{kind: 'publish'|'unpublish'|'newsIndex'|'verify', pageId, publishSeq, state: 'queued'|'running'|'delivered'|'dryrun'|'failed'|'superseded', attempts, nextAttemptAt, leaseUntil?, lastError?{code}, mode, keys[]（書いた・消したキー）, invalidationId?, createdAt, doneAt?}`。
- `attempts` の上限 8 [TARGET]（バックオフ 1・2・4・8・15・15・15・15 分＝見回りの間隔で丸める）。上限で `failed`（画面に出し、`retryPublish` で人が再開。**無限再試行しない**）
- `kind:'verify'` の job は ID `verify-{publishTargets の更新時刻 ms}`（pageId なし。§3.1 `setPublishTarget`）
- 完了した job は日次の突合で 90 日後に削除（§9。TTL ポリシーを足さない）。**公開の証跡は job ではなく `cmsEvents`**（§2.10）なので job を消しても証跡は残る
- 1 job の Invalidation は ≦ 5 パス・`/*` を出さない（「全件再配信」のときだけ `/*` 1 本）（[DECISION] ST-23）

### 2.13 改善: `projects/{pid}/diagnoses/d{cycle}-{seq}`（診断の結果。Retain）

| Field | 内容 |
|---|---|
| cycle / seq | 回（起点＋4n か月の n）・その回の何回目か（1〜3。上限 NC-4） |
| at / byUid / byName | 実行者（人。自動実行なし＝NC-6） |
| targetUrls[] | 取得したページ（≦ 10 [TARGET]） |
| checks | 基本チェックの結果（`functions/src/ai/site/checks.ts` の出力の allowlist） |
| ai? | `{score（参考値）, categories[{name, score}], findings[{id, title, detail, priority}], model, promptVersion}`。AI 無効時は無い（§7.3） |
| costMicroUsd | AI の費用（社内だけ。お客様に出さない＝ Rules ではなくクライアントの表示で隠すのでは足りないので、**お客様向けの読み取りは別文書**にする↓） |
| shared / sharedAt / sharedBy | お客様に掲載したか（§7.4） |

- お客様が読むのは **`projects/{pid}/reports/{diagnosisId}`**（`shared` のときに作る写し。費用・モデル・実行者 uid を含めない allowlist）。Rules は reports を canRead、diagnoses を admin・担当だけ（フィールド単位の秘匿は Rules でできないため文書を分ける）。**この分け方が正**（[DECISION] R-1。DIAG は U-AI が合わせる）
- 置き場（R-1・R-2）: callable／worker は `functions/src/diagnosis/`、AI の純粋部は `functions/src/ai/diagnosis*.ts`、項目表は `functions/src/ai/diagnosisCatalog.ts`（**functions 側だけ**）。`diagnoses`・`reports` には項目表の版とラベルを写して保存し、画面はそれから描く
- `aiDrafts/diagnosis`: job・quota（`{cycle, cycleCount}`）・usage・lastError・generated（生の応答の要約）・generatedAt（既存の削除ジョブの対象 `AI_DRAFT_PURGE_TARGETS` に `'diagnosis'` を足す）

### 2.14 `aiDiagnosisUsage/{yyyymm}`（全体の月の上限 50 回。サーバー専用）

`{count, costMicroUsd}`。`aiUsage`（共用。`quota.ts:9` 項目を足さない）とは別の文書。診断は `QuotaScope` に `'diagnosis'` を足し、**全体の月の共用枠（`aiUsage.count`）と $20 の上限にも数える**（予約は両方を同じ TX で）。

---

## 3. 書き込み経路

### 3.1 callable と関数（すべて `asia-northeast1`・`callableOpts`・`resolveCaller`・案件と accounts は TX の中で読み直す）

| 関数 | 単位 | 入力（strictInput） | TX で読む → 書く | 主な拒否（`failed-precondition` は `details.reason`） |
|---|---|---|---|---|
| `transitionBuild` | U-A | `{projectId, action: declare\|updateUrl\|submit\|withdraw\|approve\|proxyApprove\|reopen, revision?, stagingUrl?, note?}` | accounts・案件・`approvals/build-…` → 案件 `build`・承認記録 | 担当外・お客様（approve 以外）・archived・`design.status != approved`（`design-not-approved`）・状態・revision/URL 不一致（`aborted: conflict`。お客様が見た URL と今の URL が違えば承認しない）・URL 形式・note・**reopen は品質が依頼中・完了なら拒否**（`quality-started`） |
| `checkQuality` | U-A | `{projectId, checklistVersion, ops: [{itemId, checked: bool}] (1〜110)}` | accounts・案件・`quality/current` → `quality/current`・案件 `quality.done`（初回は status draft・版の固定） | マスター未登録（`checklist-missing`＝NC-3）・`build.status != approved`・完了済み（`completed`）・お客様で status ≠ requested（`not-requested`）・版の不一致・版に無い ID（AC-Q14）・archived。**側はサーバーが決める** |
| `transitionQuality` | U-A | `{projectId, action: submit\|withdraw\|complete\|proxyComplete, revision, editSeq?, checksHash?, note?}` | accounts・案件・`quality/current`・承認記録 → 案件 `quality`（＋complete は `operation.acceptedAt`・`reviewCount:0`・`diagnosis.count:0`）・承認記録 | complete 系: status ≠ requested・**全項目が両側済みでない（`incomplete {count}`）**・`editSeq`/`checksHash` ≠ 今（`aborted: conflict`＝押す直前に外された。AC-Q09）・お客様本人でない（complete）・admin でない（proxyComplete） |
| `saveCmsPage` | U-B | `{projectId, pageId, requestId, baseEditSeq, type?（作成時）, title, slug, doc, seoTitle, seoDescription, coverAssetId?, newsCategory?}` | accounts・案件・メタ・下書き・`cmsSlugs`（変更時）・参照する `cmsAssets` → メタ・下書き・版・`cmsSlugs`・（必要なら）最古の版の削除 | 段階が運用・改善でない（`not-operation`。REQ OQ-03 既定）・スキーマ違反・スラッグ重複・`baseEditSeq` ≠ 今（`aborted: conflict`。AC-O12）。**同じ requestId の再送**は成功＋WARN `cms.save.duplicate`。status が published なら draft に戻すが公開版は残す（AC-O10）。review 中の保存は draft に戻し `reviewCount-1`（REQ §4.3「取り下げ」） |
| `transitionCmsPage` | U-B | `{projectId, pageId, action, editSeq, draftHash?, scheduledAt?, comment?, note?}`。action: `requestReview`・`withdrawReview`・`approvePublish`・`reject`・`publish`・`schedule`・`cancelSchedule`・`unpublish`・`restore{versionSeq}`・`delete`、代理は `proxy*`（admin・note 必須） | メタ・下書き・公開版・案件・`cmsEvents` → メタ・本文・版・**`cmsEvents`（すべての action で 1 件）**・案件 `operation.reviewCount`・**`publishJobs`（公開・取り消し）**。TX 後に `deliverCmsPublishTask` へ enqueue（失敗は WARN のみ。F-6） | 権限表（REQ §4.2: 開発者は公開系を拒否＝AC-O03）・段階・状態（§5.3）・**`editSeq`/`draftHash` ≠ 今（承認は「見た版」だけ＝AC-O06）**・予約時刻（過去・5 分未満）・公開版あり／トップの delete（AC-O11）・**restore の `snap` が現行スキーマに通らない（`invalid-argument`。ST-13）**。**この関数は publisher SA で動かさず、AWS を呼ばない**（ST-05） |
| `finalizeCmsAsset` / `deleteCmsAsset` | U-B | §2.9 | — | §2.9 |
| `setPublishTarget` | U-B | `{projectId, mode, aws?, baseUrl, layoutHtml?, excludedPaths?}` | → `publishTargets/{pid}`・（layoutHtml があれば）Storage `cms/{pid}/layout/{hash}.html` | admin だけ・形式（空 prefix 拒否）・**レイアウトの検査（ST-03。§6.4）**・≦ 200KB・audience を入力に持たない（ST-02）。**この関数は publisher SA で動かさない**ので、`mode:'aws'` の指定は `mode:'verifying'` として保存し、job `kind:'verify'` を積んで `deliverCmsPublishTask` が AssumeRole を試し、成功で `aws`・失敗で `dryrun`＋`lastError: aws-assume-failed` に戻す [PROPOSAL: data-backend-architect。publisher SA を 3 本に保つための形。U-B 着手時に lead が確認] |
| `retryPublish` | U-B | `{projectId, jobId}` | job → job（`queued`・attempts 0）→ TX 後に enqueue | admin・担当・state ≠ failed |
| `deliverCmsPublishTask`（onTaskDispatched・**publisher SA**・maxAttempts 1・maxConcurrent 5） | U-B | `{projectId, jobId}` | §6.1（lease を TX で取り、archived・段階・mode を読み直して配信） | 既定の OIDC（公開しない） |
| `cmsTick`（onSchedule `*/15 * * * *` Asia/Tokyo・**publisher SA**） | U-B | — | §6.3 | — |
| `runCmsTickNow`（**publisher SA**） | U-B | `{projectId?, redeliverAll?}` | §6.3（案件を絞れる） | admin だけ。`redeliverAll` は 1 時間に 1 回（`system/cmsTick.lastRedeliverAllAt` を TX で。ST-18） |
| `setSiteLaunchDate` | U-C | `{projectId, ymd}` | 案件 → `operation.siteLaunchedAt` | admin・担当・運用以降・未来日 |
| `requestDiagnosis` | U-C | `{projectId, requestId(UUID v4)}` | 案件・accounts・`aiDrafts/diagnosis`・`aiUsage`・`aiDiagnosisUsage`・`publishTargets` → aiDrafts（job・quota）・両 usage | 段階・**上限（回 3／全体 月 50／共用 $20）**・実行中・URL 無し（`no-site-url`）。AI 無効時は基本チェックだけの診断（§7.3） |
| `diagnoseSiteTask`（onTaskDispatched） | U-C | `{projectId, requestId}` | 取得（IP ガード）→ 基本チェック → AI（mode が off なら呼ばない）→ 成功 TX: `diagnoses`・aiDrafts・usage・案件 `operation.diagnosis` | 取得失敗は AI を呼ばずに返金して失敗記録（AC-I06）。AI の失敗は返金しない（既存と同じ） |
| `shareDiagnosis` | U-C | `{projectId, diagnosisId}` | → `reports/{id}`（allowlist の写し）・`diagnoses.shared` | admin・担当 |
| `createFollowUpProject` | U-C | `{projectId, diagnosisId, findingIds[]}` | §7.5 | §7.5 |

- **2 回目の扱い（無音にしない）**: 同じ ID の承認記録・`cmsEvents` が同じ内容で既にある → 成功＋WARN `{build|quality}.transition.duplicate` / `cms.event.duplicate {projectId, id, action}`、内容が違う → `aborted: conflict`（DD と同じ）。enqueue の `ALREADY_EXISTS`（タスク名 = `{jobId}-a{attempts}`。世代つき）も WARN `cms.enqueue.duplicate`
- 外部 API（AWS・Anthropic・サイト取得）は**すべて TX の外**

### 3.2 Rules（読み取りだけ。書き込みは全員 false）

| パス | get | list | 参照する文書（重複を除く） |
|---|---|---|---|
| `quality/{sid}`（sid = current だけ） | admin・担当・お客様で `proj(pid).quality.status in ['requested','completed']` | admin・担当 | accounts・projects = **2** |
| `cmsPages/{id}`・`…/body/{b}`・`…/versions/{v}` | `canRead(pid)` | 同 | 2 |
| `cmsAssets/{id}` | `canRead(pid)` | 同 | 2 |
| `cmsEvents/{id}` | `canRead(pid)`（**create・update・delete は全員 false**。ST-01） | 同 | 2 |
| `cmsSlugs/{k}` | false | false | 0 |
| `publishJobs/{id}` | admin・担当 | 同 | 2 |
| `publishTargets/{pid}`（トップ） | admin・担当（`proj(pid)` を読む） | admin | 2 |
| `diagnoses/{id}` | admin・担当 | 同 | 2 |
| `reports/{id}` | `canRead(pid)` | 同 | 2 |
| `aiDrafts/diagnosis` | 既存の `aiDrafts/{did}` のまま（admin・担当） | — | 既存 |
| `aiDiagnosisUsage/{m}` | false | false | 0 |

**storage.rules（新規）**

| パス | read | write | Firestore 参照 |
|---|---|---|---|
| `cms-uploads/{pid}/{uid}/{uploadId}` | false | `request.auth.uid == uid`・`request.resource.size <= 5 * 1024 * 1024`・`contentType.matches('image/(jpeg\|png\|webp)')`・役割（下記）・**作成のみ（上書き・削除不可）** | accounts・projects = **2（上限 2 ちょうど）** |
| `cms/{pid}/assets/{assetId}/{file}` | 同じ役割の判定 | false（finalize＝Admin SDK だけ） | 2 |
| `cms-dryrun/{pid}/**`・`cms/{pid}/layout/**` | admin・担当 | false（Admin SDK だけ。レイアウトは R-4 の callable） | 2 |
| その他 | false | false | 0 |

- **役割の判定**（[DECISION] ST-07・R-5）: `a = firestore.get(accounts/uid).data` に対し `a.status == 'active' && a.email == request.auth.token.email && request.auth.token.email_verified == true` を必須にし、その上で admin／担当（`firestore.get(projects/pid).memberUids`）／お客様（`a.projectId == pid`）。Firestore の `roleOf`・callable の `authz.ts` と同じ条件
- お客様は accounts だけで決まる（projects を読まない）。**3 つ目の参照を足す変更は禁止**（上限超過＝全拒否）。U-0R で現行の上限値を公式で再確認する（UK-2。上限が 1 なら upload の役割判定を `finalizeCmsAsset` に移す＝PR §4 G-3）
- **クライアントは `getDownloadURL` を使わない**（ダウンロードトークンは Rules を通らない恒久 URL）。表示は `getBlob`／`getBytes`、公開済みなら S3 の URL（ST-07・R-5）
- dry-run の HTML は `contentType: text/plain`（または `Content-Disposition: attachment`）で置く（ST-22）。置き場は prefix 1 本でライフサイクル規則を書ける `cms-dryrun/{pid}/`（§11）

### 3.3 Rules の量の計測（get/getAfter と式数）

| 経路 | 見込み | 計測方法 | 合格線 |
|---|---|---|---|
| 新しい書き込み経路（Firestore） | **0**（Rules を通らない） | 「クライアントからの書き込みが全拒否」のテストで記録 | — |
| 新しい読み取り（上表） | 参照 2 文書（上限 10）・式 約 30〜60 [INFERENCE] | 既存 TEST-09 の pad 方式（`adminRights.test.mjs`）を読み取りにも当てる＝`exists()` の pad を足して拒否されるまでの個数 k | 参照の余り ≧ 6・式の余裕 ≧ 20% |
| 既存の projects の update（`validProject` に 3 キー追加） | 式 +6〜9（`hasOnly` の要素＋`is map` 3 つ） | **段 0 の前後で TEST-09 PATHS の k を比べる**（基準: サイトマップ 6/12/5/11/7/13/6/13・スケジュール internal k=4＝DD 計測 2026-11-29） | k が減らない（減ったら U-0 で止めて lead へ） |
| 代理承認（要件定義書）の get/getAfter 回数 | 推定 約 9／20（`TODO.md:30`） | **U-0 で同時に計測**（「次に Rules を変えるとき」に当たる）。pad の distinct 文書の `exists()` を足して拒否点を探す | 余り ≧ 4 |
| storage.rules | Firestore 参照 2／上限 2 | Storage エミュレータで役割 × 文書ありなしの表 | 3 つ目を足さない |

### 3.4 Rules から callable へ移した検査（認可を弱めない対応表。各行に名前つきテスト）

| 検査 | 置き場（TX 内） | テスト名（例 `tests/functions/stg58-*.test.mjs`） |
|---|---|---|
| 担当（admin・アサインされた開発者だけ） | 全 callable の dev 系 action（`assertCanEdit`） | `authz matrix build/quality/cms/diagnosis` |
| お客様本人（role client・`accounts.projectId == pid`） | build approve・quality の client 側チェックと complete・CMS の公開系 | `other project client denied` |
| 代理は admin だけ・`proxy:true`・`actorRole:'admin'`・note 1〜200（`reNoteControl` の範囲を拒否） | 全 `proxy*` | `proxy by developer/client denied`・`proxy fields forced by server` |
| 側（afro/client）・確認者 uid・名前 | `checkQuality`（入力に side・uid・name を持たない＝strictInput で拒否） | `AC-Q08 forged side/uid/name rejected` |
| 開発者は CMS の公開・予約・取り消し不可 | `transitionCmsPage` | `AC-O03 developer publish denied` |
| 段階のゲート（運用・改善でない CMS 公開系・診断／制作未承認の品質） | 各 callable（要約から段階を導く共用関数 `stageOf()`＝`toProject` と同じ） | `AC-X03 impossible combinations` |
| archived（事前事後） | 全 callable | `archived blocks all stg58 writes (AC-Q16)` |
| 見た版でだけ承認（hash・editSeq・URL・revision） | build approve・quality complete・CMS approvePublish | `stale hash/editSeq/url → conflict` |
| 二重（同じ ID）= 1 件＋WARN | 承認記録・`cmsEvents`・job の `create()` | `duplicate → one record + WARN` |
| 記録は追記のみ（set/update/delete の経路が無い） | コード全体（Grep テスト）・Rules | `ST-15 no rewrite path for approvals/cmsEvents`・`T-17 events survive 51 saves + publish→unpublish→delete` |
| 予約・配信の実行時の再確認（archived・段階・mode） | `cmsTick` ①②・`deliverCmsPublishTask` | `T-06 archived after schedule → not published, scheduledCancelled` |
| 公開先の書き込み範囲（予約語・正規化・audience は pid から） | slug 検査・キー組み立て・`awsAuth` | `T-09 slug traversal/reserved`・`T-10 audience from pid` |

---

## 4. 段階の導出（`toProject` に足す表。保存しない）

判定は**上から**（段階は下がらない＝REQ §2.1。`quality.status == 'completed'` を最初に見る）。

| 条件 | stage | progress | next | pending |
|---|---|---|---|---|
| `operation.diagnosis.count ≧ 1` | improvement | 100 | 改善の提案を確認する | `operation.reviewCount` |
| `quality.status == 'completed'` | operation | 88 | ページ・お知らせを更新する | `operation.reviewCount` |
| `quality.status == 'requested'` かつ `done == total` | quality | 94 | お客様の品質チェックの完了（納品検収）を待つ | 1 |
| `quality.status == 'requested'` | quality | 64＋round(30×done/total) | 品質チェック（N問）を進める | 0 |
| `build.status == 'approved'`（quality 無し／draft） | quality | 64＋α（draft で done>0 なら α） | 品質チェックを依頼する | 0 |
| `build.status == 'requested'` | build | 60 | お客様の制作完了の承認を待つ | 1 |
| `build.status == 'declared'` | build | 60 | 制作の完了の承認を依頼する | 0 |
| `design.status == 'approved'`（build 無し） | build | 52 | 全ページを構築する | 0 |
| （それ以外） | 既存の DESIGN_STAGE 以前 | — | — | — |

- `build`・`quality`・`operation` を持たない既存の案件は今と同じ（AC-Q17。Migration なし）
- 「N問」は `total`（マスター未登録の案件は `quality` 自体が無いので出ない）
- 段階 6（release）は live では出さない（帯の ⑥ は「省略」として通過済み＝画面の表示。REQ NC-8）
- **同じ関数を functions にも写す**（`stageOf()`。callable の段階ゲートと画面の表示が食い違わない）

---

## 5. 遷移と TX 境界

### 5.1 制作の完了（`transitionBuild`）

| 遷移 | 誰 | 書く文書（1 TX） | Write |
|---|---|---|---|
| none → declared（declare） | admin・担当 | 案件 | 1 |
| declared → declared（updateUrl） | admin・担当 | 案件 | 1 |
| declared → requested（submit） | admin・担当 | 案件・承認 submit | 2 |
| requested → declared（withdraw） | admin・担当 | 案件・承認 withdraw | 2 |
| requested → approved（approve／proxyApprove） | お客様／admin | 案件・承認 approve | 2 |
| approved → approved（updateUrl） | admin・担当 | 案件（`urlSeq+1`）・承認 `build-u{seq}` | 2 |
| approved → declared（reopen） | admin・担当（品質が依頼前のときだけ） | 案件・承認 reopen | 2 |

### 5.2 品質チェック（`checkQuality`・`transitionQuality`）

| 遷移 | 書く文書（1 TX） | 途中失敗・競合 |
|---|---|---|
| 付け外し（1 件・一括 ≦ 110） | `quality/current`（items・editSeq+1）・案件 `quality.done`（＋初回は status draft・版） | 同じ文書への書き込みは TX で直列化。別の項目は巻き込まない（項目・側ごとの値。REQ §3.4）。0 件の一括は書かずに `{changed:0}`（REQ §3.4） |
| draft → requested（submit）／ requested → draft（withdraw） | 案件・承認記録 | お客様のチェックは消さない（AC-Q13） |
| requested → completed（complete／proxyComplete） | 案件（quality 完了・**operation 初期化＝運用へ**）・承認 approve（`checksHash`） | **TX の中で items を読み直して全項目両側済みを確認**し、入力の `editSeq`・`checksHash` と一致しなければ拒否（押す直前に 1 件外された＝AC-Q09）。2 タブ同時は承認記録の `create()` と status の取り合いで 1 件だけ（AC-Q10） |

- 付け外しの書き込み頻度: 同じ文書へ持続 1 回/秒の目安（Firestore）。一括で 1 回にまとめる・画面は送信中に次を待つ。2 人が同時に操作しても毎秒数回で TX の再試行の範囲 [INFERENCE]

### 5.3 CMS ページ（`saveCmsPage`・`transitionCmsPage`）

| 現在 → 次 | action | 誰（REQ §4.2） | 書く文書（1 TX） | Write（目安） |
|---|---|---|---|---|
| （無し）→ draft | save（作成） | 全員 | メタ・下書き・版・slug | 4 |
| draft → draft | save | 全員 | メタ・下書き・版（＋最古の版の削除） | 3〜4 |
| draft → review | requestReview | admin・担当 | メタ・版・cmsEvents submit・案件 reviewCount+1 | 4 |
| review → draft | withdrawReview／save | admin・担当 | メタ・版・cmsEvents withdraw・案件 −1 | 4 |
| review → published | approvePublish（`proxy` は admin） | お客様／admin | メタ・公開版・版・cmsEvents approve・案件 −1・**job** | 6 |
| review → draft | reject（comment 任意 ≦ 200） | お客様／admin 代理 | メタ・版・cmsEvents reject・案件 −1 | 4 |
| draft／review → published | publish | お客様（admin は proxy） | メタ・公開版・版・cmsEvents publish・（review なら −1）・job | 5〜6 |
| draft → scheduled | schedule | 同上 | メタ・版・cmsEvents schedule（公開版はまだ写さない） | 3 |
| scheduled → published | **時刻の到来（`cmsTick`・遅延実行 F-8）** | システム | メタ・公開版・版（by「予約」）・cmsEvents scheduledPublish・job | 5 |
| scheduled → draft | cancelSchedule | お客様（admin proxy） | メタ・版・cmsEvents cancelSchedule | 3 |
| scheduled → draft（到来時に条件を満たさない） | システム（ST-06） | システム | メタ・版・cmsEvents scheduledCancelled{reason} | 3 |
| published → draft（公開版あり） | save | 全員 | 下書きの保存と同じ（公開版は残す） | 3 |
| published／公開版あり → draft（公開版なし） | unpublish | お客様（admin proxy） | メタ（hasPublished false）・公開版の削除・版・cmsEvents unpublish・job（unpublish） | 5 |
| （任意）→ draft | restore{versionSeq} | 全員 | メタ・下書き（現行スキーマで再検査＝ST-13）・版・cmsEvents restore | 4 |
| draft（公開版なし・トップでない）→ 削除 | delete | 全員 | メタ・本文 2・版（≦ 50）・slug の削除・cmsEvents delete（**記録は消さない**） | ≦ 55（500 の内） |

- **予約が到来したときに draft に戻っていた**＝status ≠ scheduled なので公開しない（REQ §4.4）。予約の公開の TX は `status == 'scheduled' && scheduledAt <= now` を TX 内で再確認
- **到来時の再確認**（[DECISION] F-8 修正・ST-06）: 同じ TX で案件の `archived`・段階（運用／改善）を読み直し、満たさなければ公開せず `scheduledCancelled{reason: archived|stage}` を残して draft へ。予約した人のアカウントが無効でも公開する（予約＝お客様の意思表示。`scheduledByUid` を残す。PR §7 SAFE ASSUMPTION）
- 遅延実行（F-8 ②）は**ユーザー操作の TX に入れない**: `saveCmsPage`・`transitionCmsPage` の TX 成功後に、その案件の期限切れ予約を `limit 10` で 1 件ずつ別 TX で処理（失敗してもユーザーの操作は成功のまま・WARN）
- 遅れて公開したときは `publishedAt` = 実際の時刻、版に `scheduledAt` を残す（REQ OQ-06 の既定）
- 承認待ち（review）のページを予約公開へ: お客様は review からも schedule できる（demo と同じ扱いを U-B で確認 [UNKNOWN]）

---

## 6. AWS への公開（Port / Adapter・outbox・認証）

### 6.1 流れ

[DECISION] F-6 修正（lead-architect・PR §2。キューはユーザー承認 2026-12-09）

```
callable の TX（公開版・メタ・cmsEvents・job=queued を 1 回で書く）※ callable は既定 SA・AWS を呼ばない
  └ TX 成功後: Cloud Tasks（キュー cms-publish）へ deliverCmsPublishTask {projectId, jobId} を enqueue
       enqueue 失敗 → WARN cms.enqueue.failed のみ（job は queued のまま。cmsTick が拾う）
deliverCmsPublishTask（publisher SA・maxAttempts 1・maxConcurrent 5）
  └ TX: lease 60 秒を取る＋ archived・段階・publishTargets.mode を読み直す（ST-06）
       満たさない → job superseded（reason）
       配信 成功 → job delivered/dryrun・メタ deliveryState
       配信 失敗 → job queued・attempts+1・nextAttemptAt（バックオフ）・lastError.code
cmsTick（15 分・publisher SA）: ① 期限の来た予約を公開（→ job）② queued で nextAttemptAt ≦ now の job を deliver ③ lease 切れの running を queued へ
```

- **outbox が正**: TX 成功後にだけ enqueue するので「TX 失敗でも worker が走る」は起きず、enqueue 失敗は `cmsTick` の ② が救済する（DATA_DESIGN §12 の型）。Cloud Tasks の再試行は使わない（maxAttempts 1。再試行は job の `attempts` が持つ＝無限再試行しない）
- タスク名 = `{jobId}-a{attempts}`（世代を含める。再試行の enqueue が `ALREADY_EXISTS` で止まらない）。`ALREADY_EXISTS` は WARN
- deliver は **job の内容ではなく、その時点のページの公開版**を描く（何度走っても同じ結果に収束）。描く前に公開版を**現行スキーマで再検査**（ST-13）。`publishSeq < メタ.publishSeq` の job は `superseded`（WARN `cms.publish.superseded`）
- publisher SA で動くのは **`deliverCmsPublishTask`・`cmsTick`・`runCmsTickNow` の 3 本だけ**（ST-05）

### 6.2 Port と Adapter（`functions/src/cms/publish/`）

| | `SitePublisher` のメソッド | DryRunPublisher（既定） | AwsPublisher |
|---|---|---|---|
| put | `put(key, bytes, contentType, cacheControl, meta)` | key・sha256・バイト数を job.keys へ。HTML は Storage `cms-dryrun/{pid}/{jobId}/{key}` にも置く（`text/plain` で。ST-22。admin・担当が確認できる） | S3 `PutObject`（`x-amz-meta-cms-publish-seq`・`Content-Type` を明示＝`text/html; charset=utf-8`／`application/json`。ST-11） |
| remove | `remove(key)` | 記録だけ | S3 `DeleteObject` |
| invalidate | `invalidate(paths[], callerRef)` | 記録だけ | CloudFront `CreateInvalidation`（`CallerReference = jobId`＝同じ参照の 2 回目は既存を返す） |

- 選び方: `publishTargets/{pid}.mode == 'aws'` **かつ** 環境変数 `CMS_PUBLISH_MODE == 'aws'`（環境ごとの総スイッチ。エミュレータ・ステージングは常に dryrun）。どちらかが欠ければ dryrun。**画面には「公開先（AWS）未設定のため、反映は記録のみです」と出す**
- 古い内容で新しい内容を上書きしない: put の前に `HeadObject` で `cms-publish-seq` を見て、既存の方が新しければ書かない（WARN `cms.deliver.skip-older`）。ListBucket 権限が無いと存在しないキーは 403 を返す [INFERENCE: S3 の仕様] → 403 は「無い」として扱う
- 依存: [DECISION] lead-architect 承認（PR §6・ユーザー OK 2026-12-09）— **AWS SDK v3 の `@aws-sdk/client-s3`・`@aws-sdk/client-cloudfront`・`@aws-sdk/client-sts` の 3 つだけ**（`functions/` のみ）。条件: 版を完全一致で固定し lock をコミット・**AwsPublisher の中で `await import()`**（`functions/src/index.ts` から静的に辿れないことをテストで固定）・`npm audit` high 以上 0・ADR と DEPENDENCY_REVIEW 10 項目（U-P）・長期アクセスキー／IAM ユーザーを作らない。実 AWS へは繋がない（mock テストのみ。本番の総スイッチは dryrun）

### 6.3 `cmsTick` の中身と Scheduler の失敗への備え

| 段 | 処理 | 上限 |
|---|---|---|
| ① 予約 | collectionGroup `cmsPages where status == 'scheduled' && scheduledAt <= now orderBy scheduledAt limit 100` → 1 件ずつ TX（§5.3。archived・段階を読み直す＝ST-06） | 100 件/回（残りは次回。冪等キーは `publishSeq`） |
| ② 配信 | collectionGroup `publishJobs where state == 'queued' && nextAttemptAt <= now limit 50` → lease を取って deliver（並列 5。deliver の TX で archived・段階・mode を読み直す＝ST-06） | 50 件/回 |
| ③ lease 切れ | `state == 'running' && leaseUntil < now` → queued | — |
| ④ 日次（03:00 JST 以降の最初の回だけ。`system/cmsTick.lastDailyDay` を TX で更新して 1 日 1 回） | §9 の突合・期限超過の数・完了 job の削除 | — |

- 関数の設定: `serviceAccount` は**完全形のメール**（11-30 の 400 の再発防止。`ai/index.ts:48-50`）・timeout 300s・maxInstances 1・Scheduler の再試行 0（15 分後が本当の再試行）
- 観測（ログ。中身・名前を出さない）: `cms.tick {status, scheduledDue, published, delivered, failed, overdueScheduled30m, ms}`。**`overdueScheduled30m > 0` を WARN**、`cms.tick` のログが 60 分無いことをログベースの指標でアラート（platform-engineer）
- 止まったとき（F-8）: `runCmsTickNow`（admin・「全件再配信」は 1 時間に 1 回＝ST-18）・案件の CMS 書き込みの **TX 成功後に**その案件の ① を `limit 10` で実行（§5.3。この遅延実行は publisher SA でない callable の中なので**公開の TX と job の作成・enqueue だけ**を行い、AWS は呼ばない。その案件の `where` は単一案件のコレクションなので collectionGroup の Index と別に `cmsPages (status, scheduledAt)` の複合を使う）
- Cloud Run の invoker（[DECISION] ST-18）: Release GO で `gcloud run services get-iam-policy` に `allUsers`・`allAuthenticatedUsers` が無いことを確認（`cmsTick`・`deliverCmsPublishTask`・`diagnoseSiteTask`）
- 出す順: **functions（cmsTick・deliverCmsPublishTask を含む）を出した直後に `gcloud scheduler jobs list` で 2 件**（`firebase-schedule-cmsTick-asia-northeast1` が ENABLED）と **Tasks のキュー（`deliverCmsPublishTask` 用）1 件**→ `jobs run` → 30 秒以上待ってログ `cms.tick status:'done'`（RUNBOOK T-P10 と同じ確かめ方）。ジョブ・キューが無いまま Hosting を出さない

### 6.4 何を描いて出すか（キーの配置は [PROPOSAL]。NC-A3 で確定。エスケープ・検査は [DECISION] ST-03・ST-04・ST-11）

| 出すもの | キー（`prefix` の後） | Cache-Control | 無効化 |
|---|---|---|---|
| ページ | `{slug}/index.html` | `public, max-age=60, s-maxage=86400` | `/{slug}/*` |
| お知らせ | `news/{slug}/index.html` | 同上 | `/news/{slug}/*` |
| お知らせの一覧（JSON） | `news/index.json`（公開中のお知らせのメタ。新しい順 ≦ 500） | `public, max-age=60, s-maxage=86400` | `/news/index.json` |
| 画像 | `_cms/assets/{contentHash}-{w}.webp` | `public, max-age=31536000, immutable` | 不要（キーが内容で変わる） |

- ページの HTML = 開発者が用意する**レイアウトの型**（`publishTargets.layout`。登録経路は R-4・§2.11）。型が無い案件は最小の HTML（`<main>` だけ）で出す
- **置き換え**（ST-03）: `{{title}}`・`{{description}}`・`{{content}}`（と JSON-LD 用の `{{jsonLd}}`）を **1 回の走査**で置き換える（正規表現の置換関数で 1 回。置き換え後の文字列を再走査しない＝本文中の `{{description}}` は二重に置き換わらない）
- **型の登録時の検査**（ST-03）: プレースホルダが**要素の中身か二重引用符の属性値の中だけ**にあること。`<script>`・`<style>`・コメント・引用符なしの属性の中にあれば拒否。`{{jsonLd}}` だけは `<script type="application/ld+json">` の中に置ける（値はサーバーが `JSON.stringify` し `<` を `<` にしたもの）
- **値の扱い**: title・description は文字の検査（制御文字・向き制御を拒否）＋属性エスケープ（`"` `'` `<` `>` `&`）。content は `renderCmsHtml` の出力だけ
- **キー**（ST-04）: 正規化済みのスラッグから組み立て、予約語・`excludedPaths` を拒否（§2.6）。`paths` の範囲外のキーは作らない
- **`news/index.json`**（ST-11）: 項目は title・date・category・url（url はサーバーが組み立て）だけ。「`textContent` で表示すること」を NC-A3 の取り決め・開発者向け手順に書く。CloudFront の応答ヘッダポリシー（`X-Content-Type-Options: nosniff`・HSTS・`Referrer-Policy`・可能なら CSP）は platform-engineer（2-aws）
- 1 回の公開の無効化は 2〜3 パス（≦ 5。ST-23）→ 月 50 回公開でも 150 パス（無料の 1,000 パス/アカウントの内）

### 6.5 公開先の衝突（開発者のデプロイとの関係）

- 静的サイト本体は開発者が同じバケットへデプロイする前提 [ASSUMPTION]。**開発者の `aws s3 sync --delete` が CMS の出したオブジェクトを消す**ので、CMS が書くパス（§2.11 `paths`）は開発者のデプロイから除外する（`--exclude 'news/*' --exclude '_cms/*'` 等）。ページ（`/{slug}/`）が開発者のページと同じパスになる場合は CMS 側を正とするか、CMS ページは `/p/{slug}/` に限るかを NC-A3 で決める
- 消された場合の復旧: `runCmsTickNow` の「全件再配信」オプション（公開版から全オブジェクトを描き直す。冪等）

### 6.6 認証（[DECISION] F-10 修正・ST-02・ST-04・ST-05・ST-24。platform-engineer が実体を作る）

| 側 | 設定 |
|---|---|
| GCP | 専用 SA `afro-cms-publisher@afro-cms-4a6ff.iam.gserviceaccount.com`。**この SA で動くのは `deliverCmsPublishTask`・`cmsTick`・`runCmsTickNow` の 3 本だけ**（ユーザー入力を扱う `transitionCmsPage`・`setPublishTarget`・`retryPublish` は既定の SA。F-6 修正・ST-05）。Firestore 読み書き（`roles/datastore.user`）・Storage の `cms/`・`cms-dryrun/` 読み書きだけ。**Secret Manager は与えない**。`roles/iam.serviceAccountUser`・`serviceAccountTokenCreator` は publisher SA に対して**デプロイ担当の 1 主体だけ**（プロジェクト単位で付けない）。棚卸しの出力（`gcloud iam service-accounts get-iam-policy afro-cms-publisher@…`）を Release GO の証跡にする（ST C-8） |
| トークン | メタデータサーバの `…/service-accounts/default/identity?audience={audience}&format=full` で ID トークンを取得（依存なし）。**audience は保存値を使わず、毎回サーバーが `afro-cms-4a6ff/publish/{pid}` を pid から組み立てる**（ST-02。お客様アカウント単位に寄せる場合＝TH-5 も、audience はお客様 ID からサーバーが決める） |
| AWS 信頼ポリシー | IAM ロール（案件ごと、またはお客様のアカウントごと）。`Principal: {Federated: "accounts.google.com"}`・`Action: sts:AssumeRoleWithWebIdentity`・条件は**すべて `StringEquals`**: `accounts.google.com:aud` = SA の数値 ID（azp）・`accounts.google.com:oaud` = その案件の audience（完全一致）・`accounts.google.com:sub` = SA の数値 ID（ST-24） |
| 権限ポリシー | `s3:PutObject`・`s3:DeleteObject`・`s3:GetObject`（Head 用）を **CMS が書くパスだけ**（`arn:aws:s3:::{bucket}/{prefix}news/*`・`{prefix}_cms/*`・CMS ページ用のパス。NC-A3 の結論で確定）。**空の prefix でバケット全体を与えない**。`cloudfront:CreateInvalidation` を対象ディストリビューションだけ。ListBucket・バケット設定・**`s3:PutObjectAcl`** は与えない。バケットは Object Ownership = BucketOwnerEnforced（ACL 無効）・パブリックアクセスブロック全オン（ST-04） |
| セッション | `DurationSeconds 900`・`RoleSessionName cms-{pid の先頭 20}-{jobId の先頭 20}`（≦ 64 字）。インスタンス内で有効期限の 60 秒前まで再利用 |

- 条件キーの対応は AWS 公式ブログで確認（§0）。**信頼ポリシーの `sub`・`aud` を省くと、どの Google の SA からでも引き受けられる**ので必須
- 本番前の確認（platform-engineer・2-aws の前。ST C-8・T-10・T-11）: 別の SA のトークン・**別案件の audience** で AssumeRole が拒否されること、IAM の範囲外（本体のページ・他 prefix・ACL 変更）が AccessDenied になることを 1 回ずつ

---

## 7. 改善（診断）

### 7.1 期限一覧（保存しない）

- 起点 `base` = `operation.siteLaunchedAt ?? operation.acceptedAt` の JST 暦日。第 n 回の期日 = `addMonthsClamp(base, 4n)`（存在しない日は月末。REQ §5.3）
- 今の回 `due = max{n ≥ 1 | 期日(n) ≤ 今日}`。**期限一覧** = 運用・改善の案件で `operation.diagnosis.lastCycle < due` のもの（期日からの経過日数つき）。共用の純関数 `diagnosisDueOf()`（画面・日次の観測で同じ）
- 観測: 日次（§6.3 ④）に「期日から 30 日 [TARGET] を過ぎて未実施の案件数」をログ（AC-I03 の「処理されないまま時期を過ぎた件数」）

### 7.2 実行（`requestDiagnosis` → `diagnoseSiteTask`）

- 回の割り当て: `due ≥ 1` なら `cycle = due`、まだ第 1 回の期日前なら `cycle = 0`（運用開始直後の初回診断を許す。[DECISION] PR §7 NC-D3 の推奨既定＝SAFE ASSUMPTION）。`seq` = その回の何回目（1〜3＝**案件あたり 4 か月に 3 回**）。ID `d{cycle}-{seq}`（世代を鍵に含める）
- 予約（TX）: `aiDrafts/diagnosis.job`（running なら `job-running`＝同時押し・AC-I11）・`quota.cycleCount < 3`・`aiDiagnosisUsage.count < 50`・共用 `aiUsage`（scope 'diagnosis'）→ TX 後に Cloud Tasks へ（タスク名 = requestId。押すたびに新しい UUID）。enqueue 失敗は返金して `unavailable`（`sitemapRequest.ts:184-197` の型）
- worker: 対象 URL = `publishTargets.baseUrl` か `projects.siteUrl` のトップ＋同じオリジンのリンク ≦ 9（IP ガード `ipGuard.ts`・タイムアウト・robots の扱いは既存 `fetch.ts` に従う）→ 基本チェック（`checks.ts`）→ **送るのは公開テキスト（`extract.ts`）と基本チェックの結果だけ**（ヒアリング・アカウント・下書き・画像は送らない＝NC-5a。送信内容のテストで固定 AC-I05）→ 応答の検査（スキーマ・字数）→ 成功 TX
- 成功 TX: `diagnoses/d{c}-{s}`・aiDrafts（generated・usage・job idle）・usage（費用）・案件 `operation.diagnosis {count+1, lastCycle: max, lastAt, lastId}`（count 0→1 で improvement＝AC-I02）

### 7.3 AI の有効・無効（新しい関門 `AI_DIAGNOSIS_MODE`）

| mode | 動き | `scripts/deploy-firebase.mjs` の関門（checkDiagnosisGuard） |
|---|---|---|
| off（本番の既定） | AI を呼ばない。**基本チェックだけの診断**を保存（`ai` なし。画面は「AI の所見は準備中」）。これで改善の段階へ進めてよい（[DECISION] ユーザー 2026-12-09・NC-D1） | 通す |
| internal | admin・担当の実行で AI を呼ぶ（社内確認用） | **`AI-SCOPE: diagnosis` の行**（公開テキストでも国外の AI へ送るため internal から要求。デザインより厳しい）・`AI_DIAGNOSIS_RETENTION_DAYS`・削除の配線（`AI_DRAFT_PURGE_TARGETS` に `'diagnosis'`） |
| on | 同上（お客様への掲載を含む） | 同上 |

- 上限値: `AI_QUOTA_DIAGNOSIS = {perCycle: 3, globalPerMonth: 50}`（`limits.ts`）。費用の上限は共用の $20（Workspace）に加えて、診断だけの月 $8 [TARGET] を `aiDiagnosisUsage.costMicroUsd` で止める（他の AI を締め出さない）

### 7.4 お客様への掲載（メールなし＝NC-7）

- [DECISION] ユーザー 2026-12-09（NC-D2・OQ-D7）・ST-17: 結果はまず社内（インサイト）に出し、開発者・管理者が `shareDiagnosis`（「お客様に公開」ボタン）を押したときだけ**お客様のレポートに掲載**する。**ボタンを通らないとポータルに出ない**（自動掲載はしない）。所見・提案・引用は画面で React の文字ノードとして描き、Markdown・リンク化をしない
- 「お客様へ案内済み」は `reports/{id}.sharedAt` で示す（送信の記録＝メールは作らない。自動送信のスイッチは demo の位置に「メールは未対応」）

### 7.5 フォローアップの案件（AC-I10）

- `createFollowUpProject`: 新しい案件の作成は既存の Rules（`projCreateOk`・`siteKeys` の一意性 `firestore.rules:376`）を通る**クライアントのバッチ**か callable か → **[UNKNOWN] 同じサイト URL の案件は `siteKeys` の一意性で 2 件目を作れない可能性が高い**（INVESTIGATION REQUIRED＝impact-analyzer）。結論が出るまで U-C は「所見を選んで社内の下書き（`projects/{pid}/followUps/{id}`）を作る」までにし、新案件の作成は保留
- 元の案件との関係は新案件の `projects/{newPid}/origin/followUp`（`validProject` を変えない）

---

## 8. 画面の Read / Write 見積（Confidence: LOW・未計測）

| 画面・操作 | Read | Write |
|---|---|---|
| 品質チェック（開く） | `quality/current` 1（リスナー）＋案件（既存の購読） | — |
| 付け外し 1 回（callable） | accounts 2・案件・current = 4 | 2 |
| 納品検収（complete） | 約 5 | 3 |
| CMS 一覧（開く） | `cmsPages` のメタ N 件（100 ページなら 100。本文は読まない＝§2.6 で分けた理由） | — |
| エディタ（開く） | メタ 1・下書き 1・公開版 1・版 ≦ 50（履歴を開いたときだけ） | — |
| 保存 1 回（1 秒以上まとめる） | 約 5 | 3〜4 |
| 公開承認・公開 | 約 7 | 5〜6（`cmsEvents` を含む。＋ Tasks 1・AWS: PUT 2〜3・Invalidation 1） |
| `cmsTick` 1 回（対象 0 件） | クエリ 3 本（結果 0 件でも 1 Read ずつ）＝3 | 0 |
| 一覧・ダッシュボード | `projects` の購読だけ（要約に段階・件数がある） | — |

- 1 案件・1 か月（運用中）[INFERENCE]: 保存 200 回・公開 20 回・承認 10 回 → Read 約 2,500・Write 約 1,000。`cmsTick` は全体で 2,880 回/月 × 3 = 約 8,600 Read。50 案件でも Read 約 13 万/月・Write 約 5 万/月（無料枠 Read 5 万/日・Write 2 万/日の内）
- 品質チェック 1 案件（220 操作・一括を含めて約 150 回）: Read 約 1,000・Write 約 300（一度きり）

## 9. Integrity Invariant と検出（日次。`cmsTick` ④）

| Invariant | 検出 | 修復 |
|---|---|---|
| `quality.done` = current の両側済みの数 | 運用前の案件を再計算して不一致の件数 | 再計算して上書き（WARN） |
| `operation.reviewCount` = `cmsPages where status == 'review'` の件数（`count()`） | 運用中の案件ごと | 再計算して上書き（WARN `cms.reviewCount.drift`） |
| 予約が 30 分以上取り残されていない | `overdueScheduled30m` | ① で公開・アラート |
| job が failed のまま 24 時間以上 | 件数 | 画面の「反映に失敗」・人が `retryPublish` |
| S3 の HTML = 公開版から描いた HTML | **検出しない（v1）**。疑わしいときは全件再配信 | §6.5 |
| 診断の期限超過 | §7.1 | 人が実行 |

- 各案件の突合は `count()` 集計（1 回 = 1 Read／1,000 件）。運用中 50 案件で 1 日 約 100 Read [INFERENCE]

## 10. Index（`firestore.indexes.json`。**エミュレータは Index を強制しないので、本番で `limit(1)` を読んで確かめる**＝RUNBOOK T-P9 の型）

| 対象 | 形 | 使う所 |
|---|---|---|
| collectionGroup `cmsPages` | `status ASC, scheduledAt ASC` | `cmsTick` ① |
| collection `cmsPages` | `status ASC, scheduledAt ASC` | 遅延実行（F-8）※ collection 範囲の複合 |
| collectionGroup `publishJobs` | `state ASC, nextAttemptAt ASC` | ② |
| collectionGroup `publishJobs` | `state ASC, leaseUntil ASC` | ③ |
| collection `cmsPages` | `type ASC, status ASC`（ニュース一覧の JSON） | deliver（お知らせの一覧）— `hasPublished == true && type == 'news'` に変えるなら `type, hasPublished` |
| collection `reports` | 単一（`at desc`） | ポータル |
| collection `cmsEvents` | 単一（`at desc`。自動） | 記録の一覧（`limit 50`＋カーソル） |
| collection `cmsEvents` | `pageId ASC, at DESC` | ページごとの記録（エディタの履歴） |
| `cmsPages.assetIds`（array-contains） | 単一（自動） | 素材の削除 |
| collectionGroup `aiDrafts.generatedAt` | **既存を共用**（`'diagnosis'` を足すだけ） | 削除ジョブ |

## 11. Lifecycle（保持・削除）

| データ | 保持 | 駆動部 |
|---|---|---|
| 要約・`quality/current`・承認記録・**`cmsEvents`**・`diagnoses`・`reports` | 案件と同じ（Retain。**LEGAL＝REQ NC-12**。Rules で delete 全員 false。`cmsEvents` はページの削除・50 版の切り捨て・job の削除の対象にしない＝ST-01） | — |
| ページの版 | 50 版 | 保存の TX（駆動部＝保存そのもの） |
| 下書きの削除 | Hard（版も消す。REQ OQ-08 の既定。**`cmsEvents` は残す**） | `transitionCmsPage delete` |
| 完了した `publishJobs` | 90 日 [TARGET] | `cmsTick` ④（日次。1 回 500 件まで・残りは翌日。鍵は日付） |
| `cms-uploads/` の原本 | 1 日 | GCS ライフサイクル規則（登録件数 1 を Release GO で確認） |
| `cms-dryrun/{pid}/` | 30 日 [TARGET] | 同じくライフサイクル規則（prefix `cms-dryrun/` の 1 本） |
| 画像（`cms/{pid}/assets`） | 参照がある間は残す。参照ゼロでも自動では消さない（人が削除） | `deleteCmsAsset` |
| `aiDrafts/diagnosis.generated` | `AI_DIAGNOSIS_RETENTION_DAYS`（30 [TARGET]・LEGAL） | 既存の `purgeAiDraftOutputs` の対象に `'diagnosis'` |
| S3 の旧版 | バケットのバージョニング＋90 日で旧版を削除（AWS 側。AWS_HOSTING_COST §7.2） | AWS ライフサイクル |

**配線の完了条件**: Scheduler 2 件（`gcloud scheduler jobs list`）・Tasks のキュー（`deliverCmsPublishTask`）・`cmsTick`・`deliverCmsPublishTask` と barrel 4 本の export の file:line（R-6）・`AI_DRAFT_PURGE_TARGETS` に `'diagnosis'` の file:line・GCS ライフサイクル規則の件数・時刻を進めるテスト（予約の到来・job の 90 日・期限一覧の月末）を backend-engineer / qa から受け取るまで完了としない。

## 12. クライアントが決められる値（security-engineer・qa-engineer へ）

| 値 | 用途 | 安全・料金・権限・証跡に使うか | サーバー側の正 | 偽申告テスト |
|---|---|---|---|---|
| stagingUrl | お客様が見る対象 | **証跡**（承認した URL） | 形式の検査のみ・承認時は要約と一致 | T-A1 |
| side・確認者・名前（品質） | 誰が確認したか | **証跡（納品検収）** | **受け取らない**（役割と accounts から） | T-A2（AC-Q08） |
| checklistVersion・itemId | 対象の項目 | 証跡 | コードのマスター・固定済みの版 | T-A3（AC-Q14） |
| editSeq・checksHash（complete） | 見た状態 | 証跡 | TX で再計算 | T-A4（AC-Q09） |
| action（approve／proxy*） | 本人か代理か | **権限** | 役割から（proxy・actorRole・approvedVia はサーバー） | T-A5 |
| note・comment | 理由 | 証跡（お客様に見える） | 文字の検査のみ | T-A5 |
| doc（本文） | 公開する HTML | **外部公開（XSS）** | スキーマの許可リスト・保存／復元／公開の 3 回（現行スキーマ）＋表示も `renderCmsHtml` | T-B1（AC-O13・T-07） |
| slug | URL | 外部公開のパス（S3 のキー） | 形式・一意・予約語／除外パスの拒否・`paths` の範囲内 | T-B2（T-09: `..`・`/` 先頭・`%2e%2e`・`index.html`・`_cms`・`news`・大文字・全角） |
| scheduledAt | 予約 | 公開の時刻 | 現在＋5 分〜1 年 | T-B3 |
| draftHash・editSeq（承認） | 見た版 | **偽の承認の防止** | TX で再計算 | T-B4（AC-O06） |
| assetId | 画像 | 外部公開・他案件の画像の参照 | 同じ案件の `cmsAssets` に存在。**外部 `src` は受け取らない**（ST-09） | T-B5（T-16） |
| link の href | リンク | 外部公開（XSS・偽装） | `new URL()` で解析・正規化した値だけ出す（ST-10） | T-07 |
| アップロードの mime・大きさ | 画像 | 費用（Storage）・Exif | Storage Rules ＋ sharp の `metadata().format` で読み直し（宣言を信じない。ST-08） | T-B6（T-14・T-15） |
| publishTargets（bucket・roleArn・prefix・excludedPaths） | 公開先 | **外部への書き込み先** | admin だけ・形式（空 prefix 拒否）・疎通確認。**audience は受け取らない**（pid から組み立て。ST-02） | T-B7（T-10） |
| layoutHtml | 公開ページの型 | **外部公開（XSS）** | admin だけ・≦ 200KB・プレースホルダの位置検査（ST-03） | T-08 |
| requestId（診断） | 冪等 | **料金** | quota は TX 内のサーバー値 | T-C1 |
| findingIds（フォローアップ） | 引き継ぐ所見 | — | 診断に存在 | T-C2 |

## 13. Migration とリリースの段（Rules → Functions → Hosting の順。RUNBOOK §0.51.0）

| 段 | 中身 | Rollback |
|---|---|---|
| **0**（専用コミット） | Rules: `validProject` に `build`・`quality`・`operation`、`projCreateOk` の禁止、§3.2 の match（読み取り）・書き込み全拒否、`apprCreateOk` に build/quality false。**§3.3 の計測**（TEST-09 の k・TODO:30）。Hosting: `approvalKindOf`・`KIND_TARGET`・§4 の段階の表（データが無いので見た目は変わらない） | Rules を直前の ruleset へ（新キーのデータがまだ無い）。段 1 以降は段 0 が**床**（`docs/TODO.md` に ID を記録） |
| **1**（U-A） | Functions: `transitionBuild`・`checkQuality`・`transitionQuality`。Hosting: 制作の完了・品質チェック・ポータル ⑤⑥⑦。マスター未登録なら品質の依頼・チェックは `checklist-missing`（NC-3） | Hosting を戻す → 関数を削除。データは消さない（Retain）。段 0 より前へは戻さない |
| **1b** | マスター v1 の追加（コードの PR。`checklistHash` を固定） | 版は消さない（進行中の案件が参照） |
| **2**（U-B・dryrun） | Storage の有効化（NC-S1）・storage.rules・ライフサイクル規則 → Index（READY を待つ）→ Functions（CMS・`cmsTick`・`deliverCmsPublishTask`。`CMS_PUBLISH_MODE=dryrun`）→ **Scheduler 2 件＋Tasks キューを確認**（§6.3）→ Hosting | `gcloud scheduler jobs pause …cmsTick…`（即時）→ Hosting → 関数。storage.rules を全拒否へ |
| **2-aws**（案件ごと） | AWS 側のロール・バケット・ディストリビューション（NC-A1〜A3）→ ST C-8 の証跡（publisher SA の IAM 棚卸し・Cloud Run invoker・信頼／権限ポリシーの実物と T-10・T-11 の拒否 1 回ずつ）→ `CMS_PUBLISH_MODE=aws` → admin が `setPublishTarget mode:'aws'`（`verifying` → 疎通確認）→ 1 件公開して S3・CloudFront を確認 | `setPublishTarget mode:'dryrun'`（以後は反映しない。サイトは最後の内容のまま）。誤った内容は S3 のバージョンで戻す |
| **3**（U-C） | Functions: 診断（`AI_DIAGNOSIS_MODE=off`＝基本チェックだけ）・`purgeAiDraftOutputs` の対象追加・deploy の関門。Hosting: インサイト・レポート | 関数を削除・Hosting を戻す。`diagnoses` は残す |
| **3-ai** | 法務の記録に `AI-SCOPE: diagnosis` → `internal` → ai-engineer の評価 → `on` | mode を off へ（即時の再デプロイ） |

- **データ移行なし**（3 キーが無い案件は今と同じ。AC-Q17）。戻しても文書・記録は消さない
- 順番違い: 新 Hosting × 旧 Functions → 書き込みは `not-found`（関数が無い）で失敗するだけ（安全側）

## 14. 継続費用（Confidence: LOW〜MEDIUM。公開単価のみ・未計測）

| 費目 | 見込み（月） | 根拠 |
|---|---|---|
| Firestore・Functions（CMS・品質・cmsTick） | **0 円**（無料枠の内） | §8 |
| Cloud Scheduler（2 本目） | 0 円（請求先アカウントで 3 本以内）／超えたら $0.10 | AI_DRAFT_PURGE.md:118 [INFERENCE]。**請求先の既存ジョブ数は UNKNOWN**（platform-engineer が確認） |
| Cloud Tasks（診断のキュー 1 本・公開の配信キュー 1 本＝F-6 修正。配信キューはユーザー承認 2026-12-09） | ほぼ 0 | 診断 月 ≦ 50 タスク・配信 月 ≦ 数百タスク（無料枠 100 万操作/月の内 [INFERENCE: 公開単価]） |
| Firebase Storage（asia-northeast1） | 画像 100 枚 × 約 0.6MB（3 種）/案件 → 50 案件で約 3GB ≒ **約 $0.07** | 東京の Standard の単価 [INFERENCE: 約 $0.023/GB-月。U-0 で公式確認。`*.firebasestorage.app` の無料枠は米国リージョンのみの見込み] |
| AWS（CMS の反映分だけ） | PUT 月 100 件・Invalidation 150 パス → **約 0 円**（無料の 1,000 パスの内） | AWS_HOSTING_COST §2.1。**サイトの配信費（構成 A: S 約 370 円/月〜）は別**（同 §0） |
| STS・ID トークン | 0 | — |
| AI 診断 | 1 回 約 $0.05〜0.20 [INFERENCE: 公開テキスト 10 ページ ≒ 入力 2〜4 万トークン]。**上限 50 回 × 0.2 = $10/月**（ただし診断だけの月 $8 [TARGET] で止める） | **ai-engineer が試算して差し替える**（§15） |

- 実測ループ: 段 2 から 1 か月後に platform-engineer が GCP の Billing export（Storage・Scheduler・Functions）を、AWS 側は最初の請求を取り出し、本書と突合して差し替える。差 ±30% 超は lead-architect へ。AI は PoC 後に ai-engineer が実請求と突合

## 15. 実行基盤要件（platform-engineer へ）

| 項目 | 内容 |
|---|---|
| 関数 | callable（§3.1。minInstances 0。**すべて既定の `afro-cms-functions@`**。`runCmsTickNow` だけ publisher SA）＋ `deliverCmsPublishTask`（onTaskDispatched・SA `afro-cms-publisher@`（完全形）・maxAttempts 1・maxConcurrent 5）＋ `cmsTick`（onSchedule・SA `afro-cms-publisher@`（完全形）・300s・maxInstances 1・retry 0）＋ `diagnoseSiteTask`（onTaskDispatched・SA `afro-cms-ai-worker@`・maxAttempts 1・maxConcurrent 2・timeout 540s・Secret `ANTHROPIC_API_KEY` はここだけ）。**publisher SA で動くのは 3 本だけ**（F-6 修正・ST-05） |
| SA と権限 | 新規 `afro-cms-publisher@`: Firestore（`roles/datastore.user`）・Storage（`cms/`・`cms-dryrun/` の読み書き）・自分の ID トークン（メタデータサーバ。追加の IAM 不要 [INFERENCE: Cloud Run の実行 SA]）。**AWS の鍵・Secret Manager を持たない**。`serviceAccountUser`／`TokenCreator` はデプロイ担当の 1 主体だけ（棚卸しを Release GO の証跡に。ST-05）。`afro-cms-functions@`（既存）: `finalizeCmsAsset`・レイアウトの保存用に Storage の読み書き・`deliverCmsPublishTask` への enqueue |
| Scheduler / Tasks | Scheduler 2 本（`purgeAiDraftOutputs` 03:30・`cmsTick` */15。ユーザー承認 NC-S2）。Asia/Tokyo。Tasks キュー: 診断 1・公開の配信 1（ユーザー承認 2026-12-09）。**登録件数（Scheduler 2・キュー）を Release GO の確認項目に**。Cloud Run の invoker に `allUsers`／`allAuthenticatedUsers` が無いこと（ST-18） |
| Storage | 既定バケットの作成（場所 asia-northeast1 は**後から変えられない**）・ライフサイクル規則 2（`cms-uploads/` 1 日・`cms-dryrun/` 30 日）・CORS（Hosting のオリジンから PUT） |
| AWS（案件ごと） | S3（非公開・OAC・バージョニング＋旧版 90 日・BucketOwnerEnforced・パブリックアクセスブロック全オン）・CloudFront（応答ヘッダポリシー: nosniff・HSTS・Referrer-Policy・可能なら CSP＝ST-11）・ロール（§6.6 の信頼／権限ポリシー）・予算アラート。別 SA のトークン・別案件の audience で AssumeRole が拒否されること、範囲外が AccessDenied になることの確認 1 回ずつ（ST C-8） |
| 監視 | `cms.tick` の心拍（60 分欠けたらアラート）・`overdueScheduled30m > 0`・job failed 件数・`cms.deliver` の失敗率・診断の `ai.diagnosis.*`・期限超過件数・予算アラート（GCP 既存 1,000 円/月は据え置き） |
| バックアップ | 納品検収・承認の記録は RPO≒0 が要件（REQ §7）。**PITR は無効のまま**（`TODO.md:150`）→ 有効化はユーザー判断（REQ NC-12 と一緒に） |

## 16. 単位（/parallel-dev）

**正は PR §3**（[DECISION] lead-architect 2026-12-09。Wave 0: U-0R・U-0S・U-P・U-AI・U-DOC／Wave 1: U-A・U-B・U-C／Wave 2: W2-Q・W2-C・W2-I／INT）。本書の旧案（U-0〜U-D3）は PR §3 に置き換えたので削除した。本書から引く条件だけを残す:

- `functions/src/index.ts` の export は U-0S が空の barrel `functions/src/{build,quality,cms,diagnosis}/index.ts` で先に結線し、W1 は自分の barrel だけを書く（R-6）
- W1 は U-0S の共用関数（`src/shared/{stage58,cms,quality,diagnosis}/`）の**署名を変えない**（変えるなら W0 へ戻す。PR C-5）
- U-B は C-1・C-2（本書 §1.3 の ST-01〜ST-15 の反映）を security-engineer が差分だけ再確認してから着手（PR C-2）。U-C は U-AI が DIAG を R-1・R-2・F-7 に合わせてから（PR C-3）
- 各 Unit の完了条件に「呼び出し元 Grep（file:line）」と「件数つきテスト結果」を含める（Port・Adapter・Scheduler・`deliverCmsPublishTask`・削除の対象。PR C-4）

## 17. 作り替えの閾値

| # | 内容 | 対応 |
|---|---|---|
| TH-1 | 1 案件のページ・お知らせが 500 件に近づく（一覧の購読上限） | 一覧を `orderBy('updatedAt') limit(100)`＋カーソルに。news の JSON を月ごとに分割 |
| TH-2 | 品質のマスターが 500 問を超える／ `quality/current` が 200KB を超える | カテゴリごとの文書に分ける |
| TH-3 | `cmsTick` の予約が 1 回 100 件・配信が 50 件を常に超える | 間隔を 5 分に、または予約も `deliverCmsPublishTask` のキューの遅延タスク（scheduleTime）へ |
| TH-4 | 品質の付け外しの全履歴が必要になった（OQ-05） | 追記専用 `qualityEvents`（1 操作 1 Write） |
| TH-5 | AWS の公開先が 20 案件／お客様アカウントが 20 を超える | ロールをお客様アカウント単位に寄せる（audience はサーバーがお客様 ID から決める＝ST-02）・publisher SA の分割を再評価（ST §6） |
| TH-6 | 診断の費用が月 $8 に達する月が 2 か月続く | 上限の見直しを PM へ（単価・回数） |

## 18. NEED CONFIRMATION（残り。番号・推奨の既定つき）

**決定済み（2026-12-09。再確認しない。出典 PR §2・§6・§7）**: NC-A4 AWS SDK v3 の 3 パッケージ＝承認（lead＋ユーザー）／NC-S1 Storage 有効化＝OK（ユーザー）／NC-S2 Scheduler 2 本目＝OK（ユーザー）／NC-Q1 公開の配信キュー 1 本＝OK（ユーザー）／NC-D1 基本チェックだけの診断で改善へ＝OK（ユーザー）／NC-D2・OQ-D7 「お客様に公開」ボタン必須＝決定（ユーザー）／NC-D3 cycle 0 を許す・UK-4 予約公開はお知らせだけ・ST-06 予約者無効でも公開＝推奨既定（SAFE ASSUMPTION・PR §7）／F-1〜F-10＝§1.2 のとおり（lead）／AWS アカウントは**まだ無い → 当面 DryRun だけ**（ユーザー）。

| # | 確認すること | 推奨の既定 | 先 |
|---|---|---|---|
| **NC-A1** | **AWS アカウントを誰のものにするか**（まだ無い。AFRO が 1 つで預かる／お客様ごとに分ける／お客様のアカウント） | （当時の推奨）お客様ごとに AFRO の Organizations 配下で分ける（原価の分離・CloudFront 無料枠・移管が容易。AWS_HOSTING_COST §8.5）。**決定 2026-12-10（ユーザー・D-1）: AFRO の既存の AWS アカウント 1 つに全お客様のサイトを置く。サイトごとにバケット・配信・書き込みロールを分け、お客様ごとの原価はタグで分ける**（`AWS_PUBLISH_INFRA_PLAN.md` §1.1・§9・§10.3。ブランチ docs/aws-publish-infra） | ユーザー（決定済み） |
| **NC-A2** | **アイグランのドメイン・DNS は誰が管理しているか**（.co.jp なら Route 53 で登録不可。ACM 証明書は us-east-1） | 既存の登録業者に残し、ネームサーバか CNAME だけ CloudFront へ | ユーザー |
| **NC-A3** | **サイト本体と CMS の分担**: 本体は開発者が静的に作って同じバケットへ出すか。CMS が書くパス（`/news/*`・`/_cms/*`・ページ）とレイアウトの型を誰が用意するか | 本体は開発者・CMS は `/news/*` と登録したページだけ・開発者のデプロイは CMS のパスを除外（§6.5）。**IAM の Resource（ST-04）もこの結論で確定** | ユーザー・lead |
| NC-L1 | 記録の保持期間・PITR（REQ NC-12）・保持ロック付き GCS への写し（ST-15 任意・継続費用） | 法務の結論まで削除しない・PITR は納品検収の記録が本番に入る前に判断 | ユーザー（LEGAL） |
| LEGAL | CMS 公開の責任（景表法・著作権・肖像権・職業安定法）・代理完了の法的効力・`AI-SCOPE: diagnosis` | 法務の回答前に CMS をお客様に開かない／診断 AI は off | ユーザー（LEGAL REVIEW REQUIRED） |
| UK-1 | フォローアップの案件が `siteKeys` の一意性（`firestore.rules:376`）と衝突するか | INVESTIGATION REQUIRED（衝突なら止めて lead へ＝PR U-C） | U-C／impact-analyzer |
| UK-2 | Storage Rules の Firestore 参照の上限の現行値（2 の前提） | U-0R で公式を確認（PR §4 G-3） | database-engineer |
| UK-3 | demo の review 中のページを予約公開できるか（§5.3 末尾） | U-B で demo の reducer を確認 | backend-engineer |
| UK-5 | `setPublishTarget` の `verifying` 経由の疎通確認（§3.1。publisher SA を 3 本に保つための形） | 本書の案 | lead-architect（U-B 着手時） |
| UK-6 | App Check の適用状況（ST E-11・ST-21） | 導入の有無と理由を記録 | security-engineer |

## 19. 引き渡し

- **database-engineer**: §3.2 の Rules（読み取り）・storage.rules・§10 の Index・§3.3 の計測（TEST-09・TODO:30）
- **backend-engineer**: §3.1 の関数・§6 の Port／Adapter・§5 の TX・WARN ログ。実装後に Scheduler・export・削除の対象の呼び出し元 Grep（file:line）を返す
- **platform-engineer**: §15・§6.6・NC-S1／S2／Q1 の実行・Scheduler 2 件＋Tasks キューの確認・ST C-8 の証跡（publisher SA の IAM 棚卸し・Cloud Run invoker・T-10／T-11）・AWS 側（NC-A1〜A3 の後）
- **security-engineer**: 本版（0.2）の差分の再確認（PR C-2: ST-01・ST-02 の BLOCKER が閉じたこと＝§1.3・§2.10・§2.11・§6.6）。以後 §12・§6.6 の信頼ポリシー・本文スキーマ（F-4）・Storage の公開範囲・診断の送信範囲
- **qa-engineer**: §12 の T-* 、時刻を進めるテスト（予約・90 日・月末の周期）、2 タブ（品質の完了・CMS の承認）、dry-run の出力の確認
- **ai-engineer**: 診断のプロンプト・評価・1 回の費用（§14 の差し替え）
- **impact-analyzer**: UK-1・`toProject` の段階の表・`approvalKindOf`・demo 部品の View 化
- **lead-architect**: F-1〜F-10・NC-A4 は判定済み（PR）。残りは UK-5（`verifying` 経由の疎通確認）の確認
