// projects.list / projects.get / projects.update / projects.archive. The body is shaped like the frontend ProjectDoc (afro-cms-demo src/live/model.ts projectDoc),
// so the browser maps it with no translation: id, clientName, siteName, siteUrl, industry, accent, launchDate, ownerUid, memberUids, requirements, archived, updatedAt, consult, <stage summaries>.
// Visibility (Firebase parity): admin = every project (firestore.rules:300 isAdmin, repositories.tsx:79 no filter); developer = projects whose members include the caller
// (firestore.rules:34/302 assignedHere = memberUids contains uid, repositories.tsx:79 where memberUids array-contains); client = only projects of the ACTIVE org the caller may view
// (firestore.rules:35/300 clientOf; AWS: can_view of the authoritative T#..#MEMBER#uid item, org owner = all flags: platform/authz.ts effectiveFlags). Membership copies on USER# are display-only (N2): the tenant item decides.
import { ApiError } from '../../../platform/errors.ts';
import { effectiveFlags } from '../../../platform/authz.ts';
import { ORG_ID_RE, pickAllowed, tenantPk } from '../../../platform/keys.ts';
import { page, parsePageParams } from '../../../platform/pagination.ts';
import type { AttrValue, Item, TxOp } from '../../../platform/ports.ts';
import type { Ctx, Handler } from '../../common/pipeline.ts';
import type { DataPort } from '../../common/data.ts';
import { G, T } from '../../common/model.ts';
import { K } from '../../project/common.ts';
import { bad, fromIdem, iso, ok, optString } from '../util.ts';

const STAGES = ['schedule', 'sitemap', 'design', 'build', 'quality', 'operation'] as const;
const ROUNDS = 3; // bounded refill rounds when visibility filtering shortens a page (a still-short page carries a cursor)

async function memberUidsOf(t: DataPort, org: string, p: string): Promise<string[]> {
  const out: string[] = [];
  let cursor: string | undefined;
  do {
    const r = await t.query({ table: 'main', pk: tenantPk(org, 'P', p), skPrefix: 'MEMBER#', limit: 100, ...(cursor ? { cursor } : {}) });
    for (const m of r.items) if (m.memberRole === 'developer' && typeof m.uid === 'string') out.push(m.uid);
    cursor = r.nextCursor;
  } while (cursor);
  return out.sort();
}

/** META (+ CONSULT summary + AFRO-side member uids for staff) -> ProjectDoc-shaped body. Customers never get memberUids (staff identities). */
export async function projectBody(ctx: Ctx, org: string, p: string, meta: Item): Promise<Record<string, unknown>> {
  const t = ctx.ports.tenant(org);
  const staff = ctx.actor.role !== 'client';
  const [consult, memberUids] = await Promise.all([t.get('main', K(org, p, 'CONSULT')), staff ? memberUidsOf(t, org, p) : Promise.resolve([] as string[])]);
  const r = (meta.requirements && typeof meta.requirements === 'object' ? meta.requirements : {}) as Record<string, AttrValue>;
  const o: Record<string, unknown> = {
    id: p, orgId: org,
    clientName: meta.clientName ?? '', siteName: meta.siteName ?? '', siteUrl: meta.siteUrl ?? '', industry: meta.industry ?? '', accent: meta.accent ?? '',
    ...(meta.launchDate !== undefined ? { launchDate: meta.launchDate } : {}),
    ownerUid: typeof meta.createdBy === 'string' ? meta.createdBy : '',
    requirements: r, archived: meta.archived === true, updatedAt: meta.updatedAt ?? null, createdAt: meta.createdAt ?? null, ver: typeof meta.ver === 'number' ? meta.ver : 1,
    consult: consult && typeof consult.count === 'number' && consult.count > 0 ? { count: consult.count, lastAt: consult.lastAt ?? null, lastSide: consult.lastSide ?? 'afro', lastName: consult.lastName ?? '' } : null,
  };
  if (staff) o.memberUids = memberUids;
  for (const s of STAGES) { const v = meta[s]; if (v && typeof v === 'object' && !Array.isArray(v)) o[s] = v; }
  return o;
}

