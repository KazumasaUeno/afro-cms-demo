// Lambda entry: sweep (EventBridge Scheduler, hourly). Handler: sweep.handler. Global + tenant credentials (META existence check). Env: dataPorts
import { createLogger } from '../platform/redact.ts';
import { projectReservationSweep } from '../api/identity/handlers/projects.ts';
import { dataPorts, sink } from './wiring.ts';
export const handler = () => projectReservationSweep({ ports: dataPorts(), now: Date.now, log: createLogger(sink, { requestId: 'sweep', fn: 'sweep' }) });
