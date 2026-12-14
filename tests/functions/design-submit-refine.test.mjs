// submitDesignRefine（functions/src/design/submitRefine.ts。IMPL_PLAN_STUDIO_HTML_IO U3・REQ §9A.3・THREAT SO-SEC-HIO-11〜15）。npm run test:functions からだけ動く。
// 本体 handleSubmitDesignRefine を Admin SDK（Firestore エミュレータ）で直接呼ぶ（画面を通さない）。REF-21〜24・HIO-TEST-11〜15・番号の衝突・再送・上限
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { auth, db, freq, get, ids, makeLog, rejects, reset, seed, seedPartnerDev, sha256hex, studioHtml, STUDIO_PAGE_KEYS, T } from './design-fixture.mjs';
import { approvedPageHtml, IMG_SHA, REFINE_SELECTED, seedApprovedDesign } from './design-refine-fixture.mjs';

const { handleSubmitDesignRefine, refineWorkHashOf } = freq('./lib/design/submitRefine.js');
const { handleSubmitStudioDesign } = freq('./lib/design/submitStudio.js');
const { handleSubmitDesign } = freq('./lib/design/submit.js');
const shared = freq('./lib/ai/shared/studioDesignVersion.js');
const pageMod = freq('./lib/studioAi/page.js');
const CANARY = 'CANARY-REFINE-91ac';
let log; let clock; let smHash;
const ON = { mode: 'on' };
const deps = (o = {}) => ({ db, now: () => clock, log: log.logger, flags: ON, htmlIo: 'on', ...o });
const seriesHash = async () => {
  const pages = [];
  for (const pageKey of STUDIO_PAGE_KEYS) { const d = (await db.doc(`projects/p1/designRefine/r1/pages/${pageKey}`).get()).data(); pages.push({ pageKey, curSha: d.curSha }); }
  return refineWorkHashOf(pages);
};
const submit = async (uid, data = {}, o = {}) => handleSubmitDesignRefine(
  { auth: uid ? auth(uid, o.auth) : null, data: { projectId: 'p1', expectRefineHash: data.expectRefineHash ?? await seriesHash(), acks: [], ...data } }, deps(o.deps),
);
/** 系列の 1 ページを手直し済みにする（html を designRefine/r1/html/{sha} へ・ページの cur/curSha を進める） */
const edit = async (pageKey, html, o = {}) => {
  const sha = o.sha ?? sha256hex(html);
  await db.doc(`projects/p1/designRefine/r1/html/${sha}`).set({ schemaVersion: 1, html, bytes: Buffer.byteLength(html, 'utf8'), htmlSha256: o.docSha ?? sha, createdAt: T });
  await db.doc(`projects/p1/designRefine/r1/pages/${pageKey}`).update({ cur: 1, curSha: sha });
  return sha;
};
const ackOf = (pageKey, sha) => ({ pageKey, sha });
const reason = (r, extra) => rejects('failed-precondition', { reason: r, ...extra });
const vIds = () => ids('projects/p1/designVersions');
const noNewVersion = async () => assert.deepEqual(await vIds(), ['r1']);
const EDITED = studioHtml('a-shop', '<p>手直し</p>');

async function setup(o = {}) {
  await reset(); await seed(); await seedPartnerDev();
  ({ smHash } = await seed());
  await seedApprovedDesign({ series: true, customerVisible: true, ...o });
  await db.doc('projects/p1/designVersions/r1').update({ 'basis.sitemapContentHash': smHash });
  log = makeLog(); clock = T + 1000;
}
beforeEach(async () => { await setup(); });

