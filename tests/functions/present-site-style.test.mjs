// 0.59.0 C2 今のサイトの色と書体の種類（functions/src/present/siteStyle.ts。PLAN_0.59.0_RESEMBLANCE §5.2・§10 SE C2〜C4・§11.1 AC-5〜AC-7・AC-11）。
// 色はすべて合成（お客様の実際の色を使わない。§5.1 r1 F5）。抽出の純粋関数はエミュレータを使わない。run 文書への保存だけ Firestore エミュレータ（demo- 固定）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const { extractSiteStyle, extractSiteStyleWithStatus, fontKindOf } = req(join(libDir, 'present/siteStyle.js'));
const { isPresentSiteStyle, PRESENT_SITE_STYLE_LIMITS, PRESENT_SIZE_LIMITS } = req(join(libDir, 'ai/shared/presentContract.js'));

const ex = (cssTexts, html = '') => extractSiteStyle({ html, cssTexts: Array.isArray(cssTexts) ? cssTexts : [cssTexts] });
const MB15 = PRESENT_SIZE_LIMITS.cssTotalBytes;

// ---------- AC-5 色の抽出（合成の fixture） ----------
test('hex 3/6/8 桁 → 大文字の #RRGGBB。body の背景と文字・ボタンの色が primary', () => {
  const s = ex('body{background:#fdfaf0;color:#333} .btn{background-color:#1a5fb4cc;color:#fff} p{color:#444444}');
  assert.deepEqual(s, { bg: '#FDFAF0', text: '#333333', primary: '#1A5FB4', accent: null, fontKind: null });
  assert.equal(isPresentSiteStyle(s), true);
});

test('背景: ページ全体を覆う入れ物（div#container 等）の背景が body より優先。body::before・body p は body の背景にしない', () => {
  const s = ex('body{background-color:#f3f3f3;color:#202020} body::before{background:#ffffff} body p{background:#000000} div#container{background-color:#fbf3e4} #container .x{background:#00ff00}');
  assert.equal(s.bg, '#FBF3E4');
  assert.equal(s.text, '#202020');
  assert.equal(ex('body{background:#f3f3f3} body::before{background:#ffffff}').bg, '#F3F3F3');
});

test('rgb / rgba / hsl / hsla（α が 0.5 未満は数えない）', () => {
  assert.equal(ex('a{color:rgb(26, 95, 180)}').primary, '#1A5FB4');
  assert.equal(ex('a{color:rgba(26 95 180 / 80%)}').primary, '#1A5FB4');
  assert.equal(ex('a{color:hsl(0, 100%, 40%)}').primary, '#CC0000');
  assert.equal(ex('a{color:hsla(120,100%,25%,.9)}').primary, '#008000');
  assert.equal(ex('a{color:rgba(26,95,180,.3)} b{color:#111}').primary, null, 'α 0.3 は数えない');
  assert.equal(ex('a{color:#1a5fb440} b{color:#111}').primary, null, '#rrggbbaa の α 0.25 は数えない');
});

test(':root の変数（重み 3）が、重み 1 の多数の色より勝つ', () => {
  const many = Array.from({ length: 2 }, (_, i) => `.x${i}{color:#2e8b57}`).join('');
  const s = ex(`:root{--brand:#c2410c} ${many}`);
  assert.equal(s.primary, '#C2410C');
  assert.equal(s.accent, '#2E8B57', 'primary と色相が 30° 以上離れた次点が accent');
});

test('accent は primary と色相が 30° 未満なら選ばない（無ければ null）', () => {
  const s = ex('header{background:#1a5fb4} .c{color:#2a6fc4}');
  assert.equal(s.primary, '#1A5FB4');
  assert.equal(s.accent, null);
});

test('灰色だけのサイト → primary・accent は null。text は明度の低い無彩色で最多', () => {
  const s = ex('.a{color:#222} .b{color:#222} .c{color:#999} .d{background:#eee}');
  assert.deepEqual(s, { bg: '#FFFFFF', text: '#222222', primary: null, accent: null, fontKind: null });
});

test('CSS なし・色も書体も無い CSS → null', () => {
  assert.equal(ex([], ''), null);
  assert.equal(ex('.a{margin:0;padding:4px}'), null);
  assert.equal(extractSiteStyleWithStatus({ html: '', cssTexts: [] }).status, 'empty');
});

