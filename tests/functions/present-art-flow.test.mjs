// 0.61.0 アートディレクションの段の流れ（PLAN_0.61.0_ART_DIRECTION §5.4・T-T-1〜8・AC-5/6/8/9/10/11）。npm run test:functions（emulators:exec）からだけ動く。
// 出口は mock ＋ テストの中で書いた偽の artDirection（mock.ts の art は使わない＝Unit P を待たない）。
// 知識の選び方は PresentTaskDeps.art.select で差し替える（U0 の selectDesignKnowledge は stub で throw する＝Unit K を待たない）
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
const { handlePresentTask, mockPricing, expireStale, presentArtSiteOf, PRESENT_ART_DIRECTION } = freq('./lib/present/task.js');
const { createMockClaude, createMockSiteFetcher, createMockStitch } = freq('./lib/present/mock.js');
const { createFirestoreLedger } = freq('./lib/present/cost.js');
const { presentMonthKey, presentCallKey, presentBriefTaskKey, isPresentArtDirection, PRESENT_ART_LIMITS, PRESENT_LEASE_MS } = freq('./lib/ai/shared/presentContract.js');
const { parsePresentConfig } = freq('./lib/present/flags.js');

if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();

const ANSWERS = {
  'r1-action': { choices: ['reserve'] }, 'r2-pain': { choices: ['mobile'] }, 'r3-audience': { choices: ['local'] }, 'r5-timing': { choices: ['asap'] },
  'd1-impression': { choices: ['trust'] }, 'd2-color': { choices: ['change'], text: '#1E88E5' }, 'd3-imagery': { choices: ['photo'] },
  'd4-density': { choices: ['glance'] }, 'd5-device': { choices: ['both'] },
};

// ログ・保存に本文が漏れていないかを探す目印（ディレクションの本文・知識の本文）
const MARK = 'ZQXART';
const KMARK = 'ZQXKNOW';
const variant = (i, o = {}) => ({
  concept: `${MARK} concept ${i}`, hero: ['keep-current', 'split', 'editorial-type'][i], typeScale: ['1.2', '1.333', '1.5'][i],
  typography: `${MARK} type ${i}`, colorUse: `${MARK} color ${i}`, imagery: `${MARK} imagery ${i}`, sectionRhythm: `${MARK} rhythm ${i}`,
  avoid: [`${MARK} avoid ${i}`], refs: ['general-principles#type-scale'], ...o,
});
const VARIANTS = () => [variant(0), variant(1, { typography: '' }), variant(2)];
const SELECTION = () => ({ text: `${KMARK} knowledge body`, ids: ['general-principles@0.2.0', 'role-bold@0.2.0'], hash: 'kp-0123456789ab', droppedSections: 1, industries: ['recruiting-page'] });
const ART_WORST = { inputTokens: 20_500, outputTokens: 2_500, model: 'claude-sonnet-5-5' };

/**
 * 偽の art 付き Claude（createMockClaude ＋ artDirection / artWorstCase）。
 * art: 'ok' | 'timeout' | 'parse' | 'throw' | 'too-large' | 'short' | (input) => result
 */
function artClaude(o = {}) {
  const base = createMockClaude({ delayMs: 0 });
  const calls = [];
  const ok = (value) => ({ ok: true, value, usage: { inputTokens: 1234, outputTokens: 567 }, costMicroUsd: 0, durationMs: 1 });
  const adapter = {
    ...base,
    async artDirection(input) {
      calls.push(input);
      const mode = o.art ?? 'ok';
      if (typeof mode === 'function') return mode(input);
      if (mode === 'timeout') return { ok: false, code: 'ai-timeout', sent: true, httpStatus: null, durationMs: 60_000 };
      if (mode === 'parse') return { ok: false, code: 'art-failed', sent: true, httpStatus: null, durationMs: 1 };
      if (mode === 'too-large') return { ok: false, code: 'art-too-large', sent: false, httpStatus: null, durationMs: 0 };
      if (mode === 'throw') throw new Error(`${MARK} boom`);
      if (mode === 'short') return ok(VARIANTS().slice(0, 2));
      return ok(VARIANTS());
    },
    ...(o.noWorst ? {} : { artWorstCase: o.artWorstCase ?? (() => ({ ...ART_WORST })) }),
  };
  if (o.noArt) delete adapter.artDirection;
  if (o.noWorst) delete adapter.artWorstCase; // mock 自体も artWorstCase を持つ
  return { adapter, calls };
}

