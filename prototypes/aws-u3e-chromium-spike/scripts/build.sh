#!/usr/bin/env bash
# Builds arm64 artifacts. Needs: dl/chromium-v158.0.1-layer.arm64.zip (from GitHub release Sparticuz/chromium v158.0.1)
set -euo pipefail
cd "$(dirname "$0")/.."
LAYER_ZIP="${LAYER_ZIP:?path to chromium-v158.0.1-layer.arm64.zip}"
rm -rf build && mkdir -p build/fn build/img
# (a) zip: handler + puppeteer-core + sharp(linux-arm64). Chromium comes from the layer.
cp src/handler.mjs build/fn/ && echo '{"type":"module","dependencies":{"puppeteer-core":"26.1.0","sharp":"0.35.6"}}' > build/fn/package.json
(cd build/fn && npm i --omit=dev --os=linux --cpu=arm64 --libc=glibc --no-audit --no-fund >/dev/null)
python scripts/zipdir.py build/fn build/fn.zip
# (b) container: same function dir + chromium bins from the layer zip, Lambda Node 22 arm64 base image
cp -r build/fn/. build/img/
mkdir -p build/layer && (cd build/layer && unzip -q "$LAYER_ZIP")
mkdir -p build/img/node_modules && cp -r build/layer/nodejs/node_modules/. build/img/node_modules/
cp scripts/Dockerfile build/img/Dockerfile
ls -la build/fn.zip; du -sh build/img
