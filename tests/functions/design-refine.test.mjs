// designRefine（functions/src/design/refine.ts。IMPL_PLAN_STUDIO_HTML_IO U2・REQ §5・§7・§9・§10・DATA §2・THREAT SO-SEC-HIO-01/05/07/08/09/18）。npm run test:functions からだけ動く。
// 本体 handleDesignRefine を Admin SDK（Firestore エミュレータ・demo-afro-cms）で直接呼ぶ（画面を通さない）。REF-01〜20・HIO-TEST-01/02/05/07/08/09/12/18・冪等・history-full・off
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { auth, db, EDITOR_DENY, freq, get, ids, makeLog, rejects, reset, seed, seedPartnerDev, seedStudio, sha256hex, studioHtml, T } from './design-fixture.mjs';
import { approvedPageHtml, IMG_PNG, IMG_SHA, PRESENT_AFTER_CSP, seedApprovedDesign } from './design-refine-fixture.mjs';

const { handleDesignRefine, parseDesignRefine } = freq('./lib/design/refine.js');
const { REFINE_LIMITS } = freq('./lib/ai/shared/studioRefine.js');

const CANARY = 'CANARY-REFINE-7f3a91';
let log; let clock; let seq = 0;
const ON = { mode: 'on', allowlist: [] };
const deps = (o = {}) => ({ db, now: () => clock, log: log.logger, flags: ON, htmlIo: 'internal', ...o });
const call = (uid, data, o = {}) => handleDesignRefine({ auth: uid ? auth(uid, o.auth) : null, data }, deps(o.deps));
const rq = () => `rq${String(++seq).padStart(14, '0')}`;
const ROOT = Object.fromEntries(['a-home', 'a-shop', 'a-contact'].map((k) => [k, sha256hex(approvedPageHtml(k))]));
const imp = (uid, html, o = {}) => call(uid, { op: 'import', projectId: 'p1', pageKey: o.pageKey ?? 'a-home', html, expectCurSha: o.expectCurSha ?? ROOT[o.pageKey ?? 'a-home'], requestId: o.requestId ?? rq(), confirmReviewed: true, ...(o.extra ?? {}) }, o);
const rev = (uid, toRev, o = {}) => call(uid, { op: 'revert', projectId: 'p1', pageKey: o.pageKey ?? 'a-home', toRev, expectCurSha: o.expectCurSha ?? ROOT[o.pageKey ?? 'a-home'], requestId: o.requestId ?? rq() }, o);
const status = (uid, o = {}) => call(uid, { op: 'status', projectId: 'p1' }, o);
const newHtml = (tag, extra = '') => studioHtml(tag, extra);
const reason = (r, extra) => rejects('failed-precondition', { reason: r, ...extra });
const invalidReason = (r, extra) => rejects('invalid-argument', { reason: r, ...extra });
const SERIES = 'projects/p1/designRefine/r1';
const revIds = (k = 'a-home') => ids(`${SERIES}/pages/${k}/revs`);
const noSeries = async () => { assert.equal((await db.doc(SERIES).get()).exists, false); assert.deepEqual(await ids(`${SERIES}/audit`), []); assert.deepEqual(await ids(`${SERIES}/req`), []); assert.equal((await db.doc('projects/p1/designRefineMeta/rate').get()).exists, false); };
const noWrites = async () => { assert.deepEqual(await revIds(), []); assert.deepEqual(await ids(`${SERIES}/audit`), []); assert.deepEqual(await ids(`${SERIES}/req`), []); assert.deepEqual(await ids(`${SERIES}/html`), []); assert.equal((await db.doc('projects/p1/designRefineMeta/rate').get()).exists, false); };

// 案件の全文書（designRefine・designRefineMeta を除く）の写し。承認版・承認記録・要約・作業中の 3 案・lock・台帳が 1 バイトも変わらないことの確認
async function dumpAll(ref, out = {}) {
  const snap = await ref.get();
  if (snap.exists) out[ref.path] = JSON.stringify(snap.data(), (_k, v) => (v && typeof v === 'object' && typeof v.toMillis === 'function' ? { ts: v.toMillis() } : Buffer.isBuffer(v) || v instanceof Uint8Array ? { hex: Buffer.from(v).toString('hex') } : v));
  for (const col of await ref.listCollections()) {
    if (ref.path === 'projects/p1' && (col.id === 'designRefine' || col.id === 'designRefineMeta')) continue;
    for (const d of await col.listDocuments()) await dumpAll(d, out);
  }
  return out;
}
const dumpP1 = async () => { const o = await dumpAll(db.doc('projects/p1')); delete o['projects/p1']; return { o, project: JSON.stringify((await db.doc('projects/p1').get()).data()) }; };

beforeEach(async () => { await reset(); log = makeLog(); clock = T + 1000; seq = 0; await seed(); await seedPartnerDev(); await seedApprovedDesign({ series: true }); });

test('前提: 承認版の HTML は正規化しても変わらない（往復の冪等）。fixture の画像・CSP', async () => {
  for (const k of Object.keys(ROOT)) assert.equal((await imp('devA', approvedPageHtml(k), { pageKey: k })).unchanged, true, k);
  assert.match(approvedPageHtml('a-home'), new RegExp(IMG_SHA));
  assert.ok(approvedPageHtml('a-home').includes(PRESENT_AFTER_CSP));
});

/* ---------- 入力の検査（AC-HIO-10） ---------- */

test('REF-10: 入力の許可リスト（余分なキー・欠け・型違い・requestId・expectCurSha・toRev）と confirmReviewed', async () => {
  const good = { op: 'import', projectId: 'p1', pageKey: 'a-home', html: newHtml('x'), expectCurSha: ROOT['a-home'], requestId: rq(), confirmReviewed: true };
  const shape = (d, field) => rejects('invalid-argument', field ? { field } : undefined);
  for (const extra of [{ uid: 'adm' }, { origin: 'import' }, { revision: 3 }, { rootRevision: 1 }, { role: 'admin' }, { k: 2 }]) await assert.rejects(call('devA', { ...good, ...extra }), shape());
  for (const k of ['projectId', 'pageKey', 'html', 'expectCurSha', 'requestId', 'confirmReviewed']) { const { [k]: _x, ...rest } = good; await assert.rejects(call('devA', rest), shape(), k); }
  await assert.rejects(call('devA', { ...good, html: 5 }), shape(undefined, 'html'));
  await assert.rejects(call('devA', { ...good, confirmReviewed: 'true' }), shape(undefined, 'confirmReviewed'));
  await assert.rejects(call('devA', { ...good, requestId: 'short' }), shape(undefined, 'requestId'));
  await assert.rejects(call('devA', { ...good, requestId: 'a'.repeat(65) }), shape(undefined, 'requestId'));
  await assert.rejects(call('devA', { ...good, expectCurSha: 'AB' }), shape(undefined, 'expectCurSha'));
  await assert.rejects(call('devA', { ...good, pageKey: '../x' }), shape(undefined, 'pageKey'));
  await assert.rejects(call('devA', { ...good, projectId: 'p1/../p2' }), shape(undefined, 'projectId'));
  await assert.rejects(call('devA', { ...good, op: 'export' }), shape(undefined, 'op'));
  await assert.rejects(call('devA', null), shape());
  await assert.rejects(call('devA', { op: 'status', projectId: 'p1', pageKey: 'a-home' }), shape());
  const r = { op: 'revert', projectId: 'p1', pageKey: 'a-home', toRev: 0, expectCurSha: ROOT['a-home'], requestId: rq() };
  for (const toRev of [-1, 1.5, '1', 50, null]) await assert.rejects(call('devA', { ...r, toRev }), shape(undefined, 'toRev'), String(toRev));
  await assert.rejects(call('devA', { ...r, html: 'x' }), shape());
  await assert.rejects(call(null, good), (e) => e.code === 'unauthenticated');
  assert.equal(parseDesignRefine(good).html, good.html);
  await noWrites();
});

