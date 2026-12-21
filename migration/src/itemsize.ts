// DynamoDB item size per the documented rules (conservative: numbers are counted at their maximum 21 bytes).
// attribute name = UTF-8 bytes; string = UTF-8 bytes; binary = bytes; bool/null = 1; list/map = 3 + 1 per element + contents (map names in UTF-8).
export const DDB_ITEM_LIMIT = 400 * 1024;
const u8 = (s: string) => Buffer.byteLength(s, 'utf8');
function valueSize(v: any): number {
  if (v === null || v === undefined || typeof v === 'boolean') return 1;
  if (typeof v === 'number') return 21;
  if (typeof v === 'string') return u8(v);
  if (v instanceof Uint8Array) return v.byteLength;
  if (v instanceof Set) { let n = 3; for (const x of v) n += valueSize(x); return n; }
  if (Array.isArray(v)) return 3 + v.reduce((a: number, x: unknown) => a + 1 + valueSize(x), 0);
  if (typeof v === 'object') return 3 + Object.entries(v).reduce((a, [kk, x]) => a + 1 + u8(kk) + valueSize(x), 0);
  return 0;
}
export function dynamoItemSize(item: Record<string, unknown>): number {
  return Object.entries(item).reduce((a, [kk, x]) => (x === undefined ? a : a + u8(kk) + valueSize(x)), 0);
}
export const overItemLimit = (item: Record<string, unknown>): boolean => dynamoItemSize(item) > DDB_ITEM_LIMIT;
