# AFRO CMS 公開先 AWS の構築計画（テストサイトを最初の接続先に）

> 作成: 2026-12-10 platform-engineer。**文書と未検証のテンプレートのみ。AWS・GCP・Firebase の API は一切呼んでいない**（validate-template / cfn-lint も未実施。手元の認証情報が別アカウントを指すため）。
> ユーザー決定（2026-12-10）: AWS アカウントは AFRO が管理（お客様サイトは AFRO のアカウント内）／構成は「最も適切なもの」を選ぶ／最初の接続はテストサイト／フォーム（SES・添付）は今回の範囲外。
> ラベル: [FACT]=コード・公式で確認 / [INFERENCE] / [ASSUMPTION] / [UNKNOWN] / [DECISION]（推奨。ユーザー承認は §9）。公式の確認日は 2026-12-10。為替 1 USD = 160 円・税抜。
> 正: `LIVE_STAGES_5_8_DATA.md` §2.11・§6、`functions/src/cms/publish/{aws,keys,types}.ts`、`RUNBOOK_CMS.md`、`AWS_HOSTING_COST_2026-12.md`。ここに複製しない。
> 成果物（`infra/aws/`）: `cms-platform.yaml`（共有部品 1 組）・`cms-site.yaml`（サイト 1 つ分）・`cms-cert.yaml`（独自ドメインの証明書。us-east-1）・`account-baseline.yaml`（単一アカウントの土台）・`security-alerts.yaml`（us-east-1）・`deploy-site.sh` と `sites/*.env`（サイトごとの入力）・`site-deployer-policy.json`・`daily-permission-boundary.json`・`daily-permission-set-policy.json`・`cfn-service-role-policy.json`・`publish-boundary-policy.json`・`kvs-put.sh`。`later-organizations/` は**未使用**（将来の選択肢）。
> 改訂履歴: 2026-12-10 **D-6＝混在（PricingMode）反映**（cms-waf-shared / cms-waf-site / cms-site-budget / plan-usage-check 追加）→ 2026-12-10 security レビュー反映 → 同日 **ユーザー決定: ①アカウントは単一（最終）②WordPress 等からの静的サイト移行を 100 サイト規模で ③CMS のデータは Firebase のまま**を反映。移行手順は `docs/design/WP_STATIC_MIGRATION_CHECKLIST.md`（複製しない）。

## 0. データの境界（明示）

- **正本は Firebase のまま**: 案件・ページ（公開版・履歴）・お知らせ・証跡は Firestore、画像の原本は Cloud Storage。**AWS は「公開した結果の出力先」だけ**（HTML・`news/index.json`・変換済み画像）。AWS 側にデータベースは作らない。
- AWS の内容は**いつでも CMS の公開版から再生成できる**（全件再配信＝RUNBOOK_CMS の `runCmsTickNow`）。AWS のバックアップは正本の代わりにならない（S3 バージョニングは誤公開の戻し用）。
- 開発者の静的ファイル（`site/` の `p/` `news/` `_cms/` 以外）だけは AWS が唯一の置き場。**お客様ごとにソース（ビルド元）を別に保管する**（AWS のバケットを正本にしない）。

## 1. 推奨構成と理由

### 1.1 結論

| 項目 | 推奨 [DECISION] | 理由 |
|---|---|---|
| IaC | **CloudFormation（YAML 2 本）。aws-cli で deploy** | 追加依存ゼロ（aws-cli 2.24 は導入済み・terraform 未導入 [FACT: 依頼文]）。スタック削除＝戻し。サイトごとにパラメータだけ変えて再現。ドリフト検出・変更セットがある。CDK は Node 依存＋bootstrap の追加、Terraform は導入＋状態ファイルの置き場が要る。コンソール手作業は再現性・監査性がなく不採用（Identity Center・ルート設定など人手が必要な部分だけコンソール） |
| アカウント | **単一の AWS アカウント**（AFRO 管理。ユーザー決定・最終）。全お客様サイトのスタックをここに置く。Organizations・SCP・組織 Trail は `infra/aws/later-organizations/` に**未使用の下書き**として残すだけ（将来 2 アカウントへ分けたくなったときの選択肢） | 単一アカウントでは、管理者権限を持つ人が統制（Trail 停止など）を外せるのを**仕組みでは完全に防げない**。代わりに §2.3 の緩和（Object Lock のログ・日常用と緊急用の権限分離・拒否ポリシー・アラート）で「気づける・証拠が残る・うっかりを防ぐ」状態にする。残る危険は §8.1。お客様へ移管する案件は、同じテンプレートを別アカウントへ再デプロイし `roleArn` を差し替える |
| サイト単位 | **サイトごとにバケット・ディストリビューション・IAM ロール**（1 スタック）。**OAC・応答ヘッダポリシー・URL 書き換え/301 Function は共有部品（`cms-platform.yaml` のシャード）** | ロールの Resource・無効化の対象・OAC の SourceArn は 1 サイトに閉じられる（ST-04）。ただし公式のクォータ（§10.1）で、カスタム応答ヘッダポリシーは 1 アカウント 20・OAC と Function は 100 のため、サイトごとに作ると 20〜100 サイトで詰まる。共有部品化で 100 サイトまで追加申請なしで届く |
| S3 | 非公開・OAC・BucketOwnerEnforced・BPA 全オン・SSE-S3・バージョニング（旧版 30 日）・TLS 強制 | §6.6・ST-04。SSE-KMS にしない（CMS ロールに kms 権限を持たせない） |
| CloudFront 料金 | **混在（D-6・ユーザー決定 2026-12-10）**: サイトごとに `PricingMode` = `payg`（従量＋共有 WAF のレート制限）／`free`（Free プラン・最大 3）／`pro`（Pro プラン）。切替ルールは §1.3・§12.6 | 青天井の攻撃コストを避けたいサイトだけ固定額に寄せ、小サイトは安く保つ。100 サイトで約 7.4 万円/月（§12.4 D） |
| リージョン | バケット・ロール: ap-northeast-1。CloudFront は global。ACM は **us-east-1**（独自ドメイン時のみ）。テストサイトは独自ドメインなし（`*.cloudfront.net`） | [FACT] aws.ts: STS・S3 は `cfg.region`、CloudFront クライアントは `us-east-1` 固定 |

### 1.2 人のアクセス（長期鍵を作らない）

- **IAM Identity Center（ap-northeast-1 に有効化）**。許可セット 4 つ: **`AfroPlatformDaily`**（日常の構築。AWS 管理の PowerUserAccess＝IAM 管理を含まない＋`daily-permission-boundary.json` の Deny＋`iam:PassRole` を `afro-cfn-sites` にだけ・`iam:PassedToService=cloudformation.amazonaws.com` 条件つき＝`daily-permission-set-policy.json`。スタックの IAM ロール作成は CloudFormation サービスロール `afro-cfn-sites` が行う＝`cfn-service-role-policy.json`。**H-1 対策**: ロールの作成・インライン変更は**権限境界 `afro-cms-publish-boundary`（公開パスの読み書き削除＋無効化だけ。`publish-boundary-policy.json`）が付くものだけ**、境界の付け替え・外しは Deny、S3 は `afro-cms-site-*` に限定し `afro-cloudtrail-*` は明示 Deny。信頼ポリシーの中身は IAM 条件で縛れないので、境界が「昇格しても得られる上限」を公開パスに留める）・**`AfroBreakGlass`**（IAM 全権の緊急用。MFA・セッション 1 時間・使うたびにアラート。サービスロールの作成など年に数回）・`AfroReadOnly`・**`AfroSiteDeployer`**（開発者のサイトのデプロイ用＝`site/*` の Put/Delete のみ、`site/{p,news,_cms}/*` は明示 Deny。`site-deployer-policy.json`。M-6）。ユーザーは MFA 必須。IAM ユーザー・アクセスキーは 1 つも作らない。ローカルは `aws configure sso` → `aws sso login`（プロファイル `afro-sites`）。
- アプリ（CMS）は IAM ユーザーを持たない。GCP の publisher SA の ID トークン → `AssumeRoleWithWebIdentity`（900 秒）だけ [FACT: aws.ts]。
- [ASSUMPTION] Identity Center・Organizations の料金ページ: Identity Center の公式料金ページ URL は取得できず（404）。一般に追加料金なしと理解しているが未確認 → [ASSUMPTION] 無料。コンソールの請求画面で 1 か月後に 0 円を確認する。

### 1.3 CloudFront: 定額プランか従量課金か

| 事実（公式 2026-12-10） | 出典 |
|---|---|
| Free $0（100 万リクエスト・100GB・WAF ルール 5・**ログなし**）／ Pro $15（1,000 万・50TB・ログあり）／ Business $200。**超過料金なし**。プランは**ディストリビューション単位**・年間契約なし・Free は 1 アカウント 3 つまで・プラン 1 つにつきトップレベルドメイン 1 つ [FACT] | https://aws.amazon.com/cloudfront/pricing/ ／ https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html |
| **カスタム応答ヘッダポリシー（CSP・独自ヘッダ）は Business 以上**。Free / Pro は AWS 管理の応答ヘッダポリシーだけ [FACT] | 同上 |
| プランを使うには **WAF の Web ACL の関連付けが必須**（外せない）。管理は**コンソール／CLI／PricingPlanManager API**。CloudFormation で指定するプロパティは**確認できなかった** [FACT＋UNKNOWN: CFN 対応] | 同上 |
| 従量課金の常時無料枠: 月 1TB・1,000 万リクエスト・CloudFront Functions 200 万回。**アカウント単位** [FACT] | https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/（AWS_HOSTING_COST §2.1 経由） |

