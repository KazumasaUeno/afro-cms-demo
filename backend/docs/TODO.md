# backend TODO (open items from reviews)

## U3e review (2026-12-24)
- **Submit runs inline in the API Lambda** (`src/api/project/refineApproval.ts` submitH): it reads every page doc + images and builds the version in one request. With many pages / large images the API's 29 s limit is a risk. Move to the worker (job `design.refine.submit`) if measured time exceeds ~10 s. The 202 + JobRef contract already allows it.
- **No pixel-dimension re-check on version copy** (`src/api/project/versionCopy.ts:3`): copied images are not re-decoded, so a stored image's pixel size is trusted from the original finalize (the 40 Mpx cap applies at upload only).
- **Request gate is status-only**: the refine submit/approve gate checks `design.status`; Firebase also pinned `approvalId` / `revision`. Decide with requirements-architect whether the AWS side must pin the same, before prod.
- Security open items owned elsewhere: C1-C3 (render VPC / fonts / concurrency), M2 (preview iframe sandbox), M4 (lock for render/image zip), L3/L4.
