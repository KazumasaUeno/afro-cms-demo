# U1a evidence (2026-12-18). Values/emails/creds redacted. S9 done 2026-12-22 (see below); S10 audit not done.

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
