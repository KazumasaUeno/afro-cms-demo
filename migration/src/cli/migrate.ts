// node src/cli/migrate.ts <transform|load|reconcile|chain-check|delete> --from dir:<path>|gs://<bucket>/<prefix> [--config allowlist.json] [--apply] [--run-id ...]
// load / delete are dry-run unless --apply. Real data: run this in the cloud, not on this PC (README, PLAN 9.5).
import { readFile } from 'node:fs/promises';
import { parseArgs } from './args.ts';
import { DirSource, GcsSource } from '../source.ts';
import { runCommand, type Deps } from '../commands.ts';
import { getIdentity } from '../aws.ts';
import { parseGsUrl } from '../export.ts';
import { openReadOnlyFirebase } from './firebase.ts';
import { assertExportBucketAllowed, parseExportConfig } from '../guard.ts';

const argv = process.argv.slice(2);
const cmd = argv[0] ?? '';
const args = parseArgs(argv.slice(1));
const deps: Deps = {
  out: (l) => console.log(l),
  readConfig: (p) => readFile(p, 'utf8'),
  async openSource(from) {
    if (from.startsWith('dir:')) return new DirSource(from.slice(4));
    const { bucket, prefix } = parseGsUrl(from);
    const cfg = parseExportConfig(args.opts.get('export-config') ? await readFile(args.opts.get('export-config')!, 'utf8') : undefined);
    assertExportBucketAllowed(bucket, cfg.exportBuckets); // M4: only the allowlisted export bucket(s) can be read as a source
    const ctx = await openReadOnlyFirebase({ projectId: args.opts.get('project'), confirmProd: args.flags.has('confirm-prod'), bucket, command: 'read', readOnlySaEmail: cfg.readOnlySaEmail, bucketCheck: () => {} });
    return new GcsSource(ctx.bucket as never, prefix);
  },
  async aws(allow) {
    const { STSClient } = await import('@aws-sdk/client-sts');
    const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb');
    const { DynamoDBDocumentClient } = await import('@aws-sdk/lib-dynamodb');
    const { S3Client } = await import('@aws-sdk/client-s3');
    const identity = await getIdentity(new STSClient({}));
    return { identity, ddb: DynamoDBDocumentClient.from(new DynamoDBClient({ region: allow.region }), { marshallOptions: { removeUndefinedValues: true } }), s3: new S3Client({ region: allow.region }) };
  },
};
try {
  process.exitCode = await runCommand(cmd, args, deps);
} catch (e) {
  console.error(`migrate ${cmd}: ${(e as Error).message}`); // message only: no stack, no data
  process.exitCode = 1;
}
