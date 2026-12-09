/**
 * 診断の AI 生成（docs/design/LIVE_DIAGNOSIS_AI.md §5〜§8。generateSitemap.ts と同じ流れ・同じ失敗の型）。worker（functions/src/diagnosis/。U-C）が注入で呼ぶ。
 * - Anthropic へ 1 回だけ（再要求・自動再試行なし。SDK maxRetries 0 は anthropicClient）。ツールなし・fallbacks なし・構造化出力（json_schema）
 * - プロンプトは PRM-DIAG-001（本文はレジストリにだけある）。max_tokens は DIAGNOSIS_AI_LIMITS.maxTokens（6,000）
 * - 出力は JSON.parse → postprocessDiagnosis（G-1〜G-10）を通したものだけ返す。点数はここで付けない（呼び出し側が diagnosisScore で計算）
 * - 返すのは種別・HTTP 状態・request-id・使用量・件数だけ（本文・引用・プロンプトはログに出さない）
 */
import type Anthropic from '@anthropic-ai/sdk';
import { createAnthropicDraftClient, classifyError, type DraftClient } from './anthropicClient';
import { DIAG_CATALOG_VERSION } from './diagnosisCatalog';
import type { DiagnosisPayload } from './diagnosisPayload';
import { postprocessDiagnosis, type DiagnosisFailCode, type DiagnosisFlags, type DiagnosisPostprocessed } from './diagnosisPostprocess';
import { DIAGNOSIS_AI_LIMITS, DIAGNOSIS_OUTPUT_SCHEMA } from './diagnosisSchema';
import type { AiConfig, AiUsage, GenerateDraftErrorCode } from './generateDraft';
import { costMicroUsd, PRICED_MODELS } from './pricing';
import { buildUserMessage, PROMPT_VERSION, SYSTEM_PROMPT } from './prompts/PRM-DIAG-001';
import type { AiConfigKey } from './shared/answersHash';
import type { NameMatcher } from './shared/nameMask';

/**
 * [PENDING 評価 §10] 第 1 候補は Haiku 5.5（ユーザー決定 2026-12-09: 評価で合格する最も安いもの）。評価の結果で変えるときはユーザー確認。
 * 本番は AI_DIAGNOSIS_MODE=off のまま（§11）
 */
export const DIAGNOSIS_AI_CONFIG: AiConfig = { model: 'claude-haiku-5-5', effort: 'low', maxTokens: DIAGNOSIS_AI_LIMITS.maxTokens };

export interface GenerateDiagnosisInput { payload: DiagnosisPayload; nameMatcher?: NameMatcher; config: AiConfig }
export interface GenerateDiagnosisDeps { client: DraftClient; now: () => number }

export type GenerateDiagnosisErrorCode = GenerateDraftErrorCode | DiagnosisFailCode;

export type GenerateDiagnosisResult =
  | { ok: true; result: DiagnosisPostprocessed; usage: AiUsage; anthropicRequestId?: string; durationMs: number }
  | { ok: false; code: GenerateDiagnosisErrorCode; httpStatus?: number; anthropicRequestId?: string; usage?: AiUsage; flags?: DiagnosisFlags; durationMs: number };

/**
 * configHash の元（§9.1: モデル・effort・max_tokens・promptVersion・項目表の版）。
 * 共有の AiConfigKey に欄を足さない（他経路のハッシュを変えない）ため、項目表の版と max_tokens は template に入れる
 */
export function diagnosisConfigKey(config: AiConfig = DIAGNOSIS_AI_CONFIG): AiConfigKey {
  return { model: config.model, promptVersion: PROMPT_VERSION, effort: config.effort, template: `${DIAG_CATALOG_VERSION};max_tokens=${config.maxTokens}` };
}

