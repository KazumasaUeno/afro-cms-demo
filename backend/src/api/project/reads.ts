// U3b part 2b: read routes. Missing docs read as 200 / ver 1 / {} (docs.ts convention). Customers never receive staff-only docs; every customer restriction is decided here from stored state, never from the request.
import { ApiError } from '../../platform/errors.ts';
import { readPermGen } from '../../platform/permgen.ts';
import { page, parsePageParams } from '../../platform/pagination.ts';
import { projectPk } from './common.ts';
import type { AttrValue, Item } from '../../platform/ports.ts';
import type { Ctx, Handler, HandlerOut } from '../common/pipeline.ts';
import { K, loadEnv, summaryOf } from './common.ts';
import type { ProjEnv } from './common.ts';
import { docOut, view } from './docs.ts';
import { refineRootNumber } from './refine.ts';

const isClient = (ctx: Ctx): boolean => ctx.actor.role === 'client';
const ok = (body: unknown, version?: number): HandlerOut => ({ statusCode: 200, body, ...(version !== undefined ? { version } : {}) });
const getItem = (e: ProjEnv, ...sk: string[]): Promise<Item | null> => e.t.get('main', K(e.org, e.p, ...sk));
const notFound = (): ApiError => new ApiError('NOT_FOUND');
const forbid = (): ApiError => new ApiError('FORBIDDEN', { reason: 'NOT_PERMITTED' });

/** Customer-visible subset of an approval record (no answers / proposal / internal payloads). */
const CLIENT_APPROVAL_KEYS = ['kind', 'action', 'revision', 'side', 'at', 'byName', 'byRole', 'approvedVia', 'note', 'proxyNote', 'contentHash', 'variant', 'versionKind', 'changedPageCount', 'stagingUrl', 'deliveryDate', 'releaseDate', 'buildDue', 'wbs'];
function approvalView(it: Item, client: boolean): Record<string, AttrValue> {
  const v = view(it);
  v.id = String(it.SK).slice('APPROVAL#'.length);
  if (!client) return v;
  const o: Record<string, AttrValue> = { id: v.id as string };
  for (const k of CLIENT_APPROVAL_KEYS) if (v[k] !== undefined) o[k] = v[k] as AttrValue;
  return o;
}

export async function listAudit(ctx: Ctx, prefix: string, map: (it: Item) => unknown): Promise<HandlerOut> {
  const e = await loadEnv(ctx);
  const pp = parsePageParams(ctx.query);
  // the hand-edit trail (APPROVAL#designRefine#...) is staff-only: a customer's approvals list never carries it (D-39).
  // Filtered INSIDE the query loop: each query asks only for the remaining slots, so the cursor always sits right after the last returned row and a page is filled to
  // `limit` (a bounded 3 extra queries when many hidden rows come first; a still-short page then carries a cursor so the client continues).
  const client = isClient(ctx);
  const items: Item[] = [];
  let cursor = pp.cursor, next: string | undefined;
  for (let q = 0; q < (client ? 4 : 1); q++) {
    const r = await e.t.query({ table: 'audit', pk: projectPk(e.org, e.p), skPrefix: prefix, limit: pp.limit - items.length, ...(cursor ? { cursor } : {}) });
    items.push(...(client ? r.items.filter((it) => !String(it.SK).startsWith('APPROVAL#designRefine#')) : r.items));
    next = r.nextCursor; cursor = next;
    if (!next || items.length >= pp.limit) break;
  }
  return ok(page(items.map(map), next));
}
export async function listMain(ctx: Ctx, prefix: string, map: (it: Item) => unknown): Promise<HandlerOut> {
  const e = await loadEnv(ctx);
  const pp = parsePageParams(ctx.query);
  const r = await e.t.query({ table: 'main', pk: projectPk(e.org, e.p), skPrefix: prefix, limit: pp.limit, ...(pp.cursor ? { cursor: pp.cursor } : {}) });
  return ok(page(r.items.map(map), r.nextCursor));
}

const REV = /^[1-9]\d{0,3}$/;
const revParam = (ctx: Ctx): number => { const v = ctx.params.v; if (!v || !REV.test(v)) throw notFound(); return Number(v); };

