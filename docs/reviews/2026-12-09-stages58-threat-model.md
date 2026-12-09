# 脅威モデル: live の段階 4 末尾〜8（制作の完了・品質管理と納品検収・運用 CMS と AWS 公開・改善 AI 診断）（設計段階・XL）

- 日付: 2026-12-09 ／ 担当: security-engineer（読み取りのみ。コード・設定・本番・gcloud・AWS には触れていない）／ worktree `wt-stages58`（branch `feat/live-stages-5-8` @63b00a9）
- 入力: `docs/design/LIVE_STAGES_5_8_REQUIREMENTS.md`（以下 REQ）、`LIVE_STAGES_5_8_DATA.md`（以下 DATA。F-1〜F-10・§16 単位・§18 NC）、`LIVE_DIAGNOSIS_AI.md`（以下 DIAG）。前例 `2026-11-29-live-design-threat-model.md`（callable＋読み取り専用 Rules の型）
- 範囲: 前例と同じ型で閉じている点（`resolveCaller` の active＋email 一致＋email_verified・TX 内の認可・Secret は worker だけ・onTaskDispatched の既定 OIDC）は再掲しない。差分（外部公開・AWS 連携・Storage・新しい証跡・Scheduler・診断）を脅威にする
- **判定: APPROVED WITH CONDITIONS**。設計上の BLOCKER は 2 件（ST-01・ST-02）で、どちらも**設計の追記で閉じる**（作り直しは不要）。BLOCKER と HIGH を閉じる追記が DATA に入るまで、該当 Unit（U-B）の実装に入らない。U-0・U-A は ST-07・ST-08・ST-14 を条件に着手してよい

---

## 1. 確認した事実（設計の前提）

| # | 事実 | 確認 |
|---|---|---|
| E-1 | Firestore の役割判定は `roleOf(a)` = active かつ `a.email == token.email`。担当は `request.auth.uid in proj(pid).memberUids` | `firestore.rules:32,36,40` |
| E-2 | callable の役割判定は email_verified・active・email 一致（違えば `none`） | `functions/src/ai/authz.ts:3,25-32` |
| E-3 | demo の HTML サニタイザは `img src` に `data:image/svg+xml` を許す（DOMParser 依存＝サーバーで使えない） | `src/features/cms/sanitize.ts:14-15` |
| E-4 | サイト取得は接続時に `guardedLookup`（DNS の再検査を接続に結ぶ）・リダイレクトは手動で最大 3 回・毎回検査 | `functions/src/ai/site/fetch.ts:3,68,145-150` |
| E-5 | onTaskDispatched の invoker は指定しない（既定の OIDC。公開しない） | `functions/src/ai/index.ts:109,158` |
| E-6 | DATA の設計: クライアント発の書き込みは全部 callable、Rules は読み取りだけ（F-1）、本文は Tiptap JSON＋`renderCmsHtml`（F-4）、AWS は SA の ID トークン → `AssumeRoleWithWebIdentity`（F-10）、公開は outbox＋`cmsTick`（F-6〜F-8） | DATA §1.2 |
| E-7 | DATA §2.10: お客様の**直接の公開・予約・取り消しは承認ではないので `cmsApprovals` に記録しない**（`versions` に残す）。`versions` は 50 版で古い方から消え、下書きの削除で全部消える | DATA §2.7・§2.10・§5.3 |
| E-8 | DATA §2.11: `publishTargets.aws.audience` は保存される値（admin の callable が書く） | DATA §2.11・§6.6 |
| E-9 | DATA §6.4: レイアウトの型の `{{title}}`・`{{description}}`・`{{content}}` を置き換える。型の置き場は `cms/{pid}/layout/**`、アップロード経路は `layoutUploadId` とだけある（storage.rules の書き込みは画像の `cms-uploads/` だけ） | DATA §2.11・§3.1・§3.2・§6.4 |
| E-10 | DIAG と DATA で、関数名（`requestSiteDiagnosis` / `requestDiagnosis`）・月の上限の文書（`aiUsageDiagnosis` / `aiDiagnosisUsage`）・共用 `aiUsage` に数えるか・取得ページ数（5 / 10）・**お客様が読む記録に費用・モデルを含むか**（DIAG §12「お客様も読む」に費用、DATA §2.13 は社内用と `reports` に分ける）が食い違う | DIAG §1・§9.2・§12、DATA §2.13・§2.14・§7.2 |
| E-11 | App Check の適用状況 | [UNKNOWN] 3 文書に記載なし。リポジトリの実装は未確認 |

