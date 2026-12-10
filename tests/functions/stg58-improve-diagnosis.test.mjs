// U-C 診断: requestDiagnosis → diagnoseSiteTask → shareDiagnosis → createFollowUpProject の通し（AC-I01 I02 I04 I06 I10 I11・NC-D1・NC-D2・UK-1）
// npm run test:functions（emulators:exec）からだけ動く。enqueue・取得・AI は Stub（Cloud Tasks・外部サイト・Anthropic には出ない）。lib をビルドしてから動かす
// このファイルは書いただけで、エミュレータでは未実行（親が実行する）
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { assertDemoProject, emulatorHostFromEnv } from '../rules/guard.mjs';

const PROJECT = assertDemoProject(process.env.GCLOUD_PROJECT);
const fsHost = emulatorHostFromEnv('FIRESTORE_EMULATOR_HOST');
const freq = createRequire(new URL('../../functions/package.json', import.meta.url));
const { initializeApp, getApps } = freq('firebase-admin/app');
const { getFirestore, Timestamp } = freq('firebase-admin/firestore');
const { handleRequestDiagnosis } = freq('./lib/diagnosis/request.js');
const { handleDiagnosisTask } = freq('./lib/diagnosis/task.js');
const { handleShareDiagnosis, handleCreateFollowUp } = freq('./lib/diagnosis/share.js');

if (getApps().length === 0) initializeApp({ projectId: PROJECT });
const db = getFirestore();
const T = Date.parse('2026-06-02T10:00:00+09:00');
const RID = '0b7c2a4e-1f3d-4c5b-9a8e-6d7f8091a2b3';
const RID2 = '1c8d3b5f-2a4e-4d6c-8b9f-7e8091a2b3c4';
const auth = (uid) => ({ uid, token: { email: `${uid}@x.example`, email_verified: true } });
let logs; let enqueued;
const log = { info: (m, f) => logs.push(['info', m, f]), warn: (m, f) => logs.push(['warn', m, f]), error: (m, f) => logs.push(['error', m, f]) };
const reqDeps = (mode = 'off') => ({ db, now: () => T, log, mode: () => mode, enqueue: async (t) => { enqueued.push(t); } });
const request = (uid, o = {}) => handleRequestDiagnosis({ auth: uid ? auth(uid) : null, data: { projectId: 'p1', requestId: RID, ...o.data } }, reqDeps(o.mode));
const SITE = { ok: true, pages: [], ruleResults: [{ id: 'R-S1', ok: true, display: '24字' }], targetUrls: ['https://example.invalid/'], topText: 'テキスト' };
const taskDeps = (o = {}) => ({ db, now: () => T, log, mode: () => 'off', apiKey: () => '', createGenerator: () => { throw new Error('AI must not be called'); }, collect: async () => SITE, ...o });
const get = async (path) => (await db.doc(path).get()).data();

