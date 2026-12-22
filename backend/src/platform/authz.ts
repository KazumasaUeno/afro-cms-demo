// Common authorization judge (ADM / DEV / DEVi / C(p,flag) / T / OPT) + P0 preprocessing. Pure: facts are loaded by the caller.
// Parity source: authz-mapping.md section 0; functions/src/ai/authz.ts; firestore.rules roleOf/canRead.
import type { Clause, Flag, Rule } from '../../contracts/index.ts';
import { ACTIVE_ORG_HEADER, UNKNOWN_ROUTE_LOG_EVENT, FLAGS, ruleNeedsActiveOrg } from '../../contracts/index.ts';
import { ApiError, forbidden } from './errors.ts';

export type UserRole = 'admin' | 'developer' | 'client';
export interface UserRecord { sub: string; email: string; role: UserRole; status: 'active' | 'disabled' | 'invited'; affiliation?: 'internal' | 'partner' | null }
export interface TokenClaims { sub: string; email: string; emailVerified: boolean; mfaEnrolled: boolean }
/** Login lock state (security review U2 ruling 5). Mirrored on USER#; P0 reads only `adminLockAt`. */
export interface LockState {
  failCount: number;
  lockedUntil?: number; // epoch ms (15-minute auto lock)
  lockEvents: number[]; // last <=3 lock times within 24h
  /** Set by a conditional write on the 3rd lock in 24h. Cleared ONLY by an admin unlock. Never expires by itself (D-36). */
  adminLockAt?: number;
  ver: number;
}
export interface ProjectFacts { id: string; orgId: string; archived: boolean }
export interface ProjectMemberFacts { memberRole: 'developer' | 'client'; flags: Partial<Record<Flag, boolean>> }
export interface OrgMemberFacts { orgId: string; status: 'active' | 'disabled'; orgRole: 'owner' | 'member' }
export interface OrgSettings { mfaRequired: boolean; ipAllowlist: string[]; idleMinutes: number | null }
/** sourceIp: ONLY requestContext.http.sourceIp (see sourceIpOf). lastActivityAt: from the SERVER-side record, never a client header. */
export interface RequestFacts { sourceIp: string; now: number; lastActivityAt?: number }

/** The only accepted source of the caller IP (API Gateway HTTP API). Never X-Forwarded-For. [UNKNOWN] if CloudFront fronts the API. */
export function sourceIpOf(event: { requestContext?: { http?: { sourceIp?: string } } }): string {
  return event.requestContext?.http?.sourceIp ?? '';
}

export interface Facts {
  claims: TokenClaims;
  user: UserRecord | null;
  lock?: LockState;
  /** `{o}` of an /orgs/{o}/... path. Clients: must equal activeOrg (else 404). Handlers must use decision.orgId, never params.o. */
  pathOrg?: string;
  /** Target project, derived server-side (PROJ#{p} -> org). Never from the body. */
  project?: ProjectFacts | null;
  projectMember?: ProjectMemberFacts | null;
  /** Org the request acts in: from header, verified against org_members by the loader. */
  activeOrg?: string;
  orgMember?: OrgMemberFacts | null;
  orgSettings?: OrgSettings | null;
  request: RequestFacts;
}

export type Decision =
  | { allow: true; matched: Clause['t']; orgId?: string }
  | { allow: false; error: ApiError };

const deny = (error: ApiError): Decision => ({ allow: false, error });

// ---- P0 -------------------------------------------------------------------

const LOCK_WINDOW_MS = 24 * 60 * 60 * 1000;
export const LOCKS_BEFORE_ADMIN_UNLOCK = 3; // D-36

/** P0 view: admin lock is just the flag. It does not age out. */
export const isAdminLockRequired = (lock: LockState | undefined): boolean => lock?.adminLockAt !== undefined;

/** Pure next-state for U3a: record a 15-min lock; the 3rd lock within 24h sets adminLockAt (U3a must persist with condition ver == lock.ver). */
export function recordLock(lock: LockState, now: number): LockState {
  const events = [...lock.lockEvents.filter((t) => t > now - LOCK_WINDOW_MS), now].slice(-LOCKS_BEFORE_ADMIN_UNLOCK);
  const next: LockState = { ...lock, failCount: 0, lockedUntil: now + 15 * 60_000, lockEvents: events, ver: lock.ver + 1 };
  if (events.length >= LOCKS_BEFORE_ADMIN_UNLOCK && next.adminLockAt === undefined) next.adminLockAt = now;
  return next;
}
/** Admin unlock: the only operation that clears adminLockAt. */
export function adminUnlock(lock: LockState): LockState {
  const { adminLockAt: _a, lockedUntil: _l, ...rest } = lock;
  return { ...rest, failCount: 0, lockEvents: [], ver: lock.ver + 1 };
}

