'use strict';
/**
 * present-wow: 演出パック（CSS だけ）と、コードが置く飾り（マスコットの枠・キーワード帯）。PROTOTYPE。本番コードから import しない。
 * - 入力は buildAfterHtml の出力（data-pimg / data-pbg の枠つき・script なし）と run.beforeImages と案の番号
 * - 出力の HTML に足すのは <img data-pimg="ID" src="data:," alt=""> と <div class="pw-…"> だけ。画像そのものは入れない（画面の afterSrcDoc が ID で差し替える）
 * - CSS: url( ・@import ・バックスラッシュを使わない。透明は @keyframes の from だけ（fill backwards）。
 *   スクロール連動（animation-timeline: view()）は translate / scale / rotate だけ（対応しないブラウザでは最終の位置のまま＝見える）
 * - 動きはすべて prefers-reduced-motion: no-preference の中。形・枠・色・大きな文字は動きを止めても残る
 */

const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const FALLBACK = {
  primary: '#3b6fd8', 'primary-container': '#9cc0ff', secondary: '#c2185b', 'secondary-container': '#ffd1e0',
  tertiary: '#8a5a00', 'tertiary-container': '#ffe08a', 'primary-fixed': '#dce8ff', surface: '#ffffff', 'on-surface': '#1b1b1f',
};

/** 検査済みの tailwind.config（parseTailwindConfig）の色。#rgb / #rrggbb だけ使う（それ以外は既定の色） */
function siteColors(config) {
  const src = (config && config.extend && config.extend.colors) || {};
  const out = {};
  for (const k of Object.keys(FALLBACK)) {
    const v = typeof src[k] === 'string' ? src[k].trim() : '';
    out[k] = HEX_RE.test(v) ? v.toLowerCase() : FALLBACK[k];
  }
  return out;
}

