// transitionDesignRefine（functions/src/design/transitionRefine.ts。IMPL_PLAN_STUDIO_HTML_IO U4・DATA §3・§4・§5・REQ §9A・THREAT SO-SEC-HIO-12）。npm run test:functions からだけ動く。
// 本体 handleTransitionDesignRefine を Admin SDK（Firestore エミュレータ）で直接呼ぶ。REF-25〜27（AC-HIO-31〜33）・HIO-TEST-12・P-21（off でも withdraw）
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { auth, db, EDITOR_DENY, freq, get, ids, makeLog, reset, rejects, seed, seedPartnerDev, sha256hex, studioHtml, T } from './design-fixture.mjs';
import { REFINE_SELECTED, seedApprovedDesign } from './design-refine-fixture.mjs';

const { handleTransitionDesignRefine } = freq('./lib/design/transitionRefine.js');
const { handleSubmitDesignRefine, refineWorkHashOf } = freq('./lib/design/submitRefine.js');
const { handleTransitionDesign } = freq('./lib/design/transition.js');
const CANARY = 'CANARY-TRFN-77de';
const NOTE = `電話で承認をいただきました ${CANARY}`;
let log; let clock; let smHash; let hash;
const ON = { mode: 'on' };
const deps = (o = {}) => ({ db, now: () => clock, log: log.logger, flags: ON, htmlIo: 'on', ...o });
const call = (uid, data, o = {}) => handleTransitionDesignRefine({ auth: uid ? auth(uid, o.auth) : null, data: { projectId: 'p1', ...data } }, deps(o.deps));
const withdraw = (uid, d = {}, o) => call(uid, { action: 'withdraw', revision: 2, note: NOTE, ...d }, o);
const approve = (uid, d = {}, o) => call(uid, { action: 'approve', revision: 2, contentHash: hash, variant: REFINE_SELECTED, ...d }, o);
const proxy = (uid, d = {}, o) => call(uid, { action: 'proxyApprove', revision: 2, contentHash: hash, variant: REFINE_SELECTED, note: NOTE, ...d }, o);
const reason = (r) => rejects('failed-precondition', { reason: r });
const records = async () => (await ids('projects/p1/approvals')).filter((x) => /^design-r[2-9]/.test(x));

/** 系列の a-shop を手直しして r2（再承認の版）を依頼した状態にする */
async function request(o = {}) {
  const html = studioHtml('a-shop', '<p>手直し</p>');
  const sha = sha256hex(html);
  await db.doc(`projects/p1/designRefine/r1/html/${sha}`).set({ schemaVersion: 1, html, bytes: Buffer.byteLength(html, 'utf8'), htmlSha256: sha, createdAt: T });
  await db.doc('projects/p1/designRefine/r1/pages/a-shop').update({ cur: 1, curSha: sha });
  const pages = [];
  for (const pageKey of ['a-home', 'a-shop', 'a-contact']) pages.push({ pageKey, curSha: (await db.doc(`projects/p1/designRefine/r1/pages/${pageKey}`).get()).data().curSha });
  const out = await handleSubmitDesignRefine({ auth: auth('devA'), data: { projectId: 'p1', expectRefineHash: await refineWorkHashOf(pages), acks: [{ pageKey: 'a-shop', sha }] } }, deps(o.deps));
  hash = out.contentHash; clock += 1000; log.logs.length = 0;
  return out;
}
async function setup(o = {}) {
  await reset(); await seed(); await seedPartnerDev();
  ({ smHash } = await seed());
  await seedApprovedDesign({ series: true, customerVisible: true, ...o });
  await db.doc('projects/p1/designVersions/r1').update({ 'basis.sitemapContentHash': smHash });
  log = makeLog(); clock = T + 1000;
}
beforeEach(async () => { await setup(); await request(); });

