// The signed-in API client, for repositories (part 2). null while signed out / under Firebase.
import type { ApiClient } from '../api/client';
let current: ApiClient | null = null;
export function setApiClient(c: ApiClient | null): void { current = c; }
export function getApiClient(): ApiClient {
  if (!current) throw new Error('not signed in');
  return current;
}

/** The Cognito ID token source for the realtime socket (the same refresh path as the API client). */
let tokenGetter: (() => Promise<string | null>) | null = null;
export function setTokenGetter(g: (() => Promise<string | null>) | null): void { tokenGetter = g; }
export async function getIdToken(): Promise<string> {
  const t = tokenGetter ? await tokenGetter() : null;
  if (!t) throw new Error('no token');
  return t;
}
export const hasApiClient = (): boolean => current !== null;
