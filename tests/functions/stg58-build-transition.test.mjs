// 制作の完了 transitionBuild（functions/src/build/transition.ts。DATA §2.1・§2.5・§3.1・§5.1）。npm run test:functions からだけ動く（INT で実行）
// 対応: Q01〜Q04・X03・ST-15（追記のみ）
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { auth, db, EDITOR_ALLOW, EDITOR_DENY, freq, get, ids, makeLog, reset, rejects, seed, T } from './design-fixture.mjs';

const { handleTransitionBuild } = freq('./lib/build/transition.js');
const URL_OK = 'https://staging.example.jp/site';
let log;
const deps = (o = {}) => ({ db, now: () => T, log: log.logger, ...o });
const call = (uid, data, o = {}) => handleTransitionBuild({ auth: uid ? auth(uid, o.auth) : null, data: { projectId: 'p1', ...data } }, deps(o.deps));
const buildApprovals = async () => (await ids('projects/p1/approvals')).filter((x) => x.startsWith('build-'));

beforeEach(async () => {
  await reset(); log = makeLog();
  await seed();
  await db.doc('projects/p1').update({ design: { status: 'approved', revision: 1, approvedRevision: 1 } });
});

test('Q01: design 未承認なら declare は design-not-approved', async () => {
  await db.doc('projects/p1').update({ design: { status: 'draft', revision: 1 } });
  await assert.rejects(call('devA', { action: 'declare', stagingUrl: URL_OK }), rejects('failed-precondition', { reason: 'design-not-approved' }));
  assert.equal((await get('projects/p1')).build, undefined);
});

for (const [name, uid, o, code] of EDITOR_DENY) {
  test(`Q01 認可（${name}）: declare を拒否し何も書かない`, async () => {
    await assert.rejects(call(uid, { action: 'declare', stagingUrl: URL_OK }, { auth: o }), rejects(code));
    assert.equal((await get('projects/p1')).build, undefined);
  });
}

for (const [name, uid] of EDITOR_ALLOW) {
  test(`Q01（${name}）: declare → submit で build.status requested・revision 1・承認記録 build-r1-submit（actor はサーバー値）`, async () => {
    await call(uid, { action: 'declare', stagingUrl: URL_OK });
    assert.equal((await get('projects/p1')).build.status, 'declared');
    await call(uid, { action: 'submit' });
    const b = (await get('projects/p1')).build;
    assert.equal(b.status, 'requested'); assert.equal(b.revision, 1); assert.equal(b.stagingUrl, URL_OK);
    const rec = await get('projects/p1/approvals/build-r1-submit');
    assert.equal(rec.kind, 'build'); assert.equal(rec.action, 'submit'); assert.equal(rec.stagingUrl, URL_OK);
    assert.equal(rec.actorUid, uid);
    assert.equal(rec.side, 'afro');
  });
}

test('Q02: お客様が approve（revision と見た URL が一致）→ approved・承認記録 build-r1-approve に stagingUrl の Snapshot・side client', async () => {
  await call('devA', { action: 'declare', stagingUrl: URL_OK }); await call('devA', { action: 'submit' });
  await call('cli', { action: 'approve', revision: 1 });
  const b = (await get('projects/p1')).build;
  assert.equal(b.status, 'approved'); assert.equal(b.approvedRevision, 1); assert.equal(b.approvalId, 'build-r1-approve');
  const rec = await get('projects/p1/approvals/build-r1-approve');
  assert.equal(rec.side, 'client'); assert.equal(rec.actorUid, 'cli'); assert.equal(rec.stagingUrl, URL_OK);
  assert.ok('prevHash' in rec, 'prevHash（ST-15）');
});

test('Q02: revision 不一致の approve は aborted（conflict）で何も変えない', async () => {
  await call('devA', { action: 'declare', stagingUrl: URL_OK }); await call('devA', { action: 'submit' });
  await assert.rejects(call('cli', { action: 'approve', revision: 7 }), rejects('aborted'));
  assert.equal((await get('projects/p1')).build.status, 'requested');
});

test('Q02: 担当の開発者・他案件のお客様は approve できない（お客様は approve 以外も不可）', async () => {
  await call('devA', { action: 'declare', stagingUrl: URL_OK }); await call('devA', { action: 'submit' });
  await assert.rejects(call('devA', { action: 'approve', revision: 1 }), rejects('permission-denied'));
  await assert.rejects(call('cli2', { action: 'approve', revision: 1 }), rejects('permission-denied'));
  await assert.rejects(call('cli', { action: 'withdraw', note: 'x' }), rejects('permission-denied'));
  assert.equal((await get('projects/p1')).build.status, 'requested');
});

test('Q03: admin の代理承認は note 必須。記録に proxy と actorRole admin（偽申告は入力の時点で拒否）', async () => {
  await call('devA', { action: 'declare', stagingUrl: URL_OK }); await call('devA', { action: 'submit' });
  await assert.rejects(call('adm', { action: 'proxyApprove', revision: 1 }), rejects('invalid-argument'));
  await assert.rejects(call('devA', { action: 'proxyApprove', revision: 1, note: 'x' }), rejects('permission-denied'));
  await assert.rejects(call('adm', { action: 'approve', revision: 1, side: 'client' }), rejects('invalid-argument'));
  await call('adm', { action: 'proxyApprove', revision: 1, note: '電話で確認' });
  const rec = await get('projects/p1/approvals/build-r1-approve');
  assert.equal(rec.proxy, true); assert.equal(rec.actorRole, 'admin'); assert.equal(rec.note, '電話で確認');
  assert.equal((await get('projects/p1')).build.approvedVia, 'proxy');
});

