# AWS ホスティング費用の試算（AFRO CMS で作るお客様サイト）— 2026-12

> 社内資料（原価管理用）。作成: 2026-12-01 platform-engineer。**文書のみ。AWS アカウントには一切触れていない（構築・見積ツール操作なし）**。
> 対象: AFRO CMS で制作したお客様サイト（例: アイグラン求人サイトのリニューアル）を AWS に載せる場合の**インフラ原価**。
> **AI の費用は含めない**（別資料 `docs/design/AI_COST_ESTIMATE_2026-12.md`）。ただし §9 のみ、ユーザー依頼により AI＋AWS の 1 案件あたり予算を合算する。
> **前提**: リージョン ap-northeast-1（東京）／ **1 USD = 160 円 [ASSUMPTION]**（AI 原価資料と同じ。高めに置いた）／ **税抜**／ 1 か月 = 730 時間／ オンデマンド価格（Savings Plans・RI なし）。
> ラベル: [FACT]=公式ページ・公式 Price List API で確認（URL と verifiedAt 2026-12-01）／ [INFERENCE] ／ [ASSUMPTION]=公式でない・仮置き ／ [UNKNOWN] ／ [DECISION]。
> **販売価格は提案しない**（決めるのはユーザー）。

---

## 0. 結論（先に）

月額（税抜・円。1 USD = 160 円。CloudFront 無料枠は**適用しない保守側**。理由は §2.1）

| 構成 | S: 20 ページ / 1 万 PV | M: 100 ページ / 10 万 PV | L: 1,000 ページ / 100 万 PV |
|---|---|---|---|
| **A 静的サイト＋フォーム**（WAF なし） | **約 370 円** | **約 2,430 円** | **約 22,630 円** |
| A ＋ WAF（マネージドルール 3 つ） | 約 1,670 円 | 約 3,900 円 | 約 25,830 円 |
| A を CloudFront 定額プランで（WAF・ログ込み） | 約 160 円（Free プラン） | 約 2,640 円（Pro $15） | 約 2,800 円（Pro。**リクエスト 1,000 万以内なら**）／ 超えるなら Business $200 で約 32,000 円 |
| **B1 Lightsail（サーバ＋マネージド DB）** | **約 7,250 円** | **約 16,110 円** | **約 53,030 円** |
| **B2 ECS Fargate＋ALB＋RDS PostgreSQL** | **約 11,500 円** | **約 26,800 円** | **約 56,030 円** |

- **求人一覧・検索が「月に数回の更新」で足りるなら A（静的書き出し＋フォーム）が圧倒的に安い**。求人を DB から都度引く B は、最小構成でも月 7,000 円台から（DB とサーバが**アクセス 0 でも 24 時間課金**されるため）[INFERENCE: §4〜§6 の内訳]
- 規模 L の A は**転送量（CloudFront）が原価の 97%**。CloudFront の**定額プラン（Pro $15/月で 1,000 万リクエスト・50TB）**に収まれば 1/8 になる。収まるかは 1 PV あたりのリクエスト数次第（§1 の仮定 20 本だと 2,000 万で超える）
- 最大の仮定: **1 PV あたり 1.0MB・20 リクエストが CloudFront から出る**（§1）。ここが 2 倍なら CloudFront 費用も 2 倍
- B2 は **NAT Gateway を置くと 1 台 約 7,240 円/月＋通信 $0.062/GB が追加**される。本試算は NAT なし（公開サブネット＋公開 IPv4）で計算した（§6.3）

---

## 1. 試算の前提（[ASSUMPTION] — 案件ごとに上書きする）

| 項目 | S | M | L | 根拠 |
|---|---|---|---|---|
| ページ数 | 20 | 100 | 1,000 | 依頼の規模定義 |
| 月間 PV | 1 万 | 10 万 | 100 万 | 同上 |
| 初回表示のページ重量 | 1.5MB | 1.5MB | 1.5MB | [ASSUMPTION] 画像を WebP 等で最適化した求人サイトの目安 |
| **1 PV あたり CloudFront から出る量（ブラウザキャッシュ後の平均）** | **1.0MB** | 1.0MB | 1.0MB | [ASSUMPTION] 新規訪問 50%（1.5MB）・再訪 50%（約 0.5MB）の平均 |
| → 月間転送量 | 10GB | 100GB | 1,000GB | 上 × PV |
| **1 PV あたり CloudFront へのリクエスト数** | **20** | 20 | 20 | [ASSUMPTION] HTML・CSS・JS・画像。キャッシュ後の平均 |
| → 月間リクエスト | 20 万 | 200 万 | 2,000 万 | 上 × PV |
| オリジン（S3 等）へ届く割合 | 10% | 10% | 10% | [ASSUMPTION] キャッシュヒット率 90% |
| フォーム送信（問い合わせ・応募） | 100 件 | 500 件 | 3,000 件 | 依頼の例 |
| 1 送信あたりのメール | 2 通（管理者通知＋応募者への自動返信） | 同 | 同 | [ASSUMPTION] |
| 履歴書などの添付 | メールに添付しない（S3 に保存して管理者へリンク） | 同 | 同 | [DECISION: platform-engineer] 添付は SES で $0.12/GB かかり、個人情報をメールに載せないため |
| サイト容量（S3） | 0.5GB | 2GB | 10GB | [ASSUMPTION] バージョニングで 2 倍として計算 |
| DNS クエリ（Alias 以外） | 10 万 | 50 万 | 100 万 | [ASSUMPTION] CloudFront への Alias は無料のため MX・TXT 等のみ |

