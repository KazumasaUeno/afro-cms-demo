// Lambda entry: cms-worker. Triggered by SQS (Records) or by an async Lambda invoke ({messages}). Handler: cms-worker.handler. Env: see cms-wiring.ts.
// SQS: returns batchItemFailures (enable ReportBatchItemFailures). Direct invoke: throws when a message failed so Lambda's async retry runs it again (delivery is idempotent).
import { createLogger } from '../platform/redact.ts';
import { handleWorkerEvent } from '../api/cms/worker.ts';
import type { WorkerEvent } from '../api/cms/worker.ts';
import { objectsFor } from './tenant-store.ts';
import { dataPorts, sink } from './wiring.ts';
export const handler = async (ev: WorkerEvent) => {
  const r = await handleWorkerEvent({ ports: dataPorts(), objects: objectsFor, now: Date.now, log: createLogger(sink, { requestId: 'cms-worker', fn: 'cms-worker' }) }, ev);
  if (ev.Records) return { batchItemFailures: r.failed.map((itemIdentifier) => ({ itemIdentifier })) };
  if (r.failed.length) throw new Error('cms-worker: messages failed');
  return { ok: true };
};
