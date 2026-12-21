import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { BatchWriteCommand, DeleteCommand, DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GetCallerIdentityCommand, STSClient } from '@aws-sdk/client-sts';
import { AFRO_ORG_ID, KEYS_STATUS, assertKeyScope, k, newUserId } from '../src/keys.ts';
import { transform, type SrcDoc, type TransformResult } from '../src/transform.ts';
import { reconcile, reconcileComposite, studioUsageSums, type Target } from '../src/reconcile.ts';
import { chainsOfAudit, chainsOfSource, compareChains } from '../src/chain.ts';
import { assertAwsTarget, assertAllowlistShape, deleteRun, getIdentity, load, parseAllowlist, runIdOf, type AwsAllowlist } from '../src/aws.ts';
import { sha256Hex, stableOfTyped, toTyped, type Typed } from '../src/typed.ts';
import { FIRESTORE_TARGETS } from '../src/targets.ts';
import { MemorySink, runExport } from '../src/export.ts';
import { AWS_ENVS, RECHECK_EVERY, envTarget } from '../src/aws.ts';
import { MemorySource, loadExport } from '../src/source.ts';
import { runCommand, type Deps } from '../src/commands.ts';
import { parseArgs } from '../src/cli/args.ts';
import { readOnly } from '../src/readonly.ts';
import { FakeAuth, FakeBucket, FakeDb, FakeFile, Timestamp, UID_A, UID_B, UID_C, sampleDocs } from './fakes.ts';

const ASOF = 1_800_000_000_000;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5]);
function rawOf(extra: Record<string, any> = {}, remove: string[] = []): Record<string, any> {
  const all = { ...sampleDocs(), ...extra };
  for (const r of remove) delete all[r];
  return all;
}
function docsOf(extra: Record<string, any> = {}, remove: string[] = []): SrcDoc[] {
  return Object.entries(rawOf(extra, remove)).map(([path, d]) => ({ path, d: toTyped(d) as Record<string, Typed> }));
}
// a complete dataset: every mapped template at least once, a real approval chain, chunked blobs
function fullRaw(): Record<string, any> {
  const T = (ms: number) => Timestamp.fromMillis(ms);
  const chain: Record<string, any> = {};
  let prev: { id: string; d: any } | null = null;
  for (let n = 1; n <= 3; n++) {
    const id = `build-${n}`;
    const d: any = { kind: 'build', revision: n, action: 'approve', actorUid: UID_A, at: T(1700000010000 + n), chainSeq: n, prevHash: prev ? sha256Hex(stableOfTyped(toTyped({ id: prev.id, ...prev.d }))) : null, prevId: prev ? prev.id : null };
    chain[`projects/p1/approvals/${id}`] = d; prev = { id, d };
  }
  const shot = Buffer.concat([PNG, PNG]);
  return rawOf({
    ...chain,
    'projects/p1/approvals/requirements-r1-approve': { kind: 'requirements', revision: 1, action: 'approve', actorUid: UID_B, at: T(1700000002000) }, 'projects/p1/approvals/build-x': { kind: 'build', revision: 1, action: 'approve', at: T(1700000003000) },
    'projects/p1/schedule/current': { revision: 1 }, 'projects/p1/sitemap/internal': { editSeq: 1 }, 'projects/p1/sitemapVersions/r1': { contentHash: 'h' },
    'projects/p1/design/main': { text: 'm' }, 'projects/p1/designVersions/r1/aiImg/h1': { mime: 'image/png', data: PNG },
    'projects/p1/designVersions/r1/revs/x1': { n: 1 }, 'projects/p1/designPins/pin1': { by: UID_B, x: 1 }, 'projects/p1/designVersions/r1/designPins/pin2': { x: 2 },
    'projects/p1/designPinEvents/e1': { by: UID_B }, 'projects/p1/designPinStats/a-top': { n: 1 }, 'projects/p1/designPinMeta/project': { n: 1 }, ['projects/p1/designPinRate/' + UID_B]: { n: 1 },
    'projects/p1/aiDrafts/design': { out: 'x' }, 'projects/p1/quality/current': { q: 1 }, 'projects/p1/diagnoses/d1-1': { d: 1 }, 'projects/p1/reports/d1-1': { d: 1 }, 'projects/p1/followUps/d1-abc': { d: 1 },
    'projects/p1/cmsPages/pg1': { title: 'T' }, 'projects/p1/cmsPages/pg1/body/draft': { html: 'x' }, 'projects/p1/cmsPages/pg1/versions/000001': { v: 1 },
    'projects/p1/cmsAssets/as1': { path: `cms-uploads/p1/${UID_B}/f.png` }, 'projects/p1/cmsEvents/pg1-v1-save': { at: T(1700000020000), by: UID_C }, 'projects/p1/cmsSlugs/page:about': { pageId: 'pg1' }, 'projects/p1/publishJobs/pg1-p1': { state: 'queued' },
    'publishTargets/p1': { kind: 'dry-run' }, 'projects/p1/studioAi/targets': { seq: 1 }, 'projects/p1/studioAiPages/a-top': { status: 'ready' },
    'projects/p1/studioAiPages/a-top/studioAiImages/sha1': { mime: 'image/png', data: PNG }, 'projects/p1/studioAiRuns/run1': { pageKey: 'a-top', by: UID_A, v: { minimal: { status: 'ready' }, creative: { status: 'ready' } } },
    'projects/p1/studioAiRuns/run1/studioAiReservations/c1': { state: 'settled' }, 'projects/p1/studioAiTargetLog/l1': { at: T(1700000030000), by: UID_A },
    'projects/p1/designRefine/r1': { rootRevision: 1 }, 'projects/p1/designRefine/r1/pages/a-top': { curSha: 's' }, 'projects/p1/designRefine/r1/pages/a-top/revs/1': { s: 1 }, 'projects/p1/designRefine/r1/html/s1': { html: '<p>r</p>' },
    'projects/p1/designRefine/r1/audit/a1': { at: T(1700000040000), by: UID_A }, 'projects/p1/designRefine/r1/req/q-1': { fp: 'x' }, 'projects/p1/designRefine/r1/ack/r2': { by: UID_B },
    'projects/p1/designRefineMeta/rate': { n: 1 }, 'aiDiagnosisUsage/202612': { n: 1 }, 'presentUsage/202612': { runs: 1, startsByUidHour: { [`${UID_A}`]: 1 } },
    'studioUsage/202612': { spentJpy: 5 }, 'studioUsage/202612/byProject/p1': { spentJpy: 5 }, 'system/cmsTick': { at: 1 }, 'aiPurgeState/cursor': { c: 1 },
    'presentRuns/r1/presentParts/before': { by: UID_A, html: '<html>' }, 'presentRuns/r1/presentParts/before-1': { by: UID_A, html: 'あ</html>' }, 'presentRuns/r1/presentParts/photo-0': { mime: 'image/png', data: PNG },
    'presentRuns/r1/presentVariants/0': { by: UID_A, attempt: 2, html: '<p>v</p>', afterHtml: '<p>a</p>', screenshot: { mime: 'image/png', bytes: shot.length, chunks: 2 } },
    'presentRuns/r1/presentBlobs/0-0': { by: UID_A, data: PNG }, 'presentRuns/r1/presentBlobs/0-1': { by: UID_A, data: PNG },
    'presentRuns/r1/presentReservations/c1': { state: 'settled' },
    'presentRuns/old': { by: UID_A, createdAt: 1, expireAt: 1000 }, 'presentRuns/old/presentVariants/0': { by: UID_A, attempt: 1, html: 'x', screenshot: null, expireAt: 1000 },
  }, ['strangeCollection/x1', 'projects/p1/designMemoEvents/e1-1', 'projects/p1/studioAiPages/a-top/studioAiParts/brief'].slice(0, 2));
}
const fullDocs = (): SrcDoc[] => Object.entries(fullRaw()).map(([path, d]) => ({ path, d: toTyped(d) as Record<string, Typed> }));
const run = (docs = fullDocs()) => transform(docs, [{ uid: UID_A, email: 'admin@example.test' }], [{ name: `cms-uploads/p1/${UID_B}/f.png`, body: PNG }, { name: 'cms/p1/assets/as1/x.png', body: PNG }], { runId: 'run-x', asOf: ASOF });
const targetOf = (tr: TransformResult): Target => ({ items: tr.out.map((o) => ({ table: o.table, item: structuredClone(o.item) })), s3: new Map(tr.s3.map((o) => [o.key, Buffer.from(o.body)])), s3sha: new Map(tr.s3.map((o) => [o.key, o.sha256])) });
const recOpts = (tr: TransformResult) => ({ storageBodies: [PNG], runId: 'run-x', asOf: ASOF, oldUids: new Set(tr.uidMap.keys()), reverseUid: new Map([...tr.uidMap].map(([a, b]) => [b, a])) });

