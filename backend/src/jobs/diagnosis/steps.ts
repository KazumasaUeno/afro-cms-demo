// Diagnosis worker steps (queue/Step-Functions ready: start -> run -> [pdf for the automatic flow]; `fail` is the Catch target). Each step is idempotent; state lives in the DB.
// Refund rule: nothing is saved yet (fetch failed, preconditions changed, unwired) => the per-cycle count goes back. No AI is called by this unit (Q-AWS-007), so there is no paid output.
import { ApiError } from '../../platform/errors.ts';
import { ORG_ID_RE, PROJECT_ID_RE } from '../../platform/keys.ts';
import { runTx } from '../../platform/tx.ts';
import type { AttrValue, Item, TxOp } from '../../platform/ports.ts';
import type { DataPort, DataPorts } from '../../api/common/data.ts';
import type { Logger } from '../../platform/redact.ts';
import { META, metaGuard } from '../../api/project/common.ts';
import { K as CK } from '../../api/cms/common.ts';
import { versionedCreate, versionedUpdate } from '../../platform/versioned.ts';
import type { MessageEnvelope } from '../../../contracts/index.ts';
import { AI_LEASE } from '../ai/limits.ts';
import { aiRuntime } from '../ai/runtime.ts';
import { draftKey, draftWriteOp, iso, jobAdvanceOp, jobKey } from '../ai/store.ts';
import { AUTO_MAX_FAILURES, applyDiagnosisSaved, basicDiagnosisAttrs, diagKey, dueAfterSave, dueItemOp, dueKey } from './model.ts';
import { DIAG_DRAFT, siteUrlOf } from './reserve.ts';
import type { OpLike } from './due.ts';

export interface StepDeps { ports: DataPorts; now(): number; log: Logger }
export type StepOutcome = { outcome: 'ok' | 'skip' | 'failed'; code?: string };
interface Ref { t: DataPort; org: string; p: string; jobId: string; draft: Item; job: Record<string, unknown>; requestId: string }
const w = (r: Ref, d: StepDeps) => ({ orgId: r.org, actorSub: 'system', now: d.now() });
const errCode = (e: unknown): string => (e instanceof ApiError ? e.code : 'INTERNAL');

async function resolve(d: StepDeps, env: MessageEnvelope): Promise<Ref | null> {
  const pl = env.payload as { jobId?: unknown; projectId?: unknown };
  if (!env.orgId || !ORG_ID_RE.test(env.orgId) || typeof pl.jobId !== 'string' || !/^j[0-9a-f]{30}$/.test(pl.jobId) || typeof pl.projectId !== 'string' || !PROJECT_ID_RE.test(pl.projectId)) throw new ApiError('VALIDATION_FAILED');
  const t = d.ports.tenant(env.orgId);
  const draft = await t.get('main', draftKey(env.orgId, pl.projectId, DIAG_DRAFT));
  const job = (draft?.job ?? {}) as Record<string, unknown>;
  if (!draft || job.jobId !== pl.jobId || job.state !== 'running') { d.log.warn('diagnosis.step_stale', { fn: 'diagnosis.step' }); return null; } // finished / superseded: a replayed step does nothing
  return { t, org: env.orgId, p: pl.projectId, jobId: pl.jobId, draft, job, requestId: env.requestId };
}

