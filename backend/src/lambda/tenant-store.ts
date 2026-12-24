// Per-org S3 ObjectStore with the TENANT credential (via the sts-broker). Shared by api-cms / api-admin and the image function. Credential refreshed when < 7 min remain (presigned URLs live 5 min).
import { S3Client } from '@aws-sdk/client-s3';
import type { Credentials } from '../platform/ports.ts';
import { s3ObjectStore } from '../api/cms/adapters/s3.ts';
import type { ObjectStore } from '../api/cms/services.ts';
import { requireEnv as env } from '../platform/env.ts';
import { loadTenantCreds } from './wiring.ts';
import { modeOf } from '../api/project/refine.ts';
import type { RefineServices } from '../api/project/refine.ts';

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
    put: async (k, b, c, t) => (await get()).put(k, b, c, t), get: async (k) => (await get()).get(k), head: async (k) => (await get()).head(k), delete: async (k) => (await get()).delete(k),
    presignPut: async (k, o) => (await get()).presignPut(k, o), presignGet: async (k, e) => (await get()).presignGet(k, e),
  };
}

/** Services.refine (design refine export / import). Flags are read per call: STUDIO_HTML_IO and STUDIO_AI_MODE (off | internal | on; anything else = off). Needs CMS_BUCKET + BROKER_FUNCTION. */
export const refineServices = (): RefineServices => ({ objects: objectsFor, flags: () => ({ htmlIo: modeOf(process.env.STUDIO_HTML_IO), studioMode: modeOf(process.env.STUDIO_AI_MODE) }) });