/** Common preprocessing for every authenticated route. Returns an error to throw, or null. */
export function p0(rule: Pick<Rule, 'mfaEnrollExempt' | 'public'>, f: Facts): ApiError | null {
  if (rule.public) return null;
  const { claims, user } = f;
  if (!claims.sub) return new ApiError('UNAUTHENTICATED');
  if (claims.emailVerified !== true) return forbidden('EMAIL_NOT_VERIFIED');
  if (!user || user.sub !== claims.sub) return forbidden('USER_NOT_ACTIVE'); // same reason as disabled: do not reveal which
  if (user.status !== 'active') return forbidden('USER_NOT_ACTIVE');
  if (user.email.trim().toLowerCase() !== claims.email.trim().toLowerCase()) return forbidden('EMAIL_MISMATCH'); // M-8
  if (isAdminLockRequired(f.lock)) return forbidden('ACCOUNT_LOCKED_ADMIN');
  // AFRO side (admin/developer): MFA mandatory (REQ-AWS-205). The claim comes from Pre Token Generation V2; Cognito config alone is not trusted (F-4.2).
  if ((user.role === 'admin' || user.role === 'developer') && !claims.mfaEnrolled && !rule.mfaEnrollExempt) return forbidden('MFA_REQUIRED');
  return null;
}

// ---- flags ------------------------------------------------------------------

/** Effective flags. can_view=false disables all others. org owner = all true (authz 0: C(p,flag) note). */
export function effectiveFlags(member: ProjectMemberFacts | null | undefined, orgRole: 'owner' | 'member'): Record<Flag, boolean> {
  const all = (v: boolean) => Object.fromEntries(FLAGS.map((f) => [f, v])) as Record<Flag, boolean>;
  if (orgRole === 'owner') return all(true);
  const raw = member?.flags ?? {};
  if (raw.can_view !== true) return all(false);
  return Object.fromEntries(FLAGS.map((f) => [f, raw[f] === true])) as Record<Flag, boolean>;
}

// ---- OPT --------------------------------------------------------------------

const IPV4_CANON = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/;
function ipv4ToInt(ip: string): number | null {
  const m = IPV4_CANON.exec(ip);
  if (!m) return null;
  const o = m.slice(1).map(Number) as number[];
  if (o.some((x) => x > 255)) return null;
  return ((o[0]! << 24) | (o[1]! << 16) | (o[2]! << 8) | o[3]!) >>> 0;
}
/** IPv4 exact or CIDR. IPv6: exact string match only (fail closed; CIDR entries are rejected at save time by validateIpAllowlist). */
export function ipAllowed(ip: string, list: string[]): boolean {
  for (const entry of list) {
    const [base, bitsStr] = entry.split('/');
    if (bitsStr === undefined) { if (entry === ip) return true; continue; }
    const a = ipv4ToInt(ip), b = ipv4ToInt(base ?? ''), bits = Number(bitsStr);
    if (a === null || b === null || !Number.isInteger(bits) || bits < 0 || bits > 32) continue;
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    if ((a & mask) >>> 0 === (b & mask) >>> 0) return true;
  }
  return false;
}

/** For org.settings.put (U3f): canonical IPv4 or IPv4 CIDR, or a canonical-lowercase single IPv6 address. IPv6 CIDR / non-canonical forms are rejected. Returns invalid entries. */
export function validateIpAllowlist(entries: string[]): string[] {
  const bad: string[] = [];
  for (const e of entries) {
    const [base, bits] = e.split('/');
    if (IPV4_CANON.test(base ?? '') && ipv4ToInt(base ?? '') !== null) {
      if (bits === undefined || (/^\d{1,2}$/.test(bits) && Number(bits) <= 32)) continue;
    } else if (bits === undefined && /^[0-9a-f:]+$/.test(e) && e.includes(':') && !e.includes(':::') && (e.match(/::/g) ?? []).length <= 1 && e.split(':').every((g) => g.length <= 4)) {
      continue; // single IPv6 address, lowercase (exact match only)
    }
    bad.push(e);
  }
  return bad;
}

function optCheck(rule: Rule, f: Facts, orgSettings: OrgSettings | null | undefined): ApiError | null {
  // undefined = the loader forgot to load settings => fail closed. null = explicitly "org has no settings".
  if (orgSettings === undefined) return new ApiError('INTERNAL');
  if (orgSettings === null) return null;
  if (orgSettings.mfaRequired && !f.claims.mfaEnrolled && !rule.mfaEnrollExempt) return forbidden('MFA_REQUIRED');
  if (orgSettings.ipAllowlist.length > 0 && !ipAllowed(f.request.sourceIp, orgSettings.ipAllowlist)) return forbidden('IP_NOT_ALLOWED');
  if (orgSettings.idleMinutes) {
    if (f.request.lastActivityAt === undefined) return new ApiError('INTERNAL'); // server-side activity record missing => fail closed
    if (f.request.now - f.request.lastActivityAt > orgSettings.idleMinutes * 60_000) return forbidden('IDLE_TIMEOUT');
  }
  return null;
}

// ---- judge ------------------------------------------------------------------

