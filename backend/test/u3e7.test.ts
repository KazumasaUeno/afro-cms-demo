// U3e part 2d: present (live proposal) routes + flow steps. Parity: afro-cms-demo functions/src/present @ origin/main (see src/jobs/present/routes.ts header).
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleHttp } from '../src/api/common/pipeline.ts';
import type { AppDeps, HttpEvent } from '../src/api/common/pipeline.ts';
import { HANDLERS } from '../src/api/handlers.ts';
import { FakeDb } from './helpers/fakeDb.ts';
import { G } from '../src/api/common/model.ts';
import type { CounterItem, CounterStore } from '../src/api/identity/auth/lockStore.ts';
import { createLogger } from '../src/platform/redact.ts';
import { PRESENT_OBJ, presentKeys, presentRunIdFor } from '../src/jobs/present/model.ts';
import { afterStep, briefStep, checkStep, configurePresentRuntime, failStep, finalizeStep, image2htmlStep, resetPresentRuntime, startStep } from '../src/jobs/present/index.ts';
import type { MessageEnvelope } from '../contracts/index.ts';

const AFRO = 'org-afro';
const NOW = Date.parse('2026-12-24T00:00:00Z');
const lines: string[] = [];
const U = (sub: string, role: string) => ({ ...G.user(sub), sub, email: `${sub}@x.com`, name: sub, role, status: 'active', ver: 1, schema_version: 1 });
class Counter implements CounterStore { m = new Map<string, CounterItem>(); async get(id: string) { return this.m.get(id) ?? null; } async put(i: CounterItem, v: number | null) { const c = this.m.get(i.PK); if ((v === null) !== (c === undefined) || (c && c.ver !== v)) return false; this.m.set(i.PK, i); return true; } }
class Store {
  objs = new Map<string, Uint8Array>();
  async put(k: string, b: Uint8Array) { this.objs.set(k, b); }
  async get(k: string) { const b = this.objs.get(k); return b ? { body: b } : null; }
  async head(k: string) { return this.objs.has(k) ? { size: 1 } : null; }
  async delete(k: string) { this.objs.delete(k); }
  async list(prefix: string, limit: number) { return [...this.objs.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, limit); }
  async presignPut(): Promise<never> { throw new Error('x'); }
  async presignGet(k: string) { return `https://s3.test/${k}`; }
}
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([4, 0, 0, 0]), Buffer.from('WEBP'), Buffer.from([1, 2, 3, 4])]);
const calls = { brief: 0, image: 0, after: 0, check: 0, shrink: 0, render: 0 };
function world(o: { mode?: 'off' | 'mock' | 'on'; wire?: boolean; site?: boolean; bigShot?: boolean; failIndex?: number; device?: string } = {}) {
  resetPresentRuntime(); Object.keys(calls).forEach((k) => ((calls as Record<string, number>)[k] = 0));
  const db = new FakeDb(); const store = new Store(); let n = 0; const flows: MessageEnvelope[] = [];
  for (const [s, r] of [['adm', 'admin'], ['adm2', 'admin'], ['dev', 'developer']] as const) db.put('main', U(s, r));
  const wire = o.wire !== false;
  configurePresentRuntime({
    mode: o.mode ?? 'on', objects: () => store as never,
    ...(wire ? { flow: { enqueue: async (e: MessageEnvelope) => { if ((globalThis as { __flowFail?: boolean }).__flowFail) throw new Error('down'); flows.push(e); } } } : {}),
    ...(wire ? { generator: {
      async brief() { calls.brief++; return { brief: { device: o.device ?? 'both', tone: 'x' } }; },
      async image2html(i) { calls.image++; if (o.failIndex === i.index && !i.mobile && i.attempt === 1) throw new Error('model'); return { html: `<html>${i.index}${i.mobile ? 'm' : ''}</html>`, ...(o.bigShot ? { screenshot: { bytes: Uint8Array.from([...PNG, ...new Uint8Array(4 * 1024 * 1024)]), mime: 'image/png' as const } } : {}) }; },
      async after() { calls.after++; return { afterHtml: '<div>after</div>' }; },
      async check() { calls.check++; return { status: 'ok' as const, check: { score: 1 } }; },
    } } : {}),
    ...(o.site ? { site: { async snapshot() { return { ok: true as const, snapshot: { finalHost: 'example.com', outline: { h: 1 }, beforeHtml: '<html>before</html>', beforeImages: null, siteStyle: null } }; }, async references() { return { refs: [], siteStyle: null }; } } } : {}),
    images: { async reencode() { return null; }, async shrink(a: { dstKey: string }) { calls.shrink++; store.objs.set(a.dstKey, new Uint8Array([9])); return { ok: true as const, mime: 'image/jpeg' as const, bytes: 1, contentHash: 'h' }; } },
    render: { async render() { calls.render++; return { png: PNG, heightPx: 10 }; }, async resizeScreenshot() { throw new Error('x'); } },
  });
  let clock = NOW; const deps: AppDeps = { now: () => clock, log: (id) => createLogger((l) => lines.push(l), { requestId: id }), ports: { tenant: () => db, global: () => db }, counter: new Counter(), handlers: HANDLERS, services: { afroOrgId: AFRO } };
  const call = (sub: string, method: string, path: string, x: { body?: unknown; key?: string; query?: Record<string, string> } = {}) => {
    clock += 1000; // each request is a second later: createdAt ordering is real
    const headers: Record<string, string> = {};
    if (method !== 'GET') headers['idempotency-key'] = x.key ?? `key-${String(++n).padStart(16, '0')}`;
    const ev: HttpEvent = { requestContext: { http: { method, sourceIp: '1.2.3.4' }, authorizer: { jwt: { claims: { sub, email: `${sub}@x.com`, email_verified: 'true', mfa_enrolled: 'true' } } } }, rawPath: path, headers, ...(x.query ? { queryStringParameters: x.query } : {}), ...(x.body !== undefined ? { body: JSON.stringify(x.body) } : {}) };
    return handleHttp(deps, ev).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) as Record<string, any> : {} }));
  };
  const run = (id: string) => db.tables.main.get(`${presentKeys.run(AFRO, id).PK}||META`) as Record<string, any> | undefined;
  const v = (id: string, i: number, m = false) => db.tables.main.get(`${presentKeys.variant(AFRO, id, i, m).PK}||${presentKeys.variant(AFRO, id, i, m).SK}`) as Record<string, any> | undefined;
  const rid = (sub: string, req: string) => presentRunIdFor(sub, req);
  const step = (name: string, payload: Record<string, unknown>) => ({ v: 1 as const, requestId: 'req-1', orgId: AFRO, actor: { sub: 'system', role: 'system' as const }, kind: 'present.run', payload, name });
  const sd = { ports: { tenant: () => db, global: () => db } as never, now: () => NOW + 1000, log: createLogger((l) => lines.push(l), { requestId: 'w' }) };
  return { db, store, flows, call, run, v, rid, step, sd };
}
const REQ = 'req-aaaaaaaa1';
const OK_ANSWERS = { r1: 'a', r2: ['x', 'y'], note: 'こんにちは' };

