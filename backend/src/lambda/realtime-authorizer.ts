// Lambda entry: realtime-authorizer (AppSync Events authorizer for the `internal` and `customer` namespaces, all of connect/subscribe/publish).
// Handler: realtime-authorizer.handler. Env: USER_POOL_ID USER_POOL_CLIENT_IDS(comma list) COUNTER_TABLE MAIN_TABLE AUDIT_TABLE FORM_ACCESS_TABLE BROKER_FUNCTION GLOBAL_ROLE_ARN
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { dynamoCounterStore } from '../api/identity/adapters/counterDynamo.ts';
import { createLogger } from '../platform/redact.ts';
import { authorizeRealtime } from '../realtime/authorizer.ts';
import type { AuthEvent } from '../realtime/authorizer.ts';
import { jwksKeyStore, jwtVerifier } from '../realtime/jwt.ts';
import { dataPorts, sink } from './wiring.ts';

const need = (k: string): string => { const v = process.env[k]; if (!v) throw new Error(`missing env ${k}`); return v; };
let deps: Parameters<typeof authorizeRealtime>[0] | undefined;
function init(): Parameters<typeof authorizeRealtime>[0] {
  const issuer = `https://cognito-idp.${need('AWS_REGION')}.amazonaws.com/${need('USER_POOL_ID')}`;
  return {
    jwt: jwtVerifier({ issuer, clientIds: need('USER_POOL_CLIENT_IDS').split(',').map((s) => s.trim()).filter(Boolean), now: Date.now, getKey: jwksKeyStore(`${issuer}/.well-known/jwks.json`, Date.now) }),
    ports: dataPorts(), counter: dynamoCounterStore(DynamoDBDocumentClient.from(new DynamoDBClient({})), need('COUNTER_TABLE')), now: Date.now,
    log: createLogger(sink, { requestId: 'realtime-authorizer', fn: 'realtime-authorizer' }),
  };
}
export const handler = (ev: AuthEvent) => authorizeRealtime(deps ??= init(), ev);
