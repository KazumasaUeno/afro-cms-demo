#!/usr/bin/env bash
# 301 の登録は**このスクリプトだけ**で行う（M-9。KVS は全サイト共有のため、直接書かせない。PowerUser の手書きは運用で禁止）。未実行のドラフト。
# 使い方: AWS_PROFILE=afro ./kvs-put.sh sites/<siteId>.env <KVS ARN|auto> <path> <to-url>
#   auto: payg は共有 KVS（afro-cms-platform-<SHARD> の出力 RedirectStoreArn）、pro はサイト専用 KVS（サイトスタックの出力）。free は KVS が無いので不可。
#   path は / で始まる。キー = DOMAIN + path（小文字）。値は https:// で始まり、DOMAIN 自身か ALLOW_REDIRECT_HOSTS（空白区切り）のホストだけ。
set -euo pipefail
. "$1"; kvs="$2"; path="$3"; to="$4"
if [ "$kvs" = auto ]; then
  case "${PRICING_MODE:-payg}" in
    payg) st="afro-cms-platform-${SHARD:-s1}";;
    pro)  st="afro-cms-site-${SITE_ID:?}";;
    *) echo "free プランは KVS が無い（301 不可）。301 が要るサイトは pro か payg" >&2; exit 1;;
  esac
  kvs="$(aws cloudformation describe-stacks --region ap-northeast-1 --stack-name "$st" --query "Stacks[0].Outputs[?OutputKey=='RedirectStoreArn'].OutputValue" --output text)"
  [ -n "$kvs" ] && [ "$kvs" != None ] || { echo "KVS ARN が取れない（$st）" >&2; exit 1; }
fi
: "${DOMAIN:?DOMAIN が sites/*.env に必要}"
case "$path" in /*) ;; *) echo "path は / で始める" >&2; exit 1;; esac
case "$path$to" in *$'\r'*|*$'\n'*) echo "CR/LF 禁止" >&2; exit 1;; esac
case "$to" in https://*) ;; *) echo "値は https:// のみ" >&2; exit 1;; esac
[ "${#to}" -le 1000 ] || { echo "値は 1KB 未満" >&2; exit 1; }
host="${to#https://}"; host="${host%%/*}"; host="${host%%:*}"; host="$(echo "$host" | tr 'A-Z' 'a-z')"
dom="$(echo "$DOMAIN" | tr 'A-Z' 'a-z')"
ok=0; [ "$host" = "$dom" ] && ok=1
for h in ${ALLOW_REDIRECT_HOSTS:-}; do [ "$host" = "$(echo "$h" | tr 'A-Z' 'a-z')" ] && ok=1; done
[ "$ok" = 1 ] || { echo "転送先ホスト $host は DOMAIN でも許可リストでもない" >&2; exit 1; }
key="${dom}$(echo "$path" | tr 'A-Z' 'a-z')"
etag="$(aws cloudfront-keyvaluestore describe-key-value-store --kvs-arn "$kvs" --query ETag --output text)"
aws cloudfront-keyvaluestore put-key --kvs-arn "$kvs" --key "$key" --value "$to" --if-match "$etag"
echo "登録: $key -> $to  （この差分を TASK の記録へ）"
