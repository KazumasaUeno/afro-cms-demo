/**
 * AI 下書きの関数の配線（実装計画 §4 U2）。functions/src/index.ts は makeAiFunctions を呼んで export するだけ。
 * - callable 2 本（requestRequirementsDraft・saveAiDraftEdits）は全体既定（256MiB/30s・SA afro-cms-functions@）。**Secret を結ばない**
 * - worker（generateRequirementsDraftTask）だけ SA afro-cms-ai-worker@（L-a）・secrets [ANTHROPIC_API_KEY]・540s・512MiB・再試行なし
 */
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getFunctions } from 'firebase-admin/functions';
import { guardedOnCall, guardedOnSchedule, guardedOnTask } from '../common/freeze';
import { defineSecret } from 'firebase-functions/params';
import { handleSaveEdits } from './edits';
import { readDesignFlags, readFlags, readProposalVersion, readSitemapFlags } from './flags';
import { aiConfigFor } from './generateDraft';
import { configKeyForVersion, createGenerator } from './generatePort';
import { AI_PURGE, AI_WORKER } from './limits';
import { functionsLogger } from './log';
import { handleRequestDraft } from './request';
import { configHash, sha256Hex } from './shared/answersHash';
import { runSiteCheck } from './site/checks';
import { systemResolver } from './site/lookup';
import { handleTask } from './task';
import { createSitemapGenerator } from './generateSitemap';
import { handleRequestSitemap } from './sitemapRequest';
import { fetchSiteNav, handleSitemapTask } from './sitemapTask';
import { createDesignCopyGenerator, designConfigKey } from './generateDesignCopy';
import { handleRequestDesignCopy } from './designRequest';
import { handleDesignTask } from './designTask';
import { runPurge } from './purge';
import { sweepStudioAiRuns } from '../studioAi/worker';

/**
 * worker の実行 SA。Secret を結ぶ関数は、firebase-tools が Secret の IAM を確かめる処理（deploy/functions/ensure.js
 * secretsToServiceAccounts → secretManager.checkServiceAgentRole）で endpoint.serviceAccount を**補わずに**使うため、
 * 末尾 '@' の省略形だと setIamPolicy が 400「Invalid service account」になる（2026-11-25 G-7 で発生。firebase-tools 15.35）。
 * なので完全なメールにする。プロジェクト ID は discovery に渡る GCLOUD_PROJECT（予備 FIREBASE_CONFIG）から読む。
 * 分からないときは省略形のまま（デプロイが同じ 400 で止まる＝別の SA へ権限を付けない。fail-closed）
 */
function fullServiceAccount(name: string, env: NodeJS.ProcessEnv): string {
  let fromConfig = '';
  try { fromConfig = String((JSON.parse(env.FIREBASE_CONFIG ?? '{}') as { projectId?: unknown }).projectId ?? ''); } catch { fromConfig = ''; }
  const project = (env.GCLOUD_PROJECT || fromConfig).trim();
  return /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project) ? `${name}@${project}.iam.gserviceaccount.com` : `${name}@`;
}
export function aiWorkerServiceAccount(env: NodeJS.ProcessEnv): string {
  return fullServiceAccount('afro-cms-ai-worker', env);
}
/**
 * 削除ジョブ（onSchedule）の実行 SA。firebase-tools 15.35 は Cloud Scheduler の oidcToken.serviceAccountEmail に
 * endpoint.serviceAccount を補わずに渡すため、'@' の省略形だとジョブ作成が 400 INVALID_ARGUMENT（2026-11-30 0.55.0 の 2c で発生。
 * lib/gcp/cloudscheduler.js:136）。全体既定と同じ afro-cms-functions を完全なメールにする（分からなければ省略形＝同じ 400 で止まる）
 */
export function purgeServiceAccount(env: NodeJS.ProcessEnv): string {
  return fullServiceAccount('afro-cms-functions', env);
}
export const AI_WORKER_SERVICE_ACCOUNT = aiWorkerServiceAccount(process.env);
export const AI_TASK_FUNCTION = 'generateRequirementsDraftTask';
export const ANTHROPIC_API_KEY = defineSecret('ANTHROPIC_API_KEY');

