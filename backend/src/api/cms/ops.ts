// U3c route handlers, part 2: publish target / jobs / dry-run, tick.run, uploads + assets. Org = ctx.orgId only (C1) except the two admin (global) routes.
// Parity: functions/src/cms/callables.ts (setPublishTarget, retryPublish, finalizeCmsAsset, deleteCmsAsset, runCmsTickNow). NO real publishing anywhere (Q-AWS-022).
import { createHash, randomBytes } from 'node:crypto';
import { SCHEMA_VERSION } from '../../../contracts/index.ts';
import { ApiError } from '../../platform/errors.ts';
import { pickAllowed, tenantPk } from '../../platform/keys.ts';
import { page, parsePageParams } from '../../platform/pagination.ts';
import type { Item, TxOp } from '../../platform/ports.ts';
import { runTx } from '../../platform/tx.ts';
import type { Ctx, Handler } from '../common/pipeline.ts';
import { bad, fromIdem, ok } from '../identity/util.ts';
import { clean, hasControl, ID_RE, isoOf, K, stageOk } from './common.ts';
import type { CmsCaller, Rec } from './common.ts';
import { JOB_ID_RE, jobRec } from './delivery.ts';
import { OBJ } from './objects.ts';
import { ImageRejected } from './services.ts';
import type { ObjectStore } from './services.ts';
import { checkLayout, LAYOUT_MAX } from './shared/layout.ts';
import { assertPrefix } from './shared/pkeys.ts';
import { jobItem, readProject } from './store.ts';
import { orgOfProject } from './tick.ts';
import { isoOf as iso } from '../../platform/env.ts';

const featureOff = (): ApiError => new ApiError('UNAVAILABLE', { reason: 'FEATURE_OFF' });
const callerOf = (ctx: Ctx): CmsCaller => ({ uid: ctx.actor.sub, role: ctx.actor.role, name: ctx.actor.name ?? '', email: ctx.actor.email });
const need = (ctx: Ctx): { org: string; p: string } => {
  if (!ctx.project || !ctx.orgId || ctx.project.orgId !== ctx.orgId) throw new ApiError('NOT_FOUND');
  return { org: ctx.orgId, p: ctx.project.id };
};
const storeOf = (ctx: Ctx, org: string): ObjectStore | undefined => ctx.deps.services.cms?.objects?.(org);
const idParam = (ctx: Ctx, re: RegExp = ID_RE): string => { const id = ctx.params.id; if (!id || !re.test(id)) throw bad('id'); return id; };
const stampNew = (ctx: Ctx): Record<string, never> => ({ schema_version: SCHEMA_VERSION, createdAt: iso(ctx.now), createdBy: ctx.actor.sub, updatedAt: iso(ctx.now), updatedBy: ctx.actor.sub } as never);

/** After the Tx. A queue failure is a WARN only: the 15-minute tick picks the queued job up. */
async function enqueueJob(ctx: Ctx, org: string, p: string, jobId: string): Promise<void> {
  const q = ctx.deps.services.cms?.queue;
  if (!q) { ctx.log.warn('cms.enqueue.skipped', { orgId: org, projectId: p, why: 'no-queue' }); return; }
  try { await q.send({ v: 1, requestId: ctx.requestId, orgId: org, actor: { sub: ctx.actor.sub, role: ctx.actor.role }, kind: 'cms.publishDelivery', payload: { projectId: p, jobId } }); } catch { ctx.log.warn('cms.enqueue.failed', { orgId: org, projectId: p }); }
}

// ---- publish target ----------------------------------------------------------------------------------------------------------

const tgView = (it: Item | null): Rec => {
  if (!it) return { configured: false, mode: 'dryrun', excludedPaths: [] };
  const layout = typeof it.layoutHash === 'string' ? { hash: it.layoutHash, updatedAt: it.layoutUpdatedAt } : undefined;
  return clean({ configured: true, mode: it.mode, aws: it.aws, baseUrl: it.baseUrl, excludedPaths: it.excludedPaths ?? [], layout, lastError: it.lastError, updatedAt: it.updatedAt, updatedBy: it.updatedBy, ver: it.ver });
};
const targetGet: Handler = async (ctx) => {
  const { org, p } = need(ctx);
  const it = await ctx.ports.tenant(org).get('main', K.target(org, p));
  return ok(tgView(it), it ? Number(it.ver) : undefined);
};

