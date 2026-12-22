// Cross-cutting protocol constants (idempotency, versioning, permission generation).
// All names are PROVISIONAL (requirements P-05: API names undecided) unless noted.

/** [PROVISIONAL] Header carrying the client-generated request id. Body field `reqId` is NOT used. */
export const IDEMPOTENCY_HEADER = 'Idempotency-Key';
/** reqId format: UUID or any 16-64 chars of [A-Za-z0-9_-]. Sent by the client per user intent, reused on retry. */
export const REQ_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
/** IDEM item lifetime (TTL). Longer than any client retry window. */
export const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;
/** Same reqId + different content => 422 IDEMPOTENCY_KEY_REUSED. Same reqId + same content => stored response replayed. */

/** [PROVISIONAL] Request header: expected version of the document being saved. Missing on update => 400. */
export const IF_MATCH_VERSION_HEADER = 'If-Match-Version';
/** Response body for 409 VERSION_CONFLICT carries details.currentVersion when the server could read it. */

/** Request id propagated through API -> SQS message attribute -> Step Functions input -> logs. */
export const REQUEST_ID_HEADER = 'X-Request-Id';
export const REQUEST_ID_QUEUE_ATTRIBUTE = 'requestId';

/** Permission-generation channel layout (REQ-AWS-603): /{audience}/{projectId}/{generation}. */
export type ChannelAudience = 'internal' | 'customer';

/** Every stored item carries this (REQ-AWS-410). Unknown (greater) versions are rejected on read. */
export const SCHEMA_VERSION = 1;

/** Reserved attribute names: never accepted from a request body (server-owned). */
export const SERVER_OWNED_ATTRIBUTES = [
  'PK', 'SK', 'GSI1PK', 'GSI1SK', 'GSI2PK', 'GSI2SK',
  'ver', 'schema_version', 'ttl',
  'updatedAt', 'updatedBy', 'createdAt', 'createdBy', 'actorUid', 'actorName', 'side', 'at', 'approvedVia',
  'entity', 'orgId', 'gen', 'requestHash', 'proxyNote', 'response', 'adminLockAt', 'lockedUntil',
] as const;
