// ライブ提案 0.67.0: Gemini のデザイン生成（functions/src/present/gemini.ts・render.ts・flags.ts・cost.ts）。
// 通信は全部 Stub（fetch と描画器を注入）。本物の Gemini・Chromium・キーは使わない。エミュレータ不要（node --test で直接動く）。
// PRESENT_TEST_LIB_DIR があればそこ（functions を別の outDir へビルドしたもの）から読む（既定は functions/lib）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const { createGeminiGenerator, extractHtml, injectRenderHead, inlineSlotImagesForRender, GEMINI_RENDER_GRAY_SRC, GEMINI_INSTRUCTION_VERSION, GEMINI_URL } = req(join(libDir, 'present/gemini.js'));
const { validateBrief } = req(join(libDir, 'present/claude.js'));
const { RenderError, renderRequestAllowed, renderChildEnv, createChromiumRenderer, RENDER_HARDENING_ARGS } = req(join(libDir, 'present/render.js'));
const { parsePresentDesignProvider, presentWorkerSecretNames } = req(join(libDir, 'present/flags.js'));
const { geminiWorstJpyPerCall, geminiJpy, GEMINI_MAX_INPUT_TOKENS, GEMINI_MAX_OUTPUT_TOKENS } = req(join(libDir, 'present/cost.js'));
const { resolveLiveAdapters, PRESENT_WORKER } = req(join(libDir, 'present/index.js'));
const { PRESENT_SIZE_LIMITS } = req(join(libDir, 'ai/shared/presentContract.js'));

const KEY = 'test-gemini-key-not-real-0123456789';
const CANARY = 'CANARY-BODY-7f3a';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const PARAMS = { jpyPerUsd: 160, stitchJpyPerScreen: 50 };
const ANSWERS = { 'r1-action': { choices: ['reserve'] }, 'd1-impression': { choices: ['warm'] }, 'd2-color': { choices: ['change'], text: '#1e88e5' }, 'd3-imagery': { choices: ['photo'] }, 'd4-density': { choices: ['glance'] }, 'd5-device': { choices: ['mobile'] } };
const BRIEF = validateBrief({
  summary: '予約を増やす', goal: '予約', audience: '近所の人', mustKeep: ['営業時間'], impressions: ['上品'], colorPolicy: 'keep', brandColor: null,
  imagery: 'minimal', density: 'rich', device: 'pc', sections: ['ヒーロー', '商品', 'アクセス'], directions: ['a', 'b', 'c'],
}, ANSWERS);
const HTML = '<!DOCTYPE html><html><head><script src="https://cdn.tailwindcss.com"></script><script>tailwind.config={theme:{extend:{colors:{brand:"#1e88e5"}}}}</script></head><body><h1 class="text-brand">焼きたて</h1></body></html>';