test('名前の色は white / black だけ。var()・currentColor は数えない', () => {
  assert.equal(ex('a{color:red} b{color:var(--x, #c2410c)} c{color:currentColor}'), null);
  assert.equal(ex('body{background:white;color:black}').bg, '#FFFFFF');
  assert.equal(ex('body{background:white;color:black}').text, '#000000');
});

test('fontKind: 先頭の名前だけで決める（書体名は返さない）', () => {
  assert.equal(fontKindOf('"Noto Serif JP", serif'), 'serif');
  assert.equal(fontKindOf('游明朝, YuMincho, serif'), 'serif');
  assert.equal(fontKindOf('serif'), 'serif');
  assert.equal(fontKindOf("'M PLUS Rounded 1c', sans-serif"), 'rounded');
  assert.equal(fontKindOf('Zen Maru Gothic'), 'rounded');
  assert.equal(fontKindOf('"Noto Sans JP", sans-serif'), 'sans');
  assert.equal(fontKindOf('sans-serif'), 'sans');
  assert.equal(fontKindOf('var(--f)'), null);
  const s = ex('@font-face{font-family:"Hoge Serif";src:url(x.woff2)} body{font-family:"Noto Serif JP",serif;color:#111}');
  assert.equal(s.fontKind, 'serif');
  assert.deepEqual(Object.keys(s).sort(), ['accent', 'bg', 'fontKind', 'primary', 'text'], '書体名のキーは無い');
});

test('<style> と style 属性も読む。コメント・文字列の中の { } で崩れない。@media の中は数え、@font-face・@keyframes の中は数えない', () => {
  const html = `<html><head><STYLE type="text/css">/* } body{background:#ff0000} */ .t{content:"}{"} header{background:#0f766e}</STYLE></head>
    <body><a style="color:#b45309">x</a><div style='color:#b45309'>y</div></body></html>`;
  const s = ex(['@media (min-width:1px){ nav{color:#0f766e} } @keyframes k{0%{color:#7c3aed}} @font-face{font-family:x}'], html);
  assert.equal(s.primary, '#0F766E');
  assert.equal(s.accent, '#B45309');
  assert.equal(s.bg, '#FFFFFF', 'コメントの中の body は数えない');
});

test('style 属性の { } は外す（属性から body の規則を作らない）', () => {
  const s = ex([], '<p style="color:#111}body{background:#0f766e">x</p>');
  assert.equal(s.bg, '#FFFFFF');
});

// ---------- AC-6 url() を読まない（SE C3） ----------
test('url(...) の中（data: の SVG の fill・; を含む引用符なしの url）は数えない', () => {
  assert.equal(ex(`.a{background:url("data:image/svg+xml,%3Csvg fill='%23FF0000'%3E%3C/svg%3E")}`), null);
  assert.equal(ex(".a{background:url('data:image/svg+xml;utf8,<svg fill=\"#ff0000\"/>')}"), null);
  assert.equal(ex('.a{background:url(data:image/svg+xml;utf8,<svg/fill=#ff0000>)} .b{color:#111}').primary, null);
  assert.equal(ex('.a{background:url(x.png) #1a5fb4 no-repeat}').primary, '#1A5FB4', 'url の外の色は数える');
});

test('url(...) の引用符の中の ) で url を閉じない（SE #3。中の色・; を数えない）', () => {
  assert.equal(ex('.a{background:url("x);color:#FF0000;/*")}'), null);
  assert.equal(ex(".a{background:url('x)}body{background:#ff0000}')} .b{color:#111}").primary, null);
  assert.equal(ex('.a{background:url("x)") #1a5fb4}').primary, '#1A5FB4', 'url の外の色は数える');
});

// ---------- コメント（0.59.0 review: Codex P2・code-review Major） ----------
test('コメントはセレクタと宣言から外す（コメントの前置きで body を見失わない・コメントの中の色を数えない）', () => {
  assert.equal(ex('/* base */\nbody{background:#FDFAF0}').bg, '#FDFAF0');
  assert.equal(ex('body{/*x*/background:#123456}').bg, '#123456');
  const s = ex('a{color:/* #FF0000 */#222222}');
  assert.equal(s.primary, null, 'コメントの中の赤は数えない');
  assert.equal(s.text, '#222222');
  assert.equal(ex('body/* c */,html{background:#FDFAF0}').bg, '#FDFAF0');
  assert.equal(ex('.t{content:"/*"} body{background:#FDFAF0} .u{content:"*/"}').bg, '#FDFAF0', '引用符の中の /* はコメントではない');
});

