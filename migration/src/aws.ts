// AWS side of F4: target allowlist (account + region + exact table/bucket names, NOT profile names), idempotent load, run-scoped delete.
// Default is --dry-run (apply=false). Nothing here is exercised against real AWS in this repo: tests use aws-sdk-client-mock.
import { BatchWriteCommand, DeleteCommand, ScanCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { GetCallerIdentityCommand, type STSClient } from '@aws-sdk/client-sts';
import type { TransformResult } from './transform.ts';
import { AFRO_ORG_ID, TABLES, k } from './keys.ts';
import { TRANSFORM_VERSION } from './transform.ts';
import { sha256Hex } from './typed.ts';

export interface AwsAllowlist { accountId: string; region: string; mainTable: string; auditTable: string; dataBucket: string; migrationBucket: string }
export type EnvName = 'stg' | 'prod';
/** Code-level target map (M3): the config file must equal this exactly. The TODO values keep an environment closed until the real
 *  account / names are filled in here AND reviewed. Do not read these from a file or from the environment. */
export const AWS_ENVS: Record<EnvName, AwsAllowlist> = {
  stg: { accountId: 'TODO-STG-ACCOUNT-ID', region: 'TODO-STG-REGION', mainTable: 'TODO-STG-MAIN-TABLE', auditTable: 'TODO-STG-AUDIT-TABLE', dataBucket: 'TODO-STG-DATA-BUCKET', migrationBucket: 'TODO-STG-MIGRATION-BUCKET' },
  prod: { accountId: 'TODO-PROD-ACCOUNT-ID', region: 'TODO-PROD-REGION', mainTable: 'TODO-PROD-MAIN-TABLE', auditTable: 'TODO-PROD-AUDIT-TABLE', dataBucket: 'TODO-PROD-DATA-BUCKET', migrationBucket: 'TODO-PROD-MIGRATION-BUCKET' },
};
export function envTarget(envs: Record<string, AwsAllowlist>, env: string | undefined): AwsAllowlist {
  if (env !== 'stg' && env !== 'prod') throw new Error('--env stg|prod is required');
  const t = envs[env];
  if (!t || Object.values(t).some((v) => String(v).startsWith('TODO'))) throw new Error(`aws guard: environment "${env}" is not filled in the code map yet (refusing)`);
  assertAllowlistShape(t);
  return t;
}
/** the config file must be identical to the code map */
export function assertConfigMatchesEnv(cfg: AwsAllowlist, target: AwsAllowlist): void {
  for (const f of ['accountId', 'region', 'mainTable', 'auditTable', 'dataBucket', 'migrationBucket'] as const) if (cfg[f] !== target[f]) throw new Error(`aws guard: config ${f} differs from the code-level environment map`);
}
export interface AwsIdentity { account: string; region: string }
/** account from sts:GetCallerIdentity (never from a profile name); region from the client's resolved config */
export async function getIdentity(sts: STSClient): Promise<AwsIdentity> {
  const r = await sts.send(new GetCallerIdentityCommand({}));
  const region = await sts.config.region();
  if (!r.Account || !region) throw new Error('aws guard: could not determine account/region (fail closed)');
  return { account: r.Account, region };
}
/** allowlist file (JSON): exact account + region + table names + bucket names. Anything missing or wildcarded is rejected. */
export function parseAllowlist(text: string): AwsAllowlist {
  let a: Partial<AwsAllowlist>;
  try { a = JSON.parse(text); } catch { throw new Error('allowlist: not valid JSON'); }
  assertAllowlistShape(a);
  return a;
}
export const runIdOf = (manifestSha256: string): string => `run-${manifestSha256.slice(0, 16)}`;
export const T_SWITCH_KEY = 'runs/T_switch.json';

export function assertAwsTarget(allow: AwsAllowlist, id: AwsIdentity, want: { mainTable: string; auditTable: string; dataBucket: string; migrationBucket: string }): void {
  if (id.account !== allow.accountId) throw new Error('aws guard: account is not the allowlisted account');
  if (id.region !== allow.region) throw new Error(`aws guard: region ${id.region} != allowlisted ${allow.region}`);
  for (const f of ['mainTable', 'auditTable', 'dataBucket', 'migrationBucket'] as const) if (want[f] !== allow[f]) throw new Error(`aws guard: ${f} is not the allowlisted name`);
}
export function assertAllowlistShape(a: Partial<AwsAllowlist>): asserts a is AwsAllowlist {
  if (!a.accountId || !/^\d{12}$/.test(a.accountId)) throw new Error('allowlist: accountId (12 digits) required');
  for (const f of ['region', 'mainTable', 'auditTable', 'dataBucket', 'migrationBucket'] as const) if (!a[f]) throw new Error(`allowlist: ${f} required`);
  if (/[*?]/.test(`${a.mainTable}${a.auditTable}${a.dataBucket}${a.migrationBucket}`)) throw new Error('allowlist: wildcards are not allowed (exact names only)');
}

/** T_switch record: absent -> ok; present -> stop; any other read error (403, network, ...) -> stop (fail closed) */
export async function assertBeforeSwitch(s3: S3Client, migrationBucket: string): Promise<void> {
  try {
    await s3.send(new GetObjectCommand({ Bucket: migrationBucket, Key: T_SWITCH_KEY }));
  } catch (e: any) {
    if (e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404) return;
    throw new Error(`T_switch record unreadable (${e?.name ?? 'error'}): refusing to continue`);
  }
  throw new Error('T_switch record exists: cutover happened, this tool must not run');
}

interface RunRecord { runId: string; manifestSha256: string; org?: string; asOf?: number | null; transformVersion?: string; keySetSha256?: string; startedAt: string; items: Array<{ table: string; PK: string; SK: string; a?: 'mig_src_sha256' | 'orig_sha256'; h?: string }>; s3Keys: string[] }
const runKey = (runId: string) => `runs/${runId}/record.json`;
async function readRun(s3: S3Client, bucket: string, runId: string): Promise<RunRecord | null> {
  try { const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: runKey(runId) })); const rec = JSON.parse(await r.Body!.transformToString()); if (r.ETag) Object.defineProperty(rec, 'etag', { value: r.ETag, enumerable: false }); return rec; }
  catch (e: any) { if (e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404) return null; throw e; }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function retry<T>(f: () => Promise<T>, n = 3): Promise<T> { for (let i = 0; ; i++) { try { return await f(); } catch (e) { if (i >= n || (e as any)?.name === 'ConditionalCheckFailedException') throw e; await sleep(20 * 2 ** i); } } }

