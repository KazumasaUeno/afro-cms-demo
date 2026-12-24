// U3e part 2: studio steps (idempotent per stage, guarded commit, catalogue shape), image re-encode ports, render selftest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeDb } from './helpers/fakeDb.ts';
import { createLogger } from '../src/platform/redact.ts';
import { briefStep, failStep, finishStep, generateStep } from '../src/jobs/studio/steps.ts';
import { configureStudioRuntime, resetStudioRuntime } from '../src/jobs/studio/runtime.ts';
import { STUDIO_OBJ, studioKeys, studioRunIdFor } from '../src/jobs/studio/model.ts';
import { handleRender } from '../src/jobs/render/handler.ts';
import { handleShrink, handleStudioImage } from '../src/jobs/render/imageFn.ts';
import { createSharpProcessor } from '../src/jobs/render/images.ts';
import { PRESENT_AFTER_CSP } from '../src/shared/vendor/presentContract.ts';
import { jobKey } from '../src/jobs/ai/store.ts';

const O = 'org-a', P = 'p1', K = 'a-home', NOW = Date.parse('2026-12-24T00:00:00Z');
const runId = studioRunIdFor(P, K, 'req-0123456789abcdef');
const jobId = 'j' + 'a'.repeat(30);
const lines: string[] = [];
process.on("exit", () => { if (process.env.DBG) console.error(lines.join("\n")); });
const log = createLogger((l) => lines.push(l), { requestId: 'r', fn: 't' });
const env = (extra: Record<string, unknown> = {}) => ({ v: 1 as const, requestId: 'rq', orgId: O, actor: { sub: 'u', role: 'admin' as const }, kind: 'studio.run', payload: { jobId, projectId: P, pageKey: K, runId, ...extra } });
class Store {
  objs = new Map<string, Uint8Array>();
  async put(k: string, b: Uint8Array) { this.objs.set(k, b); }
  async get(k: string) { const b = this.objs.get(k); return b ? { body: b } : null; }
  async head(k: string) { return this.objs.has(k) ? { size: 1 } : null; }
  async delete(k: string) { this.objs.delete(k); }
  async presignPut(): Promise<never> { throw new Error('x'); }
  async presignGet(k: string) { return k; }
}
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const HTML = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${PRESENT_AFTER_CSP}"><title>t</title></head><body><h1>hi</h1></body></html>`;
function seed(db: FakeDb): void {
  const base = { schema_version: 1, ver: 1 };
  db.put('main', { ...studioKeys.run(O, P, K, runId), ...base, entity: 'STUDIO_RUN', state: 'queued', runGen: 1, variants: ['minimal', 'creative', 'premium'], basis: { sitemapRevision: 1 }, styleVersion: null });
  for (const v of ['minimal', 'creative', 'premium']) db.put('main', { ...studioKeys.runVar(O, P, K, runId, v), ...base, entity: 'STUDIO_RUN_VAR', variant: v, status: 'queued', attempt: 1 });
  const empty = { cur: null, prev: null, curGen: null, curSha: null, prevGen: null, last: 'queued', errorCode: null, checkStatus: null };
  db.put('main', { ...studioKeys.page(O, P, K), ...base, entity: 'STUDIO_PAGE', status: 'running', variants: { minimal: empty, creative: empty, premium: empty } });
  db.put('main', { ...studioKeys.lock(O, P), ...base, activeRunId: runId, activePageKey: K, lockUntil: NOW + 1e6 });
  db.put('main', { PK: `T#${O}#P#${P}`, SK: 'META', ...base, archived: false });
  db.put('main', { ...jobKey(O, P, jobId), ...base, entity: 'JOB', jobId, state: 'queued', kind: 'studioAi.run' });
}
const deps = (db: FakeDb) => ({ ports: { tenant: () => db, global: () => db } as never, now: () => NOW, log });
const wire = (store: Store, over: Record<string, unknown> = {}) => configureStudioRuntime({ mode: 'on', objects: () => store as never, images: { reencode: async () => null, shrink: async () => null }, generator: { brief: async () => ({ brief: { a: 1 }, siteText: 't', siteStatus: 'read' as const, images: [] }), generate: async () => ({ html: HTML, images: [] }), check: async () => ({ status: 'ok' as const, codes: [] }), ...over } });