**判断 [DECISION・ユーザー決定 2026-12-10・D-6＝混在（§12 の案 D）]**: サイトごとに `PricingMode` を選ぶ（`infra/aws/cms-site.yaml`）。
- `payg`（既定）: 従量課金。共有 Function/KVS/応答ヘッダ（`cms-platform.yaml`）＋**共有 Web ACL のレート制限**（`cms-waf-shared.yaml`・us-east-1・全 payg サイトで 1 つ）。CSP を含む応答ヘッダを IaC で持てる。
- `free`: Free プラン（アカウントで 3 つまで）。最も露出の高い小サイト向け。専用 Function（**KVS なし＝301 不可**）・専用 Web ACL・AWS 管理の応答ヘッダのみ。
- `pro`: Pro プラン（約 2,400 円/月固定）。中・大サイト、固定費にしたい顧客向け。専用 Function＋専用 KVS（301 可）・専用 Web ACL・管理ヘッダのみ。
- **切替ルール**: payg→Pro＝サイトの従量額が **2 か月連続で 2,400 円超**、または**攻撃・ボット検知**（WAF のブロック急増）／Free→Pro＝Free の許容（100 万 req・100GB）の **80% 通知が 2 か月連続**／Pro→Business＝許容の 100% が 2 か月連続、または CSP カスタムポリシーが必要。手順と監視は §12.8。
- **CSP の差分**（plan §12.7）: Free/Pro では応答ヘッダに CSP を置けない（カスタムは Business 以上）。管理ポリシー（HSTS・nosniff・X-Frame-Options・Referrer-Policy）までで、**CSP の ST-11 要件は payg でのみ満たす**。CSP が必須のサイトは payg か Business。

## 2. テストサイトの実リソース

### 2.1 構成

```
利用者 → CloudFront（*.cloudfront.net・OAC・応答ヘッダ・URL 書き換え Function）→ S3 非公開 bucket の /site/ 配下
CMS（GCP afro-cms-publisher SA）→ ID トークン(aud=afro-cms-4a6ff/publish/{pid}) → STS AssumeRoleWithWebIdentity
   → 一時資格情報 → S3 PutObject/DeleteObject/HeadObject（/site/p/ /site/news/ /site/_cms/ だけ）＋ CloudFront CreateInvalidation
```

### 2.2 `infra/aws/cms-site.yaml`＋共有部品 `cms-platform.yaml`（OAC・応答ヘッダ・Function は共有部品へ移した。下表の「OAC」「Function」「応答ヘッダ」は共有部品の設定。サイト側パラメータ: SiteId=`cmstest`・CmsProjectId=`f2HCWbvzbuZHLB0K5fW8`・PublisherSaUniqueId・SitePrefixName=`site`）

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

> **PricingMode 追加（D-6）**: 上表は `payg` の構成。`free`/`pro` では「Function」「応答ヘッダポリシー」が**サイト専用 Function（pro は＋KVS）**と**AWS 管理 SecurityHeadersPolicy**に替わり、Distribution に `WebACLId` と `AWS::PricingPlanManager::Subscription` が加わる（§12.7）。OAC・バケット・ロールは共通。

出力値（そのまま `setPublishTarget` の入力）: Region・Bucket・Prefix（`site/`）・DistributionId・DistributionDomain（baseUrl）・RoleArn。

- `prefix` は `site/`。[FACT: keys.ts `assertPrefix`] 空不可・`news/` `p/` `_cms/` で始まれない。そのためサイト全体を `site/` の下に置き、CloudFront の OriginPath を `/site` にした。開発者のデプロイ先も `s3://{bucket}/site/`。
- **IAM OIDC プロバイダは不要**（M-1）[FACT: IAM 公式 id_roles_create_for-idp_oidc 2026-12-10 — Google・Facebook・Amazon Cognito は AWS に組み込み済みで IAM IdP を別に作らない。Principal は `{"Federated":"accounts.google.com"}`]。S-6 ① が失敗したら、トークンのクレーム（`azp` の有無・audience の組み立て）を疑う（`azp` が無ければ `:aud` は audience 文字列と比べられ、拒否側に倒れる＝安全側の失敗）。
- **受容リスク**（security）: oaud 完全一致は「別サイトの roleArn の指定ミス」を防ぐ境界で、publisher SA 自体への境界ではない。SA で動くコード・Token Creator を持つ主体は全サイトのロールを引き受けられる。支えは GCP 側（SA で動くのは 3 関数だけ・Token Creator は 1 主体・G-6 の棚卸し）。

### 2.3 単一アカウントの統制（security M-2・M-3・M-5・L-5 を単一アカウント向けに置き換え）

| 統制 | 実装 | 効果 |
|---|---|---|
| ログを消せない | `account-baseline.yaml`: CloudTrail（全リージョン・管理イベント・**ログファイル検証**）→ **専用バケット（S3 Object Lock・バージョニング・90 日保持）**。**D-9 決定: コンプライアンス・モード 90 日**（**取り消せない**: 90 日間は root でもログを消せず、ログバケットも期間が過ぎるまで削除できない。誤設定も直せない） | 管理者が Trail を止めても、**それまでのログは残る**。ログ検証で改ざんを検出 |
| 日常は弱い権限（H-1 反映） | `AfroPlatformDaily`（IAM 管理なし）と `AfroBreakGlass`（緊急のみ）を分ける（§1.2） | 日常の作業・端末の乗っ取りで統制が外れない |
| うっかり・乗っ取り対策の拒否 | `daily-permission-boundary.json`: `cloudtrail:StopLogging/DeleteTrail/UpdateTrail/PutEventSelectors`、ログバケットの削除・ポリシー・Object Lock の変更、`iam:CreateUser/CreateAccessKey/CreateLoginProfile`、Access Analyzer・アラートの削除を拒否 | 日常用の許可セットでは外せない |
| 通知（M-7・H-1(e)） | `security-alerts.yaml`（**us-east-1 と ap-northeast-1 の両方**）: **BreakGlass の許可セットでの API 呼び出し**／**Trail の改ざん**（StopLogging・DeleteTrail・UpdateTrail・PutEventSelectors）／**ログバケットの改ざん**（PutBucketPolicy・PutBucketObjectLockConfiguration・DeleteBucket 等）／**IAM ロール・ユーザー・鍵の変更**（CreateRole・UpdateAssumeRolePolicy・境界の変更ほか）／**Access Analyzer の検出**。いずれも管理イベント（無料）。**限界**: 削除時の `BypassGovernanceRetention` はデータイベントのため Trail に残らず通知もできない（D-7 決定でサイトバケットの書き込みデータイベントを入れるため、拾える範囲が増える） | 統制を外す操作に気づける |
| ルート | MFA（パスキー or ハードウェア 2 本）・**ルートのアクセスキーなし**・代替連絡先。`security-alerts.yaml`（**us-east-1**）でルートのサインインとコンソールのログイン失敗をメール通知 | ルートの使用に気づける |
| 検知 | IAM Access Analyzer（アカウント）・予算（D-4）・**Cost Anomaly Detection**（サービス別・日次） | 想定外の公開・課金に気づける |

[ASSUMPTION] Cost Anomaly の CFN の `ThresholdExpression`、Object Lock のバケット作成時の CFN 書式は公式で未確認。B-2 の validate で確認する。AWS 全体の権限を持つ人が IAM を書き換えれば統制を外せる点は §8.1 に正直に書く。サイトバケットの書き込みデータイベントは D-7 決定で入れる。AWS Config・GuardDuty は有料のため入れない。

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
| G-9 | 見える URL `/{slug}/` の読み替えの設計（§5 の①〜⑤）。platform-engineer＋security。AWS につなぐ前に必須 | 未着手 |
| G-7 | 文書: `LIVE_STAGES_5_8_DATA.md` §2.11 の `paths.page` 既定を `/p/{slug}/` へ（保管場所。見える URL は §5）。`RUNBOOK_CMS.md` に実値の置き場（値は書かない）・戻し手順を追記 | 構築後に更新 |

## 4. 月額費用（円・税抜・1 USD=160 円・[INFERENCE: 公開単価と利用量の仮定。未計測]）

| 項目 | テストサイト（1 日数回のアクセス・数 MB） | 根拠 |
|---|---|---|
| CloudFront 転送・リクエスト | **0 円**（常時無料枠 1TB・1,000 万リクエスト内） | 公式 FACT（アカウント単位） |
| CloudFront Function | 0 円（200 万回無料枠内） | 同上 |
| **WAF（D-6 混在・追加）** | **共有 Web ACL（payg 用）＝約 960 円/月（ACL $5＋ルール $1・2027-01-31 まで）＋$0.60/百万 req**。2027-02-01 以降は**保護リソース 1 件 $0.01/時≒約 1,170 円/月**（payg サイトごと）に変わる。Free/Pro のサイトは**プランに WAF が含まれる＝0 円**（専用 ACL） | https://aws.amazon.com/waf/pricing/（§12.1 F9）[FACT 単価]。レートベースルールの個別料金は公開ページに記載なし [UNKNOWN] |
| 無効化 | 0 円（月 1,000 パス無料。1 公開 2〜3 パス＝§6.4） | 同上 |
| S3 保存・リクエスト | 1 円未満（$0.025/GB-月・PUT $0.0047/千件・AWS_HOSTING_COST §2.1） | |
| STS・IAM・OAC・応答ヘッダ・ACM | 0 円 | [ASSUMPTION: 追加料金なしと理解] |
| **サイト合計（free プラン 1 サイト）** | **約 0〜数円/月**（payg 1 サイトだと共有 WAF の約 960 円が加わる＝§12.9 でテストサイトを free にする理由） | |
| CloudTrail（管理イベント 1 本目・イベント履歴） | 0 円（配信先 S3 の保存は 数 MB 未満＝1 円未満） | https://aws.amazon.com/cloudtrail/pricing/ [FACT] |
| Budgets（通知のみ・アクション予算なし） | 0 円 | https://aws.amazon.com/aws-cost-management/aws-budgets/pricing/ [FACT] |
| Access Analyzer（アカウント）・Identity Center・Cost Anomaly Detection・アラート（EventBridge/SNS メール）・共有 Function/KVS | 0 円（Identity Center は [ASSUMPTION]） | [ASSUMPTION: Access Analyzer 外部アクセスは追加料金なしと理解。上記 2 つは公式未確認] |
| Object Lock のログバケット（コンプライアンス・90 日保持。D-9） | 数 MB/月 → **1 円未満**。保持中は削除できず蓄積するため、サイトが増えても管理イベントのみなら年で数十 MB 程度 [INFERENCE] | |
| **土台合計** | **約 0〜10 円/月** | |
| （D-7 決定）サイトバケットの**書き込みのみ**データイベント | $0.10/10 万件。テストサイトは **1 円未満/月**。アイグラン M（月 50 公開×数ページ）でも数円 | https://aws.amazon.com/cloudtrail/pricing/ [FACT 単価] |