function spyLogger() {
  const lines = [];
  const rec = (level) => (msg, fields) => lines.push({ level, msg, fields });
  return { lines, logger: { info: rec('info'), warn: rec('warn'), error: rec('error') } };
}
const okReserve = () => {
  const calls = [];
  return { calls, reserveUnit: async (n) => { calls.push(n); return { ok: true, reused: false }; } };
};
const geminiBody = (o = {}) => JSON.stringify({
  candidates: [{ finishReason: o.finish ?? 'STOP', content: { parts: [{ text: o.text ?? '```html\n' + HTML + '\n```' }] } }],
  usageMetadata: { promptTokenCount: 5000, candidatesTokenCount: 8000, thoughtsTokenCount: 1000 },
});
function fakeFetch(o = {}) {
  const log = [];
  const fetchImpl = async (url, init) => {
    log.push({ url, ...init, body: JSON.parse(init.body) });
    if (o.throwName) { const e = new Error(CANARY); e.name = o.throwName; throw e; }
    if (o.status) return new Response(CANARY, { status: o.status });
    return new Response(o.raw ?? geminiBody(o), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { log, fetchImpl };
}
function fakeRenderer(o = {}) {
  const calls = [];
  return {
    calls,
    async render(html, opts) {
      calls.push({ html, opts });
      if (o.fail) throw new RenderError(o.fail);
      return { bytes: o.bytes ?? PNG, mime: 'image/png', heightPx: 900 };
    },
  };
}
const gen = (f, r, extra = {}) => createGeminiGenerator({ apiKey: KEY, costParams: PARAMS, fetchImpl: f.fetchImpl, renderer: r, ...extra });
const INPUT = { index: 0, brief: BRIEF, outlineText: '焼きたて', deviceType: 'DESKTOP' };

test('gemini: ok path — reserve once before the call, key only in header to generativelanguage, result has png + sanitized html', async () => {
  const f = fakeFetch(); const r = fakeRenderer(); const rs = okReserve();
  const { lines, logger } = spyLogger();
  const out = await gen(f, r, { logger }).generate(INPUT, rs);
  assert.equal(out.ok, true);
  assert.equal(out.units, 1);
  assert.deepEqual(rs.calls, [0]);
  assert.equal(f.log.length, 1);
  assert.equal(f.log[0].url, GEMINI_URL);
  assert.ok(!f.log[0].url.includes(KEY), 'key not in URL');
  assert.equal(f.log[0].headers['x-goog-api-key'], KEY);
  assert.equal(f.log[0].redirect, 'manual');
  assert.equal(f.log[0].body.generationConfig.maxOutputTokens, GEMINI_MAX_OUTPUT_TOKENS);
  assert.equal(out.screen.screenshot.mime, 'image/png');
  assert.deepEqual([...out.screen.screenshot.bytes], [...PNG]);
  assert.ok(out.screen.html.includes('<h1 class="text-brand">焼きたて</h1>'));
  assert.ok(!out.screen.html.includes('tailwind.config'), 'inline config is stripped from the stored html');
  assert.ok(out.screen.tailwindConfig, 'but the config is kept as data');
  assert.equal(out.screen.visibleText, '焼きたて');
  // 描画は**安全化済みの HTML**（生の script・inline の tailwind.config は無い）＋サーバでコンパイルした Tailwind の <style>（text-brand が brand 色になる）＋ Noto Sans JP の <link>。DESKTOP は 1280・DSF 1
  const rh = r.calls[0].html;
  assert.ok(rh.includes('Content-Security-Policy') && !rh.includes('tailwind.config') && !rh.includes('<script'), 'sanitized html only (no script)');
  assert.ok(/\.text-brand\s*\{[^}]*#1e88e5/i.test(rh) || /\.text-brand\s*\{[^}]*rgb\(30 136 229/i.test(rh), 'tailwind compiled server-side with the parsed config');
  assert.ok(rh.includes('fonts.googleapis.com/css2?family=Noto+Sans+JP') && rh.includes('"Noto Sans JP"'), 'server always injects Noto Sans JP');
  assert.ok(/^<!DOCTYPE html>/i.test(rh.trim()), 'DOCTYPE stays first (no quirks mode)');
  assert.equal(r.calls[0].opts.width, 1280);
  assert.equal(r.calls[0].opts.deviceScaleFactor, 1);
  // ログ: provider つき・本文もキーも出さない
  const ok = lines.find((l) => l.msg === 'present stitch ok');
  assert.equal(ok.fields.provider, 'gemini');
  assert.equal(ok.fields.promptTokens, 5000);
  assert.equal(ok.fields.outputTokens, 9000);
  assert.ok(!JSON.stringify(lines).includes(KEY) && !JSON.stringify(lines).includes('焼きたて'));
});

test('gemini: injectRenderHead — before </head>; never before DOCTYPE; no-head fallbacks; </style> in css is neutralised', () => {
  const a = injectRenderHead('<!DOCTYPE html><html><head><title>x</title></head><body></body></html>', '.a{color:red}');
  assert.ok(a.startsWith('<!DOCTYPE html>') && a.indexOf('<style>') < a.indexOf('</head>') && a.indexOf('</head>') > 0);
  const b = injectRenderHead('<!DOCTYPE html><html><body>hi</body></html>', '.a{}');
  assert.ok(b.startsWith('<!DOCTYPE html><head>'), b.slice(0, 40));
  const c = injectRenderHead('<html><head lang="ja"><meta charset="utf-8"></html>', '.a{}');
  assert.ok(c.indexOf('<head lang="ja">') < c.indexOf('<link'));
  const d = injectRenderHead('<!DOCTYPE html><html><head></head></html>', '.a{}</style><script>x</script>');
  assert.ok(!/<\/style><script>/i.test(d));
});

test('gemini: tailwind compile failure / sanitize null → stitch-failed, renderer not called; prompt asks for placehold.co photo slots', async () => {
  const r = fakeRenderer();
  const out = await gen(fakeFetch(), r, { compileCss: async () => { throw new Error(CANARY); } }).generate(INPUT, okReserve());
  assert.equal(out.ok, false); assert.equal(out.code, 'stitch-failed'); assert.equal(r.calls.length, 0);
  const f = fakeFetch();
  await gen(f, fakeRenderer()).generate(INPUT, okReserve());
  const prompt = f.log[0].body.contents[0].parts[0].text;
  assert.ok(prompt.includes('読み込めません'));
  assert.ok(prompt.includes('https://placehold.co/') && prompt.includes('<img>') && prompt.includes('alt') && prompt.includes('width') && prompt.includes('background-image:url('));
  assert.ok(!prompt.includes('写真が要る場所は、色面'));
  assert.equal(GEMINI_INSTRUCTION_VERSION, '1.1.0');
});

test('gemini: MOBILE → viewport 390 (DSF 2). input.deviceType wins over brief.device', async () => {
  const r = fakeRenderer();
  await gen(fakeFetch(), r).generate({ ...INPUT, deviceType: 'MOBILE' }, okReserve());
  assert.equal(r.calls[0].opts.width, 390);
  const r2 = fakeRenderer();
  const { deviceType: _d, ...noDev } = INPUT;
  await gen(fakeFetch(), r2).generate({ ...noDev, brief: { ...BRIEF, device: 'mobile' } }, okReserve());
  assert.equal(r2.calls[0].opts.width, 390);
  const r3 = fakeRenderer();
  await gen(fakeFetch(), r3).generate({ ...noDev, brief: { ...BRIEF, device: 'both' } }, okReserve());
  assert.equal(r3.calls[0].opts.width, 1280);
});

test('gemini: reserve refused → nothing sent, same code, sent=false, units=0', async () => {
  const f = fakeFetch();
  const out = await gen(f, fakeRenderer()).generate(INPUT, { reserveUnit: async () => ({ ok: false, code: 'cap-run' }) });
  assert.equal(out.ok, false); assert.equal(out.code, 'cap-run'); assert.equal(out.sent, false); assert.equal(out.units, 0);
  assert.equal(f.log.length, 0);
  const thrown = await gen(f, fakeRenderer()).generate(INPUT, { reserveUnit: async () => { throw new Error('x'); } });
  assert.equal(thrown.code, 'stitch-failed'); assert.equal(thrown.sent, false); assert.equal(f.log.length, 0);
});

test('gemini: HTTP error → stitch-failed with status, no retry, no body in result/log', async () => {
  for (const s of [400, 401, 429, 500, 503]) {
    const f = fakeFetch({ status: s }); const { lines, logger } = spyLogger();
    const out = await gen(f, fakeRenderer(), { logger }).generate(INPUT, okReserve());
    assert.equal(out.ok, false); assert.equal(out.code, 'stitch-failed'); assert.equal(out.httpStatus, s); assert.equal(out.sent, true);
    assert.equal(f.log.length, 1, 'no retry');
    assert.ok(!JSON.stringify([out, lines]).includes(CANARY));
    assert.ok(!JSON.stringify(lines).includes(KEY));
  }
});

test('gemini: timeout (TimeoutError / AbortError) → ai-timeout; network error → stitch-failed; error message never leaks', async () => {
  for (const n of ['TimeoutError', 'AbortError']) {
    const { lines, logger } = spyLogger();
    const out = await gen(fakeFetch({ throwName: n }), fakeRenderer(), { logger }).generate(INPUT, okReserve());
    assert.equal(out.code, 'ai-timeout'); assert.equal(out.sent, true);
    assert.ok(!JSON.stringify(lines).includes(CANARY));
  }
  const net = await gen(fakeFetch({ throwName: 'TypeError' }), fakeRenderer()).generate(INPUT, okReserve());
  assert.equal(net.code, 'stitch-failed');
});

test('gemini: request timeout is min(300s, remaining) — passes an AbortSignal; real timeout fires', async () => {
  let signal = null;
  const fetchImpl = async (_u, init) => { signal = init.signal; return new Response(geminiBody(), { status: 200 }); };
  await createGeminiGenerator({ apiKey: KEY, costParams: PARAMS, fetchImpl, renderer: fakeRenderer() }).generate(INPUT, okReserve());
  assert.ok(signal instanceof AbortSignal);
  // 実際に timeout する fetch（signal に従う）
  const hang = async (_u, init) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => { const e = new Error('x'); e.name = 'TimeoutError'; rej(e); }));
  const keepAlive = setInterval(() => {}, 50); // AbortSignal.timeout のタイマーは unref なので、テストの間だけイベントループを保つ
  try {
    const out = await createGeminiGenerator({ apiKey: KEY, costParams: PARAMS, fetchImpl: hang, renderer: fakeRenderer(), requestTimeoutMs: 30 }).generate(INPUT, okReserve());
    assert.equal(out.code, 'ai-timeout');
  } finally {
    clearInterval(keepAlive);
  }
});

test('gemini: finishReason != STOP (MAX_TOKENS / SAFETY / missing) → stitch-failed, never renders', async () => {
  for (const finish of ['MAX_TOKENS', 'SAFETY', 'RECITATION']) {
    const r = fakeRenderer(); const { lines, logger } = spyLogger();
    const out = await gen(fakeFetch({ finish }), r, { logger }).generate(INPUT, okReserve());
    assert.equal(out.ok, false); assert.equal(out.code, 'stitch-failed'); assert.equal(r.calls.length, 0);
    assert.equal(lines.find((l) => l.msg === 'present stitch failed').fields.step, `finish-${finish}`);
  }
  const none = await gen(fakeFetch({ raw: JSON.stringify({ candidates: [] }) }), fakeRenderer()).generate(INPUT, okReserve());
  assert.equal(none.code, 'stitch-failed');
});

test('gemini: not HTML / unparsable JSON → stitch-failed', async () => {
  const a = await gen(fakeFetch({ text: '申し訳ありません' }), fakeRenderer()).generate(INPUT, okReserve());
  assert.equal(a.code, 'stitch-failed');
  const b = await gen(fakeFetch({ raw: 'not json' }), fakeRenderer()).generate(INPUT, okReserve());
  assert.equal(b.code, 'stitch-failed');
});

test('gemini: renderer failure / timeout / non-image → no-screenshot style failure (no HTML fallback)', async () => {
  const a = await gen(fakeFetch(), fakeRenderer({ fail: 'render-failed' })).generate(INPUT, okReserve());
  assert.equal(a.ok, false); assert.equal(a.code, 'stitch-failed'); assert.equal(a.sent, true);
  const b = await gen(fakeFetch(), fakeRenderer({ fail: 'render-timeout' })).generate(INPUT, okReserve());
  assert.equal(b.code, 'ai-timeout');
  const c = await gen(fakeFetch(), fakeRenderer({ bytes: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]) })).generate(INPUT, okReserve());
  assert.equal(c.code, 'stitch-failed');
});

