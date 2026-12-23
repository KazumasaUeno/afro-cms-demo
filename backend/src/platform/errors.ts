import { ERROR_STATUS, REASON_CODES, RETRY_AFTER_DEFAULTS, REQUEST_ID_HEADER, RETRY_AFTER_HEADER } from '../../contracts/index.ts';
import type { ApiErrorBody, ErrorCode, ErrorReason, ForbiddenReason } from '../../contracts/index.ts';

const MESSAGES: Record<ErrorCode, string> = {
  VALIDATION_FAILED: 'The request is invalid.',
  UNAUTHENTICATED: 'Authentication is required.',
  FORBIDDEN: 'You do not have permission.',
  NOT_FOUND: 'Not found.',
  VERSION_CONFLICT: 'The item was changed by someone else. Reload and retry.',
  ALREADY_EXISTS: 'The item already exists.',
  CONFLICT: 'The request conflicts with the current state.',
  IDEMPOTENCY_KEY_REUSED: 'This request id was already used for a different request.',
  RATE_LIMITED: 'Too many requests.',
  INTERNAL: 'Internal error.',
  UNAVAILABLE: 'Temporarily unavailable.',
};

export class ApiError extends Error {
  code: ErrorCode;
  reason?: ErrorReason;
  details?: Record<string, string | number | boolean>;
  /** Seconds for the Retry-After header (429/503 only). */
  retryAfter?: number;
  constructor(code: ErrorCode, opts: { reason?: ErrorReason; details?: Record<string, string | number | boolean>; retryAfter?: number; cause?: unknown } = {}) {
    super(MESSAGES[code]); // fixed message: never embeds request values (REQ-AWS-805)
    this.name = 'ApiError';
    this.code = code;
    if (opts.reason) {
      if (!REASON_CODES[opts.reason].includes(code)) throw new Error(`reason ${opts.reason} is not allowed on ${code}`); // programming error, never user-triggered
      this.reason = opts.reason;
    }
    if (opts.details) this.details = opts.details;
    if (opts.retryAfter !== undefined) this.retryAfter = Math.max(1, Math.floor(opts.retryAfter));
    if (opts.cause !== undefined) (this as { cause?: unknown }).cause = opts.cause;
  }
  get status(): number { return ERROR_STATUS[this.code]; }
}

export function errorBody(err: ApiError, requestId: string): ApiErrorBody {
  const body: ApiErrorBody = { error: { code: err.code, message: err.message, requestId } };
  if (err.reason) body.error.reason = err.reason;
  if (err.details) body.error.details = err.details;
  return body;
}

export interface HttpErrorResponse { statusCode: number; body: ApiErrorBody; headers: Record<string, string>; internal: boolean }
function headersFor(e: ApiError, requestId: string): Record<string, string> {
  const h: Record<string, string> = { [REQUEST_ID_HEADER]: requestId };
  const ra = e.retryAfter ?? RETRY_AFTER_DEFAULTS[e.code];
  if ((e.code === 'RATE_LIMITED' || e.code === 'UNAVAILABLE') && ra !== undefined) h[RETRY_AFTER_HEADER] = String(ra);
  return h;
}

/** Any thrown value -> HTTP response (+ headers: X-Request-Id always, Retry-After on 429/503). Unknown errors become a bare 500 (message/stack never leave the process). */
export function toHttpError(e: unknown, requestId: string): HttpErrorResponse {
  if (e instanceof ApiError) return { statusCode: e.status, body: errorBody(e, requestId), headers: headersFor(e, requestId), internal: e.code === 'INTERNAL' };
  const internal = new ApiError('INTERNAL');
  return { statusCode: 500, body: errorBody(internal, requestId), headers: headersFor(internal, requestId), internal: true };
}

export const forbidden = (reason: ForbiddenReason): ApiError => new ApiError('FORBIDDEN', { reason });

/** VALIDATION_FAILED naming (only) the offending field. One definition for identity and project handlers. */
export const bad = (field?: string): ApiError => new ApiError('VALIDATION_FAILED', field ? { details: { field } } : {});
