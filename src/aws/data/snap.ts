// API JSON -> the Firestore-snapshot shape that src/live/model.ts mappers (projectDoc / taskDoc / messageDoc / toApprovalLogs / *FromAccount ...) read.
// Only `id` and `data()` are used by those mappers, so reusing them keeps the screens' mapping identical on both backends.
// ISO date-time strings become `{toDate()}` (the Firestore Timestamp shape toIso() understands); `launchDate` ('YYYY-MM-DD') becomes the local midnight (same as localDate in repositories.tsx).
type Snap = Parameters<typeof import('@/live/model').taskDoc>[0];

const ISO_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
const stamp = (d: Date) => ({ toDate: () => d });

export function wrapDates(v: unknown, key = ''): unknown {
  if (typeof v === 'string') {
    if (ISO_DT.test(v)) return stamp(new Date(v));
    const m = key === 'launchDate' ? YMD.exec(v) : null;
    if (m) return stamp(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return v;
  }
  if (Array.isArray(v)) return v.map((x) => wrapDates(x, key));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = wrapDates(x, k);
    return out;
  }
  return v;
}

export function toSnap(id: string, raw: Record<string, unknown>): Snap {
  const data = wrapDates(raw) as Record<string, unknown>;
  return { id, exists: () => true, data: () => data } as unknown as Snap;
}

/** The id of an item: the API names it `id` (projects: also `projectId`). */
export const idOf = (raw: Record<string, unknown>): string => String(raw.id ?? raw.projectId ?? raw.uid ?? raw.sub ?? raw.pinId ?? raw.seq ?? '');