let monthSeq = 0;
async function world({ claude, art, pricing = {}, fail = {} } = {}) {
  const i = monthSeq++;
  let clock = Date.UTC(2070 + Math.floor(i / 12), i % 12, 10, 3);
  await db.doc(`presentUsage/${presentMonthKey(clock)}`).delete();
  const uid = `adm${randomUUID().slice(0, 8)}`;
  await db.doc(`accounts/${uid}`).set({ status: 'active', email: `${uid}@x.example`, role: 'admin' });
  const queue = [];
  const logs = [];
  const stitchInputs = [];
  const log = { info: (m, f) => logs.push(['info', m, f]), warn: (m, f) => logs.push(['warn', m, f]), error: (m, f) => logs.push(['error', m, f]) };
  const ledger = createFirestoreLedger(db, { logger: log });
  const tasks = { enqueue: async (p) => { queue.push(p); return 'enqueued'; } };
  const cfg = () => parsePresentConfig('mock', '48', () => ({ ok: false, invalid: ['X'] }));
  const deps = { db, now: () => clock, config: cfg, site: () => createMockSiteFetcher({ delayMs: 0 }), tasks, ledger, log };
  const stitchOpts = { delayMs: 0, fail: { ...fail } };
  const stitch = createMockStitch(stitchOpts);
  let seq = 0;
  const tdeps = {
    db, now: () => clock, newToken: () => `tok${++seq}`, ledger, tasks, log,
    art: { enabled: true, select: () => SELECTION(), ...art }, // 既定のフラグは false（2026-12-06 評価で不合格）。段の挙動のテストは明示で on
    runtime: async () => ({
      mode: 'mock', claude: claude ?? artClaude().adapter, pricing: mockPricing(pricing),
      stitch: { ...stitch, generate: (input, hooks) => { stitchInputs.push(input); return stitch.generate(input, hooks); } },
    }),
  };
  const auth = { uid, token: { email: `${uid}@x.example`, email_verified: true } };
  const drain = async () => { while (queue.length) await handlePresentTask(queue.shift(), tdeps); };
  const w = {
    uid, queue, logs, stitchInputs, stitchOpts, deps, tdeps, drain, ledger, now: () => clock, advance: (ms) => { clock += ms; },
    start: () => handleStartPresentRun({ auth, data: { requestId: 'req-00000001', url: 'https://example.jp/' } }, deps),
    submit: (runId) => handleSubmitPresentHearing({ auth, data: { runId, answers: ANSWERS } }, deps),
    retry: (runId, target) => handleRetryPresentStage({ auth, data: { runId, target } }, deps),
  };
  /** start → hearing → brief（＋art）→ 3 案まで（2026-12-08: analyze は廃止） */
  w.full = async () => {
    const s = await w.start();
    await w.drain();
    await w.submit(s.runId);
    await w.drain();
    return s.runId;
  };
  return w;
}
const run = async (id) => (await db.doc(`presentRuns/${id}`).get()).data();
const variants = async (id) => (await db.collection(`presentRuns/${id}/presentVariants`).get()).docs.filter((d) => /^[0-2]$/.test(d.id)).map((d) => d.data()).sort((a, b) => a.index - b.index);
const artResv = async (id, gen = 1) => (await db.doc(`presentRuns/${id}/presentReservations/${presentCallKey(presentBriefTaskKey(id, gen), 'claude-art')}`).get());
const artOf = (w, i) => w.stitchInputs.filter((x) => x.index === i).at(-1)?.art;
const artLogs = (w) => w.logs.filter(([, m]) => m === 'present.ai.art');
/** ログ全体に本文（ディレクション・知識・brief の要約）が無い（T-T-7 / 7b） */
async function assertNoBodyInLogs(w, runId) {
  const all = JSON.stringify(w.logs);
  assert.ok(!all.includes(MARK), 'ログにディレクションの本文を出さない');
  assert.ok(!all.includes(KMARK), 'ログに知識の本文を出さない');
  const brief = (await run(runId))?.brief;
  if (brief?.summary) assert.ok(!all.includes(brief.summary), 'ログに brief の本文を出さない');
}

