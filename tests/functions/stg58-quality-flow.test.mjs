// 品質チェック checkQuality / transitionQuality（functions/src/quality/*.ts。DATA §2.2・§2.4・§2.5・§5.2）。npm run test:functions からだけ動く（INT で実行）
// 登録簿は空（NC-3）なので、版は deps.resolveChecklist で注入する（本番コードは shared/quality/registry の resolveChecklist が既定）
// 対応: Q06〜Q14・Q16・X03・ST-14・ST-15
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { auth, db, freq, get, ids, makeLog, reset, rejects, seed, T } from './design-fixture.mjs';

const { handleCheckQuality } = freq('./lib/quality/check.js');
const { handleTransitionQuality } = freq('./lib/quality/transition.js');
const { checksHash } = freq('./lib/shared/quality/registry.js');
void createRequire;

const CL = { version: 1, hash: 'hash-v1', itemIds: ['a1', 'a2', 'a3'] };
const resolveChecklist = (v) => (v === 1 ? { ok: true, checklist: CL } : { ok: false, code: 'checklist-missing' });
let log; let clock;
const deps = (o = {}) => ({ db, now: () => clock, log: log.logger, resolveChecklist, ...o });
const chk = (uid, ops, o = {}) => handleCheckQuality({ auth: uid ? auth(uid) : null, data: { projectId: 'p1', checklistVersion: 1, ops, ...(o.extra ?? {}) } }, deps(o.deps));
const trn = (uid, data) => handleTransitionQuality({ auth: uid ? auth(uid) : null, data: { projectId: 'p1', ...data } }, deps());
const all = (checked = true) => CL.itemIds.map((itemId) => ({ itemId, checked }));
const current = () => get('projects/p1/quality/current');
const qApprovals = async () => (await ids('projects/p1/approvals')).filter((x) => x.startsWith('quality-'));

beforeEach(async () => {
  await reset(); log = makeLog(); clock = T;
  await seed();
  await db.doc('projects/p1').update({ design: { status: 'approved', revision: 1 }, build: { status: 'approved', revision: 1, approvedRevision: 1, stagingUrl: 'https://s.example.jp' } });
});

async function bothChecked() {
  await chk('devA', all());
  await trn('devA', { action: 'submit', revision: 0 });
  await chk('cli', all());
}

test('NC-3: 登録簿に無い版（既定の resolveChecklist で版 2）は checklist-missing。依頼も current も作らない', async () => {
  await assert.rejects(handleCheckQuality({ auth: auth('devA'), data: { projectId: 'p1', checklistVersion: 2, ops: all() } }, { db, now: () => T, log: log.logger }),
    rejects('failed-precondition', { reason: 'checklist-missing' }));
  assert.equal(await current(), undefined);
  assert.equal((await get('projects/p1')).quality, undefined);
});

test('Q06: build が approved でなければ拒否（build-not-approved）', async () => {
  await db.doc('projects/p1').update({ build: { status: 'requested', revision: 1 } });
  await assert.rejects(chk('devA', all()), rejects('failed-precondition'));
  assert.equal(await current(), undefined);
});

test('Q07・Q08: 側はサーバーが決める（開発者＝afro・お客様＝client）。name は accounts から。偽の side は入力段階で拒否', async () => {
  await assert.rejects(chk('devA', all(), { extra: { side: 'client' } }), rejects('invalid-argument'));
  await chk('devA', [{ itemId: 'a1', checked: true }]);
  const c = await current();
  assert.equal(c.items.a1.afro.uid, 'devA'); assert.equal(c.items.a1.afro.name, '名前devA'); assert.equal(c.items.a1.client, undefined);
  assert.equal(c.checklistVersion, 1); assert.equal(c.checklistHash, 'hash-v1'); assert.equal(c.editSeq, 1);
  const p = (await get('projects/p1')).quality;
  assert.equal(p.status, 'draft'); assert.equal(p.total, 3); assert.equal(p.done, 0);
});

test('Q10・Q14: 版に無い項目 ID・存在しない版は拒否し何も書かない', async () => {
  await assert.rejects(chk('devA', [{ itemId: 'zz', checked: true }]), rejects('invalid-argument'));
  await assert.rejects(handleCheckQuality({ auth: auth('devA'), data: { projectId: 'p1', checklistVersion: 9, ops: all() } }, deps()), rejects('failed-precondition', { reason: 'checklist-missing' }));
  assert.equal(await current(), undefined);
});

