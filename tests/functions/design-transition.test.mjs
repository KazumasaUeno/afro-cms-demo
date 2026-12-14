// デザインの遷移 callable（functions/src/design/transition.ts。LIVE_DESIGN_IMPL_PLAN Q-18・§4 U-F1、LIVE_DESIGN_DATA §2.1・§2.5・§3.1・§3.2・§5）。
// npm run test:functions からだけ動く。本体 handleTransitionDesign を Admin SDK（Firestore エミュレータ）で直接呼ぶ。export（functions/src/index.ts）は INT
// 対応: DATA §3.2 の transition の行（DT-08〜14 の Functions 版）・H-1 の認可行列（action 別）・E-6・X-6・D-11・DT-18/UK-3・sec r3-L-1/L-3
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  auth, db, EDITOR_ALLOW, EDITOR_DENY, freq, fullAnswers, get, ids, makeLog, racing, rejects, reset, seed, T, seedPartnerDev, seedStudio, studioHtml, studioWorkHash, STUDIO_PAGE_KEYS,
} from './design-fixture.mjs';

const { handleSaveDesignAnswers } = freq('./lib/design/save.js');
const { handleSubmitDesign } = freq('./lib/design/submit.js');
const { handleTransitionDesign } = freq('./lib/design/transition.js');
const { summaryUpdate, SUMMARY_KEYS } = freq('./lib/design/common.js');

const CANARY = 'CANARY-DTRN-41ab';
const NOTE = 'お客様のご要望により取り下げます';
let log;
let clock;
let smHash;
let hash;
const deps = (o = {}) => ({ db, now: () => clock, log: log.logger, ...o });
const call = (uid, data, o = {}) => handleTransitionDesign({ auth: uid ? auth(uid, o.auth) : null, data: { projectId: 'p1', ...data } }, deps(o.deps));
const withdraw = (uid, d = {}, o) => call(uid, { action: 'withdraw', revision: 1, note: NOTE, ...d }, o);
const reopen = (uid, d = {}, o) => call(uid, { action: 'reopen', revision: 1, note: 'もう一度調整します', ...d }, o);
const approve = (uid, d = {}, o) => call(uid, { action: 'approve', revision: 1, contentHash: hash, variant: 'creative', ...d }, o);
const proxy = (uid, d = {}, o) => call(uid, { action: 'proxyApprove', revision: 1, contentHash: hash, variant: 'premium', note: '電話で承認をいただきました', ...d }, o);
const project = () => get('projects/p1');
const designApprovals = async () => (await ids('projects/p1/approvals')).filter((x) => x.startsWith('design-'));

/** 追加のアカウント（fixture の 7 件に足す）: 協力会社の開発者（担当外）・無効の admin・無効のお客様・p1 の 2 人目のお客様 */
async function extraAccounts() {
  const acct = (uid, role, o = {}) => db.doc(`accounts/${uid}`).set({
    schemaVersion: 1, status: o.status ?? 'active', email: `${uid}@x.example`, role, name: `名前${uid}`, ...o.extra,
  });
  await Promise.all([
    acct('devP', 'developer', { extra: { affiliation: 'partner', partnerCompany: '協力株式会社' } }),
    acct('admOff', 'admin', { status: 'disabled' }),
    acct('cliOff', 'client', { status: 'disabled', extra: { projectId: 'p1' } }),
    acct('cliB', 'client', { extra: { projectId: 'p1' } }),
  ]);
  await db.doc('accounts/devA').update({ affiliation: 'internal' });
}

/** 回答を保存して r1 を依頼した状態（要約 requested・revision 1） */
async function requested(by = 'devA') {
  await handleSaveDesignAnswers({ auth: auth('devA'), data: { projectId: 'p1', baseEditSeq: 0, answers: fullAnswers() } }, deps());
  clock += 1000;
  ({ contentHash: hash } = await handleSubmitDesign({ auth: auth(by), data: { projectId: 'p1', expectRevision: 0, baseAnswersSeq: 1, copy: 'rule' } }, deps()));
  clock += 1000;
  log.logs.length = 0;
}
/** r1 をお客様が承認した状態 */
async function approved() {
  await requested();
  await approve('cli');
  clock += 1000;
  log.logs.length = 0;
}
async function fresh() {
  await reset();
  clock = T;
  ({ smHash } = await seed());
  await extraAccounts();
}

beforeEach(async () => {
  log = makeLog();
  await fresh();
});

