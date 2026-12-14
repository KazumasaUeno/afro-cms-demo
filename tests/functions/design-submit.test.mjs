// デザインの依頼 callable（functions/src/design/submit.ts・version.ts。LIVE_DESIGN_IMPL_PLAN §4 U-F1、LIVE_DESIGN_DATA §2.1・§2.4・§2.5・§3.1・§3.2）。
// npm run test:functions からだけ動く。本体 handleSubmitDesign を Admin SDK（Firestore エミュレータ）で直接呼ぶ。export（functions/src/index.ts）は INT
// 対応: AC-05〜07・AC-13・AC-15・AC-17・AC-20・strictInput・ai-copy-stale・copy rule・TX 内の認可・DT-34・rev 51・duplicate WARN（sec r3 LOW）
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  auth, db, EDITOR_ALLOW, EDITOR_DENY, freq, fullAnswers, get, ids, makeLog, racing, rejects, reset, seed, T, seedPartnerDev,
} from './design-fixture.mjs';

const { handleSaveDesignAnswers } = freq('./lib/design/save.js');
const { handleSubmitDesign } = freq('./lib/design/submit.js');
const { designContentHashOf, DESIGN_CTX_SHAPE } = freq('./lib/ai/shared/designVersion.js');

const CANARY = 'CANARY-DSUB-7c2f';
let log;
let clock;
let smHash;
const deps = (o = {}) => ({ db, now: () => clock, log: log.logger, ...o });
const submit = (uid, data = {}, o = {}) => handleSubmitDesign(
  { auth: uid ? auth(uid, o.auth) : null, data: { projectId: 'p1', expectRevision: 0, baseAnswersSeq: 1, copy: 'rule', ...data } }, deps(o.deps),
);
const project = () => get('projects/p1');
const versionIds = () => ids('projects/p1/designVersions');
const designApprovals = async () => (await ids('projects/p1/approvals')).filter((x) => x.startsWith('design-'));

/** 回答を本物の callable で 1 回保存（editSeq 1） */
async function answered(answers = fullAnswers()) {
  await handleSaveDesignAnswers({ auth: auth('devA'), data: { projectId: 'p1', baseEditSeq: 0, answers } }, deps());
  clock = T + 1000;
  log.logs.length = 0;
}

const aiTop = (tag) => ({
  eyebrow: `AI ${tag}`, headline: ['AIの', '見出し'], sub: 'AIの説明文', cta: 'AIで相談', cta2: 'AIで見る', display: ['AI', 'MAKES', 'IT.'],
  strip: 'AI STRIP — ', highlights: [{ title: 'AI題', text: 'AI本文' }], itemNotes: ['AIの注記'],
});
const aiCopy = () => Object.fromEntries(['minimal', 'creative', 'premium'].map((id) => [id, { top: aiTop(id), page: { lead: 'AIの導入', blocks: [{ title: 'AIブロック', text: 'AIの本文' }] } }]));
const internalFor = (basis) => db.doc('projects/p1/design/internal').set({ schemaVersion: 1, aiCopy: aiCopy(), basis, aiRequestId: 'req-1', promptVersion: 'PRM-DSGN-001@1', model: 'm' });
const currentBasis = () => ({ sitemapRevision: 1, sitemapContentHash: smHash, reqRevision: 2, answersSeq: 1 });

beforeEach(async () => {
  await reset();
  log = makeLog(); clock = T;
  ({ smHash } = await seed());
});

