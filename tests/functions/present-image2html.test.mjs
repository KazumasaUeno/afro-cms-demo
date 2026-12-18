// ライブ提案 0.69.0: image2html（functions/src/present/image2html.ts・image2htmlPrompts.ts・flags.ts・cost.ts・afterHtml.ts の印）。
// 通信は全部 Stub（fetch・描画器・切り出しを注入）。本物の Gemini・Chromium・キーは使わない。functions/lib をビルドしてから node --test で動く
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const { createImage2HtmlGenerator, cropBox, nearestAspect, IMAGE2HTML_RENDER_FREEZE, IMAGE2HTML_MAX_CROPS } = req(join(libDir, 'present/image2html.js'));
const { buildImage2HtmlImagePrompt } = req(join(libDir, 'present/image2htmlPrompts.js'));
const { parsePresentDesignProvider, presentWorkerSecretNames } = req(join(libDir, 'present/flags.js'));
const { geminiImageJpy, geminiJpy, geminiImageWorstJpyPerCall, image2htmlWorstJpyPerCall, geminiFlashImageWorstJpyPerCall, geminiFlashImageJpy, geminiWorstJpyPerCall } = req(join(libDir, 'present/cost.js'));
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
const REGEN_PNG = (() => { const b = Buffer.alloc(32); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(1024, 16); b.writeUInt32BE(768, 20); return new Uint8Array(b); })();
const regenBody = () => JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ inlineData: { mimeType: 'image/png', data: Buffer.from(REGEN_PNG).toString('base64') } }] } }], usageMetadata: { promptTokenCount: 600, candidatesTokenCount: 1680, candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1680 }] } });
function harness(o = {}) {
  const events = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    events.push({ ev: 'fetch', url, headers: init.headers, body });
    if (o.failImage && url.includes('gemini-3-pro-image')) return new Response(CANARY, { status: 500 });
    if (url.includes('gemini-3.1-flash-image')) {
      if (o.failRegen) return new Response(CANARY, { status: 500 });
      return new Response(regenBody(), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(url.includes('gemini-3-pro-image') ? imgBody() : (o.htmlBody ?? htmlBody)(), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const reserveUnit = async (n) => { events.push({ ev: 'reserve', n }); return o.refuseAt === n ? { ok: false, code: 'cap-run' } : { ok: true, reused: false }; };
  const rendered = [];
  const renderer = { async render(html) { rendered.push(html); return { bytes: PNG_SHOT, mime: 'image/png', heightPx: 900 }; } };
  const logs = [];
  const rec = (l) => (m, f) => logs.push({ l, m, f });
  const cropCalls = [];
  const gen = createImage2HtmlGenerator({ apiKey: KEY, costParams: PARAMS, fetchImpl, renderer, logger: { info: rec('info'), warn: rec('warn'), error: rec('error') }, crop: async (src, box, opt) => { cropCalls.push({ src, box, opt }); return new Uint8Array(o.cropBytes ?? 800); }, chromaKey: o.chromaKey, regenMinSidePx: o.regenMinSidePx ?? 0, compileCss: async () => '.a{color:red}', htmlBudgetBytes: o.htmlBudgetBytes, promptMaxChars: o.promptMaxChars, budgetMs: o.budgetMs });
  return { gen, events, rendered, logs, reserveUnit, cropCalls };
}

test('image2html: reserve precedes EACH external call (0 then 1), image model first, key only in header, client request at top', async () => {
  const h = harness();
  const out = await h.gen.generate(INPUT, { reserveUnit: h.reserveUnit });
  assert.equal(out.ok, true);
  assert.equal(out.units, 4, '画像 + HTML + 写真の作り直し 2 枚');
  const seq = h.events.map((e) => (e.ev === 'reserve' ? `r${e.n}` : e.url.includes('gemini-3-pro-image') ? 'img' : e.url.includes('gemini-3.1-flash-image') ? 'regen' : 'html'));
  assert.deepEqual(seq.slice(0, 4), ['r0', 'img', 'r1', 'html']);
  // 作り直しは外部呼び出しごとに予約（番号 2・3）が先。予約の数 = 送信の数
  assert.deepEqual(seq.slice(4).filter((x) => /^r\d$/.test(x)).sort(), ['r2', 'r3']);
  assert.equal(seq.slice(4).filter((x) => x === 'regen').length, 2);
  assert.ok(seq.indexOf('r2') < seq.indexOf('regen') && seq.indexOf('r3') < seq.lastIndexOf('regen'));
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
    fetchImpl: async (url) => (url.includes('flash-image') ? new Response('x', { status: 500 }) : new Response(url.includes('gemini-3-pro-image') ? imgBody() : JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: many }] } }], usageMetadata: {} }), { status: 200 })),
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
    fetchImpl: async (url) => (url.includes('flash-image') ? new Response('x', { status: 500 }) : new Response(url.includes('gemini-3-pro-image') ? over : htmlBody(), { status: 200 })),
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

test('flags / cost: provider parse, Gemini secret bound for image2html, worst constants (image 30k in @$2 + 4k out @$120; regen flash 2k in @$0.5 + 2,520 out @$60)', () => {
  assert.equal(parsePresentDesignProvider('image2html'), 'image2html');
  assert.equal(parsePresentDesignProvider(' IMAGE2HTML '), 'image2html');
  assert.equal(parsePresentDesignProvider('typo'), 'stitch');
  assert.ok(presentWorkerSecretNames({ PRESENT_AI_MODE: 'on', PRESENT_DESIGN_PROVIDER: 'image2html' }).includes('GEMINI_API_KEY'));
  assert.ok(!presentWorkerSecretNames({ PRESENT_AI_MODE: 'on', PRESENT_DESIGN_PROVIDER: 'stitch' }).includes('GEMINI_API_KEY'));
  assert.equal(geminiImageWorstJpyPerCall(PARAMS), Math.ceil(((30000 * 2 + 4000 * 120) / 1e6) * 160));
  assert.equal(image2htmlWorstJpyPerCall(0, PARAMS), geminiImageWorstJpyPerCall(PARAMS));
  assert.equal(image2htmlWorstJpyPerCall(1, PARAMS), geminiWorstJpyPerCall(PARAMS));
  const flashWorst = Math.ceil(((2000 * 0.5 + 2520 * 60) / 1e6) * 160);
  assert.equal(geminiFlashImageWorstJpyPerCall(PARAMS), flashWorst);
  for (const n of [2, 3, 4, 5, 6, 7]) assert.equal(image2htmlWorstJpyPerCall(n, PARAMS), flashWorst, `call ${n}`);
  assert.ok(cropBox('0,0,500,500', 100, 200) && cropBox('500,0,100,10', 100, 200) === null && cropBox('x', 1, 1) === null);
  assert.ok(buildImage2HtmlImagePrompt({ ...INPUT, client: null, photoImages: [] }).includes('自由記述・写真の指定なし'));
});

const SITE = (id, role = 'photo') => ({ id, role, w: 800, h: 600, mime: 'image/webp', bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, id, 2, 3, 4]) });