test('gemini: oversize screenshot → resized by sharp hook; without resizer or still too big → failure', async () => {
  const big = new Uint8Array(PRESENT_SIZE_LIMITS.imageBytes + 10); big.set(PNG);
  const calls = [];
  const small = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]);
  const ok = await gen(fakeFetch(), fakeRenderer({ bytes: big }), { resizeImage: async (b, m) => { calls.push(m); return { bytes: small, mime: 'image/jpeg' }; } }).generate(INPUT, okReserve());
  assert.equal(ok.ok, true); assert.equal(ok.screen.screenshot.mime, 'image/jpeg'); assert.deepEqual(calls, ['image/png']);
  const noResize = await gen(fakeFetch(), fakeRenderer({ bytes: big })).generate(INPUT, okReserve());
  assert.equal(noResize.ok, false); assert.equal(noResize.code, 'stitch-failed');
  const badResize = await gen(fakeFetch(), fakeRenderer({ bytes: big }), { resizeImage: async () => { throw new Error('boom'); } }).generate(INPUT, okReserve());
  assert.equal(badResize.ok, false);
  const stillBig = await gen(fakeFetch(), fakeRenderer({ bytes: big }), { resizeImage: async () => ({ bytes: big, mime: 'image/png' }) }).generate(INPUT, okReserve());
  assert.equal(stillBig.ok, false);
});