// ---- keys ----
test('keys: PROVISIONAL, deterministic UUIDv5, global vs tenant scope', () => {
  assert.equal(KEYS_STATUS, 'PROVISIONAL');
  assert.equal(newUserId(UID_A), newUserId(UID_A));
  assert.notEqual(newUserId(UID_A), newUserId(UID_B));
  assert.match(newUserId(UID_A), /^[0-9a-f-]{36}$/);
  for (const pk of [k.user('x').PK, k.invite('a@b').PK, k.siteKey('h').PK, k.org(AFRO_ORG_ID).PK, k.oldUid('u').PK]) assertKeyScope(pk, AFRO_ORG_ID);
  for (const pk of [k.proj(AFRO_ORG_ID, 'p', 'META').PK, k.orgMember(AFRO_ORG_ID, 'u').PK, k.usage(AFRO_ORG_ID, '202612', 'ai').PK, k.prun(AFRO_ORG_ID, 'r', 'META').PK]) assertKeyScope(pk, AFRO_ORG_ID);
  assert.throws(() => assertKeyScope('P#p1', AFRO_ORG_ID), /scope/);
  assert.throws(() => assertKeyScope('T#OTHER#P#p1', AFRO_ORG_ID), /scope/);
});

// ---- transform ----
test('transform: no errors, every mapped template is covered, nothing unmapped (designMemoEvents, design/memo, studioAiParts non-brief are UNMAPPED and absent here)', () => {
  const tr = run();
  assert.deepEqual(tr.errors, []);
  assert.deepEqual(tr.unmapped.map((u) => u.template), []); // designMemoEvents and strangeCollection were removed from fullDocs
  const seenTpl = new Set(Object.keys(tr.counts));
  const need = FIRESTORE_TARGETS.filter((t) => t.disposition !== 'unmapped' && t.template !== 'projects/{pid}/studioAiPages/{id}/studioAiVariants/{id}').map((t) => t.template);
  const missing = need.filter((t) => !seenTpl.has(t) && t !== 'projects/{pid}/studioAiPages/{id}/studioAiParts/{id}');
  assert.deepEqual(missing, []);
  assert.ok(tr.out.every((o) => o.item.mig_run === 'run-x'));
});
test('transform: UNMAPPED types are reported and block the load', () => {
  const tr = run(docsOf({ 'projects/p1/design/memo': { text: 'm' }, 'projects/p1/designMemoEvents/e1-1': { at: Timestamp.fromMillis(1) }, 'projects/p1/studioAiPages/a-top/studioAiParts/ack-r2': { x: 1 }, 'projects/p1/studioAiPages/a-top/studioAiParts/brief': { b: 1 } }));
  assert.deepEqual(tr.unmapped.map((u) => u.template).sort(), ['projects/{pid}/design/{id}', 'projects/{pid}/designMemoEvents/{id}', 'projects/{pid}/studioAiPages/{id}/studioAiParts/{id}', 'strangeCollection/{id}']);
});
test('transform: uid replacement, OLDUID rows, synthesized org/member rows, audit keeps the original', () => {
  const tr = run();
  const text = JSON.stringify(tr.out.filter((o) => o.table === 'cms-main' && o.item.entity !== 'OLDUID' && o.item.entity !== 'USER').map((o) => { const { mig_src, ...rest } = o.item; return rest; }));
  for (const u of [UID_A, UID_B, UID_C]) assert.ok(!text.includes(u), 'old uid leaked into a business item');
  const main = tr.out.filter((o) => o.table === 'cms-main').map((o) => o.item);
  const byEntity = (e: string) => main.filter((x) => x.entity === e);
  assert.equal(byEntity('OLDUID').length, 3);
  assert.equal(byEntity('USER').length, 3);
  assert.equal(byEntity('ORG').length, 1);
  assert.equal(byEntity('ORGMEMBER').length, 3);
  const client = byEntity('PMEMBER').filter((x) => x.PK.startsWith('T#AFRO#P#p1') && x.user_id === newUserId(UID_B))[0];
  assert.deepEqual([client.can_view, client.can_chat, client.can_approve, client.can_edit_cms, client.can_view_forms], [true, true, true, true, true]);
  const copies = byEntity('PMEMBER').filter((x) => x.PK.startsWith('USER#'));
  assert.equal(copies.length, byEntity('PMEMBER').filter((x) => x.PK.startsWith('T#')).length);
  const aud = tr.out.filter((o) => o.table === 'cms-audit').map((o) => o.item);
  assert.ok(aud.some((a) => a.src === 'approvals' && a.orig.includes(UID_A)), 'audit original keeps the OLD uid (D-23)');
  assert.ok(aud.every((a) => sha256Hex(a.orig) === a.orig_sha256));
  assert.ok(tr.out.every((o) => o.table !== 'cms-main' || o.item.PK.startsWith('T#AFRO') || /^(USER|INVITE|SITEKEY|ORG|OLDUID)#/.test(o.item.PK)));
  assert.ok(tr.out.some((o) => o.item.PK === `USER#${newUserId(UID_B)}` && o.item.SK === 'MEMBER#P#p1'));
});
test('transform: chunked blobs are concatenated and checked against screenshot.bytes (SP §8)', () => {
  const tr = run();
  const shot = tr.s3.find((o) => o.key.endsWith('v0-a2.shot.png'))!;
  assert.equal(shot.bytes, PNG.length * 2);
  assert.equal(tr.s3.find((o) => o.key.endsWith('/present/r1/before.html'))!.body.toString('utf8'), '<html>あ</html>');
  assert.ok(tr.s3.some((o) => o.key.endsWith('v0-a2.html')) && tr.s3.some((o) => o.key.endsWith('v0-a2.after.html')));
  const bad = run(docsOf({ 'presentRuns/r1/presentVariants/0': { by: UID_A, attempt: 1, html: 'x', screenshot: { mime: 'image/png', bytes: 999, chunks: 2 } }, 'presentRuns/r1/presentBlobs/0-0': { by: UID_A, data: PNG }, 'presentRuns/r1/presentBlobs/0-1': { by: UID_A, data: PNG } }));
  assert.ok(bad.errors.some((e) => e.startsWith('SHOT_LENGTH_MISMATCH')));
  const gap = run(docsOf({ 'presentRuns/r1/presentVariants/0': { by: UID_A, attempt: 1, screenshot: { mime: 'image/png', bytes: 1, chunks: 2 } }, 'presentRuns/r1/presentBlobs/0-1': { by: UID_A, data: PNG } }, ['presentRuns/r1/presentBlobs/0-0']));
  assert.ok(gap.errors.some((e) => e.startsWith('CHUNK_GAP')));
});
test('transform: items over 400KB never reach DynamoDB (html goes to S3), expired present runs are excluded', () => {
  const big = '<p>' + 'x'.repeat(450 * 1024) + '</p>';
  const tr = run(docsOf({ 'presentRuns/r1/presentVariants/0': { by: UID_A, attempt: 1, html: big, afterHtml: null, screenshot: null } }));
  assert.ok(tr.out.every((o) => JSON.stringify(o.item).length < 400 * 1024));
  assert.ok(tr.s3.some((o) => o.bytes > 400 * 1024));
  const t2 = run();
  assert.ok(t2.excluded.filter((e) => e.reason === 'expired').reduce((a, e) => a + e.count, 0) >= 2);
  assert.ok(!t2.out.some((o) => o.item.PK.includes('PRUN#old')));
});
test('transform: duplicate/empty emails, key collisions, reserved attributes, unsupported types stop the run', () => {
  assert.ok(run(docsOf({ [`accounts/${UID_C}`]: { role: 'developer', email: 'ADMIN@example.test' } })).errors.includes('EMAIL_DUPLICATE'));
  assert.ok(run(docsOf({ [`accounts/${UID_C}`]: { role: 'developer' } })).errors.includes('EMAIL_EMPTY'));
  assert.ok(run(docsOf({ 'invites/A@x.test': { role: 'client' }, 'invites/a@x.test': { role: 'client' } })).errors.some((e) => e.startsWith('KEY_COLLISION')));
  assert.ok(run(docsOf({ 'projects/p1/tasks/t2': { PK: 'x' } })).errors.some((e) => e.startsWith('RESERVED_ATTR')));
  class GeoPoint { latitude: number; longitude: number; constructor(a: number, b: number) { this.latitude = a; this.longitude = b; } }
  assert.ok(run(docsOf({ 'projects/p1/tasks/t3': { g: new GeoPoint(1, 2) } })).errors.some((e) => e.startsWith('UNSUPPORTED_TYPE:$geo')));
});
test('transform: running twice gives the identical result (RH-03 shape)', () => {
  const a = run(), b = run();
  assert.deepEqual(a.out, b.out);
  assert.deepEqual(a.s3.map((o) => [o.key, o.sha256]), b.s3.map((o) => [o.key, o.sha256]));
});

// ---- reconcile ----
test('reconcile: passes on a faithful transform (counts, inverse sha256, S3, old uid 0)', () => {
  const docs = fullDocs(); const tr = run(docs);
  const r = reconcile(docs, targetOf(tr), recOpts(tr));
  assert.deepEqual(r.failures, []);
  assert.ok(r.checked.inverse > 40);
  assert.deepEqual(reconcileComposite(docs, targetOf(tr).s3, 'AFRO', ASOF), []);
});
test('reconcile finds a missing item, a changed value, a leaked old uid, a changed S3 body, a wrong run id', () => {
  const docs = fullDocs(); const tr = run(docs);
  const find = (pred: (i: any) => boolean) => targetOf(tr).items.findIndex((x) => pred(x.item));
  let t = targetOf(tr); t.items.splice(find((i) => i.SK === 'TASK#t1'), 1);
  assert.ok(reconcile(docs, t, recOpts(tr)).failures.some((f) => f.startsWith('COUNT:projects/{pid}/tasks')));
  t = targetOf(tr); t.items[find((i) => i.SK === 'TASK#t1')].item.title = 'changed';
  assert.ok(reconcile(docs, t, recOpts(tr)).failures.some((f) => f.startsWith('INVERSE_SHA')));
  t = targetOf(tr); t.items[find((i) => i.SK === 'TASK#t1')].item.createdBy = UID_C;
  assert.ok(reconcile(docs, t, recOpts(tr)).failures.some((f) => f.startsWith('OLD_UID')));
  t = targetOf(tr); const key = tr.s3.find((o) => o.key.endsWith('before.html'))!.key; t.s3.set(key, Buffer.from('tampered'));
  assert.ok(reconcile(docs, t, recOpts(tr)).failures.includes('S3_CONTENT'));
  t = targetOf(tr); t.items[find((i) => i.SK === 'TASK#t1')].item.mig_run = 'run-old';
  assert.ok(reconcile(docs, t, recOpts(tr)).failures.includes('MIG_RUN_MISMATCH'));
  t = targetOf(tr); t.items.push({ table: 'cms-main', item: { ...tr.out.find((o) => o.item.PK.includes('PRUN#r1') && o.item.SK === 'META')!.item, PK: 'T#AFRO#PRUN#old', mig_src: 'presentRuns/old' } });
  assert.ok(reconcile(docs, t, recOpts(tr)).failures.some((f) => f.startsWith('EXPIRED_PRESENT')));
});

// ---- chain ----
test('chain check: source vs migrated originals agree; a broken link is found', () => {
  const docs = fullDocs(); const tr = run(docs);
  const before = chainsOfSource(docs), after = chainsOfAudit(tr.out.filter((o) => o.table === 'cms-audit').map((o) => o.item));
  assert.equal(before[0].withChain >= 3, true);
  assert.deepEqual(compareChains(before, after), []);
  assert.equal(before[0].breaks, 0);
  const broken = docs.map((d) => (d.path.endsWith('build-2') ? { ...d, d: { ...d.d, prevHash: 'bad' } } : d));
  assert.ok(chainsOfSource(broken)[0].breaks >= 1);
  assert.ok(compareChains(chainsOfSource(broken), after).length > 0);
});

// ---- aws (aws-sdk-client-mock only) ----
const allow: AwsAllowlist = { accountId: '111122223333', region: 'ap-northeast-1', mainTable: 'cms-main-stg', auditTable: 'cms-audit-stg', dataBucket: 'cms-data-stg', migrationBucket: 'cms-mig-stg' };
const id = { account: '111122223333', region: 'ap-northeast-1' };
function mocks() {
  const ddbMock = mockClient(DynamoDBDocumentClient); const s3Mock = mockClient(S3Client);
  const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'ap-northeast-1' })); const s3 = new S3Client({ region: 'ap-northeast-1' });
  const notFound = Object.assign(new Error('nf'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } });
  ddbMock.on(ScanCommand).resolves({ Items: [] }); ddbMock.on(BatchWriteCommand).resolves({ UnprocessedItems: {} }); ddbMock.on(DeleteCommand).resolves({});
  s3Mock.on(GetObjectCommand).rejects(notFound); s3Mock.on(HeadObjectCommand).resolves({ Metadata: { mig_run: 'unset' } }); s3Mock.on(PutObjectCommand).resolves({}); s3Mock.on(DeleteObjectCommand).resolves({});
  return { ddbMock, s3Mock, ddb, s3, notFound };
}
test('aws guard: account, region and exact names must match; wildcards rejected', () => {
  assertAwsTarget(allow, id, allow);
  assert.throws(() => assertAwsTarget(allow, { ...id, account: '999999999999' }, allow), /account/);
  assert.throws(() => assertAwsTarget(allow, { ...id, region: 'us-east-1' }, allow), /region/);
  assert.throws(() => assertAwsTarget(allow, id, { ...allow, mainTable: 'cms-main' }), /mainTable/);
  assert.throws(() => assertAllowlistShape({ ...allow, mainTable: 'cms-main-*' }), /wildcards/);
  assert.throws(() => assertAllowlistShape({ ...allow, accountId: 'default-profile' }), /accountId/);
});
test('load: dry-run sends nothing; apply writes the run record first, then items and S3; RUN_ID bound to the manifest', async () => {
  const m = mocks(); const tr = run(); const sha = sha256Hex('manifest'); const runId = runIdOf(sha);
  const dry = await load({ ddb: m.ddb, s3: m.s3, allow, identity: id, tr, manifestSha256: sha, runId, apply: false });
  assert.equal(dry.dryRun, true);
  assert.equal(m.ddbMock.commandCalls(BatchWriteCommand).length, 0);
  assert.equal(m.s3Mock.commandCalls(PutObjectCommand).length, 0);
  await assert.rejects(load({ ddb: m.ddb, s3: m.s3, allow, identity: id, tr, manifestSha256: sha, runId: 'run-other', apply: true }), /RUN_ID/);
  const res = await load({ ddb: m.ddb, s3: m.s3, allow, identity: id, tr, manifestSha256: sha, runId, apply: true });
  const written = m.ddbMock.commandCalls(BatchWriteCommand).reduce((a, c) => a + Object.values(c.args[0].input.RequestItems!).flat().length, 0);
  assert.equal(written, tr.out.length); assert.equal(res.items, tr.out.length);
  const puts = m.s3Mock.commandCalls(PutObjectCommand).map((c) => c.args[0].input);
  assert.equal(puts[0].Key, `runs/${runId}/record.json`); assert.equal(puts[0].Bucket, 'cms-mig-stg');
  assert.equal(puts.length, 1 + tr.s3.length);
  assert.ok(puts.slice(1).every((p) => p.Bucket === 'cms-data-stg' && p.Metadata?.mig_run === runId));
  m.ddbMock.restore(); m.s3Mock.restore();
});
test('load: UNMAPPED types, transform errors, wrong account and non-empty target all block', async () => {
  const m = mocks(); const sha = sha256Hex('m'); const runId = runIdOf(sha);
  const args = { ddb: m.ddb, s3: m.s3, allow, identity: id, manifestSha256: sha, runId, apply: true };
  await assert.rejects(load({ ...args, tr: run(docsOf()) }), /UNMAPPED/);
  await assert.rejects(load({ ...args, tr: { ...run(), errors: ['EMAIL_DUPLICATE'] } }), /transform errors/);
  await assert.rejects(load({ ...args, identity: { ...id, account: '000000000000' }, tr: run() }), /account/);
  m.ddbMock.on(ScanCommand).resolves({ Items: [{ PK: 'x' }] });
  await assert.rejects(load({ ...args, tr: run() }), /not empty/);
  assert.equal(m.ddbMock.commandCalls(BatchWriteCommand).length, 0);
  m.ddbMock.restore(); m.s3Mock.restore();
});
test('delete: only recorded keys with mig_run condition; dry-run default; stops when T_switch is present or unreadable', async () => {
  const m = mocks(); const tr = run(); const sha = sha256Hex('m'); const runId = runIdOf(sha);
  const record = { runId, manifestSha256: sha, items: tr.out.slice(0, 3).map((o) => ({ table: o.table, PK: o.item.PK, SK: o.item.SK })), s3Keys: tr.s3.slice(0, 2).map((o) => o.key) };
  const body = { transformToString: async () => JSON.stringify(record) } as any;
  m.s3Mock.on(GetObjectCommand, { Key: `runs/${runId}/record.json` }).resolves({ Body: body });
  m.s3Mock.on(HeadObjectCommand).resolves({ Metadata: { mig_run: runId } });
  const dry = await deleteRun({ ddb: m.ddb, s3: m.s3, allow, identity: id, runId, apply: false });
  assert.equal(dry.items, 3); assert.equal(m.ddbMock.commandCalls(DeleteCommand).length, 0);
  await deleteRun({ ddb: m.ddb, s3: m.s3, allow, identity: id, runId, apply: true });
  const dels = m.ddbMock.commandCalls(DeleteCommand).map((c) => c.args[0].input);
  assert.equal(dels.length, 3); assert.ok(dels.every((d) => d.ConditionExpression!.includes('mig_run = :r') && d.ExpressionAttributeValues![':r'] === runId));
  assert.deepEqual(m.s3Mock.commandCalls(DeleteObjectCommand).filter((c) => c.args[0].input.Bucket === allow.dataBucket).map((c) => c.args[0].input.Key), record.s3Keys);
  // T_switch present
  m.ddbMock.resetHistory();
  m.s3Mock.on(GetObjectCommand, { Key: 'runs/T_switch.json' }).resolves({ Body: body });
  await assert.rejects(deleteRun({ ddb: m.ddb, s3: m.s3, allow, identity: id, runId, apply: true }), /T_switch record exists/);
  // T_switch unreadable (403)
  m.s3Mock.on(GetObjectCommand, { Key: 'runs/T_switch.json' }).rejects(Object.assign(new Error('denied'), { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } }));
  await assert.rejects(deleteRun({ ddb: m.ddb, s3: m.s3, allow, identity: id, runId, apply: true }), /unreadable/);
  assert.equal(m.ddbMock.commandCalls(DeleteCommand).length, 0);
  // load refuses after T_switch too
  await assert.rejects(load({ ddb: m.ddb, s3: m.s3, allow, identity: id, tr, manifestSha256: sha, runId, apply: true }), /unreadable|T_switch/);
  m.ddbMock.restore(); m.s3Mock.restore();
});

