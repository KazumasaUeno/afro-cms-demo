// Ports U3c handlers need beyond DataPorts. Injected through Services.cms (pipeline.ts). Absent => the route answers 503 FEATURE_OFF (fail closed), never a silent no-op.
import type { MessageEnvelope } from '../../../contracts/index.ts';

export interface CmsQueue { send(msg: MessageEnvelope): Promise<void> }
export interface CmsServices {
  /** SQS (cms.publishDelivery ...). Optional: when missing, delivery waits for the 15-minute sweep (warn log). */
  queue?: CmsQueue;
}
