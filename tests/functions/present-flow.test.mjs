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
const { handlePresentTask, mockPricing, answersForDesign } = freq('./lib/present/task.js');
const { createMockClaude, createMockSiteFetcher, createMockStitch } = freq('./lib/present/mock.js');
const { createFirestoreLedger } = freq('./lib/present/cost.js');
const { presentMonthKey, presentHourKey, PRESENT_LEASE_MS, PRESENT_CAPS, presentAnswerAfterPackKeys } = freq('./lib/ai/shared/presentContract.js');
const { parsePresentConfig, presentWorkerSecretNames } = freq('./lib/present/flags.js');

if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();

const ANSWERS = {
  'r1-action': { choices: ['reserve'] }, 'r2-pain': { choices: ['mobile'] }, 'r3-audience': { choices: ['local'] }, 'r5-timing': { choices: ['asap'] },
  'd1-impression': { choices: ['trust'] }, 'd2-color': { choices: ['change'], text: '#1E88E5' }, 'd3-imagery': { choices: ['photo'] },
  'd4-density': { choices: ['glance'] }, 'd5-device': { choices: ['both'] },
};
let monthSeq = 0;
/** 0.59.0: Stitch へ渡る入力（StitchInput）を記録する（inputs が無ければそのまま） */
// 0.66.0: 記録するのは PC 案だけ（スマホ案 deviceType MOBILE は present-mobile.test.mjs で見る）
const spyStitch = (g, inputs) => (inputs ? { ...g, generate: (input, hooks) => { if (input.deviceType !== 'MOBILE') inputs.push(input); return g.generate(input, hooks); } } : g);

async function world({ mode = 'mock', fail = {}, pricing = {}, compileAfterCss, stitchInputs } = {}) {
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
    runtime: async () => ({ mode: 'mock', claude: createMockClaude(o), stitch: spyStitch(createMockStitch(o), stitchInputs), pricing: mockPricing(pricing), ...(compileAfterCss ? { compileAfterCss } : {}) }) };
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
const variants = async (id) => (await db.collection(`presentRuns/${id}/presentVariants`).get()).docs.filter((d) => /^[0-2]$/.test(d.id)).map((d) => d.data()).sort((a, b) => a.index - b.index);