test('REF-25 お客様の承認: design.refine は {status:none, revision} を残し、approvedRevision・contentHash が進む。status・selected・sitemapRevision は不変。承認記録は kind design・versionKind refine', async () => {
  const before = await get('projects/p1');
  const out = await approve('cli');
  assert.deepEqual(out, { revision: 2, refineStatus: 'none' });
  const p = await get('projects/p1');
  assert.deepEqual(p.design.refine, { status: 'none', revision: 2 });
  assert.equal(p.design.status, 'approved'); assert.equal(p.design.revision, 2); assert.equal(p.design.approvedRevision, 2); assert.equal(p.design.contentHash, hash);
  assert.equal(p.design.approvalId, 'design-r2-approve'); assert.equal(p.design.approvedBy, 'cli'); assert.ok(!('approvedVia' in p.design));
  assert.equal(p.design.selected, before.design.selected); assert.equal(p.design.sitemapRevision, before.design.sitemapRevision);
  const rec = await get('projects/p1/approvals/design-r2-approve');
  assert.equal(rec.kind, 'design'); assert.equal(rec.versionKind, 'refine'); assert.equal(rec.changedPageCount, 1); assert.equal(rec.action, 'approve'); assert.equal(rec.side, 'client');
  assert.equal(rec.contentHash, hash); assert.equal(rec.variant, REFINE_SELECTED); assert.ok(!('proxy' in rec));
  for (const k of ['ack', 'acks', 'rootRevision', 'sha', 'html']) assert.ok(!(k in rec), k);
  assert.ok(log.logs.some(([, m, f]) => m === 'design.transitionRefine' && f.status === 'approved'));
});

test('REF-26 代理承認（admin）: approvedVia proxy・proxy true・理由。ログに理由の中身が出ない（カナリア 0）。本人の承認は前回の代理の印を消す', async () => {
  await proxy('adm');
  const p = await get('projects/p1');
  assert.equal(p.design.approvedVia, 'proxy'); assert.equal(p.design.approvedRevision, 2); assert.deepEqual(p.design.refine, { status: 'none', revision: 2 });
  const rec = await get('projects/p1/approvals/design-r2-proxyApprove');
  assert.equal(rec.proxy, true); assert.equal(rec.note, NOTE); assert.equal(rec.actorRole, 'admin'); assert.equal(rec.versionKind, 'refine'); assert.equal(rec.action, 'approve');
  assert.ok(!JSON.stringify(log.logs).includes(CANARY), 'ログに理由が出ない');
});

test('REF-27 取り下げ: 社内（admin・担当の社内開発者）。refine は none・revision を残し、承認済みの版・status は不変。次の依頼は新しい版の番号（r3）', async () => {
  const before = await get('projects/p1');
  await withdraw('devA');
  const p = await get('projects/p1');
  assert.deepEqual(p.design.refine, { status: 'none', revision: 2 });
  for (const k of ['status', 'revision', 'approvedRevision', 'selected', 'contentHash']) assert.equal(p.design[k], before.design[k], k);
  const rec = await get('projects/p1/approvals/design-r2-withdraw');
  assert.equal(rec.versionKind, 'refine'); assert.equal(rec.note, NOTE); assert.equal(rec.action, 'withdraw'); assert.equal(rec.side, 'afro');
  assert.ok(!JSON.stringify(log.logs).includes(CANARY));
  const out = await request();
  assert.equal(out.revision, 3);
  assert.deepEqual(await records(), ['design-r2-submit', 'design-r2-withdraw', 'design-r3-submit']);
});

test('P-21 STUDIO_HTML_IO=off: 社内・admin の withdraw は通る。approve・proxyApprove は disabled（書かない）。STUDIO_AI_MODE=off も同じ', async () => {
  await assert.rejects(approve('cli', {}, { deps: { htmlIo: 'off' } }), reason('disabled'));
  await assert.rejects(proxy('adm', {}, { deps: { htmlIo: undefined } }), reason('disabled'));
  await assert.rejects(approve('cli', {}, { deps: { flags: { mode: 'off' } } }), reason('disabled'));
  assert.deepEqual(await records(), ['design-r2-submit']);
  await withdraw('adm', {}, { deps: { htmlIo: 'off' } });
  assert.deepEqual((await get('projects/p1')).design.refine, { status: 'none', revision: 2 });
});

