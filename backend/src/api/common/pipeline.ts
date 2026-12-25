// Request pipeline for api-identity / api-admin (HTTP API payload v2). Order (security U2): route lookup (unknown => 404, handler never runs) ->
// authenticate -> facts (server-side loads only) -> P0 incl. lock GetItem on the counter table -> judge (authz.ts) -> header protocol -> handler -> response.
// The org a handler acts in is `ctx.orgId` (= decision.orgId) ONLY (C1): the path param `o` is removed from `ctx.params`.
import { ACTIVE_ORG_HEADER, IDEMPOTENCY_HEADER, IF_MATCH_VERSION_HEADER, REQUEST_ID_HEADER, VERSION_RESPONSE_HEADER, matchRoute, stripApiBase } from '../../../contracts/index.ts';
import type { RouteSpec } from '../../../contracts/index.ts';
import { ApiError, toHttpError } from '../../platform/errors.ts';
import { judge, sourceIpOf } from '../../platform/authz.ts';
import type { Facts, LockState, OrgSettings, ProjectFacts, ProjectMemberFacts, UserRecord } from '../../platform/authz.ts';
import { ORG_ID_RE } from '../../platform/keys.ts';
import { assertSchemaVersion } from '../../platform/versioned.ts';
import { idemFailureOp, replayHeaders, runIdempotent, validateReqId } from '../../platform/idempotency.ts';
import { runTx } from '../../platform/tx.ts';
import type { IdemResult, IdemWork } from '../../platform/idempotency.ts';
import { newRequestContext } from '../../platform/requestid.ts';
import type { Logger } from '../../platform/redact.ts';
import type { AttrValue, Item } from '../../platform/ports.ts';
import { nameHash } from '../identity/auth/lockStore.ts';
import type { CounterStore } from '../identity/auth/lockStore.ts';
import type { DataPort, DataPorts } from './data.ts';
import { G, T, usernameOf } from './model.ts';
import { FLAG_LIST } from './model.ts';

export interface HttpEvent {
  requestContext?: { http?: { method?: string; sourceIp?: string }; authorizer?: { jwt?: { claims?: Record<string, unknown> } } };
  rawPath?: string;
  headers?: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | undefined> | null;
  body?: string | null;
  isBase64Encoded?: boolean;
}
export interface HttpResult { statusCode: number; headers: Record<string, string>; body: string }

export interface HandlerOut { statusCode: number; body: unknown; headers?: Record<string, string>; version?: number }
export interface Ctx {
  spec: RouteSpec;
  /** Path params WITHOUT `o` (C1). */
  params: Record<string, string>;
  query: Record<string, string | undefined>;
  body: Record<string, unknown>;
  requestId: string;
  actor: UserRecord & { name?: string };
  /** mfa_enrolled claim of the token (Pre Token Generation V2). false on public routes. */
  mfaEnrolled: boolean;
  /** decision.orgId: the only trusted org (C1). undefined on global routes. */
  orgId: string | undefined;
  /** Org a client acts in (verified active membership), undefined for staff. */
  activeOrg: string | undefined;
  /** verified project facts when the route is project-scoped */
  project: ProjectFacts | undefined;
  now: number;
  log: Logger;
  ports: DataPorts;
  deps: AppDeps;
  ifMatch: number | undefined;
  /** Validated Idempotency-Key (writes). Handlers that derive ids from it use it; never log it. */
  reqId: string | undefined;
  /** Caller IP (requestContext.http.sourceIp only). Set on public routes (rate limits). */
  sourceIp?: string;
  /** Which rule clause allowed the call. */
  matched: string;
  /** Runs `work` at most once per (actor, route, Idempotency-Key). Pass orgId for a tenant-scope record, undefined for global. */
  idem(port: DataPort, orgId: string | undefined, work: () => Promise<IdemWork>): Promise<IdemResult>;
  /** After `idem` committed a success and a later side effect failed: store `err` as the response of this Idempotency-Key (replay = the failure). Logs (never throws) when the update itself fails. */
  idemFail(port: DataPort, orgId: string | undefined, err: ApiError): Promise<void>;
}
export type Handler = (ctx: Ctx) => Promise<HandlerOut>;