// ---------- 成功と書く形（DATA §2.1・§2.5） ----------
test('selected written from variant: お客様の承認＝要約 approved・selected＝variant・記録 approve（side client・proxy なし）', async () => {
  await requested();
  const before = (await project()).design;
  const out = await approve('cli');
  assert.deepEqual(out, { status: 'approved', revision: 1 });
  const p = await project();
  assert.deepEqual(p.design, {
    ...before, status: 'approved', approvedRevision: 1, approvedAt: p.design.approvedAt, approvedBy: 'cli', approvalId: 'design-r1-approve', selected: 'creative',
  });
  assert.equal(p.design.approvedAt.toMillis(), clock);
  assert.equal(p.updatedBy, 'cli');
  const a = await get('projects/p1/approvals/design-r1-approve');
  assert.deepEqual(a, {
    schemaVersion: 1, kind: 'design', action: 'approve', revision: 1, side: 'client',
    actorUid: 'cli', actorName: '名前cli', actorEmail: 'cli@x.example', at: a.at, actorRole: 'client', contentHash: hash, variant: 'creative',
  });
  assert.deepEqual(await designApprovals(), ['design-r1-approve', 'design-r1-submit']);
  assert.deepEqual(log.logs.map(([l, m, f]) => [l, m, f.status, f.action]), [['info', 'design.transition', 'approved', 'approve']]);
});
test('proxy fields forced by server: 代理＝記録 proxy:true・side afro・actorRole admin・note、要約 approvedVia proxy', async () => {
  await requested();
  const out = await proxy('adm');
  assert.deepEqual(out, { status: 'approved', revision: 1 });
  const a = await get('projects/p1/approvals/design-r1-proxyApprove');
  assert.deepEqual(a, {
    schemaVersion: 1, kind: 'design', action: 'approve', revision: 1, side: 'afro', actorUid: 'adm', actorName: '名前adm', actorEmail: 'adm@x.example',
    at: a.at, actorRole: 'admin', contentHash: hash, variant: 'premium', proxy: true, note: '電話で承認をいただきました',
  });
  const d = (await project()).design;
  assert.equal(d.status, 'approved');
  assert.equal(d.approvedVia, 'proxy');
  assert.equal(d.selected, 'premium');
  assert.equal(d.approvalId, 'design-r1-proxyApprove');
  assert.equal(d.approvedBy, 'adm');
});
test('withdraw: requested → draft（status だけ）＋記録 withdraw（note・side afro）', async () => {
  await requested();
  const before = (await project()).design;
  assert.deepEqual(await withdraw('devA'), { status: 'draft', revision: 1 });
  assert.deepEqual((await project()).design, { ...before, status: 'draft' });
  const a = await get('projects/p1/approvals/design-r1-withdraw');
  assert.deepEqual(a, {
    schemaVersion: 1, kind: 'design', action: 'withdraw', revision: 1, side: 'afro',
    actorUid: 'devA', actorName: '名前devA', actorEmail: 'devA@x.example', at: a.at, actorRole: 'developer', note: NOTE,
  });
});
test('reopen: approved → draft（approvedRevision・selected は残す）＋記録 reopen', async () => {
  await approved();
  const before = (await project()).design;
  assert.deepEqual(await reopen('adm'), { status: 'draft', revision: 1 });
  assert.deepEqual((await project()).design, { ...before, status: 'draft' });
  const a = await get('projects/p1/approvals/design-r1-reopen');
  assert.equal(a.action, 'reopen');
  assert.equal(a.note, 'もう一度調整します');
  assert.equal(a.actorRole, 'admin');
});
test('本人の承認は前回の代理の印（approvedVia）を消す（r1 代理 → やり直し → r2 依頼 → お客様が承認）', async () => {
  await requested();
  await proxy('adm');
  await reopen('devA');
  const r2 = await handleSubmitDesign({ auth: auth('devA'), data: { projectId: 'p1', expectRevision: 1, baseAnswersSeq: 1, copy: 'rule' } }, deps());
  assert.equal(r2.revision, 2);
  await approve('cli', { revision: 2, contentHash: r2.contentHash, variant: 'minimal' });
  const d = (await project()).design;
  assert.equal(d.approvedRevision, 2);
  assert.equal(d.selected, 'minimal');
  assert.equal(d.approvalId, 'design-r2-approve');
  assert.ok(!('approvedVia' in d), 'approvedVia removed');
});
test('D-11 自己依頼 → 自己代理は許可（記録で依頼者と承認者が同じと分かる。表示は U3・U4）', async () => {
  await requested('adm');
  await proxy('adm');
  const s = await get('projects/p1/approvals/design-r1-submit');
  const a = await get('projects/p1/approvals/design-r1-proxyApprove');
  assert.equal(s.actorUid, 'adm');
  assert.equal(a.actorUid, s.actorUid);
  assert.equal(a.proxy, true);
});