test('gemini: worst-case price = (40k in × $1.5 + 48k out × $7.5)/1M × jpyPerUsd, rounded up; generator exposes it', () => {
  const expect = Math.ceil(((GEMINI_MAX_INPUT_TOKENS * 1.5 + GEMINI_MAX_OUTPUT_TOKENS * 7.5) / 1e6) * 160);
  assert.equal(geminiWorstJpyPerCall(PARAMS), expect);
  assert.equal(expect, 68);
  assert.equal(createGeminiGenerator({ apiKey: KEY, costParams: PARAMS, renderer: fakeRenderer() }).worstJpyPerCall(), 68);
  assert.equal(geminiJpy({ input: 5000, output: 9000 }, PARAMS), Math.ceil(((5000 * 1.5 + 9000 * 7.5) / 1e6) * 160));
  assert.throws(() => geminiJpy({ input: -1, output: 0 }, PARAMS));
});

test('extractHtml: fenced / prefixed / trailing text', () => {
  assert.equal(extractHtml('```html\n<html><body>a</body></html>\n```'), '<html><body>a</body></html>');
  assert.equal(extractHtml('はい。\n<!DOCTYPE html><html></html>\n以上'), '<!DOCTYPE html><html></html>');
  assert.equal(extractHtml('no html'), null);
});