test('create: admin only; off => 503; unwired site => 503 before the counter; same requestId => same job (replay + new key); other admin cannot read it', async () => {
  const off = world({ mode: 'off' }); assert.equal((await off.call('adm', 'POST', '/present/runs', { body: { requestId: REQ, url: null } })).statusCode, 503);
  const w = world();
  assert.equal((await w.call('dev', 'POST', '/present/runs', { body: { requestId: REQ, url: null } })).statusCode, 403);
  const nosite = await w.call('adm', 'POST', '/present/runs', { body: { requestId: REQ, url: 'https://example.com/' } }); assert.equal(nosite.statusCode, 503);
  assert.equal(w.db.tables.main.get(`T#${AFRO}#PRATE#adm||H#2026-12-24T09`), undefined, 'no counter written when the site port is unwired');
  const a = await w.call('adm', 'POST', '/present/runs', { body: { requestId: REQ, url: null }, key: 'key-0000000000000001' });
  assert.equal(a.statusCode, 202, JSON.stringify(a.json)); assert.deepEqual(Object.keys(a.json).sort(), ['jobId', 'kind', 'statusUrl']);
  const runId = w.rid('adm', REQ); assert.equal(w.run(runId)?.state, 'hearing'); assert.equal(w.run(runId)?.GSI1PK, `T#${AFRO}#PRUNBY#adm`);
  const replay = await w.call('adm', 'POST', '/present/runs', { body: { requestId: REQ, url: null }, key: 'key-0000000000000001' }); assert.deepEqual(replay.json, a.json);
  const again = await w.call('adm', 'POST', '/present/runs', { body: { requestId: REQ, url: null } }); assert.equal(again.json.jobId, a.json.jobId, 'same uid+requestId = same job');
  const job = await w.call('adm', 'GET', `/present/jobs/${a.json.jobId}`); assert.deepEqual([job.json.state, job.json.result.runId, job.json.result.created], ['succeeded', runId, true]);
  assert.equal((await w.call('adm2', 'GET', `/present/jobs/${a.json.jobId}`)).statusCode, 404);
  assert.equal((await w.call('adm2', 'GET', `/present/runs/${runId}`)).statusCode, 404);
  assert.equal((await w.call('adm', 'GET', `/present/runs/${runId}`)).json.state, 'hearing');
});