export interface LoadInput { ddb: DynamoDBDocumentClient; s3: S3Client; allow: AwsAllowlist; identity: AwsIdentity; tr: TransformResult; manifestSha256: string; runId: string; apply: boolean; requireEmpty?: boolean; /** output depends on these too: pinned in the run record */ org?: string; asOf?: number | null }
/** sha256 of the sorted output key list (items + S3 keys): what a run record pins */
export function keySetSha(tr: TransformResult): string {
  return sha256Hex([...tr.out.map((x) => `i|${x.table}|${x.item.PK}|${x.item.SK}`), ...tr.s3.map((o) => `s|${o.key}`)].sort().join('\n'));
}

export async function load(i: LoadInput) {
  assertAwsTarget(i.allow, i.identity, { mainTable: i.allow.mainTable, auditTable: i.allow.auditTable, dataBucket: i.allow.dataBucket, migrationBucket: i.allow.migrationBucket });
  if (i.runId !== runIdOf(i.manifestSha256)) throw new Error('RUN_ID is not derived from the export manifest sha256');
  if (i.tr.unmapped.length) throw new Error(`UNMAPPED types block the load (${i.tr.unmapped.length}): ${i.tr.unmapped.map((u) => u.template).join(', ')}`);
  if (i.tr.errors.length) throw new Error(`transform errors block the load: ${[...new Set(i.tr.errors)].join(', ')}`);
  await assertBeforeSwitch(i.s3, i.allow.migrationBucket);
  const prev = await readRun(i.s3, i.allow.migrationBucket, i.runId);
  const pin = { org: i.org ?? AFRO_ORG_ID, asOf: i.asOf ?? null, transformVersion: TRANSFORM_VERSION, keySetSha256: keySetSha(i.tr) };
  if (prev) { // resume: everything the output depends on must be identical, else refuse before any write (earlier keys would be orphaned)
    if (prev.manifestSha256 !== i.manifestSha256) throw new Error('run record exists with a different export manifest: refusing');
    for (const f of ['org', 'asOf', 'transformVersion', 'keySetSha256'] as const) if (prev[f] !== pin[f]) throw new Error(`run record exists with a different ${f}: refusing (delete the run first; nothing was written)`);
  }
  const summary = { runId: i.runId, items: i.tr.out.length, s3Objects: i.tr.s3.length, dryRun: !i.apply, mainItems: i.tr.out.filter((x) => x.table === TABLES.main).length, auditItems: i.tr.out.filter((x) => x.table === TABLES.audit).length };
  if (!i.apply) return summary;
  if (i.requireEmpty !== false && !prev) { // I-3: only start into an empty main table
    for (const table of [i.allow.mainTable, i.allow.auditTable]) {
      const r = await i.ddb.send(new ScanCommand({ TableName: table, Limit: 1 }));
      if ((r.Items?.length ?? 0) > 0) throw new Error(`target table is not empty (I-3): ${table === i.allow.mainTable ? 'main' : 'audit'}`);
    }
  }
  const record: RunRecord = { runId: i.runId, manifestSha256: i.manifestSha256, ...pin, startedAt: new Date().toISOString(), items: i.tr.out.map((x) => ({ table: x.table, PK: x.item.PK, SK: x.item.SK, ...(x.item.mig_src_sha256 ? { a: 'mig_src_sha256', h: x.item.mig_src_sha256 } : x.item.orig_sha256 ? { a: 'orig_sha256', h: x.item.orig_sha256 } : {}) })), s3Keys: i.tr.s3.map((o) => o.key) };
  if (!prev) await i.s3.send(new PutObjectCommand({ Bucket: i.allow.migrationBucket, Key: runKey(i.runId), Body: JSON.stringify(record), ContentType: 'application/json' })); // record BEFORE loading; an identical existing record is kept as is
  const tableOf = (t: string) => (t === TABLES.main ? i.allow.mainTable : i.allow.auditTable);
  for (const t of [TABLES.main, TABLES.audit]) {
    const rows = i.tr.out.filter((x) => x.table === t);
    for (let n = 0; n < rows.length; n += 25) {
      let req = { [tableOf(t)]: rows.slice(n, n + 25).map((x) => ({ PutRequest: { Item: x.item } })) } as Record<string, any[]>;
      for (let a = 0; Object.keys(req).length && a < 4; a++) {
        const r = await retry(() => i.ddb.send(new BatchWriteCommand({ RequestItems: req })));
        req = (r.UnprocessedItems ?? {}) as Record<string, any[]>;
        if (!Object.keys(req).length) break;
        if (a === 3) throw new Error('unprocessed items remain after 3 retries: run is incomplete (I-4)');
      }
    }
  }
  for (const o of i.tr.s3) await retry(() => i.s3.send(new PutObjectCommand({ Bucket: i.allow.dataBucket, Key: o.key, Body: o.body, Metadata: { mig_run: i.runId, sha256: o.sha256 }, ServerSideEncryption: 'aws:kms' })));
  return summary;
}