/** Free the lease, give the per-cycle count back, fail the JOB. Automatic runs also count the failure on DIAGDUE (3 => paused + AFRO told). false = nothing to release (replay). */
export async function releaseDiagnosis(d: StepDeps, a: { t: DataPort; org: string; p: string; jobId: string; requestId: string; error: unknown; code?: string }): Promise<boolean> {
  const now = d.now();
  const wc = { orgId: a.org, actorSub: 'system', now };
  const [draft, jobItem, due] = await Promise.all([a.t.get('main', draftKey(a.org, a.p, DIAG_DRAFT)), a.t.get('main', jobKey(a.org, a.p, a.jobId)), a.t.get('main', dueKey(a.org, a.p))]);
  const j = (draft?.job ?? {}) as Record<string, unknown>;
  if (!draft || j.jobId !== a.jobId || j.state !== 'running') return false;
  const q = (draft.quota && typeof draft.quota === 'object' ? draft.quota : {}) as Record<string, unknown>;
  const code = a.code ?? errCode(a.error);
  const ops: TxOp[] = [draftWriteOp(wc, a.p, DIAG_DRAFT, draft, {
    job: { ...j, state: 'idle', leaseUntil: iso(now) } as unknown as AttrValue,
    quota: { cycle: (q.cycle ?? j.cycle ?? 0) as number, cycleCount: Math.max(0, Number(q.cycleCount ?? 0) - 1) },
    lastError: { code, at: iso(now), jobId: a.jobId },
  })];
  if (jobItem) { const adv = jobAdvanceOp(wc, a.p, jobItem, 'failed', { error: { code: errCode(a.error), message: code, requestId: a.requestId } }); if (adv) ops.push(adv); }
  let failures = 0;
  if (j.auto === true && due) {
    failures = Number(due.failures ?? 0) + 1;
    ops.push({ op: 'Update', table: 'main', key: dueKey(a.org, a.p), set: { failures, updatedAt: iso(now), ...(failures >= AUTO_MAX_FAILURES ? { paused: true, GSI1SK: `PAUSED#${String(due?.dueYmd ?? '')}#${a.p}` } : {}) }, cond: { kind: 'exists' }, label: 'state:diag-due' });
  }
  await runTx(a.t, ops);
  d.log.warn('diagnosis.job_failed', { fn: 'diagnosis.step', errorCode: code.slice(0, 40), auto: j.auto === true });
  if (failures === AUTO_MAX_FAILURES) await notify(d, () => aiRuntime().notifier?.diagnosisFailing({ orgId: a.org, projectId: a.p, failures }));
  return true;
}
/** Notification failures never reach the flow (E-09): warn only. */
async function notify(d: StepDeps, f: () => Promise<void> | undefined): Promise<boolean> {
  try { await f(); return true; } catch { d.log.warn('diagnosis.notify_failed', { fn: 'diagnosis.notify' }); return false; }
}

export async function startStep(d: StepDeps, env: MessageEnvelope): Promise<StepOutcome> {
  const r = await resolve(d, env);
  if (!r) return { outcome: 'skip' };
  if (!aiRuntime().site) { await releaseDiagnosis(d, { ...r, error: new ApiError('UNAVAILABLE', { reason: 'FEATURE_OFF' }) }); return { outcome: 'failed', code: 'UNAVAILABLE' }; }
  if (Date.parse(String(r.job.leaseUntil)) <= d.now()) { await releaseDiagnosis(d, { ...r, error: new ApiError('UNAVAILABLE'), code: 'diag-lease-expired' }); return { outcome: 'failed', code: 'UNAVAILABLE' }; }
  const jobItem = await r.t.get('main', jobKey(r.org, r.p, r.jobId));
  const ops: TxOp[] = [];
  if (jobItem) { const adv = jobAdvanceOp(w(r, d), r.p, jobItem, 'running'); if (adv) ops.push(adv); }
  ops.push(draftWriteOp(w(r, d), r.p, DIAG_DRAFT, r.draft, { job: { ...r.job, leaseUntil: iso(d.now() + AI_LEASE.workerSeconds * 1000) } as unknown as AttrValue }));
  await runTx(r.t, ops);
  return { outcome: 'ok' };
}