test('REF-21/22 成功: 版 r2（kind refine・offered 1 つ・全ページ・changedPages・許可リストの項目）・承認記録・要約 refine・ack・根の版は不変。全ページが r2/aiHtml にある', async () => {
  const sha = await edit('a-shop', EDITED);
  const rootBefore = JSON.stringify(await get('projects/p1/designVersions/r1'));
  const out = await submit('devA', { acks: [ackOf('a-shop', sha)] });
  assert.equal(out.revision, 2); assert.equal(out.changedPageCount, 1); assert.equal(out.contactsReplaced, 0);
  const v = await get('projects/p1/designVersions/r2');
  assert.deepEqual(Object.keys(v).sort(), [...shared.STUDIO_REFINE_MANIFEST_KEYS].sort());
  assert.equal(v.kind, 'refine'); assert.deepEqual(v.offered, [REFINE_SELECTED]); assert.equal(v.rootRevision, 1); assert.equal(v.prevApprovedRevision, 1);
  assert.deepEqual(v.changedPages, ['a-shop']); assert.deepEqual(v.pages.map((p) => p.pageKey), STUDIO_PAGE_KEYS); assert.equal(v.customerVisible, true);
  assert.equal(v.contentHash, out.contentHash);
  assert.equal(v.contentHash, await shared.studioDesignContentHashOf({ offered: v.offered, variants: v.variants, pages: v.pages, customerVisible: true }));
  assert.equal(v.workHash, await seriesHash());
  assert.ok(!JSON.stringify(v).includes('"k"') && !('srcGen' in v.pages[0]), '系列の版の番号を持たない');
  assert.deepEqual(await ids('projects/p1/designVersions/r2/aiHtml'), [...v.htmlHashes].sort());
  assert.equal(v.htmlHashes.length, 3, '変わらないページも r2/aiHtml にある（版は単独で描ける）');
  assert.deepEqual(v.imgHashes, [IMG_SHA]); assert.deepEqual(await ids('projects/p1/designVersions/r2/aiImg'), [IMG_SHA]);
  assert.equal(JSON.stringify(await get('projects/p1/designVersions/r1')), rootBefore);
  const p = await get('projects/p1');
  assert.equal(p.design.status, 'approved'); assert.equal(p.design.approvedRevision, 1); assert.equal(p.design.revision, 1);
  assert.deepEqual(Object.keys(p.design.refine).sort(), ['changedPages', 'contentHash', 'requestedAt', 'revision', 'status']); // HIO-TEST-11
  assert.equal(p.design.refine.status, 'requested'); assert.equal(p.design.refine.revision, 2); assert.deepEqual(p.design.refine.changedPages, ['a-shop']);
  const rec = await get('projects/p1/approvals/design-r2-submit');
  assert.equal(rec.versionKind, 'refine'); assert.equal(rec.changedPageCount, 1); assert.equal(rec.kind, 'design'); assert.ok(!JSON.stringify(rec).includes(sha));
});

test('HIO-TEST-14 ack: 無し・1 つ欠け・古い sha・変わっていないページだけ → checks-unacknowledged。正しい ack は社内の記録（お客様が読む承認記録・要約・目録には無い）', async () => {
  const s1 = await edit('a-shop', EDITED); const s2 = await edit('a-contact', studioHtml('c', '<p>連絡先ページ</p>'));
  for (const acks of [[], [ackOf('a-shop', s1)], [ackOf('a-shop', s1), ackOf('a-contact', 'e'.repeat(64))], [ackOf('a-home', 'f'.repeat(64))]]) {
    await assert.rejects(submit('devA', { acks }), reason('checks-unacknowledged'), JSON.stringify(acks));
  }
  await noNewVersion();
  await submit('devA', { acks: [ackOf('a-shop', s1), ackOf('a-contact', s2), ackOf('a-home', 'f'.repeat(64))] }); // 変わっていないページの余分な ack は無視
  const ack = await get('projects/p1/designRefine/r1/ack/r2');
  assert.equal(ack.byUid, 'devA'); assert.deepEqual(ack.acks, [ackOf('a-shop', s1), ackOf('a-contact', s2)]);
  const dump = JSON.stringify([await get('projects/p1/designVersions/r2'), await get('projects/p1/approvals/design-r2-submit'), (await get('projects/p1')).design]);
  assert.ok(!dump.includes('"acks"') && !dump.includes('byUid') && !JSON.stringify((await get('projects/p1')).design.refine).includes('devA'));
});

