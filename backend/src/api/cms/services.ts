// Ports U3c handlers need beyond DataPorts. Injected through Services.cms (pipeline.ts). Absent => the route answers 503 FEATURE_OFF (fail closed), never a silent no-op.
import type { MessageEnvelope } from '../../../contracts/index.ts';

export interface CmsQueue { send(msg: MessageEnvelope): Promise<void> }

/** Object store scoped to ONE org (credentials = that org's tenant credential). Keys are full object keys built by objects.ts (`t/{org}/...`). */
export interface ObjectStore {
  /** `tagging` = S3 object tag string (e.g. `cms-kind=dryrun`). Only temporary objects carry one (infra lifecycle expires by tag); permanent objects pass none. */
  put(key: string, body: Uint8Array, contentType: string, tagging?: string): Promise<void>;
  get(key: string): Promise<{ body: Uint8Array; contentType?: string } | null>;
  head(key: string): Promise<{ size: number; contentType?: string } | null>;
  delete(key: string): Promise<void>;
  /** Content-Type, Content-Length (and x-amz-tagging when `tagging` is given) are part of the signature: the browser must send exactly these; `headers` lists them. */
  presignPut(key: string, o: { contentType: string; contentLength: number; expiresSec: number; tagging?: string }): Promise<{ url: string; headers: Record<string, string> }>;
  presignGet(key: string, expiresSec: number): Promise<string>;
}

/** Thrown by an ImageProcessor for bytes it will not accept (format / pixels / unreadable). The reason is a short fixed word. */
export class ImageRejected extends Error {
  reason: string;
  constructor(reason: string) { super('image rejected'); this.name = 'ImageRejected'; this.reason = reason; }
}
/** Re-encodes to WebP, strips Exif/GPS/ICC, caps the edge. Real implementation (sharp) is decided in U3e; unwired => finalize answers 503 FEATURE_OFF. */
export interface ImageProcessor { process(bytes: Uint8Array): Promise<{ bytes: Uint8Array; width: number; height: number }> }

export interface CmsServices {
  /** Async work (cms.publishDelivery ...). Optional: when missing, delivery waits for the 15-minute sweep (warn log). */
  queue?: CmsQueue;
  /** Object store for one org. Absent => assets / uploads / layout / dry-run output are FEATURE_OFF (503). */
  objects?: (orgId: string) => ObjectStore;
  images?: ImageProcessor;
}