const TARGET_FIELDS = ['mode', 'baseUrl', 'aws', 'excludedPaths', 'layoutHtml'] as const;
const AWS_KEYS = ['region', 'bucket', 'prefix', 'distributionId', 'roleArn'];
function validateAws(a: unknown): Rec {
  if (!a || typeof a !== 'object' || Array.isArray(a)) throw bad('aws');
  const o = a as Rec;
  for (const k of Object.keys(o)) if (!AWS_KEYS.includes(k)) throw bad('aws'); // `audience` (and anything else) is never stored (ST-02)
  const s = (k: string): string => { if (typeof o[k] !== 'string' || !o[k]) throw bad('aws'); return o[k] as string; };
  try { assertPrefix(s('prefix')); } catch { throw bad('aws'); }
  if (!/^arn:aws:iam::\d{12}:role\/[\w+=,.@/-]{1,128}$/.test(s('roleArn')) || !/^[a-z]{2}(-[a-z]+)+-\d$/.test(s('region')) || !/^[A-Z0-9]{10,20}$/.test(s('distributionId'))) throw bad('aws');
  const bucket = s('bucket');
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || bucket.includes('..')) throw bad('aws');
  return { region: s('region'), bucket, prefix: s('prefix'), distributionId: s('distributionId'), roleArn: s('roleArn') };
}

const targetPut: Handler = async (ctx) => {
  const { org, p } = need(ctx);
  if ('audience' in ctx.body || (ctx.body.aws && typeof ctx.body.aws === 'object' && 'audience' in (ctx.body.aws as object))) throw bad('audience');
  const b = pickAllowed(ctx.body, TARGET_FIELDS) as Rec;
  if (b.mode !== 'dryrun' && b.mode !== 'aws') throw bad('mode');
  if (typeof b.baseUrl !== 'string' || !/^https:\/\/[^\s/]+(\/\S*)?$/.test(b.baseUrl) || b.baseUrl.length > 300) throw bad('baseUrl');
  const aws = b.mode === 'aws' ? validateAws(b.aws) : undefined;
  const excluded = b.excludedPaths === undefined ? [] : b.excludedPaths;
  if (!Array.isArray(excluded)) throw bad('excludedPaths');
  for (const x of excluded) if (typeof x !== 'string' || !/^[a-z0-9][a-z0-9-]{0,99}$/.test(x)) throw bad('excludedPaths');
  let layoutHash: string | undefined;
  if (b.layoutHtml !== undefined) {
    if (typeof b.layoutHtml !== 'string' || Buffer.byteLength(b.layoutHtml, 'utf8') > LAYOUT_MAX) throw bad('layoutHtml');
    const chk = checkLayout(b.layoutHtml);
    if (!chk.ok) throw bad(`layout:${chk.reason}`);
    layoutHash = createHash('sha256').update(b.layoutHtml).digest('hex');
  }
  const store = storeOf(ctx, org);
  if (layoutHash && !store) throw featureOff();
  const t = ctx.ports.tenant(org);
  const r = await ctx.idem(t, org, async () => {
    const { project, target: old } = await readProject(t, org, p);
    if (!stageOk(project)) throw new ApiError('CONFLICT', { details: { field: 'not-operation' } }); // operation / improvement stage and not archived (ST-06)
    if (layoutHash) await store!.put(OBJ.layout(org, p, layoutHash), new TextEncoder().encode(b.layoutHtml as string), 'text/html; charset=utf-8'); // content-addressed: re-putting is harmless
    // aws is saved as `verifying` and a verify job is queued; with no real publisher the job ends the target in dryrun (aws-disabled)
    const item: Item = {
      ...(old ? { ...old } : {}), ...K.target(org, p), entity: 'CMS_TARGET', projectId: p, mode: b.mode === 'aws' ? 'verifying' : 'dryrun', baseUrl: b.baseUrl, excludedPaths: excluded as string[],
      ...(aws ? { aws: aws as never } : {}), ...(layoutHash ? { layoutHash, layoutUpdatedAt: iso(ctx.now) } : {}),
      ver: (old ? Number(old.ver) : 0) + 1, ...stampNew(ctx), ...(old ? { createdAt: old.createdAt as string, createdBy: old.createdBy as string } : {}),
    } as unknown as Item;
    if (b.mode !== 'aws') { delete item.aws; }
    delete item.lastError;
    const ops: TxOp[] = [{ op: 'Put', table: 'main', item, ...(old ? { cond: { kind: 'attrEquals' as const, attr: 'ver', value: Number(old.ver) } } : { cond: { kind: 'notExists' as const } }), label: old ? 'version:cms-target' : 'create:cms-target' }];
    let jobId: string | undefined;
    if (b.mode === 'aws') {
      jobId = `verify-${Date.parse(isoOf(item.updatedAt))}`;
      ops.push({ op: 'Put', table: 'main', item: jobItem({ org, p, actor: callerOf(ctx), now: ctx.now }, { id: jobId, kind: 'verify', state: 'queued', attempts: 0, nextAttemptAt: iso(ctx.now), mode: 'verifying', keys: [], createdAt: iso(ctx.now) }), cond: { kind: 'notExists' }, label: 'create:cms-job' });
    }
    return { ops, response: { statusCode: 200, body: { ok: true, mode: String(item.mode), ver: Number(item.ver), ...(jobId ? { jobId } : {}) } } };
  });
  const out = fromIdem(r);
  const jobId = (r.response.body as Rec | null)?.jobId;
  if (!r.replayed && typeof jobId === 'string') await enqueueJob(ctx, org, p, jobId);
  return out;
};

