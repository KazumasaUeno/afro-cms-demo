// requestDesignCopy の本体 handleRequestDesignCopy（functions/src/ai/designRequest.ts。LIVE_DESIGN_AI.md §4・§7・DATA §2.6・§3.1・IMPL_PLAN §4 U-F2）。
// npm run test:functions（emulators:exec）からだけ動く。Admin SDK（Firestore エミュレータ）で直接呼ぶ。enqueue は Stub（Cloud Tasks・Anthropic に触らない）。
// 対応: sec H-1 の認可行列（DT-01/DT-02）・DS-2（主体・archived）・DS-8（前提）・DS-10（入力）・DS-12（同じ requestId・作り直しの確認）・DS-18（上限の名前空間）・DS-22（ログ）・AC-20
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  auth, db, EDITOR_ALLOW, EDITOR_DENY, freq, fullAnswers, get, makeLog, racing, rejects, reset, seed, T, Timestamp,
} from './design-fixture.mjs';

const { handleRequestDesignCopy, parseDesignRequestInput } = freq('./lib/ai/designRequest.js');
const { designConfigKey } = freq('./lib/ai/generateDesignCopy.js');
const { configHash } = freq('./lib/ai/shared/answersHash.js');
const { AI_LEASE } = freq('./lib/ai/limits.js');

const DAY = '2026-11-29';
const RID = '3a1f7c2e-5b4d-4e6f-8a9b-0c1d2e3f4a5b';
const RID2 = '4b2e8d3f-6c5e-4f70-9bac-1d2e3f4a5b6c';
const AI = 'projects/p1/aiDrafts/design';
const INTERNAL = 'projects/p1/design/internal';
const REQ = 'projects/p1/design/requirements';
const USAGE = 'aiUsage/202611';
const CANARY = 'CANARY-DSGN-REQ-3e7a';
const ON = { mode: 'on', allowlist: [] };

let clock;
let enqueued;
let enqueueImpl;
let log;
const deps = (o = {}) => ({
  db, now: () => clock, log: log.logger, flags: () => ON,
  configHash: () => configHash(designConfigKey()),
  enqueue: async (t) => { enqueued.push(t); if (enqueueImpl) await enqueueImpl(t); },
  ...o,
});
const call = (uid, data = {}, o = {}) =>
  handleRequestDesignCopy({ auth: uid ? auth(uid, o.auth) : null, data: { projectId: 'p1', requestId: RID, ...data } }, deps(o.deps));
const reason = (r, extra = {}) => rejects('failed-precondition', { reason: r, ...extra });

async function setup(o = {}) {
  await reset();
  await seed(o);
  await db.doc(REQ).set({ schemaVersion: 1, answers: { ...fullAnswers(), 'q-design-ref': CANARY }, editSeq: 3 });
}

beforeEach(async () => {
  clock = T; enqueued = []; enqueueImpl = null; log = makeLog();
  await setup();
});

const nothingWritten = async () => {
  assert.equal(await get(AI), undefined, 'aiDrafts/design を書かない');
  assert.equal(await get(USAGE), undefined, '上限に数えない');
  assert.equal(enqueued.length, 0, '積まない');
};

