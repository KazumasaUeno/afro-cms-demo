// invites.create / list / resend / revoke. INVITE#{sha256(email)} (global). Status moves only invited -> claimed (claimInvite) | revoked (C2: conditional on the read version).
import { FLAGS } from '../../../../contracts/index.ts';
import { ApiError, forbidden } from '../../../platform/errors.ts';
import { ORG_ID_RE, pickAllowed } from '../../../platform/keys.ts';
import { page, parsePageParams } from '../../../platform/pagination.ts';
import type { AttrValue, Item, TxOp } from '../../../platform/ports.ts';
import { versionedCreate, versionedUpdate } from '../../../platform/versioned.ts';
import type { Ctx, Handler } from '../../common/pipeline.ts';
import { G, emailHash } from '../../common/model.ts';
import { bad, created, fromIdem, num, ok, optString, reqEmail, reqString } from '../util.ts';

export const INVITE_MAX_PROJECTS = 50;
const ALLOWED = ['email', 'name', 'role', 'targetOrgId', 'orgRole', 'projectIds', 'flags', 'affiliation', 'partnerCompany', 'devRole'] as const;

export function inviteView(it: Item): Record<string, unknown> {
  const o: Record<string, unknown> = { id: String(it.PK).slice('INVITE#'.length), email: it.email, name: it.name, role: it.role, status: it.status, sentCount: num(it.sentCount), createdAt: it.createdAt, ver: it.ver };
  for (const k of ['orgId', 'orgRole', 'projectIds', 'flags', 'affiliation', 'partnerCompany', 'devRole']) if (it[k] !== undefined) o[k] = it[k];
  return o;
}

async function inviteOrFail(ctx: Ctx, id: string): Promise<Item> {
  if (!/^[0-9a-f]{64}$/.test(id)) throw new ApiError('NOT_FOUND');
  const inv = await ctx.ports.global().get('main', G.invite(id));
  if (!inv) throw new ApiError('NOT_FOUND');
  // OWNER: own org only; a foreign invite is indistinguishable from a missing one
  if (ctx.matched === 'OWNER' && inv.orgId !== ctx.orgId) throw new ApiError('NOT_FOUND');
  return inv;
}

async function sendMail(ctx: Ctx, inv: { email: string; name: string }): Promise<boolean> {
  const m = ctx.deps.services.mailer;
  if (!m || !ctx.deps.services.signupUrl) { ctx.log.warn('invite mail not sent: mailer not configured'); return false; }
  try {
    await m.sendInvite({ to: inv.email, name: inv.name, inviterLabel: ctx.actor.name ?? 'アフロ', signupUrl: ctx.deps.services.signupUrl });
    return true;
  } catch (e) {
    ctx.log.warn('invite mail failed', { errorName: e instanceof Error ? e.name : 'unknown' }); // sandbox rejection (Q-028) etc: reported via mailSent=false, resend is manual (Q-012)
    return false;
  }
}

