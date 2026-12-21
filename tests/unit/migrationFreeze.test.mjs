// 移行の書き込み停止 F-2（functions/src/common/freeze.ts・freezeTable.ts。PLAN_FIREBASE_PREP.md §9.4）。実行: npm run test:unit
// export 一覧との突き合わせ（全 export が包みを通り分類表にある）は、ビルド後の lib を読む tests/functions/migration-freeze-exports.test.mjs（npm run test:functions）。
// ここは (1) 包みの動き（停止中・停止していないとき）(2) 分類表の整合 (3) 生のトリガ関数を直接呼ぶ登録が無いことの静的検査。
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as freeze from '../../functions/src/common/freeze.ts';
import { FREEZE_CLASSES } from '../../functions/src/common/freezeTable.ts';

const SRC = fileURLToPath(new URL('../../functions/src/', import.meta.url));
const ORIGINAL = process.env.MIGRATION_FREEZE;
afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.MIGRATION_FREEZE; else process.env.MIGRATION_FREEZE = ORIGINAL;
});
const setFreeze = (v) => { if (v === undefined) delete process.env.MIGRATION_FREEZE; else process.env.MIGRATION_FREEZE = v; };

test('parseFreezeState: 未設定・空・off は off、drain は drain、それ以外（on・true・綴り違い）は on（fail-closed）', () => {
  for (const v of [undefined, null, '', '  ', 'off', 'OFF', ' off ']) assert.equal(freeze.parseFreezeState(v), 'off', String(v));
  for (const v of ['drain', 'DRAIN', ' drain ']) assert.equal(freeze.parseFreezeState(v), 'drain', v);
  for (const v of ['on', 'ON', 'true', '1', 'of', 'onn', 'yes', 'draining']) assert.equal(freeze.parseFreezeState(v), 'on', v);
});

test('migrationFreezeState: 値の取得に失敗したら on に倒す', () => {
  assert.equal(freeze.migrationFreezeState(() => { throw new Error('x'); }), 'on');
  assert.equal(freeze.migrationFreezeState(() => 'off'), 'off');
  assert.equal(freeze.migrationFreezeState(() => 'drain'), 'drain');
});

test('isStatusOp: data.op が文字列の "status" と厳密に等しいときだけ true', () => {
  assert.equal(freeze.isStatusOp({ op: 'status', projectId: 'p' }), true);
  for (const d of [null, undefined, 'status', 1, [], {}, { op: 'Status' }, { op: ' status' }, { op: ['status'] }, { op: { toString: () => 'status' } }, { op: 'import' }, { op: 'revert' }]) assert.equal(freeze.isStatusOp(d), false, JSON.stringify(d));
});

// ---- callable ----
const callReq = { data: {}, auth: null, rawRequest: {} };

test('callable:write は off（未設定）なら本体を呼ぶ・on なら unavailable＋details.reason=migration で本体を呼ばない', async () => {
  let called = 0;
  const fn = freeze.guardedOnCall('saveCmsPage', {}, async () => { called++; return { ok: true }; });
  setFreeze(undefined);
  assert.deepEqual(await fn.run(callReq), { ok: true });
  setFreeze('off');
  assert.deepEqual(await fn.run(callReq), { ok: true });
  assert.equal(called, 2);
  setFreeze('on');
  await assert.rejects(async () => fn.run(callReq), (e) => {
    assert.equal(e.code, 'unavailable');
    assert.deepEqual(e.details, { reason: 'migration' });
    return true;
  });
  assert.equal(called, 2, '停止中は本体を呼ばない');
});