test('フラグの既定は false（2026-12-06 評価で不合格。§11.3 の事前の判定。戻すのは task.ts の 1 行）', () => {
  assert.equal(PRESENT_ART_DIRECTION, false);
});

test('T-T 成功: 1 回だけ呼ぶ・保存（≤ 6 KB・版・パック）・案ごとに StitchInput.art・予約は精算・lease は縮めない（max(今, now+90 s)＝brief の 180 s のまま）・ログに本文なし（T-T-7・T-T-8 前半）', async () => {
  const leaseAtCall = [];
  const c = artClaude({
    art: async (input) => {
      const r = (await db.collection('presentRuns').where('by', '==', w.uid).get()).docs[0].data();
      leaseAtCall.push([r.leaseUntil, w.now()]);
      return { ok: true, value: VARIANTS(), usage: { inputTokens: 1234, outputTokens: 567 }, costMicroUsd: 0, durationMs: 1 };
    },
  });
  const w = await world({ claude: c.adapter, pricing: { claudeJpy: 10 } });
  const runId = await w.full();
  assert.equal(c.calls.length, 1, 'brief 1 回につき 1 回');
  const input = c.calls[0];
  assert.equal(input.maxInputChars, ART_WORST.inputTokens, '送る字数の上限 = 予約の入力の最悪値（S7）');
  assert.equal(input.knowledge, SELECTION().text);
  assert.ok(['dynamic', 'storybook', 'natural', 'luxe'].includes(input.persona));
  assert.deepEqual(Object.keys(input.site).sort(), ['fontKind', 'hasSiteColors', 'headings', 'images']);
  assert.ok(!JSON.stringify(input.site).includes('#'), 'site に色の hex を入れない（AC-7）');
  assert.ok(!JSON.stringify(input.site).includes('http'), 'site に URL を入れない（AC-7）');
  // 時計が止まっている（brief は 0 秒）ので brief の lease（now + 180 s）のまま＝縮めない（M4・統合 glue）
  assert.equal(leaseAtCall.length, 1);
  assert.equal(leaseAtCall[0][0], leaseAtCall[0][1] + PRESENT_LEASE_MS.brief, 'art の前の更新は lease を縮めない（max(今, now + 90 s)）');

  const r = await run(runId);
  assert.equal(r.state, 'ready');
  assert.ok(isPresentArtDirection(r.artDirection));
  assert.deepEqual(r.artDirection.variants, VARIANTS());
  assert.equal(r.artDirection.promptVersion, 'PRM-PRES-ART-001@1.3.0');
  assert.deepEqual(r.artDirection.pack, { ids: SELECTION().ids, hash: SELECTION().hash, droppedSections: 1, industries: ['recruiting-page'] });
  assert.equal(r.artDirection.persona, input.persona);
  assert.equal(r.artDirection.blanked, 1, '空の項目（案2 の typography）を数える');
  assert.ok(Buffer.byteLength(JSON.stringify(r.artDirection)) <= PRESENT_ART_LIMITS.savedBytes);
  for (const i of [0, 1, 2]) assert.deepEqual(artOf(w, i), VARIANTS()[i], `案${i + 1} に自分の案のディレクション`);
  assert.equal((await artResv(runId)).data().state, 'settled');

  const [ok] = artLogs(w);
  assert.equal(artLogs(w).length, 1);
  assert.equal(ok[0], 'info');
  assert.deepEqual(
    Object.keys(ok[2]).sort(),
    ['blanked', 'blankedFields', 'bytes', 'call', 'code', 'droppedSections', 'durationMs', 'event', 'industries', 'inputTokens', 'ok', 'outputTokens', 'packHash', 'packIds', 'promptVersion', 'runId', 'taskKey'].sort(),
    'AC-10 の項目だけ',
  );
  assert.deepEqual(ok[2].blankedFields, ['1.typography']);
  assert.equal(ok[2].inputTokens, 1234);
  assert.ok(w.logs.filter(([, m]) => m === 'present.ai.stitch').every(([, , f]) => f.art === true), 'variant のログに art: true');
  await assertNoBodyInLogs(w, runId);
});