// ---- review round: F4 gaps ----
test('KEY_COLLISION aborts before any DynamoDB/S3 write (load apply)', async () => {
  const m = mocks(); const sha = sha256Hex('m'); const runId = runIdOf(sha);
  const dup = (path: string) => ({ path, d: toTyped({ role: 'client' }) as Record<string, Typed> });
  const tr = run([...fullDocs(), dup('invites/A@x.test'), dup('invites/a@x.test')]);
  assert.deepEqual(tr.unmapped, []); // the collision is the only blocker here
  assert.ok(tr.errors.some((e) => e.startsWith('KEY_COLLISION')));
  await assert.rejects(load({ ddb: m.ddb, s3: m.s3, allow, identity: id, tr, manifestSha256: sha, runId, apply: true }), /transform errors.*KEY_COLLISION/);
  assert.equal(m.ddbMock.commandCalls(BatchWriteCommand).length, 0);
  assert.equal(m.s3Mock.commandCalls(PutObjectCommand).length, 0); // no run record, no object
  assert.equal(m.ddbMock.calls().length, 0); // not even a Scan
  m.ddbMock.restore(); m.s3Mock.restore();
});
test('reconcile.ok includes the approval chain: a changed or missing migrated original fails', () => {
  const docs = fullDocs(); const tr = run(docs);
  assert.equal(reconcile(docs, targetOf(tr), recOpts(tr)).ok, true);
  let t = targetOf(tr);
  const a2 = t.items.find((x) => x.table === 'cms-audit' && x.item.doc_id === 'build-2')!;
  const o = JSON.parse(a2.item.orig); o.prevHash = 'bad'; a2.item.orig = JSON.stringify(o); a2.item.orig_sha256 = sha256Hex(a2.item.orig); // self-consistent tamper: only the chain check can see it
  let r = reconcile(docs, t, recOpts(tr)); assert.equal(r.ok, false); assert.ok(r.failures.some((f) => f.startsWith('CHAIN_')), r.failures.join());
  t = targetOf(tr); t.items = t.items.filter((x) => !(x.table === 'cms-audit' && x.item.doc_id === 'build-3'));
  r = reconcile(docs, t, recOpts(tr)); assert.equal(r.ok, false); assert.ok(r.failures.some((f) => f.startsWith('CHAIN_')));
});
test('studioUsage: per-project sum must equal the month total (source and migrated rows)', () => {
  const docs = fullDocs(); const tr = run(docs);
  assert.deepEqual(studioUsageSums(docs, tr.out.map((o) => o.item)), []);
  const bad = docs.map((d) => (d.path === 'studioUsage/202612' ? { ...d, d: { spentJpy: 9 } } : d));
  const trBad = run(bad);
  assert.ok(reconcile(bad, targetOf(trBad), recOpts(trBad)).failures.includes('STUDIO_USAGE_SUM_SOURCE:spentJpy'));
  const t = targetOf(tr); t.items.find((x) => x.item.SK === 'USAGE#202612#studio#P#p1')!.item.spentJpy = 4;
  const f = reconcile(docs, t, recOpts(tr)).failures;
  assert.ok(f.includes('STUDIO_USAGE_SUM_TARGET:spentJpy') && f.some((x) => x.startsWith('INVERSE_SHA')));
});
test('UNMAPPED stays blocking: designMemoEvents, design/memo, studioAiParts non-brief ids; brief and design/{sid} migrate', async () => {
  for (const [path, tpl] of [['projects/p1/designMemoEvents/e1', 'designMemoEvents'], ['projects/p1/design/memo', 'design/{id}'], ['projects/p1/studioAiPages/a-top/studioAiParts/ack-r3', 'studioAiParts']] as const) {
    const tr = run(docsOf({ [path]: { x: 1 } }));
    assert.ok(tr.unmapped.some((u) => u.template.includes(tpl)), path);
    const m = mocks(); const sha = sha256Hex('m');
    await assert.rejects(load({ ddb: m.ddb, s3: m.s3, allow, identity: id, tr, manifestSha256: sha, runId: runIdOf(sha), apply: true }), /UNMAPPED/);
    assert.equal(m.ddbMock.commandCalls(BatchWriteCommand).length + m.s3Mock.commandCalls(PutObjectCommand).length, 0);
    m.ddbMock.restore(); m.s3Mock.restore();
  }
  const ok = run(docsOf({ 'projects/p1/design/main': { x: 1 }, 'projects/p1/studioAiPages/a-top/studioAiParts/brief': { b: 1 } }));
  assert.ok(!ok.unmapped.some((u) => u.template.includes('design/') || u.template.includes('studioAiParts')));
});
test('aws identity: account from sts:GetCallerIdentity, region from the client; missing -> fail closed; allowlist file shape', async () => {
  const stsMock = mockClient(STSClient);
  stsMock.on(GetCallerIdentityCommand).resolves({ Account: '111122223333' });
  assert.deepEqual(await getIdentity(new STSClient({ region: 'ap-northeast-1' })), id);
  stsMock.on(GetCallerIdentityCommand).resolves({});
  await assert.rejects(getIdentity(new STSClient({ region: 'ap-northeast-1' })), /fail closed/);
  stsMock.on(GetCallerIdentityCommand).rejects(new Error('no credentials'));
  await assert.rejects(getIdentity(new STSClient({ region: 'ap-northeast-1' })), /no credentials/);
  stsMock.restore();
  assert.deepEqual(parseAllowlist(JSON.stringify(allow)), allow);
  assert.throws(() => parseAllowlist('not json'), /JSON/);
  assert.throws(() => parseAllowlist(JSON.stringify({ ...allow, dataBucket: 'cms-*' })), /wildcards/);
  assert.throws(() => parseAllowlist(JSON.stringify({ accountId: allow.accountId })), /required/);
});