const create: Handler = async (ctx) => {
  const b = pickAllowed(ctx.body, ALLOWED) as Record<string, unknown>;
  const email = reqEmail(b);
  const name = reqString(b, 'name');
  const role = b.role;
  if (role !== 'client' && role !== 'developer') throw bad('role'); // admin is never invited via the API
  const isOwner = ctx.matched === 'OWNER';
  if (isOwner && role !== 'client') throw forbidden('NOT_PERMITTED');
  // `orgId` / `entity` are server-owned attribute names (assertNoServerOwned): they are added to the built item below, never passed as input attrs.
  const attrs: Record<string, AttrValue> = { email, name, role, status: 'invited', sentCount: 0 };

  let orgId: string | undefined;
  if (role === 'client') {
    orgId = isOwner ? ctx.orgId : (typeof b.targetOrgId === 'string' ? b.targetOrgId : undefined);
    if (!orgId || !ORG_ID_RE.test(orgId) || (isOwner && b.targetOrgId !== undefined && b.targetOrgId !== orgId)) throw bad('targetOrgId');
    const orgRole = b.orgRole ?? 'member';
    if (orgRole !== 'member' && orgRole !== 'owner') throw bad('orgRole');
    if (isOwner && orgRole !== 'member') throw forbidden('NOT_PERMITTED');
    if (orgRole === 'owner' && orgId === ctx.deps.services.afroOrgId) throw bad('orgRole'); // REQ-AWS-317: no representative in the AFRO org
    const flagsIn = (b.flags ?? { can_view: true }) as Record<string, unknown>;
    if (!flagsIn || typeof flagsIn !== 'object' || Array.isArray(flagsIn)) throw bad('flags');
    const flags: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(flagsIn)) { if (!FLAGS.includes(k as never) || typeof v !== 'boolean') throw bad('flags'); flags[k] = v; }
    const pids = b.projectIds ?? [];
    if (!Array.isArray(pids) || pids.length > INVITE_MAX_PROJECTS || pids.some((x) => typeof x !== 'string')) throw bad('projectIds');
    attrs.orgRole = orgRole; attrs.flags = flags; attrs.projectIds = [...new Set(pids as string[])];
  } else {
    if (b.targetOrgId !== undefined || b.orgRole !== undefined || b.projectIds !== undefined || b.flags !== undefined) throw bad();
    const aff = b.affiliation;
    if (aff !== 'internal' && aff !== 'partner') throw bad('affiliation');
    attrs.affiliation = aff;
    if (aff === 'partner') attrs.partnerCompany = reqString(b, 'partnerCompany');
    const dr = optString(b, 'devRole'); if (dr) attrs.devRole = dr;
  }

  const g = ctx.ports.global();
  const r = await ctx.idem(g, undefined, async () => {
    if (orgId) {
      const org = await g.get('main', G.org(orgId));
      if (!org) throw bad('targetOrgId');
      for (const p of attrs.projectIds as string[]) {
        const m = await g.get('main', G.projMap(p));
        if (!m || m.orgId !== orgId) throw bad('projectIds'); // a project of another org (or none): never stored
      }
    }
    const byEmail = await g.query({ table: 'main', index: 'GSI1', pk: `EMAIL#${email}`, limit: 1 });
    if (byEmail.items.length) throw new ApiError('ALREADY_EXISTS');
    const id = emailHash(email);
    const existing = await g.get('main', G.invite(id));
    if (existing && existing.status !== 'revoked') throw new ApiError('ALREADY_EXISTS');
    const op = versionedCreate({ credential: 'global', actorSub: ctx.actor.sub, now: ctx.now }, { table: 'main', key: G.invite(id), attrs, index: { entity: 'INVITE', ctx: { at: new Date(ctx.now).toISOString(), id } }, what: 'invite' });
    if (op.op === 'Put') { op.item.entity = 'INVITE'; if (orgId) op.item.orgId = orgId; }
    const ops: TxOp[] = [existing ? { ...op, cond: { kind: 'attrEquals', attr: 'status', value: 'revoked' }, label: 'state:invite' } : op];
    return { ops, response: { statusCode: 201, body: { id, email, name, role, status: 'invited', ver: 1 } } };
  });
  const mailSent = r.replayed ? undefined : await sendMail(ctx, { email, name });
  const out = fromIdem(r, mailSent === undefined ? {} : { mailSent });
  return r.response.statusCode === 201 ? { ...out, statusCode: 201 } : out;
};

const list: Handler = async (ctx) => {
  const { limit, cursor } = parsePageParams(ctx.query);
  const r = await ctx.ports.global().query({ table: 'main', index: 'GSI1', pk: 'INVITE#LIST', limit, ...(cursor ? { cursor } : {}) });
  const items = r.items.map(inviteView).sort((a, b) => Number(b.status === 'invited') - Number(a.status === 'invited')); // pending first (within the page)
  return ok(page(items, r.nextCursor));
};

const resend: Handler = async (ctx) => {
  const g = ctx.ports.global();
  const id = ctx.params.id as string;
  let sentTo: { email: string; name: string } | undefined;
  const r = await ctx.idem(g, undefined, async () => {
    const inv = await inviteOrFail(ctx, id);
    if (inv.status !== 'invited') throw new ApiError('CONFLICT');
    sentTo = { email: String(inv.email), name: String(inv.name) };
    const op = versionedUpdate({ credential: 'global', actorSub: ctx.actor.sub, now: ctx.now }, { table: 'main', key: G.invite(id), expectedVersion: num(inv.ver, 1), set: { sentCount: num(inv.sentCount) + 1, lastSentAt: new Date(ctx.now).toISOString() }, what: 'invite' });
    return { ops: [op], response: { statusCode: 200, body: { id, status: 'invited', sentCount: num(inv.sentCount) + 1, ver: num(inv.ver, 1) + 1 } } };
  });
  const mailSent = r.replayed || !sentTo ? undefined : await sendMail(ctx, sentTo);
  return fromIdem(r, mailSent === undefined ? {} : { mailSent });
};

const revoke: Handler = async (ctx) => {
  const g = ctx.ports.global();
  const id = ctx.params.id as string;
  const r = await ctx.idem(g, undefined, async () => {
    const inv = await inviteOrFail(ctx, id);
    if (inv.status !== 'invited') throw new ApiError('CONFLICT'); // C2: invited -> revoked only
    const op = versionedUpdate({ credential: 'global', actorSub: ctx.actor.sub, now: ctx.now }, { table: 'main', key: G.invite(id), expectedVersion: num(inv.ver, 1), set: { status: 'revoked', revokedAt: new Date(ctx.now).toISOString() }, what: 'invite' });
    return { ops: [op], response: { statusCode: 200, body: { id, status: 'revoked', ver: num(inv.ver, 1) + 1 } } };
  });
  return fromIdem(r);
};

export const inviteHandlers: Record<string, Handler> = { 'invites.create': create, 'invites.list': list, 'invites.resend': resend, 'invites.revoke': revoke };
void created;
