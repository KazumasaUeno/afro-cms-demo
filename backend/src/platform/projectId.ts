// Deterministic project id (contract: orgs.projects.create / projects.diagnoses.createFollowUp). A retry with the same (orgId, reqId) derives the SAME id,
// so it finds its own reservation instead of orphaning a new one.
import { createHash } from 'node:crypto';
import { validateReqId } from './idempotency.ts';
import { ApiError } from './errors.ts';

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
/** 26 base32 chars = 130 bits of the sha256. Collision note: birthday bound ~2^65 ids before a 50% chance; ids are also checked by the conditional Put (a collision => 409, never an overwrite). */
export const PROJECT_ID_LENGTH = 26;

function base32(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
/** p = 'p' + base32(sha256(orgId + ':' + reqId)) truncated. reqId is the validated Idempotency-Key (pattern excludes ':' so the join is unambiguous). */
export function deriveProjectId(orgId: string, reqId: string): string {
  validateReqId(reqId);
  return 'p' + base32(createHash('sha256').update(`${orgId}:${reqId}`).digest()).slice(0, PROJECT_ID_LENGTH);
}

export interface ReservationMap { orgId: string; reqId: string; state: 'reserved' | 'active' }
/** Step 1 decision from the existing PROJ# map (undefined = none). 'create' = conditional Put; 'continue' = our own reservation (retry); else 409. */
export function reservationDecision(existing: ReservationMap | undefined, orgId: string, reqId: string): 'create' | 'continue' {
  if (!existing) return 'create';
  if (existing.orgId === orgId && existing.reqId === reqId) return 'continue';
  throw new ApiError('ALREADY_EXISTS');
}
