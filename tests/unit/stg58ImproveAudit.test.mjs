// U-C 監査修正（security audit APPROVED WITH CONDITIONS）の回帰。インメモリの Firestore 代役で request / task / share を直接動かす（エミュレータ不要）。
// H: 共有は mode==='on' のときだけ ai を写す ／ M1: 置き換え・lease 切れで予約を戻す ／ M2: AI 後の例外でも費用を足す ／ L1: 認可が先 ／ L2: lease 延長は TX ／ L3: AI 後の fenced は数えを戻さない
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { FieldValue, Timestamp } = createRequire(new URL('../../functions/package.json', import.meta.url))('firebase-admin/firestore');

const { handleRequestDiagnosis } = await import('../../functions/src/diagnosis/request.ts');
const { handleDiagnosisTask } = await import('../../functions/src/diagnosis/task.ts');
const { handleShareDiagnosis } = await import('../../functions/src/diagnosis/share.ts');
const { buildReportCopy } = await import('../../functions/src/diagnosis/report.ts');

// ---------- 代役 ----------
const isDelete = (v) => v && typeof v === 'object' && v.methodName === FieldValue.delete().methodName;
const plain = (v) => v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
const clone = (v) => (Array.isArray(v) ? v.map(clone) : plain(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)])) : v);
function applyUpdate(base, patch) {
  const out = clone(base ?? {});
  for (const [k, v] of Object.entries(patch)) {
    const parts = k.split('.');
    let o = out;
    for (const p of parts.slice(0, -1)) o = o[p] = plain(o[p]) ? o[p] : {};
    const last = parts.at(-1);
    if (isDelete(v)) delete o[last]; else o[last] = clone(v);
  }
  return out;
}
function makeDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, clone(v)]));
  const hooks = { failTx: null, txCount: 0 };
  const snap = (path) => ({ exists: store.has(path), data: () => (store.has(path) ? clone(store.get(path)) : undefined) });
  const ref = (path) => ({
    path,
    get: async () => snap(path),
    update: async (p) => { if (!store.has(path)) throw new Error('no doc'); store.set(path, applyUpdate(store.get(path), p)); },
    set: async (d) => { store.set(path, clone(d)); },
  });
  const db = {
    store, hooks,
    doc: ref,
    getAll: async (...refs) => refs.map((r) => snap(r.path)),
    collection: () => { const q = { where: () => q, limit: () => q, get: async () => ({ docs: [] }) }; return q; },
    runTransaction: async (fn) => {
      hooks.txCount += 1;
      const writes = [];
      let wrote = false;
      const tx = {
        get: async (r) => { assert.ok(!wrote, `読み取りが書き込みの後（${r.path}）`); return snap(r.path); },
        set: (r, d) => { wrote = true; writes.push(() => store.set(r.path, clone(d))); },
        create: (r, d) => { wrote = true; writes.push(() => { assert.ok(!store.has(r.path), 'create: 既にある'); store.set(r.path, clone(d)); }); },
        update: (r, p) => { wrote = true; writes.push(() => { assert.ok(store.has(r.path), `update: ${r.path} が無い`); store.set(r.path, applyUpdate(store.get(r.path), p)); }); },
      };
      const res = await fn(tx);
      if (hooks.failTx && hooks.failTx(hooks.txCount)) throw new Error('boom');
      writes.forEach((w) => w());
      return res;
    },
  };
  return db;
}

const T = Date.parse('2026-06-02T10:00:00+09:00');
const A = '0b7c2a4e-1f3d-4c5b-9a8e-6d7f8091a2b3';
const B = '1c8d3b5f-2a4e-4d6c-8b9f-7e8091a2b3c4';
const auth = (uid) => ({ uid, token: { email: `${uid}@x.example`, email_verified: true } });
const acct = (role) => ({ status: 'active', email: `${role}@x.example`, role, name: `n-${role}` });
const seed = (over = {}) => ({
  'accounts/devA': { status: 'active', email: 'devA@x.example', role: 'developer', name: '開発' },
  'accounts/adm': { status: 'active', email: 'adm@x.example', role: 'admin', name: '管理' },
  'accounts/cli': { status: 'active', email: 'cli@x.example', role: 'client', name: '客' },
  'projects/p1': { memberUids: ['devA'], archived: false, requirements: { status: 'approved' }, design: { status: 'approved' }, quality: { status: 'completed', done: 1, total: 1 }, siteUrl: 'https://example.invalid/', operation: { acceptedAt: '2026-01-31T16:00:00.000Z', reviewCount: 0, diagnosis: { count: 0, lastCycle: 0 } } },
  ...over,
});
const mkLog = () => { const logs = []; const f = (l) => (m, x) => logs.push([l, m, x]); return { logs, info: f('info'), warn: f('warn'), error: f('error') }; };
const reqDeps = (db, log, mode) => ({ db, now: () => T, log, mode: () => mode, enqueue: async () => {} });
const request = (db, log, uid, mode, requestId = A) => handleRequestDiagnosis({ auth: uid ? auth(uid) : null, data: { projectId: 'p1', requestId } }, reqDeps(db, log, mode));
const SITE = { ok: true, pages: [{ pageKey: 'p0', path: '/', title: 't', text: 'ようこそ。当院は歯科医院です。ご予約はお電話からどうぞ。診療時間は九時から十八時までです。'.repeat(30) }], ruleResults: [{ id: 'R-S1', ok: true, display: '24字' }], targetUrls: ['https://example.invalid/'], topText: 'ようこそ。当院は歯科医院です。ご予約はお電話からどうぞ。診療時間は九時から十八時までです。'.repeat(30) };
const GEN_OK = { ok: true, result: { summary: 's', items: [], findings: [], proposals: [], flags: [] }, usage: { costMicroUsd: 1234 }, durationMs: 1 };
const generator = (impl) => ({ model: 'm', config: { promptVersion: 'PRM-DIAG@1' }, generateDiagnosis: impl });
const taskDeps = (db, log, o = {}) => ({ db, now: () => T, log, mode: () => 'on', apiKey: () => 'k', createGenerator: () => generator(async () => GEN_OK), collect: async () => SITE, ...o });
const aiDoc = (db) => db.store.get('projects/p1/aiDrafts/diagnosis');
const usage = (db) => db.store.get('aiUsage/202606');
const dUsage = (db) => db.store.get('aiDiagnosisUsage/202606');

