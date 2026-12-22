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

/**
 * One STS-credential step of a handler (review #6). A route needing two credentials lists ordered steps: they run in the listed order inside ONE request,
 * each step is its own Tx (a Tx never mixes credentials: IAM would reject it). `onFailure` states what the handler leaves behind and how it is repaired.
 * Steps with `forRole` are ALTERNATIVES chosen by the caller's role (not a sequence).
 */
export interface CredentialStep {
  use: Credential;
  /** What this step reads/writes (free text for U3x and U8). */
  does: string;
  forRole?: 'staff' | 'client';
  /** One Tx per affected org, each with that org's tenant credential (permission-generation bumps). */
  perOrg?: boolean;
  onFailure?: string;
  /** Multi-step routes: the idempotency (IDEM) record is written in THIS step, which must be the LAST step (and the only one flagged). Earlier steps must be individually idempotent (conditional writes / safe re-run); a replay happens only after all steps completed. */
  idemCommit?: true;
}

export interface Rule {
  any: Clause[]; // empty only with public:true
  tenant: TenantScope;
  /** Write operation: archived project => 403 ARCHIVED unless allowArchived (authz G-15). */
  write: boolean;
  allowArchived?: boolean;
  /** Ordered STS credential steps the handler must use (REQ-AWS-305). Non-empty. Public routes: exactly [{use:'none'}]. */
  credentials: readonly CredentialStep[];
  /** Apply org settings (MFA/IP/idle) to client callers. Default true (opt !== false) whenever the request resolves an org (orgId defined; includes global routes an OWNER may use). `false` opts out. */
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

/** True when a CLIENT caller must send the active-org header (ACTIVE_ORG_HEADER) for this rule. Missing header => 400 (protocol.ts). */
export function ruleNeedsActiveOrg(rule: Pick<Rule, 'tenant' | 'any' | 'public'>): boolean {
  if (rule.public) return false;
  return rule.tenant !== 'none' || rule.any.some((c) => c.t === 'OWNER');
}

export interface RouteSpec {
  /**
   * Stable id used in idempotency scope and logs. NAMING RULE (checked by test): `<nouns>.<action>`, dot-separated lowerCamel.
   * nouns = the path's literal segments in order (params dropped, hyphen -> lowerCamel, a trailing `:verb` removed), joined by '.'.
   * action: GET -> `get` (path ends with a param, or singleton) | `list`; POST -> `create` or the path's `:verb`; PUT -> `put`; PATCH -> `update`; DELETE -> `delete`.
   */
  id: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** PROVISIONAL path (requirements P-05). `{x}` = one segment. Custom verbs use `:verb` suffix. */
  path: string;
  rule: Rule;
  /** 'required': the Idempotency-Key header is mandatory (missing => 400). 'none': exempt (reads, or the response carries a signed URL/token: idemExempt says why). */
  idempotency: 'required' | 'none';
  idemExempt?: string;
  /** 'required': If-Match-Version header mandatory (missing => 400; mismatch => 409 VERSION_CONFLICT). */
  ifMatch: 'required' | 'none';
  /** The success response carries the new version in VERSION_RESPONSE_HEADER. Always true when ifMatch is required. */
  returnsVersion: boolean;
  /** List route: query `limit`/`cursor`, response Page<T>. */
  paged: boolean;
  /** Handler may exceed 30 s: answers 202 + JobRef (JOB_ACCEPTED_STATUS) and runs on SQS/Step Functions. Poll the job status route. */
  async: boolean;
  /** Literal values a `{param}` of this route must NOT take (they belong to sibling literal routes): matcher rejects them. */
  reserved?: Readonly<Record<string, readonly string[]>>;
}
