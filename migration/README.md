# migration/ -- Firebase -> AWS migration tools (F1 + F4)

See PLAN_FIREBASE_PREP.md (AIDevelopmentTeam repo, docs/apps/afro-cms/aws-migration). Node >= 22.6, TypeScript run with `--experimental-strip-types` (no build step).

## F1: inventory + export (READ ONLY against Firebase)
- `npm run inventory -- --project <id> [--confirm-prod] [--bucket <src bucket>] [--no-auth] [--out file.json]` -> aggregates only (templates, counts, sizes, type counts, duplicate counts).
- `npm run export -- --project <id> --to gs://<export-bucket>/<prefix> [--confirm-prod]` -> typed JSONL + Storage objects + auth users + manifest.json (sha256). Emulator only: `--to dir:<path>`.
- Tests: `npm test` (fakes) and `npm run test:emulator` (real firebase-admin against the Firestore/Auth/Storage emulators via `emulators:exec --project demo-afro-cms-migration`).
