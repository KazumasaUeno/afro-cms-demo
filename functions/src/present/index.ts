/**
 * ライブ営業プレゼンの関数の配線（PRESENT_LIVE_PLAN §3・§8 U5）。functions/src/index.ts は makePresentFunctions を呼んで export するだけ。
 * - callable 6 本（0.66.0: setPresentPhoto を追加）（全体既定の SA afro-cms-functions@・Secret なし。startPresentRun だけ 60 秒＝サイト取得 15 秒 + 書き込み）
 * - worker presentRunTask: SA afro-cms-ai-worker@・maxInstances 6（0.66.0: スマホ案 3 件ぶん 4 → 6）・concurrency 1・再試行なし・540 秒。
 *   Secret は PRESENT_AI_MODE=on のときだけ結ぶ（flags.ts presentWorkerSecretNames。mock は STITCH_API_KEY 無しでデプロイできる）。
 *   [FACT] discovery の子プロセスに渡る env は functions/.env・.env.<projectId>（loadUserEnvs）＋ FIREBASE_CONFIG・GCLOUD_PROJECT（loadFirebaseEnvs）
 *   ＋ GOOGLE_CLOUD_QUOTA_PROJECT と HOME・PATH・NODE_ENV だけ（firebase-tools 15.35 lib/deploy/functions/prepare.js:542-551・
 *   runtimes/node/index.js:116-123）。シェルの PRESENT_AI_MODE は届かない → mode は .env.<projectId> に書く（deploy-firebase.mjs が同じファイルを検査）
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
import { createClaudeAdapter, type ClaudeAdapterDeps } from './claude';
import { createFirestoreLedger, type PresentCostParams } from './cost';
import { handleSetPresentAvatar } from './avatar';
import { handleDeletePresentRun } from './delete';
import { handleSetPresentPhoto } from './photo';
import { presentWorkerSecretNames, readPresentConfig } from './flags';
import { createMockClaude, createMockSiteFetcher, createMockStitch } from './mock';
import type { ClaudeAdapter, PresentTaskQueue, StitchGenerator } from './ports';
import { handleRetryPresentStage, handleStartPresentRun, handleSubmitPresentHearing, type PresentCallableDeps } from './request';
import { createSiteFetcher } from './site';
import { createImageResizer } from './resize';
import { createStitchGenerator, type StitchGeneratorDeps } from './stitch';
import { handlePresentTask, livePricing, mockPricing, type PresentRuntime } from './task';

export const PRESENT_TASK_FUNCTION = 'presentRunTask';
/**
 * memory 1GiB（0.57.1。512MiB から）: 縦長の DESKTOP の画像 1 枚の最悪 約 700 MB = 取得（塊 + 連結）43×2 + 文字列化・JSON 43×2 + base64 復号（Buffer + Uint8Array の写し）32×2
 *   + sharp の展開（2560×24000 RGBA で最大約 245 MB）+ 基礎 約 200 MB。512MiB では足りない（GC の時期によっては写しが同時に残る）。
 * concurrency 1・1 タスク 1 案なので 1 インスタンスで縮小は同時に 1 枚
 * timeout 720 s（0.63.1。540 から）: Stitch 1 案の予算 480 s ＋ Claude チェック・書き込み（案の lease 600 s）の外側。
 *   task queue 関数の timeout の上限 1800 s、Cloud Tasks の dispatchDeadline の上限も 1800 s（dispatch は timeout ＋ 60 s）
 */
export const PRESENT_WORKER = { timeoutSeconds: 720, memory: '1GiB', maxInstances: 6, dispatchDeadlineSeconds: 780 } as const;

const SECRETS = presentWorkerSecretNames(process.env).map((n) => defineSecret(n));
const secretValue = (name: string): string => SECRETS.find((s) => s.name === name)?.value() ?? '';

/**
 * U3 の本物の出口（createClaudeAdapter・createStitchGenerator）を作る。鍵のどちらかが空なら null → worker は段を unavailable で失敗にする（fail-closed）。
 * 鍵が空になるのは PRESENT_AI_MODE=on でない読み込み（Secret を結んでいない）か、Secret の値が空のとき。費用の params は readPresentConfig が検査した値
 */
export function resolveLiveAdapters(keys: { anthropic: string; stitch: string }, costParams: PresentCostParams, log: AiLogger): { claude: ClaudeAdapter; stitch: StitchGenerator } | null {
  if (!keys.anthropic || !keys.stitch) return null;
  const claudeDeps: ClaudeAdapterDeps = { apiKey: keys.anthropic, logger: log };
  // F5: 復号後 4 MiB を超えるスクリーンショット（DESKTOP 2560px 幅）は sharp で幅 1280 の JPEG へ縮小（resize.ts）。mock は画像が小さいので使わない
  const stitchDeps: StitchGeneratorDeps = { apiKey: keys.stitch, costParams, logger: log, resizeImage: createImageResizer({ logger: log }) };
  return { claude: createClaudeAdapter(claudeDeps), stitch: createStitchGenerator(stitchDeps) };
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
  // 0.57.3: Before の自己完結化（画像 5 MB × 並行 6・sharp の縮小・CSS ≤1.5 MB・4 MB の HTML の作り直し）で 256MiB の余裕が測れていないため 512MiB（code-review Major。呼ばれるのは管理者のライブ提案の開始だけ）
  const startPresentRun = onCall({ ...callableOpts, timeoutSeconds: 60, memory: '512MiB' }, (req) => handleStartPresentRun(req, deps()));
  const submitPresentHearing = onCall(callableOpts, (req) => handleSubmitPresentHearing(req, deps()));
  const retryPresentStage = onCall(callableOpts, (req) => handleRetryPresentStage(req, deps()));
  const deletePresentRun = onCall({ ...callableOpts, timeoutSeconds: 60 }, (req) => handleDeletePresentRun(req, deps()));
  const setPresentAvatar = onCall(callableOpts, (req) => handleSetPresentAvatar(req, deps()));
  // 0.66.0 自由設計の写真（AI を呼ばない。画像 ≤900 KB の base64 を受ける。復号・検査・1 文書の書き込みだけなので既定のメモリ）
  const setPresentPhoto = onCall(callableOpts, (req) => handleSetPresentPhoto(req, deps()));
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
  return { startPresentRun, submitPresentHearing, retryPresentStage, deletePresentRun, setPresentAvatar, setPresentPhoto, presentRunTask };
}
