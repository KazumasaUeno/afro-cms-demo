/**
 * Before（今のページ）の HTML の安全化（PRESENT_LIVE_PLAN §7「Malicious HTML」・§8 U2）。依存を増やさない決定的な書き換え（完全な HTML パーサーではない）。
 * 本当の境界は「CSP meta（script を許さない）＋ iframe sandbox=""（U6）」。ここはその手前の多重化:
 * - 消す（中身ごと）: コメント・script（全部）・iframe / frame / frameset / object / applet / noembed / portal
 * - 消す（タグだけ）: embed / param / base / meta http-equiv（refresh・既存 CSP を含む）/ stylesheet 以外の link / https 以外の stylesheet link。noscript はタグだけ外して中身を残す
 * - 属性: on* / srcdoc / formaction / ping を消す。URL の属性はページの URL で絶対化し、http(s)・#・（a の）mailto/tel・（画像の）data:image 以外は消す
 * - CSS（style 要素・style 属性・取り込んだ CSS）: `@import` は消す（site.ts が取った 1 段目だけ opts.imports から中身に置き換える）・expression / behavior / -moz-binding を消す・url() を絶対化（javascript: 等は空に）
 * - site.ts が取った CSS は、その link を <style>（link の media を引き継ぐ）に置き換える（url() は CSS 自身の URL で絶対化済み）
 * - selfContained（Before だけ。0.57.3 §15 決定 C）: 取り込めなかった stylesheet の link は消し、ルートとスクロール演出の「出す前」だけを見せる上書き
 *   （BEFORE_UNHIDE_CSS。opacity / visibility / transform を戻す・display は隠す方向だけ（JS 前提のスライダーの 2 枚目以降）・モーダル / メニュー / ナビ等は除く。演出の目印がある header は戻す）を最後に足す
 * - CSP meta を <head> の最初の子として入れる（PRESENT_BEFORE_CSP）
 * ページの中身はログに出さない（この関数は何も記録しない）
 */
import { decodeEntities } from '../ai/site/extract';

/** Before 用の CSP（§7。Stitch 用から script-src を除いたもの。fetch・フォーム送信・script を許さない） */
export const PRESENT_BEFORE_CSP = "default-src 'none'; style-src 'unsafe-inline' https:; img-src https: data:; font-src https: data:; connect-src 'none'; form-action 'none'";

/** 中身ごと消す要素 */
const DROP_WITH_CONTENT = ['script', 'iframe', 'frame', 'frameset', 'object', 'applet', 'noembed', 'portal'] as const;
/** タグだけ消す要素（DROP_WITH_CONTENT の取り残し・閉じタグも含む） */
const DROP_TAG = new Set<string>([...DROP_WITH_CONTENT, 'embed', 'param', 'base', 'noscript']);
/** URL を値に持つ属性 */
const URL_ATTRS = new Set(['href', 'src', 'action', 'poster', 'background', 'cite', 'longdesc', 'xlink:href', 'data', 'manifest', 'lowsrc', 'dynsrc']);
const SRCSET_ATTRS = new Set(['srcset', 'imagesrcset']);
const DROP_ATTRS = new Set(['srcdoc', 'formaction', 'ping']);
const IMAGE_TAGS = new Set(['img', 'source', 'picture', 'image', 'input', 'video']);

/** タグ 1 つ（属性は "…" / '…' / 引用なし）。imageInventory.ts・afterHtml.ts も使う */
export const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>/g;
const REWRITE_RE = new RegExp(`${TAG_RE.source}|<(?=/?(?:script|iframe|frame|frameset|object|applet|embed|base|meta|link|style|noscript)\\b)`, 'gi');
export const ATTR_RE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

export interface Attr {
  name: string;
  value: string | null;
}

export function parseAttrs(s: string): Attr[] {
  const out: Attr[] = [];
  for (const m of s.matchAll(ATTR_RE)) {
    const raw = m[2] ?? m[3] ?? m[4];
    out.push({ name: m[1].toLowerCase(), value: raw === undefined ? null : decodeEntities(raw) });
  }
  return out;
}

