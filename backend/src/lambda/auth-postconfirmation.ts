// Lambda entry: auth-postconfirmation (claimInvite). Handler: auth-postconfirmation.handler. Needs global + tenant credentials (see report). Env: dataPorts + [AFRO_ORG_ID]
import { createLogger } from '../platform/redact.ts';
import { claimInvite } from '../api/identity/handlers/signup.ts';
import { dataPorts, sink } from './wiring.ts';
export const handler = (e: Parameters<typeof claimInvite>[1]) => claimInvite({ ports: dataPorts(), now: Date.now, log: createLogger(sink, { requestId: 'claim', fn: 'auth-postconfirmation' }), ...(process.env.AFRO_ORG_ID ? { afroOrgId: process.env.AFRO_ORG_ID } : {}) }, e);
