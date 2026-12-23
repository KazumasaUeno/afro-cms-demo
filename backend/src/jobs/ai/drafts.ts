// U3d HTTP side of the AI drafts: generate (202 JobRef), put (edits), list, and projects.jobs.get.
// Order inside generate: switches + wiring (503 FEATURE_OFF, BEFORE any counter moves) -> ONE idempotent Tx (preconditions, quota reserve, draft lease, job) -> enqueue.
// An enqueue failure gives the reservation back (releaseReservation). The org is ctx.project.orgId (= decision), never the body.
import { MESSAGE_ENVELOPE_VERSION } from '../../../contracts/index.ts';
import type { JobRef, MessageEnvelope } from '../../../contracts/index.ts';
import { ApiError } from '../../platform/errors.ts';
import { page, parsePageParams } from '../../platform/pagination.ts';
import { runTx } from '../../platform/tx.ts';
import type { AttrValue, Item, TxOp } from '../../platform/ports.ts';
import type { Ctx, Handler } from '../../api/common/pipeline.ts';
import { fromIdem } from '../../api/identity/util.ts';
import { META, bad, loadEnv, pre, sha256, stable, strictBody } from '../../api/project/common.ts';
import { view } from '../../api/project/docs.ts';
import { writeHandler } from '../../api/project/write.ts';
import type { WriteOut } from '../../api/project/write.ts';
import { AI_LEASE } from './limits.ts';
import { DRAFT_KINDS, OutputError, buildInput, featureOfKind, isDraftKind, validateEdited } from './prompts.ts';
import type { DraftKind } from './prompts.ts';
import { currentDraftQuota, jstDay, refund, reserve } from './quota.ts';
import { aiRuntime, assertDraftRunnable, editAllowed, featureOff } from './runtime.ts';
import { deriveJobId, draftKey, draftWriteOp, iso, jobAdvanceOp, jobCreateOp, jobErrorOf, jobIsLive, jobKey, outKey, readOutput, readUsageItem, usageWriteOp } from './store.ts';
import { K } from '../../api/project/common.ts';

export const configHashOf = (kind: DraftKind): string => sha256(stable({ v: 1, kind, ...aiRuntime().configKey }));
export const statusUrlOf = (p: string, jobId: string): string => `/projects/${p}/jobs/${jobId}`;
const jobKind = (k: DraftKind): string => `aiDraft.${k}`;
const asBool = (v: unknown, f: string): boolean => { if (v === undefined) return false; if (typeof v !== 'boolean') throw bad(f); return v; };

