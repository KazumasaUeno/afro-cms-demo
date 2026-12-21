/**
 * デザインの callable の配線（LIVE_DESIGN_IMPL_PLAN §4 U-F1）。functions/src/index.ts は makeDesignFunctions を呼んで export するだけ（INT）。
 * callableOpts は functions/src/sitemap/index.ts と同じ（App Check・CORS）。全体既定（asia-northeast1・SA afro-cms-functions@）。
 * **Secret を結ばない**。回答の保存・遷移は AI のフラグに依存しない。deps に flags（STUDIO_AI_MODE・呼び出しごとに読む）を渡す:
 * submitStudioDesign は on のときだけ、旧 submitDesign は on のとき legacy-flow で止まる（IMPL_PLAN_STUDIO_AI_ONLY P-3・U4・U5）
 */
import { getFirestore } from 'firebase-admin/firestore';
import { guardedOnCall, isStatusOp } from '../common/freeze';
import { functionsLogger } from '../ai/log';
import { readStudioAiFlags, readStudioHtmlIoMode } from '../studioAi/flags';
import { handleSaveDesignAnswers } from './save';
import { handleSaveDesignMemo } from './memo';
import { handleDesignPin } from './pins';
import { handleSubmitDesign } from './submit';
import { handleSubmitStudioDesign } from './submitStudio';
import { handleTransitionDesign } from './transition';
import { handleDesignRefine } from './refine';
import { handleSubmitDesignRefine } from './submitRefine';
import { handleTransitionDesignRefine } from './transitionRefine';

export function makeDesignFunctions(opts: { enforceAppCheck: boolean; cors: boolean | string[] }) {
  const callableOpts = { enforceAppCheck: opts.enforceAppCheck, cors: opts.cors };
  const deps = () => ({ db: getFirestore(), now: Date.now, log: functionsLogger, flags: readStudioAiFlags() });
  const saveDesignAnswers = guardedOnCall('saveDesignAnswers', callableOpts, (req) => handleSaveDesignAnswers(req, deps()));
  const submitDesign = guardedOnCall('submitDesign', callableOpts, (req) => handleSubmitDesign(req, deps()));
  // 依頼 callable（AI 版）: HTML を 1 案ずつ写すので長め（timeout 300 秒・512MiB）
  const submitStudioDesign = guardedOnCall('submitStudioDesign', { ...callableOpts, timeoutSeconds: 300, memory: '512MiB' }, (req) => handleSubmitStudioDesign(req, deps()));
  const transitionDesign = guardedOnCall('transitionDesign', callableOpts, (req) => handleTransitionDesign(req, deps()));
  const saveDesignMemo = guardedOnCall('saveDesignMemo', callableOpts, (req) => handleSaveDesignMemo(req, deps()));
  // ピン（U8a。メモの置き換え）。1 TX・requestId の冪等。mode はサーバーの設定値（deps().flags）
  const designPin = guardedOnCall('designPin', callableOpts, (req) => handleDesignPin(req, deps()));
  // 手直し（STUDIO_HTML_IO。IMPL_PLAN_STUDIO_HTML_IO U7）。htmlIo は呼び出しごとに読む（off・不明は off＝fail-closed。withdraw だけは off でも通る＝P-21）
  const refineDeps = () => ({ ...deps(), htmlIo: readStudioHtmlIoMode() });
  const designRefine = guardedOnCall('designRefine', callableOpts, (req) => handleDesignRefine(req, refineDeps()), isStatusOp);
  // 再承認の依頼: 依頼 callable（submitStudioDesign）と同じ timeout 300 秒・512MiB
  const submitDesignRefine = guardedOnCall('submitDesignRefine', { ...callableOpts, timeoutSeconds: 300, memory: '512MiB' }, (req) => handleSubmitDesignRefine(req, refineDeps()));
  const transitionDesignRefine = guardedOnCall('transitionDesignRefine', callableOpts, (req) => handleTransitionDesignRefine(req, refineDeps()));
  return { saveDesignAnswers, saveDesignMemo, designPin, submitDesign, submitStudioDesign, transitionDesign, designRefine, submitDesignRefine, transitionDesignRefine };
}
