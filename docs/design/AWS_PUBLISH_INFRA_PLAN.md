# AFRO CMS 公開先 AWS の構築計画（テストサイトを最初の接続先に）

> 作成: 2026-12-10 platform-engineer。**文書と未検証のテンプレートのみ。AWS・GCP・Firebase の API は一切呼んでいない**（validate-template / cfn-lint も未実施。手元の認証情報が別アカウントを指すため）。
> ユーザー決定（2026-12-10）: AWS アカウントは AFRO が管理（お客様サイトは AFRO のアカウント内）／構成は「最も適切なもの」を選ぶ／最初の接続はテストサイト／フォーム（SES・添付）は今回の範囲外。
> ラベル: [FACT]=コード・公式で確認 / [INFERENCE] / [ASSUMPTION] / [UNKNOWN] / [DECISION]（推奨。ユーザー承認は §9）。公式の確認日は 2026-12-10。為替 1 USD = 160 円・税抜。
> 正: `LIVE_STAGES_5_8_DATA.md` §2.11・§6、`functions/src/cms/publish/{aws,keys,types}.ts`、`RUNBOOK_CMS.md`、`AWS_HOSTING_COST_2026-12.md`。ここに複製しない。
> 成果物（`infra/aws/`）: `cms-site.yaml`（サイト 1 つ分）・`account-baseline.yaml`（afro-sites の土台）・`management-baseline.yaml`（組織 Trail・予算・異常検知）・`scp-guardrails.yaml`・`security-alerts.yaml`（us-east-1）・`site-deployer-policy.json`・`params.cmstest.example.json`
> 2026-12-10 改訂: security-engineer のレビュー（`docs/reviews/2026-12-10-aws-publish-infra-security.md`）M-1〜M-6・L-1〜L-7 を反映。

## 1. 推奨構成と理由

### 1.1 結論

| 項目 | 推奨 [DECISION] | 理由 |
|---|---|---|
| IaC | **CloudFormation（YAML 2 本）。aws-cli で deploy** | 追加依存ゼロ（aws-cli 2.24 は導入済み・terraform 未導入 [FACT: 依頼文]）。スタック削除＝戻し。サイトごとにパラメータだけ変えて再現。ドリフト検出・変更セットがある。CDK は Node 依存＋bootstrap の追加、Terraform は導入＋状態ファイルの置き場が要る。コンソール手作業は再現性・監査性がなく不採用（Identity Center・ルート設定など人手が必要な部分だけコンソール） |
| アカウント | **AWS Organizations（無料）＋管理アカウント 1（請求・Identity Center だけ。ワークロードを置かない）＋サイト用メンバーアカウント 1（`afro-sites`。全お客様サイトのスタックをここに置く。SCP でガードレール）** | 「AFRO の 1 アカウントにお客様サイトを置く」決定はそのまま満たす（サイトはすべて 1 つのメンバーアカウント）。管理アカウントに公開面を置かない定石に従い、爆発半径を分ける。お客様へ移管したい案件は、テンプレートを別アカウントへ再デプロイし `roleArn` を差し替えるだけで移せる（アカウント間でリソースは移動できないため、後から分けるより最初に分ける方が安い）。単一アカウント案も同じテンプレートで動く（§9 D-1） |
| サイト単位 | **サイトごとにバケット・ディストリビューション・IAM ロールを 1 組**（共有しない） | 固定費はどちらも 0 円で共有の利点が無い。ロールの Resource・無効化の対象・OAC の SourceArn を 1 サイトに閉じられる（ST-04）。移管・削除が 1 スタックで済む |
| S3 | 非公開・OAC・BucketOwnerEnforced・BPA 全オン・SSE-S3・バージョニング（旧版 30 日）・TLS 強制 | §6.6・ST-04。SSE-KMS にしない（CMS ロールに kms 権限を持たせない） |
| CloudFront 料金 | **従量課金（pay-as-you-go）**。定額プランは使わない（§1.3） | |
| リージョン | バケット・ロール: ap-northeast-1。CloudFront は global。ACM は **us-east-1**（独自ドメイン時のみ）。テストサイトは独自ドメインなし（`*.cloudfront.net`） | [FACT] aws.ts: STS・S3 は `cfg.region`、CloudFront クライアントは `us-east-1` 固定 |

