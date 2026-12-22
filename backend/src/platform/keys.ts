// Key builders. THE ONLY place that makes PK/SK/GSI key strings (REQ-AWS-305 / 305-b). U6 imports this.
// Rules (spike S2 F-2.1/F-2.5, N4 finding 12-22):
//  * Every tenant PK is `T#{orgId}#...` with a NON-EMPTY remainder (trailing '#' present). `T#org-a` (no trailing #) would be
//    matched by neither the IAM LeadingKeys prefix `T#${org}#*` nor the sanctioned shape -> forbidden. Members/settings/usage included.
//  * GSI key attributes are NEVER taken from a request. They are derived here from the table key + trusted context.
//  * Tenant-credential writes may only carry tenant-shaped GSI keys of the SAME org. Global-shaped index keys need a global credential.
import { ApiError } from './errors.ts';

/** Matches IAM tag condition `org-?*` and is safe inside keys (no '#', no wildcard chars). */
export const ORG_ID_RE = /^org-[a-z0-9][a-z0-9-]{0,62}$/;
const SEG_RE = /^[A-Za-z0-9_.:@+-]{1,128}$/; // one key segment: no '#', '*', '?', whitespace, control chars
const SK_RE = /^[\x21-\x7e]{1,512}$/; // printable ASCII, '#' allowed (composite sort keys), no spaces

export class KeyError extends ApiError {
  detail: string; // server-side log only; ApiError message stays generic
  constructor(detail: string) {
    super('INTERNAL'); // key mistakes are server bugs, never client-visible detail
    this.name = 'KeyError';
    this.detail = detail;
  }
}

export function assertOrgId(orgId: string): string {
  if (!ORG_ID_RE.test(orgId)) throw new KeyError('invalid orgId');
  return orgId;
}
function seg(s: string, what: string): string {
  if (!SEG_RE.test(s)) throw new KeyError(`invalid key segment: ${what}`);
  return s;
}

/** `T#{org}#{part}#{part}...` (>= 1 part). e.g. tenantPk(o,'P',p) = T#o#P#p ; tenantPk(o,'MEMBERS') = T#o#MEMBERS */
export function tenantPk(orgId: string, ...parts: string[]): string {
  assertOrgId(orgId);
  if (parts.length === 0) throw new KeyError('tenant pk needs a scope part');
  return `T#${orgId}#${parts.map((p) => seg(p, 'part')).join('#')}`;
}

export function sk(...parts: string[]): string {
  const v = parts.join('#');
  if (!SK_RE.test(v)) throw new KeyError('invalid sk');
  return v;
}

export const TenantKeys = {
  project: (o: string, p: string) => ({ PK: tenantPk(o, 'P', p), SK: 'META' }),
  projectItem: (o: string, p: string, ...skParts: string[]) => ({ PK: tenantPk(o, 'P', p), SK: sk(...skParts) }),
  /** org_members. [N4] was `T#{org}`/`MEMBER#uid` in the design doc (no trailing #). */
  orgMember: (o: string, uid: string) => ({ PK: tenantPk(o, 'MEMBERS'), SK: sk('MEMBER', seg(uid, 'uid')) }),
  /** [N4] was `T#{org}`/`SETTINGS`. */
  orgSettings: (o: string) => ({ PK: tenantPk(o, 'SETTINGS'), SK: 'META' }),
  /** [N4] was `T#{org}`/`USAGE#{ym}`. */
  orgUsage: (o: string, yyyymm: string) => ({ PK: tenantPk(o, 'USAGE', seg(yyyymm, 'ym')), SK: 'META' }),
  permGen: (o: string, p: string) => ({ PK: tenantPk(o, 'P', p), SK: 'PERMGEN' }),
  idem: (o: string, reqId: string) => tenantPk(o, 'IDEM', reqId),
} as const;

const GLOBAL_KINDS = ['USER', 'INVITE', 'SITEKEY', 'ORG', 'DOMAIN', 'EMAIL', 'PROJ', 'IDEM'] as const;
export type GlobalKind = (typeof GLOBAL_KINDS)[number];
/** Shared (non-tenant) keys. Only a global credential may touch these (GLOBAL_ASSUMERS Lambdas). */
export function globalPk(kind: GlobalKind, id: string): string {
  return `${kind}#${seg(id, kind)}`;
}

export function isTenantPk(pk: string, orgId?: string): boolean {
  const m = /^T#(org-[a-z0-9][a-z0-9-]{0,62})#(.+)$/.exec(pk);
  if (!m) return false;
  return orgId === undefined || m[1] === orgId;
}
export function orgOfPk(pk: string): string | null {
  const m = /^T#(org-[a-z0-9][a-z0-9-]{0,62})#.+$/.exec(pk);
  return m ? (m[1] as string) : null;
}
export function assertTenantPk(pk: string, orgId: string): void {
  assertOrgId(orgId);
  if (!isTenantPk(pk, orgId)) throw new KeyError('pk is not tenant-shaped for this org');
}

// ---- index keys (REQ-AWS-305-b) -------------------------------------------------

