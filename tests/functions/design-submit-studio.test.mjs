// submitStudioDesign（functions/src/design/submitStudio.ts。IMPL_PLAN_STUDIO_AI_ONLY U4・DATA_STUDIO_AI_ONLY §3・§4）。npm run test:functions からだけ動く。
// 本体 handleSubmitStudioDesign を Admin SDK（Firestore エミュレータ）で直接呼ぶ（画面を通さない）。SO-TEST-01(c)・06・07（新 callable 側）・08・12・冪等・TX の再試行
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  auth, db, EDITOR_DENY, freq, get, ids, makeLog, rejects, reset, seed, seedPartnerDev, seedStudio, sha256hex, studioHtml, studioWorkHash, STUDIO_PAGE_KEYS, STUDIO_VARIANTS, T,
} from './design-fixture.mjs';

const { handleSubmitStudioDesign } = freq('./lib/design/submitStudio.js');
const { handleTransitionDesign } = freq('./lib/design/transition.js');
const shared = freq('./lib/ai/shared/studioDesignVersion.js');
const savedMod = freq('./lib/ai/shared/studioAiSaved.js');
const pageMod = freq('./lib/studioAi/page.js');

const CANARY = 'CANARY-AIHTML-5d1e';
let log; let clock;
const ON = { mode: 'on', allowlist: [] };
const deps = (o = {}) => ({ db, now: () => clock, log: log.logger, flags: ON, ...o });
// 画面が見ていた作業状態（slot・世代・保存した HTML の sha256）を、今の保存内容から作る（サーバーと同じ式）
const dbWorkHash = async () => {
  const pages = [];
  for (const pageKey of STUDIO_PAGE_KEYS) {
    const cur = {};
    for (const v of STUDIO_VARIANTS) { const d = (await db.doc(`projects/p1/studioAiPages/${pageKey}/studioAiVariants/${v}-a`).get()).data(); cur[v] = ['a', 1, d.htmlSha256]; }
    pages.push({ pageKey, cur });
  }
  return shared.studioDesignWorkHash(pages);
};
const submit = async (uid, data = {}, o = {}) => handleSubmitStudioDesign(
  { auth: uid ? auth(uid, o.auth) : null, data: { projectId: 'p1', expectRevision: 0, baseAnswersSeq: 1, expectWorkHash: await dbWorkHash(), ackCheckNotes: false, ...data } }, deps(o.deps),
);
const reason = (r, extra) => rejects('failed-precondition', { reason: r, ...extra });
const htmlIds = (rev = 1) => ids(`projects/p1/designVersions/r${rev}/aiHtml`);
const noWrites = async () => { assert.deepEqual(await ids('projects/p1/designVersions'), []); assert.equal((await ids('projects/p1/approvals')).filter((x) => x.startsWith('design-')).length, 0); assert.equal((await get('projects/p1')).design, undefined); };

beforeEach(async () => { await reset(); log = makeLog(); clock = T + 1000; await seed(); await seedPartnerDev(); await seedStudio(); });

test('成功: 目録（許可リストの項目だけ）・HTML 9 文書（文書 ID＝sha）・承認記録 submit・要約 requested（キーは今と同じ）・contentHash の再計算', async () => {
  const out = await submit('devA');
  assert.equal(out.revision, 1);
  const v = await get('projects/p1/designVersions/r1');
  assert.deepEqual(Object.keys(v).sort(), [...shared.STUDIO_DESIGN_MANIFEST_KEYS].sort());
  assert.equal(v.source, 'studio-ai'); assert.equal(v.pageCount, 3); assert.equal(v.submittedBy, 'devA');
  assert.deepEqual(v.pages.map((p) => p.pageKey), STUDIO_PAGE_KEYS); // 承認版の after の順（トップ先頭）
  assert.equal(v.contentHash, out.contentHash);
  assert.equal(v.contentHash, await shared.studioDesignContentHashOf({ offered: v.offered, variants: v.variants, pages: v.pages, customerVisible: v.customerVisible }));
  assert.equal(v.workHash, await studioWorkHash());
  assert.equal(v.htmlHashes.length, 9);
  assert.deepEqual(await htmlIds(), [...v.htmlHashes].sort());
  for (const h of v.htmlHashes) { const d = await get(`projects/p1/designVersions/r1/aiHtml/${h}`); assert.equal(sha256hex(d.html), h); assert.equal(d.htmlSha256, h); assert.deepEqual(Object.keys(d).sort(), ['bytes', 'createdAt', 'html', 'htmlSha256', 'schemaVersion']); }
  const a = await get('projects/p1/approvals/design-r1-submit');
  assert.equal(a.source, 'studio-ai'); assert.equal(a.pageCount, 3); assert.equal(a.contentHash, out.contentHash); assert.equal(a.actorUid, 'devA');
  const p = await get('projects/p1');
  assert.deepEqual(Object.keys(p.design).sort(), ['contentHash', 'requestedAt', 'revision', 'sitemapRevision', 'status']);
  assert.equal(p.design.status, 'requested'); assert.equal(p.design.revision, 1);
  assert.equal((await ids('projects/p1/studioAiPages/a-home/studioAiParts')).length, 0); // 指摘なし・ack なし
  assert.ok(log.logs.some(([l, m]) => l === 'info' && m === 'design.submitAi'));
});

