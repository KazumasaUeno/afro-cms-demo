// setPresentPhoto（0.66.0 自由設計の写真。SEC LOW-2: WebP だけ・LOW-3: 目録を 1 件ずつ検査し、目録に無い photo-{n} を同じ transaction で消す）。
// npm run test:functions（emulators:exec）からだけ動く。AI・外部へは何も送らない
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
const { handleSetPresentPhoto } = freq('./lib/present/photo.js');
const { createMockSiteFetcher } = freq('./lib/present/mock.js');
const { createFirestoreLedger } = freq('./lib/present/cost.js');
const { parsePresentConfig } = freq('./lib/present/flags.js');

if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();
const NOW = Date.UTC(2051, 0, 10, 3);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([24, 0, 0, 0]), Buffer.from('WEBPVP8L'), Buffer.from([12, 0, 0, 0, 0x2f, 1, 0x80, 0, 0]), Buffer.alloc(8)]).toString('base64');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const meta = (slot, extra = {}) => ({ slot, kind: 'photo', usage: '', mime: 'image/webp', w: 2, h: 3, bytes: 32, ...extra });

async function world(photos) {
  const sfx = randomUUID().slice(0, 8);
  const uid = `adm${sfx}`;
  await db.doc(`accounts/${uid}`).set({ status: 'active', email: `${uid}@x.example`, role: 'admin' });
  const runId = `run${randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const run = db.doc(`presentRuns/${runId}`);
  await run.set({ by: uid, state: 'hearing', expireAt: NOW + 1e9, ...(photos ? { photos } : {}) });
  const log = { info() {}, warn() {}, error() {} };
  const deps = { db, now: () => NOW, config: () => parsePresentConfig('mock', '48', () => ({ ok: false, invalid: ['X'] })), site: () => createMockSiteFetcher({ delayMs: 0 }),
    tasks: { enqueue: async () => 'enqueued' }, ledger: createFirestoreLedger(db, { logger: log }), log };
  const call = (data) => handleSetPresentPhoto({ auth: { uid, token: { email: `${uid}@x.example`, email_verified: true } }, data: { runId, ...data } }, deps);
  const part = (n) => run.collection('presentParts').doc(`photo-${n}`);
  return { run, call, part };
}
const code = (c) => (e) => { assert.equal(e.details?.code, c, `got ${e.details?.code}`); return true; };

test('WebP は保存できる・PNG / JPEG は bad-request で何も書かない（LOW-2）', async () => {
  const w = await world();
  const out = await w.call({ slot: 0, kind: 'photo', usage: 'メイン', data: WEBP });
  assert.deepEqual(out.photos.map((p) => [p.slot, p.mime, p.w, p.h]), [[0, 'image/webp', 2, 3]]);
  assert.equal((await w.part(0).get()).data().mime, 'image/webp');
  await assert.rejects(w.call({ slot: 1, kind: 'photo', usage: '', data: PNG }), code('bad-request'));
  await assert.rejects(w.call({ slot: 1, kind: 'photo', usage: '', data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 1, 2]).toString('base64') }), code('bad-request'));
  assert.equal((await w.part(1).get()).exists, false);
  assert.equal((await w.run.get()).data().photos.length, 1);
});

test('壊れた 1 件だけ捨てて他の写真は残す・捨てた件の photo-{n} は同じ書き込みで消す（LOW-3）', async () => {
  const w = await world([meta(0), { slot: 1, kind: 'bad' }, meta(2)]);
  for (const n of [0, 1, 2]) await w.part(n).set({ by: 'x', mime: 'image/webp', data: Buffer.from(WEBP, 'base64') });
  const out = await w.call({ slot: 3, kind: 'logo', usage: '', data: WEBP });
  assert.deepEqual(out.photos.map((p) => p.slot), [0, 2, 3], '正しい 0・2 は残る');
  assert.deepEqual((await w.run.get()).data().photos.map((p) => p.slot), [0, 2, 3]);
  assert.equal((await w.part(1).get()).exists, false, '目録から外れた slot 1 の画像は消える（孤児にしない）');
  for (const n of [0, 2, 3]) assert.equal((await w.part(n).get()).exists, true, `photo-${n} は残る`);
});

test('目録が配列でない・slot の重複: 通る件だけ残し、目録に無い画像を消す', async () => {
  const w1 = await world('broken');
  await w1.part(4).set({ by: 'x', mime: 'image/webp', data: Buffer.from(WEBP, 'base64') });
  assert.deepEqual((await w1.call({ slot: 0, kind: 'photo', usage: '', data: WEBP })).photos.map((p) => p.slot), [0]);
  assert.equal((await w1.part(4).get()).exists, false);
  const w2 = await world([meta(1), meta(1, { usage: 'dup' })]);
  await w2.part(1).set({ by: 'x', mime: 'image/webp', data: Buffer.from(WEBP, 'base64') });
  const out = await w2.call({ slot: 2, kind: 'photo', usage: '', data: WEBP });
  assert.deepEqual(out.photos.map((p) => [p.slot, p.usage]), [[1, ''], [2, '']], '重複は先の 1 件');
  assert.equal((await w2.part(1).get()).exists, true);
});

test('削除（data null）は目録と画像の両方を消す・他の slot は残る', async () => {
  const w = await world();
  await w.call({ slot: 0, kind: 'photo', usage: '', data: WEBP });
  await w.call({ slot: 1, kind: 'photo', usage: '', data: WEBP });
  assert.deepEqual((await w.call({ slot: 0, data: null })).photos.map((p) => p.slot), [1]);
  assert.equal((await w.part(0).get()).exists, false);
  assert.equal((await w.part(1).get()).exists, true);
  assert.deepEqual((await w.call({ slot: 1, data: null })).photos, []);
  assert.equal((await w.run.get()).data().photos, undefined);
});
