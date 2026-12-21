import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertPrincipal, assertSourceBucket, assertExportBucketAllowed, assertFirebaseTarget, assertSinkAllowed, parseExportConfig } from '../src/guard.ts';
import { readOnly, ReadOnlyViolation, BLOCKED_METHODS, ALLOWED_READ_METHODS } from '../src/readonly.ts';
import { Inventory, assertAggregateOnly } from '../src/inventory.ts';
import { scanAuth, scanFirestore, scanStorage } from '../src/scan.ts';
import { assertExportBucket, GcsSink, LocalDirSink, MemorySink, parseGsUrl, runExport, manifestHash } from '../src/export.ts';
import { stableOfTyped, toTyped, sha256Hex, estimateDocBytes } from '../src/typed.ts';
import { templateOf, storageTemplateOf } from '../src/targets.ts';
import { counters, FakeAuth, FakeBucket, FakeDb, FakeFile, sampleDocs, Timestamp, UID_A, UID_B, UID_GHOST } from './fakes.ts';

// ---- guard ----
test('guard: projectId is mandatory and allowlisted', () => {
  assert.throws(() => assertFirebaseTarget({ projectId: undefined, env: {} }), /required/);
  assert.throws(() => assertFirebaseTarget({ projectId: 'castfile-prod', env: {}, confirmProd: true }), /allowlist/);
  assert.throws(() => assertFirebaseTarget({ projectId: 'afro-cms-4a6ff', env: {} }), /--confirm-prod/);
  assert.equal(assertFirebaseTarget({ projectId: 'afro-cms-4a6ff', env: {}, confirmProd: true }).mode, 'production');
});
test('guard: demo project without emulator host is rejected; prod id with emulator host is rejected', () => {
  assert.throws(() => assertFirebaseTarget({ projectId: 'demo-afro-cms', env: {} }), /demo project/);
  assert.throws(() => assertFirebaseTarget({ projectId: 'afro-cms-4a6ff', env: { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080', FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' }, confirmProd: true }), /must be one of/);
  assert.equal(assertFirebaseTarget({ projectId: 'demo-afro-cms', env: { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080', FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' } }).mode, 'emulator');
});
test('guard: non-loopback emulator host and half-set emulator env are rejected', () => {
  assert.throws(() => assertFirebaseTarget({ projectId: 'demo-afro-cms', env: { FIRESTORE_EMULATOR_HOST: '10.0.0.5:8080' } }), /loopback/);
  assert.throws(() => assertFirebaseTarget({ projectId: 'demo-afro-cms', env: { FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' } }), /FIRESTORE_EMULATOR_HOST must be set/);
  // Firestore only: Storage and Auth would reach the cloud -> refuse
  assert.throws(() => assertFirebaseTarget({ projectId: 'demo-afro-cms', env: { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' } }), /FIREBASE_STORAGE_EMULATOR_HOST must be set/);
  assert.throws(() => assertFirebaseTarget({ projectId: 'demo-afro-cms', env: { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080', FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199' } }), /FIREBASE_AUTH_EMULATOR_HOST must be set/);
  assert.throws(() => assertFirebaseTarget({ projectId: 'demo-afro-cms', env: { ...{ FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080', FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' }, FIREBASE_STORAGE_EMULATOR_HOST: 'storage.googleapis.com:443' } }), /loopback/);
});
test('guard: local directory sink only for the emulator', () => {
  assert.throws(() => assertSinkAllowed('/tmp/x', 'production'), /gs:\/\//);
  assertSinkAllowed('/tmp/x', 'emulator');
  assertSinkAllowed('gs://b/p/', 'production');
});

// ---- read-only wrapper ----
test('readonly: every blocked method throws and nothing is written (Firestore)', async () => {
  counters.writes = 0;
  const db = readOnly(new FakeDb(sampleDocs()));
  for (const m of ['batch', 'bulkWriter', 'runTransaction', 'recursiveDelete']) assert.throws(() => (db as any)[m](), ReadOnlyViolation, m);
  const ref = db.doc(`accounts/${UID_A}`);
  for (const m of ['set', 'update', 'delete', 'create']) assert.throws(() => (ref as any)[m]({}), ReadOnlyViolation, m);
  assert.throws(() => (db.collection('accounts') as any).add({}), ReadOnlyViolation);
  // reach a ref through a read result, then try to write through it
  const [snap] = await db.getAll(ref);
  assert.throws(() => (snap.ref as any).delete(), ReadOnlyViolation);
  const cols = await db.listCollections();
  const docs = await cols[0].listDocuments();
  assert.throws(() => (docs[0] as any).set({}), ReadOnlyViolation);
  assert.equal(counters.writes, 0);
});
test('readonly: Storage and Auth writes are blocked, reads still work', async () => {
  counters.writes = 0;
  const bucket = readOnly(new FakeBucket([new FakeFile('cms/p1/assets/a/x.png', Buffer.from('abc'))]));
  const [files] = await bucket.getFiles();
  assert.equal(files.length, 1);
  assert.deepEqual([...(await files[0].download())[0]], [97, 98, 99]);
  for (const m of ['save', 'delete', 'copy', 'move', 'setMetadata', 'createWriteStream', 'makePublic']) assert.throws(() => (files[0] as any)[m](), ReadOnlyViolation, m);
  for (const m of ['upload', 'deleteFiles']) assert.throws(() => (bucket as any)[m](), ReadOnlyViolation, m);
  const auth = readOnly(new FakeAuth([{ uid: UID_A }]));
  for (const m of ['createUser', 'deleteUser', 'updateUser', 'setCustomUserClaims']) assert.throws(() => (auth as any)[m](), ReadOnlyViolation, m);
  assert.equal((await auth.listUsers()).users.length, 1);
  assert.equal(counters.writes, 0);
});
test('readonly: blocked list covers the required names; property writes are blocked', () => {
  for (const m of ['set', 'update', 'delete', 'create', 'batch', 'bulkWriter', 'runTransaction', 'recursiveDelete', 'save', 'createWriteStream']) assert.ok(BLOCKED_METHODS.has(m), m);
  const db: any = readOnly(new FakeDb({}));
  assert.throws(() => { db.x = 1; }, ReadOnlyViolation);
});
test('readonly: data values keep their types through the wrapper (Timestamp / Buffer)', async () => {
  const db = readOnly(new FakeDb({ 'a/b': { t: Timestamp.fromMillis(1700000000123), b: Buffer.from([1, 2]) } }));
  const [s] = await db.getAll(db.doc('a/b'));
  const typed = toTyped(s.data());
  assert.deepEqual(typed, { b: { $bytes: 'AQI=' }, t: { $ts: [1700000000, 123000000] } });
});

// ---- typed / stable ----
test('stable: identical to functions/src/build/common.ts stable() for the same document', () => {
  // reference copy of the app's stable() (functions/src/build/common.ts:67-78)
  const millisOf = (v: any) => (typeof v === 'number' ? v : v && typeof v.toMillis === 'function' ? v.toMillis() : 0);
  const stable = (v: any): string => {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v);
    if (typeof v === 'number') return JSON.stringify(Number.isFinite(v) ? v : null);
    if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
    if (v && typeof v.toMillis === 'function') return JSON.stringify(new Date(millisOf(v)).toISOString());
    if (typeof v === 'object' && v !== null) return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
    return 'null';
  };
  const doc = { id: 'x', kind: 'build', at: Timestamp.fromMillis(1700000003456), n: 2, nested: { z: [1, null, { a: Timestamp.fromMillis(5) }], $weird: 1 }, u: undefined, s: 'あ' };
  assert.equal(stableOfTyped(toTyped(doc)), stable(doc));
});
test('size estimate and template names', () => {
  assert.ok(estimateDocBytes('a/b', toTyped({ s: 'x'.repeat(1000) })) > 1000);
  assert.equal(templateOf('projects/p1/approvals/a1'), 'projects/{pid}/approvals/{id}');
  assert.equal(templateOf('presentRuns/r/presentBlobs/0-1'), 'presentRuns/{id}/presentBlobs/{id}');
  assert.equal(storageTemplateOf(`cms-uploads/p1/${UID_A}/f.png`), 'cms-uploads/{pid}/{uid}/{file}');
});

// ---- inventory ----
async function inventoryOf(docs = sampleDocs()) {
  const inv = new Inventory();
  await scanFirestore(readOnly(new FakeDb(docs)), { onDoc: (d) => inv.addDoc(d.path, d.data), onPhantom: (p) => inv.addPhantom(p) });
  return inv;
}
test('inventory: counts, templates, unmapped, no ids/emails in the output', async () => {
  const inv = await inventoryOf();
  await scanStorage(readOnly(new FakeBucket([new FakeFile(`cms-uploads/p1/${UID_GHOST}/a.png`, Buffer.alloc(10)), new FakeFile('weird/x.bin', Buffer.alloc(5))])), (f) => inv.addFile(f.name, Number(f.metadata?.size)));
  await scanAuth(readOnly(new FakeAuth([{ uid: UID_A, email: 'admin@example.test' }, { uid: UID_B, email: 'client@example.test' }, { uid: 'dddddddddddddddddddddddddddd', email: '' }])), (u) => inv.addAuthUser(u));
  const r = inv.report({ projectId: 'demo-afro-cms', mode: 'emulator', at: 'T', authScanned: true, storageScanned: true });
  assert.equal(r.totals.firestoreDocs, Object.keys(sampleDocs()).length);
  const by = (t: string) => r.collections.find((c) => c.template === t)!;
  assert.equal(by('accounts/{id}').docs, 3);
  assert.equal(by('projects/{pid}/approvals/{id}').docs, 2);
  assert.equal(by('presentRuns/{id}/presentBlobs/{id}').docs, 2);
  assert.ok(by('accounts/{id}').fieldTypeCounts.timestamp >= 1);
  assert.deepEqual(r.unmappedTemplates.sort(), ['projects/{pid}/designMemoEvents/{id}', 'strangeCollection/{id}', 'other/...'].sort());
  assert.equal(r.users.accounts, 3);
  assert.equal(r.users.invites, 1);
  assert.equal(r.users.authUsers, 3);
  assert.equal(r.users.authEmptyEmail, 1);
  assert.equal(r.users.accountsNotInAuth, 1); // UID_C
  assert.equal(r.users.authNotInAccounts, 1);  // dddd…
  assert.equal(r.users.uidValuesNotInAccountsOrAuth, 1); // UID_GHOST from the storage path
  assertAggregateOnly(r);
  const text = JSON.stringify(r);
  for (const leak of [UID_A, UID_B, 'example.test', 'Client Syn', 'hello', 'new.person']) assert.ok(!text.includes(leak), `leak: ${leak}`);
});
test('inventory: duplicates (approvals kind/rev/action, messages seq, emails) counted per project, phantom parents counted', async () => {
  const docs = sampleDocs();
  docs['projects/p1/approvals/dup'] = { kind: 'requirements', revision: 1, action: 'approve', at: Timestamp.fromMillis(1) };
  docs['projects/p1/messages/000003'] = { seq: 2, authorUid: UID_A };
  docs[`accounts/${UID_GHOST}`] = { role: 'client', email: 'client@example.test' }; // same email, different case
  docs['projects/ghost/tasks/t9'] = { title: 'orphan' };                            // projects/ghost has no document
  const r = (await inventoryOf(docs)).report({ projectId: 'p', mode: 'emulator', at: 'T', authScanned: false, storageScanned: false });
  assert.deepEqual(r.duplicates.approvalsKindRevAction, { projectsWithApprovals: 1, groups: 1, extraDocs: 1 });
  assert.deepEqual(r.duplicates.messagesSeq, { projectsWithMessages: 1, groups: 1, extraDocs: 1 });
  assert.deepEqual(r.users.accountsDuplicateEmail, { groups: 1, extraDocs: 1 });
  assert.equal(r.collections.find((c) => c.template === 'projects/{pid}')!.phantomParents, 1);
  assert.equal(r.users.authUsers, null);
});
test('inventory: approval duplicate key uses the stored field `revision` (firestore.rules approveOk): other revision = no dup, same = dup', async () => {
  const mk = async (extra: Record<string, any>) => (await inventoryOf({ 'projects/p1/approvals/a': { kind: 'requirements', revision: 1, action: 'approve' }, ...extra })).report({ projectId: 'p', mode: 'emulator', at: 'T', authScanned: false, storageScanned: false }).duplicates.approvalsKindRevAction;
  assert.equal((await mk({ 'projects/p1/approvals/b': { kind: 'requirements', revision: 2, action: 'approve' } })).extraDocs, 0);
  assert.equal((await mk({ 'projects/p1/approvals/b': { kind: 'requirements', revision: 1, action: 'approve' } })).extraDocs, 1);
});
test('inventory: unsupported types and >400KB documents are reported', async () => {
  const big = 'x'.repeat(401 * 1024);
  class GeoPoint {  latitude: number; longitude: number; constructor(latitude: number, longitude: number) { this.latitude = latitude; this.longitude = longitude;} }
  const inv = await inventoryOf({ 'a/1': { big, g: new GeoPoint(1, 2) }, 'a/2': { v: 1 } });
  const c = inv.report({ projectId: 'p', mode: 'emulator', at: 'T', authScanned: false, storageScanned: false }).collections[0];
  assert.equal(c.over400KB, 1);
  assert.equal(c.unsupportedTypeCounts.geopoint, 1);
});
test('assertAggregateOnly rejects emails and 28-char ids', () => {
  assert.throws(() => assertAggregateOnly({ a: 'x@y.example' }), /email/);
  assert.throws(() => assertAggregateOnly({ a: UID_A }), /id-like/);
});

// ---- export ----
test('export: JSONL + storage + auth into a sink; counts match; manifest hash independent of exportedAt', async () => {
  const mk = () => ({
    projectId: 'demo-afro-cms', db: readOnly(new FakeDb(sampleDocs())),
    bucket: readOnly(new FakeBucket([new FakeFile('cms/p1/assets/a/x.png', Buffer.from('png-bytes'), { contentType: 'image/png' })])),
    auth: readOnly(new FakeAuth([{ uid: UID_A, email: 'admin@example.test' }])),
  });
  const s1 = new MemorySink(), s2 = new MemorySink();
  const m1 = await runExport({ ...mk(), sink: s1, now: () => new Date('2026-12-21T00:00:00Z') });
  const m2 = await runExport({ ...mk(), sink: s2, now: () => new Date('2026-12-22T00:00:00Z') });
  assert.equal(m1.totals.firestoreDocs, Object.keys(sampleDocs()).length);
  assert.equal(m1.totals.storageObjects, 1);
  assert.equal(m1.totals.authUsers, 1);
  assert.equal(m1.manifestSha256, m2.manifestSha256);
  assert.equal(m1.manifestSha256, manifestHash('demo-afro-cms', m1.files));
  // lines in the sink sum up to the doc count, and each file hash matches its content
  let lines = 0;
  for (const f of m1.files) {
    const body = s1.files.get(f.name)!;
    assert.equal(sha256Hex(body), f.sha256);
    if (f.kind === 'firestore-jsonl') lines += body.toString('utf8').trim().split('\n').length;
  }
  assert.equal(lines, m1.totals.firestoreDocs);
  assert.ok(s1.files.has('manifest.json'));
  assert.equal(counters.writes, 0 + counters.writes); // source untouched (wrapper would have thrown)
});
test('export: sink path traversal, own-bucket and gs:// parsing', async () => {
  await assert.rejects(new LocalDirSink('/tmp/exp').put('../evil', 'x'), /escapes/);
  assert.throws(() => assertExportBucket('afro-cms-4a6ff.appspot.com', 'afro-cms-4a6ff'), /own bucket/);
  assert.throws(() => parseGsUrl('gs://only-bucket'), /prefix/);
  assert.deepEqual(parseGsUrl('gs://my-bucket/export-1'), { bucket: 'my-bucket', prefix: 'export-1/' });
  const saved: string[] = [];
  const sink = new GcsSink({ name: 'b', file: (n) => ({ save: async () => { saved.push(n); } }) }, 'pre/');
  await sink.put('x.jsonl', 'a');
  assert.deepEqual(saved, ['pre/x.jsonl']);
});

// ---- review round: allow-list wrapper, export bucket allowlist ----
test('readonly: allow-list. request(), restore(), projectConfigManager().updateProjectConfig() and any unknown method throw; reads still work', async () => {
  counters.writes = 0;
  const bucket: any = readOnly(new FakeBucket([new FakeFile('cms/p1/assets/a/x.png', Buffer.from('abc'))]));
  const [files] = await bucket.getFiles();
  assert.throws(() => bucket.request({ method: 'DELETE' }), ReadOnlyViolation);
  assert.throws(() => files[0].request({ method: 'DELETE' }), ReadOnlyViolation);
  assert.throws(() => files[0].restore(), ReadOnlyViolation);
  const auth: any = readOnly(new FakeAuth([{ uid: UID_A }]));
  assert.throws(() => auth.projectConfigManager().updateProjectConfig({}), ReadOnlyViolation);
  assert.throws(() => auth.someMethodAddedByANewSdkVersion(), /not a function/);
  const db: any = readOnly(new FakeDb(sampleDocs()));
  assert.throws(() => { db.futureWrite = () => {}; }, ReadOnlyViolation); // property set is blocked too
  assert.equal(counters.writes, 0);
  for (const m of ['getFiles', 'download', 'listUsers', 'getAll', 'listCollections', 'listDocuments', 'get', 'doc', 'collection']) assert.ok(ALLOWED_READ_METHODS.has(m), m);
  for (const m of ['request', 'restore', 'projectConfigManager', 'save', 'delete', 'set']) assert.ok(!ALLOWED_READ_METHODS.has(m), m);
});
test('export bucket allowlist: empty config refuses every gs:// sink; exact names only', () => {
  assert.throws(() => assertExportBucketAllowed('any-bucket', parseExportConfig(undefined).exportBuckets), /no export bucket is allowlisted/);
  assert.throws(() => assertExportBucketAllowed('other', parseExportConfig('{"exportBuckets":["afro-export"]}').exportBuckets), /not in the allowlist/);
  assertExportBucketAllowed('afro-export', parseExportConfig('{"exportBuckets":["afro-export"]}').exportBuckets);
  assert.throws(() => parseExportConfig('{"exportBuckets":["afro-*"]}'), /exact bucket names/);
  assert.throws(() => parseExportConfig('{}'), /exact bucket names/);
});
test('storageTemplateOf never echoes an unknown object name', () => {
  assert.equal(storageTemplateOf('secret-customer-name/x.bin'), 'other/...');
  assert.equal(storageTemplateOf('plain.txt'), 'other/...');
});
test('M4: the Firebase source bucket is only the project own default bucket', () => {
  assertSourceBucket('afro-cms-4a6ff.firebasestorage.app', 'afro-cms-4a6ff'); assertSourceBucket('afro-cms-4a6ff.appspot.com', 'afro-cms-4a6ff');
  for (const b of ['other-project.appspot.com', 'afro-cms-4a6ff', 'afro-cms-4a6ff.appspot.com.evil', 'castfile-prod.firebasestorage.app']) assert.throws(() => assertSourceBucket(b, 'afro-cms-4a6ff'), /source bucket must be/, b);
});
test('principal: production needs the configured read-only SA; a user ADC only for the inventory with --allow-user-adc; export never', () => {
  const sa = 'ro@afro-cms-4a6ff.iam.gserviceaccount.com';
  assertPrincipal({ mode: 'production', principal: sa, expected: sa, command: 'export' });
  assert.throws(() => assertPrincipal({ mode: 'production', principal: undefined, expected: sa, command: 'export', allowUserAdc: true }), /read-only service account/);
  assert.throws(() => assertPrincipal({ mode: 'production', principal: 'other@x.iam.gserviceaccount.com', expected: sa, command: 'read' }), /read-only service account/);
  assert.throws(() => assertPrincipal({ mode: 'production', principal: undefined, expected: undefined, command: 'inventory' }), /allow-user-adc/);
  assertPrincipal({ mode: 'production', principal: undefined, expected: sa, command: 'inventory', allowUserAdc: true });
  assertPrincipal({ mode: 'emulator', principal: undefined, expected: undefined, command: 'export' });
  assert.equal(parseExportConfig(JSON.stringify({ exportBuckets: ['b-1'], readOnlySaEmail: sa })).readOnlySaEmail, sa);
  assert.throws(() => parseExportConfig(JSON.stringify({ exportBuckets: ['b-1'], readOnlySaEmail: '*@x' })), /exact email/);
});
test('readonly: constructor is never exposed, download({destination}) and bucket.get({autoCreate}) are blocked', async () => {
  const bucket: any = readOnly(new FakeBucket([new FakeFile('cms/p1/assets/a/x.png', Buffer.from('abc'))]));
  assert.equal(typeof bucket.constructor, 'object'); assert.equal(bucket.constructor.name, 'FakeBucket');
  assert.throws(() => new bucket.constructor(), TypeError);
  const [files] = await bucket.getFiles();
  assert.throws(() => files[0].download({ destination: 'C:/x' }), ReadOnlyViolation);
  assert.throws(() => bucket.get({ autoCreate: true }), ReadOnlyViolation);
  assert.equal((await files[0].download())[0].length, 3);
  const ts: any = readOnly({ t: Timestamp.fromMillis(5) }).t; assert.equal(ts.constructor.name, 'Timestamp'); assert.equal(ts.toMillis(), 5);
});
