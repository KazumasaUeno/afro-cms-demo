// AppSync Events Lambda authorizer (connect / subscribe / publish). REQ-AWS-603.
// Namespaces: internal | customer (project channels) | user (per-user feeds, amend-3).
//  * publish by a client: ALWAYS denied (only the signal Lambda publishes, with IAM).
//  * connect: valid Cognito JWT + active user + not admin-locked. No project is named yet.
//  * subscribe: strict channel parse (wildcards denied), namespace == audience, project -> org from PROJ# (never from the client),
//    the same judge() as the API (C(p,can_view) for customers, ADM/DEV(p) for staff), and claimed generation == CURRENT (strong read).
// Any thrown error => AppSync treats it as unauthorized (fail closed). Nothing is cached for subscribe (ttlOverride 0); connect <= 60 s.
import type { Rule } from '../../contracts/index.ts';
import { ApiError } from '../platform/errors.ts';
import { assertSubscribableGeneration, parseChannel } from '../platform/permgen.ts';
import type { SubscriberKind } from '../platform/permgen.ts';
import { judge } from '../platform/authz.ts';
import type { Facts, LockState, ProjectMemberFacts, UserRecord } from '../platform/authz.ts';
import { ORG_ID_RE } from '../platform/keys.ts';
import { assertSchemaVersion } from '../platform/versioned.ts';
import type { Item } from '../platform/ports.ts';
import type { Logger } from '../platform/redact.ts';
import type { DataPorts } from '../api/common/data.ts';
import { G, T } from '../api/common/model.ts';
import { toFlags } from '../api/common/pipeline.ts';
import { nameHash } from '../api/identity/auth/lockStore.ts';
import type { CounterStore } from '../api/identity/auth/lockStore.ts';
import type { JwtVerifier } from './jwt.ts';
import { isAdminsChannel, parseUserChannel } from './userChannel.ts';

export interface AuthEvent {
  authorizationToken?: string;
  requestContext?: { operation?: string; channelNamespaceName?: string | null; channel?: string | null };
}
export interface AuthResult { isAuthorized: boolean; ttlOverride?: number }
export interface AuthDeps { jwt: JwtVerifier; ports: DataPorts; counter: CounterStore; now(): number; log: Logger }

const DENY: AuthResult = { isAuthorized: false, ttlOverride: 0 };
export const CONNECT_TTL_SEC = 60; // REQ-AWS-603 [TARGET] <= 60 s

const rule = (clauses: Rule['any']): Rule => ({ any: clauses, tenant: 'project', write: false, credentials: [{ use: 'tenant', does: 'realtime subscribe judgement' }], opt: false });
/** Org OPT (IP / idle) cannot be evaluated here: the authorizer event carries no source IP. Signals are content-free; every re-read goes through the API where OPT applies. */
const RULES: Record<'internal' | 'customer', Rule> = {
  internal: rule([{ t: 'ADM' }, { t: 'DEV' }]),
  customer: rule([{ t: 'ADM' }, { t: 'DEV' }, { t: 'C', flag: 'can_view' }]),
};
const noItem = (it: Item | null): Item | null => { if (it) assertSchemaVersion(it); return it; };
function toUser(it: Item): UserRecord {
  const role = it.role === 'admin' || it.role === 'developer' || it.role === 'client' ? it.role : 'client';
  const status = it.status === 'active' || it.status === 'disabled' || it.status === 'invited' ? it.status : 'disabled';
  return { sub: String(it.sub ?? ''), email: String(it.email ?? ''), role, status, affiliation: it.affiliation === 'internal' || it.affiliation === 'partner' ? it.affiliation : null };
}

