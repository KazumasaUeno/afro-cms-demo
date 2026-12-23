# U3c contract notes (for U5 / frontend). Source: backend/src/api/cms/**. Status: stg only, DryRun only.

## Part 1 (accepted by lead 2026-12-23)
- `projects.cms.pages.put`: create = PUT with `If-Match-Version: 1` for an id that does not exist (201, stored ver 2: the ONE rule shared with project/docs.ts: a missing doc reads as ver 1, the first save stores ver 2); update = current ver (200). Two concurrent creators: one 201, one 409 ALREADY_EXISTS. Unknown id with ver != 1 => 404. Stale => 409 VERSION_CONFLICT + `details.currentVersion`.
- `pages.transition` body: `{action, expectedVer, draftHash?, scheduledAt?, comment?, note?, versionSeq?, proxy?}` (`expectedVer` replaces the callable's `ver`). Admin approval/publish needs `proxy:true` + `note`.
- `pages.get` returns the page meta + `draft` + `published` bodies; `doc` is stored as `docJson` (JSON string) internally and returned as `doc`. `history` only on get.
- `CMSREVIEWS` item = per-project count of pages in review (`count`). Slug lock = `CMSSLUG#{type}:{slug}`. Events: audit table `CMSEVT#{iso}#{id}`, ascending (client reverses).

## Part 2
- Delivery is DRYRUN ONLY. A target saved with `mode:'aws'` is stored as `verifying`, a `verify-{ms}` job is queued, and it ends as `mode:'dryrun'` + `lastError.code='aws-disabled'`. Output goes to `t/{org}/cms-dryrun/{p}/{job}/{key}` as text/plain.
- Job states: `queued | running | dryrun | failed | superseded` (`delivered` is reserved for the future real publisher). Page `deliveryState.state`: `pending | dryrun | failed` (removed when superseded). It lives in its OWN item `CMSDELIV#{pageId}` (CR-M2) and is merged into the page view (get + list).
- `projects.publishTarget.get`: `{configured, mode, aws?, baseUrl?, excludedPaths, layout?:{hash,updatedAt}, lastError?, ver}`; `configured:false` + defaults when none (no 404). `put` body `{mode:'dryrun'|'aws', baseUrl(https), aws?, excludedPaths?, layoutHtml?}`; response `{ok, mode, ver, jobId?}`. Admin only, operation/improvement stage, `audience` rejected (400). Not If-Match versioned (route has no V); concurrent puts => 409 VERSION_CONFLICT.
- `admin.publishTargets.list`: paged over ORGS (cursor = org-list cursor); each item `{orgId, projectId, ...targetView}`.
- `publishJobs.list`: ascending by job id; fields id kind pageId publishSeq state attempts nextAttemptAt lastError keys files mode createdAt doneAt retries. `retry`: only `failed` (else 409 CONFLICT field `not-failed`), response `{ok, jobId}`.
- `projects.cms.dryrun.get` (`{id}` = job id): `{jobId, state, kind, mode:'dryrun', files:[{key, sha256, bytes, url?}]}`; url = presigned GET 300 s, never stored.
- `admin.cms.tick.run`: body `{projectId?, redeliverAll?}` => **202 `{jobId:'tick-{ms}'}`**; work runs in cms-worker (message kind `cms.publishDelivery`, payload `{tickRun:true,runId,projectId?,redeliverAll}` - no new message kind). No status route: use `projects.cms.events.list` / `publishJobs.list`. redeliverAll: 1 per hour => 429 RATE_LIMITED reason THROTTLED + Retry-After; state at `T#{org}#CMSTICK/STATE` of the project's org, or of `AFRO_ORG_ID` when no projectId (neither => 503 FEATURE_OFF). No queue => 503 FEATURE_OFF.
- `projects.uploads.create`: body `{contentType: image/jpeg|png|webp, size 1..5 MiB}` => 201 `{uploadId, method:'PUT', url, headers, expiresInSec:300, maxBytes}`. The signature covers Content-Type and Content-Length; the browser PUTs exactly those. Not idempotency-keyed (SIGNED).
- `projects.cms.assets.finalize` (`{id}` = **uploadId**, body `{alt?, page?}`): only the uploader. 200 `{assetId (= uploadId), width, height}`. Image rejected / size or type differs from the declaration => 400. ImageProcessor unwired => 503 FEATURE_OFF and nothing is stored. Synchronous (no 202).
- `projects.cms.assets.get` (`{id}` = assetId): `{assetId,name(alt),mime,size,width,height,contentHash,page,createdAt,createdBy,url?,urlExpiresInSec?}`; url = presigned GET 300 s. `assets.delete`: 409 CONFLICT field `in-use` while any page references it; removes record + object.
- 503 FEATURE_OFF: no object store (assets/uploads/layout), no image processor (finalize), no queue (tick.run).
- META stage: `projectStageOf` reads `META.requirements/design/quality` summary attributes (`status` / `operation.diagnosis.count`); U3b keeps writing those same summary maps.

## Known limits
- A save racing a delivery no longer loses anything (CR-M2: delivery writes its own item and only CHECKS the page publishSeq). Asset delete vs concurrent page save: tiny window (same as Firebase).
- Presigned PUT needs bucket CORS (PUT, header Content-Type) for the app origins; staging prefix `t/*/cms-uploads/` needs a lifecycle expiry (infra).
