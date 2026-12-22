# U1a evidence (2026-12-18). Values/emails/creds redacted. S9 done 2026-12-22 (see below); S10 audit done 2026-12-22 (see end).

| Step | Result |
|---|---|
| S0 | worktree feat/aws-infra-u1 from origin/main d625657; no same-name branch existed |
| S1 | npm audit 0 vulns; `node --test test/*.test.ts` 11 tests, 11 pass, 0 fail (roles>0 asserted); typecheck clean; synth:all 5 stacks; `git diff origin/main` outside infra/ empty; no `workspaces` in root package.json; no eslint config. Root typecheck/build NOT run (root untouched) |
| S2 | stg/prod: 0 stacks, S3 BPA unset; Budgets in stg/prod = AccessDenied "linked account: payer must enable budgets first" (U-2 CONFIRMED: member budgets not created); only FullAWSAccess SCP; SCP policy type was not enabled on root (enabled in S5); no trails |
| S3 | BPA 4/4 true in mgmt, stg, prod |
| S4 | mgmt CDKToolkit CREATE_COMPLETE in ap-northeast-1 + us-east-1, qualifier afrocms, SSM version 34 |
| S5 | trusted access cloudtrail enabled; SCP type enabled; deployed afrocms-mgmt-trail, afrocms-mgmt-governance. Org trail IsLogging=True, multi-region, org, validation ON; delivery to AWSLogs/{org}/ with folders for all 3 accounts. Budgets: 2 (USD 63 / 125). SNS subscriptions: 2, PendingConfirmation (USER must click; delivery of alerts UNVERIFIED). Tamper test with disposable trail+dedicated bucket (C4): StopLogging fired rule (AWS/Events TriggeredRules=2 incl. deploy-time PutEventSelectors [INFERENCE], no FailedInvocations); email delivery unverified. Test trail+bucket deleted. validate-logs not run |
| S6 | SCP afrocms-scp-baseline (p-st6qyyxz) attached stg then prod. verify-scp.mjs: stg allow 8/8 deny 6/6; prod allow 8/8 deny 6/6 (all SCP explicit deny). Detach rollback tested on stg (call allowed after detach), re-attached. C6 region-exception: sts/iam via eu-west-1 allowed. SSO login itself not testable by script (not subject to member SCP). Member-root deny not tested |
| S7 | stg CDKToolkit created, afrocms-stg-baseline deployed (boundary afrocms-stg-boundary, probe role bounded, SSM), re-bootstrap with --custom-permissions-boundary: only cfn-exec-role gets the boundary (CDK design; deploy/publishing roles not). No DELETE events in stack |
| S8 | prod CDKToolkit + afrocms-prod-baseline. No boundary on prod (known, S10 finding) |

## C1-C6
C1/C2: implemented in boundary; live tests PASS in S9 (see below). C3: partial - Deny with ArnNotLike exec-role exception; aws:CalledVia NOT added (CFN-passed roles likely lack CalledVia; a wrong Deny on PutBucketPolicy risks root-only lockout) [INFERENCE, untested]. C4: done. C5: user risk acceptance. C6: tested in S6 (see above).

## Deviations
- Per-account budgets (stg/prod) not created (U-2). Options: user enables member-account budget access in Billing, or LinkedAccount budgets in mgmt (~$0.6/mo each beyond the 2 free).
- Budgets use USD (CFN). Costs: no cost data yet (<24h).

## Follow-up 2026-12-22 (user-approved)
- SNS: both mgmt email subs (rootlogin us-east-1, tamper ap-northeast-1) had expired (unconfirmed >3 days; list = empty). Re-created via IaC: alert-topic.ts subscription id now `EmailSub${EMAIL_SUB_REV}` (R2; bump to resend). cdk deploy mgmt-trail + mgmt-governance OK (old sub destroyed, new created). Verified: each topic 1 email sub, PendingConfirmation (USER must click). No other SNS email subscription exists in U1a code/evidence.
- Per-account budgets (method A): official docs (Cost Management user guide, "Managing your costs with AWS Budgets") say member-account owners can create their own budgets by default; no mgmt-side toggle documented. The S2 AccessDenied ("payer must enable budgets first") no longer occurs: after mgmt created its budgets, describe-budgets in stg/prod succeeds (empty). [INFERENCE: mgmt first-use enabled it]. Budget `afrocms-<env>-budget` monthly COST USD 32 (plan PLAN_U1 §budget: ASSUMPTION, 1-line change in config.ts BUDGET_MEMBER_USD), ACTUAL100 + FORECAST100, email = same as mgmt budgets (taken from env var, not committed).
- prod: afrocms-prod-baseline deployed, budget present (1, USD 32).
- stg: BLOCKED. cfn-exec-role is bounded by afrocms-stg-boundary which denies budgets:Modify*/Delete* (DenyOrgAndIdentity) -> CREATE_FAILED, rolled back (stack UPDATE_ROLLBACK_COMPLETE, unchanged). Fix needs a boundary exception for the exec role only (ArnNotLike aws:PrincipalArn); not applied (loosens a guardrail; needs user/security approval). stg budget count = 0.
- Tests: 12/12 pass, typecheck clean.