test('写す順序は固定: 保存の検査 → neutralizeLinks → replaceContactsInHtml → 再検査（呼び出し順）。表示文字の連絡先は [連絡先] に置き換わり、作業中の案は書き換えない', async () => {
  const html = studioHtml('x', '<p>電話 03-1234-5678 / info@example.com</p><a href="#">詳細</a>');
  await seedStudio({ html: { 'a-home:minimal': html } });
  const calls = [];
  const wrap = (mod, name, tag) => { const orig = mod[name]; mod[name] = (...a) => { calls.push(tag); return orig(...a); }; return () => { mod[name] = orig; }; };
  const undo = [wrap(savedMod, 'validateStudioSavedVariant', 'validate'), wrap(pageMod, 'neutralizeLinks', 'neutralize'), wrap(shared, 'replaceContactsInHtml', 'replace')];
  try { await submit('devA'); } finally { undo.forEach((u) => u()); }
  assert.deepEqual(calls.slice(0, 4), ['validate', 'neutralize', 'replace', 'validate']);
  const v = await get('projects/p1/designVersions/r1');
  const sha = v.pages[0].html.minimal.sha;
  const d = await get(`projects/p1/designVersions/r1/aiHtml/${sha}`);
  assert.ok(d.html.includes('[連絡先]') && !d.html.includes('03-1234-5678') && !d.html.includes('info@example.com'));
  assert.equal(sha256hex(d.html), sha);
  assert.ok((await get('projects/p1/studioAiPages/a-home/studioAiVariants/minimal-a')).html.includes('03-1234-5678'));
});

test('SO-TEST-07（新）: 認可の行列。協力会社の担当・担当外・無効・お客様・未ログイン・メール不一致は拒否で何も書かない。他案件・存在しない案件・担当外は同じ文言', async () => {
  for (const [name, uid, o, code] of [...EDITOR_DENY, ['協力会社（所属 partner の担当）', 'devP', {}, 'permission-denied']]) {
    await assert.rejects(submit(uid, {}, { auth: o }), rejects(code), name);
  }
  await noWrites();
  const msg = async (uid, pid) => { try { await submit(uid, { projectId: pid }); } catch (e) { return `${e.code}|${e.message}|${JSON.stringify(e.details ?? null)}`; } return 'ok'; };
  const base = await msg('devB', 'p1');
  assert.match(base, /^permission-denied\|/);
  assert.equal(await msg('devP', 'p1'), base); assert.equal(await msg('devA', 'nope'), base); assert.equal(await msg('devA', 'p2'), base); assert.equal(await msg('cli2', 'p1'), base);
  await db.doc('projects/p1').update({ archived: true });
  await assert.rejects(submit('devA'), reason('archived')); await assert.rejects(submit('devP'), rejects('failed-precondition', { reason: 'archived' }), 'archived は assertDesignEditor と同じ順');
  await db.doc('projects/p1').update({ archived: false });
  for (const uid of ['adm', 'devA']) { await reset(); await seed(); await seedStudio(); assert.equal((await submit(uid)).revision, 1, uid); }
});

