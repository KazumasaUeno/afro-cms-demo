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

---

## Delta d99f9cb（単一アカウント・100 サイト・共有部品）— 2026-12-10 security-engineer

- 範囲: `git diff 350378b..d99f9cb`（plan、`account-baseline.yaml`、`cfn-service-role-policy.json`、`daily-permission-boundary.json`、`site-deployer-policy.json`、`cms-platform.yaml`、`cms-site.yaml`、`cms-cert.yaml`、`deploy-site.sh`、`security-alerts.yaml`）。静的に読んだだけ。クラウドは呼んでいない。
- 前回の M-2 / M-3 / M-5（SCP・組織 Trail・ルートの一元管理）は、ユーザーの決定（単一アカウント・最終）により取り下げる。代わりの措置を下で評価した。

### 判定: **REVISE**（アカウント統制の部分。B-3 の前に H-1 を直すこと）。サイトの部分（共有 OAC・KVS・バケットポリシー）は条件つきで承認

**H-1（HIGH）日常用の権限（Daily）から CloudFormation のサービスロールを経由して権限を昇格でき、境界を迂回できる。** `cfn-service-role-policy.json:5-7`
- サービスロールは `afro-cms-publish-*` に対して `CreateRole`・`PutRolePolicy`・`UpdateAssumeRolePolicy` を持つ。しかし次の 3 つに制限が無い。
  - インライン ポリシーの中身
  - 信頼ポリシーの中身
  - 権限境界（`iam:PermissionsBoundary` の条件が無い）
- そのため Daily の利用者は、テンプレート 1 本で次のことができる。
  1. ロール `afro-cms-publish-x` を作る（信頼 = 自分のアカウント、または他社のアカウント。権限 = `*:*`）。
  2. `sts:AssumeRole` でそのロールに入る（PowerUserAccess で可能）。
  3. これで境界の無い管理者になる。Trail の停止、`BypassGovernanceRetention`、IAM ユーザーと鍵の作成ができ、外部から入れる裏口も残せる。
- `SiteResources` の `s3:*` が Resource `*` であることも問題。CloudFormation の `AWS::S3::BucketPolicy` を使えば、`afro-cloudtrail-*` のポリシーを差し替えられる（境界の `ProtectLogBucket` を迂回できる）。サイトのバケットの公開化もできる。
- 直し方:
  - (a) サービスロールの `CreateRole` と `PutRolePolicy` に `Condition StringEquals iam:PermissionsBoundary = arn:…:policy/afro-cms-publish-boundary` を付ける。`afro-cms-publish-boundary` は次の 2 つだけを許すポリシーにする。
    - `s3:Put/Get/DeleteObject` を `afro-cms-site-*/site/{p,news,_cms}/*` に対して
    - `cloudfront:CreateInvalidation`
  - (b) `iam:DeleteRolePermissionsBoundary`・`iam:PutRolePermissionsBoundary` を Deny する。
  - (c) `s3:*` の Resource を `arn:aws:s3:::afro-cms-site-*` に絞り、`afro-cloudtrail-*` を明示的に Deny する。
  - (d) Daily に付ける PassRole に `iam:PassedToService = cloudformation.amazonaws.com` の条件を付ける。PassRole の文面はリポジトリに無く、[UNKNOWN]。
  - (e) EventBridge で `CreateRole`・`UpdateAssumeRolePolicy` と Access Analyzer の検出を通知する。
- 信頼ポリシーの中身は IAM の条件では縛れない。したがって (a) の境界で、昇格しても得られる権限の上限を「公開パス」にとどめる、という考え方になる。

**M-7（MEDIUM）BreakGlass を使ったときの通知が実装されていない。** plan:31 と §8.1 は「使うたびにアラート」と書いているが、`security-alerts.yaml:32-45` にあるのはルートのサインインとログイン失敗の 2 つだけ。
- 次の 2 つを追加する。
  - AfroBreakGlass の許可セットのロール（`AWSReservedSSO_AfroBreakGlass_*`）が行った API 呼び出しの通知
  - `cloudtrail:StopLogging / DeleteTrail / UpdateTrail / PutEventSelectors`、`s3:PutBucketPolicy / PutBucketObjectLockConfiguration / DeleteBucket`（`afro-cloudtrail-*` に対するもの）の通知。どれも管理イベントなので無料。
- 注意: 削除するときの `BypassGovernanceRetention` はデータイベントなので、管理イベントの Trail には残らない。