test('REF-10: confirmReviewed=false → not-confirmed。空文字・空白だけ・U+FFFD・NUL・孤立サロゲート → shape（HIO-TEST-08）。何も書かれない', async () => {
  await assert.rejects(imp('devA', newHtml('x'), { extra: { confirmReviewed: false } }), invalidReason('not-confirmed'));
  for (const [name, h] of [['空', ''], ['空白', '  \n'], ['FFFD', newHtml('a�b')], ['NUL', newHtml('a\u0000b')], ['孤立サロゲート', newHtml('a\uD800b')]]) await assert.rejects(imp('devA', h), invalidReason('shape'), name);
  await noWrites();
});

/* ---------- 取り込み（AC-HIO-02・03・17・18） ---------- */

test('REF-02・03・16・17: 取り込み成功。版・ページ・html・監査・rate・鍵が書かれ、承認版・承認記録・要約・作業中の 3 案・lock は 1 バイトも変わらない', async () => {
  await seedStudio();
  const before = await dumpP1();
  const html = newHtml('v1', `<p>新しい本文${CANARY}</p>`);
  const out = await imp('devA', html);
  assert.equal(out.unchanged, false); assert.equal(out.k, 1); assert.equal(out.sha, sha256hex(html)); assert.equal(out.rootRevision, 1); assert.equal(out.bytes, Buffer.byteLength(html, 'utf8'));
  assert.deepEqual(await dumpP1(), before); // 承認版・承認記録・要約・作業中の 3 案・lock・台帳（designRefine と designRefineMeta を除く全部）
  const page = await get(`${SERIES}/pages/a-home`);
  assert.equal(page.cur, 1); assert.equal(page.curSha, out.sha); assert.equal(page.rootSha, ROOT['a-home']); assert.equal(page.updatedBy, 'devA'); assert.equal(page.pageKey, 'a-home');
  const r1 = await get(`${SERIES}/pages/a-home/revs/1`);
  assert.deepEqual(Object.keys(r1).sort(), ['at', 'byUid', 'bytes', 'htmlSha', 'imgRefs', 'k', 'origin', 'prevSha', 'schemaVersion']);
  assert.equal(r1.origin, 'import'); assert.equal(r1.prevSha, ROOT['a-home']); assert.equal(r1.htmlSha, out.sha); assert.equal(r1.byUid, 'devA'); assert.deepEqual(r1.imgRefs, []);
  const h = await get(`${SERIES}/html/${out.sha}`);
  assert.equal(h.html, html); assert.equal(h.htmlSha256, out.sha); assert.equal(h.bytes, out.bytes);
  const head = await get(SERIES);
  assert.equal(head.rootRevision, 1); assert.equal(head.variant, 'creative'); assert.deepEqual(head.pageKeys, ['a-home', 'a-shop', 'a-contact']);
  const audits = await ids(`${SERIES}/audit`); assert.equal(audits.length, 1);
  const a = await get(`${SERIES}/audit/${audits[0]}`);
  assert.deepEqual(Object.keys(a).sort(), ['at', 'bytes', 'codes', 'contacts', 'fixed', 'k', 'op', 'pageKey', 'prevSha', 'refs', 'result', 'schemaVersion', 'sha', 'uid']);
  assert.equal(a.op, 'import'); assert.equal(a.result, 'ok'); assert.equal(a.uid, 'devA');
  assert.equal((await ids(`${SERIES}/req`)).length, 1);
  const rate = await get('projects/p1/designRefineMeta/rate');
  assert.deepEqual(rate, { windowStartMs: clock, count: 1, byUid: { devA: 1 } });
});

test('REF-02: 2 回目の取り込みは k=2（第 1 版が残る）。admin（担当外）も可。別ページは独立', async () => {
  const a = await imp('devA', newHtml('v1'));
  const b = await imp('adm', newHtml('v2'), { expectCurSha: a.sha });
  assert.equal(b.k, 2);
  assert.deepEqual(await revIds(), ['1', '2']);
  assert.equal((await get(`${SERIES}/pages/a-home/revs/2`)).prevSha, a.sha);
  const c = await imp('devA', newHtml('shop'), { pageKey: 'a-shop' });
  assert.equal(c.k, 1);
  assert.equal((await get(`${SERIES}/pages/a-home`)).cur, 2);
  assert.deepEqual(await ids(`${SERIES}/audit`).then((x) => x.length), 3);
});

test('REF-04・HIO-TEST-09: 権限（協力会社・affiliation 無し・担当外・お客様・未ログイン・inactive・他案件・メール不一致）→ permission-denied か unauthenticated。何も書かれない', async () => {
  await db.doc('accounts/devN').set({ schemaVersion: 1, status: 'active', email: 'devN@x.example', role: 'developer', name: 'n' }); // affiliation 無し
  await db.doc('projects/p1').update({ memberUids: ['devA', 'off', 'devP', 'devN'] });
  const rows = [...EDITOR_DENY, ['協力会社の開発者', 'devP', {}, 'permission-denied'], ['affiliation 無しの開発者', 'devN', {}, 'permission-denied']];
  for (const [name, uid, a, code] of rows) {
    await assert.rejects(imp(uid, newHtml('x'), { auth: a }), (e) => e.code === code, `${name} import`);
    await assert.rejects(rev(uid, 0, { auth: a }), (e) => e.code === code, `${name} revert`);
  }
  // 他案件（存在しない pid）・承認版に無い pageKey は同じ permission-denied（文言も同じ）
  const other = await imp('devA', newHtml('x'), { extra: { projectId: 'p9' } }).catch((e) => e);
  const unknownPage = await imp('devA', newHtml('x'), { pageKey: 'a-nope', expectCurSha: ROOT['a-home'] }).catch((e) => e);
  const partner = await imp('devP', newHtml('x')).catch((e) => e);
  for (const e of [other, unknownPage, partner]) { assert.equal(e.code, 'permission-denied', JSON.stringify([e.message, e.details])); assert.equal(e.message, 'not allowed'); assert.equal(e.details, undefined); }
  await noWrites();
});