const generate: Handler = async (ctx) => {
  const proj = ctx.project;
  if (!proj) throw new ApiError('NOT_FOUND');
  const b = strictBody(ctx.body, ['kind', 'regenerate', 'discardEdits', 'confirmDiscard'], ['kind']);
  if (!isDraftKind(b.kind)) throw bad('kind');
  const kind = b.kind, regenerate = asBool(b.regenerate, 'regenerate'), discardEdits = asBool(b.discardEdits, 'discardEdits'), confirmDiscard = asBool(b.confirmDiscard, 'confirmDiscard');
  if (ctx.actor.role === 'client') throw new ApiError('FORBIDDEN', { reason: 'NOT_PERMITTED' }); // defense in depth: the rule already excludes customers
  assertDraftRunnable(featureOfKind(kind), ctx.actor.role, proj.id); // fail-closed: nothing is reserved while off / unwired
  const e0 = await loadEnv(ctx);
  if (e0.meta.archived === true) throw pre('archived');
  const { org, p, t } = e0;
  const reqId = ctx.reqId as string;
  const jobId = deriveJobId(org, p, 'aiDrafts.generate', reqId);
  const w = { orgId: org, actorSub: ctx.actor.sub, now: ctx.now };

  const r = await ctx.idem(t, org, async () => {
    const now = ctx.now, day = jstDay(now);
    const [meta, reqs, sitemap, dAns, draft, uset] = await Promise.all([
      t.get('main', META(org, p)), t.get('main', K(org, p, 'REQUIREMENTS')), t.get('main', K(org, p, 'SITEMAP', 'CURRENT')), t.get('main', K(org, p, 'DESIGN', 'ANSWERS')),
      t.get('main', draftKey(org, p, kind)), readUsageItem(t, org, day),
    ]);
    if (!meta) throw new ApiError('NOT_FOUND');
    if (meta.archived === true) throw pre('archived');
    const input = buildInput(kind, { meta, requirements: reqs, sitemap, designAnswers: dAns });
    if (jobIsLive(draft?.job, now)) throw pre('already-running');
    const hasEdits = !!draft?.edited;
    if (hasEdits && !discardEdits) throw pre('edits-exist');
    if (discardEdits && ctx.actor.role === 'admin' && !confirmDiscard) throw pre('confirm-discard-required');
    const cfg = configHashOf(kind);
    if (!regenerate && draft?.state === 'ready' && draft.answersHash === input.hash && draft.configHash === cfg) return { ops: [], response: { statusCode: 200, body: { state: 'ready', reused: true } } };
    const next = reserve(currentDraftQuota(draft?.quota, day), uset.usage, ctx.actor.sub, kind); // quota moves ONLY here
    const lease = iso(now + AI_LEASE.requestSeconds * 1000);
    const job = { jobId, requestId: reqId, by: ctx.actor.sub, role: ctx.actor.role, state: 'running', startedAt: iso(now), leaseUntil: lease, quotaDay: day, inputHash: input.hash, discardEdits: hasEdits && discardEdits };
    const ops: TxOp[] = [
      usageWriteOp(w, day, uset.item, next.usage),
      draftWriteOp(w, p, kind, draft, { job: job as unknown as AttrValue, quota: next.quota as unknown as AttrValue, state: draft?.state ?? 'failed', answersHash: draft?.answersHash ?? '', configHash: draft?.configHash ?? '' }),
      jobCreateOp(w, p, jobId, jobKind(kind), { draftKind: kind }),
    ];
    const ref: JobRef = { jobId, kind: jobKind(kind), statusUrl: statusUrlOf(p, jobId) };
    return { ops, response: { statusCode: 202, body: ref as unknown as AttrValue } };
  });
  if (!r.replayed && r.response.statusCode === 202) {
    const envl: MessageEnvelope<'ai.draft', { jobId: string; kind: DraftKind; projectId: string }> = {
      v: MESSAGE_ENVELOPE_VERSION, requestId: ctx.requestId, orgId: org, actor: { sub: ctx.actor.sub, role: ctx.actor.role === 'admin' ? 'admin' : 'developer' }, kind: 'ai.draft', payload: { jobId, kind, projectId: p },
    } as never;
    try { await aiRuntime().draftQueue!.enqueue(envl); } catch {
      // never swallowed silently: give the counters back and report; the client retries with a NEW Idempotency-Key
      ctx.log.error('ai.enqueue_failed', { fn: 'ai.generate', kind });
      await releaseReservation({ t, org, p, kind, jobId, now: ctx.now, requestId: ctx.requestId, error: featureOff() }).catch(() => ctx.log.error('ai.refund_failed', { kind }));
      const unavailable = new ApiError('UNAVAILABLE');
      await ctx.idemFail(t, org, unavailable); // replay of the committed 202 must be the failure (CR-m1)
      throw unavailable;
    }
  }
  return fromIdem(r);
};

export interface ReleaseArgs { t: import('../../api/common/data.ts').DataPort; org: string; p: string; kind: DraftKind; jobId: string; now: number; requestId: string; error: unknown; refundCounters?: boolean }
/**
 * Fail the job and free the draft lease. refundCounters (default true) gives the reserved counts back (the provider was never paid).
 * Does nothing (false) when the draft no longer carries this job as running (a replay / a later request).
 */
