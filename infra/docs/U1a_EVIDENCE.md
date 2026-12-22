# U1a evidence (2026-12-18). Values/emails/creds redacted. Stopped by user request after S8; S9/S10 NOT done.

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
C1/C2: implemented in boundary (synth-tested); live tests NOT run (S9 not done). C3: partial - Deny with ArnNotLike exec-role exception; aws:CalledVia NOT added (CFN-passed roles likely lack CalledVia; a wrong Deny on PutBucketPolicy risks root-only lockout) [INFERENCE, untested]. C4: done. C5: user risk acceptance. C6: tested in S6 (see above).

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