test('provider selection: unset / unknown → stitch; gemini only for exact "gemini"', () => {
  for (const v of [undefined, null, '', 'stitch', 'STITCH', 'gemni', 'claude', 5]) assert.equal(parsePresentDesignProvider(v), 'stitch', String(v));
  assert.equal(parsePresentDesignProvider('gemini'), 'gemini');
  assert.equal(parsePresentDesignProvider(' Gemini '), 'gemini');
});

test('resolveLiveAdapters: default provider = stitch (needs STITCH key, not Gemini); gemini needs GEMINI key; missing key → null (fail-closed)', () => {
  const log = spyLogger().logger;
  const renderer = fakeRenderer();
  const s = resolveLiveAdapters({ anthropic: 'a', stitch: 's' }, PARAMS, log);
  assert.equal(s.provider, 'stitch'); assert.equal(s.stitch.worstJpyPerCall(), 50);
  assert.equal(resolveLiveAdapters({ anthropic: 'a', stitch: '', gemini: 'g' }, PARAMS, log), null);
  const g = resolveLiveAdapters({ anthropic: 'a', stitch: '', gemini: 'g' }, PARAMS, log, { provider: 'gemini', renderer });
  assert.equal(g.provider, 'gemini'); assert.equal(g.stitch.worstJpyPerCall(), 68);
  assert.equal(resolveLiveAdapters({ anthropic: 'a', stitch: 's', gemini: '' }, PARAMS, log, { provider: 'gemini', renderer }), null);
  assert.equal(resolveLiveAdapters({ anthropic: '', stitch: 's', gemini: 'g' }, PARAMS, log, { provider: 'gemini', renderer }), null);
});

