// OpenAI の出口（デザイン = gpt-6.3-astra の Responses API ／ 画像 = gpt-image の Images API）と切り替えの設定。外部通信なし
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const { createGeminiGenerator } = req(join(libDir, 'present/gemini.js'));
const { openaiDesignApi, createOpenAiImageGenerator, OPENAI_IMAGE_SIZE } = req(join(libDir, 'present/openai.js'));
const { validateBrief } = req(join(libDir, 'present/claude.js'));
const { parsePresentDesignProvider, presentWorkerSecretNames, isOpenAiImageModel, parseOpenAiEffort } = req(join(libDir, 'present/flags.js'));
const { openaiDesignJpy, openaiDesignWorstJpyPerCall } = req(join(libDir, 'present/cost.js'));
const { resolveLiveAdapters } = req(join(libDir, 'present/index.js'));

const KEY = 'test-openai-key-not-real-0123456789';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const PARAMS = { jpyPerUsd: 160, stitchJpyPerScreen: 50 };
const ANSWERS = { 'r1-action': { choices: ['reserve'] }, 'd1-impression': { choices: ['warm'] }, 'd2-color': { choices: ['change'], text: '#1e88e5' }, 'd3-imagery': { choices: ['photo'] }, 'd4-density': { choices: ['glance'] }, 'd5-device': { choices: ['mobile'] } };
const BRIEF = validateBrief({
  summary: '予約を増やす', goal: '予約', audience: '近所の人', mustKeep: ['営業時間'], impressions: ['上品'], colorPolicy: 'keep', brandColor: null,
  imagery: 'minimal', density: 'rich', device: 'pc', sections: ['ヒーロー', '商品', 'アクセス'], directions: ['a', 'b', 'c'],
}, ANSWERS);
const HTML = '<!DOCTYPE html><html><head></head><body><h1 class="text-blue-600">焼きたて</h1></body></html>';
const INPUT = { index: 0, brief: BRIEF, outlineText: '焼きたて', deviceType: 'DESKTOP' };
const okReserve = () => ({ reserveUnit: async () => ({ ok: true, reused: false }) });
const renderer = { async render() { return { bytes: PNG, mime: 'image/png', heightPx: 900 }; } };
const respBody = (o = {}) => JSON.stringify({
  status: o.respStatus ?? 'completed',
  ...(o.reason ? { incomplete_details: { reason: o.reason } } : {}),
  output: [{ type: 'reasoning', summary: [] }, { type: 'message', content: [{ type: 'output_text', text: o.text ?? HTML }] }],
  usage: { input_tokens: 6000, output_tokens: 20000, output_tokens_details: { reasoning_tokens: 4000 } },
});
function fakeFetch(o = {}) {
  const log = [];
  return { log, fetchImpl: async (url, init) => { log.push({ url, ...init, body: JSON.parse(init.body) }); return o.http ? new Response('x', { status: o.http }) : new Response(o.raw ?? respBody(o), { status: 200 }); } };
}
const spy = () => { const lines = []; const rec = (level) => (msg, fields) => lines.push({ level, msg, fields }); return { lines, logger: { info: rec('info'), warn: rec('warn'), error: rec('error') } }; };

test('デザイン（astra）: Responses API へ 1 回・鍵は Authorization だけ・推論の強さと出力の上限・本文は message の output_text', async () => {
  const f = fakeFetch(); const { lines, logger } = spy();
  const out = await createGeminiGenerator({ apiKey: KEY, api: openaiDesignApi('gpt-6.3-astra', 'medium'), costParams: PARAMS, fetchImpl: f.fetchImpl, renderer, logger }).generate(INPUT, okReserve());
  assert.equal(out.ok, true);
  assert.equal(f.log.length, 1);
  assert.equal(f.log[0].url, 'https://api.openai.com/v1/responses');
  assert.equal(f.log[0].headers.authorization, `Bearer ${KEY}`);
  assert.equal(f.log[0].redirect, 'manual');
  assert.ok(!f.log[0].url.includes(KEY));
  assert.equal(f.log[0].body.model, 'gpt-6.3-astra');
  assert.deepEqual(f.log[0].body.reasoning, { effort: 'medium' });
  assert.equal(f.log[0].body.max_output_tokens, 48000);
  assert.equal(f.log[0].body.store, false);
  assert.match(out.screen.html, /焼きたて/);
  const ok = lines.find((l) => l.msg === 'present stitch ok');
  assert.equal(ok.fields.provider, 'openai');
  assert.equal(ok.fields.estimatedJpy, openaiDesignJpy({ input: 6000, output: 20000 }, PARAMS));
  assert.ok(!JSON.stringify(lines).includes(KEY));
});

