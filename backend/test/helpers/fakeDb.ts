import { TxCanceledError } from '../../src/platform/ports.ts';
import type { Condition, Item, Key, TableKey, TxOp, TxPort } from '../../src/platform/ports.ts';

/** In-memory TxPort with real all-or-nothing semantics for the structured conditions. */
export class FakeDb implements TxPort {
  tables: Record<TableKey, Map<string, Item>> = { main: new Map(), audit: new Map(), formAccess: new Map() };
  txCount = 0;
  failNextWith: (string | null)[] | null = null;
  private k = (key: Key) => `${key.PK}||${key.SK}`;
  async get(table: TableKey, key: Key): Promise<Item | null> {
    const it = this.tables[table].get(this.k(key));
    return it ? structuredClone(it) : null;
  }
  put(table: TableKey, item: Item): void { this.tables[table].set(this.k({ PK: item.PK as string, SK: item.SK as string }), structuredClone(item)); }
  private ok(c: Condition | undefined, cur: Item | undefined): boolean {
    if (!c) return true;
    if (c.kind === 'notExists') return cur === undefined;
    if (c.kind === 'exists') return cur !== undefined;
    return cur !== undefined && JSON.stringify(cur[c.attr]) === JSON.stringify(c.value);
  }
  async transact(ops: TxOp[]): Promise<void> {
    this.txCount++;
    if (this.failNextWith) { const r = this.failNextWith; this.failNextWith = null; throw new TxCanceledError(r); }
    const keyOf = (o: TxOp): Key => (o.op === 'Put' ? { PK: o.item.PK as string, SK: o.item.SK as string } : o.key);
    const reasons = ops.map((o) => (this.ok(o.cond, this.tables[o.table].get(this.k(keyOf(o)))) ? null : 'ConditionalCheckFailed'));
    if (reasons.some((r) => r)) throw new TxCanceledError(reasons);
    for (const o of ops) {
      const key = keyOf(o);
      if (o.op === 'Put') this.tables[o.table].set(this.k(key), structuredClone(o.item));
      else if (o.op === 'Update') {
        const cur = structuredClone(this.tables[o.table].get(this.k(key)) ?? { ...key });
        for (const [a, v] of Object.entries(o.set ?? {})) cur[a] = v;
        for (const [a, n] of Object.entries(o.add ?? {})) cur[a] = ((cur[a] as number | undefined) ?? 0) + n;
        for (const a of o.remove ?? []) delete cur[a];
        this.tables[o.table].set(this.k(key), cur);
      }
    }
  }
}