const metaOf = async (ctx: Ctx, org: string, p: string): Promise<Item | null> => ctx.ports.tenant(org).get('main', T.project(org, p));

const get: Handler = async (ctx) => {
  const proj = ctx.project;
  if (!proj) throw new ApiError('NOT_FOUND');
  const meta = await metaOf(ctx, proj.orgId, proj.id);
  if (!meta) throw new ApiError('NOT_FOUND');
  return ok(await projectBody(ctx, proj.orgId, proj.id, meta), typeof meta.ver === 'number' ? meta.ver : undefined);
};

const list: Handler = async (ctx) => {
  const pp = parsePageParams(ctx.query);
  const g = ctx.ports.global();
  const sub = ctx.actor.sub;
  const out: { org: string; p: string; meta: Item }[] = [];
  let cursor = pp.cursor, next: string | undefined;

  if (ctx.actor.role === 'client') {
    const org = ctx.activeOrg;
    if (!org) throw new ApiError('NOT_FOUND');
    const t = ctx.ports.tenant(org);
    const mem = await t.get('main', T.member(org, sub));
    const orgRole = mem?.orgRole === 'owner' ? 'owner' : 'member';
    for (let q = 0; q < ROUNDS; q++) {
      const r = await t.query({ table: 'main', index: 'GSI1', pk: tenantPk(org, 'PROJECTS'), limit: pp.limit - out.length, ...(cursor ? { cursor } : {}) });
      const rows = await Promise.all(r.items.map(async (it) => {
        const p = typeof it.projectId === 'string' ? it.projectId : String(it.PK).slice(`T#${org}#P#`.length);
        const pm = orgRole === 'owner' ? null : await t.get('main', T.projectMember(org, p, sub));
        if (!effectiveFlags(pm ? { memberRole: pm.memberRole === 'developer' ? 'developer' : 'client', flags: (pm.flags ?? {}) as Record<string, boolean> } as never : null, orgRole).can_view) return null;
        return { org, p, meta: it.requirements !== undefined ? it : await t.get('main', T.project(org, p)) };
      }));
      for (const x of rows) if (x?.meta) out.push(x as { org: string; p: string; meta: Item });
      next = r.nextCursor; cursor = next;
      if (!next || out.length >= pp.limit) break;
    }
  } else if (ctx.actor.role === 'admin') {
    for (let q = 0; q < ROUNDS; q++) {
      const r = await g.query({ table: 'main', index: 'GSI2', pk: 'PROJECTS', limit: pp.limit - out.length, ...(cursor ? { cursor } : {}) });
      const rows = await Promise.all(r.items.map(async (it) => {
        const org = String(it.orgId ?? ''), p = String(it.projectId ?? '');
        if (!ORG_ID_RE.test(org) || !p) return null;
        const meta = await metaOf(ctx, org, p);
        return meta ? { org, p, meta } : null;
      }));
      for (const x of rows) if (x) out.push(x);
      next = r.nextCursor; cursor = next;
      if (!next || out.length >= pp.limit) break;
    }
  } else { // developer: enumerate through the display copies, decide by the authoritative tenant member item (N2)
    for (let q = 0; q < ROUNDS; q++) {
      const r = await g.query({ table: 'main', pk: G.userProject(sub, 'x').PK, skPrefix: 'MEMBER#P#', limit: pp.limit - out.length, ...(cursor ? { cursor } : {}) });
      const rows = await Promise.all(r.items.map(async (it) => {
        const p = String(it.SK).slice('MEMBER#P#'.length);
        const map = await g.get('main', G.projMap(p));
        const org = typeof map?.orgId === 'string' && ORG_ID_RE.test(map.orgId) ? map.orgId : undefined;
        if (!org) return null;
        const pm = await ctx.ports.tenant(org).get('main', T.projectMember(org, p, sub));
        if (!pm || pm.memberRole !== 'developer') return null;
        const meta = await metaOf(ctx, org, p);
        return meta ? { org, p, meta } : null;
      }));
      for (const x of rows) if (x) out.push(x);
      next = r.nextCursor; cursor = next;
      if (!next || out.length >= pp.limit) break;
    }
  }
  const items = await Promise.all(out.map((x) => projectBody(ctx, x.org, x.p, x.meta)));
  return ok(page(items, next));
};

