# DEPENDENCY_REVIEW: AWS SDK for JavaScript v3 (backend/ only)

Approval: lead-architect pre-approval (conditional, 2026-12-23): official `@aws-sdk/*` only, exact pins, ONE version across packages, `backend/` only, needed packages only, prefer the Node 22 Lambda runtime-provided SDK (no bundler). Plan 6.1.

| Package | Version | Section | License [FACT: npm view 2026-12-23] | Used by |
|---|---|---|---|---|
| @aws-sdk/client-dynamodb | 3.1105.0 | devDependencies | Apache-2.0 | DynamoDB adapter (TxPort, counter store) |
| @aws-sdk/lib-dynamodb | 3.1105.0 | devDependencies | Apache-2.0 | Document client (marshalling) |
| @aws-sdk/client-cognito-identity-provider | 3.1105.0 | devDependencies | Apache-2.0 | Admin* calls (login lock, invite revoke) |
| @aws-sdk/client-sesv2 | 3.1105.0 | devDependencies | Apache-2.0 | invite / lock notice mail (SES sandbox on stg, Q-028) |
| @aws-sdk/client-lambda | 3.1105.0 | devDependencies | Apache-2.0 | invoke the sts-broker Lambda |
| @aws-sdk/client-sfn | 3.1105.0 | devDependencies | Apache-2.0 | StartExecution of the diagnosis flow (lead approval 2026-12-24; same conditions: exact pin, runtime-provided, backend/ only) |

NOT added: client-sts (the broker Lambda owns STS), any bundler, any non-AWS runtime package.

## 10 items
1. Necessity: DynamoDB / Cognito / SES / Lambda are the target platform; no alternative without the SDK (a hand-rolled SigV4 client is worse).
2. Existing deps: none (backend had zero runtime deps).
3. Official AWS package, Apache-2.0, widely used; maintained.
4. `npm audit` (backend/, 2026-12-23): 0 vulnerabilities. Transitive: 34 packages added (all @aws-sdk/* and @smithy/* plus a few small helpers); installed with `--ignore-scripts`.
5. Not in any client bundle (backend/ is not imported by src/ or the Vite build).
6. devDependencies only: at deploy the Node 22 Lambda runtime provides the SDK (no bundler, no node_modules in the zip). Pins here are for types and tests.
7. Feature flag / rollback: adapters sit behind ports (TxPort, CounterStore, CognitoAdminPort, MailerPort, BrokerClient); removing the SDK only removes `adapters/`.
8. Lock-in: accepted (migration target is AWS, D-22).
9. Cost: 0.
10. Version skew: RESOLVED 2026-12-23. [FACT: platform-engineer stg probe, infra c4ec93e] the Lambda nodejs22 runtime provides @aws-sdk/* 3.1105.0 for every package used here (dynamodb, lib-dynamodb, cognito-idp, sesv2, lambda, sts, s3, s3-request-presigner, sqs, scheduler). Lead decision: devDependencies are pinned to the SAME exact version (types and tests match what runs; no bundler). Note: @aws-sdk/util-dynamodb (transitive of lib-dynamodb) has its own numbering (3.996.x); that is normal.

Single-version check: `npm ls @aws-sdk/client-dynamodb` shows 3.1105.0 deduped everywhere.

## Runtime-provided version (how to re-check)
The runtime SDK changes when AWS rolls the nodejs22 runtime. Re-check on every runtime update notice and before each release: in stg, invoke a probe Lambda (nodejs22) that prints `require('@aws-sdk/client-dynamodb/package.json').version` (and the other packages above), or read the runtime's published SDK version in the Lambda docs. If it differs from the pins: update all pins to the new exact value together (one version), `npm install --ignore-scripts`, `npm audit`, `npm run check`. Last checked: 2026-12-23 = 3.1105.0. `npm audit` after the re-pin: 0 vulnerabilities.

## U3c addendum (client-s3, s3-request-presigner) — integration 2026-12-23
| @aws-sdk/client-s3 | 3.1105.0 | devDependencies | Apache-2.0 | CMS object store (assets, uploads, dry-run output). lead-approved 2026-12-23 |
| @aws-sdk/s3-request-presigner | 3.1105.0 | devDependencies | Apache-2.0 | presigned PUT/GET. lead-approved 2026-12-23 |

Same 10-item answers as above. Runtime presence in Node 22 Lambda confirmed by stg probe (platform-engineer, infra c4ec93e): both present at 3.1105.0. client-sqs approved by lead (plan skeleton) but not yet installed; CmsQueue uses async Lambda invoke until switched. sharp NOT approved (U3e decision).

client-sfn (2026-12-24): the runtime-provided version of `@aws-sdk/client-sfn` must be probed in stg like the others (item 10) before the first prod release; the pin follows the same single exact version.

## U3e addendum (render Lambda: puppeteer-core, @sparticuz/chromium, sharp) — lead-approved 2026-12-24
| Package | Version (exact) | Section | License | Used by |
|---|---|---|---|---|
| puppeteer-core | 26.1.0 | dependencies | Apache-2.0 | drives the headless Chromium (render Lambda only) |
| sharp | 0.35.6 | dependencies | Apache-2.0 (libvips LGPL-3, prebuilt linux-arm64) | CMS image re-encode (image function), screenshot resize (render Lambda) |
| @sparticuz/chromium | 158.0.1 | devDependencies | MIT | JS loader + launch args only. The Chromium BINARY comes from the arm64 Lambda layer (GitHub release chromium-v158.0.1-layer.arm64.zip, 70 MB); at runtime the module is imported from the layer (`/opt/nodejs/node_modules`) when not in the zip |

Same pins as Firebase functions/package.json (puppeteer-core, chromium, sharp). Install with `--ignore-scripts`; the zip is built for linux-arm64 (sharp optional binaries). `npm audit` (backend/, 2026-12-24): 0 vulnerabilities. puppeteer-core / chromium are loaded only by the render Lambda; sharp is loaded by the render Lambda AND the image function (`src/lambda/image.ts`). No other Lambda imports `src/jobs/render/renderer.ts` / `images.ts`; not in any client bundle. Rollback: unset IMAGE_FUNCTION_NAME (cms image finalize returns 503 FEATURE_OFF again). Cost: Lambda 2048 MB arm64, spike measured < $1 per 1k renders. Spike: afro-cms-demo `spike/aws-u3e-chromium`.

**VPC (security ruling 2026-12-24, review U3e):** render function outside a VPC is acceptable while it has no caller. BEFORE the render caller is wired (part 2) it must run in an isolated subnet with NO NAT / no endpoints / no egress SG rule, with fonts bundled (RENDER_FONT_DIR, allow-list empty) and reserved concurrency set (security C1-C3). The image function decodes untrusted uploads: magic bytes (PNG/JPEG/WebP) are checked before sharp and no tenant credential is cached across invocations (SEC-M3).
