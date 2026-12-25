// The signed-in API client, for repositories (part 2). null while signed out / under Firebase.
import type { ApiClient } from '../api/client';
let current: ApiClient | null = null;
export function setApiClient(c: ApiClient | null): void { current = c; }
export function getApiClient(): ApiClient {
  if (!current) throw new Error('not signed in');
  return current;
}
