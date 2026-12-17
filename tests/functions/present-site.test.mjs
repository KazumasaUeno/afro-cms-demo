// ライブ提案 U2 サイト取得と Before の安全化（functions/src/present/site.ts・sanitize.ts。PRESENT_LIVE_PLAN §7・§8 U2）。1 件 1 テスト・名前つき。
// DNS は解決関数を注入（実ネットワークに出ない）。取得先はローカルの HTTP サーバー（route で付け替える。URL と IP の検査の後でだけ効く）。
// エミュレータは使わない。PRESENT_TEST_LIB_DIR があればそこ（functions を別の outDir へビルドしたもの）から読む（既定は functions/lib）
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const { snapshotSite, createSiteFetcher, decodeHtml, IMAGE_CONCURRENCY } = req(join(libDir, 'present/site.js'));
const { sanitizeBeforeHtml, stylesheetHrefs, cleanCss, cssImportUrls, injectCspMeta, PRESENT_BEFORE_CSP, beforeImageUrls, inlineBeforeImages, remoteRefCount, BEFORE_IMAGE_LIMITS, BEFORE_UNHIDE_CSS, BEFORE_REVEAL_SELECTORS, BEFORE_REVEAL_EXCLUDE, BEFORE_SLIDER_CONTAINERS } = req(join(libDir, 'present/sanitize.js'));
const { SHRINK_STEPS } = req(join(libDir, 'present/shrink.js'));
// テスト用の画像を作る（functions の依存の sharp。本番の縮小も同じもの）
const sharp = createRequire(fileURLToPath(new URL('../../functions/package.json', import.meta.url)))('sharp');
const { PRESENT_TIMEOUTS, PRESENT_SIZE_LIMITS } = req(join(libDir, 'ai/shared/presentContract.js'));

const PUB4 = '93.184.216.34';
const fixed = (address) => async () => [{ address, family: 4 }];