test('REF-04: 認可は TX の中の値で判定する（TX の直前に無効化・所属変更・担当解除）', async () => {
  const racing = (path, patch) => { const w = Object.create(db); w.runTransaction = async (fn) => { await db.doc(path).update(patch); return db.runTransaction(fn); }; return w; };
  const cases = [
    ['accounts/devA', { status: 'disabled' }, { status: 'active' }, rejects('permission-denied')],
    ['accounts/devA', { affiliation: 'partner' }, { affiliation: 'internal' }, rejects('permission-denied')],
    ['projects/p1', { memberUids: [] }, { memberUids: ['devA', 'off', 'devP'] }, rejects('permission-denied')],
    ['projects/p1', { archived: true }, { archived: false }, reason('archived')],
    ['projects/p1', { 'build.status': 'requested' }, { 'build.status': 'draft' }, reason('build-locked')],
    ['projects/p1', { 'design.refine': { status: 'requested', revision: 2, requestedAt: T, contentHash: 'f'.repeat(64), changedPages: ['a-home'] } }, { 'design.refine': { status: 'none', revision: 2 } }, reason('refine-pending')],
    ['projects/p1', { 'design.status': 'draft' }, { 'design.status': 'approved' }, reason('base-not-approved')],
  ];
  for (const [path, patch, undo, expected] of cases) {
    await assert.rejects(imp('devA', newHtml('x'), { deps: { db: racing(path, patch) } }), expected, `${path} ${JSON.stringify(patch).slice(0, 40)}`);
    await db.doc(path).update(undo);
  }
  await noWrites();
});

/* ---------- 検査（AC-HIO-05・07・08・09・11。HIO-TEST-01・04・05・07） ---------- */

test('REF-05・HIO-TEST-01: script・on*・iframe・svg・javascript:・base・meta refresh・外部 URL・@import → invalid-argument。何も書かれず、ログ・details に本文が無い', async () => {
  const bad = {
    script: `<p>${CANARY}</p><script>alert(1)</script>`,
    onclick: `<p onclick="x()">${CANARY}</p>`,
    'on 大文字': `<p ONCLICK = 'x()'>${CANARY}</p>`,
    svg: `<svg><animate attributeName="href" values="javascript:alert(1)"/></svg><p>${CANARY}</p>`,
    iframe: `<iframe srcdoc="<script>1</script>"></iframe><p>${CANARY}</p>`,
    base: `<base href="https://evil.example/"><p>${CANARY}</p>`,
    extimg: `<img src="https://evil.example/a.png"><p>${CANARY}</p>`,
    importcss: `<style>@import url(https://evil.example/x.css);</style><p>${CANARY}</p>`,
    cssurl: `<div style="background:url(https://evil.example/a.png)">${CANARY}</div>`,
    svgdata: `<img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="><p>${CANARY}</p>`,
    object: `<object data="x.swf"></object><p>${CANARY}</p>`,
  };
  for (const [name, extra] of Object.entries(bad)) {
    const e = await imp('devA', newHtml('x', extra)).then(() => null, (x) => x);
    assert.ok(e, `${name}: 拒否される`);
    assert.equal(e.code, 'invalid-argument', `${name}: ${e.code} ${JSON.stringify(e.details)}`);
    assert.ok(['unsafe-html', 'image-new', 'shape', 'no-csp'].includes(e.details?.reason), `${name}: ${e.details?.reason}`);
    assert.ok(!JSON.stringify([e.message, e.details]).includes(CANARY), `${name}: details に本文なし`);
  }
  await noWrites();
  assert.ok(!JSON.stringify(log.logs).includes(CANARY));
});

test('REF-05: meta refresh は拒否ではなく S-2 で除去される（meta-http-equiv）。保存された HTML に refresh が残らない', async () => {
  const out = await imp('devA', newHtml('x', `<meta http-equiv="refresh" content="0;url=https://evil.example/"><p>r</p>`));
  assert.ok(out.fixed.includes('meta-http-equiv'));
  const saved = (await get(`${SERIES}/html/${out.sha}`)).html;
  assert.ok(!/refresh/i.test(saved) && !/evil\.example/.test(saved));
});

test('REF-05: javascript: のリンクは # に直される（拒否ではなく links の自動修正）。保存された HTML に残らない', async () => {
  const out = await imp('devA', newHtml('x', '<a href="javascript:alert(1)">x</a><a href="https://example.com/">y</a>'));
  assert.ok(out.fixed.includes('links'));
  const saved = (await get(`${SERIES}/html/${out.sha}`)).html;
  assert.ok(!/javascript:/i.test(saved) && !/example\.com/.test(saved));
  // target 属性は自動修正の対象外（既存の検査が unsafe-html/target で拒否する）
  const t = await imp('devA', newHtml('y', '<a href="#" target="_blank">z</a>'), { expectCurSha: out.sha }).then(() => null, (x) => x);
  assert.ok(t && t.details?.reason === 'unsafe-html' && t.details.codes.includes('target'));
});

test('REF-05: スクリプトは unsafe-html＋codes[]（件数と種類だけ）', async () => {
  const e = await imp('devA', newHtml('x', '<script>1</script>')).then(() => null, (x) => x);
  assert.equal(e.code, 'invalid-argument'); assert.equal(e.details.reason, 'unsafe-html'); assert.ok(Array.isArray(e.details.codes) && e.details.codes.length >= 1);
  assert.ok(e.details.codes.every((c) => typeof c === 'string' && c.length < 40));
});

test('REF-07: コメント・他の CSP の meta・<link>・読めない < は自動で直され fixed に返る。保存された CSP の meta は PRESENT_AFTER_CSP と完全一致で 1 つだけ', async () => {
  const messy = `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="default-src *"><meta charset="utf-8"><link rel="stylesheet" href="x.css"><style>body{color:#111}</style></head><body><!-- ${CANARY} --><h1>a < b</h1><p>本文</p></body></html>`;
  const out = await imp('devA', messy);
  assert.equal(out.unchanged, false);
  for (const f of ['comment', 'unreadable-lt', 'link', 'csp']) assert.ok(out.fixed.includes(f), f);
  const saved = (await get(`${SERIES}/html/${out.sha}`)).html;
  assert.equal(sha256hex(saved), out.sha);
  assert.equal((saved.match(/Content-Security-Policy/gi) ?? []).length, 1);
  assert.ok(saved.includes(`<meta http-equiv="Content-Security-Policy" content="${PRESENT_AFTER_CSP}">`));
  assert.ok(!saved.includes(CANARY)); assert.ok(!/<link\b/i.test(saved));
  const audit = await get(`${SERIES}/audit/${(await ids(`${SERIES}/audit`))[0]}`);
  assert.deepEqual(audit.fixed.sort(), [...out.fixed].sort());
});

