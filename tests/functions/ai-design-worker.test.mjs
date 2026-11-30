// generateDesignCopyTask の本体 handleDesignTask（functions/src/ai/designTask.ts）と generateDesignCopy・配線（makeDesignAiFunctions）。
// npm run test:functions（emulators:exec）からだけ動く。Admin SDK（Firestore エミュレータ）で直接呼ぶ。
// Anthropic は MOCK（createDesignCopyGenerator の makeClient に Stub を差す＝本物の generateDesignCopy・形の検査・後処理を通す）。
// 対応: DS-2（依頼者の失効）・DS-12（fencing・lease・前提の再検査）・DS-15（送るデータ）・DS-19（Secret は worker だけ）・DS-22（ログ）・AC-27（失敗で既存を消さない）
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { db, freq, fullAnswers, get, makeLog, reset, seed, T, Timestamp, auth } from './design-fixture.mjs';

const lib = (p) => freq(`./lib/ai/${p}.js`);
const { handleRequestDesignCopy } = lib('designRequest');
const { handleDesignTask } = lib('designTask');
const { createDesignCopyGenerator, designConfigKey, DESIGN_AI_CONFIG } = lib('generateDesignCopy');
const { configHash } = lib('shared/answersHash');
const { costMicroUsd } = lib('pricing');
const { AI_LEASE } = lib('limits');
const { PROMPT_VERSION } = lib('prompts/PRM-DSGN-001');
const { makeDesignAiFunctions, AI_WORKER_SERVICE_ACCOUNT } = lib('index');

const DAY = '2026-11-29';
const RID = '3a1f7c2e-5b4d-4e6f-8a9b-0c1d2e3f4a5b';
const RID2 = '4b2e8d3f-6c5e-4f70-9bac-1d2e3f4a5b6c';
const AI = 'projects/p1/aiDrafts/design';
const INTERNAL = 'projects/p1/design/internal';
const REQ = 'projects/p1/design/requirements';
const USAGE = 'aiUsage/202611';
const CANARY = 'CANARY-DSGN-WORKER-8b2d';
const CANARY_KEY = 'stub' + '-key-canary-dsgn-0000';
const ON = { mode: 'on', allowlist: [] };
const USAGE_TOKENS = { input_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 500 };
const COST = costMicroUsd(DESIGN_AI_CONFIG.model, { input: 1000, cacheWrite: 0, cacheRead: 0, output: 500 });

let clock;
let enqueued;
let log;

/** 送った <slots> に合わせた正しい出力（数字を含めない・案ごとに見出しを変える） */
const HEAD = { minimal: '静かな朝に', creative: '弾む香りで', premium: '深い時間を' };
function outputFor(params) {
  const slots = JSON.parse(params.messages[0].content.match(/<slots>(.*)<\/slots>/)[1]);
  const variant = (id) => ({
    id,
    top: {
      eyebrow: `${id} roastery`, headline: [HEAD[id]], sub: `${HEAD[id]}一杯を`, cta: 'ご相談', cta2: '見る', display: ['CALM', 'BREW', 'DAY'], strip: '地域の人へ',
      highlights: Array.from({ length: slots.highlights }, () => ({ title: '焙煎', text: '焙煎したての香り' })),
      itemNotes: slots.items.map(() => '紹介'),
    },
    page: slots.page ? { lead: '品ぞろえの紹介', blocks: slots.page.blockTitlesFromPages.map((t) => ({ title: t ?? '見出し', text: '本文の話' })) } : null,
  });
  return { variants: ['minimal', 'creative', 'premium'].map(variant) };
}
const msg = (params, over = {}) => ({
  id: 'msg_1', type: 'message', role: 'assistant', model: DESIGN_AI_CONFIG.model, stop_reason: 'end_turn', stop_sequence: null,
  content: [{ type: 'text', text: JSON.stringify(outputFor(params)) }], usage: USAGE_TOKENS, ...over,
});

