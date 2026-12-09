/**
 * transitionCmsPage の計画（純粋。DATA §3.1・§5.3・REQ §4.2）。TX は callables.ts（runTransition・applyPlan）。AWS・Firestore を import しない（ST-05）。
 * 全 action が主の cmsEvents を 1 件返す（ST-01）。予約中の page を unpublish / restore するときは、予約が消えた事実を残すため
 * cancelSchedule を extraEvents に 1 件足す（無言で予約を消さない）。event.id は決定的（世代つき。§2.10）
 */
import { validateCmsDoc } from '../shared/cms/doc';
import { collectAssetIds } from './save';
import { appendVersion, clean, cpLen, fail, hasControl, stageOk, type CmsCaller, type CmsProject, type Rec } from './common';
import { draftHash } from './hash';

// 予約の到来の計画は tick.ts（transition の一部として再公開する）
export { planScheduledArrival } from './tick';

export const PUBLIC_ACTIONS = ['approvePublish', 'reject', 'publish', 'schedule', 'cancelSchedule', 'unpublish'];
export const ALL_ACTIONS = ['requestReview', 'withdrawReview', 'approvePublish', 'reject', 'publish', 'schedule', 'cancelSchedule', 'unpublish', 'restore', 'delete'];
const DEV_ACTIONS = ['requestReview', 'withdrawReview', 'restore', 'delete'];
const MIN_SCHEDULE_MS = 5 * 60_000;
const MAX_SCHEDULE_MS = 366 * 24 * 3600_000;

export interface TransitionIn {
  caller: CmsCaller; project: CmsProject; page: Rec; draft: Rec; published?: Rec | null; versions?: { seq: number; snap?: Rec }[];
  /** 存在が確認できた画像 ID（restore が参照する画像の検査に使う。未指定は「1 件も無い」扱い） */
  assets?: Set<string>;
  action: string; args?: Rec; proxy?: boolean; now: Date;
}

const side = (c: CmsCaller) => (c.role === 'client' ? 'client' : c.role === 'admin' ? 'admin' : 'developer');

export function baseEvent(o: { caller: CmsCaller; page: Rec; draft: Rec; action: string; id: string; now: Date; extra?: Rec }): Rec {
  const { caller, page, draft, action, id, now } = o;
  return clean({
    id, schemaVersion: 1, pageId: page.pageId, pageTitle: draft.title ?? page.title, action, draftHash: draftHash(draft as Parameters<typeof draftHash>[0]),
    side: side(caller), actorUid: caller.uid, actorName: caller.name, actorEmail: caller.email, actorRole: caller.role, at: now.toISOString(), ...(o.extra ?? {}),
  });
}

/** 公開（publish / approvePublish / 予約の到来）が作る次のメタ・公開版・job。呼び出し元: planTransition・tick.planScheduledArrival */
export function buildPublish(page: Rec, draft: Rec, now: Date): { page: Rec; publishedCopy: Rec; job: Rec; publishSeq: number } {
  const v = validateCmsDoc(draft.doc);
  if (!v.ok) fail('invalid-argument', `doc:${v.path}:${v.reason}`);
  const publishSeq = (page.publishSeq ?? 0) + 1;
  const at = now.toISOString();
  // 公開した本文が参照する画像は doc から数え直す（page に残った古い assetIds を信じない。削除ガードの根拠になる）
  const cover = typeof draft.coverAssetId === 'string' ? draft.coverAssetId : null;
  const assetIds = [...new Set([...collectAssetIds(draft.doc), ...(cover ? [cover] : [])])];
  const next: Rec = { ...page, status: 'published', hasPublished: true, publishSeq, publishedAt: at, deliveryState: { seq: publishSeq, state: 'pending', at }, updatedAt: at, assetIds, coverAssetId: cover };
  delete next.scheduledAt; delete next.scheduledByUid;
  return {
    page: next, publishSeq,
    publishedCopy: clean({ schemaVersion: 1, docSchema: 1, title: draft.title, doc: draft.doc, seoTitle: draft.seoTitle ?? '', seoDescription: draft.seoDescription ?? '', coverAssetId: draft.coverAssetId ?? null, savedAt: at }),
    job: { id: `${page.pageId}-p${publishSeq}`, kind: 'publish', pageId: page.pageId, publishSeq, state: 'queued', attempts: 0, nextAttemptAt: at, mode: 'dryrun', keys: [], createdAt: at },
  };
}