test('SO-TEST-06（SO-INT で更新）: STUDIO_AI_MODE が on・internal 以外（off・不明・flags なし）は ai-version-disabled。internal は許可リストを見ず全案件で通る。権限の無い人には mode を教えない', async () => {
  for (const flags of [{ mode: 'off' }, { mode: 'ON' }, { mode: 'bogus' }, { mode: 1 }, undefined]) {
    await assert.rejects(submit('devA', {}, { deps: { flags } }), reason('ai-version-disabled'), JSON.stringify(flags));
  }
  await assert.rejects(submit('devP', {}, { deps: { flags: { mode: 'off' } } }), rejects('permission-denied'));
  await noWrites();
  for (const flags of [{ mode: 'internal', allowlist: [] }, { mode: 'internal', allowlist: ['p9'] }, { mode: 'internal' }]) {
    await reset(); await seed(); await seedPartnerDev(); await seedStudio();
    assert.equal((await submit('devA', {}, { deps: { flags } })).revision, 1, JSON.stringify(flags));
    const v = await get('projects/p1/designVersions/r1');
    assert.equal(v.customerVisible, false, 'internal の版はお客様に見せない');
    assert.equal(v.contentHash, await shared.studioDesignContentHashOf({ offered: v.offered, variants: v.variants, pages: v.pages, customerVisible: false }));
  }
  await reset(); await seed(); await seedPartnerDev(); await seedStudio();
  await submit('devA');
  assert.equal((await get('projects/p1/designVersions/r1')).customerVisible, true, 'on の版はお客様に見せる');
});

test('古いページ（page 文書に curSha が無い）でも依頼できる（サーバーはスロット文書の htmlSha256 を使う）。画面が読んだ HTML の sha が違えば conflict', async () => {
  for (const pk of STUDIO_PAGE_KEYS) for (const v of STUDIO_VARIANTS) await db.doc(`projects/p1/studioAiPages/${pk}`).update({ [`variants.${v}.curSha`]: null });
  const tampered = await studioWorkHash(STUDIO_PAGE_KEYS, { 'a-home:minimal': studioHtml('x', '<p>違う</p>') });
  await assert.rejects(submit('devA', { expectWorkHash: tampered }), rejects('aborted', { reason: 'conflict' }));
  await noWrites();
  assert.equal((await submit('devA', { expectWorkHash: await studioWorkHash() })).revision, 1);
});

test('P1: 削除→作り直しで同じ slot・世代に別の HTML が入ると、画面が見ていた workHash と食い違い conflict（版は作らない）。依頼の途中（TX の直前）で入れ替わっても同じ', async () => {
  const slot = 'projects/p1/studioAiPages/a-home/studioAiVariants/minimal-a';
  const html = studioHtml('x', '<p>別の中身（削除→再生成で同じスロット・世代）</p>');
  const swap = () => db.doc(slot).update({ html, bytes: Buffer.byteLength(html, 'utf8'), htmlSha256: sha256hex(html) });
  const before = await studioWorkHash();
  await swap();
  await assert.rejects(submit('devA', { expectWorkHash: before }), rejects('aborted', { reason: 'conflict' }));
  await noWrites();
  await reset(); await seed(); await seedPartnerDev(); await seedStudio();
  let swapped = false;
  const racy = new Proxy(db, { get(t, k) {
    if (k === 'runTransaction') return async (fn, ...r) => { if (!swapped) { swapped = true; await swap(); } return t.runTransaction(fn, ...r); };
    const v = Reflect.get(t, k); return typeof v === 'function' ? v.bind(t) : v;
  } });
  await assert.rejects(submit('devA', {}, { deps: { db: racy } }), rejects('aborted', { reason: 'conflict' }));
  await noWrites();
  // 画面も同じ HTML を見ていた（作り直した後の workHash）なら通り、版の HTML は今のスロットの中身
  await reset(); await seed(); await seedPartnerDev(); await seedStudio({ html: { 'a-home:minimal': html } });
  assert.equal((await submit('devA', { expectWorkHash: await studioWorkHash(STUDIO_PAGE_KEYS, { 'a-home:minimal': html }) })).revision, 1);
});