/** MOCK provider: 本物の createDesignCopyGenerator にクライアントだけ Stub を差す */
function wdeps({ message, during, ...o } = {}) {
  const seen = { keys: [], params: [] };
  const deps = {
    db, now: () => clock, flags: () => ON, apiKey: () => CANARY_KEY, log: log.logger,
    createGenerator: (key) => createDesignCopyGenerator(key, {
      now: () => clock,
      makeClient: ({ apiKey }) => {
        seen.keys.push(apiKey);
        return {
          create: async (params) => {
            seen.params.push(params);
            if (during) await during();
            return { message: message ? message(params) : msg(params), requestId: 'req_dsgn_1' };
          },
        };
      },
    }),
    ...o,
  };
  return { deps, seen };
}

/** 依頼（本物の callable の本体）で job を作る */
async function request(data = {}, uid = 'devA') {
  const out = await handleRequestDesignCopy(
    { auth: auth(uid), data: { projectId: 'p1', requestId: RID, ...data } },
    { db, now: () => clock, flags: () => ON, configHash: () => configHash(designConfigKey()), enqueue: async (t) => { enqueued.push(t); }, log: log.logger },
  );
  assert.equal(out.state, 'queued');
  clock += 1_000;
  return enqueued.at(-1);
}

const refunded = async () => {
  const ai = await get(AI);
  assert.equal(ai.quota.dayCount, 0, '案件の枠を戻す');
  const u = await get(USAGE);
  assert.equal(u.count, 0, '全体の回数を戻す');
  assert.equal(u.byUid[`design:${DAY}:devA`], 0, '利用者の枠を戻す');
  return u;
};
const notRefunded = async () => {
  assert.equal((await get(AI)).quota.dayCount, 1);
  const u = await get(USAGE);
  assert.equal(u.count, 1);
  return u;
};

beforeEach(async () => {
  clock = T; enqueued = []; log = makeLog();
  await reset();
  await seed();
  await db.doc(REQ).set({ schemaVersion: 1, answers: { ...fullAnswers(), 'q-design-ref': CANARY }, editSeq: 3 });
});

// ---------- 成功 ----------
test('成功: MOCK 1 回・internal.aiCopy と basis を書く・generated.applied true・job idle・費用を足す・上限は戻さない・送るデータに q-design-ref が無い', async () => {
  const task = await request();
  const { deps, seen } = wdeps();
  assert.equal(await handleDesignTask(task, deps), 'ready');
  assert.deepEqual(seen.keys, [CANARY_KEY]);
  assert.equal(seen.params.length, 1);
  const p = seen.params[0];
  assert.equal(p.tools, undefined);
  assert.equal(p.fallbacks, undefined);
  const sent = JSON.stringify(p.messages);
  for (const s of [CANARY, 'https://example.jp', 'test.example', '株式会社テスト', '/shop', 'a-shop', '名前devA']) assert.ok(!sent.includes(s), `送らない: ${s}`);
  const i = await get(INTERNAL);
  assert.equal(i.aiRequestId, RID);
  assert.equal(i.promptVersion, PROMPT_VERSION);
  assert.equal(i.model, DESIGN_AI_CONFIG.model);
  assert.equal(i.updatedBy, 'devA');
  assert.deepEqual(Object.keys(i.aiCopy).sort(), ['creative', 'minimal', 'premium']);
  assert.equal(i.aiCopy.minimal.top.eyebrow, 'MINIMAL ROASTERY');
  assert.deepEqual(i.basis, { sitemapRevision: 1, sitemapContentHash: (await get('projects/p1')).sitemap.contentHash, reqRevision: 2, answersSeq: 3 });
  const ai = await get(AI);
  assert.equal(ai.state, 'ready');
  assert.equal(ai.generated.applied, true);
  assert.deepEqual(ai.generated.origin, { kind: 'ai', promptVersion: PROMPT_VERSION, model: DESIGN_AI_CONFIG.model });
  assert.equal(ai.job.state, 'idle');
  assert.equal(ai.lastError, undefined);
  assert.equal(typeof ai.inputHash, 'string');
  assert.equal(ai.configHash, await configHash(designConfigKey()));
  const u = await notRefunded();
  assert.equal(u.costMicroUsd, COST);
  assert.equal((await get('projects/p1')).design, undefined, 'worker は案件の要約を書かない');
});

