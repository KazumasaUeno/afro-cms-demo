// スタジオ AI の callable（IMPL_PLAN U3。THREAT TEST-01/02/03/10/13・M1）。npm run test:functions からだけ動く。外部（fetch・Stitch・Anthropic）の呼び出しは 0 回を数える
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { auth, db, freq, get, makeLog, reset, seed, T } from './design-fixture.mjs';

const h = freq('./lib/studioAi/handlers.js');
const { studioBook } = freq('./lib/studioAi/ledger.js');
const { closeRun } = freq('./lib/studioAi/common.js');
const { createFirestoreLedger } = freq('./lib/present/cost.js');
const { presentMonthKey } = freq('./lib/ai/shared/presentContract.js');
const { parseStudioMode, studioAiGenerationAllowed } = freq('./lib/studioAi/flags.js');
const { STUDIO_AI_PROJECT_COLLECTIONS } = freq('./lib/ai/shared/studioAiContract.js');

let log; let clock; let external; let enq; const realFetch = globalThis.fetch;
const FLAGS = { mode: 'internal', allowlist: ['p1'] };
const rid = (n = 0) => `req-${String(n).padStart(16, '0')}`;
const deps = (o = {}) => ({ db, now: () => clock, log: log.logger, flags: () => FLAGS, cost: () => ({ ok: true, params: { jpyPerUsd: 160, stitchJpyPerScreen: 50 } }), tasks: { enqueue: async (p) => { enq.push(p); return 'enqueued'; } }, ...o });
const start = (uid, data = {}, o = {}) => h.handleStartRun({ auth: uid ? auth(uid, o.auth) : null, data: { projectId: 'p1', pageKey: 'a-shop', requestId: rid(), scope: 'all', expect: { sitemapRevision: 1, styleVersion: null }, ...data } }, deps(o.deps));
const rej = (code, reason) => (e) => { assert.equal(e.code, code, `${e.code} ${JSON.stringify(e.details)}`); if (reason) assert.equal(e.details?.reason, reason); return true; };
const runs = async () => (await db.collection('projects/p1/studioAiRuns').get()).docs;
const MONTH = () => presentMonthKey(clock);

beforeEach(async () => {
  await reset(); log = makeLog(); clock = T; enq = []; external = 0;
  globalThis.fetch = (...a) => { external += 1; return realFetch(...a); };
  await seed();
  await db.doc('accounts/inH').set({ schemaVersion: 1, status: 'active', email: 'inH@x.example', role: 'developer', affiliation: 'internal', name: 'in' });
  await db.doc('accounts/devA').update({ affiliation: 'partner' });
  await db.doc('projects/p1').update({ memberUids: ['devA', 'off', 'inH'] });
});
const noExternal = () => { assert.equal(external, 0, 'fetch'); assert.equal(enq.length, 0, 'tasks'); };

