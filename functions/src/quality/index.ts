/**
 * 品質チェックの callable の配線（LIVE_STAGES_5_8_DATA §3.1）。functions/src/index.ts は `export * from './quality'` で再公開する（そこは触らない）。
 * オプションは index.ts の ENFORCE_APP_CHECK（false）・callableCors と同じ。Secret は結ばない。リージョン・SA・メモリ・時間は各関数に明示する
 * （この barrel は index.ts の setGlobalOptions より先に評価されるため、全体既定に頼ると us-central1 の既定値でデプロイされる。QA BLOCKER 2026-12-09）
 */
import { getFirestore } from 'firebase-admin/firestore';
import { guardedOnCall } from '../common/freeze';
import { callableCors } from '../cors';
import { fullServiceAccount, REGION } from '../cms/common';
import { functionsLogger } from '../ai/log';
import { handleCheckQuality } from './check';
import { handleSetQualityNa } from './na';
import { handleTransitionQuality } from './transition';

const deps = () => ({ db: getFirestore(), now: Date.now, log: functionsLogger });
const opts = () => ({ region: REGION, memory: '256MiB' as const, timeoutSeconds: 30, maxInstances: 2, serviceAccount: fullServiceAccount('afro-cms-functions', process.env), enforceAppCheck: false, cors: callableCors(process.env) });

export const checkQuality = guardedOnCall('checkQuality', opts(), (req) => handleCheckQuality(req, deps()));
export const setQualityNa = guardedOnCall('setQualityNa', opts(), (req) => handleSetQualityNa(req, deps()));
export const transitionQuality = guardedOnCall('transitionQuality', opts(), (req) => handleTransitionQuality(req, deps()));
