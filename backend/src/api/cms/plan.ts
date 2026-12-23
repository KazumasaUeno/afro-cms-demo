// U3c planners (pure): save, transition, scheduled arrival, retry delays. Ported from functions/src/cms/{save,transition,tick}.ts.
// Differences from Firebase (all [DECISION backend-engineer 2026-12-23]):
//  * the optimistic token is the page item's `ver` (If-Match-Version on PUT, body.ver on transition) instead of editSeq/baseEditSeq;
//  * requestId duplicate handling is replaced by the platform Idempotency-Key (ctx.idem); events/jobs keep deterministic ids;
//  * the 50-version history is a light list on the page meta (`history`), snapshots are separate items.
import { msToIso } from '../../platform/env.ts';
import { collectAssetIds } from './assets.ts';
import { appendVersion, clean, cpLen, draftHash, fail, hasControl, MAX_VERSIONS, stageOk } from './common.ts';
import type { CmsCaller, CmsProject, HistoryEntry, Rec } from './common.ts';
import { validateCmsDoc } from './shared/doc.ts';
import { validateCmsSlug } from './shared/slug.ts';

export { MAX_VERSIONS };
const DOC_MAX_BYTES = 200 * 1024;
const MAX_ASSETS = 50;
export const PUBLIC_ACTIONS = ['approvePublish', 'reject', 'publish', 'schedule', 'cancelSchedule', 'unpublish'];
export const ALL_ACTIONS = ['requestReview', 'withdrawReview', 'approvePublish', 'reject', 'publish', 'schedule', 'cancelSchedule', 'unpublish', 'restore', 'delete'];
const DEV_ACTIONS = ['requestReview', 'withdrawReview', 'restore', 'delete'];
const MIN_SCHEDULE_MS = 5 * 60_000;
const MAX_SCHEDULE_MS = 366 * 24 * 3600_000;

const str = (v: unknown, min: number, max: number, field: string): string => {
  if (typeof v !== 'string') return fail('invalid', field);
  const n = cpLen(v);
  if (n < min || n > max || hasControl(v)) fail('invalid', field);
  return v;
};

export interface SaveIn {
  caller: CmsCaller; project: CmsProject; page: Rec | null; existingSlugs: Set<string>; assets: Set<string>; input: Rec;
  /** If-Match-Version (the page's current ver for an update; 1 for a creation). */
  ifMatch: number; publishedAssetIds?: string[]; now: Date;
}