// ---------- TEST-01 ----------
test('TEST-01 start: 管理者以外は permission-denied・外部 0 回', async () => {
  for (const [name, uid, a, code] of [['未ログイン', null, {}, 'unauthenticated'], ['社内の担当開発者', 'inH', {}, 'permission-denied'], ['協力会社の担当', 'devA', {}, 'permission-denied'], ['担当外', 'devB', {}, 'permission-denied'],
    ['協力会社(ptn)', 'ptn', {}, 'permission-denied'], ['お客様', 'cli', {}, 'permission-denied'], ['無効', 'off', {}, 'permission-denied'], ['メール不一致の admin', 'adm', { email: 'o@x.example' }, 'permission-denied'], ['未確認メール', 'adm', { verified: false }, 'permission-denied']]) {
    await assert.rejects(start(uid, {}, { auth: a }), rej(code), name);
  }
  assert.equal((await runs()).length, 0); noExternal();
});
test('TEST-01 start: admin＋internal → 受付（SO-INT: 許可リストは見ない）。off / 不明値 → feature-disabled（on は SO-D0 で受付側。studio-ai-flags.test.mjs）', async () => {
  for (const [mode, list] of [['off', ['p1']], ['', ['p1']], ['ON-ish', ['p1']]]) {
    await assert.rejects(start('adm', {}, { deps: { flags: () => ({ mode: parseStudioMode(mode), allowlist: list }) } }), rej('failed-precondition', 'feature-disabled'), `${mode}/${list}`);
  }
  assert.equal(parseStudioMode('on'), 'on'); assert.equal(parseStudioMode(' INTERNAL '), 'internal');
  assert.equal(studioAiGenerationAllowed(FLAGS, 'developer', 'p1'), false); assert.equal(studioAiGenerationAllowed(FLAGS, 'admin', 'p1'), true);
  noExternal();
  const o = await start('adm'); assert.equal(o.reused, false); assert.deepEqual(o.variants, ['minimal', 'creative', 'premium']);
  assert.equal(enq.length, 1); assert.equal(enq[0].stage, 'brief');
});
test('TEST-01 TX の直前に admin が無効化されると拒否', async () => {
  const racing = { doc: (p) => db.doc(p), collection: (p) => db.collection(p), runTransaction: async (fn) => { await db.doc('accounts/adm').update({ status: 'disabled' }); return db.runTransaction(fn); } };
  await assert.rejects(start('adm', {}, { deps: { db: racing } }), rej('permission-denied')); noExternal();
});
// ---------- TEST-02 ----------
test('TEST-02 偽申告の pageKey・archived・pid → 拒否・外部 0 回・pid の違いで文言が同じ', async () => {
  for (const [pk, code, reason] of [['a-nope', 'failed-precondition', 'page-not-found'], ['../x', 'invalid-argument'], ['a-' + 'x'.repeat(41), 'invalid-argument'], ['A-shop', 'invalid-argument']]) await assert.rejects(start('adm', { pageKey: pk }), rej(code, reason), pk);
  await db.doc('projects/p1/studioAi/targets').set({ overrides: { 'a-shop': false }, seq: 1 });
  await assert.rejects(start('adm'), rej('failed-precondition', 'page-not-target'));
  await db.doc('projects/p1/studioAi/targets').delete();
  await db.doc('projects/p1').update({ 'sitemap.status': 'requested' });
  await assert.rejects(start('adm'), rej('failed-precondition', 'sitemap-not-approved'));
  await seed();
  await db.doc('projects/p1').update({ archived: true });
  await assert.rejects(start('adm'), rej('failed-precondition', 'archived'));
  const e1 = await start('adm', { projectId: 'p2' }, { deps: { flags: () => ({ mode: 'internal', allowlist: ['p1', 'p2', 'zz'] }) } }).catch((e) => e);
  const e2 = await start('adm', { projectId: 'zz' }, { deps: { flags: () => ({ mode: 'internal', allowlist: ['p1', 'p2', 'zz'] }) } }).catch((e) => e);
  assert.equal(e1.code, 'permission-denied'); assert.equal(e1.code, e2.code); assert.equal(e1.message, e2.message);
  assert.equal((await runs()).length, 0); noExternal();
});
test('TEST-02 expect の古さ・scope failed の前提違い → basis-changed。同じ requestId は reused（予約・投入なし）', async () => {
  await assert.rejects(start('adm', { expect: { sitemapRevision: 9, styleVersion: null } }), rej('failed-precondition', 'basis-changed'));
  await assert.rejects(start('adm', { scope: 'failed' }), rej('failed-precondition', 'basis-changed'));
  await start('adm', { requestId: rid(5) });
  const again = await start('adm', { requestId: rid(5) });
  assert.equal(again.reused, true); assert.equal(enq.length, 1); assert.equal((await runs()).length, 1);
});
// ---------- TEST-10 ----------
test('TEST-10 同じ案件で 2 ページ同時 → project-busy・同じページ → page-running・lock 切れは引き継ぐ', async () => {
  await start('adm', { requestId: rid(1) });
  await assert.rejects(start('adm', { requestId: rid(2) }), rej('failed-precondition', 'page-running'));
  await assert.rejects(start('adm', { requestId: rid(3), pageKey: 'a-contact' }), rej('failed-precondition', 'project-busy'));
  assert.equal(enq.length, 1);
  clock += 901_000;
  const o = await start('adm', { requestId: rid(4), pageKey: 'a-contact' });
  assert.equal(o.reused, false);
  const old = (await runs()).find((d) => d.data().pageKey === 'a-shop').data();
  assert.equal(old.state, 'failed'); assert.equal(old.errorCode, 'lease-expired');
});
test('TEST-10 同じ admin が 1 時間に 11 回目 → rate-limited（投入なし）。別の admin は別枠。1 時間後に戻る', async () => {
  const pages = ['a-home', 'a-shop', 'a-contact'];
  for (let i = 0; i < 10; i += 1) { await start('adm', { requestId: rid(10 + i), pageKey: pages[i % 3] }); await db.doc('projects/p1/studioAi/lock').set({ activeRunId: null, activePageKey: null, lockUntil: null }); }
  const before = enq.length;
  await assert.rejects(start('adm', { requestId: rid(99) }), rej('resource-exhausted', 'rate-limited'));
  assert.equal(enq.length, before);
  clock += 3_600_000;
  await start('adm', { requestId: rid(100) });
});
test('TEST-10 費用 params 欠落 → cost-params-invalid（生成しない）。Stitch の天井が埋まっていれば cap-stitch-month', async () => {
  await assert.rejects(start('adm', {}, { deps: { cost: () => ({ ok: false, invalid: ['PRESENT_JPY_PER_USD'] }) } }), rej('failed-precondition', 'cost-params-invalid'));
  await db.doc(`presentUsage/${MONTH()}`).set({ stitchUnits: 299 });
  await assert.rejects(start('adm'), rej('resource-exhausted', 'cap-stitch-month'));
  noExternal();
});
test('TEST-10 台帳: 1 run の予約は ¥1,000 まで（cap-run）。月の円の上限は無い', async () => {
  const run = 'run-cap-1'; const book = studioBook('p1');
  await db.doc(`projects/p1/studioAiRuns/${run}`).set({ by: 'adm', state: 'variants', spentJpy: 0, reservedJpy: 0 });
  const led = createFirestoreLedger(db, { book, logger: log.logger });
  const r = (callKey, worstJpy) => led.reserve({ runId: run, callKey, worstJpy, stitchUnits: 1, nowMs: clock });
  assert.equal((await r('c1', 900)).ok, true);
  assert.deepEqual(await r('c2', 101), { ok: false, code: 'cap-run' });
  assert.equal((await r('c3', 100)).ok, true);
  await db.doc(`studioUsage/${MONTH()}`).set({ spentJpy: 999_999 });
  await db.doc(`projects/p1/studioAiRuns/run2`).set({ by: 'adm', state: 'variants', spentJpy: 0, reservedJpy: 0 });
  assert.equal((await led.reserve({ runId: 'run2', callKey: 'd1', worstJpy: 1000, stitchUnits: 0, nowMs: clock })).ok, true, '月の円は判定しない');
});
test('M1 Stitch の単位は presentUsage で共有: present は 12-15 から上限なしで 300 を超えて予約できる・スタジオは合計 300 で cap-stitch-month', async () => {
  const led = createFirestoreLedger(db, { book: studioBook('p1'), logger: log.logger });
  const present = createFirestoreLedger(db, { logger: log.logger });
  await db.doc('projects/p1/studioAiRuns/m1').set({ by: 'adm', state: 'variants', spentJpy: 0, reservedJpy: 0 });
  await db.doc('presentRuns/pm1').set({ by: 'adm', state: 'generating', spentJpy: 0, reservedJpy: 0 });
  assert.equal((await led.reserve({ runId: 'm1', callKey: 's1', worstJpy: 50, stitchUnits: 298, nowMs: clock })).ok, true);
  assert.equal((await present.reserve({ runId: 'pm1', callKey: 'p1', worstJpy: 50, stitchUnits: 2, nowMs: clock })).ok, true);
  assert.deepEqual(await present.reserve({ runId: 'pm1', callKey: 'p2', worstJpy: 50, stitchUnits: 1, nowMs: clock }), { ok: true, reused: false }, 'present は上限なし');
  assert.deepEqual(await led.reserve({ runId: 'm1', callKey: 's2', worstJpy: 50, stitchUnits: 1, nowMs: clock }), { ok: false, code: 'cap-stitch-month' });
  assert.equal((await get(`presentUsage/${MONTH()}`)).stitchUnits, 301);
  assert.equal((await get(`studioUsage/${MONTH()}`)).reservedJpy, 50, '円は studioUsage だけ');
  assert.equal((await get(`presentUsage/${MONTH()}`)).reservedJpy, 100, 'present の円は present の分だけ');
});
// ---------- TEST-03 ----------
test('TEST-03 印の保存: 協力会社・担当外・お客様は拒否、社内の担当開発者・admin は可。archived 拒否・conflict・記録は社内の文書だけ', async () => {
  const save = (uid, data = {}, o = {}) => h.handleSaveTargets({ auth: uid ? auth(uid) : null, data: { projectId: 'p1', expectSeq: 0, changes: [{ pageKey: 'a-shop', on: false }], ...data } }, deps(o));
  for (const uid of ['devA', 'devB', 'ptn', 'cli', 'off']) await assert.rejects(save(uid), rej('permission-denied'), uid);
  await assert.rejects(save(null), rej('unauthenticated'));
  assert.equal(await get('projects/p1/studioAi/targets'), undefined);
  assert.equal((await save('inH')).seq, 1);
  assert.equal((await save('adm', { expectSeq: 1, changes: [{ pageKey: 'a-shop', on: null }, { pageKey: 'a-x', on: true }] })).seq, 2);
  assert.deepEqual((await get('projects/p1/studioAi/targets')).overrides, { 'a-x': true });
  await assert.rejects(save('adm', { expectSeq: 1 }), rej('aborted', 'conflict'));
  await assert.rejects(save('adm', { expectSeq: 2, changes: [{ pageKey: 'bad key', on: true }] }), rej('invalid-argument'));
  await assert.rejects(save('adm', { expectSeq: 2 }, { flags: () => ({ mode: 'off', allowlist: [] }) }), rej('failed-precondition', 'feature-disabled'));
  assert.equal((await db.collection('projects/p1/studioAiTargetLog').get()).size, 3);
  assert.equal((await db.collection('projects/p1/approvals').get()).docs.every((d) => !d.id.startsWith('studio')), true);
  await db.doc('projects/p1').update({ archived: true });
  await assert.rejects(save('adm', { expectSeq: 2 }), rej('failed-precondition', 'archived'));
  assert.equal(h.handleSaveTargets.length >= 0, true); noExternal();
});
test('status: 担当（協力会社を含む）は見られ、管理者だけが費用を見る。担当外・お客様は拒否', async () => {
  const st = (uid) => h.handleGetStatus({ auth: auth(uid), data: { projectId: 'p1' } }, deps());
  assert.deepEqual(await st('devA'), { enabled: true, canGenerate: false, canEditTargets: false, monthJpy: null, stitch: null });
  assert.equal((await st('inH')).canEditTargets, true);
  const a = await st('adm'); assert.equal(a.canGenerate, true); assert.equal(a.monthJpy, 0); assert.equal(a.stitch.ceiling, 300);
  for (const uid of ['devB', 'cli']) await assert.rejects(st(uid), rej('permission-denied'));
  // AC-29: 使用額は確定分＋予約中の合計（この案件の分だけ）。Stitch は present と共有の合計とスタジオ分
  const m = MONTH();
  await db.doc(`studioUsage/${m}/byProject/p1`).set({ spentJpy: 300, reservedJpy: 120 });
  await db.doc(`studioUsage/${m}/byProject/pX`).set({ spentJpy: 9_000, reservedJpy: 9_000 });
  await db.doc(`studioUsage/${m}`).set({ stitchUnits: 30 }, { merge: true });
  await db.doc(`presentUsage/${m}`).set({ stitchUnits: 240 }, { merge: true });
  const a2 = await st('adm');
  assert.equal(a2.monthJpy, 420, '予約中を含む・他の案件は含まない');
  assert.deepEqual({ total: a2.stitch.total, studio: a2.stitch.studio }, { total: 240, studio: 30 });  assert.equal((await h.handleGetStatus({ auth: auth('adm'), data: { projectId: 'p1' } }, deps({ flags: () => ({ mode: 'off', allowlist: [] }) }))).enabled, false);
});
// ---------- TEST-13 ----------
async function seedStudio() {
  const o = await start('adm', { requestId: rid(50) });
  await db.doc('projects/p1/studioAiPages/a-shop/studioAiVariants/minimal-a').set({ html: '<p>x</p>' });
  await db.doc('projects/p1/studioAiPages/a-shop/studioAiParts/brief').set({ siteText: 't' });
  await db.doc('projects/p1/studioAiPages/a-home').set({ status: 'ready' });
  await db.doc('projects/p1/studioAi/style').set({ version: 1 });
  const led = createFirestoreLedger(db, { book: studioBook('p1'), logger: log.logger });
  await led.reserve({ runId: o.runId, callKey: 'k1', worstJpy: 100, stitchUnits: 2, nowMs: clock });
  return o.runId;
}
test('TEST-13 ページ削除: ページ・案・本文・run が消え、予約は最悪値で計上されて残り、使用額も残る。他のページは無傷。lock 解放', async () => {
  const runId = await seedStudio();
  await assert.rejects(h.handleDeletePage({ auth: auth('inH'), data: { projectId: 'p1', pageKey: 'a-shop' } }, deps()), rej('permission-denied'));
  const out = await h.handleDeletePage({ auth: auth('adm'), data: { projectId: 'p1', pageKey: 'a-shop' } }, deps());
  assert.equal(out.runs, 1);
  assert.equal((await db.doc('projects/p1/studioAiPages/a-shop').get()).exists, false);
  assert.equal((await db.collection('projects/p1/studioAiPages/a-shop/studioAiVariants').get()).size, 0);
  assert.equal((await db.collection('projects/p1/studioAiPages/a-shop/studioAiParts').get()).size, 0);
  assert.equal((await db.doc(`projects/p1/studioAiRuns/${runId}`).get()).exists, false);
  const res = await get(`projects/p1/studioAiRuns/${runId}/studioAiReservations/k1`);
  assert.equal(res.state, 'charged'); assert.equal(res.actualJpy, 100);
  assert.equal((await get(`studioUsage/${MONTH()}`)).spentJpy, 100);
  assert.equal((await db.doc('projects/p1/studioAiPages/a-home').get()).exists, true);
  assert.equal((await get('projects/p1/studioAi/lock')).activeRunId, null);
  await db.doc('projects/p1').update({ archived: true });
  await assert.rejects(h.handleDeletePage({ auth: auth('adm'), data: { projectId: 'p1', pageKey: 'a-home' } }, deps()), rej('failed-precondition', 'archived'));
});
test('TEST-13 案件の一括削除: 4 コレクションが 0 件・使用額は残る。確認の文字列が違えば拒否。生成中の run の予約は計上', async () => {
  const runId = await seedStudio();
  await assert.rejects(h.handlePurgeProject({ auth: auth('adm'), data: { projectId: 'p1', confirm: 'p2' } }, deps()), rej('invalid-argument'));
  await assert.rejects(h.handlePurgeProject({ auth: auth('inH'), data: { projectId: 'p1', confirm: 'p1' } }, deps()), rej('permission-denied'));
  await h.handlePurgeProject({ auth: auth('adm'), data: { projectId: 'p1', confirm: 'p1' } }, deps());
  for (const c of STUDIO_AI_PROJECT_COLLECTIONS) assert.equal((await db.collection(`projects/p1/${c}`).get()).size, 0, c);
  assert.equal((await db.collection(`projects/p1/studioAiRuns/${runId}/studioAiReservations`).get()).size, 0);
  assert.equal((await get(`studioUsage/${MONTH()}`)).spentJpy, 100);
  assert.equal((await db.doc('projects/p1').get()).exists, true);
  assert.deepEqual([...STUDIO_AI_PROJECT_COLLECTIONS], ['studioAi', 'studioAiTargetLog', 'studioAiPages', 'studioAiRuns']);
  noExternalOnlyFetch();
});
const noExternalOnlyFetch = () => assert.equal(external, 0);
test('案の型の作り直し: admin だけ・版が進む・実行中は project-busy・expectVersion 違いは conflict', async () => {
  const reset = (uid, v) => h.handleResetStyle({ auth: auth(uid), data: { projectId: 'p1', expectVersion: v } }, deps());
  assert.deepEqual(await reset('adm', 0), { version: 0 });
  await db.doc('projects/p1/studioAi/style').set({ version: 1, variants: {} });
  await assert.rejects(reset('inH', 1), rej('permission-denied'));
  await assert.rejects(reset('adm', 5), rej('aborted', 'conflict'));
  assert.deepEqual(await reset('adm', 1), { version: 2 });
  await start('adm', { expect: { sitemapRevision: 1, styleVersion: 2 } });
  await assert.rejects(reset('adm', 2), rej('failed-precondition', 'project-busy'));
});
test('投入の失敗 → run failed(unavailable)・lock 解放・ページを前の状態へ。TEST-16/11: 関数定義に enforceAppCheck があり callable に secrets が無い', async () => {
  await assert.rejects(start('adm', {}, { deps: { tasks: { enqueue: async () => { throw new Error('boom'); } } } }), rej('failed-precondition', 'unavailable'));
  const [r] = await runs(); assert.equal(r.data().state, 'failed'); assert.equal(r.data().errorCode, 'unavailable');
  assert.equal((await get('projects/p1/studioAi/lock')).activeRunId, null);
  assert.equal((await get('projects/p1/studioAiPages/a-shop')).status, 'failed');
  await start('adm', { requestId: rid(77) });
  const src = readFileSync(new URL('../../functions/src/studioAi/index.ts', import.meta.url), 'utf8');
  assert.match(src, /callableOpts = \{ enforceAppCheck: opts\.enforceAppCheck/);
  const callables = src.split('\n').filter((l) => /= guardedOnCall\(/.test(l)); assert.equal(callables.length, 6);
  assert.equal(callables.some((l) => /secrets/.test(l)), false);
  // U4 以降: Secret は worker（studioAiTask）だけ。callable を定義する部分（makeStudioAiFunctions の先頭から studioAiTask の直前まで）には出ない
  const callablePart = src.slice(src.indexOf('export function makeStudioAiFunctions'), src.indexOf('const studioAiTask'));
  assert.doesNotMatch(callablePart, /defineSecret|secrets/); assert.equal((src.match(/secrets:/g) ?? []).length, 1, 'secrets: は worker の 1 か所だけ');
  assert.equal(log.logs.some((l) => JSON.stringify(l[2]).includes('x.example')), false, 'ログにメールなし');
});

// ---------- レビュー修正 M1: lock が切れた前の run を引き継ぐとき、前のページの status を戻す ----------
const readyPage = (pageKey) => ({ schemaVersion: 1, pageKey, status: 'ready', runSeq: 3, lastRunId: 'old', basis: null, variants: {}, lastRunJpy: 0 });
test('M1 start: lock 切れの前の run を引き継ぐ → 前の run は failed(lease-expired)・別ページは前の status（ready）へ戻る・open の予約は最悪値で計上', async () => {
  await db.doc('projects/p1/studioAiPages/a-shop').set(readyPage('a-shop'));
  const a = await start('adm', { requestId: rid(1) });
  assert.equal((await get('projects/p1/studioAiPages/a-shop')).status, 'running');
  const ledger = createFirestoreLedger(db, { book: studioBook('p1'), logger: log.logger });
  assert.deepEqual(await ledger.reserve({ runId: a.runId, callKey: 'stale-call-1', worstJpy: 70, stitchUnits: 1, nowMs: clock }), { ok: true, reused: false });
  clock += 901_000;
  const b = await start('adm', { requestId: rid(2), pageKey: 'a-contact' });
  assert.equal(b.reused, false);
  const old = await get(`projects/p1/studioAiRuns/${a.runId}`);
  assert.equal(old.state, 'failed'); assert.equal(old.errorCode, 'lease-expired'); assert.equal(old.execToken, null);
  assert.equal((await get('projects/p1/studioAiPages/a-shop')).status, 'ready', '前のページが running のまま残らない');
  assert.equal(old.reservedJpy, 0); assert.equal(old.spentJpy, 70);
  assert.equal((await get(`projects/p1/studioAiRuns/${a.runId}/studioAiReservations/stale-call-1`)).state, 'charged');
  assert.equal((await get('projects/p1/studioAiPages/a-contact')).status, 'running');
  assert.equal((await get('projects/p1/studioAi/lock')).activeRunId, b.runId);
});
test('M1 start: 同じページを lock 切れの後に始め直す → 新しい run の戻し先は前の run が始まる前の status（ready）。failed のページは failed', async () => {
  await db.doc('projects/p1/studioAiPages/a-shop').set(readyPage('a-shop'));
  const a = await start('adm', { requestId: rid(1) });
  clock += 901_000;
  const b = await start('adm', { requestId: rid(2) });
  const old = await get(`projects/p1/studioAiRuns/${a.runId}`);
  assert.equal(old.state, 'failed'); assert.equal(old.errorCode, 'lease-expired');
  const nb = await get(`projects/p1/studioAiRuns/${b.runId}`);
  assert.equal(nb.prevPageStatus, 'ready', 'running を戻し先にしない');
  const pg = await get('projects/p1/studioAiPages/a-shop');
  assert.equal(pg.status, 'running'); assert.equal(pg.lastRunId, b.runId);
  // 新しい run が失敗で閉じると ready へ戻る（running のまま残らない）
  await closeRun(db, 'p1', b.runId, 'unavailable');
  assert.equal((await get('projects/p1/studioAiPages/a-shop')).status, 'ready');
});

// ---------- セキュリティ監査の修正（MEDIUM-2・LOW-1・LOW-2） ----------
const hooked = (hook) => new Proxy(db, { get: (t, k) => (k === 'recursiveDelete' ? async (...a) => { await hook(); return t.recursiveDelete(...a); } : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
test('MEDIUM-2 purge: lock は関数の timeout（300 秒）より長い・purging は lockUntil が切れても start を拒否・終わると lock は消える', async () => {
  const { PURGE_TIMEOUT_SECONDS, PURGE_LOCK_MS } = freq('./lib/studioAi/common.js');
  assert.ok(PURGE_LOCK_MS >= PURGE_TIMEOUT_SECONDS * 1000 + 30_000);
  const src = readFileSync(new URL('../../functions/src/studioAi/index.ts', import.meta.url), 'utf8');
  assert.match(src, /timeoutSeconds: PURGE_TIMEOUT_SECONDS/);
  await seedStudio();
  const t0 = clock; let seen;
  await h.handlePurgeProject({ auth: auth('adm'), data: { projectId: 'p1', confirm: 'p1' } }, deps({ db: hooked(async () => {
    seen = await get('projects/p1/studioAi/lock');
    clock += 10_000_000; // lockUntil を大きく過ぎた後でも
    await assert.rejects(start('adm', { requestId: rid(61), pageKey: 'a-contact' }), rej('failed-precondition', 'project-busy'));
    await assert.rejects(start('adm', { requestId: rid(62) }), rej('failed-precondition', 'project-busy'));
  }) }));
  assert.equal(seen.activeRunId, 'purging'); assert.ok(seen.lockUntil - t0 >= PURGE_TIMEOUT_SECONDS * 1000 + 30_000);
  assert.equal(await get('projects/p1/studioAi/lock'), undefined, '終わると lock ごと消える');
  // purging の残骸（lockUntil 切れ）でも start は拒否
  await db.doc('projects/p1/studioAi/lock').set({ activeRunId: 'purging', activePageKey: null, lockUntil: 1 });
  await assert.rejects(start('adm', { requestId: rid(63) }), rej('failed-precondition', 'project-busy'));
  assert.equal((await runs()).length, 0);
});
test('LOW-1 担当外・お客様は、許可リストの内か外かに関わらず同じエラー（save）。status も同じ', async () => {
  const flags = () => ({ mode: 'internal', allowlist: ['p1'] }); // SO-INT: 許可リストは判定に使わない（p1・p2 のどちらでも同じ）
  const save = (uid, pid) => h.handleSaveTargets({ auth: auth(uid), data: { projectId: pid, expectSeq: 0, changes: [{ pageKey: 'a-shop', on: false }] } }, deps({ flags }));
  const st = (uid, pid) => h.handleGetStatus({ auth: auth(uid), data: { projectId: pid } }, deps({ flags }));
  for (const uid of ['devB', 'devA', 'cli']) {
    const [e1, e2] = await Promise.all([save(uid, 'p1').catch((e) => e), save(uid, 'p2').catch((e) => e)]);
    assert.equal(e1.code, 'permission-denied', uid); assert.equal(e2.code, e1.code); assert.equal(e2.message, e1.message); assert.equal(e2.details, e1.details);
  }
  for (const uid of ['devB', 'cli']) {
    const [e1, e2] = await Promise.all([st(uid, 'p1').catch((e) => e), st(uid, 'p2').catch((e) => e)]);
    assert.equal(e1.code, 'permission-denied'); assert.equal(e2.code, e1.code); assert.equal(e2.message, e1.message);
  }
  // 権限のある人（社内の担当開発者）には feature-disabled が見える
  await assert.rejects(h.handleSaveTargets({ auth: auth('inH'), data: { projectId: 'p1', expectSeq: 0, changes: [{ pageKey: 'a-shop', on: false }] } }, deps({ flags: () => ({ mode: 'off', allowlist: [] }) })), rej('failed-precondition', 'feature-disabled'));
  assert.equal(await get('projects/p1/studioAi/targets'), undefined);
});
test('LOW-2 ページ削除の間は案件の lock を取る: start は project-busy / page-running・終わると lock は解放', async () => {
  await seedStudio();
  let seen;
  await h.handleDeletePage({ auth: auth('adm'), data: { projectId: 'p1', pageKey: 'a-shop' } }, deps({ db: hooked(async () => {
    seen = await get('projects/p1/studioAi/lock');
    await assert.rejects(start('adm', { requestId: rid(71), pageKey: 'a-contact' }), rej('failed-precondition', 'project-busy'));
    await assert.rejects(start('adm', { requestId: rid(72), pageKey: 'a-shop' }), rej('failed-precondition', 'page-running'));
    await assert.rejects(h.handleDeletePage({ auth: auth('adm'), data: { projectId: 'p1', pageKey: 'a-home' } }, deps()), rej('failed-precondition', 'project-busy'));
  }) }));
  assert.equal(seen.activeRunId, 'deleting-page'); assert.equal(seen.activePageKey, 'a-shop'); assert.ok(seen.lockUntil > clock);
  const after = await get('projects/p1/studioAi/lock');
  assert.equal(after.activeRunId, null);
  assert.equal((await start('adm', { requestId: rid(73), pageKey: 'a-contact', expect: { sitemapRevision: 1, styleVersion: 1 } })).reused, false, '終われば始められる');
});
test('LOW-2 ページ削除: 別ページの run が生きているときはその lock を壊さない', async () => {
  const o = await start('adm', { requestId: rid(80), pageKey: 'a-contact' });
  await h.handleDeletePage({ auth: auth('adm'), data: { projectId: 'p1', pageKey: 'a-home' } }, deps());
  const l = await get('projects/p1/studioAi/lock');
  assert.equal(l.activeRunId, o.runId); assert.equal(l.activePageKey, 'a-contact');
});

// ---------- Codex r1 修正（P1-1・P1-2・P1-3） ----------
test('P1-1 purge: 進行中の purge の lock を別の purge が上書きしない（project-busy）。新しい run と open の予約は無傷。lockUntil が切れた残骸は引き継げる', async () => {
  await seedStudio();
  const ledger = createFirestoreLedger(db, { book: studioBook('p1'), logger: log.logger });
  let owner; let second;
  await h.handlePurgeProject({ auth: auth('adm'), data: { projectId: 'p1', confirm: 'p1' } }, deps({ db: hooked(async () => {
    owner = (await get('projects/p1/studioAi/lock')).owner;
    // 途中で新しい run と open の予約が現れた状態で 2 つ目の purge が来ても、lock も run も予約も触らない
    await db.doc('projects/p1/studioAiRuns/newrun').set({ pid: 'p1', pageKey: 'a-home', by: 'adm', state: 'queued', spentJpy: 0, reservedJpy: 0, createdAt: clock });
    await ledger.reserve({ runId: 'newrun', callKey: 'kn', worstJpy: 30, stitchUnits: 0, nowMs: clock });
    second = await h.handlePurgeProject({ auth: auth('adm'), data: { projectId: 'p1', confirm: 'p1' } }, deps()).catch((e) => e);
    assert.equal(second.code, 'failed-precondition'); assert.equal(second.details?.reason, 'project-busy');
    assert.equal((await get('projects/p1/studioAiRuns/newrun')).state, 'queued', '新しい run は deleting にもならない');
    assert.equal((await get('projects/p1/studioAiRuns/newrun/studioAiReservations/kn')).state, 'open', '予約は open のまま（計上も消去もされない）');
    assert.equal((await get('projects/p1/studioAi/lock')).owner, owner, 'lock の owner は変わらない');
  }) }));
  assert.ok(owner && second);
  // lockUntil が切れた purging の残骸は、次の purge が引き継げる
  await db.doc('projects/p1/studioAi/lock').set({ activeRunId: 'purging', activePageKey: null, lockUntil: 1, owner: 'dead' });
  await h.handlePurgeProject({ auth: auth('adm'), data: { projectId: 'p1', confirm: 'p1' } }, deps());
  assert.equal(await get('projects/p1/studioAi/lock'), undefined);
});
test('P1-2 ページ削除: 別ページの run が lock を持っていて途中で解放されても、削除中のページは start できない（印）。終われば始められる。切れた印は無視', async () => {
  const x = await start('adm', { pageKey: 'a-contact', requestId: rid(90) });
  await db.doc('projects/p1/studioAiPages/a-shop/studioAiVariants/minimal-a').set({ html: '<p>x</p>' });
  let marker;
  await h.handleDeletePage({ auth: auth('adm'), data: { projectId: 'p1', pageKey: 'a-shop' } }, deps({ db: hooked(async () => {
    assert.equal((await get('projects/p1/studioAi/lock')).activeRunId, x.runId, '別ページの lock は壊さない');
    await closeRun(db, 'p1', x.runId, 'unavailable'); // 別ページの run が終わって lock を解放した
    assert.equal((await get('projects/p1/studioAi/lock')).activeRunId, null);
    marker = await get('projects/p1/studioAiPages/a-shop');
    await assert.rejects(start('adm', { pageKey: 'a-shop', requestId: rid(91) }), rej('failed-precondition', 'project-busy'));
    await assert.rejects(h.handleDeletePage({ auth: auth('adm'), data: { projectId: 'p1', pageKey: 'a-shop' } }, deps()), rej('failed-precondition', 'project-busy'));
  }) }));
  assert.equal(marker.deleting, true);
  assert.equal((await db.doc('projects/p1/studioAiPages/a-shop').get()).exists, false, '印ごと消える');
  assert.equal((await start('adm', { pageKey: 'a-shop', requestId: rid(92) })).reused, false, '終われば始められる');
  // 削除が止まって残った印（until 切れ・本体なし）は無視する
  await seed(); await db.doc('projects/p1/studioAiPages/a-home').set({ deleting: true, deletingUntil: 1, deletingBy: 'dead' });
  assert.equal((await start('adm', { pageKey: 'a-home', requestId: rid(93), expect: { sitemapRevision: 1, styleVersion: null } }).catch((e) => e)).code, 'failed-precondition', '別ページの run が lock 中（印ではなく lock の理由）');
});
test('P1-2 ページ削除: 失敗して本体が残ったページは自分の印を外す', async () => {
  await db.doc('projects/p1/studioAiPages/a-home').set({ schemaVersion: 1, pageKey: 'a-home', status: 'ready', runSeq: 1, variants: {} });
  const boom = new Proxy(db, { get: (t, k) => (k === 'recursiveDelete' ? async () => { throw new Error('boom'); } : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
  await db.doc('projects/p1/studioAiPages/a-home/studioAiVariants/minimal-a').set({ html: 'x' });
  await assert.rejects(h.handleDeletePage({ auth: auth('adm'), data: { projectId: 'p1', pageKey: 'a-home' } }, deps({ db: boom })), rej('internal'));
  const pg = await get('projects/p1/studioAiPages/a-home');
  assert.equal(pg.status, 'ready'); assert.equal(pg.deleting, undefined); assert.equal(pg.deletingBy, undefined);
  assert.equal((await get('projects/p1/studioAi/lock')).activeRunId, null);
});
test('P1-3 purge: 終わった run（failed・ready）に残った open の予約も最悪値で計上してから消す', async () => {
  const runId = await seedStudio();
  const ledger = createFirestoreLedger(db, { book: studioBook('p1'), logger: log.logger });
  for (const [id, st, w] of [['term1', 'failed', 40], ['term2', 'ready', 25]]) {
    await db.doc(`projects/p1/studioAiRuns/${id}`).set({ pid: 'p1', pageKey: 'a-home', by: 'adm', state: st, spentJpy: 0, reservedJpy: 0, createdAt: clock });
    await ledger.reserve({ runId: id, callKey: `k-${id}`, worstJpy: w, stitchUnits: 0, nowMs: clock });
  }
  assert.ok(runId);
  const before = await get(`studioUsage/${MONTH()}`); assert.equal(before.reservedJpy, 165);
  await h.handlePurgeProject({ auth: auth('adm'), data: { projectId: 'p1', confirm: 'p1' } }, deps());
  const u = await get(`studioUsage/${MONTH()}`);
  assert.equal(u.spentJpy, 165, '生きていた run の 100 ＋ 終わった run の 40・25'); assert.equal(u.reservedJpy, 0);
});

// ---------- U6 生成側の排他（SO-SEC-20・25 / SO-TEST-08 の生成側・SO-TEST-10） ----------
const setDesign = (status, extra = {}) => db.doc('projects/p1').update({ design: { status, revision: 1, contentHash: 'h', ...extra } });
test('SO-TEST-08 生成側: デザインが requested / approved の間は start・deletePage・resetStyle が design-locked（画面を通さない呼び出し・外部 0 回・何も書かない）', async () => {
  const reset = () => h.handleResetStyle({ auth: auth('adm'), data: { projectId: 'p1', expectVersion: 1 } }, deps());
  const del = () => h.handleDeletePage({ auth: auth('adm'), data: { projectId: 'p1', pageKey: 'a-shop' } }, deps());
  // 先に（draft のうちに）ページと型と run を作っておく
  const o = await start('adm', { requestId: rid(60) }); await closeRun(db, 'p1', o.runId, 'unavailable');
  await db.doc('projects/p1/studioAiPages/a-shop/studioAiVariants/minimal-a').set({ html: '<p>x</p>' });
  await db.doc('projects/p1/studioAi/style').set({ version: 1 });
  enq.length = 0;
  for (const status of ['requested', 'approved']) {
    await setDesign(status);
    await assert.rejects(start('adm', { requestId: rid(61) }), rej('failed-precondition', 'design-locked'), `start ${status}`);
    await assert.rejects(start('adm', { requestId: rid(61), scope: 'failed' }), rej('failed-precondition', 'design-locked'), `retry ${status}`);
    await assert.rejects(del(), rej('failed-precondition', 'design-locked'), `delete ${status}`);
    await assert.rejects(reset(), rej('failed-precondition', 'design-locked'), `reset ${status}`);
  }
  assert.equal((await db.doc('projects/p1/studioAiPages/a-shop/studioAiVariants/minimal-a').get()).exists, true, 'ページは消えない');
  assert.equal((await get('projects/p1/studioAi/style')).version, 1, '型は進まない');
  assert.equal((await runs()).length, 1, '新しい run なし'); assert.equal(enq.length, 0, 'tasks 0'); assert.equal(external, 0, 'fetch 0');
  // 下書きに戻る（draft・要約なし）と通る（両方向）
  await setDesign('draft');
  assert.equal((await start('adm', { requestId: rid(62), expect: { sitemapRevision: 1, styleVersion: 1 } })).reused, false);
});
test('SO-TEST-08 生成側: 要約が壊れている（status が不明値）→ 閉じる側に倒す。requested 中に run が生きている不可能な組は design.invariant（ERROR）を出して拒否', async () => {
  await setDesign('weird');
  await assert.rejects(start('adm'), rej('failed-precondition', 'design-locked'));
  await setDesign('requested');
  await db.doc('projects/p1/studioAi/lock').set({ activeRunId: 'r-live', activePageKey: 'a-shop', lockUntil: clock + 60_000 });
  log.logs.length = 0;
  await assert.rejects(start('adm', { requestId: rid(63) }), rej('failed-precondition', 'design-locked'));
  assert.equal(log.logs.filter((l) => l[0] === 'error' && l[1] === 'design.invariant').length, 1);
  noExternal();
});
test('SO-TEST-10 天井: status は staff（admin・社内の担当）だけに Stitch の残りを返す。天井到達で ERROR が 1 行（未到達・協力会社は出ない）', async () => {
  const st = (uid) => h.handleGetStatus({ auth: auth(uid), data: { projectId: 'p1' } }, deps());
  await db.doc(`presentUsage/${MONTH()}`).set({ stitchUnits: 250 });
  log.logs.length = 0;
  assert.equal((await st('adm')).stitch.remaining, 50); assert.equal((await st('inH')).stitch.remaining, 50);
  assert.equal((await st('devA')).stitch, null, '協力会社には出さない');
  assert.equal(log.logs.filter((l) => l[0] === 'error').length, 0, '未到達は ERROR なし');
  await db.doc(`presentUsage/${MONTH()}`).set({ stitchUnits: 300 });
  log.logs.length = 0;
  assert.equal((await st('adm')).stitch.remaining, 0);
  assert.equal(log.logs.filter((l) => l[0] === 'error' && l[1] === 'studio.stitch.ceiling').length, 1);
  await st('devA');
  assert.equal(log.logs.filter((l) => l[0] === 'error').length, 1, '協力会社の読みでは増えない');
});