**M-8（MEDIUM）残存リスクの記述（§8.1:167）が実際と違う。**
- 「日常用に IAM 権限を持たせない」とあるが、H-1 によって Daily が事実上の IAM 全権に届く。H-1 を直すまでは「Daily で統制を外せる」と書く。
- 直した後も、次の点は書いておく。
  - サービスロールで作るロールは、境界の範囲（全サイトの公開パス）までは得られる。
  - KVS を書き換えられる人（PowerUser）は、全サイトの 301 を変えられる（M-9）。

**M-9（MEDIUM）共有 KVS のホスト分離が運用の約束に頼っている。** `cms-platform.yaml:134-164`、plan §10.5:232
- [FACT] 実行時の分離は成り立っている。キーは `host + uri` で、CloudFront は Host（alias）でディストリビューションを選ぶ。したがって A のディストリビューションが B のホストのキーを引くのは、B へのリクエストのときだけ。リクエストから転送先を決めることはできないので、リクエストを使った open redirect にはならない。
- [FACT] バケットポリシーの `AWS:SourceArn` はサイトごとのまま（`cms-site.yaml` は変わっていない）。OAC を共有しても、別のサイトのバケットは読めない。
- 残る危険は書き込み側にある。Daily（PowerUserAccess）は KVS の全キーを書ける。誤りや悪意によって、他のホストのパスを外部（フィッシングのサイト）へ 301 させられる。301 はブラウザにキャッシュされるので、戻すのにも時間がかかる。
- 直し方: KVS への登録はスクリプトだけで行う。スクリプトは次を検査する。
  - キーのホストが、そのサイトの `sites/*.env` の DOMAIN に一致する
  - 値は `https://` で始まる
  - 値の転送先は同じホストか、許可リストにある
  - CR / LF が無い
- 登録した差分は TASK の記録に残す。
- 機能面の小さな点（LOW）: 説明は「小文字のキー」だが、`r.uri` を小文字にしていない（:157）。クエリ文字列は捨てられる。

**Object Lock（D-9）**
- ガバナンス・モードを採用してよい。ただし条件がある。
  - Daily の境界で `BypassGovernanceRetention` を Deny している（境界 :21）
  - H-1 を直す
  - M-7 の通知を入れる
- 単一アカウントで本当に守る相手は BreakGlass とルート。ガバナンス・モードでは、この 2 つは消せる。
- 量は年に数 MB なので、コンプライアンス・モードを 90 日などの短い期間で使っても費用は誤差の範囲。「消せない証拠」を重く見るなら、選択肢②の短い期間版を勧める。最終判断はユーザー。

**LOW**
- L-8: `site-deployer-policy.json` は、全サイトのバケット（`afro-cms-site-*`）と `CreateInvalidation` の `*` を許している。社外の開発者が加わるなら、サイトごとの許可セットかタグの条件（`aws:ResourceTag/customer`）で絞る。
- L-9: Daily の権限は PowerUserAccess なので、境界で Deny していない `sns:Unsubscribe` や、SNS のトピックのポリシー変更で通知を止められる。境界の `KeepAnalyzerAndAlerts` に `sns:SetTopicAttributes`・`sns:Unsubscribe`・`events:PutRule` を加える（PutRule は対象の規則名に限る）。

### 未確認

- Identity Center の許可セットへの境界の付け方（権限境界として付けるのか、インライン ポリシーの Deny として付けるのか）は、実物が無く [UNKNOWN]。Deny はどちらで付けても効く。
- 上の CloudFormation の書式（KVS の関連付け、Object Lock の書式）は B-2 の検証の対象。

---

## Re-check 922b05c — 2026-12-10 security-engineer

- 範囲: `git diff b5dc33b..922b05c`。静的に読んだだけで、クラウドは呼んでいない。
- **判定: APPROVE WITH CONDITIONS**。残る BLOCKER・HIGH は無い。H-1 は閉じた。条件は B-3 の否定試験で確かめること。

### H-1 は閉じた

確認した根拠は次のとおり。

- `cfn-service-role-policy.json`
  - `CreateRole` と `PutRolePolicy` に `iam:PermissionsBoundary` の条件が付いている。
  - Deny している操作: `Attach/DetachRolePolicy`・`Put/DeleteRolePermissionsBoundary`・`CreatePolicy`・`CreatePolicyVersion`・`SetDefaultPolicyVersion`・`DeletePolicy(Version)`。
  - S3 の Allow は `afro-cms-site-*` だけで、`afro-cloudtrail-*` は明示的に Deny している。
  - IAM の Resource は `afro-cms-publish-*` だけ。サービスロール自身（`afro-cfn-sites`）はこの名前に当たらないので、自分のポリシーは編集できない。
