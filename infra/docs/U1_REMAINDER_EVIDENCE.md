# U1 remainder evidence (2026-12-22) - CDK infra, stg deployed, prod synth only

Branch feat/aws-infra-u1. Write scope infra/** only. No secret/e-mail values stored. Existing guardrails (SCP, boundaries, baseline, budgets) untouched.

## Stacks (stg 226609361066; CREATE/UPDATE_COMPLETE, deployed with `cdk deploy -c env=stg`)
| Stack | Region | Result | New in this slice |
|---|---|---|---|
| afrocms-stg-data | ap-northeast-1 | UPDATE_COMPLETE | resource policies on cms-audit / cms-form-access; forms bucket (`afrocms-stg-forms-...-apne1`, CMK, BPA, versioned); break-glass in KMS use list |
| afrocms-stg-access | ap-northeast-1 | UPDATE_COMPLETE | break-glass role + 2 EventBridge alarm rules; migration-writer reconciled |
| afrocms-stg-auth | ap-northeast-1 | UPDATE_COMPLETE | exports app client id (no resource change) |
| afrocms-stg-platform | ap-northeast-1 | no changes | - |
| afrocms-stg-edge (NEW) | us-east-1 | CREATE_COMPLETE | 2 CloudFront (CMS D-32, frame D-34; RETAIN, default *.cloudfront.net, OAC), 2 private buckets (RETAIN), WebACL (CLOUDFRONT, COUNT) + form-intake WebACL placeholder (unattached) |
| afrocms-stg-api (NEW) | ap-northeast-1 | CREATE_COMPLETE | HTTP API, Cognito JWT authorizer, `GET /v1/health` only, api-health Lambda (1 fn = 1 role), throttle 50/100, access log, 5xx alarm |
us-east-1 in stg was bootstrapped for this (CDKToolkit, qualifier afrocms, boundary afrocms-stg-boundary, exec policy AdministratorAccess = same as Tokyo). prod us-east-1 NOT bootstrapped.
prod: edge/api/data/access synth only (`includeProdApp`), no prod deploy.

## Tests
`npm test`: 52/52 (42 existing kept + 10 new in test/u1_edge.test.ts); `npx tsc -p tsconfig.json`: clean; `npm run synth:all`: 17 stacks OK. synth.test stack count 9 -> 11 (edge, api added). Existing assertions changed (reviewed, tightened not weakened): KMS use-list length 5 -> KEY_USERS (6, incl. break-glass); migration role must now ALSO carry the BatchWriteItem Deny on append-only tables and have no BatchWrite Allow on them; PARTS includes `api`.
Not done: mutation check of the new tests (deliberately break a rule).

## Live checks in stg [FACT, commands run]
- CloudFront (both): 200 on `/`, SPA fallback `/some/route` 200, http->https 301; cms has X-Frame-Options DENY, frame does not (iframe embed); HSTS/nosniff/referrer present; direct S3 URL anonymous = 403 (OAC only); WebACL attached to both. Placeholder index.html uploaded to both buckets (stg only; harmless).
- HTTP API: no token 401, bogus JWT 401, unknown route 404. A VALID token path is NOT verified (no Cognito user exists; U3a).
- Table resource policy (SSO AdministratorAccess): UpdateItem / DeleteItem / BatchWriteItem(Delete) on audit+form-access = AccessDenied; DeleteResourcePolicy = AccessDenied. PutResourcePolicy not probed (a success would overwrite the policy).
- migration-writer (assumed from SSO): BatchWriteItem Put on cms-main OK; BatchWriteItem on cms-audit (Delete AND Put) = AccessDenied; Scan = AccessDenied. Item written was removed via break-glass.
- break-glass (assumed from SSO): Scan main OK, Scan audit OK, PutItem audit = AccessDenied. EventBridge rules `...-break-glass-assumed` TriggeredRules=2, `...-break-glass-used`=4 within minutes. SNS e-mail delivery NOT observable (subscription still PendingConfirmation; user must click).
- Admin cannot Decrypt the data key (review #3) - confirmed incidentally when SSO admin tried to delete a main item.

## Decisions / reconciliations
1. REQ-AWS-803 vs U6 bulk load [SAFE ASSUMPTION]: append-only tables take PutItem only for the migration role (BatchWriteItem denied for everyone, incl. via table resource policy), because IAM cannot restrict a batch to PutRequest (S5 F-5.1). Bulk (BatchWriteItem) only on cms-main. If audit volume makes 1-by-1 too slow in U6, revisit (needs a resource-policy exception = user/security decision).
2. Table resource policy: Deny Update/Delete/BatchWrite/PartiQL write for Principal * (admins too) + Deny Put/DeleteResourcePolicy except the CDK cfn-exec role. Lock-out recovery = CloudFormation. Not applied to cms-main (no design requirement found).
3. CloudTrail data events on the forms bucket: member-account SCP `DenyTrailTamper` denies cloudtrail:PutEventSelectors/Update*, so a member trail cannot do it. Implemented as advanced event selectors on the ORG trail (mgmt-trail-stack: Management + S3 data for the two forms buckets only). **Code + synth test only; NOT deployed (mgmt account = guardrail). Needs lead/user approval to deploy afrocms-mgmt-trail.** Until then forms-bucket data events are not recorded.
4. Break-glass alarm: EventBridge (management events, ap-northeast-1) on AssumeRole of the role + any API call by its session. Gap [UNKNOWN]: events for global-endpoint STS calls land in us-east-1 and would not match this rule.
5. STS broker = `afrocms-{env}-fn-sts-broker` (FN.stsBroker). Global-credential assumers = api-identity, api-admin (lead SAFE ASSUMPTION kept). Pinned by test (literal names).
6. Edge: buckets live in us-east-1 with the distributions (avoids cross-region references; contents are public static files). No CloudFront/WAF alarms (alarm topic is ap-northeast-1; cross-region alarm needs a second topic + e-mail confirmation) - gap. Default CloudFront certificate => minimum TLS is CloudFront's default (TLSv1); fixed only with a custom domain (D-32 later). No CSP header (CSP is a meta tag in the app).
7. HTTP API cannot take WAF (REQ-AWS-205 decision); protection = JWT + stage throttle. CORS not set (needs final CMS origin; add in U2). Execute-api default endpoint stays enabled.
8. Form-intake WAF = unattached CLOUDFRONT ACL with one IP rate rule (100/5min, COUNT, [TARGET]); attach in U3f.
9. T_switch still placeholder (2027-02-28) - prod deploy still blocked by build guard.

## Cognito immutable / hard-to-change settings (NOT changed; stg live values via describe-user-pool)
| Setting | Current | Changeable later? | Cost of changing |
|---|---|---|---|
| Sign-in: username (case-insensitive), no email/phone alias, no auto-verified attrs | username only; `UsernameAttributes` null | **No** (set at creation) | New pool: every `sub` changes -> all DynamoDB USER#/membership keys, tokens, tenant tags must be remapped; users re-enrolled (TOTP re-registration). Do before any real user |
| Schema attributes (required `sub` only; custom attrs none) | default | Required-ness/type of existing attrs: **No**; adding custom attrs: yes (never removable) | Same as above if a standard attr must become required |
| Password policy | min 12, upper+lower+digit+symbol, temp pw 7 d | Yes (update-user-pool), applies to next password set | Cheap. Existing passwords not re-validated |
| Refresh token validity | 30 d (client setting) | Yes (client update) | Cheap; only new tokens |
| Access/ID token validity | 15 min | Yes | Cheap |
| MFA | OPTIONAL, TOTP only (SMS off) | OPTIONAL<->ON switchable; TOTP users stay | Cheap; do not set pool MFA ON (design enforces in API) |
| Account recovery | admin_only | Yes | Cheap; but AC-205-b (self reset) conflicts - decide in U3a |
| Self sign-up off / admin-create only | on | Yes | Cheap |
| Feature plan | ESSENTIALS | Up/down possible | Plus adds per-MAU cost (D-35 chose not to) |
| Deletion protection | INACTIVE in stg, ACTIVE in prod | Yes | - |
| Pool replacement (any "No" above) | - | - | stg: low (no users). prod: user migration (Lambda migrate-user or re-invite all) - high; so settle the "No" rows before first prod user |
Needs user/security decision: confirm username-only (vs email as username) and that no standard attribute must become required (e.g. email for notifications) before prod pool creation.

## Cost additions (rough monthly USD, estimates not measured; stg; prod same again if deployed)
WAF: 2 ACLs x $5 + 3 rules x $1 = $13 (+$0.60/M requests, ~0). CloudFront: ~$0 at low traffic (no fixed fee; free tier 1 TB). HTTP API ~$0 (idle). S3/log groups/alarms (2 new + per-fn) ~$0.5. EventBridge rules free. Bootstrap us-east-1 ~$0. Total ~ $13-14 per environment. Biggest lever: form-intake ACL ($6) is an unattached placeholder - delete it if U3f is far off. Org-trail S3 data events (when deployed): $0.10 per 100k events on forms buckets only.

## Residue / notes
- index.html placeholder objects in both stg web buckets. CloudFront + web buckets are RETAIN (stack deletion leaves them; term. protection on edge both envs).
- Deploys need AFROCMS_ALERT_EMAIL set each time (else subscription removed); used the existing subscription endpoint read via CLI in-process, not stored.

## Addendum (USER decisions 12-22, relayed by lead)
1. [DECISION USER] afrocms-mgmt-trail deploy approved. cdk diff: only `AWS::CloudTrail::Trail` in-place change (EventSelectors -> AdvancedEventSelectors: Management + S3 data on the two forms buckets); no replacement/deletion. (First diff with the stg e-mail showed an SNS subscription replacement; discarded - deployed with the existing mgmt endpoint so the subscription is unchanged.) Deployed UPDATE_COMPLETE; `IsLogging=true`, selectors `management`, `forms-s3-data` present.
2. [DECISION USER] Cognito stays username-only, no required email attribute (immutable rows above are accepted as-is).
3. [DECISION USER] Unattached form-intake WAF ACL removed from code (U3f recreates). stg-edge redeployed; CLOUDFRONT ACLs in stg now = `afrocms-stg-web-acl` only. Cost -$6/mo. Tests 52/52, tsc clean (form-intake test asserts absence).
5. [FACT] Org trail data events: PutObject on afrocms-stg-forms (one denied by KMS, one successful) both appear in the mgmt trail bucket (stg account CloudTrail logs, ~5 min delay). Test object `u1check/f.txt` left in stg forms bucket (versioned).

## Batch: U2 security review (lead ruling 1: global feeds via Streams projection Lambda)
- GLOBAL_KEY_PATTERNS now = backend keys.ts (bdf1950) order/values: USER INVITE SITEKEY ORG DOMAIN EMAIL PROJ IDEM `#*` + PROJECTS APPROVALS EXPIRY (ORG#* kept: org info + form-access use it). Pinned by test. access-patterns: company project list GSI1 = `T#{org}#PROJECTS`, scope tenant.
- Role `afrocms-{env}-fn-projection` (own role, boundary, NOT via STS broker, not in GLOBAL_ASSUMERS): Allow Put/Delete on cms-main (+index) only with LeadingKeys hard form [PROJ#*, USER#*]; explicit Deny dynamodb:* on T#*; KMS ViaService; logs. No Streams read, no event source mapping yet (added with the code). In KMS use list. stg deployed (data, access UPDATE_COMPLETE); boundary attached (live).
- Tests 54/54, tsc clean.
