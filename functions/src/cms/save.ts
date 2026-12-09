/** saveCmsPage の計画（純粋。DATA §3.1・§2.6）。TX は callables.ts（runSave・applyPlan） */
import { validateCmsDoc } from '../shared/cms/doc';
import { validateCmsSlug } from '../shared/cms/slug';
import { appendVersion, clean, cpLen, fail, hasControl, MAX_VERSIONS, stageOk, type CmsCaller, type CmsProject, type Rec } from './common';
import { draftHash } from './hash';

export { MAX_VERSIONS };
const DOC_MAX_BYTES = 200 * 1024;
const MAX_ASSETS = 50;

export interface SaveIn {
  caller: CmsCaller; project: CmsProject; page: Rec | null; existingSlugs: Set<string>; assets: Set<string>;
  input: Rec; lastRequestId?: string | null; versions: { seq: number }[]; publishedAssetIds?: string[]; now: Date;
}

/** doc が参照する assetId（image ノード）を集める */
export function collectAssetIds(doc: unknown): string[] {
  const ids = new Set<string>();
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return;
    const o = n as Rec;
    if (o.type === 'image' && typeof o.attrs?.assetId === 'string') ids.add(o.attrs.assetId);
    if (Array.isArray(o.content)) o.content.forEach(walk);
  };
  walk(doc);
  return [...ids];
}

const str = (v: unknown, min: number, max: number, field: string): string => {
  if (typeof v !== 'string') return fail('invalid-argument', field);
  const n = cpLen(v);
  if (n < min || n > max || hasControl(v)) fail('invalid-argument', field);
  return v;
};

export function planSave(i: SaveIn): Rec {
  const { caller, project, page, input, now } = i;
  if (caller.role === 'developer' && !caller.assigned) fail('permission-denied');
  if (caller.role !== 'admin' && caller.role !== 'developer' && caller.role !== 'client') fail('permission-denied');
  if (!stageOk(project)) fail('failed-precondition', 'not-operation');
  const at = now.toISOString();
  // 同じ requestId の再送: 成功＋WARN（無音にしない）。二重に editSeq を進めない
  if (page && typeof input.requestId === 'string' && i.lastRequestId === input.requestId) {
    return { ok: true, duplicate: true, warn: 'cms.save.duplicate', page, reviewCountDelta: 0 };
  }
  if (typeof input.requestId !== 'string' || input.requestId.length < 1 || input.requestId.length > 64) fail('invalid-argument', 'requestId');
  const base = page ? page.editSeq : 0;
  if (input.baseEditSeq !== base) fail('aborted', 'conflict');
  const title = str(input.title, 1, 120, 'title');
  const seoTitle = str(input.seoTitle ?? '', 0, 60, 'seoTitle');
  const seoDescription = str(input.seoDescription ?? '', 0, 160, 'seoDescription');
  const type = page ? page.type : input.type;
  if (type !== 'page' && type !== 'news') fail('invalid-argument', 'type');
  const slug = input.slug;
  const sv = validateCmsSlug(String(slug), { excluded: project.excludedPaths ?? [] });
  if (!sv.ok) fail('invalid-argument', `slug:${sv.reason}`);
  if ((!page || page.slug !== slug) && i.existingSlugs.has(slug)) fail('already-exists', 'slug');
  let newsCategory: string | undefined;
  if (type === 'news' && input.newsCategory !== undefined) newsCategory = str(input.newsCategory, 1, 20, 'newsCategory');
  const dv = validateCmsDoc(input.doc);
  if (!dv.ok) fail('invalid-argument', `doc:${dv.path}:${dv.reason}`);
  if (Buffer.byteLength(JSON.stringify(input.doc), 'utf8') > DOC_MAX_BYTES) fail('invalid-argument', 'doc-size');
  const cover = input.coverAssetId ?? null;
  const assetIds = new Set([...collectAssetIds(input.doc), ...(i.publishedAssetIds ?? [])]);
  if (cover !== null) { if (typeof cover !== 'string') fail('invalid-argument', 'coverAssetId'); assetIds.add(cover); }
  for (const a of collectAssetIds(input.doc).concat(cover ? [cover] : [])) if (!i.assets.has(a)) fail('invalid-argument', 'asset');
  if (assetIds.size > MAX_ASSETS) fail('invalid-argument', 'too-many-assets');

  const draft = { schemaVersion: 1, docSchema: 1, title, doc: input.doc, seoTitle, seoDescription, coverAssetId: cover, savedAt: at };
  const pageId = page ? page.pageId : input.pageId;
  const prevStatus = page?.status as string | undefined;
  let reviewCountDelta = 0;
  let event: Rec | undefined;
  let eventSeq = page?.eventSeq ?? 0;
  const actor = { schemaVersion: 1, pageId, pageTitle: title, draftHash: draftHash(draft), side: caller.role === 'client' ? 'client' : caller.role, actorUid: caller.uid, actorName: caller.name, actorEmail: caller.email, actorRole: caller.role, at };
  if (prevStatus === 'review') {
    reviewCountDelta = -1;
    event = clean({ id: `${pageId}-v${page!.reviewSeq ?? 0}-withdraw`, action: 'withdraw', reviewSeq: page!.reviewSeq ?? 0, ...actor });
  } else if (prevStatus === 'scheduled') {
    // 予約した本文と違う内容を勝手に公開しない: 保存で予約を取り消す（cancelSchedule を残す）
    eventSeq += 1;
    event = clean({ id: `${pageId}-e${eventSeq}-cancelSchedule`, action: 'cancelSchedule', ...actor });
  }
  const next: Rec = {
    ...(page ?? { pageId, type, status: 'draft', hasPublished: false, isTop: false, publishSeq: 0, reviewSeq: 0, schemaVersion: 1, createdAt: at, createdBy: caller.uid }),
    title, slug, slugKey: `${type}:${slug}`, status: 'draft', editSeq: base + 1, eventSeq, draftHash: draftHash(draft), assetIds: [...assetIds], coverAssetId: cover,
    lastRequestId: input.requestId, updatedAt: at, updatedBy: caller.uid, updatedByName: caller.name,
  };
  if (newsCategory !== undefined) next.newsCategory = newsCategory; else delete next.newsCategory;
  delete next.scheduledAt; delete next.scheduledByUid;
  const v = appendVersion(i.versions, clean({ kind: page ? 'save' : 'create', at, byUid: caller.uid, byName: caller.name, snap: draft }));
  return clean({
    ok: true, page: next, draft, version: v.version, deleteVersionSeqs: v.deleteVersionSeqs, event, reviewCountDelta,
    slugKeyChange: page && page.slugKey !== next.slugKey ? { from: page.slugKey, to: next.slugKey } : (!page ? { from: undefined, to: next.slugKey } : undefined),
  });
}