// ---------- @media（0.59.0 review: code-review Major） ----------
test('@media print / prefers-color-scheme の中の色は数えない（min-width 等の @media の中は数える。書体は数える）', () => {
  const dark = ex('body{background:#FDFAF0;color:#222222} a{color:#1a5fb4} @media (prefers-color-scheme: dark){body{background:#111111;color:#EEEEEE} a{color:#c2410c} header{color:#c2410c}}');
  assert.deepEqual(dark, { bg: '#FDFAF0', text: '#222222', primary: '#1A5FB4', accent: null, fontKind: null });
  assert.equal(ex('body{background:#FDFAF0} @media (prefers-color-scheme: light){body{background:#000080}}').bg, '#FDFAF0', '値は問わない');
  const print = ex('body{background:#F3F3F3} #wrapper{background:#FDFAF0} @media print{#wrapper{background:#FFFFFF} body{background:#FFFFFF}}');
  assert.equal(print.bg, '#FDFAF0');
  assert.equal(ex('body{background:#FDFAF0} @media only print and (min-width:1px){@supports (x:y){body{background:#ffffff}}}').bg, '#FDFAF0', '入れ子にも効く');
  assert.equal(ex('@media print{body{font-family:serif}} a{margin:0}').fontKind, 'serif', '書体は数える');
  assert.equal(ex('body{background:#FFFFFF} @media (min-width:768px){body{background:#FDFAF0}}').bg, '#FDFAF0', 'min-width の中は数える');
  assert.equal(ex('@media screen{a{color:#1a5fb4}}').primary, '#1A5FB4');
});

test('入れ物の背景は #container 等だけ（main / #main は本文の枠なので bg にしない）', () => {
  assert.equal(ex('body{background:#F3F3F3} main{background:#FFFFFF}').bg, '#F3F3F3');
  assert.equal(ex('body{background:#F3F3F3} #main{background:#FFFFFF}').bg, '#F3F3F3');
  assert.equal(ex('body{background:#F3F3F3} #container{background:#FBF3E4}').bg, '#FBF3E4');
  for (const sel of ['#wrapper', '#wrap', '#page', '#app', '#root', 'div#container', 'body > #container']) {
    assert.equal(ex(`body{background:#F3F3F3} ${sel}{background:#FBF3E4}`).bg, '#FBF3E4', sel);
  }
});

// ---------- 上限（SE C2） ----------
test(`色の種類は ${5000} まで: 上限の後に初めて出た色は数えない（上限の前に数えた色の重みは足す）`, () => {
  const fill = Array.from({ length: 4999 }, (_, i) => `.f${i}{border-color:#${(0x808000 + i).toString(16).toUpperCase()}}`).join('');
  // 4999 + 先頭の 1 色 = 5000 種類。後ろの header / nav は上限の後
  const css = 'a{color:#c2410c}' + fill + 'header{color:#1a5fb4}'.repeat(200) + 'nav{color:#c2410c}'.repeat(100);
  const r = extractSiteStyleWithStatus({ html: '', cssTexts: [css], now: () => 0 }); // 色の上限を見るテスト。締め切りは止めた時計で外す（並行テストの負荷で partial になっていた。TODO 12-05）
  assert.equal(r.status, 'ok');
  assert.ok(r.style === null || isPresentSiteStyle(r.style));
  assert.equal(r.style.primary, '#C2410C', '上限の前に数えた色は重みを足し続ける');
  assert.notEqual(r.style.accent, '#1A5FB4', '上限の後に初めて出た色は数えない');
  assert.ok(!Object.values(r.style).includes('#1A5FB4'));
});

test('合計 cssTotalBytes を超える分（<style>・style 属性を含む）は読まない', () => {
  const filler = `.f{margin:0}${' '.repeat(MB15 - 12)}`;
  assert.equal(Buffer.byteLength(filler), MB15);
  assert.equal(ex([filler], '<style>a{color:#1a5fb4}</style><b style="color:#1a5fb4">x</b>'), null);
  const s = ex([filler.slice(0, MB15 - 200)], '<style>a{color:#1a5fb4}</style>');
  assert.equal(s.primary, '#1A5FB4', '上限の内側なら読む');
});

