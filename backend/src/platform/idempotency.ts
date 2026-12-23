// Idempotency (plan 5-5): IDEM item written in the SAME Tx as the business writes, attribute_not_exists, with the stored response + TTL.
// Same reqId + same content => stored response replayed. Same reqId + different content => 422. Not dependent on ClientRequestToken (10 min).
// Key = f(scope, generation, reqId) ONLY: deterministic (no timestamps/randomness), so re-queuing/retrying never changes the key.
import { createHash } from 'node:crypto';
import { IDEMPOTENCY_TTL_SECONDS, IDEMPOTENT_REPLAYED_HEADER, IDEMPOTENT_REPLAYED_VALUE, REQ_ID_PATTERN, SCHEMA_VERSION } from '../../contracts/index.ts';
import { ApiError } from './errors.ts';
import { globalPk, tenantPk, KeyError } from './keys.ts';
import type { Logger } from './redact.ts';
import type { AttrValue, Item, Key, TxOp, TxPort } from './ports.ts';
import { TxCanceledError } from './ports.ts';
import { mapTxCancellation, runTx } from './tx.ts';

/** Key-layout generation. Bump only with a migration; part of the SK so old/new layouts cannot collide. */
export const IDEM_KEY_GENERATION = 'v1';

export interface IdemScope { orgId?: string; actorSub: string; routeId: string }
export interface StoredResponse { statusCode: number; body: AttrValue }

export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
}
/** What the hash covers. Path params and If-Match-Version are mandatory so the same reqId cannot return project A's response for project B. */
export interface IdemInput { method: string; params: Record<string, string>; body: unknown; ifMatch?: number }
export const requestHash = (routeId: string, input: IdemInput): string => createHash('sha256').update(`${routeId}\n${canonicalJson(input)}`).digest('hex');

export function validateReqId(reqId: unknown): string {
  if (typeof reqId !== 'string' || !REQ_ID_PATTERN.test(reqId)) throw new ApiError('VALIDATION_FAILED');
  return reqId;
}

export function idemKey(scope: IdemScope, reqId: string): Key {
  validateReqId(reqId);
  // tenant requests live inside the tenant namespace (IAM-bound). actor + route in SK: another user/route can never replay this response.
  const PK = scope.orgId ? tenantPk(scope.orgId, 'IDEM', reqId) : globalPk('IDEM', reqId);
  return { PK, SK: `${IDEM_KEY_GENERATION}#${scope.actorSub}#${scope.routeId}` };
}

export function idemPutOp(scope: IdemScope, reqId: string, hash: string, response: StoredResponse, now: number): TxOp {
  const body = JSON.stringify(response);
  if (/X-Amz-(Signature|Credential)|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./i.test(body)) throw new KeyError('idempotent response must not contain signed URLs or tokens');
  if (Buffer.byteLength(body) > 300_000) throw new KeyError('idempotent response too large to store'); // 400KB item limit; large results must be job refs
  const item: Item = {
    ...idemKey(scope, reqId), entity: 'IDEM', requestHash: hash, response: response as unknown as AttrValue,
    createdAt: new Date(now).toISOString(), ttl: Math.floor(now / 1000) + IDEMPOTENCY_TTL_SECONDS, schema_version: SCHEMA_VERSION,
  };
  return { op: 'Put', table: 'main', item, cond: { kind: 'notExists' }, label: 'idem' };
}

/**
 * After the IDEM row (success response) was committed, a LATER side effect failed (e.g. the queue send): replace the stored response by the failure,
 * so a replay with the same key returns the failure instead of a phantom success. The caller has already given its counters back; the client retries with a NEW key.
 */
export function idemFailureOp(scope: IdemScope, reqId: string, response: StoredResponse): TxOp {
  return { op: 'Update', table: 'main', key: idemKey(scope, reqId), set: { response: response as unknown as AttrValue }, cond: { kind: 'exists' }, label: 'idem' };
}

export interface IdemWork { ops: TxOp[]; response: StoredResponse }
export interface IdemResult { replayed: boolean; response: StoredResponse }
/** Response headers marking a stored-response replay (`Idempotent-Replayed: true`); empty for a first execution. */
export const replayHeaders = (r: Pick<IdemResult, 'replayed'>): Record<string, string> => (r.replayed ? { [IDEMPOTENT_REPLAYED_HEADER]: IDEMPOTENT_REPLAYED_VALUE } : {});

function decide(existing: Item, hash: string, log: Logger | undefined, why: string): IdemResult {
  if (existing.requestHash !== hash) {
    log?.warn('idempotency key reused with different content', { why });
    throw new ApiError('IDEMPOTENCY_KEY_REUSED');
  }
  log?.info('idempotent replay', { why });
  return { replayed: true, response: existing.response as unknown as StoredResponse };
}

/**
 * Run `work` at most once per (scope, reqId). `work` must be side-effect free until its returned ops are committed (it only builds ops).
 * The IDEM put is op[0] of the same TransactWriteItems as the business ops.
 * CONTRACT: judge() runs on EVERY request before this (a revoked user never gets a stored response replayed).
 */
export async function runIdempotent(
  port: TxPort,
  a: { scope: IdemScope; reqId: string; input: IdemInput; now: number; log?: Logger },
  work: () => Promise<IdemWork>,
): Promise<IdemResult> {
  const key = idemKey(a.scope, a.reqId);
  const hash = requestHash(a.scope.routeId, a.input);
  const existing = await port.get('main', key);
  if (existing) return decide(existing, hash, a.log, 'pre-read');

  const { ops, response } = await work();
  const all: TxOp[] = [idemPutOp(a.scope, a.reqId, hash, response, a.now), ...ops];
  try {
    await runTx(port, all);
  } catch (e) {
    // race: someone committed the same reqId between our read and write -> re-read; never swallow silently
    if (e instanceof ApiError && e.code === 'CONFLICT') {
      const again = await port.get('main', key);
      if (again) return decide(again, hash, a.log, 'race');
    }
    throw e;
  }
  return { replayed: false, response };
}
// (TxCanceledError / mapTxCancellation are re-exported for adapters that run their own Tx.)
export { TxCanceledError, mapTxCancellation };
