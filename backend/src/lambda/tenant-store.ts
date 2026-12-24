// Per-org S3 ObjectStore with the TENANT credential (via the sts-broker). Shared by api-cms / api-admin and the image function. Credential refreshed when < 7 min remain (presigned URLs live 5 min).
import { S3Client } from '@aws-sdk/client-s3';
import type { Credentials } from '../platform/ports.ts';
import { s3ObjectStore } from '../api/cms/adapters/s3.ts';
import type { ObjectStore } from '../api/cms/services.ts';
import { requireEnv as env } from '../platform/env.ts';
import { loadTenantCreds } from './wiring.ts';
import { modeOf } from '../api/project/refine.ts';
import type { RefineServices } from '../api/project/refine.ts';

type CredLoader = (orgId: string) => Promise<Credentials>;
const cache = new Map<string, { creds: Credentials; store: ObjectStore }>();
function makeObjectsFor(cache: Map<string, { creds: Credentials; store: ObjectStore }>, loadCreds: CredLoader): (orgId: string) => ObjectStore {
  return (orgId) => build(orgId, cache, loadCreds);
}
/** Image function (SEC-M3): it decodes untrusted uploads, so NO tenant credential may outlive one invocation (a warm container must never hold several orgs' credentials). Call once per invocation. */
export const imageObjectsFor = (loadCreds: CredLoader = loadTenantCreds): ((orgId: string) => ObjectStore) => makeObjectsFor(new Map(), loadCreds);
export const objectsFor = (orgId: string): ObjectStore => build(orgId, cache, loadTenantCreds);
function build(orgId: string, cache: Map<string, { creds: Credentials; store: ObjectStore }>, loadCreds: CredLoader): ObjectStore {
  // the store resolves its credential lazily per call, so the factory itself stays synchronous (handlers call it inline)
  const get = async (): Promise<ObjectStore> => {
    const hit = cache.get(orgId);
    if (hit && hit.creds.expiration > Date.now() + 7 * 60_000) return hit.store;
    const creds = await loadCreds(orgId);
    const client = new S3Client({ region: process.env.AWS_REGION, credentials: { accessKeyId: creds.accessKeyId, secretAccessKey: creds.secretAccessKey, sessionToken: creds.sessionToken } });
    const store = s3ObjectStore(client, env('CMS_BUCKET'));
    cache.set(orgId, { creds, store });
    return store;
  };
  return {
    put: async (k, b, c, t) => (await get()).put(k, b, c, t), get: async (k) => (await get()).get(k), head: async (k) => (await get()).head(k), delete: async (k) => (await get()).delete(k),
    presignPut: async (k, o) => (await get()).presignPut(k, o), presignGet: async (k, e, o) => (await get()).presignGet(k, e, o),
  };
}

/** Services.refine (design refine export / import). Flags are read per call: STUDIO_HTML_IO and STUDIO_AI_MODE (off | internal | on; anything else = off). Needs CMS_BUCKET + BROKER_FUNCTION. */
export const refineServices = (): RefineServices => ({ objects: objectsFor, flags: () => ({ htmlIo: modeOf(process.env.STUDIO_HTML_IO), studioMode: modeOf(process.env.STUDIO_AI_MODE) }) });
