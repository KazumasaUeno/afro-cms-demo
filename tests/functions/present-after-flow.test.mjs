// 0.60.0 A2: task.ts が AFTER_WOW_PACKS のときだけ pack を渡す（PLAN_0.60.0_WOW §5.2-4・§11.1 T-A-9 / T-A-10・lead r1 F2）。
// npm run test:functions（emulators:exec・demo- プロジェクト）からだけ動く。出口は mock（外部へ送らない）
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
const { handlePresentTask, mockPricing, AFTER_WOW_PACKS, presentAfterBuildOptions } = freq('./lib/present/task.js');
const { createMockClaude, createMockSiteFetcher, createMockStitch } = freq('./lib/present/mock.js');
const { createFirestoreLedger } = freq('./lib/present/cost.js');
const { buildAfterHtml } = freq('./lib/present/afterHtml.js');
const { presentMonthKey, presentMotionLevel, choosePresentPersona, presentAfterPackKey, presentAnswerAfterPackKeys } = freq('./lib/ai/shared/presentContract.js');
const { parsePresentConfig } = freq('./lib/present/flags.js');

if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();

const ANSWERS = {
  'r1-action': { choices: ['reserve'] }, 'r2-pain': { choices: ['mobile'] }, 'r3-audience': { choices: ['local'] }, 'r5-timing': { choices: ['asap'] },
  'd1-impression': { choices: ['trust'] }, 'd2-color': { choices: ['change'], text: '#1E88E5' }, 'd3-imagery': { choices: ['photo'] },
  'd4-density': { choices: ['glance'] }, 'd5-device': { choices: ['both'] },
};
const S1_BRIEF = { impressions: ['信頼', 'あたたかい'], audience: '保育士を目指す人', goal: '求人への応募を増やす', summary: '保育園の求人', mustKeep: [], sections: [] };

test('T-A-9: AFTER_WOW_PACKS は true・false 相当では pack を渡さず 0.59.0 の motion（マスコットの除外・飾り・パックの CSS がすべて無い）', async () => {
  assert.equal(AFTER_WOW_PACKS, true);
  for (const index of [0, 1, 2]) {
    assert.deepEqual(presentAfterBuildOptions(index, S1_BRIEF, false), { motion: presentMotionLevel(index) });
    assert.deepEqual(presentAfterBuildOptions(index, S1_BRIEF, true), { pack: { index, persona: 'storybook' } });
    assert.deepEqual(presentAfterBuildOptions(index, S1_BRIEF), { pack: { index, persona: 'storybook' } }, '既定は AFTER_WOW_PACKS');
  }
  assert.equal(presentAfterBuildOptions(2, null, true).pack.persona, choosePresentPersona(null).persona);
  const compileCss = async () => '';
  assert.equal(presentAfterBuildOptions(0, S1_BRIEF, false, compileCss).compileCss, compileCss);
  const html = '<html><head></head><body><main><section><h1>A<br>B</h1><img src="https://x.example/a.jpg"></section><section><h2>x</h2></section></main></body></html>';
  const images = [{ id: 1, role: 'photo', w: 800, h: 600, bytes: 1 }, { id: 2, role: 'illustration', w: 500, h: 500, bytes: 1 }];
  for (const index of [0, 1, 2]) {
    const off = await buildAfterHtml(html, null, images, presentAfterBuildOptions(index, S1_BRIEF, false, compileCss));
    const legacy = await buildAfterHtml(html, null, images, { compileCss, motion: presentMotionLevel(index) });
    assert.equal(off.html, legacy.html, '0.59.0 と同一');
    assert.ok(!/pw-/.test(off.html));
    assert.equal(off.pack, undefined);
  }
});

test('T-A-10: task.ts 経由（mock の e2e）で案ごとに pack が付き、ログは鍵と枠の数だけ（HTML・data: を出さない）', async () => {
  let clock = Date.UTC(2061, 4, 10, 3);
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
  let seq = 0;
  const o = { delayMs: 0, fail: {} };
  const tdeps = { db, now: () => clock, newToken: () => `tok${++seq}`, ledger, tasks, log,
    runtime: async () => ({ mode: 'mock', claude: createMockClaude(o), stitch: createMockStitch(o), pricing: mockPricing({}) }) };
  const auth = { uid, token: { email: `${uid}@x.example`, email_verified: true } };
  const drain = async () => { while (queue.length) await handlePresentTask(queue.shift(), tdeps); };
  const s = await handleStartPresentRun({ auth, data: { requestId: 'req-00000060', url: 'https://example.jp/' } }, deps);
  await drain();
  await handleSubmitPresentHearing({ auth, data: { runId: s.runId, answers: ANSWERS } }, deps);
  await drain();
  const run = (await db.doc(`presentRuns/${s.runId}`).get()).data();
  const persona = choosePresentPersona(run.brief).persona;
  // 0.66.0: d5=both はスマホ案の After も作る（ログは mobile: true）
  assert.equal(logs.filter(([, m, f]) => m === 'present.after' && f.mobile === true).length, 3);
  const after = logs.filter(([, m, f]) => m === 'present.after' && !f.mobile);
  assert.equal(after.length, 3);
  assert.deepEqual(after.map(([lv, , f]) => [lv, f.index, f.pack]).sort((a, b) => a[1] - b[1]), [0, 1, 2].map((i) => ['info', i, i === 2 ? presentAfterPackKey(i, persona) : presentAnswerAfterPackKeys(ANSWERS)[`v${i + 1}`]]));
  // 1209 U7: d1=trust → 案1 v3-natural・案2 v1（案2 は塗らないパック・上品・信頼にポップを出さない）
  assert.deepEqual(presentAnswerAfterPackKeys(ANSWERS), { v1: 'v3-natural', v2: 'v1' });
  for (const [, , f] of after) assert.equal(typeof f.mascotSlots, 'number');
  const text = JSON.stringify(after);
  assert.ok(!text.includes('data:') && !text.includes('<') && !text.includes('pw-'), 'ログに中身を出さない');
  const vs = (await db.collection(`presentRuns/${s.runId}/presentVariants`).get()).docs.filter((d) => /^[0-2]$/.test(d.id)).map((d) => d.data());
  for (const v of vs) {
    assert.match(v.afterHtml, /<body class="pw-root pw-v[123] pw-p-/);
    assert.ok(!v.afterHtml.includes('pmotion-'), 'パックの CSS が 0.59.0 の動きの層の代わり');
  }
  clock += 1;
});