### 1.2 人のアクセス（長期鍵を作らない）

- **IAM Identity Center（ap-northeast-1 に有効化）**。許可セット 3 つ: `AfroPlatformAdmin`（構築用。セッション 1 時間）・`AfroReadOnly`・**`AfroSiteDeployer`**（開発者のサイトのデプロイ用＝`site/*` の Put/Delete のみ許可し、`site/{p,news,_cms}/*` は明示 Deny。`infra/aws/site-deployer-policy.json`。M-6）。ユーザーは MFA 必須。IAM ユーザー・アクセスキーは 1 つも作らない。ローカルは `aws configure sso` → `aws sso login`（プロファイル `afro-sites`）。
- アプリ（CMS）は IAM ユーザーを持たない。GCP の publisher SA の ID トークン → `AssumeRoleWithWebIdentity`（900 秒）だけ [FACT: aws.ts]。
- [ASSUMPTION] Identity Center・Organizations の料金ページ: Identity Center の公式料金ページ URL は取得できず（404）。一般に追加料金なしと理解しているが未確認 → [ASSUMPTION] 無料。コンソールの請求画面で 1 か月後に 0 円を確認する。

### 1.3 CloudFront: 定額プランか従量課金か

| 事実（公式 2026-12-10） | 出典 |
|---|---|
| Free $0（100 万リクエスト・100GB・WAF ルール 5・**ログなし**）／ Pro $15（1,000 万・50TB・ログあり）／ Business $200。**超過料金なし**。プランは**ディストリビューション単位**・年間契約なし・Free は 1 アカウント 3 つまで・プラン 1 つにつきトップレベルドメイン 1 つ [FACT] | https://aws.amazon.com/cloudfront/pricing/ ／ https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html |
| **カスタム応答ヘッダポリシー（CSP・独自ヘッダ）は Business 以上**。Free / Pro は AWS 管理の応答ヘッダポリシーだけ [FACT] | 同上 |
| プランを使うには **WAF の Web ACL の関連付けが必須**（外せない）。管理は**コンソール／CLI／PricingPlanManager API**。CloudFormation で指定するプロパティは**確認できなかった** [FACT＋UNKNOWN: CFN 対応] | 同上 |
| 従量課金の常時無料枠: 月 1TB・1,000 万リクエスト・CloudFront Functions 200 万回。**アカウント単位** [FACT] | https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/（AWS_HOSTING_COST §2.1 経由） |

**判断 [DECISION]**: 従量課金。理由 ①ST-11 の応答ヘッダ（nosniff・HSTS・Referrer-Policy・CSP）をカスタムポリシーで IaC 管理したい（Free/Pro では管理ポリシーのみ）②CFN で完結しない定額プランを入れると再現性が落ちる ③テストサイトは常時無料枠内で **0 円**、アイグラン規模（M・10 万 PV）でも 1 アカウントの無料枠内に収まる間は 0 円に近い（枠はアカウント内の全サイト合算なので、伸びたら再評価）。**定額 Pro $15（約 2,400 円）は、従量が月 2,400 円を超えると見込めるサイトだけ**検討（AWS_HOSTING_COST §0: M で従量約 2,430 円＝無料枠なし換算）。その場合 CSP が使えない点を先に開発者へ確認する。

## 2. テストサイトの実リソース

### 2.1 構成

```
利用者 → CloudFront（*.cloudfront.net・OAC・応答ヘッダ・URL 書き換え Function）→ S3 非公開 bucket の /site/ 配下
CMS（GCP afro-cms-publisher SA）→ ID トークン(aud=afro-cms-4a6ff/publish/{pid}) → STS AssumeRoleWithWebIdentity
   → 一時資格情報 → S3 PutObject/DeleteObject/HeadObject（/site/p/ /site/news/ /site/_cms/ だけ）＋ CloudFront CreateInvalidation
```