// ---------- 認可（H-1・DT-01/DT-02。action 別） ----------
const PARTNER_DENY = ['協力会社の開発者（affiliation partner・担当外）', 'devP', {}, 'permission-denied'];
const EDIT_DENY = [...EDITOR_DENY, PARTNER_DENY];
const APPROVE_DENY = [
  ['未ログイン', null, {}, 'unauthenticated'],
  ['他案件のお客様', 'cli2', {}, 'permission-denied'],
  ['担当の開発者', 'devA', {}, 'permission-denied'],
  ['担当外の開発者', 'devB', {}, 'permission-denied'],
  PARTNER_DENY,
  ['admin', 'adm', {}, 'permission-denied'],
  ['協力会社（役割なし）', 'ptn', {}, 'permission-denied'],
  ['無効（disabled）のお客様', 'cliOff', {}, 'permission-denied'],
  ['メール不一致', 'cli', { email: 'other@x.example' }, 'permission-denied'],
  ['email_verified=false', 'cli', { verified: false }, 'permission-denied'],
];
const PROXY_DENY = [
  ['未ログイン', null, {}, 'unauthenticated'],
  ['担当の開発者', 'devA', {}, 'permission-denied'],
  ['担当外の開発者', 'devB', {}, 'permission-denied'],
  PARTNER_DENY,
  ['自案件のお客様', 'cli', {}, 'permission-denied'],
  ['他案件のお客様', 'cli2', {}, 'permission-denied'],
  ['協力会社（役割なし）', 'ptn', {}, 'permission-denied'],
  ['無効（disabled）の admin', 'admOff', {}, 'permission-denied'],
  ['メール不一致', 'adm', { email: 'other@x.example' }, 'permission-denied'],
  ['email_verified=false', 'adm', { verified: false }, 'permission-denied'],
];
/** [action, 状態を作る, 呼ぶ, 拒否, 許可] */
const MATRIX = [
  ['withdraw', requested, withdraw, EDIT_DENY, EDITOR_ALLOW],
  ['reopen', approved, reopen, EDIT_DENY, EDITOR_ALLOW],
  ['approve', requested, approve, APPROVE_DENY, [['自案件のお客様', 'cli']]],
  ['proxyApprove', requested, proxy, PROXY_DENY, [['admin（担当外）', 'adm']]],
];
for (const [action, setup, run, deny, allow] of MATRIX) {
  test(`authz matrix ${action} (DT-01/DT-02): 拒否 ${deny.length} 件・許可 ${allow.length} 件`, async () => {
    await setup();
    const before = await designApprovals();
    const sum = (await project()).design;
    for (const [name, uid, a, code] of deny) await assert.rejects(run(uid, {}, { auth: a }), rejects(code), name);
    assert.deepEqual(await designApprovals(), before);
    assert.deepEqual((await project()).design, sum);
    for (const [name, uid] of allow) {
      await fresh(); await setup();
      const out = await run(uid);
      assert.equal(out.revision, 1, name);
    }
  });
}
test('approve by other project client / developer / admin denied（担当の開発者・admin も本人の承認はできない）', async () => {
  await requested();
  for (const uid of ['cli2', 'devA', 'adm']) await assert.rejects(approve(uid), rejects('permission-denied'), uid);
  assert.equal((await project()).design.status, 'requested');
});
test('proxyApprove by developer/client denied', async () => {
  await requested();
  for (const uid of ['devA', 'cli']) await assert.rejects(proxy(uid), rejects('permission-denied'), uid);
  assert.deepEqual(await designApprovals(), ['design-r1-submit']);
});
test('assignment removed before TX → denied（担当解除・お客様の案件の付け替え・無効化が TX の直前に起きた）', async () => {
  await requested();
  await assert.rejects(withdraw('devA', {}, { deps: { db: racing('projects/p1', { memberUids: [] }) } }), rejects('permission-denied'));
  await assert.rejects(approve('cli', {}, { deps: { db: racing('accounts/cli', { projectId: 'p2' }) } }), rejects('permission-denied'));
  await db.doc('accounts/cli').update({ projectId: 'p1' });
  await assert.rejects(proxy('adm', {}, { deps: { db: racing('accounts/adm', { status: 'disabled' }) } }), rejects('permission-denied'));
  assert.deepEqual(await designApprovals(), ['design-r1-submit']);
  assert.equal((await project()).design.status, 'requested');
});