// ---------- 入力（DS-10・strictInput） ----------
test('strictInput unknown keys / requestId not UUID v4 → invalid-argument（details に入力の値を入れない）', () => {
  assert.deepEqual(parseDesignRequestInput({ projectId: 'p1', requestId: RID.toUpperCase() }), { projectId: 'p1', requestId: RID, regenerate: false, replaceCopy: false, confirmReplace: false });
  assert.equal(parseDesignRequestInput({ projectId: 'p1', requestId: RID, regenerate: true, replaceCopy: true, confirmReplace: true }).confirmReplace, true);
  const bad = [
    [null, 'input'], [[], 'input'], [{ requestId: RID }, 'input'], [{ projectId: 'p1' }, 'input'],
    [{ projectId: 'p1', requestId: RID, copy: {} }, 'input'],
    [{ projectId: 'p1', requestId: RID, designId: 'minimal' }, 'input'],
    [{ projectId: 'p1', requestId: RID, accent: '#000000' }, 'input'],
    [{ projectId: 'p/1', requestId: RID }, 'projectId'],
    [{ projectId: 'p1', requestId: 'not-a-uuid' }, 'requestId'],
    [{ projectId: 'p1', requestId: '3a1f7c2e-5b4d-1e6f-8a9b-0c1d2e3f4a5b' }, 'requestId'],
    [{ projectId: 'p1', requestId: 42 }, 'requestId'],
    [{ projectId: 'p1', requestId: RID, regenerate: 'true' }, 'regenerate'],
    [{ projectId: 'p1', requestId: RID, replaceCopy: 1 }, 'replaceCopy'],
    [{ projectId: 'p1', requestId: RID, confirmReplace: null }, 'confirmReplace'],
  ];
  for (const [d, field] of bad) {
    assert.throws(() => parseDesignRequestInput(d), (e) => (assert.equal(e.code, 'invalid-argument'), assert.equal(e.details.field, field), true), JSON.stringify(d));
  }
  assert.throws(() => parseDesignRequestInput({ projectId: 'p1', requestId: RID, [CANARY]: 1 }), (e) => !JSON.stringify(e.details).includes(CANARY));
});

test('requestId not UUID v4 → invalid-argument（callable でも DB を書かない）', async () => {
  await assert.rejects(call('devA', { requestId: 'abc' }), rejects('invalid-argument', { field: 'requestId' }));
  await assert.rejects(call('devA', { text: CANARY }), rejects('invalid-argument', { field: 'input' }));
  await nothingWritten();
});

// ---------- フラグ（AC-24 相当） ----------
test('flag off → ai-disabled（入力・認可より先。未ログイン・不正な入力でも同じ）・internal は admin かつ許可リストの案件だけ', async () => {
  const OFF = { deps: { flags: () => ({ mode: 'off', allowlist: [] }) } };
  await assert.rejects(call('devA', {}, OFF), reason('ai-disabled'));
  await assert.rejects(call(null, {}, OFF), reason('ai-disabled'));
  await assert.rejects(call('devA', { requestId: 'x' }, OFF), reason('ai-disabled'));
  const INTERNAL_P1 = { deps: { flags: () => ({ mode: 'internal', allowlist: ['p1'] }) } };
  await assert.rejects(call('devA', {}, INTERNAL_P1), reason('ai-disabled'), 'internal は開発者に開かない');
  await assert.rejects(call('adm', {}, { deps: { flags: () => ({ mode: 'internal', allowlist: ['p9'] }) } }), reason('ai-disabled'), '許可リスト外');
  await nothingWritten();
  assert.deepEqual(await call('adm', {}, INTERNAL_P1), { state: 'queued', requestId: RID });
});

// ---------- 認可（sec H-1・DT-01/DT-02） ----------
test('authz matrix (DT-01/DT-02): 他案件のお客様・自案件のお客様・担当外の開発者・協力会社・無効・メール不一致・email_verified=false・未ログインは拒否、admin（担当外）と担当の開発者は許可', async () => {
  let denied = 0;
  for (const [name, uid, a, code] of EDITOR_DENY) {
    await assert.rejects(call(uid, {}, { auth: a }), (e) => (assert.equal(e.code, code, name), true), name);
    denied += 1;
  }
  await nothingWritten();
  assert.equal(denied, 8);
  for (const [name, uid] of EDITOR_ALLOW) {
    await setup();
    enqueued = [];
    assert.deepEqual(await call(uid), { state: 'queued', requestId: RID }, name);
    assert.equal((await get(AI)).job.by, uid, name);
  }
});

