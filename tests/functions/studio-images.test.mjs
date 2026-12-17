// スタジオ AI の画像（IMPL_PLAN_STUDIO_IMAGES_PINS U2。SO2-TEST-01〜09・26、AC-I-02・03・05・10・17）。npm run test:functions からだけ動く（保存・GC はエミュレータ）。
// 取得先はローカルの HTTP サーバー（route で付け替える。URL と IP の検査の後でだけ効く）。DNS は注入。実ネットワーク 0 回。
// SO2-TEST-26（取得失敗・ログに URL のパス・クエリ・本文・画像のバイトが無い）の置き場はこのファイル（plan §3.2）
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';
import { db, freq, makeLog, T } from './design-fixture.mjs';

const sharp = freq('sharp');
const img = freq('./lib/studioAi/images.js');
const { STUDIO_IMAGE_LIMITS, studioImageRefs } = freq('./lib/ai/shared/studioAiImages.js');
const RAW = readFileSync(new URL('../fixtures/studio-images/stitch-raw.html', import.meta.url), 'utf8');

const PUB = '93.184.216.34';
const fixed = (address) => async () => [{ address, family: 4 }];

let server; let port;
const routes = new Map(); const hits = new Map(); const seenHeaders = [];
before(async () => {
  server = createServer((rq, rs) => {
    const key = `${rq.headers.host}${rq.url}`;
    hits.set(key, (hits.get(key) ?? 0) + 1); seenHeaders.push({ key, headers: { ...rq.headers } });
    const h = routes.get(key);
    if (!h) { rs.writeHead(404); rs.end(); return; }
    h(rq, rs);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
after(() => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }));
const route = () => ({ address: '127.0.0.1', port });
const hit = (k) => hits.get(k) ?? 0;
const html = (body) => (_q, s) => { s.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); s.end(body); };
const bin = (buf, type) => (_q, s) => { s.writeHead(200, { 'Content-Type': type }); s.end(buf); };

const png = (w, h, bg = { r: 200, g: 30, b: 30, alpha: 1 }) => sharp({ create: { width: w, height: h, channels: 4, background: bg } }).png().toBuffer();
const jpg = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 10, g: 120, b: 200 } } }).jpeg().toBuffer();
/** 写真らしい JPEG（色の多いグラデーション）。単色の画像は「画面キャプチャ・図」（isFlatGraphic）として写真から外れるため、写真の役の素材はこれを使う */
const photoJpg = (w, h) => { const raw = Buffer.alloc(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = (y * w + x) * 3; raw[k] = (x * 255 / w) | 0; raw[k + 1] = (y * 255 / h) | 0; raw[k + 2] = ((x + y) * 3) & 255; } return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg().toBuffer(); };
const noisePng = async (w, h) => { const raw = Buffer.alloc(w * h * 3); for (let i = 0; i < raw.length; i += 1) raw[i] = (i * 2654435761 + (i >> 3)) & 255; for (let i = 0; i < raw.length; i += 4096) raw.writeUInt32LE(Math.random() * 4294967295 >>> 0, Math.min(i, raw.length - 4)); return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer(); };
const sha = (b) => freq('node:crypto').createHash('sha256').update(b).digest('hex');
const meta = (b) => sharp(b).metadata();

/** IHDR の幅・高さを書き換えた PNG（CRC を合わせる。300KB 未満で 30000×30000 を名乗る） */
async function bigClaimPng(w, h) {
  const b = Buffer.from(await png(8, 8));
  b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  b.writeUInt32BE(crc32(b.subarray(12, 29)) >>> 0, 29);
  return b;
}