// ---------- 成功（AC-05〜07・DATA §2.4・§2.5） ----------
test('依頼1（AC-05）: 版 r1（不変・allowlist）＋承認記録 submit＋要約 requested を 1 TX で作る', async () => {
  await answered();
  const out = await submit('devA');
  assert.equal(out.revision, 1);
  assert.match(out.contentHash, /^[0-9a-f]{64}$/);
  const v = await get('projects/p1/designVersions/r1');
  assert.deepEqual(Object.keys(v).sort(), ['basis', 'contentHash', 'copySource', 'offered', 'revision', 'schemaVersion', 'submittedAt', 'submittedBy', 'templateVersion', 'variants']);
  assert.deepEqual(v.offered, ['minimal', 'creative', 'premium']);
  assert.equal(v.copySource, 'rule');
  assert.deepEqual(v.basis, currentBasis());
  assert.equal(v.submittedBy, 'devA');
  assert.equal(v.submittedAt.toMillis(), T + 1000);
  const a = await get('projects/p1/approvals/design-r1-submit');
  assert.deepEqual(a, {
    schemaVersion: 1, kind: 'design', action: 'submit', revision: 1, side: 'afro',
    actorUid: 'devA', actorName: '名前devA', actorEmail: 'devA@x.example', at: a.at, actorRole: 'developer',
    contentHash: out.contentHash, copySource: 'rule', sitemapRevision: 1,
  });
  const p = await project();
  assert.deepEqual(Object.keys(p.design).sort(), ['contentHash', 'requestedAt', 'revision', 'sitemapRevision', 'status']);
  assert.equal(p.design.status, 'requested');
  assert.equal(p.design.revision, 1);
  assert.equal(p.design.contentHash, out.contentHash);
  assert.equal(p.design.sitemapRevision, 1);
  assert.equal(p.updatedBy, 'devA');
  assert.deepEqual(log.logs.map(([l, m, f]) => [l, m, f.status, f.revision]), [['info', 'design.submit', 'submitted', 1]]);
});
test('依頼2（AC-06）: contentHash ＝ 版文書から再計算した値（designContentHashOf）＝ 承認記録 ＝ 要約', async () => {
  await answered();
  const { contentHash } = await submit('adm');
  const v = await get('projects/p1/designVersions/r1');
  assert.equal(await designContentHashOf(v), contentHash);
  assert.equal(v.contentHash, contentHash);
  assert.equal((await get('projects/p1/approvals/design-r1-submit')).actorRole, 'admin');
});
test('依頼3（AC-07・AC-03）: 版の ctx・meta は allowlist だけ。mood・brandNote・回答・editSeq・score を持たない', async () => {
  await answered({ ...fullAnswers(), 'q-design-ref': CANARY, 'q-design-dislike': CANARY });
  await submit('devA');
  const v = await get('projects/p1/designVersions/r1');
  for (const id of v.offered) {
    const { ctx, meta } = v.variants[id];
    for (const k of Object.keys(ctx)) assert.ok(DESIGN_CTX_SHAPE.keys.includes(k), `${id}.ctx.${k}`);
    assert.deepEqual(Object.keys(meta).sort(), ['description', 'fonts', 'label', 'name', 'palette', 'tagline']);
    assert.equal(ctx.siteName, 'TEST SHOP');
    assert.deepEqual(ctx.nav, ['ショップ']);
  }
  const json = JSON.stringify(v);
  assert.doesNotMatch(json, new RegExp(CANARY));
  assert.doesNotMatch(json, /"mood"|"brandNote"|"answers"|"editSeq"|"score"|"variantCopy"|"projectId"/);
});
test('依頼4（AC-20）: 本文・色・ページ・版の値を入力で受けない（未知キーは invalid-argument・何も書かない）', async () => {
  await answered();
  for (const extra of [{ variants: {} }, { contentHash: 'a'.repeat(64) }, { revision: 1 }, { accent: '#000000' }, { actorUid: 'x' }, { side: 'client' }, { [CANARY]: 1 }]) {
    await assert.rejects(submit('devA', extra), rejects('invalid-argument', { field: 'input', code: 'unknown_key' }), Object.keys(extra)[0]);
  }
  for (const [d, field] of [[{ copy: 'x' }, 'copy'], [{ expectRevision: -1 }, 'expectRevision'], [{ baseAnswersSeq: 1.5 }, 'baseAnswersSeq'], [{ projectId: '../p1' }, 'projectId']]) {
    await assert.rejects(submit('devA', d), rejects('invalid-argument', { field }));
  }
  assert.deepEqual(await versionIds(), []);
});

// ---------- 認可（H-1・DT-01/DT-02） ----------
test(`authz matrix submit (DT-01/DT-02): 拒否 ${EDITOR_DENY.length} 件・許可 ${EDITOR_ALLOW.length} 件`, async () => {
  await answered();
  for (const [name, uid, a, code] of EDITOR_DENY) await assert.rejects(submit(uid, {}, { auth: a }), rejects(code), name);
  assert.deepEqual(await versionIds(), []);
  assert.deepEqual(await designApprovals(), []);
  for (const [name, uid] of EDITOR_ALLOW) {
    await reset(); ({ smHash } = await seed()); await answered();
    assert.equal((await submit(uid)).revision, 1, name);
  }
});
test('assertCanEdit on TX snapshot（担当解除・archived・無効化が TX の直前に起きた）', async () => {
  await answered();
  await assert.rejects(submit('devA', {}, { deps: { db: racing('projects/p1', { memberUids: [] }) } }), rejects('permission-denied'));
  await db.doc('projects/p1').update({ memberUids: ['devA'] });
  await assert.rejects(submit('devA', {}, { deps: { db: racing('projects/p1', { archived: true }) } }), rejects('failed-precondition', { reason: 'archived' }));
  await db.doc('projects/p1').update({ archived: false });
  await assert.rejects(submit('devA', {}, { deps: { db: racing('accounts/devA', { status: 'disabled' }) } }), rejects('permission-denied'));
  assert.deepEqual(await versionIds(), []);
});