let server;
let port;
const routes = new Map();
const hits = new Map();
before(async () => {
  server = createServer((rq, rs) => {
    const key = `${rq.headers.host}${rq.url}`;
    hits.set(key, (hits.get(key) ?? 0) + 1);
    const h = routes.get(key);
    if (!h) { rs.writeHead(404); rs.end(); return; }
    h(rq, rs);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
after(() => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }));

const deps = (resolveFn = fixed(PUB4), extra = {}) => ({ resolve: resolveFn, route: { address: '127.0.0.1', port }, ...extra });
const hit = (key) => hits.get(key) ?? 0;
const html = (body, type = 'text/html; charset=utf-8') => (_q, s) => { s.writeHead(200, type === null ? {} : { 'Content-Type': type }); s.end(body); };
const css = (body, delayMs = 0, counter) => (_q, s) => {
  if (counter) { counter.now++; counter.max = Math.max(counter.max, counter.now); }
  setTimeout(() => { if (counter) counter.now--; s.writeHead(200, { 'Content-Type': 'text/css' }); s.end(body); }, delayMs);
};
const redirect = (loc) => (_q, s) => { s.writeHead(302, { Location: loc }); s.end(); };
const hang = () => () => { /* 応答しない */ };
const headOf = (h) => /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(h)?.[1] ?? '';

// ---------- 正常 ----------
test('ok: outline（redact 済み）・CSS を取り込み（@import は 1 段）・script を消し・CSP meta を head の先頭へ', async () => {
  routes.set('ok.example/', html(`<!doctype html><html><head><title>求人 | 例</title>
    <link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="http://ok.example/sub/b.css">
    <script>alert(1)</script></head><body><nav><a href="/jobs">求人</a></nav><h1>はたらく</h1>
    <p>連絡は info@example.com まで</p><img src="/img/top.png" onerror="alert(2)"></body></html>`));
  routes.set('ok.example/a.css', css('@import url(/imp.css); body{color:red}'));
  routes.set('ok.example/sub/b.css', css('.h{background:url(bg.png)}'));
  routes.set('ok.example/imp.css', css('@import url(/deep.css); x{}'));
  routes.set('ok.example/deep.css', css('.deep{}'));
  const r = await snapshotSite('http://ok.example/', deps());
  assert.equal(r.ok, true);
  const s = r.snapshot;
  assert.equal(s.finalHost, 'ok.example');
  assert.equal(s.cssFiles, 3, 'a.css・b.css と a.css の @import（imp.css）');
  assert.equal(s.outline.title, '求人 | 例');
  assert.deepEqual(s.outline.headings, ['はたらく']);
  assert.deepEqual(s.outline.nav, ['求人']);
  assert.match(s.outline.body, /\[メール\]/);
  assert.doesNotMatch(s.outline.body, /info@example\.com/);
  assert.ok(s.bytes > 0);
  const b = s.beforeHtml;
  assert.doesNotMatch(b, /<script|alert\(|onerror/i);
  assert.match(b, /color:red/);
  // 画像（/img/top.png・/sub/bg.png）は 404 → 埋め込めないので外部の参照ごと消す（§15。絶対化は下の安全化の単体テストで見る）
  assert.equal(hit('ok.example/img/top.png'), 1, '画像はページの URL で絶対化して取りに行く');
  assert.equal(hit('ok.example/sub/bg.png'), 1, 'CSS の url() は CSS 自身の URL で絶対化して取りに行く');
  assert.doesNotMatch(b, /top\.png|bg\.png/);
  assert.match(b, /<img>/, 'onerror と取れなかった外部の src は消える');
  assert.ok(headOf(b).startsWith(`<meta http-equiv="Content-Security-Policy" content="${PRESENT_BEFORE_CSP.replace(/'/g, "'")}">`), 'CSP meta が head の最初の子');
  assert.equal(hit('ok.example/imp.css'), 1, '@import は 1 段だけ追う');
  assert.equal(hit('ok.example/deep.css'), 0, '2 段目の @import は追わない');
  assert.match(b, /<style> x\{\} body\{color:red\}<\/style>/, '@import の位置に中身を入れる');
  assert.doesNotMatch(b, /@import|\.deep/i);
  assert.equal(remoteRefCount(b), 0);
});

test('CSP: Before の CSP は計画 §7 の値（script-src なし・connect-src none・form-action none）', () => {
  assert.equal(PRESENT_BEFORE_CSP, "default-src 'none'; style-src 'unsafe-inline' https:; img-src https: data:; font-src https: data:; connect-src 'none'; form-action 'none'");
  assert.doesNotMatch(PRESENT_BEFORE_CSP, /script-src/);
});

test('CSS: 17 本のうち 15 本（cssFiles）だけを並行で取り、取れなかった link は残さない', async () => {
  const counter = { now: 0, max: 0 };
  const links = Array.from({ length: 17 }, (_, i) => `<link rel="stylesheet" href="/p${i}.css">`).join('');
  routes.set('par.example/', html(`<html><head>${links}</head><body>x</body></html>`));
  for (let i = 0; i < 17; i++) routes.set(`par.example/p${i}.css`, css(`.c${i}{}`, 200, counter));
  const t0 = Date.now();
  const r = await snapshotSite('http://par.example/', deps());
  const ms = Date.now() - t0;
  assert.equal(r.ok, true);
  assert.equal(PRESENT_SIZE_LIMITS.cssFiles, 15);
  assert.equal(r.snapshot.cssFiles, 15);
  assert.equal(Array.from({ length: 17 }, (_, i) => hit(`par.example/p${i}.css`)).reduce((n, x) => n + x, 0), 15);
  assert.equal(hit('par.example/p15.css') + hit('par.example/p16.css'), 0);
  assert.equal(counter.max, 15, '15 本が同時に取得中になる（並行）');
  assert.ok(ms < 1_500, `並行なら 200ms 台（直列なら 3,000ms 超）: ${ms}ms`);
  assert.doesNotMatch(r.snapshot.beforeHtml, /<link|p15\.css|p16\.css/);
});

test('CSS: 合計 cssTotalBytes（1.5 MB）を超える stylesheet は外す（入るものは後ろでも入る）', async () => {
  assert.equal(PRESENT_SIZE_LIMITS.cssTotalBytes, 1.5 * 1024 * 1024);
  const big = (k) => `.${k}{}` + 'a{}'.repeat(200 * 1024);
  routes.set('cssbig.example/', html('<html><head><link rel="stylesheet" href="/1.css"><link rel="stylesheet" href="/2.css"><link rel="stylesheet" href="/3.css"><link rel="stylesheet" href="/4.css"></head><body>x</body></html>'));
  for (const k of ['1', '2', '3']) routes.set(`cssbig.example/${k}.css`, css(big(`s${k}`)));
  routes.set('cssbig.example/4.css', css('.s4{}'));
  const r = await snapshotSite('http://cssbig.example/', deps());
  const b = r.snapshot.beforeHtml;
  assert.match(b, /\.s1\{\}/);
  assert.match(b, /\.s2\{\}/);
  assert.doesNotMatch(b, /\.s3\{\}/, '3 本目（合計 1.8 MB）は入らない');
  assert.match(b, /\.s4\{\}/, '後ろの小さいものは入る');
  assert.equal(r.snapshot.cssFiles, 3);
  assert.doesNotMatch(b, /<link/);
});

test('CSS: 別ホストの CSS も同じ検査で取り込む（0.57.3）。取れなかったもの（https の失敗）は link ごと消す', async () => {
  routes.set('cross.example/', html('<html><head><link rel="stylesheet" href="http://other.example/x.css" media="print"><link rel="stylesheet" href="https://cdn.example/a.css"></head><body>x</body></html>'));
  routes.set('other.example/x.css', css('.other{}'));
  const r = await snapshotSite('http://cross.example/', deps());
  assert.equal(r.ok, true);
  assert.equal(r.snapshot.cssFiles, 1);
  assert.equal(hit('other.example/x.css'), 1);
  assert.match(r.snapshot.beforeHtml, /<style media="print">\.other\{\}<\/style>/, 'link の media を引き継ぐ');
  assert.doesNotMatch(r.snapshot.beforeHtml, /<link|cdn\.example|other\.example/);
  assert.equal(remoteRefCount(r.snapshot.beforeHtml), 0);
});

test('CSS: 同じホスト名でもポート違い・認証情報つきの CSS は取らない（最初の URL も parseSiteUrl、host はポート込みで比べる。SEC-LOW1）', async () => {
  routes.set('pt.example/', html('<html><head><link rel="stylesheet" href="http://pt.example:8080/p.css"><link rel="stylesheet" href="http://u:p@pt.example/c.css"><link rel="stylesheet" href="/ok.css"></head><body>x</body></html>'));
  routes.set('pt.example:8080/p.css', css('.port{}'));
  routes.set('pt.example/c.css', css('.cred{}'));
  routes.set('pt.example/ok.css', css('.ok{}'));
  const r = await snapshotSite('http://pt.example/', deps());
  assert.equal(r.ok, true);
  assert.equal(hit('pt.example:8080/p.css'), 0);
  assert.equal(hit('pt.example/c.css'), 0);
  assert.equal(r.snapshot.cssFiles, 1);
  assert.match(r.snapshot.beforeHtml, /\.ok\{\}/);
  assert.doesNotMatch(r.snapshot.beforeHtml, /\.port|\.cred/);
});

test('CSS: リダイレクトは毎回検査して追う（別ホストも可・0.57.3）。@import の相対 URL はリダイレクト後の URL で解決', async () => {
  routes.set('cr.example/', html('<html><head><link rel="stylesheet" href="/r.css"><link rel="stylesheet" href="/same.css"></head><body>x</body></html>'));
  routes.set('cr.example/r.css', redirect('http://other2.example/sub/y.css'));
  routes.set('other2.example/sub/y.css', css('@import "z.css"; .other2{}'));
  routes.set('other2.example/sub/z.css', css('.z{}'));
  routes.set('cr.example/same.css', redirect('/real.css'));
  routes.set('cr.example/real.css', css('.real{}'));
  const r = await snapshotSite('http://cr.example/', deps());
  assert.equal(r.ok, true);
  assert.equal(hit('other2.example/sub/y.css'), 1);
  assert.equal(hit('other2.example/sub/z.css'), 1);
  assert.equal(r.snapshot.cssFiles, 3);
  assert.match(r.snapshot.beforeHtml, /\.real\{\}/);
  assert.match(r.snapshot.beforeHtml, /\.z\{\} \.other2\{\}/);
});

test('CSS: text/css 以外・私設へのリダイレクトは捨てる（ページは成功のまま）', async () => {
  routes.set('ct.example/', html('<html><head><link rel="stylesheet" href="/h.css"><link rel="stylesheet" href="/p.css"></head><body>x</body></html>'));
  routes.set('ct.example/h.css', html('<p>not css</p>'));
  routes.set('ct.example/p.css', redirect('http://inner.example/p.css'));
  const resolveFn = async (h) => [{ address: h === 'inner.example' ? '10.0.0.9' : PUB4, family: 4 }];
  const r = await snapshotSite('http://ct.example/', deps(resolveFn));
  assert.equal(r.ok, true);
  assert.equal(r.snapshot.cssFiles, 0);
});

// ---------- 締め切り ----------
test('締め切り: 既定は 18 秒（PRESENT_TIMEOUTS.siteFetchMs。画像の配信が遅いサイトの写真を落とさない・displayMs 20 秒の内側）', () => {
  assert.equal(PRESENT_TIMEOUTS.siteFetchMs, 18_000);
  assert.ok(PRESENT_TIMEOUTS.siteFetchMs < PRESENT_TIMEOUTS.displayMs);
});
test('締め切り: ページが応答しなければ url-timeout（締め切りで返る）', async () => {
  routes.set('slow.example/', hang());
  const t0 = Date.now();
  const r = await snapshotSite('http://slow.example/', deps(undefined, { deadlineMs: 300 }));
  assert.deepEqual(Object.keys(r).sort(), ['code', 'elapsedMs', 'ok']);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'url-timeout');
  assert.ok(Date.now() - t0 < 2_000);
});
test('締め切り: CSS が応答しなくても締め切りでページだけ返す', async () => {
  routes.set('slowcss.example/', html('<html><head><link rel="stylesheet" href="/s.css"></head><body>x</body></html>'));
  routes.set('slowcss.example/s.css', hang());
  const t0 = Date.now();
  const r = await snapshotSite('http://slowcss.example/', deps(undefined, { deadlineMs: 600 }));
  assert.equal(r.ok, true);
  assert.equal(r.snapshot.cssFiles, 0);
  assert.ok(Date.now() - t0 < 2_000);
});

// ---------- 拒否（AC13） ----------
test('拒否: 名前が私設の IP に解決される → url-blocked', async () => {
  const r = await snapshotSite('http://priv.example/', deps(fixed('10.0.0.1')));
  assert.equal(r.code, 'url-blocked');
});
test('拒否: IP リテラル・localhost → url-blocked、形が違う → url-invalid', async () => {
  assert.equal((await snapshotSite('http://127.0.0.1/', deps())).code, 'url-blocked');
  assert.equal((await snapshotSite('http://localhost/', deps())).code, 'url-blocked');
  assert.equal((await snapshotSite('not a url', deps())).code, 'url-invalid');
  assert.equal((await snapshotSite('file:///etc/passwd', deps())).code, 'url-blocked');
});
test('拒否: 公開 → 私設へのリダイレクト → url-blocked', async () => {
  routes.set('pub.example/go', redirect('http://inner.example/'));
  const resolveFn = async (h) => [{ address: h === 'inner.example' ? '169.254.169.254' : PUB4, family: 4 }];
  assert.equal((await snapshotSite('http://pub.example/go', deps(resolveFn))).code, 'url-blocked');
});
test('拒否: リダイレクト 4 回 → url-too-many-redirects', async () => {
  for (let i = 0; i < 4; i++) routes.set(`loop.example/l${i}`, redirect(`/l${i + 1}`));
  routes.set('loop.example/l4', html('<p>x</p>'));
  assert.equal((await snapshotSite('http://loop.example/l0', deps())).code, 'url-too-many-redirects');
});
test('拒否: HTML 以外（application/json）→ url-not-html', async () => {
  routes.set('json.example/', html('{"a":1}', 'application/json'));
  assert.equal((await snapshotSite('http://json.example/', deps())).code, 'url-not-html');
});
test('許可: Content-Type が無くても <!doctype html> で始まれば HTML', async () => {
  routes.set('notype.example/', html('<!doctype html><html><head><title>t</title></head><body>x</body></html>', null));
  assert.equal((await snapshotSite('http://notype.example/', deps())).ok, true);
});
test('拒否: 2 MB を超える → url-too-large', async () => {
  routes.set('big.example/', html('a'.repeat(2 * 1024 * 1024 + 10)));
  assert.equal((await snapshotSite('http://big.example/', deps())).code, 'url-too-large');
});
test('拒否: 404 → url-unreachable', async () => {
  assert.equal((await snapshotSite('http://none.example/missing', deps())).code, 'url-unreachable');
});
test('Before: 安全化後 4 MB（beforeTotalBytes）を超えたら beforeHtml は null（outline は返す）', async () => {
  assert.equal(PRESENT_SIZE_LIMITS.beforeTotalBytes, 4 * 1024 * 1024);
  // 属性の " は安全化で &quot;（6 バイト）になる: 1.9 MB のページ → 約 11 MB
  routes.set('fat.example/', html(`<html><head><title>大きい</title></head><body><p title='${'"'.repeat(1_900_000)}'>x</p></body></html>`));
  const r = await snapshotSite('http://fat.example/', deps());
  assert.equal(r.ok, true);
  assert.equal(r.snapshot.beforeHtml, null);
  assert.equal(r.snapshot.outline.title, '大きい');
});
// ---------- Before の画像の埋め込み（§15 決定 C） ----------
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const pngBytes = (n = 32, fill = 1) => Buffer.concat([Buffer.from(PNG_HEAD), Buffer.alloc(Math.max(0, n - 8), fill)]);
const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const webpBytes = Buffer.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1, 2]);
const img = (body, type = 'image/png') => (_q, s) => { s.writeHead(200, { 'Content-Type': type }); s.end(body); };
const dataUrlsIn = (h) => h.match(/data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+/g) ?? [];

