// orgs.projects.create (PROJECT_CREATE_STEPS: global reserve+SITEKEY# -> tenant project -> global activate+IDEM), projects.members.put / list (D1: tenant Tx authoritative,
// then global USER#/MEMBER#P# display copy + IDEM in one global Tx; a retry repairs), projectReservationSweep.
import { FLAGS, RESERVATION_MAX_AGE_SECONDS, SCHEMA_VERSION } from '../../../../contracts/index.ts';
import { ApiError, forbidden } from '../../../platform/errors.ts';
import { pickAllowed, tenantPk } from '../../../platform/keys.ts';
import { bumpOp } from '../../../platform/permgen.ts';
import { deriveProjectId } from '../../../platform/projectId.ts';
import type { AttrValue, Item, Key, TxOp } from '../../../platform/ports.ts';
import { runTx } from '../../../platform/tx.ts';
import { versionedCreate } from '../../../platform/versioned.ts';
import type { Logger } from '../../../platform/redact.ts';
import type { Ctx, Handler } from '../../common/pipeline.ts';
import type { DataPorts } from '../../common/data.ts';
import { G, MAX_MEMBERS, T } from '../../common/model.ts';
import { bad, fromIdem, iso, ok, optString, reqString } from '../util.ts';
import { versionedUpdate } from '../../../platform/versioned.ts';

export const siteHost = (url: string): string | null => {
  try { const u = new URL(url.trim()); return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname.toLowerCase().replace(/^www\./, '') : null; } catch { return null; }
};

const stamp = (ctx: Pick<Ctx, 'actor' | 'now'>): Record<string, AttrValue> => ({ schema_version: SCHEMA_VERSION, createdAt: iso(ctx.now), createdBy: ctx.actor.sub, updatedAt: iso(ctx.now), updatedBy: ctx.actor.sub, ver: 1 });
const copyKey = (sub: string, p: string): Key => G.userProject(sub, p);

function memberPut(o: string, p: string, uid: string, memberRole: 'developer' | 'client', flags: Record<string, boolean>, ctx: Pick<Ctx, 'actor' | 'now'>): TxOp {
  return { op: 'Put', table: 'main', item: { ...T.projectMember(o, p, uid), entity: 'PROJECT_MEMBER', uid, memberRole, flags, ...stamp(ctx) }, label: 'member' };
}
const copyPut = (o: string, p: string, uid: string, memberRole: string, ctx: Pick<Ctx, 'actor' | 'now'>): TxOp => ({ op: 'Put', table: 'main', item: { ...copyKey(uid, p), entity: 'USER_PROJECT_COPY', orgId: o, projectId: p, memberRole, ...stamp(ctx) }, label: 'copy' });

// ---- orgs.projects.create -------------------------------------------------

const CREATE_FIELDS = ['clientName', 'siteName', 'siteUrl', 'industry', 'accent', 'launchDate', 'devIds'] as const;

