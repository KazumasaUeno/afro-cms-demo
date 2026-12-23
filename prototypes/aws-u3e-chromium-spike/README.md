# aws-u3e-chromium-spike (throwaway, STG only, 2026-12-24)
Question: how to run Chromium + sharp on Lambda for U3e. No AI calls, no keys, nothing in backend/ or infra/.
Hypothesis/pass: warm render (1440w full-page PNG + A4 PDF) < 5 s, cold < 15 s, <= 2 GB, all 6 SSRF/file probes blocked, cost/1k renders < $1. All met by both options.
Stack: @sparticuz/chromium 158.0.1 (MIT; Chromium 158; engines node ^22.17), puppeteer-core 26.1.0 (Apache-2.0), sharp 0.35.6 (Apache-2.0; libvips LGPL-3 prebuilt). Same pins as Firebase functions/package.json. Lambda nodejs22.x arm64, 2048 MB.
(a) zip 18 MB (handler+puppeteer-core+sharp linux-arm64) + layer = GitHub release chromium-v158.0.1-layer.arm64.zip (70 MB; npm package itself ships x64 only).
(b) container: public.ecr.aws/lambda/nodejs:22 arm64 + same node_modules + arm64 chromium bins; ECR compressed 223 MB.
Files: src/handler.mjs, scripts/{build.sh,Dockerfile,bench.sh,summarize.py,zipdir.py}, out/*.jsonl (raw), out/probe-*.json.
Rebuild: download the layer zip, `LAYER_ZIP=... bash scripts/build.sh`. Needs docker --config with manual ECR auth on this PC (credsStore "desktop" breaks login).
Resources created and deleted after measuring: Lambda u3e-spike-zip / u3e-spike-img, layer u3e-spike-chromium:1, ECR repo u3e-spike (+image), S3 bucket u3e-spike-226609361066, IAM role u3e-spike-role, 2 log groups. (Tags Disposable=true, ExpireAfter=2027-01-07.)
Caveats: n=5 cold / 10 warm per option (p95 of 5 = max). Sample HTML loads Noto Sans JP from Google Fonts (egress) - warm "load" ~1.0 s is mostly that network wait. JS disabled for render (as prod render.ts). Single region/time of day.
