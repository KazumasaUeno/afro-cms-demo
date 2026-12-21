/**
 * 診断（改善）の関数の配線（LIVE_STAGES_5_8_DATA.md §3.1・§7。U-C）。functions/src/index.ts は `export * from './diagnosis'` で取り込む。
 * - requestDiagnosis・shareDiagnosis・createFollowUpProject（callable）: 全体既定と同じ SA afro-cms-functions@・**Secret を結ばない**。AI_DIAGNOSIS_MODE が off でも動く（基本チェックだけ）
 * - diagnoseSiteTask（onTaskDispatched）: SA afro-cms-ai-worker@・secrets [ANTHROPIC_API_KEY] はここだけ・maxAttempts 1・同時 2・540 秒。invoker は指定しない（既定の OIDC。公開しない）
 * この barrel は functions/src/index.ts の setGlobalOptions より先に評価されるため、region・SA・メモリ・時間は各関数に明示する
 */
import { getFirestore } from 'firebase-admin/firestore';
import { getFunctions } from 'firebase-admin/functions';
import { guardedOnCall, guardedOnTask } from '../common/freeze';
import { callableCors } from '../cors';
import { AI_WORKER_SERVICE_ACCOUNT, ANTHROPIC_API_KEY } from '../ai';
import { readDiagnosisMode } from '../ai/flags';
import { createDiagnosisGenerator } from '../ai/generateDiagnosis';
import { AI_WORKER } from '../ai/limits';
import { functionsLogger } from '../ai/log';
import { sha256Hex } from '../ai/shared/answersHash';
import { systemResolver } from '../ai/site/lookup';
import { handleRequestDiagnosis } from './request';
import { handleCreateFollowUp, handleShareDiagnosis } from './share';
import { collectSite } from './site';
import { handleDiagnosisTask } from './task';

const REGION = 'asia-northeast1';
const CALLABLE_SA = 'afro-cms-functions@';
export const DIAGNOSIS_TASK_FUNCTION = 'diagnoseSiteTask';

export function makeDiagnosisFunctions() {
  const callableOpts = { region: REGION, enforceAppCheck: false, cors: callableCors(process.env), serviceAccount: CALLABLE_SA, memory: '256MiB', timeoutSeconds: 30, maxInstances: 2 } as const;
  const requestDiagnosis = guardedOnCall('requestDiagnosis', callableOpts, (req) =>
    handleRequestDiagnosis(req, {
      db: getFirestore(),
      now: Date.now,
      mode: readDiagnosisMode,
      enqueue: async ({ projectId, requestId }) =>
        getFunctions().taskQueue(`locations/${REGION}/functions/${DIAGNOSIS_TASK_FUNCTION}`).enqueue(
          { projectId, requestId },
          // 押下ごとの requestId を鍵にする（他の AI の worker と鍵が重ならない接頭辞）
          { id: await sha256Hex(`diagnosis:${projectId}:${requestId}`), dispatchDeadlineSeconds: AI_WORKER.dispatchDeadlineSeconds },
        ),
      log: functionsLogger,
    }));
  const shareDiagnosis = guardedOnCall('shareDiagnosis', callableOpts, (req) => handleShareDiagnosis(req, { db: getFirestore(), now: Date.now, log: functionsLogger, mode: readDiagnosisMode }));
  const createFollowUpProject = guardedOnCall('createFollowUpProject', callableOpts, (req) => handleCreateFollowUp(req, { db: getFirestore(), now: Date.now, log: functionsLogger, mode: readDiagnosisMode }));
  const diagnoseSiteTask = guardedOnTask('diagnoseSiteTask', {
    region: REGION,
    serviceAccount: AI_WORKER_SERVICE_ACCOUNT,
    secrets: [ANTHROPIC_API_KEY],
    timeoutSeconds: AI_WORKER.timeoutSeconds,
    memory: AI_WORKER.memory,
    cpu: 1,
    concurrency: 1,
    maxInstances: AI_WORKER.maxInstances,
    retryConfig: { maxAttempts: 1 },
    rateLimits: { maxConcurrentDispatches: AI_WORKER.maxConcurrentDispatches },
  }, async (req) => {
    await handleDiagnosisTask(req.data, {
      db: getFirestore(),
      now: Date.now,
      mode: readDiagnosisMode,
      apiKey: () => ANTHROPIC_API_KEY.value() ?? '',
      // 本物のクライアントはここ（worker）でだけ Secret の値から作る
      createGenerator: (key) => createDiagnosisGenerator(key),
      collect: (url) => collectSite(url, { resolve: systemResolver }),
      log: functionsLogger,
    });
  });
  return { requestDiagnosis, shareDiagnosis, createFollowUpProject, diagnoseSiteTask };
}

export const { requestDiagnosis, shareDiagnosis, createFollowUpProject, diagnoseSiteTask } = makeDiagnosisFunctions();