test('判定の順: state・req-not-approved・sitemap-not-approved・answers-missing・no-target-pages・page-running（lock・purging・running ページ）・revision-limit', async () => {
  await db.doc('projects/p1').update({ design: { status: 'approved', revision: 1 } });
  await assert.rejects(submit('devA', { expectRevision: 1 }), reason('state'));
  await db.doc('projects/p1').update({ design: { status: 'draft', revision: 50 } });
  await assert.rejects(submit('devA', { expectRevision: 50 }), reason('revision-limit'));
  await db.doc('projects/p1').update({ design: { status: 'draft', revision: 0 } });
  await db.doc('projects/p1').update({ requirements: { status: 'draft', revision: 2 } });
  await assert.rejects(submit('devA'), reason('req-not-approved'));
  await db.doc('projects/p1').update({ requirements: { status: 'approved', revision: 2, approvalId: 'requirements-r2-approve' } });
  await db.doc('projects/p1').update({ 'sitemap.status': 'draft' });
  await assert.rejects(submit('devA'), reason('sitemap-not-approved'));
  await db.doc('projects/p1').update({ 'sitemap.status': 'approved' });
  await db.doc('projects/p1/design/requirements').update({ answers: {} });
  await assert.rejects(submit('devA'), reason('answers-missing'));
  await seedStudio();
  await db.doc('projects/p1/studioAi/targets').set({ overrides: { 'a-home': false, 'a-shop': false, 'a-contact': false } });
  await assert.rejects(submit('devA'), reason('no-target-pages'));
  await db.doc('projects/p1/studioAi/targets').delete();
  await db.doc('projects/p1/studioAi/lock').set({ activeRunId: 'run9', activePageKey: 'a-shop', lockUntil: clock + 10_000 });
  await assert.rejects(submit('devA'), reason('page-running'));
  await db.doc('projects/p1/studioAi/lock').set({ activeRunId: 'purging', activePageKey: null, lockUntil: 1 });
  await assert.rejects(submit('devA'), reason('page-running'));
  await db.doc('projects/p1/studioAi/lock').set({ activeRunId: 'old', activePageKey: 'a-shop', lockUntil: clock - 1 }); // 経過した lock は無視
  await db.doc('projects/p1/studioAiPages/a-shop').update({ status: 'running' });
  await assert.rejects(submit('devA'), reason('page-running'));
  await db.doc('projects/p1/studioAiPages/a-shop').update({ status: 'ready' });
  assert.equal((await submit('devA')).revision, 1);
});

test('pages-not-ready: details にページと理由（none / partial / failed / stale）。本文を入れない。何も書かない', async () => {
  const whyOf = async (patch) => { await reset(); await seed(); await seedStudio(); await patch(); try { await submit('devA'); } catch (e) { assert.equal(e.details.reason, 'pages-not-ready'); return e.details.pages; } assert.fail('通ってはならない'); };
  assert.deepEqual(await whyOf(() => db.doc('projects/p1/studioAiPages/a-shop').delete()), [{ pageKey: 'a-shop', why: 'none' }]);
  assert.deepEqual(await whyOf(() => db.doc('projects/p1/studioAiPages/a-shop').update({ status: 'partial' })), [{ pageKey: 'a-shop', why: 'partial' }]);
  assert.deepEqual(await whyOf(() => db.doc('projects/p1/studioAiPages/a-shop').update({ 'variants.creative.last': 'failed' })), [{ pageKey: 'a-shop', why: 'failed' }]);
  assert.deepEqual(await whyOf(() => db.doc('projects/p1/studioAiPages/a-shop').update({ 'variants.premium.cur': null })), [{ pageKey: 'a-shop', why: 'failed' }]);
  assert.deepEqual(await whyOf(() => db.doc('projects/p1/studioAiPages/a-home').update({ 'variants.minimal.checkStatus': 'failed' })), [{ pageKey: 'a-home', why: 'failed' }], 'Claude チェックが失敗');
  assert.deepEqual(await whyOf(() => db.doc('projects/p1/studioAiPages/a-contact').update({ 'basis.nodeHash': 'f'.repeat(64) })), [{ pageKey: 'a-contact', why: 'stale' }]);
  assert.deepEqual(await whyOf(() => db.doc('projects/p1/studioAiPages/a-contact').update({ 'basis.styleVersion': 3 })), [{ pageKey: 'a-contact', why: 'stale' }]);
  assert.deepEqual(await whyOf(() => db.doc('projects/p1/studioAiPages/a-contact').update({ 'basis.reqRevision': 1 })), [{ pageKey: 'a-contact', why: 'stale' }]);
  assert.deepEqual(await whyOf(() => db.doc('projects/p1/studioAiPages/a-contact').update({ 'basis.answersSeq': 0 })), [{ pageKey: 'a-contact', why: 'stale' }]);
  await noWrites();
});

