// ライブ営業プレゼンの費用の台帳（PRESENT_LIVE_PLAN §4・§5・§8 U4・§13 DB-B1 / H5 / M6・§14 LOW (a)）。
// npm run test:functions（emulators:exec）からだけ動く。ビルド済みの functions/lib/present/cost.js を Firestore エミュレータで試す。
// 月の鍵は 2040 年以降の月を test ごとに分け、最初にその presentUsage を消す（他のテスト・再実行と混ざらない）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { assertDemoProject, emulatorHostFromEnv } from '../rules/guard.mjs';

const PROJECT = assertDemoProject(process.env.GCLOUD_PROJECT);
emulatorHostFromEnv('FIRESTORE_EMULATOR_HOST');
const freq = createRequire(new URL('../../functions/package.json', import.meta.url));
const { initializeApp, getApps } = freq('firebase-admin/app');
const { getFirestore, Timestamp } = freq('firebase-admin/firestore');
const cost = freq('./lib/present/cost.js');
const { PRESENT_CAPS, presentCallKey, presentVariantTaskKey, presentAnalyzeTaskKey, presentMonthKey } = freq('./lib/ai/shared/presentContract.js');
const {
  createFirestoreLedger,
  chargeOpenInTx,
  parsePresentCostParams,
  presentWorstTokens,
  claudeWorstJpy,
  microUsdToJpy,
  stitchWorstJpyPerCall,
  closeClaudeReservation,
  PRESENT_COST_PARAM_NAMES,
} = cost;

if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();

const PARAMS = { jpyPerUsd: 160, stitchJpyPerScreen: 50 };

function capture() {
  const lines = [];
  const push = (level) => (msg, fields) => lines.push({ level, msg, fields });
  return { lines, logger: { info: push('info'), warn: push('warn'), error: push('error') } };
}

/** JST の yyyy-mm-15 正午の ms（月の鍵は yyyymm） */
const jstMs = (y, m, d = 15, h = 12) => Date.UTC(y, m - 1, d, h - 9);
let monthSeq = 0;
/** test ごとに別の月（2040-01 から）。その月の presentUsage を消してから返す */
async function freshMonth() {
  const i = monthSeq++;
  const y = 2040 + Math.floor(i / 12);
  const m = (i % 12) + 1;
  const ms = jstMs(y, m);
  await db.doc(`presentUsage/${presentMonthKey(ms)}`).delete();
  return { ms, key: presentMonthKey(ms) };
}

async function seedRun(fields = {}) {
  const runId = `r${randomUUID().replace(/-/g, '')}`;
  await db.doc(`presentRuns/${runId}`).set({ by: 'admin-1', state: 'generating', spentJpy: 0, reservedJpy: 0, expireAt: Timestamp.fromMillis(Date.UTC(2099, 0, 1)), ...fields });
  return runId;
}
const run = async (id) => (await db.doc(`presentRuns/${id}`).get()).data();
const usage = async (key) => (await db.doc(`presentUsage/${key}`).get()).data();
const resv = async (id, key) => db.doc(`presentRuns/${id}/presentReservations/${key}`).get();
const key = (id, call = 'claude-analyze', gen = 0) => presentCallKey(presentAnalyzeTaskKey(id, gen), call);