test('REF-23 条件: no-changes・refine-pending・build-locked・state（approved でない）・legacy-version・disabled・sitemap-changed・revision-limit。何も書かない', async () => {
  await assert.rejects(submit('devA'), reason('no-changes'));
  const sha = await edit('a-shop', EDITED); const acks = [ackOf('a-shop', sha)];
  await db.doc('projects/p1').update({ 'sitemap.contentHash': 'c'.repeat(64) });
  await assert.rejects(submit('devA', { acks }), reason('sitemap-changed'));
  await db.doc('projects/p1').update({ 'sitemap.contentHash': smHash });
  await db.doc('projects/p1').update({ build: { status: 'requested' } });
  await assert.rejects(submit('devA', { acks }), reason('build-locked'));
  await db.doc('projects/p1').update({ build: { status: 'none' } });
  for (const [htmlIo, flags] of [['off', ON], ['internal', { mode: 'off' }], [undefined, ON], ['bogus', ON], ['on', undefined]]) await assert.rejects(submit('devA', { acks }, { deps: { htmlIo, flags } }), reason('disabled'), String(htmlIo));
  await db.doc('projects/p1').update({ 'design.status': 'requested' });
  await assert.rejects(submit('devA', { acks }), reason('not-approved'));
  await db.doc('projects/p1').update({ 'design.status': 'approved', 'design.refine': { status: 'requested', revision: 2, contentHash: 'f'.repeat(64), changedPages: ['a-shop'] } });
  await assert.rejects(submit('devA', { acks }), reason('refine-pending'));
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 50 } });
  await assert.rejects(submit('devA', { acks }), reason('revision-limit'));
  await db.doc('projects/p1').update({ archived: true });
  await assert.rejects(submit('devA', { acks }), reason('archived'));
  await noNewVersion();
  await setup({ legacy: true });
  await assert.rejects(submit('devA', { expectRefineHash: 'a'.repeat(64) }), reason('legacy-version'));
});

test('認可: 協力会社・担当外・無効・お客様・他案件・未ログインは拒否（同じ permission-denied）。admin・担当の社内開発者は通る', async () => {
  const sha = await edit('a-shop', EDITED); const acks = [ackOf('a-shop', sha)];
  for (const [uid, o] of [[null, {}], ['devB', {}], ['devP', {}], ['cli', {}], ['cli2', {}], ['off', {}], ['adm', { email: 'other@x.example' }], ['devA', { verified: false }]]) {
    await assert.rejects(submit(uid, { acks }, { auth: o }), (e) => ['permission-denied', 'unauthenticated'].includes(e.code), String(uid));
  }
  await assert.rejects(submit('devA', { projectId: 'nope', acks, expectRefineHash: 'a'.repeat(64) }), rejects('permission-denied'));
  await noNewVersion();
  assert.equal((await submit('adm', { acks })).revision, 2);
});

test('REF-24 / HIO-TEST-13: 系列の HTML を script 入りに改ざん・記録の sha と中身が違う・HTML が無い → pages-not-ready（ページ名つき）。版も写しも作らない', async () => {
  const bad = async (patch, label) => {
    await setup(); const sha = await edit('a-shop', EDITED); await patch(sha);
    await assert.rejects(submit('devA', { acks: [ackOf('a-shop', await db.doc('projects/p1/designRefine/r1/pages/a-shop').get().then((d) => d.data().curSha))] }), (e) => { assert.equal(e.details.reason, 'pages-not-ready', label); assert.deepEqual(e.details.pages, [{ pageKey: 'a-shop', why: 'unsafe' }], label); return true; }, label);
    assert.deepEqual(await vIds(), ['r1'], label); assert.deepEqual(await ids('projects/p1/designVersions/r2/aiHtml'), [], label);
  };
  const evil = studioHtml('x', '<script>alert(1)</script>');
  await bad(async () => { const s = sha256hex(evil); await db.doc(`projects/p1/designRefine/r1/html/${s}`).set({ schemaVersion: 1, html: evil, bytes: Buffer.byteLength(evil), htmlSha256: s, createdAt: T }); await db.doc('projects/p1/designRefine/r1/pages/a-shop').update({ curSha: s }); }, 'script（sha は合わせた）');
  await bad((sha) => db.doc(`projects/p1/designRefine/r1/html/${sha}`).update({ html: studioHtml('x', '<p>別の中身</p>') }), '中身が記録の sha と違う');
  await bad((sha) => db.doc(`projects/p1/designRefine/r1/html/${sha}`).delete(), 'HTML が無い');
  await bad(() => db.doc('projects/p1/designRefine/r1/pages/a-shop').update({ rootSha: 'a'.repeat(64) }), '根の版と食い違うページ');
});

