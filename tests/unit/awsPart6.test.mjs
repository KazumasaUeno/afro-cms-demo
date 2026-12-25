// U5 part 6: pins edit/resolve/reopen/delete, studio variant / image reads, present usage / photos / screenshot / before, refine status / revert / revs / html (fake API client + fake fetch)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setApiClient } from '../../src/aws/auth/apiHolder.ts';
import { AwsApiError, mapApiError } from '../../src/aws/api/errors.ts';
import { createAwsPinsPort, pinViewsFromAws } from '../../src/aws/data/pins.ts';
import { awsReadVariant, awsReadPageVariants, awsReadWorkImage } from '../../src/aws/data/studio.ts';
import { createAwsPresentReads, variantsFrom, usageDocFrom } from '../../src/aws/data/present.ts';
import { awsRefineStatus, awsRefineRevert, awsRefineRevDocs, awsRefineHtmlFetcher } from '../../src/aws/data/refine.ts';
import { readGrantedText } from '../../src/aws/data/presigned.ts';
import { refineRevsOf, refineStatusOf } from '../../src/live/designRefineRead.ts';
import { parseStudioAiVariant } from '../../src/features/studioAi/studioAiUi.ts';
import { verifyStudioImage } from '../../src/features/studioAi/studioImages.ts';
import { pinFailureReason } from '../../src/features/studioAi/pins/pinPort.ts';

const calls = [];
const fake = (over = {}) => {
  calls.length = 0;
  const api = {
    send: async (m, p, o) => { calls.push({ m, p, o }); return over.send ? over.send(m, p, o) : { status: 200, body: {}, replayed: false }; },
    get: async (p, q) => { calls.push({ m: 'GET', p, q }); return over.get ? over.get(p, q) : { body: {} }; },
    listAll: async (p) => { calls.push({ m: 'LIST', p }); return over.list ? over.list(p) : []; },
  };
  setApiClient(api);
  return api;
};
const hex = (c) => c.repeat(64);
const txt = (body, status = 200) => ({ ok: status < 400, status, text: async () => body, arrayBuffer: async () => (body instanceof Uint8Array ? body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) : new TextEncoder().encode(String(body)).buffer) });
const fakeFetch = (map) => { const seen = []; const f = async (u, init) => { seen.push({ u, init }); const r = map[u]; const v = typeof r === 'function' ? r(seen.filter((x) => x.u === u).length) : r; return v ?? txt('', 404); }; f.seen = seen; return f; };

test('pins: server seq / htmlSha are used; edit / resolve / reopen / delete hit the amend-6 routes', async () => {
  const items = [{ pinId: 'p'.repeat(32), ctx: 'work', pageKey: 'a-top', variant: 'minimal', device: 'pc1280', x: 0.5, y: 10, text: 'hi', status: 'open', authorSide: 'client', authorUid: 'u1', createdAt: '2026-12-25T00:00:01.000Z', seq: 7, htmlSha: hex('a') }];
  const v = pinViewsFromAws(items, 'u1')[0];
  assert.deepEqual([v.seq, v.htmlSha], [7, hex('a')]);
  const api = fake();
  const port = createAwsPinsPort(() => api, { projectId: 'p1', uid: 'u1', previousUpTo: null });
  const id = 'p'.repeat(32);
  await port.call({ projectId: 'p1', op: 'edit', ctx: 'work', pinId: id, baseSeq: 7, text: 'new' });
  assert.deepEqual(calls.at(-1), { m: 'PATCH', p: `/projects/p1/pins/${id}`, o: { body: { text: 'new' }, ifMatch: 7 } });
  await port.call({ projectId: 'p1', op: 'resolve', ctx: 'work', pinId: id, baseSeq: 8 });
  assert.deepEqual(calls.at(-1), { m: 'POST', p: `/projects/p1/pins/${id}:resolve`, o: { body: { baseSeq: 8 } } });
  await port.call({ projectId: 'p1', op: 'reopen', ctx: 'work', pinId: id, baseSeq: 9 });
  assert.equal(calls.at(-1).p, `/projects/p1/pins/${id}:reopen`);
  await port.call({ projectId: 'p1', op: 'delete', ctx: 'work', pinId: id, baseSeq: 3 });
  assert.deepEqual(calls.at(-1), { m: 'DELETE', p: `/projects/p1/pins/${id}`, o: { query: { baseSeq: 3 } } });
  await port.call({ projectId: 'p1', op: 'create', ctx: 'work', pageKey: 'a-top', variant: 'minimal', device: 'pc1280', x: 0.1, y: 5, text: 't', requestId: 'r'.repeat(20), expectHtmlSha: hex('b') });
  assert.equal(calls.at(-1).o.body.expectHtmlSha, hex('b'));
  await port.call({ projectId: 'p1', op: 'create', ctx: 'work', pageKey: 'a-top', variant: 'minimal', device: 'pc1280', x: 0.1, y: 5, text: 't', requestId: 'r'.repeat(20) });
  assert.equal('expectHtmlSha' in calls.at(-1).o.body, false);
});

