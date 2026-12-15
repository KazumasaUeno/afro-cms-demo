# PRESENT_LIVE_PLAN — live 営業プレゼン（URL → ヒアリング → Stitch 3 案 → Before/After → PDF）

> Status: DRAFT plan rev R1 (lead-architect 2026-12-01). NOT implemented. Plan Review R1 folded (§13). R2 = last round.
> Language: AI-facing = Compact English. User-facing copy (UI text, questions, errors) = Japanese.
> Task file: `AIDevelopmentTeam/docs/knowledge/handoff/task-afro-cms-live-presentation-stitch-12-08.md`. Branch `feat/live-present` (0.57.0 base).

## 0. Decisions already made (do not re-ask)

| # | Decision | By / date |
|---|---|---|
| D-1 | Design AI = Google Stitch (3 proposals). Claude = requirements brief + design check behind it | user 2026-12-01 (meeting) |
| D-2 | Sending prospect site URL-derived content, images, hearing answers to Google (Stitch) and Anthropic = APPROVED | user 2026-12-01 |
| D-3 | Cost cap 1,000 JPY / run, 10,000 JPY / month. Server-side. Stop BEFORE calling AI when exceeded | user 2026-12-01 |
| D-4 | Build in live admin screen (`/present`, admin only). Quality mgmt deferred | user 2026-12-01 |
| D-5 | Viewable by Tue 2026-12-08. After PDF, no history (delete data) | user 2026-12-01 |
| D-6 | Visual = approved demo look (reuse `PresentPage.tsx` SlideFrame / BeforeAfter / Design patterns). No new visual language | user 2026-11-26 (memory afro-cms-demo-is-approved-design) |
| D-7 | Size = XL (external send, cost, third-party site fetch, new Secret, new worker) | lead-architect |

## 1. Evidence (file:line in this worktree unless noted)

| Area | Fact | Ref |
|---|---|---|
| Live route | `/present` = admin-only `RoleRoute` → `PresentPage` (lazy) | `src/live/LiveApp.tsx:28,81`; rail button `src/live/LiveShell.tsx:244` |
| Present UI parts | `SlideFrame` L28, `DesignSlide` L186, `BeforeAfterSlide` L215, `ImproveSlide` L269, `ClosingSlide` L311; seed state L336 | `src/features/present/PresentPage.tsx` |
| Demo-hash guard | `DesignSlide` / `PetitResult.Design` are hash-pinned | `tests/unit/designDemoSame.test.mjs:115-116,169-173` → do not edit those functions |
| AI pattern | callable (no Secret, SA `afro-cms-functions@`) + Cloud Tasks worker (SA `afro-cms-ai-worker@`, `secrets:[ANTHROPIC_API_KEY]`, 540s/512MiB, maxAttempts 1, execToken fencing) | `functions/src/ai/index.ts:157-196`; `functions/src/ai/designTask.ts:1-17,62-140` |
| Flags | `off/internal/on`, fail-closed `parseMode`; read inside function only | `functions/src/ai/flags.ts:14-31,59-94` |
| Quota (count based) | `aiUsage/{yyyymm}` written with `merge:false` (4 fields) → DO NOT add fields there | `functions/src/ai/quota.ts:9,40-56`; `designTask.ts` writeUsage |
| Cost calc | `costMicroUsd(model, tokens)` from `pricing.json` (Sonnet 5.5 $2 in / $10 out per 1M, verifiedAt 2026-11-20) | `functions/src/ai/generateDesignCopy.ts:15,49-52`; `functions/src/ai/pricing.json` |
| Default model | `claude-sonnet-5-5`, effort low | `functions/src/ai/generateDraft.ts:30` |
| Site fetch (SSRF-hardened) | node http/https, guarded DNS lookup per connect, public-IP only, redirects ≤3 re-checked, no https→http, 5s connect / 10s total, 2MB cap, `agent:false` | `functions/src/ai/site/fetch.ts:1-164`; `site/ipGuard.ts:9-67`; `site/url.ts:3-6`; `ai/limits.ts:30-40` |
| Extract + redact | title/meta/h1-h3/nav/body ≤12,000 chars; strips script/style/hidden; `redactText` (URL/email/postal/phone) | `functions/src/ai/site/extract.ts:1-8`; `functions/src/ai/shared/redact.ts:1-15` |
| Authz | `resolveCaller(db, auth)` | `functions/src/ai/authz.ts:25` |
| Shared code | `src/shared/ai/*.ts` auto-copied to `functions/src/ai/shared/` by `npm run ai:gen` | `scripts/gen-ai-shared.mjs:5,15-18` |
| Purge job | daily 03:30 JST, targets `aiDrafts/{sitemap,design}` only | `functions/src/ai/purge.ts:1-30`; `ai/limits.ts:144-155` |
| Deploy guards | `AI_*_MODE=on` requires `AI-SCOPE: <x>` line in `docs/legal/AI_REQUIREMENTS_LEGAL_CLEARANCE.md`; retention + purge wiring checks | `scripts/deploy-firebase.mjs:12-15,167-214,397-413` |
| Secrets runbook | `ANTHROPIC_API_KEY` in Secret Manager, accessor = `afro-cms-ai-worker@` only | `docs/operations/RUNBOOK_FIREBASE.md:123-153,205-211` |
| Rules | `aiUsage/{ym}` admin read, write false (pattern to copy) | `firestore.rules:1004-1007` |
| PDF | `jspdf 4.2.1` + `html2canvas-pro 2.6.3` already deps; lazy import | `package.json`; `src/features/requirements/requirementsPdf.ts:1-2,78-80`; `requirementsDoc.ts:125` |
| Hosting CSP | only `frame-ancestors 'none'` | `firebase.json:23` |
| Cloud Storage | not used by live | `firebase.json` (no `storage` key) |
| Stitch (proto, branch `proto/ai-design-eval-1130`) | SDK `@google/stitch-sdk@0.3.5` isolated in prototypes; key `STITCH_API_KEY`; 1 prompt → 1 screen; modelId/DESKTOP probes failed → defaults; HTML download: plain GET 401, `X-Goog-Api-Key` → `{dataString}` JSON; "Incomplete API response" recovered by polling `screens()`; gstatic placeholder images; Tailwind CDN script | `run-stitch-eval.mjs:6-8,20-21,130-200,219-222` (git show) |
| Stitch transport | MCP Streamable HTTP `https://stitch.googleapis.com/mcp`; tools `create_project, generate_screen_from_text, generate_variants, edit_screens, get_screen, list_screens, get_project, list_projects, *design_system*` — **no delete tool** | SDK `dist/src/constants.js:14`, `dist/src/client.js:56-131`, `dist/generated/src/tool-definitions.js` (other worktree, read-only) |
| Stitch dep weight | SDK pulls `@modelcontextprotocol/sdk` (express, hono, cors, jose, ajv…), `cheerio`, `zod` | proto `stitch/package-lock.json` |
| Stitch latency | 2026-11-30T17:28 sequential n=6: 48/71/68/48/65/71 s/screen, 6/6 ok. Earlier: 2× UNKNOWN_ERROR, 2× download fail | proto `out/page-stitch-*/rows.json` (read-only) |
| Stitch cost / ToS | prototype `costMicroUsd: 0`; price, quota, training use, retention [UNKNOWN] | `run-stitch-eval.mjs:161` |

