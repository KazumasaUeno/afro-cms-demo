import test from 'node:test';
import { createHash } from 'node:crypto';
import { handleImage } from '../src/jobs/render/imageFn.ts';
import assert from 'node:assert/strict';
import { RENDER_ENV_ALLOW, policyFromEnv, renderArgs, renderChildEnv, renderRequestAllowed } from '../src/jobs/render/policy.ts';
import { RenderError, createChromiumRenderer } from '../src/jobs/render/renderer.ts';
import type { PptBrowser, PptModule, PptPage } from '../src/jobs/render/renderer.ts';
import { createSharpProcessor } from '../src/jobs/render/images.ts';
import { MAX_INVOKE_BYTES, handleRender } from '../src/jobs/render/handler.ts';
import { lambdaCmsImages } from '../src/jobs/render/client.ts';
import { ImageRejected } from '../src/api/cms/services.ts';

const DEF = policyFromEnv({});

test('URL policy blocks file:, proc, metadata, private, loopback, html data:, http, userinfo, ports', () => {
  for (const u of ['file:///etc/passwd', 'file:///proc/self/environ', 'http://169.254.169.254/latest/meta-data/', 'https://169.254.169.254/', 'http://10.0.0.1/', 'https://192.168.1.1/', 'https://172.16.0.5/', 'http://127.0.0.1:9222/json/version', 'https://localhost/', 'https://[::1]/', 'https://metadata.google.internal/', 'data:text/html,<script>1</script>', 'data:,x', 'data:text/html;base64,PGI+', 'javascript:alert(1)', 'blob:https://x/1', 'ftp://fonts.gstatic.com/', 'http://fonts.googleapis.com/css', 'https://user:pw@fonts.gstatic.com/', 'https://fonts.gstatic.com:8443/', 'https://example.com/', 'https://0x7f.1/', 'not a url', 'https://fonts.googleapis.com.evil.com/'])
    assert.equal(renderRequestAllowed(u, DEF), false, u);
});
test('URL policy allows fonts over https, images / fonts as data:, about:blank', () => {
  for (const u of ['https://fonts.googleapis.com/css2?family=Noto+Sans+JP', 'https://fonts.gstatic.com/s/x.woff2', 'about:blank', 'data:image/png;base64,AAAA', 'data:image/svg+xml;utf8,<svg/>', 'data:font/woff2;base64,AAAA']) assert.equal(renderRequestAllowed(u, DEF), true, u);
});
test('policy is configurable: bundled font dir => empty network allow-list; IP / localhost in a custom list are still refused', () => {
  const p = policyFromEnv({ RENDER_FONT_DIR: '/opt/fonts' });
  assert.deepEqual(p.allowedHosts, []);
  assert.equal(renderRequestAllowed('https://fonts.gstatic.com/x', p), false);
  assert.equal(renderRequestAllowed('data:image/png;base64,AA', p), true);
  const evil = { allowedHosts: ['169.254.169.254', 'localhost', 'x.internal', 'fonts.gstatic.com'] };
  for (const u of ['https://169.254.169.254/', 'https://localhost/', 'https://x.internal/']) assert.equal(renderRequestAllowed(u, evil), false, u);
  assert.equal(renderRequestAllowed('https://fonts.gstatic.com/a', evil), true);
});
test('child env: allow-list only, no AWS credentials or secret-named values', () => {
  const env = renderChildEnv({ PATH: '/bin', HOME: '/tmp', AWS_ACCESS_KEY_ID: 'a', AWS_SECRET_ACCESS_KEY: 'b', AWS_SESSION_TOKEN: 'c', ANTHROPIC_API_KEY: 'd', LANG: 'C', FOO: 'x' });
  assert.deepEqual(Object.keys(env).sort(), ['HOME', 'LANG', 'PATH']);
  assert.ok(RENDER_ENV_ALLOW.every((k) => !/KEY|SECRET|TOKEN|SESSION/i.test(k)));
});
test('launch args: hardening added, web-security-off args dropped', () => {
  const a = renderArgs(['--no-sandbox', '--disable-web-security', '--allow-running-insecure-content', '--disable-site-isolation-trials=1']);
  assert.ok(a.includes('--disable-webrtc') && a.includes('--no-sandbox'));
  assert.ok(!a.some((x) => /disable-web-security|insecure-content|site-isolation/.test(x)));
});