export function makeAiFunctions(opts: { region: string; enforceAppCheck: boolean; cors: boolean | string[] }) {
  const callableOpts = { enforceAppCheck: opts.enforceAppCheck, cors: opts.cors };
  const requestRequirementsDraft = guardedOnCall('requestRequirementsDraft', callableOpts, (req) =>
    handleRequestDraft(req, {
      db: getFirestore(),
      now: Date.now,
      flags: readFlags,
      // 今の設定のハッシュだけ（callable は AI のクライアントを作らない・Secret を持たない）。版は AI_REQUIREMENTS_PROPOSAL_VERSION（既定 2）
      configHash: () => configHash(configKeyForVersion(readProposalVersion())),
      enqueue: async ({ projectId, requestId }) =>
        getFunctions().taskQueue(`locations/${opts.region}/functions/${AI_TASK_FUNCTION}`).enqueue(
          { projectId, requestId },
          // 押下ごとの requestId を鍵にする（同じ押下の二重投入だけを止める。世代＝requestId）
          { id: await sha256Hex(`${projectId}:${requestId}`), dispatchDeadlineSeconds: AI_WORKER.dispatchDeadlineSeconds },
        ),
      log: functionsLogger,
    }));
  const saveAiDraftEdits = guardedOnCall('saveAiDraftEdits', callableOpts, (req) =>
    handleSaveEdits(req, { db: getFirestore(), now: Date.now, flags: readFlags, log: functionsLogger }));
  const generateRequirementsDraftTask = guardedOnTask('generateRequirementsDraftTask', {
    region: opts.region,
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
    await handleTask(req.data, {
      db: getFirestore(),
      now: Date.now,
      flags: readFlags,
      apiKey: () => ANTHROPIC_API_KEY.value() ?? '',
      // 本物のクライアントはここ（worker）でだけ Secret の値から作る
      // 版（AI_REQUIREMENTS_PROPOSAL_VERSION。既定 2）は callable の configHash と同じ値から選ぶ
      createGenerator: (key) => createGenerator(key, { config: aiConfigFor(readProposalVersion()) }),
      siteCheck: (url) => runSiteCheck(url, { resolve: systemResolver, nowIso: () => new Date().toISOString() }),
      log: functionsLogger,
    });
  });
  return { requestRequirementsDraft, saveAiDraftEdits, generateRequirementsDraftTask };
}

/**
 * サイトマップの AI 下書き（LIVE_SITEMAP_IMPL_PLAN §3・§4 U-F2。sec M-4）。functions/src/index.ts は makeSitemapAiFunctions を呼んで export するだけ（INT）。
 * - requestSitemapDraft（callable）: 全体既定（256MiB/30s・SA afro-cms-functions@）。**Secret を結ばない**・AI のクライアントを作らない
 * - generateSitemapDraftTask（worker）: 要件定義書の worker と同じ SA afro-cms-ai-worker@・secrets [ANTHROPIC_API_KEY] はここだけ・
 *   retryConfig.maxAttempts 1（SDK も maxRetries 0）・invoker は指定しない（onTaskDispatched の既定の OIDC。公開しない）
 */
export const SITEMAP_AI_TASK_FUNCTION = 'generateSitemapDraftTask';

export function makeSitemapAiFunctions(opts: { region: string; enforceAppCheck: boolean; cors: boolean | string[] }) {
  const callableOpts = { enforceAppCheck: opts.enforceAppCheck, cors: opts.cors };
  const requestSitemapDraft = guardedOnCall('requestSitemapDraft', callableOpts, (req) =>
    handleRequestSitemap(req, {
      db: getFirestore(),
      now: Date.now,
      flags: readSitemapFlags,
      enqueue: async ({ projectId, requestId }) =>
        getFunctions().taskQueue(`locations/${opts.region}/functions/${SITEMAP_AI_TASK_FUNCTION}`).enqueue(
          { projectId, requestId },
          // 押下ごとの requestId を鍵にする（要件定義書の worker と鍵が重ならないよう接頭辞を付ける）
          { id: await sha256Hex(`sitemap:${projectId}:${requestId}`), dispatchDeadlineSeconds: AI_WORKER.dispatchDeadlineSeconds },
        ),
      log: functionsLogger,
    }));
  const generateSitemapDraftTask = guardedOnTask('generateSitemapDraftTask', {
    region: opts.region,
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
    await handleSitemapTask(req.data, {
      db: getFirestore(),
      now: Date.now,
      flags: readSitemapFlags,
      apiKey: () => ANTHROPIC_API_KEY.value() ?? '',
      // 本物のクライアントはここ（worker）でだけ Secret の値から作る
      createGenerator: (key) => createSitemapGenerator(key),
      siteNav: (url) => fetchSiteNav(url, { resolve: systemResolver }),
      log: functionsLogger,
    });
  });
  return { requestSitemapDraft, generateSitemapDraftTask };
}

