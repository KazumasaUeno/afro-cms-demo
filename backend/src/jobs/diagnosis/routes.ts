// U3d diagnosis HTTP side: projects.diagnoses.create (202 JobRef) / list / share, projects.reports.list. createFollowUp is NOT deployed (see index.ts).
// Order in create: wiring (503 FEATURE_OFF before any counter) -> ONE idempotent Tx (preconditions + per-cycle count + lease + JOB) -> enqueue; an enqueue failure gives the count back.
import { MESSAGE_ENVELOPE_VERSION } from '../../../contracts/index.ts';
import type { JobRef, MessageEnvelope } from '../../../contracts/index.ts';
import { ApiError } from '../../platform/errors.ts';
import { page, parsePageParams } from '../../platform/pagination.ts';
import { versionedCreate, versionedUpdate } from '../../platform/versioned.ts';
import type { AttrValue, TxOp } from '../../platform/ports.ts';
import type { Handler } from '../../api/common/pipeline.ts';
import { fromIdem } from '../../api/identity/util.ts';
import { META, K, bad, loadEnv, notArchived, pre, strictBody } from '../../api/project/common.ts';
import { view } from '../../api/project/docs.ts';
import { writeHandler } from '../../api/project/write.ts';
import type { WriteOut } from '../../api/project/write.ts';
import { deriveJobId } from '../ai/store.ts';
import { aiRuntime, featureOff } from '../ai/runtime.ts';
import { DIAGNOSIS_ID_RE, DIAG_LIST_LIMIT, UUID_V4, buildReportAttrs, diagKey, reportKey } from './model.ts';
import { reserveDiagnosis } from './reserve.ts';
import { releaseDiagnosis } from './steps.ts';

const statusUrl = (p: string, jobId: string): string => `/projects/${p}/jobs/${jobId}`;
const assertRunnable = (): void => { const rt = aiRuntime(); if (!rt.site || !rt.diagnosisFlow) throw featureOff(); };

const create: Handler = async (ctx) => {
  const proj = ctx.project;
  if (!proj) throw new ApiError('NOT_FOUND');
  const b = strictBody(ctx.body, ['requestId'], ['requestId']);
  if (typeof b.requestId !== 'string' || !UUID_V4.test(b.requestId)) throw bad('requestId');
  const requestId = b.requestId.toLowerCase();
  if (ctx.actor.role === 'client') throw new ApiError('FORBIDDEN', { reason: 'NOT_PERMITTED' }); // defense in depth: the rule already excludes customers
  assertRunnable();
  const e0 = await loadEnv(ctx);
  if (e0.meta.archived === true) throw pre('archived');
  const { org, p, t } = e0;
  const jobId = deriveJobId(org, p, 'diagnoses.create', requestId);
  const r = await ctx.idem(t, org, async () => {
    const res = await reserveDiagnosis(t, { org, p, actorSub: ctx.actor.sub, role: ctx.actor.role, ...(ctx.actor.name ? { byName: ctx.actor.name } : {}), jobId, requestId, now: ctx.now, auto: false });
    if (res.kind === 'reused') return { ops: [], response: { statusCode: 200, body: { state: res.state, requestId, jobId: res.jobId } } };
    const ref: JobRef = { jobId, kind: 'diagnosis', statusUrl: statusUrl(p, jobId) };
    return { ops: res.ops, response: { statusCode: 202, body: ref as unknown as AttrValue } };
  });
  if (!r.replayed && r.response.statusCode === 202) {
    const envl = { v: MESSAGE_ENVELOPE_VERSION, requestId: ctx.requestId, orgId: org, actor: { sub: ctx.actor.sub, role: ctx.actor.role === 'admin' ? 'admin' : 'developer' }, kind: 'diagnosis.site', payload: { jobId, projectId: p } } as MessageEnvelope;
    try { await aiRuntime().diagnosisFlow!.enqueue(envl); } catch {
      ctx.log.error('diagnosis.enqueue_failed', { fn: 'diagnosis.create' });
      await releaseDiagnosis({ ports: ctx.ports, now: () => ctx.now, log: ctx.log }, { t, org, p, jobId, requestId: ctx.requestId, error: featureOff(), code: 'diag-enqueue' }).catch(() => ctx.log.error('diagnosis.refund_failed', { fn: 'diagnosis.create' }));
      throw new ApiError('UNAVAILABLE');
    }
  }
  return fromIdem(r);
};

