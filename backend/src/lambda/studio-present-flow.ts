// Wires the studio / present runtimes in api-identity (the /v1/{proxy+} Lambda: studio-ai, design:submitStudio and /present/* are NOT in infra CMS_ROUTES, so they land here).
// Least privilege: only the Step Functions StartExecution of each flow (STUDIO_FLOW_ARN / PRESENT_FLOW_ARN) and the tenant-credential ObjectStore (needs CMS_BUCKET + BROKER_FUNCTION; S3 access stays the tenant credential).
// NO generator / images / render client here: without a generator the start routes answer 503 FEATURE_OFF; model calls and the image/render invokes belong to the workers. Unset keys => that runtime stays unwired (fail closed).
import { SFNClient } from '@aws-sdk/client-sfn';
import { sfnQueue } from '../jobs/diagnosis/adapters/sfnQueue.ts';
import { configureStudioRuntime, parseStudioMode } from '../jobs/studio/runtime.ts';
import { configurePresentRuntime, parsePresentMode } from '../jobs/present/runtime.ts';
import { objectsFor } from './tenant-store.ts';

export function wireStudioPresent(env: Record<string, string | undefined> = process.env): { studio: boolean; present: boolean } {
  const objects = env.CMS_BUCKET && env.BROKER_FUNCTION ? { objects: objectsFor } : {};
  const sfn = (arn: string) => sfnQueue(new SFNClient({}), arn);
  configureStudioRuntime({ mode: parseStudioMode(env.STUDIO_AI_MODE), ...objects, ...(env.STUDIO_FLOW_ARN ? { flow: sfn(env.STUDIO_FLOW_ARN) } : {}) });
  configurePresentRuntime({ mode: parsePresentMode(env.PRESENT_AI_MODE), ...objects, ...(env.PRESENT_FLOW_ARN ? { flow: sfn(env.PRESENT_FLOW_ARN) } : {}) });
  return { studio: !!env.STUDIO_FLOW_ARN, present: !!env.PRESENT_FLOW_ARN };
}