---

## 2. 単価（すべて東京リージョン・税抜・USD。verifiedAt 2026-12-01）

公式の料金ページ（aws.amazon.com/.../pricing）で東京の表が取得できなかったサービスは、**AWS 公式の Price List API**（`https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/{サービス}/current/ap-northeast-1/index.csv`。料金ページの元データ。RDS の Publication Date 2026-11-27）から取った。表の「出典」に両方を書く。

### 2.1 CloudFront・S3・Route 53・ACM

| 項目 | 単価 | 出典 |
|---|---|---|
| CloudFront 日本へのデータ転送（インターネット） | 最初の 1TB 無料、次の 9TB **$0.114/GB**、次の 40TB $0.089/GB | [FACT] https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/ |
| CloudFront HTTPS リクエスト（日本） | **$0.0120 / 1 万件** | 同上 |
| CloudFront 常時無料枠（Always Free） | **月 1TB 転送・1,000 万リクエスト・CloudFront Functions 200 万回**（2026-12-01 時点でも有効） | 同上 |
| CloudFront からオリジンへの転送（日本） | $0.060/GB（POST 等の上り。フォーム送信のみで微小） | 同上 |
| CloudFront キャッシュ削除（Invalidation） | 月 1,000 パスまで無料、以降 $0.005/パス | 同上 |
| CloudFront 標準ログ（S3 へ出力） | 配信は無料（S3 の保存料のみ） | 同上 |
| CloudFront 定額プラン（ディストリビューションごと） | Free $0（100 万リクエスト・100GB・WAF ルール 5・ログなし）／ **Pro $15**（1,000 万・50TB・WAF ルール 25・ログあり）／ Business $200（1.25 億・50TB・高度な DDoS）／ Premium $1,000。**超過料金なし**。DNS・DDoS 保護・WAF を同梱 | [FACT] https://aws.amazon.com/cloudfront/pricing/ |
| S3 Standard 保存 | **$0.025/GB-月**（最初の 50TB） | [FACT] Price List API `AmazonS3`（料金ページ https://aws.amazon.com/s3/pricing/ は東京の表が取得できず） |
| S3 PUT/COPY/POST/LIST | $0.0047 / 1,000 件 | 同上 |
| S3 GET | $0.00037 / 1,000 件（$0.0037 / 1 万件） | 同上 |
| S3 → CloudFront の転送 | **無料** | [FACT] https://aws.amazon.com/s3/pricing/ ／ Price List API `AWSDataTransfer`「$0.00 per GB data transfer out of Asia Pacific (Tokyo) to CloudFront」 |
| リージョンからインターネットへの転送 | 月 100GB まで全サービス合算で無料 | [FACT] https://aws.amazon.com/s3/pricing/ |
| Route 53 ホストゾーン | **$0.50/ゾーン-月**（最初の 25 ゾーン） | [FACT] https://aws.amazon.com/route53/pricing/ |
| Route 53 標準クエリ | $0.40 / 100 万件。**CloudFront・ELB への Alias クエリは無料** | 同上 |
| Route 53 ヘルスチェック | AWS エンドポイント $0.50/月、AWS 以外 $0.75/月 | 同上 |
| ドメイン .com 登録・更新 | **$16/年**（2026-07-01 から） | [ASSUMPTION] 公式 PDF の第三者まとめ https://dev.classmethod.jp/articles/route53-tld-pricing-change-2026/ 。公式 PDF は取得していない |
| ドメイン .jp 登録・更新 | **$54/年** | [ASSUMPTION] 同上 |
| ドメイン .co.jp | **Route 53 では登録できない**（既存の登録業者に残し、ネームサーバだけ Route 53 へ向ける） | [FACT] https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/jp.html |
| ドメイン移管（Transfer） | 1 年分の登録料と同額（1 年延長） | [ASSUMPTION] 公式 PDF 未確認 |
| ACM 公開証明書 | **無料**（エクスポート可能証明書も追加料金なし） | [FACT] https://aws.amazon.com/certificate-manager/pricing/ |

**CloudFront 無料枠を本試算の主表で使わない理由** [DECISION: platform-engineer]: 無料枠は**AWS アカウント単位**。AFRO が 1 アカウントで複数のお客様サイトを持つと、全サイトで 1TB・1,000 万リクエストを分け合う。お客様ごとにアカウントを分ける（推奨。§8.5 移管）なら各サイトで無料枠が効く。無料枠を使った場合の値は §3 に併記する。

### 2.2 フォーム（API Gateway・Lambda・SES・DynamoDB）

| 項目 | 単価 | 出典 |
|---|---|---|
| API Gateway HTTP API | **$1.29 / 100 万件**（最初の 3 億件） | [FACT] Price List API `AmazonApiGateway`（東京） |
| Lambda リクエスト | $0.20 / 100 万件（東京も同じ） | [FACT] https://aws.amazon.com/lambda/pricing/ ／ Price List API `AWSLambda` |
| Lambda 実行時間 | x86 $0.0000166667/GB 秒（Arm は Price List API で Tier-1 未取得、Tier-2 $0.0000120001） | 同上 |
| Lambda 無料枠 | 月 100 万リクエスト・40 万 GB 秒 | [FACT] https://aws.amazon.com/lambda/pricing/ |
| Lambda 関数 URL | 追加料金なし（Lambda の料金のみ） | [ASSUMPTION] 本取得では料金ページの記載を確認していない |
| SES 送信 | **$0.10 / 1,000 通**（à la carte） | [FACT] https://aws.amazon.com/ses/pricing/ |
| SES 添付 | $0.12/GB | 同上 |
| SES 専用 IP | $24.95/IP-月（不要） | 同上 |
| DynamoDB オンデマンド書き込み | $0.715 / 100 万 WRU（東京） | [FACT] Price List API `AmazonDynamoDB` |
| DynamoDB 読み込み | $0.1425 / 100 万 RRU（東京） | 同上 |
| DynamoDB 保存 | 最初の 25GB-月 無料 | 同上 |