test('I2H-2.1.0: 要望が一番上・3 案の役割・1 行の回答（「（明るく）」なし）・配色の目安なし・暗い方向なし', () => {
  const { buildImage2HtmlHtmlPrompt, IMAGE2HTML_VARIANTS, IMAGE2HTML_PROMPT_VERSION } = req(join(libDir, 'present/image2htmlPrompts.js'));
  assert.equal(IMAGE2HTML_PROMPT_VERSION, 'I2H-2.3.0', '12-17 背景の文字の二重を消す。0.71.0: 2 段目に改善ポイントの印の節を足した（下の I2H-2.1.0 のテスト）。2.0.0 の他の文は変えていない');
  assert.deepEqual(IMAGE2HTML_VARIANTS.map((v) => v.name), ['ミニマル案', 'クリエイティブ案', 'リッチ案']);
  for (const index of [0, 1, 2]) {
    const input = { ...INPUT, index, design: { primaryColor: '#4FB3E8', styleNote: null }, outlineText: '焼きたて\n再生\n停止\nミュート\n本日のパン' };
    for (const text of [buildImage2HtmlImagePrompt(input), buildImage2HtmlHtmlPrompt(input)]) {
      assert.ok(text.startsWith('# いちばん大事: お客様の要望'), 'client request first');
      assert.ok(text.includes(IMAGE2HTML_VARIANTS[index].image) && text.includes(`案${index + 1}: ${IMAGE2HTML_VARIANTS[index].name}`));
      // 回答は 1 行。色に「（明るく）」を付けない
      const ans = text.split('\n').filter((l) => l.includes('メインの色'));
      assert.equal(ans.length, 1);
      assert.ok(ans[0].includes('目的 予約') && ans[0].includes('見る人 近所の人') && ans[0].includes('印象 上品') && ans[0].includes('メインの色 #4FB3E8'));
      assert.ok(!text.includes('明るく）') && !text.includes('配色の目安') && !text.includes('暗い') && !text.includes('ダーク'));
      assert.ok(!text.includes('Mood') && !text.includes('Palette'));
      // 操作ラベル（動画の再生ボタンなど）はサイトの文章から外す
      assert.ok(text.includes('<content>焼きたて\n本日のパン</content>'));
    }
  }
  assert.ok(buildImage2HtmlHtmlPrompt({ ...INPUT, index: 2 }).includes('JavaScript'), 'リッチ案も CSS だけ');
  // 忠実度（全案）: デザインをそのまま維持・動きはレイアウトを変えない・サイトの写真が合わない所は描く
  for (const index of [0, 1, 2]) {
    const t = buildImage2HtmlHtmlPrompt({ ...INPUT, index });
    assert.ok(t.includes('そのまま維持する（最優先') && t.includes('動きのためにレイアウト'));
    assert.ok(buildImage2HtmlImagePrompt({ ...INPUT, index, siteImages: [SITE(3)] }).includes('新しい自然な実写風の写真'));
  }
  // 動きの量: リッチは大きい動きの技法と最低数・案1 は最小・案2 は中程度
  const rich = buildImage2HtmlHtmlPrompt({ ...INPUT, index: 2 });
  for (const k of ['最低 6 つ', 'ファーストビューの入場演出', 'translate 40〜80px', '600〜1200ms', 'Ken Burns', 'infinite', 'animation-timeline: view()', '視差', ':hover', 'marquee', 'クロスフェード', '連続して動く', 'JavaScript は使わない']) assert.ok(rich.includes(k), k);
  assert.ok(buildImage2HtmlHtmlPrompt({ ...INPUT, index: 0 }).includes('動きは最小限') && !buildImage2HtmlHtmlPrompt({ ...INPUT, index: 0 }).includes('Ken Burns'));
  assert.ok(buildImage2HtmlHtmlPrompt({ ...INPUT, index: 1 }).includes('動く要素は 3〜4 つ'));
  assert.deepEqual([...req(join(libDir, 'present/image2htmlPrompts.js')).IMAGE2HTML_THINKING_LEVELS], ['low', 'low', 'low']);
  // 色が無ければ色は書かない
  assert.ok(!buildImage2HtmlImagePrompt(INPUT).includes('メインの色'));
});

test('I2H-2.0.0: サイトの文章の操作ラベル除去（行まるごと・文中の空白区切り。文中の語は残す）', () => {
  const { cleanSiteText } = req(join(libDir, 'present/image2htmlPrompts.js'));
  assert.equal(cleanSiteText('採用情報\n再生\n一時停止\nミュート解除\n全画面表示\nPlay\n再生 停止 医療の再生を支える'), '採用情報\n医療の再生を支える');
  assert.equal(cleanSiteText('動画 再生 | ミュート ・ 全画面'), '動画 |  ・'.replace(/\s{2,}/g, ' '));
});

test('I2H-2.1.0: 事実の行（要素ごと置かない・空欄を描かない）・新設は今のサイトの行なし・作風を揃える・押せる CSS スライド', () => {
  const { buildImage2HtmlHtmlPrompt } = req(join(libDir, 'present/image2htmlPrompts.js'));
  const FACT = '入力に無い項目はその要素ごと置かない。「[URL]」「[会社名]」「〇〇」のような空欄・仮の文字';
  const NEW_PHOTO = '- お客様のロゴは作り直さずそのままヘッダーに置き、お客様の写真は必ず使う。足りない所は新しい写真を描く。';
  const RENEWAL_PHOTO = '- お客様のロゴ・写真は必ず使う。今のサイトのロゴはそのまま（作り直さず）ヘッダーに置く。';
  const renewal = { ...INPUT, siteImages: [SITE(3, 'logo'), SITE(5)] };
  const fresh = { ...INPUT, newSite: { siteType: 'store' } };
  const freshNoPhoto = { ...fresh, client: null, photoImages: [] };
  const renewalSiteOnly = { ...renewal, client: null, photoImages: [] };
  for (const index of [0, 1, 2]) {
    for (const input of [renewal, fresh, freshNoPhoto, renewalSiteOnly]) {
      const img = buildImage2HtmlImagePrompt({ ...input, index });
      const html = buildImage2HtmlHtmlPrompt({ ...input, index });
      // a) 事実の行は新しい文（旧「項目名だけにする」は出ない）。HTML は「画像に描かれていても書かない。」を続ける
      for (const t of [img, html]) assert.ok(t.includes(FACT) && t.includes('URL・料金・実績の数字・年号・会社名') && !t.includes('項目名だけ'), 'fact rule');
      assert.ok(html.includes('（動画の再生枠など）も描かない・書かない。画像に描かれていても書かない。'));
      // d) スライド（HTML だけ・全案）。「動きは CSS だけで書く」の行より前
      assert.ok(html.includes('自動で切り替わるスライド') && html.includes('<input type="radio" name="kv" id="kv-1" class="sr-only">') && html.includes('<label for="kv-n">') && html.includes(':checked') && html.includes('prefers-reduced-motion: reduce では止めて 1 枚目だけ'));
      assert.ok(html.indexOf('自動で切り替わるスライド') < html.indexOf('- 動きは CSS だけで書く'));
      assert.ok(!img.includes('自動で切り替わるスライド'), 'image prompt has no slide line');
      // c) 作風の行は事実の行の直後（画像だけ）
      const lines = img.split('\n');
      const fi = lines.findIndex((l) => l.includes(FACT));
      assert.ok(lines[fi + 1].includes('作風（実写・CG・イラストのどれか）と色調'), 'tone after fact');
      assert.ok(!html.includes('作風（実写・CG'));
    }
  }
  // b) 新設: 今のサイトの文は出ない・NEW_PHOTO_LINE。添付なしは写真を積極的に使う行のまま
  const fi = buildImage2HtmlImagePrompt(fresh);
  for (const input of [fresh, freshNoPhoto]) for (const index of [0, 1, 2]) assert.ok(!buildImage2HtmlHtmlPrompt({ ...input, index }).includes('今のサイト'), 'new site html: no current-site wording');
  const rh = buildImage2HtmlHtmlPrompt(renewal);
  assert.ok(rh.includes('（新しく描かれた写真。今のサイトの写真が合わなかった場所を含む）'), 'renewal crop line unchanged');
  // スライドの例外（素のスタイルで 1 枚目を表示・radio は最初 checked なし）と、素のスタイルの規則の範囲
  assert.ok(rh.includes('例外: スライドは素のスタイルで 1 枚目を表示（opacity:1）、2 枚目以降を opacity:0') && rh.includes('radio は最初どれも checked にしない') && rh.includes('- （スライドを除き）動かさない素のスタイルを最終の見え方にする'));
  assert.ok(fi.includes(NEW_PHOTO) && !fi.includes('今のサイト'), 'new site: no current-site line');
  assert.ok(fi.includes('添付のお客様の写真の作風'));
  const fn = buildImage2HtmlImagePrompt(freshNoPhoto);
  assert.ok(!fn.includes(NEW_PHOTO) && !fn.includes('今のサイト') && fn.includes('写真を積極的に使う') && fn.includes('- 写真・図版の作風（実写・CG・イラストのどれか）と色調を 1 ページの中で揃える。'));
  // リニューアル: 写真の行は I2H-2.0.0 のまま。作風の参照はお客様の写真・今のサイトの写真
  const ri = buildImage2HtmlImagePrompt(renewal);
  assert.ok(ri.includes(RENEWAL_PHOTO) && ri.includes('全部を今のサイトの画像で埋めようとせず') && !ri.includes(NEW_PHOTO));
  assert.ok(ri.includes('添付のお客様の写真・今のサイトの写真の作風'));
  assert.ok(buildImage2HtmlImagePrompt(renewalSiteOnly).includes('添付の今のサイトの写真の作風') && !buildImage2HtmlImagePrompt(renewalSiteOnly).includes('お客様の写真の作風'));
  // リニューアル・添付なし（Before の画像が取れなかった）
  const rn = buildImage2HtmlImagePrompt({ ...INPUT, client: null, photoImages: [] });
  assert.ok(rn.includes('写真を積極的に使う') && rn.includes('と色調を 1 ページの中で揃える。'));
});