/** Collect + basic checks + save (DIAG item, operation.diagnosis on META, job done, next DIAGDUE) in ONE Tx. A META change between read and Tx => re-read (3 tries). */
export async function runStep(d: StepDeps, env: MessageEnvelope): Promise<StepOutcome> {
  const r0 = await resolve(d, env);
  if (!r0) return { outcome: 'skip' };
  const site = aiRuntime().site;
  if (!site) return fail(d, r0, new ApiError('UNAVAILABLE', { reason: 'FEATURE_OFF' }));
  const [meta0, target] = await Promise.all([r0.t.get('main', META(r0.org, r0.p)), r0.t.get('main', CK.target(r0.org, r0.p))]);
  if (!meta0 || meta0.archived === true || !meta0.operation || typeof meta0.operation !== 'object') return fail(d, r0, new ApiError('CONFLICT'), 'diag-precondition-changed');
  const siteUrl = siteUrlOf(meta0, target);
  const col = siteUrl ? await site.collect(siteUrl).catch(() => ({ ok: false as const, code: 'site-fetch' })) : { ok: false as const, code: 'site-no-url' };
  if (!col.ok) return fail(d, r0, new ApiError('UNAVAILABLE'), col.code); // nothing saved => the count goes back (AC-I06)
  const cycle = Number(r0.job.cycle), seq = Number(r0.job.seq);
  const id = `d${cycle}-${seq}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = attempt === 0 ? r0 : await resolve(d, env);
    if (!r) return { outcome: 'skip' };
    const [meta, exists] = await Promise.all([r.t.get('main', META(r.org, r.p)), r.t.get('main', diagKey(r.org, r.p, id))]);
    if (!meta || meta.archived === true || !meta.operation) return fail(d, r, new ApiError('CONFLICT'), 'diag-precondition-changed');
    if (exists) { d.log.warn('diagnosis.duplicate_id', { fn: 'diagnosis.run' }); return fail(d, r, new ApiError('CONFLICT'), 'diag-duplicate-id'); }
    const now = d.now();
    const wc = w(r, d);
    const byName = typeof r.job.byName === 'string' ? r.job.byName : r.job.auto === true ? 'auto' : ''; // stored at request time (a tenant credential cannot read USER#)
    const op = applyDiagnosisSaved(meta.operation as Record<string, unknown>, { cycle, id, at: iso(now) });
    const due = dueAfterSave(op as OpLike, now);
    const jobItem = await r.t.get('main', jobKey(r.org, r.p, r.jobId));
    const ops: TxOp[] = [
      versionedCreate({ credential: 'tenant', ...wc, actorSub: String(r.job.by ?? 'system') }, { table: 'main', key: diagKey(r.org, r.p, id), attrs: { ...basicDiagnosisAttrs({ cycle, seq, byUid: String(r.job.by ?? ''), byName, targetUrls: col.targetUrls, checks: col.checks }) as unknown as Record<string, AttrValue>, auto: r.job.auto === true }, what: 'diagnosis' }),
      { op: 'Update', table: 'main', key: META(r.org, r.p), set: { operation: op as unknown as AttrValue, updatedAt: iso(now), updatedBy: 'system' }, add: { metaRev: 1 }, cond: metaGuard({ meta } as never), label: 'state:diag-operation' },
      draftWriteOp(wc, r.p, DIAG_DRAFT, r.draft, { state: 'ready', job: { ...r.job, state: 'idle', leaseUntil: iso(now) } as unknown as AttrValue }, ['lastError'].filter((a) => a in r.draft)),
    ];
    if (due) ops.push(dueItemOp(r.org, r.p, due, iso(now)));
    if (jobItem) { const adv = jobAdvanceOp(wc, r.p, jobItem, 'succeeded', { result: { diagnosisId: id } }); if (adv) ops.push(adv); }
    try { await runTx(r.t, ops); } catch (e) {
      if (e instanceof ApiError && (e.code === 'CONFLICT' || e.code === 'VERSION_CONFLICT') && attempt < 2) { d.log.warn('diagnosis.run_retry', { fn: 'diagnosis.run', attempt }); continue; }
      throw e;
    }
    d.log.info('diagnosis.saved', { fn: 'diagnosis.run', cycle, seq, checks: col.checks.length, auto: r.job.auto === true });
    if (r.job.auto !== true) await notify(d, () => aiRuntime().notifier?.diagnosisCreated({ orgId: r.org, projectId: r.p, diagnosisId: id }));
    return { outcome: 'ok' };
  }
  return fail(d, r0, new ApiError('CONFLICT'), 'diag-conflict');
}

/** Automatic flow, 3rd step: PDF of the saved diagnosis -> S3 (port) -> DIAG.pdf, then the AFRO notification. Unwired ports / a failure are recorded on the diagnosis (warn), never thrown (the diagnosis itself is saved). */
export async function pdfStep(d: StepDeps, env: MessageEnvelope): Promise<StepOutcome> {
  const pl = env.payload as { projectId?: unknown; diagnosisId?: unknown };
  if (!env.orgId || !ORG_ID_RE.test(env.orgId) || typeof pl.projectId !== 'string' || !PROJECT_ID_RE.test(pl.projectId) || typeof pl.diagnosisId !== 'string' || !/^d\d{1,3}-\d{1,2}$/.test(pl.diagnosisId)) throw new ApiError('VALIDATION_FAILED');
  const t = d.ports.tenant(env.orgId);
  const dg = await t.get('main', diagKey(env.orgId, pl.projectId, pl.diagnosisId));
  if (!dg) return { outcome: 'skip' };
  if (dg.pdf) return { outcome: 'skip' }; // replay
  const rt = aiRuntime();
  const record = async (set: Record<string, AttrValue>): Promise<void> => runTx(t, [versionedUpdate({ credential: 'tenant', orgId: env.orgId as string, actorSub: 'system', now: d.now() }, { table: 'main', key: diagKey(env.orgId as string, pl.projectId as string, pl.diagnosisId as string), expectedVersion: Number(dg.ver ?? 1), set, what: 'diagnosis' })]);
  if (!rt.pdf || !rt.docs) { d.log.warn('diagnosis.pdf_unwired', { fn: 'diagnosis.pdf' }); await record({ pdfError: 'unwired' }); return { outcome: 'failed', code: 'UNAVAILABLE' }; }
  try {
    const bytes = await rt.pdf.render({ title: String(dg.diagnosisId), cycle: Number(dg.cycle), seq: Number(dg.seq), checks: (dg.checks ?? []) as never, basic: (dg.basic ?? { passed: 0, total: 0 }) as never });
    const stored = await rt.docs.putPdf({ orgId: env.orgId, projectId: pl.projectId, name: `diagnosis-${pl.diagnosisId}.pdf`, bytes });
    await record({ pdf: { objectKey: stored.objectKey, at: iso(d.now()) } });
  } catch (e) {
    d.log.warn('diagnosis.pdf_failed', { fn: 'diagnosis.pdf', errorCode: errCode(e) });
    await record({ pdfError: 'failed' }).catch(() => d.log.error('diagnosis.pdf_record_failed', { fn: 'diagnosis.pdf' }));
    return { outcome: 'failed', code: errCode(e) };
  }
  await notify(d, () => rt.notifier?.diagnosisCreated({ orgId: env.orgId as string, projectId: pl.projectId as string, diagnosisId: pl.diagnosisId as string }));
  return { outcome: 'ok' };
}

export async function failStep(d: StepDeps, env: MessageEnvelope, error?: unknown): Promise<StepOutcome> {
  const r = await resolve(d, env);
  if (!r) return { outcome: 'skip' };
  return fail(d, r, error ?? new ApiError('INTERNAL'));
}
async function fail(d: StepDeps, r: Ref, error: unknown, code?: string): Promise<StepOutcome> {
  await releaseDiagnosis(d, { t: r.t, org: r.org, p: r.p, jobId: r.jobId, requestId: r.requestId, error, ...(code ? { code } : {}) });
  return { outcome: 'failed', code: code ?? errCode(error) };
}