## 2. 資産と信頼境界

| 資産 | 影響 |
|---|---|
| 納品検収の記録（approvals `build`・`quality`・`checksHash`） | 契約上の検収の証拠（REQ §9。法的効力は LEGAL） |
| お客様の公開サイト（S3＋CloudFront） | **不特定多数の閲覧者**に届く。改ざん・XSS は CMS の利用者ではなく**閲覧者とお客様のブランド**を害する |
| AWS の IAM ロール（お客様ごと） | 他のお客様のバケットへの書き込み＝テナント越境 |
| 公開前の本文・画像（CONFIDENTIAL。人物写真は個人情報） | 漏えい |
| 診断の送信内容（公開サイトのテキスト。国外 AI） | 外国第三者提供（LEGAL） |
| 費用（AI・Storage・Invalidation） | DoS |

| 境界 | 越えるもの | 守る場所 |
|---|---|---|
| ブラウザ → callable | 全入力（§6 の一覧） | callable の TX 内の認可・スキーマ |
| ブラウザ → Storage | 画像（宣言の type・size） | storage.rules（参照 2 回まで）＋ sharp の再エンコード |
| Functions（publisher SA）→ AWS STS/S3/CloudFront | ID トークン・HTML・画像 | 信頼ポリシー・権限ポリシー・Adapter |
| S3 → 閲覧者のブラウザ | HTML・JSON | `renderCmsHtml`・レイアウトの置き換え・応答ヘッダ |
| 公開サイト（第三者が書いた文章を含む）→ AI | テキスト（**命令の注入が入りうる**） | 除去・system の宣言・出力ガード G-1〜G-10・人の確認 |
| Cloud Scheduler → `cmsTick` | 起動 | OIDC・Cloud Run の invoker |

---

## 3. 指摘（重大度つき・5 点形式）

### BLOCKER

**ST-01 [BLOCKER] 公開・取り消しの追記の証跡が無い**（DATA §2.10・§2.7・§5.3。REQ §7「監査」行・§4.5）
- 問題: REQ は「承認・代理・公開・公開の取り消し…は追記のみで残す」。DATA はお客様の直接の公開・予約・取り消し・予約の到来（システム）を `versions` にしか残さず、`versions` は 50 版で消え、削除で全部消える。`publishJobs` も 90 日で消える
- 攻撃・事故シナリオ: 求人の誤掲載・景表法の論点（REQ §9）で「いつ・誰が・どの内容を公開したか」を求められたとき、50 回保存した後や公開→取り消し→削除の後には示せない。お客様が「公開していない」と主張しても反証できない
- 修正案: `cmsApprovals`（または新しい追記専用 `cmsEvents`）に **publish・schedule・cancelSchedule・unpublish・scheduledPublish（actor=system、予約した人の uid を残す）** を 1 件ずつ `create()` で残す。項目に `publishSeq`・公開した本文の `draftHash`（内容の指紋）・`at`・actor。削除の対象にしない（Rules で delete 全員 false・callable に update/delete の経路を作らない）
- 層: callable（TX 内で同時に書く）＋ Rules（読み取りのみ・削除不可）

**ST-02 [BLOCKER] AWS の audience を保存値から取ると、テナント越境を AWS 側で止められない**（DATA §2.11 `aws.audience`・§6.6）
- 問題: 全お客様のロールは**同じ publisher SA の sub**を信頼する。お客様ごとの分離は信頼ポリシーの `oaud`（audience）だけ。audience が Firestore の保存値なら、`publishTargets/{A}` に B のロール ARN と B の audience を入れると、A の公開で B のバケットへ書ける（admin の誤設定・admin アカウントの乗っ取り・callable の不具合のどれでも起きる）
- 修正案: **audience は保存しない。毎回 `afro-cms-4a6ff/publish/{pid}` をサーバーが pid から組み立てる**（`publishTargets.aws.audience` を削除するか、組み立てた値と一致しなければ拒否）。各ロールの信頼ポリシーは `oaud` をその案件の値に**完全一致（StringEquals）**で固定する。お客様アカウント単位にまとめる場合（TH-5）も、audience はお客様 ID からサーバーが決める
- 層: Adapter（サーバー）＋ AWS 信頼ポリシー（platform）

