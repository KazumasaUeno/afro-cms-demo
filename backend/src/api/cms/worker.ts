// U3c worker: consumes message kind cms.publishDelivery. Payload {projectId, jobId} = deliver one job; {tickRun:true, runId, projectId?, redeliverAll} = admin tick.run.
// Input is an SQS event (Records[].body = JSON envelope) or a direct Lambda Event invoke ({messages:[envelope]}); the Lambda-invoke queue adapter uses the latter.
import { ORG_ID_RE } from '../../platform/keys.ts';
import type { Logger } from '../../platform/redact.ts';
import type { DataPorts } from '../common/data.ts';
import { ID_RE } from './common.ts';
import { JOB_ID_RE, runDeliver } from './delivery.ts';
import type { ObjectStore } from './services.ts';
import { runTick } from './tick.ts';

export interface WorkerDeps { ports: DataPorts; objects?: (orgId: string) => ObjectStore; now(): number; log: Logger }
export type WorkerEvent = { Records?: { messageId?: string; body?: string }[]; messages?: unknown[] };

/** Returns the ids (messageId / index) of the messages that failed, for SQS partial batch response. Malformed messages are logged and DROPPED (a retry cannot fix them). */
export async function handleWorkerEvent(d: WorkerDeps, ev: WorkerEvent): Promise<{ failed: string[] }> {
  const items: { id: string; msg: unknown }[] = [];
  for (const [i, r] of (ev.Records ?? []).entries()) { try { items.push({ id: r.messageId ?? String(i), msg: JSON.parse(r.body ?? '') }); } catch { d.log.warn('cms.worker.bad-body', {}); } }
  for (const [i, m] of (ev.messages ?? []).entries()) items.push({ id: String(i), msg: m });
  const failed: string[] = [];
  for (const { id, msg } of items) {
    try { await handleOne(d, msg); } catch (e) { d.log.error('cms.worker.failed', { errorCode: (e as { code?: string }).code ?? 'unknown' }); failed.push(id); }
  }
  return { failed };
}

async function handleOne(d: WorkerDeps, msg: unknown): Promise<void> {
  const m = msg as { v?: unknown; kind?: unknown; orgId?: unknown; payload?: Record<string, unknown> } | null;
  if (!m || m.v !== 1 || m.kind !== 'cms.publishDelivery' || !m.payload || typeof m.payload !== 'object') { d.log.warn('cms.worker.bad-message', {}); return; }
  const pl = m.payload;
  const org = typeof m.orgId === 'string' && ORG_ID_RE.test(m.orgId) ? m.orgId : undefined;
  if (pl.tickRun === true) {
    if (m.orgId !== undefined && !org) { d.log.warn('cms.worker.bad-message', {}); return; }
    const p = typeof pl.projectId === 'string' && ID_RE.test(pl.projectId) ? pl.projectId : undefined;
    await runTick({ ports: d.ports, ...(d.objects ? { objects: d.objects } : {}), now: d.now, log: d.log }, { ...(org ? { orgId: org } : {}), ...(p ? { projectId: p } : {}), redeliverAll: pl.redeliverAll === true });
    return;
  }
  const p = pl.projectId, jobId = pl.jobId;
  if (!org || typeof p !== 'string' || !ID_RE.test(p) || typeof jobId !== 'string' || !JOB_ID_RE.test(jobId)) { d.log.warn('cms.worker.bad-message', {}); return; }
  await runDeliver({ t: d.ports.tenant(org), store: d.objects?.(org), org, p, now: d.now, log: d.log }, jobId);
}