test('同じ入力で作り直しの指定なし → reused（上限に数えない）・regenerate → queued', async () => {
  await handleDesignTask(await request(), wdeps().deps);
  const out = await handleRequestDesignCopy(
    { auth: auth('devA'), data: { projectId: 'p1', requestId: RID2 } },
    { db, now: () => clock, flags: () => ON, configHash: () => configHash(designConfigKey()), enqueue: async (t) => { enqueued.push(t); }, log: log.logger },
  );
  assert.deepEqual(out, { state: 'reused', requestId: RID2 });
  assert.equal((await get(USAGE)).count, 1);
  await assert.rejects(request({ requestId: RID2, regenerate: true }), (e) => e.details?.reason === 'copy-exists', '作業中の文言があるので入れ替えの確認が要る');
  const t2 = await request({ requestId: RID2, regenerate: true, replaceCopy: true, confirmReplace: true });
  assert.equal(await handleDesignTask(t2, wdeps().deps), 'ready');
  assert.equal((await get(INTERNAL)).aiRequestId, RID2);
});

test('reused は反映済みで internal の basis が今と同じときだけ（CX-B2）: 回答の中身が同じでも editSeq が進んだ・kept だった → reused にしない', async () => {
  // (a) 反映済み → 同じ中身で保存し直して editSeq だけ進む → 作業中の文言があるので copy-exists（reused で古い basis を返さない）
  await handleDesignTask(await request(), wdeps().deps);
  await db.doc(REQ).update({ editSeq: 4 });
  await assert.rejects(request({ requestId: RID2 }), (e) => e.details?.reason === 'copy-exists');
  assert.equal((await get(USAGE)).count, 1, '拒否は数えない');

  // (b) kept（生成中に editSeq が進んだ。internal は無い）→ 同じ中身でも queued（反映されていないので使い回さない）
  await reset(); await seed();
  await db.doc(REQ).set({ schemaVersion: 1, answers: fullAnswers(), editSeq: 3 });
  clock = T;
  const w = wdeps({ during: () => db.doc(REQ).update({ editSeq: 4 }) });
  assert.equal(await handleDesignTask(await request(), w.deps), 'kept');
  assert.equal(await get(INTERNAL), undefined);
  const t2 = await request({ requestId: RID2 });
  assert.equal(t2.requestId, RID2);
  assert.equal(await handleDesignTask(t2, wdeps().deps), 'ready');
  assert.equal((await get(INTERNAL)).basis.answersSeq, 4);
});

// ---------- 依頼者の失効（DS-2・sec H-1） ----------
test('role revoked between request and run → discard+refund（無効・役割の変更・担当から外れた。AI を呼ばない）', async () => {
  const revokes = [
    ['disabled', () => db.doc('accounts/devA').update({ status: 'disabled' })],
    ['role changed', () => db.doc('accounts/devA').update({ role: 'client', projectId: 'p1' })],
    ['unassigned', () => db.doc('projects/p1').update({ memberUids: ['off'] })],
    ['account deleted', () => db.doc('accounts/devA').delete()],
  ];
  for (const [name, revoke] of revokes) {
    await reset();
    await seed();
    await db.doc(REQ).set({ schemaVersion: 1, answers: fullAnswers(), editSeq: 3 });
    clock = T;
    const task = await request();
    await revoke();
    const { deps, seen } = wdeps();
    assert.equal(await handleDesignTask(task, deps), 'refunded', name);
    assert.equal(seen.params.length, 0, `${name}: AI を呼ばない`);
    const ai = await get(AI);
    assert.equal(ai.lastError.code, 'ai-actor-revoked', name);
    assert.equal(ai.job.state, 'idle', name);
    assert.equal(ai.generated, undefined, name);
    assert.equal(await get(INTERNAL), undefined, name);
    const u = await refunded();
    assert.equal(u.costMicroUsd ?? 0, 0, `${name}: 費用 0`);
  }
});

test('role revoked during generation → 結果を捨て（dropped）・上限を戻し・費用だけ足す・internal を書かない', async () => {
  const task = await request();
  const { deps } = wdeps({ during: () => db.doc('accounts/devA').update({ status: 'disabled' }) });
  assert.equal(await handleDesignTask(task, deps), 'dropped');
  assert.equal(await get(INTERNAL), undefined);
  const ai = await get(AI);
  assert.equal(ai.generated, undefined);
  assert.equal(ai.lastError.code, 'ai-actor-revoked');
  assert.equal(ai.job.state, 'idle');
  assert.equal((await refunded()).costMicroUsd, COST);
});