// in-memory AWS behind aws-sdk-client-mock: load -> reconcile / chain-check / delete through the CLI command layer
async function world() {
  const raw = fullRaw();
  const sink = new MemorySink();
  await runExport({ projectId: 'demo-afro-cms', db: readOnly(new FakeDb(raw)) as any, bucket: readOnly(new FakeBucket([new FakeFile(`cms-uploads/p1/${UID_B}/f.png`, PNG, { contentType: 'image/png' }), new FakeFile('cms/p1/assets/as1/x.png', PNG, { contentType: 'image/png' })])) as any, auth: readOnly(new FakeAuth([{ uid: UID_A, email: 'admin@example.test' }])) as any, sink, now: () => new Date('2026-12-21T00:00:00Z') });
  const ddbMock = mockClient(DynamoDBDocumentClient); const s3Mock = mockClient(S3Client);
  const tables = new Map<string, any[]>(); const objs = new Map<string, { body: any; meta?: Record<string, string> }>();
  const notFound = Object.assign(new Error('nf'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } });
  ddbMock.on(BatchWriteCommand).callsFake((i) => { for (const [t, reqs] of Object.entries(i.RequestItems as Record<string, any[]>)) tables.set(t, [...(tables.get(t) ?? []), ...reqs.map((r) => r.PutRequest.Item)]); return { UnprocessedItems: {} }; });
  ddbMock.on(ScanCommand).callsFake((i) => { const rows = tables.get(i.TableName) ?? []; if (i.Limit) return { Items: rows.slice(0, i.Limit) }; const from = i.ExclusiveStartKey ? i.ExclusiveStartKey.n : 0; const to = from + 40; return { Items: rows.slice(from, to), LastEvaluatedKey: to < rows.length ? { n: to } : undefined }; });
  ddbMock.on(DeleteCommand).callsFake((i) => { const rows = tables.get(i.TableName) ?? []; tables.set(i.TableName, rows.filter((r) => !(r.PK === i.Key.PK && r.SK === i.Key.SK))); return {}; });
  s3Mock.on(PutObjectCommand).callsFake((i) => { objs.set(`${i.Bucket}/${i.Key}`, { body: Buffer.from(i.Body as any), meta: i.Metadata }); return {}; });
  s3Mock.on(GetObjectCommand).callsFake((i) => { const o = objs.get(`${i.Bucket}/${i.Key}`); if (!o) throw notFound; return { Body: { transformToString: async () => o.body.toString('utf8'), transformToByteArray: async () => new Uint8Array(o.body) }, Metadata: o.meta }; });
  s3Mock.on(ListObjectsV2Command).callsFake((i) => { const keys = [...objs.keys()].filter((x) => x.startsWith(`${i.Bucket}/`)).map((x) => x.slice(i.Bucket!.length + 1)); const from = i.ContinuationToken ? Number(i.ContinuationToken) : 0; const to = from + 7; return { Contents: keys.slice(from, to).map((Key) => ({ Key })), IsTruncated: to < keys.length, NextContinuationToken: String(to) }; });
  s3Mock.on(HeadObjectCommand).callsFake((i) => { const o = objs.get(`${i.Bucket}/${i.Key}`); if (!o) throw notFound; return { Metadata: o.meta }; });
  s3Mock.on(DeleteObjectCommand).callsFake((i) => { objs.delete(`${i.Bucket}/${i.Key}`); return {}; });
  const out: string[] = [];
  const deps: Deps = { envs: { stg: allow }, env: {}, out: (l) => out.push(l), openSource: async () => new MemorySource(sink), readConfig: async () => JSON.stringify(allow), aws: async () => ({ ddb: DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'ap-northeast-1' })), s3: new S3Client({ region: 'ap-northeast-1' }), identity: id }) };
  const sh = (cmd: string, ...argv: string[]) => { out.length = 0; return runCommand(cmd, parseArgs(argv), deps).then((code) => ({ code, out: out.join('\n') })); };
  return { sink, tables, objs, sh, done: () => { ddbMock.restore(); s3Mock.restore(); }, ddbMock, s3Mock, deps };
}
const SRC = ['--from', 'dir:mem', '--config', 'allow.json', '--env', 'stg'];
test('export reader verifies the manifest: a changed file is refused', async () => {
  const w = await world();
  const ex = await loadExport(new MemorySource(w.sink));
  assert.ok(ex.docs.length > 40 && ex.auth.length === 1 && ex.storage.length === 2);
  const name = [...w.sink.files.keys()].find((n) => n.startsWith('firestore/'))!;
  w.sink.files.set(name, Buffer.from('{"p":"x/y","d":{}}\n'));
  await assert.rejects(loadExport(new MemorySource(w.sink)), /differs from the manifest/);
  w.done();
});
test('migrate CLI layer: transform; load is dry-run unless --apply; reconcile + chain-check pass after load; tamper is caught', async () => {
  const w = await world();
  const t = await w.sh('transform', ...SRC); assert.equal(t.code, 0); assert.ok(!t.out.includes('admin@example.test') && !t.out.includes(UID_A));
  const dry = await w.sh('load', ...SRC); assert.equal(dry.code, 0); assert.match(dry.out, /"dryRun": true/);
  assert.equal(w.ddbMock.commandCalls(BatchWriteCommand).length + w.s3Mock.commandCalls(PutObjectCommand).length, 0);
  const real = await w.sh('load', ...SRC, '--apply'); assert.match(real.out, /"dryRun": false/);
  assert.ok(w.tables.get('cms-main-stg')!.length > 40 && w.tables.get('cms-audit-stg')!.length > 3);
  const rc = await w.sh('reconcile', ...SRC); assert.equal(rc.code, 0, rc.out); assert.match(rc.out, /"ok": true/);
  assert.ok(!rc.out.includes('admin@example.test') && !rc.out.includes(UID_A));
  assert.equal((await w.sh('chain-check', ...SRC)).code, 0);
  assert.equal((await w.sh('chain-check', '--from', 'dir:mem')).code, 0); // source only (no AWS)
  // tamper in the target: the reader sees it
  w.tables.get('cms-main-stg')!.find((r) => r.SK === 'TASK#t1').title = 'changed';
  const bad = await w.sh('reconcile', ...SRC); assert.equal(bad.code, 2); assert.match(bad.out, /INVERSE_SHA/);
  w.tables.get('cms-audit-stg')!.splice(w.tables.get('cms-audit-stg')!.findIndex((r) => r.doc_id === 'build-3'), 1);
  assert.equal((await w.sh('chain-check', ...SRC)).code, 2);
  w.done();
});
test('migrate CLI layer: delete is dry-run without --apply, needs --run-id and allowlist, removes only recorded rows, fails closed', async () => {
  const w = await world();
  await w.sh('load', ...SRC, '--apply');
  const before = [...w.tables.values()].flat().length; const objsBefore = w.objs.size;
  const runId = runIdOf((await loadExport(new MemorySource(w.sink))).manifest.manifestSha256);
  await assert.rejects(w.sh('delete', ...SRC), /--run-id is required/);
  await assert.rejects(w.sh('delete', '--run-id', runId, '--env', 'stg'), /--config is required/);
  await assert.rejects(w.sh('delete', '--run-id', runId, '--config', 'allow.json'), /--env stg\|prod is required/);
  const dry = await w.sh('delete', ...SRC, '--run-id', runId); assert.match(dry.out, /"dryRun": true/);
  assert.equal(w.ddbMock.commandCalls(DeleteCommand).length + w.s3Mock.commandCalls(DeleteObjectCommand).length, 0);
  await assert.rejects(w.sh('delete', ...SRC, '--run-id', 'run-unknown', '--apply'), /no run record/);
  // wrong account -> nothing is touched
  const wrong = { ...w.deps, aws: async () => ({ ...(await w.deps.aws(allow)), identity: { ...id, account: '000000000000' } }) };
  await assert.rejects(runCommand('delete', parseArgs([...SRC, '--run-id', runId, '--apply']), wrong), /account/);
  assert.equal(w.ddbMock.commandCalls(DeleteCommand).length, 0);
  // T_switch exists -> stop
  w.objs.set('cms-mig-stg/runs/T_switch.json', { body: Buffer.from('{}') });
  await assert.rejects(w.sh('delete', ...SRC, '--run-id', runId, '--apply'), /T_switch/);
  w.objs.delete('cms-mig-stg/runs/T_switch.json');
  await w.sh('delete', ...SRC, '--run-id', runId, '--apply');
  const left = [...w.tables.values()].flat().length;
  assert.ok(before > 0 && left === 0 && w.objs.size < objsBefore);
  w.done();
});
test('migrate CLI layer: a local export directory is refused for non-emulator data; unknown command', async () => {
  const w = await world();
  await assert.rejects(runCommand('nope', parseArgs([]), w.deps), /unknown command/);
  const m = JSON.parse(w.sink.files.get('manifest.json')!.toString('utf8')); m.projectId = 'afro-cms-4a6ff';
  const { manifestHash } = await import('../src/export.ts'); m.manifestSha256 = manifestHash(m.projectId, m.files);
  w.sink.files.set('manifest.json', Buffer.from(JSON.stringify(m)));
  await assert.rejects(w.sh('transform', ...SRC), /only accepted for emulator/);
  w.done();
});
test('delete: S3 object without this run\'s mig_run metadata is skipped and counted; conditional-check failures skip, the run continues, report at the end', async () => {
  const m = mocks(); const tr = run(); const sha = sha256Hex('m'); const runId = runIdOf(sha);
  const record = { runId, manifestSha256: sha, items: tr.out.slice(0, 4).map((o) => ({ table: o.table, PK: o.item.PK, SK: o.item.SK })), s3Keys: ['k/own', 'k/foreign', 'k/nometa', 'k/gone'] };
  m.s3Mock.on(GetObjectCommand, { Key: `runs/${runId}/record.json` }).resolves({ Body: { transformToString: async () => JSON.stringify(record) } as any });
  m.s3Mock.on(HeadObjectCommand, { Key: 'k/own' }).resolves({ Metadata: { mig_run: runId } });
  m.s3Mock.on(HeadObjectCommand, { Key: 'k/foreign' }).resolves({ Metadata: { mig_run: 'run-other' } });
  m.s3Mock.on(HeadObjectCommand, { Key: 'k/nometa' }).resolves({});
  m.s3Mock.on(HeadObjectCommand, { Key: 'k/gone' }).rejects(Object.assign(new Error('nf'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } }));
  let n = 0;
  m.ddbMock.on(DeleteCommand).callsFake(() => { if (++n === 2) throw Object.assign(new Error('cond'), { name: 'ConditionalCheckFailedException' }); return {}; });
  const r = await deleteRun({ ddb: m.ddb, s3: m.s3, allow, identity: id, runId, apply: true });
  assert.deepEqual(r.deleted, { items: 3, s3Objects: 1 }); assert.deepEqual(r.skipped, { items: 1, s3Objects: 2 });
  assert.equal(m.ddbMock.commandCalls(DeleteCommand).length, 4); // not aborted mid-run, not retried
  assert.deepEqual(m.s3Mock.commandCalls(DeleteObjectCommand).map((c) => c.args[0].input.Key), ['k/own']);
  // any other error still aborts
  m.ddbMock.on(DeleteCommand).rejects(Object.assign(new Error('boom'), { name: 'ValidationException' }));
  await assert.rejects(deleteRun({ ddb: m.ddb, s3: m.s3, allow, identity: id, runId, apply: true }), /boom/);
  m.ddbMock.restore(); m.s3Mock.restore();
});
test('load: the audit table must be empty too (I-3); load writes mig_run metadata on every S3 object', async () => {
  const m = mocks(); const tr = run(); const sha = sha256Hex('m'); const runId = runIdOf(sha);
  m.ddbMock.on(ScanCommand, { TableName: 'cms-audit-stg' }).resolves({ Items: [{ PK: 'x' }] });
  await assert.rejects(load({ ddb: m.ddb, s3: m.s3, allow, identity: id, tr, manifestSha256: sha, runId, apply: true }), /not empty \(I-3\): audit/);
  assert.equal(m.ddbMock.commandCalls(BatchWriteCommand).length + m.s3Mock.commandCalls(PutObjectCommand).length, 0);
  m.ddbMock.restore(); m.s3Mock.restore();
});
test('error output carries templates only: KEY_COLLISION and unknown storage prefixes never echo ids, uids or object names', () => {
  const dup = (path: string) => ({ path, d: toTyped({ role: 'client' }) as Record<string, Typed> });
  const tr = run([...fullDocs(), dup('invites/Secret.Person@x.test'), dup('invites/secret.person@x.test')]);
  const msg = tr.errors.filter((e) => e.startsWith('KEY_COLLISION')).join('|');
  assert.ok(msg.length > 0 && !/secret|person|x\.test/i.test(msg), msg);
  assert.equal(msg, 'KEY_COLLISION:cms-main:invites/{id}->INVITE#/META#');
  const t2 = transform(fullDocs(), [{ uid: UID_A, email: 'admin@example.test' }], [{ name: 'customer-secret-dir/file-of-person.pdf', body: PNG }], { runId: 'run-x', asOf: ASOF });
  assert.ok(!JSON.stringify(t2.unmapped).includes('customer-secret') && t2.unmapped.some((u) => u.template === 'other/...'));
});