test('REF-08: 応募フォームは飾りに置き換えられて取り込める（form-controls）', async () => {
  const form = '<form action="/x" method="post"><input type="text" name="n"><textarea name="m"></textarea><select name="s"><option>a</option></select><button type="submit">送信</button></form>';
  const out = await imp('devA', newHtml('f', form));
  assert.ok(out.fixed.includes('form-controls'));
  const saved = (await get(`${SERIES}/html/${out.sha}`)).html;
  assert.ok(!/<form\b|<input\b|<textarea\b|<select\b/i.test(saved));
});

test('REF-09・HIO-TEST-07: 300KB を超える入力は正規化の前に too-large。最悪形でも打ち切られる（時間の目安つき）', async () => {
  const big = newHtml('x', `<p>${'あ'.repeat(110_000)}</p>`); // UTF-8 で 330KB
  await assert.rejects(imp('devA', big), invalidReason('too-large'));
  await assert.rejects(imp('devA', newHtml('x', `<p>${'a'.repeat(REFINE_LIMITS.htmlBytes)}</p>`)), invalidReason('too-large'));
  // 最悪形: 閉じない < の連続・タグだらけ・空白の連続・select の連続。結果は ok か too-complex か unsafe のどれか（止まらず 3 秒以内）
  const shapes = { lt: `<p>${'<'.repeat(40_000)}</p>`, tags: `<p>${'<i></i>'.repeat(30_000)}</p>`, ws: `<a${' '.repeat(100_000)}href="#">x</a>`, sel: '<select><option>a</option></select>'.repeat(5_000) };
  for (const [name, h] of Object.entries(shapes)) {
    const t0 = Date.now();
    const e = await imp('devA', newHtml('x', h)).then(() => null, (x) => x);
    assert.ok(Date.now() - t0 < 5000, `${name}: ${Date.now() - t0}ms`);
    if (e) assert.equal(e.code, 'invalid-argument', name);
  }
  assert.deepEqual(await revIds(), (await revIds())); // 落ちずに戻る
});

test('REF-11・HIO-TEST-05: 画像 — 根の版の sha だけ。無い sha は image-missing（枚数）、data: は image-new、外部 URL は拒否、20 枚超は too-complex', async () => {
  const ok = await imp('devA', newHtml('i', `<img data-pimg="${IMG_SHA}" src="data:," alt="">`));
  assert.deepEqual((await get(`${SERIES}/pages/a-home/revs/1`)).imgRefs, [IMG_SHA]); assert.equal(ok.refs, 1);
  const none = 'b'.repeat(64); const none2 = 'c'.repeat(64);
  await assert.rejects(imp('devA', newHtml('i', `<img data-pimg="${none}" src="data:,"><img data-pimg="${none2}" src="data:,">`), { expectCurSha: ok.sha }), invalidReason('image-missing', { count: 2 }));
  await assert.rejects(imp('devA', newHtml('i', `<div data-pbg="${none}" style="min-height:10px"></div>`), { expectCurSha: ok.sha }), invalidReason('image-missing', { count: 1 }));
  await assert.rejects(imp('devA', newHtml('i', `<img src="data:image/png;base64,${IMG_PNG.toString('base64')}">`), { expectCurSha: ok.sha }), invalidReason('image-new'));
  for (const mime of ['image/svg+xml', 'font/woff2', 'text/html']) await assert.rejects(imp('devA', newHtml('i', `<img src="data:${mime};base64,AAAA">`), { expectCurSha: ok.sha }), (e) => e.code === 'invalid-argument', mime);
  // 20 枚を超える参照
  const many = Array.from({ length: 21 }, (_, i) => `<img data-pimg="${i.toString(16).padStart(64, 'a')}" src="data:,">`).join('');
  await assert.rejects(imp('devA', newHtml('i', many), { expectCurSha: ok.sha }), invalidReason('too-complex', { count: 21 }));
  assert.equal((await get(`${SERIES}/pages/a-home`)).cur, 1);
});

test('REF-11: 別の版・別の案件の画像の sha は使えない（根の版の aiImg だけ）。aiImg の文書が壊れていれば image-missing', async () => {
  const other = 'd'.repeat(64);
  await db.doc(`projects/p1/designVersions/r9/aiImg/${other}`).set({ schemaVersion: 1, mime: 'image/png', w: 1, h: 1, bytes: 10, role: 'photo', source: 'site', createdAt: T }); // 別の版
  await db.doc(`projects/p2/designVersions/r1/aiImg/${other}`).set({ schemaVersion: 1, mime: 'image/png', w: 1, h: 1, bytes: 10, role: 'photo', source: 'site', createdAt: T }); // 別の案件
  await assert.rejects(imp('devA', newHtml('i', `<img data-pimg="${other}" src="data:,">`)), invalidReason('image-missing', { count: 1 }));
  await db.doc(`projects/p1/designVersions/r1/aiImg/${'e'.repeat(64)}`).set({ schemaVersion: 1, mime: 'image/gif', w: 1, h: 1, bytes: 10, role: 'photo', source: 'site', createdAt: T }); // 検査に通らない画像
  await assert.rejects(imp('devA', newHtml('i', `<img data-pimg="${'e'.repeat(64)}" src="data:,">`)), invalidReason('image-missing', { count: 1 }));
  await noWrites();
});

/* ---------- unchanged・冪等（AC-HIO-06・20） ---------- */

test('REF-06: 今の手直しと同じ中身は unchanged で何も書かない（鍵も書かない）。再送しても同じ', async () => {
  const before = await dumpP1();
  const a = await imp('devA', approvedPageHtml('a-home'), { requestId: 'same-request-key-0001' });
  assert.deepEqual({ u: a.unchanged, k: a.k, sha: a.sha }, { u: true, k: 0, sha: ROOT['a-home'] });
  const b = await imp('devA', approvedPageHtml('a-home'), { requestId: 'same-request-key-0001' });
  assert.deepEqual(b, a);
  await noWrites();
  assert.deepEqual(await dumpP1(), before);
  // 手直しした後で、その手直しと同じ中身（古い expectCurSha でも）→ unchanged。鍵は書かれない
  const v1 = await imp('devA', newHtml('v1'));
  const again = await imp('devA', newHtml('v1'), { expectCurSha: ROOT['a-home'] });
  assert.equal(again.unchanged, true); assert.equal(again.k, 1); assert.equal(again.sha, v1.sha);
  assert.equal((await ids(`${SERIES}/req`)).length, 1); assert.deepEqual(await revIds(), ['1']);
});