test('認可は TX で読んだ値: TX の直前に担当を外された・無効にされた・アーカイブされた → 拒否（reason archived）', async () => {
  await assert.rejects(call('devA', {}, { deps: { db: racing('projects/p1', { memberUids: ['off'] }) } }), rejects('permission-denied'));
  await setup();
  await assert.rejects(call('devA', {}, { deps: { db: racing('accounts/devA', { status: 'disabled' }) } }), rejects('permission-denied'));
  await setup();
  await assert.rejects(call('devA', {}, { deps: { db: racing('projects/p1', { archived: true }) } }), reason('archived'));
  await nothingWritten();
});

// ---------- 成功 ----------
test('成功: queued・job（running・lease・照合用の版と回答の editSeq）・上限（design 枠・共用 count）・enqueue 1 回・internal と要約は書かない', async () => {
  assert.deepEqual(await call('devA'), { state: 'queued', requestId: RID });
  assert.deepEqual(enqueued, [{ projectId: 'p1', requestId: RID }]);
  const ai = await get(AI);
  assert.equal(ai.schemaVersion, 1);
  assert.equal(ai.state, 'failed', '文言はまだ無い（ジョブ状態と分ける）');
  const j = ai.job;
  assert.deepEqual(Object.keys(j).sort(), ['answersSeq', 'approvalId', 'by', 'leaseUntil', 'quotaDay', 'regenerate', 'replaceCopy', 'reqRevision', 'requestId', 'role', 'sitemapContentHash', 'sitemapRevision', 'startedAt', 'state'].sort());
  assert.equal(j.state, 'running');
  assert.equal(j.role, 'developer');
  assert.equal(j.leaseUntil.toMillis(), T + AI_LEASE.requestSeconds * 1000);
  assert.equal(j.quotaDay, DAY);
  assert.equal(j.reqRevision, 2);
  assert.equal(j.approvalId, 'requirements-r2-approve');
  assert.equal(j.sitemapRevision, 1);
  assert.equal(typeof j.sitemapContentHash, 'string');
  assert.equal(j.answersSeq, 3);
  assert.equal(j.replaceCopy, false);
  assert.deepEqual(ai.quota, { day: DAY, dayCount: 1, month: '2026-11', monthCount: 1 });
  const u = await get(USAGE);
  assert.deepEqual(u.byUid, { [`design:${DAY}:devA`]: 1 });
  assert.equal(u.count, 1);
  assert.equal(await get(INTERNAL), undefined);
  assert.equal((await get('projects/p1')).design, undefined);
  assert.deepEqual(log.logs.map(([l, m, f]) => [l, m, f.status]), [['info', 'ai.design.request', 'enqueued']]);
});

test('同じ requestId: 実行中なら running・lease 切れなら reused（予約し直さない・積み直さない）', async () => {
  await call('devA');
  assert.deepEqual(await call('devA'), { state: 'running', requestId: RID });
  clock += (AI_LEASE.requestSeconds + 1) * 1000;
  assert.deepEqual(await call('devA'), { state: 'reused', requestId: RID });
  assert.equal(enqueued.length, 1);
  assert.equal((await get(USAGE)).count, 1);
});