### 2.3 WAF・Shield

| 項目 | 単価 | 出典 |
|---|---|---|
| WAF Web ACL | **$5.00/月** | [FACT] https://aws.amazon.com/waf/pricing/ |
| WAF ルール／マネージドルールグループ | $1.00/月 ずつ | 同上 |
| WAF リクエスト | **$0.60 / 100 万件** | 同上 |
| Bot Control（Common） | $10/月＋$1/100 万件（最初の 1,000 万件は無料） | 同上 |
| **WAF 料金改定（2027-02-01 から）** | Web ACL・ルール料金を廃止し、**保護リソース $0.01/時（約 $7.30/月）＋基本リクエスト $0.60/100 万件**（プレミアム $5/100 万件） | 同上 |
| Shield Standard | **無料・自動適用** | [FACT] https://aws.amazon.com/shield/pricing/ |
| Shield Advanced | $3,000/月・1 年契約（中小サイトでは不要） | 同上 |

### 2.4 動的構成（Lightsail・Fargate・ALB・RDS・VPC）

| 項目 | 単価 | 出典 |
|---|---|---|
| Lightsail Linux（公開 IPv4 込み） | $7（1GB）／ **$12（2GB・60GB SSD・3TB 転送）**／ **$24（4GB・80GB・4TB）**／ $44（8GB・160GB・5TB） | [FACT] https://aws.amazon.com/lightsail/pricing/ |
| Lightsail マネージド DB（Standard / 高可用性） | $15/$30（1GB。**暗号化なし**）／ **$30/$60（2GB・暗号化あり）**／ **$60/$120（4GB）** | 同上 |
| Lightsail ロードバランサー | $18/月 | 同上 |
| Lightsail CDN | $2.50（50GB）／ $10（200GB）／ $35（500GB） | 同上 |
| Lightsail スナップショット | $0.05/GB-月 | 同上 |
| Lightsail 転送超過（東京） | $0.114/GB | 同上（表の列位置から読み取り。ページに明示のラベルなし → 実質 [INFERENCE]） |
| Fargate Linux/ARM vCPU | **$0.04045/vCPU-時**（x86 は $0.05056） | [FACT] Price List API `AmazonECS`（料金ページ https://aws.amazon.com/fargate/pricing/ は東京の表が取得できず） |
| Fargate Linux/ARM メモリ | **$0.00442/GB-時**（x86 は $0.00553） | 同上 |
| ALB | **$0.0243/時**＋**$0.008/LCU-時** | [FACT] Price List API `AWSELB`（料金ページ https://aws.amazon.com/elasticloadbalancing/pricing/ は東京の表が取得できず） |
| RDS PostgreSQL db.t4g.micro | Single-AZ **$0.025/時**、Multi-AZ $0.05/時（MySQL も同額） | [FACT] Price List API `AmazonRDS`（料金ページ https://aws.amazon.com/rds/postgresql/pricing/ は東京の表が取得できず） |
| RDS PostgreSQL db.t4g.small | Single-AZ **$0.05/時**、Multi-AZ **$0.101/時** | 同上 |
| RDS gp3 ストレージ（PostgreSQL） | Single-AZ **$0.138/GB-月**、Multi-AZ $0.276/GB-月 | 同上 |
| RDS バックアップ保存 | **DB 容量までは無料**、超過分 $0.095/GB-月 | 同上（無料分は RDS の一般仕様 [ASSUMPTION: 本取得では料金ページで確認していない]） |
| RDS T4g の CPU クレジット超過 | $0.075/vCPU-時（全リージョン同額） | [FACT] https://aws.amazon.com/rds/postgresql/pricing/ |
| **NAT Gateway** | **$0.062/時（約 $45.26/月）＋ $0.062/GB 処理** | [FACT] Price List API `AmazonEC2`（https://aws.amazon.com/vpc/pricing/ は Ohio の例 $0.045 のみ） |
| 公開 IPv4 アドレス | $0.005/時（使用中・未使用とも。全リージョン） | [FACT] https://aws.amazon.com/vpc/pricing/ |
| ECR 保存 | $0.10/GB-月、同一リージョンの Fargate への転送は無料 | [FACT] https://aws.amazon.com/ecr/pricing/ |
| CloudWatch Logs 取り込み（独自ログ） | **$0.76/GB**（Standard）、$0.38/GB（Infrequent Access） | [FACT] Price List API `AmazonCloudWatch` |
| CloudWatch Logs 保存 | $0.033/GB-月 | 同上 |
| CloudWatch アラーム | $0.10/アラーム指標-月 | 同上 |
| CloudWatch Synthetics（外形監視） | $0.0019/実行 | 同上 |
| App Runner | **2026-04-30 から新規顧客の受付停止**。後継は ECS Express Mode と案内 | [FACT] https://docs.aws.amazon.com/apprunner/latest/dg/apprunner-availability-change.html → **本試算の候補から外した** [DECISION: platform-engineer] |