## 2. Acceptance Criteria

Normal flow
- AC1 Admin opens `/present` → intro slides (existing Title/Flow look) → "ライブ提案を始める". Enters target page URL (http/https). Site fetch has overall deadline 15 s (page + CSS in parallel); "現在のページ" (sanitized Before) + title/headings shown within 20 s of submit (incl. write + snapshot).
- AC2 Hearing = fixed 5 requirement Qs + 5 design Qs (§6), chips + optional free text (≤300 chars). ~~Claude analysis ("今のページの気づき" 3–5 bullets) appears when ready (non-blocking).~~ **Superseded 2026-12-08 (user decision): analyze removed** — no Claude call (PRM-PRES-ANL-001 deleted), no reservation/cost; start writes `insights: []`, `insightsStatus: 'ok'`, `analyzeLeaseUntil: null` (contract fields kept for old docs/clients). Leftover analyze tasks / retry(analyze) / stale pending close to ok without AI. Insights were display-only (brief/Stitch never read them).
- AC3 Submit hearing → Claude brief → 3 variant tasks in parallel (each: Stitch screen + download + Claude check) → 3 cards (screenshot image; "大きく見る" enlarges the image — images only per §15, no live HTML). Per-stage progress (要件整理 / 案1 / 案2 / 案3 / AIチェック). Target p90 ≤ 4 min end-to-end [TARGET].
- AC4 Claude check per variant (要件の反映 ○/△, 気になる点, 入力に無い数字・連絡先). Check failure does not hide the design.
- AC5 Before/After: choose 1 of 3 → side-by-side (demo BeforeAfter look).
- AC6 "PDFをダウンロード" → one PDF (A4 landscape): 表紙 / ヒアリング要約 / 今のページの気づき / 3案 / Before-After / AIチェック / 次の一歩（4か月ごとの自動改善提案）. Japanese rasterized via html2canvas.
- AC7 After PDF success, "提案データを削除して終了しますか" (default delete) → server delete (§4). Closing slide = "4か月ごとに自動で改善提案、育てるサイト".
- AC8 Retention (amended 2026-12-15, user decision: no expiry — `PRESENT_RUN_TTL_HOURS=none` writes no `expireAt`; runs are kept until the admin deletes them; the list shows all runs, paged 20): when a number is set, undeleted runs removed ≤ TTL (`PRESENT_RUN_TTL_HOURS` 1–72, recommended 48) by Firestore TTL policy (required precondition for mode on, §4) + sweep at `startPresentRun`. Logs: ids, stage, fixed codes, HTTP status, durations, JPY only.
- AC9 "最近のライブ提案" (own runs, newest 5, not expired) lets admin reopen a pre-generated run on any device.

