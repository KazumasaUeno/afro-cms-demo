// 移行の書き込み停止 F-3: deploy-firebase.mjs の --freeze と MIGRATION_FREEZE の検査、F-1 の表示判定（src/live/migrationNotice.ts）。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkDeploy, checkMigrationFreezeValue, parseDeployArgs } from '../../scripts/deploy-firebase.mjs';
import { installMigrationWatch, isMigrationBody, isMigrationError, migrationNoticeFlag, MIGRATION_EVENT } from '../../src/live/migrationNotice.ts';

const P = 'afro-cms-4a6ff';

test('--freeze: 片方だけ（firestore:rules 単独・storage 単独）は拒否。両方が要る', () => {
  for (const only of ['firestore:rules', 'storage']) assert.throws(() => checkDeploy({ project: P, only, freeze: true }), /両方/);
  assert.deepEqual(checkDeploy({ project: P, only: 'storage,firestore:rules', freeze: true }).targets.sort(), ['firestore:rules', 'storage']);
});

test('--freeze: firestore:rules と storage だけ通す。functions・hosting・indexes は拒否。--freeze 無しの通常デプロイは今まで通り', () => {
  assert.equal(parseDeployArgs(['--project', P, '--only', 'storage', '--freeze']).freeze, true);
  assert.equal(parseDeployArgs(['--project', P, '--only', 'storage']).freeze, undefined);
  assert.deepEqual(checkDeploy({ project: P, only: 'firestore:rules,storage', freeze: true }).targets, ['firestore:rules', 'storage']);
  for (const only of ['functions', 'hosting', 'firestore:indexes', 'firestore:rules,functions']) {
    assert.throws(() => checkDeploy({ project: P, only, freeze: true }), /--freeze/);
  }
  assert.deepEqual(checkDeploy({ project: P, only: 'functions' }).targets, ['functions']); // 解除・通常は制限なし
});

test('MIGRATION_FREEZE の値: 未設定・空・off・drain・on だけ通す', () => {
  assert.equal(checkMigrationFreezeValue('drain'), 'drain');
  assert.throws(() => checkMigrationFreezeValue('draining'), /off \/ drain \/ on 以外/);
  assert.equal(checkMigrationFreezeValue(undefined), 'off');
  assert.equal(checkMigrationFreezeValue(''), 'off');
  assert.equal(checkMigrationFreezeValue('on'), 'on');
  assert.throws(() => checkMigrationFreezeValue('onn'), /off \/ drain \/ on 以外/);
  assert.throws(() => checkMigrationFreezeValue('true'), /off \/ drain \/ on 以外/);
});

test('firebase.freeze.json は Rules の停止版 2 つだけを指す（functions・hosting・indexes を含まない）', () => {
  const c = JSON.parse(readFileSync(new URL('../../firebase.freeze.json', import.meta.url), 'utf8'));
  assert.deepEqual(c, { firestore: { rules: 'firestore.freeze.rules' }, storage: { rules: 'storage.freeze.rules' } });
});

test('functions/.env に MIGRATION_FREEZE=off が明示されている（差分 0）', () => {
  assert.match(readFileSync(new URL('../../functions/.env.afro-cms-4a6ff', import.meta.url), 'utf8'), /^MIGRATION_FREEZE=off$/m);
});

test('F-1: 判定。移行中の応答だけ true・公開フラグは on だけ', () => {
  assert.equal(isMigrationBody({ error: { status: 'UNAVAILABLE', details: { reason: 'migration' } } }), true);
  assert.equal(isMigrationBody({ error: { status: 'UNAVAILABLE' } }), false);
  assert.equal(isMigrationBody({ error: { status: 'UNAVAILABLE', details: { reason: 'other' } } }), false);
  assert.equal(isMigrationBody(null), false);
  assert.equal(isMigrationError({ code: 'functions/unavailable', details: { reason: 'migration' } }), true);
  assert.equal(isMigrationError({ code: 'functions/unavailable' }), false);
  assert.equal(migrationNoticeFlag('on'), true);
  assert.equal(migrationNoticeFlag(undefined), false);
  assert.equal(migrationNoticeFlag('off'), false);
});

function fakeWindow(respond) {
  const listeners = [];
  const w = { location: { href: 'https://afro-cms-4a6ff.web.app/' }, fetch: async (u) => respond(u), dispatchEvent: (e) => { listeners.push(e.type); return true; } };
  return { w, listeners };
}
const wait = () => new Promise((r) => setTimeout(r, 20));

test('F-1: fetch の観測。cloudfunctions.net の 503＋reason migration だけイベントを送り、応答はそのまま返す。元に戻せる', async () => {
  const body = JSON.stringify({ error: { status: 'UNAVAILABLE', details: { reason: 'migration' } } });
  const { w, listeners } = fakeWindow((u) => new Response(String(u).includes('cloudfunctions.net') ? body : body, { status: String(u).includes('firestore') ? 200 : 503 }));
  const original = w.fetch;
  const restore = installMigrationWatch(w);
  const res = await w.fetch('https://asia-northeast1-afro-cms-4a6ff.cloudfunctions.net/saveCmsPage');
  assert.equal(res.status, 503);
  assert.equal(await res.text(), body, '呼び出し元は本文を読める');
  await wait();
  assert.deepEqual(listeners, [MIGRATION_EVENT]);
  await w.fetch('https://example.com/x'); // 別のホスト
  await w.fetch('https://asia-northeast1-afro-cms-4a6ff.cloudfunctions.net/firestore'); // 200
  await wait();
  assert.equal(listeners.length, 1);
  restore();
  assert.equal(w.fetch, original);
});

test('F-1: 移行以外の 503 は何も送らない・二重に包まない', async () => {
  const { w, listeners } = fakeWindow(() => new Response(JSON.stringify({ error: { status: 'UNAVAILABLE' } }), { status: 503 }));
  const r1 = installMigrationWatch(w);
  const wrapped = w.fetch;
  installMigrationWatch(w);
  assert.equal(w.fetch, wrapped);
  await w.fetch('https://x.cloudfunctions.net/a');
  await wait();
  assert.deepEqual(listeners, []);
  r1();
});