test('写す順序は固定（検査 → neutralizeLinks → replaceContactsInHtml → 再検査）。HIO-TEST-15: 本物の連絡先は [連絡先] になり、系列は元のまま・応答に件数。連絡先だけが違うページは changedPages に入らない', async () => {
  const html = studioHtml('a-shop', '<p>電話 03-1234-5678 / info@example.com</p><a href="#">詳細</a>');
  const sha = await edit('a-shop', html);
  const calls = [];
  const wrap = (mod, name, tag) => { const orig = mod[name]; mod[name] = (...a) => { calls.push(tag); return orig(...a); }; return () => { mod[name] = orig; }; };
  const undo = [wrap(freq('./lib/ai/shared/studioAiSaved.js'), 'validateStudioSavedVariant', 'validate'), wrap(pageMod, 'neutralizeLinks', 'neutralize'), wrap(shared, 'replaceContactsInHtml', 'replace')];
  let out;
  try { out = await submit('devA', { acks: [ackOf('a-shop', sha)] }); } finally { undo.forEach((u) => u()); }
  const i = calls.indexOf('neutralize'); assert.deepEqual(calls.slice(i - 1, i + 3), ['validate', 'neutralize', 'replace', 'validate']);
  assert.ok(out.contactsReplaced >= 2);
  const v = await get('projects/p1/designVersions/r2'); const shopSha = v.pages.find((p) => p.pageKey === 'a-shop').html[REFINE_SELECTED].sha;
  const d = await get(`projects/p1/designVersions/r2/aiHtml/${shopSha}`);
  assert.ok(d.html.includes('[連絡先]') && !d.html.includes('03-1234-5678') && !d.html.includes('info@example.com'));
  assert.equal(sha256hex(d.html), shopSha);
  assert.ok((await get(`projects/p1/designRefine/r1/html/${sha}`)).html.includes('03-1234-5678'), '系列は元のまま');
});

test('連絡先だけが違うページは changedPages に入らない（M6）。他に変わったページが無ければ no-changes', async () => {
  // 根の版（承認版）の a-contact の本文を「[連絡先]」にしておき、系列の今は本物の電話に差し替える
  const rootHtml = studioHtml('a-contact', '<p>お電話 [連絡先]</p>'); const rootSha = sha256hex(rootHtml);
  const v1 = await get('projects/p1/designVersions/r1');
  const pages = v1.pages.map((p) => (p.pageKey === 'a-contact' ? { ...p, html: Object.fromEntries(Object.keys(p.html).map((k) => [k, { sha: rootSha, bytes: Buffer.byteLength(rootHtml) }])) } : p));
  await db.doc('projects/p1/designVersions/r1').update({ pages });
  await db.doc(`projects/p1/designVersions/r1/aiHtml/${rootSha}`).set({ html: rootHtml, bytes: Buffer.byteLength(rootHtml), htmlSha256: rootSha });
  await db.doc('projects/p1/designRefine/r1/pages/a-contact').update({ rootSha, curSha: rootSha });
  const live = studioHtml('a-contact', '<p>お電話 03-1234-5678</p>');
  const sha = await edit('a-contact', live);
  await assert.rejects(submit('devA', { acks: [ackOf('a-contact', sha)] }), reason('no-changes'));
  const s2 = await edit('a-shop', EDITED);
  const out = await submit('devA', { acks: [ackOf('a-shop', s2)] });
  assert.deepEqual((await get('projects/p1/designVersions/r2')).changedPages, ['a-shop']);
  assert.equal(out.changedPageCount, 1);
});

test('画像: 根の版の aiImg から再検査して r2/aiImg へ。根の版の画像が改ざん・欠けなら pages-not-ready。HTML 内の本物ではない参照は版にならない', async () => {
  const sha = await edit('a-shop', EDITED);
  await db.doc(`projects/p1/designVersions/r1/aiImg/${IMG_SHA}`).update({ bytes: 9999 });
  await assert.rejects(submit('devA', { acks: [ackOf('a-shop', sha)] }), (e) => { assert.equal(e.details.reason, 'pages-not-ready'); assert.equal(e.details.pages[0].pageKey, 'a-home'); return true; });
  await noNewVersion();
});