// ---------- H ----------
const DIAG = {
  id: 'd1-1', cycle: 1, seq: 1, at: 'x', checks: [{ id: 'R-S1', ok: true, display: '24字' }], basic: { passed: 1, total: 1 }, shared: false,
  ai: { score: 61, categories: [], findings: [{ id: 'f1', title: 'T', detail: 'D', priority: 'high' }], proposals: [], summary: 'S' },
};
test('H: buildReportCopy は includeAi が true のときだけ ai を写す（既定は写さない）', () => {
  assert.equal(buildReportCopy(DIAG, { sharedAt: 'now' }).ai, undefined);
  assert.equal(buildReportCopy(DIAG, { sharedAt: 'now', includeAi: false }).ai, undefined);
  assert.equal(buildReportCopy(DIAG, { sharedAt: 'now', includeAi: true }).ai.findings[0].id, 'f1');
  assert.equal(buildReportCopy(DIAG, { sharedAt: 'now' }).checks.length, 1);
});
for (const [mode, expectAi] of [['internal', false], ['off', false], ['on', true], [undefined, false], ['ON', false]]) {
  test(`H: shareDiagnosis mode=${mode} -> reports に ai が${expectAi ? '入る' : '入らない（基本チェックだけで共有は成立し、warn が残る）'}`, async () => {
    const db = makeDb(seed({ 'projects/p1/diagnoses/d1-1': DIAG }));
    const log = mkLog();
    const r = await handleShareDiagnosis({ auth: auth('devA'), data: { projectId: 'p1', diagnosisId: 'd1-1' } }, { db, now: () => T, log, mode: () => mode });
    assert.equal(r.state, 'shared');
    const rep = db.store.get('projects/p1/reports/d1-1');
    assert.equal('ai' in rep, expectAi);
    assert.equal(rep.checks.length, 1);
    assert.equal(log.logs.some(([l, m, x]) => l === 'warn' && x.status === 'ai_stripped'), !expectAi);
  });
}

// ---------- L1 ----------
test('L1: 権限の無い人には archived・requestId の有無を教えない（認可が先）', async () => {
  const log = mkLog();
  const db = makeDb(seed({ 'projects/p1': { ...seed()['projects/p1'], archived: true } }));
  for (const uid of ['cli']) await assert.rejects(request(db, log, uid, 'off'), (e) => e.code === 'permission-denied');
  await assert.rejects(request(db, log, 'adm', 'off'), (e) => e.code === 'failed-precondition');
  const db2 = makeDb(seed({ 'projects/p1/aiDrafts/diagnosis': { job: { state: 'running', requestId: A, leaseUntil: Timestamp.fromMillis(T + 1e6) } } }));
  await assert.rejects(request(db2, log, 'cli', 'off'), (e) => e.code === 'permission-denied');
  assert.equal((await request(db2, log, 'devA', 'off')).state, 'running');
});

