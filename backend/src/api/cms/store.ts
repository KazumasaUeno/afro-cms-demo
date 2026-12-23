// U3c persistence helpers: item shapes <-> planner records, plan -> TxOps. All keys via K (common.ts) / platform key builders.
import { SCHEMA_VERSION } from '../../../contracts/index.ts';
import { auditAppendOp } from '../../platform/audit.ts';
import { deriveIndexKeys } from '../../platform/keys.ts';
import type { AttrValue, Item, TxOp } from '../../platform/ports.ts';
import type { DataPort } from '../common/data.ts';
import { T } from '../common/model.ts';
import { clean, isoOf, K, packDoc, projectStageOf, unpackDoc } from './common.ts';
import type { CmsCaller, CmsProject, Rec } from './common.ts';

const OWNED = ['PK', 'SK', 'GSI1PK', 'GSI1SK', 'GSI2PK', 'GSI2SK', 'ver', 'schema_version', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy', 'entity', 'projectId'];
const strip = (r: Rec): Rec => { const o: Rec = {}; for (const [k, v] of Object.entries(r)) if (!OWNED.includes(k) && v !== undefined) o[k] = v; return o; };
const iso = (ms: number): string => new Date(ms).toISOString();

/** META + publish target -> the project facts the planners need. */
export async function readProject(t: DataPort, org: string, p: string): Promise<{ project: CmsProject; target: Item | null }> {
  const [meta, target] = await Promise.all([t.get('main', T.project(org, p)), t.get('main', K.target(org, p))]);
  const m = (meta ?? {}) as Rec;
  const excluded = Array.isArray(target?.excludedPaths) ? (target?.excludedPaths as unknown[]).filter((x): x is string => typeof x === 'string') : [];
  return { project: { id: p, stage: projectStageOf(m), archived: m.archived === true, excludedPaths: excluded, ...(typeof target?.mode === 'string' ? { publishMode: target.mode } : {}) }, target };
}

export const pageOf = (it: Item | null): Rec | null => (it ? { ...it } : null);
export const bodyOf = (it: Item | null): Rec => {
  if (!it) return {};
  return { title: it.title, doc: unpackDoc(it.docJson), seoTitle: it.seoTitle ?? '', seoDescription: it.seoDescription ?? '', coverAssetId: typeof it.coverAssetId === 'string' ? it.coverAssetId : null, savedAt: it.savedAt };
};
export interface Stamp { org: string; p: string; actor: CmsCaller; now: number }
export interface Bundle { page: Rec | null; draft: Rec; published: Rec | null; delivery: Rec | null }
/** delivery item -> the page's `deliveryState` value */
export const deliveryOf = (it: Item | null): Rec | null => (it ? clean({ seq: it.seq, state: it.state, at: it.at, code: it.code }) : null);
export async function readBundle(t: DataPort, org: string, p: string, id: string): Promise<Bundle> {
  const [pg, dr, pb, dl] = await Promise.all([t.get('main', K.page(org, p, id)), t.get('main', K.draft(org, p, id)), t.get('main', K.published(org, p, id)), t.get('main', K.delivery(org, p, id))]);
  return { page: pageOf(pg), draft: bodyOf(dr), published: pb ? bodyOf(pb) : null, delivery: deliveryOf(dl) };
}

/** the public view of a page item (no keys; `history` only when asked) */
export function pageView(it: Item, withHistory: boolean, delivery?: Rec | null): Rec {
  const v = strip(it);
  if (!withHistory) delete v.history;
  if (delivery) v.deliveryState = delivery; else delete v.deliveryState;
  return { ...v, ver: it.ver, createdAt: it.createdAt, updatedAt: it.updatedAt };
}


const stamps = (s: Stamp, prev?: Item | null): Record<string, AttrValue> => ({ schema_version: SCHEMA_VERSION, createdAt: (prev?.createdAt as string | undefined) ?? iso(s.now), createdBy: (prev?.createdBy as string | undefined) ?? s.actor.uid, updatedAt: iso(s.now), updatedBy: s.actor.uid });
const bodyItem = (key: { PK: string; SK: string }, entity: string, b: Rec, s: Stamp): Item => ({ ...key, entity, title: b.title, docJson: packDoc(b.doc), seoTitle: b.seoTitle ?? '', seoDescription: b.seoDescription ?? '', ...(b.coverAssetId ? { coverAssetId: b.coverAssetId } : {}), savedAt: b.savedAt ?? iso(s.now), schema_version: SCHEMA_VERSION, updatedAt: iso(s.now), updatedBy: s.actor.uid } as Item);

export function jobItem(s: Stamp, job: Rec): Item {
  const active = job.state === 'queued' || job.state === 'running';
  const idx = active ? deriveIndexKeys('CMS_JOB', { orgId: s.org, projectId: s.p, at: isoOf(job.nextAttemptAt) || iso(s.now), id: job.id }, 'tenant') : {};
  return { ...clean(job), ...K.job(s.org, s.p, job.id), ...idx, rev: Number(job.rev ?? 0), entity: 'CMS_JOB', projectId: s.p, schema_version: SCHEMA_VERSION, createdAt: job.createdAt ?? iso(s.now), updatedAt: iso(s.now), updatedBy: s.actor.uid } as Item;
}

/** plan -> TxOps (Tx limit 100 is checked by runTx). `prev` = the page item as read (cond on its ver; absent => create). */
export function opsFromPlan(plan: Rec, prev: Item | null, s: Stamp): TxOp[] {
  const ops: TxOp[] = [];
  const pg = plan.page as Rec;
  const id = pg.pageId as string;
  const newVer = nextVer(prev);
  if (plan.deletePage) {
    ops.push({ op: 'Delete', table: 'main', key: K.page(s.org, s.p, id), cond: { kind: 'attrEquals', attr: 'ver', value: Number(prev?.ver) }, label: 'version:cms-page' });
    ops.push({ op: 'Delete', table: 'main', key: K.delivery(s.org, s.p, id), label: 'delivery-delete' }, { op: 'Delete', table: 'main', key: K.draft(s.org, s.p, id), label: 'draft-delete' }, { op: 'Delete', table: 'main', key: K.published(s.org, s.p, id), label: 'published-delete' });
    if (plan.deleteSlugKey) ops.push({ op: 'Delete', table: 'main', key: K.slug(s.org, s.p, plan.deleteSlugKey), label: 'slug-delete' });
  } else {
    const sched = pg.status === 'scheduled' && typeof pg.scheduledAt === 'string';
    const idx = sched ? deriveIndexKeys('CMS_SCHEDULED', { orgId: s.org, projectId: s.p, at: pg.scheduledAt, id }, 'tenant') : {};
    const { deliveryState, ...pgRest } = pg; // delivery state lives in its own item (CR-M2)
    const item: Item = { ...strip(pgRest), ...K.page(s.org, s.p, id), ...idx, entity: 'CMS_PAGE', projectId: s.p, ver: newVer, ...stamps(s, prev) } as Item;
    ops.push({ op: 'Put', table: 'main', item, ...(prev ? { cond: { kind: 'attrEquals' as const, attr: 'ver', value: Number(prev.ver) } } : { cond: { kind: 'notExists' as const } }), label: prev ? 'version:cms-page' : 'create:cms-page' });
    if (deliveryState && JSON.stringify(deliveryState) !== JSON.stringify(prev?.deliveryState)) ops.push({ op: 'Put', table: 'main', item: { ...K.delivery(s.org, s.p, id), entity: 'CMS_DELIVERY', ...(deliveryState as Rec), schema_version: SCHEMA_VERSION } as Item, label: 'delivery-state' });
    const body = plan.draftCopy ?? plan.draft;
    if (body) ops.push({ op: 'Put', table: 'main', item: bodyItem(K.draft(s.org, s.p, id), 'CMS_DRAFT', body, s), label: 'draft' });
    if (plan.publishedCopy) ops.push({ op: 'Put', table: 'main', item: bodyItem(K.published(s.org, s.p, id), 'CMS_PUBLISHED', plan.publishedCopy, s), label: 'published' });
    if (plan.deletePublished) ops.push({ op: 'Delete', table: 'main', key: K.published(s.org, s.p, id), label: 'published-delete' });
    const sk = plan.slugKeyChange as { from?: string; to: string } | undefined;
    if (sk && sk.from !== sk.to) {
      ops.push({ op: 'Put', table: 'main', item: { ...K.slug(s.org, s.p, sk.to), entity: 'CMS_SLUG', pageId: id, schema_version: SCHEMA_VERSION } as Item, cond: { kind: 'notExists' }, label: 'create:cms-slug' });
      if (sk.from) ops.push({ op: 'Delete', table: 'main', key: K.slug(s.org, s.p, sk.from), label: 'slug-delete' });
    }
  }
  const v = plan.version as Rec | undefined;
  if (v) {
    const { snap, ...head } = v;
    ops.push({ op: 'Put', table: 'main', item: { ...K.version(s.org, s.p, id, v.seq), entity: 'CMS_VERSION', ...head, ...(snap ? { snapTitle: snap.title, docJson: packDoc(snap.doc), seoTitle: snap.seoTitle ?? '', seoDescription: snap.seoDescription ?? '', ...(snap.coverAssetId ? { coverAssetId: snap.coverAssetId } : {}) } : {}), schema_version: SCHEMA_VERSION } as Item, cond: { kind: 'notExists' }, label: 'create:cms-version' });
  }
  for (const seq of (plan.deleteVersionSeqs ?? []) as number[]) ops.push({ op: 'Delete', table: 'main', key: K.version(s.org, s.p, id, seq), label: 'version-delete' });
  const events = [...(plan.event ? [plan.event] : []), ...((plan.extraEvents ?? []) as Rec[])] as Rec[];
  for (const e of events) {
    const { id: eid, note, proxy, ...payload } = e;
    ops.push(auditAppendOp({ kind: 'CMSEVT', orgId: s.org, projectId: s.p, skTail: `${iso(s.now)}#${eid}`, actorSub: s.actor.uid, side: s.actor.role === 'client' ? 'client' : 'afro', now: s.now, payload: clean({ eventId: eid, ...payload }) as Record<string, AttrValue>, ...(proxy ? { proxy: { note: String(note ?? '') } } : {}) }));
  }
  if (plan.job) ops.push({ op: 'Put', table: 'main', item: jobItem(s, plan.job), cond: { kind: 'notExists' }, label: 'create:cms-job' });
  if (plan.reviewCountDelta) ops.push({ op: 'Update', table: 'main', key: K.reviews(s.org, s.p), add: { count: plan.reviewCountDelta }, set: { entity: 'CMSREVIEWS', schema_version: SCHEMA_VERSION, updatedAt: iso(s.now) }, label: 'reviews' });
  return ops;
}
/** ONE version rule (CR-M3, same as project/docs.ts saveDocOp): a missing doc reads as ver 1; the first save (If-Match-Version 1, notExists) stores ver 2; later saves store ver+1. */
export const nextVer = (prev: Item | null): number => (prev ? Number(prev.ver) : 1) + 1;
