// Lambda entry: auth-define. Handler: auth-define.handler. Env: see auth-wiring.ts
import { defineAuthChallenge } from '../api/identity/auth/triggers.ts';
import { authDeps } from './auth-wiring.ts';
let d: ReturnType<typeof authDeps> | undefined;
export const handler = (e: Parameters<typeof defineAuthChallenge>[1]) => defineAuthChallenge((d ??= authDeps('auth-define')), e);
