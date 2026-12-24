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
