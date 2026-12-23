// U3c route handlers (pages, events). Org = ctx.orgId only (C1). Writes run inside ctx.idem (IDEM record in the same Tx). Parity: functions/src/cms/callables.ts.
import { ApiError } from '../../platform/errors.ts';
import { pickAllowed, tenantPk } from '../../platform/keys.ts';
import { page, parsePageParams } from '../../platform/pagination.ts';
import type { Item } from '../../platform/ports.ts';
import type { Ctx, Handler } from '../common/pipeline.ts';
import { bad, fromIdem, ok } from '../identity/util.ts';
import { collectAssetIds } from './assets.ts';
import { ID_RE, K } from './common.ts';
import type { CmsCaller, Rec } from './common.ts';
import { planSave, planTransition } from './plan.ts';
import { validateCmsSlug } from './shared/slug.ts';
import { bodyOf, deliveryOf, opsFromPlan, pageView, readBundle, readProject } from './store.ts';

const callerOf = (ctx: Ctx): CmsCaller => ({ uid: ctx.actor.sub, role: ctx.actor.role, name: ctx.actor.name ?? '', email: ctx.actor.email });
const need = (ctx: Ctx): { org: string; p: string } => {
  if (!ctx.project || !ctx.orgId || ctx.project.orgId !== ctx.orgId) throw new ApiError('NOT_FOUND');
  return { org: ctx.orgId, p: ctx.project.id };
};
const pageId = (ctx: Ctx): string => { const id = ctx.params.id; if (!id || !ID_RE.test(id)) throw bad('id'); return id; };

const SAVE_FIELDS = ['type', 'slug', 'title', 'seoTitle', 'seoDescription', 'newsCategory', 'doc', 'coverAssetId'] as const;

const pagesList: Handler = async (ctx) => {
  const { org, p } = need(ctx);
  const { limit, cursor } = parsePageParams(ctx.query);
  const r = await ctx.ports.tenant(org).query({ table: 'main', pk: tenantPk(org, 'P', p), skPrefix: K.pagePrefix, limit, ...(cursor ? { cursor } : {}) });
  const dl = new Map<string, Rec>(); // delivery items (own item per page): one prefix query per listing, capped
  let c: string | undefined;
  for (let i = 0; i < 10; i++) {
    const d = await ctx.ports.tenant(org).query({ table: 'main', pk: tenantPk(org, 'P', p), skPrefix: K.deliveryPrefix, limit: 100, ...(c ? { cursor: c } : {}) });
    for (const x of d.items) if (typeof x.SK === 'string') dl.set(x.SK.slice(K.deliveryPrefix.length), deliveryOf(x) as Rec);
    c = d.nextCursor; if (!c) break;
  }
  return ok(page(r.items.map((it) => pageView(it, false, dl.get(String(it.pageId)) ?? null)), r.nextCursor));
};

const pagesGet: Handler = async (ctx) => {
  const { org, p } = need(ctx);
  const id = pageId(ctx);
  const b = await readBundle(ctx.ports.tenant(org), org, p, id);
  if (!b.page) throw new ApiError('NOT_FOUND');
  return ok({ ...pageView(b.page as Item, true, b.delivery), draft: b.draft, published: b.published }, Number(b.page.ver));
};

const pagesPut: Handler = async (ctx) => {
  const { org, p } = need(ctx);
  const id = pageId(ctx);
  const input = pickAllowed(ctx.body, SAVE_FIELDS) as Rec;
  const t = ctx.ports.tenant(org);
  const caller = callerOf(ctx);
  const r = await ctx.idem(t, org, async () => {
    const [{ project }, b] = await Promise.all([readProject(t, org, p), readBundle(t, org, p, id)]);
    // a creation sends If-Match-Version 1 for an id that does not exist; an update/stale id with any other version is 404/409 (never a silent re-create)
    if (!b.page && ctx.ifMatch !== 1) throw new ApiError('NOT_FOUND');
    const type = b.page ? b.page.type : input.type;
    const slugIt = typeof input.slug === 'string' && validateCmsSlug(input.slug, { excluded: [] }).ok && (type === 'page' || type === 'news') ? await t.get('main', K.slug(org, p, `${type}:${input.slug}`)) : null;
    const existingSlugs = new Set<string>(slugIt && slugIt.pageId !== id && typeof input.slug === 'string' ? [input.slug] : []);
    const ids = new Set([...collectAssetIds(input.doc), ...(typeof input.coverAssetId === 'string' ? [input.coverAssetId] : [])]);
    const assets = new Set<string>();
    for (const a of ids) if (ID_RE.test(a) && (await t.get('main', K.asset(org, p, a)))) assets.add(a);
    let ifMatch = ctx.ifMatch as number;
    if (!b.page) ifMatch = 1;
    let plan: Rec;
    try {
      plan = planSave({ caller, project, page: b.page, existingSlugs, assets, input: { ...input, pageId: id }, ifMatch, publishedAssetIds: b.published ? collectAssetIds(b.published.doc) : [], now: new Date(ctx.now) });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT' && b.page) throw new ApiError('VERSION_CONFLICT', { details: { currentVersion: Number(b.page.ver) } });
      throw e;
    }
    const prev = b.page as Item | null;
    const ops = opsFromPlan(plan, prev, { org, p, actor: caller, now: ctx.now });
    return { ops, response: { statusCode: prev ? 200 : 201, body: { pageId: id, status: 'draft', ver: (prev ? Number(prev.ver) : 0) + 1 } } };
  });
  return fromIdem(r);
};

