// Ports U3c handlers need beyond DataPorts. Injected through Services.cms (pipeline.ts). Absent => the route answers 503 FEATURE_OFF (fail closed), never a silent no-op.
import type { MessageEnvelope } from '../../../contracts/index.ts';
import type { CmsTagValue } from './objects.ts';

export interface CmsQueue { send(msg: MessageEnvelope): Promise<void> }

/** Object store scoped to ONE org (credentials = that org's tenant credential). Keys are full object keys built by objects.ts (`t/{org}/...`). */
export interface ObjectStore {
  /** `tagging` = one of the CMS_TAG values only (security L4: never a free string). Only temporary objects carry one (infra lifecycle expires by tag); permanent objects pass none. */
  put(key: string, body: Uint8Array, contentType: string, tagging?: CmsTagValue): Promise<void>;
  get(key: string): Promise<{ body: Uint8Array; contentType?: string } | null>;
  head(key: string): Promise<{ size: number; contentType?: string } | null>;
  delete(key: string): Promise<void>;
  /** Keys under a prefix (first `limit`, no paging: callers delete what they got and list again). Optional: only the studio purge / page delete need it (tenant credential needs s3:ListBucket on the prefix). */
  list?(prefix: string, limit: number): Promise<string[]>;
  /** Content-Type, Content-Length (and x-amz-tagging when `tagging` is given) are part of the signature: the browser must send exactly these; `headers` lists them. */
  presignPut(key: string, o: { contentType: string; contentLength: number; expiresSec: number; tagging?: CmsTagValue }): Promise<{ url: string; headers: Record<string, string> }>;
  /** `contentDisposition` (optional) is signed as ResponseContentDisposition: refine export passes an ASCII `attachment` so the file downloads instead of rendering on the bucket origin. */
  presignGet(key: string, expiresSec: number, o?: { contentDisposition?: string }): Promise<string>;
}

/** Thrown by an ImageProcessor for bytes it will not accept (format / pixels / unreadable). The reason is a short fixed word. */
export class ImageRejected extends Error {
  reason: string;
  constructor(reason: string) { super('image rejected'); this.name = 'ImageRejected'; this.reason = reason; }
}
/**
 * Re-encodes to WebP, strips Exif/GPS/ICC, caps the edge. U3e D1: the image function (sharp only, no Chromium) reads `srcKey` and writes `dstKey` ITSELF with the tenant credential
 * (the API Lambda never carries the bytes). Both keys must lie under `t/{org}/`. Unwired => finalize answers 503 FEATURE_OFF.
 */
export interface ImageProcessor { process(req: { org: string; srcKey: string; dstKey: string }): Promise<{ width: number; height: number; size: number; contentHash: string }> }

export interface CmsServices {
  /** Async work (cms.publishDelivery ...). Optional: when missing, delivery waits for the 15-minute sweep (warn log). */
  queue?: CmsQueue;
  /** Object store for one org. Absent => assets / uploads / layout / dry-run output are FEATURE_OFF (503). */
  objects?: (orgId: string) => ObjectStore;
  images?: ImageProcessor;
}
