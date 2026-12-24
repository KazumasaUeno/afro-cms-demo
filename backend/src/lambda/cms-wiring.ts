// Composition for the CMS Lambdas (api-cms, cms-tick, cms-worker). Untested glue; every decision lives in api/cms/*.
// Env: MAIN_TABLE AUDIT_TABLE FORM_ACCESS_TABLE COUNTER_TABLE BROKER_FUNCTION GLOBAL_ROLE_ARN  CMS_BUCKET  [CMS_WORKER_FUNCTION  (api-cms: async-invokes cms-worker; absent => no queue)]  [AFRO_ORG_ID]  [IMAGE_FUNCTION_NAME]  [STUDIO_HTML_IO STUDIO_AI_MODE: refine export/import, off by default]
// CmsServices.images: wired only when IMAGE_FUNCTION_NAME is set (U3e image function (sharp only)); otherwise 503 FEATURE_OFF (fail closed). No mail: api-cms needs no MAIL_FROM / SIGNUP_URL.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { LambdaClient } from '@aws-sdk/client-lambda';
import { lambdaCmsImages } from '../jobs/render/client.ts';
import { createLogger } from '../platform/redact.ts';
import { dynamoCounterStore } from '../api/identity/adapters/counterDynamo.ts';
import { lambdaQueue } from '../api/cms/adapters/lambdaQueue.ts';
import type { CmsServices } from '../api/cms/services.ts';
import type { AppDeps } from '../api/common/pipeline.ts';
import { HANDLERS } from '../api/handlers.ts';
import { dataPorts, sink } from './wiring.ts';
import { objectsFor, refineServices } from './tenant-store.ts';
import { requireEnv as env } from '../platform/env.ts';


export function cmsServices(withQueue: boolean): CmsServices {
  return { objects: objectsFor, ...(process.env.IMAGE_FUNCTION_NAME ? { images: lambdaCmsImages(new LambdaClient({}), process.env.IMAGE_FUNCTION_NAME) } : {}), ...(withQueue && process.env.CMS_WORKER_FUNCTION ? { queue: lambdaQueue(new LambdaClient({}), process.env.CMS_WORKER_FUNCTION) } : {}) };
}

export function cmsAppDeps(fn: string): AppDeps {
  const counter = dynamoCounterStore(DynamoDBDocumentClient.from(new DynamoDBClient({})), env('COUNTER_TABLE'));
  return { now: () => Date.now(), log: (requestId) => createLogger(sink, { requestId, fn }), ports: dataPorts(), counter, handlers: HANDLERS, services: { cms: cmsServices(true), refine: refineServices(), ...(process.env.AFRO_ORG_ID ? { afroOrgId: process.env.AFRO_ORG_ID } : {}) } };
}