test('Q04: withdraw（note 必須）で declared に戻り、再 submit は revision 2・過去の記録は残る（追記のみ）', async () => {
  await call('devA', { action: 'declare', stagingUrl: URL_OK }); await call('devA', { action: 'submit' });
  const before = await get('projects/p1/approvals/build-r1-submit');
  await call('devA', { action: 'withdraw', note: 'URL を直す' });
  assert.equal((await get('projects/p1')).build.status, 'declared');
  await call('devA', { action: 'submit' });
  assert.equal((await get('projects/p1')).build.revision, 2);
  assert.deepEqual(await buildApprovals(), ['build-r1-submit', 'build-r1-withdraw', 'build-r2-submit']);
  assert.deepEqual(await get('projects/p1/approvals/build-r1-submit'), before, '過去の記録が変わった');
});

test('Q04: 同じ操作の 2 回目は何も書かず WARN build.transition.duplicate（無音にしない）', async () => {
  await call('devA', { action: 'declare', stagingUrl: URL_OK }); await call('devA', { action: 'submit' });
  await call('cli', { action: 'approve', revision: 1 });
  log.logs.length = 0;
  await call('cli', { action: 'approve', revision: 1 });
  assert.ok(log.logs.some((l) => l[0] === 'warn' && l[1] === 'build.transition.duplicate'), JSON.stringify(log.logs));
  assert.equal((await get('projects/p1')).build.status, 'approved');
});

test('Q01: archived の案件は拒否', async () => {
  await db.doc('projects/p1').update({ archived: true });
  await assert.rejects(call('devA', { action: 'declare', stagingUrl: URL_OK }), rejects('failed-precondition'));
});

test('Q03: reopen は品質が依頼中・完了なら quality-started、依頼前なら declared に戻る', async () => {
  await call('devA', { action: 'declare', stagingUrl: URL_OK }); await call('devA', { action: 'submit' }); await call('cli', { action: 'approve', revision: 1 });
  await db.doc('projects/p1').update({ quality: { status: 'requested', checklistVersion: 1, total: 1, done: 0, revision: 1 } });
  await assert.rejects(call('devA', { action: 'reopen', note: '直す' }), rejects('failed-precondition', { reason: 'quality-started' }));
  await db.doc('projects/p1').update({ quality: { status: 'draft', checklistVersion: 1, total: 1, done: 0 } });
  await call('devA', { action: 'reopen', note: '直す' });
  assert.equal((await get('projects/p1')).build.status, 'declared');
});

test('Q04: 承認後の updateUrl は再承認不要・urlSeq+1・記録 build-u1（previousUrl つき）', async () => {
  await call('devA', { action: 'declare', stagingUrl: URL_OK }); await call('devA', { action: 'submit' }); await call('cli', { action: 'approve', revision: 1 });
  await call('devA', { action: 'updateUrl', stagingUrl: 'https://staging2.example.jp' });
  const b = (await get('projects/p1')).build;
  assert.equal(b.status, 'approved'); assert.equal(b.urlSeq, 1); assert.equal(b.stagingUrl, 'https://staging2.example.jp');
  const rec = await get('projects/p1/approvals/build-u1');
  assert.equal(rec.previousUrl, URL_OK);
});

// ---------- U5（IMPL_PLAN_STUDIO_HTML_IO REF-28）: 依頼中の再承認があるときの制作。追記だけ ----------
const REFINE_REQ = { status: 'requested', revision: 2, requestedAt: T, contentHash: 'f'.repeat(64), changedPages: ['a-home'] };
test('REF-28 declare・submit・approve・proxyApprove は refine requested で design-refine-pending（何も書かない）。none なら通る', async () => {
  await db.doc('projects/p1').update({ 'design.refine': REFINE_REQ });
  const pend = rejects('failed-precondition', { reason: 'design-refine-pending' });
  await assert.rejects(call('devA', { action: 'declare', stagingUrl: URL_OK }), pend);
  assert.equal((await get('projects/p1')).build, undefined);
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 2 } });
  await call('devA', { action: 'declare', stagingUrl: URL_OK });
  await db.doc('projects/p1').update({ 'design.refine': REFINE_REQ });
  await assert.rejects(call('devA', { action: 'submit' }), pend);
  assert.equal((await get('projects/p1')).build.status, 'declared');
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 2 } });
  await call('devA', { action: 'submit' });
  await db.doc('projects/p1').update({ 'design.refine': REFINE_REQ });
  await assert.rejects(call('cli', { action: 'approve', revision: 1 }), pend);
  await assert.rejects(call('adm', { action: 'proxyApprove', revision: 1, note: '電話で承認' }), pend);
  assert.equal((await get('projects/p1')).build.status, 'requested');
  assert.ok(!(await buildApprovals()).includes('build-r1-approve'));
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 2 } });
  await call('cli', { action: 'approve', revision: 1 });
  assert.equal((await get('projects/p1')).build.status, 'approved');
});

test('REF-28 updateUrl・withdraw・reopen は refine requested でも止めない（P-17）', async () => {
  await call('devA', { action: 'declare', stagingUrl: URL_OK }); await call('devA', { action: 'submit' });
  await db.doc('projects/p1').update({ 'design.refine': REFINE_REQ });
  await call('devA', { action: 'withdraw', note: '差し戻し' });
  assert.equal((await get('projects/p1')).build.status, 'declared');
  await call('devA', { action: 'updateUrl', stagingUrl: 'https://staging3.example.jp' });
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 2 } });
  await call('devA', { action: 'submit' }); await call('cli', { action: 'approve', revision: 2 });
  await db.doc('projects/p1').update({ 'design.refine': REFINE_REQ });
  await call('devA', { action: 'updateUrl', stagingUrl: 'https://staging4.example.jp' });
  await call('devA', { action: 'reopen', note: 'やり直し' });
  assert.equal((await get('projects/p1')).build.status, 'declared');
});