// ---------- stale・lease・fencing（DS-12） ----------
test('stale job: job が無い・別の requestId・閉じた job・不正な payload → AI を呼ばない（stale / invalid）', async () => {
  const { deps, seen } = wdeps();
  assert.equal(await handleDesignTask({ projectId: 'p1', requestId: RID }, deps), 'stale', 'job が無い');
  await request();
  assert.equal(await handleDesignTask({ projectId: 'p1', requestId: RID2 }, deps), 'stale', '別の requestId');
  assert.equal(await handleDesignTask({ projectId: 'p1', requestId: 'x' }, deps), 'invalid');
  assert.equal(await handleDesignTask({ projectId: 'p1', requestId: RID, extra: 1 }, deps), 'invalid');
  await db.doc(AI).update({ 'job.state': 'idle' });
  assert.equal(await handleDesignTask({ projectId: 'p1', requestId: RID }, deps), 'stale', '閉じた job');
  assert.equal(seen.params.length, 0);
  assert.equal((await get(USAGE)).count, 1, 'stale は自分の予約ではないので戻さない');
});

test('lease: 開始時に切れていれば返金（AI を呼ばない）・生成中に切れたら結果を捨て、上限を戻し、費用だけ足す（fenced）', async () => {
  let task = await request();
  clock += (AI_LEASE.requestSeconds + 1) * 1000;
  let w = wdeps();
  assert.equal(await handleDesignTask(task, w.deps), 'refunded');
  assert.equal(w.seen.params.length, 0);
  assert.equal((await get(AI)).lastError.code, 'ai-lease-expired');
  await refunded();

  await reset(); await seed();
  await db.doc(REQ).set({ schemaVersion: 1, answers: fullAnswers(), editSeq: 3 });
  clock = T;
  task = await request();
  w = wdeps({ during: async () => { clock += (AI_LEASE.workerSeconds + 1) * 1000; } });
  assert.equal(await handleDesignTask(task, w.deps), 'fenced');
  assert.equal(await get(INTERNAL), undefined);
  const ai = await get(AI);
  assert.equal(ai.generated, undefined);
  assert.equal(ai.job.state, 'idle');
  assert.equal(ai.lastError.code, 'ai-lease-expired');
  assert.equal((await refunded()).costMicroUsd, COST);
});

test('同じタスクの 2 回目の配達（CX-B1）: 実行権を持つ配達だけが AI を呼ぶ・2 回目は duplicate（返金しない・job に触らない）・終わった後の配達は stale', async () => {
  const task = await request();
  let second;
  const w2 = wdeps();
  const w1 = wdeps({ during: async () => { second = await handleDesignTask(task, w2.deps); } });
  assert.equal(await handleDesignTask(task, w1.deps), 'ready');
  assert.equal(second, 'duplicate');
  assert.equal(w1.seen.params.length, 1);
  assert.equal(w2.seen.params.length, 0, '2 回目は AI を呼ばない');
  assert.ok(log.logs.some(([lv, , f]) => lv === 'warn' && f.status === 'duplicate' && f.errorCode === 'ai-duplicate-delivery'), '握り潰さず warn');
  const ai = await get(AI);
  assert.equal(ai.job.state, 'idle');
  assert.equal(ai.job.execToken, undefined, '閉じた job に実行権を残さない');
  const u = await notRefunded();
  assert.equal(u.costMicroUsd, COST, '費用は 1 回分');
  assert.equal(await handleDesignTask(task, w2.deps), 'stale', '終わった後の配達');
});

test('同時に 2 回届いた（CX-B1）: AI 呼び出しは 1 回だけ', async () => {
  const task = await request();
  const a = wdeps();
  const b = wdeps();
  const out = await Promise.all([handleDesignTask(task, a.deps), handleDesignTask(task, b.deps)]);
  assert.deepEqual([...out].sort(), ['duplicate', 'ready']);
  assert.equal(a.seen.params.length + b.seen.params.length, 1);
  assert.equal((await notRefunded()).costMicroUsd, COST);
});