test('画像: <img>・<style> と style 属性の url() を取得して data: に置き換え、別ホストも取る。srcset は消す', async () => {
  routes.set('pic.example/', html(`<html><head><style>.h{background:url(/bg.jpg)}</style></head><body>
    <img src="/a.png" srcset="/a2.png 2x" alt="A"><img src="http://cdn.pic.example/b.png" alt="B">
    <div style="background-image:url('/w.webp')">x</div></body></html>`));
  routes.set('pic.example/a.png', img(pngBytes(40)));
  routes.set('cdn.pic.example/b.png', img(pngBytes(50, 2)));
  routes.set('pic.example/bg.jpg', img(jpegBytes, 'image/jpeg'));
  routes.set('pic.example/w.webp', img(webpBytes, 'image/webp'));
  const r = await snapshotSite('http://pic.example/', deps());
  assert.equal(r.ok, true);
  const b = r.snapshot.beforeHtml;
  assert.match(b, /<img src="data:image\/png;base64,[^"]+" alt="A">/);
  assert.match(b, /<img src="data:image\/png;base64,[^"]+" alt="B">/, '別ホストの画像も（同じ検査で）取る');
  assert.match(b, /url\("data:image\/jpeg;base64,/);
  assert.match(b, /url\(&quot;data:image\/webp;base64,/);
  assert.doesNotMatch(b, /srcset|a2\.png/);
  assert.equal(hit('pic.example/a2.png'), 0, 'srcset の画像は取らない');
  assert.doesNotMatch(b, /src="https?:|url\("https?:|url\(&quot;https?:/, '外部の画像の参照が残らない');
  assert.ok(r.snapshot.bytes >= 40 + 50 + jpegBytes.length + webpBytes.length);
});

test('画像: SVG は sharp で PNG にして入れる（生の SVG は入れない）。GIF・偽の image/png・壊れた SVG・404 は消す', async () => {
  routes.set('bad.pic.example/', html(`<html><body><img src="/s.svg" alt="s"><img src="/g.gif" alt="g"><img src="/fake.png" alt="f"><img src="/none.png" alt="n"><img src="/ok.png" alt="o"><img src="/broken.svg" alt="b"></body></html>`));
  routes.set('bad.pic.example/s.svg', img('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" onload="alert(1)"><rect width="40" height="20" fill="#06c"/><image href="http://lan.pic.example/x.png" width="10" height="10"/></svg>', 'image/svg+xml'));
  routes.set('bad.pic.example/g.gif', img(Buffer.from('GIF89a\x01\x00\x01\x00'), 'image/gif'));
  routes.set('bad.pic.example/fake.png', img('<html>not an image</html>', 'image/png'));
  routes.set('bad.pic.example/ok.png', img(pngBytes()));
  routes.set('bad.pic.example/broken.svg', img('<svg xmlns="http://www.w3.org/2000/svg"><rect', 'image/svg+xml'));
  const b = (await snapshotSite('http://bad.pic.example/', deps())).snapshot.beforeHtml;
  for (const a of ['g', 'f', 'n', 'b']) assert.match(b, new RegExp(`<img alt="${a}">`), a);
  assert.match(b, /<img src="data:image\/png;base64,[^"]+" alt="o">/);
  // 0.58.0: 中身が png / jpeg / webp の Before 画像には data-pid が先に付く（imageInventory.ts）
  const svgPng = /<img (?:data-pid="\d+" )?src="data:image\/png;base64,([^"]+)" alt="s">/.exec(b);
  assert.ok(svgPng, 'SVG は PNG の data: になる');
  const png = Buffer.from(svgPng[1], 'base64');
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16), 80, 'density 144 で幅 2 倍（40 → 80）');
  assert.equal(dataUrlsIn(b).length, 2);
  assert.equal(hit('lan.pic.example/x.png'), 0, 'SVG の中の外部参照は読まない');
  assert.doesNotMatch(b, /svg\+xml|image\/gif|onload/);
});

test('画像: SVG の PNG 化は差し替えられる（例外・PNG 以外を返したら消す）', async () => {
  routes.set('rast.example/', html('<html><body><img src="/a.svg" alt="a"><img src="/b.svg" alt="b"></body></html>'));
  routes.set('rast.example/a.svg', img('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>', 'image/svg+xml'));
  routes.set('rast.example/b.svg', img('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>', 'image/svg+xml'));
  const rasterizeSvg = async (svg) => {
    if (Buffer.from(svg).toString().includes('width="1"')) throw new Error('boom');
    return Buffer.from('<svg/>');
  };
  const b = (await snapshotSite('http://rast.example/', deps(undefined, { rasterizeSvg }))).snapshot.beforeHtml;
  assert.match(b, /<img alt="a">/);
  assert.match(b, /<img alt="b">/);
  assert.equal(remoteRefCount(b), 0);
});