test('デザイン（astra）: 出力の上限で途中まで（incomplete）・HTTP の失敗は失敗のコード', async () => {
  const { lines, logger } = spy();
  const a = await createGeminiGenerator({ apiKey: KEY, api: openaiDesignApi('gpt-6.3-astra', 'low'), costParams: PARAMS, fetchImpl: fakeFetch({ respStatus: 'incomplete', reason: 'max_output_tokens' }).fetchImpl, renderer, logger }).generate(INPUT, okReserve());
  assert.equal(a.ok, false);
  assert.equal(lines.find((l) => l.msg === 'present stitch failed').fields.step, 'finish-MAX_OUTPUT_TOKENS');
  const b = await createGeminiGenerator({ apiKey: KEY, api: openaiDesignApi('gpt-6.3-astra', 'low'), costParams: PARAMS, fetchImpl: fakeFetch({ http: 429 }).fetchImpl, renderer }).generate(INPUT, okReserve());
  assert.equal(b.ok, false);
  assert.equal(b.httpStatus, 429);
});

test('費用: 入力 8・出力 40 USD / 100 万トークン。予約は最悪の入出力', () => {
  assert.equal(openaiDesignJpy({ input: 1_000_000, output: 0 }, PARAMS), 1280);
  assert.equal(openaiDesignJpy({ input: 0, output: 1_000_000 }, PARAMS), 6400);
  assert.equal(openaiDesignWorstJpyPerCall(PARAMS), openaiDesignJpy({ input: 40000, output: 48000 }, PARAMS));
});

test('画像（gpt-image）: Images API へ・縦横比の大きさ・中品質・WebP・b64 を受ける。失敗のコード', async () => {
  const log = [];
  const fetchImpl = async (url, init) => { log.push({ url, ...init, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from('RIFFxxxxWEBP').toString('base64') }] }), { status: 200 }); };
  const g = createOpenAiImageGenerator({ apiKey: KEY, model: 'gpt-image-2.6-sunburst', fetchImpl });
  const r = await g.generate({ kind: 'photo', prompt: 'A photo of tea', aspect: '16:9' });
  assert.equal(r.ok, true);
  assert.equal(r.mime, 'image/webp');
  assert.equal(log[0].url, 'https://api.openai.com/v1/images/generations');
  assert.equal(log[0].headers.authorization, `Bearer ${KEY}`);
  assert.deepEqual({ model: log[0].body.model, size: log[0].body.size, quality: log[0].body.quality, output_format: log[0].body.output_format }, { model: 'gpt-image-2.6-sunburst', size: '1536x864', quality: 'medium', output_format: 'webp' });
  for (const s of Object.values(OPENAI_IMAGE_SIZE)) {
    const [w, h] = s.split('x').map(Number);
    assert.ok(w % 16 === 0 && h % 16 === 0 && w * h >= 655360, s);
  }
  const bad = createOpenAiImageGenerator({ apiKey: KEY, model: 'gpt-image-2.6-sunburst', fetchImpl: async () => new Response('x', { status: 400 }) });
  assert.deepEqual((({ ok, code, httpStatus }) => ({ ok, code, httpStatus }))(await bad.generate({ kind: 'art', prompt: 'p', aspect: '1:1' })), { ok: false, code: 'image-failed', httpStatus: 400 });
});