test('worker secrets (on): Anthropic + Stitch (+ Gemini only when provider=gemini); mock/off: none. Worker memory 2GiB, timeouts unchanged', () => {
  assert.deepEqual(presentWorkerSecretNames({ PRESENT_AI_MODE: 'on' }), ['ANTHROPIC_API_KEY', 'STITCH_API_KEY']);
  assert.deepEqual(presentWorkerSecretNames({ PRESENT_AI_MODE: 'on', PRESENT_DESIGN_PROVIDER: 'gemini' }), ['ANTHROPIC_API_KEY', 'STITCH_API_KEY', 'GEMINI_API_KEY']);
  assert.deepEqual(presentWorkerSecretNames({ PRESENT_AI_MODE: 'mock' }), []);
  assert.deepEqual(presentWorkerSecretNames({}), []);
  assert.equal(PRESENT_WORKER.memory, '2GiB');
  assert.equal(PRESENT_WORKER.timeoutSeconds, 1740);
  assert.equal(PRESENT_WORKER.dispatchDeadlineSeconds, 1800);
});

test('render: network allowlist (google fonts only, https); tailwind CDN / metadata server / others blocked', () => {
  for (const u of ['https://fonts.googleapis.com/css2?family=Noto+Sans+JP', 'https://fonts.gstatic.com/s/x.woff2', 'data:image/png;base64,AAAA', 'about:blank']) {
    assert.equal(renderRequestAllowed(u), true, u);
  }
  for (const u of ['https://cdn.tailwindcss.com/', 'http://cdn.tailwindcss.com/', 'https://cdn.tailwindcss.com.evil.example/', 'http://169.254.169.254/computeMetadata/v1/', 'https://metadata.google.internal/', 'https://images.unsplash.com/a.jpg', 'https://u:p@fonts.googleapis.com/', 'file:///etc/passwd', 'not a url', 'https://fonts.googleapis.com:8443/']) {
    assert.equal(renderRequestAllowed(u), false, u);
  }
});

