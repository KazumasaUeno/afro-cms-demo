#!/usr/bin/env bash
# usage: bench.sh <function-name> ; writes out/<fn>.jsonl  (one line per invoke: REPORT numbers + handler JSON)
export AWS_PROFILE=afro-cms-stg AWS_REGION=ap-northeast-1 AWS_PAGER=""
FN=$1; OUT=out/$FN.jsonl; : > $OUT; T=$(mktemp -d)
inv() { # phase action
  echo "{\"action\":\"$2\"}" > $T/e.json
  LOG=$(aws lambda invoke --function-name $FN --payload fileb://$(cygpath -m $T/e.json) --cli-binary-format raw-in-base64-out --log-type Tail --query LogResult --output text $T/r.json 2>/dev/null | base64 -d 2>/dev/null | grep REPORT)
  python - "$1" "$2" "$LOG" "$T/r.json" >> $OUT <<'PY'
import sys,json,re
ph,ac,log,rf=sys.argv[1:5]
g=lambda k:(lambda m: float(m.group(1)) if m else None)(re.search(k+r': ([\d.]+)',log))
try: r=json.load(open(rf))
except Exception as e: r={'err':str(e)}
print(json.dumps({'phase':ph,'action':ac,'dur':g('Duration'),'billed':g('Billed Duration'),'init':g('Init Duration'),'mem':g('Max Memory Used'),'resp':r}))
PY
}
bump() { aws lambda update-function-configuration --function-name $FN --environment "Variables={BUMP=$RANDOM$RANDOM}" >/dev/null; aws lambda wait function-updated-v2 --function-name $FN; }
for i in 1 2 3 4 5; do bump; inv cold render render; inv warm render render; inv warm render render; inv warm sharp sharp; done
for i in 1 2 3 4 5; do bump; inv cold sharp sharp; inv warm sharp sharp; done
