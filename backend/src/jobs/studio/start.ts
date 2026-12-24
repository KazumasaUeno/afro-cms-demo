// U3e part 2: projects.studioAi.runs.create (admin only; 202 JobRef). Parity: afro-cms-demo functions/src/studioAi/handlers.ts handleStartRun.
// Order: wiring (503 FEATURE_OFF before any counter / lock) -> ONE idempotent Tx (preconditions + rate + run + run-variants + page running + lock + JOB) -> StartExecution. An enqueue failure closes the run (lock released).
// Delta vs Firebase: the sitemap node must exist in the approved version, but the `targets` overrides (kind default on/off) are not evaluated yet (targets routes are not in this unit); the rate counter is per project.
import { MESSAGE_ENVELOPE_VERSION } from '../../../contracts/index.ts';
import type { JobRef, MessageEnvelope } from '../../../contracts/index.ts';
import { ApiError } from '../../platform/errors.ts';
import { versionedCreate, versionedUpdate } from '../../platform/versioned.ts';
import type { AttrValue, TxOp } from '../../platform/ports.ts';
import type { Handler } from '../../api/common/pipeline.ts';
import { fromIdem } from '../../api/identity/util.ts';
import { vcreate } from './steps.ts';
import { K, META, bad, loadEnv, pre, strictBody, summaryOf, withArchivedGuard } from '../../api/project/common.ts';
import { deriveJobId, jobCreateOp } from '../ai/store.ts';
import { STUDIO_CAPS, STUDIO_PAGE_KEY_RE, STUDIO_REQUEST_ID_RE, STUDIO_VARIANTS, hourKey, studioKeys, studioRunIdFor } from './model.ts';
import type { StudioVariant } from './model.ts';
import { studioRuntime } from './runtime.ts';
import { closeStudioRun } from './steps.ts';

const featureOff = (): ApiError => new ApiError('UNAVAILABLE', { reason: 'FEATURE_OFF' });
const rtReady = (): void => { const r = studioRuntime(); if (r.mode === 'off' || !r.generator || !r.flow || !r.objects || !r.images) throw featureOff(); };
const obj = (v: unknown): Record<string, AttrValue> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, AttrValue>) : {});
const statusUrl = (p: string, jobId: string): string => `/projects/${p}/jobs/${jobId}`;

