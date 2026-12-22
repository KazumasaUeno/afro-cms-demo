// API error shape + status table. Shared with U5 (frontend) and U8 (qa). Pure types/constants: no runtime deps.
// REQ-AWS-805: messages are generic; never echo input values. 404 is used for cross-tenant (do not leak existence).

export const ERROR_STATUS = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VERSION_CONFLICT: 409, // optimistic-lock miss (expected ver != stored ver)
  ALREADY_EXISTS: 409, // attribute_not_exists failed on a create
  CONFLICT: 409, // other condition failure (state precondition)
  IDEMPOTENCY_KEY_REUSED: 422, // same reqId, different request content
  RATE_LIMITED: 429,
  INTERNAL: 500,
  UNAVAILABLE: 503, // maintenance / throttled dependency
} as const;
export type ErrorCode = keyof typeof ERROR_STATUS;

/** Machine-readable reason for 403 (screen switches on this; no account-existence leak: only used AFTER authentication). */
export const FORBIDDEN_REASONS = [
  'EMAIL_NOT_VERIFIED',
  'USER_NOT_ACTIVE',
  'EMAIL_MISMATCH',
  'MFA_REQUIRED', // required but not enrolled (REQ-AWS-205). Screen: enroll MFA, then refresh token
  'ACCOUNT_LOCKED_ADMIN', // 3rd lock in 24h -> only admin can unlock (D-36)
  'IP_NOT_ALLOWED', // org setting
  'IDLE_TIMEOUT', // org setting
  'ARCHIVED', // writes on archived project (authz G-15)
  'UNKNOWN_ROUTE', // route not in the rule table -> deny
  'NOT_PERMITTED', // generic role/flag miss
] as const;
export type ForbiddenReason = (typeof FORBIDDEN_REASONS)[number];

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    /** Generic fixed text. Never contains request values. */
    message: string;
    requestId: string;
    reason?: ForbiddenReason;
    /** Non-sensitive hints only (e.g. {expectedVersion}). */
    details?: Record<string, string | number | boolean>;
  };
}