// ---------- 入力（action ごとの strictInput） ----------
test('side/actorRole/approvedVia/actor* in input → invalid-argument（全 action）', async () => {
  await requested();
  const extras = [{ side: 'client' }, { actorRole: 'admin' }, { approvedVia: 'proxy' }, { proxy: true }, { actorUid: 'cli' }, { actorName: 'x' }, { actorEmail: 'x@x' }, { selected: 'creative' }, { id: 'design-r1-approve' }, { [CANARY]: 1 }];
  for (const [name, run, uid] of [['withdraw', withdraw, 'devA'], ['reopen', reopen, 'devA'], ['approve', approve, 'cli'], ['proxyApprove', proxy, 'adm']]) {
    for (const x of extras) await assert.rejects(run(uid, x), rejects('invalid-argument', { field: 'input', code: 'unknown_key' }), `${name} ${Object.keys(x)[0]}`);
  }
  assert.deepEqual(await designApprovals(), ['design-r1-submit']);
});
test('strictInput per action: 要らないキー・欠けたキー・形', async () => {
  await requested();
  const cases = [
    [() => approve('cli', { note: '理由' }), { field: 'input', code: 'unknown_key' }],
    [() => withdraw('devA', { contentHash: hash }), { field: 'input', code: 'unknown_key' }],
    [() => withdraw('devA', { variant: 'minimal' }), { field: 'input', code: 'unknown_key' }],
    [() => reopen('devA', { contentHash: hash }), { field: 'input', code: 'unknown_key' }],
    [() => call('adm', { action: 'proxyApprove', revision: 1, contentHash: hash, variant: 'premium' }), { field: 'input', code: 'required' }],
    [() => call('cli', { action: 'approve', revision: 1, contentHash: hash }), { field: 'input', code: 'required' }],
    [() => call('cli', { action: 'approve', revision: 1, variant: 'minimal' }), { field: 'input', code: 'required' }],
    [() => call('devA', { revision: 1, note: NOTE }), { field: 'input', code: 'required' }],
    [() => call('devA', { action: 'submit', revision: 1, note: NOTE }), { field: 'action', code: 'shape' }],
    [() => call('devA', { action: 'delete', revision: 1, note: NOTE }), { field: 'action', code: 'shape' }],
    [() => withdraw('devA', { revision: 0 }), { field: 'revision', code: 'shape' }],
    [() => withdraw('devA', { revision: 51 }), { field: 'revision', code: 'shape' }],
    [() => withdraw('devA', { revision: 1.5 }), { field: 'revision', code: 'shape' }],
    [() => withdraw('devA', { revision: '1' }), { field: 'revision', code: 'shape' }],
    [() => withdraw('devA', { projectId: '../p1' }), { field: 'projectId', code: 'shape' }],
    [() => approve('cli', { contentHash: hash.toUpperCase() }), { field: 'contentHash', code: 'shape' }],
    [() => approve('cli', { contentHash: 'abc' }), { field: 'contentHash', code: 'shape' }],
    [() => approve('cli', { variant: 'Minimal' }), { field: 'variant', code: 'shape' }],
    [() => approve('cli', { variant: 1 }), { field: 'variant', code: 'shape' }],
  ];
  for (const [i, [p, details]] of cases.entries()) await assert.rejects(p, rejects('invalid-argument', details), `case ${i}`);
  await assert.rejects(handleTransitionDesign({ auth: auth('devA'), data: null }, deps()), rejects('invalid-argument', { field: 'input', code: 'shape' }));
  assert.deepEqual(await designApprovals(), ['design-r1-submit']);
});
test('note empty/201/C0/U+202E rejected（withdraw・reopen・proxyApprove）・withdraw/reopen without note rejected', async () => {
  await requested();
  const bad = ['', '   ', '　', 'あ'.repeat(201), `改行\nあり`, `タブ\tあり`, 'DEL\u007F', '向き‮あり', '向き⁦あり', 'NUL\u0000'];
  for (const [name, run, uid] of [['withdraw', withdraw, 'devA'], ['proxyApprove', proxy, 'adm']]) {
    for (const note of bad) await assert.rejects(run(uid, { note }), rejects('invalid-argument'), `${name} ${JSON.stringify(note)}`);
    await assert.rejects(run(uid, { note: 1 }), rejects('invalid-argument', { field: 'note' }), `${name} number`);
  }
  await assert.rejects(call('devA', { action: 'withdraw', revision: 1 }), rejects('invalid-argument', { field: 'input', code: 'required' }));
  assert.deepEqual(await designApprovals(), ['design-r1-submit']);
  // 200 字（前後の空白は除いて保存）は通る
  await withdraw('devA', { note: `  ${'あ'.repeat(200)} ` });
  assert.equal((await get('projects/p1/approvals/design-r1-withdraw')).note, 'あ'.repeat(200));
  await fresh(); await approved();
  for (const note of bad) await assert.rejects(reopen('devA', { note }), rejects('invalid-argument'), `reopen ${JSON.stringify(note)}`);
  await assert.rejects(call('devA', { action: 'reopen', revision: 1 }), rejects('invalid-argument', { field: 'input', code: 'required' }));
  assert.equal((await project()).design.status, 'approved');
});
test('details/log carry codes only (DT-34): 入力の文字列をログ・details に出さない', async () => {
  await requested();
  await assert.rejects(withdraw('devA', { note: `${CANARY}‮` }), (e) => {
    assert.ok(!JSON.stringify(e.details).includes(CANARY));
    assert.ok(!e.message.includes(CANARY));
    return true;
  });
  await assert.rejects(approve('cli', { variant: 'brutal' }), rejects('invalid-argument', { field: 'variant', code: 'not_offered' }));
  await assert.rejects(withdraw('devA', { [CANARY]: 1 }), rejects('invalid-argument'));
  assert.ok(!JSON.stringify(log.logs).includes(CANARY));
  assert.ok(!JSON.stringify(log.logs).includes('brutal'));
  for (const [, , f] of log.logs) assert.equal(f.status, 'rejected');
});

