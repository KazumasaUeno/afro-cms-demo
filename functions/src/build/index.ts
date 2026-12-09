/**
 * 制作の完了の callable の配線（LIVE_STAGES_5_8_DATA §3.1）。functions/src/index.ts は `export * from './build'` で再公開する（そこは触らない）。
 * オプションは index.ts の ENFORCE_APP_CHECK（false）・callableCors と同じ。Secret は結ばない。リージョンは全体既定（setGlobalOptions）
 */
import { getFirestore } from 'firebase-admin/firestore';
import { onCall } from 'firebase-functions/https';
import { callableCors } from '../cors';
import { functionsLogger } from '../ai/log';
import { handleTransitionBuild } from './transition';

export const transitionBuild = onCall(
  { enforceAppCheck: false, cors: callableCors(process.env) },
  (req) => handleTransitionBuild(req, { db: getFirestore(), now: Date.now, log: functionsLogger }),
);
