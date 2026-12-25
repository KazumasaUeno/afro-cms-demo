// users.get / users.list / users.update / users.unlock. Global credential (USER#), tenant credential only for the permission-generation bump and tenant membership reads.
import { ApiError, forbidden } from '../../../platform/errors.ts';
import { pickAllowed } from '../../../platform/keys.ts';
import { bumpPermGeneration } from '../../../platform/permgen.ts';
import type { BumpTarget } from '../../../platform/permgen.ts';
import { page, parsePageParams } from '../../../platform/pagination.ts';
import { runTx } from '../../../platform/tx.ts';
import type { Item, TxOp } from '../../../platform/ports.ts';
import { versionedUpdate } from '../../../platform/versioned.ts';
import { ORG_ID_RE } from '../../../platform/keys.ts';
import type { Ctx, Handler } from '../../common/pipeline.ts';
import { G, T, usernameOf } from '../../common/model.ts';
import { adminUnlockCounter, isLocked, nameHash } from '../auth/lockStore.ts';
import { bad, fromIdem, iso, num, ok, reqString, strOf } from '../util.ts';

/** Public view of a USER# item. Never lock internals, never keys. */
export function userView(it: Item): Record<string, unknown> {
  const o: Record<string, unknown> = { sub: it.sub, email: it.email, name: it.name, role: it.role, status: it.status, ver: it.ver, createdAt: it.createdAt };
  for (const k of ['affiliation', 'partnerCompany', 'devRole']) if (it[k] !== undefined) o[k] = it[k];
  return o;
}

/** Projects the user belongs to according to the GLOBAL COPY (display/enumeration only: N2). Org comes from the server-side PROJ# map. */
export async function projectsOf(ctx: Ctx, sub: string): Promise<BumpTarget[]> {
  const g = ctx.ports.global();
  const out: BumpTarget[] = [];
  let cursor: string | undefined;
  do {
    const r = await g.query({ table: 'main', pk: G.userProject(sub, 'x').PK, skPrefix: 'MEMBER#P#', limit: 100, ...(cursor ? { cursor } : {}) });
    for (const it of r.items) {
      const p = String(it.SK).slice('MEMBER#P#'.length);
      const m = await g.get('main', G.projMap(p));
      if (m && typeof m.orgId === 'string' && ORG_ID_RE.test(m.orgId)) out.push({ orgId: m.orgId, projectId: p });
    }
    cursor = r.nextCursor;
  } while (cursor);
  return out;
}

async function sharesProject(ctx: Ctx, a: string, b: string): Promise<boolean> {
  for (const t of (await projectsOf(ctx, a)).slice(0, 50)) {
    const tp = ctx.ports.tenant(t.orgId);
    const [ma, mb] = await Promise.all([tp.get('main', T.projectMember(t.orgId, t.projectId, a)), tp.get('main', T.projectMember(t.orgId, t.projectId, b))]);
    if (ma && mb) return true;
  }
  return false;
}

const get: Handler = async (ctx) => {
  const uid = ctx.params.uid as string;
  const target = await ctx.ports.global().get('main', G.user(uid));
  if (!target) throw new ApiError('NOT_FOUND');
  if (ctx.matched === 'OWNER') {
    // own org members only; never reveal other-org membership => 404
    if (!ctx.orgId) throw new ApiError('NOT_FOUND');
    const mem = await ctx.ports.tenant(ctx.orgId).get('main', T.member(ctx.orgId, uid));
    if (!mem) throw new ApiError('NOT_FOUND');
  } else if (ctx.matched === 'DEV') {
    const internalStaff = (target.role === 'admin' || target.role === 'developer') && target.affiliation === 'internal';
    if (!(internalStaff || uid === ctx.actor.sub || (await sharesProject(ctx, ctx.actor.sub, uid)))) throw new ApiError('NOT_FOUND');
  }
  return ok(userView(target), typeof target.ver === 'number' ? target.ver : undefined);
};

const list: Handler = async (ctx) => {
  const { limit, cursor } = parsePageParams(ctx.query);
  const r = await ctx.ports.global().query({ table: 'main', index: 'GSI2', pk: 'USER#LIST', limit, ...(cursor ? { cursor } : {}) });
  // `locked` feeds the admin pill: the lock counter (15 min / admin lock) or the USER# mirror of adminLockAt. A counter read failure never hides the list (locked=false is then unknown, logged).
  const items = await Promise.all(r.items.map(async (it) => {
    let locked = typeof it.adminLockAt === 'number';
    if (!locked && typeof it.email === 'string') {
      try { locked = isLocked(await ctx.deps.counter.get(nameHash(usernameOf(it.email))), ctx.now); } catch (e) { ctx.log.warn('users.list: lock state unreadable', { errorName: e instanceof Error ? e.name : 'unknown' }); }
    }
    return { ...userView(it), locked };
  }));
  return ok(page(items, r.nextCursor));
};