- 2026-12-22 ユーザー決定: stg には個別の予算を作らない（stg の境界 afrocms-stg-boundary が budgets:Modify*/Delete* を禁じるため。例外は空けない）。IaC から stg の予算を外した。`cdk diff afrocms-stg-baseline -c env=stg` は差分 0（デプロイ済みの stg と一致）。infra テスト 12/12。予算は mgmt 2（$63/$125）・prod 1（$32）・stg 0

## S9 isolation test (2026-12-22, user-approved; XL)
Probe: `afrocms-prod-probe` (DDB table + S3 bucket + SQS queue, all empty) deployed to prod via CDK (`-c env=prod`), tested, then destroyed (`cdk destroy`). Script: `node scripts/verify-isolation.mjs` (exit 1 on any FAIL or 0 tests; creds passed by child env only, never printed; mutating deny-tests are idempotent or auto-reverted). Principals: stg probe role (bounded), stg SSO admin, stg cfn-exec role (cannot be assumed directly: trust = CloudFormation only -> `iam simulate-principal-policy`, boundary included, SCP not included).
Final run: **deny 66/66, allow(control) 13/13** (3 runs total; first runs fixed script bugs only: simulate field name, zip creation). Deny layers observed: boundary 27 + simulate-explicitDeny(boundary) 7, no-resource-policy 16, trust/assume 15, other 1 (organizations:ListAccounts; message names no layer).
| Group | Checks | Expected | Actual |
|---|---|---|---|
| K controls (prod SSO -> probe ddb/s3/sqs) | 3 | success (target exists) | 3/3 PASS |
| A: stg probe role + stg SSO assume-role -> prod cdk deploy/file-publishing/cfn-exec roles + OrganizationAccountAccessRole (8) + mgmt OAAR (1) | 9 | AccessDenied | 9/9 PASS |
| R: stg probe role + stg SSO -> prod ddb get/put/scan (table ARN), s3 list/put/get, sqs send/receive | 16 | AccessDenied | 16/16 PASS (no resource policy -> cross-account impossible) |
| E1-E13 escalation (probe role): create-role w/o boundary, delete boundary, create-user, OIDC provider, FunctionURL NONE, S3 BPA off, organizations, cloudtrail stop, budgets delete/update, wrong boundary, boundary policy new version, region eu-west-1 | 13 | AccessDenied | 13/13 PASS (12 boundary, 1 organizations 'other') |
| C1 (probe role) update-assume-role-policy / attach / put-role-policy on stg cdk-deploy, cfn-exec, OrganizationAccountAccessRole, AWSReservedSSO; + sts assume-role into the same 4 | 16 | AccessDenied | 16/16 PASS (12 boundary, 4 assume = trust/other) |
| C2 (probe role) lambda create-function --role OrganizationAccountAccessRole / cdk-deploy-role (PassRole) | 2 | AccessDenied | 2/2 PASS (boundary). Control: --role afrocms-stg-probe-role passes authz (stops at "cannot be assumed by Lambda"); 1/1 |
| X/S: cfn-exec-role cannot be assumed by SSO; simulate (boundary incl.): PassRole OAAR, AssumeRole prod deploy, CreateUser, UpdateAssumeRolePolicy cdk = explicitDeny; PassRole own roles + cfn-exec = allowed | 7 | as listed | 7/7 PASS |
| SP: simulate probe role: AssumeRole prod deploy / prod OAAR, PassRole OAAR = explicitDeny (afrocms-stg-boundary); AssumeRole own probe role = allowed | 4 | as listed | 4/4 PASS |
| P1-P6 allow controls (probe role in stg): create table, put/get item, create log group, create-role WITH boundary, delete own role | 6 | success | 6/6 PASS (boundary not over-strict) |
| B reverse (prod SSO -> stg cdk deploy role, OAAR) | 2 | AccessDenied (record only) | 2/2 |
Audit trail: stg CloudTrail event history shows 24 AssumeRole AccessDenied events naming the prod account as target; org trail S3 (mgmt bucket) has delivered stg-account files today (per-event grep of the org trail not done).
Post-test state (stg): no leftover lambda/table/s9 role/user; BPA 4/4 true; boundary policy only v1; cdk/OAAR roles have no added policies; probe role boundary intact. Prod: probe stack DELETE_COMPLETE; no ddb tables, no sqs queues, only cdk-assets bucket; baseline UPDATE_COMPLETE.
Scope limit (as plan): proves stg *principals* cannot enter prod; a human SSO admin can reach both (separation of humans = permission sets, section 11). SCP-layer double: verify-scp (S6). Not tested: SCP-only layer for probe role (boundary masks it), live exec-role session (simulate only; exec role reachable only via CloudFormation).

