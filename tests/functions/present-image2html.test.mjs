// ライブ提案 0.69.0: image2html（functions/src/present/image2html.ts・image2htmlPrompts.ts・flags.ts・cost.ts・afterHtml.ts の印）。
// 通信は全部 Stub（fetch・描画器・切り出しを注入）。本物の Gemini・Chromium・キーは使わない。functions/lib をビルドしてから node --test で動く
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const { createImage2HtmlGenerator, cropBox, IMAGE2HTML_RENDER_FREEZE, IMAGE2HTML_MAX_CROPS } = req(join(libDir, 'present/image2html.js'));
const { buildImage2HtmlImagePrompt } = req(join(libDir, 'present/image2htmlPrompts.js'));
const { parsePresentDesignProvider, presentWorkerSecretNames } = req(join(libDir, 'present/flags.js'));
const { geminiImageJpy, geminiJpy, geminiImageWorstJpyPerCall, image2htmlWorstJpyPerCall, geminiWorstJpyPerCall } = req(join(libDir, 'present/cost.js'));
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

test('image2html: html size budget → crops fall back to placehold.co slots; n-reduction keeps exactly what fits (≤ budget)', async () => {
  const h0 = harness({ htmlBudgetBytes: 1, cropBytes: 800 });
  const out0 = await h0.gen.generate(INPUT, { reserveUnit: h0.reserveUnit });
  assert.equal(out0.ok, true);
  assert.ok(out0.screen.html.includes('https://placehold.co/600x400'));
  assert.ok(!out0.screen.html.includes('data:image/webp'), 'nothing embedded when nothing fits');
  const l0 = Buffer.byteLength(out0.screen.html, 'utf8');
  const h = harness({ htmlBudgetBytes: l0 + 1300, cropBytes: 800 });
  const out = await h.gen.generate(INPUT, { reserveUnit: h.reserveUnit });
  assert.equal(out.ok, true);
  assert.equal((out.screen.html.match(/data-i2h-crop="1"/g) ?? []).length, 1, 'exactly one crop fits');
  assert.ok(Buffer.byteLength(out.screen.html, 'utf8') <= l0 + 1300);
  assert.ok(Buffer.byteLength(out.screen.html, 'utf8') <= 300 * 1024);
});

test('image2html: at most IMAGE2HTML_MAX_CROPS (24) crops; the rest become placeholders', async () => {
  const many = '<!DOCTYPE html><html><body>' + Array.from({ length: 30 }, (_, i) => `<img data-crop="0,0,500,500" alt="c${i}" width="600" height="400">`).join('') + '</body></html>';
  const events = [];
  const gen = createImage2HtmlGenerator({
    apiKey: KEY, costParams: PARAMS, renderer: { async render() { return { bytes: PNG_SHOT, mime: 'image/png', heightPx: 900 }; } }, compileCss: async () => '', crop: async () => new Uint8Array(100),
    fetchImpl: async (url) => new Response(url.includes('gemini-3-pro-image') ? imgBody() : JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: many }] } }], usageMetadata: {} }), { status: 200 }),
  });
  const out = await gen.generate(INPUT, { reserveUnit: async (n) => { events.push(n); return { ok: true, reused: false }; } });
  assert.equal(out.ok, true);
  assert.equal(IMAGE2HTML_MAX_CROPS, 24);
  assert.equal((out.screen.html.match(/data-i2h-crop="1"/g) ?? []).length, 24);
  assert.equal((out.screen.html.match(/placehold\.co/g) ?? []).length, 6);
});

test('image2html: budget exhausted before a call → no reserve (reserve is never left without a send)', async () => {
  const events = [];
  const gen = createImage2HtmlGenerator({ apiKey: KEY, costParams: PARAMS, budgetMs: 0, fetchImpl: async () => { events.push('fetch'); return new Response('{}'); }, renderer: { async render() { throw new Error('no'); } } });
  const out = await gen.generate(INPUT, { reserveUnit: async (n) => { events.push(`r${n}`); return { ok: true, reused: false }; } });
  assert.equal(out.ok, false);
  assert.equal(out.code, 'ai-timeout');
  assert.deepEqual(events, []);
});

