// ライブ提案 0.69.0: image2html（functions/src/present/image2html.ts・image2htmlPrompts.ts・flags.ts・cost.ts・afterHtml.ts の印）。
// 通信は全部 Stub（fetch・描画器・切り出しを注入）。本物の Gemini・Chromium・キーは使わない。functions/lib をビルドしてから node --test で動く
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const { createImage2HtmlGenerator, cropBox, IMAGE2HTML_RENDER_FREEZE } = req(join(libDir, 'present/image2html.js'));
const { buildImage2HtmlImagePrompt } = req(join(libDir, 'present/image2htmlPrompts.js'));
const { parsePresentDesignProvider, presentWorkerSecretNames } = req(join(libDir, 'present/flags.js'));
const { geminiImageWorstJpyPerCall, image2htmlWorstJpyPerCall, geminiWorstJpyPerCall } = req(join(libDir, 'present/cost.js'));
const { buildAfterHtml } = req(join(libDir, 'present/afterHtml.js'));
const { sanitizeStitchHtml } = req(join(libDir, 'present/stitchHtml.js'));

const KEY = 'test-gemini-key-not-real-0123456789';
const CANARY = 'CANARY-BODY-7f3a';
const PARAMS = { jpyPerUsd: 160, stitchJpyPerScreen: 50 };
const png = () => { const b = Buffer.alloc(32); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(100, 16); b.writeUInt32BE(200, 20); return new Uint8Array(b); };
const PNG_SHOT = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1, 2, 3, 4]);
const HTML = '<!DOCTYPE html><html><head><style>@keyframes up{from{opacity:0}to{opacity:1}}.a{animation:up .8s both;animation-timeline:view()}</style></head><body><h1 class="a">焼きたて</h1><img data-i2h-photo="1" alt="園"><img data-crop="0,0,500,500" alt="庭" width="600" height="400"><img data-crop="500,500,1000,1000" alt="部屋"></body></html>';
const BRIEF = { summary: '予約を増やす', goal: '予約', audience: '近所の人', mustKeep: ['営業時間'], impressions: ['上品'], colorPolicy: 'keep', brandColor: null, imagery: 'photo', density: 'rich', device: 'pc', sections: ['ヒーロー'], directions: ['a', 'b', 'c'] };
const INPUT = { index: 0, brief: BRIEF, outlineText: '焼きたて', deviceType: 'DESKTOP', client: { freeDesign: '【要望】明るい雰囲気で', photos: [{ kind: 'photo', usage: 'メイン' }] }, photoImages: [{ slot: 1, kind: 'photo', usage: 'メイン', mime: 'image/webp', bytes: WEBP }] };

