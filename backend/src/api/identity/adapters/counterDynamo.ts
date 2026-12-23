// DynamoDB adapter for CounterStore (table cms-auth-counter). The client is injected (a DynamoDBDocumentClient in Lambda; a fake in tests).
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import type { CounterItem, CounterStore } from '../auth/lockStore.ts';

export interface DocClient { send(cmd: unknown): Promise<unknown> }
export function dynamoCounterStore(client: DocClient, tableName: string): CounterStore {
  return {
    async get(id) {
      const r = (await client.send(new GetCommand({ TableName: tableName, Key: { PK: id }, ConsistentRead: true }))) as { Item?: CounterItem };
      return r.Item ?? null;
    },
    async put(item, expectVer) {
      try {
        await client.send(new PutCommand({
          TableName: tableName, Item: item,
          ...(expectVer === null
            ? { ConditionExpression: 'attribute_not_exists(PK)' }
            : { ConditionExpression: '#v = :v', ExpressionAttributeNames: { '#v': 'ver' }, ExpressionAttributeValues: { ':v': expectVer } }),
        }));
        return true;
      } catch (e) {
        if (e instanceof Error && e.name === 'ConditionalCheckFailedException') return false;
        throw e; // anything else: the caller fails closed
      }
    },
  };
}