export interface AppDeps {
  now(): number;
  log(requestId: string): Logger;
  ports: DataPorts;
  counter: CounterStore;
  handlers: Readonly<Record<string, Handler>>;
  /** Extra services handlers use (mailer, cognito admin ...). Typed by the handler modules via declaration merging-free `services`. */
  services: Services;
}
export interface Services {
  mailer?: import('./ses.ts').Mailer;
  signupUrl?: string;
  /** The in-house org the customers of REQ-AWS-317 sit in ("AFRO"). No owner is ever placed there; its member list is admin-only. */
  afroOrgId?: string;
  cognito?: import('../identity/adapters/cognitoAdmin.ts').CognitoAdminPort & import('../identity/adapters/cognitoAdmin.ts').PasswordPort;
  /** Test seam: the 800 ms failure floor of public auth routes. Default = real timer. */
  sleep?: (ms: number) => Promise<void>;
  /** U3c (CMS): queue / object store / image processor ports. */
  cms?: import('../cms/services.ts').CmsServices;
  /** U3e 1b: design refine (export / import). Absent => 503 FEATURE_OFF. */
  refine?: import('../project/refine.ts').RefineServices;
}

const json = (r: HandlerOut, requestId: string, extra: Record<string, string>): HttpResult => ({
  statusCode: r.statusCode,
  headers: { 'content-type': 'application/json', [REQUEST_ID_HEADER]: requestId, ...(r.headers ?? {}), ...extra, ...(r.version !== undefined ? { [VERSION_RESPONSE_HEADER]: String(r.version) } : {}) },
  body: r.statusCode === 204 ? '' : JSON.stringify(r.body ?? {}),
});
const lower = (h: Record<string, string | undefined> | undefined): Record<string, string> => {
  const o: Record<string, string> = {};
  for (const [k, v] of Object.entries(h ?? {})) if (v !== undefined) o[k.toLowerCase()] = v;
  return o;
};