// ---------- params（fail-closed） ----------
test('params: 無い・空・0・負・数でない・指数表記は ok:false と名前、両方正なら ok', () => {
  assert.deepEqual(PRESENT_COST_PARAM_NAMES, { jpyPerUsd: 'PRESENT_JPY_PER_USD', stitchJpyPerScreen: 'PRESENT_STITCH_JPY_PER_SCREEN' });
  assert.deepEqual(parsePresentCostParams({}), { ok: false, invalid: ['PRESENT_JPY_PER_USD', 'PRESENT_STITCH_JPY_PER_SCREEN'] });
  for (const bad of ['', ' ', '0', '-1', 'abc', '1e3', 'NaN', 'Infinity', '160yen', null, undefined, {}]) {
    const r = parsePresentCostParams({ jpyPerUsd: bad, stitchJpyPerScreen: '50' });
    assert.equal(r.ok, false, `jpyPerUsd=${String(bad)}`);
    assert.deepEqual(r.invalid, ['PRESENT_JPY_PER_USD']);
  }
  assert.deepEqual(parsePresentCostParams({ jpyPerUsd: '160', stitchJpyPerScreen: '' }), { ok: false, invalid: ['PRESENT_STITCH_JPY_PER_SCREEN'] });
  assert.deepEqual(parsePresentCostParams({ jpyPerUsd: ' 160 ', stitchJpyPerScreen: '50.5' }), { ok: true, params: { jpyPerUsd: 160, stitchJpyPerScreen: 50.5 } });
});

test('params: emulator で値が無いとき readPresentCostParams は ok:false（既定値なし）', () => {
  if (process.env.PRESENT_JPY_PER_USD || process.env.PRESENT_STITCH_JPY_PER_SCREEN) return; // 値を入れた環境では確かめない
  assert.equal(cost.readPresentCostParams().ok, false);
});

// ---------- 最悪値（§5 DB-M6） ----------
test('worst: 上限文字 × 1 + system + max_tokens を pricing.json（Sonnet $2/$10）で円に（切り上げ）', () => {
  // analyze: in 12,000 + 2,000 / out 2,000 → $0.048 → ¥7.68 → 8
  const t = presentWorstTokens({ capChars: 12_000, systemTokens: 2_000, maxTokens: 2_000 });
  assert.deepEqual(t, { inputTokens: 14_000, outputTokens: 2_000 });
  assert.equal(claudeWorstJpy({ ...t, model: 'claude-sonnet-5-5' }, PARAMS), 8);
  // brief: in 17,000 / out 4,000 → $0.074 → ¥11.84 → 12
  assert.equal(claudeWorstJpy({ inputTokens: 17_000, outputTokens: 4_000, model: 'claude-sonnet-5-5' }, PARAMS), 12);
  assert.throws(() => claudeWorstJpy({ ...t, model: 'unknown-model' }, PARAMS), /pricing\.json/);
  assert.throws(() => presentWorstTokens({ capChars: -1, systemTokens: 0, maxTokens: 0 }));
  assert.equal(microUsdToJpy(1, PARAMS), 1, '1 マイクロドルでも 0 円にしない');
  assert.equal(microUsdToJpy(0, PARAMS), 0);
  assert.equal(stitchWorstJpyPerCall(PARAMS), 50);
});

// ---------- reserve ----------
test('reserve: 予約を作り（monthKey・worstJpy・stitchUnits・open・by・expireAt）run と月の reserved・月の Stitch 単位を足す', async () => {
  const { ms, key: mk } = await freshMonth();
  const runId = await seedRun();
  const ck = key(runId, 'stitch-0');
  const r = await createFirestoreLedger(db, { logger: capture().logger }).reserve({ runId, callKey: ck, worstJpy: 50, stitchUnits: 1, nowMs: ms });
  assert.deepEqual(r, { ok: true, reused: false });
  const d = (await resv(runId, ck)).data();
  assert.deepEqual({ ...d, expireAt: d.expireAt.toMillis() }, { by: 'admin-1', expireAt: Date.UTC(2099, 0, 1), monthKey: mk, worstJpy: 50, stitchUnits: 1, state: 'open', actualJpy: null });
  assert.deepEqual([(await run(runId)).reservedJpy, (await run(runId)).spentJpy], [50, 0]);
  assert.deepEqual(await usage(mk), { reservedJpy: 50, stitchUnits: 1 });
});