### 2.2 `infra/aws/cms-site.yaml`（パラメータ: SiteId=`cmstest`・CmsProjectId=`f2HCWbvzbuZHLB0K5fW8`・PublisherSaUniqueId・SitePrefixName=`site`）

| リソース | 設定 | aws.ts / 設計との対応 |
|---|---|---|
| S3 バケット `afro-cms-site-cmstest-{アカウントID}` | BPA 4 項目オン／BucketOwnerEnforced／SSE-S3／バージョニング有効（旧版 30 日で失効・削除マーカーの期限切れ処理・未完了 MPU 7 日で破棄）／**DeletionPolicy Retain**（顧客データ。消すときは人が空にする） | ACL を使わない・古い版へ戻せる（RUNBOOK §誤った内容） |
| バケットポリシー | `cloudfront.amazonaws.com` に `s3:GetObject` を **この Distribution の SourceArn 条件つき・Resource は `site/*` だけ**（L-1）／`aws:SecureTransport=false` を全拒否 | OAC 公式の形 [FACT: private-content-restricting-access-to-s3] |
| OAC | S3・SigV4・always | 同上 |
| CloudFront Function（viewer-request） | `/x/` → `/x/index.html`、拡張子の無いパス → `/x/index.html` | S3 REST オリジンは index を補わないため必要 [INFERENCE: OAC は REST オリジン。公式で「website endpoint は OAC 不可」を確認 FACT] |
| 応答ヘッダポリシー | HSTS 1 年・`X-Content-Type-Options: nosniff`・`X-Frame-Options: SAMEORIGIN`・`Referrer-Policy: strict-origin-when-cross-origin`。CSP はパラメータ（**既定 `object-src 'none'; base-uri 'self'; frame-ancestors 'self'`**。L-3。開発者が上書き）。CORS は付けない（`news/index.json` は同一オリジン取得） | ST-11（§6.4）。「2-aws」の実体 |
| Distribution | S3 オリジン（OriginPath `/site`）・`redirect-to-https`・GET/HEAD・Managed-CachingOptimized・http2and3・IPv6・PriceClass_200・DefaultRootObject `index.html`・403/404 → `/404.html`(404, TTL 60 秒)・既定証明書（独自ドメインはパラメータで有効化できる。既定証明書は最小 TLS を固定できない＝L-4 受容） | `Cache-Control: max-age=60, s-maxage=86400` はオリジンの値に従う [INFERENCE: CloudFront は s-maxage を優先すると理解。§7 手順 S-8 で `Age` ヘッダで確認する] |
| IAM ロール `afro-cms-publish-cmstest` | 信頼: `Federated: accounts.google.com`・`sts:AssumeRoleWithWebIdentity`・**すべて StringEquals**: `accounts.google.com:aud` = SA 数値 ID（azp）／`:oaud` = `afro-cms-4a6ff/publish/f2HCWbvzbuZHLB0K5fW8`（`buildAudience(pid)` と同形）／`:sub` = SA 数値 ID。MaxSessionDuration 3600（要求は 900 秒） | ST-02・ST-24・§6.6。条件キーの対応（`:aud`=azp があれば azp、`:oaud`=aud、`:sub`=sub）[FACT: IAM 公式 reference_policies_iam-condition-keys] |
| 同ロールの権限 | `s3:PutObject`・`s3:DeleteObject`・`s3:GetObject` を `…/site/p/*`・`…/site/news/*`・`…/site/_cms/*` **だけ**。`cloudfront:CreateInvalidation` を**この Distribution だけ**。ListBucket・PutObjectAcl・バケット設定なし | `GetObject` は HeadObject と `If-Match`（ETag 条件付き PUT）に必要 [FACT: S3 conditional-writes 公式]。`If-None-Match` は `PutObject` だけで足りる。HEAD の 403＝「無い」扱いは aws.ts の実装どおり（ListBucket なし） |