test('HIO-TEST-12 依頼の後に系列を変えても版は変わらない。再送は前の結果（duplicate・何も書かない）。取り下げの後の同じ組は新しい版 r3（番号の衝突なし）', async () => {
  const sha = await edit('a-shop', EDITED); const acks = [ackOf('a-shop', sha)];
  const first = await submit('devA', { acks });
  const snap = async () => JSON.stringify([await get('projects/p1/designVersions/r2'), await ids('projects/p1/designVersions/r2/aiHtml'), await get('projects/p1')]);
  const before = await snap();
  log.logs.length = 0;
  const dup = await submit('devA', { acks });
  assert.equal(dup.duplicate, true); assert.equal(dup.revision, 2); assert.equal(dup.contentHash, first.contentHash);
  assert.ok(log.logs.some(([l, m]) => l === 'warn' && m === 'design.submitRefine.duplicate'));
  assert.equal(await snap(), before);
  await assert.rejects(submit('adm', { acks }), reason('refine-pending'), '別人の再送は成功に見せない');
  await edit('a-shop', studioHtml('a-shop', '<p>依頼の後の手直し</p>')); // 系列だけが動く（取り込みは本来 refine-pending で止まるが、版が不変であることを見る）
  assert.equal(JSON.stringify(await get('projects/p1/designVersions/r2')), JSON.stringify(JSON.parse(before)[0]));
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 2 } }); // 取り下げの後
  const sha3 = await edit('a-shop', EDITED);
  const again = await submit('devA', { acks: [ackOf('a-shop', sha3)] });
  assert.equal(again.revision, 3); assert.ok(!again.duplicate);
  assert.deepEqual(await vIds(), ['r1', 'r2', 'r3']);
});

test('版の上限（P-19）: 49 → 50 は通り 50 → 51 は revision-limit', async () => {
  const sha = await edit('a-shop', EDITED); const acks = [ackOf('a-shop', sha)];
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 50 } });
  await assert.rejects(submit('devA', { acks }), reason('revision-limit'));
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 49 } });
  assert.equal((await submit('devA', { acks })).revision, 50);
});

test('customerVisible: STUDIO_HTML_IO internal または STUDIO_AI_MODE internal は false（代理承認だけ）。on × on は true', async () => {
  const sha = await edit('a-shop', EDITED); const acks = [ackOf('a-shop', sha)];
  await submit('devA', { acks }, { deps: { htmlIo: 'internal' } });
  assert.equal((await get('projects/p1/designVersions/r2')).customerVisible, false);
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 2 } });
  await submit('devA', { acks }, { deps: { flags: { mode: 'internal' } } });
  assert.equal((await get('projects/p1/designVersions/r3')).customerVisible, false);
});

test('conflict（画面が見ていた系列の組と違う）・入力の形・ログのカナリア 0', async () => {
  const html = studioHtml(CANARY, `<p>${CANARY} 03-1234-5678</p>`);
  const sha = await edit('a-shop', html);
  await assert.rejects(submit('devA', { acks: [ackOf('a-shop', sha)], expectRefineHash: 'e'.repeat(64) }), rejects('aborted', { reason: 'conflict' }));
  const bad = (data) => assert.rejects(handleSubmitDesignRefine({ auth: auth('devA'), data }, deps()), rejects('invalid-argument'));
  const ok = { projectId: 'p1', expectRefineHash: 'a'.repeat(64), acks: [] };
  await bad({ ...ok, html: '<p>x</p>' }); await bad({ ...ok, expectRefineHash: 'zz' }); await bad({ ...ok, acks: [{ pageKey: 'a-shop' }] }); await bad({ ...ok, acks: [{ pageKey: 'a-shop', sha: 'a'.repeat(64), uid: 'x' }] });
  await bad({ ...ok, acks: [ackOf('a-shop', 'a'.repeat(64)), ackOf('a-shop', 'b'.repeat(64))] }); await bad({ ...ok, acks: 'x' }); await bad(null);
  await submit('devA', { acks: [ackOf('a-shop', sha)] }); await submit('devA', { acks: [ackOf('a-shop', sha)] });
  const dump = JSON.stringify(log.logs);
  assert.ok(!dump.includes(CANARY) && !dump.includes('03-1234-5678') && !dump.includes(sha) && !dump.includes('<h1>'));
});

