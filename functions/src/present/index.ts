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
import { guardedOnCall, guardedOnTask } from '../common/freeze';
import { defineSecret } from 'firebase-functions/params';
import { AI_WORKER_SERVICE_ACCOUNT } from '../ai';
import { functionsLogger, type AiLogger } from '../ai/log';
import { sha256Hex } from '../ai/shared/answersHash';
import { presentTaskKey, type PresentTaskPayload } from '../ai/shared/presentContract';
import { createClaudeAdapter, type ClaudeAdapterDeps } from './claude';
import { createFirestoreLedger, geminiJpy, geminiWorstJpyPerCall, image2htmlWorstJpyPerCall, openaiDesignWorstJpyPerCall, type PresentCostParams } from './cost';
import { handleSetPresentAvatar } from './avatar';
import { handleDeletePresentRun } from './delete';
import { handleSetPresentPhoto } from './photo';
import { isOpenAiImageModel, readPresentOpenAi, presentWorkerSecretNames, readPresentArtImages, readPresentConfig, effectivePresentDesignStrategy, readPresentDesignProvider, readPresentDesignStrategy, type PresentDesignProvider, type PresentDesignStrategy } from './flags';
import { createGeminiImageGenerator } from './artFill';
import { createOpenAiImageGenerator, openaiDesignApi, type OpenAiDesignEffort } from './openai';
import { createGeminiImageReviewer, PRESENT_REVIEW_LIMITS } from './imageReview';
import { GEMINI_MODEL, createGeminiGenerator, type GeminiGeneratorDeps } from './gemini';
import { createImage2HtmlGenerator } from './image2html';
import { createChromiumRenderer, type PresentRenderer } from './render';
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
 * memory 2GiB（0.67.0）: Gemini 版は同じインスタンスでヘッドレス Chromium（@sparticuz/chromium。展開 約 200 MB・描画中 数百 MB）を動かしてから sharp で縮小する
 * timeout 720 s（0.63.1。540 から）: Stitch 1 案の予算 480 s ＋ Claude チェック・書き込み（案の lease 600 s）の外側。
 *   task queue 関数の timeout の上限 1800 s、Cloud Tasks の dispatchDeadline の上限も 1800 s（dispatch は timeout ＋ 60 s）
 */
export const PRESENT_WORKER = { timeoutSeconds: 1740, memory: '2GiB', maxInstances: 6, dispatchDeadlineSeconds: 1800 } as const;

const SECRETS = presentWorkerSecretNames(process.env).map((n) => defineSecret(n));
const secretValue = (name: string): string => SECRETS.find((s) => s.name === name)?.value() ?? '';

/**
 * U3 の本物の出口（createClaudeAdapter・createStitchGenerator）を作る。鍵のどちらかが空なら null → worker は段を unavailable で失敗にする（fail-closed）。
 * 鍵が空になるのは PRESENT_AI_MODE=on でない読み込み（Secret を結んでいない）か、Secret の値が空のとき。費用の params は readPresentConfig が検査した値
 */
/**
 * ローカル確認（エミュレータ）だけ: PRESENT_LOCAL_CHROME_PATH があれば、@sparticuz/chromium（Linux 専用）の代わりにその Chrome で描画する。
 * 本番（FUNCTIONS_EMULATOR が無い）では読まない
 */
function localChromePath(): { executablePath?: string } {
  const p = process.env.FUNCTIONS_EMULATOR === 'true' ? process.env.PRESENT_LOCAL_CHROME_PATH : undefined;
  return p ? { executablePath: p } : {};
}