// ---- writes ---------------------------------------------------------------------------------------------------------------

const UPDATE_FIELDS = ['clientName', 'siteName', 'industry', 'accent', 'launchDate'] as const; // siteUrl / siteUrlKey are immutable (G-6)

const update: Handler = async (ctx) => {
  const proj = ctx.project;
  if (!proj) throw new ApiError('NOT_FOUND');
  const b = pickAllowed(ctx.body, UPDATE_FIELDS) as Record<string, unknown>;
  if (Object.keys(b).length === 0 || Object.keys(ctx.body).some((k) => !(UPDATE_FIELDS as readonly string[]).includes(k))) throw bad();
  const set: Record<string, AttrValue> = {};
  for (const k of ['clientName', 'siteName'] as const) { const v = optString(b, k); if (v !== undefined) set[k] = v; }
  for (const [k, max] of [['industry', 100], ['accent', 20]] as const) { const v = optString(b, k, max); if (v !== undefined) set[k] = v; }
  const ld = optString(b, 'launchDate', 10);
  if (ld !== undefined) { if (!/^\d{4}-\d{2}-\d{2}$/.test(ld)) throw bad('launchDate'); set.launchDate = ld; }
  const org = proj.orgId, p = proj.id, expected = ctx.ifMatch as number, t = ctx.ports.tenant(org);
  const r = await ctx.idem(t, org, async () => {
    const cur = await metaOf(ctx, org, p);
    if (!cur) throw new ApiError('NOT_FOUND');
    if (cur.archived === true) throw new ApiError('CONFLICT', { details: { reason: 'archived' } });
    const ver = typeof cur.ver === 'number' ? cur.ver : 1;
    if (ver !== expected) throw new ApiError('VERSION_CONFLICT', { details: { currentVersion: ver } });
    const op: TxOp = { op: 'Update', table: 'main', key: T.project(org, p), set: { ...set, ver: ver + 1, updatedAt: iso(ctx.now), updatedBy: ctx.actor.sub }, cond: { kind: 'all', of: [{ kind: 'attrEquals', attr: 'ver', value: ver }, { kind: 'attrEqualsOrAbsent', attr: 'archived', value: false }] }, label: 'version:project' };
    return { ops: [op], response: { statusCode: 200, body: { id: p, ver: ver + 1 } } };
  });
  return fromIdem(r);
};

const archive: Handler = async (ctx) => {
  const proj = ctx.project;
  if (!proj) throw new ApiError('NOT_FOUND');
  const org = proj.orgId, p = proj.id, t = ctx.ports.tenant(org);
  const r = await ctx.idem(t, org, async () => {
    const cur = await metaOf(ctx, org, p);
    if (!cur) throw new ApiError('NOT_FOUND');
    if (cur.archived === true) return { ops: [], response: { statusCode: 200, body: { id: p, archived: true, ver: typeof cur.ver === 'number' ? cur.ver : 1 } } }; // already archived: no-op
    const ver = typeof cur.ver === 'number' ? cur.ver : 1;
    const op: TxOp = { op: 'Update', table: 'main', key: T.project(org, p), set: { archived: true, ver: ver + 1, updatedAt: iso(ctx.now), updatedBy: ctx.actor.sub }, cond: { kind: 'attrEquals', attr: 'ver', value: ver }, label: 'state:archive' };
    return { ops: [op], response: { statusCode: 200, body: { id: p, archived: true, ver: ver + 1 } } };
  });
  return fromIdem(r);
};

export const projectReadHandlers: Record<string, Handler> = { 'projects.list': list, 'projects.get': get, 'projects.update': update, 'projects.archive': archive };