### 2.5 新規アカウントの無料枠

新規アカウントは最大 $200 のクレジット（即時 $100＋条件達成で $100）、Free プランは**開設 6 か月で自動終了**。[FACT] https://aws.amazon.com/free/ 。**本番サイトは Paid プランで運用する前提**とし、クレジットは試算に入れない。

---

## 3. 構成 A: 静的サイト＋フォーム

```
利用者 → Route 53（Alias）→ CloudFront（ACM 証明書・任意で WAF）→ S3（非公開。OAC）
フォーム → CloudFront /api/* → API Gateway HTTP API（または Lambda 関数 URL）→ Lambda → SES（通知メール）
                                                                       └→ DynamoDB（任意。送信の控え）／ S3（添付）
```

- 求人一覧・詳細は**AFRO CMS から静的 HTML として書き出し**、求人の更新時に再デプロイする（更新が 1 日数回程度なら成り立つ）[ASSUMPTION]
- 一覧の絞り込み・キーワード検索は、書き出し時に作った JSON をブラウザ側で検索（1,000 件程度なら現実的）[INFERENCE]

### 3.1 月額の内訳（USD。CloudFront 無料枠なし＝保守側）

| 項目 | S | M | L | 計算 |
|---|---|---|---|---|
| CloudFront 転送 | 1.14 | 11.40 | 114.00 | 転送量 × $0.114 |
| CloudFront リクエスト | 0.24 | 2.40 | 24.00 | 件数 / 1 万 × $0.012 |
| S3（保存・オリジン GET・デプロイ PUT・ログ保存） | 0.09 | 0.25 | 1.54 | §1 の容量 × 2 × $0.025 ほか |
| Route 53（ゾーン＋クエリ） | 0.54 | 0.70 | 0.90 | $0.50 ＋ クエリ |
| フォーム（API GW・Lambda・SES・DynamoDB） | 0.02 | 0.11 | 0.63 | SES が大半（メール 200 / 1,000 / 6,000 通） |
| CloudWatch（アラーム 3 つ・Lambda ログ） | 0.31 | 0.34 | 0.38 | |
| ACM | 0 | 0 | 0 | 無料 |
| **小計（WAF なし）** | **2.34（約 370 円）** | **15.20（約 2,430 円）** | **141.45（約 22,630 円）** | |
| WAF（Web ACL ＋ マネージドルール 3 つ＋リクエスト） | 8.12 | 9.20 | 20.00 | $5 ＋ $3 ＋ 件数 × $0.60/100 万 |
| **合計（WAF あり）** | **10.46（約 1,670 円）** | **24.40（約 3,900 円）** | **161.45（約 25,830 円）** | |
| 参考: CloudFront 無料枠を 1 サイトで使えた場合（WAF なし） | 0.96（約 150 円） | 1.40（約 220 円） | 15.45（約 2,470 円） | L はリクエスト超過 1,000 万件分 $12 のみ |
| 参考: 定額プラン（WAF・ログ同梱） | Free $0 ＋ 約 $1 | Pro $15 ＋ 約 $1.5 | Pro $15 ＋ 約 $3（1,000 万件以内）／ Business $200 | §2.1 |

- 定額プランの Free は「100 万リクエスト・100GB」なので **S は収まる**（20 万件・10GB）。M は 200 万件で Free を超え Pro
- 定額プランで**上限を超えたときの挙動（速度制限か停止か）は料金ページに書かれていない** [UNKNOWN]。採用前に公式ドキュメントで確認する
- 定額プランに Route 53 のホストゾーン料金まで含まれるかは料金ページから読み取れなかった [UNKNOWN]。上の参考値は「含まれない」側で計算

### 3.2 初期費用（A）

| 項目 | 金額 | 備考 |
|---|---|---|
| ドメイン新規 .com | $16（約 2,560 円）/年 | [ASSUMPTION] §2.1 |
| ドメイン新規 .jp | $54（約 8,640 円）/年 | [ASSUMPTION] §2.1 |
| 既存ドメイン（.co.jp 等）を使う | 0 円（AWS 側）。ネームサーバの切り替えのみ | アイグランのような既存サイトのリニューアルはこれが多い [INFERENCE] |
| AWS 側の初期設定料 | 0 円 | AWS に初期費用は無い。SES の本番利用申請（サンドボックス解除）・DKIM 設定も無料 [ASSUMPTION: SES 申請の無料は本取得で未確認] |
| 構築作業（人件費） | 本資料の対象外 | |

### 3.3 年額（A）

| | S | M | L |
|---|---|---|---|
| 月額 × 12（WAF なし） | 約 4,440 円 | 約 29,160 円 | 約 271,560 円 |
| 月額 × 12（WAF あり） | 約 20,040 円 | 約 46,800 円 | 約 309,960 円 |
| ＋ ドメイン（.com の場合） | ＋ 2,560 円 | ＋ 2,560 円 | ＋ 2,560 円 |

---

## 4. 構成 B: 動的求人サイト（DB あり）の共通事項