export function resolveLiveAdapters(
  keys: { anthropic: string; stitch: string; gemini?: string; openai?: string },
  costParams: PresentCostParams,
  log: AiLogger,
  opts: { provider?: PresentDesignProvider; renderer?: PresentRenderer; strategy?: PresentDesignStrategy; openai?: { model: string; effort: OpenAiDesignEffort } } = {},
): { claude: ClaudeAdapter; stitch: StitchGenerator; provider: PresentDesignProvider } | null {
  const provider = opts.provider ?? 'stitch';
  // 選んだ出口の鍵だけを要る（選ばなかった方の鍵が空でも動く）。どちらも空なら null → worker は段を unavailable で失敗にする（fail-closed）
  if (!keys.anthropic || !(provider === 'stitch' ? keys.stitch : provider === 'openai' ? keys.openai : keys.gemini)) return null;
  const claudeDeps: ClaudeAdapterDeps = { apiKey: keys.anthropic, logger: log, strategy: opts.strategy ?? 'roles' };
  // F5: 復号後 4 MiB を超えるスクリーンショット（DESKTOP 2560px 幅）は sharp で幅 1280 の JPEG へ縮小（resize.ts）。mock は画像が小さいので使わない
  const resizeImage = createImageResizer({ logger: log });
  if (provider === 'openai') {
    const o = opts.openai ?? { model: 'gpt-6.3-astra', effort: 'medium' as const };
    const openaiDeps: GeminiGeneratorDeps = { apiKey: keys.openai as string, api: openaiDesignApi(o.model, o.effort), costParams, logger: log, resizeImage, renderer: opts.renderer ?? createChromiumRenderer({ logger: log, ...localChromePath() }) };
    return { claude: createClaudeAdapter(claudeDeps), stitch: createGeminiGenerator(openaiDeps), provider };
  }
  if (provider === 'image2html') {
    return { claude: createClaudeAdapter(claudeDeps), stitch: createImage2HtmlGenerator({ apiKey: keys.gemini as string, costParams, logger: log, resizeImage, renderer: opts.renderer ?? createChromiumRenderer({ logger: log }) }), provider };
  }
  if (provider === 'gemini') {
    const geminiDeps: GeminiGeneratorDeps = { apiKey: keys.gemini as string, costParams, logger: log, resizeImage, renderer: opts.renderer ?? createChromiumRenderer({ logger: log, ...localChromePath() }) };
    return { claude: createClaudeAdapter(claudeDeps), stitch: createGeminiGenerator(geminiDeps), provider };
  }
  const stitchDeps: StitchGeneratorDeps = { apiKey: keys.stitch, costParams, logger: log, resizeImage };
  return { claude: createClaudeAdapter(claudeDeps), stitch: createStitchGenerator(stitchDeps), provider };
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
  const startPresentRun = guardedOnCall('startPresentRun', { ...callableOpts, timeoutSeconds: 60, memory: '512MiB' }, (req) => handleStartPresentRun(req, deps()));
  const submitPresentHearing = guardedOnCall('submitPresentHearing', callableOpts, (req) => handleSubmitPresentHearing(req, deps()));
  const retryPresentStage = guardedOnCall('retryPresentStage', callableOpts, (req) => handleRetryPresentStage(req, deps()));
  const deletePresentRun = guardedOnCall('deletePresentRun', { ...callableOpts, timeoutSeconds: 60 }, (req) => handleDeletePresentRun(req, deps()));
  const setPresentAvatar = guardedOnCall('setPresentAvatar', callableOpts, (req) => handleSetPresentAvatar(req, deps()));
  // 0.66.0 自由設計の写真（AI を呼ばない。画像 ≤900 KB の base64 を受ける。復号・検査・1 文書の書き込みだけなので既定のメモリ）
  const setPresentPhoto = guardedOnCall('setPresentPhoto', callableOpts, (req) => handleSetPresentPhoto(req, deps()));
  const presentRunTask = guardedOnTask('presentRunTask', {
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
        const provider = readPresentDesignProvider();
        // 方式C（angles）は image2html（方式B）と組み合わせない
        const strategy = effectivePresentDesignStrategy(provider, readPresentDesignStrategy());
        const live = resolveLiveAdapters({ anthropic: secretValue('ANTHROPIC_API_KEY'), stitch: secretValue('STITCH_API_KEY'), gemini: secretValue('GEMINI_API_KEY'), openai: secretValue('OPENAI_API_KEY') }, cfg.cost, functionsLogger, { provider, strategy, openai: readPresentOpenAi() });
        if (!live) return null;
        functionsLogger.info('present.provider', { event: 'present.provider', provider: live.provider });
        const pricing = livePricing(live.claude, cfg.cost);
        // 方式C の 2 段目（挿絵・背景の画像生成）: angles・PRESENT_ART_IMAGES=on・Gemini の鍵があるときだけ
        const ai = readPresentArtImages();
        const geminiKey = secretValue('GEMINI_API_KEY');
        // 違和感チェックも同じ条件（判断用の Gemini はデザインと同じモデル。予約額は最悪の入出力）
        const review = { reviewer: createGeminiImageReviewer({ apiKey: geminiKey, model: GEMINI_MODEL }), worstJpy: geminiJpy({ input: PRESENT_REVIEW_LIMITS.maxInputTokens, output: PRESENT_REVIEW_LIMITS.maxOutputTokens }, cfg.cost), actualJpy: (t: { input: number; output: number }) => geminiJpy(t, cfg.cost) };
        // 画像のモデルが gpt-image… なら OpenAI、それ以外は Gemini。違和感チェックは Gemini の鍵があるときだけ
        const openaiKey = secretValue('OPENAI_API_KEY');
        const gen = isOpenAiImageModel(ai.model)
          ? (openaiKey ? createOpenAiImageGenerator({ apiKey: openaiKey, model: ai.model, quality: 'medium' }) : null)
          : (geminiKey ? createGeminiImageGenerator({ apiKey: geminiKey, model: ai.model }) : null);
        const art = strategy === 'angles' && ai.on && gen ? { gen, jpyPerImage: ai.jpyPerImage, ...(geminiKey ? { review } : {}) } : undefined;
        // Gemini の予約額は Gemini の最悪値（円）。台帳の「Stitch 単位」は 1 のまま（上限は無制限 PRESENT_CAPS）
        if (live.provider === 'image2html') {
          // 0.69.0: 外部呼び出しごとに予約額が違う（0 = 画像モデル・1 = HTML 化）。動き・飾りは AI のデザインに任せる（ownDesign）
          return { mode: 'on', claude: live.claude, stitch: live.stitch, ownDesign: true, pricing: { ...pricing, stitchJpyPerCall: (call?: number) => image2htmlWorstJpyPerCall(call ?? 0, cfg.cost) } };
        }
        return { mode: 'on', claude: live.claude, stitch: live.stitch, ...(art ? { art } : {}), pricing: live.provider === 'gemini' ? { ...pricing, stitchJpyPerCall: () => geminiWorstJpyPerCall(cfg.cost) } : live.provider === 'openai' ? { ...pricing, stitchJpyPerCall: () => openaiDesignWorstJpyPerCall(cfg.cost) } : pricing };
      },
    });
  });
  return { startPresentRun, submitPresentHearing, retryPresentStage, deletePresentRun, setPresentAvatar, setPresentPhoto, presentRunTask };
}