export function planSave(i: SaveIn): Rec {
  const { caller, project, page, input, now } = i;
  if (caller.role !== 'admin' && caller.role !== 'developer' && caller.role !== 'client') fail('denied');
  if (!stageOk(project)) fail('precondition', 'not-operation');
  const at = msToIso(now.getTime());
  if (page && page.ver !== i.ifMatch) fail('conflict');
  const title = str(input.title, 1, 120, 'title');
  const seoTitle = str(input.seoTitle ?? '', 0, 60, 'seoTitle');
  const seoDescription = str(input.seoDescription ?? '', 0, 160, 'seoDescription');
  const type = page ? page.type : input.type;
  if (type !== 'page' && type !== 'news') fail('invalid', 'type');
  const slug = input.slug;
  if (typeof slug !== 'string') fail('invalid', 'slug');
  const sv = validateCmsSlug(slug, { excluded: project.excludedPaths });
  if (!sv.ok) fail('invalid', `slug:${sv.reason}`);
  if ((!page || page.slug !== slug) && i.existingSlugs.has(slug)) fail('exists', 'slug');
  let newsCategory: string | undefined;
  if (type === 'news' && input.newsCategory !== undefined) newsCategory = str(input.newsCategory, 1, 20, 'newsCategory');
  const dv = validateCmsDoc(input.doc);
  if (!dv.ok) fail('invalid', `doc:${dv.path}:${dv.reason}`);
  if (Buffer.byteLength(JSON.stringify(input.doc), 'utf8') > DOC_MAX_BYTES) fail('invalid', 'doc-size');
  const cover = input.coverAssetId ?? null;
  if (cover !== null && typeof cover !== 'string') fail('invalid', 'coverAssetId');
  const used = [...collectAssetIds(input.doc), ...(cover ? [cover as string] : [])];
  const assetIds = new Set([...used, ...(i.publishedAssetIds ?? [])]);
  for (const a of used) if (!i.assets.has(a)) fail('invalid', 'asset');
  if (assetIds.size > MAX_ASSETS) fail('invalid', 'too-many-assets');

  const draft = { title, doc: input.doc, seoTitle, seoDescription, coverAssetId: cover as string | null, savedAt: at };
  const pageId = page ? (page.pageId as string) : (input.pageId as string);
  const prevStatus = page?.status as string | undefined;
  let reviewCountDelta = 0;
  let event: Rec | undefined;
  let eventSeq: number = page?.eventSeq ?? 0;
  const dh = draftHash(draft);
  const actor = { pageId, pageTitle: title, draftHash: dh, byName: caller.name, byEmail: caller.email, byRole: caller.role };
  if (prevStatus === 'review') {
    reviewCountDelta = -1;
    event = clean({ id: `${pageId}-v${page?.reviewSeq ?? 0}-withdraw`, action: 'withdraw', reviewSeq: page?.reviewSeq ?? 0, ...actor });
  } else if (prevStatus === 'scheduled') {
    // saving must not publish a body different from the one that was scheduled: it cancels the schedule (and leaves cancelSchedule in the audit)
    eventSeq += 1;
    event = clean({ id: `${pageId}-e${eventSeq}-cancelSchedule`, action: 'cancelSchedule', ...actor });
  }
  const v = appendVersion((page?.history ?? []) as HistoryEntry[], { kind: page ? 'save' : 'create', at, byUid: caller.uid, byName: caller.name });
  const next: Rec = {
    ...(page ?? { pageId, type, hasPublished: false, isTop: false, publishSeq: 0, reviewSeq: 0, createdAt: at, createdBy: caller.uid }),
    status: 'draft', title, slug, slugKey: `${type}:${slug}`, eventSeq, draftHash: dh, assetIds: [...assetIds], coverAssetId: cover,
    history: v.history, updatedByName: caller.name,
  };
  if (newsCategory !== undefined) next.newsCategory = newsCategory; else delete next.newsCategory;
  delete next.scheduledAt; delete next.scheduledByUid;
  return clean({
    page: next, draftCopy: draft, version: { seq: v.seq, kind: page ? 'save' : 'create', at, byUid: caller.uid, byName: caller.name, snap: draft }, deleteVersionSeqs: v.deleteSeq !== undefined ? [v.deleteSeq] : [],
    event, reviewCountDelta, slugKeyChange: page && page.slugKey !== next.slugKey ? { from: page.slugKey, to: next.slugKey } : (!page ? { from: undefined, to: next.slugKey } : undefined),
  });
}

export interface TransitionIn {
  caller: CmsCaller; project: CmsProject; page: Rec; draft: Rec; published?: Rec | null; snapOf?: (seq: number) => Rec | undefined;
  /** asset ids that exist (restore checks the snapshot's images) */
  assets?: Set<string>;
  action: string; args?: Rec; proxy?: boolean; now: Date;
}

const side = (c: CmsCaller) => (c.role === 'client' ? 'client' : c.role === 'admin' ? 'admin' : 'developer');
void side;

export function baseEvent(o: { caller: CmsCaller; page: Rec; draft: Rec; action: string; id: string; extra?: Rec }): Rec {
  const { caller, page, draft, action, id } = o;
  return clean({ id, pageId: page.pageId, pageTitle: draft.title ?? page.title, action, draftHash: draftHash(draft), byName: caller.name, byEmail: caller.email, byRole: caller.role, ...(o.extra ?? {}) });
}

