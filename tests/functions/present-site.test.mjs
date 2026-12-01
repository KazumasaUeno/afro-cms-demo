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
const { snapshotSite, createSiteFetcher, decodeHtml } = req(join(libDir, 'present/site.js'));
const { sanitizeBeforeHtml, stylesheetHrefs, cleanCss, injectCspMeta, PRESENT_BEFORE_CSP } = req(join(libDir, 'present/sanitize.js'));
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
test('ok: outline（redact 済み）・同じホストの CSS を取り込み・script を消し・CSP meta を head の先頭へ', async () => {
  routes.set('ok.example/', html(`<!doctype html><html><head><title>求人 | 例</title>
    <link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="http://ok.example/sub/b.css">
    <script>alert(1)</script></head><body><nav><a href="/jobs">求人</a></nav><h1>はたらく</h1>
    <p>連絡は info@example.com まで</p><img src="/img/top.png" onerror="alert(2)"></body></html>`));
  routes.set('ok.example/a.css', css('@import url(/imp.css); body{color:red}'));
  routes.set('ok.example/sub/b.css', css('.h{background:url(bg.png)}'));
  routes.set('ok.example/imp.css', css('x{}'));
  const r = await snapshotSite('http://ok.example/', deps());
  assert.equal(r.ok, true);
  const s = r.snapshot;
  assert.equal(s.finalHost, 'ok.example');
  assert.equal(s.cssFiles, 2);
  assert.equal(s.outline.title, '求人 | 例');
  assert.deepEqual(s.outline.headings, ['はたらく']);
  assert.deepEqual(s.outline.nav, ['求人']);
  assert.match(s.outline.body, /\[メール\]/);
  assert.doesNotMatch(s.outline.body, /info@example\.com/);
  assert.ok(s.bytes > 0);
  const b = s.beforeHtml;
  assert.doesNotMatch(b, /<script|alert\(|onerror/i);
  assert.match(b, /color:red/);
  assert.match(b, /url\("http:\/\/ok\.example\/sub\/bg\.png"\)/, 'CSS の url() は CSS 自身の URL で絶対化');
  assert.match(b, /src="http:\/\/ok\.example\/img\/top\.png"/, '画像はページの URL で絶対化');
  assert.ok(headOf(b).startsWith(`<meta http-equiv="Content-Security-Policy" content="${PRESENT_BEFORE_CSP.replace(/'/g, "'")}">`), 'CSP meta が head の最初の子');
  assert.equal(hit('ok.example/imp.css'), 0, '@import は追わない');
  assert.doesNotMatch(b, /@import/i);
});

test('CSP: Before の CSP は計画 §7 の値（script-src なし・connect-src none・form-action none）', () => {
  assert.equal(PRESENT_BEFORE_CSP, "default-src 'none'; style-src 'unsafe-inline' https:; img-src https: data:; font-src https: data:; connect-src 'none'; form-action 'none'");
  assert.doesNotMatch(PRESENT_BEFORE_CSP, /script-src/);
});

test('CSS: 同じホストの 7 本のうち 5 本だけを並行で取る', async () => {
  const counter = { now: 0, max: 0 };
  const links = Array.from({ length: 7 }, (_, i) => `<link rel="stylesheet" href="/p${i}.css">`).join('');
  routes.set('par.example/', html(`<html><head>${links}</head><body>x</body></html>`));
  for (let i = 0; i < 7; i++) routes.set(`par.example/p${i}.css`, css(`.c${i}{}`, 200, counter));
  const t0 = Date.now();
  const r = await snapshotSite('http://par.example/', deps());
  const ms = Date.now() - t0;
  assert.equal(r.ok, true);
  assert.equal(r.snapshot.cssFiles, PRESENT_SIZE_LIMITS.cssFiles);
  assert.equal([0, 1, 2, 3, 4, 5, 6].reduce((n, i) => n + hit(`par.example/p${i}.css`), 0), 5);
  assert.equal(hit('par.example/p5.css') + hit('par.example/p6.css'), 0);
  assert.equal(counter.max, 5, '5 本が同時に取得中になる（並行）');
  assert.ok(ms < 900, `並行なら 200ms 台（直列なら 1,000ms 超）: ${ms}ms`);
});

test('CSS: 別ホストの CSS は取らない（https なら link のまま残し、http は消す）', async () => {
  routes.set('cross.example/', html('<html><head><link rel="stylesheet" href="http://other.example/x.css"><link rel="stylesheet" href="https://cdn.example/a.css"></head><body>x</body></html>'));
  routes.set('other.example/x.css', css('x{}'));
  const r = await snapshotSite('http://cross.example/', deps());
  assert.equal(r.ok, true);
  assert.equal(r.snapshot.cssFiles, 0);
  assert.equal(hit('other.example/x.css'), 0);
  assert.equal(hit('cdn.example/a.css'), 0);
  assert.match(r.snapshot.beforeHtml, /<link rel="stylesheet" href="https:\/\/cdn\.example\/a\.css">/);
  assert.doesNotMatch(r.snapshot.beforeHtml, /other\.example/);
});

test('CSS: 別ホストへのリダイレクトは追わずに捨てる（同じホストへのリダイレクトは追う）', async () => {
  routes.set('cr.example/', html('<html><head><link rel="stylesheet" href="/r.css"><link rel="stylesheet" href="/same.css"></head><body>x</body></html>'));
  routes.set('cr.example/r.css', redirect('http://other2.example/y.css'));
  routes.set('other2.example/y.css', css('.evil{}'));
  routes.set('cr.example/same.css', redirect('/real.css'));
  routes.set('cr.example/real.css', css('.real{}'));
  const r = await snapshotSite('http://cr.example/', deps());
  assert.equal(r.ok, true);
  assert.equal(hit('other2.example/y.css'), 0);
  assert.equal(r.snapshot.cssFiles, 1);
  assert.match(r.snapshot.beforeHtml, /\.real\{\}/);
  assert.doesNotMatch(r.snapshot.beforeHtml, /\.evil/);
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
test('締め切り: 既定は 15 秒（PRESENT_TIMEOUTS.siteFetchMs）', () => assert.equal(PRESENT_TIMEOUTS.siteFetchMs, 15_000));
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
test('Before: 安全化後 1.5 MB を超えたら beforeHtml は null（outline は返す）', async () => {
  routes.set('fat.example/', html(`<html><head><title>大きい</title></head><body><p>${'あ'.repeat(560_000)}</p></body></html>`));
  const r = await snapshotSite('http://fat.example/', deps());
  assert.equal(r.ok, true);
  assert.equal(r.snapshot.beforeHtml, null);
  assert.equal(r.snapshot.outline.title, '大きい');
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