test('reserve: run が無い（not-found）・deleting は拒否し、予約も月も書かない（R2 LOW a）', async () => {
  const { ms, key: mk } = await freshMonth();
  const { logger, lines } = capture();
  const ledger = createFirestoreLedger(db, { logger });
  const missing = `r${randomUUID().replace(/-/g, '')}`;
  assert.deepEqual(await ledger.reserve({ runId: missing, callKey: key(missing), worstJpy: 8, stitchUnits: 0, nowMs: ms }), { ok: false, code: 'not-found' });
  assert.equal((await resv(missing, key(missing))).exists, false);
  const del = await seedRun({ state: 'deleting' });
  assert.deepEqual(await ledger.reserve({ runId: del, callKey: key(del), worstJpy: 8, stitchUnits: 0, nowMs: ms }), { ok: false, code: 'deleting' });
  assert.equal((await resv(del, key(del))).exists, false);
  assert.equal((await run(del)).reservedJpy, 0);
  assert.equal(await usage(mk), undefined);
  assert.deepEqual(lines.filter((l) => l.level === 'warn').map((l) => l.fields.code), ['not-found', 'deleting']);
});

test('reserve: run の上限 — spent + reserved + worst が ¥2,000（0.66.0）ちょうどは通し、超えたら cap-run（呼ぶ前に止める）', async () => {
  const { ms } = await freshMonth();
  const ledger = createFirestoreLedger(db, { logger: capture().logger });
  const runId = await seedRun({ spentJpy: 1900, reservedJpy: 50 });
  assert.deepEqual(await ledger.reserve({ runId, callKey: key(runId, 'claude-analyze'), worstJpy: 51, stitchUnits: 0, nowMs: ms }), { ok: false, code: 'cap-run' });
  assert.equal((await resv(runId, key(runId, 'claude-analyze'))).exists, false);
  assert.deepEqual(await ledger.reserve({ runId, callKey: key(runId, 'claude-brief'), worstJpy: 50, stitchUnits: 0, nowMs: ms }), { ok: true, reused: false });
  assert.equal((await run(runId)).reservedJpy, 100);
  assert.equal(PRESENT_CAPS.runJpy, 2000);
});

test('reserve: 月の上限 ¥10,000 を超えるなら cap-month（別の run でも）', async () => {
  const { ms, key: mk } = await freshMonth();
  await db.doc(`presentUsage/${mk}`).set({ spentJpy: 9_980, reservedJpy: 10, stitchUnits: 0 });
  const ledger = createFirestoreLedger(db, { logger: capture().logger });
  const runId = await seedRun();
  assert.deepEqual(await ledger.reserve({ runId, callKey: key(runId), worstJpy: 11, stitchUnits: 0, nowMs: ms }), { ok: false, code: 'cap-month' });
  assert.deepEqual(await ledger.reserve({ runId, callKey: key(runId), worstJpy: 10, stitchUnits: 0, nowMs: ms }), { ok: true, reused: false });
  assert.equal((await usage(mk)).reservedJpy, 20);
  assert.equal(PRESENT_CAPS.monthJpy, 10_000);
});

test('reserve: 月の Stitch 単位 300（poll も 1 単位）を超えるなら cap-stitch-month', async () => {
  const { ms, key: mk } = await freshMonth();
  await db.doc(`presentUsage/${mk}`).set({ spentJpy: 0, reservedJpy: 0, stitchUnits: 299 });
  const ledger = createFirestoreLedger(db, { logger: capture().logger });
  const runId = await seedRun();
  assert.deepEqual(await ledger.reserve({ runId, callKey: key(runId, 'stitch-0'), worstJpy: 0, stitchUnits: 1, nowMs: ms }), { ok: true, reused: false });
  assert.deepEqual(await ledger.reserve({ runId, callKey: key(runId, 'stitch-1'), worstJpy: 0, stitchUnits: 1, nowMs: ms }), { ok: false, code: 'cap-stitch-month' });
  assert.equal((await usage(mk)).stitchUnits, 300);
  assert.equal(PRESENT_CAPS.stitchMonthUnits, 300);
});