Cost
- AC10 Before every AI call server reserves worst-case JPY (and 1 Stitch unit per Stitch call/poll) in a transaction; over run cap → `cap-run`; over month JPY → `cap-month`; over month Stitch units → `cap-stitch-month`; AI NOT called. Settle to actual in the reservation's own month. Claude timeout/failure after send and Stitch failure after send = charged worst.
- AC11 Generating screen shows "今回 ¥x / ¥1,000・今月 ¥y / ¥10,000".
- AC12 `startPresentRun` rate limit 20 / hour / admin → `rate-limited`.

Exceptions
- AC13 URL unreachable / invalid / private IP / non-HTML / >2MB / timeout / too many redirects → Japanese message by code, stays on URL step, no AI, no cost. Option "URLなしで進める" (Before = outline card).
- AC14 Brief fail → `failed:brief` + "もう一度" (new gen, within caps). Each variant independent: ≥1 ok → show + "残りを作り直す" (re-enqueue only failed variants); 0 ok → `failed:stitch`. Per-variant Stitch budget incl. polling and one regeneration ≤480 s; variant lease 600 s; worker 720 s / dispatch 780 s (0.63.1 2026-12-08: prod ai-timeout step poll at 300 s; was 300 s / 420 s / 540 s; live run 2026-12-02 was 180 s / 300 s).
- AC15 Cap exceeded → "今回（または今月）のAI利用上限に達しました" + amounts; generate disabled; results + PDF still work.
- AC16 Non-admin: route hidden + `RoleRoute`; callables `permission-denied` unless role=admin & active; Rules deny `presentRuns/**` except owner admin; `presentUsage` admin read.
- AC17 Offline: banner "通信が切れました。再接続すると続きから表示します"; server continues; onSnapshot resumes; callable buttons disabled offline.
- AC18 PDF failure → message + "もう一度"; no delete until PDF success or explicit "保存せず削除".
- AC19 Mode off → existing static slides only (0.57.0); callables `feature-disabled`. Mode `mock` → full flow with fictional canned outputs, zero external AI, zero cost.
- AC20 Stuck stage (lease expired) → shown as failed with "もう一度"; its reservations converted to spent.

## 3. Data flow and what is sent where

```
Browser --startPresentRun{requestId,url}--> fn (SA functions@, no Secret, 60s)
   rate-limit + sweep expired (≤20) ; guarded GET page + ≤5 same-host CSS (parallel, 15s overall)
   write presentRuns/{runId}{state:hearing,gen:0}, presentParts/before (analyze no longer enqueued — 2026-12-08)
   (rate limit counts the start attempt before the page fetch; month/day/hour keys all from the accept time t0. state `fetched` is legacy-only: submit still accepts it)
worker presentRunTask (SA ai-worker@, Secrets ANTHROPIC_API_KEY+STITCH_API_KEY, maxInstances 4, concurrency 1)
   kind analyze : REMOVED 2026-12-08 — leftover task closes pending → ok/[] without AI or reservation (warn present.task.skip analyze-removed)
Browser --submitPresentHearing{runId,answers}--> fn: tx hearing→generating once, gen++ ; enqueue present:{runId}:brief:{gen}
   kind brief   : reserve→Claude brief→settle ; enqueue present:{runId}:v{i}:{attempt} for i=0..2
   kind variant : (own execToken+lease in presentVariants/{i}) reserve→Stitch generate(+poll)→get_screen→download html+screenshot→settle
                  →reserve→Claude check→settle→write
Browser onSnapshot run + presentVariants + presentBlobs → render → PDF (client only) → deletePresentRun
```