/**
 * Evaluate one rule. Order: P0 -> tenant resolution (404 on cross-tenant) -> clauses (any) -> archived -> OPT for clients.
 * CONTRACT: handlers must take the org ONLY from `decision.orgId` (never `params.o`, activeOrg or a body field).
 * CONTRACT: call judge on every request BEFORE any idempotent replay.
 * [DECISION user 2026-12-22] AFRO staff (admin/developer) are NOT subject to org OPT (IP/MFA/idle). Conditions: P0 requires MFA for
 * staff (enforced in p0, tested) and the org-settings screen (U5) must state "not applied to AFRO staff" (STAFF_EXEMPT_FROM_ORG_OPT).
 */
export const STAFF_EXEMPT_FROM_ORG_OPT = true;
export function judge(rule: Rule, f: Facts): Decision {
  const p0Err = p0(rule, f);
  if (p0Err) return deny(p0Err);
  if (rule.public) return { allow: true, matched: 'SELF' };
  const user = f.user as UserRecord;
  const isClient = user.role === 'client';

  // Clients name the org they act in via ACTIVE_ORG_HEADER. Absent => 400 (a malformed/foreign value is 404 below / in the loader). Staff never send it.
  if (isClient && f.activeOrg === undefined && ruleNeedsActiveOrg(rule)) return deny(new ApiError('VALIDATION_FAILED', { details: { header: ACTIVE_ORG_HEADER } }));

  let orgId: string | undefined;
  if (rule.tenant === 'project') {
    if (!f.project) return deny(new ApiError('NOT_FOUND'));
    orgId = f.project.orgId;
    // Clients only see projects of the org they act in; foreign project => 404 (existence not leaked).
    if (isClient && f.activeOrg !== f.project.orgId) return deny(new ApiError('NOT_FOUND'));
    if (f.pathOrg !== undefined && f.pathOrg !== f.project.orgId) return deny(new ApiError('NOT_FOUND'));
  } else if (rule.tenant === 'org') {
    if (isClient) {
      if (f.pathOrg !== undefined && f.pathOrg !== f.activeOrg) return deny(new ApiError('NOT_FOUND')); // someone else's {o}
      orgId = f.activeOrg;
    } else {
      orgId = f.pathOrg ?? f.activeOrg; // AFRO side: the path names the org
    }
  } else if (rule.any.some((c) => c.t === 'OWNER')) {
    orgId = f.activeOrg; // global routes an owner may use act within the verified active org (and OPT applies)
  }

  let matched: Clause['t'] | null = null;
  for (const c of rule.any) {
    if (clauseMatches(c, user, f, orgId, rule.tenant === 'project')) { matched = c.t; break; }
  }
  if (!matched) {
    // Unassigned developer on a project route: same 404 as a missing project (do not reveal project ids).
    if (rule.tenant === 'project' && user.role === 'developer' && rule.any.some((c) => c.t === 'DEV' || c.t === 'DEVi') && f.projectMember?.memberRole !== 'developer') return deny(new ApiError('NOT_FOUND'));
    return deny(forbidden('NOT_PERMITTED'));
  }
  if (rule.write && f.project?.archived && !rule.allowArchived) return deny(forbidden('ARCHIVED'));

  if (isClient && rule.opt !== false && orgId !== undefined) {
    const e = optCheck(rule, f, f.orgSettings);
    if (e) return deny(e);
  }
  return orgId === undefined ? { allow: true, matched } : { allow: true, matched, orgId };
}

function clientInOrg(f: Facts, orgId: string | undefined): OrgMemberFacts | null {
  const m = f.orgMember;
  if (!m || m.status !== 'active' || !orgId || m.orgId !== orgId || f.activeOrg !== orgId) return null;
  return m;
}

function clauseMatches(c: Clause, user: UserRecord, f: Facts, orgId: string | undefined, projectScoped: boolean): boolean {
  switch (c.t) {
    case 'ADM': return user.role === 'admin';
    // DEV(p) needs the project membership; on non-project routes only the role is checked here (handlerChecks narrows further).
    case 'DEV': return user.role === 'developer' && (!projectScoped || f.projectMember?.memberRole === 'developer');
    case 'DEVi': return user.role === 'developer' && user.affiliation === 'internal' && (!projectScoped || f.projectMember?.memberRole === 'developer');
    case 'SELF': return f.claims.sub === user.sub;
    case 'OWNER': return user.role === 'client' && clientInOrg(f, orgId)?.orgRole === 'owner';
    case 'ORGMEMBER': return user.role === 'client' && clientInOrg(f, orgId) !== null;
    case 'C': {
      if (user.role !== 'client') return false;
      const om = clientInOrg(f, orgId);
      if (!om) return false;
      if (f.project && f.project.orgId !== om.orgId) return false;
      return effectiveFlags(f.projectMember, om.orgRole)[c.flag];
    }
  }
}

/** Entry point used by routing code. Unknown route => 404 NOT_FOUND with no reason (logged internally as UNKNOWN_ROUTE_LOG_EVENT; handler must not run). */
export function judgeRoute(rule: Rule | undefined, f: Facts, log?: { warn(m: string, f?: Record<string, unknown>): void }): Decision {
  if (!rule) { log?.warn(UNKNOWN_ROUTE_LOG_EVENT); return deny(new ApiError('NOT_FOUND')); }
  return judge(rule, f);
}
