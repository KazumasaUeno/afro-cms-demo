# backend TODO (open items from reviews)

## U3e review (2026-12-24)
- **Submit runs inline in the API Lambda** (`src/api/project/refineApproval.ts` submitH): it reads every page doc + images and builds the version in one request. With many pages / large images the API's 29 s limit is a risk. Move to the worker (job `design.refine.submit`) if measured time exceeds ~10 s. The 202 + JobRef contract already allows it.
- **No pixel-dimension re-check on version copy** (`src/api/project/versionCopy.ts:3`): copied images are not re-decoded, so a stored image's pixel size is trusted from the original finalize (the 40 Mpx cap applies at upload only).
- **Request gate is status-only**: the refine submit/approve gate checks `design.status`; Firebase also pinned `approvalId` / `revision`. Decide with requirements-architect whether the AWS side must pin the same, before prod.
- Security open items owned elsewhere: C1-C3 (render VPC / fonts / concurrency), M2 (preview iframe sandbox), M4 (lock for render/image zip), L3/L4.

## U3e part 2b (studio submit) - open items
- **Q-307 (open security question)**: the studio start rate counter is `STUDIO#RATE#{uid}#{hour}` per PROJECT (a project item: the tenant credential cannot write the global RATE#{uid} item). Firebase counts per admin per hour across projects (10 / h). Accepted for stg by lead (2026-12-24); decide before production whether a per-user global counter (broker / system credential) is needed. security-engineer to rule.
- submitStudio: `answers-missing` = no stored design answers (the per-question required-set `designAMissing` is not vendored; same shape-only gap as design.answers.put, U8). Stale page = page.basis {sitemapRevision, sitemapContentHash, reqRevision, answersSeq, styleVersion} differs (no node-level hash is stored by the generate flow: any sitemap change makes pages stale; stricter than Firebase nodeHash).
- submitStudio ack of check notes is ONE item `STUDIO#ACK#r{M}` (purge must delete `STUDIO#ACK#*`). Firebase kept one per page (deleted with the page).
- Studio HTML must carry the refine CSP meta as the FIRST element of <head> (refine gate cspInvariantOk) or refine export of an approved studio version answers 400 no-csp: the generator output is not normalized to that form yet (verify when the real generator is wired).
- NOT done in part 2b (out of context budget): studioAi.get, studioAi.parts.list, studioAi.targets.put (STUDIO#META#TARGETS is READ by start + submitStudio already; no writer yet, overrides {pageKey: bool} + seq + If-Match), studioAi.pages.delete, studioAi.style.reset, studioAi.purge.

## U3e part 2c (studio read + admin routes) - open items
- Done in 2c: studioAi.get / parts.list / targets.put / style.reset / pages.delete / purge (`src/jobs/studio/admin.ts`, tests `test/u3e6.test.ts`).
- **Platform**: `ObjectStore.list` (S3 ListObjectsV2) is new. The tenant credential needs `s3:ListBucket` (prefix condition `t/{org}/p/*/studio/*`) for page delete / purge to find orphan objects (work images etc.). Without list the sweep still deletes the objects named by the items (fallback tested). Purge / page delete answer 503 FEATURE_OFF when no object store is wired (fail closed).
- Page delete / purge are bounded per call (`SWEEP`: 20 Tx batches of 50 items, 400 objects). An unfinished call answers 202 with job result `done:false`, keeps the lock + mark (owner = the admin) and the admin calls again with a NEW Idempotency-Key (the same key replays the stored answer). The frontend must loop until `done:true`. A stuck purge lock (crash) is taken over after its 6 min lease; a stuck page mark after 3 min.
- Purge keeps `STUDIO#RATE#` counters (ttl; deleting them would reset the 10 / h cap) and does not touch design work pins (`PIN#`, U8) nor the design versions / S3 `design/` prefix (Firebase kept version docs too). Page delete does NOT delete the page's work pins either (Firebase deleteWorkPinForPageDelete + pin stats): needs the pins module (U8).
- No cost ledger (open reservations) exists on AWS: Firebase `chargeOpen` has no counterpart; `monthJpy` / `stitch` in studioAi.get are always null.
- `studioAi.get` returns targets / style / lock / pages in one answer (Firebase clients read them from Firestore); X-Version = targets ver (the If-Match-Version for targets.put). `enabled` = runtime mode != off (no per-project allow-list on AWS).
- A page-delete / purge aborts a live run holding the lock: run item -> `deleting` (its steps skip), JOB -> failed.

## U3e part 2d (present / live proposal) - open items
- Done: routes present.runs.{create,get,list,submitHearing,retryStage,delete,avatar.put,photo.put} + present.jobs.get (`src/jobs/present/routes.ts`), worker steps start / brief / image2html / after / check / finalize / fail (`steps.ts`, Lambda `src/lambda/present-worker.ts`), tests `test/u3e7.test.ts`. All model / site calls are PORTS (unwired => 503 FEATURE_OFF).
- **API Lambda wiring**: nothing calls `configurePresentRuntime({mode, flow, objects, generator?, site?})` in the API Lambda yet (same state as studio `flow`): create (with url / newSite), submit, retry answer 503 until infra wires `flow` (sfnQueue over the present state machine) + `objects` there. Delete needs `objects.list` only.
- Validators NOT vendored (shape + bounds only): validateAnswers (per-kind questions), validateNewSiteInput, validatePresentDesign, photo pixel dimensions (photo.ts:31-32). Free text capped at 300 chars per answer string, design {primaryColor #rrggbb, styleNote <= 300}, newSite {siteType, info <= 2000, references <= 5}.
- No cost ledger (RES#, open reservations, monthly spent): Firebase `chargeOpen` on delete / lease expiry has no counterpart; `USAGE#{ym}-present` keeps runs / byDay only. No cap exists since 0.66.1 (only 20 starts / h per admin).
- Rate counter `T#{AFRO}#PRATE#{uid}` is an AFRO tenant item (not the global RATE#{uid}): tenant credential only. Same open security question as Q-307.
- List order: GSI1SK is the INVERTED createdAt (13 digits) because QueryReq has no reverse flag (spec said createdAt).
- Photo S3 key is content-addressed `photo-{slot}-{sha16}.webp` (spec: `photo-{slot}.webp`) so a lost race never changes a stored photo; the old object is deleted after the commit.
- Before HTML > 4 MiB is dropped (warn), Firebase re-built a smaller one (adapter's job when the site fetcher is wired).
- Run state decision (finalize): >= 1 PC variant ready => `ready` (failed ones stay retryable), none => `failed`. Firebase task.ts finalize logic was not read in this unit: verify parity before cutover.
- Delete of a run whose workers are still running: META `deleting:true` + state `deleting`; every step Checks `runGen` + `deleting` absent, so a late write is discarded (`present.write.discarded`). PJOB items expire by ttl (30 d).
- **Run cap (SEC M-B, U3e review fix)**: global item `RUNCAP#all/META` (slots map), written ONLY by the API start path with the GLOBAL credential (workers are tenant-only). Infra: allow the `RUNCAP#` partition for api-identity / api-admin global role; env `RUN_CONCURRENCY_CAP` (default 3) on those Lambdas. Release = lazy reconcile at the next start (reads each slot's run with the slot's own org tenant port) + `until` expiry + immediate on enqueue failure. Known gaps: a present mobile-only retry (run stays `ready`) frees its slot early; reconcile fails closed when a tenant read errors. security-engineer to confirm the cross-org read (org comes from the server-written slot, never input).
- **present delete sweep (CR minor)**: `sweepRun` still runs inline in the API call (bounded, resumable). Move to a queued sweep job if runs grow beyond SWEEP.maxObjects.


- (projection backfill, prod) The projection (USER#/ORG# feed read by /me/orgs, PROJ# feed) only reflects writes made AFTER it was wired (stg 2026-12-25, inside stream-invite). Before prod cutover, backfill existing org members/projects: replay USER#/membership/PROJ# MAP items through handleProjection (one-off script, idempotent Put) or re-save them.
- (infra, RESOLVED 2026-12-25) `POST /v1/users/{uid}:unlock` now routes to api-admin via `POST /v1/users/{seg}` in api-stack.ts (only api-admin writes the auth counter table). stg E2E 4.6/4.7 PASS.

## U5 review fixes (2026-12-25) - BEFORE PROD
- **Security M4 (before prod)**: api-identity holds `AdminSetUserPassword` for any user in the pool (password reset). Move password reset to a dedicated Lambda/role (only it holds AdminSetUserPassword / AdminUserGlobalSignOut; api-identity loses them).
- **Security M5 (before prod)**: the projection role / feeds share the `PROJ#*` / `USER#*` prefixes with the USER# profile and PROJ#/MAP items (written by other roles). Give each feed its own PK prefix (e.g. `FEED#PROJ#`, `FEED#USER#`) so projection IAM can never touch profile or map items.
- **Security L1 (before prod)**: password reset start only has an 800 ms floor; the eligible path (SES send) can be slower than the floor. Measure p99 of both paths, or send the mail asynchronously (queue) so both paths cost the same.
- **Security L2 (before prod)**: access/ID tokens stay valid up to 15 min after a reset and `signOutAll` failure is only logged. Add a `pwChangedAt` check against the token `auth_time` (reject tokens issued before the change).
- **Audit projection backfill (prod)**: the admin approvals feed (GSI2 APPROVALS) is now projected from cms-audit inside realtime-stream (`handleAuditStream`, no 3rd reader). It only reflects APPROVAL# records written AFTER it was wired; before prod cutover replay existing APPROVAL# audit items through `handleProjection` (idempotent Put, N1 map check applies).
- Accepted (see root SECURITY.md R-2026-12-25-01): Cognito SignUp API-level enumeration (security M7).