/** admin: targets of every project. Paged over ORGS (the cursor is the org-list cursor), so one page = the targets of up to `limit` orgs. */
const targetsList: Handler = async (ctx) => {
  const { limit, cursor } = parsePageParams(ctx.query);
  const orgs = await ctx.ports.global().query({ table: 'main', index: 'GSI1', pk: 'ORG#LIST', limit, ...(cursor ? { cursor } : {}) });
  const items: Rec[] = [];
  for (const o of orgs.items) {
    const org = String(o.PK).slice('ORG#'.length);
    const t = ctx.ports.tenant(org);
    let c: string | undefined;
    do {
      const r = await t.query({ table: 'main', index: 'GSI1', pk: tenantPk(org, 'PROJECTS'), limit: 100, ...(c ? { cursor: c } : {}) });
      for (const pi of r.items) {
        const m = /^T#org-[a-z0-9-]+#P#([^#]+)$/.exec(String(pi.PK));
        if (!m) continue;
        const tg = await t.get('main', K.target(org, m[1] as string));
        if (tg) items.push({ orgId: org, projectId: m[1], ...tgView(tg) });
      }
      c = r.nextCursor;
    } while (c);
  }
  return ok(page(items, orgs.nextCursor));
};

// ---- publish jobs / dry-run ---------------------------------------------------------------------------------------------------

const jobView = (it: Item): Rec => { const r = jobRec(it); for (const k of ['rev', 'GSI2PK', 'GSI2SK', 'leaseUntil']) delete r[k]; return r; };
const jobsList: Handler = async (ctx) => {
  const { org, p } = need(ctx);
  const { limit, cursor } = parsePageParams(ctx.query);
  const r = await ctx.ports.tenant(org).query({ table: 'main', pk: tenantPk(org, 'P', p), skPrefix: K.jobPrefix, limit, ...(cursor ? { cursor } : {}) });
  return ok(page(r.items.map(jobView), r.nextCursor));
};

const jobRetry: Handler = async (ctx) => {
  const { org, p } = need(ctx);
  const id = idParam(ctx, JOB_ID_RE);
  const t = ctx.ports.tenant(org);
  const r = await ctx.idem(t, org, async () => {
    const cur = await t.get('main', K.job(org, p, id));
    if (!cur) throw new ApiError('NOT_FOUND');
    if (cur.state !== 'failed') throw new ApiError('CONFLICT', { details: { field: 'not-failed' } });
    const next: Rec = { ...jobRec(cur), state: 'queued', attempts: 0, retries: Number(cur.retries ?? 0) + 1, nextAttemptAt: iso(ctx.now), rev: Number(cur.rev ?? 0) + 1 };
    delete next.lastError; delete next.doneAt; delete next.leaseUntil;
    return { ops: [{ op: 'Put', table: 'main', item: jobItem({ org, p, actor: callerOf(ctx), now: ctx.now }, next), cond: { kind: 'attrEquals', attr: 'rev', value: Number(cur.rev ?? 0) }, label: 'state:retry' }], response: { statusCode: 200, body: { ok: true, jobId: id } } };
  });
  const out = fromIdem(r);
  if (!r.replayed) await enqueueJob(ctx, org, p, id);
  return out;
};