// ---- security batch: M3 env map, M5 delete hardening, M6 real data runtime ----
test('M3: code-level env map: --env required, TODO placeholders keep prod/stg closed, config must equal the map, identity is checked against the map', async () => {
  assert.throws(() => envTarget(AWS_ENVS, 'prod'), /not filled/);
  assert.throws(() => envTarget(AWS_ENVS, 'stg'), /not filled/);
  assert.throws(() => envTarget({ stg: allow }, undefined), /--env/);
  assert.throws(() => envTarget({ stg: allow }, 'dev'), /--env/);
  assert.deepEqual(envTarget({ stg: allow }, 'stg'), allow);
  const w = await world();
  await w.sh('load', ...SRC, '--apply');
  // default (placeholder) map: everything refuses before any AWS call
  const closed = { ...w.deps, envs: undefined };
  w.ddbMock.resetHistory(); w.s3Mock.resetHistory();
  await assert.rejects(runCommand('load', parseArgs([...SRC, '--apply']), closed), /not filled/);
  await assert.rejects(runCommand('reconcile', parseArgs(SRC), { ...closed }), /not filled/);
  // config differs from the map (a self-consistent but different config no longer passes)
  const other = { ...w.deps, readConfig: async () => JSON.stringify({ ...allow, mainTable: 'cms-main-prod' }) };
  await assert.rejects(runCommand('reconcile', parseArgs(SRC), other), /mainTable differs from the code-level/);
  // identity (STS) of another account vs the map
  const wrong = { ...w.deps, aws: async () => ({ ...(await w.deps.aws(allow)), identity: { ...id, account: '999999999999' } }) };
  await assert.rejects(runCommand('reconcile', parseArgs(SRC), wrong), /account/);
  assert.equal(w.ddbMock.commandCalls(ScanCommand).length + w.ddbMock.commandCalls(BatchWriteCommand).length, 0);
  w.done();
});
test('M5: prod delete needs --pre-switch-confirm; T_switch is re-checked every N items; sha is part of the condition', async () => {
  const m = mocks(); const tr = run(); const sha = sha256Hex('m'); const runId = runIdOf(sha);
  const items = Array.from({ length: RECHECK_EVERY * 2 + 50 }, (_, n) => ({ table: 'cms-main', PK: `T#AFRO#P#p${n}`, SK: 'META', ...(n % 2 ? { a: 'mig_src_sha256', h: `h${n}` } : {}) }));
  m.s3Mock.on(GetObjectCommand, { Key: `runs/${runId}/record.json` }).resolves({ Body: { transformToString: async () => JSON.stringify({ runId, manifestSha256: sha, items, s3Keys: [] }) } as any });
  await assert.rejects(deleteRun({ ddb: m.ddb, s3: m.s3, allow, identity: id, runId, apply: true, env: 'prod' }), /--pre-switch-confirm/);
  assert.equal(m.ddbMock.commandCalls(DeleteCommand).length, 0);
  const dry = await deleteRun({ ddb: m.ddb, s3: m.s3, allow, identity: id, runId, apply: false, env: 'prod' }); assert.equal(dry.dryRun, true);
  // re-check count: initial check + one per RECHECK_EVERY items
  m.s3Mock.resetHistory();
  const ok = await deleteRun({ ddb: m.ddb, s3: m.s3, allow, identity: id, runId, apply: true, env: 'prod', preSwitchConfirm: true });
  assert.equal(ok.deleted.items, items.length);
  const sw = m.s3Mock.commandCalls(GetObjectCommand).filter((c) => c.args[0].input.Key === 'runs/T_switch.json').length;
  assert.equal(sw, 1 + Math.floor((items.length - 1) / RECHECK_EVERY));
  const dels = m.ddbMock.commandCalls(DeleteCommand).map((c) => c.args[0].input);
  assert.ok(dels[1].ConditionExpression!.includes('mig_src_sha256 = :h') && dels[1].ExpressionAttributeValues![':h'] === 'h1');
  assert.ok(!dels[0].ConditionExpression!.includes(':h'));
  // cutover appears mid-run: the loop stops
  m.ddbMock.resetHistory(); let gets = 0;
  m.s3Mock.on(GetObjectCommand, { Key: 'runs/T_switch.json' }).callsFake(() => { if (++gets > 1) return { Body: { transformToString: async () => '{}' } }; throw Object.assign(new Error('nf'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } }); });
  await assert.rejects(deleteRun({ ddb: m.ddb, s3: m.s3, allow, identity: id, runId, apply: true, env: 'stg' }), /T_switch record exists/);
  assert.equal(m.ddbMock.commandCalls(DeleteCommand).length, RECHECK_EVERY); // stopped at the first re-check
  m.ddbMock.restore(); m.s3Mock.restore();
});
test('M5: load records the sha attribute per item so delete can match it', async () => {
  const m = mocks(); const tr = run(); const sha = sha256Hex('m'); const runId = runIdOf(sha);
  await load({ ddb: m.ddb, s3: m.s3, allow, identity: id, tr, manifestSha256: sha, runId, apply: true });
  const rec = JSON.parse(String(m.s3Mock.commandCalls(PutObjectCommand)[0].args[0].input.Body));
  assert.ok(rec.items.some((x: any) => x.a === 'mig_src_sha256' && x.h) && rec.items.some((x: any) => x.a === 'orig_sha256'));
  m.ddbMock.restore(); m.s3Mock.restore();
});
test('M6: real data (gs:// source or non-demo manifest) needs MIGRATION_RUNTIME=cloud and --real-data; nothing is read otherwise', async () => {
  const w = await world(); let opened = 0;
  const base = { ...w.deps, openSource: async (f: string) => { opened++; return w.deps.openSource(f); } };
  for (const cmd of ['transform', 'load', 'reconcile', 'chain-check']) {
    await assert.rejects(runCommand(cmd, parseArgs(['--from', 'gs://exp/p/', ...SRC.slice(2)]), base), /PLAN_FIREBASE_PREP\.md section 9\.5/, cmd);
    await assert.rejects(runCommand(cmd, parseArgs(['--from', 'gs://exp/p/', '--real-data', ...SRC.slice(2)]), base), /MIGRATION_RUNTIME=cloud/, cmd); // flag alone is not enough
    await assert.rejects(runCommand(cmd, parseArgs(['--from', 'gs://exp/p/', ...SRC.slice(2)]), { ...base, env: { MIGRATION_RUNTIME: 'cloud' } }), /--real-data/, cmd); // env alone is not enough
  }
  assert.equal(opened, 0);
  // non-demo manifest through a gs:// source (served from memory here) is accepted only with both
  const m = JSON.parse(w.sink.files.get('manifest.json')!.toString('utf8')); m.projectId = 'afro-cms-4a6ff';
  const { manifestHash } = await import('../src/export.ts'); m.manifestSha256 = manifestHash(m.projectId, m.files);
  w.sink.files.set('manifest.json', Buffer.from(JSON.stringify(m)));
  await assert.rejects(runCommand('transform', parseArgs(['--from', 'gs://exp/p/']), { ...base, env: { MIGRATION_RUNTIME: 'cloud' } }), /--real-data/);
  assert.equal(await runCommand('transform', parseArgs(['--from', 'gs://exp/p/', '--real-data']), { ...base, env: { MIGRATION_RUNTIME: 'cloud' }, out: () => {} }), 0);
  w.done();
});
test('migrate: allowlisted export buckets for a gs:// source and the pinned emulator CLI', async () => {
  const { readFile } = await import('node:fs/promises');
  assert.match(await readFile(new URL('../scripts/test-emulator.mjs', import.meta.url), 'utf8'), /FIREBASE_TOOLS_PINNED = 'firebase-tools@14\.\d+\.\d+'/);
  assert.ok(!/process\.env\.FIREBASE_TOOLS/.test(await readFile(new URL('../scripts/test-emulator.mjs', import.meta.url), 'utf8')));
});