function fakePpt(o: { hang?: boolean; launchFail?: boolean; height?: number; png?: number; closeHangs?: boolean } = {}) {
  const log = { jsOff: false, intercept: false, handler: undefined as undefined | ((r: { url(): string; abort(c?: string): Promise<void>; continue(): Promise<void> }) => void), closed: 0, killed: 0, launchEnv: undefined as undefined | Record<string, string>, clip: undefined as undefined | { height: number }, popups: 0, target: undefined as undefined | ((t: unknown) => void) };
  const page: PptPage = {
    async setViewport() {}, async setJavaScriptEnabled(on) { log.jsOff = !on; }, async setRequestInterception(on) { log.intercept = on; }, on(_e, fn) { log.handler = fn; },
    async setContent() { if (o.hang) await new Promise(() => undefined); },
    async evaluate<T>(fn: () => T): Promise<T> { return (String(fn).includes('fonts') ? true : (o.height ?? 1200)) as T; },
    async screenshot(a) { log.clip = a.clip; return new Uint8Array(o.png ?? 20); },
  };
  const browser: PptBrowser = { async newPage() { return page; }, async close() { log.closed++; if (o.closeHangs) await new Promise(() => undefined); }, process: () => ({ kill() { log.killed++; return true; } }), on(_e, fn) { log.target = fn as (t: unknown) => void; } };
  const ppt: PptModule = { async launch(a) { if (o.launchFail) throw new Error('boom /secret/path'); log.launchEnv = a.env; return browser; } };
  return { log, ppt };
}
const chromium = async () => ({ args: ['--no-sandbox'], executablePath: async () => '/tmp/chromium' });
const renderer = (f: ReturnType<typeof fakePpt>, env: Record<string, string> = { PATH: '/bin', AWS_SECRET_ACCESS_KEY: 's' }) => createChromiumRenderer({ loadPuppeteer: async () => f.ppt, loadChromium: chromium, env });

test('renderer: JS off, interception on, policy enforced per request, child env filtered, browser closed, height clamped to 6000', async () => {
  const f = fakePpt({ height: 99_999 });
  const r = await renderer(f).render('<html></html>', { width: 1280 });
  assert.equal(f.log.jsOff, true); assert.equal(f.log.intercept, true);
  assert.equal(r.heightPx, 6000); assert.equal(f.log.clip?.height, 6000);
  assert.deepEqual(Object.keys(f.log.launchEnv ?? {}), ['PATH']);
  assert.equal(f.log.closed, 1);
  const seen: string[] = [];
  for (const u of ['file:///proc/self/environ', 'http://169.254.169.254/', 'https://fonts.gstatic.com/a']) f.log.handler?.({ url: () => u, abort: async () => { seen.push(`abort ${u}`); }, continue: async () => { seen.push(`continue ${u}`); } });
  assert.deepEqual(seen, ['abort file:///proc/self/environ', 'abort http://169.254.169.254/', 'continue https://fonts.gstatic.com/a']);
});
test('renderer: popups (targets with an opener) are closed, own page is not', async () => {
  const f = fakePpt(); await renderer(f).render('x', { width: 390, deviceScaleFactor: 2 });
  let closedPopup = 0;
  f.log.target?.({ opener: () => ({}), page: async () => ({ close: async () => { closedPopup++; } }) });
  f.log.target?.({ opener: () => null, page: async () => ({ close: async () => { closedPopup += 10; } }) });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(closedPopup, 1);
});
test('renderer: fixed error codes (launch / timeout / empty), no library text; browser killed when close hangs', async () => {
  await assert.rejects(renderer(fakePpt({ launchFail: true })).render('x', { width: 1280 }), (e: unknown) => e instanceof RenderError && e.code === 'render-launch' && !/secret/.test(e.message));
  await assert.rejects(renderer(fakePpt({ png: 3 })).render('x', { width: 1280 }), (e: unknown) => (e as RenderError).code === 'render-empty');
  const f = fakePpt({ hang: true, closeHangs: true });
  await assert.rejects(renderer(f).render('x', { width: 1280, timeoutMs: 1000 }), (e: unknown) => (e as RenderError).code === 'render-timeout');
  assert.equal(f.log.killed, 1);
});