test(`style 属性は先頭から ${PRESENT_SITE_STYLE_LIMITS.styleAttrs} 個まで`, () => {
  const html = '<i style="margin:0"></i>'.repeat(PRESENT_SITE_STYLE_LIMITS.styleAttrs) + '<i style="color:#1a5fb4"></i>';
  assert.equal(ex([], html), null);
});

test('ループの中で締め切りを見る: 時計が進むと途中で止め、そこまでの集計で決める（partial）', () => {
  let t = 0;
  const css = 'header{color:#1a5fb4}' + '.x{margin:0}'.repeat(1000) + 'nav{color:#c2410c}'.repeat(50);
  const r = extractSiteStyleWithStatus({ html: '', cssTexts: [css], now: () => (t += 0.1) });
  assert.equal(r.status, 'partial');
  assert.equal(r.style.primary, '#1A5FB4');
  assert.equal(r.style.accent, null, '締め切りの後ろは読んでいない');
});

// ---------- AC-7 敵対的な入力 1.5 MB（SE C2） ----------
const hostile = {
  'open-brace': '{'.repeat(MB15),
  'close-brace': '}'.repeat(MB15),
  'rgb-unclosed': 'a{color:' + 'rgb('.repeat(Math.floor(MB15 / 4) - 3),
  'long-selector': 'a'.repeat(MB15 - 20) + '{color:#1a5fb4}',
  'long-value': 'a{color:' + 'rgb(1,2,3 '.repeat(Math.floor(MB15 / 10) - 1) + '}',
  'semicolons': 'a{' + ';'.repeat(MB15 - 3) + '}',
  'unclosed-string': 'a{content:"' + '\\"'.repeat(Math.floor(MB15 / 2) - 6),
  'url-unclosed': 'a{background:' + 'url('.repeat(Math.floor(MB15 / 4) - 4),
  'url-quoted': 'a{background:' + 'url("'.repeat(Math.floor(MB15 / 5) - 4),
  'comments': 'a{color:' + '/*#f00*/'.repeat(Math.floor(MB15 / 8) - 2) + '}',
  'comment-selectors': '/**/a{}'.repeat(Math.floor(MB15 / 7)),
  'hex-flood': Array.from({ length: Math.floor(MB15 / 16) }, (_, i) => `b{color:#${(i * 2654435761 >>> 8).toString(16).padStart(6, '0').slice(0, 6)}}`).join('').slice(0, MB15),
};
const worst = {};
for (const [name, css] of Object.entries(hostile)) {
  test(`敵対的な CSS（${name}・${(css.length / 1048576).toFixed(2)} MB）でも例外なく締め切りの内に返る`, () => {
    const t0 = performance.now();
    let r;
    assert.doesNotThrow(() => { r = extractSiteStyleWithStatus({ html: '', cssTexts: [css] }); });
    const ms = performance.now() - t0;
    worst[name] = Math.round(ms);
    assert.ok(r.style === null || isPresentSiteStyle(r.style));
    assert.ok(ms < PRESENT_SITE_STYLE_LIMITS.deadlineMs + 50, `${name}: ${ms.toFixed(1)} ms`);
  });
}
test('敵対的な HTML（<style 開きっぱなし・閉じない style 属性・style 属性 2,000 個超）でも締め切りの内に返る', () => {
  const cases = {
    'style-open': '<style>'.repeat(Math.floor(MB15 / 7)),
    'attr-unclosed': ' style="'.repeat(Math.floor(MB15 / 8)),
    'attrs-many': '<i style="color:#1a5fb4"></i>'.repeat(Math.floor(MB15 / 30)),
  };
  for (const [name, html] of Object.entries(cases)) {
    const t0 = performance.now();
    const r = extractSiteStyleWithStatus({ html, cssTexts: [] });
    const ms = performance.now() - t0;
    worst[name] = Math.round(ms);
    assert.ok(r.style === null || isPresentSiteStyle(r.style), name);
    assert.ok(ms < PRESENT_SITE_STYLE_LIMITS.deadlineMs + 50, `${name}: ${ms.toFixed(1)} ms`);
  }
  console.log(`[siteStyle] worst-case ms: ${JSON.stringify(worst)}`);
});