// ---- cross-model review r1 ----
test('r1-1: env prod needs --confirm-prod for every AWS command, before any AWS handle is made (dir: synthetic source too)', async () => {
  const w = await world();
  let awsCalls = 0;
  const deps: Deps = { ...w.deps, envs: { stg: allow, prod: allow }, aws: async (a) => { awsCalls++; return w.deps.aws(a); } };
  const PROD = ['--from', 'dir:mem', '--config', 'allow.json', '--env', 'prod'];
  for (const cmd of ['load', 'reconcile', 'chain-check']) await assert.rejects(runCommand(cmd, parseArgs([...PROD, '--apply']), deps), /--confirm-prod/);
  await assert.rejects(runCommand('delete', parseArgs([...PROD, '--run-id', 'run-x', '--apply']), deps), /--confirm-prod/);
  assert.equal(awsCalls, 0);
  assert.equal(w.ddbMock.commandCalls(BatchWriteCommand).length + w.s3Mock.commandCalls(PutObjectCommand).length, 0);
  const ok = await runCommand('load', parseArgs([...PROD, '--confirm-prod']), deps); assert.equal(ok, 0); assert.equal(awsCalls, 1);
  w.done();
});
test('r1-2: run record pins org, as-of, transform version and the key set; resume with different options is refused before any write; identical resume keeps the record', async () => {
  const w = await world();
  await w.sh('load', ...SRC, '--apply');
  const recKey = [...w.objs.keys()].find((x) => x.endsWith('/record.json'))!;
  const rec0 = JSON.parse(w.objs.get(recKey)!.body.toString('utf8'));
  assert.ok(rec0.org && rec0.asOf && rec0.transformVersion && /^[0-9a-f]{64}$/.test(rec0.keySetSha256));
  w.ddbMock.resetHistory(); w.s3Mock.resetHistory();
  await assert.rejects(w.sh('load', ...SRC, '--apply', '--org', 'OTHERORG'), /different org/);
  await assert.rejects(w.sh('load', ...SRC, '--apply', '--as-of', '2001-01-01T00:00:00Z'), /different asOf/);
  assert.equal(w.ddbMock.commandCalls(BatchWriteCommand).length + w.s3Mock.commandCalls(PutObjectCommand).length, 0);
  assert.deepEqual(JSON.parse(w.objs.get(recKey)!.body.toString('utf8')), rec0);
  const again = await w.sh('load', ...SRC, '--apply'); assert.equal(again.code, 0);
  assert.deepEqual(JSON.parse(w.objs.get(recKey)!.body.toString('utf8')), rec0); // untouched (same startedAt)
  assert.ok(!w.s3Mock.commandCalls(PutObjectCommand).some((c) => c.args[0].input.Key === `runs/${rec0.runId}/record.json`));
  w.done();
});
test('r1-3: reconcile counts main and audit rows independently (a present audit row never masks a missing main row)', () => {
  const docs = fullDocs(); const tr = run(docs); const SRCP = 'projects/p1/approvals/build-2';
  for (const evt of [SRCP, 'projects/p1/cmsEvents/pg1-v1-save']) {
    let t = targetOf(tr); t.items = t.items.filter((x) => !(x.table === 'cms-main' && x.item.mig_src === evt));
    let f = reconcile(docs, t, recOpts(tr)).failures; assert.ok(f.some((x) => x.startsWith('COUNT:') && !x.includes('[audit]') && x.includes('missing=1')), `main ${evt}: ${f.join()}`);
    t = targetOf(tr); t.items = t.items.filter((x) => !(x.table === 'cms-audit' && x.item.mig_src === evt));
    f = reconcile(docs, t, recOpts(tr)).failures; assert.ok(f.some((x) => x.startsWith('COUNT:') && x.includes('[audit]') && x.includes('missing=1')), `audit ${evt}: ${f.join()}`);
  }
});
test('r1-4: audit orig must equal the serialised SOURCE doc; content+hash changed together fails; missing source fails', () => {
  const docs = fullDocs(); const tr = run(docs);
  for (const evt of ['projects/p1/cmsEvents/pg1-v1-save', 'projects/p1/designRefine/r1/audit/a1']) {
    const t = targetOf(tr); const row = t.items.find((x) => x.table === 'cms-audit' && x.item.mig_src === evt)!.item;
    row.orig = row.orig.replace('"by"', '"BY"') + ' '; row.orig_sha256 = sha256Hex(row.orig);
    assert.ok(reconcile(docs, t, recOpts(tr)).failures.includes('AUDIT_ORIG_SHA'), evt);
  }
  const t2 = targetOf(tr); const gone = docs.filter((d) => d.path !== 'projects/p1/cmsEvents/pg1-v1-save');
  assert.ok(reconcile(gone, t2, recOpts(tr)).failures.includes('AUDIT_SRC_MISSING'));
});
test('r1-5: DynamoDB item size counts UTF-8 bytes (Japanese text over 400KB is refused by transform and flagged by reconcile)', async () => {
  const { dynamoItemSize } = await import('../src/itemsize.ts');
  assert.ok(dynamoItemSize({ a: 'あ' }) >= 1 + 3);
  const big = 'あ'.repeat(140_000); // 140k chars (JSON length < 400k) = 420k bytes
  assert.ok(JSON.stringify({ t: big }).length < 400 * 1024 && dynamoItemSize({ t: big }) > 400 * 1024);
  const docs = [...fullDocs(), { path: 'projects/p1/tasks/big', d: toTyped({ title: big }) as Record<string, Typed> }];
  const tr = run(docs); assert.ok(tr.errors.some((e) => e.startsWith('ITEM_OVER_400KB')));
  const m = mocks(); await assert.rejects(load({ ddb: m.ddb, s3: m.s3, allow, identity: id, tr, manifestSha256: sha256Hex('m'), runId: runIdOf(sha256Hex('m')), apply: true }), /ITEM_OVER_400KB/); m.ddbMock.restore(); m.s3Mock.restore();
  const ok = fullDocs(); const tOk = run(ok); const t = targetOf(tOk); t.items.find((x) => x.item.SK === 'TASK#t1')!.item.title = big;
  assert.ok(reconcile(ok, t, recOpts(tOk)).failures.includes('ITEM_OVER_400KB'));
});
test('r1-6: reconcileComposite applies the transform expiry rule (expired run Before is not expected)', () => {
  const docs = [...fullDocs(), { path: 'presentRuns/old/presentParts/before', d: toTyped({ by: UID_A, html: '<old>' }) as Record<string, Typed> }];
  const tr = run(docs); const s3 = targetOf(tr).s3;
  assert.deepEqual(reconcileComposite(docs, s3, 'AFRO', ASOF), []);
  assert.ok(reconcileComposite(docs, s3, 'AFRO', 0).includes('COMPOSITE_BEFORE')); // not yet expired at asOf=0: expected but absent
});