const ALLOWED = ['name', 'status', 'devRole', 'partnerCompany'] as const;

const update: Handler = async (ctx) => {
  const uid = ctx.params.uid as string;
  const body = pickAllowed(ctx.body, ALLOWED) as Record<string, unknown>;
  if (Object.keys(body).length === 0) throw bad();
  if (uid === ctx.actor.sub) throw forbidden('NOT_PERMITTED'); // not self
  const g = ctx.ports.global();
  const expected = ctx.ifMatch as number;

  const r = await ctx.idem(g, undefined, async () => {
    const cur = await g.get('main', G.user(uid));
    if (!cur) throw new ApiError('NOT_FOUND');
    if (cur.role === 'admin') throw forbidden('NOT_PERMITTED'); // M-5: not another admin
    const set: Record<string, string> = { lastReq: ctx.reqId as string };
    if (body.name !== undefined) set.name = reqString(body, 'name');
    if (body.devRole !== undefined) { if (cur.role !== 'developer') throw bad('devRole'); set.devRole = reqString(body, 'devRole'); }
    if (body.partnerCompany !== undefined) { if (cur.role !== 'developer' || cur.affiliation !== 'partner') throw bad('partnerCompany'); set.partnerCompany = reqString(body, 'partnerCompany'); }
    let disabling = false;
    if (body.status !== undefined) {
      // C2: status moves only along the transition table active <-> disabled; the write is conditioned on the version just read (= on that status).
      if (body.status !== 'active' && body.status !== 'disabled') throw bad('status');
      const alreadyApplied = cur.ver === expected + 1 && cur.status === body.status && cur.lastReq === ctx.reqId;
      if (!alreadyApplied && !((cur.status === 'active' && body.status === 'disabled') || (cur.status === 'disabled' && body.status === 'active'))) throw new ApiError('CONFLICT');
      set.status = body.status;
      disabling = body.status === 'disabled';
    }
    let ver = num(cur.ver, 1);
    if (cur.ver === expected) {
      await runTx(g, [versionedUpdate({ credential: 'global', actorSub: ctx.actor.sub, now: ctx.now }, { table: 'main', key: G.user(uid), expectedVersion: expected, set, what: 'user' })]);
      ver = expected + 1;
    } else {
      const same = cur.ver === expected + 1 && cur.lastReq === ctx.reqId && Object.entries(set).every(([k, v]) => cur[k] === v);
      if (!same) throw new ApiError('VERSION_CONFLICT', { details: { currentVersion: num(cur.ver) } }); // a retry of our own earlier step is a no-op
    }
    if (disabling) await bumpPermGeneration((o) => ctx.ports.tenant(o), await projectsOf(ctx, uid), ctx.now); // after the revocation is persisted
    const after = { ...cur, ...set, ver, updatedBy: ctx.actor.sub };
    return { ops: [] as TxOp[], response: { statusCode: 200, body: userView(after) as never } };
  });
  return fromIdem(r);
};

const unlock: Handler = async (ctx) => {
  const uid = ctx.params.uid as string;
  if (uid === ctx.actor.sub) throw forbidden('NOT_PERMITTED');
  const g = ctx.ports.global();
  const r = await ctx.idem(g, undefined, async () => {
    const target = await g.get('main', G.user(uid));
    if (!target || typeof target.email !== 'string') throw new ApiError('NOT_FOUND');
    const id = nameHash(usernameOf(target.email));
    const counter = await ctx.deps.counter.get(id);
    const mirrored = typeof target.adminLockAt === 'number';
    if (counter?.adminLockAt === undefined && !mirrored) throw new ApiError('CONFLICT'); // target must be locked
    if (counter?.adminLockAt !== undefined && !(await adminUnlockCounter(ctx.deps.counter, id, ctx.now))) throw new ApiError('CONFLICT');
    // Mirror (if any) is cleared AFTER the counter, so a retry after a failure here still finishes (the counter is no longer locked, the mirror is).
    const ops: TxOp[] = mirrored ? [{ op: 'Update', table: 'main', key: G.user(uid), set: { updatedAt: iso(ctx.now), updatedBy: ctx.actor.sub }, remove: ['adminLockAt'], cond: { kind: 'exists' }, label: 'state:unlock' }] : [];
    ctx.log.warn('audit: admin unlock', { event: 'admin_unlock', actorSub: ctx.actor.sub, targetSub: uid }); // audit record (no e-mail)
    return { ops, response: { statusCode: 200, body: { sub: uid, unlocked: true } } };
  });
  return fromIdem(r);
};

export const userHandlers: Record<string, Handler> = { 'users.get': get, 'users.list': list, 'users.update': update, 'users.unlock': unlock };
void strOf;