export const readHandlers: Record<string, Handler> = {
  // amend-3: {gen} only. Authorization = READ rule (staff or client with can_view) already judged by the pipeline; the number itself carries no content.
  'projects.realtime.get': async (ctx) => {
    const e = await loadEnv(ctx);
    return ok({ gen: await readPermGen(e.t, e.org, e.p) });
  },
  'projects.requirements.get': async (ctx) => {
    const e = await loadEnv(ctx);
    return docOut(await getItem(e, 'REQUIREMENTS'));
  },
  'projects.approvals.list': (ctx) => listAudit(ctx, 'APPROVAL#', (it) => approvalView(it, isClient(ctx))),
  // admin home feed: the GSI2 APPROVALS partition (a Streams projection of the audit records). Oldest first (no reverse query in DataPort; gap noted).
  'admin.approvals.list': async (ctx) => {
    const pp = parsePageParams(ctx.query);
    const r = await ctx.ports.global().query({ table: 'main', index: 'GSI2', pk: 'APPROVALS', limit: pp.limit, ...(pp.cursor ? { cursor: pp.cursor } : {}) });
    return ok(page(r.items.map((it) => ({ kind: it.kind ?? null, side: it.side ?? null, at: it.at ?? null, orgId: it.orgId ?? null, projectId: it.projectId ?? null, id: String(it.SK ?? '').slice('APPROVAL#'.length) })), r.nextCursor));
  },
  'projects.schedule.get': async (ctx) => {
    const e = await loadEnv(ctx);
    if (isClient(ctx)) {
      const rev = summaryOf(e.meta, 'schedule')?.revision;
      if (typeof rev !== 'number' || rev < 1) return docOut(null); // nothing submitted yet: same answer as "missing"
    }
    return docOut(await getItem(e, 'SCHEDULE', 'CURRENT'));
  },
  'projects.schedule.internal.get': async (ctx) => docOut(await getItem(await loadEnv(ctx), 'SCHEDULE', 'INTERNAL')),
  'projects.sitemap.get': async (ctx) => docOut(await getItem(await loadEnv(ctx), 'SITEMAP', 'CURRENT')),
  'projects.sitemap.versions.get': async (ctx) => {
    const e = await loadEnv(ctx);
    const rev = revParam(ctx);
    if (isClient(ctx)) {
      const s = summaryOf(e.meta, 'sitemap');
      const shown = s && (s.status === 'requested' || s.status === 'approved') && s.revision === rev;
      const approved = s && s.approvedRevision === rev;
      if (!shown && !approved) throw notFound(); // fail-closed: customers read only the version being asked / the approved one
    }
    const v = await getItem(e, 'SITEMAP', 'V', String(rev));
    if (!v) throw notFound();
    return docOut(v);
  },
  'projects.design.get': async (ctx) => {
    const e = await loadEnv(ctx);
    const sid = ctx.params.sid ?? '';
    // doc ids of the Firebase design subtree (src/live/repositories.tsx: design/requirements, design/internal, design/memo)
    const SK: Record<string, string> = { requirements: 'ANSWERS', internal: 'INTERNAL', memo: 'MEMO' };
    const tail = SK[sid];
    if (!tail) throw notFound();
    if (isClient(ctx)) {
      if (sid !== 'memo') throw forbid(); // DS-1: customers never read requirements / internal
      const st = summaryOf(e.meta, 'design')?.status;
      if (st !== 'requested' && st !== 'approved') return docOut(null);
    }
    return docOut(await getItem(e, 'DESIGN', tail));
  },
  'projects.design.versions.get': async (ctx) => {
    const e = await loadEnv(ctx);
    const rev = revParam(ctx);
    const v = await getItem(e, 'DESIGN', 'V', String(rev));
    if (!v) throw notFound();
    if (isClient(ctx)) {
      const s = summaryOf(e.meta, 'design');
      const st = s?.status;
      // the version a customer may read: the requested/approved revision; a draft with an approval history shows the last approved one
      const toRead = st === 'requested' || st === 'approved' ? s?.revision : st === 'draft' && typeof s?.approvedRevision === 'number' ? s.approvedRevision : null;
      const internalOnly = v.source === 'studio-ai' && v.customerVisible !== true; // SO-INT
      const hashOk = st === 'draft' || (typeof s?.contentHash === 'string' && v.contentHash === s.contentHash);
      if (toRead !== rev || internalOnly || !hashOk) throw notFound();
    }
    return docOut(v);
  },
  'projects.design.versions.revs.list': async (ctx) => {
    const rev = revParam(ctx);
    return listMain(ctx, `DESIGN#V#${rev}#REV#`, (it) => view(it));
  },
  // U3e 1b (studio-present-tables 2.9): the series lives under REFINE#r{N}#... (N = the root version of the approved design); never the HTML (that is S3 / export only)
  'projects.design.refine.get': async (ctx) => {
    const e = await loadEnv(ctx);
    const state = summaryOf(e.meta, 'design')?.refine ?? null;
    const root = await refineRootNumber(e);
    if (root === null) return ok({ refine: state, work: null });
    const [head, pages] = await Promise.all([getItem(e, 'REFINE', `r${root}`, 'HEAD'), e.t.query({ table: 'main', pk: projectPk(e.org, e.p), skPrefix: `REFINE#r${root}#PG#`, limit: 100 })]);
    const total = pages.items.reduce((n, it) => n + (typeof it.cur === 'number' ? it.cur : 0), 0);
    return ok({ refine: state, work: { rootRevision: root, head: head ? view(head) : null, pages: pages.items.map(view) } }, 1 + total);
  },
  // D-39: the imported result (page, revision, sha) is visible to the customer; the HTML export itself is not (never in an item)
  'projects.design.refine.result.get': async (ctx) => {
    const e = await loadEnv(ctx);
    const root = await refineRootNumber(e);
    if (root === null) return ok({ result: null });
    const pages = await e.t.query({ table: 'main', pk: projectPk(e.org, e.p), skPrefix: `REFINE#r${root}#PG#`, limit: 100 });
    const done = pages.items.filter((it) => typeof it.cur === 'number' && it.cur > 0).map((it) => ({ pageKey: it.pageKey, cur: it.cur, curSha: it.curSha, updatedAt: it.updatedAt }));
    return ok({ result: done.length ? { rootRevision: root, pages: done } : null });
  },
  'projects.design.refine.audit.get': (ctx) => listAudit(ctx, 'APPROVAL#designRefine#', (it) => approvalView(it, false)),
};