test('Q10: 版は最初の書き込みで固定。途中で別の版を指定すると拒否（F-3）', async () => {
  await chk('devA', [{ itemId: 'a1', checked: true }]);
  const other = (v) => (v === 2 ? { ok: true, checklist: { version: 2, hash: 'h2', itemIds: ['a1'] } } : resolveChecklist(v));
  await assert.rejects(handleCheckQuality({ auth: auth('devA'), data: { projectId: 'p1', checklistVersion: 2, ops: [{ itemId: 'a1', checked: true }] } }, deps({ resolveChecklist: other })), rejects('failed-precondition'));
  assert.equal((await current()).checklistVersion, 1);
});

test('Q11: お客様は依頼前（draft）に付けられない（not-requested）。依頼後は付けられる', async () => {
  await chk('devA', all());
  await assert.rejects(chk('cli', [{ itemId: 'a1', checked: true }]), rejects('failed-precondition', { reason: 'not-requested' }));
  await trn('devA', { action: 'submit', revision: 0 });
  await chk('cli', [{ itemId: 'a1', checked: true }]);
  assert.equal((await current()).items.a1.client.uid, 'cli');
});

test('Q12: 担当外の開発者・他案件のお客様・協力会社は付け外しできない', async () => {
  for (const uid of ['devB', 'cli2', 'ptn', 'off']) await assert.rejects(chk(uid, all()), rejects('permission-denied'), uid);
  assert.equal(await current(), undefined);
});

test('Q13: withdraw（note 必須）でお客様のチェックは消えない', async () => {
  await bothChecked();
  await assert.rejects(trn('devA', { action: 'withdraw', revision: 1 }), rejects('invalid-argument'));
  await trn('devA', { action: 'withdraw', revision: 1, note: '見直す' });
  assert.equal((await get('projects/p1')).quality.status, 'draft');
  assert.equal((await current()).items.a1.client.uid, 'cli');
});

test('Q09: 全項目が両側済みでなければ complete は incomplete {count}', async () => {
  await chk('devA', all()); await trn('devA', { action: 'submit', revision: 0 });
  await chk('cli', [{ itemId: 'a1', checked: true }]);
  const c = await current();
  await assert.rejects(trn('cli', { action: 'complete', revision: 1, editSeq: c.editSeq, checksHash: 'x' }), rejects('failed-precondition', { reason: 'incomplete', count: 2 }));
  assert.equal((await get('projects/p1')).quality.status, 'requested');
});

test('Q09: complete 直前に 1 件外されたら（editSeq 不一致）aborted で完了しない', async () => {
  await bothChecked();
  const c = await current();
  const hash = checksHash({ projectId: 'p1', revision: 1, checklistVersion: 1, checklistHash: 'hash-v1', items: Object.fromEntries(Object.entries(c.items).map(([k, v]) => [k, { afro: { uid: v.afro.uid, at: v.afro.at }, client: { uid: v.client.uid, at: v.client.at } }])) });
  await chk('cli', [{ itemId: 'a2', checked: false }]);
  await assert.rejects(trn('cli', { action: 'complete', revision: 1, editSeq: c.editSeq, checksHash: hash }), rejects('aborted'));
  assert.equal((await get('projects/p1')).quality.status, 'requested');
});

test('Q14・ST-14・Q10: お客様の complete は承認記録に checksHash（項目から再計算した値）を持ち、同じ TX で operation.acceptedAt を書く', async () => {
  await bothChecked();
  const c = await current();
  const items = Object.fromEntries(Object.entries(c.items).map(([k, v]) => [k, { afro: { uid: v.afro.uid, at: v.afro.at }, client: { uid: v.client.uid, at: v.client.at } }]));
  const hash = checksHash({ projectId: 'p1', revision: 1, checklistVersion: 1, checklistHash: 'hash-v1', items });
  await trn('cli', { action: 'complete', revision: 1, editSeq: c.editSeq, checksHash: hash });
  const p = await get('projects/p1');
  assert.equal(p.quality.status, 'completed'); assert.equal(p.quality.done, 3); assert.equal(p.quality.approvalId, 'quality-r1-approve');
  assert.ok(p.operation.acceptedAt, 'operation.acceptedAt');
  assert.equal(p.operation.reviewCount, 0);
  const rec = await get('projects/p1/approvals/quality-r1-approve');
  assert.equal(rec.checksHash, hash); assert.equal(rec.side, 'client'); assert.ok('prevHash' in rec);
  assert.equal(rec.checklistVersion, 1); assert.equal(rec.total, 3); assert.equal(rec.done, 3);
});

test('Q14: checksHash が合わなければ complete しない（記録の hash を偽れない）', async () => {
  await bothChecked(); const c = await current();
  await assert.rejects(trn('cli', { action: 'complete', revision: 1, editSeq: c.editSeq, checksHash: 'forged' }), rejects('aborted'));
  assert.equal((await get('projects/p1')).operation, undefined);
});