出力値（そのまま `setPublishTarget` の入力）: Region・Bucket・Prefix（`site/`）・DistributionId・DistributionDomain（baseUrl）・RoleArn。

- `prefix` は `site/`。[FACT: keys.ts `assertPrefix`] 空不可・`news/` `p/` `_cms/` で始まれない。そのためサイト全体を `site/` の下に置き、CloudFront の OriginPath を `/site` にした。開発者のデプロイ先も `s3://{bucket}/site/`。
- **IAM OIDC プロバイダは不要**（M-1）[FACT: IAM 公式 id_roles_create_for-idp_oidc 2026-12-10 — Google・Facebook・Amazon Cognito は AWS に組み込み済みで IAM IdP を別に作らない。Principal は `{"Federated":"accounts.google.com"}`]。S-6 ① が失敗したら、トークンのクレーム（`azp` の有無・audience の組み立て）を疑う（`azp` が無ければ `:aud` は audience 文字列と比べられ、拒否側に倒れる＝安全側の失敗）。
- **受容リスク**（security）: oaud 完全一致は「別サイトの roleArn の指定ミス」を防ぐ境界で、publisher SA 自体への境界ではない。SA で動くコード・Token Creator を持つ主体は全サイトのロールを引き受けられる。支えは GCP 側（SA で動くのは 3 関数だけ・Token Creator は 1 主体・G-6 の棚卸し）。

### 2.3 アカウントの土台（security M-2・M-3・M-5・L-5 反映）

| 置き場 | 内容 | 費用 |
|---|---|---|
| 管理アカウント `management-baseline.yaml`（ap-northeast-1） | **組織 Trail**（全アカウント・全リージョン・管理イベントのみ・ログ検証・専用バケットはバージョニング＋365 日失効）／組織全体の月次予算（実績 50%・100%・予測 100%）／**Cost Anomaly Detection**（サービス別・日次メール） | 0 円（1 本目の管理イベントは無料） |
| 管理アカウント `scp-guardrails.yaml`（us-east-1） | `afro-sites` へ **SCP**: `cloudtrail:Stop/Delete/Update/PutEventSelectors`・`organizations:LeaveOrganization`・`iam:CreateUser/CreateAccessKey/CreateLoginProfile`・`access-analyzer:DeleteAnalyzer` を拒否。**リージョン拒否は任意**（`RestrictRegions=true` で ap-northeast-1・us-east-1 以外を拒否。グローバルサービス `iam organizations route53 cloudfront sts budgets ce account support waf health sso` は除外。除外漏れで管理が止まるので既定は off） | 0 円 |
| `afro-sites` `account-baseline.yaml` | IAM Access Analyzer（アカウント） | 0 円 |
| 両アカウント `security-alerts.yaml`（**us-east-1**） | ルートのサインイン・コンソールログイン失敗 → EventBridge → SNS メール | 無料枠内 |
| 人手／CLI | メンバーアカウントの**ルート認証情報を「ルートアクセスの一元管理」で削除**（U-2 の後。管理アカウントで有効化）／管理アカウントのルート MFA／アカウント単位の S3 BPA | 0 円 |

[ASSUMPTION] 「ルートアクセスの一元管理」「CE 異常検知 CFN の `ThresholdExpression`」「SCP の効き（CFN で `AWS::Organizations::Policy` が us-east-1 のみ）」は私は公式で未確認（reviewer の指摘と CFN の一般仕様による）。B-2 の validate と B-3 で確かめる。データイベント・AWS Config・GuardDuty は有料のため既定では入れない（D-7）。

## 3. GCP 側の変更（**列挙のみ。実施しない**）