アイグラン想定（AWS_HOSTING_COST §0 構成 A・WAF なし・フォーム別）: S 約 370 円・M 約 2,430 円（いずれも**無料枠を使わない保守側**。アカウント内で無料枠を分け合う間は実額はこれより小さい）。**フォーム（SES・添付）は範囲外**。独自ドメインは **Route 53 へ移す（D-10 決定）ので、サイトごとにホストゾーン $0.50/月（約 80 円）が加わる**（ACM は無料）。月次予算は **10 USD（D-4 決定）**で、10 サイトごとに見直す。
**100 サイトの目安は D-6（混在）を採用したので §12.4 の D 列（約 7.4 万円/月・WAF 込み）を正とする。以下は旧前提（従量のみ・WAF なし）の参考値**（AWS_HOSTING_COST §0 の S 構成を 100 件・WAF なし・フォームなし・[INFERENCE]）: 固定費（Trail・予算）は 100 サイトでもほぼ増えない。サイト単位の費用は転送量・リクエスト次第で、**無料枠（1TB・1,000 万リクエスト）はアカウント合算で 100 サイトで分け合う**ため、無料枠分を引かずに S 想定（約 370 円/サイト）で積むと **約 3.7 万円/月**、無料枠が効けば最大で約 1,000 万リクエスト・1TB 分の値引き。独自ドメインは Route 53（D-10）→ 1 ゾーン約 80 円/月 → **100 ゾーンで約 8,000 円/月（約 50 USD）**。予算 10 USD はサイト数に応じて引き上げる前提（D-4）。実測は S-9 と月次の突合で更新。
実請求との突合は月次（初回は 2027-01 の請求で確認。未取得）。予算アラートは **10 USD（約 1,600 円。D-4 決定）**。`account-baseline.yaml` の `MonthlyBudgetUsd` 既定値も 10。

## 5. NC-A3: **保管は `p/{slug}/`、見える URL は `/{slug}/`**（D-5。2026-12-10 ユーザー決定で改訂）

**決定 2026-12-10（ユーザー）: お客様・訪問者に見える URL は `/{slug}/`（`/p/` を付けない）。`p/` は AWS の中の保管場所の名前としてだけ残し、CloudFront で読み替える**。理由: お客様の独自ドメインに意味のない `/p/` が入るのは不自然で、WordPress から移すと URL が全部変わり 301 と検索順位の危険が増える。以下の①〜③（書き込み権限を `p/` に閉じる）は保管場所の話としてそのまま有効。


- 理由 ①[FACT] コードはすでに `p/{slug}/index.html`（keys.ts `buildKey`・`ALLOWED_ROOTS`）②`/{slug}/` だと slug が可変のため、IAM の Resource をバケット（サイト）全体に広げないと書けない（§6.6 の「空の prefix でバケット全体を与えない」に反する）③開発者の静的ページと衝突しない。
- 開発者のデプロイは**許可セット `AfroSiteDeployer`**（M-6。CMS のパスは IAM で Put/Delete 不可）で実行する。管理者権限や IAM ユーザーの鍵では配らない。`--exclude` は併用: `aws s3 sync ./dist s3://{bucket}/site/ --delete --exclude 'p/*' --exclude 'news/*' --exclude '_cms/*'`（§6.5。`--exclude` は同期元・先の双方に効くので `--delete` でも CMS のオブジェクトを消さない [INFERENCE: s3 sync の仕様。S-7 で空打ち（`--dryrun`）して確認]）。消された場合は `runCmsTickNow` の全件再配信。
- 見える URL `/{slug}/` → 保管 `p/{slug}/` の読み替えは CloudFront 側で行う（IAM は広げない）。**未設計（G-9）**: ①CMS のページか開発者のページかを入口で見分ける方法（CMS に KVS 等への書き込み権限を足すなら security の再確認）②CMS のスラッグと開発者のページ名の衝突を公開前に止める ③お知らせは `/news/{slug}/`（保管と同じ）④free（KVS なし）で同じことができるか ⑤CMS の画面の URL 表示（いま `/{slug}`・`/journal/{slug}`）を実際の URL に合わせる。
- **G-9 設計案（platform-engineer 2026-12-10・[PROPOSAL] 未承認・security 未レビュー）**: 開発者が deploy 時に「開発者ページの一覧」を登録し、Function は 301 を引いた後、**一覧に無い 1 段・拡張子なしの `/x/` を `p/x/index.html` へ読み替える**（多段・`/news/`・`/_cms/` はそのまま）。一覧の置き場は payg/pro＝KVS（`dev#{host}/{x}`）、free＝専用 Function のコード（パラメータ `DevPaths`）。一覧は deploy スクリプトが同期元の最上位名から自動生成し、同じ一覧を CMS の `excludedPaths` に登録して既存の `assertSlug` で衝突を公開前に拒否。予約語に `p`・`api` を追加。**CMS の公開ロールの IAM は変えない**。不採用: (a) CMS が KVS に書く＝共有 KVS で他サイトの 301 まで書けるようになる・free 不可／(b) origin group の 404 フェイルオーバー＝定額プランは Premium のみ [FACT: flat-rate-pricing-plan] で free/pro 不可。コード: 無効化を見える URL `/{slug}/` と `/p/{slug}/index.html` の 2 本に（[FACT: invalidation-specifying-objects] 書き換え前後の両方を推奨）・画面の URL 表示・Function と deploy スクリプト。B-2/S-8 で確認: 書き換え後のキャッシュキーと無効化・KVS 2 回参照の実行制限 [UNKNOWN]・free の `DevPaths` が 10KB に収まるか・`/p/x/` の二重 URL を canonical か 301 で整理。security に見てもらう点: 一覧の改ざん経路・deploy スクリプトの KVS 書込み範囲・`excludedPaths` 登録の認可。

## 6. 範囲外（後で）

フォーム（SES・Lambda・API Gateway・添付。移行チェックリスト参照）／WAF・ログ（CloudFront 標準ログ）／CloudWatch の外形監視と 5xx アラーム（CloudFront は us-east-1 のメトリクス）／GuardDuty・Config／お客様への移管（§13 納品）／本番の公開 URL を使う外形監視。

## 7. 展開手順（各段に確認と戻し。**「ユーザー」は人手、「こちら」は私たち**）

| 段 | 担当 | 内容 | 確認 | 戻し |
|---|---|---|---|---|
| **U-1** | ユーザー | **アカウントを 1 つ作る**（会社の共有メール・支払い方法）。**ルートに MFA（パスキー or ハードウェア 2 本）**・ルートのアクセスキーを作らない・請求・セキュリティの代替連絡先・IAM による請求情報アクセスを有効化・**課金のコスト配賦タグ `customer` `site` を有効化**（反映に最大 24 時間。タグが付いた後に選べる） | ルートで MFA 必須 | アカウント閉鎖 |
| **U-2** | ユーザー | **IAM Identity Center を ap-northeast-1 で有効化**（後から変更不可）→ ユーザー＋MFA → 許可セット `AfroBreakGlass`（AdministratorAccess・1 時間）だけを先に割り当て | SSO ログイン | 割り当て解除 |
| **U-3** | ユーザー | こちらへ渡す: アカウント ID・SSO スタート URL・アラート宛先メール（**鍵・パスワードは渡さない**） | | — |
| B-1 | こちら | `aws configure sso`（`afro`）。**`aws sts get-caller-identity` が期待のアカウント ID と一致**を確認 | ID 一致 | プロファイル削除 |
| B-2 | こちら | `cfn-lint`／`validate-template` を全テンプレートに（**未検証ドラフトのため最初に必ず**） | エラー 0 | 修正 |
| B-3 | こちら（BreakGlass） | `account-baseline`（ap-northeast-1）・`security-alerts`（**us-east-1 と ap-northeast-1 の両方**）・アカウント BPA（CLI）。`account-baseline` が権限境界 `afro-cms-publish-boundary` も作る。**サービスロール `afro-cfn-sites`**（`cfn-service-role-policy.json`）と許可セット `AfroPlatformDaily`・`AfroReadOnly`・`AfroSiteDeployer` を作る（許可セットはユーザーが Identity Center で作成する場合あり）。以降の作業は Daily で | `get-trail-status` IsLogging・Object Lock が有効（`get-object-lock-configuration`）・予算・SNS 購読確認・Daily では `iam:CreateUser` と `iam:PutRolePermissionsBoundary` が拒否される・**Daily から境界なしのロールを作るスタックが失敗する（H-1 の否定試験）**・**境界なしの PutRolePolicy も拒否される（境界の条件が PutRolePolicy に効くことは推測＝ここで確認）**・`ACCOUNT_ID` の置き換え漏れが無い（漏れは作成失敗＝閉じる側）・アラート 5 種のテスト発火 | `delete-stack`（バケットは Retain。**Object Lock の保持期間内は消せない**＝作り直す前に名前を変える） |
| B-4 | こちら | `cms-platform`（s1）を作る | 出力 3 つ（OAC・Headers・Function） | `delete-stack`（サイトが参照中は不可） |
| S-1 | こちら | G-1: SA 数値 ID を取得（読み取りのみ） | 数字 | — |
| S-2 | こちら | `deploy-site.sh sites/cmstest.env`（変更セットで止まる）→ ユーザーへ内容を見せる → 実行 | 変更セットは **5 種**（Bucket・BucketPolicy・Distribution・Role＋出力）。OAC・Function・Headers は共有を参照 | `delete-stack`（Retain のバケットは残る。同名再作成は失敗＝空にして手で削除するか SiteId を変える） |
| S-3 | こちら | 出力値を記録（RUNBOOK_CMS の置き場。値のみ） | | |
| S-4 | こちら | 架空の HTML を `site/index.html`・`404.html` に置く（`AfroSiteDeployer`）。Deployed 待ち | `/` 200・`/zzz/` 404・S3 直アクセス 403 | オブジェクト削除（バージョニングで復元可） |
| S-5 | こちら | ブラウザ（Chrome MCP）で応答ヘッダ（nosniff・HSTS・CSP）を確認 | ヘッダが付く | — |
| S-6 | こちら＋lead | **認証の否定試験**（ST C-8・T-10・T-11）。**ID トークンは持参人トークン**: 端末・ログ・チャットに貼らない・記録しない（900 秒のセッション 1 回で使い切る）。発行には publisher SA の Token Creator（1 主体だけ）が要る。**クレーム名だけ**確認（`azp` があること）。①正しい SA・audience → 成功 ②別主体のトークン → 拒否 ③別 pid の audience → 拒否 ④範囲外キーへの Put → AccessDenied ⑤範囲外の Get / Delete → AccessDenied ⑥ListBucket → 拒否 ⑦別の DistributionId への CreateInvalidation → 拒否 ⑧PutBucketPolicy・PutObjectAcl → 拒否 ⑨`AfroSiteDeployer` で `site/p/x` へ Put → 拒否 | 9 件の結果を記録 | ロールを `delete-stack` |
| S-7 | こちら | G-5（ADR 承認）→ G-2 → G-3（`verifying` → `aws`）。`--dryrun` で `--exclude` を確認。D-7 を入れるなら書き込みデータイベントを設定 | 疎通ログ・テスト案件でだけ AWS へ | **`setPublishTarget mode:'dryrun'`（案件単位・即時）→ 必要なら `CMS_PUBLISH_MODE` を戻して再デプロイ** |
| S-8 | こちら | テストサイトで 1 ページ公開 → 見える URL `/{slug}/` で表示（保管は `p/{slug}/`。G-9 の後）・`Age` で s-maxage 確認 → 更新 → 無効化 → 非公開で消える | 3 動作＋無効化 ≦5 | S3 バージョニングで旧版へ |
| S-9 | こちら | 1 か月後: 請求・予算・Trail・コスト配賦タグを確認し §4 を実測で更新 | | |
| **以降** | こちら | サイトを増やす手順は §10.5（`sites/*.env` を足して `deploy-site.sh`） | | |