export const escAttr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** スキームの判定用（空白・制御文字を除いて小文字） */
const schemeOf = (v: string): string => {
  const m = /^([a-z][a-z0-9+.-]*):/.exec(v.replace(/[\u0000- \u007f-\u009f]+/g, '').toLowerCase());
  return m ? m[1] : '';
};

/**
 * URL の値を安全な絶対 URL にする（だめなら null）。
 * kind: 'link' は mailto / tel を許す・'image' は data:image を許す
 */
export function safeUrl(value: string, base: URL, kind: 'link' | 'image' | 'other' = 'other'): string | null {
  const v = value.trim();
  if (v === '') return null;
  if (v.startsWith('#')) return v;
  const scheme = schemeOf(v);
  if (scheme === 'data') return kind === 'image' && /^data:image\/(png|jpe?g|gif|webp|avif|svg\+xml)[;,]/i.test(v) ? v : null;
  if (scheme === 'mailto' || scheme === 'tel') return kind === 'link' ? v : null;
  if (scheme !== '' && scheme !== 'http' && scheme !== 'https') return null;
  try {
    const u = new URL(v, base);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

const IMPORT_RE = /^@import\s*(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)|"([^"]*)"|'([^']*)')\s*([^;]*)/i;
/** media の値として通す文字（CSS・HTML の外へ抜けない） */
const SAFE_MEDIA_RE = /^[a-z0-9\s,():.-]*$/i;

/** @import の media（layer・supports は落とす）。だめなら null */
function importMedia(rest: string): string | null {
  const m = rest.replace(/\blayer(\([^)]*\))?/gi, '').replace(/\bsupports\([^)]*\)/gi, '').trim();
  return SAFE_MEDIA_RE.test(m) && parensBalanced(m) ? m : null;
}

/** 括弧の対応が取れているか（閉じない `(` を @media に入れると、その <style> の残りが CSS として壊れる） */
function parensBalanced(v: string): boolean {
  let depth = 0;
  for (const ch of v) {
    if (ch === '(') depth++;
    else if (ch === ')' && --depth < 0) return false;
  }
  return depth === 0;
}

/** @import 1 件（"@import ...;"）→ 絶対 URL（http(s)）と media（だめなら null） */
function parseImport(rule: string, base: URL): { url: string; media: string } | null {
  const m = IMPORT_RE.exec(rule.trim());
  if (!m) return null;
  const raw = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? '').trim();
  const url = raw === '' ? null : safeUrl(raw, base);
  const media = importMedia(m[6] ?? '');
  if (url === null || url.startsWith('#') || media === null) return null;
  return { url, media };
}

/** CSS（コメントを除く）の @import の絶対 URL（http(s) だけ・文書の順・重複なし）。site.ts が 1 段目を取りに行く */
export function cssImportUrls(css: string, base: URL): string[] {
  const out = new Set<string>();
  for (const m of css.replace(/\/\*[\s\S]*?(\*\/|$)/g, '').matchAll(/@import\b[^;]*;?/gi)) {
    const imp = parseImport(m[0], base);
    if (imp) out.add(imp.url);
  }
  return [...out];
}

/**
 * CSS の安全化: @import を消す・危険な構文を消す・url() を base で絶対化。
 * imports（絶対 URL → cleanCss 済みの本文）にある @import だけ、その位置に中身を入れる（media は @media で包む）。
 * 中身は安全化済みなので再処理しない（入れるのは最後。1 段だけ: 中身の @import は中身の cleanCss で消えている）
 */
