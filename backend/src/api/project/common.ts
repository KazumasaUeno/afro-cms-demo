// U3b shared pieces for the production-workflow handlers (requirements / schedule / sitemap / design / build / quality / consult / tasks / pins).
// Layout (tenant partition T#{o}#P#{p}): META carries one summary map per stage ({status, revision, ...}); stage bodies are separate items.
// Approval records are append-only items of the AUDIT table (auditAppendOp: Put + attribute_not_exists), written in the SAME Tx as the summary change.
// Every state change is conditional on the summary it read (attrEquals on the whole map, C2) => two concurrent transitions: exactly one wins, the other 409.
import { createHash } from 'node:crypto';
import { ApiError } from '../../platform/errors.ts';
import { auditAppendOp } from '../../platform/audit.ts';
import { TenantKeys, tenantPk } from '../../platform/keys.ts';
import type { AttrValue, Condition, Item, Key, TxOp } from '../../platform/ports.ts';
import type { Ctx } from '../common/pipeline.ts';
import type { DataPort } from '../common/data.ts';
import { msToIso as iso } from '../../platform/env.ts';
export { iso };

export type Stage = 'requirements' | 'schedule' | 'sitemap' | 'design' | 'build' | 'quality';
export type Summary = Record<string, AttrValue> & { status?: string; revision?: number };

export const MAX_REVISION = 50;
export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');
/** Precondition failure: 409 CONFLICT carrying a short machine reason in details (never request values). */
export const pre = (reason: string): ApiError => new ApiError('CONFLICT', { details: { reason } });
/** A stored `ver` that is not a finite number must never become a NaN condition / NaN+1 write. */
export const verOf = (it: { ver?: unknown }): number => { if (typeof it.ver !== 'number' || !Number.isFinite(it.ver)) throw pre('state'); return it.ver; };
import { bad } from '../../platform/errors.ts';
export { bad };

export const K = (o: string, p: string, ...skParts: string[]): Key => TenantKeys.projectItem(o, p, ...skParts);
export const META = (o: string, p: string): Key => TenantKeys.project(o, p);
export const projectPk = (o: string, p: string): string => tenantPk(o, 'P', p);

/** Canonical JSON (keys sorted, undefined dropped). Same function as functions/src/build/common.ts `stable` (hash-chain input). */
export function stable(v: unknown): string {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v);
  if (typeof v === 'number') return JSON.stringify(Number.isFinite(v) ? v : null);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (typeof v === 'object' && v !== null) {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
  }
  return 'null';
}