test('create: rate 20 / h counted per admin (a failed fetch still counts); site snapshot -> Before in S3 (never in the item); list = newest first, owner only', async () => {
  const w = world({ site: true });
  for (let i = 0; i < 20; i++) assert.equal((await w.call('adm', 'POST', '/present/runs', { body: { requestId: `req-${String(i).padStart(8, '0')}`, url: 'https://example.com/' } })).statusCode, 202);
  assert.equal((await w.call('adm', 'POST', '/present/runs', { body: { requestId: 'req-zzzzzzzz', url: 'https://example.com/' } })).statusCode, 429);
  assert.equal((await w.call('adm2', 'POST', '/present/runs', { body: { requestId: 'req-yyyyyyyy', url: 'https://example.com/' } })).statusCode, 202, 'another admin has its own counter');
  const id0 = w.rid('adm', 'req-00000000'); const r0 = w.run(id0)!;
  assert.equal(r0.beforeS3Key, PRESENT_OBJ.before(AFRO, id0)); assert.ok(w.store.objs.has(r0.beforeS3Key)); assert.ok(!JSON.stringify(r0).includes('<html>'));
  const l = await w.call('adm', 'GET', '/present/runs', { query: { limit: '5' } }); assert.equal(l.statusCode, 200); assert.equal(l.json.items.length, 5); assert.ok(l.json.nextCursor);
  assert.equal(l.json.items[0].runId, w.rid('adm', 'req-00000019'), 'newest first');
  assert.equal((await w.call('adm2', 'GET', '/present/runs')).json.items.length, 1);
});

test('submitHearing: gen + 1 and ONE flow; replay / same answers = no second flow; other answers => 409 answers-locked; 404 for another admin; enqueue failure => 503 + run failed', async () => {
  const w = world(); const created = await w.call('adm', 'POST', '/present/runs', { body: { requestId: REQ, url: null } }); assert.equal(created.statusCode, 202);
  const id = w.rid('adm', REQ), P = `/present/runs/${id}:submitHearing`;
  assert.equal((await w.call('adm2', 'POST', P, { body: { answers: OK_ANSWERS } })).statusCode, 404);
  assert.equal((await w.call('adm', 'POST', P, { body: { answers: OK_ANSWERS, bogus: 1 } })).statusCode, 400);
  const s = await w.call('adm', 'POST', P, { body: { answers: OK_ANSWERS }, key: 'key-0000000000000002' }); assert.equal(s.statusCode, 200, JSON.stringify(s.json)); assert.deepEqual(s.json, { runId: id, gen: 1 });
  assert.equal(w.flows.length, 1); assert.equal(w.flows[0]!.payload.jobId, `${id}-g1-f1`); assert.equal(w.run(id)?.state, 'generating');
  await w.call('adm', 'POST', P, { body: { answers: OK_ANSWERS }, key: 'key-0000000000000002' }); assert.equal(w.flows.length, 1, 'same key = replay, no second flow');
  const same = await w.call('adm', 'POST', P, { body: { answers: OK_ANSWERS } }); assert.deepEqual(same.json, { runId: id, gen: 1 }); assert.equal(w.flows.length, 1, 'same answers = same gen, no rebuild');
  const other = await w.call('adm', 'POST', P, { body: { answers: { r1: 'zzz' } } }); assert.equal(other.statusCode, 409); assert.ok(JSON.stringify(other.json).includes('answers-locked'));
  const w2 = world(); await w2.call('adm', 'POST', '/present/runs', { body: { requestId: REQ, url: null } }); (globalThis as { __flowFail?: boolean }).__flowFail = true;
  const f = await w2.call('adm', 'POST', `/present/runs/${w2.rid('adm', REQ)}:submitHearing`, { body: { answers: OK_ANSWERS } }); (globalThis as { __flowFail?: boolean }).__flowFail = false;
  assert.equal(f.statusCode, 503); assert.deepEqual([w2.run(w2.rid('adm', REQ))?.state, w2.run(w2.rid('adm', REQ))?.errorCode], ['failed', 'unavailable']);
  const un = world({ wire: false }); await un.call('adm', 'POST', '/present/runs', { body: { requestId: REQ, url: null } });
  assert.equal((await un.call('adm', 'POST', `/present/runs/${un.rid('adm', REQ)}:submitHearing`, { body: { answers: OK_ANSWERS } })).statusCode, 503, 'generator / flow unwired');
});