test('reserve: 同じ callKey は二重に予約しない（reused:true・warn で鍵を出す）', async () => {
  const { ms, key: mk } = await freshMonth();
  const { logger, lines } = capture();
  const ledger = createFirestoreLedger(db, { logger });
  const runId = await seedRun();
  const ck = key(runId);
  assert.deepEqual(await ledger.reserve({ runId, callKey: ck, worstJpy: 8, stitchUnits: 0, nowMs: ms }), { ok: true, reused: false });
  assert.deepEqual(await ledger.reserve({ runId, callKey: ck, worstJpy: 8, stitchUnits: 0, nowMs: ms }), { ok: true, reused: true });
  assert.equal((await run(runId)).reservedJpy, 8);
  assert.equal((await usage(mk)).reservedJpy, 8);
  const w = lines.find((l) => l.msg === 'present.ledger.reused');
  assert.equal(w.level, 'warn');
  assert.equal(w.fields.callKey, ck);
});

test('reserve: 同じ callKey の予約が settled / charged なら使い回さず bad-state（二重に呼ばない・円は動かない。SEC-LOW4）', async () => {
  const { ms, key: mk } = await freshMonth();
  const { logger, lines } = capture();
  const ledger = createFirestoreLedger(db, { logger });
  const runId = await seedRun();
  const [a, b] = [key(runId, 'claude-analyze'), key(runId, 'claude-brief')];
  for (const ck of [a, b]) await ledger.reserve({ runId, callKey: ck, worstJpy: 8, stitchUnits: 0, nowMs: ms });
  await ledger.settle({ runId, callKey: a, actualJpy: 3 });
  await ledger.chargeWorst({ runId, callKey: b });
  for (const ck of [a, b]) assert.deepEqual(await ledger.reserve({ runId, callKey: ck, worstJpy: 8, stitchUnits: 0, nowMs: ms }), { ok: false, code: 'bad-state' });
  assert.deepEqual([(await run(runId)).reservedJpy, (await run(runId)).spentJpy], [0, 11]);
  assert.deepEqual(await usage(mk), { reservedJpy: 0, spentJpy: 11, stitchUnits: 0 });
  const w = lines.filter((l) => l.msg === 'present.ledger.refused');
  assert.deepEqual(w.map((l) => [l.level, l.fields.code, l.fields.state]), [['warn', 'bad-state', 'settled'], ['warn', 'bad-state', 'charged']]);
});

test('reserve: 予約の expireAt は run の Timestamp のまま（TTL の型）', async () => {
  const { ms } = await freshMonth();
  const runId = await seedRun();
  const ck = key(runId, 'claude-check');
  await createFirestoreLedger(db, { logger: capture().logger }).reserve({ runId, callKey: ck, worstJpy: 1, stitchUnits: 0, nowMs: ms });
  assert.ok((await resv(runId, ck)).data().expireAt instanceof Timestamp);
});

test('reserve: 形の不正（小数の円・負・/ を含む鍵）は throw（書かない）', async () => {
  const { ms } = await freshMonth();
  const ledger = createFirestoreLedger(db, { logger: capture().logger });
  const runId = await seedRun();
  await assert.rejects(ledger.reserve({ runId, callKey: key(runId), worstJpy: 1.5, stitchUnits: 0, nowMs: ms }));
  await assert.rejects(ledger.reserve({ runId, callKey: key(runId), worstJpy: -1, stitchUnits: 0, nowMs: ms }));
  await assert.rejects(ledger.reserve({ runId, callKey: 'a/b', worstJpy: 1, stitchUnits: 0, nowMs: ms }));
  assert.equal((await run(runId)).reservedJpy, 0);
});

// ---------- 同時 ----------
test('同時: 同じ run へ ¥300 を 8 本同時に予約 → ちょうど 6 本だけ通り、reserved は 1,800（上限 ¥2,000 を超えない）', async () => {
  const { ms, key: mk } = await freshMonth();
  const ledger = createFirestoreLedger(db, { logger: capture().logger });
  const runId = await seedRun();
  const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => ledger.reserve({ runId, callKey: key(runId, `stitch-${i}`), worstJpy: 300, stitchUnits: 1, nowMs: ms })));
  assert.equal(rs.filter((r) => r.ok).length, 6);
  assert.ok(rs.filter((r) => !r.ok).every((r) => r.code === 'cap-run'));
  assert.equal((await run(runId)).reservedJpy, 1800);
  assert.deepEqual(await usage(mk), { reservedJpy: 1800, stitchUnits: 6 });
});