test('T-T-1: どこで失敗しても run は失敗にしない・artDirection null・3 案 ready・StitchInput.art null・予約は規則どおり・ログに本文なし（T-T-7b）', async () => {
  const cases = [
    // [名前, world の設定, 予約の期待（'charged' | 'none'）, ログの code]
    ['timeout', { art: 'timeout' }, 'charged', 'ai-timeout'],
    ['parse / 検査の失敗', { art: 'parse' }, 'charged', 'art-failed'],
    ['adapter が throw', { art: 'throw' }, 'charged', 'art-failed'],
    ['件数 2（型ガードで落ちる）', { art: 'short' }, 'settled', 'art-invalid'],
    ['select が throw', { select: () => { throw new Error(`${KMARK} select boom`); } }, 'none', 'art-error'],
    ['select の text が予算超え', { select: () => ({ ...SELECTION(), text: 'x'.repeat(PRESENT_ART_LIMITS.knowledgeChars + 1) }) }, 'none', 'knowledge-invalid'],
    ['artWorstCase が throw（大きさの計算）', { artWorstCase: () => { throw new Error('size boom'); } }, 'none', 'art-error'],
    ['保存の大きさ超え（> 6 KB）', { select: () => ({ ...SELECTION(), ids: Array.from({ length: 64 }, (_, k) => `${'i'.repeat(77)}@${String(k).padStart(2, '0')}`) }) }, 'settled', 'art-too-big'],
  ];
  for (const [label, o, resv, code] of cases) {
    const c = artClaude({ art: o.art, artWorstCase: o.artWorstCase });
    const w = await world({ claude: c.adapter, pricing: { claudeJpy: 10 }, art: o.select ? { select: o.select } : {} });
    const runId = await w.full();
    const r = await run(runId);
    assert.equal(r.state, 'ready', label);
    assert.equal(r.artDirection, null, label);
    assert.deepEqual((await variants(runId)).map((v) => v.status), ['ready', 'ready', 'ready'], label);
    for (const i of [0, 1, 2]) assert.equal(artOf(w, i), null, `${label}: 案${i + 1} は 1.3.0 の指示文（art null）`);
    const doc = await artResv(runId);
    if (resv === 'none') assert.equal(doc.exists, false, `${label}: 予約しない`);
    else assert.equal(doc.data().state, resv, `${label}: 予約は ${resv}`);
    const logs = artLogs(w);
    assert.equal(logs.length, 1, label);
    assert.equal(logs[0][0], 'warn', label);
    assert.equal(logs[0][2].code, code, label);
    assert.equal(logs[0][2].ok, false, label);
    await assertNoBodyInLogs(w, runId);
  }
});

test('T-T-2: アダプタに artDirection / artWorstCase が無い → 呼ばない・予約しない・null（lease も更新しない）', async () => {
  for (const [label, o] of [['artDirection なし', { noArt: true }], ['artWorstCase なし', { noWorst: true }]]) {
    const c = artClaude(o);
    const w = await world({ claude: c.adapter, pricing: { claudeJpy: 10 } });
    const runId = await w.full();
    assert.equal(c.calls.length, 0, label);
    const r = await run(runId);
    assert.equal(r.state, 'ready', label);
    assert.equal(r.artDirection, null, label);
    assert.equal((await artResv(runId)).exists, false, label);
    assert.equal(artLogs(w).length, 0, label);
    for (const i of [0, 1, 2]) assert.equal(artOf(w, i), null, label);
  }
});

