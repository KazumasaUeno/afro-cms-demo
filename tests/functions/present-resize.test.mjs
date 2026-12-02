// ライブ提案 F5: Stitch のスクリーンショットの縮小（functions/src/present/resize.ts。本物の sharp で合成 PNG を縮小する）。
// 通信なし・エミュレータ不要。PRESENT_TEST_LIB_DIR があればそこ（functions を別の outDir へビルドしたもの）から読む（既定は functions/lib）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomFillSync } from 'node:crypto';

const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const req = createRequire(join(libDir, 'present', 'resize.js'));
const { createImageResizer, RESIZE_MAX_WIDTH, RESIZE_MAX_HEIGHT } = req('./resize.js');
const { createStitchGenerator } = req('./stitch.js');
const { sniffImageMime, PRESENT_SIZE_LIMITS } = req('../ai/shared/presentContract.js');
const sharp = req('sharp');

/** Web ページ風の合成画像（帯と縞。生の RGB から PNG へ） */
async function pagePng(width, height) {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    const band = Math.floor(y / 400) % 4;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const stripe = (x >> 4) % 2 === 0 && y % 400 < 120 ? 40 : 0;
      raw[i] = [250, 30, 230, 120][band] - stripe;
      raw[i + 1] = [248, 136, 230, 90][band] - stripe;
      raw[i + 2] = [240, 229, 250, 60][band] - stripe;
    }
  }
  return new Uint8Array(await sharp(raw, { raw: { width, height, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer());
}
const dims = async (b) => sharp(Buffer.from(b)).metadata();
const spyLogger = () => {
  const lines = [];
  const rec = (level) => (msg, fields) => lines.push({ level, msg, fields });
  return { lines, logger: { info: rec('info'), warn: rec('warn'), error: rec('error') } };
};

test('F5 resize: 2560×9000 PNG → 幅 1280 の JPEG（4 MiB 以下・縦横比を保つ・メタデータなし）', async () => {
  const png = await pagePng(2560, 9000);
  const r = await createImageResizer()(png, 'image/png');
  assert.equal(r.mime, 'image/jpeg');
  assert.equal(sniffImageMime(r.bytes), 'image/jpeg');
  assert.ok(r.bytes.length <= PRESENT_SIZE_LIMITS.imageBytes, String(r.bytes.length));
  const m = await dims(r.bytes);
  assert.equal(m.width, RESIZE_MAX_WIDTH);
  assert.equal(m.height, 4500);
  assert.equal(m.exif, undefined);
  assert.equal(m.icc, undefined);
});

test('F5 resize: 幅 780 の画像は大きさを変えない（拡大しない）', async () => {
  const png = await pagePng(780, 1600);
  const r = await createImageResizer()(png, 'image/png');
  const m = await dims(r.bytes);
  assert.equal(r.mime, 'image/jpeg');
  assert.equal(m.width, 780);
  assert.equal(m.height, 1600);
});

test('F5 resize: 縮小後の高さ > 8000 は上 8000 px で切って warn', async () => {
  const { lines, logger } = spyLogger();
  const png = await pagePng(1600, 11000); // 1600×11000（上限内）→ 1280×8800
  const r = await createImageResizer({ logger })(png, 'image/png');
  const m = await dims(r.bytes);
  assert.equal(m.width, 1280);
  assert.equal(m.height, RESIZE_MAX_HEIGHT);
  assert.ok(lines.some((l) => l.level === 'warn' && l.msg === 'present stitch screenshot cropped' && l.fields.keptHeight === 8000));
});

test('0.57.1 resize: 旧上限（2560×12000）を超える縦長 2560×20000 も縮小できる → 1280 幅・上 8000 px', async () => {
  const tall = await sharp({ create: { width: 2560, height: 20000, channels: 3, background: '#f0f0f0' } }).png().toBuffer();
  const { lines, logger } = spyLogger();
  const r = await createImageResizer({ logger })(new Uint8Array(tall), 'image/png');
  const m = await dims(r.bytes);
  assert.equal(r.mime, 'image/jpeg');
  assert.equal(m.width, 1280);
  assert.equal(m.height, RESIZE_MAX_HEIGHT);
  assert.ok(r.bytes.length <= PRESENT_SIZE_LIMITS.imageBytes);
  assert.ok(lines.some((l) => l.msg === 'present stitch screenshot cropped'));
});

test('F5 resize: 壊れた入力・画素数の上限超えは例外（文言は外へ出さない前提）', async () => {
  const resize = createImageResizer();
  const broken = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8]);
  await assert.rejects(resize(broken, 'image/png'));
  // 2560×24000 を超える（limitInputPixels。0.57.1 で 12000 → 24000）
  const tooMany = await sharp({ create: { width: 2600, height: 24000, channels: 3, background: '#ffffff' } }).png().toBuffer();
  await assert.rejects(resize(new Uint8Array(tooMany), 'image/png'));
});

