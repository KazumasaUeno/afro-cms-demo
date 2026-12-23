// U4 signal registry: ONE place that says which stored item changes produce which content-free signal, on which audience channel.
// Fail closed: an item that matches no row produces NO signal (so a new, unmapped, possibly internal-only entity can never leak by default).
// Row names for entities not yet built (U3b-e) are PROVISIONAL (see backend/docs/U4_CHANNEL_MAP.md); change them here + in that doc only.
import type { ChannelAudience } from '../../contracts/index.ts';
import type { TableKey } from '../platform/ports.ts';
import { orgOfPk } from '../platform/keys.ts';

export const SIGNAL_KINDS = [
  'project', 'members', 'tasks', 'messages', 'schedule', 'schedule-internal', 'sitemap', 'sitemap-internal', 'requirements', 'approvals',
  'design', 'design-internal', 'pins', 'quality', 'cms', 'reports', 'studio-ai', 'diagnosis', 'publish', 'perm',
] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];

export interface SignalRow {
  table: TableKey;
  /** Exact SK, or a prefix when it ends with '#'. Longest match wins. */
  sk: string;
  kind: Exclude<SignalKind, 'perm'>;
  audience: ChannelAudience;
  /** Default: any change. 'INSERT' for append-only records. */
  only?: 'INSERT';
}

/** `customer` = staff AND clients with can_view may subscribe. `internal` = staff only (S(p)). Internal-only documents are NEVER listed as customer. */
export const SIGNAL_ROWS: readonly SignalRow[] = [
  { table: 'main', sk: 'META', kind: 'project', audience: 'customer' },
  { table: 'main', sk: 'MEMBER#', kind: 'members', audience: 'internal' },
  { table: 'main', sk: 'TASK#', kind: 'tasks', audience: 'internal' },
  { table: 'main', sk: 'MSG#', kind: 'messages', audience: 'customer' },
  { table: 'main', sk: 'SCHEDULE#CURRENT', kind: 'schedule', audience: 'customer' },
  { table: 'main', sk: 'SCHEDULE#APPROVAL#', kind: 'schedule', audience: 'customer' },
  { table: 'main', sk: 'SCHEDULE#INTERNAL', kind: 'schedule-internal', audience: 'internal' },
  { table: 'main', sk: 'SITEMAP#VER#', kind: 'sitemap', audience: 'customer' },
  { table: 'main', sk: 'SITEMAP#INTERNAL', kind: 'sitemap-internal', audience: 'internal' },
  { table: 'main', sk: 'SITEMAP#AI', kind: 'sitemap-internal', audience: 'internal' },
  { table: 'main', sk: 'REQ#CURRENT', kind: 'requirements', audience: 'customer' },
  { table: 'main', sk: 'DESIGN#VER#', kind: 'design', audience: 'customer' },
  { table: 'main', sk: 'DESIGN#MEMO', kind: 'design', audience: 'customer' },
  { table: 'main', sk: 'DESIGN#REQ', kind: 'design-internal', audience: 'internal' },
  { table: 'main', sk: 'DESIGN#INTERNAL', kind: 'design-internal', audience: 'internal' },
  { table: 'main', sk: 'DESIGN#AI', kind: 'design-internal', audience: 'internal' },
  { table: 'main', sk: 'PIN#', kind: 'pins', audience: 'internal' },
  { table: 'main', sk: 'QUALITY#CURRENT', kind: 'quality', audience: 'customer' },
  { table: 'main', sk: 'CMSPAGE#', kind: 'cms', audience: 'customer' },
  { table: 'main', sk: 'CMSASSET#', kind: 'cms', audience: 'customer' },
  { table: 'main', sk: 'CMSEVENT#', kind: 'cms', audience: 'customer' },
  { table: 'main', sk: 'REPORT#', kind: 'reports', audience: 'customer' },
  { table: 'main', sk: 'STUDIO#', kind: 'studio-ai', audience: 'internal' },
  { table: 'main', sk: 'AIDRAFT#', kind: 'studio-ai', audience: 'internal' },
  { table: 'main', sk: 'DIAG#', kind: 'diagnosis', audience: 'internal' },
  { table: 'main', sk: 'PUBLISH#', kind: 'publish', audience: 'internal' },
  { table: 'audit', sk: 'APPROVAL#', kind: 'approvals', audience: 'customer', only: 'INSERT' },
];

const ID = /^[a-z0-9]{1,50}$/; // AppSync Events channel segment: alphanumeric + '-' only (no '_' '.' ':' etc.). Project ids are 'p' + base32 (lowercase).

export interface Classified { orgId: string; projectId: string; row: SignalRow | 'PERMGEN' }
/** (table, PK, SK) -> where the change belongs. null = no signal (not a project item, unknown SK, malformed ids). */
export function classify(table: TableKey, pk: string, skValue: string): Classified | null {
  const orgId = orgOfPk(pk);
  if (!orgId) return null;
  const rest = pk.slice(`T#${orgId}#`.length);
  if (!rest.startsWith('P#')) return null;
  const projectId = rest.slice(2);
  if (!ID.test(projectId)) return null; // also rejects '#' (nested PK shapes are not project item collections)
  if (table === 'main' && skValue === 'PERMGEN') return { orgId, projectId, row: 'PERMGEN' };
  let best: SignalRow | null = null;
  for (const r of SIGNAL_ROWS) {
    if (r.table !== table) continue;
    const hit = r.sk.endsWith('#') ? skValue.startsWith(r.sk) : skValue === r.sk || skValue.startsWith(`${r.sk}#`);
    if (hit && (!best || r.sk.length > best.sk.length)) best = r;
  }
  return best ? { orgId, projectId, row: best } : null;
}
