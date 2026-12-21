// Opens firebase-admin for the READ-ONLY tools: explicit projectId, guard first, then wrapped in readOnly().
import { applyQuotaProject, assertFirebaseTarget } from '../guard.ts';
import { readOnly } from '../readonly.ts';

export async function openReadOnlyFirebase(args: { projectId: string | undefined; confirmProd: boolean; bucket?: string }) {
  const g = assertFirebaseTarget({ projectId: args.projectId, confirmProd: args.confirmProd });
  applyQuotaProject(g);
  const admin = (await import('firebase-admin')).default;
  const app = admin.initializeApp({ projectId: g.projectId, storageBucket: args.bucket }, `ro-${Date.now()}`);
  const db = readOnly(app.firestore());
  const auth = readOnly(app.auth());
  const bucket = args.bucket ? readOnly(app.storage().bucket(args.bucket)) : undefined;
  return { guard: g, admin, app, db, auth, bucket };
}