/** 送る要求（ツール・fallbacks を持たない。未知のモデルは throw＝設定の誤り） */
export function buildDiagnosisRequest(payload: DiagnosisPayload, config: AiConfig = DIAGNOSIS_AI_CONFIG): Anthropic.MessageStreamParams {
  if (!PRICED_MODELS.includes(config.model)) throw new Error(`unknown model: ${config.model}`);
  return {
    model: config.model,
    max_tokens: Math.min(config.maxTokens, DIAGNOSIS_AI_LIMITS.maxTokens),
    system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: buildUserMessage(payload) }],
    thinking: { type: 'adaptive' },
    output_config: { effort: config.effort, format: { type: 'json_schema', schema: DIAGNOSIS_OUTPUT_SCHEMA } },
  };
}

function usageOf(model: string, m: Anthropic.Message): AiUsage {
  const u = m.usage;
  const t = { input: u.input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0 };
  return { input: t.input + t.cacheWrite, output: t.output, cacheRead: t.cacheRead, costMicroUsd: costMicroUsd(model, t) };
}

export async function generateDiagnosis(input: GenerateDiagnosisInput, deps: GenerateDiagnosisDeps): Promise<GenerateDiagnosisResult> {
  const started = deps.now();
  let params: Anthropic.MessageStreamParams;
  try {
    params = buildDiagnosisRequest(input.payload, input.config);
  } catch {
    return { ok: false, code: 'config', durationMs: deps.now() - started };
  }
  let res;
  try {
    res = await deps.client.create(params);
  } catch (e) {
    return { ok: false, ...classifyError(e), durationMs: deps.now() - started };
  }
  const durationMs = deps.now() - started;
  const rid = res.requestId ? { anthropicRequestId: res.requestId } : {};
  const usage = usageOf(input.config.model, res.message);
  const fail = (code: GenerateDiagnosisErrorCode, flags?: DiagnosisFlags): GenerateDiagnosisResult => ({ ok: false, code, ...rid, usage, ...(flags ? { flags } : {}), durationMs });
  const stop = res.message.stop_reason;
  if (stop === 'refusal') return fail('refusal');
  if (stop === 'max_tokens' || stop === 'model_context_window_exceeded') return fail('max_tokens');
  if (stop !== 'end_turn') return fail('schema');
  const text = res.message.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail('schema');
  }
  const pp = postprocessDiagnosis(parsed, { pages: input.payload.pages, ruleResults: input.payload.ruleResults, nameMatcher: input.nameMatcher });
  if (!pp.ok) return fail(pp.code, pp.flags);
  const { ok: _ok, ...result } = pp;
  return { ok: true, result, usage, ...rid, durationMs };
}

/** worker が使う生成器（configHash の元と、生成の口） */
export interface DiagnosisGenerator {
  config: AiConfigKey;
  model: string;
  generateDiagnosis: (input: Omit<GenerateDiagnosisInput, 'config'>) => Promise<GenerateDiagnosisResult>;
}

export function diagnosisGeneratorFromClient(client: DraftClient, config: AiConfig = DIAGNOSIS_AI_CONFIG, now: () => number = Date.now): DiagnosisGenerator {
  return {
    config: diagnosisConfigKey(config),
    model: config.model,
    generateDiagnosis: (input) => generateDiagnosis({ ...input, config }, { client, now }),
  };
}

/**
 * 本番の生成器（worker だけが呼ぶ。apiKey は Secret の値。ログ・文書へ出さない）。
 * makeClient はテストで Stub を差すための口（既定は Anthropic の本物）
 */
export function createDiagnosisGenerator(
  apiKey: string,
  opts: { makeClient?: (o: { apiKey: string }) => DraftClient; config?: AiConfig; now?: () => number } = {},
): DiagnosisGenerator {
  const client = (opts.makeClient ?? createAnthropicDraftClient)({ apiKey });
  return diagnosisGeneratorFromClient(client, opts.config ?? DIAGNOSIS_AI_CONFIG, opts.now ?? Date.now);
}