test('P-21 off の withdraw でも権限は守る（お客様・協力会社・担当外は拒否）', async () => {
  for (const [name, uid, o, code] of EDITOR_DENY) await assert.rejects(withdraw(uid, {}, { auth: o, deps: { htmlIo: 'off' } }), rejects(code), name);
  await assert.rejects(withdraw('devP', {}, { deps: { htmlIo: 'off' } }), rejects('permission-denied'), '協力会社の担当');
  assert.equal((await get('projects/p1')).design.refine.status, 'requested');
});

test('認可行列: approve＝お客様本人だけ／proxyApprove＝admin だけ／withdraw＝admin・担当の社内開発者（お客様・協力会社は拒否）', async () => {
  for (const uid of [null, 'devA', 'adm', 'cli2', 'devP', 'ptn']) await assert.rejects(approve(uid), rejects(uid ? 'permission-denied' : 'unauthenticated'), `approve ${uid}`);
  for (const uid of [null, 'devA', 'cli', 'cli2', 'devP', 'ptn', 'off']) await assert.rejects(proxy(uid), rejects(uid ? 'permission-denied' : 'unauthenticated'), `proxy ${uid}`);
  for (const uid of ['cli', 'cli2', 'devB', 'devP', 'ptn']) await assert.rejects(withdraw(uid), rejects('permission-denied'), `withdraw ${uid}`);
  assert.equal((await get('projects/p1')).design.refine.status, 'requested');
  assert.deepEqual(await records(), ['design-r2-submit']);
});

test('HIO-TEST-12 照合: revision・contentHash・variant が違えば拒否。requested でなければ state。何も書かない', async () => {
  await assert.rejects(approve('cli', { revision: 1 }), rejects('aborted'), 'revision 違い');
  await assert.rejects(approve('cli', { revision: 3 }), rejects('aborted'));
  await assert.rejects(approve('cli', { contentHash: 'a'.repeat(64) }), rejects('aborted'), 'contentHash 違い');
  await assert.rejects(approve('cli', { variant: 'minimal' }), rejects('invalid-argument'), 'variant 違い');
  await assert.rejects(proxy('adm', { contentHash: 'a'.repeat(64) }), rejects('aborted'));
  await assert.rejects(proxy('adm', { variant: 'premium' }), rejects('invalid-argument'));
  assert.deepEqual(await records(), ['design-r2-submit']);
  assert.equal((await get('projects/p1')).design.refine.status, 'requested');
  await approve('cli');
  for (const f of [() => withdraw('devA'), () => proxy('adm')]) await assert.rejects(f(), (e) => ['aborted', 'failed-precondition'].includes(e.code));
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 2 } });
  await assert.rejects(withdraw('devA', { revision: 3 }), reason('state'));
});

test('requested でない（refine が無い）: approve・withdraw は state', async () => {
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 2 } });
  await assert.rejects(approve('cli'), reason('state'));
  await assert.rejects(withdraw('devA'), reason('state'));
  await db.doc('projects/p1').update({ 'design.refine': null });
  await assert.rejects(withdraw('devA'), reason('state'));
});

test('SO-INT internal の版（customerVisible=false）: お客様の承認は拒否（not-customer-visible）・代理承認は通る', async () => {
  await setup(); await request({ deps: { htmlIo: 'internal', flags: { mode: 'internal' } } });
  assert.equal((await get('projects/p1/designVersions/r2')).customerVisible, false);
  await assert.rejects(approve('cli', {}, { deps: { htmlIo: 'internal', flags: { mode: 'internal' } } }), reason('not-customer-visible'));
  await proxy('adm', {}, { deps: { htmlIo: 'internal', flags: { mode: 'internal' } } });
  assert.equal((await get('projects/p1')).design.approvedRevision, 2);
});

