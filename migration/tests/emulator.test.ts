// Runs only inside `emulators:exec` (FIRESTORE_EMULATOR_HOST set). Otherwise every test is SKIPPED (counted as skip, not pass).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertFirebaseTarget, applyQuotaProject } from '../src/guard.ts';
import { readOnly, ReadOnlyViolation } from '../src/readonly.ts';
import { Inventory, assertAggregateOnly } from '../src/inventory.ts';
import { scanAuth, scanFirestore, scanStorage } from '../src/scan.ts';
import { MemorySink, runExport } from '../src/export.ts';

const emu = !!process.env.FIRESTORE_EMULATOR_HOST;
const skip = emu ? false : 'not inside emulators:exec';
const PROJECT = 'demo-afro-cms-migration';
const UID = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaa';

async function setup() {
  const g = assertFirebaseTarget({ projectId: PROJECT });
  applyQuotaProject(g);
  const admin = (await import('firebase-admin')).default;
  const app = admin.initializeApp({ projectId: PROJECT, storageBucket: `${PROJECT}.appspot.com` }, `t-${Math.random()}`);
  return { admin, app };
}

test('emulator: seed with an unwrapped app, read everything through the read-only wrapper', { skip }, async () => {
  const { admin, app } = await setup();
  const raw = app.firestore();
  const T = admin.firestore.Timestamp;
  await raw.doc(`accounts/${UID}`).set({ role: 'admin', email: 'admin@example.test', createdAt: T.fromMillis(1700000000123) });
  await raw.doc('projects/p1').set({ name: 'P', memberUids: [UID] });
  await raw.doc('projects/p1/approvals/requirements-r1-approve').set({ kind: 'requirements', revision: 1, action: 'approve', actorUid: UID, at: T.fromMillis(1700000002000), bytes: Buffer.from([1, 2, 3]), ref: raw.doc('projects/p1'), geo: new admin.firestore.GeoPoint(1, 2) });
  await raw.doc('projects/ghost/tasks/t1').set({ title: 'x' }); // phantom parent projects/ghost
  await raw.doc('weird/w1').set({ n: 1 });
  await app.storage().bucket().file('cms/p1/assets/a/x.png').save(Buffer.from('png'), { contentType: 'image/png' });
  await app.auth().createUser({ uid: UID, email: 'admin@example.test' });

  const ro = readOnly(app.firestore());
  const inv = new Inventory();
  await scanFirestore(ro as any, { onDoc: (d) => inv.addDoc(d.path, d.data), onPhantom: (p) => inv.addPhantom(p) });
  await scanStorage(readOnly(app.storage().bucket()) as any, (f) => inv.addFile(f.name, Number(f.metadata?.size ?? 0)));
  await scanAuth(readOnly(app.auth()) as any, (u) => inv.addAuthUser(u));
  const r = inv.report({ projectId: PROJECT, mode: 'emulator', at: 'T', authScanned: true, storageScanned: true });
  assert.equal(r.totals.firestoreDocs, 5);
  assert.equal(r.collections.find((c) => c.template === 'projects/{pid}')!.phantomParents, 1);
  assert.deepEqual(r.unmappedTemplates, ['weird/{id}']);
  const ap = r.collections.find((c) => c.template === 'projects/{pid}/approvals/{id}')!;
  assert.equal(ap.fieldTypeCounts.reference, 1);
  assert.equal(ap.unsupportedTypeCounts.reference, 1);
  assert.equal(ap.unsupportedTypeCounts.geopoint, 1);
  assert.equal(ap.fieldTypeCounts.bytes, 1);
  assert.equal(r.users.authUsers, 1);
  assert.equal(r.storage[0].objects, 1);
  assertAggregateOnly(r);

  // real admin classes: every write path is blocked and the emulator data is unchanged
  const doc = ro.doc(`accounts/${UID}`);
  for (const m of ['set', 'update', 'delete', 'create']) assert.throws(() => (doc as any)[m]({}), ReadOnlyViolation, m);
  assert.throws(() => (ro as any).batch(), ReadOnlyViolation);
  assert.throws(() => (ro as any).bulkWriter(), ReadOnlyViolation);
  assert.throws(() => (ro as any).runTransaction(async () => 1), ReadOnlyViolation);
  assert.throws(() => (ro as any).recursiveDelete(ro.collection('accounts')), ReadOnlyViolation);
  assert.throws(() => (ro.collection('accounts') as any).add({}), ReadOnlyViolation);
  const snap = await doc.get();
  assert.throws(() => (snap.ref as any).delete(), ReadOnlyViolation);
  const f = readOnly(app.storage().bucket()).file('cms/p1/assets/a/x.png');
  assert.throws(() => (f as any).save(Buffer.from('z')), ReadOnlyViolation);
  assert.throws(() => (f as any).delete(), ReadOnlyViolation);
  assert.throws(() => (readOnly(app.auth()) as any).deleteUser(UID), ReadOnlyViolation);
  assert.equal((await raw.doc(`accounts/${UID}`).get()).exists, true);
  assert.equal((await app.storage().bucket().file('cms/p1/assets/a/x.png').exists())[0], true);
  assert.equal((await app.auth().getUser(UID)).uid, UID);

  // export to a memory sink: counts equal the inventory, Timestamp/Bytes/Reference are typed
  const sink = new MemorySink();
  const m = await runExport({ projectId: PROJECT, db: ro as any, bucket: readOnly(app.storage().bucket()) as any, auth: readOnly(app.auth()) as any, sink });
  assert.equal(m.totals.firestoreDocs, 5);
  assert.equal(m.totals.storageObjects, 1);
  assert.equal(m.totals.authUsers, 1);
  assert.equal(m.phantomParents, 1);
  const line = sink.files.get('firestore/projects__pid__approvals__id.part000.jsonl')!.toString('utf8').trim();
  const rec = JSON.parse(line);
  assert.deepEqual(rec.d.at, { $ts: [1700000002, 0] });
  assert.deepEqual(rec.d.bytes, { $bytes: 'AQID' });
  assert.deepEqual(rec.d.ref, { $ref: 'projects/p1' });
  await app.delete();
});

test('emulator: the guard refuses a production id while emulator hosts are set', { skip }, () => {
  assert.throws(() => assertFirebaseTarget({ projectId: 'afro-cms-4a6ff', confirmProd: true }), /must be one of/);
});