test('例外を外へ出さない（入力の形が壊れていても null）', () => {
  assert.equal(extractSiteStyle({ html: null, cssTexts: [null, 42] }), null);
  assert.equal(extractSiteStyle({ html: '', cssTexts: ['a{color:#1a5fb4}'], now: () => { throw new Error('clock'); } }), null);
});

// ---------- AC-11 run 文書への保存（Firestore エミュレータ。test:functions からだけ） ----------
test('run 文書: mock の siteStyle を保存し、型ガードを通らない siteStyle は null で保存する。ログは状態だけ（色を出さない）', { skip: !process.env.FIRESTORE_EMULATOR_HOST && 'Firestore エミュレータの外（npm run test:functions で実行）' }, async () => {
  const { assertDemoProject, emulatorHostFromEnv } = await import('../rules/guard.mjs');
  const PROJECT = assertDemoProject(process.env.GCLOUD_PROJECT);
  emulatorHostFromEnv('FIRESTORE_EMULATOR_HOST');
  const freq = createRequire(new URL('../../functions/package.json', import.meta.url));
  const { initializeApp, getApps } = freq('firebase-admin/app');
  const { getFirestore } = freq('firebase-admin/firestore');
  const { handleStartPresentRun } = freq('./lib/present/request.js');
  const { createMockSiteFetcher, MOCK_SITE_STYLE } = freq('./lib/present/mock.js');
  const { createFirestoreLedger } = freq('./lib/present/cost.js');
  const { parsePresentConfig } = freq('./lib/present/flags.js');
  if (!getApps().length) initializeApp({ projectId: PROJECT });
  const db = getFirestore();
  const clock = Date.UTC(2061, 4, 10, 3);
  const uid = `adm${randomUUID().slice(0, 8)}`;
  await db.doc(`accounts/${uid}`).set({ status: 'active', email: `${uid}@x.example`, role: 'admin' });
  const logs = [];
  const log = { info: (m, f) => logs.push(['info', m, f]), warn: (m, f) => logs.push(['warn', m, f]), error: (m, f) => logs.push(['error', m, f]) };
  const base = { db, now: () => clock, config: () => parsePresentConfig('mock', '48', () => ({ ok: false, invalid: ['X'] })), tasks: { enqueue: async () => 'enqueued' }, ledger: createFirestoreLedger(db, { logger: log }), log };
  const auth = { uid, token: { email: `${uid}@x.example`, email_verified: true } };
  const mockSite = createMockSiteFetcher({ delayMs: 0 });
  const bad = { async snapshot(url) {
    const r = await mockSite.snapshot(url);
    return { ...r, snapshot: { ...r.snapshot, siteStyle: { ...MOCK_SITE_STYLE, primary: '#2f6db5' } } };
  } };

  const ok = await handleStartPresentRun({ auth, data: { requestId: 'req-ss000001', url: 'https://example.jp/' } }, { ...base, site: () => mockSite });
  const run1 = (await db.doc(`presentRuns/${ok.runId}`).get()).data();
  assert.deepEqual(run1.siteStyle, MOCK_SITE_STYLE);
  assert.equal(isPresentSiteStyle(run1.siteStyle), true);

  const ng = await handleStartPresentRun({ auth, data: { requestId: 'req-ss000002', url: 'https://example.jp/' } }, { ...base, site: () => bad });
  const run2 = (await db.doc(`presentRuns/${ng.runId}`).get()).data();
  assert.equal(run2.siteStyle, null, '小文字の hex は保存しない（SE C4）');

  const siteLogs = logs.filter(([, m]) => m === 'present.site').map(([, , f]) => f.siteStyle);
  assert.deepEqual(siteLogs, ['ok', 'none']);
  // 抽出の状態（ok / partial / empty / error / none）も出す。mock は ok
  assert.deepEqual(logs.filter(([, m]) => m === 'present.site').map(([, , f]) => f.siteStyleStatus), ['ok', 'ok']);
  assert.doesNotMatch(JSON.stringify(logs), /#[0-9A-Fa-f]{6}/, 'ログに色の値を出さない');
});
