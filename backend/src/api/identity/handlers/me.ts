// me.get / me.mfa.get / me.orgs.list. SELF routes: every value is about the caller (ctx.actor.sub) - there is no id in the request to forge.
import { ApiError } from '../../../platform/errors.ts';
import type { Handler } from '../../common/pipeline.ts';
import { G } from '../../common/model.ts';
import { ok } from '../util.ts';
import { userView } from './users.ts';

const get: Handler = async (ctx) => {
  const it = await ctx.ports.global().get('main', G.user(ctx.actor.sub));
  if (!it) throw new ApiError('NOT_FOUND'); // P0 already required an active USER#; a race with deletion
  return ok(userView(it), typeof it.ver === 'number' ? it.ver : undefined);
};

/** enrolled = the token claim (Pre Token V2 from AdminGetUser). required = AFRO staff (REQ-AWS-205); client orgs may require it per org settings (reported by the org, not here). */
const mfa: Handler = async (ctx) => ok({ enrolled: ctx.mfaEnrolled, required: ctx.actor.role === 'admin' || ctx.actor.role === 'developer' });

/** DISPLAY ONLY (security N2): the company switcher feed (USER#sub / ORG#o, status=active) + the org name. Nothing here grants access:
 *  X-Active-Org is verified by the pipeline against T#{org}#MEMBERS. Staff have no org memberships => []. */
const orgs: Handler = async (ctx) => {
  const g = ctx.ports.global();
  const items: Record<string, unknown>[] = [];
  let cursor: string | undefined;
  do {
    const r = await g.query({ table: 'main', pk: G.user(ctx.actor.sub).PK, skPrefix: G.userOrgPrefix, limit: 100, ...(cursor ? { cursor } : {}) });
    for (const f of r.items) {
      if (f.status !== 'active') continue;
      const orgId = String(f.SK).slice(G.userOrgPrefix.length);
      const org = await g.get('main', G.org(orgId));
      if (!org || org.status !== 'active') continue;
      items.push({ orgId, name: org.name, orgRole: f.orgRole === 'owner' ? 'owner' : 'member', active: ctx.activeOrg === orgId });
    }
    cursor = r.nextCursor;
  } while (cursor && items.length < 100);
  return ok({ items });
};

export const meHandlers: Record<string, Handler> = { 'me.get': get, 'me.mfa.get': mfa, 'me.orgs.list': orgs };