- 求人一覧・検索を DB から都度引く。**CloudFront を前に置き、一覧・詳細は短時間（例: 60 秒）キャッシュ**して DB 負荷と転送を抑える前提 [ASSUMPTION]
- 応募者の個人情報を DB に持つなら、**保存時の暗号化が必須**（Lightsail の $15 DB は暗号化なし → 使わない）[DECISION: platform-engineer。判定は security-engineer へ]
- CloudFront の費用は A と同じ（転送量は同じ仮定）。フォームは アプリ内で受け、SES で送る

## 5. B1: Lightsail（サーバ＋マネージド DB）

| 項目（USD/月） | S | M | L |
|---|---|---|---|
| インスタンス | 12（2GB × 1） | 24（4GB × 1） | 66（4GB × 2 ＋ LB $18） |
| マネージド DB | 30（2GB・Standard・暗号化あり） | 60（2GB・**高可用性**） | 120（4GB・高可用性） |
| スナップショット（7 日分の自動スナップショット） | 1.00（20GB 想定） | 1.50（30GB） | 4.00（80GB） |
| CloudFront（転送＋リクエスト） | 1.38 | 13.80 | 138.00 |
| S3・Route 53・SES・CloudWatch | 0.96 | 1.39 | 3.42 |
| **合計** | **45.34（約 7,250 円）** | **100.69（約 16,110 円）** | **331.42（約 53,030 円）** |
| WAF（CloudFront に付ける場合） | ＋ 8.12 | ＋ 9.20 | ＋ 20.00 |

- インスタンス込みの転送量（2〜4TB）があるので、CloudFront の代わりに **Lightsail CDN（$2.50〜$35）** を使う選択もある。L では CloudFront 従量の $138 より安くなる可能性がある（500GB プランを超えた分の単価は未確認 [UNKNOWN]）
- DB の自動バックアップが DB 料金に含まれるか、保持日数の上限は本取得で確認していない [UNKNOWN]
- 1 台構成（S・M）は**インスタンス単体の SLA 99.5%**。OS・ミドルウェアのパッチ当ては自分たちの作業になる（人件費・運用負荷）[INFERENCE]

## 6. B2: ECS Fargate（ARM）＋ ALB ＋ RDS PostgreSQL

### 6.1 構成の選択

| 規模 | Fargate | RDS | 理由 |
|---|---|---|---|
| S | 0.5 vCPU / 1GB × 1 タスク | db.t4g.micro **Single-AZ**・gp3 20GB | 最小。止まっても数分〜数十分の停止を許容する前提 |
| M | 0.5 vCPU / 1GB × **2 タスク（2 AZ）** | db.t4g.small **Multi-AZ**・gp3 20GB | 応募を受けるので DB の片系停止に耐える |
| L | 1 vCPU / 2GB × 2 タスク | db.t4g.small Multi-AZ・gp3 50GB | CloudFront で一覧をキャッシュする前提。キャッシュしないなら t4g.medium 以上（単価未取得 [UNKNOWN]） |

### 6.2 月額の内訳（USD）

| 項目 | S | M | L | 計算 |
|---|---|---|---|---|
| Fargate（ARM） | 17.99 | 35.98 | 71.96 | (vCPU × $0.04045 ＋ GB × $0.00442) × 730 × タスク数 |
| ALB（時間＋LCU） | 18.91 | 20.66 | 26.50 | $0.0243 × 730 ＋ LCU 0.2 / 0.5 / 1.5 [ASSUMPTION] × $0.008 × 730 |
| 公開 IPv4（ALB 2 個＋タスク） | 10.95（3 個） | 14.60（4 個） | 14.60（4 個） | $0.005 × 730 × 個数 |
| RDS（インスタンス＋ストレージ） | 21.01 | 79.25 | 87.53 | §2.4 |
| RDS 自動バックアップ（7 日保持） | 0 | 0 | 0 | DB 容量以内は無料 [ASSUMPTION] |
| CloudFront | 1.38 | 13.80 | 138.00 | A と同じ |
| CloudWatch（ログ 0.5 / 2 / 10GB・アラーム 5 つ） | 0.90 | 2.09 | 8.43 | 取り込み $0.76/GB が大半 |
| S3・Route 53・SES・ECR | 0.75 | 1.15 | 3.14 | |
| **合計** | **71.89（約 11,500 円）** | **167.53（約 26,800 円）** | **350.16（約 56,030 円）** | |
| WAF | ＋ 8.12 | ＋ 9.20 | ＋ 20.00 | |
| 参考: M を Single-AZ（t4g.small）にした場合 | — | 約 127.5（約 20,400 円） | — | RDS が $39.26 |

### 6.3 NAT Gateway の落とし穴

- タスクを**非公開サブネット**に置くと、ECR からのイメージ取得・SES・外部 API への通信に **NAT Gateway が要る**: **1 台 $45.26/月（約 7,240 円）＋処理 $0.062/GB**。2 AZ に置けば倍（約 14,480 円）。**S では NAT だけで構成全体の 6 割増し**になる
- 本試算は **タスクを公開サブネットに置き、セキュリティグループで ALB からの通信だけ許可**する形で NAT を避けた（公開 IPv4 $3.65/月/タスク）[DECISION: platform-engineer。公開面の判定は security-engineer へ渡す]
- 代わりに VPC エンドポイント（ECR・Logs 等）を使う手もあるが、Interface 型の単価は本取得で未確認 [UNKNOWN]。S3 の Gateway 型エンドポイントは無料 [FACT] https://aws.amazon.com/vpc/pricing/

### 6.4 初期費用・年額（B1・B2）