| Destination | Data sent | Not sent |
|---|---|---|
| Prospect site | GET of URL + ≤5 same-host stylesheets (host rechecked after redirect, no `@import` follow), UA `AfroCMS-SiteCheck/1.0`, no cookies | nothing else |
| Anthropic | outline (title, h1–h3, nav, body ≤12,000 chars) after `redactText`; answers after `redactText`; check: brief + visible text of one variant (≤4,000 chars) | URL/host, images, raw HTML, admin identity |
| Google Stitch (`stitch.googleapis.com` only, key header) | per variant: validated brief fields + outline subset (≤6,000 chars, redacted) + brand color | URL/host, images, verbatim free text, admin identity |
| Browser only | optional uploaded current-page screenshot (PDF Before) — never sent to server | — |

[DECISION lead-architect] Images and URL are NOT sent to AI in v1.

## 4. Storage and deletion

| Path (collection group) | Content | Cap |
|---|---|---|
| `presentRuns/{runId}` | by, requestId, createdAt, expireAt, state (`fetched|hearing|generating|ready|failed|deleting`), stage, gen, errorCode, targetHost (display), outline, insights, brief, spentJpy, reservedJpy, execToken, leaseUntil | <900 KB |
| `presentRuns/{runId}/presentParts/before` | sanitized before HTML (+CSP meta), chunked ≤900 KB, total ≤1.5 MB else outline card | 1.5 MB |
| `presentRuns/{runId}/presentVariants/{i}` | status, attempt, execToken, leaseUntil, html (≤300 KB else screenshot only), check, screenshot meta | 300 KB |
| `presentRuns/{runId}/presentBlobs/{i}-{n}` | screenshot **Bytes** chunks ≤900 KB, ≤4 MB/img, magic-byte PNG/JPEG/WebP verified | 4 MB/img |
| `presentRuns/{runId}/presentReservations/{callKey}` | monthKey, worstJpy, stitchUnits, state (`open|settled|charged`), actualJpy | tiny |
| `presentUsage/{yyyymm}` | spentJpy, reservedJpy, stitchUnits, runs, byDay, startsByUidHour (numbers only) | tiny, kept |

- Every `presentRuns/**` doc has `by` and `expireAt`.
- Delete (`deletePresentRun`, owner only): tx1 set `state=deleting` + convert all `open` reservations → spent at worst in their stored monthKey (month `reservedJpy` back to 0 for those) ; then `recursiveDelete`. Worker write txs require run exists && state≠deleting && execToken match (else drop). Worker settle with missing/charged reservation = no-op (already charged worst; never refund after delete). [DECISION] conservative.
- Stuck: each stage/variant has `leaseUntil`; `retryPresentStage` / `startPresentRun` sweep mark expired as failed and convert their open reservations → spent.
- TTL: Firestore TTL policy on `expireAt` for groups `presentRuns, presentParts, presentVariants, presentBlobs, presentReservations` (5). Precondition for mode `on`: deploy guard runs `gcloud firestore fields ttls list --project <id>` and requires all 5 ACTIVE; gcloud missing/err → fail closed. Sweep runs only at `startPresentRun` (≤20 expired runs, convert open reservations first).
- No new Scheduler job; existing purge job untouched; no Cloud Storage.
- Stitch side: projects remain (no delete tool). Project title = random id. → NC-3.

## 5. Cost enforcement design

- `functions/src/present/cost.ts`; separate from `aiUsage` (`quota.ts:9`).
- Params (functions/.env.<projectId>, fail-closed, no code defaults): `PRESENT_JPY_PER_USD` (proposed 160), `PRESENT_STITCH_JPY_PER_SCREEN` (proposed 50; guess), `PRESENT_RUN_TTL_HOURS` (48). Constants in `src/shared/ai/presentContract.ts`: `RUN_CAP_JPY=1000`, `MONTH_CAP_JPY=10000`, `STITCH_MONTH_UNIT_CAP=300` (1 unit = 1 generate or 1 poll/list call), `START_RATE_PER_HOUR=20`. Changes = user confirmation.
- Worst tokens = cap chars × 1 token/char + system (~2,000) + max_tokens; priced via existing `costMicroUsd` + `pricing.json` (import read-only).
  - analyze: in 12,000+2,000 → $0.028; out ≤2,000 → $0.020 ⇒ $0.048
  - brief: in 12,000+3,000+2,000 → $0.034; out ≤4,000 → $0.040 ⇒ $0.074
  - check ×3: in 4,000+4,000+2,000 → $0.020; out ≤1,500 → $0.015 ⇒ $0.035 each, $0.105
  - Claude worst ≈ $0.227 ≈ ¥37; Stitch per variant = create_project + generate + 1 regeneration (live run 2026-12-02) = 3 calls ⇒ 3 variants × 3 × ¥50 = ¥450 ⇒ **run worst ≈ ¥487 (still under ¥1,000; month ≈ 20 runs; Stitch 9 units/run vs 300/month)**. ¥50/call is the NC-1 guess (unconfirmed). Polls (`list_screens`) and `get_screen` happen only on recovery and each reserves a unit, so a worst-case recovery run can hit `cap-run` — by design (fail closed). (Was: Stitch 3 × ¥50 ⇒ ¥187.)