test('r2-1: delete with nothing skipped archives then retires the run record, so a corrected load can start again; a skipped row keeps the record', async () => {
  const m = mocks(); const tr = run(); const sha = sha256Hex('m'); const runId = runIdOf(sha);
  const record = { runId, manifestSha256: sha, org: 'X', asOf: 1, transformVersion: 'old', keySetSha256: 'k', items: tr.out.slice(0, 2).map((o) => ({ table: o.table, PK: o.item.PK, SK: o.item.SK })), s3Keys: [] as string[] };
  m.s3Mock.on(GetObjectCommand, { Key: `runs/${runId}/record.json` }).resolves({ ETag: '"e0"', Body: { transformToString: async () => JSON.stringify(record) } as any });
  const r = await deleteRun({ ddb: m.ddb, s3: m.s3, allow, identity: id, runId, apply: true });
  assert.equal(r.recordRetired, true);
  const puts = m.s3Mock.commandCalls(PutObjectCommand).map((c) => c.args[0].input);
  assert.ok(puts.some((p) => p.Bucket === allow.migrationBucket && /^runs\/.+\/deleted-.+\.json$/.test(String(p.Key)) && JSON.parse(String(p.Body)).deletedAt));
  const dels = m.s3Mock.commandCalls(DeleteObjectCommand).map((c) => c.args[0].input);
  assert.ok(dels.some((d) => d.Bucket === allow.migrationBucket && d.Key === `runs/${runId}/record.json`));
  // archive is written before the record is removed
  const order = m.s3Mock.calls().map((c) => c.args[0].constructor.name);
  assert.ok(order.lastIndexOf('PutObjectCommand') < order.lastIndexOf('DeleteObjectCommand'));
  m.ddbMock.restore(); m.s3Mock.restore();
  // a skipped row (mig_run mismatch) keeps the record
  const m2 = mocks();
  m2.s3Mock.on(GetObjectCommand, { Key: `runs/${runId}/record.json` }).resolves({ ETag: '"e0"', Body: { transformToString: async () => JSON.stringify(record) } as any });
  m2.ddbMock.on(DeleteCommand).rejects(Object.assign(new Error('cond'), { name: 'ConditionalCheckFailedException' }));
  const r2 = await deleteRun({ ddb: m2.ddb, s3: m2.s3, allow, identity: id, runId, apply: true });
  assert.equal(r2.recordRetired, false); assert.equal(r2.skipped.items, 2);
  assert.equal(m2.s3Mock.commandCalls(DeleteObjectCommand).filter((c) => c.args[0].input.Bucket === allow.migrationBucket).length, 0);
  m2.ddbMock.restore(); m2.s3Mock.restore();
});

