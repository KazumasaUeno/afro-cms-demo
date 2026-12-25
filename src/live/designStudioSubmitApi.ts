import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from 'firebase/functions';
import { app, EMULATOR } from './firebase';
import { FUNCTIONS_REGION } from './functionsRegion';
import { BACKEND_AWS } from '@/aws/config';
import { awsSubmitStudio } from '@/aws/data/studioSubmit';

/**
 * AI 版の依頼 callable submitStudioDesign の呼び出し 1 関数（IMPL_PLAN_STUDIO_AI_ONLY U4。入出力の正は functions/src/design/submitStudio.ts）。
 * 送るのは「画面が見ていた状態」の照合値だけ（expectRevision・baseAnswersSeq・expectWorkHash＝studioDesignWorkHash）と指摘の確認。
 * 版の中身（HTML・ページ）はサーバーが自分で読んだ作業中の案から組む＝ここからは送らない。既存の src/live/design.ts には触れない。
 * 失敗は FirebaseError のまま投げる（reason は error.details.reason。pages-not-ready は details.pages に [{ pageKey, why }]）
 */
export interface SubmitStudioDesignInput { projectId: string; expectRevision: number; baseAnswersSeq: number; expectWorkHash: string; ackCheckNotes: boolean }
export interface SubmitStudioDesignResult { revision: number; contentHash: string }

const CALL_TIMEOUT_MS = 300_000; // サーバー側の timeout（300 秒）に合わせる

let fnsInstance: Functions | null = null;
function fns(): Functions {
  if (!fnsInstance) {
    fnsInstance = getFunctions(app, FUNCTIONS_REGION);
    if (EMULATOR) connectFunctionsEmulator(fnsInstance, '127.0.0.1', 5001);
  }
  return fnsInstance;
}

export async function submitStudioDesign(input: SubmitStudioDesignInput): Promise<SubmitStudioDesignResult> {
  if (BACKEND_AWS) return awsSubmitStudio(input);
  const { data } = await httpsCallable<SubmitStudioDesignInput, SubmitStudioDesignResult>(fns(), 'submitStudioDesign', { timeout: CALL_TIMEOUT_MS })(input);
  return { revision: data.revision, contentHash: data.contentHash };
}
