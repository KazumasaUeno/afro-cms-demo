// 手直しの画面の読み口と API（IMPL_PLAN_STUDIO_HTML_IO U8。HIO-TEST-02 の読み口・16・17・AC-HIO-21・22・SO-SEC-HIO-02・16・17）。純関数。実行: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { designSummaryOf, designVersionToRead, refineVersionToRead } from '../../src/live/design.ts';
import {
  buildRefineExport, createRefineHtmlReader, createRequestIdKeeper, refineCallFailure, refineChangedPageKeys, refineImportInput, refineKnownImgHashes, refineRevOf, refineRevertInput, refineRevsOf, refineStatusInput, refineStatusOf,
  refineWorkHashOfStatus, submitRefineInput, transitionRefineInput,
} from '../../src/live/designRefineRead.ts';
import { REFINE_CSP_META } from '../../src/shared/ai/studioRefineHtml.ts';
import { parseExportMark } from '../../src/shared/ai/studioRefine.ts';
import { refineWorkHashOf } from '../../src/shared/ai/refineWorkHash.ts';

const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64'));
const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
const S1 = sha256(PNG);
const S2 = sha256(JPG);
const FX = readFileSync(new URL('../fixtures/studio-refine/approved-home.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n').replace('__SHA__', S1).replace('__SHA2__', S2);
const H = 'a'.repeat(64);
const H2 = 'b'.repeat(64);
const docOf = (html) => ({ html, bytes: Buffer.byteLength(html, 'utf8'), htmlSha256: sha256(html) });
const imgDoc = (data, mime) => ({ schemaVersion: 1, mime, w: 1, h: 1, bytes: data.length, role: 'photo', source: 'site', createdAt: 1, data });
const fetchOf = (map, log) => async (sha) => { log?.push(sha); if (map instanceof Error) throw map; return map[sha] ?? null; };

/* ---------- 要約・refineVersionToRead ---------- */

test('designSummaryOf: refine は許可リストの形だけ付く（無い・壊れていれば付かない）。既存の項目は変わらない', () => {
  const base = { status: 'approved', revision: 1, approvedRevision: 1, selected: 'minimal' };
  assert.equal('refine' in designSummaryOf(base), false);
  const ts = { toDate: () => new Date('2026-12-14T00:00:00Z') };
  const s = designSummaryOf({ ...base, refine: { status: 'requested', revision: 2, requestedAt: ts, contentHash: H, changedPages: ['a-home'], byUid: 'u1', ack: [1] } });
  assert.deepEqual(s.refine, { status: 'requested', revision: 2, requestedAt: '2026-12-14T00:00:00.000Z', contentHash: H, changedPages: ['a-home'] });
  assert.deepEqual(designSummaryOf({ ...base, refine: { status: 'none', revision: 2 } }).refine, { status: 'none', revision: 2 });
  for (const bad of [{ status: 'requested', revision: 2 }, { status: 'weird', revision: 2 }, { status: 'none' }, 'x', [] , { status: 'none', revision: 0 }]) assert.equal('refine' in designSummaryOf({ ...base, refine: bad }), false, JSON.stringify(bad));
});

test('refineVersionToRead（THREAT §2.2）: approved かつ refine.requested のときだけ refine.revision。designVersionToRead は変わらない', () => {
  const req = { status: 'requested', revision: 3, contentHash: H, changedPages: [], requestedAt: null };
  const none = { status: 'none', revision: 3 };
  const table = [
    // [status, refine, 期待する refineVersionToRead, 期待する designVersionToRead]
    ['approved', req, 3, 2],
    ['approved', none, null, 2],
    ['approved', undefined, null, 2],
    ['requested', req, null, 2],
    ['draft', req, null, 1],
    ['draft', undefined, null, 1],
    ['requested', undefined, null, 2],
  ];
  for (const [status, refine, want, designWant] of table) {
    const s = { status, revision: status === 'draft' ? 2 : 2, ...(status === 'draft' ? { approvedRevision: 1 } : {}), ...(refine ? { refine } : {}) };
    assert.equal(refineVersionToRead(s), want, `${status}/${refine?.status}`);
    assert.equal(designVersionToRead(s), designWant, `designVersionToRead ${status}`);
  }
  assert.equal(refineVersionToRead(null), null);
  // 承認済みの版の読み先は変わらない（refine があっても revision のまま）
  assert.equal(designVersionToRead({ status: 'approved', revision: 2, approvedRevision: 2, refine: req }), 2);
});

/* ---------- status ---------- */

const STATUS = { mode: 'internal', usable: true, reason: null, customerVisible: false, revisionsLeft: 40, rootRevision: 2, approvedRevision: 2, pages: [{ pageKey: 'a-home', cur: 0, curSha: H, rootSha: H, prevSha: H }, { pageKey: 'a-about', cur: 2, curSha: H2, rootSha: H, prevSha: H }] };

test('refineStatusOf: サーバーの形だけ通す（壊れた系列・語彙外・未知の mode は null＝区画を出さない）', () => {
  assert.deepEqual(refineStatusOf(STATUS), STATUS);
  assert.deepEqual(refineStatusOf({ ...STATUS, extra: 1, pages: [{ ...STATUS.pages[0], uid: 'u' }] }).pages[0], STATUS.pages[0], '余計なキーは持たない');
  assert.equal(refineStatusOf({ ...STATUS, reason: 'refine-pending' }).reason, 'refine-pending');
  const bad = [
    null, 'x', { ...STATUS, mode: 'all' }, { ...STATUS, usable: 'yes' }, { ...STATUS, reason: 'whatever' }, { ...STATUS, revisionsLeft: 1.5 }, { ...STATUS, rootRevision: 0 }, { ...STATUS, approvedRevision: 0 },
    { ...STATUS, pages: [{ pageKey: 'bad key', cur: 0, curSha: H, rootSha: H, prevSha: H }] },
    { ...STATUS, pages: [{ pageKey: 'a-home', cur: 0, curSha: H2, rootSha: H, prevSha: H }] }, // cur=0 なのに sha が違う
    { ...STATUS, pages: [{ pageKey: 'a-home', cur: 51, curSha: H, rootSha: H, prevSha: H }] },
    { ...STATUS, pages: [{ pageKey: 'a-home', cur: 1, curSha: 'zz', rootSha: H, prevSha: H }] },
    { ...STATUS, pages: [STATUS.pages[0], STATUS.pages[0]] },
  ];
  bad.forEach((b, i) => assert.equal(refineStatusOf(b), null, `bad ${i}`));
  assert.deepEqual(refineChangedPageKeys(STATUS.pages), ['a-about']);
  // prevSha が無い・形が違うページは壊れた状態として全体を null
  for (const prevSha of [undefined, 'zz', 5]) assert.equal(refineStatusOf({ ...STATUS, pages: [{ ...STATUS.pages[0], prevSha }] }), null, `prevSha ${String(prevSha)}`);
});

test('A: 変わったページは今の承認版（prevSha）と比べる — A を承認 → B を再承認 → A へ戻すと curSha=rootSha でも変わったページ（依頼できる）', () => {
  const pg = (curSha, prevSha) => ({ pageKey: 'a-home', cur: 3, curSha, rootSha: H, prevSha });
  assert.deepEqual(refineChangedPageKeys([pg(H, H2)]), ['a-home'], 'B が承認版・A へ戻した（旧実装は rootSha 比較で空）');
  assert.deepEqual(refineChangedPageKeys([pg(H2, H2)]), [], 'B が承認版・B のまま＝変更なし');
  assert.deepEqual(refineChangedPageKeys([pg(H, H)]), [], '承認版が根のまま・戻して同じ sha＝変更なし');
  assert.deepEqual(refineChangedPageKeys([pg(H2, H)]), ['a-home']);
});

test('A: 写した後に承認版と同じになるページ（サーバーが changed:false を返す）は変わったページに入れない。ブラウザでは置き換えを走らせない', () => {
  const pg = (curSha, prevSha, changed) => ({ pageKey: 'a-home', cur: 1, curSha, rootSha: H, prevSha, ...(changed === undefined ? {} : { changed }) });
  assert.deepEqual(refineChangedPageKeys([pg(H2, H, true)]), ['a-home']);
  assert.deepEqual(refineChangedPageKeys([pg(H2, H, false)]), [], '連絡先だけが違う（サーバー判定）');
  assert.deepEqual(refineChangedPageKeys([pg(H2, H)]), ['a-home'], '判定なし（旧サーバー・デモ）は違うとして扱う');
  assert.deepEqual(refineChangedPageKeys([pg(H, H, true)]), [], 'curSha = prevSha は常に変わっていない');
  // 状態の読み取り: changed は boolean だけ通す（他の型は無かったことにする）
  const st = refineStatusOf({ ...STATUS, pages: [{ ...STATUS.pages[0], changed: false }, ...STATUS.pages.slice(1).map((x) => ({ ...x, changed: 'x' }))] });
  assert.equal(st.pages[0].changed, false);
  assert.equal('changed' in st.pages[1], false);
});

test('E: 取り込みで画像を戻してよい sha は根の版の目録（imgHashes）。形が違う値・重複は除く', () => {
  assert.deepEqual(refineKnownImgHashes({ imgHashes: [H, H2, H, 'zz', 5, null] }), [H, H2]);
  assert.deepEqual(refineKnownImgHashes({}), []);
  assert.deepEqual(refineKnownImgHashes(null), []);
  assert.deepEqual(refineKnownImgHashes({ imgHashes: 'x' }), []);
});

test('M: 同じ操作の押し直しは同じ requestId・結果が出たら次は別の鍵・別の操作は別の鍵・上限で古いものを捨てる', () => {
  let n = 0;
  const k = createRequestIdKeeper(() => `id${++n}`, 3);
  const a = k.idFor('import:a-home:x:y');
  assert.equal(k.idFor('import:a-home:x:y'), a, '再試行は同じ鍵');
  assert.notEqual(k.idFor('revert:a-home:0:x'), a);
  k.done('import:a-home:x:y');
  assert.notEqual(k.idFor('import:a-home:x:y'), a, '結果が出たあとは新しい鍵');
  for (const x of ['1', '2', '3', '4']) k.idFor(x);
  assert.ok(k.size() <= 3);
});

/* ---------- 履歴 ---------- */

test('refineRevOf / refineRevsOf: 文書 ID と k が違う・sha・origin が不正なものは除く。uid・本文は持たない・k の昇順', () => {
  const ok = { k: 2, htmlSha: H, bytes: 10, origin: 'revert', revertTo: 0, byUid: 'secret-uid', at: { toDate: () => new Date('2026-12-14T00:00:00Z') } };
  assert.deepEqual(refineRevOf('2', ok), { k: 2, htmlSha: H, bytes: 10, origin: 'revert', revertTo: 0, at: '2026-12-14T00:00:00.000Z' });
  assert.equal(refineRevOf('3', ok), null, 'ID と k');
  assert.equal(refineRevOf('0', { ...ok, k: 0 }), null);
  assert.equal(refineRevOf('51', { ...ok, k: 51 }), null);
  assert.equal(refineRevOf('2', { ...ok, origin: 'x' }), null);
  assert.equal(refineRevOf('2', { ...ok, htmlSha: 'x' }), null);
  assert.equal('revertTo' in refineRevOf('1', { ...ok, k: 1, origin: 'import' }), false);
  const r = refineRevsOf([{ id: '2', data: ok }, { id: '1', data: { ...ok, k: 1, origin: 'import' } }, { id: 'bad', data: ok }]);
  assert.deepEqual(r.revs.map((x) => x.k), [1, 2]);
  assert.equal(r.bad, 1);
  assert.ok(!JSON.stringify(r).includes('secret-uid'));
});

/* ---------- HTML の読み口（HIO-TEST-02 の読み口・SO-SEC-HIO-02） ---------- */

test('読み口: 系列の html を先に・無ければ根の版の aiHtml。sha を再計算して通ったものだけ html を返す・成功はキャッシュ', async () => {
  const sha = sha256(FX);
  const log = [];
  const rd = createRefineHtmlReader([fetchOf({ [sha]: docOf(FX) }, log), fetchOf({}, log)]);
  const r = await rd.read(sha);
  assert.deepEqual(r, { ok: true, html: FX, sha });
  await rd.read(sha);
  assert.equal(log.length, 1, '成功はキャッシュ');
  // 系列に無ければ根の版の aiHtml
  const rd2 = createRefineHtmlReader([fetchOf({}), fetchOf({ [sha]: docOf(FX) })]);
  assert.equal((await rd2.read(sha)).ok, true);
  // どちらにも無い
  assert.deepEqual(await createRefineHtmlReader([fetchOf({}), fetchOf({})]).read(sha), { ok: false, reason: 'missing' });
  assert.deepEqual(await createRefineHtmlReader([fetchOf({})]).read('zz'), { ok: false, reason: 'missing' });
});

test('読み口: 改ざん（本文が違う・申告の sha が違う・bytes が違う）→ hash-mismatch。系列が壊れていれば根の版へ落とさない', async () => {
  const sha = sha256(FX);
  const tampered = FX.replace('採用案', '採用案X');
  for (const [name, d] of [
    ['本文だけ変えた', { ...docOf(FX), html: tampered, bytes: Buffer.byteLength(tampered, 'utf8') }],
    ['申告の sha だけ変えた', { ...docOf(FX), htmlSha256: H }],
    ['bytes が違う', { ...docOf(FX), bytes: 1 }],
    ['bytes が無い', { html: FX, htmlSha256: sha }],
  ]) {
    const r = await createRefineHtmlReader([fetchOf({ [sha]: d })]).read(sha);
    assert.deepEqual(r, { ok: false, reason: 'hash-mismatch' }, name);
    assert.equal('html' in r, false);
  }
  // 系列の文書が壊れている → 根の版に正しい物があっても使わない（改ざんを隠さない）
  const rd = createRefineHtmlReader([fetchOf({ [sha]: { ...docOf(FX), html: tampered } }), fetchOf({ [sha]: docOf(FX) })]);
  assert.equal((await rd.read(sha)).reason, 'hash-mismatch');
});

test('読み口: sha が合っていても保存の関所（script・外部 URL・CSP なし・新しい data:）に落ちる物は html を返さない（sha 偽装の改ざん）', async () => {
  const bads = [
    FX.replace('<main>', '<main><script>alert(1)</script>'),
    FX.replace('<main>', '<main><a href="https://evil.example/">x</a>'),
    FX.replace('<main>', '<main><iframe src="https://evil.example/"></iframe>'),
    FX.replace(REFINE_CSP_META, ''),
    FX.replace(REFINE_CSP_META, REFINE_CSP_META.replace("default-src 'none'", "default-src *")),
    FX.replace('<main>', '<main><img src="data:image/png;base64,AAAA">'),
    FX.replace('<main>', '<main><div onclick="x()">'),
  ];
  for (const [i, h] of bads.entries()) {
    const sha = sha256(h);
    const r = await createRefineHtmlReader([fetchOf({ [sha]: docOf(h) })]).read(sha);
    assert.equal(r.ok, false, `bad ${i}`);
    assert.equal(r.reason, 'invalid', `bad ${i}`);
    assert.equal('html' in r, false, `bad ${i}: html を返さない`);
  }
});

test('読み口: 通信エラーは fetch-failed で覚えない（次の読み込みで取り直す）', async () => {
  const sha = sha256(FX);
  let fail = true;
  const rd = createRefineHtmlReader([async () => { if (fail) throw new Error('net'); return docOf(FX); }]);
  assert.deepEqual(await rd.read(sha), { ok: false, reason: 'fetch-failed' });
  await new Promise((r) => setTimeout(r, 0));
  fail = false;
  assert.equal((await rd.read(sha)).ok, true);
});

/* ---------- 書き出し（HIO-TEST-16・17・AC-HIO-22） ---------- */

const EX = { rootRevision: 3, pageKey: 'a-home', pageLabel: 'トップ/ページ', k: 2, date: new Date(2026, 11, 14) };

test('書き出し: 読み口を通った物だけ。印は根・pageKey・k・sha だけ・BOM なし・pid・会社名・uid なし・ファイル名はページ名と k と日付だけ', async () => {
  const sha = sha256(FX);
  const read = await createRefineHtmlReader([fetchOf({ [sha]: docOf(FX) })]).read(sha);
  const r = await buildRefineExport(read, EX);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(parseExportMark(r.text), { rootRevision: 3, pageKey: 'a-home', k: 2, sha });
  assert.ok(!r.text.startsWith('\ufeff'));
  assert.equal(r.fileName, 'トップ_ページ_手直し2_20261214.html');
  assert.equal(r.bytes, Buffer.byteLength(r.text, 'utf8'));
  for (const forbidden of ['proj-', 'uid', '株式会社', '@example', 'companyName', 'projectId']) assert.ok(!r.text.includes(forbidden), forbidden);
  assert.equal(r.embedded, 0);
  assert.deepEqual([...r.missing].sort(), [S1, S2].sort(), '画像の読み口が無いので埋め込まない（空の枠のまま）');
});

test('書き出し: 画像は検査を通ったものだけ埋め込む（sha 不一致・型違い・無いものは空の枠のまま missing）', async () => {
  const sha = sha256(FX);
  const read = await createRefineHtmlReader([fetchOf({ [sha]: docOf(FX) })]).read(sha);
  // 検査済みの画像は sha が鍵でメモリに残る（正しい画像が一度通れば以後は文書を読まない）。落ちる場合を先に確かめる
  // S1 の文書の中身を差し替え（sha が合わない）・S2 は無い
  const evil = await buildRefineExport(read, { ...EX, fetchImage: async (s) => (s === S1 ? imgDoc(JPG, 'image/jpeg') : null) });
  assert.equal(evil.ok, true);
  assert.equal(evil.embedded, 0);
  assert.deepEqual(evil.missing.sort(), [S1, S2].sort());
  assert.ok(!evil.text.includes('data:image/'));
  // 通信エラーは握りつぶして missing（書き出し自体は止めない）
  const net = await buildRefineExport(read, { ...EX, fetchImage: async () => { throw new Error('net'); } });
  assert.equal(net.ok, true); assert.equal(net.embedded, 0);
  const good = await buildRefineExport(read, { ...EX, fetchImage: async (s) => ({ [S1]: imgDoc(PNG, 'image/png'), [S2]: imgDoc(JPG, 'image/jpeg') })[s] ?? null });
  assert.equal(good.ok, true, JSON.stringify(good));
  assert.equal(good.embedded, 2);
  assert.deepEqual(good.missing, []);
  assert.ok(good.text.includes('data:image/png;base64,') && good.text.includes('url(data:image/jpeg;base64,'));
});

test('HIO-TEST-17 書き出し: 読めない・検査に落ちた版は書き出さない（text を返さない）', async () => {
  const bad = FX.replace('<main>', '<main><script>1</script>');
  const unread = [
    await createRefineHtmlReader([fetchOf({})]).read(sha256(FX)),
    await createRefineHtmlReader([fetchOf({ [sha256(FX)]: { ...docOf(FX), htmlSha256: H } })]).read(sha256(FX)),
    await createRefineHtmlReader([fetchOf({ [sha256(bad)]: docOf(bad) })]).read(sha256(bad)),
  ];
  for (const read of unread) {
    const r = await buildRefineExport(read, EX);
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'not-readable');
    assert.equal('text' in r, false);
  }
  // 読み口を通らずに HTML だけ渡しても、保存の関所に落ちる物は出さない（二重の防御）
  const forged = await buildRefineExport({ ok: true, html: bad, sha: sha256(bad) }, EX);
  assert.equal(forged.ok, false);
  assert.equal('text' in forged, false);
  await assert.rejects(buildRefineExport({ ok: true, html: FX, sha: sha256(FX) }, { ...EX, pageKey: 'bad key' }));
});