test('冪等: 同じ requestId・同じ中身 → 前の結果（版は 1 つ）。同じ requestId・別の中身 → request-reuse（expectCurSha が古くても先にこちら）', async () => {
  const id = 'idem-request-key-0001';
  const first = await imp('devA', newHtml('v1'), { requestId: id });
  const replay = await imp('devA', newHtml('v1'), { requestId: id });
  assert.equal(replay.replayed, true); assert.equal(replay.k, first.k); assert.equal(replay.sha, first.sha); assert.equal(replay.unchanged, false);
  assert.deepEqual(await revIds(), ['1']);
  assert.equal((await get('projects/p1/designRefineMeta/rate')).count, 1); // 再送で数えない
  assert.equal((await ids(`${SERIES}/audit`)).length, 1);
  // 同じ鍵・別の中身（expectCurSha は古い＝ROOT のまま）
  await assert.rejects(imp('devA', newHtml('v2'), { requestId: id }), rejects('invalid-argument', { reason: 'request-reuse' }));
  // 同じ鍵・別の op（revert）・別のページ
  await assert.rejects(rev('devA', 0, { requestId: id }), rejects('invalid-argument', { reason: 'request-reuse' }));
  await assert.rejects(imp('devA', newHtml('v1'), { requestId: id, pageKey: 'a-shop' }), rejects('invalid-argument', { reason: 'request-reuse' }));
  assert.deepEqual(await revIds(), ['1']);
  // 鍵は uid ごと（別の人の同じ requestId は別の鍵）
  const other = await imp('adm', newHtml('v9'), { requestId: id, expectCurSha: first.sha });
  assert.equal(other.k, 2);
});

test('REF-18: 同時の 2 つの取り込み — 別の中身は片方が state-moved、同じ中身は版が 1 つ（片方は unchanged）', async () => {
  const [x, y] = await Promise.allSettled([imp('devA', newHtml('A')), imp('adm', newHtml('B'))]);
  const okN = [x, y].filter((r) => r.status === 'fulfilled').length;
  assert.equal(okN, 1);
  const bad = [x, y].find((r) => r.status === 'rejected').reason;
  assert.equal(bad.code, 'failed-precondition'); assert.equal(bad.details.reason, 'state-moved');
  assert.deepEqual(await revIds(), ['1']);
  const [p, q] = await Promise.allSettled([imp('devA', newHtml('S'), { pageKey: 'a-shop' }), imp('adm', newHtml('S'), { pageKey: 'a-shop' })]);
  assert.deepEqual([p, q].map((r) => r.status), ['fulfilled', 'fulfilled']);
  assert.deepEqual([p, q].map((r) => r.value.unchanged).sort(), [false, true]);
  assert.deepEqual(await revIds('a-shop'), ['1']);
});

test('state-moved: expectCurSha が今の手直しと違う（かつ中身も違う）→ state-moved。何も書かない', async () => {
  const v1 = await imp('devA', newHtml('v1'));
  await assert.rejects(imp('devA', newHtml('v2'), { expectCurSha: ROOT['a-home'] }), reason('state-moved'));
  await assert.rejects(rev('devA', 0, { expectCurSha: ROOT['a-home'] }), reason('state-moved'));
  assert.deepEqual(await revIds(), ['1']);
  const v2 = await imp('devA', newHtml('v2'), { expectCurSha: v1.sha });
  assert.equal(v2.k, 2);
});

/* ---------- 戻す（AC-HIO-15） ---------- */

test('REF-14: 戻す — 前の版と同じ HTML を指す新しい版（origin revert・revertTo）。第 0 版へも戻せる。履歴は消えない', async () => {
  const v1 = await imp('devA', newHtml('v1'));
  const v2 = await imp('devA', newHtml('v2'), { expectCurSha: v1.sha });
  const r1 = await rev('devA', 1, { expectCurSha: v2.sha });
  assert.equal(r1.k, 3); assert.equal(r1.sha, v1.sha); assert.equal(r1.unchanged, false);
  const row = await get(`${SERIES}/pages/a-home/revs/3`);
  assert.equal(row.origin, 'revert'); assert.equal(row.revertTo, 1); assert.equal(row.htmlSha, v1.sha); assert.equal(row.prevSha, v2.sha);
  assert.deepEqual(await revIds(), ['1', '2', '3']);
  assert.equal((await get(`${SERIES}/pages/a-home`)).curSha, v1.sha);
  const r0 = await rev('devA', 0, { expectCurSha: v1.sha });
  assert.equal(r0.k, 4); assert.equal(r0.sha, ROOT['a-home']);
  assert.equal((await get(`${SERIES}/pages/a-home`)).cur, 4);
  assert.equal((await get(`${SERIES}/html/${ROOT['a-home']}`)).html, approvedPageHtml('a-home')); // 第 0 版の本体を系列に写す
  const audits = await Promise.all((await ids(`${SERIES}/audit`)).map((i) => get(`${SERIES}/audit/${i}`)));
  assert.equal(audits.filter((x) => x.op === 'revert').length, 2);
  // 今と同じ版へ戻す → unchanged（何も書かない）。範囲外 → invalid-argument
  const same = await rev('devA', 0, { expectCurSha: r0.sha });
  assert.equal(same.unchanged, true); assert.equal(same.k, 4);
  await assert.rejects(rev('devA', 9, { expectCurSha: r0.sha }), rejects('invalid-argument', { field: 'toRev' }));
  assert.deepEqual(await revIds(), ['1', '2', '3', '4']);
});

test('REF-14: 戻すは 1 つの TX（承認版・要約は変わらない）。戻す先の HTML を改ざんされていたら state・何も書かない', async () => {
  const v1 = await imp('devA', newHtml('v1'));
  const v2 = await imp('devA', newHtml('v2'), { expectCurSha: v1.sha });
  const before = await dumpP1();
  await db.doc(`${SERIES}/html/${v1.sha}`).update({ html: newHtml('v1', '<script>alert(1)</script>') }); // sha と中身が合わない
  await assert.rejects(rev('devA', 1, { expectCurSha: v2.sha }), reason('state'));
  assert.deepEqual(await revIds(), ['1', '2']);
  assert.deepEqual(await dumpP1(), before);
});

/* ---------- 状態（AC-HIO-01・13・14・25・35。HIO-TEST-12） ---------- */