// ---------- M1（置き換え側の返金）----------
test('M1: lease 切れの job を別の requestId が置き換えるとき、置き換えられた予約（回・aiUsage・aiDiagnosisUsage）を戻す', async () => {
  const db = makeDb(seed());
  const log = mkLog();
  assert.equal((await request(db, log, 'devA', 'on', A)).state, 'queued');
  assert.deepEqual([aiDoc(db).quota.cycleCount, usage(db).count, dUsage(db).count], [1, 1, 1]);
  // A の worker が lease 内に終わらなかった（lease 切れ）
  db.store.get('projects/p1/aiDrafts/diagnosis').job.leaseUntil = Timestamp.fromMillis(T - 1);
  assert.equal((await request(db, log, 'devA', 'on', B)).state, 'queued');
  assert.deepEqual([aiDoc(db).quota.cycleCount, usage(db).count, dUsage(db).count], [1, 1, 1], 'A を戻して B を数える＝合計は 1 のまま（二重に数えない）');
  assert.equal(aiDoc(db).job.requestId, B);
  assert.ok(log.logs.some(([l, , x]) => l === 'warn' && x.status === 'superseded_refund'));
});
test('M1: A の worker が置き換え後に結果を捨てるとき、B の job には触らず数えも戻さない（二重返金しない）', async () => {
  const db = makeDb(seed());
  const log = mkLog();
  await request(db, log, 'devA', 'on', A);
  const collect = async () => {
    db.store.get('projects/p1/aiDrafts/diagnosis').job.leaseUntil = Timestamp.fromMillis(T - 1);
    await request(db, log, 'devA', 'on', B);
    return SITE;
  };
  const out = await handleDiagnosisTask({ projectId: 'p1', requestId: A }, taskDeps(db, log, { collect, createGenerator: () => { throw new Error('no AI'); }, mode: () => 'off' }));
  assert.equal(out, 'fenced');
  assert.equal(aiDoc(db).job.requestId, B);
  assert.equal(aiDoc(db).job.state, 'running');
  assert.deepEqual([aiDoc(db).quota.cycleCount, usage(db).count, dUsage(db).count], [1, 1, 1]);
});
test('M1: 自分の job が lease 切れのまま終わるとき（AI 呼び出し前）、job を idle にし予約を戻す', async () => {
  const db = makeDb(seed());
  const log = mkLog();
  await request(db, log, 'devA', 'on', A);
  const collect = async () => { db.store.get('projects/p1/aiDrafts/diagnosis').job.leaseUntil = Timestamp.fromMillis(T - 1); return SITE; };
  const out = await handleDiagnosisTask({ projectId: 'p1', requestId: A }, taskDeps(db, log, { collect, mode: () => 'off' }));
  assert.equal(out, 'fenced');
  assert.equal(aiDoc(db).job.state, 'idle');
  assert.deepEqual([aiDoc(db).quota.cycleCount, usage(db).count, dUsage(db).count], [0, 0, 0]);
  assert.equal(db.store.has('projects/p1/diagnoses/d1-1'), false);
});

// ---------- L3 ----------
test('L3: AI を呼んだ後に lease 切れで fenced: 数えは戻さず費用だけ足し、job は idle', async () => {
  const db = makeDb(seed());
  const log = mkLog();
  await request(db, log, 'devA', 'on', A);
  const gen = generator(async () => { db.store.get('projects/p1/aiDrafts/diagnosis').job.leaseUntil = Timestamp.fromMillis(T - 1); return GEN_OK; });
  const out = await handleDiagnosisTask({ projectId: 'p1', requestId: A }, taskDeps(db, log, { createGenerator: () => gen }));
  assert.equal(out, 'fenced');
  assert.equal(aiDoc(db).job.state, 'idle');
  assert.deepEqual([aiDoc(db).quota.cycleCount, usage(db).count, dUsage(db).count], [1, 1, 1]);
  assert.deepEqual([usage(db).costMicroUsd, dUsage(db).costMicroUsd], [1234, 1234]);
});

// ---------- M2 ----------
test('M2: AI を呼んだ後の例外でも費用を足す（数えは戻さない・job は failed/idle）', async () => {
  const db = makeDb(seed());
  const log = mkLog();
  await request(db, log, 'devA', 'on', A);
  db.hooks.txCount = 0;
  // 1 回目の TX は lease 延長、2 回目が最後の TX。2 回目だけ失敗させる
  db.hooks.failTx = (n) => n === 2;
  const out = await handleDiagnosisTask({ projectId: 'p1', requestId: A }, taskDeps(db, log));
  assert.equal(out, 'failed');
  assert.equal(aiDoc(db).state, 'failed');
  assert.equal(aiDoc(db).job.state, 'idle');
  assert.deepEqual([aiDoc(db).quota.cycleCount, usage(db).count, dUsage(db).count], [1, 1, 1]);
  assert.deepEqual([usage(db).costMicroUsd, dUsage(db).costMicroUsd], [1234, 1234]);
  assert.ok(log.logs.some(([l, , x]) => l === 'error' && x.status === 'error'));
});

// ---------- L2 ----------
test('L2: lease 延長は TX の中（置き換えられた job には書かない）。job の二重 get が無い', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../../functions/src/diagnosis/task.ts', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/aiRef\.update\(\s*\{\s*'job\.leaseUntil'/.test(src), 'TX 外の lease 更新が残っている');
  assert.equal((src.match(/await aiRef\.get\(\)/g) ?? []).length, 1);
  assert.match(src, /tx\.update\(aiRef, \{ 'job\.leaseUntil'/);
});
