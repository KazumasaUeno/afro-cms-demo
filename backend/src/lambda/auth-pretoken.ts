// Lambda entry: auth-pretoken. Handler: auth-pretoken.handler. Env: see auth-wiring.ts
import { preTokenGeneration } from '../api/identity/auth/triggers.ts';
import { authDeps } from './auth-wiring.ts';
let d: ReturnType<typeof authDeps> | undefined;
export const handler = (e: Parameters<typeof preTokenGeneration>[1]) => preTokenGeneration((d ??= authDeps('auth-pretoken')), e);
