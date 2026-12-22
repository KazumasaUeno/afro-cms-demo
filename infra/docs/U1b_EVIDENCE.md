# U1b evidence (S11-S16, stg only, 2026-12-22). No values/emails/tokens/passwords recorded. Synthetic data only. Each spike was built, measured and destroyed one at a time (never two live).

Common: stacks `afrocms-stg-spk{1..5}-*` (L-5 ok), deployed by the bounded stg CFN exec role (boundary did not block any spike deploy/destroy; all IAM roles carry the boundary, asserted by synth test). Tags Disposable=true, ExpireAfter=2026-12-24. Measurement scripts: `scripts/spike-s{1..5}.mjs` (deploy/destroy via `cdk deploy|destroy ... -c env=stg -c spike=spkN --profile afro-cms-stg`). Stg boundary/SCP/guardrails untouched.

## Verdict table
| Spike | Step | Verdict | Expected vs actual (short) |
|---|---|---|---|
| S1 multi-table txn (A-03) | S11 | **PASS** (1-4 pass; 5-6 recorded) | 3-table Put+Update+ConditionCheck OK; cond fail -> whole txn cancelled, `CancellationReasons=[None,None,ConditionalCheckFailed]`, nothing written; same ClientRequestToken replay = counter +1 once; same token + different payload = IdempotentParameterMismatch; org-B role including an org-A item = AccessDenied, none of its own items written, control B-only txn OK; Streams arrive per table (EventID+SequenceNumber present, no cross-table ordering); 100 items OK, 101 = ValidationException, 12x380KB = "Transaction payload size cannot exceed 4MB" |
| S2 LeadingKeys+session tags (AC-COM-11, PERM-09) | S12 | **PASS** (35 pass / 0 fail / 3 info) | see findings F-2.x |
| S3 AppSync Events authz+revocation (PERM-04, AC-COM-10, 05/06/07) | S13 | **CONDITIONAL PASS** (14 pass / 0 fail / 4 info) | letter of PASS met (denials OK; new-subscription denial max 286 s at TTL 300, 0-23 s at TTL 0/60) BUT existing subscriptions are NEVER re-authorized: events kept arriving to revoked users for the whole 338 s window at TTL 0/60/300 and sockets were not closed. Revocation must be enforced by forcing reconnect (see F-3.1) |
| S4 Cognito MFA+lockout (AC-F01-04/06, 03) | S14 | **PASS** (13 pass / 0 fail / 9 info; bypass risk F-4.2) | see findings F-4.x |
| S5 append-only table (AC-F27-01, BR-09) | S15 | **CONDITIONAL**: S5-1 FAIL as designed (BatchWriteItem(Delete) not blocked by DeleteItem Deny), fixed variant PASS | final run 7 pass / 1 fail (the designed-role finding) / 2 info |

## S1 (S11)
Evidence run output (counts): 6 PASS, 0 FAIL, 4 INFO. Stream counts in the 2nd run include records from an aborted 1st run of the same tables (cumulative TRIM_HORIZON read). Design effect: cross-table atomicity works with per-table IAM/LeadingKeys; a per-tenant role is checked per item (all-or-nothing, no partial success). A-03 does not need the same-table fallback.

