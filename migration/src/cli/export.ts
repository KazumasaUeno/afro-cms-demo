// node migration/src/cli/export.ts --project afro-cms-4a6ff --to gs://<export-bucket>/<prefix> [--confirm-prod] [--source-bucket <bucket>] [--no-auth]
// emulator only: --to dir:<path>. Real data goes only to gs://. Prints counts + manifestSha256 only.
import { parseArgs } from './args.ts';
import { openReadOnlyFirebase } from './firebase.ts';
import { readFile } from 'node:fs/promises';
import { assertExportBucketAllowed, assertSinkAllowed, parseExportConfig } from '../guard.ts';
import { assertExportBucket, exportSummary, GcsSink, LocalDirSink, parseGsUrl, runExport } from '../export.ts';

const { flags, opts } = parseArgs(process.argv.slice(2));
const to = opts.get('to');
if (!to) throw new Error('--to is required');
const cfg = parseExportConfig(opts.get('config') ? await readFile(opts.get('config')!, 'utf8') : undefined);
const ctx = await openReadOnlyFirebase({ projectId: opts.get('project'), confirmProd: flags.has('confirm-prod'), bucket: opts.get('source-bucket'), command: 'export', readOnlySaEmail: cfg.readOnlySaEmail }); // no --allow-user-adc for export
let sink;
if (to.startsWith('dir:')) {
  assertSinkAllowed(to.slice(4), ctx.guard.mode);
  sink = new LocalDirSink(to.slice(4));
} else {
  assertSinkAllowed(to, ctx.guard.mode);
  const { bucket, prefix } = parseGsUrl(to);
  assertExportBucket(bucket, ctx.guard.projectId);
  assertExportBucketAllowed(bucket, cfg.exportBuckets); // before any write handle exists
  // separate, unwrapped app: the only writer in the whole tool, bound to the export bucket
  const w = ctx.admin.initializeApp({ projectId: ctx.guard.projectId, storageBucket: bucket }, `export-sink-${Date.now()}`);
  sink = new GcsSink(w.storage().bucket(bucket) as any, prefix);
}
const m = await runExport({ projectId: ctx.guard.projectId, db: ctx.db as never, bucket: ctx.bucket, auth: flags.has('no-auth') ? undefined : ctx.auth, sink });
console.log(JSON.stringify({ sink: sink.describe().replace(/\/[^/]*$/, '/…'), ...exportSummary(m) }, null, 1));
await ctx.app.delete();
