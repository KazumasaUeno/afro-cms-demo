# Security Review: AWS 公開先インフラ計画（設計段階）

- 日付: 2026-12-10 / 担当: security-engineer / 規模: XL（クラウド間認証・外部への書き込み・戻せない公開）
- 対象: branch `docs/aws-publish-infra` @ c542286 — `docs/design/AWS_PUBLISH_INFRA_PLAN.md`、`infra/aws/cms-site.yaml`、`infra/aws/account-baseline.yaml`、`infra/aws/params.cmstest.example.json`
- 照合先: `functions/src/cms/publish/aws.ts`・`keys.ts`・`index.ts`（validateAwsTarget）・`functions/src/cms/callables.ts:530`（idToken）、`docs/design/LIVE_STAGES_5_8_DATA.md` §6.6
- 方法: 静的に読むだけ。AWS / GCP / Firebase の呼び出しなし。テンプレートの構文検証（cfn-lint / validate-template）は**未実施**
- 秘密情報: 実値は扱っていない。params の例はプレースホルダのみ（`params.cmstest.example.json:4`）

## 判定: **APPROVE WITH CONDITIONS**

BLOCKER 0 / HIGH 0 / MEDIUM 6 / LOW 7。権限の境界（信頼ポリシー・パスの範囲・OAC・ACL なし）は §6.6 と aws.ts に合っている。条件は、構築前に計画を直す M-1・M-6 と、本番公開（S-7）より前に済ませる M-2〜M-5。

## 1. OIDC の信頼（`cms-site.yaml:215-225`）

- [FACT] IAM 公式（reference_policies_iam-condition-keys、2026-12-10 確認）: `accounts.google.com:aud` はトークンに `azp` があれば `azp`、無ければ `aud` に対応する。`azp` がある場合、トークンの `aud` は `accounts.google.com:oaud` に対応する。テンプレートの対応（aud=SA の数値 ID・oaud=`{GcpProjectId}/publish/{pid}`・sub=SA の数値 ID）は正しい。
- [FACT] IAM 公式（id_roles_create_for-idp_oidc、2026-12-10 確認）: 「Google・Facebook・Amazon Cognito の OIDC IdP を使う場合は、**IAM IdP を別に作らないこと**。これらは AWS に組み込み済み」。Principal は `{"Federated":"accounts.google.com"}`。Google は「共有 OIDC プロバイダの IdP コントロール」の一覧に**載っていない**（id_roles_providers_oidc_secure-by-default）。→ 計画 §2.2 の UNKNOWN は解消。代わりの案（`AWS::IAM::OIDCProvider` を作る）は公式の指示と逆なので削除する（M-1）。
- [FACT] `buildAudience`（`keys.ts:14-17`）は `afro-cms-4a6ff/publish/{pid}` で、`GcpProjectId` の既定値と完全一致する。pid の正規表現も同じ（`cms-site.yaml:16` と `keys.ts:15`）。
- 別の GCP SA から引き受けられるか: **できない**。`sub` と `azp` を SA の数値 ID（全体で一意）に固定している。[INFERENCE] メタデータサーバの SA の ID トークンには `azp`=SA の数値 ID が入る。仮に入っていなくても、`:aud` が audience 文字列と比べられて**拒否側に倒れる**（開かない側の失敗）。S-6 でトークンのクレーム名だけを確かめる（値・トークンは記録しない）。
- 別の pid で引き受けられるか: `oaud` を完全一致にしているので、別案件の audience を持つトークンは拒否される（ST-02）。**ただしこれは設定ミス（別サイトの roleArn を指定した）を防ぐ境界であって、publisher SA そのものに対する境界ではない**。この SA で動くコード、または SA に `serviceAccountTokenCreator` を持つ主体は、どの audience のトークンでも作れるので、**すべてのサイトのロールを引き受けられる**。この境界は GCP 側の §6.6（この SA で動くのは 3 関数だけ・Token Creator は 1 主体だけ）と G-6 の棚卸しが支えている。受容リスクとして記録する。
- [FACT] `validateAwsTarget`（`index.ts:26`）は 12 桁のどのアカウントの roleArn でも受け付ける。トークンは AWS STS にしか送られない（region は正規表現で検査）ので漏れはしない。ただし admin が他社アカウントのロールを指定すると、そのアカウントへ公開されてしまう。admin は信頼済みの主体なので LOW（L-6）。