test('mock e2e: start → hearing → brief → 3 案 ready（画像の塊・Before の塊・費用 0）', async () => {
  const w = await world();
  const s = await w.start();
  assert.equal(s.created, true);
  assert.equal(s.state, 'hearing');
  assert.equal((await run(s.runId)).state, 'hearing', 'server writes hearing (same as the UI mock)');
  assert.equal((await db.doc(`presentRuns/${s.runId}/presentParts/before`).get()).data().by, w.uid);
  assert.equal(w.queue.length, 0, '2026-12-08: start は analyze を積まない');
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

test('2026-12-08 answers-locked: 案ができた後、同じ回答は同じ gen（積まない）・違う回答は answers-locked（bad-state ではない）・run は変わらない', async () => {
  const w = await world();
  const s = await w.start();
  await w.submit(s.runId);
  await w.drain();
  const before = await run(s.runId);
  assert.equal(before.state, 'ready');
  const same = await w.submit(s.runId);
  assert.equal(same.gen, before.gen);
  assert.equal(w.queue.length, 0, '同じ回答は積まない');
  const other = { ...ANSWERS, 'd1-impression': { choices: ['friendly'] } };
  await assert.rejects(handleSubmitPresentHearing({ auth: { uid: w.uid, token: { email: `${w.uid}@x.example`, email_verified: true } }, data: { runId: s.runId, answers: other } }, w.deps),
    (e) => { assert.equal(e.details?.code, 'answers-locked'); assert.equal(e.code, 'failed-precondition'); return true; });
  const after = await run(s.runId);
  assert.deepEqual([after.state, after.gen, after.answers], [before.state, before.gen, before.answers]);
  assert.equal(w.queue.length, 0);
});

test('1208 U4: submit の design（主の色・スタイルの補足）は designPick に保存・3 案の Stitch へ渡る・retry(variants) も同じ値・違う色は answers-locked', async () => {
  const inputs = [];
  const w = await world({ fail: { stitch: [1] }, stitchInputs: inputs });
  const s = await w.start();
  const a = { uid: w.uid, token: { email: `${w.uid}@x.example`, email_verified: true } };
  const design = { primaryColor: '#4fb3e8', styleNote: '  背景は青空のように  ' };
  await assert.rejects(handleSubmitPresentHearing({ auth: a, data: { runId: s.runId, answers: ANSWERS, design: { primaryColor: 'blue' } } }, w.deps), code('bad-request'));
  await assert.rejects(handleSubmitPresentHearing({ auth: a, data: { runId: s.runId, answers: ANSWERS, design: { primaryColor: null, styleNote: 'a\nb' } } }, w.deps), code('bad-request'));
  const sub = await handleSubmitPresentHearing({ auth: a, data: { runId: s.runId, answers: ANSWERS, design } }, w.deps);
  assert.equal(sub.gen, 1);
  await w.drain();
  const r = await run(s.runId);
  assert.deepEqual(r.designPick, { primaryColor: '#4FB3E8', styleNote: '背景は青空のように' });
  assert.deepEqual(inputs.map((i) => i.design), [0, 1, 2].map(() => r.designPick));
  // 二重送信（同じ design）は同じ gen・違う色は answers-locked
  assert.equal((await handleSubmitPresentHearing({ auth: a, data: { runId: s.runId, answers: ANSWERS, design } }, w.deps)).gen, 1);
  await assert.rejects(handleSubmitPresentHearing({ auth: a, data: { runId: s.runId, answers: ANSWERS, design: { primaryColor: '#2563EB' } } }, w.deps), code('answers-locked'));
  await assert.rejects(w.submit(s.runId), code('answers-locked'), 'design を外した送信も違う入力');
  // 失敗した案 2 の作り直しは保存した designPick を使う
  const before = inputs.length;
  await w.retry(s.runId, 'variants');
  await w.drain();
  assert.ok(inputs.length > before);
  for (const i of inputs.slice(before)) assert.deepEqual(i.design, r.designPick);
  assert.ok(!JSON.stringify(w.logs).includes('青空'), 'ログに補足を出さない');
});

test('1208 U4: design なしの submit は今まで通り（designPick を書かない・Stitch へ design を渡さない）', async () => {
  const inputs = [];
  const w = await world({ stitchInputs: inputs });
  const s = await w.start();
  await w.submit(s.runId);
  await w.drain();
  const r = await run(s.runId);
  assert.equal(r.state, 'ready');
  assert.ok(!('designPick' in r));
  assert.equal(inputs.length, 3);
  for (const i of inputs) assert.ok(!('design' in i));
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
  assert.deepEqual(presentWorkerSecretNames({ PRESENT_AI_MODE: 'on', PRESENT_DESIGN_PROVIDER: 'gemini' }), ['ANTHROPIC_API_KEY', 'STITCH_API_KEY', 'GEMINI_API_KEY']);
});

test('二重配信のタスクは実行権が取れず捨てる（warn）', async () => {
  const w = await world();
  const s = await w.start();
  await w.submit(s.runId);
  const p = w.queue[0];
  assert.equal(p.kind, 'brief');
  await handlePresentTask(p, w.tdeps);
  await handlePresentTask({ ...p }, w.tdeps);
  assert.ok(w.logs.some(([l, m, f]) => l === 'warn' && m === 'present.task.skip' && f.taskKey.endsWith(':brief:1')));
  assert.equal((await run(s.runId)).stage, 'variants');
});

test('2026-12-08 analyze 廃止: start は insights [] / ok・analyze を積まない・予約も費用も 0', async () => {
  const w = await world({ pricing: { claudeJpy: 10 } });
  const s = await w.start();
  const r = await run(s.runId);
  assert.deepEqual([r.insights, r.insightsStatus, r.analyzeLeaseUntil, r.analyzeGen], [[], 'ok', null, 0]);
  assert.equal(w.queue.length, 0);
  assert.equal(r.spentJpy, 0);
  assert.equal(r.reservedJpy, 0);
  assert.equal((await db.collection(`presentRuns/${s.runId}/presentReservations`).get()).size, 0);
});

test('2026-12-08 analyze 廃止（古い文書・古い画面）: 残った analyze タスクは AI を呼ばず ok で閉じる・retry(analyze) は積まずに ok で閉じる・lease 切れも ok', async () => {
  const w = await world({ pricing: { claudeJpy: 10 } });
  let calls = 0;
  const rt = await w.tdeps.runtime();
  w.tdeps.runtime = async () => ({ ...rt, claude: new Proxy(rt.claude, { get: (t, k) => { if (typeof t[k] === 'function') return (...a) => { calls++; return t[k](...a); }; return t[k]; } }) });
  const old = { insights: null, insightsStatus: 'pending', analyzeGen: 0, analyzeToken: null };
  // 1) デプロイ前に積まれた analyze タスク
  const a = await w.start(w.uid, { requestId: 'req-old00001' });
  await db.doc(`presentRuns/${a.runId}`).update({ ...old, analyzeLeaseUntil: w.deps.now() + PRESENT_LEASE_MS.analyze });
  await handlePresentTask({ kind: 'analyze', runId: a.runId, requestId: 'req-old00001', gen: 0 }, w.tdeps);
  const ra = await run(a.runId);
  assert.deepEqual([ra.insights, ra.insightsStatus, ra.analyzeLeaseUntil, ra.spentJpy], [[], 'ok', null, 0]);
  assert.equal(calls, 0, 'AI を呼ばない');
  assert.ok(w.logs.some(([l, m, f]) => l === 'warn' && m === 'present.task.skip' && f.status === 'analyze-removed' && f.closed === true));
  // 2) 古い画面の retry(analyze)（failed の文書）
  const b = await w.start(w.uid, { requestId: 'req-old00002' });
  await db.doc(`presentRuns/${b.runId}`).update({ ...old, insightsStatus: 'failed', analyzeLeaseUntil: null });
  const out = await w.retry(b.runId, 'analyze');
  assert.deepEqual(out.variants, []);
  assert.equal(w.queue.length, 0, '積まない');
  const rb = await run(b.runId);
  assert.deepEqual([rb.insights, rb.insightsStatus, rb.reservedJpy], [[], 'ok', 0]);
  assert.ok(w.logs.some(([l, m]) => l === 'warn' && m === 'present.retry.analyze-removed'));
  // 3) pending のまま lease 切れ → retry の前の掃除で ok
  const c = await w.start(w.uid, { requestId: 'req-old00003' });
  await db.doc(`presentRuns/${c.runId}`).update({ ...old, analyzeLeaseUntil: w.deps.now() + 1 });
  w.advance(10_000);
  await w.retry(c.runId, 'analyze');
  const rc = await run(c.runId);
  assert.deepEqual([rc.insights, rc.insightsStatus, rc.analyzeLeaseUntil], [[], 'ok', null]);
  assert.equal(calls, 0);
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

test('上限なし（12-15）: 旧い run の上限（¥2,000）を超える予約でも止めずに進む', async () => {
  assert.equal(PRESENT_CAPS.runJpy, Infinity);
  const w = await world({ pricing: { claudeJpy: 2_001 } });
  const s = await w.start();
  await w.submit(s.runId);
  await w.drain();
  const r = await run(s.runId);
  assert.notEqual(r.errorCode, 'cap-run');
  assert.ok(r.spentJpy >= 2_001, `spent ${r.spentJpy}`);
  assert.notEqual(r.brief ?? null, null);
});

test('生成中の削除: 予約は最悪値で計上・月の reserved は 0・worker の書き込みは捨てる', async () => {
  const w = await world({ pricing: { stitchJpy: 50, stitchUnits: 1, claudeJpy: 10 } });
  // 0.61.0: この test は削除と予約の数え方を見る。アートディレクションの段（mock に art があれば +10 円）は present-art-flow で見る
  w.tdeps.art = { enabled: false };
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
  assert.equal(u.spentJpy, 10 + 50, 'brief + Stitch 1 単位（2026-12-08: analyze は無い）');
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

const usageOf = async (w, ms = w.deps.now()) => (await db.doc(`presentUsage/${presentMonthKey(ms)}`).get()).data();

test('回数制限: サイト取得の前に試みを数える（取得の失敗も 1 回）・上限なら取得しない（SEC-LOW2）', async () => {
  const w = await world();
  let fetches = 0;
  w.deps.site = () => ({ snapshot: async () => { fetches++; return { ok: false, code: 'url-unreachable', elapsedMs: 1 }; } });
  await assert.rejects(w.start(w.uid, { requestId: 'req-fail-0001' }), code('url-unreachable'));
  const hk = presentHourKey(w.deps.now(), w.uid);
  const u = await usageOf(w);
  assert.equal(u.startsByUidHour[hk], 1);
  assert.equal(u.runs, undefined, 'run は作っていない');
  await db.doc(`presentUsage/${presentMonthKey(w.deps.now())}`).set({ startsByUidHour: { [hk]: PRESENT_CAPS.startsPerHour } }, { merge: true });
  await assert.rejects(w.start(w.uid, { requestId: 'req-fail-0002' }), code('rate-limited'));
  assert.equal(fetches, 1, '上限なら外へ取りに行かない');
});

test('月・日の鍵はどちらも開始の時刻 t0（取得中に JST の月をまたいでも同じ月・同じ日）', async () => {
  const w = await world();
  const d = new Date(w.deps.now() + 9 * 3_600_000);
  const nextMonthJst = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - 9 * 3_600_000;
  w.advance(nextMonthJst - 1_000 - w.deps.now());
  const t0 = w.deps.now();
  await db.doc(`presentUsage/${presentMonthKey(t0)}`).delete();
  const real = w.deps.site('mock');
  w.deps.site = () => ({ snapshot: async (u) => { w.advance(5_000); return real.snapshot(u); } });
  const s = await w.start();
  assert.equal(s.created, true);
  const u = await usageOf(w, t0);
  const day = new Date(t0 + 9 * 3_600_000).toISOString().slice(8, 10);
  assert.equal(u.runs, 1);
  assert.deepEqual(u.byDay, { [day]: 1 });
  assert.equal(u.startsByUidHour[presentHourKey(t0, w.uid)], 1);
});

test('止まった案（タスクが届かず lease 切れ）: retry(variants) が先に lease-expired にしてから積み直す', async () => {
  const w = await world();
  const s = await w.start();
  await w.drain();
  await w.submit(s.runId);
  await handlePresentTask(w.queue.shift(), w.tdeps); // brief → 3 案 queued（0.66.0: d5=both なのでスマホ 3 案も）
  assert.equal(w.queue.length, 6);
  w.queue.length = 0; // 案のタスクが届かなかった
  const vs0 = await variants(s.runId);
  assert.ok(vs0.every((v) => typeof v.leaseUntil === 'number' && v.leaseUntil > w.deps.now()), 'variant.leaseUntil は epoch ms');
  await assert.rejects(w.retry(s.runId, 'variants'), code('bad-state'), 'lease 内は作り直さない');
  w.advance(PRESENT_LEASE_MS.variant + 1);
  const r = await w.retry(s.runId, 'variants');
  assert.deepEqual(r.variants, [0, 1, 2]);
  assert.deepEqual(r.mobiles, [0, 1, 2]);
  assert.deepEqual(w.queue.map((q) => [q.kind, q.index, q.attempt]), [['variant', 0, 1], ['variant', 1, 1], ['variant', 2, 1], ['mobile', 0, 1], ['mobile', 1, 1], ['mobile', 2, 1]]);
  assert.equal(w.logs.filter(([l, m]) => l === 'warn' && m === 'present.lease.expired').length, 6);
  await w.drain();
  assert.equal((await run(s.runId)).state, 'ready');
});

test('止まった案が checking（画像はできている）: retry(variants) は ready（チェック失敗）で回復し、積まずに成功を返す', async () => {
  const w = await world();
  const s = await w.start();
  await w.drain();
  await w.submit(s.runId);
  await w.drain();
  await db.doc(`presentRuns/${s.runId}/presentVariants/0`).update({ status: 'checking', checkStatus: 'pending', execToken: 'tok-stuck', leaseUntil: w.deps.now() - 1 });
  await db.doc(`presentRuns/${s.runId}`).update({ state: 'generating' });
  const r = await w.retry(s.runId, 'variants');
  assert.deepEqual(r.variants, []);
  assert.equal(w.queue.length, 0);
  const v0 = (await variants(s.runId))[0];
  assert.deepEqual([v0.status, v0.checkStatus, v0.leaseUntil], ['ready', 'failed', null]);
  assert.equal((await run(s.runId)).state, 'ready');
});

test('retry(variants): 積めなかった案は failed（unavailable）・1 つも積めなければ unavailable（成功と言わない）', async () => {
  const w = await world({ fail: { stitch: [1] } });
  const s = await w.start();
  await w.drain();
  await w.submit(s.runId);
  await w.drain();
  w.deps.tasks = { enqueue: async () => { throw new Error('queue down'); } };
  await assert.rejects(w.retry(s.runId, 'variants'), code('unavailable'));
  const vs = await variants(s.runId);
  assert.deepEqual([vs[1].status, vs[1].errorCode, vs[1].attempt], ['failed', 'unavailable', 1]);
  assert.equal((await run(s.runId)).state, 'ready');
});

test('0.58.0 mock e2e: run.beforeImages・Before の data-pid・各案の afterHtml（data-pimg / data-pbg・CSP が先頭・script なし）', async () => {
  const w = await world();
  const s = await w.start();
  await w.drain();
  await w.submit(s.runId);
  await w.drain();
  const r = await run(s.runId);
  assert.deepEqual(r.beforeImages.map((i) => i.role), ['logo', 'photo', 'photo', 'illustration']);
  const before = (await db.doc(`presentRuns/${s.runId}/presentParts/before`).get()).data().html;
  assert.equal((before.match(/ data-pid="\d+"/g) ?? []).length, 4);
  const vs = await variants(s.runId);
  for (const v of vs) {
    assert.equal(typeof v.afterHtml, 'string');
    assert.match(v.afterHtml, /<head><meta http-equiv="Content-Security-Policy"/);
    assert.ok(!/<script/i.test(v.afterHtml));
    assert.match(v.afterHtml, /<header\b[^>]*>(?:(?!<\/header>)[\s\S])*data-pimg="0"/, 'logo in header');
    assert.match(v.afterHtml, /data-pbg="\d"/);
    assert.ok(v.html.includes('cdn.tailwindcss.com'), 'html フィールドは従来どおり（変更なし）');
  }
  assert.equal(w.logs.filter(([lv, m]) => lv === 'warn' && m === 'present.after').length, 0);
  assert.ok(!JSON.stringify(w.logs.filter(([, m]) => m === 'present.after')).includes('data:'), 'ログに中身を出さない');
});

test('0.58.0 After の CSS が投げても案は ready・afterHtml は null・warn 1 件ずつ（AC12）', async () => {
  const w = await world({ compileAfterCss: async () => { throw new Error('boom'); } });
  const s = await w.start();
  await w.drain();
  await w.submit(s.runId);
  await w.drain();
  const vs = await variants(s.runId);
  assert.deepEqual(vs.map((v) => [v.status, v.checkStatus, v.afterHtml]), [['ready', 'ok', null], ['ready', 'ok', null], ['ready', 'ok', null]]);
  assert.equal(w.logs.filter(([lv, m, f]) => lv === 'warn' && m === 'present.after' && f.status === 'error' && !f.mobile).length, 3);
});

// 0.59.0（PLAN_0.59.0_RESEMBLANCE §11.1 AC-11・AC-8）: run.siteStyle は fixture で直接置く（A の抽出を待たない）。色は合成の値だけ
const { FieldValue } = freq('firebase-admin/firestore');
// 1208 U4: 0.59.0 の色の行の確認は STC_VARIANT_PALETTES=false の文で（配線＝run.siteStyle → StitchInput は同じ）。1.6.0 の Palette の行は present-palette.test.mjs
const { buildStitchPrompt: buildStitchPromptLive } = freq('./lib/present/prompts.js');
const buildStitchPrompt = (input) => buildStitchPromptLive(input, { variantPalettes: false });
const FLOW_SS = { bg: '#FAFAF7', text: '#222222', primary: '#2A7F62', accent: null, fontKind: 'rounded' };

test('0.59.0 AC-11: run.siteStyle（検査済み）と redact 済みの見出しが Stitch に渡る・古い run / 壊れた siteStyle は null で案は ready・After に動きの層', async () => {
  for (const [label, siteStyle, want] of [
    ['valid', FLOW_SS, FLOW_SS],
    ['old run (no field)', FieldValue.delete(), null],
    ['broken', { bg: 'red', text: null, primary: '#2a7f62', accent: null, fontKind: 'sans', extra: 1 }, null],
  ]) {
    const inputs = [];
    const w = await world({ stitchInputs: inputs });
    const s = await w.start();
    await w.drain();
    await db.doc(`presentRuns/${s.runId}`).update({ siteStyle });
    await w.submit(s.runId);
    await w.drain();
    const vs = await variants(s.runId);
    assert.deepEqual(vs.map((v) => v.status), ['ready', 'ready', 'ready'], label);
    assert.deepEqual(inputs.map((i) => i.index).sort(), [0, 1, 2], label);
    const outline = (await run(s.runId)).outline;
    for (const input of inputs) {
      assert.deepEqual(input.siteStyle, want, label);
      assert.deepEqual(input.currentSections, outline.headings, label);
    }
    const v1 = buildStitchPrompt(inputs.find((i) => i.index === 0));
    assert.equal(v1.includes('#2A7F62'), want !== null, label);
    assert.equal(v1.includes('Use a calm, neutral palette with one accent color.'), want === null, label);
    assert.ok(v1.includes('Keep the current section order exactly as listed in <current_sections>.'), label);
    // 古い run の案2 は今日の色の行（brandColor）
    if (want === null) assert.ok(buildStitchPrompt(inputs.find((i) => i.index === 1)).includes('Primary brand color: #1E88E5.'), label);
    // 0.60.0 A2: AFTER_WOW_PACKS のときはパックの CSS が 0.59.0 の動きの層の代わり（pack 無しの出力は present-after-flow の T-A-9）
    // 1209 U7: 案1・案2 のパックは回答の d1 から（pw-vN の N はパックの鍵の番号。案3 は性格のパック＝pw-v3）
    const keys = presentAnswerAfterPackKeys(answersForDesign(await run(s.runId)));
    for (const v of vs) {
      const want = v.index === 2 ? 'pw-v3' : `pw-${(keys ? keys[`v${v.index + 1}`] : `v${v.index + 1}`).slice(0, 2)}`;
      assert.ok(v.afterHtml.includes(`<body class="pw-root ${want} `) && !v.afterHtml.includes('pmotion-'), `${label}: 案${v.index + 1} は pw-root ${want}`);
    }
    assert.ok(!JSON.stringify(w.logs).includes('#2A7F62'), 'ログに色を出さない');
  }
});

// 0.59.0 統合（A+B）: mock の取得が返す siteStyle（MOCK_SITE_STYLE）が request.ts → run.siteStyle → task.ts → StitchInput → buildStitchPrompt まで届く（fixture で上書きしない）
const { MOCK_SITE_STYLE } = freq('./lib/present/mock.js');

test('0.59.0 A+B e2e: 取得時の siteStyle が run に残り、案1 の指示文に今の色が入り、案3 には入らない', async () => {
  const inputs = [];
  const w = await world({ stitchInputs: inputs });
  const s = await w.start();
  await w.drain();
  assert.deepEqual((await run(s.runId)).siteStyle, MOCK_SITE_STYLE);
  await w.submit(s.runId);
  await w.drain();
  assert.deepEqual((await variants(s.runId)).map((v) => v.status), ['ready', 'ready', 'ready']);
  assert.deepEqual(inputs.map((i) => i.index).sort(), [0, 1, 2]);
  for (const input of inputs) assert.deepEqual(input.siteStyle, MOCK_SITE_STYLE);
  const hexes = [MOCK_SITE_STYLE.bg, MOCK_SITE_STYLE.text, MOCK_SITE_STYLE.primary, MOCK_SITE_STYLE.accent];
  const v1 = buildStitchPrompt(inputs.find((i) => i.index === 0));
  const v3 = buildStitchPrompt(inputs.find((i) => i.index === 2));
  for (const h of hexes) assert.ok(v1.includes(h), `v1 に ${h}`);
  for (const h of hexes) assert.ok(!v3.includes(h), `v3 に ${h} を入れない`);
  assert.ok(v1.includes('Typeface: a sans-serif (gothic) Japanese font'));
  assert.ok(!v3.includes('Typeface:'));
  assert.ok(!JSON.stringify(w.logs).includes(MOCK_SITE_STYLE.primary), 'ログに色を出さない');
});