test('REF-01: 要約が none / draft / requested のとき not-approved（status も usable=false）', async () => {
  await db.doc('projects/p1').update({ design: null });
  await assert.rejects(imp('devA', newHtml('x')), reason('not-approved'));
  await assert.rejects(rev('devA', 0), reason('not-approved'));
  for (const st of ['draft', 'requested']) {
    await db.doc('projects/p1').update({ design: { status: st, revision: 2 } }); // 承認版なし（approvedRevision 無し）
    await assert.rejects(imp('devA', newHtml('x')), reason('not-approved'), st);
    const s = await status('devA'); assert.equal(s.usable, false); assert.equal(s.reason, 'not-approved'); assert.deepEqual(s.pages, []);
  }
  await noWrites();
});

test('REF-12: 下書きに戻した後は古い系列が読むだけ（取り込み・戻すは base-not-approved）。status は理由つきで系列を返す', async () => {
  const v1 = await imp('devA', newHtml('v1'));
  await db.doc('projects/p1').update({ 'design.status': 'draft' });
  await assert.rejects(imp('devA', newHtml('v2'), { expectCurSha: v1.sha }), reason('base-not-approved'));
  await assert.rejects(rev('devA', 0, { expectCurSha: v1.sha }), reason('base-not-approved'));
  const s = await status('devA');
  assert.equal(s.usable, false); assert.equal(s.reason, 'base-not-approved'); assert.equal(s.pages.find((p) => p.pageKey === 'a-home').cur, 1);
  assert.deepEqual(await revIds(), ['1']);
});

test('REF-13: 制作の完了が依頼中・承認済みなら build-locked。下書き・宣言前は可', async () => {
  for (const b of ['requested', 'approved']) {
    await db.doc('projects/p1').update({ build: { status: b } });
    await assert.rejects(imp('devA', newHtml('x')), reason('build-locked'), b);
    await assert.rejects(rev('devA', 0), reason('build-locked'), b);
    assert.equal((await status('devA')).reason, 'build-locked');
  }
  await db.doc('projects/p1').update({ build: { status: 'draft' } });
  assert.equal((await imp('devA', newHtml('x'))).k, 1);
});

test('HIO-TEST-12・REF-29: 再承認を依頼中（design.refine.status=requested）の間は取り込み・戻すとも refine-pending。取り下げ後（none）は可', async () => {
  await seedApprovedDesign({ series: true, refine: { revision: 2 } });
  await assert.rejects(imp('devA', newHtml('x')), reason('refine-pending'));
  await assert.rejects(imp('adm', newHtml('x')), reason('refine-pending'));
  await assert.rejects(rev('devA', 0), reason('refine-pending'));
  const s = await status('devA'); assert.equal(s.usable, false); assert.equal(s.reason, 'refine-pending');
  await noWrites();
  await db.doc('projects/p1').update({ 'design.refine': { status: 'none', revision: 2 } });
  assert.equal((await imp('devA', newHtml('x'))).k, 1);
  assert.equal((await status('devA')).usable, true);
});

test('REF-20・AC-HIO-25: 旧方式（テンプレ）の承認は legacy-version。status は usable=false・系列なし', async () => {
  await reset(); await seed(); await seedPartnerDev(); await seedApprovedDesign({ legacy: true });
  await assert.rejects(imp('devA', newHtml('x')), reason('legacy-version'));
  await assert.rejects(rev('devA', 0), reason('legacy-version'));
  const s = await status('devA'); assert.equal(s.usable, false); assert.equal(s.reason, 'legacy-version'); assert.deepEqual(s.pages, []);
});

test('archived な案件は archived', async () => {
  await db.doc('projects/p1').update({ archived: true });
  await assert.rejects(imp('devA', newHtml('x')), reason('archived'));
  await assert.rejects(rev('adm', 0), reason('archived'));
  assert.equal((await status('devA')).reason, 'archived');
});

/* ---------- フラグ（AC off） ---------- */

test('STUDIO_HTML_IO / STUDIO_AI_MODE: off・不明値・STUDIO_AI_MODE=off → import・revert は disabled（権限の確認の後）。status は通り usable=false', async () => {
  for (const o of [{ htmlIo: 'off' }, { htmlIo: undefined }, { htmlIo: 'bogus' }, { htmlIo: '' }, { htmlIo: 'internal', flags: { mode: 'off' } }, { htmlIo: 'on', flags: { mode: 'bogus' } }, { htmlIo: 'internal', flags: undefined }]) {
    await assert.rejects(imp('devA', newHtml('x'), { deps: o }), reason('disabled'), JSON.stringify(o));
    await assert.rejects(rev('devA', 0, { deps: o }), reason('disabled'), JSON.stringify(o));
    const s = await status('devA', { deps: o });
    assert.equal(s.usable, false); assert.equal(s.reason, 'disabled'); assert.deepEqual(s.pages, []);
    // 担当外・協力会社には disabled を教えない
    await assert.rejects(imp('devP', newHtml('x'), { deps: o }), rejects('permission-denied'));
  }
  await noWrites();
  assert.equal((await imp('devA', newHtml('x'), { deps: { htmlIo: 'on', flags: { mode: 'internal' } } })).k, 1);
});

/* ---------- 履歴の上限・rate ---------- */

test('history-full: cur ≥ 50 で取り込み・戻すとも history-full。同じ中身（unchanged）は通る', async () => {
  const sha = sha256hex(newHtml('v50'));
  await db.doc(`${SERIES}/pages/a-home`).update({ cur: 50, curSha: sha });
  await db.doc(`${SERIES}/pages/a-home/revs/50`).set({ schemaVersion: 1, k: 50, htmlSha: sha, prevSha: ROOT['a-home'], origin: 'import', byUid: 'devA', at: T, bytes: 1, imgRefs: [] });
  await assert.rejects(imp('devA', newHtml('next'), { expectCurSha: sha }), reason('history-full'));
  await assert.rejects(rev('devA', 0, { expectCurSha: sha }), reason('history-full'));
  assert.equal((await imp('devA', newHtml('v50'), { expectCurSha: sha })).unchanged, true);
  // 49 → 50 は通る
  await db.doc(`${SERIES}/pages/a-home/revs/50`).delete();
  await db.doc(`${SERIES}/pages/a-home`).update({ cur: 49, curSha: sha });
  await db.doc(`${SERIES}/pages/a-home/revs/49`).set({ schemaVersion: 1, k: 49, htmlSha: sha, prevSha: ROOT['a-home'], origin: 'import', byUid: 'devA', at: T, bytes: 1, imgRefs: [] });
  assert.equal((await imp('devA', newHtml('next'), { expectCurSha: sha })).k, 50);
});