## 2. 権限ポリシー（`cms-site.yaml:226-241`）

- [FACT] Put / Delete / Get を許すのは `{bucket}/site/p/*`・`site/news/*`・`site/_cms/*` だけ。CloudFront の無効化は自分の Distribution だけ。ListBucket・PutObjectAcl・DeleteObjectVersion・バケット設定の権限は持たない。これは `ALLOWED_ROOTS`（`keys.ts:9`）と、空の prefix を禁止する決定（§6.6）に合っている。
- サイトのルートや開発者のファイルを上書きできるか: **できない**。`site/index.html`・`site/assets/*` などの開発者のパスと、`site/` の外はどの Allow にも当たらない。`SitePrefixName` は `news`・`p` を禁止し（`:31`）、`_cms` は先頭の文字で弾かれる。`assertPrefix`（`keys.ts:32-37`）と一致している。
- 削除のリスク: `DeleteObject` をバージョンを指定せずに呼ぶと削除マーカーが付くだけで、`DeleteObjectVersion` は持っていない。旧版は 30 日まで戻せる（`:80-83`）。乗っ取られた場合の最悪は、CMS のパスの改ざん・削除と、30 日以内なら戻せる状態にとどまる。妥当。
- 残る点: Put は CMS のパスの下で任意の Content-Type を書ける（Content-Type の許可リスト `keys.ts:87` はコード側だけ）。SA が乗っ取られた場合は、同じオリジンの `_cms/` に HTML を置くことによる XSS も被害に含まれる → L-3（CSP）。

## 3. バケット（`cms-site.yaml:58-113`）

- [FACT] BPA 4 項目すべてオン・BucketOwnerEnforced・SSE-S3・バージョニング・TLS 以外の拒否・OAC の `AWS:SourceArn` はこの Distribution だけ・削除時は Retain。良い。
- L-1: OAC の Allow の Resource がバケット全体（`${SiteBucket.Arn}/*`、`:103`）。OriginPath によって実際に配信されるのは `site/` だけだが、多重防御として `${SiteBucket.Arn}/${SitePrefixName}/*` に絞る。
- L-2: 削除マーカーの期限切れ処理（`ExpiredObjectDeleteMarker`）が無い。費用は小さいので任意。

## 4. CloudFront（`cms-site.yaml:143-207`）

- [FACT] HSTS 1 年・nosniff・XFO SAMEORIGIN・Referrer-Policy を `Override` で付けている。従量課金ならカスタムの応答ヘッダポリシーを使える（計画 §1.3。定額の Free / Pro では使えない）ので、CSP は実現できる。
- L-3: CSP の既定が空（`:37-40`）。サイトの表示を壊さない最低限の値（`object-src 'none'; base-uri 'self'; frame-ancestors 'self'`）を既定にすることを推奨する。上書きは開発者が行う。
- [FACT] 403 と 404 を `/404.html`（404 応答）に読み替えている（`:202-204`）。S3 の AccessDenied の本文が外に出ない。良い。
- L-4: 既定の `*.cloudfront.net` 証明書では最小の TLS バージョンを固定できない。テストサイトに限れば受容する。独自ドメインのときは TLSv1.2_2021（`:181`）。
- アクセスログ: 無し（D-7）。M-4 と合わせて判断する。

## 5. アカウントの土台（`account-baseline.yaml`）