DB が絡む戻し・本番データ操作は発生しない（CMS の正本は Firebase）。本番の Release GO は lead-architect。

## 8. 検証状況（正直に）

- 未実施（D-6 追加分を含む）: `cms-waf-shared.yaml`・`cms-waf-site.yaml`・`cms-site-budget.yaml`・`cms-site.yaml` の PricingMode 分岐の cfn-lint／validate（B-2）。`AWS::PricingPlanManager::Subscription` の書式・UsageLevel の値・IAM アクション接頭辞・CLI 名（approve-paid-subscription）・プラン上の PriceClass 指定可否・管理ポリシー ID 67f7725c-… の実在は**未確認**（§12.10）。
- 未実施: テンプレートの構文検証・実デプロイ・AssumeRole の実測・OIDC プロバイダの要否・s-maxage の効き・`s3 sync --exclude` の挙動。**この文書の構成は「設計」であって「動作確認済み」ではない。**
- 公式で確認した事実（2026-12-10）: CloudFront 定額プランの仕様と制約／IAM 条件キー（aud/oaud/sub）の対応／S3 条件付き書き込みの必要権限／OAC のバケットポリシー形・BucketOwnerEnforced 必須／CloudTrail 管理イベント 1 本目無料／Budgets 通知無料。
- 未確認: Identity Center・Organizations の料金ページ（Identity Center の料金 URL は 404）／ルートアクセスの一元管理・Cost Anomaly の CFN／Identity Center 許可セットの MFA「毎回」設定。
- 公式で追加確認（security、2026-12-10）: Google は組み込み IdP で IAM OIDC プロバイダ不要。

### 8.1 残存リスク・受容・後続（正直に）

| 項目 | 扱い |
|---|---|
| **単一アカウントでは、IAM 全権（BreakGlass／ルート）を持つ人は統制を外せる**（Trail 停止・拒否ポリシーの外し・アラートの削除）。仕組みで完全には防げない | 緩和のみ: Object Lock が**過去のログを残す**（ガバナンスは特権で解除可、コンプライアンスは不可）／BreakGlass は MFA・1 時間・使用でアラート（M-7）。BreakGlass の人が悪意なら外せる（人の運用で受容）。分けたくなったら `later-organizations/` へ |
| **Daily は IAM を直接持たないが、サービスロール経由で境界つきロールを作れる**（M-8）。作れるロールの上限は境界＝**全サイトの公開パス（S3 の `p/` `news/` `_cms/` の読み書き削除）と無効化**。H-1 の修正前（境界なし）は Daily で管理者相当に昇格できた＝**修正を入れるまで B-3 以降に進まない** | 境界・Put/Delete 境界の Deny・S3 の絞り込み・IAM 変更の通知（H-1）。B-3 の否定試験で確認 |
| **境界つきロールの信頼ポリシーは条件で縛れない**（UpdateAssumeRolePolicy）。外部アカウントへ信頼を付け替えると、SSO を止めても残る裏口になり、全サイトの公開パスと無効化に届く（セキュリティ再確認 922b05c・MEDIUM 受容） | 通知 `afro-iam-role-change` と Access Analyzer の検出で気づく。**対応（RUNBOOK）: 通知を受けたら BreakGlass で該当ロールの信頼ポリシーを元に戻す（または削除）→ CloudTrail で実行者を特定 → その人の許可セットを外す** |
| **KVS に書ける人は、同じシャードの全サイトの 301 を変えられる**（PowerUser も書ける）。301 はブラウザにキャッシュされ、戻しに時間がかかる | `kvs-put.sh` だけで登録（M-9。§10.5）。手書きは運用で禁止（技術的にブロックはできない）。差分は TASK に記録 |
| 同一アカウントに全お客様のサイト＝**1 つの障害・乗っ取りが全サイトに及ぶ**。無料枠・クォータも共有 | 受容（ユーザー決定）。サイトごとのロール・バケット・OAC 条件で横の影響は小さくする。お客様ごとのコスト・移管はタグ（§10.3）で追える |
| publisher SA が全サイトのロールを引き受けられる（oaud は指定ミス防止の境界） | 受容。GCP 側の統制（G-6）が支える |
| L-4 既定の `*.cloudfront.net` 証明書は最小 TLS を固定できない | テストサイトのみ受容。独自ドメインは TLSv1.2_2021 |
| L-6 admin が他社アカウントの roleArn を設定できる | 受容。G-9 で allowlist を後続検討 |
| Put は CMS パス下で任意の Content-Type を書ける（許可リストはコード側のみ） | CSP 既定（L-3）で緩和（**payg のみ**。Free/Pro は CSP が置けず緩和なし＝残存リスク。管理ヘッダ 4 種で nosniff 等は付く）|
| **Free/Pro に CSP なし**（カスタム応答ヘッダは Business 以上。L-3 の `object-src 'none'; base-uri 'self'` が付かない）。CSP が必須のサイトは payg か Business | 受容（D-6 の代償）。viewer-response 関数での代替は未実装 [INFERENCE]。S-5 で管理ポリシーの実ヘッダを確認 |
| **有料プランの承認・プラン変更・予算の削除**（M-10） | Daily は拒否（`daily-permission-boundary.json`）＝BreakGlass で実行。EventBridge（`security-alerts.yaml` の PlanChange・BudgetChange）で通知。アクション名・イベント名は [UNKNOWN]→B-2 |
| 共有 ACL のレート集計が**全サイト合算か Distribution ごとか**は [UNKNOWN] | B-2 で実測。合算なら同じ IP が別サイトで誤ブロックされうる → 集計キーを IP＋Host に。Count は 7 日以内・終了日を TASK に記録 |
| D-7 を入れない場合、S3 への書き込みの実行者は追えない（AssumeRole は記録される） | 受容として記録 |
| 共有部品（Function・KVS）の不具合・誤更新が 1 シャードの全サイトに及ぶ | 変更セット＋テストサイトで先に確認してから共有部品を更新。シャードを 2 つに分けると半分で済む |

## 9. ユーザーへの確認事項（必要最小限）

**決定済み（2026-12-10・ユーザー最終決定）**: D-1 単一アカウント／規模は 100 サイト想定・WordPress 等から静的サイトへ移行／CMS のデータは Firebase のまま。D-2 最初の接続先＝試験用案件 `f2HCWbvzbuZHLB0K5fW8`（架空データのみ [FACT: IAM_INVENTORY]）／D-4 予算＝月 10 USD（サイト数に応じて見直す）／D-5 NC-A3＝保管 `p/{slug}/`・**見える URL は `/{slug}/`**（2026-12-10 改訂。§5）／D-6 CloudFront＝**混在（PricingMode: payg / free / pro）**（**ユーザー決定 2026-12-10・§12 の案 D**。旧「従量課金のみ」は置換）／D-7 サイトバケット（`afro-cms-site-*`）の**書き込みのみ**データイベントを入れる（GuardDuty・Config・WAF・標準ログは入れない）／D-8 リージョン制限は実施しない（単一アカウントでは SCP 不可）／D-9 ログの Object Lock＝**コンプライアンス・90 日**（**取り消せない**: 90 日間は root でもログを消せず、ログバケットも期間が過ぎるまで削除できない）／D-10 顧客ドメインは **Route 53 へ移す**（サイトごとにホストゾーン 約 0.5 USD/月。`cms-dns.yaml`）／D-11 クォータ申請は今は出さない（独自の応答ヘッダポリシーが必要なサイトが約 15 に達する前に申請。§10.1）。

**残る＝ユーザー作業のみ（Organizations の手順は無い）**: U-1 アカウント作成＋ルートの MFA・ルートの鍵なし・請求/セキュリティ連絡先／U-2 Identity Center（東京）有効化＋ユーザー MFA／U-3 アカウント ID・SSO スタート URL・アラート宛先メールをこちらへ渡す。D-3（共有メールと MFA 端末を決める）は U-1 に含まれる。

