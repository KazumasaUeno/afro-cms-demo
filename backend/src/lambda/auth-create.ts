// Lambda entry: auth-create. Handler: auth-create.handler. Env: see auth-wiring.ts
import { createAuthChallenge } from '../api/identity/auth/triggers.ts';
import { authDeps } from './auth-wiring.ts';
let d: ReturnType<typeof authDeps> | undefined;
export const handler = (e: Parameters<typeof createAuthChallenge>[1]) => createAuthChallenge((d ??= authDeps('auth-create')), e);