| | 初期（AWS 側） | B1 年額（月額 × 12） | B2 年額（月額 × 12） |
|---|---|---|---|
| S | ドメインのみ（.com 約 2,560 円 / 既存 0 円） | 約 87,000 円 | 約 138,000 円 |
| M | 同上 | 約 193,320 円 | 約 321,600 円 |
| L | 同上 | 約 636,360 円 | 約 672,360 円 |

- B は**データの移行**（既存サイトの求人データを DB へ）が要るが、AWS 側の課金は微小（作業は人件費）[INFERENCE]

---

## 7. 運用項目（会議で未決だったもの）と、追加でかかるもの

### 7.1 稼働保証（各サービスの SLA。月間稼働率。下回ると利用料の一部をクレジットで返す仕組みで、**損害の補償ではない**）

| サービス | SLA | 出典（verifiedAt 2026-12-01） |
|---|---|---|
| CloudFront | 99.9% | [FACT] https://aws.amazon.com/cloudfront/sla/ |
| S3 Standard | 99.9%（下回るとクレジット） | [FACT] https://aws.amazon.com/s3/sla/ |
| Route 53（ホストゾーン） | 100%（下回ると 10% クレジット） | [FACT] https://aws.amazon.com/route53/sla/ |
| Lambda | 99.95% | [FACT] https://aws.amazon.com/lambda/sla/ |
| API Gateway | 99.95% | [FACT] https://aws.amazon.com/api-gateway/sla/ |
| SES | 確認できず（https://aws.amazon.com/ses/sla/ は 404） | [UNKNOWN] |
| Lightsail インスタンス | 単体 99.5% ／ 2 AZ 以上に分散 99.99% | [FACT] https://aws.amazon.com/lightsail/sla-lightsail-instances-and-block-storage |
| Lightsail マネージド DB | **高可用性プランのみ 99.95%**（Standard は SLA 対象外） | [FACT] https://aws.amazon.com/lightsail/sla-lightsail-managed-databases/ |
| ECS / Fargate | 2 AZ 以上 99.99% ／ 単一タスク 99.5% | [FACT] https://aws.amazon.com/ecs/sla/ |
| ALB | 2 AZ 以上 99.99% ／ 1 AZ 99.9% | [FACT] https://aws.amazon.com/elasticloadbalancing/sla/ |
| RDS | Multi-AZ 99.95% ／ Single-AZ（単一インスタンス）99.5% | [FACT] https://aws.amazon.com/rds/sla/ |

- **構成全体の稼働率は「直列につながったサービスの積」**で、個々の SLA より低い [INFERENCE]。例: A は CloudFront 99.9% × S3 99.9% ≒ 99.8%（月 約 1.5 時間）。B2 S は ALB × Fargate 単一タスク 99.5% × RDS Single-AZ 99.5% × CloudFront ≒ 98.9%（月 約 8 時間）
- お客様へ稼働率を**約束する（SLA を出す）なら**、B は M 以上の構成（2 AZ・Multi-AZ / 高可用性 DB）が前提。**約束する数値はユーザー確認事項**（契約・返金に関わる）

### 7.2 バックアップ

| 構成 | 既定で入るもの | 追加費用 |
|---|---|---|
| A | S3 バージョニング（上書き・削除から戻せる）。サイトの原本は AFRO CMS 側にもある | 旧版の保存料（§3.1 に含めた）。ライフサイクルで 90 日後に削除を推奨 |
| B1 | インスタンスの自動スナップショット（7 日）・DB の自動バックアップ | スナップショット $0.05/GB-月（§5 に含めた） |
| B2 | RDS 自動バックアップ（保持 1〜35 日。7 日推奨）・ポイントインタイム復元 | DB 容量超過分 $0.095/GB-月。長期保管は手動スナップショット（同単価） |
| 共通 | **復元演習をしないと「取れているか」が分からない**。リリース前に staging へ 1 回復元して記録する | 演習の作業時間（人件費） |

### 7.3 セキュリティ

| 項目 | 費用 |
|---|---|
| Shield Standard（DDoS の基本防御） | **無料・自動** |
| HTTPS 証明書（ACM） | 無料 |
| WAF（推奨: コアルール・既知の悪性入力・IP 評価の 3 つ） | 月 約 1,300〜3,200 円（§3.1）。**フォーム・ログインがあるなら入れることを推奨** [INFERENCE] |
| Bot Control（応募フォームの機械送信対策） | $10/月＋$1/100 万件（1,000 万件まで無料）。CAPTCHA は $0.40/1,000 回 |
| Shield Advanced | $3,000/月・1 年契約 → **中小サイトでは不要** |
| WAF の料金改定（2027-02-01） | 1 ACL あたり実質 約 $7.30＋リクエスト。上の試算とほぼ同額 |

### 7.4 監視

| 項目 | 費用 |
|---|---|
| CloudWatch 基本メトリクス | 無料 |
| アラーム | $0.10/個-月（5 個で 約 80 円） |
| 外形監視: Route 53 ヘルスチェック＋アラーム | 約 $0.85/月（約 140 円） |
| 外形監視: CloudWatch Synthetics | **5 分間隔で $16.4/月（約 2,630 円）**、1 時間間隔で $1.37/月。間隔の選び方で 10 倍以上変わる |
| アプリのログ（B） | 取り込み $0.76/GB。DEBUG を本番で出し続けると原価になる |
| 通知先（メール・Slack 等） | SNS メール通知はほぼ 0 円 [ASSUMPTION: SNS の単価は本取得で未確認] |