const dryrunGet: Handler = async (ctx) => {
  const { org, p } = need(ctx);
  const id = idParam(ctx, JOB_ID_RE);
  const job = await ctx.ports.tenant(org).get('main', K.job(org, p, id));
  if (!job) throw new ApiError('NOT_FOUND');
  const store = storeOf(ctx, org);
  const files = Array.isArray(job.files) ? (job.files as Rec[]) : [];
  const out: Rec[] = [];
  for (const f of files) {
    if (typeof f.key !== 'string') continue;
    let url: string | undefined;
    try { url = store ? await store.presignGet(OBJ.dryrun(org, p, id, f.key), 300) : undefined; } catch { url = undefined; }
    out.push(clean({ key: f.key, sha256: f.sha256, bytes: f.bytes, url }));
  }
  return ok({ jobId: id, state: job.state, kind: job.kind, mode: 'dryrun', files: out });
};

// ---- admin: tick.run ----------------------------------------------------------------------------------------------------------

const HOUR = 3600_000;
const tickStateKey = (org: string): { PK: string; SK: string } => ({ PK: tenantPk(org, 'CMSTICK'), SK: 'STATE' });
/**
 * 202 + jobId. The work runs in cms-worker (message kind cms.publishDelivery, payload {tickRun:true,...}); status = projects.cms.events.list / publishJobs.list.
 * redeliverAll is rate limited to once per hour. The state lives on the org of the project (projectId given) or on the AFRO org (all projects). Without a queue: 503 FEATURE_OFF.
 */
const tickRun: Handler = async (ctx) => {
  const b = pickAllowed(ctx.body, ['projectId', 'redeliverAll']) as Rec;
  if (b.projectId !== undefined && (typeof b.projectId !== 'string' || !ID_RE.test(b.projectId))) throw bad('projectId');
  if (b.redeliverAll !== undefined && typeof b.redeliverAll !== 'boolean') throw bad('redeliverAll');
  const redeliverAll = b.redeliverAll === true;
  const q = ctx.deps.services.cms?.queue;
  if (!q) throw featureOff();
  let target: string | undefined;
  if (typeof b.projectId === 'string') { target = (await orgOfProject(ctx.ports, b.projectId)) ?? undefined; if (!target) throw new ApiError('NOT_FOUND'); }
  const stateOrg = target ?? ctx.deps.services.afroOrgId;
  if (redeliverAll && !stateOrg) throw featureOff(); // nowhere to keep the rate-limit state: fail closed
  const port = stateOrg ? ctx.ports.tenant(stateOrg) : ctx.ports.global();
  const runId = `tick-${ctx.now}`;
  const r = await ctx.idem(port, stateOrg, async () => {
    const ops: TxOp[] = [];
    if (redeliverAll) {
      const key = tickStateKey(stateOrg as string);
      const st = await port.get('main', key);
      const last = st ? Date.parse(isoOf(st.lastRedeliverAllAt)) : NaN;
      if (Number.isFinite(last) && ctx.now - last < HOUR) throw new ApiError('RATE_LIMITED', { reason: 'THROTTLED', details: { field: 'redeliver-all-1h' }, retryAfter: Math.ceil((HOUR - (ctx.now - last)) / 1000) });
      ops.push({ op: 'Put', table: 'main', item: { ...key, entity: 'CMS_TICK', lastRedeliverAllAt: iso(ctx.now), updatedAt: iso(ctx.now), schema_version: SCHEMA_VERSION } as Item, ...(st ? { cond: { kind: 'attrEquals' as const, attr: 'lastRedeliverAllAt', value: st.lastRedeliverAllAt as string } } : { cond: { kind: 'notExists' as const } }), label: 'state:tick' });
    }
    return { ops, response: { statusCode: 202, body: { jobId: runId } } };
  });
  if (!r.replayed) {
    try { await q.send({ v: 1, requestId: ctx.requestId, ...(target ? { orgId: target } : {}), actor: { sub: ctx.actor.sub, role: ctx.actor.role }, kind: 'cms.publishDelivery', payload: { tickRun: true, runId, ...(typeof b.projectId === 'string' ? { projectId: b.projectId } : {}), redeliverAll } }); } catch {
      ctx.log.error('cms.tick.enqueue-failed', {});
      throw new ApiError('UNAVAILABLE');
    }
  }
  return fromIdem(r);
};

// ---- uploads + assets ---------------------------------------------------------------------------------------------------------

export const MAX_STAGING_BYTES = 5 * 1024 * 1024;
const UPLOAD_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const PUT_EXPIRES_SEC = 300;
const randId = (): string => randomBytes(12).toString('hex');

