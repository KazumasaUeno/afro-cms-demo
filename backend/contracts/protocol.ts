// Cross-cutting protocol constants (idempotency, versioning, permission generation, pagination, jobs, messages).
// All names are PROVISIONAL (requirements P-05: API names undecided) unless noted.
import type { ApiErrorBody } from './errors.ts';

// ---- idempotency ------------------------------------------------------------
/** [PROVISIONAL] Header carrying the client-generated request id. Body field `reqId` is NOT used. */
export const IDEMPOTENCY_HEADER = 'Idempotency-Key';
/** reqId format: UUID or any 16-64 chars of [A-Za-z0-9_-]. Sent by the client per user intent, reused on retry. */
export const REQ_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
/** IDEM item lifetime (TTL). Longer than any client retry window. */
export const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;
/**
 * Same reqId + different content => 422 IDEMPOTENCY_KEY_REUSED. Same reqId + same content => stored response replayed
 * (same status, same body; for 202 the SAME jobId) with `Idempotent-Replayed: true`.
 * Per route (RouteSpec.idempotency): 'required' => a missing/invalid key is 400 VALIDATION_FAILED. 'none' => the route is exempt
 * (it returns signed URLs/tokens, which must never be stored; RouteSpec.idemExempt says why). Reads are always 'none'.
 */
export const IDEMPOTENT_REPLAYED_HEADER = 'Idempotent-Replayed';
export const IDEMPOTENT_REPLAYED_VALUE = 'true';

// ---- versions ---------------------------------------------------------------
/** [PROVISIONAL] Request header: expected version of the document being saved. Routes with RouteSpec.ifMatch='required': missing => 400. */
export const IF_MATCH_VERSION_HEADER = 'If-Match-Version';
/**
 * [DECISION backend-engineer 2026-12-22] The NEW version after a successful versioned write is returned in this RESPONSE HEADER
 * (RouteSpec.returnsVersion) AND as `ver` in the body of every GET of that document. The client sends the header value as the next If-Match-Version.
 * Response body for 409 VERSION_CONFLICT carries details.currentVersion when the server could read it.
 */
export const VERSION_RESPONSE_HEADER = 'X-Version';

// ---- tenancy ----------------------------------------------------------------
/**
 * [PROVISIONAL] Request header: the org a CLIENT user acts in (company switcher). Required on routes that need an org and have none in the path
 * (RULE: needsActiveOrg). Missing => 400 VALIDATION_FAILED with details.header = this name. Present but malformed, not an active membership,
 * or a different org than the project/path => 404 NOT_FOUND (existence not leaked). AFRO staff do not send it (they name the org via the path / the project).
 */
export const ACTIVE_ORG_HEADER = 'X-Active-Org';

// ---- request id / logging ---------------------------------------------------
/** Request id propagated through API -> SQS message attribute -> Step Functions input -> logs. */
export const REQUEST_ID_HEADER = 'X-Request-Id';
export const REQUEST_ID_QUEUE_ATTRIBUTE = 'requestId';
export const RETRY_AFTER_HEADER = 'Retry-After';

// ---- pagination (all list routes; RouteSpec.paged) --------------------------
export const PAGE_LIMIT_PARAM = 'limit';
export const PAGE_CURSOR_PARAM = 'cursor';
export const PAGE_DEFAULT_LIMIT = 50;
export const PAGE_MAX_LIMIT = 200;
/** Every list response. `nextCursor` is an opaque string (the client never parses it); absent on the last page. Never a bare array. */
export interface Page<T> { items: T[]; nextCursor?: string }

// ---- long jobs (RouteSpec.async; plan section 8: > 30 s => job id) ---------------
export const JOB_ACCEPTED_STATUS = 202;
export interface JobRef { jobId: string; kind: string; statusUrl: string }
export const JOB_STATES = ['queued', 'running', 'succeeded', 'failed', 'canceled'] as const;
export type JobState = (typeof JOB_STATES)[number];
export const JOB_TERMINAL_STATES: readonly JobState[] = ['succeeded', 'failed', 'canceled'];
/**
 * GET statusUrl. `kind` = id of the route that started it. Project jobs: /projects/{p}/jobs/{id} (staff of p). Present jobs (no project, G-16):
 * /present/jobs/{id} (the caller who started them only). `result` is non-sensitive and small (links are fetched via a normal GET route).
 * `error` is the same shape as an API error body's error (state 'failed'). Poll with the Retry-After hint; states only move forward.
 */
export interface JobStatus {
  jobId: string;
  kind: string;
  state: JobState;
  createdAt: string;
  updatedAt: string;
  progress?: { done: number; total: number };
  result?: Record<string, string | number | boolean>;
  error?: ApiErrorBody['error'];
}

// ---- queue / Step Functions / Scheduler messages ----------------------------
/** Common envelope for every SQS message, Step Functions input and Scheduler payload. `orgId` is server-derived (never from a body). */
export interface MessageEnvelope<K extends string = string, P = Record<string, unknown>> {
  v: 1;
  requestId: string;
  /** Absent only for org-less work (e.g. present, scheduled global sweeps). */
  orgId?: string;
  actor: { sub: string; role: 'admin' | 'developer' | 'client' | 'system' };
  kind: K;
  payload: P;
}
export const MESSAGE_ENVELOPE_VERSION = 1;

/** Permission-generation channel layout (REQ-AWS-603): /{audience}/{projectId}/{generation}. */
export type ChannelAudience = 'internal' | 'customer';
/** AppSync Events namespaces. `user` (amend-3): per-user content-free signals for the non-project listens, channel /user/{sub} (or the reserved /user/admins for admin-wide feeds). No generation. */
export type ChannelNamespace = ChannelAudience | 'user';
export const USER_CHANNEL_ADMINS = 'admins';

/** Every stored item carries this (REQ-AWS-410). Unknown (greater) versions are rejected on read. */
export const SCHEMA_VERSION = 1;

/** Reserved attribute names: never accepted from a request body (server-owned). */
export const SERVER_OWNED_ATTRIBUTES = [
  'PK', 'SK', 'GSI1PK', 'GSI1SK', 'GSI2PK', 'GSI2SK',
  'ver', 'schema_version', 'ttl',
  'updatedAt', 'updatedBy', 'createdAt', 'createdBy', 'actorUid', 'actorName', 'side', 'at', 'approvedVia',
  'entity', 'orgId', 'gen', 'requestHash', 'proxyNote', 'response', 'adminLockAt', 'lockedUntil',
] as const;