const imgBody = () => JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'ok' }, { inlineData: { mimeType: 'image/png', data: Buffer.from(png()).toString('base64') } }] } }], usageMetadata: { promptTokenCount: 3000, candidatesTokenCount: 1120 } });
const htmlBody = () => JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '```html\n' + HTML + '\n```' }] } }], usageMetadata: { promptTokenCount: 6000, candidatesTokenCount: 9000 } });
function harness(o = {}) {
  const events = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    events.push({ ev: 'fetch', url, headers: init.headers, body });
    if (o.failImage && url.includes('gemini-3-pro-image')) return new Response(CANARY, { status: 500 });
    return new Response(url.includes('gemini-3-pro-image') ? imgBody() : htmlBody(), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const reserveUnit = async (n) => { events.push({ ev: 'reserve', n }); return o.refuseAt === n ? { ok: false, code: 'cap-run' } : { ok: true, reused: false }; };
  const rendered = [];
  const renderer = { async render(html) { rendered.push(html); return { bytes: PNG_SHOT, mime: 'image/png', heightPx: 900 }; } };
  const logs = [];
  const rec = (l) => (m, f) => logs.push({ l, m, f });
  const gen = createImage2HtmlGenerator({ apiKey: KEY, costParams: PARAMS, fetchImpl, renderer, logger: { info: rec('info'), warn: rec('warn'), error: rec('error') }, crop: async () => new Uint8Array(o.cropBytes ?? 800), compileCss: async () => '.a{color:red}', htmlBudgetBytes: o.htmlBudgetBytes, promptMaxChars: o.promptMaxChars });
  return { gen, events, rendered, logs, reserveUnit };
}

test('image2html: reserve precedes EACH external call (0 then 1), image model first, key only in header, client request at top', async () => {
  const h = harness();
  const out = await h.gen.generate(INPUT, { reserveUnit: h.reserveUnit });
  assert.equal(out.ok, true);
  assert.equal(out.units, 2);
  assert.deepEqual(h.events.map((e) => (e.ev === 'reserve' ? `r${e.n}` : e.url.includes('gemini-3-pro-image') ? 'img' : 'html')), ['r0', 'img', 'r1', 'html']);
  const [img, html] = h.events.filter((e) => e.ev === 'fetch');
  assert.ok(img.url.startsWith('https://generativelanguage.googleapis.com/') && !img.url.includes(KEY));
  assert.equal(img.headers['x-goog-api-key'], KEY);
  assert.deepEqual(img.body.generationConfig.imageConfig, { aspectRatio: '9:16', imageSize: '2K' });
  assert.deepEqual(img.body.generationConfig.responseModalities, ['TEXT', 'IMAGE']);
  assert.equal(html.body.generationConfig.thinkingConfig.thinkingLevel, 'low');
  assert.equal(html.body.generationConfig.maxOutputTokens, 48000);
  const text = img.body.contents[0].parts[0].text;
  assert.ok(text.startsWith('# いちばん大事: お客様の要望'), 'client request first');
  assert.ok(text.includes('明るい雰囲気で') && text.includes('データです'));
  assert.equal(img.body.contents[0].parts.length, 2, 'text + 1 client photo');
  assert.equal(html.body.contents[0].parts.length, 3, 'text + design + client photo');
});

test('image2html: crops embedded as data-i2h-crop; stored html has no freeze; render html freezes animation and shows client photo', async () => {
  const h = harness();
  const out = await h.gen.generate(INPUT, { reserveUnit: h.reserveUnit });
  assert.equal(out.ok, true);
  assert.equal((out.screen.html.match(/data-i2h-crop="1" src="data:image\/webp;base64,/g) ?? []).length, 2);
  assert.ok(!out.screen.html.includes('data-crop='));
  assert.ok(out.screen.html.includes('@keyframes up') && out.screen.html.includes('animation-timeline'));
  assert.ok(!out.screen.html.includes(IMAGE2HTML_RENDER_FREEZE));
  assert.ok(h.rendered[0].includes('animation:none!important') && h.rendered[0].includes('data:image/webp;base64,'));
  assert.ok(!h.rendered[0].includes('<script'));
});

test('image2html: reserve refused at call 1 → no HTML request; code from ledger', async () => {
  const h = harness({ refuseAt: 1 });
  const out = await h.gen.generate(INPUT, { reserveUnit: h.reserveUnit });
  assert.equal(out.ok, false);
  assert.equal(out.code, 'cap-run');
  assert.equal(h.events.filter((e) => e.ev === 'fetch').length, 1);
});

test('image2html: oversize prompt fails before reserve/fetch (prompt-oversize)', async () => {
  const h = harness({ promptMaxChars: 500 });
  const out = await h.gen.generate(INPUT, { reserveUnit: h.reserveUnit });
  assert.equal(out.ok, false);
  assert.equal(out.code, 'stitch-failed');
  assert.equal(out.sent, false);
  assert.equal(out.units, 0);
  assert.equal(h.events.length, 0, 'no reserve, no fetch');
  assert.ok(h.logs.some((l) => l.l === 'warn' && l.f?.step === 'prompt-oversize'));
});

test('image2html: HTTP 500 on image call → stitch-failed, no second reserve, logs carry no body/key', async () => {
  const h = harness({ failImage: true });
  const out = await h.gen.generate(INPUT, { reserveUnit: h.reserveUnit });
  assert.equal(out.ok, false);
  assert.equal(out.code, 'stitch-failed');
  assert.equal(out.httpStatus, 500);
  assert.equal(h.events.filter((e) => e.ev === 'reserve').length, 1);
  const dump = JSON.stringify(h.logs);
  assert.ok(!dump.includes(CANARY) && !dump.includes(KEY) && !dump.includes('焼きたて'));
});

test('image2html: html size budget → crops fall back to placehold.co slots (never over budget)', async () => {
  const h = harness({ htmlBudgetBytes: 2500, cropBytes: 5000 });
  const out = await h.gen.generate(INPUT, { reserveUnit: h.reserveUnit });
  assert.equal(out.ok, true);
  assert.ok(out.screen.html.includes('https://placehold.co/600x400'));
  assert.ok(Buffer.byteLength(out.screen.html, 'utf8') <= 300 * 1024);
});

test('afterHtml: keeps @keyframes/animation-timeline/hover, keeps server crops, maps data-i2h-photo to its own photo id, ignores forged crop marker', async () => {
  const crop = 'data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==';
  const safe = sanitizeStitchHtml('<!DOCTYPE html><html><head><style>@keyframes up{from{opacity:0}to{opacity:1}}.a{animation:up .8s both;animation-timeline:view()}.b:hover{transform:scale(1.05)}</style></head><body><h1 class="a">x</h1><img data-i2h-photo="1" class="b"><img data-i2h-crop="1" src="' + crop + '" alt="z"><img data-i2h-crop="1" src="https://evil.example/x.png"></body></html>');
  const r = await buildAfterHtml(safe, null, [{ id: 9001, role: 'photo', w: 800, h: 600, bytes: 5000 }, { id: 9002, role: 'photo', w: 800, h: 600, bytes: 5000 }], { compileCss: async () => '' });
  assert.equal(r.status, 'ok');
  assert.ok(/@keyframes up/.test(r.html) && /animation-timeline:view\(\)/.test(r.html) && /:hover/.test(r.html));
  assert.ok(r.html.includes('data-pimg="9001"'));
  assert.equal((r.html.match(/data-i2h-crop="1"/g) ?? []).length, 1);
  assert.ok(!r.html.includes('evil.example'));
  assert.equal(r.slots.crop, 1);
});

test('flags / cost: provider parse, Gemini secret bound for image2html, worst constants (image 20k in @$2 + 2k out @$120)', () => {
  assert.equal(parsePresentDesignProvider('image2html'), 'image2html');
  assert.equal(parsePresentDesignProvider(' IMAGE2HTML '), 'image2html');
  assert.equal(parsePresentDesignProvider('typo'), 'stitch');
  assert.ok(presentWorkerSecretNames({ PRESENT_AI_MODE: 'on', PRESENT_DESIGN_PROVIDER: 'image2html' }).includes('GEMINI_API_KEY'));
  assert.ok(!presentWorkerSecretNames({ PRESENT_AI_MODE: 'on', PRESENT_DESIGN_PROVIDER: 'stitch' }).includes('GEMINI_API_KEY'));
  assert.equal(geminiImageWorstJpyPerCall(PARAMS), Math.ceil(((20000 * 2 + 2000 * 120) / 1e6) * 160));
  assert.equal(image2htmlWorstJpyPerCall(0, PARAMS), geminiImageWorstJpyPerCall(PARAMS));
  assert.equal(image2htmlWorstJpyPerCall(1, PARAMS), geminiWorstJpyPerCall(PARAMS));
  assert.ok(cropBox('0,0,500,500', 100, 200) && cropBox('500,0,100,10', 100, 200) === null && cropBox('x', 1, 1) === null);
  assert.ok(buildImage2HtmlImagePrompt({ ...INPUT, client: null, photoImages: [] }).includes('自由記述・写真の指定なし'));
});