/** Publish (publish / approvePublish / scheduled arrival): next meta, published copy and a delivery job (DryRun mode on stg; the delivery step decides the real mode). */
export function buildPublish(page: Rec, draft: Rec, now: Date): { page: Rec; publishedCopy: Rec; job: Rec; publishSeq: number } {
  const v = validateCmsDoc(draft.doc);
  if (!v.ok) fail('invalid', `doc:${v.path}:${v.reason}`);
  const publishSeq = (page.publishSeq ?? 0) + 1;
  const at = msToIso(now.getTime());
  // referenced images are recounted from the doc (the delete guard must not trust a stale page.assetIds)
  const cover = typeof draft.coverAssetId === 'string' ? draft.coverAssetId : null;
  const assetIds = [...new Set([...collectAssetIds(draft.doc), ...(cover ? [cover] : [])])];
  const next: Rec = { ...page, status: 'published', hasPublished: true, publishSeq, publishedAt: at, deliveryState: { seq: publishSeq, state: 'pending', at }, assetIds, coverAssetId: cover };
  delete next.scheduledAt; delete next.scheduledByUid;
  return {
    page: next, publishSeq,
    publishedCopy: clean({ title: draft.title, doc: draft.doc, seoTitle: draft.seoTitle ?? '', seoDescription: draft.seoDescription ?? '', coverAssetId: draft.coverAssetId ?? null, savedAt: at }),
    job: { id: `${page.pageId}-p${publishSeq}`, kind: 'publish', pageId: page.pageId, publishSeq, state: 'queued', attempts: 0, nextAttemptAt: at, mode: 'dryrun', keys: [], createdAt: at },
  };
}

const text = (v: unknown, max: number, field: string, required: boolean): string | undefined => {
  if (v === undefined || v === null || v === '') { if (required) fail('invalid', field); return undefined; }
  if (typeof v !== 'string') return fail('invalid', field);
  const s = v.trim();
  if ((required && !s) || cpLen(s) > max || hasControl(s)) fail('invalid', field);
  return s || undefined;
};

