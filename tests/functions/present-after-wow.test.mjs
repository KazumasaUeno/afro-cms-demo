// 0.60.0 After の演出パック＋マスコット（functions/src/present/afterPacks.ts・afterHtml.ts の opts.pack。docs/design/PLAN_0.60.0_WOW.md §5.2・§11.1 T-A-1〜9・§16）。
// エミュレータは使わない。顧客データは使わない（架空の Stitch 見本と合成の画像の表だけ）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const libDir = process.env.PRESENT_TEST_LIB_DIR ? resolve(process.env.PRESENT_TEST_LIB_DIR) : join(fileURLToPath(new URL('../../functions/lib', import.meta.url)));
const { afterCss, buildAfterHtml, unsafeAfterHtml, parseTailwindConfig, AFTER_MOTION_CSS } = req(join(libDir, 'present/afterHtml.js'));
const { afterPackCss, decorateAfterHtml, siteColors, AFTER_PACK_KEYS, AFTER_PACK_START_DELAY_S } = req(join(libDir, 'present/afterPacks.js'));
const { sanitizeStitchHtml } = req(join(libDir, 'present/stitchHtml.js'));
const { PRESENT_AFTER_CSP, PRESENT_AFTER_LIMITS, PRESENT_PERSONAS, presentAfterPackKey, presentMascotPick } = req(join(libDir, 'ai/shared/presentContract.js'));

const CFG_RAW = '<script id="tailwind-config">tailwind.config = { theme: { extend: { colors: { primary: "#7a4f2c", "primary-container": "#f6c99a", surface: "#fffaf3", "on-surface": "#3d312a", "tertiary-container": "#c8e6c9" } } } }</script>';
const CONFIGS = [null, parseTailwindConfig(`<html><head>${CFG_RAW}</head></html>`)];
const PACK_OPTS = [
  { index: 0, persona: 'natural' }, { index: 1, persona: 'natural' },
  { index: 2, persona: 'dynamic' }, { index: 2, persona: 'storybook' }, { index: 2, persona: 'natural' }, { index: 2, persona: 'luxe' },
];
const compileCss = async () => '';

/** 架空の Stitch 見本（保育園の求人のダミー。5 section・hero に写真と重ね・grid の写真） */
const SEC = (i, extra = '') => `<section class="w-full py-20 ${extra}"><div class="max-w-7xl mx-auto"><h2 class="text-3xl">見出し${i}の言葉</h2><p>本文${i}</p>
<div class="grid grid-cols-3 gap-6"><div class="rounded-xl"><div class="aspect-video"><img alt="写真" src="https://lh3.googleusercontent.com/s${i}a"></div><h3>小見出し${i}A</h3></div>
<div class="rounded-xl"><div class="aspect-video"><img alt="写真" src="https://lh3.googleusercontent.com/s${i}b"></div><h3>小見出し${i}B</h3></div></div></div></section>`;
const STITCH_RAW = `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><script src="https://cdn.tailwindcss.com"></script>${CFG_RAW}</head>
<body class="bg-surface"><header class="flex"><img alt="logo" class="h-10" src="https://lh3.googleusercontent.com/logo"><nav><a href="#">ナビ項目</a><a href="#">採用情報</a></nav></header>
<main><section class="relative min-h-[560px] overflow-hidden"><img alt="笑顔" class="absolute inset-0 w-full h-full object-cover" src="https://lh3.googleusercontent.com/hero">
<div class="absolute inset-0 bg-gradient-to-r from-surface/95 via-surface/80 to-surface/20"></div><div class="relative z-10"><div class="max-w-xl"><h1 class="text-6xl">明日も来たくなる<br/>保育園へ</h1><p>リード文</p><a class="bg-primary" href="#">求人を探す</a></div></div></section>
${SEC(2)}${SEC(3)}${SEC(4)}${SEC(5)}</main><footer><a href="#">フッター</a></footer></body></html>`;
const IMAGES = [
  { id: 0, role: 'logo', w: 360, h: 90, bytes: 100 },
  { id: 1, role: 'photo', w: 1200, h: 800, bytes: 100 },
  { id: 2, role: 'photo', w: 800, h: 600, bytes: 100 },
  { id: 3, role: 'illustration', w: 600, h: 600, bytes: 100 },
  { id: 4, role: 'illustration', w: 200, h: 200, bytes: 100 },
  { id: 5, role: 'photo', w: 640, h: 480, bytes: 100 },
];
const MASCOT = presentMascotPick(IMAGES).mascotId;

// ---------- CSS を読む小さな道具 ----------
const KF_RE = /@keyframes ([\w-]+)\{((?:[^{}]*\{[^{}]*\})*)\}/g;
const keyframes = (css) => new Map([...css.matchAll(KF_RE)].map((m) => [m[1], m[2]]));
/** いちばん内側の規則（@keyframes を除く）: [selector, body] */
const leafRules = (css) => [...css.replace(KF_RE, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]]);
/** トップレベルの文（{…} の対応で切る） */
function topBlocks(css) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) {
      out.push(css.slice(start, i + 1));
      start = i + 1;
    }
  }
  assert.equal(depth, 0, 'braces balanced');
  assert.equal(css.slice(start).trim(), '', 'nothing after the last block');
  return out;
}
const MOTION_HEAD = '@media (prefers-reduced-motion: no-preference){';
const sec = (t) => (t.endsWith('ms') ? Number(t.slice(0, -2)) / 1000 : Number(t.slice(0, -1)));
const isTime = (t) => /^-?[\d.]+m?s$/.test(t);
/** animation の一覧（, で分ける。cubic-bezier( の中の , は分けない） */
const splitList = (v) => v.split(/,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean);
const hides = (kf) => /opacity|clip-path/.test(kf);

