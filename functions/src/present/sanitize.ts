/**
 * Before（今のページ）の HTML の安全化（PRESENT_LIVE_PLAN §7「Malicious HTML」・§8 U2）。依存を増やさない決定的な書き換え（完全な HTML パーサーではない）。
 * 本当の境界は「CSP meta（script を許さない）＋ iframe sandbox=""（U6）」。ここはその手前の多重化:
 * - 消す（中身ごと）: コメント・script（全部）・iframe / frame / frameset / object / applet / noembed / portal
 * - 消す（タグだけ）: embed / param / base / meta http-equiv（refresh・既存 CSP を含む）/ stylesheet 以外の link / https 以外の stylesheet link。noscript はタグだけ外して中身を残す
 * - 属性: on* / srcdoc / formaction / ping を消す。URL の属性はページの URL で絶対化し、http(s)・#・（a の）mailto/tel・（画像の）data:image 以外は消す
 * - CSS（style 要素・style 属性・取り込んだ CSS）: `@import` を消す（追わない）・expression / behavior / -moz-binding を消す・url() を絶対化（javascript: 等は空に）
 * - 同じホストから取った CSS（site.ts）は、その link を <style> に置き換える（url() は CSS 自身の URL で絶対化済み）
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

const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>/g;
const REWRITE_RE = new RegExp(`${TAG_RE.source}|<(?=/?(?:script|iframe|frame|frameset|object|applet|embed|base|meta|link|style|noscript)\\b)`, 'gi');
const ATTR_RE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

interface Attr {
  name: string;
  value: string | null;
}

function parseAttrs(s: string): Attr[] {
  const out: Attr[] = [];
  for (const m of s.matchAll(ATTR_RE)) {
    const raw = m[2] ?? m[3] ?? m[4];
    out.push({ name: m[1].toLowerCase(), value: raw === undefined ? null : decodeEntities(raw) });
  }
  return out;
}

const escAttr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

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

/** CSS の安全化: @import を消す（追わない）・危険な構文を消す・url() を base で絶対化 */
export function cleanCss(css: string, base: URL): string {
  return css
    .replace(/\u0000/g, '')
    .replace(/\/\*[\s\S]*?(\*\/|$)/g, '')
    .replace(/@import\b[^;]*;?/gi, '')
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
    .replace(/<\//g, '<\\/');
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
    if (abs !== null && opts.stylesheets?.has(abs)) return `<style>${opts.stylesheets.get(abs)}</style>`;
    // 取り込まなかった CSS は https の絶対 URL のときだけ残す（CSP の style-src https: と同じ）
    if (abs === null || !abs.startsWith('https:')) return '';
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
    if (a.name.startsWith('on') || DROP_ATTRS.has(a.name) || !/^[a-z_:][a-z0-9_:.-]*$/.test(a.name)) continue;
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
// Before の画像の埋め込み（PRESENT_LIVE_PLAN §15 決定 C）
// live の画面は meta CSP（img-src 'self' data: blob:）を持ち、srcdoc の iframe はそれを継承する。外部の画像は表示されないので、
// site.ts がサーバーで取得して data: に置き換える。置き換えられなかった外部の画像（http/https）の参照は消す（壊れた画像・CSP 違反を出さない）。
// 対象: <img src> と CSS の url()（<style> と style 属性。cleanCss の出力の形 url("...")）。srcset・poster・background 属性・svg の href は消す
// ---------------------------------------------------------------------------

/** 埋め込む画像の上限（§15: 最大 10 枚・1 枚 300 KB・合計 2 MB） */
export const BEFORE_IMAGE_LIMITS = { maxImages: 10, maxBytes: 300 * 1024, totalBytes: 2 * 1024 * 1024 } as const;

const isHttpUrl = (v: string): boolean => /^https?:\/\//i.test(v.trim());
const CSS_URL_RE = /url\(\s*"([^"]*)"\s*\)/g;
const STYLE_BLOCK_RE = /(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>|$)/gi;

type ImageRef = 'img' | 'css';

/** CSS の url("http...") を置き換える（null なら url()） */
function mapCssUrls(css: string, onUrl: (url: string, ref: ImageRef) => string | null): string {
  return css.replace(CSS_URL_RE, (m, u: string) => {
    if (!isHttpUrl(u)) return m;
    const r = onUrl(u, 'css');
    return r === null ? 'url()' : `url("${r}")`;
  });
}

/** 安全化済みの HTML の画像の参照を書き換える（onUrl が null を返した外部の画像は消す）。安全化の出力（属性は "..." で escAttr 済み）を前提にする */
function mapBeforeImages(html: string, onUrl: (url: string, ref: ImageRef) => string | null): string {
  const styles: string[] = [];
  let h = html.replace(STYLE_BLOCK_RE, (_m, open: string, css: string, close: string) => {
    styles.push(`${open}${mapCssUrls(css, onUrl)}${close}`);
    return `\u0000S${styles.length - 1}\u0000`;
  });
  h = h.replace(TAG_RE, (m, close: string, rawName: string, attrStr: string, selfClose: string) => {
    if (close === '/' || attrStr === '') return m;
    const name = rawName.toLowerCase();
    const attrs = parseAttrs(attrStr);
    let changed = false;
    const kept: string[] = [];
    for (const a of attrs) {
      let v = a.value;
      if (v !== null) {
        if (SRCSET_ATTRS.has(a.name)) v = null;
        else if (a.name === 'src' && IMAGE_TAGS.has(name) && isHttpUrl(v)) v = name === 'img' ? onUrl(v, 'img') : null;
        else if ((a.name === 'poster' || a.name === 'background' || a.name === 'href' || a.name === 'xlink:href') && name !== 'a' && name !== 'area' && name !== 'link' && isHttpUrl(v)) v = null;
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

/** 埋め込みの候補（外部の画像の URL）。<img> を文書の順に先、CSS の url() を後。重複なし */
export function beforeImageUrls(safeHtml: string): string[] {
  const img: string[] = [];
  const css: string[] = [];
  mapBeforeImages(safeHtml, (u, ref) => {
    (ref === 'img' ? img : css).push(u);
    return u;
  });
  return [...new Set([...img, ...css])];
}

/** 取得できた画像（URL → data: URL）に置き換え、それ以外の外部の画像の参照を消す（純粋関数） */
export function inlineBeforeImages(safeHtml: string, images: ReadonlyMap<string, string>): string {
  return mapBeforeImages(safeHtml, (u) => images.get(u) ?? null);
}

/** Before の HTML を安全化して CSP meta を入れる（純粋関数） */
export function sanitizeBeforeHtml(html: string, opts: SanitizeBeforeOptions): string {
  let h = stripDangerousBlocks(html);
  // style 要素の中身は先に退避して CSS として掃除する（タグの書き換えに巻き込まない）
  const styles: string[] = [];
  h = h.replace(/<style\b[^>]*>([\s\S]*?)(<\/style\s*>|$)/gi, (_m, css: string) => {
    styles.push(cleanCss(css, opts.baseUrl));
    return `\u0000S${styles.length - 1}\u0000`;
  });
  // 正しい形のタグは書き換え、形の壊れた危険なタグの始まり（引用符の閉じない <meta 等）は &lt; にする（同じ位置では前者が優先）
  h = h.replace(REWRITE_RE, (_m, close: string | undefined, name: string | undefined, attrs: string | undefined, self: string | undefined) =>
    name === undefined ? '&lt;' : rewriteTag(close ?? '', name, attrs ?? '', self ?? '', opts),
  );
  h = h.replace(/\u0000S(\d+)\u0000/g, (_m, i: string) => `<style>${styles[Number(i)]}</style>`);
  return injectCspMeta(h, PRESENT_BEFORE_CSP);
}