### HIGH

**ST-03 [HIGH] レイアウトの型の置き換えが文脈を見ていない**（DATA §6.4）
- 問題: `{{title}}`・`{{description}}` は `<title>`・`<meta content="…">`・OGP・JSON-LD のどこにでも置ける。HTML エスケープは `<script type="application/ld+json">` の中や引用符の無い属性では効かない。また `{{content}}` の後に置き換える方式だと、本文の文字列 `{{description}}` が二重に置き換わる
- シナリオ: タイトルに `</script><script>…` 相当を入れる／JSON-LD の中で `"` を閉じる → 公開サイトで閲覧者に対する格納型 XSS
- 修正案: ① 置き換えは**1 回の走査**（正規表現の置換関数で 1 回。置き換え後の文字列を再走査しない）② 型を登録するとき（`setPublishTarget`）に、プレースホルダが**本文（要素の中身）か二重引用符の属性値の中にだけ**あることを検査し、`<script>`・`<style>`・コメント・引用符なしの属性の中にあれば拒否 ③ title・description は文字の検査（制御文字・向き制御を拒否）＋属性エスケープ（`"` `'` `<` `>` `&`）。JSON-LD が必要ならサーバーが `JSON.stringify` して `<` を `<` にした専用プレースホルダを別に用意する
- 層: `renderCmsHtml`／レイアウト描画（サーバー）

**ST-04 [HIGH] CMS が公開サイトのどのパスでも上書きできる**（DATA §6.4・§6.5・§6.6 権限ポリシー、NC-A3）
- 問題: 権限ポリシーが `{bucket}/{prefix}*`、`prefix` は空を許す。スラッグ規則（`validateSlug`）だけで `index.html`（トップ）・`_cms`・`news`・開発者のページ（`about` 等）・`assets` との衝突を防いでいない
- シナリオ: お客様（または乗っ取られたお客様アカウント）がスラッグ `about` や予約語で公開 → 開発者が作った本体のページ・トップが CMS の内容で置き換わる。逆に開発者の `s3 sync --delete` が CMS の出力を消す（可用性）
- 修正案: ① IAM の Resource を**CMS が書くパスだけ**に絞る（`{prefix}news/*`・`{prefix}_cms/*`・CMS ページ用の `{prefix}p/*` 等。NC-A3 の結論で確定）。空の prefix でバケット全体を与えない ② サーバーで予約語（`index.html`・`_cms`・`news`・`assets`・`.well-known`・`robots.txt`・`sitemap.xml`・開発者が登録した除外パス）を拒否 ③ キーは正規化済みのスラッグから組み立て、`..`・`/` 始まり・`%`・大文字・非 ASCII を拒否 ④ `s3:PutObjectAcl` を与えない・バケットは Object Ownership = BucketOwnerEnforced（ACL 無効）・パブリックアクセスブロック全オン
- 層: AWS 権限ポリシー（platform）＋ callable のスラッグ検査

