#!/usr/bin/env bash
# 1 サイトのスタックを作る／更新する（未実行のドラフト。AWS を呼ぶので、実行は plan §7 の手順に従う）。
# 使い方: AWS_PROFILE=afro-sites ./deploy-site.sh sites/<siteId>.env
# sites/<siteId>.env の例（秘密は書かない）: SITE_ID=cmstest CUSTOMER_ID=afro-internal CMS_PID=... SA_UNIQUE_ID=... SHARD=s1 [DOMAIN= CERT_ARN= ALLOW_REDIRECT_HOSTS=]
set -euo pipefail
. "$1"
: "${SITE_ID:?}" "${CUSTOMER_ID:?}" "${CMS_PID:?}" "${SA_UNIQUE_ID:?}"
SHARD="${SHARD:-s1}"
here="$(cd "$(dirname "$0")" && pwd)"
aws sts get-caller-identity --query Account --output text   # 期待のアカウントか目で確認してから先へ
aws cloudformation deploy --region ap-northeast-1 \
  --stack-name "afro-cms-site-${SITE_ID}" --template-file "$here/cms-site.yaml" \
  --capabilities CAPABILITY_NAMED_IAM --no-execute-changeset \
  --tags app=afro-cms site="$SITE_ID" customer="$CUSTOMER_ID" \
  --parameter-overrides SiteId="$SITE_ID" CustomerId="$CUSTOMER_ID" ShardId="$SHARD" \
    CmsProjectId="$CMS_PID" PublisherSaUniqueId="$SA_UNIQUE_ID" \
    DomainName="${DOMAIN:-}" AcmCertificateArn="${CERT_ARN:-}"
echo "変更セットを確認してから: aws cloudformation deploy ... （--no-execute-changeset を外す）または execute-change-set"
