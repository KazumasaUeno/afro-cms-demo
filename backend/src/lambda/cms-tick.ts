// Lambda entry: cms-tick (EventBridge Scheduler, every 15 min). Handler: cms-tick.handler. Global + tenant credentials. Env: see cms-wiring.ts (no CMS_WORKER_FUNCTION needed).
import { createLogger } from '../platform/redact.ts';
import { runTick } from '../api/cms/tick.ts';
import { objectsFor } from './tenant-store.ts';
import { dataPorts, sink } from './wiring.ts';
export const handler = () => runTick({ ports: dataPorts(), objects: objectsFor, now: Date.now, log: createLogger(sink, { requestId: 'cms-tick', fn: 'cms-tick' }) });