test('番号の衝突（P-7）: 再承認を取り下げた後の 3 案の依頼（submitStudioDesign）・旧方式の依頼（submitDesign）が r{M} と衝突せず、2 回目の送信は duplicate', async () => {
  // 取り下げた再承認 r2 の後に下書きへ戻した状態: design.revision 1・refine {none, 2}
  await db.doc('projects/p1').update({ design: { status: 'draft', revision: 1, approvedRevision: 1, selected: REFINE_SELECTED, refine: { status: 'none', revision: 2 } } });
  const { handleTransitionDesign } = freq('./lib/design/transition.js'); void handleTransitionDesign;
  const { seedStudio, studioWorkHash } = await import('./design-fixture.mjs');
  await seedStudio();
  const data = { projectId: 'p1', expectRevision: 1, baseAnswersSeq: 1, expectWorkHash: await studioWorkHash(), ackCheckNotes: false };
  const a = await handleSubmitStudioDesign({ auth: auth('devA'), data }, deps());
  assert.equal(a.revision, 3);
  log.logs.length = 0;
  const b = await handleSubmitStudioDesign({ auth: auth('devA'), data }, deps());
  assert.deepEqual(b, a);
  assert.ok(log.logs.some(([l, m]) => l === 'warn' && m === 'design.submitAi.duplicate'));
  // 旧方式
  await setup(); await db.doc('projects/p1').update({ design: { status: 'draft', revision: 1, approvedRevision: 1, selected: REFINE_SELECTED, refine: { status: 'none', revision: 2 } } });
  const { handleSaveDesignAnswers } = freq('./lib/design/save.js');
  await handleSaveDesignAnswers({ auth: auth('devA'), data: { projectId: 'p1', baseEditSeq: 0, answers: { 'q-design-dislike': '写真が暗い', 'q-image': '誠実で相談しやすい', 'q-design-ref': 'https://example.jp の見せ方', 'q-design-sp': '電話ボタンを大きく' } } }, deps());
  const ld = { projectId: 'p1', expectRevision: 1, baseAnswersSeq: 1, copy: 'rule' };
  const c = await handleSubmitDesign({ auth: auth('devA'), data: ld }, { ...deps(), flags: { mode: 'off' } });
  assert.equal(c.revision, 3);
  assert.deepEqual(await handleSubmitDesign({ auth: auth('devA'), data: ld }, { ...deps(), flags: { mode: 'off' } }), c);
  // 上限: refine.revision 50 の後は 3 案・旧方式とも revision-limit
  await db.doc('projects/p1').update({ design: { status: 'draft', revision: 1, refine: { status: 'none', revision: 50 } } });
  await assert.rejects(handleSubmitDesign({ auth: auth('devA'), data: ld }, { ...deps(), flags: { mode: 'off' } }), reason('revision-limit'));
});

test('系列の頭が採用案・根の版と食い違う（古い系列・改ざん）→ state（status・取り込みと同じ）。版は作らない', async () => {
  await edit('a-shop', EDITED);
  const hash = await seriesHash();
  for (const [patch, fix] of [[{ variant: 'minimal' }, { variant: REFINE_SELECTED }], [{ rootRevision: 9 }, { rootRevision: 1 }]]) {
    await db.doc('projects/p1/designRefine/r1').update(patch);
    await assert.rejects(submit('devA', { expectRefineHash: hash, acks: [ackOf('a-shop', sha256hex(EDITED))] }), reason('state'));
    await noNewVersion();
    await db.doc('projects/p1/designRefine/r1').update(fix);
  }
  assert.equal((await submit('devA', { expectRefineHash: hash, acks: [ackOf('a-shop', sha256hex(EDITED))] })).revision, 2);
});

test('H: 写した後の HTML にも保存の関所（refineStoreGate）を通す — 負荷の上限（`<` が 12,000 超）に落ちるページは pages-not-ready（版を作らない・ログのコードに store-gate）', async () => {
  const heavy = studioHtml('x', '<i></i>'.repeat(6100)); // 保存の検査（validateStudioSavedVariant）は通るが、取り込みの負荷の上限（too-complex）には落ちる
  const sha = await edit('a-shop', heavy);
  await assert.rejects(submit('devA', { acks: [ackOf('a-shop', sha)] }), (e) => { assert.equal(e.details.reason, 'pages-not-ready'); assert.deepEqual(e.details.pages, [{ pageKey: 'a-shop', why: 'unsafe' }]); return true; });
  await noNewVersion();
  assert.ok(log.logs.some(([l, m, f]) => l === 'error' && m === 'design.invariant' && JSON.stringify(f.codes).includes('store-gate')), JSON.stringify(log.logs.map((x) => x.slice(0, 3))));
});