// ---------- 前提 ----------
test('前提1: 要件定義書が approved でない・承認の写しが無い／版が違う → req-not-approved（admin も）', async () => {
  await answered();
  await db.doc('projects/p1').update({ 'requirements.status': 'draft' });
  await assert.rejects(submit('adm'), rejects('failed-precondition', { reason: 'req-not-approved' }));
  await db.doc('projects/p1').update({ 'requirements.status': 'approved' });
  await db.doc('projects/p1/approvals/requirements-r2-approve').update({ revision: 1 });
  await assert.rejects(submit('adm'), rejects('failed-precondition', { reason: 'req-not-approved' }));
  await db.doc('projects/p1/approvals/requirements-r2-approve').delete();
  await assert.rejects(submit('adm'), rejects('failed-precondition', { reason: 'req-not-approved' }));
  assert.deepEqual(await versionIds(), []);
});
test('前提2（E-6）: サイトマップが approved でない・版が無い・ハッシュ不一致 → sitemap-not-approved', async () => {
  await answered();
  await db.doc('projects/p1').update({ 'sitemap.status': 'draft' });
  await assert.rejects(submit('devA'), rejects('failed-precondition', { reason: 'sitemap-not-approved' }));
  await db.doc('projects/p1').update({ 'sitemap.status': 'approved', 'sitemap.contentHash': 'b'.repeat(64) });
  await assert.rejects(submit('devA'), rejects('failed-precondition', { reason: 'sitemap-not-approved' }));
  await db.doc('projects/p1').update({ 'sitemap.contentHash': smHash });
  await db.doc('projects/p1/sitemapVersions/r1').update({ 'after.nodes': [] });
  await assert.rejects(submit('devA'), rejects('failed-precondition', { reason: 'sitemap-not-approved' }), '版の中身と hash の不一致');
  await db.doc('projects/p1/sitemapVersions/r1').delete();
  await assert.rejects(submit('devA'), rejects('failed-precondition', { reason: 'sitemap-not-approved' }));
  await reset(); ({ smHash } = await seed({ sitemap: false })); await answered();
  await assert.rejects(submit('devA'), rejects('failed-precondition', { reason: 'sitemap-not-approved' }));
});
test('前提3: AI の生成中（lease 内）は job-running・lease 切れは通る', async () => {
  await answered();
  await db.doc('projects/p1/aiDrafts/design').set({ job: { state: 'running', leaseUntil: new Date(T + 60_000) } });
  await assert.rejects(submit('devA'), rejects('failed-precondition', { reason: 'job-running' }));
  clock = T + 120_000;
  assert.equal((await submit('devA')).revision, 1);
});
test('前提4: A の回答が足りない → answers-missing（details.count）', async () => {
  const a = fullAnswers();
  delete a['q-image']; delete a['q-design-sp'];
  await answered(a);
  await assert.rejects(submit('devA'), rejects('failed-precondition', { reason: 'answers-missing', count: 2 }));
  await reset(); ({ smHash } = await seed());
  await assert.rejects(submit('devA', { baseAnswersSeq: 0 }), rejects('failed-precondition', { reason: 'answers-missing', count: 4 }), '回答の文書なし');
});
test('前提5: 要約 requested（2 回目でない）・approved は state', async () => {
  await answered();
  await db.doc('projects/p1').update({ design: { status: 'approved', revision: 1, approvedRevision: 1, contentHash: 'c'.repeat(64) } });
  await assert.rejects(submit('devA', { expectRevision: 1 }), rejects('failed-precondition', { reason: 'state' }));
  await db.doc('projects/p1').update({ design: { status: 'requested', revision: 1, contentHash: 'c'.repeat(64) } });
  await assert.rejects(submit('devA', { expectRevision: 1 }), rejects('failed-precondition', { reason: 'state' }));
  assert.deepEqual(await versionIds(), []);
});

