// Map the AWS API error body ({error:{code,reason,details}}) to the Firebase-style shape every screen already understands:
// `code` = 'aborted' | 'resource-exhausted' | 'permission-denied' | 'failed-precondition' | 'unavailable' ..., `message` = the reason (kebab-case),
// `details` kept. Existing text tables key on `${code}:${message}` or on code only (aiDraftState, design.ts, useWrite). Unknown reasons fall to the default text (errors.ts CLIENT RULE).

export interface ApiErrorEnvelope {
  error?: { code?: string; message?: string; requestId?: string; reason?: string; details?: Record<string, unknown> };
}
export type SessionEnd = 'expired' | 'idle' | 'locked';

export class AwsApiError extends Error {
  code: string;
  details?: Record<string, unknown>;
  status: number;
  apiCode: string;
  reason?: string;
  requestId?: string;
  /** Seconds from Retry-After (429 / 503), when present. */
  retryAfter?: number;
  /** Set when the session must end (401, IDLE_TIMEOUT, ACCOUNT_LOCKED_ADMIN): the caller keeps the input and goes through signOut(reason). */
  sessionEnd?: SessionEnd;
  constructor(code: string, message: string, status: number, apiCode: string) {
    super(message);
    this.name = 'AwsApiError';
    this.code = code;
    this.status = status;
    this.apiCode = apiCode;
  }
}

const kebab = (s: string): string => s.toLowerCase().replace(/_/g, '-');

export function parseRetryAfter(v: string | null | undefined): number | undefined {
  if (v == null || !/^\d{1,5}$/.test(v.trim())) return undefined;
  return Number(v.trim());
}

export function mapApiError(status: number, body: unknown, retryAfterHeader?: string | null): AwsApiError {
  const e = (body && typeof body === 'object' ? (body as ApiErrorEnvelope).error : undefined) ?? {};
  const apiCode = typeof e.code === 'string' ? e.code : '';
  const reason = typeof e.reason === 'string' ? e.reason : undefined;
  const details = e.details && typeof e.details === 'object' ? e.details : undefined;
  let code = 'internal';
  let message = 'internal';
  let sessionEnd: SessionEnd | undefined;

  if (status === 401 || apiCode === 'UNAUTHENTICATED') { code = 'unauthenticated'; message = 'unauthenticated'; sessionEnd = 'expired'; }
  else if (status === 403 || apiCode === 'FORBIDDEN') {
    code = 'permission-denied'; message = reason ? kebab(reason) : 'permission-denied';
    if (reason === 'IDLE_TIMEOUT') { code = 'unauthenticated'; sessionEnd = 'idle'; }
    else if (reason === 'ACCOUNT_LOCKED_ADMIN') { code = 'unauthenticated'; sessionEnd = 'locked'; }
  }
  else if (status === 400) { code = 'invalid-argument'; message = 'validation-failed'; }
  else if (status === 404) { code = 'not-found'; message = 'not-found'; }
  else if (status === 409) {
    if (apiCode === 'ALREADY_EXISTS') { code = 'already-exists'; message = 'already-exists'; }
    else if (apiCode === 'VERSION_CONFLICT') { code = 'aborted'; message = 'version-conflict'; }
    else if (reason === 'MOVING') { code = 'aborted'; message = 'moving'; }
    else if (typeof details?.reason === 'string') { code = 'failed-precondition'; message = String(details.reason); } // precondition reason passthrough
    else { code = 'aborted'; message = 'conflict'; }
  }
  else if (status === 422) { code = 'invalid-argument'; message = 'idempotency-key-reused'; }
  else if (status === 429) {
    code = 'resource-exhausted';
    if (reason === 'QUOTA_EXCEEDED') message = typeof details?.quota === 'string' ? `quota-${details.quota}` : typeof details?.scope === 'string' ? `quota-${details.scope}` : 'quota-exceeded'; // details.quota (project-day / user-day / project-month / global-month / cycle) matches the existing texts (aiDraftState.ts START_ERRORS); scope (day|month|project|user) is the coarse fallback
    else message = 'throttled';
  }
  else if (status === 503 || apiCode === 'UNAVAILABLE') {
    if (reason === 'FEATURE_OFF') { code = 'failed-precondition'; message = 'feature-disabled'; }
    else { code = 'unavailable'; message = reason ? kebab(reason) : 'unavailable'; }
  }
  const err = new AwsApiError(code, message, status, apiCode);
  if (reason) err.reason = reason;
  if (details) err.details = details;
  if (typeof e.requestId === 'string') err.requestId = e.requestId;
  const ra = parseRetryAfter(retryAfterHeader);
  if (ra !== undefined) err.retryAfter = ra;
  if (sessionEnd) err.sessionEnd = sessionEnd;
  return err;
}

/** fetch itself failed (offline, DNS, CORS): same as Firebase's `unavailable`. */
export function networkError(): AwsApiError {
  return new AwsApiError('unavailable', 'network-request-failed', 0, '');
}

/** Retry once with the same key only for transient reasons (P0-6). QUOTA_EXCEEDED is never retried. */
export function isRetryable(e: AwsApiError): boolean {
  return (e.status === 429 && e.reason !== 'QUOTA_EXCEEDED') || (e.status === 409 && e.reason === 'MOVING');
}
