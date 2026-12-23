// DynamoDB adapter for DataPort (lib-dynamodb command shapes). The client is injected (one per credential): a DynamoDBDocumentClient in Lambda, a fake in tests.
// All expressions come from tx.ts toDynamoExpr (single compiler). Cancellation reasons are mapped to TxCanceledError so runTx/mapTxCancellation decide the API error.
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DataPort, QueryReq, QueryRes } from './data.ts';
import { ApiError } from '../../platform/errors.ts';
import { TxCanceledError } from '../../platform/ports.ts';
import type { Item, Key, TableKey, TxOp } from '../../platform/ports.ts';
import { toDynamoExpr } from '../../platform/tx.ts';

export interface DocClient { send(cmd: unknown): Promise<unknown> }
export type TableNames = Record<TableKey, string>;

const nonEmpty = <T extends object>(o: T): T | undefined => (Object.keys(o).length ? o : undefined);
const enc = (k: unknown): string => Buffer.from(JSON.stringify(k)).toString('base64url');
function dec(c: string): Record<string, unknown> {
  try { const v = JSON.parse(Buffer.from(c, 'base64url').toString('utf8')) as unknown; if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>; } catch { /* fallthrough */ }
  throw new ApiError('VALIDATION_FAILED', { details: { param: 'cursor' } });
}

export function toTransactItem(op: TxOp, tables: TableNames): Record<string, unknown> {
  const e = toDynamoExpr(op);
  const common = {
    ...(e.ConditionExpression ? { ConditionExpression: e.ConditionExpression } : {}),
    ...(nonEmpty(e.ExpressionAttributeNames) ? { ExpressionAttributeNames: e.ExpressionAttributeNames } : {}),
    ...(nonEmpty(e.ExpressionAttributeValues) ? { ExpressionAttributeValues: e.ExpressionAttributeValues } : {}),
  };
  const TableName = tables[op.table];
  if (op.op === 'Put') return { Put: { TableName, Item: op.item, ...common } };
  if (op.op === 'Update') return { Update: { TableName, Key: op.key, UpdateExpression: e.UpdateExpression, ...common } };
  if (op.op === 'Delete') return { Delete: { TableName, Key: op.key, ...common } };
  return { ConditionCheck: { TableName, Key: op.key, ...common } };
}

export function dynamoDataPort(client: DocClient, tables: TableNames): DataPort {
  return {
    async get(table: TableKey, key: Key): Promise<Item | null> {
      const r = (await client.send(new GetCommand({ TableName: tables[table], Key: key, ConsistentRead: true }))) as { Item?: Item };
      return r.Item ?? null;
    },
    async transact(ops: TxOp[]): Promise<void> {
      try {
        await client.send(new TransactWriteCommand({ TransactItems: ops.map((o) => toTransactItem(o, tables)) as never }));
      } catch (e) {
        const x = e as { name?: string; CancellationReasons?: { Code?: string }[] };
        if (x?.name === 'TransactionCanceledException' && Array.isArray(x.CancellationReasons)) throw new TxCanceledError(x.CancellationReasons.map((r) => (r.Code && r.Code !== 'None' ? r.Code : null)));
        throw e;
      }
    },
    async query(q: QueryReq): Promise<QueryRes> {
      const pkAttr = q.index ? `${q.index}PK` : 'PK';
      const skAttr = q.index ? `${q.index}SK` : 'SK';
      const r = (await client.send(new QueryCommand({
        TableName: tables[q.table], ...(q.index ? { IndexName: q.index } : {}),
        KeyConditionExpression: q.skPrefix === undefined ? '#p = :p' : '#p = :p AND begins_with(#s, :s)',
        ExpressionAttributeNames: q.skPrefix === undefined ? { '#p': pkAttr } : { '#p': pkAttr, '#s': skAttr },
        ExpressionAttributeValues: q.skPrefix === undefined ? { ':p': q.pk } : { ':p': q.pk, ':s': q.skPrefix },
        Limit: q.limit, ...(q.cursor ? { ExclusiveStartKey: dec(q.cursor) } : {}),
        // GSIs are eventually consistent only; base-table queries are strongly consistent.
        ...(q.index ? {} : { ConsistentRead: true }),
      }))) as { Items?: Item[]; LastEvaluatedKey?: Record<string, unknown> };
      return { items: r.Items ?? [], ...(r.LastEvaluatedKey ? { nextCursor: enc(r.LastEvaluatedKey) } : {}) };
    },
  };
}