test('同時: 月の残り ¥300 に 5 つの run から ¥100 を同時に → 3 本だけ通る', async () => {
  const { ms, key: mk } = await freshMonth();
  await db.doc(`presentUsage/${mk}`).set({ spentJpy: 9_700, reservedJpy: 0, stitchUnits: 0 });
  const ledger = createFirestoreLedger(db, { logger: capture().logger });
  const runs = await Promise.all(Array.from({ length: 5 }, () => seedRun()));
  const rs = await Promise.all(runs.map((runId) => ledger.reserve({ runId, callKey: key(runId), worstJpy: 100, stitchUnits: 0, nowMs: ms })));
  assert.equal(rs.filter((r) => r.ok).length, 3);
  assert.ok(rs.filter((r) => !r.ok).every((r) => r.code === 'cap-month'));
  assert.equal((await usage(mk)).reservedJpy, 300);
});

// ---------- settle / chargeWorst / release ----------
test('settle: 実費（最悪値より低い）で精算 → reserved を戻して spent に実費。2 回目は何もしない（warn）', async () => {
  const { ms, key: mk } = await freshMonth();
  const { logger, lines } = capture();
  const ledger = createFirestoreLedger(db, { logger });
  const runId = await seedRun();
  const ck = key(runId);
  await ledger.reserve({ runId, callKey: ck, worstJpy: 37, stitchUnits: 0, nowMs: ms });
  await ledger.settle({ runId, callKey: ck, actualJpy: 7.2 });
  assert.deepEqual([(await run(runId)).reservedJpy, (await run(runId)).spentJpy], [0, 8]);
  assert.deepEqual(await usage(mk), { reservedJpy: 0, spentJpy: 8, stitchUnits: 0 });
  assert.deepEqual([(await resv(runId, ck)).data().state, (await resv(runId, ck)).data().actualJpy], ['settled', 8]);
  await ledger.settle({ runId, callKey: ck, actualJpy: 1 });
  await ledger.chargeWorst({ runId, callKey: ck });
  assert.equal((await run(runId)).spentJpy, 8);
  assert.equal(lines.filter((l) => l.msg === 'present.ledger.noop' && l.level === 'warn').length, 2);
});

test('settle: 実費が NaN・負なら最悪値（過小に数えない）', async () => {
  const { ms } = await freshMonth();
  const ledger = createFirestoreLedger(db, { logger: capture().logger });
  const runId = await seedRun();
  await ledger.reserve({ runId, callKey: key(runId), worstJpy: 37, stitchUnits: 0, nowMs: ms });
  await ledger.settle({ runId, callKey: key(runId), actualJpy: Number.NaN });
  assert.equal((await run(runId)).spentJpy, 37);
});

test('chargeWorst（送信後の失敗・タイムアウト）は最悪値で計上 / release（送信前の失敗）は予約を消し、円と Stitch 単位を戻す', async () => {
  const { ms, key: mk } = await freshMonth();
  const ledger = createFirestoreLedger(db, { logger: capture().logger });
  const runId = await seedRun();
  await ledger.reserve({ runId, callKey: key(runId, 'stitch-0'), worstJpy: 50, stitchUnits: 1, nowMs: ms });
  await ledger.reserve({ runId, callKey: key(runId, 'stitch-1'), worstJpy: 50, stitchUnits: 1, nowMs: ms });
  await ledger.chargeWorst({ runId, callKey: key(runId, 'stitch-0') });
  await ledger.release({ runId, callKey: key(runId, 'stitch-1') });
  assert.equal((await resv(runId, key(runId, 'stitch-0'))).data().state, 'charged');
  assert.equal((await resv(runId, key(runId, 'stitch-1'))).exists, false);
  assert.deepEqual([(await run(runId)).reservedJpy, (await run(runId)).spentJpy], [0, 50]);
  assert.deepEqual(await usage(mk), { reservedJpy: 0, spentJpy: 50, stitchUnits: 1 });
});

