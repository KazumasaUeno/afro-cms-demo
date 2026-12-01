// ライブ営業プレゼンの callable + worker（PRESENT_LIVE_PLAN §8 U5）。npm run test:functions（emulators:exec）からだけ動く。
// 出口は mock（外部へ送らない）。Cloud Tasks は配列に積んで drain で worker 本体を直接呼ぶ。uid・月は test ごとに別（他のテストと混ざらない）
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
const { handleStartPresentRun, handleSubmitPresentHearing, handleRetryPresentStage } = freq('./lib/present/request.js');
const { handleDeletePresentRun } = freq('./lib/present/delete.js');
const { handlePresentTask, mockPricing } = freq('./lib/present/task.js');
const { createMockClaude, createMockSiteFetcher, createMockStitch } = freq('./lib/present/mock.js');
const { createFirestoreLedger } = freq('./lib/present/cost.js');
const { presentMonthKey } = freq('./lib/ai/shared/presentContract.js');
const { parsePresentConfig, presentWorkerSecretNames } = freq('./lib/present/flags.js');

if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();

const ANSWERS = {
  'r1-action': { choices: ['reserve'] }, 'r2-pain': { choices: ['mobile'] }, 'r3-audience': { choices: ['local'] }, 'r5-timing': { choices: ['asap'] },
  'd1-impression': { choices: ['trust'] }, 'd2-color': { choices: ['change'], text: '#1E88E5' }, 'd3-imagery': { choices: ['photo'] },
  'd4-density': { choices: ['glance'] }, 'd5-device': { choices: ['both'] },
};
let monthSeq = 0;

async function world({ mode = 'mock', fail = {}, pricing = {} } = {}) {
  const i = monthSeq++;
  let clock = Date.UTC(2050 + Math.floor(i / 12), i % 12, 10, 3);
  await db.doc(`presentUsage/${presentMonthKey(clock)}`).delete();
  const uid = `adm${randomUUID().slice(0, 8)}`;
  const other = `adm${randomUUID().slice(0, 8)}`;
  const dev = `dev${randomUUID().slice(0, 8)}`;
  for (const [u, role] of [[uid, 'admin'], [other, 'admin'], [dev, 'developer']]) await db.doc(`accounts/${u}`).set({ status: 'active', email: `${u}@x.example`, role });
  const queue = [];
  const logs = [];
  const log = { info: (m, f) => logs.push(['info', m, f]), warn: (m, f) => logs.push(['warn', m, f]), error: (m, f) => logs.push(['error', m, f]) };
  const ledger = createFirestoreLedger(db, { logger: log });
  const tasks = { enqueue: async (p) => { queue.push(p); return 'enqueued'; } };
  const cfg = () => parsePresentConfig(mode, '48', () => ({ ok: false, invalid: ['X'] }));
  const deps = { db, now: () => clock, config: cfg, site: () => createMockSiteFetcher({ delayMs: 0 }), tasks, ledger, log };
  const o = { delayMs: 0, fail };
  let seq = 0;
  const tdeps = { db, now: () => clock, newToken: () => `tok${++seq}`, ledger, tasks, log,
    runtime: async () => ({ mode: 'mock', claude: createMockClaude(o), stitch: createMockStitch(o), pricing: mockPricing(pricing) }) };
  const auth = (u) => ({ uid: u, token: { email: `${u}@x.example`, email_verified: true } });
  const drain = async () => { while (queue.length) await handlePresentTask(queue.shift(), tdeps); };
  return {
    uid, other, dev, queue, logs, deps, tdeps, drain, advance: (ms) => { clock += ms; },
    start: (u = uid, data = {}) => handleStartPresentRun({ auth: auth(u), data: { requestId: 'req-00000001', url: 'https://example.jp/', ...data } }, deps),
    submit: (runId, u = uid) => handleSubmitPresentHearing({ auth: auth(u), data: { runId, answers: ANSWERS } }, deps),
    retry: (runId, target, u = uid) => handleRetryPresentStage({ auth: auth(u), data: { runId, target } }, deps),
    del: (runId, u = uid) => handleDeletePresentRun({ auth: auth(u), data: { runId } }, deps),
  };
}
const code = (c) => (e) => { assert.equal(e.details?.code, c, `got ${e.details?.code}`); return true; };
const run = async (id) => (await db.doc(`presentRuns/${id}`).get()).data();
const variants = async (id) => (await db.collection(`presentRuns/${id}/presentVariants`).get()).docs.map((d) => d.data()).sort((a, b) => a.index - b.index);

test('mock e2e: start → analyze → hearing → brief → 3 案 ready（画像の塊・Before の塊・費用 0）', async () => {
  const w = await world();
  const s = await w.start();
  assert.equal(s.created, true);
  assert.equal((await run(s.runId)).state, 'fetched');
  assert.equal((await db.doc(`presentRuns/${s.runId}/presentParts/before`).get()).data().by, w.uid);
  await w.drain();
  assert.equal((await run(s.runId)).insightsStatus, 'ok');
  const sub = await w.submit(s.runId);
  assert.equal(sub.gen, 1);
  await w.drain();
  const r = await run(s.runId);
  assert.equal(r.state, 'ready');
  assert.equal(r.brief.brandColor, '#1E88E5');
  const vs = await variants(s.runId);
  assert.deepEqual(vs.map((v) => [v.status, v.checkStatus]), [['ready', 'ok'], ['ready', 'ok'], ['ready', 'ok']]);
  assert.equal(vs[0].screenshot.mime, 'image/png');
  const blob = (await db.doc(`presentRuns/${s.runId}/presentBlobs/0-0`).get()).data();
  assert.equal(blob.by, w.uid);
  assert.equal(r.spentJpy, 0);
  assert.ok(!JSON.stringify(w.logs).includes('のびのび'), 'ログに本文を出さない');
});

