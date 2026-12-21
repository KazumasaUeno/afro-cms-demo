// Firebase target guard. This PC's gcloud default project is ANOTHER customer's production, so:
//  - projectId is always explicit (never read from ADC / gcloud config / .firebaserc)
//  - only the allowlist below is accepted
//  - production (no emulator host) additionally needs --confirm-prod
//  - the quota project is set explicitly (GOOGLE_CLOUD_QUOTA_PROJECT) so reads are never billed to the default project
export const PRODUCTION_PROJECT_IDS: readonly string[] = Object.freeze(['afro-cms-4a6ff']);
export const EMULATOR_PROJECT_IDS: readonly string[] = Object.freeze(['demo-afro-cms', 'demo-afro-cms-migration']);

export interface GuardInput {
  projectId: string | undefined;
  confirmProd?: boolean;
  env?: Record<string, string | undefined>;
}
export interface GuardResult { projectId: string; mode: 'emulator' | 'production'; quotaProject: string }

const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\]|::1)(:\d+)?$/;

export function assertFirebaseTarget(input: GuardInput): GuardResult {
  const env = input.env ?? process.env;
  const projectId = input.projectId;
  if (!projectId || typeof projectId !== 'string') throw new Error('guard: projectId is required (never taken from gcloud/ADC defaults)');
  const fsHost = env.FIRESTORE_EMULATOR_HOST;
  const stHost = env.FIREBASE_STORAGE_EMULATOR_HOST;
  const auHost = env.FIREBASE_AUTH_EMULATOR_HOST;
  const hosts = [fsHost, stHost, auHost].filter((h): h is string => !!h);
  const emulator = hosts.length > 0;
  for (const h of hosts) if (!LOOPBACK.test(h)) throw new Error(`guard: emulator host must be loopback: ${h}`);
  if (emulator) {
    if (!EMULATOR_PROJECT_IDS.includes(projectId)) throw new Error(`guard: with an emulator host set, projectId must be one of ${EMULATOR_PROJECT_IDS.join(',')} (got ${projectId})`);
    // a half-set emulator environment could send some calls (Storage / Auth) to the cloud: all three are required
    for (const [name, h] of [['FIRESTORE_EMULATOR_HOST', fsHost], ['FIREBASE_STORAGE_EMULATOR_HOST', stHost], ['FIREBASE_AUTH_EMULATOR_HOST', auHost]] as const) if (!h) throw new Error(`guard: ${name} must be set when any emulator host is set`);
    return { projectId, mode: 'emulator', quotaProject: projectId };
  }
  if (EMULATOR_PROJECT_IDS.includes(projectId) || projectId.startsWith('demo-')) throw new Error(`guard: demo project ${projectId} without an emulator host would reach the cloud`);
  if (!PRODUCTION_PROJECT_IDS.includes(projectId)) throw new Error(`guard: projectId ${projectId} is not in the allowlist [${PRODUCTION_PROJECT_IDS.join(',')}]`);
  if (!input.confirmProd) throw new Error('guard: production target requires --confirm-prod (and the user approval A-1)');
  return { projectId, mode: 'production', quotaProject: projectId };
}

/** Apply the result to the environment so google-auth uses the same quota project. Call once, before initializeApp. */
export function applyQuotaProject(r: GuardResult, env: Record<string, string | undefined> = process.env): void {
  env.GOOGLE_CLOUD_QUOTA_PROJECT = r.quotaProject;
  env.GOOGLE_CLOUD_PROJECT = r.projectId;
  env.GCLOUD_PROJECT = r.projectId;
}

/** Local directory output is allowed only against the emulator (real data must go to a gs:// bucket). */
export function assertSinkAllowed(sink: string, mode: GuardResult['mode']): void {
  if (sink.startsWith('gs://')) return;
  if (mode !== 'emulator') throw new Error('guard: export target for real data must be gs://bucket/prefix (local dir is emulator-only)');
}

/** Export bucket allowlist (A-2 bucket name) from a JSON config `{ "exportBuckets": ["name"] }`. Empty or missing = refuse every gs:// sink. Exact names only. */
export function parseExportConfig(text: string | undefined): { exportBuckets: string[] } {
  if (!text) return { exportBuckets: [] };
  let o: any; try { o = JSON.parse(text); } catch { throw new Error('export config: not valid JSON'); }
  const b = o?.exportBuckets;
  if (!Array.isArray(b) || b.some((x) => typeof x !== 'string' || !/^[a-z0-9][a-z0-9._-]{1,220}$/.test(x))) throw new Error('export config: exportBuckets must be an array of exact bucket names (no wildcards)');
  return { exportBuckets: b };
}
export function assertExportBucketAllowed(bucket: string, allowed: readonly string[]): void {
  if (!allowed.length) throw new Error('guard: no export bucket is allowlisted (--config with exportBuckets is required; the A-2 bucket is not approved yet)');
  if (!allowed.includes(bucket)) throw new Error('guard: the export bucket is not in the allowlist');
}
