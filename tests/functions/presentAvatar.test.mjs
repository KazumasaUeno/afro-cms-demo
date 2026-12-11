// setPresentAvatar（site avatar U2。AC-AV-02・05・20）。npm run test:functions（emulators:exec）からだけ動く。出口は mock
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { assertDemoProject, emulatorHostFromEnv } from '../rules/guard.mjs';

const PROJECT = assertDemoProject(process.env.GCLOUD_PROJECT);
emulatorHostFromEnv('FIRESTORE_EMULATOR_HOST');
const freq = createRequire(new URL('../../functions/package.json', import.meta.url));
const { initializeApp, getApps } = freq('firebase-admin/app');
const { getFirestore } = freq('firebase-admin/firestore');
const { handleSetPresentAvatar } = freq('./lib/present/avatar.js');
const { createMockSiteFetcher } = freq('./lib/present/mock.js');
const { createFirestoreLedger } = freq('./lib/present/cost.js');
const { parsePresentConfig } = freq('./lib/present/flags.js');

if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();
const NOW = Date.UTC(2051, 0, 10, 3);
const ID = 'AbCd012345';

async function world({ mode = 'mock', state = 'ready' } = {}) {
  const sfx = randomUUID().slice(0, 8);
  const uid = `adm${sfx}`, other = `adm2${sfx}`, dev = `dev${sfx}`, cli = `cli${sfx}`;
  for (const [u, role] of [[uid, 'admin'], [other, 'admin'], [dev, 'developer'], [cli, 'client']]) await db.doc(`accounts/${u}`).set({ status: 'active', email: `${u}@x.example`, role });
  const runId = `run${randomUUID().replace(/-/g, '').slice(0, 20)}`;
  await db.doc(`presentRuns/${runId}`).set({ by: uid, state, expireAt: NOW + 1e9 });
  const logs = [];
  const log = { info: (m, f) => logs.push(['info', m, f]), warn: (m, f) => logs.push(['warn', m, f]), error: (m, f) => logs.push(['error', m, f]) };
  const deps = { db, now: () => NOW, config: () => parsePresentConfig(mode, '48', () => ({ ok: false, invalid: ['X'] })), site: () => createMockSiteFetcher({ delayMs: 0 }),
    tasks: { enqueue: async () => 'enqueued' }, ledger: createFirestoreLedger(db, { logger: log }), log };
  const auth = (u) => ({ uid: u, token: { email: `${u}@x.example`, email_verified: true } });
  const set = (publicId, u = uid, id = runId) => handleSetPresentAvatar({ auth: u === null ? null : auth(u), data: { runId: id, publicId } }, deps);
  return { uid, other, dev, cli, runId, set, logs, deps, call: (data, u = uid) => handleSetPresentAvatar({ auth: auth(u), data }, deps) };
}
const code = (c, status) => (e) => { assert.equal(e.details?.code, c, `got ${e.details?.code}`); if (status) assert.equal(e.code, status); return true; };
const avatarOf = async (id) => (await db.doc(`presentRuns/${id}`).get()).data().avatar;

test('owner admin: set records publicId/by/at, then null clears the field', async () => {
  const w = await world();
  const out = await w.set(ID);
  assert.deepEqual(out, { avatar: { publicId: ID, by: w.uid, at: NOW } });
  assert.deepEqual(await avatarOf(w.runId), { publicId: ID, by: w.uid, at: NOW });
  assert.equal((await db.doc(`presentRuns/${w.runId}`).get()).data().state, 'ready', 'other fields untouched');
  assert.deepEqual(await w.set(`  ${ID}\n`), { avatar: { publicId: ID, by: w.uid, at: NOW } }, 'trimmed');
  assert.deepEqual(await w.set(null), { avatar: null });
  assert.equal((await db.doc(`presentRuns/${w.runId}`).get()).data().avatar, undefined, 'field deleted');
  assert.ok(!JSON.stringify(w.logs).includes(ID), 'publicId not logged');
});

test('whitespace-only clears', async () => {
  const w = await world();
  await w.set(ID);
  assert.deepEqual(await w.set('   \t'), { avatar: null });
  assert.equal(await avatarOf(w.runId), undefined);
});

test('other admin / developer / client / unauthenticated are rejected and nothing is written', async () => {
  const w = await world();
  await assert.rejects(w.set(ID, w.other), code('not-found', 'not-found'));
  await assert.rejects(w.set(ID, w.dev), code('permission-denied', 'permission-denied'));
  await assert.rejects(w.set(ID, w.cli), code('permission-denied', 'permission-denied'));
  await assert.rejects(w.set(ID, null), (e) => ['permission-denied', 'unauthenticated'].includes(e.code));
  assert.equal(await avatarOf(w.runId), undefined);
  // clearing by a non-owner must not remove the owner's link
  await w.set(ID);
  await assert.rejects(w.set(null, w.other), code('not-found'));
  await assert.rejects(w.set(null, w.dev), code('permission-denied'));
  assert.equal((await avatarOf(w.runId)).publicId, ID);
});

test('invalid formats are rejected with invalid-argument and nothing is written', async () => {
  const w = await world();
  const bad = ['abcdefghi', 'abcdefghijk', 'ＡｂＣｄ０１２３４５', 'abcde-ghij', 'abcde ghij', '<script>', '<script src=x>', `<script data-agent-id="${ID}">`, `data-agent-id="${ID}"`, '１２３４５６７８９０'];
  for (const v of bad) await assert.rejects(w.set(v), code('bad-request', 'invalid-argument'), `value ${JSON.stringify(v)}`);
  for (const v of [123, true, {}, [], [ID], undefined]) await assert.rejects(w.call({ runId: w.runId, publicId: v }), code('bad-request', 'invalid-argument'), `value ${JSON.stringify(v)}`);
  await assert.rejects(w.call({ runId: w.runId }), code('bad-request', 'invalid-argument'));
  await assert.rejects(w.call({ runId: w.runId, publicId: ID, extra: 1 }), code('bad-request', 'invalid-argument'));
  await assert.rejects(w.call({ runId: '../x', publicId: ID }), code('bad-request', 'invalid-argument'));
  await assert.rejects(w.call({ publicId: ID }), code('bad-request', 'invalid-argument'));
  await assert.rejects(w.call('x'), code('bad-request', 'invalid-argument'));
  assert.equal(await avatarOf(w.runId), undefined);
});

test('missing run is not-found; deleting run is failed-precondition and unchanged', async () => {
  const w = await world();
  await assert.rejects(w.set(ID, w.uid, 'run0000000000000000missing'), code('not-found', 'not-found'));
  const d = await world({ state: 'deleting' });
  await assert.rejects(d.set(ID), code('deleting', 'failed-precondition'));
  await assert.rejects(d.set(null), code('deleting', 'failed-precondition'));
  assert.equal(await avatarOf(d.runId), undefined);
});

test('PRESENT_AI_MODE=off rejects with feature-disabled (P-12)', async () => {
  const w = await world({ mode: 'off' });
  await assert.rejects(w.set(ID), code('feature-disabled'));
  assert.equal(await avatarOf(w.runId), undefined);
});