test('T-T-3: art-too-large（送信前）は予約を戻す・run の上限なら呼ばずに null', async () => {
  const big = artClaude({ art: 'too-large' });
  const w = await world({ claude: big.adapter, pricing: { claudeJpy: 10 } });
  const runId = await w.full();
  assert.equal(big.calls.length, 1);
  assert.equal((await artResv(runId)).exists, false, 'release で予約を消す');
  const r = await run(runId);
  assert.equal(r.artDirection, null);
  assert.equal(r.state, 'ready');
  assert.equal(artLogs(w)[0][2].code, 'art-too-large');

  // brief 1,100、art 1,100 で 2,200 > 2,000 → cap-run（呼ばない）（2026-12-08: analyze 廃止で brief + art の 2 回で上限を超える値に。0.66.0: 上限 2,000）
  const capped = artClaude();
  const w2 = await world({ claude: capped.adapter, pricing: { claudeJpy: 1100 } });
  const runId2 = await w2.full();
  assert.equal(capped.calls.length, 0, '上限なら呼ばない');
  const r2 = await run(runId2);
  assert.equal(r2.artDirection, null);
  assert.equal(r2.stage, 'variants', 'run は失敗にしない');
  assert.equal(artLogs(w2)[0][2].code, 'cap-run');
  assert.equal((await artResv(runId2)).exists, false);
});

test('T-T-5: retry(variants) は保存済みを使い呼び直さない／壊れた artDirection は null 扱い', async () => {
  const c = artClaude();
  const w = await world({ claude: c.adapter, fail: { stitch: [1] } });
  const runId = await w.full();
  assert.deepEqual((await variants(runId)).map((v) => v.status), ['ready', 'failed', 'ready']);
  w.stitchInputs.length = 0;
  w.stitchOpts.fail = {};
  await w.retry(runId, 'variants');
  await w.drain();
  assert.equal(c.calls.length, 1, 'claude-art は呼び直さない');
  assert.deepEqual(artOf(w, 1), VARIANTS()[1]);
  assert.equal((await variants(runId))[1].status, 'ready');

  // 壊れた artDirection（件数 2）→ null
  const w2 = await world({ claude: artClaude().adapter, fail: { stitch: [2] } });
  const runId2 = await w2.full();
  await db.doc(`presentRuns/${runId2}`).update({ 'artDirection.variants': VARIANTS().slice(0, 2) });
  w2.stitchInputs.length = 0;
  w2.stitchOpts.fail = {};
  await w2.retry(runId2, 'variants');
  await w2.drain();
  assert.equal(artOf(w2, 2), null, '形が違えば使わない');
});

test('T-T-6: フラグ false → 呼ばない・予約しない・null／保存済みの artDirection がある run でも variant の art は null（H3）', async () => {
  const c = artClaude();
  const w = await world({ claude: c.adapter, pricing: { claudeJpy: 10 }, art: { enabled: false } });
  const runId = await w.full();
  assert.equal(c.calls.length, 0);
  assert.equal((await artResv(runId)).exists, false);
  const r = await run(runId);
  assert.equal(r.artDirection, null);
  assert.equal(r.state, 'ready');
  for (const i of [0, 1, 2]) assert.equal(artOf(w, i), null);
  assert.equal(artLogs(w).length, 0);

  // 保存済み（フラグ true で作った run）→ フラグ false にして作り直し → art は null
  const c2 = artClaude();
  const w2 = await world({ claude: c2.adapter, fail: { stitch: [0] } });
  const runId2 = await w2.full();
  assert.ok(isPresentArtDirection((await run(runId2)).artDirection));
  w2.tdeps.art = { ...w2.tdeps.art, enabled: false };
  w2.stitchInputs.length = 0;
  w2.stitchOpts.fail = {};
  await w2.retry(runId2, 'variants');
  await w2.drain();
  assert.equal(w2.stitchInputs.length > 0, true);
  assert.equal(artOf(w2, 0), null, 'フラグ false なら保存済みでも送らない');
  assert.equal(c2.calls.length, 1);
});

