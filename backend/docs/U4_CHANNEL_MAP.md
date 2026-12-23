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

## Not project-scoped (7) - amend-3 (12-24, lead decision): namespace `user`
Channel = `/user/{id}` (no generation). `id` = the subscriber's OWN Cognito sub (compared with the verified JWT sub), or the reserved `admins` (admin-wide feeds; only an active admin). Payload `{kind, ver?}` only. Rows live in `src/realtime/userChannel.ts` (classifyUser).
| Firestore listen (file:line) | kind | channel | stored item |
|---|---|---|---|
| auth.tsx:108 (own account doc) | account | /user/{sub} | USER#{sub} / PROFILE |
| repositories.tsx:106 (project LIST) | projects | /user/{sub} (membership copy) and /user/admins (PROJ# MAP change; project META change) | USER#{sub} / MEMBER#P#{p}; PROJ#{p} / MAP; T#o#P#p / META |
| repositories.tsx:1544 (accounts by role) | accounts | /user/admins | USER#{uid} / PROFILE |
| repositories.tsx:1546 (invites by role) | invites | /user/admins | INVITE#{hash} / META |
| presentApi.ts:100, 103, 114 (present run / variants / monthly usage) | - | NOT COVERED | TODO(U3e): present has no entities yet; add rows to classifyUser + a `present` kind when U3e fixes the keys |

Browser: GET /projects/{p}/realtime -> `{gen}` (amend-3, READ rule) builds `/{audience}/{p}/{gen}`; then subscribe. Known limit: a disabled user keeps an already-open `user` subscription until reconnect (connect TTL 60 s); signals carry no content and every re-read is API-authorized.

## Rules enforced by tests (backend/test/realtime.test.ts)
Unknown SK => no signal. Internal-only kinds never on `customer`. Project must map (PROJ#) to the SOURCE PK org. Generation read at send time. Stale / look-ahead generation, wildcard, namespace mismatch, client publish => denied. `user`: other user's channel (incl. admin), `admins` for non-admin, project channel under `user` => denied (test/u4b.test.ts).
Known limits: org IP-allowlist/idle (OPT) cannot be judged at subscribe (no source IP in the authorizer event); re-reads still pass API OPT. Partner developers (non-internal affiliation) get internal-channel signals for assigned projects (signal has no data; re-read is authorized by API).

## Browser token requirement (security L7)

The browser MUST send the Cognito **ID token** (never the access token) in the `Authorization` of `connection_init` and of every `subscribe`.
The authorizer needs `email` / `email_verified` (P0) and `cognito:username` (the lock-counter key, the same key function as the API: `nameHash(cognito:username)`).
The access token carries none of them, so it is denied. A token without `cognito:username` is denied too (fail closed). Admin-lock / 15-min lock / hard lock are therefore
evaluated identically for the API and for the realtime connect and subscribe.
