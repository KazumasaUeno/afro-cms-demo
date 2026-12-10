import { Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import { renderCmsHtml } from '../../../shared/cms/doc';

/**
 * CMS 本文（サーバーの保存形式 = Tiptap JSON の許可リスト）と、画面（Tiptap・View が持つ HTML 文字列）の橋渡し。
 * 画面の HTML は必ずサーバーと同じ renderCmsHtml の出力にそろえる（保存後に「未保存」と誤判定しないため）。
 * 画像の URL は トークン付きのダウンロード URL を使わず、callable で確定した画像を Storage から読んだ data URL（assetUrl）で表す
 */

/**
 * data URL → assetId（Tiptap が HTML を読むときに画像を assetId へ戻す）。
 * 登録は開いている案件の間だけ（useLiveCmsData が離れるときに unregisterAssetSrc で外す。ログアウト・案件の切り替えで残さない）
 */
const assetBySrc = new Map<string, string>();
export const registerAssetSrc = (src: string, assetId: string): void => { assetBySrc.set(src, assetId); };
export const unregisterAssetSrc = (src: string, assetId: string): void => { if (assetBySrc.get(src) === assetId) assetBySrc.delete(src); };

const PLACEHOLDER_PREFIX = 'data:image/svg+xml;utf8,';

/** まだ読めていない・読めなかった画像の代わり（灰色の四角。末尾の # に assetId を残す） */
export const placeholderSrc = (assetId: string): string =>
  `${PLACEHOLDER_PREFIX}${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="100%" height="100%" fill="#e5e7eb"/></svg>')}#${assetId}`;

/** 画面の画像の src → assetId。登録済みの data URL か、placeholderSrc の末尾の #assetId だけ（外部 URL の #fragment は画像 ID として扱わない） */
export const assetIdOfSrc = (src: string | null | undefined): string | null => {
  if (!src) return null;
  const known = assetBySrc.get(src);
  if (known) return known;
  return src.startsWith(PLACEHOLDER_PREFIX) ? /#([A-Za-z0-9_-]{1,64})$/.exec(src)?.[1] ?? null : null;
};

/** assetId を持つ画像（src は表示用。保存しない） */
export const CmsImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      // 外部の URL（貼り付けた HTML など）は読み込まない（編集者の IP・Referer を外へ出さない）。data URL の画像だけ
      src: { default: null, parseHTML: (el: HTMLElement) => { const v = el.getAttribute('src'); return v && v.startsWith('data:image/') ? v : null; } },
      assetId: { default: null, parseHTML: (el: HTMLElement) => assetIdOfSrc(el.getAttribute('src')), renderHTML: () => ({}) },
    };
  },
});

export const cmsExtensions = () => [
  StarterKit.configure({ heading: { levels: [2, 3] }, link: false, underline: false, code: false, codeBlock: false, horizontalRule: false, strike: false }),
  CmsImage.configure({ allowBase64: true }),
];

type J = { type?: string; attrs?: Record<string, unknown>; content?: J[]; marks?: { type: string; attrs?: Record<string, unknown> }[]; text?: string };
const NODES = new Set(['doc', 'paragraph', 'heading', 'text', 'bulletList', 'orderedList', 'listItem', 'blockquote', 'hardBreak', 'horizontalRule', 'image']);
const MARKS = new Set(['bold', 'italic', 'code', 'link']);

function clean(n: J): J[] {
  const kids = (): J[] => (n.content ?? []).flatMap(clean);
  if (!n.type || !NODES.has(n.type)) return kids();
  if (n.type === 'text') {
    if (!n.text) return [];
    const marks = (n.marks ?? []).filter((m) => MARKS.has(m.type)).map((m) => (m.type === 'link' ? { type: 'link', attrs: { href: String(m.attrs?.href ?? '') } } : { type: m.type }));
    return [{ type: 'text', text: n.text, ...(marks.length ? { marks } : {}) }];
  }
  if (n.type === 'image') {
    const assetId = (typeof n.attrs?.assetId === 'string' && n.attrs.assetId) || assetIdOfSrc(typeof n.attrs?.src === 'string' ? n.attrs.src : null);
    if (!assetId) return [];
    const alt = typeof n.attrs?.alt === 'string' && n.attrs.alt ? { alt: n.attrs.alt.slice(0, 200) } : {};
    return [{ type: 'image', attrs: { assetId, ...alt } }];
  }
  const out: J = { type: n.type };
  if (n.type === 'heading') out.attrs = { level: Number(n.attrs?.level ?? 2) };
  const c = kids();
  if (c.length) out.content = c;
  return [out];
}

/** Tiptap の getJSON → サーバーの許可リストだけの本文（許可に無いものは落とす。画像は assetId だけ） */
export function toCmsDoc(json: unknown): { type: 'doc'; content: J[] } {
  const c = clean(json as J).flatMap((d) => (d.type === 'doc' ? d.content ?? [] : [d]));
  return { type: 'doc', content: c.length ? c : [{ type: 'paragraph' }] };
}

/** 画面の HTML → 本文（View が持つ HTML から保存用の本文を作る。画面の外で動かす Tiptap で読む） */
export function htmlToDoc(html: string): { type: 'doc'; content: J[] } {
  const ed = new Editor({ extensions: cmsExtensions(), content: html });
  try { return toCmsDoc(ed.getJSON()); } finally { ed.destroy(); }
}

/** 本文 → 画面の HTML。サーバーと同じ renderCmsHtml（不正な本文は空の段落） */
export function docToHtml(doc: unknown, assetUrl: (assetId: string) => string): string {
  try { return renderCmsHtml(doc, { assetUrl }); } catch { return '<p></p>'; }
}
