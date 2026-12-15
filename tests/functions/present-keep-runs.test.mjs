// 0.68.0 ライブ提案を期限なしで残す（2026-12-15 ユーザー判断）: PRESENT_RUN_TTL_HOURS=none → expireAt を書かない。
// 設定の解釈（純関数）と、エミュレータ（Firestore）での start → submit → 3 案 → 削除。AI は mock（外部へ送らない・費用 0）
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
const { handleStartPresentRun, handleSubmitPresentHearing } = freq('./lib/present/request.js');
const { handleDeletePresentRun } = freq('./lib/present/delete.js');
const { handlePresentTask, mockPricing, ownerFields } = freq('./lib/present/task.js');
const { createMockClaude, createMockStitch, createMockSiteFetcher } = freq('./lib/present/mock.js');
const { createFirestoreLedger } = freq('./lib/present/cost.js');
const { presentMonthKey } = freq('./lib/ai/shared/presentContract.js');
const { parsePresentConfig, parsePresentTtlHours } = freq('./lib/present/flags.js');

if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();
const ANSWERS = {
  'r1-action': { choices: ['reserve'] }, 'r2-pain': { choices: ['mobile'] }, 'r3-audience': { choices: ['local'] }, 'r5-timing': { choices: ['asap'] },
  'd1-impression': { choices: ['trust'] }, 'd2-color': { choices: ['change'], text: '#1E88E5' }, 'd3-imagery': { choices: ['photo'] },
  'd4-density': { choices: ['glance'] }, 'd5-device': { choices: ['both'] },
};
const noCost = () => ({ ok: false, invalid: ['X'] });

test('設定: PRESENT_RUN_TTL_HOURS は 1〜72 の整数か none（期限なし）。それ以外は始めない', () => {
  for (const [raw, v] of [['1', 1], ['48', 48], [' 72 ', 72], ['none', 'none'], [' NONE ', 'none'], ['0', null], ['73', null], ['4.5', null], ['', null], [undefined, null], ['never', null], ['None1', null]]) assert.equal(parsePresentTtlHours(raw), v, String(raw));
  const none = parsePresentConfig('mock', 'none', noCost);
  assert.deepEqual([none.ok, none.ttlHours], [true, 'none']);
  assert.equal(parsePresentConfig('mock', '48', noCost).ttlHours, 48);
  assert.deepEqual(parsePresentConfig('mock', 'forever', noCost), { ok: false, mode: 'mock', invalid: ['PRESENT_RUN_TTL_HOURS'] });
  assert.deepEqual(parsePresentConfig('mock', '', noCost), { ok: false, mode: 'mock', invalid: ['PRESENT_RUN_TTL_HOURS'] }, '既定値を焼き込まない');
});

test('ownerFields: run に expireAt があれば写し、無ければ書かない（undefined を Firestore に渡さない）', () => {
  assert.deepEqual(ownerFields({ by: 'u' }), { by: 'u' });
  assert.equal('expireAt' in ownerFields({ by: 'u', expireAt: undefined }), false);
  assert.equal('expireAt' in ownerFields({ by: 'u', expireAt: null }), false);
  const t = new Date(0);
  assert.equal(ownerFields({ by: 'u', expireAt: t }).expireAt, t);
});

let seq = 0;
async function world(ttl) {
  const clock = Date.UTC(2070, seq++ % 12, 10, 3);
  await db.doc(`presentUsage/${presentMonthKey(clock)}`).delete();
  const uid = `adm${randomUUID().slice(0, 8)}`;
  await db.doc(`accounts/${uid}`).set({ status: 'active', email: `${uid}@x.example`, role: 'admin' });
  const queue = [];
  const log = { info() {}, warn() {}, error() {} };
  const ledger = createFirestoreLedger(db, { logger: log });
  const tasks = { enqueue: async (p) => { queue.push(p); return 'enqueued'; } };
  const deps = { db, now: () => clock, config: () => parsePresentConfig('mock', ttl, noCost), site: () => createMockSiteFetcher({ delayMs: 0 }), tasks, ledger, log };
  let n = 0;
  const stitch = createMockStitch({ delayMs: 0 });
  const tdeps = { db, now: () => clock, newToken: () => `tok${++n}`, ledger, tasks, log,
    runtime: async () => ({ mode: 'mock', claude: createMockClaude({ delayMs: 0 }), stitch, pricing: mockPricing() }) };
  const auth = { uid, token: { email: `${uid}@x.example`, email_verified: true } };
  return {
    uid,
    run: async () => { while (queue.length) await handlePresentTask(queue.shift(), tdeps); },
    start: () => handleStartPresentRun({ auth, data: { requestId: `req-${randomUUID().slice(0, 8)}`, url: 'https://example.jp/' } }, deps),
    submit: (runId) => handleSubmitPresentHearing({ auth, data: { runId, answers: ANSWERS } }, deps),
    del: (runId) => handleDeletePresentRun({ auth, data: { runId } }, deps),
  };
}
/** run 以下のすべての文書 */
async function all(ref) {
  const out = [ref];
  for (const col of await ref.listCollections()) for (const d of await col.listDocuments()) out.push(...(await all(d)));
  return out;
}

test('期限なし: run・Before・3 案・画像・予約のどれにも expireAt が無い。完成まで進み、削除で子ごと消える', async () => {
  const w = await world('none');
  const { runId } = await w.start();
  await w.submit(runId);
  await w.run();
  const ref = db.doc(`presentRuns/${runId}`);
  const run = (await ref.get()).data();
  assert.equal(run.state, 'ready');
  const refs = await all(ref);
  assert.ok(refs.length > 5, `子の文書もある（${refs.length} 件）`);
  for (const r of refs) assert.equal('expireAt' in ((await r.get()).data() ?? {}), false, r.path);
  assert.ok((await ref.collection('presentReservations').get()).size > 0, '予約の文書も作られている');
  assert.deepEqual(await w.del(runId), { deleted: true });
  assert.equal((await ref.get()).exists, false);
  assert.equal((await ref.collection('presentVariants').get()).size, 0, '子も消える');
});

test('対照: 48 のときは今までどおり全文書に expireAt（Timestamp）が付く', async () => {
  const w = await world('48');
  const { runId } = await w.start();
  await w.submit(runId);
  await w.run();
  const refs = await all(db.doc(`presentRuns/${runId}`));
  for (const r of refs) assert.equal(typeof (await r.get()).get('expireAt')?.toMillis, 'function', r.path);
});
