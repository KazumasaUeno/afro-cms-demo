// 0.63.0 ライブ提案の新設サイト（docs/design/PLAN_0.63.0_NEW_SITE.md §4.2・§7）。エミュレータ（Firestore）で start / submit / retry / 3 案。
// 参考サイトの取得は Stub（通信しない）。AI は mock（外部へ送らない・費用 0）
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
const { handlePresentTask, mockPricing } = freq('./lib/present/task.js');
const { createMockClaude, createMockStitch, createMockSiteFetcher } = freq('./lib/present/mock.js');
const { createFirestoreLedger } = freq('./lib/present/cost.js');
const { presentMonthKey } = freq('./lib/ai/shared/presentContract.js');
const { parsePresentConfig } = freq('./lib/present/flags.js');

if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();

const CANARY = 'CANARY-NEWSITE-INFO-91c2';
const INFO = `保育士の求人です。月給 23 万円。問い合わせは 03-1234-5678 まで。${CANARY}`;
const STYLE_A = { bg: '#FFFFFF', text: '#222222', primary: null, accent: null, fontKind: 'serif' };
const STYLE_B = { bg: '#FAFAF7', text: '#111111', primary: '#2A7F62', accent: null, fontKind: 'sans' };
const NEW_ANSWERS = {
  'r1-action': { choices: ['apply'] }, 'r2-pain': { choices: ['awareness'] }, 'r3-audience': { choices: ['job-seeker'] }, 'r5-timing': { choices: ['asap'] },
  'd1-impression': { choices: ['warm'] }, 'd2-color': { choices: ['keep'] }, 'd3-imagery': { choices: ['photo'] }, 'd4-density': { choices: ['rich'] }, 'd5-device': { choices: ['both'] },
};
const RENEWAL_ANSWERS = { ...NEW_ANSWERS, 'r2-pain': { choices: ['dated'] } };

/** 参考サイトの Stub（ホストごとに結果を決める。呼ばれた URL と opts を記録） */
function refSite(byHost, calls) {
  return {
    async snapshot(url, opts) {
      calls.push({ url, opts });
      const r = byHost[new URL(url).hostname];
      if (!r) return { ok: false, code: 'url-unreachable', elapsedMs: 1 };
      return { ok: true, snapshot: { finalHost: new URL(url).hostname, outline: { title: CANARY, headings: [CANARY], nav: [], body: CANARY }, beforeHtml: `<p>${CANARY}</p>`, beforeImages: null, bytes: 1, cssFiles: 0, siteStyle: r.siteStyle, siteStyleStatus: 'ok', elapsedMs: 1 } };
    },
  };
}