const SITE_HTML = '<!DOCTYPE html><html><body><img data-i2h-photo="s3" alt="ロゴ"><img data-i2h-photo="s5" alt="園庭"><img data-i2h-photo="1" alt="お客様"></body></html>';

test('0.70.0 サイトの画像: 画像 AI・HTML AI の両方へ添付（お客様の写真 → サイトの画像の順）。HTML は s{ID} で参照・描画は実画像', async () => {
  const { buildImage2HtmlHtmlPrompt } = req(join(libDir, 'present/image2htmlPrompts.js'));
  const h = harness({ htmlBody: () => JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: SITE_HTML }] } }], usageMetadata: { promptTokenCount: 6000, candidatesTokenCount: 900 } }) });
  const input = { ...INPUT, siteImages: [SITE(3, 'logo'), SITE(5)] };
  const out = await h.gen.generate(input, { reserveUnit: h.reserveUnit });
  assert.equal(out.ok, true);
  assert.equal(out.units, 2, 'data-crop が無ければ作り直しは呼ばない');
  const [img, html] = h.events.filter((e) => e.ev === 'fetch');
  assert.equal(img.body.contents[0].parts.length, 1 + 1 + 2, 'text + client photo + 2 site images');
  assert.equal(html.body.contents[0].parts.length, 1 + 1 + 1 + 2, 'text + design + client photo + 2 site images');
  const parts = html.body.contents[0].parts;
  assert.equal(parts[3].inlineData.data, Buffer.from(SITE(3).bytes).toString('base64'), '3 番目の添付 = サイトのロゴ（ID 3）');
  const text = parts[0].text;
  assert.ok(text.includes('data-i2h-photo="s3"') && text.includes('data-i2h-photo="s5"') && text.includes('data-i2h-photo="1"'));
  assert.ok(text.includes('添付の2枚目') && text.includes('添付の3枚目') && text.includes('添付の4枚目'));
  assert.ok(buildImage2HtmlImagePrompt(input).includes('今のサイトのロゴ'));
  assert.ok(out.screen.html.includes('data-i2h-photo="s3"') && !/data-i2h-photo="s3"[^>]*src=/.test(out.screen.html), 'HTML に画像は埋め込まない');
  const shot = h.rendered[0];
  assert.ok(shot.includes(Buffer.from(SITE(5).bytes).toString('base64')) && shot.includes(Buffer.from(SITE(3).bytes).toString('base64')), '描画は実画像');
  // afterHtml: s{ID} → Before の ID（data-pimg）。目録に無い・お客様の ID 帯は枠にならない
  const imgs = [{ id: 3, role: 'logo', w: 300, h: 100, bytes: 5000 }, { id: 5, role: 'photo', w: 800, h: 600, bytes: 5000 }, { id: 9001, role: 'photo', w: 800, h: 600, bytes: 5000 }];
  const r = await buildAfterHtml(out.screen.html, null, imgs, { compileCss: async () => '', allowI2h: true });
  assert.equal(r.status, 'ok');
  assert.ok(r.html.includes('data-pimg="3"') && r.html.includes('data-pimg="5"') && r.html.includes('data-pimg="9001"'));
  const bad = await buildAfterHtml('<html><body><img data-i2h-photo="s77"><img data-i2h-photo="s9001"></body></html>', null, imgs, { compileCss: async () => '', allowI2h: true });
  assert.ok(!bad.html.includes('data-pimg="77"'), 's77 は目録に無い＝その ID の枠にならない');
  assert.equal((bad.html.match(/data-pimg="9001"/g) ?? []).length, 1, 's9001 は s では指せない＝ 9001 は通常の割り当て（次の写真）で 1 回だけ');
  // 新設は Before が無いのでサイトの画像は添付しない（念のため）
  const h2 = harness();
  await h2.gen.generate({ ...INPUT, newSite: { siteType: 'corporate' }, siteImages: [SITE(3)] }, { reserveUnit: h2.reserveUnit });
  assert.equal(h2.events.find((e) => e.ev === 'fetch').body.contents[0].parts.length, 2);
  assert.ok(!buildImage2HtmlHtmlPrompt({ ...INPUT, newSite: { siteType: 'corporate' }, siteImages: [SITE(3)] }).includes('s3'));
});

test('0.70.0 写真の作り直し: 外部呼び出しごとに予約（2 から）・参照は切り出し・大きい順で先頭だけ 2K・縦横比は枠に最も近い・作り直した画像から縮める', async () => {
  const h = harness();
  const out = await h.gen.generate(INPUT, { reserveUnit: h.reserveUnit });
  assert.equal(out.ok, true);
  const regens = h.events.filter((e) => e.ev === 'fetch' && e.url.includes('gemini-3.1-flash-image'));
  assert.equal(regens.length, 2);
  const sizes = regens.map((r) => r.body.generationConfig.imageConfig.imageSize).sort();
  assert.deepEqual(sizes, ['1K', '2K']);
  // 枠は 100x200 のデザイン画像の 500x500（幅 50・高さ 100 の画素 = 1:2）→ 最も近いのは 9:16
  assert.ok(regens.every((r) => r.body.generationConfig.imageConfig.aspectRatio === '9:16'));
  const p = regens[0].body.contents[0].parts;
  assert.equal(p.length, 2);
  assert.ok(p[0].text.includes('文字・ボタン・ロゴ') && p[1].inlineData.mimeType === 'image/webp');
  assert.equal(nearestAspect(1000, 1000), '1:1');
  assert.equal(nearestAspect(1000, 562), '16:9');
  // 作り直した画像（1024x768）が縮めの元になる
  assert.ok(h.cropCalls.some((c) => c.box.width === 1024 && c.box.height === 768 && c.box.left === 0));
  assert.equal(out.screen.html.match(/data-i2h-crop="1"/g).length, 2);
  const ok = h.logs.find((l) => l.m === 'present stitch ok').f;
  assert.equal(ok.regenTried, 2);
  assert.equal(ok.regenOk, 2);
  // 費用: 画像（3000 in / 1120 out）+ HTML + 作り直し 2 回（flash の単価）
  assert.equal(ok.estimatedJpy, geminiImageJpy({ input: 3000, output: 1120 }, PARAMS) + geminiJpy({ input: 6000, output: 9000 }, PARAMS) + 2 * geminiFlashImageJpy({ input: 600, output: 1680 }, PARAMS));
});

