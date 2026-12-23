# U4 channel map (REQ-AWS-601/602/603/604)

Channel = `/{internal|customer}/{projectId}/{generation}` (AppSync namespaces `internal`, `customer`). `customer` = staff + clients with can_view; `internal` = staff only.
Payload = `{kind, projectId, ver?}` only. The screen re-reads through the API (authorized). `perm` is sent once on the OLD generation of both audiences.
Item keys on the right are PROVISIONAL [INFERENCE] until U3b-e fix the entity SKs; the only place to change them is `src/realtime/registry.ts` (SIGNAL_ROWS) + this table.
Baseline [FACT: `grep -n onSnapshot( src`, worktree fa69f20]: 47 calls / 10 files = 40 project-scoped + 7 non-project (last section).

| Firestore listen (file:line) | kind | audience | stored item (T#o#P#p / SK) |
|---|---|---|---|
| repositories.tsx:100, 324, 662, 925, 1273; LiveQualityData.tsx:91 (project doc) | project | customer | main / META |
| repositories.tsx:171 (tasks) | tasks | internal | TASK# |
| repositories.tsx:216 (messages) | messages | customer | MSG# |
| repositories.tsx:328 (schedule/current) | schedule | customer | SCHEDULE#CURRENT |
| repositories.tsx:331 (schedule/internal) | schedule-internal | internal | SCHEDULE#INTERNAL |
| repositories.tsx:334 (schedule approvals) | schedule | customer | SCHEDULE#APPROVAL# |
| repositories.tsx:666, 940 (sitemapVersions) | sitemap | customer | SITEMAP#VER# |
| repositories.tsx:668 (sitemap/internal); :670 (sitemap ai draft) | sitemap-internal | internal | SITEMAP#INTERNAL / SITEMAP#AI |
| repositories.tsx:930; aiVersionApi.ts:17 (designVersions) | design | customer | DESIGN#VER# |
| repositories.tsx:971 (design memo) | design | customer | DESIGN#MEMO |
| repositories.tsx:933, 961 (design requirements); :935 (internal); :937 (ai) | design-internal | internal | DESIGN#REQ / DESIGN#INTERNAL / DESIGN#AI |
| repositories.tsx:1275 (requirements/current) | requirements | customer | REQ#CURRENT |
| repositories.tsx:1379 (approvals) | approvals | customer | audit / APPROVAL# (INSERT only) |
| LiveQualityData.tsx:146 (quality/current) | quality | customer | QUALITY#CURRENT |
| useCmsData.ts:119, 120, 132, 133, 134, 213 (pages, assets, draft/published body, versions, events) | cms | customer | CMSPAGE# / CMSASSET# / CMSEVENT# |
| designPinsApi.ts:74 (designPinStats) | pins | internal | PIN# |
| studioAiApi.ts:93, 104, 106, 108, 110; aiDraftPort.ts:30 | studio-ai | internal | STUDIO# / AIDRAFT# |
| diagnosis.ts:84 (reports, shared with customer) | reports | customer | REPORT# |
| diagnosis.ts:89 (diagnoses) | diagnosis | internal | DIAG# |
| (no listen; membership change) | members | internal | MEMBER# |
| (generation moved) | perm | both, OLD gen | PERMGEN (gen N -> N+1) |

## Not project-scoped (7) - NOT covered by this unit [UNKNOWN: needs a decision]
presentApi.ts:100, 103, 114 (present runs / variants / usage: admin-owned), auth.tsx:108 (own account doc), repositories.tsx:106 (project LIST for a user), :1544 (accounts by role), :1546 (invites by role).
Proposal: admin/user feeds need a third namespace (e.g. `staff`, per-user channel `/user/{sub}` with the same current-generation rule or a user-level generation); the project list can be refreshed from the `project` signal of the projects the page shows, or by polling. Needs lead-architect + security decision before U5.

## Rules enforced by tests (backend/test/realtime.test.ts)
Unknown SK => no signal. Internal-only kinds never on `customer`. Project must map (PROJ#) to the SOURCE PK org. Generation read at send time. Stale / look-ahead generation, wildcard, namespace mismatch, client publish => denied.
Known limits: org IP-allowlist/idle (OPT) cannot be judged at subscribe (no source IP in the authorizer event); re-reads still pass API OPT. Partner developers (non-internal affiliation) get internal-channel signals for assigned projects (signal has no data; re-read is authorized by API).