test('画像: 最大 20 枚だけ取る（ロゴ・<header> の中を先に、あとは文書の順）・1 枚 300 KB を超えて縮められない（壊れた）ものは消す', async () => {
  const tags = Array.from({ length: 22 }, (_, i) => `<img src="/i${i}.png" alt="${i}">`).join('');
  routes.set('many.pic.example/', html(`<html><body><img src="/big.png" alt="big">${tags}<header><img src="/h.png" alt="h"></header><footer><img src="/z/site-logo.png" alt="logo"></footer></body></html>`));
  routes.set('many.pic.example/big.png', img(pngBytes(BEFORE_IMAGE_LIMITS.maxBytes + 1)));
  routes.set('many.pic.example/h.png', img(pngBytes(16, 99)));
  routes.set('many.pic.example/z/site-logo.png', img(pngBytes(16, 98)));
  for (let i = 0; i < 22; i++) routes.set(`many.pic.example/i${i}.png`, img(pngBytes(16, i)));
  const b = (await snapshotSite('http://many.pic.example/', deps())).snapshot.beforeHtml;
  assert.deepEqual([BEFORE_IMAGE_LIMITS.maxImages, BEFORE_IMAGE_LIMITS.maxBytes, BEFORE_IMAGE_LIMITS.cssMaxBytes, BEFORE_IMAGE_LIMITS.totalBytes, BEFORE_IMAGE_LIMITS.fetchMaxBytes], [20, 300 * 1024, 150 * 1024, 4 * 1024 * 1024, 5 * 1024 * 1024]);
  assert.match(b, /<img src="data:image\/png;base64,[^"]+" alt="logo">/, 'ロゴは最後にあっても取る');
  assert.match(b, /<img src="data:image\/png;base64,[^"]+" alt="h">/, '<header> の中は先に取る');
  assert.equal(hit('many.pic.example/big.png'), 1);
  assert.match(b, /<img alt="big">/, '300 KB 超で縮められない（PNG として壊れている）ものは消す');
  for (let i = 0; i < 17; i++) assert.equal(hit(`many.pic.example/i${i}.png`), 1, `i${i}`);
  for (const i of [17, 18, 19, 20, 21]) {
    assert.equal(hit(`many.pic.example/i${i}.png`), 0, `21 枚目以降（i${i}）は取らない`);
    assert.match(b, new RegExp(`<img alt="${i}">`));
  }
  assert.equal(dataUrlsIn(b).length, 19);
  assert.equal(remoteRefCount(b), 0);
});

test('画像: 合計 4 MB まで・Before 全体が 4 MB を超えるなら後ろの画像から外す（画像を外せば収まるなら null にしない）', async () => {
  const n = 290 * 1024;
  const tags = Array.from({ length: 16 }, (_, i) => `<img src="/h${i}.png" alt="${i}">`).join('');
  routes.set('heavy.pic.example/', html(`<html><head><title>重い</title></head><body>${tags}</body></html>`));
  for (let i = 0; i < 16; i++) routes.set(`heavy.pic.example/h${i}.png`, img(pngBytes(n, i + 1)));
  const r = await snapshotSite('http://heavy.pic.example/', deps());
  const b = r.snapshot.beforeHtml;
  assert.notEqual(b, null);
  assert.ok(Buffer.byteLength(b, 'utf8') <= PRESENT_SIZE_LIMITS.beforeTotalBytes);
  const per = Math.ceil(n / 3) * 4;
  const expected = Math.floor((PRESENT_SIZE_LIMITS.beforeTotalBytes - 2_000) / per);
  assert.equal(dataUrlsIn(b).length, expected, '収まる枚数だけ残す');
  for (let i = 0; i < 16; i++) assert.equal(new RegExp(`<img src="data:[^"]+" alt="${i}">`).test(b), i < expected, `先頭から残す（${i}）`);
  assert.ok(expected * n <= BEFORE_IMAGE_LIMITS.totalBytes);
});

test('画像: 私設の IP に解決されるホスト・私設へのリダイレクトは取らずに消す（ページは成功のまま）', async () => {
  routes.set('ssrf.pic.example/', html(`<html><body><img src="http://lan.pic.example/x.png" alt="lan"><img src="/r.png" alt="redir"><img src="http://127.0.0.1/y.png" alt="lit"></body></html>`));
  routes.set('lan.pic.example/x.png', img(pngBytes()));
  routes.set('ssrf.pic.example/r.png', redirect('http://lan.pic.example/x.png'));
  const resolveFn = async (name) => [{ address: name === 'lan.pic.example' ? '192.168.1.10' : PUB4, family: 4 }];
  const r = await snapshotSite('http://ssrf.pic.example/', deps(resolveFn));
  assert.equal(r.ok, true);
  const b = r.snapshot.beforeHtml;
  assert.equal(hit('lan.pic.example/x.png'), 0, '私設の IP へは接続しない');
  for (const a of ['lan', 'redir', 'lit']) assert.match(b, new RegExp(`<img alt="${a}">`), a);
  assert.equal(dataUrlsIn(b).length, 0);
});

test('画像: 応答しない画像は全体の締め切りで諦めてページを返す・console へ何も出さない', async () => {
  routes.set('slowimg.example/', html('<html><body><img src="/hang.png" alt="h"><img src="/ok.png" alt="o"></body></html>'));
  routes.set('slowimg.example/hang.png', hang());
  routes.set('slowimg.example/ok.png', img(pngBytes()));
  const calls = [];
  const orig = {};
  for (const k of ['log', 'info', 'warn', 'error', 'debug']) { orig[k] = console[k]; console[k] = (...a) => calls.push(a); }
  const t0 = Date.now();
  let r;
  try {
    r = await snapshotSite('http://slowimg.example/', deps(undefined, { deadlineMs: 800 }));
  } finally {
    for (const k of Object.keys(orig)) console[k] = orig[k];
  }
  assert.ok(Date.now() - t0 < 2_500);
  assert.equal(r.ok, true);
  assert.match(r.snapshot.beforeHtml, /<img alt="h">/);
  assert.match(r.snapshot.beforeHtml, /<img src="data:image\/png;base64,[^"]+" alt="o">/);
  assert.equal(calls.length, 0);
});

test('画像（純粋関数）: beforeImageUrls は <img> を先・CSS を後・重複なし・data: は数えない。inlineBeforeImages は poster・svg の href・background 属性の外部 URL も消す', () => {
  const safe = S(`<head><style>.a{background:url(/c.png)}</style></head><body><div style="background:url(/b.png)"></div>
    <img src="/a.png"><img src="/a.png"><img src="data:image/png;base64,AAAA"><video poster="/p.png"></video>
    <svg><image href="https://x.example/i.png"></image></svg><table background="/t.png"></table><a href="https://site.example/">link</a></body>`);
  assert.deepEqual(beforeImageUrls(safe), ['https://site.example/a.png', 'https://site.example/c.png', 'https://site.example/b.png']);
  const out = inlineBeforeImages(safe, new Map([['https://site.example/a.png', 'data:image/png;base64,QQ==']]));
  assert.equal((out.match(/<img src="data:image\/png;base64,QQ==">/g) ?? []).length, 2);
  assert.match(out, /<img src="data:image\/png;base64,AAAA">/, '元からある data: はそのまま');
  assert.doesNotMatch(out, /p\.png|x\.example|t\.png|c\.png|b\.png/);
  assert.match(out, /<a href="https:\/\/site\.example\/">/, 'リンクは消さない');
  assert.ok(out.includes(`<meta http-equiv="Content-Security-Policy"`), 'CSP meta は残る');
});

