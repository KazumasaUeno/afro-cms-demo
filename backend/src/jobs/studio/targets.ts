// U3e part 2b: which sitemap pages the studio generates. Ported from afro-cms-demo functions/src/ai/shared/studioAiPage.ts (studioDefaultOn / studioTargetOn, @ 8e94c35).
// Default (NC-2): home / section / new / cta are ON, page is OFF, an unknown kind is OFF (safe side). `overrides` carries ONLY the values that differ from the default;
// a non-boolean / broken override is ignored (falls back to the default).
import type { AttrValue } from '../../platform/ports.ts';
import { STUDIO_PAGE_KEY_RE } from './model.ts';

const DEFAULT_ON: Readonly<Record<string, boolean>> = Object.freeze({ home: true, section: true, new: true, cta: true, page: false });
export const studioDefaultOn = (kind: unknown): boolean => typeof kind === 'string' && Object.prototype.hasOwnProperty.call(DEFAULT_ON, kind) ? DEFAULT_ON[kind]! : false;
export function studioTargetOn(kind: unknown, pageKey: string, overrides: unknown): boolean {
  if (overrides && typeof overrides === 'object' && !Array.isArray(overrides) && Object.prototype.hasOwnProperty.call(overrides, pageKey)) {
    const v = (overrides as Record<string, unknown>)[pageKey];
    if (typeof v === 'boolean') return v;
  }
  return studioDefaultOn(kind);
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');

export interface SitemapNode { id: string; label: string; path: string; kind: string }
/** The `a-` (after) nodes of an approved sitemap version's `pages` (flat `{id,label,path,kind}` or Firebase-like `{id, data:{label,path,kind}}`). */
export function afterNodesOf(pages: unknown): SitemapNode[] {
  if (!Array.isArray(pages)) return [];
  const out: SitemapNode[] = [];
  for (const n of pages as unknown[]) {
    if (!isObj(n) || typeof n.id !== 'string' || !STUDIO_PAGE_KEY_RE.test(n.id)) continue;
    const d = isObj(n.data) ? n.data : n;
    out.push({ id: n.id, label: str(d.label, 200), path: str(d.path, 500), kind: str(d.kind, 20) });
  }
  return out;
}
export const overridesOf = (targets: { overrides?: unknown } | null): Record<string, AttrValue> => {
  const o = targets?.overrides;
  return isObj(o) ? (o as Record<string, AttrValue>) : {};
};