test('SO-TEST-01(c): 保存後に改ざんされた HTML（script・on*・sha 不一致・世代不一致）は版を作らない（unsafe）。写した分の孤児は warn で数える', async () => {
  const bad = async (patch, label) => {
    await reset(); await seed(); await seedStudio(); log.logs.length = 0; await patch();
    await assert.rejects(submit('devA'), (e) => { assert.equal(e.details.reason, 'pages-not-ready', label); assert.equal(e.details.pages[0].why, 'unsafe', label); return true; }, label);
    await noWrites();
  };
  await bad(() => db.doc('projects/p1/studioAiPages/a-shop/studioAiVariants/minimal-a').update({ html: studioHtml('x', '<script>alert(1)</script>') }), 'script（sha も不一致）');
  const evil = studioHtml('x', '<img src="data:," onerror="alert(1)">');
  await bad(() => db.doc('projects/p1/studioAiPages/a-contact/studioAiVariants/premium-a').update({ html: evil, bytes: Buffer.byteLength(evil), htmlSha256: sha256hex(evil) }), 'on* 属性（sha は合わせた）');
  await bad(() => db.doc('projects/p1/studioAiPages/a-shop/studioAiVariants/creative-a').update({ htmlSha256: 'a'.repeat(64) }), 'sha 不一致');
  await bad(() => db.doc('projects/p1/studioAiPages/a-shop/studioAiVariants/creative-a').update({ gen: 7 }), '世代不一致');
  assert.ok(log.logs.some(([l, m]) => l === 'error' && m === 'design.invariant'));
  // a-contact の悪性 HTML は a-home・a-shop の 6 文書を写した後で見つかる＝孤児（目録なし）を warn で数える
  await reset(); await seed(); await seedStudio({ html: { 'a-contact:premium': studioHtml('x', '<form action="/x"></form><script>1</script>') } }); log.logs.length = 0;
  await assert.rejects(submit('devA'), reason('pages-not-ready'));
  assert.ok((await htmlIds()).length >= 1);
  assert.ok(log.logs.some(([l, m, f]) => l === 'warn' && m === 'design.submitAi.orphan' && f.created >= 1));
  await noWrites();
});

test('指摘の確認（P-2・SO-SEC-23）: 指摘ありで ackCheckNotes=false → checks-unacknowledged。true なら ack を admin だけの path に書く（承認記録・目録には入れない）', async () => {
  await seedStudio({ checkCodes: { 'a-shop': ['unknown-facts'], 'a-contact': ['partial'] } });
  await assert.rejects(submit('devA'), reason('checks-unacknowledged', { count: 2 }));
  await noWrites();
  const out = await submit('devA', { ackCheckNotes: true });
  const ack = await get('projects/p1/studioAiPages/a-shop/studioAiParts/ack-r1');
  assert.equal(ack.byUid, 'devA'); assert.equal(ack.revision, 1); assert.deepEqual(ack.codes, ['unknown-facts']);
  assert.deepEqual((await get('projects/p1/studioAiPages/a-contact/studioAiParts/ack-r1')).codes, ['partial']);
  assert.equal(await get('projects/p1/studioAiPages/a-home/studioAiParts/ack-r1'), undefined);
  const dump = JSON.stringify([await get('projects/p1/designVersions/r1'), await get('projects/p1/approvals/design-r1-submit')]);
  assert.ok(!dump.includes('unknown-facts') && !dump.includes('ack-r1') && !dump.includes('partial'), 'お客様が読める文書に指摘を入れない');
  assert.equal(out.revision, 1);
});

test('conflict: expectRevision・baseAnswersSeq・expectWorkHash の不一致（画面が見ていた状態と違う）', async () => {
  await assert.rejects(submit('devA', { expectRevision: 3 }), rejects('aborted', { reason: 'conflict' }));
  await assert.rejects(submit('devA', { baseAnswersSeq: 2 }), rejects('aborted', { reason: 'conflict' }));
  await assert.rejects(submit('devA', { expectWorkHash: 'e'.repeat(64) }), rejects('aborted', { reason: 'conflict' }));
  await db.doc('projects/p1/studioAiPages/a-shop').update({ 'variants.minimal.curGen': 2 }); // 依頼を押す前に生成で世代が進んだ
  await assert.rejects(submit('devA'), rejects('aborted', { reason: 'conflict' }));
  await noWrites();
});

test('冪等: 同じ依頼の 2 回目は何も書かず同じ結果＋warn duplicate。別人・別の作業状態は state。取り下げ後の再依頼は r2 の新しい鍵', async () => {
  const first = await submit('devA');
  const before = JSON.stringify([await ids('projects/p1/approvals'), await htmlIds(), await get('projects/p1')]);
  log.logs.length = 0;
  assert.deepEqual(await submit('devA'), first);
  assert.ok(log.logs.some(([l, m]) => l === 'warn' && m === 'design.submitAi.duplicate'));
  assert.equal(JSON.stringify([await ids('projects/p1/approvals'), await htmlIds(), await get('projects/p1')]), before);
  await assert.rejects(submit('adm'), reason('state'));
  await assert.rejects(submit('devA', { expectWorkHash: 'd'.repeat(64) }), reason('state'));
  await handleTransitionDesign({ auth: auth('devA'), data: { projectId: 'p1', action: 'withdraw', revision: 1, note: '取り下げ' } }, deps());
  const second = await submit('devA', { expectRevision: 1 });
  assert.equal(second.revision, 2);
  assert.equal((await htmlIds(2)).length, 9); // 版ごとに写す（r1 とは共有しない）
});