// ---------- 自己完結の Before（0.57.3。aigran-recruit.net を模した形） ----------
test('aigran 型: CSS 7 本 + 別ホスト 1 本 + @import・<style> の @import・隠れた body・別ホストの SVG ロゴ → 外部の参照が 0 で、ルートを見せる上書きが最後', async () => {
  const links = Array.from({ length: 7 }, (_, i) => `<link rel="stylesheet" type="text/css" href="/jobfind-pc/css/c${i}.css?2026">`).join('\n');
  routes.set('aig.example/jobfind-pc/', html(`<!doctype html><html><head><title>求人</title>${links}
    <link rel="stylesheet" href="http://cdn.aig.example/x.css">
    <style title="speedup">@import url("/jobfind-pc/css/inline-imp.css"); body:not(.fadein){height:auto} body::before{content:"";position:absolute;inset:0;background:#fff;z-index:1000000} body.fadein::before{content:none}</style>
    </head><body id="pagetop"><div id="container"><header class="l-header"><a href="/"><img src="http://cdn.aig.example/logo.svg" alt="ロゴ"></a></header>
    <main><h1 class="kv">保育士募集</h1><img src="/p.png" alt="写真"></main></div>
    <div class="modal" style="visibility:hidden">m</div></body></html>`));
  for (let i = 0; i < 7; i++) {
    const body = i === 0 ? '@import url("../original/orig.css"); .c0{}' : i === 1 ? '@font-face{font-family:x;src:url(f.woff2) format("woff2"),url("f.ttf")} .c1{font-family:x;background:url(bg-small.png)}' : i === 2 ? '.l-header{opacity:0} .hero{background-image:url(/jobfind-pc/bg-big.jpg)} body{opacity:0}' : `.c${i}{}`;
    routes.set(`aig.example/jobfind-pc/css/c${i}.css?2026`, css(body));
  }
  routes.set('aig.example/jobfind-pc/original/orig.css', css('.orig{color:#123}'));
  routes.set('aig.example/jobfind-pc/css/inline-imp.css', css('.inlineimp{}'));
  routes.set('cdn.aig.example/x.css', css('.cdn{}'));
  routes.set('cdn.aig.example/logo.svg', img('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 170 40" width="170" height="40"><rect width="170" height="40" fill="#168cd6"/></svg>', 'image/svg+xml'));
  routes.set('aig.example/jobfind-pc/css/bg-small.png', img(pngBytes(1000, 7)));
  routes.set('aig.example/jobfind-pc/bg-big.jpg', img(Buffer.concat([jpegBytes, Buffer.alloc(BEFORE_IMAGE_LIMITS.cssMaxBytes)]), 'image/jpeg'));
  routes.set('aig.example/p.png', img(pngBytes(64, 3)));
  const r = await snapshotSite('http://aig.example/jobfind-pc/', deps());
  assert.equal(r.ok, true);
  const b = r.snapshot.beforeHtml;
  assert.equal(r.snapshot.cssFiles, 10, '7 本 + 別ホスト 1 本 + @import 1 本 + <style> の @import 1 本');
  for (const sel of ['.c0', '.c1', '.c3', '.c6', '.orig', '.inlineimp', '.cdn']) assert.ok(b.includes(sel + '{'), sel);
  assert.equal(remoteRefCount(b), 0, '外部の参照が残らない');
  assert.doesNotMatch(b, /<link|@import|@font-face|\.woff2|\.ttf|https?:\/\/[^"\s]*\.(css|svg|png|jpg)/i);
  assert.match(b, /<img (?:data-pid="\d+" )?src="data:image\/png;base64,[^"]+" alt="ロゴ">/,'別ホストの SVG ロゴを PNG で入れる');
  assert.match(b, /<img src="data:image\/png;base64,[^"]+" alt="写真">/);
  assert.match(b, /url\("data:image\/png;base64,/, '150 KB 以下の背景は data:');
  assert.match(b, /\.hero\{background-image:url\(\)\}/, '150 KB を超えて縮められない（JPEG として壊れている）背景は消す');
  assert.equal(hit('aig.example/jobfind-pc/css/f.woff2') + hit('aig.example/jobfind-pc/css/f.ttf'), 0, 'フォントは取りに行かない');
  assert.ok(b.endsWith(`<style>${BEFORE_UNHIDE_CSS}</style>`), 'ルートを見せる上書きが最後');
  assert.match(BEFORE_UNHIDE_CSS, /html,body[^{]*\{opacity:1!important;visibility:visible!important\}/);
  assert.match(BEFORE_UNHIDE_CSS, /body::before,body::after\{content:none!important\}/);
  assert.match(BEFORE_UNHIDE_CSS, /header,main[^{]*\{opacity:1!important\}/);
  // 見せる側のセレクタ（:not(...) を除いた部分）にモーダル・メニュー・ドロワー等が無い
  assert.doesNotMatch(BEFORE_UNHIDE_CSS.replace(/:not\([^()]*\)/g, ''), /modal|menu|drawer|nav|dialog|body>\*/i, 'モーダル・メニュー・ドロワーは見せない');
  assert.match(b, /<div class="modal" style="visibility:hidden">/, 'モーダルの隠しはそのまま');
  assert.ok(headOf(b).startsWith('<meta http-equiv="Content-Security-Policy"'));
});

// ---------- 0.59.0 C2 siteStyle（取得済みの CSS と HTML から。新しい通信なし。色は合成） ----------
test('siteStyle: 取得した stylesheet・<style>・style 属性から色と書体の種類を決める（追加の取得なし）。CSS が無ければ null で成功のまま', async () => {
  routes.set('style.example/', html(`<!doctype html><html><head><link rel="stylesheet" href="/s.css"><style>header{background:#0f766e}</style></head>
    <body><h1 style="color:#b45309">見出し</h1></body></html>`));
  routes.set('style.example/s.css', css('body{background:#fdfaf0;color:#222;font-family:"Noto Serif JP",serif} .bg{background:url(/nope.png)}'));
  const r = await snapshotSite('http://style.example/', deps());
  assert.equal(r.ok, true);
  assert.deepEqual(r.snapshot.siteStyle, { bg: '#FDFAF0', text: '#222222', primary: '#0F766E', accent: '#B45309', fontKind: 'serif' });
  assert.equal(hit('style.example/s.css'), 1, 'CSS は 1 回だけ取る');
  routes.set('nostyle.example/', html('<html><body><p>本文</p></body></html>'));
  const n = await snapshotSite('http://nostyle.example/', deps());
  assert.equal(n.ok, true);
  assert.equal(n.snapshot.siteStyle, null);
});

// ---------- 大きな写真の縮小（0.57.3 G1: aigran の img_mv01.jpg 909 KB・digital.go.jp の 3.4 MB が消えていた） ----------
/** 縞と雑音の写真もどき（圧縮しにくい。channels 3 = 透過なし / 4 = 透過あり） */
async function photo(width, height, channels, format, quality = 92) {
  const raw = Buffer.alloc(width * height * channels);
  let x = 12345;
  for (let i = 0; i < raw.length; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    raw[i] = channels === 4 && i % 4 === 3 ? (i % 8 === 3 ? 255 : 128) : ((i % (width * channels)) + (x >> 20)) & 255;
  }
  const s = sharp(raw, { raw: { width, height, channels } });
  return format === 'png' ? s.png().toBuffer() : s.jpeg({ quality }).toBuffer();
}
const dataUrlOf = (b, re) => { const m = re.exec(b); return m ? Buffer.from(m[1], 'base64') : null; };

test('画像（縮小）: 300 KB を超える <img> の JPEG は sharp で幅 1200 の JPEG に縮めて入れる・透過のある CSS の背景 PNG は WebP にして 150 KB 以下で入れる', async () => {
  const big = await photo(2400, 1600, 3, 'jpeg');
  const alphaPng = await photo(1600, 600, 4, 'png');
  assert.ok(big.length > BEFORE_IMAGE_LIMITS.maxBytes && big.length <= BEFORE_IMAGE_LIMITS.fetchMaxBytes, `前提: ${big.length}`);
  assert.ok(alphaPng.length > BEFORE_IMAGE_LIMITS.cssMaxBytes && alphaPng.length <= BEFORE_IMAGE_LIMITS.fetchMaxBytes, `前提: ${alphaPng.length}`);
  routes.set('shrink.example/', html('<html><head><style>.kv{background:url(/kv.png)}</style></head><body><img src="/mv.jpg" alt="mv"><div class="kv">x</div></body></html>'));
  routes.set('shrink.example/mv.jpg', img(big, 'image/jpeg'));
  routes.set('shrink.example/kv.png', img(alphaPng));
  const r = await snapshotSite('http://shrink.example/', deps());
  const b = r.snapshot.beforeHtml;
  const jpg = dataUrlOf(b, /<img (?:data-pid="\d+" )?src="data:image\/jpeg;base64,([^"]+)" alt="mv">/);
  assert.ok(jpg, '縮めた JPEG を入れる');
  assert.ok(jpg.length <= BEFORE_IMAGE_LIMITS.maxBytes);
  const m1 = await sharp(jpg).metadata();
  assert.equal(m1.format, 'jpeg');
  assert.ok(m1.width <= SHRINK_STEPS[0].width && m1.width >= SHRINK_STEPS[1].width, `幅 ${m1.width}`);
  const webp = dataUrlOf(b, /url\("data:image\/webp;base64,([^"]+)"\)/);
  assert.ok(webp, '透過ありは WebP');
  assert.ok(webp.length <= BEFORE_IMAGE_LIMITS.cssMaxBytes);
  const m2 = await sharp(webp).metadata();
  assert.equal(m2.hasAlpha, true, '透過を保つ');
  assert.ok(m2.width <= SHRINK_STEPS[0].width);
  assert.equal(remoteRefCount(b), 0);
  assert.ok(r.snapshot.bytes >= big.length + alphaPng.length, 'bytes は受け取ったバイト（縮める前）');
});

test('画像（縮小）: 縮小の失敗・縮めても上限を超える・画像でない結果は消す。上限以下は縮めない。5 MB を超える画像は縮めずに消す', async () => {
  const over = pngBytes(BEFORE_IMAGE_LIMITS.maxBytes + 10, 5);
  routes.set('shrinkx.example/', html('<html><body><img src="/fail.png" alt="fail"><img src="/still.png" alt="still"><img src="/junk.png" alt="junk"><img src="/ok.png" alt="ok"><img src="/small.png" alt="small"><img src="/huge.jpg" alt="huge"></body></html>'));
  for (const n of ['fail', 'still', 'junk', 'ok']) routes.set(`shrinkx.example/${n}.png`, img(Buffer.concat([over, Buffer.from(n)])));
  routes.set('shrinkx.example/small.png', img(pngBytes(100, 6)));
  routes.set('shrinkx.example/huge.jpg', img(Buffer.concat([jpegBytes, Buffer.alloc(BEFORE_IMAGE_LIMITS.fetchMaxBytes)]), 'image/jpeg'));
  const calls = [];
  const shrinkImage = async (bytes, maxBytes) => {
    const tag = Buffer.from(bytes.subarray(bytes.length - 5)).toString().replace(/^.*?(fail|still|junk|ok)$/, '$1');
    calls.push([tag, maxBytes]);
    if (tag === 'fail') throw new Error('boom');
    if (tag === 'still') return pngBytes(maxBytes + 1, 7);
    if (tag === 'junk') return Buffer.from('<html>');
    return Buffer.concat([jpegBytes, Buffer.alloc(100)]);
  };
  const b = (await snapshotSite('http://shrinkx.example/', deps(undefined, { shrinkImage }))).snapshot.beforeHtml;
  assert.deepEqual(calls.map((c) => c[0]).sort(), ['fail', 'junk', 'ok', 'still'], '上限を超えたものだけ縮める（small・5 MB 超は呼ばない）');
  assert.ok(calls.every((c) => c[1] === BEFORE_IMAGE_LIMITS.maxBytes), '<img> の上限で縮める');
  for (const a of ['fail', 'still', 'junk', 'huge']) assert.match(b, new RegExp(`<img alt="${a}">`), a);
  assert.match(b, /<img src="data:image\/jpeg;base64,[^"]+" alt="ok">/, '縮めた結果の型は先頭のバイトで決める');
  assert.match(b, /<img src="data:image\/png;base64,[^"]+" alt="small">/);
  assert.equal(remoteRefCount(b), 0);
});

test('画像（縮小）: 本物の縮小でも、壊れた JPEG は消す（例外を外へ出さない）', async () => {
  routes.set('shrinkbad.example/', html('<html><body><img src="/bad.jpg" alt="bad"></body></html>'));
  routes.set('shrinkbad.example/bad.jpg', img(Buffer.concat([jpegBytes, Buffer.alloc(BEFORE_IMAGE_LIMITS.maxBytes)]), 'image/jpeg'));
  const r = await snapshotSite('http://shrinkbad.example/', deps());
  assert.equal(r.ok, true);
  assert.match(r.snapshot.beforeHtml, /<img alt="bad">/);
});

test(`画像: 同時に取るのは 6 枚まで（受け取ったままのバイトを抑える）・優先の順に全部取る`, async () => {
  const counter = { now: 0, max: 0 };
  const slow = (body) => (_q, s) => { counter.now++; counter.max = Math.max(counter.max, counter.now); setTimeout(() => { counter.now--; s.writeHead(200, { 'Content-Type': 'image/png' }); s.end(body); }, 60); };
  const tags = Array.from({ length: 14 }, (_, i) => `<img src="/c${i}.png" alt="${i}">`).join('');
  routes.set('conc.pic.example/', html(`<html><body>${tags}</body></html>`));
  for (let i = 0; i < 14; i++) routes.set(`conc.pic.example/c${i}.png`, slow(pngBytes(32, i + 1)));
  const b = (await snapshotSite('http://conc.pic.example/', deps())).snapshot.beforeHtml;
  assert.equal(IMAGE_CONCURRENCY, 6);
  assert.ok(counter.max <= IMAGE_CONCURRENCY && counter.max >= 2, `同時 ${counter.max}`);
  assert.equal(dataUrlsIn(b).length, 14);
});

// ---------- スクロール・読み込みの演出（0.57.3 G2: aigran の .js-mvAnimTarget2/3/7 が隠れたまま） ----------
test('見せる上書き: 演出の「出す前」（AOS・WOW・fadein・inview・js-*anim*）は opacity / visibility / transform を戻す。モーダル・メニュー・ナビ等は除き、display は変えない', () => {
  const rule = BEFORE_UNHIDE_CSS.split('}').find((r) => r.startsWith(':is('));
  assert.ok(rule, '演出の規則がある');
  assert.ok(rule.endsWith('{opacity:1!important;visibility:visible!important;transform:none!important'));
  for (const sel of ['[data-aos]', '.wow', '[class*="fadein" i]', '[class*="inview" i]', '[class*="js-"][class*="anim" i]']) {
    assert.ok(BEFORE_REVEAL_SELECTORS.includes(sel) && rule.includes(sel), sel);
  }
  for (const x of ['nav', 'dialog', '[role="dialog"]', '[aria-modal]', '[class*="modal" i]', '[class*="menu" i]', '[class*="drawer" i]', '[class*="nav" i]', '[class*="overlay" i]']) {
    assert.ok(BEFORE_REVEAL_EXCLUDE.includes(x) && rule.includes(`:not(${x})`), x);
  }
  // display は「隠す方向」だけ（スライダーの 2 枚目以降の display:none）。見せる方向（display:block 等）には変えない
  assert.deepEqual([...BEFORE_UNHIDE_CSS.matchAll(/display:([a-z-]+)/gi)].map((m) => m[1]), ['none'], 'display は none だけ（display:none の nav#spnavi.c-navi は隠れたまま）');
  // aigran 型の Before で、上書きが最後・ナビの隠しはそのまま
  const out = sanitizeBeforeHtml('<head></head><body><header class="l-header js-mvAnimTarget2">h</header><nav id="spnavi" class="c-navi" style="display:none">n</nav><p class="kv-catch js-mvAnimTarget3">c</p></body>', { baseUrl: base, selfContained: true });
  assert.ok(out.endsWith(`<style>${BEFORE_UNHIDE_CSS}</style>`));
  assert.match(out, /<nav id="spnavi" class="c-navi" style="display:none">/);
});

test('cleanCss / cssImportUrls: @import は imports にあるものだけ中身にする（media は @media で包む・危険な media は捨てる・中身は再処理しない）', () => {
  const b = new URL('https://site.example/css/main.css');
  assert.deepEqual(cssImportUrls('/* @import "c.css"; */ @import url(a.css) screen; @import "/b.css"; @import url(javascript:x);', b), ['https://site.example/css/a.css', 'https://site.example/b.css']);
  const imports = new Map([['https://site.example/css/a.css', '.a{}'], ['https://site.example/b.css', '.b{}'], ['https://site.example/css/e.css', '.e{}']]);
  const out = cleanCss('@import url(a.css) screen and (max-width: 600px); @import "/b.css"; @import "e.css" all}</style><script>; @import "missing.css"; .m{}', b, imports);
  assert.match(out, /^@media screen and \(max-width: 600px\)\{\.a\{\}\} \.b\{\}/);
  assert.doesNotMatch(out, /\.e\{\}|missing|@import|<\/style/);
  assert.match(out, /\.m\{\}$/);
  assert.equal(cleanCss('@import "a.css"; .x{}', b), ' .x{}', 'imports が無ければ従来どおり消す');
});

test('sanitize: selfContained でなければ https の link は残す（Stitch の HTML）・selfContained なら消して上書きを足す', () => {
  const src = '<head><link rel="stylesheet" href="https://fonts.example/a.css"></head><body>x</body>';
  assert.match(S(src), /<link rel="stylesheet" href="https:\/\/fonts\.example\/a\.css">/);
  assert.doesNotMatch(S(src), /opacity:1!important/);
  const sc = sanitizeBeforeHtml(src, { baseUrl: base, selfContained: true });
  assert.doesNotMatch(sc, /<link/);
  assert.ok(sc.endsWith(`<style>${BEFORE_UNHIDE_CSS}</style>`));
});

test('remoteRefCount: src・srcset・link の href・style の url()・<style> の url() と @import を数え、a の href・data: は数えない', () => {
  assert.equal(remoteRefCount('<a href="https://x.example/">a</a><img src="data:image/png;base64,AA"><style>.a{background:url("data:image/png;base64,AA")}</style>'), 0);
  assert.equal(remoteRefCount('<img src="https://x/a.png"><img srcset="//x/b.png 2x"><link rel="stylesheet" href="https://x/c.css"><div style="background:url(&quot;https://x/d.png&quot;)"></div><style>@import "e.css"; .a{background:url(https://x/f.png)}</style><video poster="http://x/p.png"></video>'), 7);
});

test('文字コード: Shift_JIS のページを読める（Content-Type の charset）', async () => {
  routes.set('sjis.example/', (_q, s) => {
    s.writeHead(200, { 'Content-Type': 'text/html; charset=Shift_JIS' });
    s.end(Buffer.concat([Buffer.from('<html><head><title>'), Buffer.from([0x82, 0xa0]), Buffer.from('</title></head><body>x</body></html>')]));
  });
  const r = await snapshotSite('http://sjis.example/', deps());
  assert.equal(r.snapshot.outline.title, 'あ');
  assert.equal(decodeHtml(Buffer.from('<meta charset="unknown-x">abc'), ''), '<meta charset="unknown-x">abc');
});
test('ログ: 成功・失敗ともに console へ何も出さない（ページの中身・例外の文言を記録しない）', async () => {
  const calls = [];
  const orig = {};
  for (const k of ['log', 'info', 'warn', 'error', 'debug']) { orig[k] = console[k]; console[k] = (...a) => calls.push(a); }
  try {
    routes.set('quiet.example/', html('<html><body>secret-body-text</body></html>'));
    await snapshotSite('http://quiet.example/', deps());
    await snapshotSite('http://priv.example/', deps(fixed('10.0.0.1')));
    await snapshotSite('http://slow.example/', deps(undefined, { deadlineMs: 50 }));
  } finally {
    for (const k of Object.keys(orig)) console[k] = orig[k];
  }
  assert.equal(calls.length, 0);
});
test('createSiteFetcher: SiteFetcher の形（snapshot を持つ）', () => {
  const f = createSiteFetcher(deps());
  assert.equal(typeof f.snapshot, 'function');
});

// ---------- 安全化（sanitize.ts） ----------
const base = new URL('https://site.example/dir/page.html');
const S = (h, stylesheets) => sanitizeBeforeHtml(h, { baseUrl: base, stylesheets });

test('安全化: script は全部消す（外部・インライン・svg 内・閉じタグなし）', () => {
  const out = S('<head></head><body><script src="https://cdn.tailwindcss.com"></script><script>a()</script><svg><script>b()</script></svg><p>keep</p><script>c()');
  assert.doesNotMatch(out, /<script|a\(\)|b\(\)|c\(\)|tailwind/i);
  assert.match(out, /<p>keep<\/p>/);
});
test('安全化: on* 属性・srcdoc・formaction を消す', () => {
  const out = S('<img src="a.png" onerror="x()" OnLoad="y()"><div onclick=z()>t</div><button formaction="https://e.example/">b</button><a srcdoc="&lt;b&gt;x">a</a>');
  assert.doesNotMatch(out, /onerror|onload|onclick|formaction|srcdoc|x\(\)|y\(\)|z\(\)/i);
});
test('安全化: javascript: / vbscript: / data:text/html の URL を消す（実体参照・空白で隠しても）', () => {
  const out = S('<a href="javascript:alert(1)">1</a><a href="&#106;avascript:alert(2)">2</a><a href=" java\tscript:alert(3)">3</a><a href="vbscript:x">4</a><a href="data:text/html,<b>">5</a><form action="javascript:x"></form>');
  assert.doesNotMatch(out, /javascript|vbscript|data:text/i);
  assert.equal((out.match(/<a>/g) ?? []).length, 5);
});
test('安全化: iframe / object / embed / base / meta refresh / 既存の CSP meta を消す', () => {
  const out = S('<head><base href="https://evil.example/"><meta http-equiv="refresh" content="0;url=https://evil.example/"><meta http-equiv="Content-Security-Policy" content="default-src *"><meta name="description" content="d"></head><body><iframe src="https://e.example/"></iframe><object data="x.swf"><param name="a"></object><embed src="x.swf"></body>');
  assert.doesNotMatch(out, /<base|refresh|default-src \*|<iframe|<object|<embed|<param/i);
  assert.match(out, /<meta name="description" content="d">/);
  assert.equal((out.match(/Content-Security-Policy/g) ?? []).length, 1);
});
test('安全化: 形の壊れた <meta http-equiv=refresh（引用符が閉じない）は文字として無害化', () => {
  const out = S(`<head><meta http-equiv="refresh" content='0;url=https://evil.example/></head><body>x</body>`);
  assert.doesNotMatch(out, /<meta http-equiv="refresh"/i);
  assert.match(out, /&lt;meta/);
});
test('安全化: style の @import（エスケープ綴りも）・expression・javascript: の url() を消し、url() を絶対化', () => {
  const out = S('<head><style>@import "https://e.example/a.css"; @\\69mport url(x.css); .a{width:expression(alert(1));background:url(javascript:alert(2))} .b{background:url(../img/b.png)}</style></head><body><p style="background:url(c.png);behavior:url(x.htc)">p</p></body>');
  assert.doesNotMatch(out, /@import|@\\69|expression\(|javascript:|behavior/i);
  assert.match(out, /url\("https:\/\/site\.example\/img\/b\.png"\)/);
  assert.match(out, /url\(&quot;https:\/\/site\.example\/dir\/c\.png&quot;\)/);
});
test('安全化: CSS の中の </style> で抜け出せない', () => {
  const out = cleanCss('a{content:"</style><script>x()</script>"}', base);
  assert.doesNotMatch(out, /<\/style/i);
});
test('安全化: 画像の data:image は残し、相対 URL・srcset を絶対化、data-src を src に昇格', () => {
  const out = S('<img src="data:image/png;base64,AAAA"><img srcset="a.png 1x, javascript:x 2x, /b.png 3x"><img src="data:image/gif;base64,R0" data-src="lazy.jpg">');
  assert.match(out, /src="data:image\/png;base64,AAAA"/);
  assert.match(out, /srcset="https:\/\/site\.example\/dir\/a\.png 1x, https:\/\/site\.example\/b\.png 3x"/);
  assert.match(out, /src="https:\/\/site\.example\/dir\/lazy\.jpg"/);
});
test('安全化: noscript はタグだけ外して中身を残す・コメントは消す', () => {
  const out = S('<body><noscript><img src="n.png"></noscript><!-- <script>x()</script> secret --></body>');
  assert.doesNotMatch(out, /noscript|secret|<script/i);
  assert.match(out, /src="https:\/\/site\.example\/dir\/n\.png"/);
});
test('安全化: 取り込んだ CSS の link は <style> に置き換え、https 以外の残りの link・preload 等は消す', () => {
  const sheets = new Map([['https://site.example/a.css', '.a{}']]);
  const out = S('<head><link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="http://x.example/b.css"><link rel="preload" href="/f.woff2"><link rel="icon" href="/i.png"></head>', sheets);
  assert.match(out, /<style>\.a\{\}<\/style>/);
  assert.doesNotMatch(out, /<link/i);
});
test('CSP meta: head が無い・html も無いときは作って先頭に入れる', () => {
  for (const src of ['<html><body>x</body></html>', '<!doctype html><p>x</p>', '<p>x</p>']) {
    const out = injectCspMeta(src, PRESENT_BEFORE_CSP);
    assert.match(headOf(out), /^<meta http-equiv="Content-Security-Policy"/, src);
  }
  assert.match(S('<html><head><title>t</title></head></html>'), /<head><meta http-equiv="Content-Security-Policy" content="[^"]+"><title>/);
});
test('stylesheetHrefs: コメント・script 内の link は数えない・重複を除く', () => {
  const list = stylesheetHrefs('<!-- <link rel="stylesheet" href="/c.css"> --><script>"<link rel=stylesheet href=/s.css>"</script><link rel="stylesheet" href="/a.css"><link rel="alternate stylesheet" href="/a.css"><link rel="stylesheet" href="javascript:x">', base);
  assert.deepEqual(list.map((u) => u.href), ['https://site.example/a.css']);
});

test('見せる上書き（0.57.3）: 演出の目印がある header は class に menu 等を含んでも戻す。JS 前提のスライダーは最初の 1 枚だけ・画像は入れ物の幅まで', () => {
  const reveal = `:is(header,[role="banner"]):is(${BEFORE_REVEAL_SELECTORS.join(',')}){opacity:1!important;visibility:visible!important;transform:none!important}`;
  assert.ok(BEFORE_UNHIDE_CSS.includes(reveal), 'aigran の header.l-header.js-mvAnimTarget2.FloatMenu を戻す');
  for (const c of ['.swiper-wrapper', '.slick-track', '[id$="slider" i]']) assert.ok(BEFORE_SLIDER_CONTAINERS.includes(c), c);
  for (const c of ['[class~="slider"]', '[class~="slides"]', '.slick-slider']) assert.ok(!BEFORE_SLIDER_CONTAINERS.includes(c), `静的な一覧・初期化後の矢印を巻き込まない: ${c}`);
  const list = BEFORE_SLIDER_CONTAINERS.join(',');
  assert.ok(BEFORE_UNHIDE_CSS.includes(`:is(${list})>:not(:first-child){display:none!important}`), '2 枚目以降は隠す');
  assert.ok(BEFORE_UNHIDE_CSS.includes(`:is(${list})>:first-child img{max-width:100%!important;height:auto!important}`), '最初の 1 枚は入れ物の幅まで');
  assert.doesNotMatch(list, /modal|menu|drawer|nav|dialog/i, 'スライダー以外の入れ物を対象にしない');
});

test('@import の media: 括弧の対応が取れないものは入れない（<style> の残りを壊さない）', () => {
  const imports = new Map([['https://a.example/x.css', 'p{color:red}']]);
  assert.equal(cleanCss('@import url(https://a.example/x.css) screen and (;b{color:blue}', base, imports), 'b{color:blue}');
  assert.equal(cleanCss('@import url(https://a.example/x.css) screen and (min-width: 600px);', base, imports), '@media screen and (min-width: 600px){p{color:red}}');
});

test('0.57.4: class に anim を含むもの（aigran の .c-contentAnim）も見せる。読み込み中の表示（loading / loader / spinner）は見せない', () => {
  assert.ok(!BEFORE_REVEAL_SELECTORS.includes('[class*="anim" i]'), '広い目印は強い規則に入れない');
  for (const x of ['[class*="loading" i]', '[class*="loader" i]', '[class*="spinner" i]']) assert.ok(BEFORE_REVEAL_EXCLUDE.includes(x), x);
  const soft = BEFORE_UNHIDE_CSS.split('}').find((r) => r.startsWith('[class*="anim" i]'));
  assert.ok(soft, 'anim の規則がある');
  assert.ok(soft.includes(':not([class*="spinner" i])') && soft.includes(':not([class*="modal" i])'));
  assert.ok(soft.endsWith('{opacity:1!important'), 'opacity だけ（transform・visibility は触らない）');
});

// ---------- 0.63.0 新設の参考サイト: images:false（HTML ＋ CSS だけ。画像は取りに行かない・既定は今まで通り） ----------
test('0.63.0: images:false は画像を 1 枚も取りに行かない（CSS は取り・siteStyle は出る）。createSiteFetcher も opts を渡す・既定は取りに行く', async () => {
  routes.set('noimg.example/', html(`<!doctype html><html><head><title>t</title><link rel="stylesheet" href="/s.css"></head>
    <body><header><img src="/logo.png" alt="logo"></header><h1>見出し</h1><div class="h">x</div></body></html>`));
  routes.set('noimg.example/s.css', css('body{background:#ffffff;color:#222222}a,.btn{background:#2a7f62;color:#ffffff}.h{background:url(/bg.png)}'));
  const r = await snapshotSite('http://noimg.example/', deps(), { images: false });
  assert.equal(r.ok, true);
  assert.equal(hit('noimg.example/s.css'), 1);
  assert.equal(hit('noimg.example/logo.png'), 0);
  assert.equal(hit('noimg.example/bg.png'), 0);
  assert.equal(r.snapshot.cssFiles, 1);
  const f = await createSiteFetcher(deps()).snapshot('http://noimg.example/', { images: false });
  assert.equal(f.ok, true);
  assert.equal(hit('noimg.example/logo.png'), 0, 'createSiteFetcher も images:false を渡す');
  await snapshotSite('http://noimg.example/', deps());
  assert.equal(hit('noimg.example/logo.png'), 1, '既定（opts なし）は今まで通り画像を取りに行く');
});