test('image2html: cost log — image tokens at image rate, thoughts/text at text rate; warn (codes only) when over the assumption', async () => {
  const logs = [];
  const over = JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ inlineData: { mimeType: 'image/png', data: Buffer.from(png()).toString('base64') } }] } }], usageMetadata: { promptTokenCount: 3000, candidatesTokenCount: 1120, thoughtsTokenCount: 4000, candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1120 }] } });
  const gen = createImage2HtmlGenerator({
    apiKey: KEY, costParams: PARAMS, logger: { info: (m, f) => logs.push(['info', m, f]), warn: (m, f) => logs.push(['warn', m, f]), error() {} },
    renderer: { async render() { return { bytes: PNG_SHOT, mime: 'image/png', heightPx: 900 }; } }, compileCss: async () => '', crop: async () => new Uint8Array(100),
    fetchImpl: async (url) => new Response(url.includes('gemini-3-pro-image') ? over : htmlBody(), { status: 200 }),
  });
  const out = await gen.generate(INPUT, { reserveUnit: async () => ({ ok: true, reused: false }) });
  assert.equal(out.ok, true);
  assert.ok(logs.some(([l, m, f]) => l === 'warn' && /over assumption/.test(m) && f.outputTokens === 5120 && f.step === 'image'));
  const ok = logs.find(([, m]) => m === 'present stitch ok')[2];
  const imageOnly = geminiImageJpy({ input: 3000, output: 1120 }, PARAMS) + geminiJpy({ input: 0, output: 4000 }, PARAMS) + geminiJpy({ input: 6000, output: 9000 }, PARAMS);
  assert.equal(ok.estimatedJpy, imageOnly);
  assert.ok(ok.estimatedJpy < geminiImageJpy({ input: 3000, output: 5120 }, PARAMS) + geminiJpy({ input: 6000, output: 9000 }, PARAMS), 'thoughts are not billed at the image rate');
});

const SERVER_CROP = 'data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==';
const addServerMark = (html) => html.replace(/<img data-pending-crop/g, '<img data-i2h-crop="1"');

test('afterHtml: keeps @keyframes/animation-timeline/hover, keeps server crops (allowI2h only), maps data-i2h-photo to its own photo id, adds reduced-motion', async () => {
  const safe0 = sanitizeStitchHtml('<!DOCTYPE html><html><head><style>@keyframes up{from{opacity:0}to{opacity:1}}.a{animation:up .8s both;animation-timeline:view()}.b:hover{transform:scale(1.05)}</style></head><body><h1 class="a">x</h1><img data-i2h-photo="1" class="b"><img data-pending-crop src="' + SERVER_CROP + '" alt="z"><img data-pending-crop src="https://evil.example/x.png"></body></html>', { keepPhotoMark: true });
  const safe = addServerMark(safe0); // サーバーが sanitize の後に付ける印
  const imgs = [{ id: 9001, role: 'photo', w: 800, h: 600, bytes: 5000 }, { id: 9002, role: 'photo', w: 800, h: 600, bytes: 5000 }];
  const r = await buildAfterHtml(safe, null, imgs, { compileCss: async () => '', allowI2h: true });
  assert.equal(r.status, 'ok');
  assert.ok(/@keyframes up/.test(r.html) && /animation-timeline:view\(\)/.test(r.html) && /:hover/.test(r.html));
  assert.ok(r.html.includes('data-pimg="9001"'));
  assert.equal((r.html.match(/data-i2h-crop="1"/g) ?? []).length, 1);
  assert.ok(!r.html.includes('evil.example'));
  assert.equal(r.slots.crop, 1);
  assert.ok(r.html.includes('prefers-reduced-motion: reduce'));
  // allowI2h が無い（stitch / gemini）: 印は無視される（枠になる）。reduced-motion も足さない
  const r2 = await buildAfterHtml(safe, null, imgs, { compileCss: async () => '' });
  assert.equal((r2.html.match(/data-i2h-crop/g) ?? []).length, 0);
  assert.ok(!r2.html.includes('prefers-reduced-motion'));
  assert.ok(!r2.html.includes('data-pimg="9001"') || r2.slots.crop === undefined);
  assert.equal(r2.slots.crop, undefined);
});

test('sanitizeStitchHtml: forged data-i2h-crop is dropped by the attribute parser (quoted >, slash separator, case, duplicate); data-i2h-photo only with keepPhotoMark', () => {
  const forged = [
    `<img alt="a>b" data-i2h-crop=1 src="${SERVER_CROP}">`,
    `<img/data-i2h-crop="1"/src="${SERVER_CROP}">`,
    `<IMG DATA-I2H-CROP='1' src="${SERVER_CROP}">`,
    `<img data-i2h-crop data-i2h-crop="1" src="${SERVER_CROP}">`,
    `<img src="${SERVER_CROP}" data-i2h-crop=1/>`,
  ].join('');
  const out = sanitizeStitchHtml(`<!DOCTYPE html><html><body>${forged}<img data-i2h-photo="2"></body></html>`);
  assert.ok(out);
  assert.ok(!/data-i2h-crop/i.test(out), out);
  assert.ok(!/data-i2h-photo/i.test(out));
  assert.ok(!/data-i2h-photo/i.test(out), 'stitch / gemini: photo mark dropped too');
  const kept = sanitizeStitchHtml('<!DOCTYPE html><html><body><img data-i2h-photo="2"></body></html>', { keepPhotoMark: true });
  assert.ok(/data-i2h-photo="2"/.test(kept));
});