/**
 * デザインの AI 文言（LIVE_DESIGN_IMPL_PLAN §3・§4 U-F2・DS-19）。functions/src/index.ts は makeDesignAiFunctions を呼んで export するだけ（INT）。
 * - requestDesignCopy（callable）: 全体既定（256MiB/30s・SA afro-cms-functions@）。**Secret を結ばない**・AI のクライアントを作らない
 * - generateDesignCopyTask（worker）: 要件定義書・サイトマップの worker と同じ SA afro-cms-ai-worker@・secrets [ANTHROPIC_API_KEY] はここだけ・
 *   retryConfig.maxAttempts 1（SDK も maxRetries 0）・invoker は指定しない（onTaskDispatched の既定の OIDC。公開しない）
 */
export const DESIGN_AI_TASK_FUNCTION = 'generateDesignCopyTask';

export function makeDesignAiFunctions(opts: { region: string; enforceAppCheck: boolean; cors: boolean | string[] }) {
  const callableOpts = { enforceAppCheck: opts.enforceAppCheck, cors: opts.cors };
  const requestDesignCopy = guardedOnCall('requestDesignCopy', callableOpts, (req) =>
    handleRequestDesignCopy(req, {
      db: getFirestore(),
      now: Date.now,
      flags: readDesignFlags,
      // 今の設定のハッシュだけ（callable は AI のクライアントを作らない・Secret を持たない）
      configHash: () => configHash(designConfigKey()),
      enqueue: async ({ projectId, requestId }) =>
        getFunctions().taskQueue(`locations/${opts.region}/functions/${DESIGN_AI_TASK_FUNCTION}`).enqueue(
          { projectId, requestId },
          // 押下ごとの requestId を鍵にする（要件定義書・サイトマップの worker と鍵が重ならないよう接頭辞を付ける）
          { id: await sha256Hex(`design:${projectId}:${requestId}`), dispatchDeadlineSeconds: AI_WORKER.dispatchDeadlineSeconds },
        ),
      log: functionsLogger,
    }));
  const generateDesignCopyTask = guardedOnTask('generateDesignCopyTask', {
    region: opts.region,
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
    await handleDesignTask(req.data, {
      db: getFirestore(),
      now: Date.now,
      flags: readDesignFlags,
      apiKey: () => ANTHROPIC_API_KEY.value() ?? '',
      // 本物のクライアントはここ（worker）でだけ Secret の値から作る
      createGenerator: (key) => createDesignCopyGenerator(key),
      log: functionsLogger,
    });
  });
  return { requestDesignCopy, generateDesignCopyTask };
}

/**
 * AI 下書きの生出力の期限削除（docs/design/AI_DRAFT_PURGE.md §1・§6・§12 P1）。functions/src/index.ts は makePurgeFunctions を呼んで export するだけ。
 * - purgeAiDraftOutputs（onSchedule 毎日 03:30 JST）: 全体既定の SA afro-cms-functions@（**AI worker の SA を使わない・Secret を結ばない**）・
 *   256MiB・300 秒・インスタンス 1（重なった実行は前提条件つきの更新で片方が raced になるだけ）・Scheduler の再試行 1 回
 * - 保持日数は環境変数 AI_SITEMAP_RETENTION_DAYS・AI_DESIGN_RETENTION_DAYS（コードに既定値なし。未設定の対象は消さず ERROR）
 * - mode（AI_SITEMAP_MODE・AI_DESIGN_MODE）に関係なく動く（off に戻しても、既にできた generated は消し続ける。§11）
 */
export const PURGE_FUNCTION = 'purgeAiDraftOutputs';

export function makePurgeFunctions(opts: { region: string }) {
  const purgeAiDraftOutputs = guardedOnSchedule('purgeAiDraftOutputs', {
    schedule: AI_PURGE.schedule,
    timeZone: AI_PURGE.timeZone,
    region: opts.region,
    memory: AI_PURGE.memory,
    timeoutSeconds: AI_PURGE.timeoutSeconds,
    maxInstances: AI_PURGE.maxInstances,
    retryCount: AI_PURGE.retryCount,
    minBackoffSeconds: AI_PURGE.minBackoffSeconds,
    serviceAccount: purgeServiceAccount(process.env),
  }, async () => {
    await runPurge({
      db: getFirestore(),
      now: Date.now,
      log: functionsLogger,
      env: process.env,
      deleteField: () => FieldValue.delete(),
      serverTimestamp: () => FieldValue.serverTimestamp(),
      limits: { pageSize: AI_PURGE.pageSize, maxPages: AI_PURGE.maxPages, concurrency: AI_PURGE.concurrency },
    });
    // スタジオ AI: lease 切れの run の片付けと月の観測（DATA §6.3-2・L-4。新しい Scheduler を作らない）
    await sweepStudioAiRuns(getFirestore(), Date.now(), functionsLogger);
  });
  return { purgeAiDraftOutputs };
}