| # | 変更 | 備考 |
|---|---|---|
| G-1 | publisher SA の**数値 ID**を取得（`gcloud iam service-accounts describe afro-cms-publisher@afro-cms-4a6ff.iam.gserviceaccount.com --format='value(uniqueId)'`）→ `PublisherSaUniqueId` | 読み取りのみ。秘密ではない。**別 SA のトークンで AssumeRole が拒否される**確認（ST C-8）の基準になる |
| G-2 | 本番 functions の環境変数 `CMS_PUBLISH_MODE=aws`（再デプロイ） | 総スイッチ。案件の `publishTargets.mode` も `aws` のときだけ AWS を呼ぶので、テスト以外の pid は dryrun のまま [FACT: publish/index.ts:40]。**staging は常に dryrun**（実 AWS へ繋げるのは本番だけ＝本番テストになる） |
| G-3 | admin が `setPublishTarget`: `aws={region:'ap-northeast-1', bucket, prefix:'site/', distributionId, roleArn}`・`baseUrl=https://{DistributionDomain}`・まず `mode:'verifying'`（疎通＝AssumeRole 成功）→ `aws` | 値は CloudFormation の出力。秘密情報を含まない |
| G-4 | レイアウトの型の登録（`layoutHtml`。開発者が用意） | 無ければ最小 HTML で出る（§6.4） |
| G-5 | ADR_AWS_SDK_PUBLISH の**承認**（状態「提案・承認待ち」[FACT]）。SDK 3 本は `functions/package.json` に固定済み [FACT: 3.1187.0] | 承認前に G-2 をしない |
| G-6 | Release GO の証跡: publisher SA の IAM 棚卸し・Cloud Run invoker に `allUsers` が無い（RUNBOOK_CMS §2.1） | 既存手順 |
| G-8 | **コード変更の依頼（backend-engineer へ。私は変えない）**: §6.6 の `RoleSessionName cms-{pid の先頭 20}-{jobId の先頭 20}` と `aws.ts:74`（`cms-{pid}` のみ）が食い違う。ジョブ単位で CloudTrail から追えるよう、どちらかを正に揃える | M-4 |
| G-9 | （L-6・後続）`validateAwsTarget` は 12 桁のどのアカウントの roleArn も受ける。許可アカウント ID の allowlist を backend で検討 | admin は信頼済みなので LOW・受容 |
| G-7 | 文書: `LIVE_STAGES_5_8_DATA.md` §2.11 の `paths.page` 既定を `/p/{slug}/` へ（NC-A3 採用時）。`RUNBOOK_CMS.md` に実値の置き場（値は書かない）・戻し手順を追記 | 構築後に更新 |

## 4. 月額費用（円・税抜・1 USD=160 円・[INFERENCE: 公開単価と利用量の仮定。未計測]）

| 項目 | テストサイト（1 日数回のアクセス・数 MB） | 根拠 |
|---|---|---|
| CloudFront 転送・リクエスト | **0 円**（常時無料枠 1TB・1,000 万リクエスト内） | 公式 FACT（アカウント単位） |
| CloudFront Function | 0 円（200 万回無料枠内） | 同上 |
| 無効化 | 0 円（月 1,000 パス無料。1 公開 2〜3 パス＝§6.4） | 同上 |
| S3 保存・リクエスト | 1 円未満（$0.025/GB-月・PUT $0.0047/千件・AWS_HOSTING_COST §2.1） | |
| STS・IAM・OAC・応答ヘッダ・ACM | 0 円 | [ASSUMPTION: 追加料金なしと理解] |
| **サイト合計** | **約 0〜数円/月** | |
| CloudTrail（管理イベント 1 本目・イベント履歴） | 0 円（配信先 S3 の保存は 数 MB 未満＝1 円未満） | https://aws.amazon.com/cloudtrail/pricing/ [FACT] |
| Budgets（通知のみ・アクション予算なし） | 0 円 | https://aws.amazon.com/aws-cost-management/aws-budgets/pricing/ [FACT] |
| SCP・Access Analyzer（アカウント）・Organizations・Identity Center・Cost Anomaly Detection・アラート（EventBridge/SNS メール） | 0 円 | [ASSUMPTION: Access Analyzer 外部アクセスは追加料金なしと理解。上記 2 つは公式未確認] |
| **土台合計** | **約 0〜10 円/月**（組織 Trail バケットのバージョニング分を含む） | |
| （任意・D-7）サイトバケットの**書き込みのみ**データイベント | $0.10/10 万件。テストサイトは **1 円未満/月**。アイグラン M（月 50 公開×数ページ）でも数円 | https://aws.amazon.com/cloudtrail/pricing/ [FACT 単価] |