test('F5 stitch + resize: 復号後 4 MiB 超えの包み PNG → 縮小した JPEG で ok／壊れた画像 → step screenshot-resize', async () => {
  // 4 MiB を超える PNG（雑音。PNG は約 7.7 MB で 4 MiB 超え・12 MiB 以下。縮小後の JPEG は 4 MiB 以下）
  const w = 2560, h = 1000;
  const raw = randomFillSync(Buffer.alloc(w * h * 3));
  const big = new Uint8Array(await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer());
  assert.ok(big.length > PRESENT_SIZE_LIMITS.imageBytes, String(big.length));
  const fakeFetch = (shotPayload) => async (url, init) => {
    const json = (o, headers = {}) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
    if (url === 'https://stitch.googleapis.com/mcp') {
      const body = JSON.parse(init.body);
      if (body.method === 'initialize') return json({ jsonrpc: '2.0', id: body.id, result: {} });
      if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
      const name = body.params.name;
      const sc = name === 'create_project' ? { name: 'projects/123' } : { outputComponents: [{ design: { screens: [{ id: 's1', screenType: 'DESIGN', screenshot: { downloadUrl: 'https://stitch.googleapis.com/dl/shot' } }] } }] };
      return json({ jsonrpc: '2.0', id: body.id, result: { structuredContent: sc } });
    }
    if (url === 'https://stitch.googleapis.com/dl/shot') {
      if (!init.headers['X-Goog-Api-Key']) return new Response('', { status: 401 });
      return new Response(shotPayload, { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('', { status: 404 });
  };
  const wrap = (b) => JSON.stringify({ imageMetadata: { mimeType: 'png' }, dataString: Buffer.from(b).toString('base64') });
  const brief = { device: 'pc', directions: ['a', 'b', 'c'], goal: 'g', audience: 'a', impressions: [], imagery: 'photo', density: 'normal', sections: [], mustKeep: [], summary: 's', brandColor: null, colorPolicy: 'keep' };
  const reserve = { reserveUnit: async () => ({ ok: true, reused: false }) };
  const mk = (payload, logger, resizerOpts = {}) => createStitchGenerator({ apiKey: 'k-test', costParams: { jpyPerUsd: 160, stitchJpyPerScreen: 50 }, fetchImpl: fakeFetch(payload), sleep: async () => {}, logger, resizeImage: createImageResizer({ logger, ...resizerOpts }) });
  const ok = await mk(wrap(big)).generate({ index: 0, brief, outlineText: '' }, reserve);
  assert.equal(ok.ok, true);
  assert.equal(ok.screen.screenshot.mime, 'image/jpeg');
  assert.ok(ok.screen.screenshot.bytes.length <= PRESENT_SIZE_LIMITS.imageBytes);
  assert.equal((await dims(ok.screen.screenshot.bytes)).width, 1280);
  // 先頭は PNG だが中身が壊れている 4 MiB 超え → 縮小で失敗
  const corrupt = new Uint8Array(PRESENT_SIZE_LIMITS.imageBytes + 10);
  corrupt.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const { lines, logger } = spyLogger();
  const bad = await mk(wrap(corrupt), logger).generate({ index: 0, brief, outlineText: '' }, reserve);
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'stitch-failed');
  assert.ok(lines.some((l) => l.msg === 'present stitch failed' && l.fields.step === 'screenshot-resize'));
  // m3: 縮小の締め切り超え（timeoutMs 1 ms を注入）→ step screenshot-resize
  const slow = spyLogger();
  const late = await mk(wrap(big), slow.logger, { timeoutMs: 1 }).generate({ index: 0, brief, outlineText: '' }, reserve);
  assert.equal(late.ok, false);
  assert.equal(late.code, 'stitch-failed');
  assert.ok(slow.lines.some((l) => l.msg === 'present stitch failed' && l.fields.step === 'screenshot-resize'));
});