/* ---------- 入力の組み立て ---------- */

test('callable の入力はサーバーの許可キーだけ（余計なキー・uid・role を足さない）', () => {
  assert.deepEqual(refineStatusInput('p1'), { op: 'status', projectId: 'p1' });
  const imp = refineImportInput('p1', { pageKey: 'a-home', html: '<x>', expectCurSha: H, requestId: 'r'.repeat(20), confirmReviewed: true, uid: 'u', role: 'admin' });
  assert.deepEqual(Object.keys(imp).sort(), ['confirmReviewed', 'expectCurSha', 'html', 'op', 'pageKey', 'projectId', 'requestId']);
  const rev = refineRevertInput('p1', { pageKey: 'a-home', toRev: 0, expectCurSha: H, requestId: 'r'.repeat(20), extra: 1 });
  assert.deepEqual(Object.keys(rev).sort(), ['expectCurSha', 'op', 'pageKey', 'projectId', 'requestId', 'toRev']);
  const sub = submitRefineInput('p1', H, [{ pageKey: 'a-home', curSha: H2, rootSha: H }]);
  assert.deepEqual(sub, { projectId: 'p1', expectRefineHash: H, acks: [{ pageKey: 'a-home', sha: H2 }] });
  const shown = { revision: 3, contentHash: H, variant: 'minimal', junk: 1 };
  assert.deepEqual(Object.keys(transitionRefineInput('p1', 'withdraw', shown, '理由')).sort(), ['action', 'note', 'projectId', 'revision']);
  assert.deepEqual(Object.keys(transitionRefineInput('p1', 'approve', shown, 'x')).sort(), ['action', 'contentHash', 'projectId', 'revision', 'variant']);
  assert.deepEqual(Object.keys(transitionRefineInput('p1', 'proxyApprove', shown, '電話で確認')).sort(), ['action', 'contentHash', 'note', 'projectId', 'revision', 'variant']);
});

