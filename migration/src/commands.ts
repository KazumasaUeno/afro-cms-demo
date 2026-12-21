// migrate CLI commands (transform | load | reconcile | chain-check | delete). Pure of process/AWS globals: everything external is injected,
// so the tests run them against fakes and aws-sdk-client-mock. Output is counts and codes only (no ids, no emails, no item bodies).
import type { S3Client } from '@aws-sdk/client-s3';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { AWS_ENVS, assertAwsTarget, assertConfigMatchesEnv, deleteRun, envTarget, load, parseAllowlist, runIdOf, type AwsAllowlist, type AwsIdentity, type EnvName } from './aws.ts';
import { chainsOfAudit, chainsOfSource, compareChains } from './chain.ts';
import { EMULATOR_PROJECT_IDS } from './guard.ts';
import { AFRO_ORG_ID } from './keys.ts';
import { awsTargetReader, type TargetReader } from './reader.ts';
import { reconcile, reconcileComposite } from './reconcile.ts';
import { loadExport, type ExportSource, type LoadedExport } from './source.ts';
import { transform, type TransformResult } from './transform.ts';

export interface AwsHandles { ddb: DynamoDBDocumentClient; s3: S3Client; identity: AwsIdentity }
export interface Deps {
  openSource(from: string): Promise<ExportSource>;
  readConfig(path: string): Promise<string>;
  aws(allow: AwsAllowlist): Promise<AwsHandles>;
  /** test hook: replaces the DynamoDB/S3 reader used by reconcile / chain-check */
  reader?: (h: AwsHandles, allow: AwsAllowlist) => TargetReader;
  out(line: string): void;
  /** code-level environment map (tests inject their own; the default is AWS_ENVS with TODO placeholders = closed) */
  envs?: Record<string, AwsAllowlist>;
  /** process environment (MIGRATION_RUNTIME) */
  env?: Record<string, string | undefined>;
}
export const COMMANDS = ['transform', 'load', 'reconcile', 'chain-check', 'delete'] as const;
type Args = { flags: Set<string>; opts: Map<string, string> };
const need = (a: Args, name: string): string => { const v = a.opts.get(name); if (!v) throw new Error(`--${name} is required`); return v; };

/** M6: real data is processed in the cloud only (PLAN 9.5 / P-11: no personal data on the PC) */
function assertRealDataRuntime(a: Args, deps: Deps): void {
  const env = deps.env ?? process.env;
  if (env.MIGRATION_RUNTIME !== 'cloud' || !a.flags.has('real-data')) throw new Error('real data may only be processed in the cloud: set MIGRATION_RUNTIME=cloud and pass --real-data (PLAN_FIREBASE_PREP.md section 9.5: no personal data on this PC)');
}
async function prepare(a: Args, deps: Deps) {
  const from = need(a, 'from');
  if (from.startsWith('gs://')) assertRealDataRuntime(a, deps); // before a single byte is read
  const ex: LoadedExport = await loadExport(await deps.openSource(from));
  // a local directory is for the emulator / synthetic data only (real data is processed in the cloud: PLAN 9.5)
  if (from.startsWith('dir:') && !EMULATOR_PROJECT_IDS.includes(ex.manifest.projectId)) throw new Error('a local export directory is only accepted for emulator/synthetic data; real data must be processed in the cloud');
  if (!EMULATOR_PROJECT_IDS.includes(ex.manifest.projectId)) assertRealDataRuntime(a, deps);
  const asOf = a.opts.get('as-of') ? Date.parse(a.opts.get('as-of')!) : Date.parse(ex.manifest.exportedAt);
  if (!Number.isFinite(asOf)) throw new Error('--as-of / exportedAt is not a date');
  const runId = runIdOf(ex.manifest.manifestSha256);
  const org = a.opts.get('org') ?? AFRO_ORG_ID;
  const tr = transform(ex.docs, ex.auth, ex.storage, { runId, asOf, org });
  return { ex, tr, runId, asOf, org, sha: ex.manifest.manifestSha256 };
}
const transformSummary = (tr: TransformResult) => ({ items: tr.out.length, s3Objects: tr.s3.length, unmapped: tr.unmapped, excluded: tr.excluded, errors: [...new Set(tr.errors)].sort(), counts: tr.counts });
async function allowOf(a: Args, deps: Deps): Promise<AwsAllowlist> { return parseAllowlist(await deps.readConfig(need(a, 'config'))); }
async function awsOf(a: Args, deps: Deps) {
  const env = a.opts.get('env');
  // common AWS guard (every AWS command, whatever the source): prod needs an explicit --confirm-prod, checked before any AWS handle exists
  if (env === 'prod' && !a.flags.has('confirm-prod') && !a.opts.has('confirm-prod')) throw new Error('prod AWS access needs --confirm-prod (refusing before any AWS call)');
  const target = envTarget(deps.envs ?? AWS_ENVS, env); // code-level map; TODO values keep it closed
  const allow = await allowOf(a, deps);
  assertConfigMatchesEnv(allow, target);
  const h = await deps.aws(target);
  assertAwsTarget(target, h.identity, allow); // identity (STS) vs the code map, before anything is read or written
  return { allow: target, h, env: env as EnvName };
}