// ---------- 競合（X-5・sec L-2） ----------
test('競合: expectRevision・baseAnswersSeq が今と違う → aborted（書かない）。rev はサーバーが事前 +1 で決める', async () => {
  await answered();
  for (const d of [{ expectRevision: 1 }, { expectRevision: 2 }, { baseAnswersSeq: 0 }, { baseAnswersSeq: 2 }]) {
    await assert.rejects(submit('devA', d), rejects('aborted', { reason: 'conflict' }), JSON.stringify(d));
  }
  assert.deepEqual(await versionIds(), []);
  assert.equal((await submit('devA')).revision, 1);
});
test('rev 51 rejected（要約 draft・revision 50）', async () => {
  await answered();
  await db.doc('projects/p1').update({ design: { status: 'draft', revision: 50 } });
  await assert.rejects(submit('devA', { expectRevision: 50 }), rejects('failed-precondition', { reason: 'revision-limit' }));
  assert.deepEqual(await versionIds(), []);
});
test('再依頼: 取り下げ後（draft・revision 1）は r2。前回承認の印（approvedRevision・selected）は残す', async () => {
  await answered();
  await db.doc('projects/p1').update({ design: { status: 'draft', revision: 1, approvedRevision: 1, selected: 'creative', contentHash: 'c'.repeat(64) } });
  const out = await submit('devA', { expectRevision: 1 });
  assert.equal(out.revision, 2);
  const p = await project();
  assert.equal(p.design.approvedRevision, 1);
  assert.equal(p.design.selected, 'creative');
  assert.equal(p.design.status, 'requested');
  assert.deepEqual(await versionIds(), ['r2']);
  assert.deepEqual(await designApprovals(), ['design-r2-submit']);
});

// ---------- 文言の出どころ（OQ-S2・AC-28・E-7） ----------
test('copy ai stale → ai-copy-stale（internal 無し・aiCopy 無し・basis が今と違う）', async () => {
  await answered();
  await assert.rejects(submit('devA', { copy: 'ai' }), rejects('failed-precondition', { reason: 'ai-copy-stale' }), 'internal 無し');
  for (const patch of [{ sitemapRevision: 2 }, { sitemapContentHash: 'd'.repeat(64) }, { reqRevision: 1 }, { answersSeq: 0 }]) {
    await internalFor({ ...currentBasis(), ...patch });
    await assert.rejects(submit('devA', { copy: 'ai' }), rejects('failed-precondition', { reason: 'ai-copy-stale' }), JSON.stringify(patch));
  }
  await db.doc('projects/p1/design/internal').set({ schemaVersion: 1, basis: currentBasis() });
  await assert.rejects(submit('devA', { copy: 'ai' }), rejects('failed-precondition', { reason: 'ai-copy-stale' }), 'aiCopy 無し');
  assert.deepEqual(await versionIds(), []);
});
test('copy ai（basis 一致）: AI 文言を案ごとの ctx に畳み込み、copySource ai・basis に aiRequestId／promptVersion', async () => {
  await answered();
  await internalFor(currentBasis());
  const out = await submit('devA', { copy: 'ai' });
  const v = await get('projects/p1/designVersions/r1');
  assert.equal(v.copySource, 'ai');
  assert.equal(v.basis.aiRequestId, 'req-1');
  assert.equal(v.basis.promptVersion, 'PRM-DSGN-001@1');
  assert.equal(v.variants.minimal.ctx.eyebrow, 'AI minimal');
  assert.equal(v.variants.premium.ctx.eyebrow, 'AI premium');
  assert.deepEqual(v.variants.minimal.ctx.display, ['AI', 'MAKES', 'IT.']);
  assert.equal((await get('projects/p1/approvals/design-r1-submit')).copySource, 'ai');
  assert.equal(await designContentHashOf(v), out.contentHash);
});
test('copy rule never AiBadge: aiCopy があっても copy rule なら規則の文言・copySource rule・basis に AI の項目なし', async () => {
  await answered();
  await internalFor(currentBasis());
  await submit('devA', { copy: 'rule' });
  const v = await get('projects/p1/designVersions/r1');
  assert.equal(v.copySource, 'rule');
  assert.equal('aiRequestId' in v.basis, false);
  assert.doesNotMatch(JSON.stringify(v.variants), /AI minimal|AIの見出し|AIで相談/);
});