test('flow steps: start -> brief (device both = 6 targets) -> image2html -> after -> check -> finalize = ready; replays do nothing; bodies live in S3 only; big screenshot goes through image.shrink', async () => {
  const w = world({ bigShot: true }); await w.call('adm', 'POST', '/present/runs', { body: { requestId: REQ, url: null } });
  const id = w.rid('adm', REQ); await w.call('adm', 'POST', `/present/runs/${id}:submitHearing`, { body: { answers: OK_ANSWERS } });
  const env = (extra: Record<string, unknown> = {}) => w.step('x', { runId: id, gen: 1, ...extra });
  const st = await startStep(w.sd, env({ flow: 'brief' })); assert.deepEqual([st.outcome, st.flow], ['ok', 'brief']);
  const b = await briefStep(w.sd, env()); assert.equal(b.outcome, 'ok'); assert.equal(b.targets!.length, 6); assert.equal(w.run(id)?.stage, 'variants');
  const b2 = await briefStep(w.sd, env()); assert.equal(b2.outcome, 'skip'); assert.equal(b2.targets!.length, 6, 'replay returns the queued targets'); assert.equal(calls.brief, 1);
  for (const t of b.targets!) {
    const e = env({ ...t });
    assert.equal((await image2htmlStep(w.sd, e)).outcome, 'ok'); assert.equal((await image2htmlStep(w.sd, e)).outcome, 'skip', 'replay');
    assert.equal((await afterStep(w.sd, e)).outcome, 'ok');
    if (!t.mobile) { assert.equal(w.v(id, t.index)?.status, 'checking'); assert.equal((await checkStep(w.sd, e)).outcome, 'ok'); assert.equal((await checkStep(w.sd, e)).outcome, 'skip'); }
  }
  assert.equal(calls.image, 6); assert.equal(calls.shrink, 6, 'screenshots over 4 MiB shrink via the image function'); assert.equal(calls.check, 3);
  const v0 = w.v(id, 0)!; assert.deepEqual([v0.status, v0.checkStatus], ['ready', 'ok']); assert.equal(v0.htmlS3Key, PRESENT_OBJ.html(AFRO, id, 0, false, 1)); assert.ok(w.store.objs.has(v0.htmlS3Key)); assert.ok(!JSON.stringify(v0).includes('<html>'));
  assert.equal(w.v(id, 1, true)?.status, 'ready');
  assert.equal((await finalizeStep(w.sd, env())).outcome, 'ok'); assert.equal(w.run(id)?.state, 'ready'); assert.equal((await finalizeStep(w.sd, env())).outcome, 'skip');
  const g = await w.call('adm', 'GET', `/present/runs/${id}`); assert.equal(g.json.variants.length, 6); assert.ok(g.json.variants[0].htmlUrl.startsWith('https://s3.test/')); assert.equal(g.json.state, 'ready');
});