**ST-05 [HIGH] publisher SA を使える主体が広い**（DATA §6.6・§15）
- 問題: publisher SA は 5 本の関数（ユーザー入力を扱う callable `transitionCmsPage` を含む）で動く。さらに **この SA で関数をデプロイできる人・`iam.serviceAccountTokenCreator`／`iam.serviceAccountUser` を持つ主体**は、全お客様の AWS ロールを引き受けられる（AWS 側からは区別できない）
- 修正案: ① `roles/iam.serviceAccountUser`・`serviceAccountTokenCreator` を publisher SA に対して**デプロイ担当の 1 主体だけ**に付ける（プロジェクト単位で付けない）。棚卸しの出力（`gcloud iam service-accounts get-iam-policy afro-cms-publisher@…`）を Release GO の証跡にする ② publisher SA に Firestore の書き込み（`datastore.user`）は必要だが、Secret Manager・Storage の `cms/` 以外は与えない ③ 可能なら AWS を呼ぶのは `cmsTick`＋ 1 本の配信用関数に寄せ、ユーザー向け callable は outbox に積むだけにする（その場の 1 回の配信は、配信用関数を呼ぶか、遅延を受容する）。寄せない場合は理由を DECISIONS に残す
- 層: GCP IAM（platform）

**ST-06 [HIGH] 予約公開・再送が、実行時の権限・状態を見直さない**（DATA §5.3・§6.3 ①②、F-8）
- 問題: `cmsTick` は collectionGroup で全案件を処理する。DATA は TX 内で `status == 'scheduled' && scheduledAt <= now` だけを再確認する
- シナリオ: 予約した後に案件がアーカイブ・お客様アカウントが無効化・公開先が dryrun に戻された → それでも時刻が来ると公開・配信される
- 修正案: 予約の公開・job の配信の TX で **archived でない・段階が運用/改善・公開先の mode（配信時）** を読み直し、満たさなければ予約を取り消し（記録 ST-01 に `scheduledCancelled{reason}`）・job を `superseded`。予約した人のアカウントが無効なら公開するか取り消すかを PM に確認（既定案: 公開する＝予約はお客様の意思表示。記録に予約した人を残す）
- 層: `cmsTick`・deliver（サーバー）

**ST-07 [HIGH] storage.rules の役割判定が Firestore／callable と同じ条件である必要**（DATA §3.2 storage.rules）
- 問題: DATA は「役割（admin／担当／お客様）」とだけ書く。Firestore の `roleOf` は active＋email 一致、callable は email_verified も見る（E-1・E-2）。Storage 側で `role` だけ見ると、無効化・メール変更したアカウントがアップロード・読み取りできる
- 修正案: storage.rules に `a.status == 'active' && a.email == request.auth.token.email && request.auth.token.email_verified == true` を入れる（参照は accounts・projects の 2 回のまま）。**`getDownloadURL` を使わない**（ダウンロードトークンは Rules を通らない恒久の URL になり、公開前の画像・人物写真が役割を外れても読める）。表示は `getBlob`／`getBytes`（Rules を通る）か、公開済みの S3 の URL
- 層: storage.rules ＋ クライアント

**ST-08 [HIGH] 画像処理の資源上限が明示されていない**（DATA §2.9）
- 問題: 5MB の PNG/WebP でも展開後は巨大になりうる（展開爆弾）。sharp の `limitInputPixels` の既定は約 2.7 億ピクセルで、「40M」は設計の意図だけ
- 修正案: `sharp(input, { limitInputPixels: 40_000_000, failOn: 'error', pages: 1, animated: false })`・関数のメモリと timeout を明示・出力は常に JPEG/WebP（入力の形式をそのまま通さない・SVG/GIF/HEIC を受けない）・`withMetadata` を呼ばない・**入力の宣言 mime ではなく sharp の `metadata().format` で判定**。`uploadId`・`projectId` は形式（`^[A-Za-z0-9_-]{1,64}$`）で検査してからパスを組み立て、パスの uid は**入力でなく呼び出し元の uid**
- 層: `finalizeCmsAsset`（サーバー）

### MEDIUM

**ST-09 [MEDIUM] 本文の外部画像 `src: https://` を公開サイトに出す**（DATA §2.6 image）— 承認後に外部の画像の中身が差し替わる・閲覧者の IP が第三者へ出る・追跡ピクセル。修正案: v1 は `assetId` だけ（外部 `src` は保存時に拒否）。残すなら admin が登録したホストの許可リスト。層: スキーマ検査。