test('refineWorkHashOfStatus はサーバーの workHash と同じ式（順序に依らない）', async () => {
  const a = await refineWorkHashOfStatus(STATUS.pages);
  assert.equal(a, await refineWorkHashOf([...STATUS.pages].reverse()));
  assert.match(a, /^[0-9a-f]{64}$/);
});

test('refineCallFailure: reason・codes・通信の失敗・競合を分ける（文言は持たない）', () => {
  assert.deepEqual(refineCallFailure({ code: 'functions/failed-precondition', details: { reason: 'refine-pending' } }), { code: 'failed-precondition', reason: 'refine-pending', codes: [], network: false, conflict: false });
  assert.equal(refineCallFailure({ code: 'invalid-argument', details: { reason: 'unsafe-html', codes: ['script', 3, 'form'] } }).codes.join(), 'script,form');
  assert.equal(refineCallFailure({ code: 'permission-denied' }).reason, 'permission-denied');
  assert.equal(refineCallFailure({ code: 'resource-exhausted' }).reason, 'rate-limited');
  assert.equal(refineCallFailure({ code: 'failed-precondition', details: 'state' }).reason, 'state');
  assert.equal(refineCallFailure({ code: 'failed-precondition', details: { reason: '<script>' } }).reason, null, '語彙外は捨てる');
  assert.equal(refineCallFailure({ code: 'unavailable' }).network, true);
  assert.equal(refineCallFailure({ code: 'aborted' }).conflict, true);
  assert.equal(refineCallFailure(null).code, '');
});