let monthSeq = 0;
async function world(byHost = {}) {
  const i = monthSeq++;
  const clock = Date.UTC(2060 + Math.floor(i / 12), i % 12, 10, 3);
  await db.doc(`presentUsage/${presentMonthKey(clock)}`).delete();
  const uid = `adm${randomUUID().slice(0, 8)}`;
  await db.doc(`accounts/${uid}`).set({ status: 'active', email: `${uid}@x.example`, role: 'admin' });
  const queue = [];
  const logs = [];
  const calls = [];
  const stitchInputs = [];
  const log = { info: (m, f) => logs.push(['info', m, f]), warn: (m, f) => logs.push(['warn', m, f]), error: (m, f) => logs.push(['error', m, f]) };
  const ledger = createFirestoreLedger(db, { logger: log });
  const tasks = { enqueue: async (p) => { queue.push(p); return 'enqueued'; } };
  const cfg = () => parsePresentConfig('mock', '48', () => ({ ok: false, invalid: ['X'] }));
  const deps = { db, now: () => clock, config: cfg, site: () => (Object.keys(byHost).length || byHost.__all ? refSite(byHost, calls) : createMockSiteFetcher({ delayMs: 0 })), tasks, ledger, log };
  let seq = 0;
  const stitch = createMockStitch({ delayMs: 0 });
  const tdeps = { db, now: () => clock, newToken: () => `tok${++seq}`, ledger, tasks, log,
    runtime: async () => ({ mode: 'mock', claude: createMockClaude({ delayMs: 0 }), stitch: { ...stitch, generate: (input, hooks) => { if (input.deviceType !== 'MOBILE') stitchInputs.push(input); return stitch.generate(input, hooks); } }, pricing: mockPricing() }) };
  const auth = { uid, token: { email: `${uid}@x.example`, email_verified: true } };
  return {
    uid, queue, logs, calls, stitchInputs,
    drain: async () => { while (queue.length) await handlePresentTask(queue.shift(), tdeps); },
    start: (data) => handleStartPresentRun({ auth, data: { requestId: `req-${randomUUID().slice(0, 8)}`, url: null, ...data } }, deps),
    submit: (runId, answers) => handleSubmitPresentHearing({ auth, data: { runId, answers } }, deps),
    retry: (runId, target) => handleRetryPresentStage({ auth, data: { runId, target } }, deps),
  };
}
const code = (c) => (e) => { assert.equal(e.details?.code, c, `got ${e.details?.code}`); return true; };
const run = async (id) => (await db.doc(`presentRuns/${id}`).get()).data();
const newSite = (o = {}) => ({ siteType: 'recruit', references: ['https://a.example/jobs?x=1#f', 'https://b.example/top', 'https://c.example/'], info: INFO, ...o });

test('0.63.0 start(newSite): 2/3 件読めれば進む・siteStyle は最初に primary を持つ参考・images:false・analyze を積まない・info は redact 後・参考の文字は保存しない・ログは件数だけ', async () => {
  const w = await world({ 'a.example': { siteStyle: STYLE_A }, 'c.example': { siteStyle: STYLE_B } });
  const s = await w.start({ newSite: newSite() });
  assert.equal(s.created, true);
  assert.equal(s.state, 'hearing');
  assert.equal(w.calls.length, 3);
  for (const c of w.calls) assert.deepEqual(c.opts, { images: false });
  const r = await run(s.runId);
  assert.equal(r.kind, 'new');
  assert.equal(r.targetHost, null);
  assert.equal(r.outline, null);
  assert.deepEqual(r.insights, []);
  assert.equal(r.insightsStatus, 'ok');
  assert.equal(r.beforeImages, null);
  assert.deepEqual(r.siteStyle, STYLE_B);
  assert.equal(r.newSite.siteType, 'recruit');
  assert.equal(r.newSite.styleFound, true);
  assert.deepEqual(r.newSite.references, [
    { host: 'a.example', url: 'https://a.example/jobs', ok: true },
    { host: 'b.example', url: 'https://b.example/top', ok: false },
    { host: 'c.example', url: 'https://c.example/', ok: true },
  ]);
  assert.ok(r.newSite.info.includes('[電話]') && !r.newSite.info.includes('03-1234-5678'), 'info は redactText 後');
  assert.equal(w.queue.length, 0, 'analyze を積まない');
  assert.equal((await db.collection(`presentRuns/${s.runId}/presentParts`).get()).size, 0, 'Before を保存しない');
  const doc = JSON.stringify(r);
  assert.equal(doc.split(CANARY).length - 1, 1, '参考サイトの文字（CANARY の見出し・本文）は保存しない。info の 1 回だけ');
  const refsLog = w.logs.find(([, m]) => m === 'present.refs');
  assert.deepEqual(refsLog[2], { event: 'present.refs', runId: s.runId, refs: 3, ok: 2, styleFound: true });
  const logText = JSON.stringify(w.logs);
  for (const x of ['a.example', 'b.example', CANARY, '月給']) assert.ok(!logText.includes(x), `ログに ${x} を出さない`);
});

