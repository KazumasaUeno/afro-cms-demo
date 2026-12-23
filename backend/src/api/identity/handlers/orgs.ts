// orgs.list / orgs.create / orgs.members.* . Org id is server-derived (never from the body); the org of members.* is ctx.orgId (C1), never the path-org param.
import { createHash } from 'node:crypto';
import { ApiError, forbidden } from '../../../platform/errors.ts';
import { pickAllowed, tenantPk } from '../../../platform/keys.ts';
import { page, parsePageParams } from '../../../platform/pagination.ts';
import { bumpPermGeneration } from '../../../platform/permgen.ts';
import type { Item, TxOp } from '../../../platform/ports.ts';
import { runTx } from '../../../platform/tx.ts';
import { versionedCreate, versionedUpdate } from '../../../platform/versioned.ts';
import type { Ctx, Handler } from '../../common/pipeline.ts';
import { G, T } from '../../common/model.ts';
import { fromIdem, num, ok, reqString } from '../util.ts';

const orgView = (it: Item): Record<string, unknown> => ({ id: String(it.PK).slice('ORG#'.length), name: it.name, status: it.status, createdAt: it.createdAt, ver: it.ver });
const memberView = (it: Item): Record<string, unknown> => ({ uid: String(it.SK).slice('MEMBER#'.length), orgRole: it.orgRole, status: it.status, name: it.name, email: it.email, ver: it.ver });

const list: Handler = async (ctx) => {
  const { limit, cursor } = parsePageParams(ctx.query);
  const r = await ctx.ports.global().query({ table: 'main', index: 'GSI1', pk: 'ORG#LIST', limit, ...(cursor ? { cursor } : {}) });
  return ok(page(r.items.map(orgView), r.nextCursor));
};

const create: Handler = async (ctx) => {
  const b = pickAllowed(ctx.body, ['name'] as const) as Record<string, unknown>;
  const name = reqString(b, 'name');
  const reqId = ctx.reqId as string;
  const orgId = `org-${createHash('sha256').update(`${ctx.actor.sub}:${reqId}`).digest('hex').slice(0, 16)}`; // deterministic per request: a retry finds its own org
  const g = ctx.ports.global();
  const r = await ctx.idem(g, undefined, async () => {
    // step 1 (global): ORG# item. Same actor + same request => our own earlier attempt => continue.
    try {
      await runTx(g, [versionedCreate({ credential: 'global', actorSub: ctx.actor.sub, now: ctx.now }, { table: 'main', key: G.org(orgId), attrs: { name, status: 'active', createReq: reqId }, index: { entity: 'ORG', ctx: { at: new Date(ctx.now).toISOString(), id: orgId } }, what: 'org' })]);
    } catch (e) {
      const ex = e instanceof ApiError && e.code === 'ALREADY_EXISTS' ? await g.get('main', G.org(orgId)) : null;
      if (!ex || ex.createReq !== reqId || ex.createdBy !== ctx.actor.sub) throw e;
    }
    // step 2 (tenant): empty settings. Safe to re-run.
    const t = ctx.ports.tenant(orgId);
    if (!(await t.get('main', T.settings(orgId)))) {
      await runTx(t, [versionedCreate({ credential: 'tenant', orgId, actorSub: ctx.actor.sub, now: ctx.now }, { table: 'main', key: T.settings(orgId), attrs: { mfaRequired: false, ipAllowlist: [], idleMinutes: null }, what: 'org-settings' })]);
    }
    return { ops: [] as TxOp[], response: { statusCode: 201, body: { id: orgId, name, status: 'active', ver: 1 } } };
  });
  return fromIdem(r);
};

const members: Handler = async (ctx) => {
  const org = ctx.orgId as string;
  if (org === ctx.deps.services.afroOrgId && ctx.matched !== 'ADM') throw new ApiError('NOT_FOUND'); // REQ-AWS-317: the AFRO org's member list is admin-only
  const { limit, cursor } = parsePageParams(ctx.query);
  const r = await ctx.ports.tenant(org).query({ table: 'main', pk: tenantPk(org, 'MEMBERS'), skPrefix: 'MEMBER#', limit, ...(cursor ? { cursor } : {}) });
  return ok(page(r.items.map(memberView), r.nextCursor));
};

/** All project ids of the org (tenant-shaped GSI1 PROJECTS). */
export async function orgProjectIds(ctx: Ctx, org: string): Promise<string[]> {
  const t = ctx.ports.tenant(org);
  const out: string[] = [];
  let cursor: string | undefined;
  do {
    const r = await t.query({ table: 'main', index: 'GSI1', pk: tenantPk(org, 'PROJECTS'), limit: 100, ...(cursor ? { cursor } : {}) });
    for (const it of r.items) { const m = /^T#org-[a-z0-9-]+#P#([^#]+)$/.exec(String(it.PK)); if (m) out.push(m[1] as string); }
    cursor = r.nextCursor;
  } while (cursor);
  return out;
}

function setStatus(to: 'active' | 'disabled'): Handler {
  return async (ctx) => {
    const org = ctx.orgId as string; // C1
    const uid = ctx.params.uid as string;
    const t = ctx.ports.tenant(org);
    const r = await ctx.idem(t, org, async () => {
      const cur = await t.get('main', T.member(org, uid));
      if (!cur) throw new ApiError('NOT_FOUND');
      if (ctx.matched === 'OWNER') {
        if (uid === ctx.actor.sub) throw forbidden('NOT_PERMITTED'); // B-10: not self
        if (cur.orgRole === 'owner') throw forbidden('NOT_PERMITTED'); // B-10: not another owner
      }
      const already = cur.status === to && cur.lastReq === ctx.reqId; // our own earlier step (revocation persisted, bump may not have run)
      if (!already) {
        if (cur.status === to) throw new ApiError('CONFLICT'); // C2: only active -> disabled / disabled -> active
        if (to === 'active') {
          const u = await ctx.ports.global().get('main', G.user(uid));
          if (!u || u.status !== 'active') throw new ApiError('CONFLICT'); // the user must be active
        }
        await runTx(t, [versionedUpdate({ credential: 'tenant', orgId: org, actorSub: ctx.actor.sub, now: ctx.now }, { table: 'main', key: T.member(org, uid), expectedVersion: num(cur.ver, 1), set: { status: to, lastReq: ctx.reqId as string }, what: 'org-member' })]);
      }
      // revocation first, then the generation bump for every project of the org (re-enabling also bumps: the channel set changes)
      await bumpPermGeneration((o) => ctx.ports.tenant(o), (await orgProjectIds(ctx, org)).map((projectId) => ({ orgId: org, projectId })), ctx.now);
      return { ops: [] as TxOp[], response: { statusCode: 200, body: { uid, status: to, ver: already ? num(cur.ver) : num(cur.ver, 1) + 1 } } };
    });
    return fromIdem(r);
  };
}

export const orgHandlers: Record<string, Handler> = {
  'orgs.list': list, 'orgs.create': create, 'orgs.members.list': members,
  'orgs.members.disable': setStatus('disabled'), 'orgs.members.enable': setStatus('active'),
};