// ---------- 前提（状態・要件定義書・E-6・X-6・variant・archived） ----------
test('state gate per action: withdraw/approve 系は requested だけ・reopen は approved だけ・要約なしは state', async () => {
  await assert.rejects(withdraw('devA'), rejects('failed-precondition', { reason: 'state' }), 'none withdraw');
  await assert.rejects(approve('cli', { contentHash: 'a'.repeat(64) }), rejects('failed-precondition', { reason: 'state' }), 'none approve');
  await requested();
  await assert.rejects(reopen('devA'), rejects('failed-precondition', { reason: 'state' }), 'requested reopen');
  await withdraw('devA');
  for (const [name, p] of [['draft withdraw', () => withdraw('adm')], ['draft approve', () => approve('cli')], ['draft proxy', () => proxy('adm')], ['draft reopen', () => reopen('devA')]]) {
    await assert.rejects(p, (e) => (e.code === 'failed-precondition' && e.details.reason === 'state') || e.code === 'aborted', name);
  }
  await fresh(); await approved();
  await assert.rejects(withdraw('devA'), rejects('failed-precondition', { reason: 'state' }), 'approved withdraw');
  await assert.rejects(proxy('adm'), rejects('failed-precondition', { reason: 'state' }), 'approved proxy');
});
test('requirements not approved rejected（approve 系）・withdraw/reopen は要件定義書の差し戻し後も通る（sec r3-L-3）', async () => {
  await requested();
  await db.doc('projects/p1').update({ 'requirements.status': 'analyzed' });
  await assert.rejects(approve('cli'), rejects('failed-precondition', { reason: 'req-not-approved' }));
  await assert.rejects(proxy('adm'), rejects('failed-precondition', { reason: 'req-not-approved' }));
  await db.doc('projects/p1').update({ 'requirements.status': 'approved', 'requirements.approvalId': 'requirements-r1-approve' });
  await assert.rejects(approve('cli'), rejects('failed-precondition', { reason: 'req-not-approved' }), 'approvalId of another revision');
  await db.doc('projects/p1').update({ 'requirements.status': 'analyzed' });
  assert.equal((await withdraw('devA')).status, 'draft');
  await fresh(); await approved();
  await db.doc('projects/p1').update({ 'requirements.status': 'analyzed' });
  assert.equal((await reopen('devA')).status, 'draft');
});
test('E-6 sitemap draft / revision mismatch rejected (AC-15)（approve・proxyApprove。withdraw は掛けない）', async () => {
  await requested();
  await db.doc('projects/p1').update({ 'sitemap.status': 'draft' });
  await assert.rejects(approve('cli'), rejects('failed-precondition', { reason: 'sitemap-not-approved' }));
  await assert.rejects(proxy('adm'), rejects('failed-precondition', { reason: 'sitemap-not-approved' }));
  // サイトマップを作り直して r2 を承認した（design.sitemapRevision は 1 のまま）
  await db.doc('projects/p1').update({ sitemap: { status: 'approved', revision: 2, approvedRevision: 2, contentHash: smHash } });
  await assert.rejects(approve('cli'), rejects('failed-precondition', { reason: 'sitemap-version-mismatch' }));
  await assert.rejects(proxy('adm'), rejects('failed-precondition', { reason: 'sitemap-version-mismatch' }));
  assert.deepEqual(await designApprovals(), ['design-r1-submit']);
  assert.equal((await withdraw('devA')).status, 'draft');
});
test('stale hash/revision → conflict (X-6)（入力・版・要約の 3 者一致）', async () => {
  await requested();
  await assert.rejects(approve('cli', { contentHash: 'f'.repeat(64) }), rejects('aborted', { reason: 'conflict' }), 'input hash');
  await assert.rejects(approve('cli', { revision: 2 }), rejects('aborted', { reason: 'conflict' }), 'revision');
  await assert.rejects(withdraw('devA', { revision: 2 }), rejects('aborted', { reason: 'conflict' }), 'withdraw revision');
  await assert.rejects(proxy('adm', { contentHash: 'f'.repeat(64) }), rejects('aborted', { reason: 'conflict' }), 'proxy hash');
  // 要約だけ違う（版とは一致）
  await db.doc('projects/p1').update({ 'design.contentHash': 'e'.repeat(64) });
  await assert.rejects(approve('cli'), rejects('aborted', { reason: 'conflict' }), 'summary hash');
  await db.doc('projects/p1').update({ 'design.contentHash': hash });
  // 版だけ違う
  await db.doc('projects/p1/designVersions/r1').update({ contentHash: 'e'.repeat(64) });
  await assert.rejects(approve('cli'), rejects('aborted', { reason: 'conflict' }), 'version hash');
  await db.doc('projects/p1/designVersions/r1').delete();
  await assert.rejects(approve('cli'), rejects('failed-precondition', { reason: 'state' }), 'version missing');
  assert.deepEqual(await designApprovals(), ['design-r1-submit']);
  assert.equal((await project()).design.status, 'requested');
});
test('variant not offered / missing rejected', async () => {
  await requested();
  await assert.rejects(approve('cli', { variant: 'brutal' }), rejects('invalid-argument', { field: 'variant', code: 'not_offered' }));
  await assert.rejects(proxy('adm', { variant: 'brutal' }), rejects('invalid-argument', { field: 'variant', code: 'not_offered' }));
  await db.doc('projects/p1/designVersions/r1').update({ offered: ['minimal', 'premium'] });
  await assert.rejects(approve('cli', { variant: 'creative' }), rejects('invalid-argument', { field: 'variant', code: 'not_offered' }), 'offered of the version');
  await assert.rejects(call('cli', { action: 'approve', revision: 1, contentHash: hash }), rejects('invalid-argument', { field: 'input', code: 'required' }));
  assert.equal((await project()).design.selected, undefined);
});
test('archived blocks（全 action。TX の直前のアーカイブも）', async () => {
  await requested();
  await db.doc('projects/p1').update({ archived: true });
  for (const [name, p] of [['withdraw', () => withdraw('devA')], ['approve', () => approve('cli')], ['proxy', () => proxy('adm')], ['reopen', () => reopen('adm')]]) {
    await assert.rejects(p, rejects('failed-precondition', { reason: 'archived' }), name);
  }
  await db.doc('projects/p1').update({ archived: false });
  await assert.rejects(approve('cli', {}, { deps: { db: racing('projects/p1', { archived: true }) } }), rejects('failed-precondition', { reason: 'archived' }));
  assert.deepEqual(await designApprovals(), ['design-r1-submit']);
});
test('summary diff allowlist per action（定数・allowlist 外は throw）', () => {
  assert.deepEqual([...SUMMARY_KEYS.withdraw], ['status']);
  assert.deepEqual([...SUMMARY_KEYS.reopen], ['status']);
  assert.deepEqual([...SUMMARY_KEYS.approve].sort(), ['approvalId', 'approvedAt', 'approvedBy', 'approvedRevision', 'approvedVia', 'selected', 'status']);
  assert.deepEqual([...SUMMARY_KEYS.proxyApprove].sort(), [...SUMMARY_KEYS.approve].sort());
  assert.throws(() => summaryUpdate('withdraw', { status: 'draft', selected: 'minimal' }, 1, 'u'));
  assert.throws(() => summaryUpdate('reopen', { revision: 2 }, 1, 'u'));
  assert.throws(() => summaryUpdate('approve', { contentHash: 'x' }, 1, 'u'));
  assert.deepEqual(summaryUpdate('withdraw', { status: 'draft' }, 1, 'u'), { 'design.status': 'draft', updatedAt: 1, updatedBy: 'u' });
});

