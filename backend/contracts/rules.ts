// Rule language for the route -> authorization table (authz-mapping.md section 0 symbols). Machine-readable (U8 reads it).

export type Flag = 'can_view' | 'can_chat' | 'can_approve' | 'can_view_forms' | 'can_edit_cms';
export const FLAGS: readonly Flag[] = ['can_view', 'can_chat', 'can_approve', 'can_view_forms', 'can_edit_cms'];

/** One alternative. A rule allows when ANY clause matches. */
export type Clause =
  | { t: 'ADM' } // users.role == admin
  | { t: 'DEV' } // DEV(p): developer AND project_members(p, uid).member_role == developer
  | { t: 'DEVi' } // DEV(p) AND affiliation == internal
  | { t: 'C'; flag: Flag } // client, active org member, project in activeOrg, effective flag (owner = all true)
  | { t: 'OWNER' } // client who is org owner of the target org (T)
  | { t: 'ORGMEMBER' } // client, active member of the target org (list level; per-project can_view narrowed by handler)
  | { t: 'SELF' }; // the caller's own record

/** Where the tenant (T) comes from. Never from the request body. */
export type TenantScope =
  | 'project' // org derived server-side from p (PROJ#{p} -> org). Path org (if any) must match; mismatch -> 404
  | 'org' // org from path/activeOrg, verified against org_members
  | 'none'; // global/self (no tenant)

export type Credential = 'tenant' | 'global' | 'none';

export interface Rule {
  any: Clause[]; // empty only with public:true
  tenant: TenantScope;
  /** Write operation: archived project => 403 ARCHIVED unless allowArchived (authz G-15). */
  write: boolean;
  allowArchived?: boolean;
  /** Which STS credential the handler must use (REQ-AWS-305). */
  credential: Credential;
  /** Apply org settings (MFA/IP/idle) to client callers. Default true when tenant != none. */
  opt?: boolean;
  /** MFA enrollment endpoints must work for not-yet-enrolled staff (REQ-AWS-205). */
  mfaEnrollExempt?: boolean;
  /** No authentication at all (intake form, healthz). P0 skipped. Anything else must authenticate. */
  public?: boolean;
  /** Extra conditions the handler MUST still check (not expressible here). Free text, for U3x and U8. */
  handlerChecks?: string;
  /** Rollout: 'cutover' = in the switchover; 'post-cutover' = U3f (published after switchover). */
  rollout?: 'cutover' | 'post-cutover';
  /** Open decision reference (authz-mapping B-x / G-x). The rule is the proposed default. */
  openDecision?: string;
}

export interface RouteSpec {
  /** Stable id used in idempotency scope and logs. */
  id: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** PROVISIONAL path (requirements P-05). `{x}` = one segment. Custom verbs use `:verb` suffix. */
  path: string;
  rule: Rule;
}