- `daily-permission-set-policy.json`: PassRole は `afro-cfn-sites` だけで、`iam:PassedToService=cloudformation.amazonaws.com` の条件が付いている。
- `cms-site.yaml`: PublishRole に `PermissionsBoundary` が付いた。

### 新しい昇格経路は無い

確認した経路は次のとおり。

- 境界のポリシーそのものを書き換える経路
  - Daily: PowerUser は IAM を持たないうえ、境界で `CreatePolicyVersion` と `DeletePolicy` を Deny している。
  - サービスロール: 同じ操作を Deny している。
  - CloudFormation 経由で `afro-baseline` スタックを更新しても、サービスロールには `CreatePolicyVersion` が無いので失敗する。自分の権限で更新しても、IAM を持たないので失敗する。
- アラートを外す経路
  - サービスロールは `events:*` を持たない。
  - Daily は境界で `events:Put/Delete/RemoveTargets` と `sns:SetTopicAttributes / Unsubscribe` を Deny している。
- 確認の残り: `PutRolePolicy` で `iam:PermissionsBoundary` の条件が評価されることは [INFERENCE]（公式の条件キー表の記憶による）。B-3 の否定試験に `PutRolePolicy` の拒否も加える。

### 残る点（MEDIUM。受容して記録する）

- `UpdateAssumeRolePolicy` には条件を付けられない。そのため、境界つきのロールの信頼先を**外部のアカウント**に書き換えられる。こうすると、Identity Center のアクセスを止めても残る裏口になり、その権限は**全サイトの公開パスと無効化**に及ぶ（境界の Resource が `afro-cms-site-*` 全体のため）。
- 検知の手段はある。`afro-iam-role-change`（UpdateAssumeRolePolicy）と `afro-analyzer-finding`（外部から入れる信頼）の通知が付いている。
- §8.1 の「境界つきロールを作れる」の行に、「外部の信頼による持続」を明記する。アラートが鳴ったときの初動（信頼ポリシーを戻す・ロールを削除する）を RUNBOOK に 1 行加える。

### M-7・M-8・M-9

- M-7 は閉じた。BreakGlass の使用・Trail の改ざん・ログバケットの改ざん・IAM の変更・Access Analyzer の検出を通知する。us-east-1 と ap-northeast-1 の両方に置く。データイベントは拾えないという限界も書いてある。
- M-8 は閉じた。§8.1 に、Daily から境界つきロールを作れることと、KVS を書ける人が全サイトの 301 を変えられることが書いてある。
- M-9 は、手順としては閉じた。`kvs-put.sh` がホストと https、CR/LF を検査し、関数は URI を小文字にして引く。ただし技術的に遮断しているわけではなく、そのことは §8.1 に明記されている。

### LOW

- `cfn-service-role-policy.json` と `daily-permission-set-policy.json` の `ACCOUNT_ID` はプレースホルダのまま。B-3 で置き換え忘れると、条件が永久に一致しなくなり、作成が失敗する（開かない側に倒れる）。

---

## Delta 2dfccef（PricingMode payg|free|pro・WAF・プラン運用）— 2026-12-10 security-engineer

- 範囲: `git diff 118223d..2dfccef` のうち `infra/aws/`（plan の差分は流し読み）。静的に読んだだけで、クラウドは呼んでいない。
- **判定: APPROVE WITH CONDITIONS**。BLOCKER・HIGH は無い。**H-1 は閉じたまま**。条件は M-10 を B-3 までに入れること。

### H-1 は閉じたまま（`cfn-service-role-policy.json:21`）

- 追加された `wafv2:*`・`pricingplanmanager:*`・`budgets:*` には、IAM の書き込みも S3 のバケットポリシーも含まれない。IAM の Deny（:13-15）と S3 の範囲（:16-19）は変わっていない。
- [INFERENCE] Budgets の自動アクション（`CreateBudgetAction`）は実行ロールの `iam:PassRole` が要る。サービスロールは PassRole を持たないので、ここから IAM・SCP を付ける経路は無い。WAF のログ出力は `aws-waf-logs-*` のバケットか `iam:CreateServiceLinkedRole` が要り、どちらも範囲の外にある。
- 新しい権限ではない: Daily は PowerUserAccess なので、この 3 つは**もともと直接持っている**（境界にこれらの Deny は無い）。

### M-10（MEDIUM）有料プランの承認とプランの引き上げを、Daily が誰でも・いつでもできる

