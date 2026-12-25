// AWS API client (plain fetch, no dependency). Contract: backend/contracts/{routes,protocol,errors}.ts.
//  - Authorization: Bearer <Cognito ID token>; X-Active-Org when the caller picked a company (client users)
//  - every write carries Idempotency-Key (stable across the single automatic retry AND across a user re-click when the caller passes `key`)
//  - If-Match-Version from the last X-Version / body.ver seen for the same path (P0-2: the version comes from OUR response, not from a signal)
//  - errors -> AwsApiError (Firebase-style code/message, errors.ts); 429 THROTTLED / 409 MOVING retried ONCE after Retry-After (P0-6)
//  - 401 / IDLE_TIMEOUT / ACCOUNT_LOCKED_ADMIN -> onSessionEnd (the caller keeps the input and signs out with the reason)
import { AwsApiError, isRetryable, mapApiError, networkError, type SessionEnd } from './errors';
import { apiSucceeded, setBackendNotice } from '../notice';

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export interface JobRef { jobId: string; kind: string; statusUrl: string }
export interface ApiResult<T = unknown> {
  status: number;
  body: T;
  /** X-Version of the response (new version after a versioned write). */
  version?: number;
  /** 202: the job to poll. */
  job?: JobRef;
  replayed: boolean;
}
export interface RequestOptions {
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  /** Idempotency key of the user's intent. Omit = a fresh key for this call. Pass the same key when the user retries the same action. */
  key?: string;
  /** 'auto' = last known version of this path; number = explicit; undefined = header not sent. */
  ifMatch?: 'auto' | number;
  /** Override the path used for version bookkeeping (default: the request path). */
  versionKey?: string;
  /** Do not apply the automatic Retry-After retry. */
  noRetry?: boolean;
}
export interface ClientDeps {
  baseUrl: string;
  getToken(): Promise<string | null>;
  getActiveOrg?(): string | undefined;
  fetchFn?: typeof fetch;
  sleep?(ms: number): Promise<void>;
  newKey?(): string;
  /** The session cannot continue. Called before the error is thrown. */
  onSessionEnd?(why: SessionEnd, request: { method: Method; path: string; body?: unknown }): void;
  /** 403 MFA_REQUIRED (enroll, then refresh the token). */
  onMfaRequired?(): void;
  /** Max seconds waited for Retry-After (bigger values are not auto-retried). */
  maxAutoRetrySeconds?: number;
}

export const defaultKey = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`.padEnd(16, '0'));
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createApiClient(deps: ClientDeps) {
  const f = deps.fetchFn ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const sleep = deps.sleep ?? defaultSleep;
  const newKey = deps.newKey ?? defaultKey;
  const versions = new Map<string, number>();
  const maxWait = deps.maxAutoRetrySeconds ?? 30;

  const url = (path: string, query?: RequestOptions['query']): string => {
    const q = Object.entries(query ?? {}).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');
    return `${deps.baseUrl}${path}${q ? `?${q}` : ''}`;
  };

  async function once<T>(method: Method, path: string, o: RequestOptions, key: string | undefined): Promise<ApiResult<T>> {
    const token = await deps.getToken();
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const org = deps.getActiveOrg?.();
    if (org) headers['X-Active-Org'] = org;
    if (key) headers['Idempotency-Key'] = key;
    const vk = o.versionKey ?? path;
    const ver = o.ifMatch === 'auto' ? versions.get(vk) : o.ifMatch;
    if (ver !== undefined) headers['If-Match-Version'] = String(ver);
    let init: RequestInit = { method, headers };
    if (o.body !== undefined) { headers['Content-Type'] = 'application/json'; init = { ...init, body: JSON.stringify(o.body) }; }
    let res: Response;
    try { res = await f(url(path, o.query), init); } catch { throw networkError(); }
    let body: unknown = undefined;
    const text = await res.text().catch(() => '');
    if (text) { try { body = JSON.parse(text); } catch { body = undefined; } }
    if (!res.ok) throw mapApiError(res.status, body, res.headers.get('Retry-After'));
    const xv = res.headers.get('X-Version');
    const version = xv !== null && /^\d+$/.test(xv) ? Number(xv) : undefined;
    const bodyVer = body && typeof body === 'object' && typeof (body as { ver?: unknown }).ver === 'number' ? (body as { ver: number }).ver : undefined;
    const known = version ?? (method === 'GET' ? bodyVer : undefined);
    if (known !== undefined) versions.set(vk, known);
    const result: ApiResult<T> = { status: res.status, body: body as T, replayed: res.headers.get('Idempotent-Replayed') === 'true' };
    if (version !== undefined) result.version = version;
    if (res.status === 202 && body && typeof body === 'object' && typeof (body as JobRef).jobId === 'string') result.job = body as JobRef;
    return result;
  }

  async function request<T = unknown>(method: Method, path: string, o: RequestOptions = {}): Promise<ApiResult<T>> {
    const key = method === 'GET' ? undefined : (o.key ?? newKey());
    try {
      let r: ApiResult<T>;
      try {
        r = await once<T>(method, path, o, key);
      } catch (e) {
        if (!(e instanceof AwsApiError) || o.noRetry || !isRetryable(e)) throw e;
        const wait = e.retryAfter ?? 5;
        if (wait > maxWait) throw e;
        await sleep(wait * 1000);
        r = await once<T>(method, path, o, key); // SAME key: a replay answers with the first outcome
      }
      apiSucceeded(method);
      return r;
    } catch (e) {
      if (e instanceof AwsApiError) {
        if (e.reason === 'MIGRATION_READONLY') setBackendNotice('readonly', 'api');
        else if (e.reason === 'MAINTENANCE') setBackendNotice('maintenance', 'api');
        // 409 VERSION_CONFLICT: the server says which version is current; the re-read that follows confirms it (a retry never sends the stale one)
        const cv = e.code === 'aborted' ? e.details?.currentVersion : undefined;
        if (typeof cv === 'number' && Number.isInteger(cv) && cv >= 0) versions.set(o.versionKey ?? path, cv);
        if (e.sessionEnd) deps.onSessionEnd?.(e.sessionEnd, { method, path, body: o.body });
        if (e.reason === 'MFA_REQUIRED') deps.onMfaRequired?.();
      }
      throw e;
    }
  }

  /** Read every page of a list route (P0-8: the screens have no "load more"). Guarded by a page cap. */
  async function listAll<T>(path: string, query: RequestOptions['query'] = {}, maxPages = 50): Promise<T[]> {
    const items: T[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < maxPages; i += 1) {
      const r = await request<{ items?: T[]; nextCursor?: string }>('GET', path, { query: { ...query, limit: 200, cursor } });
      items.push(...(r.body?.items ?? []));
      cursor = r.body?.nextCursor;
      if (!cursor) return items;
    }
    return items;
  }

  return {
    request,
    get: <T = unknown>(path: string, query?: RequestOptions['query']) => request<T>('GET', path, { query }),
    send: <T = unknown>(method: Exclude<Method, 'GET'>, path: string, o: RequestOptions = {}) => request<T>(method, path, o),
    listAll,
    /** Last known version of a path (from X-Version or body.ver). */
    versionOf: (path: string): number | undefined => versions.get(path),
    forgetVersion: (path: string) => { versions.delete(path); },
  };
}
export type ApiClient = ReturnType<typeof createApiClient>;
