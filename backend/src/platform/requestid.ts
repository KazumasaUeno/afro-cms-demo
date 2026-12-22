import { randomUUID } from 'node:crypto';
import { REQUEST_ID_QUEUE_ATTRIBUTE } from '../../contracts/index.ts';

const SAFE = /^[A-Za-z0-9_.:-]{8,128}$/;
/** Accept an incoming request id only if it is a safe token (no log injection); otherwise mint one. */
export function resolveRequestId(incoming: string | undefined | null): string {
  return incoming && SAFE.test(incoming) ? incoming : randomUUID();
}

/** SQS MessageAttributes carrying the request id (REQ: Request ID must reach the queue consumer). */
export function sqsRequestIdAttribute(requestId: string): Record<string, { DataType: 'String'; StringValue: string }> {
  return { [REQUEST_ID_QUEUE_ATTRIBUTE]: { DataType: 'String', StringValue: requestId } };
}
export function requestIdFromSqs(attrs: Record<string, { stringValue?: string }> | undefined): string {
  return resolveRequestId(attrs?.[REQUEST_ID_QUEUE_ATTRIBUTE]?.stringValue);
}

/** Server mints the request id (used for logs and STS session names). A client-supplied X-Request-Id is kept only as a separate field. */
export function newRequestContext(clientHeader: string | undefined | null): { requestId: string; clientRequestId?: string } {
  const ctx: { requestId: string; clientRequestId?: string } = { requestId: randomUUID() };
  if (clientHeader && SAFE.test(clientHeader)) ctx.clientRequestId = clientHeader;
  return ctx;
}