// ---------- ①再エンコード（SO2-TEST-06・07・08・AC-I-10・17） ----------
test('SO2-TEST-07: GPS 入り JPEG は 300KB 未満でも再エンコードされ、EXIF（GPS）が消える', async () => {
  const src = await sharp(await jpg(640, 480)).withExif({ IFD0: { Copyright: 'CANARY-EXIF-COPYRIGHT' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '35/1 41/1 22/1', GPSLongitudeRef: 'E', GPSLongitude: '139/1 41/1 30/1' } }).jpeg().toBuffer();
  assert.ok(src.length < 300 * 1024);
  assert.ok((await meta(src)).exif, '前提: 元は EXIF を持つ');
  assert.ok(src.includes(Buffer.from('CANARY-EXIF-COPYRIGHT')), '前提: 元に印がある');
  const r = await img.reencodeStudioImage(src);
  assert.ok(r); assert.equal(r.mime, 'image/jpeg');
  assert.equal((await meta(r.data)).exif, undefined);
  assert.ok(!r.data.includes(Buffer.from('CANARY-EXIF')), 'EXIF の文字が出力に残らない');
  assert.notEqual(r.sha, sha(src), '元のバイトのまま通さない');
  assert.equal(r.sha, sha(r.data)); assert.equal(r.bytes, r.data.length);
});
test('SO2-TEST-07: SVG・GIF・script 入り SVG・HTML は不採用。ポリグロット（PNG の後ろに script）は再エンコードで script が消える', async () => {
  assert.equal(await img.reencodeStudioImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><script>alert(1)</script></svg>')), null);
  assert.equal(await img.reencodeStudioImage(Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1')), null);
  assert.equal(await img.reencodeStudioImage(Buffer.from('<!doctype html><script>alert(1)</script>')), null);
  const poly = Buffer.concat([await png(16, 16), Buffer.from('<script>alert("POLY")</script>')]);
  const r = await img.reencodeStudioImage(poly);
  if (r) assert.ok(!r.data.includes(Buffer.from('<script')), 'ポリグロットの後ろは出力に残らない');
});
test('SO2-TEST-08: image/png を名乗る HTML・.png の HTML は不採用（先頭のバイトで決める）', async () => {
  assert.equal(await img.reencodeStudioImage(Buffer.from('<html><body>x</body></html>')), null);
  assert.equal(await img.reencodeStudioImage(Buffer.from('\x89PNG\r\n\x1a\n<html>', 'latin1')), null);
  assert.equal(await img.reencodeStudioImage(new Uint8Array(0)), null);
});
test('SO2-TEST-06: 300KB 未満で 30000×30000 を名乗る PNG は拒否。5MB 超は読まない', async () => {
  const big = await bigClaimPng(30000, 30000);
  assert.ok(big.length < 300 * 1024);
  assert.equal(await img.reencodeStudioImage(big), null);
  assert.equal(await img.reencodeStudioImage(Buffer.alloc(STUDIO_IMAGE_LIMITS.fetchBytes + 1, 0xff)), null);
});
test('SO2-TEST-06・AC-I-10: 大きい画像は ≤1200 幅・≤800 万画素・≤300KB に縮み、w/h は実寸。縦長でも 800 万画素以下', async () => {
  const r = await img.reencodeStudioImage(await png(3000, 2000));
  assert.ok(r); assert.ok(r.w <= 1200 && r.w * r.h <= 8_000_000 && r.bytes <= 300 * 1024);
  const m = await meta(r.data); assert.equal(m.width, r.w); assert.equal(m.height, r.h);
  assert.equal(r.mime, 'image/webp', '透過ありは WebP');
  const tall = await img.reencodeStudioImage(await jpg(1000, 7000));
  assert.ok(tall); assert.ok(tall.w * tall.h <= 8_000_000);
  const noisy = await img.reencodeStudioImage(await noisePng(1400, 1000));
  assert.ok(noisy === null || (noisy.bytes <= 300 * 1024 && noisy.w <= 1200), '300KB を超えるなら 800 幅へ・それでも超えたら不採用');
});

// ---------- ②今のサイトの写真（AC-I-02・03・SO2-TEST-07 site 側の SVG・AC-I-10） ----------
const siteDeps = (extra = {}) => ({ resolve: fixed(PUB), route: route(), ...extra });
const logs = () => makeLog();

test('AC-I-02・SO2-TEST-07: site の SVG ロゴは使わない（rasterizeSvg は常に拒否）。写真は再エンコードされ role を持つ', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="30"><rect width="80" height="30" fill="#06c"/></svg>';
  const photo = await sharp(await photoJpg(900, 600)).withExif({ IFD0: { Copyright: 'SITE-EXIF' } }).jpeg().toBuffer();
  routes.set('site1.example/', html('<html><body><header><a href="/"><img class="logo" src="/logo.svg" alt="ロゴ" width="80" height="30"></a></header><img src="/p1.jpg" alt="a" width="900" height="600"></body></html>'));
  routes.set('site1.example/logo.svg', bin(svg, 'image/svg+xml'));
  routes.set('site1.example/p1.jpg', bin(photo, 'image/jpeg'));
  const l = logs();
  const r = await img.fetchStudioSiteImages({ siteUrl: 'https://site1.example', path: '/' }, siteDeps(), l.logger);
  assert.ok(['read', 'partial'].includes(r.status), r.status);
  assert.equal(r.logo, null, 'SVG のロゴは「無し」');
  assert.equal(r.images.filter((i) => i.role === 'logo').length, 0);
  assert.ok(r.images.length >= 1);
  for (const i of r.images) {
    assert.equal(i.source, 'site'); assert.ok(['image/jpeg', 'image/webp', 'image/png'].includes(i.mime));
    assert.ok(!i.data.includes(Buffer.from('SITE-EXIF')) && !i.data.includes(Buffer.from('<svg')));
    assert.equal(i.sha, sha(i.data));
  }
  assert.deepEqual(r.images.map((i) => i.id), r.images.map((_, k) => k), 'ID は 0 からの連番');
});
test('rasterizeSvg は snapshotSite へ常に拒否する関数として渡る（site.ts は変えない）', async () => {
  let seen;
  const snapshot = async (_u, d) => { seen = d; return { ok: false, code: 'url-unreachable', elapsedMs: 1 }; };
  const l = logs();
  const r = await img.fetchStudioSiteImages({ siteUrl: 'https://site-spy.example', path: '/' }, siteDeps({ snapshot }), l.logger);
  assert.equal(r.status, 'failed');
  await assert.rejects(() => seen.rasterizeSvg(new Uint8Array([1])));
});
test('AC-I-02: ロゴが無いページ（path≠/）はトップを 1 回取ってロゴだけ使う（siteLogo=top）', async () => {
  const logoPng = await png(240, 70, { r: 0, g: 80, b: 160, alpha: 1 });
  routes.set('site2.example/shop', html('<html><body><img src="/p.jpg" alt="p" width="900" height="600"></body></html>'));
  routes.set('site2.example/p.jpg', bin(await photoJpg(900, 600), 'image/jpeg'));
  routes.set('site2.example/', html('<html><body><header><a href="/"><img class="logo" src="/logo.png" alt="ロゴ" width="240" height="70"></a></header><img src="/other.jpg" alt="o" width="900" height="600"></body></html>'));
  routes.set('site2.example/logo.png', bin(logoPng, 'image/png'));
  routes.set('site2.example/other.jpg', bin(await jpg(800, 800), 'image/jpeg'));
  const r = await img.fetchStudioSiteImages({ siteUrl: 'https://site2.example', path: '/shop' }, siteDeps(), logs().logger);
  assert.equal(r.logo, 'top');
  assert.equal(r.images.filter((i) => i.role === 'logo').length, 1);
  assert.ok(r.images.every((i) => i.role === 'logo' || i.id !== r.images.find((x) => x.role === 'logo').id), 'ID が重ならない');
  assert.equal(r.images.filter((i) => i.role !== 'logo').length, 1, 'トップの写真は使わない（ロゴだけ）');
});
test('finalHost が違えば画像を使わない・origin をまたぐ path は取らない・失敗は failed/none', async () => {
  const l = logs();
  const snapshot = async () => ({ ok: true, snapshot: { finalHost: 'other.example', beforeHtml: '<img data-pid="0" src="data:image/png;base64,AAAA">', beforeImages: [{ id: 0, role: 'photo', w: 1, h: 1, bytes: 1 }] } });
  assert.equal((await img.fetchStudioSiteImages({ siteUrl: 'https://a.example', path: '/' }, siteDeps({ snapshot }), l.logger)).images.length, 0);
  assert.equal((await img.fetchStudioSiteImages({ siteUrl: 'https://a.example', path: '//evil.example/x' }, siteDeps({ snapshot }), l.logger)).status, 'none');
  assert.equal((await img.fetchStudioSiteImages({ siteUrl: 'not a url', path: '/' }, siteDeps({ snapshot }), l.logger)).status, 'none');
});
test('SO2-TEST-09・AC-I-17: 30 枚・合計 10MB の入力でも 20 枚・4MB 以下に収まる', async () => {
  const one = (await img.reencodeStudioImage(await noisePng(500, 500)));
  assert.ok(one && one.bytes > 100 * 1024, `前提: 1 枚が大きい (${one?.bytes})`);
  const url = `data:image/${one.mime === 'image/webp' ? 'webp' : 'jpeg'};base64,${one.data.toString('base64')}`;
  // 同じ中身でも ID ごとに別の画像として扱われる（snapshot の目録は ID ごと）
  const tags = Array.from({ length: 30 }, (_, k) => `<img data-pid="${k}" src="${url}">`).join('');
  const snapshot = async () => ({ ok: true, snapshot: { finalHost: 'big.example', beforeHtml: `<body>${tags}</body>`, beforeImages: Array.from({ length: 30 }, (_, k) => ({ id: k, role: 'photo', w: 500, h: 500, bytes: url.length })) } });
  const r = await img.fetchStudioSiteImages({ siteUrl: 'https://big.example', path: '/' }, siteDeps({ snapshot }), logs().logger);
  assert.ok(r.images.length <= STUDIO_IMAGE_LIMITS.perRun);
  assert.ok(r.images.reduce((n, i) => n + i.bytes, 0) <= STUDIO_IMAGE_LIMITS.totalBytes);
  assert.equal(r.status, 'partial');
});

// ---------- ③④ Stitch の画像（SO2-TEST-01〜05・09） ----------
const ALLOW = [{ host: 'img.stitch.example', pathPrefix: '/g/' }];
test('許可リスト: 定数は空（Stitch の画像は取らない）。stitchImageUrls は空、fetch は 0 回', async () => {
  assert.deepEqual(freq('./lib/ai/shared/studioAiImages.js').STUDIO_STITCH_IMAGE_ALLOW, []);
  assert.deepEqual(img.stitchImageUrls(RAW), []);
  const before0 = hits.size;
  const m = await img.fetchStitchImages(['https://img.stitch.example/g/hero.png'], { resolve: fixed(PUB), route: route() }, { maxCount: 6, maxBytes: 1e6 }, logs().logger);
  assert.equal(m.size, 0); assert.equal(hits.size, before0);
});
test('SO2-TEST-04: 許可ホストの完全一致＋パス接頭辞だけ。evil サブドメイン・別パス・応答に無い URL は対象外', () => {
  assert.deepEqual(img.stitchImageUrls(RAW, ALLOW), [
    'https://img.stitch.example/g/logo.png', 'https://img.stitch.example/g/hero.png', 'https://img.stitch.example/g/card.png', 'https://img.stitch.example/g/bg.png',
  ]);
  assert.deepEqual(img.stitchImageUrls('<img src="https://img.stitch.example.evil.example/g/a.png"><img src="http://img.stitch.example/g/a.png"><img src="https://img.stitch.example/g/../x.png">', ALLOW), []);
});
test('SO2-TEST-02・05: 取得は鍵・Authorization・Cookie を付けず、302 は不採用（追わない）', async () => {
  const good = await png(400, 300);
  routes.set('img.stitch.example/g/ok.png', bin(good, 'image/png'));
  routes.set('img.stitch.example/g/ok.png?sig=SECRETSIG', bin(good, 'image/png'));
  routes.set('img.stitch.example/g/moved.png', (_q, s) => { s.writeHead(302, { Location: 'https://img.stitch.example/g/ok.png' }); s.end(); });
  seenHeaders.length = 0; const startOk = hit('img.stitch.example/g/ok.png');
  const m = await img.fetchStitchImages(['https://img.stitch.example/g/moved.png'], { resolve: fixed(PUB), route: route(), allow: ALLOW }, { maxCount: 6, maxBytes: 1e6 }, logs().logger);
  assert.equal(m.size, 0, '3xx は不採用'); assert.equal(hit('img.stitch.example/g/ok.png'), startOk, 'リダイレクト先へは行かない');
  const m2 = await img.fetchStitchImages(['https://img.stitch.example/g/ok.png?sig=SECRETSIG'], { resolve: fixed(PUB), route: route(), allow: ALLOW }, { maxCount: 6, maxBytes: 1e6 }, logs().logger);
  assert.equal(m2.size, 1);
  for (const { headers } of seenHeaders) for (const k of ['authorization', 'cookie', 'x-goog-api-key', 'x-api-key', 'proxy-authorization']) assert.equal(headers[k], undefined, k);
  const v = [...m2.values()][0]; assert.equal(v.source, 'stitch'); assert.equal(v.role, 'photo');
});
test('SO2-TEST-01・03: 私設 IP・メタデータ IP に解決される名前は取らない（毎回解決を検査）', async () => {
  routes.set('img.stitch.example/g/priv.png', bin(await png(100, 100), 'image/png'));
  const before1 = hit('img.stitch.example/g/priv.png');
  for (const ip of ['10.0.0.5', '169.254.169.254', '127.0.0.1', '192.168.1.1']) {
    const m = await img.fetchStitchImages(['https://img.stitch.example/g/priv.png'], { resolve: fixed(ip), route: route(), allow: ALLOW }, { maxCount: 6, maxBytes: 1e6 }, logs().logger);
    assert.equal(m.size, 0, ip);
  }
  // 1 回目は公開・2 回目は私設（rebinding）: 2 回目の接続は検査で落ちる
  let n = 0; const flip = async () => [{ address: (n += 1) === 1 ? PUB : '10.0.0.9', family: 4 }];
  const m = await img.fetchStitchImages(['https://img.stitch.example/g/priv.png', 'https://img.stitch.example/g/priv.png'], { resolve: flip, route: route(), allow: ALLOW }, { maxCount: 6, maxBytes: 1e6 }, logs().logger);
  assert.equal(m.size, 1, '公開の 1 回目だけ'); assert.equal(hit('img.stitch.example/g/priv.png'), before1 + 1);
  assert.equal(hit('169.254.169.254/'), 0);
});
test('SO2-TEST-09: 遅い応答は打ち切り・件数と合計バイトの予算を守る・壊れた/SVG/HTML は捨てる', async () => {
  for (let i = 0; i < 4; i += 1) routes.set(`img.stitch.example/g/n${i}.png`, bin(await png(300 + i, 200), 'image/png'));
  routes.set('img.stitch.example/g/svg.png', bin('<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/png'));
  routes.set('img.stitch.example/g/slow.png', () => { /* 応答しない */ });
  const urls = ['svg', 'slow', 'n0', 'n1', 'n2', 'n3'].map((k) => `https://img.stitch.example/g/${k}.png`);
  const t0 = Date.now();
  const m = await img.fetchStitchImages(urls, { resolve: fixed(PUB), route: route(), allow: ALLOW, perFetchMs: 400 }, { maxCount: 2, maxBytes: 1e6 }, logs().logger);
  assert.equal(m.size, 2, '件数の予算');
  assert.ok(Date.now() - t0 < 5000);
  const tiny = await img.fetchStitchImages(urls.slice(2), { resolve: fixed(PUB), route: route(), allow: ALLOW }, { maxCount: 6, maxBytes: 10 }, logs().logger);
  assert.equal(tiny.size, 0, '合計バイトの予算');
});

// ---------- ⑤ 割り当て（AC-I-03・05・M-3） ----------
const S1 = 'a'.repeat(64); const S2 = 'b'.repeat(64); const ST1 = 'c'.repeat(64); const ST2 = 'd'.repeat(64);
const BUILT = '<html><body><header><img data-pimg="0" src="data:," alt="" style="x"></header>'
  + '<img data-pimg="" src="data:," alt="" style="n"><div data-pbg="" style="background:none"></div><img hidden style="display:none" src="data:," alt="">'
  + '<img data-pimg="1" src="data:," alt=""><img data-pimg="" src="data:," alt=""></body></html>';
const RAW2 = '<html><body><header><img src="https://img.stitch.example/g/logo.png"></header>'
  + '<img src="https://img.stitch.example/g/hero.png"><div style="background-image:url(https://img.stitch.example/g/bg.png)"></div><img src="https://img.stitch.example/g/hidden.png">'
  + '<img src="https://img.stitch.example/g/s2.png"><img src="https://evil.example/g/card.png"></body></html>';
const SITE = [{ id: 0, sha: S1, role: 'logo' }, { id: 1, sha: S2, role: 'photo' }];
const STITCH = new Map([['https://img.stitch.example/g/hero.png', { sha: ST1 }], ['https://img.stitch.example/g/bg.png', { sha: ST2 }], ['https://img.stitch.example/g/card.png', { sha: ST1 }]]);

test('AC-I-03・M-3: 数値 ID→sha・空き枠へ k 番目の対応で Stitch の画像。ロゴ枠・隠した枠には入れない。許可外 URL の枠は空のまま', () => {
  const r = img.assignStudioImages({ built: BUILT, raw: RAW2, site: SITE, stitch: STITCH, allow: ALLOW });
  assert.match(r.html, new RegExp(`<img data-pimg="${S1}"`), 'ロゴは site');
  assert.match(r.html, new RegExp(`<img data-pimg="${ST1}" src="data:,"`), 'hero の枠');
  assert.match(r.html, new RegExp(`<div data-pbg="${ST2}"`), '背景の枠');
  assert.match(r.html, new RegExp(`<img data-pimg="${S2}"`));
  assert.match(r.html, /<img data-pimg="" src="data:," alt="">(<\/body>)/, '許可外 URL（evil）の枠は空のまま');
  assert.ok(!/hidden[^>]*data-pimg/.test(r.html));
  assert.deepEqual(r.refs.map((x) => [x.sha, x.role, x.source]), [[S1, 'logo', 'site'], [ST1, 'photo', 'stitch'], [ST2, 'photo', 'stitch'], [S2, 'photo', 'site']]);
  assert.equal(r.stitchUsed, 2);
  assert.deepEqual(studioImageRefs(r.html).sort(), [S1, S2, ST1, ST2].sort());
});
test('R-9: 生と built の <img> の数が合わないときは対応を使わず、許可済みの URL を文書の順に 1 枠 1 つ', () => {
  const raw = RAW2.replace('<img src="https://img.stitch.example/g/hidden.png">', '');
  const r = img.assignStudioImages({ built: BUILT, raw, site: SITE, stitch: STITCH, allow: ALLOW });
  assert.ok(r.stitchUsed >= 1);
  assert.ok(r.refs.every((x) => /^[0-9a-f]{64}$/.test(x.sha)));
});
test('AC-I-05: 出力の data-pimg / data-pbg は hex64 か空だけ（未知の数値 ID・細工した値は空になる）。raw 無しなら Stitch は入らない', () => {
  const built = '<img data-pimg="7" src="data:,"><img data-pimg="x&quot;y" src="data:,"><div data-pbg="9"></div><img data-pimg="" src="data:,">';
  const r = img.assignStudioImages({ built, raw: null, site: SITE, stitch: STITCH, allow: ALLOW });
  for (const m of r.html.matchAll(/data-p(?:img|bg)="([^"]*)"/g)) assert.match(m[1], /^(?:[0-9a-f]{64})?$/);
  assert.equal(r.refs.length, 0); assert.equal(r.stitchUsed, 0);
});

// ---------- ⑥⑦ 保存・GC（エミュレータ） ----------
const PID = 'pimg1'; const PK = 'a-shop';
const path = (s) => `projects/${PID}/studioAiPages/${PK}/studioAiImages/${s}`;
test('保存: sha を ID に create だけ。2 回目は already-exists として件数に出る（info）・文書は変わらない', async () => {
  const r1 = await img.reencodeStudioImage(await png(200, 120));
  const blob = { ...r1, role: 'photo', source: 'site' };
  const l = logs(); let clock = T;
  const a = await img.saveStudioImages(db, PID, PK, [blob, blob], { now: () => clock, log: l.logger });
  assert.deepEqual(a, { created: 1, existed: 0, failed: 0 });
  const doc = (await db.doc(path(r1.sha)).get()).data();
  assert.equal(doc.schemaVersion, 1); assert.equal(doc.mime, r1.mime); assert.equal(doc.bytes, r1.bytes); assert.equal(doc.createdAt, T);
  assert.ok(Buffer.from(doc.data).equals(r1.data)); assert.equal(sha(Buffer.from(doc.data)), r1.sha);
  clock += 1000;
  const b = await img.saveStudioImages(db, PID, PK, [blob], { now: () => clock, log: l.logger });
  assert.deepEqual(b, { created: 0, existed: 1, failed: 0 });
  assert.equal((await db.doc(path(r1.sha)).get()).data().createdAt, T, '上書きしない');
  assert.ok(l.logs.some((x) => x[1] === 'studio.images.saved' && x[2].existed === 1), '重複は件数をログに出す');
  const bad = await img.saveStudioImages(db, PID, PK, [{ ...blob, sha: 'e'.repeat(64) }], { now: () => clock, log: l.logger });
  assert.equal(bad.failed, 1, '中身と ID が違うものは書かない');
  assert.equal((await db.doc(path('e'.repeat(64))).get()).exists, false);
});
test('保存の関門（guard。1 枚ごとの TX）: 閉じていれば 1 枚も書かない。途中で閉じたらそれ以降を書かず、書いた分も消さない。読めなければ閉じる。新しい worker の同じ sha は消さない', async () => {
  const r1 = await img.reencodeStudioImage(await png(210, 130)); const r2 = await img.reencodeStudioImage(await png(220, 140));
  const b1 = { ...r1, role: 'photo', source: 'site' }; const b2 = { ...r2, role: 'photo', source: 'site' };
  const l = logs();
  const gref = db.doc(`projects/${PID}/studioAiGuardTest/g`); await gref.set({ open: true });
  const guard = (ok) => ({ refs: [gref], ok: ok ?? (([g]) => g.data()?.open === true) });
  // 1) 閉じている: 1 枚も書かない。新しい worker が先に作った同じ sha は残る（後始末の削除をしない）
  await db.doc(path(r1.sha)).set({ marker: 'newer-worker' });
  await gref.set({ open: false });
  const closed = await img.saveStudioImages(db, PID, PK, [b1, b2], { now: () => T, log: l.logger, guard: guard() });
  assert.deepEqual(closed, { created: 0, existed: 0, failed: 2, rejected: true });
  assert.equal((await db.doc(path(r2.sha)).get()).exists, false, '書かない');
  assert.equal((await db.doc(path(r1.sha)).get()).data().marker, 'newer-worker', '他の worker の文書を消さない');
  await db.doc(path(r1.sha)).delete();
  // 2) 開いている: 作る。既にある sha は existed
  await gref.set({ open: true });
  const ok = await img.saveStudioImages(db, PID, PK, [b1], { now: () => T, log: l.logger, guard: guard() });
  assert.deepEqual(ok, { created: 1, existed: 0, failed: 0 });
  const again = await img.saveStudioImages(db, PID, PK, [b1, b2], { now: () => T, log: l.logger, guard: guard() });
  assert.deepEqual([again.created, again.existed, again.failed], [1, 1, 0]);
  await db.doc(path(r1.sha)).delete(); await db.doc(path(r2.sha)).delete();
  // 3) 1 枚目の後で閉じる: 2 枚目以降は書かない・1 枚目は消さない
  let n = 0;
  const half = await img.saveStudioImages(db, PID, PK, [b1, b2], { now: () => T, log: l.logger, guard: guard(() => ++n === 1) });
  assert.equal(half.rejected, true); assert.equal(half.created, 1); assert.equal(half.failed, 1);
  assert.equal([r1.sha, r2.sha].filter(Boolean).length, 2);
  assert.equal(((await db.doc(path(r1.sha)).get()).exists ? 1 : 0) + ((await db.doc(path(r2.sha)).get()).exists ? 1 : 0), 1, '書いたのは 1 枚だけ');
  await db.doc(path(r1.sha)).delete().catch(() => {}); await db.doc(path(r2.sha)).delete().catch(() => {});
  // 4) 関門の判定が例外（読めない）: 書かない（閉じる側）
  const broken = await img.saveStudioImages(db, PID, PK, [b1, b2], { now: () => T, log: l.logger, guard: guard(() => { throw new Error('boom'); }) });
  assert.equal(broken.created, 0); assert.equal(broken.failed, 2);
  assert.equal((await db.doc(path(r1.sha)).get()).exists, false);
  assert.ok(l.logs.some((x) => x[1] === 'studio.images.save-rejected'), 'warn に出る');
});
test('GC: 参照が無く猶予（30 分）を過ぎたものだけ消す。参照ありと新しいものは残す', async () => {
  const mk = async (c, createdAt) => { const r = await img.reencodeStudioImage(await png(50 + c, 50)); await db.doc(path(r.sha)).set({ schemaVersion: 1, data: r.data, mime: r.mime, w: r.w, h: r.h, bytes: r.bytes, role: 'photo', source: 'site', createdAt }); return r.sha; };
  const now = T + 10 * 3_600_000;
  const old = await mk(1, now - 3_600_000); const keep = await mk(2, now - 3_600_000); const young = await mk(3, now - 60_000);
  const l = logs();
  const n = await img.gcStudioImages(db, PID, PK, new Set([keep]), { now: () => now, log: l.logger });
  assert.ok(n >= 1);
  assert.equal((await db.doc(path(old)).get()).exists, false); assert.equal((await db.doc(path(keep)).get()).exists, true); assert.equal((await db.doc(path(young)).get()).exists, true);
  assert.ok(l.logs.some((x) => x[1] === 'studio.images.gc' && x[2].deleted === n));
});

// ---------- SO2-TEST-26 ログに URL のパス・クエリ・本文・画像のバイトが無い ----------
test('SO2-TEST-26: 取得失敗・成功のどちらでも、ログに URL のパス・クエリ・ページ本文・画像のバイトが出ない', async () => {
  const l = logs();
  routes.set('img.stitch.example/g/leak-path-CANARYPATH.png', bin(await png(120, 90), 'image/png'));
  await img.fetchStitchImages([
    'https://img.stitch.example/g/leak-path-CANARYPATH.png?sig=CANARYQUERY', 'https://img.stitch.example/g/missing-CANARYPATH2.png?token=CANARYQUERY2', 'https://evil.example/g/x-CANARYPATH3.png',
  ], { resolve: fixed(PUB), route: route(), allow: ALLOW, perFetchMs: 500 }, { maxCount: 6, maxBytes: 1e6 }, l.logger, { pid: 'p1' });
  routes.set('leaky.example/CANARYSITEPATH', html('<html><body>CANARYBODYTEXT<img src="/x.png" alt="CANARYALT"></body></html>'));
  routes.set('leaky.example/x.png', bin(await png(60, 60), 'image/png'));
  await img.fetchStudioSiteImages({ siteUrl: 'https://leaky.example', path: '/CANARYSITEPATH' }, siteDeps(), l.logger, { pid: 'p1' });
  await img.fetchStudioSiteImages({ siteUrl: 'https://leaky.example', path: '/nothing-CANARYSITEPATH2' }, siteDeps(), l.logger, { pid: 'p1' });
  const r1 = await img.reencodeStudioImage(await png(33, 44));
  await img.saveStudioImages(db, PID, PK, [{ ...r1, role: 'photo', source: 'site' }], { now: () => T, log: l.logger });
  const dump = JSON.stringify(l.logs);
  assert.ok(l.logs.length >= 4, 'ログは出ている');
  for (const c of ['CANARYPATH', 'CANARYQUERY', 'CANARYSITEPATH', 'CANARYBODYTEXT', 'CANARYALT', 'sig=', 'token=', '/g/', 'base64', 'img.stitch.example', r1.data.toString('base64').slice(0, 40), r1.data.toString('hex').slice(0, 40)]) assert.ok(!dump.includes(c), `ログに ${c} が出ている`);
});