test('0.70.0 写真の作り直し: 失敗（HTTP 500・予約できない）は切り出しのまま・案は失敗にしない・ログに本文を出さない', async () => {
  const h = harness({ failRegen: true });
  const out = await h.gen.generate(INPUT, { reserveUnit: h.reserveUnit });
  assert.equal(out.ok, true);
  assert.equal((out.screen.html.match(/data-i2h-crop="1"/g) ?? []).length, 2, '切り出しで埋まる');
  assert.ok(h.logs.some((l) => l.l === 'warn' && /regen skipped/.test(l.m)));
  assert.ok(!JSON.stringify(h.logs).includes(CANARY));
  assert.equal(h.logs.find((l) => l.m === 'present stitch ok').f.regenOk, 0);
  // 予約が通らない（cap）: 送らない
  const h2 = harness();
  const out2 = await h2.gen.generate(INPUT, { reserveUnit: async (n) => { h2.events.push({ ev: 'reserve', n }); return n >= 2 ? { ok: false, code: 'cap-month' } : { ok: true, reused: false }; } });
  assert.equal(out2.ok, true);
  assert.equal(h2.events.filter((e) => e.ev === 'fetch' && e.url.includes('flash-image')).length, 0, '予約できなければ送らない');
  assert.equal(out2.units, 2);
});

test('0.70.0 写真の作り直し: 1 案 最大 6 枚（予約も 6 回まで・番号 2〜7）。7 枚目以降は切り出しのまま', async () => {
  const many = '<!DOCTYPE html><html><body>' + Array.from({ length: 8 }, (_, i) => `<img data-crop="0,0,${500 + i * 10},500" alt="c${i}" width="600" height="400">`).join('') + '</body></html>';
  const h = harness({ htmlBody: () => JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: many }] } }], usageMetadata: {} }) });
  const out = await h.gen.generate(INPUT, { reserveUnit: h.reserveUnit });
  assert.equal(out.ok, true);
  const regenReserves = h.events.filter((e) => e.ev === 'reserve' && e.n >= 2).map((e) => e.n).sort();
  assert.deepEqual(regenReserves, [2, 3, 4, 5, 6, 7]);
  assert.equal(h.events.filter((e) => e.ev === 'fetch' && e.url.includes('flash-image')).length, 6);
  assert.equal(out.units, 8);
  assert.equal((out.screen.html.match(/data-i2h-crop="1"/g) ?? []).length, 8, '8 枚とも埋まる（2 枚は切り出し）');
  // 大きい（枠の広い）順に 2K は先頭の 1 枚だけ
  const sizes = h.events.filter((e) => e.ev === 'fetch' && e.url.includes('flash-image')).map((e) => e.body.generationConfig.imageConfig.imageSize);
  assert.equal(sizes.filter((x) => x === '2K').length, 1);
});

test('0.70.0 サイトの画像の取り出し: ロゴ 1 + 写真 6・小さい画像と細長い画像は除く・Before HTML の data:image からバイトを取る', () => {
  const { pickSiteImageIds, extractSiteImages } = req(join(libDir, 'present/siteImages.js'));
  const meta = [
    { id: 0, role: 'logo', w: 300, h: 100, bytes: 1 }, { id: 1, role: 'logo', w: 120, h: 40, bytes: 1 }, { id: 14, role: 'logo', w: 32, h: 32, bytes: 1 },
    { id: 2, role: 'photo', w: 1200, h: 800, bytes: 1 }, { id: 3, role: 'photo', w: 100, h: 100, bytes: 1 }, { id: 4, role: 'photo', w: 1500, h: 200, bytes: 1 },
    ...[5, 6, 7, 8, 9, 10, 11].map((id) => ({ id, role: 'photo', w: 400 + id, h: 400, bytes: 1 })), { id: 12, role: 'skip', w: 900, h: 900, bytes: 1 }, { id: 13, role: 'illustration', w: 900, h: 900, bytes: 1 },
  ];
  const ids = pickSiteImageIds(meta);
  assert.deepEqual(ids.map((x) => x.id), [0, 2, 11, 10, 9, 8, 7], 'ロゴ 1 枚 + 面積の大きい順の写真 6 枚');
  assert.ok(!ids.some((x) => [1, 3, 4, 12, 13, 14, 5, 6].includes(x.id)));
  const web = Buffer.from([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1, 2, 3, 4]);
  const url = `data:image/webp;base64,${web.toString('base64')}`;
  const html = `<html><body><img src="${url}" data-pid="0"><img alt="x" data-pid="2" src="${url}"><img src="${url}" data-pid="3"><img src="data:image/png;base64,${web.toString('base64')}" data-pid="7"></body></html>`;
  const got = extractSiteImages(html, meta);
  assert.deepEqual(got.map((g) => [g.id, g.role, g.mime]), [[0, 'logo', 'image/webp'], [2, 'photo', 'image/webp']], '3 は小さい・7 は宣言と中身が違う');
  assert.deepEqual([...got[0].bytes], [...web]);
  assert.deepEqual(extractSiteImages('', meta), []);
});

test('0.70.0 リッチの動き: Ken Burns・view() の入場・marquee・hover の CSS は sanitize と afterHtml を通り、reduced-motion で止まる', async () => {
  const css = '@keyframes kb{from{transform:scale(1)}to{transform:scale(1.15) translate(-2%,-1%)}}@keyframes mq{from{transform:translateX(0)}to{transform:translateX(-50%)}}@keyframes in{from{opacity:0;transform:translateY(60px) scale(.9)}to{opacity:1;transform:none}}.h{animation:kb 16s ease-in-out infinite alternate}.m{animation:mq 20s linear infinite}.s{animation:in 1s both;animation-timeline:view();animation-range:entry 0% cover 40%}.c:hover{transform:translateY(-8px)}';
  const safe = sanitizeStitchHtml(`<!DOCTYPE html><html><head><style>${css}</style></head><body><div class="h">a</div><div class="m">b</div><section class="s">c</section><div class="c">d</div></body></html>`, { keepPhotoMark: true });
  const r = await buildAfterHtml(safe, null, [], { compileCss: async () => '', allowI2h: true });
  assert.equal(r.status, 'ok');
  for (const k of ['@keyframes kb', 'scale(1.15)', '@keyframes mq', 'translateX(-50%)', 'infinite', 'animation-timeline:view()', 'animation-range', ':hover', 'translateY(-8px)']) assert.ok(r.html.includes(k), k);
  assert.ok(/prefers-reduced-motion: reduce[^}]*\{[\s\S]*animation[\s\S]*none/.test(r.html), 'reduced-motion が animation を止める');
});