// ---------- 前提（DS-8） ----------
test('preconditions: req-not-approved・sitemap-not-approved・sitemap-version-mismatch・state・design-req-incomplete(count)・job-running（何も書かない）', async () => {
  const cases = [
    ['req-not-approved', async () => db.doc('projects/p1').update({ 'requirements.status': 'draft' })],
    ['req-not-approved', async () => db.doc('projects/p1/approvals/requirements-r2-approve').update({ revision: 1 })],
    ['sitemap-not-approved', async () => { await setup({ sitemap: false }); }],
    ['sitemap-version-mismatch', async () => db.doc('projects/p1').update({ 'sitemap.contentHash': 'f'.repeat(64) })],
    ['sitemap-version-mismatch', async () => db.doc('projects/p1/sitemapVersions/r1').delete()],
    ['state', async () => db.doc('projects/p1').update({ design: { status: 'requested', revision: 1 } })],
    ['state', async () => db.doc('projects/p1').update({ design: { status: 'approved', revision: 1 } })],
    ['design-req-incomplete', async () => db.doc(REQ).set({ schemaVersion: 1, answers: { 'q-image': '誠実' }, editSeq: 1 })],
    ['design-req-incomplete', async () => db.doc(REQ).delete()],
    ['job-running', async () => db.doc(AI).set({ schemaVersion: 1, state: 'failed', job: { state: 'running', requestId: RID2, by: 'adm', startedAt: Timestamp.fromMillis(T), leaseUntil: Timestamp.fromMillis(T + 60_000) } })],
  ];
  for (const [r, prep] of cases) {
    await setup();
    enqueued = [];
    await prep();
    const before = await get(AI);
    await assert.rejects(call('devA'), reason(r), r);
    assert.deepEqual(await get(AI), before, `${r}: aiDrafts を変えない`);
    assert.equal(await get(USAGE), undefined, `${r}: 上限に数えない`);
    assert.equal(enqueued.length, 0);
  }
  await setup();
  await db.doc(REQ).set({ schemaVersion: 1, answers: { 'q-image': '誠実' }, editSeq: 1 });
  await assert.rejects(call('devA'), (e) => (assert.equal(e.details.reason, 'design-req-incomplete'), assert.ok(e.details.count >= 1), true));
});

test('作業中の AI 文言: replaceCopy なし → copy-exists・確認なし → confirm-replace-required・両方 → queued（job.replaceCopy true）', async () => {
  await db.doc(INTERNAL).set({ schemaVersion: 1, aiCopy: { minimal: {} } });
  await assert.rejects(call('devA'), reason('copy-exists'));
  await assert.rejects(call('devA', { replaceCopy: true }), reason('confirm-replace-required'));
  await assert.rejects(call('devA', { confirmReplace: true }), reason('copy-exists'));
  assert.equal(await get(USAGE), undefined);
  assert.deepEqual(await call('devA', { replaceCopy: true, confirmReplace: true }), { state: 'queued', requestId: RID });
  assert.equal((await get(AI)).job.replaceCopy, true);
  // aiCopy が無ければ replaceCopy を付けても false で記録（確認したことにしない）
  await setup();
  await call('devA', { replaceCopy: true, confirmReplace: true });
  assert.equal((await get(AI)).job.replaceCopy, false);
});

test('上限の確保に失敗しない限り 1 回だけ数える・enqueue 失敗 → 返金して unavailable・task-already-exists は queued のまま', async () => {
  enqueueImpl = async () => { throw Object.assign(new Error('x'), { code: 'unavailable' }); };
  await assert.rejects(call('devA'), rejects('unavailable'));
  const ai = await get(AI);
  assert.equal(ai.quota.dayCount, 0);
  assert.equal(ai.job.state, 'idle');
  const u = await get(USAGE);
  assert.equal(u.count, 0);
  assert.equal(u.byUid[`design:${DAY}:devA`], 0);
  await setup();
  enqueued = [];
  enqueueImpl = async () => { throw Object.assign(new Error('x'), { code: 'functions/task-already-exists' }); };
  assert.deepEqual(await call('devA'), { state: 'queued', requestId: RID });
  assert.equal((await get(USAGE)).count, 1);
});

test('ログ（DS-22）: 回答・要件・ページ名・メールを出さない（種別と ID だけ）', async () => {
  await call('devA');
  await db.doc(INTERNAL).set({ schemaVersion: 1, aiCopy: { minimal: {} } });
  await assert.rejects(call('devA', { requestId: RID2 }), reason('job-running'));
  await assert.rejects(call('devB', { requestId: RID2 }), rejects('permission-denied'));
  const text = JSON.stringify(log.logs);
  for (const s of [CANARY, '写真が暗い', '誠実で相談しやすい', 'ショップ', 'TEST SHOP', '株式会社テスト', '@x.example']) assert.ok(!text.includes(s), s);
  assert.ok(log.logs.every(([, m, f]) => m === 'ai.design.request' && f.event === 'ai.design.request'));
});