test('TX の再試行: 事前読みの後に同じ文書が変わると Firestore が TX をやり直す。やり直しても版は 1 つ・書き込みは 1 回分', async () => {
  let runs = 0;
  const racy = { doc: (p) => db.doc(p), getAll: (...a) => db.getAll(...a), runTransaction: async (fn) => {
    let first = true;
    return db.runTransaction(async (tx) => { runs += 1; const r = await fn(tx); if (first) { first = false; await db.doc('projects/p1').update({ siteName: '競合' }); } return r; });
  } };
  const out = await submit('devA', {}, { deps: { db: racy } });
  assert.equal(out.revision, 1); assert.ok(runs >= 2, `TX が再実行された（${runs}）`);
  assert.deepEqual(await ids('projects/p1/designVersions'), ['r1']);
  // TX の直前に生成が始まった（lock）→ page-running。版は作らない
  await reset(); await seed(); await seedStudio();
  const racing2 = { doc: (p) => db.doc(p), getAll: (...a) => db.getAll(...a), runTransaction: async (fn) => { await db.doc('projects/p1/studioAi/lock').set({ activeRunId: 'run9', activePageKey: 'a-shop', lockUntil: clock + 10_000 }); return db.runTransaction(fn); } };
  await assert.rejects(submit('devA', {}, { deps: { db: racing2 } }), reason('page-running'));
  assert.deepEqual(await ids('projects/p1/designVersions'), []);
  // TX の直前に印が変わった → workHash が変わる → conflict
  await db.doc('projects/p1/studioAi/lock').delete();
  const racing3 = { doc: (p) => db.doc(p), getAll: (...a) => db.getAll(...a), runTransaction: async (fn) => { await db.doc('projects/p1/studioAi/targets').set({ overrides: { 'a-shop': false } }); return db.runTransaction(fn); } };
  await assert.rejects(submit('devA', {}, { deps: { db: racing3 } }), rejects('aborted', { reason: 'conflict' }));
});

test('SO-TEST-08: 依頼後に作業中の案を作り直しても版（目録・HTML）は変わらない', async () => {
  await submit('devA');
  const snap = async () => JSON.stringify([await get('projects/p1/designVersions/r1'), await Promise.all((await htmlIds()).map((h) => get(`projects/p1/designVersions/r1/aiHtml/${h}`)))]);
  const before = await snap();
  await db.doc('projects/p1/studioAiPages/a-home/studioAiVariants/minimal-a').update({ html: studioHtml('作り直し'), gen: 2 });
  await db.doc('projects/p1/studioAiPages/a-home').update({ 'variants.minimal.curGen': 2, status: 'running' });
  assert.equal(await snap(), before);
});

test('SO-TEST-12: ログに HTML・本文・連絡先・ack の中身を出さない（カナリア 0）', async () => {
  await seedStudio({ html: { 'a-home:minimal': studioHtml(CANARY, `<p>${CANARY} 03-1234-5678</p>`) }, checkCodes: { 'a-shop': ['unknown-facts'] } });
  await assert.rejects(submit('devA'), reason('checks-unacknowledged'));
  await submit('devA', { ackCheckNotes: true });
  await submit('devA'); // duplicate
  const dump = JSON.stringify(log.logs);
  assert.ok(!dump.includes(CANARY) && !dump.includes('03-1234-5678') && !dump.includes('<h1>'));
  assert.ok(log.logs.every(([, , f]) => !f || !('html' in f)));
});

test('入力: 未知キー・欠け・型・hash の形は invalid-argument（クライアントから本文・色・ページを受け取らない）', async () => {
  const bad = (data) => assert.rejects(handleSubmitStudioDesign({ auth: auth('devA'), data }, deps()), rejects('invalid-argument'));
  const ok = { projectId: 'p1', expectRevision: 0, baseAnswersSeq: 1, expectWorkHash: 'a'.repeat(64), ackCheckNotes: false };
  await bad({ ...ok, html: '<p>x</p>' }); await bad({ ...ok, pages: [] }); await bad({ ...ok, actorUid: 'adm' });
  const { ackCheckNotes: _a, ...noAck } = ok; await bad(noAck);
  await bad({ ...ok, expectWorkHash: 'xyz' }); await bad({ ...ok, ackCheckNotes: 'true' }); await bad({ ...ok, expectRevision: -1 }); await bad(null);
});