test('I2H-2.1.0 押せる CSS スライド: radio（checked なし）・label for・:checked ~ の CSS は sanitize と afterHtml を通り、reduced-motion の animation:none が最後に付く', async () => {
  const css = '@keyframes kv{0%,30%{opacity:1}36%,100%{opacity:0}}.slide{position:absolute;inset:0;opacity:0;animation:kv 15s infinite both}.slide.s1{opacity:1}.s2{animation-delay:5s}.s3{animation-delay:10s}' +
    '#kv-1:checked~.slides .slide,#kv-2:checked~.slides .slide,#kv-3:checked~.slides .slide{animation:none;opacity:0}#kv-1:checked~.slides .s1,#kv-2:checked~.slides .s2,#kv-3:checked~.slides .s3{opacity:1}' +
    '@media (prefers-reduced-motion: reduce){.slide{animation:none}}';
  const radios = [1, 2, 3].map((n) => `<input type="radio" name="kv" id="kv-${n}" class="sr-only">`).join('');
  const slides = [1, 2, 3].map((n) => `<div class="slide s${n}"><label for="kv-${n === 1 ? 3 : n - 1}" class="prev">‹</label><label for="kv-${n === 3 ? 1 : n + 1}" class="next">›</label></div>`).join('');
  const dots = [1, 2, 3].map((n) => `<label for="kv-${n}" class="dot"></label>`).join('');
  const safe = sanitizeStitchHtml(`<!DOCTYPE html><html><head><style>${css}</style></head><body><section class="kv">${radios}<div class="slides">${slides}</div><nav>${dots}</nav></section></body></html>`, { keepPhotoMark: true });
  let classes = null;
  const r = await buildAfterHtml(safe, null, [], { compileCss: async (c) => { classes = c; return '.sr-only{position:absolute;width:1px;height:1px}'; }, allowI2h: true });
  assert.equal(r.status, 'ok');
  assert.equal((r.html.match(/<input type="radio" name="kv" id="kv-[123]" class="sr-only"/g) ?? []).length, 3, 'radio 3 つ（属性そのまま）');
  assert.ok(!/checked(?!~|:)/.test(r.html.replace(/:checked/g, '')), 'checked 属性は付かない');
  assert.equal((r.html.match(/<label for="kv-[123]"/g) ?? []).length, 9, 'label for 9 つ');
  for (const k of ['#kv-1:checked~.slides .slide', '#kv-2:checked~.slides .s2', '@keyframes kv', '.slide.s1{opacity:1}']) assert.ok(r.html.includes(k), k);
  assert.ok(classes.includes('sr-only'), 'sr-only は Tailwind へ渡る');
  assert.ok(r.html.lastIndexOf('@media (prefers-reduced-motion: reduce){*,*::before,*::after{animation:none!important') > r.html.indexOf('#kv-1:checked'), 'reduce の animation:none が最後');
});

test('0.70.0 afterHtml: header のロゴを s{ID} で指したら header のロゴの枠は済み（ロゴは 1 つだけ・次の header の img はロゴにならない）', async () => {
  const imgs = [{ id: 3, role: 'logo', w: 400, h: 120, bytes: 5000 }, { id: 4, role: 'logo', w: 200, h: 60, bytes: 5000 }, { id: 5, role: 'photo', w: 800, h: 600, bytes: 5000 }];
  const html = '<!DOCTYPE html><html><body><header><nav><img data-i2h-photo="s3" alt="サイト"><img src="https://x.example/i.png" alt="アイコン"></nav></header><main><img src="https://x.example/p.png" alt="p"></main></body></html>';
  const r = await buildAfterHtml(html, null, imgs, { compileCss: async () => '', allowI2h: true });
  assert.equal(r.status, 'ok');
  assert.equal((r.html.match(/data-pimg="3"/g) ?? []).length, 1, 'ロゴ（ID 3）は 1 回だけ');
  assert.equal(r.slots.logo, 1);
  assert.ok(!r.html.includes('data-pimg="4"'));
});

test('0.70.0 作り直し: 時間が足りない（残りが予約の余白以下）なら予約も送信もしない・案は成功', async () => {
  const h = harness({ budgetMs: 62_000 });
  const out = await h.gen.generate(INPUT, { reserveUnit: h.reserveUnit });
  assert.equal(out.ok, true);
  assert.equal(h.events.filter((e) => e.ev === 'reserve' && e.n >= 2).length, 0);
  assert.equal(h.events.filter((e) => e.ev === 'fetch' && e.url.includes('flash-image')).length, 0);
  assert.equal(out.units, 2);
  assert.equal(h.logs.find((l) => l.m === 'present stitch ok').f.regenTried, 0);
});

test('0.70.0 作り直し: 予約は 1 件ずつ順に（送信より先に全部）・deleting / not-found は案を止めてそのコードで返す', async () => {
  const h = harness();
  const out = await h.gen.generate(INPUT, { reserveUnit: async (n) => { h.events.push({ ev: 'reserve', n }); return n === 3 ? { ok: false, code: 'deleting' } : { ok: true, reused: false }; } });
  assert.equal(out.ok, false);
  assert.equal(out.code, 'deleting');
  assert.equal(out.sent, true);
  // 予約済みの r2 は送る（予約して送らずに終えない）。r3 は拒否＝送らない
  assert.equal(h.events.filter((e) => e.ev === 'fetch' && e.url.includes('flash-image')).length, 1);
  const seq = h.events.map((e) => (e.ev === 'reserve' ? `r${e.n}` : e.url.includes('flash-image') ? 'regen' : 'x'));
  assert.ok(seq.indexOf('r2') < seq.indexOf('regen') && seq.indexOf('r3') < seq.indexOf('regen'), '送信の前に予約が終わる');
  // 通常の拒否（cap-month）は切り出しのまま成功
  const h2 = harness();
  const ok = await h2.gen.generate(INPUT, { reserveUnit: async (n) => (n >= 3 ? { ok: false, code: 'cap-month' } : { ok: true, reused: false }) });
  assert.equal(ok.ok, true);
});

test('0.70.0 afterHtml: 動きを減らす設定は ::before / ::after の animation・transition も止める', async () => {
  const r = await buildAfterHtml(sanitizeStitchHtml('<html><head><style>@keyframes g{from{opacity:.2}to{opacity:1}}.d::before{content:"";display:block;width:10px;height:10px;animation:g 2s infinite}</style></head><body><div class="d">x</div></body></html>', { keepPhotoMark: true }), null, [], { compileCss: async () => '', allowI2h: true });
  assert.equal(r.status, 'ok');
  assert.ok(r.html.includes('::before') && r.html.includes('@keyframes g'));
  assert.ok(r.html.includes('prefers-reduced-motion: reduce){*,*::before,*::after{animation:none!important;transition:none!important}}'));
});