const fakes = (png = 20) => ({ renderer: () => ({ render: async () => ({ bytes: new Uint8Array(png), mime: 'image/png' as const, heightPx: 10 }) }), images: () => ({ cmsAsset: async () => ({ bytes: new Uint8Array(4), width: 2, height: 2 }), resizeScreenshot: async () => ({ bytes: new Uint8Array(4), mime: 'image/jpeg' as const }) }) });
test('handler: validates input, caps output, never leaks error text', async () => {
  assert.equal((await handleRender({ op: 'render', html: '<p>x</p>', width: 1280 }, fakes())).ok, true);
  for (const bad of [null, {}, { op: 'x' }, { op: 'render', html: '', width: 1280 }, { op: 'render', html: 'x', width: 10 }, { op: 'render', html: 'x', width: 1280, deviceScaleFactor: 9 }, { op: 'image.cms', bytes: 5 }, { op: 'image.cms', bytes: '!!!' }]) assert.deepEqual(await handleRender(bad, fakes()), { ok: false, code: 'bad-request' });
  assert.deepEqual(await handleRender({ op: 'render', html: 'x', width: 1280 }, fakes(MAX_INVOKE_BYTES + 1)), { ok: false, code: 'render-too-large' });
  const logs: string[] = [];
  const boom = { renderer: () => ({ render: async () => { throw new Error('leak https://x/?k=SECRET'); } }), images: fakes().images, log: (c: string) => logs.push(c) };
  assert.deepEqual(await handleRender({ op: 'render', html: 'x', width: 1280 }, boom), { ok: false, code: 'failed' });
  assert.deepEqual(logs, ['failed']);
  const rej = { ...fakes(), images: () => ({ ...fakes().images(), resizeScreenshot: async () => { throw new ImageRejected('format'); } }) };
  assert.deepEqual(await handleRender({ op: 'image.resize', bytes: 'AAAA' }, rej), { ok: false, code: 'rejected', reason: 'format' });
});

type SharpMod = { default: (i: unknown, o?: unknown) => { jpeg(o?: unknown): { toBuffer(): Promise<Buffer> }; png(): { toBuffer(): Promise<Buffer> } } };
const sharpOk = await import('sharp').then(() => true, () => false);
test('sharp adapter (real sharp): CMS asset -> WebP, EXIF dropped, edge capped; rejects non-image / gif', { skip: !sharpOk && 'sharp native binary not loadable here' }, async () => {
  const sharp = ((await import('sharp')) as unknown as SharpMod).default;
  const p = createSharpProcessor();
  const big = await (sharp({ create: { width: 3000, height: 1000, channels: 3, background: '#336699' } } as never) as never as { jpeg(o: unknown): { toBuffer(): Promise<Buffer> } }).jpeg({ quality: 80 }).toBuffer();
  const r = await p.cmsAsset(big);
  assert.equal(r.width, 2560); assert.equal(r.height, 853);
  assert.equal(Buffer.from(r.bytes.subarray(8, 12)).toString(), 'WEBP');
  await assert.rejects(p.cmsAsset(new Uint8Array([1, 2, 3])), (e: unknown) => e instanceof ImageRejected && e.reason === 'format');
  await assert.rejects(p.cmsAsset(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2])), (e: unknown) => e instanceof ImageRejected && e.reason === 'unreadable'); // right magic, broken body
  await assert.rejects(p.cmsAsset(new Uint8Array(0)), (e: unknown) => e instanceof ImageRejected && e.reason === 'empty');
  const shot = await (sharp({ create: { width: 2560, height: 4000, channels: 3, background: '#fff' } } as never) as never as { png(): { toBuffer(): Promise<Buffer> } }).png().toBuffer();
  const s = await p.resizeScreenshot(shot);
  assert.equal(s.mime, 'image/jpeg'); assert.equal(s.bytes[0], 0xff);
});
test('sharp adapter: pixel / format rejections with a fake sharp (no native code)', async () => {
  const mk = (meta: object) => () => Promise.resolve(Object.assign((() => ({ metadata: async () => meta })) as never, { cache: () => undefined }));
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  await assert.rejects(createSharpProcessor({ loadSharp: mk({ format: 'gif', width: 1, height: 1 }) }).cmsAsset(PNG), (e: unknown) => (e as ImageRejected).reason === 'format');
  await assert.rejects(createSharpProcessor({ loadSharp: mk({ format: 'png', width: 9000, height: 9000 }) }).cmsAsset(PNG), (e: unknown) => (e as ImageRejected).reason === 'pixels');
  await assert.rejects(createSharpProcessor({ loadSharp: mk({}) }).cmsAsset(new Uint8Array(6 * 1024 * 1024)), (e: unknown) => (e as ImageRejected).reason === 'too-large');
});

