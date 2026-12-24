// Lambda entry: image (sharp only, arm64 zip, NO Chromium layer). Handler: image.handler. Env: BROKER_FUNCTION (invoke the sts-broker), CMS_BUCKET, MAIN_TABLE not needed.
// IAM: lambda:InvokeFunction on the sts-broker + CloudWatch Logs ONLY. No S3 / DynamoDB / KMS grant of its own: every object access uses the brokered TENANT credential of the event's org.
// Callers: api-cms (assets:finalize) via IMAGE_FUNCTION_NAME. Memory 1024 MB / timeout 30 s are enough (5 MiB input cap, 40 Mpx).
import { createLogger } from '../platform/redact.ts';
import { handleImage, handleShrink, handleStudioImage } from '../jobs/render/imageFn.ts';
import { createSharpProcessor } from '../jobs/render/images.ts';
import { imageObjectsFor } from './tenant-store.ts';

let images: ReturnType<typeof createSharpProcessor> | undefined;
export const handler = (ev: unknown) => {
  const objectsFor = imageObjectsFor(); // fresh credential cache per invocation (SEC-M3)
  const log = createLogger((l) => console.log(l), { requestId: 'image', fn: 'image' });
  const deps = { images: () => (images ??= createSharpProcessor()), store: objectsFor, log: (code: string, f?: Record<string, unknown>) => log.warn('image.failed', { code, ...f }) };
  const op = ev && typeof ev === 'object' ? (ev as { op?: unknown }).op : undefined;
  if (op === 'image.studio') return handleStudioImage(ev, deps);
  if (op === 'image.shrink') return handleShrink(ev, deps);
  return handleImage(ev, deps);
};