- reserve(tx): read run + usage(monthKey = JST month at reserve), check run/month JPY + Stitch units, create `presentReservations/{callKey}` {monthKey, worstJpy, stitchUnits, state:open}, increment reserved. settle(tx): uses stored monthKey; reserved→spent actual (Claude success) or worst (failure/timeout after send). Pre-send failure → release.
- callKey = task id + call name (idempotent: existing reservation reused, not double-reserved).
- Backstops: Anthropic Console spend limit; GCP budget alert; Stitch account quota (NC-1).

## 6. Hearing questions (draft copy; product-manager may reword, not restructure)

要件（5）: R1 このページで一番増やしたい行動（応募／問い合わせ／予約／資料請求／その他） R2 今のページの困りごと（探しにくい／スマホで見づらい／古く見える／行動が少ない／その他） R3 一番見てほしい人 R4 必ず残す・載せたい情報 R5 公開したい時期・優先したいこと
デザイン（5）: D1 与えたい印象（3つまで: 信頼／あたたかい／明るい／先進的／上品／親しみ） D2 今の色を残すか（残す／変えてよい＋色） D3 写真・イラスト（実写中心／イラスト中心／少なめ） D4 文字量（しっかり読ませる／ひと目で伝える） D5 重視する画面（スマホ／PC／両方）

## 7. Threat notes

| Threat | Mitigation |
|---|---|
| SSRF via URL | Reuse `fetchFollow` + `guardedLookup` + `isPublicAddress` + `parseSiteUrl` unchanged. CSS: same host as **final** URL, recheck host after each CSS redirect, ≤5 files, no `@import` follow, 15 s overall. No server fetch of prospect images |
| Prompt injection (page → Claude → Stitch → HTML) | `<untrusted_page>` block; no tools; JSON schema validation; Stitch prompt only from validated brief fields; check flags numbers/contacts not in input (`numbersIn`). HTML hardening below |
| Malicious HTML (Before / After) | Never in app DOM. Server strips every `<script>` except exact `src="https://cdn.tailwindcss.com…"` (Stitch only; Before: all scripts), on*, iframe/object/embed/base/meta-refresh, `javascript:`. Server injects CSP `<meta http-equiv="Content-Security-Policy">` as first child of `<head>`: **Stitch** `default-src 'none'; script-src https://cdn.tailwindcss.com 'unsafe-inline'; style-src 'unsafe-inline' https:; img-src https: data:; font-src https: data:; connect-src 'none'; form-action 'none'`; **Before** same without script-src (blocks `@import`/`url()` to LAN via connect-src none + no script). Iframes: Stitch `sandbox="allow-scripts"` (no same-origin/forms/popups), Before `sandbox=""`. PDF uses screenshots |
| Secret leakage | `STITCH_API_KEY` bound only to `presentRunTask`. `X-Goog-Api-Key` attached only when host === `stitch.googleapis.com`, https only, redirects manual, exact-host allowlist for downloads (list fixed after U0); other hosts never get the key. MCP/Claude `err.message` never logged/returned — fixed code + HTTP status only. Residual: ai-worker SA can read both keys → recorded in `SECURITY.md` |
| Cost abuse | admin-only, transactional caps, Stitch unit cap, rate limit 20/h, maxAttempts 1, execToken + leases |
| Retention/privacy | §4; Stitch ToS (training/retention) [UNKNOWN] → NC-3 |
| Authz | `resolveCaller` role=admin & active; `by==uid` on all callables; Rules at every level (`isAdmin() && resource.data.by == request.auth.uid`); `presentUsage` get/list `isAdmin()`; all writes false |
| Screenshot bytes | magic-byte check PNG/JPEG/WebP server + client before data URL |

## 8. Units (non-overlapping write scopes) and tests