test('variant failure is a RESULT: run ready with a failed variant; retryStage re-queues only it (attempt 2) and starts a flow; nothing to retry => 409; brief unwired => throws, fail step closes the run, retry brief', async () => {
  const w = world({ failIndex: 1, device: 'pc' }); await w.call('adm', 'POST', '/present/runs', { body: { requestId: REQ, url: null } });
  const id = w.rid('adm', REQ); await w.call('adm', 'POST', `/present/runs/${id}:submitHearing`, { body: { answers: OK_ANSWERS } });
  const env = (extra: Record<string, unknown> = {}) => w.step('x', { runId: id, gen: 1, ...extra });
  const b = await briefStep(w.sd, env()); assert.equal(b.targets!.length, 3);
  for (const t of b.targets!) { const e = env({ ...t }); const r = await image2htmlStep(w.sd, e); if (r.outcome === 'ok') { await afterStep(w.sd, e); await checkStep(w.sd, e); } else assert.equal(r.code, 'stitch-failed'); }
  assert.equal(w.v(id, 1)?.status, 'failed'); await finalizeStep(w.sd, env()); assert.equal(w.run(id)?.state, 'ready');
  const rt = await w.call('adm', 'POST', `/present/runs/${id}:retryStage`, { body: { target: 'variants' } }); assert.equal(rt.statusCode, 200, JSON.stringify(rt.json)); assert.deepEqual(rt.json.variants, [1]);
  assert.deepEqual([w.v(id, 1)?.status, w.v(id, 1)?.attempt, w.run(id)?.state], ['queued', 2, 'generating']);
  const f = w.flows.at(-1)!; assert.deepEqual([f.payload.flow, f.payload.targets], ['variants', [{ index: 1, mobile: false, attempt: 2 }]]);
  const e2 = env({ index: 1, mobile: false, attempt: 2 }); await image2htmlStep(w.sd, e2); await afterStep(w.sd, e2); await checkStep(w.sd, e2); await finalizeStep(w.sd, env());
  assert.equal(w.v(id, 1)?.status, 'ready'); assert.equal((await w.call('adm', 'POST', `/present/runs/${id}:retryStage`, { body: { target: 'variants' } })).statusCode, 409);
  assert.equal((await w.call('adm', 'POST', `/present/runs/${id}:retryStage`, { body: { target: 'analyze' } })).statusCode, 200);
  // brief stage: the generator vanishes (FEATURE_OFF) -> Catch -> fail step -> run failed; retry brief => gen 2
  const w2 = world(); await w2.call('adm', 'POST', '/present/runs', { body: { requestId: REQ, url: null } }); const id2 = w2.rid('adm', REQ);
  await w2.call('adm', 'POST', `/present/runs/${id2}:submitHearing`, { body: { answers: OK_ANSWERS } }); resetPresentRuntime(); configurePresentRuntime({ mode: 'on', objects: () => w2.store as never, flow: { enqueue: async (e) => { w2.flows.push(e); } } });
  await assert.rejects(briefStep(w2.sd, w2.step('x', { runId: id2, gen: 1 })), (e: any) => e.reason === 'FEATURE_OFF' || e.code === 'UNAVAILABLE');
  const fl = await failStep(w2.sd, w2.step('x', { runId: id2, gen: 1 }), { Error: 'x', Cause: 'FEATURE_OFF' }); assert.deepEqual([fl.outcome, w2.run(id2)?.state, w2.run(id2)?.stage, w2.run(id2)?.errorCode], ['failed', 'failed', 'brief', 'unavailable']);
  assert.equal((await failStep(w2.sd, w2.step('x', { runId: id2, gen: 1 }))).outcome, 'skip', 'replay');
  configurePresentRuntime({ generator: { async brief() { return { brief: {} }; }, async image2html() { throw new Error('x'); }, async after() { throw new Error('x'); }, async check() { throw new Error('x'); } } });
  const rb = await w2.call('adm', 'POST', `/present/runs/${id2}:retryStage`, { body: { target: 'brief' } }); assert.equal(rb.statusCode, 200); assert.equal(rb.json.gen, 2); assert.equal(w2.run(id2)?.state, 'generating');
});

