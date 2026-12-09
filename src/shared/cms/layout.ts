// CMS のレイアウト（ST-03）。{{title}} {{description}} {{content}} {{jsonLd}} を 1 回の走査で置き換え、置換先の文脈に合わせてエスケープする。
// 置換は要素の中身（text）と二重引用符の属性値（attr）だけ。script / style / コメント / 引用符なし・単一引用符の属性は拒否。
// jsonLd は <script type="application/ld+json"> の中だけ
import { escapeHtml } from './doc';

export const LAYOUT_MAX = 200 * 1024;
type Ctx = 'text' | 'attr' | 'ld';
const ALLOWED: Record<Ctx, readonly string[]> = { text: ['title', 'description', 'content'], attr: ['title', 'description'], ld: ['jsonLd'] };
const PH = /\{\{\s*([A-Za-z]+)\s*\}\}/g;

interface Hit { start: number; end: number; name: string; ctx: Ctx }
type Scan = { ok: true; hits: Hit[] } | { ok: false; reason: string };

/** 置換位置の洗い出し。文脈の外にある {{ }} は拒否 */
function scan(html: string): Scan {
  if (html.length > LAYOUT_MAX) return { ok: false, reason: 'too-large' };
  const hits: Hit[] = [];
  const addIn = (from: number, to: number, ctx: Ctx): string | null => {
    const seg = html.slice(from, to);
    PH.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = PH.exec(seg))) {
      if (!ALLOWED[ctx].includes(m[1])) return `placeholder-${m[1]}-in-${ctx}`;
      hits.push({ start: from + m.index, end: from + m.index + m[0].length, name: m[1], ctx });
    }
    const rest = seg.replace(PH, '');
    if (rest.includes('{{')) return 'broken-placeholder';
    return null;
  };
  let i = 0;
  let textFrom = 0;
  while (i < html.length) {
    if (html[i] !== '<') { i++; continue; }
    if (html.startsWith('<!--', i)) {
      const e = html.indexOf('-->', i + 4);
      const end = e < 0 ? html.length : e + 3;
      if (html.slice(i, end).includes('{{')) return { ok: false, reason: 'placeholder-in-comment' };
      const r = addIn(textFrom, i, 'text'); if (r) return { ok: false, reason: r };
      i = textFrom = end;
      continue;
    }
    if (!/[A-Za-z/!?]/.test(html[i + 1] ?? '')) { i++; continue; }
    // タグ: 引用符を見ながら終端を探す
    const tagStart = i;
    let j = i + 1;
    let q: string | null = null;
    while (j < html.length) {
      const c = html[j];
      if (q) { if (c === q) q = null; } else if (c === '"' || c === "'") q = c; else if (c === '>') break;
      j++;
    }
    const tagEnd = Math.min(j + 1, html.length);
    const tag = html.slice(tagStart, tagEnd);
    const r0 = addIn(textFrom, tagStart, 'text'); if (r0) return { ok: false, reason: r0 };
    // 二重引用符の値だけ置換先にできる。値を除いた残りに {{ があれば拒否（名前・引用符なし・単一引用符）
    const valRe = /=\s*"([^"]*)"/g;
    let stripped = tag;
    let m: RegExpExecArray | null;
    const attrRanges: [number, number][] = [];
    while ((m = valRe.exec(tag))) {
      const vs = tagStart + m.index + m[0].indexOf('"') + 1;
      attrRanges.push([vs, vs + m[1].length]);
    }
    for (let k = attrRanges.length - 1; k >= 0; k--) stripped = stripped.slice(0, attrRanges[k][0] - tagStart) + stripped.slice(attrRanges[k][1] - tagStart);
    if (stripped.includes('{{')) return { ok: false, reason: 'placeholder-outside-double-quoted-attr' };
    const name = (/^<\s*([A-Za-z][A-Za-z0-9-]*)/.exec(tag)?.[1] ?? '').toLowerCase();
    const isLd = name === 'script' && /\btype\s*=\s*"application\/ld\+json"/i.test(tag);
    const isRaw = (name === 'script' || name === 'style') && !tag.startsWith('</');
    if (isRaw && tag.endsWith('>')) {
      const closeRe = new RegExp(`</${name}[\\s>]`, 'i');
      const rel = html.slice(tagEnd).search(closeRe);
      const bodyEnd = rel < 0 ? html.length : tagEnd + rel;
      for (const [s, e] of attrRanges) { const r = addIn(s, e, 'attr'); if (r) return { ok: false, reason: r }; }
      const body = html.slice(tagEnd, bodyEnd);
      if (isLd) { const r = addIn(tagEnd, bodyEnd, 'ld'); if (r) return { ok: false, reason: r }; }
      else if (body.includes('{{')) return { ok: false, reason: `placeholder-in-${name}` };
      i = textFrom = bodyEnd;
      continue;
    }
    for (const [s, e] of attrRanges) { const r = addIn(s, e, 'attr'); if (r) return { ok: false, reason: r }; }
    i = textFrom = tagEnd;
  }
  const rl = addIn(textFrom, html.length, 'text'); if (rl) return { ok: false, reason: rl };
  return { ok: true, hits };
}

export function checkLayout(html: string): { ok: true } | { ok: false; reason: string } {
  if (typeof html !== 'string') return { ok: false, reason: 'type' };
  const s = scan(html);
  return s.ok ? { ok: true } : s;
}

export interface LayoutValues { title: string; description: string; content: string; jsonLd: unknown }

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
    out += h.name === 'jsonLd' ? jsonLdText(v.jsonLd) : h.name === 'content' ? String(v.content ?? '') : escapeHtml(h.name === 'title' ? v.title : v.description);
    pos = h.end;
  }
  return out + layout.slice(pos);
}