test('unwired generator: brief throws FEATURE_OFF; fail closes the run, releases the lock, fails the job', async () => {
  resetStudioRuntime();
  const db = new FakeDb(); seed(db);
  await assert.rejects(() => briefStep(deps(db), env()), (e: { reason?: string }) => e.reason === 'FEATURE_OFF');
  assert.equal((await failStep(deps(db), env(), new Error('x'))).outcome, 'failed');
  assert.equal((await db.get('main', studioKeys.run(O, P, K, runId)))!.state, 'failed');
  assert.equal((await db.get('main', studioKeys.lock(O, P)))!.activeRunId, null);
  assert.equal((await db.get('main', jobKey(O, P, jobId)))!.state, 'failed');
  assert.equal((await failStep(deps(db), env())).outcome, 'skip'); // replay
});
test('brief -> generate x3 -> finish: catalogue items, S3 key is content-addressed, replays are no-ops', async () => {
  const db = new FakeDb(); seed(db); const store = new Store(); wire(store);
  assert.equal((await briefStep(deps(db), env())).outcome, 'ok');
  assert.equal((await briefStep(deps(db), env())).outcome, 'skip');
  for (const variant of ['minimal', 'creative', 'premium']) assert.equal((await generateStep(deps(db), env({ variant }))).outcome, 'ok');
  assert.equal((await generateStep(deps(db), env({ variant: 'minimal' }))).outcome, 'skip'); // replay of a finished stage
  const page = (await db.get('main', studioKeys.page(O, P, K)))!;
  const mv = (page.variants as Record<string, Record<string, unknown>>).minimal!;
  assert.equal(mv.cur, 'a'); assert.equal(mv.last, 'ready'); assert.equal(mv.curGen, 1);
  const slot = (await db.get('main', studioKeys.slot(O, P, K, 'minimal', 'a')))!;
  assert.equal(slot.htmlS3Key, STUDIO_OBJ.html(O, P, K, 'minimal', 1, mv.curSha as string));
  assert.ok(store.objs.has(slot.htmlS3Key as string)); assert.equal('html' in slot, false);
  assert.equal((await finishStep(deps(db), env())).outcome, 'ok');
  assert.equal((await db.get('main', studioKeys.page(O, P, K)))!.status, 'ready');
  assert.equal((await db.get('main', studioKeys.lock(O, P)))!.activeRunId, null);
  assert.equal((await db.get('main', jobKey(O, P, jobId)))!.state, 'succeeded');
  assert.equal((await finishStep(deps(db), env())).outcome, 'skip');
});
test('a failed variant is a result: page partial, others kept; superseded lock discards the write (warn)', async () => {
  const db = new FakeDb(); seed(db); const store = new Store();
  wire(store, { generate: async (i: { variant: string }) => { if (i.variant === 'creative') throw new Error('boom'); return { html: HTML, images: [] }; } });
  await briefStep(deps(db), env());
  for (const variant of ['minimal', 'creative', 'premium']) await generateStep(deps(db), env({ variant }));
  await finishStep(deps(db), env());
  const page = (await db.get('main', studioKeys.page(O, P, K)))!;
  assert.equal(page.status, 'partial');
  assert.equal(((page.variants as Record<string, Record<string, unknown>>).creative!).errorCode, 'generate-failed');
  const db2 = new FakeDb(); seed(db2); wire(new Store());
  await briefStep(deps(db2), env());
  db2.put('main', { ...(await db2.get('main', studioKeys.lock(O, P)))!, activeRunId: 'other' });
  lines.length = 0;
  assert.equal((await generateStep(deps(db2), env({ variant: 'minimal' }))).outcome, 'skip');
  assert.equal(((await db2.get('main', studioKeys.page(O, P, K)))!.variants as Record<string, Record<string, unknown>>).minimal!.cur, null);
});
test('render selftest returns only a count and a boolean', async () => {
  const r = await handleRender({ op: 'selftest' }, { renderer: () => { throw new Error('no'); }, images: () => ({ resizeScreenshot: async () => { throw new Error('no'); } }), env: () => ({ PATH: '/bin', AWS_ACCESS_KEY_ID: 'x', AWS_SECRET_ACCESS_KEY: 'y', HOME: '/tmp' }) });
  assert.deepEqual(r, { ok: true, op: 'selftest', childEnvCount: 2, hasAwsVar: false });
  assert.deepEqual(Object.keys(r).sort(), ['childEnvCount', 'hasAwsVar', 'ok', 'op']);
});
test('image fn studio / shrink ops: fixed key shapes, processor result written content-addressed', async () => {
  const store = new Store(); const src = `t/${O}/p/${P}/studio/work/x1`; await store.put(src, PNG);
  const images = { reencodeStudio: async () => ({ sha: 'f'.repeat(64), mime: 'image/jpeg' as const, w: 2, h: 2, bytes: new Uint8Array([1]) }), shrinkImage: async () => ({ bytes: new Uint8Array([2]), mime: 'image/jpeg' as const }) };
  const d = { images: () => images, store: () => store };
  const ok = await handleStudioImage({ op: 'image.studio', org: O, pid: P, pageKey: K, srcKey: src }, d);
  assert.ok(ok.ok && ok.dstKey === STUDIO_OBJ.img(O, P, K, 'f'.repeat(64), 'jpg'));
  assert.equal((await handleStudioImage({ op: 'image.studio', org: O, pid: P, pageKey: K, srcKey: `t/org-b/p/${P}/studio/work/x1` }, d)).ok, false);
  assert.equal((await handleStudioImage({ op: 'image.studio', org: O, pid: P, pageKey: K, srcKey: `t/${O}/p/${P}/studio/pages/x` }, d)).ok, false);
  assert.equal((await handleShrink({ op: 'image.shrink', org: O, runId: 'r' + 'a'.repeat(39), srcKey: `t/${O}/other`, dstKey: 'x', maxBytes: 5000 }, d)).ok, false);
});
test('sharp processor: studio re-encode rejects non-raster, shrink rejects with fixed reasons (fake sharp)', async () => {
  const p = createSharpProcessor({ loadSharp: async () => { throw new Error('no sharp'); } });
  assert.equal(await p.reencodeStudio(new Uint8Array([60, 115, 118, 103])), null); // svg text: sniff fails before sharp loads
  await assert.rejects(() => p.shrinkImage(new Uint8Array([60, 115, 118, 103]), 1000), (e: { reason?: string }) => e.reason === 'format');
});