test('delete: owner only (404), bounded + resumable (done:false then done:true), items + S3 gone, steps of a deleting run write nothing', async () => {
  const w = world(); await w.call('adm', 'POST', '/present/runs', { body: { requestId: REQ, url: null } }); const id = w.rid('adm', REQ);
  await w.call('adm', 'POST', `/present/runs/${id}:submitHearing`, { body: { answers: OK_ANSWERS } }); await briefStep(w.sd, w.step('x', { runId: id, gen: 1 }));
  for (let i = 0; i < 450; i++) w.store.objs.set(`${PRESENT_OBJ.prefix(AFRO, id)}x${i}`, new Uint8Array([1]));
  w.store.objs.set(`t/${AFRO}/present/${w.rid('adm2', 'req-bbbbbbbb')}/keep`, new Uint8Array([1]));
  assert.equal((await w.call('adm2', 'DELETE', `/present/runs/${id}`)).statusCode, 404);
  const d1 = await w.call('adm', 'DELETE', `/present/runs/${id}`); assert.equal(d1.statusCode, 202, JSON.stringify(d1.json));
  const j1 = await w.call('adm', 'GET', `/present/jobs/${d1.json.jobId}`); assert.equal(j1.json.result.done, false); assert.equal(w.run(id)?.state, 'deleting');
  assert.equal((await image2htmlStep(w.sd, w.step('x', { runId: id, gen: 1, index: 0, mobile: false, attempt: 1 }))).outcome, 'skip', 'a deleting run is never written');
  const d2 = await w.call('adm', 'DELETE', `/present/runs/${id}`); assert.equal((await w.call('adm', 'GET', `/present/jobs/${d2.json.jobId}`)).json.result.done, true);
  assert.equal(w.run(id), undefined); assert.equal(w.v(id, 0), undefined); assert.equal([...w.store.objs.keys()].filter((k) => k.startsWith(PRESENT_OBJ.prefix(AFRO, id))).length, 0); assert.equal(w.store.objs.size, 1, 'another run is untouched');
  assert.equal((await w.call('adm', 'DELETE', `/present/runs/${id}`)).statusCode, 404);
});

test('avatar + photo: id shape, owner only, photo webp <= 900 KB in S3, slot replace removes the old object, locked after submit', async () => {
  const w = world(); await w.call('adm', 'POST', '/present/runs', { body: { requestId: REQ, url: null } }); const id = w.rid('adm', REQ);
  const A = `/present/runs/${id}/avatar`, P = `/present/runs/${id}/photo`;
  assert.equal((await w.call('adm', 'PUT', A, { body: { publicId: '<script>' } })).statusCode, 400); assert.equal((await w.call('adm', 'PUT', A, { body: { publicId: 'short' } })).statusCode, 400);
  assert.equal((await w.call('adm2', 'PUT', A, { body: { publicId: 'abcdefghij' } })).statusCode, 404);
  const a = await w.call('adm', 'PUT', A, { body: { publicId: 'abcdefghij' } }); assert.equal(a.json.avatar.publicId, 'abcdefghij'); assert.equal(w.run(id)?.avatar.by, 'adm');
  assert.equal((await w.call('adm', 'PUT', A, { body: { publicId: null } })).json.avatar, null); assert.equal(w.run(id)?.avatar, undefined);
  assert.equal((await w.call('adm', 'PUT', P, { body: { slot: 0, kind: 'photo', usage: 'u', data: Buffer.from(PNG).toString('base64') } })).statusCode, 400, 'png is not accepted (photo.ts:30)');
  assert.equal((await w.call('adm', 'PUT', P, { body: { slot: 9, kind: 'photo', usage: 'u', data: WEBP.toString('base64') } })).statusCode, 400);
  const p1 = await w.call('adm', 'PUT', P, { body: { slot: 0, kind: 'photo', usage: 'logo of 03-1234-5678', data: WEBP.toString('base64') } }); assert.equal(p1.statusCode, 200, JSON.stringify(p1.json)); assert.equal(p1.json.photos.length, 1);
  const k1 = w.run(id)!.photos[0].s3Key; assert.ok(w.store.objs.has(k1)); assert.ok(!JSON.stringify(w.run(id)).includes('03-1234-5678'), 'usage is redacted'); assert.ok(!JSON.stringify(p1.json).includes('s3Key'));
  const WEBP2 = Buffer.concat([WEBP, Buffer.from([7])]); await w.call('adm', 'PUT', P, { body: { slot: 0, kind: 'logo', usage: 'v2', data: WEBP2.toString('base64') } });
  assert.ok(!w.store.objs.has(k1), 'replaced slot object removed'); assert.equal((await w.call('adm', 'PUT', P, { body: { slot: 0, data: null } })).json.photos.length, 0);
  await w.call('adm', 'POST', `/present/runs/${id}:submitHearing`, { body: { answers: OK_ANSWERS } });
  const locked = await w.call('adm', 'PUT', P, { body: { slot: 1, kind: 'photo', usage: 'u', data: WEBP.toString('base64') } }); assert.equal(locked.statusCode, 409); assert.ok(JSON.stringify(locked.json).includes('answers-locked'));
  assert.ok(!lines.join('\n').includes('abcdefghij') && !lines.join('\n').includes('03-1234'), 'no avatar id / usage in logs');
});
