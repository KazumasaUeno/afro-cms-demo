#!/usr/bin/env bash
# 1 サイトのスタックを作る／更新する（未実行のドラフト・B-2 未検証。AWS を呼ぶので、実行は plan §7 の手順に従う）。
# 使い方: AWS_PROFILE=afro-sites ./deploy-site.sh sites/<siteId>.env [deploy|approve]
#   deploy（既定）: 変更セットを作って止まる（実行は人が確認してから）
#   approve       : Pro の有料プランを承認＝**ここから課金が始まる**。**BreakGlass のプロファイルで実行**（AWS_PROFILE=afro-breakglass。Daily は承認を拒否される＝M-10）。確認の入力を求める（plan §12.8）
# 全てのスタック操作は CloudFormation サービスロール afro-cfn-sites 経由（L-11）。更新は変更セットで止まる（自動実行しない）。
# sites/<siteId>.env の例（秘密は書かない）: SITE_ID=cmstest CUSTOMER_ID=afro-internal CMS_PID=... SA_UNIQUE_ID=... SHARD=s1
#   PRICING_MODE=payg|free|pro（既定 payg） [DOMAIN= CERT_ARN= ALLOW_REDIRECT_HOSTS= PLAN_USAGE_LEVEL= ALERT_EMAIL=]
set -euo pipefail
. "$1"; action="${2:-deploy}"
: "${SITE_ID:?}" "${CUSTOMER_ID:?}" "${CMS_PID:?}" "${SA_UNIQUE_ID:?}"
SHARD="${SHARD:-s1}"; MODE="${PRICING_MODE:-payg}"
case "$MODE" in payg|free|pro) ;; *) echo "PRICING_MODE は payg|free|pro" >&2; exit 1;; esac
here="$(cd "$(dirname "$0")" && pwd)"
stack="afro-cms-site-${SITE_ID}"
acct="$(aws sts get-caller-identity --query Account --output text)"; echo "$acct"   # 期待のアカウントか目で確認してから先へ
role="arn:aws:iam::${acct}:role/afro-cfn-sites"   # L-11: スタック操作はサービスロール経由（Daily の直接権限で作らない）

if [ "$action" = approve ]; then
  case "${AWS_PROFILE:-}" in *breakglass*|*BreakGlass*) ;; *) echo "approve は BreakGlass のプロファイルで（M-10）。AWS_PROFILE=$AWS_PROFILE" >&2; exit 1;; esac
  [ "$MODE" = pro ] || { echo "承認が要るのは pro だけ（free は即有効・payg は契約なし）" >&2; exit 1; }
  sub="$(aws cloudformation describe-stack-resource --region ap-northeast-1 --stack-name "$stack" \
        --logical-resource-id PlanSubscription --query StackResourceDetail.PhysicalResourceId --output text)"
  echo "サブスクリプション: $sub（PENDING_APPROVAL のはず。承認すると Pro 月額 \$15 の課金が始まる）"
  read -r -p "承認する場合だけ yes と入力: " ans; [ "$ans" = yes ] || { echo "中止"; exit 1; }
  # [UNKNOWN] CLI のサービス名・サブコマンド名は公式 CLI リファレンスで B-2 に確認（API 名は ApprovePaidSubscription）
  aws pricingplanmanager approve-paid-subscription --subscription-id "$sub"
  exit 0
fi

# --- Web ACL（us-east-1・CLOUDFRONT スコープ。リージョンをまたぐので ARN をパラメータで渡す） ---
if [ "$MODE" = payg ]; then
  acl="$(aws cloudformation describe-stacks --region us-east-1 --stack-name afro-cms-waf-shared \
        --query "Stacks[0].Outputs[?OutputKey=='WebAclArn'].OutputValue" --output text)" \
    || { echo "先に cms-waf-shared.yaml を us-east-1 にデプロイ（stack 名 afro-cms-waf-shared）" >&2; exit 1; }
else
  if ! acl="$(aws cloudformation describe-stacks --region us-east-1 --stack-name "afro-cms-waf-${SITE_ID}" \
        --query "Stacks[0].Outputs[?OutputKey=='WebAclArn'].OutputValue" --output text 2>/dev/null)" || [ -z "$acl" ] || [ "$acl" = None ]; then
    aws cloudformation deploy --region us-east-1 --stack-name "afro-cms-waf-${SITE_ID}" \
      --template-file "$here/cms-waf-site.yaml" --no-execute-changeset --role-arn "$role" \
      --tags app=afro-cms site="$SITE_ID" customer="$CUSTOMER_ID" \
      --parameter-overrides SiteId="$SITE_ID" CustomerId="$CUSTOMER_ID"
    echo "専用 Web ACL の変更セットを作った。確認して実行（execute-change-set・us-east-1）してから、このスクリプトをもう一度。"; exit 0
  fi
fi

aws cloudformation deploy --region ap-northeast-1 \
  --stack-name "$stack" --template-file "$here/cms-site.yaml" \
  --capabilities CAPABILITY_NAMED_IAM --no-execute-changeset --role-arn "$role" \
  --tags app=afro-cms site="$SITE_ID" customer="$CUSTOMER_ID" \
  --parameter-overrides SiteId="$SITE_ID" CustomerId="$CUSTOMER_ID" ShardId="$SHARD" \
    CmsProjectId="$CMS_PID" PublisherSaUniqueId="$SA_UNIQUE_ID" \
    PricingMode="$MODE" WebAclArn="$acl" PlanUsageLevel="${PLAN_USAGE_LEVEL:-}" \
    DomainName="${DOMAIN:-}" AcmCertificateArn="${CERT_ARN:-}"

if [ "$MODE" = payg ] && [ -n "${ALERT_EMAIL:-}" ]; then   # 従量サイトだけサイト別の月次予算（$15＝Pro 切替の目安）
  aws cloudformation deploy --region us-east-1 --stack-name "afro-cms-budget-${SITE_ID}" \
    --template-file "$here/cms-site-budget.yaml" --no-execute-changeset --role-arn "$role" \
    --parameter-overrides SiteId="$SITE_ID" AlertEmail="$ALERT_EMAIL"
fi
echo "変更セットを確認してから execute-change-set（site: ap-northeast-1／budget・waf: us-east-1）。自動実行しない（L-11）。"
[ "$MODE" = pro ] && echo "pro: 実行後に './deploy-site.sh $1 approve' で有料プランを承認するまで課金は始まらず従量課金のまま（F6）。"
[ "$MODE" = free ] && echo "free: 実行すると即有効。アカウントの Free は 3 つまで・Free Tier 対象アカウントは不可（F5）。"
exit 0
