/**
 * スタジオ AI の関数の配線（IMPL_PLAN §2 U3・THREAT T-11・T-16）。functions/src/index.ts は makeStudioAiFunctions を呼んで export するだけ。
 * callable 6 本: 全体既定の SA afro-cms-functions@・**Secret を結ばない**（C-11a）・callableOpts は他の callable と同じ（App Check・CORS。T-16）。
 * worker studioAiTask（U4 が中身を入れる。Secret の結び付けも U4 で worker だけに足す）: SA afro-cms-ai-worker@・concurrency 1・maxInstances 3・再試行なし・720 秒。
 *   U3 の段階の handler は run を unavailable で閉じる（U4 が置き換える。無音で捨てない）
 */
import { getFirestore } from 'firebase-admin/firestore';
import { getFunctions } from 'firebase-admin/functions';
import { onCall } from 'firebase-functions/https';
import { onTaskDispatched } from 'firebase-functions/tasks';
import { AI_WORKER_SERVICE_ACCOUNT } from '../ai';
import { functionsLogger } from '../ai/log';
import { sha256Hex } from '../ai/shared/answersHash';
import { STUDIO_AI_TASK_FUNCTION, studioTaskKey, type StudioAiTaskPayload } from '../ai/shared/studioAiContract';
import { readPresentCostParams } from '../present/cost';
import { readStudioAiFlags } from './flags';
import {
  failRun, handleDeletePage, handleGetStatus, handlePurgeProject, handleResetStyle, handleSaveTargets, handleStartRun, type StudioDeps, type StudioTaskQueue,
} from './handlers';

export const STUDIO_WORKER = { timeoutSeconds: 720, memory: '1GiB', maxInstances: 3, dispatchDeadlineSeconds: 780 } as const;

export function createStudioTaskQueue(region: string): StudioTaskQueue {
  return {
    async enqueue(payload: StudioAiTaskPayload) {
      try {
        await getFunctions().taskQueue(`locations/${region}/functions/${STUDIO_AI_TASK_FUNCTION}`).enqueue(payload, {
          id: await sha256Hex(studioTaskKey(payload)), dispatchDeadlineSeconds: STUDIO_WORKER.dispatchDeadlineSeconds,
        });
        return 'enqueued';
      } catch (e) {
        if ((e as { code?: unknown } | null)?.code === 'functions/task-already-exists') return 'exists';
        throw e;
      }
    },
  };
}

export function makeStudioAiFunctions(opts: { region: string; enforceAppCheck: boolean; cors: boolean | string[] }) {
  const callableOpts = { enforceAppCheck: opts.enforceAppCheck, cors: opts.cors };
  const tasks = createStudioTaskQueue(opts.region);
  const deps = (): StudioDeps => ({ db: getFirestore(), now: Date.now, log: functionsLogger, flags: readStudioAiFlags, cost: readPresentCostParams, tasks });
  const getStudioAiStatus = onCall(callableOpts, (req) => handleGetStatus(req, deps()));
  const saveStudioAiTargets = onCall(callableOpts, (req) => handleSaveTargets(req, deps()));
  const startStudioAiRun = onCall({ ...callableOpts, timeoutSeconds: 60 }, (req) => handleStartRun(req, deps()));
  const deleteStudioAiPage = onCall({ ...callableOpts, timeoutSeconds: 120 }, (req) => handleDeletePage(req, deps()));
  const resetStudioAiStyle = onCall(callableOpts, (req) => handleResetStyle(req, deps()));
  const purgeStudioAiProject = onCall({ ...callableOpts, timeoutSeconds: 300 }, (req) => handlePurgeProject(req, deps()));
  const studioAiTask = onTaskDispatched({
    region: opts.region, serviceAccount: AI_WORKER_SERVICE_ACCOUNT, timeoutSeconds: STUDIO_WORKER.timeoutSeconds, memory: STUDIO_WORKER.memory, cpu: 1,
    concurrency: 1, maxInstances: STUDIO_WORKER.maxInstances, retryConfig: { maxAttempts: 1 }, rateLimits: { maxConcurrentDispatches: STUDIO_WORKER.maxInstances },
  }, async (req) => {
    const p = req.data as Partial<StudioAiTaskPayload> | undefined;
    functionsLogger.error('studio.task.unimplemented', { event: 'studio.task', pid: p?.pid ?? null, runId: p?.runId ?? null });
    if (p && typeof p.pid === 'string' && typeof p.runId === 'string') await failRun(deps(), p.pid, p.runId, 'unavailable');
  });
  return { getStudioAiStatus, saveStudioAiTargets, startStudioAiRun, deleteStudioAiPage, resetStudioAiStyle, purgeStudioAiProject, studioAiTask };
}
