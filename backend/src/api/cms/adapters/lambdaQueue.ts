// CmsQueue over an asynchronous Lambda invoke of cms-worker (InvocationType Event: AWS retries a failed run twice). Used until an SQS client is approved; the worker accepts both shapes.
import { InvokeCommand } from '@aws-sdk/client-lambda';
import type { LambdaClient } from '@aws-sdk/client-lambda';
import type { CmsQueue } from '../services.ts';

export function lambdaQueue(client: LambdaClient, functionName: string): CmsQueue {
  return { async send(msg) { await client.send(new InvokeCommand({ FunctionName: functionName, InvocationType: 'Event', Payload: Buffer.from(JSON.stringify({ messages: [msg] })) })); } };
}
