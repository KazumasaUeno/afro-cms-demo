/**
 * スタジオ AI の関数の配線（IMPL_PLAN §2 U3・THREAT T-11・T-16）。functions/src/index.ts は makeStudioAiFunctions を呼んで export するだけ。
 * callable 6 本: 全体既定の SA afro-cms-functions@・**Secret を結ばない**（C-11a）・callableOpts は他の callable と同じ（App Check・CORS。T-16）。
 * worker studioAiTask（worker.ts の handleStudioTask。Secret はこの worker だけに結ぶ）: SA afro-cms-ai-worker@・concurrency 3・maxInstances 3・再試行なし・720 秒。
 */
import { randomBytes } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { getFunctions } from 'firebase-admin/functions';
import { guardedOnCall, guardedOnTask } from '../common/freeze';
import { defineSecret } from 'firebase-functions/params';
import { AI_WORKER_SERVICE_ACCOUNT } from '../ai';
import { functionsLogger } from '../ai/log';
import { sha256Hex } from '../ai/shared/answersHash';
import { STUDIO_AI_TASK_FUNCTION, studioTaskKey, type StudioAiTaskPayload } from '../ai/shared/studioAiContract';
import { readPresentCostParams } from '../present/cost';
import { resolveLiveAdapters } from '../present';
import { livePricing } from '../present/task';
import { image2htmlWorstJpyPerCall } from '../present/cost';
import { defaultStudioFetchOnce } from './page';
import { DELETE_PAGE_TIMEOUT_SECONDS, PURGE_TIMEOUT_SECONDS } from './common';
import { handleStudioTask, type StudioRuntime } from './worker';
import { parseStudioMode, readStudioAiFlags, readStudioImagesMode } from './flags';
import { systemResolver } from '../ai/site/lookup';
import {
  handleDeletePage, handleGetStatus, handlePurgeProject, handleResetStyle, handleSaveTargets, handleStartRun, type StudioDeps, type StudioTaskQueue,
} from './handlers';

/** Secret は worker だけ（M3・C-11a）。STUDIO_AI_MODE が internal・on の読み込みのときだけ結ぶ（off では GEMINI_API_KEY が無くてもデプロイできる） */
export const studioWorkerSecretNames = (env: NodeJS.ProcessEnv): string[] => (parseStudioMode(env.STUDIO_AI_MODE) !== 'off' ? ['ANTHROPIC_API_KEY', 'GEMINI_API_KEY'] : []);
const SECRETS = studioWorkerSecretNames(process.env).map((n) => defineSecret(n));
const secretValue = (n: string): string => SECRETS.find((s) => s.name === n)?.value() ?? '';

/** F2: スタジオの出口は image2html（Claude + Gemini）。present の既定（stitch）に依存しない。Stitch の鍵は渡さない */
export const STUDIO_LIVE_OPTS = { provider: 'image2html' } as const;

export const STUDIO_WORKER = { timeoutSeconds: 720, memory: '2GiB', maxInstances: 3, dispatchDeadlineSeconds: 780 } as const;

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
  const getStudioAiStatus = guardedOnCall('getStudioAiStatus', callableOpts, (req) => handleGetStatus(req, deps()));
  const saveStudioAiTargets = guardedOnCall('saveStudioAiTargets', callableOpts, (req) => handleSaveTargets(req, deps()));
  const startStudioAiRun = guardedOnCall('startStudioAiRun', { ...callableOpts, timeoutSeconds: 60 }, (req) => handleStartRun(req, deps()));
  const deleteStudioAiPage = guardedOnCall('deleteStudioAiPage', { ...callableOpts, timeoutSeconds: DELETE_PAGE_TIMEOUT_SECONDS }, (req) => handleDeletePage(req, deps()));
  const resetStudioAiStyle = guardedOnCall('resetStudioAiStyle', callableOpts, (req) => handleResetStyle(req, deps()));
  const purgeStudioAiProject = guardedOnCall('purgeStudioAiProject', { ...callableOpts, timeoutSeconds: PURGE_TIMEOUT_SECONDS }, (req) => handlePurgeProject(req, deps()));
  const studioAiTask = guardedOnTask('studioAiTask', {
    region: opts.region, serviceAccount: AI_WORKER_SERVICE_ACCOUNT, secrets: SECRETS, timeoutSeconds: STUDIO_WORKER.timeoutSeconds, memory: STUDIO_WORKER.memory, cpu: 1,
    concurrency: 3, maxInstances: STUDIO_WORKER.maxInstances, retryConfig: { maxAttempts: 1 }, rateLimits: { maxConcurrentDispatches: STUDIO_WORKER.maxInstances },
  }, async (req) => {
    await handleStudioTask(req.data, {
      db: getFirestore(), now: Date.now, newToken: () => randomBytes(16).toString('base64url'), log: functionsLogger, flags: readStudioAiFlags, tasks, fetchPage: defaultStudioFetchOnce(),
      // 画像（STUDIO_AI_IMAGES が on のときだけ動く。既定 off。F2: 今のサイトの写真だけ。Stitch は使わない）
      images: { mode: readStudioImagesMode, site: { resolve: systemResolver } },
      runtime: async (): Promise<StudioRuntime | null> => {
        // 費用の params は present と共有（単価・不正なら呼ばない）。mock・off の present の mode には依存しない（Stitch・Anthropic の鍵が両方あるときだけ）
        const cost = readPresentCostParams();
        if (!cost.ok) { functionsLogger.error('studio.config.invalid', { event: 'studio.config', invalid: cost.invalid }); return null; }
        const live = resolveLiveAdapters({ anthropic: secretValue('ANTHROPIC_API_KEY'), stitch: '', gemini: secretValue('GEMINI_API_KEY') }, cost.params, functionsLogger, STUDIO_LIVE_OPTS);
        if (!live) return null;
        // F2: present の image2html と同じ（present/index.ts:173-175）。外部呼び出しごとに予約額が違う（0=画像モデル・1=HTML 化・2〜=作り直し）。ownDesign で AI のデザインの印を残す
        return { ...live, ownDesign: true, pricing: { ...livePricing(live.claude, cost.params), stitchJpyPerCall: (call?: number) => image2htmlWorstJpyPerCall(call ?? 0, cost.params) } };
      },
    });
  });
  return { getStudioAiStatus, saveStudioAiTargets, startStudioAiRun, deleteStudioAiPage, resetStudioAiStyle, purgeStudioAiProject, studioAiTask };
}