アイグラン想定（AWS_HOSTING_COST §0 構成 A・WAF なし・フォーム別）: S 約 370 円・M 約 2,430 円（いずれも**無料枠を使わない保守側**。アカウント内で無料枠を分け合う間は実額はこれより小さい）。**フォーム（SES・添付）は範囲外**。独自ドメインを使う場合は Route 53 ホストゾーン $0.50/月（約 80 円）が加わる（ACM は無料）。
実請求との突合は月次（初回は 2027-01 の請求で確認。未取得）。予算アラート 20 USD（約 3,200 円）は [TARGET]。

## 5. NC-A3 の推奨: **CMS ページは `/p/{slug}/`**（採用を推奨）

- 理由 ①[FACT] コードはすでに `p/{slug}/index.html`（keys.ts `buildKey`・`ALLOWED_ROOTS`）②`/{slug}/` だと slug が可変のため、IAM の Resource をバケット（サイト）全体に広げないと書けない（§6.6 の「空の prefix でバケット全体を与えない」に反する）③開発者の静的ページと衝突しない。
- 開発者のデプロイは**許可セット `AfroSiteDeployer`**（M-6。CMS のパスは IAM で Put/Delete 不可）で実行する。管理者権限や IAM ユーザーの鍵では配らない。`--exclude` は併用: `aws s3 sync ./dist s3://{bucket}/site/ --delete --exclude 'p/*' --exclude 'news/*' --exclude '_cms/*'`（§6.5。`--exclude` は同期元・先の双方に効くので `--delete` でも CMS のオブジェクトを消さない [INFERENCE: s3 sync の仕様。S-7 で空打ち（`--dryrun`）して確認]）。消された場合は `runCmsTickNow` の全件再配信。
- 見た目の URL を `/{slug}/` にしたい要望が出たら、CloudFront Function での書き換え（`/{slug}/` → `/p/{slug}/`）で対応できる（IAM は広げない）。

## 6. 範囲外（後で）

フォーム（SES・Lambda・API Gateway・添付）／独自ドメイン（Route 53・ACM us-east-1・DNS 切替）／WAF・ログ（CloudFront 標準ログ）／CloudWatch の外形監視と 5xx アラーム（CloudFront は us-east-1 のメトリクス）／GuardDuty・Config／お客様への移管（§13 納品）／本番の公開 URL を使う外形監視。

## 7. 展開手順（各段に確認と戻し。**「ユーザー」は人手、「こちら」は私たち**）