export async function releaseReservation(a: ReleaseArgs): Promise<boolean> {
  const { t, org, p, kind, jobId } = a;
  const w = { orgId: org, actorSub: 'system', now: a.now };
  const [draft, jobItem] = await Promise.all([t.get('main', draftKey(org, p, kind)), t.get('main', jobKey(org, p, jobId))]);
  const j = (draft?.job ?? {}) as Record<string, unknown>;
  if (!draft || j.jobId !== jobId || j.state !== 'running') return false;
  const day = typeof j.quotaDay === 'string' ? j.quotaDay : jstDay(a.now);
  const ops: TxOp[] = [];
  const set: Record<string, AttrValue> = { job: { ...j, state: 'idle', leaseUntil: iso(a.now) } as unknown as AttrValue, lastError: { code: a.error instanceof ApiError ? a.error.code : 'INTERNAL', at: iso(a.now), jobId } };
  if (a.refundCounters !== false) {
    const u = await readUsageItem(t, org, day);
    const rf = refund(draft.quota, u.usage, day, String(j.by ?? ''), kind);
    if (rf.quota) set.quota = rf.quota as unknown as AttrValue;
    if (u.item) ops.push(usageWriteOp(w, day, u.item, rf.usage));
  }
  ops.push(draftWriteOp(w, p, kind, draft, set));
  if (jobItem) { const adv = jobAdvanceOp(w, p, jobItem, 'failed', { error: jobErrorOf(a.error, a.requestId) as unknown as AttrValue }); if (adv) ops.push(adv); }
  await runTx(t, ops);
  return true;
}

const put: Handler = writeHandler((ctx) => {
  const kind = ctx.params.id;
  if (!isDraftKind(kind)) throw new ApiError('NOT_FOUND');
  const b = strictBody(ctx.body, ['edited'], ['edited']);
  try { return { kind, edited: validateEdited(kind, b.edited) }; } catch (e) { if (e instanceof OutputError) throw bad('edited'); throw e; }
}, async (e, pr): Promise<WriteOut> => {
  if (!editAllowed(featureOfKind(pr.kind), e.p)) throw featureOff();
  const draft = await e.t.get('main', draftKey(e.org, e.p, pr.kind));
  if (!draft) throw new ApiError('NOT_FOUND');
  if (draft.state !== 'ready') throw pre('not-ready');
  if (jobIsLive(draft.job, e.ctx.now)) throw pre('already-running');
  const op = draftWriteOp({ orgId: e.org, actorSub: e.ctx.actor.sub, now: e.ctx.now }, e.p, pr.kind, draft, { edited: pr.edited as unknown as AttrValue, editedAt: iso(e.ctx.now), editedBy: e.ctx.actor.sub });
  return { ops: [op], body: { ver: Number(draft.ver ?? 1) + 1 } };
});

const list: Handler = async (ctx) => {
  const e = await loadEnv(ctx);
  parsePageParams(ctx.query);
  const items: unknown[] = [];
  for (const kind of DRAFT_KINDS) {
    const d = await e.t.get('main', draftKey(e.org, e.p, kind));
    if (!d) { items.push({ kind, state: 'none' }); continue; }
    const ref = typeof (d.generated as Item | undefined)?.jobId === 'string' ? String((d.generated as Item).jobId) : null;
    const out = ref ? await readOutput(e.t, e.org, e.p, kind, ref, ctx.now) : null;
    const v = view(d);
    delete v.job; // the lease / actor are server-side detail; the job is reachable through projects.jobs.get
    items.push({ ...v, id: kind, generated: out && isObj(out.output) ? out.output : null, generatedExpired: !!ref && !out, running: jobIsLive(d.job, ctx.now) });
  }
  return { statusCode: 200, body: page(items, undefined) };
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** projects.jobs.get: the job key contains the project, so a job of another project is simply absent (404). Status only. */
export const jobsGet: Handler = async (ctx) => {
  const proj = ctx.project;
  if (!proj) throw new ApiError('NOT_FOUND');
  const id = ctx.params.id ?? '';
  if (!/^j[0-9a-f]{30}$/.test(id)) throw new ApiError('NOT_FOUND');
  const it = await ctx.ports.tenant(proj.orgId).get('main', jobKey(proj.orgId, proj.id, id));
  if (!it) throw new ApiError('NOT_FOUND');
  const body: Record<string, unknown> = { jobId: it.jobId, kind: it.kind, state: it.state, createdAt: it.createdAt, updatedAt: it.updatedAt };
  for (const k of ['progress', 'result', 'error']) if (it[k] !== undefined) body[k] = it[k];
  return { statusCode: 200, body };
};
export { outKey };
export const draftHandlers: Record<string, Handler> = { 'projects.aiDrafts.generate': generate, 'projects.aiDrafts.put': put, 'projects.aiDrafts.list': list, 'projects.jobs.get': jobsGet };
void ({} as Ctx);
