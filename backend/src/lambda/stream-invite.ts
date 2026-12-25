// Lambda entry: stream-invite (the ONE cms-main Streams reader we keep for invite + projection; a 3rd reader would be throttled). Handler: stream-invite.handler.
// Runs invite-revoke (Cognito delete) and the projection (USER#/ORG#/PROJ# feed) independently; ReportBatchItemFailures. Env: dataPorts + USER_POOL_ID (MAIN_TABLE AUDIT_TABLE are in dataPorts' env).
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { createLogger } from '../platform/redact.ts';
import { cognitoAdminPort } from '../api/identity/adapters/cognitoAdmin.ts';
import { inviteRevoked } from '../api/identity/handlers/signup.ts';
import type { StreamEvent } from '../api/identity/handlers/signup.ts';
import { handleMainStream } from '../jobs/projection.ts';
import type { ProjStreamEvent } from '../jobs/projection.ts';
import { handler as projectionHandler } from './projection.ts';
import { dataPorts, sink } from './wiring.ts';
const invite = (e: StreamEvent) => inviteRevoked({ ports: dataPorts(), cognito: cognitoAdminPort(new CognitoIdentityProviderClient({}), { userPoolId: process.env.USER_POOL_ID as string }), log: createLogger(sink, { requestId: 'invite-stream', fn: 'stream-invite' }) }, e);
const log = createLogger(sink, { requestId: 'main-stream', fn: 'stream-invite' });
export const handler = (e: ProjStreamEvent) => handleMainStream({ invite: (ev) => invite(ev as StreamEvent), projection: projectionHandler }, e, log);
