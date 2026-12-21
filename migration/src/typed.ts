// Typed JSON for Firestore values + stable() (chain hash input) + size estimate. No firebase-admin import (duck typing),
// so the same code runs on admin SDK values, on emulator data and on synthetic fixtures.
import { createHash } from 'node:crypto';

export const sha256Hex = (b: string | Uint8Array): string => createHash('sha256').update(b).digest('hex');

export type Typed = null | boolean | number | string | Typed[] | { [k: string]: Typed };

const ctorName = (v: unknown): string => (v && typeof v === 'object' ? ((v as { constructor?: { name?: string } }).constructor?.name ?? '') : '');
const isBytes = (v: unknown): v is Uint8Array => v instanceof Uint8Array;
const isTimestamp = (v: any): boolean =>
  !!v && typeof v === 'object' && ctorName(v) === 'Timestamp' && typeof v.toMillis === 'function';
const isGeo = (v: any): boolean => ctorName(v) === 'GeoPoint';
const isRef = (v: any): boolean => ctorName(v) === 'DocumentReference' && typeof v.path === 'string';
const isVector = (v: any): boolean => ctorName(v) === 'VectorValue';
const tsSec = (v: any): number => (typeof v.seconds === 'number' ? v.seconds : v._seconds);
const tsNanos = (v: any): number => (typeof v.nanoseconds === 'number' ? v.nanoseconds : v._nanoseconds);

/** Firestore value -> typed JSON. Map keys that start with "$" are escaped by one more "$". */
export function toTyped(v: any): Typed {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : { $num: String(v) };
  if (isBytes(v)) return { $bytes: Buffer.from(v).toString('base64') };
  if (isTimestamp(v)) return { $ts: [tsSec(v), tsNanos(v)] };
  if (isGeo(v)) return { $geo: [v.latitude, v.longitude] };
  if (isRef(v)) return { $ref: v.path };
  if (isVector(v)) return { $vec: Array.from(v.toArray()) as number[] };
  if (Array.isArray(v)) return v.map(toTyped);
  if (typeof v === 'object') {
    const out: Record<string, Typed> = {};
    for (const k of Object.keys(v).sort()) {
      if (v[k] === undefined) continue;
      out[k.startsWith('$') ? `$${k}` : k] = toTyped(v[k]);
    }
    return out;
  }
  return null;
}

const TAGS = new Set(['$ts', '$bytes', '$ref', '$geo', '$vec', '$num']);
const tagOf = (v: Typed): string | null => {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const ks = Object.keys(v);
    if (ks.length === 1 && TAGS.has(ks[0])) return ks[0];
  }
  return null;
};

/** Deterministic text of a typed value (keys sorted at every level). */
export function stringifyTyped(v: Typed): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stringifyTyped).join(',')}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stringifyTyped(v[k])}`).join(',')}}`;
}

export const tsMillis = (t: Typed): number => {
  const [s, n] = (t as { $ts: [number, number] }).$ts;
  return s * 1000 + Math.floor(n / 1e6);
};

/** Same text as functions/src/build/common.ts stable() for the original document (Timestamp -> ISO ms). Chain hash input. */
export function stableOfTyped(v: Typed): string {
  const tag = tagOf(v);
  if (tag === '$ts') return JSON.stringify(new Date(tsMillis(v)).toISOString());
  if (tag === '$num') return 'null';
  if (tag) return 'null';
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v);
  if (typeof v === 'number') return JSON.stringify(Number.isFinite(v) ? v : null);
  if (Array.isArray(v)) return `[${v.map(stableOfTyped).join(',')}]`;
  const o = v as Record<string, Typed>;
  // undo the "$" escape of keys
  const key = (k: string) => (k.startsWith('$$') ? k.slice(1) : k);
  return `{${Object.keys(o).map((k) => [key(k), o[k]] as const).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([k, x]) => `${JSON.stringify(k)}:${stableOfTyped(x)}`).join(',')}}`;
}

/** Typed value with every timestamp cut to milliseconds (business items keep ms only). */
export function msNormalize(v: Typed): Typed {
  if (tagOf(v) === '$ts') return { $ts: [Math.floor(tsMillis(v) / 1000), (tsMillis(v) % 1000) * 1e6] };
  if (Array.isArray(v)) return v.map(msNormalize);
  if (v && typeof v === 'object' && !tagOf(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, msNormalize(x)]));
  return v;
}

export const normalizedSha256 = (v: Typed): string => sha256Hex(stringifyTyped(msNormalize(v)));

/** Restore Firestore-ish plain value (for the converters). Timestamp -> {__ts: ms}; used only inside transform. */
export function typedTag(v: Typed): string | null { return tagOf(v); }

// ---- size estimate (Firestore storage size rules; approximate, same basis as measurements-2026-12-18 §1) ----
const utf8 = (s: string) => Buffer.byteLength(s, 'utf8');
function valueSize(v: Typed): number {
  const tag = tagOf(v);
  if (tag === '$ts') return 8;
  if (tag === '$bytes') return Buffer.from((v as { $bytes: string }).$bytes, 'base64').length;
  if (tag === '$ref') return 16 + (v as { $ref: string }).$ref.split('/').reduce((a, s) => a + utf8(s) + 1, 0);
  if (tag === '$geo') return 16;
  if (tag === '$vec') return 8 * (v as { $vec: number[] }).$vec.length;
  if (tag === '$num') return 8;
  if (v === null || typeof v === 'boolean') return 1;
  if (typeof v === 'number') return 8;
  if (typeof v === 'string') return utf8(v) + 1;
  if (Array.isArray(v)) return v.reduce<number>((a, x) => a + valueSize(x), 0);
  return Object.entries(v).reduce((a, [k, x]) => a + utf8(k) + 1 + valueSize(x), 0);
}
export function estimateDocBytes(path: string, data: Typed): number {
  const nameBytes = path.split('/').reduce((a, s) => a + utf8(s) + 1, 0) + 16;
  return nameBytes + valueSize(data) + 32;
}

/** Field type label per leaf/container, for the inventory. `number` cannot tell int from double (the admin SDK returns JS numbers). */
export function typeLabel(v: Typed): string {
  const tag = tagOf(v);
  if (tag) return { $ts: 'timestamp', $bytes: 'bytes', $ref: 'reference', $geo: 'geopoint', $vec: 'vector', $num: 'number-nonfinite' }[tag]!;
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'object') return 'map';
  if (typeof v === 'number') return Number.isInteger(v) ? 'number-int-valued' : 'number-fractional';
  return typeof v;
}
/** Count types of all values at any depth (aggregate only). */
export function countTypes(v: Typed, into: Record<string, number>): void {
  const l = typeLabel(v);
  into[l] = (into[l] ?? 0) + 1;
  if (tagOf(v)) return;
  if (Array.isArray(v)) v.forEach((x) => countTypes(x, into));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => countTypes(x, into));
}
/** Types the transform cannot place into a DynamoDB business item. */
export const UNSUPPORTED_LABELS = ['reference', 'geopoint', 'vector', 'number-nonfinite'];