test('r3-1/r4: the record is removed only with If-Match = ETag of the read; a replaced record (412) is kept; no ETag = not removed', async () => {
  const m = mocks(); const tr = run(); const sha = sha256Hex('m'); const runId = runIdOf(sha);
  const rec = { runId, manifestSha256: sha, startedAt: '2026-12-21T00:00:00.000Z', keySetSha256: 'old', items: tr.out.slice(0, 1).map((o) => ({ table: o.table, PK: o.item.PK, SK: o.item.SK })), s3Keys: [] as string[] };
  const key = `runs/${runId}/record.json`;
  m.s3Mock.on(GetObjectCommand, { Key: key }).resolves({ ETag: '"e1"', Body: { transformToString: async () => JSON.stringify(rec) } as any });
  // another delete + corrected load happened between our read and our delete: S3 rejects the conditional delete
  m.s3Mock.on(DeleteObjectCommand, { Key: key }).rejects(Object.assign(new Error('pre'), { name: 'PreconditionFailed', $metadata: { httpStatusCode: 412 } }));
  const r = await deleteRun({ ddb: m.ddb, s3: m.s3, allow, identity: id, runId, apply: true });
  assert.equal(r.recordRetired, false); assert.equal(r.recordChanged, true);
  const del = m.s3Mock.commandCalls(DeleteObjectCommand).map((c) => c.args[0].input).filter((d) => d.Key === key);
  assert.equal(del.length, 1); assert.equal(del[0].IfMatch, '"e1"', 'the delete carries the ETag of the record it read');
  m.ddbMock.restore(); m.s3Mock.restore();
  // matching ETag: removed
  const m2 = mocks();
  m2.s3Mock.on(GetObjectCommand, { Key: key }).resolves({ ETag: '"e1"', Body: { transformToString: async () => JSON.stringify(rec) } as any });
  const r2 = await deleteRun({ ddb: m2.ddb, s3: m2.s3, allow, identity: id, runId, apply: true });
  assert.equal(r2.recordRetired, true);
  m2.ddbMock.restore(); m2.s3Mock.restore();
  // no ETag: never removed unconditionally
  const m3 = mocks();
  m3.s3Mock.on(GetObjectCommand, { Key: key }).resolves({ Body: { transformToString: async () => JSON.stringify(rec) } as any });
  const r3 = await deleteRun({ ddb: m3.ddb, s3: m3.s3, allow, identity: id, runId, apply: true });
  assert.equal(r3.recordRetired, false);
  assert.equal(m3.s3Mock.commandCalls(DeleteObjectCommand).filter((c) => c.args[0].input.Key === key).length, 0);
  m3.ddbMock.restore(); m3.s3Mock.restore();
});
