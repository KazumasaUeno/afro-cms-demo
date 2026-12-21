// node migration/src/cli/inventory.ts --project afro-cms-4a6ff [--confirm-prod] [--bucket <source bucket>] [--no-auth] [--out file.json]
// Read-only. Prints/writes aggregates only. Production needs --confirm-prod (= user approval A-1).
import { writeFile } from 'node:fs/promises';
import { parseArgs } from './args.ts';
import { openReadOnlyFirebase } from './firebase.ts';
import { assertAggregateOnly, Inventory } from '../inventory.ts';
import { scanAuth, scanFirestore, scanStorage } from '../scan.ts';

const { flags, opts } = parseArgs(process.argv.slice(2));
const ctx = await openReadOnlyFirebase({ projectId: opts.get('project'), confirmProd: flags.has('confirm-prod'), bucket: opts.get('bucket') });
const inv = new Inventory();
await scanFirestore(ctx.db as never, { onDoc: (d) => inv.addDoc(d.path, d.data), onPhantom: (p) => inv.addPhantom(p) });
if (ctx.bucket) await scanStorage(ctx.bucket, (f) => inv.addFile(f.name, Number(f.metadata?.size ?? 0)));
const authScanned = !flags.has('no-auth');
if (authScanned) await scanAuth(ctx.auth, (u) => inv.addAuthUser(u));
const report = inv.report({ projectId: ctx.guard.projectId, mode: ctx.guard.mode, at: new Date().toISOString(), authScanned, storageScanned: !!ctx.bucket });
assertAggregateOnly(report);
const text = JSON.stringify(report, null, 1);
if (opts.get('out')) await writeFile(opts.get('out')!, text);
else console.log(text);
await ctx.app.delete();