// ---------- 冪等・再送（sec r3-L-1）・交差 ----------
test('duplicate approve → one record + WARN（要約も記録も書き直さない・duplicate:true）', async () => {
  await requested();
  await approve('cli');
  const p1 = await project();
  const a1 = await get('projects/p1/approvals/design-r1-approve');
  clock += 5000; log.logs.length = 0;
  assert.deepEqual(await approve('cli'), { status: 'approved', revision: 1, duplicate: true });
  assert.deepEqual(await project(), p1);
  assert.deepEqual(await get('projects/p1/approvals/design-r1-approve'), a1);
  assert.deepEqual(await designApprovals(), ['design-r1-approve', 'design-r1-submit']);
  assert.deepEqual(log.logs.map(([l, m, f]) => [l, m, f.projectId, f.revision, f.action]), [['warn', 'design.transition.duplicate', 'p1', 1, 'approve']]);
  // 代理・取り下げも同じ
  await fresh(); log.logs.length = 0; await requested();
  await proxy('adm');
  assert.equal((await proxy('adm')).duplicate, true);
  await fresh(); log.logs.length = 0; await requested();
  await withdraw('devA');
  assert.deepEqual(await withdraw('devA'), { status: 'draft', revision: 1, duplicate: true });
  assert.equal(log.logs.filter(([l]) => l === 'warn').length, 1);
});
test('different content same id → conflict（違う案・違う人の再送を自分の成功に見せない）', async () => {
  await requested();
  await approve('cli');
  const p1 = await project();
  await assert.rejects(approve('cli', { variant: 'minimal' }), rejects('aborted', { reason: 'conflict' }), 'other variant');
  await assert.rejects(approve('cliB'), rejects('aborted', { reason: 'conflict' }), 'other client of p1');
  await assert.rejects(approve('cli', { contentHash: 'f'.repeat(64) }), rejects('aborted', { reason: 'conflict' }), 'other hash');
  await withdraw('devA').catch(() => {});
  assert.deepEqual(await project(), p1);
  await fresh(); await requested();
  await withdraw('devA');
  await assert.rejects(withdraw('adm'), rejects('aborted', { reason: 'conflict' }), 'withdraw by another editor');
  // 記録はあるが要約が遷移後でない（やり直しの後の古い承認の再送）
  await fresh(); await approved();
  await reopen('devA');
  await assert.rejects(approve('cli'), rejects('aborted', { reason: 'conflict' }), 'approve replay after reopen');
  assert.equal((await project()).design.status, 'draft');
});
test('id built by server: 記録の ID は design-r{revision}-{action}（入力で決められない）', async () => {
  await requested();
  await withdraw('devA');
  assert.deepEqual(await designApprovals(), ['design-r1-submit', 'design-r1-withdraw']);
});
test('withdraw vs approve race: exactly one wins (DT-18・UK-3)', async () => {
  await requested();
  const rs = await Promise.allSettled([withdraw('devA'), approve('cli')]);
  const ok = rs.filter((r) => r.status === 'fulfilled');
  assert.equal(ok.length, 1, JSON.stringify(rs.map((r) => r.status)));
  const lost = rs.find((r) => r.status === 'rejected').reason;
  assert.ok(lost.code === 'failed-precondition' || lost.code === 'aborted', lost.code);
  const d = (await project()).design;
  const recs = await designApprovals();
  if (d.status === 'draft') assert.deepEqual(recs, ['design-r1-submit', 'design-r1-withdraw']);
  else { assert.equal(d.status, 'approved'); assert.deepEqual(recs, ['design-r1-approve', 'design-r1-submit']); }
});