/** The server decides key / size / type; the signature covers Content-Type and Content-Length, so the browser cannot send anything else. */
const uploadsCreate: Handler = async (ctx) => {
  const { org, p } = need(ctx);
  const b = pickAllowed(ctx.body, ['contentType', 'size']) as Rec;
  if (typeof b.contentType !== 'string' || !UPLOAD_TYPES.includes(b.contentType)) throw bad('contentType');
  if (!Number.isInteger(b.size) || (b.size as number) < 1 || (b.size as number) > MAX_STAGING_BYTES) throw bad('size');
  const store = storeOf(ctx, org);
  if (!store) throw featureOff();
  const t = ctx.ports.tenant(org);
  const { project } = await readProject(t, org, p);
  if (!stageOk(project)) throw new ApiError('CONFLICT', { details: { field: 'not-operation' } });
  const uploadId = randId();
  const signed = await store.presignPut(OBJ.staging(org, p, ctx.actor.sub, uploadId), { contentType: b.contentType, contentLength: b.size as number, expiresSec: PUT_EXPIRES_SEC });
  await runTx(t, [{ op: 'Put', table: 'main', item: { ...K.upload(org, p, ctx.actor.sub, uploadId), entity: 'CMS_UPLOAD', projectId: p, uid: ctx.actor.sub, contentType: b.contentType, size: b.size as number, expiresAt: iso(ctx.now + PUT_EXPIRES_SEC * 1000), ...stampNew(ctx) } as Item, cond: { kind: 'notExists' }, label: 'create:cms-upload' }]);
  return { statusCode: 201, body: { uploadId, method: 'PUT', url: signed.url, headers: signed.headers, expiresInSec: PUT_EXPIRES_SEC, maxBytes: MAX_STAGING_BYTES } };
};

const assetView = (it: Item): Rec => clean({ assetId: String(it.SK).slice('CMSASSET#'.length), name: it.name, mime: it.mime, size: it.size, width: it.width, height: it.height, contentHash: it.contentHash, page: it.page, createdAt: it.createdAt, createdBy: it.createdBy });
const assetsGet: Handler = async (ctx) => {
  const { org, p } = need(ctx);
  const id = idParam(ctx);
  const it = await ctx.ports.tenant(org).get('main', K.asset(org, p, id));
  if (!it) throw new ApiError('NOT_FOUND');
  const store = storeOf(ctx, org);
  const url = store ? await store.presignGet(OBJ.asset(org, p, id), 300) : undefined; // short-lived; never stored
  return ok({ ...assetView(it), ...(url ? { url, urlExpiresInSec: 300 } : {}) });
};

