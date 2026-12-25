// Lambda entry: realtime-stream (DynamoDB Streams on cms-main AND cms-audit, ReportBatchItemFailures). Handler: realtime-stream.handler.
// Also runs the cms-audit projection (jobs/projection.ts handleAuditStream). Env: MAIN_TABLE AUDIT_TABLE FORM_ACCESS_TABLE BROKER_FUNCTION GLOBAL_ROLE_ARN APPSYNC_EVENTS_HTTP_DOMAIN  (AWS_REGION + role credentials come from the runtime)
import { createLogger } from '../platform/redact.ts';
import { appSyncPublisher } from '../realtime/publisher.ts';
import { handleStream } from '../realtime/stream.ts';
import type { StreamEvent } from '../realtime/stream.ts';
import { handleAuditStream } from '../jobs/projection.ts';
import type { ProjStreamEvent } from '../jobs/projection.ts';
import { handler as projectionHandler } from './projection.ts';
import { dataPorts, sink } from './wiring.ts';

const need = (k: string): string => { const v = process.env[k]; if (!v) throw new Error(`missing env ${k}`); return v; };
let deps: Parameters<typeof handleStream>[0] | undefined;
const realtime = (ev: StreamEvent) => handleStream(deps ??= {
  ports: dataPorts(), tableNames: { main: need('MAIN_TABLE'), audit: need('AUDIT_TABLE') }, log: createLogger(sink, { requestId: 'realtime-stream', fn: 'realtime-stream' }),
  publisher: appSyncPublisher({ httpDomain: need('APPSYNC_EVENTS_HTTP_DOMAIN'), region: need('AWS_REGION'), creds: () => ({ accessKeyId: need('AWS_ACCESS_KEY_ID'), secretAccessKey: need('AWS_SECRET_ACCESS_KEY'), ...(process.env.AWS_SESSION_TOKEN ? { sessionToken: process.env.AWS_SESSION_TOKEN } : {}) }) }),
}, ev);
// cms-audit has 2 readers (audit-detector + this); the AUDIT projection (APPROVAL# -> admin approvals feed) is merged here instead of adding a 3rd. Each part is error-isolated.
const log = createLogger(sink, { requestId: 'realtime-stream', fn: 'realtime-stream' });
export const handler = (ev: StreamEvent) => handleAuditStream({ realtime: (e) => realtime(e as StreamEvent), projection: projectionHandler }, ev as ProjStreamEvent, need('AUDIT_TABLE'), log);