test('配線: callable の定義に enforceAppCheck・timeout 300 秒・512MiB。export は functions/src/index.ts', () => {
  const src = readFileSync(new URL('../../functions/src/design/index.ts', import.meta.url), 'utf8');
  assert.match(src, /submitStudioDesign = guardedOnCall\('submitStudioDesign', \{ \.\.\.callableOpts, timeoutSeconds: 300, memory: '512MiB' \}/);
  assert.match(src, /const callableOpts = \{ enforceAppCheck: opts\.enforceAppCheck/);
  assert.match(src, /flags: readStudioAiFlags\(\)/);
  assert.match(readFileSync(new URL('../../functions/src/index.ts', import.meta.url), 'utf8'), /export const \{[^}]*submitStudioDesign[^}]*\} = design;/);
  const fns = freq('./lib/design/index.js').makeDesignFunctions({ enforceAppCheck: true, cors: false });
  assert.ok(fns.submitStudioDesign && fns.submitDesign);
});

/* ---------- U4: 画像（IMPL_PLAN_STUDIO_IMAGES_PINS U4・DATA §3.4。AC-I-07・AC-I-08） ---------- */
const sharp = freq('sharp');
const mkPng = (w, h, r = 200) => sharp({ create: { width: w, height: h, channels: 3, background: { r, g: 30, b: 30 } } }).jpeg().toBuffer();
const putImage = async (pageKey, buf, o = {}) => {
  const sha = o.sha ?? sha256hex2(buf);
  const m = await sharp(buf).metadata();
  await db.doc(`projects/p1/studioAiPages/${pageKey}/studioAiImages/${sha}`).set({ schemaVersion: 1, data: buf, mime: 'image/jpeg', w: m.width, h: m.height, bytes: buf.length, role: 'photo', source: 'site', createdAt: T, ...(o.doc ?? {}) });
  return sha;
};
const { createHash } = await import('node:crypto');
function sha256hex2(b) { return createHash('sha256').update(b).digest('hex'); }
const imgHtml = (tag, ...shas) => studioHtml(tag, shas.map((s) => `<img data-pimg="${s}" alt="">`).join(''));

test('U4 画像あり: 参照された画像が版の aiImg/{sha} へ写り（重複 1 回）、目録 imgHashes に入る。contentHash の式は変わらない。作業中の画像を全削除しても版に残る（AC-I-07）', async () => {
  const b1 = await mkPng(40, 30, 10); const b2 = await mkPng(50, 20, 90);
  const s1 = await putImage('a-home', b1); const s2 = await putImage('a-home', b2); const s3 = await putImage('a-shop', b1);
  assert.equal(s1, s3); // 同じ中身＝同じ sha（別ページの置き場にも同じ文書）
  await seedStudio({ html: {
    'a-home:minimal': imgHtml('h-min', s1, s2), 'a-home:creative': imgHtml('h-cre', s1), 'a-shop:minimal': imgHtml('s-min', s1),
  } });
  const out = await submit('devA');
  const v = await get('projects/p1/designVersions/r1');
  assert.deepEqual(v.imgHashes, [s1, s2].sort());
  assert.deepEqual(await ids('projects/p1/designVersions/r1/aiImg'), [s1, s2].sort());
  assert.equal(v.contentHash, out.contentHash);
  assert.equal(v.contentHash, await shared.studioDesignContentHashOf({ offered: v.offered, variants: v.variants, pages: v.pages, customerVisible: v.customerVisible }));
  const d = await get(`projects/p1/designVersions/r1/aiImg/${s2}`);
  assert.deepEqual(Object.keys(d).sort(), ['bytes', 'createdAt', 'data', 'h', 'mime', 'role', 'schemaVersion', 'source', 'w']);
  assert.equal(sha256hex2(Buffer.from(d.data)), s2); assert.equal(d.w, 50); assert.equal(d.h, 20);
  for (const pk of ['a-home', 'a-shop']) for (const x of await ids(`projects/p1/studioAiPages/${pk}/studioAiImages`)) await db.doc(`projects/p1/studioAiPages/${pk}/studioAiImages/${x}`).delete();
  assert.deepEqual(await ids('projects/p1/designVersions/r1/aiImg'), [s1, s2].sort()); // 版だけで描ける
});