| 段 | 担当 | 内容 | 確認 | 戻し |
|---|---|---|---|---|
| **U-1** | ユーザー | **管理アカウントを作る**（会社の共有メール・支払い方法）。**ルートに MFA（パスキー or ハードウェア 2 本）**・ルートのアクセスキーを作らない・請求・セキュリティの代替連絡先・「IAM による請求情報へのアクセス」を有効化 | ルートで MFA 必須 | アカウント閉鎖（90 日以内は復旧可） |
| **U-2** | ユーザー | **Organizations を有効化 → `afro-sites` を作成**（別の共有メールエイリアス）→ 管理アカウントで「ルートアクセスの一元管理」を有効にし、**メンバーのルート認証情報を削除**（M-5）。単一アカウント案なら飛ばす＝D-1 | 組織図に 2 アカウント・メンバーにルート認証情報なし | メンバーを閉鎖 |
| **U-3** | ユーザー | **IAM Identity Center を ap-northeast-1 で有効化**（後から変更不可）→ ユーザー＋MFA → 許可セット `AfroPlatformAdmin`・`AfroReadOnly`・`AfroSiteDeployer`（`site-deployer-policy.json` を貼る。MFA は毎回・セッション 1 時間）を割り当て | SSO で `afro-sites` に入れる | 割り当て解除 |
| **U-4** | ユーザー | 渡す情報: アカウント ID 2 つ・組織 ID・SSO スタート URL・アラートの宛先メール（**鍵・パスワードは渡さない**） | | — |
| B-1 | こちら | `aws configure sso`（プロファイル `afro-sites` / `afro-mgmt`）。**最初に `aws sts get-caller-identity` で期待のアカウント ID と一致**を確認（既定プロファイルが他アカウント＝事故の予防） | ID 一致 | プロファイル削除 |
| B-2 | こちら | `cfn-lint`／`validate-template` で全テンプレートを検証（**未検証ドラフトのため最初に必ず**） | エラー 0 | 修正 |
| B-3 | こちら | 管理アカウント: `management-baseline`（ap-northeast-1）→ `scp-guardrails`（**us-east-1**）。`security-alerts`（us-east-1）を 2 アカウントへ。`afro-sites`: `account-baseline`＋アカウント BPA（CLI）。SNS の購読確認メールをユーザーが承認 | `get-trail-status` IsLogging・予算・異常検知・SCP が afro-sites に付いた・テスト通知 | `delete-stack`（バケットは Retain。**再作成時は同名で失敗するので先に空にして削除するか名前を変える**） |
| S-1 | こちら | G-1: SA 数値 ID を取得（読み取りのみ） | 数字 | — |
| S-2 | こちら | `cms-site` を `cmstest` で変更セット → ユーザーへ内容を見せる → 実行 | 変更セットは **7 種のリソース**（Bucket・BucketPolicy・OAC・Function・ResponseHeaders・Distribution・Role）だけ | `delete-stack`（Retain のバケットは残る。同名の再作成は失敗＝空にして手で削除するか SiteId を変える） |
| S-3 | こちら | 出力値を記録（RUNBOOK_CMS の置き場。値のみ・秘密なし） | | |
| S-4 | こちら | 架空の HTML を `site/index.html`・`404.html` に置く（`AfroSiteDeployer` で）。CloudFront が `Deployed` になるまで待つ | `/` が 200・`/zzz/` が 404 ページ・S3 の URL 直アクセスは 403 | オブジェクト削除（バージョニングで復元可） |
| S-5 | こちら | **ブラウザ（Chrome MCP）**で公開 URL を開き、応答ヘッダ（nosniff・HSTS・CSP 等）を確認 | ヘッダが付く | — |
| S-6 | こちら＋lead | **認証の否定試験**（ST C-8・T-10・T-11）。**ID トークンは持参人トークン**: 端末・ログ・チャットに貼らない・記録しない（900 秒のセッション 1 回で使い切る）。発行には publisher SA の Token Creator（1 主体だけ）が要る。**クレーム名だけ**確認（`azp` があること。値は記録しない）。<br>①正しい SA・audience → 成功 ②別主体のトークン（デプロイ担当の利用者トークン）→ 拒否 ③別 pid の audience → 拒否 ④範囲外キーへの Put（`site/index.html`・他 prefix）→ AccessDenied ⑤**範囲外キーの Get / Delete → AccessDenied** ⑥**ListBucket → 拒否** ⑦**別の DistributionId への CreateInvalidation → 拒否** ⑧**PutBucketPolicy・PutObjectAcl → 拒否** ⑨**`AfroSiteDeployer` で `site/p/x` へ Put → 拒否** | 結果を 9 件記録 | ロールを `delete-stack` |
| S-7 | こちら | G-5（ADR 承認）→ G-2 → G-3（`verifying` → `aws`）。`--dryrun` で `--exclude` を確認。D-7 を入れるなら書き込みデータイベントをサイトバケットへ | 疎通ログ・テスト案件でだけ AWS へ | **`setPublishTarget mode:'dryrun'`（案件単位・即時）→ 必要なら `CMS_PUBLISH_MODE` を戻して再デプロイ** |
| S-8 | こちら | テストサイトで 1 ページ公開 → `/p/{slug}/` が出る・`Age` で s-maxage を確認 → 更新 → 無効化 → 非公開で消える（`remove`） | 3 動作＋無効化パス ≦5 | S3 バージョニングで旧版へ |
| S-9 | こちら | 1 か月後: 請求・予算・Trail を確認し §4 を実測で更新 | | |