export async function authorizeRealtime(d: AuthDeps, ev: AuthEvent): Promise<AuthResult> {
  const op = ev.requestContext?.operation;
  if (op !== 'EVENT_CONNECT' && op !== 'EVENT_SUBSCRIBE') { if (op === 'EVENT_PUBLISH') d.log.warn('client publish denied'); return DENY; }
  const claims = ev.authorizationToken ? await d.jwt.verify(ev.authorizationToken) : null;
  if (!claims) return DENY;
  // M1: the lock counter is keyed by the Cognito username (same key function as pipeline.ts / lockStore). No username => the lock check cannot run => DENY (fail closed).
  if (!claims.username) { d.log.warn('realtime no_lock_name'); return DENY; }

  const g = d.ports.global();
  const userItem = noItem(await g.get('main', G.user(claims.sub)));
  const user = userItem ? toUser(userItem) : null;
  const counter = await d.counter.get(nameHash(claims.username));
  const mirror = typeof userItem?.adminLockAt === 'number' ? userItem.adminLockAt : undefined;
  let lock: LockState | undefined = counter ? (counter as LockState) : undefined;
  if (mirror !== undefined && lock?.adminLockAt === undefined) lock = { ...(lock ?? { failCount: 0, lockEvents: [], ver: 0 }), adminLockAt: mirror };
  const facts: Facts = { claims: { sub: claims.sub, email: claims.email, emailVerified: claims.emailVerified, mfaEnrolled: claims.mfaEnrolled }, user, request: { sourceIp: '', now: d.now() }, ...(lock ? { lock } : {}) };

  if (op === 'EVENT_CONNECT') {
    // P0 only (active user, verified e-mail, staff MFA, not admin-locked): reuse judge with a SELF rule.
    const r = judge({ any: [{ t: 'SELF' }], tenant: 'none', write: false, credentials: [{ use: 'none', does: 'connect' }], opt: false }, facts);
    return r.allow ? { isAuthorized: true, ttlOverride: CONNECT_TTL_SEC } : DENY;
  }

  // ---- subscribe ----
  const ch = ev.requestContext?.channel ?? '';
  // per-user namespace (amend-3): own channel only. The id is compared with the VERIFIED JWT sub, never trusted from the path; `admins` needs an active admin.
  if (ev.requestContext?.channelNamespaceName === 'user' || ch.startsWith('/user/')) {
    const uc = parseUserChannel(ch);
    if (!uc || ev.requestContext?.channelNamespaceName !== 'user' || !user) return DENY;
    const p0 = judge({ any: [{ t: 'SELF' }], tenant: 'none', write: false, credentials: [{ use: 'none', does: 'user channel subscribe' }], opt: false }, facts);
    if (!p0.allow) return DENY;
    if (isAdminsChannel(uc.id)) return user.role === 'admin' ? { isAuthorized: true, ttlOverride: 0 } : DENY;
    return uc.id === claims.sub && uc.id === user.sub ? { isAuthorized: true, ttlOverride: 0 } : DENY;
  }
  const parsed = parseChannel(ch); // strict: '*' wildcards, extra segments, non-numeric generation => null
  if (!parsed || ev.requestContext?.channelNamespaceName !== parsed.audience || !/^[a-z0-9]{1,50}$/.test(parsed.projectId)) return DENY;
  if (!user) return DENY;
  const map = noItem(await g.get('main', G.projMap(parsed.projectId)));
  const org = typeof map?.orgId === 'string' && ORG_ID_RE.test(map.orgId) ? map.orgId : undefined;
  if (!org) return DENY;
  const tp = d.ports.tenant(org);
  const meta = noItem(await tp.get('main', T.project(org, parsed.projectId)));
  if (!meta) return DENY;
  facts.project = { id: parsed.projectId, orgId: org, archived: meta.archived === true };
  if (user.role === 'client') {
    const mem = noItem(await tp.get('main', T.member(org, claims.sub))); // authoritative membership (N2), never the reverse copy
    if (!mem || mem.status !== 'active') return DENY;
    facts.activeOrg = org;
    facts.orgMember = { orgId: org, status: 'active', orgRole: mem.orgRole === 'owner' ? 'owner' : 'member' };
  }
  if (user.role !== 'admin') {
    const pm = noItem(await tp.get('main', T.projectMember(org, parsed.projectId, claims.sub)));
    if (pm && (pm.memberRole === 'developer' || pm.memberRole === 'client')) facts.projectMember = { memberRole: pm.memberRole, flags: toFlags(pm) } as ProjectMemberFacts;
  }
  const decision = judge(RULES[parsed.audience], facts);
  if (!decision.allow) return DENY;
  const caller: SubscriberKind = user.role === 'client' ? 'client-viewer' : 'staff';
  try { await assertSubscribableGeneration(tp, { projectOrgId: org, channel: ch, caller }); } catch (e) { if (e instanceof ApiError) return DENY; throw e; }
  return { isAuthorized: true, ttlOverride: 0 };
}