test('SO-SEC-19 前提: サイトマップ・要件定義書が承認済みでなければ拒否。サイトマップの版が design.sitemapRevision と違えば sitemap-version-mismatch。archived は拒否', async () => {
  await db.doc('projects/p1').update({ 'sitemap.status': 'draft' });
  await assert.rejects(approve('cli'), reason('sitemap-not-approved'));
  await db.doc('projects/p1').update({ 'sitemap.status': 'approved', 'design.sitemapRevision': 9 });
  await assert.rejects(proxy('adm'), reason('sitemap-version-mismatch'));
  await db.doc('projects/p1').update({ 'design.sitemapRevision': 1, 'requirements.status': 'draft' });
  await assert.rejects(approve('cli'), reason('req-not-approved'));
  await db.doc('projects/p1').update({ 'requirements.status': 'approved', archived: true });
  await assert.rejects(approve('cli'), reason('archived')); await assert.rejects(withdraw('devA'), reason('archived'));
  assert.deepEqual(await records(), ['design-r2-submit']);
});

test('版が kind refine でない・prevApprovedRevision が今の承認と違う → state（承認しない）。取り下げは版が欠けても通る', async () => {
  await db.doc('projects/p1/designVersions/r2').update({ prevApprovedRevision: 5 });
  await assert.rejects(approve('cli'), reason('state'));
  await db.doc('projects/p1/designVersions/r2').update({ prevApprovedRevision: 1, kind: 'x' });
  await assert.rejects(proxy('adm'), reason('state'));
  await db.doc('projects/p1/designVersions/r2').delete();
  await withdraw('adm');
  assert.equal((await get('projects/p1')).design.refine.status, 'none');
});

test('冪等: 同じ人の再送は duplicate（何も書かない・warn）。別の人が同じ ID を取りに来たら conflict', async () => {
  await approve('cli');
  const snap = JSON.stringify(await get('projects/p1'));
  log.logs.length = 0;
  assert.deepEqual(await approve('cli'), { revision: 2, refineStatus: 'none', duplicate: true });
  assert.equal(JSON.stringify(await get('projects/p1')), snap);
  assert.ok(log.logs.some(([lv, m]) => lv === 'warn' && m === 'design.transitionRefine.duplicate'));
  await assert.rejects(approve('cli2'), rejects('permission-denied'));
  await setup(); await request(); await withdraw('devA');
  assert.equal((await withdraw('devA')).duplicate, true);
  await assert.rejects(withdraw('adm'), rejects('aborted'));
});

test('入力は厳格: 未知のキー・action ごとの不足/余分・note の形', async () => {
  const bad = (data) => assert.rejects(call('cli', { revision: 2, ...data }), rejects('invalid-argument'));
  await bad({ action: 'approve', contentHash: hash, variant: REFINE_SELECTED, note: 'x' });
  await bad({ action: 'approve', contentHash: hash, variant: REFINE_SELECTED, side: 'afro' });
  await bad({ action: 'approve', contentHash: hash });
  await bad({ action: 'withdraw', note: NOTE, contentHash: hash });
  await bad({ action: 'withdraw' });
  await bad({ action: 'withdraw', note: '' });
  await bad({ action: 'reopen', note: NOTE });
  await bad({ action: 'proxyApprove', contentHash: hash, variant: REFINE_SELECTED });
  assert.deepEqual(await records(), ['design-r2-submit']);
});

test('旧 transitionDesign は refine の依頼中に withdraw・approve しない（要約の status は draft/requested/approved のままで、approve は state）', async () => {
  const d = { db, now: () => clock, log: log.logger };
  await assert.rejects(handleTransitionDesign({ auth: auth('cli'), data: { projectId: 'p1', action: 'approve', revision: 1, contentHash: 'e'.repeat(64), variant: REFINE_SELECTED } }, d), (e) => e.code === 'failed-precondition' || e.code === 'aborted');
  assert.equal((await get('projects/p1')).design.refine.status, 'requested');
});
