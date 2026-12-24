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