**誰が見るか・夜間休日の対応をするか**は費用ではなく運用体制の問題で、未決（ユーザー確認事項）。

---

## 8. 費用リスク（想定外に増えるもの）

| # | リスク | 起き方 | 抑え方 |
|---|---|---|---|
| 1 | **転送量の急増** | 求人がバズる・画像が重い・ボットの大量取得。CloudFront 従量は**上限なし**（L で 1TB 増えるごとに 約 18,000 円） | 画像の最適化、WAF のレート制限、**CloudFront 定額プラン（超過料金なし）**、予算アラート |
| 2 | **NAT Gateway** | 非公開サブネット構成にした瞬間に 1 台 約 7,240 円/月＋通信料。2 AZ で倍 | §6.3 のとおり使わない構成にする。使うなら設計時に宣言 |
| 3 | **使っていない RDS・Lightsail・ALB** | 検証用・旧環境を消し忘れる。DB はアクセス 0 でも 24 時間課金 | 案件終了・移管時に棚卸し。タグで案件を区別 |
| 4 | **ログ保存** | CloudWatch Logs の保持が「無期限」が既定 [ASSUMPTION]。L の CloudFront ログを CloudWatch に送ると $0.50/GB | 保持期間を 30〜90 日に設定、CloudFront ログは S3 へ（配信無料） |
| 5 | **公開 IPv4** | 1 個 約 584 円/月。未使用の Elastic IP も課金 | 不要な IP を解放 |
| 6 | **T4g の CPU クレジット超過** | RDS t4g が高負荷を続けると $0.075/vCPU-時 | CPU 使用率アラーム |
| 7 | **フォームの悪用** | スパム送信で SES の送信数・評判が悪化（費用は小さいが送信停止の危険） | WAF・CAPTCHA・送信回数制限 |
| 8 | **無料枠の終了・共有** | 1 アカウントに複数サイトを載せると CloudFront 無料枠を分け合う | お客様ごとにアカウントを分ける |
| 9 | **為替** | 160 円/USD は高めの仮置き。AWS は USD 建て（日本円請求でも換算） | 実請求で月次に突合 |
| 10 | **WAF の料金改定（2027-02）** | 構成によっては増減する | 改定後の初回請求で確認 |

**予算アラートは構築初日に設定する**（例: 月額見込みの 150%。AWS Budgets 自体の料金は本取得で未確認 [UNKNOWN]）。

### 8.5 移管の前提（納品案件）

お客様のアカウントで運用するなら、請求先・Owner・ドメインの名義をお客様へ移す（`ai-dev-team:delivering-to-customer`）。AFRO のアカウントで預かるなら、**サイトごとの原価を分けるためにアカウント（または最低でもタグ）を分ける**。どちらにするかは**ユーザー確認事項**。

**決定 2026-12-10（ユーザー・D-1）: AFRO の既存の AWS アカウント 1 つに全お客様のサイトを置く。サイトごとにバケット・配信・書き込みロールを分け、お客様ごとの原価はタグで分ける**（`AWS_PUBLISH_INFRA_PLAN.md` §1.1・§9・§10.3。ブランチ docs/aws-publish-infra）。無料枠はアカウント内の全サイトで分け合う前提で見る（本書の主表は無料枠を使わない保守側）。

**決定 2026-12-11（ユーザー・要件との食い違い #15）: AWS のホスティング費はお客様へ請求する（AFRO の持ち出しにしない）。金額は未確定**。金額・実費か定額か・保守費と別建てか は [OPEN Q-591]（`docs/system/open-questions.md`）。本書は原価の資料のまま、販売価格は書かない。

---

## 9. 1 案件あたりの予算（AI ＋ AWS）

> ユーザー追加依頼（2026-12-01）。AI の数字は `docs/design/AI_COST_ESTIMATE_2026-12.md` §0・§3.2（Sonnet 5.5・テンプレート使い回し）をそのまま使う。AWS は本資料の値。為替は両資料とも 160 円/USD。

### 9.1 前提

| 項目 | 値 | 出所 |
|---|---|---|
| AI 制作費（見込み / 最悪） | S 約 880 / 2,470 円、M 約 2,010 / 5,200 円、L 約 8,170 / 16,190 円 | `AI_COST_ESTIMATE_2026-12.md:84` |
| 営業プレゼン（ライブ） | 1 回 最悪 約 187 円 × **3 回**（契約前の実演・作り直し込み）＝ **561 円**。見込み側も同額で置いた（保守側） | 単価 `AI_COST_ESTIMATE_2026-12.md:47`、回数 3 は [ASSUMPTION] |
| Stitch | **50 円/画面は仮置き [UNKNOWN]**。デザイン生成を Stitch で 3 案ずつ作ると T × 2 回 × 150 円 ＝ S 約 3,000 円 / M 約 6,000 円 / L 約 12,000 円が**上乗せされうる**（下表の合計には含めない） | `AI_COST_ESTIMATE_2026-12.md:31,93`（T = 10 / 20 / 40） |
| AWS 初期 | ドメイン .com 1 年 約 2,560 円 [ASSUMPTION]（既存ドメインなら 0 円） | §2.1 |
| AWS 月額 | §0 の値（A は WAF なし／WAF ありの 2 行） | §3〜§6 |

### 9.2 初年度の合計（円・税抜）

