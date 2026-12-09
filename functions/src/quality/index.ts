/**
 * 品質チェックの callable の配線（LIVE_STAGES_5_8_DATA §3.1）。functions/src/index.ts は `export * from './quality'` で再公開する（そこは触らない）。
 * オプションは index.ts の ENFORCE_APP_CHECK（false）・callableCors と同じ。Secret は結ばない。リージョンは全体既定（setGlobalOptions）
 */
import { getFirestore } from 'firebase-admin/firestore';
import { onCall } from 'firebase-functions/https';
import { callableCors } from '../cors';
import { functionsLogger } from '../ai/log';
import { handleCheckQuality } from './check';
import { handleTransitionQuality } from './transition';

const deps = () => ({ db: getFirestore(), now: Date.now, log: functionsLogger });
const opts = () => ({ enforceAppCheck: false, cors: callableCors(process.env) });

export const checkQuality = onCall(opts(), (req) => handleCheckQuality(req, deps()));
export const transitionQuality = onCall(opts(), (req) => handleTransitionQuality(req, deps()));