beforeEach(async () => {
  const r = await fetch(`http://${fsHost.host}:${fsHost.port}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  assert.equal(r.status, 200);
  logs = []; enqueued = [];
  const acct = (uid, role) => db.doc(`accounts/${uid}`).set({ schemaVersion: 1, status: 'active', email: `${uid}@x.example`, role, name: `名${uid}` });
  await Promise.all([acct('adm', 'admin'), acct('devA', 'developer'), acct('devB', 'developer'), acct('cli', 'client')]);
  await db.doc('projects/p1').set({ memberUids: ['devA'], archived: false, requirements: { status: 'approved' }, design: { status: 'approved' }, quality: { status: 'completed', done: 1, total: 1 }, siteUrl: 'https://example.invalid/', operation: { acceptedAt: '2026-01-31T16:00:00.000Z', reviewCount: 0, diagnosis: { count: 0, lastCycle: 0 } } });
});

test('AC-I01: お客様・担当外の開発者・未ログインは拒否。admin・担当は積める（off でも）', async () => {
  for (const uid of ['cli', 'devB']) await assert.rejects(request(uid), (e) => e.code === 'permission-denied');
  await assert.rejects(request(null), (e) => e.code === 'unauthenticated');
  assert.equal((await request('devA')).state, 'queued');
  assert.equal(enqueued.length, 1);
});

test('ST-06: 運用・改善の段階でない案件（制作中）は not-operation。job・予約・enqueue を作らない', async () => {
  await db.doc('projects/p1').set({ memberUids: ['devA'], archived: false, requirements: { status: 'approved' }, design: { status: 'approved' }, build: { status: 'declared' }, siteUrl: 'https://example.invalid/', operation: { acceptedAt: '2026-01-31T16:00:00.000Z', reviewCount: 0, diagnosis: { count: 0 } } });
  await assert.rejects(request('devA', { mode: 'on' }), (e) => e.code === 'failed-precondition' && e.message === 'not-operation');
  assert.equal(enqueued.length, 0);
  assert.equal(await get('projects/p1/aiDrafts/diagnosis'), undefined);
  assert.equal(await get('aiDiagnosisUsage/202606'), undefined);
});

test('AC-I11: 同じ requestId の二重押しは積み直さない。別の requestId は job-running', async () => {
  await request('devA');
  assert.equal((await request('devA')).state, 'running');
  assert.equal(enqueued.length, 1);
  await assert.rejects(request('devA', { data: { requestId: RID2 } }), (e) => e.details?.reason === 'job-running');
});

test('NC-D1・AC-I02: off では AI を呼ばず基本チェックだけの診断を保存し、operation.diagnosis が進む（改善へ）。AI の予約は無い', async () => {
  await request('devA');
  assert.equal(await handleDiagnosisTask({ projectId: 'p1', requestId: RID }, taskDeps()), 'saved');
  const d = await get('projects/p1/diagnoses/d1-1');
  assert.equal(d.shared, false);
  assert.equal(d.ai, undefined);
  assert.equal(d.costMicroUsd, 0);
  const p = await get('projects/p1');
  assert.deepEqual([p.operation.diagnosis.count, p.operation.diagnosis.lastCycle, p.operation.diagnosis.lastId], [1, 1, 'd1-1']);
  assert.equal((await get('projects/p1/aiDrafts/diagnosis')).job.state, 'idle');
  assert.equal(await get('aiDiagnosisUsage/202606'), undefined);
});

test('AC-I06: 取得失敗は AI を呼ばず、診断を作らず、回の数えを戻す', async () => {
  await request('devA');
  assert.equal(await handleDiagnosisTask({ projectId: 'p1', requestId: RID }, taskDeps({ collect: async () => ({ ok: false, code: 'site-timeout' }) })), 'refunded');
  assert.equal(await get('projects/p1/diagnoses/d1-1'), undefined);
  const ai = await get('projects/p1/aiDrafts/diagnosis');
  assert.deepEqual([ai.job.state, ai.quota.cycleCount, ai.lastError.code], ['idle', 0, 'site-timeout']);
});

test('AC-I04: 同じ回の 4 回目は resource-exhausted（off でも）', async () => {
  const ids = [RID, RID2, '2d9e4c6a-3b5f-4e7d-9c0a-8f9102b3c4d5'];
  for (const id of ids) {
    await request('devA', { data: { requestId: id } });
    assert.equal(await handleDiagnosisTask({ projectId: 'p1', requestId: id }, taskDeps()), 'saved');
  }
  await assert.rejects(request('devA', { data: { requestId: '3eaf5d7b-4c60-4f8e-8d1b-90a213c4d5e6' } }), (e) => e.code === 'resource-exhausted');
});

test('NC-D2: 共有するまで reports は無い。共有で allowlist の写しができ、2 回目は warn で何もしない。お客様は共有できない', async () => {
  await request('devA');
  await handleDiagnosisTask({ projectId: 'p1', requestId: RID }, taskDeps());
  assert.equal(await get('projects/p1/reports/d1-1'), undefined);
  const share = (uid) => handleShareDiagnosis({ auth: auth(uid), data: { projectId: 'p1', diagnosisId: 'd1-1' } }, { db, now: () => T, log, mode: () => 'on' });
  await assert.rejects(share('cli'), (e) => e.code === 'permission-denied');
  assert.equal((await share('devA')).state, 'shared');
  const r = await get('projects/p1/reports/d1-1');
  for (const k of ['costMicroUsd', 'model', 'byUid', 'byName', 'rawOutput', 'promptVersion', 'targetUrls']) assert.ok(!(k in r), k);
  assert.equal((await share('adm')).state, 'already');
  assert.ok(logs.some(([l, m, f]) => l === 'warn' && m === 'diagnosis.share' && f.status === 'already'));
});

test('UK-1: フォローアップは followUps の下書きだけ（新しい案件・siteKeys を作らない）。存在しない所見は拒否', async () => {
  await db.doc('projects/p1/diagnoses/d1-1').set({ id: 'd1-1', cycle: 1, ai: { findings: [{ id: 'f1', title: 'A', detail: 'a', priority: 'high' }] } });
  const call = (ids) => handleCreateFollowUp({ auth: auth('devA'), data: { projectId: 'p1', diagnosisId: 'd1-1', findingIds: ids } }, { db, now: () => T, log, mode: () => 'on' });
  await assert.rejects(call(['zzz']), (e) => e.code === 'invalid-argument');
  const r = await call(['f1']);
  assert.equal(r.state, 'created');
  assert.equal((await call(['f1'])).state, 'reused');
  assert.equal((await db.collection('projects').get()).size, 1);
  assert.equal((await db.collection('siteKeys').get()).size, 0);
});

// ---------- 配線の通し（QA 2026-12-09）: request が積んだタスクをそのまま worker の本体へ渡す ----------
// 本番は Cloud Tasks が enqueue のペイロードを diagnoseSiteTask の req.data として届け、index.ts が handleDiagnosisTask(req.data, …) を呼ぶ。
// dev エミュレータ（npm run emulators）では Cloud Tasks が無いので、ここで「積まれたペイロード＝worker が受ける入力」を固定する
// （ペイロードの形がずれると本番だけ永久に QUEUED になる。ここでは積まれた値を加工せずに渡す）
test('通し: requestDiagnosis が積んだペイロードをそのまま handleDiagnosisTask へ渡すと、診断が保存され job が idle に戻る', async () => {
  const q = await request('devA');
  assert.equal(q.state, 'queued');
  assert.equal(enqueued.length, 1);
  assert.deepEqual(Object.keys(enqueued[0]).sort(), ['projectId', 'requestId'], 'ペイロードは projectId・requestId だけ（秘密・URL を入れない）');
  assert.equal(await handleDiagnosisTask(enqueued[0], taskDeps()), 'saved');
  assert.equal((await get('projects/p1/aiDrafts/diagnosis')).job.state, 'idle');
  assert.equal((await get('projects/p1/diagnoses/d1-1')).shared, false);
  // 同じタスクの再配信（Cloud Tasks の at-least-once）は二重に診断を作らない
  logs = [];
  await handleDiagnosisTask(enqueued[0], taskDeps());
  assert.equal(await get('projects/p1/diagnoses/d1-2'), undefined, '2 件目を作らない');
  assert.equal((await get('projects/p1')).operation.diagnosis.count, 1);
});

test('通し: enqueue が task-already-exists でも握り潰さず warn を出す（無音にしない）', async () => {
  const dup = Object.assign(new Error('exists'), { code: 'functions/task-already-exists' });
  const out = await handleRequestDiagnosis({ auth: auth('devA'), data: { projectId: 'p1', requestId: RID } }, { ...reqDeps(), enqueue: async () => { throw dup; } });
  assert.equal(out.state, 'queued');
  assert.ok(logs.some(([l, m, f]) => l === 'warn' && m === 'diagnosis.request' && f?.status === 'enqueue_duplicate' && f?.errorCode === 'functions/task-already-exists'), JSON.stringify(logs));
});

test('最終修正 A: 品質完了だけで運用に入った実データ（acceptedAt は Timestamp・siteLaunchedAt 無し）でも依頼できる', async () => {
  await db.doc('projects/p1').set({ memberUids: ['devA'], archived: false, requirements: { status: 'approved' }, design: { status: 'approved' }, quality: { status: 'completed', done: 1, total: 1 }, siteUrl: 'https://example.invalid/', operation: { acceptedAt: Timestamp.fromMillis(Date.parse('2026-01-31T16:00:00.000Z')), reviewCount: 0, diagnosis: { count: 0 } } });
  assert.equal((await request('devA')).state, 'queued');
  assert.equal((await get('projects/p1/aiDrafts/diagnosis')).job.cycle, 1);
});
