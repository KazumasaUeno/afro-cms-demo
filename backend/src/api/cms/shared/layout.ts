// @ts-nocheck -- verbatim copy of already-tested pure code (strictness flags differ: noUncheckedIndexedAccess); do not edit, re-copy from functions/
// COPIED (pure, no Firebase) from functions/src/shared/cms/layout.ts for U3c. Keep in sync until the Firebase side is retired.
// CMS のレイアウト（ST-03/T-08）。{{title}} {{description}} {{content}} {{jsonLd}} を 1 回の走査で置き換え、置換先の文脈に合わせてエスケープする。
// 置換先は 4 つだけ: ①テキストノード（title/description/content）②属性値（二重引用符・属性名が content/alt/title/aria-label のときだけ。title/description のみ。http-equiv 付きの meta は不可）
// ③title・textarea の中身（title/description のみ）④<script type="application/ld+json"> の中（jsonLd のみ）。
// タグは引用符を見ながら HTML 仕様どおりに区切る（属性名・引用符なし・単一引用符・href/on*/srcdoc/style/src/action などは拒否）。
// `<!`（`<!--` コメントと `<!DOCTYPE` を除く）・`<?`・`</` + 非英字・プレースホルダ直前の `<` は拒否。script/style/iframe/xmp/noembed/noframes/noscript/plaintext の中・コメントの中は不可
import { escapeHtml, type RenderedCmsHtml } from './doc.ts';

export const LAYOUT_MAX = 200 * 1024;
type Ctx = 'text' | 'attr' | 'ld' | 'rcdata';
const ALLOWED: Record<Ctx, readonly string[]> = { text: ['title', 'description', 'content'], attr: ['title', 'description'], ld: ['jsonLd'], rcdata: ['title', 'description'] };
const ATTR_NAME_OK: ReadonlySet<string> = new Set(['content', 'alt', 'title', 'aria-label']);
const RAW_TAGS: ReadonlySet<string> = new Set(['script', 'style', 'iframe', 'xmp', 'noembed', 'noframes', 'noscript', 'plaintext']);
const RCDATA_TAGS: ReadonlySet<string> = new Set(['title', 'textarea']);
const PH = /\{\{\s*([A-Za-z]+)\s*\}\}/g;
const WS = /[\t\n\f\r ]/;

interface Hit { start: number; end: number; name: string; ctx: Ctx }
type Scan = { ok: true; hits: Hit[] } | { ok: false; reason: string };
interface Attr { name: string; quote: '"' | "'" | ''; vs: number; ve: number }
interface Tag { name: string; closing: boolean; attrs: Attr[]; end: number }

/** HTML 仕様の開始タグ・終了タグの区切り（引用符を見る）。閉じていなければ null */
function readTag(html: string, start: number): Tag | null {
  const n = html.length;
  let j = start + 1;
  const closing = html[j] === '/';
  if (closing) j++;
  const ns = j;
  while (j < n && !WS.test(html[j]) && html[j] !== '/' && html[j] !== '>') j++;
  const name = html.slice(ns, j).toLowerCase();
  const attrs: Attr[] = [];
  for (;;) {
    while (j < n && (WS.test(html[j]) || html[j] === '/')) j++;
    if (j >= n) return null;
    if (html[j] === '>') return { name, closing, attrs, end: j + 1 };
    const as = j;
    j++;
    while (j < n && !WS.test(html[j]) && html[j] !== '/' && html[j] !== '>' && html[j] !== '=') j++;
    const aname = html.slice(as, j).toLowerCase();
    let k = j;
    while (k < n && WS.test(html[k])) k++;
    if (html[k] !== '=') { attrs.push({ name: aname, quote: '', vs: j, ve: j }); continue; }
    k++;
    while (k < n && WS.test(html[k])) k++;
    if (k >= n) return null;
    const q = html[k];
    if (q === '"' || q === "'") {
      const e = html.indexOf(q, k + 1);
      if (e < 0) return null;
      attrs.push({ name: aname, quote: q, vs: k + 1, ve: e });
      j = e + 1;
    } else {
      let e = k;
      while (e < n && !WS.test(html[e]) && html[e] !== '>') e++;
      attrs.push({ name: aname, quote: '', vs: k, ve: e });
      j = e;
    }
  }
}