- [FACT] CloudTrail（全リージョン・グローバルサービスのイベントを含む・ログファイルの検証）・予算・Access Analyzer（ACCOUNT）。IAM ユーザーは作らない。
- **M-2（安価で重要・費用 0）**: SCP が無い。afro-sites の管理者（AfroPlatformAdmin）は、自分の行動を記録する Trail を止められる・消せる。次を拒否する SCP を `afro-sites` に付ける: `cloudtrail:StopLogging / DeleteTrail / UpdateTrail / PutEventSelectors`、`organizations:LeaveOrganization`、`iam:CreateUser / CreateAccessKey / CreateLoginProfile`（「長期鍵を作らない」をルールから強制へ変える）、`access-analyzer:DeleteAnalyzer`。可能なら、許可するリージョンを ap-northeast-1 と us-east-1 だけにする（グローバルサービスは除外する）。
- **M-3**: Trail を、管理アカウントの組織 Trail（1 本目の管理イベントは無料）と管理アカウント側のバケットに移す。そうしないと、メンバーアカウントの管理者がログのバケットを消せる。または M-2 の SCP で TrailBucket の削除も拒否する。
- **M-5**: ルートの扱い。メンバーアカウントのルート認証情報を「ルートアクセスの一元管理」で削除する（無料。U-2 の後）。ルートのサインインと `ConsoleLogin` の失敗を EventBridge で拾って SNS のメールへ送る（us-east-1。無料枠内）。
- L-5: Cost Anomaly Detection（無料）を追加する。Trail のバケットにはバージョニングまたは Object Lock を入れる（ログファイルの検証は改ざんを「見つける」だけで、削除は防げない）。

## 6. 展開の手順（計画 §7）

- **M-1**: §2.2 の行 65 と S-6 の「OIDC プロバイダが足りなければ追加する」を削除し、「不要（FACT・公式・2026-12-10）」に書き換える。S-6 ① が失敗したら、クレームの対応（azp の有無）を疑う。
- **M-4**: サイトのバケットへの書き込みを誰が行ったか追えない。`AssumeRoleWithWebIdentity` は記録されるが、PutObject / DeleteObject は管理イベントではない。サイトのバケットに限り、**書き込みだけのデータイベント**（10 万件あたり 0.10 USD、テストサイトでは 1 円未満）を入れることを推奨する。継続費用なので D-7 でユーザーに判断を求める。入れない場合は受容リスクとして記録する。あわせて、§6.6 の RoleSessionName `cms-{pid}-{jobId}` と aws.ts:74（`cms-{pid}` だけ）が食い違っている → backend-engineer へ渡す（ジョブ単位で追えない）。
- **M-6**: 開発者がデプロイするときの ID が決まっていない。§5 の `aws s3 sync` を誰の権限で実行するかが無い。許可セット `AfroSiteDeployer` を作り、各サイトのバケットの `site/*` への Put / Delete / List を許し、`site/p/*`・`site/news/*`・`site/_cms/*` を明示的に Deny する。こうすれば `--delete` の事故を、`--exclude` だけに頼らず IAM で防げる。決めずにおくと、管理者の権限で配布するか IAM ユーザーの鍵を作ることになる。
- S-6 の否定試験に追加する項目（T-10 / T-11）: ⑥ 範囲外のキーへの Get / Delete（`site/index.html`）→ AccessDenied。⑦ ListBucket → 拒否。⑧ 別の DistributionId への CreateInvalidation → 拒否。⑨ PutBucketPolicy / PutObjectAcl → 拒否。⑩ 開発者用の許可セットで `site/p/x` に Put → 拒否（M-6）。⑪ トークンのクレーム名に azp があること（値は記録しない）。② の「別の SA」は、デプロイ担当者の利用者トークン（`gcloud auth print-identity-token`）でよい。
- L-7: S-6 の手順で、ローカルで publisher SA のトークンを作るには Token Creator が要る（§6.6 の 1 主体だけ）。トークンは持参人トークンなので、端末・ログ・チャットに貼らない（900 秒のセッションに使い切る）と手順に書く。
- 戻し: `delete-stack` でもバケットは Retain で残るので、同じ名前でもう一度作ると失敗する（手順に注記する）。S-4 で公開するのは架空の HTML、S-5 のヘッダ確認は S-7 より前なので、**確認前に実データが公開される段は無い**。S-2 の「6 種」は実際には 7 種のリソース（Bucket・Policy・OAC・Function・Headers・Distribution・Role）。直す。

## 7. 未確認

- テンプレートの構文と実際の動き（cfn-lint・デプロイ・AssumeRole）は未確認 → B-2 / S-6。
- GCP 側の publisher SA の IAM ポリシーの実物は未確認（リポジトリの外）→ 取り寄せ先は G-6 の `get-iam-policy` の出力。
- Identity Center の許可セットの中身（ポリシー・MFA を「毎回」にする設定）は計画に記載が無く、未確認。
