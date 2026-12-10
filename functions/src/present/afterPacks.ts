/**
 * 0.60.0 After の演出パック（CSS だけ）とマスコットの枠（docs/design/PLAN_0.60.0_WOW.md §5.2・§16）。
 * 試作 prototypes/present-wow/packs.cjs（proto/present-wow 41d5ec9）を移し、review r1（lead F2・UI M5〜M9・B1）を反映した。
 *
 * 安全の規則（tests/functions/present-after-wow.test.mjs で固定）:
 * - CSS だけ。HTML に足すのは <div class="pw-…"> と <img data-pimg="ID" src="data:," alt=""> と class だけ（script・イベント属性なし）
 * - 透明（opacity・clip-path）は @keyframes の from だけ。fill は backwards / both。遅れは開始の遅れ込みで 1.6 s 以内・2.0 s までに終わる
 * - 動き（animation・transition）はすべて @media (prefers-reduced-motion: no-preference) の中。形・枠・色は動きを止めても残る
 * - afterCss(pack) === pack（url(・@import・バックスラッシュを含まない）
 * - animation-timeline: view() の keyframes は translate / scale だけ・@supports の中
 * - パックごとの目印の動きは 1 つ。繰り返しは 2 回まで（infinite なし。UI M9）
 * - マスコット: 写真の上に置かない。白いステッカーの台ごと、hero は文字の列の末尾（1 画面目。A3。1210: 文字の列が写真・背景画像の上に重なる hero は hero の直後の行。DEC 12-10 lead: 「写真の上に置かない」（UI B1）を A3 より優先・左右に分けた hero は A3 のまま）、2 体目は section の間に置く（1280 で幅 220px 以上・767px 以下は非表示。UI B1・M6）
 *
 * このファイルは AFTER_WOW_PACKS を見ない（切り替えは task.ts の 1 か所。lead F2）。buildAfterHtml は opts.pack の有無だけで決める。
 */
import {
  PRESENT_AFTER_ATTRS,
  PRESENT_AFTER_PLACEHOLDER_SRC,
  presentAfterPackKey,
  presentMascotPick,
  type PresentAfterPackKey,
  type PresentBeforeImage,
  type PresentPersona,
  type PresentVariantIndex,
} from '../ai/shared/presentContract';
import { parseAttrsKeep, rebuildTag } from './imageInventory';
import { TAG_RE, parseAttrs } from './sanitize';

/** buildAfterHtml の opts.pack（task.ts が AFTER_WOW_PACKS のときだけ渡す） */
export interface AfterPackOption {
  index: PresentVariantIndex;
  persona: PresentPersona;
  /** 1209 U7: 案1・案2 の飾りを回答で選んだときだけ（presentAnswerAfterPackKeys。無ければ presentAfterPackKey＝従来どおり） */
  key?: PresentAfterPackKey;
}

/** パックの鍵（opts.pack.key があればそれ・無ければ案の番号と性格から） */
export function afterPackKeyOf(pack: AfterPackOption): PresentAfterPackKey {
  return pack.key ?? presentAfterPackKey(pack.index, pack.persona);
}

/**
 * srcdoc の解析（約 1 s）の間に最初の動きが進まないように、読み込み時の動きに足す開始の遅れ（秒）。
 * [TARGET] 0.6 s（§11.3 の計測で見直す）。スクロール連動（view()）には足さない
 */
export const AFTER_PACK_START_DELAY_S = 0.6;

/** 色の入力（parseTailwindConfig 済みの config.extend.colors）。#rgb / #rrggbb だけ使う */
interface ColorSource {
  extend?: Record<string, unknown>;
}

const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const FALLBACK = {
  primary: '#3b6fd8',
  'primary-container': '#9cc0ff',
  secondary: '#c2185b',
  'secondary-container': '#ffd1e0',
  tertiary: '#8a5a00',
  'tertiary-container': '#ffe08a',
  'primary-fixed': '#dce8ff',
  surface: '#ffffff',
  'on-surface': '#1b1b1f',
} as const;
type ColorKey = keyof typeof FALLBACK;
export type PackColors = Record<ColorKey, string>;

/** 検査済みの tailwind.config の色。#hex 以外（var()・関数・入れ子）は既定の色 */
export function siteColors(config: ColorSource | null | undefined): PackColors {
  const ext = config?.extend;
  const colors = ext && typeof ext === 'object' ? (ext as Record<string, unknown>).colors : undefined;
  const src = colors && typeof colors === 'object' ? (colors as Record<string, unknown>) : {};
  const out = {} as PackColors;
  for (const k of Object.keys(FALLBACK) as ColorKey[]) {
    const raw = Object.prototype.hasOwnProperty.call(src, k) ? src[k] : undefined;
    const v = typeof raw === 'string' ? raw.trim() : '';
    out[k] = HEX_RE.test(v) ? v.toLowerCase() : FALLBACK[k];
  }
  return out;
}