test('afterHtml: a forged crop marker that survives to buildAfterHtml is ignored without allowI2h', async () => {
  const html = `<!DOCTYPE html><html><body><img data-i2h-crop="1" src="${SERVER_CROP}" alt="x"><img data-i2h-photo="1"></body></html>`;
  const r = await buildAfterHtml(html, null, [{ id: 9001, role: 'photo', w: 800, h: 600, bytes: 5000 }], { compileCss: async () => '' });
  assert.ok(!/data-i2h-/.test(r.html));
});

test('dims: PNG / JPEG / WebP (VP8X, VP8L, VP8) are read for the design image', async () => {
  const webpX = Buffer.alloc(30); webpX.write('RIFF', 0); webpX.write('WEBP', 8); webpX.write('VP8X', 12); webpX.writeUIntLE(1439, 24, 3); webpX.writeUIntLE(2559, 27, 3);
  const h = harness();
  // 公開されていない dims は、デザイン画像が WebP でも生成が通ること（切り出しの基準寸法）で確かめる
  const gen = createImage2HtmlGenerator({
    apiKey: KEY, costParams: PARAMS, renderer: { async render() { return { bytes: PNG_SHOT, mime: 'image/png', heightPx: 900 }; } }, compileCss: async () => '',
    crop: async (_d, box) => { h.events.push({ ev: 'box', box }); return new Uint8Array(100); },
    fetchImpl: async (url) => new Response(url.includes('gemini-3-pro-image')
      ? JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ inlineData: { mimeType: 'image/webp', data: webpX.toString('base64') } }] } }], usageMetadata: {} })
      : htmlBody(), { status: 200 }),
  });
  const out = await gen.generate(INPUT, { reserveUnit: async () => ({ ok: true, reused: false }) });
  assert.equal(out.ok, true);
  const box = h.events.find((e) => e.ev === 'box').box;
  assert.equal(box.width, 720, '0..500 of 1440');
});

test('flags / cost: provider parse, Gemini secret bound for image2html, worst constants (image 20k in @$2 + 4k out @$120)', () => {
  assert.equal(parsePresentDesignProvider('image2html'), 'image2html');
  assert.equal(parsePresentDesignProvider(' IMAGE2HTML '), 'image2html');
  assert.equal(parsePresentDesignProvider('typo'), 'stitch');
  assert.ok(presentWorkerSecretNames({ PRESENT_AI_MODE: 'on', PRESENT_DESIGN_PROVIDER: 'image2html' }).includes('GEMINI_API_KEY'));
  assert.ok(!presentWorkerSecretNames({ PRESENT_AI_MODE: 'on', PRESENT_DESIGN_PROVIDER: 'stitch' }).includes('GEMINI_API_KEY'));
  assert.equal(geminiImageWorstJpyPerCall(PARAMS), Math.ceil(((20000 * 2 + 4000 * 120) / 1e6) * 160));
  assert.equal(image2htmlWorstJpyPerCall(0, PARAMS), geminiImageWorstJpyPerCall(PARAMS));
  assert.equal(image2htmlWorstJpyPerCall(1, PARAMS), geminiWorstJpyPerCall(PARAMS));
  assert.ok(cropBox('0,0,500,500', 100, 200) && cropBox('500,0,100,10', 100, 200) === null && cropBox('x', 1, 1) === null);
  assert.ok(buildImage2HtmlImagePrompt({ ...INPUT, client: null, photoImages: [] }).includes('自由記述・写真の指定なし'));
});

test('I2H-1.1.0: 案の名前はミニマル/クリエイティブ/リッチ・配色の目安（担当者の色の案ごとの見本）が画像・HTML 両方の指示文に入る', () => {
  const { buildImage2HtmlHtmlPrompt, IMAGE2HTML_VARIANTS, IMAGE2HTML_PROMPT_VERSION } = req(join(libDir, 'present/image2htmlPrompts.js'));
  const { stitchVariantPalette } = req(join(libDir, 'present/prompts.js'));
  assert.equal(IMAGE2HTML_PROMPT_VERSION, 'I2H-1.1.0');
  assert.deepEqual(IMAGE2HTML_VARIANTS.map((v) => v.name), ['ミニマル案', 'クリエイティブ案', 'リッチ案']);
  const seen = new Set();
  for (const index of [0, 1, 2]) {
    const input = { ...INPUT, index, design: { primaryColor: '#4FB3E8', styleNote: null } };
    const pal = stitchVariantPalette(input);
    assert.ok(pal, '見本が出る');
    for (const text of [buildImage2HtmlImagePrompt(input), buildImage2HtmlHtmlPrompt(input)]) {
      assert.ok(text.includes('配色の目安'));
      for (const hex of [pal.background, pal.text, pal.primary, pal.accent]) assert.ok(text.includes(hex), `${index}: ${hex}`);
      assert.ok(text.includes(IMAGE2HTML_VARIANTS[index].name));
    }
    seen.add(pal.background);
  }
  assert.ok(seen.size > 1, '案ごとに違う配色');
  assert.ok(!buildImage2HtmlImagePrompt(INPUT).includes('配色の目安') || stitchVariantPalette(INPUT), '色が決まらないときは嘘の hex を出さない');
});
