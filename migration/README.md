# migration/ -- Firebase -> AWS migration tools (F1 + F4)

See PLAN_FIREBASE_PREP.md (AIDevelopmentTeam repo, docs/apps/afro-cms/aws-migration). Node >= 22.6, TypeScript run with `--experimental-strip-types` (no build step).

## F1: inventory + export (READ ONLY against Firebase)
- `npm run inventory -- --project <id> [--confirm-prod] [--bucket <src bucket>] [--no-auth] [--out file.json]` -> aggregates only (templates, counts, sizes, type counts, duplicate counts).
- `npm run export -- --project <id> --to gs://<export-bucket>/<prefix> [--confirm-prod]` -> typed JSONL + Storage objects + auth users + manifest.json (sha256). Emulator only: `--to dir:<path>`.
- Tests: `npm test` (fakes) and `npm run test:emulator` (real firebase-admin against the Firestore/Auth/Storage emulators via `emulators:exec --project demo-afro-cms-migration`).
- `npm run typecheck` (tsc --noEmit; `erasableSyntaxOnly` so it stays compatible with `--experimental-strip-types`: no enums, no parameter properties).

## F4: transform / load / reconcile / chain-check / delete
Input is an F1 export (manifest + typed JSONL + storage + auth). Every file is checked against the manifest sha256 before use. `RUN_ID` = `run-` + first 16 hex of the manifest sha256 (a different export cannot reuse a run).

```
# every AWS command also needs --env stg|prod (code-level map in src/aws.ts; TODO placeholders = closed until filled and reviewed); --env prod additionally needs --confirm-prod (checked before any AWS call)
# gs:// sources (real data) also need MIGRATION_RUNTIME=cloud and --real-data; a gs:// source needs --export-config with exportBuckets
npm run migrate -- transform   --from dir:<export dir> | gs://<bucket>/<prefix> [--as-of <ISO>] [--org AFRO]
npm run migrate -- load        --from ... --config allowlist.json [--apply]      # dry-run unless --apply
npm run migrate -- reconcile   --from ... --config allowlist.json                # items, inverse sha256, S3, old uid 0, expiry, approval chain, studioUsage sums
npm run migrate -- chain-check --from ... [--config allowlist.json]              # source only, or source vs migrated cms-audit originals
npm run migrate -- delete      --run-id run-... --config allowlist.json [--apply] # dry-run unless --apply
```
Exit code 0 = ok, 2 = blocked/mismatch (UNMAPPED, transform errors, reconcile failures), 1 = usage/guard error. Output is counts and codes only (no ids, emails, item bodies).

### Safety
- `load` and `delete` are dry-run by default; nothing is written without `--apply`. `delete` also needs `--run-id` and an allowlist (fails closed on anything missing, unreadable, or a `T_switch` record).
- AWS allowlist = JSON file `{accountId, region, mainTable, auditTable, dataBucket, migrationBucket}`: exact names, no wildcards. Account comes from `sts:GetCallerIdentity`, region from the resolved client config, never from a profile name. Mismatch -> stop before any read or write.
- Load order: guard -> RUN_ID check -> UNMAPPED / transform errors (incl. `KEY_COLLISION`, `EMAIL_*`) stop here, before any AWS write -> T_switch check -> empty-target check (I-3) -> run record to the migration bucket -> items -> S3 objects.
- `delete` removes only keys listed in the run record and only items with `mig_run = RUN_ID` (conditional delete).
- `dir:` exports are accepted only for emulator/synthetic data (manifest project `demo-*`). **Real-data F4 must run in the cloud, not on this PC** (PLAN 9.5: no personal data on the PC; execution place decided after U1, NEED CONFIRMATION).
- Keys are `src/keys.ts` = `PROVISIONAL` until the U1 table review.
- Nothing here has been run against real AWS or real Firebase data. Tests use fakes, `aws-sdk-client-mock` and the emulator only.

### Security conditions (audit aff750c)
- `--env` selects a code-level target map; the `--config` file must equal it exactly and STS identity is checked against the map. Prod/stg are closed (TODO values) until filled and reviewed.
- Run record pins org, asOf, TRANSFORM_VERSION (src/transform.ts; bump by hand when transform rules change) and the sha256 of the output key set. A resume with any difference is refused before writing.
- One operator runs one command at a time for a RUN_ID (runbook). `delete` retires the run record only when nothing was skipped and only with an S3 conditional delete (If-Match = ETag of the record it read; needs s3:GetObject + s3:DeleteObject on the migration bucket), so a record replaced meanwhile is kept; the record is archived as runs/<RUN_ID>/deleted-<time>.json first.
- Firebase source bucket: only `<projectId>.firebasestorage.app` / `.appspot.com`; a migrate `gs://` source only an allowlisted export bucket. Production credential must be the configured read-only SA (`readOnlySaEmail`); `--allow-user-adc` is for the inventory only.
- delete: prod needs `--pre-switch-confirm`; T_switch is re-checked every 100 items; the sha attribute is part of the delete condition.
- Emulator tests use `firebase-tools@14.27.0` (exact pin).

### Open decisions (these stay UNMAPPED and block `load`; data-backend-architect to decide)
1. `projects/{pid}/designMemoEvents/{id}` -- code says "not migrated".
2. `projects/{pid}/studioAiPages/{id}/studioAiParts/{id}` for ids other than `brief` (e.g. `ack-r{N}`).
3. `projects/{pid}/design/memo` -- code says "not migrated" (`design/{sid}` other than `memo` is mapped).

### Approvals needed before the real runs (PLAN 9.7)
A-1 read-only SA and the production inventory run / A-1b managed-export permission (if needed) / A-2 export bucket (uniform access, public access prevention, readable by the SA and the user only) / A-3 deploy of F2 / A-4 deploy of F3 (off) / A-5 load into stg / execution place for real-data F4.

### Dependencies
`@aws-sdk/client-sts` (GetCallerIdentity only; approved by lead-architect 12-21). `uuid` resolves to v11 at the top level (`npm ls uuid`); firebase-admin pulls its own nested uuid 9 (not ours). devDeps: `aws-sdk-client-mock`, `typescript`, `@types/node`.