// ================= U5（IMPL_PLAN_STUDIO_AI_ONLY）: 設計側の統制・AI 版を seed した承認系 =================
const { handleSubmitStudioDesign } = freq('./lib/design/submitStudio.js');
const AI_CANARY = 'CANARY-AIAPPR-9f3a';
/** AI 版 r1 を依頼した状態（要約 requested）。flags は on */
async function aiRequested(html = studioHtml('ai'), mode = 'on') {
  await seedPartnerDev();
  await seedStudio({ html: { 'a-home:minimal': html } });
  const out = await handleSubmitStudioDesign({ auth: auth('devA'), data: { projectId: 'p1', expectRevision: 0, baseAnswersSeq: 1, expectWorkHash: await studioWorkHash(STUDIO_PAGE_KEYS, { 'a-home:minimal': html }), ackCheckNotes: false } }, deps({ flags: { mode } }));
  hash = out.contentHash; clock += 1000; log.logs.length = 0;
  return out;
}
const same = async (fn) => { try { await fn(); } catch (e) { return `${e.code}|${e.message}|${JSON.stringify(e.details ?? null)}`; } return 'ok'; };

test('SO-TEST-07（旧 callable 側）: 取り下げ・下書きに戻す — 協力会社の担当・担当外・無効・他案件／存在しない案件は同じ文言。何も書かない', async () => {
  await requested();
  await seedPartnerDev();
  const wd = await same(() => withdraw('devB'));
  assert.match(wd, /^permission-denied\|/);
  assert.equal(await same(() => withdraw('devP')), wd);
  assert.equal(await same(() => withdraw('off')), wd);
  assert.equal(await same(() => withdraw('devA', { projectId: 'nope' })), wd);
  assert.equal(await same(() => withdraw('cli2')), wd);
  assert.equal((await project()).design.status, 'requested');
  assert.deepEqual(await designApprovals(), ['design-r1-submit']);
  await approve('cli');
  assert.equal(await same(() => reopen('devP')), wd);
  assert.equal(await same(() => reopen('devB')), wd);
  assert.equal((await project()).design.status, 'approved');
});

test('SO-D1: reopen は build が requested / approved のとき build-started（先に制作を戻す）。none・draft・withdraw・approve には効かない', async () => {
  await requested();
  await approve('cli');
  for (const bs of ['requested', 'approved']) {
    await db.doc('projects/p1').update({ build: { status: bs, revision: 1 } });
    await assert.rejects(reopen('devA'), rejects('failed-precondition', { reason: 'build-started' }), bs);
    await assert.rejects(reopen('adm'), rejects('failed-precondition', { reason: 'build-started' }), `${bs} admin`);
    assert.equal((await project()).design.status, 'approved');
    assert.ok(!(await designApprovals()).includes('design-r1-reopen'));
  }
  await db.doc('projects/p1').update({ build: { status: 'draft', revision: 0 } });
  await reopen('devA');
  assert.equal((await project()).design.status, 'draft');
  // 取り下げ（requested→draft）は build の状態を見ない
  await fresh(); await requested();
  await db.doc('projects/p1').update({ build: { status: 'approved', revision: 1 } });
  await withdraw('devA');
  assert.equal((await project()).design.status, 'draft');
});

test('SO-TEST-10: STUDIO_AI_MODE が off でも on でも、旧版の取り下げ・承認・代理承認は可（mode を見ない）', async () => {
  for (const flags of [{ mode: 'off' }, { mode: 'on' }, undefined]) {
    await fresh(); await requested();
    await withdraw('devA', {}, { deps: { flags } });
    assert.equal((await project()).design.status, 'draft');
    await fresh(); await requested();
    await approve('cli', {}, { deps: { flags } });
    assert.equal((await project()).design.status, 'approved');
    await fresh(); await requested();
    await proxy('adm', {}, { deps: { flags } });
    assert.equal((await project()).design.approvedVia, 'proxy');
  }
});

test('AI 版: お客様の承認＝要約のキーが旧版と同じ（後工程は無変更）・selected は案 id・承認記録に HTML・指摘を入れない', async () => {
  await aiRequested();
  await approve('cli', { variant: 'premium' });
  const d = (await project()).design;
  assert.deepEqual(Object.keys(d).sort(), ['approvalId', 'approvedAt', 'approvedBy', 'approvedRevision', 'contentHash', 'requestedAt', 'revision', 'selected', 'sitemapRevision', 'status']);
  assert.equal(d.status, 'approved'); assert.equal(d.selected, 'premium'); assert.equal(d.approvalId, 'design-r1-approve'); assert.equal(d.approvedBy, 'cli');
  const rec = await get('projects/p1/approvals/design-r1-approve');
  assert.equal(rec.contentHash, hash); assert.equal(rec.variant, 'premium'); assert.ok(!JSON.stringify(rec).includes('<h1>'));
  assert.equal(rec.source, 'studio-ai'); assert.equal(rec.pageCount, 3); // Sec LOW: 承認記録にも版の種類とページ数
});