const createProject: Handler = async (ctx) => {
  const org = ctx.orgId as string; // C1: from the decision, never the path-org param
  const reqId = ctx.reqId as string;
  const b = pickAllowed(ctx.body, CREATE_FIELDS) as Record<string, unknown>;
  const clientName = reqString(b, 'clientName'), siteName = reqString(b, 'siteName'), siteUrl = reqString(b, 'siteUrl', 500);
  const host = siteHost(siteUrl);
  if (!host) throw bad('siteUrl');
  const industry = optString(b, 'industry'), accent = optString(b, 'accent', 20), launchDate = optString(b, 'launchDate', 10);
  if (launchDate && !/^\d{4}-\d{2}-\d{2}$/.test(launchDate)) throw bad('launchDate');
  let devIds: string[];
  if (ctx.matched === 'DEV') {
    if (b.devIds !== undefined) throw bad('devIds');
    devIds = [ctx.actor.sub]; // a developer is the only assignee
  } else {
    const d = b.devIds ?? [];
    if (!Array.isArray(d) || d.some((x) => typeof x !== 'string') || d.length > MAX_MEMBERS) throw bad('devIds');
    devIds = [...new Set(d as string[])].filter((x) => x !== ctx.actor.sub);
  }
  const p = deriveProjectId(org, reqId);
  const g = ctx.ports.global();
  const t = ctx.ports.tenant(org);

  const r = await ctx.idem(g, undefined, async () => {
    if (!(await g.get('main', G.org(org)))) throw new ApiError('NOT_FOUND');
    for (const d of devIds) { const u = await g.get('main', G.user(d)); if (!u || u.role !== 'developer' || u.status !== 'active') throw bad('devIds'); }

    // step 1 (global): reserve PROJ# + SITEKEY# in ONE Tx. Our own earlier reservation (same org+reqId) => continue. Anything else => 409 (URL already used).
    const reserveSiteKey = async (): Promise<void> => {
      const sk = await g.get('main', G.siteKey(host));
      if (sk && sk.projectId !== p) throw new ApiError('ALREADY_EXISTS');
      if (!sk) await runTx(g, [{ op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:sitekey', item: { ...G.siteKey(host), entity: 'SITEKEY', projectId: p, orgId: org, reqId, ...stamp(ctx) } }]);
    };
    const mine = (m: Item | null): boolean => !!m && m.orgId === org && m.reqId === reqId;
    const map = await g.get('main', G.projMap(p));
    if (map && !mine(map)) throw new ApiError('ALREADY_EXISTS');
    if (!map) {
      try {
        await runTx(g, [
          { op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:proj-map', item: { ...G.projMap(p), entity: 'PROJ_MAP', orgId: org, reqId, siteUrlKey: host, state: 'reserved', GSI1PK: 'PROJ#RESERVED', GSI1SK: `${iso(ctx.now)}#${p}`, ...stamp(ctx) } },
          { op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:sitekey', item: { ...G.siteKey(host), entity: 'SITEKEY', projectId: p, orgId: org, reqId, ...stamp(ctx) } },
        ]);
      } catch (e) {
        // a concurrent request with the SAME key reserved first: that is a replay, not a conflict. Anyone else's reservation stays 409.
        if (!(e instanceof ApiError) || e.code !== 'ALREADY_EXISTS' || !mine(await g.get('main', G.projMap(p)))) throw e;
        await reserveSiteKey();
      }
    } else await reserveSiteKey();

    // step 2 (tenant): project META + members + MEMBERS version item + requirements, ONE Tx, conditional on META not existing (re-run = no-op)
    if (!(await t.get('main', T.project(org, p)))) {
      const ops: TxOp[] = [
        versionedCreate({ credential: 'tenant', orgId: org, actorSub: ctx.actor.sub, now: ctx.now }, {
          table: 'main', key: T.project(org, p), what: 'project',
          attrs: { clientName, siteName, siteUrl, siteUrlKey: host, ...(industry ? { industry } : {}), ...(accent ? { accent } : {}), ...(launchDate ? { launchDate } : {}), requirements: { status: 'draft', revision: 0 }, archived: false },
          index: { entity: 'PROJECT', ctx: { at: iso(ctx.now), projectId: p } },
        }),
        { op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:members-ver', item: { PK: tenantPk(org, 'P', p), SK: 'MEMBERS', entity: 'MEMBERS', ...stamp(ctx) } },
        { op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:requirements', item: { PK: tenantPk(org, 'P', p), SK: 'REQUIREMENTS', entity: 'REQUIREMENTS', status: 'draft', revision: 0, mode: 'afro', answers: {}, answerMeta: {}, ...stamp(ctx) } },
        ...devIds.map((d) => memberPut(org, p, d, 'developer', {}, ctx)),
      ];
      await runTx(t, ops);
    }
    // step 3 (global): activate the map + display copies; the IDEM record is added by runIdempotent in the SAME Tx (last step)
    const ops: TxOp[] = [...devIds.map((d) => copyPut(org, p, d, 'developer', ctx))];
    if (map?.state !== 'active') ops.push({ op: 'Update', table: 'main', key: G.projMap(p), set: { state: 'active', updatedAt: iso(ctx.now) }, remove: ['GSI1PK', 'GSI1SK'], cond: { kind: 'attrEquals', attr: 'orgId', value: org }, label: 'state:proj-map' });
    return { ops, response: { statusCode: 201, body: { id: p, orgId: org, siteUrlKey: host, ver: 1 } } };
  });
  return fromIdem(r);
};

// ---- projects.members.* ---------------------------------------------------

const memberView = (it: Item): Record<string, unknown> => ({ uid: it.uid, memberRole: it.memberRole, flags: it.flags });

async function listMembers(ctx: Ctx, org: string, p: string): Promise<Item[]> {
  const t = ctx.ports.tenant(org);
  const out: Item[] = [];
  let cursor: string | undefined;
  do {
    const r = await t.query({ table: 'main', pk: tenantPk(org, 'P', p), skPrefix: 'MEMBER#', limit: 100, ...(cursor ? { cursor } : {}) });
    out.push(...r.items); cursor = r.nextCursor;
  } while (cursor);
  return out;
}

const membersList: Handler = async (ctx) => {
  const proj = ctx.project;
  if (!proj) throw new ApiError('NOT_FOUND');
  const ms = await listMembers(ctx, proj.orgId, proj.id);
  const ver = (await ctx.ports.tenant(proj.orgId).get('main', { PK: tenantPk(proj.orgId, 'P', proj.id), SK: 'MEMBERS' }))?.ver;
  return ok({ items: ms.map(memberView) }, typeof ver === 'number' ? ver : undefined);
};

const membersPut: Handler = async (ctx) => {
  const proj = ctx.project;
  if (!proj) throw new ApiError('NOT_FOUND');
  const org = proj.orgId, p = proj.id; // the project's org, derived server-side
  const b = pickAllowed(ctx.body, ['members'] as const) as Record<string, unknown>;
  if (!Array.isArray(b.members) || b.members.length > (ctx.matched === 'OWNER' ? 40 : MAX_MEMBERS)) throw bad('members');
  const isOwner = ctx.matched === 'OWNER';
  const wantRole = isOwner ? 'client' : 'developer'; // OWNER manages client members, ADM the AFRO-side assignees
  const desired = new Map<string, Record<string, boolean>>();
  for (const m of b.members as unknown[]) {
    if (!m || typeof m !== 'object') throw bad('members');
    const mm = pickAllowed(m as Record<string, unknown>, ['uid', 'flags'] as const) as Record<string, unknown>;
    const uid = reqString(mm, 'uid', 128);
    if (desired.has(uid)) throw bad('members');
    const flags: Record<string, boolean> = {};
    if (isOwner) {
      const f = (mm.flags ?? { can_view: true }) as Record<string, unknown>;
      if (!f || typeof f !== 'object' || Array.isArray(f)) throw bad('flags');
      for (const [k, v] of Object.entries(f)) { if (!FLAGS.includes(k as never) || typeof v !== 'boolean') throw bad('flags'); flags[k] = v; }
    } else if (mm.flags !== undefined) throw bad('flags');
    desired.set(uid, flags);
  }
  const t = ctx.ports.tenant(org), g = ctx.ports.global();
  const verKey = { PK: tenantPk(org, 'P', p), SK: 'MEMBERS' };

  const r = await ctx.idem(g, undefined, async () => {
    // validate every uid server-side: developers = active developer users; clients = ACTIVE members of THIS org (tenant membership is authoritative, N2)
    for (const uid of desired.keys()) {
      if (isOwner) { const mem = await t.get('main', T.member(org, uid)); if (!mem || mem.status !== 'active') throw bad('members'); }
      else { const u = await g.get('main', G.user(uid)); if (!u || u.role !== 'developer' || u.status !== 'active') throw bad('members'); }
    }
    const current = (await listMembers(ctx, org, p)).filter((m) => m.memberRole === wantRole);
    const curMap = new Map(current.map((m) => [String(m.uid), m]));
    const verItem = await t.get('main', verKey);
    if (!verItem) throw new ApiError('INTERNAL'); // project without a MEMBERS item: a migration defect (U6), never silently created here
    const same = desired.size === curMap.size && [...desired].every(([u, f]) => { const c = curMap.get(u); return c && JSON.stringify(c.flags ?? {}) === JSON.stringify(f); });
    const expected = ctx.ifMatch as number;
    let ver = Number(verItem.ver);
    if (ver === expected) {
      const removed = [...curMap.keys()].filter((u) => !desired.has(u));
      const ops: TxOp[] = [
        versionedUpdate({ credential: 'tenant', orgId: org, actorSub: ctx.actor.sub, now: ctx.now }, { table: 'main', key: verKey, expectedVersion: expected, set: {}, what: 'project-members' }),
        ...[...desired].map(([u, f]) => memberPut(org, p, u, wantRole, f, ctx)),
        ...removed.map((u): TxOp => ({ op: 'Delete', table: 'main', key: T.projectMember(org, p, u), label: 'member-delete' })),
        bumpOp(org, p, ctx.now), // same Tx as the revocation
      ];
      if (ops.length > 90) throw bad('members');
      await runTx(t, ops); // authoritative
      ver = expected + 1;
      return finish(removed);
    }
    if (ver === expected + 1 && same) return finish([]); // our own earlier attempt already committed: only the display copy is left to repair
    throw new ApiError('VERSION_CONFLICT', { details: { currentVersion: ver } });

    async function finish(removed: string[]) {
      // step 2 (global): display copies (N2: never used for authorization) + IDEM in the same Tx
      const ops: TxOp[] = [
        ...[...desired.keys()].map((u) => copyPut(org, p, u, wantRole, ctx)),
        ...(removed.length ? removed : [...curMap.keys()].filter((u) => !desired.has(u))).map((u): TxOp => ({ op: 'Delete', table: 'main', key: copyKey(u, p), label: 'copy-delete' })),
      ];
      return { ops, response: { statusCode: 200, body: { ver, items: [...desired].map(([uid, flags]) => ({ uid, memberRole: wantRole, flags })) } } };
    }
  });
  return fromIdem(r);
};
void forbidden;

export const projectHandlers: Record<string, Handler> = { 'orgs.projects.create': createProject, 'projects.members.put': membersPut, 'projects.members.list': membersList };

// ---- projectReservationSweep ------------------------------------------------

/** Orphan reservations (PROJ# state reserved, older than 1 h, no T# project META) and the SITEKEY# that names that p are deleted. A map whose META exists is NEVER deleted. */
export async function projectReservationSweep(d: { ports: DataPorts; now(): number; log: Logger }): Promise<{ swept: number; kept: number }> {
  const g = d.ports.global();
  const cutoff = iso(d.now() - RESERVATION_MAX_AGE_SECONDS * 1000);
  let swept = 0, kept = 0;
  let cursor: string | undefined;
  do {
    const r = await g.query({ table: 'main', index: 'GSI1', pk: 'PROJ#RESERVED', limit: 50, ...(cursor ? { cursor } : {}) });
    for (const m of r.items) {
      if (typeof m.createdAt !== 'string' || m.createdAt >= cutoff) continue;
      const p = String(m.PK).slice('PROJ#'.length), org = String(m.orgId);
      try { // one bad item never stops the sweep (it is retried on the next run)
      if (await d.ports.tenant(org).get('main', T.project(org, p))) { kept++; d.log.warn('reservation kept: project exists but map not activated', { projectId: p }); continue; }
      // map + the SITEKEY# naming p go in ONE Tx (a crash can never leave a SITEKEY# that blocks the URL forever)
      const sk = await findSiteKey(g, m);
      const ops: TxOp[] = [{ op: 'Delete', table: 'main', key: G.projMap(p), cond: { kind: 'attrEquals', attr: 'state', value: 'reserved' }, label: 'state:sweep-map' }];
      if (sk) ops.push({ op: 'Delete', table: 'main', key: sk, cond: { kind: 'attrEquals', attr: 'projectId', value: p }, label: 'state:sweep-sitekey' });
      await runTx(g, ops);
      swept++;
      d.log.warn('reservation swept', { projectId: p, orgId: org, siteKeyReleased: !!sk });
      } catch (e) { d.log.warn('reservation sweep item failed', { projectId: p, errorName: e instanceof Error ? e.name : 'unknown' }); }
    }
    cursor = r.nextCursor;
  } while (cursor);
  return { swept, kept };
}
async function findSiteKey(g: import('../../common/data.ts').DataPort, map: Item): Promise<Key | null> {
  const host = typeof map.siteUrlKey === 'string' ? map.siteUrlKey : undefined;
  if (!host) return null;
  const it = await g.get('main', G.siteKey(host));
  return it && it.projectId === String(map.PK).slice('PROJ#'.length) ? G.siteKey(host) : null;
}