| Unit | Owner | Write scope (only) | Deliverable | Tests |
|---|---|---|---|---|
| U0 Stitch spike (D1) | ai-engineer | `prototypes/present-stitch-spike/**`, `docs/design/PRESENT_STITCH_SPIKE.md` | raw MCP JSON-RPC via `fetch` (no SDK): create_project, generate, get_screen; HTML + screenshot bytes/size; **download host(s) and whether key needed** (H2 compatibility); 3-parallel latency; error shapes; Stitch ToS facts with verifiedAt | dry-run builder test; live log n≥3 parallel |
| U1 Contract + ports (D1) | backend-engineer | `src/shared/ai/presentContract.ts` (+ generated copy via `npm run ai:gen`), `functions/src/present/ports.ts` | questions, states, error codes + 日本語 messages, I/O types, caps/constants, `validateAnswers`; generator/fetcher/ledger interfaces | `tests/unit/presentContract.test.mjs` |
| U2 Site snapshot (D2) | backend-engineer | `functions/src/present/site.ts`, `sanitize.ts` | `snapshotSite(url)`; Before sanitize + CSP meta | `tests/functions/present-site.test.mjs`: ok, CSS ≤5 parallel, cross-host CSS skipped, CSS redirect to other host skipped, `@import` not followed, 15 s deadline, private IP, redirect→private, non-HTML, >2MB, sanitizer cases |
| U3 AI adapters (D2) | ai-engineer | `functions/src/present/claude.ts`, `stitch.ts`, `prompts.ts`, `stitchHtml.ts` | Claude analyze/brief/check + schema; Stitch client (300 s budget incl. poll + 1 regeneration, variant lease 420 s, `{dataString}` unwrap, exact-host key rule, size caps, magic bytes); Stitch HTML sanitize + CSP meta | `tests/functions/present-ai.test.mjs`: schema reject, injection stays in data block, timeout, 401/403, oversize, key only to stitch.googleapis.com (spy), no err.message in logs/returns, non-Tailwind script stripped, CSP meta first in head |
| U4 Cost ledger (D2) | backend-engineer (review data-backend-architect) | `functions/src/present/cost.ts` | reserve/settle/release/chargeOpen; params fail-closed | `tests/functions/present-cost.test.mjs`: run/month/Stitch-unit caps block before call, concurrent reserves near cap, settle lower, failure = worst, month boundary (reserve Nov settle Dec → Nov), idempotent callKey, params missing |
| U5 Orchestration + mock (skeleton D2, real D3) | backend-engineer | `functions/src/present/index.ts`, `request.ts`, `task.ts`, `delete.ts`, `flags.ts`, `mock.ts`, `functions/src/present/fixtures/**`; one export line `functions/src/index.ts`; append-only `firestore.rules`, `firestore.indexes.json` (by+createdAt desc on presentRuns), `scripts/deploy-firebase.mjs` (guard: params, Stitch unit cap, TTL 5 ACTIVE, `AI-SCOPE: present`), `SECURITY.md` (residual), runbook addendum in `docs/operations/RUNBOOK_FIREBASE.md` (append section) | callables `startPresentRun{requestId,url}` (same requestId ⇒ same run, 1 charge), `submitPresentHearing`, `retryPresentStage`, `deletePresentRun`, `listMyPresentRuns` via client query; worker (maxInstances 4, concurrency 1); task ids `present:{runId}:analyze:{gen}` / `:brief:{gen}` / `:v{i}:{attempt}`, gen/attempt bumped in state-checked tx, ALREADY_EXISTS = WARN with key; leases; `PRESENT_AI_MODE off|mock|on` | `tests/functions/present-flow.test.mjs` (mock e2e; double-click start ⇒ 1 run; duplicate delivery; non-admin / other admin denied; mode off; cap; partial variants + retry only failed; delete mid-flight ⇒ month reserved 0 and worker write dropped; lease expiry ⇒ failed + charged; sweep with advanced clock), `tests/rules/present.test.mjs` (owner read run + each child ok; other admin/dev/client/anon denied incl. child docs; writes denied; presentUsage admin read), deploy guard cases |
| U6 UI flow (D2–D3) | frontend-engineer | `src/features/present/live/**` **excluding** `src/features/present/live/pdf/**`; `src/live/LiveApp.tsx` route line; `export` keyword only on `SlideFrame` in `PresentPage.tsx` | steps Intro → Url → Hearing → Generating → Designs → BeforeAfter → Pdf → Closing; recent runs (Firestore query `by==uid orderBy createdAt desc limit 5`, expired filtered); port; offline banner; iframes with sandbox as §7 | `tests/unit/presentLive.test.mjs`: reducer, code→message, offline disables, mode-off fallback, iframe sandbox attrs; Chrome check: `fetch` inside Stitch iframe blocked by CSP; `designDemoSame` green |
| U7 PDF (D2–D3) | frontend-engineer #2 | `src/features/present/live/pdf/**` | offscreen layout → html2canvas-pro → jsPDF; images as data URLs after magic-byte check; uploaded screenshot or outline card for Before | `tests/unit/presentPdf.test.mjs`; manual Chrome output check |

Shared-file owners: U5 alone → `functions/src/index.ts`, `firestore.rules`, `firestore.indexes.json`, `scripts/deploy-firebase.mjs`, `SECURITY.md`, runbook append. U6 alone → `src/live/LiveApp.tsx`, `PresentPage.tsx` (export only). [DECISION lead-architect] TASK file write scope expanded accordingly.