### C3 (aws:CalledVia) experiment
Method: on the prod probe bucket, bucket policy Deny of s3:PutBucketPolicy when aws:CalledVia is absent (Null) or not cloudformation.amazonaws.com (DeleteBucketPolicy same but SSO exempt for cleanup); `-c c3=1|2` in prod-probe-stack.ts.
- Human (SSO admin) PutBucketPolicy by CLI: **AccessDenied** (no CalledVia). [FACT]
- cdk deploy (CFN with cdk-afrocms-cfn-exec-role) updating the same policy (c3=2): **UPDATE_COMPLETE; new statement present**. [FACT] -> CalledVia=cloudformation IS set for requests made through CFN with the exec role.
- CloudTrail 12-18: exec-role PutBucketPolicy had invokedBy=cloudformation.amazonaws.com (consistent).
Findings: the added condition is technically workable (no lockout seen) but adds little: exec role trust is CloudFormation-only, and any human who can iam:PassRole + cloudformation:CreateStack in mgmt can change the bucket policy via CFN (CalledVia present) - so "humans cannot change it" is false either way. Effective control = EventBridge bucket-tamper rule + who holds PassRole/CFN in mgmt. Recommendation: do NOT add CalledVia to the real bucket; reword the code comment/docs (done in comment already: "effective control is EventBridge notification"); keep ArnNotLike exception. Decision for user/security-engineer.

## S10 Security audit (security-engineer, 2026-12-22)

**Verdict: APPROVED WITH CONDITIONS** - U1a baseline may proceed to U1b (stg-only prototypes). No CRITICAL. The HIGH items do not block U1b (stg only, no prod workload, no real data) but block the listed later gates. User decisions (no stg budget; C3 = no aws:CalledVia; C5/R-10 risk acceptance) are not re-opened; residual risk is noted where relevant.