test('設定: openai の出口・推論の強さ・画像のモデルの判定・結ぶ鍵', () => {
  assert.equal(parsePresentDesignProvider('openai'), 'openai');
  assert.equal(parsePresentDesignProvider(' OpenAI '), 'openai');
  assert.equal(parsePresentDesignProvider('other'), 'stitch');
  assert.equal(parseOpenAiEffort('high'), 'high');
  assert.equal(parseOpenAiEffort('max'), 'medium');
  assert.equal(isOpenAiImageModel('gpt-image-2.6-sunburst'), true);
  assert.equal(isOpenAiImageModel('gemini-nano-banana-3'), false);
  assert.deepEqual(presentWorkerSecretNames({ PRESENT_AI_MODE: 'on', PRESENT_DESIGN_PROVIDER: 'openai', GEMINI_API_KEY: 'g' }), ['ANTHROPIC_API_KEY', 'STITCH_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY']);
  assert.deepEqual(presentWorkerSecretNames({ PRESENT_AI_MODE: 'on', PRESENT_DESIGN_PROVIDER: 'openai' }), ['ANTHROPIC_API_KEY', 'STITCH_API_KEY', 'OPENAI_API_KEY']);
  assert.deepEqual(presentWorkerSecretNames({ PRESENT_AI_MODE: 'on', PRESENT_DESIGN_PROVIDER: 'gemini', PRESENT_IMAGE_MODEL: 'gpt-image-2.6-sunburst' }), ['ANTHROPIC_API_KEY', 'STITCH_API_KEY', 'GEMINI_API_KEY', 'OPENAI_API_KEY']);
  // 既存の gemini は変わらない
  assert.deepEqual(presentWorkerSecretNames({ PRESENT_AI_MODE: 'on', PRESENT_DESIGN_PROVIDER: 'gemini' }), ['ANTHROPIC_API_KEY', 'STITCH_API_KEY', 'GEMINI_API_KEY']);
});

test('resolveLiveAdapters: openai は OpenAI の鍵が要る（無ければ null）・予約額は astra の最悪値', () => {
  const log = { info() {}, warn() {}, error() {} };
  assert.equal(resolveLiveAdapters({ anthropic: 'a', stitch: '', gemini: 'g' }, PARAMS, log, { provider: 'openai', renderer }), null);
  const live = resolveLiveAdapters({ anthropic: 'a', stitch: '', openai: KEY }, PARAMS, log, { provider: 'openai', renderer, openai: { model: 'gpt-6.3-astra', effort: 'low' } });
  assert.equal(live.provider, 'openai');
  assert.equal(live.stitch.worstJpyPerCall(), openaiDesignWorstJpyPerCall(PARAMS));
});

test('openaiSizeFor: 枠の比率どおり・16 の倍数・65.5 万画素以上・比率は 1:3〜3:1', () => {
  const { openaiSizeFor } = req(join(libDir, 'present/openai.js'));
  for (const [w, h] of [[1200, 750], [640, 760], [1440, 720], [180, 48], [300, 1200], [1000, 1000]]) {
    const [W, H] = openaiSizeFor(w, h).split('x').map(Number);
    assert.ok(W % 16 === 0 && H % 16 === 0, `${w}x${h}`);
    assert.ok(W * H >= 655360 && W * H <= 1_300_000, `${w}x${h} → ${W}x${H}`);
    const r = Math.min(3, Math.max(1 / 3, w / h));
    assert.ok(Math.abs(W / H - r) / r < 0.04, `${w}x${h} → ${W}x${H}`);
  }
  assert.equal(openaiSizeFor(1000, 1000), '1024x1024');
});

test('画像（gpt-image）: 枠の大きさがあればその比率で頼む', async () => {
  const log = [];
  const fetchImpl = async (url, init) => { log.push(JSON.parse(init.body)); return new Response(JSON.stringify({ data: [{ b64_json: 'AAAA' }] }), { status: 200 }); };
  await createOpenAiImageGenerator({ apiKey: KEY, model: 'gpt-image-2.6-sunburst', fetchImpl }).generate({ kind: 'bg', prompt: 'p', aspect: '16:9', size: { w: 1440, h: 720 } });
  const [W, H] = log[0].size.split('x').map(Number);
  assert.ok(Math.abs(W / H - 2) < 0.04, log[0].size);
});