test('月の境目: 11 月末（JST）に予約・12 月に精算 → 11 月の月へ計上し、12 月は触らない', async () => {
  const ledger = createFirestoreLedger(db, { logger: capture().logger });
  const nov = jstMs(2045, 11, 30, 23); // JST 2045-11-30 23:00
  const dec = jstMs(2045, 12, 1, 0);
  assert.deepEqual([presentMonthKey(nov), presentMonthKey(dec)], ['204511', '204512']);
  await db.doc('presentUsage/204511').delete();
  await db.doc('presentUsage/204512').delete();
  const runId = await seedRun();
  await ledger.reserve({ runId, callKey: key(runId), worstJpy: 37, stitchUnits: 0, nowMs: nov });
  await ledger.settle({ runId, callKey: key(runId), actualJpy: 9 }); // 精算は時刻を受け取らない＝予約の monthKey
  assert.equal((await resv(runId, key(runId))).data().monthKey, '204511');
  assert.deepEqual(await usage('204511'), { reservedJpy: 0, spentJpy: 9, stitchUnits: 0 });
  assert.equal(await usage('204512'), undefined);
});

// ---------- Claude の結果で閉じる ----------
test('closeClaudeReservation: 成功 → 実費、送信後の失敗・timeout → 最悪値、送信前の失敗 → 戻す', async () => {
  const { ms } = await freshMonth();
  const ledger = createFirestoreLedger(db, { logger: capture().logger });
  const runId = await seedRun();
  const ks = ['claude-analyze', 'claude-brief', 'claude-check'].map((c) => ({ runId, callKey: key(runId, c) }));
  const kt = { runId, callKey: presentCallKey(presentAnalyzeTaskKey(runId, 1), 'claude-analyze') };
  for (const k of [...ks, kt]) await ledger.reserve({ ...k, worstJpy: 20, stitchUnits: 0, nowMs: ms });
  await closeClaudeReservation(ledger, ks[0], { ok: true, value: [], usage: { inputTokens: 1, outputTokens: 1 }, costMicroUsd: 30_000, durationMs: 1 }, PARAMS); // $0.03 → ¥4.8 → 5
  await closeClaudeReservation(ledger, ks[1], { ok: false, code: 'brief-failed', sent: true, httpStatus: 500, durationMs: 1 }, PARAMS);
  await closeClaudeReservation(ledger, ks[2], { ok: false, code: 'check-failed', sent: false, httpStatus: null, durationMs: 1 }, PARAMS);
  await closeClaudeReservation(ledger, kt, { ok: false, code: 'ai-timeout', sent: true, httpStatus: null, durationMs: 1 }, PARAMS);
  assert.deepEqual((await resv(runId, ks[0].callKey)).data().actualJpy, 5);
  assert.equal((await resv(runId, ks[1].callKey)).data().state, 'charged');
  assert.equal((await resv(runId, ks[2].callKey)).exists, false);
  assert.equal((await resv(runId, kt.callKey)).data().actualJpy, 20);
  assert.deepEqual([(await run(runId)).reservedJpy, (await run(runId)).spentJpy], [0, 45]);
});

