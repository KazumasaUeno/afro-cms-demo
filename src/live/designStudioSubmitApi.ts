import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from 'firebase/functions';
import { app, EMULATOR } from './firebase';
import { FUNCTIONS_REGION } from './functionsRegion';

/**
 * お客様へ AI 版のデザインを依頼する callable の入り口（IMPL_PLAN_STUDIO_AI_ONLY U4 が実体を持つファイル。DATA_STUDIO_AI_ONLY §3）。
 * 入力はサーバーが strictInput で検査する（中身はサーバーが読む。画面は版の同一性の目印だけ送る）。書き込みはすべて callable
 * （統合時に U4 側の同名ファイルがあればそちらを正とする。名前 submitStudioDesign と入力の形は DATA §3・IMPL_PLAN P-2 で固定）
 */
const CALL_TIMEOUT_MS = 300_000;

let fnsInstance: Functions | null = null;
function fns(): Functions {
  if (!fnsInstance) {
    fnsInstance = getFunctions(app, FUNCTIONS_REGION);
    if (EMULATOR) connectFunctionsEmulator(fnsInstance, '127.0.0.1', 5001);
  }
  return fnsInstance;
}

export interface SubmitStudioDesignInput {
  projectId: string;
  expectRevision: number;
  baseAnswersSeq: number;
  expectWorkHash: string;
  /** 指摘（Claude チェック）を確認した（IMPL_PLAN P-2。確認した uid・日時はサーバーが admin だけ読める場所に残す） */
  ackCheckNotes: boolean;
}

export async function submitStudioDesign(input: SubmitStudioDesignInput): Promise<{ revision?: number; contentHash?: string; duplicate?: boolean }> {
  const { data } = await httpsCallable<SubmitStudioDesignInput, { revision?: number; contentHash?: string; duplicate?: boolean }>(fns(), 'submitStudioDesign', { timeout: CALL_TIMEOUT_MS })(input);
  return data ?? {};
}