/** DIAG item -> in-house view: `at` = createdAt (the diagnosis time). Newest first. */
const diagView = (it: Record<string, AttrValue>): Record<string, AttrValue> => { const v = view(it); return { ...v, id: it.diagnosisId as string, at: it.createdAt as string }; };
const reportView = (it: Record<string, AttrValue>): Record<string, AttrValue> => { const v = view(it); const { diagnosedAt, ...rest } = v; return { ...rest, id: it.diagnosisId as string, at: diagnosedAt as string }; };

async function listAll(ctx: Parameters<Handler>[0], prefix: string, sortBy: string, shape: (it: Record<string, AttrValue>) => Record<string, AttrValue>) {
  const e = await loadEnv(ctx);
  const q = parsePageParams(ctx.query);
  const r = await e.t.query({ table: 'main', pk: K(e.org, e.p, prefix).PK, skPrefix: `${prefix}#`, limit: DIAG_LIST_LIMIT });
  const all = r.items.map((i) => i as Record<string, AttrValue>).sort((a, b) => String(b[sortBy]).localeCompare(String(a[sortBy])) || String(b.diagnosisId).localeCompare(String(a.diagnosisId), 'en', { numeric: true }));
  const start = q.cursor ? Number(Buffer.from(q.cursor, 'base64url').toString()) || 0 : 0; // few items per project (3 per 4 months): offset paging in memory
  const items = all.slice(start, start + q.limit).map(shape);
  return { statusCode: 200, body: page(items, start + q.limit < all.length ? Buffer.from(String(start + q.limit)).toString('base64url') : undefined) };
}
const list: Handler = (ctx) => listAll(ctx, 'DIAG', 'createdAt', diagView);
/** Customer READ: only copies made by share, newest shared first. */
const reportsList: Handler = (ctx) => listAll(ctx, 'REPORT', 'sharedAt', reportView);

const share: Handler = writeHandler((ctx) => {
  const id = ctx.params.id ?? '';
  if (!DIAGNOSIS_ID_RE.test(id)) throw new ApiError('NOT_FOUND');
  if (Object.keys(ctx.body).length > 0) throw bad('body');
  return id;
}, async (e, id): Promise<WriteOut> => {
  const [d, rep] = await Promise.all([e.t.get('main', diagKey(e.org, e.p, id)), e.t.get('main', reportKey(e.org, e.p, id))]);
  if (!d) throw new ApiError('NOT_FOUND');
  if (rep || d.shared === true) { e.ctx.log.warn('diagnosis.share', { fn: 'diagnosis.share', status: 'already' }); return { ops: [], body: { state: 'already' } }; } // 2nd press: warn, nothing written
  const w = { credential: 'tenant' as const, orgId: e.org, actorSub: e.ctx.actor.sub, now: e.ctx.now };
  const ops: TxOp[] = [
    versionedCreate(w, { table: 'main', key: reportKey(e.org, e.p, id), attrs: buildReportAttrs(d, new Date(e.ctx.now).toISOString()) as Record<string, AttrValue>, what: 'diagnosis-report' }),
    versionedUpdate(w, { table: 'main', key: diagKey(e.org, e.p, id), expectedVersion: Number(d.ver ?? 1), set: { shared: true, sharedAt: new Date(e.ctx.now).toISOString(), sharedBy: e.ctx.actor.sub }, what: 'diagnosis' }),
  ];
  return { ops, body: { state: 'shared' } };
});
void META; void notArchived;
export const diagnosisRouteHandlers: Record<string, Handler> = {
  'projects.diagnoses.create': create, 'projects.diagnoses.list': list, 'projects.diagnoses.share': share, 'projects.reports.list': reportsList,
};
