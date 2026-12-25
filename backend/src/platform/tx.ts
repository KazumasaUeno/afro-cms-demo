// Transaction guard + cancellation mapping + DynamoDB expression compiler (no SDK types).
import { MAX_TX_OPS, TxCanceledError } from './ports.ts';
import type { AttrValue, Condition, TxOp, TxPort } from './ports.ts';
import { ApiError } from './errors.ts';
import { KeyError } from './keys.ts';

/** REQ-AWS-803: audit / form-access tables are append-only. Only Put + attribute_not_exists is allowed on them. */
export function assertAppendOnly(ops: readonly TxOp[]): void {
  for (const o of ops) {
    if (o.table === 'main') continue;
    if (o.op !== 'Put' || o.cond?.kind !== 'notExists') throw new KeyError(`append-only table ${o.table}: only Put with attribute_not_exists is allowed`);
  }
}

/** DynamoDB rejects two operations on the same item in one TransactWriteItems: refuse it before the wire (and in every fake that goes through runTx). */
export function assertDistinctKeys(ops: readonly TxOp[]): void {
  const seen = new Set<string>();
  for (const o of ops) {
    const k = o.op === 'Put' ? { PK: String(o.item.PK), SK: String(o.item.SK) } : o.key;
    const id = `${o.table}|${k.PK}|${k.SK}`;
    if (seen.has(id)) throw new KeyError(`two operations on the same item in one Tx: ${o.label}`);
    seen.add(id);
  }
}

/** The one way to run a Tx: size limit + append-only guard + cancellation -> ApiError. */
export async function runTx(port: TxPort, ops: TxOp[]): Promise<void> {
  if (ops.length === 0) return;
  if (ops.length > MAX_TX_OPS) throw new KeyError('transaction exceeds 100 operations');
  assertAppendOnly(ops);
  assertDistinctKeys(ops);
  try {
    await port.transact(ops);
  } catch (e) {
    if (e instanceof TxCanceledError) throw mapTxCancellation(ops, e.reasons);
    throw e;
  }
}

/** First failed op decides the error. label prefixes: version: -> 409 VERSION_CONFLICT, create: -> 409 ALREADY_EXISTS, other -> 409 CONFLICT. */
export function mapTxCancellation(ops: readonly TxOp[], reasons: readonly (string | null)[]): ApiError {
  for (let i = 0; i < ops.length; i++) {
    const r = reasons[i];
    if (r === null || r === undefined || r === 'None') continue;
    const label = ops[i]!.label;
    if (r === 'ConditionalCheckFailed') {
      if (label.startsWith('version:')) return new ApiError('VERSION_CONFLICT');
      if (label.startsWith('create:')) return new ApiError('ALREADY_EXISTS');
      return new ApiError('CONFLICT');
    }
    if (r === 'ThrottlingError' || r === 'ProvisionedThroughputExceeded') return new ApiError('UNAVAILABLE');
    return new ApiError('INTERNAL');
  }
  return new ApiError('INTERNAL');
}

// ---- expression compiler (for the future @aws-sdk adapter in U3*) ----
export interface DynamoExpr {
  UpdateExpression?: string;
  ConditionExpression?: string;
  ExpressionAttributeNames: Record<string, string>;
  ExpressionAttributeValues: Record<string, AttrValue>;
}

export function toDynamoExpr(op: TxOp): DynamoExpr {
  const names: Record<string, string> = {};
  const values: Record<string, AttrValue> = {};
  let n = 0;
  const nm = (a: string): string => { const k = `#n${n++}`; names[k] = a; return k; };
  const vl = (v: AttrValue): string => { const k = `:v${n++}`; values[k] = v; return k; };
  const out: DynamoExpr = { ExpressionAttributeNames: names, ExpressionAttributeValues: values };
  const cond = op.op === 'Check' ? op.cond : op.cond;
  if (cond) out.ConditionExpression = compileCond(cond, nm, vl);
  if (op.op === 'Update') {
    const parts: string[] = [];
    const sets = Object.entries(op.set ?? {}).map(([a, v]) => `${nm(a)} = ${vl(v)}`);
    const adds = Object.entries(op.add ?? {}).map(([a, v]) => `${nm(a)} ${vl(v)}`);
    const rems = (op.remove ?? []).map((a) => nm(a));
    if (sets.length) parts.push(`SET ${sets.join(', ')}`);
    if (adds.length) parts.push(`ADD ${adds.join(', ')}`);
    if (rems.length) parts.push(`REMOVE ${rems.join(', ')}`);
    out.UpdateExpression = parts.join(' ');
  }
  return out;
}
function compileCond(c: Condition, nm: (a: string) => string, vl: (v: AttrValue) => string): string {
  switch (c.kind) {
    case 'notExists': return `attribute_not_exists(${nm('PK')})`;
    case 'exists': return `attribute_exists(${nm('PK')})`;
    case 'attrEquals': return `${nm(c.attr)} = ${vl(c.value)}`;
    case 'attrEqualsOrAbsent': { const a = nm(c.attr); return `(attribute_not_exists(${a}) OR ${a} = ${vl(c.value)})`; }
    case 'all': if (c.of.length === 0) throw new KeyError('empty all-condition'); return c.of.map((x) => compileCond(x, nm, vl)).join(' AND '); // NO extra parentheses: DynamoDB rejects redundant ones (ValidationException) and every member already binds tighter than AND (attrEqualsOrAbsent carries its own)
  }
}
