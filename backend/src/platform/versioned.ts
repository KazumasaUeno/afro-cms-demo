// Versioned (optimistic lock) save. Builds TxOps; callers run them via runTx (possibly together with approvals/idempotency ops).
// - ver starts at 1, +1 per save. Update condition: ver == expected. Miss => 409 VERSION_CONFLICT (label 'version:*').
// - Server-owned attributes (keys, index keys, stamps) are never taken from input. GSI keys are derived (REQ-AWS-305-b).
import { SCHEMA_VERSION, SERVER_OWNED_ATTRIBUTES } from '../../contracts/index.ts';
import { ApiError } from './errors.ts';
import { assertTenantPk, deriveIndexKeys, assertIndexKeysTenantOnly, KeyError } from './keys.ts';
import type { CredentialKind, IndexEntity } from './keys.ts';
import type { AttrValue, Item, Key, TableKey, TxOp } from './ports.ts';

export interface WriteCtx {
  orgId?: string; // required when credential === 'tenant'
  credential: CredentialKind;
  actorSub: string;
  now: number; // epoch ms
}
export interface IndexSpec { entity: IndexEntity; ctx: { orgId?: string; projectId?: string; uid?: string; email?: string; at?: string; domain?: string; expiresAt?: string; id?: string } }

const OWNED = new Set<string>(SERVER_OWNED_ATTRIBUTES);
export function assertNoServerOwned(input: Record<string, unknown>): void {
  for (const k of Object.keys(input)) if (OWNED.has(k) || /^GSI\d/i.test(k)) throw new ApiError('VALIDATION_FAILED');
}

function checkKey(ctx: WriteCtx, key: Key): void {
  if (ctx.credential === 'tenant') {
    if (!ctx.orgId) throw new KeyError('tenant write without orgId');
    assertTenantPk(key.PK, ctx.orgId);
  }
}
function indexFor(ctx: WriteCtx, spec?: IndexSpec): Record<string, string> {
  if (!spec) return {};
  const merged = ctx.orgId && !spec.ctx.orgId ? { ...spec.ctx, orgId: ctx.orgId } : spec.ctx;
  const out = deriveIndexKeys(spec.entity, merged, ctx.credential) as Record<string, string>;
  if (ctx.credential === 'tenant' && ctx.orgId) assertIndexKeysTenantOnly(out, ctx.orgId);
  return out;
}
const iso = (ms: number): string => new Date(ms).toISOString();

export function versionedCreate(ctx: WriteCtx, a: { table: TableKey; key: Key; attrs: Record<string, AttrValue>; index?: IndexSpec; what: string }): TxOp {
  assertNoServerOwned(a.attrs);
  checkKey(ctx, a.key);
  const item: Item = {
    ...a.attrs, ...a.key, ...indexFor(ctx, a.index),
    ver: 1, schema_version: SCHEMA_VERSION, createdAt: iso(ctx.now), createdBy: ctx.actorSub, updatedAt: iso(ctx.now), updatedBy: ctx.actorSub,
  };
  return { op: 'Put', table: a.table, item, cond: { kind: 'notExists' }, label: `create:${a.what}` };
}

export function versionedUpdate(ctx: WriteCtx, a: { table: TableKey; key: Key; expectedVersion: number; set?: Record<string, AttrValue>; remove?: string[]; index?: IndexSpec; what: string }): TxOp {
  if (!Number.isInteger(a.expectedVersion) || a.expectedVersion < 1) throw new ApiError('VALIDATION_FAILED');
  assertNoServerOwned(a.set ?? {});
  for (const r of a.remove ?? []) if (OWNED.has(r) || /^GSI\d/i.test(r)) throw new ApiError('VALIDATION_FAILED');
  checkKey(ctx, a.key);
  const set: Record<string, AttrValue> = {
    ...(a.set ?? {}), ...indexFor(ctx, a.index),
    ver: a.expectedVersion + 1, updatedAt: iso(ctx.now), updatedBy: ctx.actorSub,
  };
  const op: TxOp = { op: 'Update', table: a.table, key: a.key, set, cond: { kind: 'attrEquals', attr: 'ver', value: a.expectedVersion }, label: `version:${a.what}` };
  if (a.remove?.length) op.remove = a.remove;
  return op;
}

/** Read-side guard: refuse items written by a newer schema (REQ-AWS-410). */
export function assertSchemaVersion(item: Item): void {
  const v = item.schema_version;
  if (typeof v !== 'number' || v > SCHEMA_VERSION) throw new ApiError('INTERNAL');
}