test('I2H-2.1.0 イラストの切り出し: 指示文の行・種類の解析・作り直しの選び方と指示文・背景の透明化は illust だけ・data-crop-kind は残さない', async () => {
  const P = req(join(libDir, 'present/image2htmlPrompts.js'));
  const { pickRegenTargets } = req(join(libDir, 'present/image2html.js'));
  const html = P.buildImage2HtmlHtmlPrompt(INPUT);
  assert.ok(html.includes('data-crop-kind="illust"') && html.includes('data-crop-kind="pattern"') && html.includes('**コードで描き直さず**') && html.includes('ダミー画像・外部の画像 URL は使わない'));
  assert.ok(!html.includes('ロゴ・アイコン・図形はインライン SVG か CSS'), '旧行は消えた');
  assert.deepEqual(['illust', 'pattern', 'ILLUST', ' pattern ', 'photo', 'x', '', null, undefined].map(P.parseCropKind), ['illust', 'pattern', 'illust', 'pattern', 'photo', 'photo', 'photo', 'photo', 'photo']);
  assert.equal(P.regenPromptOf('photo'), P.IMAGE2HTML_REGEN_PROMPT);
  assert.ok(P.regenPromptOf('illust').includes('#00FF00') && P.regenPromptOf('pattern').includes('重なっている文字・ボタン・ロゴだけを消して'));
  const box = (w, h) => ({ width: w, height: h });
  assert.ok(html.includes('地図・文字入りの図・ロゴは切り出さない') && html.includes('ロゴの画像を作らない') && !html.includes('アイコンや地図'));
  // 選び方: 小さい（両辺 96 未満）は除く・写真/模様の最大は必ず・illust は 3 まで・2K は面積最大
  const pick = (xs) => pickRegenTargets(xs, 6).map((x) => `${x.n}${x.hi ? '*' : ''}`);
  assert.deepEqual(pick([{ n: 'pt', kind: 'pattern', box: box(900, 900) }, { n: 'ph-s', kind: 'photo', box: box(50, 50) }, { n: 'il', kind: 'illust', box: box(100, 100) }, { n: 'ph-l', kind: 'photo', box: box(500, 500) }]), ['il', 'ph-l', 'pt*'], '小さい写真は除く・2K は模様（最大）');
  const many = [...[1, 2, 3, 4, 5].map((i) => ({ n: `il${i}`, kind: 'illust', box: box(100 * i, 100 * i) })), { n: 'ph1', kind: 'photo', box: box(300, 300) }, { n: 'ph2', kind: 'photo', box: box(200, 200) }, { n: 'pt1', kind: 'pattern', box: box(400, 400) }, { n: 'tiny', kind: 'illust', box: box(95, 95) }];
  assert.deepEqual(pick(many), ['il5*', 'il4', 'il3', 'ph1', 'ph2', 'pt1'], '9 件 → 6 件: illust 3（大きい順）・写真/模様の最大（pt1）は必ず・残りは写真から・2K は il5（面積最大）');
  assert.deepEqual(pick([...[1, 2, 3, 4, 5, 6, 7].map((i) => ({ n: `il${i}`, kind: 'illust', box: box(100 * i, 100 * i) })), { n: 'pt', kind: 'pattern', box: box(120, 120) }]), ['il7*', 'il6', 'il5', 'pt'], 'イラストだけ多くても 3 まで・模様 1 は必ず');
  // 生成: illust（小）・photo（中）・pattern（大）
  const H = '<!DOCTYPE html><html><body><img data-crop="0,0,1000,1000" data-crop-kind="pattern" alt="和柄"><img data-crop="0,0,500,500" alt="庭"><img data-crop="0,0,100,100" data-crop-kind="illust" alt="鳥"><img data-crop="0,0,200,200" data-crop-kind="bogus" alt="x"></body></html>';
  let keyed = 0;
  const h = harness({ htmlBody: () => JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: H }] } }], usageMetadata: { promptTokenCount: 6000, candidatesTokenCount: 900 } }), chromaKey: async (b) => { keyed++; return b; } });
  const out = await h.gen.generate({ ...INPUT, client: null, photoImages: [] }, { reserveUnit: h.reserveUnit });
  assert.equal(out.ok, true);
  const regenReqs = h.events.filter((e) => e.ev === 'fetch' && e.url.includes('gemini-3.1-flash-image')).map((e) => e.body);
  assert.equal(regenReqs.length, 4, '4 枚（上限 6 以下）');
  const twoK = regenReqs.find((b) => b.generationConfig.imageConfig.imageSize === '2K');
  assert.equal(twoK.contents[0].parts[0].text, P.IMAGE2HTML_REGEN_PATTERN_PROMPT, '2K は面積最大（模様 1000×1000）');
  assert.equal(regenReqs.filter((b) => b.generationConfig.imageConfig.imageSize === '2K').length, 1);
  const texts = regenReqs.map((b) => b.contents[0].parts[0].text);
  assert.equal(texts.filter((t) => t === P.IMAGE2HTML_REGEN_PROMPT).length, 2, 'photo と不明な種類（photo 扱い）');
  assert.equal(texts.filter((t) => t === P.IMAGE2HTML_REGEN_PATTERN_PROMPT).length, 1);
  assert.equal(keyed, 1, '透明化は illust だけ');
  assert.ok(!out.screen.html.includes('data-crop-kind'), '印は残さない');
});

test('I2H-2.1.0 透明化: 純緑 → 透明・赤は不透明。切り出し（WebP）でも透明が残る', async () => {
  const { sharpChromaKey, sharpCrop } = req(join(libDir, 'present/image2html.js'));
  const sharp = createRequire(join(libDir, '..', 'package.json'))('sharp');
  const raw = Buffer.alloc(4 * 4 * 3);
  for (let i = 0; i < 16; i++) { const red = i % 4 >= 2; raw[i * 3] = red ? 255 : 0; raw[i * 3 + 1] = red ? 0 : 255; raw[i * 3 + 2] = 0; }
  const png = await sharp(raw, { raw: { width: 4, height: 4, channels: 3 } }).png().toBuffer();
  const keyed = await sharpChromaKey(new Uint8Array(png));
  const px = await sharp(Buffer.from(keyed)).raw().toBuffer({ resolveWithObject: true });
  assert.equal(px.info.channels, 4);
  assert.equal(px.data[3], 0, '緑 → alpha 0');
  assert.equal(px.data[2 * 4 + 3], 255, '赤 → alpha 255');
  assert.equal(px.data[2 * 4], 255, '赤はそのまま');
  const webp = await sharpCrop(keyed, { left: 0, top: 0, width: 4, height: 4 }, { width: 1280, quality: 78 });
  const meta = await sharp(Buffer.from(webp)).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.hasAlpha, true, 'WebP でも透明を保つ');
  const w = await sharp(Buffer.from(webp)).ensureAlpha().raw().toBuffer();
  assert.ok(w[3] < 16 && w[2 * 4 + 3] > 240, 'WebP の画素でも緑は透明・赤は不透明');
});

test('I2H-2.1.0 透明化（レビュー反映）: 縁につながった緑だけ透明・絵の中の緑は残す・縁は段階的', () => {
  const { chromaKeyRaw } = req(join(libDir, 'present/image2html.js'));
  // 7×7: 外周 2 列は純緑、その内側 1 列は赤、真ん中 1 画素は (0,100,0)。(0,1) は縁のぼかし (60,200,60)
  const W = 7, Hh = 7, d = new Uint8Array(W * Hh * 4);
  const set = (x, y, r, g, b) => { const i = (y * W + x) * 4; d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255; };
  for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) set(x, y, 0, 255, 0);
  for (let y = 2; y <= 4; y++) for (let x = 2; x <= 4; x++) set(x, y, 255, 0, 0);
  set(3, 3, 0, 100, 0);
  set(0, 1, 60, 200, 60);
  chromaKeyRaw(d, W, Hh);
  const px = (x, y) => [...d.slice((y * W + x) * 4, (y * W + x) * 4 + 4)];
  assert.equal(px(0, 0)[3], 0, '縁の緑 → 透明');
  assert.deepEqual(px(3, 3), [0, 100, 0, 255], '赤に囲まれた中の緑は不透明・色もそのまま');
  assert.deepEqual(px(2, 2), [255, 0, 0, 255], '赤はそのまま');
  const edge = px(0, 1);
  assert.ok(edge[3] > 0 && edge[3] < 255, `縁のぼかしは段階的 (${edge[3]})`);
  assert.ok(edge[1] < 200, '縁は緑かぶりを抑える');
});

