// U3b part 2b: helpers for versioned stage documents (requirements / schedule / sitemap / design answers ...).
// Convention (shared with U3c): a missing doc reads as ver 1 with an empty body; the first save is PUT with If-Match-Version 1 and stores ver 2;
// later saves need If-Match-Version == stored ver (409 VERSION_CONFLICT otherwise).
import { ApiError } from '../../platform/errors.ts';
import { versionedCreate, versionedUpdate } from '../../platform/versioned.ts';
import type { AttrValue, Item, Key, TxOp } from '../../platform/ports.ts';
import type { Ctx, HandlerOut } from '../common/pipeline.ts';
import { iso } from './common.ts';
import type { ProjEnv } from './common.ts';

const HIDDEN = new Set(['PK', 'SK', 'schema_version', 'entity', 'GSI1PK', 'GSI1SK', 'GSI2PK', 'GSI2SK']);
/** Item -> response body (storage keys never leave the server). */
export function view(it: Item): Record<string, AttrValue> {
  const o: Record<string, AttrValue> = {};
  for (const [k, v] of Object.entries(it)) if (!HIDDEN.has(k)) o[k] = v;
  return o;
}
/** GET of a versioned doc: missing => 200, ver 1, empty body (the client then saves with If-Match-Version 1). */
export const docOut = (it: Item | null): HandlerOut =>
  it ? { statusCode: 200, body: view(it), version: typeof it.ver === 'number' ? it.ver : 1 } : { statusCode: 200, body: {}, version: 1 };

export const ifMatchOf = (ctx: Ctx): number => {
  if (ctx.ifMatch === undefined) throw new ApiError('VALIDATION_FAILED', { details: { header: 'if-match-version' } });
  return ctx.ifMatch;
};

/** Create (cur null, expected must be 1, stored ver 2) or conditional update (expected == stored ver). `attrs` replace the named attributes. */
export function saveDocOp(e: ProjEnv, key: Key, cur: Item | null, expected: number, attrs: Record<string, AttrValue>, entity: string, what: string, remove: string[] = []): { op: TxOp; ver: number } {
  const w = { credential: 'tenant' as const, orgId: e.org, actorSub: e.ctx.actor.sub, now: e.ctx.now };
  if (!cur) {
    if (expected !== 1) throw new ApiError('VERSION_CONFLICT');
    const op = versionedCreate(w, { table: 'main', key, attrs, what });
    if (op.op === 'Put') { op.item.ver = 2; op.item.entity = entity; }
    return { op, ver: 2 };
  }
  if (cur.ver !== expected) throw new ApiError('VERSION_CONFLICT');
  return { op: versionedUpdate(w, { table: 'main', key, expectedVersion: expected, set: attrs, ...(remove.length ? { remove } : {}), what }), ver: expected + 1 };
}
export { iso };
