/**
 * 方式B の動く背景（SVG・CSS だけ。外部 AI・費用なし）。ファーストビュー（最初の section）の奥に重ねる。
 * section を重なりの基準（isolation）にし、層を z-index:-1 に置く → section の地の色の上・中身（文字・ボタン）の下に描かれる。
 * 動かすのは SMIL（線の上を走る点）と CSS（形の漂い）。動きを減らす設定では動く部品を止める・隠す（線や形は静止で残る）
 */
import type { PresentBgMotion } from '../ai/shared/presentContract';

const hex = (c: string | undefined, fb: string) => (c && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(c) ? c : fb);

/** 線の上を点が走る（直角に曲がる回路の線 5 本・点はそれぞれ別の速さ） */
function circuitSvg(c1: string, c2: string): string {
  const paths = [
    'M-20 120 H260 V60 H560 V180 H1220',
    'M-20 300 H180 V420 H520 V300 H880 V240 H1220',
    'M-20 520 H340 V460 H700 V560 H1220',
    'M820 -20 V140 H1000 V380 H1220',
    'M420 620 V500 H640 V360 H760 V-20',
  ];
  const durs = [9, 12, 10, 8, 11];
  const lines = paths.map((d, i) => `<path id="pbgfx-p${i}" d="${d}" fill="none" stroke="${i % 2 ? c2 : c1}" stroke-width="1.5" stroke-opacity=".28"/>`).join('');
  const nodes = [[260, 60], [560, 180], [180, 420], [520, 300], [880, 240], [340, 460], [700, 560], [1000, 380], [640, 360]]
    .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4" fill="none" stroke="${c1}" stroke-opacity=".35" stroke-width="1.5"/>`).join('');
  const dots = paths.map((_, i) => `<circle class="pbgfx-mv" r="5" fill="${i % 2 ? c2 : c1}" fill-opacity=".8"><animateMotion dur="${durs[i]}s" repeatCount="indefinite" begin="${(i * 0.9).toFixed(1)}s"><mpath href="#pbgfx-p${i}"/></animateMotion></circle>`).join('');
  return `<svg viewBox="0 0 1200 600" preserveAspectRatio="xMidYMid slice" width="100%" height="100%">${lines}${nodes}${dots}</svg>`;
}

/** 幾何学の細い線（円・三角・四角・直線）がゆっくり回り・漂う */
function geometricSvg(c1: string, c2: string): string {
  const s = (k: number) => `stroke="${k % 2 ? c2 : c1}" stroke-opacity=".3" stroke-width="1.2" fill="none"`;
  return `<svg viewBox="0 0 1200 600" preserveAspectRatio="xMidYMid slice" width="100%" height="100%">` +
    `<g class="pbgfx-a"><circle cx="980" cy="140" r="150" ${s(0)}/><circle cx="980" cy="140" r="96" ${s(1)}/></g>` +
    `<g class="pbgfx-b"><polygon points="140,520 300,240 460,520" ${s(1)}/></g>` +
    `<g class="pbgfx-c"><rect x="640" y="380" width="180" height="180" ${s(0)}/></g>` +
    `<g class="pbgfx-d"><line x1="0" y1="80" x2="1200" y2="330" ${s(1)}/><line x1="0" y1="560" x2="1200" y2="250" ${s(0)}/></g>` +
    `</svg>`;
}

/** やわらかい光（ぼかした円）がゆっくり漂う */
function glowSvg(c1: string, c2: string): string {
  return `<svg viewBox="0 0 1200 600" preserveAspectRatio="xMidYMid slice" width="100%" height="100%">` +
    `<defs><filter id="pbgfx-blur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="60"/></filter></defs>` +
    `<g filter="url(#pbgfx-blur)"><circle class="pbgfx-a" cx="300" cy="180" r="170" fill="${c1}" fill-opacity=".22"/>` +
    `<circle class="pbgfx-b" cx="900" cy="420" r="200" fill="${c2}" fill-opacity=".18"/>` +
    `<circle class="pbgfx-c" cx="700" cy="120" r="120" fill="${c1}" fill-opacity=".14"/></g></svg>`;
}

