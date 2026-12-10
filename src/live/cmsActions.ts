import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from 'firebase/functions';
import { app, EMULATOR } from './firebase';
import { FUNCTIONS_REGION } from './functionsRegion';

/**
 * CMS の callable ラッパー（東京リージョン）。書き込みはすべて callable（cmsPages・cmsEvents・publishJobs・cmsAssets はクライアントから書けない）。
 * 配信の関数（Cloud Tasks・Scheduler）はクライアントから呼ばない。画面への配線は W2
 */
const CALL_TIMEOUT_MS = 60_000;

let functions: Functions | null = null;
function fns(): Functions {
  if (!functions) {
    functions = getFunctions(app, FUNCTIONS_REGION);
    if (EMULATOR) connectFunctionsEmulator(functions, '127.0.0.1', 5001);
  }
  return functions;
}

type Args = Record<string, unknown>
export type CmsResult = Record<string, unknown>

export const saveCmsPage = (data: Args) => httpsCallable<Args, CmsResult>(fns(), 'saveCmsPage', { timeout: CALL_TIMEOUT_MS })(data).then((r) => r.data);
export const transitionCmsPage = (data: Args) => httpsCallable<Args, CmsResult>(fns(), 'transitionCmsPage', { timeout: CALL_TIMEOUT_MS })(data).then((r) => r.data);
export const finalizeCmsAsset = (data: Args) => httpsCallable<Args, CmsResult>(fns(), 'finalizeCmsAsset', { timeout: 120_000 })(data).then((r) => r.data);
export const deleteCmsAsset = (data: Args) => httpsCallable<Args, CmsResult>(fns(), 'deleteCmsAsset', { timeout: CALL_TIMEOUT_MS })(data).then((r) => r.data);
export const setPublishTarget = (data: Args) => httpsCallable<Args, CmsResult>(fns(), 'setPublishTarget', { timeout: CALL_TIMEOUT_MS })(data).then((r) => r.data);
export const retryPublish = (data: Args) => httpsCallable<Args, CmsResult>(fns(), 'retryPublish', { timeout: CALL_TIMEOUT_MS })(data).then((r) => r.data);
export const runCmsTickNow = (data: Args) => httpsCallable<Args, CmsResult>(fns(), 'runCmsTickNow', { timeout: 540_000 })(data).then((r) => r.data);
