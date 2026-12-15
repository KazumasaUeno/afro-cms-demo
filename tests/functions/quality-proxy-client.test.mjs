// 品質チェックの「お客様側の代理チェック」checkQuality proxyClient（functions/src/quality/check.ts・core.ts）。npm run test:functions からだけ動く
// 決定 2026-12-14「代理承認も可能に」: admin だけ・依頼後だけ・印は side=client＋proxy:true・hash の入力（uid・at）は変えない
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { auth, db, freq, get, makeLog, reset, rejects, seed, T } from './design-fixture.mjs';

const { handleCheckQuality } = freq('./lib/quality/check.js');
const { handleTransitionQuality } = freq('./lib/quality/transition.js');
const { checksHash, checksDigest } = freq('./lib/shared/quality/registry.js');

const CL = { version: 1, hash: 'hash-v1', itemIds: ['a1', 'a2', 'a3'] };
const resolveChecklist = (v) => (v === 1 ? { ok: true, checklist: CL } : { ok: false, code: 'checklist-missing' });
let log; let clock;
const deps = () => ({ db, now: () => clock, log: log.logger, resolveChecklist });
const chk = (uid, ops, extra = {}) => handleCheckQuality({ auth: uid ? auth(uid) : null, data: { projectId: 'p1', checklistVersion: 1, ops, ...extra } }, deps());
const proxy = (uid, ops) => chk(uid, ops, { proxyClient: true });
const trn = (uid, data) => handleTransitionQuality({ auth: uid ? auth(uid) : null, data: { projectId: 'p1', ...data } }, deps());
const all = (checked = true) => CL.itemIds.map((itemId) => ({ itemId, checked }));
const current = () => get('projects/p1/quality/current');
const hashOf = (c, rev = 1) => checksHash({ projectId: 'p1', revision: rev, checklistVersion: 1, checklistHash: 'hash-v1', items: checksDigest(c.items, CL.itemIds) });

beforeEach(async () => {
  await reset(); log = makeLog(); clock = T;
  await seed();
  await db.doc('projects/p1').update({ design: { status: 'approved', revision: 1 }, build: { status: 'approved', revision: 1, approvedRevision: 1, stagingUrl: 'https://s.example.jp' } });
});

test('admin の proxyClient は依頼後に通り、side=client・proxy:true・admin の uid で印が付く。afro 側は触れない', async () => {
  await chk('devA', all());
  await trn('devA', { action: 'submit', revision: 0 });
  const out = await proxy('adm', all());
  assert.equal(out.changed, 3); assert.equal(out.done, 3);
  const c = await current();
  for (const id of CL.itemIds) {
    assert.equal(c.items[id].client.proxy, true); assert.equal(c.items[id].client.uid, 'adm');
    assert.equal(c.items[id].afro.uid, 'devA'); assert.equal(c.items[id].afro.proxy, undefined);
  }
  const ok = log.logs.filter(([, m, f]) => m === 'quality.check' && f.status === 'ok').pop();
  assert.equal(ok[2].side, 'client'); assert.equal(ok[2].proxy, true);
  assert.ok(!JSON.stringify(log.logs).includes('proxyClient'));
});

test('代理の checked:false は代理で付けた印だけ外し、お客様本人の印は外さない', async () => {
  await chk('devA', [{ itemId: 'a1', checked: true }]);
  await trn('devA', { action: 'submit', revision: 0 });
  await chk('cli', [{ itemId: 'a1', checked: true }]);
  await proxy('adm', [{ itemId: 'a2', checked: true }]);
  const out = await proxy('adm', [{ itemId: 'a1', checked: false }, { itemId: 'a2', checked: false }]);
  assert.equal(out.changed, 1);
  const c = await current();
  assert.equal(c.items.a1.client.uid, 'cli'); assert.equal(c.items.a1.client.proxy, undefined);
  assert.equal(c.items.a2, undefined);
});

test('認可・状態: developer・お客様の proxyClient は permission-denied。依頼前（draft・未作成）は not-requested。完了後は拒否。未ログインは unauthenticated', async () => {
  await chk('devA', all());
  await assert.rejects(proxy('adm', all()), rejects('failed-precondition', { reason: 'not-requested' }));
  await trn('devA', { action: 'submit', revision: 0 });
  await assert.rejects(proxy('devA', all()), rejects('permission-denied'));
  await assert.rejects(proxy('devB', all()), rejects('permission-denied'));
  await assert.rejects(proxy('cli', all()), rejects('permission-denied'));
  await assert.rejects(proxy(null, all()), rejects('unauthenticated'));
  const c = await current();
  assert.ok(CL.itemIds.every((id) => !c.items[id].client));
  await proxy('adm', all());
  const after = await current();
  await trn('adm', { action: 'proxyComplete', revision: 1, editSeq: after.editSeq, checksHash: hashOf(after), note: '代理で完了' });
  await assert.rejects(proxy('adm', all(false)), rejects('failed-precondition', { reason: 'completed' }));
});

