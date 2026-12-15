// 0.60.0 統合（A2 × B2）: choosePresentPersona(brief) の答えが、Stitch の案3 の指示文（STC@1.3.0 の Mood 行）と
// task.ts が選ぶ After のパック（pw-p-v3-*）の両方で同じになることを、mock の e2e で 1 本確かめる。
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
const { handlePresentTask, mockPricing } = freq('./lib/present/task.js');
const { createMockClaude, createMockSiteFetcher, createMockStitch } = freq('./lib/present/mock.js');
const { createFirestoreLedger } = freq('./lib/present/cost.js');
const { buildStitchPrompt, STC_MOOD_EN, STC_MOOD_ANSWER_EN, STC_VARIANT_MOOD_EN, STC_VARIANT_TONE_EN } = freq('./lib/present/prompts.js');
const { presentMonthKey, choosePresentPersona } = freq('./lib/ai/shared/presentContract.js');
const { parsePresentConfig } = freq('./lib/present/flags.js');

if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();

// あたたかい・保育園（mock の brief は架空の園の見本）
const ANSWERS = {
  'r1-action': { choices: ['reserve'] }, 'r2-pain': { choices: ['mobile'] }, 'r3-audience': { choices: ['local'] }, 'r5-timing': { choices: ['asap'] },
  'd1-impression': { choices: ['warm'] }, 'd2-color': { choices: ['keep'] }, 'd3-imagery': { choices: ['illustration'] },
  'd4-density': { choices: ['glance'] }, 'd5-device': { choices: ['both'] },
};

/**
 * 開始 → ヒアリング送信 → 全タスクまで mock で流す。afterSubmit は送信後・タスクの前に run を書き換える（壊れた保存値の再現用）。
 * Stitch に渡った input と指示文、log.warn の呼び出しを返す
 */
async function runScenario(clock, requestId, afterSubmit = null) {
  await db.doc(`presentUsage/${presentMonthKey(clock)}`).delete();
  const uid = `adm${randomUUID().slice(0, 8)}`;
  await db.doc(`accounts/${uid}`).set({ status: 'active', email: `${uid}@x.example`, role: 'admin' });
  const queue = [];
  const warns = [];
  const log = { info: () => {}, warn: (...args) => { warns.push(args); }, error: () => {} };
  const ledger = createFirestoreLedger(db, { logger: log });
  const tasks = { enqueue: async (p) => { queue.push(p); return 'enqueued'; } };
  const cfg = () => parsePresentConfig('mock', '48', () => ({ ok: false, invalid: ['X'] }));
  const deps = { db, now: () => clock, config: cfg, site: () => createMockSiteFetcher({ delayMs: 0 }), tasks, ledger, log };
  let seq = 0;
  const o = { delayMs: 0, fail: {} };
  // 本物の Stitch アダプタと同じく buildStitchPrompt(input) を作って記録する（中身は mock のまま）
  const prompts = new Map();
  const inputs = new Map();
  const mockStitch = createMockStitch(o);
  const stitch = { ...mockStitch, generate: async (input, hooks) => { if (input.deviceType === 'MOBILE') return mockStitch.generate(input, hooks); prompts.set(input.index, buildStitchPrompt(input)); inputs.set(input.index, input); return mockStitch.generate(input, hooks); } };
  const tdeps = { db, now: () => clock, newToken: () => `tok${++seq}`, ledger, tasks, log,
    runtime: async () => ({ mode: 'mock', claude: createMockClaude(o), stitch, pricing: mockPricing({}) }) };
  const auth = { uid, token: { email: `${uid}@x.example`, email_verified: true } };
  const drain = async () => { while (queue.length) await handlePresentTask(queue.shift(), tdeps); };
  const s = await handleStartPresentRun({ auth, data: { requestId, url: 'https://example.jp/' } }, deps);
  await drain();
  await handleSubmitPresentHearing({ auth, data: { runId: s.runId, answers: ANSWERS } }, deps);
  if (afterSubmit) await afterSubmit(s.runId);
  await drain();
  return { runId: s.runId, prompts, inputs, warns };
}