test('Q11: 完了後はどのキーも変えない（付け外し・withdraw・再 complete を拒否）', async () => {
  await bothChecked(); const c = await current();
  const items = Object.fromEntries(Object.entries(c.items).map(([k, v]) => [k, { afro: { uid: v.afro.uid, at: v.afro.at }, client: { uid: v.client.uid, at: v.client.at } }]));
  const hash = checksHash({ projectId: 'p1', revision: 1, checklistVersion: 1, checklistHash: 'hash-v1', items });
  await trn('cli', { action: 'complete', revision: 1, editSeq: c.editSeq, checksHash: hash });
  const done = await get('projects/p1');
  await assert.rejects(chk('devA', [{ itemId: 'a1', checked: false }]), rejects('failed-precondition', { reason: 'completed' }));
  await assert.rejects(trn('devA', { action: 'withdraw', revision: 1, note: 'x' }), rejects('failed-precondition'));
  assert.deepEqual((await get('projects/p1')).quality, done.quality);
  assert.deepEqual((await get('projects/p1')).operation, done.operation);
});

test('Q06: 開発者は complete できない。お客様は proxyComplete できない。admin の proxyComplete は note 必須で記録に proxy', async () => {
  await bothChecked(); const c = await current();
  const args = { revision: 1, editSeq: c.editSeq, checksHash: 'x' };
  await assert.rejects(trn('devA', { action: 'complete', ...args }), rejects('permission-denied'));
  await assert.rejects(trn('cli', { action: 'proxyComplete', ...args, note: 'x' }), rejects('permission-denied'));
  await assert.rejects(trn('adm', { action: 'proxyComplete', ...args }), rejects('invalid-argument'));
});

test('ST-15 ②: 2 件目の approve 記録の prevHash は直前の build/quality 記録の hash（連鎖）。build 記録と合わせて null でない', async () => {
  await db.doc('projects/p1/approvals/build-r1-approve').set({ schemaVersion: 1, kind: 'build', action: 'approve', revision: 1, prevHash: null, at: 1 });
  await bothChecked(); const c = await current();
  const items = Object.fromEntries(Object.entries(c.items).map(([k, v]) => [k, { afro: { uid: v.afro.uid, at: v.afro.at }, client: { uid: v.client.uid, at: v.client.at } }]));
  await trn('cli', { action: 'complete', revision: 1, editSeq: c.editSeq, checksHash: checksHash({ projectId: 'p1', revision: 1, checklistVersion: 1, checklistHash: 'hash-v1', items }) });
  const rec = await get('projects/p1/approvals/quality-r1-approve');
  assert.equal(typeof rec.prevHash, 'string'); assert.equal(rec.prevHash.length, 64);
  assert.ok((await qApprovals()).includes('quality-r1-approve'));
});

// ---------- U5（IMPL_PLAN_STUDIO_HTML_IO REF-28・P-17）: 依頼中の再承認があるときの品質チェック。追記だけ ----------
test('REF-28 refine requested: check（開発者・お客様）・submit・complete・proxyComplete は design-refine-pending。withdraw は止めない。none に戻せば進む', async () => {
  const REQ = { status: 'requested', revision: 2, requestedAt: T, contentHash: 'f'.repeat(64), changedPages: ['a-home'] };
  const pend = rejects('failed-precondition', { reason: 'design-refine-pending' });
  await db.doc('projects/p1').update({ 'design.refine': REQ });
  await assert.rejects(chk('devA', all()), pend);
  await assert.rejects(chk('adm', all()), pend);
  assert.equal(await current(), undefined);
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 2 } });
  await chk('devA', all());
  await db.doc('projects/p1').update({ 'design.refine': REQ });
  await assert.rejects(trn('devA', { action: 'submit', revision: 0 }), pend);
  assert.equal((await get('projects/p1')).quality.status, 'draft');
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 2 } });
  await trn('devA', { action: 'submit', revision: 0 });
  await chk('cli', all());
  const c = await current();
  const h = checksHash({ projectId: 'p1', revision: 1, checklistVersion: 1, checklistHash: 'hash-v1', items: freq('./lib/shared/quality/registry.js').checksDigest(c.items, CL.itemIds) });
  await db.doc('projects/p1').update({ 'design.refine': REQ });
  await assert.rejects(trn('cli', { action: 'complete', revision: 1, editSeq: c.editSeq, checksHash: h }), pend);
  await assert.rejects(trn('adm', { action: 'proxyComplete', revision: 1, editSeq: c.editSeq, checksHash: h, note: '代理で完了' }), pend);
  await assert.rejects(chk('cli', all(false)), pend);
  assert.equal((await get('projects/p1')).quality.status, 'requested');
  await trn('devA', { action: 'withdraw', revision: 1, note: '差し戻し' });
  assert.equal((await get('projects/p1')).quality.status, 'draft');
});