export const RECHECK_EVERY = 100;
export interface DeleteInput { ddb: DynamoDBDocumentClient; s3: S3Client; allow: AwsAllowlist; identity: AwsIdentity; runId: string; apply: boolean; env?: EnvName; preSwitchConfirm?: boolean }
/** Deletes only keys recorded in the run record, only items that carry mig_run = RUN_ID. Stops when T_switch is present or unreadable. */
export async function deleteRun(i: DeleteInput) {
  assertAwsTarget(i.allow, i.identity, { mainTable: i.allow.mainTable, auditTable: i.allow.auditTable, dataBucket: i.allow.dataBucket, migrationBucket: i.allow.migrationBucket });
  await assertBeforeSwitch(i.s3, i.allow.migrationBucket);
  if (i.env === 'prod' && !i.preSwitchConfirm && i.apply) throw new Error('prod delete: T_switch is absent; this is only safe BEFORE cutover. Re-run with --pre-switch-confirm if that is true');
  const rec = await readRun(i.s3, i.allow.migrationBucket, i.runId);
  if (!rec) throw new Error('no run record for this RUN_ID: nothing to delete');
  const summary = { runId: i.runId, items: rec.items.length, s3Objects: rec.s3Keys.length, dryRun: !i.apply, deleted: { items: 0, s3Objects: 0 }, skipped: { items: 0, s3Objects: 0 }, recordRetired: false, recordChanged: false };
  if (!i.apply) return summary;
  // A row or object that does not carry this run's mig_run is never deleted. It is skipped and counted (the run continues; the caller reports at the end).
  let n = 0;
  for (const it of rec.items) {
    if (n > 0 && n % RECHECK_EVERY === 0) await assertBeforeSwitch(i.s3, i.allow.migrationBucket); // cutover may happen while we delete
    try {
      const bySha = it.a && it.h && (it.a === 'mig_src_sha256' || it.a === 'orig_sha256');
      await retry(() => i.ddb.send(new DeleteCommand({ TableName: it.table === TABLES.main ? i.allow.mainTable : i.allow.auditTable, Key: { PK: it.PK, SK: it.SK }, ConditionExpression: bySha ? `attribute_not_exists(PK) OR (mig_run = :r AND ${it.a} = :h)` : 'attribute_not_exists(PK) OR mig_run = :r', ExpressionAttributeValues: bySha ? { ':r': i.runId, ':h': it.h } : { ':r': i.runId } })));
      summary.deleted.items++;
    } catch (e: any) { if (e?.name !== 'ConditionalCheckFailedException') throw e; summary.skipped.items++; }
    n++;
  }
  for (const key of rec.s3Keys) {
    if (n % RECHECK_EVERY === 0) await assertBeforeSwitch(i.s3, i.allow.migrationBucket);
    n++;
    let run: string | undefined;
    try { run = (await retry(() => i.s3.send(new HeadObjectCommand({ Bucket: i.allow.dataBucket, Key: key })))).Metadata?.mig_run; }
    catch (e: any) { if (e?.name === 'NotFound' || e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404) continue; throw e; } // already gone
    if (run !== i.runId) { summary.skipped.s3Objects++; continue; }
    await retry(() => i.s3.send(new DeleteObjectCommand({ Bucket: i.allow.dataBucket, Key: key })));
    summary.deleted.s3Objects++;
  }
  // Codex r2: retire the run record only when nothing was skipped, so a corrected load (other org / as-of / transform version) can start again
  // through the empty-table check. The record is archived first (history is kept); a skipped row or object keeps the record (and the refusal) in place.
  if (summary.skipped.items === 0 && summary.skipped.s3Objects === 0) {
    const deletedAt = new Date().toISOString();
    await retry(() => i.s3.send(new PutObjectCommand({ Bucket: i.allow.migrationBucket, Key: `runs/${i.runId}/deleted-${deletedAt.replace(/[:.]/g, '-')}.json`, Body: JSON.stringify({ ...rec, deletedAt, deleted: summary.deleted }), ContentType: 'application/json' })));
    // Codex r3/r4: only the record this delete READ is removed, atomically: S3 conditional delete (If-Match = the ETag of that read).
    // If a corrected load (or another delete) replaced or removed it meanwhile, S3 answers 412/409/404 and the record is kept. No ETag = do not remove.
    const etag = (rec as RunRecord & { etag?: string }).etag;
    if (!etag) return { ...summary, recordRetired: false, recordChanged: true };
    try { await i.s3.send(new DeleteObjectCommand({ Bucket: i.allow.migrationBucket, Key: runKey(i.runId), IfMatch: etag })); }
    catch (e: any) { const st = e?.$metadata?.httpStatusCode; if (st === 412 || st === 409 || st === 404 || e?.name === 'PreconditionFailed' || e?.name === 'NoSuchKey') return { ...summary, recordRetired: false, recordChanged: true }; throw e; }
    return { ...summary, recordRetired: true };
  }
  return summary;
}
void k;