/** 置換位置の洗い出し。文脈の外にある {{ }} は拒否 */
function scan(html: string): Scan {
  if (html.length > LAYOUT_MAX) return { ok: false, reason: 'too-large' };
  const hits: Hit[] = [];
  const fail = (reason: string): Scan => ({ ok: false, reason });
  const addIn = (from: number, to: number, ctx: Ctx): string | null => {
    const seg = html.slice(from, to);
    PH.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = PH.exec(seg))) {
      if (!ALLOWED[ctx].includes(m[1])) return `placeholder-${m[1]}-in-${ctx}`;
      const start = from + m.index;
      if ((ctx === 'text' || ctx === 'rcdata') && html[start - 1] === '<') return 'placeholder-after-lt';
      hits.push({ start, end: start + m[0].length, name: m[1], ctx });
    }
    if (seg.replace(PH, '').includes('{{')) return 'broken-placeholder';
    return null;
  };
  const n = html.length;
  let i = 0;
  let textFrom = 0;
  while (i < n) {
    if (html[i] !== '<') { i++; continue; }
    const nx = html[i + 1] ?? '';
    if (html.startsWith('<!--', i)) {
      const head = html.slice(i + 4, i + 6);
      if (head.startsWith('>') || head.startsWith('->')) return fail('bad-comment');
      const e = html.indexOf('-->', i + 4);
      if (e < 0) return fail('unterminated-comment');
      const c = html.slice(i, e + 3);
      if (c.includes('{{')) return fail('placeholder-in-comment');
      if (c.includes('--!>')) return fail('bad-comment');
      const r = addIn(textFrom, i, 'text'); if (r) return fail(r);
      i = textFrom = e + 3;
      continue;
    }
    if (nx === '!' || nx === '?') {
      if (!/^<!doctype[\s>]/i.test(html.slice(i, i + 10))) return fail('bogus-markup');
      const e = html.indexOf('>', i);
      if (e < 0 || html.slice(i, e).includes('{{')) return fail('bad-doctype');
      const r = addIn(textFrom, i, 'text'); if (r) return fail(r);
      i = textFrom = e + 1;
      continue;
    }
    if (nx === '/' ? !/[A-Za-z]/.test(html[i + 2] ?? '') : !/[A-Za-z]/.test(nx)) {
      if (nx === '/') return fail('bad-end-tag');
      i++;
      continue;
    }
    const tag = readTag(html, i);
    if (!tag) return fail('unterminated-tag');
    // svg / math は外来コンテンツ（style・title がタグとして解釈される）。名前空間ごと拒否
    if (tag.name === 'svg' || tag.name === 'math' || /^(svg|math):/.test(tag.name)) return fail('foreign-content');
    const r0 = addIn(textFrom, i, 'text'); if (r0) return fail(r0);
    // 二重引用符の値以外（タグ名・属性名・引用符なし・単一引用符の値）に {{ があれば拒否
    const ranges = tag.attrs.filter((a) => a.quote === '"').map((a) => [a.vs, a.ve] as const).sort((x, y) => y[0] - x[0]);
    let stripped = html.slice(i, tag.end);
    for (const [s, e] of ranges) stripped = stripped.slice(0, s - i) + stripped.slice(e - i);
    if (stripped.includes('{{')) return fail('placeholder-outside-double-quoted-attr');
    if (tag.closing && tag.attrs.some((a) => html.slice(a.vs, a.ve).includes('{{'))) return fail('placeholder-in-end-tag');
    const refresh = tag.name === 'meta' && tag.attrs.some((a) => a.name === 'http-equiv');
    for (const a of tag.attrs) {
      if (a.quote !== '"' || !html.slice(a.vs, a.ve).includes('{{')) continue;
      if (!ATTR_NAME_OK.has(a.name) || refresh) return fail(`placeholder-in-attr-${a.name}`);
      const r = addIn(a.vs, a.ve, 'attr'); if (r) return fail(r);
    }
    i = textFrom = tag.end;
    if (tag.closing || !(RAW_TAGS.has(tag.name) || RCDATA_TAGS.has(tag.name))) continue;
    const rel = tag.name === 'plaintext' ? -1 : html.slice(tag.end).search(new RegExp(`</${tag.name}[\\s/>]`, 'i'));
    const bodyEnd = rel < 0 ? n : tag.end + rel;
    if (html.slice(tag.end, bodyEnd).includes('<')) return fail(`lt-in-${tag.name}-body`);
    const typeAttr = tag.attrs.find((a) => a.name === 'type');
    const isLd = tag.name === 'script' && !tag.attrs.some((a) => a.name === 'src') && !!typeAttr && html.slice(typeAttr.vs, typeAttr.ve).trim().toLowerCase() === 'application/ld+json';
    if (isLd) { const r = addIn(tag.end, bodyEnd, 'ld'); if (r) return fail(r); }
    else if (RCDATA_TAGS.has(tag.name)) { const r = addIn(tag.end, bodyEnd, 'rcdata'); if (r) return fail(r); }
    else if (html.slice(tag.end, bodyEnd).includes('{{')) return fail(`placeholder-in-${tag.name}`);
    i = textFrom = bodyEnd;
  }
  const rl = addIn(textFrom, n, 'text'); if (rl) return fail(rl);
  return { ok: true, hits };
}

export function checkLayout(html: string): { ok: true } | { ok: false; reason: string } {
  if (typeof html !== 'string') return { ok: false, reason: 'type' };
  const s = scan(html);
  return s.ok ? { ok: true } : s;
}

export interface LayoutValues { title: string; description: string; content: RenderedCmsHtml; jsonLd: unknown }

// 制御文字（改行を含む）・双方向制御・ゼロ幅は拒否
const BAD_TEXT = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/;

function jsonLdText(v: unknown): string {
  const s = JSON.stringify(v ?? {});
  return s.replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/** 1 回の走査で置き換える（本文の中の {{ }} は再置換しない） */
export function renderLayout(layout: string, v: LayoutValues): string {
  const s = scan(layout);
  if (!s.ok) throw new Error(`invalid layout: ${s.reason}`);
  for (const k of ['title', 'description'] as const) {
    if (typeof v[k] !== 'string' || BAD_TEXT.test(v[k])) throw new Error(`invalid ${k}`);
  }
  let out = '';
  let pos = 0;
  for (const h of s.hits) {
    out += layout.slice(pos, h.start);
    out += h.name === 'jsonLd' ? jsonLdText(v.jsonLd) : h.name === 'content' ? String(v.content) : escapeHtml(h.name === 'title' ? v.title : v.description);
    pos = h.end;
  }
  return out + layout.slice(pos);
}