export function planTransition(i: TransitionIn): Rec {
  const { caller, project, page, draft, now } = i;
  const args = i.args ?? {};
  const action = i.action;
  if (!ALL_ACTIONS.includes(action)) fail('invalid', 'action');
  const isPublic = PUBLIC_ACTIONS.includes(action);
  // 1. authorization (role/side/actor from the client are never used; caller is server-resolved)
  if (i.proxy && caller.role !== 'admin') fail('denied');
  if (caller.role === 'developer') {
    if (!DEV_ACTIONS.includes(action)) fail('denied');
  } else if (caller.role === 'admin') {
    if (isPublic && !i.proxy) fail('denied');
  } else if (caller.role !== 'client') fail('denied');
  let note: string | undefined;
  if (i.proxy) note = text(args.note, 200, 'note', true);
  // 2. stage / archived (ST-06)
  if (!stageOk(project)) fail('precondition', 'not-operation');
  // 3. optimistic lock
  if (args.ver !== page.ver) fail('conflict');
  const status = page.status as string;
  const at = msToIso(now.getTime());
  const h = draftHash(draft);
  const proxyExtra: Rec = i.proxy ? { proxy: true, note } : {};
  const mk = (id: string, extra: Rec = {}) => {
    const { action: evAction, ...rest } = extra;
    return baseEvent({ caller, page, draft, action: String(evAction ?? action), id, extra: { ...proxyExtra, ...rest } });
  };
  const withMeta = (p: Rec): Rec => ({ ...p, updatedByName: caller.name });
  const ver = (kind: string, withSnap = false) => {
    const v = appendVersion((page.history ?? []) as HistoryEntry[], { kind, at, byUid: caller.uid, byName: caller.name });
    return { version: clean({ seq: v.seq, kind, at, byUid: caller.uid, byName: caller.name, snap: withSnap ? draft : undefined }), deleteVersionSeqs: v.deleteSeq !== undefined ? [v.deleteSeq] : [], history: v.history };
  };
  const seqOf = (k: 'reviewSeq' | 'eventSeq') => (page[k] ?? 0) as number;
  const leaveReview = status === 'review' ? -1 : 0;
  const out = (r: Rec): Rec => ({ job: null, reviewCountDelta: 0, ...r });
  const withHist = (p: Rec, v: { history: HistoryEntry[] }): Rec => ({ ...p, history: v.history });

  switch (action) {
    case 'requestReview': {
      if (status !== 'draft') fail('precondition', 'status');
      if (!validateCmsDoc(draft.doc).ok) fail('invalid', 'doc');
      const reviewSeq = seqOf('reviewSeq') + 1;
      const v = ver('review');
      return out({ page: withHist(withMeta({ ...page, status: 'review', reviewSeq }), v), event: mk(`${page.pageId}-v${reviewSeq}-submit`, { action: 'submit', reviewSeq }), reviewCountDelta: 1, version: v.version, deleteVersionSeqs: v.deleteVersionSeqs });
    }
    case 'withdrawReview': {
      if (status !== 'review') fail('precondition', 'status');
      const v = ver('review');
      return out({ page: withHist(withMeta({ ...page, status: 'draft' }), v), event: mk(`${page.pageId}-v${seqOf('reviewSeq')}-withdraw`, { action: 'withdraw', reviewSeq: seqOf('reviewSeq') }), reviewCountDelta: -1, version: v.version, deleteVersionSeqs: v.deleteVersionSeqs });
    }
    case 'reject': {
      if (status !== 'review') fail('precondition', 'status');
      const comment = text(args.comment, 200, 'comment', false);
      const v = ver('review');
      return out({ page: withHist(withMeta({ ...page, status: 'draft' }), v), event: mk(`${page.pageId}-v${seqOf('reviewSeq')}-reject`, { action: 'reject', reviewSeq: seqOf('reviewSeq'), comment }), reviewCountDelta: -1, version: v.version, deleteVersionSeqs: v.deleteVersionSeqs });
    }
    case 'approvePublish': {
      if (status !== 'review') fail('precondition', 'status');
      if (typeof args.draftHash !== 'string' || !/^[0-9A-Za-z]{64}$/.test(args.draftHash)) fail('invalid', 'draftHash');
      if (args.draftHash !== h) fail('conflict'); // approval is only for the draft that was seen
      const b = buildPublish(page, draft, now);
      const v = ver('publish');
      return out({ page: withHist(withMeta(b.page), v), publishedCopy: b.publishedCopy, job: b.job, event: mk(`${page.pageId}-v${seqOf('reviewSeq')}-approve`, { action: 'approve', reviewSeq: seqOf('reviewSeq'), publishSeq: b.publishSeq }), reviewCountDelta: -1, version: v.version, deleteVersionSeqs: v.deleteVersionSeqs });
    }
    case 'publish': {
      if (status !== 'draft' && status !== 'review') fail('precondition', 'status');
      const b = buildPublish(page, draft, now);
      const v = ver('publish');
      return out({ page: withHist(withMeta(b.page), v), publishedCopy: b.publishedCopy, job: b.job, event: mk(`${page.pageId}-p${b.publishSeq}-publish`, { action: 'publish', publishSeq: b.publishSeq }), reviewCountDelta: leaveReview, version: v.version, deleteVersionSeqs: v.deleteVersionSeqs });
    }
    case 'schedule': {
      if (status !== 'draft' && status !== 'review') fail('precondition', 'status');
      const t = typeof args.scheduledAt === 'string' ? Date.parse(args.scheduledAt) : NaN;
      if (!Number.isFinite(t) || t < now.getTime() + MIN_SCHEDULE_MS || t > now.getTime() + MAX_SCHEDULE_MS) fail('invalid', 'scheduledAt');
      if (!validateCmsDoc(draft.doc).ok) fail('invalid', 'doc');
      const scheduledAt = msToIso(t);
      const eventSeq = seqOf('eventSeq') + 1;
      const v = ver('schedule');
      return out({ page: withHist(withMeta({ ...page, status: 'scheduled', scheduledAt, scheduledByUid: caller.uid, eventSeq }), v), event: mk(`${page.pageId}-e${eventSeq}-schedule`, { action: 'schedule', scheduledAt }), reviewCountDelta: leaveReview, version: v.version, deleteVersionSeqs: v.deleteVersionSeqs });
    }
    case 'cancelSchedule': {
      if (status !== 'scheduled') fail('precondition', 'status');
      const eventSeq = seqOf('eventSeq') + 1;
      const next = withMeta({ ...page, status: 'draft', eventSeq }); delete next.scheduledAt; delete next.scheduledByUid;
      const v = ver('schedule');
      return out({ page: withHist(next, v), event: mk(`${page.pageId}-e${eventSeq}-cancelSchedule`, { action: 'cancelSchedule' }), version: v.version, deleteVersionSeqs: v.deleteVersionSeqs });
    }
    case 'unpublish': {
      if (page.hasPublished !== true) fail('precondition', 'no-published');
      const publishSeq = (page.publishSeq ?? 0) + 1;
      const wasScheduled = status === 'scheduled';
      const cancelSeq = seqOf('eventSeq') + 1;
      const next = withMeta({ ...page, status: 'draft', hasPublished: false, publishSeq, deliveryState: { seq: publishSeq, state: 'pending', at } });
      if (wasScheduled) next.eventSeq = cancelSeq;
      delete next.scheduledAt; delete next.scheduledByUid; delete next.publishedAt;
      const v = ver('unpublish');
      return out({
        ...(wasScheduled ? { extraEvents: [mk(`${page.pageId}-e${cancelSeq}-cancelSchedule`, { action: 'cancelSchedule' })] } : {}),
        page: withHist(next, v), deletePublished: true, reviewCountDelta: leaveReview, version: v.version, deleteVersionSeqs: v.deleteVersionSeqs,
        job: { id: `${page.pageId}-p${publishSeq}`, kind: 'unpublish', pageId: page.pageId, publishSeq, state: 'queued', attempts: 0, nextAttemptAt: at, mode: 'dryrun', keys: [], createdAt: at },
        event: mk(`${page.pageId}-p${publishSeq}-unpublish`, { action: 'unpublish', publishSeq }),
      });
    }
    case 'restore': {
      const vs = Number(args.versionSeq);
      const snap = Number.isInteger(vs) ? i.snapOf?.(vs) : undefined;
      if (!snap) fail('notfound', 'version');
      const sn = snap as Rec;
      if (!validateCmsDoc(sn.doc).ok) fail('invalid', 'snap');
      const cover = typeof sn.coverAssetId === 'string' ? sn.coverAssetId : null;
      const restoredAssets = [...new Set([...collectAssetIds(sn.doc), ...(cover ? [cover] : [])])];
      for (const a of restoredAssets) if (!i.assets || !i.assets.has(a)) fail('precondition', 'asset-missing'); // never restore a draft pointing at a deleted image
      const wasScheduled = status === 'scheduled';
      const cancelSeq = seqOf('eventSeq') + 1;
      const eventSeq = wasScheduled ? cancelSeq : seqOf('eventSeq');
      const eventSeqNext = wasScheduled ? cancelSeq + 1 : cancelSeq;
      const restored = clean({ ...draft, title: sn.title, doc: sn.doc, seoTitle: sn.seoTitle ?? '', seoDescription: sn.seoDescription ?? '', coverAssetId: cover, savedAt: at });
      // assetIds = restored body + published body (the in-use guard of the published images stays)
      const assetIds = [...new Set([...restoredAssets, ...collectAssetIds(i.published?.doc ?? null)])];
      const v = ver('restore', true);
      const next = withHist(withMeta({ ...page, status: 'draft', eventSeq: eventSeqNext, title: restored.title, draftHash: draftHash(restored), assetIds, coverAssetId: cover }), v); delete next.scheduledAt; delete next.scheduledByUid;
      void eventSeq;
      return out({ page: next, draftCopy: restored, reviewCountDelta: leaveReview, version: v.version, deleteVersionSeqs: v.deleteVersionSeqs,
        ...(wasScheduled ? { extraEvents: [mk(`${page.pageId}-e${cancelSeq}-cancelSchedule`, { action: 'cancelSchedule' })] } : {}),
        event: baseEvent({ caller, page, draft: restored, action: 'restore', id: `${page.pageId}-e${eventSeqNext}-restore`, extra: { ...proxyExtra, versionSeq: vs } }) });
    }
    default: { // delete
      if (page.hasPublished === true || page.isTop === true) fail('precondition', 'published-or-top');
      const eventSeq = seqOf('eventSeq') + 1;
      return out({ page, deletePage: true, deleteVersionSeqs: ((page.history ?? []) as HistoryEntry[]).map((x) => x.seq), reviewCountDelta: leaveReview, deleteSlugKey: page.slugKey, event: mk(`${page.pageId}-e${eventSeq}-delete`, { action: 'delete' }) });
    }
  }
}