const rgb = (hex: string): [number, number, number] => {
  let h = hex.slice(1);
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const rgba = (hex: string, a: number): string => `rgba(${rgb(hex).join(',')},${a})`;
/** 2 色を混ぜた不透明の #hex（t = b の割合） */
const mix = (a: string, b: string, t: number): string => {
  const [x, y] = [rgb(a), rgb(b)];
  return '#' + x.map((ch, i) => Math.round(ch * (1 - t) + y[i] * t).toString(16).padStart(2, '0')).join('');
};

const motion = (css: string) => `@media (prefers-reduced-motion: no-preference){${css}}`;
const scrollMotion = (css: string) => motion(`@supports (animation-timeline: view()){${css}}`);
/** 読み込み時の遅れ（開始の遅れ込み） */
const at = (s: number): string => `${Number((AFTER_PACK_START_DELAY_S + s).toFixed(2))}s`;
/** 遅れの段（最大 n 段） */
const stagger = (sel: string, n: number, step: number, base: number): string =>
  Array.from({ length: n }, (_, i) => `${sel}:nth-child(${i + 1}){animation-delay:${at(base + i * step)}}`).join('');

const NOT_M = ':not(.pw-mascot)';
/**
 * 12-08 本番（aigran 案2）: 写真と文字（見出し・本文・ボタン）が同じ箱の直下にある HTML では、その箱が「画像の枠」に当たり、
 * blob の角丸＋overflow:hidden で h1 の角が切れていた。枠の形（角丸・回転・余白・縁）は文字を含まない箱だけに付ける。
 * 札（span / div の短い語）は文字の要素に数えない（LABELED_FRAME はそのまま当たる）。div だけで書かれた本文は検出できない
 */
const NO_TEXT = ':not(:has(:is(h1,h2,h3,h4,h5,h6,p,ul,ol,dl,table,form,button,input,select,textarea)))';
/** 画像の枠（img の親で、文字の要素を含まない箱） */
const IMG_HOLDER = `:has(> img[data-pimg]${NOT_M})${NO_TEXT}`;
/** グリッドの中の画像の枠（img の親） */
const GRID_FRAME = `.pw-root main .grid ${IMG_HOLDER}`;
const FRAME = `.pw-root main :not(.pw-hero)${IMG_HOLDER}`;
/** 写真の上に札（雇用形態など）が載っている枠。0.60.0 受入 G3: 札が切れないよう上の角は小さい丸にとどめる。
 *  前提: 札は枠の直下の子（img 以外の子が 1 つでもあれば当たる。重ねの div 等でも角が少し丸くなるだけで害はない）。札が枠の兄弟に置かれる HTML は検出できない */
const LABELED_FRAME = `${GRID_FRAME}:has(> :not(img))`;

/** 全案に共通（形だけ。動きは無し）＋マスコットの台 */
function common(c: PackColors): string {
  return [
    // 横のはみ出し（飾りの円・blob の right/left 負値）を切る。body だけだと html が visible のとき body の overflow は viewport へ移り（clip→hidden 扱い）
    // body 自身は切らない → ページ幅が 1280+90 / 375+90 等に広がっていた（12-07 目視）。html にも置くと body の clip が body に効く。
    // hidden ではなく clip（スクロールの箱を作らない＝position:sticky を壊さない）。html の clip は viewport へ移るだけ（sticky の基準は viewport のまま）
    // さらに main（飾りの hero / sec はすべて main の中）でも切る: body.scrollWidth にはみ出しが残らない（Playwright の fullPage 幅もこれで決まる）。
    // max-w の付いた main は端で切ると広い画面で円が途中で欠けるので除く（その場合も html/body の clip で横スクロールは出ない）
    'html{overflow-x:clip}',
    'body.pw-root{overflow-x:clip}',
    '.pw-root main:not([class*="max-w"]):not(.container):not([class*="overflow-x-"]){overflow-x:clip}',
    '.pw-hero{position:relative;isolation:isolate}',
    '.pw-sec{position:relative;isolation:isolate}',
    '.pw-line{display:inline-block}',
    `.pw-root main :has(> img[data-pimg]${NOT_M}){overflow:hidden}`,
    // マスコット: section の間の流れの中・白いステッカーの台（写真の上に置かない。UI B1）
    '.pw-mrow{display:flex;justify-content:flex-end;padding:28px 6%;position:relative;z-index:1}',
    '.pw-mrow-l{justify-content:flex-start}',
    '.pw-mrow-c{justify-content:center}',
    `.pw-plate{background:#fff;border-radius:28px;padding:12px 16px;line-height:0;rotate:-2deg;border:1px solid ${rgba(c['on-surface'], 0.08)};box-shadow:0 14px 30px -18px ${rgba(c['on-surface'], 0.45)}}`,
    '.pw-mrow-l .pw-plate{rotate:2deg}',
    '.pw-mrow-c .pw-plate{rotate:0deg}',
    '.pw-plate .pw-mascot{display:block;width:clamp(220px,19vw,260px);max-width:none;height:auto;max-height:260px;object-fit:contain;background:none;pointer-events:none;user-select:none}',
    // A3: hero のマスコットは文字の列の中（CTA の下）。1 画面目に見える・写真の顔の上に置かない
    '.pw-hplate{display:block;width:fit-content;margin-top:28px;position:relative;z-index:2}',
    '.text-center > .pw-hplate,.text-center .pw-hplate,.items-center > .pw-hplate{margin-inline:auto}',
    '.pw-hplate .pw-mascot{width:clamp(220px,17vw,240px);max-height:220px}',
    '.pw-m-fly{position:absolute;top:72px;left:0;width:clamp(90px,9vw,130px);height:auto;object-fit:contain;background:none;z-index:1;pointer-events:none;translate:115vw 0}',
    '@media (max-width:767px){.pw-mrow,.pw-hplate,.pw-m-fly{display:none}}',
  ].join('');
}

/** hover の動き（transition も動きなので reduced-motion の中） */
const hoverLift = (c: PackColors): string =>
  `.pw-root main .grid > *{transition:transform .5s cubic-bezier(.2,.7,.2,1),box-shadow .5s ease}` +
  `.pw-root main .grid > *:hover{transform:translateY(-6px);box-shadow:0 22px 40px -18px ${rgba(c['on-surface'], 0.35)}}`;

/**
 * UI M5（A3 で案2 にも）: hero の重ね（写真の上の空の面）は文字の列の後ろだけのグラデーション・不透明度 45% 以下。
 * 写真そのもの（data-pbg）と白い文字の hero は触らない
 */
const heroScrim = (v: string, c: PackColors): string => {
  const sel = '.absolute.inset-0:empty:not([data-pbg])';
  const notWhite = ':not(:has(h1[class*="text-white"],h1[class*="text-on-primary"]))';
  return `.pw-${v} .pw-hero${notWhite} ${sel}{background:linear-gradient(90deg,${rgba(c.surface, 0.45)} 0%,${rgba(c.surface, 0.4)} 38%,${rgba(c.surface, 0)} 62%)}` +
    `.pw-${v} .pw-hero:has(h1.text-center,.text-center > h1)${notWhite} ${sel}{background:radial-gradient(ellipse 48% 55% at 50% 50%,${rgba(c.surface, 0.45)},${rgba(c.surface, 0)})}`;
};

// ---------------------------------------------------------------------------
// 案1 上品・面影（目印: hero の写真のゆっくりしたズーム＝Ken Burns 1 回）
// ---------------------------------------------------------------------------
function packV1(c: PackColors): string {
  const stat = [
    '.pw-v1 .pw-hero h1{letter-spacing:.04em;line-height:1.35}',
    '.pw-v1 .pw-h{letter-spacing:.06em}',
    `.pw-v1 .pw-h::after{content:"";display:block;width:56px;height:2px;margin-top:18px;background:${c.primary};border-radius:2px}`,
    '.pw-v1 .text-center .pw-h::after,.pw-v1 .pw-h.text-center::after{margin-left:auto;margin-right:auto}',
    heroScrim('v1', c),
    // 0.60.0 受入 G1: 案1 も 1280 で描画幅 220px 以上（§11.3。控えめにするのは台の余白だけ）
    '.pw-v1 .pw-hplate{padding:8px 10px;margin-top:20px}',
    '.pw-v1 .pw-hplate .pw-mascot{width:220px;max-height:220px}',
    // アーチと角丸の額縁＋細い線
    `${GRID_FRAME}{margin:14px 14px 4px;width:auto;border-radius:28px;outline:1px solid ${rgba(c.primary, 0.35)};outline-offset:5px}`,
    `.pw-v1 main .grid > :nth-child(odd) ${IMG_HOLDER}:not(:has(> :not(img))){border-radius:999px 999px 24px 24px}`,
    `${FRAME}{border-radius:28px}`,
    '@media (min-width:768px){.pw-v1 main .grid > :nth-child(even){translate:0 26px}}',
  ].join('');
  const anim = [
    '@keyframes pw1-line{from{opacity:0;translate:0 .5em;clip-path:inset(0 0 100% 0)}}',
    '@keyframes pw1-up{from{opacity:0;translate:0 18px}}',
    '@keyframes pw1-kb{from{scale:1.02;translate:0 0}to{scale:1.12;translate:-2% -1.5%}}',
    '@keyframes pw1-breathe{0%,100%{translate:0 0}50%{translate:0 -6px}}',
    `.pw-v1 .pw-hero .pw-line{animation:pw1-line .75s cubic-bezier(.2,.7,.2,1) ${at(0)} backwards}`,
    `.pw-v1 .pw-hero .pw-l2{animation-delay:${at(0.15)}}.pw-v1 .pw-hero .pw-l3{animation-delay:${at(0.3)}}.pw-v1 .pw-hero .pw-l4{animation-delay:${at(0.4)}}`,
    `.pw-v1 .pw-hero h1 ~ :not(.pw-hplate){animation:pw1-up .7s ease-out ${at(0.45)} backwards}`,
    `.pw-v1 .pw-hero img[data-pimg]${NOT_M},.pw-v1 .pw-hero [data-pbg]{animation:pw1-kb 14s ease-out ${at(0)} 1 both}`,
    `.pw-v1 .pw-m-hero{animation:pw1-up .8s ease-out ${at(0.5)} backwards,pw1-breathe 4s ease-in-out ${at(1.4)} 2}`,
    `.pw-v1 main section:not(.pw-hero){animation:pw1-up .7s ease-out ${at(0.2)} backwards}`,
    hoverLift(c),
  ].join('');
  const scroll = [
    '@keyframes pw1-settle{from{scale:1.18}to{scale:1}}',
    `.pw-v1 main .grid img[data-pimg]${NOT_M}{animation:pw1-settle linear both;animation-timeline:view();animation-range:entry 0% cover 45%}`,
  ].join('');
  return common(c) + stat + motion(anim) + scrollMotion(scroll);
}

// ---------------------------------------------------------------------------
// 案2 ポップ・親しみ（目印: マスコットが跳ねて登場）
// ---------------------------------------------------------------------------
function packV2(c: PackColors): string {
  const blobA = '42% 58% 63% 37% / 41% 44% 56% 59%';
  const blobB = '58% 42% 38% 62% / 55% 61% 39% 45%';
  const stat = [
    '.pw-v2 .pw-hero h1{font-weight:800}',
    heroScrim('v2', c),
    `.pw-v2 .pw-h{text-decoration:underline wavy ${c['primary-container']};text-decoration-thickness:3px;text-underline-offset:6px;text-decoration-skip-ink:none;line-height:1.75}`,
    `${GRID_FRAME}{margin:14px 24px 26px 14px;width:auto;border-radius:${blobA};box-shadow:12px 12px 0 ${c['secondary-container']}}`,
    `.pw-v2 main .grid > :nth-child(3n+2) ${IMG_HOLDER}{box-shadow:12px 12px 0 ${c['tertiary-container']}}`,
    `.pw-v2 main .grid > :nth-child(3n) ${IMG_HOLDER}{box-shadow:12px 12px 0 ${c['primary-container']}}`,
    `${FRAME}{border-radius:${blobB}}`,
    `${LABELED_FRAME}{border-radius:28px 28px 63% 37% / 28px 28px 56% 59%}`,
    '.pw-v2 main .grid > *{border-radius:28px}',
    `.pw-v2 a[class*="bg-primary"],.pw-v2 button[class*="bg-primary"]{border-radius:999px;box-shadow:0 6px 0 ${rgba(c['on-surface'], 0.18)}}`,
    // 背景のやわらかい丸（動かない）。0.60.0 受入 G2: hero の丸は写真の後ろ（z-index:-1）。全面写真の hero では写真に隠れ、人物の顔に重ならない
    '.pw-v2 .pw-hero::before,.pw-v2 .pw-hero::after,.pw-v2 .pw-sec:nth-of-type(even)::before{content:"";position:absolute;border-radius:50%;pointer-events:none}',
    `.pw-v2 .pw-hero::before{width:280px;height:280px;left:-60px;top:18%;background:${rgba(c['primary-container'], 0.45)};z-index:-1}`,
    `.pw-v2 .pw-hero::after{width:180px;height:180px;right:24%;top:10%;background:${rgba(c['tertiary-container'], 0.45)};z-index:-1}`,
    // 12-08: 上へはみ出す丸（top 負値）は、後に描かれる section の層ごと前の section（hero の見出し・検索の箱）の上に乗る（isolation:isolate の z-index:-1 は自分の section の中でしか効かない）。
    // 上端は section の中に収める（下へのはみ出しは次の section が上に描かれるので文字に乗らない）
    `.pw-v2 .pw-sec:nth-of-type(even)::before{width:340px;height:340px;right:-90px;top:0;background:${rgba(c['secondary-container'], 0.55)};z-index:-1}`,
  ].join('');
  const spring = 'cubic-bezier(.34,1.56,.64,1)';
  const anim = [
    '@keyframes pw2-pop{from{opacity:0;transform:translateY(40px) scale(.7)}}',
    '@keyframes pw2-bounce{from{opacity:0;transform:translateY(120px) scale(.5) rotate(-12deg)}55%{transform:translateY(-22px) scale(1.06) rotate(4deg)}75%{transform:translateY(8px) scale(.97) rotate(-2deg)}to{transform:none}}',
    '@keyframes pw2-float{0%,100%{translate:0 0}50%{translate:0 -12px}}',
    '@keyframes pw2-word{from{opacity:0;transform:translateY(.6em) scale(.8)}}',
    '@keyframes pw2-drift-in{from{translate:-80px 60px;scale:.4}}',
    `.pw-v2 .pw-hero::before,.pw-v2 .pw-hero::after,.pw-v2 .pw-sec:nth-of-type(even)::before{animation:pw2-drift-in 1.8s cubic-bezier(.2,.8,.2,1) ${at(0)} 1 backwards}`,
    '@keyframes pw2-jelly{30%{transform:scale(1.12,.88)}50%{transform:scale(.92,1.08)}70%{transform:scale(1.04,.96)}}',
    `.pw-v2 .pw-hero .pw-line{animation:pw2-word .7s ${spring} ${at(0.1)} backwards}`,
    `.pw-v2 .pw-hero .pw-l2{animation-delay:${at(0.25)}}.pw-v2 .pw-hero .pw-l3,.pw-v2 .pw-hero .pw-l4{animation-delay:${at(0.4)}}`,
    `.pw-v2 .pw-hero h1 ~ :not(.pw-hplate){animation:pw2-pop .6s ${spring} ${at(0.5)} backwards}`,
    `.pw-v2 .pw-m-hero{animation:pw2-bounce 1s ${spring} ${at(0.3)} backwards,pw2-float 3s ease-in-out ${at(1.4)} 2}`,
    `.pw-v2 main .grid > *{animation:pw2-pop .6s ${spring} ${at(0.3)} backwards}`,
    stagger('.pw-v2 main .grid > *', 6, 0.08, 0.3),
    '.pw-v2 a[class*="bg-primary"]:hover,.pw-v2 button[class*="bg-primary"]:hover{animation:pw2-jelly .55s ease 1}',
  ].join('');
  const scroll = [
    '@keyframes pw2-zoom{from{scale:1.25}to{scale:1}}',
    `.pw-v2 main .grid img[data-pimg]${NOT_M}{animation:pw2-zoom linear both;animation-timeline:view();animation-range:entry 0% cover 40%}`,
  ].join('');
  return common(c) + stat + motion(anim) + scrollMotion(scroll);
}

// ---------------------------------------------------------------------------
// 案3 dynamic（目印: キーワードの帯が 1 回だけ流れて止まる。UI M9）
// ---------------------------------------------------------------------------
function packDynamic(c: PackColors): string {
  const stat = [
    '.pw-v3 .pw-hero h1{font-size:clamp(2.4rem,4.6vw,4.4rem);line-height:1.12;font-weight:900;letter-spacing:-.03em;word-break:auto-phrase;text-wrap:balance}',
    '.pw-v3 .pw-h{font-size:clamp(1.9rem,4vw,3.4rem);line-height:1.15;font-weight:900;letter-spacing:-.02em}',
    '.pw-v3 main{counter-reset:pwsec}',
    `.pw-v3 .pw-h::before{counter-increment:pwsec;content:counter(pwsec,decimal-leading-zero);display:block;font-size:clamp(2.6rem,6vw,5rem);line-height:1;font-weight:900;color:${c['primary-container']};margin-bottom:6px;letter-spacing:-.04em}`,
    `.pw-v3 .pw-hero::before{content:"";position:absolute;top:0;bottom:0;right:0;width:48%;background:${c['primary-container']};clip-path:polygon(24% 0,100% 0,100% 100%,0 100%);z-index:-1;pointer-events:none}`,
    `.pw-v3 .pw-hero img[data-pimg]${NOT_M}{box-shadow:0 30px 60px -20px ${rgba(c['on-surface'], 0.45)}}`,
    // ポラロイド（白い余白・下が広い・交互に傾く）
    `${GRID_FRAME}{margin:16px;width:auto;background:#fff;padding:10px 10px 34px;box-shadow:0 18px 30px -14px ${rgba(c['on-surface'], 0.5)};border-radius:4px}`,
    `.pw-v3 main .grid > :nth-child(odd) ${IMG_HOLDER}{rotate:-3deg}`,
    `.pw-v3 main .grid > :nth-child(even) ${IMG_HOLDER}{rotate:2.5deg}`,
    '.pw-v3 main .grid > *{overflow:visible}',
    `.pw-v3 .pw-sec:not(.pw-keep):nth-of-type(even){background:${c['primary-fixed']}}`,
    // キーワードの帯（1 本）
    '.pw-v3 .pw-bands{position:relative;overflow-x:clip;padding:8px 0 20px}',
    `.pw-v3 .pw-band{position:relative;z-index:30;overflow:hidden;white-space:nowrap;padding:16px 0;font-weight:900;font-size:clamp(1.4rem,3vw,2.4rem);line-height:1.2;letter-spacing:.02em;background:${c['on-surface']};color:#fff;rotate:-2deg;margin:-14px -3% 0;box-shadow:0 12px 26px -10px ${rgba(c['on-surface'], 0.5)}}`,
    '.pw-v3 .pw-track{display:inline-flex;gap:0}',
    '.pw-v3 .pw-track span{display:inline-block;padding:0 28px}',
    '.pw-v3 .pw-track span::after{content:"";display:inline-block;width:.42em;height:.42em;margin-left:56px;border-radius:50%;background:currentColor;vertical-align:middle;opacity:.6}',
  ].join('');
  const anim = [
    '@keyframes pw3-line{from{opacity:0;translate:0 .9em;clip-path:inset(0 0 100% 0)}}',
    '@keyframes pw3-slab{from{translate:100% 0}}',
    '@keyframes pw3-from-right{from{opacity:0;translate:60% 0;rotate:10deg}}',
    '@keyframes pw3-slide-in{from{opacity:0;translate:30vw 0}}',
    '@keyframes pw3-hop{0%,40%,100%{translate:0 0;scale:1 1}48%{scale:1.08 .9}58%{translate:0 -30px;scale:.95 1.06}70%{translate:0 0;scale:1.05 .94}78%{scale:1 1}}',
    '@keyframes pw3-marquee{from{translate:45% 0}}',
    '@keyframes pw3-up{from{opacity:0;translate:0 40px}}',
    `.pw-v3 .pw-hero .pw-line{animation:pw3-line .8s cubic-bezier(.16,1,.3,1) ${at(0.05)} backwards}`,
    `.pw-v3 .pw-hero .pw-l2{animation-delay:${at(0.2)}}.pw-v3 .pw-hero .pw-l3,.pw-v3 .pw-hero .pw-l4{animation-delay:${at(0.35)}}`,
    `.pw-v3 .pw-hero h1 ~ :not(.pw-hplate){animation:pw3-up .7s cubic-bezier(.16,1,.3,1) ${at(0.45)} backwards}`,
    `.pw-v3 .pw-hero::before{animation:pw3-slab .9s cubic-bezier(.16,1,.3,1) ${at(0)} backwards}`,
    `.pw-v3 .pw-hero img[data-pimg]${NOT_M}{animation:pw3-from-right 1s cubic-bezier(.16,1,.3,1) ${at(0.2)} backwards}`,
    `.pw-v3 .pw-band .pw-track{animation:pw3-marquee 4.5s cubic-bezier(.25,.6,.3,1) ${at(0.2)} 1 backwards}`,
    `.pw-v3 .pw-m-hero{animation:pw3-slide-in .8s cubic-bezier(.16,1,.3,1) ${at(0.5)} backwards,pw3-hop 2.4s ease-in-out ${at(1.4)} 2}`,
  ].join('');
  const scroll = [
    '@keyframes pw3-card-l{from{translate:-22vw 0}to{translate:0 0}}',
    '@keyframes pw3-card-r{from{translate:22vw 0}to{translate:0 0}}',
    '@keyframes pw3-type{from{translate:-8vw 0}to{translate:0 0}}',
    '.pw-v3 main .grid > :nth-child(odd){animation:pw3-card-l linear both;animation-timeline:view();animation-range:entry 0% cover 35%}',
    '.pw-v3 main .grid > :nth-child(even){animation:pw3-card-r linear both;animation-timeline:view();animation-range:entry 0% cover 35%}',
    '.pw-v3 .pw-h{animation:pw3-type linear both;animation-timeline:view();animation-range:entry 0% cover 30%}',
  ].join('');
  return common(c) + stat + motion(anim) + scrollMotion(scroll);
}

// ---------------------------------------------------------------------------
// 案3 storybook 絵本（目印: 見出しが飛び出す絵本のように起き上がる）
// ---------------------------------------------------------------------------
function packStorybook(c: PackColors): string {
  const S1 = mix(c['primary-container'], '#ffffff', 0.8);
  const S2 = mix(c['tertiary-container'], '#fffaf0', 0.86);
  const tape = c['tertiary-container'];
  const scallop = (col: string) => `radial-gradient(circle at 50% 100%,${col} 12px,transparent 12.5px) 0 0/34px 18px repeat-x`;
  const wobbly = '255px 18px 225px 18px / 18px 225px 18px 255px';
  const stat = [
    'body.pw-v3{font-family:"Hiragino Maru Gothic ProN","BIZ UDPGothic","Yu Gothic UI","Meiryo",system-ui,sans-serif}',
    '.pw-v3 .pw-hero h1{font-weight:800;letter-spacing:.03em;line-height:1.35}',
    `.pw-v3 .pw-sec:not(.pw-keep):nth-of-type(odd){background:${S1}}`,
    `.pw-v3 .pw-sec:not(.pw-keep):nth-of-type(even){background:${S2}}`,
    '.pw-v3 .pw-sec::before{content:"";position:absolute;left:0;right:0;top:-17px;height:18px;pointer-events:none;z-index:1}',
    // 12-08 本番（aigran 案3）: 上下の余白が無い section（親の space-y だけで間を空ける HTML）では、塗った地の上端に見出しが接し、
    // 波（上の 18px・z-index:1）が見出しの上に重なっていた。余白の class が無いときだけ上下に余白を足す（:where = 詳細度 0。Tailwind の p-/pt-/py- が勝つ）
    ':where(.pw-v3 .pw-sec:not(.pw-keep)){padding-top:28px;padding-bottom:20px}',
    `.pw-v3 .pw-sec:not(.pw-keep):nth-of-type(odd)::before{background:${scallop(S1)}}`,
    `.pw-v3 .pw-sec:not(.pw-keep):nth-of-type(even)::before{background:${scallop(S2)}}`,
    `.pw-v3 .pw-h{display:inline-block;padding:0 .2em;rotate:-1deg;background:linear-gradient(transparent 56%,${rgba(tape, 0.55)} 56%,${rgba(tape, 0.55)} 88%,transparent 88%) no-repeat 0 0/100% 100%}`,
    `.pw-v3 main .pw-sec .grid > :not(.pw-keep){position:relative;overflow:visible;background:#fff;border:2.5px dashed ${rgba(c.primary, 0.5)};border-radius:${wobbly}}`,
    `.pw-v3 main .pw-sec .grid > :not(.pw-keep)::before{content:"";position:absolute;top:-13px;left:50%;width:108px;height:26px;translate:-50% 0;rotate:-4deg;z-index:4;pointer-events:none;background:repeating-linear-gradient(45deg,${rgba(tape, 0.8)} 0 8px,${rgba('#ffffff', 0.6)} 8px 16px);box-shadow:0 1px 3px ${rgba(c['on-surface'], 0.18)}}`,
    `.pw-v3 main .pw-sec .grid > :nth-child(even):not(.pw-keep)::before{left:32%;rotate:5deg;background:repeating-linear-gradient(-45deg,${rgba(c['primary-container'], 0.75)} 0 7px,${rgba('#ffffff', 0.6)} 7px 14px)}`,
    `${GRID_FRAME}{margin:18px 16px 6px;width:auto;border:7px solid #fff;border-radius:14px;box-shadow:0 8px 16px -8px ${rgba(c['on-surface'], 0.4)}}`,
    `.pw-v3 main .pw-sec .grid > :nth-child(odd) ${IMG_HOLDER}{rotate:-1.6deg}`,
    `.pw-v3 main .pw-sec .grid > :nth-child(even) ${IMG_HOLDER}{rotate:1.4deg}`,
    `.pw-v3 .pw-hero img[data-pimg]${NOT_M}{border:10px solid #fff;border-radius:26px;box-shadow:0 22px 40px -18px ${rgba(c['on-surface'], 0.45)}}`,
    `.pw-v3 a[class*="bg-primary"],.pw-v3 button[class*="bg-primary"]{border-radius:999px;box-shadow:0 5px 0 ${rgba(c['on-surface'], 0.25)}}`,
    // 紙ふぶき（サイトの色の点々。UI M7: 不透明度 0.3・動かない）
    `.pw-v3 .pw-hero::after{content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;opacity:.3;background:radial-gradient(circle,${c['primary-container']} 0 5px,transparent 6px) 0 0/150px 130px,radial-gradient(circle,${tape} 0 4px,transparent 5px) 60px 40px/170px 150px,radial-gradient(circle,${c['secondary-container']} 0 6px,transparent 7px) 30px 90px/120px 140px}`,
    `.pw-v3 .pw-plate{border:3px dashed ${rgba(c.primary, 0.35)}}`,
  ].join('');
  const spring = 'cubic-bezier(.34,1.56,.64,1)';
  const anim = [
    '@keyframes sb-popup{from{opacity:0;transform:perspective(700px) rotateX(-80deg)}}',
    '@keyframes sb-page{from{opacity:0;transform:perspective(1400px) rotateY(-70deg)}}',
    '@keyframes sb-in{from{opacity:0;transform:translateY(120px) scale(.6)}}',
    '@keyframes sb-wave{0%,100%{rotate:0deg}25%{rotate:-6deg}75%{rotate:6deg}}',
    '@keyframes sb-mark{from{background-size:0% 100%}}',
    '@keyframes sb-fly{from{translate:-15vw 0;rotate:-4deg}50%{translate:45vw -24px;rotate:6deg}to{translate:115vw 0;rotate:-4deg}}',
    '@keyframes sb-confetti{from{background-position:0 -300px,60px -240px,30px -200px}}',
    `.pw-v3 .pw-m-fly{animation:sb-fly 6s linear ${at(0.6)} 1 both}`,
    `.pw-v3 .pw-hero::after{animation:sb-confetti 3.2s cubic-bezier(.3,.6,.4,1) ${at(0)} 1 backwards}`,
    `.pw-v3 .pw-hero .pw-line{transform-origin:50% 100%;animation:sb-popup .7s ${spring} ${at(0.1)} backwards}`,
    `.pw-v3 .pw-hero .pw-l2{animation-delay:${at(0.25)}}.pw-v3 .pw-hero .pw-l3,.pw-v3 .pw-hero .pw-l4{animation-delay:${at(0.4)}}`,
    `.pw-v3 .pw-hero h1 ~ :not(.pw-hplate){transform-origin:50% 100%;animation:sb-popup .7s ${spring} ${at(0.5)} backwards}`,
    `.pw-v3 .pw-hero img[data-pimg]${NOT_M}{transform-origin:0 50%;animation:sb-page 1s cubic-bezier(.2,.8,.2,1) ${at(0.2)} backwards}`,
    `.pw-v3 .pw-m-hero{transform-origin:50% 100%;animation:sb-in .8s ${spring} ${at(0.45)} backwards,sb-wave 2.4s ease-in-out ${at(1.4)} 2}`,
    `.pw-v3 .pw-h{animation:sb-mark .9s ease-out ${at(0.3)} backwards}`,
    `.pw-v3 main .pw-sec .grid > *{transform-origin:50% 100%;animation:sb-popup .6s ${spring} ${at(0.3)} backwards}`,
    stagger('.pw-v3 main .pw-sec .grid > *', 6, 0.08, 0.3),
  ].join('');
  const scroll = [
    '@keyframes sb-settle{from{scale:1.2}to{scale:1}}',
    `.pw-v3 main .grid img[data-pimg]${NOT_M}{animation:sb-settle linear both;animation-timeline:view();animation-range:entry 0% cover 40%}`,
  ].join('');
  return common(c) + stat + motion(anim) + scrollMotion(scroll);
}

// ---------------------------------------------------------------------------
// 案3 natural ナチュラル（目印: ぼかしから浮かび上がる）
// ---------------------------------------------------------------------------
function packNatural(c: PackColors): string {
  const N1 = mix(c['primary-container'], '#ffffff', 0.88);
  const leaf = '0 70% 0 70%';
  const stat = [
    // UI M8: 太さ 500 以上。孤立した行（「に、」だけの行）を出さない: 文節で折り・行の長さをそろえ・1 段小さく
    '.pw-v3 .pw-hero h1{font-weight:500;letter-spacing:.06em;line-height:1.5;font-size:clamp(2rem,3.6vw,3.25rem);word-break:auto-phrase;text-wrap:balance}',
    '.pw-v3 .pw-hero .pw-line{word-break:auto-phrase;text-wrap:balance}',
    '.pw-v3 .pw-h{font-weight:500;letter-spacing:.12em;word-break:auto-phrase;text-wrap:balance}',
    `.pw-v3 .pw-h::before{content:"";display:inline-block;width:.7em;height:.7em;margin-right:.5em;background:${c['primary-container']};border-radius:${leaf};vertical-align:.02em}`,
    `.pw-v3 .pw-sec:not(.pw-keep):nth-of-type(odd){background:${N1};border-top-left-radius:50% 70px;border-top-right-radius:50% 70px}`,
    '.pw-v3 .pw-sec:not(.pw-keep):nth-of-type(even){background:#fff}',
    `${GRID_FRAME}{margin:14px;width:auto;border-radius:${leaf};box-shadow:0 24px 40px -26px ${rgba(c['on-surface'], 0.55)}}`,
    `.pw-v3 main .pw-sec .grid > :nth-child(even) ${IMG_HOLDER}{border-radius:999px}`,
    `.pw-v3 main .pw-sec .grid > :not(.pw-keep){border-radius:28px;box-shadow:none;background:${rgba('#ffffff', 0.7)}}`,
    `.pw-v3 .pw-hero img[data-pimg]${NOT_M}{border-radius:240px 240px 32px 32px;box-shadow:0 40px 60px -30px ${rgba(c['on-surface'], 0.4)}}`,
    `.pw-v3 .pw-hero::before{content:"";position:absolute;width:640px;height:520px;right:-120px;top:-60px;z-index:-1;pointer-events:none;border-radius:58% 42% 63% 37% / 45% 55% 45% 55%;background:${rgba(c['primary-fixed'], 0.55)}}`,
    `.pw-v3 .pw-hero::after{content:"";position:absolute;width:420px;height:420px;left:-140px;bottom:-160px;z-index:-1;pointer-events:none;border-radius:50%;border:1.5px solid ${rgba(c['primary-container'], 0.6)}}`,
    `.pw-v3 .pw-plate{border-radius:999px 999px 36px 36px;padding:18px 22px 14px}`,
    // 葉（section の左上。1 回だけ舞い降りて止まる。文字の後ろ）
    `.pw-v3 .pw-sec::after{content:"";position:absolute;top:40px;left:6%;width:22px;height:22px;z-index:-1;pointer-events:none;border-radius:${leaf};background:${rgba(c['primary-container'], 0.7)}}`,
    `.pw-v3 .pw-sec:nth-of-type(even)::after{left:auto;right:8%;top:70px}`,
  ].join('');
  const ease = 'cubic-bezier(.22,.8,.3,1)';
  const anim = [
    '@keyframes nt-rise{from{opacity:0;filter:blur(10px);translate:0 22px}}',
    '@keyframes nt-leaf{from{translate:-10vw -80px;rotate:-160deg}}',
    `.pw-v3 .pw-sec::after{animation:nt-leaf 5s ease-out ${at(0.3)} 1 backwards}`,
    '@keyframes nt-sway{0%,100%{rotate:0deg}25%{rotate:-2.5deg}75%{rotate:2.5deg}}',
    `.pw-v3 .pw-hero .pw-line{animation:nt-rise .9s ${ease} ${at(0.05)} backwards}`,
    `.pw-v3 .pw-hero .pw-l2{animation-delay:${at(0.2)}}.pw-v3 .pw-hero .pw-l3,.pw-v3 .pw-hero .pw-l4{animation-delay:${at(0.35)}}`,
    `.pw-v3 .pw-hero h1 ~ :not(.pw-hplate){animation:nt-rise .9s ${ease} ${at(0.4)} backwards}`,
    `.pw-v3 .pw-hero img[data-pimg]${NOT_M}{animation:nt-rise 1s ${ease} ${at(0.2)} backwards}`,
    `.pw-v3 .pw-m-hero{transform-origin:50% 100%;animation:nt-rise .9s ${ease} ${at(0.4)} backwards,nt-sway 4s ease-in-out ${at(1.4)} 2}`,
    `.pw-v3 main section:not(.pw-hero){animation:nt-rise .9s ${ease} ${at(0.25)} backwards}`,
  ].join('');
  const scroll = [
    '@keyframes nt-zoom{from{scale:1.15}to{scale:1}}',
    '@keyframes nt-up{from{translate:0 60px}to{translate:0 0}}',
    `.pw-v3 main .grid img[data-pimg]${NOT_M}{animation:nt-zoom linear both;animation-timeline:view();animation-range:entry 0% cover 50%}`,
    '.pw-v3 main .pw-sec .grid > *{animation:nt-up linear both;animation-timeline:view();animation-range:entry 0% cover 30%}',
  ].join('');
  return common(c) + stat + motion(anim) + scrollMotion(scroll);
}

const PACKS: Readonly<Record<PresentAfterPackKey, (c: PackColors) => string>> = Object.freeze({
  v1: packV1,
  v2: packV2,
  'v3-dynamic': packDynamic,
  'v3-storybook': packStorybook,
  'v3-natural': packNatural,
});
export const AFTER_PACK_KEYS = Object.freeze(Object.keys(PACKS) as PresentAfterPackKey[]);

/** パックの CSS（定数の組み立て。afterCss を通しても変わらない＝head へそのまま入れる） */
export function afterPackCss(key: PresentAfterPackKey, config: ColorSource | null | undefined): string {
  return PACKS[key](siteColors(config));
}

// ---------------------------------------------------------------------------
// HTML の飾り（コードが置く。Stitch の枠に頼らない）
// ---------------------------------------------------------------------------

/** タグ 1 つ（sanitize.ts の TAG_RE と同じ。属性の "…" / '…' の中の > で切れない。SE Low・CR Minor） */
const tagRe = (): RegExp => new RegExp(TAG_RE.source, 'gi');

/** 開始タグの class の値（"…" / '…' / 引用なし。無ければ ''） */
const classOf = (tag: string): string => {
  const m = new RegExp(`^${TAG_RE.source}`, 'i').exec(tag);
  return (m ? parseAttrs(m[3]).find((a) => a.name.toLowerCase() === 'class')?.value : null) ?? '';
};

/** 開始タグに class を足す（属性の引用の形によらない。読めないタグはそのまま） */
const addClass = (tag: string, cls: string): string => {
  const m = new RegExp(`^${TAG_RE.source}$`, 'i').exec(tag);
  if (!m || m[1] === '/') return tag;
  const attrs = parseAttrsKeep(m[3]);
  const at = attrs.find((a) => a.name.toLowerCase() === 'class');
  if (at) at.value = at.value ? `${cls} ${at.value}` : cls;
  else attrs.push({ name: 'class', value: cls, raw: undefined, orig: null });
  return rebuildTag(m[2], attrs, m[4]);
};

/*
 * パックが地の色を塗ってよいのは、Stitch の設計で「透明」な要素だけ（Codex P2 r2・lead の 1 つの規則）:
 * (a) 自分の地（bg-* / from-* / bg-[…] の class、inline の background / background-color）が無い
 * (b) 明るい文字（text-white・text-on-primary 等の class、inline の明るい color）が無い
 * (c) 同じ section の中で、明るい文字の祖先の下に無い（文字の色は継ぐので、白い地を塗ると白地に白い文字になる）
 * 満たさない要素（section・カード）には飾りのときに pw-keep を付け、パックのセレクタは :not(.pw-keep) だけを塗る。
 * 変化形（hover: / dark: / md: …）の付いた語は見ない（既定の見た目だけで決める）
 */
/** 色でない bg-* の道具（大きさ・位置・繰り返し・透明・不透明度） */
const BG_NOT_COLOR_RE = /^bg-(?:transparent|none|auto|cover|contain|center|top|bottom|left|right|left-top|left-bottom|right-top|right-bottom|no-repeat|repeat(?:-[xy]|-round|-space)?|fixed|local|scroll|clip-[\w-]+|origin-[\w-]+|blend-[\w-]+|opacity-[\w-]+)$/i;
/** 明るい文字の役割の語（設定に無くても明るいと決める） */
const LIGHT_TEXT_RE = /^text-(?:white|on-(?:primary|secondary|tertiary|error)|inverse-[\w-]+)(?:\/\d+)?$/i;
const baseTokens = (cls: string): string[] => cls.split(/\s+/).filter((t) => t !== '' && !t.includes(':'));
const LIGHT_BG = 0.6;
const LIGHT_TEXT = 0.5;

/** inline style の 1 つの宣言の値（最後の宣言が勝つ） */
function styleDecl(style: string, prop: string): string | null {
  let v: string | null = null;
  for (const d of style.split(';')) {
    const k = d.indexOf(':');
    if (k > 0 && d.slice(0, k).trim().toLowerCase() === prop) v = d.slice(k + 1).trim();
  }
  return v;
}
/** 色の文字列 → [r,g,b]（0〜255）。読めなければ null（#hex・rgb()/rgba() の数値と百分率・white・black） */
function parseColor(v: string): number[] | null {
  const s = v.replace(/!important/i, '').trim().toLowerCase();
  if (s === 'white') return [255, 255, 255];
  if (s === 'black') return [0, 0, 0];
  const hex = /^#([0-9a-f]{3,8})$/.exec(s);
  if (hex) {
    const x = hex[1].length <= 4 ? [...hex[1].slice(0, 3)].map((c) => c + c) : [hex[1].slice(0, 2), hex[1].slice(2, 4), hex[1].slice(4, 6)];
    return x.map((p) => parseInt(p, 16));
  }
  if (/^rgba?\(/.test(s)) {
    const rgb = (s.match(/[\d.]+%?/g) ?? []).slice(0, 3).map((p) => (p.endsWith('%') ? (parseFloat(p) * 255) / 100 : Number(p)));
    return rgb.length === 3 && rgb.every((n) => !Number.isNaN(n)) ? rgb : null;
  }
  return null;
}
/** 相対輝度（WCAG） */
const luminance = (rgb: readonly number[]): number =>
  rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
/** 不透明度（/30 等）は白の上に重ねた色で見る */
const overWhite = (rgb: readonly number[], alpha: number): number[] => rgb.map((v) => v * alpha + 255 * (1 - alpha));

/** 色の名前 → #hex（検査済みの tailwind.config の色・white / black・Tailwind の既定の 50〜200 は明るい・600〜950 は暗い） */
export type ColorMap = ReadonlyMap<string, number[]>;
export function configColorMap(config: ColorSource | null | undefined): ColorMap {
  const map = new Map<string, number[]>([['white', [255, 255, 255]], ['black', [0, 0, 0]]]);
  const ext = config?.extend;
  const colors = ext && typeof ext === 'object' ? (ext as Record<string, unknown>).colors : undefined;
  const walk = (o: unknown, prefix: string) => {
    if (!o || typeof o !== 'object') return;
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      const name = k === 'DEFAULT' ? prefix : prefix ? `${prefix}-${k}` : k;
      if (typeof v === 'string') { const c = parseColor(v); if (c && name) map.set(name.toLowerCase(), c); } else walk(v, name);
    }
  };
  walk(colors, '');
  return map;
}
/** bg-* / text-* の色の語 → [r,g,b]。読めない語は null */
function tokenColor(name: string, colors: ColorMap): number[] | null {
  const m = /^(.*?)(?:\/(\d{1,3}))?$/.exec(name);
  const base = m?.[1] ?? name;
  const alpha = m?.[2] !== undefined ? Math.min(100, Number(m[2])) / 100 : 1;
  const arb = /^\[(.+)\]$/.exec(base);
  let rgb = arb ? parseColor(arb[1]) : colors.get(base.toLowerCase()) ?? null;
  if (!rgb) {
    const tw = /^[a-z]+-(\d{2,3})$/.exec(base);
    if (tw && Number(tw[1]) <= 200) rgb = [245, 245, 245];
    else if (tw && Number(tw[1]) >= 600) rgb = [40, 40, 40];
  }
  return rgb ? overWhite(rgb, alpha) : null;
}

interface Paint { keep: boolean; dark: boolean; grid: boolean }
/**
 * 開始タグの判定（lead r3: 輝度で決める）。塗ってよい = 地が無いか明るい（≥ 0.6）・文字が明るくない（< 0.5 か指定なし）。
 * 読めない色（設定に無い bg-*・from-*・inline の url / var 等）は塗らない側。dark = 中の要素へ継ぐ「暗い地・明るい文字」
 */
function paintOf(tag: string, colors: ColorMap): Paint {
  const m = new RegExp(`^${TAG_RE.source}`, 'i').exec(tag);
  const attrs = m ? parseAttrs(m[3]) : [];
  const get = (n: string) => attrs.find((a) => a.name.toLowerCase() === n)?.value ?? '';
  const toks = baseTokens(get('class'));
  const style = get('style');
  const bgs: (number[] | null)[] = [];
  for (const t of toks) {
    if (/^(?:from|via|to)-/i.test(t) || /^bg-gradient-/i.test(t)) bgs.push(null);
    else if (/^bg-/i.test(t) && !BG_NOT_COLOR_RE.test(t)) bgs.push(tokenColor(t.slice(3), colors));
  }
  const bgDecl = styleDecl(style, 'background-color') ?? styleDecl(style, 'background');
  if (bgDecl !== null && !/^(?:none|transparent)$/i.test(bgDecl)) bgs.push(parseColor(bgDecl));
  const unknownBg = bgs.some((c) => c === null);
  const darkBg = bgs.some((c) => c !== null && luminance(c) < LIGHT_BG);
  let lightText = toks.some((t) => LIGHT_TEXT_RE.test(t));
  for (const t of toks) {
    if (!/^text-/i.test(t) || LIGHT_TEXT_RE.test(t)) continue;
    const c = tokenColor(t.slice(5), colors);
    if (c && luminance(c) >= LIGHT_TEXT) lightText = true;
    // 色の役割の語なのに読めない（設定が無い・<style> で決めている）→ 明るいかもしれない＝塗らない（Codex r5）。大きさ・揃えの語は当たらない
    else if (!c && /^(?:surface|background|inverse|on-|primary|secondary|tertiary|error|outline|\[(?:#|rgb)|[a-z]+-\d{2,3}(?:\/\d+)?$)/i.test(t.slice(5))) lightText = true;
  }
  const color = styleDecl(style, 'color');
  if (color !== null && !/^(?:inherit|currentcolor|initial|unset)$/i.test(color)) {
    const c = parseColor(color);
    if (!c || luminance(c) >= LIGHT_TEXT) lightText = true;
  }
  return { keep: unknownBg || darkBg || lightText, dark: unknownBg || darkBg || lightText, grid: toks.includes('grid') };
}

/**
 * 0.62.0-quality（PLAN_0.62.0 §5 Q3。0.61.0 段階 2 の S3-v3: 暗い地 #131313・明るい文字 #e5e2e1 のページに natural のパックが明るい面 #f3ede9 / #fff を塗り、見出しが読めなかった）。
 * ページ（最初の body と main の開始タグ）の地か文字の色が**読めて**、地が暗い（< LIGHT_BG）か文字が明るい（≥ LIGHT_TEXT・text-white 等）なら true。
 * 読めない色（設定が無い bg-surface 等）は false（0.60.0 と同じく塗る。section ごとの判定 paintOf はそのまま効く）。変化形（dark: 等）は見ない
 */
/** 透明（transparent・#0000 / #rrggbb00・rgba(…, 0)・rgb(… / 0)）は地にならない → null（pageIsDark だけで使う。paintOf の判定は変えない） */
function opaqueColor(v: string | null): number[] | null {
  if (v === null) return null;
  const s = v.replace(/!important/i, '').trim().toLowerCase();
  if (s === 'transparent' || /^#(?:[0-9a-f]{3}0|[0-9a-f]{6}00)$/.test(s)) return null;
  const fn = /^rgba?\((.*)\)$/.exec(s);
  if (fn) {
    const slash = fn[1].split('/');
    const commas = fn[1].split(',');
    const a = slash.length === 2 ? slash[1] : commas.length === 4 ? commas[3] : null;
    if (a !== null && parseFloat(a) === 0) return null;
  }
  return parseColor(s);
}
export function pageIsDark(html: string, colors: ColorMap): boolean {
  for (const name of ['body', 'main']) {
    const at = new RegExp(`<${name}\\b`, 'i').exec(html);
    if (!at) continue;
    const m = new RegExp(`^${TAG_RE.source}`, 'i').exec(html.slice(at.index));
    const attrs = m ? parseAttrs(m[3]) : [];
    const get = (n: string) => attrs.find((a) => a.name.toLowerCase() === n)?.value ?? '';
    for (const t of baseTokens(get('class'))) {
      if (LIGHT_TEXT_RE.test(t)) return true;
      if (/^bg-/i.test(t) && !BG_NOT_COLOR_RE.test(t) && !/^bg-gradient-/i.test(t)) {
        const c = tokenColor(t.slice(3), colors);
        if (c && luminance(c) < LIGHT_BG) return true;
      } else if (/^text-/i.test(t)) {
        const c = tokenColor(t.slice(5), colors);
        if (c && luminance(c) >= LIGHT_TEXT) return true;
      }
    }
    const style = get('style');
    const bg = styleDecl(style, 'background-color') ?? styleDecl(style, 'background');
    const bgc = opaqueColor(bg);
    if (bgc && luminance(bgc) < LIGHT_BG) return true;
    const color = styleDecl(style, 'color');
    const tc = opaqueColor(color);
    if (tc && luminance(tc) >= LIGHT_TEXT) return true;
  }
  return false;
}

/**
 * section の中のカード（.grid の直接の子）のうち、塗れないもの・塗れない祖先（同じ section）の下にあるものに pw-keep を付ける
 */
function markKeptCards(body: string, sectionDark: boolean, colors: ColorMap): string {
  const stack: { name: string; dark: boolean; grid: boolean }[] = [];
  const edits: { at: number; len: number; tag: string }[] = [];
  for (const m of body.matchAll(tagRe())) {
    const n = m[2].toLowerCase();
    if (m[1] === '/') {
      const k = stack.map((e) => e.name).lastIndexOf(n);
      if (k >= 0) stack.length = k;
      continue;
    }
    const top = stack[stack.length - 1];
    const inherited = top ? top.dark : sectionDark;
    const p = paintOf(m[0], colors);
    if (top?.grid && (p.keep || inherited)) edits.push({ at: m.index, len: m[0].length, tag: addClass(m[0], 'pw-keep') });
    if (!VOID_TAGS.has(n) && !m[4]) stack.push({ name: n, dark: inherited || p.dark, grid: p.grid });
  }
  for (const e of edits.reverse()) body = body.slice(0, e.at) + e.tag + body.slice(e.at + e.len);
  return body;
}
/** 文字だけにする（< > " を落とし、実体参照でない & をエスケープ） */
const escText = (s: string): string => s.replace(/&(?![a-z0-9#]+;)/gi, '&amp;').replace(/[<>"]/g, '');

interface Sec {
  start: number;
  openEnd: number;
  closeStart: number;
  end: number;
  depth: number;
}

/** <section の開始と対応する </section> の終わり（入れ子を数える）。from より後ろのいちばん浅いものだけ */
function topSections(h: string, from: number): Sec[] {
  const all: Sec[] = [];
  const re = tagRe();
  const stack: { start: number; openEnd: number; depth: number }[] = [];
  /** header / footer の中（main が無いときに hero・段として扱わない。Codex P2） */
  const chrome: { start: number; end: number }[] = [];
  const chromeOpen: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(h))) {
    const n = m[2].toLowerCase();
    if (n === 'header' || n === 'footer') {
      if (m[1] !== '/') { if (!m[4]) chromeOpen.push(m.index); }
      else {
        const s = chromeOpen.pop();
        if (s !== undefined) chrome.push({ start: s, end: m.index + m[0].length });
      }
      continue;
    }
    if (n !== 'section') continue;
    if (m[1] !== '/') stack.push({ start: m.index, openEnd: m.index + m[0].length, depth: stack.length });
    else {
      const s = stack.pop();
      if (s) all.push({ ...s, closeStart: m.index, end: m.index + m[0].length });
    }
  }
  const inChrome = (s: Sec) => chrome.some((c) => s.start >= c.start && s.end <= c.end);
  const after = all.filter((s) => s.start > from && !(from < 0 && inChrome(s)));
  if (after.length === 0) return [];
  const min = Math.min(...after.map((s) => s.depth));
  return after.filter((s) => s.depth === min).sort((a, b) => a.start - b.start);
}

/** 帯に流す語: main の中の h2 / h3（nav・header・footer は使わない。UI M9） */
function bandWords(h: string, from: number): string[] {
  const body = h.slice(Math.max(0, from)).replace(/<(nav|header|footer)\b[\s\S]*?<\/\1\s*>/gi, '');
  const words: string[] = [];
  for (const m of body.matchAll(/<h[23]\b[^>]*>([\s\S]*?)<\/h[23]\s*>/gi)) {
    const t = escText(m[1].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
    if (t.length >= 2 && t.length <= 22 && !words.includes(t)) words.push(t);
  }
  return words.slice(0, 6);
}

type MascotPlace = 'hero' | 'late' | 'end';

const mascotRow = (id: number, place: MascotPlace): string => {
  const align = place === 'hero' ? '' : place === 'late' ? ' pw-mrow-l' : ' pw-mrow-c';
  const img = `<img ${PRESENT_AFTER_ATTRS.pimg}="${id}" src="${PRESENT_AFTER_PLACEHOLDER_SRC}" alt="" aria-hidden="true" class="pw-mascot pw-m-${place}" />`;
  return `<div class="pw-mrow${align}" aria-hidden="true"><div class="pw-plate">${img}</div></div>`;
};

/** 2 体目を置くのに要る section の数（hero と 2 体目の間に 2 つ以上の section を挟む＝1 画面に 1 体。UI M6） */
const SECOND_MASCOT_MIN_SECTIONS = 4;
/** 案ごとの置き場所（hero の後は全案。2 体目は案2・storybook = 最後の section の前、natural・dynamic = 最後の section の後） */
const MASCOT_PLACES: Readonly<Record<PresentAfterPackKey, readonly MascotPlace[]>> = Object.freeze({
  v1: ['hero'],
  v2: ['hero', 'late'],
  'v3-dynamic': ['hero', 'end'],
  'v3-storybook': ['hero', 'late'],
  'v3-natural': ['hero', 'end'],
});

const heroPlate = (id: number): string =>
  `<div class="pw-plate pw-hplate" aria-hidden="true"><img ${PRESENT_AFTER_ATTRS.pimg}="${id}" src="${PRESENT_AFTER_PLACEHOLDER_SRC}" alt="" aria-hidden="true" class="pw-mascot pw-m-hero" /></div>`;
const flySlot = (id: number): string =>
  `<img ${PRESENT_AFTER_ATTRS.pimg}="${id}" src="${PRESENT_AFTER_PLACEHOLDER_SRC}" alt="" aria-hidden="true" class="pw-mascot pw-deco pw-m-fly" />`;

const VOID_TAGS = new Set(['img', 'br', 'input', 'meta', 'hr', 'source', 'link', 'wbr', 'area', 'col', 'embed', 'track', 'param', 'base']);
/** hero の h1 の親（文字の列）の閉じタグの位置（CTA の下に台を置く）。見つからなければ -1 */
function textColumnEnd(h: string, from: number, to: number): number {
  const rel = h.slice(from, to).search(/<h1\b/i);
  if (rel < 0) return -1;
  const h1At = from + rel;
  const re = tagRe();
  const stack: string[] = [];
  re.lastIndex = from;
  let m: RegExpExecArray | null;
  while ((m = re.exec(h)) && m.index < h1At) {
    const n = m[2].toLowerCase();
    if (m[1] === '/') {
      const k = stack.lastIndexOf(n);
      if (k >= 0) stack.length = k;
    } else if (!VOID_TAGS.has(n) && !m[4]) stack.push(n);
  }
  // h1 の親が hero の section そのもの（文字の列が無い）なら -1 → 呼び出し側は hero の直後の行へ（CR Minor）
  if (stack.length <= 1) return -1;
  const parent = stack[stack.length - 1];
  re.lastIndex = h1At;
  let depth = 0;
  while ((m = re.exec(h)) && m.index < to) {
    if (m[2].toLowerCase() !== parent) continue;
    if (m[1] === '/') {
      if (depth === 0) return m.index;
      depth--;
    } else if (!m[4]) depth++;
  }
  return -1;
}

/** 位置を外へ出す class（absolute・fixed・inset-*。md: などの前置きも同じ） */
const OVERLAY_TOKEN_RE = /^(?:[a-z0-9-]+:)*(?:absolute|fixed|-?inset-\S+)$/;
const isOverlayClass = (cls: string): boolean => cls.split(/\s+/).some((t) => OVERLAY_TOKEN_RE.test(t));
/** 背景画像の印（data-pbg・style の background-image / url(・class の bg-[url(…)] / bg-cover） */
function hasBackgroundImage(tag: string): boolean {
  const m = new RegExp(`^${TAG_RE.source}`, 'i').exec(tag);
  if (!m) return false;
  for (const a of parseAttrs(m[3])) {
    const n = a.name.toLowerCase();
    const v = (a.value ?? '').toLowerCase();
    if (n === PRESENT_AFTER_ATTRS.pbg) return true;
    if (n === 'style' && /background(?:-image)?\s*:[^;]*url\(/.test(v)) return true;
    if (n === 'class' && /(?:^|\s)(?:[a-z0-9-]+:)*bg-(?:\[url\(|cover(?:\s|$))/.test(v)) return true;
  }
  return false;
}

/**
 * 1210（STC-001@1.8.0 案2 の全幅の 1 画面目）: hero の文字の列が写真の上に重なっているか。
 * 次のどれかなら true＝台を文字の列に入れず hero の直後の行へ（写真の上に置かない・overflow:hidden で切れない。UI B1）:
 * ①hero の中に背景画像（data-pbg 等）がある ②hero の中の img（マスコットを除く）か、その祖先が absolute / fixed / inset-* ③h1 の祖先（hero の中）が absolute / fixed / inset-*
 */
function heroTextOverVisual(h: string, from: number, to: number): boolean {
  const h1Rel = h.slice(from, to).search(/<h1\b/i);
  const re = tagRe();
  re.lastIndex = from;
  const stack: { name: string; overlay: boolean }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(h)) && m.index < to) {
    const n = m[2].toLowerCase();
    if (m[1] === '/') {
      const k = stack.map((e) => e.name).lastIndexOf(n);
      if (k >= 0) stack.length = k;
      continue;
    }
    const tag = m[0];
    if (hasBackgroundImage(tag)) return true;
    const cls = classOf(tag);
    const overlay = isOverlayClass(cls);
    const inOverlay = overlay || stack.some((e) => e.overlay);
    if (n === 'img' && !/(?:^|\s)pw-mascot(?:\s|$)/.test(cls) && inOverlay) return true;
    if (n === 'h1' && h1Rel >= 0 && m.index === from + h1Rel && stack.slice(1).some((e) => e.overlay)) return true;
    if (!VOID_TAGS.has(n) && !m[4]) stack.push({ name: n, overlay });
  }
  return false;
}

/** 次の section が上へ食い込む（-mt-…）なら、その前には置かない（台が隠れる） */
const pullsUp = (h: string, s: Sec | undefined): boolean => s !== undefined && /(?:^|\s)-mt-/.test(classOf(h.slice(s.start, s.openEnd)));

/** 最初の開始タグ name を fn で書き換える（TAG_RE で読む＝属性の中の > で切れない） */
function withFirstOpen(h: string, name: string, fn: (tag: string) => string): string {
  for (const m of h.matchAll(tagRe())) {
    if (m[1] !== '/' && m[2].toLowerCase() === name) return h.slice(0, m.index) + fn(m[0]) + h.slice(m.index + m[0].length);
  }
  return h;
}

/**
 * 飾りがマスコット・飛ぶイラストの枠を置くか（photoPicker が先に知る。Codex P2・CR Minor）。
 * decorateAfterHtml と同じ判定: hero（いちばん浅い section）があり、使えるイラストがあり、photoUses > 0 ならマスコットを hero に置く。
 * 置かないとき photoPicker は 0.59.0 と同じ（イラストを写真の枠に 1 回使う）
 */
export function afterDecorPlan(html: string, images: readonly PresentBeforeImage[], pack: AfterPackOption, photoUses = 2): { mascot: boolean; deco: boolean } {
  const key = afterPackKeyOf(pack);
  const { mascotId, decoId } = presentMascotPick(images);
  const hasHero = topSections(html, html.search(/<main\b/i)).length > 0;
  return { mascot: hasHero && mascotId !== null && photoUses > 0, deco: hasHero && key === 'v3-storybook' && decoId !== null && photoUses >= 2 };
}

export interface AfterDecorateStats {
  key: PresentAfterPackKey;
  mascotSlots: number;
  lines: number;
  band: number;
}

/**
 * buildAfterHtml の手順 3（ロゴ）の後・手順 4（CSS）の前に呼ぶ。入力は script・イベント属性を消した後の HTML。
 * - body に pw-root pw-vN pw-p-{パック}、main の中のいちばん浅い section の最初に pw-hero、他に pw-sec、その最初の h2 に pw-h
 * - hero の h1 を <br> で行に分けて <span class="pw-line pw-lN">（br 以外のタグがあれば 1 行）
 * - マスコット（presentMascotPick の mascotId）を section の間に台ごと置く（1 枚 2 回まで＝photoUses）
 * - dynamic: hero の後にキーワードの帯（1 本）
 * section が無ければ body の印だけ（形を失うだけで壊さない）
 */
export function decorateAfterHtml(html: string, images: readonly PresentBeforeImage[], pack: AfterPackOption, photoUses = 2, config?: ColorSource | null): { html: string; stats: AfterDecorateStats } {
  const colors = configColorMap(config);
  const key = afterPackKeyOf(pack);
  const v = key.slice(0, 2);
  const stats: AfterDecorateStats = { key, mascotSlots: 0, lines: 0, band: 0 };
  // 0.62.0-quality（Q3 低コントラスト）: 暗い地・明るい文字のページ（body / main の色が読めて暗い）なら、section とカードを塗らない（全部 pw-keep）
  const pageDark = pageIsDark(html, colors);
  let h = withFirstOpen(html, 'body', (t) => addClass(t, `pw-root pw-${v} pw-p-${key}`));
  const mainAt = h.search(/<main\b/i);

  // 1. section・h2 の印（後ろから書き換える＝位置がずれない）
  let secs = topSections(h, mainAt);
  for (let i = secs.length - 1; i >= 0; i--) {
    const s = secs[i];
    let body = h.slice(s.openEnd, s.closeStart);
    if (i > 0) body = withFirstOpen(body, 'h2', (t) => addClass(t, 'pw-h'));
    const openTag = h.slice(s.start, s.openEnd);
    const paint = paintOf(openTag, colors);
    if (i > 0) body = markKeptCards(body, paint.dark || pageDark, colors);
    const open = addClass(openTag, i === 0 ? 'pw-hero' : paint.keep || pageDark ? 'pw-sec pw-keep' : 'pw-sec');
    h = h.slice(0, s.start) + open + body + h.slice(s.closeStart);
  }
  secs = topSections(h, mainAt);
  if (secs.length === 0) return { html: h, stats };

  // 2. hero の h1 を行に分ける
  const hero0 = secs[0];
  const heroHtml = h.slice(hero0.start, hero0.end).replace(/(<h1\b[^>]*>)([\s\S]*?)(<\/h1\s*>)/i, (_m, a: string, inner: string, z: string) => {
    const parts = /<(?!br\b)[a-z]/i.test(inner) ? [inner] : inner.split(/<br\b[^>]*>/i).filter((p) => p.trim() !== '');
    if (parts.length === 0) return a + inner + z;
    stats.lines = parts.length;
    return a + parts.map((p, i) => `<span class="pw-line pw-l${Math.min(i + 1, 4)}">${p.trim()}</span>`).join('<br />') + z;
  });
  h = h.slice(0, hero0.start) + heroHtml + h.slice(hero0.end);
  secs = topSections(h, mainAt);
  const hero = secs[0];

  // 3. 差し込み（後ろの位置から順に入れる＝前の位置はずれない）
  const inserts: { at: number; html: string }[] = [];
  const { mascotId, decoId } = presentMascotPick(images);
  let afterHero = '';
  if (key === 'v3-dynamic') {
    const words = bandWords(h, mainAt);
    if (words.length > 0) {
      const run = words.map((w) => `<span>${w}</span>`).join('');
      afterHero += `<div class="pw-bands" aria-hidden="true"><div class="pw-band"><div class="pw-track">${run}${run}</div></div></div>`;
      stats.band = words.length;
    }
  }
  if (mascotId !== null && photoUses > 0) {
    const last = secs[secs.length - 1];
    for (const place of MASCOT_PLACES[key]) {
      if (stats.mascotSlots >= photoUses) break;
      if (place === 'hero') {
        // A3（lead）: 1 画面目に見える。hero の文字の列の末尾（CTA の下）・白い台つき。列が見つからなければ hero の直後の行
        // 1210: 文字の列が写真の上に重なる hero（案2 の全幅の 1 画面目など）は列に入れず hero の直後の行へ
        const colEnd = heroTextOverVisual(h, hero.start, hero.end) ? -1 : textColumnEnd(h, hero.start, hero.end);
        if (colEnd >= 0) inserts.push({ at: colEnd, html: heroPlate(mascotId) });
        else afterHero += mascotRow(mascotId, 'hero');
        stats.mascotSlots++;
      } else if (secs.length >= SECOND_MASCOT_MIN_SECTIONS) {
        const at = place === 'late' ? last.start : last.end;
        if (place === 'late' && pullsUp(h, last)) continue;
        inserts.push({ at, html: mascotRow(mascotId, place) });
        stats.mascotSlots++;
      }
    }
  }
  // storybook: 2 枚目のイラストが hero の空を 1 回だけ飛ぶ（photoPicker の 1 回と合わせて 2 回まで）
  if (key === 'v3-storybook' && decoId !== null && photoUses >= 2) inserts.push({ at: hero.closeStart, html: flySlot(decoId) });
  if (afterHero) inserts.push({ at: hero.end, html: afterHero });
  for (const ins of inserts.sort((a, b) => b.at - a.at)) h = h.slice(0, ins.at) + ins.html + h.slice(ins.at);
  return { html: h, stats };
}
