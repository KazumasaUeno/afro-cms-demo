// Lambda entry: auth-presignup (Cognito PreSignUp). Handler: auth-presignup.handler. Needs a read-only INVITE# credential (see report). Env: as wiring dataPorts.
import { createLogger } from '../platform/redact.ts';
import { preSignUp } from '../api/identity/handlers/signup.ts';
import { dataPorts, sink } from './wiring.ts';
export const handler = (e: Parameters<typeof preSignUp>[1]) => preSignUp({ ports: dataPorts(), now: Date.now, log: createLogger(sink, { requestId: 'presignup', fn: 'auth-presignup' }) }, e);