test('pins: 409 details.reason reaches pinFailureReason; a moved baseSeq becomes "conflict"', async () => {
  const mk = (body) => mapApiError(409, { error: body });
  const reasons = ['not-open', 'old-version', 'limit', 'state', 'html-changed'];
  for (const r of reasons) {
    const api = fake({ send: () => { throw mk({ code: 'CONFLICT', details: { reason: r } }); } });
    const port = createAwsPinsPort(() => api, { projectId: 'p1', uid: 'u1', previousUpTo: null });
    await assert.rejects(() => port.call({ projectId: 'p1', op: 'resolve', ctx: 'work', pinId: 'x', baseSeq: 1 }), (e) => pinFailureReason(e) === r);
  }
  const api = fake({ send: () => { throw mk({ code: 'VERSION_CONFLICT' }); } });
  const port = createAwsPinsPort(() => api, { projectId: 'p1', uid: 'u1', previousUpTo: null });
  await assert.rejects(() => port.call({ projectId: 'p1', op: 'edit', ctx: 'work', pinId: 'x', baseSeq: 1, text: 't' }), (e) => e instanceof AwsApiError && pinFailureReason(e) === 'conflict');
});

test('presigned: an expired url is asked for again once; no Authorization / credentials are sent', async () => {
  let asked = 0;
  const f = fakeFetch({ 'https://s3/a': txt('', 403), 'https://s3/b': txt('<html>ok') });
  const out = await readGrantedText(async () => ({ url: ++asked === 1 ? 'https://s3/a' : 'https://s3/b' }), f);
  assert.equal(out, '<html>ok');
  assert.equal(asked, 2);
  assert.equal(f.seen[0].init.credentials, 'omit');
  assert.equal(f.seen[0].init.headers, undefined);
  await assert.rejects(() => readGrantedText(async () => ({ url: 'https://s3/gone' }), fakeFetch({ 'https://s3/gone': txt('', 500) })));
});

test('studio: variant html via presigned url -> StudioAiVariantDoc; 404 -> null; page read keys by variant-slot; image doc passes verifyStudioImage', async () => {
  const html = '<!doctype html><p>hi</p>';
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', png)), (b) => b.toString(16).padStart(2, '0')).join('');
  fake({
    get: (p) => {
      if (p.endsWith('/variants/minimal')) return { body: { url: 'https://s3/v', expiresInSec: 120, slot: 'a', gen: 2, sha: hex('c'), bytes: 24, checkStatus: 'ok', checkCodes: [], images: [] } };
      if (p.endsWith('/variants/creative')) throw new AwsApiError('not-found', 'not-found', 404, 'NOT_FOUND');
      if (p.endsWith(`/images/${sha}`)) return { body: { url: 'https://s3/i', slot: 0, mime: 'image/png', w: 1, h: 1, bytes: 12, role: 'photo' } };
      throw new Error(p);
    },
  });
  const f = fakeFetch({ 'https://s3/v': txt(html), 'https://s3/i': txt(png) });
  const d = await awsReadVariant('p1', 'a-top', 'minimal', f);
  assert.equal(parseStudioAiVariant(d).html, html);
  assert.equal(await awsReadVariant('p1', 'a-top', 'creative', f), null);
  assert.deepEqual(Object.keys(await awsReadPageVariants('p1', 'a-top', ['minimal', 'creative'], f)), ['minimal-a']);
  const img = await awsReadWorkImage('p1', 'a-top', sha, f);
  assert.equal((await verifyStudioImage(sha, img))?.mime, 'image/png');
});