test('0.60.0 統合: あたたかい保育園の brief → 案3 の指示文は storybook の Mood・案3 の afterHtml は storybook のパック（同じ性格）', async () => {
  const { runId, prompts, warns } = await runScenario(Date.UTC(2062, 4, 10, 3), 'req-00000061');
  const s = { runId };
  assert.equal(warns.filter(([m]) => m === 'present.answers.invalid').length, 0, '正しい回答では warn しない');
  const run = (await db.doc(`presentRuns/${s.runId}`).get()).data();
  assert.equal(choosePresentPersona(run.brief).persona, 'storybook', 'あたたかい・保育園は storybook');
  assert.equal(prompts.size, 3, 'Stitch は 3 案');
  // 1208 lead M1/M3（1.7.0・回答あり）: 案3 は書体・形・色の語を外した STC_MOOD_ANSWER_EN の行（性格は resolvePresentPersona＝d1 の warm → storybook）
  assert.ok(prompts.get(2).split('\n').includes(STC_MOOD_ANSWER_EN.storybook), '案3 の指示文は storybook の Mood（回答ありの文）');
  for (const k of Object.keys(STC_MOOD_EN)) assert.ok(!prompts.get(2).includes(STC_MOOD_EN[k]), `案3 に 1.6.0 の ${k} の Mood は無い`);
  for (const k of ['natural', 'dynamic', 'luxe']) assert.ok(!prompts.get(2).includes(STC_MOOD_ANSWER_EN[k]), `案3 に ${k} の Mood は無い`);
  // 1208 U4（STC-001@1.6.0）: 案1・案2 は固定の Mood 行（性格の行ではない）。
  // 1208 回答の反映（STC-001@1.7.0。回答がある run）: 案1・案2 の固定の Mood は明るさだけの Tone 行に替わる（1.6.0 の文は present-answers.test.mjs の sha256 が縛る）
  for (const i of [0, 1]) {
    const role = i === 0 ? 'resemble' : 'middle';
    assert.equal(prompts.get(i).split('\n').filter((l) => l.startsWith('Mood:')).join(), '', `案${i + 1} に Mood 行は無い（1.7.0）`);
    assert.ok(prompts.get(i).split('\n').includes(STC_VARIANT_TONE_EN[role]), `案${i + 1} は Tone 行`);
    assert.ok(prompts.get(i).includes('Client hearing directives'), `案${i + 1} に回答の指示の節（task.ts → StitchInput.answers の配線）`);
    assert.ok(!prompts.get(i).includes(STC_VARIANT_MOOD_EN[role]), `案${i + 1} に 1.6.0 の固定の Mood は無い`);
    for (const k of Object.keys(STC_MOOD_EN)) assert.ok(!prompts.get(i).includes(STC_MOOD_EN[k]) && !prompts.get(i).includes(STC_MOOD_ANSWER_EN[k]), `案${i + 1} に性格の Mood は無い`);
  }

  const vs = (await db.collection(`presentRuns/${s.runId}/presentVariants`).get()).docs.filter((d) => /^[0-2]$/.test(d.id)).map((d) => d.data());
  const v3 = vs.find((v) => v.index === 2);
  assert.ok(v3 && typeof v3.afterHtml === 'string', '案3 の afterHtml');
  assert.match(v3.afterHtml, /<body class="[^"]*\bpw-p-v3-storybook\b/, '案3 の After は storybook のパック');
});

test('1208 lead M4: 送信後に保存済みの回答が壊れたら、タスクは回答を使わず 1.6.0 の文に落ち、present.answers.invalid を問いの id と理由だけで warn する', async () => {
  const MARK = 'zz-corrupt-値-7f3a';
  const { runId, prompts, inputs, warns } = await runScenario(Date.UTC(2062, 5, 10, 3), 'req-00000062', async (id) => {
    await db.doc(`presentRuns/${id}`).update({ answers: { ...ANSWERS, 'r1-action': { choices: [MARK] } } });
  });
  assert.equal(prompts.size, 3, 'Stitch は 3 案（回答が壊れても止めない）');
  // 0.66.0: d5=both のスマホ案も同じ warn を出す（PC 案のタスク鍵 :v{i}: だけを数える）
  const inv = warns.filter(([m, f]) => m === 'present.answers.invalid' && /:v[0-2]:/.test(f.taskKey));
  assert.equal(inv.length, 3, '案ごとに 1 回');
  for (const [, f] of inv) {
    assert.deepEqual(Object.keys(f).sort(), ['event', 'qid', 'reason', 'runId', 'taskKey']);
    assert.equal(f.runId, runId);
    assert.equal(f.qid, 'r1-action');
    assert.equal(f.reason, 'unknown-choice');
    assert.equal(typeof f.taskKey, 'string');
  }
  assert.ok(!JSON.stringify(warns).includes(MARK), 'warn に回答の値は出ない');
  for (const i of [0, 1, 2]) {
    assert.ok(!inputs.get(i).answers, `案${i + 1} の StitchInput に回答は無い`);
    // 1.6.0 の文: 回答の節が無く、回答なしで組んだ文と 1 バイトも同じ（1.6.0 の文そのものは present-answers.test.mjs の sha256 が縛る）
    assert.ok(!prompts.get(i).includes('Client hearing directives'), `案${i + 1} に回答の節は無い`);
    assert.equal(prompts.get(i), buildStitchPrompt({ ...inputs.get(i), answers: undefined }));
  }
  assert.ok(prompts.get(0).includes(STC_VARIANT_MOOD_EN.resemble) && prompts.get(1).includes(STC_VARIANT_MOOD_EN.middle), '案1・案2 は 1.6.0 の固定の Mood');
});