| # | 決めたこと | 決定 | 状態 |
|---|---|---|---|
| D-3 | U-1〜U-3 の人手作業（共有メール・ルート MFA 端末） | U-1 の中で決める | U 作業待ち |
| D-4 | 予算アラート月上限 | **10 USD**（10 サイトごとに見直し）・通知先は U-3 のメール | 決定 2026-12-10 |
| D-5 | CMS ページの URL | 見える URL は `/{slug}/`（`/p/` 無し）。保管は `p/{slug}/`、CloudFront で読み替え（§5・G-9） | 決定 2026-12-10（改訂） |
| D-6 | CloudFront 料金方式 | **2026-12-10 ユーザー: free（定額の無料プラン）は使わない。料金方式（payg と pro の使い分け・お客様への請求）は未決**（以下は決定時の内容。free の部分は無効。§5 G-9 の free 用 `DevPaths`・§12.9 も見直し）。旧: **混在**: payg（従量＋共有 WAF レート制限）／Free（最大 3）／Pro。payg→Pro＝従量額が 2 か月連続 2,400 円超 or 攻撃・ボット検知、Free→Pro＝80% 通知 2 か月連続（§12.6） | 決定 2026-12-10 |
| D-7 | データイベント | サイトバケットの書き込みのみ（`account-baseline.yaml` の AdvancedEventSelectors） | 決定 2026-12-10 |
| D-9 | ログの Object Lock | **コンプライアンス 90 日。取り消せない**（root でも 90 日削除不可・ログバケットは期間が過ぎるまで削除不可・誤設定は直せない）。費用は 1 円未満/月 | 決定 2026-12-10 |
| D-10 | 独自ドメインの DNS | **Route 53 へ移す**（1 ゾーン約 0.5 USD/月・apex も Alias 可）。現行レコード全件の書き出し・TTL 短縮・移行後の突合・メール確認が必須（移行チェックリスト） | 決定 2026-12-10 |
| D-11 | クォータ申請 | 今は出さない。独自応答ヘッダポリシーが必要なサイトが約 15 になる前に申請（§10.1）。無料 | 決定 2026-12-10 |

[ASSUMPTION] 上記に対応するテンプレート（`account-baseline.yaml` の AdvancedEventSelectors・Object Lock・`cms-dns.yaml`）は**未検証**。B-2 の validate で書式を確認する。

## 10. 100 サイト規模の運用（移行手順は `docs/design/WP_STATIC_MIGRATION_CHECKLIST.md` を正とし、ここに複製しない）

### 10.1 公式の既定クォータ（確認日 2026-12-10。[FACT] 公式ドキュメント。アカウントの実値は Service Quotas で `list-service-quotas` して確認＝未実施）

| 項目 | 既定 | 調整 | 100 サイトでの判断 | 出典 |
|---|---|---|---|---|
| CloudFront Distribution / アカウント | **500** | 可 | 足りる（サイト 1 つ＝1 つ）。**申請不要** | docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-limits.html |
| OAC / アカウント | **100** | 可 | サイトごとだと 100 で上限ちょうど → **共有 OAC**（1 OAC に 100 Distribution まで）。申請不要 | 同上 |
| カスタム応答ヘッダポリシー / アカウント | **20** | 可 | **サイトごとだと 20 サイトで詰まる** → 共有ポリシー（1 ポリシーに 100 Distribution まで）。サイト固有 CSP は個別ポリシーで、20 を超える見込みなら申請 | 同上 |
| CloudFront Functions / アカウント | **100**（1 関数 10KB・**サイズは調整不可**） | 数は未記載 | 共有 Function 1 つ（シャードごと）。1 関数に付けられる Distribution は **100（調整可の表記なし）** → **90 サイトごとにシャードを分ける**（100 サイトで 2 組） | 同上 |
| KeyValueStore / アカウント・Function あたり | **200**・1 Function に **1 つ**・1 つ **5MB**（キー 512B・値 1KB） | アカウントの数は可 | 共有 KVS にホスト＋パスで入れる。5MB で**おおよそ数万件**の 301。巨大な転送表のサイトは専用 Function＋KVS（100/200 の範囲） | 同上 |
| 代替ドメイン名（CNAME）/ Distribution | **100** | 可 | 十分（apex＋www） | 同上 |
| Distribution に付けられる証明書 | 1（SNI は数の上限なし。専用 IP は 2/アカウント＝使わない） | 専用 IP のみ可 | SNI のみ使う | 同上 |
| 無効化 | **150 パス/秒**・ワイルドカード **1 件/秒** | — | CMS は 1 公開 ≦5 パス（ST-23）。**全サイト一斉再配信を `/*` で連発しない** | 同上 |
| ACM 証明書 / リージョン | **2,500**（年 5,000）・1 証明書 **10 名**（最大 100 まで申請可） | 可 | 100 サイトで十分。**us-east-1 のリージョンの枠** | docs.aws.amazon.com/acm/latest/userguide/acm-limits.html |
| S3 バケット / アカウント | **10,000**（上げる申請は us-east-1 の Service Quotas） | 可 | 100 で十分 | docs.aws.amazon.com/AmazonS3/latest/userguide/BucketRestrictions.html |
| IAM ロール / アカウント | **1,000**（最大 10,000・自動承認） | 可 | 100 で十分。**ロール信頼ポリシーは 2,048 文字（最大 8,192）**＝本テンプレートは数百文字で収まる | docs.aws.amazon.com/IAM/latest/UserGuide/reference_iam-quotas.html |
| CloudFormation スタック / リージョン | **300,000** | 可 | 十分。テンプレート 1 つ 51,200 バイト以下（本テンプレートは数 KB） | docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/cloudformation-limits.html |
| Route 53 ホストゾーン / アカウント | **500**（us-east-1 の Service Quotas） | 可 | D-10 で②を多用しても 100 は収まる | docs.aws.amazon.com/Route53/latest/DeveloperGuide/DNSLimitations.html |
| CloudFront 定額プラン | プラン 100・Free 3 / アカウント | 不可 | D-6 混在で使う。Free は 3 つまで、Pro 以上は合計で 100 まで（§10.6） | flat-rate-pricing-plan.html |

**結論 [INFERENCE]**: 設計どおり共有部品を使えば、100 サイトまで**クォータ申請は必須ではない**（最小は Function の 100/組＝シャード分割で回避）。ただし次を超える前に申請する: ①独自 CSP を持つサイトが 15 を超える（応答ヘッダポリシー 20）→ 引き上げ申請／②Function・OAC の「同時に付けられる Distribution 100」はシャードで対処（申請不可の項目あり）。**未確認 [UNKNOWN]**: マネージドの `CachingOptimized` ポリシーに「同じキャッシュポリシーに付けられる Distribution は 100」が当たるか（公式表はカスタムと管理ポリシーを区別していない）→ **50 サイト到達前に Service Quotas と実際の関連付けで確認し、当たる場合は 2 つ目の管理ポリシー（CachingOptimizedForUncompressedObjects）かシャードで分ける**（D-11）。

### 10.2 サイトごとの作成の自動化（StackSets なし）

- `infra/aws/sites/{siteId}.env`（秘密なし。SITE_ID・CUSTOMER_ID・CMS_PID・SA_UNIQUE_ID・SHARD・任意で DOMAIN・CERT_ARN）を Git に置き、`deploy-site.sh` が `cms-site.yaml` を**サイトごとの名前つきスタック**（`afro-cms-site-{siteId}`）として変更セットで作る。実行は 1 サイトずつ（レビューしてから実行）。100 サイトの一括更新はスクリプトのループで、**先にテストサイトで確認 → 数サイト → 残り**の順（共有部品を変えるときは特に）。
- StackSets は単一アカウントでは不要（複数アカウント・リージョン向け）。CDK/Terraform は入れない（plan §1.1）。
- 共有部品（`cms-platform.yaml`）は 90 サイトごとに ShardId を増やす（s1→s2）。

### 10.3 名前・タグ（お客様別のコスト配賦）

- リソース名: バケット `afro-cms-site-{siteId}-{アカウント ID}`・ロール `afro-cms-publish-{siteId}`・スタック `afro-cms-site-{siteId}`。`siteId` は英小文字・数字・ハイフン（お客様略称＋用途。例 `aigran-recruit`）。
- **タグ（スタックタグとして全リソースへ）**: `app=afro-cms`・`site={siteId}`・`customer={customerId}`。課金のコスト配賦タグとして `customer`・`site` を有効化（U-1。有効化は**タグが付いたリソースが現れてから**）。Cost Explorer を `customer` で絞り、請求を案件別に突合する。**CloudFront の Function・KVS・OAC など共有部品は案件に配賦できない**（`app` のみ）→ 共有費用は 0 円近いので按分しない。

### 10.4 独自ドメイン・ACM

- 証明書: `cms-cert.yaml`（**us-east-1**）で DNS 検証。サイトごとに 1 枚（apex＋www で 2 名。既定上限 10 名）。検証用 CNAME は **Route 53 のゾーン（D-10）**へ追加（`cms-dns.yaml` のゾーン作成後、ACM が示す CNAME を手動で追加。テンプレートでは重複して作らない）。発行後、ARN を `sites/{siteId}.env` の `CERT_ARN`、ドメインを `DOMAIN` に入れて `cms-site` を更新（Alias と証明書が付く）。
- DNS（D-10 決定: Route 53 へ移す）: `cms-dns.yaml` で顧客ドメインのパブリックホストゾーン（約 0.5 USD/月・サイトごと）と、CloudFront への A/AAAA Alias（apex・www。Alias 用ホストゾーン ID は固定 `Z2FDTNDATAQYW2`）を作る。**NS の変更（レジストラ側）はお客様またはドメイン管理者の作業**。移す前に**現行の全レコードを書き出し**（MX・TXT の SPF/DKIM/DMARC・確認用 TXT・サブドメイン・CAA）、**TTL を先に下げ**、新ゾーンへ登録して**突合**、切替後にも再突合してメールを確認する（移行チェックリスト）。メール（MX）は変えない。
- 同じ CNAME を 2 つの Distribution に付けられない（旧サイトを残す期間の切替は、先に証明書だけ用意し、DNS 切替の直前に `cms-site` を更新する）[INFERENCE: CloudFront の仕様]。

### 10.5 301 リダイレクトと移行の流れ

