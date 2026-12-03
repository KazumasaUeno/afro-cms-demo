#!/usr/bin/env bash
# Screenshot every out/*/*.html with local Chrome headless (no download). Usage: bash shoot.sh [height]
CH="/c/Program Files/Google/Chrome/Application/chrome.exe"
H=${1:-3000}
UD=$(mktemp -d)
for f in ${GLOB:-out/*/*.html}; do
  png="${f%.html}.png"
  win=$(cygpath -w "$(pwd)/$f"); pw=$(cygpath -w "$(pwd)/$png")
  s=$(date +%s%N)
  "$CH" --headless=new --disable-gpu --hide-scrollbars --no-first-run --user-data-dir="$(cygpath -w $UD)" --window-size=1280,$H --virtual-time-budget=15000 --screenshot="$pw" "file:///${win//\//}" >/dev/null 2>&1
  echo "$png $(( ($(date +%s%N)-s)/1000000 ))ms $(stat -c %s "$png" 2>/dev/null)"
done
rm -rf "$UD"
