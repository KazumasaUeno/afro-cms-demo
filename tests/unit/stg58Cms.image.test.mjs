// U-B テスト先行: 画像の取り込み（functions/src/cms/image.ts。DATA §2.9・ST-08）。sharp は functions/node_modules の実物を使う
// 契約: processImage({bytes, projectId, uploadId, callerUid, pathUid}) -> {format:'webp'|'jpeg', bytes, width, height} / 例外 {code}
//       stagingPath({projectId, uploadId, callerUid}) -> string / MAX_STAGING_BYTES
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { root, read, codeOf } from './stg58Cms/_f.mjs';
const I = await import('../../functions/src/cms/image.ts');
const require = createRequire(path.join(root, 'functions/package.json'));
const sharp = require('sharp');
const mk = (fmt, o = {}) => sharp({ create: { width: o.w ?? 40, height: o.h ?? 30, channels: 3, background: '#ff0000' } })[fmt]().withMetadata({ exif: { IFD0: { Copyright: 'SECRET-EXIF-MARK' } } }).toBuffer();
const ok = { projectId: 'p1', uploadId: 'u_1', callerUid: 'u1', pathUid: 'u1' };

test('ST-08: 20MB 超は拒否（resource-exhausted/invalid-argument）。上限は 20MB', async () => {
  assert.equal(I.MAX_STAGING_BYTES, 20 * 1024 * 1024);
  const e = await I.processImage({ ...ok, bytes: Buffer.alloc(I.MAX_STAGING_BYTES + 1) }).then(() => null, (x) => x.code);
  assert.ok(['resource-exhausted', 'invalid-argument'].includes(e), String(e));
});

test('ST-08: 形式は宣言でなく sharp の metadata().format で判定。jpeg/png/webp は通り、出力は webp/jpeg', async () => {
  for (const f of ['jpeg', 'png', 'webp']) {
    const r = await I.processImage({ ...ok, bytes: await mk(f) });
    assert.ok(['webp', 'jpeg'].includes(r.format), f); assert.equal(r.width, 40);
  }
});

test('ST-08: GIF・SVG・テキスト（宣言 mime が画像でも）は拒否', async () => {
  const gif = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#000' } }).gif().toBuffer();
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><script>alert(1)</script></svg>');
  for (const b of [gif, svg, Buffer.from('not an image')]) assert.equal(await I.processImage({ ...ok, bytes: b, declaredMime: 'image/jpeg' }).then(() => null, (x) => x.code), 'invalid-argument');
});

test('ST-08: 再エンコードで Exif が落ちる（出力に SECRET-EXIF-MARK が無く、metadata に exif が無い）', async () => {
  const r = await I.processImage({ ...ok, bytes: await mk('jpeg') });
  assert.ok(!r.bytes.includes('SECRET-EXIF-MARK')); assert.equal((await sharp(r.bytes).metadata()).exif, undefined);
});

test('ST-08: 画素数上限 40M（limitInputPixels）。巨大寸法の PNG は拒否される', async () => {
  const big = await sharp({ create: { width: 7000, height: 6000, channels: 3, background: '#fff' } }).png({ compressionLevel: 9 }).toBuffer();
  assert.ok(big.length < I.MAX_STAGING_BYTES, `fixture ${big.length}`);
  assert.equal(await I.processImage({ ...ok, bytes: big }).then(() => null, (x) => x.code), 'invalid-argument');
});

test('ST-08: ソースに limitInputPixels 40_000_000・failOn・pages:1・animated:false があり、withMetadata を呼ばない', () => {
  const s = read('functions/src/cms/image.ts');
  assert.match(s, /limitInputPixels:\s*40_?000_?000/); assert.match(s, /failOn:\s*'error'/); assert.match(s, /pages:\s*1/); assert.match(s, /animated:\s*false/);
  assert.match(s, /\.metadata\(\)/); assert.doesNotMatch(s.replace(/\/\/.*$/gm, ''), /withMetadata\s*\(/); assert.match(s, /rotate\(/); assert.match(s, /resize\(/);
});

test('ST-08: パスの uid は呼び出し元。入力の uid・不正な uploadId / projectId（../ など）は拒否', async () => {
  assert.equal(I.stagingPath({ projectId: 'p1', uploadId: 'u_1', callerUid: 'u1' }).includes('u1'), true);
  assert.equal(await I.processImage({ ...ok, pathUid: 'someone-else', bytes: await mk('png') }).then(() => null, (x) => x.code), 'permission-denied');
  for (const bad of ['../x', 'a/b', '', 'x'.repeat(65), 'a b']) {
    assert.ok(codeOf(() => I.stagingPath({ projectId: 'p1', uploadId: bad, callerUid: 'u1' })), `uploadId ${bad}`);
    assert.ok(codeOf(() => I.stagingPath({ projectId: bad, uploadId: 'u1', callerUid: 'u1' })), `projectId ${bad}`);
  }
});

test('ST-08: 20MB 近い・約 4,000 万画素の JPEG を処理でき、長辺 2,560px に縮む（finalizeCmsAsset 1GiB の目安確認）', async () => {
  // 7000x5700 = 39.9M 画素。ノイズで圧縮しにくい画像にして、元バイト数を 20MB 近くまで増やす
  const w = 7000, h = 5700;
  const raw = Buffer.alloc(w * h * 3);
  let s = 12345;
  for (let i = 0; i < raw.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; raw[i] = s >>> 16; }
  const bytes = await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 60 }).toBuffer();
  console.log(`large jpeg bytes=${bytes.length} rss_before=${Math.round(process.memoryUsage().rss / 1048576)}MB`);
  assert.ok(bytes.length <= I.MAX_STAGING_BYTES, `fixture ${bytes.length} must be <= limit`);
  const r = await I.processImage({ ...ok, bytes });
  console.log(`rss_after=${Math.round(process.memoryUsage().rss / 1048576)}MB`);
  assert.equal(r.format, 'webp'); assert.equal(Math.max(r.width, r.height), 2560);
});
