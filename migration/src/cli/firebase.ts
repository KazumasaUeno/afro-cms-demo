// Opens firebase-admin for the READ-ONLY tools: explicit projectId, guard first, then wrapped in readOnly().
import { applyQuotaProject, assertFirebaseTarget, assertPrincipal, assertSourceBucket } from '../guard.ts';
import { readOnly } from '../readonly.ts';

export interface OpenArgs {
  projectId: string | undefined; confirmProd: boolean; bucket?: string;
  command: 'inventory' | 'export' | 'read'; readOnlySaEmail?: string; allowUserAdc?: boolean;
  /** replaces the default source-bucket rule (used only to read an allowlisted EXPORT bucket) */
  bucketCheck?: (bucket: string) => void;
}
async function adcPrincipal(): Promise<string | undefined> {
  const { GoogleAuth } = await import('google-auth-library'); // transitive dependency of firebase-admin
  return (await new GoogleAuth().getCredentials()).client_email ?? undefined;
}
export async function openReadOnlyFirebase(args: OpenArgs) {
  const g = assertFirebaseTarget({ projectId: args.projectId, confirmProd: args.confirmProd });
  if (args.bucket) (args.bucketCheck ?? ((b: string) => assertSourceBucket(b, g.projectId)))(args.bucket);
  assertPrincipal({ mode: g.mode, principal: g.mode === 'emulator' ? undefined : await adcPrincipal(), expected: args.readOnlySaEmail, command: args.command, allowUserAdc: args.allowUserAdc });
  applyQuotaProject(g);
  const admin = (await import('firebase-admin')).default;
  const app = admin.initializeApp({ projectId: g.projectId, storageBucket: args.bucket }, `ro-${Date.now()}`);
  const db = readOnly(app.firestore());
  const auth = readOnly(app.auth());
  const bucket = args.bucket ? readOnly(app.storage().bucket(args.bucket)) : undefined;
  return { guard: g, admin, app, db, auth, bucket };
}
