// 0.58.0 After に今のサイトの画像を使う（functions/src/present/imageInventory.ts・afterHtml.ts。docs/design/PLAN_0.58.0_AFTER_SITE_IMAGES.md §5・§11・§16）。
// エミュレータは使わない。顧客データは使わない（合成の PNG と架空の Stitch 見本だけ）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const { parseTailwindConfig, afterCss, buildAfterHtml, classTokens, unsafeAfterHtml, AFTER_MOTION_CSS } = req(join(libDir, 'present/afterHtml.js'));
const { annotateBeforeImages, dataUrlDims } = req(join(libDir, 'present/imageInventory.js'));
const { sanitizeStitchHtml } = req(join(libDir, 'present/stitchHtml.js'));
const { remoteRefCount } = req(join(libDir, 'present/sanitize.js'));
const { mockSolidPng } = req(join(libDir, 'present/mock.js'));
const { PRESENT_AFTER_CSP, PRESENT_AFTER_LIMITS, presentImageSummary, presentMotionLevel } = req(join(libDir, 'ai/shared/presentContract.js'));

const png = (w, h, alpha = false) => 'data:image/png;base64,' + Buffer.from(mockSolidPng(w, h, '#336699', alpha)).toString('base64');
const CFG = '<script id="tailwind-config">tailwind.config = { darkMode: "class", theme: { extend: { colors: { "primary-container": "#123456", primary: { DEFAULT: "#0a0b0c", 500: "#111111" } }, fontFamily: { display: ["Plus Jakarta Sans", "sans-serif"] } } } }</script>';
/** 架空の Stitch 見本（パン屋のダミー） */
const STITCH_RAW = `<!DOCTYPE html><html class="light" lang="ja"><head><meta charset="utf-8"><script src="https://cdn.tailwindcss.com"></script>${CFG}
<link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet"><style>@font-face{font-family:x;src:url(https://evil.example/f.woff2)}.hero{background:url("https://lh3.googleusercontent.com/a")}</style></head>
<body class="bg-primary-container font-display"><header class="flex md:flex"><img alt="Bakery logo" class="h-10" src="https://lh3.googleusercontent.com/logo"><a href="https://x.example/">メニュー</a><img alt="User profile" class="rounded-full w-10" src="https://lh3.googleusercontent.com/u"></header>
<main><img alt="パン" data-pimg="9" class="w-full" src="https://lh3.googleusercontent.com/p1"><div class="h-40" style="background-image: linear-gradient(#0000,#0008), url('https://lh3.googleusercontent.com/p2')">季節</div>
<img src="https://lh3.googleusercontent.com/p3"><img src="https://lh3.googleusercontent.com/p4"><img src="https://lh3.googleusercontent.com/p5"><img src="https://lh3.googleusercontent.com/p6"><img src="https://lh3.googleusercontent.com/p7"><img src="https://lh3.googleusercontent.com/p8">
<span class="material-symbols-outlined">arrow_forward</span><div class="bg-[url(https://x.example/a.png)] bg-[url(data:image/svg+xml,abc)] w-1/2 shadow-md">x</div></main></body></html>`;
const BEFORE_IMAGES = [
  { id: 0, role: 'logo', w: 360, h: 90, bytes: 100 },
  { id: 1, role: 'photo', w: 640, h: 420, bytes: 100 },
  { id: 2, role: 'photo', w: 1200, h: 800, bytes: 100 },
  { id: 3, role: 'illustration', w: 320, h: 320, bytes: 100 },
  { id: 4, role: 'skip', w: 10, h: 10, bytes: 100 },
  { id: 5, role: 'photo', w: 4000, h: 3000, bytes: 100 }, // 画素の上限超え（使わない）
];

