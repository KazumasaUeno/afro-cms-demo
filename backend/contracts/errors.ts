// API error shape + status table. Shared with U5 (frontend) and U8 (qa). Pure types/constants: no runtime deps.
// REQ-AWS-805: messages are generic; never echo input values. 404 is used for cross-tenant (do not leak existence).

export const ERROR_STATUS = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VERSION_CONFLICT: 409, // optimistic-lock miss (expected ver != stored ver)
  ALREADY_EXISTS: 409, // attribute_not_exists failed on a create
  CONFLICT: 409, // other condition failure (state precondition); reason MOVING = U12 cutover in progress
  IDEMPOTENCY_KEY_REUSED: 422, // same reqId, different request content
  RATE_LIMITED: 429, // reason QUOTA_EXCEEDED (AI quota, REQ-AWS-609) or THROTTLED (transient)
  INTERNAL: 500,
  UNAVAILABLE: 503, // reason MIGRATION_READONLY (D-26) / FEATURE_OFF (fail-closed) / MAINTENANCE / none (throttled dependency)
} as const;
export type ErrorCode = keyof typeof ERROR_STATUS;

/**
 * Machine-readable reason, ONE union shared by every error code (review #3). Which codes may carry which reason: REASON_CODES.
 * CLIENT RULE (contract): a client MUST tolerate an unknown reason (show the generic message of the code). New reasons may be added
 * later without a breaking change; clients must never use an exhaustive switch/Record on this union without a default branch.
 */
export const ERROR_REASONS = [
  // 403 FORBIDDEN (only used AFTER authentication; no account-existence leak)
  'EMAIL_NOT_VERIFIED',
  'USER_NOT_ACTIVE',
  'EMAIL_MISMATCH',
  'MFA_REQUIRED', // required but not enrolled (REQ-AWS-205). Screen: enroll MFA, then refresh token
  'ACCOUNT_LOCKED_ADMIN', // 3rd lock in 24h -> only admin can unlock (D-36). Emitted by P0 on ANY authenticated route (token may still be valid); login itself is blocked in Cognito with the same wording (section 9)
  'IP_NOT_ALLOWED', // org setting
  'IDLE_TIMEOUT', // org setting
  'ARCHIVED', // writes on archived project (authz G-15)
  'NOT_PERMITTED', // generic role/flag miss
  // 409 CONFLICT
  'MOVING', // U12 cutover in progress for this scope: retry later (after Retry-After)
  // 429 RATE_LIMITED
  'QUOTA_EXCEEDED', // AI / plan quota used up (REQ-AWS-609): retrying soon will NOT help
  'THROTTLED', // transient rate limit: retry after Retry-After
  // 503 UNAVAILABLE
  'MIGRATION_READONLY', // D-26: view-only while the data is being moved (section 9 "migration in progress" banner)
  'FEATURE_OFF', // feature switch is off (fail-closed)
  'MAINTENANCE',
] as const;
export type ErrorReason = (typeof ERROR_REASONS)[number];

export const FORBIDDEN_REASONS = [
  'EMAIL_NOT_VERIFIED', 'USER_NOT_ACTIVE', 'EMAIL_MISMATCH', 'MFA_REQUIRED', 'ACCOUNT_LOCKED_ADMIN', 'IP_NOT_ALLOWED', 'IDLE_TIMEOUT', 'ARCHIVED', 'NOT_PERMITTED',
] as const satisfies readonly ErrorReason[];
export type ForbiddenReason = (typeof FORBIDDEN_REASONS)[number];

/** Which reasons each code may carry (anything else is a programming error: ApiError throws). */
export const REASON_CODES: Readonly<Record<ErrorReason, readonly ErrorCode[]>> = {
  EMAIL_NOT_VERIFIED: ['FORBIDDEN'], USER_NOT_ACTIVE: ['FORBIDDEN'], EMAIL_MISMATCH: ['FORBIDDEN'], MFA_REQUIRED: ['FORBIDDEN'],
  ACCOUNT_LOCKED_ADMIN: ['FORBIDDEN'], IP_NOT_ALLOWED: ['FORBIDDEN'], IDLE_TIMEOUT: ['FORBIDDEN'], ARCHIVED: ['FORBIDDEN'], NOT_PERMITTED: ['FORBIDDEN'],
  MOVING: ['CONFLICT'],
  QUOTA_EXCEEDED: ['RATE_LIMITED'], THROTTLED: ['RATE_LIMITED'],
  MIGRATION_READONLY: ['UNAVAILABLE'], FEATURE_OFF: ['UNAVAILABLE'], MAINTENANCE: ['UNAVAILABLE'],
};

/**
 * A request whose (method, path) is not in the route table is answered 404 NOT_FOUND with NO reason (do not leak the table's shape; review #8).
 * This name exists only for server logs / metrics (never serialized to a client).
 */
export const UNKNOWN_ROUTE_LOG_EVENT = 'unknown_route';

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    /** Generic fixed text. Never contains request values. */
    message: string;
    requestId: string;
    /** Optional. Clients MUST tolerate values they do not know (ERROR_REASONS may grow). */
    reason?: ErrorReason;
    /** Non-sensitive hints only (e.g. {currentVersion}, {header}). */
    details?: Record<string, string | number | boolean>;
  };
}

/** 429 and 503 ALWAYS carry `Retry-After` (integer seconds). Defaults when the throw site gives none. */
export const RETRY_AFTER_DEFAULTS: Readonly<Partial<Record<ErrorCode, number>>> = { RATE_LIMITED: 5, UNAVAILABLE: 30 };