test('生成中に別の依頼へ置き換わった: job に触らず、自分の予約だけ戻し費用を足す（fenced）', async () => {
  const task = await request();
  const other = { state: 'running', requestId: RID2, by: 'adm', role: 'admin', startedAt: Timestamp.fromMillis(clock), leaseUntil: Timestamp.fromMillis(clock + 600_000), quotaDay: DAY };
  const { deps } = wdeps({ during: () => db.doc(AI).update({ job: other }) });
  assert.equal(await handleDesignTask(task, deps), 'fenced');
  const ai = await get(AI);
  assert.equal(ai.job.requestId, RID2, '他人の job に触らない');
  assert.equal(ai.job.state, 'running');
  assert.equal(await get(INTERNAL), undefined);
  assert.equal((await refunded()).costMicroUsd, COST);
});

test('書く時に前提が変わった（アーカイブ・サイトマップの版・デザインの状態）: 結果を捨て、上限を戻し、費用を足す（dropped）', async () => {
  const changes = [
    ['archived', () => db.doc('projects/p1').update({ archived: true })],
    ['sitemap hash', () => db.doc('projects/p1').update({ 'sitemap.contentHash': 'f'.repeat(64) })],
    ['requested', () => db.doc('projects/p1').update({ design: { status: 'requested', revision: 1 } })],
  ];
  for (const [name, change] of changes) {
    await reset(); await seed();
    await db.doc(REQ).set({ schemaVersion: 1, answers: fullAnswers(), editSeq: 3 });
    clock = T;
    const task = await request();
    const { deps } = wdeps({ during: change });
    assert.equal(await handleDesignTask(task, deps), 'dropped', name);
    assert.equal(await get(INTERNAL), undefined, name);
    assert.equal((await get(AI)).lastError.code, 'ai-precondition-changed', name);
    assert.equal((await refunded()).costMicroUsd, COST, name);
  }
});

test('回答が依頼後に変わった・生成中に作業中の文言ができた: internal に触らず aiDrafts に残すだけ（kept・上限は戻さない・費用は足す）', async () => {
  let task = await request();
  let w = wdeps({ during: () => db.doc(REQ).update({ editSeq: 4 }) });
  assert.equal(await handleDesignTask(task, w.deps), 'kept');
  assert.equal(await get(INTERNAL), undefined);
  assert.equal((await get(AI)).generated.applied, false);
  assert.equal((await notRefunded()).costMicroUsd, COST);

  await reset(); await seed();
  await db.doc(REQ).set({ schemaVersion: 1, answers: fullAnswers(), editSeq: 3 });
  clock = T;
  task = await request();
  w = wdeps({ during: () => db.doc(INTERNAL).set({ schemaVersion: 1, aiCopy: { minimal: { mine: true } } }) });
  assert.equal(await handleDesignTask(task, w.deps), 'kept');
  assert.deepEqual((await get(INTERNAL)).aiCopy, { minimal: { mine: true } }, '確認していない入れ替えをしない');
});