const MOTION_CSS: Record<Exclude<PresentBgMotion, 'none'>, string> = {
  circuit: '',
  geometric:
    '@keyframes pbgfx-spin{to{transform:rotate(360deg)}}@keyframes pbgfx-drift{50%{transform:translate(24px,-18px)}}' +
    '.pbgfx svg g{transform-box:fill-box;transform-origin:center}' +
    '.pbgfx .pbgfx-a{animation:pbgfx-spin 60s linear infinite}.pbgfx .pbgfx-b{animation:pbgfx-drift 14s ease-in-out infinite}' +
    '.pbgfx .pbgfx-c{animation:pbgfx-spin 80s linear infinite reverse}.pbgfx .pbgfx-d{animation:pbgfx-drift 18s ease-in-out infinite reverse}',
  glow:
    '@keyframes pbgfx-float{50%{transform:translate(60px,30px)}}' +
    '.pbgfx svg circle{transform-box:fill-box;transform-origin:center}' +
    '.pbgfx .pbgfx-a{animation:pbgfx-float 16s ease-in-out infinite}.pbgfx .pbgfx-b{animation:pbgfx-float 20s ease-in-out infinite reverse}.pbgfx .pbgfx-c{animation:pbgfx-float 13s ease-in-out infinite}',
};

/** 層の CSS（動きは prefers-reduced-motion: no-preference の中だけ。減らす設定では走る点を隠す） */
export function bgMotionCss(kind: Exclude<PresentBgMotion, 'none'>): string {
  return '.pbgfx-host{isolation:isolate}.pbgfx-rel{position:relative}' +
    // 見出しが多い左側は薄く（文字の後ろで線がうるさくならないように）
    '.pbgfx{position:absolute;inset:0;z-index:-1;pointer-events:none;overflow:hidden;-webkit-mask-image:linear-gradient(90deg,rgba(0,0,0,.25),#000 65%);mask-image:linear-gradient(90deg,rgba(0,0,0,.25),#000 65%)}' +
    '.pbgfx svg{display:block;width:100%;height:100%}' +
    '@media (prefers-reduced-motion: reduce){.pbgfx .pbgfx-mv{display:none}}' +
    `@media (prefers-reduced-motion: no-preference){${MOTION_CSS[kind]}}`;
}

export function bgMotionMarkup(kind: Exclude<PresentBgMotion, 'none'>, colors: readonly string[]): string {
  const c1 = hex(colors[0], '#64748b');
  const c2 = hex(colors[1], c1);
  const svg = kind === 'circuit' ? circuitSvg(c1, c2) : kind === 'geometric' ? geometricSvg(c1, c2) : glowSvg(c1, c2);
  return `<div class="pbgfx" aria-hidden="true">${svg}</div>`;
}

/**
 * 最初の section（header の後・main の中を含む）の先頭に層を入れ、section に pbgfx-host（と位置が無ければ pbgfx-rel）を足す。
 * section が無ければ何もしない（applied: false）
 */
export function applyBgMotion(html: string, kind: PresentBgMotion | undefined, colors: readonly string[]): { html: string; css: string; applied: boolean } {
  if (!kind || kind === 'none') return { html, css: '', applied: false };
  const m = /<section\b([^>]*)>/i.exec(html);
  if (!m) return { html, css: '', applied: false };
  const attrs = m[1];
  const clsM = /\sclass\s*=\s*("([^"]*)"|'([^']*)')/i.exec(attrs);
  const cls = clsM ? (clsM[2] ?? clsM[3] ?? '') : '';
  const positioned = /(?:^|\s)(?:absolute|fixed|sticky|relative)(?:\s|$)/.test(cls);
  const add = `pbgfx-host${positioned ? '' : ' pbgfx-rel'}`;
  const newAttrs = clsM ? attrs.replace(clsM[0], ` class="${`${cls} ${add}`.trim()}"`) : `${attrs} class="${add}"`;
  const open = `<section${newAttrs}>`;
  const out = html.slice(0, m.index) + open + bgMotionMarkup(kind, colors) + html.slice(m.index + m[0].length);
  return { html: out, css: bgMotionCss(kind), applied: true };
}
