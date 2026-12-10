#!/usr/bin/env bash
# プラン（free/pro）サイトの月間使用量 vs 許容量（plan §12.1 F1）。80% 以上で SNS へ通知。**読み取り＋SNS 発行のみ**。未実行のドラフト（B-2）。
# 使い方: AWS_PROFILE=afro ./plan-usage-check.sh sites/<siteId>.env <DistributionId> [SNS_TOPIC_ARN]   （月次または日次で人が／スケジュールで実行）
# なぜ CloudWatch アラームでなくスクリプトか: アラームは「暦月の累計」を直接見られない（期間×回数は最大 7 日まで）。AWS 自身も 50/80/100% でメールするが宛先が未確認（[UNKNOWN]）→ 二重化。
set -euo pipefail
. "$1"; dist="$2"; topic="${3:-}"
case "${PRICING_MODE:-}" in free) req_cap=1000000; gb_cap=100;; pro) req_cap=10000000; gb_cap=51200;; *) echo "free/pro のサイトだけ" >&2; exit 1;; esac
start="$(date -u +%Y-%m-01T00:00:00Z)"; end="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
q() { aws cloudwatch get-metric-statistics --region us-east-1 --namespace AWS/CloudFront --metric-name "$1" \
  --dimensions Name=DistributionId,Value="$dist" Name=Region,Value=Global --start-time "$start" --end-time "$end" \
  --period 2678400 --statistics Sum --query 'Datapoints[].Sum | sum(@)' --output text; }
req="$(q Requests)"; bytes="$(q BytesDownloaded)"
req_pct="$(awk -v a="$req" -v c="$req_cap" 'BEGIN{printf "%.0f", a*100/c}')"
gb_pct="$(awk -v a="$bytes" -v c="$gb_cap" 'BEGIN{printf "%.0f", a/1073741824*100/c}')"
msg="site=${SITE_ID} mode=${PRICING_MODE} requests=${req_pct}% bytes=${gb_pct}% of monthly allowance (MTD)"
echo "$msg"
if [ "$req_pct" -ge 80 ] || [ "$gb_pct" -ge 80 ]; then
  echo "80% 以上: 2 か月連続なら上位プランへ（plan §12.6）"
  [ -z "$topic" ] || aws sns publish --region us-east-1 --topic-arn "$topic" --subject "AFRO CMS plan usage >=80%: ${SITE_ID}" --message "$msg"
fi