test('U4 画像なし（関門 off 相当・参照 0 件）: aiImg を作らず imgHashes は []。今までの版と同じ contentHash', async () => {
  const out = await submit('devA');
  const v = await get('projects/p1/designVersions/r1');
  assert.deepEqual(v.imgHashes, []);
  assert.deepEqual(await ids('projects/p1/designVersions/r1/aiImg'), []);
  assert.equal(v.contentHash, out.contentHash);
});

test('SO2-TEST-11 U4 AC-I-08: 参照画像が 1 枚欠けると images-missing。版・承認記録・要約は書かない。写した分は孤児として数える', async () => {
  const s1 = await putImage('a-home', await mkPng(40, 30, 10));
  const ghost = 'e'.repeat(64);
  await seedStudio({ html: { 'a-home:minimal': imgHtml('h', s1, ghost) } });
  await assert.rejects(submit('devA'), reason('images-missing', { count: 1 }));
  await noWrites();
  assert.ok(log.logs.some(([l, m, f]) => l === 'warn' && m === 'design.submitAi.orphan' && f.created >= 1));
});

test('U4 保存物を信用しない: sha 不一致・型の偽り・画素・bytes の食い違いの画像は images-missing', async () => {
  const buf = await mkPng(40, 30, 10); const other = await mkPng(41, 31, 20);
  const cases = [
    ['sha 不一致（別の中身を ID に）', async () => putImage('a-home', buf, { sha: sha256hex2(other) })],
    ['mime の偽り', async () => putImage('a-home', buf, { doc: { mime: 'image/png' } })],
    ['w×h の食い違い', async () => putImage('a-home', buf, { doc: { w: 400, h: 300 } })],
    ['bytes の食い違い', async () => putImage('a-home', buf, { doc: { bytes: buf.length + 1 } })],
  ];
  for (const [label, put] of cases) {
    await reset(); await seed(); await seedStudio(); log.logs.length = 0;
    const sha = await put();
    await seedStudio({ html: { 'a-home:minimal': imgHtml('h', sha) } });
    await assert.rejects(submit('devA'), reason('images-missing'), label);
    await noWrites();
  }
});

test('U4 ログに画像のバイト・sha を出さない（カナリア 0）', async () => {
  const s1 = await putImage('a-home', await mkPng(40, 30, 10));
  await seedStudio({ html: { 'a-home:minimal': imgHtml('h', s1) } });
  await submit('devA');
  assert.ok(!JSON.stringify(log.logs).includes(s1));
});

/* ---------- HIO U3: 版の番号の式（P-7。design.refine.revision を越える。追記だけ） ---------- */
test('HIO P-7: refine 取り下げの後（design.revision 1・refine {none, 2}）の 3 案の依頼は r3。2 回目の送信は duplicate として前の結果を返し何も書かない', async () => {
  await db.doc('projects/p1').update({ design: { status: 'draft', revision: 1, approvedRevision: 1, selected: 'creative', refine: { status: 'none', revision: 2 } } });
  const first = await submit('devA', { expectRevision: 1 });
  assert.equal(first.revision, 3);
  assert.deepEqual(await ids('projects/p1/designVersions'), ['r3']);
  assert.ok((await ids('projects/p1/approvals')).includes('design-r3-submit'));
  const before = JSON.stringify([await ids('projects/p1/approvals'), await htmlIds(3), await get('projects/p1')]);
  log.logs.length = 0;
  assert.deepEqual(await submit('devA', { expectRevision: 1 }), first);
  assert.ok(log.logs.some(([l, m]) => l === 'warn' && m === 'design.submitAi.duplicate'));
  assert.equal(JSON.stringify([await ids('projects/p1/approvals'), await htmlIds(3), await get('projects/p1')]), before);
  await assert.rejects(submit('adm', { expectRevision: 1 }), reason('state')); // 別人の 2 回目は成功に見せない
});

test('HIO P-19: 版の上限は再承認と共有。refine.revision 49 → 50 は通り、50 → 51 は revision-limit（何も書かない）', async () => {
  await db.doc('projects/p1').update({ design: { status: 'draft', revision: 1, refine: { status: 'none', revision: 50 } } });
  await assert.rejects(submit('devA', { expectRevision: 1 }), reason('revision-limit'));
  await noWrites().catch(() => {}); assert.deepEqual(await ids('projects/p1/designVersions'), []);
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 49 } });
  assert.equal((await submit('devA', { expectRevision: 1 })).revision, 50);
});