// ---------- 失敗（AC-27） ----------
test('不正な出力（JSON でない・形違い・refusal・max_tokens・補い過多）: failed・lastError はコードだけ・既存の internal を残す・上限は戻さず費用を足す', async () => {
  const empty = { eyebrow: '', headline: [], sub: '', cta: '', cta2: '', display: [], strip: '', highlights: [], itemNotes: [] };
  const cases = [
    ['ai-schema', (p) => msg(p, { content: [{ type: 'text', text: `{${CANARY}` }] })],
    ['ai-schema', (p) => msg(p, { content: [{ type: 'text', text: JSON.stringify({ variants: [] }) }] })],
    ['ai-refusal', (p) => msg(p, { stop_reason: 'refusal' })],
    ['ai-max_tokens', (p) => msg(p, { stop_reason: 'max_tokens' })],
    ['ai-schema', (p) => {
      const o = outputFor(p);
      for (const v of o.variants.slice(0, 2)) { v.top = { ...empty }; v.page = null; }
      return msg(p, { content: [{ type: 'text', text: JSON.stringify(o) }] });
    }],
  ];
  for (const [code, message] of cases) {
    await reset(); await seed();
    await db.doc(REQ).set({ schemaVersion: 1, answers: fullAnswers(), editSeq: 3 });
    await db.doc(INTERNAL).set({ schemaVersion: 1, aiCopy: { minimal: { keep: true } } });
    clock = T;
    const task = await request({ replaceCopy: true, confirmReplace: true });
    assert.equal(await handleDesignTask(task, wdeps({ message }).deps), 'failed', code);
    const ai = await get(AI);
    assert.equal(ai.state, 'failed', code);
    assert.deepEqual(Object.keys(ai.lastError).sort().filter((k) => !['httpStatus', 'anthropicRequestId'].includes(k)), ['at', 'code', 'requestId'], code);
    assert.equal(ai.lastError.code, code);
    assert.ok(!JSON.stringify(ai).includes(CANARY), `${code}: 生の出力を残さない`);
    assert.deepEqual((await get(INTERNAL)).aiCopy, { minimal: { keep: true } }, `${code}: 既存を消さない`);
    assert.equal((await notRefunded()).costMicroUsd, COST, code);
  }
});

test('AI を呼ぶ前の停止（フラグ off・internal で開発者・Secret なし・前提の変化）は返金し、費用は 0', async () => {
  const stops = [
    ['ai-feature-disabled', { flags: () => ({ mode: 'off', allowlist: [] }) }],
    ['ai-feature-disabled', { flags: () => ({ mode: 'internal', allowlist: ['p1'] }) }],
    ['ai-config-missing', { apiKey: () => '' }],
    ['ai-precondition-changed', {}, () => db.doc('projects/p1').update({ archived: true })],
  ];
  for (const [code, o, prep] of stops) {
    await reset(); await seed();
    await db.doc(REQ).set({ schemaVersion: 1, answers: fullAnswers(), editSeq: 3 });
    clock = T;
    const task = await request();
    if (prep) await prep();
    const { deps, seen } = wdeps(o);
    assert.equal(await handleDesignTask(task, deps), 'refunded', code);
    assert.equal(seen.params.length, 0, code);
    assert.equal((await get(AI)).lastError.code, code);
    assert.equal((await refunded()).costMicroUsd ?? 0, 0, code);
  }
});

test('ログ（DS-22）: 文言・回答・要件・ページ名・キーを出さない', async () => {
  await handleDesignTask(await request(), wdeps().deps);
  const text = JSON.stringify(log.logs);
  for (const s of [CANARY, CANARY_KEY, '写真が暗い', '誠実で相談しやすい', 'ショップ', 'TEST SHOP', '静かな朝に', '焙煎']) assert.ok(!text.includes(s), s);
  const last = log.logs.at(-1);
  assert.equal(last[1], 'ai.design.task');
  assert.equal(last[2].status, 'ready');
  assert.equal(last[2].costMicroUsd, COST);
});

test('関数定義: Secret を結ぶのは worker だけ・SA は AI の worker と同じ・再試行なし・invoker を公開しない', () => {
  const fns = makeDesignAiFunctions({ region: 'asia-northeast1', enforceAppCheck: false, cors: false });
  assert.deepEqual(Object.keys(fns).sort(), ['generateDesignCopyTask', 'requestDesignCopy']);
  const w = fns.generateDesignCopyTask.__endpoint;
  assert.ok(w.taskQueueTrigger, 'worker は taskQueue');
  assert.deepEqual((w.secretEnvironmentVariables ?? []).map((s) => s.key), ['ANTHROPIC_API_KEY']);
  assert.equal(w.serviceAccountEmail, AI_WORKER_SERVICE_ACCOUNT);
  assert.equal(w.taskQueueTrigger.retryConfig.maxAttempts, 1);
  const inv = w.taskQueueTrigger.invoker;
  assert.ok(inv === undefined || (Array.isArray(inv) && !inv.includes('public')), 'invoker を公開しない');
  const c = fns.requestDesignCopy.__endpoint;
  assert.ok(c.callableTrigger);
  assert.equal((c.secretEnvironmentVariables ?? []).length, 0, 'callable は Secret を持たない');
});
