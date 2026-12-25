// Lambda entry: projection (DynamoDB Streams on cms-main AND cms-audit, ReportBatchItemFailures). Handler: projection.handler.
// Own role (NOT via the broker / global role): Put/Delete on PROJ#* USER#* only, GetItem for PROJ#{p}/MAP. Env: MAIN_TABLE AUDIT_TABLE (AWS_REGION + role credentials from the runtime).
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { requireEnv as env } from '../platform/env.ts';
import { createLogger } from '../platform/redact.ts';
import { handleProjection } from '../jobs/projection.ts';
import type { ProjStreamEvent, ProjectionDeps } from '../jobs/projection.ts';
import { sink } from './wiring.ts';

let deps: ProjectionDeps | undefined;
function build(): ProjectionDeps {
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const TableName = env('MAIN_TABLE');
  return {
    tableNames: { main: TableName, audit: env('AUDIT_TABLE') },
    log: createLogger(sink, { requestId: 'projection', fn: 'projection' }),
    io: {
      getMap: async (p) => ((await doc.send(new GetCommand({ TableName, Key: { PK: `PROJ#${p}`, SK: 'MAP' }, ConsistentRead: true }))).Item ?? null) as never,
      put: async (Item) => { await doc.send(new PutCommand({ TableName, Item })); },
      del: async (Key) => { await doc.send(new DeleteCommand({ TableName, Key })); },
    },
  };
}
export const handler = (ev: ProjStreamEvent) => handleProjection(deps ??= build(), ev);
