// @ts-nocheck -- verbatim copy of already-tested pure code (strictness flags differ: noUncheckedIndexedAccess); do not edit, re-copy from functions/
// COPIED (pure, no Firebase) from functions/src/shared/cms/doc.ts for U3c. Keep in sync until the Firebase side is retired.
// CMS 本文（Tiptap JSON）の許可リスト検査と HTML 化（T-07・AC-O13・ST-10）。許可に無いノード・マーク・属性・画像 URL は invalid
export type CmsValidation = { ok: true } | { ok: false; path: string; reason: string };
export interface CmsRenderOptions { assetUrl: (assetId: string) => string }

const MAX_DEPTH = 20;
const MAX_NODES = 5000;
const MAX_TEXT = 100000;
const MAX_MARKS = 8; // 1 つの text ノードに付けられるマーク数（入れ子の <strong><em>… の爆発を防ぐ）
const ASSET_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** ノードごとの許可属性 */
const NODE_ATTRS: Record<string, readonly string[]> = {
  doc: [], paragraph: [], heading: ['level'], text: [], bulletList: [], orderedList: [], listItem: [], blockquote: [], hardBreak: [], horizontalRule: [], image: ['assetId', 'alt'],
};
const MARK_ATTRS: Record<string, readonly string[]> = { bold: [], italic: [], code: [], link: ['href'] };

/** リンクは new URL() で解析し http/https だけ。正規化した href を返す（不可は null）。ST-10 */
export function normalizeLinkHref(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length < 1 || raw.length > 2048) return null;
  if (/[\s\\\u0000-\u001f\u007f]/.test(raw)) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password || !u.hostname) return null;
  return u.href;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function validateCmsDoc(doc: unknown): CmsValidation {
  let count = 0;
  const fail = (path: string, reason: string): CmsValidation => ({ ok: false, path, reason });
  const attrsOk = (attrs: unknown, allowed: readonly string[], path: string): CmsValidation | null => {
    if (attrs === undefined) return null;
    if (!isObj(attrs)) return fail(path, 'attrs');
    for (const k of Object.keys(attrs)) if (!allowed.includes(k)) return fail(`${path}.attrs.${k}`, 'attr-not-allowed');
    return null;
  };
  const walk = (n: unknown, path: string, depth: number): CmsValidation | null => {
    if (!isObj(n) || typeof n.type !== 'string') return fail(path, 'node');
    if (depth > MAX_DEPTH) return fail(path, 'depth');
    if (++count > MAX_NODES) return fail(path, 'node-count');
    const type = n.type;
    if (!Object.prototype.hasOwnProperty.call(NODE_ATTRS, type)) return fail(path, `node-type:${type}`);
    const a = attrsOk(n.attrs, NODE_ATTRS[type], path);
    if (a) return a;
    const attrs = (n.attrs ?? {}) as Record<string, unknown>;
    if (type === 'heading' && !(Number.isInteger(attrs.level) && (attrs.level as number) >= 1 && (attrs.level as number) <= 6)) return fail(`${path}.attrs.level`, 'level');
    if (type === 'image') {
      if (typeof attrs.assetId !== 'string' || !ASSET_ID.test(attrs.assetId)) return fail(`${path}.attrs.assetId`, 'asset-id');
      if (attrs.alt !== undefined && (typeof attrs.alt !== 'string' || attrs.alt.length > 500)) return fail(`${path}.attrs.alt`, 'alt');
    }
    if (type === 'text') {
      if (typeof n.text !== 'string' || n.text.length > MAX_TEXT) return fail(`${path}.text`, 'text');
      if (n.marks !== undefined) {
        if (!Array.isArray(n.marks)) return fail(`${path}.marks`, 'marks');
        if (n.marks.length > MAX_MARKS) return fail(`${path}.marks`, 'marks-count');
        for (let i = 0; i < n.marks.length; i++) {
          const m = n.marks[i] as unknown;
          const mp = `${path}.marks[${i}]`;
          if (!isObj(m) || typeof m.type !== 'string' || !Object.prototype.hasOwnProperty.call(MARK_ATTRS, m.type)) return fail(mp, 'mark-type');
          const ma = attrsOk(m.attrs, MARK_ATTRS[m.type], mp);
          if (ma) return ma;
          if (m.type === 'link' && normalizeLinkHref(isObj(m.attrs) ? m.attrs.href : undefined) === null) return fail(`${mp}.attrs.href`, 'href');
        }
      }
      if (n.content !== undefined) return fail(path, 'text-content');
      return null;
    }
    if (n.marks !== undefined) return fail(`${path}.marks`, 'marks-on-block');
    if (n.content !== undefined) {
      if (!Array.isArray(n.content)) return fail(`${path}.content`, 'content');
      for (let i = 0; i < n.content.length; i++) {
        const r = walk(n.content[i], `${path}.content[${i}]`, depth + 1);
        if (r) return r;
      }
    }
    return null;
  };
  if (!isObj(doc) || doc.type !== 'doc') return fail('$', 'root');
  return walk(doc, '$', 1) ?? { ok: true };
}

/** renderCmsHtml が返した HTML だけ（レイアウトの {{content}} に入れてよい。ST-03）。型だけの印 */
export type RenderedCmsHtml = string & { readonly __renderedCmsHtml: true };

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const BLOCK_TAG: Record<string, string> = { paragraph: 'p', bulletList: 'ul', orderedList: 'ol', listItem: 'li', blockquote: 'blockquote' };

function renderText(n: Record<string, unknown>): string {
  let h = escapeHtml(String(n.text ?? ''));
  const marks = (Array.isArray(n.marks) ? n.marks : []) as { type: string; attrs?: { href?: string } }[];
  for (const m of marks) {
    if (m.type === 'bold') h = `<strong>${h}</strong>`;
    else if (m.type === 'italic') h = `<em>${h}</em>`;
    else if (m.type === 'code') h = `<code>${h}</code>`;
    else if (m.type === 'link') h = `<a href="${escapeHtml(normalizeLinkHref(m.attrs?.href) ?? '')}" rel="noopener noreferrer nofollow">${h}</a>`;
  }
  return h;
}

/** 検査済みの本文だけ HTML にする（不正なら throw）。本文の文字・属性は必ずエスケープ。画像 URL は assetUrl(assetId) だけで組む */
export function renderCmsHtml(doc: unknown, opts: CmsRenderOptions): RenderedCmsHtml {
  const v = validateCmsDoc(doc);
  if (!v.ok) throw new Error(`invalid cms doc: ${v.path} ${v.reason}`);
  const render = (n: Record<string, unknown>): string => {
    const type = n.type as string;
    if (type === 'text') return renderText(n);
    const attrs = (n.attrs ?? {}) as Record<string, unknown>;
    const inner = (Array.isArray(n.content) ? (n.content as Record<string, unknown>[]) : []).map(render).join('');
    if (type === 'doc') return inner;
    if (type === 'heading') return `<h${attrs.level}>${inner}</h${attrs.level}>`;
    if (type === 'hardBreak') return '<br>';
    if (type === 'horizontalRule') return '<hr>';
    if (type === 'image') return `<img src="${escapeHtml(opts.assetUrl(String(attrs.assetId)))}" alt="${escapeHtml(String(attrs.alt ?? ''))}">`;
    const tag = BLOCK_TAG[type];
    return `<${tag}>${inner}</${tag}>`;
  };
  return render(doc as Record<string, unknown>) as RenderedCmsHtml;
}