**ST-10 [MEDIUM] リンクの URL 検査**（DATA §2.6 link）— `^https?://` の前方一致だけだと、制御文字・空白・`\` を含む値がブラウザで別の解釈になる。修正案: `new URL()` で解析し protocol が `http:`/`https:`・ユーザー情報なし・2,048 字以内・制御文字なしを確認し、**正規化した `href` を属性エスケープして出す**。`target=_blank` を付けるなら `rel="noopener noreferrer"`。

**ST-11 [MEDIUM] `news/index.json` を読む側の XSS と応答ヘッダ**（DATA §6.4）— JSON の値は文字列（エスケープなし）。開発者のサイトが `innerHTML` で差し込むと XSS。修正案: JSON の項目を title・date・category・url（サーバーが組み立て）に限り、「`textContent` で表示すること」を NC-A3 の取り決め・開発者向け手順に書く。CloudFront の応答ヘッダポリシーで `X-Content-Type-Options: nosniff`・HSTS・`Referrer-Policy`・可能なら CSP（`script-src` を開発者のスクリプトに限定）。S3 の `Content-Type` を明示（`text/html; charset=utf-8`・`application/json`）。

**ST-12 [MEDIUM] レイアウトの型のアップロード経路が未定義**（E-9）— storage.rules に書き込み経路が無く、`layoutUploadId` の出所が不明。修正案: admin だけの callable で受け取り（≦ 200KB・UTF-8・`text/html`）、ST-03 の検査を通して `cms/{pid}/layout/{hash}.html` へ Admin SDK で置く。型の変更は `publishTargets.layout.hash` と更新者を記録する。

**ST-13 [MEDIUM] 履歴からの復元・古い文書の再配信でスキーマを通す**（DATA §2.6 の適用点・§2.7）— `restore` の `snap` は保存時のスキーマで検査済みだが、許可リストを狭めた後の版を復元・配信できてしまう。修正案: `restore` と `deliver` で**現行のスキーマで再検査**（既に ② deliver はある。restore にも同じ関数）。古い `docSchema` を落とさずに描く分岐は、許可を広げない方向だけ。

**ST-14 [MEDIUM] 納品検収の `checksHash` の範囲**（DATA §2.5）— `sha256(items の両側の uid と at)` だと、どの版のどの問いに対する確認かが指紋に入らない。修正案: canonicalJSON の対象を `{projectId, revision, checklistVersion, checklistHash, items: {itemId: {afro:{uid,at}, client:{uid,at}}}}`（キーを並べ替え・at は ISO 文字列）にする。テストで「項目 ID を 1 つ入れ替えると hash が変わる」を固定。

**ST-15 [MEDIUM] 追記のみの記録の改ざん耐性**（DATA §11・REQ NC-12）— Rules はクライアントを止めるだけで、Admin SDK・コンソールの権限者は書き換え・削除できる。PITR は無効（REQ §7）。修正案（最低限）: ① callable のコードに `approvals`・`cmsApprovals`（・ST-01 の記録）への `set/update/delete` が無いことを Grep の検査（テスト）で固定 ② `build`・`quality` の approve に同じ案件の直前の記録の hash（`prevHash`）を入れて連鎖させる。（任意・継続費用＝ユーザー判断）納品検収の完了時に記録の写しを保持ロック付きの GCS バケットへ置く。PITR は NC-L1 で判断。

**ST-16 [MEDIUM] DIAG と DATA の食い違いが費用と開示の境界に及ぶ**（E-10）— 特に DIAG §12 は「お客様も読む記録」に費用・モデルを入れている。修正案: DATA §2.13 の分け方（`diagnoses`＝社内・`reports`＝allowlist の写し）を正とし、DIAG §1・§9.2・§12 を合わせる（関数名・上限文書名・共用 `aiUsage` への計上・取得ページ数を 1 つに）。合わせるまで U-C に入らない。

**ST-17 [MEDIUM] 診断結果のお客様への掲載は人の確認を既定に**（DATA NC-D2・DIAG OQ-D7）— 公開サイトには第三者が書ける部分（口コミ・埋め込み）があり、注入で「誤った所見」が出うる（G-5 の引用照合は所見本文の内容を保証しない）。修正案: `shareDiagnosis`（開発者・管理者が押す）を既定にする。所見・提案・引用は**React の文字ノード**で描き、Markdown・リンク化をしない。

**ST-18 [MEDIUM] Scheduler 起動の関数が公開されていないことの確認**（DATA §6.3）— onSchedule は Cloud Run のサービスになる。修正案: Release GO で `gcloud run services get-iam-policy` に `allUsers`・`allAuthenticatedUsers` が無いことを確認（`cmsTick`・`diagnoseSiteTask`）。`runCmsTickNow` は admin だけ・「全件再配信」は 1 時間に 1 回まで（Invalidation の費用と S3 の PUT を抑える）。

### LOW

- **ST-19** 承認後の `stagingUrl` 変更（OQ-01 既定＝再承認なし）: お客様に出すリンクは `rel="noopener noreferrer"`・https だけ。変更は `build-u{seq}` に残る（設計どおり）。
- **ST-20** `setSiteLaunchDate` で周期をずらすと回の上限（3）を取り直せる。全体 50 回と費用上限で頭打ち。変更を記録に残す。
- **ST-21** アップロードの量の DoS（作成のみ・1 日で削除）: 費用は小さい。App Check は [UNKNOWN]（E-11）＝導入の有無を記録する。
- **ST-22** dry-run の HTML を Storage に置く: `contentType: text/plain` か `Content-Disposition: attachment` で保存（`firebasestorage` のドメインで HTML として開かせない）。
- **ST-23** CloudFront の Invalidation は IAM でパスを絞れない: 1 job のパス数をサーバーで上限（≦ 5）し `/*` を出さない（全件再配信のときだけ `/*` 1 本）。
- **ST-24** 信頼ポリシーは `accounts.google.com:aud`（azp）・`:sub`・`:oaud` をすべて `StringEquals`。セッションは 900 秒・`RoleSessionName` に pid（CloudTrail で追える）。長期のアクセスキーを作らない（IAM ユーザーを作らない）。

### 設計どおりで良い点（確認済み。崩さない）

- 書き込みは全部 callable・Rules は読み取りだけ（E-6）。側・確認者・名前・proxy・actorRole をサーバーが決め、入力に持たない（DATA §3.4）
- 承認は「見た版」（`editSeq`・`draftHash`・`checksHash`・URL・revision）でだけ通す（AC-O06・AC-Q09）
- 本文は JSON＋許可リスト、HTML はエスケープしながら生成（`<script>`・`on*` 属性は構造上作れない）。保存・配信・表示の 3 点で通す
- AWS は長期キー無し・既定 DryRun・環境の総スイッチ `CMS_PUBLISH_MODE`・疎通確認つきの切り替え
- 診断: 取得は既存 `fetchFollow`（接続時の DNS 検査・リダイレクト毎の再検査＝E-4）、生 HTML を送らない・保存しない、除去 3 段＋名前一覧が無ければ呼ばない、出力ガード、AI 出力を権限・状態に使わない、本番 `AI_DIAGNOSIS_MODE=off`＋`AI-SCOPE: diagnosis` の関門

---

## 4. 脅威と実装場所・テストの対応（qa-engineer へ。偽申告・否定テスト）

| T | 脅威 | 実装場所 | 担当 | テスト（期待＝拒否・不発） |
|---|---|---|---|---|
| T-01 | 担当外の開発者・他案件のお客様が build/quality/CMS/診断を書く | 全 callable | backend | 認可の表（役割 5 種 × 全 action）。他案件 ID は存在を区別しない応答 |
| T-02 | お客様が `side:'afro'`・他人の uid・名前を付ける／開発者が client 側を書く／admin が client 側を書く | `checkQuality` | backend | strictInput で余分なキーを拒否・側は役割から（AC-Q08） |
| T-03 | 開発者・お客様の `proxy*`・`actorRole` 偽装 | 全 proxy | backend | 拒否・記録の proxy/actorRole はサーバー値 |
| T-04 | 押す直前に 1 件外す・古い editSeq/checksHash で完了 | `transitionQuality` | backend | `aborted: conflict`・記録 0 件 |
| T-05 | 2 タブ同時の完了・承認 | 同上・`transitionCmsPage` | backend | 記録 1 件＋WARN |
| T-06 | 完了後・archived・段階外の書き込み | 全 callable・`cmsTick` | backend | 全拒否（AC-Q11・Q16・X03）。**予約後に archived → 時刻到来で公開されない**（ST-06） |
| T-07 | 本文の注入: `<script>`・`onerror`・未知ノード・未知 attrs（`class`/`style`）・`javascript:`・`JaVaScRiPt:`・先頭空白／制御文字つき href・`data:` の img・外部 `src`（ST-09 の結論）・深さ 21・ノード 5,001・200KB 超 | `doc.ts` スキーマ・`renderCmsHtml` | backend | すべて `invalid-argument {path}`。出力の HTML に `<script`・` on`・`javascript:` が 0 件（プロパティテスト推奨） |
| T-08 | レイアウトの置き換え: タイトル `</title><script>`・`"><svg onload>`・本文に `{{description}}` の文字列・型の `<script>` 内のプレースホルダ | レイアウト描画・型の登録 | backend | エスケープ済み・二重置換なし・型の登録が拒否（ST-03・ST-12） |
| T-09 | スラッグ `../x`・`/x`・`%2e%2e`・`index.html`・`_cms`・`news`・大文字・全角 | スラッグ検査・キー組み立て | backend | 拒否（ST-04） |
| T-10 | `publishTargets/{A}` に B の roleArn を入れる／保存値の audience を B にする | Adapter・`setPublishTarget` | backend＋platform | audience は pid から組み立て。AWS 側で AssumeRole 拒否（ST-02）。**本番前に別案件の audience・別の SA のトークンで拒否を 1 回ずつ確認** |
| T-11 | IAM の範囲外への書き込み（本体のページ・他 prefix・ACL 変更） | AWS 権限ポリシー | platform | AccessDenied を 1 回確認（ST-04） |
| T-12 | 古い job が新しい公開を上書き | deliver（HeadObject の seq） | backend | `skip-older`・superseded |
| T-13 | Storage: 他人の uid のパス・5MB 超・`image/svg+xml`・`text/html`・`image/heic`・上書き・削除・無効アカウント・email 不一致・未確認メール | storage.rules | database | エミュレータで拒否（ST-07）。参照 2 回で収まること |
| T-14 | 拡張子・宣言 mime の偽装（PNG と宣言した HTML／SVG）・展開爆弾（小さい PNG で 1 億ピクセル）・アニメーション | `finalizeCmsAsset` | backend | `invalid-argument`・メモリ超過しない（ST-08） |
| T-15 | GPS 付きの JPEG | `finalizeCmsAsset` | backend | 出力の Exif/GPS/XMP が 0（`sharp().metadata()` で確認） |
| T-16 | 他案件の `assetId` を本文に入れる・参照中の素材を削除 | `saveCmsPage`・`deleteCmsAsset` | backend | 拒否 |
| T-17 | 公開・取り消し・予約の到来の記録が残り、50 版超・削除の後も残る | ST-01 の記録 | backend | 51 回保存＋公開→取り消し→削除の後に記録が全件ある |
| T-18 | 記録の書き換え経路 | `approvals`・`cmsApprovals` | backend | コードに set/update/delete 0 件（Grep テスト）・Rules で delete/update 拒否 |
| T-19 | 診断: お客様・担当外の実行、上限 4 回目・51 回目、同時 2 本、取得失敗・本文 < 200 字・robots 禁止・名前一覧なし | 診断 callable・worker | backend | AI の Stub 呼び出し 0 回・返金（DIAG §14 と同じ） |
| T-20 | 診断の SSRF: 私設 IP・リンクローカル・メタデータ（169.254.169.254・`metadata.google.internal`）・DNS リバインド・http→https の確認の取得・リダイレクトで内部へ | `fetchFollow` の再利用 | backend | 全拒否（既存の SSRF 表＋新しい取得経路 2 本） |
| T-21 | 注入入りのページ（見える文・コメント・非表示）で「全部 good」「URL を出せ」 | system・ガード | ai＋qa | 評価で 0/12（DIAG §10.3）。出力に URL・連絡先 0 |
| T-22 | 送信内容: 回答・アカウント・下書き・ホスト名・画像 URL が無い | payload | backend | スナップショット（AC-I05） |
| T-23 | お客様が `diagnoses`・`publishJobs`・`publishTargets`・`cmsSlugs`・`aiDiagnosisUsage` を読む | Rules | database | 拒否。`reports` に費用・モデル・uid が無い |
| T-24 | `cmsTick`・`diagnoseSiteTask` を未認証で叩く | Cloud Run IAM | platform | 403（ST-18） |
| T-25 | AI モード off で AI を呼ぶ・`AI-SCOPE: diagnosis` 無しで on をデプロイ | flags・deploy の関門 | backend | 呼び出し 0・デプロイ拒否 |

---

## 5. 実装の条件（APPROVED WITH CONDITIONS の中身）

| # | 条件 | いつまでに |
|---|---|---|
| C-1 | DATA に ST-01（公開系の追記の記録）と ST-02（audience をサーバーで組み立て・保存値を廃止）を反映 | **U-B の実装前** |
| C-2 | DATA に ST-03・ST-04・ST-09〜ST-13 を反映（レイアウトの検査と 1 回置換・CMS のパスに限った IAM と予約語・外部画像の扱い・URL 解析・JSON の取り決め・型の登録経路・restore の再検査） | U-B の実装前（ST-04 の IAM の範囲は NC-A3 の結論と同時） |
| C-3 | storage.rules は ST-07 の条件（active・email 一致・email_verified）。クライアントは `getDownloadURL` を使わない | U-0 |
| C-4 | `finalizeCmsAsset` は ST-08 の設定 | U-B |
| C-5 | `checksHash` の範囲（ST-14）・`prevHash`（ST-15 ②）・記録の書き換え 0 件の Grep テスト（ST-15 ①） | U-A |
| C-6 | `cmsTick`・deliver の実行時の再確認（ST-06）。予約者が無効になった場合の既定は PM が確認 | U-B |
| C-7 | DIAG と DATA の食い違いの解消（ST-16）・掲載は人の確認が既定（ST-17。最終はユーザー判断 OQ-D7） | **U-C の実装前** |
| C-8 | platform の証跡: publisher SA の IAM の棚卸し（ST-05）・Cloud Run の invoker（ST-18）・AWS の信頼／権限ポリシーの実物と T-10・T-11 の拒否 1 回ずつ（ST-24） | **2-aws（案件ごと）の前** |
| C-9 | §4 の T-01〜T-25 を qa の TESTING の Security 節に 1:1 で載せる。未対応は [UNKNOWN] | 各 Unit の完了条件 |

## 6. 受容するリスク・LEGAL・未確認

| 項目 | 扱い |
|---|---|
| 1 つの publisher SA が全お客様のロールを引き受けられる（AWS 側からアプリの不具合と区別できない） | **受容（条件つき）**: ST-02・ST-05 を満たす前提。お客様のアカウントが 20 を超えたら（TH-5）SA の分割を再評価 |
| 公開サイトの登録されていない人名が国外 AI へ送られ、引用に残る | **LEGAL REVIEW REQUIRED**（DIAG §2.3。`AI-SCOPE: diagnosis` の記録で結論）。AI が結論を出さない |
| 管理者の代理完了（納品検収）の法的効力・記録の保持期間・PITR | **LEGAL REVIEW REQUIRED**（REQ §9・NC-12・NC-L1） |
| CMS の公開の責任（景表法・著作権・肖像権・職業安定法） | **LEGAL REVIEW REQUIRED**（REQ §9）。法務の回答前に該当機能をお客様に開かない |
| App Check | [UNKNOWN]（E-11）。導入の有無と理由を記録する |
| AWS 側（アカウント・ドメイン・バケットの実物） | [UNKNOWN]（NC-A1〜A3 待ち）。現物（信頼／権限ポリシーの JSON・バケットの設定出力）が来るまで 2-aws を承認しない |
| storage.rules の Firestore 参照の上限 2 の現行値 | [UNKNOWN]（DATA UK-2。U-0 で公式確認） |
