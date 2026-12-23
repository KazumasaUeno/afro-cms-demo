// Lambda entry: realtime-stream (DynamoDB Streams on cms-main AND cms-audit, ReportBatchItemFailures). Handler: realtime-stream.handler.
// Env: MAIN_TABLE AUDIT_TABLE FORM_ACCESS_TABLE BROKER_FUNCTION GLOBAL_ROLE_ARN APPSYNC_EVENTS_HTTP_DOMAIN  (AWS_REGION + role credentials come from the runtime)
import { createLogger } from '../platform/redact.ts';
import { appSyncPublisher } from '../realtime/publisher.ts';
import { handleStream } from '../realtime/stream.ts';
import type { StreamEvent } from '../realtime/stream.ts';
import { dataPorts, sink } from './wiring.ts';

const need = (k: string): string => { const v = process.env[k]; if (!v) throw new Error(`missing env ${k}`); return v; };
let deps: Parameters<typeof handleStream>[0] | undefined;
export const handler = (ev: StreamEvent) => handleStream(deps ??= {
  ports: dataPorts(), tableNames: { main: need('MAIN_TABLE'), audit: need('AUDIT_TABLE') }, log: createLogger(sink, { requestId: 'realtime-stream', fn: 'realtime-stream' }),
  publisher: appSyncPublisher({ httpDomain: need('APPSYNC_EVENTS_HTTP_DOMAIN'), region: need('AWS_REGION'), creds: () => ({ accessKeyId: need('AWS_ACCESS_KEY_ID'), secretAccessKey: need('AWS_SECRET_ACCESS_KEY'), ...(process.env.AWS_SESSION_TOKEN ? { sessionToken: process.env.AWS_SESSION_TOKEN } : {}) }) }),
}, ev);