const text = (v: unknown, max: number, field: string, required: boolean): string | undefined => {
  if (v === undefined || v === null || v === '') { if (required) fail('invalid-argument', field); return undefined; }
  if (typeof v !== 'string') return fail('invalid-argument', field);
  const s = v.trim();
  if ((required && !s) || cpLen(s) > max || hasControl(s)) fail('invalid-argument', field);
  return s || undefined;
};

export function planTransition(i: TransitionIn): Rec {
  const { caller, project, page, draft, now } = i;
  const args = i.args ?? {};
  const action = i.action;
  if (!ALL_ACTIONS.includes(action)) fail('invalid-argument', 'action');
  const isPublic = PUBLIC_ACTIONS.includes(action);
  // 1. 権限（クライアント申告の role/side/actor は使わない。caller はサーバーが解決した値）
  if (i.proxy && caller.role !== 'admin') fail('permission-denied');
  if (caller.role === 'developer') {
    if (!caller.assigned || !DEV_ACTIONS.includes(action)) fail('permission-denied');
  } else if (caller.role === 'admin') {
    if (isPublic && !i.proxy) fail('permission-denied');
  } else if (caller.role !== 'client') fail('permission-denied');
  let note: string | undefined;
  if (i.proxy) note = text(args.note, 200, 'note', true);
  // 2. 段階・archived（ST-06）
  if (!stageOk(project)) fail('failed-precondition', 'not-operation');
  // 3. 楽観的排他
  if (args.editSeq !== page.editSeq) fail('aborted', 'conflict');
  const status = page.status as string;
  const at = now.toISOString();
  const h = draftHash(draft);
  const proxyExtra: Rec = i.proxy ? { proxy: true, note } : {};
  const mk = (id: string, extra: Rec = {}) => {
    const { action: evAction, ...rest } = extra;
    return baseEvent({ caller, page, draft, action: String(evAction ?? action), id, now, extra: { ...proxyExtra, ...rest } });
  };
  const withMeta = (p: Rec): Rec => ({ ...p, updatedAt: at, updatedBy: caller.uid, updatedByName: caller.name });
  const ver = (kind: string, withSnap = false) => appendVersion(i.versions ?? [], clean({ kind, at, byUid: caller.uid, byName: caller.name, snap: withSnap ? draft : undefined }));
  const seqOf = (k: 'reviewSeq' | 'eventSeq') => (page[k] ?? 0) as number;
  const leaveReview = status === 'review' ? -1 : 0;
  const out = (r: Rec): Rec => ({ ok: true, job: null, reviewCountDelta: 0, ...r });

  switch (action) {
    case 'requestReview': {
      if (status !== 'draft') fail('failed-precondition', 'status');
      if (!validateCmsDoc(draft.doc).ok) fail('invalid-argument', 'doc');
      const reviewSeq = seqOf('reviewSeq') + 1;
      const v = ver('review');
      return out({ page: withMeta({ ...page, status: 'review', reviewSeq }), event: mk(`${page.pageId}-v${reviewSeq}-submit`, { action: 'submit', reviewSeq }), reviewCountDelta: 1, version: v.version, deleteVersionSeqs: v.deleteVersionSeqs });
    }
    case 'withdrawReview': {
      if (status !== 'review') fail('failed-precondition', 'status');
      const v = ver('review');
      return out({ page: withMeta({ ...page, status: 'draft' }), event: mk(`${page.pageId}-v${seqOf('reviewSeq')}-withdraw`, { action: 'withdraw', reviewSeq: seqOf('reviewSeq') }), reviewCountDelta: -1, version: v.version, deleteVersionSeqs: v.deleteVersionSeqs });
    }
    case 'reject': {
      if (status !== 'review') fail('failed-precondition', 'status');
      const comment = text(args.comment, 200, 'comment', false);
      const v = ver('review');
      return out({ page: withMeta({ ...page, status: 'draft' }), event: mk(`${page.pageId}-v${seqOf('reviewSeq')}-reject`, { action: 'reject', reviewSeq: seqOf('reviewSeq'), comment }), reviewCountDelta: -1, version: v.version, deleteVersionSeqs: v.deleteVersionSeqs });
    }
    case 'approvePublish': {
      if (status !== 'review') fail('failed-precondition', 'status');
      if (typeof args.draftHash !== 'string' || !/^[0-9A-Za-z]{64}$/.test(args.draftHash)) fail('invalid-argument', 'draftHash');
      if (args.draftHash !== h) fail('aborted', 'conflict');
      const b = buildPublish(page, draft, now);
      const v = ver('publish');
      return out({ page: withMeta(b.page), publishedCopy: b.publishedCopy, job: b.job, event: mk(`${page.pageId}-v${seqOf('reviewSeq')}-approve`, { action: 'approve', reviewSeq: seqOf('reviewSeq'), publishSeq: b.publishSeq }), reviewCountDelta: -1, version: v.version, deleteVersionSeqs: v.deleteVersionSeqs });
    }
    case 'publish': {
      if (status !== 'draft' && status !== 'review') fail('failed-precondition', 'status');
      const b = buildPublish(page, draft, now);
      const v = ver('publish');
      return out({ page: withMeta(b.page), publishedCopy: b.publishedCopy, job: b.job, event: mk(`${page.pageId}-p${b.publishSeq}-publish`, { action: 'publish', publishSeq: b.publishSeq }), reviewCountDelta: leaveReview, version: v.version, deleteVersionSeqs: v.deleteVersionSeqs });
    }
    case 'schedule': {
      if (status !== 'draft' && status !== 'review') fail('failed-precondition', 'status');
      const t = typeof args.scheduledAt === 'string' ? Date.parse(args.scheduledAt) : NaN;
      if (!Number.isFinite(t) || t < now.getTime() + MIN_SCHEDULE_MS || t > now.getTime() + MAX_SCHEDULE_MS) fail('invalid-argument', 'scheduledAt');
      if (!validateCmsDoc(draft.doc).ok) fail('invalid-argument', 'doc');
      const scheduledAt = new Date(t).toISOString();
      const eventSeq = seqOf('eventSeq') + 1;
      const v = ver('schedule');
      return out({ page: withMeta({ ...page, status: 'scheduled', scheduledAt, scheduledByUid: caller.uid, eventSeq }), event: mk(`${page.pageId}-e${eventSeq}-schedule`, { action: 'schedule', scheduledAt }), reviewCountDelta: leaveReview, version: v.version, deleteVersionSeqs: v.deleteVersionSeqs });
    }
    case 'cancelSchedule': {
      if (status !== 'scheduled') fail('failed-precondition', 'status');
      const eventSeq = seqOf('eventSeq') + 1;
      const next = withMeta({ ...page, status: 'draft', eventSeq }); delete next.scheduledAt; delete next.scheduledByUid;
      const v = ver('schedule');
      return out({ page: next, event: mk(`${page.pageId}-e${eventSeq}-cancelSchedule`, { action: 'cancelSchedule' }), version: v.version, deleteVersionSeqs: v.deleteVersionSeqs });
    }
    case 'unpublish': {
      if (page.hasPublished !== true) fail('failed-precondition', 'no-published');
      const publishSeq = (page.publishSeq ?? 0) + 1;
      const wasScheduled = status === 'scheduled';
      const cancelSeq = seqOf('eventSeq') + 1;
      const next = withMeta({ ...page, status: 'draft', hasPublished: false, publishSeq, deliveryState: { seq: publishSeq, state: 'pending', at } });
      if (wasScheduled) next.eventSeq = cancelSeq;
      delete next.scheduledAt; delete next.scheduledByUid; delete next.publishedAt;
      const v = ver('unpublish');
      return out({
        ...(wasScheduled ? { extraEvents: [mk(`${page.pageId}-e${cancelSeq}-cancelSchedule`, { action: 'cancelSchedule' })] } : {}),
        page: next, deletePublished: true, reviewCountDelta: leaveReview, version: v.version, deleteVersionSeqs: v.deleteVersionSeqs,
        job: { id: `${page.pageId}-p${publishSeq}`, kind: 'unpublish', pageId: page.pageId, publishSeq, state: 'queued', attempts: 0, nextAttemptAt: at, mode: 'dryrun', keys: [], createdAt: at },
        event: mk(`${page.pageId}-p${publishSeq}-unpublish`, { action: 'unpublish', publishSeq }),
      });
    }
    case 'restore': {
      const vs = Number(args.versionSeq);
      const found = (i.versions ?? []).find((x) => x.seq === vs);
      if (!found) fail('not-found', 'version');
      const snap = found!.snap;
      if (!snap || !validateCmsDoc(snap.doc).ok) fail('invalid-argument', 'snap');
      // 版が参照する画像が今も在ること（消えた画像を指す下書きを作らない）
      const cover = typeof snap!.coverAssetId === 'string' ? snap!.coverAssetId : null;
      const restoredAssets = [...new Set([...collectAssetIds(snap!.doc), ...(cover ? [cover] : [])])];
      for (const a of restoredAssets) if (!i.assets || !i.assets.has(a)) fail('failed-precondition', 'asset-missing');
      const wasScheduled = status === 'scheduled';
      const cancelSeq = seqOf('eventSeq') + 1;
      const eventSeq = wasScheduled ? cancelSeq + 1 : cancelSeq;
      const restored = clean({ ...draft, title: snap!.title, doc: snap!.doc, seoTitle: snap!.seoTitle ?? '', seoDescription: snap!.seoDescription ?? '', coverAssetId: cover, savedAt: at });
      // assetIds は復元した本文＋公開中の本文の和（公開中の画像の削除ガードを外さない）
      const assetIds = [...new Set([...restoredAssets, ...collectAssetIds(i.published?.doc ?? null)])];
      const next = withMeta({ ...page, status: 'draft', eventSeq, editSeq: page.editSeq + 1, title: restored.title, draftHash: draftHash(restored), assetIds, coverAssetId: cover }); delete next.scheduledAt; delete next.scheduledByUid;
      const v = ver('restore', true);
      return out({ page: next, draftCopy: restored, reviewCountDelta: leaveReview, version: v.version, deleteVersionSeqs: v.deleteVersionSeqs,
        ...(wasScheduled ? { extraEvents: [mk(`${page.pageId}-e${cancelSeq}-cancelSchedule`, { action: 'cancelSchedule' })] } : {}),
        event: baseEvent({ caller, page, draft: restored, action: 'restore', id: `${page.pageId}-e${eventSeq}-restore`, now, extra: { ...proxyExtra, versionSeq: vs } }) });
    }
    default: { // delete
      if (page.hasPublished === true || page.isTop === true) fail('failed-precondition', 'published-or-top');
      const eventSeq = seqOf('eventSeq') + 1;
      return out({ page: page, deletePage: true, reviewCountDelta: leaveReview, deleteSlugKey: page.slugKey, event: mk(`${page.pageId}-e${eventSeq}-delete`, { action: 'delete' }) });
    }
  }
}
