// U-A（test-first）: 制作の完了 transitionBuild の入力検査・ID・サーバー決定。実行: npm run test:unit
// 期待するモジュール: functions/src/build/transition.ts が parseTransitionBuild / handleTransitionBuild を export する
// 対応: DATA §2.1・§2.5・§3.1・§5.1、PLAN U-A（Q01〜Q04・X03）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApprovalId } from '../../src/shared/stage58/stage.ts';

const load = () => import('../../functions/src/build/transition.ts');
const parse = async (d) => (await load()).parseTransitionBuild(d);
const bad = async (d, why) => {
  const p = await load();
  assert.equal(typeof p.parseTransitionBuild, 'function', 'parseTransitionBuild が export されていない');
  assert.throws(() => p.parseTransitionBuild(d), (e) => e.code === 'invalid-argument', why);
};
const URL_OK = 'https://staging.example.jp/site';

test('Q01: declare は https の staging URL が必須（http・javascript・ftp・ホスト無し・制御文字・2049 字・非文字列は拒否）', async () => {
  const out = await parse({ projectId: 'p1', action: 'declare', stagingUrl: URL_OK });
  assert.equal(out.action, 'declare');
  assert.equal(out.stagingUrl, URL_OK);
  await bad({ projectId: 'p1', action: 'declare' }, 'URL 無し');
  for (const u of ['http://staging.example.jp', 'javascript:alert(1)', 'ftp://x.example', 'https://', 'https:///path', 'https://a.example/\u0000x', 'https://a.example/\nx',
    'https://a.example/' + 'a'.repeat(2049), 123, null, '']) {
    await bad({ projectId: 'p1', action: 'declare', stagingUrl: u }, `URL ${String(u).slice(0, 30)}`);
  }
});

test('Q01: updateUrl も同じ URL 検査', async () => {
  assert.equal((await parse({ projectId: 'p1', action: 'updateUrl', stagingUrl: URL_OK })).action, 'updateUrl');
  await bad({ projectId: 'p1', action: 'updateUrl', stagingUrl: 'http://x.example' }, 'http');
  await bad({ projectId: 'p1', action: 'updateUrl' }, 'URL 無し');
});

test('Q02: 承認系（approve / proxyApprove）は revision が必須（見た版だけ承認）', async () => {
  assert.equal((await parse({ projectId: 'p1', action: 'approve', revision: 1 })).revision, 1);
  await bad({ projectId: 'p1', action: 'approve' }, 'revision 無し');
  await bad({ projectId: 'p1', action: 'approve', revision: -1 }, '負数');
  await bad({ projectId: 'p1', action: 'approve', revision: 1.5 }, '小数');
  await bad({ projectId: 'p1', action: 'proxyApprove', revision: 1 }, 'proxy は note 必須');
  assert.equal((await parse({ projectId: 'p1', action: 'proxyApprove', revision: 1, note: '電話で承認' })).note, '電話で承認');
});

test('Q03: withdraw・reopen は note 必須（空白だけも拒否）', async () => {
  for (const action of ['withdraw', 'reopen']) {
    await bad({ projectId: 'p1', action }, `${action} note 無し`);
    await bad({ projectId: 'p1', action, note: '   ' }, `${action} 空白 note`);
    assert.equal((await parse({ projectId: 'p1', action, note: '直します' })).action, action);
  }
});

test('X03: 偽の申告（side・actorRole・actorUid・uid・proxy・approvedBy・status・revision の上書き等）は入力として受け付けない', async () => {
  const base = { projectId: 'p1', action: 'approve', revision: 1 };
  for (const [k, v] of [['side', 'client'], ['actorRole', 'admin'], ['actorUid', 'x'], ['uid', 'x'], ['proxy', true], ['approvedBy', 'x'], ['status', 'approved'], ['at', 1], ['checksHash', 'h']]) {
    await bad({ ...base, [k]: v }, `偽キー ${k}`);
  }
});

test('入力の形: 未知の action・projectId 不正・非オブジェクト・null は invalid-argument', async () => {
  await bad({ projectId: 'p1', action: 'release' }, '未知 action');
  await bad({ projectId: '../x', action: 'declare', stagingUrl: URL_OK }, 'projectId');
  await bad({ action: 'declare', stagingUrl: URL_OK }, 'projectId 無し');
  await bad(null, 'null');
  await bad('x', '文字列');
});

test('Q04: 承認記録 ID はサーバーが組む（build-r{N}-{action}）。入力から受け取らない', async () => {
  assert.equal(buildApprovalId(2, 'approve'), 'build-r2-approve');
  const p = await load();
  assert.equal(typeof p.handleTransitionBuild, 'function', 'handleTransitionBuild が export されていない');
});

test('X03: handleTransitionBuild は未ログインを unauthenticated で拒否（DB に触る前）', async () => {
  const { handleTransitionBuild } = await load();
  const deps = { db: { runTransaction: () => { throw new Error('DB に触った'); }, doc: () => { throw new Error('DB に触った'); } }, now: () => 0, log: { info() {}, warn() {}, error() {} } };
  await assert.rejects(() => handleTransitionBuild({ auth: null, data: { projectId: 'p1', action: 'declare', stagingUrl: URL_OK } }, deps), (e) => e.code === 'unauthenticated');
});

test('配線: functions/src/build/index.ts の barrel が transitionBuild を export する（呼び出し元 0 件にしない）', async () => {
  const { read } = await import('./stg58Shared/_h.mjs');
  const code = read('functions/src/build/index.ts');
  assert.match(code, /\btransitionBuild\b/, 'barrel に transitionBuild が無い');
  assert.match(code, /guardedOnCall/, 'guardedOnCall（移行停止の包み。common/freeze.ts）で公開していない');
});
