/**
 * デザインの callable の配線（LIVE_DESIGN_IMPL_PLAN §4 U-F1）。functions/src/index.ts は makeDesignFunctions を呼んで export するだけ（INT）。
 * callableOpts は functions/src/sitemap/index.ts と同じ（App Check・CORS）。全体既定（asia-northeast1・SA afro-cms-functions@）。
 * **Secret を結ばない**。回答の保存・遷移は AI のフラグに依存しない。deps に flags（STUDIO_AI_MODE・呼び出しごとに読む）を渡す:
 * submitStudioDesign は on のときだけ、旧 submitDesign は on のとき legacy-flow で止まる（IMPL_PLAN_STUDIO_AI_ONLY P-3・U4・U5）
 */
import { getFirestore } from 'firebase-admin/firestore';
import { onCall } from 'firebase-functions/https';
import { functionsLogger } from '../ai/log';
import { readStudioAiFlags } from '../studioAi/flags';
import { handleSaveDesignAnswers } from './save';
import { handleSaveDesignMemo } from './memo';
import { handleDesignPin } from './pins';
import { handleSubmitDesign } from './submit';
import { handleSubmitStudioDesign } from './submitStudio';
import { handleTransitionDesign } from './transition';

export function makeDesignFunctions(opts: { enforceAppCheck: boolean; cors: boolean | string[] }) {
  const callableOpts = { enforceAppCheck: opts.enforceAppCheck, cors: opts.cors };
  const deps = () => ({ db: getFirestore(), now: Date.now, log: functionsLogger, flags: readStudioAiFlags() });
  const saveDesignAnswers = onCall(callableOpts, (req) => handleSaveDesignAnswers(req, deps()));
  const submitDesign = onCall(callableOpts, (req) => handleSubmitDesign(req, deps()));
  // 依頼 callable（AI 版）: HTML を 1 案ずつ写すので長め（timeout 300 秒・512MiB）
  const submitStudioDesign = onCall({ ...callableOpts, timeoutSeconds: 300, memory: '512MiB' }, (req) => handleSubmitStudioDesign(req, deps()));
  const transitionDesign = onCall(callableOpts, (req) => handleTransitionDesign(req, deps()));
  const saveDesignMemo = onCall(callableOpts, (req) => handleSaveDesignMemo(req, deps()));
  // ピン（U8a。メモの置き換え）。1 TX・requestId の冪等。mode はサーバーの設定値（deps().flags）
  const designPin = onCall(callableOpts, (req) => handleDesignPin(req, deps()));
  return { saveDesignAnswers, saveDesignMemo, designPin, submitDesign, submitStudioDesign, transitionDesign };
}
