# DEPENDENCY_REVIEW: AWS SDK for JavaScript v3 (backend/ only)

Approval: lead-architect pre-approval (conditional, 2026-12-23): official `@aws-sdk/*` only, exact pins, ONE version across packages, `backend/` only, needed packages only, prefer the Node 22 Lambda runtime-provided SDK (no bundler). Plan 6.1.

| Package | Version | Section | License [FACT: npm view 2026-12-23] | Used by |
|---|---|---|---|---|
| @aws-sdk/client-dynamodb | 3.1196.0 | devDependencies | Apache-2.0 | DynamoDB adapter (TxPort, counter store) |
| @aws-sdk/lib-dynamodb | 3.1196.0 | devDependencies | Apache-2.0 | Document client (marshalling) |
| @aws-sdk/client-cognito-identity-provider | 3.1196.0 | devDependencies | Apache-2.0 | Admin* calls (login lock, invite revoke) |
| @aws-sdk/client-sesv2 | 3.1196.0 | devDependencies | Apache-2.0 | invite / lock notice mail (SES sandbox on stg, Q-028) |
| @aws-sdk/client-lambda | 3.1196.0 | devDependencies | Apache-2.0 | invoke the sts-broker Lambda |

NOT added: client-sts (the broker Lambda owns STS), any bundler, any non-AWS runtime package.

## 10 items
1. Necessity: DynamoDB / Cognito / SES / Lambda are the target platform; no alternative without the SDK (a hand-rolled SigV4 client is worse).
2. Existing deps: none (backend had zero runtime deps).
3. Official AWS package, Apache-2.0, widely used; maintained.
4. `npm audit` (backend/, 2026-12-23): 0 vulnerabilities. Transitive: 34 packages added (all @aws-sdk/*, @smithy/*, bowser, fast-xml-*, tslib, uuid-free); installed with `--ignore-scripts`.
5. Not in any client bundle (backend/ is not imported by src/ or the Vite build).
6. devDependencies only: at deploy the Node 22 Lambda runtime provides the SDK (no bundler, no node_modules in the zip). Pins here are for types and tests.
7. Feature flag / rollback: adapters sit behind ports (TxPort, CounterStore, CognitoAdminPort, MailerPort, BrokerClient); removing the SDK only removes `adapters/`.
8. Lock-in: accepted (migration target is AWS, D-22).
9. Cost: 0.
10. Version skew risk: the runtime-provided SDK minor differs from 3.1196.0 [UNKNOWN: the exact runtime version is shown only by running the one-line probe from the Lambda docs in stg; platform-engineer to measure and report]. Adapters use only long-stable commands (TransactWriteItems, GetItem, UpdateItem, Admin* auth, SendEmail, Invoke). If the runtime version is too old to run them, STOP and ask (alternative would be a Lambda layer or bundling: needs approval).

Single-version check: `npm ls @aws-sdk/client-dynamodb` shows 3.1196.0 deduped everywhere.
