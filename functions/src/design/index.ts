/**
 * デザインの callable の配線（LIVE_DESIGN_IMPL_PLAN §4 U-F1）。functions/src/index.ts は makeDesignFunctions を呼んで export するだけ（INT）。
 * callableOpts は functions/src/sitemap/index.ts と同じ（App Check・CORS）。全体既定（asia-northeast1・SA afro-cms-functions@）。
 * **Secret を結ばない**。AI のフラグに依存しない（回答の保存・依頼・遷移は AI が off でも使える）
 */
import { getFirestore } from 'firebase-admin/firestore';
import { onCall } from 'firebase-functions/https';
import { functionsLogger } from '../ai/log';
import { handleSaveDesignAnswers } from './save';
import { handleSaveDesignMemo } from './memo';
import { handleDesignPin } from './pin';
import { handleSubmitDesign } from './submit';
import { handleTransitionDesign } from './transition';

export function makeDesignFunctions(opts: { enforceAppCheck: boolean; cors: boolean | string[] }) {
  const callableOpts = { enforceAppCheck: opts.enforceAppCheck, cors: opts.cors };
  const deps = () => ({ db: getFirestore(), now: Date.now, log: functionsLogger });
  const saveDesignAnswers = onCall(callableOpts, (req) => handleSaveDesignAnswers(req, deps()));
  const submitDesign = onCall(callableOpts, (req) => handleSubmitDesign(req, deps()));
  const transitionDesign = onCall(callableOpts, (req) => handleTransitionDesign(req, deps()));
  const saveDesignMemo = onCall(callableOpts, (req) => handleSaveDesignMemo(req, deps()));
  const designPin = onCall(callableOpts, (req) => handleDesignPin(req, deps()));
  return { saveDesignAnswers, saveDesignMemo, designPin, submitDesign, transitionDesign };
}
