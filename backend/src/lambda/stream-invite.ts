// Lambda entry: stream-invite (DynamoDB Streams on cms-main, filter INVITE#). Handler: stream-invite.handler. Env: dataPorts + USER_POOL_ID
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { createLogger } from '../platform/redact.ts';
import { cognitoAdminPort } from '../api/identity/adapters/cognitoAdmin.ts';
import { inviteRevoked } from '../api/identity/handlers/signup.ts';
import type { StreamEvent } from '../api/identity/handlers/signup.ts';
import { dataPorts, sink } from './wiring.ts';
export const handler = (e: StreamEvent) => inviteRevoked({ ports: dataPorts(), cognito: cognitoAdminPort(new CognitoIdentityProviderClient({}), { userPoolId: process.env.USER_POOL_ID as string }), log: createLogger(sink, { requestId: 'invite-stream', fn: 'stream-invite' }) }, e);