export const startRun: Handler = async (ctx) => {
  if (ctx.actor.role !== 'admin') throw new ApiError('FORBIDDEN', { reason: 'NOT_PERMITTED' });
  const b = strictBody(ctx.body, ['pageKey', 'requestId', 'scope', 'expect'], ['pageKey', 'requestId', 'scope', 'expect']);
  const expect = obj(b.expect);
  if (typeof b.pageKey !== 'string' || !STUDIO_PAGE_KEY_RE.test(b.pageKey)) throw bad('pageKey');
  if (typeof b.requestId !== 'string' || !STUDIO_REQUEST_ID_RE.test(b.requestId)) throw bad('requestId');
  if (b.scope !== 'all' && b.scope !== 'failed') throw bad('scope');
  if (Object.keys(expect).some((k) => k !== 'sitemapRevision' && k !== 'styleVersion') || !Number.isSafeInteger(expect.sitemapRevision) || !(expect.styleVersion === null || Number.isSafeInteger(expect.styleVersion))) throw bad('expect');
  const pageKey = b.pageKey, requestId = b.requestId, scope = b.scope;
  rtReady(); // 503 FEATURE_OFF before any counter is touched
  const e0 = await loadEnv(ctx);
  if (e0.meta.archived === true) throw pre('archived');
  const { org, p, t } = e0;
  const runId = studioRunIdFor(p, pageKey, requestId);
  const jobId = deriveJobId(org, p, 'studioAi.runs.create', requestId);
  let variants: StudioVariant[] = [...STUDIO_VARIANTS];
  const r = await ctx.idem(t, org, async () => {
    const meta = (await t.get('main', META(org, p))) ?? e0.meta;
    const env = { ...e0, meta };
    const now = ctx.now;
    const w = { credential: 'tenant' as const, orgId: org, actorSub: ctx.actor.sub, now };
    // design stage locked (requested / approved) => no new AI run (assertDesignUnlocked)
    const dsum = summaryOf(meta, 'design');
    if (dsum && dsum.status !== undefined && dsum.status !== 'draft' && dsum.status !== 'none') throw pre('design-locked');
    const runKey = studioKeys.run(org, p, pageKey, runId);
    const [runCur, lock, page, rate, style] = await Promise.all([t.get('main', runKey), t.get('main', studioKeys.lock(org, p)), t.get('main', studioKeys.page(org, p, pageKey)), t.get('main', studioKeys.rate(org, p, ctx.actor.sub, hourKey(now))), t.get('main', K(org, p, 'STUDIO', 'META', 'STYLE'))]);
    if (runCur) {
      if (runCur.by !== ctx.actor.sub) throw bad('requestId');
      return { ops: [], response: { statusCode: 202, body: { jobId, kind: 'studioAi.run', statusUrl: statusUrl(p, jobId), runId, reused: true, variants: runCur.variants as AttrValue } as unknown as AttrValue } };
    }
    const sm = summaryOf(meta, 'sitemap');
    if (!sm || sm.status !== 'approved' || !Number.isInteger(sm.approvedRevision)) throw pre('sitemap-not-approved');
    const smRev = sm.approvedRevision as number;
    const smv = await t.get('main', K(org, p, 'SITEMAP', 'V', String(smRev)));
    if (!smv) throw pre('sitemap-not-approved');
    const nodes = Array.isArray(smv.pages) ? (smv.pages as { id?: unknown }[]) : [];
    if (!nodes.some((n) => n && n.id === pageKey)) throw pre('page-not-found');
    const styleVersion = style && typeof style.version === 'number' ? style.version : null;
    if (expect.sitemapRevision !== smRev || expect.styleVersion !== styleVersion) throw pre('basis-changed');
    if (page?.deleting === true && typeof page.deletingUntil === 'number' && page.deletingUntil > now) throw pre('project-busy');
    const lockLive = !!lock && typeof lock.activeRunId === 'string' && lock.activeRunId !== '' && typeof lock.lockUntil === 'number' && lock.lockUntil > now;
    if (lockLive) throw pre(lock!.activePageKey === pageKey ? 'page-running' : 'project-busy');
    const basis: Record<string, AttrValue> = { sitemapRevision: smRev, sitemapContentHash: (sm.contentHash ?? null) as AttrValue, reqRevision: (summaryOf(meta, 'requirements')?.approvedRevision ?? null) as AttrValue, styleVersion };
    if (scope === 'failed') {
      const pb = obj(page?.basis);
      if (!page || ['sitemapRevision', 'sitemapContentHash', 'reqRevision', 'styleVersion'].some((k) => pb[k] !== basis[k])) throw pre('basis-changed');
      variants = variants.filter((v) => obj(obj(page.variants)[v]).last === 'failed' || obj(obj(page.variants)[v]).cur == null);
      if (variants.length === 0) throw pre('nothing-to-retry');
    }
    const n = typeof rate?.count === 'number' ? rate.count : 0;
    if (n >= STUDIO_CAPS.startsPerHour) throw new ApiError('RATE_LIMITED', { details: { reason: 'rate-limited' } });
    const staleRun = lock && typeof lock.activeRunId === 'string' && lock.activeRunId !== '' ? lock.activeRunId : null; // lease expired: the old run's steps fail their lock Check and stop
    let prevStatus: AttrValue = typeof page?.status === 'string' ? page.status : null;
    if (staleRun && lock!.activePageKey === pageKey && page?.status === 'running') prevStatus = typeof lock!.prevPageStatus === 'string' ? lock!.prevPageStatus : null;
    const runSeq = (typeof page?.runSeq === 'number' ? page.runSeq : 0) + 1;
    const empty = (): AttrValue => ({ cur: null, prev: null, curGen: null, curSha: null, prevGen: null, last: 'queued', errorCode: null, checkStatus: null });
    const pv = obj(page?.variants);
    const nextVariants: Record<string, AttrValue> = Object.fromEntries(STUDIO_VARIANTS.map((v) => [v, variants.includes(v) ? { ...(page ? obj(pv[v]) : (empty() as Record<string, AttrValue>)), last: 'queued', errorCode: null } : pv[v] ?? empty()]));
    const ops: TxOp[] = [
      vcreate(w, runKey, 'STUDIO_RUN', { pid: p, pageKey, by: ctx.actor.sub, requestId, runGen: runSeq, scope, variants: variants as unknown as AttrValue, state: 'queued', errorCode: null, basis, styleVersion, prevPageStatus: prevStatus, jobId  }, 'studio-run'),
      ...variants.map((v) => vcreate(w, studioKeys.runVar(org, p, pageKey, runId, v), 'STUDIO_RUN_VAR', { variant: v, status: 'queued', attempt: 1, execToken: null, leaseUntil: null, errorCode: null  }, 'studio-run-var')),
      page ? versionedUpdate(w, { table: 'main', key: studioKeys.page(org, p, pageKey), expectedVersion: Number(page.ver ?? 1), set: { status: 'running', runSeq, lastRunId: runId, variants: nextVariants, deleting: false }, what: 'studio-page' })
        : vcreate(w, studioKeys.page(org, p, pageKey), 'STUDIO_PAGE', { pageKey, status: 'running', runSeq, lastRunId: runId, basis: null, variants: nextVariants, lastRunJpy: 0  }, 'studio-page'),
      lock ? versionedUpdate(w, { table: 'main', key: studioKeys.lock(org, p), expectedVersion: Number(lock.ver ?? 1), set: { activeRunId: runId, activePageKey: pageKey, lockUntil: now + STUDIO_CAPS.lockMs, prevPageStatus: prevStatus }, what: 'studio-lock' })
        : vcreate(w, studioKeys.lock(org, p), 'STUDIO_LOCK', { activeRunId: runId, activePageKey: pageKey, lockUntil: now + STUDIO_CAPS.lockMs, prevPageStatus: prevStatus  }, 'studio-lock'),
      rate ? versionedUpdate(w, { table: 'main', key: studioKeys.rate(org, p, ctx.actor.sub, hourKey(now)), expectedVersion: Number(rate.ver ?? 1), set: { count: n + 1 }, what: 'studio-rate' })
        : vcreate(w, studioKeys.rate(org, p, ctx.actor.sub, hourKey(now)), 'STUDIO_RATE', { count: 1, ttl: Math.floor(now / 1000) + 7200  }, 'studio-rate'),
      jobCreateOp({ orgId: org, actorSub: ctx.actor.sub, now }, p, jobId, 'studioAi.run', { runId }),
    ];
    const ref: JobRef & { runId: string; reused: boolean; variants: string[] } = { jobId, kind: 'studioAi.run', statusUrl: statusUrl(p, jobId), runId, reused: false, variants };
    return { ops: withArchivedGuard(env, ops), response: { statusCode: 202, body: ref as unknown as AttrValue } };
  });
  if (!r.replayed && r.response.statusCode === 202 && !(r.response.body as Record<string, unknown>).reused) {
    const envl = { v: MESSAGE_ENVELOPE_VERSION, requestId: ctx.requestId, orgId: org, actor: { sub: ctx.actor.sub, role: 'admin' }, kind: 'studio.run', payload: { jobId, projectId: p, pageKey, runId, variants } } as MessageEnvelope;
    try { await studioRuntime().flow!.enqueue(envl); } catch {
      ctx.log.error('studio.enqueue_failed', { fn: 'studio.start' });
      await closeStudioRun({ ports: ctx.ports, now: () => ctx.now, log: ctx.log }, { t, org, p, k: pageKey, runId, jobId, requestId: ctx.requestId, run: { state: 'queued' } as never }, 'flow-enqueue').catch(() => ctx.log.error('studio.close_failed', { fn: 'studio.start' }));
      const unavailable = new ApiError('UNAVAILABLE');
      await ctx.idemFail(t, org, unavailable);
      throw unavailable;
    }
  }
  return fromIdem(r);
};
export const studioHandlers: Record<string, Handler> = { 'projects.studioAi.runs.create': startRun };