Feasibility rule: mock mode (U1 + U2 + U4 + U5 mock + U6 + U7) must be deployable end of D3 without U0/U3. If U0 slips past D1 → 12-08 = pre-generated + mock; Stitch live path continues after.

Gates: `npm run typecheck`, `ai:check`, `test:unit`, `test:rules`, `test:functions`, `build:live`, `build:functions`. L1 Focused = emulator mock flow in Chrome; L2 Smoke = live mock then on after GO; L3 Full = DEFERRED_TO_RELEASE_GATE. Release GO also checks: TTL policy count = 5, Firestore index built, worker export + caller count, secret accessor = ai-worker@ only. XL reviews: stage-end parallel (code-reviewer, security-engineer, external model) → one fix batch; acceptance-auditor before 12-08.

### Day plan

| Day | Work |
|---|---|
| D1 12-02 | U0 spike, U1 contract+ports, Plan Review R2; user: NC-1 key + quota info |
| D2 12-03 | U2, U3 (Claude first; Stitch after U0), U4, U5 skeleton with mock, U6, U7 |
| D3 12-04 | U5 integrate real adapters; emulator e2e; stage-end review; **mock deployable** (deploy after GO: Rules+index → functions mode mock → hosting) |
| D4 12-05 | one fix batch; TTL policies, secret binding, legal line (user); mode on after GO; first real run |
| 12-07 | rehearsal / pre-generate for prospect |
| 12-08 | demo (fallback §9) |

## 9. 12-08 demo fallback

1. `PRESENT_AI_MODE=mock`: fictional fixture site + 3 canned designs (no Aigran/real data). Zero cost.
2. Pre-generate: real flow before the meeting (TTL 48 h), reopen via "最近のライブ提案" on the demo machine. Deletion after PDF still applies.
3. Partial: 1–2 screens are enough (AC14).
4. Claude-only design path NOT built (D-1).

## 10. Do Not Change

- `functions/src/ai/**` existing behaviour (flags, quota, `aiUsage` shape, purge targets, site fetch/ipGuard/url, workers). Import read-only only.
- `docs/design/AI_SEND_REDACTION_POLICY.md` decisions; existing deploy guards (append only).
- Existing `firestore.rules` blocks, indexes, callables, IAM, `ANTHROPIC_API_KEY` binding.
- `PresentPage.tsx` slide functions (hash-pinned `DesignSlide`), demo `/present/petit`, demo routes.
- Purge job; no new Scheduler job; no Cloud Storage.
- Quality mgmt (deferred); prod deploy without user GO; price/sales decisions.

## 11. NEED CONFIRMATION (blocking only)

| # | Item | Blocks |
|---|---|---|
| NC-1 | User provisions `STITCH_API_KEY` in Secret Manager + accessor for `afro-cms-ai-worker@`; tells Stitch account/plan and quota; confirms ¥50/screen, ¥160/USD, 300 Stitch units/month; sets GCP budget alert | mode on |
| NC-2 | New dependency `@google/stitch-sdk` in functions — ONLY if U0 proves raw `fetch` infeasible (heavy transitive deps) | U3 Stitch |
| NC-3 | Stitch (Google Labs) ToS: training use / retention [UNKNOWN] and no delete API. U0 records ToS with verifiedAt in an AI provider record (`docs/design/AI_ROUTER.md`, create if absent); **user** makes the legal judgement and adds `AI-SCOPE: present` to the legal record. "履歴削除" covers our system only | mode on |
| NC-4 | Prod GO per step: Rules+index → functions (mock) → hosting → TTL policies (5) → secret → mode on | live demo |

## 12. Risks

- Stitch latency/instability; parallel behaviour unmeasured → U0 D1; mock/pre-generate fallback.
- H2 key rule vs download: prototype needed the key on the download URL; if the download host is not `stitch.googleapis.com`, keyed download is forbidden → must get HTML/screenshot via MCP `get_screen` content or an allowlisted unkeyed URL. U0 decides; else escalate.
- Stitch price/quota unknown → JPY knob + 300-unit cap; quota exhaustion mid-demo possible.
- Screenshot retrieval unproven; if absent PDF variant pages are text-only (sandboxed iframes cannot be captured).
- 4-day schedule with XL review load.
- Before fidelity on JS-rendered sites → outline card / uploaded screenshot.

## 13. Review R1 resolution