// eslint-disable-next-line no-control-regex
const NOTE_CONTROL = /[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/;
const NOTE_EDGE = /^[\s\p{Z}\uFEFF\v]+|[\s\p{Z}\uFEFF\v]+$/gu;
/** Reason / proxy note: no control chars, trimmed, 1..200 code points (same rule as design/transition.ts noteOf). */
export function noteOf(v: unknown, field = 'note'): string {
  if (typeof v !== 'string' || NOTE_CONTROL.test(v)) throw bad(field);
  const core = v.replace(NOTE_EDGE, '');
  const n = [...core].length;
  if (n < 1 || n > 200) throw bad(field);
  return core;
}

/** Body keys: only the allow-listed ones, and the required ones must be present. Server-owned names are rejected by pickAllowed upstream. */
export function strictBody(body: Record<string, unknown>, allowed: readonly string[], required: readonly string[] = []): Record<string, unknown> {
  for (const k of Object.keys(body)) if (!allowed.includes(k)) throw bad(k);
  for (const k of required) if (body[k] === undefined) throw bad(k);
  return body;
}
export function intIn(v: unknown, field: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw bad(field);
  return v;
}
export function strIn(v: unknown, field: string, max: number, re?: RegExp): string {
  if (typeof v !== 'string') throw bad(field);
  const t = v.trim();
  // eslint-disable-next-line no-control-regex
  if (t.length < 1 || t.length > max || /[\u0000-\u001F\u007F]/.test(t) || (re && !re.test(t))) throw bad(field);
  return t;
}
const YMD = /^\d{4}-\d{2}-\d{2}$/;
export function ymd(v: unknown, field: string): string {
  if (typeof v !== 'string' || !YMD.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`)) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) throw bad(field);
  return v;
}

/** JSON-ish value validator for stored free-form content (answers, wbs...): bounded depth / breadth / string length. */
export function jsonValue(v: unknown, field: string, depth = 0): AttrValue {
  if (depth > 6) throw bad(field);
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw bad(field); return v; }
  if (typeof v === 'string') { if (v.length > 20_000) throw bad(field); return v; }
  if (Array.isArray(v)) { if (v.length > 200) throw bad(field); return v.map((x) => jsonValue(x, field, depth + 1)); }
  if (typeof v === 'object') {
    const e = Object.entries(v as Record<string, unknown>);
    if (e.length > 200) throw bad(field);
    const out: Record<string, AttrValue> = {};
    for (const [k, x] of e) {
      if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(k) || k === '__proto__') throw bad(field);
      out[k] = jsonValue(x, field, depth + 1);
    }
    return out;
  }
  throw bad(field);
}
export function boundedJson(v: unknown, field: string, maxBytes = 200_000): AttrValue {
  const out = jsonValue(v, field);
  if (Buffer.byteLength(JSON.stringify(out)) > maxBytes) throw bad(field);
  return out;
}

export interface ProjEnv {
  ctx: Ctx;
  org: string;
  p: string;
  t: DataPort;
  meta: Item;
}
/** Verified project + META read (strong). A project whose META vanished between authz and here is a 404. */
export async function loadEnv(ctx: Ctx): Promise<ProjEnv> {
  const proj = ctx.project;
  if (!proj) throw new ApiError('NOT_FOUND');
  const t = ctx.ports.tenant(proj.orgId);
  const meta = await t.get('main', META(proj.orgId, proj.id));
  if (!meta) throw new ApiError('NOT_FOUND');
  return { ctx, org: proj.orgId, p: proj.id, t, meta };
}
export const summaryOf = (meta: Item, stage: Stage): Summary | null => {
  const s = meta[stage];
  return s && typeof s === 'object' && !Array.isArray(s) ? (s as Summary) : null;
};
/** side is derived from the ROLE, never from the request (X03). */
export const sideOf = (ctx: Ctx): 'afro' | 'client' => (ctx.actor.role === 'client' ? 'client' : 'afro');

/** Archived is part of every META guard (the Tx re-checks what authz saw): a project archived between read and write cannot be written. */
export const notArchived: Condition = { kind: 'attrEqualsOrAbsent', attr: 'archived', value: false };
/**
 * META-wide guard (CR-M1): `metaRev` is bumped by EVERY metaStageOp, so any write that read another stage's summary (gates such as "design approved",
 * "requirements approved", "build started") fails with 409 when ANY stage changed since the read. Old items without metaRev count as 0.
 */
export const metaGuard = (env: ProjEnv): Condition => ({ kind: 'all', of: [{ kind: 'exists' }, { kind: 'attrEqualsOrAbsent', attr: 'metaRev', value: Number(env.meta.metaRev ?? 0) }, notArchived] });

/** META update guarded by the META revision read (C2 + CR-M1). `set` values replace the whole stage map. `before` documents the summary the caller decided on (the guard itself is metaRev). */
export function metaStageOp(env: ProjEnv, stage: Stage, _before: Summary | null, after: Summary, more: Record<string, AttrValue> = {}): TxOp {
  const ctx = env.ctx;
  // ONE op per item per Tx (DynamoDB): everything that must change on META goes into this op (`more`).
  const set: Record<string, AttrValue> = { ...more, [stage]: after, updatedAt: iso(ctx.now), updatedBy: ctx.actor.sub };
  return { op: 'Update', table: 'main', key: META(env.org, env.p), set, add: { metaRev: 1 }, cond: metaGuard(env), label: `state:${stage}` };
}
/** Same guard without writing anything (content edits that are only legal in one status / need another stage's state). */
export function metaStageCheck(env: ProjEnv, stage: Stage, _before: Summary): TxOp {
  return { op: 'Check', table: 'main', key: META(env.org, env.p), cond: metaGuard(env), label: `state:${stage}` };
}
/** Writes that have no META op still re-check "not archived" inside the Tx. */
export function withArchivedGuard(env: ProjEnv, ops: TxOp[]): TxOp[] {
  if (ops.length === 0) return ops;
  const k = META(env.org, env.p);
  if (ops.some((o) => o.table === 'main' && (o.op === 'Put' ? o.item.PK === k.PK && o.item.SK === k.SK : o.key.PK === k.PK && o.key.SK === k.SK))) return ops;
  return [...ops, { op: 'Check', table: 'main', key: k, cond: notArchived, label: 'state:archived' }];
}

export interface Approval { kind: string; rev: number; action: string; payload?: Record<string, AttrValue>; proxyNote?: string; chained?: boolean; /** overrides the id tail (build URL changes: build#u{seq}) */ idTail?: string }
export interface ChainHead { chainSeq: number; headHash: string; headId: string }
export const chainKey = (o: string, p: string): Key => K(o, p, 'CHAIN');

/**
 * Approval record op(s). Id = `${kind}#r${rev}#${action}` (append-only, one per revision+action: a second one => 409 ALREADY_EXISTS).
 * chained=true (build / quality, parity with functions/src/build/common.ts chainLinkOf): prevHash/prevId/chainSeq link to the previous chained record;
 * the chain head lives in a CHAIN item updated in the SAME Tx under attrEquals(chainSeq) (no query, no race: a concurrent chained write => 409).
 */
export async function approvalOps(env: ProjEnv, a: Approval): Promise<TxOp[]> {
  const { ctx } = env;
  const skTail = a.idTail ?? `${a.kind}#r${a.rev}#${a.action}`;
  const payload: Record<string, AttrValue> = {
    kind: a.kind, action: a.action, revision: a.rev, byName: ctx.actor.name ?? '', byEmail: ctx.actor.email, byRole: a.proxyNote ? 'admin' : ctx.actor.role,
    ...(a.payload ?? {}),
  };
  const ops: TxOp[] = [];
  let head: Item | null = null;
  if (a.chained) {
    head = await env.t.get('main', chainKey(env.org, env.p));
    payload.prevHash = (head?.headHash as string | undefined) ?? null;
    payload.prevId = (head?.headId as string | undefined) ?? null;
    payload.chainSeq = ((head?.chainSeq as number | undefined) ?? 0) + 1;
  }
  const op = auditAppendOp({
    kind: 'APPROVAL', orgId: env.org, projectId: env.p, skTail, actorSub: ctx.actor.sub, side: a.proxyNote ? 'afro' : sideOf(ctx), now: ctx.now, payload,
    ...(a.proxyNote ? { proxy: { note: a.proxyNote } } : {}),
  });
  ops.push(op);
  if (a.chained && op.op === 'Put') {
    const { PK: _pk, SK: _sk, ...rest } = op.item;
    const headHash = sha256(stable({ id: skTail, ...rest }));
    const seq = payload.chainSeq as number;
    const next: Record<string, AttrValue> = { chainSeq: seq, headHash, headId: skTail, updatedAt: iso(ctx.now) };
    ops.push(head
      ? { op: 'Update', table: 'main', key: chainKey(env.org, env.p), set: next, cond: { kind: 'attrEquals', attr: 'chainSeq', value: head.chainSeq as number }, label: 'state:chain' }
      : { op: 'Put', table: 'main', item: { ...chainKey(env.org, env.p), entity: 'APPROVAL_CHAIN', schema_version: 1, ...next }, cond: { kind: 'notExists' }, label: 'create:chain' });
  }
  return ops;
}
/** Hash of a stored chained record (verification helper: equals the next record's prevHash). */
export function recordHash(item: Item): string {
  const { PK: _pk, SK, ...rest } = item;
  return sha256(stable({ id: String(SK).slice('APPROVAL#'.length), ...rest }));
}

export function actorView(ctx: Ctx): Record<string, AttrValue> {
  return { uid: ctx.actor.sub, name: ctx.actor.name ?? '' };
}
