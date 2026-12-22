import { ERROR_STATUS } from '../../contracts/index.ts';
import type { ApiErrorBody, ErrorCode, ForbiddenReason } from '../../contracts/index.ts';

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
  reason?: ForbiddenReason;
  details?: Record<string, string | number | boolean>;
  constructor(code: ErrorCode, opts: { reason?: ForbiddenReason; details?: Record<string, string | number | boolean>; cause?: unknown } = {}) {
    super(MESSAGES[code]); // fixed message: never embeds request values (REQ-AWS-805)
    this.name = 'ApiError';
    this.code = code;
    if (opts.reason) this.reason = opts.reason;
    if (opts.details) this.details = opts.details;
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

/** Any thrown value -> HTTP response. Unknown errors become a bare 500 (message/stack never leave the process). */
export function toHttpError(e: unknown, requestId: string): { statusCode: number; body: ApiErrorBody; internal: boolean } {
  if (e instanceof ApiError) return { statusCode: e.status, body: errorBody(e, requestId), internal: e.code === 'INTERNAL' };
  const internal = new ApiError('INTERNAL');
  return { statusCode: 500, body: errorBody(internal, requestId), internal: true };
}

export const forbidden = (reason: ForbiddenReason): ApiError => new ApiError('FORBIDDEN', { reason });