test('cms client (D1): only keys travel; maps image-function results to ImageProcessor', async () => {
  const sent: any[] = [];
  const mk = (out: unknown, fe?: string) => lambdaCmsImages({ send: async (c: any) => { sent.push(JSON.parse(Buffer.from(c.input.Payload).toString())); return { Payload: Buffer.from(JSON.stringify(out)), ...(fe ? { FunctionError: fe } : {}) }; } } as never, 'image-fn');
  const req = { org: 'org-a', srcKey: 't/org-a/cms-uploads/p1/u1/up1', dstKey: 't/org-a/cms/p1/assets/up1/main.webp' };
  const ok = await mk({ ok: true, width: 3, height: 4, size: 9, contentHash: 'h' }).process(req);
  assert.deepEqual(ok, { width: 3, height: 4, size: 9, contentHash: 'h' });
  assert.deepEqual(sent[0], { op: 'image.cms', ...req }); // no bytes in the payload
  await assert.rejects(mk({ ok: false, code: 'rejected', reason: 'pixels' }).process(req), (e: unknown) => e instanceof ImageRejected && e.reason === 'pixels');
  await assert.rejects(mk({ ok: false, code: 'failed' }).process(req), /image-failed/);
  await assert.rejects(mk({}, 'Unhandled').process(req), /image-invoke-failed/);
});

// ---- image function core (D1) ----
const ORG = 'org-a'; const SRC = `t/${ORG}/cms-uploads/p1/u1/up1`; const DST = `t/${ORG}/cms/p1/assets/up1/main.webp`;
function imgWorld(o: { missing?: boolean; reject?: string; boom?: boolean } = {}) {
  const objs = new Map<string, { b: Uint8Array; c: string; tag?: string }>(); const orgs: string[] = []; const logs: string[] = [];
  if (!o.missing) objs.set(SRC, { b: new Uint8Array([1, 2, 3]), c: 'image/png' });
  const store = (org: string) => { orgs.push(org); return { get: async (k: string) => { const x = objs.get(k); return x ? { body: x.b, contentType: x.c } : null; }, put: async (k: string, b: Uint8Array, c: string, t?: string) => { objs.set(k, { b, c, tag: t }); } }; };
  const images = () => ({ cmsAsset: async () => { if (o.boom) throw new Error('leak https://x/?k=SECRET'); if (o.reject) throw new ImageRejected(o.reject); return { bytes: new Uint8Array([7, 7, 7, 7]), width: 2, height: 2 }; }, resizeScreenshot: async () => { throw new Error('unused'); } });
  return { objs, orgs, logs, deps: { images, store, log: (c: string) => logs.push(c) } };
}
test('image function: reads the staged key with the TENANT store of the event org, writes the asset untagged, returns metadata only', async () => {
  const w = imgWorld();
  const r = await handleImage({ op: 'image.cms', org: ORG, srcKey: SRC, dstKey: DST }, w.deps);
  assert.deepEqual(r, { ok: true, width: 2, height: 2, size: 4, contentHash: createHash('sha256').update(new Uint8Array([7, 7, 7, 7])).digest('hex') });
  assert.deepEqual([...w.objs.get(DST)!.b], [7, 7, 7, 7]); assert.equal(w.objs.get(DST)!.c, 'image/webp'); assert.equal(w.objs.get(DST)!.tag, undefined);
  assert.deepEqual(w.orgs, [ORG]);
});
test('image function: keys must be under t/{org}/ with the fixed shapes (no traversal, no other org, no other prefix); never leaks error text', async () => {
  for (const bad of [
    { srcKey: `t/org-b/cms-uploads/p1/u1/up1`, dstKey: DST }, { srcKey: SRC, dstKey: `t/org-b/cms/p1/assets/up1/main.webp` },
    { srcKey: `t/${ORG}/cms/p1/assets/up1/main.webp`, dstKey: DST }, { srcKey: SRC, dstKey: `t/${ORG}/cms-uploads/p1/u1/up1` },
    { srcKey: `t/${ORG}/cms-uploads/p1/../u1/up1`, dstKey: DST }, { srcKey: SRC, dstKey: `t/${ORG}/cms/p1/assets/../../x/main.webp` }, { srcKey: 5, dstKey: DST },
  ]) { const w = imgWorld(); assert.deepEqual(await handleImage({ op: 'image.cms', org: ORG, ...bad }, w.deps), { ok: false, code: 'bad-request' }); assert.equal(w.orgs.length, 0); }
  assert.deepEqual(await handleImage({ op: 'image.cms', org: 'ORG X', srcKey: SRC, dstKey: DST }, imgWorld().deps), { ok: false, code: 'bad-request' });
  assert.deepEqual(await handleImage({ op: 'image.resize', org: ORG, srcKey: SRC, dstKey: DST }, imgWorld().deps), { ok: false, code: 'bad-request' });
  assert.deepEqual(await handleImage(null, imgWorld().deps), { ok: false, code: 'bad-request' });
  const miss = imgWorld({ missing: true }); assert.deepEqual(await handleImage({ op: 'image.cms', org: ORG, srcKey: SRC, dstKey: DST }, miss.deps), { ok: false, code: 'not-found' });
  const rej = imgWorld({ reject: 'format' }); assert.deepEqual(await handleImage({ op: 'image.cms', org: ORG, srcKey: SRC, dstKey: DST }, rej.deps), { ok: false, code: 'rejected', reason: 'format' }); assert.equal(rej.objs.has(DST), false);
  const boom = imgWorld({ boom: true }); assert.deepEqual(await handleImage({ op: 'image.cms', org: ORG, srcKey: SRC, dstKey: DST }, boom.deps), { ok: false, code: 'failed' }); assert.deepEqual(boom.logs, ['failed']); assert.equal(boom.objs.has(DST), false);
});
test('render function no longer serves image.cms (it stays data-free: bytes in / bytes out only)', async () => {
  assert.deepEqual(await handleRender({ op: 'image.cms', bytes: 'AAAA' }, fakes()), { ok: false, code: 'bad-request' });
});