test('callable:write + readOnlyWhen（designRefine）: 停止中（on・drain）は status だけ通り、import・revert・その他は unavailable', async () => {
  let called = 0;
  const fn = freeze.guardedOnCall('designRefine', {}, async (r) => { called++; return r.data.op; }, freeze.isStatusOp);
  for (const state of ['on', 'drain']) {
    setFreeze(state);
    const before = called;
    assert.equal(await fn.run({ ...callReq, data: { op: 'status', projectId: 'p' } }), 'status', state);
    for (const data of [{ op: 'import' }, { op: 'revert' }, { op: 'Status' }, { op: ['status'] }, {}, null]) {
      await assert.rejects(async () => fn.run({ ...callReq, data }), (e) => e.code === 'unavailable' && e.details.reason === 'migration', `${state} ${JSON.stringify(data)}`);
    }
    assert.equal(called, before + 1, `${state}: status 以外は本体を呼ばない`);
  }
  setFreeze('off');
  assert.equal(await fn.run({ ...callReq, data: { op: 'import' } }), 'import');
});

test('drain: 書き込み callable は止まる（新しい投入なし）', async () => {
  let called = 0;
  const fn = freeze.guardedOnCall('requestDiagnosis', {}, async () => { called++; });
  setFreeze('drain');
  await assert.rejects(async () => fn.run(callReq), (e) => e.code === 'unavailable' && e.details.reason === 'migration');
  assert.equal(called, 0);
});

test('callable:read（getStudioAiStatus）は停止中も本体を呼ぶ', async () => {
  const fn = freeze.guardedOnCall('getStudioAiStatus', {}, async () => 'status');
  setFreeze('on');
  assert.equal(await fn.run(callReq), 'status');
});

test('callable: 同期の本体でも停止中は reject（Promise を返さない本体の迂回が無い）', async () => {
  const fn = freeze.guardedOnCall('submitSitemap', {}, () => 'sync');
  setFreeze('on');
  await assert.rejects(async () => fn.run(callReq), (e) => e.code === 'unavailable');
});

// ---- task / schedule / trigger ----
test('task: 停止中は本体を呼ばず MigrationFreezeError を投げる（成功として畳まない）・off なら呼ぶ', async () => {
  let called = 0;
  const fn = freeze.guardedOnTask('deliverCmsPublishTask', { region: 'asia-northeast1' }, async () => { called++; });
  setFreeze('off');
  await fn.run({ data: {} });
  assert.equal(called, 1);
  setFreeze('drain');
  await fn.run({ data: {} });
  assert.equal(called, 2, 'drain: task は動く（排水）');
  setFreeze('on');
  await assert.rejects(async () => fn.run({ data: {} }), (e) => e instanceof freeze.MigrationFreezeError && e.fn === 'deliverCmsPublishTask');
  assert.equal(called, 2);
});

test('schedule: 停止中は何もせず正常終了（再試行を鳴らさない）・off なら呼ぶ', async () => {
  let called = 0;
  const fn = freeze.guardedOnSchedule('cmsTick', { schedule: '*/15 * * * *' }, async () => { called++; });
  setFreeze(undefined);
  await fn.run({});
  assert.equal(called, 1);
  setFreeze('drain');
  await fn.run({});
  assert.equal(called, 2, 'drain: schedule は動く');
  setFreeze('on');
  assert.equal(await fn.run({}), undefined);
  assert.equal(called, 2);
});

test('trigger（onDocumentUpdated）: 停止中は本体を呼ばず例外（retry: true の再試行に任せる）・off なら呼ぶ', async () => {
  let called = 0;
  const fn = freeze.guardedOnDocumentUpdated('onInviteRevoked', { document: 'invites/{email}', region: 'asia-northeast1', retry: true }, async () => { called++; });
  setFreeze('off');
  await fn.run({ data: undefined });
  assert.equal(called, 1);
  setFreeze('drain');
  await fn.run({ data: undefined });
  assert.equal(called, 2, 'drain: trigger は動く');
  setFreeze('on');
  await assert.rejects(async () => fn.run({ data: undefined }), (e) => e instanceof freeze.MigrationFreezeError);
  assert.equal(called, 2);
});

// ---- 分類表・登録 ----
test('分類表にない名前・種別の違う名前は登録の時点で throw（読み込みで落ちる）', () => {
  assert.throws(() => freeze.guardedOnCall('noSuchFunction', {}, () => 1), /分類が無い/);
  assert.throws(() => freeze.guardedOnTask('saveCmsPage', {}, () => {}), /種別が違う/);
  assert.throws(() => freeze.guardedOnCall('cmsTick', {}, () => 1), /種別が違う/);
});