/** id = the uploadId. Only the uploader (the staging record is keyed by uid) can finalize. Re-encodes (ImageProcessor), stores the single processed copy, deletes the staged bytes. */
const assetsFinalize: Handler = async (ctx) => {
  const { org, p } = need(ctx);
  const uploadId = idParam(ctx);
  const b = pickAllowed(ctx.body, ['alt', 'page']) as Rec;
  for (const f of ['alt', 'page'] as const) if (b[f] !== undefined && (typeof b[f] !== 'string' || hasControl(b[f] as string))) throw bad(f);
  const store = storeOf(ctx, org);
  const images = ctx.deps.services.cms?.images;
  if (!store || !images) throw featureOff(); // never store an unsanitized copy
  const t = ctx.ports.tenant(org);
  const uid = ctx.actor.sub;
  const r = await ctx.idem(t, org, async () => {
    const { project } = await readProject(t, org, p);
    if (!stageOk(project)) throw new ApiError('CONFLICT', { details: { field: 'not-operation' } });
    const up = await t.get('main', K.upload(org, p, uid, uploadId));
    if (!up) throw new ApiError('NOT_FOUND');
    const stagingKey = OBJ.staging(org, p, uid, uploadId);
    const cleanup = async (): Promise<void> => {
      await store.delete(stagingKey).catch(() => ctx.log.warn('cms.asset.cleanup-failed', { orgId: org, projectId: p, target: 'staging' }));
      await runTx(t, [{ op: 'Delete', table: 'main', key: K.upload(org, p, uid, uploadId), label: 'state:upload-clean' }]).catch(() => ctx.log.warn('cms.asset.cleanup-failed', { orgId: org, projectId: p, target: 'record' }));
    };
    const head = await store.head(stagingKey);
    if (!head) throw new ApiError('NOT_FOUND');
    if (head.size > MAX_STAGING_BYTES || head.size !== Number(up.size) || (head.contentType && head.contentType !== up.contentType)) { await cleanup(); throw bad('upload'); }
    const obj = await store.get(stagingKey);
    if (!obj) throw new ApiError('NOT_FOUND');
    let img: { bytes: Uint8Array; width: number; height: number };
    try { img = await images.process(obj.body); } catch (e) {
      await cleanup();
      if (e instanceof ImageRejected) { ctx.log.warn('cms.asset.finalize-failed', { orgId: org, projectId: p, reason: e.reason }); throw bad('image'); }
      throw e;
    }
    const assetId = uploadId; // deterministic: a retry converges on the same object / record
    await store.put(OBJ.asset(org, p, assetId), img.bytes, 'image/webp');
    const alt = typeof b.alt === 'string' ? b.alt.slice(0, 200) : '';
    const item: Item = { ...K.asset(org, p, assetId), entity: 'CMS_ASSET', projectId: p, ver: 1, name: alt, mime: 'image/webp', size: img.bytes.length, width: img.width, height: img.height, contentHash: createHash('sha256').update(img.bytes).digest('hex'), ...(typeof b.page === 'string' ? { page: b.page.slice(0, 200) } : {}), ...stampNew(ctx) } as Item;
    return { ops: [{ op: 'Put', table: 'main', item, cond: { kind: 'notExists' }, label: 'create:cms-asset' }, { op: 'Delete', table: 'main', key: K.upload(org, p, uid, uploadId), label: 'state:upload-done' }], response: { statusCode: 200, body: { assetId, width: img.width, height: img.height } } };
  });
  if (!r.replayed) await store.delete(OBJ.staging(org, p, uid, uploadId)).catch(() => ctx.log.warn('cms.asset.cleanup-failed', { orgId: org, projectId: p, target: 'staging' }));
  return fromIdem(r);
};

/** in use = a page whose `assetIds` (recounted from its doc at every save / publish) names it. No index: the project's pages are scanned (tens of pages). */
async function assetInUse(ctx: Ctx, org: string, p: string, assetId: string): Promise<boolean> {
  const t = ctx.ports.tenant(org);
  let cursor: string | undefined;
  do {
    const r = await t.query({ table: 'main', pk: tenantPk(org, 'P', p), skPrefix: K.pagePrefix, limit: 100, ...(cursor ? { cursor } : {}) });
    for (const pg of r.items) if ((Array.isArray(pg.assetIds) && pg.assetIds.includes(assetId)) || pg.coverAssetId === assetId) return true;
    cursor = r.nextCursor;
  } while (cursor);
  return false;
}
const assetsDelete: Handler = async (ctx) => {
  const { org, p } = need(ctx);
  const id = idParam(ctx);
  const store = storeOf(ctx, org);
  if (!store) throw featureOff(); // the record and the object are deleted together or not at all
  const t = ctx.ports.tenant(org);
  const r = await ctx.idem(t, org, async () => {
    const { project } = await readProject(t, org, p);
    if (!stageOk(project)) throw new ApiError('CONFLICT', { details: { field: 'not-operation' } });
    if (!(await t.get('main', K.asset(org, p, id)))) throw new ApiError('NOT_FOUND');
    if (await assetInUse(ctx, org, p, id)) throw new ApiError('CONFLICT', { details: { field: 'in-use' } });
    return { ops: [{ op: 'Delete', table: 'main', key: K.asset(org, p, id), cond: { kind: 'exists' }, label: 'state:asset' }], response: { statusCode: 200, body: { ok: true } } };
  });
  if (!r.replayed) await store.delete(OBJ.asset(org, p, id)).catch(() => ctx.log.warn('cms.asset.cleanup-failed', { orgId: org, projectId: p, target: 'main' }));
  return fromIdem(r);
};

export const cmsOpsHandlers: Record<string, Handler> = {
  'projects.publishTarget.get': targetGet, 'projects.publishTarget.put': targetPut, 'admin.publishTargets.list': targetsList,
  'projects.publishJobs.list': jobsList, 'projects.publishJobs.retry': jobRetry, 'projects.cms.dryrun.get': dryrunGet,
  'admin.cms.tick.run': tickRun,
  'projects.uploads.create': uploadsCreate, 'projects.cms.assets.get': assetsGet, 'projects.cms.assets.finalize': assetsFinalize, 'projects.cms.assets.delete': assetsDelete,
};