// ---------- 冪等（AC-13・sec r3 LOW） ----------
test('duplicate WARN: 同じ依頼の 2 回目は何も書き換えず同じ結果＋WARN design.submit.duplicate', async () => {
  await answered();
  const first = await submit('devA');
  const before = { v: await get('projects/p1/designVersions/r1'), a: await get('projects/p1/approvals/design-r1-submit'), p: await project() };
  clock = T + 9000;
  log.logs.length = 0;
  const again = await submit('devA');
  assert.deepEqual(again, first);
  assert.deepEqual(await get('projects/p1/designVersions/r1'), before.v);
  assert.deepEqual(await get('projects/p1/approvals/design-r1-submit'), before.a);
  assert.deepEqual(await project(), before.p);
  assert.deepEqual(await versionIds(), ['r1']);
  assert.deepEqual(await designApprovals(), ['design-r1-submit']);
  assert.deepEqual(log.logs.map(([l, m, f]) => [l, m, f.status, f.revision]), [['warn', 'design.submit.duplicate', 'duplicate', 1]]);
});
test('duplicate must match actorUid・copy: 別の人・別の copy の 2 回目は state（何も書き換えない）', async () => {
  await answered();
  await submit('devA');
  const a = await get('projects/p1/approvals/design-r1-submit');
  await assert.rejects(submit('adm'), rejects('failed-precondition', { reason: 'state' }), '別の人');
  await internalFor(currentBasis());
  await assert.rejects(submit('devA', { copy: 'ai' }), rejects('failed-precondition', { reason: 'state' }), '別の copy');
  assert.deepEqual(await get('projects/p1/approvals/design-r1-submit'), a);
  assert.ok(log.logs.every(([l]) => l !== 'warn'));
});
test('duplicate after edits (CR-4): 依頼後にサイト名・色が変わり AI が実行中・文言が古くなっても、同じ依頼の 2 回目は同じ結果（版を作り直さない）', async () => {
  await answered();
  await internalFor(currentBasis());
  const first = await submit('devA', { copy: 'ai' });
  const before = { v: await get('projects/p1/designVersions/r1'), a: await get('projects/p1/approvals/design-r1-submit') };
  await db.doc('projects/p1').update({ siteName: '別のサイト名', accent: '#123456' });
  await db.doc('projects/p1/aiDrafts/design').set({ job: { state: 'running', leaseUntil: new Date(T + 600_000) } });
  await internalFor({ ...currentBasis(), reqRevision: 99 });
  log.logs.length = 0;
  assert.deepEqual(await submit('devA', { copy: 'ai' }), first);
  assert.deepEqual(await get('projects/p1/designVersions/r1'), before.v);
  assert.deepEqual(await get('projects/p1/approvals/design-r1-submit'), before.a);
  assert.deepEqual(log.logs.map(([l, m, f]) => [l, m, f.status]), [['warn', 'design.submit.duplicate', 'duplicate']]);
  // 版・要約の contentHash が食い違う（記録の改ざん等）→ state
  await db.doc('projects/p1').update({ 'design.contentHash': 'x'.repeat(64) });
  await assert.rejects(submit('devA', { copy: 'ai' }), rejects('failed-precondition', { reason: 'state' }));
});
test('AC-13: 版文書・承認記録の ID が既にある（要約と食い違う）→ state。重複を作らない', async () => {
  await answered();
  await db.doc('projects/p1/designVersions/r1').set({ stale: true });
  await assert.rejects(submit('devA'), rejects('failed-precondition', { reason: 'state' }));
  assert.equal((await project()).design, undefined);
  assert.deepEqual(await designApprovals(), []);
  await db.doc('projects/p1/designVersions/r1').delete();
  await db.doc('projects/p1/approvals/design-r1-submit').set({ stale: true });
  await assert.rejects(submit('devA'), rejects('failed-precondition', { reason: 'state' }));
  assert.deepEqual(await versionIds(), []);
});
test('AC-17: 依頼後に案件の色・サイト名・回答が変わっても版は変わらない（不変・描画値を解決済み）', async () => {
  await answered();
  await submit('devA');
  const v = await get('projects/p1/designVersions/r1');
  await db.doc('projects/p1').update({ accent: '#111111', siteName: '別の名前' });
  assert.deepEqual(await get('projects/p1/designVersions/r1'), v);
  assert.equal(v.variants.minimal.ctx.accent, '#2F6FDE');
  assert.equal(v.variants.minimal.ctx.siteName, 'TEST SHOP');
});