test('同じ名前を 2 回登録すると throw', () => {
  assert.throws(() => freeze.guardedOnCall('saveCmsPage', {}, () => 1), /2 回登録/);
});

test('分類表: 値は 5 種のどれか・callable は 42 本・read は getStudioAiStatus だけ・task 7・schedule 2・trigger 1', () => {
  const entries = Object.entries(FREEZE_CLASSES);
  const kinds = new Set(['callable:read', 'callable:write', 'task', 'schedule', 'trigger']);
  for (const [name, k] of entries) assert.ok(kinds.has(k), `${name}: ${k}`);
  const count = (pred) => entries.filter(([, k]) => pred(k)).length;
  assert.equal(count((k) => k.startsWith('callable:')), 42);
  assert.deepEqual(entries.filter(([, k]) => k === 'callable:read').map(([n]) => n), ['getStudioAiStatus']);
  assert.equal(count((k) => k === 'task'), 7);
  assert.equal(count((k) => k === 'schedule'), 2);
  assert.equal(count((k) => k === 'trigger'), 1);
});

// ---- 静的検査: 生のトリガ関数を直接使う登録が無い ----
function listTs(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? listTs(p) : n.endsWith('.ts') ? [p] : [];
  });
}

test('functions/src のどのファイルも（common/freeze.ts を除き）firebase-functions のトリガ登録関数を import しない', () => {
  const TRIGGER_MODULE = /from\s+['"]firebase-functions\/(?:https|tasks|scheduler|firestore|database|pubsub|storage|identity|eventarc|alerts|remoteConfig|testLab|v1|v2)[^'"]*['"]/;
  const TRIGGER_NAME = /\bon[A-Z]\w*/;
  const bad = [];
  for (const file of listTs(SRC)) {
    const rel = relative(SRC, file).replace(/\\/g, '/');
    if (rel === 'common/freeze.ts') continue;
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"]firebase-functions\/[^'"]+['"]/g)) {
      if (!TRIGGER_MODULE.test(m[0])) continue;
      const names = m[1].split(',').map((s) => s.trim()).filter((s) => s && !s.startsWith('type '));
      for (const n of names) if (TRIGGER_NAME.test(n)) bad.push(`${rel}: ${n}`);
    }
    if (/\bfirebase-functions\/v1\b/.test(src)) bad.push(`${rel}: firebase-functions/v1`);
  }
  assert.deepEqual(bad, [], `次のファイルが包みを通らずにトリガを登録しています。common/freeze.ts の guardedOn* を使う:\n${bad.join('\n')}`);
});

test('guardedOn* の呼び出しの第 1 引数（名前）はすべて分類表にあり、同じ名前を 2 回使っていない（静的）', () => {
  const seen = new Map();
  for (const file of listTs(SRC)) {
    const rel = relative(SRC, file).replace(/\\/g, '/');
    if (rel.startsWith('common/')) continue;
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\bconst\s+(\w+)\s*=\s*guardedOn(Call|Task|Schedule|DocumentUpdated)\(\s*'([^']+)'/g)) {
      assert.equal(m[1], m[3], `${rel}: 変数名 ${m[1]} と登録名 ${m[3]} が違う（export 名＝登録名にする）`);
      assert.ok(FREEZE_CLASSES[m[3]], `${rel}: ${m[3]} が分類表に無い`);
      assert.ok(!seen.has(m[3]), `${m[3]} が ${seen.get(m[3])} と ${rel} で重複`);
      seen.set(m[3], rel);
    }
  }
  assert.equal(seen.size, Object.keys(FREEZE_CLASSES).length, `登録 ${seen.size} 件 / 分類表 ${Object.keys(FREEZE_CLASSES).length} 件（食い違い: ${Object.keys(FREEZE_CLASSES).filter((n) => !seen.has(n)).join(', ')}）`);
});
