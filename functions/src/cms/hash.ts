/** 下書きの指紋（承認は「見た版」だけ。AC-O06）。title・doc・seo・cover の canonical JSON の sha256 */
import { createHash } from 'node:crypto';

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

export function draftHash(d: { title?: unknown; doc?: unknown; seoTitle?: string; seoDescription?: string; coverAssetId?: string | null; [k: string]: unknown }): string {
  return createHash('sha256').update(canonical({ title: d.title, doc: d.doc, seoTitle: d.seoTitle ?? '', seoDescription: d.seoDescription ?? '', coverAssetId: d.coverAssetId ?? null })).digest('hex');
}