| Finding | Resolution | Section |
|---|---|---|
| SEC-H1 script/CSP in iframes | adopted (strip non-Tailwind scripts, CSP meta both, sandbox, U6 CSP test) | §7, U3, U2, U6 |
| SEC-H2 key host scope | adopted (exact `stitch.googleapis.com`, https, manual redirects, spy test); compatibility risk noted | §7, U3, U0, §12 |
| SEC-H3 TTL precondition | adopted (5 groups ACTIVE checked by deploy guard, fail closed; sweep at start only) | §4, AC8, U5, NC-4 |
| SEC-M4 Stitch guess | adopted (300 unit cap incl. polls, budget alert, monthKey on reservation, post-send timeout = worst) | §5, AC10, NC-1 |
| SEC-M5 child rules | adopted (`by` on all docs, owner rule every level, child-deny tests) | §4, §7, U5 |
| SEC-M6 error text | adopted (fixed code + status only, U3 test) | §7, U3 |
| SEC-M7 Stitch ToS | adopted (AI_ROUTER record + user legal judgement) | NC-3, U0 |
| SEC-L8 CSS | adopted; deadline 15 s overall | §3, §7, U2 |
| SEC-L9 rate limit | adopted 20/h/admin | AC12, §5 |
| SEC-L10 SECURITY.md | adopted (U5) | §7, U5 |
| SEC-L11 magic bytes | adopted | §4, §7, U3, U7 |
| DB-B1 reservation leak | adopted (`presentReservations`, stored monthKey, delete converts open → spent). Deviation: worker settle after delete = no-op (already charged worst; no refund) | §4, §5, U4, U5 |
| DB-H2 task ids / requestId | adopted | §3, U5 |
| DB-H3 per-variant task | adopted (maxInstances 4, concurrency 1, Stitch 300 s per variant, lease 420 s, retry only failed) | §3, AC14, U5 |
| DB-H4 write-after-delete | adopted (`deleting` state + tx precondition) | §4, U5 |
| DB-H5 stuck runs | adopted (leases, AC20) | §4, AC20, U5 |
| DB-M6 worst tokens | adopted; numbers recomputed (run ≈ ¥187) | §5 |
| DB-M7 finding runs | chose Firestore query by==uid orderBy createdAt desc limit 5 + composite index (works across devices) | AC9, U5, U6 |
| DB-M8 vs SEC-L8 deadline | chose 15 s fetch, 20 s to display | AC1 |
| DB-M9 U6/U7 overlap | adopted (U6 excludes pdf/**) | U6 |
| DB-L10 naming/Bytes/usage read/GO checks | adopted | §4, §7, §8 gates |
| Feasibility note | adopted (mock deployable D3 without U0/U3; mock moved to U5) | §8, day plan |

## 14. Plan Review R2（2026-12-01）

- security-engineer: APPROVE（H1〜H3 解消）。LOW: Stitch iframe の `img-src https:`＋`'unsafe-inline'` による画像経由の外部送信は残る（生成物は自社のもの）→ SECURITY.md に受容として記録する（U5）
- data-backend-architect: APPROVE（B1・H2〜H5 解消）。LOW 条件: (a) reserve() は run が deleting / 不在なら拒否する（U4 テスト追加）。(b) TTL が sweep より先に open reservation を消すと過大計上になりうる → KNOWN_ISSUES に記録

## 15. 実装中の決定: 表示方式（2026-12-01、security-engineer 推奨 → lead-architect 決定）

- 事実: live は index.html の meta CSP（vite.config.ts:41-53。script-src 'self' / img-src 'self' data: blob:）を持ち、srcdoc iframe はこれを継承する → Stitch の Tailwind CDN と https 画像が live で止まる（dev は CSP なしで気づけない）
- [DECISION] 12-08 は **C: 画像だけで見せる**。アプリ全体の CSP は緩めない（A は不可）
  - 案: Stitch のスクリーンショットを data: / blob: で表示。先頭バイトで PNG/JPEG/WebP を確認、SVG 不可
  - Before: サーバーで画像をインライン化（必ず fetchFollow + ipGuard/lookup。最大 10 枚・1 枚 300KB・合計 2MB・15 秒内・先頭バイト確認。超えたら概要カード）
  - PDF は画像から（現設計のまま）
- U0 の live run で Stitch がスクリーンショットを返さないと分かった場合だけ **B**: 専用フレーム文書（firebase.json でそのパスだけ X-Frame-Options SAMEORIGIN / frame-ancestors 'self'、CSP はレスポンスヘッダで R2 の Stitch 用の値）、sandbox="allow-scripts" のみ、親 CSP は frame-src 'self' を足すだけ、postMessage は source と origin を検査し親はフレームからのメッセージを処理しない
- 影響: U6（iframe → 画像表示）、U2（Before 画像のインライン化）、U3（スクリーンショット取得を必須に）を段階末の修正でまとめて直す
