// 0.66.0 device=both のスマホ案（PLAN_0.66.0_PRESENT_BOTH_DEVICES）。npm run test:functions（emulators:exec）からだけ動く。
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

async function world({ fail = {}, pricing = {}, device = 'both' } = {}) {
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
  const o = { delayMs: 0, fail };
  const inputs = [];
  const base = createMockStitch(o);
  const stitch = { ...base, generate: (input, hooks) => { inputs.push(input); return base.generate(input, hooks); } };
  let seq = 0;
  const tdeps = { db, now: () => clock, newToken: () => `tok${++seq}`, ledger, tasks, log,
    runtime: async () => ({ mode: 'mock', claude: createMockClaude(o), stitch, pricing: mockPricing(pricing) }) };
  const auth = { uid, token: { email: `${uid}@x.example`, email_verified: true } };
  const drain = async () => { while (queue.length) await handlePresentTask(queue.shift(), tdeps); };
  return {
    uid, queue, logs, inputs, ledger, tdeps, drain, fail, advance: (ms) => { clock += ms; }, now: () => clock,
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

/** start → submit（brief を積む）まで。brief は drain しない */
async function submitted(w) {
  const s = await w.start();
  await w.submit(s.runId);
  return s.runId;
}

test('0.66.0 both: brief がスマホ 3 案（m0..m2 queued）を作って積む → MOBILE で生成・縦長の画像の塊・run は PC 3 案で ready', async () => {
  const w = await world();
  const runId = await submitted(w);
  await handlePresentTask(w.queue.shift(), w.tdeps); // brief
  const kinds = w.queue.map((p) => `${p.kind}${p.index}:${p.attempt}`);
  assert.deepEqual(kinds, ['variant0:0', 'variant1:0', 'variant2:0', 'mobile0:0', 'mobile1:0', 'mobile2:0']);
  const queued = await mobiles(runId);
  assert.deepEqual(queued.map((m) => [m.index, m.status, m.attempt, m.by]), [[0, 'queued', 0, w.uid], [1, 'queued', 0, w.uid], [2, 'queued', 0, w.uid]]);
  assert.equal(queued[0].leaseUntil, w.now() + PRESENT_LEASE_MS.variant);
  await w.drain();
  const r = await run(runId);
  assert.equal(r.state, 'ready');
  assert.equal(r.brief.device, 'both');
  const ms = await mobiles(runId);
  assert.deepEqual(ms.map((m) => [m.status, m.errorCode, m.execToken, m.leaseUntil]), Array(3).fill(['ready', null, null, null]));
  assert.ok(ms.every((m) => typeof m.html === 'string' && m.screenshot?.mime === 'image/png' && m.screenshot.chunks === 1));
  assert.ok(ms.every((m) => !('check' in m) && !('checkStatus' in m)), 'スマホ案は Claude チェックをしない');
  assert.equal((await desktops(runId)).length, 3);
  assert.deepEqual(w.inputs.map((x) => x.deviceType ?? '-'), ['-', '-', '-', 'MOBILE', 'MOBILE', 'MOBILE']);
  assert.deepEqual(w.inputs.slice(3).map((x) => x.index), [0, 1, 2]);
  const blob = (await db.doc(`presentRuns/${runId}/presentBlobs/m1-0`).get()).data();
  assert.equal(blob.by, w.uid);
  assert.deepEqual(pngSize(Buffer.from(blob.data)), { w: MOCK_MOBILE_SIZE.w, h: MOCK_MOBILE_SIZE.h });
  const desk = (await db.doc(`presentRuns/${runId}/presentBlobs/1-0`).get()).data();
  assert.deepEqual(pngSize(Buffer.from(desk.data)), { w: 320, h: 200 }, 'PC 案の画像は今までどおり');
  // 削除はスマホ案と塊も消す（recursiveDelete）
  await w.del(runId);
  assert.equal((await docs(runId)).length, 0);
  assert.equal((await db.collection(`presentRuns/${runId}/presentBlobs`).get()).size, 0);
});

test('0.66.0 pc: スマホ案を作らない・積まない。前の gen の m 文書は brief が消す', async () => {
  const w = await world({ device: 'pc' });
  const runId = await submitted(w);
  const stale = await run(runId);
  await db.doc(`presentRuns/${runId}/presentVariants/m0`).set({ by: w.uid, expireAt: stale.expireAt, index: 0, status: 'ready', attempt: 0 });
  await w.drain();
  assert.equal((await run(runId)).state, 'ready');
  assert.equal((await run(runId)).brief.device, 'pc');
  assert.equal((await mobiles(runId)).length, 0);
  assert.ok(w.inputs.every((x) => x.deviceType === undefined));
  assert.equal(w.inputs.length, 3);
});

test('0.66.0 失敗の分離: スマホ案が失敗しても PC 案と run は ready。スマホ案だけの retry は run を ready のまま積み直す（attempt+1）', async () => {
  const w = await world({ fail: { stitchMobile: [2] } });
  const runId = await submitted(w);
  await w.drain();
  assert.equal((await run(runId)).state, 'ready');
  assert.deepEqual((await desktops(runId)).map((v) => v.status), ['ready', 'ready', 'ready']);
  assert.deepEqual((await mobiles(runId)).map((m) => [m.status, m.errorCode]), [['ready', null], ['ready', null], ['failed', 'stitch-failed']]);
  w.fail.stitchMobile = [];
  const out = await w.retry(runId);
  assert.deepEqual(out.variants, []);
  assert.deepEqual(out.mobiles, [2]);
  assert.equal((await run(runId)).state, 'ready', 'PC 案を積み直さないので run は ready のまま');
  assert.deepEqual(w.queue.map((p) => [p.kind, p.index, p.attempt]), [['mobile', 2, 1]]);
  const m2 = (await mobiles(runId))[2];
  assert.deepEqual([m2.status, m2.attempt, m2.errorCode, m2.html, m2.screenshot], ['queued', 1, null, null, null]);
  await w.drain();
  assert.deepEqual((await mobiles(runId)).map((m) => [m.status, m.attempt]), [['ready', 0], ['ready', 0], ['ready', 1]]);
  assert.equal((await run(runId)).state, 'ready');
  // 何も失敗していなければ bad-state
  await assert.rejects(w.retry(runId), (e) => e.details?.code === 'bad-state');
});

test('0.66.0 run が失敗（PC 3 案とも失敗）→ スマホ案は Stitch を呼ばずに failed。retry は PC 案とスマホ案を両方積み直す', async () => {
  const w = await world({ fail: { stitch: [0, 1, 2] } });
  const runId = await submitted(w);
  await w.drain();
  const r = await run(runId);
  assert.equal(r.state, 'failed');
  assert.deepEqual((await mobiles(runId)).map((m) => [m.status, m.errorCode]), Array(3).fill(['failed', 'stitch-failed']));
  assert.equal(w.inputs.filter((x) => x.deviceType === 'MOBILE').length, 0, 'スマホ案は Stitch を呼ばない');
  assert.ok(w.logs.some(([, m, f]) => m === 'present.task.skip' && f.status === 'mobile-closed'));
  w.fail.stitch = [];
  const out = await w.retry(runId);
  assert.deepEqual([out.variants, out.mobiles], [[0, 1, 2], [0, 1, 2]]);
  assert.equal((await run(runId)).state, 'generating');
  await w.drain();
  assert.equal((await run(runId)).state, 'ready');
  assert.deepEqual((await mobiles(runId)).map((m) => [m.status, m.attempt]), [['ready', 1], ['ready', 1], ['ready', 1]]);
});

test('0.66.0 二重実行: 同じスマホ案のタスクをもう一度受けても取らない（Stitch を呼ばない）', async () => {
  const w = await world();
  const runId = await submitted(w);
  await handlePresentTask(w.queue.shift(), w.tdeps); // brief
  const m0 = w.queue.find((p) => p.kind === 'mobile' && p.index === 0);
  await w.drain();
  const n = w.inputs.length;
  const before = (await mobiles(runId))[0];
  await handlePresentTask(m0, w.tdeps);
  assert.equal(w.inputs.length, n);
  assert.deepEqual((await mobiles(runId))[0], before);
  assert.ok(w.logs.some(([, m, f]) => m === 'present.task.skip' && f.status === 'not-claimed' && f.taskKey === presentMobileTaskKey(runId, 0, 0)));
  // 判定の関数（古い gen・attempt 違い・取得済み・run の状態）
  const live = { state: 'ready', stage: 'variants', gen: 1, brief: { device: 'both' } };
  const q = { status: 'queued', attempt: 0, execToken: null };
  assert.equal(mobileClaimOf(live, q, { gen: 1, attempt: 0 }), 'claim');
  assert.equal(mobileClaimOf({ ...live, state: 'generating' }, q, { gen: 1, attempt: 0 }), 'claim');
  assert.equal(mobileClaimOf(live, q, { gen: 2, attempt: 0 }), null);
  assert.equal(mobileClaimOf(live, q, { gen: 1, attempt: 1 }), null);
  assert.equal(mobileClaimOf(live, { ...q, execToken: 't' }, { gen: 1, attempt: 0 }), null);
  assert.equal(mobileClaimOf({ ...live, state: 'deleting' }, q, { gen: 1, attempt: 0 }), null);
  assert.equal(mobileClaimOf({ ...live, state: 'failed' }, q, { gen: 1, attempt: 0 }), 'close');
  assert.equal(mobileClaimOf({ ...live, brief: { device: 'pc' } }, q, { gen: 1, attempt: 0 }), 'close');
});

test('0.66.0 費用: スマホ案の Stitch も予約→精算（失敗は最悪値）。12-15 上限なし: 旧い ¥2,000 を超えても 6 案とも作る', async () => {
  assert.equal(PRESENT_CAPS.runJpy, Infinity);
  {
    const w = await world({ pricing: { stitchJpy: 50, stitchUnits: 1 }, fail: { stitchMobile: [1] } });
    const runId = await submitted(w);
    await w.drain();
    const r = await run(runId);
    assert.equal(r.spentJpy, 300, 'PC 3 + スマホ 3（失敗した 1 件も送信後なので最悪値）× ¥50');
    assert.equal(r.reservedJpy, 0);
    const resv = (await db.collection(`presentRuns/${runId}/presentReservations`).get()).docs.map((d) => [d.id, d.data().state]);
    const mob = resv.filter(([id]) => /_m[0-2]_[0-9]+_stitch-/.test(id)).map(([, s]) => s).sort();
    assert.deepEqual(mob, ['charged', 'settled', 'settled']);
  }
  {
    const w = await world({ pricing: { stitchJpy: 400, stitchUnits: 1 } });
    const runId = await submitted(w);
    await w.drain();
    const r = await run(runId);
    assert.equal(r.state, 'ready');
    assert.equal(r.spentJpy, 2400, 'PC 3 × 400 + スマホ 3 × 400 = ¥2,400（旧い上限を超えても止めない）');
    assert.deepEqual((await mobiles(runId)).map((m) => [m.status, m.errorCode]), [['ready', null], ['ready', null], ['ready', null]]);
    assert.deepEqual((await desktops(runId)).map((v) => v.status), ['ready', 'ready', 'ready']);
  }
});

test('0.66.0 lease 切れ: expireStale はスマホ案を lease-expired にして open の予約を計上する（run が ready でも）。retry で積み直せる', async () => {
  const w = await world({ pricing: { stitchJpy: 50, stitchUnits: 1 } });
  const runId = await submitted(w);
  await handlePresentTask(w.queue.shift(), w.tdeps); // brief
  // スマホ案のタスクは届かなかった（worker が落ちた）ことにする。m0 には止まった実行の open の予約を作る
  const mobileTasks = w.queue.filter((p) => p.kind === 'mobile');
  w.queue.splice(0, w.queue.length, ...w.queue.filter((p) => p.kind !== 'mobile'));
  assert.equal(mobileTasks.length, 3);
  const callKey = presentCallKey(presentMobileTaskKey(runId, 0, 0), 'stitch-0');
  assert.equal((await w.ledger.reserve({ runId, callKey, worstJpy: 50, stitchUnits: 1, nowMs: w.now() })).ok, true);
  await w.drain();
  assert.equal((await run(runId)).state, 'ready');
  assert.deepEqual(await expireStale(db, w.ledger, runId, w.now(), w.tdeps.log), [], 'lease 内は何もしない');
  w.advance(PRESENT_LEASE_MS.variant + 1);
  const keys = await expireStale(db, w.ledger, runId, w.now(), w.tdeps.log);
  assert.deepEqual(keys.sort(), [0, 1, 2].map((i) => presentMobileTaskKey(runId, i, 0)).sort());
  assert.deepEqual((await mobiles(runId)).map((m) => [m.status, m.errorCode]), Array(3).fill(['failed', 'lease-expired']));
  assert.equal((await db.doc(`presentRuns/${runId}/presentReservations/${callKey}`).get()).data().state, 'charged');
  const r = await run(runId);
  assert.deepEqual([r.state, r.spentJpy, r.reservedJpy], ['ready', 200, 0], 'PC 3 × 50 + 止まった予約 50');
  // 止まった古いタスクが後から届いても取らない（attempt 違いではなく status が failed）
  await handlePresentTask(mobileTasks[1], w.tdeps);
  assert.equal(w.inputs.filter((x) => x.deviceType === 'MOBILE').length, 0);
  const out = await w.retry(runId);
  assert.deepEqual(out.mobiles, [0, 1, 2]);
  await w.drain();
  assert.deepEqual((await mobiles(runId)).map((m) => [m.status, m.attempt]), Array(3).fill(['ready', 1]));
});

test('0.66.0 worker: スマホ案 3 件ぶん maxInstances 4 → 6', () => {
  assert.equal(PRESENT_WORKER.maxInstances, 6);
  // 0.66.3: Stitch 1560 s・lease 1680 s の外側。dispatch は timeout + 60 s（上限 1800 s）
  assert.deepEqual([PRESENT_WORKER.timeoutSeconds, PRESENT_WORKER.dispatchDeadlineSeconds], [1740, 1800]);
});