function parseBody(ev: HttpEvent): Record<string, unknown> {
  if (!ev.body) return {};
  let text = ev.body;
  if (ev.isBase64Encoded) text = Buffer.from(text, 'base64').toString('utf8');
  let v: unknown;
  try { v = JSON.parse(text); } catch { throw new ApiError('VALIDATION_FAILED'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ApiError('VALIDATION_FAILED');
  return v as Record<string, unknown>;
}

const ACTIVITY_TOUCH_MS = 60_000;
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
const authTimeMs = (c: { authTime?: number }): number => (c.authTime ?? 0) * 1000;
const NO_ITEM = (it: Item | null): Item | null => { if (it) assertSchemaVersion(it); return it; };

export async function handleHttp(deps: AppDeps, ev: HttpEvent): Promise<HttpResult> {
  const hdr = lower(ev.headers);
  const { requestId } = newRequestContext(hdr[REQUEST_ID_HEADER.toLowerCase()]); // server-minted (#15)
  const log = deps.log(requestId);
  const started = deps.now();
  try {
    const method = ev.requestContext?.http?.method ?? 'GET';
    const path = ev.rawPath ?? '/';
    const rel = stripApiBase(path);
    const m = rel === undefined ? undefined : matchRoute(method, rel);
    if (!m) { log.warn('unknown_route'); throw new ApiError('NOT_FOUND'); } // handler never runs; no reason, no auth oracle
    const { spec } = m;
    const handler = deps.handlers[spec.id];
    if (!handler) { log.error('route has no handler', { routeId: spec.id }); throw new ApiError('NOT_FOUND'); }

    const query = (ev.queryStringParameters ?? {}) as Record<string, string | undefined>;
    if (spec.rule.public) {
      const out = await handler({ ...publicCtx(deps, spec, m.params, query, requestId, log, parseBody(ev)), sourceIp: sourceIpOf(ev) });
      return json(out, requestId, {});
    }

    const claims = ev.requestContext?.authorizer?.jwt?.claims ?? {};
    const sub = str(claims.sub);
    const email = str(claims.email);
    if (!sub) throw new ApiError('UNAUTHENTICATED');
    const authSec = typeof claims.auth_time === 'number' ? claims.auth_time : Number(str(claims.auth_time) ?? '0'); // seconds; NO iat fallback (iat changes on every refresh and would reset idle; security L4 re-check). Missing auth_time => 0 => only USER#.lastActivityAt counts
    const tokenClaims = { authTime: Number.isFinite(authSec) && authSec > 0 ? authSec : undefined, sub, email: email ?? '', emailVerified: claims.email_verified === true || claims.email_verified === 'true', mfaEnrolled: claims.mfa_enrolled === true || claims.mfa_enrolled === 'true' };
    const now = deps.now();
    const lockName = str(claims['cognito:username']) ?? str(claims.username) ?? (email ? usernameOf(email) : undefined); // the Cognito username (== lowercase e-mail by PreSignUp); same value the Verify trigger keys the counter by
    if (!lockName) { log.warn('no_lock_name'); throw new ApiError('UNAUTHENTICATED'); } // M3: no name => the P0 lock check cannot run => fail closed
    const facts = await loadFacts(deps, spec, m.params, hdr, tokenClaims, lockName, sourceIpOf(ev), now);
    const decision = judge(spec.rule, facts);
    if (!decision.allow) throw decision.error;
    if (facts.touchActivity) { // best effort: a failed touch never blocks the request (the idle check itself already passed)
      await deps.ports.global().transact([{ op: 'Update', table: 'main', key: G.user(sub), set: { lastActivityAt: now }, cond: { kind: 'exists' }, label: 'touch' }])
        .catch((e: unknown) => log.warn('activity_touch_failed', { errorName: e instanceof Error ? e.name : 'unknown' }));
    }

    // header protocol (after authz: a caller who may not use the route learns nothing about its header rules)
    let reqId: string | undefined;
    if (spec.idempotency === 'required') reqId = validateReqId(hdr[IDEMPOTENCY_HEADER.toLowerCase()]);
    let ifMatch: number | undefined;
    if (spec.ifMatch === 'required') {
      const raw = hdr[IF_MATCH_VERSION_HEADER.toLowerCase()];
      if (!raw || !/^[1-9]\d{0,9}$/.test(raw)) throw new ApiError('VALIDATION_FAILED', { details: { header: IF_MATCH_VERSION_HEADER } });
      ifMatch = Number(raw);
    }
    const { o: _pathOrg, ...params } = m.params; // C1: handlers never see the path org
    const user = facts.user as UserRecord & { name?: string };
    let replayed = false;
    let idemUsed = false;
    const ctx: Ctx = {
      spec, params, query, body: spec.method === 'GET' ? {} : parseBody(ev), requestId, actor: user, mfaEnrolled: tokenClaims.mfaEnrolled, orgId: decision.orgId,
      activeOrg: facts.activeOrg, project: facts.project ?? undefined, now, log, ports: deps.ports, deps, ifMatch, reqId, matched: decision.matched,
      async idem(port, orgId, work) {
        idemUsed = true;
        if (!reqId) throw new ApiError('INTERNAL');
        const r = await runIdempotent(port, {
          scope: { ...(orgId ? { orgId } : {}), actorSub: sub, routeId: spec.id }, reqId,
          input: { method: spec.method, params: m.params, body: spec.method === 'GET' ? {} : ctxBody(), ...(ifMatch !== undefined ? { ifMatch } : {}) }, now, log,
        }, work);
        replayed = r.replayed;
        return r;
      },
      async idemFail(port, orgId, err) {
        if (!reqId) throw new ApiError('INTERNAL');
        const e = toHttpError(err, requestId);
        try { await runTx(port, [idemFailureOp({ ...(orgId ? { orgId } : {}), actorSub: sub, routeId: spec.id }, reqId, { statusCode: e.statusCode, body: e.body as unknown as AttrValue })]); } catch { log.error('idem_fail_store_failed', { routeId: spec.id }); }
      },
    };
    const ctxBody = (): unknown => ctx.body;
    const out = await handler(ctx);
    if (spec.idempotency === 'required' && !idemUsed) log.error('write route did not apply idempotency', { routeId: spec.id });
    log.info('request', { routeId: spec.id, status: out.statusCode, durationMs: deps.now() - started, matched: decision.matched });
    return json(out, requestId, replayHeaders({ replayed }));
  } catch (e) {
    const r = toHttpError(e, requestId);
    if (r.internal) log.error('internal error', { errorName: e instanceof Error ? e.name : 'unknown', durationMs: deps.now() - started });
    return { statusCode: r.statusCode, headers: { 'content-type': 'application/json', ...r.headers }, body: JSON.stringify(r.body) };
  }
}

function publicCtx(deps: AppDeps, spec: RouteSpec, params: Record<string, string>, query: Record<string, string | undefined>, requestId: string, log: Logger, body: Record<string, unknown>): Ctx {
  const nope = (): never => { throw new ApiError('INTERNAL'); };
  return { spec, params, query, body, requestId, actor: nope as never, mfaEnrolled: false, orgId: undefined, activeOrg: undefined, project: undefined, now: deps.now(), log, ports: deps.ports, deps, ifMatch: undefined, reqId: undefined, matched: 'public', idem: nope, idemFail: nope };
}

async function loadFacts(deps: AppDeps, spec: RouteSpec, params: Record<string, string>, hdr: Record<string, string>, claims: Facts['claims'] & { authTime?: number }, lockName: string, sourceIp: string, now: number): Promise<Facts & { touchActivity?: boolean }> {
  const g = deps.ports.global();
  const userItem = NO_ITEM(await g.get('main', G.user(claims.sub)));
  const user: UserRecord | null = userItem ? toUser(userItem) : null;
  const facts: Facts & { touchActivity?: boolean } = { claims, user, request: { sourceIp, now } };

  // P0 lock check: GetItem on the counter table keyed sha256(lowercase username) (design B SoT). The USER# mirror is also honoured. Errors propagate (fail closed => 500).
  const counter = await deps.counter.get(nameHash(lockName));
  const mirror = typeof userItem?.adminLockAt === 'number' ? userItem.adminLockAt : undefined;
  let lock: LockState | undefined = counter ? (counter as LockState) : undefined;
  if (mirror !== undefined && lock?.adminLockAt === undefined) lock = { ...(lock ?? { failCount: 0, lockEvents: [], ver: 0 }), adminLockAt: mirror };
  if (lock) facts.lock = lock;

  if (!user || user.status !== 'active') return facts; // judge/P0 answers; nothing tenant-side is read for unknown/disabled users
  const isClient = user.role === 'client';
  const lastRecorded = typeof userItem?.lastActivityAt === 'number' ? userItem.lastActivityAt : undefined;
  if (lastRecorded === undefined || now - lastRecorded > ACTIVITY_TOUCH_MS) facts.touchActivity = true; // any authenticated request that is then allowed refreshes the record (<=1/min); a denied request never does

  if (params.o !== undefined) { if (!ORG_ID_RE.test(params.o)) throw new ApiError('NOT_FOUND'); facts.pathOrg = params.o; }
  if (isClient) {
    const raw = hdr[ACTIVE_ORG_HEADER.toLowerCase()];
    if (raw !== undefined) {
      if (!ORG_ID_RE.test(raw)) throw new ApiError('NOT_FOUND');
      const mem = NO_ITEM(await deps.ports.tenant(raw).get('main', T.member(raw, claims.sub))); // N2: membership is verified against T#{org}#MEMBERS, never the reverse-lookup copy
      if (!mem || mem.status !== 'active') throw new ApiError('NOT_FOUND');
      facts.activeOrg = raw;
      facts.orgMember = { orgId: raw, status: 'active', orgRole: mem.orgRole === 'owner' ? 'owner' : 'member' };
      const st = NO_ITEM(await deps.ports.tenant(raw).get('main', T.settings(raw)));
      facts.orgSettings = st ? toSettings(st) : null;
      if (facts.orgSettings?.idleMinutes) { // L4: effective last = max(server-side USER# record, this token's sign-in time). Unset record = fresh (first request after enabling).
        facts.request.lastActivityAt = Math.max(lastRecorded ?? now, authTimeMs(claims));
      }
    }
  }
  if (spec.rule.tenant === 'project' && params.p !== undefined) {
    const map = NO_ITEM(await g.get('main', G.projMap(params.p)));
    const org = typeof map?.orgId === 'string' && ORG_ID_RE.test(map.orgId) ? map.orgId : undefined;
    if (org) {
      const tp = deps.ports.tenant(org);
      const meta = NO_ITEM(await tp.get('main', T.project(org, params.p)));
      if (meta) {
        facts.project = { id: params.p, orgId: org, archived: meta.archived === true };
        if (user.role !== 'admin') {
          const pm = NO_ITEM(await tp.get('main', T.projectMember(org, params.p, claims.sub)));
          if (pm && (pm.memberRole === 'developer' || pm.memberRole === 'client')) facts.projectMember = { memberRole: pm.memberRole, flags: toFlags(pm) } as ProjectMemberFacts;
        }
      } else facts.project = null;
    } else facts.project = null;
  }
  return facts;
}

function toUser(it: Item): UserRecord {
  const role = it.role === 'admin' || it.role === 'developer' || it.role === 'client' ? it.role : 'client';
  const status = it.status === 'active' || it.status === 'disabled' || it.status === 'invited' ? it.status : 'disabled';
  return { sub: String(it.sub ?? ''), email: String(it.email ?? ''), role, status, affiliation: it.affiliation === 'internal' || it.affiliation === 'partner' ? it.affiliation : null, ...(typeof it.name === 'string' ? { name: it.name } : {}) } as UserRecord;
}
function toSettings(it: Item): OrgSettings {
  return { mfaRequired: it.mfaRequired === true, ipAllowlist: Array.isArray(it.ipAllowlist) ? it.ipAllowlist.filter((x): x is string => typeof x === 'string') : [], idleMinutes: typeof it.idleMinutes === 'number' ? it.idleMinutes : null };
}
export function toFlags(it: Item): Partial<Record<(typeof FLAG_LIST)[number], boolean>> {
  const f = (it.flags ?? {}) as Record<string, AttrValue>;
  return Object.fromEntries(FLAG_LIST.map((k) => [k, f[k] === true]));
}