- **301**: 共有 Function（`cms-platform.yaml`）が、KVS のキー `{host}{path}`（小文字）→ 値＝転送先 URL（≦1KB）で 301 を返し、無ければ `/x/` → `/x/index.html` の書き換え。移行チェックリストの「古い URL → 新しい URL の対応表」から KVS へ登録（`aws cloudfront-keyvaluestore` の API。1 回 50 キーまで [FACT: 公式クォータ]）。**登録は `infra/aws/kvs-put.sh` だけで行う**（M-9）: キーのホストがそのサイトの `sites/*.env` の `DOMAIN` と一致・値は `https://` かつ転送先ホストが同じホストか `ALLOW_REDIRECT_HOSTS` にある・CR/LF なし・値 1KB 未満を検査し、差分を TASK へ記録。KVS は PowerUser なら誰でも書けるため、スクリプト以外の直接登録は運用で禁止（技術的な遮断ではない＝§8.1）。キーは小文字（Function も URI を小文字にして引く）。クエリ文字列はキーに含めず、転送先にも引き継がれない（必要なら値に含める）。**ワイルドカード・正規表現の転送はこの方式では不可**（必要なサイトだけ専用 Function。Function 100・KVS 200 の枠内）。KVS は**全サイト共有**なので、更新は対応表の差分のみ・誤ってほかのホストを書かない（キーにホストを含める）。[ASSUMPTION: Function の KVS 関連付けの CFN 書式は validate で確認]
- **移行の流れ（サイト 1 つ）**: ①チェックリスト A「移行前」で現行を調べ、機能の置き換えを決める → ②`sites/{siteId}.env` を作り、`deploy-site.sh` で `*.cloudfront.net` のサイトを作る → ③チェックリスト「書き出し・作り直し」で静的ファイルを `site/` へ（`AfroSiteDeployer`）、CMS で直すページを `/p/`・お知らせを `/news/` へ → ④301 の対応表を KVS へ → ⑤`cms-dns` でゾーン作成 → 現行レコードの全件書き出し・TTL 短縮・ゾーンへ登録・突合 → `cms-cert` で証明書（検証 CNAME をゾーンへ）→ `cms-site` 更新 → NS を Route 53 へ切替（メール確認）→ ⑥チェックリスト「切り替え後」の確認 → ⑦旧 WordPress は一定期間残す。
- フォーム等は**範囲外（別途決定）**。移行できない機能は移行チェックリストで事前にお客様へ説明する。

### 10.6 D-6 混在でのシャード・クォータ（PricingMode 別）

| 項目 | payg | free / pro |
|---|---|---|
| OAC・応答ヘッダ（管理ポリシー）・シャード | 共有（`cms-platform.yaml`・90 サイト/シャード） | OAC は共有を使える（F4⑤）。応答ヘッダは AWS 管理ポリシー（アカウントのカスタム枠 20 を使わない） |
| Function / KVS | **共有**（シャードの 1 組）。シャードの 90 サイト枠に数える | **サイト専用**（`afro-cms-{siteId}-edge`・pro は KVS も）。アカウントの Function 上限 100・KVS 上限 200 を**1 サイトで 1 つずつ**使う。**プランのサイトはシャードの 90 枠に数えない**が、Function 100 は共有シャード分（100 サイトで 2）と合わせて見る → **プラン（pro）が約 90 を超える前に Function 数を再計算**（Free は 3 つなので影響小） |
| Web ACL | **共有 1 つ**（us-east-1） | **サイト専用 1 つ**（`afro-cms-{siteId}-acl`）。WebACL の既定上限は [UNKNOWN]（Service Quotas で `wafv2` を確認＝未実施） |
| プラン数 | — | Free 3・全体 100（引き上げ不可）。**100 件目に近づいたら Pro を 100 サイトまで全部に使う案 C は取れない**（§12.6） |

## 11. 将来の DB 追加への備え（ユーザー決定 2026-12-10「静的サイトから DB を追加する話が出ても対応できること」）

- **[DECISION] ユーザー 2026-12-10**: 当面は DB なしの静的サイト。**DB を足すときも S3＋CloudFront を作り直さず、CloudFront の裏に動く部分を足す**形にする。
- **`/api/` を予約する**: サイトのパスのうち `api/` を将来の動く部分（API）用に空けておく。CMS（`p/`・`news/`・`_cms/`）も開発者のデプロイ（WordPress から書き出したページ）も `api/` を使わない。移行時に旧サイトに `/api/` の URL があれば、移行チェックリストで別の名前へ転送する。
- **足し方**: CloudFront に `/api/*` の振り分け（ビヘイビア）を 1 つ足し、行き先（オリジン）を API Gateway＋Lambda にする。ドメイン・証明書・既存ページの URL は変わらない。足すのは DB が必要なサイトだけ（100 件全部ではない）。追加分は `cms-site.yaml` を変えずに別スタックで作る想定 [INFERENCE: ビヘイビアの追加は配信の更新になるため、手順は足すときに設計する]。
- **DB の選び方（足すときに案件ごとに決める。[INFERENCE: 一般的な特性。費用は足すときに公式単価で試算]）**

| 使い道の例 | 第一候補 | 特徴 |
|---|---|---|
| 問い合わせ・応募の保存、簡単な一覧 | DynamoDB（オンデマンド） | 使った分だけ。少量ならほぼ 0 円 |
| 求人検索・絞り込み・集計など表の形のデータ | Aurora Serverless v2（PostgreSQL 等） | 使わない時間に止める設定があるか・最小費用は**要確認 [UNKNOWN]** |
| WordPress の機能（会員・EC 等）をそのまま残す | サーバー（ECS / Lightsail）＋RDS | 24 時間稼働で 1 件 月 7,000 円台から（`AWS_HOSTING_COST_2026-12.md`）。パスを絞ってその部分だけサーバーへ振り分ける |

- **データを混ぜない**: CMS の記事・ページの正本は Firebase（§0）。サイトの利用者データ（応募など）は AWS 側に置く想定。**個人情報の置き場所・保存期間・削除はお客様と決める事項**で、足すときに `reviewing-security` と法務確認（`LEGAL REVIEW REQUIRED` の要否）を通す。
- **費用の見え方**: 追加するリソースにも §10.3 のタグ（お客様・サイト）を付け、お客様ごとに費用を分けて見られるようにする。
- **今やること**: 予約の明記だけ（テンプレート・費用・手順の変更なし）。

## 12. CloudFront 料金方式の再検討（2026-12-10）

> **状態: D-6 決定済み＝混在（案 D・ユーザー決定 2026-12-10）**。テンプレートへ反映済み（§12.7〜12.10・B-2 未検証）。下の §12.1〜12.5 は決定の根拠として**そのまま残す**。きっかけ: 「攻撃・ボットで従量課金が青天井にならないか」「常時無料枠（1TB・1,000 万リクエスト）が全サイト共有で足りるか」。
> 調査はすべて公式ドキュメントの読み取りのみ（クラウド呼び出しなし・確認日 2026-12-10）。単価は 1 USD=160 円・税抜。

### 12.1 公式で確認した事実

| # | 事実 [FACT] | 出典 |
|---|---|---|
| F1 | プランは **Free $0 / Pro $15 / Business $200 / Premium $1,000**（ディストリビューション単位）。許容量/月: Free 100 万 req・100GB／Pro 1,000 万 req・50TB／Business 1.25 億 req・50TB／Premium 5 億 req・50TB | https://aws.amazon.com/cloudfront/pricing/ ／ https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html |
| F2 | **超過しても超過料金は出ない**（「regardless of how much you exceed」）。ただし許容量は**ハード上限ではない**: 初回の 3 倍までのスパイクは影響なし／**継続的**な超過は 2〜3 か月以上で評価され、超え続けると**配信が調整**される（より遠い・少ないエッジから配信、性能調整。超過の程度に比例。アップグレードで回復）。50%・80%・100% 到達時にメール通知。**ブロックでも強制アップグレードでも課金でもない**（遅くなりうる） | 同上 §Monthly usage allowances |
| F3 | **WAF がブロックした要求・防いだ DDoS は許容量に数えない**。プランに含まれる: CloudFront・WAF（Web ACL・ルール・マネージドルール・要求料金）・常時 DDoS 防御・Route 53 の**ホストゾーン/レコード/クエリ**（ゾーンをプランに attach した場合。ALIAS は無制限、他は Free 100 万/Pro 500 万）・TLS 証明書・CloudWatch Logs 取り込み（**Pro 以上**。Free はログなし）・S3 ストレージクレジット（Free 5GB/Pro 50GB） | 同上 §Costs covered |
| F4 | **制約**: ①WAF の Web ACL **必須**（外せない）②**Function / KeyValueStore / Web ACL は、プラン上のディストリビューション専用**（他のディストリビューションと共有できない）③KeyValueStore は **Pro 以上**・1 つ④**カスタム応答ヘッダポリシー（CSP 等）は Business 以上**（Free/Pro は AWS 管理ポリシーのみ）⑤OAI 不可・**OAC は可**（S3 オリジンは使える）⑥マルチテナント・継続デプロイ・リアルタイムログ等は不可⑦**プラン 1 つにつき apex ドメイン 1 つ**⑧キャッシュビヘイビア数 Free 5 / Pro 10 / Business 50 | 同上 §Unsupported features・§Features |
| F5 | **アカウント上限（引き上げ不可）**: プラン数 **100**／**Free は 3**。「AWS Free Tier 利用中のアカウント」「Shield Advanced・Firewall Manager 利用中」は対象外（AFRO のアカウントは**有料プラン（Free プランではない）**であること） | 同上 §Quotas・§Account-level constraints |
| F6 | **切替**: アップグレード＝**即時・日割り**（例 Pro→Business 15 日目なら差額×残日数）／ダウングレード＝**次の請求サイクル**・日割り返金なし・使用量が下位プランの許容内であること／解約＝**請求期間の終わり**に従量課金へ戻る（Free は即時）／**プランに入っている間はディストリビューションを削除できない**（先に解約）／有料プランは作成後に**承認（ApprovePaidSubscription）するまで課金が始まらない**（それまでは従量課金のまま） | https://docs.aws.amazon.com/PricingPlanManager/latest/UserGuide/plan-management.html |
| F7 | **CloudFormation 対応あり**: `AWS::PricingPlanManager::Subscription`（`PlanFamily: CloudFront`・`PlanTier: FREE｜PRO｜BUSINESS｜PREMIUM`・`UsageLevel`・`ResourceArns`＝**ディストリビューション ARN ＋ CLOUDFRONT スコープの WAFv2 Web ACL ARN**（us-east-1）＋任意で Route 53 ゾーン／KVS）。Free は即有効。有料は `PENDING_APPROVAL` で作られ、**CFN は承認しない**（API `ApprovePaidSubscription`）。**スタック更新で tier は変えられない**（API で変更→テンプレートを合わせる）。`AWS::CloudFront::Distribution` 側にプラン用プロパティは無い | https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-pricingplanmanager-subscription.html |
| F8 | 従量課金の常時無料枠: 月 **1TB 転送・1,000 万 req**・Functions 200 万・KVS 読取 200 万。東京（Japan）転送 $0.114/GB（〜10TB）・HTTPS $0.0120/万 req（=$1.20/百万）。無効化は**アカウント全体で**月 1,000 パス無料（超過 $0.005/パス）。無料枠は**アカウント単位**（公式例が「your account」） | https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/ |
| F9 | WAF（**〜2027-01-31**）: Web ACL $5/月・ルール $1/月・マネージドルールグループ $1/月・**$0.60/百万 req**・Bot Control Common $10/月+$1/百万。**2027-02-01 から**: 保護リソース $0.01/時（約 $7.30/月）＋ $0.60/百万 req、Web ACL・ルール・レート制限は別料金なし。レートベースルールの個別料金は公開ページに記載なし。Shield Standard は追加料金なし（公式 WAF 料金ページに記載なし・一般仕様） | https://aws.amazon.com/waf/pricing/ |