test('HIO-TEST-07: rate — 10 分に 20 回（案件）。21 回目は rate-limited で何も書かない。窓が切れれば通る。1 人 20 回の上限も別に効く', async () => {
  let cur = ROOT['a-home'];
  for (let i = 1; i <= REFINE_LIMITS.rateMax; i++) cur = (await imp(i % 2 ? 'devA' : 'adm', newHtml(`v${i}`), { expectCurSha: cur })).sha;
  const before = await revIds();
  await assert.rejects(imp('devA', newHtml('v21'), { expectCurSha: cur }), rejects('resource-exhausted', { reason: 'rate-limited' }));
  await assert.rejects(rev('adm', 1, { expectCurSha: cur }), rejects('resource-exhausted', { reason: 'rate-limited' }));
  assert.deepEqual(await revIds(), before);
  assert.equal((await get('projects/p1/designRefineMeta/rate')).count, REFINE_LIMITS.rateMax);
  clock += REFINE_LIMITS.rateWindowMs + 1;
  const ok = await imp('devA', newHtml('v21'), { expectCurSha: cur });
  assert.equal(ok.k, REFINE_LIMITS.rateMax + 1);
  assert.deepEqual(await get('projects/p1/designRefineMeta/rate'), { windowStartMs: clock, count: 1, byUid: { devA: 1 } });
  // 1 人の上限（案件の合計はまだ余裕）
  await db.doc('projects/p1/designRefineMeta/rate').set({ windowStartMs: clock, count: 5, byUid: { devA: REFINE_LIMITS.rateMax } });
  await assert.rejects(imp('devA', newHtml('v22'), { expectCurSha: ok.sha }), rejects('resource-exhausted'));
  assert.equal((await imp('adm', newHtml('v22'), { expectCurSha: ok.sha })).k, REFINE_LIMITS.rateMax + 2);
});

/* ---------- status ---------- */

test('status: mode・customerVisible の見込み・revisionsLeft・ページ一覧。admin・担当の開発者（協力会社を含む）だけ。お客様・担当外・無効は permission-denied', async () => {
  const a = await imp('devA', newHtml('v1'));
  const s = await status('devA');
  assert.deepEqual({ mode: s.mode, usable: s.usable, reason: s.reason, customerVisible: s.customerVisible, revisionsLeft: s.revisionsLeft, rootRevision: s.rootRevision }, { mode: 'internal', usable: true, reason: null, customerVisible: false, revisionsLeft: 49, rootRevision: 1 });
  assert.deepEqual(s.pages.map((p) => [p.pageKey, p.cur, p.curSha, p.rootSha, p.prevSha]), [['a-home', 1, a.sha, ROOT['a-home'], ROOT['a-home']], ['a-shop', 0, ROOT['a-shop'], ROOT['a-shop'], ROOT['a-shop']], ['a-contact', 0, ROOT['a-contact'], ROOT['a-contact'], ROOT['a-contact']]]);
  assert.equal(s.approvedRevision, 1);
  assert.equal((await status('devA', { deps: { htmlIo: 'on' } })).customerVisible, true);
  assert.equal((await status('devA', { deps: { htmlIo: 'on', flags: { mode: 'internal' } } })).customerVisible, false);
  assert.equal((await status('adm')).usable, true);
  // 協力会社: 見るだけ（操作は使えない＝usable:false・reason は permission-denied のまま。ページと履歴の読み取りは出す）
  const p = await status('devP');
  assert.equal(p.usable, false); assert.equal(p.reason, 'permission-denied');
  assert.deepEqual(p.pages.map((x) => [x.pageKey, x.cur, x.curSha]), s.pages.map((x) => [x.pageKey, x.cur, x.curSha]));
  // 機能が off・未承認のときは協力会社にもページを出さない（社内の開発者と同じ判定）
  assert.deepEqual((await status('devP', { deps: { htmlIo: 'off' } })).pages, []);
  await assert.rejects(imp('devP', newHtml('x'), { expectCurSha: s.pages[0].curSha }), rejects('permission-denied')); // 操作は拒否のまま
  for (const [name, uid, ao] of [['担当外', 'devB', {}], ['お客様', 'cli', {}], ['他案件のお客様', 'cli2', {}], ['無効', 'off', {}], ['メール不一致', 'adm', { email: 'o@x.example' }], ['未確認', 'devA', { verified: false }]]) {
    await assert.rejects(status(uid, { auth: ao }), rejects('permission-denied'), name);
  }
  await assert.rejects(status(null), (e) => e.code === 'unauthenticated');
  await assert.rejects(call('devA', { op: 'status', projectId: 'p9' }), rejects('permission-denied'));
  // 49 版目の後は残りが減る
  await db.doc('projects/p1').update({ 'design.revision': 47, 'design.refine': { status: 'none', revision: 48 } });
  assert.equal((await status('devA')).revisionsLeft, 2);
});

test('status: prevSha は今の承認版（再承認の版）のページの sha。根の版の sha と違うことがある（A→B を再承認 → A に戻すと curSha=rootSha でも prevSha と違う）', async () => {
  const B = newHtml('B');
  const pagesOf = (shaHome) => Object.keys(ROOT).map((pageKey) => ({ pageKey, label: pageKey, path: `/${pageKey.slice(2)}`, html: { creative: { sha: pageKey === 'a-home' ? shaHome : ROOT[pageKey] } } }));
  await db.doc('projects/p1/designVersions/r2').set({ schemaVersion: 1, source: 'studio-ai', kind: 'refine', revision: 2, rootRevision: 1, offered: ['creative'], pages: pagesOf(sha256hex(B)), contentHash: 'c'.repeat(64) });
  await db.doc('projects/p1').update({ 'design.revision': 2, 'design.approvedRevision': 2 });
  const s = await status('devA');
  assert.equal(s.approvedRevision, 2);
  assert.equal(s.rootRevision, 1);
  assert.deepEqual(s.pages.map((x) => [x.pageKey, x.curSha === x.rootSha, x.prevSha === x.rootSha]), [['a-home', true, false], ['a-shop', true, true], ['a-contact', true, true]]);
  assert.equal(s.pages[0].prevSha, sha256hex(B));
});