test('同じ requestId（二重押し）⇒ 同じ run・回数は 1', async () => {
  const w = await world();
  const [a, b] = await Promise.all([w.start(), w.start()]);
  assert.equal(a.runId, b.runId);
  assert.equal([a.created, b.created].filter(Boolean).length, 1);
  const u = (await db.doc(`presentUsage/${presentMonthKey(w.deps.now())}`).get()).data();
  assert.equal(u.runs, 1);
});

test('非管理者・他の管理者は拒否、mode off は feature-disabled', async () => {
  const w = await world();
  await assert.rejects(w.start(w.dev), code('permission-denied'));
  const s = await w.start();
  await assert.rejects(w.submit(s.runId, w.other), code('not-found'));
  await assert.rejects(w.del(s.runId, w.other), code('not-found'));
  const off = await world({ mode: 'off' });
  await assert.rejects(off.start(), code('feature-disabled'));
  assert.deepEqual(presentWorkerSecretNames({ PRESENT_AI_MODE: 'mock' }), []);
  assert.deepEqual(presentWorkerSecretNames({ PRESENT_AI_MODE: 'on' }), ['ANTHROPIC_API_KEY', 'STITCH_API_KEY']);
});

test('二重配信のタスクは実行権が取れず捨てる（warn）', async () => {
  const w = await world();
  const s = await w.start();
  const p = w.queue[0];
  w.queue.push({ ...p });
  await w.drain();
  assert.ok(w.logs.some(([l, m, f]) => l === 'warn' && m === 'present.task.skip' && f.taskKey.endsWith(':analyze:0')));
  assert.equal((await run(s.runId)).insightsStatus, 'ok');
});

test('一部の案が失敗 → ready、作り直しは失敗した案だけ（attempt+1）', async () => {
  const w = await world({ fail: { stitch: [1] } });
  const s = await w.start();
  await w.drain();
  await w.submit(s.runId);
  await w.drain();
  assert.equal((await run(s.runId)).state, 'ready');
  assert.deepEqual((await variants(s.runId)).map((v) => v.status), ['ready', 'failed', 'ready']);
  const r = await w.retry(s.runId, 'variants');
  assert.deepEqual(r.variants, [1]);
  assert.deepEqual(w.queue.map((q) => [q.index, q.attempt]), [[1, 1]]);
});

test('上限: run の上限を超える予約は AI を呼ばずに failed（cap-run）', async () => {
  const w = await world({ pricing: { claudeJpy: 600 } });
  const s = await w.start();
  await w.drain(); // analyze 600 円
  await w.submit(s.runId);
  await w.drain(); // brief 600 円 → 1,200 > 1,000
  const r = await run(s.runId);
  assert.equal(r.state, 'failed');
  assert.equal(r.errorCode, 'cap-run');
  assert.equal(r.spentJpy, 600);
});

test('生成中の削除: 予約は最悪値で計上・月の reserved は 0・worker の書き込みは捨てる', async () => {
  const w = await world({ pricing: { stitchJpy: 50, stitchUnits: 1, claudeJpy: 10 } });
  const s = await w.start();
  await w.drain();
  await w.submit(s.runId);
  // brief を進めて案を積んだ状態で、1 案の Stitch 予約の直後に削除する
  await handlePresentTask(w.queue.shift(), w.tdeps);
  const p = w.queue.shift();
  const origReserve = w.tdeps.ledger.reserve;
  w.tdeps.ledger = { ...w.tdeps.ledger, reserve: async (req) => { const r = await origReserve(req); if (req.callKey.includes('stitch')) await w.del(s.runId); return r; } };
  await handlePresentTask(p, w.tdeps);
  assert.equal(await run(s.runId), undefined);
  const u = (await db.doc(`presentUsage/${presentMonthKey(w.deps.now())}`).get()).data();
  assert.equal(u.reservedJpy, 0);
  assert.equal(u.spentJpy, 10 + 10 + 50);
  assert.equal((await db.collection(`presentRuns/${s.runId}/presentVariants`).get()).size, 0);
});

test('lease 切れ: retry の前に failed（lease-expired）にして予約を計上、brief を作り直せる', async () => {
  const w = await world({ pricing: { claudeJpy: 10 } });
  const s = await w.start();
  await w.drain();
  await w.submit(s.runId);
  w.queue.length = 0; // brief のタスクが届かなかった
  w.advance(10 * 60_000);
  await w.retry(s.runId, 'brief').catch(() => {});
  const r = await run(s.runId);
  assert.equal(r.state, 'generating');
  assert.equal(r.gen, 2);
  assert.ok(w.logs.some(([l, m]) => l === 'warn' && m === 'present.lease.expired'));
});