const TRANSITION_FIELDS = ['action', 'expectedVer', 'draftHash', 'scheduledAt', 'comment', 'note', 'versionSeq', 'proxy'] as const;
const pagesTransition: Handler = async (ctx) => {
  const { org, p } = need(ctx);
  const id = pageId(ctx);
  const b0 = pickAllowed(ctx.body, TRANSITION_FIELDS) as Rec;
  if (typeof b0.action !== 'string') throw bad('action');
  if (!Number.isInteger(b0.expectedVer) || (b0.expectedVer as number) < 1) throw bad('expectedVer');
  if (b0.proxy !== undefined && typeof b0.proxy !== 'boolean') throw bad('proxy');
  const t = ctx.ports.tenant(org);
  const caller = callerOf(ctx);
  const r = await ctx.idem(t, org, async () => {
    const [{ project }, b] = await Promise.all([readProject(t, org, p), readBundle(t, org, p, id)]);
    if (!b.page) throw new ApiError('NOT_FOUND');
    const assets = new Set<string>();
    let snap: Rec | undefined;
    if (b0.action === 'restore') {
      const seq = Number(b0.versionSeq);
      const vit = Number.isInteger(seq) ? await t.get('main', K.version(org, p, id, seq)) : null;
      if (vit && typeof vit.docJson === 'string') snap = { ...bodyOf(vit), title: vit.snapTitle };
      for (const a of collectAssetIds(snap?.doc).concat(typeof snap?.coverAssetId === 'string' ? [snap.coverAssetId] : [])) if (ID_RE.test(a) && (await t.get('main', K.asset(org, p, a)))) assets.add(a);
    }
    let plan: Rec;
    try {
      plan = planTransition({ caller, project, page: b.page, draft: b.draft, published: b.published, snapOf: () => snap, assets, action: b0.action as string, args: { ver: b0.expectedVer, draftHash: b0.draftHash, scheduledAt: b0.scheduledAt, comment: b0.comment, note: b0.note, versionSeq: b0.versionSeq }, proxy: b0.proxy === true, now: new Date(ctx.now) });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') throw new ApiError('VERSION_CONFLICT', { details: { currentVersion: Number(b.page.ver) } });
      throw e;
    }
    const prev = b.page as Item;
    const ops = opsFromPlan(plan, prev, { org, p, actor: caller, now: ctx.now });
    const pg = plan.page as Rec;
    return { ops, response: { statusCode: 200, body: { pageId: id, status: plan.deletePage ? 'deleted' : pg.status, publishSeq: pg.publishSeq ?? 0, ver: Number(prev.ver) + 1, ...(plan.job ? { jobId: (plan.job as Rec).id } : {}) } } };
  });
  const out = fromIdem(r);
  const jobId = (r.response.body as Rec | null)?.jobId;
  if (!r.replayed && typeof jobId === 'string') await enqueueDelivery(ctx, org, p, jobId);
  return out;
};

/** After the Tx. A queue failure is a WARN only: the 15-minute sweep picks the queued job up (never lost, never silent). */
async function enqueueDelivery(ctx: Ctx, org: string, p: string, jobId: string): Promise<void> {
  const q = ctx.deps.services.cms?.queue;
  if (!q) { ctx.log.warn('cms.enqueue.skipped', { orgId: org, projectId: p, why: 'no-queue' }); return; }
  try { await q.send({ v: 1, requestId: ctx.requestId, orgId: org, actor: { sub: ctx.actor.sub, role: ctx.actor.role }, kind: 'cms.publishDelivery', payload: { projectId: p, jobId } }); } catch { ctx.log.warn('cms.enqueue.failed', { orgId: org, projectId: p }); }
}

const eventsList: Handler = async (ctx) => {
  const { org, p } = need(ctx);
  const { limit, cursor } = parsePageParams(ctx.query);
  const r = await ctx.ports.tenant(org).query({ table: 'audit', pk: tenantPk(org, 'P', p), skPrefix: K.evtPrefix, limit, ...(cursor ? { cursor } : {}) });
  const items = r.items.map((it) => { const { PK: _a, SK: _b, schema_version: _c, entity: _d, ...rest } = it; return rest; });
  return ok(page(items, r.nextCursor)); // ascending by time (SK = iso#id); the client reverses
};

export const cmsHandlers: Record<string, Handler> = {
  'projects.cms.pages.list': pagesList, 'projects.cms.pages.get': pagesGet, 'projects.cms.pages.put': pagesPut, 'projects.cms.pages.transition': pagesTransition, 'projects.cms.events.list': eventsList,
};