export type CredentialKind = 'tenant' | 'global';
export type IndexAttrs = Partial<Record<'GSI1PK' | 'GSI1SK' | 'GSI2PK' | 'GSI2SK', string>>;

interface IndexCtx { orgId?: string; projectId?: string; uid?: string; email?: string; name?: string; at?: string; domain?: string; expiresAt?: string; id?: string }
/** Each entity declares which index partitions it lands in and whether they are tenant- or global-shaped. */
interface IndexDef { shape: { GSI1?: 'tenant' | 'global'; GSI2?: 'tenant' | 'global' }; derive(c: IndexCtx): IndexAttrs }
const need = (v: string | undefined, w: string): string => { if (!v) throw new KeyError(`index ctx missing ${w}`); return v; };

export const INDEX_DEFS = {
  // project list per org (design doc used GSI1 `ORG#{org}` = global-shaped => poisonable by any tenant credential; now tenant-shaped)
  PROJECT: {
    shape: { GSI1: 'tenant', GSI2: 'global' },
    derive: (c) => ({
      GSI1PK: tenantPk(need(c.orgId, 'orgId'), 'PROJECTS'), GSI1SK: sk(need(c.at, 'at'), need(c.projectId, 'projectId')),
      GSI2PK: 'PROJECTS', GSI2SK: sk(need(c.at, 'at'), need(c.orgId, 'orgId'), need(c.projectId, 'projectId')),
    }),
  },
  NEWS_PAGE: {
    shape: { GSI1: 'tenant' },
    derive: (c) => ({ GSI1PK: tenantPk(need(c.orgId, 'orgId'), 'P', need(c.projectId, 'projectId'), 'NEWS'), GSI1SK: sk(need(c.at, 'at'), need(c.id, 'id')) }),
  },
  // DOMAIN# item itself is global (key = domain name). Its project index is tenant-shaped (N4): org comes from the server-side project->org map, never from the request.
  DOMAIN: {
    shape: { GSI1: 'tenant', GSI2: 'global' },
    derive: (c) => ({
      GSI1PK: tenantPk(need(c.orgId, 'orgId'), 'P', need(c.projectId, 'projectId'), 'DOMAINS'), GSI1SK: sk('DOMAIN', need(c.domain, 'domain')),
      GSI2PK: 'EXPIRY', GSI2SK: sk(need(c.expiresAt, 'expiresAt'), need(c.domain, 'domain')),
    }),
  },
  APPROVAL: { // cms-audit; recent-activity feed for admin home
    shape: { GSI2: 'global' },
    derive: (c) => ({ GSI2PK: 'APPROVALS', GSI2SK: sk(need(c.at, 'at'), need(c.orgId, 'orgId'), need(c.projectId, 'projectId')) }),
  },
  USER: { shape: { GSI1: 'global' }, derive: (c) => ({ GSI1PK: `EMAIL#${seg(need(c.email, 'email').toLowerCase(), 'email')}`, GSI1SK: 'USER' }) },
  // reverse lookup "orgs this person belongs to": item must be written by a global credential (otherwise any org can inject USER#{victim}).
  ORG_MEMBER: { shape: { GSI1: 'global' }, derive: (c) => ({ GSI1PK: globalPk('USER', need(c.uid, 'uid')), GSI1SK: sk('ORG', assertOrgId(need(c.orgId, 'orgId'))) }) },
} as const satisfies Record<string, IndexDef>;
export type IndexEntity = keyof typeof INDEX_DEFS;

/** Derive GSI key attributes for an entity. Throws if the entity needs a global-shaped index but the writer holds a tenant credential. */
export function deriveIndexKeys(entity: IndexEntity, ctx: IndexCtx, credential: CredentialKind): IndexAttrs {
  const def = INDEX_DEFS[entity] as IndexDef;
  const needsGlobal = Object.values(def.shape).includes('global');
  if (needsGlobal && credential !== 'global') throw new KeyError(`${entity} has global-shaped index keys: global credential required`);
  const out = def.derive(ctx);
  if (credential === 'tenant') assertIndexKeysTenantOnly(out, need(ctx.orgId, 'orgId'));
  return out;
}

/** Defense in depth: every index PK value carried by a tenant-credential write must be `T#{same org}#...`. */
export function assertIndexKeysTenantOnly(attrs: Record<string, unknown>, orgId: string): void {
  for (const [k, v] of Object.entries(attrs)) {
    if (!/^GSI\dPK$/.test(k)) continue;
    if (typeof v !== 'string' || !isTenantPk(v, orgId)) throw new KeyError('index key not tenant-shaped for this org');
  }
}

/** Request bodies must never carry key/index attributes. Throws a client-visible 400 (not INTERNAL: this is client input). */
const FORBIDDEN_INPUT_ATTR = /^(PK|SK|GSI\d(PK|SK)|ttl|ver|schema_version)$/i;
export function rejectKeyAttributes(input: Record<string, unknown>): void {
  for (const k of Object.keys(input)) if (FORBIDDEN_INPUT_ATTR.test(k)) throw new ApiError('VALIDATION_FAILED');
}
