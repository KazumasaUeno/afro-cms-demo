// 0.69.0 image2html の台帳（task.ts reserveUnit(call) の額）。npm run test:functions（emulators:exec）からだけ動く。
// 出口は mock（外部へ送らない）。Cloud Tasks は配列に積んで drain で worker 本体を直接呼ぶ。uid・月は test ごとに別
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
const { handlePresentTask, mockPricing, expireStale, mobileClaimOf } = freq('./lib/present/task.js');
const { createMockClaude, createMockSiteFetcher, createMockStitch, MOCK_MOBILE_SIZE } = freq('./lib/present/mock.js');
const { createFirestoreLedger } = freq('./lib/present/cost.js');
const { PRESENT_WORKER } = freq('./lib/present/index.js');
const { presentMonthKey, PRESENT_LEASE_MS, PRESENT_CAPS, presentCallKey, presentMobileTaskKey } = freq('./lib/ai/shared/presentContract.js');
const { parsePresentConfig } = freq('./lib/present/flags.js');

if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();

const answersFor = (device) => ({
  'r1-action': { choices: ['reserve'] }, 'r2-pain': { choices: ['mobile'] }, 'r3-audience': { choices: ['local'] }, 'r5-timing': { choices: ['asap'] },
  'd1-impression': { choices: ['trust'] }, 'd2-color': { choices: ['change'], text: '#1E88E5' }, 'd3-imagery': { choices: ['photo'] },
  'd4-density': { choices: ['glance'] }, 'd5-device': { choices: [device] },
});
let monthSeq = 0;

async function world({ failIdx = [], device = 'pc', regen = 0 } = {}) {
  const i = monthSeq++;
  // 他のテストファイルの月（2050 年〜）と重ならない年
  let clock = Date.UTC(2070 + Math.floor(i / 12), i % 12, 10, 3);
  await db.doc(`presentUsage/${presentMonthKey(clock)}`).delete();
  const uid = `adm${randomUUID().slice(0, 8)}`;
  await db.doc(`accounts/${uid}`).set({ status: 'active', email: `${uid}@x.example`, role: 'admin' });
  const queue = [];
  const logs = [];
  const log = { info: (m, f) => logs.push(['info', m, f]), warn: (m, f) => logs.push(['warn', m, f]), error: (m, f) => logs.push(['error', m, f]) };
  const ledger = createFirestoreLedger(db, { logger: log });
  const tasks = { enqueue: async (p) => { queue.push(p); return 'enqueued'; } };
  const cfg = () => parsePresentConfig('mock', '48', () => ({ ok: false, invalid: ['X'] }));
  const deps = { db, now: () => clock, config: cfg, site: () => createMockSiteFetcher({ delayMs: 0 }), tasks, ledger, log };
  const o = { delayMs: 0 };
  const inputs = [];
  const base = createMockStitch(o);
  const free = { reserveUnit: async () => ({ ok: true, reused: false }) };
  // image2html と同じ形: 外部呼び出しごとに reserveUnit(0)（画像）→ reserveUnit(1)（HTML 化）
  const stitch = {
    ...base,
    sendsPhotoImages: false,
    generate: async (input, hooks) => {
      inputs.push(input);
      const t = Date.now();
      for (const n of [0, 1, ...Array.from({ length: regen }, (_, k) => 2 + k)]) {
        const r = await hooks.reserveUnit(n);
        if (!r.ok) return { ok: false, code: r.code, sent: n >= 1, httpStatus: null, units: n, durationMs: Date.now() - t };
      }
      if (failIdx.includes(input.index)) return { ok: false, code: 'stitch-failed', sent: true, httpStatus: 500, units: 2, durationMs: 1 };
      const ok = await base.generate(input, free);
      return ok.ok ? { ...ok, units: 2 + regen } : ok;
    },
  };
  const pricing = { ...mockPricing({ stitchUnits: 1 }), stitchJpyPerCall: (call) => (call === 1 ? 30 : call >= 2 ? 20 : 70) };
  let seq = 0;
  const tdeps = { db, now: () => clock, newToken: () => `tok${++seq}`, ledger, tasks, log,
    runtime: async () => ({ mode: 'mock', claude: createMockClaude(o), stitch, pricing }) };
  const auth = { uid, token: { email: `${uid}@x.example`, email_verified: true } };
  const drain = async () => { while (queue.length) await handlePresentTask(queue.shift(), tdeps); };
  return {
    uid, queue, logs, inputs, ledger, tdeps, drain, advance: (ms) => { clock += ms; }, now: () => clock,
    start: () => handleStartPresentRun({ auth, data: { requestId: 'req-00000001', url: 'https://example.jp/' } }, deps),
    submit: (runId) => handleSubmitPresentHearing({ auth, data: { runId, answers: answersFor(device) } }, deps),
    retry: (runId) => handleRetryPresentStage({ auth, data: { runId, target: 'variants' } }, deps),
    del: (runId) => handleDeletePresentRun({ auth, data: { runId } }, deps),
  };
}
const run = async (id) => (await db.doc(`presentRuns/${id}`).get()).data();
const docs = async (id) => (await db.collection(`presentRuns/${id}/presentVariants`).get()).docs;
const desktops = async (id) => (await docs(id)).filter((d) => /^[0-2]$/.test(d.id)).map((d) => d.data()).sort((a, b) => a.index - b.index);
const mobiles = async (id) => (await docs(id)).filter((d) => /^m[0-2]$/.test(d.id)).map((d) => d.data()).sort((a, b) => a.index - b.index);
const pngSize = (buf) => ({ w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) });