test('I2H-2.1.0 透明化に失敗したイラストは切り出しのまま（案は成功）', async () => {
  const H = '<!DOCTYPE html><html><body><img data-crop="0,0,600,600" data-crop-kind="illust" alt="鳥"></body></html>';
  const h = harness({ htmlBody: () => JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: H }] } }], usageMetadata: { promptTokenCount: 6000, candidatesTokenCount: 900 } }), chromaKey: async () => { throw new Error('boom'); } });
  const out = await h.gen.generate({ ...INPUT, client: null, photoImages: [] }, { reserveUnit: h.reserveUnit });
  assert.equal(out.ok, true);
  assert.ok(out.screen.html.includes('data-i2h-crop="1"'), '切り出しは埋め込まれる');
  assert.ok(h.cropCalls.length > 0 && h.cropCalls.every((c) => Buffer.from(c.src).readUInt32BE(16) !== 1024), '作り直しの画像（幅 1024）からは縮めない＝デザインから切り出す');
  assert.ok(h.logs.some((l) => l.l === 'warn' && l.f?.stepCode === 'regen-0-cutout'), 'cutout の失敗を警告');
});

// ---- 0.71.0（PLAN_0.71.0_PRESENT_SHOWCASE §1.3・R5・R6・R8）: 改善ポイントの印 data-hs* ----
test('I2H-2.1.0: 2 段目だけに data-hs の節（番号 1〜4・見出し 20 字・理由 80 字・です/ます・事実を作らない・relative）。1 段目には無い', () => {
  const { buildImage2HtmlHtmlPrompt } = req(join(libDir, 'present/image2htmlPrompts.js'));
  for (const index of [0, 1, 2]) {
    const html = buildImage2HtmlHtmlPrompt({ ...INPUT, index });
    const img = buildImage2HtmlImagePrompt({ ...INPUT, index });
    assert.ok(html.includes('## 改善ポイントの印'));
    for (const k of ['data-hs="1"〜"4"', 'data-hs-title（見出し。20 字以内）', 'data-hs-reason', '120〜160 字・2〜3 文・です/ます調', '無い事実', 'class に relative を足す', 'absolute・fixed・sticky・relative の要素には足さない', '今のサイトから良くした要点']) assert.ok(html.includes(k), k);
    assert.ok(!img.includes('data-hs') && !img.includes('改善ポイント'), '画像の指示文は変えない');
    // 節は最後の出力指示の直前（出力の形の指示を最後に保つ）
    assert.ok(html.indexOf('## 改善ポイントの印') < html.indexOf('説明文やコードフェンスは出さず'));
  }
  const fresh = buildImage2HtmlHtmlPrompt({ ...INPUT, newSite: { siteType: 'corporate' } });
  assert.ok(fresh.includes('このデザインの見どころ') && !fresh.includes('今のサイトから良くした要点'), '新設は「今のサイト」を言わない');
});

const HS_HTML = '<!DOCTYPE html><html><head></head><body><section class="p-4" data-hs="1" data-hs-title="予約を上に" data-hs-reason="予約ボタンを最初の画面に置き、迷わず進めるようにしました。"><h1>焼きたて</h1></section>'
  + '<a href="#" class="absolute top-0" data-hs="2" data-hs-title="電話 &amp; 地図" data-hs-reason="創業 120 年の実績を伝えます。"><span>x</span></a><div data-hs-title="先頭" data-hs="3">y</div></body></html>';

test('data-hs* survives sanitizeStitchHtml (sanitize.ts) and buildAfterHtml (afterHtml.ts) for image2html and other providers', async () => {
  for (const keepPhotoMark of [true, false]) {
    const safe = sanitizeStitchHtml(HS_HTML, { keepPhotoMark });
    assert.ok(safe, 'sanitized');
    for (const a of ['data-hs="1"', 'data-hs-title="予約を上に"', 'data-hs-reason="予約ボタンを最初の画面に置き、迷わず進めるようにしました。"', 'data-hs="2"', 'data-hs-title="電話 &amp; 地図"', 'data-hs="3"']) assert.ok(safe.includes(a), `sanitize keeps ${a}`);
    assert.ok(/<section class="p-4"/.test(safe) && safe.includes('class="absolute top-0"'));
    for (const allowI2h of [true, false]) {
      const r = await buildAfterHtml(safe, null, [], { compileCss: async () => '', allowI2h });
      assert.equal(r.status, 'ok');
      for (const a of ['data-hs="1"', 'data-hs-title="予約を上に"', 'data-hs-reason="予約ボタンを最初の画面に置き、迷わず進めるようにしました。"', 'data-hs="2"', 'data-hs-title="電話 &amp; 地図"', 'data-hs="3"']) assert.ok(r.html.includes(a), `afterHtml keeps ${a} (allowI2h=${allowI2h})`);
    }
  }
});

test('R6: image2html visibleText = body text + data-hs-title/reason (decoded); hotspot text kept even when body fills the check limit', async () => {
  const { image2htmlVisibleText } = req(join(libDir, 'present/image2html.js'));
  const { PRESENT_TEXT_LIMITS } = req(join(libDir, 'ai/shared/presentContract.js'));
  const v = image2htmlVisibleText(HS_HTML);
  assert.ok(v.startsWith('焼きたて'), 'body first');
  for (const k of ['予約を上に', '予約ボタンを最初の画面に置き、迷わず進めるようにしました。', '電話 & 地図', '創業 120 年の実績を伝えます。', '先頭']) assert.ok(v.includes(k), k);
  // 印が無ければ従来の visibleTextOf と同じ
  const plain = '<!DOCTYPE html><html><body><h1>焼きたて</h1><p>本日のパン</p></body></html>';
  assert.equal(image2htmlVisibleText(plain), req(join(libDir, 'present/stitchHtml.js')).visibleTextOf(plain));
  // 本文が上限いっぱいでも印の文は落ちない・全体は上限以内
  const long = HS_HTML.replace('<h1>焼きたて</h1>', `<p>${'あ'.repeat(PRESENT_TEXT_LIMITS.checkVisibleChars + 500)}</p>`);
  const lv = image2htmlVisibleText(long);
  assert.ok(lv.length <= PRESENT_TEXT_LIMITS.checkVisibleChars);
  assert.ok(lv.includes('創業 120 年の実績を伝えます。') && lv.includes('予約を上に'));
  // 生成の出口（screen.visibleText）でも使われる
  const h = harness({ htmlBody: () => JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: HS_HTML }] } }], usageMetadata: { promptTokenCount: 6000, candidatesTokenCount: 9000 } }) });
  const out = await h.gen.generate(INPUT, { reserveUnit: h.reserveUnit });
  assert.equal(out.ok, true);
  assert.ok(out.screen.visibleText.includes('創業 120 年の実績を伝えます。') && out.screen.visibleText.includes('予約を上に'));
  assert.ok(out.screen.html.includes('data-hs="1"'), 'stored html keeps the marks');
});