test('T-T-8: art の途中で lease が切れ sweep が走る → run は failed（lease-expired）・open の claude-art 予約は最悪値で計上', async () => {
  let w;
  let runIdSeen = null;
  const c = artClaude({
    art: async () => {
      const before = (await db.collection('presentRuns').where('by', '==', w.uid).get()).docs[0];
      // lease は max(brief の 180 s, now + 90 s)。その先まで時計を進める
      w.advance(before.data().leaseUntil - w.now() + 1_000);
      const snap = (await db.collection('presentRuns').where('by', '==', w.uid).get()).docs[0];
      runIdSeen = snap.id;
      const keys = await expireStale(db, w.ledger, snap.id, w.now(), w.tdeps.log);
      assert.equal(keys.length, 1, 'brief の段だけが切れる');
      return { ok: true, value: VARIANTS(), usage: { inputTokens: 1, outputTokens: 1 }, costMicroUsd: 0, durationMs: 1 };
    },
  });
  w = await world({ claude: c.adapter, pricing: { claudeJpy: 30 } });
  const runId = await w.full();
  assert.equal(runId, runIdSeen);
  const r = await run(runId);
  assert.equal(r.state, 'failed');
  assert.equal(r.errorCode, 'lease-expired');
  assert.equal(r.brief ?? null, null, '切れた後の書き込みは捨てる');
  assert.equal(r.artDirection, undefined, 'artDirection も書かない');
  assert.equal((await artResv(runId)).data().state, 'charged', 'open の claude-art を最悪値で計上');
  assert.equal(r.reservedJpy, 0);
  assert.equal(r.spentJpy, 30 + 30, 'brief + art（最悪値）');
  assert.equal(w.queue.length, 0, '案を積まない');
});

test('T-T-8b: brief が長く lease の残りが 90 s 未満なら、art の前に now + 90 s へ延ばす（縮めはしない）', async () => {
  const leaseAtCall = [];
  let w;
  const base = artClaude({
    art: async (input) => {
      const r = (await db.collection('presentRuns').where('by', '==', w.uid).get()).docs[0].data();
      leaseAtCall.push([r.leaseUntil, w.now()]);
      return { ok: true, value: VARIANTS(), usage: { inputTokens: 1, outputTokens: 1 }, costMicroUsd: 0, durationMs: 1 };
    },
  });
  const brief0 = base.adapter.brief;
  // brief に 150 s かかった（lease の残り 30 s）
  const adapter = { ...base.adapter, brief: async (...a) => { w.advance(150_000); return brief0(...a); } };
  w = await world({ claude: adapter, pricing: { claudeJpy: 10 } });
  const runId = await w.full();
  assert.equal(leaseAtCall.length, 1);
  assert.equal(leaseAtCall[0][0], leaseAtCall[0][1] + PRESENT_ART_LIMITS.leaseRenewMs, '残り 30 s → now + 90 s に延ばす');
  assert.equal((await run(runId)).state, 'ready');
});

test('presentArtSiteOf: hex・URL・outline の本文を持たない。形の違う値は無い扱い', () => {
  const s = presentArtSiteOf({
    siteStyle: { bg: '#FFFFFF', text: null, primary: null, accent: null, fontKind: 'sans' },
    outline: { title: 't', headings: ['見出し', 3], nav: [], body: 'BODY' },
    beforeImages: 'broken',
  });
  assert.deepEqual(s, { fontKind: 'sans', hasSiteColors: true, headings: ['見出し'], images: null });
  assert.deepEqual(presentArtSiteOf({ siteStyle: { bg: 'red' } }), { fontKind: null, hasSiteColors: false, headings: [], images: null });
});

// ---------- 0.61.0 レビュー（codex P2・F11）: lease の更新は runArtStage の try の中。guard 落ち（drop）と例外（art null で続ける）を分ける ----------