// ---------- ログ（DS-22） ----------
test('details/log carry codes only (DT-34): 入力・回答の文字列と名前がログと details に無い', async () => {
  await answered({ ...fullAnswers(), 'q-design-ref': CANARY });
  const errors = [];
  await submit('devA', { [CANARY]: CANARY }).catch((e) => errors.push(e));
  await submit('devA', { copy: CANARY }).catch((e) => errors.push(e));
  await submit('devA', { expectRevision: 3 }).catch((e) => errors.push(e));
  assert.equal(errors.length, 3);
  await submit('devA');
  const dump = JSON.stringify({ logs: log.logs, errors: errors.map((e) => ({ code: e.code, message: e.message, details: e.details })) });
  assert.doesNotMatch(dump, new RegExp(CANARY));
  assert.doesNotMatch(dump, /名前devA|TEST SHOP/);
  assert.ok(log.logs.every(([, m]) => m === 'design.submit'));
});

// ================= U5（IMPL_PLAN_STUDIO_AI_ONLY）: 旧 submitDesign の統制 =================
test('SO-TEST-07（旧 callable 側）: 協力会社の担当・担当外・無効・他案件／存在しない案件は同じ文言の permission-denied。何も書かない', async () => {
  await answered();
  await seedPartnerDev();
  const msg = async (uid, pid = 'p1') => { try { await submit(uid, { projectId: pid }); } catch (e) { return `${e.code}|${e.message}|${JSON.stringify(e.details ?? null)}`; } return 'ok'; };
  const base = await msg('devB');
  assert.match(base, /^permission-denied\|/);
  for (const [uid, pid] of [['devP', 'p1'], ['off', 'p1'], ['cli2', 'p1'], ['ptn', 'p1'], ['devA', 'nope'], ['devA', 'p2']]) assert.equal(await msg(uid, pid), base, `${uid} ${pid}`);
  assert.deepEqual(await versionIds(), []);
  assert.equal((await project()).design, undefined);
});

test('P-3: STUDIO_AI_MODE=on では旧 submitDesign は legacy-flow（権限の確認の後）。off・internal・flags なしは今のまま通る', async () => {
  await answered();
  await assert.rejects(submit('devA', {}, { deps: { flags: { mode: 'on' } } }), rejects('failed-precondition', { reason: 'legacy-flow' }));
  await assert.rejects(submit('adm', {}, { deps: { flags: { mode: 'on' } } }), rejects('failed-precondition', { reason: 'legacy-flow' }));
  await assert.rejects(submit('devB', {}, { deps: { flags: { mode: 'on' } } }), rejects('permission-denied')); // 担当外にはスイッチの状態を教えない
  assert.deepEqual(await versionIds(), []);
  for (const flags of [{ mode: 'off' }, { mode: 'internal', allowlist: ['p1'] }, undefined]) {
    await reset(); log = makeLog(); ({ smHash } = await seed()); await answered(); clock = T + 1000;
    assert.equal((await submit('devA', {}, { deps: { flags } })).revision, 1, JSON.stringify(flags));
  }
});

/* ---------- HIO U3: 版の番号の式（P-7。design.refine.revision を越える。追記だけ） ---------- */
test('HIO P-7: refine 取り下げの後（design.revision 1・refine {none, 2}）の旧方式の依頼は r3。2 回目の送信は duplicate（同じ結果・何も書かない）。上限は共有', async () => {
  await answered();
  await db.doc('projects/p1').update({ design: { status: 'draft', revision: 1, approvedRevision: 1, selected: 'creative', refine: { status: 'none', revision: 2 } } });
  const first = await submit('devA', { expectRevision: 1 });
  assert.equal(first.revision, 3);
  assert.deepEqual(await versionIds(), ['r3']);
  const before = JSON.stringify([await designApprovals(), await project()]);
  log.logs.length = 0;
  assert.deepEqual(await submit('devA', { expectRevision: 1 }), first);
  assert.ok(log.logs.some(([l, m]) => l === 'warn' && m === 'design.submit.duplicate'));
  assert.equal(JSON.stringify([await designApprovals(), await project()]), before);
  await db.doc('projects/p1').update({ design: { status: 'draft', revision: 1, refine: { status: 'none', revision: 50 } } });
  await assert.rejects(submit('devA', { expectRevision: 1 }), rejects('failed-precondition', { reason: 'revision-limit' }));
  await db.doc('projects/p1').update({ design: { status: 'draft', revision: 1, refine: { status: 'none', revision: 49 } } });
  assert.equal((await submit('devA', { expectRevision: 1 })).revision, 50);
});