test('0.63.0 start(newSite): 全部読めなければ refs-unreachable（run を作らない）・色が取れなければ styleFound=false', async () => {
  const w = await world({ __all: true });
  await assert.rejects(w.start({ requestId: 'req-allfail1', newSite: newSite() }), code('refs-unreachable'));
  const w2 = await world({ 'a.example': { siteStyle: STYLE_A } });
  const s = await w2.start({ newSite: newSite({ references: ['https://a.example/', 'https://b.example/', 'https://c.example/'] }) });
  const r = await run(s.runId);
  assert.equal(r.siteStyle, null);
  assert.equal(r.newSite.styleFound, false);
  assert.deepEqual(r.newSite.references, [
    { host: 'a.example', url: 'https://a.example/', ok: true },
    { host: 'b.example', url: 'https://b.example/', ok: false },
    { host: 'c.example', url: 'https://c.example/', ok: false },
  ]);
});

test('0.63.0 start: newSite の中身が違えば bad-request（取得しない）・url と newSite の同時・知らないキー', async () => {
  const w = await world({ 'a.example': { siteStyle: STYLE_B } });
  await assert.rejects(w.start({ newSite: newSite({ info: '短い' }) }), code('bad-request'));
  // 参考は 3 件ちょうど（2026-12-08 ユーザー指示）
  await assert.rejects(w.start({ newSite: newSite({ references: ['https://a.example/'] }) }), code('bad-request'));
  await assert.rejects(w.start({ newSite: newSite({ references: ['javascript:alert(1)', 'https://b.example/', 'https://c.example/'] }) }), code('bad-request'));
  // 認証情報・ポート指定は取得の前に拒否（SEC L-3）
  await assert.rejects(w.start({ newSite: newSite({ references: ['https://user:pw@b.example/top', 'https://a.example/', 'https://c.example/'] }) }), code('bad-request'));
  await assert.rejects(w.start({ newSite: newSite({ references: ['https://b.example:8443/', 'https://a.example/', 'https://c.example/'] }) }), code('bad-request'));
  await assert.rejects(w.start({ url: 'https://a.example/', newSite: newSite() }), code('bad-request'));
  await assert.rejects(w.start({ url: 'https://a.example/', extra: 1 }), code('bad-request'));
  assert.equal(w.calls.length, 0);
});

test('0.63.0 submit は run の kind の設問で検査・retry analyze は積まずに ok（2026-12-08 analyze 廃止に合わせる）・3 案は newSite（種類だけ）を Stitch へ・info の原文は送らない', async () => {
  const w = await world({ 'a.example': { siteStyle: STYLE_B } });
  const s = await w.start({ newSite: newSite() });
  await assert.rejects(w.submit(s.runId, RENEWAL_ANSWERS), code('bad-answers'));
  const ra = await w.retry(s.runId, 'analyze');
  assert.deepEqual(ra.variants, [], 'analyze は廃止: 何も積まない');
  assert.equal(w.queue.length, 0, 'analyze を積まない');
  assert.equal((await run(s.runId)).insightsStatus, 'ok');
  const sub = await w.submit(s.runId, NEW_ANSWERS);
  assert.equal(sub.gen, 1);
  await w.drain();
  const r = await run(s.runId);
  assert.equal(r.state, 'ready');
  assert.equal(w.stitchInputs.length, 3);
  for (const input of w.stitchInputs) {
    assert.deepEqual(input.newSite, { siteType: 'recruit' });
    assert.equal(input.outlineText, '');
    assert.deepEqual(input.currentSections, []);
    assert.ok(!JSON.stringify(input).includes(CANARY), 'Stitch の入力に追加情報の原文は無い');
  }
  // リニューアルの run は新設の回答を拒否・今まで通りの文書（kind・newSite を持たない）
  const w2 = await world();
  const s2 = await w2.start({ url: 'https://example.jp/' });
  await assert.rejects(w2.submit(s2.runId, NEW_ANSWERS), code('bad-answers'));
  const r2 = await run(s2.runId);
  assert.equal('kind' in r2, false);
  assert.equal('newSite' in r2, false);
  await w2.submit(s2.runId, RENEWAL_ANSWERS);
  await w2.drain();
  for (const input of w2.stitchInputs) assert.equal('newSite' in input, false);
});