test('入力: proxyClient は true だけ（false・文字列は invalid-argument）。未知キーは従来どおり invalid-argument', async () => {
  await chk('devA', all());
  await trn('devA', { action: 'submit', revision: 0 });
  for (const v of [false, 'true', 1, null]) await assert.rejects(chk('adm', all(), { proxyClient: v }), rejects('invalid-argument'), String(v));
  await assert.rejects(chk('adm', all(), { proxyClient: true, side: 'client' }), rejects('invalid-argument'));
  await assert.rejects(chk('adm', all(), { asClient: true }), rejects('invalid-argument'));
});

test('代理で全項目＋afro 全項目のあと proxyComplete が通り、hash は代理印の有無に依らない（uid・at だけ）。承認記録は proxy:true', async () => {
  await chk('devA', all());
  await trn('devA', { action: 'submit', revision: 0 });
  await proxy('adm', all());
  const c = await current();
  const hash = hashOf(c);
  // proxy フラグは hash の入力に入らない（フラグを落としても同じ hash）
  const stripped = JSON.parse(JSON.stringify(c)); for (const id of CL.itemIds) delete stripped.items[id].client.proxy;
  assert.equal(hashOf(stripped), hash);
  await trn('adm', { action: 'proxyComplete', revision: 1, editSeq: c.editSeq, checksHash: hash, note: '代理で完了' });
  const p = await get('projects/p1');
  assert.equal(p.quality.status, 'completed'); assert.equal(p.quality.completedVia, 'proxy');
  assert.equal((await get('projects/p1/approvals/quality-r1-approve')).proxy, true);
});

test('お客様本人のチェックは従来どおり（proxy フラグなし）。代理のあとにお客様が外して付け直すと本人の印になる', async () => {
  await chk('devA', all());
  await trn('devA', { action: 'submit', revision: 0 });
  await chk('cli', all());
  const c = await current();
  for (const id of CL.itemIds) { assert.equal(c.items[id].client.uid, 'cli'); assert.equal(c.items[id].client.proxy, undefined); }
  await proxy('adm', all(false)); // 本人の印は代理では外れない
  assert.equal((await current()).items.a1.client.uid, 'cli');
  await proxy('adm', [{ itemId: 'a1', checked: true }]); // 既にある印は付け直さない
  assert.equal((await current()).items.a1.client.proxy, undefined);
});

// ---------- U5（IMPL_PLAN_STUDIO_HTML_IO REF-28・P-17）: 代理のチェックも依頼中の再承認で止まる。追記だけ ----------
test('REF-28 proxyClient × refine requested → design-refine-pending（印を付けない）。none なら通る', async () => {
  await chk('devA', all());
  await trn('devA', { action: 'submit', revision: 0 });
  await db.doc('projects/p1').update({ 'design.refine': { status: 'requested', revision: 2, requestedAt: T, contentHash: 'f'.repeat(64), changedPages: ['a-home'] } });
  await assert.rejects(proxy('adm', all()), rejects('failed-precondition', { reason: 'design-refine-pending' }));
  const c = await current();
  assert.ok(CL.itemIds.every((id) => !c.items[id].client));
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 2 } });
  assert.equal((await proxy('adm', all())).changed, 3);
});

// ---------- 12-15 CR Minor: 完了の承認記録にお客様側の代理の印の件数（proxyClientCount）を残す。本人の完了でも。0 件なら置かない ----------
test('proxyClientCount: 代理 2 件＋本人 1 件でお客様本人が完了 → 記録に 2。代理で全件の proxyComplete → 3。代理なし → 置かない', async () => {
  await chk('devA', all());
  await trn('devA', { action: 'submit', revision: 0 });
  await proxy('adm', [{ itemId: 'a1', checked: true }, { itemId: 'a2', checked: true }]);
  await chk('cli', [{ itemId: 'a3', checked: true }]);
  let c = await current();
  await trn('cli', { action: 'complete', revision: 1, editSeq: c.editSeq, checksHash: hashOf(c) });
  const rec = await get('projects/p1/approvals/quality-r1-approve');
  assert.equal(rec.proxyClientCount, 2); assert.equal(rec.proxy, undefined);
});

test('proxyClientCount: 代理で全件 → proxyComplete の記録に 3 ／ お客様本人だけ → 記録に無い', async () => {
  await chk('devA', all());
  await trn('devA', { action: 'submit', revision: 0 });
  await proxy('adm', all());
  const c = await current();
  await trn('adm', { action: 'proxyComplete', revision: 1, editSeq: c.editSeq, checksHash: hashOf(c), note: '代理で完了' });
  assert.equal((await get('projects/p1/approvals/quality-r1-approve')).proxyClientCount, 3);
});

test('proxyClientCount: お客様本人だけで完了 → 記録に置かない', async () => {
  await chk('devA', all());
  await trn('devA', { action: 'submit', revision: 0 });
  await chk('cli', all());
  const c = await current();
  await trn('cli', { action: 'complete', revision: 1, editSeq: c.editSeq, checksHash: hashOf(c) });
  assert.equal('proxyClientCount' in (await get('projects/p1/approvals/quality-r1-approve')), false);
});