初年度合計 ＝ AI（制作＋プレゼン 3 回）＋ AWS 初期 ＋ 月額 × 12

| 規模 | 構成 | AI 一回分（見込み / 最悪） | AWS 初期 | AWS 月額 | **初年度合計（見込み / 最悪）** |
|---|---|---|---|---|---|
| S | A | 1,441 / 3,031 | 2,560 | 370 | **約 8,400 / 10,000** |
| S | A＋WAF | 同上 | 2,560 | 1,670 | 約 24,000 / 25,600 |
| S | B1 | 同上 | 2,560 | 7,250 | 約 91,000 / 92,600 |
| S | B2 | 同上 | 2,560 | 11,500 | 約 142,000 / 143,600 |
| M | A | 2,571 / 5,761 | 2,560 | 2,430 | **約 34,300 / 37,500** |
| M | A＋WAF | 同上 | 2,560 | 3,900 | 約 51,900 / 55,100 |
| M | B1 | 同上 | 2,560 | 16,110 | 約 198,500 / 201,600 |
| M | B2 | 同上 | 2,560 | 26,800 | 約 326,700 / 329,900 |
| L | A | 8,731 / 16,751 | 2,560 | 22,630 | **約 282,900 / 290,900** |
| L | A＋WAF | 同上 | 2,560 | 25,830 | 約 321,300 / 329,300 |
| L | B1 | 同上 | 2,560 | 53,030 | 約 647,700 / 655,700 |
| L | B2 | 同上 | 2,560 | 56,030 | 約 683,700 / 691,700 |

- **S・M では AWS の運用費が AI 制作費を上回るのは B を選んだときだけ**。A なら 1 年分の AWS（S 約 4,400 円・M 約 29,000 円）と AI（1,400〜5,800 円）が同じ桁 [INFERENCE: 上表]
- **L の A は CloudFront 定額プラン Pro（$15）に収まれば月 約 2,800 円 → 初年度 約 45,000〜53,000 円**に下がる（§3.1。上限超過時の挙動は [UNKNOWN]）
- 2 年目以降は AI の制作費が無く、AWS の月額 × 12 ＋ ドメイン更新が中心（改修で AI を使えばその分）

### 9.3 含めていないもの

- **人の作業**（要件定義・デザイン調整・構築・移行・保守・監視対応）
- ドメインは .com 新規 1 年のみ含めた。.jp（約 8,640 円/年）・既存ドメインの他社での更新料は含めない
- **AFRO CMS 自体の基盤費用（Firebase / GCP）**: 設計書では Blaze 移行後も「**ほぼ 0 円/月**（Confidence: MEDIUM・未計測）」、予算アラート 1,000 円/月（`docs/design/BACKEND_FIREBASE.md:594`、`docs/operations/RUNBOOK_FIREBASE.md:14,215`）。**全案件で共有の費用なので案件ごとには按分していない**。プレゼン・AI ワーカーの GCP 費用（Cloud Functions・Cloud Tasks・Secret Manager）も同じ扱い（`RUNBOOK_FIREBASE.md:189`）
- 消費税、SES の専用 IP、Shield Advanced、有償のサポートプラン、Savings Plans による割引

---

## 10. 未確認事項（[UNKNOWN] と次の確認方法）

| # | 未確認 | 影響 | 確認方法 |
|---|---|---|---|
| U-1 | CloudFront 定額プランの上限超過時の挙動・Route 53 の同梱範囲 | L の A が 約 2,800 円か 約 22,600 円かが決まる | 公式ドキュメント（Flat-rate plans）を読む |
| U-2 | 1 PV あたりの転送量・リクエスト数 | CloudFront 費用が比例 | アイグラン現行サイトを Chrome の Network タブで実測（初回・再訪） |
| U-3 | ドメイン料金の公式 PDF | 初期費用（数千円） | Route 53 料金ページの PDF を取得 |
| U-4 | Lightsail DB のバックアップ同梱範囲、Lightsail CDN の超過単価 | B1 の数百円〜 | Lightsail のドキュメント |
| U-5 | VPC Interface エンドポイント・SNS・AWS Budgets の単価 | B2 で NAT を避けられない場合の代替費用 | 公式料金ページ／Price List API |
| U-6 | SES の SLA | 稼働保証の説明 | AWS の SLA 一覧 https://aws.amazon.com/legal/service-level-agreements/ |
| U-7 | 為替 | 全体 | 実請求の円換算で月次突合 |

**実請求との突合**: 構築後 1 か月目の請求で本試算と比較し、差の理由を書く（計算値と実請求は一致しないことがある。理由を確かめずに設計値にしない）。

## 10. Stitch を含めた 1 案件の初年度合計（2026-12-01 ユーザー依頼）

Stitch は 1 画面 50 円の仮置き [ASSUMPTION: 料金は未確認。AI_ROUTER.md]。§9 の合計に Stitch の加算（S 3,000 / M 6,000 / L 12,000 円）を足したもの。

| 構成 | S（20p） | M（100p） | L（1,000p） |
|---|---|---|---|
| A 静的＋フォーム（見込み / 最悪） | 約 11,400 / 13,000 円 | 約 40,300 / 43,500 円 | 約 294,900 / 302,900 円 |
| B2 Fargate＋ALB＋RDS | 約 145,000 円 | 約 333,000 円 | 約 696,000 円 |

Stitch が無料（Google Labs の試用扱い）なら §9 の値に戻る。人の作業費・CMS 基盤は含まない
