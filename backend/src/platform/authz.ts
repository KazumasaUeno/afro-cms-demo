// Common authorization judge (ADM / DEV / DEVi / C(p,flag) / T / OPT) + P0 preprocessing. Pure: facts are loaded by the caller.
// Parity source: authz-mapping.md section 0; functions/src/ai/authz.ts; firestore.rules roleOf/canRead.
import type { Clause, Flag, Rule } from '../../contracts/index.ts';
import { FLAGS } from '../../contracts/index.ts';
import { ApiError, forbidden } from './errors.ts';

export type UserRole = 'admin' | 'developer' | 'client';
export interface UserRecord { sub: string; email: string; role: UserRole; status: 'active' | 'disabled' | 'invited'; affiliation?: 'internal' | 'partner' | null }
export interface TokenClaims { sub: string; email: string; emailVerified: boolean; mfaEnrolled: boolean }
export interface LockState {
  /** Epoch ms of each ACCOUNT lock event (5 fails => 15 min lock). */
  lockedAt: number[];
  /** Epoch ms of the last admin unlock, if any. */
  adminUnlockedAt?: number;
}
export interface ProjectFacts { id: string; orgId: string; archived: boolean }
export interface ProjectMemberFacts { memberRole: 'developer' | 'client'; flags: Partial<Record<Flag, boolean>> }
export interface OrgMemberFacts { orgId: string; status: 'active' | 'disabled'; orgRole: 'owner' | 'member' }
export interface OrgSettings { mfaRequired: boolean; ipAllowlist: string[]; idleMinutes: number | null }
export interface RequestFacts { sourceIp: string; now: number; lastActivityAt?: number }

export interface Facts {
  claims: TokenClaims;
  user: UserRecord | null;
  lock?: LockState;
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

/** 3rd lock within 24h => only an admin unlock clears it (D-36). A later admin unlock resets the count. */
export function isAdminLockRequired(lock: LockState | undefined, now: number): boolean {
  if (!lock) return false;
  const since = Math.max(now - LOCK_WINDOW_MS, lock.adminUnlockedAt ?? 0);
  return lock.lockedAt.filter((t) => t > since && t <= now).length >= LOCKS_BEFORE_ADMIN_UNLOCK;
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
  if (isAdminLockRequired(f.lock, f.request.now)) return forbidden('ACCOUNT_LOCKED_ADMIN');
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

function ipv4ToInt(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const o = m.slice(1).map(Number) as number[];
  if (o.some((x) => x > 255)) return null;
  return ((o[0]! << 24) | (o[1]! << 16) | (o[2]! << 8) | o[3]!) >>> 0;
}
export function ipAllowed(ip: string, list: string[]): boolean {
  for (const entry of list) {
    const [base, bitsStr] = entry.split('/');
    if (bitsStr === undefined) { if (entry === ip) return true; continue; }
    const a = ipv4ToInt(ip), b = ipv4ToInt(base ?? ''), bits = Number(bitsStr);
    if (a === null || b === null || !Number.isInteger(bits) || bits < 0 || bits > 32) continue; // IPv6 CIDR: exact match only (limitation)
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    if ((a & mask) >>> 0 === (b & mask) >>> 0) return true;
  }
  return false;
}

function optCheck(rule: Rule, f: Facts, orgSettings: OrgSettings | null | undefined): ApiError | null {
  if (!orgSettings) return null;
  if (orgSettings.mfaRequired && !f.claims.mfaEnrolled && !rule.mfaEnrollExempt) return forbidden('MFA_REQUIRED');
  if (orgSettings.ipAllowlist.length > 0 && !ipAllowed(f.request.sourceIp, orgSettings.ipAllowlist)) return forbidden('IP_NOT_ALLOWED');
  if (orgSettings.idleMinutes && f.request.lastActivityAt !== undefined && f.request.now - f.request.lastActivityAt > orgSettings.idleMinutes * 60_000) return forbidden('IDLE_TIMEOUT');
  return null;
}

// ---- judge ------------------------------------------------------------------

/**
 * Evaluate one rule. A missing rule (route not in the table) is denied by the caller via `judgeRoute`.
 * Order: P0 -> tenant resolution (404 on cross-tenant) -> archived -> clauses (any) -> OPT for clients.
 * Staff (admin/developer) are never subject to OPT (authz G-14 recommended default; open decision).
 */
export function judge(rule: Rule, f: Facts): Decision {
  const p0Err = p0(rule, f);
  if (p0Err) return deny(p0Err);
  if (rule.public) return { allow: true, matched: 'SELF' };
  const user = f.user as UserRecord;

  let orgId: string | undefined;
  if (rule.tenant === 'project') {
    if (!f.project) return deny(new ApiError('NOT_FOUND'));
    orgId = f.project.orgId;
    // Clients only see projects of the org they act in; foreign project => 404 (existence not leaked).
    if (user.role === 'client' && f.activeOrg !== f.project.orgId) return deny(new ApiError('NOT_FOUND'));
  } else if (rule.tenant === 'org') {
    orgId = f.activeOrg;
  }
  if (rule.write && f.project?.archived && !rule.allowArchived) return deny(forbidden('ARCHIVED'));

  let matched: Clause['t'] | null = null;
  for (const c of rule.any) {
    if (clauseMatches(c, user, f, orgId, rule.tenant === 'project')) { matched = c.t; break; }
  }
  if (!matched) return deny(forbidden('NOT_PERMITTED'));

  if (user.role === 'client' && rule.opt !== false && rule.tenant !== 'none') {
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
    case 'C': {
      if (user.role !== 'client') return false;
      const om = clientInOrg(f, orgId);
      if (!om) return false;
      if (f.project && f.project.orgId !== om.orgId) return false;
      return effectiveFlags(f.projectMember, om.orgRole)[c.flag];
    }
  }
}

/** Entry point used by routing code: unknown route => deny. */
export function judgeRoute(rule: Rule | undefined, f: Facts): Decision {
  if (!rule) return deny(forbidden('UNKNOWN_ROUTE'));
  return judge(rule, f);
}