/** run 本体への leaseUntil だけの更新（= art の前の lease 更新）で throw する db（他の書き込みはそのまま） */
function leaseThrowingDb(real, seen) {
  const bind = (t, k) => (typeof t[k] === 'function' ? t[k].bind(t) : t[k]);
  const wrapTx = (tx) => new Proxy(tx, {
    get(t, k) {
      if (k !== 'update') return bind(t, k);
      return (ref, data, ...rest) => {
        if (/^presentRuns\/[^/]+$/.test(ref.path) && data && Object.keys(data).length === 1 && 'leaseUntil' in data) {
          seen.n++;
          throw new Error(`${MARK} lease boom`);
        }
        return t.update(ref, data, ...rest);
      };
    },
  });
  return new Proxy(real, { get: (t, k) => (k === 'runTransaction' ? (fn, o) => t.runTransaction((tx) => fn(wrapTx(tx)), o) : bind(t, k)) });
}

test('T-T-9a: lease の更新が throw → run は止めない・art を呼ばず null・3 案 ready・予約しない・ログは art-error（stage lease）', async () => {
  const c = artClaude();
  const w = await world({ claude: c.adapter, pricing: { claudeJpy: 10 } });
  const seen = { n: 0 };
  w.tdeps.db = leaseThrowingDb(db, seen);
  const runId = await w.full();
  assert.equal(seen.n, 1, 'lease の更新を 1 回だけ試す');
  assert.equal(c.calls.length, 0, 'art は呼ばない');
  const r = await run(runId);
  assert.equal(r.state, 'ready');
  assert.equal(r.artDirection, null);
  assert.ok(r.brief, 'brief は書く');
  assert.deepEqual((await variants(runId)).map((v) => v.status), ['ready', 'ready', 'ready']);
  for (const i of [0, 1, 2]) assert.equal(artOf(w, i), null);
  assert.equal((await artResv(runId)).exists, false, '予約しない');
  const logs = artLogs(w);
  assert.equal(logs.length, 1);
  assert.equal(logs[0][0], 'warn');
  assert.equal(logs[0][2].code, 'art-error');
  assert.equal(logs[0][2].stage, 'lease');
  assert.equal(w.logs.filter(([, m]) => m === 'present.task.dropped').length, 0, '例外は drop ではない');
  await assertNoBodyInLogs(w, runId);
});

test('T-T-9b: lease の更新で guard が通らない（別の実行に取られた）→ drop: art も brief も書かない・present.task.dropped', async () => {
  let w;
  const base = artClaude();
  const brief0 = base.adapter.brief;
  const adapter = {
    ...base.adapter,
    brief: async (...a) => {
      const out = await brief0(...a);
      const doc = (await db.collection('presentRuns').where('by', '==', w.uid).get()).docs[0];
      await doc.ref.update({ execToken: 'someone-else' });
      return out;
    },
  };
  w = await world({ claude: adapter, pricing: { claudeJpy: 10 } });
  const runId = await w.full();
  assert.equal(base.calls.length, 0, 'art は呼ばない');
  const r = await run(runId);
  assert.equal(r.state, 'generating');
  assert.equal(r.brief ?? null, null, 'brief を書かない');
  assert.equal(r.artDirection, undefined);
  assert.equal(artLogs(w).length, 0, 'art のログは出さない（drop）');
  assert.equal(w.logs.filter(([l, m, f]) => l === 'warn' && m === 'present.task.dropped' && f.status === 'write-dropped').length, 1);
  assert.equal((await artResv(runId)).exists, false);
});

test('T-T-9c (F11): brief の間に lease が切れていた → art を飛ばす（呼ばない・予約しない）・brief は書く・ログは lease-expired', async () => {
  let w;
  const base = artClaude();
  const brief0 = base.adapter.brief;
  const adapter = { ...base.adapter, brief: async (...a) => { w.advance(PRESENT_LEASE_MS.brief + 1_000); return brief0(...a); } };
  w = await world({ claude: adapter, pricing: { claudeJpy: 10 } });
  const runId = await w.full();
  assert.equal(base.calls.length, 0, 'art は呼ばない');
  const r = await run(runId);
  assert.equal(r.artDirection, null);
  assert.ok(r.brief);
  assert.equal(r.state, 'ready');
  assert.equal((await artResv(runId)).exists, false);
  const logs = artLogs(w);
  assert.equal(logs.length, 1);
  assert.equal(logs[0][2].code, 'lease-expired');
  assert.equal(logs[0][2].stage, 'lease');
});
