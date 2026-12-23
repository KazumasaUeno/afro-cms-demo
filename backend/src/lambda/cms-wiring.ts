// Composition for the CMS Lambdas (api-cms, cms-tick, cms-worker). Untested glue; every decision lives in api/cms/*.
// Env: MAIN_TABLE AUDIT_TABLE FORM_ACCESS_TABLE COUNTER_TABLE BROKER_FUNCTION GLOBAL_ROLE_ARN  CMS_BUCKET  [CMS_WORKER_FUNCTION  (api-cms: async-invokes cms-worker; absent => no queue)]  [AFRO_ORG_ID]
// CmsServices.images: wired only when RENDER_FUNCTION_NAME is set (U3e render Lambda); otherwise 503 FEATURE_OFF (fail closed). No mail: api-cms needs no MAIL_FROM / SIGNUP_URL.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { LambdaClient } from '@aws-sdk/client-lambda';
import { lambdaCmsImages } from '../jobs/render/client.ts';
import { S3Client } from '@aws-sdk/client-s3';
import { createLogger } from '../platform/redact.ts';
import type { Credentials } from '../platform/ports.ts';
import { dynamoCounterStore } from '../api/identity/adapters/counterDynamo.ts';
import { lambdaQueue } from '../api/cms/adapters/lambdaQueue.ts';
import { s3ObjectStore } from '../api/cms/adapters/s3.ts';
import type { CmsServices, ObjectStore } from '../api/cms/services.ts';
import type { AppDeps } from '../api/common/pipeline.ts';
import { HANDLERS } from '../api/handlers.ts';
import { dataPorts, loadTenantCreds, sink } from './wiring.ts';
import { requireEnv as env } from '../platform/env.ts';


/** presigned URLs live 5 min: a credential with less than 7 min left is replaced (the URL must not outlive its signer) */
const cache = new Map<string, { creds: Credentials; store: ObjectStore }>();
export function objectsFor(orgId: string): ObjectStore {
  // the store resolves its credential lazily per call, so the factory itself stays synchronous (handlers call it inline)
  const get = async (): Promise<ObjectStore> => {
    const hit = cache.get(orgId);
    if (hit && hit.creds.expiration > Date.now() + 7 * 60_000) return hit.store;
    const creds = await loadTenantCreds(orgId);
    const client = new S3Client({ region: process.env.AWS_REGION, credentials: { accessKeyId: creds.accessKeyId, secretAccessKey: creds.secretAccessKey, sessionToken: creds.sessionToken } });
    const store = s3ObjectStore(client, env('CMS_BUCKET'));
    cache.set(orgId, { creds, store });
    return store;
  };
  return {
    put: async (k, b, c) => (await get()).put(k, b, c), get: async (k) => (await get()).get(k), head: async (k) => (await get()).head(k), delete: async (k) => (await get()).delete(k),
    presignPut: async (k, o) => (await get()).presignPut(k, o), presignGet: async (k, e) => (await get()).presignGet(k, e),
  };
}

export function cmsServices(withQueue: boolean): CmsServices {
  return { objects: objectsFor, ...(process.env.RENDER_FUNCTION_NAME ? { images: lambdaCmsImages(new LambdaClient({}), process.env.RENDER_FUNCTION_NAME) } : {}), ...(withQueue && process.env.CMS_WORKER_FUNCTION ? { queue: lambdaQueue(new LambdaClient({}), process.env.CMS_WORKER_FUNCTION) } : {}) };
}

export function cmsAppDeps(fn: string): AppDeps {
  const counter = dynamoCounterStore(DynamoDBDocumentClient.from(new DynamoDBClient({})), env('COUNTER_TABLE'));
  return { now: () => Date.now(), log: (requestId) => createLogger(sink, { requestId, fn }), ports: dataPorts(), counter, handlers: HANDLERS, services: { cms: cmsServices(true), ...(process.env.AFRO_ORG_ID ? { afroOrgId: process.env.AFRO_ORG_ID } : {}) } };
}
