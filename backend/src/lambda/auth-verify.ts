// Lambda entry: auth-verify. Handler: auth-verify.handler. Env: see auth-wiring.ts
import { verifyAuthChallenge } from '../api/identity/auth/triggers.ts';
import { authDeps } from './auth-wiring.ts';
let d: ReturnType<typeof authDeps> | undefined;
export const handler = (e: Parameters<typeof verifyAuthChallenge>[1]) => verifyAuthChallenge((d ??= authDeps('auth-verify')), e);