// ---- scheduled arrival (called by the 15-minute sweep) ----
const SYSTEM: CmsCaller = { uid: 'system', role: 'admin', name: 'system', email: 'system' };
export const isSystem = (c: CmsCaller): boolean => c === SYSTEM;
export { SYSTEM as SYSTEM_CALLER };

/** archived / stage / publish-mode problems at arrival time => do NOT publish: back to draft + scheduledCancelled (ST-06). */
export function planScheduledArrival(i: { project: CmsProject; page: Rec; draft: Rec; now: Date }): Rec {
  const { project, page, draft, now } = i;
  const eventSeq = (page.eventSeq ?? 0) + 1;
  const reason = project.archived ? 'archived' : !stageOk(project) ? 'stage' : project.publishMode === 'none' ? 'mode' : null;
  const sys = (e: Rec): Rec => clean({ ...e, byRole: 'system', byEmail: undefined, scheduledByUid: page.scheduledByUid });
  if (reason) {
    const next: Rec = { ...page, status: 'draft', eventSeq }; delete next.scheduledAt; delete next.scheduledByUid;
    return { page: next, job: null, reviewCountDelta: 0, event: sys({ ...baseEvent({ caller: SYSTEM, page, draft, action: 'scheduledCancelled', id: `${page.pageId}-e${eventSeq}-scheduledCancelled` }), reason }) };
  }
  const b = buildPublish(page, draft, now);
  return {
    page: b.page, publishedCopy: b.publishedCopy, job: b.job, reviewCountDelta: 0,
    event: sys({ ...baseEvent({ caller: SYSTEM, page, draft, action: 'scheduledPublish', id: `${page.pageId}-p${b.publishSeq}-scheduledPublish`, extra: { publishSeq: b.publishSeq } }) }),
  };
}

// ---- delivery job retry policy ----
export const MAX_ATTEMPTS = 8;
export const ARRIVAL_LIMIT = 100;
export const DELIVERY_LIMIT = 50;
const DELAYS = [1, 2, 4, 8, 15, 15, 15, 15];
export const retryDelayMin = (attempts: number): number => DELAYS[Math.min(Math.max(attempts, 1), DELAYS.length) - 1] as number;
export function nextAfterFailure(job: Rec, now: Date, err: { code: string }): Rec {
  const attempts = (job.attempts ?? 0) + 1;
  if (attempts >= MAX_ATTEMPTS) return { ...job, state: 'failed', attempts, lastError: { code: err.code }, doneAt: msToIso(now.getTime()) };
  return { ...job, state: 'queued', attempts, nextAttemptAt: msToIso(now.getTime() + retryDelayMin(attempts) * 60_000), lastError: { code: err.code } };
}