## S2 (S12) findings
- F-2.1 LeadingKeys prefix match `T#${aws:PrincipalTag/org}#*` with `ForAllValues:StringLike` WORKS for GetItem/Query/BatchGetItem/TransactGetItems/Put on table and on GSI Query (B partition via gsi-org denied; shared GSI `spk=ALL` denied). **[UNKNOWN resolved: prefix match is expressible.]** Keep the `#` terminator after org so `org-a` cannot match `org-ab`.
- F-2.2 **Scan pitfall confirmed**: with `ForAllValues` alone and Scan/PartiQL in the allow list, Scan returned all 3 items (including other org + USER#). The hard form (Allow with `Null dynamodb:LeadingKeys false` + explicit Deny Scan/PartiQL*/Streams) denies Scan (table, GSI) and PartiQL. U2 MUST use the hard form; never put Scan in a tenant allow list.
- F-2.3 `Select=COUNT` on another org = denied (no count leak). Shared `USER#` PK denied for tenant role (PERM-09). Streams Describe/GetRecords denied. S3 `t/${org}/*` Get ok; other org / shared / ListBucket without prefix or with other prefix denied.
- F-2.4 Tag injection: session-tag value chars `*`, `#` are rejected by STS itself (ValidationError); empty, "org-" only, no prefix, uppercase, extra tag key, missing org tag, >256 chars: all rejected (trust condition `StringLike org-?*` + `ForAllValues:StringEquals aws:TagKeys [org]` + `Null RequestTag/org false`). Tenant session cannot re-assume itself with another org (AccessDenied). Established method: broker-only trust + session tags + format condition; session policy not needed.
- F-2.5 **Index poisoning (needs U2 design)**: org A role may write an item whose table PK is `T#org-a#...` but whose GSI key attribute (`gpk`) is `T#org-b#idx`; it then appears in org B's GSI partition (IAM did not stop it; LeadingKeys covers table partition key only). GSI key attributes must be derived server-side (never client-supplied), or GSI PKs must equal the table PK, or add write-side validation. Cleaned up (item removed; table destroyed).

## S3 (S13) findings
- F-3.0 Lambda authorizer event: connect has `requestContext{apiId,accountId,requestId,operation}`; subscribe adds `channelNamespaceName,channel`. Publish from client: HTTP 401 and WS `publish_error:UnauthorizedException`. Node 22 Lambda runtime includes AWS SDK v3 (plan INFERENCE confirmed: `@aws-sdk/client-dynamodb` imported without bundling).
- F-3.1 **Revocation**: new subscription denial time after revoke = TTL=0: 0/1/1 s; TTL=60: 13/1/23 s; TTL=300: 285/286/286 s (<=TTL). Existing subscriptions: received events through the end of the window (338 s) for all 9 trials, sockets never closed (no server-initiated re-auth). So "revoked within 5 min" holds only if the server/client forces reconnect (client reconnect at <=4 min, or channel-generation namespace `/{pid}/{perm-generation}` so old channel gets no events). Plan fallback list applies; decision for U4/PERM-04 (not redesigned here).
- F-3.2 Latency (publish HTTPS round trip included, 30 events): p50 160-234 ms, p95 258-322 ms, max 376 ms (<< [TARGET] 3 s).
- F-3.3 Disconnect gap: 3 events published while disconnected were NOT delivered after resubscribe (no replay, EX-13) -> clients must re-read via REST on reconnect.
- F-3.4 Denied: unknown user and malformed token (rejected at connect), can_view=false, other org user, other org project, client on /internal, unknown project (rejected at subscribe: UnauthorizedException). client on /client OK (control).
- Cost: AppSync Events usage tiny (few hundred ops); API destroyed.

## S4 (S14) findings
- F-4.1 MFA OPTIONAL: unenrolled user logs in without challenge. Tamper-proof enrollment signal: Pre Token Generation V2 Lambda adds `mfa_enrolled` claim (via AdminGetUser UserMFASettingList) to ID and access tokens (signed). Also the server-side AdminGetUser list works. Tokens also contain `amr` (`["mfa","otp","pwd"]` after MFA) in ID token. After enrollment the next login returns SOFTWARE_TOKEN_MFA challenge; wrong code rejected; correct code -> `mfa_enrolled=true`. RFC 6238 implementation verified with the RFC test vector (287082).
- F-4.2 **A user can disable their own MFA** with their access token (`set-user-mfa-preference Enabled=false` succeeded; list emptied). "AFRO must use MFA" must therefore be enforced at the API (403 + reason code when `mfa_enrolled!=true`, registration endpoints exempt - verified that `associate-software-token`/verify work with an unenrolled token), not by Cognito alone. Stale claim: a token issued before enrollment keeps `mfa_enrolled=false` until refresh.
- F-4.3 Same TOTP code cannot be reused within the same 30 s step (ExpiredCodeException) - tests must wait for next step.
- F-4.4 **Built-in lockout is weak**: lock at the 7th consecutive failure; lock length ~3 s, 2nd lock ~1.5 s (measure resolution ~1.5 s); a success resets the counter (4 bad, success, 4 bad = no lock); admin GlobalSignOut and admin-set-user-password both left login possible. Not a brute-force defense -> AC-F01-06 needs own counter (DynamoDB) and/or WAF rate limit; Plus (threat protection: compromised credentials, malicious sign-in) is Plus-only. Pricing page checked 2026-12-22: Essentials $0.015/MAU with 10,000 MAU free; Plus $0.020/MAU with no free tier (adoption = user/security-engineer decision; not adopted).
- F-4.5 User enumeration: nonexistent user vs wrong password return identical error; forgot-password identical (NotAuthorizedException "Contact administrator..." because recovery is NONE) -> AC-F01-03 holds (PreventUserExistenceErrors).
- Safety: users `*@example.invalid`, SUPPRESS (no mail), random passwords in memory only, no tokens/TOTP secrets output; pool destroyed (users gone). Test client enables USER_PASSWORD_AUTH for convenience only (production = SRP).

## S5 (S15) findings
- F-5.1 **DeleteItem/UpdateItem Deny does NOT block BatchWriteItem DeleteRequest**: the item was deleted by the app role. Adding Deny on `dynamodb:BatchWriteItem` (role app2) blocks update, delete and batch delete (value unchanged). U2: deny BatchWriteItem outright for append-only tables.
- F-5.2 IAM cannot stop unconditional overwrite: both admin and the app role overwrote an item with plain PutItem; BatchWrite(Put) and Transact(Put) overwrites also succeed; conditional Transact fails. Streams emitted MODIFY for each (+1 each). Lambda path with `attribute_not_exists(PK)`: 2nd write = ConditionalCheckFailedException.
- F-5.3 Same-content PutItem produces no stream record (20->20): undetectable but harmless.
- F-5.4 Alarm: fired 83 s after overwrite (limit 300 s); SNS arrival at SQS sink 84 s (email not used: no confirmation/send). **Alarm latches**: it stayed ALARM >6 min with no new datapoints (NOT_BREACHING) until manually reset, and SNS only notifies on state change, so later violations while in ALARM would not notify. U2: notify per violation (detector publishes to SNS directly / EventBridge Pipes) or alarm on a short rolling window with reset.
- F-5.5 TTL exclusion: 5/5 synthetic events classified correctly (unit test). Real TTL deletion = **not verified** (delays up to days); `userIdentity` shape per AWS docs (assumption).

## S16 residue proof (2026-12-22, after S5 destroy)
`node scripts/inventory.mjs` (3 accounts x ap-northeast-1, us-east-1; other regions NOT checked - SCP blocks them):
- Disposable stacks ever in stg Tokyo: 5 (spk1-5), all DELETE_COMPLETE; prod probe: 1, DELETE_COMPLETE; failed-state stacks (ROLLBACK_COMPLETE, DELETE_FAILED etc.): 0 in all 6 account/region cells; live stacks: mgmt 2+2, stg 2 (CDKToolkit, baseline), prod 2 (CDKToolkit, baseline).
- Direct checks in stg Tokyo: DynamoDB tables 0, Cognito pools 0, AppSync APIs 0, Lambda functions 0, SQS 0, SNS 0, CloudWatch alarms 0, IAM roles with "spk" 0; only the CDK assets bucket remains (bootstrap).
- Tag API still lists 6 `Disposable=true` ARNs in stg Tokyo: 5 are DynamoDB *streams* of the deleted tables (ListStreams still shows them; streams of deleted tables stay visible for a period and cannot be deleted by us) and the deleted Cognito pool (stale index). Underlying tables/pool do not exist (verified above). Re-check recommended on a later day.
- Not done: ENVIRONMENTS.md update (file does not exist in this worktree/repo; belongs to the AIDevelopmentTeam repo docs/apps/afro-cms/operations), spike notes under docs/apps/afro-cms/aws-migration/spikes/ (same repo): to be copied by lead from this file.

## Cost
Estimate (plan 9.2): < $0.2 total, cap $2. Actual: **not acquired** (Cost Explorer lags ~24 h; no CE API call made; no budget in stg by user decision). Usage observed: a few hundred DynamoDB/STS/S3 operations, ~600 AppSync Events ops, 2 Lambda functions (seconds), 1 alarm for ~2 h (<$0.01), Cognito Essentials 6 MAU (free tier). Re-take actuals next day (1 CE call).

## Tests
`npm run typecheck` clean; `npm test` 16 tests, 16 pass, 0 fail.