// ---- 12-17 I2H-2.3.0: 背景の画像に文字が焼き込まれて HTML の文字と二重になる ----
test('I2H-2.3.0 背景の判定: 幅 60% 以上 かつ 後ろ/全面に敷く class。カード内の画像・小さい模様は背景ではない', () => {
  const { pickRegenTargets, isBackgroundImg } = req(join(libDir, 'present/image2html.js'));
  const W = 1000;
  const wide = { width: 900 };
  const card = { width: 300 };
  const t = (cls, kind) => `<img data-crop="0,0,1000,300" class="${cls}"${kind ? ` data-crop-kind="${kind}"` : ''}>`;
  for (const cls of ['absolute inset-0 w-full h-full', 'md:absolute md:inset-0', 'absolute inset-[0]', 'absolute top-0 left-0 w-full h-full', 'md:-z-10 relative', 'z-[-1] absolute']) assert.equal(isBackgroundImg(t(cls), wide, W), true, cls);
  assert.equal(isBackgroundImg(t('absolute inset-0 w-full h-full'), card, W), false, 'カード内の画像（幅が小さい）');
  assert.equal(isBackgroundImg(t('rounded-lg w-full'), wide, W), false);
  assert.equal(isBackgroundImg(t('inset-0'), wide, W), false, 'absolute が無い');
  assert.equal(isBackgroundImg(t('w-full', 'pattern'), wide, W), false, 'pattern だけでは背景にしない');
  assert.equal(isBackgroundImg(t('absolute inset-0'), null, W), false);
  const box = (w, h) => ({ width: w, height: h });
  const il = [1, 2, 3, 4].map((i) => ({ n: `il${i}`, kind: 'illust', box: box(100 * i, 100 * i) }));
  const got = pickRegenTargets([...il, { n: 'bg1', kind: 'photo', bg: true, box: box(1000, 400) }, { n: 'bg2', kind: 'photo', bg: true, box: box(900, 300) }, { n: 'ph', kind: 'photo', box: box(500, 500) }], 6).map((x) => x.n);
  assert.ok(got.includes('bg1') && got.includes('bg2'));
  assert.equal(got.length, 6);
  assert.deepEqual(pickRegenTargets([{ n: 'small', kind: 'photo', bg: true, box: box(50, 50) }], 6), [], '背景でも小さすぎる切り出しは対象外（最小サイズは他と同じ）');
  const many = Array.from({ length: 9 }, (_, i) => ({ n: `b${i}`, kind: 'photo', bg: true, box: box(500 + i, 500) }));
  assert.equal(pickRegenTargets(many, 6).length, 6, '背景だけ多くても上限 6');
  assert.equal(pickRegenTargets(many, 6).filter((x) => x.hi).length, 1);
});

const BGH = '<!DOCTYPE html><html><body><img data-crop="0,0,1000,500" class="absolute inset-0 w-full h-full object-cover" alt="背景" width="800" height="400"><img data-crop="0,500,500,900" alt="庭" width="400" height="300"></body></html>';
const bgRun = async (html, o, extra) => {
  const h = harness({ ...o, htmlBody: () => JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: html }] } }], usageMetadata: { promptTokenCount: 6000, candidatesTokenCount: 900 } }) });
  const out = await h.gen.generate({ ...INPUT, client: null, photoImages: [], ...extra }, { reserveUnit: h.reserveUnit });
  assert.equal(out.ok, true);
  return { out, h, html: out.screen.html };
};
const crops = (html) => (html.match(/data-i2h-crop="1"/g) ?? []).length;

test('I2H-2.3.0 背景の作り直しに失敗: 元の画像（今のサイトの写真・横長の大きい順）を印で敷く。無ければ枠。背景でない写真は切り出しのまま', async () => {
  const tall = { ...SITE(7), w: 600, h: 900 };
  const { html, h } = await bgRun(BGH, { failRegen: true }, { siteImages: [SITE(3, 'logo'), tall, SITE(5)] });
  assert.equal(crops(html), 1, '写真だけ切り出しで残る');
  assert.ok(/<img data-i2h-photo="s5" class="absolute inset-0 /.test(html) && !html.includes('data-i2h-photo="s7"'), '背景は横長の 5 の印');
  assert.ok(h.rendered.some((r) => r.includes('data-i2h-photo="s5"') && r.includes('data:image/webp;base64,')), '描画では実画像に差し替わる');
  const none = await bgRun(BGH, { failRegen: true }, {});
  assert.ok(none.html.includes('placehold.co/800x400') && !none.html.includes('data-i2h-photo'), '元の画像が無ければ枠');
  assert.equal(crops(none.html), 1);
});

test('I2H-2.3.0 背景の作り直しに失敗: 今のサイトの画像が無ければお客様の写真（slot）。ロゴは使わない', async () => {
  const { html } = await bgRun(BGH, { failRegen: true }, { photoImages: [{ slot: 1, kind: 'logo', usage: 'ロゴ', mime: 'image/webp', bytes: new Uint8Array([1]) }, { slot: 2, kind: 'photo', usage: '外観', mime: 'image/webp', bytes: new Uint8Array([1]) }] });
  assert.ok(/<img data-i2h-photo="2" class="absolute inset-0 /.test(html), html.slice(0, 300));
});

test('I2H-2.3.0 背景のフォールバックは使われていない画像を先に（モデルが書いた印・先の背景）。全部使われていれば使い回す', async () => {
  const H2 = '<!DOCTYPE html><html><body><img data-i2h-photo="s5" alt="a"><img data-crop="0,0,1000,500" class="absolute inset-0 w-full h-full" alt="b1" width="800" height="400"><img data-crop="0,500,1000,900" class="absolute inset-0 w-full h-full" alt="b2" width="800" height="400"></body></html>';
  const a = await bgRun(H2, { failRegen: true }, { siteImages: [SITE(5), { ...SITE(6), w: 700, h: 500 }, { ...SITE(8), w: 650, h: 450 }] });
  const marks = [...a.html.matchAll(/data-i2h-photo="(s\d+)"/g)].map((m) => m[1]);
  assert.deepEqual(marks, ['s5', 's6', 's8'], '5 はモデルが使用済み → 6, 8 を順に');
  const b = await bgRun(H2, { failRegen: true }, { siteImages: [SITE(5)] });
  assert.equal([...b.html.matchAll(/data-i2h-photo="s5"/g)].length, 3, '1 枚しか無ければ使い回す');
});

test('I2H-2.3.0 カードの中の画像・小さい画像は背景ではない: 作り直しに失敗しても従来どおり切り出しのまま。作り直しに成功した背景は作り直しの画像', async () => {
  const CARD = '<!DOCTYPE html><html><body><div class="relative aspect-video"><img data-crop="0,0,300,200" class="absolute inset-0 w-full h-full object-cover" alt="カード"></div><img data-crop="0,500,200,600" class="w-full" alt="模様" data-crop-kind="pattern"></body></html>';
  const c = await bgRun(CARD, { failRegen: true }, { siteImages: [SITE(5)] });
  assert.equal(crops(c.html), 2, '2 枚とも切り出しのまま');
  assert.ok(!c.html.includes('data-i2h-photo') && !c.html.includes('placehold.co'));
  const ok = await bgRun(BGH, {}, { siteImages: [SITE(5)] });
  assert.equal(crops(ok.html), 2, '背景も写真も画像が入る');
  assert.ok(!ok.html.includes('data-i2h-photo="s5"') && !ok.html.includes('placehold.co'), '作り直しに成功した背景は元の画像に差し替えない');
});

test('I2H-2.3.0 指示文: 背景の文字は HTML で書く・作り直しは文字を 1 文字も残さない', () => {
  const P = req(join(libDir, 'present/image2htmlPrompts.js'));
  assert.ok(P.buildImage2HtmlHtmlPrompt(INPUT).includes('背景と同じ文字を二重に出さない'));
  assert.ok(P.IMAGE2HTML_REGEN_PROMPT.includes('文字は 1 文字も残さない') && P.IMAGE2HTML_REGEN_PATTERN_PROMPT.includes('文字は 1 文字も残さない'));
});