test('SO-INT: 社内確認用の AI 版（internal で依頼＝customerVisible false）はお客様の承認を not-customer-visible で拒否・代理承認（admin）は通り、記録に source・pageCount', async () => {
  await aiRequested(studioHtml('ai'), 'internal');
  assert.equal((await get('projects/p1/designVersions/r1')).customerVisible, false);
  await assert.rejects(approve('cli', { variant: 'premium' }), rejects('failed-precondition', { reason: 'not-customer-visible' }));
  assert.equal((await project()).design.status, 'requested');
  assert.deepEqual(await designApprovals(), ['design-r1-submit']);
  await proxy('adm', { variant: 'premium' });
  const d = (await project()).design;
  assert.equal(d.status, 'approved'); assert.equal(d.approvedVia, 'proxy');
  const rec = await get('projects/p1/approvals/design-r1-proxyApprove');
  assert.equal(rec.source, 'studio-ai'); assert.equal(rec.pageCount, 3); assert.equal(rec.proxy, true);
});

test('AI 版: 古い revision・古い contentHash・offered に無い案は拒否（承認・代理承認とも）。何も書かない', async () => {
  await aiRequested();
  await assert.rejects(approve('cli', { revision: 2 }), rejects('aborted', { reason: 'conflict' }));
  await assert.rejects(approve('cli', { contentHash: 'a'.repeat(64) }), rejects('aborted', { reason: 'conflict' }));
  await assert.rejects(proxy('adm', { contentHash: 'a'.repeat(64) }), rejects('aborted', { reason: 'conflict' }));
  await assert.rejects(approve('cli', { variant: 'classic' }), rejects('invalid-argument', { field: 'variant', code: 'not_offered' }));
  await assert.rejects(proxy('adm', { variant: 'standard' }), rejects('invalid-argument', { field: 'variant', code: 'not_offered' }));
  assert.equal((await project()).design.status, 'requested');
  assert.deepEqual(await designApprovals(), ['design-r1-submit']);
});

test('AI 版: サイトマップの差し戻し後（承認でなくなった・版が変わった）の承認・代理承認は拒否。取り下げは可', async () => {
  await aiRequested();
  await db.doc('projects/p1').update({ 'sitemap.status': 'draft' });
  await assert.rejects(approve('cli'), rejects('failed-precondition', { reason: 'sitemap-not-approved' }));
  await assert.rejects(proxy('adm'), rejects('failed-precondition', { reason: 'sitemap-not-approved' }));
  await db.doc('projects/p1').update({ 'sitemap.status': 'approved', 'sitemap.revision': 2, 'sitemap.approvedRevision': 2 });
  await assert.rejects(approve('cli'), rejects('failed-precondition', { reason: 'sitemap-version-mismatch' }));
  await assert.rejects(proxy('adm'), rejects('failed-precondition', { reason: 'sitemap-version-mismatch' }));
  await withdraw('devA');
  assert.equal((await project()).design.status, 'draft');
});

test('SO-SEC-27: 承認・代理承認・取り下げのログに HTML・本文・理由・メールのカナリアが出ない', async () => {
  await aiRequested(studioHtml(AI_CANARY, `<p>${AI_CANARY}</p>`));
  await proxy('adm', {}, {});
  await fresh(); await aiRequested(studioHtml(AI_CANARY, `<p>${AI_CANARY}</p>`));
  await approve('cli');
  await reopen('devA', { note: `${AI_CANARY} 理由` }).catch(() => {});
  await withdraw('devA', { note: `${AI_CANARY} 理由` }).catch(() => {});
  assert.ok(!JSON.stringify(log.logs).includes(AI_CANARY));
});

test('build・quality・回答保存は assertDesignEditor のまま: 協力会社の担当は通る（共有の認可は変えていない）', async () => {
  const { assertDesignEditor, assertInHouseDesignEditor } = freq('./lib/design/common.js');
  const { resolveCaller } = freq('./lib/ai/authz.js');
  await seedPartnerDev();
  const a = auth('devP');
  const caller = await resolveCaller(db, a);
  const [p, acc] = await Promise.all([db.doc('projects/p1').get(), db.doc('accounts/devP').get()]);
  assert.equal(assertDesignEditor(caller, a.token.email, p, acc).actor.uid, 'devP');
  assert.throws(() => assertInHouseDesignEditor(caller, a.token.email, p, acc), (e) => e.code === 'permission-denied');
  // 回答の保存（saveDesignAnswers）は協力会社の担当でも保存できる
  const out = await handleSaveDesignAnswers({ auth: auth('devP'), data: { projectId: 'p1', baseEditSeq: 0, answers: fullAnswers() } }, deps());
  assert.equal(out.editSeq, 1);
});

// ---------- U5（IMPL_PLAN_STUDIO_HTML_IO REF-28）: 依頼中の再承認があるときの reopen。追記だけ ----------
test('REF-28 reopen × refine requested → refine-pending（要約・記録は不変）。refine が none なら今までどおり通る', async () => {
  await approved();
  await db.doc('projects/p1').update({ 'design.refine': { status: 'requested', revision: 2, requestedAt: T, contentHash: 'f'.repeat(64), changedPages: ['a-home'] } });
  const before = JSON.stringify(await project());
  await assert.rejects(reopen('devA'), rejects('failed-precondition', { reason: 'refine-pending' }));
  await assert.rejects(reopen('adm'), rejects('failed-precondition', { reason: 'refine-pending' }));
  assert.equal(JSON.stringify(await project()), before);
  assert.ok(!(await designApprovals()).includes('design-r1-reopen'));
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 2 } });
  assert.deepEqual(await reopen('devA'), { status: 'draft', revision: 1 });
});