test('T-A-1: 全パック（5 鍵 × 色あり／なし）で afterCss 一致・url(・@import・バックスラッシュなし', () => {
  assert.deepEqual([...AFTER_PACK_KEYS].sort(), ['v1', 'v2', 'v3-dynamic', 'v3-natural', 'v3-storybook']);
  for (const key of AFTER_PACK_KEYS) {
    for (const cfg of CONFIGS) {
      const css = afterPackCss(key, cfg);
      assert.equal(afterCss(css), css, `${key}: afterCss identity`);
      assert.ok(!/url\(/i.test(css), key);
      assert.ok(!/@import/i.test(css), key);
      assert.ok(!css.includes('\\'), key);
      assert.ok(!/<|javascript|expression\(/i.test(css), key);
    }
  }
  // 色: #hex だけ使う（それ以外は既定の色）
  const c = siteColors({ extend: { colors: { primary: 'var(--x)', surface: '#ABC', 'on-surface': 'red;}' } } });
  assert.equal(c.primary, '#3b6fd8');
  assert.equal(c.surface, '#abc');
  assert.equal(c['on-surface'], '#1b1b1f');
  assert.ok(afterPackCss('v1', CONFIGS[1]).includes('rgba(255,250,243,0.45)'), 'サイトの色が入る');
});

test('T-A-2: 動き（animation・transition・@keyframes）はすべて reduced-motion の中', () => {
  for (const key of AFTER_PACK_KEYS) {
    const css = afterPackCss(key, CONFIGS[1]);
    const blocks = topBlocks(css);
    const outside = blocks.filter((b) => !b.startsWith(MOTION_HEAD)).join('');
    assert.ok(blocks.some((b) => b.startsWith(MOTION_HEAD)), key);
    assert.ok(!/animation|transition|@keyframes/i.test(outside), `${key}: 外に動きが無い`);
    // 形は動きを止めても残る（外に規則がある）
    assert.ok(outside.length > 500, key);
  }
});

test('T-A-3: opacity / clip-path は @keyframes の from だけ・fill は backwards/both・遅れ ≤ 1.6 s・2.0 s までに見える・infinite なし・繰り返し ≤ 2', () => {
  for (const key of AFTER_PACK_KEYS) {
    const css = afterPackCss(key, CONFIGS[1]);
    assert.ok(!/infinite/i.test(css), `${key}: infinite なし`);
    const kfs = keyframes(css);
    for (const [name, body] of kfs) {
      if (!hides(body)) continue;
      assert.match(body, /^from\{/, `${key} ${name}: from から始まる`);
      const rest = body.replace(/^from\{[^{}]*\}/, '');
      assert.ok(!hides(rest), `${key} ${name}: 隠すのは from だけ`);
    }
    const rules = leafRules(css);
    for (const [sel, body] of rules) {
      assert.ok(!/opacity:0(?![.\d])/.test(body), `${key} ${sel}: 宣言に opacity:0 なし`);
      for (const m of body.matchAll(/clip-path:([^;}]+)/g)) assert.match(m[1], /^polygon\(/, `${key} ${sel}: 宣言の clip-path は形だけ`);
    }
    const byName = new Map();
    let hidingCount = 0;
    for (const [sel, body] of rules) {
      const a = /(?:^|;)animation:([^;}]+)/.exec(body);
      if (!a || /animation-timeline/.test(body)) continue;
      for (const item of splitList(a[1])) {
        const toks = item.split(/\s+(?![^(]*\))/);
        const name = toks[0];
        assert.ok(kfs.has(name), `${key}: keyframes ${name}`);
        const times = toks.filter(isTime).map(sec);
        const [dur, delay = 0] = times;
        const iter = toks.filter((t) => /^\d+(\.\d+)?$/.test(t)).map(Number);
        for (const n of iter) assert.ok(n <= 2, `${key} ${name}: 繰り返し ${n}`);
        if (/:hover/.test(sel)) continue;
        assert.ok(delay >= AFTER_PACK_START_DELAY_S - 1e-9, `${key} ${sel} ${name}: 開始の遅れ込み ${delay}`);
        if (hides(kfs.get(name))) {
          hidingCount++;
          assert.ok(toks.includes('backwards') || toks.includes('both'), `${key} ${name}: fill`);
          assert.ok(delay <= 1.6 + 1e-9, `${key} ${sel} ${name}: delay ${delay}`);
          assert.ok(dur + delay <= 2.0 + 1e-9, `${key} ${sel} ${name}: ends ${dur + delay}`);
          byName.set(sel, dur);
        }
      }
    }
    assert.ok(hidingCount > 0, key);
    // animation-delay の上書き（stagger・.pw-lN）も同じ上限
    for (const [sel, body] of rules) {
      const d = /animation-delay:([^;}]+)/.exec(body);
      if (!d) continue;
      for (const one of sel.split(',')) {
        const base = one.trim().replace(/:nth-child\(\d+\)$/, '').replace(/\.pw-l\d$/, '.pw-line');
        const dur = byName.get(base) ?? [...byName.entries()].find(([s]) => s.split(',').map((x) => x.trim()).includes(base))?.[1];
        assert.ok(dur !== undefined, `${key}: base rule for ${one}`);
        const delay = sec(d[1].trim());
        assert.ok(delay >= AFTER_PACK_START_DELAY_S - 1e-9 && delay <= 1.6 + 1e-9, `${key} ${one}: delay ${delay}`);
        assert.ok(dur + delay <= 2.0 + 1e-9, `${key} ${one}: ends ${dur + delay}`);
      }
    }
  }
  assert.equal(AFTER_PACK_START_DELAY_S, 0.6);
});

test('T-A-4: animation-timeline: view() の keyframes は translate / scale だけ・@supports の中', () => {
  const SUP = '@supports (animation-timeline: view()){';
  for (const key of AFTER_PACK_KEYS) {
    const css = afterPackCss(key, CONFIGS[1]);
    const kfs = keyframes(css);
    const first = css.indexOf(SUP);
    assert.ok(first > 0, key);
    assert.ok(!css.slice(0, first).includes('animation-timeline'), `${key}: @supports の外に view() なし`);
    let n = 0;
    for (const [sel, body] of leafRules(css)) {
      if (!/animation-timeline:view\(\)/.test(body)) continue;
      n++;
      const name = /animation:([\w-]+)/.exec(body)[1];
      const kf = kfs.get(name);
      assert.ok(kf, `${key} ${name}`);
      for (const m of kf.matchAll(/([a-z-]+):/g)) assert.ok(['translate', 'scale'].includes(m[1]), `${key} ${sel} ${name}: ${m[1]}`);
    }
    assert.ok(n > 0, key);
  }
});

async function build(pack, raw = STITCH_RAW, images = IMAGES) {
  return buildAfterHtml(sanitizeStitchHtml(raw), parseTailwindConfig(raw), images, { compileCss, ...(pack ? { pack } : { motion: 'lively' }) });
}

test('T-A-5: 飾りの後の HTML が unsafeAfterHtml で false・CSP meta が head の先頭・パックの CSS がそのまま入る・pmotion なし', async () => {
  for (const pack of PACK_OPTS) {
    const r = await build(pack);
    const key = presentAfterPackKey(pack.index, pack.persona);
    assert.equal(r.status, 'ok', key);
    assert.equal(unsafeAfterHtml(r.html), false, key);
    assert.match(r.html, /<head><meta http-equiv="Content-Security-Policy"/, key);
    assert.ok(r.html.includes(`content="${PRESENT_AFTER_CSP}"`), key);
    assert.ok(r.html.includes(afterPackCss(key, parseTailwindConfig(STITCH_RAW))), `${key}: パックの CSS`);
    assert.ok(!r.html.includes('pmotion-'), `${key}: 0.59.0 の動きの層の代わり`);
    assert.match(r.html, new RegExp(`<body class="pw-root pw-${key.slice(0, 2)} pw-p-${key} `), key);
    assert.deepEqual(r.pack, { key, mascotSlots: r.pack.mascotSlots });
    assert.ok(r.bytes <= 2 * 1024 * 1024);
  }
  assert.equal(presentAfterPackKey(2, 'luxe'), 'v3-natural', 'luxe は natural のパック');
  assert.deepEqual(PRESENT_PERSONAS.map((p) => presentAfterPackKey(2, p)).sort(), ['v3-dynamic', 'v3-natural', 'v3-natural', 'v3-storybook']);
});

const pimgCounts = (html) => {
  const ids = {};
  for (const m of html.matchAll(/data-p(?:img|bg)="(\d+)"/g)) ids[m[1]] = (ids[m[1]] ?? 0) + 1;
  return ids;
};

test('T-A-6: マスコットの ID は写真の枠に入らない・枠は案ごとに 1〜2 個・ID ごとの使用 ≤ photoUses・イラスト 0 枚は枠 0 で ok', async () => {
  assert.equal(MASCOT, 3);
  const want = { v1: 1, v2: 2, 'v3-dynamic': 2, 'v3-storybook': 2, 'v3-natural': 2 };
  for (const pack of PACK_OPTS) {
    const r = await build(pack);
    const key = r.pack.key;
    assert.equal(r.pack.mascotSlots, want[key], key);
    const mascotTags = [...r.html.matchAll(/<img\b[^>]*data-pimg="3"[^>]*>/g)].map((m) => m[0]);
    assert.equal(mascotTags.length, want[key], key);
    for (const t of mascotTags) assert.match(t, /class="pw-mascot pw-m-(hero|late|end)"/, key);
    assert.ok(!/data-pbg="3"/.test(r.html), `${key}: 背景の枠にも入らない`);
    for (const [id, n] of Object.entries(pimgCounts(r.html))) assert.ok(n <= PRESENT_AFTER_LIMITS.photoUses || id === '0', `${key}: id ${id} used ${n}`);
    // イラスト 1 回の枠は 2 番目のイラスト（4）が使う
    assert.equal(r.slots.illustration, 1, key);
    assert.match(r.html, /data-pimg="4" src="data:," alt="" style="object-fit:contain"|data-pimg="4"[^>]*object-fit:contain/, key);
  }
  const noIll = IMAGES.filter((i) => i.role !== 'illustration');
  for (const pack of PACK_OPTS) {
    const r = await build(pack, STITCH_RAW, noIll);
    assert.equal(r.status, 'ok');
    assert.equal(r.pack.mascotSlots, 0);
    assert.ok(!r.html.includes('class="pw-mrow'));
  }
});

test('T-A-6b: マスコットは台（pw-plate）の上・写真の枠の中に置かない・767px 以下で非表示・1280 で 220px 以上・1 画面に 1 体', async () => {
  for (const pack of PACK_OPTS) {
    const r = await build(pack);
    const key = r.pack.key;
    // A3: hero のマスコットは hero の文字の列の末尾（CTA の下）。ただし 1210 CR MAJOR 1: この fixture の hero は absolute の全幅写真の上に文字の列が重なる形なので、
    // 台は列に入れず hero の直後の行（写真の上に置かない）。列の末尾に置く形は「CR Minor・SE Low」と「1210 CR MAJOR 1」のテストの対照（左右に分けた hero）が縛る
    assert.ok(!r.html.includes('class="pw-plate pw-hplate"'), `${key}: 写真の上の文字の列に台を置かない`);
    const heroEnd = r.html.indexOf('</section>') + '</section>'.length;
    const rows = [...r.html.matchAll(/<div class="pw-mrow[^"]*" aria-hidden="true"><div class="pw-plate"><img [^>]*class="pw-mascot [^"]*" \/><\/div><\/div>/g)];
    assert.equal(rows.length, r.pack.mascotSlots, key);
    assert.match(rows[0][0], /pw-m-hero/, key);
    assert.ok(rows[0].index >= heroEnd && !/<section\b/.test(r.html.slice(heroEnd, rows[0].index)), `${key}: hero の直後の行（帯の後でもよい）`);
    // 置き場所は section の外（section の終わりの直後か、次の section の直前）
    for (const m of rows) {
      const before = r.html.slice(0, m.index);
      const opens = (before.match(/<section\b/g) ?? []).length;
      const closes = (before.match(/<\/section>/g) ?? []).length;
      assert.equal(opens, closes, `${key}: section の外`);
    }
    // 2 体目との間に section が 2 つ以上
    if (rows.length === 2) {
      const between = r.html.slice(rows[0].index, rows[1].index);
      assert.ok((between.match(/<section\b/g) ?? []).length >= 2, `${key}: 1 画面に 1 体`);
    }
    const css = afterPackCss(key, null);
    assert.ok(css.includes('@media (max-width:767px){.pw-mrow,.pw-hplate,.pw-m-fly{display:none}}'), key);
    assert.match(css, /\.pw-hplate \.pw-mascot\{width:clamp\(220px,17vw,240px\)/, key);
    assert.match(css, /\.pw-plate \.pw-mascot\{[^}]*width:clamp\(220px,19vw,260px\)/, key);
    assert.match(css, /\.pw-plate\{background:#fff;/, key);
    // 0.60.0 受入 G1: 案ごとの上書きも含め、マスコットに効く width の下限はすべて 220px 以上・max-height は 190px 以上
    // （静的な正規表現 1 本だけだと案1 の 140px 上書きを見逃した。実描画は eval060 の m1280.w で確かめる）
    const mascotRules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].replace(/:not\(\.pw-mascot\)/g, '').includes('.pw-mascot'));
    let widthRules = 0;
    for (const [, sel, decl] of mascotRules) {
      const w = /(?:^|;)width:([^;]+)/.exec(decl);
      if (w) {
        widthRules += 1;
        const min = Number((/^clamp\((\d+)px/.exec(w[1]) ?? /^(\d+)px$/.exec(w[1]) ?? [])[1]);
        assert.ok(min >= 220, `${key}: ${sel} width ${w[1]} < 220px`);
      }
      const mh = /(?:^|;)max-height:(\d+)px/.exec(decl);
      if (mh) assert.ok(Number(mh[1]) >= 220, `${key}: ${sel} max-height ${mh[1]}px`);
    }
    assert.ok(widthRules >= 2, key);
  }
  // 0.60.0 受入 G2: 案2 の hero の丸は写真の後ろ（顔に重ねない）。G3: 札の載った写真の枠は上の角を小さい丸に
  const v2css = afterPackCss('v2', null);
  assert.match(v2css, /\.pw-v2 \.pw-hero::before\{[^}]*z-index:-1\}/);
  assert.match(v2css, /\.pw-v2 \.pw-hero::after\{[^}]*z-index:-1\}/);
  assert.ok(!/\.pw-hero::(?:before|after)\{[^}]*z-index:[1-9]/.test(v2css));
  assert.match(v2css, /:has\(> :not\(img\)\)\{border-radius:28px 28px /);
  assert.match(afterPackCss('v1', null), /:nth-child\(odd\) [^{]*:not\(:has\(> :not\(img\)\)\)\{border-radius:999px/);
  // storybook: 2 枚目のイラスト（4）が hero の空を 1 回だけ飛ぶ（使用は 2 回まで）
  const sb = await build({ index: 2, persona: 'storybook' });
  assert.match(sb.html, /<img data-pimg="4" [^>]*class="pw-mascot pw-deco pw-m-fly" \/><\/section>/);
  assert.equal(pimgCounts(sb.html)['4'], 2);
  // 一回だけの飾り（storybook の飛行・紙ふぶき、natural の葉、案2 の丸）は 1 回
  assert.match(afterPackCss('v3-storybook', null), /animation:sb-fly 6s linear [\d.]+s 1 both/);
  assert.match(afterPackCss('v3-storybook', null), /\.pw-hero::after\{animation:sb-confetti [^;}]* 1 backwards/);
  assert.match(afterPackCss('v3-natural', null), /\.pw-sec::after\{animation:nt-leaf [^;}]* 1 backwards/);
  assert.match(afterPackCss('v2', null), /::before\{animation:pw2-drift-in [^;}]* 1 backwards/);
});

test('T-A-6b: dynamic の帯は 1 本・有限（≤ 5 s で止まる）・nav のラベルを使わない／UI M5・M7・M8', async () => {
  const r = await build({ index: 2, persona: 'dynamic' });
  assert.equal((r.html.match(/class="pw-band"/g) ?? []).length, 1);
  const band = /<div class="pw-bands"[\s\S]*?<\/div><\/div><\/div>/.exec(r.html)[0];
  assert.ok(!band.includes('ナビ項目') && !band.includes('採用情報') && !band.includes('フッター'), 'nav・footer の語なし');
  assert.ok(band.includes('見出し2の言葉') && band.includes('小見出し2A'));
  const css = afterPackCss('v3-dynamic', null);
  const m = /\.pw-band \.pw-track\{animation:([^;}]+)\}/.exec(css);
  const toks = m[1].split(/\s+(?![^(]*\))/);
  assert.equal(toks.filter((t) => /^\d+$/.test(t)).join(), '1', '1 回');
  assert.ok(sec(toks.find(isTime)) <= 5, '5 s 以内');
  assert.equal((css.match(/@keyframes pw3-marquee/g) ?? []).length, 1);
  // M5: 案1 の hero の重ねは 45% 以下
  for (const k of ['v1', 'v2']) {
    const over = [...afterPackCss(k, null).matchAll(/\.absolute\.inset-0:empty:not\(\[data-pbg\]\)\{background:([^}]+)\}/g)];
    assert.equal(over.length, 2, k);
    for (const o of over) for (const a of o[1].matchAll(/rgba\([\d,]+,([\d.]+)\)/g)) assert.ok(Number(a[1]) <= 0.45, o[1]);
  }
  // M7: storybook の点々は不透明度 ≤ 0.35
  const sb = afterPackCss('v3-storybook', null);
  assert.match(sb, /\.pw-hero::after\{[^}]*opacity:\.3;/);
  // M8: natural の h1 は太さ 500 以上・文節で折る・行をそろえる
  const nt = afterPackCss('v3-natural', null);
  const h1 = /\.pw-v3 \.pw-hero h1\{([^}]*)\}/.exec(nt)[1];
  assert.ok(Number(/font-weight:(\d+)/.exec(h1)[1]) >= 500);
  assert.match(h1, /word-break:auto-phrase/);
  assert.match(h1, /text-wrap:balance/);
  // hero の h1 は行に分かれる
  assert.match(r.html, /<h1 class="text-6xl"><span class="pw-line pw-l1">明日も来たくなる<\/span><br \/><span class="pw-line pw-l2">保育園へ<\/span><\/h1>/);
});

test('T-A-7: 見出しの語に < > " & があっても帯は文字だけ・生の <script なし・unsafe false', async () => {
  const raw = STITCH_RAW.replace('見出し2の言葉', '&lt;script&gt;alert(1)&lt;/script&gt; "引用" & <b>太字</b>')
    .replace('<a href="#">ナビ項目</a>', '<a href="#">&lt;script&gt;x</a><a href="#" onclick="x()">"q" & r</a>');
  const r = await build({ index: 2, persona: 'dynamic' }, raw);
  assert.equal(r.status, 'ok');
  assert.ok(!/<script/i.test(r.html));
  assert.equal(unsafeAfterHtml(r.html), false);
  const band = /<div class="pw-bands"[\s\S]*?<\/div><\/div><\/div>/.exec(r.html)[0];
  const words = [...band.matchAll(/<span>([^<]*)<\/span>/g)].map((m) => m[1]);
  assert.ok(words.length > 0);
  for (const w of words) {
    assert.ok(!/["<>]/.test(w), w);
    assert.ok(!/&(?![a-z0-9#]+;)/i.test(w), `& is escaped: ${w}`);
  }
  assert.ok(!words.some((w) => w.includes('q')), 'nav の語なし');
  // decorateAfterHtml を直接: h2 に生の < > " & があっても落ちる
  const d = decorateAfterHtml('<body><main><section><h1>x</h1></section><section><h2>a "b" & c</h2></section></main></body>', IMAGES, { index: 2, persona: 'dynamic' });
  assert.match(d.html, /<span>a b &amp; c<\/span>/);
});

test('T-A-8: section の無い HTML・main の無い HTML でも status ok（形だけ失う・壊れない）', async () => {
  const noSec = '<!DOCTYPE html><html><head></head><body><header><nav><a href="#">x</a></nav></header><main><div><h1>見出し</h1><img src="https://x.example/a.jpg"></div></main></body></html>';
  const noMain = '<!DOCTYPE html><html><head></head><body><section><h1>A<br>B</h1><img src="https://x.example/a.jpg"></section><section><h2>二</h2></section></body></html>';
  const bare = '<p>本文だけ</p>';
  for (const raw of [noSec, noMain, bare]) {
    for (const pack of PACK_OPTS) {
      const r = await build(pack, raw);
      assert.equal(r.status, 'ok', `${raw.slice(0, 30)} ${pack.index}`);
      assert.equal(unsafeAfterHtml(r.html), false);
    }
  }
  assert.equal((await build({ index: 0, persona: 'natural' }, noSec)).pack.mascotSlots, 0);
  assert.match((await build({ index: 1, persona: 'natural' }, noMain)).html, /<section class="pw-hero">/);
});

test('T-A-9: pack 未指定の出力は 0.59.0 のまま（pw- なし・motion の層・イラストは文書の最初の 1 枚）', async () => {
  const r = await build(null);
  assert.equal(r.status, 'ok');
  assert.ok(!/pw-/.test(r.html), 'pack が無ければ飾りなし');
  assert.ok(r.html.includes(AFTER_MOTION_CSS.lively));
  assert.equal(r.pack, undefined);
  assert.match(r.html, /data-pimg="3"/, '0.59.0: イラスト（3）が写真の枠に入る');
  assert.ok(!/data-pimg="4"/.test(r.html));
});

// ---------- 0.60.0 review fixes（Codex P2 ×2・CR Minor・SE Low） ----------
test('Codex P2: 濃い地＋白い文字の section（bg-primary text-white）はパックの面の色で上書きしない', async () => {
  const dark = '<section class="bg-primary text-white py-16"><h2>濃い帯</h2><div class="grid"><div><p>白い文字</p></div></div></section>';
  const raw = STITCH_RAW.replace('</main>', `${dark}</main>`);
  for (const persona of ['storybook', 'natural', 'dynamic']) {
    const r = await build({ index: 2, persona }, raw);
    assert.equal(r.status, 'ok');
    assert.match(r.html, /<section class="pw-sec pw-keep bg-primary text-white py-16">/, persona);
    assert.equal((r.html.match(/pw-keep/g) ?? []).length - (r.html.match(/:not\(\.pw-keep\)/g) ?? []).length, 2, '印は濃い帯とその中のカードの 2 つだけ');
    const css = afterPackCss(presentAfterPackKey(2, persona), null);
    for (const [sel, body] of leafRules(css)) {
      // 面の色（section そのもの・その ::before の波）は .pw-sec:not(.pw-keep)、カード（.grid の子）は :not(.pw-keep) だけを塗る。葉（::after）は飾り
      if (!/\.pw-sec\b/.test(sel) || !/background:/.test(body)) continue;
      if (/\.grid > /.test(sel)) assert.match(sel, /\.grid > [^\s]*:not\(\.pw-keep\)/, `${persona}: ${sel}`);
      else if (/\.pw-sec[^\s]*$/.test(sel) && !/::after$/.test(sel)) assert.match(sel, /\.pw-sec:not\(\.pw-keep\)/, `${persona}: ${sel}`);
    }
  }
  const { html } = decorateAfterHtml(`<main><section><h1>A</h1></section><section class="bg-slate-800"><h2>x</h2></section><section class="dark:bg-gray-900 bg-white"><h2>y</h2></section></main>`, [], { index: 2, persona: 'natural' });
  assert.match(html, /class="pw-sec pw-keep bg-slate-800"/);
  assert.match(html, /class="pw-sec dark:bg-gray-900 bg-white"/, '明るい地（bg-white）は塗る（lead r3: 輝度で決める）');
  assert.match(decorateAfterHtml('<main><section><h1>A</h1></section><section class="dark:bg-gray-900 py-8"><h2>y</h2></section></main>', [], { index: 2, persona: 'natural' }).html,
    /class="pw-sec dark:bg-gray-900 py-8"/, 'dark: の変化形だけでは keep にしない');
});

test('Codex P2 r2: 作者の地と文字の組（カード・inline style・明るい文字の section の中の透明なカード）を上書きしない', () => {
  const pack = { index: 2, persona: 'storybook' };
  const deco = (sec) => decorateAfterHtml(`<main><section><h1>A</h1></section>${sec}</main>`, [], pack).html;
  // 1. カード .grid > div.bg-primary.text-white
  const card = deco('<section class="py-8"><div class="grid grid-cols-2"><div class="bg-primary text-white p-4">濃いカード</div><div class="p-4">透明なカード</div></div></section>');
  assert.match(card, /<section class="pw-sec py-8">/, 'section は透明なので塗る');
  assert.match(card, /<div class="pw-keep bg-primary text-white p-4">濃いカード/);
  assert.match(card, /<div class="p-4">透明なカード/, '透明なカードは塗る');
  // 2. inline の濃い地と白い文字の section（引用の形によらない）
  const inline = deco(`<section style='background:#123;color:#fff'><div class=grid><div>中</div></div></section>`);
  assert.match(inline, /<section style="background:#123;color:#fff" class="pw-sec pw-keep">/);
  assert.match(inline, /<div class="pw-keep">中/, '白い文字を継ぐカードも塗らない');
  // 3. 明るい文字（text-white）の section の中の透明なカード（入れ子の中でも継ぐ）
  const nested = deco('<section class="text-white"><div class="wrap"><div class="grid"><article><p>白い文字</p></article></div></div></section>');
  assert.match(nested, /<section class="pw-sec pw-keep text-white">/);
  assert.match(nested, /<article class="pw-keep"><p>白い文字/);
  // Codex r3: rgb() の百分率の白い文字（bg-black の section の中のカード）
  const pct = deco('<section class="bg-black"><div class="grid"><div style="color:rgb(100% 100% 100%)">白</div></div></section>');
  assert.match(pct, /<div style="color:rgb\(100% 100% 100%\)" class="pw-keep">白/);
  // lead r3: 設定で明るいと分かる地（bg-surface）は塗る・設定に無い色の語は塗らない（安全側）
  const cfg = CONFIGS[1];
  const light = decorateAfterHtml('<main><section><h1>A</h1></section><section class="py-8 bg-surface"><div class="grid"><div class="bg-surface p-4 text-on-surface">c</div></div></section></main>', [], pack, 2, cfg).html;
  assert.match(light, /<section class="pw-sec py-8 bg-surface">/, 'bg-surface（#fffaf3）の section は塗る');
  assert.match(light, /<div class="bg-surface p-4 text-on-surface">c/, '明るい地のカードも塗る');
  assert.match(decorateAfterHtml('<main><section><h1>A</h1></section><section class="bg-surface"><h2>x</h2></section></main>', [], pack).html, /class="pw-sec pw-keep bg-surface"/, '設定が無ければ色を読めない → 塗らない');
  assert.match(decorateAfterHtml('<main><section><h1>A</h1></section><section class="bg-primary/10"><h2>x</h2></section></main>', [], pack, 2, cfg).html, /class="pw-sec bg-primary\/10"/, '薄い重ね（/10）は明るい');
  // Codex r5: 読めない色の役割の文字（設定なしの text-surface）は塗らない。大きさの語（text-3xl）は関係ない
  assert.match(decorateAfterHtml('<main><section><h1>A</h1></section><section class="text-surface text-3xl"><h2>x</h2></section></main>', [], pack).html, /class="pw-sec pw-keep text-surface text-3xl"/);
  assert.match(decorateAfterHtml('<main><section><h1>A</h1></section><section class="text-3xl text-center"><h2>x</h2></section></main>', [], pack).html, /class="pw-sec text-3xl text-center"/);
  // inline の暗い文字・透明の地は塗る
  const dark = deco('<section style="color:#222;background:transparent"><div class="grid"><div>x</div></div></section>');
  assert.match(dark, /<section style="color:#222;background:transparent" class="pw-sec">/);
  assert.match(dark, /<div class="grid"><div>x/);
  // CSS: パックはカードを無条件に塗らない（全パック）
  for (const k of AFTER_PACK_KEYS) {
    for (const [sel, body] of leafRules(afterPackCss(k, null))) {
      if (/background:/.test(body) && /\.grid > \*(?:$|:)/.test(sel)) assert.fail(`${k}: ${sel} はカードを無条件に塗る`);
    }
  }
});

test('Codex P2: section が無く飾りがマスコットを置かないなら、イラストは 0.59.0 と同じく写真の枠に残る', async () => {
  const noSec = '<!DOCTYPE html><html><head></head><body><main><div><h1>見出し</h1><img src="https://x.example/a.jpg"></div></main></body></html>';
  const r = await build({ index: 2, persona: 'storybook' }, noSec, [{ id: 7, role: 'illustration', w: 400, h: 400, bytes: 100 }]);
  assert.equal(r.status, 'ok');
  assert.equal(r.pack.mascotSlots, 0);
  assert.match(r.html, /data-pimg="7"/, 'イラストを捨てない');
  // マスコットを置く（section あり）なら写真の枠には入らない（T-A-6 と同じ）
  const withSec = await build({ index: 2, persona: 'storybook' }, noSec.replace('<div><h1>見出し</h1><img src="https://x.example/a.jpg"></div>', '<section><div><h1>見出し</h1><p>x</p></div><img src="https://x.example/a.jpg"></section>'), [{ id: 7, role: 'illustration', w: 400, h: 400, bytes: 100 }]);
  assert.equal(withSec.pack.mascotSlots, 1);
  assert.equal((withSec.html.match(/data-pimg="7"/g) ?? []).length, 1, 'マスコットの台の 1 つだけ');
});

test('Codex P2: main が無いとき header / footer の中の section を hero・段にしない', () => {
  const raw = '<body><header><section class="topbar"><a href="#">x</a></section></header><section><h1>本当の hero</h1></section><section><h2>二</h2></section><footer><section class="f"><p>f</p></section></footer></body>';
  const { html } = decorateAfterHtml(raw, [], { index: 0, persona: 'natural' });
  assert.match(html, /<section class="topbar">/);
  assert.match(html, /<section class="f">/);
  assert.match(html, /<section class="pw-hero"><h1>/);
  assert.match(html, /<section class="pw-sec"><h2 class="pw-h">二/);
});

test('CR Minor・SE Low: 引用なし・単引用の class と属性の中の > でも壊さない／h1 の親が hero なら台は hero の直後の行', () => {
  const raw = `<body class=bg-surface><main><section class='relative' data-x="a>b"><div class=col><h1>A</h1><a class=bg-primary href="#">CTA</a></div></section><section data-y='1>2' class=py-8><h2 class=t>二</h2></section></main></body>`;
  const imgs = [{ id: 3, role: 'illustration', w: 600, h: 600, bytes: 100 }];
  const { html, stats } = decorateAfterHtml(raw, imgs, { index: 0, persona: 'natural' });
  assert.match(html, /<body class="pw-root pw-v1 pw-p-v1 bg-surface">/);
  assert.match(html, /<section class="pw-hero relative" data-x="a&gt;b">/);
  assert.match(html, /<section data-y="1&gt;2" class="pw-sec py-8"><h2 class="pw-h t">/);
  assert.match(html, /CTA<\/a><div class="pw-plate pw-hplate"/, '文字の列（div.col）の末尾');
  assert.equal(stats.mascotSlots, 1);
  const flat = decorateAfterHtml('<main><section class="x"><h1>A</h1><p>b</p></section><section><h2>c</h2></section></main>', imgs, { index: 0, persona: 'natural' });
  assert.doesNotMatch(flat.html, /pw-hplate/, 'h1 の親が section そのものなら台を section の中に置かない');
  assert.match(flat.html, /<\/section><div class="pw-mrow" aria-hidden="true"><div class="pw-plate"><img [^>]*pw-m-hero/);
});

test('1210 CR MAJOR 1: 文字の列が写真の上に重なる hero（案2 の全幅の 1 画面目）は、台を列に入れず hero の直後の行へ（写真の上に置かない）', () => {
  const imgs = [{ id: 3, role: 'illustration', w: 600, h: 600, bytes: 100 }];
  const tail = '<section class="py-16"><h2>二</h2></section></main></body>';
  const overlays = {
    // Stitch に近い形: relative の section・absolute の写真・暗幕・z-10 の文字の列（h1 + CTA）
    'absolute img + z-10 overlay': '<body><main><section class="relative h-[640px] overflow-hidden"><img data-pimg="1" src="data:," alt="" class="absolute inset-0 w-full h-full object-cover" /><div class="absolute inset-0 bg-black/40"></div><div class="relative z-10 max-w-3xl mx-auto px-6"><h1>A</h1><a class="bg-primary" href="#">CTA</a></div></section>',
    'img inside absolute wrapper': '<body><main><section class="relative"><div class="absolute inset-0"><img data-pimg="1" src="data:," alt="" class="w-full h-full object-cover" /></div><div class="relative z-10"><h1>A</h1><a href="#">CTA</a></div></section>',
    'background image (data-pbg)': '<body><main><section class="relative"><div class="absolute inset-0 bg-center" data-pbg="2"></div><div class="relative z-10"><h1>A</h1><a href="#">CTA</a></div></section>',
    'bg-cover on the section': '<body><main><section class="bg-cover bg-center min-h-screen" data-pbg="2"><div class="max-w-3xl"><h1>A</h1><a href="#">CTA</a></div></section>',
    'absolute text column over an in-flow photo': '<body><main><section class="relative"><img data-pimg="1" src="data:," alt="" class="w-full h-[600px] object-cover" /><div class="absolute inset-0 flex items-center"><div class="px-8"><h1>A</h1><a href="#">CTA</a></div></div></section>',
    'md:absolute text column': '<body><main><section class="relative"><img data-pimg="1" src="data:," alt="" class="w-full object-cover" /><div class="md:absolute md:inset-x-0 md:bottom-0"><h1>A</h1><a href="#">CTA</a></div></section>',
  };
  for (const [label, head] of Object.entries(overlays)) for (const index of [0, 1, 2]) {
    const { html, stats } = decorateAfterHtml(head + tail, imgs, { index, persona: 'natural' });
    assert.doesNotMatch(html, /pw-hplate/, `${label} 案${index + 1}: 列の中に台を置かない`);
    assert.match(html, /<\/section><div class="pw-mrow" aria-hidden="true"><div class="pw-plate"><img [^>]*pw-m-hero/, `${label} 案${index + 1}: hero の直後の行`);
    assert.ok(stats.mascotSlots >= 1, label);
  }
  // 対照: 左右に分けた hero（写真は流れの中）は今までどおり列の末尾（CTA の下）
  const split = '<body><main><section class="grid md:grid-cols-2 gap-8"><div class="col"><h1>A</h1><a href="#">CTA</a></div><div class="relative"><img data-pimg="1" src="data:," alt="" class="w-full h-full object-cover rounded-xl" /></div></section>';
  assert.match(decorateAfterHtml(split + tail, imgs, { index: 1, persona: 'natural' }).html, /CTA<\/a><div class="pw-plate pw-hplate"/);
  // 飾りの absolute（画像なし）があっても、文字の列が流れの中なら列の末尾のまま
  const deco = '<body><main><section class="relative"><div class="absolute -top-10 right-0 w-64 h-64 rounded-full bg-primary/10"></div><div class="col"><h1>A</h1><a href="#">CTA</a></div></section>';
  assert.match(decorateAfterHtml(deco + tail, imgs, { index: 0, persona: 'natural' }).html, /CTA<\/a><div class="pw-plate pw-hplate"/);
});

test('CR Nit: 入りの動き（h1 ~）は hero の台（pw-hplate）を二重に動かさない', () => {
  for (const k of AFTER_PACK_KEYS) {
    const css = afterPackCss(k, null);
    assert.doesNotMatch(css, /h1 ~ \*/, k);
    assert.match(css, /h1 ~ :not\(\.pw-hplate\)/, k);
  }
});

// ---------------------------------------------------------------------------
// 0.62.0-quality（PLAN_0.62.0_STRATEGY_BRANCHING §5 Q3 低コントラスト）: 0.61.0 段階 2 の S3-v3 は暗い地（#131313）・明るい文字（#e5e2e1）のページで、
// natural のパックが section に明るい面（#f3ede9 / #fff）を塗り、見出し（text-on-surface）が読めなかった。ページが暗いと読めたら section とカードを塗らない
// ---------------------------------------------------------------------------
const { pageIsDark, configColorMap } = req(join(libDir, 'present/afterPacks.js'));
const DARK_CFG_RAW = '<script id="tailwind-config">tailwind.config = { darkMode: "class", theme: { extend: { colors: { primary: "#d6c3b9", "primary-container": "#9c6644", surface: "#131313", "on-surface": "#e5e2e1", "on-secondary": "#25332c" } } } }</script>';
const DARK_RAW = STITCH_RAW.replace(CFG_RAW, DARK_CFG_RAW).replace('<html lang="ja">', '<html class="dark" lang="ja">').replace('<body class="bg-surface">', '<body class="bg-surface text-on-surface">').replace(/<h2 class="text-3xl">/g, '<h2 class="text-3xl text-on-surface">');

test('Q3: 暗いページ（bg-surface #131313・text-on-surface #e5e2e1）では案3 の 3 パックとも section・カードを塗らない（全部 pw-keep）', async () => {
  const dark = parseTailwindConfig(DARK_RAW);
  assert.equal(pageIsDark(sanitizeStitchHtml(DARK_RAW), configColorMap(dark)), true);
  for (const persona of ['natural', 'storybook', 'dynamic']) {
    const r = await build({ index: 2, persona }, DARK_RAW);
    assert.equal(r.status, 'ok', persona);
    const secs = [...r.html.matchAll(/<section class="([^"]*)"/g)].map((m) => m[1]);
    assert.ok(secs[0].startsWith('pw-hero'), persona);
    assert.equal(secs.length, 5, persona);
    for (const c of secs.slice(1)) assert.match(c, /^pw-sec pw-keep /, `${persona}: ${c}`);
    // .grid の直接の子（カード）も塗らない
    const cards = [...r.html.matchAll(/<div class="grid[^"]*">\s*<div class="([^"]*)"/g)].map((m) => m[1]);
    assert.ok(cards.length >= 4, persona);
    for (const c of cards) assert.match(c, /(?:^| )pw-keep(?: |$)/, `${persona}: card ${c}`);
    assert.equal(unsafeAfterHtml(r.html), false);
  }
});

test('Q3: 明るいページ・色の読めないページは 0.60.0 と同じく塗る（pageIsDark false）・inline の暗い地 / 明るい文字・text-white は暗い', async () => {
  const light = parseTailwindConfig(STITCH_RAW);
  assert.equal(pageIsDark(sanitizeStitchHtml(STITCH_RAW), configColorMap(light)), false, '#fffaf3 の地');
  assert.equal(pageIsDark('<body class="bg-surface text-on-surface"><main></main></body>', configColorMap(null)), false, '設定が無い＝読めない → 塗る側（0.60.0 と同じ）');
  assert.equal(pageIsDark('<body><main class="bg-black"></main></body>', configColorMap(null)), true, 'main の地');
  assert.equal(pageIsDark('<body class="text-white"></body>', configColorMap(null)), true);
  assert.equal(pageIsDark(`<body style='background-color:#101010'></body>`, configColorMap(null)), true);
  assert.equal(pageIsDark('<body style="color:rgb(240,240,240)"></body>', configColorMap(null)), true);
  assert.equal(pageIsDark('<body class="dark:bg-black md:text-white bg-white"></body>', configColorMap(null)), false, '変化形は見ない');
  assert.equal(pageIsDark('<body class="bg-gradient-to-b from-black"></body>', configColorMap(null)), false, '読めない地は塗る側');
  for (const persona of ['natural', 'storybook', 'dynamic']) {
    const r = await build({ index: 2, persona });
    const secs = [...r.html.matchAll(/<section class="([^"]*)"/g)].map((m) => m[1]).slice(1);
    assert.equal(secs.length, 4, persona);
    for (const c of secs) assert.match(c, /^pw-sec (?!pw-keep)/, `${persona}: ${c}`);
  }
});

test('CR Minor: pageIsDark は透明（transparent・#0000・#10101000・rgba(…,0)・rgb(… / 0)）を暗い地にしない／黒（rgb(0,0,0)）は暗い', () => {
  const none = configColorMap(null);
  for (const bg of ['transparent', '#0000', '#10101000', 'rgba(0,0,0,0)', 'rgb(0 0 0 / 0)', 'rgba(16, 16, 16, 0%)']) {
    assert.equal(pageIsDark(`<body style="background-color:${bg}"></body>`, none), false, bg);
  }
  assert.equal(pageIsDark('<body style="color:rgba(255,255,255,0)"></body>', none), false, '透明な白い文字');
  for (const bg of ['rgb(0,0,0)', '#000', 'rgba(0,0,0,0.9)', 'rgb(0 0 0 / 1)']) assert.equal(pageIsDark(`<body style="background:${bg}"></body>`, none), true, bg);
});

test('0.62.0-quality 横はみ出し: 全パックで html・body.pw-root・main に overflow-x:clip（body だけだと viewport へ移って切れない）・html/body に hidden を置かない（sticky を壊さない）', async () => {
  for (const key of AFTER_PACK_KEYS) {
    for (const cfg of [null, CONFIGS[1]]) {
      const css = afterPackCss(key, cfg);
      const rules = [...css.matchAll(/([^{}]+){([^{}]*)}/g)].map((m) => [m[1].trim(), m[2]]);
      assert.ok(rules.some(([s, d]) => s === 'html' && /(?:^|;)overflow-x:clip(?:;|$)/.test(d)), `${key}: html clip`);
      assert.ok(rules.some(([s, d]) => s === 'body.pw-root' && /(?:^|;)overflow-x:clip(?:;|$)/.test(d)), `${key}: body clip`);
      assert.ok(rules.some(([s, d]) => s === '.pw-root main:not([class*="max-w"]):not(.container):not([class*="overflow-x-"])' && /(?:^|;)overflow-x:clip(?:;|$)/.test(d)), `${key}: main clip（body.scrollWidth に残さない）`);
      for (const [s, d] of rules) {
        if (!/(?:^|,)\s*(?:html|body(?:\.[\w-]+)*|\.pw-root main(?::not\([^)]*\))?)\s*(?:,|$)/.test(s)) continue;
        assert.ok(!/overflow(?:-[xy])?:(?:hidden|auto|scroll)/.test(d), `${key}: ${s} にスクロールの箱を作る overflow`);
      }
    }
  }
  const r = await build({ index: 1 });
  assert.match(r.html, /<body class="pw-root /, 'clip が効く body の class');
});

// ---- 12-08 本番（aigran-recruit.net）: 案2 hero の見出しの角が切れる・案3 の波が見出しに重なる ----
const IMG_HAS = ':has(> img[data-pimg]:not(.pw-mascot))';
const NO_TEXT_HEAD = ':not(:has(:is(h1,';

test('12-08 案2: 画像の枠の形（角丸・回転・余白・縁・影）は文字の要素を含まない箱だけ（写真と h1 が同じ箱の直下でも h1 の角を切らない）', () => {
  for (const key of AFTER_PACK_KEYS) {
    for (const cfg of [null, CONFIGS[1]]) {
      let shaped = 0;
      for (const [s, d] of leafRules(afterPackCss(key, cfg))) {
        if (!s.includes(IMG_HAS)) continue;
        if (/^overflow:hidden$/.test(d)) continue; // 共通の overflow（形を付けない。写真の拡大を枠に収める）
        let at = -1;
        while ((at = s.indexOf(IMG_HAS, at + 1)) >= 0) {
          assert.ok(s.startsWith(NO_TEXT_HEAD, at + IMG_HAS.length), `${key}: ${s.slice(0, 120)} {${d.slice(0, 40)}}`);
          shaped++;
        }
      }
      assert.ok(shaped > 0, `${key}: 枠の形の規則がある`);
    }
  }
});

test('12-08 案3 storybook: 余白の class が無い section だけ上下に余白（:where で詳細度 0＝Tailwind の p-/pt-/py- が勝つ）', () => {
  const rules = leafRules(afterPackCss('v3-storybook', CONFIGS[1]));
  const pad = rules.find(([s]) => s === ':where(.pw-v3 .pw-sec:not(.pw-keep))');
  assert.ok(pad, 'padding の既定がある');
  assert.match(pad[1], /padding-top:(?:2[4-9]|[3-9]\d)px/, '波（18px）と見出しの間が 24px 以上');
  for (const key of AFTER_PACK_KEYS.filter((k) => k !== 'v3-storybook')) {
    assert.ok(!afterPackCss(key, CONFIGS[1]).includes(':where(.pw-v3 .pw-sec'), `${key} には付けない`);
  }
});

test('12-08 案2: section の飾りの丸は上へはみ出さない（後の section の層ごと前の section の見出しに乗るため）', () => {
  for (const cfg of [null, CONFIGS[1]]) {
    const circle = leafRules(afterPackCss('v2', cfg)).filter(([s, d]) => /\.pw-sec:nth-of-type\(even\)::before$/.test(s) && /width:/.test(d));
    assert.equal(circle.length, 1);
    assert.doesNotMatch(circle[0][1], /(?:^|;)top:-/, circle[0][1]);
  }
});

test('12-08 回帰: 写真と見出しが同じ箱にあるスマホ型の hero でも全パックで ok・unsafeAfterHtml false', async () => {
  const raw = `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><script src="https://cdn.tailwindcss.com"></script>${CFG_RAW}</head>
<body class="bg-surface"><header class="p-4"><img alt="logo" class="h-10" src="https://lh3.googleusercontent.com/logo"></header>
<main class="px-5 space-y-8"><section class="pt-6"><div class="flex flex-col gap-4"><img alt="笑顔" class="w-full h-56 object-cover rounded-3xl" src="https://lh3.googleusercontent.com/hero">
<p class="text-xs">ラベルの言葉</p><h1 class="text-3xl">見出しの一行目<br/>見出しの二行目</h1></div></section>
<section class="space-y-4"><h2 class="text-2xl">見出し2の言葉</h2><div class="grid grid-cols-1 gap-4"><div class="rounded-xl bg-white"><img alt="写真" src="https://lh3.googleusercontent.com/c1"><h3>小見出し</h3><p>本文</p></div></div></section>
<section class="space-y-4"><h2 class="text-2xl">見出し3の言葉</h2><p>本文3</p></section></main></body></html>`;
  for (const pack of PACK_OPTS) {
    const r = await build(pack, raw);
    assert.equal(r.status, 'ok', JSON.stringify(pack));
    assert.equal(unsafeAfterHtml(r.html), false, JSON.stringify(pack));
    assert.match(r.html, /<section class="pw-hero /, 'hero の印');
  }
});