test('render: browser is always closed (success, failure, hard timeout); request interception blocks non-allowlisted', async () => {
  const mk = (page, closes) => ({
    loadPuppeteer: async () => ({ launch: async (o) => { launches.push(o); return { newPage: async () => page, close: async () => { closes.n++; }, process: () => ({ kill: () => { kills.n++; return true; } }), on: (_e, fn) => targetHandlers.push(fn) }; } }),
    executablePath: 'dummy', extraArgs: ['--disable-web-security'],
    env: { PATH: '/bin', HOME: '/tmp', ANTHROPIC_API_KEY: 'sk-ant-SECRET', STITCH_API_KEY: 's', GEMINI_API_KEY: 'g', MY_TOKEN: 't', FONTCONFIG_PATH: '/fonts' },
  });
  const launches = []; const kills = { n: 0 }; const targetHandlers = [];
  const handlers = [];
  const goodPage = () => ({
    setViewport: async () => {}, setJavaScriptEnabled: async (v) => { goodPage.js = v; }, setRequestInterception: async () => {}, on: (_e, fn) => handlers.push(fn),
    setContent: async () => {}, evaluate: async () => 20000,
    screenshot: async (o) => { goodPage.clip = o.clip; return PNG; },
  });
  const c1 = { n: 0 };
  const out = await createChromiumRenderer(mk(goodPage(), c1)).render('<html></html>', { width: 390 });
  assert.equal(c1.n, 1); assert.equal(out.mime, 'image/png');
  assert.equal(kills.n, 0, 'no SIGKILL after a successful close');
  assert.equal(goodPage.js, false, 'JavaScript disabled in the page');
  // 子プロセスの環境: 許可リストだけ。*_API_KEY・*_TOKEN・*_SECRET は渡さない
  const env = launches[0].env;
  assert.deepEqual(Object.keys(env).sort(), ['FONTCONFIG_PATH', 'HOME', 'PATH']);
  assert.ok(!Object.keys(env).some((k) => /KEY|SECRET|TOKEN|PASSWORD/i.test(k)) && !JSON.stringify(env).includes('SECRET'));
  assert.ok(!Object.keys(renderChildEnv({ PATH: 'p', GEMINI_API_KEY: 'x', ANTHROPIC_API_KEY: 'y', STITCH_API_KEY: 'z' })).some((k) => /KEY/.test(k)));
  // 起動引数: ハードニングあり・--disable-web-security なし
  for (const a of RENDER_HARDENING_ARGS) assert.ok(launches[0].args.includes(a), a);
  assert.ok(launches[0].args.includes('--dns-prefetch-disable') && launches[0].args.some((a) => a.startsWith('--js-flags=--max-old-space-size=')));
  assert.ok(!launches[0].args.some((a) => a.startsWith('--disable-web-security')));
  // popup（opener あり）は閉じる・自分の page（opener なし）は閉じない
  const popupClosed = []; 
  targetHandlers[0]({ opener: () => ({}), page: async () => ({ close: async () => { popupClosed.push('popup'); } }) });
  targetHandlers[0]({ opener: () => null, page: async () => ({ close: async () => { popupClosed.push('own'); } }) });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(popupClosed, ['popup']);
  assert.equal(goodPage.clip.height, 6000, 'height capped'); assert.equal(goodPage.clip.width, 390);
  const seen = [];
  for (const [url, allowed] of [['https://fonts.googleapis.com/css2?family=Noto+Sans+JP', true], ['https://cdn.tailwindcss.com/', false], ['http://169.254.169.254/', false]]) {
    handlers[0]({ url: () => url, continue: async () => seen.push(['c', url]), abort: async () => seen.push(['a', url]) });
    assert.deepEqual(seen.at(-1), [allowed ? 'c' : 'a', url]);
  }
  const c2 = { n: 0 };
  const bad = { ...goodPage(), setContent: async () => { throw new Error(CANARY); } };
  await assert.rejects(createChromiumRenderer(mk(bad, c2)).render('x', { width: 1280 }), (e) => e.code === 'render-failed' && !String(e.message).includes(CANARY));
  assert.equal(c2.n, 1);
  assert.equal(kills.n, 0);
  const c3 = { n: 0 };
  const hang = { ...goodPage(), setContent: () => new Promise(() => {}) };
  await assert.rejects(createChromiumRenderer(mk(hang, c3)).render('x', { width: 1280, timeoutMs: 1 }), (e) => e.code === 'render-timeout');
  assert.equal(c3.n, 1);
  const launchFail = { loadPuppeteer: async () => ({ launch: async () => { throw new Error(CANARY); } }), executablePath: 'dummy' };
  await assert.rejects(createChromiumRenderer(launchFail).render('x', { width: 1280 }), (e) => e.code === 'render-launch');
});

const SLOT_HTML = '<!DOCTYPE html><html><head></head><body><img src="https://placehold.co/1200x600" alt="店内" width="1200" height="600" class="object-cover" srcset="https://x.example/a.png 2x"><div style="background-image:url(https://placehold.co/800x400);height:200px"></div><img src="data:image/png;base64,AAAA" alt="x"><h1>焼きたて</h1></body></html>';

test('gemini: inlineSlotImagesForRender swaps every img src / style url(external) for the inline gray SVG, keeps other attrs', () => {
  const out = inlineSlotImagesForRender(SLOT_HTML);
  assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(out), out);
  assert.ok(!/srcset/i.test(out));
  assert.equal(out.split(GEMINI_RENDER_GRAY_SRC).length - 1, 3);
  assert.ok(out.includes('alt="店内"') && out.includes('width="1200"') && out.includes('class="object-cover"') && out.includes('height:200px'));
  assert.ok(GEMINI_RENDER_GRAY_SRC.startsWith('data:image/svg+xml;base64,'));
});

test('gemini: screenshot HTML has no external img; stored html keeps the slot srcs', async () => {
  const f = fakeFetch({ text: SLOT_HTML });
  const r = fakeRenderer();
  const out = await gen(f, r).generate(INPUT, okReserve());
  assert.equal(out.ok, true);
  const shot = r.calls[0].html;
  assert.ok(!/<img\b[^>]*\ssrc="https?:/i.test(shot));
  assert.ok(!/url\(https?:/i.test(shot));
  assert.ok(/<img\b[^>]*\ssrc="https:\/\/placehold\.co\/1200x600"/i.test(out.screen.html));
});
