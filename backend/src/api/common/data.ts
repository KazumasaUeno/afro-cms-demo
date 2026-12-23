// DataPort = TxPort + Query (list routes). Handlers see only this; the DynamoDB adapter (dynamoTx.ts) and test fakes implement it.
import type { Item, TableKey, TxPort } from '../../platform/ports.ts';

export interface QueryReq {
  table: TableKey;
  /** Partition value. With `index` it is the GSI partition value (GSI1PK / GSI2PK). */
  pk: string;
  index?: 'GSI1' | 'GSI2';
  skPrefix?: string;
  limit: number;
  /** Opaque (base64url of LastEvaluatedKey). Produced by the adapter only. */
  cursor?: string;
}
export interface QueryRes { items: Item[]; nextCursor?: string }
export interface DataPort extends TxPort { query(q: QueryReq): Promise<QueryRes> }

/** Which credential a port carries. tenant(orgId) is built from a tenant STS credential, global() from the global one. */
export interface DataPorts { tenant(orgId: string): DataPort; global(): DataPort }