function rgba(hex, a) {
  let h = hex.slice(1);
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

const motion = (css) => `@media (prefers-reduced-motion: no-preference){${css}}`;
const scrollMotion = (css) => motion(`@supports (animation-timeline: view()){${css}}`);
/** 遅れの段（最大 n 段） */
const stagger = (sel, n, step, base = 0) => Array.from({ length: n }, (_, i) => `${sel}:nth-child(${i + 1}){animation-delay:${(base + i * step).toFixed(2)}s}`).join('');

/** 画像の枠（img の親）。ヒーロー・マスコット・ロゴ（header）を除く */
const FRAME = (v) => `.pw-${v} main :not(.pw-hero):has(> img[data-pimg]:not(.pw-mascot))`;
const GRID_FRAME = (v) => `.pw-${v} main .grid :has(> img[data-pimg]:not(.pw-mascot))`;
const HERO_MEDIA = (v) => `.pw-${v} .pw-hero img[data-pimg]:not(.pw-mascot),.pw-${v} .pw-hero [data-pbg]`;

/** 全案に共通（形だけ。動きは無し） */
const COMMON = [
  'body.pw-root{overflow-x:clip}',
  '.pw-hero{position:relative;isolation:isolate}',
  '.pw-mascot{pointer-events:none;user-select:none;object-fit:contain;height:auto;display:block;background:none}',
  '.pw-line{display:inline-block}',
  '.pw-sec{position:relative;isolation:isolate}',
  // 枠の中の写真は枠いっぱい（Stitch の hover:scale と共存させるため個別の scale / translate だけを動かす）
  '.pw-root main :has(> img[data-pimg]:not(.pw-mascot)){overflow:hidden}',
].join('');

// ---------------------------------------------------------------------------
// 案1 上品・面影（editorial calm）
// ---------------------------------------------------------------------------
function packV1(c) {
  const v = 'v1';
  const stat = [
    `.pw-${v} .pw-hero h1{letter-spacing:.04em;line-height:1.35}`,
    `.pw-${v} .pw-h{letter-spacing:.06em}`,
    `.pw-${v} .pw-h::after{content:"";display:block;width:56px;height:2px;margin-top:18px;background:${c.primary};border-radius:2px}`,
    `.pw-${v} .text-center .pw-h::after,.pw-${v} .pw-h.text-center::after{margin-left:auto;margin-right:auto}`,
    // アーチと角丸の額縁＋細い線（outline-offset で紙のマット風）
    `${GRID_FRAME(v)}{margin:14px 14px 4px;width:auto;border-radius:28px;outline:1px solid ${rgba(c.primary, 0.35)};outline-offset:5px}`,
    `.pw-${v} main .grid > :nth-child(odd) :has(> img[data-pimg]:not(.pw-mascot)){border-radius:999px 999px 24px 24px}`,
    `${FRAME(v)}{border-radius:28px}`,
    // カードの段差（md 以上。編集デザインのリズム）
    `@media (min-width:768px){.pw-${v} main .grid > :nth-child(even){translate:0 26px}}`,
    `.pw-${v} main .grid > *{transition:transform .6s cubic-bezier(.2,.7,.2,1),box-shadow .6s ease}`,
    `.pw-${v} main .grid > *:hover{transform:translateY(-6px);box-shadow:0 22px 40px -18px ${rgba(c['on-surface'], 0.35)}}`,
    `.pw-${v} .pw-m-hero{position:absolute;right:5%;bottom:28px;width:clamp(120px,15vw,210px);z-index:15;filter:drop-shadow(0 10px 18px ${rgba(c['on-surface'], 0.18)})}`,
  ].join('');
  const anim = [
    '@keyframes pw1-line{from{opacity:0;translate:0 .5em;clip-path:inset(0 0 100% 0)}to{opacity:1;translate:0 0;clip-path:inset(0 0 0 0)}}',
    '@keyframes pw1-up{from{opacity:0;translate:0 18px}}',
    '@keyframes pw1-kb{from{scale:1.02;translate:0 0}to{scale:1.14;translate:-2% -1.5%}}',
    '@keyframes pw1-breathe{0%,100%{translate:0 0;rotate:0deg}50%{translate:0 -6px;rotate:-1.5deg}}',
    '@keyframes pw1-in{from{opacity:0;translate:0 24px}}',
    `.pw-${v} .pw-hero .pw-line{animation:pw1-line .9s cubic-bezier(.2,.7,.2,1) backwards}`,
    `.pw-${v} .pw-hero .pw-l1{animation-delay:.1s}.pw-${v} .pw-hero .pw-l2{animation-delay:.35s}.pw-${v} .pw-hero .pw-l3{animation-delay:.6s}.pw-${v} .pw-hero .pw-l4{animation-delay:.8s}`,
    `.pw-${v} .pw-hero h1 ~ *{animation:pw1-up .8s ease-out .7s backwards}`,
    `${HERO_MEDIA(v)}{animation:pw1-kb 18s ease-in-out infinite alternate}`,
    `.pw-${v} .pw-m-hero{animation:pw1-in 1s ease-out .9s backwards,pw1-breathe 6s ease-in-out 1.9s infinite}`,
    `.pw-${v} main section:not(.pw-hero){animation:pw1-up .8s ease-out .25s backwards}`,
  ].join('');
  const scroll = [
    '@keyframes pw1-settle{from{scale:1.18}to{scale:1}}',
    `.pw-${v} main .grid img[data-pimg]:not(.pw-mascot){animation:pw1-settle linear both;animation-timeline:view();animation-range:entry 0% cover 45%}`,
  ].join('');
  return COMMON + stat + motion(anim) + scrollMotion(scroll);
}

// ---------------------------------------------------------------------------
// 案2 ポップ・親しみ
// ---------------------------------------------------------------------------
function packV2(c) {
  const v = 'v2';
  const blobA = '42% 58% 63% 37% / 41% 44% 56% 59%';
  const blobB = '58% 42% 38% 62% / 55% 61% 39% 45%';
  const stat = [
    `.pw-${v} .pw-hero h1{font-weight:800}`,
    `.pw-${v} .pw-h{text-decoration:underline wavy ${c['primary-container']};text-decoration-thickness:3px;text-underline-offset:12px;text-decoration-skip-ink:none}`,
    // 写真は丸い不定形＋色のずれた影
    `${GRID_FRAME(v)}{margin:14px 24px 26px 14px;width:auto;border-radius:${blobA};box-shadow:12px 12px 0 ${c['secondary-container']}}`,
    `.pw-${v} main .grid > :nth-child(3n+2) :has(> img[data-pimg]:not(.pw-mascot)){box-shadow:12px 12px 0 ${c['tertiary-container']}}`,
    `.pw-${v} main .grid > :nth-child(3n) :has(> img[data-pimg]:not(.pw-mascot)){box-shadow:12px 12px 0 ${c['primary-container']}}`,
    `${FRAME(v)}{border-radius:${blobB}}`,
    `.pw-${v} main .grid > *{border-radius:28px}`,
    `.pw-${v} a[class*="bg-primary"],.pw-${v} button[class*="bg-primary"]{border-radius:999px;box-shadow:0 6px 0 ${rgba(c['on-surface'], 0.18)}}`,
    // 背景のやわらかい丸（ヒーローと偶数の section）
    `.pw-${v} .pw-hero::before,.pw-${v} .pw-hero::after,.pw-${v} .pw-sec:nth-of-type(even)::before{content:"";position:absolute;border-radius:50%;pointer-events:none}`,
    `.pw-${v} .pw-hero::before{width:280px;height:280px;left:-60px;top:18%;background:${rgba(c['primary-container'], 0.45)};z-index:1}`,
    `.pw-${v} .pw-hero::after{width:180px;height:180px;right:24%;top:10%;background:${rgba(c['tertiary-container'], 0.45)};z-index:1}`,
    `.pw-${v} .pw-sec:nth-of-type(even)::before{width:340px;height:340px;right:-90px;top:-70px;background:${rgba(c['secondary-container'], 0.55)};z-index:-1}`,
    `.pw-${v} .pw-m-hero{position:absolute;right:4%;bottom:70px;width:clamp(150px,22vw,300px);z-index:15;filter:drop-shadow(0 14px 16px ${rgba(c['on-surface'], 0.22)})}`,
    `.pw-${v} .pw-m-peek{position:absolute;top:-62px;right:7%;width:clamp(96px,10vw,140px);z-index:5}`,
    `.pw-${v} .pw-m-fly{position:absolute;top:30px;left:0;width:clamp(110px,12vw,170px);z-index:-1}`,
    '@media (max-width:640px){.pw-v2 .pw-m-hero{width:120px;bottom:12px}}',
  ].join('');
  const spring = 'cubic-bezier(.34,1.56,.64,1)';
  const anim = [
    '@keyframes pw2-pop{from{opacity:0;transform:translateY(40px) scale(.7)}}',
    `@keyframes pw2-bounce{from{opacity:0;transform:translateY(160px) scale(.5) rotate(-12deg)}55%{transform:translateY(-22px) scale(1.06) rotate(4deg)}75%{transform:translateY(8px) scale(.97) rotate(-2deg)}to{transform:none}}`,
    '@keyframes pw2-float{0%,100%{translate:0 0;rotate:0deg}50%{translate:0 -14px;rotate:3deg}}',
    '@keyframes pw2-wiggle{0%,62%,100%{rotate:0deg;translate:0 0}68%{rotate:-10deg;translate:0 -10px}74%{rotate:9deg}80%{rotate:-6deg;translate:0 -4px}86%{rotate:3deg}}',
    '@keyframes pw2-fly{from{translate:-30vw 0}25%{translate:20vw -24px}50%{translate:55vw 10px}75%{translate:85vw -18px}to{translate:120vw 0}}',
    `@keyframes pw2-blob{from{border-radius:${blobA}}to{border-radius:${blobB}}}`,
    '@keyframes pw2-drift{0%,100%{translate:0 0}50%{translate:24px -30px}}',
    '@keyframes pw2-word{from{opacity:0;transform:translateY(.6em) scale(.8)}}',
    `@keyframes pw2-jelly{30%{transform:scale(1.12,.88)}50%{transform:scale(.92,1.08)}70%{transform:scale(1.04,.96)}}`,
    `.pw-${v} .pw-hero .pw-line{animation:pw2-word .7s ${spring} backwards}`,
    `.pw-${v} .pw-hero .pw-l1{animation-delay:.1s}.pw-${v} .pw-hero .pw-l2{animation-delay:.28s}.pw-${v} .pw-hero .pw-l3{animation-delay:.46s}`,
    `.pw-${v} .pw-hero h1 ~ *{animation:pw2-pop .7s ${spring} .5s backwards}`,
    `.pw-${v} .pw-m-hero{animation:pw2-bounce 1s ${spring} .45s backwards,pw2-float 3.2s ease-in-out 1.5s infinite}`,
    `.pw-${v} .pw-m-peek{animation:pw2-wiggle 4s ease-in-out 1s infinite}`,
    `.pw-${v} .pw-m-fly{animation:pw2-fly 16s linear infinite}`,
    `.pw-${v} .pw-hero::before,.pw-${v} .pw-hero::after,.pw-${v} .pw-sec:nth-of-type(even)::before{animation:pw2-drift 7s ease-in-out infinite}`,
    `.pw-${v} .pw-hero::after{animation-duration:9s;animation-direction:reverse}`,
    `.pw-${v} main .grid > *{animation:pw2-pop .75s ${spring} backwards}`,
    stagger(`.pw-${v} main .grid > *`, 6, 0.1, 0.35),
    `${GRID_FRAME(v)}{animation:pw2-blob 6s ease-in-out infinite alternate}`,
    `.pw-${v} a[class*="bg-primary"]:hover,.pw-${v} button[class*="bg-primary"]:hover{animation:pw2-jelly .55s ease}`,
  ].join('');
  const scroll = [
    '@keyframes pw2-zoom{from{scale:1.25;rotate:-4deg}to{scale:1;rotate:0deg}}',
    `.pw-${v} main .grid img[data-pimg]:not(.pw-mascot){animation:pw2-zoom linear both;animation-timeline:view();animation-range:entry 0% cover 40%}`,
  ].join('');
  return COMMON + stat + motion(anim) + scrollMotion(scroll);
}

// ---------------------------------------------------------------------------
// 案3 ダイナミック・思いっきり
// ---------------------------------------------------------------------------
function packDynamic(c) {
  const v = 'v3';
  const stat = [
    `.pw-${v} .pw-hero h1{font-size:clamp(2.4rem,4.6vw,4.4rem);line-height:1.12;font-weight:900;letter-spacing:-.03em;word-break:auto-phrase}`,
    `.pw-${v} .pw-h{font-size:clamp(1.9rem,4vw,3.4rem);line-height:1.15;font-weight:900;letter-spacing:-.02em}`,
    `.pw-${v} main{counter-reset:pwsec}`,
    `.pw-${v} .pw-h::before{counter-increment:pwsec;content:counter(pwsec,decimal-leading-zero);display:block;font-size:clamp(2.6rem,6vw,5rem);line-height:1;font-weight:900;color:${c['primary-container']};margin-bottom:6px;letter-spacing:-.04em}`,
    // ヒーロー: 斜めの色の面（右側）
    `.pw-${v} .pw-hero::before{content:"";position:absolute;top:0;bottom:0;right:0;width:48%;background:${c['primary-container']};clip-path:polygon(24% 0,100% 0,100% 100%,0 100%);z-index:-1;pointer-events:none}`,
    `.pw-${v} .pw-hero img[data-pimg]:not(.pw-mascot){rotate:-2.5deg;box-shadow:0 30px 60px -20px ${rgba(c['on-surface'], 0.45)}}`,
    // ポラロイド（白い余白・下が広い・交互に傾く）
    `${GRID_FRAME(v)}{margin:16px;width:auto;background:#fff;padding:10px 10px 34px;box-shadow:0 18px 30px -14px ${rgba(c['on-surface'], 0.5)};border-radius:4px}`,
    `.pw-${v} main .grid > :nth-child(odd) :has(> img[data-pimg]:not(.pw-mascot)){rotate:-3deg}`,
    `.pw-${v} main .grid > :nth-child(even) :has(> img[data-pimg]:not(.pw-mascot)){rotate:2.5deg}`,
    `.pw-${v} main .grid > *{overflow:visible}`,
    `.pw-${v} main .grid > *:hover :has(> img[data-pimg]:not(.pw-mascot)){rotate:0deg;scale:1.04;transition:rotate .35s ease,scale .35s ease}`,
    // 偶数の section は色の面
    `.pw-${v} .pw-sec:nth-of-type(even){background:${c['primary-fixed']}}`,
    // キーワード帯（交差する 2 本のテープ）
    `.pw-${v} .pw-band{position:relative;z-index:30;overflow:hidden;white-space:nowrap;padding:16px 0;font-weight:900;font-size:clamp(1.4rem,3vw,2.4rem);line-height:1.2;letter-spacing:.02em}`,
    `.pw-${v} .pw-band-a{background:${c['on-surface']};color:#fff;rotate:-2.2deg;margin:-18px -3% 0;box-shadow:0 12px 26px -10px ${rgba(c['on-surface'], 0.5)}}`,
    `.pw-${v} .pw-band-b{background:${c['primary-container']};color:${c['on-surface']};rotate:1.6deg;margin:-14px -3% 24px;z-index:29}`,
    `.pw-${v} .pw-track{display:inline-flex;gap:0}`,
    `.pw-${v} .pw-track span{display:inline-block;padding:0 28px}`,
    `.pw-${v} .pw-track span::after{content:"";display:inline-block;width:.42em;height:.42em;margin-left:56px;border-radius:50%;background:currentColor;vertical-align:middle;opacity:.6}`,
    `.pw-${v} .pw-bands{position:relative;overflow-x:clip;padding:8px 0}`,
    `.pw-${v} .pw-m-hero{position:absolute;right:3%;top:64px;width:clamp(150px,20vw,270px);z-index:31;filter:drop-shadow(0 16px 20px ${rgba(c['on-surface'], 0.3)})}`,
    `.pw-${v} .pw-m-cta{position:absolute;left:3%;bottom:-8px;width:clamp(120px,16vw,230px);z-index:5;rotate:-8deg}`,
    `.pw-${v} .pw-m-fly{position:absolute;top:-36px;left:0;width:clamp(90px,10vw,140px);z-index:32}`,
    '@media (max-width:640px){.pw-v3 .pw-m-hero{width:110px;top:auto;bottom:12px}.pw-v3 .pw-m-cta{display:none}}',
  ].join('');
  const anim = [
    '@keyframes pw3-line{from{opacity:0;translate:0 .9em;clip-path:inset(0 0 100% 0)}to{opacity:1;translate:0 0;clip-path:inset(0 0 0 0)}}',
    '@keyframes pw3-slab{from{translate:100% 0}}',
    '@keyframes pw3-from-right{from{opacity:0;translate:60% 0;rotate:10deg}}',
    '@keyframes pw3-slide-in{from{opacity:0;translate:40vw 0}}',
    '@keyframes pw3-hop{0%,40%,100%{translate:0 0;scale:1 1}48%{translate:0 0;scale:1.08 .9}58%{translate:0 -38px;scale:.95 1.06}70%{translate:0 0;scale:1.05 .94}78%{scale:1 1}}',
    '@keyframes pw3-marquee{from{transform:translateX(0)}to{transform:translateX(-50%)}}',
    '@keyframes pw3-fly{from{translate:-20vw 0;rotate:-6deg}50%{translate:50vw -20px;rotate:4deg}to{translate:115vw 0;rotate:-6deg}}',
    '@keyframes pw3-up{from{opacity:0;translate:0 40px}}',
    `.pw-${v} .pw-hero .pw-line{animation:pw3-line .8s cubic-bezier(.16,1,.3,1) backwards}`,
    `.pw-${v} .pw-hero .pw-l1{animation-delay:.05s}.pw-${v} .pw-hero .pw-l2{animation-delay:.22s}.pw-${v} .pw-hero .pw-l3{animation-delay:.39s}`,
    `.pw-${v} .pw-hero h1 ~ *{animation:pw3-up .7s cubic-bezier(.16,1,.3,1) .45s backwards}`,
    `.pw-${v} .pw-hero::before{animation:pw3-slab .9s cubic-bezier(.16,1,.3,1) backwards}`,
    `.pw-${v} .pw-hero img[data-pimg]:not(.pw-mascot){animation:pw3-from-right 1s cubic-bezier(.16,1,.3,1) .2s backwards}`,
    `.pw-${v} .pw-m-hero{animation:pw3-slide-in .9s cubic-bezier(.16,1,.3,1) .6s backwards,pw3-hop 2.6s ease-in-out 1.6s infinite}`,
    `.pw-${v} .pw-band-a .pw-track{animation:pw3-marquee 26s linear infinite}`,
    `.pw-${v} .pw-band-b .pw-track{animation:pw3-marquee 30s linear infinite reverse}`,
    `.pw-${v} .pw-m-fly{animation:pw3-fly 9s linear infinite}`,
  ].join('');
  const scroll = [
    '@keyframes pw3-card-l{from{translate:-22vw 0;rotate:-9deg}to{translate:0 0;rotate:0deg}}',
    '@keyframes pw3-card-r{from{translate:22vw 0;rotate:9deg}to{translate:0 0;rotate:0deg}}',
    '@keyframes pw3-cta{from{translate:-30vw 0;rotate:-30deg}to{translate:0 0;rotate:-8deg}}',
    '@keyframes pw3-type{from{translate:-8vw 0}to{translate:0 0}}',
    `.pw-${v} main .grid > :nth-child(odd){animation:pw3-card-l linear both;animation-timeline:view();animation-range:entry 0% cover 35%}`,
    `.pw-${v} main .grid > :nth-child(even){animation:pw3-card-r linear both;animation-timeline:view();animation-range:entry 0% cover 35%}`,
    `.pw-${v} .pw-m-cta{animation:pw3-cta linear both;animation-timeline:view();animation-range:entry 0% cover 40%}`,
    `.pw-${v} .pw-h{animation:pw3-type linear both;animation-timeline:view();animation-range:entry 0% cover 30%}`,
  ].join('');
  return COMMON + stat + motion(anim) + scrollMotion(scroll);
}

/** 2 色を混ぜた不透明の #hex（t = b の割合） */
function mix(a, b, t) {
  const n = (hex) => {
    let h = hex.slice(1);
    if (h.length === 3) h = h.split('').map((x) => x + x).join('');
    const v = parseInt(h, 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  };
  const [x, y] = [n(a), n(b)];
  return '#' + x.map((ch, i) => Math.round(ch * (1 - t) + y[i] * t).toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------
// 案3 の性格: 絵本（あたたかい・手づくり・遊び心）
// ---------------------------------------------------------------------------
function packStorybook(c) {
  const v = 'v3';
  const S1 = mix(c['primary-container'], '#ffffff', 0.8);
  const S2 = mix(c['tertiary-container'], '#fffaf0', 0.86);
  const tape = c['tertiary-container'];
  const scallop = (col) => `radial-gradient(circle at 50% 100%,${col} 12px,transparent 12.5px) 0 0/34px 18px repeat-x`;
  const wobbly = '255px 18px 225px 18px / 18px 225px 18px 255px';
  const stat = [
    `body.pw-${v}{font-family:"Hiragino Maru Gothic ProN","BIZ UDPGothic","Yu Gothic UI","Meiryo",system-ui,sans-serif}`,
    `.pw-${v} .pw-hero h1{font-weight:800;letter-spacing:.03em;line-height:1.35}`,
    // section: 2 色の紙＋上の辺はスカラップ（波形）
    `.pw-${v} .pw-sec:nth-of-type(odd){background:${S1}}`,
    `.pw-${v} .pw-sec:nth-of-type(even){background:${S2}}`,
    `.pw-${v} .pw-sec::before{content:"";position:absolute;left:0;right:0;top:-17px;height:18px;pointer-events:none;z-index:1}`,
    `.pw-${v} .pw-sec:nth-of-type(odd)::before{background:${scallop(S1)}}`,
    `.pw-${v} .pw-sec:nth-of-type(even)::before{background:${scallop(S2)}}`,
    // 見出し: クレヨンの蛍光ペン
    `.pw-${v} .pw-h{display:inline-block;padding:0 .2em;rotate:-1deg;background:linear-gradient(transparent 56%,${rgba(tape, 0.55)} 56%,${rgba(tape, 0.55)} 88%,transparent 88%) no-repeat 0 0/100% 100%}`,
    // カード: 手描き風の点線と揺れた角、上にマスキングテープ
    `.pw-${v} main .pw-sec .grid > *{position:relative;overflow:visible;background:#fff;border:2.5px dashed ${rgba(c.primary, 0.5)};border-radius:${wobbly}}`,
    `.pw-${v} main .pw-sec .grid > *::before{content:"";position:absolute;top:-13px;left:50%;width:108px;height:26px;translate:-50% 0;rotate:-4deg;z-index:4;pointer-events:none;background:repeating-linear-gradient(45deg,${rgba(tape, 0.8)} 0 8px,${rgba('#ffffff', 0.6)} 8px 16px);box-shadow:0 1px 3px ${rgba(c['on-surface'], 0.18)}}`,
    `.pw-${v} main .pw-sec .grid > :nth-child(even)::before{left:32%;rotate:5deg;background:repeating-linear-gradient(-45deg,${rgba(c['primary-container'], 0.75)} 0 7px,${rgba('#ffffff', 0.6)} 7px 14px)}`,
    // 写真: 白い縁の写真を少し傾けて貼る
    `${GRID_FRAME(v)}{margin:18px 16px 6px;width:auto;border:7px solid #fff;border-radius:14px;box-shadow:0 8px 16px -8px ${rgba(c['on-surface'], 0.4)}}`,
    `.pw-${v} main .pw-sec .grid > :nth-child(odd) :has(> img[data-pimg]:not(.pw-mascot)){rotate:-1.6deg}`,
    `.pw-${v} main .pw-sec .grid > :nth-child(even) :has(> img[data-pimg]:not(.pw-mascot)){rotate:1.4deg}`,
    `.pw-${v} .pw-hero img[data-pimg]:not(.pw-mascot){border:10px solid #fff;border-radius:26px;rotate:2deg;box-shadow:0 22px 40px -18px ${rgba(c['on-surface'], 0.45)}}`,
    `.pw-${v} a[class*="bg-primary"],.pw-${v} button[class*="bg-primary"]{border-radius:999px;box-shadow:0 5px 0 ${rgba(c['on-surface'], 0.25)}}`,
    // 紙ふぶき（サイトの色の丸）
    `.pw-${v} .pw-hero::after{content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;opacity:.7;background:radial-gradient(circle,${c['primary-container']} 0 5px,transparent 6px) 0 0/150px 130px,radial-gradient(circle,${tape} 0 4px,transparent 5px) 60px 40px/170px 150px,radial-gradient(circle,${c['secondary-container']} 0 6px,transparent 7px) 30px 90px/120px 140px}`,
    `.pw-${v} .pw-m-hero{position:absolute;right:3%;top:70px;width:clamp(150px,19vw,260px);z-index:20;transform-origin:50% 100%;filter:drop-shadow(0 10px 12px ${rgba(c['on-surface'], 0.22)})}`,
    `.pw-${v} .pw-m-walk{position:absolute;bottom:-4px;left:0;width:clamp(90px,9vw,130px);z-index:2;transform-origin:50% 100%}`,
    `.pw-${v} .pw-m-fly{position:absolute;top:84px;left:0;width:clamp(90px,10vw,140px);z-index:-1}`,
    '@media (max-width:640px){.pw-v3 .pw-m-hero{width:110px;top:auto;bottom:12px}}',
  ].join('');
  const spring = 'cubic-bezier(.34,1.56,.64,1)';
  const anim = [
    `@keyframes sb-popup{from{opacity:0;transform:perspective(700px) rotateX(-80deg)}}`,
    '@keyframes sb-page{from{opacity:0;transform:perspective(1400px) rotateY(-70deg)}}',
    '@keyframes sb-in{from{opacity:0;transform:translateY(120px) scale(.6)}}',
    '@keyframes sb-wave{0%,100%{rotate:0deg}25%{rotate:-6deg}75%{rotate:6deg}}',
    '@keyframes sb-walk{from{translate:-12vw 0}to{translate:104vw 0}}',
    '@keyframes sb-waddle{from{rotate:-5deg}to{rotate:5deg}}',
    '@keyframes sb-fly{from{translate:-15vw 0;rotate:-4deg}50%{translate:45vw -30px;rotate:6deg}to{translate:110vw 10px;rotate:-4deg}}',
    '@keyframes sb-confetti{to{background-position:0 130px,60px 190px,30px 230px}}',
    '@keyframes sb-mark{from{background-size:0% 100%}}',
    '@keyframes sb-wiggle{0%,100%{rotate:0deg}30%{rotate:-1.5deg}70%{rotate:1.5deg}}',
    `.pw-${v} .pw-hero .pw-line{transform-origin:50% 100%;animation:sb-popup .8s ${spring} backwards}`,
    `.pw-${v} .pw-hero .pw-l1{animation-delay:.1s}.pw-${v} .pw-hero .pw-l2{animation-delay:.3s}.pw-${v} .pw-hero .pw-l3{animation-delay:.5s}`,
    `.pw-${v} .pw-hero h1 ~ *{transform-origin:50% 100%;animation:sb-popup .8s ${spring} .55s backwards}`,
    `.pw-${v} .pw-hero img[data-pimg]:not(.pw-mascot){transform-origin:0 50%;animation:sb-page 1.1s cubic-bezier(.2,.8,.2,1) .2s backwards}`,
    `.pw-${v} .pw-hero::after{animation:sb-confetti 14s linear infinite}`,
    `.pw-${v} .pw-m-hero{animation:sb-in .9s ${spring} .5s backwards,sb-wave 2.4s ease-in-out 1.4s infinite}`,
    `.pw-${v} .pw-m-walk{animation:sb-walk 20s linear infinite,sb-waddle .45s ease-in-out infinite alternate}`,
    `.pw-${v} .pw-m-fly{animation:sb-fly 15s linear infinite}`,
    `.pw-${v} .pw-h{animation:sb-mark .9s ease-out .3s backwards}`,
    `.pw-${v} main .pw-sec .grid > *{transform-origin:50% 100%;animation:sb-popup .8s ${spring} backwards}`,
    stagger(`.pw-${v} main .pw-sec .grid > *`, 6, 0.12, 0.4),
    `.pw-${v} main .pw-sec .grid > *:hover{animation:sb-wiggle .5s ease-in-out}`,
  ].join('');
  const scroll = [
    '@keyframes sb-settle{from{scale:1.2;rotate:-3deg}to{scale:1;rotate:0deg}}',
    `.pw-${v} main .grid img[data-pimg]:not(.pw-mascot){animation:sb-settle linear both;animation-timeline:view();animation-range:entry 0% cover 40%}`,
  ].join('');
  return COMMON + stat + motion(anim) + scrollMotion(scroll);
}

// ---------------------------------------------------------------------------
// 案3 の性格: ナチュラル（さわやか・余白・有機的）
// ---------------------------------------------------------------------------
function packNatural(c) {
  const v = 'v3';
  const N1 = mix(c['primary-container'], '#ffffff', 0.88);
  const leaf = '0 70% 0 70%';
  const stat = [
    `.pw-${v} .pw-hero h1{font-weight:500;letter-spacing:.08em;line-height:1.55}`,
    `.pw-${v} .pw-h{font-weight:500;letter-spacing:.12em}`,
    `.pw-${v} .pw-h::before{content:"";display:inline-block;width:.7em;height:.7em;margin-right:.5em;background:${c['primary-container']};border-radius:${leaf};vertical-align:.02em}`,
    // section: 白と淡い緑を交互に。淡い面は上が丸い丘
    `.pw-${v} .pw-sec:nth-of-type(odd){background:${N1};border-top-left-radius:50% 70px;border-top-right-radius:50% 70px}`,
    `.pw-${v} .pw-sec:nth-of-type(even){background:#fff}`,
    // 写真: 葉の形とカプセルを交互に、やわらかい影
    `${GRID_FRAME(v)}{margin:14px;width:auto;border-radius:${leaf};box-shadow:0 24px 40px -26px ${rgba(c['on-surface'], 0.55)}}`,
    `.pw-${v} main .pw-sec .grid > :nth-child(even) :has(> img[data-pimg]:not(.pw-mascot)){border-radius:999px}`,
    `.pw-${v} main .pw-sec .grid > *{border-radius:28px;box-shadow:none;background:${rgba('#ffffff', 0.7)}}`,
    `.pw-${v} .pw-hero img[data-pimg]:not(.pw-mascot){border-radius:240px 240px 32px 32px;box-shadow:0 40px 60px -30px ${rgba(c['on-surface'], 0.4)}}`,
    // ヒーローの背景: 大きな有機的な面と細い輪
    `.pw-${v} .pw-hero::before{content:"";position:absolute;width:640px;height:520px;right:-120px;top:-60px;z-index:-1;pointer-events:none;border-radius:58% 42% 63% 37% / 45% 55% 45% 55%;background:${rgba(c['primary-fixed'], 0.55)}}`,
    `.pw-${v} .pw-hero::after{content:"";position:absolute;width:420px;height:420px;left:-140px;bottom:-160px;z-index:-1;pointer-events:none;border-radius:50%;border:1.5px solid ${rgba(c['primary-container'], 0.6)}}`,
    // 葉（偶数の section を漂う）
    `.pw-${v} .pw-sec::after{content:"";position:absolute;top:40px;left:8%;width:22px;height:22px;z-index:-1;pointer-events:none;border-radius:${leaf};background:${rgba(c['primary-container'], 0.7)}}`,
    `.pw-${v} .pw-m-hero{position:absolute;right:4%;bottom:24px;width:clamp(140px,17vw,230px);z-index:20;transform-origin:50% 100%;filter:drop-shadow(0 10px 14px ${rgba(c['on-surface'], 0.18)})}`,
    `.pw-${v} .pw-m-cta{position:absolute;right:5%;top:-70px;width:clamp(100px,11vw,150px);z-index:3}`,
    `.pw-${v} .pw-m-fly{position:absolute;top:24px;right:6%;width:clamp(90px,9vw,130px);z-index:-1}`,
    '@media (max-width:640px){.pw-v3 .pw-m-hero{width:110px;bottom:10px}}',
  ].join('');
  const ease = 'cubic-bezier(.22,.8,.3,1)';
  const anim = [
    '@keyframes nt-rise{from{opacity:0;filter:blur(10px);translate:0 22px}}',
    '@keyframes nt-sway{0%,100%{rotate:-2.5deg}50%{rotate:2.5deg}}',
    '@keyframes nt-breathe{0%,100%{scale:1;rotate:0deg}50%{scale:1.06;rotate:6deg}}',
    '@keyframes nt-spin{to{rotate:360deg}}',
    '@keyframes nt-leaf{0%{translate:0 0;rotate:0deg}50%{translate:40vw 120px;rotate:200deg}100%{translate:80vw 0;rotate:400deg}}',
    '@keyframes nt-float{0%,100%{translate:0 0}50%{translate:-16px -12px}}',
    `.pw-${v} .pw-hero .pw-line{animation:nt-rise 1.2s ${ease} backwards}`,
    `.pw-${v} .pw-hero .pw-l1{animation-delay:.1s}.pw-${v} .pw-hero .pw-l2{animation-delay:.35s}.pw-${v} .pw-hero .pw-l3{animation-delay:.6s}`,
    `.pw-${v} .pw-hero h1 ~ *{animation:nt-rise 1.2s ${ease} .7s backwards}`,
    `.pw-${v} .pw-hero img[data-pimg]:not(.pw-mascot){animation:nt-rise 1.4s ${ease} .2s backwards}`,
    `.pw-${v} .pw-hero::before{animation:nt-breathe 12s ease-in-out infinite}`,
    `.pw-${v} .pw-hero::after{animation:nt-spin 60s linear infinite}`,
    `.pw-${v} .pw-sec::after{animation:nt-leaf 22s linear infinite}`,
    `.pw-${v} .pw-sec:nth-of-type(even)::after{animation-duration:28s;animation-delay:-9s}`,
    `.pw-${v} .pw-m-hero{animation:nt-rise 1.2s ${ease} .8s backwards,nt-sway 5s ease-in-out 2s infinite}`,
    `.pw-${v} .pw-m-fly{animation:nt-float 6s ease-in-out infinite}`,
    `.pw-${v} main section:not(.pw-hero){animation:nt-rise 1.1s ${ease} .3s backwards}`,
  ].join('');
  const scroll = [
    '@keyframes nt-zoom{from{scale:1.15}to{scale:1}}',
    '@keyframes nt-up{from{translate:0 60px}to{translate:0 0}}',
    `.pw-${v} main .grid img[data-pimg]:not(.pw-mascot){animation:nt-zoom linear both;animation-timeline:view();animation-range:entry 0% cover 50%}`,
    `.pw-${v} main .pw-sec .grid > *{animation:nt-up linear both;animation-timeline:view();animation-range:entry 0% cover 30%}`,
    `.pw-${v} .pw-m-cta{animation:nt-up linear both;animation-timeline:view();animation-range:entry 0% cover 40%}`,
  ].join('');
  return COMMON + stat + motion(anim) + scrollMotion(scroll);
}

const { PERSONAS } = require('./personality.cjs');
const PERSONA_PACKS = { dynamic: packDynamic, storybook: packStorybook, natural: packNatural };
const PACKS = { v1: packV1, v2: packV2, v3: (c, persona = 'dynamic') => (PERSONA_PACKS[persona] ?? PERSONA_PACKS.natural)(c) };
/** 案の番号（0,1,2）→ パック名 */
const packName = (index) => ['v1', 'v2', 'v3'][index];

/** 案3 は性格（personality.cjs の列挙）でパックを選ぶ。luxe は未作成（試作では natural を使う） */
function wowPackCss(index, config, persona = 'dynamic') {
  if (!PERSONAS.includes(persona)) persona = 'natural';
  return PACKS[packName(index)](siteColors(config), persona);
}

// ---------------------------------------------------------------------------
// HTML の飾り（コードが置く。Stitch の枠に頼らない）
// ---------------------------------------------------------------------------

const usableIds = (images) => new Set(images.filter((i) => i.role !== 'skip' && i.w > 0 && i.h > 0).map((i) => i.id));
/**
 * マスコット = 使えるイラストのうち面積がいちばん大きいもの。2 番目のイラストは飾り（飛ぶ）。
 * [INFERENCE] 本番では imageInventory が alt（マスコット・キャラクター）も見て印を付ける方が確実（beforeImages は alt を持たない）
 */
function pickIllustrations(images) {
  const u = usableIds(images);
  const ill = images.filter((i) => u.has(i.id) && i.role === 'illustration').sort((a, b) => b.w * b.h - a.w * a.h || a.id - b.id);
  return { mascot: ill[0] ?? null, deco: ill[1] ?? null };
}

const addClass = (tag, cls) => (/\bclass\s*=\s*"/i.test(tag) ? tag.replace(/\bclass\s*=\s*"/i, (m) => `${m}${cls} `) : tag.replace(/^<([a-z0-9]+)/i, `<$1 class="${cls}"`));
const slot = (id, cls) => `<img data-pimg="${id}" src="data:," alt="" aria-hidden="true" class="pw-mascot ${cls}" />`;
const escText = (s) => s.replace(/&(?![a-z0-9#]+;)/gi, '&amp;').replace(/[<>"]/g, '');

/** <section の開始と対応する </section> の終わりの位置（入れ子を数える） */
function sections(h) {
  const out = [];
  const re = /<(\/?)section\b[^>]*>/gi;
  const stack = [];
  let m;
  while ((m = re.exec(h))) {
    if (m[1] !== '/') stack.push({ start: m.index, openEnd: m.index + m[0].length, depth: stack.length });
    else {
      const s = stack.pop();
      if (s) out.push({ ...s, end: m.index + m[0].length, closeStart: m.index });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** 本文の語（nav のリンク・見出し）。帯に流す */
function keywords(h) {
  const words = [];
  const add = (raw) => {
    const t = escText(raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
    if (t.length >= 2 && t.length <= 22 && !words.includes(t)) words.push(t);
  };
  const nav = /<nav\b[\s\S]*?<\/nav>/i.exec(h);
  if (nav) for (const m of nav[0].matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) add(m[1]);
  for (const m of h.matchAll(/<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>/gi)) add(m[1]);
  return words.slice(0, 8);
}

/**
 * buildAfterHtml の出力に飾りを足す。
 * - body に pw-root pw-vN、最初の section に pw-hero、各 section に pw-sec、section ごとの最初の h2 に pw-h
 * - ヒーローの h1 を <br> で行に分け <span class="pw-line pw-lN">（行ごとの出現）
 * - Stitch の写真枠に入ったイラスト（マスコット・飾り）は写真に付け替える（イラストを cover で切らない）
 * - マスコットの枠 <img data-pimg="マスコットID"> を案ごとの位置に置く（1 枚あたり photoUses=2 回まで）
 */
function decorateAfterHtml(html, images, index, opts = {}) {
  const photoUses = opts.photoUses ?? 2;
  const persona = index === 2 ? (PERSONA_PACKS[opts.persona] ? opts.persona : 'natural') : null;
  const v = packName(index);
  const { mascot, deco } = pickIllustrations(images);
  let h = html;
  const stats = { remapped: 0, mascotSlots: 0, decoSlots: 0, lines: 0, band: 0 };

  // 1. イラストを写真枠から外す（使用回数の少ない写真へ）
  const u = usableIds(images);
  const photos = images.filter((i) => u.has(i.id) && i.role === 'photo').sort((a, b) => b.w * b.h - a.w * a.h || a.id - b.id);
  const uses = new Map();
  for (const m of h.matchAll(/data-pimg="(\d+)"/g)) uses.set(Number(m[1]), (uses.get(Number(m[1])) ?? 0) + 1);
  const illusIds = new Set([mascot?.id, deco?.id].filter((x) => x !== undefined && x !== null));
  h = h.replace(/<img\b[^>]*data-pimg="(\d+)"[^>]*>/gi, (tag, id) => {
    if (!illusIds.has(Number(id))) return tag;
    const p = photos.slice().sort((a, b) => (uses.get(a.id) ?? 0) - (uses.get(b.id) ?? 0))[0];
    uses.set(Number(id), uses.get(Number(id)) - 1);
    stats.remapped++;
    if (!p || (uses.get(p.id) ?? 0) >= photoUses) return tag.replace(/data-pimg="\d+"/, 'data-pimg=""');
    uses.set(p.id, (uses.get(p.id) ?? 0) + 1);
    return tag.replace(/data-pimg="\d+"/, `data-pimg="${p.id}"`).replace(/object-fit:contain/, 'object-fit:cover');
  });
  // data-pbg のイラストも同じ（背景の cover で切らない）
  h = h.replace(/data-pbg="(\d+)"/g, (m, id) => {
    if (!illusIds.has(Number(id))) return m;
    const p = photos.slice().sort((a, b) => (uses.get(a.id) ?? 0) - (uses.get(b.id) ?? 0))[0];
    stats.remapped++;
    if (!p) return m;
    uses.set(p.id, (uses.get(p.id) ?? 0) + 1);
    return `data-pbg="${p.id}"`;
  });

  // 2. body・section・h2 の印
  h = h.replace(/<body\b[^>]*>/i, (t) => addClass(t, `pw-root pw-${v}${persona ? ` pw-p-${persona}` : ''}`));
  const mainAt = h.search(/<main\b/i);
  let secs = sections(h).filter((s) => s.start > mainAt && s.depth === Math.min(...sections(h).filter((x) => x.start > mainAt).map((x) => x.depth)));
  // 後ろから書き換える（位置がずれないように）。各 section の最初の h2 に pw-h、開始タグに pw-sec（最初は pw-hero）
  for (let i = secs.length - 1; i >= 0; i--) {
    const s = secs[i];
    let body = h.slice(s.openEnd, s.closeStart);
    if (i > 0) body = body.replace(/<h2\b[^>]*>/i, (t) => addClass(t, 'pw-h'));
    const open = addClass(h.slice(s.start, s.openEnd), i === 0 ? 'pw-hero' : 'pw-sec');
    h = h.slice(0, s.start) + open + body + h.slice(s.closeStart);
  }
  secs = sections(h).filter((s) => s.start > mainAt && s.depth === Math.min(...sections(h).filter((x) => x.start > mainAt).map((x) => x.depth)));
  if (secs.length === 0) return { html: h, stats };

  // 3. ヒーローの h1 を行に分ける（中に br 以外のタグがあれば 1 行として包む）
  const hero = secs[0];
  let heroHtml = h.slice(hero.start, hero.end);
  heroHtml = heroHtml.replace(/(<h1\b[^>]*>)([\s\S]*?)(<\/h1>)/i, (_m, a, inner, z) => {
    const parts = /<(?!br\b)[a-z]/i.test(inner) ? [inner] : inner.split(/<br\b[^>]*>/i);
    stats.lines = parts.length;
    return a + parts.map((p, i) => `<span class="pw-line pw-l${Math.min(i + 1, 4)}">${p.trim()}</span>`).join('<br />') + z;
  });

  // 4. マスコットの枠（案ごと）
  const mid = mascot?.id;
  const did = deco?.id;
  const put = (htmlPart, at, el) => htmlPart.slice(0, at) + el + htmlPart.slice(at);
  const heroClose = heroHtml.lastIndexOf('</section');
  if (mid !== undefined) {
    heroHtml = put(heroHtml, heroClose, slot(mid, 'pw-m-hero'));
    stats.mascotSlots++;
  }
  // 絵本: 2 枚目のイラストはヒーローの空を飛ぶ
  if (persona === 'storybook' && deco) {
    heroHtml = put(heroHtml, heroHtml.lastIndexOf('</section'), slot(deco.id, 'pw-m-fly'));
    stats.decoSlots++;
  }
  h = h.slice(0, hero.start) + heroHtml + h.slice(hero.end);
  secs = sections(h).filter((s) => s.start > mainAt && s.depth === Math.min(...sections(h).filter((x) => x.start > mainAt).map((x) => x.depth)));

  const insertInSection = (idx, el) => {
    const s = secs[Math.min(idx, secs.length - 1)];
    if (!s || s === secs[0]) return false;
    h = put(h, s.openEnd, el);
    secs = sections(h).filter((x) => x.start > mainAt && x.depth === Math.min(...sections(h).filter((y) => y.start > mainAt).map((y) => y.depth)));
    return true;
  };
  if (v === 'v2') {
    if (mid !== undefined && insertInSection(2, slot(mid, 'pw-m-peek'))) stats.mascotSlots++;
    if (did !== undefined && insertInSection(3, slot(did, 'pw-m-fly'))) stats.decoSlots++;
  }
  if (persona === 'storybook') {
    if (mid !== undefined && insertInSection(2, slot(mid, 'pw-m-walk'))) stats.mascotSlots++;
  }
  if (persona === 'natural') {
    if (mid !== undefined && insertInSection(secs.length - 1, slot(mid, 'pw-m-cta'))) stats.mascotSlots++;
    if (did !== undefined && insertInSection(3, slot(did, 'pw-m-fly'))) stats.decoSlots++;
  }
  if (persona === 'dynamic') {
    if (mid !== undefined && insertInSection(secs.length - 1, slot(mid, 'pw-m-cta'))) stats.mascotSlots++;
    // キーワード帯（ヒーローの直後）
    const words = keywords(h);
    if (words.length > 0) {
      const run = words.map((w) => `<span>${w}</span>`).join('');
      const track = `<div class="pw-track">${run}${run}${run}${run}</div>`;
      const fly = did !== undefined ? slot(did, 'pw-m-fly') : '';
      const bands = `<div class="pw-bands" aria-hidden="true">${fly}<div class="pw-band pw-band-a">${track}</div><div class="pw-band pw-band-b">${track}</div></div>`;
      h = put(h, secs[0].end, bands);
      stats.band = words.length;
      if (fly) stats.decoSlots++;
    }
  }
  return { html: h, stats };
}

module.exports = { PERSONA_PACKS, wowPackCss, decorateAfterHtml, siteColors, pickIllustrations, packName, PACKS };