- `deploy-site.sh:22` の `yes` の入力は手順上の確認にすぎない。Daily は CLI で `ApprovePaidSubscription` やプランの変更（Business・Premium への引き上げを含む）を直接呼べる。サービスロールも `pricingplanmanager:*` を持つ（:21）。
- 同じく `budgets:*`（Daily とサービスロールの両方）で、アカウントの予算（`account-baseline`）とサイトの予算を消したり書き換えたりできる。課金の警報を、課金を起こした本人が外せる。
- 直し方:
  - (a) `daily-permission-boundary.json` で `ApprovePaidSubscription` とプランの変更の操作を Deny し、承認は BreakGlass で行う（使うたびに通知が鳴る）。2 人で確認する運用になる。
  - (b) または、少なくとも EventBridge で `pricingplanmanager` の書き込み（管理イベント）と `budgets:DeleteBudget / UpdateBudget` を通知する。
  - (c) サービスロールの `pricingplanmanager:*` は、作成・参照・削除・タグの操作だけに絞る。正確なアクション名は B-2 で確認する（plan :379 の推奨を実際に入れる）。`budgets:*` も `afro-cms-site-*` の予算だけに絞る。

### kvs-put.sh の auto（問題なし）

- [FACT] auto は ARN を決めるだけ（`kvs-put.sh:9-16`）。そのあとで、ホストの検査（:22-26）と DOMAIN を頭に付けたキー（:27）が、前と同じように必ず実行される。
- env の SITE_ID・SHARD・PRICING_MODE が誤っていて別サイトの KVS に書き込んでも、キーは自分の DOMAIN で始まる。別サイトの Distribution にはそのホストの要求が来ないので、書いたキーは使われない（M-9 と同じ考え方）。生の ARN を渡す場合と危険は変わらない。

### 共有 WAF（LOW＋確認事項）

- [FACT] サイトのスタックは ARN を参照するだけ（`cms-site.yaml:166`）で、ACL を変える手段を持たない。ACL を変えられるのは `afro-cms-waf-shared` スタックだけで、そこを変えると全 payg サイトに一度に効く（設計どおり）。変えるときは TASK に記録する。
- Count の期間中は、どのサイトにもレート制限が効かない。フラッドが来れば、そのまま従量課金になる。予算の通知は上限ではない。
  - 条件: Count は 7 日以内とし、終了日を TASK に書く。既定は Block のまま（`cms-waf-shared.yaml:24`）にする。
- L-10: サービスロールの `wafv2:*` は Resource が `*`。`arn:aws:wafv2:us-east-1:ACCOUNT_ID:global/*/afro-cms-*` に絞る。
- [UNKNOWN] 1 つの ACL を複数の Distribution で共有したとき、レートを全サイト合算で数えるかは分かっていない。合算なら、同じ IP（会社の NAT・巡回の確認）が別サイトで誤ってブロックされる。B-2 で確認する。合算の場合は、集計キーを IP と Host の組み合わせにする。

### Free/Pro の CSP（LOW。残存リスクとして記録）

- [FACT] `cms-site.yaml:190` は `Managed-SecurityHeadersPolicy` を使う。公式によれば、この管理ポリシーは HSTS（1 年）・nosniff・X-Frame-Options SAMEORIGIN・Referrer-Policy strict-origin-when-cross-origin を付ける。ID が正しいかは S-5 で応答ヘッダを見て確かめる。
- 欠けるのは CSP（L-3 の `object-src 'none'; base-uri 'self'`）。`frame-ancestors` は X-Frame-Options で代わりになる。
- plan :185 の「任意の Content-Type を書ける → CSP 既定（L-3）で緩和」は payg にしか当てはまらない。§8.1 に「Free/Pro では緩和なし」と書き足す。
- plan :306 は「Function でヘッダを足す」としているが、今の関数は viewer-request の関数で、応答のヘッダは足せない。足すなら viewer-response の関数が要る。

### plan-usage-check.sh（問題なし）

- [FACT] 資格情報は扱わない（SSO のプロファイルを使う）。出力と SNS に出すのは、サイト ID・モード・割合だけ。データ点が無いときは `None` を 0 として扱う。

### LOW

- L-11: `deploy-site.sh` は、どの `cloudformation deploy` にも `--role-arn`（`afro-cfn-sites`）を付けていない（:36・:44・:54）。Daily で実行すると PublishRole の作成に失敗する（開かない側に倒れる）。また予算のスタック（:54）だけは変更セットで止まらず、そのまま実行される。