DB が絡む戻し・本番データ操作は発生しない。本番の Release GO は lead-architect。

## 8. 検証状況（正直に）

- 未実施: テンプレートの構文検証・実デプロイ・AssumeRole の実測・OIDC プロバイダの要否・s-maxage の効き・`s3 sync --exclude` の挙動。**この文書の構成は「設計」であって「動作確認済み」ではない。**
- 公式で確認した事実（2026-12-10）: CloudFront 定額プランの仕様と制約／IAM 条件キー（aud/oaud/sub）の対応／S3 条件付き書き込みの必要権限／OAC のバケットポリシー形・BucketOwnerEnforced 必須／CloudTrail 管理イベント 1 本目無料／Budgets 通知無料。
- 未確認: Identity Center・Organizations の料金ページ（Identity Center の料金 URL は 404）／ルートアクセスの一元管理・Cost Anomaly の CFN／Identity Center 許可セットの MFA「毎回」設定。
- 公式で追加確認（security、2026-12-10）: Google は組み込み IdP で IAM OIDC プロバイダ不要。

### 8.1 受容リスク・後続

| 項目 | 扱い |
|---|---|
| publisher SA が全サイトのロールを引き受けられる（oaud は指定ミス防止の境界） | 受容。GCP 側の統制（G-6）が支える |
| L-4 既定の `*.cloudfront.net` 証明書は最小 TLS を固定できない | テストサイトのみ受容。独自ドメインでは TLSv1.2_2021 |
| L-6 admin が他社アカウントの roleArn を設定できる | 受容（admin は信頼済み）。G-9 で allowlist を後続検討 |
| Put は CMS パス下で任意の Content-Type を書ける（許可リストはコード側のみ） | CSP 既定（L-3）で緩和 |
| D-7 を入れない場合、S3 への書き込みの実行者は追えない（AssumeRole は記録される） | 受容として記録 |

## 9. ユーザーへの確認事項（必要最小限）

| # | 決めること | 推奨（既定） |
|---|---|---|
| D-1 | アカウント構成: ①Organizations＋管理アカウント＋`afro-sites`（SCP・組織 Trail・ルート認証情報の一元削除が使える。追加費用 0）②単一アカウント（SCP が使えず、Trail のログを同じアカウントの管理者が消せる＝セキュリティ M-2・M-3 を満たせない） | ① |
| D-2 | 最初の接続先: 既存の試験用案件 `f2HCWbvzbuZHLB0K5fW8`（IAM_INVENTORY で「架空データだけ」[FACT]）か、新規か | 既存 |
| D-3 | 人手 U-1〜U-4（アカウント作成・MFA・Identity Center・支払い）とルート MFA の端末・共有メールアドレス | 共有メールを決める |
| D-4 | 予算アラートの月上限（20 USD＝約 3,200 円は仮置き）と通知先 | 20 USD |
| D-5 | NC-A3: CMS ページは `/p/{slug}/`（§5） | 採用 |
| D-6 | CloudFront は従量課金（定額プランは使わない。§1.3） | 従量 |
| D-7 | 継続費用が出る選択: **（推奨）サイトバケットの書き込みのみデータイベント**（テスト 1 円未満/月・誰が書いたかを追える）／GuardDuty・AWS Config・WAF・CloudFront 標準ログは**入れない** | データイベントだけ入れる |
| D-8 | SCP のリージョン制限（ap-northeast-1・us-east-1 のみ）を有効にするか | 既定 off（先に運用して除外漏れを確認） |