export function cleanCss(css: string, base: URL, imports?: ReadonlyMap<string, string>): string {
  const inserted: string[] = [];
  return css
    .replace(/\u0000/g, '')
    .replace(/\/\*[\s\S]*?(\*\/|$)/g, '')
    .replace(/@import\b[^;]*;?/gi, (rule: string) => {
      const imp = imports ? parseImport(rule, base) : null;
      const body = imp ? imports?.get(imp.url) : undefined;
      if (!imp || body === undefined) return '';
      inserted.push(imp.media === '' || /^all$/i.test(imp.media) ? body : `@media ${imp.media}{${body}}`);
      return `\u0000I${inserted.length - 1}\u0000`;
    })
    // エスケープで綴った at-rule（@\69mport 等）は丸ごと消す
    .replace(/@\\[^;{]*;?/g, '')
    .replace(/expression\s*\(/gi, 'x(')
    .replace(/(behavior|-moz-binding)\s*:[^;}]*/gi, '')
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi, (_m, a?: string, b?: string, c?: string) => {
      const raw = (a ?? b ?? c ?? '').trim();
      const u = raw === '' ? null : safeUrl(raw, base, 'image');
      return u === null ? 'url()' : `url("${u.replace(/["\\\n\r]/g, (ch) => `\\${ch.charCodeAt(0).toString(16)} `)}")`;
    })
    // <style> の中から抜け出さない
    .replace(/<\//g, '<\\/')
    .replace(/\u0000I(\d+)\u0000/g, (_m, i: string) => inserted[Number(i)]);
}

/** srcset の各 URL を絶対化（だめな候補は捨てる） */
function cleanSrcset(v: string, base: URL): string {
  return v
    .split(',')
    .map((part) => {
      const [url, ...desc] = part.trim().split(/\s+/);
      const u = url ? safeUrl(url, base, 'image') : null;
      return u === null ? null : [u, ...desc].join(' ');
    })
    .filter((x): x is string => x !== null)
    .join(', ');
}

/** コメント・script 等を中身ごと消す（取得する CSS を探す前にも使う） */
function stripDangerousBlocks(html: string): string {
  let h = html.replace(/\u0000/g, '').replace(/<!--[\s\S]*?(-->|$)/g, '');
  for (const name of DROP_WITH_CONTENT) {
    // 閉じタグが無ければ以降を全部消す（安全側）
    h = h.replace(new RegExp(`<${name}\\b[\\s\\S]*?(<\\/${name}\\s*>|$)`, 'gi'), '');
  }
  return h;
}

const relTokens = (attrs: Attr[]) => (attrs.find((a) => a.name === 'rel')?.value ?? '').toLowerCase().split(/\s+/).filter(Boolean);

/** <link rel="stylesheet" href> の URL（ページの URL で解決。http(s) だけ・重複なし・文書の順） */
export function stylesheetHrefs(html: string, base: URL): URL[] {
  const out: URL[] = [];
  const seen = new Set<string>();
  for (const m of stripDangerousBlocks(html).matchAll(TAG_RE)) {
    if (m[1] === '/' || m[2].toLowerCase() !== 'link') continue;
    const attrs = parseAttrs(m[3]);
    if (!relTokens(attrs).includes('stylesheet')) continue;
    const href = attrs.find((a) => a.name === 'href')?.value;
    const abs = href ? safeUrl(href, base) : null;
    if (abs === null || abs.startsWith('#') || seen.has(abs)) continue;
    seen.add(abs);
    out.push(new URL(abs));
  }
  return out;
}

export interface SanitizeBeforeOptions {
  /** 最終のページの URL（相対 URL の基準） */
  baseUrl: URL;
  /** 取り込んだ CSS（絶対 URL → cleanCss 済みの本文）。該当する link を <style> に置き換える */
  stylesheets?: ReadonlyMap<string, string>;
  /** <style> 要素の @import の中身（絶対 URL → cleanCss 済みの本文。1 段だけ） */
  imports?: ReadonlyMap<string, string>;
  /** Before（site.ts）: 取り込めなかった stylesheet の link を消し、BEFORE_UNHIDE_CSS を最後に足す。Stitch の HTML では使わない */
  selfContained?: boolean;
  /** 0.69.0: 消す属性名（小文字）。サーバーだけが付ける印（data-i2h-crop 等）をモデル・外部の HTML から入れさせない */
  dropAttrs?: ReadonlySet<string>;
}

/**
 * スクロール・読み込みで出す演出の「出す前」とみなす目印（BEFORE_UNHIDE_CSS の 4 つ目の規則）。
 * 属性: AOS（data-aos）・sal.js（data-sal）・data-inview。クラス: WOW.js（wow）・class の中の fadein / fade-in / fade_in / fadeup / fade-up /
 * inview / in-view / js-fade、および js- と anim の両方を含むもの（aigran の js-mvAnimTarget2 等）。属性の値は大文字小文字を区別しない（i）
 */
export const BEFORE_REVEAL_SELECTORS = [
  '[data-aos]', '[data-sal]', '[data-inview]', '.wow',
  '[class*="fadein" i]', '[class*="fade-in" i]', '[class*="fade_in" i]', '[class*="fadeup" i]', '[class*="fade-up" i]',
  '[class*="inview" i]', '[class*="in-view" i]', '[class*="js-fade" i]', '[class*="js-"][class*="anim" i]',
] as const;
/**
 * 演出の目印があっても見せないもの（モーダル・メニュー・ドロワー・ダイアログ・ナビ・ポップアップ・覆い）。aria-hidden は除かない（飾りの絵に付くことが多い）。
 * display は上書きしないので、display:none のもの（aigran の nav#spnavi.c-navi 等）はここに無くても隠れたまま
 */
export const BEFORE_REVEAL_EXCLUDE = [
  'nav', 'dialog', '[role="dialog"]', '[role="alertdialog"]', '[role="menu"]', '[aria-modal]',
  '[class*="modal" i]', '[class*="menu" i]', '[class*="drawer" i]', '[class*="dialog" i]', '[class*="nav" i]',
  '[class*="popup" i]', '[class*="overlay" i]', '[class*="offcanvas" i]', '[class*="dropdown" i]', '[class*="tooltip" i]',
  '[id*="modal" i]', '[id*="menu" i]', '[id*="drawer" i]', '[id*="nav" i]',
  // 読み込み中の表示（anim を含んでも出さない）
  '[class*="loading" i]', '[class*="loader" i]', '[class*="spinner" i]', '[id*="loading" i]', '[id*="loader" i]',
] as const;

/**
 * JS で初期化するスライダーの入れ物（初期化前は全スライドが縦に積まれ、後ろの要素を大きく押し下げる。aigran の #kv-slider は 5 枚 × 約 1000px）。
 * Before では最初の 1 枚だけを残し、残りは display:none（隠す方向だけ。見せる方向には display を変えない）。最初の 1 枚の画像は入れ物の幅に収める
 */
export const BEFORE_SLIDER_CONTAINERS = [
  // ライブラリ固有の入れ物と、id が slider で終わるもの（aigran の #kv-slider）だけ。class の slider / slides は静的な一覧にも使われるので対象にしない（code-review Minor）。
  // .slick-slider は初期化後の HTML だと最初の子が矢印になるので入れない
  '.swiper-wrapper', '.slick-track', '.splide__list', '.glide__slides', '.flickity-slider', '[id$="slider" i]',
] as const;

/**
 * Before のルートと演出の「出す前」だけを見せる上書き（0.57.3）。JS で「読み込み後に見せる」ページ（body の opacity:0、body::before の白い幕など）は
 * script を消すと何も見えない。html / body と、よくある最上位の包み（body 直下の #container 等）だけ visibility も戻す。
 * header / main は opacity だけ（親が隠れていれば見えないまま）。
 * スクロール・読み込みの演出（BEFORE_REVEAL_SELECTORS。aigran の .js-mvAnimTarget2 = translateY(-100px) の header、opacity:0 の kv-catch 等）は
 * opacity・visibility・transform を戻す（BEFORE_REVEAL_EXCLUDE は除く）。見せる規則は display を変えない（display:none のものは隠れたまま）。display を変えるのはスライダーの 2 枚目以降を隠す規則だけ
 */
export const BEFORE_UNHIDE_CSS =
  'html,body,body>#container,body>#wrapper,body>#wrap,body>#page,body>#app,body>#root,body>#__next,body>.wrapper,body>.wrap,body>.container{opacity:1!important;visibility:visible!important}' +
  'body::before,body::after{content:none!important}' +
  'header,main,[role="banner"],[role="main"]{opacity:1!important}' +
  `:is(${BEFORE_REVEAL_SELECTORS.join(',')})${BEFORE_REVEAL_EXCLUDE.map((x) => `:not(${x})`).join('')}{opacity:1!important;visibility:visible!important;transform:none!important}` +
  // ページの header（バナー）は、class に menu / nav 等を含んでいても演出の目印があれば戻す（aigran の header.l-header.js-mvAnimTarget2.FloatMenu）。ドロワーは header 要素ではない
  `:is(header,[role="banner"]):is(${BEFORE_REVEAL_SELECTORS.join(',')}){opacity:1!important;visibility:visible!important;transform:none!important}` +
  // 0.57.4: class に anim を含むもの全般（aigran の求人一覧の中身 .c-contentAnim）は opacity だけ戻す。位置（transform）と visibility は触らない
  // （中央寄せの translate・操作で出す要素を崩さない。code-review Minor 1）。EXCLUDE（モーダル・メニュー・読み込み中など）は除く
  `[class*="anim" i]${BEFORE_REVEAL_EXCLUDE.map((x) => `:not(${x})`).join('')}{opacity:1!important}` +
  `:is(${BEFORE_SLIDER_CONTAINERS.join(',')})>:not(:first-child){display:none!important}` +
  `:is(${BEFORE_SLIDER_CONTAINERS.join(',')})>:first-child img{max-width:100%!important;height:auto!important}`;

/** <style> 要素の @import の絶対 URL（コメント・script を除いた後。文書の順・重複なし） */
export function styleImportUrls(html: string, base: URL): string[] {
  const out = new Set<string>();
  for (const m of stripDangerousBlocks(html).matchAll(/<style\b[^>]*>([\s\S]*?)(<\/style\s*>|$)/gi)) {
    for (const u of cssImportUrls(m[1], base)) out.add(u);
  }
  return [...out];
}

function rewriteTag(close: string, rawName: string, attrStr: string, selfClose: string, opts: SanitizeBeforeOptions): string {
  const name = rawName.toLowerCase();
  if (DROP_TAG.has(name)) return '';
  if (close === '/') return `</${name}>`;
  const base = opts.baseUrl;
  const attrs = parseAttrs(attrStr);
  if (name === 'meta' && attrs.some((a) => a.name === 'http-equiv')) return '';
  if (name === 'link') {
    if (!relTokens(attrs).includes('stylesheet')) return '';
    const href = attrs.find((a) => a.name === 'href')?.value;
    const abs = href ? safeUrl(href, base) : null;
    if (abs !== null && opts.stylesheets?.has(abs)) {
      const media = (attrs.find((a) => a.name === 'media')?.value ?? '').trim();
      const keepMedia = media !== '' && !/^all$/i.test(media) && SAFE_MEDIA_RE.test(media);
      return `<style${keepMedia ? ` media="${escAttr(media)}"` : ''}>${opts.stylesheets.get(abs)}</style>`;
    }
    // 取り込まなかった CSS: Before（selfContained）では消す。それ以外は https の絶対 URL のときだけ残す（CSP の style-src https: と同じ）
    if (opts.selfContained || abs === null || !abs.startsWith('https:')) return '';
    return `<link rel="stylesheet" href="${escAttr(abs)}">`;
  }
  // 遅延読み込みの画像: src が無い・data: のとき data-src を src に昇格（見た目を近づけるだけ）
  if (name === 'img') {
    const src = attrs.find((a) => a.name === 'src');
    const lazy = attrs.find((a) => a.name === 'data-src' || a.name === 'data-lazy-src' || a.name === 'data-original');
    if (lazy?.value && (!src || !src.value || /^\s*data:/i.test(src.value))) {
      if (src) src.value = lazy.value;
      else attrs.push({ name: 'src', value: lazy.value });
    }
  }
  const kept: string[] = [];
  const seen = new Set<string>();
  for (const a of attrs) {
    if (seen.has(a.name)) continue;
    seen.add(a.name);
    if (a.name.startsWith('on') || DROP_ATTRS.has(a.name) || opts.dropAttrs?.has(a.name) || !/^[a-z_:][a-z0-9_:.-]*$/.test(a.name)) continue;
    if (a.value === null) {
      kept.push(a.name);
      continue;
    }
    let v: string | null = a.value;
    if (URL_ATTRS.has(a.name)) v = safeUrl(v, base, name === 'a' || name === 'area' ? 'link' : IMAGE_TAGS.has(name) && a.name === 'src' ? 'image' : 'other');
    else if (SRCSET_ATTRS.has(a.name)) v = cleanSrcset(v, base);
    else if (a.name === 'style') v = cleanCss(v, base);
    else if (/^\s*(javascript|vbscript)\s*:/i.test(v.replace(/[\u0000- ]+/g, ''))) v = null;
    if (v === null) continue;
    kept.push(`${a.name}="${escAttr(v)}"`);
  }
  return `<${name}${kept.length ? ' ' + kept.join(' ') : ''}${selfClose ? ' /' : ''}>`;
}

/** CSP meta を <head> の最初の子として入れる（<head> が無ければ作る） */
export function injectCspMeta(html: string, csp: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${escAttr(csp)}">`;
  const head = /<head\b[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + meta + html.slice(head.index + head[0].length);
  const root = /<html\b[^>]*>/i.exec(html);
  if (root) return html.slice(0, root.index + root[0].length) + `<head>${meta}</head>` + html.slice(root.index + root[0].length);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) return doctype[0] + `<head>${meta}</head>` + html.slice(doctype[0].length);
  return `<head>${meta}</head>` + html;
}

// ---------------------------------------------------------------------------
// Before の画像の埋め込み（PRESENT_LIVE_PLAN §15 決定 C。0.57.3 で「外部の参照を 1 つも残さない」へ）
// live の画面は meta CSP（img-src 'self' data: blob:）を持ち、srcdoc の iframe はそれを継承する。外部の画像・CSS・フォントは読まれないので、
// site.ts がサーバーで取得して data: に置き換える。置き換えられなかった外部の参照（http/https）は消す（壊れた画像・CSP 違反を出さない）。
// 対象: <img src> と CSS の url()（<style> と style 属性。cleanCss の出力の形 url("...")）。
// 消す: @font-face（フォントは埋め込まない）・フォントの url()・srcset・<img> 以外の src・a / area 以外の href（link・svg の image / use を含む）・poster・background 属性
// ---------------------------------------------------------------------------

/**
 * 埋め込む画像の上限（0.57.3: 最大 20 枚・<img> 1 枚 300 KB・CSS の背景 1 枚 150 KB・合計 4 MB。SVG は PNG にしてから、写真は縮めてから数える）。
 * fetchMaxBytes は受け取る 1 枚の上限（これを超える画像は取らない。maxBytes / cssMaxBytes を超えたものは site.ts が shrink.ts で縮める）
 */
export const BEFORE_IMAGE_LIMITS = { maxImages: 20, maxBytes: 300 * 1024, cssMaxBytes: 150 * 1024, totalBytes: 4 * 1024 * 1024, fetchMaxBytes: 5 * 1024 * 1024 } as const;

const isHttpUrl = (v: string): boolean => /^https?:\/\//i.test(v.trim());
const CSS_URL_RE = /url\(\s*"([^"]*)"\s*\)/g;
export const STYLE_BLOCK_RE = /(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>|$)/gi;
/** @font-face の塊（中に {} を持たない） */
const FONT_FACE_RE = /@font-face\s*\{[^}]*\}?/gi;
const FONT_URL_RE = /\.(woff2?|ttf|otf|eot)(?:[?#]|$)/i;
/** ロゴらしさ（src・alt・class・id のどれか） */
export const LOGO_RE = /logo|ロゴ/i;

type ImageRef = 'img' | 'css';
interface ImageCtx {
  /** ロゴらしい（<img> の src / alt / class / id、CSS の URL） */
  logo: boolean;
  /** 最初の <header>…</header> の中の <img> */
  inHeader: boolean;
}
type OnUrl = (url: string, ref: ImageRef, ctx: ImageCtx) => string | null;

/** CSS: @font-face を消し、url("http...") を置き換える（null なら url()。フォントの URL は常に url()） */
function mapCssUrls(css: string, onUrl: OnUrl): string {
  return css.replace(FONT_FACE_RE, '').replace(CSS_URL_RE, (m, u: string) => {
    if (!isHttpUrl(u)) return m;
    if (FONT_URL_RE.test(u)) return 'url()';
    const r = onUrl(u, 'css', { logo: LOGO_RE.test(u), inHeader: false });
    return r === null ? 'url()' : `url("${r}")`;
  });
}

/** 安全化済みの HTML の外部の参照を書き換える（onUrl が null を返した画像は消す）。安全化の出力（属性は "..." で escAttr 済み）を前提にする */
function mapBeforeImages(html: string, onUrl: OnUrl): string {
  const styles: string[] = [];
  let h = html.replace(STYLE_BLOCK_RE, (_m, open: string, css: string, close: string) => {
    styles.push(`${open}${mapCssUrls(css, onUrl)}${close}`);
    return `\u0000S${styles.length - 1}\u0000`;
  });
  const header = /<header\b[\s\S]*?(<\/header\s*>|$)/i.exec(h);
  const inHeader = (at: number) => header !== null && at >= header.index && at < header.index + header[0].length;
  h = h.replace(TAG_RE, (m, close: string, rawName: string, attrStr: string, selfClose: string, offset: number) => {
    if (close === '/' || attrStr === '') return m;
    const name = rawName.toLowerCase();
    const attrs = parseAttrs(attrStr);
    const ctx: ImageCtx = {
      logo: attrs.some((a) => (a.name === 'src' || a.name === 'alt' || a.name === 'class' || a.name === 'id') && a.value !== null && LOGO_RE.test(a.value)),
      inHeader: inHeader(offset),
    };
    let changed = false;
    const kept: string[] = [];
    for (const a of attrs) {
      let v = a.value;
      if (v !== null) {
        if (SRCSET_ATTRS.has(a.name)) v = null;
        else if (a.name === 'src' && isHttpUrl(v)) v = name === 'img' ? onUrl(v, 'img', ctx) : null;
        else if ((a.name === 'poster' || a.name === 'background' || a.name === 'href' || a.name === 'xlink:href') && name !== 'a' && name !== 'area' && isHttpUrl(v)) v = null;
        else if (a.name === 'style') v = mapCssUrls(v, onUrl);
        if (v !== a.value) changed = true;
        if (v === null) continue;
        kept.push(`${a.name}="${escAttr(v)}"`);
      } else {
        kept.push(a.name);
      }
    }
    if (!changed) return m;
    return `<${name}${kept.length ? ' ' + kept.join(' ') : ''}${selfClose ? ' /' : ''}>`;
  });
  return h.replace(/\u0000S(\d+)\u0000/g, (_m, i: string) => styles[Number(i)]);
}

export interface BeforeImageCandidate {
  url: string;
  /** img: <img> の画像（1 枚 maxBytes まで）・css: CSS の背景（1 枚 cssMaxBytes まで） */
  ref: ImageRef;
}

/**
 * 埋め込みの候補（外部の画像の URL。重複なし）。優先の順: ロゴらしい <img> → 最初の <header> の中の <img> → ほかの <img>（文書の順）
 * → ロゴらしい CSS の背景 → ほかの CSS の背景。同じ URL が <img> と CSS の両方にあれば <img> として数える
 */
export function beforeImageCandidates(safeHtml: string): BeforeImageCandidate[] {
  const found: { url: string; ref: ImageRef; rank: number; order: number }[] = [];
  mapBeforeImages(safeHtml, (u, ref, ctx) => {
    const rank = ref === 'img' ? (ctx.logo ? 0 : ctx.inHeader ? 1 : 2) : ctx.logo ? 3 : 4;
    found.push({ url: u, ref, rank, order: found.length });
    return u;
  });
  found.sort((a, b) => a.rank - b.rank || a.order - b.order);
  const seen = new Set<string>();
  const out: BeforeImageCandidate[] = [];
  for (const f of found) {
    if (seen.has(f.url)) continue;
    seen.add(f.url);
    out.push({ url: f.url, ref: f.ref });
  }
  return out;
}

/** 候補の URL だけ（beforeImageCandidates の順） */
export function beforeImageUrls(safeHtml: string): string[] {
  return beforeImageCandidates(safeHtml).map((c) => c.url);
}

/** 取得できた画像（URL → data: URL）に置き換え、それ以外の外部の参照を消す（純粋関数） */
export function inlineBeforeImages(safeHtml: string, images: ReadonlyMap<string, string>): string {
  return mapBeforeImages(safeHtml, (u) => images.get(u) ?? null);
}

/** 外部（http/https・プロトコル相対）の参照の数（src / href（a・area 以外）/ srcset / poster / background / CSS の url() / @import）。Before の検査とテスト用 */
export function remoteRefCount(html: string): number {
  let n = 0;
  for (const m of html.matchAll(TAG_RE)) {
    if (m[1] === '/') continue;
    const name = m[2].toLowerCase();
    for (const a of parseAttrs(m[3])) {
      if (a.value === null) continue;
      const v = a.value.trim();
      const remote = /^(https?:)?\/\//i.test(v);
      if (SRCSET_ATTRS.has(a.name) && /(^|,)\s*(https?:)?\/\//i.test(v)) n++;
      else if ((a.name === 'src' || a.name === 'poster' || a.name === 'background' || a.name === 'xlink:href') && remote) n++;
      else if (a.name === 'href' && name !== 'a' && name !== 'area' && remote) n++;
      else if (a.name === 'style' && /url\(\s*["']?\s*(https?:)?\/\//i.test(v)) n++;
    }
  }
  for (const m of html.matchAll(STYLE_BLOCK_RE)) {
    n += (m[2].match(/url\(\s*["']?\s*(https?:)?\/\//gi) ?? []).length;
    n += (m[2].match(/@import\b/gi) ?? []).length;
  }
  return n;
}

/** Before の HTML を安全化して CSP meta を入れる（純粋関数） */
export function sanitizeBeforeHtml(html: string, opts: SanitizeBeforeOptions): string {
  let h = stripDangerousBlocks(html);
  // style 要素の中身は先に退避して CSS として掃除する（タグの書き換えに巻き込まない）
  const styles: string[] = [];
  h = h.replace(/<style\b[^>]*>([\s\S]*?)(<\/style\s*>|$)/gi, (_m, css: string) => {
    styles.push(cleanCss(css, opts.baseUrl, opts.imports));
    return `\u0000S${styles.length - 1}\u0000`;
  });
  // 正しい形のタグは書き換え、形の壊れた危険なタグの始まり（引用符の閉じない <meta 等）は &lt; にする（同じ位置では前者が優先）
  h = h.replace(REWRITE_RE, (_m, close: string | undefined, name: string | undefined, attrs: string | undefined, self: string | undefined) =>
    name === undefined ? '&lt;' : rewriteTag(close ?? '', name, attrs ?? '', self ?? '', opts),
  );
  h = h.replace(/\u0000S(\d+)\u0000/g, (_m, i: string) => `<style>${styles[Number(i)]}</style>`);
  // 最後の <style> にして、ページの同じ詳細度の !important より後に効かせる
  if (opts.selfContained) h += `<style>${BEFORE_UNHIDE_CSS}</style>`;
  return injectCspMeta(h, PRESENT_BEFORE_CSP);
}
