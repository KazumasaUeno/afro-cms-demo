// U3d worker steps (Step Functions-ready: start -> generate -> finish, + fail as the Catch target). Each step is idempotent and < 15 min (the only slow one is the provider call).
// State between steps lives in the DB (AIDRAFT / AIOUT / JOB items), never in the Step Functions payload (256 KB limit; prompts must not travel).
// A step replayed after it finished returns {outcome:'skip'}. Refund rule: the provider was never paid (no AIOUT item) => counts go back; output exists => cost was incurred, no refund.
import { ApiError } from '../../platform/errors.ts';
import { ORG_ID_RE, PROJECT_ID_RE } from '../../platform/keys.ts';
import { runTx } from '../../platform/tx.ts';
import type { AttrValue, Item, TxOp } from '../../platform/ports.ts';
import type { DataPort, DataPorts } from '../../api/common/data.ts';
import type { Logger } from '../../platform/redact.ts';
import { K, META } from '../../api/project/common.ts';
import type { MessageEnvelope } from '../../../contracts/index.ts';
import { releaseReservation, configHashOf } from './drafts.ts';
import { AI_LEASE, AI_MAX_TOKENS } from './limits.ts';
import { OutputError, buildInput, buildPrompt, featureOfKind, isDraftKind, parseModelJson, validateOutput } from './prompts.ts';
import type { DraftKind } from './prompts.ts';
import { aiRuntime, generationAllowed, retentionFor } from './runtime.ts';
import { draftKey, draftWriteOp, iso, jobAdvanceOp, jobErrorOf, jobKey, outKey } from './store.ts';

export interface StepDeps { ports: DataPorts; now(): number; log: Logger }
export type StepOutcome = { outcome: 'ok' | 'skip' | 'failed'; code?: string };
interface Ref { t: DataPort; org: string; p: string; kind: DraftKind; jobId: string; draft: Item; requestId: string }

async function resolve(d: StepDeps, env: MessageEnvelope): Promise<Ref | null> {
  const pl = env.payload as { jobId?: unknown; kind?: unknown; projectId?: unknown };
  if (!env.orgId || !ORG_ID_RE.test(env.orgId) || typeof pl.jobId !== 'string' || !/^j[0-9a-f]{30}$/.test(pl.jobId) || typeof pl.projectId !== 'string' || !PROJECT_ID_RE.test(pl.projectId) || !isDraftKind(pl.kind)) throw new ApiError('VALIDATION_FAILED');
  const t = d.ports.tenant(env.orgId);
  const draft = await t.get('main', draftKey(env.orgId, pl.projectId, pl.kind));
  const j = (draft?.job ?? {}) as Record<string, unknown>;
  if (!draft || j.jobId !== pl.jobId || j.state !== 'running') { d.log.warn('ai.step_stale', { fn: 'ai.step' }); return null; } // finished / superseded: a replayed step does nothing
  return { t, org: env.orgId, p: pl.projectId, kind: pl.kind, jobId: pl.jobId, draft, requestId: env.requestId };
}
const w = (r: Ref, d: StepDeps) => ({ orgId: r.org, actorSub: 'system', now: d.now() });

export async function startStep(d: StepDeps, env: MessageEnvelope): Promise<StepOutcome> {
  const r = await resolve(d, env);
  if (!r) return { outcome: 'skip' };
  const role = String((r.draft.job as Record<string, unknown>).role ?? '');
  const rt = aiRuntime();
  if (!generationAllowed(featureOfKind(r.kind), role, r.p) || !rt.provider) return fail(d, r, new ApiError('UNAVAILABLE', { reason: 'FEATURE_OFF' })); // switched off after the request: nothing was paid
  const jobItem = await r.t.get('main', jobKey(r.org, r.p, r.jobId));
  const ops: TxOp[] = [];
  if (jobItem) { const adv = jobAdvanceOp(w(r, d), r.p, jobItem, 'running'); if (adv) ops.push(adv); }
  const j = r.draft.job as Record<string, unknown>;
  ops.push(draftWriteOp(w(r, d), r.p, r.kind, r.draft, { job: { ...j, leaseUntil: iso(d.now() + AI_LEASE.workerSeconds * 1000) } as unknown as AttrValue }));
  await runTx(r.t, ops);
  return { outcome: 'ok' };
}

