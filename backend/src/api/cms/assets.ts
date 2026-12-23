// Asset id helpers (pure). Parity: functions/src/cms/save.ts collectAssetIds.
import type { Rec } from './common.ts';

/** asset ids referenced by image nodes of a doc */
export function collectAssetIds(doc: unknown): string[] {
  const ids = new Set<string>();
  const walk = (n: unknown): void => {
    if (!n || typeof n !== 'object') return;
    const o = n as Rec;
    if (o.type === 'image' && typeof o.attrs?.assetId === 'string') ids.add(o.attrs.assetId);
    if (Array.isArray(o.content)) o.content.forEach(walk);
  };
  walk(doc);
  return [...ids];
}