### 12.2 判定できなかったこと・推測

- [UNKNOWN] 「配信が調整」の具体的な程度（遅延の数字・SLA）。公式は**数値を出していない**。Free/Pro に SLA なし（Business 以上）。
- [UNKNOWN] プランに入ったディストリビューションの転送が、アカウントの常時無料枠（1TB・1,000 万 req）を**消費するか**。公式に記載なし。以下の表は「消費しない」と仮定（消費するなら従量側の無料枠は小さくなり、従量サイトの費用が増える）。
- [UNKNOWN] プランの月額が、サイト（顧客）別コスト配賦タグに載るか（Cost Explorer の見え方）。1 サブスク＝1 ディストリビューション＋1 Web ACL の固定額なので、サイト別の請求は「プラン階層の固定額」と割り切れば算出できる [INFERENCE]。
- [UNKNOWN] 無効化（invalidation）のプラン内の件数制限。公式の機能表は全プラン「Yes」で数値上限の記載なし。
- [UNKNOWN] WAF がブロックした要求を、従量課金の CloudFront 側が**課金するか**。公式ページに明記なし（保守側は「課金される」）。
- [INFERENCE] 1 つの Web ACL を複数ディストリビューションへ関連付けられる（従量側のみ。プラン側は専用）。実機未確認。2027-02-01 以降は「保護リソース」単位課金のため共有のメリットは消える。
- [INFERENCE] CSP は Free/Pro では応答ヘッダポリシーに置けないため、**サイト専用の CloudFront Function**（Free から可）でヘッダを足す代替が要る。現在の共有 Function/KVS 構成（`cms-platform.yaml`）は**プラン上では使えない**（F4②）。
- 前提（[INFERENCE]・未計測）: 1 PV＝20 リクエスト・1.5MB（画像キャッシュ込み）。小＝1 万 PV/月（20 万 req・15GB）／中＝10 万 PV（200 万 req・150GB）／大＝100 万 PV（2,000 万 req・1.5TB）／攻撃＝1 サイトへ 1 億 req・1TB。§4 の旧数値（M 約 2,430 円）とは前提が違う。

### 12.3 サイト 1 件あたり（円/月・無料枠を使わない保守側）

| 規模 | 従量（WAF なし＝現行 D-6） | 従量＋WAF（サイト専用 ACL: ACL $5＋レート制限ルール $1＋$0.60/百万） | Free プラン | Pro プラン（約 2,400 円） |
|---|---|---|---|---|
| 小（1 万 PV） | 約 310 | 約 1,290 | **0**（100 万 req・100GB 内） | 2,400 |
| 中（10 万 PV） | 約 3,100 | 約 4,270 | 0 円だが**req 超過（200 万>100 万）→継続すると配信調整** | 2,400（許容内） |
| 大（100 万 PV） | 約 31,200 | 約 34,100 | 超過（調整対象） | 2,400（req 2 倍・初月は可・**継続なら Business $200＝32,000 円**） |
| 攻撃（1 億 req・1TB） | **＋約 37,400 円（上限なし・攻撃量に比例）** | WAF 要求料金 約 9,600 円＋ WAF を通過した分の転送（全通過なら約 47,000 円）。ブロック分が CloudFront に課金されるかは UNKNOWN | **＋0 円**（許容に数えない・超過料金なし。配信調整の可能性） | **＋0 円** |

### 12.4 ポートフォリオ全体（アカウント 1 つ・メイン表。円/月）

サイト構成＝小 70%・中 25%・大 5%（1 件は小、10 件は 小 7・中 2・大 1、50 件は 35・12・3、100 件は 70・25・5）。従量は**アカウント共有の無料枠（1TB・1,000 万 req）を全体から控除**。WAF は 2027-01-31 までの単価。

| サイト数 | **A 従量・WAF なし（現行）** | **B 従量＋サイト専用 WAF** | **C 全部プラン**（Free 3＋残り Pro） | **D 混在（推奨案）**: Free 3（小）＋中大は Pro＋残りの小は従量（**共有 WAF のレート制限 1 枚**） |
|---|---|---|---|---|
| 1 | 0 | 約 980 | 0（Free） | 0（Free） |
| 10 | 約 19,500 | 約 31,500 | 約 16,800 | **約 8,300** |
| 50 | 約 121,800 | 約 178,600 | 約 112,800 | **約 37,600** |
| 100 | 約 235,700 | 約 347,400 | 約 232,800（**プラン上限 100 に張り付く**） | **約 74,200** |
| **最悪（1 サイトが攻撃を受ける月）** | ＋約 37,400/攻撃サイト（**上限なし**・全サイトの無料枠も食う） | ＋約 9,600〜47,000/攻撃サイト | プラン内サイトは **＋0**（そのサイトだけ配信調整） | プラン内サイトは **＋0**／**従量の小サイトは B と同じ**（共有レート制限でブロック＋予算アラートで検知） |
| 無料枠の性質 | **アカウント共有 1TB・1,000 万 req**＝100 サイトで 1 サイト約 10GB・10 万 req。攻撃サイトが全員分を消費 | 同左 | **サイト単位**（Free 100 万 req/100GB・Pro 1,000 万 req/50TB）。他サイトに影響しない | プラン側はサイト単位／従量側は共有 |
| 他サイトへの影響（コスト・可用性） | **コストは全サイトに波及**（共有無料枠の枯渇→請求増）。可用性への影響は公式記載なし [UNKNOWN] | 同左 | **波及しない**（許容量・WAF・Function が分離）。攻撃サイトのみ配信調整 | 同上（プラン側は分離） |
| Free 数の制約 | なし | なし | **Free は 3 つまで**。残りは Pro＝1 サイト 約 2,400 円 | 同左 |

- 計算: 従量の 1 サイト小＝転送 15GB×$0.114＋20 万 req×$1.20/百万＝約 $1.95。全体控除＝約 1TB×$0.114＋1,000 万 req×$1.20/百万≒$126。D は Pro＝（中＋大）×$15、共有 WAF＝$6＋$0.60/百万。
- **C で全サイトを Pro にすると、100 サイトは月 約 24 万円・サイトの伸びに関係なく固定**（=青天井の心配はゼロだが、小サイトにも 2,400 円）。従量の小サイトは約 0〜300 円なので、**小サイトまで全部 Pro にするのは割高**。
- 2027-02-01 以降の WAF（保護リソース単位 約 $7.30＝約 1,170 円/件）では B は 100 件で WAF だけ約 11.7 万円、D の「従量の小サイトを共有 WAF で守る」も 67 件×1,170＝約 7.8 万円になりうる [INFERENCE: 共有できても課金単位が変わるため]。**この日以降は D の守り方を「プランに入れる（WAF 込み）」へ寄せる**のが筋。

### 12.5 運用（100 サイト）

| 項目 | 方法 |
|---|---|
| プラン契約の自動化 | `cms-site.yaml` に `AWS::PricingPlanManager::Subscription`（上記 F7）を足す。**ディストリビューション・サイト専用 Web ACL（us-east-1）・（必要なら）サイト専用 Function/KVS・Route 53 ゾーンを `ResourceArns` で束ねる**。**有料は承認が別 API**（`approve-paid-subscription`）、**tier 変更も API**（CFN の更新では変えられない）。Free は CFN だけで完結 |
| 構成変更が要る | 共有 Function/KVS（`cms-platform.yaml`）と共有 OAC 前提は**プラン上のサイトでは使えない**（Function/KVS/ACL は専用）。サイト専用の Function（ヘッダ付与）に分ける。CSP はカスタム応答ヘッダポリシーが Business 以上のため Function で代替 [INFERENCE] |
| 許容量の監視 | AWS が 50/80/100% でメール通知（宛先がどれかは未確認＝**[UNKNOWN]**）。独自には CloudWatch の CloudFront 基本メトリクス（Requests・BytesDownloaded、ディストリビューション別）を月累計で見て 80% で EventBridge→SNS（無料枠内か要確認） |
| 顧客別コスト | ディストリビューション・バケット・Web ACL に `Customer`/`SiteId` タグ（§10.3）→コスト配分タグ有効化。プランは**階層の固定額**をそのまま顧客へ請求に載せられる（従量の変動を顧客に見せなくて済む）。タグでの月額内訳は [UNKNOWN]→初回請求で確認 |
| 解約・削除 | プラン上のディストリビューションは**先にプラン解約**（有料は請求期間の終わりまで・日割り返金なし）しないと削除できない（移行・撤去手順に 1 行足す） |

### 12.6 推奨 → **[DECISION・決定済み 2026-12-10]**（ユーザーが案 D を採用。以下の「推奨」は決定内容として読む）