test('SEC-M3: magic bytes are checked BEFORE sharp: gif / svg / tiff / heif / avif / html / empty-ish never reach libvips', async () => {
  let loaded = 0;
  const p = createSharpProcessor({ loadSharp: async () => { loaded++; throw new Error('sharp must not be loaded'); } });
  const ascii = (t: string) => new Uint8Array(Buffer.from(t));
  const bad = [ascii('GIF89a......'), ascii('<svg xmlns="http://www.w3.org/2000/svg"/>'), new Uint8Array([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 0, 0, 0, 0]), ascii('\0\0\0\x18ftypheic....'), ascii('\0\0\0\x1cftypavif....'), ascii('<html>x</html>'), new Uint8Array([0xff, 0xd8])];
  for (const b of bad) await assert.rejects(p.cmsAsset(b), (e: unknown) => e instanceof ImageRejected && e.reason === 'format');
  assert.equal(loaded, 0);
});
test('SEC-M3: image function keeps NO tenant credential between invocations (fresh cache per call; one load within a call)', async () => {
  const { imageObjectsFor } = await import('../src/lambda/tenant-store.ts');
  process.env.CMS_BUCKET ??= 'b'; process.env.AWS_REGION ??= 'ap-northeast-1';
  let loads = 0;
  const load = async (org: string) => { loads++; return { accessKeyId: 'AKIAX', secretAccessKey: 's', sessionToken: 't', expiration: Date.now() + 3600_000, org } as never; };
  const inv1 = imageObjectsFor(load); // = one invocation
  const a = inv1('org-a'); await a.presignGet('t/org-a/k', 60); await a.presignGet('t/org-a/k', 60);
  assert.equal(loads, 1);
  const inv2 = imageObjectsFor(load);
  await inv2('org-a').presignGet('t/org-a/k', 60);
  assert.equal(loads, 2); // not served from a warm-container cache
});