/** returns the process exit code. Throws only for usage errors (the CLI prints the message and exits 1). */
export async function runCommand(cmd: string, a: Args, deps: Deps): Promise<number> {
  const print = (o: unknown) => deps.out(JSON.stringify(o, null, 1));
  if (cmd === 'transform') {
    const { tr, runId } = await prepare(a, deps);
    print({ runId, ...transformSummary(tr) });
    return tr.unmapped.length || tr.errors.length ? 2 : 0;
  }
  if (cmd === 'load') {
    const apply = a.flags.has('apply'); // default is --dry-run
    const p = await prepare(a, deps); const { allow, h } = await awsOf(a, deps);
    const r = await load({ ddb: h.ddb, s3: h.s3, allow, identity: h.identity, tr: p.tr, manifestSha256: p.sha, runId: p.runId, apply, org: p.org, asOf: p.asOf });
    print(r); return 0;
  }
  if (cmd === 'reconcile' || cmd === 'chain-check') {
    const p = await prepare(a, deps);
    const src = chainsOfSource(p.ex.docs);
    if (cmd === 'chain-check' && !a.opts.has('config')) { print({ projects: src.length, breaks: src.reduce((x, c) => x + c.breaks, 0), source: 'only' }); return src.some((c) => c.breaks) ? 2 : 0; }
    const { allow, h } = await awsOf(a, deps);
    const target = await (deps.reader ? deps.reader(h, allow) : awsTargetReader(h.ddb, h.s3, allow))();
    if (cmd === 'chain-check') {
      const f = compareChains(src, chainsOfAudit(target.items.filter((x) => x.table === 'cms-audit').map((x) => x.item)));
      print({ projects: src.length, failures: [...new Set(f)].sort() }); return f.length ? 2 : 0;
    }
    const rev = new Map([...p.tr.uidMap].map(([o, n]) => [n, o]));
    const r = reconcile(p.ex.docs, target, { runId: p.runId, asOf: p.asOf, oldUids: new Set(p.tr.uidMap.keys()), reverseUid: rev, storageBodies: p.ex.storage.map((s) => s.body) });
    const comp = reconcileComposite(p.ex.docs, target.s3, p.org, p.asOf);
    const failures = [...new Set([...r.failures, ...comp])].sort();
    print({ ok: failures.length === 0, failures, perTemplate: r.perTemplate, checked: r.checked }); return failures.length ? 2 : 0;
  }
  if (cmd === 'delete') { // fail closed: needs an explicit run id + allowlist; --apply is required for any effect
    const runId = need(a, 'run-id'); const { allow, h, env } = await awsOf(a, deps);
    const r = await deleteRun({ ddb: h.ddb, s3: h.s3, allow, identity: h.identity, runId, apply: a.flags.has('apply'), env, preSwitchConfirm: a.flags.has('pre-switch-confirm') });
    print(r); return r.skipped.items + r.skipped.s3Objects > 0 ? 2 : 0; // 2 = some rows/objects were not this run's and were left alone
  }
  throw new Error(`unknown command "${cmd}" (one of ${COMMANDS.join(' | ')})`);
}