/* ---------- 静的（読み口・API の約束） ---------- */

test('静的: 純関数の読み口は Firebase・React を import しない／API は HTML を DOM に入れない／designVersionToRead の式は変わっていない', () => {
  const read = readFileSync(new URL('../../src/live/designRefineRead.ts', import.meta.url), 'utf8');
  const api = readFileSync(new URL('../../src/live/designRefineApi.ts', import.meta.url), 'utf8');
  assert.ok(!/from 'firebase|from 'react'/.test(read));
  for (const src of [read, api]) for (const bad of ['dangerouslySetInnerHTML', 'innerHTML', 'DOMParser', 'srcdoc', 'document.write']) assert.ok(!src.includes(bad), bad);
  // 3 callable の名前（U7 が配線する名前と同じ）
  for (const n of ["'designRefine'", "'submitDesignRefine'", "'transitionDesignRefine'"]) assert.ok(api.includes(n), n);
  // クライアントから書かない
  assert.ok(!/setDoc|addDoc|updateDoc|writeBatch|runTransaction/.test(api));
  const design = readFileSync(new URL('../../src/live/design.ts', import.meta.url), 'utf8');
  assert.match(design, /export function designVersionToRead\(summary: DesignSummary \| null\): number \| null \{\r?\n  if \(!summary \|\| summary\.revision < 1\) return null;/);
});
