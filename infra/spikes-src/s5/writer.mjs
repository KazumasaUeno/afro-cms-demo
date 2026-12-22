// 書き込み Lambda: 常に attribute_not_exists(PK)。
import { DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb';
const ddb = new DynamoDBClient({});
export const handler = async (event) => {
  await ddb.send(new PutItemCommand({
    TableName: process.env.TABLE,
    Item: { PK: { S: event.pk }, SK: { S: event.sk }, body: { S: event.body ?? 'synthetic' } },
    ConditionExpression: 'attribute_not_exists(PK)',
  }));
  return { ok: true };
};