test('closeClaudeReservation: 円換算は関数でも渡せる（worker の PresentPricing と同じ経路。不正な実費は最悪値）', async () => {
  const { ms } = await freshMonth();
  const ledger = createFirestoreLedger(db, { logger: capture().logger });
  const runId = await seedRun();
  const [a, b] = [key(runId, 'claude-analyze'), key(runId, 'claude-brief')].map((callKey) => ({ runId, callKey }));
  for (const k of [a, b]) await ledger.reserve({ ...k, worstJpy: 20, stitchUnits: 0, nowMs: ms });
  await closeClaudeReservation(ledger, a, { ok: true, value: [], usage: { inputTokens: 1, outputTokens: 1 }, costMicroUsd: 1, durationMs: 1 }, () => 7);
  await closeClaudeReservation(ledger, b, { ok: true, value: [], usage: { inputTokens: 1, outputTokens: 1 }, costMicroUsd: -1, durationMs: 1 }, () => 7);
  assert.equal((await resv(runId, a.callKey)).data().actualJpy, 7);
  assert.equal((await resv(runId, b.callKey)).data().actualJpy, 20);
});

// ---------- 削除・lease 切れ（DB-B1・H5） ----------
test('削除の途中: 1 つの tx で deleting + open の予約を最悪値で計上 → 月の reserved は 0、その後の settle / reserve は何もしない', async () => {
  const { ms, key: mk } = await freshMonth();
  const { logger, lines } = capture();
  const ledger = createFirestoreLedger(db, { logger });
  const runId = await seedRun();
  await ledger.reserve({ runId, callKey: key(runId, 'claude-check'), worstJpy: 6, stitchUnits: 0, nowMs: ms });
  await ledger.reserve({ runId, callKey: key(runId, 'stitch-0'), worstJpy: 50, stitchUnits: 1, nowMs: ms });
  await ledger.reserve({ runId, callKey: key(runId, 'claude-analyze'), worstJpy: 8, stitchUnits: 0, nowMs: ms });
  await ledger.settle({ runId, callKey: key(runId, 'claude-analyze'), actualJpy: 3 });
  // U5 delete.ts の tx1 の形（自分の読み取り → chargeOpenInTx → 自分の書き込み）
  const runRef = db.doc(`presentRuns/${runId}`);
  const n = await db.runTransaction(async (tx) => {
    await tx.get(runRef);
    const c = await chargeOpenInTx(tx, db, runId);
    tx.update(runRef, { state: 'deleting' });
    return c;
  });
  assert.equal(n, 2);
  assert.deepEqual(await usage(mk), { reservedJpy: 0, spentJpy: 59, stitchUnits: 1 });
  assert.deepEqual([(await run(runId)).reservedJpy, (await run(runId)).spentJpy, (await run(runId)).state], [0, 59, 'deleting']);
  // 削除中に worker が精算しても返金しない・新しい予約は拒否
  await ledger.settle({ runId, callKey: key(runId, 'stitch-0'), actualJpy: 0 });
  assert.deepEqual(await ledger.reserve({ runId, callKey: key(runId, 'stitch-1'), worstJpy: 50, stitchUnits: 1, nowMs: ms }), { ok: false, code: 'deleting' });
  // recursiveDelete の後: settle / chargeWorst / release / chargeOpen は何もしない、reserve は not-found
  await db.recursiveDelete(runRef);
  await ledger.settle({ runId, callKey: key(runId, 'claude-check'), actualJpy: 1 });
  await ledger.chargeWorst({ runId, callKey: key(runId, 'claude-check') });
  await ledger.release({ runId, callKey: key(runId, 'stitch-0') });
  assert.equal(await ledger.chargeOpen(runId), 0);
  assert.deepEqual(await ledger.reserve({ runId, callKey: key(runId, 'stitch-2'), worstJpy: 50, stitchUnits: 1, nowMs: ms }), { ok: false, code: 'not-found' });
  assert.deepEqual(await usage(mk), { reservedJpy: 0, spentJpy: 59, stitchUnits: 1 });
  assert.equal((await db.doc(`presentRuns/${runId}`).get()).exists, false, 'settle が run を作り直さない');
  assert.ok(lines.filter((l) => l.msg === 'present.ledger.noop').length >= 4);
});