export async function generateStep(d: StepDeps, env: MessageEnvelope): Promise<StepOutcome> {
  const r = await resolve(d, env);
  if (!r) return { outcome: 'skip' };
  if (await r.t.get('main', outKey(r.org, r.p, r.kind, r.jobId))) return { outcome: 'skip' }; // the provider was already paid for this job: a retried step never calls it again
  const [meta, reqs, sitemap, dAns] = await Promise.all([r.t.get('main', META(r.org, r.p)), r.t.get('main', K(r.org, r.p, 'REQUIREMENTS')), r.t.get('main', K(r.org, r.p, 'SITEMAP', 'CURRENT')), r.t.get('main', K(r.org, r.p, 'DESIGN', 'ANSWERS'))]);
  let input;
  try { input = buildInput(r.kind, { meta: meta ?? {}, requirements: reqs, sitemap, designAnswers: dAns }); } catch (e) { return fail(d, r, e); }
  if (input.hash !== (r.draft.job as Record<string, unknown>).inputHash) return fail(d, r, new ApiError('CONFLICT', { details: { reason: 'inputs-changed' } })); // inputs moved after the request
  const rt = aiRuntime();
  if (!rt.provider) return fail(d, r, new ApiError('UNAVAILABLE', { reason: 'FEATURE_OFF' }));
  const { system, user } = buildPrompt(r.kind, input); // redacted
  let res;
  try { res = await rt.provider.generate({ feature: featureOfKind(r.kind), system, user, maxTokens: AI_MAX_TOKENS[r.kind], requestId: r.requestId }); } catch {
    d.log.warn('ai.provider_failed', { fn: 'ai.generate', kind: r.kind, errorCode: 'PROVIDER' });
    return fail(d, r, new ApiError('UNAVAILABLE')); // AC-AWS-608: failed (with a reason) and the counts go back
  }
  const days = retentionFor(featureOfKind(r.kind));
  const now = d.now();
  const ttl: Record<string, AttrValue> = days === null ? {} : { ttl: Math.floor(now / 1000) + days * 86400, expiresAt: iso(now + days * 86400_000) };
  const ops: TxOp[] = [{ op: 'Put', table: 'main', cond: { kind: 'notExists' }, label: 'create:ai-out', item: { ...outKey(r.org, r.p, r.kind, r.jobId), entity: 'AI_OUTPUT', schema_version: 1, kind: r.kind, jobId: r.jobId, text: res.text.slice(0, 120_000), model: res.model, usage: res.usage, createdAt: iso(now), ...ttl } }];
  if (res.costMicroUsd) { const u = await r.t.get('main', (await import('./store.ts')).usageKey(r.org, ((j) => String(j.quotaDay))(r.draft.job as Record<string, unknown>))); if (u) ops.push({ op: 'Update', table: 'main', key: { PK: String(u.PK), SK: String(u.SK) }, add: { costMicroUsd: res.costMicroUsd }, cond: { kind: 'exists' }, label: 'state:ai-cost' }); }
  await runTx(r.t, ops);
  return { outcome: 'ok' };
}

export async function finishStep(d: StepDeps, env: MessageEnvelope): Promise<StepOutcome> {
  const r = await resolve(d, env);
  if (!r) return { outcome: 'skip' };
  const key = outKey(r.org, r.p, r.kind, r.jobId);
  const out = await r.t.get('main', key);
  if (!out) return fail(d, r, new ApiError('INTERNAL'));
  const now = d.now();
  const j = r.draft.job as Record<string, unknown>;
  const jobItem = await r.t.get('main', jobKey(r.org, r.p, r.jobId));
  let parsed: Record<string, AttrValue>;
  try { parsed = validateOutput(r.kind, parseModelJson(String(out.text ?? ''))); } catch (e) {
    if (!(e instanceof OutputError)) throw e;
    // the model answered but the answer is unusable: the cost was incurred => NO refund; the raw text is dropped now (not kept until the TTL)
    d.log.warn('ai.invalid_output', { fn: 'ai.finish', kind: r.kind, why: e.field.slice(0, 40) });
    await runTx(r.t, [{ op: 'Delete', table: 'main', key, label: 'state:ai-out' }]);
    return fail(d, r, new ApiError('INTERNAL'), false);
  }
  const ops: TxOp[] = [
    { op: 'Update', table: 'main', key, set: { output: parsed, updatedAt: iso(now) }, remove: ['text'], cond: { kind: 'exists' }, label: 'state:ai-out' },
    draftWriteOp(w(r, d), r.p, r.kind, r.draft, { state: 'ready', answersHash: String(j.inputHash), configHash: configHashOf(r.kind), generated: { jobId: r.jobId, at: iso(now) } as unknown as AttrValue, job: { ...j, state: 'idle', leaseUntil: iso(now) } as unknown as AttrValue }, [...(j.discardEdits === true ? ['edited'] : []), 'lastError'].filter((a) => a in r.draft)),
  ];
  if (jobItem) { const adv = jobAdvanceOp(w(r, d), r.p, jobItem, 'succeeded', { result: { draftKind: r.kind } }); if (adv) ops.push(adv); }
  await runTx(r.t, ops);
  return { outcome: 'ok' };
}

/** Catch target for Step Functions (any step that exhausted its retries) and the internal failure path. */
export async function failStep(d: StepDeps, env: MessageEnvelope, error?: unknown): Promise<StepOutcome> {
  const r = await resolve(d, env);
  if (!r) return { outcome: 'skip' };
  return fail(d, r, error ?? new ApiError('INTERNAL'));
}
async function fail(d: StepDeps, r: Ref, error: unknown, refundCounters?: boolean): Promise<StepOutcome> {
  const paid = !!(await r.t.get('main', outKey(r.org, r.p, r.kind, r.jobId)));
  await releaseReservation({ t: r.t, org: r.org, p: r.p, kind: r.kind, jobId: r.jobId, now: d.now(), requestId: r.requestId, error, refundCounters: refundCounters ?? !paid });
  d.log.warn('ai.job_failed', { fn: 'ai.step', kind: r.kind, errorCode: error instanceof ApiError ? error.code : 'INTERNAL' });
  return { outcome: 'failed', code: error instanceof ApiError ? error.code : 'INTERNAL' };
}
void jobErrorOf;
