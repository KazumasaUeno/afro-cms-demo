/**
 * ライブ営業プレゼンの関数の配線（PRESENT_LIVE_PLAN §3・§8 U5）。functions/src/index.ts は makePresentFunctions を呼んで export するだけ。
 * - callable 4 本（全体既定の SA afro-cms-functions@・Secret なし。startPresentRun だけ 60 秒＝サイト取得 15 秒 + 書き込み）
 * - worker presentRunTask: SA afro-cms-ai-worker@・maxInstances 4・concurrency 1・再試行なし・540 秒。
 *   Secret は PRESENT_AI_MODE=on のときだけ結ぶ（flags.ts presentWorkerSecretNames。mock は STITCH_API_KEY 無しでデプロイできる）
 * - 出口は PRESENT_AI_MODE で選ぶ: off = 何もしない / mock = mock.ts / on = U3 の createClaudeAdapter・createStitchGenerator（resolveLiveAdapters）
 */
import { randomBytes } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { getFunctions } from 'firebase-admin/functions';
import { onCall } from 'firebase-functions/https';
import { defineSecret } from 'firebase-functions/params';
import { onTaskDispatched } from 'firebase-functions/tasks';
import { AI_WORKER_SERVICE_ACCOUNT } from '../ai';
import { functionsLogger, type AiLogger } from '../ai/log';
import { sha256Hex } from '../ai/shared/answersHash';
import { presentTaskKey, type PresentTaskPayload } from '../ai/shared/presentContract';
import { createFirestoreLedger, type PresentCostParams } from './cost';
import { handleDeletePresentRun } from './delete';
import { presentWorkerSecretNames, readPresentConfig } from './flags';
import { createMockClaude, createMockSiteFetcher, createMockStitch } from './mock';
import type { ClaudeAdapter, PresentTaskQueue, StitchGenerator } from './ports';
import { handleRetryPresentStage, handleStartPresentRun, handleSubmitPresentHearing, type PresentCallableDeps } from './request';
import { createSiteFetcher } from './site';
import { handlePresentTask, livePricing, mockPricing, type PresentRuntime } from './task';

export const PRESENT_TASK_FUNCTION = 'presentRunTask';
export const PRESENT_WORKER = { timeoutSeconds: 540, memory: '512MiB', maxInstances: 4, dispatchDeadlineSeconds: 600 } as const;

const SECRETS = presentWorkerSecretNames(process.env).map((n) => defineSecret(n));
const secretValue = (name: string): string => SECRETS.find((s) => s.name === name)?.value() ?? '';

/**
 * U3 の本物の出口を探す（ファイル・関数が無い・作れないなら null → worker は段を unavailable で失敗にする。fail-closed）。
 * 期待する形: createClaudeAdapter({ apiKey, logger }) / createStitchGenerator({ apiKey, params, logger })（U3 と合わせる。違えばここだけ直す）
 */
export function resolveLiveAdapters(keys: { anthropic: string; stitch: string }, params: PresentCostParams, log: AiLogger): { claude: ClaudeAdapter; stitch: StitchGenerator } | null {
  if (!keys.anthropic || !keys.stitch) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const c = require('./claude') as { createClaudeAdapter?: (o: unknown) => ClaudeAdapter };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const s = require('./stitch') as { createStitchGenerator?: (o: unknown) => StitchGenerator };
    if (typeof c.createClaudeAdapter !== 'function' || typeof s.createStitchGenerator !== 'function') return null;
    return { claude: c.createClaudeAdapter({ apiKey: keys.anthropic, logger: log }), stitch: s.createStitchGenerator({ apiKey: keys.stitch, params, logger: log }) };
  } catch {
    return null;
  }
}

export function createTaskQueue(region: string): PresentTaskQueue {
  return {
    async enqueue(payload: PresentTaskPayload) {
      try {
        await getFunctions().taskQueue(`locations/${region}/functions/${PRESENT_TASK_FUNCTION}`).enqueue(payload, {
          id: await sha256Hex(presentTaskKey(payload)),
          dispatchDeadlineSeconds: PRESENT_WORKER.dispatchDeadlineSeconds,
        });
        return 'enqueued';
      } catch (e) {
        if ((e as { code?: unknown } | null)?.code === 'functions/task-already-exists') return 'exists';
        throw e;
      }
    },
  };
}

export function makePresentFunctions(opts: { region: string; enforceAppCheck: boolean; cors: boolean | string[] }) {
  const callableOpts = { enforceAppCheck: opts.enforceAppCheck, cors: opts.cors };
  const tasks = createTaskQueue(opts.region);
  const deps = (): PresentCallableDeps => {
    const db = getFirestore();
    return {
      db, now: Date.now, config: readPresentConfig, tasks, ledger: createFirestoreLedger(db), log: functionsLogger,
      site: (mode) => (mode === 'mock' ? createMockSiteFetcher() : createSiteFetcher()),
    };
  };
  const startPresentRun = onCall({ ...callableOpts, timeoutSeconds: 60 }, (req) => handleStartPresentRun(req, deps()));
  const submitPresentHearing = onCall(callableOpts, (req) => handleSubmitPresentHearing(req, deps()));
  const retryPresentStage = onCall(callableOpts, (req) => handleRetryPresentStage(req, deps()));
  const deletePresentRun = onCall({ ...callableOpts, timeoutSeconds: 60 }, (req) => handleDeletePresentRun(req, deps()));
  const presentRunTask = onTaskDispatched({
    region: opts.region,
    serviceAccount: AI_WORKER_SERVICE_ACCOUNT,
    secrets: SECRETS,
    timeoutSeconds: PRESENT_WORKER.timeoutSeconds,
    memory: PRESENT_WORKER.memory,
    cpu: 1,
    concurrency: 1,
    maxInstances: PRESENT_WORKER.maxInstances,
    retryConfig: { maxAttempts: 1 },
    rateLimits: { maxConcurrentDispatches: PRESENT_WORKER.maxInstances },
  }, async (req) => {
    const db = getFirestore();
    await handlePresentTask(req.data, {
      db, now: Date.now, newToken: () => randomBytes(16).toString('base64url'), ledger: createFirestoreLedger(db), tasks, log: functionsLogger,
      runtime: async (): Promise<PresentRuntime | 'off' | null> => {
        const cfg = readPresentConfig();
        if (!cfg.ok) {
          if (cfg.mode === 'off') return 'off';
          functionsLogger.error('present.config.invalid', { event: 'present.config', op: 'task', mode: cfg.mode, invalid: cfg.invalid });
          return null;
        }
        if (cfg.mode === 'mock') return { mode: 'mock', claude: createMockClaude(), stitch: createMockStitch(), pricing: mockPricing() };
        const live = resolveLiveAdapters({ anthropic: secretValue('ANTHROPIC_API_KEY'), stitch: secretValue('STITCH_API_KEY') }, cfg.cost, functionsLogger);
        return live ? { mode: 'on', ...live, pricing: livePricing(live.claude, cfg.cost) } : null;
      },
    });
  });
  return { startPresentRun, submitPresentHearing, retryPresentStage, deletePresentRun, presentRunTask };
}