test('lease 切れ: chargeOpen(runId, {taskKey}) はそのタスクの open だけを最悪値に（他の案・閉じた予約は触らない）。省略は全部', async () => {
  const { ms, key: mk } = await freshMonth();
  const ledger = createFirestoreLedger(db, { logger: capture().logger });
  const runId = await seedRun();
  const v0 = presentVariantTaskKey(runId, 0, 1);
  const v1 = presentVariantTaskKey(runId, 1, 1);
  const v0b = presentVariantTaskKey(runId, 0, 10); // 接頭辞が似ている別の試行（v0:1 と混ざらない）
  const k = (t, c) => presentCallKey(t, c);
  for (const [t, c, w] of [[v0, 'stitch-0', 50], [v0, 'claude-check', 6], [v1, 'stitch-0', 50], [v0b, 'stitch-0', 50]]) {
    await ledger.reserve({ runId, callKey: k(t, c), worstJpy: w, stitchUnits: c.startsWith('stitch') ? 1 : 0, nowMs: ms });
  }
  assert.equal(await ledger.chargeOpen(runId, { taskKey: v0 }), 2);
  assert.equal((await resv(runId, k(v1, 'stitch-0'))).data().state, 'open');
  assert.equal((await resv(runId, k(v0b, 'stitch-0'))).data().state, 'open');
  assert.deepEqual([(await run(runId)).reservedJpy, (await run(runId)).spentJpy], [100, 56]);
  assert.equal(await ledger.chargeOpen(runId), 2);
  assert.equal(await ledger.chargeOpen(runId), 0, '2 回目は 0 件');
  assert.deepEqual(await usage(mk), { reservedJpy: 0, spentJpy: 156, stitchUnits: 3 });
});

// ---------- 0.61.0 アートディレクション（PLAN_0.61.0_ART_DIRECTION §9・T-T-4・AC-6） ----------
const { livePricing } = freq('./lib/present/task.js');
const { createClaudeAdapter } = freq('./lib/present/claude.js');

test('T-T-4: run の最悪値（brief + art + check×3 + Stitch 9 単位。analyze は 2026-12-08 廃止）< ¥1,000・art は artWorstCase の無いアダプタでは値段が無い（throw）', () => {
  const real = createClaudeAdapter({ client: { create: async () => { throw new Error('no network in tests'); } } });
  // Unit P の artWorstCase があればそれを、無ければ計画 §9 の最悪値（入力 12,000 + 4,000 + 1,500 + system 3,000・出力 2,500）
  const artWorst = real.artWorstCase ? real.artWorstCase() : { inputTokens: 20_500, outputTokens: 2_500, model: 'claude-sonnet-5-5' };
  const adapter = { ...real, worstCase: real.worstCase, artWorstCase: () => artWorst };
  const p = livePricing(adapter, PARAMS);
  const art = p.claudeWorstJpy('art');
  assert.equal(art, claudeWorstJpy(artWorst, PARAMS));
  assert.ok(art > 0 && art <= 15, `art の最悪値 ¥${art}（§9 ≈ ¥11）`);
  const total = p.claudeWorstJpy('brief') + art + 3 * p.claudeWorstJpy('check') + 9 * p.stitchJpyPerCall();
  assert.ok(total < PRESENT_CAPS.runJpy, `run の最悪値 ¥${total} < ¥${PRESENT_CAPS.runJpy}`);
  // 0.66.0: device=both はスマホ 3 案の Stitch（9 単位。Claude チェックなし）が増える。それでも上限 ¥2,000 の内側
  const both = total + 9 * p.stitchJpyPerCall();
  assert.ok(both < PRESENT_CAPS.runJpy, `both の最悪値 ¥${both} < ¥${PRESENT_CAPS.runJpy}`);
  const noArt = livePricing({ ...real, artWorstCase: undefined }, PARAMS);
  assert.throws(() => noArt.claudeWorstJpy('art'), /art-not-priced/);
  assert.equal(noArt.claudeWorstJpy('brief'), p.claudeWorstJpy('brief'), '他の呼び出しの値段は変わらない');
});
