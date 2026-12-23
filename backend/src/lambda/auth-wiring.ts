// Shared composition for the four CUSTOM_AUTH / Pre Token triggers. Env: COUNTER_TABLE USER_POOL_ID INTERNAL_CLIENT_ID MAIL_FROM [SUPPRESS_ADMIN_SCOPE=false to disable] [FAILURE_FLOOR_MS]
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import { createLogger } from '../platform/redact.ts';
import { cognitoAuthPort } from '../api/identity/adapters/cognitoAuth.ts';
import { dynamoCounterStore } from '../api/identity/adapters/counterDynamo.ts';
import { DEFAULT_FAILURE_FLOOR_MS } from '../api/identity/auth/triggers.ts';
import type { AuthDeps } from '../api/identity/auth/triggers.ts';
import { lockMailer } from '../api/identity/auth/lockMail.ts';
import { sesMailer } from '../api/common/ses.ts';
import { sink } from './wiring.ts';

const need = (k: string): string => { const v = process.env[k]; if (!v) throw new Error(`missing env ${k}`); return v; };
export function authDeps(fn: string): AuthDeps {
  const mail = sesMailer(new SESv2Client({}), { from: need('MAIL_FROM') });
  const cognito = cognitoAuthPort(new CognitoIdentityProviderClient({}), { userPoolId: need('USER_POOL_ID'), internalClientId: need('INTERNAL_CLIENT_ID') });
  const log = createLogger(sink, { requestId: fn, fn });
  return {
    store: dynamoCounterStore(DynamoDBDocumentClient.from(new DynamoDBClient({})), need('COUNTER_TABLE')),
    cognito, mailer: lockMailer(cognito, mail, log), // pool is username-only: the address comes from AdminGetUser, not from the username
    now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), log,
    floorMs: Number(process.env.FAILURE_FLOOR_MS ?? DEFAULT_FAILURE_FLOOR_MS), suppressAdminScope: process.env.SUPPRESS_ADMIN_SCOPE !== 'false', // D2: provisional true for stg
  };
}
