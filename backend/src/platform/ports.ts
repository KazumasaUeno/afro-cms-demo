// Ports: the platform layer talks to DynamoDB / STS only through these (AWS SDK is not an approved dependency yet; plan 6.1).
// U3* implement TxPort with @aws-sdk/lib-dynamodb once approved; `toDynamoExpr` (expr.ts) produces the expression strings.

export type AttrValue = string | number | boolean | null | AttrValue[] | { [k: string]: AttrValue };
export type Item = Record<string, AttrValue>;
export type TableKey = 'main' | 'audit' | 'formAccess';
export interface Key { PK: string; SK: string }

/** Structured (not string) conditions so tests/fakes can evaluate them and the real adapter can compile them. */
export type Condition =
  | { kind: 'notExists' } // attribute_not_exists(PK)
  | { kind: 'exists' } // attribute_exists(PK)
  | { kind: 'attrEquals'; attr: string; value: AttrValue }
  | { kind: 'attrEqualsOrAbsent'; attr: string; value: AttrValue } // (attribute_not_exists(a) OR a = v): counters / flags that old items do not have yet
  | { kind: 'all'; of: Condition[] }; // AND of the parts: ONE ConditionExpression per item (DynamoDB allows one op per item per Tx)

export type TxOp =
  | { op: 'Put'; table: TableKey; item: Item; cond?: Condition; label: string }
  | { op: 'Update'; table: TableKey; key: Key; set?: Record<string, AttrValue>; add?: Record<string, number>; remove?: string[]; cond?: Condition; label: string }
  | { op: 'Check'; table: TableKey; key: Key; cond: Condition; label: string }
  /** Main table only (assertAppendOnly rejects it on audit/formAccess). Used for membership removal and the reservation sweep. */
  | { op: 'Delete'; table: TableKey; key: Key; cond?: Condition; label: string };

/** Label convention used by mapTxCancellation: 'version:<what>' | 'create:<what>' | 'idem' | 'state:<what>' | anything else. */

export class TxCanceledError extends Error {
  reasons: (string | null)[]; // index-aligned with the TxOp[]; null = that item did not fail
  constructor(reasons: (string | null)[]) {
    super('transaction canceled');
    this.name = 'TxCanceledError';
    this.reasons = reasons;
  }
}

export interface TxPort {
  /** Strongly consistent read. */
  get(table: TableKey, key: Key): Promise<Item | null>;
  /** TransactWriteItems. Throws TxCanceledError on condition failure. At most 100 ops (checked by callers). */
  transact(ops: TxOp[]): Promise<void>;
}

export const MAX_TX_OPS = 100;

// ---- STS broker port (credentials.ts) ----
export interface Credentials { accessKeyId: string; secretAccessKey: string; sessionToken: string; expiration: number }
export type CredentialRequest =
  | { kind: 'tenant'; orgId: string; sessionName: string; tags: { org: string } }
  | { kind: 'global'; caller: string; sessionName: string };
export interface StsBrokerPort { assume(req: CredentialRequest): Promise<Credentials> }

export interface Clock { now(): number } // epoch ms
export const systemClock: Clock = { now: () => Date.now() };