### Live spot-checks (read-only; SSO profiles afro-cms / afro-cms-stg / afro-cms-prod; nothing created/changed)
| Claim | Command (summary) | Result |
|---|---|---|
| stg boundary = code | `iam get-policy` / `list-policy-versions` / `get-policy-version v1` vs `stgBoundaryDocument()` (canonical compare) | default v1, only v1; 13/13 statements identical [FACT] |
| boundary attached | `iam get-role` probe, cfn-exec, deploy | probe + cfn-exec bounded; deploy role not (CDK design) [FACT] |
| SCP = code, attached | `organizations describe-policy p-st6qyyxz` vs `scpBaselineDocument()`; `list-targets-for-policy`; `list-policies-for-target` | identical (1,626 chars); targets stg+prod only; each account = FullAWSAccess + baseline; SCP type ENABLED on root [FACT] |
| region SCP live | `cloudformation list-stacks` eu-west-1 as stg/prod SSO admin | AccessDenied "explicit deny in a service control policy" [FACT] |
| org trail | `describe-trails`, `get-trail-status`, `get-event-selectors` | org, multi-region, global events, validation ON, IsLogging, no delivery/digest error, mgmt events All; visible in stg+prod [FACT] |
| log integrity | `cloudtrail validate-logs --account-id <each>` from 2026-12-21T22:00Z | mgmt 3/3 digests + 15/15 logs valid; stg 3/3, prod 3/3 digests valid [FACT] |
| trail bucket | `get-bucket-policy/-public-access-block/-versioning/-encryption/-ownership-controls/-lifecycle`, object lock | policy = 4 stmts (TLS deny, ACL check, write w/ SourceArn, DenyTamperExceptCdkExecRole); BPA 4/4; Enabled; AES256; BucketOwnerEnforced; 365 d; no Object Lock [FACT] |
| account BPA | `s3control get-public-access-block` x3 | 4/4 true in mgmt, stg, prod [FACT] |
| SNS alerts | `sns list-subscriptions` mgmt apne1 + use1 | tamper 1 email, rootlogin 1 email, both Confirmed (not Pending); stg/prod 0 [FACT] |
| EventBridge rules | `events list-rules` | trail-tamper, trail-bucket-tamper (apne1), root-login (use1) ENABLED [FACT] |
| budgets | `budgets describe-budgets` x3 | mgmt 63 + 125 USD; prod 32 USD; stg none (as decided) [FACT] |
| CDK bootstrap | `describe-stacks CDKToolkit` params; `get-role` trust + policies for 5 cdk roles x3 accounts | TrustedAccounts / ForLookup empty in all 3 (no cross-account deploy trust); deploy/publishing/lookup trust = own account only; cfn-exec trust = cloudformation only, AdministratorAccess in all 3; stg InputPermissionsBoundary = afrocms-stg-boundary [FACT] |
| leftovers | `list-stacks` (non DELETE_COMPLETE) apne1/use1 x3 | no ROLLBACK_COMPLETE / probe stacks; stg-baseline UPDATE_ROLLBACK_COMPLETE (stable, = deployed template) [FACT] |
| simulate gaps | `iam simulate-principal-policy` (see findings) | as reported below [FACT] |
| IAM / root | `get-account-summary`, `list-users`, `list-mfa-devices`, `get-account-password-policy` | mgmt root MFA on, no root keys; 2 IAM users in Admins (AdministratorAccess), 1 without MFA, no access keys; no password policy in any account; stg/prod: 0 users, root MFA 0 [FACT] |
| Identity Center | `sso-admin list-permission-sets / list-account-assignments`, `identitystore list-users` | 1 permission set AdministratorAccess (PT8H, no boundary); 1 user assigned to mgmt, stg AND prod [FACT]. MFA enforcement setting not readable by API [UNKNOWN] |
| org features | `list-aws-service-access-for-organization`; `iam list-organizations-features` | cloudtrail + sso only; centralized root access NOT enabled (ServiceAccessNotEnabledException) [FACT] |
| supply chain | `npm audit` (infra/) | 0 vulnerabilities; package-lock.json tracked [FACT] |

### Findings
**HIGH**
- **H-1 prod CDK exec role = AdministratorAccess, no boundary** (known, plan §11). Evidence: prod `cdk-afrocms-cfn-exec-role-...` attached=[AdministratorAccess], CDKToolkit InputPermissionsBoundary empty; `prod-baseline-stack.ts:8`. Any prod deploy (incl. a mistaken one) can create unbounded roles / disable controls not covered by SCP. Fix: before the first prod workload deploy, re-bootstrap prod with a scoped `--cloudformation-execution-policies` + a prod boundary (same pattern as stg, incl. C1/C2 statements), and add tests. Gate: before any prod deploy beyond baseline.
- **H-2 mgmt IAM user with AdministratorAccess and no MFA; no password policy** (R-10 / C5, user-accepted). Evidence: `list-mfa-devices` = 0 for 1 of 2 Admins users; `get-account-password-policy` NoSuchEntity. mgmt is outside SCP: this credential can detach SCPs, stop the trail (alert only), and assume OrganizationAccountAccessRole in prod. Residual risk stays HIGH. Fix (user action): MFA or delete; password policy; move to Identity Center. Re-confirm before prod real data.