test('L1: 生の見本で config を取る（sanitize の後には config が無い）→ bg-primary-container の CSS が出る', async () => {
  const cfg = parseTailwindConfig(STITCH_RAW);
  assert.equal(cfg.darkMode, 'class');
  assert.equal(cfg.extend.colors['primary-container'], '#123456');
  assert.equal(Object.getPrototypeOf(cfg.extend), null);
  const safe = sanitizeStitchHtml(STITCH_RAW);
  assert.ok(!safe.includes('tailwind.config'));
  assert.equal(parseTailwindConfig(safe), null);
  const r = await buildAfterHtml(safe, cfg, BEFORE_IMAGES);
  assert.equal(r.status, 'ok');
  assert.match(r.html, /\.bg-primary-container\s*\{[^}]*(18 52 86|#123456)/);
});

test('AC5: afterHtml の検査（script・on・外部参照・data: でない url()・@font-face が 0・a は #・CSP が head の先頭）', async () => {
  const r = await buildAfterHtml(sanitizeStitchHtml(STITCH_RAW), parseTailwindConfig(STITCH_RAW), BEFORE_IMAGES);
  const h = r.html;
  assert.ok(h.startsWith('<!DOCTYPE html><html class="light" lang="ja"><head><meta http-equiv="Content-Security-Policy" content="' + PRESENT_AFTER_CSP.replace(/'/g, '&#39;').replace(/'/g, "'")) || h.includes(`<head><meta http-equiv="Content-Security-Policy" content="${PRESENT_AFTER_CSP.replace(/"/g, '&quot;')}">`));
  assert.equal((h.match(/Content-Security-Policy/g) ?? []).length, 1);
  assert.ok(!/<script/i.test(h));
  assert.ok(!/\son[a-z]+\s*=/i.test(h));
  assert.ok(!/<link/i.test(h));
  assert.equal(remoteRefCount(h), 0);
  assert.ok(!/@font-face/i.test(h));
  // CSS（<style> の中身と style 属性）の url() は data:image か印 url(data:,) だけ（class 属性の文字は CSS ではない）
  const css = [...h.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n') + [...h.matchAll(/\sstyle="([^"]*)"/g)].map((m) => m[1]).join('\n');
  for (const u of css.match(/url\([^)]*\)/gi) ?? []) assert.ok(u === 'url(data:,)' || /^url\((&quot;|")?data:image\/(png|jpeg|webp);base64,/.test(u), u);
  assert.ok(!/image-set\(/i.test(css));
  for (const a of h.match(/<a\b[^>]*>/g)) assert.match(a, /href="#"/);
  const noClass = h.replace(/\sclass="[^"]*"/g, '');
  assert.ok(!noClass.includes('lh3.googleusercontent.com') && !noClass.includes('x.example') && !noClass.includes('evil.example'));
  assert.ok(!h.includes('arrow_forward'), 'Material Symbols の英単語を出さない');
});

test('割り当て: ロゴ→header・アバターは隠す・写真は面積の大きい順・イラスト 1 回・使い回し 2 回まで・残りはプレースホルダー・元の data-pimg は消す', async () => {
  const r = await buildAfterHtml(sanitizeStitchHtml(STITCH_RAW), null, BEFORE_IMAGES);
  const imgs = r.html.match(/<img\b[^>]*>/g);
  const pid = (t) => /data-pimg="(\d*)"/.exec(t)?.[1];
  assert.match(imgs[0], /data-pimg="0"/);
  assert.match(imgs[1], /hidden/);
  assert.ok(!/data-pimg="9"/.test(r.html), '元の data-pimg を消す');
  // 文書の順: p1(img)=2(大), bg=1, p3=illustration 3, p4=2(2 回目), p5=1(2 回目), p6..p8 はプレースホルダー
  assert.equal(pid(imgs[2]), '2');
  assert.match(r.html, /data-pbg="1"[^>]*|style="[^"]*url\(data:,\)[^"]*"[^>]*data-pbg="1"/);
  assert.match(r.html, /linear-gradient\(#0000,#0008\), url\(data:,\)/, 'グラデーションは残し url だけ印に');
  assert.deepEqual(imgs.slice(3).map(pid), ['3', '2', '1', '', '', '']);
  assert.ok(!r.html.includes('data-pimg="5"') && !r.html.includes('data-pimg="4"'), 'skip・画素の上限超えは使わない');
  assert.deepEqual(r.slots, { logo: 1, photo: 4, illustration: 1, placeholder: 3, hidden: 1 });
  for (const t of imgs) assert.match(t, /src="data:,"/);
  // U2 の依頼: 置き換えていない枠に壊れた画像のアイコンを出さない（alt="" ＋ 灰色の面。url() なし）
  for (const t of imgs) assert.match(t, /\salt=""/);
  assert.ok(r.html.includes('img[data-pimg][src="data:,"]{background-color:#e5e7eb;color:transparent}'));
});

test('ロゴの枠が無い header にはロゴを入れる・画像 0 件でも作る（プレースホルダーだけ）', async () => {
  const html = sanitizeStitchHtml('<html><head></head><body><header><a href="/">店</a></header><img src="https://x.example/a"></body></html>');
  const r = await buildAfterHtml(html, null, [{ id: 7, role: 'logo', w: 300, h: 80, bytes: 1 }]);
  assert.match(r.html, /<header><a href="#"><img data-pimg="7" src="data:," alt=""/);
  const z = await buildAfterHtml(html, null, []);
  assert.equal(z.status, 'ok');
  assert.match(z.html, /data-pimg=""/);
});

test('S1: Tailwind の悪意のクラス・<style>・inline style の url() と @font-face を消す', () => {
  const css = afterCss('@font-face{font-family:a;src:url(x.woff)}.a{background:url(https://x/y)}.b{background:url("data:image/svg+xml,<svg>")}.c{background-image:u\\72l(https://x)}.d{background:image-set("https://x" 1x)}.e{background:url("data:image/png;base64,iVBORw0KGgo=")}.f{background:url(https://x');
  assert.ok(!/@font-face/.test(css));
  // 残ってよい url( は data:image の 1 つだけ。エスケープで綴った関数名・image-set・閉じない url( は無効（x( / u72l(）
  assert.deepEqual(css.match(/url\(/gi), ['url('], css);
  assert.ok(!/image-set\(|\\/i.test(css), css);
  assert.ok(!/svg\+xml/.test(css));
  assert.match(css, /url\("data:image\/png;base64,iVBORw0KGgo="\)/);
  assert.ok(!/<\/style/i.test(afterCss('.a{content:"</style><script>"}')));
});

test('L7: cleanCss を通ってもエスケープしたセレクタ（.md\\:flex・.w-1\\/2）と --tw-* が残る', async () => {
  const r = await buildAfterHtml(sanitizeStitchHtml(STITCH_RAW), null, []);
  assert.match(r.html, /\.md\\:flex/);
  assert.match(r.html, /\.w-1\\\/2/);
  assert.match(r.html, /--tw-shadow:/);
});

test('S4: 悪意の config は捨てて続ける（関数・</style>・/*・"・url(javascript:)・__proto__・16KB 超・入れ子 5 段・キー 201・201 字）', () => {
  const wrap = (body) => `<script>tailwind.config = ${body}</script>`;
  assert.equal(parseTailwindConfig(wrap('{ theme: require("x") }')), null);
  assert.equal(parseTailwindConfig(wrap('(()=>{})()')), null);
  const c1 = parseTailwindConfig(wrap('{ theme: { extend: { colors: { a: "</style>", b: "red/*", c: \'x"y\', d: "url(javascript:alert(1))", e: "#fff", __proto__: { polluted: "1" }, constructor: "x" } } } }'));
  assert.deepEqual(Object.keys(c1.extend.colors), ['e']);
  assert.equal({}.polluted, undefined);
  assert.equal(parseTailwindConfig(wrap(`{ theme: { extend: { colors: { a: "${'x'.repeat(16 * 1024)}" } } } }`)), null);
  const deep = parseTailwindConfig(wrap('{ theme: { extend: { colors: { ok: "#000", a: { b: { c: { d: { e: "#111" } } } } } } } }'));
  assert.deepEqual(Object.keys(deep.extend.colors), ['ok'], '入れ子 5 段の値は捨てる');
  const many = Array.from({ length: PRESENT_AFTER_LIMITS.configKeys + 1 }, (_, i) => `k${i}: "#000"`).join(',');
  assert.equal(parseTailwindConfig(wrap(`{ theme: { extend: { colors: { ${many} } } } }`)), null);
  const long = parseTailwindConfig(wrap(`{ theme: { extend: { colors: { a: "${'a'.repeat(201)}", b: "#fff" } } } }`));
  assert.deepEqual(Object.keys(long.extend.colors), ['b']);
  const plugins = parseTailwindConfig(wrap('{ plugins: [1], presets: [2], safelist: ["x"], important: true, theme: { extend: { spacing: { 18: "4.5rem" } } } }'));
  assert.deepEqual(Object.keys(plugins), ['darkMode', 'extend']);
});

test('S4: 長い悪意の文字列でも解析は速い（破滅的なバックトラックなし）', () => {
  const t = Date.now();
  for (const body of ['{'.repeat(15000), '"'.padEnd(15000, 'a'), `{a:${'['.repeat(7000)}`, `{ theme: { extend: { colors: { a: "${'url('.repeat(40)}" } } } }`]) parseTailwindConfig(`<script>tailwind.config = ${body}</script>`);
  afterCss('a'.repeat(200000) + '{' + 'b'.repeat(200000));
  afterCss('.x{' + 'url('.repeat(50000) + '}');
  assert.ok(Date.now() - t < 2000, `${Date.now() - t}ms`);
});

test('上限: 候補数の超過・CSS が投げる・締め切り・300KB 超 → null（例外を投げない）', async () => {
  const many = `<html><head></head><body><div class="${Array.from({ length: PRESENT_AFTER_LIMITS.classCandidates + 1 }, (_, i) => `c${i}`).join(' ')}"></div></body></html>`;
  assert.equal(classTokens(many), null);
  assert.equal((await buildAfterHtml(many, null, [])).status, 'too-many-classes');
  const ok = sanitizeStitchHtml(STITCH_RAW);
  assert.equal((await buildAfterHtml(ok, null, [], { compileCss: async () => { throw new Error('x'); } })).status, 'error');
  assert.equal((await buildAfterHtml(ok, null, [], { compileCss: () => new Promise(() => {}), timeoutMs: 20 })).status, 'timeout');
  assert.equal((await buildAfterHtml(ok, null, [], { compileCss: async () => 'a'.repeat(PRESENT_AFTER_LIMITS.cssBytes + 1) })).status, 'css-too-large');
  const big = `<html><head></head><body>${'<p>あ</p>'.repeat(40000)}</body></html>`;
  assert.equal((await buildAfterHtml(big, null, [], { compileCss: async () => '' })).status, 'too-large');
  assert.equal((await buildAfterHtml(null, null, [])).status, 'empty');
});

test('L4/S3 最悪の入力: 300KB・任意値クラスが大量の HTML の ms と RSS を測る（記録用）', async () => {
  // 候補数の上限ちょうど近く（上限 1,500 のとき 4 種 × 374 + 3 = 1,499 語。上限内で Tailwind まで通す最悪。12-03 実測: 新しいプロセスで約 730ms・RSS +62MB）
  const classes = Array.from({ length: Math.floor((PRESENT_AFTER_LIMITS.classCandidates - 3) / 4) }, (_, i) => `w-[${i}px] bg-[#${(i % 4096).toString(16).padStart(3, '0')}] md:hover:p-[${i}rem] [mask-type:luminance${i}]`).join(' ');
  let html = `<html><head></head><body><div class="${classes}"></div>`;
  while (html.length < 300 * 1024) html += '<div class="grid md:grid-cols-3 shadow-xl">x</div>';
  html += '</body></html>';
  const rss0 = process.memoryUsage().rss;
  const r = await buildAfterHtml(html, null, []);
  const rss1 = process.memoryUsage().rss;
  console.log(`[measure] worst-case status=${r.status} ms=${r.ms} htmlKB=${(html.length / 1024) | 0} rssBeforeMB=${(rss0 / 1e6) | 0} rssAfterMB=${(rss1 / 1e6) | 0}`);
  assert.ok(['ok', 'too-many-classes', 'css-too-large', 'too-large'].includes(r.status), r.status);
  assert.ok(r.ms < PRESENT_AFTER_LIMITS.cssTimeoutMs, `${r.ms}ms`);
});

test('Before の目録: data-pid（同じ src は同じ ID）・役割・GIF / SVG は付けない・元の data-p* は消す', () => {
  const logo = png(360, 90);
  const photo = png(640, 420);
  const ill = png(320, 320, true);
  const gif = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  const html = `<html><head></head><body><header><img data-pid="99" alt="x" src="${logo}"></header><main data-pimg="1"><img src="${photo}"><img src="${photo}"><img src="${ill}"><img src="${gif}"><img src="data:image/png;base64,${Buffer.from('notpng').toString('base64')}"></main><style>.a{background:url("${photo}")}</style></body></html>`;
  const r = annotateBeforeImages(html);
  assert.deepEqual(r.images.map((i) => [i.id, i.role, i.w, i.h]), [[0, 'logo', 360, 90], [1, 'photo', 640, 420], [2, 'illustration', 320, 320]]);
  assert.equal((r.html.match(/data-pid="1"/g) ?? []).length, 2);
  assert.ok(!r.html.includes('data-pid="99"') && !r.html.includes('data-pimg'));
  assert.ok(r.html.includes(`<img src="${gif}">`), 'GIF には付けない');
  assert.deepEqual(dataUrlDims(photo), { mime: 'image/png', w: 640, h: 420, alpha: false });
  assert.deepEqual(presentImageSummary(r.images), { logo: 1, photos: { landscape: 1, portrait: 0, square: 0 }, illustrations: 1 });
});

test('ロゴの手がかり（取り込む前の URL）・寸法の読めない画像は skip', () => {
  const a = png(500, 500);
  const bad = `data:image/png;base64,${Buffer.from('not a png at all').toString('base64')}`;
  const r = annotateBeforeImages(`<body><img src="${bad}"><img src="${a}"></body>`, new Set([a, bad]));
  assert.equal(r.images.length, 1, '寸法の読めない画像は目録に入れない');
  assert.equal(r.images[0].role, 'logo');
  assert.ok(r.html.includes(`<img src="${bad}">`), '寸法の読めない画像には data-pid を付けない');
});

// ---- 12-03 レビューの修正（F1〜F6） ----

test('F1 ロゴ: header の画像（695x208・width=170 height=40・alt は社名）がロゴ。header の外の 504x40 はロゴにしない', () => {
  const logo = png(695, 208);
  const banner = png(504, 40);
  const html = `<body><header><div class="p-header__inner"><a href="#"><img src="${logo}" width="170" height="40" alt="株式会社サンプル"></a></div></header><section class="kv"><img src="${banner}" width="504" height="40" alt="毎日を、もっと"></section></body>`;
  const r = annotateBeforeImages(html);
  assert.deepEqual(r.images.map((i) => [i.w, i.h, i.role]), [[695, 208, 'logo'], [504, 40, 'skip']]);
});

test('F1 ロゴ: header の外の横長しか無ければロゴ無し（横長のどこでもの代わりは廃止）', () => {
  const r = annotateBeforeImages(`<body><header><img src="${png(400, 400)}" width="40" height="40" alt="menu"></header><main><img src="${png(504, 40)}"></main></body>`);
  assert.ok(!r.images.some((i) => i.role === 'logo'), JSON.stringify(r.images));
});

test('F1 ロゴ: header の中のロゴらしい class の祖先（p-header__logo）・表示寸法の横縦比で選ぶ', () => {
  // 祖先: 画像の寸法は正方形・alt も社名でも、<h1 class="p-header__logo"> の中ならロゴ（先に来た header の横長より優先）
  const wide = png(600, 100);
  const sq = png(300, 300);
  const r1 = annotateBeforeImages(`<body><header><nav><img src="${wide}"></nav><h1 class="p-header__logo"><a href="#"><img src="${sq}" alt="サンプル"></a></h1></header></body>`);
  assert.deepEqual(r1.images.map((i) => i.role), ['skip', 'logo']);
  // 祖先が閉じた後の画像はロゴの文脈にしない
  const r2 = annotateBeforeImages(`<body><header><div id="site-logo"><span>x</span></div><img src="${sq}" alt="サンプル"></header></body>`);
  assert.notEqual(r2.images[0].role, 'logo');
  // 表示寸法: 画像は 300x300 でも width=150 height=50 なら横長（header の最初の横長）
  const r3 = annotateBeforeImages(`<body><header><img src="${sq}" width="150" height="50" alt="サンプル"></header></body>`);
  assert.equal(r3.images[0].role, 'logo');
});

test('F2 S1: CSS の文字列の } で宣言の判定をずらしても u\\72l( / image-s\\65t( は残らない', () => {
  const input = '.a{content:"}";background:u\\72l(https://x.example/a)}';
  const css = afterCss(input);
  const remote = /(?:url|image-set)\(\s*["']?https?:/i;
  assert.ok(!/\\/.test(css) && !remote.test(css), css);
  const css2 = afterCss('.b{content:"{";background:image-s\\65t("https://x.example/b" 1x)}.c{background-image:image-s\\65t("https://x.example/c" 1x)}');
  assert.ok(!/image-set\(|\\/.test(css2) && !remote.test(css2), css2);
  // 入れ子の CSS（いちばん内側の {…} の外の宣言）でも綴らせない
  const css3 = afterCss('.p{.q{color:red} background:\\75rl(https://x.example/d)}');
  assert.ok(!/\\/.test(css3) && !remote.test(css3), css3);
  // セレクタのエスケープ（( を逃がしたもの）は残る
  const sel = '.w-\\[calc\\(100\\%-1rem\\)\\]{width:calc(100% - 1rem)}';
  assert.ok(afterCss(sel).includes(sel), afterCss(sel));
});

test('F3 S1: <img/src=x onerror> などの読めないタグはタグにしない（AC5: afterHtml に on*= が 0 件）', async () => {
  const hostile = [
    '<img/src=x onerror=alert(1)>',
    '<svg/onload=alert(1)>',
    '<img src=x/onerror=alert(1)>',
    '<a href="#"/onclick="alert(1)">x</a>',
    '<img src="x" onerror = "alert(1)">',
    '<div\nonclick=alert(1)>x</div>',
    '<scr<script>ipt>alert(1)</script>',
  ].join('');
  const raw = `<!DOCTYPE html><html><head></head><body><header><img src="https://x.example/l" alt="logo"></header>${hostile}<p>a < b</p></body></html>`;
  for (const input of [raw, sanitizeStitchHtml(raw)]) {
    if (input === null) continue;
    const r = await buildAfterHtml(input, null, [], { compileCss: async () => '' });
    assert.equal(r.status, 'ok', r.status);
    assert.equal(unsafeAfterHtml(r.html), false);
    // タグの中の on*=（< から > まで）は 0 件
    assert.deepEqual(r.html.match(/<[a-z][^>]*[\s/"']on[a-z]+\s*=/gi), null, r.html);
    assert.ok(!/<script/i.test(r.html));
    assert.ok(r.html.startsWith('<!DOCTYPE html>'), 'DOCTYPE は残す');
  }
  // 検査そのもの: 残っていれば true（buildAfterHtml は error で null）
  assert.equal(unsafeAfterHtml('<p>x</p><img/src=x onerror=alert(1)>'), true);
  assert.equal(unsafeAfterHtml('<div onclick="x">'), true);
  assert.equal(unsafeAfterHtml('<img src="data:image/png;base64,AAAA/onAb=">'), false, 'base64 の /onAb= には当たらない');
});

test('F4 S4: 640KB の "<script " でも config の解析は 1 秒未満', () => {
  const t = Date.now();
  assert.equal(parseTailwindConfig('<script '.repeat(80000)), null);
  assert.equal(parseTailwindConfig('<script>'.repeat(80000)), null);
  assert.ok(Date.now() - t < 1000, `${Date.now() - t}ms`);
  // 以前と同じく、閉じない script・<scripts は扱える
  assert.equal(parseTailwindConfig('<scripts>tailwind.config = {darkMode:"class"}</scripts><script>tailwind.config = { darkMode: "media" }').darkMode, 'media');
});

test('F5 L4: 本物の Tailwind のクラス約 1,400 語は上限の中で CSS まで作れる（status ok）', async () => {
  const colors = ['slate', 'gray', 'zinc', 'neutral', 'stone', 'red', 'orange', 'amber', 'yellow', 'lime', 'green', 'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose'];
  const shades = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
  const set = new Set();
  for (const c of colors) for (const s of shades) for (const p of ['bg', 'text', 'border', 'md:bg', 'hover:text', 'hover:bg']) set.add(`${p}-${c}-${s}`);
  for (const n of [0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24]) for (const p of ['p', 'px', 'py', 'm', 'mt', 'mb', 'gap']) set.add(`${p}-${n}`);
  const classes = [...set].slice(0, 1400);
  assert.ok(classes.length >= 1400 && classes.length <= PRESENT_AFTER_LIMITS.classCandidates, String(classes.length));
  const divs = [];
  for (let i = 0; i < classes.length; i += 20) divs.push(`<div class="${classes.slice(i, i + 20).join(' ')}">x</div>`);
  const r = await buildAfterHtml(`<html><head></head><body>${divs.join('')}</body></html>`, null, []);
  console.log(`[measure] real-classes status=${r.status} ms=${r.ms} bytes=${r.bytes}`);
  assert.equal(r.status, 'ok', r.status);
  assert.match(r.html, /\.bg-slate-50\s*\{/);
  assert.match(r.html, /\.hover\\:bg-blue-950:hover/);
  assert.match(r.html, /\.md\\:bg-sky-500/);
});

test('F6: 値を変えない属性は元の文字列のまま（&copy; は「©」、&amp;copy; は文字の「&copy;」のまま。表に無い実体も壊さない）', () => {
  const a = png(640, 420);
  const r = annotateBeforeImages(`<body><img alt="&copy; 2026 &quot;Sample&quot; &amp; Co" title="&amp;copy; &unknownent;" data-x='say "hi" <b>' src="${a}"></body>`);
  assert.ok(r.html.includes('alt="&copy; 2026 &quot;Sample&quot; &amp; Co"'), r.html.slice(0, 300));
  assert.ok(r.html.includes('title="&amp;copy; &unknownent;"'), r.html.slice(0, 300));
  // ' で囲まれていた値は " で囲み直す（" < > は同じ意味の参照へ）
  assert.ok(r.html.includes('data-x="say &quot;hi&quot; &lt;b&gt;"'), r.html.slice(0, 300));
  assert.ok(!/&amp;(?:quot|amp);/.test(r.html));
});

// ---------------------------------------------------------------------------
// 0.59.0 C1 コード所有の動きの層（PLAN_0.59.0_RESEMBLANCE §5.4・§11.1 AC-8 / AC-9・lead r1 F1）
// ---------------------------------------------------------------------------

/** "@media (prefers-reduced-motion: no-preference){…}" の中身（括弧の対応で取る） */
function mediaBody(css) {
  const head = '@media (prefers-reduced-motion: no-preference){';
  assert.ok(css.startsWith(head), css.slice(0, 80));
  let depth = 1, i = head.length;
  for (; i < css.length && depth > 0; i++) depth += css[i] === '{' ? 1 : css[i] === '}' ? -1 : 0;
  assert.equal(i, css.length, 'メディアクエリの外に規則が無い');
  return css.slice(head.length, i - 1);
}
/** @keyframes のブロックを除いた規則 */
const withoutKeyframes = (body) => body.replace(/@keyframes [\w-]+\{(?:[^{}]*\{[^{}]*\})*\}/g, '');
const sec = (v) => (v.startsWith('.') ? Number('0' + v.slice(0, -1)) : Number(v.slice(0, -1)));

test('AC-8: 動きの層（subtle / lively）は reduced-motion の中・:where()・スクロール連動なし・opacity は keyframes だけ・backwards・1.0 s 以内・url(/@import/バックスラッシュなし', () => {
  assert.deepEqual(Object.keys(AFTER_MOTION_CSS).sort(), ['lively', 'subtle']);
  assert.equal(presentMotionLevel(0), 'subtle');
  assert.equal(presentMotionLevel(1), 'lively');
  assert.equal(presentMotionLevel(2), 'lively');
  for (const [level, css] of Object.entries(AFTER_MOTION_CSS)) {
    assert.ok(!css.includes('url('), level);
    assert.ok(!/@import/i.test(css), level);
    assert.ok(!css.includes('\\'), level);
    assert.ok(!/animation-timeline|view\(|scroll\(/i.test(css), level);
    assert.ok(!/<|javascript|expression\(/i.test(css), level);
    const body = mediaBody(css);
    assert.match(body, /@keyframes pmotion-/);
    const rules = withoutKeyframes(body);
    assert.ok(!/opacity/i.test(rules), `${level}: opacity は @keyframes の from の中だけ`);
    assert.ok(!/@keyframes/.test(rules));
    for (const kf of body.match(/@keyframes [\w-]+\{(?:[^{}]*\{[^{}]*\})*\}/g)) assert.match(kf, /^@keyframes pmotion-[a-z]+\{from\{[^{}]*\}\}$/, kf);
    // セレクタはすべて :where( で始まる（詳細度 0）
    for (const m of rules.matchAll(/([^{}]+)\{[^{}]*\}/g)) assert.ok(m[1].startsWith(':where('), m[1]);
    // animation の宣言はすべて backwards・長さ + 遅れの最大 ≤ 1.0 s
    const anims = [...rules.matchAll(/animation:([^;}]+)/g)].map((m) => m[1]);
    assert.ok(anims.length > 0);
    let maxDur = 0;
    for (const a of anims) {
      assert.match(a, /\bbackwards\b/, a);
      assert.match(a, /^pmotion-[a-z]+ /, a);
      maxDur = Math.max(maxDur, sec(a.split(' ')[1]));
    }
    const delays = [...rules.matchAll(/animation-delay:([\d.]+s)/g)].map((m) => sec(m[1]));
    assert.ok(maxDur + Math.max(0, ...delays) <= 1.0 + 1e-9, `${level}: ${maxDur} + ${Math.max(0, ...delays)}`);
  }
  assert.ok(!AFTER_MOTION_CSS.subtle.includes('pmotion-up'), 'subtle は section の段差を付けない');
  assert.match(AFTER_MOTION_CSS.lively, /section:nth-of-type\(n\+6\)\)\{animation-delay:\.4s\}/);
});

test('AC-8: motion=subtle / lively は pmotion- を head の <style> に入れ、none・未指定は入れない', async () => {
  const html = '<html><head></head><body><header>h</header><main><section>a</section><section>b</section></main></body></html>';
  for (const [motion, want] of [[undefined, false], ['none', false], ['subtle', true], ['lively', true]]) {
    const r = await buildAfterHtml(html, null, [], { compileCss: async () => '', motion });
    assert.equal(r.status, 'ok', String(motion));
    assert.equal(r.html.includes('pmotion-'), want, String(motion));
    if (want) assert.ok(r.html.includes(AFTER_MOTION_CSS[motion]), `${motion}: 定数のまま入る`);
  }
  const lively = (await buildAfterHtml(html, null, [], { compileCss: async () => '', motion: 'lively' })).html;
  assert.ok(lively.includes('pmotion-up'));
  assert.ok(!(await buildAfterHtml(html, null, [], { compileCss: async () => '', motion: 'subtle' })).html.includes('pmotion-up'));
});

/** 架空の Stitch 風の見本（自前の @keyframes を <style> に書き、Tailwind の動きのクラスを使う） */
const STITCH_MOTION_RAW = `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><script src="https://cdn.tailwindcss.com"></script>
<style>@media (prefers-reduced-motion: no-preference){@keyframes fadeUp{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}.fu{animation:fadeUp .6s ease-out both}}</style></head>
<body><header class="flex">ヘッダー</header><main><section class="fu">ヒーロー</section>
<a href="https://x.example/" class="bg-blue-600 transition duration-300 hover:-translate-y-1 animate-[fadeUp_.6s_ease-out_both]">相談する</a></main></body></html>`;

test('AC-9: Stitch が <style> に書いた @keyframes と animation・Tailwind の transition / hover / 任意値の animate は After に残る（script なし）', async () => {
  for (const motion of ['none', 'lively']) {
    const r = await buildAfterHtml(sanitizeStitchHtml(STITCH_MOTION_RAW), parseTailwindConfig(STITCH_MOTION_RAW), [], { motion });
    assert.equal(r.status, 'ok', `${motion}: ${r.status}`);
    const h = r.html;
    assert.ok(!/<script/i.test(h));
    assert.match(h, /@keyframes fadeUp\{/);
    assert.match(h, /\.fu\{animation:fadeUp \.6s ease-out both\}/);
    assert.match(h, /\.transition\s*\{[^}]*transition-property/);
    assert.match(h, /hover\\:-translate-y-1:hover/);
    assert.match(h, /animate-\\\[fadeUp_\\\.6s_ease-out_both\\\]\s*\{[^}]*animation:\s*fadeUp \.6s ease-out both/);
    // 動きの層は Stitch の <style> より前（同じ詳細度でも Stitch が後なので勝つ。:where は詳細度 0）
    if (motion === 'lively') assert.ok(h.indexOf('pmotion-up') < h.indexOf('@keyframes fadeUp'));
  }
});

// ---------------------------------------------------------------------------
// 0.62.0-quality Q1（PLAN_0.62.0_STRATEGY_BRANCHING §5 Q1）: 日本語の改行。全案（パックの有無によらず）の After に、詳細度 0 の文節折り（auto-phrase）・見出しの keep-all の代わり
// ---------------------------------------------------------------------------
const { AFTER_JA_WRAP_CSS } = req(join(libDir, 'present/afterHtml.js'));

test('Q1: AFTER_JA_WRAP_CSS は見出しを文節で折り（keep-all の代わり＋はみ出すときだけ折る・balance）、本文は auto-phrase と pretty・:where() で詳細度 0・定数', () => {
  assert.match(AFTER_JA_WRAP_CSS, /:where\(h1,h2,h3,h4,h5,h6\)\{word-break:keep-all;overflow-wrap:anywhere;text-wrap:balance\}/, 'CR Minor: 見出しは anywhere（狭い列でもはみ出さない）');
  assert.match(AFTER_JA_WRAP_CSS, /@supports \(word-break:auto-phrase\)\{:where\(h1,h2,h3,h4,h5,h6,p,li,dt,dd,figcaption,blockquote\)\{word-break:auto-phrase\}\}/);
  assert.match(AFTER_JA_WRAP_CSS, /:where\(p,li,dd,figcaption,blockquote\)\{overflow-wrap:anywhere;text-wrap:pretty\}/); // 本文も 1 句がカードからはみ出さない（12-07 目視の回帰）
  assert.ok(!/keep-all[^}]*\}[^@]*:where\(p/.test(AFTER_JA_WRAP_CSS.replace(/:where\(h1[^}]*\}/, '')), '本文に keep-all は付けない');
  // 選択子はすべて :where() の中（Stitch の break-* / text-* とパックが勝つ）
  for (const m of AFTER_JA_WRAP_CSS.replace(/@supports \([^)]*\)\{/, '').matchAll(/([^{}]+)\{[^{}]*\}/g)) assert.match(m[1].trim(), /^:where\([^)]*\)$/, m[1]);
  assert.ok(!/url\(|@import|\\/.test(AFTER_JA_WRAP_CSS));
  assert.equal(afterCss(AFTER_JA_WRAP_CSS), AFTER_JA_WRAP_CSS, 'afterCss を通しても変わらない');
});

test('Q1: pack なし（motion あり・なし）でも After の <style> に AFTER_JA_WRAP_CSS が 1 回入る', async () => {
  const html = '<html lang="ja"><head></head><body><main><section><h1>明日も来たくなる保育園へ</h1><p>本文と、助詞の行</p></section></main></body></html>';
  for (const motion of [undefined, 'none', 'subtle', 'lively']) {
    const r = await buildAfterHtml(html, null, [], { compileCss: async () => '', motion });
    assert.equal(r.status, 'ok', String(motion));
    assert.equal(r.html.split(AFTER_JA_WRAP_CSS).length, 2, String(motion));
    assert.equal(unsafeAfterHtml(r.html), false);
  }
});