- **既定は D（混在）**: 最小構成の小サイトは**従量＋共有のレート制限 WAF＋予算アラート**、**中以上・攻撃を受けやすいサイト・「青天井を絶対に避けたい」顧客は Pro（固定 2,400 円）**、Free プラン（3 つまで）は**最も露出の高い小サイト**に使う。100 サイトで約 7.4 万円（従量のみの約 23.6 万円より安く、全 Pro の約 23.3 万円より安い）。
- **切替ルール**: 従量→Pro＝サイトの従量額が **2 か月連続で $15（2,400 円）超**、または**攻撃・ボット検知（WAF のブロック急増）**／Free→Pro＝100 万 req か 100GB の **80% 通知が 2 か月連続**／Pro→Business＝許容（1,000 万 req）の **100% が 2 か月連続**（または CSP カスタムポリシーが必要）。アップグレードは即時・日割り、ダウングレードは次サイクルなので、**上げるのは早く・下げるのは月末までに**。
- **Pro を全サイトの既定にする案（C）**は、費用の上限を完全に確定したいときの選択肢（100 サイトで約 24 万円/月・プラン数の上限 100 に到達するので 101 件目以降は従量）。
- **決定前に実測するもの**: ①テストサイトで `PricingPlanManager` の Free を実際に 1 つ作って CFN の挙動を確認（クラウド操作＝ユーザー承認の範囲）②プラン上の転送が常時無料枠を消費するか③2027-02-01 後の WAF 請求。**保存値を信用せず取り直す**（料金は変わる）。

### 12.7 テンプレートの実装（D-6 反映・未検証・B-2）

| PricingMode | 作るもの | 共有するもの | 応答ヘッダ | 301 |
|---|---|---|---|---|
| `payg` | S3・Distribution・ロール。Distribution の `WebACLId` に**共有 Web ACL** | OAC・応答ヘッダ・Function・KVS（`cms-platform.yaml` の ShardId）・Web ACL（`cms-waf-shared.yaml`） | 共有のカスタムポリシー（CSP 含む）またはサイト固有 | 共有 KVS（`kvs-put.sh … auto`） |
| `free` | ＋サイト専用 Function（KVS なし）・専用 Web ACL（`cms-waf-site.yaml`）・`AWS::PricingPlanManager::Subscription`（FREE。即有効） | OAC のみ | AWS 管理 SecurityHeadersPolicy（**CSP なし**） | **不可**（Free は KVS 不可）。要るなら pro か payg |
| `pro` | ＋サイト専用 Function＋専用 KVS・専用 Web ACL・Subscription（PRO。`PENDING_APPROVAL`＝**承認まで課金は始まらず従量のまま**） | OAC のみ | 管理ポリシー（**CSP なし**） | サイト専用 KVS（`kvs-put.sh … auto`） |

- **共有 Web ACL のレート制限 [DECISION: 推奨値]**: 同一 IP あたり **2,000 要求 / 5 分**（≒6.7 req/秒）。根拠: 静的サイトの 1 閲覧は約 20 要求（§12.2 前提）→ 通常の閲覧者は 5 分で数十〜数百。会社などの NAT 越しでも超えにくく、フラッド・スクレイピングは超える。初回は `RuleAction=Count` で 1 週間観測して誤検知を見てから Block（テンプレートは既定 Block・パラメータで Count に）。WAF のレート制限の最小値は 10・ウィンドウは 60/120/300/600 秒。専用 ACL も同じ値。
- **WAF 費用**: 共有 ACL＝約 960 円/月（〜2027-01-31）＋$0.60/百万 req（payg サイトの要求合計。例 70 サイト×20 万 req＝1,400 万 req≒約 1,350 円）。**2027-02-01 以降は保護リソース（Distribution）ごと約 1,170 円/月**となり、共有しても payg サイトの数だけ増える（§12.4 の注）→ **その日以降は payg の新規を絞り、Free/Pro へ寄せる**。プランのサイトは WAF 込み。
- **CSP の差分（ギャップ）**: Free/Pro は CSP を置けない。代替は viewer-response の専用 Function でヘッダを足す案 [INFERENCE・未実装]（Function は 1 Distribution に request/response 各 1 つ）。実装するときは §10.6 の Function 数に注意。**現テンプレートは実装していない**。
- **Subscription の ResourceArns**: Distribution ARN＋Web ACL ARN（＋ pro は KVS ARN）。Route 53 ゾーンはプランへ入れていない（ゾーンを含めるか＝プラン内課金に含まれるかは §12.10 の未確認事項）。
- **`PlanTier` はスタック更新で変わらない**（F7）。切替は API で行い、**その後に `PricingMode` とテンプレートの値を合わせる**（合わせないと次回デプロイでドリフト）。

### 12.8 運用: 監視・切替・撤去

| 項目 | 方法 |
|---|---|
| **プランの使用量 80% 通知** | `infra/aws/plan-usage-check.sh`（CloudWatch の Requests・BytesDownloaded を月初〜現在で集計→許容量（Free 100 万 req・100GB／Pro 1,000 万 req・50TB）と比較→80% 以上で SNS 発行）を**月次（できれば週次）**に実行。CloudWatch アラームは「暦月の累計」を直接持てない（期間×回数の上限 7 日）ため CFN 化せず、スクリプトにした。AWS 自身の 50/80/100% メールの宛先は [UNKNOWN] なので二重化（EventBridge→SNS は `security-alerts.yaml` のトピックを流用してよい）。80% が **2 か月連続**＝Free→Pro などの切替条件 |
| **従量サイトのサイト別コスト** | `infra/aws/cms-site-budget.yaml`（`deploy-site.sh` が payg かつ `ALERT_EMAIL` 指定時に作る）: タグ `site` で絞った月次予算 $15（≒2,400 円）、80%/100% 実績と 100% 予測でメール。**共有 Function/KVS/WAF はタグで配賦されない**ので Distribution・S3 分の目安 [INFERENCE]。2 か月連続で 100% 超 → Pro へ。Cost Anomaly Detection（アカウント）は別途維持 |
| **攻撃・ボット検知** | 共有 ACL の CloudWatch メトリクス（`BlockedRequests` の急増）を週次で目視（アラーム化は 2027-02 の WAF 課金変更後に再設計）。急増したサイトは Pro へ（WAF ブロック分は許容量に数えない F3） |
| **payg → Pro** | ①`cms-waf-site.yaml` を us-east-1 にデプロイ ②`sites/*.env` を `PRICING_MODE=pro` にして `deploy-site.sh`。**Function・KVS・Web ACL・応答ヘッダがサイト専用へ替わる**ため Distribution が更新される（共有 KVS の 301 は**専用 KVS へ移し替えが必要**＝移行前に共有 KVS から該当キーを `kvs-put.sh` で再登録）③`deploy-site.sh … approve`（承認＝課金開始。**ユーザー承認事項**）。アップグレードは**即時・日割り** |
| **Pro → payg / Free** | ダウングレードは**次の請求サイクル**・日割り返金なし・使用量が下位の許容内であること（F6）。**月末までに**依頼。**CSP が必要になる payg 戻しは共有ヘッダへ戻る**ので CSP 要件の再確認 |
| **Free → Pro** | tier 変更は API（スタック更新では変わらない）→ `PricingMode=pro` へ。Free には KVS が無いので、301 が要る場合は専用 KVS を新規作成 |
| **撤去** | プラン契約中の Distribution は**削除できない**。先に解約（有料は請求期間の終わりまで・Free は即時）→ スタック削除。`delete-stack` だけでは Subscription の解約が先に走るか [UNKNOWN] → 初回に実測 |
| **承認の統制（M-10・実装済み）** | `ApprovePaidSubscription`・プラン変更・解約・予算の変更は **Daily の境界で Deny、サービスロールにも無い**＝**BreakGlass で実行**（`deploy-site.sh approve` は BreakGlass プロファイルを要求）。実行は EventBridge で通知。スタック操作は全て `--role-arn afro-cfn-sites` 経由・更新は変更セットで止まる（L-11）。承認した日付を承認した日付を `sites/*.env` の記録に残す |

### 12.9 テストサイト（cmstest・`f2HCWbvzbuZHLB0K5fW8`）の PricingMode: **`free` を推奨**

> **無効（2026-12-10 ユーザー: free は使わない）**。テストサイトの方式は料金方式と一緒に決める。`infra/aws/sites/cmstest.env.example` の `PRICING_MODE=free` もそのときに直す。以下は当時の検討。

- 理由: ①**追加費用 0 円**（プランに WAF 込み）。`payg` は共有 Web ACL（約 960 円/月・2027-02 以降は 1 リソース約 1,170 円）が**テスト 1 サイトのために**要る ②決定前の実測 3 点（§12.6 末尾: `PricingPlanManager` の CFN 挙動・プラン上の転送が常時無料枠を消費するか・WAF 請求）のうち最初の 1 つを**最小の費用**で確認できる ③Free は 3 つ中 1 つだけ使う（残り 2 は露出の高い本番の小サイトへ取っておく。テスト終了後に別サイトへ譲る＝解約は即時）。
- 代償: Free には KVS が無く**301 の試験ができない**（§7 S-8 は 301 を含まないので影響なし）、CSP は付かない（S-5 は管理ヘッダ 4 種を確認）。payg 経路（共有 KVS・共有 ACL）は**テストサイトでは検証されない**ので、2 つ目のテスト（使い捨てサイト 1 つ・短時間）で別途確認する。
- 前提確認（U-1 後）: アカウントが **AWS 無料利用枠（Free Tier）のアカウントではない**こと（F5。該当すると Free プランを作れない）。該当した場合は `payg` へ（共有 ACL は Count で作り、試験後に撤去すれば 1 日程度の費用）。
- `infra/aws/sites/cmstest.env.example` を `PRICING_MODE=free` にした。

### 12.10 未確認（B-2 で潰す。実装は推測を含む）

- [UNKNOWN] `AWS::PricingPlanManager::Subscription` の `UsageLevel` の取りうる値・必須か（テンプレートは空なら省略）・`ResourceArns` に KVS を入れる書式。
- [UNKNOWN] IAM アクションの接頭辞（`pricingplanmanager:`）・CLI のサービス名とサブコマンド（`approve-paid-subscription`）。
- [UNKNOWN] プラン上の Distribution で `PriceClass` を指定してよいか（テンプレートは指定しない）／管理ポリシー `67f7725c-6f97-4210-82d7-5512b31e9d03` が Free/Pro で使えるか。
- [UNKNOWN] 共有 Web ACL を payg サイトの Distribution へ関連付けられるか（実機未確認・§12.2）／レートベースルールの個別料金／WebACL 数の既定クォータ。
- [UNKNOWN] プラン上の転送が常時無料枠を消費するか・プランの月額がタグで配賦されるか（§12.2）。
- [UNKNOWN] `delete-stack` が Subscription の解約を先に行うか（§12.8）。
- 上記以外の §12.2 の UNKNOWN は変更なし。