const resvOf = async (id) => (await db.collection(`presentRuns/${id}/presentReservations`).get()).docs.map((d) => ({ id: d.id, ...d.data() }));

test('0.69.0 image2html の台帳: 予約は呼び出しごとの最悪額（画像 70・HTML 化 30）。成功は同額で精算、送信後の失敗は呼び出しごとの最悪額を確定', async () => {
  const w = await world({ failIdx: [1] });
  const s = await w.start();
  await w.submit(s.runId);
  await w.drain();
  const rs = await resvOf(s.runId);
  const c0 = rs.filter((r) => /stitch-0$/.test(r.id));
  const c1 = rs.filter((r) => /stitch-1$/.test(r.id));
  assert.ok(c0.length >= 3 && c1.length >= 3, `reservations: ${rs.map((r) => r.id).join(',')}`);
  assert.ok(c0.every((r) => r.worstJpy === 70), 'call 0 は 70 で予約');
  assert.ok(c1.every((r) => r.worstJpy === 30), 'call 1 は 30 で予約（0 番の額ではない）');
  const failed = rs.filter((r) => r.state === 'charged');
  assert.deepEqual(failed.map((r) => [r.worstJpy, r.actualJpy]).sort(), [[30, 30], [70, 70]], '失敗した案: 70 と 30 を確定');
  const ok = rs.filter((r) => r.state === 'settled');
  assert.ok(ok.filter((r) => /stitch-0$/.test(r.id)).every((r) => r.actualJpy === 70));
  assert.ok(ok.filter((r) => /stitch-1$/.test(r.id)).every((r) => r.actualJpy === 30));
  const r = await run(s.runId);
  assert.equal(r.reservedJpy, 0);
  assert.equal(r.spentJpy, 3 * 100, '3 案 × (70 + 30)');
});

test('0.70.0 image2html の台帳: 写真の作り直しは呼び出しごとに予約（番号 2〜。額は作り直しの最悪額）・成功は同額で精算・合計に入る', async () => {
  const w = await world({ regen: 2 });
  const s = await w.start();
  await w.submit(s.runId);
  await w.drain();
  const rs = await resvOf(s.runId);
  for (const n of [2, 3]) {
    const c = rs.filter((r) => new RegExp(`stitch-${n}$`).test(r.id));
    assert.equal(c.length, 3, `call ${n} は 3 案ぶん: ${rs.map((r) => r.id).join(',')}`);
    assert.ok(c.every((r) => r.worstJpy === 20 && r.state === 'settled' && r.actualJpy === 20), `call ${n} は 20 で予約・同額で精算`);
  }
  const r = await run(s.runId);
  assert.equal(r.reservedJpy, 0);
  assert.equal(r.spentJpy, 3 * (70 + 30 + 20 + 20), '3 案 × (画像 70 + HTML 30 + 作り直し 20 × 2)');
});