test('present: usage month param, photo / before / screenshot through presigned urls (mime from bytes)', async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  fake({
    get: (p) => {
      if (p === '/present/usage') return { body: { month: '202612', runs: 3, byDay: { '25': 3 } } };
      if (p === '/present/runs/r1/photos/0') return { body: { url: 'https://s3/p', mime: 'text/html' } };
      if (p === '/present/runs/r1') return { body: { beforeUrl: 'https://s3/before', variants: [{ index: 1, mobile: false, screenshotUrl: 'https://s3/s1' }, { index: 1, mobile: true, screenshotUrl: 'https://s3/m1' }] } };
      throw new Error(p);
    },
  });
  const f = fakeFetch({ 'https://s3/p': txt(png), 'https://s3/before': txt('<p>b</p>'), 'https://s3/s1': txt(png), 'https://s3/m1': txt(new Uint8Array([0xff, 0xd8, 9])) });
  const r = createAwsPresentReads(f);
  let usage; r.watchMonthUsage('202612', (u) => { usage = u; }, () => { throw new Error('x'); });
  await new Promise((res) => setTimeout(res, 5));
  assert.equal(calls.find((c) => c.p === '/present/usage').q.month, '202612');
  assert.deepEqual([usage.runs, usage.byDay], [3, { '25': 3 }]);
  assert.equal(usageDocFrom({}).runs, 0);
  const m = await r.loadPhotos('r1', [{ slot: 0 }]);
  assert.match(m.get(0), /^data:image\/png;base64,/);
  assert.equal(await r.loadBefore('r1'), '<p>b</p>');
  assert.equal((await r.loadScreenshot('r1', 1, 1))[0], 0x89);
  assert.equal((await r.loadScreenshot('r1', 1, 1, 'mobile'))[0], 0xff);
  assert.equal(await r.loadScreenshot('r1', 2, 1), null);
  const v = variantsFrom({ variants: [{ index: 1, screenshotUrl: 'u' }, { index: 2 }] });
  assert.deepEqual([!!v.desktop[0].screenshot, !!v.desktop[1].screenshot], [true, false]);
});

test('refine: status passes the screen validator, revert body drops projectId/op, revs page -> RefineRevView, html fetcher gives a hash-checkable doc', async () => {
  const st = { mode: 'on', usable: true, reason: null, customerVisible: false, revisionsLeft: 3, rootRevision: 2, approvedRevision: 2, pages: [{ pageKey: 'a-top', cur: 1, curSha: hex('a'), rootSha: hex('b'), prevSha: hex('c'), changed: true }] };
  fake({
    get: (p) => { if (p.endsWith('/status')) return { body: st }; if (p.endsWith(`/html/${hex('a')}`)) return { body: { url: 'https://s3/h' } }; throw new Error(p); },
    list: () => [{ k: 1, htmlSha: hex('a'), bytes: 10, origin: 'import', at: '2026-12-25T00:00:00.000Z' }, { k: 2, htmlSha: hex('b'), bytes: 11, origin: 'revert', revertTo: 0 }],
  });
  assert.equal(refineStatusOf(await awsRefineStatus('p1'))?.usable, true);
  assert.equal(calls[0].p, '/projects/p1/design/refine/status');
  await awsRefineRevert({ projectId: 'p1', op: 'revert', pageKey: 'a-top', toRev: 0, expectCurSha: hex('a'), requestId: 'q'.repeat(16) });
  assert.deepEqual(calls.at(-1), { m: 'POST', p: '/projects/p1/design/refine:revert', o: { body: { pageKey: 'a-top', toRev: 0, expectCurSha: hex('a'), requestId: 'q'.repeat(16) }, key: 'q'.repeat(16) } });
  const { revs, bad } = refineRevsOf(await awsRefineRevDocs('p1', 'a-top'));
  assert.deepEqual([revs.map((x) => x.k), bad], [[1, 2], 0]);
  assert.equal(calls.at(-1).p, '/projects/p1/design/refine/pages/a-top/revs');
  const body = '<p>x</p>';
  const doc = await awsRefineHtmlFetcher('p1', fakeFetch({ 'https://s3/h': txt(body) }))(hex('a'));
  assert.deepEqual([doc.html, doc.bytes, doc.htmlSha256], [body, 8, hex('a')]);
});