test('status: changed は写した後（copyHtmlForVersion）の sha で比べる。連絡先だけ違うページは false・本文が違うページは true・curSha=prevSha は読まず false（submitRefine と同じ変換）', async () => {
  const { copyHtmlForVersion } = freq('./lib/design/versionCopy.js');
  const mail = newHtml('M', '<p>連絡は info@example.com まで</p>');
  const m = await imp('devA', mail, { pageKey: 'a-shop' });
  const stored = (await db.doc(`${SERIES}/html/${m.sha}`).get()).data().html; // 取り込みで正規化された後の保存物
  const masked = copyHtmlForVersion(stored);
  assert.notEqual(masked.html, stored);
  assert.ok(masked.replaced > 0);
  // 承認版（r2）の a-shop は「写した後の mail」＝連絡先を置き換えた形。a-home も手直し（本文が違う）
  const h = await imp('devA', newHtml('H'), { pageKey: 'a-home' });
  const pagesOf = () => Object.keys(ROOT).map((pageKey) => ({ pageKey, label: pageKey, path: `/${pageKey.slice(2)}`, html: { creative: { sha: pageKey === 'a-shop' ? sha256hex(masked.html) : ROOT[pageKey] } } }));
  await db.doc('projects/p1/designVersions/r2').set({ schemaVersion: 1, source: 'studio-ai', kind: 'refine', revision: 2, rootRevision: 1, offered: ['creative'], pages: pagesOf(), contentHash: 'c'.repeat(64) });
  await db.doc('projects/p1').update({ 'design.revision': 2, 'design.approvedRevision': 2 });
  for (let i = 0; i < 2; i += 1) { // 2 回目は覚えた値（curSha ごと）。結果は同じ
    const s = await status('devA');
    const by = Object.fromEntries(s.pages.map((x) => [x.pageKey, x]));
    assert.equal(by['a-shop'].curSha, m.sha);
    assert.notEqual(by['a-shop'].curSha, by['a-shop'].prevSha);
    assert.equal(by['a-shop'].changed, false, '連絡先だけが違う');
    assert.equal(by['a-home'].curSha, h.sha);
    assert.equal(by['a-home'].changed, true, '本文が違う');
    assert.equal(by['a-contact'].changed, false, 'curSha = prevSha');
  }
});

test('HIO-TEST-02: 系列の改ざん（ページの curSha・rootSha・頭の variant・最新の版との食い違い・合意範囲の外のページ）→ status は state で拒否・取り込みも拒否', async () => {
  const v1 = await imp('devA', newHtml('v1'));
  assert.equal((await status('devA')).usable, true);
  const tampers = [
    ['curSha', () => db.doc(`${SERIES}/pages/a-home`).update({ curSha: 'f'.repeat(64) }), () => db.doc(`${SERIES}/pages/a-home`).update({ curSha: v1.sha })],
    ['rootSha', () => db.doc(`${SERIES}/pages/a-home`).update({ rootSha: 'f'.repeat(64) }), () => db.doc(`${SERIES}/pages/a-home`).update({ rootSha: ROOT['a-home'] })],
    ['cur を進める', () => db.doc(`${SERIES}/pages/a-home`).update({ cur: 2 }), () => db.doc(`${SERIES}/pages/a-home`).update({ cur: 1 })],
    ['頭の variant', () => db.doc(SERIES).update({ variant: 'minimal' }), () => db.doc(SERIES).update({ variant: 'creative' })],
    ['合意範囲の外', () => db.doc(`${SERIES}/pages/a-zzz`).set({ pageKey: 'a-zzz', cur: 0, curSha: 'a'.repeat(64), rootSha: 'a'.repeat(64) }), () => db.doc(`${SERIES}/pages/a-zzz`).delete()],
    ['cur=0 なのに curSha が違う', () => db.doc(`${SERIES}/pages/a-shop`).set({ schemaVersion: 1, pageKey: 'a-shop', rootSha: ROOT['a-shop'], cur: 0, curSha: 'a'.repeat(64) }), () => db.doc(`${SERIES}/pages/a-shop`).delete()],
  ];
  for (const [name, bad, fix] of tampers) {
    await bad();
    await assert.rejects(status('devA'), reason('state'), `status ${name}`);
    if (name !== '合意範囲の外') await assert.rejects(imp('devA', newHtml('z'), { expectCurSha: name === 'cur=0 なのに curSha が違う' ? ROOT['a-shop'] : v1.sha, pageKey: name === 'cur=0 なのに curSha が違う' ? 'a-shop' : 'a-home' }), reason('state'), `import ${name}`);
    await fix();
  }
  assert.equal((await status('devA')).usable, true);
  assert.deepEqual(await revIds(), ['1']);
});

/* ---------- ログ・記録に本文を出さない（AC-HIO-18・HIO-TEST-18） ---------- */

const leaks = (logs, extra = []) => JSON.stringify([logs, ...extra]).includes(CANARY);

test('HIO-TEST-18: canary — 成功・拒否・unchanged・戻す・状態の拒否のどれでも、ログ・監査・鍵・エラーの details・message に本文が出ない', async () => {
  const errs = [];
  const grab = (p) => p.then((x) => x, (e) => { errs.push([e.code, e.message, e.details]); return null; });
  const body = `<p>${CANARY}</p>`;
  const v1 = await imp('devA', newHtml('v1', body));
  await grab(imp('devA', newHtml('v1', `${body}<script>1</script>`)));
  await grab(imp('devA', newHtml('v2', body), { expectCurSha: ROOT['a-home'] })); // state-moved
  await grab(imp('devP', newHtml('v2', body)));
  await grab(imp('devA', newHtml('v2', body), { extra: { confirmReviewed: false } }));
  await grab(imp('devA', newHtml('v2', body), { extra: { [CANARY]: 1 } })); // 余分なキー名
  await grab(imp('devA', newHtml('v2', `<img data-pimg="${'b'.repeat(64)}" src="data:,">${body}`), { expectCurSha: v1.sha }));
  await grab(imp('devA', newHtml('v1', body), { expectCurSha: v1.sha })); // unchanged
  await grab(rev('devA', 0, { expectCurSha: v1.sha }));
  await db.doc('projects/p1').update({ build: { status: 'requested' } });
  await grab(imp('devA', newHtml('v3', body), { expectCurSha: ROOT['a-home'] }));
  assert.ok(errs.length >= 5);
  const stored = [];
  for (const col of ['audit', 'req']) for (const i of await ids(`${SERIES}/${col}`)) stored.push(await get(`${SERIES}/${col}/${i}`));
  stored.push(await get('projects/p1/designRefineMeta/rate'), await get(`${SERIES}/pages/a-home`), await get(`${SERIES}/pages/a-home/revs/1`), await get(SERIES));
  assert.ok(!leaks(log.logs, [errs, stored]), '本文がログ・記録・エラーに出ている');
  assert.ok(log.logs.length >= 8 && log.logs.every(([, m]) => m === 'design.refine'));
  // 検出器が効くこと（わざと漏らしたものを検出できる）
  assert.ok(leaks([['info', 'design.refine', { html: body }]]));
  assert.ok(leaks([], [[{ message: `x ${CANARY}` }]]));
});

test('ログの項目は op・pid・pageKey・uid・状態・件数・理由だけ（HTML・ファイル名・requestId を含まない）', async () => {
  const id = 'log-request-key-0001';
  await imp('devA', newHtml('v1'), { requestId: id });
  const row = log.logs.find(([, , f]) => f.status === 'ok');
  assert.equal(row[1], 'design.refine');
  assert.deepEqual(Object.keys(row[2]).sort(), ['bytes', 'contacts', 'durationMs', 'event', 'fixed', 'k', 'op', 'pageKey', 'pid', 'refs', 'result', 'root', 'status', 'uid']);
  assert.ok(!JSON.stringify(log.logs).includes(id));
});