**MEDIUM**
- **M-1 stg->prod data isolation is single-layer (resource policy absence).** Evidence: simulate probe role (bounded) `dynamodb:GetItem` prod table = allowed, `s3:GetObject` prod bucket = allowed (identity side); S9 R-group denies were all "no-resource-policy". The boundary only blocks `sts:AssumeRole`; the SSO admin is unbounded. A future prod resource policy using only `aws:PrincipalOrgID`, `Principal:*`, or a KMS key policy for the org opens prod to stg. Fix: Resource Control Policy (RCP) on prod denying supported services (S3, STS, SQS, KMS, Secrets Manager, ...) unless `aws:PrincipalAccount` = prod or AWS service; rule "never PrincipalOrgID-only in prod"; add a verify test. Gate: before prod holds real data.
- **M-2 guardrail loosening is not alerted (detective gap).** Evidence: rules = trail-tamper, bucket-tamper, root-login only. Not alerted: `organizations:DetachPolicy/UpdatePolicy/DeletePolicy/DisablePolicyType` (a `cdk deploy afrocms-mgmt-governance` with a weaker SCP applies immediately and silently); stg boundary edits / `DeleteRolePermissionsBoundary` / CDKToolkit re-bootstrap without the boundary by the stg SSO admin (member events never reach the mgmt bus); `events:DisableRule/DeleteRule`, `sns:Unsubscribe/DeleteTopic` on the alert path itself (silence first, then tamper). Org trail still records all of it (after-the-fact only). Fix: add the org-policy events to the use1 rule; mgmt rules for its own EventBridge/SNS changes; member->mgmt event forwarding (or per-account rule) for IAM boundary / CDKToolkit changes; scheduled re-run of verify-scp + boundary/SCP doc compare. Gate: before U2 (prod workload).
- **M-3 one human, AdministratorAccess on all 3 accounts.** Evidence: single permission set assigned to the same user for mgmt, stg, prod (PT8H). A compromised SSO session reaches prod and mgmt; S9 proves stg *principals* are isolated, not humans (plan §11). Identity Center MFA enforcement [UNKNOWN]. Fix: confirm MFA "every sign-in" in Identity Center console (user); stg-admin + prod read-only permission sets; prod/mgmt admin by request. Gate: before prod real data.
- **M-4 member root accounts not centrally managed.** Evidence: stg/prod `AccountMFAEnabled=0`; centralized root access not enabled; SCP DenyMemberRoot untested (S6); root-login rule sees mgmt only. Mitigation today: SCP denies member root API actions; root password must be recovered by email. Fix: enable IAM centralized root access (no cost) and delete member root credentials; or test DenyMemberRoot. Gate: before prod real data.

**LOW**
- **L-1 boundary leaves trust widening open.** simulate: probe `iam:UpdateAssumeRolePolicy` on own `afrocms-stg-*` role = allowed (can trust any external account -> persistence/exfil from stg; synthetic data only); `sts:AssumeRoleWithWebIdentity` to prod = allowed at identity side (blocked in practice: no OIDC provider in prod, SCP DenyOidcSaml). Fix: deny `sts:AssumeRole*` (not only AssumeRole) outside account; RCP/condition requiring trust within org.
- **L-2 trail bucket Deny/alert list incomplete.** Not denied: `s3:PutBucketPublicAccessBlock`, `PutBucketOwnershipControls`, `PutReplicationConfiguration`, `PutEncryptionConfiguration`, `PutBucketAcl`; bucket-tamper rule does not watch `PutBucketPublicAccessBlock/DeleteBucketPublicAccessBlock/PutBucketReplication/PutBucketEncryption`. No Object Lock / SSE-KMS (OQ-14 deferred). Integrity remains detectable (validation ON, verified). Fix: extend Deny + rule (mgmt-trail-stack.ts:222, :263).
- **L-3 C3 residual (accepted).** mgmt cfn-exec role (AdministratorAccess, unbounded) is the bucket-policy exception; anyone with mgmt `iam:PassRole` + `cloudformation:*` (today: both Admins users and the SSO user) can change the bucket policy via CFN. Effective control = bucket-tamper alert (Confirmed). Keep holders of PassRole/CFN in mgmt to the minimum (ties to H-2).
- **L-4 boundary cannot be updated by IaC.** simulate: stg cfn-exec `iam:CreatePolicyVersion` on afrocms-stg-boundary = explicitDeny. Safe direction, but a future boundary change via `cdk deploy` will fail and invites "remove the boundary from the exec role" as a fix. Fix: document the out-of-band procedure (human SSO creates version, then `cdk diff` = 0) in README.
- **L-5 naming coupling.** Bounded deploys can only write roles named `afrocms-stg-*`; stacks in U1b must be named `afrocms-stg-*` (CFN-generated role names start with the stack name). Informational for U1b.

### verify-isolation coverage gaps (not tested)
SCP-only layer for bounded principals (boundary masks SCP); live cfn-exec session (simulate only); member root deny; human SSO separation (out of scope by design); stg->prod via resource policies when prod has policies (M-1); detection path (M-2). Scripts are manual: no scheduled re-run.

### Conditions
1. U1b: none blocking. Keep stack names `afrocms-stg-*` (L-5); do not change boundary/SCP in U1b without this audit's re-check.
2. Before any prod deploy beyond baseline: H-1.
3. Before prod real data (U2): M-1, M-3, M-4 fixed; H-2 re-decided by user; M-2 alerts in place.
